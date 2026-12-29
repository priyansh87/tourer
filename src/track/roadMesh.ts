import * as THREE from 'three';
import type { TrackSpline } from './spline';
import type { WeatherPreset } from '../types';

export interface RoadAssets {
  group: THREE.Group;
  asphaltMaterial: THREE.MeshPhysicalMaterial;
  wetStripMaterial: THREE.MeshPhysicalMaterial;
  setWeather(weather: WeatherPreset): void;
}

function createAsphaltTextures(): {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 512;

  // Diffuse canvas
  const diffCanvas = document.createElement('canvas');
  diffCanvas.width = size;
  diffCanvas.height = size;
  const dctx = diffCanvas.getContext('2d')!;

  // Base dark Himalayan tarmac
  dctx.fillStyle = '#25282c';
  dctx.fillRect(0, 0, size, size);

  // Aggregate stone speckle
  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 18000; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const v = Math.floor(28 + rand() * 34);
    const s = rand() < 0.8 ? 1.5 : 2.8;
    dctx.fillStyle = `rgb(${v},${v + 1},${v + 3})`;
    dctx.fillRect(x, y, s, s);
  }

  // Subtle darker wheel-rut tracks
  const rutGradL = dctx.createLinearGradient(size * 0.24, 0, size * 0.42, 0);
  rutGradL.addColorStop(0, 'rgba(0,0,0,0)');
  rutGradL.addColorStop(0.5, 'rgba(8,10,12,0.34)');
  rutGradL.addColorStop(1, 'rgba(0,0,0,0)');
  dctx.fillStyle = rutGradL;
  dctx.fillRect(size * 0.22, 0, size * 0.22, size);

  const rutGradR = dctx.createLinearGradient(size * 0.58, 0, size * 0.76, 0);
  rutGradR.addColorStop(0, 'rgba(0,0,0,0)');
  rutGradR.addColorStop(0.5, 'rgba(8,10,12,0.34)');
  rutGradR.addColorStop(1, 'rgba(0,0,0,0)');
  dctx.fillStyle = rutGradR;
  dctx.fillRect(size * 0.56, 0, size * 0.22, size);

  // Subtle tar patches
  for (let i = 0; i < 10; i++) {
    dctx.fillStyle = 'rgba(15, 17, 20, 0.35)';
    const pw = 18 + rand() * 44;
    const ph = 20 + rand() * 65;
    dctx.fillRect(rand() * size, rand() * size, pw, ph);
  }

  // Weathered white edge lines
  dctx.fillStyle = 'rgba(222, 224, 218, 0.78)';
  dctx.fillRect(size * 0.085, 0, size * 0.018, size);
  dctx.fillRect(size * 0.897, 0, size * 0.018, size);

  // Iconic Indian mountain road weathered yellow dashed centerline
  dctx.fillStyle = 'rgba(232, 184, 58, 0.85)';
  dctx.fillRect(size * 0.491, size * 0.08, size * 0.018, size * 0.36);
  dctx.fillRect(size * 0.491, size * 0.58, size * 0.018, size * 0.36);

  // Subtle grime wear across paint lines
  for (let i = 0; i < 600; i++) {
    const x = rand() * size;
    const y = rand() * size;
    dctx.fillStyle = 'rgba(38,40,44,0.45)';
    dctx.fillRect(x, y, 2.5, 4);
  }

  // Gravel shoulder fade along extreme left/right U margins (0..0.075 and 0.925..1)
  const leftEdge = dctx.createLinearGradient(0, 0, size * 0.08, 0);
  leftEdge.addColorStop(0, 'rgba(84,74,62,0.92)');
  leftEdge.addColorStop(1, 'rgba(84,74,62,0)');
  dctx.fillStyle = leftEdge;
  dctx.fillRect(0, 0, size * 0.08, size);

  const rightEdge = dctx.createLinearGradient(size * 0.92, 0, size, 0);
  rightEdge.addColorStop(0, 'rgba(84,74,62,0)');
  rightEdge.addColorStop(1, 'rgba(84,74,62,0.92)');
  dctx.fillStyle = rightEdge;
  dctx.fillRect(size * 0.92, 0, size * 0.08, size);

  // Roughness map (darker = shinier puddles/ruts, lighter = matte aggregate)
  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rctx = roughCanvas.getContext('2d')!;
  rctx.fillStyle = '#c8c8c8';
  rctx.fillRect(0, 0, size, size);

  // Glossy wheel-track streaks
  const rrL = rctx.createLinearGradient(size * 0.24, 0, size * 0.42, 0);
  rrL.addColorStop(0, 'rgba(65,65,65,0)');
  rrL.addColorStop(0.5, 'rgba(55,55,55,0.75)');
  rrL.addColorStop(1, 'rgba(65,65,65,0)');
  rctx.fillStyle = rrL;
  rctx.fillRect(size * 0.22, 0, size * 0.22, size);

  const rrR = rctx.createLinearGradient(size * 0.58, 0, size * 0.76, 0);
  rrR.addColorStop(0, 'rgba(65,65,65,0)');
  rrR.addColorStop(0.5, 'rgba(55,55,55,0.75)');
  rrR.addColorStop(1, 'rgba(65,65,65,0)');
  rctx.fillStyle = rrR;
  rctx.fillRect(size * 0.56, 0, size * 0.22, size);

  for (let i = 0; i < 6500; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const v = Math.floor(140 + rand() * 90);
    rctx.fillStyle = `rgb(${v},${v},${v})`;
    rctx.fillRect(x, y, 2, 2);
  }
  // Matte shoulders
  rctx.fillStyle = '#f2f2f2';
  rctx.fillRect(0, 0, size * 0.08, size);
  rctx.fillRect(size * 0.92, 0, size * 0.08, size);

  // Bump map
  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bctx = bumpCanvas.getContext('2d')!;
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 16000; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const v = Math.floor(90 + rand() * 80);
    bctx.fillStyle = `rgb(${v},${v},${v})`;
    bctx.fillRect(x, y, 2, 2);
  }

  const configure = (canvas: HTMLCanvasElement, isColor: boolean) => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 8;
    if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  };

  return {
    map: configure(diffCanvas, true),
    roughnessMap: configure(roughCanvas, false),
    bumpMap: configure(bumpCanvas, false),
  };
}

export function buildRoadMesh(track: TrackSpline): RoadAssets {
  const group = new THREE.Group();
  const { map, roughnessMap, bumpMap } = createAsphaltTextures();

  const samples = track.samples;
  const n = samples.length;

  // 4 vertices across each sample: outer-left shoulder, inner-left edge, inner-right edge, outer-right shoulder
  const cols = 4;
  const positions = new Float32Array(n * cols * 3);
  const normals = new Float32Array(n * cols * 3);
  const uvs = new Float32Array(n * cols * 2);
  const colors = new Float32Array(n * cols * 3);
  const indices: number[] = [];

  const tmpPos = new THREE.Vector3();

  for (let i = 0; i < n; i++) {
    const s = samples[i];
    const halfRoad = s.roadWidth * 0.5;
    const halfFull = halfRoad + s.shoulderWidth;
    const vCoord = s.s / 14.0;

    // Cross-section offsets: [+halfFull (left), +halfRoad, -halfRoad, -halfFull (right)]
    const lats = [halfFull, halfRoad, -halfRoad, -halfFull];
    const uCoords = [0.0, 0.08, 0.92, 1.0];
    const yDrops = [-0.14, 0.02, 0.02, -0.14];

    for (let c = 0; c < cols; c++) {
      const idx = i * cols + c;
      tmpPos
        .copy(s.pos)
        .addScaledVector(s.left, lats[c])
        .addScaledVector(s.up, yDrops[c]);

      positions[idx * 3] = tmpPos.x;
      positions[idx * 3 + 1] = tmpPos.y;
      positions[idx * 3 + 2] = tmpPos.z;

      normals[idx * 3] = s.up.x;
      normals[idx * 3 + 1] = s.up.y;
      normals[idx * 3 + 2] = s.up.z;

      uvs[idx * 2] = uCoords[c];
      uvs[idx * 2 + 1] = vCoord;

      // Vertex colors: darken wet tarmac, tint alpine shoulders with snow!
      const isShoulder = c === 0 || c === 3;
      let r = 1.0;
      let g = 1.0;
      let b = 1.0;

      if (s.isWetZone && !isShoulder) {
        r *= 0.62;
        g *= 0.65;
        b *= 0.72;
      }
      if (isShoulder && s.snowFactor > 0.05) {
        const sf = s.snowFactor * 0.85;
        r = r * (1 - sf) + 0.95 * sf;
        g = g * (1 - sf) + 0.98 * sf;
        b = b * (1 - sf) + 1.05 * sf;
      } else if (!isShoulder && s.snowFactor > 0.45) {
        const frost = (s.snowFactor - 0.45) * 0.35;
        r = r * (1 - frost) + 0.85 * frost;
        g = g * (1 - frost) + 0.90 * frost;
        b = b * (1 - frost) + 0.98 * frost;
      }

      colors[idx * 3] = r;
      colors[idx * 3 + 1] = g;
      colors[idx * 3 + 2] = b;
    }

    if (i < n - 1) {
      for (let c = 0; c < cols - 1; c++) {
        const a = i * cols + c;
        const b = a + 1;
        const d = (i + 1) * cols + c;
        const e = d + 1;
        // Winding facing upward (+up): since c goes left->right and i goes forward
        indices.push(a, d, b);
        indices.push(b, d, e);
      }
    }
  }

  const roadGeo = new THREE.BufferGeometry();
  roadGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  roadGeo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  roadGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  roadGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  roadGeo.setIndex(indices);
  roadGeo.computeVertexNormals();

  const asphaltMaterial = new THREE.MeshPhysicalMaterial({
    map,
    roughnessMap,
    bumpMap,
    bumpScale: 0.04,
    vertexColors: true,
    roughness: 0.38,
    metalness: 0.08,
    clearcoat: 0.72,
    clearcoatRoughness: 0.16,
    envMapIntensity: 1.45,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  const roadMesh = new THREE.Mesh(roadGeo, asphaltMaterial);
  roadMesh.receiveShadow = true;
  roadMesh.name = 'manali-road';
  group.add(roadMesh);

  // Build gleaming wet-runoff film overlay on the waterfall zone for mirror-like specular sheen
  const wetPositions: number[] = [];
  const wetNormals: number[] = [];
  const wetIndices: number[] = [];
  let wv = 0;
  for (let i = 0; i < n - 1; i++) {
    const s0 = samples[i];
    const s1 = samples[i + 1];
    if (!s0.isWetZone && !s1.isWetZone) continue;

    const w0 = s0.roadWidth * 0.48;
    const w1 = s1.roadWidth * 0.48;
    const p0L = s0.pos.clone().addScaledVector(s0.left, w0).addScaledVector(s0.up, 0.045);
    const p0R = s0.pos.clone().addScaledVector(s0.left, -w0).addScaledVector(s0.up, 0.045);
    const p1L = s1.pos.clone().addScaledVector(s1.left, w1).addScaledVector(s1.up, 0.045);
    const p1R = s1.pos.clone().addScaledVector(s1.left, -w1).addScaledVector(s1.up, 0.045);

    wetPositions.push(p0L.x, p0L.y, p0L.z, p0R.x, p0R.y, p0R.z, p1L.x, p1L.y, p1L.z, p1R.x, p1R.y, p1R.z);
    for (let k = 0; k < 2; k++) wetNormals.push(s0.up.x, s0.up.y, s0.up.z);
    for (let k = 0; k < 2; k++) wetNormals.push(s1.up.x, s1.up.y, s1.up.z);

    wetIndices.push(wv, wv + 2, wv + 1, wv + 1, wv + 2, wv + 3);
    wv += 4;
  }

  const wetGeo = new THREE.BufferGeometry();
  wetGeo.setAttribute('position', new THREE.Float32BufferAttribute(wetPositions, 3));
  wetGeo.setAttribute('normal', new THREE.Float32BufferAttribute(wetNormals, 3));
  wetGeo.setIndex(wetIndices);

  const wetStripMaterial = new THREE.MeshPhysicalMaterial({
    color: 0x0d151d,
    roughness: 0.05,
    metalness: 0.25,
    clearcoat: 1.0,
    clearcoatRoughness: 0.03,
    transparent: true,
    opacity: 0.34,
    depthWrite: false,
    envMapIntensity: 2.3,
  });

  const wetStrip = new THREE.Mesh(wetGeo, wetStripMaterial);
  group.add(wetStrip);

  // Subtle low weathered concrete parapet curb along outer valley curves (left side in Sector 1/3, outside of bends)
  const curbGeo = new THREE.BoxGeometry(0.42, 0.58, 3.0);
  const curbMat = new THREE.MeshStandardMaterial({
    color: 0x8f9294,
    roughness: 0.9,
    metalness: 0.04,
  });

  const curbMatrices: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();
  const curbPos = new THREE.Vector3();

  for (let i = 10; i < n - 12; i += 2) {
    const s = samples[i];
    if (s.s < 8 || s.s > track.totalLength - 8) continue;

    // Place parapet guard wall along tighter outer curves
    const absC = Math.abs(s.curvature);
    if (absC < 0.0085) continue;

    // Outside of a left turn (+curv) is the RIGHT side (-1); outside of a right turn (-curv) is LEFT side (+1)
    const outsideSide = s.curvature > 0 ? -1 : 1;
    const offset = s.roadWidth * 0.5 + s.shoulderWidth * 0.72;
    curbPos
      .copy(s.pos)
      .addScaledVector(s.left, outsideSide * offset)
      .addScaledVector(s.up, 0.22);

    dummy.position.copy(curbPos);
    dummy.lookAt(
      curbPos.x + s.tangent.x * 10,
      curbPos.y + s.tangent.y * 10,
      curbPos.z + s.tangent.z * 10
    );
    dummy.updateMatrix();
    curbMatrices.push(dummy.matrix.clone());
  }

  if (curbMatrices.length > 0) {
    const curbInst = new THREE.InstancedMesh(curbGeo, curbMat, curbMatrices.length);
    curbInst.receiveShadow = true;
    curbInst.castShadow = false;
    curbMatrices.forEach((m, idx) => curbInst.setMatrixAt(idx, m));
    curbInst.instanceMatrix.needsUpdate = true;
    group.add(curbInst);
  }

  const setWeather = (weather: WeatherPreset) => {
    if (weather === 'monsoon') {
      asphaltMaterial.roughness = 0.24;
      asphaltMaterial.clearcoat = 0.95;
      asphaltMaterial.clearcoatRoughness = 0.07;
      asphaltMaterial.envMapIntensity = 2.0;
      asphaltMaterial.color.setHex(0x8c96a4);
      wetStripMaterial.opacity = 0.42;
    } else if (weather === 'snow') {
      asphaltMaterial.roughness = 0.48;
      asphaltMaterial.clearcoat = 0.48;
      asphaltMaterial.clearcoatRoughness = 0.24;
      asphaltMaterial.envMapIntensity = 1.3;
      asphaltMaterial.color.setHex(0xbcc6d4);
      wetStripMaterial.opacity = 0.24;
    } else if (weather === 'golden') {
      asphaltMaterial.roughness = 0.62;
      asphaltMaterial.clearcoat = 0.32;
      asphaltMaterial.clearcoatRoughness = 0.28;
      asphaltMaterial.envMapIntensity = 1.25;
      asphaltMaterial.color.setHex(0xfff0dc);
      wetStripMaterial.opacity = 0.28;
    } else {
      // morning
      asphaltMaterial.roughness = 0.68;
      asphaltMaterial.clearcoat = 0.22;
      asphaltMaterial.clearcoatRoughness = 0.35;
      asphaltMaterial.envMapIntensity = 1.1;
      asphaltMaterial.color.setHex(0xffffff);
      wetStripMaterial.opacity = 0.22;
    }
    asphaltMaterial.needsUpdate = true;
  };

  setWeather('monsoon');

  return { group, asphaltMaterial, wetStripMaterial, setWeather };
}
