import * as THREE from 'three';
import type { TrackSpline } from './spline';
import type { WeatherPreset } from '../types';

export interface RoadAssets {
  group: THREE.Group;
  asphaltMaterial: THREE.MeshStandardMaterial;
  wetStripMaterial: THREE.MeshStandardMaterial;
  setWeather(weather: WeatherPreset): void;
  dispose(): void;
}

const GUARD_RAIL_CURVATURE_THRESHOLD = 0.0085;

function createSeededRand(seedInit: number): () => number {
  let seed = seedInit;
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}

function createAsphaltTextures(maxAnisotropy: number): {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 512;
  const rand = createSeededRand(1337);

  // Diffuse / Albedo canvas (SRGB)
  const diffCanvas = document.createElement('canvas');
  diffCanvas.width = size;
  diffCanvas.height = size;
  const dctx = diffCanvas.getContext('2d')!;

  // Readable medium-dark Himalayan charcoal asphalt (clear contrast vs dark green forest)
  dctx.fillStyle = '#3a4048';
  dctx.fillRect(0, 0, size, size);

  // Mineral aggregate speckle
  for (let i = 0; i < 20000; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const v = Math.floor(46 + rand() * 52);
    const s = rand() < 0.78 ? 1.6 : 2.8;
    dctx.fillStyle = `rgb(${v},${v + 2},${v + 5})`;
    dctx.fillRect(x, y, s, s);
  }

  // Subtle darker polished tire-track lanes
  for (const laneCenter of [0.28, 0.72]) {
    const grad = dctx.createLinearGradient(
      size * (laneCenter - 0.14),
      0,
      size * (laneCenter + 0.14),
      0
    );
    grad.addColorStop(0, 'rgba(18,22,28,0)');
    grad.addColorStop(0.5, 'rgba(18,22,28,0.28)');
    grad.addColorStop(1, 'rgba(18,22,28,0)');
    dctx.fillStyle = grad;
    dctx.fillRect(size * (laneCenter - 0.14), 0, size * 0.28, size);
  }

  // Subtle asphalt repair patches
  for (let i = 0; i < 8; i++) {
    dctx.fillStyle = 'rgba(26, 30, 36, 0.34)';
    const pw = 24 + rand() * 52;
    const ph = 28 + rand() * 72;
    dctx.fillRect(rand() * (size - pw), rand() * (size - ph), pw, ph);
  }

  // Solid white edge lines painted directly into texture (zero z-fighting)
  dctx.fillStyle = '#eceee8';
  dctx.fillRect(size * 0.044, 0, size * 0.022, size);
  dctx.fillRect(size * 0.934, 0, size * 0.022, size);

  // Dashed yellow center line (2 dashes per repeating tile)
  dctx.fillStyle = '#f4c430';
  dctx.fillRect(size * 0.488, size * 0.06, size * 0.024, size * 0.34);
  dctx.fillRect(size * 0.488, size * 0.56, size * 0.024, size * 0.34);

  // Light weathering specks across paint lines so they feel authentic
  for (let i = 0; i < 700; i++) {
    const x = rand() * size;
    const y = rand() * size;
    dctx.fillStyle = 'rgba(58,64,72,0.38)';
    dctx.fillRect(x, y, 2.2, 3.8);
  }

  // Roughness canvas (linear: darker = shinier wet wheel tracks, lighter = rougher aggregate)
  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rctx = roughCanvas.getContext('2d')!;
  rctx.fillStyle = '#c2c2c2';
  rctx.fillRect(0, 0, size, size);

  for (const laneCenter of [0.28, 0.72]) {
    const rGrad = rctx.createLinearGradient(
      size * (laneCenter - 0.14),
      0,
      size * (laneCenter + 0.14),
      0
    );
    rGrad.addColorStop(0, 'rgba(80,80,80,0)');
    rGrad.addColorStop(0.5, 'rgba(80,80,80,0.82)');
    rGrad.addColorStop(1, 'rgba(80,80,80,0)');
    rctx.fillStyle = rGrad;
    rctx.fillRect(size * (laneCenter - 0.14), 0, size * 0.28, size);
  }

  for (let i = 0; i < 8000; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const v = Math.floor(155 + rand() * 80);
    rctx.fillStyle = `rgb(${v},${v},${v})`;
    rctx.fillRect(x, y, 2, 2);
  }

  const map = new THREE.CanvasTexture(diffCanvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = maxAnisotropy;
  map.colorSpace = THREE.SRGBColorSpace;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.anisotropy = maxAnisotropy;
  roughnessMap.colorSpace = THREE.NoColorSpace;

  return { map, roughnessMap };
}

function createGravelTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const rand = createSeededRand(9001);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  // Warm crushed-stone/gravel base contrasting clearly with both asphalt and green terrain
  ctx.fillStyle = '#7d7363';
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 9500; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const pick = rand();
    if (pick < 0.35) ctx.fillStyle = '#5d5447';
    else if (pick < 0.72) ctx.fillStyle = '#8b806e';
    else ctx.fillStyle = '#a89c88';
    const w = 1.6 + rand() * 3.0;
    const h = 1.4 + rand() * 2.6;
    ctx.fillRect(x, y, w, h);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = maxAnisotropy;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createGuardRailTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#f2f3f0';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Bold alternating red/white mountain chevron stripes
  ctx.fillStyle = '#d92824';
  for (let x = -64; x < canvas.width + 64; x += 64) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + 32, 0);
    ctx.lineTo(x + 12, canvas.height);
    ctx.lineTo(x - 20, canvas.height);
    ctx.closePath();
    ctx.fill();
  }

  // Subtle metallic bevel shadow lines along top & bottom of corrugated rail
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  ctx.fillRect(0, 0, canvas.width, 6);
  ctx.fillRect(0, canvas.height - 6, canvas.width, 6);
  ctx.fillStyle = 'rgba(255,255,255,0.22)';
  ctx.fillRect(0, canvas.height * 0.45, canvas.width, 6);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = maxAnisotropy;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildShoulderRibbon(
  track: TrackSpline,
  side: 1 | -1
): THREE.BufferGeometry {
  const samples = track.samples;
  const n = samples.length;
  const cols = 3;
  const positions = new Float32Array(n * cols * 3);
  const uvs = new Float32Array(n * cols * 2);
  const colors = new Float32Array(n * cols * 3);
  const indices: number[] = [];
  const tmpPos = new THREE.Vector3();

  for (let i = 0; i < n; i++) {
    const s = samples[i];
    const halfRoad = s.roadWidth * 0.5;
    const outerFlat = halfRoad + s.shoulderWidth;
    const outerSkirt = outerFlat + 1.1;
    const vCoord = s.s / 6.0;

    // Cross-section MUST run left (+left) -> right (-left) so CCW winding faces +up
    const lats =
      side === 1
        ? [outerSkirt, outerFlat, halfRoad - 0.08]
        : [-(halfRoad - 0.08), -outerFlat, -outerSkirt];
    const yOffsets =
      side === 1
        ? [-0.55, -0.06, 0.025]
        : [0.025, -0.06, -0.55];
    const uCoords = [0.0, 0.65, 1.0];

    for (let c = 0; c < cols; c++) {
      const idx = i * cols + c;
      tmpPos
        .copy(s.pos)
        .addScaledVector(s.left, lats[c])
        .addScaledVector(s.up, yOffsets[c]);

      positions[idx * 3] = tmpPos.x;
      positions[idx * 3 + 1] = tmpPos.y;
      positions[idx * 3 + 2] = tmpPos.z;

      uvs[idx * 2] = uCoords[c];
      uvs[idx * 2 + 1] = vCoord;

      // Snow dusting on high-altitude alpine shoulders
      const sf = s.snowFactor * 0.78;
      colors[idx * 3] = 1.0 * (1 - sf) + 0.96 * sf;
      colors[idx * 3 + 1] = 1.0 * (1 - sf) + 0.98 * sf;
      colors[idx * 3 + 2] = 1.0 * (1 - sf) + 1.02 * sf;
    }

    if (i < n - 1) {
      for (let c = 0; c < cols - 1; c++) {
        const a = i * cols + c;
        const b = a + 1;
        const d = (i + 1) * cols + c;
        const e = d + 1;
        // CCW upward-facing: (b - a) = -left, (d - a) = +tangent => (-left) x (+tangent) = +up
        indices.push(a, b, d);
        indices.push(b, e, d);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function createPuddleTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rand = createSeededRand(4242);

  ctx.clearRect(0, 0, size, size);
  // Organic multi-lobe radial puddle mask fading smoothly to 0 at edges
  for (let i = 0; i < 6; i++) {
    const cx = size * 0.5 + (rand() - 0.5) * 18;
    const cy = size * 0.5 + (rand() - 0.5) * 18;
    const r = size * (0.28 + rand() * 0.14);
    const g = ctx.createRadialGradient(cx, cy, r * 0.15, cx, cy, r);
    g.addColorStop(0.0, 'rgba(20, 32, 42, 0.92)');
    g.addColorStop(0.62, 'rgba(24, 38, 48, 0.72)');
    g.addColorStop(0.86, 'rgba(28, 44, 54, 0.25)');
    g.addColorStop(1.0, 'rgba(28, 44, 54, 0.0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = maxAnisotropy;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function buildRoadMesh(track: TrackSpline, maxAnisotropy: number): RoadAssets {
  const group = new THREE.Group();
  const { map, roughnessMap } = createAsphaltTextures(maxAnisotropy);
  const gravelMap = createGravelTexture(maxAnisotropy);
  const railTex = createGuardRailTexture(maxAnisotropy);

  const samples = track.samples;
  const n = samples.length;

  // 1. 2-Lane Asphalt Ribbon (cols = 3: left edge, crowned center, right edge)
  const cols = 3;
  const positions = new Float32Array(n * cols * 3);
  const normals = new Float32Array(n * cols * 3);
  const uvs = new Float32Array(n * cols * 2);
  const colors = new Float32Array(n * cols * 3);
  const indices: number[] = [];

  const tmpPos = new THREE.Vector3();

  for (let i = 0; i < n; i++) {
    const s = samples[i];
    const halfRoad = s.roadWidth * 0.5;
    const vCoord = s.s / 12.0;

    // Left (+left) -> Center -> Right (-left) with slight center drainage crown
    const lats = [halfRoad, 0, -halfRoad];
    const uCoords = [0.0, 0.5, 1.0];
    const yOffsets = [0.03, 0.055, 0.03];

    for (let c = 0; c < cols; c++) {
      const idx = i * cols + c;
      tmpPos
        .copy(s.pos)
        .addScaledVector(s.left, lats[c])
        .addScaledVector(s.up, yOffsets[c]);

      positions[idx * 3] = tmpPos.x;
      positions[idx * 3 + 1] = tmpPos.y;
      positions[idx * 3 + 2] = tmpPos.z;

      normals[idx * 3] = s.up.x;
      normals[idx * 3 + 1] = s.up.y;
      normals[idx * 3 + 2] = s.up.z;

      uvs[idx * 2] = uCoords[c];
      uvs[idx * 2 + 1] = vCoord;

      // Subtle darkening in waterfall wet zone & light frost at alpine summit
      let r = 1.0;
      let g = 1.0;
      let b = 1.0;

      if (s.isWetZone) {
        r *= 0.80;
        g *= 0.83;
        b *= 0.88;
      }
      if (s.snowFactor > 0.55 && c !== 1) {
        const frost = (s.snowFactor - 0.55) * 0.28;
        r = r * (1 - frost) + 0.90 * frost;
        g = g * (1 - frost) + 0.94 * frost;
        b = b * (1 - frost) + 1.0 * frost;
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
        // CCW upward-facing winding: (-left) x (+tangent) = +up
        indices.push(a, b, d);
        indices.push(b, e, d);
      }
    }
  }

  const roadGeo = new THREE.BufferGeometry();
  roadGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  roadGeo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  roadGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  roadGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  roadGeo.setIndex(indices);

  const asphaltMaterial = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map,
    roughnessMap,
    vertexColors: true,
    roughness: 0.30,
    metalness: 0.0,
    envMapIntensity: 1.75,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  const roadMesh = new THREE.Mesh(roadGeo, asphaltMaterial);
  roadMesh.receiveShadow = true;
  roadMesh.name = 'manali-road';
  group.add(roadMesh);

  // 2. Gravel Shoulders (left & right ribbons tucked down into cut terrain)
  const shoulderGeoL = buildShoulderRibbon(track, 1);
  const shoulderGeoR = buildShoulderRibbon(track, -1);
  const shoulderMaterial = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: gravelMap,
    vertexColors: true,
    roughness: 0.94,
    metalness: 0.0,
  });
  const shoulderL = new THREE.Mesh(shoulderGeoL, shoulderMaterial);
  shoulderL.receiveShadow = true;
  shoulderL.name = 'manali-shoulder-left';
  const shoulderR = new THREE.Mesh(shoulderGeoR, shoulderMaterial);
  shoulderR.receiveShadow = true;
  shoulderR.name = 'manali-shoulder-right';
  group.add(shoulderL, shoulderR);

  // 3. Waterfall Wet-Zone Specular Sheen Strip (upward-facing winding)
  const wetPositions: number[] = [];
  const wetNormals: number[] = [];
  const wetIndices: number[] = [];
  let wv = 0;
  for (let i = 0; i < n - 1; i++) {
    const s0 = samples[i];
    const s1 = samples[i + 1];
    if (!s0.isWetZone && !s1.isWetZone) continue;

    const w0 = s0.roadWidth * 0.46;
    const w1 = s1.roadWidth * 0.46;
    const p0L = s0.pos.clone().addScaledVector(s0.left, w0).addScaledVector(s0.up, 0.065);
    const p0R = s0.pos.clone().addScaledVector(s0.left, -w0).addScaledVector(s0.up, 0.065);
    const p1L = s1.pos.clone().addScaledVector(s1.left, w1).addScaledVector(s1.up, 0.065);
    const p1R = s1.pos.clone().addScaledVector(s1.left, -w1).addScaledVector(s1.up, 0.065);

    wetPositions.push(
      p0L.x, p0L.y, p0L.z,
      p0R.x, p0R.y, p0R.z,
      p1L.x, p1L.y, p1L.z,
      p1R.x, p1R.y, p1R.z
    );
    for (let k = 0; k < 2; k++) wetNormals.push(s0.up.x, s0.up.y, s0.up.z);
    for (let k = 0; k < 2; k++) wetNormals.push(s1.up.x, s1.up.y, s1.up.z);

    // CCW upward-facing: (p0R - p0L) x (p1L - p0L) = (-left) x (+tangent) = +up
    wetIndices.push(wv, wv + 1, wv + 2, wv + 1, wv + 3, wv + 2);
    wv += 4;
  }

  const wetGeo = new THREE.BufferGeometry();
  wetGeo.setAttribute('position', new THREE.Float32BufferAttribute(wetPositions, 3));
  wetGeo.setAttribute('normal', new THREE.Float32BufferAttribute(wetNormals, 3));
  wetGeo.setIndex(wetIndices);

  const wetStripMaterial = new THREE.MeshStandardMaterial({
    color: 0x16222c,
    roughness: 0.12,
    metalness: 0.0,
    transparent: true,
    opacity: 0.28,
    depthWrite: false,
    envMapIntensity: 2.2,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  const wetStrip = new THREE.Mesh(wetGeo, wetStripMaterial);
  wetStrip.name = 'manali-wet-overlay';
  group.add(wetStrip);

  // 3b. Glossy Road Puddles (InstancedMesh synced with track.puddles splash triggers)
  const puddleTex = createPuddleTexture(maxAnisotropy);
  const puddleGeo = new THREE.PlaneGeometry(1, 1);
  puddleGeo.rotateX(-Math.PI / 2);
  const puddleMat = new THREE.MeshStandardMaterial({
    map: puddleTex,
    color: 0x263440,
    roughness: 0.06,
    metalness: 0.05,
    envMapIntensity: 2.5,
    transparent: true,
    opacity: 0.58,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  let puddleInst: THREE.InstancedMesh | null = null;
  const puddleShownMatrices: THREE.Matrix4[] = [];
  const puddleHiddenMatrix = new THREE.Matrix4().makeScale(0, 0, 0);
  if (track.puddles.length > 0) {
    puddleInst = new THREE.InstancedMesh(puddleGeo, puddleMat, track.puddles.length);
    puddleInst.name = 'manali-puddles';
    puddleInst.receiveShadow = true;
    const pDummy = new THREE.Object3D();
    const pUp = new THREE.Vector3(0, 1, 0);
    const pQuat = new THREE.Quaternion();
    const pYawQuat = new THREE.Quaternion();
    for (let i = 0; i < track.puddles.length; i++) {
      const pd = track.puddles[i];
      pQuat.setFromUnitVectors(pUp, pd.up);
      pYawQuat.setFromAxisAngle(pUp, (i * 1.93) % (Math.PI * 2));
      pDummy.position.copy(pd.worldPos).addScaledVector(pd.up, 0.022);
      pDummy.quaternion.copy(pQuat).multiply(pYawQuat);
      const diam = pd.radius * 2.0;
      pDummy.scale.set(diam * 0.96, 1, diam * 1.12);
      pDummy.updateMatrix();
      puddleShownMatrices.push(pDummy.matrix.clone());
      puddleInst.setMatrixAt(i, pDummy.matrix);
    }
    puddleInst.instanceMatrix.needsUpdate = true;
    group.add(puddleInst);
  }

  // 4. Red/White Reflective Guard Rails on Sharp Curves (InstancedMesh)
  const railGeo = new THREE.BoxGeometry(0.14, 0.34, 1.0);
  const railMat = new THREE.MeshStandardMaterial({
    map: railTex,
    roughness: 0.42,
    metalness: 0.15,
    envMapIntensity: 1.1,
  });
  const postGeo = new THREE.BoxGeometry(0.10, 0.88, 0.10);
  const postMat = new THREE.MeshStandardMaterial({
    color: 0x444a52,
    roughness: 0.55,
    metalness: 0.6,
  });

  const railMatrices: THREE.Matrix4[] = [];
  const postMatrices: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();
  const p0 = new THREE.Vector3();
  const p1 = new THREE.Vector3();
  const mid = new THREE.Vector3();
  const postPos = new THREE.Vector3();
  let placedInRun = 0;

  for (let i = 10; i < n - 12; i++) {
    const s0 = samples[i];
    const s1 = samples[i + 1];
    if (s0.s < 8 || s0.s > track.totalLength - 8) {
      placedInRun = 0;
      continue;
    }

    const absC = Math.abs(s0.curvature);
    if (absC <= GUARD_RAIL_CURVATURE_THRESHOLD) {
      placedInRun = 0;
      continue;
    }

    // Outside of a left turn (+curv) is RIGHT side (-1); outside of a right turn (-curv) is LEFT side (+1)
    const outsideSide = s0.curvature > 0 ? -1 : 1;
    const offset0 = s0.roadWidth * 0.5 + s0.shoulderWidth * 0.72;
    const offset1 = s1.roadWidth * 0.5 + s1.shoulderWidth * 0.72;

    p0.copy(s0.pos).addScaledVector(s0.left, outsideSide * offset0);
    p1.copy(s1.pos).addScaledVector(s1.left, outsideSide * offset1);
    const segLen = p0.distanceTo(p1);
    if (segLen < 0.05) continue;

    mid.addVectors(p0, p1).multiplyScalar(0.5).addScaledVector(s0.up, 0.58);
    dummy.position.copy(mid);
    dummy.scale.set(1, 1, segLen + 0.08);
    dummy.lookAt(p1.x, p1.y + 0.58, p1.z);
    dummy.updateMatrix();
    railMatrices.push(dummy.matrix.clone());

    if (placedInRun % 2 === 0) {
      postPos.copy(p0).addScaledVector(s0.up, 0.28);
      dummy.position.copy(postPos);
      dummy.scale.set(1, 1, 1);
      dummy.lookAt(p1.x, p1.y + 0.28, p1.z);
      dummy.updateMatrix();
      postMatrices.push(dummy.matrix.clone());
    }
    placedInRun++;
  }

  let railInst: THREE.InstancedMesh | null = null;
  let postInst: THREE.InstancedMesh | null = null;

  if (railMatrices.length > 0) {
    railInst = new THREE.InstancedMesh(railGeo, railMat, railMatrices.length);
    railInst.receiveShadow = true;
    railInst.castShadow = true;
    railInst.name = 'manali-guard-rails';
    for (let i = 0; i < railMatrices.length; i++) {
      railInst.setMatrixAt(i, railMatrices[i]);
    }
    railInst.instanceMatrix.needsUpdate = true;
    group.add(railInst);
  }

  if (postMatrices.length > 0) {
    postInst = new THREE.InstancedMesh(postGeo, postMat, postMatrices.length);
    postInst.receiveShadow = true;
    postInst.castShadow = false;
    postInst.name = 'manali-guard-rail-posts';
    for (let i = 0; i < postMatrices.length; i++) {
      postInst.setMatrixAt(i, postMatrices[i]);
    }
    postInst.instanceMatrix.needsUpdate = true;
    group.add(postInst);
  }

  const setWeather = (weather: WeatherPreset) => {
    if (weather === 'monsoon') {
      asphaltMaterial.roughness = 0.30;
      asphaltMaterial.envMapIntensity = 1.75;
      asphaltMaterial.color.setHex(0xffffff);
      wetStripMaterial.opacity = 0.32;
      puddleMat.opacity = 0.58;
    } else if (weather === 'snow') {
      asphaltMaterial.roughness = 0.42;
      asphaltMaterial.envMapIntensity = 1.35;
      asphaltMaterial.color.setHex(0xf0f4f8);
      wetStripMaterial.opacity = 0.22;
      puddleMat.opacity = 0.32;
    } else if (weather === 'golden') {
      asphaltMaterial.roughness = 0.56;
      asphaltMaterial.envMapIntensity = 1.30;
      asphaltMaterial.color.setHex(0xfff4e6);
      wetStripMaterial.opacity = 0.24;
      puddleMat.opacity = 0.44;
    } else {
      // morning
      asphaltMaterial.roughness = 0.60;
      asphaltMaterial.envMapIntensity = 1.20;
      asphaltMaterial.color.setHex(0xffffff);
      wetStripMaterial.opacity = 0.18;
      puddleMat.opacity = 0.40;
    }
    if (puddleInst) {
      const showAll = weather === 'monsoon' || weather === 'snow';
      for (let i = 0; i < track.puddles.length; i++) {
        const visible = showAll || track.puddles[i].inWetZone;
        puddleInst.setMatrixAt(i, visible ? puddleShownMatrices[i] : puddleHiddenMatrix);
      }
      puddleInst.instanceMatrix.needsUpdate = true;
    }
    asphaltMaterial.needsUpdate = true;
  };

  setWeather('monsoon');

  const dispose = () => {
    roadGeo.dispose();
    shoulderGeoL.dispose();
    shoulderGeoR.dispose();
    wetGeo.dispose();
    puddleGeo.dispose();
    railGeo.dispose();
    postGeo.dispose();

    asphaltMaterial.dispose();
    shoulderMaterial.dispose();
    wetStripMaterial.dispose();
    puddleMat.dispose();
    railMat.dispose();
    postMat.dispose();

    map.dispose();
    roughnessMap.dispose();
    gravelMap.dispose();
    railTex.dispose();
    puddleTex.dispose();

    if (puddleInst) puddleInst.dispose();
    if (railInst) railInst.dispose();
    if (postInst) postInst.dispose();
  };

  return { group, asphaltMaterial, wetStripMaterial, setWeather, dispose };
}
