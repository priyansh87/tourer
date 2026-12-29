import type { InputState } from '../types';
import { DRIVING_TUNING } from '../vehicle/drivingTuning';

const EMPTY_PADS: ReadonlyArray<Gamepad | null> = [];

export class InputManager {
  private readonly keys = new Set<string>();
  private readonly pressed = new Set<string>();
  private prevPadCamera = false;
  private prevPadReset = false;
  private readonly state: InputState = {
    throttle: 0,
    brake: 0,
    steer: 0,
    handbrake: 0,
    horn: false,
    cameraPressed: false,
    resetPressed: false,
    headlightsPressed: false,
    mutePressed: false,
    pausePressed: false,
    debugPressed: false,
    tcTogglePressed: false,
    usingGamepad: false,
  };

  constructor() {
    window.addEventListener('keydown', (e) => {
      const code = e.code;
      if (
        code === 'ArrowUp' ||
        code === 'ArrowDown' ||
        code === 'ArrowLeft' ||
        code === 'ArrowRight' ||
        code === 'Space'
      ) {
        e.preventDefault();
      }
      if (!this.keys.has(code)) {
        this.pressed.add(code);
      }
      this.keys.add(code);
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    window.addEventListener('blur', () => {
      this.keys.clear();
    });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.keys.clear();
      }
    });
  }

  sample(_dt: number): InputState {
    let throttle = this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0;
    let brake = this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0;
    let handbrake = this.keys.has('Space') ? 1 : 0;
    const horn = this.keys.has('KeyH');

    // +1 = LEFT, -1 = RIGHT (raw keyboard, smoothed once inside VehiclePhysics)
    const leftKey = this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0;
    const rightKey = this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0;
    let steer = leftKey - rightKey;
    let usingGamepad = false;

    let cameraPressed = this.consume('KeyC');
    let resetPressed = this.consume('KeyR');
    const headlightsPressed = this.consume('KeyL');
    const mutePressed = this.consume('KeyM');
    const pausePressed = this.consume('Escape');
    const debugPressed = this.consume('KeyP');
    const tcTogglePressed = this.consume('KeyT');

    // Optional Gamepad API analog support (no closure/array allocation)
    const pads = navigator.getGamepads ? navigator.getGamepads() : EMPTY_PADS;
    let pad: Gamepad | null = null;
    for (let i = 0; i < pads.length; i++) {
      if (pads[i] !== null) {
        pad = pads[i];
        break;
      }
    }
    if (pad) {
      const stickX = pad.axes[0] ?? 0;
      const dz = DRIVING_TUNING.steering.gamepadDeadzone;
      if (Math.abs(stickX) > dz) {
        const lin = Math.max(0, Math.min(1, (Math.abs(stickX) - dz) / (1 - dz)));
        steer = -Math.sign(stickX) * Math.pow(lin, DRIVING_TUNING.steering.gamepadExpo);
        usingGamepad = true;
      }
      const rt = pad.buttons[7]?.value ?? 0;
      const lt = pad.buttons[6]?.value ?? 0;
      if (rt > 0.05) {
        throttle = rt;
        usingGamepad = true;
      }
      if (lt > 0.05) {
        brake = lt;
        usingGamepad = true;
      }
      if (pad.buttons[1]?.pressed || pad.buttons[2]?.pressed) {
        handbrake = 1;
        usingGamepad = true;
      }
      const camDown = Boolean(pad.buttons[3]?.pressed);
      if (camDown && !this.prevPadCamera) cameraPressed = true;
      this.prevPadCamera = camDown;

      const resetDown = Boolean(pad.buttons[8]?.pressed);
      if (resetDown && !this.prevPadReset) resetPressed = true;
      this.prevPadReset = resetDown;
    } else {
      this.prevPadCamera = false;
      this.prevPadReset = false;
    }

    const out = this.state;
    out.throttle = throttle;
    out.brake = brake;
    out.steer = steer;
    out.handbrake = handbrake;
    out.horn = horn;
    out.cameraPressed = cameraPressed;
    out.resetPressed = resetPressed;
    out.headlightsPressed = headlightsPressed;
    out.mutePressed = mutePressed;
    out.pausePressed = pausePressed;
    out.debugPressed = debugPressed;
    out.tcTogglePressed = tcTogglePressed;
    out.usingGamepad = usingGamepad;
    return out;
  }

  private consume(code: string): boolean {
    if (this.pressed.has(code)) {
      this.pressed.delete(code);
      return true;
    }
    return false;
  }
}
