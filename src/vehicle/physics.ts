import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { TrackSpline } from '../track/spline';
import type {
  InputState,
  PhysicsDebugStats,
  SurfaceType,
  VehicleTelemetry,
  WeatherPreset,
} from '../types';
import { damp } from '../utils/math';
import {
  GAS_STATION_FORECOURT_PAD,
  GAS_STATION_SPAWN,
  isInStationForecourt,
} from '../world/gasStationConfig';
import { CAR_CATALOG, type CarSpec } from './carCatalog';
import { DRIVING_TUNING } from './drivingTuning';
import { createRapierTrackWorld, type RapierTrackWorld } from './rapierWorld';

let rapierInitPromise: Promise<void> | null = null;

export function initRapier(): Promise<void> {
  if (!rapierInitPromise) {
    rapierInitPromise = RAPIER.init();
  }
  return rapierInitPromise;
}

export const VEHICLE_SPECS = {
  wheelRadius: CAR_CATALOG.db12.wheelRadius,
  wheelbase: CAR_CATALOG.db12.wheelbase,
  frontTrack: CAR_CATALOG.db12.frontTrack,
  rearTrack: CAR_CATALOG.db12.rearTrack,
  frontAxleZ: CAR_CATALOG.db12.frontAxleZ,
  rearAxleZ: CAR_CATALOG.db12.rearAxleZ,
} as const;

const DEG2RAD = Math.PI / 180;
const LOW_SPEED_STEER_RAD = DRIVING_TUNING.steering.lowSpeedMaxDeg * DEG2RAD;
const HIGH_SPEED_STEER_RAD = DRIVING_TUNING.steering.highSpeedMaxDeg * DEG2RAD;

// Rapier vehicle suspension geometry matched to DB12 specs
const WHEEL_ATTACH_Y = 0.055;
const SUSP_REST_LEN = 0.32;
const SUSP_EQ_LEN = 0.2555; // verified rest equilibrium length at stiffness 36
const CHASSIS_COM_Y = 0.571; // verified equilibrium height above ground (0.571 + 0.055 - 0.2555 - 0.371 ≈ 0)

function surfaceGrip(surface: SurfaceType, weather: WeatherPreset): number {
  switch (surface) {
    case 'tarmac':
      return 1.04;
    case 'wet_tarmac':
      return weather === 'monsoon' ? 0.84 : 0.90;
    case 'gravel_shoulder':
      return 0.64;
    case 'snow_shoulder':
      return 0.50;
    case 'offroad':
      return 0.42;
  }
}

export interface PhysicsEvents {
  blowOff: number;
  upshift: boolean;
  wallHit: number;
}

export interface InterpolatedPose {
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  suspPitch: number;
  suspRoll: number;
  heave: number;
  wheelSpin: number;
  steerAngle: number;
  visualSteerAngle: number;
  wheelOffsetsY: [number, number, number, number];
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
    visualSteerAngle: 0,
    wheelOffsetsY: [0, 0, 0, 0],
  };
}

export class VehiclePhysics {
  readonly position = new THREE.Vector3();
  readonly quaternion = new THREE.Quaternion();
  readonly velocity = new THREE.Vector3();
  yaw = 0; // + = CCW from +Z toward +X (LEFT)
  yawRate = 0;
  pitch = 0;
  roll = 0;
  heave = 0;
  wheelSpin = 0;

  private readonly wheelOffsetsY: [number, number, number, number] = [0, 0, 0, 0];
  private readonly prevWheelOffsetsY: [number, number, number, number] = [0, 0, 0, 0];

  private readonly prevPosition = new THREE.Vector3();
  private readonly prevQuaternion = new THREE.Quaternion();
  private prevWheelSpin = 0;
  private prevSteerAngle = 0;
  private prevVisualSteerAngle = 0;

  rpm = CAR_CATALOG.db12.idleRpm;
  gear = 1;
  boostPsi = 0;
  steerAngle = 0;
  visualSteerAngle = 0;
  smoothedSteerInput = 0;
  displaySpeedKmh = 0;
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
  colliding = false;
  nanGuardTriggered = false;
  assistsEnabled = true;
  tcActive = false;
  absActive = false;
  launchState: 'idle' | 'armed' | 'launching' = 'idle';

  readonly events: PhysicsEvents = {
    blowOff: 0,
    upshift: false,
    wallHit: 0,
  };

  private shiftCooldown = 0;
  private prevThrottle = 0;
  private smoothedThrottle = 0;
  private smoothedBrake = 0;
  private reverseHoldTimer = 0;
  private handbrakeLevel = 0;
  private launchTimer = 0;
  private launchOscPhase = 0;
  private absPhase = 0;
  private readonly wheelLoads: [number, number, number, number] = [0, 0, 0, 0];
  private readonly wheelForces: [number, number, number, number] = [0, 0, 0, 0];
  private readonly track: TrackSpline;
  private weather: WeatherPreset = 'monsoon';
  private activeSpec: CarSpec = CAR_CATALOG.db12;

  // Rapier world & vehicle controller
  private readonly rapier: RapierTrackWorld;
  private readonly chassisBody: RAPIER.RigidBody;
  private readonly chassisCollider: RAPIER.Collider;
  private readonly vehicle: RAPIER.DynamicRayCastVehicleController;
  private prevSpeedMs = 0;

  // Reusable math temporaries (zero per-frame heap allocations)
  private readonly fwd = new THREE.Vector3(0, 0, 1);
  private readonly left = new THREE.Vector3(1, 0, 0);
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpAxis = new THREE.Vector3(0, 1, 0);
  private readonly tmpVec = { x: 0, y: 0, z: 0 };
  private readonly tmpRot = { x: 0, y: 0, z: 0, w: 1 };

  private readonly debugStats: PhysicsDebugStats = {
    throttle: 0,
    brake: 0,
    steerInput: 0,
    visualSteerDeg: 0,
    gear: 1,
    rpm: CAR_CATALOG.db12.idleRpm,
    boostPsi: 0,
    engineForceN: 0,
    aeroDragN: 0,
    rollingDragN: 0,
    slopeForceN: 0,
    totalDragN: 0,
    vLongMs: 0,
    vLatMs: 0,
    speedKmh: 0,
    surface: 'wet_tarmac',
    colliding: false,
    nanGuardTriggered: false,
    tcEnabled: true,
    tcActive: false,
    absActive: false,
    launchState: 'idle',
  };

  private readonly telemetryOut: VehicleTelemetry = {
    speedMs: 0,
    speedKmh: 0,
    rpm: CAR_CATALOG.db12.idleRpm,
    redlineRpm: CAR_CATALOG.db12.redlineRpm,
    gear: 1,
    boostPsi: 0,
    maxBoostPsi: CAR_CATALOG.db12.maxBoostPsi,
    steerAngle: 0,
    visualSteerAngle: 0,
    steerInput: 0,
    wheelSpin: 0,
    slipAngle: 0,
    slipIntensity: 0,
    drifting: false,
    driftDistanceM: 0,
    surface: 'wet_tarmac',
    braking: false,
    headlightsOn: true,
    backfireIntensity: 0,
    tcEnabled: true,
    tcActive: false,
    absActive: false,
    launchState: 'idle',
    s: 0,
    progress: 0,
    lateralOffset: 0,
    yaw: 0,
    pitch: 0,
    roll: 0,
    heave: 0,
    offroadWarning: false,
    zone: 'forest',
    inTunnel: false,
  };

  constructor(track: TrackSpline) {
    this.track = track;
    this.rapier = createRapierTrackWorld(track);

    const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(GAS_STATION_SPAWN.x, GAS_STATION_FORECOURT_PAD.y + CHASSIS_COM_Y, GAS_STATION_SPAWN.z)
      .setCanSleep(false)
      .setLinearDamping(0.02)
      .setAngularDamping(0.22)
      .setCcdEnabled(true);
    this.chassisBody = this.rapier.world.createRigidBody(bodyDesc);

    const colDesc = RAPIER.ColliderDesc.cuboid(0.86, 0.28, 2.28)
      .setTranslation(0, 0.16, 0)
      .setMass(this.activeSpec.mass)
      .setFriction(0.08)
      .setRestitution(0.12);
    this.chassisCollider = this.rapier.world.createCollider(colDesc, this.chassisBody);

    this.vehicle = this.rapier.world.createVehicleController(this.chassisBody);
    this.vehicle.setIndexForwardAxis = 2; // +Z forward, +Y up

    const frontHalf = this.activeSpec.frontTrack * 0.5;
    const rearHalf = this.activeSpec.rearTrack * 0.5;
    const wheelXs = [frontHalf, -frontHalf, rearHalf, -rearHalf];
    const wheelZs = [
      this.activeSpec.frontAxleZ,
      this.activeSpec.frontAxleZ,
      this.activeSpec.rearAxleZ,
      this.activeSpec.rearAxleZ,
    ];
    const downDir = { x: 0, y: -1, z: 0 };
    const axleDir = { x: -1, y: 0, z: 0 };

    for (let i = 0; i < 4; i++) {
      this.vehicle.addWheel(
        { x: wheelXs[i], y: WHEEL_ATTACH_Y, z: wheelZs[i] },
        downDir,
        axleDir,
        SUSP_REST_LEN,
        this.activeSpec.wheelRadius
      );
      this.vehicle.setWheelSuspensionStiffness(i, 36);
      this.vehicle.setWheelSuspensionCompression(i, 4.2);
      this.vehicle.setWheelSuspensionRelaxation(i, 5.0);
      this.vehicle.setWheelMaxSuspensionTravel(i, 0.22);
      this.vehicle.setWheelMaxSuspensionForce(i, 26000);
      this.vehicle.setWheelFrictionSlip(
        i,
        i < 2
          ? DRIVING_TUNING.stability.frontFrictionSlip
          : DRIVING_TUNING.stability.rearFrictionSlip
      );
      this.vehicle.setWheelSideFrictionStiffness(
        i,
        DRIVING_TUNING.stability.sideFrictionStiffness
      );
    }

    this.resetToStart();
  }

  setCarSpec(spec: CarSpec): void {
    this.activeSpec = spec;
    this.chassisCollider.setMass(spec.mass);
    const frontHalf = spec.frontTrack * 0.5;
    const rearHalf = spec.rearTrack * 0.5;
    const wheelXs = [frontHalf, -frontHalf, rearHalf, -rearHalf];
    const wheelZs = [spec.frontAxleZ, spec.frontAxleZ, spec.rearAxleZ, spec.rearAxleZ];
    for (let i = 0; i < 4; i++) {
      this.vehicle.setWheelChassisConnectionPointCs(i, {
        x: wheelXs[i],
        y: WHEEL_ATTACH_Y,
        z: wheelZs[i],
      });
      this.vehicle.setWheelRadius(i, spec.wheelRadius);
    }
    this.rpm = spec.idleRpm;
    this.boostPsi = 0;
  }

  private capturePreviousState(): void {
    this.prevPosition.copy(this.position);
    this.prevQuaternion.copy(this.quaternion);
    this.prevWheelSpin = this.wheelSpin;
    this.prevSteerAngle = this.steerAngle;
    this.prevVisualSteerAngle = this.visualSteerAngle;
    for (let i = 0; i < 4; i++) {
      this.prevWheelOffsetsY[i] = this.wheelOffsetsY[i];
    }
  }

  private syncPreviousState(): void {
    this.capturePreviousState();
  }

  private teleportBody(x: number, groundY: number, z: number, yaw: number): void {
    const qNear = this.track.queryTrack(x, z, this.weather, this.sampleIndex);
    this.rapier.updateChunks(qNear.s);
    this.tmpQuat.setFromAxisAngle(this.tmpAxis.set(0, 1, 0), yaw);
    this.tmpVec.x = x;
    this.tmpVec.y = groundY + CHASSIS_COM_Y;
    this.tmpVec.z = z;
    this.tmpRot.x = this.tmpQuat.x;
    this.tmpRot.y = this.tmpQuat.y;
    this.tmpRot.z = this.tmpQuat.z;
    this.tmpRot.w = this.tmpQuat.w;
    this.chassisBody.setTranslation(this.tmpVec, true);
    this.chassisBody.setRotation(this.tmpRot, true);
    this.tmpVec.x = 0;
    this.tmpVec.y = 0;
    this.tmpVec.z = 0;
    this.chassisBody.setLinvel(this.tmpVec, true);
    this.chassisBody.setAngvel(this.tmpVec, true);
    this.chassisBody.resetForces(true);
    this.chassisBody.resetTorques(true);

    for (let i = 0; i < 4; i++) {
      this.vehicle.setWheelEngineForce(i, 0);
      this.vehicle.setWheelBrake(i, 0);
      this.vehicle.setWheelSteering(i, 0);
      this.wheelOffsetsY[i] = 0;
      this.prevWheelOffsetsY[i] = 0;
    }

    this.quaternion.copy(this.tmpQuat);
    this.position.set(x, groundY, z);
    this.velocity.set(0, 0, 0);
    this.yaw = yaw;
    this.yawRate = 0;
    this.pitch = 0;
    this.roll = 0;
    this.heave = 0;
    this.prevSpeedMs = 0;
    this.updateBasisFromQuat();
  }

  private updateBasisFromQuat(): void {
    this.fwd.set(0, 0, 1).applyQuaternion(this.quaternion).normalize();
    this.left.set(1, 0, 0).applyQuaternion(this.quaternion).normalize();
    this.up.set(0, 1, 0).applyQuaternion(this.quaternion).normalize();
    this.yaw = Math.atan2(this.fwd.x, this.fwd.z);
    this.pitch = -Math.asin(Math.max(-1, Math.min(1, this.fwd.y)));
    this.roll = Math.asin(Math.max(-1, Math.min(1, this.left.y)));
  }

  setWeather(weather: WeatherPreset): void {
    this.weather = weather;
    this.headlightsOn = weather !== 'morning';
  }

  resetToStart(): void {
    const start = this.track.getStartTransform();
    this.teleportBody(
      GAS_STATION_SPAWN.x,
      GAS_STATION_FORECOURT_PAD.y,
      GAS_STATION_SPAWN.z,
      GAS_STATION_SPAWN.yaw
    );
    this.wheelSpin = 0;
    this.rpm = this.activeSpec.idleRpm;
    this.gear = 1;
    this.boostPsi = 0;
    this.steerAngle = 0;
    this.visualSteerAngle = 0;
    this.smoothedSteerInput = 0;
    this.displaySpeedKmh = 0;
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
    this.colliding = false;
    this.nanGuardTriggered = false;
    this.shiftCooldown = 0;
    this.smoothedThrottle = 0;
    this.smoothedBrake = 0;
    this.reverseHoldTimer = 0;
    this.handbrakeLevel = 0;
    this.launchState = 'idle';
    this.launchTimer = 0;
    this.launchOscPhase = 0;
    this.absPhase = 0;
    this.tcActive = false;
    this.absActive = false;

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
    this.syncPreviousState();
  }

  resetToRoad(): void {
    const sample = this.track.samples[this.sampleIndex] ?? this.track.getStartTransform().sample;
    const yaw = Math.atan2(sample.tangent.x, sample.tangent.z);
    this.teleportBody(sample.pos.x, sample.pos.y + 0.06, sample.pos.z, yaw);
    this.steerAngle = 0;
    this.visualSteerAngle = 0;
    this.smoothedSteerInput = 0;
    this.displaySpeedKmh = 0;
    this.slipAngle = 0;
    this.slipIntensity = 0;
    this.drifting = false;
    this.driftDistanceM = 0;
    this.gear = 1;
    this.rpm = this.activeSpec.idleRpm;
    this.boostPsi = 0;
    this.lateralOffset = 0;
    this.offroadWarning = false;
    this.colliding = false;
    this.nanGuardTriggered = false;
    this.smoothedThrottle = 0;
    this.smoothedBrake = 0;
    this.reverseHoldTimer = 0;
    this.handbrakeLevel = 0;
    this.launchState = 'idle';
    this.launchTimer = 0;
    this.launchOscPhase = 0;
    this.absPhase = 0;
    this.tcActive = false;
    this.absActive = false;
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

    const tBefore = this.chassisBody.translation();
    const rBefore = this.chassisBody.rotation();
    const vBefore = this.chassisBody.linvel();
    const stepStartX = tBefore.x;
    const stepStartZ = tBefore.z;

    this.quaternion.set(rBefore.x, rBefore.y, rBefore.z, rBefore.w).normalize();
    this.updateBasisFromQuat();

    let vLong = vBefore.x * this.fwd.x + vBefore.y * this.fwd.y + vBefore.z * this.fwd.z;
    let vLat = vBefore.x * this.left.x + vBefore.y * this.left.y + vBefore.z * this.left.z;

    const q = this.track.queryTrack(
      tBefore.x,
      tBefore.z,
      this.weather,
      this.sampleIndex
    );
    this.sampleIndex = q.sampleIndex;
    this.s = q.s;
    this.lateralOffset = q.lateralOffset;
    this.rapier.updateChunks(this.s);
    const inStation = isInStationForecourt(tBefore.x, tBefore.z);
    const inComplex = this.track.isInComplexCourtyard(this.s, q.lateralOffset);
    if (inStation || inComplex) {
      this.surface =
        this.weather === 'monsoon'
          ? 'wet_tarmac'
          : this.weather === 'snow'
            ? 'snow_shoulder'
            : 'tarmac';
      this.offroadWarning = false;
    } else {
      this.surface = q.surfaceType;
      this.offroadWarning = Math.abs(q.lateralOffset) > q.roadWidth * 0.5 + 0.5;
    }

    if (!allowDriving) {
      // Hold car planted with parking brake while allowing idle revving & wheel steering preview
      const revTarget = this.activeSpec.idleRpm + input.throttle * 4200;
      this.rpm = damp(this.rpm, revTarget, 9, dt);
      this.boostPsi =
        this.activeSpec.maxBoostPsi > 0
          ? damp(this.boostPsi, input.throttle * 5.5, 4, dt)
          : 0;
      this.steerAngle = damp(this.steerAngle, input.steer * LOW_SPEED_STEER_RAD, 10.0, dt);
      this.visualSteerAngle = this.steerAngle;
      this.smoothedSteerInput = damp(
        this.smoothedSteerInput,
        input.steer,
        DRIVING_TUNING.steering.interiorWheelK,
        dt
      );
      this.displaySpeedKmh = damp(this.displaySpeedKmh, 0, 14.0, dt);
      if (this.displaySpeedKmh < 0.15) this.displaySpeedKmh = 0;

      this.vehicle.setWheelSteering(0, this.steerAngle);
      this.vehicle.setWheelSteering(1, this.steerAngle);
      for (let i = 0; i < 4; i++) {
        this.vehicle.setWheelEngineForce(i, 0);
        this.vehicle.setWheelBrake(i, DRIVING_TUNING.braking.parkBrake);
      }

      this.chassisBody.resetForces(true);
      this.chassisBody.resetTorques(true);
      this.vehicle.updateVehicle(dt);
      this.rapier.world.step();

      const tAfter = this.chassisBody.translation();
      const rAfter = this.chassisBody.rotation();
      this.quaternion.set(rAfter.x, rAfter.y, rAfter.z, rAfter.w).normalize();
      this.updateBasisFromQuat();
      this.position.set(
        tAfter.x - this.up.x * CHASSIS_COM_Y,
        tAfter.y - this.up.y * CHASSIS_COM_Y,
        tAfter.z - this.up.z * CHASSIS_COM_Y
      );
      for (let i = 0; i < 4; i++) {
        const sLen = this.vehicle.wheelSuspensionLength(i);
        const offset = sLen !== null ? SUSP_EQ_LEN - sLen : 0;
        this.wheelOffsetsY[i] = Math.max(-0.14, Math.min(0.14, offset));
      }

      this.tcActive = false;
      this.absActive = false;
      this.launchState = 'idle';
      this.braking = input.brake > 0.1 || input.handbrake > 0.1;
      const dbg = this.debugStats;
      dbg.throttle = input.throttle;
      dbg.brake = input.brake;
      dbg.steerInput = this.smoothedSteerInput;
      dbg.visualSteerDeg = this.visualSteerAngle / DEG2RAD;
      dbg.gear = this.gear;
      dbg.rpm = this.rpm;
      dbg.boostPsi = this.boostPsi;
      dbg.engineForceN = 0;
      dbg.aeroDragN = 0;
      dbg.rollingDragN = 0;
      dbg.slopeForceN = 0;
      dbg.totalDragN = 0;
      dbg.vLongMs = 0;
      dbg.vLatMs = 0;
      dbg.speedKmh = this.displaySpeedKmh;
      dbg.surface = this.surface;
      dbg.colliding = false;
      dbg.nanGuardTriggered = this.nanGuardTriggered;
      dbg.tcEnabled = this.assistsEnabled;
      dbg.tcActive = false;
      dbg.absActive = false;
      dbg.launchState = 'idle';
      return;
    }

    const stCfg = DRIVING_TUNING.steering;
    const stabCfg = DRIVING_TUNING.stability;
    const brkCfg = DRIVING_TUNING.braking;
    const lcCfg = DRIVING_TUNING.launchControl;
    const tcCfg = DRIVING_TUNING.tractionControl;
    const dtCfg = DRIVING_TUNING.drivetrain;
    const dragCfg = DRIVING_TUNING.drag;
    const spec = this.activeSpec;

    this.tcActive = false;
    this.absActive = false;

    // Speed-sensitive steering: 26 deg low speed -> 6.4 deg high speed (single smooth in physics)
    const speedNorm = Math.max(
      0,
      Math.min(1, (Math.abs(vLong) - stCfg.speedCurveMinMs) / stCfg.speedCurveSpanMs)
    );
    const smoothT = speedNorm * speedNorm * (3 - 2 * speedNorm);
    const maxSteerRad =
      LOW_SPEED_STEER_RAD + (HIGH_SPEED_STEER_RAD - LOW_SPEED_STEER_RAD) * smoothT;
    const steerTarget = input.steer * maxSteerRad;
    let steerRate: number;
    if (input.usingGamepad) {
      steerRate =
        Math.abs(steerTarget) > Math.abs(this.steerAngle)
          ? stCfg.gamepadTurnInK
          : stCfg.gamepadReturnK;
    } else if (
      steerTarget !== 0 &&
      this.steerAngle !== 0 &&
      Math.sign(steerTarget) !== Math.sign(this.steerAngle)
    ) {
      steerRate = stCfg.keyboardCounterSteerK;
    } else if (Math.abs(steerTarget) < Math.abs(this.steerAngle)) {
      steerRate = stCfg.keyboardReturnK;
    } else {
      steerRate = stCfg.keyboardTurnInK;
    }
    this.steerAngle = damp(this.steerAngle, steerTarget, steerRate, dt);
    if (Math.abs(this.steerAngle) < 0.0005 && steerTarget === 0) this.steerAngle = 0;
    // Visual front wheels strictly follow the physics steering angle
    this.visualSteerAngle = this.steerAngle;
    const wheelNorm =
      maxSteerRad > 1e-4 ? Math.max(-1, Math.min(1, this.steerAngle / maxSteerRad)) : 0;
    this.smoothedSteerInput = damp(this.smoothedSteerInput, wheelNorm, stCfg.interiorWheelK, dt);

    // Reverse / Forward gear selection (brake + throttle > 0.5 never engages reverse)
    let rawThrottle = input.throttle;
    let rawBrake = input.brake;
    this.braking = false;
    const absFwdKmhPre = Math.abs(vLong) * 3.6;

    if (this.gear === -1) {
      if (input.throttle > 0.1 && vLong > -0.4) {
        this.gear = 1;
        this.reverseHoldTimer = 0;
      } else {
        rawThrottle = input.brake;
        rawBrake = input.throttle;
      }
    } else if (
      input.brake > 0.15 &&
      input.throttle <= lcCfg.reverseThrottleLockout &&
      vLong < 0.25
    ) {
      this.reverseHoldTimer += dt;
      if (this.reverseHoldTimer >= dtCfg.reverseHoldSec) {
        this.gear = -1;
        this.reverseHoldTimer = 0;
        rawThrottle = input.brake;
        rawBrake = 0;
      }
    } else {
      this.reverseHoldTimer = 0;
    }

    // Launch Control state machine
    if (this.gear >= 1 && this.launchState === 'idle') {
      if (
        absFwdKmhPre < lcCfg.armMaxSpeedKmh &&
        input.brake >= lcCfg.armBrakeMin &&
        input.throttle >= lcCfg.armThrottleMin
      ) {
        this.launchState = 'armed';
        this.launchTimer = 0;
        this.gear = 1;
        this.reverseHoldTimer = 0;
      }
    } else if (this.launchState === 'armed') {
      if (
        this.gear < 1 ||
        input.throttle < lcCfg.releaseThrottleMin ||
        absFwdKmhPre >= lcCfg.armMaxSpeedKmh + 2.0
      ) {
        this.launchState = 'idle';
      } else if (input.brake < lcCfg.releaseBrakeMax) {
        this.launchState = 'launching';
        this.launchTimer = lcCfg.launchDurationSec;
      }
    } else if (this.launchState === 'launching') {
      this.launchTimer -= dt;
      if (this.launchTimer <= 0 || input.throttle < 0.15 || input.brake > 0.35) {
        this.launchState = 'idle';
        this.launchTimer = 0;
      }
    }

    // Handbrake ramp in (0.15 s) and recovery (0.40 s)
    if (input.handbrake > 0.2) {
      this.handbrakeLevel = Math.min(1, this.handbrakeLevel + dt / stabCfg.handbrakeRampInSec);
    } else {
      this.handbrakeLevel = Math.max(0, this.handbrakeLevel - dt / stabCfg.handbrakeRecoverSec);
    }

    // Smooth pedal ramping (faster throttle ramp k=8 during launch)
    const launchArmed = this.launchState === 'armed';
    const throttleRampUpK =
      this.launchState === 'launching' ? lcCfg.launchThrottleRampK : lcCfg.normalThrottleRampK;
    if (launchArmed) {
      this.smoothedThrottle = 0;
    } else {
      const thrRate = rawThrottle > this.smoothedThrottle ? throttleRampUpK : lcCfg.throttleReleaseK;
      this.smoothedThrottle = damp(this.smoothedThrottle, rawThrottle, thrRate, dt);
      if (this.smoothedThrottle < 0.005 && rawThrottle === 0) this.smoothedThrottle = 0;
    }

    const brkRate = rawBrake > this.smoothedBrake ? brkCfg.applyK : brkCfg.releaseK;
    this.smoothedBrake = damp(this.smoothedBrake, rawBrake, brkRate, dt);
    if (this.smoothedBrake < 0.005 && rawBrake === 0) this.smoothedBrake = 0;

    const throttle = this.smoothedThrottle;
    const brakeForceInput = this.smoothedBrake;
    if (brakeForceInput > 0.08 || this.handbrakeLevel > 0.1 || launchArmed) {
      this.braking = true;
    }

    // 6-speed gearbox & instantaneous wheel-RPM automatic shifting
    const prevRatio = this.gear === -1 ? dtCfg.reverseRatio : spec.gearRatios[Math.max(1, this.gear)];
    const wheelRpm = Math.abs(vLong / spec.wheelRadius) * (60 / (Math.PI * 2));
    const wheelEngineRpm = wheelRpm * Math.abs(prevRatio) * spec.finalDrive;

    if (!launchArmed && this.gear >= 1 && this.shiftCooldown <= 0) {
      if (this.gear < 6 && wheelEngineRpm >= spec.redlineRpm - 250 && vLong > 4) {
        const oldGearRatio = spec.gearRatios[this.gear];
        this.gear++;
        this.shiftCooldown = dtCfg.shiftCooldownSec;
        this.events.upshift = true;
        if (spec.maxBoostPsi > 0 && this.boostPsi > 6) {
          this.events.blowOff = Math.min(1, this.boostPsi / spec.maxBoostPsi);
          this.backfireIntensity = 0.85 + Math.random() * 0.15;
        }
        this.rpm = Math.max(3600, wheelEngineRpm * (spec.gearRatios[this.gear] / oldGearRatio));
      } else if (this.gear > 1 && wheelEngineRpm < spec.downshiftRpm) {
        this.gear--;
        this.shiftCooldown = dtCfg.shiftCooldownSec;
      }
    }

    const activeRatio = this.gear === -1 ? dtCfg.reverseRatio : spec.gearRatios[Math.max(1, this.gear)];
    if (launchArmed) {
      this.launchOscPhase += dt;
      const targetLaunchRpm = spec.launchRpm + Math.sin(this.launchOscPhase * 42) * 55;
      this.rpm = damp(this.rpm, targetLaunchRpm, 14, dt);
    } else {
      const targetEngineRpm = Math.max(
        spec.idleRpm,
        Math.min(
          spec.redlineRpm + 120,
          wheelRpm * Math.abs(activeRatio) * spec.finalDrive + throttle * 450
        )
      );
      this.rpm = damp(this.rpm, targetEngineRpm, 18, dt);
    }

    // Turbo spool & blow-off valve (skipped for NA cars like 911 GT3 RS)
    if (spec.maxBoostPsi > 0) {
      if (launchArmed) {
        this.boostPsi = damp(
          this.boostPsi,
          spec.maxBoostPsi * lcCfg.launchBoostFraction,
          4.5,
          dt
        );
      } else {
        const spoolFactor = Math.max(0, Math.min(1, (this.rpm - 2600) / 3000));
        const boostTarget = throttle * spoolFactor * spec.maxBoostPsi;
        if (this.prevThrottle > 0.55 && throttle < 0.2 && this.boostPsi > 7.5) {
          this.events.blowOff = Math.min(1, this.boostPsi / spec.maxBoostPsi);
          this.backfireIntensity = Math.min(1, 0.45 + (this.boostPsi / spec.maxBoostPsi) * 0.55);
        }
        const spoolSpeed = boostTarget > this.boostPsi ? 2.1 : 8.5;
        this.boostPsi = damp(this.boostPsi, boostTarget, spoolSpeed, dt);
      }
    } else {
      this.boostPsi = 0;
    }
    this.prevThrottle = throttle;

    // Smooth grand-tourer / track-weapon torque curve
    const rpmNorm = Math.max(0, (this.rpm - spec.idleRpm) / (spec.redlineRpm - spec.idleRpm));
    const naTorque =
      spec.naTorqueBase + spec.naTorquePeak * Math.sin(Math.min(1, rpmNorm * 1.1) * Math.PI * 0.72);
    const boostTorque =
      spec.maxBoostPsi > 0 ? (this.boostPsi / spec.maxBoostPsi) * spec.boostTorqueMax : 0;
    const shiftCut = this.shiftCooldown > dtCfg.shiftCutRemainingSec ? dtCfg.shiftCutFactor : 1.0;
    const revLimiter = this.gear === 6 && this.rpm > spec.redlineRpm ? dtCfg.revLimiterFactor : 1.0;
    const engineTorque = launchArmed ? 0 : (naTorque + boostTorque) * throttle * shiftCut * revLimiter;

    const driveSign = this.gear === -1 ? -1 : 1;
    let fEngine =
      ((engineTorque * Math.abs(activeRatio) * spec.finalDrive * dtCfg.drivelineEfficiency) /
        spec.wheelRadius) *
      driveSign;

    // Per-car launch force cap
    if (fEngine > spec.launchForceCap) fEngine = spec.launchForceCap;
    if (this.gear === -1) {
      fEngine *= dtCfg.reverseForceScale;
      if (vLong < -dtCfg.reverseMaxSpeedMs && fEngine < 0) fEngine = 0;
    }

    const [govStart, govEnd] = spec.topSpeedGovernorMs;
    if (vLong > govStart && fEngine > 0) {
      fEngine *= Math.max(0, Math.min(1, (govEnd - vLong) / (govEnd - govStart)));
    }

    // Surface grip & suspension wheel loads
    const surfGrip = surfaceGrip(this.surface, this.weather);
    const grip = surfGrip * spec.gripMult;
    const downforce = spec.downforceCoeff * vLong * vLong;
    const totalLoad = spec.mass * 9.81 + downforce;

    const s0 = this.vehicle.wheelSuspensionLength(0) ?? SUSP_EQ_LEN;
    const s1 = this.vehicle.wheelSuspensionLength(1) ?? SUSP_EQ_LEN;
    const s2 = this.vehicle.wheelSuspensionLength(2) ?? SUSP_EQ_LEN;
    const s3 = this.vehicle.wheelSuspensionLength(3) ?? SUSP_EQ_LEN;
    const sLens0 = s0;
    const sLens1 = s1;
    const sLens2 = s2;
    const sLens3 = s3;

    let groundedCount = 0;
    let loadWeightSum = 0;
    for (let i = 0; i < 4; i++) {
      if (this.vehicle.wheelIsInContact(i)) {
        groundedCount++;
        const sLen = i === 0 ? sLens0 : i === 1 ? sLens1 : i === 2 ? sLens2 : sLens3;
        const comp = Math.max(0.01, SUSP_REST_LEN - sLen);
        this.wheelLoads[i] = comp;
        loadWeightSum += comp;
      } else {
        this.wheelLoads[i] = 0;
      }
    }
    if (loadWeightSum > 1e-4) {
      const inv = totalLoad / loadWeightSum;
      for (let i = 0; i < 4; i++) this.wheelLoads[i] *= inv;
    } else {
      const quarter = totalLoad * 0.25;
      for (let i = 0; i < 4; i++) this.wheelLoads[i] = quarter;
    }

    // Grip & ramped handbrake tuning on Rapier raycast wheels
    const frontSlip = stabCfg.frontFrictionSlip * grip;
    const baseRearSlip = stabCfg.rearFrictionSlip * grip;
    const rearSlip =
      baseRearSlip + (stabCfg.handbrakeRearSlip * grip - baseRearSlip) * this.handbrakeLevel;
    const baseSideStiff = stabCfg.sideFrictionStiffness * grip;
    const rearSideStiff =
      baseSideStiff +
      (stabCfg.handbrakeRearSideStiff * grip - baseSideStiff) * this.handbrakeLevel;

    this.vehicle.setWheelSteering(0, this.steerAngle);
    this.vehicle.setWheelSteering(1, this.steerAngle);

    // Slight AWD bias (15/15/35/35) with Traction Control limiting each wheel to grip * load
    this.wheelForces[0] = fEngine * dtCfg.driveSplitFrontPerWheel;
    this.wheelForces[1] = fEngine * dtCfg.driveSplitFrontPerWheel;
    this.wheelForces[2] = fEngine * dtCfg.driveSplitRearPerWheel;
    this.wheelForces[3] = fEngine * dtCfg.driveSplitRearPerWheel;

    if (this.assistsEnabled && this.gear >= 1 && fEngine > 0 && !launchArmed) {
      const launchFrac =
        this.launchState === 'launching'
          ? Math.max(0, Math.min(1, this.launchTimer / lcCfg.launchDurationSec))
          : 0;
      const tcAllowance =
        tcCfg.baseGripAllowance +
        (tcCfg.launchGripAllowance - tcCfg.baseGripAllowance) * launchFrac;
      const latFactor = Math.cos(Math.min(1.05, Math.abs(this.slipAngle) * tcCfg.cornerSlipScale));
      for (let i = 0; i < 4; i++) {
        const maxWheelF = grip * tcAllowance * latFactor * this.wheelLoads[i];
        if (this.wheelForces[i] > maxWheelF) {
          this.wheelForces[i] = maxWheelF;
          this.tcActive = true;
        }
      }
      fEngine =
        this.wheelForces[0] + this.wheelForces[1] + this.wheelForces[2] + this.wheelForces[3];
    }

    for (let i = 0; i < 4; i++) {
      this.vehicle.setWheelEngineForce(i, this.wheelForces[i]);
    }

    // Grip-scaled CoM braking force + simple ABS pulse to prevent lockup
    const rawBrakeCoM =
      brakeForceInput * brkCfg.baseCoMBrakeN * surfGrip * Math.min(1, Math.abs(vLong) / 0.8);
    const latUsage = Math.min(
      0.75,
      Math.abs(this.slipAngle) * 2.0 + Math.abs(this.steerAngle) * Math.min(1, Math.abs(vLong) / 22)
    );
    const availBrakeForce = grip * totalLoad * Math.sqrt(Math.max(0.25, 1 - latUsage * latUsage));
    let effectiveBrakeCoM = rawBrakeCoM;
    let wheelBrakePulse = 1.0;

    if (
      !launchArmed &&
      brakeForceInput > brkCfg.absBrakeThreshold &&
      absFwdKmhPre > brkCfg.absMinSpeedKmh &&
      this.handbrakeLevel < 0.1 &&
      (rawBrakeCoM > availBrakeForce * 0.92 || surfGrip < 0.92)
    ) {
      this.absPhase += dt * brkCfg.absPulseHz;
      wheelBrakePulse =
        brkCfg.absWheelPulseMin +
        (1 - brkCfg.absWheelPulseMin) * (0.5 + 0.5 * Math.sin(this.absPhase * Math.PI * 2));
      effectiveBrakeCoM = Math.min(rawBrakeCoM, availBrakeForce * 0.96);
      this.absActive = true;
    }

    // Calibrated wheel brake (prevents Rapier 0.21 runaway nose-dive / stoppie!)
    const stopHold =
      Math.abs(vLong) < 0.30 && rawThrottle < 0.05 && rawBrake < 0.05 ? brkCfg.stopHoldBrake : 0;
    const frontBrake = launchArmed
      ? brkCfg.parkBrake
      : brakeForceInput * brkCfg.frontWheelBrake * wheelBrakePulse + stopHold;
    const rearBrake = launchArmed
      ? brkCfg.parkBrake
      : brakeForceInput * brkCfg.rearWheelBrake * wheelBrakePulse +
        this.handbrakeLevel * stabCfg.handbrakeRearBrake +
        stopHold;
    this.vehicle.setWheelBrake(0, frontBrake);
    this.vehicle.setWheelBrake(1, frontBrake);
    this.vehicle.setWheelBrake(2, rearBrake);
    this.vehicle.setWheelBrake(3, rearBrake);

    for (let i = 0; i < 4; i++) {
      this.vehicle.setWheelFrictionSlip(i, i < 2 ? frontSlip : rearSlip);
      this.vehicle.setWheelSideFrictionStiffness(i, i < 2 ? baseSideStiff : rearSideStiff);
    }

    // Aero drag + rolling resistance + grip-scaled CoM braking force + downforce
    const aeroDrag = dragCfg.aeroCoeff * vLong * Math.abs(vLong);
    const rollingBase =
      this.surface === 'offroad'
        ? dragCfg.rollingOffroadN
        : this.surface === 'gravel_shoulder'
          ? dragCfg.rollingGravelN
          : dragCfg.rollingTarmacN;
    const rolling = rollingBase * Math.tanh(vLong * 2.5);
    const totalDrag = aeroDrag + rolling;
    const fBrakeCoM =
      !launchArmed && Math.abs(vLong) > 0.05 ? -Math.sign(vLong) * effectiveBrakeCoM : 0;
    const longResist = totalDrag - fBrakeCoM;

    this.chassisBody.resetForces(true);
    this.tmpVec.x = -this.fwd.x * longResist - this.up.x * downforce;
    this.tmpVec.y = -this.fwd.y * longResist - this.up.y * downforce;
    this.tmpVec.z = -this.fwd.z * longResist - this.up.z * downforce;
    this.chassisBody.addForce(this.tmpVec, true);

    // Anti-roll bars (lateral) + Anti-pitch stabilizer + Yaw assist (off during handbrake)
    const arbTorque = (s0 - s1) * 9500 + (s2 - s3) * 8500;
    const frontSusp = (s0 + s1) * 0.5;
    const rearSusp = (s2 + s3) * 0.5;
    const wBefore = this.chassisBody.angvel();
    const wPitch = wBefore.x * this.left.x + wBefore.y * this.left.y + wBefore.z * this.left.z;
    const pitchTorque = (frontSusp - rearSusp) * 14000 - wPitch * 1800;

    let yawTorque = 0;
    const yaCfg = stabCfg.yawAssist;
    if (
      this.assistsEnabled &&
      this.handbrakeLevel < 0.05 &&
      Math.abs(vLong) > yaCfg.minSpeedMs &&
      groundedCount >= 2
    ) {
      const rKin = (vLong * Math.tan(this.steerAngle)) / spec.wheelbase;
      const rMax = (grip * 9.81 * yaCfg.maxGripLatGScale) / Math.max(1.0, Math.abs(vLong));
      const rTarget = Math.max(-rMax, Math.min(rMax, rKin));
      const wYaw = wBefore.x * this.up.x + wBefore.y * this.up.y + wBefore.z * this.up.z;
      const yawErr = rTarget - wYaw;
      const excessOrOpp =
        Math.abs(wYaw) > Math.abs(rTarget) ||
        (wYaw !== 0 && rTarget !== 0 && Math.sign(wYaw) !== Math.sign(rTarget));
      const gain = excessOrOpp ? yaCfg.dampGain : yaCfg.trackGain;
      const maxYawTorque = grip * spec.mass * 9.81 * spec.wheelbase * yaCfg.maxTorqueGripFactor;
      yawTorque = Math.max(-maxYawTorque, Math.min(maxYawTorque, yawErr * gain));
    }

    this.chassisBody.resetTorques(true);
    this.tmpVec.x = this.fwd.x * arbTorque + this.left.x * pitchTorque + this.up.x * yawTorque;
    this.tmpVec.y = this.fwd.y * arbTorque + this.left.y * pitchTorque + this.up.y * yawTorque;
    this.tmpVec.z = this.fwd.z * arbTorque + this.left.z * pitchTorque + this.up.z * yawTorque;
    this.chassisBody.addTorque(this.tmpVec, true);

    // Blended low-speed lateral creep suppression (smoothstep from 10 to 25 km/h, no hard step)
    if (absFwdKmhPre < stabCfg.lowSpeedLatKillMaxKmh && this.handbrakeLevel < 0.1 && groundedCount > 0) {
      const t = Math.max(
        0,
        Math.min(
          1,
          (absFwdKmhPre - stabCfg.lowSpeedLatKillMinKmh) /
            (stabCfg.lowSpeedLatKillMaxKmh - stabCfg.lowSpeedLatKillMinKmh)
        )
      );
      const blend = 1 - t * t * (3 - 2 * t);
      const dampScale = Math.exp(-stabCfg.lowSpeedLatKillRate * blend * dt);
      const newVLat = vLat * dampScale;
      const dvLat = newVLat - vLat;
      this.tmpVec.x = vBefore.x + this.left.x * dvLat;
      this.tmpVec.y = vBefore.y + this.left.y * dvLat;
      this.tmpVec.z = vBefore.z + this.left.z * dvLat;
      this.chassisBody.setLinvel(this.tmpVec, true);
    }

    // Step Rapier vehicle controller & physics world
    this.vehicle.updateVehicle(dt);
    this.rapier.world.step();

    // Read back pose, velocities & per-wheel suspension travel
    const tAfter = this.chassisBody.translation();
    const rAfter = this.chassisBody.rotation();
    const vAfter = this.chassisBody.linvel();
    const wAfter = this.chassisBody.angvel();

    if (
      !Number.isFinite(tAfter.x) ||
      !Number.isFinite(tAfter.y) ||
      !Number.isFinite(tAfter.z) ||
      !Number.isFinite(vAfter.x) ||
      !Number.isFinite(vAfter.y) ||
      !Number.isFinite(vAfter.z) ||
      !Number.isFinite(rAfter.w)
    ) {
      this.nanGuardTriggered = true;
      this.resetToRoad();
      return;
    }

    this.quaternion.set(rAfter.x, rAfter.y, rAfter.z, rAfter.w).normalize();
    this.updateBasisFromQuat();
    this.position.set(
      tAfter.x - this.up.x * CHASSIS_COM_Y,
      tAfter.y - this.up.y * CHASSIS_COM_Y,
      tAfter.z - this.up.z * CHASSIS_COM_Y
    );
    this.velocity.set(vAfter.x, vAfter.y, vAfter.z);
    this.yawRate = wAfter.y;

    for (let i = 0; i < 4; i++) {
      const sLen = this.vehicle.wheelSuspensionLength(i);
      const offset = sLen !== null ? SUSP_EQ_LEN - sLen : 0;
      this.wheelOffsetsY[i] = Math.max(-0.14, Math.min(0.14, offset));
    }

    // Guard against falling off the world or driving behind start line outside station
    if (this.position.y < q.roadY - 12 && !inStation) {
      this.resetToRoad();
      return;
    }
    if (!inStation && this.s < -12) {
      const st = this.track.getSampleAtS(-10);
      const yaw = Math.atan2(st.tangent.x, st.tangent.z);
      this.teleportBody(st.pos.x, st.pos.y + 0.06, st.pos.z, yaw);
      this.colliding = true;
    }

    // Detect actual wall contacts (ignore broadphase-only AABB overlaps with long wall trimeshes!)
    this.colliding = false;
    this.rapier.world.contactPairsWith(this.chassisCollider, (other) => {
      if (!this.rapier.wallColliderHandles.has(other.handle)) return;
      this.rapier.world.contactPair(this.chassisCollider, other, (manifold) => {
        if (manifold.numContacts() > 0) {
          this.colliding = true;
        }
      });
    });

    const finalVLong =
      this.velocity.x * this.fwd.x +
      this.velocity.y * this.fwd.y +
      this.velocity.z * this.fwd.z;
    const finalVLat =
      this.velocity.x * this.left.x +
      this.velocity.y * this.left.y +
      this.velocity.z * this.left.z;
    const finalSpeedMs = Math.hypot(finalVLong, finalVLat);
    if (this.colliding && this.prevSpeedMs - finalSpeedMs > 1.2) {
      this.events.wallHit = Math.min(1, (this.prevSpeedMs - finalSpeedMs) / 10);
    }
    this.prevSpeedMs = finalSpeedMs;

    // Wheel spin = actual post-collision distance travelled along heading / tyre radius
    const distAlongHeading =
      (tAfter.x - stepStartX) * this.fwd.x +
      (tAfter.z - stepStartZ) * this.fwd.z;
    this.wheelSpin += distAlongHeading / spec.wheelRadius;

    // Single source of truth speedometer: non-negative forward speed x 3.6, lightly smoothed
    const rawFwdKmh = Math.max(0, finalVLong) * 3.6;
    this.displaySpeedKmh = damp(this.displaySpeedKmh, rawFwdKmh, 14, dt);
    if (this.displaySpeedKmh < 0.15 && rawFwdKmh < 0.15) this.displaySpeedKmh = 0;

    // Slope gravity diagnostic
    const slopeGravity = -spec.mass * 9.81 * this.fwd.y;

    const dbg = this.debugStats;
    dbg.throttle = throttle;
    dbg.brake = brakeForceInput;
    dbg.steerInput = this.smoothedSteerInput;
    dbg.visualSteerDeg = this.visualSteerAngle / DEG2RAD;
    dbg.gear = this.gear;
    dbg.rpm = this.rpm;
    dbg.boostPsi = this.boostPsi;
    dbg.engineForceN = fEngine;
    dbg.aeroDragN = aeroDrag;
    dbg.rollingDragN = rolling;
    dbg.slopeForceN = slopeGravity;
    dbg.totalDragN = totalDrag;
    dbg.vLongMs = finalVLong;
    dbg.vLatMs = finalVLat;
    dbg.speedKmh = this.displaySpeedKmh;
    dbg.surface = this.surface;
    dbg.colliding = this.colliding;
    dbg.nanGuardTriggered = this.nanGuardTriggered;
    dbg.tcEnabled = this.assistsEnabled;
    dbg.tcActive = this.tcActive;
    dbg.absActive = this.absActive;
    dbg.launchState = this.launchState;

    // Slip & drift metrics
    this.slipAngle =
      rawFwdKmh > 15 ? Math.atan2(finalVLat, Math.max(2.0, Math.abs(finalVLong))) : 0;
    const absSlipDeg = Math.abs(this.slipAngle) * (180 / Math.PI);
    const wheelSlipExtra = this.handbrakeLevel > 0.2 && rawFwdKmh > 15 ? 0.65 : 0;
    const rawSlip = Math.max(0, Math.min(1, (absSlipDeg - 6) / 28 + wheelSlipExtra));
    this.slipIntensity = damp(this.slipIntensity, rawSlip, 10, dt);

    this.drifting =
      this.displaySpeedKmh > 26 &&
      (absSlipDeg > 11 || (this.handbrakeLevel > 0.2 && absSlipDeg > 6));
    if (this.drifting) {
      this.driftDistanceM += Math.max(0, finalVLong) * dt;
      if (this.driftDistanceM > this.longestDriftM) {
        this.longestDriftM = this.driftDistanceM;
      }
    } else if (this.driftDistanceM > 0) {
      this.driftDistanceM = Math.max(0, this.driftDistanceM - dt * 10);
    }

    if (rawFwdKmh > this.topSpeedKmh) {
      this.topSpeedKmh = rawFwdKmh;
    }
  }

  getInterpolatedPose(alpha: number, out: InterpolatedPose): InterpolatedPose {
    const a = alpha < 0 ? 0 : alpha > 1 ? 1 : alpha;
    out.position.lerpVectors(this.prevPosition, this.position, a);
    out.quaternion.slerpQuaternions(this.prevQuaternion, this.quaternion, a);
    out.suspPitch = 0;
    out.suspRoll = 0;
    out.heave = 0;
    out.wheelSpin = this.prevWheelSpin + (this.wheelSpin - this.prevWheelSpin) * a;
    out.steerAngle = this.prevSteerAngle + (this.steerAngle - this.prevSteerAngle) * a;
    out.visualSteerAngle =
      this.prevVisualSteerAngle + (this.visualSteerAngle - this.prevVisualSteerAngle) * a;
    for (let i = 0; i < 4; i++) {
      out.wheelOffsetsY[i] =
        this.prevWheelOffsetsY[i] + (this.wheelOffsetsY[i] - this.prevWheelOffsetsY[i]) * a;
    }
    return out;
  }

  getDebugStats(): PhysicsDebugStats {
    return this.debugStats;
  }

  getTelemetry(): VehicleTelemetry {
    const vLong =
      this.velocity.x * this.fwd.x +
      this.velocity.y * this.fwd.y +
      this.velocity.z * this.fwd.z;
    const out = this.telemetryOut;
    out.speedMs = Math.max(0, vLong);
    out.speedKmh = this.displaySpeedKmh;
    out.rpm = this.rpm;
    out.redlineRpm = this.activeSpec.redlineRpm;
    out.gear = this.gear;
    out.boostPsi = this.boostPsi;
    out.maxBoostPsi = this.activeSpec.maxBoostPsi;
    out.steerAngle = this.steerAngle;
    out.visualSteerAngle = this.visualSteerAngle;
    out.steerInput = this.smoothedSteerInput;
    out.wheelSpin = this.wheelSpin;
    out.slipAngle = this.slipAngle;
    out.slipIntensity = this.slipIntensity;
    out.drifting = this.drifting;
    out.driftDistanceM = this.driftDistanceM;
    out.surface = this.surface;
    out.braking = this.braking;
    out.headlightsOn = this.headlightsOn;
    out.backfireIntensity = this.backfireIntensity;
    out.tcEnabled = this.assistsEnabled;
    out.tcActive = this.tcActive;
    out.absActive = this.absActive;
    out.launchState = this.launchState;
    out.s = this.s;
    out.progress = Math.max(0, Math.min(1, this.s / this.track.totalLength));
    out.lateralOffset = this.lateralOffset;
    out.yaw = this.yaw;
    out.pitch = this.pitch;
    out.roll = this.roll;
    out.heave = this.heave;
    out.offroadWarning = this.offroadWarning;
    const qt = this.track.samples[this.sampleIndex];
    out.zone = qt ? qt.zone : 'forest';
    out.inTunnel = qt ? qt.isTunnel : false;
    return out;
  }

  dispose(): void {
    this.rapier.dispose();
  }
}
