import type { InputState } from '../types';

export class InputManager {
  private readonly keys = new Set<string>();
  private readonly pressed = new Set<string>();
  private smoothSteer = 0;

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
  }

  sample(dt: number): InputState {
    let throttle = this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0;
    let brake = this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0;
    let handbrake = this.keys.has('Space') ? 1 : 0;
    const horn = this.keys.has('KeyH');

    // +1 = LEFT, -1 = RIGHT
    const leftKey = this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0;
    const rightKey = this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0;
    const rawKeySteer = leftKey - rightKey;

    const rate = rawKeySteer !== 0 ? 7.5 : 10.5;
    this.smoothSteer += (rawKeySteer - this.smoothSteer) * Math.min(1, dt * rate);
    if (Math.abs(this.smoothSteer) < 0.004 && rawKeySteer === 0) this.smoothSteer = 0;

    let steer = this.smoothSteer;
    let usingGamepad = false;

    let cameraPressed = this.consume('KeyC');
    let resetPressed = this.consume('KeyR');
    const headlightsPressed = this.consume('KeyL');
    const mutePressed = this.consume('KeyM');
    const pausePressed = this.consume('Escape') || this.consume('KeyP');

    // Optional Gamepad API analog support
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const pad = pads.find((p) => p !== null);
    if (pad) {
      const stickX = pad.axes[0] ?? 0;
      if (Math.abs(stickX) > 0.09) {
        steer = -Math.max(-1, Math.min(1, (stickX - Math.sign(stickX) * 0.09) / 0.91));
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
      if (pad.buttons[3]?.pressed) cameraPressed = true;
      if (pad.buttons[8]?.pressed) resetPressed = true;
    }

    return {
      throttle,
      brake,
      steer,
      handbrake,
      horn,
      cameraPressed,
      resetPressed,
      headlightsPressed,
      mutePressed,
      pausePressed,
      usingGamepad,
    };
  }

  private consume(code: string): boolean {
    if (this.pressed.has(code)) {
      this.pressed.delete(code);
      return true;
    }
    return false;
  }
}
