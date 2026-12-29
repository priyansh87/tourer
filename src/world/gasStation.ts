import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import type { WeatherPreset } from '../types';
import {
  GAS_STATION_CANOPY_BOUNDS,
  GAS_STATION_PLACEMENT,
  GAS_STATION_PUDDLES,
  stationLocalToWorld,
} from './gasStationConfig';

export interface GasStationAssets {
  group: THREE.Group;
  setWeather(weather: WeatherPreset): void;
  update(dt: number, time: number): void;
  unload(): void;
  isLoaded(): boolean;
  dispose(): void;
}

function applyAnisotropy(mat: THREE.Material, aniso: number): void {
  if (!(mat instanceof THREE.MeshStandardMaterial)) return;
  const maps: Array<THREE.Texture | null> = [
    mat.map,
    mat.normalMap,
    mat.roughnessMap,
    mat.metalnessMap,
    mat.emissiveMap,
    mat.aoMap,
    mat.alphaMap,
  ];
  for (let i = 0; i < maps.length; i++) {
    const tex = maps[i];
    if (tex) {
      tex.anisotropy = aniso;
      tex.needsUpdate = true;
    }
  }
}

function createGrassCardTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  let seed = 8241;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  const bladeCount = 14;
  for (let i = 0; i < bladeCount; i++) {
    const t = i / (bladeCount - 1);
    const baseX = size * (0.20 + t * 0.60) + (rand() - 0.5) * 8;
    const baseY = size;
    const height = size * (0.50 + rand() * 0.44);
    const lean = ((t - 0.5) * 44 + (rand() - 0.5) * 26);
    const halfW = 3.2 + rand() * 2.6;

    const tipX = Math.max(6, Math.min(size - 6, baseX + lean));
    const tipY = Math.max(4, baseY - height);
    const ctrlX = baseX + lean * 0.38;
    const ctrlY = baseY - height * 0.58;

    const g = ctx.createLinearGradient(baseX, baseY, tipX, tipY);
    const palette = i % 3;
    if (palette === 0) {
      g.addColorStop(0.0, '#1f2b16');
      g.addColorStop(0.45, '#3b4e29');
      g.addColorStop(1.0, '#5a6e3b');
    } else if (palette === 1) {
      g.addColorStop(0.0, '#233019');
      g.addColorStop(0.5, '#4f6534');
      g.addColorStop(1.0, '#6a7e45');
    } else {
      g.addColorStop(0.0, '#1b2414');
      g.addColorStop(0.5, '#2d3d20');
      g.addColorStop(1.0, '#46582e');
    }

    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(baseX - halfW, baseY);
    ctx.quadraticCurveTo(ctrlX - halfW * 0.45, ctrlY, tipX, tipY);
    ctx.quadraticCurveTo(ctrlX + halfW * 0.45, ctrlY, baseX + halfW, baseY);
    ctx.closePath();
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function createCrossedGrassCardGeometry(): THREE.BufferGeometry {
  const hw = 0.14;
  const h = 0.24;
  // Two intersecting vertical quads at 90 degrees with upward-biased normals
  const positions = new Float32Array([
    -hw, 0, 0,  hw, 0, 0,  hw, h, 0,  -hw, h, 0,
     0, 0, -hw,  0, 0, hw,  0, h, hw,   0, h, -hw,
  ]);
  const normals = new Float32Array([
    0, 1, 0,  0, 1, 0,  0, 1, 0,  0, 1, 0,
    0, 1, 0,  0, 1, 0,  0, 1, 0,  0, 1, 0,
  ]);
  const uvs = new Float32Array([
    0, 0,  1, 0,  1, 1,  0, 1,
    0, 0,  1, 0,  1, 1,  0, 1,
  ]);
  const indices = [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7];

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

const stripV0 = new THREE.Vector3();
const stripV1 = new THREE.Vector3();
const stripV2 = new THREE.Vector3();

/**
 * Removes collapsed/hanging canopy triangles below `minLocalY` (in station-local space)
 * while preserving the intact horizontal canopy ceiling, fascia, and lights above it.
 */
function stripHangingCanopyTriangles(mesh: THREE.Mesh, minLocalY: number): void {
  const geo = mesh.geometry;
  const pos = geo.getAttribute('position');
  if (!pos) return;
  const mat = mesh.matrixWorld;

  if (geo.index) {
    const idx = geo.index;
    const kept: number[] = [];
    for (let i = 0; i < idx.count; i += 3) {
      const a = idx.getX(i);
      const b = idx.getX(i + 1);
      const c = idx.getX(i + 2);
      stripV0.fromBufferAttribute(pos, a).applyMatrix4(mat);
      stripV1.fromBufferAttribute(pos, b).applyMatrix4(mat);
      stripV2.fromBufferAttribute(pos, c).applyMatrix4(mat);
      if (stripV0.y >= minLocalY && stripV1.y >= minLocalY && stripV2.y >= minLocalY) {
        kept.push(a, b, c);
      }
    }
    if (kept.length !== idx.count) {
      const arr =
        pos.count > 65535 ? new Uint32Array(kept) : new Uint16Array(kept);
      geo.setIndex(new THREE.BufferAttribute(arr, 1));
    }
    return;
  }

  const keptTris: number[] = [];
  for (let i = 0; i < pos.count; i += 3) {
    stripV0.fromBufferAttribute(pos, i).applyMatrix4(mat);
    stripV1.fromBufferAttribute(pos, i + 1).applyMatrix4(mat);
    stripV2.fromBufferAttribute(pos, i + 2).applyMatrix4(mat);
    if (stripV0.y >= minLocalY && stripV1.y >= minLocalY && stripV2.y >= minLocalY) {
      keptTris.push(i, i + 1, i + 2);
    }
  }
  if (keptTris.length !== pos.count) {
    const arr =
      pos.count > 65535 ? new Uint32Array(keptTris) : new Uint16Array(keptTris);
    geo.setIndex(new THREE.BufferAttribute(arr, 1));
  }
}

function createContactShadowTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 6, 64, 64, 62);
  g.addColorStop(0.0, 'rgba(6, 8, 10, 0.80)');
  g.addColorStop(0.48, 'rgba(6, 8, 10, 0.42)');
  g.addColorStop(0.82, 'rgba(6, 8, 10, 0.10)');
  g.addColorStop(1.0, 'rgba(6, 8, 10, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = maxAnisotropy;
  return tex;
}

/**
 * Generates a world-aligned transparent decal overlay covering the core forecourt:
 * oil stains near pumps, branching cracks, curved weathered tyre exit marks, and faded bay lines.
 */
function createForecourtDecalTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const w = 1024;
  const h = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);

  // Maps world (x in [-24.5, -5.0], z in [-23.0, +10.0]) -> canvas (u, v)
  const wx = (x: number) => ((x - -24.5) / 19.5) * w;
  const wz = (z: number) => ((z - -23.0) / 33.0) * h;

  let seed = 9182;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  // 1. Faded yellow & white bay lines flanking fuel lane and shop parking bays
  ctx.save();
  ctx.lineCap = 'butt';
  // Fuel lane right guide line (between pump island & exit lane)
  ctx.strokeStyle = 'rgba(214, 178, 72, 0.34)';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(wx(-11.2), wz(-12.2));
  ctx.lineTo(wx(-11.2), wz(-1.8));
  ctx.stroke();
  // Outer yellow lane line near kerb side
  ctx.strokeStyle = 'rgba(214, 178, 72, 0.28)';
  ctx.beginPath();
  ctx.moveTo(wx(-7.85), wz(-12.2));
  ctx.lineTo(wx(-7.85), wz(-1.6));
  ctx.stroke();
  // Cross bay dividers along fuel lane
  ctx.strokeStyle = 'rgba(220, 224, 214, 0.26)';
  ctx.lineWidth = 5;
  for (const bz of [-11.8, -8.4, -5.0, -1.8]) {
    ctx.beginPath();
    ctx.moveTo(wx(-11.2), wz(bz));
    ctx.lineTo(wx(-7.85), wz(bz));
    ctx.stroke();
  }
  // Shop-side parking bay lines
  ctx.strokeStyle = 'rgba(224, 226, 218, 0.24)';
  ctx.lineWidth = 4;
  for (const bz of [-16.0, -12.6, -9.2, -5.8]) {
    ctx.beginPath();
    ctx.moveTo(wx(-18.6), wz(bz));
    ctx.lineTo(wx(-14.6), wz(bz));
    ctx.stroke();
  }
  // Weather-chip paint lines slightly so they feel aged
  ctx.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 600; i++) {
    ctx.fillStyle = `rgba(0,0,0,${(0.25 + rand() * 0.55).toFixed(2)})`;
    ctx.fillRect(rand() * w, rand() * h, 2 + rand() * 9, 2 + rand() * 14);
  }
  ctx.restore();

  // 2. Curved weathered tyre marks leading from under canopy out to the road
  const drawTyreTrack = (xOff: number) => {
    ctx.save();
    ctx.strokeStyle = 'rgba(18, 20, 22, 0.28)';
    ctx.lineWidth = 11;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(wx(-9.76 + xOff), wz(-10.2));
    ctx.lineTo(wx(-9.76 + xOff), wz(-1.0));
    ctx.quadraticCurveTo(wx(-9.6 + xOff), wz(4.5), wx(-5.1 + xOff), wz(9.4));
    ctx.stroke();
    ctx.restore();
  };
  drawTyreTrack(-0.84);
  drawTyreTrack(0.84);

  // Secondary faded tracks on shop side
  ctx.save();
  ctx.strokeStyle = 'rgba(22, 24, 26, 0.16)';
  ctx.lineWidth = 9;
  ctx.beginPath();
  ctx.moveTo(wx(-15.9), wz(-13.5));
  ctx.quadraticCurveTo(wx(-14.8), wz(-4.0), wx(-9.5), wz(2.8));
  ctx.stroke();
  ctx.restore();

  // 3. Oil stains near all 3 pumps (dark slick with subtle iridescent sheen)
  const oilSpots: Array<[number, number, number]> = [
    [-10.65, -2.9, 44],
    [-10.45, -5.6, 52],
    [-10.75, -8.3, 46],
    [-13.45, -5.5, 40],
    [-13.20, -8.4, 34],
    [-16.4, -10.2, 30],
    [-9.55, -7.1, 36], // subtle drip under parked car bay
  ];
  for (let i = 0; i < oilSpots.length; i++) {
    const [ox, oz, rad] = oilSpots[i];
    const cx = wx(ox);
    const cz = wz(oz);
    const g = ctx.createRadialGradient(cx, cz, 4, cx, cz, rad);
    g.addColorStop(0.0, 'rgba(10, 11, 13, 0.62)');
    g.addColorStop(0.45, 'rgba(16, 18, 22, 0.42)');
    g.addColorStop(0.76, 'rgba(26, 30, 32, 0.18)');
    g.addColorStop(1.0, 'rgba(26, 30, 32, 0.0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(cx, cz, rad * 0.85, rad * 1.15, rand() * 0.6, 0, Math.PI * 2);
    ctx.fill();

    // Subtle rainbow petrol-film rim
    const ir = ctx.createRadialGradient(cx - 4, cz - 4, rad * 0.2, cx, cz, rad * 0.72);
    ir.addColorStop(0.0, 'rgba(62, 120, 118, 0.12)');
    ir.addColorStop(0.55, 'rgba(108, 72, 124, 0.09)');
    ir.addColorStop(1.0, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = ir;
    ctx.beginPath();
    ctx.arc(cx, cz, rad * 0.72, 0, Math.PI * 2);
    ctx.fill();
  }

  // 4. Branching hairline concrete cracks with faint moss lip
  const crackSeeds: Array<[number, number, number]> = [
    [-16.2, -16.5, 0.3],
    [-18.0, -4.5, 1.1],
    [-13.8, 1.2, -0.5],
    [-8.4, 2.2, 0.7],
    [-11.6, -15.4, 2.0],
    [-7.4, -14.8, 2.4],
    [-14.6, -1.0, -1.2],
    [-9.2, -12.6, 0.9],
  ];
  for (let i = 0; i < crackSeeds.length; i++) {
    let px = wx(crackSeeds[i][0]);
    let py = wz(crackSeeds[i][1]);
    let ang = crackSeeds[i][2];
    const segs = 14 + Math.floor(rand() * 10);

    // Faint mossy seam halo
    ctx.strokeStyle = 'rgba(42, 56, 32, 0.24)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(px, py);
    const pts: Array<[number, number]> = [[px, py]];
    for (let s = 0; s < segs; s++) {
      ang += (rand() - 0.5) * 0.85;
      const step = 12 + rand() * 16;
      px += Math.cos(ang) * step;
      py += Math.sin(ang) * step;
      pts.push([px, py]);
      ctx.lineTo(px, py);
    }
    ctx.stroke();

    // Sharp dark hairline core
    ctx.strokeStyle = 'rgba(14, 16, 16, 0.72)';
    ctx.lineWidth = 1.8;
    ctx.stroke();

    // Short branch crack
    if (pts.length > 6) {
      const bp = pts[Math.floor(pts.length * 0.45)];
      let bx = bp[0];
      let by = bp[1];
      let bang = ang + (rand() < 0.5 ? 0.8 : -0.8);
      ctx.beginPath();
      ctx.moveTo(bx, by);
      for (let s = 0; s < 5; s++) {
        bang += (rand() - 0.5) * 0.7;
        bx += Math.cos(bang) * (9 + rand() * 11);
        by += Math.sin(bang) * (9 + rand() * 11);
        ctx.lineTo(bx, by);
      }
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function createForecourtGroundGeometry(): THREE.BufferGeometry {
  const minX = -29.0;
  const maxX = -4.05;
  const minZ = -26.5;
  const maxZ = 14.5;
  const segX = 40;
  const segZ = 56;
  const geo = new THREE.PlaneGeometry(maxX - minX, maxZ - minZ, segX, segZ);
  geo.rotateX(-Math.PI / 2);
  geo.translate((minX + maxX) * 0.5, 0, (minZ + maxZ) * 0.5);

  const smooth = (a: number, b: number, x: number) => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };

  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);

    // Core level concrete height (0.042 m), flush below building walls and kerb top
    let y = 0.042;

    // East join (highway edge at x = -4.0): taper down smoothly to 0.026 (zero step, zero z-fight)
    if (x > -5.8) {
      const roadT = smooth(-5.8, -4.05, x);
      y = 0.042 * (1 - roadT) + 0.026 * roadT;
    }

    // Outer mountain perimeter taper into flattened terrain (-0.14)
    const dWest = Math.max(0, -25.2 - x);
    const dNorth = Math.max(0, -23.0 - z);
    const dSouth = Math.max(0, z - 10.6);
    const dEdge = Math.max(dWest, dNorth, dSouth);
    if (dEdge > 0) {
      const edgeT = smooth(0, 3.6, dEdge);
      y = y * (1 - edgeT) + -0.22 * edgeT;
    }

    pos.setY(i, y);
    // Real-world concrete scan scale: 1 repeat = 3.0 m
    uv.setXY(i, x / 3.0, z / 3.0);
  }
  geo.computeVertexNormals();
  return geo;
}

const FORECOURT_NOISE_GLSL = /* glsl */ `
  varying vec3 vFcWorldPos;

  float fcHash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float fcNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(fcHash(i + vec2(0.0, 0.0)), fcHash(i + vec2(1.0, 0.0)), u.x),
      mix(fcHash(i + vec2(0.0, 1.0)), fcHash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float fcFbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * fcNoise(p);
      p *= 2.04;
      a *= 0.5;
    }
    return v;
  }
`;

function createBilingualSignTexture(
  hindi: string,
  english: string,
  subline: string,
  style: 'fascia' | 'shop' | 'pylon',
  maxAnisotropy: number
): THREE.CanvasTexture {
  const w = style === 'pylon' ? 512 : 1024;
  const h = style === 'pylon' ? 768 : 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  if (style === 'fascia') {
    ctx.fillStyle = '#8b241c';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#d8d2c4';
    ctx.fillRect(0, h - 42, w, 42);
    ctx.strokeStyle = '#d8b44c';
    ctx.lineWidth = 10;
    ctx.strokeRect(10, 10, w - 20, h - 20);

    ctx.fillStyle = '#f5eed8';
    ctx.textAlign = 'center';
    ctx.font = '800 66px sans-serif';
    ctx.fillText(hindi, w * 0.5, 92);
    ctx.font = '900 68px sans-serif';
    ctx.fillText(english, w * 0.5, 174);
    ctx.fillStyle = '#1e2428';
    ctx.font = '700 26px sans-serif';
    ctx.fillText(subline, w * 0.5, h - 13);
  } else if (style === 'shop') {
    ctx.fillStyle = '#1c3b2f';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#e5b93a';
    ctx.lineWidth = 12;
    ctx.strokeRect(10, 10, w - 20, h - 20);
    ctx.fillStyle = '#f6e7b8';
    ctx.textAlign = 'center';
    ctx.font = '800 62px sans-serif';
    ctx.fillText(hindi, w * 0.5, 90);
    ctx.font = '800 58px sans-serif';
    ctx.fillText(english, w * 0.5, 166);
    ctx.fillStyle = '#c8d6cc';
    ctx.font = '700 26px sans-serif';
    ctx.fillText(subline, w * 0.5, 218);
  } else {
    ctx.fillStyle = '#18242e';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#9c2820';
    ctx.fillRect(0, 0, w, 195);
    ctx.strokeStyle = '#d4d8d4';
    ctx.lineWidth = 14;
    ctx.strokeRect(10, 10, w - 20, h - 20);

    ctx.textAlign = 'center';
    ctx.fillStyle = '#f8f2e4';
    ctx.font = '800 72px sans-serif';
    ctx.fillText(hindi, w * 0.5, 86);
    ctx.font = '900 62px sans-serif';
    ctx.fillText(english, w * 0.5, 158);

    ctx.fillStyle = '#f2c138';
    ctx.font = '700 32px sans-serif';
    ctx.fillText(subline, w * 0.5, 255);

    // Petrol / Diesel vintage price boards
    const drawRate = (y: number, label: string, price: string, col: string) => {
      ctx.fillStyle = '#0e1419';
      ctx.fillRect(42, y, w - 84, 150);
      ctx.strokeStyle = '#404c56';
      ctx.lineWidth = 4;
      ctx.strokeRect(42, y, w - 84, 150);
      ctx.fillStyle = '#c8d0d4';
      ctx.textAlign = 'left';
      ctx.font = '700 34px sans-serif';
      ctx.fillText(label, 68, y + 52);
      ctx.fillStyle = col;
      ctx.textAlign = 'right';
      ctx.font = '800 64px monospace';
      ctx.fillText(price, w - 68, y + 124);
    };
    drawRate(310, 'पेट्रोल · PETROL', '₹ 96.40', '#ff6b4a');
    drawRate(495, 'डीज़ल · DIESEL', '₹ 87.80', '#70e28c');

    ctx.fillStyle = '#b4c0c4';
    ctx.textAlign = 'center';
    ctx.font = '700 24px sans-serif';
    ctx.fillText('NH-3 · ROHTANG PASS ROAD', w * 0.5, 706);
  }

  // Light weathering grime so signs match the abandoned mountain station mood
  let seed = style === 'pylon' ? 7711 : style === 'shop' ? 5531 : 2299;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 650; i++) {
    ctx.fillStyle = `rgba(38, 34, 28, ${(0.08 + rand() * 0.22).toFixed(3)})`;
    ctx.fillRect(rand() * w, rand() * h, 2 + rand() * 8, 2 + rand() * 14);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

export async function loadGasStation(
  maxAnisotropy: number,
  onProgress?: (percent: number) => void
): Promise<GasStationAssets> {
  await MeshoptDecoder.ready;

  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const url = `${import.meta.env.BASE_URL}models/gas-station.glb`;

  const gltf = await new Promise<Awaited<ReturnType<GLTFLoader['loadAsync']>>>(
    (resolve, reject) => {
      loader.load(
        url,
        (result) => resolve(result),
        (event) => {
          if (onProgress && event.lengthComputable && event.total > 0) {
            onProgress(Math.min(99, Math.round((event.loaded / event.total) * 100)));
          }
        },
        (err) => reject(err instanceof Error ? err : new Error('Failed to load gas-station.glb'))
      );
    }
  );

  const group = new THREE.Group();
  group.name = 'manali-gas-station';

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

  // 1. Opaque darker rough 2K asphalt forecourt (1 repeat = 3.0 m) with dual-offset anti-tiling & noise puddles
  const texLoader = new THREE.TextureLoader();
  const base = import.meta.env.BASE_URL;
  const loadGroundMap = (path: string, srgb: boolean) => {
    const tex = trackTex(texLoader.load(`${base}textures/${path}`));
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = maxAnisotropy;
    tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    return tex;
  };
  const asphaltAlbedo = loadGroundMap('road/asphalt_diff_2k.webp', true);
  const asphaltNormal = loadGroundMap('road/asphalt_nor_gl_2k.webp', false);
  const asphaltRoughness = loadGroundMap('road/asphalt_rough_2k.webp', false);

  const fcUniforms = {
    uWetness: { value: 1.0 },
  };
  const fcGeo = trackGeo(createForecourtGroundGeometry());
  const fcMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: asphaltAlbedo,
      normalMap: asphaltNormal,
      normalScale: new THREE.Vector2(1.0, 1.0),
      roughnessMap: asphaltRoughness,
      roughness: 1.0,
      metalness: 0.0,
      envMapIntensity: 0.85,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    })
  );
  fcMat.customProgramCacheKey = () => 'forecourt-asphalt-pbr-v2';
  fcMat.onBeforeCompile = (shader) => {
    shader.uniforms.uWetness = fcUniforms.uWetness;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>\nvarying vec3 vFcWorldPos;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>\nvFcWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\nuniform float uWetness;\n${FORECOURT_NOISE_GLSL}`
      )
      .replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
          vec2 fcXZ = vFcWorldPos.xz;
          float fcAntiTile = smoothstep(0.30, 0.70, fcFbm(fcXZ * 0.14));
          vec2 fcUvB = vMapUv * 0.63 + vec2(4.31, 2.19);
          vec4 sampledDiffuseColor = mix(texture2D(map, vMapUv), texture2D(map, fcUvB), fcAntiTile);

          float fcEdgeNoise = (fcFbm(fcXZ * 0.22 + vec2(1.4, -2.8)) - 0.5) * 2.6;
          // Organic blend into surrounding mossy mud (west, north, south)
          float dWest = max(0.0, (-25.0 + fcEdgeNoise * 0.65) - fcXZ.x);
          float dNorth = max(0.0, (-22.6 + fcEdgeNoise * 0.65) - fcXZ.y);
          float dSouth = max(0.0, fcXZ.y - (10.2 + fcEdgeNoise * 0.65));
          float fcMudMask = smoothstep(0.0, 2.8, max(dWest, max(dNorth, dSouth)));

          // Seamless brightness transition along the east highway edge (x in [-5.85, -4.15])
          float fcRoadMask = smoothstep(-5.85 + fcEdgeNoise * 0.22, -4.15, fcXZ.x);

          // Canopy footprint: keep floor dry underneath roof, boost puddle strip at drip line
          float cMinX = ${GAS_STATION_CANOPY_BOUNDS.minX.toFixed(2)};
          float cMaxX = ${GAS_STATION_CANOPY_BOUNDS.maxX.toFixed(2)};
          float cMinZ = ${GAS_STATION_CANOPY_BOUNDS.minZ.toFixed(2)};
          float cMaxZ = ${GAS_STATION_CANOPY_BOUNDS.maxZ.toFixed(2)};
          vec2 cCenter = vec2((cMinX + cMaxX) * 0.5, (cMinZ + cMaxZ) * 0.5);
          vec2 cHalf = vec2((cMaxX - cMinX) * 0.5, (cMaxZ - cMinZ) * 0.5);
          vec2 cQ = abs(fcXZ - cCenter) - cHalf;
          float dCanopy = length(max(cQ, 0.0)) + min(max(cQ.x, cQ.y), 0.0);
          float inCanopy = 1.0 - smoothstep(-0.35, 0.25, dCanopy);
          float dripLineMask = exp(-pow(abs(dCanopy - 0.12) / 0.52, 2.0));

          // Noise puddle mask covering ~15% of open forecourt outside canopy
          float pNoise = fcFbm(fcXZ * 0.27 + vec2(4.2, -1.7));
          float fcPuddle = smoothstep(0.61, 0.72, pNoise);
          fcPuddle = max(fcPuddle, dripLineMask * smoothstep(0.32, 0.60, fcFbm(fcXZ * 0.55)));
          float gp0 = 1.0 - smoothstep(${(GAS_STATION_PUDDLES[0].radius * 0.55).toFixed(2)}, ${GAS_STATION_PUDDLES[0].radius.toFixed(2)}, length(fcXZ - vec2(${GAS_STATION_PUDDLES[0].x.toFixed(2)}, ${GAS_STATION_PUDDLES[0].z.toFixed(2)})) + (pNoise - 0.5) * 0.9);
          float gp1 = 1.0 - smoothstep(${(GAS_STATION_PUDDLES[1].radius * 0.55).toFixed(2)}, ${GAS_STATION_PUDDLES[1].radius.toFixed(2)}, length(fcXZ - vec2(${GAS_STATION_PUDDLES[1].x.toFixed(2)}, ${GAS_STATION_PUDDLES[1].z.toFixed(2)})) + (pNoise - 0.5) * 0.9);
          float gp2 = 1.0 - smoothstep(${(GAS_STATION_PUDDLES[2].radius * 0.55).toFixed(2)}, ${GAS_STATION_PUDDLES[2].radius.toFixed(2)}, length(fcXZ - vec2(${GAS_STATION_PUDDLES[2].x.toFixed(2)}, ${GAS_STATION_PUDDLES[2].z.toFixed(2)})) + (pNoise - 0.5) * 0.9);
          fcPuddle = max(fcPuddle, max(gp0, max(gp1, gp2)));
          fcPuddle *= (1.0 - inCanopy) * (1.0 - fcMudMask) * uWetness;

          // Darker station asphalt blending seamlessly into highway road brightness at x = -4.05
          sampledDiffuseColor.rgb *= mix(0.66, 1.0, fcRoadMask * (1.0 - fcMudMask));
          sampledDiffuseColor.rgb *= mix(1.0, 0.56, fcPuddle);
          sampledDiffuseColor.rgb = mix(sampledDiffuseColor.rgb, vec3(0.032, 0.038, 0.023), fcMudMask);
          diffuseColor *= sampledDiffuseColor;
        #endif`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `float roughnessFactor = roughness;
        #ifdef USE_ROUGHNESSMAP
          float rAntiTile = smoothstep(0.30, 0.70, fcFbm(vFcWorldPos.xz * 0.14));
          vec2 rUvB = vRoughnessMapUv * 0.63 + vec2(4.31, 2.19);
          float rSample = mix(texture2D(roughnessMap, vRoughnessMapUv).g, texture2D(roughnessMap, rUvB).g, rAntiTile);
          // Matte rough asphalt centered at ~0.80 everywhere; glossy 0.08 ONLY inside puddles
          roughnessFactor = mix(0.72, 0.88, rSample);
          roughnessFactor = mix(roughnessFactor, 0.94, fcMudMask);
          roughnessFactor = mix(roughnessFactor, 0.08, fcPuddle);
        #endif`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#ifdef USE_NORMALMAP_TANGENTSPACE
          float nAntiTile = smoothstep(0.30, 0.70, fcFbm(vFcWorldPos.xz * 0.14));
          vec2 nUvB = vNormalMapUv * 0.63 + vec2(4.31, 2.19);
          vec3 mapNA = texture2D(normalMap, vNormalMapUv).xyz * 2.0 - 1.0;
          vec3 mapNB = texture2D(normalMap, nUvB).xyz * 2.0 - 1.0;
          vec3 mapN = mix(mapNA, mapNB, nAntiTile);
          mapN.xy *= normalScale;
          normal = normalize(tbn * mapN);
          normal = normalize(mix(normal, vNormal, fcPuddle * 0.90));
        #endif`
      );
  };

  const forecourtGround = new THREE.Mesh(fcGeo, fcMat);
  forecourtGround.receiveShadow = true;
  forecourtGround.name = 'station-forecourt-pbr';
  group.add(forecourtGround);

  // 1b. Surface decals (oil stains near pumps, branching cracks, tyre marks, faded bay lines)
  const decalTex = trackTex(createForecourtDecalTexture(maxAnisotropy));
  const decalGeo = trackGeo(new THREE.PlaneGeometry(19.5, 33.0));
  decalGeo.rotateX(-Math.PI / 2);
  const decalMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: decalTex,
      transparent: true,
      depthWrite: false,
      roughness: 0.72,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    })
  );
  const decalMesh = new THREE.Mesh(decalGeo, decalMat);
  decalMesh.position.set(-14.75, 0.046, -6.5);
  decalMesh.receiveShadow = true;
  decalMesh.name = 'station-forecourt-decals';
  group.add(decalMesh);

  // 1c. Soft contact shadows under pumps, canopy pillars, sign, street pole, dumpster & building base
  const contactTex = trackTex(createContactShadowTexture(maxAnisotropy));
  const contactMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: contactTex,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    })
  );
  const contactGeo = trackGeo(new THREE.PlaneGeometry(1, 1));
  contactGeo.rotateX(-Math.PI / 2);
  const tmpW = { x: 0, y: 0, z: 0 };
  const addContactShadow = (lx: number, lz: number, sx: number, sz: number) => {
    stationLocalToWorld(lx, 0, lz, tmpW);
    const m = new THREE.Mesh(contactGeo, contactMat);
    m.position.set(tmpW.x, 0.044, tmpW.z);
    m.scale.set(sz * GAS_STATION_PLACEMENT.scale, 1, sx * GAS_STATION_PLACEMENT.scale);
    group.add(m);
  };
  addContactShadow(-3.2, 1.60, 12.6, 2.3); // pump island strip
  addContactShadow(-7.95, 1.60, 2.1, 1.8); // pump 1
  addContactShadow(-5.05, 1.60, 2.1, 1.8); // pump 2
  addContactShadow(-1.32, 1.60, 2.1, 1.8); // pump 3
  addContactShadow(-6.40, 1.60, 1.6, 1.6); // canopy pillar 1
  addContactShadow(0.05, 1.60, 1.6, 1.6);  // canopy pillar 2
  addContactShadow(-7.60, 8.22, 2.2, 2.2); // price sign base
  addContactShadow(12.20, 8.30, 1.5, 1.5); // street lamp base
  addContactShadow(-13.6, -9.05, 3.0, 2.2); // dumpster
  addContactShadow(-0.4, -6.15, 18.2, 2.8); // building front base apron

  // 1d. Small gravel chips, fallen leaves & crack/edge grass tufts (InstancedMesh)
  let propSeed = 6021;
  const pRand = () => {
    propSeed = (propSeed * 16807) % 2147483647;
    return (propSeed - 1) / 2147483646;
  };
  const dummy = new THREE.Object3D();
  const inMainLane = (x: number, z: number) =>
    x > -10.8 && x < -8.6 && z > -12.0 && z < 1.5;

  // Gravel chips along edges, kerb gutter & cracks
  const gravelCount = 220;
  const gravelGeo = trackGeo(new THREE.DodecahedronGeometry(0.048, 0));
  const gravelMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0.0 })
  );
  const gravelInst = new THREE.InstancedMesh(gravelGeo, gravelMat, gravelCount);
  gravelInst.name = 'station-gravel';
  const col = new THREE.Color();
  for (let i = 0; i < gravelCount; i++) {
    let gx = -25.0 + pRand() * 19.2;
    let gz = -22.5 + pRand() * 32.5;
    if (i < 110) {
      // Cluster near kerb gutter & outer mud-concrete edge
      const mode = i % 3;
      if (mode === 0) gx = -7.3 + (pRand() - 0.5) * 1.1;
      else if (mode === 1) gx = -24.4 + (pRand() - 0.5) * 2.2;
      else gz = pRand() < 0.5 ? -21.8 + (pRand() - 0.5) * 2.0 : 9.4 + (pRand() - 0.5) * 2.2;
    }
    const sc = 0.65 + pRand() * 1.1;
    dummy.position.set(gx, 0.048, gz);
    dummy.rotation.set(pRand() * 3, pRand() * 6, pRand() * 3);
    dummy.scale.set(sc * 1.2, sc * 0.55, sc);
    dummy.updateMatrix();
    gravelInst.setMatrixAt(i, dummy.matrix);
    const v = 0.28 + pRand() * 0.24;
    col.setRGB(v * 1.02, v, v * 0.92);
    gravelInst.setColorAt(i, col);
  }
  gravelInst.instanceMatrix.needsUpdate = true;
  if (gravelInst.instanceColor) gravelInst.instanceColor.needsUpdate = true;
  group.add(gravelInst);

  // Alpha-tested crossed grass cards sprouting strictly in cracks, kerb edge & outer mud perimeter
  const grassCount = 130;
  const grassTex = trackTex(createGrassCardTexture(maxAnisotropy));
  const grassGeo = trackGeo(createCrossedGrassCardGeometry());
  const grassMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: grassTex,
      color: 0xffffff,
      alphaTest: 0.45,
      side: THREE.DoubleSide,
      roughness: 0.90,
      metalness: 0.0,
    })
  );
  const grassInst = new THREE.InstancedMesh(grassGeo, grassMat, grassCount);
  grassInst.name = 'station-grass-tufts';
  const crackTufts: Array<[number, number]> = [
    [-16.2, -16.5], [-18.0, -4.5], [-13.8, 1.2], [-8.4, 2.2],
    [-11.6, -15.4], [-7.4, -14.8], [-14.6, -1.0], [-9.2, -12.6],
  ];
  for (let i = 0; i < grassCount; i++) {
    let tx = -25.4;
    let tz = -22.5;
    if (i < 42) {
      const basePt = crackTufts[i % crackTufts.length];
      tx = basePt[0] + (pRand() - 0.5) * 0.84;
      tz = basePt[1] + (pRand() - 0.5) * 0.84;
    } else if (i < 84) {
      tx = -6.95 + (pRand() - 0.5) * 0.45;
      tz = -23.0 + pRand() * 21.0;
    } else {
      const side = i % 3;
      if (side === 0) {
        tx = -25.0 + (pRand() - 0.5) * 1.8;
        tz = -22.5 + pRand() * 32.0;
      } else if (side === 1) {
        tx = -24.5 + pRand() * 17.5;
        tz = -22.4 + (pRand() - 0.5) * 1.8;
      } else {
        tx = -24.5 + pRand() * 16.5;
        tz = 9.9 + (pRand() - 0.5) * 1.8;
      }
    }
    if (inMainLane(tx, tz)) {
      tx = -24.8 + (pRand() - 0.5) * 1.2;
    }
    const sc = 0.72 + pRand() * 0.82;
    dummy.position.set(tx, 0.042, tz);
    dummy.rotation.set((pRand() - 0.5) * 0.16, pRand() * Math.PI * 2, (pRand() - 0.5) * 0.16);
    dummy.scale.set(sc, sc * (0.78 + pRand() * 0.55), sc);
    dummy.updateMatrix();
    grassInst.setMatrixAt(i, dummy.matrix);
    col.setRGB(
      0.86 + pRand() * 0.22,
      0.88 + pRand() * 0.22,
      0.82 + pRand() * 0.18
    );
    grassInst.setColorAt(i, col);
  }
  grassInst.instanceMatrix.needsUpdate = true;
  if (grassInst.instanceColor) grassInst.instanceColor.needsUpdate = true;
  group.add(grassInst);

  // 2. Transformed station root matching GAS_STATION_PLACEMENT
  const stationRoot = new THREE.Group();
  stationRoot.position.set(
    GAS_STATION_PLACEMENT.x,
    GAS_STATION_PLACEMENT.y,
    GAS_STATION_PLACEMENT.z
  );
  stationRoot.rotation.y = GAS_STATION_PLACEMENT.rotY;
  stationRoot.scale.setScalar(GAS_STATION_PLACEMENT.scale);
  group.add(stationRoot);

  const model = gltf.scene;
  model.updateMatrixWorld(true);
  const glbGeos = new Set<THREE.BufferGeometry>();
  const glbMats = new Set<THREE.Material>();
  const glbTexs = new Set<THREE.Texture>();

  model.traverse((obj) => {
    // Hide the built-in glossy Forecourt_Slabs_19 so our dark rough asphalt ground is the sole floor mesh
    let cur: THREE.Object3D | null = obj;
    let canopyGroup: string | null = null;
    while (cur) {
      if (cur.name === 'Forecourt_Slabs_19') {
        obj.visible = false;
        return;
      }
      if (
        cur.name === 'Canopy_Soffit_11' ||
        cur.name === 'Canopy_Fascia_9' ||
        cur.name === 'Canopy_Details_7'
      ) {
        canopyGroup = cur.name;
      }
      cur = cur.parent;
    }
    if (!(obj instanceof THREE.Mesh)) return;
    // Strip collapsed/hanging canopy beam & dangling conduit triangles blocking the chase camera at spawn
    if (
      canopyGroup === 'Canopy_Soffit_11' ||
      canopyGroup === 'Canopy_Fascia_9' ||
      (canopyGroup === 'Canopy_Details_7' && obj.name !== 'Object_28')
    ) {
      stripHangingCanopyTriangles(obj, 4.22);
    }
    obj.castShadow = true;
    obj.receiveShadow = true;
    // Prevent quantized Meshopt bounding-sphere culling when close under the canopy
    obj.frustumCulled = false;
    glbGeos.add(obj.geometry);
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (let i = 0; i < mats.length; i++) {
      const m = mats[i];
      glbMats.add(m);
      applyAnisotropy(m, maxAnisotropy);
      if (m instanceof THREE.MeshStandardMaterial) {
        if (m.map) glbTexs.add(m.map);
        if (m.normalMap) glbTexs.add(m.normalMap);
        if (m.roughnessMap) glbTexs.add(m.roughnessMap);
        if (m.metalnessMap) glbTexs.add(m.metalnessMap);
        if (m.emissiveMap) glbTexs.add(m.emissiveMap);
        if (m.aoMap) glbTexs.add(m.aoMap);
        if (/GS_Concrete/i.test(m.name)) {
          m.roughness = Math.max(m.roughness, 0.85);
          m.envMapIntensity = 0.65;
        } else if (/GS_Roof|GS_Wall|GS_Store/i.test(m.name)) {
          m.envMapIntensity = 1.05;
        }
      }
    }
  });
  stationRoot.add(model);

  // 3. Bilingual Hindi / English "Manali" signs mounted cleanly onto fascia, shop & price pylon
  const fasciaTex = trackTex(
    createBilingualSignTexture(
      'मनाली फ्यूल पॉइंट',
      'MANALI FUEL STATION',
      'HP · SOLANG VALLEY HIGHWAY · 2,050 M',
      'fascia',
      maxAnisotropy
    )
  );
  const fasciaMat = trackMat(
    new THREE.MeshStandardMaterial({ map: fasciaTex, roughness: 0.62, metalness: 0.1 })
  );
  const frontFasciaSign = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(7.8, 1.18)), fasciaMat);
  frontFasciaSign.position.set(-3.2, 4.46, 5.14);
  stationRoot.add(frontFasciaSign);

  const sideFasciaSign = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(5.6, 1.06)), fasciaMat);
  sideFasciaSign.position.set(3.69, 4.46, 1.68);
  sideFasciaSign.rotation.y = Math.PI / 2;
  stationRoot.add(sideFasciaSign);

  const shopTex = trackTex(
    createBilingualSignTexture(
      'मनाली मोटर्स एवं चाय',
      'MANALI SERVICE & TEA',
      'OPEN · टायर · चाय · मैगी · SERVICE',
      'shop',
      maxAnisotropy
    )
  );
  const shopSign = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(3.62, 0.72)),
    trackMat(new THREE.MeshStandardMaterial({ map: shopTex, roughness: 0.65 }))
  );
  shopSign.position.set(-4.17, 3.66, -6.44);
  stationRoot.add(shopSign);

  const pylonTex = trackTex(
    createBilingualSignTexture(
      'मनाली',
      'MANALI',
      'ऊँचाई · ALT 2,050 M',
      'pylon',
      maxAnisotropy
    )
  );
  const pylonMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: pylonTex,
      roughness: 0.56,
      emissive: new THREE.Color(0x221b10),
      emissiveIntensity: 0.35,
    })
  );
  const pylonGeo = trackGeo(new THREE.PlaneGeometry(1.94, 2.79));
  const pylonFront = new THREE.Mesh(pylonGeo, pylonMat);
  pylonFront.position.set(-7.21, 4.82, 8.22);
  pylonFront.rotation.y = Math.PI / 2;
  stationRoot.add(pylonFront);
  const pylonBack = new THREE.Mesh(pylonGeo, pylonMat);
  pylonBack.position.set(-7.72, 4.82, 8.22);
  pylonBack.rotation.y = -Math.PI / 2;
  stationRoot.add(pylonBack);

  // 4. Flickering fluorescent tube light under the canopy soffit
  const tubeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xeaf6ff,
      emissive: new THREE.Color(0xd2eeff),
      emissiveIntensity: 2.2,
      roughness: 0.25,
    })
  );
  const tubeHousingMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x3b4248, roughness: 0.65, metalness: 0.45 })
  );
  const tubeHousing = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(2.6, 0.08, 0.22)),
    tubeHousingMat
  );
  tubeHousing.position.set(-3.2, 4.31, 2.25);
  stationRoot.add(tubeHousing);

  const tubeBar = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.036, 0.036, 2.4, 8)), tubeMat);
  tubeBar.rotation.z = Math.PI / 2;
  tubeBar.position.set(-3.2, 4.24, 2.25);
  stationRoot.add(tubeBar);

  const tubeLight = new THREE.PointLight(0xd4ecff, 11.0, 20, 1.7);
  tubeLight.position.set(-3.2, 4.02, 2.25);
  tubeLight.castShadow = false;
  stationRoot.add(tubeLight);

  // 5. Warm street lamp illuminating the wet forecourt entrance
  const lampBulbMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffe0a8,
      emissive: new THREE.Color(0xff9f38),
      emissiveIntensity: 2.6,
      roughness: 0.2,
    })
  );
  const lampBulb = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.18, 10, 8)), lampBulbMat);
  lampBulb.position.set(9.79, 8.02, 8.61);
  stationRoot.add(lampBulb);

  const streetLampLight = new THREE.PointLight(0xffa23e, 20.0, 30, 1.55);
  streetLampLight.position.set(9.79, 7.65, 8.61);
  streetLampLight.castShadow = false;
  stationRoot.add(streetLampLight);

  // 6. Animated rain dripping strictly along all 4 outer canopy eaves (zero allocations)
  const dripCount = 220;
  const dripPositions = new Float32Array(dripCount * 6);
  const dripOrigins = new Float32Array(dripCount * 3); // x, z, phase
  const dripSpeeds = new Float32Array(dripCount);

  const minLx = -10.02;
  const maxLx = 3.60;
  const minLz = -1.72;
  const maxLz = 4.96;
  const eaveY = 4.02;
  let dripSeed = 31415;
  const nextD = () => {
    dripSeed = (dripSeed * 16807) % 2147483647;
    return (dripSeed - 1) / 2147483646;
  };
  for (let i = 0; i < dripCount; i++) {
    const edge = i % 4;
    let dx = 0;
    let dz = 0;
    if (edge === 0) {
      dx = minLx + nextD() * (maxLx - minLx);
      dz = maxLz;
    } else if (edge === 1) {
      dx = minLx + nextD() * (maxLx - minLx);
      dz = minLz;
    } else if (edge === 2) {
      dx = minLx;
      dz = minLz + nextD() * (maxLz - minLz);
    } else {
      dx = maxLx;
      dz = minLz + nextD() * (maxLz - minLz);
    }
    dripOrigins[i * 3] = dx;
    dripOrigins[i * 3 + 1] = dz;
    dripOrigins[i * 3 + 2] = nextD();
    dripSpeeds[i] = 4.2 + nextD() * 2.8;
  }

  const dripGeo = trackGeo(new THREE.BufferGeometry());
  const dripAttr = new THREE.BufferAttribute(dripPositions, 3);
  dripGeo.setAttribute('position', dripAttr);
  const dripMat = trackMat(
    new THREE.LineBasicMaterial({
      color: 0xcbd9dd,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    })
  );
  const dripLines = new THREE.LineSegments(dripGeo, dripMat);
  dripLines.frustumCulled = false;
  stationRoot.add(dripLines);

  let loaded = true;
  let flickerIntensity = 1.0;
  let streetLampBase = 22.0;

  const setWeather = (weather: WeatherPreset) => {
    if (!loaded) return;
    dripLines.visible = weather === 'monsoon';
    if (weather === 'monsoon') {
      fcUniforms.uWetness.value = 1.0;
      flickerIntensity = 1.0;
      streetLampBase = 22.0;
    } else if (weather === 'snow') {
      fcUniforms.uWetness.value = 0.35;
      flickerIntensity = 0.85;
      streetLampBase = 18.0;
    } else if (weather === 'golden') {
      fcUniforms.uWetness.value = 0.12;
      flickerIntensity = 0.72;
      streetLampBase = 14.0;
    } else {
      fcUniforms.uWetness.value = 0.04;
      flickerIntensity = 0.45;
      streetLampBase = 5.0;
    }
    streetLampLight.intensity = streetLampBase;
  };
  setWeather('monsoon');

  const update = (_dt: number, time: number) => {
    if (!loaded) return;

    // Aged ballast fluorescent flicker with occasional stutter dips
    const burst = Math.sin(time * 1.15) * Math.sin(time * 2.9 + 0.7);
    let flicker = 0.94 + Math.sin(time * 23.0) * 0.04;
    if (burst > 0.76) {
      const stutter = Math.sin(time * 58.0 + Math.cos(time * 19.0));
      flicker = stutter > 0.25 ? 1.05 : stutter > -0.3 ? 0.38 : 0.14;
    }
    tubeLight.intensity = 11.0 * flickerIntensity * flicker;
    tubeMat.emissiveIntensity = 0.5 + 1.8 * flicker * flickerIntensity;

    // Gentle warm street lamp hum
    streetLampLight.intensity = streetLampBase * (0.96 + Math.sin(time * 4.2) * 0.04);

    // Rain drips streaming down strictly from outer canopy eaves
    if (dripLines.visible) {
      for (let i = 0; i < dripCount; i++) {
        const x = dripOrigins[i * 3];
        const z = dripOrigins[i * 3 + 1];
        const phase = dripOrigins[i * 3 + 2];
        const cycle = (time * dripSpeeds[i] * 0.34 + phase) % 1;
        const yTop = eaveY - cycle * (eaveY - 0.06);
        const streakLen = 0.18 + cycle * 0.26;
        dripAttr.setXYZ(i * 2, x, yTop, z);
        dripAttr.setXYZ(i * 2 + 1, x, Math.max(0.05, yTop - streakLen), z);
      }
      dripAttr.needsUpdate = true;
    }
  };

  const dispose = () => {
    if (!loaded) return;
    loaded = false;
    if (group.parent) {
      group.parent.remove(group);
    }
    gravelInst.dispose();
    grassInst.dispose();
    for (const g of glbGeos) g.dispose();
    for (const m of glbMats) m.dispose();
    for (const t of glbTexs) t.dispose();
    for (let i = 0; i < disposableGeos.length; i++) disposableGeos[i].dispose();
    for (let i = 0; i < disposableMats.length; i++) disposableMats[i].dispose();
    for (let i = 0; i < disposableTexs.length; i++) disposableTexs[i].dispose();
  };

  const unload = () => {
    dispose();
  };

  if (onProgress) onProgress(100);

  return {
    group,
    setWeather,
    update,
    unload,
    isLoaded: () => loaded,
    dispose,
  };
}
