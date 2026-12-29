export interface StationColliderBox {
  id: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface StationPuddleSpec {
  x: number;
  y: number;
  z: number;
  radius: number;
}

// Scale pumps (1.97 m tall in source GLB) to realistic 1.80 m height beside the DB12
export const GAS_STATION_SCALE = 1.80 / 1.97;

export const GAS_STATION_PLACEMENT = {
  x: -13.6,
  y: 0.0,
  z: -10.0,
  rotY: Math.PI / 2,
  scale: GAS_STATION_SCALE,
} as const;

/**
 * Converts a point in gas-station GLB local coordinates into world coordinates.
 * Matches rotY = +Math.PI / 2: wx = originX + lz * scale, wz = originZ - lx * scale.
 */
export function stationLocalToWorld(
  lx: number,
  ly: number,
  lz: number,
  out: { x: number; y: number; z: number }
): { x: number; y: number; z: number } {
  const s = GAS_STATION_PLACEMENT.scale;
  out.x = GAS_STATION_PLACEMENT.x + lz * s;
  out.y = GAS_STATION_PLACEMENT.y + ly * s;
  out.z = GAS_STATION_PLACEMENT.z - lx * s;
  return out;
}

function localBoxToWorld(
  id: string,
  minLx: number,
  maxLx: number,
  minLz: number,
  maxLz: number
): StationColliderBox {
  const s = GAS_STATION_PLACEMENT.scale;
  const x0 = GAS_STATION_PLACEMENT.x + minLz * s;
  const x1 = GAS_STATION_PLACEMENT.x + maxLz * s;
  const z0 = GAS_STATION_PLACEMENT.z - maxLx * s;
  const z1 = GAS_STATION_PLACEMENT.z - minLx * s;
  return {
    id,
    minX: Math.min(x0, x1),
    maxX: Math.max(x0, x1),
    minZ: Math.min(z0, z1),
    maxZ: Math.max(z0, z1),
  };
}

// Car spawns directly under the canopy facing +Z toward the open exit apron & road start line
export const GAS_STATION_SPAWN = {
  x: -9.76,
  y: 0.045,
  z: -7.08,
  yaw: 0,
} as const;

export const STAGE_START_LINE_S = 14.0;
export const GAS_STATION_UNLOAD_S = 240.0;

// Level concrete forecourt & exit apron bridging cleanly to road edge (x = -4.0)
export const GAS_STATION_FORECOURT_PAD = {
  minX: -27.5,
  maxX: -4.0,
  minZ: -25.5,
  maxZ: 12.5,
  y: 0.045,
} as const;

// Extra buffer zone cleared of trees and boulders
export const GAS_STATION_CLEAR_ZONE = {
  minX: -32.0,
  maxX: -3.5,
  minZ: -31.0,
  maxZ: 17.0,
} as const;

// Canopy roof footprint in world space (stops rain under roof & guides edge drips/dry concrete)
export const GAS_STATION_CANOPY_BOUNDS = {
  minX: -15.25,
  maxX: -9.05,
  minZ: -13.35,
  maxZ: -0.75,
  roofY: 3.55,
} as const;

export function isInStationForecourt(x: number, z: number): boolean {
  return (
    x >= GAS_STATION_FORECOURT_PAD.minX - 1.5 &&
    x <= GAS_STATION_FORECOURT_PAD.maxX &&
    z >= GAS_STATION_FORECOURT_PAD.minZ - 1.5 &&
    z <= GAS_STATION_FORECOURT_PAD.maxZ + 1.5
  );
}

// Simple world-space AABB colliders for building, pumps, sign, poles, dumpster & kerb
export const GAS_STATION_COLLIDERS: readonly StationColliderBox[] = [
  localBoxToWorld('building', -9.05, 8.25, -13.05, -5.95),
  localBoxToWorld('pump_island_and_pumps', -9.02, 2.62, 0.96, 2.24),
  localBoxToWorld('price_sign', -8.12, -7.08, 7.22, 9.22),
  localBoxToWorld('street_lamp_pole', 11.88, 12.52, 7.98, 8.62),
  localBoxToWorld('dumpster', -14.75, -12.45, -9.85, -8.25),
  localBoxToWorld('tank_vents', 9.95, 15.42, 2.95, 4.12),
  // Roadside kerb barrier along station frontage; stops at z = -1.30 leaving exit apron wide open
  localBoxToWorld('front_kerb', -9.52, 15.38, 7.55, 8.95),
];

// Forecourt / exit apron puddles feeding GPU splash bursts on drive-out
export const GAS_STATION_PUDDLES: readonly StationPuddleSpec[] = [
  { x: -9.5, y: 0.048, z: -0.6, radius: 1.85 },
  { x: -7.1, y: 0.048, z: 3.4, radius: 2.05 },
  { x: -16.8, y: 0.048, z: -6.2, radius: 1.90 },
];
