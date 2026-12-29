import * as THREE from 'three';
import type { TrackSpline } from './spline';
import { TRACK_ZONES } from './trackData';
import { GAS_STATION_FORECOURT_PAD } from '../world/gasStationConfig';

// Fast deterministic hash noise for sculpted Himalayan slopes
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
  update: (time: number) => void;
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

  // Bright-neutral base so multiplying with biome vertex colors preserves lush readability
  ctx.fillStyle = '#b4b8a6';
  ctx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  // Soft mud/soil & mossy grass clumps wrapped seamlessly
  const patches = ['#9a8f7b', '#857c6a', '#a8b994', '#c2cfa6'];
  for (let i = 0; i < 240; i++) {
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
        ctx.globalAlpha = 0.24 + rand() * 0.20;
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

  // Fine short grass-blade strokes in varied orientations
  const bladeCols = ['#92a47e', '#c8d4ae', '#7c8b68'];
  for (let i = 0; i < 4200; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const ang = rand() * Math.PI * 2;
    const len = 3.0 + rand() * 6.5;
    const dx = Math.cos(ang) * len;
    const dy = Math.sin(ang) * len;
    ctx.strokeStyle = bladeCols[Math.floor(rand() * bladeCols.length)];
    ctx.lineWidth = 1.0 + rand() * 1.1;
    ctx.globalAlpha = 0.55;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + dx, y + dy);
    ctx.stroke();

    bCtx.strokeStyle = rand() < 0.5 ? '#9c9c9c' : '#b8b8b8';
    bCtx.lineWidth = 1.2;
    bCtx.globalAlpha = 0.35;
    bCtx.beginPath();
    bCtx.moveTo(x, y);
    bCtx.lineTo(x + dx, y + dy);
    bCtx.stroke();
  }
  ctx.globalAlpha = 1.0;
  bCtx.globalAlpha = 1.0;

  // Tiny dark soil & pebble flecks for close-range ground crispness
  for (let i = 0; i < 3200; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const s = 1.0 + rand() * 2.2;
    ctx.fillStyle = rand() < 0.65 ? '#6c6558' : '#8d8372';
    ctx.fillRect(x, y, s, s);
    bCtx.fillStyle = rand() < 0.5 ? '#4e4e4e' : '#c4c4c4';
    bCtx.fillRect(x, y, s, s);
  }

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

export function buildTerrain(track: TrackSpline, maxAnisotropy = 1): TerrainAssets {
  const group = new THREE.Group();

  const marginX = 200;
  const marginZ = 200;
  const minX = Math.floor(track.boundsMin.x - marginX);
  const maxX = Math.ceil(track.boundsMax.x + marginX);
  const minZ = Math.floor(track.boundsMin.z - marginZ);
  const maxZ = Math.ceil(track.boundsMax.z + marginZ);

  // 6.0 m grid keeps vertex count fast across the 6.0 km expressway
  const cellSize = 6.0;
  const cols = Math.floor((maxX - minX) / cellSize) + 1;
  const rows = Math.floor((maxZ - minZ) / cellSize) + 1;

  const heightGrid = new Float32Array(cols * rows);
  const roadDistGrid = new Float32Array(cols * rows);
  const positions = new Float32Array(cols * rows * 3);
  const uvs = new Float32Array(cols * rows * 2);
  const colors = new Float32Array(cols * rows * 3);
  const indices: number[] = [];

  const getMacroMountain = (x: number, z: number): number => {
    const baseClimb = smoothstep(-50, 6050, z) * 142;
    const gorgeMask = smoothstep(80, -180, x) * (1 - smoothstep(2400, 4200, z));
    const gorgeDrop = gorgeMask * 68;
    const eastWall = smoothstep(90, 390, x) * 135;
    const ridge = (fbm(x * 0.0042 + 12.3, z * 0.0042 - 7.1, 4) - 0.35) * 92;
    const fine = (fbm(x * 0.022, z * 0.022, 3) - 0.5) * 12;
    return baseClimb + eastWall - gorgeDrop + ridge + fine;
  };

  for (let rz = 0; rz < rows; rz++) {
    const z = minZ + rz * cellSize;
    for (let cx = 0; cx < cols; cx++) {
      const x = minX + cx * cellSize;
      const idx = rz * cols + cx;

      const q = track.queryTerrainSample(x, z);
      const macroY = getMacroMountain(x, z);

      let y: number;
      if (q.dist < 110) {
        const halfRoad = q.sample.roadWidth * 0.5;
        const innerCut = halfRoad + q.sample.shoulderWidth + 2.6;
        const blendOut = innerCut + 26.0;
        // Strictly beneath the lowest banked edge of both asphalt and gravel shoulder
        const cutY = q.roadY - q.bankDrop - 0.32;

        if (q.dist <= innerCut) {
          y = cutY;
        } else {
          const t = smoothstep(innerCut, blendOut, q.dist);
          // Scale entire shelf offset (including cliff noise) by t so transition starts seamlessly at cutY
          const noiseCliff = (fbm(x * 0.018 + 4, z * 0.018 - 2, 3) - 0.42) * 18;
          const shelfOffset =
            q.lateralOffset > 0
              ? Math.max(-18, (-14 + noiseCliff * 0.4) * t)
              : Math.min(28, (20 + Math.abs(noiseCliff)) * t);
          const naturalY = cutY + shelfOffset;
          const farBlend = smoothstep(innerCut, 76, q.dist);
          y = cutY * (1 - t) + (naturalY * (1 - farBlend) + macroY * farBlend) * t;
        }
      } else {
        y = macroY;
      }

      // Flatten smoothly under the gas station forecourt pad & blend into surrounding hills
      const dxPad = Math.max(
        GAS_STATION_FORECOURT_PAD.minX - x,
        0,
        x - GAS_STATION_FORECOURT_PAD.maxX
      );
      const dzPad = Math.max(
        GAS_STATION_FORECOURT_PAD.minZ - z,
        0,
        z - GAS_STATION_FORECOURT_PAD.maxZ
      );
      const dStation = Math.hypot(dxPad, dzPad);
      if (dStation < 18.0) {
        const padBlend = smoothstep(0.0, 18.0, dStation);
        const padUnderY = -0.14;
        y = padUnderY * (1 - padBlend) + y * padBlend;
      }

      heightGrid[idx] = y;
      roadDistGrid[idx] = q.dist;
      positions[idx * 3] = x;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = z;
      uvs[idx * 2] = x / 8.0;
      uvs[idx * 2 + 1] = z / 8.0;
    }
  }

  for (let rz = 0; rz < rows - 1; rz++) {
    for (let cx = 0; cx < cols - 1; cx++) {
      const a = rz * cols + cx;
      const b = a + 1;
      const c = (rz + 1) * cols + cx;
      const d = c + 1;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  // Biome vertex coloring: granite cliff, damp mud/moss floor, alpine grass, high scree, Pir Panjal snow
  const normals = geo.getAttribute('normal') as THREE.BufferAttribute;
  const colRock = new THREE.Color(0x52575c);
  const colMoss = new THREE.Color(0x475a36);
  const colForest = new THREE.Color(0x36492d);
  const colMud = new THREE.Color(0x4a4234);
  const colMeadow = new THREE.Color(0x4e643a);
  const colScree = new THREE.Color(0x646468);
  const colSnow = new THREE.Color(0xdce6f0);
  const tmpColor = new THREE.Color();

  for (let i = 0; i < cols * rows; i++) {
    const x = positions[i * 3];
    const y = positions[i * 3 + 1];
    const z = positions[i * 3 + 2];
    const ny = normals.getY(i);
    const nVal = fbm(x * 0.035 + 1.1, z * 0.035 + 3.7, 2);
    const mudNoise = fbm(x * 0.065 - 2.4, z * 0.065 + 4.9, 2);

    const slopeRock = smoothstep(0.84, 0.56, ny);
    const snowMask =
      smoothstep(TRACK_ZONES.snowStartY - 8 + (nVal - 0.5) * 18, TRACK_ZONES.snowFullY + 12, y) *
      smoothstep(0.44, 0.72, ny);

    const elevT = smoothstep(10, 110, y);
    tmpColor.copy(colForest).lerp(colMoss, nVal * 0.65);
    tmpColor.lerp(colMeadow, elevT * 0.45);
    // Subtle mud patches woven naturally into roadside cut & low-elevation slopes
    const nearRoadMask = 1.0 - smoothstep(8.0, 32.0, roadDistGrid[i]);
    const mudBlend =
      Math.max(nearRoadMask * 0.45, smoothstep(0.42, 0.72, mudNoise) * 0.34) *
      (1.0 - elevT * 0.65);
    tmpColor.lerp(colMud, mudBlend);
    if (y > 95) {
      tmpColor.lerp(colScree, smoothstep(95, 130, y) * 0.55);
    }

    tmpColor.lerp(colRock, slopeRock * 0.88);
    tmpColor.lerp(colSnow, snowMask * 0.96);

    if (y < -15) {
      tmpColor.multiplyScalar(0.75);
    }

    colors[i * 3] = tmpColor.r;
    colors[i * 3 + 1] = tmpColor.g;
    colors[i * 3 + 2] = tmpColor.b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const groundTex = createTerrainGroundTextures(maxAnisotropy);
  const terrainMat = new THREE.MeshStandardMaterial({
    map: groundTex.map,
    bumpMap: groundTex.bumpMap,
    bumpScale: 0.28,
    vertexColors: true,
    roughness: 0.94,
    metalness: 0.0,
    flatShading: false,
  });
  terrainMat.customProgramCacheKey = () => 'manali-terrain-ground-v1';
  terrainMat.onBeforeCompile = (shader) => {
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
        `#ifdef USE_MAP
          float trTile = smoothstep(0.30, 0.70, trFbm(vTerrWorldPos.xz * 0.08));
          vec2 trUvB = vMapUv * 0.43 + vec2(3.71, 5.29);
          vec4 sampledDiffuseColor = mix(texture2D(map, vMapUv), texture2D(map, trUvB), trTile);
          diffuseColor *= sampledDiffuseColor;
        #endif`
      );
  };

  const terrainMesh = new THREE.Mesh(geo, terrainMat);
  terrainMesh.receiveShadow = true;
  terrainMesh.name = 'manali-terrain';
  group.add(terrainMesh);

  // Shimmering Beas River meandering along the western corridor of the 6.0 km expressway
  const riverLen = Math.max(2000, maxZ - minZ);
  const riverGeo = new THREE.PlaneGeometry(110, riverLen, 8, 80);
  riverGeo.rotateX(-Math.PI / 2);
  const rPos = riverGeo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < rPos.count; i++) {
    const rz = rPos.getZ(i);
    const wave = Math.sin(rz * 0.004) * 38;
    rPos.setX(i, rPos.getX(i) - 165 + wave);
  }
  riverGeo.computeVertexNormals();

  const riverMat = new THREE.MeshPhysicalMaterial({
    color: 0x1a4754,
    roughness: 0.14,
    metalness: 0.35,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
    envMapIntensity: 1.8,
  });
  const riverMesh = new THREE.Mesh(riverGeo, riverMat);
  riverMesh.position.set(0, -34, (minZ + maxZ) * 0.5);
  group.add(riverMesh);

  // Monumental Pir Panjal snow-capped flanking mountain walls & distant horizon peaks
  const peakRingGroup = new THREE.Group();
  const centerX = (minX + maxX) * 0.5;
  const peakMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.88,
    metalness: 0.04,
    flatShading: true,
  });
  const peakGeos: THREE.BufferGeometry[] = [];
  const peakSpecs: Array<{ px: number; pz: number; radius: number; height: number; seed: number }> = [];

  // Flanking ranges along both sides of the entire 6.0 km expressway (never blocking the road)
  const flankRows = 16;
  for (let i = 0; i < flankRows; i++) {
    const zBase = minZ - 400 + (i / (flankRows - 1)) * (maxZ - minZ + 1200);
    for (let sideIdx = 0; sideIdx < 2; sideIdx++) {
      const side = sideIdx === 0 ? -1 : 1;
      const seed = i * 2 + sideIdx;
      const lat = 620 + hash2(seed, 7) * 300;
      peakSpecs.push({
        px: centerX + side * lat,
        pz: zBase + (hash2(seed, 13) - 0.5) * 180,
        radius: 320 + hash2(seed, 19) * 210,
        height: 440 + hash2(seed, 31) * 380 + (zBase > 3500 ? 120 : 0),
        seed,
      });
    }
  }

  // Far horizon peaks ahead (beyond 6.0 km Manali finish) & behind start
  for (let i = 0; i < 6; i++) {
    const seed = 100 + i;
    peakSpecs.push({
      px: centerX + (i - 2.5) * 420,
      pz: maxZ + 950 + hash2(seed, 7) * 400,
      radius: 380 + hash2(seed, 19) * 240,
      height: 620 + hash2(seed, 31) * 420,
      seed,
    });
  }
  for (let i = 0; i < 4; i++) {
    const seed = 140 + i;
    peakSpecs.push({
      px: centerX + (i - 1.5) * 460,
      pz: minZ - 900 - hash2(seed, 7) * 260,
      radius: 360 + hash2(seed, 19) * 220,
      height: 520 + hash2(seed, 31) * 320,
      seed,
    });
  }

  for (let i = 0; i < peakSpecs.length; i++) {
    const { px, pz, radius, height, seed } = peakSpecs[i];
    const cone = new THREE.ConeGeometry(radius, height, 7 + Math.floor(hash2(seed, 3) * 4), 4);
    const cp = cone.getAttribute('position') as THREE.BufferAttribute;
    const cColors = new Float32Array(cp.count * 3);

    for (let v = 0; v < cp.count; v++) {
      const vx = cp.getX(v);
      const vy = cp.getY(v);
      const vz = cp.getZ(v);
      const normH = (vy + height * 0.5) / height;
      const jitter = (fbm(vx * 0.015 + seed * 5.2, vz * 0.015 + seed * 2.3, 2) - 0.5) * (1 - normH) * 140;
      cp.setX(v, vx + jitter);
      cp.setZ(v, vz + jitter * 0.8);

      const snowT = smoothstep(0.42, 0.58, normH + (fbm(vx * 0.02, vy * 0.02, 2) - 0.5) * 0.18);
      const col = new THREE.Color(0x3a424c).lerp(new THREE.Color(0xe6eff8), snowT);
      cColors[v * 3] = col.r;
      cColors[v * 3 + 1] = col.g;
      cColors[v * 3 + 2] = col.b;
    }
    cone.setAttribute('color', new THREE.BufferAttribute(cColors, 3));
    cone.computeVertexNormals();
    peakGeos.push(cone);

    const m = new THREE.Mesh(cone, peakMat);
    m.position.set(px, height * 0.34 - 40, pz);
    peakRingGroup.add(m);
  }
  group.add(peakRingGroup);

  const sampleHeight = (x: number, z: number): number => {
    const gx = (x - minX) / cellSize;
    const gz = (z - minZ) / cellSize;
    const ix = Math.max(0, Math.min(cols - 2, Math.floor(gx)));
    const iz = Math.max(0, Math.min(rows - 2, Math.floor(gz)));
    const fx = Math.max(0, Math.min(1, gx - ix));
    const fz = Math.max(0, Math.min(1, gz - iz));

    const h00 = heightGrid[iz * cols + ix];
    const h10 = heightGrid[iz * cols + (ix + 1)];
    const h01 = heightGrid[(iz + 1) * cols + ix];
    const h11 = heightGrid[(iz + 1) * cols + (ix + 1)];
    const hx0 = h00 + (h10 - h00) * fx;
    const hx1 = h01 + (h11 - h01) * fx;
    return hx0 + (hx1 - hx0) * fz;
  };

  const update = (time: number) => {
    riverMat.roughness = 0.12 + Math.sin(time * 1.4) * 0.025;
  };

  const dispose = () => {
    geo.dispose();
    terrainMat.dispose();
    groundTex.map.dispose();
    groundTex.bumpMap.dispose();
    riverGeo.dispose();
    riverMat.dispose();
    peakMat.dispose();
    for (const pg of peakGeos) pg.dispose();
  };

  return { group, sampleHeight, update, dispose };
}
