import * as THREE from 'three';
import type { TrackSpline } from './spline';
import { CHUNK_LENGTH_M } from './roadMesh';
import { findComplexAtS } from './trackData';
import { GAS_STATION_FORECOURT_PAD } from '../world/gasStationConfig';

const CHUNK_BEHIND = 2;
const CHUNK_AHEAD = 5;

function hash2(ix: number, iz: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iz, 668265263);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function valueNoise(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

export function fbm(x: number, z: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise(x * freq, z * freq) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.07;
  }
  return sum / norm;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export interface TerrainAssets {
  group: THREE.Group;
  sampleHeight: (x: number, z: number) => number;
  update: (time: number, currentS?: number, forceSync?: boolean) => void;
  dispose: () => void;
}

const TERRAIN_NOISE_GLSL = /* glsl */ `
  varying vec3 vTerrWorldPos;

  float trHash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float trNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(trHash(i + vec2(0.0, 0.0)), trHash(i + vec2(1.0, 0.0)), u.x),
      mix(trHash(i + vec2(0.0, 1.0)), trHash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float trFbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 3; i++) {
      v += a * trNoise(p);
      p *= 2.05;
      a *= 0.5;
    }
    return v;
  }
`;

function createTerrainGroundTextures(maxAnisotropy: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 512;
  let seed = 4321;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const ctx = albedoCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;

  ctx.fillStyle = '#b4b8a6';
  ctx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  const patches = ['#9a8f7b', '#857c6a', '#a8b994', '#c2cfa6'];
  for (let i = 0; i < 220; i++) {
    const cx = rand() * size;
    const cy = rand() * size;
    const r = 16 + rand() * 44;
    const col = patches[Math.floor(rand() * patches.length)];
    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        const px = cx + ox;
        const py = cy + oy;
        if (px + r < 0 || px - r > size || py + r < 0 || py - r > size) continue;
        ctx.save();
        ctx.globalAlpha = 0.24 + rand() * 0.2;
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.arc(px, py, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        bCtx.save();
        bCtx.globalAlpha = 0.14;
        bCtx.fillStyle = rand() < 0.5 ? '#606060' : '#a4a4a4';
        bCtx.beginPath();
        bCtx.arc(px, py, r * 0.85, 0, Math.PI * 2);
        bCtx.fill();
        bCtx.restore();
      }
    }
  }

  const bladeCols = ['#92a47e', '#c8d4ae', '#7c8b68'];
  for (let i = 0; i < 3600; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const ang = rand() * Math.PI * 2;
    const len = 3.0 + rand() * 6.0;
    ctx.strokeStyle = bladeCols[Math.floor(rand() * bladeCols.length)];
    ctx.lineWidth = 1.1;
    ctx.globalAlpha = 0.5;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    ctx.stroke();
  }
  ctx.globalAlpha = 1.0;

  const map = new THREE.CanvasTexture(albedoCanvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = maxAnisotropy;
  map.colorSpace = THREE.SRGBColorSpace;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.anisotropy = maxAnisotropy;
  bumpMap.colorSpace = THREE.NoColorSpace;

  return { map, bumpMap };
}

// Symmetric lateral offsets (left + to right -) for crisp roadside cuts and broad mountain flanks
const LATERAL_OFFSETS: readonly number[] = [
  115, 86, 62, 42, 28, 19, 13, 9.2, 6.6, 4.6, 0, -4.6, -6.6, -9.2, -13, -19, -28, -42, -62, -86, -115,
];

interface TerrainChunk {
  index: number;
  mesh: THREE.Mesh;
  geo: THREE.BufferGeometry;
}

/**
 * 200 m streaming road-corridor mountain terrain for the 12 km Manali stage.
 * Uses chunk-local origins and wrapped noise coordinates to stay sharp with zero
 * floating-point jitter from 0 to 12,000 m.
 */
export function buildTerrain(track: TrackSpline, maxAnisotropy = 1): TerrainAssets {
  const group = new THREE.Group();
  const groundTex = createTerrainGroundTextures(maxAnisotropy);

  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: groundTex.map,
    bumpMap: groundTex.bumpMap,
    bumpScale: 0.06,
    vertexColors: true,
    roughness: 0.94,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });

  mat.customProgramCacheKey = () => 'manali-terrain-12km-v2';
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vTerrWorldPos;`)
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>\nvTerrWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${TERRAIN_NOISE_GLSL}`)
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        vec2 tw = mod(vTerrWorldPos.xz, 256.0);
        float tnMacro = trFbm(tw * 0.055);
        float tnMicro = trFbm(tw * 0.36);
        diffuseColor.rgb *= mix(0.84, 1.18, tnMacro * 0.65 + tnMicro * 0.35);`
      );
  };

  const samples = track.samples;
  const minChunk = Math.floor(samples[0].s / CHUNK_LENGTH_M);
  const maxChunk = Math.floor(samples[samples.length - 1].s / CHUNK_LENGTH_M);

  const chunkSampleBounds = new Map<number, [number, number]>();
  for (let c = minChunk; c <= maxChunk; c++) {
    const s0 = c * CHUNK_LENGTH_M;
    const s1 = s0 + CHUNK_LENGTH_M;
    let iStart = -1;
    let iEnd = -1;
    for (let i = 0; i < samples.length; i++) {
      const s = samples[i].s;
      if (s >= s0 - 4.0 && iStart < 0) iStart = i;
      if (s <= s1 + 4.0) iEnd = i;
    }
    if (iStart >= 0 && iEnd > iStart) {
      chunkSampleBounds.set(c, [iStart, iEnd]);
    }
  }

  const tmpPos = new THREE.Vector3();
  const tunnelIn = track.tunnelRange.startS;
  const tunnelOut = track.tunnelRange.endS;

  const computeOffsetY = (
    s: (typeof samples)[number],
    lat: number,
    wx: number,
    wz: number
  ): number => {
    const absLat = Math.abs(lat);
    const halfRoad = s.roadWidth * 0.5;
    const roadEdge = halfRoad + s.shoulderWidth;

    // Flatten gas station forecourt apron cleanly on -X side near start
    if (s.s >= -28 && s.s <= 26 && lat < -3.0 && lat > -34.0) {
      const padBlend =
        smoothstep(-28, -22, s.s) *
        (1 - smoothstep(14, 26, s.s)) *
        (1 - smoothstep(26, 34, absLat));
      if (padBlend > 0.01) {
        const base = s.pos.y;
        const target = GAS_STATION_FORECOURT_PAD.y - 0.14;
        return base + (target - base) * padBlend;
      }
    }

    // Flatten level paved terrace for drive-in apartment complexes
    const cpx = findComplexAtS(s.s, 14);
    if (cpx) {
      const out = lat * cpx.side;
      if (out > halfRoad - 1.0 && out < halfRoad + cpx.depthM + 18) {
        const longBlend =
          smoothstep(cpx.sStart - 14, cpx.sStart, s.s) *
          (1 - smoothstep(cpx.sEnd, cpx.sEnd + 14, s.s));
        const latBlend =
          smoothstep(halfRoad - 1.0, halfRoad + 1.5, out) *
          (1 - smoothstep(halfRoad + cpx.depthM + 3, halfRoad + cpx.depthM + 18, out));
        const padBlend = longBlend * latBlend;
        if (padBlend > 0.01) {
          const naturalDelta =
            Math.max(0, out - (roadEdge + 0.8)) *
            (s.cliffSide === cpx.side ? 0.65 : -0.45) *
            (1 - padBlend);
          return s.pos.y - 0.14 + naturalDelta;
        }
      }
    }

    // Beas River Bridge gorge carved cleanly below deck
    if (s.isBridge) {
      const bridgeMidT =
        Math.min(
          smoothstep(track.bridgeRange.startS, track.bridgeRange.startS + 32, s.s),
          1 - smoothstep(track.bridgeRange.endS - 32, track.bridgeRange.endS, s.s)
        );
      return s.pos.y - 22.5 * bridgeMidT - 0.5 + fbm(wx * 0.025, wz * 0.025, 2) * 3.0 * bridgeMidT;
    }

    // Atal Tunnel mountain overburden (arches over tunnel roof cleanly between portals)
    if (s.isTunnel && tunnelIn > 0 && tunnelOut > tunnelIn) {
      const overT =
        Math.min(
          smoothstep(tunnelIn + 4, tunnelIn + 38, s.s),
          1 - smoothstep(tunnelOut - 38, tunnelOut - 4, s.s)
        );
      const ridge =
        (24 + fbm(wx * 0.014, wz * 0.014, 3) * 36) * overT +
        smoothstep(6, 90, absLat) * (18 + fbm(wx * 0.012, wz * 0.012, 3) * 28);
      if (absLat < 6.0 && overT < 0.06) {
        return s.pos.y - 0.22;
      }
      return s.pos.y + Math.max(overT > 0.1 ? 10.5 : -0.22, ridge * (0.35 + 0.65 * overT));
    }

    // Keep roadbed recessed cleanly under asphalt & shoulder so terrain NEVER pokes through
    if (absLat <= roadEdge + 0.8) {
      return s.pos.y + s.left.y * lat - 0.20;
    }

    const dOut = absLat - (roadEdge + 0.8);
    const nLarge = fbm(wx * 0.0085, wz * 0.0085, 3);
    const nMed = fbm(wx * 0.028 + 11.3, wz * 0.028 - 7.1, 2);
    const rough = (nLarge - 0.35) * 1.1 + (nMed - 0.5) * 0.35;

    const sideSign = lat >= 0 ? 1 : -1;
    const isCliff = s.cliffSide !== 0 && s.cliffSide === sideSign;
    const isValley = s.cliffSide !== 0 && s.cliffSide === -sideSign;

    let delta = 0;
    if (isCliff) {
      delta = Math.pow(dOut, 0.92) * 0.72 + dOut * Math.max(0, rough) * 0.38;
      if (s.retainingWallSide === sideSign && dOut < 4.5) {
        delta = Math.max(delta, 4.2);
      }
    } else if (isValley) {
      delta = -Math.pow(dOut, 0.88) * 0.56 + dOut * rough * 0.22;
    } else {
      // Rolling valley slopes on both sides
      delta = dOut * (0.14 + rough * 0.30);
    }

    const blendIn = smoothstep(0, 5.5, dOut);
    return s.pos.y + s.left.y * lat - 0.20 + delta * blendIn;
  };

  const buildChunk = (chunkIdx: number): TerrainChunk | null => {
    const bounds = chunkSampleBounds.get(chunkIdx);
    if (!bounds) return null;
    const [iStart, iEnd] = bounds;
    const stride = 2; // sample every ~4 m along spline for smooth corridors & low triangle count
    const rowIndices: number[] = [];
    for (let i = iStart; i < iEnd; i += stride) rowIndices.push(i);
    if (rowIndices[rowIndices.length - 1] !== iEnd) rowIndices.push(iEnd);

    const rows = rowIndices.length;
    const cols = LATERAL_OFFSETS.length;
    const origin = samples[rowIndices[Math.floor(rows * 0.5)]].pos;

    const positions = new Float32Array(rows * cols * 3);
    const uvs = new Float32Array(rows * cols * 2);
    const colors = new Float32Array(rows * cols * 3);
    const indices: number[] = [];

    for (let r = 0; r < rows; r++) {
      const s = samples[rowIndices[r]];
      const isHairpin = s.zone === 'hairpins';
      const isVillage = s.zone === 'village';
      const sf = s.snowFactor;

      for (let c = 0; c < cols; c++) {
        const lat = LATERAL_OFFSETS[c];
        const wx = s.pos.x + s.left.x * lat;
        const wz = s.pos.z + s.left.z * lat;
        const wy = computeOffsetY(s, lat, wx, wz);

        const idx = r * cols + c;
        tmpPos.set(wx - origin.x, wy - origin.y, wz - origin.z);
        positions[idx * 3] = tmpPos.x;
        positions[idx * 3 + 1] = tmpPos.y;
        positions[idx * 3 + 2] = tmpPos.z;

        uvs[idx * 2] = (lat + 120) / 14.0;
        uvs[idx * 2 + 1] = (s.s % 280) / 14.0;

        // Zone-driven biome coloring
        let cr = 0.25;
        let cg = 0.36;
        let cb = 0.20;
        if (isVillage) {
          cr = 0.31;
          cg = 0.39;
          cb = 0.23;
        } else if (isHairpin) {
          const rockMask = smoothstep(5, 22, Math.abs(lat)) * (s.cliffSide === (lat >= 0 ? 1 : -1) ? 0.85 : 0.3);
          cr = 0.27 * (1 - rockMask) + 0.42 * rockMask;
          cg = 0.33 * (1 - rockMask) + 0.40 * rockMask;
          cb = 0.21 * (1 - rockMask) + 0.36 * rockMask;
        } else if (s.isTunnel) {
          cr = 0.36;
          cg = 0.35;
          cb = 0.33;
        }

        // Rockier cliffs at high elevation and steep drops
        const rockNoise = smoothstep(0.45, 0.78, fbm(wx * 0.02, wz * 0.02, 2));
        if (Math.abs(wy - s.pos.y) > 10 && sf < 0.3) {
          cr = cr * (1 - rockNoise * 0.5) + 0.43 * (rockNoise * 0.5);
          cg = cg * (1 - rockNoise * 0.5) + 0.41 * (rockNoise * 0.5);
          cb = cb * (1 - rockNoise * 0.5) + 0.38 * (rockNoise * 0.5);
        }

        // Crisp alpine snow blending in Snow Sunrise zone
        if (sf > 0.01) {
          const sMix = Math.min(1, sf * (0.65 + 0.35 * rockNoise));
          cr = cr * (1 - sMix) + 0.86 * sMix;
          cg = cg * (1 - sMix) + 0.90 * sMix;
          cb = cb * (1 - sMix) + 0.96 * sMix;
        }

        colors[idx * 3] = cr;
        colors[idx * 3 + 1] = cg;
        colors[idx * 3 + 2] = cb;
      }

      if (r < rows - 1) {
        for (let c = 0; c < cols - 1; c++) {
          const a = r * cols + c;
          const b = a + 1;
          const d = (r + 1) * cols + c;
          const e = d + 1;
          indices.push(a, b, d, b, e, d);
        }
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();

    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(origin);
    mesh.receiveShadow = true;
    mesh.name = `terrain-chunk-${chunkIdx}`;

    return { index: chunkIdx, mesh, geo };
  };

  const activeChunks = new Map<number, TerrainChunk>();
  let lastCenterChunk = -99999;

  const update = (_time: number, currentS = 0, forceSync = false) => {
    const centerChunk = Math.floor(currentS / CHUNK_LENGTH_M);
    const keepMin = Math.max(minChunk, centerChunk - CHUNK_BEHIND);
    const keepMax = Math.min(maxChunk, centerChunk + CHUNK_AHEAD);

    if (forceSync || centerChunk !== lastCenterChunk) {
      lastCenterChunk = centerChunk;
      for (const [idx, ch] of activeChunks) {
        if (idx < keepMin || idx > keepMax) {
          group.remove(ch.mesh);
          ch.geo.dispose();
          activeChunks.delete(idx);
        }
      }
    }

    let built = 0;
    for (let idx = keepMin; idx <= keepMax; idx++) {
      if (activeChunks.has(idx)) continue;
      const ch = buildChunk(idx);
      if (ch) {
        activeChunks.set(idx, ch);
        group.add(ch.mesh);
        built++;
        if (!forceSync && built >= 1) break;
      }
    }
  };

  const sampleHeight = (x: number, z: number): number => {
    const q = track.queryTerrainSample(x, z);
    return computeOffsetY(q.sample, q.lateralOffset, x, z);
  };

  update(0, 0, true);

  const dispose = () => {
    for (const ch of activeChunks.values()) {
      group.remove(ch.mesh);
      ch.geo.dispose();
    }
    activeChunks.clear();
    groundTex.map.dispose();
    groundTex.bumpMap.dispose();
    mat.dispose();
  };

  return { group, sampleHeight, update, dispose };
}
