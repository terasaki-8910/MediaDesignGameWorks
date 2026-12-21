// Game loop and state machine: title -> play <-> fold mode -> fold animation -> ... -> finale -> clear.
import * as THREE from 'three';
import { CompiledStage, actionKey, walkPath, type MotionOutcome, type WalkMap } from '../core/compile.ts';
import { cellFloor, cellKey, type Vec3 } from '../core/math.ts';
import { resolveSlots } from '../core/slots.ts';
import { nextMove, remainingActions, solveSection, type PlanMove } from '../core/solver.ts';
import type { Tunables } from '../core/tunables.ts';
import type { Action, PuzzleSection, PuzzleState, StageFile, StepAction, WaitAction } from '../core/types.ts';
import { Sound } from './audio.ts';
import { bestKey, fmtTime, recordBest } from './bestTimes.ts';
import { createBackground, setupEnvironment } from './backdrop.ts';
import { pierKeepOut } from './foldcity/keepout.ts';
import { pierFeet, planSlabs } from './kitLayout.ts';
import type { Background } from './foldcity/foldcity.ts';
import { CameraRig } from './camera.ts';
import { Clockwork, clockSpec, respawnCell, returnFade, returnTimes, standingPlace, type ReturnTimes } from './clockwork.ts';
import { DemoDirector, type DemoOptions } from './demo.ts';
import { sectionDiorama, type DioramaView } from './diorama.ts';
import {
  AngleTracker, HANDLE, REST, bodyWheel, clampTo, handleSpot, handleWheel, nearestStop, pixelRay, planeBasis, rangeOf, releaseAt, sideOf, stopAngles,
  toPixel, wheelNormal, wheelRadius, type Range,
} from './drag.ts';
import { Engine } from './engine.ts';
import { Hud, escapeHtml, type Settings } from './hud.ts';
import { Input, type PointerSample } from './input.ts';
import { Kit } from './kit.ts';
import { giltTakesSky, type Sun } from './look.ts';
import { createMaterials } from './materials.ts';
import {
  chainSteps, handleKeyDir, handlesInReach, landingPoint, linkSteps, pickLinkStep, railsWhileMoving, targetHandle, walkWhileMoving, type LinkStep,
} from './movement.ts';
import { Player, cloakAvatar, type Avatar } from './player.ts';
import { areaOf, areaUrl, continueArea, loadProgress, markCleared, nextArea } from './progress.ts';
import { FrameProbe, PLANS, isQualitySetting, stepDownFor, type Quality } from './quality.ts';
import { DEFAULT_STAGE_ID, sectionTunables } from './stageSelect.ts';
import { Stepper } from './stepper.ts';
import { Flight, SWING } from './swing.ts';
import { Telemetry, clientInfo, defaultConsent } from './telemetry.ts';
import { loadVrmAvatar } from './vrmAvatar.ts';
import { loadWandererAvatar, type WandererAvatar } from './wandererAvatar.ts';
import { awayFrom, edgeMarks, topCentre, visibleCaptions, type Mark } from './edgeMarks.ts';
import { lineScale } from './previewLook.ts';
import { litTiles, reachChange, type LitTile } from './reach.ts';
import { World } from './world.ts';

export interface Revision { revision: number; updated: string; recent: { date: string; summary: string }[] }
/**
 * Where the stage stands among the areas (progress.ts): the id it was picked by, the `from` parameter of the URL (null: the title
 * is the way in; an area's id or 'title': an arrival from there) and the ids of the stages the game can play. Without it the
 * stage leads nowhere and the title offers no way on.
 */
export interface AreaContext { id: string; from: string | null; available: ReadonlySet<string> }
export interface GameData { stage: StageFile; tunables: Tunables; revision: Revision; build: string; area?: AreaContext }
/**
 * `demo` plays the game by itself; `capture` leaves the clock to the caller (see advance());
 * `shots` is the review mode (shots.ts): fixed scenes, no telemetry, no adaptive resolution.
 */
export interface GameOptions { demo?: DemoOptions; capture?: boolean; shots?: boolean }

/** The HUD states the review shots show with `?ui=1` (shots.ts). */
export type UiShot = 'fold' | 'fold-blocked' | 'hint' | 'pause' | 'controls' | 'clear';

/** `shot` is a still scene for the review shots: nothing walks, folds or reacts to input. */
type Mode = 'title' | 'play' | 'fold' | 'anim' | 'pause' | 'finale' | 'clear' | 'shot';

interface FoldSession {
  console: string;
  options: { action: Action; blockedBy: string[] }[];
  index: number;
  browsed: Set<number>;
  /** What a pointer can turn here: null when the console's options are not turns of one axis. */
  grab: FoldGrab | null;
}

/** How the group of the console at hand turns, and where its handle stands (all fixed while Fold Mode is open). */
interface FoldGrab {
  group: string;
  axisName: 'x' | 'y' | 'z';
  axis: THREE.Vector3;
  pivot: THREE.Vector3;
  /** The end of the axis the handle is on, and where its wheel stands. */
  side: 1 | -1;
  spot: THREE.Vector3;
  /** The turn of each option, in the order of `options`, and how far the group may be turned each way. */
  angles: number[];
  range: Range;
  /** How far the group can really be turned each way: `range`, held back where the sweep towards a blocked stop meets something. */
  reach: Range;
  /** A direction across the axis, fixed in the world (see HandlePose.ref). */
  ref: THREE.Vector3;
}

/** A pointer holding the handle or the group: where it took hold, whether the group has begun to turn, and how far it has. */
interface DragSession {
  kind: 'handle' | 'body';
  tracker: AngleTracker;
  x0: number;
  y0: number;
  live: boolean;
  /** The turn the hand has asked for (radians about the axis, within the range), the stop that is nearest to it, and where the group is (the same, held back at a contact). */
  angle: number;
  near: number;
  shown: number;
  /** Let go: the group is on its way to a stop or back. */
  settling: boolean;
}

interface SectionRun {
  start: number;
  /** Seconds the player has played this section: not the title, a pause, the establishing view or the finale (the clear time). */
  elapsed: number;
  actions: number;
  hints: number;
  resets: number;
  hintTier: 0 | 1 | 2;
  lastProgress: number;
  optimal: number;
  /** Optimal actions still needed from where the player stands; only a fold that lowers it is progress. */
  remaining: number;
  /** A fold or reset changed the next step, so a hint on screen has to point somewhere else. */
  hintStale: boolean;
}

const SETTINGS_KEY = 'fold-city:settings';
/** 2: the quality in the stored settings is the player's choice (earlier versions saved the default along with every other setting). */
const SETTINGS_VERSION = 2;
const UP = new THREE.Vector3(0, 1, 0);
const AXES = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) };

/** A grab on the group itself ignores the angle this close to its axis (metres). */
const BODY_HUB = 1.2;
/** A press has to move this far (CSS px) before the group begins to turn: a tap is no drag. */
const DRAG_SLOP = { mouse: 5, touch: 9 };

/**
 * The establishing view at the start of a section: the camera goes up into the diorama (camera.ts: DIORAMA_MOVE.in), holds,
 * and comes back behind the player (DIORAMA_MOVE.out), about 3.2 s in all. `hold` counts from the start, so it includes the
 * move in. With reduceMotion the camera cuts there and back, and the hold is what is left.
 */
const ESTABLISH = { hold: 2.2, holdStill: 2.0 };
/** The keys that walk and jump: a new press of one of them (or a click) ends the establishing view. */
const SKIP_KEYS = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'];
/** v0.5: in a section with handles, the keys that turn them skip it too (the first stage has none, and plays as it did). */
const HANDLE_KEYS = ['KeyQ', 'KeyE'];

/** The camera's shake when a handle's step is refused (radians: a little more than a fold's stop, 0.0075), and how long what refused it is named on screen. */
const REFUSE_SHAKE = 0.012;
const REFUSE_NOTE_SECONDS = 2.2;
/** How long the chain count stays up once a chain is over (ms). */
const CHAIN_HOLD_MS = 1400;

/** A swing on a thread, in the air: the thread it follows, the arc, and (once Space has asked) the one it goes on along. */
interface SwingRun {
  step: LinkStep;
  flight: Flight;
  /** Swings joined before this one without a landing in between: 0 for the first of a chain. */
  chain: number;
  /** The ring it hangs from (world), and the thread it chains into when Space has said so. */
  ring: Vec3;
  next: LinkStep | null;
  /** True once it has touched down on the far cell (the dust and the sound of the landing are played then, not at the stop). */
  touched: boolean;
}

/** A handle's turn under way: the player goes on walking (on `walk`) unless `ride` carries them. */
interface LiveFold {
  action: StepAction;
  group: string;
  walk: WalkMap;
  ride: RideRun | null;
}

/** The player carried by a turning group: where they stand and face, in the frame of the group as it was when the turn began. */
interface RideRun {
  /** The group that carries them. */
  group: string;
  local: THREE.Vector3;
  facing: THREE.Vector3;
  start: THREE.Quaternion;
  pivot: THREE.Vector3;
  to: string;
}

/** v0.5 clockwork: a tick of the section's clock under way. The player walks on `walk` (as during a handle's turn), or is carried (`ride`), or falls (`tipped`). */
interface AutoTurn {
  action: WaitAction;
  walk: WalkMap;
  ride: RideRun | null;
  /** The sweep meets another module (validator rule C2: a stage with this is refused): the cycle goes round and turns nothing. */
  jam: boolean;
  tipped: boolean;
}

/** A return from a fall: the player drops, the screen goes dark, they are put on the last solid cell, the screen comes back. */
interface Fall {
  t: number;
  times: ReturnTimes;
  cause: 'tip' | 'floor';
  from: string;
  vy: number;
  pos: THREE.Vector3;
  placed: boolean;
}

/**
 * What the camera shows while a fold turns, by the group that moves: the whole puzzle (the diorama, as in Fold Mode: the
 * default), or the purpose-made view of the moving part (`frameFold`). Chosen by looking at each fold under both cameras:
 * the first section's bridge and the cube (about 200 px across in the diorama) read best in the diorama, with what they join
 * up in the same picture, and so do the tower's turns (arms about 55 px long there, but the fold lasts 1.6 s, and a camera
 * that dives in takes 0.7 s of it: the picture would move as well as the arm). The street, hinged at one end, swings
 * edge-on to the diorama, and its 3.2 s leaves room for the dive, so it keeps its view.
 */
const FOLD_CAMERA: Record<string, 'diorama' | 'view'> = { g_street: 'view' };

export class Game {
  readonly engine: Engine;
  readonly cs: CompiledStage;
  readonly world: World;
  readonly player: Player;
  readonly input: Input;
  readonly hud: Hud;
  readonly sound = new Sound();
  readonly telemetry: Telemetry;
  readonly city: Background;
  readonly rig: CameraRig;
  readonly director: DemoDirector | null = null;
  mode: Mode = 'title';
  /** Walking direction set by the demo instead of the keyboard. */
  steer: { x: number; z: number } | null = null;
  /** True once the kit and the character are in and shaders are compiled (the capture waits for this). */
  ready = false;
  state: PuzzleState;
  settings: Settings;
  /**
   * The tier auto has chosen for this machine (the GPU's name first, then the frames the title measured). It is what the
   * settings show as 自動（低）, and the tier in use when the setting is auto.
   */
  autoChoice: Quality;
  /** What auto knew and did: the GPU string, the tier it guessed, the median frame interval the title measured (0 until it has), the tier it stepped to. */
  readonly autoInfo = { gpu: '', guess: 'medium' as Quality, p50: 0, typical: 0, measured: false, chosen: 'medium' as Quality };
  private readonly sun: Sun;
  /** The title's measuring of real frame intervals, while it runs (quality.ts). */
  private probe: FrameProbe | null = null;
  private data: GameData;
  private sectionIndex = 0;
  private run: SectionRun;
  private results: { name: string; sec: number; best: number; actions: number; optimal: number }[] = [];
  private fold: FoldSession | null = null;
  private time = 0;
  private last = performance.now();
  private readonly stepper = new Stepper();
  /** The debug hook `halt`: the frame loop still draws, but the game stands still until `simulate` steps it (for looking at a moment). */
  private halted = false;
  private gameStart = 0;
  private perfClock = 0;
  private finaleClock = 0;
  private resumeMode: Mode = 'play';
  private exitKeys: Set<string>;
  private automated = false;
  private telemetryAllowed = true;
  private introTimer = 0;
  /** The establishing view at the start of a section, while it runs: seconds so far, and the walking keys that were already down. */
  private establish: { t: number; down: Set<string> } | null = null;
  /** The section's intro text, waiting for the establishing view to end. */
  private showIntro: (() => void) | null = null;
  private readonly dioramas = new Map<string, DioramaView>();
  private readonly foldCameras: Record<string, 'diorama' | 'view'> = { ...FOLD_CAMERA };
  private readonly shots: boolean;
  /** Fold Mode's drag, while a pointer holds the handle or the group, and the cursor the canvas shows. */
  private drag: DragSession | null = null;
  private handleHot = 0;
  /** The floor tiles Fold Mode's preview has lit (the option on view), and how many of them can be seen and the markers for the rest. */
  private lit: LitTile[] = [];
  private edgeState: { seen: number; marks: Mark[] } = { seen: 0, marks: [] };
  /** Where the preview's two captions stand in the world (the group's top where it is now, and where it will be), and whether it is blocked; null while none is shown. */
  private anchors: { now: THREE.Vector3 | null; then: THREE.Vector3; blocked: boolean } | null = null;
  private cursor = '';
  /** A point of the group to take hold of, for the debug hook `grabPoint` (null until it has been asked for). */
  private bodyProbe: THREE.Vector3 | null = null;
  /** Fold Mode let go of the mouse so that its cursor can be seen and moved: the lock is taken back when it closes. */
  private lockBeforeFold = false;
  private relockArmed = false;
  /** The character model, when it is the avatar in use (the review shots put it back into its rest pose). */
  private wanderer: WandererAvatar | null = null;
  /** v0.5: the swing in the air, the handle's turn under way (the player walks on, or rides it), and the line that says what refused a step. */
  private swing: SwingRun | null = null;
  private live: LiveFold | null = null;
  private note: { html: string; until: number } | null = null;
  /** v0.5 clockwork: the section's clock (null: none), the tick of it that is turning its groups, and a return from a fall under way. */
  private clock: Clockwork | null = null;
  private auto: AutoTurn | null = null;
  private fall: Fall | null = null;
  /** The player walked over an exit while a handle's group was turning: the section clears as soon as the turn is over. */
  private exitPassed = false;
  /**
   * The last cell the player stood on that belongs to no group (a module that never moves). A hook for the clockwork: a group
   * that turns away under a rider they cannot stay on puts them back here (mechanics-v05.md, section 8; validator rule C3).
   */
  private lastSolid = '';
  private readonly groupOfModule: ReadonlyMap<string, string | undefined>;
  /** False for a prototype stage: its play is not the data the improvement loop tunes the first stage by, so it sends none unless `?telemetry=1` asks. */
  private readonly defaultStage: boolean;

  constructor(canvas: HTMLCanvasElement, hudRoot: HTMLElement, data: GameData, opts: GameOptions = {}) {
    this.data = data;
    this.shots = !!opts.shots;
    this.settings = loadSettings(this.shots);
    const stage = resolveSlots(data.stage);
    this.cs = new CompiledStage(stage);
    this.groupOfModule = new Map(this.cs.modules.map((m) => [m.id, m.group]));
    this.state = this.cs.initialState();
    // (the frame-by-frame capture must not look different from one machine to the next: auto is the middle tier there)
    this.engine = new Engine(
      canvas, opts.capture && this.settings.quality === 'auto' ? 'medium' : this.settings.quality, opts.capture, new URLSearchParams(location.search).get('gpu'),
    );
    this.engine.adaptive = !this.shots;
    const quality = this.engine.quality;
    this.autoChoice = this.settings.quality === 'auto' ? quality : this.engine.guess;
    Object.assign(this.autoInfo, { gpu: this.engine.gpu, guess: this.engine.guess, chosen: this.autoChoice });
    const M = createMaterials(stage.visualTheme.accent);
    const env = setupEnvironment(this.engine.scene, this.engine.renderer, quality);
    this.sun = env.sun;
    this.engine.beforeRender = () => env.sun.follow(this.engine.camera, this.player.pos.y, this.rig.shadowView());
    this.world = new World(this.cs, M);
    this.engine.scene.add(this.world.root);
    const query = new URLSearchParams(location.search);
    this.city = createBackground(stage.visualTheme, { variant: query.get('city'), morph: query.get('morph'), debug: query.get('bgdebug'), farWindows: query.get('farwin') === '1', tune: query.get('bgtune'), buildings: query.get('bldg'), detail: PLANS[quality].city, keepOut: pierKeepOut(pierFeet(planSlabs(this.cs))) });
    this.engine.scene.add(this.city.group);
    this.player = new Player({ object: new THREE.Group(), animate: () => {} }); // nothing until the character has loaded
    this.engine.scene.add(this.player.root);
    this.input = new Input(canvas);
    this.input.grab = {
      down: (p) => this.grabDown(p),
      move: (p) => this.grabMove(p),
      up: () => this.grabUp(),
      cancel: () => this.grabCancel(),
    };
    this.hud = new Hud(hudRoot);
    this.rig = new CameraRig(this.engine.camera, () => this.world.colliders);
    const params = new URLSearchParams(location.search);
    const playtest = params.has('playtest');
    const local = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && !params.has('telemetry');
    // the demo and the review shots are not players: they must never reach the play data the improvement loop reads
    this.defaultStage = stage.stageId === DEFAULT_STAGE_ID;
    this.telemetryAllowed = !opts.demo && !this.shots && (this.defaultStage ? !local : params.has('telemetry'));
    this.telemetry = new Telemetry(import.meta.env.VITE_TELEMETRY_URL ?? './api/telemetry', this.settings.telemetry && this.telemetryAllowed, playtest);
    this.exitKeys = new Set();
    this.run = this.newRun();
    this.enterSection(0, false);
    this.showTitle();
    // Automated browsers and the demo cannot hold pointer lock; do not treat that as the player pausing.
    this.automated = navigator.webdriver === true || !!opts.demo || this.shots;
    // (Fold Mode lets go of the lock on purpose, to show the cursor the drag needs: losing it there is not the player pausing)
    document.addEventListener('pointerlockchange', () => {
      if (this.automated) return;
      if (!document.pointerLockElement && this.mode === 'play') this.openPause();
    });
    const vrmUrl = params.get('vrm') ?? './assets/player.vrm';
    // Wall-clock play compiles what it is about to show off the frame (see `precompile`); the capture and the review shots
    // draw frames on demand under a virtual clock, which holds back the timers that compileAsync polls with.
    const live = !opts.capture;
    const sky = env.sky.catch((e) => console.warn('sky not loaded, keeping the haze colour:', e));
    // (a program is made for the sky the scene has, so what is compiled waits for it)
    const compile = async (o: THREE.Object3D) => {
      await sky;
      await this.engine.precompile(o);
    };
    const takeSky = () => {
      giltTakesSky(this.engine.scene, this.world.giltMaterials()); // before anything is compiled, so the gilt's shader is compiled once
      this.world.ringTakesSky(this.engine.scene);
    };
    // The avatar: a VRM file if one is there, else the character model, else (loading failed) the old cloaked stand-in.
    const character = loadVrmAvatar(vrmUrl)
      .catch((e) => {
        console.warn('VRM avatar not loaded:', e);
        return null;
      })
      .then(async (vrm) => {
        let avatar: Avatar;
        if (vrm) avatar = vrm;
        else {
          try {
            this.wanderer = await loadWandererAvatar({ reduceMotion: () => this.settings.reduceMotion });
            avatar = this.wanderer;
          } catch (e) {
            console.warn('character model not loaded, keeping the cloaked stand-in:', e);
            avatar = cloakAvatar(M);
          }
        }
        if (live) await compile(avatar.object); // it joins the scene with its shaders ready
        this.player.setAvatar(avatar);
        performance.mark('fold:character');
      });
    const kit = Kit.load(this.engine.renderer)
      .then(async (k) => {
        if (live) {
          // Nothing of the world is drawn until the kit is in (the colliders are never drawn), so it is hidden for the moment
          // its shaders take: the first frame to draw it would otherwise build them all, one after another.
          await sky;
          this.world.root.visible = false;
        }
        this.world.applyKit(k);
        if (live) {
          takeSky();
          await this.engine.precompile(this.world.root);
          this.world.root.visible = true;
        }
        performance.mark('fold:kit');
      })
      .catch((e) => {
        this.world.root.visible = true;
        console.error('kit not loaded, showing the plain slabs:', e);
        this.world.showColliders();
      });
    // (the city's shaders are compiled off the frame, against the scene as it is lit once the sky is in, before the city is shown)
    const city = this.city.load('./assets/city.glb', live ? compile : undefined).catch((e) => console.warn('background city not loaded:', e));
    Promise.all([sky, kit, city, character])
      .then(async () => {
        if (!live) takeSky(); // (once the sky and the kit are both in; the live path did it when the kit came in)
        const warmed = this.world.warmUp(compile, this.engine.scene);
        if (live) await warmed; // (the review shots and the capture do not wait: their frames are drawn on demand)
        if (['facing', 'range', 'dist', 'unit0', 'unit1', 'unit2'].includes(query.get('bgdebug') ?? '')) this.flattenForDebug();
      })
      .finally(() => {
        this.ready = true;
        performance.mark('fold:ready');
        this.hud.setStartReady();
        // auto measures what this machine really does for about two seconds from here, on the title (see measureQuality)
        if (this.settings.quality === 'auto' && this.engine.adaptive && !opts.demo && !opts.capture) this.probe = new FrameProbe();
      });
    // frames drawn while the page was hidden say nothing about the machine
    document.addEventListener('visibilitychange', () => this.probe?.reset());
    if (opts.demo) this.director = new DemoDirector(this, opts.demo);
    if (!opts.capture) requestAnimationFrame((t) => this.frame(t));
  }

  /** `?bgdebug=facing`: everything but the background city turns flat white and the sky black, so a script can count classes. */
  private flattenForDebug() {
    const white = new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false });
    const black = new THREE.MeshBasicMaterial({ color: 0x000000, fog: false });
    this.engine.scene.background = new THREE.Color(0x000000);
    this.engine.bloom.intensity = 0;
    this.engine.scene.traverse((o) => {
      for (let p: THREE.Object3D | null = o; p; p = p.parent) if (p === this.city.group) return;
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) mesh.material = o.parent === this.engine.scene && mesh.geometry.type === 'CircleGeometry' ? black : white;
      else if ((o as THREE.Sprite).isSprite || (o as THREE.Points).isPoints || (o as THREE.Line).isLine) o.visible = false;
    });
  }

  get section(): PuzzleSection {
    return this.cs.stage.sections[this.sectionIndex];
  }

  private newRun(): SectionRun {
    return { start: this.time, elapsed: 0, actions: 0, hints: 0, resets: 0, hintTier: 0, lastProgress: this.time, optimal: 0, remaining: 0, hintStale: false };
  }

  /** The id the stage was picked by (the name of its file): what `?stage=` says, and what the progress is kept under. */
  private get areaId(): string {
    return this.data.area?.id ?? this.cs.stage.stageId;
  }

  private showTitle() {
    this.mode = 'title';
    const r = this.data.revision;
    // coming from another area, the title gives way to that area's card; the way in from the title offers to go on where the player stopped
    const card = this.data.area?.from != null && !this.shots ? areaOf(this.areaId) : undefined;
    const found = card || this.shots ? null : continueArea(loadProgress(), this.data.area?.available ?? new Set());
    const more = found && found.id !== this.areaId ? found : null; // (no way on to the area already on screen)
    this.hud.title({
      revision: r.revision,
      updated: r.updated,
      recent: r.recent,
      consent: this.settings.telemetry,
      ready: this.ready,
      area: card && { name: card.name, sub: card.sub },
      next: more ? { label: `続きから：${more.name}`, onSelect: () => location.assign(areaUrl(more.id, 'title', location.href)) } : undefined,
      onConsent: (v) => this.applySettings({ ...this.settings, telemetry: v }),
      onStart: () => this.mode === 'title' && this.ready && this.begin(),
      onSettings: () =>
        this.hud.pause(true, this.settings, (s) => this.applySettings(s), () => this.hud.pause(false), 'settings', this.autoChoice),
    });
    // a slow establishing orbit behind the title
    this.rig.setCinematic(new THREE.Vector3(-58, 34, 46), new THREE.Vector3(2, 8, -4));
  }

  /** Leave the title as if Start was pressed (the demo uses this). */
  startFromTitle() {
    if (this.mode === 'title') this.begin(true);
  }

  /**
   * Review shots (shots.ts): jump to the start of section `index` in `state` without playing it. The player stands at
   * the section's checkpoint, no fold is under way, no hint or toast is up, the HUD is hidden (the title shot keeps
   * only the title) and everything that runs on time starts over at zero, so the same shot always looks the same.
   * The caller then sets the camera and steps the simulation.
   */
  stageShot(index: number, state: PuzzleState, title: boolean) {
    clearTimeout(this.introTimer);
    this.time = this.finaleClock = this.perfClock = 0;
    this.fold = null;
    this.drag = null;
    this.setCursor('');
    this.state = state;
    this.world.resetForShot(state);
    this.city.reset();
    this.hud.resetForShot();
    this.hud.setVisible(title);
    this.establish = null;
    this.hud.holdHint(false); // (a shot of Fold Mode left it held)
    this.rig.setFrame(null);
    this.rig.setCinematic(null);
    this.rig.setDiorama(null);
    this.enterSection(index, false);
    this.wanderer?.reset();
    this.engine.scene.updateMatrixWorld(true); // the camera's collision rays must see this pose, not the last frame's
    if (title) this.showTitle();
    else this.mode = 'shot';
    this.rig.cut();
  }

  /**
   * Review shots with `?ui=1` (shots.ts): show one HUD state over the scene `stageShot` has just set up. It throws when
   * the stage has no scene for the state, so a changed stage fails loudly instead of showing something else.
   * `consoleId` is the console of `fold-blocked`.
   */
  uiShot(kind: UiShot, consoleId?: string) {
    this.hud.setVisible(true);
    const sec = this.section;
    switch (kind) {
      case 'fold':
        this.foldShot(sec.consoles[0], false);
        break;
      case 'fold-blocked':
        this.foldShot(consoleId ?? sec.consoles[0], true);
        break;
      case 'hint': {
        // everything the play HUD can show at once: the section card, the hint and the prompt at a console
        const next = nextMove(this.cs, sec.id, this.state, this.player.cell);
        if (!next) throw new Error(`no next move in ${sec.id} to show a hint for`);
        const a = next.action;
        if (!('console' in a)) throw new Error(`the next move in ${sec.id} is not a console action: this shot shows the prompt at a console`);
        const c = this.cs.consoles.get(a.console)!;
        this.player.place(c.at, 'E', this.cs.walkMap(this.state));
        this.world.highlightConsole(a.console);
        this.hud.toast(sec.name.ja, sec.name.en.toUpperCase(), 600000);
        this.hud.hint(this.hintText(2, next));
        this.hud.prompt(this.consolePrompt(a.console));
        break;
      }
      case 'pause':
        this.openPause();
        break;
      case 'controls':
        this.hud.openControls();
        break;
      case 'clear':
        this.clearShot();
        break;
    }
  }

  /** Fold Mode open at `consoleId` with its first free (or first blocked) option showing. */
  private foldShot(consoleId: string, blocked: boolean) {
    const options = this.cs.consoleActions(consoleId, this.state);
    const index = options.findIndex((o) => (o.blockedBy.length > 0) === blocked);
    if (index < 0) throw new Error(`console ${consoleId} has no ${blocked ? 'blocked' : 'free'} option to show`);
    this.player.place(this.cs.consoles.get(consoleId)!.at, 'E', this.cs.walkMap(this.state));
    if (blocked && !this.blockerFix(options[index].blockedBy)) throw new Error(`the blocked option of ${consoleId} has no fix hint to show`);
    this.openFold(consoleId, index);
    this.rig.cut();
  }

  /** The clear screen with made-up times (the shots never play the game): real section names and shortest move counts. */
  private clearShot() {
    this.mode = 'clear';
    const sections = this.cs.stage.sections.map((s, i) => {
      const optimal = solveSection(this.cs, s.id).optimal ?? 0;
      return { name: s.name.ja, sec: 48 + i * 37, actions: optimal + (i === 1 ? 2 : 0), optimal };
    });
    this.hud.clear({ totalSec: sections.reduce((t, x) => t + x.sec, 0), sections }, () => {}, () => {});
  }

  private begin(keepCamera = false) {
    this.sound.start();
    this.sound.setMuted(this.settings.muted);
    if (!this.automated) this.input.requestLock();
    this.hud.hideTitle();
    if (!keepCamera) {
      this.rig.setCinematic(null);
      this.rig.snapBehind(-Math.PI / 2, !this.director); // (the establishing view glides on from the title's orbit)
    }
    this.gameStart = this.time;
    this.telemetry.log({
      type: 'session_start', build: this.data.build, revision: this.data.revision.revision, stage: `${this.cs.stage.stageId}@${this.cs.stage.version}`,
      quality: this.engine.quality, client: clientInfo(this.engine.renderer),
    });
    this.enterSection(0, true);
    this.mode = 'play';
  }

  private enterSection(i: number, announce: boolean) {
    this.sectionIndex = i;
    const sec = this.section;
    this.exitKeys = new Set(sec.exit.map((c) => cellKey(c)));
    this.run = this.newRun();
    const spec = clockSpec(this.cs, sec.id);
    this.clock = spec ? new Clockwork(spec) : null;
    this.auto = null;
    this.fall = null;
    this.hud.fade(0);
    this.lastSolid = '';
    this.run.optimal = solveSection(this.cs, sec.id).optimal ?? 0;
    this.run.remaining = this.run.optimal;
    const cp = this.cs.stage.checkpoints.find((c) => c.id === sec.start)!;
    if (i === 0 || !announce) this.player.place(cp.at, cp.facing, this.cs.walkMap(this.state));
    this.world.highlightConsole(null);
    this.world.highlightHandle(null);
    this.exitPassed = false;
    this.world.setGuidance(sec.consoles, sectionTunables(this.data.tunables.sections, sec.id).beacon);
    this.world.setExitSection(sec.id); // (its exit is marked on the floor)
    // the city shows this section's structure; walking on from the section before, it folds there
    const fold = announce && i > 0;
    this.city.setSection?.(i, fold, this.settings.reduceMotion);
    if (fold) this.engine.hold(5); // no resize hitch inside the 4 s fold of the background
    this.hud.hint(null);
    // a previous section's intro timer must not hide this section's text
    clearTimeout(this.introTimer);
    this.showIntro = null;
    if (announce) {
      this.hud.toast(sec.name.ja, sec.name.en.toUpperCase());
      this.telemetry.log({ type: 'section_enter', section: sec.id });
      if (sec.intro) {
        const intro = sec.intro.ja;
        this.showIntro = () => {
          this.showIntro = null;
          this.hud.hint(intro);
          this.introTimer = window.setTimeout(() => this.run.hintTier === 0 && this.hud.hint(null), 9000);
        };
        if (this.director) this.showIntro(); // (the demo has no establishing view of its own to wait for)
      }
    }
    if (announce && !this.director) this.beginEstablish(); // (it shows the section's intro text when it ends: the text's box would stand over the view)
    // precompute sweep checks so opening Fold Mode does not hitch
    const warm = () => sec.consoles.forEach((c) => this.cs.consoleActions(c, this.state));
    (window.requestIdleCallback ?? ((f: () => void) => setTimeout(f, 50)))(warm);
    this.hud.status(`${this.cs.stage.title.ja} ・ ${sec.name.ja}`);
  }

  /** The diorama of the current section for a use (`intro`: the establishing view; `fold`: Fold Mode, with room for its panel). */
  private dioramaOf(use: 'intro' | 'fold'): DioramaView {
    const key = `${this.sectionIndex}:${use}`;
    let view = this.dioramas.get(key);
    if (!view) this.dioramas.set(key, (view = sectionDiorama(this.cs, this.section, use)));
    return view;
  }

  /** The camera goes up to look over the whole puzzle before the player sets out; any step, jump or click ends it early. */
  private beginEstablish() {
    const keys = this.skipKeys();
    this.establish = { t: 0, down: new Set(keys.filter((k) => this.input.down(k))) };
    this.rig.setDiorama(this.dioramaOf('intro'));
  }

  /** Runs inside `step`. Time stands still while the game is paused or Fold Mode is open. */
  private updateEstablish(dt: number) {
    const e = this.establish;
    if (!e || this.mode !== 'play') return;
    e.t += dt;
    // a key that is held on entering the section (the player ran through the exit) does not skip it; a new one does
    const pressed = this.skipKeys().some((k) => this.input.hit(k) || (this.input.down(k) && !e.down.has(k)));
    for (const k of [...e.down]) if (!this.input.down(k)) e.down.delete(k);
    if (pressed || this.input.clicked || e.t >= (this.settings.reduceMotion ? ESTABLISH.holdStill : ESTABLISH.hold)) this.endEstablish(true);
  }

  /** The keys that end the establishing view: the ones that walk and jump, and (a section with handles) the ones that turn them. */
  private skipKeys(): string[] {
    return this.section.handles?.length ? [...SKIP_KEYS, ...HANDLE_KEYS] : SKIP_KEYS;
  }

  /** `back`: the camera returns to the follow camera (not when Fold Mode takes the diorama over). */
  private endEstablish(back: boolean) {
    if (!this.establish) return;
    this.establish = null;
    if (back) this.rig.setDiorama(null);
    this.showIntro?.();
  }

  /**
   * One displayed frame. Game time follows the clock: the simulation runs as many steps of at most 1/60 s as the real time
   * since the last frame needs (stepper.ts), up to a quarter of a second of it, so a slow machine sees the game at its real
   * speed and only a slideshow (under 4 fps) slows it. One render per frame, however many steps ran.
   */
  private frame(now: number) {
    const real = Math.max(0, (now - this.last) / 1000);
    this.last = now;
    if (!this.halted) this.stepper.run(real, (dt) => this.step(dt));
    this.engine.render(Math.min(real, 0.05));
    // (the adaptive resolution is told how slow the frame really was, not how much of it the simulation took)
    this.engine.sample(Math.min(real, 1) * 1000);
    if (this.probe && (this.mode === 'title' || this.mode === 'play') && this.probe.add(Math.min(real, 1) * 1000)) this.measureQuality();
    requestAnimationFrame((t) => this.frame(t));
  }

  /**
   * Auto's second look (quality.ts): the median of the real frame intervals since `ready`, on the title (or in the first
   * seconds of play, for a player who pressed Start at once). A machine slower than its GPU's name said steps down, live.
   */
  private measureQuality() {
    const { p50, typical } = this.probe!;
    this.probe = null;
    if (this.settings.quality !== 'auto') return; // (the player chose a tier while it was measuring: theirs stands)
    Object.assign(this.autoInfo, { p50, typical, measured: true });
    // (the median of the time, not of the frames: the same for steady frames, and it also sees short and long frames by turns)
    this.applyQuality(stepDownFor(this.engine.quality, typical));
  }

  /** Lower the quality while the game runs: the renderer, the sun's shadow map, and how much of the city is drawn. Never raises. */
  private applyQuality(next: Quality) {
    if (next === this.engine.quality) return;
    this.engine.setQuality(next);
    this.sun.setQuality(next);
    this.city.setDetail?.(PLANS[next].city);
    this.autoChoice = this.autoInfo.chosen = next;
    performance.mark(`fold:quality-${next}`);
  }

  /** Capture mode: one simulation step and (unless a test skips it) one rendered frame, at the caller's time step. */
  advance(dt: number, render = true) {
    this.step(dt);
    if (render) this.engine.render(dt);
  }

  /** One simulation step; also used by automated tests through the debug hook. */
  step(dt: number) {
    this.director?.update(dt);
    if (this.mode !== 'pause') this.time += dt; // (game time: a pause is not part of it)
    const wm = this.walkMapNow(); // (while a handle or the clock turns a group, the part of the map that is safe to walk on)
    const tun = this.data.tunables;
    const lockedMove = this.mode !== 'play';
    this.takeSwingInput(wm); // (before the walk: Space is the jump as well)
    if (this.swing) this.updateSwing(dt);
    else if (this.live?.ride || this.auto?.ride) {
      // carried by the group: put where it is once the world has moved (updateRide), no walking meanwhile
    } else if (this.fall) {
      // falling, or put back and waiting for the screen to come up: updateFall
    } else if (this.mode !== 'title' && this.mode !== 'pause' && this.mode !== 'clear' && this.mode !== 'shot')
      this.player.update(dt, this.input, this.rig.yaw, wm, {
        locked: lockedMove, walkSpeed: tun.player.walkSpeed, dash: tun.player.dashMultiplier, steer: this.steer,
      });
    switch (this.mode) {
      case 'play':
        this.updatePlay();
        break;
      case 'fold':
        this.updateFold();
        break;
      case 'title': {
        const a = (this.shots ? 0 : this.time) * 0.05; // the shots keep the orbit where a player first sees it
        this.rig.setCinematic(new THREE.Vector3(4 + Math.cos(a) * 70, 34, -6 + Math.sin(a) * 70), new THREE.Vector3(2, 6, -4));
        break;
      }
      case 'finale':
        this.finaleClock += dt;
        if (this.finaleClock > 6) this.showClear();
        break;
      case 'pause':
        break;
      default:
        break;
    }
    if (this.mode !== 'play') {
      this.world.setHandleTarget(null);
      this.world.previewThread.hide();
    } else if (!this.swing && !this.live?.ride && !this.auto?.ride && !this.fall) {
      const t = wm.tiles.get(this.player.cell);
      if (t && !this.groupOfModule.get(t.module)) this.lastSolid = this.player.cell;
    }
    this.updateEstablish(dt);
    if ((this.mode === 'play' || this.mode === 'fold' || this.mode === 'anim') && !this.establish) this.run.elapsed += dt; // (the clear time: the player has the control)
    this.updateClock(dt);
    this.updateFall(dt);
    if (this.mode !== 'pause') this.world.update(dt); // (a paused game stands still: a fold that was under way does not finish behind the dialog)
    this.updateRide(dt);
    this.city.update(dt);
    // (the mouse looks round the follow camera in play, and round the diorama in Fold Mode; neither while the establishing view runs)
    this.rig.update(dt, this.input, this.player.pos, { ...this.settings, distance: tun.camera.distance }, this.mode === 'play' && !this.establish, this.mode === 'fold' && !this.input.grabbing);
    this.world.applyShake(this.engine.camera, this.settings.reduceMotion); // (the stop of a fold shakes it a little; none with reduceMotion)
    this.updateGrabView(dt); // (the handle and the cursor stand where the camera has put the picture)
    this.updateEdgeMarks();
    if (this.mode === 'play' || this.mode === 'fold' || this.mode === 'anim') {
      this.telemetry.samplePosition(this.player.cell);
      this.perfClock += dt;
      if (this.perfClock > 30) {
        this.perfClock = 0;
        this.telemetry.log({
          type: 'perf', p50: round1(this.engine.percentile(50)), p95: round1(this.engine.percentile(95)),
          scale: round1(this.engine.renderScale), quality: this.engine.quality,
        });
      }
      this.telemetry.tick();
    }
    this.input.endFrame();
  }

  private consoleHere(): string | null {
    for (const id of this.section.consoles) {
      const c = this.cs.consoles.get(id)!;
      if (cellKey(c.at) === this.player.cell) return id;
    }
    return null;
  }

  private updatePlay() {
    if (this.input.hit('Escape')) return this.openPause();
    const busy = !!this.swing || !!this.live || !!this.auto?.ride || !!this.fall; // in the air on a thread, a handle's group is turning, carried by the clock, or coming back from a fall
    // an exit walked over while a handle's group was turning counts too: the section clears when the turn is over
    if (this.live && !this.live.ride && this.exitKeys.has(this.player.cell)) this.exitPassed = true;
    if (!busy && (this.exitPassed || this.exitKeys.has(this.player.cell))) return this.clearSection();
    const here = busy ? null : this.consoleHere();
    const lines: string[] = [];
    if (here) {
      lines.push(this.consolePrompt(here));
      if (this.input.hit('KeyE', 'Enter')) return this.openFold(here);
    }
    this.updateMoves(lines, !!here, busy);
    this.hud.prompt(lines.length ? lines.map((l) => `<div class="line">${l}</div>`).join('') : null);
    if (this.input.hit('KeyR')) this.resetSection('manual');
    this.updateHints();
  }

  // ---- v0.5: threads, handles and riding. The rules are in movement.ts, swing.ts and the core; this plays them. ----

  /** True while the player is in the air on a thread or a handle's group is turning (the demo waits for it to be over). */
  get inMotion(): boolean {
    return !!this.swing || !!this.live;
  }

  /** The map the player walks on now: while a handle or the clock turns a group it is walkWhileMoving's part of the maps before and after. */
  private walkMapNow(): WalkMap {
    return this.live?.walk ?? this.auto?.walk ?? this.cs.walkMap(this.state);
  }

  /** The way the camera looks, along the ground (the way W walks, and the way Space prefers when two threads leave a cell). */
  private forwardOnGround() {
    return { x: -Math.sin(this.rig.yaw), z: -Math.cos(this.rig.yaw) };
  }

  /** Where the ring of a tether is in the world now. */
  private ringOf(tether: string): Vec3 {
    return this.cs.tetherEnd(this.cs.tethers.find((t) => t.id === tether)!, this.state).ring;
  }

  /** The prompts of what Space and Q / E can do from where the player stands (appended to `lines`), and the handle keys themselves. */
  private updateMoves(lines: string[], atConsole: boolean, busy: boolean) {
    const swing = this.swing;
    if (swing) {
      // in the last 40 % of a swing Space goes on along the next thread, if the landing has one
      this.world.previewThread.hide();
      this.world.setHandleTarget(null);
      if (swing.flight.open && !swing.flight.chained && chainSteps(this.cs.walkMap(this.state), swing.step.to, swing.step.from).length)
        lines.push('<kbd>Space</kbd> 続けて渡る');
      return;
    }
    if (busy || this.establish || this.auto) {
      this.world.previewThread.hide();
      this.world.setHandleTarget(null);
      // the clock is turning its groups: no thread holds and no handle turns until it has stopped (the solver's steps are atoms)
      if (this.auto && !busy && this.input.hit('KeyQ', 'KeyE') && handlesInReach(this.cs, this.section.handles ?? [], this.state, this.player.cell).length) {
        this.sound.denied();
        this.say('時計仕掛けが動いている間は回せない');
      }
      if (this.auto && !busy && this.note && this.time < this.note.until) lines.push(this.note.html);
      return;
    }
    // a thread from this cell: the thread is drawn from ring to ring, and Space swings along it
    const wm = this.cs.walkMap(this.state);
    const thread = pickLinkStep(linkSteps(wm, this.player.cell), this.forwardOnGround());
    if (thread) {
      this.world.previewThread.place(this.ringOf(thread.fromTether), this.ringOf(thread.toTether));
      lines.push('<kbd>Space</kbd> 渡る');
    } else this.world.previewThread.hide();
    // a handle in reach: the one the camera looks at lights up, and Q / E turn it
    const ids = this.section.handles ?? [];
    const cam = this.engine.camera;
    const forward = cam.getWorldDirection(new THREE.Vector3());
    const id = ids.length
      ? targetHandle(handlesInReach(this.cs, ids, this.state, this.player.cell), {
          pos: [cam.position.x, cam.position.y, cam.position.z], forward: [forward.x, forward.y, forward.z],
        })
      : null;
    this.world.setHandleTarget(id);
    if (!id) return;
    const h = this.cs.handles.get(id)!;
    const g = this.cs.groups.get(h.controls)!;
    const pose = g.kind === 'states' ? g.stateLabels?.[this.state[g.id] ?? g.initial]?.ja : undefined;
    lines.push(`<kbd>Q</kbd> / <kbd>E</kbd> 回す<span class="state">　${escapeHtml(h.label?.ja ?? g.label?.ja ?? '')}${pose ? `（${escapeHtml(pose)}）` : ''}</span>`);
    if (this.note && this.time < this.note.until) lines.push(this.note.html);
    const dir = handleKeyDir({ q: this.input.hit('KeyQ'), e: this.input.hit('KeyE') }, atConsole);
    if (dir) this.stepHandle(id, dir);
  }

  /** Space: from a cell with a thread, swing along it; in the last 40 % of a swing, go on along the next thread without landing. */
  private takeSwingInput(wm: WalkMap) {
    if (this.mode !== 'play' || this.live || this.auto || this.fall || !this.input.hit('Space')) return;
    const forward = this.forwardOnGround();
    const s = this.swing;
    if (s) {
      if (!s.flight.open || s.flight.chained) return;
      const next = pickLinkStep(chainSteps(wm, s.step.to, s.step.from), forward);
      if (next && s.flight.chain()) s.next = next;
      return;
    }
    const thread = pickLinkStep(linkSteps(wm, this.player.cell), forward);
    if (thread) this.beginSwing(thread, 0, 0);
  }

  /** Set out along `step` from where the player is (on their cell, or touching down from the swing before at `carry` m/s). */
  private beginSwing(step: LinkStep, chain: number, carry: number) {
    const wm = this.cs.walkMap(this.state);
    const reduce = this.settings.reduceMotion;
    const to = landingPoint(wm, step.to);
    const mid = landingPoint(wm, step.from);
    const from: Vec3 = [this.player.pos.x, this.player.pos.y, this.player.pos.z];
    // the player may stand anywhere in their cell (a chain hands over where the swing before touched down): the swing leaves the
    // floor at the cell's edge, so the run to it starts from where they are
    const run = Math.hypot(to[0] - mid[0], to[2] - mid[2]) || 1;
    const along = ((from[0] - mid[0]) * (to[0] - mid[0]) + (from[2] - mid[2]) * (to[2] - mid[2])) / run;
    this.player.cell = step.from;
    const flight = new Flight(from, to, { reduce, leave: Math.max(0.1, SWING.cellHalf - along), speed: carry });
    this.swing = { step, chain, next: null, ring: this.ringOf(step.toTether), flight, touched: false };
    this.telemetry.log({ type: 'swing', section: this.section.id, from: step.from, to: step.to, chain });
    this.sound.swing(flight.seconds, reduce);
    this.world.previewThread.hide();
    this.hud.chain(chain + 1);
    this.rig.swayWanted = 1;
    this.endEstablish(true);
  }

  /**
   * Every step of a swing: the player along its path; the thread from the hand to the far ring while it holds the weight (it lets
   * go at the release, and the body flies free); the touchdown's dust; the camera widening with the speed; at the end, the stop on
   * the middle of the far cell (or the next swing, from the touchdown).
   */
  private updateSwing(dt: number) {
    const s = this.swing!;
    if (this.mode !== 'play') return; // (paused: the swing hangs where it is)
    const reduce = this.settings.reduceMotion;
    s.flight.advance(dt);
    const p = s.flight.point();
    const yaw = Math.atan2(s.flight.a[0] - s.flight.b[0], s.flight.a[2] - s.flight.b[2]);
    const phase = s.flight.phase;
    this.player.carry(dt, new THREE.Vector3(p[0], p[1], p[2]), yaw, phase !== 'land');
    if (phase === 'leave' || phase === 'swing') this.world.handThread.place([p[0], p[1] + SWING.hand, p[2]], s.ring);
    else this.world.handThread.hide();
    this.rig.speedKick = Math.min(1, Math.max(0, (s.flight.speed - 7) / 15));
    if (phase === 'land' && !s.touched && !s.next) {
      s.touched = true;
      this.world.landed(this.player.pos, reduce);
      this.sound.land(reduce);
    }
    if (s.flight.done) this.endSwing();
  }

  /** The swing is over: on the middle of the far cell exactly (land), or at its touchdown, Space having asked (the next swing). */
  private endSwing() {
    const s = this.swing!;
    if (s.next) {
      this.player.cell = s.step.to;
      this.beginSwing(s.next, s.chain + 1, s.flight.carry); // (from the touchdown, at the speed it has there)
      return;
    }
    this.swing = null;
    this.player.land(s.step.to, this.cs.walkMap(this.state), this.player.yaw);
    this.world.handThread.hide();
    this.rig.swayWanted = 0;
    this.rig.speedKick = 0;
    if (!s.touched) {
      this.world.landed(this.player.pos, this.settings.reduceMotion);
      this.sound.land(this.settings.reduceMotion);
    }
    this.hud.chain(s.chain + 1, CHAIN_HOLD_MS);
  }

  /** Q or E at a handle: turn its group a step, if that is possible, or say what is in the way. */
  private stepHandle(handle: string, dir: 1 | -1) {
    const offered = this.cs.handleActions(handle, this.state).find((o) => o.action.dir === dir);
    if (!offered) {
      this.sound.denied();
      this.say('その向きには、これ以上回せない');
      return;
    }
    const outcome = this.cs.motionOutcome(this.state, offered.action, this.player.cell);
    if (!outcome.ok) return this.refuseStep(offered.action, outcome.blockedBy);
    this.beginTurn(offered.action, outcome);
  }

  private say(text: string) {
    this.note = { html: `<span class="blocked">${escapeHtml(text)}</span>`, until: this.time + REFUSE_NOTE_SECONDS };
  }

  /** A step that something blocks: a short shake, the blockers flash red, and the prompt says what they are (as the Fold Mode panel names them). */
  private refuseStep(a: StepAction, blockedBy: string[]) {
    this.sound.denied();
    if (!this.settings.reduceMotion) this.world.nudge(REFUSE_SHAKE);
    this.world.flashBlockers(blockedBy, this.player.pos);
    this.say(`干渉しています：${[...new Set(blockedBy.map((b) => this.moduleName(b)))].join('、')}`);
    this.telemetry.log({ type: 'handle_step', section: this.section.id, handle: a.handle, dir: a.dir, ok: false, blockedBy, cell: this.player.cell });
  }

  /** A step that nothing blocks: the group turns in real time. The player walks on meanwhile (on `walk`), or is carried by it (a ride). */
  private beginTurn(a: StepAction, outcome: Extract<MotionOutcome, { ok: true }>) {
    const sec = this.section;
    const g = this.cs.groups.get(a.group)!;
    const wm = this.cs.walkMap(this.state);
    const region = wm.region.get(this.player.cell);
    const walk = walkWhileMoving(this.cs, this.state, a, [...wm.region].filter(([, r]) => r === region).map(([k]) => k));
    const rails = railsWhileMoving(this.cs, this.state, a); // (every platform keeps its parapets, the closed edges toward the turning group get theirs)
    const ride = outcome.ride ? this.makeRide(a.group, outcome.cell) : null;
    this.live = { action: a, group: a.group, walk, ride };
    this.run.actions++;
    this.telemetry.log({ type: 'handle_step', section: sec.id, handle: a.handle, dir: a.dir, ok: true, cell: this.player.cell });
    if (ride) this.telemetry.log({ type: 'ride', section: sec.id, handle: a.handle, from: this.player.cell, to: outcome.cell });
    const scale = this.foldScale;
    const reduceMotion = this.settings.reduceMotion;
    this.sound.fold(((g.durationMs ?? 2000) / 1000) * scale);
    const big = a.group === 'g_street';
    this.city.wave(new THREE.Vector3(...g.pivot), big ? 0.85 : 0.3, big ? 55 : 90, big ? 2.6 : 1.6);
    this.world.highlightConsole(null);
    this.world.highlightHandle(null);
    this.hud.hint(null);
    this.endEstablish(true);
    this.world.startAction(a, scale, ({ joined }) => this.endTurn(joined), { reduceMotion, onStop: () => this.sound.thud(reduceMotion), live: rails });
  }

  /** While a ride lasts: the player is where the group has carried the place they stood, facing as they did to the group. */
  private updateRide(dt: number) {
    const ride = this.live?.ride ?? this.auto?.ride;
    if (!ride) return;
    const q = this.world.pivotOf(ride.group).quaternion;
    const pos = ride.local.clone().applyQuaternion(q).add(ride.pivot);
    this.player.carry(dt, pos, this.rideYaw(ride, ride.group), false);
  }

  /** The player taken up by `group`: where they stand and face, in the group's frame as it is now. */
  private makeRide(group: string, to: string): RideRun {
    const start = this.world.pivotOf(group).quaternion.clone();
    const pivot = new THREE.Vector3(...this.cs.groups.get(group)!.pivot);
    return {
      group, to, start, pivot,
      local: this.player.pos.clone().sub(pivot).applyQuaternion(start.clone().invert()),
      facing: new THREE.Vector3(-Math.sin(this.player.yaw), 0, -Math.cos(this.player.yaw)),
    };
  }

  /** Which way the rider faces now: as they did, turned with the group (a yaw, from the group's turn since the ride began). */
  private rideYaw(ride: RideRun, group: string): number {
    const turn = this.world.pivotOf(group).quaternion.clone().multiply(ride.start.clone().invert());
    const f = ride.facing.clone().applyQuaternion(turn);
    return Math.atan2(-f.x, -f.z);
  }

  /** The group has stopped, the state is the new one: a rider comes down on the cell the solver said, and the hints take stock. */
  private endTurn(joined: number) {
    const live = this.live;
    if (!live) return;
    this.state = this.world.state;
    if (live.ride) {
      // come down where the carrying has put them (the group's last pose, exactly), on the cell the core named: no jump to its middle
      const q = this.world.pivotOf(live.group).quaternion;
      const at = live.ride.local.clone().applyQuaternion(q).add(live.ride.pivot);
      this.player.dismount(live.ride.to, this.cs.walkMap(this.state), at, this.rideYaw(live.ride, live.group));
    }
    this.live = null;
    this.sound.joined(joined); // one note, a step higher each, for every path the turn joined
    this.takeStock(true);
  }

  /**
   * What the player can still do from where they stand now: the hint clock starts over when the goal has come closer (`credit`), a
   * hint on screen is pointed at the next step, and a position with no way on says so. A return from a fall takes stock without
   * credit: it is no progress.
   */
  private takeStock(credit: boolean) {
    let left: number | null = null;
    try {
      left = remainingActions(this.cs, this.section.id, this.state, this.player.cell);
    } catch {
      /* the cell is not on the walk map: the same as a position with no way on (the frame loop must not stop for it) */
    }
    if (credit && left !== null && left < this.run.remaining) {
      this.run.lastProgress = this.time; // the goal came closer: the hint clock starts over
      this.run.hintTier = 0;
    } else this.run.hintStale = true;
    if (left !== null) this.run.remaining = left;
    else this.hud.hint('ここからは先に進めないようです。<kbd>R</kbd> でこのパズルをやり直せます。');
  }

  /** Drop whatever is under way (a reset, a teleport of the debug hooks): no swing, no turn, no thread, no line of the HUD. */
  private abortMotion() {
    this.swing = null;
    this.rig.speedKick = 0;
    this.live = null;
    this.note = null;
    this.exitPassed = false;
    this.auto = null; // (the clock starts a fresh rest: a tick that was turning its groups is dropped, and the groups are as the state has them)
    this.fall = null;
    this.hud.fade(0);
    this.clock?.reset();
    this.world.abortAuto();
    this.world.abortAction();
    this.world.handThread.hide();
    this.world.previewThread.hide();
    this.world.setHandleTarget(null);
    this.rig.swayWanted = 0;
    this.hud.chain(0);
  }

  // ---- v0.5 clockwork: a clock that turns the groups of the section on its own, and the return from a fall ----

  /**
   * Nothing of the clock moves while the player is part of an action the core takes as one atom: in the air on a thread, a handle's
   * group turning, a console's fold or a drag, a return from a fall. The clock then waits at the end of its rest (the arc empty)
   * and turns as soon as it may. So the solver's actions never overlap in time, and the player is never under two motions at once.
   */
  private get clockHeld(): boolean {
    return !!this.swing || !!this.live || !!this.fall || this.world.animating || this.world.dragging || !!this.drag;
  }

  /** Every step: the clock runs through play, Fold Mode and a fold's animation; not in a pause or a menu, not before the player has control. */
  private updateClock(dt: number) {
    const clock = this.clock;
    const running = this.mode === 'play' || this.mode === 'fold' || this.mode === 'anim';
    if (!clock || !running || this.establish) {
      this.world.updateClockFaces(dt, clock && this.mode !== 'title' ? { groups: clock.spec.groups, fill: clock.fill, imminent: false } : null);
      return;
    }
    const ev = clock.step(dt, this.clockHeld);
    if (ev.cue) this.sound.tick();
    if (ev.begun) this.beginTick();
    if (clock.moving && this.auto) this.world.driveAuto(clock.progress);
    if (ev.ended) this.endTick();
    this.world.updateClockFaces(dt, { groups: clock.spec.groups, fill: clock.fill, imminent: !clock.moving && clock.dwellLeft < 0.45 });
  }

  /**
   * A tick begins: the core says what it does to the player where they stand. Carried (a ride): as with a handle's turn. Left (the
   * tile stays): they walk on what the turn leaves. Tipped off (validator rule C3: the tile turns away from under them, or the
   * body would be swept): they fall. The state changes at the end of the motion, as it does for a handle's step.
   */
  private beginTick() {
    const sec = this.section;
    const action: WaitAction = { kind: 'wait', section: sec.id };
    const wm = this.cs.walkMap(this.state);
    if (this.cs.sweepBlockers(this.state, action).length) {
      this.auto = { action, walk: wm, ride: null, jam: true, tipped: false }; // (a jam, validator rule C2: the cycle goes round, nothing turns)
      return;
    }
    const cell = this.player.cell;
    const outcome = this.cs.waitOutcome(this.state, cell, sec.id);
    const region = wm.region.get(cell);
    const walk = walkWhileMoving(this.cs, this.state, action, region === undefined ? [] : [...wm.region].filter(([, r]) => r === region).map(([k]) => k));
    let ride: RideRun | null = null;
    if (outcome.ok && outcome.ride) ride = this.makeRide(this.groupOfModule.get(wm.tiles.get(cell)!.module)!, outcome.cell);
    this.auto = { action, walk, ride, jam: false, tipped: !outcome.ok };
    this.world.beginAuto(action, railsWhileMoving(this.cs, this.state, action));
    if (ride) this.telemetry.log({ type: 'ride', section: sec.id, handle: `clock:${ride.group}`, from: cell, to: ride.to });
    if (!outcome.ok) this.beginFall('tip');
  }

  /** A tick ends: the groups are in the state it reaches, a rider comes down on the cell the core named, a player whose floor went falls. */
  private endTick() {
    const auto = this.auto;
    if (!auto) return;
    this.auto = null;
    if (!auto.jam) {
      this.state = this.cs.apply(this.state, auto.action);
      this.world.endAuto();
      this.sound.thud(true);
    }
    const ride = auto.ride;
    if (ride) {
      const q = this.world.pivotOf(ride.group).quaternion;
      const at = ride.local.clone().applyQuaternion(q).add(ride.pivot);
      this.player.dismount(ride.to, this.cs.walkMap(this.state), at, this.rideYaw(ride, ride.group));
    }
    if (this.mode === 'fold' && this.fold) this.refreshFold(); // (the options and the picture were made for the state before)
    if (this.fall) return; // (taken stock of when they are put back)
    if (!ride && !this.cs.walkMap(this.state).tiles.has(this.player.cell)) return this.beginFall('floor');
    this.takeStock(true);
  }

  /** Fold Mode is open as the clock's tick ends: the console's options (what blocks them) and the picture follow the new state. */
  private refreshFold() {
    const f = this.fold!;
    f.options = this.cs.consoleActions(f.console, this.state);
    f.index = Math.min(f.index, f.options.length - 1);
    f.grab = this.foldGrab(f.console, f.options);
    this.bodyProbe = null;
    this.world.handle.show(!!f.grab);
    this.showFoldOption();
  }

  /** A fold was chosen while the clock turns its groups: not now (the solver's actions are atoms). */
  private refuseWhileClockTurns() {
    this.sound.denied();
    this.hud.toast('時計仕掛けが動いている間は、動かせません', '', 1400);
  }

  /** The clock's tick ends with the section: the groups stay where it would have stopped them, the faces go dark. */
  private settleClock() {
    const auto = this.auto;
    this.auto = null;
    if (auto && !auto.jam) {
      this.state = this.cs.apply(this.state, auto.action);
      this.world.endAuto();
    }
    this.fall = null;
    this.hud.fade(0);
    this.world.updateClockFaces(0, null);
  }

  /** The player has been tipped off or has lost the floor under them: they drop, the screen goes dark, and updateFall puts them back. */
  private beginFall(cause: 'tip' | 'floor') {
    if (this.fall) return;
    this.fall = { t: 0, times: returnTimes(this.settings.reduceMotion), cause, from: this.player.cell, vy: 0, pos: this.player.pos.clone(), placed: false };
    this.sound.fall(this.settings.reduceMotion);
  }

  /**
   * The return: about 0.4 s of falling (not with reduceMotion), a fade to dark, then they stand on the last cell of a module that
   * never moves (clockwork.ts respawnCell), and the screen comes up. The puzzle's state is not changed and the hint clock is not
   * reset. If the clock is still turning its groups when the screen is dark, they are put down on a cell it leaves be, else after it.
   */
  private updateFall(dt: number) {
    const f = this.fall;
    if (!f || (this.mode !== 'play' && this.mode !== 'fold' && this.mode !== 'anim')) return;
    f.t += dt;
    if (f.t < f.times.fall) {
      f.vy -= 14 * dt;
      f.pos.y += f.vy * dt;
      this.player.carry(dt, f.pos, this.player.yaw, true);
    }
    const dark = f.times.fall + f.times.out;
    if (!f.placed && f.t >= dark) {
      const start = cellKey(this.cs.stage.checkpoints.find((c) => c.id === this.section.start)!.at);
      const to = respawnCell(this.cs, this.state, this.lastSolid, start);
      if (!to || (this.auto && !this.auto.walk.tiles.has(to))) f.t = dark; // (still dark, waiting for the clock's turn to be over)
      else {
        this.player.land(to, this.walkMapNow(), this.player.yaw);
        this.rig.cut();
        f.placed = true;
        this.telemetry.log({ type: 'respawn', section: this.section.id, from: f.from, to, reason: f.cause });
        this.takeStock(false);
      }
    }
    const { dark: level, part } = returnFade(f.times, f.t);
    this.hud.fade(level);
    if (part === 'done') this.fall = null;
  }

  /**
   * Hints come after `firstHintSec` / `secondHintSec` without progress. Progress means a fold that brings the goal
   * closer: folding back and forth or resetting does not restart the clock, so a player who flails still gets help.
   */
  private updateHints() {
    const sec = this.section;
    const t = sectionTunables(this.data.tunables.sections, sec.id);
    if (this.director || this.swing || this.live || this.auto?.ride || this.fall) return;
    const idle = this.time - this.run.lastProgress;
    const want: 0 | 1 | 2 = idle > t.secondHintSec ? 2 : idle > t.firstHintSec ? 1 : 0;
    const raise = want > this.run.hintTier;
    const retarget = this.run.hintStale && this.run.hintTier > 0;
    this.run.hintStale = false;
    if (!raise && !retarget) return;
    if (raise) this.run.hintTier = want;
    const next = nextMove(this.cs, sec.id, this.state, this.player.cell);
    if (!next) return;
    if (raise) {
      this.run.hints++;
      this.telemetry.log({ type: 'hint', section: sec.id, tier: want === 2 ? 2 : 1 });
    }
    const a = next.action;
    this.world.highlightConsole('console' in a ? a.console : null);
    this.world.highlightHandle(a.kind === 'step' ? a.handle : null);
    this.hud.hint(this.hintText(this.run.hintTier === 1 ? 1 : 2, next));
  }

  /**
   * Tier 1 only says where to look; tier 2 names the console or handle and the move, and where to stand when that is not where
   * the player is (clockwork.ts standingPlace). A wait says to wait: where, when the plan has the player spend it somewhere else.
   */
  private hintText(tier: 1 | 2, next: PlanMove): string {
    const a = next.action;
    const where = standingPlace(this.cs, this.state, next, this.player.cell);
    if (a.kind === 'wait') return where ? `${where}で、少し待ってみよう。` : '少し待ってみよう。';
    if (a.kind === 'step') {
      if (tier === 1) return '光っている把手を探してみよう。';
      const h = this.cs.handles.get(a.handle)!;
      return `「${h.label?.ja ?? '把手'}」のそば${where ? `（${where}）` : ''}で <kbd>${a.dir > 0 ? 'E' : 'Q'}</kbd> を押して回してみよう。`;
    }
    if (tier === 1) return '脈打つように光っている操作盤を調べてみよう。';
    const c = this.cs.consoles.get(a.console)!;
    return `「${c.label?.ja ?? '操作盤'}」で「${this.actionLabel(a)}」を試してみよう。`;
  }

  private consolePrompt(id: string): string {
    return `<kbd>E</kbd> ${this.cs.consoles.get(id)!.label?.ja ?? 'コンソール'}を起動`;
  }

  private openFold(consoleId: string, index = 0) {
    const options = this.cs.consoleActions(consoleId, this.state);
    if (!options.length) return;
    this.fold = { console: consoleId, options, index, browsed: new Set([index]), grab: this.foldGrab(consoleId, options) };
    this.mode = 'fold';
    // the cursor has to be seen and moved to take hold of anything: the lock is let go of (and taken back when Fold Mode closes)
    if (!this.automated && document.pointerLockElement) {
      this.lockBeforeFold = true;
      document.exitPointerLock();
    }
    this.handleHot = 0;
    this.bodyProbe = null;
    this.world.handle.show(!!this.fold.grab);
    this.endEstablish(false); // Fold Mode takes the diorama over, with the room its panel needs
    this.rig.setDiorama(this.dioramaOf('fold'));
    // the section's intro text would stand over the preview; a hint that helps with the choice (the player is stuck) stays
    this.hud.holdHint(this.hud.hintIs(this.section.intro?.ja));
    this.hud.prompt(null);
    this.world.setGuidanceHidden(true); // the guidance columns would stand in front of the preview
    this.sound.select();
    this.showFoldOption();
  }

  private showFoldOption() {
    const f = this.fold!;
    const opt = f.options[f.index];
    const target = this.cs.apply(this.state, opt.action);
    const c = this.cs.consoles.get(f.console)!;
    const g = this.cs.groups.get(c.controls)!;
    // (the panel counts the tiles this fold opens from the console's cell, and the preview lights the same ones; a blocked fold opens nothing)
    const reach = reachChange(this.cs, this.state, target, cellKey(c.at));
    const blocked = opt.blockedBy.length > 0;
    this.lit = blocked ? [] : litTiles(this.cs, target, reach.gained);
    this.anchors = this.captionAnchors(g.id, target, blocked);
    this.world.setReduceMotion(this.settings.reduceMotion);
    this.world.preview(opt.action, opt.blockedBy, this.lit, this.lineScale());
    this.hud.fold({
      title: g.label?.ja ?? g.id,
      index: f.index,
      count: f.options.length,
      label: this.actionLabel(opt.action),
      blocked: blocked ? opt.blockedBy.map((b) => this.moduleName(b)).join('、') : null,
      fix: blocked ? this.blockerFix(opt.blockedBy) : null,
      frees: blocked ? [] : this.freedActions(f.console, target),
      opens: reach.gained.length,
      closes: reach.lost.length,
    });
  }

  /**
   * Where the two captions of the preview stand: on the part of the group that is away from where it will be, and on the part of it
   * that is away from where it is now (no 'now' caption for a group that turns about its own middle: it stays where it is).
   */
  private captionAnchors(group: string, target: PuzzleState, blocked: boolean) {
    const of = (s: PuzzleState) => this.cs.worldBoxes(s).filter((b) => this.cs.modules.find((m) => m.id === b.module)?.group === group);
    const was = of(this.state);
    const will = of(target);
    const now = awayFrom(was, will);
    const then = awayFrom(will, was) ?? topCentre(will);
    if (!then) return null;
    return { now: now && new THREE.Vector3(now.x, now.y, now.z), then: new THREE.Vector3(then.x, then.y, then.z), blocked };
  }

  /** How much wider the preview's lines are drawn than their base width, so that they are about as wide on the screen in every section and window (previewLook.lineScale). */
  private lineScale(): number {
    const canvas = this.engine.renderer.domElement;
    const height = canvas.clientHeight || 1;
    const view = this.dioramaOf('fold');
    const pose = view.pose(this.engine.camera.aspect);
    const metre = height / (2 * pose.pos.distanceTo(view.centre) * Math.tan(THREE.MathUtils.degToRad(pose.fov) / 2));
    return lineScale(metre);
  }

  /** Where the thing in the way can be moved from, e.g. 腕の塔は「塔の操作盤（岩棚）」で動かせる. Prefers a console the player can walk to. */
  private blockerFix(blockedBy: string[]): string | null {
    const wm = this.cs.walkMap(this.state);
    const here = wm.region.get(this.player.cell);
    for (const id of blockedBy) {
      const group = this.cs.modules.find((m) => m.id === id)?.group;
      if (!group) continue;
      const movers = this.section.consoles.map((k) => this.cs.consoles.get(k)!).filter((k) => k.controls === group);
      const near = movers.filter((k) => wm.region.get(cellKey(k.at)) === here);
      const dist = (k: (typeof movers)[number]) => {
        const p = cellFloor(k.at);
        return Math.hypot(p[0] - this.player.pos.x, p[2] - this.player.pos.z);
      };
      const pick = (near.length ? near : movers).sort((a, b) => dist(a) - dist(b))[0];
      if (pick) return `${this.moduleName(id)}は「${pick.label?.ja ?? pick.id}」で動かせる`;
    }
    return null;
  }

  /**
   * Actions of the section's other consoles that this option would free from interference. Only the freeing side is
   * shown: in the Fold Gate the move that reaches the ledge is exactly the one that blocks the street.
   */
  private freedActions(consoleId: string, target: PuzzleState): string[] {
    const moving = this.cs.consoles.get(consoleId)!.controls;
    const out: string[] = [];
    for (const id of this.section.consoles) {
      const c = this.cs.consoles.get(id)!;
      if (c.controls === moving) continue;
      const before = new Map(this.cs.consoleActions(id, this.state).map((o) => [actionKey(o.action), o.blockedBy.length > 0]));
      for (const o of this.cs.consoleActions(id, target))
        if (before.get(actionKey(o.action)) && !o.blockedBy.length)
          out.push(`「${c.label?.ja ?? id}」で「${this.actionLabel(o.action)}」ができるようになる`);
    }
    return out.slice(0, 2);
  }

  private updateFold() {
    const f = this.fold!;
    if (this.input.hit('Escape', 'KeyQ') || this.input.rightClick) return this.closeFold(false);
    if (this.drag || this.world.animating) return; // (a pointer has the group, or it is on its way: the keys and the wheel wait)
    let d = 0;
    if (this.input.hit('KeyA', 'ArrowLeft') || this.input.wheel < 0) d = -1;
    if (this.input.hit('KeyD', 'ArrowRight') || this.input.wheel > 0) d = 1;
    if (d) {
      f.index = (f.index + d + f.options.length) % f.options.length;
      f.browsed.add(f.index);
      this.sound.select();
      this.showFoldOption();
    }
    if (this.input.hit('KeyE', 'Enter', 'Space')) {
      const opt = f.options[f.index];
      if (opt.blockedBy.length) return this.refuse(opt);
      this.commit(opt.action);
    }
  }

  // ---- Fold Mode's drag: the handle and the group itself, taken hold of by a pointer (drag.ts has the maths) ----

  /** How the console's group turns and where its wheel stands; null for a console whose options are not turns about one axis. */
  private foldGrab(consoleId: string, options: FoldSession['options']): FoldGrab | null {
    const c = this.cs.consoles.get(consoleId)!;
    const group = c.controls;
    const motions = options.map((o) => this.cs.motionOf(this.state, o.action));
    if (!motions.length || motions.some((m) => m.axis !== motions[0].axis)) return null;
    const axisName = motions[0].axis;
    const axis = AXES[axisName].clone();
    const pivot = new THREE.Vector3(...motions[0].pivot);
    const ids = new Set(this.cs.modules.filter((m) => m.group === group).map((m) => m.id));
    const boxes = this.cs.worldBoxes(this.state).filter((b) => ids.has(b.module));
    // the side the diorama camera is on at rest, so the wheel does not change sides as the player looks round
    const rest = this.dioramaOf('fold').pose(this.engine.camera.aspect).pos;
    const side = sideOf(axis, pivot, rest);
    const angles = stopAngles(motions.map((m) => m.quarters));
    const ref = AXES[axisName === 'y' ? 'x' : 'y'].clone();
    // a group is not carried through what its fold would hit: the turn towards a blocked stop ends where the sweep meets something
    const range = rangeOf(angles);
    const reach = { ...range };
    options.forEach((o, i) => {
      if (!o.blockedBy.length) return;
      const clear = this.cs.sweepClearance(this.state, o.action);
      if (angles[i] > 0) reach.hi = Math.min(reach.hi, clear);
      else reach.lo = Math.max(reach.lo, clear);
    });
    return { group, axisName, axis, pivot, side, spot: handleSpot(boxes, pivot, axis, side, HANDLE.clearance), angles, range, reach, ref };
  }

  /** The wheel as it is drawn now, and how far a pointer may be from its middle (CSS px) to take hold of it. */
  private handleView(grab: FoldGrab, vp: { width: number; height: number }, touch: boolean) {
    const cam = this.engine.camera;
    cam.updateMatrixWorld();
    const toCam = cam.position.clone().sub(grab.spot);
    const distance = toCam.length();
    toCam.divideScalar(distance);
    const normal = wheelNormal(grab.axis.clone().multiplyScalar(grab.side), toCam);
    const radius = wheelRadius(distance, cam.fov, vp.height, HANDLE.px, HANDLE.min, HANDLE.max);
    const perMetre = vp.height / (2 * distance * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2));
    const centre = toPixel(cam, grab.spot, vp);
    const reach = Math.max(HANDLE.grabMin, radius * perMetre + 8) + (touch ? HANDLE.touch : 0);
    return { normal, radius, centre, reach, perMetre };
  }

  /** What a pointer at `p` would take hold of: the handle, else the group's own solid (unless something else is in front of it). */
  private pickGrab(p: PointerSample): { kind: 'handle' } | { kind: 'body'; point: THREE.Vector3 } | null {
    const grab = this.fold?.grab;
    if (!grab) return null;
    const vp = { width: p.width, height: p.height };
    const v = this.handleView(grab, vp, p.type === 'touch');
    if (v.centre && Math.hypot(p.x - v.centre.x, p.y - v.centre.y) <= v.reach) return { kind: 'handle' };
    // (the boxes are where the last frame drew them: that is what the pointer sees)
    const point = this.world.pickBody(pixelRay(this.engine.camera, p.x, p.y, vp), grab.group);
    return point ? { kind: 'body', point } : null;
  }

  private grabDown(p: PointerSample): boolean {
    const f = this.fold;
    const grab = f?.grab;
    if (this.mode !== 'fold' || !f || !grab || this.drag || this.world.animating || this.director || this.auto) return false;
    const hit = this.pickGrab(p);
    if (!hit) return false;
    const cam = this.engine.camera;
    const vp = { width: p.width, height: p.height };
    const up = UP.clone().applyQuaternion(cam.quaternion);
    let tracker: AngleTracker;
    if (hit.kind === 'handle') {
      const v = this.handleView(grab, vp, p.type === 'touch');
      tracker = new AngleTracker(handleWheel(grab.spot, v.normal, grab.side), v.radius * HANDLE.hub, up);
    } else tracker = new AngleTracker(bodyWheel(grab.axis, grab.pivot, hit.point, cam.position.clone().sub(hit.point).normalize()), BODY_HUB, up);
    tracker.update(pixelRay(cam, p.x, p.y, vp)); // (the angle counts from where the press is)
    this.drag = { kind: hit.kind, tracker, x0: p.x, y0: p.y, live: false, angle: 0, near: REST, shown: 0, settling: false };
    return true;
  }

  private grabMove(p: PointerSample) {
    const f = this.fold;
    const d = this.drag;
    const grab = f?.grab;
    if (!f || !d || !grab || d.settling) return;
    const turn = d.tracker.update(pixelRay(this.engine.camera, p.x, p.y, { width: p.width, height: p.height }));
    if (!d.live) {
      if (Math.hypot(p.x - d.x0, p.y - d.y0) < (p.type === 'touch' ? DRAG_SLOP.touch : DRAG_SLOP.mouse)) return;
      d.live = true;
      this.world.beginDrag(grab.group, grab.axisName);
      this.showFoldRest();
    }
    d.angle = clampTo(turn, grab.range);
    d.shown = clampTo(d.angle, grab.reach);
    this.world.setDragAngle(d.shown);
    const near = nearestStop(d.angle, grab.angles);
    if (near === d.near) return;
    d.near = near;
    if (near === REST) this.showFoldRest();
    else {
      f.index = near;
      f.browsed.add(near);
      this.sound.select();
      this.showFoldOption(); // (the colours, the tiles and the panel follow the stop that is nearest)
    }
  }

  /** The pointer has let go. Near the pose it started in: nothing. At a free stop: the fold, from where the group is. At a blocked one: refused. */
  private grabUp() {
    const f = this.fold;
    const d = this.drag;
    const grab = f?.grab;
    if (!f || !d || !grab) return;
    if (!d.live) {
      this.drag = null; // (a press that did not move: nothing)
      return;
    }
    const r = releaseAt(d.angle, grab.angles, f.options.map((o) => o.blockedBy.length > 0));
    if (r.kind === 'move') return this.commit(f.options[r.index].action, d.shown);
    d.settling = true;
    if (r.kind === 'blocked') this.refuse(f.options[r.index]); // (the same denial as E on a blocked option: the panel already says what is in the way)
    this.showFoldOption();
    this.world.settleDrag(d.shown, { refused: r.kind === 'blocked', reduceMotion: this.settings.reduceMotion, durationScale: this.foldScale }, () => {
      this.drag = null;
      if (this.fold) this.showFoldOption(); // (the group is home, and the puzzle's own state has taken the preview away: the option on view is shown again)
    });
  }

  /** The pointer was taken away (a gesture, the window lost focus): the group goes back where it was, at once. */
  private grabCancel() {
    if (!this.drag) return;
    this.drag = null;
    this.world.endDrag();
    if (this.fold) this.showFoldOption();
  }

  /** A blocked option was chosen (E, or a drag let go of at it): the denial, and what the improvement loop is told. */
  private refuse(opt: FoldSession['options'][number]) {
    this.sound.denied();
    this.telemetry.log({
      type: 'action', section: this.section.id, console: this.fold!.console, action: actionKey(opt.action), ok: false,
      blockedBy: opt.blockedBy, cell: this.player.cell,
    });
  }

  /** The panel and the preview while the group is held near the pose it started in: no colours or tiles, and a line that says letting go changes nothing. */
  private showFoldRest() {
    const f = this.fold!;
    this.lit = [];
    this.anchors = null;
    this.world.setReduceMotion(this.settings.reduceMotion);
    this.world.preview(null, [], []);
    const g = this.cs.groups.get(this.cs.consoles.get(f.console)!.controls)!;
    this.hud.fold({
      title: g.label?.ja ?? g.id, index: f.index, count: f.options.length, label: '動かさない', blocked: null, fix: null, frees: [], opens: 0, closes: 0, rest: true,
    });
  }

  private setCursor(cursor: string) {
    if (cursor === this.cursor) return;
    this.cursor = cursor;
    this.engine.renderer.domElement.style.cursor = cursor;
  }

  /**
   * Every step of Fold Mode: the cursor over what can be taken hold of, and the wheel where the camera has put it, turned with
   * the group (and lit while it is under the pointer or in the hand).
   */
  private updateGrabView(dt: number) {
    const f = this.mode === 'fold' ? this.fold : null;
    const grab = f?.grab;
    if (!f || !grab) return this.setCursor('');
    const canvas = this.engine.renderer.domElement;
    const vp = { width: canvas.clientWidth || 1, height: canvas.clientHeight || 1 };
    const p = this.input.pointer;
    const over = !this.drag && !this.world.animating && p && p.type !== 'touch' && !this.input.locked ? (this.pickGrab(p)?.kind ?? null) : null;
    this.setCursor(this.drag?.live ? 'grabbing' : over ? 'grab' : '');
    const want = this.drag?.live || over === 'handle' ? 1 : over === 'body' ? 0.5 : 0;
    this.handleHot += (want - this.handleHot) * (1 - Math.exp(-dt * 14));
    const v = this.handleView(grab, vp, false);
    this.world.handle.place(
      {
        centre: grab.spot, normal: v.normal, up: UP.clone().applyQuaternion(this.engine.camera.quaternion), ref: grab.ref, radius: v.radius,
        spin: grab.side * this.world.dragTurn, range: grab.range, hot: this.handleHot,
      },
      this.time,
      this.settings.reduceMotion,
    );
  }

  /**
   * The lit tiles that cannot be seen (off the window, under the panel or a caption) are pointed to from the edge, with a count:
   * what the picture shows and what the markers add up to are the panel's number (edgeMarks.ts).
   */
  private updateEdgeMarks() {
    const canvas = this.engine.renderer.domElement;
    const view = { width: canvas.clientWidth || 1, height: canvas.clientHeight || 1 };
    const cam = this.engine.camera;
    if (this.mode !== 'fold') {
      this.edgeState = { seen: 0, marks: [] };
      this.hud.edgeMarks([]);
      this.hud.captions([]);
      return;
    }
    cam.updateMatrixWorld();
    const covered = this.hud.coverRects();
    // the captions: where the group is now, and where it will be
    const a = this.anchors;
    const spots = a
      ? ([['now', a.now], ['then', a.then]] as const).flatMap(([kind, at]) => {
          const p = at && toPixel(cam, at, view);
          return p ? [{ ...p, kind: kind as 'now' | 'then', blocked: a.blocked }] : [];
        })
      : [];
    this.hud.captions(visibleCaptions(spots, view, covered));
    if (!this.lit.length) {
      this.edgeState = { seen: 0, marks: [] };
      this.hud.edgeMarks([]);
      return;
    }
    const points = this.lit.map((t) => toPixel(cam, new THREE.Vector3(t.x, t.y, t.z), view) ?? { x: view.width / 2, y: view.height * 3 });
    this.edgeState = edgeMarks(points, view, covered);
    this.hud.edgeMarks(this.edgeState.marks);
  }

  /** Take the mouse lock back after Fold Mode (a key press is no gesture the browser accepts for this: the next click takes it if it refused). */
  private retakeLock() {
    this.input.requestLock();
    if (this.relockArmed) return;
    this.relockArmed = true;
    window.addEventListener('pointerdown', () => {
      this.relockArmed = false;
      if (this.mode === 'play') this.input.requestLock();
    }, { once: true });
  }

  private foldView() {
    const f = this.fold;
    const grab = f?.grab;
    if (!f || !grab || this.mode !== 'fold') return null;
    const canvas = this.engine.renderer.domElement;
    const vp = { width: canvas.clientWidth || 1, height: canvas.clientHeight || 1 };
    const v = this.handleView(grab, vp, false);
    const deg = (r: number) => (r * 180) / Math.PI;
    return {
      console: f.console, group: grab.group, index: f.index, angles: grab.angles.map(deg), range: { lo: deg(grab.range.lo), hi: deg(grab.range.hi) },
      reach: { lo: deg(grab.reach.lo), hi: deg(grab.reach.hi) },
      blocked: f.options.map((o) => o.blockedBy.length > 0),
      /** The camera has come to rest in the diorama (the handle stands still on screen from here). */
      arrived: this.rig.arrived,
      handle: v.centre ? { x: v.centre.x, y: v.centre.y, reach: v.reach, radiusPx: v.radius * v.perMetre } : null,
      drag: this.drag ? { live: this.drag.live, angle: deg(this.drag.angle), shown: deg(this.drag.shown), near: this.drag.near, settling: this.drag.settling, kind: this.drag.kind } : null,
      cursor: this.cursor,
      turn: deg(this.world.dragTurn),
      animating: this.world.animating,
    };
  }

  /** Screen point (CSS px) of the handle's rim, or of a point on the group, once the group has been turned by `turn` radians. */
  private grabPoint(kind: 'handle' | 'body', turn: number) {
    const grab = this.fold?.grab;
    if (!grab) return null;
    const canvas = this.engine.renderer.domElement;
    const vp = { width: canvas.clientWidth || 1, height: canvas.clientHeight || 1 };
    const cam = this.engine.camera;
    cam.updateMatrixWorld();
    if (kind === 'handle') {
      const v = this.handleView(grab, vp, false);
      const { e1, e2 } = planeBasis(v.normal, grab.ref);
      const psi = grab.side * turn; // (the wheel turns with the group, the same way when the handle is on the + end, the other way on the - end)
      return toPixel(cam, grab.spot.clone().addScaledVector(e1, Math.cos(psi) * v.radius * 0.88).addScaledVector(e2, Math.sin(psi) * v.radius * 0.88), vp);
    }
    // a point of the group the pointer can take hold of, found once (while the group is at rest) and then followed as it turns
    if (!this.bodyProbe) {
      this.engine.scene.updateMatrixWorld();
      const handle = this.handleView(grab, vp, false);
      for (const c of this.world.groupSamplePoints(grab.group)) {
        const px = toPixel(cam, c, vp);
        if (!px || px.x < 0 || px.y < 0 || px.x > vp.width || px.y > vp.height * 0.7) continue;
        if (handle.centre && Math.hypot(px.x - handle.centre.x, px.y - handle.centre.y) < handle.reach + 12) continue; // (that press would take the handle)
        this.bodyProbe = this.world.pickBody(pixelRay(cam, px.x, px.y, vp), grab.group);
        if (this.bodyProbe) break;
      }
    }
    return this.bodyProbe ? toPixel(cam, this.bodyProbe.clone().sub(grab.pivot).applyAxisAngle(grab.axis, turn).add(grab.pivot), vp) : null;
  }

  private closeFold(committed: boolean) {
    const f = this.fold;
    if (f) this.telemetry.log({ type: 'preview', section: this.section.id, console: f.console, browsed: f.browsed.size, committed });
    this.fold = null;
    this.drag = null;
    if (!committed) this.world.endDrag(); // (a fold that goes on from where the pointer let go of the group keeps what the drag set up)
    this.world.handle.show(false);
    this.setCursor('');
    this.lit = [];
    this.anchors = null;
    this.world.setReduceMotion(this.settings.reduceMotion);
    this.world.preview(null, [], []);
    this.hud.fold(null);
    this.hud.holdHint(false);
    if (this.lockBeforeFold) {
      this.lockBeforeFold = false;
      this.retakeLock();
    }
    if (!committed) {
      this.rig.setFrame(null);
      this.rig.setDiorama(null);
      this.world.setGuidanceHidden(false);
      this.mode = 'play';
    }
  }

  /** `from`: the group has been turned by hand and let go of at this angle (radians about its axis): the fold goes on from there. */
  private commit(a: Action, from?: number) {
    if (this.auto && from === undefined) return this.refuseWhileClockTurns(); // (a drag cannot be under way: the clock waits for it, and grabDown does not take hold meanwhile)
    const sec = this.section;
    this.endEstablish(false); // (a fold made without Fold Mode, from the debug hooks)
    this.closeFold(true);
    this.hud.prompt(null);
    this.mode = 'anim';
    this.run.actions++;
    this.telemetry.log({ type: 'action', section: sec.id, console: a.console, action: actionKey(a), ok: true, cell: this.player.cell });
    const c = this.cs.consoles.get(a.console)!;
    const g = this.cs.groups.get(a.group)!;
    const scale = this.foldScale;
    this.world.pulse(new THREE.Vector3(...cellFloor(c.at)));
    const big = a.group === 'g_street';
    this.city.wave(new THREE.Vector3(...g.pivot), big ? 0.85 : 0.3, big ? 55 : 90, big ? 2.6 : 1.6);
    const turn = (this.cs.motionOf(this.state, a).quarters * Math.PI) / 2;
    const share = from === undefined ? 1 : Math.min(1, Math.abs(turn - from) / Math.abs(turn)); // (the rumble is as long as what is left of the turn)
    this.sound.fold(((g.durationMs ?? 2000) / 1000) * scale * share);
    this.world.highlightConsole(null);
    this.world.highlightHandle(null);
    this.hud.hint(null);
    this.frameFold(a, from !== undefined);
    const reduceMotion = this.settings.reduceMotion;
    this.world.startAction(a, scale, ({ joined }) => {
      this.state = this.world.state;
      this.mode = 'play';
      this.rig.setFrame(null);
      this.rig.setDiorama(null);
      this.world.setGuidanceHidden(false);
      this.sound.joined(joined); // one note, a step higher each, for every path the fold joined
      const left = remainingActions(this.cs, sec.id, this.state, this.player.cell);
      if (left !== null && left < this.run.remaining) {
        // the goal came closer: the hint clock starts over
        this.run.lastProgress = this.time;
        this.run.hintTier = 0;
      } else this.run.hintStale = true;
      if (left !== null) this.run.remaining = left;
      else this.hud.hint('ここからは先に進めないようです。<kbd>R</kbd> でこのパズルをやり直せます。');
    }, { reduceMotion, onStop: () => this.sound.thud(reduceMotion), from });
  }

  /**
   * Camera for the fold itself: the diorama of Fold Mode stays (FOLD_CAMERA), or else a view of the moving part. Turns about
   * the vertical stay framed from above. A tipping motion is watched so the swing happens in the picture instead of towards
   * the lens: something hinged at one end (the street) from behind its hinge, looking the way it will lie, like a drawbridge
   * seen from its gate; something turning about its middle (the cube) along its axis, from whichever side has the clearer view.
   */
  private frameFold(a: Action, byHand = false) {
    // (a fold the player has already turned most of the way by hand has a few tenths of a second left: the view they were watching it in stays)
    if (byHand || (this.foldCameras[a.group] ?? 'diorama') === 'diorama') return this.rig.setDiorama(this.dioramaOf('fold')); // Fold Mode's view stays
    this.rig.setDiorama(null);
    const target = this.cs.apply(this.state, a);
    const fr = this.world.framing(a.group, [this.state, target], this.player.pos);
    const motion = this.cs.motionOf(this.state, a);
    if (motion.axis === 'y') return this.rig.setFrame(fr.center, fr.radius, this.player.pos);
    const r = fr.radius * (this.engine.camera.aspect < 1 ? 1.45 : 1); // a tall frame shows less to the sides
    const pivot = new THREE.Vector3(...motion.pivot);
    const lie = this.world.groupCentre(a.group, target).sub(pivot).setY(0);
    const height = Math.max(this.player.pos.y + 6, fr.center.y + r * 0.55 + 4);
    let shots: THREE.Vector3[];
    if (lie.length() > fr.radius * 0.5) {
      const behind = lie.normalize().negate();
      shots = [pivot.clone().addScaledVector(behind, r * 1.5).setY(Math.max(height, pivot.y + r * 1.1 + 4))];
    } else {
      const hinge = motion.axis === 'x' ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
      const towardsPlayer = this.player.pos.clone().sub(fr.center).setY(0).normalize();
      shots = [hinge, hinge.clone().negate()].map((h) => {
        // a quarter profile turned away from the player, so the avatar does not stand in the middle of the shot
        const dir = [0.38, -0.38].map((t) => h.clone().applyAxisAngle(UP, t)).sort((p, q) => p.dot(towardsPlayer) - q.dot(towardsPlayer))[0];
        return fr.center.clone().addScaledVector(dir, r * 2).setY(height);
      });
    }
    this.rig.setFrame(fr.center, fr.radius, this.player.pos, this.rig.clearestShot(fr.center, shots));
  }

  /** How much longer or shorter than designed the fold animations run. */
  get foldScale() {
    return this.data.tunables.fold.durationScale * (this.settings.reduceMotion ? 0.7 : 1);
  }

  private resetSection(reason: 'manual' | 'softlock') {
    const sec = this.section;
    this.abortMotion(); // (a swing in the air, or a group on its way: neither goes on after the puzzle starts over)
    const init = this.cs.initialState();
    const next: Record<string, number> = { ...this.state };
    for (const g of sec.groups) next[g] = init[g];
    this.state = next;
    this.world.setState(next, false);
    const cp = this.cs.stage.checkpoints.find((c) => c.id === sec.start)!;
    this.player.place(cp.at, cp.facing, this.cs.walkMap(this.state));
    this.endEstablish(true);
    this.rig.snapBehind(this.player.root.rotation.y);
    this.hud.flash();
    this.run.resets++;
    // starting over is not progress: the hint clock keeps running, and a shown hint points at the first step again
    this.run.remaining = this.run.optimal;
    this.run.hintStale = true;
    this.world.highlightConsole(null);
    this.world.highlightHandle(null);
    this.hud.hint(null);
    this.telemetry.log({ type: 'reset', section: sec.id, reason });
  }

  private clearSection() {
    const sec = this.section;
    this.settleClock();
    const sec_ms = Math.round(this.run.elapsed * 1000); // (game time of play: no title, pause, establishing view or finale in it)
    const lap = recordBest(bestKey(this.cs.stage.stageId, sec.id), sec_ms / 1000);
    this.results.push({ name: sec.name.ja, sec: sec_ms / 1000, best: lap.best, actions: this.run.actions, optimal: this.run.optimal });
    this.hud.lapTime(fmtTime(lap.time), lap.record && lap.previous !== null ? `ベスト更新（前は ${fmtTime(lap.previous)}）` : lap.record ? 'ベスト（初めて）' : `ベスト ${fmtTime(lap.best)}`, lap.record);
    this.telemetry.log({
      type: 'section_clear', section: sec.id, ms: sec_ms, actions: this.run.actions, optimal: this.run.optimal,
      hints: this.run.hints, resets: this.run.resets,
    });
    this.telemetry.flush();
    this.hud.prompt(null);
    if (this.sectionIndex + 1 < this.cs.stage.sections.length) {
      this.sound.passage();
      this.world.crossExit(this.player.cell); // the exit's mark flares as it is crossed
      this.enterSection(this.sectionIndex + 1, true);
    } else this.startFinale();
  }

  private startFinale() {
    this.mode = 'finale';
    this.finaleClock = 0;
    // the area is cleared the moment its gate opens: a player who closes the page during the finale keeps the way on
    if (!this.shots && !this.director) markCleared(this.areaId);
    this.showIntro = null;
    this.endEstablish(true);
    const gate = new THREE.Vector3(...cellFloor(this.cs.stage.goal.at));
    this.rig.setCinematic(gate.clone().add(new THREE.Vector3(26, 22, 30)), gate.clone().add(new THREE.Vector3(0, 6, 0)));
    this.world.setGuidanceHidden(true);
    this.world.openGate();
    this.city.wave(gate, 1.25, 45, 3.2);
    this.sound.chime();
    this.hud.toast(`${this.clearName} 踏破`, 'THE FOLD IS OPEN', 5200);
    this.telemetry.log({ type: 'game_clear', ms: Math.round((this.time - this.gameStart) * 1000) });
    this.telemetry.flush();
  }

  private showClear() {
    this.mode = 'clear';
    if (this.director) return; // the demo ends on the city, not on the feedback form
    document.exitPointerLock?.();
    const to = nextArea(this.areaId, this.data.area?.available ?? new Set());
    this.hud.clear(
      { totalSec: this.time - this.gameStart, sections: this.results },
      (fb) => {
        this.telemetry.log({ type: 'feedback', ...fb });
        this.telemetry.log({ type: 'session_end', reason: 'clear', section: this.section.id, cell: this.player.cell });
        this.telemetry.flush();
      },
      () => location.reload(),
      `${this.clearName} 踏破`,
      to ? {
        label: `${to.name}へ進む`,
        onNext: (fb, sent) => {
          // what was filled in but not sent is sent now: leaving is the end of this form
          if (!sent && (fb.fun !== undefined || fb.difficulty !== undefined || fb.clarity !== undefined || fb.text)) this.telemetry.log({ type: 'feedback', ...fb });
          this.telemetry.log({ type: 'session_end', reason: 'next', section: this.section.id, cell: this.player.cell });
          this.telemetry.flush(true); // (the page is about to be left: a beacon, not a request that the navigation would cancel)
          location.assign(areaUrl(to.id, this.areaId, location.href));
        },
      } : undefined,
    );
  }

  /** What the stage is called on the clear screen and in the finale: its area's name, else the stage's own title. */
  private get clearName(): string {
    return areaOf(this.areaId)?.name ?? this.cs.stage.title.ja;
  }

  private openPause() {
    if (this.mode === 'fold') this.closeFold(false);
    this.resumeMode = this.mode === 'anim' ? 'anim' : 'play';
    this.mode = 'pause';
    document.exitPointerLock?.(); // the dialog is clicked with the mouse: it must not be captured by a lock that is still on
    this.hud.pause(true, this.settings, (s) => this.applySettings(s), () => {
      this.hud.pause(false);
      this.mode = this.resumeMode;
      this.input.requestLock();
      // Escape is not a user gesture, so the browser may refuse the lock: take it on the next click instead
      if (!this.automated)
        window.addEventListener('pointerdown', () => this.mode === 'play' && this.input.requestLock(), { once: true }); // (play only: a press on Fold Mode's handle must not take the cursor away)
    }, 'pause', this.autoChoice);
  }

  private applySettings(s: Settings) {
    this.settings = s;
    this.telemetry.enabled = s.telemetry && this.telemetryAllowed;
    this.sound.setMuted(s.muted);
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...s, v: SETTINGS_VERSION }));
    } catch {
      /* private mode */
    }
  }

  actionLabel(a: Action): string {
    if (a.kind === 'set') {
      const g = this.cs.groups.get(a.group)!;
      if (g.kind === 'states' && g.stateLabels?.[a.to]) return g.stateLabels[a.to].ja;
      return `状態 ${a.to + 1}`;
    }
    const q = a.quarters;
    if (a.axis === 'x') return q === 1 ? '南へ転がす（90°）' : q === 3 ? '北へ転がす（90°）' : 'ひっくり返す（180°）';
    if (a.axis === 'z') return q === 1 ? '西へ転がす（90°）' : q === 3 ? '東へ転がす（90°）' : 'ひっくり返す（180°）';
    return q === 1 ? '左回りに回す（90°）' : q === 3 ? '右回りに回す（90°）' : '半回転させる（180°）';
  }

  private moduleName(id: string): string {
    if (id.startsWith('anchor:') || id === 'player') return 'あなたの立ち位置'; // (the player's own standing place: a console's stand, or where a handle's step finds them)
    const m = this.cs.modules.find((x) => x.id === id);
    if (m?.label) return m.label.ja;
    const g = m?.group ? this.cs.groups.get(m.group) : undefined;
    return g?.label?.ja ?? id;
  }

  /** Debug / automated-playtest hooks (enabled with ?debug=1). */
  debugApi() {
    return {
      game: this,
      cell: () => this.player.cell,
      mode: () => this.mode,
      /** The tier in use, the setting, and what auto knew and did (the GPU string, its guess, the measured median, the tier it chose). */
      quality: () => ({ quality: this.engine.quality, setting: this.settings.quality, scale: this.engine.renderScale, ...this.autoInfo }),
      section: () => this.section.id,
      start: () => this.begin(),
      teleport: (c: [number, number, number]) => {
        this.abortMotion();
        this.player.place(c, 'E', this.cs.walkMap(this.state));
      },
      /** The keys of the optimal plan from here (console actions, handle steps, waits). */
      solve: () => solveSection(this.cs, this.section.id, { state: this.state, cell: this.player.cell }).moves.map((m) => m.key),
      /** The optimal plan from here in full: each move with where to stand, where it leaves the player, and whether it rides. */
      moves: () => solveSection(this.cs, this.section.id, { state: this.state, cell: this.player.cell }).moves.map(({ key, at, to, ride, action }) => ({ key, at, to, ride, action })),
      /** What the swing, the turn and the ride are doing now (null when idle), and what the prompts say. */
      live: () => ({
        swing: this.swing
          ? { from: this.swing.step.from, to: this.swing.step.to, chain: this.swing.chain, k: this.swing.flight.k, open: this.swing.flight.open, chained: this.swing.flight.chained, seconds: this.swing.flight.seconds, phase: this.swing.flight.phase, speed: this.swing.flight.speed }
          : null,
        turn: this.live ? { handle: this.live.action.handle, dir: this.live.action.dir, group: this.live.group, ride: this.live.ride ? { to: this.live.ride.to } : null, progress: this.world.animProgress } : null,
        target: this.world.targetedHandleId,
        auto: this.auto ? { ride: this.auto.ride?.to ?? null, tipped: this.auto.tipped, jam: this.auto.jam } : null,
        fall: this.fall ? { t: this.fall.t, placed: this.fall.placed, cause: this.fall.cause, from: this.fall.from, ...returnFade(this.fall.times, this.fall.t) } : null,
        prompt: document.querySelector('.prompt.show')?.textContent ?? '',
        chain: document.querySelector('.chain.show')?.textContent ?? '',
        pos: [this.player.pos.x, this.player.pos.y, this.player.pos.z] as const,
        yaw: this.player.yaw,
        threads: { preview: this.world.previewThread.visible, hand: this.world.handThread.visible },
      }),
      act: (consoleId: string, key: string) => {
        const opt = this.cs.consoleActions(consoleId, this.state).find((o) => actionKey(o.action) === key);
        if (!opt || opt.blockedBy.length) return false;
        this.commit(opt.action);
        return true;
      },
      openFold: (id: string) => this.openFold(id),
      /** What Fold Mode's preview shows now (null when it shows nothing): the pose, the skin, the tiles and the blockers laid. */
      preview: () => this.world.previewInfo(),
      /** How many of the lit tiles can be seen, and the edge markers for the rest (null when Fold Mode is closed). */
      edgeMarks: () => (this.mode === 'fold' ? { lit: this.lit.length, seen: this.edgeState.seen, marks: this.edgeState.marks } : null),
      /** Make the option on show count as blocked by these pieces (the panel, the preview and E follow): to look at a red preview in a section the stage never blocks. */
      blockPreview: (by: string[]) => {
        const f = this.fold;
        if (!f) return false;
        f.options[f.index] = { ...f.options[f.index], blockedBy: by };
        this.showFoldOption();
        return true;
      },
      /** The option on show in Fold Mode: its index, and the options of the console with what blocks each. */
      foldOptions: () => (this.fold ? { index: this.fold.index, options: this.fold.options.map((o) => ({ key: actionKey(o.action), blockedBy: o.blockedBy })) } : null),
      /** Which camera a group's fold gets: the 'diorama' (default) or the purpose-made 'view'. */
      foldCamera: (group: string, kind: 'diorama' | 'view') => (this.foldCameras[group] = kind),
      /** The establishing view is running. */
      establishing: () => !!this.establish,
      diorama: (use: 'intro' | 'fold') => this.dioramaOf(use),
      /** What Fold Mode's drag shows now (null when Fold Mode is closed): where the handle is on screen, the stops, the turn. */
      foldView: () => this.foldView(),
      /** The screen point (CSS px) of the handle's rim, or of a point of the group, after the group has been turned by `deg` degrees. */
      grabPoint: (kind: 'handle' | 'body', deg: number) => this.grabPoint(kind, (deg * Math.PI) / 180),
      /** What a press at this screen point (CSS px) would take hold of: 'handle', 'body' or null. */
      pickAt: (x: number, y: number) => {
        this.engine.scene.updateMatrixWorld();
        const c = this.engine.renderer.domElement;
        return this.fold?.grab ? (this.pickGrab({ id: 0, type: 'mouse', x, y, width: c.clientWidth || 1, height: c.clientHeight || 1 })?.kind ?? null) : null;
      },
      /** Put the game in a section in a state, as a player walks into it (`stageShot` does it for the review shots, in a mode of its own). */
      scene: (index: number, state: Record<string, number>) => {
        this.abortMotion();
        this.state = state;
        this.world.setState(state, false);
        this.establish = null; // (an establishing view that a section's clear began is not this section's)
        this.enterSection(index, false);
        this.mode = 'play';
        this.rig.setDiorama(null);
      },
      /** The keys of the cells that can be walked on in the section now (for the review pictures: tools/review/capture.cjs). */
      walkCells: () => [...this.walkMapNow().tiles.keys()],
      /** The walk from where the player stands to the nearest of `targets`, as the cells to pass through (a thread's swing is one hop: not a neighbour). */
      route: (targets: string[]) => walkPath(this.walkMapNow(), this.player.cell, targets),
      /** The last cell the player stood on that no group moves (where the clockwork will put a rider it cannot carry on). */
      lastSolid: () => this.lastSolid,
      /** The section's clock: its phase and where it is in its cycle, the rhythm, and how full the arc of the first clock face shows (null: no clock). */
      clock: () =>
        this.clock && {
          phase: this.clock.phase, t: this.clock.t, dwellLeft: this.clock.dwellLeft, progress: this.clock.progress, fill: this.clock.fill, cycles: this.clock.cycles,
          groups: this.clock.spec.groups, period: this.clock.spec.period, dwell: this.clock.spec.dwell, move: this.clock.spec.move,
          face: this.clock.spec.groups.map((g) => this.world.clockFaceFill(g)), held: this.clock.held,
        },
      /** Put the clock `seconds` into a rest, at rest (sets a timing case up; the groups stay as the state has them). */
      setClock: (seconds: number) => this.clock?.setRest(seconds),
      /** How dark the screen is now (0 to 1). */
      fade: () => Number(document.querySelector<HTMLElement>('.fade')?.style.opacity || 0),
      /** The time card of the last section cleared, if it is up. */
      lapTime: () => document.querySelector('.laptime.show')?.textContent ?? '',
      /** The cells a handle can be used from now. */
      reach: (handle: string) => this.cs.handleReach(handle, this.state),
      /** Stop (or resume) the game's own clock while the frame loop goes on drawing: `simulate` then steps it by hand. */
      halt: (on: boolean) => {
        this.halted = on;
        this.last = performance.now();
        this.stepper.reset();
      },
      press: (code: string) => this.input.press(code),
      hold: (code: string, on: boolean) => this.input.hold(code, on),
      setYaw: (y: number) => (this.rig.yaw = y),
      /** Advance the simulation without rendering (fast, deterministic playtests). */
      simulate: (seconds: number, held: string[] = []) => {
        for (const k of held) this.input.hold(k, true);
        for (let t = 0; t < seconds; t += 1 / 60) this.step(1 / 60);
        for (const k of held) this.input.hold(k, false);
        // the wall-clock time this took is not game time: without this the frame loop would pay it back afterwards
        this.last = performance.now();
        this.stepper.reset();
        return { cell: this.player.cell, x: this.player.pos.x, z: this.player.pos.z, mode: this.mode, section: this.section.id };
      },
    };
  }
}

function round1(x: number) {
  return Math.round(x * 10) / 10;
}

/** `shots` (review mode) renders at quality high unless the URL says `q=`. */
function loadSettings(shots = false): Settings {
  const d: Settings = { sensitivity: 1, invertY: false, reduceMotion: false, quality: 'auto', telemetry: defaultConsent(), muted: false };
  let s = d;
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const { v, ...stored } = JSON.parse(raw) as Partial<Settings> & { v?: number };
      // (before version 2 the quality was stored with every other setting whether or not the player had chosen it: it is auto's to pick)
      if (v !== SETTINGS_VERSION) delete stored.quality;
      s = { ...d, ...stored };
    }
  } catch {
    /* ignore */
  }
  if (!isQualitySetting(s.quality)) s = { ...s, quality: 'auto' };
  const q = new URLSearchParams(location.search).get('q');
  if (isQualitySetting(q)) s = { ...s, quality: q };
  else if (shots) s = { ...s, quality: 'high' };
  return s;
}
