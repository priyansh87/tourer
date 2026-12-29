import type { RouteZoneId } from '../types';

export type SegmentKind =
  | 'straight'
  | 'sweeper'
  | 's_bend'
  | 'hairpin'
  | 'crest'
  | 'dip'
  | 'bridge'
  | 'tunnel';

export interface RouteSegmentConfig {
  kind: SegmentKind;
  zone: RouteZoneId;
  length: number; // metres
  turnDeg?: number; // + = LEFT (+X from +Z), - = RIGHT (-X from +Z)
  gradePct: number; // steady slope % (clamped <= 10%)
  bumpHeight?: number; // crest (+m) or dip (-m) smooth cosine arch
  widthM: number; // 7.0 .. 9.0 m
  cliffSide?: 1 | -1 | 0; // +1 = left cliff, -1 = right cliff
  guardrailLeft?: boolean;
  guardrailRight?: boolean;
  retainingWallSide?: 1 | -1 | 0; // +1 = left wall, -1 = right wall
}

export interface ZoneMeta {
  id: RouteZoneId;
  name: string;
  shortName: string;
  order: number;
}

export const ZONE_ORDER: readonly RouteZoneId[] = [
  'forest',
  'village',
  'hairpins',
  'tunnel',
  'snow',
];

export const ZONE_META: Record<RouteZoneId, ZoneMeta> = {
  forest: { id: 'forest', name: 'MONSOON FOREST', shortName: 'FOREST', order: 0 },
  village: { id: 'village', name: 'VILLAGE & BEAS RIVER', shortName: 'BEAS', order: 1 },
  hairpins: { id: 'hairpins', name: 'HAIRPIN CLIMB', shortName: 'HAIRPINS', order: 2 },
  tunnel: { id: 'tunnel', name: 'ATAL TUNNEL', shortName: 'TUNNEL', order: 3 },
  snow: { id: 'snow', name: 'SNOW SUNRISE', shortName: 'SNOW', order: 4 },
};

/**
 * Segment-based 12.0 km Manali mountain stage:
 *  - Zone 1 (0–4.0 km):   Monsoon Forest (sweepers, S-bends, crests, dips, short straights <= 240 m)
 *  - Zone 2 (4.0–6.0 km): Village & Beas River (tighter curves, 180 m Beas River Bridge)
 *  - Zone 3 (6.0–8.5 km): Hairpin Climb (6 switchbacks, R >= 17 m, retaining walls + drops)
 *  - Zone 4 (8.5–10.0 km): Atal Tunnel (single 1,500 m straight tunnel)
 *  - Zone 5 (10.0–12.0 km): Snow Sunrise (high-altitude alpine sweepers to finish)
 *
 * Opening 120 m is dead straight at x=0, y=0 so the Manali Fuel Station apron blends seamlessly.
 */
export const ROUTE_SEGMENTS: readonly RouteSegmentConfig[] = [
  // ================= ZONE 1: MONSOON FOREST (~4,000 m) =================
  { kind: 'straight', zone: 'forest', length: 120, gradePct: 0.0, widthM: 8.0, cliffSide: 1, guardrailLeft: false, guardrailRight: false, retainingWallSide: 0 },
  { kind: 'sweeper', zone: 'forest', length: 220, turnDeg: 28, gradePct: 2.2, widthM: 8.4, cliffSide: 1, guardrailLeft: false, guardrailRight: true, retainingWallSide: 1 },
  { kind: 'straight', zone: 'forest', length: 160, gradePct: 2.8, widthM: 8.4, cliffSide: 1, guardrailLeft: true, guardrailRight: true },
  { kind: 's_bend', zone: 'forest', length: 260, turnDeg: -36, gradePct: 3.0, widthM: 8.2, cliffSide: 1, guardrailLeft: false, guardrailRight: true, retainingWallSide: 1 },
  { kind: 'crest', zone: 'forest', length: 200, turnDeg: 18, gradePct: 2.4, bumpHeight: 3.2, widthM: 8.4, cliffSide: 0, guardrailLeft: true, guardrailRight: true },
  { kind: 'sweeper', zone: 'forest', length: 250, turnDeg: -42, gradePct: 2.5, widthM: 8.2, cliffSide: -1, guardrailLeft: true, guardrailRight: false, retainingWallSide: -1 },
  { kind: 'straight', zone: 'forest', length: 170, gradePct: 1.8, widthM: 8.6, cliffSide: -1, guardrailLeft: true, guardrailRight: true },
  { kind: 'dip', zone: 'forest', length: 190, turnDeg: -16, gradePct: 1.2, bumpHeight: -3.2, widthM: 8.6, cliffSide: 0, guardrailLeft: true, guardrailRight: true },
  { kind: 'sweeper', zone: 'forest', length: 260, turnDeg: 46, gradePct: 3.6, widthM: 8.0, cliffSide: 1, guardrailLeft: false, guardrailRight: true, retainingWallSide: 1 },
  { kind: 'straight', zone: 'forest', length: 180, gradePct: 4.0, widthM: 8.2, cliffSide: 1, guardrailLeft: true, guardrailRight: true },
  { kind: 's_bend', zone: 'forest', length: 280, turnDeg: 40, gradePct: 3.2, widthM: 8.0, cliffSide: 1, guardrailLeft: false, guardrailRight: true, retainingWallSide: 1 },
  { kind: 'crest', zone: 'forest', length: 210, turnDeg: 16, gradePct: 2.2, bumpHeight: 3.4, widthM: 8.4, cliffSide: 0, guardrailLeft: true, guardrailRight: true },
  { kind: 'sweeper', zone: 'forest', length: 240, turnDeg: -36, gradePct: 4.2, widthM: 8.0, cliffSide: -1, guardrailLeft: true, guardrailRight: false, retainingWallSide: -1 },
  { kind: 'straight', zone: 'forest', length: 160, gradePct: 3.8, widthM: 8.2, cliffSide: -1, guardrailLeft: true, guardrailRight: true },
  { kind: 's_bend', zone: 'forest', length: 300, turnDeg: -38, gradePct: 4.8, widthM: 7.9, cliffSide: -1, guardrailLeft: true, guardrailRight: false, retainingWallSide: -1 },
  { kind: 'dip', zone: 'forest', length: 200, turnDeg: 18, gradePct: 2.0, bumpHeight: -3.2, widthM: 8.2, cliffSide: 0, guardrailLeft: true, guardrailRight: true },
  { kind: 'sweeper', zone: 'forest', length: 240, turnDeg: 32, gradePct: 4.0, widthM: 8.0, cliffSide: 1, guardrailLeft: false, guardrailRight: true, retainingWallSide: 1 },
  { kind: 'sweeper', zone: 'forest', length: 160, turnDeg: -16, gradePct: 2.5, widthM: 8.0, cliffSide: 1, guardrailLeft: true, guardrailRight: true },
  { kind: 'sweeper', zone: 'forest', length: 200, turnDeg: -26, gradePct: 1.5, widthM: 7.8, cliffSide: -1, guardrailLeft: true, guardrailRight: false },

  // ================= ZONE 2: VILLAGE & BEAS RIVER (~2,000 m) =================
  { kind: 'straight', zone: 'village', length: 140, gradePct: -1.8, widthM: 7.6, cliffSide: 0, guardrailLeft: false, guardrailRight: false },
  { kind: 's_bend', zone: 'village', length: 220, turnDeg: 38, gradePct: -2.6, widthM: 7.4, cliffSide: 1, guardrailLeft: false, guardrailRight: true, retainingWallSide: 1 },
  { kind: 'sweeper', zone: 'village', length: 210, turnDeg: -40, gradePct: -3.2, widthM: 7.4, cliffSide: -1, guardrailLeft: true, guardrailRight: false, retainingWallSide: -1 },
  { kind: 'dip', zone: 'village', length: 170, turnDeg: 22, gradePct: -1.6, bumpHeight: -2.6, widthM: 7.6, cliffSide: 0, guardrailLeft: true, guardrailRight: true },
  { kind: 'sweeper', zone: 'village', length: 110, turnDeg: -18, gradePct: 0.0, widthM: 7.8, cliffSide: 0, guardrailLeft: true, guardrailRight: true },
  // Beas River Bridge (180 m straight crossing the gorge)
  { kind: 'bridge', zone: 'village', length: 180, gradePct: 0.0, bumpHeight: 2.0, widthM: 8.0, cliffSide: 0, guardrailLeft: true, guardrailRight: true },
  { kind: 'sweeper', zone: 'village', length: 130, turnDeg: 18, gradePct: 2.4, widthM: 7.8, cliffSide: 0, guardrailLeft: true, guardrailRight: true },
  { kind: 'sweeper', zone: 'village', length: 220, turnDeg: 34, gradePct: 4.5, widthM: 7.5, cliffSide: 1, guardrailLeft: false, guardrailRight: true, retainingWallSide: 1 },
  { kind: 's_bend', zone: 'village', length: 240, turnDeg: -36, gradePct: 5.2, widthM: 7.4, cliffSide: 1, guardrailLeft: false, guardrailRight: true, retainingWallSide: 1 },
  { kind: 'crest', zone: 'village', length: 180, turnDeg: -20, gradePct: 3.4, bumpHeight: 2.6, widthM: 7.6, cliffSide: 0, guardrailLeft: true, guardrailRight: true },
  { kind: 'sweeper', zone: 'village', length: 200, turnDeg: -28, gradePct: 6.0, widthM: 7.4, cliffSide: -1, guardrailLeft: true, guardrailRight: false, retainingWallSide: -1 },

  // ================= ZONE 3: HAIRPIN CLIMB (~2,500 m) =================
  // Peak curvature for 144 deg over 92 m raised-cosine => minR = 18.3 m (>= 15 m!)
  { kind: 'sweeper', zone: 'hairpins', length: 160, turnDeg: 72, gradePct: 6.5, widthM: 7.4, cliffSide: 1, guardrailLeft: false, guardrailRight: true, retainingWallSide: 1 },
  { kind: 'straight', zone: 'hairpins', length: 200, gradePct: 7.6, widthM: 7.4, cliffSide: 1, guardrailLeft: false, guardrailRight: true, retainingWallSide: 1 },
  { kind: 'hairpin', zone: 'hairpins', length: 92, turnDeg: -144, gradePct: 6.2, widthM: 7.2, cliffSide: -1, guardrailLeft: true, guardrailRight: false, retainingWallSide: -1 },
  { kind: 's_bend', zone: 'hairpins', length: 210, turnDeg: -28, gradePct: 8.2, widthM: 7.3, cliffSide: -1, guardrailLeft: true, guardrailRight: false, retainingWallSide: -1 },
  { kind: 'hairpin', zone: 'hairpins', length: 92, turnDeg: 144, gradePct: 6.4, widthM: 7.2, cliffSide: 1, guardrailLeft: false, guardrailRight: true, retainingWallSide: 1 },
  { kind: 'straight', zone: 'hairpins', length: 215, gradePct: 8.4, widthM: 7.3, cliffSide: 1, guardrailLeft: false, guardrailRight: true, retainingWallSide: 1 },
  { kind: 'hairpin', zone: 'hairpins', length: 92, turnDeg: -144, gradePct: 6.2, widthM: 7.1, cliffSide: -1, guardrailLeft: true, guardrailRight: false, retainingWallSide: -1 },
  { kind: 'straight', zone: 'hairpins', length: 215, gradePct: 8.5, widthM: 7.2, cliffSide: -1, guardrailLeft: true, guardrailRight: false, retainingWallSide: -1 },
  { kind: 'hairpin', zone: 'hairpins', length: 92, turnDeg: 144, gradePct: 6.2, widthM: 7.1, cliffSide: 1, guardrailLeft: false, guardrailRight: true, retainingWallSide: 1 },
  { kind: 's_bend', zone: 'hairpins', length: 220, turnDeg: 28, gradePct: 8.0, widthM: 7.2, cliffSide: 1, guardrailLeft: false, guardrailRight: true, retainingWallSide: 1 },
  { kind: 'hairpin', zone: 'hairpins', length: 92, turnDeg: -144, gradePct: 6.0, widthM: 7.0, cliffSide: -1, guardrailLeft: true, guardrailRight: false, retainingWallSide: -1 },
  { kind: 'straight', zone: 'hairpins', length: 220, gradePct: 7.8, widthM: 7.2, cliffSide: -1, guardrailLeft: true, guardrailRight: false, retainingWallSide: -1 },
  { kind: 'hairpin', zone: 'hairpins', length: 94, turnDeg: 144, gradePct: 5.8, widthM: 7.2, cliffSide: 1, guardrailLeft: false, guardrailRight: true, retainingWallSide: 1 },
  { kind: 'straight', zone: 'hairpins', length: 196, gradePct: 6.2, widthM: 7.6, cliffSide: 1, guardrailLeft: false, guardrailRight: true, retainingWallSide: 1 },
  { kind: 'sweeper', zone: 'hairpins', length: 180, turnDeg: -72, gradePct: 4.5, widthM: 8.2, cliffSide: 0, guardrailLeft: true, guardrailRight: true },
  { kind: 'straight', zone: 'hairpins', length: 130, gradePct: 3.0, widthM: 8.6, cliffSide: 0, guardrailLeft: true, guardrailRight: true },

  // ================= ZONE 4: ATAL TUNNEL (1,500 m straight) =================
  { kind: 'tunnel', zone: 'tunnel', length: 1500, gradePct: 2.5, widthM: 8.6, cliffSide: 0, guardrailLeft: true, guardrailRight: true },

  // ================= ZONE 5: SNOW SUNRISE (~2,000 m) =================
  { kind: 'straight', zone: 'snow', length: 150, gradePct: 3.2, widthM: 8.6, cliffSide: 0, guardrailLeft: true, guardrailRight: true },
  { kind: 'sweeper', zone: 'snow', length: 240, turnDeg: 34, gradePct: 4.6, widthM: 8.4, cliffSide: 1, guardrailLeft: false, guardrailRight: true, retainingWallSide: 1 },
  { kind: 'crest', zone: 'snow', length: 190, turnDeg: 18, gradePct: 3.4, bumpHeight: 3.2, widthM: 8.4, cliffSide: 0, guardrailLeft: true, guardrailRight: true },
  { kind: 's_bend', zone: 'snow', length: 260, turnDeg: -40, gradePct: 4.8, widthM: 8.2, cliffSide: -1, guardrailLeft: true, guardrailRight: false, retainingWallSide: -1 },
  { kind: 'straight', zone: 'snow', length: 180, gradePct: 3.8, widthM: 8.6, cliffSide: 0, guardrailLeft: true, guardrailRight: true },
  { kind: 'sweeper', zone: 'snow', length: 240, turnDeg: -38, gradePct: 5.0, widthM: 8.2, cliffSide: -1, guardrailLeft: true, guardrailRight: false, retainingWallSide: -1 },
  { kind: 'dip', zone: 'snow', length: 180, turnDeg: -16, gradePct: 2.8, bumpHeight: -2.8, widthM: 8.6, cliffSide: 0, guardrailLeft: true, guardrailRight: true },
  { kind: 'sweeper', zone: 'snow', length: 220, turnDeg: 42, gradePct: 4.4, widthM: 8.4, cliffSide: 1, guardrailLeft: false, guardrailRight: true, retainingWallSide: 1 },
  { kind: 'sweeper', zone: 'snow', length: 160, turnDeg: -24, gradePct: 3.0, widthM: 8.8, cliffSide: 0, guardrailLeft: true, guardrailRight: true },
  { kind: 'straight', zone: 'snow', length: 180, gradePct: 1.5, widthM: 9.0, cliffSide: 0, guardrailLeft: true, guardrailRight: true },
];

export interface TrackZoneConfig {
  wetStartFraction: number;
  wetEndFraction: number;
  waterfallFraction: number;
  snowStartY: number;
  snowFullY: number;
}

export const TRACK_ZONES: TrackZoneConfig = {
  wetStartFraction: 0.14,
  wetEndFraction: 0.24,
  waterfallFraction: 0.19,
  snowStartY: 345,
  snowFullY: 400,
};

/** Road stations (m) where cliff-top mountain waterfalls flow right across the asphalt. */
export const ROAD_WATERFALL_STATIONS: readonly number[] = [1460, 3160, 4480];

export interface ApartmentComplexBuilding {
  kind: 'old' | 'resort';
  offsetS: number; // along road tangent relative to complex midpoint
  offsetOut: number; // outward distance from road edge (m)
  yawOffset: number; // radians relative to facing road center
  footprintX: number; // collider width along road tangent
  footprintZ: number; // collider depth perpendicular to road
}

export interface ApartmentComplexSpec {
  id: string;
  name: string;
  sStart: number;
  sEnd: number;
  side: 1 | -1; // 1 = left (+left), -1 = right (-left)
  depthM: number; // drivable courtyard + buildings depth outward from road edge
  buildings: readonly ApartmentComplexBuilding[];
}

export const APARTMENT_COMPLEXES: readonly ApartmentComplexSpec[] = [
  {
    id: 'manali-heights',
    name: 'Manali Heights Colony',
    sStart: 195,
    sEnd: 275,
    side: -1,
    depthM: 34,
    buildings: [
      { kind: 'old', offsetS: -21, offsetOut: 25.5, yawOffset: 0.12, footprintX: 13.0, footprintZ: 10.8 },
      { kind: 'resort', offsetS: 0, offsetOut: 26.8, yawOffset: 0.0, footprintX: 16.5, footprintZ: 12.2 },
      { kind: 'old', offsetS: 22, offsetOut: 25.5, yawOffset: -0.14, footprintX: 13.0, footprintZ: 10.8 },
    ],
  },
  {
    id: 'pineview-residency',
    name: 'Pineview Residency',
    sStart: 1680,
    sEnd: 1760,
    side: -1,
    depthM: 34,
    buildings: [
      { kind: 'old', offsetS: -21, offsetOut: 25.5, yawOffset: 0.10, footprintX: 13.0, footprintZ: 10.8 },
      { kind: 'resort', offsetS: 1, offsetOut: 26.8, yawOffset: 0.0, footprintX: 16.5, footprintZ: 12.2 },
      { kind: 'old', offsetS: 22, offsetOut: 25.5, yawOffset: -0.10, footprintX: 13.0, footprintZ: 10.8 },
    ],
  },
  {
    id: 'beas-enclave',
    name: 'Beas Valley Enclave',
    sStart: 4300,
    sEnd: 4385,
    side: -1,
    depthM: 36,
    buildings: [
      { kind: 'old', offsetS: -27, offsetOut: 27.0, yawOffset: 0.15, footprintX: 13.0, footprintZ: 10.8 },
      { kind: 'resort', offsetS: -9, offsetOut: 28.0, yawOffset: 0.0, footprintX: 16.5, footprintZ: 12.2 },
      { kind: 'resort', offsetS: 11, offsetOut: 28.0, yawOffset: 0.0, footprintX: 16.5, footprintZ: 12.2 },
      { kind: 'old', offsetS: 28, offsetOut: 27.0, yawOffset: -0.15, footprintX: 13.0, footprintZ: 10.8 },
    ],
  },
  {
    id: 'old-manali-terrace',
    name: 'Old Manali Terrace',
    sStart: 5450,
    sEnd: 5535,
    side: -1,
    depthM: 36,
    buildings: [
      { kind: 'old', offsetS: -27, offsetOut: 27.0, yawOffset: 0.12, footprintX: 13.0, footprintZ: 10.8 },
      { kind: 'resort', offsetS: -9, offsetOut: 28.0, yawOffset: 0.0, footprintX: 16.5, footprintZ: 12.2 },
      { kind: 'resort', offsetS: 11, offsetOut: 28.0, yawOffset: 0.0, footprintX: 16.5, footprintZ: 12.2 },
      { kind: 'old', offsetS: 28, offsetOut: 27.0, yawOffset: -0.12, footprintX: 13.0, footprintZ: 10.8 },
    ],
  },
  {
    id: 'snowline-residency',
    name: 'Snowline Residency',
    sStart: 10600,
    sEnd: 10680,
    side: -1,
    depthM: 34,
    buildings: [
      { kind: 'resort', offsetS: -22, offsetOut: 26.5, yawOffset: 0.10, footprintX: 16.5, footprintZ: 12.2 },
      { kind: 'old', offsetS: 0, offsetOut: 25.5, yawOffset: 0.0, footprintX: 13.0, footprintZ: 10.8 },
      { kind: 'resort', offsetS: 22, offsetOut: 26.5, yawOffset: -0.10, footprintX: 16.5, footprintZ: 12.2 },
    ],
  },
];

export function findComplexAtS(s: number, margin = 0): ApartmentComplexSpec | null {
  for (let i = 0; i < APARTMENT_COMPLEXES.length; i++) {
    const c = APARTMENT_COMPLEXES[i];
    if (s >= c.sStart - margin && s <= c.sEnd + margin) return c;
  }
  return null;
}

export interface BroSignSpec {
  fraction: number;
  side: 1 | -1; // 1 = left, -1 = right
  title: string;
  subtitle: string;
  style: 'warning' | 'yellow' | 'milestone';
}

export const BRO_SIGN_SPECS: BroSignSpec[] = [
  { fraction: 0.015, side: -1, title: 'MANALI STAGE', subtitle: 'NH-3 · 12.0 KM', style: 'milestone' },
  { fraction: 0.16, side: 1, title: 'MONSOON FOREST', subtitle: 'SLIPPERY WHEN WET', style: 'warning' },
  { fraction: 0.34, side: -1, title: 'VILLAGE ZONE', subtitle: 'BEAS RIVER AHEAD', style: 'milestone' },
  { fraction: 0.40, side: 1, title: 'BEAS RIVER BRIDGE', subtitle: 'SLOW · 180 M SPAN', style: 'warning' },
  { fraction: 0.51, side: -1, title: 'HAIRPIN CLIMB', subtitle: '6 SWITCHBACKS · 8.5%', style: 'yellow' },
  { fraction: 0.70, side: 1, title: 'ATAL TUNNEL', subtitle: '1.5 KM · LIGHTS ON', style: 'milestone' },
  { fraction: 0.84, side: -1, title: 'SNOW SUNRISE', subtitle: 'ALT 3,050 M · BLACK ICE', style: 'yellow' },
  { fraction: 0.97, side: 1, title: 'SUMMIT FINISH', subtitle: '350 M AHEAD', style: 'milestone' },
];
