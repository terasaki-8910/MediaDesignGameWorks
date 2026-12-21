// The Blender-built kit (art/blender/gen_*.py -> public/assets/kit/*.glb): loading, and turning lists of placed pieces
// into a few merged or instanced meshes. Piece names are the node names the scripts document.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * `materials` holds the tiling stone maps once; the other files only name M_paving and M_stone. The last six are the set
 * pieces of the puzzles (setPieces.ts): the path cube, its plates and mural, the arm tower, the street's dressing, the gate.
 */
export const KIT_FILES = ['materials', 'floor', 'parapet', 'pier', 'pylon', 'console', 'lamp', 'cube', 'plate', 'mural', 'tower', 'street', 'gate'] as const;

export interface KitPart { geometry: THREE.BufferGeometry; material: THREE.MeshStandardMaterial; matrix: THREE.Matrix4 }
/** A piece at a place: `matrix` takes the piece's own frame (a 4 m cell, see the scripts) to the frame being built. */
export interface Placement {
  piece: string;
  matrix: THREE.Matrix4;
  /** Quarter turns of the paving's texture in this cell (its edge is a joint, so any turn fits its neighbours). */
  uvTurn?: number;
}
/** A lighter strip on the paving where people walk, from a to b in the frame being built (y is ignored). */
export interface WalkLine { a: THREE.Vector3; b: THREE.Vector3 }

const QUARTER = Math.PI / 2;
/** Materials that give light: they neither cast nor take shadows. */
const LIGHTS = new Set(['M_console_glass', 'M_lamp_bulb', 'M_path_glass', 'M_gate_core']);

/** A piece modelled on the north edge (or north-east corner) turned to the side `turns` quarter turns clockwise from north. */
export function place(piece: string, x: number, y: number, z: number, turns = 0, sx = 1, sz = 1): Placement {
  const m = new THREE.Matrix4().makeTranslation(x, y, z);
  if (sx !== 1 || sz !== 1) m.multiply(new THREE.Matrix4().makeScale(sx, 1, sz));
  if (turns) m.multiply(new THREE.Matrix4().makeRotationY(-turns * QUARTER));
  return { piece, matrix: m };
}

/** Smooth 2D value noise in 0..1, the same for the same place every time. */
export function noise(x: number, z: number): number {
  const h = (i: number, j: number) => {
    const s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453;
    return s - Math.floor(s);
  };
  const xi = Math.floor(x);
  const zi = Math.floor(z);
  const fx = x - xi;
  const fz = z - zi;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  return (h(xi, zi) * (1 - ux) + h(xi + 1, zi) * ux) * (1 - uz) + (h(xi, zi + 1) * (1 - ux) + h(xi + 1, zi + 1) * ux) * uz;
}

/**
 * The plain edge of a slab where another can stand against it, as a dressed face: the kit's `edge_flush` faces into the slab
 * and is baked dark, so where the neighbour has turned away (or stands at another height) the slab showed a dark slot down
 * its side. This one faces out, like the cornice's own faces, with a lit arris, a shadowed joint under it and a face that
 * darkens towards its foot; where the neighbour does stand against it, the two faces meet back to back and neither shows.
 * The attributes keep the kit's array types, so the face merges with the rest of M_stone.
 */
export const FLUSH_ROWS: readonly { y: number; shade: number }[] = [
  { y: 0, shade: 0.66 },
  { y: -0.035, shade: 0.62 },
  { y: -0.05, shade: 0.36 },
  { y: -0.075, shade: 0.5 },
  { y: -0.6, shade: 0.4 },
];
export function flushFace(like: THREE.BufferGeometry): THREE.BufferGeometry {
  const rows = FLUSH_ROWS;
  const n = rows.length * 2;
  const g = new THREE.BufferGeometry();
  const values: Record<string, (x: number, r: (typeof rows)[number]) => number[]> = {
    position: (x, r) => [x, r.y, -2],
    normal: () => [0, 0, -1],
    uv: (x, r) => [-x / 3, 1 - r.y / 3],
    // (the occlusion map: the strip the cornice's lower face uses, which is lit)
    uv1: (x) => [0.95, 0.237 + ((x + 2) / 4) * (0.996 - 0.237)],
    color: (_x, r) => [r.shade, r.shade, r.shade * 0.985, 1],
  };
  for (const [name, attr] of Object.entries(like.attributes) as [string, THREE.BufferAttribute][]) {
    const make = values[name];
    if (!make) continue;
    const Arr = attr.array.constructor as new (n: number) => THREE.TypedArray;
    const out = new THREE.BufferAttribute(new Arr(n * attr.itemSize), attr.itemSize, attr.normalized);
    rows.forEach((r, i) =>
      [-2, 2].forEach((x, k) => {
        const v = make(x, r);
        for (let c = 0; c < attr.itemSize; c++) out.setComponent(i * 2 + k, c, v[c] ?? 1);
      }),
    );
    g.setAttribute(name, out);
  }
  const index: number[] = [];
  for (let i = 0; i + 1 < rows.length; i++) {
    const a = i * 2; // (x -2, upper row), a + 1 (x 2, upper), a + 2 (x -2, lower), a + 3 (x 2, lower); seen from -z, x runs right to left
    index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  g.setIndex(index);
  if (like.index) {
    const IdxArr = like.index.array.constructor as new (n: number) => THREE.TypedArray;
    const arr = new IdxArr(index.length);
    index.forEach((v, i) => (arr[i] = v));
    g.setIndex(new THREE.BufferAttribute(arr, 1));
  }
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

export class Kit {
  private readonly pieces = new Map<string, THREE.Object3D>();
  /** One material per name, per occlusion map and per use of vertex colours, shared by every file. */
  private readonly canonical = new Map<string, THREE.MeshStandardMaterial>();

  static async load(renderer: THREE.WebGLRenderer, base = './assets/kit/'): Promise<Kit> {
    const kit = new Kit();
    const loader = new GLTFLoader();
    const files = await Promise.all(KIT_FILES.map((f) => loader.loadAsync(`${base}${f}.glb`)));
    const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    // the library: the materials that carry the tiling maps
    const library = new Map<string, THREE.MeshStandardMaterial>();
    files[0].scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mat = mesh.material as THREE.MeshStandardMaterial;
      for (const t of [mat.map, mat.normalMap, mat.roughnessMap]) if (t) t.anisotropy = anisotropy;
      library.set(mat.name, mat);
    });
    files.forEach((gltf, k) => {
      if (k === 0) return;
      gltf.scene.updateMatrixWorld(true);
      gltf.scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh) {
          // GLTFLoader clones a material per mesh when the mesh has vertex colours, and the same named material comes
          // from several files: keep one for each combination that needs its own shader inputs
          const mat = mesh.material as THREE.MeshStandardMaterial;
          const ao = mat.aoMap ? `${KIT_FILES[k]}` : '';
          const key = `${mat.name}:${ao}:${mesh.geometry.hasAttribute('color') ? 'c' : ''}`;
          const first = kit.canonical.get(key);
          if (first) mesh.material = first;
          else {
            const lib = library.get(mat.name);
            if (lib) {
              mat.map = lib.map;
              mat.normalMap = lib.normalMap;
              mat.normalScale.copy(lib.normalScale);
              mat.roughnessMap = lib.roughnessMap;
              mat.metalnessMap = lib.metalnessMap;
              mat.color.copy(lib.color);
              mat.roughness = lib.roughness;
              mat.metalness = lib.metalness;
            }
            if (mat.name === 'M_grime') {
              mat.depthWrite = false;
              mat.polygonOffset = true;
              // lies 12 mm above the paving; the offset keeps it in front where the depth buffer cannot tell them apart
              mat.polygonOffsetFactor = -4;
              mat.polygonOffsetUnits = -40;
            }
            if (mat.name === 'M_path_glass' || mat.name === 'M_bronze_trim') {
              // the path lines and their bronze rims stand 1 to 3 cm proud of the paving they lie on: the same help where
              // the depth buffer is coarse
              mat.polygonOffset = true;
              mat.polygonOffsetFactor = -2;
              mat.polygonOffsetUnits = -20;
            }
            kit.canonical.set(key, mat);
          }
        }
        if (o.name && o !== gltf.scene) kit.pieces.set(o.name, o);
      });
    });
    const flush = kit.pieces.get('edge_flush') as THREE.Mesh | undefined;
    if (flush?.isMesh) flush.geometry = flushFace(flush.geometry);
    return kit;
  }

  has(piece: string): boolean {
    return this.pieces.has(piece);
  }

  /** Every mesh of a piece (a named node and what hangs under it), with its matrix in the piece's frame. */
  parts(piece: string): KitPart[] {
    const node = this.pieces.get(piece);
    if (!node) throw new Error(`kit piece "${piece}" is missing`);
    const inv = new THREE.Matrix4().copy(node.matrixWorld).invert();
    const out: KitPart[] = [];
    node.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      out.push({
        geometry: mesh.geometry,
        material: mesh.material as THREE.MeshStandardMaterial,
        matrix: new THREE.Matrix4().multiplyMatrices(inv, mesh.matrixWorld),
      });
    });
    return out;
  }

  /**
   * One mesh per material holding all the placed pieces. `tintOrigin` (the frame's place in the world) switches on the
   * paving's colour variation: broad lighter and darker patches by world position, so cells do not repeat exactly,
   * and a lighter line along `walk`. `own` gives the named materials a private copy (a console's glass is lit on its own).
   */
  build(placements: Placement[], opts: { tintOrigin?: THREE.Vector3; own?: string[]; walk?: WalkLine[] } = {}): THREE.Group {
    const group = new THREE.Group();
    const byMaterial = new Map<THREE.MeshStandardMaterial, THREE.BufferGeometry[]>();
    for (const p of placements)
      for (const part of this.parts(p.piece)) {
        const g = part.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(p.matrix, part.matrix));
        if (p.uvTurn && part.material.name === 'M_paving') turnUv(g, p.uvTurn);
        const list = byMaterial.get(part.material);
        if (list) list.push(g);
        else byMaterial.set(part.material, [g]);
      }
    for (const [material, list] of byMaterial) {
      const merged = list.length === 1 ? list[0] : mergeGeometries(list);
      if (list.length > 1) for (const g of list) g.dispose();
      if (material.name === 'M_paving' && opts.tintOrigin) tintPaving(merged, opts.tintOrigin, opts.walk ?? []);
      const mat = opts.own?.includes(material.name) ? material.clone() : material;
      const mesh = new THREE.Mesh(merged, mat);
      mesh.name = `kit:${material.name}`;
      const light = LIGHTS.has(material.name);
      mesh.castShadow = !light;
      mesh.receiveShadow = !light;
      group.add(mesh);
    }
    return group;
  }

  /** The same piece many times, as one InstancedMesh per part. Tints vary a little per instance when `vary` is set. */
  instances(piece: string, matrices: THREE.Matrix4[], vary = 0): THREE.InstancedMesh[] {
    if (!matrices.length) return [];
    const m = new THREE.Matrix4();
    const c = new THREE.Color();
    return this.parts(piece).map((part) => {
      const inst = new THREE.InstancedMesh(part.geometry, part.material, matrices.length);
      matrices.forEach((mat, i) => {
        inst.setMatrixAt(i, m.multiplyMatrices(mat, part.matrix));
        if (vary) {
          const e = mat.elements;
          const n = noise(e[12] * 0.37 + e[14] * 0.11, e[14] * 0.29 - e[12] * 0.07);
          inst.setColorAt(i, c.setScalar(1 - vary * n));
        }
      });
      inst.instanceMatrix.needsUpdate = true;
      const flat = part.material.transparent; // the dirt strips lie on the paving: no shadow of their own
      inst.castShadow = !flat;
      inst.receiveShadow = true;
      inst.computeBoundingSphere();
      return inst;
    });
  }

  /** Matrices of the child nodes of a piece whose names start with `prefix` (the twelve balusters of a balustrade). */
  slots(piece: string, prefix: string): THREE.Matrix4[] {
    const node = this.pieces.get(piece);
    if (!node) throw new Error(`kit piece "${piece}" is missing`);
    const inv = new THREE.Matrix4().copy(node.matrixWorld).invert();
    return node.children
      .filter((c) => c.name.startsWith(prefix))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((c) => new THREE.Matrix4().multiplyMatrices(inv, c.matrixWorld));
  }

  /** Every gilt material (one per file that has gilt): `giltTakesSky` in look.ts gives them the sky's reflection. */
  giltMaterials(): THREE.MeshStandardMaterial[] {
    return [...this.canonical].filter(([key]) => key.startsWith('M_gilt:')).map(([, mat]) => mat);
  }

  /** Every material of a name (one per file that bakes its own occlusion into it). */
  materialsNamed(name: string): THREE.MeshStandardMaterial[] {
    return [...this.canonical].filter(([key]) => key.startsWith(`${name}:`)).map(([, mat]) => mat);
  }

  /** Where a piece's node stands in its file (the portal's disc is modelled about its own centre). */
  origin(piece: string): THREE.Vector3 {
    const node = this.pieces.get(piece);
    if (!node) throw new Error(`kit piece "${piece}" is missing`);
    return new THREE.Vector3().setFromMatrixPosition(node.matrixWorld);
  }

  /** A kit material by name (the first one of that name, whichever file it came from). */
  material(name: string): THREE.MeshStandardMaterial | undefined {
    for (const [key, mat] of this.canonical) if (key.startsWith(`${name}:`)) return mat;
    return undefined;
  }
}

/** Turn UV0 by quarter turns about the middle of the 0..1 square. */
function turnUv(g: THREE.BufferGeometry, turns: number) {
  const uv = g.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) {
    let u = uv.getX(i) - 0.5;
    let v = uv.getY(i) - 0.5;
    for (let k = 0; k < ((turns % 4) + 4) % 4; k++) [u, v] = [-v, u];
    uv.setXY(i, u + 0.5, v + 0.5);
  }
}

/**
 * Vertex colours for the paving: patches a few metres across, up to 13 % darker, a touch warmer where they are light,
 * and a walking line about 1.6 m wide that feet have worn 8 % lighter (the brief: a little lighter where people walk).
 */
function tintPaving(g: THREE.BufferGeometry, origin: THREE.Vector3, walk: WalkLine[]) {
  const pos = g.getAttribute('position');
  const col = new Float32Array(pos.count * 3);
  const p = new THREE.Vector2();
  const a = new THREE.Vector2();
  const ab = new THREE.Vector2();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) + origin.x;
    const z = pos.getZ(i) + origin.z;
    const broad = noise(x / 5.3 + 11.2, z / 5.3 - 4.7);
    const fine = noise(x / 1.7 - 3.1, z / 1.7 + 8.9);
    let near = Infinity;
    p.set(pos.getX(i), pos.getZ(i));
    for (const w of walk) {
      a.set(w.a.x, w.a.z);
      ab.set(w.b.x - w.a.x, w.b.z - w.a.z);
      const t = THREE.MathUtils.clamp(p.clone().sub(a).dot(ab) / Math.max(ab.lengthSq(), 1e-6), 0, 1);
      near = Math.min(near, p.distanceTo(a.addScaledVector(ab, t)));
    }
    const worn = 1 - THREE.MathUtils.smoothstep(near, 0.3, 1.1 + 0.4 * fine);
    const v = (1 - 0.09 * broad - 0.04 * fine) * (1 + 0.08 * worn);
    col[i * 3] = v;
    col[i * 3 + 1] = v * (0.985 + 0.015 * (1 - broad));
    col[i * 3 + 2] = v * (0.965 + 0.035 * (1 - broad));
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
}
