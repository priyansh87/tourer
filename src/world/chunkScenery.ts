import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { TrackSpline } from '../track/spline';
import type { TerrainAssets } from '../track/terrain';
import { CHUNK_LENGTH_M } from '../track/roadMesh';
import {
  APARTMENT_COMPLEXES,
  ROAD_WATERFALL_STATIONS,
} from '../track/trackData';
import type { QualityPreset, WeatherPreset } from '../types';
import { GAS_STATION_CLEAR_ZONE, GAS_STATION_FORECOURT_PAD } from './gasStationConfig';

const CHUNK_BEHIND = 2;
const CHUNK_AHEAD = 5;
const MAX_ACTIVE_POINT_LIGHTS = 6;

function seededRand(seedInit: number): () => number {
  let s = seedInit >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function overlapsGasStation(x: number, z: number, radius: number): boolean {
  return (
    x + radius >= GAS_STATION_CLEAR_ZONE.minX &&
    x - radius <= GAS_STATION_CLEAR_ZONE.maxX &&
    z + radius >= GAS_STATION_CLEAR_ZONE.minZ &&
    z - radius <= GAS_STATION_CLEAR_ZONE.maxZ
  );
}

interface TreeProto {
  barkGeo: THREE.BufferGeometry;
  leavesGeo: THREE.BufferGeometry;
  radius: number;
}

interface BuildingPart {
  geo: THREE.BufferGeometry;
  mat: THREE.MeshStandardMaterial;
}

export interface WorldSceneryAssets {
  streetLightGeo: THREE.BufferGeometry;
  streetLightMat: THREE.MeshStandardMaterial;
  lampHeadLocal: THREE.Vector3;
  oldApartmentParts: BuildingPart[];
  oldApartmentGlassMats: THREE.MeshStandardMaterial[];
  resortApartmentParts: BuildingPart[];
  trees: TreeProto[];
  barkMat: THREE.MeshStandardMaterial;
  leavesMat: THREE.MeshStandardMaterial;
  grassDenseGeo: THREE.BufferGeometry;
  grassSmallGeo: THREE.BufferGeometry;
  grassMat: THREE.MeshStandardMaterial;
  waterGeo: THREE.BufferGeometry | null;
  waterMat: THREE.MeshStandardMaterial | null;
  dispose(): void;
}

export interface ChunkScenery {
  group: THREE.Group;
  update(time: number, currentS: number, focusPos: THREE.Vector3, forceSync?: boolean): void;
  setWeather(weather: WeatherPreset): void;
  setQuality(quality: QualityPreset): void;
  getPlacementStats(): {
    streetLights: number;
    apartments: number;
    trees: number;
    grass: number;
    waterfalls: number;
    waterTiles: number;
  };
  dispose(): void;
}

function mergeNormalizedParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  if (parts.length === 0) return new THREE.BoxGeometry(1, 1, 1);
  const cleaned = parts.map((raw) => {
    const g = raw.index ? raw.toNonIndexed() : raw.clone();
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    if (!g.getAttribute('uv')) {
      const count = g.getAttribute('position').count;
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    // Strip mismatched optional attributes before merging
    for (const key of Object.keys(g.attributes)) {
      if (key !== 'position' && key !== 'normal' && key !== 'uv') {
        g.deleteAttribute(key);
      }
    }
    return g;
  });
  if (cleaned.length === 1) return cleaned[0];
  const merged = mergeGeometries(cleaned, false);
  for (const c of cleaned) c.dispose();
  return merged ?? new THREE.BoxGeometry(1, 1, 1);
}

function tuneLoadedMaterial(mat: THREE.Material, maxAnisotropy: number): THREE.MeshStandardMaterial {
  if (mat instanceof THREE.MeshStandardMaterial) {
    const m = mat.clone();
    if (m.map) {
      m.map.anisotropy = maxAnisotropy;
      m.map.colorSpace = THREE.SRGBColorSpace;
    }
    if (m.normalMap) m.normalMap.anisotropy = maxAnisotropy;
    if (m.roughnessMap) m.roughnessMap.anisotropy = maxAnisotropy;
    if (m.metalnessMap) m.metalnessMap.anisotropy = maxAnisotropy;
    return m;
  }
  return new THREE.MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.8 });
}

function loadGltf(loader: GLTFLoader, url: string, onPct?: (pct: number) => void): Promise<THREE.Group> {
  return new Promise((resolve, reject) => {
    loader.load(
      url,
      (gltf) => {
        if (onPct) onPct(100);
        resolve(gltf.scene);
      },
      (evt) => {
        if (onPct && evt.total > 0) onPct((evt.loaded / evt.total) * 100);
      },
      reject
    );
  });
}

function normalizePartsToHeight(parts: BuildingPart[], targetHeight: number): void {
  const box = new THREE.Box3();
  const tmp = new THREE.Box3();
  for (let i = 0; i < parts.length; i++) {
    const g = parts[i].geo;
    g.computeBoundingBox();
    const bb = g.boundingBox;
    if (bb) {
      tmp.copy(bb);
      box.union(tmp);
    }
  }
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);
  const scale = size.y > 0.01 ? targetHeight / size.y : 1;
  const mat = new THREE.Matrix4().compose(
    new THREE.Vector3(-center.x * scale, -box.min.y * scale, -center.z * scale),
    new THREE.Quaternion(),
    new THREE.Vector3(scale, scale, scale)
  );
  for (let i = 0; i < parts.length; i++) {
    parts[i].geo.applyMatrix4(mat);
    parts[i].geo.computeBoundingBox();
    parts[i].geo.computeBoundingSphere();
  }
}

export async function loadWorldSceneryAssets(
  maxAnisotropy: number,
  onProgress?: (pct: number) => void
): Promise<WorldSceneryAssets> {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const base = import.meta.env.BASE_URL;

  const progress = [0, 0, 0, 0];
  const updatePct = (i: number, p: number) => {
    progress[i] = p;
    if (onProgress) onProgress((progress[0] + progress[1] + progress[2] + progress[3]) * 0.25);
  };

  const [lightScene, oldAptScene, resortScene, foliageScene] = await Promise.all([
    loadGltf(loader, `${base}models/street-light.glb`, (p) => updatePct(0, p)),
    loadGltf(loader, `${base}models/apartment-old.glb`, (p) => updatePct(1, p)),
    loadGltf(loader, `${base}models/apartment-resort.glb`, (p) => updatePct(2, p)),
    loadGltf(loader, `${base}models/foliage-kit.glb`, (p) => updatePct(3, p)),
  ]);

  // 1. Street light: bake world transform, scale to 6.8 m tall, base at y=0, arm pointing +X
  lightScene.updateMatrixWorld(true);
  const lightParts: THREE.BufferGeometry[] = [];
  let streetLightMat = new THREE.MeshStandardMaterial({
    color: 0x3a4046,
    roughness: 0.55,
    metalness: 0.65,
  });
  lightScene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const g = obj.geometry.clone();
    g.applyMatrix4(obj.matrixWorld);
    lightParts.push(g);
    if (obj.material) streetLightMat = tuneLoadedMaterial(obj.material as THREE.Material, maxAnisotropy);
  });
  const streetLightGeo = mergeNormalizedParts(lightParts);
  for (const g of lightParts) g.dispose();
  streetLightGeo.computeBoundingBox();
  const lb = streetLightGeo.boundingBox!;
  const lSize = new THREE.Vector3();
  lb.getSize(lSize);
  // Orient arm along +X if it spans Z more than X
  if (lSize.z > lSize.x) {
    streetLightGeo.rotateY(Math.PI / 2);
    streetLightGeo.computeBoundingBox();
  }
  const lb2 = streetLightGeo.boundingBox!;
  const lSize2 = new THREE.Vector3();
  lb2.getSize(lSize2);
  const lScale = lSize2.y > 0.01 ? 6.8 / lSize2.y : 1;
  streetLightGeo.translate(-lb2.min.x - lSize2.x * 0.25, -lb2.min.y, -(lb2.min.z + lb2.max.z) * 0.5);
  streetLightGeo.scale(lScale, lScale, lScale);
  streetLightGeo.computeBoundingBox();
  const lFinal = streetLightGeo.boundingBox!;
  // Flip if overhang happens to extend toward -X so arm always aims toward +X
  if (Math.abs(lFinal.min.x) > Math.abs(lFinal.max.x)) {
    streetLightGeo.rotateY(Math.PI);
    streetLightGeo.computeBoundingBox();
  }
  const lHeadBox = streetLightGeo.boundingBox!;
  const lampHeadLocal = new THREE.Vector3(lHeadBox.max.x * 0.80, lHeadBox.max.y * 0.94, 0);

  // 2. Old apartment (group by material name so draw calls stay low & Glass glows at night)
  oldAptScene.updateMatrixWorld(true);
  const oldByMat = new Map<string, { mat: THREE.MeshStandardMaterial; geos: THREE.BufferGeometry[] }>();
  const oldApartmentGlassMats: THREE.MeshStandardMaterial[] = [];
  oldAptScene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const rawMat = obj.material as THREE.Material;
    const key = rawMat?.name || 'default';
    let entry = oldByMat.get(key);
    if (!entry) {
      const m = tuneLoadedMaterial(rawMat, maxAnisotropy);
      m.side = THREE.DoubleSide;
      if (/glass/i.test(key)) {
        m.roughness = 0.25;
        m.metalness = 0.4;
        m.emissive = new THREE.Color(0xffbd5c);
        m.emissiveIntensity = 0;
        oldApartmentGlassMats.push(m);
      }
      entry = { mat: m, geos: [] };
      oldByMat.set(key, entry);
    }
    const g = obj.geometry.clone();
    g.applyMatrix4(obj.matrixWorld);
    entry.geos.push(g);
  });
  const oldApartmentParts: BuildingPart[] = [];
  for (const entry of oldByMat.values()) {
    const merged = mergeNormalizedParts(entry.geos);
    for (const g of entry.geos) g.dispose();
    oldApartmentParts.push({ geo: merged, mat: entry.mat });
  }
  normalizePartsToHeight(oldApartmentParts, 18.5);

  // 3. Resort apartment (Country Club building)
  resortScene.updateMatrixWorld(true);
  const resortApartmentParts: BuildingPart[] = [];
  resortScene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const m = tuneLoadedMaterial(obj.material as THREE.Material, maxAnisotropy);
    m.side = THREE.DoubleSide;
    const g = obj.geometry.clone();
    g.applyMatrix4(obj.matrixWorld);
    resortApartmentParts.push({ geo: g, mat: m });
  });
  normalizePartsToHeight(resortApartmentParts, 13.5);

  // 4. Low-poly foliage kit (3 complete trees + dense & small grass clumps)
  foliageScene.updateMatrixWorld(true);
  let barkMat = new THREE.MeshStandardMaterial({ color: 0x4b382a, roughness: 0.94 });
  let leavesMat = new THREE.MeshStandardMaterial({
    color: 0x3f6434,
    roughness: 0.88,
    alphaTest: 0.42,
    side: THREE.DoubleSide,
  });
  let grassMat = new THREE.MeshStandardMaterial({
    color: 0x5c7d3c,
    roughness: 0.90,
    alphaTest: 0.40,
    side: THREE.DoubleSide,
  });

  const findProtoNode = (name: string): THREE.Object3D | null => {
    let found: THREE.Object3D | null = null;
    foliageScene.traverse((o) => {
      if (!found && o.name === name) found = o;
    });
    return found;
  };

  const trees: TreeProto[] = [];
  const treeHeights = [13.5, 11.8, 15.2, 12.6, 16.5];
  for (let i = 0; i < treeHeights.length; i++) {
    const tNode = findProtoNode(`Tree_${i}`);
    if (!tNode) continue;
    tNode.updateMatrixWorld(true);
    const invRoot = new THREE.Matrix4().copy(tNode.matrixWorld).invert();
    const barkGeos: THREE.BufferGeometry[] = [];
    const leafGeos: THREE.BufferGeometry[] = [];
    tNode.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const g = obj.geometry.clone();
      g.applyMatrix4(obj.matrixWorld);
      g.applyMatrix4(invRoot);
      const matName = (obj.material as THREE.Material)?.name ?? '';
      if (/leave/i.test(matName)) {
        leafGeos.push(g);
        if (i === 0) {
          const lm = tuneLoadedMaterial(obj.material as THREE.Material, maxAnisotropy);
          lm.alphaTest = 0.38;
          lm.transparent = false;
          lm.side = THREE.DoubleSide;
          lm.depthWrite = true;
          leavesMat = lm;
        }
      } else {
        barkGeos.push(g);
        if (i === 0) {
          barkMat = tuneLoadedMaterial(obj.material as THREE.Material, maxAnisotropy);
        }
      }
    });
    const barkGeo = mergeNormalizedParts(barkGeos);
    const leavesGeo = mergeNormalizedParts(leafGeos);
    for (const g of barkGeos) g.dispose();
    for (const g of leafGeos) g.dispose();

    const tb = new THREE.Box3();
    barkGeo.computeBoundingBox();
    leavesGeo.computeBoundingBox();
    if (barkGeo.boundingBox) tb.union(barkGeo.boundingBox);
    if (leavesGeo.boundingBox) tb.union(leavesGeo.boundingBox);
    const sz = new THREE.Vector3();
    const ct = new THREE.Vector3();
    tb.getSize(sz);
    tb.getCenter(ct);
    const sc = sz.y > 0.01 ? treeHeights[i] / sz.y : 1;
    const xform = new THREE.Matrix4().compose(
      new THREE.Vector3(-ct.x * sc, -tb.min.y * sc, -ct.z * sc),
      new THREE.Quaternion(),
      new THREE.Vector3(sc, sc, sc)
    );
    barkGeo.applyMatrix4(xform);
    leavesGeo.applyMatrix4(xform);
    barkGeo.computeBoundingSphere();
    leavesGeo.computeBoundingSphere();
    const radius = Math.max(2.2, Math.max(sz.x, sz.z) * sc * 0.36);
    trees.push({ barkGeo, leavesGeo, radius });
  }

  const extractGrass = (name: string, targetH: number): THREE.BufferGeometry => {
    const node = findProtoNode(name);
    if (!node) return new THREE.PlaneGeometry(0.8, targetH);
    node.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(node.matrixWorld).invert();
    const parts: THREE.BufferGeometry[] = [];
    node.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const g = obj.geometry.clone();
      g.applyMatrix4(obj.matrixWorld);
      g.applyMatrix4(inv);
      parts.push(g);
      const gm = tuneLoadedMaterial(obj.material as THREE.Material, maxAnisotropy);
      gm.alphaTest = 0.36;
      gm.transparent = false;
      gm.side = THREE.DoubleSide;
      gm.depthWrite = true;
      grassMat = gm;
    });
    const merged = mergeNormalizedParts(parts);
    for (const p of parts) p.dispose();
    merged.computeBoundingBox();
    const gb = merged.boundingBox!;
    const sz = new THREE.Vector3();
    const ct = new THREE.Vector3();
    gb.getSize(sz);
    gb.getCenter(ct);
    const sc = sz.y > 0.01 ? targetH / sz.y : 1;
    merged.translate(-ct.x, -gb.min.y, -ct.z);
    merged.scale(sc, sc, sc);
    merged.computeBoundingSphere();
    return merged;
  };
  const grassDenseGeo = extractGrass('Grass_Dense', 0.82);
  const grassSmallGeo = extractGrass('Grass_Small', 0.56);

  // Extract Water_Mesh strictly from foliage-kit.glb (no procedural water fallback)
  let waterGeo: THREE.BufferGeometry | null = null;
  let waterMat: THREE.MeshStandardMaterial | null = null;
  const waterNode = findProtoNode('Water_Mesh');
  if (waterNode) {
    waterNode.updateMatrixWorld(true);
    const invW = new THREE.Matrix4().copy(waterNode.matrixWorld).invert();
    const wParts: THREE.BufferGeometry[] = [];
    waterNode.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const g = obj.geometry.clone();
      g.applyMatrix4(obj.matrixWorld);
      g.applyMatrix4(invW);
      wParts.push(g);
      if (!waterMat && obj.material instanceof THREE.Material) {
        waterMat = tuneLoadedMaterial(obj.material, maxAnisotropy);
      }
    });
    if (wParts.length > 0) {
      waterGeo = mergeNormalizedParts(wParts);
      for (const p of wParts) p.dispose();
      waterGeo.computeBoundingBox();
      const wb = waterGeo.boundingBox!;
      const wsz = new THREE.Vector3();
      const wct = new THREE.Vector3();
      wb.getSize(wsz);
      wb.getCenter(wct);
      waterGeo.translate(-wct.x, -wct.y, -wct.z);
      waterGeo.scale(wsz.x > 1e-4 ? 1 / wsz.x : 1, 1, wsz.z > 1e-4 ? 1 / wsz.z : 1);
      // Normalize UVs to [0,1] across the water sheet for crisp flowing ripples
      const posAttr = waterGeo.getAttribute('position');
      const uvArr = new Float32Array(posAttr.count * 2);
      for (let k = 0; k < posAttr.count; k++) {
        uvArr[k * 2] = posAttr.getX(k) + 0.5;
        uvArr[k * 2 + 1] = posAttr.getZ(k) + 0.5;
      }
      waterGeo.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
      waterGeo.computeVertexNormals();
      waterGeo.computeBoundingSphere();

      if (!waterMat) {
        waterMat = new THREE.MeshStandardMaterial();
      }
      waterMat.color.setHex(0x2a8396);
      waterMat.roughness = 0.09;
      waterMat.metalness = 0.16;
      waterMat.transparent = true;
      waterMat.opacity = 0.78;
      waterMat.side = THREE.DoubleSide;
      waterMat.depthWrite = false;
    }
  }

  const dispose = () => {
    streetLightGeo.dispose();
    streetLightMat.dispose();
    for (const p of oldApartmentParts) {
      p.geo.dispose();
      p.mat.dispose();
    }
    for (const p of resortApartmentParts) {
      p.geo.dispose();
      p.mat.dispose();
    }
    for (const t of trees) {
      t.barkGeo.dispose();
      t.leavesGeo.dispose();
    }
    barkMat.dispose();
    leavesMat.dispose();
    grassDenseGeo.dispose();
    grassSmallGeo.dispose();
    grassMat.dispose();
    if (waterGeo) waterGeo.dispose();
    if (waterMat) waterMat.dispose();
  };

  return {
    streetLightGeo,
    streetLightMat,
    lampHeadLocal,
    oldApartmentParts,
    oldApartmentGlassMats,
    resortApartmentParts,
    trees,
    barkMat,
    leavesMat,
    grassDenseGeo,
    grassSmallGeo,
    grassMat,
    waterGeo,
    waterMat,
    dispose,
  };
}

interface SceneryChunk {
  index: number;
  group: THREE.Group;
  lampWorldPositions: THREE.Vector3[];
  lampMeshes: THREE.Object3D[];
  geos: THREE.BufferGeometry[];
  counts: {
    streetLights: number;
    apartments: number;
    trees: number;
    grass: number;
    waterfalls: number;
    waterTiles: number;
  };
  dispose(): void;
}

export function buildChunkScenery(
  track: TrackSpline,
  terrain: TerrainAssets,
  _maxAnisotropy: number,
  assets: WorldSceneryAssets
): ChunkScenery {
  const group = new THREE.Group();
  group.name = 'chunk-scenery-root';

  let isNight = false;
  let densityScale = 1.0;

  // Shared night lamp glow & volumetric cone halo assets
  const bulbGeo = new THREE.SphereGeometry(0.24, 8, 6);
  const bulbMat = new THREE.MeshBasicMaterial({ color: 0xffd284 });
  const coneGeo = new THREE.ConeGeometry(4.2, 7.6, 12, 1, true);
  coneGeo.translate(0, -3.8, 0);
  const coneMat = new THREE.MeshBasicMaterial({
    color: 0xffbe68,
    transparent: true,
    opacity: 0.11,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const plinthGeo = new THREE.BoxGeometry(1, 1, 1);
  const plinthMat = new THREE.MeshStandardMaterial({
    color: 0x3b3d3e,
    roughness: 0.94,
    metalness: 0.0,
  });
  const courtyardMat = new THREE.MeshStandardMaterial({
    color: 0x4b4f53,
    roughness: 0.86,
    metalness: 0.02,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const stripeMat = new THREE.MeshBasicMaterial({
    color: 0xc9cdd1,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  // Animated water materials built strictly from foliage-kit Water_Mesh (if present)
  const waterUniforms = { uTime: { value: 0 } };
  const riverWaterMat = assets.waterMat ? assets.waterMat.clone() : null;
  const roadWaterMat = assets.waterMat ? assets.waterMat.clone() : null;
  const fallWaterMat = assets.waterMat ? assets.waterMat.clone() : null;

  const patchFlowShader = (m: THREE.MeshStandardMaterial, speed: number, foamStrength: number, key: string) => {
    m.customProgramCacheKey = () => key;
    m.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = waterUniforms.uTime;
      shader.uniforms.uFlowSpeed = { value: speed };
      shader.uniforms.uFoam = { value: foamStrength };
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\nuniform float uTime;\nuniform float uFlowSpeed;\nvarying vec2 vWaterUv;`)
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vWaterUv = uv;
          transformed.y += sin(position.x * 16.0 + uTime * uFlowSpeed * 0.9) * 0.03 + cos(position.z * 14.0 - uTime * uFlowSpeed) * 0.03;`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\nuniform float uTime;\nuniform float uFlowSpeed;\nuniform float uFoam;\nvarying vec2 vWaterUv;`)
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          float flowV = vWaterUv.y * 8.0 - uTime * uFlowSpeed;
          float streak = sin(vWaterUv.x * 24.0 + sin(flowV * 0.7) * 1.6) * 0.5 + 0.5;
          float crest = smoothstep(0.62, 0.96, sin(flowV + streak * 2.2) * 0.5 + 0.5);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.84, 0.94, 0.98), crest * uFoam);`
        );
    };
  };

  if (riverWaterMat) {
    patchFlowShader(riverWaterMat, 1.35, 0.28, 'manali-model-river-v1');
  }
  if (roadWaterMat) {
    roadWaterMat.opacity = 0.62;
    roadWaterMat.polygonOffset = true;
    roadWaterMat.polygonOffsetFactor = -2;
    roadWaterMat.polygonOffsetUnits = -2;
    patchFlowShader(roadWaterMat, 2.8, 0.42, 'manali-model-road-stream-v1');
  }
  if (fallWaterMat) {
    fallWaterMat.opacity = 0.76;
    fallWaterMat.color.setHex(0x52a8be);
    patchFlowShader(fallWaterMat, 5.2, 0.68, 'manali-model-waterfall-v1');
  }

  // Subtle mist spray puffs at waterfall splash base
  const mistGeo = new THREE.SphereGeometry(1.0, 8, 6);
  const mistMat = new THREE.MeshBasicMaterial({
    color: 0xdcebf0,
    transparent: true,
    opacity: 0.20,
    depthWrite: false,
  });

  // Pool of 6 real PointLights dynamically snapped to the nearest street lamps at night
  const pooledLights: THREE.PointLight[] = [];
  for (let i = 0; i < MAX_ACTIVE_POINT_LIGHTS; i++) {
    const pl = new THREE.PointLight(0xffbe68, 0, 42, 1.45);
    group.add(pl);
    pooledLights.push(pl);
  }
  const nearestDist = new Float64Array(MAX_ACTIVE_POINT_LIGHTS);
  const nearestPos: Array<THREE.Vector3 | null> = new Array(MAX_ACTIVE_POINT_LIGHTS).fill(null);

  const samples = track.samples;
  const minS = samples[0].s;
  const maxS = samples[samples.length - 1].s;
  const minChunk = Math.floor(minS / CHUNK_LENGTH_M);
  const maxChunk = Math.floor(maxS / CHUNK_LENGTH_M);

  const dummy = new THREE.Object3D();
  const tmpLampW = new THREE.Vector3();
  const tmpColor = new THREE.Color();

  const buildChunk = (chunkIdx: number): SceneryChunk => {
    const chunkStartS = chunkIdx * CHUNK_LENGTH_M;
    const chunkEndS = chunkStartS + CHUNK_LENGTH_M;
    const midSample = track.getSampleAtS(Math.max(minS, Math.min(maxS, chunkStartS + CHUNK_LENGTH_M * 0.5)));
    const origin = midSample.pos;

    const cGroup = new THREE.Group();
    cGroup.name = `scenery-chunk-${chunkIdx}`;
    cGroup.position.copy(origin);
    const geos: THREE.BufferGeometry[] = [];
    const lampWorldPositions: THREE.Vector3[] = [];
    const lampMeshes: THREE.Object3D[] = [];
    const rand = seededRand(88001 + chunkIdx * 997);

    // ---------------- 1. STREET LIGHTS ----------------
    const lightMats: THREE.Matrix4[] = [];
    const bulbMats: THREE.Matrix4[] = [];
    const coneMats: THREE.Matrix4[] = [];
    const spacing =
      midSample.zone === 'village' || midSample.zone === 'hairpins' || chunkStartS < 450
        ? 36
        : 54;
    let lightFlip = chunkIdx % 2 === 0 ? 1 : -1;

    for (let sPos = Math.max(22, chunkStartS); sPos < Math.min(maxS - 20, chunkEndS); sPos += spacing) {
      const s = track.getSampleAtS(sPos);
      if (s.isTunnel) continue;
      // Place lights on outside of bends or alternating sides on straights
      let side: 1 | -1 = Math.abs(s.curvature) > 0.008 ? (s.curvature > 0 ? -1 : 1) : (lightFlip as 1 | -1);
      lightFlip *= -1;
      if (s.s < 28 && side === -1) side = 1; // keep gas station exit open

      const lat = side * (s.roadWidth * 0.5 + s.shoulderWidth + 0.45);
      const wx = s.pos.x + s.left.x * lat;
      const wz = s.pos.z + s.left.z * lat;
      if (overlapsGasStation(wx, wz, 2.2)) continue;
      const wy = s.isBridge ? s.pos.y : s.pos.y + s.left.y * lat - 0.1;

      // Orient pole so overhanging arm (+X local) faces inward toward road center
      const roadYaw = Math.atan2(s.tangent.x, s.tangent.z);
      const yaw = side === 1 ? roadYaw + Math.PI : roadYaw;
      dummy.position.set(wx - origin.x, wy - origin.y, wz - origin.z);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      lightMats.push(dummy.matrix.clone());

      // Exact lamp-head world position for bulb, light cone & pooled PointLights
      tmpLampW.copy(assets.lampHeadLocal).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
      const lx = wx + tmpLampW.x;
      const ly = wy + tmpLampW.y;
      const lz = wz + tmpLampW.z;
      lampWorldPositions.push(new THREE.Vector3(lx, ly, lz));

      dummy.position.set(lx - origin.x, ly - origin.y, lz - origin.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      bulbMats.push(dummy.matrix.clone());
      coneMats.push(dummy.matrix.clone());
    }

    // ---------------- 2. DRIVE-IN APARTMENT COMPLEXES + ROADSIDE APARTMENTS ----------------
    let aptCount = 0;
    const placedBuildingXZ: Array<{ x: number; z: number; r: number }> = [];

    // Helper to add a street lamp at world (lx, ly, lz) facing yaw
    const pushStreetLamp = (wx: number, wy: number, wz: number, yaw: number) => {
      dummy.position.set(wx - origin.x, wy - origin.y, wz - origin.z);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      lightMats.push(dummy.matrix.clone());

      tmpLampW.copy(assets.lampHeadLocal).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
      const lx = wx + tmpLampW.x;
      const ly = wy + tmpLampW.y;
      const lz = wz + tmpLampW.z;
      lampWorldPositions.push(new THREE.Vector3(lx, ly, lz));

      dummy.position.set(lx - origin.x, ly - origin.y, lz - origin.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      bulbMats.push(dummy.matrix.clone());
      coneMats.push(dummy.matrix.clone());
    };

    // A) Named Drive-In Apartment Complexes (level courtyard pad, open road entry, lamps)
    for (let ci = 0; ci < APARTMENT_COMPLEXES.length; ci++) {
      const cpx = APARTMENT_COMPLEXES[ci];
      const sMid = (cpx.sStart + cpx.sEnd) * 0.5;
      if (sMid < chunkStartS || sMid >= chunkEndS) continue;

      const ms = track.getSampleAtS(sMid);
      const halfRoad = ms.roadWidth * 0.5;
      const len = cpx.sEnd - cpx.sStart;
      const depth = cpx.depthM;
      const roadYaw = Math.atan2(ms.tangent.x, ms.tangent.z);
      const sinY = Math.sin(roadYaw);
      const cosY = Math.cos(roadYaw);
      const fwdX = sinY;
      const fwdZ = cosY;
      const leftX = cosY;
      const leftZ = -sinY;

      const padCenterOut = halfRoad + depth * 0.5 + 0.5;
      const padX = ms.pos.x + leftX * cpx.side * padCenterOut;
      const padZ = ms.pos.z + leftZ * cpx.side * padCenterOut;

      // Level paved courtyard slab with deep retaining skirt so no edge ever floats
      const padGeo = new THREE.BoxGeometry(depth + 2.0, 8.0, len + 2.0);
      geos.push(padGeo);
      const padMesh = new THREE.Mesh(padGeo, courtyardMat);
      padMesh.position.set(padX - origin.x, ms.pos.y + 0.03 - 4.0 - origin.y, padZ - origin.z);
      padMesh.rotation.y = roadYaw;
      padMesh.receiveShadow = true;
      cGroup.add(padMesh);

      // Subtle painted parking bay lines on the courtyard apron facing the apartments
      const stripeGeo = new THREE.PlaneGeometry(4.6, 0.14);
      stripeGeo.rotateX(-Math.PI / 2);
      geos.push(stripeGeo);
      const stripeInst = new THREE.InstancedMesh(stripeGeo, stripeMat, 12);
      let sIdx = 0;
      for (let zOff = -len * 0.36; zOff <= len * 0.36 && sIdx < 12; zOff += len * 0.066) {
        const bayOut = halfRoad + 14.2;
        dummy.position.set(
          ms.pos.x + leftX * cpx.side * bayOut + fwdX * zOff - origin.x,
          ms.pos.y + 0.045 - origin.y,
          ms.pos.z + leftZ * cpx.side * bayOut + fwdZ * zOff - origin.z
        );
        dummy.rotation.set(0, roadYaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        stripeInst.setMatrixAt(sIdx++, dummy.matrix);
      }
      stripeInst.count = sIdx;
      stripeInst.instanceMatrix.needsUpdate = true;
      cGroup.add(stripeInst);

      // Add 3 warm street lamps illuminating the complex courtyard at night
      for (const zOff of [-len * 0.34, 0, len * 0.34]) {
        const lampOut = halfRoad + 16.5;
        pushStreetLamp(
          ms.pos.x + leftX * cpx.side * lampOut + fwdX * zOff,
          ms.pos.y + 0.02,
          ms.pos.z + leftZ * cpx.side * lampOut + fwdZ * zOff,
          cpx.side === -1 ? roadYaw : roadYaw + Math.PI
        );
      }

      // Buildings inside the complex (solidly seated on the level terrace)
      for (let bi = 0; bi < cpx.buildings.length; bi++) {
        const b = cpx.buildings[bi];
        const bOut = halfRoad + b.offsetOut;
        const bx = ms.pos.x + leftX * cpx.side * bOut + fwdX * b.offsetS;
        const bz = ms.pos.z + leftZ * cpx.side * bOut + fwdZ * b.offsetS;
        const bGroup = new THREE.Group();
        bGroup.position.set(bx - origin.x, ms.pos.y + 0.02 - origin.y, bz - origin.z);
        // Face inward toward the courtyard and highway
        bGroup.rotation.y = roadYaw + (cpx.side === -1 ? Math.PI * 0.5 : -Math.PI * 0.5) + b.yawOffset;

        const parts = b.kind === 'old' ? assets.oldApartmentParts : assets.resortApartmentParts;
        for (let i = 0; i < parts.length; i++) {
          const mesh = new THREE.Mesh(parts[i].geo, parts[i].mat);
          mesh.castShadow = false;
          mesh.receiveShadow = true;
          bGroup.add(mesh);
        }
        cGroup.add(bGroup);
        placedBuildingXZ.push({ x: bx, z: bz, r: Math.max(b.footprintX, b.footprintZ) * 0.8 + 4 });
        aptCount++;
      }
    }

    // B) Additional closer roadside apartments along Village & Forest
    const isVillage = midSample.zone === 'village';
    const isForest = midSample.zone === 'forest' && chunkStartS >= 400;
    const isSnow = midSample.zone === 'snow' && chunkStartS >= 10200 && chunkStartS <= 11600;
    const aptAttempts = isVillage ? 3 : isForest || isSnow ? 1 : 0;

    for (let a = 0; a < aptAttempts; a++) {
      if (!isVillage && rand() > 0.65) continue;
      const sPos = chunkStartS + (a + 0.3 + rand() * 0.4) * (CHUNK_LENGTH_M / Math.max(1, aptAttempts));
      if (sPos < 340 || sPos > maxS - 180) continue;
      const s = track.getSampleAtS(sPos);
      if (s.isTunnel || s.isBridge) continue;
      if (APARTMENT_COMPLEXES.some((c) => sPos >= c.sStart - 25 && sPos <= c.sEnd + 25)) continue;

      const side: 1 | -1 = s.cliffSide !== 0 ? (s.cliffSide === 1 ? -1 : 1) : rand() < 0.5 ? 1 : -1;
      const useOld = rand() < 0.58;
      const clearance = s.roadWidth * 0.5 + s.shoulderWidth + (useOld ? 12.5 : 14.5) + rand() * 8.0;
      const bx = s.pos.x + s.left.x * side * clearance;
      const bz = s.pos.z + s.left.z * side * clearance;
      if (overlapsGasStation(bx, bz, 18)) continue;
      const check = track.queryTerrainSample(bx, bz);
      if (check.dist < check.sample.roadWidth * 0.5 + check.sample.shoulderWidth + 8.5) continue;

      const by = terrain.sampleHeight(bx, bz);
      const bGroup = new THREE.Group();
      bGroup.position.set(bx - origin.x, by - origin.y, bz - origin.z);
      bGroup.rotation.y = Math.atan2(s.pos.x - bx, s.pos.z - bz);

      const parts = useOld ? assets.oldApartmentParts : assets.resortApartmentParts;
      for (let i = 0; i < parts.length; i++) {
        const mesh = new THREE.Mesh(parts[i].geo, parts[i].mat);
        mesh.castShadow = false;
        mesh.receiveShadow = true;
        bGroup.add(mesh);
      }

      const plinth = new THREE.Mesh(plinthGeo, plinthMat);
      plinth.scale.set(useOld ? 13.5 : 18.0, 9.0, useOld ? 11.5 : 14.0);
      plinth.position.y = -4.35;
      bGroup.add(plinth);

      cGroup.add(bGroup);
      placedBuildingXZ.push({ x: bx, z: bz, r: 13 });
      aptCount++;
    }

    // Finalize all chunk street lights (road + complex courtyard lamps)
    if (lightMats.length > 0) {
      const poleInst = new THREE.InstancedMesh(assets.streetLightGeo, assets.streetLightMat, lightMats.length);
      const bulbInst = new THREE.InstancedMesh(bulbGeo, bulbMat, bulbMats.length);
      const coneInst = new THREE.InstancedMesh(coneGeo, coneMat, coneMats.length);
      for (let i = 0; i < lightMats.length; i++) {
        poleInst.setMatrixAt(i, lightMats[i]);
        bulbInst.setMatrixAt(i, bulbMats[i]);
        coneInst.setMatrixAt(i, coneMats[i]);
      }
      poleInst.instanceMatrix.needsUpdate = true;
      bulbInst.instanceMatrix.needsUpdate = true;
      coneInst.instanceMatrix.needsUpdate = true;
      bulbInst.visible = isNight;
      coneInst.visible = isNight;
      lampMeshes.push(bulbInst, coneInst);
      cGroup.add(poleInst, bulbInst, coneInst);
    }

    // ---------------- 3. LOW-POLY TREES (5 variants, 2-band corridor + dense forest slopes) ----------------
    const treeBuckets: THREE.Matrix4[][] = assets.trees.map(() => []);
    const treeColors: THREE.Color[][] = assets.trees.map(() => []);
    const overlapsAnyBuilding = (x: number, z: number, pad: number): boolean => {
      for (let bi = 0; bi < placedBuildingXZ.length; bi++) {
        const b = placedBuildingXZ[bi];
        if (Math.hypot(x - b.x, z - b.z) < b.r + pad) return true;
      }
      return false;
    };
    const pushTree = (tx: number, tz: number, variant: number, scale: number, snowFactor: number) => {
      const ty = terrain.sampleHeight(tx, tz);
      if (ty < -24) return false;
      dummy.position.set(tx - origin.x, ty - 0.38 - origin.y, tz - origin.z);
      dummy.rotation.set((rand() - 0.5) * 0.05, rand() * Math.PI * 2, (rand() - 0.5) * 0.05);
      dummy.scale.set(
        scale * (0.9 + rand() * 0.2),
        scale * (0.94 + rand() * 0.22),
        scale * (0.9 + rand() * 0.2)
      );
      dummy.updateMatrix();
      treeBuckets[variant].push(dummy.matrix.clone());

      tmpColor.setHex(0xffffff);
      if (snowFactor > 0.22) {
        tmpColor.lerp(new THREE.Color(0xd2e2f0), Math.min(0.78, snowFactor * 0.78));
      } else {
        const pick = rand();
        if (pick < 0.35) tmpColor.setHex(0x88a87e);
        else if (pick < 0.72) tmpColor.setHex(0xffffff);
        else tmpColor.setHex(0x9fb886);
        tmpColor.offsetHSL((rand() - 0.5) * 0.03, (rand() - 0.5) * 0.06, (rand() - 0.5) * 0.06);
      }
      treeColors[variant].push(tmpColor.clone());
      return true;
    };

    // Dedicated lush forest ring surrounding the Manali Gas Station (chunk 0)
    if (chunkIdx === 0 && assets.trees.length > 0) {
      const gsTarget = Math.round(95 * densityScale);
      for (let i = 0; i < gsTarget * 3 && i < 400; i++) {
        const zonePick = i % 3;
        let tx: number;
        let tz: number;
        if (zonePick === 0) {
          // Opposite side of the starting highway (+X)
          tx = 7.8 + rand() * 46;
          tz = -45 + rand() * 135;
        } else if (zonePick === 1) {
          // Behind gas station back wall (-Z)
          tx = -64 + rand() * 82;
          tz = -33 - rand() * 54;
        } else {
          // West hillside flank behind forecourt (-X)
          tx = -34 - rand() * 48;
          tz = -42 + rand() * 92;
        }
        const variant = Math.floor(rand() * assets.trees.length);
        const scale = 0.85 + rand() * 0.62;
        const crownR = assets.trees[variant].radius * scale;
        if (overlapsGasStation(tx, tz, crownR * 0.6 + 1.0)) continue;
        if (overlapsAnyBuilding(tx, tz, crownR)) continue;
        const check = track.queryTerrainSample(tx, tz);
        if (check.dist < check.sample.roadWidth * 0.5 + check.sample.shoulderWidth + 2.2) continue;
        if (track.isInComplexCourtyard(check.sample.s, check.lateralOffset)) continue;
        pushTree(tx, tz, variant, scale, 0);
      }
    }

    const baseTreeTarget =
      midSample.zone === 'forest'
        ? 240
        : midSample.zone === 'village'
          ? 140
          : midSample.zone === 'hairpins'
            ? 100
            : midSample.zone === 'snow'
              ? 115
              : 0;
    const treeTarget = Math.round(baseTreeTarget * densityScale);

    if (treeTarget > 0 && assets.trees.length > 0) {
      let placed = 0;
      const roadsideQuota = Math.round(treeTarget * 0.36);

      for (let i = 0; i < treeTarget * 3 && placed < treeTarget; i++) {
        const sPos = chunkStartS + rand() * CHUNK_LENGTH_M;
        const s = track.getSampleAtS(sPos);
        if (s.isTunnel || s.isBridge) continue;

        const isRoadsideBand = placed < roadsideQuota;
        const variant = Math.floor(rand() * assets.trees.length);
        const proto = assets.trees[variant];
        const side = rand() < 0.5 ? 1 : -1;
        const scale = isRoadsideBand ? 0.85 + rand() * 0.42 : 0.78 + rand() * 0.78;
        const crownR = proto.radius * scale;
        const minEdgeOffset = isRoadsideBand ? 1.9 + rand() * 7.8 : 9.5 + Math.pow(rand(), 1.15) * 84;
        const dist = s.roadWidth * 0.5 + s.shoulderWidth + crownR + minEdgeOffset;
        const tx = s.pos.x + s.left.x * side * dist;
        const tz = s.pos.z + s.left.z * side * dist;

        if (overlapsGasStation(tx, tz, crownR + 1.5)) continue;
        if (overlapsAnyBuilding(tx, tz, crownR)) continue;
        const check = track.queryTerrainSample(tx, tz);
        if (track.isInComplexCourtyard(check.sample.s, check.lateralOffset)) continue;
        const minAllowed = check.sample.roadWidth * 0.5 + check.sample.shoulderWidth + (isRoadsideBand ? 2.0 : 2.8) + crownR * 0.72;
        if (check.dist < minAllowed) continue;
        if (pushTree(tx, tz, variant, scale, s.snowFactor)) {
          placed++;
        }
      }
    }

    let treeCount = 0;
    for (let v = 0; v < assets.trees.length; v++) {
      const mats = treeBuckets[v];
      if (mats.length === 0) continue;
      treeCount += mats.length;
      const proto = assets.trees[v];
      const barkInst = new THREE.InstancedMesh(proto.barkGeo, assets.barkMat, mats.length);
      const leafInst = new THREE.InstancedMesh(proto.leavesGeo, assets.leavesMat, mats.length);
      for (let i = 0; i < mats.length; i++) {
        barkInst.setMatrixAt(i, mats[i]);
        leafInst.setMatrixAt(i, mats[i]);
        leafInst.setColorAt(i, treeColors[v][i]);
      }
      barkInst.instanceMatrix.needsUpdate = true;
      leafInst.instanceMatrix.needsUpdate = true;
      if (leafInst.instanceColor) leafInst.instanceColor.needsUpdate = true;
      cGroup.add(barkInst, leafInst);
    }

    // ---------------- 4. ABUNDANT LOW-POLY GRASS CLUMPS (everywhere there is ground) ----------------
    const denseMats: THREE.Matrix4[] = [];
    const smallMats: THREE.Matrix4[] = [];
    const pushGrass = (gx: number, gz: number) => {
      const gy = terrain.sampleHeight(gx, gz);
      dummy.position.set(gx - origin.x, gy - 0.04 - origin.y, gz - origin.z);
      dummy.rotation.set(0, rand() * Math.PI * 2, 0);
      dummy.scale.set(0.9 + rand() * 0.95, 0.75 + rand() * 0.85, 0.9 + rand() * 0.95);
      dummy.updateMatrix();
      if (rand() < 0.5) denseMats.push(dummy.matrix.clone());
      else smallMats.push(dummy.matrix.clone());
    };

    // Extra lush grass ringing the Manali Gas Station forecourt pad
    if (chunkIdx === 0) {
      const gsGrass = Math.round(260 * densityScale);
      for (let i = 0; i < gsGrass; i++) {
        const edge = i % 4;
        let gx: number;
        let gz: number;
        if (edge === 0) {
          gx = 4.9 + rand() * 34;
          gz = -36 + rand() * 98;
        } else if (edge === 1) {
          gx = -48 + rand() * 44;
          gz = -26.2 - rand() * 28;
        } else if (edge === 2) {
          gx = -28.2 - rand() * 26;
          gz = -30 + rand() * 62;
        } else {
          gx = -30 + rand() * 24;
          gz = 13.5 + rand() * 28;
        }
        if (
          gx >= GAS_STATION_FORECOURT_PAD.minX - 0.5 &&
          gx <= GAS_STATION_FORECOURT_PAD.maxX + 0.5 &&
          gz >= GAS_STATION_FORECOURT_PAD.minZ - 0.5 &&
          gz <= GAS_STATION_FORECOURT_PAD.maxZ + 0.5
        ) {
          continue;
        }
        const check = track.queryTerrainSample(gx, gz);
        if (check.dist < check.sample.roadWidth * 0.5 + 0.8) continue;
        pushGrass(gx, gz);
      }
    }

    const baseGrassTarget =
      midSample.zone === 'forest'
        ? 680
        : midSample.zone === 'village'
          ? 540
          : midSample.zone === 'hairpins'
            ? 280
            : 0;
    const grassTarget = Math.round(baseGrassTarget * densityScale);

    for (let i = 0; i < grassTarget; i++) {
      const sPos = chunkStartS + rand() * CHUNK_LENGTH_M;
      const s = track.getSampleAtS(sPos);
      if (s.isTunnel || s.isBridge || s.snowFactor > 0.55) continue;

      const side = rand() < 0.5 ? 1 : -1;
      const dist = s.roadWidth * 0.5 + 0.85 + Math.pow(rand(), 1.35) * 56.0;
      const gx = s.pos.x + s.left.x * side * dist;
      const gz = s.pos.z + s.left.z * side * dist;
      if (
        gx >= GAS_STATION_FORECOURT_PAD.minX - 0.5 &&
        gx <= GAS_STATION_FORECOURT_PAD.maxX + 0.5 &&
        gz >= GAS_STATION_FORECOURT_PAD.minZ - 0.5 &&
        gz <= GAS_STATION_FORECOURT_PAD.maxZ + 0.5
      ) {
        continue;
      }
      const check = track.queryTerrainSample(gx, gz);
      if (check.dist < check.sample.roadWidth * 0.5 + 0.75) continue;
      if (track.isInComplexCourtyard(check.sample.s, check.lateralOffset)) continue;
      pushGrass(gx, gz);
    }

    if (denseMats.length > 0) {
      const dInst = new THREE.InstancedMesh(assets.grassDenseGeo, assets.grassMat, denseMats.length);
      for (let i = 0; i < denseMats.length; i++) dInst.setMatrixAt(i, denseMats[i]);
      dInst.instanceMatrix.needsUpdate = true;
      cGroup.add(dInst);
    }
    if (smallMats.length > 0) {
      const sInst = new THREE.InstancedMesh(assets.grassSmallGeo, assets.grassMat, smallMats.length);
      for (let i = 0; i < smallMats.length; i++) sInst.setMatrixAt(i, smallMats[i]);
      sInst.instanceMatrix.needsUpdate = true;
      cGroup.add(sInst);
    }

    // ---------------- 5. MODEL-ONLY WATER (Cliff-to-Road Waterfalls + Beas River tiles) ----------------
    let waterfallCount = 0;
    let waterTileCount = 0;

    if (assets.waterGeo && riverWaterMat && roadWaterMat && fallWaterMat) {
      // A) Beas River valley corridor tiled from Water_Mesh (4100-5850 m, including under bridge)
      if (chunkEndS >= 4100 && chunkStartS <= 5850) {
        const wStart = Math.max(4100, chunkStartS);
        const wEnd = Math.min(5850, chunkEndS);
        const riverMatrices: THREE.Matrix4[] = [];
        for (let sPos = wStart; sPos <= wEnd; sPos += 26) {
          const s = track.getSampleAtS(sPos);
          const side = s.isBridge ? 0 : s.cliffSide !== 0 ? -s.cliffSide : -1;
          const lat = s.isBridge ? 0 : side * 48;
          const wy = s.pos.y - 19.6;
          dummy.position.set(
            s.pos.x + s.left.x * lat - origin.x,
            wy - origin.y,
            s.pos.z + s.left.z * lat - origin.z
          );
          dummy.rotation.set(0, Math.atan2(s.tangent.x, s.tangent.z), 0);
          dummy.scale.set(44, 1, 30);
          dummy.updateMatrix();
          riverMatrices.push(dummy.matrix.clone());
        }
        if (riverMatrices.length > 0) {
          const rInst = new THREE.InstancedMesh(assets.waterGeo, riverWaterMat, riverMatrices.length);
          for (let i = 0; i < riverMatrices.length; i++) rInst.setMatrixAt(i, riverMatrices[i]);
          rInst.instanceMatrix.needsUpdate = true;
          cGroup.add(rInst);
          waterTileCount += riverMatrices.length;
        }
      }

      // B) Mountain waterfalls flowing from cliff top right across the road into the valley
      for (let w = 0; w < ROAD_WATERFALL_STATIONS.length; w++) {
        const wfS = ROAD_WATERFALL_STATIONS[w];
        if (wfS < chunkStartS || wfS >= chunkEndS) continue;
        const s = track.getSampleAtS(wfS);
        if (s.isTunnel || s.isBridge) continue;
        waterfallCount++;

        const cliffSide: 1 | -1 = s.cliffSide !== 0 ? s.cliffSide : 1;
        const halfRoad = s.roadWidth * 0.5;
        const roadYaw = Math.atan2(s.tangent.x, s.tangent.z);
        const wfGroup = new THREE.Group();
        wfGroup.position.copy(s.pos).sub(origin);
        wfGroup.rotation.y = roadYaw;

        // 1. Upper cliff cascade flowing downward onto the road edge
        const topX = cliffSide * (halfRoad + 13.0);
        const topY = 20.5;
        const botX = cliffSide * (halfRoad + 0.9);
        const botY = 0.08;
        const dx = botX - topX;
        const dy = botY - topY;
        const slopeLen = Math.hypot(dx, dy);
        const tiltZ = Math.atan2(dy, dx);
        for (let layer = 0; layer < 3; layer++) {
          const fall = new THREE.Mesh(assets.waterGeo, fallWaterMat);
          fall.rotation.set(0, -Math.PI * 0.5, 0);
          const wrap = new THREE.Group();
          wrap.position.set((topX + botX) * 0.5, (topY + botY) * 0.5, (layer - 1) * 1.3);
          wrap.rotation.z = tiltZ;
          fall.position.set(0, layer * 0.10, 0);
          fall.scale.set(7.2 - layer * 0.9, 1, slopeLen + 1.5);
          wrap.add(fall);
          wfGroup.add(wrap);
        }

        // 2. Water sheet flowing laterally across both road lanes
        const cross = new THREE.Mesh(assets.waterGeo, roadWaterMat);
        cross.position.set(0, 0.075, 0);
        cross.rotation.y = cliffSide === 1 ? -Math.PI * 0.5 : Math.PI * 0.5;
        cross.scale.set(10.5, 1, s.roadWidth + 4.4);
        wfGroup.add(cross);

        // 3. Valley spill-off cascade pouring down the opposite drop
        const spillWrap = new THREE.Group();
        const spillTopX = -cliffSide * (halfRoad + 1.2);
        const spillBotX = -cliffSide * (halfRoad + 11.5);
        spillWrap.position.set((spillTopX + spillBotX) * 0.5, -7.2, 0);
        spillWrap.rotation.z = Math.atan2(-14.6, spillBotX - spillTopX);
        const spill = new THREE.Mesh(assets.waterGeo, fallWaterMat);
        spill.rotation.y = -Math.PI * 0.5;
        spill.scale.set(8.2, 1, Math.hypot(10.3, 14.6) + 1.0);
        spillWrap.add(spill);
        wfGroup.add(spillWrap);

        // 4. Soft mist spray puffs where the cascade meets the road shoulder
        for (let m = 0; m < 5; m++) {
          const puff = new THREE.Mesh(mistGeo, mistMat);
          puff.position.set(cliffSide * (halfRoad + 1.0 + (m % 2) * 0.7), 0.7 + (m % 3) * 0.85, (m - 2) * 1.9);
          const ps = 1.6 + (m % 3) * 0.7;
          puff.scale.set(ps, ps * 0.7, ps * 1.2);
          wfGroup.add(puff);
        }

        cGroup.add(wfGroup);
      }
    }

    return {
      index: chunkIdx,
      group: cGroup,
      lampWorldPositions,
      lampMeshes,
      geos,
      counts: {
        streetLights: lightMats.length,
        apartments: aptCount,
        trees: treeCount,
        grass: denseMats.length + smallMats.length,
        waterfalls: waterfallCount,
        waterTiles: waterTileCount,
      },
      dispose: () => {
        for (const g of geos) g.dispose();
        cGroup.traverse((o) => {
          if (o instanceof THREE.InstancedMesh) {
            o.dispose();
          }
        });
      },
    };
  };

  const activeChunks = new Map<number, SceneryChunk>();
  let lastCenterChunk = -99999;

  const rebuildAllForQuality = () => {
    const center = lastCenterChunk;
    for (const ch of activeChunks.values()) {
      group.remove(ch.group);
      ch.dispose();
    }
    activeChunks.clear();
    if (center > -9999) {
      update(0, center * CHUNK_LENGTH_M + 10, new THREE.Vector3(), true);
    }
  };

  const update = (time: number, currentS: number, focusPos: THREE.Vector3, forceSync = false) => {
    waterUniforms.uTime.value = time;
    const centerChunk = Math.floor(currentS / CHUNK_LENGTH_M);
    const keepMin = Math.max(minChunk, centerChunk - CHUNK_BEHIND);
    const keepMax = Math.min(maxChunk, centerChunk + CHUNK_AHEAD);

    if (forceSync || centerChunk !== lastCenterChunk) {
      lastCenterChunk = centerChunk;
      for (const [idx, ch] of activeChunks) {
        if (idx < keepMin || idx > keepMax) {
          group.remove(ch.group);
          ch.dispose();
          activeChunks.delete(idx);
        }
      }
    }

    let built = 0;
    for (let idx = keepMin; idx <= keepMax; idx++) {
      if (activeChunks.has(idx)) continue;
      const ch = buildChunk(idx);
      activeChunks.set(idx, ch);
      group.add(ch.group);
      built++;
      if (!forceSync && built >= 1) break;
    }

    // Move the 6 pooled real PointLights onto the closest active street lamps at night
    if (!isNight) {
      for (let i = 0; i < MAX_ACTIVE_POINT_LIGHTS; i++) pooledLights[i].intensity = 0;
      return;
    }
    for (let i = 0; i < MAX_ACTIVE_POINT_LIGHTS; i++) {
      nearestDist[i] = Infinity;
      nearestPos[i] = null;
    }
    for (const ch of activeChunks.values()) {
      const lamps = ch.lampWorldPositions;
      for (let j = 0; j < lamps.length; j++) {
        const lp = lamps[j];
        const dx = lp.x - focusPos.x;
        const dy = lp.y - focusPos.y;
        const dz = lp.z - focusPos.z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 >= nearestDist[MAX_ACTIVE_POINT_LIGHTS - 1]) continue;
        // Insert sorted
        let slot = MAX_ACTIVE_POINT_LIGHTS - 1;
        while (slot > 0 && d2 < nearestDist[slot - 1]) {
          nearestDist[slot] = nearestDist[slot - 1];
          nearestPos[slot] = nearestPos[slot - 1];
          slot--;
        }
        nearestDist[slot] = d2;
        nearestPos[slot] = lp;
      }
    }
    for (let i = 0; i < MAX_ACTIVE_POINT_LIGHTS; i++) {
      const lp = nearestPos[i];
      if (lp) {
        pooledLights[i].position.copy(lp);
        pooledLights[i].intensity = 46;
      } else {
        pooledLights[i].intensity = 0;
      }
    }
  };

  const setWeather = (weather: WeatherPreset) => {
    isNight = weather === 'night';
    for (const ch of activeChunks.values()) {
      for (let i = 0; i < ch.lampMeshes.length; i++) {
        ch.lampMeshes[i].visible = isNight;
      }
    }
    for (let i = 0; i < assets.oldApartmentGlassMats.length; i++) {
      assets.oldApartmentGlassMats[i].emissiveIntensity = isNight ? 1.65 : 0;
    }
    if (!isNight) {
      for (let i = 0; i < MAX_ACTIVE_POINT_LIGHTS; i++) pooledLights[i].intensity = 0;
    }
  };

  const setQuality = (quality: QualityPreset) => {
    const next = quality === 'low' ? 0.45 : quality === 'medium' ? 0.72 : 1.0;
    if (next !== densityScale) {
      densityScale = next;
      rebuildAllForQuality();
    }
  };

  const getPlacementStats = () => {
    const out = { streetLights: 0, apartments: 0, trees: 0, grass: 0, waterfalls: 0, waterTiles: 0 };
    for (const ch of activeChunks.values()) {
      out.streetLights += ch.counts.streetLights;
      out.apartments += ch.counts.apartments;
      out.trees += ch.counts.trees;
      out.grass += ch.counts.grass;
      out.waterfalls += ch.counts.waterfalls;
      out.waterTiles += ch.counts.waterTiles;
    }
    return out;
  };

  update(0, 0, new THREE.Vector3(), true);

  const dispose = () => {
    for (const ch of activeChunks.values()) {
      group.remove(ch.group);
      ch.dispose();
    }
    activeChunks.clear();
    bulbGeo.dispose();
    bulbMat.dispose();
    coneGeo.dispose();
    coneMat.dispose();
    plinthGeo.dispose();
    plinthMat.dispose();
    courtyardMat.dispose();
    stripeMat.dispose();
    mistGeo.dispose();
    mistMat.dispose();
    if (riverWaterMat) riverWaterMat.dispose();
    if (roadWaterMat) roadWaterMat.dispose();
    if (fallWaterMat) fallWaterMat.dispose();
  };

  return { group, update, setWeather, setQuality, getPlacementStats, dispose };
}
