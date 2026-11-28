// Scene graph for a compiled stage: module nodes under group pivots, the kit's pieces hung on them, parapets derived
// from the walk map, gap plates, consoles, fold animations and Fold Mode previews.
import * as THREE from 'three';
import type { CompiledStage, WalkMap } from '../core/compile.ts';
import { CELL, DIRS, SIDES, cellFloor, cellKey, type Mat3, type Side, type Vec3 } from '../core/math.ts';
import type { Action, CubeFace, Id, PlayerAction, PuzzleState, StepAction } from '../core/types.ts';
import type { DirName } from '../core/math.ts';
import { motionEase } from './clockwork.ts';
import { Dust } from './dust.ts';
import { exitMarks, exitPad, exitPlacements } from './exitMarker.ts';
import { Shake, feelOf, foldCurve, foldSeconds, jointsOf, settleCurve, settleSeconds, STOP_AT, type Feel, type Joints } from './foldFeel.ts';
import { DragHandle } from './dragHandle.ts';
import type { Kit } from './kit.ts';
import { RAIL_LINE, edgeKey, isStreet, planSlabs, sideMatrix } from './kitLayout.ts';
import { buildModuleMesh, consoleMesh, faceArmsUV, handleMesh } from './kitMeshes.ts';
import { LOOK } from './look.ts';
import type { Materials } from './materials.ts';
import { portalMaterial, prepareDisc } from './portal.ts';
import { PREVIEW, PreviewLook, edgeBars, ease, flashLevel, tileMarks } from './previewLook.ts';
import type { LitTile } from './reach.ts';
import { MURAL_FACES, TOWER_PUT_AWAY, cubePlacements, muralPlacements, toneByFacing, towerPlacements } from './setPieces.ts';
import { muralLetters } from './textures.ts';
import { Thread, threadMaterial } from './thread.ts';

/** A handle in the world: its node, the part that turns, the material of its glyph (lit by itself), and how lit it is (0 to 1). */
interface HandleParts { node: THREE.Group; spin: THREE.Object3D; glyph: THREE.MeshBasicMaterial; level: number; pivot: Vec3; point: Vec3 }

/** The brightness of a tether's core and of a handle's glyph (multiples of the accent): at rest, and when it counts (joined; targeted). */
const TETHER_GLOW = { alone: 0.45, joined: 3.4 };
const HANDLE_GLOW = { rest: 1.6, target: 4.6 };
/** How fast the lights follow what they are told (per second), and how fast a handle's glyph turns (radians per second). */
const GLOW_RATE = 12;
/** v0.5 clockwork: the clock face around a group's pivot (a gilt ring on the floor and, inside it, the cyan arc that drains while the group rests), in metres. */
const CLOCK_FACE = { radius: 1.5, tube: 0.045, arcIn: 1.12, arcOut: 1.34, lift: 0.07, arcLift: 0.06, segments: 72, glow: 3.2, refill: 9 };
const HANDLE_SPIN = 0.7;

/** `glass` is the console's own copy of M_console_glass once the kit is in (its cyan light is driven per console). */
interface ConsoleParts { glass: THREE.MeshStandardMaterial | null; beacon: THREE.Mesh; guide: THREE.Mesh }

/** Emission of a console's glass: at rest, and the mean while the player stands at it. */
const GLASS_REST = 1.6;
const GLASS_ACTIVE = 3.2;
/**
 * Emission of the path lines (the cube's faces, the plates, the mural's tablets, the tower's ring). On the cube and the
 * plates this is the value on a line's middle; the glass's vertex colours take it down to 0.62 of it at the edges. They
 * render at about L* 60 to 75, over the paving they lie on in the shade, and stay under the bloom threshold. (At 1.3 they
 * were flat strips at L* 86.)
 */
const PATH_GLOW = 0.5;
/**
 * The exit mark's glass breathes between these (it is the way on, a cue that can be used, so brighter than the path lines;
 * well under the bloom threshold). `EXIT_FLARE` is added at the moment the exit is crossed and dies away in `EXIT_FLARE_SECONDS`.
 */
const EXIT_GLOW = [0.75, 1.25] as const;
/** The pad of light under the mark (an additive wash of the accent), between these, and its share of the flare. */
const EXIT_PAD = [0.1, 0.24] as const;
const EXIT_PAD_FLARE = 0.5;
const EXIT_FLARE = 1.6;
const EXIT_FLARE_SECONDS = 0.6;
/** The camera's shake at a stop, in radians, for a group the size of the path cube; a bigger group shakes more, a smaller one less. */
const SHAKE_BASE = 0.0075;
const SHAKE_REFERENCE_RADIUS = 8.5;
/**
 * The path cube's stone and paving are the kit's ashlar and paving as on every slab; only their tone by facing is the
 * cube's own (setPieces.ts toneByFacing; the cube can lie on any face, so nothing of this is baked). Faces that do not
 * look up: the kit's 0.6 where they face the sun, the stone as it is where they face away.
 */
const CUBE_TONE = { lit: 0.6, shade: 1 };
/**
 * How much of the sky's reflection the gate's ring takes, against stone's 1 (the small gilt ornaments take look.ts
 * giltEnv, 2.4, which on a ring 9 m across is a white disc). At 0.45 the ring had little but the low warm sun on it and
 * rendered far more saturated than the kit's gilt; at 1 it was still a deeper ochre (196,153,73) than the gilt eagle
 * above it. At 1.6 its median is about (223,179,88) and its near-white share stays near 1 %.
 */
const RING_SKY = 1.6;

/**
 * The glass of the path lines gets its light shaped by its vertex colours (a lit core along the middle of a line: the kit's
 * scripts, fc_kit.py glow_gradient); without them a line is one flat value from edge to edge. Every copy of the kit's glass
 * needs it again (a cloned material does not keep the hook), and shares the one shader.
 */
function shapeGlassLight(glass: THREE.MeshStandardMaterial) {
  glass.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
	#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
		totalEmissiveRadiance *= vColor.rgb;
	#endif`,
    );
  };
  glass.customProgramCacheKey = () => 'path-glass-gradient';
  glass.needsUpdate = true;
}

const AXIS: Record<'x' | 'y' | 'z', THREE.Vector3> = {
  x: new THREE.Vector3(1, 0, 0),
  y: new THREE.Vector3(0, 1, 0),
  z: new THREE.Vector3(0, 0, 1),
};

export function matToQuat(m: Mat3): THREE.Quaternion {
  const m4 = new THREE.Matrix4().set(m[0], m[1], m[2], 0, m[3], m[4], m[5], 0, m[6], m[7], m[8], 0, 0, 0, 0, 1);
  return new THREE.Quaternion().setFromRotationMatrix(m4);
}

interface Anim {
  group: Id;
  pivot: THREE.Object3D;
  qStart: THREE.Quaternion;
  axis: THREE.Vector3;
  /** The turn the animation ends on, and the one it starts from (0 for a fold; where the pointer let go for a settle). */
  angle: number;
  from: number;
  /** A fold that starts from a previewed pose (World.preview) comes back to the pose it folds from over `dur` first: the pose it was in, and the time spent. */
  lead: { from: THREE.Quaternion; t: number; dur: number } | null;
  /** A settle (a group let go of by the pointer: foldFeel.settleCurve, no pull-back) and the overshoot it is given, as a fraction of its way. */
  settle: boolean;
  over: number;
  /** The camera's shake at the stop, radians (0: none). */
  kick: number;
  t: number;
  dur: number;
  target: PuzzleState;
  onDone: (result: FoldResult) => void;
  /** The pull-back and the overshoot of the turn, `reduce` (no pull-back, no overshoot, no shake), the joints met and the group's size for the shake. */
  feel: Feel;
  reduce: boolean;
  joints: Joints;
  radius: number;
  stopped: boolean;
  onStop?: () => void;
}

/** What a finished fold tells the game: how many paths it joined (foldFeel.jointsOf). */
export interface FoldResult { joined: number }

/** A coincident copy of a group's meshes, wearing the preview's skin; `pairs` match each node of the copy to the node it copies. */
interface Skin { root: THREE.Group; meshes: THREE.Mesh[]; pairs: [THREE.Object3D, THREE.Object3D][] }

/**
 * Fold Mode's preview of one option of one group (World.preview): the group shows the pose the option would fold it to. `turn` is
 * how far the pivot is turned now (radians about `axis`, from `rest`, the pose the puzzle has it in), eased from `from` to `to`
 * as `k` goes 0..1. `exact` is the option's own pose (the group's matrix: the ease ends on it), null when going back.
 */
interface Preview {
  group: Id;
  pivot: THREE.Object3D;
  axis: THREE.Vector3;
  rest: THREE.Quaternion;
  exact: THREE.Quaternion | null;
  turn: number;
  from: number;
  to: number;
  k: number;
  /** A hand holds the group (the drag): it sets the pose, the preview only colours and marks. */
  held: boolean;
  /** Going away: the group goes back and the skin fades; the preview ends when both are done (and no hand holds it). */
  closing: boolean;
  show: number;
  blocked: boolean;
  /** Seconds since a blocked option came up (the blocker's two flashes). */
  flashT: number;
  skin: Skin;
  /** What the option has added besides the skin (the rim, the outline, the tiles, the blocker): taken away and rebuilt with each option. */
  parts: THREE.Object3D[];
  /** The lit tiles and the blockers of the option, for the debug hook. */
  litCount: number;
  blockers: string[];
}

/** The groups of a clock's tick while they turn: where each began and how far it goes, and the state they end in. */
interface AutoRun { turns: { pivot: THREE.Object3D; qStart: THREE.Quaternion; axis: THREE.Vector3; angle: number }[]; target: PuzzleState }

/** The face of one clockwork group: its gilt ring, the arc inside it, and how full the arc is shown (it refills quickly when a rest begins). */
interface ClockFace { group: THREE.Group; arc: THREE.Mesh; material: THREE.MeshBasicMaterial; shown: number }

/** The mark of one section's exit: its kit meshes (own glass, so it can breathe), and its light state. */
interface ExitMarker { section: Id; cell: string; at: THREE.Vector3; group: THREE.Group; glass: THREE.MeshStandardMaterial | null; pad: THREE.MeshBasicMaterial; flare: number }

export class World {
  readonly root = new THREE.Group();
  readonly colliders: THREE.Object3D[] = [];
  readonly consoleNodes = new Map<Id, THREE.Group>();
  state: PuzzleState;
  private pivots = new Map<Id, THREE.Object3D>();
  private plates = new Map<Id, { holder: THREE.Object3D; cell: string; target: number }>();
  private rails = new THREE.Group();
  private overlay = new THREE.Group();
  /** Fold Mode's preview: where its world-frame parts hang, its materials, the skins of the groups (made when first wanted) and the preview under way. */
  private readonly previewRoot = new THREE.Group();
  private readonly look = new PreviewLook();
  private readonly skins = new Map<Id, Skin>();
  private pv: Preview | null = null;
  private glows: { mesh: THREE.Mesh; life: number; max: number }[] = [];
  private pulses: { mesh: THREE.Mesh; t: number }[] = [];
  private anim: Anim | null = null;
  /**
   * v0.5 clockwork: the groups of a section's clock on the move, and the faces of the clocks. The clock's turn has a slot of its
   * own, not `anim`: `animating` holds back Fold Mode's keys and drag, and the clock runs through Fold Mode.
   */
  private auto: AutoRun | null = null;
  private readonly faces = new Map<Id, ClockFace>();
  private readonly turnQ = new THREE.Quaternion();
  /** The group a pointer is turning, about which axis, and the pose it was in when it was taken hold of (see beginDrag). */
  private drag: {
    group: Id; pivot: THREE.Object3D; base: THREE.Quaternion; axis: THREE.Vector3;
    /** The turn the hand has asked for, and (for a group taken hold of in its previewed pose) the turn it began from and the time spent coming to the hand. */
    hand: number;
    lead: { from: number; t: number } | null;
  } | null = null;
  /** The hidden boxes of each moving group's modules: what a pointer takes hold of (the kit's pieces are merged meshes, far too many triangles to pick against). */
  private readonly groupColliders = new Map<Id, THREE.Object3D[]>();
  private readonly otherColliders = new Map<Id, THREE.Object3D[]>();
  /** Fold Mode's handle (dragHandle.ts); hung on the root, not on a pivot, so the preview's skins do not copy it. */
  readonly handle: DragHandle;
  private readonly dust = new Dust();
  private readonly shake = new Shake();
  /** The marks of the sections' exits (none until the kit is in) and the section whose mark is lit. */
  private exits: ExitMarker[] = [];
  private exitSection: Id | null = null;
  /** reduceMotion, as last told by `applyShake`. */
  private calm = false;
  private gateDisc: THREE.Object3D | null = null;
  private gateOpening = false;
  private highlighted: Id | null = null;
  private consoleParts = new Map<Id, ConsoleParts>();
  private guidance = { ids: new Set<Id>(), level: 0, hidden: false };
  private warmProbes: THREE.Object3D[] = [];
  private time = 0;
  private kit: Kit | null = null;
  private flushEdges = new Set<string>();
  /** The plain stand-ins of the kit's set pieces, built only if the kit does not load. */
  private fallbacks: (() => void)[] = [];
  private cubeFaces: Partial<Record<CubeFace, DirName[]>> = {};
  /** The gilt-crowned piers and the sills of the arm towers: hidden while their group turns. */
  private crowns: { group: Id; node: THREE.Object3D }[] = [];
  /**
   * The parapets of a street that folds, in the street's own frame: shown while the walk map has none for it (it hangs, or
   * it is on its way), so the street is a walled street all the time and not a bare slab with lamp piers.
   */
  private streetRails: { id: Id; node: THREE.Object3D }[] = [];
  /** The sills at the ends of the towers' arms: shown where the arm meets a walkway, hidden while their group turns. */
  private sills: { group: Id | undefined; node: THREE.Object3D; out: THREE.Vector3 }[] = [];
  private readonly moduleById = new Map<Id, CompiledStage['modules'][number]>();
  /** v0.5 greybox: the cyan cores of the tethers (lit while the tether is joined to another), the handles, and the three lines. */
  private readonly tetherCores = new Map<Id, { material: THREE.MeshBasicMaterial; level: number }>();
  private joined = new Set<Id>();
  private readonly handles = new Map<Id, HandleParts>();
  private targetedHandle: Id | null = null;
  private hintedHandle: Id | null = null;
  /** The thread the player sees from a landing cell (ring to ring), the one in the hand while swinging, and the line from a handle to its group. */
  readonly previewThread: Thread;
  readonly handThread: Thread;
  private readonly handleLine: Thread;
  private readonly portal: THREE.ShaderMaterial;
  private readonly cs: CompiledStage;
  private readonly M: Materials;

  constructor(cs: CompiledStage, M: Materials) {
    this.cs = cs;
    this.M = M;
    this.portal = portalMaterial(M.accent);
    this.handle = new DragHandle(M);
    this.previewThread = new Thread(threadMaterial(M.accent, 1.5, 0.7));
    this.handThread = new Thread(threadMaterial(M.accent, 3, 1), 0.035);
    this.handleLine = new Thread(threadMaterial(M.accent, 1.3, 0.55), 0.02);
    this.state = cs.initialState();
    const cube = cs.modules.find((m) => m.type === 'cube3');
    const ctx = cube && cube.type === 'cube3' ? { cubeFaces: cube.params.faces as Record<CubeFace, DirName[]> } : {};
    this.cubeFaces = ctx.cubeFaces ?? {};
    for (const g of cs.stage.groups) {
      const p = new THREE.Group();
      p.name = `pivot:${g.id}`;
      p.position.set(g.pivot[0], g.pivot[1], g.pivot[2]);
      this.pivots.set(g.id, p);
      this.root.add(p);
    }
    for (const m of cs.modules) {
      this.moduleById.set(m.id, m);
      const v = buildModuleMesh(m, M, ctx);
      const f = cellFloor(m.at);
      if (m.group) {
        const g = cs.groups.get(m.group)!;
        v.root.position.set(f[0] - g.pivot[0], f[1] - g.pivot[1], f[2] - g.pivot[2]);
        this.pivots.get(m.group)!.add(v.root);
      } else {
        v.root.position.set(f[0], f[1], f[2]);
        this.root.add(v.root);
      }
      v.root.rotation.y = ((m.yaw ?? 0) * Math.PI) / 2;
      this.colliders.push(...v.colliders);
      const core = v.root.getObjectByName('tether-core') as THREE.Mesh | undefined;
      if (core) this.tetherCores.set(m.id, { material: core.material as THREE.MeshBasicMaterial, level: TETHER_GLOW.alone });
      if (m.group) this.groupColliders.set(m.group, [...(this.groupColliders.get(m.group) ?? []), ...v.colliders]);
      if (v.fallback) this.fallbacks.push(v.fallback);
      if (m.type === 'plate') {
        const holder = v.root.children[0];
        holder.scale.z = 0.001;
        this.plates.set(m.id, { holder, cell: m.at.join(','), target: 0 });
      }
    }
    for (const c of cs.stage.interactables) {
      const node = consoleMesh(c, M);
      const f = cellFloor(c.at);
      node.position.set(f[0], f[1], f[2]);
      this.consoleNodes.set(c.id, node);
      this.consoleParts.set(c.id, {
        glass: null,
        beacon: node.getObjectByName('beacon') as THREE.Mesh,
        guide: node.getObjectByName('guide') as THREE.Mesh,
      });
      this.root.add(node);
    }
    for (const h of cs.stage.handles ?? []) {
      const node = handleMesh(h, M);
      const point = cs.handlePoint(h);
      node.position.set(point[0], point[1], point[2]);
      const pivot = cs.groups.get(h.controls)!.pivot;
      this.handles.set(h.id, {
        node, spin: node.getObjectByName('spin')!, glyph: (node.getObjectByName('handle-core') as THREE.Mesh).material as THREE.MeshBasicMaterial,
        level: 0, pivot, point,
      });
      this.root.add(node);
    }
    this.root.add(this.rails, this.overlay, this.previewRoot, this.dust.group, this.handle.group, this.previewThread.mesh, this.handThread.mesh, this.handleLine.mesh);
    this.buildClockFaces();
    this.setState(this.state, false);
  }

  groupQuaternion(groupId: Id, s: PuzzleState): THREE.Quaternion {
    const g = this.cs.groups.get(groupId)!;
    return matToQuat(this.cs.groupMatrix(g, s[groupId] ?? g.initial));
  }

  setState(s: PuzzleState, animatePlates = true) {
    this.clearPreview(); // (the pose below is the puzzle's: nothing is previewed any more)
    this.state = s;
    for (const [id, p] of this.pivots) p.quaternion.copy(this.groupQuaternion(id, s));
    const wm = this.cs.walkMap(s);
    this.joined = new Set(wm.links.flatMap((l) => [l.a, l.b]));
    this.buildRails(wm, new Set());
    for (const c of this.crowns) c.node.visible = true;
    this.showSills(wm);
    for (const pl of this.plates.values()) {
      pl.target = wm.tiles.get(pl.cell)?.plate ? 1 : 0;
      if (!animatePlates) pl.holder.scale.z = Math.max(0.001, pl.target);
    }
  }

  get animating() {
    return this.anim !== null;
  }

  /** The group that is turning now (null when none is). */
  get animGroup(): Id | null {
    return this.anim?.group ?? null;
  }

  /** The node a group's modules hang on: it turns about the group's pivot, which is where it stands in the world. */
  pivotOf(group: Id): THREE.Object3D {
    return this.pivots.get(group)!;
  }

  /** Drop the turn that is under way at once, if there is one: the groups are back in the state the game has (a reset, a review shot). */
  abortAction() {
    if (!this.anim && !this.drag) return;
    this.anim = null;
    this.drag = null;
    this.setState(this.state);
  }

  /**
   * Animate an action from the current state; parapets and plates of the moving group retract meanwhile. The turn pulls
   * back a little, swings, overshoots a little and settles (foldFeel.foldCurve), the whole taking FOLD_TIME_GAIN of the plain
   * turn's time; at the stop the camera shakes and dust rises at the joints. `reduceMotion` turns that into one gentle ease.
   * `onStop` is called at the stop, `onDone` when the state changes (the turn is over), with what the fold joined.
   * `from`: a pointer has been turning the group (beginDrag) and let go of it at this angle (radians about the action's
   * axis): it goes on from there to the stop, with no pull-back (foldFeel.settleCurve), in the share of the time that is left.
   * `live` (v0.5): the player goes on walking while it turns (a handle's step, a StepAction), and the parapets are laid on this
   * map (movement.ts railsWhileMoving: every platform that stays, with walls on the edges toward the turning group); the plates
   * stay where they are, and the threads of the group go dark.
   */
  startAction(
    a: Action | StepAction, durationScale: number, onDone: (result: FoldResult) => void,
    fx: { reduceMotion?: boolean; onStop?: () => void; from?: number; live?: WalkMap } = {},
  ) {
    const target = this.cs.apply(this.state, a);
    const motion = this.cs.motionOf(this.state, a);
    const g = this.cs.groups.get(a.group)!;
    const pivot = this.pivots.get(a.group)!;
    const moving = new Set(this.cs.modules.filter((m) => m.group === a.group).map((m) => m.id));
    const held = fx.from !== undefined && this.drag?.group === a.group ? this.drag : null; // (what beginDrag has put away is already away)
    if (!held) {
      this.buildRails(fx.live ?? this.cs.walkMap(this.state), moving);
      for (const c of this.crowns) if (c.group === a.group) c.node.visible = false;
      for (const c of this.sills) if (c.group === a.group) c.node.visible = false;
      if (!fx.live) for (const pl of this.plates.values()) pl.target = 0;
    }
    // a thread with an end on the turning group is gone until it has stopped: both of its rings go dark
    this.joined = new Set(this.cs.walkMap(this.state).links.filter((l) => !moving.has(l.a) && !moving.has(l.b)).flatMap((l) => [l.a, l.b]));
    this.drag = null;
    const reduce = !!fx.reduceMotion;
    // a group that Fold Mode's preview has moved goes back to the pose the puzzle has it in, quickly, and the fold plays from there
    const here = this.pv?.group === a.group ? this.pv : null;
    const previewed = !held ? here : null; // (a hand that holds the group has already taken it out of its previewed pose)
    const comesFrom = previewed ? pivot.quaternion.clone() : null;
    const restPose = previewed ? previewed.rest.clone() : null;
    if (here) this.clearPreview();
    const { feel, radius } = feelOf(this.cs, this.state, a);
    const plain = ((g.durationMs ?? 2000) / 1000) * durationScale * (Math.abs(motion.quarters) === 2 ? 1.35 : 1);
    const angle = (motion.quarters * Math.PI) / 2;
    const from = held ? fx.from! : 0;
    const left = Math.abs(angle - from);
    this.anim = {
      group: a.group,
      pivot,
      qStart: held ? held.base : (restPose ?? pivot.quaternion.clone()),
      axis: AXIS[motion.axis],
      angle,
      from,
      lead: comesFrom ? { from: comesFrom, t: 0, dur: reduce ? 0 : PREVIEW.lead } : null,
      settle: !!held,
      over: held ? Math.min(0.3, (feel.over * Math.abs(angle)) / Math.max(left, 1e-6)) : 0,
      kick: reduce ? 0 : SHAKE_BASE * Math.min(1.4, Math.max(0.7, radius / SHAKE_REFERENCE_RADIUS)),
      t: 0,
      dur: held ? settleSeconds(plain, left / Math.abs(angle), reduce) : foldSeconds(plain, reduce),
      target,
      onDone,
      feel,
      reduce,
      joints: jointsOf(this.cs.walkMap(this.state), this.cs.walkMap(target), moving),
      radius,
      stopped: false,
      onStop: fx.onStop,
    };
  }

  // ---- turning a group by hand (Fold Mode's drag; game.ts drives it from pointer events) ----

  /**
   * A pointer has taken hold of `group`: what its fold would put away goes away now (its parapets stay in the world's frame
   * and would be left standing, its plates retract, the crowns and sills of the tower are hidden), as at the start of a fold.
   * `setDragAngle` then turns it about `axis` through its pivot, from the pose it is in.
   */
  beginDrag(group: Id, axis: 'x' | 'y' | 'z') {
    if (this.drag || this.anim) return;
    const moving = new Set(this.cs.modules.filter((m) => m.group === group).map((m) => m.id));
    this.buildRails(this.cs.walkMap(this.state), moving);
    for (const c of this.crowns) if (c.group === group) c.node.visible = false;
    for (const c of this.sills) if (c.group === group) c.node.visible = false;
    for (const pl of this.plates.values()) pl.target = 0;
    const base = this.groupQuaternion(group, this.state);
    const previewed = this.pv?.group === group ? this.pv : null;
    // (a group taken hold of in its previewed pose comes to the hand over `take` seconds, not at a jump)
    const lead = previewed && !this.calm ? { from: this.turnOf(previewed), t: 0 } : null;
    if (previewed) previewed.held = true;
    this.drag = { group, pivot: this.pivots.get(group)!, base, axis: AXIS[axis], hand: 0, lead };
  }

  get dragging(): boolean {
    return this.drag !== null;
  }

  /** How far the group a pointer holds is turned now (radians about its axis, from the pose it was taken in): 0 when none is held. It follows the settle too. */
  get dragTurn(): number {
    const d = this.drag;
    if (!d) return 0;
    const rel = d.pivot.quaternion.clone().multiply(d.base.clone().invert());
    return 2 * Math.atan2(d.axis.x * rel.x + d.axis.y * rel.y + d.axis.z * rel.z, rel.w);
  }

  /** Places on a group's hidden boxes, the biggest box first: its middle, then a third of the way to each of its ends (somewhere to take hold of the group: the e2e). */
  groupSamplePoints(group: Id): THREE.Vector3[] {
    const out: THREE.Vector3[] = [];
    const size = new THREE.Vector3();
    const boxes = (this.groupColliders.get(group) ?? []).map((c) => new THREE.Box3().setFromObject(c)).sort((a, b) => b.getSize(size).lengthSq() - a.getSize(size).lengthSq());
    for (const b of boxes) {
      const c = b.getCenter(new THREE.Vector3());
      const half = b.getSize(new THREE.Vector3()).multiplyScalar(0.5);
      out.push(c);
      for (const [x, y, z] of [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0], [0, -1, 0]]) out.push(c.clone().add(half.clone().multiply(new THREE.Vector3(x, y, z)).multiplyScalar(0.66)));
    }
    return out;
  }

  /** Turn the group a pointer holds to `angle` (radians about its axis, from the pose it was taken in). */
  setDragAngle(angle: number) {
    const d = this.drag;
    if (!d || this.anim) return;
    d.hand = angle;
    this.poseDrag(d);
  }

  private poseDrag(d: NonNullable<World['drag']>) {
    const turn = d.lead ? d.lead.from + (d.hand - d.lead.from) * ease(d.lead.t / PREVIEW.take) : d.hand;
    d.pivot.quaternion.copy(d.base).premultiply(new THREE.Quaternion().setFromAxisAngle(d.axis, turn));
  }

  /**
   * Let go of the group at `from` without changing the puzzle: it settles back to the pose it was taken in (foldFeel.settleCurve,
   * no overshoot), and the camera shakes a little as it arrives if `refused` (the stop it was heading for is blocked). `onDone`
   * runs when it is home.
   */
  settleDrag(from: number, opts: { refused?: boolean; reduceMotion?: boolean; durationScale?: number }, onDone: () => void) {
    const d = this.drag;
    if (!d || this.anim) return;
    const g = this.cs.groups.get(d.group)!;
    const reduce = !!opts.reduceMotion;
    const plain = ((g.durationMs ?? 2000) / 1000) * (opts.durationScale ?? 1);
    this.anim = {
      group: d.group,
      pivot: d.pivot,
      qStart: d.base,
      axis: d.axis,
      angle: 0,
      from,
      lead: null,
      settle: true,
      over: 0,
      kick: opts.refused && !reduce ? SHAKE_BASE : 0,
      t: 0,
      dur: Math.min(settleSeconds(plain, Math.abs(from) / (Math.PI / 2), reduce), 0.6),
      target: this.state,
      onDone: () => {
        this.drag = null;
        onDone();
      },
      feel: { ant: 0, over: 0 },
      reduce,
      joints: { joined: 0, seams: [] },
      radius: 0,
      stopped: false,
    };
  }

  /** Drop a drag at once (Fold Mode closed, the page lost focus, a review shot): the group is back in its pose and everything put away is back. */
  endDrag() {
    if (!this.drag) return;
    this.anim = null;
    this.drag = null;
    this.setState(this.state);
  }

  /**
   * Where a pointer ray first meets `group`'s own (hidden) boxes, unless another module's box is nearer: the point it takes hold of,
   * or null. The camera's matrices and the world's must be up to date.
   */
  pickBody(ray: THREE.Ray, group: Id): THREE.Vector3 | null {
    const mine = this.groupColliders.get(group);
    if (!mine?.length) return null;
    const caster = new THREE.Raycaster();
    caster.ray.copy(ray);
    const hit = caster.intersectObjects(mine, false)[0];
    if (!hit) return null;
    let rest = this.otherColliders.get(group);
    if (!rest) this.otherColliders.set(group, (rest = this.colliders.filter((c) => !mine.includes(c))));
    const others = caster.intersectObjects(rest, false)[0];
    return others && others.distance < hit.distance - 0.05 ? null : hit.point;
  }

  /** Progress of the running fold animation, 0..1 (1 when idle). */
  get animProgress() {
    return this.anim ? Math.min(1, this.anim.t / this.anim.dur) : 1;
  }

  /** The turn has reached its end (the overshoot's peak): the camera shakes, dust rises at the joints, the game plays the stop. */
  private stop(a: Anim) {
    a.stopped = true;
    this.dust.puff(a.joints.seams, a.reduce);
    if (a.kick > 0) this.shake.kick(a.kick);
    a.onStop?.();
  }

  /**
   * Shake the camera as the last stop does (call after the camera has been put where it looks; it is undone with the next
   * placing). `reduceMotion` (the setting, passed every frame) also keeps the exit marks from breathing.
   */
  applyShake(camera: THREE.Camera, reduceMotion = false) {
    this.calm = reduceMotion;
    if (!this.shake.active) return;
    camera.rotateY(this.shake.yaw);
    camera.rotateX(this.shake.pitch);
  }

  update(dt: number) {
    this.time += dt;
    this.shake.update(dt);
    this.dust.update(dt);
    if (this.anim) {
      const a = this.anim;
      a.t += dt;
      const k = Math.min(1, a.t / a.dur);
      const way = a.settle ? settleCurve(k, a.over, a.reduce) : foldCurve(k, a.feel, a.reduce);
      const q = new THREE.Quaternion().setFromAxisAngle(a.axis, a.from + (a.angle - a.from) * way);
      a.pivot.quaternion.copy(a.qStart).premultiply(q);
      if (a.lead && a.lead.t < a.lead.dur) {
        a.lead.t += dt;
        a.pivot.quaternion.slerpQuaternions(a.lead.from, a.pivot.quaternion, ease(a.lead.t / a.lead.dur));
      }
      if (!a.stopped && k >= (a.reduce ? 0.92 : STOP_AT)) this.stop(a);
      if (k >= 1) {
        this.anim = null;
        const before = this.cs.walkMap(this.state);
        this.setState(a.target);
        this.flashNewEdges(before, this.cs.walkMap(a.target));
        a.onDone({ joined: a.joints.joined });
      }
    } else if (this.drag?.lead) {
      const d = this.drag;
      d.lead!.t += dt;
      this.poseDrag(d);
      if (d.lead!.t >= PREVIEW.take) d.lead = null;
    }
    this.tickPreview(dt);
    for (const pl of this.plates.values()) {
      const z = pl.holder.scale.z;
      const nz = z + (pl.target - z) * Math.min(1, dt * 6);
      pl.holder.scale.z = Math.max(0.001, Math.abs(nz - pl.target) < 0.002 ? pl.target : nz);
      pl.holder.visible = pl.holder.scale.z > 0.01;
    }
    for (const [id, p] of this.consoleParts) {
      if (p.glass) p.glass.emissiveIntensity = id === this.highlighted ? GLASS_ACTIVE + Math.sin(this.time * 6) * 0.8 : GLASS_REST;
      p.beacon.visible = id === this.highlighted;
      if (p.beacon.visible) p.beacon.scale.x = p.beacon.scale.z = 1 + Math.sin(this.time * 6) * 0.35;
    }
    for (const e of this.exits) {
      if (!e.group.visible) continue;
      e.flare = Math.max(0, e.flare - dt / EXIT_FLARE_SECONDS);
      const breath = this.calm ? 0.5 : 0.5 + 0.5 * Math.sin(this.time * 2.4); // (steady with reduceMotion)
      if (e.glass) e.glass.emissiveIntensity = EXIT_GLOW[0] + (EXIT_GLOW[1] - EXIT_GLOW[0]) * breath + EXIT_FLARE * e.flare;
      e.pad.color.copy(this.M.accent).multiplyScalar(EXIT_PAD[0] + (EXIT_PAD[1] - EXIT_PAD[0]) * breath + EXIT_PAD_FLARE * e.flare);
      if (e.section !== this.exitSection && e.flare <= 0) e.group.visible = false; // the mark of a section left behind goes out once its flare is over
    }
    const follow = 1 - Math.exp(-dt * GLOW_RATE);
    for (const [id, c] of this.tetherCores) {
      c.level += ((this.joined.has(id) ? TETHER_GLOW.joined : TETHER_GLOW.alone) - c.level) * follow;
      c.material.color.copy(this.M.accent).multiplyScalar(c.level);
    }
    for (const [id, h] of this.handles) {
      const want = id === this.targetedHandle ? 1 : id === this.hintedHandle ? 0.55 + (this.calm ? 0 : 0.45 * Math.sin(this.time * 6)) : 0;
      h.level += (want - h.level) * follow;
      h.glyph.color.copy(this.M.accent).multiplyScalar(HANDLE_GLOW.rest + (HANDLE_GLOW.target - HANDLE_GLOW.rest) * h.level);
      h.node.scale.setScalar(1 + 0.16 * h.level);
      if (!this.calm) h.spin.rotation.y += dt * HANDLE_SPIN * (1 + 1.5 * h.level);
    }
    if (this.gateDisc) this.gateDisc.scale.setScalar(1 + Math.sin(this.time * 1.7) * 0.03);
    this.portal.uniforms.uTime.value = this.time;
    if (this.gateOpening) this.portal.uniforms.uOpen.value = Math.min(1, this.portal.uniforms.uOpen.value + dt / 2.5);
    this.glows = this.glows.filter((g) => {
      g.life -= dt;
      (g.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, g.life / g.max) * 0.85;
      if (g.life <= 0) this.dropOverlay(g.mesh);
      return g.life > 0;
    });
    this.pulses = this.pulses.filter((p) => {
      p.t += dt;
      const k = p.t / 1.6;
      p.mesh.scale.setScalar(1 + k * 30);
      (p.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 1 - k) * 0.7;
      if (k >= 1) this.dropOverlay(p.mesh);
      return k < 1;
    });
  }

  // ---- v0.5 clockwork: the groups of a section's clock turn together, on the game's clock (game.ts drives it) ----

  /** True while a clock's tick is turning its groups. */
  get autoMoving(): boolean {
    return this.auto !== null;
  }

  /**
   * A tick of the clock begins: every group the wait turns (`motionsOf`) is ready to be driven by `driveAuto`. As for a handle's
   * turn, the parapets are laid on `live` (movement.ts railsWhileMoving), the sills and crowns of the moving groups are put away, and
   * the threads that end on a moving group go dark until it has stopped. Nothing else of the world is touched: the plates stay,
   * and `anim` stays free (Fold Mode's keys and drag wait for it, and the clock runs through Fold Mode).
   */
  beginAuto(a: PlayerAction, live: WalkMap) {
    if (this.auto || this.anim) return;
    const motions = this.cs.motionsOf(this.state, a);
    const groups = new Set(motions.map((m) => m.group));
    const moving = new Set(this.cs.modules.filter((m) => !!m.group && groups.has(m.group)).map((m) => m.id));
    this.buildRails(live, moving);
    for (const c of this.crowns) if (groups.has(c.group)) c.node.visible = false;
    for (const c of this.sills) if (c.group && groups.has(c.group)) c.node.visible = false;
    this.joined = new Set(this.cs.walkMap(this.state).links.filter((l) => !moving.has(l.a) && !moving.has(l.b)).flatMap((l) => [l.a, l.b]));
    this.auto = {
      turns: motions.map((m) => {
        const pivot = this.pivots.get(m.group)!;
        return { pivot, qStart: pivot.quaternion.clone(), axis: AXIS[m.axis], angle: (m.quarters * Math.PI) / 2 };
      }),
      target: this.cs.apply(this.state, a),
    };
  }

  /** Put the groups of the tick `k` (0 to 1) of the way round: an ease in and out, over exactly the time the clock gives the motion. */
  driveAuto(k: number) {
    const a = this.auto;
    if (!a) return;
    const e = motionEase(k);
    for (const t of a.turns) t.pivot.quaternion.copy(t.qStart).premultiply(this.turnQ.setFromAxisAngle(t.axis, t.angle * e));
  }

  /** The tick is over: the groups are in the state it reaches (no flash of new edges: a clock's tick is not the player's find). */
  endAuto() {
    const a = this.auto;
    if (!a) return;
    this.auto = null;
    this.setState(a.target);
  }

  /** Drop a tick at once: the groups are back in the state the game has (a reset, a teleport of the debug hooks). */
  abortAuto() {
    if (!this.auto) return;
    this.auto = null;
    this.setState(this.state);
  }

  /**
   * The clock faces: a gilt ring on the floor round the pivot of each clockwork group, and inside it a cyan arc that drains as the
   * group's rest runs out (and is empty while it turns). Only the faces of `active.groups` (the clock of the section being played) show
   * an arc; `fill` is 0 to 1; `imminent` makes the arc flicker over its last moments (not with reduceMotion).
   */
  updateClockFaces(dt: number, active: { groups: readonly Id[]; fill: number; imminent: boolean } | null) {
    for (const [id, f] of this.faces) {
      const on = !!active && active.groups.includes(id);
      const target = on ? active.fill : 0;
      if (target > f.shown) f.shown = target - f.shown < 0.004 ? target : f.shown + (target - f.shown) * (1 - Math.exp(-dt * CLOCK_FACE.refill));
      else f.shown = target;
      const n = Math.ceil(f.shown * CLOCK_FACE.segments - 1e-6);
      f.arc.visible = on && n > 0;
      f.arc.geometry.setDrawRange(0, n * 6);
      const flicker = on && active.imminent && !this.calm ? 0.75 + 0.35 * Math.sin(this.time * 34) : 1;
      f.material.color.copy(this.M.accent).multiplyScalar(CLOCK_FACE.glow * flicker);
    }
  }

  /** How full the arc of a clockwork group's face is shown now (0 to 1): for the tests. */
  clockFaceFill(group: Id): number {
    const f = this.faces.get(group);
    return f && f.arc.visible ? f.shown : 0;
  }

  private buildClockFaces() {
    for (const g of this.cs.stage.groups) {
      if (g.kind !== 'states' || !g.auto) continue;
      const first = this.cs.modules.find((m) => m.group === g.id);
      const floorY = first ? cellFloor(first.at)[1] : g.pivot[1];
      const node = new THREE.Group();
      node.name = `clock-face:${g.id}`;
      node.position.set(g.pivot[0], floorY + CLOCK_FACE.lift, g.pivot[2]);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(CLOCK_FACE.radius, CLOCK_FACE.tube, 6, 72), this.M.brass);
      ring.rotation.x = Math.PI / 2;
      const material = this.M.glow.clone();
      material.side = THREE.DoubleSide;
      material.transparent = true; // (drawn after the opaque pass, on top of the paving: an opaque flat arc without depth writes is painted over by the floor drawn after it)
      material.depthWrite = false;
      const arc = new THREE.Mesh(new THREE.RingGeometry(CLOCK_FACE.arcIn, CLOCK_FACE.arcOut, CLOCK_FACE.segments, 1, Math.PI / 2, Math.PI * 2), material);
      arc.rotation.x = -Math.PI / 2;
      arc.position.y = CLOCK_FACE.arcLift; // (over the paving, and over the ring's middle: a flat arc level with the paving is lost in it)
      arc.visible = false;
      arc.frustumCulled = false;
      arc.renderOrder = 3;
      node.add(ring, arc);
      this.root.add(node);
      this.faces.set(g.id, { group: node, arc, material, shown: 0 });
    }
  }

  /**
   * The kit has loaded: build what the player sees from it: the slabs of the `tile`, `bridge` and `tower` modules, the
   * piers, the lamps, the set pieces of the puzzles (path cube, plates, mural, tower, gate), the consoles and the
   * parapets. Until then (and if it fails to load) only the colliders exist.
   */
  applyKit(kit: Kit) {
    this.kit = kit;
    const plan = planSlabs(this.cs);
    this.flushEdges = plan.flushEdges;
    const fixed = kit.build(plan.world, { tintOrigin: new THREE.Vector3(), walk: plan.walkWorld });
    fixed.name = 'kit:fixed';
    this.root.add(fixed);
    for (const [id, placements] of plan.modules) {
      const f = cellFloor(this.moduleById.get(id)!.at);
      this.root.getObjectByName(id)!.add(kit.build(placements, { tintOrigin: new THREE.Vector3(f[0], f[1], f[2]), walk: plan.walkModules.get(id) }));
    }
    this.addStreetRails(kit);
    this.addSetPieces(kit);
    this.addExitMarkers(kit);
    // the bronze and gilt of all consoles are two meshes; each console keeps its own glass, lit by itself
    this.root.updateMatrixWorld(true);
    const stands: { piece: string; matrix: THREE.Matrix4 }[] = [];
    for (const [id, node] of this.consoleNodes) {
      const slot = node.getObjectByName('body')!;
      for (const piece of ['console_body', 'console_head']) stands.push({ piece, matrix: slot.matrixWorld.clone() });
      const body = kit.build([{ piece: 'console_glass', matrix: new THREE.Matrix4() }], { own: ['M_console_glass'] });
      slot.add(body);
      const glass = body.getObjectByName('kit:M_console_glass') as THREE.Mesh | undefined;
      if (glass) {
        const mat = glass.material as THREE.MeshStandardMaterial;
        mat.emissive.copy(this.M.accent);
        mat.emissiveIntensity = GLASS_REST;
        this.consoleParts.get(id)!.glass = mat;
      }
    }
    const consoles = kit.build(stands);
    consoles.name = 'kit:consoles';
    consoles.applyMatrix4(new THREE.Matrix4().copy(this.root.matrixWorld).invert());
    this.root.add(consoles);
    const bulb = kit.material('M_lamp_bulb');
    if (bulb) bulb.emissiveIntensity = 2.6; // small and warm: just enough to glow against the dusk sky
    this.setState(this.state, false);
  }

  /**
   * The balustrades of the streets that fold, as the walk map lays them once a street is down: along both sides of every
   * cell but at a side port, a post at each end of a segment. They turn with the street.
   */
  private addStreetRails(kit: Kit) {
    const slots = kit.slots('balustrade', 'baluster_');
    for (const m of this.cs.modules) {
      if (m.type !== 'bridge' || !isStreet(m) || !m.group) continue;
      const open = new Set((m.params.sidePorts ?? []).map((p) => `${p.i}${p.side}`));
      const segments: THREE.Matrix4[] = [];
      const posts = new Map<string, THREE.Matrix4>();
      for (let i = 0; i < m.params.length; i++)
        for (const side of ['N', 'S'] as const) {
          if (open.has(`${i}${side}`)) continue;
          segments.push(sideMatrix(i * CELL, 0, 0, side));
          const z = side === 'N' ? -RAIL_LINE : RAIL_LINE;
          for (const x of [i * CELL - CELL / 2, i * CELL + CELL / 2]) posts.set(`${x},${z}`, new THREE.Matrix4().makeTranslation(x, 0, z));
        }
      const balusters = segments.flatMap((seg) => slots.map((b) => new THREE.Matrix4().multiplyMatrices(seg, b)));
      const node = new THREE.Group();
      node.name = 'street-rails';
      node.add(...kit.instances('balustrade_body', segments, 0.08), ...kit.instances('baluster_00', balusters, 0.1), ...kit.instances('post', [...posts.values()], 0.08));
      this.root.getObjectByName(m.id)!.add(node);
      this.streetRails.push({ id: m.id, node });
    }
  }

  /**
   * A sill bridges the joint between an arm's end and the walkway it meets: it is shown where a walkway stands there at
   * the arm's level, and not on an arm that ends in the air.
   */
  private showSills(wm: WalkMap) {
    if (!this.sills.length) return;
    this.root.updateMatrixWorld(true);
    const p = new THREE.Vector3();
    for (const sill of this.sills) {
      sill.node.parent!.localToWorld(p.copy(sill.out));
      sill.node.visible = false;
      for (const t of wm.tiles.values()) {
        const f = cellFloor(t.cell);
        if (Math.abs(f[0] - p.x) < 2 && Math.abs(f[2] - p.z) < 2 && Math.abs(t.floorY - p.y) < 0.05) sill.node.visible = true;
      }
    }
  }

  /** The gilt materials of the kit (none until it has loaded). */
  giltMaterials(): THREE.MeshStandardMaterial[] {
    return [...(this.kit?.giltMaterials() ?? []), this.handle.gilt];
  }

  /**
   * The gate's ring takes `RING_SKY` of the scene's sky, not the 2.4 times of the small gilt ornaments: a ring of polished
   * metal 9 m across mirrors a sky that is bright all round. Call once the sky is in, as for the gilt.
   */
  ringTakesSky(scene: THREE.Scene) {
    if (!scene.environment) return;
    for (const m of this.kit?.materialsNamed('M_gilt_broad') ?? []) {
      m.envMap = scene.environment;
      m.envMapIntensity = scene.environmentIntensity * RING_SKY;
      m.needsUpdate = true;
    }
  }

  /** The kit's pieces of the cube, the plates, the mural, the tower and the gate, each under its module's node. */
  private addSetPieces(kit: Kit) {
    for (const m of this.cs.modules) {
      const node = this.root.getObjectByName(m.id)!;
      if (m.type === 'cube3') {
        // its stone and paving are its own: toned by which way each face looks, whichever face is up
        const cube = kit.build(cubePlacements(m), { own: ['M_stone', 'M_paving', 'M_path_glass'] });
        this.lightGlass(cube, PATH_GLOW);
        for (const name of ['M_stone', 'M_paving']) {
          const mesh = cube.getObjectByName(`kit:${name}`) as THREE.Mesh | undefined;
          if (!mesh) continue;
          toneByFacing(mesh.material as THREE.MeshStandardMaterial, LOOK.sunDir, CUBE_TONE);
        }
        node.add(cube);
      } else if (m.type === 'tower') {
        const placed = towerPlacements(m);
        node.add(kit.build(placed.filter((p) => !TOWER_PUT_AWAY.includes(p.piece))));
        // the crown stands on a corner of the hub, which sweeps over the neighbours' parapets as the tower turns, and the
        // sills at the arms' ends pass the neighbours' edges: like the tower's own parapets they are put away for the turn
        const crown = kit.build(placed.filter((p) => p.piece === 'tower_crown'));
        for (const p of placed.filter((q) => q.piece === 'tower_sill')) {
          const sill = kit.build([p]);
          node.add(sill);
          // (a point just beyond the arm's end, in the tower's frame: the piece is modelled on the north arm, -Z)
          this.sills.push({ group: m.group, node: sill, out: new THREE.Vector3(0, 0, -6.5).applyMatrix4(p.matrix) });
        }
        node.add(crown);
        if (m.group) this.crowns.push({ group: m.group, node: crown });
      } else if (m.type === 'plate') {
        this.plates.get(m.id)!.holder.add(kit.build([{ piece: 'plate', matrix: new THREE.Matrix4() }]));
      } else if (m.type === 'deco' && m.params.kind === 'mural') {
        const tablets = kit.slots('mural', 'tablet_').map((t) => new THREE.Vector3().setFromMatrixPosition(t));
        node.add(kit.build(muralPlacements(tablets, MURAL_FACES.map((f) => faceArmsUV(f.face, this.cubeFaces[f.face] ?? [])))));
        // the letters under the tablets, on the bronze below each
        const pitch = tablets[1].x - tablets[0].x;
        const letters = new THREE.Mesh(
          new THREE.PlaneGeometry(pitch * tablets.length, pitch / 4),
          new THREE.MeshStandardMaterial({
            map: muralLetters(MURAL_FACES.map((f) => f.label)), transparent: true, depthWrite: false, roughness: 0.8,
            polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -20,
          }),
        );
        letters.position.set((tablets[0].x + tablets[tablets.length - 1].x) / 2, tablets[0].y - 0.87, tablets[0].z - 0.014);
        letters.receiveShadow = true;
        node.add(letters);
      } else if (m.type === 'deco' && m.params.kind === 'gate') {
        const s = m.params.size ?? 1;
        const gate = kit.build([{ piece: 'gate', matrix: new THREE.Matrix4() }]);
        const disc = kit.build([{ piece: 'CoreDisc', matrix: new THREE.Matrix4() }]);
        disc.name = 'gateDisc';
        disc.position.copy(kit.origin('CoreDisc')); // it breathes about its own centre
        const holder = new THREE.Group();
        holder.scale.setScalar(s);
        holder.add(gate, disc);
        node.add(holder);
        this.useGateDisc(disc);
      }
    }
    for (const glass of kit.materialsNamed('M_path_glass')) {
      glass.emissive.copy(this.M.accent);
      glass.emissiveIntensity = PATH_GLOW;
      shapeGlassLight(glass);
    }
  }

  /**
   * The mark of each section's exit (exitMarker.ts), built once from the kit's path-line pieces with a glass of its own so it
   * can breathe on its own; only the current section's is shown (`setExitSection`).
   */
  private addExitMarkers(kit: Kit) {
    for (const m of exitMarks(this.cs.stage)) {
      const group = kit.build(exitPlacements(m.cell, m.side), { own: ['M_path_glass', 'M_bronze_trim'] });
      group.name = `exit:${m.section}`;
      group.visible = false;
      const glass = this.lightGlass(group, EXIT_GLOW[0]);
      const pad = new THREE.MeshBasicMaterial({
        color: this.M.accent.clone().multiplyScalar(EXIT_PAD[0]), vertexColors: true, transparent: true, blending: THREE.AdditiveBlending,
        depthWrite: false, fog: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -10,
      });
      group.add(new THREE.Mesh(exitPad(m.cell, m.side), pad));
      this.root.add(group);
      this.exits.push({ section: m.section, cell: cellKey(m.cell), at: new THREE.Vector3(...cellFloor(m.cell)), group, glass, pad, flare: 0 });
    }
    this.showExits();
  }

  /** The cyan light of the path glass in a built group (a private copy of the kit's material): its colour, its strength, the shaping of its edges. */
  private lightGlass(group: THREE.Group, intensity: number): THREE.MeshStandardMaterial | null {
    const mesh = group.getObjectByName('kit:M_path_glass') as THREE.Mesh | undefined;
    if (!mesh) return null;
    const glass = mesh.material as THREE.MeshStandardMaterial;
    glass.emissive.copy(this.M.accent);
    glass.emissiveIntensity = intensity;
    shapeGlassLight(glass);
    return glass;
  }

  /** The section whose exit is marked: only its mark is lit (a mark that has just been crossed finishes its flare first). */
  setExitSection(section: Id) {
    this.exitSection = section;
    this.showExits();
  }

  private showExits() {
    for (const e of this.exits) e.group.visible = e.section === this.exitSection || e.flare > 0;
  }

  /** The exit at `cell` has been crossed: its mark flares and a ring of light runs out from it. */
  crossExit(cell: string) {
    for (const e of this.exits)
      if (e.cell === cell && e.group.visible) {
        e.flare = 1;
        this.pulse(e.at);
      }
  }

  /** The kit could not be loaded: show the plain collider slabs and the plain stand-ins so the game can still be played. */
  showColliders() {
    this.dropSkins(); // (they were made of what was there before)
    for (const c of this.colliders) c.visible = true;
    for (const f of this.fallbacks) f();
    this.fallbacks = [];
    this.useGateDisc(this.root.getObjectByName('gateDisc'));
  }

  /** The gate's disc pulses and shows the portal shader instead of a flat glow. */
  private useGateDisc(o: THREE.Object3D | undefined) {
    this.gateDisc = o ?? null;
    let disc: THREE.Mesh | undefined;
    o?.traverse((x) => {
      if (!disc && (x as THREE.Mesh).isMesh) disc = x as THREE.Mesh;
    });
    if (!disc) return;
    prepareDisc(disc.geometry);
    disc.material = this.portal;
    disc.castShadow = false;
  }

  /** The finale: the portal brightens and turns faster. */
  openGate() {
    this.gateOpening = true;
  }

  /**
   * Compile every material once (including Fold Mode's preview) so the first Fold Mode does not stutter; resolves when they are
   * ready. `compile` is the engine's (it compiles for the pass that draws, `Engine.precompile`). Nothing of this is drawn: the
   * skins stay hidden and the probes too, compiling needs the objects but not their being seen.
   */
  warmUp(compile: (scene: THREE.Object3D) => Promise<unknown>, scene: THREE.Scene): Promise<void> {
    for (const g of this.cs.stage.groups) this.skinFor(g.id);
    // (the marks' shaders: one small object for each material the skins do not use)
    const zero = new THREE.Vector3();
    const bars = () => edgeBars([{ min: [0, 0, 0], max: [1, 1, 1] }], { width: 0.1, grow: 0, origin: zero })!;
    const marks = tileMarks([{ x: 0, y: 0, z: 0 }], zero)!;
    const look = this.look;
    for (const [geometry, material] of [[bars(), look.rimOk], [bars(), look.outline], [bars(), look.outlineCore], [marks, look.tiles], [bars(), look.blockFill], [bars(), look.blockEdge]] as const) {
      const probe = new THREE.Mesh(geometry, material);
      probe.visible = false;
      this.previewRoot.add(probe);
      this.warmProbes.push(probe);
    }
    return compile(scene)
      .catch(() => {})
      .then(() => this.endWarmUp());
  }

  /** Drop the warm-up probes; safe to call again (compileAsync settles on its own schedule). */
  private endWarmUp() {
    for (const p of this.warmProbes) {
      this.previewRoot.remove(p);
      (p as THREE.Mesh).geometry.dispose();
    }
    this.warmProbes = [];
  }

  /**
   * Review shots: a clean scene at time zero in `state`, whatever happened before. Nothing is folding, no flash, no preview
   * or warm-up leftover is shown, and the animations that run on time start from the same phase.
   */
  resetForShot(state: PuzzleState) {
    this.anim = null;
    this.auto = null;
    this.drag = null;
    this.handle.show(false);
    this.endWarmUp();
    this.clearPreview(); // (setState below puts the group in the pose of `state`)
    this.dust.clear();
    this.shake.clear();
    for (const e of this.exits) e.flare = 0;
    this.showExits();
    for (const g of this.glows) this.dropOverlay(g.mesh);
    for (const p of this.pulses) this.dropOverlay(p.mesh);
    this.glows = [];
    this.pulses = [];
    this.time = 0;
    this.gateOpening = false;
    this.portal.uniforms.uOpen.value = 0;
    this.highlighted = null;
    this.setGuidanceHidden(false);
    this.setState(state, false);
  }

  highlightConsole(id: Id | null) {
    this.highlighted = id;
  }

  /** The handle Q and E turn now (null: none): it lights up, and a thin line runs from it to the pivot of the group it turns. */
  setHandleTarget(id: Id | null) {
    if (id === this.targetedHandle) return;
    this.targetedHandle = id;
    const h = id ? this.handles.get(id) : null;
    if (h) this.handleLine.place(h.point, h.pivot);
    else this.handleLine.hide();
  }

  /** The handle Q and E turn now (null: none). */
  get targetedHandleId(): Id | null {
    return this.targetedHandle;
  }

  /** A hint points at this handle (it pulses, as a console does): null for none. */
  highlightHandle(id: Id | null) {
    this.hintedHandle = id;
  }

  /** A puff of dust where a swing has landed (nothing but a faint still puff with reduceMotion). */
  landed(at: THREE.Vector3, reduce = false) {
    this.dust.puff([{ x: at.x, y: at.y, z: at.z, side: 'N' }], reduce);
  }

  /** Shake the camera a little (the same shake as a fold's stop). */
  nudge(amplitude: number) {
    this.shake.kick(amplitude);
  }

  /**
   * What stood in the way of a step that was refused: each blocker (a module, a console's stand, or `player` for the standing
   * place and the body of the player at `player`) flashes red for about a second.
   */
  flashBlockers(blockedBy: readonly string[], player: THREE.Vector3 | null) {
    const boxes = [...this.cs.worldBoxes(this.state), ...this.cs.anchorBoxes()];
    const flash = (centre: THREE.Vector3, size: THREE.Vector3) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(size.x + 0.3, size.y + 0.3, size.z + 0.3), this.M.blockedFlash.clone());
      m.position.copy(centre);
      m.userData.ownMaterial = true;
      this.overlay.add(m);
      this.glows.push({ mesh: m, life: 0.9, max: 0.9 });
    };
    for (const b of boxes) {
      if (!blockedBy.includes(b.module)) continue;
      const size = new THREE.Vector3(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]);
      if (size.y > 6) size.y = 6; // a tall column: its top only
      flash(new THREE.Vector3((b.min[0] + b.max[0]) / 2, b.max[1] - size.y / 2, (b.min[2] + b.max[2]) / 2), size);
    }
    if (blockedBy.includes('player') && player) flash(player.clone().add(new THREE.Vector3(0, 0.9, 0)), new THREE.Vector3(0.8, 1.8, 0.8));
  }

  /** Faint guidance columns over the given consoles; level 0..1 comes from the `beacon` tunable. */
  setGuidance(ids: Id[], level: number) {
    this.guidance.ids = new Set(ids);
    this.guidance.level = level;
    this.applyGuidance();
  }

  /** Hide the guidance columns while they would stand in front of what matters (Fold Mode, folds, the finale). */
  setGuidanceHidden(hidden: boolean) {
    this.guidance.hidden = hidden;
    this.applyGuidance();
  }

  private applyGuidance() {
    const { ids, level, hidden } = this.guidance;
    for (const [id, p] of this.consoleParts) {
      const on = !hidden && ids.has(id) && level > 0.01;
      p.guide.visible = on;
      if (on) (p.guide.material as THREE.MeshBasicMaterial).opacity = 0.09 + 0.2 * level; // of a soft-edged column that is brightest at its foot and fades out upwards
    }
  }

  /** Expanding ring of light, used when a console fires. */
  pulse(at: THREE.Vector3) {
    const m = new THREE.Mesh(
      new THREE.RingGeometry(0.9, 1.0, 64),
      new THREE.MeshBasicMaterial({ color: this.M.accent.clone().multiplyScalar(3), transparent: true, depthWrite: false, side: THREE.DoubleSide }),
    );
    m.rotation.x = -Math.PI / 2;
    m.position.copy(at).add(new THREE.Vector3(0, 0.05, 0));
    m.userData.ownMaterial = true;
    this.overlay.add(m);
    this.pulses.push({ mesh: m, t: 0 });
  }

  // ---- Fold Mode's preview: the real group moves to the pose of the option shown (previewLook.ts has how it looks) ----

  /**
   * Fold Mode's preview of option `a`: the group it moves is brought to the pose the fold would leave it in (eased over
   * PREVIEW.ease; nothing of the puzzle changes: not the state, nor the walk map, nor the colliders the player meets). It wears a
   * cyan skin and rim when the fold can be done, and a red hatched one when something is in the way (`blockedBy`: those pieces
   * flash red twice and stay red); a faint outline stays where the group stands now; the floor tiles the fold opens (`lit`) carry
   * a square. `lines` widens the lines (previewLook.lineScale). `null` takes it all back: the group goes home and the marks fade. While a hand holds the group (beginDrag) the
   * hand sets the pose and this changes only the colours and the marks.
   */
  preview(a: Action | null, blockedBy: readonly string[], lit: readonly LitTile[] = [], lines = 1) {
    const was = this.pv;
    if (was) this.letGo(was);
    if (!a) {
      if (was && !was.closing) {
        was.closing = true;
        if (!was.held) this.easeTo(was, 0, null);
      }
      return;
    }
    const motion = this.cs.motionOf(this.state, a);
    const axis = AXIS[motion.axis];
    let pv = was;
    if (pv && (pv.group !== a.group || (pv.closing && !pv.axis.equals(axis)))) {
      this.dropPreview(); // (another group, or another axis while the last was still on its way home: that one is put back at once)
      pv = null;
    }
    pv ??= this.pv = this.openPreview(a.group, axis);
    pv.closing = false;
    pv.blocked = blockedBy.length > 0;
    pv.flashT = 0;
    const target = this.cs.apply(this.state, a);
    const exact = this.groupQuaternion(a.group, target);
    this.fadeSkin(a.group, target);
    for (const m of pv.skin.meshes) m.material = pv.blocked ? this.look.skinBlocked : this.look.skinOk;
    this.layParts(pv, blockedBy, lit, exact, lines);
    const turn = (motion.quarters * Math.PI) / 2;
    if (pv.held) {
      pv.to = turn;
      pv.exact = exact;
    } else this.easeTo(pv, turn, exact);
  }

  /** The skin is whole near the top of a shaft (the tower's, going down into the haze) and fades out far below it. */
  private fadeSkin(group: Id, target: PuzzleState) {
    let top: number | null = null;
    for (const s of [this.state, target])
      for (const b of this.cs.worldBoxes(s))
        if (this.moduleById.get(b.module)?.group === group && b.max[1] - b.min[1] > PREVIEW.shaft.above) top = Math.max(top ?? -Infinity, b.max[1]);
    this.look.fadeBelow(top);
  }

  /** reduceMotion, told before a preview begins (it is also told every step by `applyShake`, after the keys have been read): the group snaps to its pose and the marks stand steady. */
  setReduceMotion(on: boolean) {
    this.calm = on;
  }

  /** What the preview shows now, for the debug hook: the pose, the skin, and what has been laid. */
  previewInfo() {
    const pv = this.pv;
    if (!pv) return null;
    const q = pv.pivot.quaternion;
    const deg = (r: number) => (r * 180) / Math.PI;
    let squares = 0;
    for (const o of pv.parts) {
      const mesh = o as THREE.Mesh;
      if (mesh.name === 'preview-tiles') squares += Number(mesh.userData.tiles ?? 0);
    }
    return {
      group: pv.group, blocked: pv.blocked, closing: pv.closing, held: pv.held,
      turn: deg(pv.turn), target: deg(pv.to), k: pv.k, show: pv.show, flash: flashLevel(pv.flashT),
      quaternion: [q.x, q.y, q.z, q.w], exact: pv.exact ? [pv.exact.x, pv.exact.y, pv.exact.z, pv.exact.w] : null, rest: [pv.rest.x, pv.rest.y, pv.rest.z, pv.rest.w],
      lit: pv.litCount, squares, blockers: pv.blockers,
      skin: pv.skin.root.visible && pv.skin.meshes[0]?.material === this.look.skinBlocked ? 'blocked' : pv.skin.root.visible ? 'ok' : 'none',
      parts: pv.parts.map((o) => o.name).filter((n) => n),
    };
  }

  /** The group is lifted off the world: what turns with it but hangs in the world's frame or on its own (parapets, plates, crowns, sills) is put away, as at the start of a fold. */
  private putAway(group: Id) {
    const moving = new Set(this.cs.modules.filter((m) => m.group === group).map((m) => m.id));
    this.buildRails(this.cs.walkMap(this.state), moving);
    for (const c of this.crowns) if (c.group === group) c.node.visible = false;
    for (const c of this.sills) if (c.group === group) c.node.visible = false;
    for (const pl of this.plates.values()) pl.target = 0;
  }

  private openPreview(group: Id, axis: THREE.Vector3): Preview {
    const pivot = this.pivots.get(group)!;
    this.putAway(group);
    const skin = this.skinFor(group);
    for (const [from, to] of skin.pairs) to.visible = from.visible; // (the crowns and sills are away now: the skin has none either)
    skin.root.visible = true;
    return {
      group, pivot, axis, rest: this.groupQuaternion(group, this.state), exact: null, turn: 0, from: 0, to: 0, k: 1, held: this.drag?.group === group, closing: false,
      show: 0, blocked: false, flashT: 0, skin, parts: [], litCount: 0, blockers: [],
    };
  }

  /** The turn of the pivot now: radians about the preview's axis from the pose the puzzle has it in, within (-pi, pi]. */
  private turnOf(pv: Preview): number {
    const rel = pv.pivot.quaternion.clone().multiply(pv.rest.clone().invert());
    const t = 2 * Math.atan2(pv.axis.x * rel.x + pv.axis.y * rel.y + pv.axis.z * rel.z, rel.w);
    return t > Math.PI ? t - 2 * Math.PI : t <= -Math.PI ? t + 2 * Math.PI : t;
  }

  /** From where the pivot is to `turn` (and, at the end, to the exact pose `exact`; null: the pose the puzzle has), over PREVIEW.ease. */
  private easeTo(pv: Preview, turn: number, exact: THREE.Quaternion | null) {
    pv.from = pv.turn = this.turnOf(pv);
    pv.to = turn;
    pv.exact = exact;
    pv.k = this.calm ? 1 : 0;
    this.poseEase(pv);
  }

  private poseEase(pv: Preview) {
    if (pv.k >= 1) {
      pv.turn = pv.to;
      pv.pivot.quaternion.copy(pv.exact ?? pv.rest);
      return;
    }
    pv.turn = pv.from + (pv.to - pv.from) * ease(pv.k);
    pv.pivot.quaternion.copy(pv.rest).premultiply(new THREE.Quaternion().setFromAxisAngle(pv.axis, pv.turn));
  }

  /** The hand that held the group has let go (the fold went on from it, or it settled back, or the drag was dropped): the preview's ease takes over from the pose it is in. */
  private letGo(pv: Preview) {
    if (!pv.held || this.drag) return;
    pv.held = false;
    this.easeTo(pv, pv.closing ? 0 : pv.to, pv.closing ? null : pv.exact);
  }

  private tickPreview(dt: number) {
    const pv = this.pv;
    if (!pv) return;
    this.letGo(pv);
    pv.flashT += dt;
    const calm = this.calm;
    if (!pv.held && pv.k < 1) {
      pv.k = calm ? 1 : Math.min(1, pv.k + dt / PREVIEW.ease);
      this.poseEase(pv);
    }
    const goal = pv.closing ? 0 : 1;
    pv.show = calm ? goal : pv.show + Math.sign(goal - pv.show) * Math.min(Math.abs(goal - pv.show), dt / PREVIEW.fade);
    if (pv.closing && !pv.held && pv.k >= 1 && pv.show <= 0) return this.dropPreview();
    this.look.set(ease(pv.show), this.time, flashLevel(pv.flashT), calm);
  }

  /** The preview ends with the group at home: its marks are gone, and what was put away is back. */
  private dropPreview() {
    if (!this.pv) return;
    this.clearPreview();
    if (!this.drag && !this.anim) this.setState(this.state);
  }

  /** Take the preview's marks and skin away without touching the pose or what was put away (the caller does that: a fold, a drag, a new state). */
  private clearPreview() {
    const pv = this.pv;
    if (!pv) return;
    this.pv = null;
    this.takeParts(pv);
    pv.skin.root.visible = false;
  }

  private takeParts(pv: Preview) {
    for (const o of pv.parts) {
      o.parent?.remove(o);
      o.traverse((x) => (x as THREE.Mesh).geometry?.dispose());
    }
    pv.parts = [];
  }

  /**
   * What the option adds to the group: the rim on its solids (in its frame, so it turns with it), the outline where it stands now,
   * the squares on the tiles it opens (the group's own tiles in its frame, in the pose they will have), and the blocker's red.
   */
  private layParts(pv: Preview, blockedBy: readonly string[], lit: readonly LitTile[], exact: THREE.Quaternion, k: number) {
    this.takeParts(pv);
    const look = this.look;
    const zero = new THREE.Vector3();
    const origin = pv.pivot.position;
    const ids = new Set(this.cs.modules.filter((m) => m.group === pv.group).map((m) => m.id));
    const boxes = this.cs.worldBoxes(this.state);
    const mine = boxes.filter((b) => ids.has(b.module));
    const put = (parent: THREE.Object3D, name: string, geometry: THREE.BufferGeometry | null, material: THREE.Material, order: number, tiles = 0) => {
      if (!geometry) return;
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = name;
      mesh.userData.tiles = tiles;
      mesh.renderOrder = order;
      mesh.castShadow = mesh.receiveShadow = false;
      mesh.raycast = () => {};
      parent.add(mesh);
      pv.parts.push(mesh);
    };
    const frame = (q: THREE.Quaternion) => {
      const holder = new THREE.Group(); // (a frame that is where the world is at the pose `q`, whatever the pivot's pose)
      holder.quaternion.copy(q).invert();
      pv.pivot.add(holder);
      pv.parts.push(holder);
      return holder;
    };
    const rim = PREVIEW.rim;
    put(frame(pv.rest), 'preview-rim', edgeBars(mine, { width: rim.width * k, grow: rim.grow, origin, shaft: PREVIEW.shaft }), pv.blocked ? look.rimBlocked : look.rimOk, 4);
    const out = PREVIEW.outline;
    put(this.previewRoot, 'preview-outline', edgeBars(mine, { width: out.width * k, grow: out.grow, origin: zero }), look.outline, 2);
    put(this.previewRoot, 'preview-outline', edgeBars(mine, { width: out.core * k, grow: out.grow, origin: zero }), look.outlineCore, 3);
    const own = lit.filter((t) => this.moduleById.get(t.module)?.group === pv.group);
    const fixed = lit.filter((t) => this.moduleById.get(t.module)?.group !== pv.group);
    put(frame(exact), 'preview-tiles', tileMarks(own, origin, k), look.tiles, 5, own.length);
    put(this.previewRoot, 'preview-tiles', tileMarks(fixed, zero, k), look.tiles, 5, fixed.length);
    const b = PREVIEW.blocker;
    const named = [...boxes, ...this.cs.anchorBoxes()].filter((x) => blockedBy.includes(x.module));
    for (const x of named) {
      const min = [...x.min] as [number, number, number];
      if (x.max[1] - min[1] > b.tall) min[1] = x.max[1] - b.tall; // (a shaft: only its top)
      const size = new THREE.Vector3(x.max[0] - min[0], x.max[1] - min[1], x.max[2] - min[2]).addScalar(b.grow * 2);
      const fill = new THREE.BoxGeometry(size.x, size.y, size.z);
      fill.translate((min[0] + x.max[0]) / 2, (min[1] + x.max[1]) / 2, (min[2] + x.max[2]) / 2);
      put(this.previewRoot, 'preview-blocker', fill, look.blockFill, 3);
      put(this.previewRoot, 'preview-blocker', edgeBars([{ min, max: x.max }], { width: b.edgeWidth * k, grow: b.grow, origin: zero }), look.blockEdge, 4);
    }
    pv.litCount = lit.length;
    pv.blockers = [...blockedBy];
  }

  /** A coincident copy of a group's meshes under its pivot, ready to take the skin's material (made when first wanted: after the kit is in). */
  private skinFor(group: Id): Skin {
    const hit = this.skins.get(group);
    if (hit) return hit;
    const pivot = this.pivots.get(group)!;
    const root = new THREE.Group();
    root.name = `preview-skin:${group}`;
    root.visible = false;
    const skin: Skin = { root, meshes: [], pairs: [] };
    const walk = (from: THREE.Object3D, to: THREE.Object3D) => {
      skin.pairs.push([from, to]);
      to.castShadow = to.receiveShadow = false;
      const mesh = to as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.material = this.look.skinOk;
        mesh.renderOrder = 1;
        mesh.raycast = () => {};
        skin.meshes.push(mesh);
      }
      from.children.forEach((c, i) => walk(c, to.children[i]));
    };
    for (const child of pivot.children) {
      const copy = child.clone(true);
      walk(child, copy);
      root.add(copy);
    }
    pivot.add(root);
    this.skins.set(group, skin);
    return skin;
  }

  /** The skins were made of the meshes there were (the kit's, or the plain colliders): when those change they are made again. */
  private dropSkins() {
    this.clearPreview();
    for (const s of this.skins.values()) s.root.parent?.remove(s.root);
    this.skins.clear();
  }

  /** Remove an overlay mesh and free its geometry (and its material, when nothing else shares it). */
  private dropOverlay(o: THREE.Object3D) {
    this.overlay.remove(o);
    const m = o as THREE.Mesh;
    m.geometry?.dispose();
    if (o.userData.ownMaterial) (m.material as THREE.Material).dispose();
  }

  /** Brief glow on edges that just opened, so the new connection is obvious. */
  private flashNewEdges(before: WalkMap, after: WalkMap) {
    for (const t of after.tiles.values())
      for (const s of SIDES) {
        if (!t.open[s] || before.tiles.get(t.key)?.open[s]) continue;
        const f = cellFloor(t.cell);
        const d = DIRS[s];
        const m = new THREE.Mesh(
          new THREE.PlaneGeometry(4, 4),
          new THREE.MeshBasicMaterial({ color: this.M.accent.clone().multiplyScalar(2.2), transparent: true, depthWrite: false, opacity: 0.8 }),
        );
        m.rotation.x = -Math.PI / 2;
        m.position.set(f[0] + d[0] * 0.5, t.floorY + 0.04, f[2] + d[2] * 0.5);
        m.userData.ownMaterial = true;
        this.overlay.add(m);
        this.glows.push({ mesh: m, life: 2.2, max: 2.2 });
      }
  }

  /**
   * Parapets on every closed edge of the walk map, from kit pieces: balustrades on bridges, plazas, the arm tower and
   * the sunny side of the roads, low ashlar walls where a road only waits for its neighbour, on the shaded side of the
   * roads and on the path cube, and a post wherever segments meet, turn or end.
   */
  private buildRails(wm: WalkMap, hiddenModules: Set<Id>) {
    for (const c of [...this.rails.children]) {
      this.rails.remove(c);
      (c as THREE.InstancedMesh).dispose(); // the geometry belongs to the kit and stays
    }
    const kit = this.kit;
    if (!kit) return;
    // a folding street carries its own parapets wherever this map gives it none
    for (const r of this.streetRails) {
      let walked = false;
      for (const t of wm.tiles.values()) if (t.module === r.id) walked = true;
      r.node.visible = !walked || hiddenModules.has(r.id);
    }
    const lists: Record<'balustrade' | 'wall_a' | 'wall_b', THREE.Matrix4[]> = { balustrade: [], wall_a: [], wall_b: [] };
    const posts = new Map<string, THREE.Matrix4>();
    const step = (cell: readonly number[], s: Side) => `${cell[0] + DIRS[s][0]},${cell[1]},${cell[2] + DIRS[s][2]}`;
    for (const t of wm.tiles.values()) {
      if (hiddenModules.has(t.module)) continue;
      const f = cellFloor(t.cell);
      const m = this.moduleById.get(t.module);
      SIDES.forEach((s, k) => {
        if (t.open[s]) return;
        const d = DIRS[s];
        let kind: keyof typeof lists = (t.cell[0] + t.cell[2]) % 2 ? 'wall_a' : 'wall_b';
        if (m?.type === 'tower') kind = 'balustrade';
        else if (m?.type === 'bridge') {
          // across the end of a bridge a wall, along its sides the balustrade
          const along = [s, SIDES[(k + 2) % 4]].some((x) => wm.tiles.get(step(t.cell, x))?.module === t.module);
          if (!along || m.params.length === 1) kind = 'balustrade';
        } else if (m?.type === 'tile' && !this.flushEdges.has(edgeKey(f[0], f[1], f[2], s))) {
          const [w, dd] = m.params.size ?? [1, 1];
          if (Math.min(w, dd) > 1 || s === 'S' || s === 'W') kind = 'balustrade';
        }
        lists[kind].push(sideMatrix(f[0], t.floorY, f[2], s));
        // posts at both ends: on an outer corner, on the joint with the next segment, or in an inner corner
        for (const a of [SIDES[(k + 1) % 4], SIDES[(k + 3) % 4]]) {
          const u = DIRS[a];
          const next = wm.tiles.get(step(t.cell, a));
          // where the neighbour's walkway turns the corner the post stands 16 cm further on, in the corner. On the pieces that
          // move (the street, the arm tower) it stays on the cell's edge as at a straight joint: in the corner it leaves the
          // end of their parapet open, and shows the end face that is baked to be hidden
          const moves = !!m?.group && (m.type === 'tower' || isStreet(m));
          const corner = !moves && next && next.open[s] && Math.abs(next.floorY - t.floorY) < 0.01;
          const reach = !t.open[a] ? RAIL_LINE : corner ? 2.16 : 2;
          const x = f[0] + d[0] * RAIL_LINE + u[0] * reach;
          const z = f[2] + d[2] * RAIL_LINE + u[2] * reach;
          posts.set(`${x.toFixed(2)},${t.floorY.toFixed(2)},${z.toFixed(2)}`, new THREE.Matrix4().makeTranslation(x, t.floorY, z));
        }
      });
    }
    const slots = kit.slots('balustrade', 'baluster_');
    const each: THREE.Matrix4[] = [];
    for (const seg of lists.balustrade)
      for (const b of slots) each.push(new THREE.Matrix4().multiplyMatrices(seg, b));
    this.rails.add(
      ...kit.instances('balustrade_body', lists.balustrade, 0.08),
      ...kit.instances('baluster_00', each, 0.1),
      ...kit.instances('wall_a', lists.wall_a, 0.08),
      ...kit.instances('wall_b', lists.wall_b, 0.08),
      ...kit.instances('post', [...posts.values()], 0.08),
      ...kit.instances('grime', [...lists.balustrade, ...lists.wall_a, ...lists.wall_b]),
    );
  }

  /** Centre of a group's solids in a state. */
  groupCentre(groupId: Id, s: PuzzleState): THREE.Vector3 {
    const box = new THREE.Box3();
    const ids = new Set(this.cs.modules.filter((m) => m.group === groupId).map((m) => m.id));
    for (const b of this.cs.worldBoxes(s))
      if (ids.has(b.module)) box.expandByPoint(new THREE.Vector3(...b.min)).expandByPoint(new THREE.Vector3(...b.max));
    return box.getCenter(new THREE.Vector3());
  }

  /** Centre and radius that frame a group over several states, limited to the band around the player's level. */
  framing(groupId: Id, states: PuzzleState[], player: THREE.Vector3): { center: THREE.Vector3; radius: number } {
    const box = new THREE.Box3();
    const ids = new Set(this.cs.modules.filter((m) => m.group === groupId).map((m) => m.id));
    const lo = player.y - 10;
    const hi = player.y + 30;
    for (const s of states)
      for (const b of this.cs.worldBoxes(s)) {
        if (!ids.has(b.module)) continue;
        const y0 = Math.min(Math.max(b.min[1], lo), hi);
        const y1 = Math.min(Math.max(b.max[1], lo), hi);
        box.expandByPoint(new THREE.Vector3(b.min[0], y0, b.min[2]));
        box.expandByPoint(new THREE.Vector3(b.max[0], y1, b.max[2]));
      }
    box.expandByPoint(player.clone().add(new THREE.Vector3(0, 1.5, 0)));
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    sphere.center.y = Math.max(sphere.center.y, player.y + 1);
    return { center: sphere.center, radius: Math.min(22, Math.max(7, sphere.radius)) };
  }
}
