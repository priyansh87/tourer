import type { CarId } from '../types';
import { DRIVING_TUNING } from './drivingTuning';

export interface CarPaintOption {
  name: string;
  swatch: string;
  hex: number | null; // null = factory original texture/color
}

export interface CarSpec {
  id: CarId;
  make: string;
  name: string;
  shortName: string;
  year: number;
  piClass: 'S1' | 'S2';
  piScore: number;
  drivetrain: string;
  engineLabel: string;
  powerHp: number;
  weightKg: number;
  zeroToHundred: string;
  topSpeedLabel: string;
  stats: {
    speed: number;
    handling: number;
    accel: number;
    braking: number;
  };
  modelFile: string;
  targetLengthM: number;
  // Dimensions matching Rapier vehicle controller & tyre effects
  wheelRadius: number;
  wheelbase: number;
  frontTrack: number;
  rearTrack: number;
  frontAxleZ: number;
  rearAxleZ: number;
  // Interior camera & cluster anchor positions (car local space, +Z fwd, +X left, +Y up)
  driverCam: readonly [number, number, number];
  dashcam: readonly [number, number, number];
  clusterPos: readonly [number, number, number];
  clusterSize: readonly [number, number];
  // Wheel, caliper, disc & steering setup
  wheelDefs: ReadonlyArray<{
    name: string;
    pattern: RegExp;
    isFront: boolean;
    caliperName: string;
    caliperPattern: RegExp;
    discPattern?: RegExp;
  }>;
  steeringMode: 'extract_db12' | 'node';
  steeringNodePattern?: RegExp;
  steeringPivotPos?: readonly [number, number, number];
  steeringTiltX: number;
  // Physics tuning
  mass: number;
  redlineRpm: number;
  idleRpm: number;
  launchRpm: number;
  downshiftRpm: number;
  maxBoostPsi: number; // 0 = naturally aspirated
  gearRatios: readonly number[];
  finalDrive: number;
  naTorqueBase: number;
  naTorquePeak: number;
  boostTorqueMax: number;
  launchForceCap: number;
  downforceCoeff: number;
  gripMult: number;
  topSpeedGovernorMs: readonly [number, number];
  // Paint options
  paints: readonly CarPaintOption[];
  // Material regex matchers
  paintMatPattern: RegExp;
  windowMatPattern: RegExp;
  headLensMatPattern: RegExp;
  rimMatPattern: RegExp;
}

export const CAR_CATALOG: Record<CarId, CarSpec> = {
  db12: {
    id: 'db12',
    make: 'Aston Martin',
    name: '2024 Aston Martin DB12',
    shortName: 'DB12',
    year: 2024,
    piClass: 'S1',
    piScore: 878,
    drivetrain: 'RWD · 4.0L V8 Twin-Turbo',
    engineLabel: '4.0L TT V8',
    powerHp: 671,
    weightKg: 1480,
    zeroToHundred: '3.6 s',
    topSpeedLabel: '250 km/h',
    stats: {
      speed: 8.8,
      handling: 8.4,
      accel: 8.5,
      braking: 8.6,
    },
    modelFile: 'models/car.glb',
    targetLengthM: 4.80,
    wheelRadius: 0.371,
    wheelbase: 2.847,
    frontTrack: 1.696,
    rearTrack: 1.684,
    frontAxleZ: 1.452,
    rearAxleZ: -1.395,
    driverCam: [0.386, 1.065, -0.34],
    dashcam: [0.0, 1.11, 0.36],
    clusterPos: [0.386, 0.895, 0.352],
    clusterSize: [0.25, 0.092],
    wheelDefs: [
      {
        name: '3DWheel Front L',
        pattern: /3DWheel[ _]Front[ _]L/i,
        isFront: true,
        caliperName: 'Calliper Front L_02',
        caliperPattern: /Calliper[ _]Front[ _]L/i,
      },
      {
        name: '3DWheel Front R',
        pattern: /3DWheel[ _]Front[ _]R/i,
        isFront: true,
        caliperName: 'Calliper Front R_03',
        caliperPattern: /Calliper[ _]Front[ _]R/i,
      },
      {
        name: '3DWheel Rear L',
        pattern: /3DWheel[ _]Rear[ _]L/i,
        isFront: false,
        caliperName: 'Calliper Rear L_04',
        caliperPattern: /Calliper[ _]Rear[ _]L/i,
      },
      {
        name: '3DWheel Rear R',
        pattern: /3DWheel[ _]Rear[ _]R/i,
        isFront: false,
        caliperName: 'Calliper Rear R_05',
        caliperPattern: /Calliper[ _]Rear[ _]R/i,
      },
    ],
    steeringMode: 'extract_db12',
    steeringTiltX: 0.234,
    mass: 1480,
    redlineRpm: 7400,
    idleRpm: 900,
    launchRpm: DRIVING_TUNING.cars.db12.launchRpm,
    downshiftRpm: DRIVING_TUNING.cars.db12.downshiftRpm,
    maxBoostPsi: 18.0,
    gearRatios: [0, 3.58, 2.46, 1.84, 1.44, 1.18, 0.96],
    finalDrive: 3.42,
    naTorqueBase: 180,
    naTorquePeak: 130,
    boostTorqueMax: 215,
    launchForceCap: DRIVING_TUNING.cars.db12.launchForceCap,
    downforceCoeff: 0.28,
    gripMult: 1.0,
    topSpeedGovernorMs: [68.5, 70.5],
    paints: [
      { name: 'Iridescent Green', swatch: '#1c4d3e', hex: null },
      { name: 'Obsidian Black', swatch: '#111419', hex: 0x101318 },
      { name: 'Silver Birch', swatch: '#9aa4ae', hex: 0x9aa4ae },
      { name: 'Crimson Red', swatch: '#8b1620', hex: 0x8b1620 },
      { name: 'Midnight Blue', swatch: '#142d4c', hex: 0x142d4c },
    ],
    paintMatPattern: /Paint_Material/i,
    windowMatPattern: /Window_Material/i,
    headLensMatPattern: /light_glass/i,
    rimMatPattern: /Wheel1A_Material/i,
  },

  gt3rs: {
    id: 'gt3rs',
    make: 'Porsche',
    name: 'Porsche 911 GT3 RS Weissach',
    shortName: '911 GT3 RS',
    year: 2023,
    piClass: 'S2',
    piScore: 924,
    drivetrain: 'RWD · 4.0L Flat-6 NA',
    engineLabel: '4.0L NA F6',
    powerHp: 518,
    weightKg: 1450,
    zeroToHundred: '3.2 s',
    topSpeedLabel: '258 km/h',
    stats: {
      speed: 9.1,
      handling: 9.7,
      accel: 8.9,
      braking: 9.5,
    },
    modelFile: 'models/porsche-gt3rs.glb',
    targetLengthM: 4.572,
    wheelRadius: 0.342,
    wheelbase: 2.458,
    frontTrack: 1.612,
    rearTrack: 1.580,
    frontAxleZ: 1.258,
    rearAxleZ: -1.200,
    driverCam: [0.340, 0.990, -0.22],
    dashcam: [0.0, 1.040, 0.44],
    clusterPos: [0.340, 0.785, 0.482],
    clusterSize: [0.22, 0.082],
    wheelDefs: [
      {
        name: 'WHEEL_LF_160',
        pattern: /^WHEEL_LF/i,
        isFront: true,
        caliperName: 'SUSP_LF_173',
        caliperPattern: /^SUSP_LF/i,
        discPattern: /^DISC_LF/i,
      },
      {
        name: 'WHEEL_RF_189',
        pattern: /^WHEEL_RF/i,
        isFront: true,
        caliperName: 'SUSP_RF_171',
        caliperPattern: /^SUSP_RF/i,
        discPattern: /^DISC_RF/i,
      },
      {
        name: 'WHEEL_LR_169',
        pattern: /^WHEEL_LR/i,
        isFront: false,
        caliperName: 'SUSP_LR_182',
        caliperPattern: /^SUSP_LR/i,
        discPattern: /^DISC_LR/i,
      },
      {
        name: 'WHEEL_RR_180',
        pattern: /^WHEEL_RR/i,
        isFront: false,
        caliperName: 'SUSP_RR_162',
        caliperPattern: /^SUSP_RR/i,
        discPattern: /^DISC_RR/i,
      },
    ],
    steeringMode: 'node',
    steeringNodePattern: /^STEER_HR/i,
    steeringPivotPos: [0.340, 0.738, 0.275],
    steeringTiltX: 0.26,
    mass: 1450,
    redlineRpm: 9000,
    idleRpm: 1050,
    launchRpm: DRIVING_TUNING.cars.gt3rs.launchRpm,
    downshiftRpm: DRIVING_TUNING.cars.gt3rs.downshiftRpm,
    maxBoostPsi: 0,
    gearRatios: [0, 3.75, 2.58, 1.94, 1.52, 1.24, 1.02],
    finalDrive: 3.68,
    naTorqueBase: 235,
    naTorquePeak: 245,
    boostTorqueMax: 0,
    launchForceCap: DRIVING_TUNING.cars.gt3rs.launchForceCap,
    downforceCoeff: 0.56,
    gripMult: 1.14,
    topSpeedGovernorMs: [70.5, 72.5],
    paints: [
      { name: 'Weissach Red', swatch: '#991b1f', hex: null },
      { name: 'GT Silver', swatch: '#aeb5bd', hex: 0xaeb5bd },
      { name: 'Shark Blue', swatch: '#1166b8', hex: 0x1166b8 },
      { name: 'Acid Green', swatch: '#76b81d', hex: 0x76b81d },
      { name: 'Stealth Black', swatch: '#121418', hex: 0x121418 },
      { name: 'Chalk White', swatch: '#cfd3d4', hex: 0xcfd3d4 },
    ],
    paintMatPattern: /CarPaint_flake|ext_Body_Paint/i,
    windowMatPattern: /EXT_GLASS$|EXT_WINDOW|INT_WINDOW|INT_GLASS$/i,
    headLensMatPattern: /EXT_GLASS_NM/i,
    rimMatPattern: /EXT_RIM_CHROME|ext_Wheel_paint/i,
  },

  huracan: {
    id: 'huracan',
    make: 'Lamborghini',
    name: 'Lamborghini Huracán LP 610-4',
    shortName: 'Huracán',
    year: 2022,
    piClass: 'S2',
    piScore: 912,
    drivetrain: 'AWD · 5.2L V10 NA',
    engineLabel: '5.2L NA V10',
    powerHp: 602,
    weightKg: 1422,
    zeroToHundred: '3.2 s',
    topSpeedLabel: '264 km/h',
    stats: {
      speed: 9.3,
      handling: 9.2,
      accel: 9.4,
      braking: 9.1,
    },
    modelFile: 'models/lamborghini-huracan.glb',
    targetLengthM: 4.52,
    wheelRadius: 0.335,
    wheelbase: 2.640,
    frontTrack: 1.705,
    rearTrack: 1.628,
    frontAxleZ: 1.175,
    rearAxleZ: -1.465,
    driverCam: [0.369, 0.945, -0.22],
    dashcam: [0.0, 1.005, 0.42],
    clusterPos: [0.369, 0.775, 0.445],
    clusterSize: [0.22, 0.082],
    wheelDefs: [
      {
        name: 'HURACAN_WHEEL_LF',
        pattern: /^HURACAN_WHEEL_LF$/i,
        isFront: true,
        caliperName: '',
        caliperPattern: /^__NONE__$/,
      },
      {
        name: 'HURACAN_WHEEL_RF',
        pattern: /^HURACAN_WHEEL_RF$/i,
        isFront: true,
        caliperName: '',
        caliperPattern: /^__NONE__$/,
      },
      {
        name: 'HURACAN_WHEEL_LR',
        pattern: /^HURACAN_WHEEL_LR$/i,
        isFront: false,
        caliperName: '',
        caliperPattern: /^__NONE__$/,
      },
      {
        name: 'HURACAN_WHEEL_RR',
        pattern: /^HURACAN_WHEEL_RR$/i,
        isFront: false,
        caliperName: '',
        caliperPattern: /^__NONE__$/,
      },
    ],
    steeringMode: 'node',
    steeringNodePattern: /^HURACAN_STEER$/i,
    steeringPivotPos: [0.369, 0.689, 0.316],
    steeringTiltX: 0.24,
    mass: 1422,
    redlineRpm: 8500,
    idleRpm: 950,
    launchRpm: DRIVING_TUNING.cars.huracan.launchRpm,
    downshiftRpm: DRIVING_TUNING.cars.huracan.downshiftRpm,
    maxBoostPsi: 0,
    gearRatios: [0, 3.62, 2.48, 1.86, 1.46, 1.19, 0.97],
    finalDrive: 3.55,
    naTorqueBase: 255,
    naTorquePeak: 240,
    boostTorqueMax: 0,
    launchForceCap: DRIVING_TUNING.cars.huracan.launchForceCap,
    downforceCoeff: 0.44,
    gripMult: 1.09,
    topSpeedGovernorMs: [72.0, 74.0],
    paints: [
      { name: 'Factory Spec', swatch: '#d97706', hex: null },
      { name: 'Verde Mantis', swatch: '#5cb82e', hex: 0x5cb82e },
      { name: 'Arancio Borealis', swatch: '#e65c14', hex: 0xe65c14 },
      { name: 'Giallo Inti', swatch: '#e6b800', hex: 0xe6b800 },
      { name: 'Nero Noctis', swatch: '#121418', hex: 0x121418 },
      { name: 'Grigio Lynx', swatch: '#646b73', hex: 0x646b73 },
    ],
    paintMatPattern: /Paint1Mtl/i,
    windowMatPattern: /Meshpart11Mtl/i,
    headLensMatPattern: /Meshpart30Mtl/i,
    rimMatPattern: /Meshpart14Mtl/i,
  },
};

export const CAR_LIST: readonly CarSpec[] = [CAR_CATALOG.db12, CAR_CATALOG.gt3rs, CAR_CATALOG.huracan];
