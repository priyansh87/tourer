import * as THREE from 'three';
import { TRACK_CONTROL_POINTS, TRACK_ZONES } from './trackData';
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

const WORLD_UP = new THREE.Vector3(0, 1, 0);

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export class TrackSpline {
  readonly curve: THREE.CatmullRomCurve3;
  readonly samples: TrackSample[] = [];
  readonly totalLength: number;
  readonly startLengthOffset: number; // where s = 0 starts (past the -20m lead-in)
  readonly sampleCount = 1200;
  readonly boundsMin = new THREE.Vector3(Infinity, Infinity, Infinity);
  readonly boundsMax = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
  readonly sectorLengths: [number, number, number];

  private readonly cellSize = 18;
  private readonly spatialGrid = new Map<string, number[]>();

  constructor() {
    this.curve = new THREE.CatmullRomCurve3(TRACK_CONTROL_POINTS, false, 'centripetal', 0.5);
    const rawLength = this.curve.getLength();

    // Find start offset corresponding to point (0, 0, 0) ~ 20m past control point 0
    this.startLengthOffset = 20;
    this.totalLength = rawLength - this.startLengthOffset - 40; // keep 40m runoff after finish

    const N = this.sampleCount;
    const rawPositions: THREE.Vector3[] = [];
    const rawU: number[] = [];

    // Sample uniformly across the full curve including lead-in/runoff
    const totalSamples = N;
    for (let i = 0; i < totalSamples; i++) {
      const u = i / (totalSamples - 1);
      const pt = this.curve.getPointAt(u);
      rawPositions.push(pt);
      rawU.push(u);
      this.boundsMin.min(pt);
      this.boundsMax.max(pt);
    }

    // Compute tangents & signed horizontal curvature
    const rawCurv: number[] = new Array(totalSamples).fill(0);
    const rawTangents: THREE.Vector3[] = [];
    for (let i = 0; i < totalSamples; i++) {
      const prev = rawPositions[Math.max(0, i - 1)];
      const next = rawPositions[Math.min(totalSamples - 1, i + 1)];
      const tan = new THREE.Vector3().subVectors(next, prev).normalize();
      rawTangents.push(tan);
    }

    // Smoothed curvature via finite difference on horizontal heading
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

      // Never use computeFrenetFrames: build horizontal right = normalize(cross(tangent, WORLD_UP))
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

      // Road slightly wider on tight hairpins, sleeker on gorge straightaways
      const hairpinBoost = smoothstep(0.015, 0.045, Math.abs(curv)) * 1.5;
      const roadWidth = 8.4 + hairpinBoost;
      const shoulderWidth = 1.45;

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

      // Register in 2D spatial hash grid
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
  }

  getSampleAtS(s: number): TrackSample {
    if (s <= this.samples[0].s) return this.samples[0];
    const last = this.samples[this.samples.length - 1];
    if (s >= last.s) return last;

    // Binary search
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
   * Fast O(1) spatial hash query finding closest track sample to world (x, z).
   * If hintIndex is supplied, checks local window first so hairpin stacking
   * never snaps to another switchback tier!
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

    // Fallback: search neighboring spatial grid cells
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
      // Final brute-force fallback (only for far terrain vertices)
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
   * Nearest distance & elevation query for heightfield generation (no hint).
   */
  queryTerrainSample(x: number, z: number): {
    dist: number;
    roadY: number;
    lateralOffset: number;
    sample: TrackSample;
  } {
    const cx = Math.floor(x / this.cellSize);
    const cz = Math.floor(z / this.cellSize);
    let bestIdx = -1;
    let bestDistSq = Infinity;

    for (let ring = 0; ring <= 3; ring++) {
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
      // Vertex is far from the road (> 70 m)
      return {
        dist: 999,
        roadY: 0,
        lateralOffset: 0,
        sample: this.samples[0],
      };
    }

    const s = this.samples[bestIdx];
    const dx = x - s.pos.x;
    const dz = z - s.pos.z;
    const dist = Math.sqrt(bestDistSq);
    const lat = dx * s.left.x + dz * s.left.z;
    return {
      dist,
      roadY: s.pos.y,
      lateralOffset: lat,
      sample: s,
    };
  }

  queryTrack(
    x: number,
    z: number,
    weather: WeatherPreset,
    hintIndex?: number
  ): TrackQueryResult {
    const idx = this.findNearestSampleIndex(x, z, hintIndex);
    const s = this.samples[idx];
    const dx = x - s.pos.x;
    const dz = z - s.pos.z;
    // Signed lateral offset (+ = left, - = right)
    const lateralOffset = dx * s.left.x + dz * s.left.z;
    const distanceAbs = Math.abs(lateralOffset);

    // Account for banking so car sits flush across sloped camber
    const bankY = Math.sin(s.bankAngle) * lateralOffset;
    // Clamp bankY offset outside road shoulder
    const clampedLat = Math.max(
      -(s.roadWidth * 0.5 + s.shoulderWidth),
      Math.min(s.roadWidth * 0.5 + s.shoulderWidth, lateralOffset)
    );
    const roadY = s.pos.y + Math.sin(s.bankAngle) * clampedLat + (distanceAbs > s.roadWidth * 0.5 ? -0.06 : 0);
    void bankY;

    const halfRoad = s.roadWidth * 0.5;
    const halfShoulder = halfRoad + s.shoulderWidth;
    let surfaceType: SurfaceType;
    if (distanceAbs <= halfRoad) {
      if (s.isWetZone || weather === 'monsoon') {
        surfaceType = 'wet_tarmac';
      } else if (weather === 'snow' && s.snowFactor > 0.35) {
        surfaceType = 'snow_shoulder';
      } else {
        surfaceType = 'tarmac';
      }
    } else if (distanceAbs <= halfShoulder) {
      surfaceType = s.snowFactor > 0.3 || weather === 'snow' ? 'snow_shoulder' : 'gravel_shoulder';
    } else {
      surfaceType = 'offroad';
    }

    return {
      sampleIndex: idx,
      s: s.s,
      roadY,
      roadPoint: s.pos,
      lateralOffset,
      distanceAbs,
      tangent: s.tangent,
      right: s.right,
      left: s.left,
      up: s.up,
      curvature: s.curvature,
      roadWidth: s.roadWidth,
      shoulderWidth: s.shoulderWidth,
      isWetZone: s.isWetZone,
      snowFactor: s.snowFactor,
      surfaceType,
    };
  }
}
