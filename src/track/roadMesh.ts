import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { TrackSpline } from './spline';
import type { WeatherPreset } from '../types';

export const CHUNK_LENGTH_M = 200;
const CHUNK_BEHIND = 2;
const CHUNK_AHEAD = 5;

export interface GuardrailAssets {
  railGeo: THREE.BufferGeometry;
  terminalGeo: THREE.BufferGeometry;
  material: THREE.MeshStandardMaterial;
  railLengthM: number;
  dispose(): void;
}

export interface TunnelAssets {
  tunnelGeo: THREE.BufferGeometry;
  material: THREE.MeshStandardMaterial;
  tileLengthM: number;
  dispose(): void;
}

export interface RoadAssets {
  group: THREE.Group;
  asphaltMaterial: THREE.MeshStandardMaterial;
  update(currentS: number, forceSync?: boolean): void;
  setWeather(weather: WeatherPreset): void;
  dispose(): void;
}

function createSeededRand(seedInit: number): () => number {
  let seed = seedInit;
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}

function smoothstep01(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

const ROAD_NOISE_GLSL = /* glsl */ `
  varying vec3 vRoadWorldPos;
  varying vec3 vRoadMeta; // x = laneU [0..1], y = wrapped curve s (m), z = isWetZone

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

/**
 * Loads the optimized GLB guardrail (`public/models/guardrail.glb`) and normalizes
 * both `GuardRail` (4.0 m span) and `GuardRail_terminal` (0.97 m end cap) so:
 *   - Local +Z runs along the road tangent (length z in [0, railLengthM])
 *   - Local +Y is up (base resting at y = 0)
 *   - Road-facing corrugated beam faces +X (mirror/flip 180 deg Y for left side)
 */
export function loadGuardrailModel(
  maxAnisotropy: number,
  onProgress?: (pct: number) => void
): Promise<GuardrailAssets> {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const url = `${import.meta.env.BASE_URL}models/guardrail.glb`;

  return new Promise<GuardrailAssets>((resolve, reject) => {
    loader.load(
      url,
      (gltf) => {
        gltf.scene.updateMatrixWorld(true);
        const railParts: THREE.BufferGeometry[] = [];
        const termParts: THREE.BufferGeometry[] = [];
        let foundMat: THREE.MeshStandardMaterial | null = null;

        gltf.scene.traverse((obj) => {
          if (!(obj instanceof THREE.Mesh)) return;
          const rawName = `${obj.name} ${obj.parent?.name ?? ''}`;
          const geo = obj.geometry.clone();
          geo.applyMatrix4(obj.matrixWorld);
          if (!foundMat && obj.material instanceof THREE.MeshStandardMaterial) {
            foundMat = obj.material.clone();
          }
          if (/terminal/i.test(rawName)) {
            termParts.push(geo);
          } else {
            railParts.push(geo);
          }
        });

        const material =
          foundMat ??
          new THREE.MeshStandardMaterial({
            color: 0xaab0b5,
            roughness: 0.52,
            metalness: 0.65,
          });
        material.side = THREE.DoubleSide;
        if (material.map) {
          material.map.anisotropy = maxAnisotropy;
          material.map.colorSpace = THREE.SRGBColorSpace;
        }
        if (material.normalMap) material.normalMap.anisotropy = maxAnisotropy;
        if (material.roughnessMap) material.roughnessMap.anisotropy = maxAnisotropy;
        if (material.metalnessMap) material.metalnessMap.anisotropy = maxAnisotropy;

        const combine = (parts: THREE.BufferGeometry[]): THREE.BufferGeometry => {
          if (parts.length === 0) return new THREE.BoxGeometry(0.18, 0.78, 4.0);
          const clean = parts.map((p) => {
            const g = p.index ? p.toNonIndexed() : p;
            if (g !== p) p.dispose();
            return g;
          });
          if (clean.length === 1) return clean[0];
          const merged = mergeGeometries(clean, false);
          for (const c of clean) c.dispose();
          return merged ?? new THREE.BoxGeometry(0.18, 0.78, 4.0);
        };

        const railGeo = combine(railParts);
        const terminalGeo = combine(termParts);

        // Source GLB runs along +X (length ~4.0 m), height along Y. Rotate -90 deg Y so length runs +Z.
        railGeo.rotateY(-Math.PI / 2);
        terminalGeo.rotateY(-Math.PI / 2);

        railGeo.computeBoundingBox();
        const rb = railGeo.boundingBox!;
        const railCenterX = (rb.min.x + rb.max.x) * 0.5;
        railGeo.translate(-railCenterX, -rb.min.y, -rb.min.z);
        railGeo.computeBoundingBox();
        const railLengthM = Math.max(1.0, railGeo.boundingBox!.max.z - railGeo.boundingBox!.min.z);
        // Scale gently to standard 0.88 m W-beam highway height
        const rawH = Math.max(0.2, railGeo.boundingBox!.max.y - railGeo.boundingBox!.min.y);
        const yScale = 0.88 / rawH;
        railGeo.scale(1, yScale, 1);

        terminalGeo.computeBoundingBox();
        const tb = terminalGeo.boundingBox!;
        terminalGeo.translate(-(tb.min.x + tb.max.x) * 0.5, -tb.min.y, -tb.min.z);
        terminalGeo.scale(1, yScale, 1);

        // Clean vertex attributes so InstancedMesh renders crisply
        railGeo.computeVertexNormals();
        terminalGeo.computeVertexNormals();

        if (onProgress) onProgress(100);
        resolve({
          railGeo,
          terminalGeo,
          material,
          railLengthM,
          dispose: () => {
            railGeo.dispose();
            terminalGeo.dispose();
            if (material.map) material.map.dispose();
            if (material.normalMap) material.normalMap.dispose();
            if (material.roughnessMap) material.roughnessMap.dispose();
            if (material.metalnessMap) material.metalnessMap.dispose();
            material.dispose();
          },
        });
      },
      (evt) => {
        if (onProgress && evt.total > 0) {
          onProgress((evt.loaded / evt.total) * 100);
        }
      },
      (err) => reject(err)
    );
  });
}

/**
 * Loads the optimized GLB tunnel model (`public/models/tunnel-road.glb`) and normalizes
 * it so local +Z runs along the road tangent (length z in [0, tileLengthM]), centered on X,
 * sitting slightly below the road plane (minY = -0.08) to avoid z-fighting with 2K asphalt.
 */
export function loadTunnelModel(
  maxAnisotropy: number,
  onProgress?: (pct: number) => void
): Promise<TunnelAssets> {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const url = `${import.meta.env.BASE_URL}models/tunnel-road.glb`;

  return new Promise<TunnelAssets>((resolve, reject) => {
    loader.load(
      url,
      (gltf) => {
        gltf.scene.updateMatrixWorld(true);
        const parts: THREE.BufferGeometry[] = [];
        let foundMat: THREE.MeshStandardMaterial | null = null;

        gltf.scene.traverse((obj) => {
          if (!(obj instanceof THREE.Mesh)) return;
          const geo = obj.geometry.clone();
          geo.applyMatrix4(obj.matrixWorld);
          if (!foundMat && obj.material instanceof THREE.MeshStandardMaterial) {
            foundMat = obj.material.clone();
          }
          parts.push(geo.index ? geo.toNonIndexed() : geo);
          if (geo.index) geo.dispose();
        });

        let tunnelGeo: THREE.BufferGeometry;
        if (parts.length === 0) {
          tunnelGeo = new THREE.BoxGeometry(11.6, 6.5, 50.0);
        } else if (parts.length === 1) {
          tunnelGeo = parts[0];
        } else {
          tunnelGeo = mergeGeometries(parts, false) ?? new THREE.BoxGeometry(11.6, 6.5, 50.0);
          for (const p of parts) p.dispose();
        }

        // Source GLB runs along X (~497 m long), Y up, Z width (~62.6 m). Rotate -90 deg Y so length runs +Z.
        tunnelGeo.rotateY(-Math.PI / 2);
        tunnelGeo.computeBoundingBox();
        const bb = tunnelGeo.boundingBox!;
        const rawW = Math.max(0.5, bb.max.x - bb.min.x);
        const rawH = Math.max(0.5, bb.max.y - bb.min.y);
        const rawL = Math.max(1.0, bb.max.z - bb.min.z);

        const targetW = 11.6;
        const targetH = 6.5;
        const tileLengthM = 50.0;

        tunnelGeo.translate(
          -(bb.min.x + bb.max.x) * 0.5,
          -bb.min.y,
          -bb.min.z
        );
        tunnelGeo.scale(targetW / rawW, targetH / rawH, tileLengthM / rawL);
        tunnelGeo.translate(0, -0.08, 0);
        tunnelGeo.computeVertexNormals();

        const material =
          foundMat ??
          new THREE.MeshStandardMaterial({
            color: 0x5c6063,
            roughness: 0.85,
            metalness: 0.06,
          });
        material.side = THREE.DoubleSide;
        material.roughness = 0.85;
        material.metalness = 0.05;
        if (material.map) {
          material.map.anisotropy = maxAnisotropy;
          material.map.colorSpace = THREE.SRGBColorSpace;
        }
        if (material.normalMap) material.normalMap.anisotropy = maxAnisotropy;
        if (material.roughnessMap) material.roughnessMap.anisotropy = maxAnisotropy;
        if (material.metalnessMap) material.metalnessMap.anisotropy = maxAnisotropy;

        if (onProgress) onProgress(100);
        resolve({
          tunnelGeo,
          material,
          tileLengthM,
          dispose: () => {
            tunnelGeo.dispose();
            if (material.map) material.map.dispose();
            if (material.normalMap) material.normalMap.dispose();
            if (material.roughnessMap) material.roughnessMap.dispose();
            if (material.metalnessMap) material.metalnessMap.dispose();
            material.dispose();
          },
        });
      },
      (evt) => {
        if (onProgress && evt.total > 0) {
          onProgress((evt.loaded / evt.total) * 100);
        }
      },
      (err) => reject(err)
    );
  });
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

  ctx.fillStyle = '#27251e';
  ctx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#6e6e6e';
  bCtx.fillRect(0, 0, size, size);

  const blotchPalette = ['#1f1e18', '#322d24', '#252c1e', '#2b2720'];
  for (let i = 0; i < 200; i++) {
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

  for (let i = 0; i < 560; i++) {
    const cx = rand() * size;
    const cy = rand() * size;
    const rx = 1.4 + rand() * 3.1;
    const ry = 1.2 + rand() * 2.6;
    const rot = rand() * Math.PI * 2;
    const stonePalette = ['#4a4741', '#3b3933', '#5d574c', '#2d2a25'];
    const col = stonePalette[Math.floor(rand() * stonePalette.length)];
    ctx.save();
    ctx.translate(cx, cy);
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
    bCtx.translate(cx, cy);
    bCtx.rotate(rot);
    bCtx.fillStyle = '#cfcfcf';
    bCtx.beginPath();
    bCtx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    bCtx.fill();
    bCtx.restore();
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

function createStoneWallTextures(maxAnisotropy: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 512;
  const rand = createSeededRand(4207);
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const bc = document.createElement('canvas');
  bc.width = size;
  bc.height = size;
  const bCtx = bc.getContext('2d')!;

  // Dark mortar base
  ctx.fillStyle = '#2d2b27';
  ctx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#222222';
  bCtx.fillRect(0, 0, size, size);

  const stoneColors = ['#66625b', '#56524b', '#767066', '#4a4742', '#6b6557', '#5a5f50'];
  const rows = 10;
  const rowH = size / rows;
  for (let r = 0; r < rows; r++) {
    let x = (r % 2) * -28;
    while (x < size) {
      const w = 44 + Math.floor(rand() * 52);
      const h = rowH - 5;
      const col = stoneColors[Math.floor(rand() * stoneColors.length)];
      ctx.fillStyle = col;
      ctx.fillRect(x + 2, r * rowH + 2, w - 4, h);
      // Slight wet moss streak
      if (rand() < 0.25) {
        ctx.fillStyle = 'rgba(54, 72, 42, 0.35)';
        ctx.fillRect(x + 2, r * rowH + 2, w - 4, h * 0.45);
      }
      const bv = 140 + Math.floor(rand() * 80);
      bCtx.fillStyle = `rgb(${bv},${bv},${bv})`;
      bCtx.fillRect(x + 2, r * rowH + 2, w - 4, h);
      x += w;
    }
  }

  const map = new THREE.CanvasTexture(c);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = maxAnisotropy;
  map.colorSpace = THREE.SRGBColorSpace;

  const bumpMap = new THREE.CanvasTexture(bc);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.anisotropy = maxAnisotropy;
  bumpMap.colorSpace = THREE.NoColorSpace;
  return { map, bumpMap };
}

function createPortalSignTexture(title: string, subtitle: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 192;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#153f34';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.strokeStyle = '#f2ede0';
  ctx.lineWidth = 10;
  ctx.strokeRect(10, 10, c.width - 20, c.height - 20);
  ctx.fillStyle = '#f7f5ef';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '800 72px "Barlow Condensed", Arial, sans-serif';
  ctx.fillText(title, c.width / 2, 74);
  ctx.fillStyle = '#f2b705';
  ctx.font = '700 32px "JetBrains Mono", monospace';
  ctx.fillText(subtitle, c.width / 2, 140);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

interface RoadChunk {
  index: number;
  group: THREE.Group;
  geos: THREE.BufferGeometry[];
  dispose(): void;
}

export function buildRoadMesh(
  track: TrackSpline,
  maxAnisotropy: number,
  guardrail: GuardrailAssets,
  tunnelAsset: TunnelAssets | null = null
): RoadAssets {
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
  const stoneWallTex = createStoneWallTextures(maxAnisotropy);
  const portalTexSouth = createPortalSignTexture('ATAL TUNNEL · SOUTH PORTAL', '1.5 KM · SWITCH ON HEADLIGHTS');
  const portalTexNorth = createPortalSignTexture('ATAL TUNNEL · NORTH PORTAL', 'SNOW SUNRISE · 2.0 KM TO FINISH');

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

  asphaltMaterial.customProgramCacheKey = () => 'manali-road-pbr-12km-v2';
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
          vec2 rdW = mod(vRoadWorldPos.xz, 256.0);
          float rdAntiTile = smoothstep(0.30, 0.70, rdFbm(rdW * 0.14));
          vec2 rdUvB = vMapUv * 0.63 + vec2(3.17, 5.41);
          vec4 rdTexA = texture2D(map, vMapUv);
          vec4 rdTexB = texture2D(map, rdUvB);
          vec4 sampledDiffuseColor = mix(rdTexA, rdTexB, rdAntiTile);

          float laneU = vRoadMeta.x;
          float curveS = vRoadMeta.y;
          float wetZone = vRoadMeta.z;

          float trL = exp(-pow((laneU - 0.22) / 0.065, 2.0)) + exp(-pow((laneU - 0.36) / 0.065, 2.0));
          float trR = exp(-pow((laneU - 0.64) / 0.065, 2.0)) + exp(-pow((laneU - 0.78) / 0.065, 2.0));
          float rdTracks = clamp(trL + trR, 0.0, 1.0);

          float rdPNoise = rdFbm(rdW * 0.22 + vec2(2.3, -4.1));
          float rdPuddle = smoothstep(0.60 - wetZone * 0.12 - rdTracks * 0.06, 0.72 - wetZone * 0.10, rdPNoise);
          rdPuddle *= uWetness;

          float rdEdgeWarp = (rdFbm(rdW * 0.65 + vec2(5.1, 1.7)) - 0.5) * 0.065;
          float edgeDist = min(laneU, 1.0 - laneU);
          float rdMudMask = 1.0 - smoothstep(0.015, 0.095, edgeDist + rdEdgeWarp);

          float rdPaintWear = smoothstep(0.26, 0.62, rdFbm(vec2(laneU * 18.0, mod(curveS, 260.0) * 0.55)));
          float centerDash = smoothstep(0.018, 0.010, abs(laneU - 0.5)) * step(mod(curveS, 6.5), 2.75);
          float edgeLine = (smoothstep(0.016, 0.008, abs(laneU - 0.072)) + smoothstep(0.016, 0.008, abs(laneU - 0.928))) * (1.0 - rdMudMask);
          float yellowAlpha = centerDash * rdPaintWear * 0.78;
          float whiteAlpha = clamp(edgeLine, 0.0, 1.0) * rdPaintWear * 0.66;

          sampledDiffuseColor.rgb *= mix(1.0, 0.78, rdTracks * 0.65 + wetZone * 0.22);
          sampledDiffuseColor.rgb = mix(sampledDiffuseColor.rgb, vec3(0.76, 0.52, 0.06), yellowAlpha);
          sampledDiffuseColor.rgb = mix(sampledDiffuseColor.rgb, vec3(0.76, 0.78, 0.74), whiteAlpha);
          sampledDiffuseColor.rgb *= mix(1.0, 0.56, rdPuddle);
          sampledDiffuseColor.rgb = mix(sampledDiffuseColor.rgb, vec3(0.032, 0.038, 0.024), rdMudMask);

          diffuseColor *= sampledDiffuseColor;
        #endif`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `float roughnessFactor = roughness;
        #ifdef USE_ROUGHNESSMAP
          vec2 rdWR = mod(vRoadWorldPos.xz, 256.0);
          float rdRoughTile = smoothstep(0.30, 0.70, rdFbm(rdWR * 0.14));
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
          float rPNoise = rdFbm(rdWR * 0.22 + vec2(2.3, -4.1));
          float rPuddle = smoothstep(0.60 - rWetZone * 0.12 - rTr * 0.06, 0.72 - rWetZone * 0.10, rPNoise) * uWetness;
          float rEdgeWarp = (rdFbm(rdWR * 0.65 + vec2(5.1, 1.7)) - 0.5) * 0.065;
          float rMud = 1.0 - smoothstep(0.015, 0.095, min(rLaneU, 1.0 - rLaneU) + rEdgeWarp);

          roughnessFactor = mix(roughnessFactor, roughnessFactor * 0.78, rTr * uWetness);
          roughnessFactor = mix(roughnessFactor, 0.94, rMud);
          roughnessFactor = mix(roughnessFactor, 0.08, rPuddle * (1.0 - rMud));
        #endif`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#ifdef USE_NORMALMAP_TANGENTSPACE
          vec2 rdWN = mod(vRoadWorldPos.xz, 256.0);
          float rdNrmTile = smoothstep(0.30, 0.70, rdFbm(rdWN * 0.14));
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
          float nPNoise = rdFbm(rdWN * 0.22 + vec2(2.3, -4.1));
          float nPuddle = smoothstep(0.60 - nWetZone * 0.12 - nTr * 0.06, 0.72 - nWetZone * 0.10, nPNoise) * uWetness;
          normal = normalize(mix(normal, vNormal, nPuddle * 0.90));
        #endif`
      );
  };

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
  shoulderMaterial.customProgramCacheKey = () => 'manali-mud-shoulder-12km-v2';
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
        float shN = shFbm(mod(vShWorldPos.xz, 256.0) * 0.75);
        diffuseColor.a *= clamp(smoothstep(0.05, 0.85, vShFade + (shN - 0.5) * 0.36), 0.0, 1.0);`
      );
  };

  const stoneMat = new THREE.MeshStandardMaterial({
    color: 0xd8d4ca,
    map: stoneWallTex.map,
    bumpMap: stoneWallTex.bumpMap,
    bumpScale: 0.08,
    roughness: 0.92,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });

  const bridgeConcreteMat = new THREE.MeshStandardMaterial({
    color: 0x767a7e,
    roughness: 0.88,
    metalness: 0.05,
    side: THREE.DoubleSide,
  });

  const tunnelMat = new THREE.MeshStandardMaterial({
    color: 0x3b4045,
    roughness: 0.85,
    metalness: 0.08,
    side: THREE.BackSide,
  });

  const tunnelPortalMat = new THREE.MeshStandardMaterial({
    color: 0x5c6063,
    roughness: 0.86,
    metalness: 0.05,
  });

  const tunnelLampMat = new THREE.MeshBasicMaterial({
    color: 0xffebb8,
  });

  const portalSignMatS = new THREE.MeshBasicMaterial({ map: portalTexSouth });
  const portalSignMatN = new THREE.MeshBasicMaterial({ map: portalTexNorth });

  const samples = track.samples;
  const minS = samples[0].s;
  const maxS = samples[samples.length - 1].s;
  const minChunk = Math.floor(minS / CHUNK_LENGTH_M);
  const maxChunk = Math.floor(maxS / CHUNK_LENGTH_M);

  // Reusable builders temporaries
  const tmpPos = new THREE.Vector3();
  const tmpMat4 = new THREE.Matrix4();
  const tmpQuat = new THREE.Quaternion();
  const tmpBasis = new THREE.Matrix4();
  const tmpX = new THREE.Vector3();
  const tmpY = new THREE.Vector3();
  const tmpZ = new THREE.Vector3();
  const tmpScale = new THREE.Vector3(1, 1, 1);

  // Map chunk index -> slice of sample indices [startIdx..endIdx] (inclusive with seam overlap)
  const chunkSampleBounds = new Map<number, [number, number]>();
  for (let c = minChunk; c <= maxChunk; c++) {
    const s0 = c * CHUNK_LENGTH_M;
    const s1 = s0 + CHUNK_LENGTH_M;
    let iStart = -1;
    let iEnd = -1;
    for (let i = 0; i < samples.length; i++) {
      const s = samples[i].s;
      if (s >= s0 - 2.5 && iStart < 0) iStart = i;
      if (s <= s1 + 2.5) iEnd = i;
    }
    if (iStart >= 0 && iEnd > iStart) {
      chunkSampleBounds.set(c, [iStart, iEnd]);
    }
  }

  const buildChunk = (chunkIdx: number): RoadChunk | null => {
    const bounds = chunkSampleBounds.get(chunkIdx);
    if (!bounds) return null;
    const [iStart, iEnd] = bounds;
    const chunkStartS = chunkIdx * CHUNK_LENGTH_M;
    const chunkEndS = chunkStartS + CHUNK_LENGTH_M;
    const origin = samples[Math.floor((iStart + iEnd) * 0.5)].pos;

    const cGroup = new THREE.Group();
    cGroup.name = `road-chunk-${chunkIdx}`;
    cGroup.position.copy(origin);
    const geos: THREE.BufferGeometry[] = [];

    const n = iEnd - iStart + 1;

    // 1. Asphalt ribbon (chunk-local positions, wrapped UVs)
    const cols = 3;
    const positions = new Float32Array(n * cols * 3);
    const normals = new Float32Array(n * cols * 3);
    const uvs = new Float32Array(n * cols * 2);
    const roadMeta = new Float32Array(n * cols * 3);
    const colors = new Float32Array(n * cols * 3);
    const indices: number[] = [];

    for (let k = 0; k < n; k++) {
      const s = samples[iStart + k];
      const halfRoad = s.roadWidth * 0.5;
      const vCoord = (s.s - chunkStartS) / 3.0;
      const lats = [halfRoad, 0, -halfRoad];
      const laneUs = [0.0, 0.5, 1.0];
      const yOffsets = [0.03, 0.055, 0.03];

      for (let c = 0; c < cols; c++) {
        const idx = k * cols + c;
        tmpPos
          .copy(s.pos)
          .addScaledVector(s.left, lats[c])
          .addScaledVector(s.up, yOffsets[c])
          .sub(origin);
        positions[idx * 3] = tmpPos.x;
        positions[idx * 3 + 1] = tmpPos.y;
        positions[idx * 3 + 2] = tmpPos.z;

        normals[idx * 3] = s.up.x;
        normals[idx * 3 + 1] = s.up.y;
        normals[idx * 3 + 2] = s.up.z;

        uvs[idx * 2] = lats[c] / 3.0;
        uvs[idx * 2 + 1] = vCoord;

        roadMeta[idx * 3] = laneUs[c];
        roadMeta[idx * 3 + 1] = ((s.s % 650) + 650) % 650;
        roadMeta[idx * 3 + 2] = s.isTunnel ? 0.0 : s.isWetZone ? 1.0 : 0.0;

        let r = 1.0;
        let g = 1.0;
        let b = 1.0;
        if (!s.isTunnel && s.snowFactor > 0.35 && c !== 1) {
          const frost = Math.min(0.45, (s.snowFactor - 0.35) * 0.55);
          r = r * (1 - frost) + 0.90 * frost;
          g = g * (1 - frost) + 0.94 * frost;
          b = b * (1 - frost) + 1.0 * frost;
        }
        colors[idx * 3] = r;
        colors[idx * 3 + 1] = g;
        colors[idx * 3 + 2] = b;
      }

      if (k < n - 1) {
        for (let c = 0; c < cols - 1; c++) {
          const a = k * cols + c;
          const b = a + 1;
          const d = (k + 1) * cols + c;
          const e = d + 1;
          indices.push(a, b, d, b, e, d);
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
    geos.push(roadGeo);

    const roadMesh = new THREE.Mesh(roadGeo, asphaltMaterial);
    roadMesh.receiveShadow = true;
    cGroup.add(roadMesh);

    // 2. Mud + stones shoulders (skip inside tunnel & on bridge decks)
    const buildShoulderSide = (side: 1 | -1) => {
      const sCols = 4;
      const shPos = new Float32Array(n * sCols * 3);
      const shUv = new Float32Array(n * sCols * 2);
      const shFade = new Float32Array(n * sCols);
      const shCol = new Float32Array(n * sCols * 3);
      const shIdx: number[] = [];

      for (let k = 0; k < n; k++) {
        const s = samples[iStart + k];
        const halfRoad = s.roadWidth * 0.5;
        const outerFlat = halfRoad + s.shoulderWidth;
        const outerSkirt = outerFlat + 1.65;
        const vCoord = (s.s - chunkStartS) / 3.0;
        const stationMask = side === -1 ? smoothstep01(10.5, 14.5, s.s) : 1.0;
        const structMask = s.isBridge || s.isTunnel ? 0.0 : 1.0;

        const lats =
          side === 1
            ? [outerSkirt, outerFlat, halfRoad + 0.08, halfRoad - 0.24]
            : [-(halfRoad - 0.24), -(halfRoad + 0.08), -outerFlat, -outerSkirt];
        const yOffsets =
          side === 1 ? [-0.34, -0.07, 0.02, 0.032] : [0.032, 0.02, -0.07, -0.34];
        const fades = side === 1 ? [0.0, 0.82, 0.96, 0.0] : [0.0, 0.96, 0.82, 0.0];

        for (let c = 0; c < sCols; c++) {
          const idx = k * sCols + c;
          tmpPos
            .copy(s.pos)
            .addScaledVector(s.left, lats[c])
            .addScaledVector(s.up, yOffsets[c])
            .sub(origin);
          shPos[idx * 3] = tmpPos.x;
          shPos[idx * 3 + 1] = tmpPos.y;
          shPos[idx * 3 + 2] = tmpPos.z;
          shUv[idx * 2] = lats[c] / 3.0;
          shUv[idx * 2 + 1] = vCoord;
          shFade[idx] = fades[c] * stationMask * structMask;

          const sf = s.snowFactor * 0.85;
          shCol[idx * 3] = 1.0 * (1 - sf) + 0.96 * sf;
          shCol[idx * 3 + 1] = 1.0 * (1 - sf) + 0.98 * sf;
          shCol[idx * 3 + 2] = 1.0 * (1 - sf) + 1.02 * sf;
        }
        if (k < n - 1) {
          for (let c = 0; c < sCols - 1; c++) {
            const a = k * sCols + c;
            const b = a + 1;
            const d = (k + 1) * sCols + c;
            const e = d + 1;
            shIdx.push(a, b, d, b, e, d);
          }
        }
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(shPos, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(shUv, 2));
      geo.setAttribute('aShoulderFade', new THREE.BufferAttribute(shFade, 1));
      geo.setAttribute('color', new THREE.BufferAttribute(shCol, 3));
      geo.setIndex(shIdx);
      geo.computeVertexNormals();
      geos.push(geo);

      const m = new THREE.Mesh(geo, shoulderMaterial);
      m.receiveShadow = true;
      cGroup.add(m);
    };
    buildShoulderSide(1);
    buildShoulderSide(-1);

    // 3. GLB Guardrails (InstancedMesh, every railLengthM along road-facing plane)
    const railMatrices: THREE.Matrix4[] = [];
    const termMatrices: THREE.Matrix4[] = [];
    const railStep = guardrail.railLengthM;

    const addGuardrailSide = (side: 1 | -1) => {
      const hasRail = (s: (typeof samples)[number]) =>
        !s.isTunnel && (side === 1 ? s.guardrailLeft : s.guardrailRight);

      let prevActive = false;
      for (let sPos = Math.max(minS, chunkStartS); sPos < Math.min(maxS, chunkEndS); sPos += railStep) {
        const s = track.getSampleAtS(sPos);
        const sNext = track.getSampleAtS(Math.min(maxS, sPos + railStep));
        const active = hasRail(s);
        if (!active) {
          if (prevActive) {
            // End terminal cap
            const lat = side * (s.roadWidth * 0.5 + 0.62);
            tmpZ.copy(s.tangent).normalize();
            tmpY.set(0, 1, 0);
            tmpX.crossVectors(tmpY, tmpZ).normalize();
            if (side === 1) {
              tmpX.negate();
              tmpZ.negate();
            }
            tmpBasis.makeBasis(tmpX, tmpY, tmpZ);
            tmpQuat.setFromRotationMatrix(tmpBasis);
            tmpPos.copy(s.pos).addScaledVector(s.left, lat).sub(origin);
            tmpPos.y -= 0.04;
            const m = new THREE.Matrix4();
            m.compose(tmpPos, tmpQuat, tmpScale);
            termMatrices.push(m);
          }
          prevActive = false;
          continue;
        }

        const lat = side * (s.roadWidth * 0.5 + 0.62);
        const latNext = side * (sNext.roadWidth * 0.5 + 0.62);
        const p0x = s.pos.x + s.left.x * lat;
        const p0y = s.pos.y + s.left.y * lat - 0.04;
        const p0z = s.pos.z + s.left.z * lat;
        const p1x = sNext.pos.x + sNext.left.x * latNext;
        const p1y = sNext.pos.y + sNext.left.y * latNext - 0.04;
        const p1z = sNext.pos.z + sNext.left.z * latNext;

        tmpZ.set(p1x - p0x, p1y - p0y, p1z - p0z);
        const segLen = tmpZ.length();
        if (segLen < 0.2) continue;
        tmpZ.divideScalar(segLen);
        tmpY.set(0, 1, 0);
        tmpX.crossVectors(tmpY, tmpZ).normalize();
        tmpY.crossVectors(tmpZ, tmpX).normalize();

        if (side === 1) {
          // Flip so road-facing face points right (-left = toward road centerline)
          tmpX.negate();
          tmpZ.negate();
          tmpPos.set(p1x - origin.x, p1y - origin.y, p1z - origin.z);
        } else {
          tmpPos.set(p0x - origin.x, p0y - origin.y, p0z - origin.z);
        }

        tmpBasis.makeBasis(tmpX, tmpY, tmpZ);
        tmpQuat.setFromRotationMatrix(tmpBasis);
        const sc = new THREE.Vector3(1, 1, Math.min(1.18, segLen / railStep));
        const m = new THREE.Matrix4();
        m.compose(tmpPos, tmpQuat, sc);
        railMatrices.push(m);

        if (!prevActive && s.index > 0 && !hasRail(samples[Math.max(0, s.index - 2)])) {
          const tm = new THREE.Matrix4();
          tmpPos.set(p0x - origin.x, p0y - origin.y, p0z - origin.z);
          if (side === -1) {
            tmpX.negate();
            tmpZ.negate();
            tmpBasis.makeBasis(tmpX, tmpY, tmpZ);
            tmpQuat.setFromRotationMatrix(tmpBasis);
          }
          tm.compose(tmpPos, tmpQuat, tmpScale);
          termMatrices.push(tm);
        }
        prevActive = true;
      }
    };
    addGuardrailSide(1);
    addGuardrailSide(-1);

    if (railMatrices.length > 0) {
      const railInst = new THREE.InstancedMesh(guardrail.railGeo, guardrail.material, railMatrices.length);
      railInst.castShadow = true;
      railInst.receiveShadow = true;
      for (let i = 0; i < railMatrices.length; i++) {
        railInst.setMatrixAt(i, railMatrices[i]);
      }
      railInst.instanceMatrix.needsUpdate = true;
      cGroup.add(railInst);
    }
    if (termMatrices.length > 0) {
      const termInst = new THREE.InstancedMesh(guardrail.terminalGeo, guardrail.material, termMatrices.length);
      termInst.castShadow = true;
      termInst.receiveShadow = true;
      for (let i = 0; i < termMatrices.length; i++) {
        termInst.setMatrixAt(i, termMatrices[i]);
      }
      termInst.instanceMatrix.needsUpdate = true;
      cGroup.add(termInst);
    }

    // 4. Stone Retaining Walls on cliff cuts
    const buildRetainingWall = (side: 1 | -1) => {
      const wPos: number[] = [];
      const wUv: number[] = [];
      const wIdx: number[] = [];
      let prevV = -1;
      for (let k = 0; k < n; k++) {
        const s = samples[iStart + k];
        if (s.isTunnel || s.isBridge || s.retainingWallSide !== side) {
          prevV = -1;
          continue;
        }
        const latBase = side * (s.roadWidth * 0.5 + s.shoulderWidth + 0.35);
        const latTop = side * (s.roadWidth * 0.5 + s.shoulderWidth + 1.45);
        const curV = wPos.length / 3;
        tmpPos.copy(s.pos).addScaledVector(s.left, latBase).sub(origin);
        wPos.push(tmpPos.x, tmpPos.y - 0.8, tmpPos.z);
        tmpPos.copy(s.pos).addScaledVector(s.left, latTop).sub(origin);
        wPos.push(tmpPos.x, tmpPos.y + 4.8, tmpPos.z);

        const u = (s.s - chunkStartS) / 4.5;
        wUv.push(u, 0, u, 1.4);
        if (prevV >= 0) {
          wIdx.push(prevV, prevV + 1, curV, prevV + 1, curV + 1, curV);
        }
        prevV = curV;
      }
      if (wIdx.length > 0) {
        const wGeo = new THREE.BufferGeometry();
        wGeo.setAttribute('position', new THREE.Float32BufferAttribute(wPos, 3));
        wGeo.setAttribute('uv', new THREE.Float32BufferAttribute(wUv, 2));
        wGeo.setIndex(wIdx);
        wGeo.computeVertexNormals();
        geos.push(wGeo);
        const wallMesh = new THREE.Mesh(wGeo, stoneMat);
        wallMesh.receiveShadow = true;
        cGroup.add(wallMesh);
      }
    };
    buildRetainingWall(1);
    buildRetainingWall(-1);

    // 5. Beas River Bridge deck underside, curbs, piers & turquoise river water
    let hasBridge = false;
    const bPos: number[] = [];
    const bIdx: number[] = [];
    const curbPos: number[] = [];
    const curbIdx: number[] = [];
    let prevB = -1;
    let prevC = -1;
    const piers: THREE.Vector3[] = [];
    let lastPierS = -999;

    for (let k = 0; k < n; k++) {
      const s = samples[iStart + k];
      if (!s.isBridge) {
        prevB = -1;
        prevC = -1;
        continue;
      }
      hasBridge = true;
      const hw = s.roadWidth * 0.5 + 0.85;
      const curB = bPos.length / 3;
      // Box underside deck
      tmpPos.copy(s.pos).addScaledVector(s.left, hw).sub(origin);
      bPos.push(tmpPos.x, tmpPos.y - 0.05, tmpPos.z);
      bPos.push(tmpPos.x, tmpPos.y - 1.4, tmpPos.z);
      tmpPos.copy(s.pos).addScaledVector(s.left, -hw).sub(origin);
      bPos.push(tmpPos.x, tmpPos.y - 1.4, tmpPos.z);
      bPos.push(tmpPos.x, tmpPos.y - 0.05, tmpPos.z);
      if (prevB >= 0) {
        for (let f = 0; f < 3; f++) {
          bIdx.push(prevB + f, prevB + f + 1, curB + f, prevB + f + 1, curB + f + 1, curB + f);
        }
      }
      prevB = curB;

      // Side concrete parapets
      const ch = s.roadWidth * 0.5 + 0.65;
      const curC = curbPos.length / 3;
      tmpPos.copy(s.pos).addScaledVector(s.left, ch).sub(origin);
      curbPos.push(tmpPos.x, tmpPos.y, tmpPos.z, tmpPos.x, tmpPos.y + 0.65, tmpPos.z);
      tmpPos.copy(s.pos).addScaledVector(s.left, -ch).sub(origin);
      curbPos.push(tmpPos.x, tmpPos.y, tmpPos.z, tmpPos.x, tmpPos.y + 0.65, tmpPos.z);
      if (prevC >= 0) {
        curbIdx.push(prevC, prevC + 1, curC, prevC + 1, curC + 1, curC);
        curbIdx.push(prevC + 2, curC + 2, prevC + 3, prevC + 3, curC + 2, curC + 3);
      }
      prevC = curC;

      if (s.s - lastPierS >= 36) {
        lastPierS = s.s;
        piers.push(s.pos.clone().sub(origin));
      }
    }

    if (hasBridge && bIdx.length > 0) {
      const bGeo = new THREE.BufferGeometry();
      bGeo.setAttribute('position', new THREE.Float32BufferAttribute(bPos, 3));
      bGeo.setIndex(bIdx);
      bGeo.computeVertexNormals();
      geos.push(bGeo);
      cGroup.add(new THREE.Mesh(bGeo, bridgeConcreteMat));

      const cGeo = new THREE.BufferGeometry();
      cGeo.setAttribute('position', new THREE.Float32BufferAttribute(curbPos, 3));
      cGeo.setIndex(curbIdx);
      cGeo.computeVertexNormals();
      geos.push(cGeo);
      cGroup.add(new THREE.Mesh(cGeo, bridgeConcreteMat));

      if (piers.length > 0) {
        const pierGeo = new THREE.BoxGeometry(7.2, 26, 2.2);
        geos.push(pierGeo);
        const pierInst = new THREE.InstancedMesh(pierGeo, bridgeConcreteMat, piers.length);
        for (let i = 0; i < piers.length; i++) {
          tmpMat4.makeTranslation(piers[i].x, piers[i].y - 14.2, piers[i].z);
          pierInst.setMatrixAt(i, tmpMat4);
        }
        pierInst.instanceMatrix.needsUpdate = true;
        cGroup.add(pierInst);
      }
      // (Beas River water is rendered strictly from the foliage-kit GLB Water_Mesh in chunkScenery.ts)
    }

    // 6. Atal Tunnel GLB tiles (with procedural horseshoe fallback), ceiling light strips & portals
    const arcSegs = 12;
    const tHalfW = 5.4;
    const tWallH = 2.6;
    const tArchR = 5.4;
    const tPos: number[] = [];
    const tIdx: number[] = [];
    let prevT = -1;
    const lampMats: THREE.Matrix4[] = [];
    let lastLampS = -999;

    const useGlbTunnel = tunnelAsset !== null && track.tunnelRange.endS > track.tunnelRange.startS;
    if (useGlbTunnel) {
      const tStart = track.tunnelRange.startS;
      const tEnd = track.tunnelRange.endS;
      const segStart = Math.max(tStart, chunkStartS);
      const segEnd = Math.min(tEnd, chunkEndS);
      if (segEnd > segStart + 0.5) {
        const tileMats: THREE.Matrix4[] = [];
        const step = tunnelAsset.tileLengthM;
        const firstIdx = Math.floor((segStart - tStart) / step);
        const lastIdx = Math.ceil((segEnd - tStart) / step);
        const tmpTileScale = new THREE.Vector3(1, 1, 1);

        for (let ti = firstIdx; ti < lastIdx; ti++) {
          const s0 = tStart + ti * step;
          if (s0 < chunkStartS - 0.1 || s0 >= chunkEndS - 0.1 || s0 >= tEnd - 0.5) continue;
          const s1 = Math.min(s0 + step, tEnd);
          const span = s1 - s0;
          if (span < 1.0) continue;

          const p0 = track.getSampleAtS(s0);
          const p1 = track.getSampleAtS(s1);
          tmpPos.copy(p0.pos).sub(origin);
          tmpZ.subVectors(p1.pos, p0.pos);
          const chordLen = tmpZ.length();
          if (chordLen < 0.5) continue;
          tmpZ.divideScalar(chordLen);
          tmpY.set(0, 1, 0);
          tmpX.crossVectors(tmpY, tmpZ).normalize();
          tmpY.crossVectors(tmpZ, tmpX).normalize();
          tmpBasis.makeBasis(tmpX, tmpY, tmpZ);
          tmpQuat.setFromRotationMatrix(tmpBasis);
          tmpTileScale.set(1, 1, (chordLen + 0.35) / step);
          const m = new THREE.Matrix4();
          m.compose(tmpPos, tmpQuat, tmpTileScale);
          tileMats.push(m);
        }

        if (tileMats.length > 0) {
          const tunnelInst = new THREE.InstancedMesh(
            tunnelAsset.tunnelGeo,
            tunnelAsset.material,
            tileMats.length
          );
          for (let i = 0; i < tileMats.length; i++) {
            tunnelInst.setMatrixAt(i, tileMats[i]);
          }
          tunnelInst.instanceMatrix.needsUpdate = true;
          cGroup.add(tunnelInst);
        }
      }
    }

    for (let k = 0; k < n; k++) {
      const s = samples[iStart + k];
      if (!s.isTunnel) {
        prevT = -1;
        continue;
      }

      if (!useGlbTunnel) {
        const curT = tPos.length / 3;
        for (let a = 0; a <= arcSegs; a++) {
          const theta = (a / arcSegs) * Math.PI;
          const lat = Math.cos(theta) * tHalfW;
          const h = tWallH + Math.sin(theta) * tArchR * 0.68;
          tmpPos.copy(s.pos).addScaledVector(s.left, lat).sub(origin);
          tPos.push(tmpPos.x, tmpPos.y + h, tmpPos.z);
        }
        // Side walls down to -0.5 m
        tmpPos.copy(s.pos).addScaledVector(s.left, tHalfW).sub(origin);
        tPos.push(tmpPos.x, tmpPos.y - 0.5, tmpPos.z);
        tmpPos.copy(s.pos).addScaledVector(s.left, -tHalfW).sub(origin);
        tPos.push(tmpPos.x, tmpPos.y - 0.5, tmpPos.z);

        if (prevT >= 0) {
          for (let a = 0; a < arcSegs; a++) {
            tIdx.push(prevT + a, curT + a, prevT + a + 1, prevT + a + 1, curT + a, curT + a + 1);
          }
          // Left & right walls
          const lw = arcSegs + 1;
          const rw = arcSegs + 2;
          tIdx.push(prevT + lw, curT + lw, prevT, prevT, curT + lw, curT);
          tIdx.push(prevT + arcSegs, curT + arcSegs, prevT + rw, prevT + rw, curT + arcSegs, curT + rw);
        }
        prevT = curT;
      }

      if (s.s - lastLampS >= 22) {
        lastLampS = s.s;
        const m = new THREE.Matrix4();
        tmpPos.copy(s.pos).sub(origin);
        tmpPos.y += useGlbTunnel ? 5.95 : tWallH + tArchR * 0.64;
        tmpZ.copy(s.tangent).normalize();
        tmpY.set(0, 1, 0);
        tmpX.crossVectors(tmpY, tmpZ).normalize();
        tmpBasis.makeBasis(tmpX, tmpY, tmpZ);
        tmpQuat.setFromRotationMatrix(tmpBasis);
        m.compose(tmpPos, tmpQuat, tmpScale);
        lampMats.push(m);
      }
    }

    if (!useGlbTunnel && tIdx.length > 0) {
      const tGeo = new THREE.BufferGeometry();
      tGeo.setAttribute('position', new THREE.Float32BufferAttribute(tPos, 3));
      tGeo.setIndex(tIdx);
      tGeo.computeVertexNormals();
      geos.push(tGeo);
      cGroup.add(new THREE.Mesh(tGeo, tunnelMat));
    }

    if (lampMats.length > 0) {
      const lGeo = new THREE.BoxGeometry(2.6, 0.14, 0.9);
      geos.push(lGeo);
      const lampInst = new THREE.InstancedMesh(lGeo, tunnelLampMat, lampMats.length);
      for (let i = 0; i < lampMats.length; i++) lampInst.setMatrixAt(i, lampMats[i]);
      lampInst.instanceMatrix.needsUpdate = true;
      cGroup.add(lampInst);
    }

    // Tunnel South & North Portals
    const addPortal = (portalS: number, isNorth: boolean) => {
      if (portalS < chunkStartS || portalS > chunkEndS) return;
      const s = track.getSampleAtS(portalS);
      const pGroup = new THREE.Group();
      pGroup.position.copy(s.pos).sub(origin);
      pGroup.rotation.y = Math.atan2(s.tangent.x, s.tangent.z);

      const lintelGeo = new THREE.BoxGeometry(13.6, 3.2, 2.8);
      const pillarGeo = new THREE.BoxGeometry(2.2, 9.0, 2.8);
      const signGeo = new THREE.PlaneGeometry(9.6, 1.8);
      geos.push(lintelGeo, pillarGeo, signGeo);

      const lintel = new THREE.Mesh(lintelGeo, tunnelPortalMat);
      lintel.position.set(0, 7.6, 0);
      const pL = new THREE.Mesh(pillarGeo, tunnelPortalMat);
      pL.position.set(5.9, 4.2, 0);
      const pR = new THREE.Mesh(pillarGeo, tunnelPortalMat);
      pR.position.set(-5.9, 4.2, 0);
      const sign = new THREE.Mesh(signGeo, isNorth ? portalSignMatN : portalSignMatS);
      sign.position.set(0, 7.6, isNorth ? 1.44 : -1.44);
      if (!isNorth) sign.rotation.y = Math.PI;
      pGroup.add(lintel, pL, pR, sign);
      cGroup.add(pGroup);
    };
    if (track.tunnelRange.startS > 0) {
      addPortal(track.tunnelRange.startS, false);
      addPortal(track.tunnelRange.endS, true);
    }

    return {
      index: chunkIdx,
      group: cGroup,
      geos,
      dispose: () => {
        for (const g of geos) g.dispose();
      },
    };
  };

  const activeChunks = new Map<number, RoadChunk>();
  let lastCenterChunk = -99999;

  const update = (currentS: number, forceSync = false) => {
    const centerChunk = Math.floor(currentS / CHUNK_LENGTH_M);
    const keepMin = Math.max(minChunk, centerChunk - CHUNK_BEHIND);
    const keepMax = Math.min(maxChunk, centerChunk + CHUNK_AHEAD);

    if (forceSync || centerChunk !== lastCenterChunk) {
      lastCenterChunk = centerChunk;
      // Unload chunks behind/far ahead
      for (const [idx, chunk] of activeChunks) {
        if (idx < keepMin || idx > keepMax) {
          group.remove(chunk.group);
          chunk.dispose();
          activeChunks.delete(idx);
        }
      }
    }

    // Build all needed chunks immediately on forceSync, otherwise at most 1 per frame (zero stutter!)
    let builtCount = 0;
    for (let idx = keepMin; idx <= keepMax; idx++) {
      if (activeChunks.has(idx)) continue;
      const chunk = buildChunk(idx);
      if (chunk) {
        activeChunks.set(idx, chunk);
        group.add(chunk.group);
        builtCount++;
        if (!forceSync && builtCount >= 1) break;
      }
    }
  };

  const setWeather = (weather: WeatherPreset) => {
    if (weather === 'monsoon') {
      roadUniforms.uWetness.value = 1.0;
      roadUniforms.uBaseRough.value = 0.62;
      asphaltMaterial.envMapIntensity = 1.05;
    } else if (weather === 'night') {
      roadUniforms.uWetness.value = 0.52;
      roadUniforms.uBaseRough.value = 0.64;
      asphaltMaterial.envMapIntensity = 0.85;
    } else {
      roadUniforms.uWetness.value = 0.45;
      roadUniforms.uBaseRough.value = 0.74;
      asphaltMaterial.envMapIntensity = 0.9;
    }
  };

  setWeather('golden');
  update(0, true);

  const dispose = () => {
    for (const chunk of activeChunks.values()) {
      group.remove(chunk.group);
      chunk.dispose();
    }
    activeChunks.clear();
    map.dispose();
    normalMap.dispose();
    roughnessMap.dispose();
    asphaltMaterial.dispose();
    mudShoulder.map.dispose();
    mudShoulder.bumpMap.dispose();
    shoulderMaterial.dispose();
    stoneWallTex.map.dispose();
    stoneWallTex.bumpMap.dispose();
    stoneMat.dispose();
    bridgeConcreteMat.dispose();
    tunnelMat.dispose();
    tunnelPortalMat.dispose();
    tunnelLampMat.dispose();
    portalTexSouth.dispose();
    portalTexNorth.dispose();
    portalSignMatS.dispose();
    portalSignMatN.dispose();
  };

  return { group, asphaltMaterial, update, setWeather, dispose };
}
