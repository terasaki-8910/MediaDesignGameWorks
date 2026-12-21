// Keys and mouse buttons of the open runtime, turned into the core's `PlayerInput` (src/open/physics.ts). The keys come from the
// game's own `Input` (src/game/input.ts: held keys, presses that last one step, mouse deltas and the pointer lock); it has no held
// state for the mouse buttons, so they are tracked here with listeners of their own.
//
//   W A S D, arrows   move, relative to the camera's yaw      Shift   sprint        Space   jump (held: higher)
//   mouse             look round (pointer lock)               left button, held     the thread: swing on the aimed ring
//   right button, F   zip to the aimed ring                   Q / E   turn the handle in reach, one step, on the press
//   R                 back to the last safe floor
import type { Input } from '../game/input.ts';
import { pickAnchor } from './aim.ts';
import type { PlayerInput } from './physics.ts';
import type { OpenWorld } from './world.ts';

export type Button = 'left' | 'right';

/** Where the camera is and which way it looks, for the aim; and its yaw, for the walking direction. */
export interface CameraPose {
  pos: readonly number[];
  forward: readonly number[];
  yaw: number;
}

export class OpenControls {
  private readonly held: Record<Button, boolean> = { left: false, right: false };
  /** The right button went down since the last step (a press, not a hold). */
  private rightHit = false;
  /** The left button went down since the last step: on a tether's pad, a press swings along its thread. */
  private leftHit = false;

  readonly input: Input;

  constructor(input: Input, canvas: HTMLElement) {
    this.input = input;
    canvas.addEventListener('mousedown', (e) => {
      if (e.button === 0) this.setButton('left', true);
      else if (e.button === 2) this.setButton('right', true);
    });
    // (a release outside the canvas, or after the pointer lock ended, still counts)
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.setButton('left', false);
      else if (e.button === 2) this.setButton('right', false);
    });
    window.addEventListener('blur', () => this.releaseButtons());
  }

  /** Hold or let go of a mouse button (the listeners above, and the debug hook). A press of the right button is one zip. */
  setButton(button: Button, down: boolean): void {
    if (down && button === 'right' && !this.held.right) this.rightHit = true;
    if (down && button === 'left' && !this.held.left) this.leftHit = true;
    this.held[button] = down;
  }

  isHeld(button: Button): boolean {
    return this.held[button];
  }

  releaseButtons(): void {
    this.held.left = this.held.right = false;
  }

  /** The ring a thread would take from where the camera looks (the one the crosshair marks), or null. */
  aim(world: OpenWorld, chest: readonly number[], cam: CameraPose): string | null {
    return pickAnchor(world, chest, cam.pos, cam.forward);
  }

  /**
   * The input of one step. `aimed` is `aim()`'s answer for this step; `tether`, the tether whose pad the player stands at and whose
   * thread the camera faces (the left button then swings along it, not on a ring). Reading it does not consume the presses: `endStep` does.
   */
  read(cam: CameraPose, aimed: string | null, tether: string | null = null): PlayerInput {
    const k = this.input;
    const fwd = (k.down('KeyW') || k.down('ArrowUp') ? 1 : 0) - (k.down('KeyS') || k.down('ArrowDown') ? 1 : 0);
    const right = (k.down('KeyD') || k.down('ArrowRight') ? 1 : 0) - (k.down('KeyA') || k.down('ArrowLeft') ? 1 : 0);
    let mx = -Math.sin(cam.yaw) * fwd + Math.cos(cam.yaw) * right;
    let mz = -Math.cos(cam.yaw) * fwd - Math.sin(cam.yaw) * right;
    const len = Math.hypot(mx, mz);
    if (len > 1) {
      mx /= len;
      mz /= len;
    }
    const q = k.hit('KeyQ');
    const e = k.hit('KeyE');
    return {
      move: [mx, mz],
      sprint: k.down('ShiftLeft') || k.down('ShiftRight'),
      jumpHeld: k.down('Space'),
      jumpPressed: k.hit('Space'),
      swingHeld: this.held.left && !tether,
      swingTarget: this.held.left && !tether ? aimed : null,
      tetherPressed: this.leftHit && !!tether,
      tetherFrom: tether,
      zipPressed: this.rightHit || k.hit('KeyF'),
      zipTarget: aimed,
      turn: q === e ? 0 : q ? -1 : 1,
      returnPressed: k.hit('KeyR'),
    };
  }

  /** The step is over: the presses (this class's, and the Input's) are spent. */
  endStep(): void {
    this.rightHit = false;
    this.leftHit = false;
    this.input.endFrame();
  }
}
