import * as THREE from 'three';
import { TRACK_CONTROL_POINTS, TRACK_ZONES } from './trackData';
import { GAS_STATION_PUDDLES } from '../world/gasStationConfig';
import type { SurfaceType, WeatherPreset } from '../types';

export interface TrackSample {
  index: number;
  s: number;
  u: number; // 0..1 curve param
  pos: THREE.Vector3;
  tangent: THREE.Vector3;
  right: THREE.Vector3;
  left: THREE.Vector3;
  up: THREE.Vector3;
  curvature: number; // signed rad/m, + = LEFT, - = RIGHT
  bankAngle: number;
  roadWidth: number;
  shoulderWidth: number;
  elevation: number;
  isWetZone: boolean;
  snowFactor: number;
  slope: number; // dy/ds
}

export interface TrackQueryResult {
  sampleIndex: number;
  s: number;
  roadY: number;
  roadPoint: THREE.Vector3;
  lateralOffset: number; // + = left, - = right
  distanceAbs: number;
  tangent: THREE.Vector3;
  right: THREE.Vector3;
  left: THREE.Vector3;
  up: THREE.Vector3;
  curvature: number;
  roadWidth: number;
  shoulderWidth: number;
  isWetZone: boolean;
  snowFactor: number;
  surfaceType: SurfaceType;
}

export interface TerrainSampleQuery {
  dist: number;
  roadY: number;
  bankDrop: number;
  lateralOffset: number;
  sample: TrackSample;
}

export interface TrackPuddle {
  s: number;
  lateralOffset: number;
  radius: number;
  worldPos: THREE.Vector3;
  up: THREE.Vector3;
  inWetZone: boolean;
}

const WORLD_UP = new THREE.Vector3(0, 1, 0);

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

/**
 * Single source of truth for Manali Tourer's road centerline, banking,
 * surface zones, scenery clearance queries, and physics ground height.
 */
export class TrackSpline {
  readonly curve: THREE.CatmullRomCurve3;
  readonly samples: TrackSample[] = [];
  readonly totalLength: number;
  readonly startLengthOffset: number; // where s = 0 starts (past the -20m lead-in)
  readonly sampleCount = 1200;
  readonly boundsMin = new THREE.Vector3(Infinity, Infinity, Infinity);
  readonly boundsMax = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
  readonly sectorLengths: [number, number, number];
  readonly puddles: TrackPuddle[] = [];

  private readonly cellSize = 18;
  private readonly spatialGrid = new Map<string, number[]>();

  // Pre-allocated output buffer so 120 Hz physics queries do zero heap allocations
  private readonly queryOut: TrackQueryResult = {
    sampleIndex: 0,
    s: 0,
    roadY: 0,
    roadPoint: new THREE.Vector3(),
    lateralOffset: 0,
    distanceAbs: 0,
    tangent: new THREE.Vector3(0, 0, 1),
    right: new THREE.Vector3(-1, 0, 0),
    left: new THREE.Vector3(1, 0, 0),
    up: new THREE.Vector3(0, 1, 0),
    curvature: 0,
    roadWidth: 8.0,
    shoulderWidth: 1.6,
    isWetZone: false,
    snowFactor: 0,
    surfaceType: 'tarmac',
  };

  private readonly terrainOut: TerrainSampleQuery;
  private readonly projOut = { idxA: 0, idxB: 0, t: 0, distSq: 0 };

  constructor() {
    this.curve = new THREE.CatmullRomCurve3(TRACK_CONTROL_POINTS, false, 'centripetal', 0.5);
    const rawLength = this.curve.getLength();

    // Start offset corresponding to point (0, 0, 0) ~ 20m past control point 0
    this.startLengthOffset = 20;
    this.totalLength = rawLength - this.startLengthOffset - 40; // keep 40m runoff after finish

    const totalSamples = this.sampleCount;
    const rawPositions: THREE.Vector3[] = [];
    const rawU: number[] = [];

    for (let i = 0; i < totalSamples; i++) {
      const u = i / (totalSamples - 1);
      const pt = this.curve.getPointAt(u);
      rawPositions.push(pt);
      rawU.push(u);
      this.boundsMin.min(pt);
      this.boundsMax.max(pt);
    }

    // Compute tangents & signed horizontal curvature
    const rawCurv: number[] = new Array<number>(totalSamples).fill(0);
    const rawTangents: THREE.Vector3[] = [];
    for (let i = 0; i < totalSamples; i++) {
      const prev = rawPositions[Math.max(0, i - 1)];
      const next = rawPositions[Math.min(totalSamples - 1, i + 1)];
      const tan = new THREE.Vector3().subVectors(next, prev).normalize();
      rawTangents.push(tan);
    }

    const window = 6;
    for (let i = 0; i < totalSamples; i++) {
      const i0 = Math.max(0, i - window);
      const i1 = Math.min(totalSamples - 1, i + window);
      const p0 = rawPositions[i0];
      const p1 = rawPositions[i1];
      const t0 = rawTangents[i0];
      const t1 = rawTangents[i1];
      const ds = Math.max(0.5, p0.distanceTo(p1));

      // Heading angle yaw where forward = (sin yaw, 0, cos yaw), +yaw = left
      const y0 = Math.atan2(t0.x, t0.z);
      const y1 = Math.atan2(t1.x, t1.z);
      let dYaw = y1 - y0;
      while (dYaw > Math.PI) dYaw -= Math.PI * 2;
      while (dYaw < -Math.PI) dYaw += Math.PI * 2;
      rawCurv[i] = dYaw / ds; // + = left turn, - = right turn
    }

    // Gentle box smooth on curvature for natural banking
    const smoothedCurv = new Array<number>(totalSamples).fill(0);
    for (let i = 0; i < totalSamples; i++) {
      let sum = 0;
      let count = 0;
      for (let k = -5; k <= 5; k++) {
        const idx = i + k;
        if (idx >= 0 && idx < totalSamples) {
          sum += rawCurv[idx];
          count++;
        }
      }
      smoothedCurv[i] = sum / count;
    }

    const wetStartS = TRACK_ZONES.wetStartFraction * rawLength;
    const wetEndS = TRACK_ZONES.wetEndFraction * rawLength;

    for (let i = 0; i < totalSamples; i++) {
      const sRaw = rawU[i] * rawLength;
      const s = sRaw - this.startLengthOffset;
      const pos = rawPositions[i];
      const tangent = rawTangents[i];
      const curv = smoothedCurv[i];

      // Horizontal basis: forward = tangent, right = normalize(cross(tangent, WORLD_UP))
      const rightFlat = new THREE.Vector3().crossVectors(tangent, WORLD_UP);
      if (rightFlat.lengthSq() < 1e-6) {
        rightFlat.set(-1, 0, 0);
      } else {
        rightFlat.normalize();
      }
      const upFlat = new THREE.Vector3().crossVectors(rightFlat, tangent).normalize();

      // Subtle positive banking into turns: left turn (curv > 0) lowers left side slightly
      const bankAngle = Math.max(-0.075, Math.min(0.075, curv * 1.45));
      const up = upFlat.clone().applyAxisAngle(tangent, -bankAngle).normalize();
      const right = new THREE.Vector3().crossVectors(tangent, up).normalize();
      const left = right.clone().negate();

      // 2-lane mountain road: ~8.0 m wide (widens gently to 8.8 m on tight hairpins) + 1.6 m gravel shoulders
      const hairpinBoost = smoothstep(0.016, 0.045, Math.abs(curv)) * 0.8;
      const roadWidth = 8.0 + hairpinBoost;
      const shoulderWidth = 1.6;

      const isWetZone = sRaw >= wetStartS && sRaw <= wetEndS;
      const snowFactor = smoothstep(TRACK_ZONES.snowStartY, TRACK_ZONES.snowFullY, pos.y);

      const sample: TrackSample = {
        index: i,
        s,
        u: rawU[i],
        pos: pos.clone(),
        tangent,
        right,
        left,
        up,
        curvature: curv,
        bankAngle,
        roadWidth,
        shoulderWidth,
        elevation: pos.y,
        isWetZone,
        snowFactor,
        slope: tangent.y,
      };
      this.samples.push(sample);

      const cx = Math.floor(pos.x / this.cellSize);
      const cz = Math.floor(pos.z / this.cellSize);
      const key = `${cx},${cz}`;
      let list = this.spatialGrid.get(key);
      if (!list) {
        list = [];
        this.spatialGrid.set(key, list);
      }
      list.push(i);
    }

    const s1 = this.totalLength * 0.34;
    const s2 = this.totalLength * 0.70;
    this.sectorLengths = [s1, s2, this.totalLength];

    this.terrainOut = {
      dist: 999,
      roadY: 0,
      bankDrop: 0,
      lateralOffset: 0,
      sample: this.samples[0],
    };

    // Deterministic road puddles for splash bursts & wet reflections
    const puddlePlan: Array<{ s: number; latFrac: number; radius: number }> = [
      { s: 34, latFrac: 0.0, radius: 1.95 },
      { s: 82, latFrac: -0.20, radius: 1.75 },
      { s: 148, latFrac: 0.22, radius: 2.05 },
      { s: 235, latFrac: -0.14, radius: 1.85 },
      { s: 330, latFrac: 0.26, radius: 1.90 },
      { s: 440, latFrac: -0.24, radius: 2.10 },
      { s: 560, latFrac: 0.16, radius: 1.80 },
      { s: 675, latFrac: -0.18, radius: 2.05 },
      { s: 790, latFrac: 0.20, radius: 1.90 },
      { s: 910, latFrac: -0.06, radius: 2.25 },
      { s: 985, latFrac: 0.22, radius: 2.15 },
      { s: 1050, latFrac: -0.20, radius: 2.35 },
      { s: 1120, latFrac: 0.08, radius: 2.25 },
      { s: 1195, latFrac: -0.22, radius: 2.10 },
      { s: 1270, latFrac: 0.18, radius: 2.20 },
      { s: 1365, latFrac: -0.12, radius: 1.95 },
      { s: 1490, latFrac: 0.24, radius: 1.85 },
      { s: 1625, latFrac: -0.20, radius: 1.90 },
      { s: 1765, latFrac: 0.14, radius: 1.75 },
      { s: 1915, latFrac: -0.16, radius: 1.80 },
    ];
    for (let i = 0; i < puddlePlan.length; i++) {
      const def = puddlePlan[i];
      if (def.s >= this.totalLength - 35) continue;
      const sample = this.getSampleAtS(def.s);
      const halfRoad = sample.roadWidth * 0.5;
      const clampedFrac = Math.max(-0.34, Math.min(0.34, def.latFrac));
      const lat = clampedFrac * sample.roadWidth;
      const crownT = Math.abs(lat) / halfRoad;
      const crown = (1 - crownT * crownT * (3 - 2 * crownT)) * 0.025;
      const worldPos = sample.pos
        .clone()
        .addScaledVector(sample.left, lat)
        .addScaledVector(sample.up, 0.03 + crown);
      this.puddles.push({
        s: sample.s,
        lateralOffset: lat,
        radius: def.radius,
        worldPos,
        up: sample.up.clone(),
        inWetZone: sample.isWetZone,
      });
    }

    // Merge gas station forecourt & exit apron puddles for splash bursts on drive-out
    for (let i = 0; i < GAS_STATION_PUDDLES.length; i++) {
      const sp = GAS_STATION_PUDDLES[i];
      this.puddles.push({
        s: sp.z,
        lateralOffset: sp.x,
        radius: sp.radius,
        worldPos: new THREE.Vector3(sp.x, sp.y, sp.z),
        up: new THREE.Vector3(0, 1, 0),
        inWetZone: false,
      });
    }
  }

  getSampleAtS(s: number): TrackSample {
    if (s <= this.samples[0].s) return this.samples[0];
    const last = this.samples[this.samples.length - 1];
    if (s >= last.s) return last;

    let lo = 0;
    let hi = this.samples.length - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (this.samples[mid].s <= s) lo = mid;
      else hi = mid;
    }
    return this.samples[lo];
  }

  getSampleAtFraction(frac: number): TrackSample {
    const s = Math.max(0, Math.min(1, frac)) * this.totalLength;
    return this.getSampleAtS(s);
  }

  getStartTransform(): { pos: THREE.Vector3; yaw: number; sample: TrackSample } {
    const sample = this.getSampleAtS(0);
    const yaw = Math.atan2(sample.tangent.x, sample.tangent.z);
    return {
      pos: sample.pos.clone(),
      yaw,
      sample,
    };
  }

  /**
   * Projects world (x, z) onto the best adjacent segment around `bestIdx`.
   * Returns `{ idxA, idxB, t }` where `t ∈ [0, 1]` smoothly interpolates A -> B.
   */
  private projectOntoAdjacentSegment(
    x: number,
    z: number,
    bestIdx: number
  ): { idxA: number; idxB: number; t: number; distSq: number } {
    const lastIdx = this.samples.length - 1;
    let chosenA = bestIdx;
    let chosenB = bestIdx;
    let chosenT = 0;
    let bestDistSq = Infinity;

    for (let offset = -1; offset <= 0; offset++) {
      const aIdx = bestIdx + offset;
      const bIdx = aIdx + 1;
      if (aIdx < 0 || bIdx > lastIdx) continue;

      const pa = this.samples[aIdx].pos;
      const pb = this.samples[bIdx].pos;
      const abx = pb.x - pa.x;
      const abz = pb.z - pa.z;
      const lenSq = abx * abx + abz * abz;
      const rawT = lenSq > 1e-6 ? ((x - pa.x) * abx + (z - pa.z) * abz) / lenSq : 0;
      const t = rawT < 0 ? 0 : rawT > 1 ? 1 : rawT;
      const px = pa.x + abx * t;
      const pz = pa.z + abz * t;
      const dx = x - px;
      const dz = z - pz;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        chosenA = aIdx;
        chosenB = bIdx;
        chosenT = t;
      }
    }

    const out = this.projOut;
    out.idxA = chosenA;
    out.idxB = chosenB;
    out.t = chosenT;
    out.distSq = bestDistSq;
    return out;
  }

  /**
   * Fast O(1) spatial hash query finding closest track sample to world (x, z).
   * If hintIndex is supplied, checks local window first so hairpin stacking
   * never snaps to another switchback tier.
   */
  findNearestSampleIndex(x: number, z: number, hintIndex?: number): number {
    let bestIdx = -1;
    let bestDistSq = Infinity;

    if (hintIndex !== undefined && hintIndex >= 0 && hintIndex < this.samples.length) {
      const win = 28;
      const lo = Math.max(0, hintIndex - win);
      const hi = Math.min(this.samples.length - 1, hintIndex + win);
      for (let i = lo; i <= hi; i++) {
        const p = this.samples[i].pos;
        const dx = x - p.x;
        const dz = z - p.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestDistSq) {
          bestDistSq = d2;
          bestIdx = i;
        }
      }
      if (bestDistSq < 34 * 34) {
        return bestIdx;
      }
    }

    const cx = Math.floor(x / this.cellSize);
    const cz = Math.floor(z / this.cellSize);
    for (let ring = 0; ring <= 4; ring++) {
      for (let ox = -ring; ox <= ring; ox++) {
        for (let oz = -ring; oz <= ring; oz++) {
          if (Math.max(Math.abs(ox), Math.abs(oz)) !== ring) continue;
          const bucket = this.spatialGrid.get(`${cx + ox},${cz + oz}`);
          if (!bucket) continue;
          for (let k = 0; k < bucket.length; k++) {
            const idx = bucket[k];
            const p = this.samples[idx].pos;
            const dx = x - p.x;
            const dz = z - p.z;
            const d2 = dx * dx + dz * dz;
            if (d2 < bestDistSq) {
              bestDistSq = d2;
              bestIdx = idx;
            }
          }
        }
      }
      if (bestIdx !== -1 && ring >= 1) break;
    }

    if (bestIdx === -1) {
      for (let i = 0; i < this.samples.length; i += 4) {
        const p = this.samples[i].pos;
        const dx = x - p.x;
        const dz = z - p.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestDistSq) {
          bestDistSq = d2;
          bestIdx = i;
        }
      }
    }
    return bestIdx;
  }

  /**
   * Nearest segment-interpolated distance, road height, and bank drop for
   * heightfield generation and strict multi-tier scenery clearance checks.
   * Reuses a pre-allocated output object (do not retain reference across calls).
   */
  queryTerrainSample(x: number, z: number): TerrainSampleQuery {
    const cx = Math.floor(x / this.cellSize);
    const cz = Math.floor(z / this.cellSize);
    let bestIdx = -1;
    let bestDistSq = Infinity;

    for (let ring = 0; ring <= 4; ring++) {
      for (let ox = -ring; ox <= ring; ox++) {
        for (let oz = -ring; oz <= ring; oz++) {
          if (Math.max(Math.abs(ox), Math.abs(oz)) !== ring) continue;
          const bucket = this.spatialGrid.get(`${cx + ox},${cz + oz}`);
          if (!bucket) continue;
          for (let k = 0; k < bucket.length; k++) {
            const idx = bucket[k];
            const p = this.samples[idx].pos;
            const dx = x - p.x;
            const dz = z - p.z;
            const d2 = dx * dx + dz * dz;
            if (d2 < bestDistSq) {
              bestDistSq = d2;
              bestIdx = idx;
            }
          }
        }
      }
      if (bestIdx !== -1 && ring >= 1) break;
    }

    const out = this.terrainOut;
    if (bestIdx === -1) {
      out.dist = 999;
      out.roadY = 0;
      out.bankDrop = 0;
      out.lateralOffset = 0;
      out.sample = this.samples[0];
      return out;
    }

    const proj = this.projectOntoAdjacentSegment(x, z, bestIdx);
    const sa = this.samples[proj.idxA];
    const sb = this.samples[proj.idxB];
    const t = proj.t;

    const px = sa.pos.x + (sb.pos.x - sa.pos.x) * t;
    const py = sa.pos.y + (sb.pos.y - sa.pos.y) * t;
    const pz = sa.pos.z + (sb.pos.z - sa.pos.z) * t;

    const lx = sa.left.x + (sb.left.x - sa.left.x) * t;
    const ly = sa.left.y + (sb.left.y - sa.left.y) * t;
    const lz = sa.left.z + (sb.left.z - sa.left.z) * t;

    const dx = x - px;
    const dz = z - pz;
    const nearest = t < 0.5 ? sa : sb;
    const halfTotal = nearest.roadWidth * 0.5 + nearest.shoulderWidth;

    out.dist = Math.sqrt(proj.distSq);
    out.roadY = py;
    out.bankDrop = Math.abs(ly) * halfTotal;
    out.lateralOffset = dx * lx + dz * lz;
    out.sample = nearest;
    return out;
  }

  /**
   * Zero-allocation segment-interpolated track query for 120 Hz vehicle physics.
   * Reuses a pre-allocated TrackQueryResult object (do not retain reference across calls).
   */
  queryTrack(
    x: number,
    z: number,
    weather: WeatherPreset,
    hintIndex?: number
  ): TrackQueryResult {
    const bestIdx = this.findNearestSampleIndex(x, z, hintIndex);
    const proj = this.projectOntoAdjacentSegment(x, z, bestIdx);
    const sa = this.samples[proj.idxA];
    const sb = this.samples[proj.idxB];
    const t = proj.t;
    const invT = 1 - t;

    const i0 = proj.idxA > 0 ? proj.idxA - 1 : 0;
    const i3 = proj.idxB < this.samples.length - 1 ? proj.idxB + 1 : this.samples.length - 1;
    const s0 = this.samples[i0];
    const s3 = this.samples[i3];

    const out = this.queryOut;
    out.roadPoint.set(
      sa.pos.x * invT + sb.pos.x * t,
      catmullRom(s0.pos.y, sa.pos.y, sb.pos.y, s3.pos.y, t),
      sa.pos.z * invT + sb.pos.z * t
    );
    out.tangent.set(
      catmullRom(s0.tangent.x, sa.tangent.x, sb.tangent.x, s3.tangent.x, t),
      catmullRom(s0.tangent.y, sa.tangent.y, sb.tangent.y, s3.tangent.y, t),
      catmullRom(s0.tangent.z, sa.tangent.z, sb.tangent.z, s3.tangent.z, t)
    ).normalize();
    out.left.set(
      sa.left.x * invT + sb.left.x * t,
      sa.left.y * invT + sb.left.y * t,
      sa.left.z * invT + sb.left.z * t
    ).normalize();
    out.right.copy(out.left).negate();
    out.up.set(
      catmullRom(s0.up.x, sa.up.x, sb.up.x, s3.up.x, t),
      catmullRom(s0.up.y, sa.up.y, sb.up.y, s3.up.y, t),
      catmullRom(s0.up.z, sa.up.z, sb.up.z, s3.up.z, t)
    ).normalize();

    const roadWidth = sa.roadWidth * invT + sb.roadWidth * t;
    const shoulderWidth = sa.shoulderWidth * invT + sb.shoulderWidth * t;
    const curvature = sa.curvature * invT + sb.curvature * t;
    const snowFactor = sa.snowFactor * invT + sb.snowFactor * t;
    const isWetZone = t < 0.5 ? sa.isWetZone : sb.isWetZone;

    const dx = x - out.roadPoint.x;
    const dz = z - out.roadPoint.z;
    // Signed lateral offset (+ = left, - = right)
    const lateralOffset = dx * out.left.x + dz * out.left.z;
    const distanceAbs = Math.abs(lateralOffset);

    const halfRoad = roadWidth * 0.5;
    const halfShoulder = halfRoad + shoulderWidth;

    // Exact banking height matches roadMesh vertices: s.pos + s.left * lat + s.up * yOffset
    const clampedLat = Math.max(-halfShoulder, Math.min(halfShoulder, lateralOffset));
    const asphaltLift = 0.03;
    let shoulderDrop: number;
    if (distanceAbs > halfRoad) {
      const shT = Math.min(1, (distanceAbs - halfRoad) / shoulderWidth);
      shoulderDrop = -(shT * shT * (3 - 2 * shT)) * 0.09;
    } else {
      const crownT = distanceAbs / halfRoad;
      shoulderDrop = (1 - crownT * crownT * (3 - 2 * crownT)) * 0.025;
    }
    const roadY =
      out.roadPoint.y + out.left.y * clampedLat + out.up.y * (asphaltLift + shoulderDrop);

    let surfaceType: SurfaceType;
    if (distanceAbs <= halfRoad) {
      if (isWetZone || weather === 'monsoon') {
        surfaceType = 'wet_tarmac';
      } else if (weather === 'snow' && snowFactor > 0.35) {
        surfaceType = 'snow_shoulder';
      } else {
        surfaceType = 'tarmac';
      }
    } else if (distanceAbs <= halfShoulder) {
      surfaceType = snowFactor > 0.3 || weather === 'snow' ? 'snow_shoulder' : 'gravel_shoulder';
    } else {
      surfaceType = 'offroad';
    }

    out.sampleIndex = t < 0.5 ? proj.idxA : proj.idxB;
    out.s = sa.s * invT + sb.s * t;
    out.roadY = roadY;
    out.lateralOffset = lateralOffset;
    out.distanceAbs = distanceAbs;
    out.curvature = curvature;
    out.roadWidth = roadWidth;
    out.shoulderWidth = shoulderWidth;
    out.isWetZone = isWetZone;
    out.snowFactor = snowFactor;
    out.surfaceType = surfaceType;
    return out;
  }
}
