import * as THREE from 'three';
import type { TrackSpline } from './spline';
import type { WeatherPreset } from '../types';

export interface RoadAssets {
  group: THREE.Group;
  asphaltMaterial: THREE.MeshStandardMaterial;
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

const ROAD_NOISE_GLSL = /* glsl */ `
  varying vec3 vRoadWorldPos;
  varying vec3 vRoadMeta; // x = laneU [0..1], y = curve s (m), z = isWetZone

  float rdHash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float rdNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(rdHash(i + vec2(0.0, 0.0)), rdHash(i + vec2(1.0, 0.0)), u.x),
      mix(rdHash(i + vec2(0.0, 1.0)), rdHash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float rdFbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * rdNoise(p);
      p *= 2.03;
      a *= 0.5;
    }
    return v;
  }
`;

const SHOULDER_NOISE_GLSL = /* glsl */ `
  varying vec3 vShWorldPos;
  varying float vShFade;

  float shHash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float shNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(shHash(i + vec2(0.0, 0.0)), shHash(i + vec2(1.0, 0.0)), u.x),
      mix(shHash(i + vec2(0.0, 1.0)), shHash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float shFbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 3; i++) {
      v += a * shNoise(p);
      p *= 2.07;
      a *= 0.5;
    }
    return v;
  }
`;

function smoothstep01(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function createMudShoulderTextures(maxAnisotropy: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 512;
  const rand = createSeededRand(9001);

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const ctx = albedoCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;

  // Dark damp Himalayan mud base
  ctx.fillStyle = '#27251e';
  ctx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#6e6e6e';
  bCtx.fillRect(0, 0, size, size);

  // Soft wet soil / damp moss blotches (wrapped for seamless tiling)
  const blotchPalette = ['#1f1e18', '#322d24', '#252c1e', '#2b2720'];
  for (let i = 0; i < 220; i++) {
    const cx = rand() * size;
    const cy = rand() * size;
    const r = 14 + rand() * 38;
    const col = blotchPalette[Math.floor(rand() * blotchPalette.length)];
    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        const px = cx + ox;
        const py = cy + oy;
        if (px + r < 0 || px - r > size || py + r < 0 || py - r > size) continue;
        ctx.save();
        ctx.globalAlpha = 0.28 + rand() * 0.22;
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.arc(px, py, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        bCtx.save();
        bCtx.globalAlpha = 0.16;
        bCtx.fillStyle = rand() < 0.5 ? '#545454' : '#888888';
        bCtx.beginPath();
        bCtx.arc(px, py, r * 0.85, 0, Math.PI * 2);
        bCtx.fill();
        bCtx.restore();
      }
    }
  }

  // Fine mud grit speckles
  for (let i = 0; i < 8000; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const w = 1.2 + rand() * 2.4;
    const h = 1.2 + rand() * 2.2;
    const p = rand();
    ctx.fillStyle = p < 0.45 ? '#1c1a15' : p < 0.82 ? '#343026' : '#3d392e';
    ctx.fillRect(x, y, w, h);
    bCtx.fillStyle = p < 0.5 ? '#565656' : '#949494';
    bCtx.fillRect(x, y, w, h);
  }

  // Scattered small natural dark-grey/brown stones with subtle dark rim
  const stonePalette = ['#4a4741', '#3b3933', '#5d574c', '#2d2a25'];
  for (let i = 0; i < 620; i++) {
    const cx = rand() * size;
    const cy = rand() * size;
    const rx = 1.4 + rand() * 3.1;
    const ry = 1.2 + rand() * 2.6;
    const rot = rand() * Math.PI * 2;
    const col = stonePalette[Math.floor(rand() * stonePalette.length)];
    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        const px = cx + ox;
        const py = cy + oy;
        if (px + 8 < 0 || px - 8 > size || py + 8 < 0 || py - 8 > size) continue;
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(rot);
        ctx.fillStyle = 'rgba(12, 11, 9, 0.55)';
        ctx.beginPath();
        ctx.ellipse(0.6, 0.6, rx + 0.5, ry + 0.5, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        bCtx.save();
        bCtx.translate(px, py);
        bCtx.rotate(rot);
        bCtx.fillStyle = '#cfcfcf';
        bCtx.beginPath();
        bCtx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
        bCtx.fill();
        bCtx.restore();
      }
    }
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
  const cols = 4;
  const positions = new Float32Array(n * cols * 3);
  const uvs = new Float32Array(n * cols * 2);
  const fades = new Float32Array(n * cols);
  const colors = new Float32Array(n * cols * 3);
  const indices: number[] = [];
  const tmpPos = new THREE.Vector3();

  for (let i = 0; i < n; i++) {
    const s = samples[i];
    const halfRoad = s.roadWidth * 0.5;
    const outerFlat = halfRoad + s.shoulderWidth;
    const outerSkirt = outerFlat + 1.65;
    const vCoord = s.s / 3.0;
    // Suppress right shoulder across gas station apron opening (no mud strip across exit)
    const stationMask = side === -1 ? smoothstep01(10.5, 14.5, s.s) : 1.0;

    // Cross-section MUST run left (+left) -> right (-left) so CCW winding faces +up
    const lats =
      side === 1
        ? [outerSkirt, outerFlat, halfRoad + 0.08, halfRoad - 0.24]
        : [-(halfRoad - 0.24), -(halfRoad + 0.08), -outerFlat, -outerSkirt];
    const yOffsets =
      side === 1
        ? [-0.34, -0.07, 0.020, 0.032]
        : [0.032, 0.020, -0.07, -0.34];
    const colFades =
      side === 1
        ? [0.0, 0.82, 0.96, 0.0]
        : [0.0, 0.96, 0.82, 0.0];

    for (let c = 0; c < cols; c++) {
      const idx = i * cols + c;
      tmpPos
        .copy(s.pos)
        .addScaledVector(s.left, lats[c])
        .addScaledVector(s.up, yOffsets[c]);

      positions[idx * 3] = tmpPos.x;
      positions[idx * 3 + 1] = tmpPos.y;
      positions[idx * 3 + 2] = tmpPos.z;

      uvs[idx * 2] = lats[c] / 3.0;
      uvs[idx * 2 + 1] = vCoord;
      fades[idx] = colFades[c] * stationMask;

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
  geo.setAttribute('aShoulderFade', new THREE.BufferAttribute(fades, 1));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export function buildRoadMesh(track: TrackSpline, maxAnisotropy: number): RoadAssets {
  const group = new THREE.Group();
  const texLoader = new THREE.TextureLoader();
  const base = import.meta.env.BASE_URL;
  const loadRoadMap = (file: string, srgb: boolean) => {
    const tex = texLoader.load(`${base}textures/road/${file}`);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = maxAnisotropy;
    tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    return tex;
  };
  const map = loadRoadMap('asphalt_diff_2k.webp', true);
  const normalMap = loadRoadMap('asphalt_nor_gl_2k.webp', false);
  const roughnessMap = loadRoadMap('asphalt_rough_2k.webp', false);
  const mudShoulder = createMudShoulderTextures(maxAnisotropy);
  const railTex = createGuardRailTexture(maxAnisotropy);

  const samples = track.samples;
  const n = samples.length;

  // 1. 2-Lane Asphalt Ribbon (cols = 3: left edge, crowned center, right edge)
  const cols = 3;
  const positions = new Float32Array(n * cols * 3);
  const normals = new Float32Array(n * cols * 3);
  const uvs = new Float32Array(n * cols * 2);
  const roadMeta = new Float32Array(n * cols * 3);
  const colors = new Float32Array(n * cols * 3);
  const indices: number[] = [];

  const tmpPos = new THREE.Vector3();

  for (let i = 0; i < n; i++) {
    const s = samples[i];
    const halfRoad = s.roadWidth * 0.5;
    // Real-scale 3.0 m tile along the spline curve distance
    const vCoord = s.s / 3.0;

    // Left (+left) -> Center -> Right (-left) with slight center drainage crown
    const lats = [halfRoad, 0, -halfRoad];
    const laneUs = [0.0, 0.5, 1.0];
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

      // Real-scale 3.0 m tile across and along road
      uvs[idx * 2] = lats[c] / 3.0;
      uvs[idx * 2 + 1] = vCoord;

      roadMeta[idx * 3] = laneUs[c];
      roadMeta[idx * 3 + 1] = s.s;
      roadMeta[idx * 3 + 2] = s.isWetZone ? 1.0 : 0.0;

      // Light frost dusting at alpine summit edges
      let r = 1.0;
      let g = 1.0;
      let b = 1.0;
      if (s.snowFactor > 0.55 && c !== 1) {
        const frost = (s.snowFactor - 0.55) * 0.24;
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
  roadGeo.setAttribute('aRoadMeta', new THREE.BufferAttribute(roadMeta, 3));
  roadGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  roadGeo.setIndex(indices);

  const roadUniforms = {
    uWetness: { value: 1.0 },
    uBaseRough: { value: 0.68 },
  };

  const asphaltMaterial = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map,
    normalMap,
    normalScale: new THREE.Vector2(1.0, 1.0),
    roughnessMap,
    vertexColors: true,
    roughness: 1.0,
    metalness: 0.0,
    envMapIntensity: 0.95,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  asphaltMaterial.customProgramCacheKey = () => 'manali-road-pbr-v1';
  asphaltMaterial.onBeforeCompile = (shader) => {
    shader.uniforms.uWetness = roadUniforms.uWetness;
    shader.uniforms.uBaseRough = roadUniforms.uBaseRough;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>\nattribute vec3 aRoadMeta;\nvarying vec3 vRoadWorldPos;\nvarying vec3 vRoadMeta;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>\nvRoadWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvRoadMeta = aRoadMeta;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\nuniform float uWetness;\nuniform float uBaseRough;\n${ROAD_NOISE_GLSL}`
      )
      .replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
          float rdAntiTile = smoothstep(0.30, 0.70, rdFbm(vRoadWorldPos.xz * 0.14));
          vec2 rdUvB = vMapUv * 0.63 + vec2(3.17, 5.41);
          vec4 rdTexA = texture2D(map, vMapUv);
          vec4 rdTexB = texture2D(map, rdUvB);
          vec4 sampledDiffuseColor = mix(rdTexA, rdTexB, rdAntiTile);

          float laneU = vRoadMeta.x;
          float curveS = vRoadMeta.y;
          float wetZone = vRoadMeta.z;

          // Subtle twin wheel-track wear in both lanes
          float trL = exp(-pow((laneU - 0.22) / 0.065, 2.0)) + exp(-pow((laneU - 0.36) / 0.065, 2.0));
          float trR = exp(-pow((laneU - 0.64) / 0.065, 2.0)) + exp(-pow((laneU - 0.78) / 0.065, 2.0));
          float rdTracks = clamp(trL + trR, 0.0, 1.0);

          // Noise-masked puddles (boosted in wheel tracks & waterfall wet zone)
          float rdPNoise = rdFbm(vRoadWorldPos.xz * 0.22 + vec2(2.3, -4.1));
          float rdPuddle = smoothstep(0.60 - wetZone * 0.12 - rdTracks * 0.06, 0.72 - wetZone * 0.10, rdPNoise);
          rdPuddle *= uWetness;

          // Broken edges blending organically into wet Himalayan mud
          float rdEdgeWarp = (rdFbm(vRoadWorldPos.xz * 0.65 + vec2(5.1, 1.7)) - 0.5) * 0.065;
          float edgeDist = min(laneU, 1.0 - laneU);
          float rdMudMask = 1.0 - smoothstep(0.015, 0.095, edgeDist + rdEdgeWarp);

          // Paint wear noise for faded dashed yellow center line & broken white edge lines
          float rdPaintWear = smoothstep(0.28, 0.66, rdFbm(vec2(laneU * 18.0, curveS * 0.55)));
          float centerDash = smoothstep(0.018, 0.010, abs(laneU - 0.5)) * step(mod(curveS, 6.5), 2.75);
          float edgeLine = (smoothstep(0.016, 0.008, abs(laneU - 0.072)) + smoothstep(0.016, 0.008, abs(laneU - 0.928))) * (1.0 - rdMudMask);
          float yellowAlpha = centerDash * rdPaintWear * 0.72;
          float whiteAlpha = clamp(edgeLine, 0.0, 1.0) * rdPaintWear * 0.58;

          sampledDiffuseColor.rgb *= mix(1.0, 0.78, rdTracks * 0.65 + wetZone * 0.22);
          sampledDiffuseColor.rgb = mix(sampledDiffuseColor.rgb, vec3(0.76, 0.52, 0.06), yellowAlpha);
          sampledDiffuseColor.rgb = mix(sampledDiffuseColor.rgb, vec3(0.72, 0.74, 0.70), whiteAlpha);
          sampledDiffuseColor.rgb *= mix(1.0, 0.56, rdPuddle);
          sampledDiffuseColor.rgb = mix(sampledDiffuseColor.rgb, vec3(0.032, 0.038, 0.024), rdMudMask);

          diffuseColor *= sampledDiffuseColor;
        #endif`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `float roughnessFactor = roughness;
        #ifdef USE_ROUGHNESSMAP
          float rdRoughTile = smoothstep(0.30, 0.70, rdFbm(vRoadWorldPos.xz * 0.14));
          vec2 rdRoughUvB = vRoughnessMapUv * 0.63 + vec2(3.17, 5.41);
          float rdRoughSample = mix(texture2D(roughnessMap, vRoughnessMapUv).g, texture2D(roughnessMap, rdRoughUvB).g, rdRoughTile);
          roughnessFactor = clamp(rdRoughSample * (uBaseRough / 0.72), 0.45, 0.95);

          float rLaneU = vRoadMeta.x;
          float rWetZone = vRoadMeta.z;
          float rTr = clamp(
            exp(-pow((rLaneU - 0.22) / 0.065, 2.0)) + exp(-pow((rLaneU - 0.36) / 0.065, 2.0)) +
            exp(-pow((rLaneU - 0.64) / 0.065, 2.0)) + exp(-pow((rLaneU - 0.78) / 0.065, 2.0)),
            0.0, 1.0
          );
          float rPNoise = rdFbm(vRoadWorldPos.xz * 0.22 + vec2(2.3, -4.1));
          float rPuddle = smoothstep(0.60 - rWetZone * 0.12 - rTr * 0.06, 0.72 - rWetZone * 0.10, rPNoise) * uWetness;
          float rEdgeWarp = (rdFbm(vRoadWorldPos.xz * 0.65 + vec2(5.1, 1.7)) - 0.5) * 0.065;
          float rMud = 1.0 - smoothstep(0.015, 0.095, min(rLaneU, 1.0 - rLaneU) + rEdgeWarp);

          roughnessFactor = mix(roughnessFactor, roughnessFactor * 0.78, rTr * uWetness);
          roughnessFactor = mix(roughnessFactor, 0.94, rMud);
          roughnessFactor = mix(roughnessFactor, 0.08, rPuddle * (1.0 - rMud));
        #endif`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#ifdef USE_NORMALMAP_TANGENTSPACE
          float rdNrmTile = smoothstep(0.30, 0.70, rdFbm(vRoadWorldPos.xz * 0.14));
          vec2 rdNrmUvB = vNormalMapUv * 0.63 + vec2(3.17, 5.41);
          vec3 mapNA = texture2D(normalMap, vNormalMapUv).xyz * 2.0 - 1.0;
          vec3 mapNB = texture2D(normalMap, rdNrmUvB).xyz * 2.0 - 1.0;
          vec3 mapN = mix(mapNA, mapNB, rdNrmTile);
          mapN.xy *= normalScale;
          normal = normalize(tbn * mapN);

          float nLaneU = vRoadMeta.x;
          float nWetZone = vRoadMeta.z;
          float nTr = clamp(
            exp(-pow((nLaneU - 0.22) / 0.065, 2.0)) + exp(-pow((nLaneU - 0.36) / 0.065, 2.0)) +
            exp(-pow((nLaneU - 0.64) / 0.065, 2.0)) + exp(-pow((nLaneU - 0.78) / 0.065, 2.0)),
            0.0, 1.0
          );
          float nPNoise = rdFbm(vRoadWorldPos.xz * 0.22 + vec2(2.3, -4.1));
          float nPuddle = smoothstep(0.60 - nWetZone * 0.12 - nTr * 0.06, 0.72 - nWetZone * 0.10, nPNoise) * uWetness;
          normal = normalize(mix(normal, vNormal, nPuddle * 0.90));
        #endif`
      );
  };

  const roadMesh = new THREE.Mesh(roadGeo, asphaltMaterial);
  roadMesh.receiveShadow = true;
  roadMesh.name = 'manali-road';
  group.add(roadMesh);

  // 2. Dark mud + small stones shoulders blended softly into asphalt and ground
  const shoulderGeoL = buildShoulderRibbon(track, 1);
  const shoulderGeoR = buildShoulderRibbon(track, -1);
  const shoulderMaterial = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: mudShoulder.map,
    bumpMap: mudShoulder.bumpMap,
    bumpScale: 0.045,
    vertexColors: true,
    roughness: 0.93,
    metalness: 0.0,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  shoulderMaterial.customProgramCacheKey = () => 'manali-mud-shoulder-v1';
  shoulderMaterial.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>\nattribute float aShoulderFade;\nvarying vec3 vShWorldPos;\nvarying float vShFade;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>\nvShWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvShFade = aShoulderFade;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${SHOULDER_NOISE_GLSL}`)
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float shN = shFbm(vShWorldPos.xz * 0.75);
        diffuseColor.a *= clamp(smoothstep(0.05, 0.85, vShFade + (shN - 0.5) * 0.36), 0.0, 1.0);`
      );
  };
  const shoulderL = new THREE.Mesh(shoulderGeoL, shoulderMaterial);
  shoulderL.receiveShadow = true;
  shoulderL.name = 'manali-shoulder-left';
  const shoulderR = new THREE.Mesh(shoulderGeoR, shoulderMaterial);
  shoulderR.receiveShadow = true;
  shoulderR.name = 'manali-shoulder-right';
  group.add(shoulderL, shoulderR);

  // (Wet sheen & puddles are now integrated directly into the 2K asphalt shader — no z-fighting overlays!)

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
      roadUniforms.uWetness.value = 1.0;
      roadUniforms.uBaseRough.value = 0.64;
      asphaltMaterial.envMapIntensity = 0.95;
      asphaltMaterial.color.setHex(0xffffff);
    } else if (weather === 'snow') {
      roadUniforms.uWetness.value = 0.35;
      roadUniforms.uBaseRough.value = 0.72;
      asphaltMaterial.envMapIntensity = 0.90;
      asphaltMaterial.color.setHex(0xf0f4f8);
    } else if (weather === 'golden') {
      roadUniforms.uWetness.value = 0.14;
      roadUniforms.uBaseRough.value = 0.82;
      asphaltMaterial.envMapIntensity = 0.85;
      asphaltMaterial.color.setHex(0xfff4e6);
    } else {
      roadUniforms.uWetness.value = 0.05;
      roadUniforms.uBaseRough.value = 0.85;
      asphaltMaterial.envMapIntensity = 0.80;
      asphaltMaterial.color.setHex(0xffffff);
    }
  };

  setWeather('monsoon');

  const dispose = () => {
    roadGeo.dispose();
    shoulderGeoL.dispose();
    shoulderGeoR.dispose();
    railGeo.dispose();
    postGeo.dispose();

    asphaltMaterial.dispose();
    shoulderMaterial.dispose();
    railMat.dispose();
    postMat.dispose();

    map.dispose();
    normalMap.dispose();
    roughnessMap.dispose();
    mudShoulder.map.dispose();
    mudShoulder.bumpMap.dispose();
    railTex.dispose();

    if (railInst) railInst.dispose();
    if (postInst) postInst.dispose();
  };

  return { group, asphaltMaterial, setWeather, dispose };
}
