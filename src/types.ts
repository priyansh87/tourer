export type CarId = 'db12' | 'gt3rs';
export type GameMode = 'stage' | 'tourer';
export type WeatherPreset = 'monsoon' | 'morning' | 'golden' | 'snow' | 'night';
export type QualityPreset = 'low' | 'medium' | 'high';
export type CameraMode = 'orbit' | 'chase' | 'close' | 'driver' | 'dashcam' | 'hood';
export type RouteZoneId = 'forest' | 'village' | 'hairpins' | 'tunnel' | 'snow';
export type GameState = 'brand' | 'title' | 'intro' | 'countdown' | 'driving' | 'paused' | 'finished';

export type SurfaceType =
  | 'tarmac'
  | 'wet_tarmac'
  | 'gravel_shoulder'
  | 'snow_shoulder'
  | 'offroad';

export interface PaceNote {
  id: number;
  triggerS: number;
  cornerS: number;
  endS: number;
  direction: 'left' | 'right' | 'crest' | 'hazard';
  severity: 1 | 2 | 3 | 4 | 5 | 6 | 'hairpin';
  label: string;
  modifier?: 'TIGHTENS' | 'OPENS' | 'WET' | 'CAUTION';
}

export interface StageRecord {
  totalTime: number;
  sectors: number[];
  topSpeedKmh: number;
  longestDriftM: number;
  weather: WeatherPreset;
  carId?: CarId;
}

export interface InputState {
  throttle: number; // 0..1
  brake: number; // 0..1
  steer: number; // -1 (right) .. +1 (left)
  handbrake: number; // 0..1
  horn: boolean;
  cameraPressed: boolean;
  resetPressed: boolean;
  headlightsPressed: boolean;
  mutePressed: boolean;
  pausePressed: boolean;
  debugPressed: boolean;
  tcTogglePressed: boolean;
  usingGamepad: boolean;
}

export interface PhysicsDebugStats {
  throttle: number;
  brake: number;
  steerInput: number;
  visualSteerDeg: number;
  gear: number;
  rpm: number;
  boostPsi: number;
  engineForceN: number;
  aeroDragN: number;
  rollingDragN: number;
  slopeForceN: number;
  totalDragN: number;
  vLongMs: number;
  vLatMs: number;
  speedKmh: number;
  surface: SurfaceType;
  colliding: boolean;
  nanGuardTriggered: boolean;
  tcEnabled: boolean;
  tcActive: boolean;
  absActive: boolean;
  launchState: 'idle' | 'armed' | 'launching';
}

export interface VehicleTelemetry {
  speedMs: number;
  speedKmh: number;
  rpm: number;
  redlineRpm: number;
  gear: number; // -1 = R, 0 = N, 1..6
  boostPsi: number; // 0..18
  maxBoostPsi: number;
  steerAngle: number; // radians, + left
  visualSteerAngle: number; // radians, + left (26 deg low speed -> 6.4 deg high speed)
  steerInput: number; // smoothed -1..+1 for in-car steering wheel
  wheelSpin: number; // radians, accumulated roll angle (distance / radius)
  slipAngle: number; // radians
  slipIntensity: number; // 0..1
  drifting: boolean;
  driftDistanceM: number;
  surface: SurfaceType;
  braking: boolean;
  headlightsOn: boolean;
  backfireIntensity: number; // 0..1
  tcEnabled: boolean;
  tcActive: boolean;
  absActive: boolean;
  launchState: 'idle' | 'armed' | 'launching';
  s: number;
  progress: number; // 0..1
  lateralOffset: number;
  yaw: number;
  pitch: number;
  roll: number;
  heave: number;
  offroadWarning: boolean;
  zone: RouteZoneId;
  inTunnel: boolean;
}

export const WEATHER_LABELS: Record<WeatherPreset, string> = {
  monsoon: 'Monsoon Mist',
  morning: 'Morning Sun',
  golden: 'Golden Hour',
  snow: 'Light Snow',
  night: 'Midnight Drive',
};

export const QUALITY_LABELS: Record<QualityPreset, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
};
