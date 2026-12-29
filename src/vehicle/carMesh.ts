import * as THREE from 'three';
import type { VehicleTelemetry } from '../types';

export interface SupraCarMesh {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  exteriorShell: THREE.Group;
  hoodOnlyMesh: THREE.Group;
  frontWheels: THREE.Group[];
  rearWheels: THREE.Group[];
  brakeLightMat: THREE.MeshStandardMaterial;
  headlightL: THREE.SpotLight;
  headlightR: THREE.SpotLight;
  flameMesh: THREE.Mesh;
  update(telemetry: VehicleTelemetry, pos: THREE.Vector3, time: number): void;
  setCockpitVisibility(inCockpit: boolean): void;
  dispose(): void;
}

interface LoftStation {
  x: number;
  hw: number;
  lowY: number;
  shY: number;
  topY: number;
  roofHw: number;
}

// Preserved GT sedan body specification (x = 0 rear bumper, 4.95 nose; y = 0 ground)
const RAW_STATIONS: LoftStation[] = [
  { x: 0.00, hw: 0.80, lowY: 0.38, shY: 0.82, topY: 0.92, roofHw: 0.66 },
  { x: 0.20, hw: 0.91, lowY: 0.28, shY: 0.90, topY: 1.02, roofHw: 0.74 },
  { x: 0.60, hw: 0.96, lowY: 0.22, shY: 0.94, topY: 1.00, roofHw: 0.77 },
  { x: 0.95, hw: 0.98, lowY: 0.20, shY: 0.95, topY: 1.04, roofHw: 0.75 },
  { x: 1.45, hw: 0.95, lowY: 0.16, shY: 0.90, topY: 1.24, roofHw: 0.65 },
  { x: 2.05, hw: 0.93, lowY: 0.14, shY: 0.88, topY: 1.36, roofHw: 0.62 },
  { x: 2.75, hw: 0.93, lowY: 0.14, shY: 0.87, topY: 1.32, roofHw: 0.62 },
  { x: 3.35, hw: 0.94, lowY: 0.16, shY: 0.86, topY: 0.98, roofHw: 0.74 },
  { x: 3.95, hw: 0.96, lowY: 0.20, shY: 0.84, topY: 0.90, roofHw: 0.76 },
  { x: 4.50, hw: 0.91, lowY: 0.20, shY: 0.72, topY: 0.78, roofHw: 0.68 },
  { x: 4.95, hw: 0.72, lowY: 0.24, shY: 0.55, topY: 0.62, roofHw: 0.50 },
];

const Z_SHIFT = -2.45;
const ARCH_X_REAR = 0.95;
const ARCH_X_FRONT = 3.95;
const ARCH_CENTER_Y = 0.345;
const ARCH_RADIUS = 0.415; // Crisp even 7 cm radial gap around 0.345 m tyre
const WHEEL_RADIUS = 0.345;
const WHEEL_WIDTH = 0.25;
const WHEEL_TRACK_HALF = 0.805;

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

function computePchipSlopes(xs: number[], ys: number[]): number[] {
  const n = xs.length;
  const h: number[] = [];
  const d: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    h.push(xs[i + 1] - xs[i]);
    d.push((ys[i + 1] - ys[i]) / h[i]);
  }
  const m = new Array<number>(n).fill(0);
  m[0] = ((2 * h[0] + h[1]) * d[0] - h[0] * d[1]) / (h[0] + h[1]);
  if (Math.sign(m[0]) !== Math.sign(d[0])) m[0] = 0;
  else if (Math.abs(m[0]) > 3 * Math.abs(d[0])) m[0] = 3 * d[0];

  const k = n - 1;
  m[k] = ((2 * h[k - 1] + h[k - 2]) * d[k - 1] - h[k - 1] * d[k - 2]) / (h[k - 1] + h[k - 2]);
  if (Math.sign(m[k]) !== Math.sign(d[k - 1])) m[k] = 0;
  else if (Math.abs(m[k]) > 3 * Math.abs(d[k - 1])) m[k] = 3 * d[k - 1];

  for (let i = 1; i < n - 1; i++) {
    if (d[i - 1] === 0 || d[i] === 0 || Math.sign(d[i - 1]) !== Math.sign(d[i])) {
      m[i] = 0;
    } else {
      const w1 = 2 * h[i] + h[i - 1];
      const w2 = h[i] + 2 * h[i - 1];
      m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]);
    }
  }
  return m;
}

function createPchipEval(xs: number[], ys: number[]): (x: number) => number {
  const m = computePchipSlopes(xs, ys);
  const n = xs.length;
  return (x: number): number => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let lo = 0;
    let hi = n - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (xs[mid] <= x) lo = mid;
      else hi = mid;
    }
    const h = xs[hi] - xs[lo];
    const t = (x - xs[lo]) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    return (
      (2 * t3 - 3 * t2 + 1) * ys[lo] +
      (t3 - 2 * t2 + t) * h * m[lo] +
      (-2 * t3 + 3 * t2) * ys[hi] +
      (t3 - t2) * h * m[hi]
    );
  };
}

interface BodyEvaluator {
  stationAt(x: number): LoftStation;
  planZ(x: number, u: number): number;
  archRimY(x: number): number;
  archFlare(x: number, y: number): number;
}

function createBodyEvaluator(): BodyEvaluator {
  const xs = RAW_STATIONS.map((s) => s.x);
  const hwEval = createPchipEval(xs, RAW_STATIONS.map((s) => s.hw));
  const lowEval = createPchipEval(xs, RAW_STATIONS.map((s) => s.lowY));
  const shEval = createPchipEval(xs, RAW_STATIONS.map((s) => s.shY));
  const topEval = createPchipEval(xs, RAW_STATIONS.map((s) => s.topY));
  const rfEval = createPchipEval(xs, RAW_STATIONS.map((s) => s.roofHw));

  const stationAt = (x: number): LoftStation => ({
    x,
    hw: hwEval(x),
    lowY: lowEval(x),
    shY: shEval(x),
    topY: topEval(x),
    roofHw: rfEval(x),
  });

  const planZ = (x: number, u: number): number => {
    const absU = Math.min(1, Math.abs(u));
    const curve = absU * absU;
    let z = x + Z_SHIFT;
    if (x < 0.80) {
      const t = smoothstep(0.80, 0.0, x);
      z += 0.22 * Math.pow(t, 1.55) * curve;
    }
    if (x > 4.05) {
      const t = smoothstep(4.05, 4.95, x);
      z -= 0.30 * Math.pow(t, 1.55) * curve;
    }
    return z;
  };

  const archRimY = (x: number): number => {
    let rim = -1;
    for (const ax of [ARCH_X_REAR, ARCH_X_FRONT]) {
      const dx = Math.abs(x - ax);
      if (dx < ARCH_RADIUS) {
        const y = ARCH_CENTER_Y + Math.sqrt(ARCH_RADIUS * ARCH_RADIUS - dx * dx);
        if (y > rim) rim = y;
      }
    }
    return rim;
  };

  const archFlare = (x: number, y: number): number => {
    let flare = 0;
    for (const ax of [ARCH_X_REAR, ARCH_X_FRONT]) {
      const d = Math.hypot(x - ax, y - ARCH_CENTER_Y);
      if (d >= ARCH_RADIUS - 0.02 && d <= ARCH_RADIUS + 0.14) {
        const t = 1 - Math.abs(d - (ARCH_RADIUS + 0.04)) / 0.10;
        flare = Math.max(flare, Math.max(0, t) * 0.026);
      }
    }
    return flare;
  };

  return { stationAt, planZ, archRimY, archFlare };
}

function buildDenseStationsX(): number[] {
  const set = new Set<number>();
  const addRange = (a: number, b: number, count: number) => {
    for (let i = 0; i <= count; i++) {
      const v = a + ((b - a) * i) / count;
      set.add(Math.round(v * 1000) / 1000);
    }
  };
  // Angularly uniform stations across both wheel arches for clean circular cutouts
  const addArch = (ax: number, steps: number) => {
    for (let i = 0; i <= steps; i++) {
      const ang = (i / steps) * Math.PI;
      const v = ax - Math.cos(ang) * ARCH_RADIUS;
      set.add(Math.round(v * 1000) / 1000);
    }
  };

  addRange(0.0, ARCH_X_REAR - ARCH_RADIUS, 16);
  addArch(ARCH_X_REAR, 30);
  addRange(ARCH_X_REAR + ARCH_RADIUS, ARCH_X_FRONT - ARCH_RADIUS, 26);
  addArch(ARCH_X_FRONT, 30);
  addRange(ARCH_X_FRONT + ARCH_RADIUS, 4.95, 18);
  return Array.from(set).sort((a, b) => a - b);
}

type SurfaceEvalFn = (
  ev: BodyEvaluator,
  st: LoftStation,
  v: number,
  side: 1 | -1,
  out: THREE.Vector3
) => void;

function evalLowerPoint(
  ev: BodyEvaluator,
  st: LoftStation,
  v: number,
  side: 1 | -1,
  out: THREE.Vector3
): void {
  const rim = ev.archRimY(st.x);
  const effectiveLowY = rim > st.lowY ? rim : st.lowY;

  let y: number;
  let wFrac: number;
  if (v <= 0.12) {
    const t = v / 0.12;
    y = effectiveLowY;
    wFrac = 0.55 + t * 0.36;
  } else {
    const t = (v - 0.12) / 0.88;
    y = effectiveLowY + (st.shY - effectiveLowY) * t;
    const swell = Math.sin(t * Math.PI) * 0.055;
    const doorMask = smoothstep(1.30, 1.68, st.x) * (1 - smoothstep(3.15, 3.55, st.x));
    const doorCove = doorMask * Math.sin(t * Math.PI) * -0.028 * (1 - t * 0.45);
    const baseEdge = 0.91 + 0.055 * smoothstep(0.0, 0.35, t);
    wFrac = baseEdge + swell + doorCove;
    if (t > 0.85) {
      wFrac -= ((t - 0.85) / 0.15) * 0.015;
    }
  }

  let w = st.hw * wFrac;
  if (v >= 0.12) {
    w += ev.archFlare(st.x, y);
  }
  const u = Math.min(1, w / Math.max(0.01, st.hw));
  out.set(side * w, y, ev.planZ(st.x, u));
}

function evalUpperPoint(
  ev: BodyEvaluator,
  st: LoftStation,
  v: number,
  side: 1 | -1,
  out: THREE.Vector3
): void {
  const shW = st.hw * 0.95;
  const isCabin = smoothstep(0.95, 1.48, st.x) * (1 - smoothstep(3.18, 3.45, st.x));

  let w: number;
  let y: number;

  if (v <= 0.62) {
    const t = v / 0.62;
    const easedW = t * t * (3 - 2 * t);
    const targetEdgeW =
      isCabin > 0.02 ? st.roofHw * (1 - 0.04 * (1 - isCabin)) : shW * 0.72;
    w = shW + (targetEdgeW - shW) * easedW;
    const riseCurve = isCabin > 0.1 ? Math.pow(t, 0.82) : Math.sin(t * Math.PI * 0.5);
    const edgeY = st.topY - (isCabin > 0.1 ? 0.042 : 0.018);
    y = st.shY + (edgeY - st.shY) * riseCurve;
  } else {
    const t = (v - 0.62) / 0.38;
    const targetEdgeW =
      isCabin > 0.02 ? st.roofHw * (1 - 0.04 * (1 - isCabin)) : shW * 0.72;
    const edgeY = st.topY - (isCabin > 0.1 ? 0.042 : 0.018);
    w = targetEdgeW * (1 - t);
    y = edgeY + (st.topY - edgeY) * Math.sin(t * Math.PI * 0.5);
  }

  const u = Math.min(1, w / Math.max(0.01, st.hw));
  out.set(side * w, y, ev.planZ(st.x, u));
}

// Compute exact position + outward surface normal directly from the shared loft evaluator
function evalSurfacePointAndNormal(
  ev: BodyEvaluator,
  evalFn: SurfaceEvalFn,
  x: number,
  v: number,
  side: 1 | -1,
  outPos: THREE.Vector3,
  outNorm: THREE.Vector3
): void {
  const epsX = 0.015;
  const epsV = 0.012;
  const pX0 = new THREE.Vector3();
  const pX1 = new THREE.Vector3();
  const pV0 = new THREE.Vector3();
  const pV1 = new THREE.Vector3();

  evalFn(ev, ev.stationAt(x), v, side, outPos);
  evalFn(ev, ev.stationAt(Math.max(0, x - epsX)), v, side, pX0);
  evalFn(ev, ev.stationAt(Math.min(4.95, x + epsX)), v, side, pX1);
  evalFn(ev, ev.stationAt(x), Math.max(0, v - epsV), side, pV0);
  evalFn(ev, ev.stationAt(x), Math.min(1, v + epsV), side, pV1);

  const tx = pX1.sub(pX0);
  const tv = pV1.sub(pV0);
  if (side === 1) {
    outNorm.crossVectors(tv, tx).normalize();
  } else {
    outNorm.crossVectors(tx, tv).normalize();
  }
}

function buildLoftedStrip(
  ev: BodyEvaluator,
  xs: number[],
  vSteps: number,
  side: 1 | -1,
  evalFn: SurfaceEvalFn
): THREE.BufferGeometry {
  const nX = xs.length;
  const nV = vSteps + 1;
  const positions = new Float32Array(nX * nV * 3);
  const indices: number[] = [];
  const tmp = new THREE.Vector3();

  for (let i = 0; i < nX; i++) {
    const st = ev.stationAt(xs[i]);
    for (let j = 0; j < nV; j++) {
      const v = j / vSteps;
      evalFn(ev, st, v, side, tmp);
      const idx = (i * nV + j) * 3;
      positions[idx] = tmp.x;
      positions[idx + 1] = tmp.y;
      positions[idx + 2] = tmp.z;
    }
  }

  for (let i = 0; i < nX - 1; i++) {
    for (let j = 0; j < nV - 1; j++) {
      const a = i * nV + j;
      const b = a + 1;
      const c = (i + 1) * nV + j;
      const d = c + 1;
      if (side === 1) {
        indices.push(a, b, c);
        indices.push(b, d, c);
      } else {
        indices.push(a, c, b);
        indices.push(b, c, d);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// Smooth curved nose point matching exact perimeter of evalLowerPoint/evalUpperPoint at x=4.95
function evalNosePoint(
  ev: BodyEvaluator,
  uSigned: number,
  vt: number,
  out: THREE.Vector3
): void {
  const st = ev.stationAt(4.95);
  const absU = Math.abs(uSigned);
  const bulge = Math.sqrt(Math.max(0, 1 - absU * absU * 0.85)) * 0.04;
  const w = st.hw * 0.94 * uSigned * (0.94 + 0.06 * Math.sin(vt * Math.PI));
  const topEdgeY = st.topY - (st.topY - st.shY) * absU * absU * 0.72;
  const lowEdgeY = st.lowY + absU * absU * 0.04;
  const y = lowEdgeY + (topEdgeY - lowEdgeY) * vt;
  const vBulge = Math.sin(vt * Math.PI) * 0.035;
  const z = ev.planZ(4.95, absU) + bulge + vBulge;
  out.set(w, y, z);
}

// Rounded hexagonal intake outline helper: returns half-width for any y inside [0.265, 0.495]
const GRILLE_Y_MIN = 0.265;
const GRILLE_Y_MAX = 0.495;
const GRILLE_Y_MID = 0.388;

function hexHalfWidthAtY(y: number): number {
  if (y < GRILLE_Y_MIN || y > GRILLE_Y_MAX) return -1;
  const dy = y - GRILLE_Y_MID;
  const halfSpan = dy >= 0 ? GRILLE_Y_MAX - GRILLE_Y_MID : GRILLE_Y_MID - GRILLE_Y_MIN;
  const ny = Math.min(1, Math.abs(dy) / halfSpan);
  // Crisp rounded hexagon tapering slightly toward bottom & top
  const baseW = dy >= 0 ? 0.49 - 0.08 * ny : 0.49 - 0.11 * ny;
  const cornerRound = Math.sqrt(Math.max(0, 1 - Math.pow(ny, 5.2)));
  return baseW * cornerRound;
}

// Build nose fascia WITH a genuine cutout opening for the recessed hexagonal grille
function buildNoseWithGrilleOpening(ev: BodyEvaluator): {
  paintedGeo: THREE.BufferGeometry;
  recessGeo: THREE.BufferGeometry;
  backingGeo: THREE.BufferGeometry;
} {
  const uSegs = 40;
  const vSegs = 20;
  const positions = new Float32Array((uSegs + 1) * (vSegs + 1) * 3);
  const indices: number[] = [];
  const tmp = new THREE.Vector3();

  for (let iu = 0; iu <= uSegs; iu++) {
    const uSigned = -1 + (2 * iu) / uSegs;
    for (let iv = 0; iv <= vSegs; iv++) {
      const vt = iv / vSegs;
      evalNosePoint(ev, uSigned, vt, tmp);
      const idx = (iu * (vSegs + 1) + iv) * 3;
      positions[idx] = tmp.x;
      positions[idx + 1] = tmp.y;
      positions[idx + 2] = tmp.z;
    }
  }

  const isTriInGrille = (ia: number, ib: number, ic: number): boolean => {
    const cx = (positions[ia * 3] + positions[ib * 3] + positions[ic * 3]) / 3;
    const cy = (positions[ia * 3 + 1] + positions[ib * 3 + 1] + positions[ic * 3 + 1]) / 3;
    const hw = hexHalfWidthAtY(cy);
    return hw > 0 && Math.abs(cx) < hw;
  };

  for (let iu = 0; iu < uSegs; iu++) {
    for (let iv = 0; iv < vSegs; iv++) {
      const a = iu * (vSegs + 1) + iv;
      const b = a + 1;
      const c = (iu + 1) * (vSegs + 1) + iv;
      const d = c + 1;
      if (!isTriInGrille(a, c, b)) indices.push(a, c, b);
      if (!isTriInGrille(b, c, d)) indices.push(b, c, d);
    }
  }

  const paintedGeo = new THREE.BufferGeometry();
  paintedGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  paintedGeo.setIndex(indices);
  paintedGeo.computeVertexNormals();

  // Recessed intake surround tunnel walls following exact hex perimeter inward (-0.11 m)
  const rimPts: THREE.Vector3[] = [];
  const perimeterSteps = 44;
  for (let i = 0; i <= perimeterSteps; i++) {
    const ang = (i / perimeterSteps) * Math.PI * 2;
    const cy = GRILLE_Y_MID + Math.sin(ang) * 0.112;
    const hw = Math.max(0.01, hexHalfWidthAtY(Math.max(GRILLE_Y_MIN + 0.002, Math.min(GRILLE_Y_MAX - 0.002, cy))));
    const cx = Math.cos(ang) * hw;
    const absU = Math.min(1, Math.abs(cx) / 0.68);
    const cz = ev.planZ(4.95, absU) + Math.sqrt(Math.max(0, 1 - absU * absU * 0.85)) * 0.04 + 0.028;
    rimPts.push(new THREE.Vector3(cx, cy, cz));
  }

  const recPos: number[] = [];
  const recIdx: number[] = [];
  const depth = 0.125;
  for (let i = 0; i < rimPts.length; i++) {
    const p = rimPts[i];
    recPos.push(p.x, p.y, p.z);
    recPos.push(p.x * 0.96, p.y, p.z - depth);
  }
  for (let i = 0; i < rimPts.length - 1; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    recIdx.push(a, c, b, b, c, d);
  }
  const recessGeo = new THREE.BufferGeometry();
  recessGeo.setAttribute('position', new THREE.Float32BufferAttribute(recPos, 3));
  recessGeo.setIndex(recIdx);
  recessGeo.computeVertexNormals();

  // Recessed dark radiator backing closing the grille opening cleanly
  const backPos: number[] = [0, GRILLE_Y_MID, ev.planZ(4.95, 0) - depth + 0.04];
  const backIdx: number[] = [];
  for (let i = 0; i < rimPts.length; i++) {
    const p = rimPts[i];
    backPos.push(p.x * 0.96, p.y, p.z - depth);
  }
  for (let i = 1; i < rimPts.length; i++) {
    backIdx.push(0, i + 1, i);
  }
  const backingGeo = new THREE.BufferGeometry();
  backingGeo.setAttribute('position', new THREE.Float32BufferAttribute(backPos, 3));
  backingGeo.setIndex(backIdx);
  backingGeo.computeVertexNormals();

  return { paintedGeo, recessGeo, backingGeo };
}

function buildEndClosure(ev: BodyEvaluator, xEnd: number, isNose: boolean): THREE.BufferGeometry {
  const st = ev.stationAt(xEnd);
  const uSegs = 28;
  const vSegs = 14;
  const positions = new Float32Array((uSegs + 1) * (vSegs + 1) * 3);
  const indices: number[] = [];

  for (let iu = 0; iu <= uSegs; iu++) {
    const uSigned = -1 + (2 * iu) / uSegs;
    const absU = Math.abs(uSigned);
    const bulge = Math.sqrt(Math.max(0, 1 - absU * absU * 0.85)) * (isNose ? 0.04 : -0.045);

    const w = st.hw * 0.94 * uSigned;
    const topEdgeY = st.topY - (st.topY - st.shY) * absU * absU * 0.72;
    const lowEdgeY = st.lowY + absU * absU * 0.04;
    const zBase = ev.planZ(xEnd, absU);

    for (let iv = 0; iv <= vSegs; iv++) {
      const vt = iv / vSegs;
      const y = lowEdgeY + (topEdgeY - lowEdgeY) * vt;
      const vBulge = Math.sin(vt * Math.PI) * (isNose ? 0.035 : -0.042);
      const z = zBase + bulge + vBulge;
      const idx = (iu * (vSegs + 1) + iv) * 3;
      positions[idx] = w * (0.94 + 0.06 * Math.sin(vt * Math.PI));
      positions[idx + 1] = y;
      positions[idx + 2] = z;
    }
  }

  for (let iu = 0; iu < uSegs; iu++) {
    for (let iv = 0; iv < vSegs; iv++) {
      const a = iu * (vSegs + 1) + iv;
      const b = a + 1;
      const c = (iu + 1) * (vSegs + 1) + iv;
      const d = c + 1;
      if (isNose) {
        indices.push(a, c, b);
        indices.push(b, c, d);
      } else {
        indices.push(a, b, c);
        indices.push(b, d, c);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// Solid lofted front splitter attached directly along the bumper lower edge (zero floating!)
function buildFlushFrontSplitter(ev: BodyEvaluator): THREE.BufferGeometry {
  const edgePts: THREE.Vector3[] = [];
  const tmp = new THREE.Vector3();

  // Right side cheek (x = 4.35 -> 4.95)
  for (let i = 0; i <= 10; i++) {
    const x = 4.35 + (0.60 * i) / 10;
    evalLowerPoint(ev, ev.stationAt(x), 0.12, -1, tmp);
    edgePts.push(tmp.clone());
  }
  // Curved nose lower edge (-1 -> +1)
  for (let i = 1; i <= 24; i++) {
    const uSigned = -1 + (2 * i) / 24;
    evalNosePoint(ev, uSigned, 0, tmp);
    edgePts.push(tmp.clone());
  }
  // Left side cheek (x = 4.95 -> 4.35)
  for (let i = 1; i <= 10; i++) {
    const x = 4.95 - (0.60 * i) / 10;
    evalLowerPoint(ev, ev.stationAt(x), 0.12, 1, tmp);
    edgePts.push(tmp.clone());
  }

  // 4-point cross-section wrapping seamlessly from bumper underside -> lip -> forward nose edge -> back under
  const n = edgePts.length;
  const cols = 4;
  const positions = new Float32Array(n * cols * 3);
  const indices: number[] = [];
  const outDir = new THREE.Vector3();

  for (let i = 0; i < n; i++) {
    const p = edgePts[i];
    outDir.set(p.x * 0.55, 0, p.z - (4.1 + Z_SHIFT)).normalize();
    const reach = 0.055;
    const thick = 0.026;
    const backIn = -0.18;

    const c0 = [p.x + outDir.x * backIn, p.y - thick, p.z + outDir.z * backIn];
    const c1 = [p.x + outDir.x * reach, p.y - thick, p.z + outDir.z * reach];
    const c2 = [p.x + outDir.x * reach, p.y + 0.008, p.z + outDir.z * reach];
    const c3 = [p.x - outDir.x * 0.05, p.y + 0.015, p.z - outDir.z * 0.05];
    const ring = [c0, c1, c2, c3];
    for (let c = 0; c < cols; c++) {
      const idx = (i * cols + c) * 3;
      positions[idx] = ring[c][0];
      positions[idx + 1] = ring[c][1];
      positions[idx + 2] = ring[c][2];
    }
  }

  for (let i = 0; i < n - 1; i++) {
    for (let c = 0; c < cols - 1; c++) {
      const a = i * cols + c;
      const b = a + 1;
      const d = (i + 1) * cols + c;
      const e = d + 1;
      indices.push(a, d, b, b, d, e);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// Lofted side skirt hugging exact lower rocker between rear and front wheel arches (zero gap!)
function buildFlushSideSkirt(ev: BodyEvaluator, side: 1 | -1): THREE.BufferGeometry {
  const xStart = ARCH_X_REAR + ARCH_RADIUS + 0.005;
  const xEnd = ARCH_X_FRONT - ARCH_RADIUS - 0.005;
  const steps = 26;
  const cols = 4;
  const positions = new Float32Array((steps + 1) * cols * 3);
  const indices: number[] = [];
  const p = new THREE.Vector3();

  for (let i = 0; i <= steps; i++) {
    const x = xStart + ((xEnd - xStart) * i) / steps;
    evalLowerPoint(ev, ev.stationAt(x), 0.12, side, p);

    const out = side * 0.032;
    const tuck = -side * 0.12;
    const thick = 0.028;

    const ring: Array<[number, number, number]> = [
      [p.x + tuck, p.y - thick, p.z],
      [p.x + out, p.y - thick, p.z],
      [p.x + out, p.y + 0.006, p.z],
      [p.x - side * 0.02, p.y + 0.024, p.z],
    ];
    for (let c = 0; c < cols; c++) {
      const idx = (i * cols + c) * 3;
      positions[idx] = ring[c][0];
      positions[idx + 1] = ring[c][1];
      positions[idx + 2] = ring[c][2];
    }
  }

  for (let i = 0; i < steps; i++) {
    for (let c = 0; c < cols - 1; c++) {
      const a = i * cols + c;
      const b = a + 1;
      const d = (i + 1) * cols + c;
      const e = d + 1;
      if (side === 1) {
        indices.push(a, b, d, b, e, d);
      } else {
        indices.push(a, d, b, b, d, e);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// Flush swept headlight patch lofted directly onto upper nose/fender surface
function buildFlushHeadlightPatch(
  ev: BodyEvaluator,
  side: 1 | -1,
  normalOffset: number
): THREE.BufferGeometry {
  const xStart = 4.46;
  const xEnd = 4.89;
  const nx = 14;
  const nv = 6;
  const positions = new Float32Array((nx + 1) * (nv + 1) * 3);
  const indices: number[] = [];
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();

  for (let i = 0; i <= nx; i++) {
    const t = i / nx;
    const x = xStart + (xEnd - xStart) * t;
    // Taper smoothly toward rear outer tip & nose tip for sleek swept shape
    const vMin = 0.80 + 0.08 * Math.pow(1 - t, 1.5);
    const vMax = 0.99 - 0.06 * Math.pow(t, 1.8);
    for (let j = 0; j <= nv; j++) {
      const v = vMin + ((vMax - vMin) * j) / nv;
      evalSurfacePointAndNormal(ev, evalLowerPoint, x, v, side, p, n);
      p.addScaledVector(n, normalOffset);
      const idx = (i * (nv + 1) + j) * 3;
      positions[idx] = p.x;
      positions[idx + 1] = p.y;
      positions[idx + 2] = p.z;
    }
  }

  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nv; j++) {
      const a = i * (nv + 1) + j;
      const b = a + 1;
      const c = (i + 1) * (nv + 1) + j;
      const d = c + 1;
      if (side === 1) {
        indices.push(a, b, c, b, d, c);
      } else {
        indices.push(a, c, b, b, c, d);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// Wraparound rear light blade wrapping across rear face & onto both haunches
function buildWraparoundTailBlade(
  ev: BodyEvaluator,
  yCenter: number,
  halfHeight: number,
  zOut: number
): THREE.BufferGeometry {
  const segs = 44;
  const positions = new Float32Array((segs + 1) * 2 * 3);
  const indices: number[] = [];
  const tmp = new THREE.Vector3();

  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    let xPos: number;
    let yOff = 0;
    let zPos: number;

    if (t < 0.16) {
      const wt = 1 - t / 0.16;
      const sx = wt * 0.36;
      evalLowerPoint(ev, ev.stationAt(sx), 0.90, -1, tmp);
      xPos = tmp.x - 0.012;
      zPos = tmp.z - 0.015;
      yOff = wt * 0.015;
    } else if (t > 0.84) {
      const wt = (t - 0.84) / 0.16;
      const sx = wt * 0.36;
      evalLowerPoint(ev, ev.stationAt(sx), 0.90, 1, tmp);
      xPos = tmp.x + 0.012;
      zPos = tmp.z - 0.015;
      yOff = wt * 0.015;
    } else {
      const rt = (t - 0.16) / 0.68;
      const uSigned = -1 + 2 * rt;
      const absU = Math.abs(uSigned);
      const st = ev.stationAt(0.02);
      xPos = st.hw * 0.96 * uSigned;
      zPos = ev.planZ(0.0, absU) - zOut - (1 - absU * absU) * 0.04;
    }

    const idx = i * 2 * 3;
    positions[idx] = xPos;
    positions[idx + 1] = yCenter + yOff - halfHeight;
    positions[idx + 2] = zPos;
    positions[idx + 3] = xPos;
    positions[idx + 4] = yCenter + yOff + halfHeight;
    positions[idx + 5] = zPos;
  }

  for (let i = 0; i < segs; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, b, c, b, d, c);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildCurvedFasciaStrip(
  ev: BodyEvaluator,
  xBase: number,
  yBottom: number,
  yTop: number,
  uMax: number,
  zOffset: number
): THREE.BufferGeometry {
  const st = ev.stationAt(xBase);
  const uSegs = 24;
  const positions = new Float32Array((uSegs + 1) * 2 * 3);
  const indices: number[] = [];

  for (let i = 0; i <= uSegs; i++) {
    const t = i / uSegs;
    const uSigned = -uMax + 2 * uMax * t;
    const absU = Math.abs(uSigned);
    const x = st.hw * 0.94 * uSigned;
    const z = ev.planZ(xBase, absU) + zOffset;

    const i0 = i * 2 * 3;
    positions[i0] = x;
    positions[i0 + 1] = yBottom;
    positions[i0 + 2] = z;
    positions[i0 + 3] = x;
    positions[i0 + 4] = yTop;
    positions[i0 + 5] = z;
  }

  for (let i = 0; i < uSegs; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, b, c, b, d, c);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// Curved flush glass strip offset outward along EXACT loft normal
function buildFlushGlassStrip(
  ev: BodyEvaluator,
  xStart: number,
  xEnd: number,
  vStart: number,
  vEnd: number,
  side: 1 | -1,
  outOffset: number,
  nx = 16,
  nv = 8
): THREE.BufferGeometry {
  const positions = new Float32Array((nx + 1) * (nv + 1) * 3);
  const indices: number[] = [];
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();

  for (let i = 0; i <= nx; i++) {
    const sx = xStart + ((xEnd - xStart) * i) / nx;
    for (let j = 0; j <= nv; j++) {
      const v = vStart + ((vEnd - vStart) * j) / nv;
      evalSurfacePointAndNormal(ev, evalUpperPoint, sx, v, side, p, n);
      p.addScaledVector(n, outOffset);
      const idx = (i * (nv + 1) + j) * 3;
      positions[idx] = p.x;
      positions[idx + 1] = p.y;
      positions[idx + 2] = p.z;
    }
  }

  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nv; j++) {
      const a = i * (nv + 1) + j;
      const b = a + 1;
      const c = (i + 1) * (nv + 1) + j;
      const d = c + 1;
      if (side === 1) {
        indices.push(a, b, c, b, d, c);
      } else {
        indices.push(a, c, b, b, c, d);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// Thin chrome DLO surround hugging exact perimeter of side window opening
function buildSideWindowChromeTrim(ev: BodyEvaluator, side: 1 | -1): THREE.BufferGeometry {
  const pts: THREE.Vector3[] = [];
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  const xBack = 1.54;
  const xFront = 3.16;
  const vBot = 0.075;
  const vTop = 0.545;

  const pushPt = (x: number, v: number) => {
    evalSurfacePointAndNormal(ev, evalUpperPoint, x, v, side, p, n);
    p.addScaledVector(n, 0.014);
    pts.push(p.clone());
  };

  for (let i = 0; i <= 14; i++) pushPt(xBack + ((xFront - xBack) * i) / 14, vBot);
  for (let i = 1; i <= 6; i++) pushPt(xFront, vBot + ((vTop - vBot) * i) / 6);
  for (let i = 1; i <= 14; i++) pushPt(xFront - ((xFront - xBack) * i) / 14, vTop);
  for (let i = 1; i <= 5; i++) pushPt(xBack, vTop - ((vTop - vBot) * i) / 5);

  const curve = new THREE.CatmullRomCurve3(pts, true, 'catmullrom', 0.25);
  return new THREE.TubeGeometry(curve, 64, 0.0085, 6, true);
}

// Dark non-reflective inner wheel-well arch liner
function buildWheelWellLiner(axleZ: number, side: 1 | -1): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(
    ARCH_RADIUS + 0.008,
    ARCH_RADIUS + 0.008,
    0.42,
    30,
    1,
    true,
    -Math.PI * 0.5,
    Math.PI
  );
  geo.rotateZ(Math.PI / 2);
  geo.translate(side * 0.74, ARCH_CENTER_Y, axleZ);
  return geo;
}

// Hollow LatheGeometry tyre with completely open center so rims & calipers show cleanly
function buildHollowTireGeometry(): THREE.BufferGeometry {
  const rOuter = WHEEL_RADIUS;
  const rBead = 0.242;
  const hw = WHEEL_WIDTH * 0.5;
  const profile: THREE.Vector2[] = [
    new THREE.Vector2(rBead, -hw * 0.94),
    new THREE.Vector2(rOuter - 0.036, -hw),
    new THREE.Vector2(rOuter - 0.008, -hw * 0.91),
    new THREE.Vector2(rOuter, -hw * 0.76),
    new THREE.Vector2(rOuter, hw * 0.76),
    new THREE.Vector2(rOuter - 0.008, hw * 0.91),
    new THREE.Vector2(rOuter - 0.036, hw),
    new THREE.Vector2(rBead, hw * 0.94),
    new THREE.Vector2(rBead, -hw * 0.94),
  ];
  const geo = new THREE.LatheGeometry(profile, 36);
  geo.rotateZ(Math.PI / 2); // Align axle along X axis
  geo.computeVertexNormals();
  return geo;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 128, 12, 64, 128, 118);
  g.addColorStop(0, 'rgba(0,0,0,0.88)');
  g.addColorStop(0.55, 'rgba(0,0,0,0.52)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 256);
  return new THREE.CanvasTexture(c);
}

/**
 * Deep British Racing Green GT Sedan — sculpted from the 11 PCHIP-interpolated loft stations.
 * All exterior trim, headlights, splitter, skirts, glass, and panel lines are derived
 * directly from the shared loft evaluator (`ev`) and surface normals.
 */
export function buildSupraCar(): SupraCarMesh {
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const exteriorShell = new THREE.Group();
  bodyGroup.add(exteriorShell);

  const hoodOnlyMesh = new THREE.Group();
  bodyGroup.add(hoodOnlyMesh);

  const disposableGeos: THREE.BufferGeometry[] = [];
  const disposableMats: THREE.Material[] = [];
  const disposableTexs: THREE.Texture[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    disposableGeos.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    disposableMats.push(m);
    return m;
  };
  const trackTex = <T extends THREE.Texture>(t: T): T => {
    disposableTexs.push(t);
    return t;
  };

  // Deep British racing green metallic clearcoat paint (clearcoat: 1)
  const paintMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x0b3320,
      metalness: 0.55,
      roughness: 0.16,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      envMapIntensity: 1.7,
    })
  );

  const darkTrimMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x14171c,
      metalness: 0.3,
      roughness: 0.54,
      side: THREE.DoubleSide,
    })
  );

  const glossBlackMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x080a0d,
      metalness: 0.4,
      roughness: 0.12,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      envMapIntensity: 1.6,
    })
  );

  // Pitch-black matte wheel well liners (eliminates bright arch glare)
  const wheelWellMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x050607,
      roughness: 1.0,
      metalness: 0.0,
      envMapIntensity: 0.04,
      side: THREE.DoubleSide,
    })
  );

  // Distinct dark reflective automotive glass
  const glassMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x05090e,
      metalness: 0.2,
      roughness: 0.03,
      clearcoat: 1.0,
      clearcoatRoughness: 0.02,
      envMapIntensity: 2.5,
    })
  );

  const satinChromeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xd0d6dc,
      metalness: 0.95,
      roughness: 0.20,
      envMapIntensity: 1.4,
    })
  );

  // Exact bright alloy rim material specification
  const alloyRimMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xd8dde3,
      metalness: 1.0,
      roughness: 0.18,
      envMapIntensity: 1.5,
    })
  );

  const darkBarrelMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x2a2f36,
      metalness: 0.85,
      roughness: 0.32,
      side: THREE.DoubleSide,
    })
  );

  const smokedTailMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x10080a,
      roughness: 0.08,
      metalness: 0.15,
      clearcoat: 1.0,
      clearcoatRoughness: 0.03,
    })
  );

  const smokedHeadLensMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x0c1118,
      roughness: 0.04,
      metalness: 0.15,
      clearcoat: 1.0,
      clearcoatRoughness: 0.02,
      transparent: true,
      opacity: 0.68,
      envMapIntensity: 2.2,
    })
  );

  const seamMat = trackMat(new THREE.MeshBasicMaterial({ color: 0x040705 }));

  const ev = createBodyEvaluator();
  const xs = buildDenseStationsX();

  // --- 1. Two-Strip Lofted Body Shell (ONE crisp shoulder line, soft elsewhere) ---
  for (const side of [1, -1] as const) {
    const lowerGeo = trackGeo(buildLoftedStrip(ev, xs, 12, side, evalLowerPoint));
    const lowerMesh = new THREE.Mesh(lowerGeo, paintMat);
    lowerMesh.castShadow = true;
    lowerMesh.receiveShadow = true;
    exteriorShell.add(lowerMesh);

    const upperGeo = trackGeo(buildLoftedStrip(ev, xs, 11, side, evalUpperPoint));
    const upperMesh = new THREE.Mesh(upperGeo, paintMat);
    upperMesh.castShadow = true;
    upperMesh.receiveShadow = true;
    exteriorShell.add(upperMesh);
  }

  // Curved rear face closure
  const rearCap = new THREE.Mesh(trackGeo(buildEndClosure(ev, 0.0, false)), paintMat);
  rearCap.castShadow = true;
  rearCap.receiveShadow = true;
  exteriorShell.add(rearCap);

  // Curved nose closure WITH genuine cutout opening for recessed hexagonal grille
  const nose = buildNoseWithGrilleOpening(ev);
  const noseMesh = new THREE.Mesh(trackGeo(nose.paintedGeo), paintMat);
  noseMesh.castShadow = true;
  noseMesh.receiveShadow = true;
  exteriorShell.add(noseMesh);

  const grilleRecessMesh = new THREE.Mesh(trackGeo(nose.recessGeo), darkTrimMat);
  exteriorShell.add(grilleRecessMesh);

  const grilleBackMesh = new THREE.Mesh(trackGeo(nose.backingGeo), seamMat);
  exteriorShell.add(grilleBackMesh);

  // 4 curved horizontal slats clipped mathematically inside the hex opening
  for (const slatY of [0.305, 0.354, 0.402, 0.450]) {
    const halfSpan = Math.max(0.05, hexHalfWidthAtY(slatY) - 0.01);
    const pts: THREE.Vector3[] = [];
    for (let k = 0; k <= 12; k++) {
      const xPos = -halfSpan + (2 * halfSpan * k) / 12;
      const absU = Math.min(1, Math.abs(xPos) / 0.68);
      const zPos = ev.planZ(4.95, absU) + Math.sqrt(Math.max(0, 1 - absU * absU * 0.85)) * 0.04 - 0.025;
      pts.push(new THREE.Vector3(xPos, slatY, zPos));
    }
    const slatGeo = trackGeo(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 14, 0.0085, 5, false));
    exteriorShell.add(new THREE.Mesh(slatGeo, darkTrimMat));
  }

  // Compact tucked underbody floor pan (strictly inside chassis bounds — never protrudes)
  const floorPan = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.24, 0.05, 3.65)), wheelWellMat);
  floorPan.position.set(0, 0.215, 0.0);
  exteriorShell.add(floorPan);

  // Flush front splitter following exact bumper lower edge
  const splitterMesh = new THREE.Mesh(trackGeo(buildFlushFrontSplitter(ev)), darkTrimMat);
  splitterMesh.receiveShadow = true;
  exteriorShell.add(splitterMesh);

  // Dark matte circular inner wheel-well liners + backplates (zero light bleed!)
  for (const axleZ of [ARCH_X_REAR + Z_SHIFT, ARCH_X_FRONT + Z_SHIFT]) {
    for (const side of [1, -1] as const) {
      const liner = new THREE.Mesh(trackGeo(buildWheelWellLiner(axleZ, side)), wheelWellMat);
      exteriorShell.add(liner);
      const backPlate = new THREE.Mesh(
        trackGeo(new THREE.CircleGeometry(ARCH_RADIUS + 0.008, 22, 0, Math.PI)),
        wheelWellMat
      );
      backPlate.rotation.y = side === 1 ? Math.PI / 2 : -Math.PI / 2;
      backPlate.position.set(side * 0.54, ARCH_CENTER_Y, axleZ);
      exteriorShell.add(backPlate);
    }
  }

  // Hood-only sculpted front deck visible in cockpit/hood camera views
  const hoodXs = xs.filter((v) => v >= 3.30);
  for (const side of [1, -1] as const) {
    hoodOnlyMesh.add(new THREE.Mesh(trackGeo(buildLoftedStrip(ev, hoodXs, 8, side, evalUpperPoint)), paintMat));
  }

  // --- 2. Distinct Reflective Glass, Painted A/C Pillars, Gloss-Black B-Pillar & Chrome DLO Surround ---
  for (const side of [1, -1] as const) {
    // Windscreen (leaves painted green A-pillars along v = 0..0.15)
    exteriorShell.add(
      new THREE.Mesh(trackGeo(buildFlushGlassStrip(ev, 2.80, 3.30, 0.16, 1.0, side, 0.009)), glassMat)
    );
    // Fastback rear glass (leaves wide painted green C-pillar sail panels along v = 0..0.21)
    exteriorShell.add(
      new THREE.Mesh(trackGeo(buildFlushGlassStrip(ev, 1.06, 1.94, 0.22, 1.0, side, 0.009)), glassMat)
    );
    // Front door window (x = 2.30 .. 3.16)
    exteriorShell.add(
      new THREE.Mesh(trackGeo(buildFlushGlassStrip(ev, 2.30, 3.16, 0.08, 0.54, side, 0.009)), glassMat)
    );
    // Rear door window (x = 1.54 .. 2.22)
    exteriorShell.add(
      new THREE.Mesh(trackGeo(buildFlushGlassStrip(ev, 1.54, 2.22, 0.08, 0.54, side, 0.009)), glassMat)
    );
    // Flush gloss-black B-pillar divider (x = 2.22 .. 2.30)
    exteriorShell.add(
      new THREE.Mesh(trackGeo(buildFlushGlassStrip(ev, 2.22, 2.30, 0.075, 0.545, side, 0.011, 4, 6)), glossBlackMat)
    );
    // Thin chrome window surround (DLO trim)
    exteriorShell.add(new THREE.Mesh(trackGeo(buildSideWindowChromeTrim(ev, side)), satinChromeMat));
  }

  // --- 3. Flush Swept Headlights (dark recessed housing, LED DRL strip, projector, smoked lens) ---
  const hlLedMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xf4f8ff,
      emissive: 0xdcf0ff,
      emissiveIntensity: 2.3,
      roughness: 0.1,
    })
  );
  const projLensMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0xdceeff,
      emissive: 0xc2e2ff,
      emissiveIntensity: 1.4,
      roughness: 0.06,
      clearcoat: 1.0,
    })
  );
  const projBezelGeo = trackGeo(new THREE.TorusGeometry(0.025, 0.0055, 8, 18));
  const projLensGeo = trackGeo(new THREE.SphereGeometry(0.022, 12, 10));
  const hlP = new THREE.Vector3();
  const hlN = new THREE.Vector3();

  for (const side of [1, -1] as const) {
    // Dark recessed inner bucket
    exteriorShell.add(new THREE.Mesh(trackGeo(buildFlushHeadlightPatch(ev, side, -0.028)), darkTrimMat));

    // Curved slim LED DRL blade strictly inside lower housing perimeter
    const drlPts: THREE.Vector3[] = [];
    for (let i = 0; i <= 10; i++) {
      const t = i / 10;
      const x = 4.49 + 0.37 * t;
      const v = 0.825 + 0.07 * Math.pow(1 - t, 1.5);
      evalSurfacePointAndNormal(ev, evalLowerPoint, x, v, side, hlP, hlN);
      hlP.addScaledVector(hlN, -0.008);
      drlPts.push(hlP.clone());
    }
    exteriorShell.add(
      new THREE.Mesh(
        trackGeo(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(drlPts), 14, 0.0075, 6, false)),
        hlLedMat
      )
    );

    // Circular projector module nestled cleanly inside housing
    evalSurfacePointAndNormal(ev, evalLowerPoint, 4.70, 0.905, side, hlP, hlN);
    const projGroup = new THREE.Group();
    projGroup.position.copy(hlP).addScaledVector(hlN, -0.012);
    projGroup.lookAt(projGroup.position.x + hlN.x * 0.4, projGroup.position.y + hlN.y * 0.4, projGroup.position.z + 1.0);
    projGroup.add(new THREE.Mesh(projBezelGeo, satinChromeMat));
    projGroup.add(new THREE.Mesh(projLensGeo, projLensMat));
    exteriorShell.add(projGroup);

    // Flush dark smoked curved lens cover sealing headlight to fender
    exteriorShell.add(new THREE.Mesh(trackGeo(buildFlushHeadlightPatch(ev, side, 0.0045)), smokedHeadLensMat));
  }

  const makeSpot = (x: number) => {
    const spot = new THREE.SpotLight(0xeef6ff, 44, 95, Math.PI * 0.21, 0.55, 1.35);
    spot.position.set(x, 0.62, 2.38);
    spot.target.position.set(x * 0.6, 0.1, 25);
    bodyGroup.add(spot);
    bodyGroup.add(spot.target);
    return spot;
  };
  const headlightL = makeSpot(0.56);
  const headlightR = makeSpot(-0.56);

  // --- 4. Side Skirts, Surface-Projected Panel Lines, Flush Handles, Fender Vents, Mirrors ---
  const handleGeo = trackGeo(new THREE.BoxGeometry(0.014, 0.028, 0.155));
  const ventRecessGeo = trackGeo(new THREE.BoxGeometry(0.016, 0.20, 0.11));
  const ventBladeGeo = trackGeo(new THREE.BoxGeometry(0.022, 0.018, 0.105));
  const mirrorShellGeo = trackGeo(new THREE.SphereGeometry(0.082, 16, 12));
  const stalkGeo = trackGeo(new THREE.CylinderGeometry(0.013, 0.017, 0.15, 8));
  const pTmp = new THREE.Vector3();
  const nTmp = new THREE.Vector3();

  for (const side of [1, -1] as const) {
    // Flush lofted side skirt hugging exact rocker between wheel arches
    const skirtMesh = new THREE.Mesh(trackGeo(buildFlushSideSkirt(ev, side)), darkTrimMat);
    skirtMesh.receiveShadow = true;
    exteriorShell.add(skirtMesh);

    // Surface-projected door shut-line gaps terminating strictly at window belt edge (v = 0.99)
    const seams: Array<{ xBase: number; archBend: number }> = [
      { xBase: 3.20, archBend: 0.0 },
      { xBase: 2.26, archBend: 0.0 },
      { xBase: 1.48, archBend: 0.09 }, // Rear door line sweeps gently ahead of rear arch
    ];
    for (const sm of seams) {
      const seamPts: THREE.Vector3[] = [];
      for (let k = 0; k <= 10; k++) {
        const t = k / 10;
        const v = 0.13 + 0.86 * t; // Ends cleanly at shoulder / window beltline!
        const sx = sm.xBase - sm.archBend * Math.pow(1 - t, 2.0) * -1;
        evalSurfacePointAndNormal(ev, evalLowerPoint, sx, v, side, pTmp, nTmp);
        pTmp.addScaledVector(nTmp, 0.0025);
        seamPts.push(pTmp.clone());
      }
      exteriorShell.add(
        new THREE.Mesh(
          trackGeo(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(seamPts), 12, 0.0038, 4, false)),
          seamMat
        )
      );
    }

    // Flush door handles oriented strictly to body surface normal
    for (const hx of [2.42, 1.66]) {
      evalSurfacePointAndNormal(ev, evalLowerPoint, hx, 0.86, side, pTmp, nTmp);
      const handle = new THREE.Mesh(handleGeo, darkTrimMat);
      handle.position.copy(pTmp).addScaledVector(nTmp, 0.003);
      handle.quaternion.setFromUnitVectors(new THREE.Vector3(side, 0, 0), nTmp);
      exteriorShell.add(handle);
    }

    // Slim fender vent recessed cleanly behind front wheel arch, aligned to normal
    evalSurfacePointAndNormal(ev, evalLowerPoint, 3.36, 0.56, side, pTmp, nTmp);
    const ventGroup = new THREE.Group();
    ventGroup.position.copy(pTmp).addScaledVector(nTmp, 0.002);
    ventGroup.quaternion.setFromUnitVectors(new THREE.Vector3(side, 0, 0), nTmp);
    ventGroup.add(new THREE.Mesh(ventRecessGeo, seamMat));
    const blade = new THREE.Mesh(ventBladeGeo, satinChromeMat);
    blade.position.set(side * 0.006, 0.025, 0);
    ventGroup.add(blade);
    exteriorShell.add(ventGroup);

    // Aerodynamic mirrors on slim stalks seated on front door shoulder
    evalSurfacePointAndNormal(ev, evalLowerPoint, 3.12, 0.96, side, pTmp, nTmp);
    const mirrorGroup = new THREE.Group();
    mirrorGroup.position.copy(pTmp).addScaledVector(nTmp, -0.004);
    const stalk = new THREE.Mesh(stalkGeo, darkTrimMat);
    stalk.position.set(side * 0.055, 0.032, -0.02);
    stalk.rotation.z = -side * 0.92;
    mirrorGroup.add(stalk);

    const shell = new THREE.Mesh(mirrorShellGeo, paintMat);
    shell.scale.set(1.35, 0.56, 0.92);
    shell.position.set(side * 0.13, 0.068, -0.035);
    shell.rotation.y = side * -0.18;
    mirrorGroup.add(shell);
    exteriorShell.add(mirrorGroup);
  }

  // --- 5. Rear (preserved wraparound blade, recessed plate, 4-fin diffuser, dual oval exhausts) ---
  exteriorShell.add(new THREE.Mesh(trackGeo(buildWraparoundTailBlade(ev, 0.835, 0.044, 0.045)), smokedTailMat));

  const brakeLightMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xcc1616,
      emissive: 0xff1616,
      emissiveIntensity: 1.25,
      roughness: 0.18,
    })
  );
  exteriorShell.add(new THREE.Mesh(trackGeo(buildWraparoundTailBlade(ev, 0.838, 0.013, 0.056)), brakeLightMat));

  const elemGeo = trackGeo(new THREE.BoxGeometry(0.052, 0.028, 0.014));
  const rearSt = ev.stationAt(0.0);
  for (const side of [1, -1] as const) {
    for (let k = 0; k < 6; k++) {
      const uSigned = side * (0.28 + k * 0.115);
      const absU = Math.abs(uSigned);
      const elem = new THREE.Mesh(elemGeo, brakeLightMat);
      elem.position.set(rearSt.hw * 0.94 * uSigned, 0.822, ev.planZ(0.0, absU) - 0.058 - (1 - absU * absU) * 0.04);
      elem.rotation.y = side * absU * 0.22;
      exteriorShell.add(elem);
    }
  }

  const pocketBack = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.68, 0.22, 0.06)), darkTrimMat);
  pocketBack.position.set(0, 0.56, ev.planZ(0.0, 0) - 0.03);
  exteriorShell.add(pocketBack);

  const pCanvas = document.createElement('canvas');
  pCanvas.width = 256;
  pCanvas.height = 64;
  const pctx = pCanvas.getContext('2d')!;
  pctx.fillStyle = '#edf0f2';
  pctx.fillRect(0, 0, 256, 64);
  pctx.strokeStyle = '#14161a';
  pctx.lineWidth = 6;
  pctx.strokeRect(4, 4, 248, 56);
  pctx.fillStyle = '#111418';
  pctx.font = '800 32px "JetBrains Mono", monospace';
  pctx.textAlign = 'center';
  pctx.textBaseline = 'middle';
  pctx.fillText('HP58·GT', 128, 34);
  const plateTex = trackTex(new THREE.CanvasTexture(pCanvas));
  plateTex.colorSpace = THREE.SRGBColorSpace;
  const plateMesh = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(0.56, 0.14)),
    trackMat(new THREE.MeshBasicMaterial({ map: plateTex }))
  );
  plateMesh.rotation.y = Math.PI;
  plateMesh.position.set(0, 0.56, ev.planZ(0.0, 0) - 0.062);
  exteriorShell.add(plateMesh);

  exteriorShell.add(new THREE.Mesh(trackGeo(buildCurvedFasciaStrip(ev, 0.02, 0.22, 0.39, 0.84, -0.055)), darkTrimMat));

  const finGeo = trackGeo(new THREE.BoxGeometry(0.024, 0.155, 0.18));
  for (const fx of [-0.40, -0.15, 0.15, 0.40]) {
    const fin = new THREE.Mesh(finGeo, darkTrimMat);
    fin.position.set(fx, 0.295, ev.planZ(0.02, Math.abs(fx) / 0.8) - 0.02);
    fin.rotation.x = 0.12;
    exteriorShell.add(fin);
  }

  const exhaustOuterMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xaab4be, metalness: 0.92, roughness: 0.22 }));
  const exhaustInnerMat = trackMat(new THREE.MeshBasicMaterial({ color: 0x030304 }));
  const exhaustRingGeo = trackGeo(new THREE.TorusGeometry(0.066, 0.012, 10, 22));
  const exhaustTubeGeo = trackGeo(new THREE.CylinderGeometry(0.062, 0.056, 0.24, 18, 1, true));
  exhaustTubeGeo.rotateX(Math.PI / 2);
  const exhaustBaffleGeo = trackGeo(new THREE.CircleGeometry(0.056, 16));

  for (const side of [1, -1] as const) {
    const exX = side * 0.58;
    const exGroup = new THREE.Group();
    exGroup.position.set(exX, 0.305, ev.planZ(0.0, Math.abs(exX) / rearSt.hw) - 0.075);
    exGroup.scale.set(1.42, 0.86, 1.0);
    exGroup.add(new THREE.Mesh(exhaustRingGeo, exhaustOuterMat));
    const bore = new THREE.Mesh(exhaustTubeGeo, exhaustInnerMat);
    bore.position.z = 0.11;
    const baffle = new THREE.Mesh(exhaustBaffleGeo, exhaustInnerMat);
    baffle.rotation.y = Math.PI;
    baffle.position.z = 0.22;
    exGroup.add(bore, baffle);
    exteriorShell.add(exGroup);
  }

  const flameMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0xff8c24,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  const flameGeo = trackGeo(new THREE.ConeGeometry(0.10, 0.52, 8));
  flameGeo.rotateX(-Math.PI / 2);
  const flameMesh = new THREE.Mesh(flameGeo, flameMat);
  flameMesh.position.set(0.58, 0.305, ev.planZ(0.0, 0.72) - 0.32);
  exteriorShell.add(flameMesh);

  // --- 6. Hollow Tyres + Bright Alloy 10 Twin-Spoke Rims w/ Depth, Disc & Red Caliper ---
  const tireGeo = trackGeo(buildHollowTireGeometry());
  const tireMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x16181c, roughness: 0.86, metalness: 0.04 })
  );

  // OPEN-ENDED barrel (zero end cap hiding spokes!)
  const barrelGeo = trackGeo(new THREE.CylinderGeometry(0.242, 0.242, 0.225, 32, 1, true));
  barrelGeo.rotateZ(Math.PI / 2);

  const lipGeo = trackGeo(new THREE.TorusGeometry(0.242, 0.015, 10, 32));
  lipGeo.rotateY(Math.PI / 2);

  const hubGeo = trackGeo(new THREE.CylinderGeometry(0.068, 0.072, 0.042, 20));
  hubGeo.rotateZ(Math.PI / 2);

  const capGeo = trackGeo(new THREE.CylinderGeometry(0.032, 0.032, 0.046, 16));
  capGeo.rotateZ(Math.PI / 2);

  const lugGeo = trackGeo(new THREE.CylinderGeometry(0.0085, 0.0085, 0.025, 6));
  lugGeo.rotateZ(Math.PI / 2);

  const rotorGeo = trackGeo(new THREE.CylinderGeometry(0.185, 0.185, 0.026, 26));
  rotorGeo.rotateZ(Math.PI / 2);
  const rotorMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x8d959e, metalness: 0.9, roughness: 0.32, envMapIntensity: 1.2 })
  );

  const hatGeo = trackGeo(new THREE.CylinderGeometry(0.092, 0.096, 0.045, 20));
  hatGeo.rotateZ(Math.PI / 2);

  const caliperGeo = trackGeo(new THREE.BoxGeometry(0.066, 0.145, 0.092));
  const caliperMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xd92222, metalness: 0.25, roughness: 0.36 })
  );

  const spokeBaseGeo = trackGeo(new THREE.BoxGeometry(0.022, 0.195, 0.024));

  const makeWheel = (x: number, z: number): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(x, WHEEL_RADIUS, z);
    const outerSign = x > 0 ? 1 : -1;

    const spinGroup = new THREE.Group();
    spinGroup.name = 'spin';

    // Hollow tyre + open dark barrel
    spinGroup.add(new THREE.Mesh(tireGeo, tireMat));
    spinGroup.add(new THREE.Mesh(barrelGeo, darkBarrelMat));

    // Bright alloy outer lip sitting just inside outer tyre face
    const lip = new THREE.Mesh(lipGeo, alloyRimMat);
    lip.position.x = outerSign * 0.114;
    spinGroup.add(lip);

    // Center hub, dark cap & 5 lug nuts
    const hub = new THREE.Mesh(hubGeo, alloyRimMat);
    hub.position.x = outerSign * 0.072;
    spinGroup.add(hub);

    const cap = new THREE.Mesh(capGeo, darkTrimMat);
    cap.position.x = outerSign * 0.078;
    spinGroup.add(cap);

    for (let l = 0; l < 5; l++) {
      const ang = (l / 5) * Math.PI * 2;
      const lug = new THREE.Mesh(lugGeo, satinChromeMat);
      lug.position.set(outerSign * 0.088, Math.sin(ang) * 0.048, Math.cos(ang) * 0.048);
      spinGroup.add(lug);
    }

    // 10 concave twin spokes (5 V-angled pairs) with real 3D depth!
    const spokeA = new THREE.Vector3();
    const spokeB = new THREE.Vector3();
    const spokeMid = new THREE.Vector3();
    const upAxis = new THREE.Vector3(0, 1, 0);
    const spokeDir = new THREE.Vector3();

    for (let p = 0; p < 5; p++) {
      const base = (p / 5) * Math.PI * 2;
      for (const spreadSign of [-1, 1] as const) {
        const aInner = base + spreadSign * 0.13;
        const aOuter = base + spreadSign * 0.23;
        spokeA.set(outerSign * 0.074, Math.sin(aInner) * 0.058, Math.cos(aInner) * 0.058);
        spokeB.set(outerSign * 0.111, Math.sin(aOuter) * 0.236, Math.cos(aOuter) * 0.236);
        spokeMid.addVectors(spokeA, spokeB).multiplyScalar(0.5);
        spokeDir.subVectors(spokeB, spokeA).normalize();

        const spoke = new THREE.Mesh(spokeBaseGeo, alloyRimMat);
        spoke.position.copy(spokeMid);
        spoke.quaternion.setFromUnitVectors(upAxis, spokeDir);
        spinGroup.add(spoke);
      }
    }

    // Metallic brake rotor & inner hat visible behind open twin spokes
    const rotor = new THREE.Mesh(rotorGeo, rotorMat);
    rotor.position.x = outerSign * 0.022;
    spinGroup.add(rotor);

    const hat = new THREE.Mesh(hatGeo, darkBarrelMat);
    hat.position.x = outerSign * 0.026;
    spinGroup.add(hat);

    pivot.add(spinGroup);

    // Non-spinning bright red brake caliper framed through the spokes
    const caliper = new THREE.Mesh(caliperGeo, caliperMat);
    caliper.position.set(outerSign * 0.036, 0.068, -0.142);
    caliper.rotation.x = 0.42;
    pivot.add(caliper);

    root.add(pivot);
    return pivot;
  };

  const frontWheels = [
    makeWheel(WHEEL_TRACK_HALF, ARCH_X_FRONT + Z_SHIFT),
    makeWheel(-WHEEL_TRACK_HALF, ARCH_X_FRONT + Z_SHIFT),
  ];
  const rearWheels = [
    makeWheel(WHEEL_TRACK_HALF, ARCH_X_REAR + Z_SHIFT),
    makeWheel(-WHEEL_TRACK_HALF, ARCH_X_REAR + Z_SHIFT),
  ];

  // Grounded soft contact shadow
  const shadowTex = trackTex(createContactShadowTexture());
  const shadowPlane = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(2.55, 5.45)),
    trackMat(
      new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      })
    )
  );
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.position.set(0, 0.032, 0.02);
  root.add(shadowPlane);

  const update = (telemetry: VehicleTelemetry, pos: THREE.Vector3, _time: number) => {
    root.position.copy(pos);
    root.rotation.set(0, telemetry.yaw, 0);

    bodyGroup.position.y = telemetry.heave;
    bodyGroup.rotation.set(telemetry.pitch, 0, telemetry.roll);

    const wheelAngle = telemetry.s / WHEEL_RADIUS;
    for (const w of frontWheels) {
      w.rotation.y = telemetry.steerAngle;
      const sg = w.getObjectByName('spin');
      if (sg) sg.rotation.x = wheelAngle;
    }
    for (const w of rearWheels) {
      const sg = w.getObjectByName('spin');
      if (sg) sg.rotation.x = wheelAngle;
    }

    brakeLightMat.emissiveIntensity = telemetry.braking ? 4.0 : telemetry.headlightsOn ? 1.25 : 0.4;
    hlLedMat.emissiveIntensity = telemetry.headlightsOn ? 2.6 : 0.15;
    projLensMat.emissiveIntensity = telemetry.headlightsOn ? 1.8 : 0.05;
    headlightL.visible = telemetry.headlightsOn;
    headlightR.visible = telemetry.headlightsOn;

    if (telemetry.backfireIntensity > 0.05) {
      flameMat.opacity = telemetry.backfireIntensity * 0.9;
      const s = 0.65 + telemetry.backfireIntensity * 0.85;
      flameMesh.scale.set(s, s, s * (1 + Math.random() * 0.35));
    } else {
      flameMat.opacity = 0;
    }
  };

  const setCockpitVisibility = (inCockpit: boolean) => {
    exteriorShell.visible = !inCockpit;
    hoodOnlyMesh.visible = true;
    for (const w of frontWheels) w.visible = !inCockpit;
    for (const w of rearWheels) w.visible = !inCockpit;
  };

  const dispose = () => {
    for (const g of disposableGeos) g.dispose();
    for (const m of disposableMats) m.dispose();
    for (const t of disposableTexs) t.dispose();
  };

  return {
    root,
    bodyGroup,
    exteriorShell,
    hoodOnlyMesh,
    frontWheels,
    rearWheels,
    brakeLightMat,
    headlightL,
    headlightR,
    flameMesh,
    update,
    setCockpitVisibility,
    dispose,
  };
}
