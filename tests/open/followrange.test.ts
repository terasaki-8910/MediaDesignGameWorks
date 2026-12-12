// The follow camera's optional range (src/game/camera.ts: FollowRange), which the open runtime uses to look up without the camera
// sinking below the floor the player stands on. Without it the camera is the one of areas 1 and 2, exactly (tests/camera.test.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { CameraRig, type CameraSettings, type FollowRange } from '../../src/game/camera.ts';
import type { Input } from '../../src/game/input.ts';

const SETTINGS: CameraSettings = { sensitivity: 1, invertY: false, reduceMotion: false, distance: 9 };
const RANGE: FollowRange = { pitchMin: -0.9, pitchMax: 1.25, lookUp: { raise: 1.2, shorten: 0.55 } };
const PLAYER = new THREE.Vector3(0, 10, 0);

/** A rig at `pitch` (looking nowhere with the mouse), yaw 0, on an empty world, after its first (cutting) update. */
const rigAt = (pitch: number, range?: FollowRange, floor?: THREE.Object3D) => {
  const camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.1, 2000);
  const rig = new CameraRig(camera, () => (floor ? [floor] : []), range);
  rig.yaw = 0;
  rig.pitch = pitch;
  rig.update(1 / 60, { mouseDX: 0, mouseDY: 0 } as Input, PLAYER, SETTINGS, false);
  return { camera, rig };
};

test('without a range the camera is as it was: a head 1.6 m up, 9 m away, at the pitch it is given', () => {
  for (const pitch of [-0.25, 0, 0.32, 1.25]) {
    const { camera } = rigAt(pitch);
    const want = new THREE.Vector3(0, 11.6, 0).add(new THREE.Vector3(0, Math.sin(pitch), Math.cos(pitch)).multiplyScalar(9));
    assert.ok(camera.position.distanceTo(want) < 1e-9, `pitch ${pitch}`);
  }
});

test('the mouse tips the camera between the range\'s pitches (-0.25 and 1.25 without one)', () => {
  const tip = (dy: number, range?: FollowRange) => {
    const camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.1, 2000);
    const rig = new CameraRig(camera, () => [], range);
    rig.pitch = 0;
    rig.update(1 / 60, { mouseDX: 0, mouseDY: dy } as Input, PLAYER, SETTINGS, true);
    return rig.pitch;
  };
  assert.equal(tip(-10000), -0.25, 'the old limit looking up');
  assert.equal(tip(10000), 1.25);
  assert.equal(tip(-10000, RANGE), -0.9, 'looking up as far as the range allows');
  assert.equal(tip(10000, RANGE), 1.25);
});

test('looking up, the look target rises and the camera comes in, in proportion to the pitch; level and above, nothing changes', () => {
  const plain = rigAt(0.32, RANGE).camera.position;
  assert.ok(plain.distanceTo(rigAt(0.32).camera.position) < 1e-12, 'a pitch above 0 is the plain camera');
  assert.ok(rigAt(0, RANGE).camera.position.distanceTo(rigAt(0).camera.position) < 1e-12, 'and so is 0');
  for (const [pitch, t] of [[-0.9, 1], [-0.45, 0.5], [-0.225, 0.25]] as const) {
    const { camera } = rigAt(pitch, RANGE);
    const target = new THREE.Vector3(0, 11.6 + 1.2 * t, 0);
    const dist = 9 * (1 - 0.45 * t);
    const want = target.clone().add(new THREE.Vector3(0, Math.sin(pitch), Math.cos(pitch)).multiplyScalar(dist));
    assert.ok(camera.position.distanceTo(want) < 1e-9, `pitch ${pitch}: ${camera.position.toArray()} vs ${want.toArray()}`);
  }
});

test('at the lowest pitch the camera ends well above where the plain one would have been, and looks up at the player', () => {
  const plain = rigAt(-0.9).camera.position.y; // 11.6 - 9 sin(0.9) = 4.6 m under a head 1.6 m over the floor: below a floor at y = 10 by 5.4 m
  const raised = rigAt(-0.9, RANGE);
  assert.ok(raised.camera.position.y > plain + 3, `${raised.camera.position.y.toFixed(2)} against ${plain.toFixed(2)}`);
  const look = new THREE.Vector3();
  raised.camera.getWorldDirection(look);
  assert.ok(Math.abs(look.y - Math.sin(0.9)) < 1e-9, 'it looks up by the pitch');
});

test('a floor under the player holds the camera above it (the ray from the head is cut short of the floor)', () => {
  const floor = new THREE.Mesh(new THREE.BoxGeometry(100, 1, 100), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  floor.position.set(0, 9.5, 0); // its top is the floor the player stands on (y = 10)
  floor.updateMatrixWorld(true);
  const { camera } = rigAt(-0.66, RANGE, floor);
  assert.ok(camera.position.y > 10.1, `above the floor (${camera.position.y.toFixed(2)})`);
  const horizontal = Math.hypot(camera.position.x, camera.position.z);
  assert.ok(horizontal > 1.5, `and not in the player (${horizontal.toFixed(2)} m behind)`);
});
