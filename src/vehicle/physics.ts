import * as THREE from 'three';
import type { TrackSpline } from '../track/spline';
import type { InputState, SurfaceType, VehicleTelemetry, WeatherPreset } from '../types';
import { damp, dampFactor } from '../utils/math';
import {
  GAS_STATION_COLLIDERS,
  GAS_STATION_FORECOURT_PAD,
  GAS_STATION_SPAWN,
  isInStationForecourt,
} from '../world/gasStationConfig';

const GEAR_RATIOS = [0, 3.82, 2.36, 1.68, 1.31, 1.0, 0.79];
const FINAL_DRIVE = 3.26;
export const VEHICLE_SPECS = {
  wheelRadius: 0.371,
  wheelbase: 2.847,
  frontTrack: 1.696,
  rearTrack: 1.684,
  frontAxleZ: 1.452,
  rearAxleZ: -1.395,
} as const;
const WHEEL_RADIUS = VEHICLE_SPECS.wheelRadius;
const MASS = 1480; // kg
const REDLINE_RPM = 7400;
const IDLE_RPM = 900;
const MAX_BOOST_PSI = 18.0;

function surfaceGrip(surface: SurfaceType, weather: WeatherPreset): number {
  switch (surface) {
    case 'tarmac':
      return 1.02;
    case 'wet_tarmac':
      return weather === 'monsoon' ? 0.74 : 0.80;
    case 'gravel_shoulder':
      return 0.58;
    case 'snow_shoulder':
      return 0.44;
    case 'offroad':
      return 0.36;
  }
}

export interface PhysicsEvents {
  blowOff: number; // intensity 0..1 when triggered
  upshift: boolean;
  wallHit: number; // intensity 0..1
}

export interface InterpolatedPose {
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  suspPitch: number;
  suspRoll: number;
  heave: number;
  wheelSpin: number;
  steerAngle: number;
}

export function createInterpolatedPose(): InterpolatedPose {
  return {
    position: new THREE.Vector3(),
    quaternion: new THREE.Quaternion(),
    suspPitch: 0,
    suspRoll: 0,
    heave: 0,
    wheelSpin: 0,
    steerAngle: 0,
  };
}

export class VehiclePhysics {
  readonly position = new THREE.Vector3();
  readonly quaternion = new THREE.Quaternion();
  readonly velocity = new THREE.Vector3();
  yaw = 0; // radians, + = counter-clockwise from +Z toward +X (LEFT)
  yawRate = 0;
  pitch = 0;
  roll = 0;
  heave = 0;
  wheelSpin = 0;

  // Previous 120 Hz step state for smooth render interpolation
  private readonly prevPosition = new THREE.Vector3();
  private readonly prevQuaternion = new THREE.Quaternion();
  private prevSuspPitch = 0;
  private suspPitch = 0;
  private prevSuspRoll = 0;
  private suspRoll = 0;
  private prevHeave = 0;
  private prevWheelSpin = 0;
  private prevSteerAngle = 0;
  private smoothedRoadY = 0;

  rpm = IDLE_RPM;
  gear = 1;
  boostPsi = 0;
  steerAngle = 0;
  slipAngle = 0;
  slipIntensity = 0;
  drifting = false;
  driftDistanceM = 0;
  longestDriftM = 0;
  topSpeedKmh = 0;
  backfireIntensity = 0;
  braking = false;
  headlightsOn = true;
  surface: SurfaceType = 'wet_tarmac';
  sampleIndex = 0;
  s = 0;
  lateralOffset = 0;
  offroadWarning = false;

  readonly events: PhysicsEvents = {
    blowOff: 0,
    upshift: false,
    wallHit: 0,
  };

  private shiftCooldown = 0;
  private prevThrottle = 0;
  private readonly track: TrackSpline;
  private weather: WeatherPreset = 'monsoon';

  // Reusable math temporaries
  private readonly fwd = new THREE.Vector3();
  private readonly left = new THREE.Vector3();
  private readonly roadNormal = new THREE.Vector3(0, 1, 0);
  private readonly tmpFwdFlat = new THREE.Vector3();
  private readonly tmpFwdOnRoad = new THREE.Vector3();
  private readonly tmpLeftOnRoad = new THREE.Vector3();
  private readonly tmpUpFlat = new THREE.Vector3(0, 1, 0);
  private readonly tmpBasisMat = new THREE.Matrix4();
  private readonly telemetryOut: VehicleTelemetry = {
    speedMs: 0,
    speedKmh: 0,
    rpm: IDLE_RPM,
    redlineRpm: REDLINE_RPM,
    gear: 1,
    boostPsi: 0,
    maxBoostPsi: MAX_BOOST_PSI,
    steerAngle: 0,
    wheelSpin: 0,
    slipAngle: 0,
    slipIntensity: 0,
    drifting: false,
    driftDistanceM: 0,
    surface: 'wet_tarmac',
    braking: false,
    headlightsOn: true,
    backfireIntensity: 0,
    s: 0,
    progress: 0,
    lateralOffset: 0,
    yaw: 0,
    pitch: 0,
    roll: 0,
    heave: 0,
    offroadWarning: false,
  };

  constructor(track: TrackSpline) {
    this.track = track;
    this.resetToStart();
  }

  private capturePreviousState(): void {
    this.prevPosition.copy(this.position);
    this.prevQuaternion.copy(this.quaternion);
    this.prevSuspPitch = this.suspPitch;
    this.prevSuspRoll = this.suspRoll;
    this.prevHeave = this.heave;
    this.prevWheelSpin = this.wheelSpin;
    this.prevSteerAngle = this.steerAngle;
  }

  private syncPreviousState(): void {
    this.capturePreviousState();
  }

  private updateRoadAlignedQuaternion(
    yaw: number,
    normal: THREE.Vector3,
    out: THREE.Quaternion
  ): void {
    this.tmpFwdFlat.set(Math.sin(yaw), 0, Math.cos(yaw));
    const dot = this.tmpFwdFlat.dot(normal);
    this.tmpFwdOnRoad.copy(this.tmpFwdFlat).addScaledVector(normal, -dot);
    if (this.tmpFwdOnRoad.lengthSq() < 1e-6) {
      this.tmpFwdOnRoad.copy(this.tmpFwdFlat);
    }
    this.tmpFwdOnRoad.normalize();
    this.tmpLeftOnRoad.crossVectors(normal, this.tmpFwdOnRoad).normalize();
    this.tmpBasisMat.makeBasis(this.tmpLeftOnRoad, normal, this.tmpFwdOnRoad);
    out.setFromRotationMatrix(this.tmpBasisMat);
  }

  setWeather(weather: WeatherPreset): void {
    this.weather = weather;
    this.headlightsOn = weather !== 'morning';
  }

  resetToStart(): void {
    const start = this.track.getStartTransform();
    this.position.set(GAS_STATION_SPAWN.x, GAS_STATION_SPAWN.y, GAS_STATION_SPAWN.z);
    this.velocity.set(0, 0, 0);
    this.yaw = GAS_STATION_SPAWN.yaw;
    this.yawRate = 0;
    this.suspPitch = 0;
    this.suspRoll = 0;
    this.pitch = 0;
    this.roll = 0;
    this.heave = 0;
    this.wheelSpin = 0;
    this.rpm = IDLE_RPM;
    this.gear = 1;
    this.boostPsi = 0;
    this.steerAngle = 0;
    this.slipAngle = 0;
    this.slipIntensity = 0;
    this.drifting = false;
    this.driftDistanceM = 0;
    this.longestDriftM = 0;
    this.topSpeedKmh = 0;
    this.backfireIntensity = 0;
    this.braking = false;
    this.sampleIndex = start.sample.index;
    this.lateralOffset = 0;
    this.offroadWarning = false;
    this.shiftCooldown = 0;

    const q = this.track.queryTrack(
      this.position.x,
      this.position.z,
      this.weather,
      this.sampleIndex
    );
    this.s = q.s;
    this.lateralOffset = q.lateralOffset;
    this.surface =
      this.weather === 'monsoon'
        ? 'wet_tarmac'
        : this.weather === 'snow'
          ? 'snow_shoulder'
          : 'tarmac';
    this.smoothedRoadY = GAS_STATION_FORECOURT_PAD.y + 0.02;
    this.position.y = this.smoothedRoadY;
    this.roadNormal.set(0, 1, 0);
    this.updateRoadAlignedQuaternion(this.yaw, this.roadNormal, this.quaternion);
    this.syncPreviousState();
  }

  resetToRoad(): void {
    const sample = this.track.samples[this.sampleIndex] ?? this.track.getStartTransform().sample;
    this.position.copy(sample.pos);
    this.velocity.set(0, 0, 0);
    this.yaw = Math.atan2(sample.tangent.x, sample.tangent.z);
    this.yawRate = 0;
    this.suspPitch = 0;
    this.suspRoll = 0;
    this.roll = 0;
    this.heave = 0;
    this.steerAngle = 0;
    this.slipAngle = 0;
    this.slipIntensity = 0;
    this.drifting = false;
    this.driftDistanceM = 0;
    this.gear = 1;
    this.rpm = IDLE_RPM;
    this.boostPsi = 0;
    this.lateralOffset = 0;
    this.offroadWarning = false;

    const q = this.track.queryTrack(
      this.position.x,
      this.position.z,
      this.weather,
      this.sampleIndex
    );
    this.smoothedRoadY = q.roadY + 0.02;
    this.position.y = this.smoothedRoadY;
    this.roadNormal.copy(q.up).normalize();
    this.pitch = -Math.asin(Math.max(-0.45, Math.min(0.45, q.tangent.y)));
    this.updateRoadAlignedQuaternion(this.yaw, this.roadNormal, this.quaternion);
    this.syncPreviousState();
  }

  step(dt: number, input: InputState, allowDriving: boolean): void {
    this.capturePreviousState();
    this.events.blowOff = 0;
    this.events.upshift = false;
    this.events.wallHit = 0;

    if (this.backfireIntensity > 0) {
      this.backfireIntensity = Math.max(0, this.backfireIntensity - dt * 5.8);
    }
    if (this.shiftCooldown > 0) {
      this.shiftCooldown = Math.max(0, this.shiftCooldown - dt);
    }

    // Heading basis (car forward = +Z, left = +X)
    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);
    this.fwd.set(sinY, 0, cosY);
    this.left.set(cosY, 0, -sinY);

    const q = this.track.queryTrack(
      this.position.x,
      this.position.z,
      this.weather,
      this.sampleIndex
    );
    this.sampleIndex = q.sampleIndex;
    this.s = q.s;
    this.lateralOffset = q.lateralOffset;
    this.surface = q.surfaceType;
    this.roadNormal.lerp(q.up, dampFactor(16, dt)).normalize();

    if (!allowDriving) {
      // Idle revving allowed during intro/countdown!
      const inStation = isInStationForecourt(this.position.x, this.position.z);
      const revTarget = IDLE_RPM + input.throttle * 4200;
      this.rpm = damp(this.rpm, revTarget, 9, dt);
      this.boostPsi = damp(this.boostPsi, input.throttle * 5.5, 4, dt);
      const targetIdleY = inStation ? GAS_STATION_FORECOURT_PAD.y + 0.02 : q.roadY + 0.02;
      this.smoothedRoadY = damp(this.smoothedRoadY, targetIdleY, 26, dt);
      this.position.y = this.smoothedRoadY;
      this.suspPitch = damp(this.suspPitch, 0, 10, dt);
      this.suspRoll = damp(this.suspRoll, 0, 12, dt);
      this.pitch = inStation
        ? this.suspPitch
        : -Math.asin(Math.max(-0.45, Math.min(0.45, q.tangent.y))) + this.suspPitch;
      this.roll = this.suspRoll;
      if (inStation) {
        this.roadNormal.lerp(this.tmpUpFlat.set(0, 1, 0), dampFactor(16, dt)).normalize();
        this.surface =
          this.weather === 'monsoon'
            ? 'wet_tarmac'
            : this.weather === 'snow'
              ? 'snow_shoulder'
              : 'tarmac';
        this.offroadWarning = false;
      }
      this.updateRoadAlignedQuaternion(this.yaw, this.roadNormal, this.quaternion);
      this.braking = input.brake > 0.1 || input.handbrake > 0.1;
      return;
    }

    // Decompose horizontal velocity into local forward & lateral (+left)
    let vLong = this.velocity.x * this.fwd.x + this.velocity.z * this.fwd.z;
    let vLat = this.velocity.x * this.left.x + this.velocity.z * this.left.z;
    const speedMs = Math.hypot(vLong, vLat);
    const speedKmh = speedMs * 3.6;

    // Speed-sensitive steering angle (+ = left)
    const maxSteer = input.usingGamepad
      ? 0.56
      : 0.56 / (1 + speedMs * 0.036);
    const steerTarget = input.steer * maxSteer;
    const steerRate = Math.abs(steerTarget) > Math.abs(this.steerAngle) ? 8.5 : 11.5;
    this.steerAngle = damp(this.steerAngle, steerTarget, steerRate, dt);

    // Handle Reverse vs Forward throttle logic
    let throttle = input.throttle;
    let brakeForceInput = input.brake;
    this.braking = false;

    if (this.gear === -1) {
      if (input.throttle > 0.1 && vLong > -0.8) {
        this.gear = 1;
      } else {
        throttle = input.brake;
        brakeForceInput = input.throttle;
      }
    } else if (input.brake > 0.15 && vLong < 0.8) {
      this.gear = -1;
      throttle = input.brake;
      brakeForceInput = 0;
    }

    if (brakeForceInput > 0.1 || input.handbrake > 0.1) {
      this.braking = true;
    }

    // 2JZ-GTE Turbocharged Inline-6 torque curve
    const ratio = this.gear === -1 ? -3.45 : GEAR_RATIOS[Math.max(1, this.gear)];
    const wheelRpm = Math.abs(vLong / WHEEL_RADIUS) * (60 / (Math.PI * 2));
    const targetEngineRpm = Math.max(
      IDLE_RPM,
      Math.min(REDLINE_RPM + 150, wheelRpm * Math.abs(ratio) * FINAL_DRIVE + throttle * 650)
    );
    this.rpm = damp(this.rpm, targetEngineRpm, 15, dt);

    // Automatic transmission shifting (crisp rally shifts)
    if (this.gear >= 1 && this.shiftCooldown <= 0) {
      if (this.rpm > REDLINE_RPM - 280 && this.gear < 6 && vLong > 4) {
        this.gear++;
        this.shiftCooldown = 0.28;
        this.events.upshift = true;
        if (this.boostPsi > 6) {
          this.events.blowOff = Math.min(1, this.boostPsi / MAX_BOOST_PSI);
          this.backfireIntensity = 0.85 + Math.random() * 0.15;
        }
        this.rpm = Math.max(3800, this.rpm * 0.72);
      } else if (this.rpm < 2900 && this.gear > 1) {
        this.gear--;
        this.shiftCooldown = 0.24;
      }
    }

    // Turbo spool & blow-off valve on throttle lift
    const spoolFactor = Math.max(0, Math.min(1, (this.rpm - 2600) / 3000));
    const boostTarget = throttle * spoolFactor * MAX_BOOST_PSI;
    if (this.prevThrottle > 0.55 && throttle < 0.2 && this.boostPsi > 7.5) {
      this.events.blowOff = Math.min(1, this.boostPsi / MAX_BOOST_PSI);
      this.backfireIntensity = Math.min(1, 0.45 + (this.boostPsi / MAX_BOOST_PSI) * 0.55);
    }
    this.prevThrottle = throttle;
    const spoolSpeed = boostTarget > this.boostPsi ? 3.2 : 8.5;
    this.boostPsi = damp(this.boostPsi, boostTarget, spoolSpeed, dt);

    // Torque output (NM): strong 2JZ mid-to-top-end punch
    const rpmNorm = (this.rpm - IDLE_RPM) / (REDLINE_RPM - IDLE_RPM);
    const naTorque = 240 + 180 * Math.sin(Math.min(1, rpmNorm * 1.15) * Math.PI * 0.72);
    const boostTorque = (this.boostPsi / MAX_BOOST_PSI) * 285;
    const engineTorque = (naTorque + boostTorque) * throttle * (this.shiftCooldown > 0.14 ? 0.2 : 1.0);

    const grip = surfaceGrip(this.surface, this.weather);
    const maxTireForce = MASS * 9.81 * grip * 1.12;

    // Longitudinal drive / brake / drag forces
    const driveSign = this.gear === -1 ? -1 : 1;
    let fLong = (engineTorque * Math.abs(ratio) * FINAL_DRIVE * 0.92) / WHEEL_RADIUS * driveSign;

    // Speed limiter (~255 km/h)
    if (vLong > 71) fLong = Math.min(0, fLong);
    if (vLong < -16) fLong = Math.max(0, fLong);

    // Braking & handbrake
    const brakeMag = brakeForceInput * 14500 + input.handbrake * 9200;
    if (Math.abs(vLong) > 0.35) {
      fLong -= Math.sign(vLong) * brakeMag;
    } else if (brakeForceInput > 0.1 && throttle < 0.05) {
      vLong = 0;
    }

    // Clamp longitudinal drive force to available tire grip
    const longCap = maxTireForce * (input.handbrake > 0.5 ? 0.85 : 1.05);
    fLong = Math.max(-longCap, Math.min(longCap, fLong));

    // Aerodynamic drag + rolling resistance + mountain slope gravity!
    const aeroDrag = 0.42 * vLong * Math.abs(vLong);
    const rolling = (this.surface === 'offroad' ? 920 : 280) * vLong;
    const fwdSlope = q.tangent.y * (this.fwd.x * q.tangent.x + this.fwd.z * q.tangent.z);
    const slopeGravity = -MASS * 9.81 * fwdSlope * 0.82;
    fLong += slopeGravity - aeroDrag - rolling;

    // Lateral tire grip (front + rear bicycle-lite with RWD power oversteer + handbrake slide!)
    const slipAngle = speedMs > 1.8 ? Math.atan2(vLat, Math.max(2.0, Math.abs(vLong))) : 0;
    this.slipAngle = slipAngle;

    const handbrakeCut = input.handbrake > 0.2 ? 0.42 : 1.0;
    const powerOversteer =
      this.gear >= 1 && throttle > 0.65 && this.boostPsi > 6 ? 0.84 : 1.0;
    const rearGripFactor = handbrakeCut * powerOversteer;

    // Smooth lateral restoring force preventing harsh jitter
    const cornerStiff = 8.4 * grip * rearGripFactor;
    const fLatDesired = -vLat * MASS * cornerStiff * Math.min(1, speedMs / 5.0 + 0.15);
    const fLat = Math.max(-maxTireForce * 0.96, Math.min(maxTireForce * 0.96, fLatDesired));

    // Yaw dynamics scaled to true DB12 wheelbase (2.847 m)
    const turnGain = 2.65 * (2.55 / VEHICLE_SPECS.wheelbase) * (0.68 + 0.32 * grip);
    const targetYawRate =
      (vLong >= -0.5 ? 1 : -1) *
      this.steerAngle *
      turnGain *
      Math.min(1, speedMs / 4.2) *
      (1 + input.handbrake * 0.65 + (1 - powerOversteer) * 0.45);

    // Subtle self-aligning countersteer damping so keyboard drifting feels heroic!
    const yawDamp = input.usingGamepad ? 5.8 : 7.2;
    this.yawRate = damp(this.yawRate, targetYawRate, yawDamp, dt);
    // Slight slip feedback rotates nose naturally into a controllable slide
    this.yaw += this.yawRate * dt;

    // Integrate local accelerations
    const aLong = fLong / MASS;
    const aLat = fLat / MASS;

    // Apply centripetal term from rotating frame (`v_dot` in car frame)
    vLong += (aLong + vLat * this.yawRate) * dt;
    vLat += (aLat - vLong * this.yawRate) * dt;

    // Gentle low-speed stop stabilization
    if (speedMs < 0.25 && throttle < 0.05 && brakeForceInput < 0.05) {
      vLong = 0;
      vLat = 0;
      this.yawRate = 0;
    }

    // Recompute world heading & velocity
    const newSin = Math.sin(this.yaw);
    const newCos = Math.cos(this.yaw);
    this.fwd.set(newSin, 0, newCos);
    this.left.set(newCos, 0, -newSin);

    this.velocity.set(
      this.fwd.x * vLong + this.left.x * vLat,
      0,
      this.fwd.z * vLong + this.left.z * vLat
    );

    this.position.x += this.velocity.x * dt;
    this.position.z += this.velocity.z * dt;

    // Re-query track for height & guardrail wall containment
    const qAfter = this.track.queryTrack(
      this.position.x,
      this.position.z,
      this.weather,
      this.sampleIndex
    );
    this.sampleIndex = qAfter.sampleIndex;
    this.s = qAfter.s;
    this.lateralOffset = qAfter.lateralOffset;
    const inStation = isInStationForecourt(this.position.x, this.position.z);

    if (inStation) {
      // Smooth blend between flat concrete forecourt (x <= -6) and highway edge (x = -4)
      const edgeBlend = Math.max(0, Math.min(1, (this.position.x + 6.0) / 2.0));
      const padY =
        GAS_STATION_FORECOURT_PAD.y * (1 - edgeBlend) + qAfter.roadY * edgeBlend + 0.02;
      this.smoothedRoadY = damp(this.smoothedRoadY, padY, 26, dt);
      this.position.y = this.smoothedRoadY;
      this.tmpFwdFlat.set(
        qAfter.up.x * edgeBlend,
        (1 - edgeBlend) + qAfter.up.y * edgeBlend,
        qAfter.up.z * edgeBlend
      ).normalize();
      this.roadNormal.lerp(this.tmpFwdFlat, dampFactor(16, dt)).normalize();
      this.surface =
        this.weather === 'monsoon'
          ? 'wet_tarmac'
          : this.weather === 'snow'
            ? 'snow_shoulder'
            : 'tarmac';
      this.offroadWarning = false;
    } else {
      this.surface = qAfter.surfaceType;
      // Velocity feedforward + exponential residual damping (zero hill sinking/floating!)
      const targetRoadY = qAfter.roadY + 0.02;
      const vAlongRoad =
        this.velocity.x * qAfter.tangent.x + this.velocity.z * qAfter.tangent.z;
      this.smoothedRoadY += vAlongRoad * qAfter.tangent.y * dt;
      this.smoothedRoadY = damp(this.smoothedRoadY, targetRoadY, 26, dt);
      this.position.y = this.smoothedRoadY;
      this.roadNormal.lerp(qAfter.up, dampFactor(16, dt)).normalize();
      this.offroadWarning = Math.abs(qAfter.lateralOffset) > qAfter.roadWidth * 0.5 + 0.5;
    }
    this.updateRoadAlignedQuaternion(this.yaw, this.roadNormal, this.quaternion);

    // 2-sphere (front & rear bumper) vs AABB collision against gas station structures
    if (inStation || (this.position.x < -2.0 && this.position.z < 16.0 && this.position.z > -28.0)) {
      const bumperRadius = 0.94;
      for (let b = 0; b < 2; b++) {
        const sign = b === 0 ? 1 : -1;
        const sx = this.position.x + this.fwd.x * (1.35 * sign);
        const sz = this.position.z + this.fwd.z * (1.35 * sign);
        for (let i = 0; i < GAS_STATION_COLLIDERS.length; i++) {
          const box = GAS_STATION_COLLIDERS[i];
          const cx = Math.max(box.minX, Math.min(box.maxX, sx));
          const cz = Math.max(box.minZ, Math.min(box.maxZ, sz));
          let dx = sx - cx;
          let dz = sz - cz;
          const distSq = dx * dx + dz * dz;
          if (distSq >= bumperRadius * bumperRadius) continue;

          let nx = 0;
          let nz = 0;
          let pen = 0;
          if (distSq > 1e-6) {
            const d = Math.sqrt(distSq);
            nx = dx / d;
            nz = dz / d;
            pen = bumperRadius - d;
          } else {
            // Inside box: push along minimum penetration axis
            const dLeft = Math.abs(sx - box.minX);
            const dRight = Math.abs(box.maxX - sx);
            const dMinZ = Math.abs(sz - box.minZ);
            const dMaxZ = Math.abs(box.maxZ - sz);
            const m = Math.min(dLeft, dRight, dMinZ, dMaxZ);
            if (m === dLeft) {
              nx = -1;
              pen = dLeft + bumperRadius;
            } else if (m === dRight) {
              nx = 1;
              pen = dRight + bumperRadius;
            } else if (m === dMinZ) {
              nz = -1;
              pen = dMinZ + bumperRadius;
            } else {
              nz = 1;
              pen = dMaxZ + bumperRadius;
            }
          }

          this.position.x += nx * pen;
          this.position.z += nz * pen;
          const vn = this.velocity.x * nx + this.velocity.z * nz;
          if (vn < -0.2) {
            this.events.wallHit = Math.max(this.events.wallHit, Math.min(1, -vn / 12));
            this.velocity.x -= nx * vn * 1.28;
            this.velocity.z -= nz * vn * 1.28;
            this.velocity.multiplyScalar(0.80);
            this.yawRate *= 0.4;
          }
        }
      }

      // Outer forecourt boundary fence (west & back)
      if (this.position.x < -26.5) {
        this.position.x = -26.5;
        if (this.velocity.x < 0) {
          this.events.wallHit = Math.max(this.events.wallHit, Math.min(1, -this.velocity.x / 14));
          this.velocity.x = -this.velocity.x * 0.25;
        }
      }
      if (this.position.z < -24.5) {
        this.position.z = -24.5;
        if (this.velocity.z < 0) {
          this.events.wallHit = Math.max(this.events.wallHit, Math.min(1, -this.velocity.z / 14));
          this.velocity.z = -this.velocity.z * 0.25;
        }
      }
    }

    const maxAllowedLat = qAfter.roadWidth * 0.5 + qAfter.shoulderWidth + 1.1;
    // Gas station sits on the -X (right) side of the start straight: lateralOffset < 0
    const allowStationOpening =
      this.position.z >= -26.0 && this.position.z <= 14.0 && qAfter.lateralOffset < 0;

    if (!allowStationOpening && Math.abs(qAfter.lateralOffset) > maxAllowedLat) {
      const sideSign = Math.sign(qAfter.lateralOffset);
      const excess = Math.abs(qAfter.lateralOffset) - maxAllowedLat;
      // Push back inside mountain cliff / parapet wall
      this.position.x -= qAfter.left.x * sideSign * excess;
      this.position.z -= qAfter.left.z * sideSign * excess;

      // Reflect outward velocity softly (scrape along parapet/cliff)
      const vOut = this.velocity.x * qAfter.left.x * sideSign + this.velocity.z * qAfter.left.z * sideSign;
      if (vOut > 0.5) {
        this.events.wallHit = Math.min(1, vOut / 14);
        this.velocity.x -= qAfter.left.x * sideSign * vOut * 1.32;
        this.velocity.z -= qAfter.left.z * sideSign * vOut * 1.32;
        this.velocity.multiplyScalar(0.84);
        this.yawRate *= 0.4;
      }
    }

    // Prevent driving backwards behind start line once past the opening stretch
    if (!inStation && this.s < -12) {
      const st = this.track.getSampleAtS(-10);
      this.position.x = st.pos.x;
      this.position.z = st.pos.z;
      this.velocity.multiplyScalar(0.2);
    }

    // Wheel spin & slip/drift metrics
    this.wheelSpin += (vLong / WHEEL_RADIUS) * dt;
    const absSlipDeg = Math.abs(slipAngle) * (180 / Math.PI);
    const wheelSlipExtra = input.handbrake > 0.3 && speedMs > 4 ? 0.65 : 0;
    const rawSlip = Math.max(0, Math.min(1, (absSlipDeg - 6) / 28 + wheelSlipExtra));
    this.slipIntensity = damp(this.slipIntensity, rawSlip, 10, dt);

    this.drifting = speedKmh > 26 && (absSlipDeg > 11 || (input.handbrake > 0.3 && absSlipDeg > 6));
    if (this.drifting) {
      this.driftDistanceM += speedMs * dt;
      if (this.driftDistanceM > this.longestDriftM) {
        this.longestDriftM = this.driftDistanceM;
      }
    } else if (this.driftDistanceM > 0) {
      this.driftDistanceM = Math.max(0, this.driftDistanceM - dt * 10);
    }

    if (speedKmh > this.topSpeedKmh) {
      this.topSpeedKmh = speedKmh;
    }

    // Suspension pitch (squat on boost, dive on braking), roll (lean in turns), road heave
    // Slope/bank orientation lives in `this.quaternion`, so suspension does not double-count slope.
    const terrainPitch = -Math.asin(Math.max(-0.45, Math.min(0.45, qAfter.tangent.y)));
    const accelPitch = Math.max(-0.075, Math.min(0.065, -aLong * 0.0055));
    this.suspPitch = damp(this.suspPitch, accelPitch, 10, dt);
    const targetRoll = Math.max(-0.095, Math.min(0.095, -aLat * 0.0052));
    this.suspRoll = damp(this.suspRoll, targetRoll, 10, dt);
    this.pitch = terrainPitch + this.suspPitch;
    this.roll = this.suspRoll;
    const targetHeave =
      this.surface === 'gravel_shoulder' || this.surface === 'offroad'
        ? Math.sin(this.s * 3.8) * 0.032
        : Math.sin(this.s * 0.9) * 0.008;
    this.heave = damp(this.heave, targetHeave, 16, dt);
  }

  getInterpolatedPose(alpha: number, out: InterpolatedPose): InterpolatedPose {
    const a = alpha < 0 ? 0 : alpha > 1 ? 1 : alpha;
    out.position.lerpVectors(this.prevPosition, this.position, a);
    out.quaternion.slerpQuaternions(this.prevQuaternion, this.quaternion, a);
    out.suspPitch = this.prevSuspPitch + (this.suspPitch - this.prevSuspPitch) * a;
    out.suspRoll = this.prevSuspRoll + (this.suspRoll - this.prevSuspRoll) * a;
    out.heave = this.prevHeave + (this.heave - this.prevHeave) * a;
    out.wheelSpin = this.prevWheelSpin + (this.wheelSpin - this.prevWheelSpin) * a;
    out.steerAngle = this.prevSteerAngle + (this.steerAngle - this.prevSteerAngle) * a;
    return out;
  }

  getTelemetry(): VehicleTelemetry {
    const speedMs = Math.hypot(this.velocity.x, this.velocity.z);
    const out = this.telemetryOut;
    out.speedMs = speedMs;
    out.speedKmh = speedMs * 3.6;
    out.rpm = this.rpm;
    out.redlineRpm = REDLINE_RPM;
    out.gear = this.gear;
    out.boostPsi = this.boostPsi;
    out.maxBoostPsi = MAX_BOOST_PSI;
    out.steerAngle = this.steerAngle;
    out.wheelSpin = this.wheelSpin;
    out.slipAngle = this.slipAngle;
    out.slipIntensity = this.slipIntensity;
    out.drifting = this.drifting;
    out.driftDistanceM = this.driftDistanceM;
    out.surface = this.surface;
    out.braking = this.braking;
    out.headlightsOn = this.headlightsOn;
    out.backfireIntensity = this.backfireIntensity;
    out.s = this.s;
    out.progress = Math.max(0, Math.min(1, this.s / this.track.totalLength));
    out.lateralOffset = this.lateralOffset;
    out.yaw = this.yaw;
    out.pitch = this.pitch;
    out.roll = this.roll;
    out.heave = this.heave;
    out.offroadWarning = this.offroadWarning;
    return out;
  }
}
