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
  rearOpenEdgeCount: number;
  update(telemetry: VehicleTelemetry, pos: THREE.Vector3, time: number): void;
  setCockpitVisibility(inCockpit: boolean): void;
  setWireframe(enabled: boolean): void;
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

// Rear stations (x = 0..0.95) tuned for smooth monotone boot & crisp short ducktail lip;
// all stations x >= 0.95 are preserved untouched.
const RAW_STATIONS: LoftStation[] = [
  { x: 0.00, hw: 0.82, lowY: 0.34, shY: 0.85, topY: 1.012, roofHw: 0.68 },
  { x: 0.14, hw: 0.89, lowY: 0.27, shY: 0.89, topY: 1.028, roofHw: 0.73 },
  { x: 0.56, hw: 0.96, lowY: 0.21, shY: 0.935, topY: 1.005, roofHw: 0.76 },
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

// Rear exhaust cutout constants (oval tips recessed INTO diffuser cutouts)
const EXHAUST_X = 0.52;
const EXHAUST_Y = 0.305;
const EXHAUST_RX = 0.088;
const EXHAUST_RY = 0.050;

// Watertight rear assembly sharing exact x=0.00 perimeter vertices with lowerGeo & upperGeo.
// Splits cleanly into upper painted fascia (with flat shallow recessed plate pocket)
// and lower dark diffuser (with real oval exhaust cutouts). Zero holes, zero bulge.
function buildWatertightRearAssembly(ev: BodyEvaluator): {
  paintedGeo: THREE.BufferGeometry;
  diffuserGeo: THREE.BufferGeometry;
  plateBackZ: number;
} {
  const st0 = ev.stationAt(0.0);
  const uCols = 44; // even so iu=22 is exact centerline
  const lowerRows = 12; // matches buildLoftedStrip lowerGeo vSteps=12 exactly!
  const upperRows = 6;
  const totalRows = lowerRows + upperRows;
  const splitRow = 3; // y ≈ 0.43 m separates dark diffuser from painted rear fascia

  const posArr = new Float32Array((uCols + 1) * (totalRows + 1) * 3);
  const edgeR = new THREE.Vector3();
  const edgeL = new THREE.Vector3();
  const topPt = new THREE.Vector3();
  const shL = new THREE.Vector3();
  const shR = new THREE.Vector3();

  evalLowerPoint(ev, st0, 1.0, -1, shR);
  evalLowerPoint(ev, st0, 1.0, 1, shL);

  const flatPlateZ = ev.planZ(0.0, 0.0) + 0.028;

  for (let iu = 0; iu <= uCols; iu++) {
    const tU = iu / uCols; // 0 (right -X) -> 0.5 (center) -> 1 (left +X)
    const uSigned = -1 + 2 * tU;
    const absU = Math.abs(uSigned);
    const side: 1 | -1 = uSigned >= 0 ? 1 : -1;

    // Exact shared top boot/ducktail edge matching upperGeo[i=0]
    const vUpper = 1 - absU;
    evalUpperPoint(ev, st0, vUpper, side, topPt);

    for (let iv = 0; iv <= totalRows; iv++) {
      let px: number;
      let py: number;
      let pz: number;

      if (iv <= lowerRows) {
        const vLow = iv / lowerRows;
        evalLowerPoint(ev, st0, vLow, -1, edgeR);
        evalLowerPoint(ev, st0, vLow, 1, edgeL);

        // Exact perimeter match at iu=0 and iu=uCols
        px = edgeR.x + (edgeL.x - edgeR.x) * tU;
        py = edgeR.y + (edgeL.y - edgeR.y) * tU;
        const planEdgeU = Math.min(1, Math.abs(px) / Math.max(0.01, st0.hw));
        pz = ev.planZ(0.0, planEdgeU);

        // Shallow flat recessed license plate pocket (|x| <= 0.27 flat, ramping softly over 0.035m)
        const ax = Math.abs(px);
        const plateMaskX = 1 - smoothstep(0.275, 0.315, ax);
        const plateMaskY =
          smoothstep(0.475, 0.505, py) * (1 - smoothstep(0.640, 0.670, py));
        const pocketT = plateMaskX * plateMaskY;
        if (pocketT > 0.001) {
          const recessedZ = Math.max(pz, flatPlateZ);
          pz = pz + (recessedZ - pz) * pocketT;
        }
      } else {
        // Upper painted band closing shoulder crest up to smooth boot/ducktail top edge
        const vt = (iv - lowerRows) / upperRows;
        const baseX = shR.x + (shL.x - shR.x) * tU;
        const baseY = shR.y + (shL.y - shR.y) * tU;
        const baseZ = ev.planZ(0.0, Math.min(1, Math.abs(baseX) / Math.max(0.01, st0.hw)));

        px = baseX + (topPt.x - baseX) * vt;
        py = baseY + (topPt.y - baseY) * vt;
        pz = baseZ + (topPt.z - baseZ) * vt;
      }

      const idx = (iu * (totalRows + 1) + iv) * 3;
      posArr[idx] = px;
      posArr[idx + 1] = py;
      posArr[idx + 2] = pz;
    }
  }

  const paintIdx: number[] = [];
  const diffIdx: number[] = [];

  const inExhaustCutout = (ia: number, ib: number, ic: number): boolean => {
    const cx = (posArr[ia * 3] + posArr[ib * 3] + posArr[ic * 3]) / 3;
    const cy = (posArr[ia * 3 + 1] + posArr[ib * 3 + 1] + posArr[ic * 3 + 1]) / 3;
    for (const side of [-1, 1] as const) {
      const dx = (cx - side * EXHAUST_X) / EXHAUST_RX;
      const dy = (cy - EXHAUST_Y) / EXHAUST_RY;
      if (dx * dx + dy * dy < 0.96) return true;
    }
    return false;
  };

  for (let iu = 0; iu < uCols; iu++) {
    for (let iv = 0; iv < totalRows; iv++) {
      const a = iu * (totalRows + 1) + iv;
      const b = a + 1;
      const c = (iu + 1) * (totalRows + 1) + iv;
      const d = c + 1;
      // CCW outward normal pointing -Z (rearward)
      if (iv >= splitRow) {
        paintIdx.push(a, b, c, b, d, c);
      } else {
        if (!inExhaustCutout(a, b, c)) diffIdx.push(a, b, c);
        if (!inExhaustCutout(b, d, c)) diffIdx.push(b, d, c);
      }
    }
  }

  const paintedGeo = new THREE.BufferGeometry();
  paintedGeo.setAttribute('position', new THREE.BufferAttribute(posArr.slice(), 3));
  paintedGeo.setIndex(paintIdx);
  paintedGeo.computeVertexNormals();

  const diffuserGeo = new THREE.BufferGeometry();
  diffuserGeo.setAttribute('position', new THREE.BufferAttribute(posArr.slice(), 3));
  diffuserGeo.setIndex(diffIdx);
  diffuserGeo.computeVertexNormals();

  return { paintedGeo, diffuserGeo, plateBackZ: flatPlateZ };
}

// Closes the rear lower haunch underbody & bulkhead behind the rear wheel arch (zero hole!)
function buildRearArchClosingPanels(ev: BodyEvaluator): THREE.BufferGeometry {
  const xEnd = ARCH_X_REAR - ARCH_RADIUS;
  const steps = 16;
  const positions: number[] = [];
  const indices: number[] = [];
  const p = new THREE.Vector3();

  for (const side of [1, -1] as const) {
    const baseVert = positions.length / 3;
    // Underbody tray connecting lowerGeo(x, v=0) inward to X=0 along x=0..0.535
    for (let i = 0; i <= steps; i++) {
      const x = (xEnd * i) / steps;
      evalLowerPoint(ev, ev.stationAt(x), 0.0, side, p);
      positions.push(p.x, p.y, p.z);
      positions.push(0, p.y, ev.planZ(x, 0.0));
    }
    for (let i = 0; i < steps; i++) {
      const a = baseVert + i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      if (side === 1) indices.push(a, c, b, b, c, d);
      else indices.push(a, b, c, b, d, c);
    }

    // Rear wheel-well vertical inner splash wall closing arch exit behind tyre
    const wallBase = positions.length / 3;
    const wallSteps = 10;
    const stEnd = ev.stationAt(xEnd);
    for (let j = 0; j <= wallSteps; j++) {
      const v = j / wallSteps;
      evalLowerPoint(ev, stEnd, v, side, p);
      positions.push(p.x, p.y, p.z);
      positions.push(side * 0.50, p.y, ARCH_X_REAR + Z_SHIFT - ARCH_RADIUS * 0.92);
    }
    for (let j = 0; j < wallSteps; j++) {
      const a = wallBase + j * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      if (side === 1) indices.push(a, b, c, b, d, c);
      else indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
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

// Continuous slim rear light bar in recessed dark housing following exact rear surface
// Offset strictly outward along surface normal (+3 mm housing, +5 mm LED strip) to stop z-fighting.
function buildContinuousRearLightBar(
  ev: BodyEvaluator,
  yCenter: number,
  halfHeight: number,
  outOffset: number
): THREE.BufferGeometry {
  const segs = 56;
  const positions = new Float32Array((segs + 1) * 2 * 3);
  const indices: number[] = [];
  const tmp = new THREE.Vector3();
  const nTmp = new THREE.Vector3();
  const st0 = ev.stationAt(0.0);

  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    let xPos: number;
    let yPos = yCenter;
    let zPos: number;

    if (t < 0.12) {
      // Right rear haunch wrap (x_spec 0.24 -> 0.00)
      const wt = 1 - t / 0.12;
      const sx = wt * 0.24;
      evalSurfacePointAndNormal(ev, evalLowerPoint, sx, 0.89, -1, tmp, nTmp);
      xPos = tmp.x + nTmp.x * outOffset;
      yPos = tmp.y + nTmp.y * outOffset;
      zPos = tmp.z + nTmp.z * outOffset;
    } else if (t > 0.88) {
      // Left rear haunch wrap (x_spec 0.00 -> 0.24)
      const wt = (t - 0.88) / 0.12;
      const sx = wt * 0.24;
      evalSurfacePointAndNormal(ev, evalLowerPoint, sx, 0.89, 1, tmp, nTmp);
      xPos = tmp.x + nTmp.x * outOffset;
      yPos = tmp.y + nTmp.y * outOffset;
      zPos = tmp.z + nTmp.z * outOffset;
    } else {
      // Across exact curved rear face (uSigned -1 .. +1)
      const rt = (t - 0.12) / 0.76;
      const uSigned = -0.985 + 1.97 * rt;
      const absU = Math.abs(uSigned);
      xPos = st0.hw * 0.948 * uSigned;
      zPos = ev.planZ(0.0, absU) - outOffset;
    }

    const idx = i * 2 * 3;
    positions[idx] = xPos;
    positions[idx + 1] = yPos - halfHeight;
    positions[idx + 2] = zPos;
    positions[idx + 3] = xPos;
    positions[idx + 4] = yPos + halfHeight;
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

// Quantized boundary-edge audit across the rear assembly (0.5 mm weld tolerance)
function auditRearOpenEdges(geometries: THREE.BufferGeometry[]): number {
  const edgeCounts = new Map<string, number>();
  const q = (v: number): number => Math.round(v * 2000);
  const vKey = (pos: THREE.BufferAttribute, idx: number): string =>
    `${q(pos.getX(idx))},${q(pos.getY(idx))},${q(pos.getZ(idx))}`;

  for (const geo of geometries) {
    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    const index = geo.getIndex();
    if (!index) continue;
    for (let t = 0; t < index.count; t += 3) {
      const a = index.getX(t);
      const b = index.getX(t + 1);
      const c = index.getX(t + 2);
      const pairs: Array<[number, number]> = [[a, b], [b, c], [c, a]];
      for (const [i0, i1] of pairs) {
        const k0 = vKey(pos, i0);
        const k1 = vKey(pos, i1);
        const ek = k0 < k1 ? `${k0}|${k1}` : `${k1}|${k0}`;
        edgeCounts.set(ek, (edgeCounts.get(ek) ?? 0) + 1);
      }
    }
  }

  let open = 0;
  for (const count of edgeCounts.values()) {
    if (count === 1) open++;
  }
  return open;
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

  // Watertight rear assembly sharing exact x=0.00 perimeter edges with body loft
  const rearAssy = buildWatertightRearAssembly(ev);
  const rearPaintedMesh = new THREE.Mesh(trackGeo(rearAssy.paintedGeo), paintMat);
  rearPaintedMesh.castShadow = true;
  rearPaintedMesh.receiveShadow = true;
  exteriorShell.add(rearPaintedMesh);

  const rearDiffuserMesh = new THREE.Mesh(trackGeo(rearAssy.diffuserGeo), darkTrimMat);
  rearDiffuserMesh.receiveShadow = true;
  exteriorShell.add(rearDiffuserMesh);

  // Close gap behind rear wheel arch blending seamlessly into bumper
  const rearArchCloseGeo = trackGeo(buildRearArchClosingPanels(ev));
  const rearArchCloseMesh = new THREE.Mesh(rearArchCloseGeo, wheelWellMat);
  exteriorShell.add(rearArchCloseMesh);

  // Audit rear seam manifold edges
  const rearOpenEdgeCount = auditRearOpenEdges([
    rearAssy.paintedGeo,
    rearAssy.diffuserGeo,
    rearArchCloseGeo,
  ]);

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

  // --- 5. Rebuilt Rear: Continuous Thin Light Bar (+5mm), Flat Recessed Plate, 4 Fins, 3cm Oval Exhausts ---
  exteriorShell.add(
    new THREE.Mesh(trackGeo(buildContinuousRearLightBar(ev, 0.805, 0.028, 0.003)), smokedTailMat)
  );

  const brakeLightMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xcc1414,
      emissive: 0xff1616,
      emissiveIntensity: 1.4,
      roughness: 0.18,
    })
  );
  exteriorShell.add(
    new THREE.Mesh(trackGeo(buildContinuousRearLightBar(ev, 0.805, 0.009, 0.005)), brakeLightMat)
  );

  // Flat centered number plate inside shallow flat recess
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
    trackGeo(new THREE.PlaneGeometry(0.50, 0.125)),
    trackMat(new THREE.MeshBasicMaterial({ map: plateTex }))
  );
  plateMesh.rotation.y = Math.PI;
  plateMesh.position.set(0, 0.57, rearAssy.plateBackZ - 0.004);
  exteriorShell.add(plateMesh);

  // 4 thin vertical diffuser fins anchored into lower dark diffuser surface
  const rearSt = ev.stationAt(0.0);
  const finGeo = trackGeo(new THREE.BoxGeometry(0.015, 0.14, 0.11));
  for (const fx of [-0.32, -0.11, 0.11, 0.32]) {
    const fin = new THREE.Mesh(finGeo, darkTrimMat);
    const finZ = ev.planZ(0.0, Math.abs(fx) / rearSt.hw);
    fin.position.set(fx, 0.30, finZ + 0.018);
    exteriorShell.add(fin);
  }

  // Two oval exhaust tips set INTO diffuser cutouts, protruding strictly 3 cm (0.03 m)
  const exhaustOuterMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xaab4be, metalness: 0.92, roughness: 0.22 }));
  const exhaustInnerMat = trackMat(new THREE.MeshBasicMaterial({ color: 0x030304, side: THREE.DoubleSide }));
  const exhaustRingGeo = trackGeo(new THREE.TorusGeometry(0.056, 0.009, 10, 26));
  const exhaustTubeGeo = trackGeo(new THREE.CylinderGeometry(0.054, 0.050, 0.24, 22, 1, true));
  exhaustTubeGeo.rotateX(Math.PI / 2);
  const exhaustBaffleGeo = trackGeo(new THREE.CircleGeometry(0.050, 20));

  for (const side of [1, -1] as const) {
    const exX = side * EXHAUST_X;
    const cutoutZ = ev.planZ(0.0, Math.abs(exX) / rearSt.hw);
    const exGroup = new THREE.Group();
    exGroup.position.set(exX, EXHAUST_Y, cutoutZ - 0.03); // protrudes strictly 3 cm rearward!
    exGroup.scale.set(1.48, 0.85, 1.0);
    exGroup.add(new THREE.Mesh(exhaustRingGeo, exhaustOuterMat));
    const bore = new THREE.Mesh(exhaustTubeGeo, exhaustInnerMat);
    bore.position.z = 0.12;
    const baffle = new THREE.Mesh(exhaustBaffleGeo, exhaustInnerMat);
    baffle.rotation.y = Math.PI;
    baffle.position.z = 0.23;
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
  const flameGeo = trackGeo(new THREE.ConeGeometry(0.085, 0.44, 8));
  flameGeo.rotateX(-Math.PI / 2);
  const flameMesh = new THREE.Mesh(flameGeo, flameMat);
  flameMesh.position.set(EXHAUST_X, EXHAUST_Y, ev.planZ(0.0, EXHAUST_X / rearSt.hw) - 0.25);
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

    brakeLightMat.emissiveIntensity = telemetry.braking ? 4.2 : telemetry.headlightsOn ? 1.4 : 0.45;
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

  const setWireframe = (enabled: boolean) => {
    paintMat.wireframe = enabled;
    darkTrimMat.wireframe = enabled;
    glassMat.wireframe = enabled;
    smokedTailMat.wireframe = enabled;
    glossBlackMat.wireframe = enabled;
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
    rearOpenEdgeCount,
    update,
    setCockpitVisibility,
    setWireframe,
    dispose,
  };
}
