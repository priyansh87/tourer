import type { CarId } from '../types';

export interface CarDrivingTuning {
  launchForceCap: number;
  launchRpm: number;
  downshiftRpm: number;
}

/**
 * Single source of truth for all driving, steering, stability, launch control,
 * traction control, braking, ABS, and drivetrain tuning parameters.
 * Fixed physics simulation rate: 120 Hz.
 */
export const DRIVING_TUNING = {
  fixedDt: 1 / 120,

  steering: {
    lowSpeedMaxDeg: 26.0,
    highSpeedMaxDeg: 6.4,
    speedCurveMinMs: 2.5,
    speedCurveSpanMs: 52.0,
    // Keyboard raw -1/0/+1 smoothed once inside VehiclePhysics
    keyboardTurnInK: 5.5,
    keyboardReturnK: 9.0,
    keyboardCounterSteerK: 10.0,
    // Gamepad analog stick with deadzone + expo curve
    gamepadDeadzone: 0.09,
    gamepadExpo: 1.5,
    gamepadTurnInK: 16.0,
    gamepadReturnK: 18.0,
    interiorWheelK: 12.0,
  },

  stability: {
    // Rear grip bias keeps both cars planted and predictable
    frontFrictionSlip: 2.45,
    rearFrictionSlip: 2.65,
    sideFrictionStiffness: 1.45,
    // Handbrake ramps in over 0.15 s, recovers over 0.40 s
    handbrakeRampInSec: 0.15,
    handbrakeRecoverSec: 0.40,
    handbrakeRearSlip: 0.70,
    handbrakeRearSideStiff: 0.75,
    handbrakeRearBrake: 65,
    // Smoothstep blend for low-speed lateral creep kill (no hard step)
    lowSpeedLatKillMinKmh: 10.0,
    lowSpeedLatKillMaxKmh: 25.0,
    lowSpeedLatKillRate: 26.0,
    // Yaw-rate assist toward v*tan(steer)/wheelbase, limited by available grip
    yawAssist: {
      minSpeedMs: 4.0,
      dampGain: 5200,
      trackGain: 2800,
      maxGripLatGScale: 1.02,
      maxTorqueGripFactor: 0.24,
    },
  },

  braking: {
    baseCoMBrakeN: 13500, // Scaled by surfaceGrip
    frontWheelBrake: 32,
    rearWheelBrake: 26,
    stopHoldBrake: 22,
    parkBrake: 140,
    applyK: 9.0,
    releaseK: 14.0,
    absMinSpeedKmh: 8.0,
    absBrakeThreshold: 0.15,
    absPulseHz: 14.0,
    absWheelPulseMin: 0.72,
  },

  launchControl: {
    armMaxSpeedKmh: 2.0,
    armThrottleMin: 0.5,
    armBrakeMin: 0.3,
    releaseBrakeMax: 0.15,
    releaseThrottleMin: 0.3,
    launchDurationSec: 2.5,
    launchThrottleRampK: 8.0,
    normalThrottleRampK: 4.2,
    throttleReleaseK: 10.0,
    launchBoostFraction: 0.65,
    reverseThrottleLockout: 0.5,
  },

  tractionControl: {
    launchGripAllowance: 1.06,
    baseGripAllowance: 0.96,
    cornerSlipScale: 2.2,
  },

  drivetrain: {
    driveSplitFrontPerWheel: 0.15,
    driveSplitRearPerWheel: 0.35,
    reverseRatio: -3.45,
    reverseForceScale: 0.42,
    reverseMaxSpeedMs: 11.0,
    reverseHoldSec: 0.28,
    shiftCooldownSec: 0.22,
    shiftCutRemainingSec: 0.12,
    shiftCutFactor: 0.35,
    revLimiterFactor: 0.15,
    drivelineEfficiency: 0.92,
  },

  drag: {
    aeroCoeff: 0.36,
    rollingTarmacN: 200,
    rollingGravelN: 460,
    rollingOffroadN: 1050,
  },

  cars: {
    db12: {
      launchForceCap: 12500,
      launchRpm: 4000,
      downshiftRpm: 2600,
    },
    gt3rs: {
      launchForceCap: 13000,
      launchRpm: 6000,
      downshiftRpm: 4500,
    },
    huracan: {
      launchForceCap: 13200,
      launchRpm: 5500,
      downshiftRpm: 4200,
    },
  } satisfies Record<CarId, CarDrivingTuning>,
} as const;
