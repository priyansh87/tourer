import * as THREE from 'three';
import type { CameraMode, VehicleTelemetry } from '../types';
import { damp, dampFactor } from '../utils/math';
import { CAR_CATALOG, type CarSpec } from '../vehicle/carCatalog';

export type OrbitView = 'auto' | 'side' | 'rear' | 'rear34' | 'front' | 'top';

export class CameraRig {
  mode: CameraMode = 'orbit';
  orbitView: OrbitView = 'auto';
  private readonly camera: THREE.PerspectiveCamera;
  private readonly smoothPos = new THREE.Vector3();
  private readonly smoothLook = new THREE.Vector3();
  private initialized = false;
  private orbitAngle = 0.55;
  private shake = 0;

  // Reusable temporaries
  private readonly desiredPos = new THREE.Vector3();
  private readonly desiredLook = new THREE.Vector3();
  private readonly fwd = new THREE.Vector3();
  private readonly left = new THREE.Vector3();
  private readonly carUp = new THREE.Vector3(0, 1, 0);
  private readonly fwdFlat = new THREE.Vector3();
  private readonly leftFlat = new THREE.Vector3();
  private readonly worldUp = new THREE.Vector3(0, 1, 0);
  private readonly localPos = new THREE.Vector3();
  private readonly localLook = new THREE.Vector3();

  constructor(camera: THREE.PerspectiveCamera) {
    this.camera = camera;
  }

  addShake(amount: number): void {
    this.shake = Math.min(1, this.shake + amount);
  }

  snap(): void {
    this.initialized = false;
  }

  cycleDrivingMode(): CameraMode {
    if (this.mode === 'chase') this.mode = 'close';
    else if (this.mode === 'close') this.mode = 'driver';
    else if (this.mode === 'driver') this.mode = 'dashcam';
    else if (this.mode === 'dashcam') this.mode = 'hood';
    else this.mode = 'chase';
    this.initialized = false;
    return this.mode;
  }

  setMode(mode: CameraMode): void {
    this.mode = mode;
    this.initialized = false;
  }

  setOrbitView(view: OrbitView): void {
    this.orbitView = view;
  }

  /**
   * Skippable 4 s intro camera orbit sweeping from front-3/4 under the gas station canopy
   * smoothly around the car into the exact rear chase camera position (zero hand-off jump).
   */
  updateIntro(
    progress01: number,
    _dt: number,
    carPos: THREE.Vector3,
    carQuat: THREE.Quaternion,
    _time: number
  ): void {
    const p = Math.max(0, Math.min(1, progress01));
    const t = p * p * (3 - 2 * p); // smooth ease-in-out

    this.fwd.set(0, 0, 1).applyQuaternion(carQuat);
    const carYaw = Math.atan2(this.fwd.x, this.fwd.z);
    this.fwdFlat.set(Math.sin(carYaw), 0, Math.cos(carYaw));

    // Sweep angle: +0.85 rad (front-left 3/4 showing canopy, rain & Manali sign) -> +PI (rear chase)
    const angle = 0.85 + (Math.PI - 0.85) * t;
    const dist = 5.4 + (6.2 - 5.4) * t;
    const height = 1.48 + (2.45 - 1.48) * t;

    this.desiredPos.set(
      carPos.x + Math.sin(carYaw + angle) * dist,
      carPos.y + height,
      carPos.z + Math.cos(carYaw + angle) * dist
    );

    const lookOffsetZ = 0.55 + (8.5 - 0.55) * t;
    const lookY = 0.72 + (0.95 - 0.72) * t;
    this.desiredLook
      .copy(carPos)
      .addScaledVector(this.fwdFlat, lookOffsetZ)
      .addScaledVector(this.worldUp, lookY);

    this.camera.position.copy(this.desiredPos);
    this.camera.lookAt(this.desiredLook);
    this.camera.fov = 52 + (62 - 52) * t;
    this.camera.updateProjectionMatrix();

    // Prime chase-cam spring buffer so transitioning to 'chase' at t=1 is seamless
    this.smoothPos.copy(this.desiredPos);
    this.smoothLook.copy(this.desiredLook);
    this.initialized = true;
  }

  update(
    dt: number,
    carPos: THREE.Vector3,
    carQuat: THREE.Quaternion,
    carHeave: number,
    tel: VehicleTelemetry,
    time: number,
    bodyGroup: THREE.Object3D | null = null,
    carSpec: CarSpec = CAR_CATALOG.db12
  ): void {
    this.fwd.set(0, 0, 1).applyQuaternion(carQuat);
    this.left.set(1, 0, 0).applyQuaternion(carQuat);
    this.carUp.set(0, 1, 0).applyQuaternion(carQuat);

    const carYaw = Math.atan2(this.fwd.x, this.fwd.z);
    this.fwdFlat.set(Math.sin(carYaw), 0, Math.cos(carYaw));
    this.leftFlat.set(Math.cos(carYaw), 0, -Math.sin(carYaw));

    if (this.shake > 0.0005) {
      this.shake *= Math.exp(-5.5 * Math.max(0, dt));
    } else {
      this.shake = 0;
    }

    if (this.mode === 'orbit') {
      if (this.orbitView === 'auto') {
        this.orbitAngle += dt * 0.22;
        const dist = 5.6;
        const height = 1.55 + Math.sin(time * 0.4) * 0.16;
        this.desiredPos.set(
          carPos.x + Math.sin(carYaw + this.orbitAngle) * dist,
          carPos.y + height,
          carPos.z + Math.cos(carYaw + this.orbitAngle) * dist
        );
        this.desiredLook.set(carPos.x, carPos.y + 0.68, carPos.z);
        this.camera.fov = damp(this.camera.fov, 48, 5, dt);
      } else if (this.orbitView === 'side') {
        this.desiredPos
          .copy(carPos)
          .addScaledVector(this.leftFlat, 6.2)
          .addScaledVector(this.worldUp, 0.98);
        this.desiredLook.set(carPos.x, carPos.y + 0.68, carPos.z);
        this.camera.fov = damp(this.camera.fov, 44, 6, dt);
      } else if (this.orbitView === 'rear') {
        this.desiredPos
          .copy(carPos)
          .addScaledVector(this.fwdFlat, -4.75)
          .addScaledVector(this.worldUp, 0.94);
        this.desiredLook.set(carPos.x, carPos.y + 0.62, carPos.z);
        this.camera.fov = damp(this.camera.fov, 44, 6, dt);
      } else if (this.orbitView === 'rear34') {
        this.desiredPos
          .copy(carPos)
          .addScaledVector(this.fwdFlat, -4.15)
          .addScaledVector(this.leftFlat, 2.55)
          .addScaledVector(this.worldUp, 1.18);
        this.desiredLook.set(carPos.x, carPos.y + 0.64, carPos.z - 0.65);
        this.camera.fov = damp(this.camera.fov, 46, 6, dt);
      } else if (this.orbitView === 'front') {
        this.desiredPos
          .copy(carPos)
          .addScaledVector(this.fwdFlat, 5.05)
          .addScaledVector(this.worldUp, 0.94);
        this.desiredLook.set(carPos.x, carPos.y + 0.60, carPos.z);
        this.camera.fov = damp(this.camera.fov, 46, 6, dt);
      } else {
        // Top-down plan view showcasing rounded nose/tail and cabin tumblehome
        this.desiredPos
          .copy(carPos)
          .addScaledVector(this.worldUp, 6.8)
          .addScaledVector(this.leftFlat, 0.08);
        this.desiredLook.set(carPos.x, carPos.y + 0.4, carPos.z);
        this.camera.fov = damp(this.camera.fov, 46, 6, dt);
      }
      this.camera.position.lerp(this.desiredPos, dampFactor(6, dt));
      this.camera.lookAt(this.desiredLook);
      this.camera.updateProjectionMatrix();
      return;
    }

    if (this.mode === 'driver') {
      const swayX = Math.max(-0.045, Math.min(0.045, -tel.roll * 0.55));
      const bump = this.shake * 0.025 * Math.sin(time * 42);
      const [dx, dy, dz] = carSpec.driverCam;
      if (bodyGroup) {
        this.localPos.set(dx + swayX, dy + bump, dz);
        this.localLook.set(dx + tel.slipAngle * 3.2, dy - 0.105, 18.0);
        this.desiredPos.copy(this.localPos).applyMatrix4(bodyGroup.matrixWorld);
        this.desiredLook.copy(this.localLook).applyMatrix4(bodyGroup.matrixWorld);
      } else {
        this.desiredPos
          .copy(carPos)
          .addScaledVector(this.left, dx + swayX)
          .addScaledVector(this.fwd, dz)
          .addScaledVector(this.carUp, dy + carHeave + bump);
        this.desiredLook
          .copy(this.desiredPos)
          .addScaledVector(this.fwd, 18.34)
          .addScaledVector(this.left, tel.slipAngle * 3.2)
          .addScaledVector(this.carUp, -0.105);
      }
      this.camera.position.copy(this.desiredPos);
      this.camera.lookAt(this.desiredLook);
      const targetFov = 62 + Math.min(8, tel.speedKmh * 0.032);
      this.camera.fov = damp(this.camera.fov, targetFov, 8, dt);
      this.camera.updateProjectionMatrix();
      return;
    }

    if (this.mode === 'dashcam') {
      const bump = this.shake * 0.02 * Math.sin(time * 42);
      const [cx, cy, cz] = carSpec.dashcam;
      if (bodyGroup) {
        this.localPos.set(cx, cy + bump * 0.5, cz);
        this.localLook.set(cx, cy - 0.19, 24.0);
        this.desiredPos.copy(this.localPos).applyMatrix4(bodyGroup.matrixWorld);
        this.desiredLook.copy(this.localLook).applyMatrix4(bodyGroup.matrixWorld);
      } else {
        this.desiredPos
          .copy(carPos)
          .addScaledVector(this.fwd, cz)
          .addScaledVector(this.carUp, cy + carHeave + bump * 0.5);
        this.desiredLook
          .copy(this.desiredPos)
          .addScaledVector(this.fwd, 23.64)
          .addScaledVector(this.carUp, -0.19);
      }
      this.camera.position.copy(this.desiredPos);
      this.camera.lookAt(this.desiredLook);
      const targetFov = 72 + Math.min(10, tel.speedKmh * 0.04);
      this.camera.fov = damp(this.camera.fov, targetFov, 8, dt);
      this.camera.updateProjectionMatrix();
      return;
    }

    if (this.mode === 'hood') {
      // Low glossy hood perspective flying over wet Himalayan tarmac
      this.desiredPos
        .copy(carPos)
        .addScaledVector(this.fwd, 0.52)
        .addScaledVector(this.carUp, 1.12 + carHeave);
      const lookAhead = 26;
      this.desiredLook
        .copy(carPos)
        .addScaledVector(this.fwd, lookAhead)
        .addScaledVector(this.carUp, 0.65);

      this.camera.position.copy(this.desiredPos);
      this.camera.lookAt(this.desiredLook);
      const targetFov = 68 + Math.min(14, tel.speedKmh * 0.075);
      this.camera.fov = damp(this.camera.fov, targetFov, 8, dt);
      this.camera.updateProjectionMatrix();
      return;
    }

    // Close low chase camera matching reference framing (rear bumper/wing prominent, road & rails framed)
    if (this.mode === 'close') {
      const speedFactor = Math.min(1, tel.speedMs / 55);
      const camDist = 4.35 + speedFactor * 0.55;
      const camHeight = 1.56 + speedFactor * 0.10;
      const driftShift = Math.max(-0.75, Math.min(0.75, -tel.slipAngle * 0.85));

      this.desiredPos
        .copy(carPos)
        .addScaledVector(this.fwdFlat, -camDist)
        .addScaledVector(this.leftFlat, driftShift)
        .addScaledVector(this.worldUp, camHeight - this.fwd.y * 1.35);

      this.desiredLook
        .copy(carPos)
        .addScaledVector(this.fwdFlat, 16.0)
        .addScaledVector(this.worldUp, 1.26 + this.fwd.y * 9.5);

      if (!this.initialized) {
        this.smoothPos.copy(this.desiredPos);
        this.smoothLook.copy(this.desiredLook);
        this.initialized = true;
      } else {
        this.smoothPos.lerp(this.desiredPos, dampFactor(14.5, dt));
        this.smoothLook.lerp(this.desiredLook, dampFactor(18.0, dt));
      }

      const gravelAmp = tel.surface === 'gravel_shoulder' ? 0.015 * speedFactor : 0;
      const shakeAmp = this.shake * 0.11 + gravelAmp;
      if (shakeAmp > 0) {
        this.camera.position.set(
          this.smoothPos.x + Math.sin(time * 31) * shakeAmp,
          this.smoothPos.y + Math.cos(time * 43) * shakeAmp * 0.65,
          this.smoothPos.z + Math.sin(time * 27 + 1.1) * shakeAmp
        );
      } else {
        this.camera.position.copy(this.smoothPos);
      }
      this.camera.lookAt(this.smoothLook);

      const boostFrac =
        tel.maxBoostPsi > 0 && Number.isFinite(tel.boostPsi)
          ? Math.max(0, Math.min(1, tel.boostPsi / tel.maxBoostPsi))
          : 0;
      const targetFov = 54 + speedFactor * 10 + boostFrac * 2.5;
      if (Number.isFinite(targetFov)) {
        const currentFov = Number.isFinite(this.camera.fov) ? this.camera.fov : 54;
        this.camera.fov = damp(currentFov, targetFov, 7, dt);
        this.camera.updateProjectionMatrix();
      }
      return;
    }

    // Dynamic Chase Camera (exponentially damped with drift lag & speed FOV)
    const speedFactor = Math.min(1, tel.speedMs / 55);
    const camDist = 6.2 + speedFactor * 1.15;
    const camHeight = 2.45 + speedFactor * 0.25;
    // Camera swings slightly outward behind the car during a drift for dramatic angle
    const driftShift = Math.max(-1.4, Math.min(1.4, -tel.slipAngle * 1.8));

    this.desiredPos
      .copy(carPos)
      .addScaledVector(this.fwdFlat, -camDist)
      .addScaledVector(this.leftFlat, driftShift)
      .addScaledVector(this.worldUp, camHeight - this.fwd.y * 2.0);

    this.desiredLook
      .copy(carPos)
      .addScaledVector(this.fwdFlat, 8.5)
      .addScaledVector(this.worldUp, 0.95 + this.fwd.y * 6.5);

    if (!this.initialized) {
      this.smoothPos.copy(this.desiredPos);
      this.smoothLook.copy(this.desiredLook);
      this.initialized = true;
    } else {
      this.smoothPos.lerp(this.desiredPos, dampFactor(11.5, dt));
      this.smoothLook.lerp(this.desiredLook, dampFactor(14, dt));
    }

    // Continuous oscillation ONLY on impact shake or gravel shoulder (zero tarmac jitter!)
    const gravelAmp = tel.surface === 'gravel_shoulder' ? 0.018 * speedFactor : 0;
    const shakeAmp = this.shake * 0.14 + gravelAmp;
    if (shakeAmp > 0) {
      this.camera.position.set(
        this.smoothPos.x + Math.sin(time * 31) * shakeAmp,
        this.smoothPos.y + Math.cos(time * 43) * shakeAmp * 0.65,
        this.smoothPos.z + Math.sin(time * 27 + 1.1) * shakeAmp
      );
    } else {
      this.camera.position.copy(this.smoothPos);
    }
    this.camera.lookAt(this.smoothLook);

    const boostFrac =
      tel.maxBoostPsi > 0 && Number.isFinite(tel.boostPsi)
        ? Math.max(0, Math.min(1, tel.boostPsi / tel.maxBoostPsi))
        : 0;
    const targetFov = 62 + speedFactor * 15 + boostFrac * 3;
    if (Number.isFinite(targetFov)) {
      const currentFov = Number.isFinite(this.camera.fov) ? this.camera.fov : 62;
      this.camera.fov = damp(currentFov, targetFov, 6, dt);
      this.camera.updateProjectionMatrix();
    }
  }
}
