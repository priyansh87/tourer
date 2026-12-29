import * as THREE from 'three';

/**
 * 3D control points for the 6.0 km Dilli–Manali Expressway (NH-3).
 * Coordinate convention: Y-up, start heading +Z.
 * Left curves toward +X; Right curves toward -X.
 *
 * The opening stretch (-20 -> 180 m) stays dead straight at x = 0, y = 0 so the
 * Manali Fuel Station exit apron joins seamlessly, then opens into a wide, fast
 * straight-flowing highway with gentle high-speed bends and a steady Himalayan climb.
 */
export const TRACK_CONTROL_POINTS: THREE.Vector3[] = [
  new THREE.Vector3(0, 0, -20),
  new THREE.Vector3(0, 0, 0),
  new THREE.Vector3(0, 0, 60),
  new THREE.Vector3(0, 0, 180),
  new THREE.Vector3(0, 2, 420),
  new THREE.Vector3(6, 5, 700),
  new THREE.Vector3(16, 10, 1000),
  new THREE.Vector3(18, 16, 1320),
  new THREE.Vector3(6, 22, 1640),
  new THREE.Vector3(-12, 29, 1960),
  new THREE.Vector3(-28, 36, 2280),
  new THREE.Vector3(-34, 44, 2600),
  new THREE.Vector3(-22, 52, 2920),
  new THREE.Vector3(4, 60, 3240),
  new THREE.Vector3(28, 69, 3560),
  new THREE.Vector3(42, 78, 3880),
  new THREE.Vector3(36, 87, 4200),
  new THREE.Vector3(16, 96, 4520),
  new THREE.Vector3(-8, 106, 4840),
  new THREE.Vector3(-18, 116, 5160),
  new THREE.Vector3(-6, 126, 5480),
  new THREE.Vector3(10, 135, 5780),
  new THREE.Vector3(12, 142, 6060),
];

export interface TrackZoneConfig {
  wetStartFraction: number;
  wetEndFraction: number;
  waterfallFraction: number;
  snowStartY: number;
  snowFullY: number;
}

export const TRACK_ZONES: TrackZoneConfig = {
  wetStartFraction: 0.45,
  wetEndFraction: 0.57,
  waterfallFraction: 0.51,
  snowStartY: 108,
  snowFullY: 140,
};

export interface BroSignSpec {
  fraction: number;
  side: 1 | -1; // 1 = left, -1 = right
  title: string;
  subtitle: string;
  style: 'warning' | 'yellow' | 'milestone';
}

export const BRO_SIGN_SPECS: BroSignSpec[] = [
  { fraction: 0.03, side: -1, title: 'DILLI–MANALI EXPWY', subtitle: 'NH-3 · 6.0 KM EXPRESSWAY', style: 'milestone' },
  { fraction: 0.12, side: 1, title: 'SPEED LIMIT 100', subtitle: 'DRIVE SAFE · NHAI / BRO', style: 'yellow' },
  { fraction: 0.22, side: -1, title: 'MANDI 108 KM', subtitle: 'BEAS VALLEY CORRIDOR', style: 'milestone' },
  { fraction: 0.34, side: 1, title: 'KULLU 40 KM', subtitle: 'STAY IN LANE', style: 'milestone' },
  { fraction: 0.44, side: -1, title: 'BEAS VALLEY EXPWY', subtitle: 'WET SECTION AHEAD', style: 'warning' },
  { fraction: 0.52, side: 1, title: 'WATERFALL RUNOFF', subtitle: 'SLIPPERY WHEN WET', style: 'warning' },
  { fraction: 0.64, side: -1, title: 'IF MARRIED', subtitle: 'DIVORCE SPEED', style: 'yellow' },
  { fraction: 0.74, side: 1, title: 'MANALI 12 KM', subtitle: 'HIMACHAL · 2,050 M', style: 'milestone' },
  { fraction: 0.85, side: -1, title: 'SNOWLINE APPROACH', subtitle: 'WATCH FOR BLACK ICE', style: 'yellow' },
  { fraction: 0.94, side: 1, title: 'MANALI CHECKPOST', subtitle: '400 M AHEAD · FINISH', style: 'milestone' },
];
