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

export function buildTerrain(track: TrackSpline): TerrainAssets {
  const group = new THREE.Group();

  const marginX = 240;
  const marginZ = 220;
  const minX = Math.floor(track.boundsMin.x - marginX);
  const maxX = Math.ceil(track.boundsMax.x + marginX);
  const minZ = Math.floor(track.boundsMin.z - marginZ);
  const maxZ = Math.ceil(track.boundsMax.z + marginZ);

  // Finer 5.0 m grid keeps road cut and shoulder transition crisp with zero overhang
  const cellSize = 5.0;
  const cols = Math.floor((maxX - minX) / cellSize) + 1;
  const rows = Math.floor((maxZ - minZ) / cellSize) + 1;

  const heightGrid = new Float32Array(cols * rows);
  const positions = new Float32Array(cols * rows * 3);
  const colors = new Float32Array(cols * rows * 3);
  const indices: number[] = [];

  const getMacroMountain = (x: number, z: number): number => {
    const baseClimb = smoothstep(-50, 2100, z) * 155;
    const gorgeMask = smoothstep(80, -180, x) * (1 - smoothstep(700, 1250, z));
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
      positions[idx * 3] = x;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = z;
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
  geo.setIndex(indices);
  geo.computeVertexNormals();

  // Biome vertex coloring: granite cliff, mossy pine floor, alpine grass, high scree, Pir Panjal snow
  const normals = geo.getAttribute('normal') as THREE.BufferAttribute;
  const colRock = new THREE.Color(0x52575c);
  const colMoss = new THREE.Color(0x2d4228);
  const colForest = new THREE.Color(0x223820);
  const colMeadow = new THREE.Color(0x465c36);
  const colScree = new THREE.Color(0x646468);
  const colSnow = new THREE.Color(0xdce6f0);
  const tmpColor = new THREE.Color();

  for (let i = 0; i < cols * rows; i++) {
    const x = positions[i * 3];
    const y = positions[i * 3 + 1];
    const z = positions[i * 3 + 2];
    const ny = normals.getY(i);
    const nVal = fbm(x * 0.035 + 1.1, z * 0.035 + 3.7, 2);

    const slopeRock = smoothstep(0.84, 0.56, ny);
    const snowMask =
      smoothstep(TRACK_ZONES.snowStartY - 8 + (nVal - 0.5) * 18, TRACK_ZONES.snowFullY + 12, y) *
      smoothstep(0.44, 0.72, ny);

    const elevT = smoothstep(10, 110, y);
    tmpColor.copy(colForest).lerp(colMoss, nVal * 0.65);
    tmpColor.lerp(colMeadow, elevT * 0.45);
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

  const terrainMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.0,
    flatShading: false,
  });

  const terrainMesh = new THREE.Mesh(geo, terrainMat);
  terrainMesh.receiveShadow = true;
  terrainMesh.name = 'manali-terrain';
  group.add(terrainMesh);

  // Shimmering Beas River meandering through the deep western gorge
  const riverGeo = new THREE.PlaneGeometry(110, 1850, 8, 40);
  riverGeo.rotateX(-Math.PI / 2);
  const rPos = riverGeo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < rPos.count; i++) {
    const rz = rPos.getZ(i);
    const wave = Math.sin(rz * 0.0085) * 32;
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
  riverMesh.position.set(0, -34, 650);
  group.add(riverMesh);

  // Monumental Pir Panjal snow-capped mountain horizon ring encircling Manali
  const peakRingGroup = new THREE.Group();
  const centerX = (minX + maxX) * 0.5;
  const centerZ = (minZ + maxZ) * 0.55;
  const peakCount = 26;
  const peakMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.88,
    metalness: 0.04,
    flatShading: true,
  });
  const peakGeos: THREE.BufferGeometry[] = [];

  for (let i = 0; i < peakCount; i++) {
    const angle = (i / peakCount) * Math.PI * 2;
    const dist = 1280 + (hash2(i, 7) - 0.5) * 340;
    const px = centerX + Math.cos(angle) * dist;
    const pz = centerZ + Math.sin(angle) * dist;
    const radius = 340 + hash2(i, 19) * 260;
    const height = 460 + hash2(i, 31) * 420 + (Math.sin(angle) > 0.1 ? 180 : 0);

    const cone = new THREE.ConeGeometry(radius, height, 7 + Math.floor(hash2(i, 3) * 4), 4);
    const cp = cone.getAttribute('position') as THREE.BufferAttribute;
    const cColors = new Float32Array(cp.count * 3);

    for (let v = 0; v < cp.count; v++) {
      const vx = cp.getX(v);
      const vy = cp.getY(v);
      const vz = cp.getZ(v);
      const normH = (vy + height * 0.5) / height;
      const jitter = (fbm(vx * 0.015 + i * 5.2, vz * 0.015 + i * 2.3, 2) - 0.5) * (1 - normH) * 140;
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
    riverGeo.dispose();
    riverMat.dispose();
    peakMat.dispose();
    for (const pg of peakGeos) pg.dispose();
  };

  return { group, sampleHeight, update, dispose };
}
