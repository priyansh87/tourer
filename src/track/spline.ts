import * as THREE from 'three';
import {
  findComplexAtS,
  ROAD_WATERFALL_STATIONS,
  ROUTE_SEGMENTS,
  TRACK_ZONES,
  ZONE_META,
  ZONE_ORDER,
  type RouteSegmentConfig,
  type SegmentKind,
} from './trackData';
import { GAS_STATION_PUDDLES } from '../world/gasStationConfig';
import type { RouteZoneId, SurfaceType, WeatherPreset } from '../types';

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
  zone: RouteZoneId;
  segmentKind: SegmentKind;
  cliffSide: 1 | -1 | 0;
  guardrailLeft: boolean;
  guardrailRight: boolean;
  retainingWallSide: 1 | -1 | 0;
  isBridge: boolean;
  isTunnel: boolean;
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
  zone: RouteZoneId;
  isBridge: boolean;
  isTunnel: boolean;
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

export interface ZoneCheckpoint {
  zone: RouteZoneId;
  name: string;
  shortName: string;
  startS: number;
  endS: number;
}

interface CompiledSegSpan {
  startS: number;
  endS: number;
  seg: RouteSegmentConfig;
}

const WORLD_UP = new THREE.Vector3(0, 1, 0);
const DEG2RAD = Math.PI / 180;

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

function compileRouteControlPoints(): {
  controlPoints: THREE.Vector3[];
  spans: CompiledSegSpan[];
  leadInLength: number;
  runoffLength: number;
  routeLength: number;
} {
  const leadInLength = 20;
  const runoffLength = 40;
  const controlPoints: THREE.Vector3[] = [
    new THREE.Vector3(0, 0, -leadInLength),
    new THREE.Vector3(0, 0, -10),
    new THREE.Vector3(0, 0, 0),
  ];

  const spans: CompiledSegSpan[] = [];
  let x = 0;
  let y = 0;
  let z = 0;
  let yaw = 0; // + = LEFT (+X from +Z)
  let sAccum = 0;

  // Integrate each segment at 2 m substeps using raised-cosine curvature envelopes
  // so curvature is C1-continuous (0 at every segment boundary — zero kinks!)
  for (let si = 0; si < ROUTE_SEGMENTS.length; si++) {
    const seg = ROUTE_SEGMENTS[si];
    const startS = sAccum;
    const endS = startS + seg.length;
    spans.push({ startS, endS, seg });

    const grade = Math.max(-0.1, Math.min(0.1, seg.gradePct / 100));
    const bump = seg.bumpHeight ?? 0;
    const turnRad = (seg.turnDeg ?? 0) * DEG2RAD;
    const steps = Math.max(8, Math.round(seg.length / 2));
    const ds = seg.length / steps;
    const yStart = y;
    const yawStart = yaw;

    // Emit control points roughly every 10 m (finer 6 m on hairpins so spline hugs the curve cleanly)
    const cpStride = seg.kind === 'hairpin' ? 3 : 6;

    for (let k = 1; k <= steps; k++) {
      const t = k / steps;
      const tMid = (k - 0.5) / steps;

      let yawAtMid = yawStart;
      if (seg.kind === 'sweeper' || seg.kind === 'hairpin') {
        // Raised-cosine integral: u(t) = t - sin(2*pi*t)/(2*pi)
        const u = tMid - Math.sin(Math.PI * 2 * tMid) / (Math.PI * 2);
        yawAtMid = yawStart + turnRad * u;
      } else if (seg.kind === 's_bend' || seg.kind === 'crest' || seg.kind === 'dip') {
        // Smooth S-bend/undulating curve so entry/exit yaw are identical and no long straights form
        const sCurve = 0.5 * (1 - Math.cos(Math.PI * 2 * tMid));
        yawAtMid = yawStart + turnRad * 0.65 * sCurve;
      }

      const horizScale = 1 / Math.sqrt(1 + grade * grade);
      x += Math.sin(yawAtMid) * ds * horizScale;
      z += Math.cos(yawAtMid) * ds * horizScale;

      const arch = bump !== 0 ? bump * 0.5 * (1 - Math.cos(Math.PI * 2 * t)) : 0;
      y = yStart + grade * seg.length * t + arch;

      if (k === steps || k % cpStride === 0) {
        controlPoints.push(new THREE.Vector3(x, y, z));
      }
    }

    if (seg.kind === 'sweeper' || seg.kind === 'hairpin') {
      yaw = yawStart + turnRad;
    } else {
      yaw = yawStart;
    }
    sAccum = endS;
  }

  // Smooth 40 m runoff past the summit finish line
  for (let d = 10; d <= runoffLength; d += 10) {
    controlPoints.push(
      new THREE.Vector3(
        x + Math.sin(yaw) * d,
        y,
        z + Math.cos(yaw) * d
      )
    );
  }

  return {
    controlPoints,
    spans,
    leadInLength,
    runoffLength,
    routeLength: sAccum,
  };
}

function findSpanAtS(spans: CompiledSegSpan[], s: number): CompiledSegSpan {
  if (s <= 0) return spans[0];
  const last = spans[spans.length - 1];
  if (s >= last.endS) return last;
  let lo = 0;
  let hi = spans.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (spans[mid].endS < s) lo = mid + 1;
    else hi = mid;
  }
  return spans[lo];
}

/**
 * Single source of truth for Manali Tourer's 12.0 km road centerline, banking,
 * surface zones, structural flags (guardrails, retaining walls, bridge, tunnel),
 * scenery clearance queries, and physics ground height.
 */
export class TrackSpline {
  readonly curve: THREE.CatmullRomCurve3;
  readonly samples: TrackSample[] = [];
  readonly totalLength: number;
  readonly startLengthOffset: number;
  readonly sampleCount: number;
  readonly boundsMin = new THREE.Vector3(Infinity, Infinity, Infinity);
  readonly boundsMax = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
  readonly sectorLengths: [number, number, number];
  readonly zoneCheckpoints: ZoneCheckpoint[] = [];
  readonly puddles: TrackPuddle[] = [];
  readonly bridgeRange: { startS: number; endS: number } = { startS: -1, endS: -1 };
  readonly tunnelRange: { startS: number; endS: number } = { startS: -1, endS: -1 };

  private readonly cellSize = 24;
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
    shoulderWidth: 1.5,
    isWetZone: false,
    snowFactor: 0,
    surfaceType: 'tarmac',
    zone: 'forest',
    isBridge: false,
    isTunnel: false,
  };

  private readonly terrainOut: TerrainSampleQuery;
  private readonly projOut = { idxA: 0, idxB: 0, t: 0, distSq: 0 };

  constructor() {
    const compiled = compileRouteControlPoints();
    this.curve = new THREE.CatmullRomCurve3(compiled.controlPoints, false, 'centripetal', 0.5);
    const rawLength = this.curve.getLength();

    this.startLengthOffset = compiled.leadInLength;
    this.totalLength = rawLength - compiled.leadInLength - compiled.runoffLength;
    this.sampleCount = Math.max(2000, Math.round(rawLength / 2.0));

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

    const window = 4;
    for (let i = 0; i < totalSamples; i++) {
      const i0 = Math.max(0, i - window);
      const i1 = Math.min(totalSamples - 1, i + window);
      const p0 = rawPositions[i0];
      const p1 = rawPositions[i1];
      const t0 = rawTangents[i0];
      const t1 = rawTangents[i1];
      const ds = Math.max(0.5, p0.distanceTo(p1));

      const y0 = Math.atan2(t0.x, t0.z);
      const y1 = Math.atan2(t1.x, t1.z);
      let dYaw = y1 - y0;
      while (dYaw > Math.PI) dYaw -= Math.PI * 2;
      while (dYaw < -Math.PI) dYaw += Math.PI * 2;
      rawCurv[i] = dYaw / ds;
    }

    // Smooth curvature slightly for natural banking & rail transitions
    const smoothedCurv = new Array<number>(totalSamples).fill(0);
    for (let i = 0; i < totalSamples; i++) {
      let sum = 0;
      let count = 0;
      for (let k = -3; k <= 3; k++) {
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

    const zoneStartMap = new Map<RouteZoneId, number>();
    const zoneEndMap = new Map<RouteZoneId, number>();

    for (let i = 0; i < totalSamples; i++) {
      const sRaw = rawU[i] * rawLength;
      const s = sRaw - this.startLengthOffset;
      const span = findSpanAtS(compiled.spans, s);
      const seg = span.seg;
      const segIdx = compiled.spans.indexOf(span);
      const prevSpan = compiled.spans[Math.max(0, segIdx - 1)];
      const nextSpan = compiled.spans[Math.min(compiled.spans.length - 1, segIdx + 1)];

      // Smoothly blend road width across segment boundaries
      const distFromStart = s - span.startS;
      const distToEnd = span.endS - s;
      let roadWidth = seg.widthM;
      if (distFromStart < 25 && prevSpan !== span) {
        roadWidth =
          prevSpan.seg.widthM +
          (seg.widthM - prevSpan.seg.widthM) * smoothstep(0, 25, distFromStart);
      } else if (distToEnd < 25 && nextSpan !== span) {
        roadWidth =
          seg.widthM +
          (nextSpan.seg.widthM - seg.widthM) * smoothstep(0, 25, 25 - distToEnd);
      }

      const pos = rawPositions[i];
      const tangent = rawTangents[i];
      const curv = smoothedCurv[i];

      const rightFlat = new THREE.Vector3().crossVectors(tangent, WORLD_UP);
      if (rightFlat.lengthSq() < 1e-6) {
        rightFlat.set(-1, 0, 0);
      } else {
        rightFlat.normalize();
      }
      const upFlat = new THREE.Vector3().crossVectors(rightFlat, tangent).normalize();

      const isBridge = seg.kind === 'bridge' && s >= span.startS && s <= span.endS;
      const isTunnel = seg.kind === 'tunnel' && s >= span.startS && s <= span.endS;

      if (isBridge) {
        if (this.bridgeRange.startS < 0) this.bridgeRange.startS = s;
        this.bridgeRange.endS = s;
      }
      if (isTunnel) {
        if (this.tunnelRange.startS < 0) this.tunnelRange.startS = s;
        this.tunnelRange.endS = s;
      }

      // Banking into fast bends (disabled on bridges & inside tunnel)
      const bankAngle =
        isBridge || isTunnel ? 0 : Math.max(-0.095, Math.min(0.095, curv * 1.65));
      const up = upFlat.clone().applyAxisAngle(tangent, -bankAngle).normalize();
      const right = new THREE.Vector3().crossVectors(tangent, up).normalize();
      const left = right.clone().negate();

      const shoulderWidth = isBridge || isTunnel ? 0.5 : 1.5;
      const isWetZone = !isTunnel && sRaw >= wetStartS && sRaw <= wetEndS;
      const snowFactor = isTunnel
        ? 0
        : smoothstep(TRACK_ZONES.snowStartY, TRACK_ZONES.snowFullY, pos.y);

      // Guardrails: strictly respect segment config, leaving gas station exit & complex driveways open
      const stationExitOpen = s >= -24 && s <= 18;
      const cpx = findComplexAtS(s);
      const complexOpen = cpx !== null && s >= cpx.sStart + 5 && s <= cpx.sEnd - 5;
      const autoRailL = !isTunnel && curv < -0.0095;
      const autoRailR = !isTunnel && curv > 0.0095;
      let guardrailLeft = Boolean(seg.guardrailLeft || autoRailL);
      let guardrailRight = !stationExitOpen && Boolean(seg.guardrailRight || autoRailR);
      let retainingWallSide: 1 | -1 | 0 = seg.retainingWallSide ?? 0;
      if (complexOpen && cpx) {
        if (cpx.side === -1) guardrailRight = false;
        else guardrailLeft = false;
        if (retainingWallSide === cpx.side) retainingWallSide = 0;
      }

      if (s >= 0 && s <= this.totalLength) {
        if (!zoneStartMap.has(seg.zone)) zoneStartMap.set(seg.zone, s);
        zoneEndMap.set(seg.zone, s);
      }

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
        zone: seg.zone,
        segmentKind: seg.kind,
        cliffSide: seg.cliffSide ?? 0,
        guardrailLeft,
        guardrailRight,
        retainingWallSide,
        isBridge,
        isTunnel,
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

    for (let i = 0; i < ZONE_ORDER.length; i++) {
      const zId = ZONE_ORDER[i];
      const meta = ZONE_META[zId];
      const startS = zoneStartMap.get(zId) ?? (i / 5) * this.totalLength;
      const endS = zoneEndMap.get(zId) ?? ((i + 1) / 5) * this.totalLength;
      this.zoneCheckpoints.push({
        zone: zId,
        name: meta.name,
        shortName: meta.shortName,
        startS,
        endS: i === ZONE_ORDER.length - 1 ? this.totalLength : endS,
      });
    }

    this.sectorLengths = [
      this.zoneCheckpoints[0].endS,
      this.zoneCheckpoints[2].endS,
      this.totalLength,
    ];

    this.terrainOut = {
      dist: 999,
      roadY: 0,
      bankDrop: 0,
      lateralOffset: 0,
      sample: this.samples[0],
    };

    // Deterministic road puddles outside the tunnel spanning the 12 km stage
    for (let sPos = 34; sPos < this.totalLength - 40; sPos += 240) {
      const sample = this.getSampleAtS(sPos);
      if (sample.isTunnel || sample.isBridge) continue;
      const halfRoad = sample.roadWidth * 0.5;
      const latFrac = ((Math.round(sPos / 240) % 5) - 2) * 0.12;
      const lat = latFrac * sample.roadWidth;
      const crownT = Math.abs(lat) / halfRoad;
      const crown = (1 - crownT * crownT * (3 - 2 * crownT)) * 0.025;
      const worldPos = sample.pos
        .clone()
        .addScaledVector(sample.left, lat)
        .addScaledVector(sample.up, 0.03 + crown);
      this.puddles.push({
        s: sample.s,
        lateralOffset: lat,
        radius: sample.isWetZone ? 2.35 : 1.9,
        worldPos,
        up: sample.up.clone(),
        inWetZone: sample.isWetZone,
      });
    }

    // Add full-width splash puddles at cliff-to-road waterfall crossings
    for (let i = 0; i < ROAD_WATERFALL_STATIONS.length; i++) {
      const wfS = ROAD_WATERFALL_STATIONS[i];
      const sample = this.getSampleAtS(wfS);
      for (const lat of [-2.6, 0, 2.6]) {
        const worldPos = sample.pos
          .clone()
          .addScaledVector(sample.left, lat)
          .addScaledVector(sample.up, 0.05);
        this.puddles.push({
          s: sample.s,
          lateralOffset: lat,
          radius: 3.4,
          worldPos,
          up: sample.up.clone(),
          inWetZone: true,
        });
      }
    }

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

  isInComplexCourtyard(s: number, lateralOffset: number): boolean {
    const cpx = findComplexAtS(s);
    if (!cpx) return false;
    const sample = this.getSampleAtS(s);
    const out = lateralOffset * cpx.side;
    const halfRoad = sample.roadWidth * 0.5;
    return out >= halfRoad - 0.5 && out <= halfRoad + cpx.depthM + 1.0;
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

  findNearestSampleIndex(x: number, z: number, hintIndex?: number): number {
    let bestIdx = -1;
    let bestDistSq = Infinity;

    if (hintIndex !== undefined && hintIndex >= 0 && hintIndex < this.samples.length) {
      const win = 40;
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
      for (let i = 0; i < this.samples.length; i += 6) {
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

    const nearest = t < 0.5 ? sa : sb;
    const roadWidth = sa.roadWidth * invT + sb.roadWidth * t;
    const shoulderWidth = sa.shoulderWidth * invT + sb.shoulderWidth * t;
    const curvature = sa.curvature * invT + sb.curvature * t;
    const snowFactor = sa.snowFactor * invT + sb.snowFactor * t;
    const isWetZone = nearest.isWetZone;

    const dx = x - out.roadPoint.x;
    const dz = z - out.roadPoint.z;
    const lateralOffset = dx * out.left.x + dz * out.left.z;
    const distanceAbs = Math.abs(lateralOffset);

    const halfRoad = roadWidth * 0.5;
    const halfShoulder = halfRoad + shoulderWidth;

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
      if (nearest.isTunnel) {
        surfaceType = 'tarmac';
      } else if (isWetZone || weather === 'monsoon') {
        surfaceType = 'wet_tarmac';
      } else if (weather === 'snow' && snowFactor > 0.35) {
        surfaceType = 'snow_shoulder';
      } else {
        surfaceType = 'tarmac';
      }
    } else if (distanceAbs <= halfShoulder) {
      surfaceType =
        nearest.isTunnel || nearest.isBridge
          ? 'tarmac'
          : snowFactor > 0.3 || weather === 'snow'
            ? 'snow_shoulder'
            : 'gravel_shoulder';
    } else {
      surfaceType = 'offroad';
    }

    out.sampleIndex = nearest.index;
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
    out.zone = nearest.zone;
    out.isBridge = nearest.isBridge;
    out.isTunnel = nearest.isTunnel;
    return out;
  }
}
