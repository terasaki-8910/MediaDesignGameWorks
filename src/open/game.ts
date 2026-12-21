// The loop and the modes of the open runtime (area 3): title -> play <-> pause -> ending -> clear. The movement and the rules are
// the core's (physics.ts, world.ts, aim.ts); this runs them at fixed steps, draws them with the game's engine, look, kit, background,
// character and camera rig, and speaks to the player through the game's HUD and sound. It sends no telemetry.
import * as THREE from 'three';
import { Sound } from '../game/audio.ts';
import { createBackground, setupEnvironment } from '../game/backdrop.ts';
import { GROUND_Y } from '../game/foldcity/sheet.ts';
import { fmtTime } from '../game/bestTimes.ts';
import { CameraRig, type CameraSettings } from '../game/camera.ts';
import { Engine } from '../game/engine.ts';
import type { Background } from '../game/foldcity/foldcity.ts';
import { Hud, escapeHtml, type KeyHelp, type Settings } from '../game/hud.ts';
import { Input } from '../game/input.ts';
import { Kit } from '../game/kit.ts';
import { LOOK, giltTakesSky, type Sun } from '../game/look.ts';
import { createMaterials, type Materials } from '../game/materials.ts';
import { cloakAvatar, type Avatar } from '../game/player.ts';
import { areaOf, areaUrl, markCleared, nextArea } from '../game/progress.ts';
import { OPEN_LEVEL_IDS } from './levels/index.ts';
import { FrameProbe, PLANS, isQualitySetting, stepDownFor, type Quality } from '../game/quality.ts';
import { Stepper } from '../game/stepper.ts';
import { defaultConsent } from '../game/telemetry.ts';
import { loadVrmAvatar } from '../game/vrmAvatar.ts';
import { loadWandererAvatar } from '../game/wandererAvatar.ts';
import proto from '../stages/proto.json';
import tunables from '../stages/tunables.json';
import type { VisualTheme } from '../core/types.ts';
import { OpenControls, type Button, type CameraPose } from './controls.ts';
import { OpenHud, type CompassTarget } from './hud.ts';
import { RESPAWN_TIME, checkTurn, createPlayer, idleInput, stepPlayer, tethersAt, type PlayerState } from './physics.ts';
import { pathAt } from '../game/swing.ts';
import { LevelView, planSupports, type SupportPlan } from './render.ts';
import { clearRun, loadRun, saveRun } from './save.ts';
import type { LevelDef, OpenEvent, V3 } from './types.ts';
import { OpenWorld } from './world.ts';

const SETTINGS_KEY = 'fold-city:settings';
/** The version of the stored settings of game.ts (from 2 on, the quality in them is the player's own choice). */
const SETTINGS_VERSION = 2;

export type Mode = 'title' | 'play' | 'pause' | 'ending' | 'clear';

/** The establishing view: a high view of the whole level that comes down behind the player over this many seconds. */
const ESTABLISH_SECONDS = 3;
/** The cinematic round the goal before the clear screen. */
const ENDING_SECONDS = 6;
/** How long a refusal stays on the prompt. */
const REFUSE_NOTE_SECONDS = 2.2;
/** A clockwork platform ticks this long before it moves (ms). */
const TICK_BEFORE_MS = 450;
/** The camera stands as far behind the player as in areas 1 and 2. */
const FOLLOW_DISTANCE = tunables.camera.distance;
/** The camera's pitch range here, and what keeps it off the floor when it looks up (camera.ts: FollowRange). */
const FOLLOW_RANGE = { pitchMin: -0.9, pitchMax: 1.25, lookUp: { raise: 1.2, shorten: 0.55 } };
/** The keys that end the establishing view (and, with a click, the mouse buttons). */
const SKIP_KEYS = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'KeyQ', 'KeyE'];
/** How much of the sky's reflection the gate's ring takes (world.ts: RING_SKY). */
const RING_SKY = 1.6;

/** The line under a level's name on its card, for the levels that are not one of progress.ts's areas. */
const CARD_SUB: Record<string, string> = { playground: '動きの確かめ' };

const CONTROLS: KeyHelp[] = [
  { caps: ['W', 'A', 'S', 'D'], text: '移動（Shift で全力、Space でジャンプ。押している間は高く跳ぶ）' },
  { label: 'マウス', text: '視点（クリックで固定）。上へ向けると見上げる' },
  { label: '縁へ歩く', text: '縁の上面が胸の高さほどなら、自分でよじ登る' },
  { label: '左クリック', text: '押している間、画面の中央に最も近い輪へ糸をかけて振る。離すと飛び出す' },
  { label: '右クリック', text: '輪の下までまっすぐ引き寄せられる（F でも）' },
  { caps: ['Q', 'E'], text: '光っている把手のそばで、街の塊を回す（届く範囲で）' },
  { caps: ['R'], text: '最後に立った安全な床へ戻る' },
  { caps: ['Esc'], text: 'ポーズ' },
];

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

/**
 * The high view of the whole level the establishing view begins from and the overview shots use: from above and behind the
 * spawn (the side the spawn does not face), looking at the middle of the level's bounds, far enough to take all of it in.
 */
export function overviewPose(level: LevelDef): { pos: V3; look: V3 } {
  const { min, max } = level.bounds;
  const c: V3 = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
  const size = Math.max(max[0] - min[0], max[2] - min[2]);
  const f = [-Math.sin(level.spawn.yaw), -Math.cos(level.spawn.yaw)];
  const d = [-f[0] * 0.5, 0.85, -f[1] * 0.5];
  const n = Math.hypot(d[0], d[1], d[2]);
  const dist = size * 1.2 + (max[1] - min[1]) * 0.3;
  return { pos: [c[0] + (d[0] / n) * dist, c[1] + (d[1] / n) * dist, c[2] + (d[2] / n) * dist], look: c };
}

/** What a run remembers: the play time when each objective was collected (in the order collected), and the play time so far. */
interface Run {
  at: Map<string, number>;
  seconds: number;
}

export interface OpenGameOptions {
  level: LevelDef;
}


/** The review pictures' poses, by level (see `reviewViews` in the debug hooks). */
const REVIEW_VIEWS: Record<string, { id: string; player: V3; yaw: number; pitch: number }[]> = {
  area3: [
    { id: 'plaza-west', player: [0, 10, 70], yaw: Math.PI / 2, pitch: 0.12 },
    { id: 'plaza-back', player: [0, 10, 80], yaw: Math.PI, pitch: 0.2 },
  ],
  final: [
    { id: 'street', player: [-60, -96, -20], yaw: Math.PI / 2, pitch: 0.05 },
    { id: 'street-up', player: [-20, -96, -42], yaw: -Math.PI / 4, pitch: -0.35 },
    { id: 'drawbridge', player: [-8, -60, -37], yaw: Math.PI / 2, pitch: 0.3 },
    { id: 'pads', player: [-9, -60, -22], yaw: Math.PI / 2, pitch: 0.25 },
    { id: 'roof', player: [-119, -43.92, -50], yaw: -Math.PI / 2, pitch: 0.2 },
    { id: 'crown', player: [5, -10, -36], yaw: Math.PI / 2, pitch: 0.3 },
  ],
};

export class OpenGame {
  readonly level: LevelDef;
  readonly engine: Engine;
  readonly world: OpenWorld;
  readonly player: PlayerState;
  readonly input: Input;
  readonly controls: OpenControls;
  readonly hud: Hud;
  readonly ohud: OpenHud;
  readonly sound = new Sound();
  readonly rig: CameraRig;
  readonly city: Background;
  mode: Mode = 'title';
  /** True once the kit, the character and the city are in and shaders are compiled. */
  ready = false;
  settings: Settings;
  autoChoice: Quality;
  view: LevelView | null = null;
  private readonly sky: Promise<unknown>;
  private readonly sun: Sun;
  private readonly M: Materials;
  private readonly plan: SupportPlan;
  private kit: Kit | null = null;
  private readonly avatarRoot = new THREE.Group();
  private avatar: Avatar | null = null;
  private readonly stepper = new Stepper();
  private last = performance.now();
  private halted = false;
  private probe: FrameProbe | null = null;
  private readonly automated: boolean;
  /** Seconds of simulation time since the page opened (not game time: it runs on the title and the clear screen too). */
  private time = 0;
  private run: Run = { at: new Map(), seconds: 0 };
  private establish: { t: number; down: Set<string> } | null = null;
  private endingT = 0;
  private note: { html: string; until: number } | null = null;
  private darkness = 0;
  private pin: { pos: THREE.Vector3; look: THREE.Vector3 } | null = null;
  private readonly log: (OpenEvent & { t: number })[] = [];
  private readonly ticking = new Map<string, boolean>();
  private aimId: string | null = null;
  private handleId: string | null = null;
  private readonly camPos = new THREE.Vector3();
  private readonly camDir = new THREE.Vector3();
  private readonly feetVec = new THREE.Vector3();
  private readonly keystoneTotal: number;
  /** What the keystones are called on screen: 要石, or the level's own name for them (印 in the final level). */
  private get ksName(): string {
    return this.level.keystoneName?.ja ?? '要石';
  }
  /** The tether the player could swing along now (on its pad, the camera facing its thread), and the fold preview of the handle in reach. */
  private tetherId: string | null = null;
  private preview: { group: string; index: number; ok: boolean }[] = [];
  private readonly craneTotal: number;

  constructor(canvas: HTMLCanvasElement, hudRoot: HTMLElement, opts: OpenGameOptions) {
    const { level } = opts;
    this.level = level;
    this.keystoneTotal = level.objectives.filter((o) => o.kind === 'keystone').length;
    this.craneTotal = level.objectives.length - this.keystoneTotal;
    this.settings = loadSettings();
    const query = new URLSearchParams(location.search);
    const theme = proto.visualTheme as VisualTheme;
    this.engine = new Engine(canvas, this.settings.quality, false, query.get('gpu'));
    this.engine.adaptive = true;
    const quality = this.engine.quality;
    this.autoChoice = this.settings.quality === 'auto' ? quality : this.engine.guess;
    this.M = createMaterials(theme.accent);
    // (the final level walks the city's streets: the play area's haze is measured from them, so the player there is not in the haze of the depths)
    const env = setupEnvironment(this.engine.scene, this.engine.renderer, quality, { hazeLevel: level.cityGround ? GROUND_Y + LOOK.hazeLevel : undefined });
    this.sun = env.sun;
    this.sky = env.sky.catch((e) => console.warn('sky not loaded, keeping the haze colour:', e));
    this.engine.beforeRender = () => this.sun.follow(this.engine.camera, this.player.feet[1], this.rig.shadowView());
    this.plan = planSupports(level);
    this.city = createBackground(theme, {
      variant: query.get('city') ?? 'horizon', morph: query.get('morph'), debug: query.get('bgdebug'), farWindows: query.get('farwin') === '1',
      tune: query.get('bgtune'), buildings: query.get('bldg'), detail: PLANS[quality].city, keepOut: this.plan.keepOut,
      playFloor: level.cityGround ? level.killY : undefined,
    });
    this.engine.scene.add(this.city.group);
    this.world = new OpenWorld(level);
    this.player = createPlayer(level);
    this.engine.scene.add(this.avatarRoot);
    this.input = new Input(canvas);
    this.controls = new OpenControls(this.input, canvas);
    this.hud = new Hud(hudRoot);
    this.ohud = new OpenHud(hudRoot);
    this.rig = new CameraRig(this.engine.camera, () => this.view?.colliders ?? [], FOLLOW_RANGE);
    this.rig.yaw = level.spawn.yaw;
    this.automated = navigator.webdriver === true;
    this.restore();
    this.placeAvatar();
    this.updateStatus();
    this.showTitle();
    // Automated browsers cannot hold pointer lock; do not treat that as the player pausing.
    document.addEventListener('pointerlockchange', () => {
      if (!this.automated && !document.pointerLockElement && this.mode === 'play') this.openPause();
    });
    // frames drawn while the page was hidden say nothing about the machine
    document.addEventListener('visibilitychange', () => this.probe?.reset());
    this.load(query);
    requestAnimationFrame((t) => this.frame(t));
  }

  // --- loading ----------------------------------------------------------------------------------------------------------

  /** The kit, the character and the city load side by side; the view is built once the kit and the sky are in (as World.applyKit). */
  private load(query: URLSearchParams): void {
    const { engine } = this;
    // (what is compiled waits for the sky: a program is made for the scene the sky lights)
    const compile = async (o: THREE.Object3D) => {
      await this.sky;
      await engine.precompile(o);
    };
    const character = loadVrmAvatar(query.get('vrm') ?? './assets/player.vrm')
      .catch((e) => {
        console.warn('VRM avatar not loaded:', e);
        return null;
      })
      .then(async (vrm) => {
        let avatar: Avatar;
        if (vrm) avatar = vrm;
        else {
          try {
            avatar = await loadWandererAvatar({ reduceMotion: () => this.settings.reduceMotion });
          } catch (e) {
            console.warn('character model not loaded, keeping the cloaked stand-in:', e);
            avatar = cloakAvatar(this.M);
          }
        }
        await compile(avatar.object); // it joins the scene with its shaders ready
        this.avatar = avatar;
        this.avatarRoot.add(avatar.object);
      });
    const kit = Kit.load(engine.renderer)
      .then(async (k) => {
        await this.sky;
        this.kit = k;
        this.buildView(k);
        this.view!.root.visible = false; // (hidden while its shaders are made, so the first frame that draws it has none to build)
        this.takeSky();
        await engine.precompile(this.view!.root);
        this.view!.root.visible = true;
      })
      .catch((e) => {
        console.error('kit not loaded, showing the plain boxes:', e);
        if (!this.view) this.buildView(null);
      });
    const city = this.city.load('./assets/city.glb', compile).catch((e) => console.warn('background city not loaded:', e));
    void Promise.all([this.sky, kit, city, character]).finally(() => {
      this.ready = true;
      performance.mark('open:ready');
      this.hud.setStartReady();
      if (['facing', 'range', 'dist', 'unit0', 'unit1', 'unit2'].includes(query.get('bgdebug') ?? '')) this.flattenForDebug();
      // auto measures what this machine really does for about two seconds from here, on the title
      if (this.settings.quality === 'auto' && this.engine.adaptive) this.probe = new FrameProbe();
    });
  }

  private buildView(kit: Kit | null): void {
    const view = new LevelView({ level: this.level, world: this.world, kit, M: this.M, plan: this.plan, reduceMotion: () => this.settings.reduceMotion });
    this.engine.scene.add(view.root);
    view.syncObjectives(new Set(this.world.collected));
    this.view = view;
  }

  /** The gilt takes the sky's reflection (look.ts), and the gate's broad ring a share of it (world.ts: ringTakesSky). */
  private takeSky(): void {
    const scene = this.engine.scene;
    giltTakesSky(scene, [...(this.kit?.giltMaterials() ?? []), ...(this.view?.giltMaterials() ?? [])]);
    if (!scene.environment) return;
    for (const m of this.kit?.materialsNamed('M_gilt_broad') ?? []) {
      m.envMap = scene.environment;
      m.envMapIntensity = scene.environmentIntensity * RING_SKY;
      m.needsUpdate = true;
    }
  }

  /** `?bgdebug=facing` and the like: everything but the background city turns flat white and the sky black, so a script can count classes. */
  private flattenForDebug(): void {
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

  // --- the saved run ----------------------------------------------------------------------------------------------------

  private restore(): void {
    const known = new Set(this.level.objectives.map((o) => o.id));
    const saved = loadRun(this.level.id, known);
    this.run = { at: new Map(), seconds: 0 };
    if (!saved) return;
    for (const id of saved.collected) {
      this.world.collect(id);
      this.run.at.set(id, saved.at[id] ?? saved.seconds);
    }
    this.run.seconds = saved.seconds;
  }

  private save(): void {
    if (this.world.collected.size === 0) return;
    saveRun(this.level.id, { v: 1, collected: [...this.world.collected], at: Object.fromEntries(this.run.at), seconds: this.run.seconds });
  }

  /** The title's "start over": forget the saved run, put the objectives back, and start. */
  private restart(): void {
    if (this.mode !== 'title' || !this.ready) return;
    clearRun(this.level.id);
    this.world.collected.clear();
    this.run = { at: new Map(), seconds: 0 };
    this.view?.syncObjectives(new Set());
    this.updateStatus();
    this.begin();
  }

  // --- title, start, pause ----------------------------------------------------------------------------------------------

  private showTitle(): void {
    this.mode = 'title';
    this.ohud.setVisible(false);
    const card = areaOf(this.level.id) ?? { name: this.level.title.ja, sub: CARD_SUB[this.level.id] ?? '' };
    this.hud.title({
      revision: 0, updated: '', recent: [], consent: false, ready: this.ready,
      area: { name: card.name, sub: card.sub },
      next: this.run.at.size > 0 ? { label: 'はじめからやり直す', onSelect: () => this.restart() } : undefined,
      keys: CONTROLS,
      onConsent: () => {},
      onStart: () => this.mode === 'title' && this.ready && this.begin(),
      onSettings: () => this.hud.pause(true, this.settings, (s) => this.applySettings(s), () => this.hud.pause(false), 'settings', this.autoChoice, { telemetry: false }),
    });
  }

  /** Start (or start again): the sound, the pointer lock, and the establishing view. */
  private begin(): void {
    this.sound.start();
    this.sound.setMuted(this.settings.muted);
    if (!this.automated) this.input.requestLock();
    this.hud.hideTitle();
    this.mode = 'play';
    this.rig.yaw = this.level.spawn.yaw;
    this.rig.pitch = CameraRig.DEFAULT_PITCH;
    this.endEstablish();
    this.view?.syncObjectives(new Set(this.world.collected));
    this.updateStatus();
    if (this.settings.reduceMotion) {
      this.rig.setCinematic(null);
      this.rig.cut(); // (a cut, not a move)
    } else {
      this.establish = { t: 0, down: new Set(SKIP_KEYS.filter((k) => this.input.down(k))) };
      this.setEstablishPose();
      this.rig.cut();
    }
  }

  private openPause(): void {
    if (this.mode !== 'play') return;
    this.mode = 'pause';
    this.controls.releaseButtons();
    document.exitPointerLock?.(); // the dialog is clicked with the mouse: it must not be captured by a lock that is still on
    this.save();
    this.hud.pause(true, this.settings, (s) => this.applySettings(s), () => {
      this.hud.pause(false);
      this.mode = 'play';
      this.input.requestLock();
      // Escape is not a user gesture, so the browser may refuse the lock: take it on the next click instead
      if (!this.automated) window.addEventListener('pointerdown', () => this.mode === 'play' && this.input.requestLock(), { once: true });
    }, 'pause', this.autoChoice, { telemetry: false });
  }

  private applySettings(s: Settings): void {
    this.settings = s;
    this.sound.setMuted(s.muted);
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...s, v: SETTINGS_VERSION }));
    } catch {
      /* private mode */
    }
  }

  // --- the establishing view --------------------------------------------------------------------------------------------

  /** The camera on its way from the high view to behind the player (the cinematic shot, eased, ends where the follow camera stands). */
  private setEstablishPose(): void {
    const e = this.establish!;
    const { pos, look } = overviewPose(this.level);
    const k = ease(Math.min(1, e.t / ESTABLISH_SECONDS));
    const p = this.player.feet;
    const target = new THREE.Vector3(p[0], p[1] + 1.6, p[2]);
    const cp = CameraRig.DEFAULT_PITCH;
    const behind = target.clone().add(new THREE.Vector3(Math.sin(this.rig.yaw) * Math.cos(cp), Math.sin(cp), Math.cos(this.rig.yaw) * Math.cos(cp)).multiplyScalar(FOLLOW_DISTANCE));
    this.rig.setCinematic(new THREE.Vector3(...pos).lerp(behind, k), new THREE.Vector3(...look).lerp(target, k));
  }

  private updateEstablish(dt: number): void {
    const e = this.establish;
    if (!e) return;
    e.t += dt;
    // a key that was held on starting does not skip it; a new press does, and so does a click
    const pressed = SKIP_KEYS.some((k) => this.input.hit(k) || (this.input.down(k) && !e.down.has(k)));
    for (const k of [...e.down]) if (!this.input.down(k)) e.down.delete(k);
    const clicked = this.input.clicked || this.input.rightClick || this.controls.isHeld('left') || this.controls.isHeld('right');
    if (pressed || clicked || e.t >= ESTABLISH_SECONDS) this.endEstablish();
    else this.setEstablishPose();
  }

  /** The camera goes on from where it is to behind the player (the rig's blend). */
  private endEstablish(): void {
    if (!this.establish) return;
    this.establish = null;
    this.rig.setCinematic(null);
  }

  // --- the loop ---------------------------------------------------------------------------------------------------------

  /** One displayed frame: as many steps of at most 1/60 s as the time since the last frame needs, then one render. */
  private frame(now: number): void {
    const real = Math.max(0, (now - this.last) / 1000);
    this.last = now;
    if (!this.halted) this.stepper.run(real, (dt) => this.step(dt));
    if (this.pin) {
      // (a pinned view is the camera's, whatever the rig and the halt say)
      this.engine.camera.position.copy(this.pin.pos);
      this.engine.camera.lookAt(this.pin.look);
    }
    this.engine.render(Math.min(real, 0.05));
    this.engine.sample(Math.min(real, 1) * 1000);
    if (this.probe && (this.mode === 'title' || this.mode === 'play') && this.probe.add(Math.min(real, 1) * 1000)) this.measureQuality();
    requestAnimationFrame((t) => this.frame(t));
  }

  /** Auto's second look (quality.ts): the frames the title really got. A machine slower than its GPU's name said steps down, live. */
  private measureQuality(): void {
    const { typical } = this.probe!;
    this.probe = null;
    if (this.settings.quality !== 'auto') return;
    const next = stepDownFor(this.engine.quality, typical);
    if (next === this.engine.quality) return;
    this.engine.setQuality(next);
    this.sun.setQuality(next);
    this.city.setDetail?.(PLANS[next].city);
    this.autoChoice = next;
  }

  /** One simulation step (the debug hook `simulate` calls it too). */
  step(dt: number): void {
    this.time += dt;
    switch (this.mode) {
      case 'play':
        this.stepPlay(dt);
        break;
      case 'title': {
        // a slow orbit over the level behind the title
        const { look } = overviewPose(this.level);
        const a = this.time * 0.05;
        const { min, max } = this.level.bounds;
        const r = Math.max(max[0] - min[0], max[2] - min[2]) * 0.7;
        this.rig.setCinematic(new THREE.Vector3(look[0] + Math.cos(a) * r, look[1] + r * 0.5, look[2] + Math.sin(a) * r), new THREE.Vector3(...look));
        break;
      }
      case 'ending':
      case 'clear':
        this.stepEnding(dt);
        break;
      default:
        break;
    }
    // what is drawn follows the world (not while paused: nothing in it moves then)
    const playing = this.mode === 'play';
    const tetherLine = playing ? this.tetherLineNow() : null;
    this.view?.update(this.mode === 'pause' ? 0 : dt, {
      aim: playing && !this.tetherId ? this.aimId : null, handle: playing ? this.handleId : null, thread: this.threadNow(),
      preview: playing ? this.preview : [], tether: tetherLine,
    });
    // the speed of a swing, a zip or a tether widens the follow camera (camera.ts: none with reduceMotion)
    const pm = this.player.mode;
    this.rig.speedKick = pm === 'swing' || pm === 'zip' || pm === 'tether' || (!this.player.grounded && pm === 'move') ? Math.min(1, Math.max(0, (Math.hypot(...this.player.vel) - 9) / 16)) : 0;
    this.placeAvatar();
    if (this.avatar && this.mode !== 'pause') {
      this.avatarRoot.updateMatrixWorld(true); // (the figure reads its own world position to see how it moves)
      this.avatar.animate(dt, Math.hypot(this.player.vel[0], this.player.vel[2]), !this.player.grounded && this.player.mode !== 'ride' && this.player.mode !== 'hold');
    }
    const p = this.player.feet;
    this.feetVec.set(p[0], p[1], p[2]);
    this.rig.update(dt, this.input, this.feetVec, this.cameraSettings(), playing && !this.establish, false);
    this.updateCompass();
    this.controls.endStep();
  }

  private cameraSettings(): CameraSettings {
    return { ...this.settings, distance: FOLLOW_DISTANCE };
  }

  private stepPlay(dt: number): void {
    if (this.input.hit('Escape')) {
      this.openPause();
      return;
    }
    this.updateEstablish(dt);
    const est = this.establish !== null;
    const cam = this.cameraPose();
    const aimed = est ? null : this.controls.aim(this.world, this.player.chest(), cam);
    this.aimId = aimed;
    this.tetherId = est ? null : this.pickTether(cam);
    const input = est ? idleInput() : this.controls.read(cam, aimed, this.tetherId);
    const events = stepPlayer(this.world, this.player, input, dt);
    if (!est) this.run.seconds += dt;
    this.handleEvents(events);
    this.updateClockTicks();
    if (this.mode === 'play') {
      this.updatePrompt(est);
      this.updatePreview();
      // a return to the last safe floor: the screen goes dark and comes back over the respawn time
      const want = this.player.mode === 'respawn' ? 1 : 0;
      this.darkness += Math.sign(want - this.darkness) * Math.min(Math.abs(want - this.darkness), dt / (RESPAWN_TIME / 2));
      this.hud.fade(this.darkness);
    }
  }

  private stepEnding(dt: number): void {
    this.endingT += dt;
    const g = this.level.goal.at;
    const a = 0.6 + this.endingT * 0.3;
    this.rig.setCinematic(new THREE.Vector3(g[0] + Math.cos(a) * 16, g[1] + 7, g[2] + Math.sin(a) * 16), new THREE.Vector3(g[0], g[1] + 4, g[2]));
    if (this.mode === 'ending' && this.endingT >= ENDING_SECONDS) this.showClear();
  }

  /** Where the camera is and which way it looks now: what a ring is aimed from. */
  private cameraPose(): CameraPose {
    const c = this.engine.camera;
    c.getWorldPosition(this.camPos);
    c.getWorldDirection(this.camDir);
    return { pos: [this.camPos.x, this.camPos.y, this.camPos.z], forward: [this.camDir.x, this.camDir.y, this.camDir.z], yaw: this.rig.yaw };
  }

  private placeAvatar(): void {
    const p = this.player;
    this.avatarRoot.position.set(p.feet[0], p.feet[1], p.feet[2]);
    this.avatarRoot.rotation.y = p.yaw;
    this.avatarRoot.visible = p.mode !== 'respawn';
  }

  /** The tether whose pad the player stands at and whose far pad lies most nearly the way the camera looks (within 60 degrees), or null. */
  private pickTether(cam: CameraPose): string | null {
    const p = this.player;
    if (p.mode !== 'move' || !p.grounded) return null;
    const fx = -Math.sin(cam.yaw);
    const fz = -Math.cos(cam.yaw);
    let best: string | null = null;
    let bestDot = 0.5;
    for (const t of tethersAt(this.world, p.feet)) {
      const to = this.level.tethers?.find((x) => x.id === t.to);
      if (!to) continue;
      const dx = to.at[0] - t.at[0];
      const dz = to.at[2] - t.at[2];
      const l = Math.hypot(dx, dz) || 1;
      const d = (dx * fx + dz * fz) / l;
      if (d > bestDot) {
        bestDot = d;
        best = t.id;
      }
    }
    return best;
  }

  /** The thread of the tether the player could swing along now, from ring to ring (null: none). */
  private tetherLineNow(): { from: V3; to: V3 } | null {
    if (!this.tetherId) return null;
    const t = this.level.tethers?.find((x) => x.id === this.tetherId);
    const to = t ? this.level.tethers?.find((x) => x.id === t.to) : undefined;
    return t && to ? { from: t.ring, to: to.ring } : null;
  }

  /** The thread while swinging or zipping: from the hand (the chest, 0.3 m forward) to the ring. */
  private threadNow(): { from: V3; to: V3 } | null {
    const p = this.player;
    if (p.mode === 'tether' && p.tether) {
      // the thread holds until the release, from the hand to the far pad's ring
      const phase = pathAt(p.tether.path, p.tether.t).phase;
      const to = this.level.tethers?.find((t) => t.id === p.tether!.to);
      if (!to || (phase !== 'leave' && phase !== 'swing')) return null;
      const c = p.chest();
      return { from: [c[0] - Math.sin(p.yaw) * 0.3, c[1], c[2] - Math.cos(p.yaw) * 0.3], to: to.ring };
    }
    const id = p.mode === 'swing' ? p.anchor : p.mode === 'zip' ? (p.zip?.anchor ?? null) : null;
    if (!id) return null;
    const c = p.chest();
    return { from: [c[0] - Math.sin(p.yaw) * 0.3, c[1], c[2] - Math.cos(p.yaw) * 0.3], to: this.world.anchorPos(id) };
  }

  // --- what happens ------------------------------------------------------------------------------------------------------

  private handleEvents(events: readonly OpenEvent[]): void {
    for (const e of events) {
      this.log.push({ ...e, t: Math.round(this.time * 100) / 100 });
      if (this.log.length > 50) this.log.shift();
      switch (e.type) {
        case 'land':
          this.sound.land(e.speed < 6);
          break;
        case 'mantle':
          this.sound.thud(true);
          break;
        case 'swingStart':
          this.sound.swing(1.2);
          break;
        case 'zipStart':
          this.sound.swing(0.5);
          break;
        case 'tetherStart':
          this.sound.swing(e.seconds);
          break;
        case 'tetherEnd':
          this.sound.land(false);
          break;
        case 'turnStart': {
          const g = this.world.groupDef(e.group);
          this.sound.fold(g && g.kind === 'turn' ? g.durationMs / 1000 : 1.6);
          break;
        }
        case 'refused':
          this.refused(e);
          break;
        case 'respawn':
          if (e.reason === 'fall') this.sound.fall(this.settings.reduceMotion);
          break;
        case 'collect':
          this.collected(e.id, e.kind);
          break;
        case 'goal':
          this.beginEnding();
          break;
        default:
          break;
      }
    }
  }

  private refused(e: Extract<OpenEvent, { type: 'refused' }>): void {
    this.sound.denied();
    this.view?.flash(e.group);
    let html: string;
    if (e.reason === 'locked') {
      const need = (this.world.handleDef(e.handle)?.requires ?? 0) - this.world.keystones;
      html = `<span class="blocked">${this.ksName}があと ${Math.max(1, need)} 個要る</span>`;
    } else if (e.reason === 'end') html = '<span class="blocked">これ以上は回せません</span>';
    else if (e.reason === 'player') html = '<span class="blocked">干渉しています：あなたの立ち位置</span>';
    else {
      const names = [...new Set(e.blockedBy.map((id) => this.boxName(id)))];
      html = `<span class="blocked">干渉しています：${escapeHtml(names.join('、'))}</span>`;
    }
    this.note = { html, until: this.time + REFUSE_NOTE_SECONDS };
  }

  /** What a box is called in a refusal: its own label, else its group's, else its id. */
  private boxName(id: string): string {
    const b = this.world.boxDef(id);
    const g = b?.group ? this.world.groupDef(b.group) : null;
    return b?.label?.ja ?? g?.label?.ja ?? id;
  }

  private collected(id: string, kind: 'keystone' | 'crane'): void {
    this.run.at.set(id, this.run.seconds);
    this.view?.collected(id);
    this.save();
    this.updateStatus();
    if (kind === 'keystone') {
      this.sound.chime();
      this.hud.toast(`${this.ksName} ${this.world.keystones} / ${this.keystoneTotal}`, (this.level.keystoneName?.en ?? 'keystone').toUpperCase());
    } else {
      this.sound.select();
      this.hud.toast(`折り鶴 ${this.world.collected.size - this.world.keystones} / ${this.craneTotal}`, 'PAPER CRANE');
    }
  }

  private updateStatus(): void {
    const k = this.world.keystones;
    this.hud.status(`${this.level.title.ja}\n${this.ksName} ${k} / ${this.keystoneTotal} ・ 折り鶴 ${this.world.collected.size - k} / ${this.craneTotal}`);
  }

  /** A clockwork platform that is about to move ticks, once (0.45 s before). */
  private updateClockTicks(): void {
    for (const g of this.level.groups) {
      if (g.kind !== 'clock') continue;
      const info = this.world.clockInfo(g.id);
      const warn = !info.moving && info.dwellLeftMs <= TICK_BEFORE_MS && g.dwellMs > TICK_BEFORE_MS;
      if (warn && !this.ticking.get(g.id)) this.sound.tick();
      this.ticking.set(g.id, warn);
    }
  }

  /** The prompt: a refusal while it stands, else what the targeted ring and the handle in reach offer. */
  private updatePrompt(establishing: boolean): void {
    this.handleId = null;
    const lines: string[] = [];
    if (this.note && this.time < this.note.until) lines.push(this.note.html);
    else if (!establishing) {
      this.note = null;
      if (this.tetherId !== null) lines.push(`<kbd>左クリック</kbd> 渡る${this.tetherLabel()}`);
      else if (this.aimId !== null && this.player.mode === 'move') lines.push('<kbd>左クリック</kbd> 振る　<kbd>右クリック</kbd> 引き寄せる');
      if (this.player.mode === 'move' && this.player.grounded) {
        const near = this.world.handlesInReach(this.player.chest()).filter((c) => c.visible);
        const pick = near.find((c) => c.unlocked) ?? near[0];
        if (pick) {
          const h = pick.def;
          const label = escapeHtml(h.label?.ja ?? h.id);
          if (!pick.unlocked) lines.push(`${label}（${this.ksName}があと ${(h.requires ?? 0) - this.world.keystones} 個要る）`);
          else {
            this.handleId = h.id;
            const g = this.world.groupDef(h.controls);
            const state = g && g.kind === 'turn' ? (g.stateLabels?.[this.world.groupIndex(h.controls)]?.ja ?? g.label?.ja) : undefined;
            lines.push(`<kbd>Q</kbd> / <kbd>E</kbd> 回す　${label}${state ? `（${escapeHtml(state)}）` : ''}`);
          }
        }
      }
    }
    this.hud.prompt(lines.length ? lines.map((l) => `<div class="line">${l}</div>`).join('') : null);
  }

  private tetherLabel(): string {
    const t = this.level.tethers?.find((x) => x.id === this.tetherId);
    return t?.label ? `　${escapeHtml(t.label.ja)}` : '';
  }

  /** The fold preview (the final level): the poses the handle in reach would turn its group to, each way, and whether it can. */
  private updatePreview(): void {
    this.preview = [];
    if (!this.level.foldPreview || !this.handleId || this.player.mode !== 'move' || !this.player.grounded) return;
    for (const dir of [-1, 1] as const) {
      const c = checkTurn(this.world, this.player, dir);
      if (!c || !c.plan) continue;
      this.preview.push({ group: c.group, index: c.plan.to, ok: c.ok });
    }
  }

  /** The compass: the heading of the camera, and the keystones not yet in (the goal once all are). */
  private updateCompass(): void {
    const on = this.mode === 'play' && this.establish === null;
    this.ohud.setVisible(on);
    if (!on) return;
    const targets: CompassTarget[] = [];
    for (const o of this.level.objectives) if (o.kind === 'keystone' && !this.world.collected.has(o.id)) targets.push({ id: o.id, pos: this.world.objectivePos(o.id) });
    if (this.world.keystones >= this.keystoneTotal) targets.push({ id: 'goal', pos: this.level.goal.at });
    this.ohud.update({ heading: (-this.rig.yaw * 180) / Math.PI, from: this.player.feet, targets, aimed: this.aimId !== null });
  }

  // --- the end ----------------------------------------------------------------------------------------------------------

  /** The goal: six seconds of the camera round it, the toast, the passage; the way on and the saved run are settled now. */
  private beginEnding(): void {
    this.mode = 'ending';
    this.endingT = 0;
    this.controls.releaseButtons();
    this.establish = null;
    this.hud.prompt(null);
    this.hud.fade(0);
    this.ohud.setVisible(false);
    this.sound.passage();
    this.hud.toast(`${this.clearName} 踏破`, 'THE FOLD IS OPEN', 5200);
    if (areaOf(this.level.id)) markCleared(this.level.id);
    clearRun(this.level.id);
  }

  /** What the level is called on the clear screen: its area's name, else its own title. */
  private get clearName(): string {
    return areaOf(this.level.id)?.name ?? this.level.title.ja;
  }

  private showClear(): void {
    this.mode = 'clear';
    document.exitPointerLock?.();
    const keystones = [...this.run.at].filter(([id]) => this.world.objectiveDef(id)?.kind === 'keystone');
    const k = this.world.keystones;
    const rows = [
      { name: '合計', value: fmtTime(this.run.seconds), total: true },
      ...keystones.sort((a, b) => a[1] - b[1]).map(([id, t]) => ({ name: this.world.objectiveDef(id)?.label?.ja ?? id, value: fmtTime(t) })),
      { name: '折り鶴', value: `${this.world.collected.size - k} / ${this.craneTotal}` },
    ];
    // the way on: the next area, where this one is an area of the game (area 3 leads to the final level)
    const next = areaOf(this.level.id) ? nextArea(this.level.id, new Set(OPEN_LEVEL_IDS)) : null;
    const toTitle = () => {
      const u = new URL(location.href);
      u.searchParams.delete('stage');
      u.searchParams.delete('from');
      u.hash = '';
      location.assign(u.toString());
    };
    this.hud.clear({ totalSec: this.run.seconds, sections: [] }, () => {}, () => location.reload(), `${this.clearName} 踏破`, undefined, {
      rows,
      buttons: [
        ...(next ? [{ label: `${next.name}へ進む`, primary: true, onSelect: () => location.assign(areaUrl(next.id, this.level.id, location.href)) }] : []),
        { label: 'もう一度遊ぶ', primary: !next, onSelect: () => location.reload() },
        { label: 'タイトルへ', onSelect: toTitle },
      ],
    });
  }

  // --- debug (?debug=1) -------------------------------------------------------------------------------------------------

  /** Hooks for the browser tests (tests/e2e/open.cjs), at `window.__open`. */
  debugApi() {
    const v3 = (v: readonly number[]): V3 => [v[0], v[1], v[2]];
    type Box = { min: V3; max: V3 };
    const widen = (b: Box, p: readonly number[]) => {
      for (let i = 0; i < 3; i++) {
        b.min[i] = Math.min(b.min[i], p[i]);
        b.max[i] = Math.max(b.max[i], p[i]);
      }
    };
    return {
      game: this,
      /** The title is over its loading: the kit, the character and the city are in. */
      ready: () => this.ready,
      mode: () => this.mode,
      /** Leave the title as if Start was pressed. */
      start: () => {
        if (this.mode === 'title') this.begin();
      },
      /** Pin the camera at `pos`, looking at `look`; `view(null)` gives it back to the follow camera. */
      view: (pos: readonly number[] | null, look?: readonly number[]) => {
        if (!pos || !look) {
          this.pin = null;
          this.rig.setCinematic(null);
          this.rig.cut();
          return;
        }
        this.pin = { pos: new THREE.Vector3(...v3(pos)), look: new THREE.Vector3(...v3(look)) };
        this.rig.setCinematic(this.pin.pos, this.pin.look);
        this.rig.cut();
        this.engine.camera.position.copy(this.pin.pos);
        this.engine.camera.lookAt(this.pin.look);
      },
      /** The high view the establishing view begins from (what the overview shot pins). */
      overview: () => overviewPose(this.level),
      /** Player poses that the review pictures (tools/review/capture.cjs) take of this level: yaw 0 faces north, pi/2 west. */
      reviewViews: (): { id: string; player: V3; yaw: number; pitch: number }[] => REVIEW_VIEWS[this.level.id] ?? [],
      player: () => {
        const p = this.player;
        return { feet: v3(p.feet), vel: v3(p.vel), mode: p.mode, grounded: p.grounded, groundBox: p.groundBox, anchor: p.anchor, yaw: p.yaw };
      },
      world: () => ({
        collected: [...this.world.collected],
        keystones: this.world.keystones,
        states: Object.fromEntries(this.level.groups.map((g) => [g.id, this.world.groupIndex(g.id)])),
      }),
      /**
       * Take the objectives `ids` as if the player had walked onto them, through the game's own handling (the toast, the saved run, the
       * clear screen's rows, the lit rings and the status line follow). Returns what is collected now. An id that is not an objective, or
       * that is already taken, is left alone.
       */
      give: (ids: string[]) => {
        for (const id of ids) {
          const def = this.world.objectiveDef(id);
          if (def && this.world.collect(id)) this.collected(id, def.kind);
        }
        return [...this.world.collected];
      },
      /**
       * Step the simulation by hand at 1/60 s, with `keys` (codes: KeyW, Space ...) held and the mouse `buttons` ('left', 'right')
       * held for all of it; each key also gets its press at the first step. Returns where the player is, and how far it went
       * over the steps, in all and in each mode (a swing is only seen while it lasts).
       */
      simulate: (seconds: number, keys: string[] = [], buttons: Button[] = []) => {
        for (const k of keys) {
          this.input.hold(k, true);
          this.input.press(k);
        }
        for (const b of buttons) this.controls.setButton(b, true);
        const range: Box = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
        const byMode: Record<string, Box> = {};
        const steps = Math.round(seconds * 60);
        for (let i = 0; i < steps; i++) {
          this.step(1 / 60);
          const p = this.player;
          widen(range, p.feet);
          widen((byMode[p.mode] ??= { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }), p.feet);
        }
        for (const k of keys) this.input.hold(k, false);
        for (const b of buttons) this.controls.setButton(b, false);
        // the wall-clock time this took is not game time: without this the frame loop would pay it back afterwards
        this.last = performance.now();
        this.stepper.reset();
        const p = this.player;
        return { feet: v3(p.feet), mode: p.mode, grounded: p.grounded, steps, min: range.min, max: range.max, byMode, gameMode: this.mode };
      },
      press: (code: string) => this.input.press(code),
      setYaw: (y: number) => (this.rig.yaw = y),
      setPitch: (p: number) => (this.rig.pitch = Math.min(FOLLOW_RANGE.pitchMax, Math.max(FOLLOW_RANGE.pitchMin, p))),
      /** Put the player at `at`, still, on its feet (and the last safe floor there, unless `keepSafe`: to fall from somewhere else). */
      teleport: (at: readonly number[], keepSafe = false) => {
        const p = this.player;
        p.feet = v3(at);
        p.vel = [0, 0, 0];
        p.mode = 'move';
        p.grounded = false;
        p.groundBox = null;
        p.anchor = null;
        p.rope = 0;
        p.zip = null;
        p.mantle = null;
        p.ride = null;
        if (!keepSafe) p.lastSafe = v3(at);
        this.rig.cut();
      },
      /** The ring the crosshair marks now (what a thread would take), or null. */
      aim: () => (this.mode === 'play' ? this.controls.aim(this.world, this.player.chest(), this.cameraPose()) : null),
      /** The text of the prompt on screen. */
      prompt: () => document.querySelector('.prompt.show')?.textContent ?? '',
      /** The last 50 events of the core (and when, in seconds since the page opened). */
      events: () => this.log.slice(-50),
      /** Draw calls of the last frame, over every pass (Engine.frameInfo). */
      drawCalls: () => this.engine.frameInfo().calls,
      info: () => this.engine.frameInfo(),
      /** Where the camera is and which way it looks now. */
      camera: () => {
        const c = this.cameraPose();
        return { pos: v3(c.pos), forward: v3(c.forward), yaw: this.rig.yaw, pitch: this.rig.pitch };
      },
      /** Stop (or resume) the game's own clock while the frame loop goes on drawing: `simulate` then steps it by hand. */
      halt: (on: boolean) => {
        this.halted = on;
        this.last = performance.now();
        this.stepper.reset();
      },
    };
  }
}

/** The settings of game.ts, from the same key: the shape, and the version that says whether the quality in them is the player's choice. */
function loadSettings(): Settings {
  const d: Settings = { sensitivity: 1, invertY: false, reduceMotion: false, quality: 'auto', telemetry: defaultConsent(), muted: false };
  let s = d;
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const { v, ...stored } = JSON.parse(raw) as Partial<Settings> & { v?: number };
      if (v !== SETTINGS_VERSION) delete stored.quality;
      s = { ...d, ...stored };
    }
  } catch {
    /* ignore */
  }
  if (!isQualitySetting(s.quality)) s = { ...s, quality: 'auto' };
  const q = new URLSearchParams(location.search).get('q');
  if (isQualitySetting(q)) s = { ...s, quality: q };
  return s;
}
