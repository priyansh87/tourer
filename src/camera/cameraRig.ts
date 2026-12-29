import * as THREE from 'three';
import type { CameraMode, VehicleTelemetry } from '../types';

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
  private readonly upVec = new THREE.Vector3(0, 1, 0);

  constructor(camera: THREE.PerspectiveCamera) {
    this.camera = camera;
  }

  addShake(amount: number): void {
    this.shake = Math.min(1, this.shake + amount);
  }

  cycleDrivingMode(): CameraMode {
    if (this.mode === 'chase') this.mode = 'hood';
    else if (this.mode === 'hood') this.mode = 'cockpit';
    else this.mode = 'chase';
    return this.mode;
  }

  setMode(mode: CameraMode): void {
    this.mode = mode;
    if (mode === 'chase') this.initialized = false;
  }

  setOrbitView(view: OrbitView): void {
    this.orbitView = view;
  }

  update(
    dt: number,
    carPos: THREE.Vector3,
    tel: VehicleTelemetry,
    time: number
  ): void {
    const sinY = Math.sin(tel.yaw);
    const cosY = Math.cos(tel.yaw);
    this.fwd.set(sinY, 0, cosY);
    this.left.set(cosY, 0, -sinY);

    if (this.shake > 0) {
      this.shake = Math.max(0, this.shake - dt * 3.5);
    }

    if (this.mode === 'orbit') {
      if (this.orbitView === 'auto') {
        this.orbitAngle += dt * 0.22;
        const dist = 5.6;
        const height = 1.55 + Math.sin(time * 0.4) * 0.16;
        this.desiredPos.set(
          carPos.x + Math.sin(tel.yaw + this.orbitAngle) * dist,
          carPos.y + height,
          carPos.z + Math.cos(tel.yaw + this.orbitAngle) * dist
        );
        this.desiredLook.set(carPos.x, carPos.y + 0.68, carPos.z);
        this.camera.fov += (48 - this.camera.fov) * Math.min(1, dt * 5);
      } else if (this.orbitView === 'side') {
        this.desiredPos
          .copy(carPos)
          .addScaledVector(this.left, 6.2)
          .addScaledVector(this.upVec, 0.98);
        this.desiredLook.set(carPos.x, carPos.y + 0.68, carPos.z);
        this.camera.fov += (44 - this.camera.fov) * Math.min(1, dt * 6);
      } else if (this.orbitView === 'rear') {
        this.desiredPos
          .copy(carPos)
          .addScaledVector(this.fwd, -4.75)
          .addScaledVector(this.upVec, 0.94);
        this.desiredLook.set(carPos.x, carPos.y + 0.62, carPos.z);
        this.camera.fov += (44 - this.camera.fov) * Math.min(1, dt * 6);
      } else if (this.orbitView === 'rear34') {
        this.desiredPos
          .copy(carPos)
          .addScaledVector(this.fwd, -4.15)
          .addScaledVector(this.left, 2.55)
          .addScaledVector(this.upVec, 1.18);
        this.desiredLook.set(carPos.x, carPos.y + 0.64, carPos.z - 0.65);
        this.camera.fov += (46 - this.camera.fov) * Math.min(1, dt * 6);
      } else if (this.orbitView === 'front') {
        this.desiredPos
          .copy(carPos)
          .addScaledVector(this.fwd, 5.05)
          .addScaledVector(this.upVec, 0.94);
        this.desiredLook.set(carPos.x, carPos.y + 0.60, carPos.z);
        this.camera.fov += (46 - this.camera.fov) * Math.min(1, dt * 6);
      } else {
        // Top-down plan view showcasing rounded nose/tail and cabin tumblehome
        this.desiredPos
          .copy(carPos)
          .addScaledVector(this.upVec, 6.8)
          .addScaledVector(this.left, 0.08);
        this.desiredLook.set(carPos.x, carPos.y + 0.4, carPos.z);
        this.camera.fov += (46 - this.camera.fov) * Math.min(1, dt * 6);
      }
      this.camera.position.lerp(this.desiredPos, Math.min(1, dt * 6));
      this.camera.lookAt(this.desiredLook);
      this.camera.updateProjectionMatrix();
      return;
    }

    if (this.mode === 'cockpit') {
      // Right-Hand-Drive Mk4 Supra driver seat (x = -0.34 right, z = -0.14)
      const swayX = Math.max(-0.06, Math.min(0.06, tel.roll * 0.8));
      const bump = this.shake * 0.04 * (Math.random() - 0.5);
      this.desiredPos
        .copy(carPos)
        .addScaledVector(this.left, -0.34 + swayX)
        .addScaledVector(this.fwd, -0.12)
        .addScaledVector(this.upVec, 1.13 + tel.heave + bump);

      const lookAhead = 28;
      this.desiredLook
        .copy(this.desiredPos)
        .addScaledVector(this.fwd, lookAhead)
        .addScaledVector(this.left, tel.slipAngle * 6.5)
        .addScaledVector(this.upVec, -Math.sin(tel.pitch) * lookAhead - 1.1);

      this.camera.position.copy(this.desiredPos);
      this.camera.lookAt(this.desiredLook);
      const targetFov = 68 + Math.min(10, tel.speedKmh * 0.055);
      this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 8);
      this.camera.updateProjectionMatrix();
      return;
    }

    if (this.mode === 'hood') {
      // Low glossy black hood perspective flying over wet Himalayan tarmac
      this.desiredPos
        .copy(carPos)
        .addScaledVector(this.fwd, 0.52)
        .addScaledVector(this.upVec, 1.12 + tel.heave);
      const lookAhead = 26;
      this.desiredLook
        .copy(carPos)
        .addScaledVector(this.fwd, lookAhead)
        .addScaledVector(this.upVec, 0.65 - Math.sin(tel.pitch) * lookAhead);

      this.camera.position.copy(this.desiredPos);
      this.camera.lookAt(this.desiredLook);
      const targetFov = 68 + Math.min(14, tel.speedKmh * 0.075);
      this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 8);
      this.camera.updateProjectionMatrix();
      return;
    }

    // Dynamic Chase Camera (spring-damped with drift lag & speed FOV!)
    const speedFactor = Math.min(1, tel.speedMs / 55);
    const camDist = 6.2 + speedFactor * 1.15;
    const camHeight = 2.45 + speedFactor * 0.25;
    // Camera swings slightly outward behind the car during a drift for dramatic angle
    const driftShift = Math.max(-1.4, Math.min(1.4, -tel.slipAngle * 1.8));

    this.desiredPos
      .copy(carPos)
      .addScaledVector(this.fwd, -camDist)
      .addScaledVector(this.left, driftShift)
      .addScaledVector(this.upVec, camHeight - Math.sin(tel.pitch) * 1.4);

    this.desiredLook
      .copy(carPos)
      .addScaledVector(this.fwd, 8.5)
      .addScaledVector(this.upVec, 0.95 - Math.sin(tel.pitch) * 4.5);

    if (!this.initialized) {
      this.smoothPos.copy(this.desiredPos);
      this.smoothLook.copy(this.desiredLook);
      this.initialized = true;
    } else {
      const followRate = Math.min(1, dt * 11.5);
      this.smoothPos.lerp(this.desiredPos, followRate);
      this.smoothLook.lerp(this.desiredLook, Math.min(1, dt * 14));
    }

    // Micro road/impact shake
    const jitter = this.shake * 0.16 + (tel.surface === 'gravel_shoulder' ? 0.025 * speedFactor : 0);
    this.camera.position.set(
      this.smoothPos.x + (Math.random() - 0.5) * jitter,
      this.smoothPos.y + (Math.random() - 0.5) * jitter * 0.7,
      this.smoothPos.z + (Math.random() - 0.5) * jitter
    );
    this.camera.lookAt(this.smoothLook);

    const targetFov = 62 + speedFactor * 15 + (tel.boostPsi / tel.maxBoostPsi) * 3;
    this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 6);
    this.camera.updateProjectionMatrix();
  }
}
