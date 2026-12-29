import * as THREE from 'three';

/**
 * 3D control points for SS1: Solang Hairpins (~2.2 km Manali ascent).
 * Coordinate convention: Y-up, start heading +Z.
 * Left turns curve toward +X; Right turns curve toward -X.
 *
 * Sector 1 (0 -> ~750 m): Beas Gorge & Deodar Forest flowing sweepers
 * Sector 2 (~750 -> ~1550 m): 4 switchback hairpins + waterfall wet zone
 * Sector 3 (~1550 -> ~2200 m): Alpine snowline sweepers to summit arch
 */
export const TRACK_CONTROL_POINTS: THREE.Vector3[] = [
  // Start straight (Sector 1: Beas Gorge)
  new THREE.Vector3(0, 0, -20),
  new THREE.Vector3(0, 0, 0),
  new THREE.Vector3(0, 1.5, 55),
  new THREE.Vector3(6, 4.0, 115),
  // Flowing left-right sweepers above the Beas River
  new THREE.Vector3(36, 7.5, 175),
  new THREE.Vector3(62, 11.5, 238),
  new THREE.Vector3(52, 16.0, 305),
  new THREE.Vector3(14, 20.5, 365),
  new THREE.Vector3(-24, 24.5, 425),
  new THREE.Vector3(-32, 29.0, 492),
  new THREE.Vector3(10, 33.5, 558),
  new THREE.Vector3(62, 38.0, 618),
  // Approach to Sector 2 (switchback wall)
  new THREE.Vector3(108, 42.5, 672),
  new THREE.Vector3(138, 47.0, 730),

  // Hairpin 1 (Right-to-West switchback, climbing across cliff)
  new THREE.Vector3(162, 52.0, 782),
  new THREE.Vector3(142, 56.5, 830),
  new THREE.Vector3(82, 60.5, 848),
  new THREE.Vector3(8, 65.0, 862),
  new THREE.Vector3(-68, 69.5, 882),

  // Hairpin 2 (Left-to-East switchback — enters Waterfall wet runoff zone)
  new THREE.Vector3(-124, 74.5, 916),
  new THREE.Vector3(-136, 79.0, 966),
  new THREE.Vector3(-84, 83.5, 1002),
  new THREE.Vector3(-10, 88.0, 1022),
  new THREE.Vector3(68, 92.5, 1044),
  new THREE.Vector3(128, 97.0, 1072),

  // Hairpin 3 (Right-to-West switchback — slick waterfall mist exit)
  new THREE.Vector3(168, 102.0, 1114),
  new THREE.Vector3(148, 106.5, 1164),
  new THREE.Vector3(84, 110.5, 1188),
  new THREE.Vector3(12, 114.5, 1208),
  new THREE.Vector3(-58, 118.5, 1236),

  // Hairpin 4 (Fast Left-to-North-East climbing exit into snowline)
  new THREE.Vector3(-106, 122.5, 1278),
  new THREE.Vector3(-96, 126.5, 1328),
  new THREE.Vector3(-42, 130.5, 1368),
  new THREE.Vector3(24, 134.5, 1408),

  // Sector 3: Alpine Snowline & Summit Ridge Finish
  new THREE.Vector3(78, 138.5, 1466),
  new THREE.Vector3(106, 142.0, 1538),
  new THREE.Vector3(88, 145.0, 1612),
  new THREE.Vector3(46, 148.0, 1682),
  new THREE.Vector3(22, 151.0, 1756),
  new THREE.Vector3(38, 153.5, 1830),
  new THREE.Vector3(56, 155.5, 1905),
  new THREE.Vector3(48, 156.5, 1975),
  new THREE.Vector3(28, 157.0, 2045),
];

export interface TrackZoneConfig {
  wetStartFraction: number;
  wetEndFraction: number;
  waterfallFraction: number;
  snowStartY: number;
  snowFullY: number;
}

export const TRACK_ZONES: TrackZoneConfig = {
  wetStartFraction: 0.43,
  wetEndFraction: 0.59,
  waterfallFraction: 0.505,
  snowStartY: 112,
  snowFullY: 148,
};

export interface BroSignSpec {
  fraction: number;
  side: 1 | -1; // 1 = left, -1 = right
  title: string;
  subtitle: string;
  style: 'warning' | 'yellow' | 'milestone';
}

export const BRO_SIGN_SPECS: BroSignSpec[] = [
  { fraction: 0.045, side: -1, title: 'MANALI 12 KM', subtitle: 'SOLANG 4 KM · BRO', style: 'milestone' },
  { fraction: 0.14, side: 1, title: 'BE GENTLE', subtitle: 'ON MY CURVES', style: 'yellow' },
  { fraction: 0.25, side: -1, title: 'CAUTION', subtitle: 'NARROW GORGE', style: 'warning' },
  { fraction: 0.34, side: 1, title: 'IF MARRIED', subtitle: 'DIVORCE SPEED', style: 'yellow' },
  { fraction: 0.415, side: -1, title: 'HAIRPINS AHEAD', subtitle: 'DRIVE SLOW · 20 KM/H', style: 'warning' },
  { fraction: 0.48, side: 1, title: 'WATERFALL RUNOFF', subtitle: 'SLIPPERY WHEN WET', style: 'warning' },
  { fraction: 0.58, side: -1, title: 'HIMACHAL · 2,680M', subtitle: 'DRIVE WITH CARE', style: 'milestone' },
  { fraction: 0.68, side: 1, title: 'SNOWLINE ZONE', subtitle: 'WATCH FOR BLACK ICE', style: 'yellow' },
  { fraction: 0.80, side: -1, title: 'SPEED THRILLS', subtitle: 'BUT KILLS · BRO', style: 'yellow' },
  { fraction: 0.91, side: 1, title: 'SUMMIT 200M', subtitle: 'SOLANG PASS CHECKPOST', style: 'milestone' },
];
