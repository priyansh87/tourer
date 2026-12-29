import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import type { VehicleTelemetry } from '../types';
import { CAR_CATALOG, type CarSpec } from './carCatalog';
import type { InterpolatedPose } from './physics';

export interface CarModel {
  spec: CarSpec;
  root: THREE.Group;
  bodyGroup: THREE.Group;
  exteriorShell: THREE.Group;
  headlightL: THREE.SpotLight;
  headlightR: THREE.SpotLight;
  update(telemetry: VehicleTelemetry, pose: InterpolatedPose, time: number): void;
  setNightMode(isNight: boolean): void;
  setPaintColor(hex: number | null): void;
  setWireframe(enabled: boolean): void;
  dispose(): void;
}

interface WheelRig {
  steerPivot: THREE.Group;
  spinPivot: THREE.Group;
  isFront: boolean;
  restY: number;
}

interface PaintMatRecord {
  mat: THREE.MeshPhysicalMaterial;
  originalColor: THREE.Color;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 128, 14, 64, 128, 118);
  g.addColorStop(0, 'rgba(0,0,0,0.88)');
  g.addColorStop(0.55, 'rgba(0,0,0,0.48)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 256);
  return new THREE.CanvasTexture(c);
}

function toPhysicalClone(
  src: THREE.Material,
  overrides: THREE.MeshPhysicalMaterialParameters
): THREE.MeshPhysicalMaterial {
  const std = src instanceof THREE.MeshStandardMaterial ? src : null;
  const phys = new THREE.MeshPhysicalMaterial({
    name: src.name,
    color: std ? std.color.clone() : new THREE.Color(0xffffff),
    map: std?.map ?? null,
    normalMap: std?.normalMap ?? null,
    roughnessMap: std?.roughnessMap ?? null,
    metalnessMap: std?.metalnessMap ?? null,
    emissive: std ? std.emissive.clone() : new THREE.Color(0x000000),
    emissiveMap: std?.emissiveMap ?? null,
    emissiveIntensity: std ? std.emissiveIntensity : 1.0,
    aoMap: std?.aoMap ?? null,
    alphaMap: std?.alphaMap ?? null,
    roughness: std ? std.roughness : 0.4,
    metalness: std ? std.metalness : 0.0,
    transparent: src.transparent,
    opacity: src.opacity,
    side: src.side,
    ...overrides,
  });
  if (std?.normalScale) {
    phys.normalScale.copy(std.normalScale);
  }
  return phys;
}

/**
 * Splits DB12's combined headlight+taillight BufferGeometry into two material groups
 * by local-world triangle Z centroid so ONLY tail lights brighten on braking.
 */
function splitLightMeshByZ(
  mesh: THREE.Mesh,
  bodyGroup: THREE.Group,
  frontMat: THREE.Material,
  tailMat: THREE.Material
): void {
  const geo = mesh.geometry;
  const posAttr = geo.getAttribute('position') as THREE.BufferAttribute | undefined;
  if (!posAttr) return;

  mesh.updateWorldMatrix(true, false);
  bodyGroup.updateWorldMatrix(true, false);

  const invBody = new THREE.Matrix4().copy(bodyGroup.matrixWorld).invert();
  const toBody = new THREE.Matrix4().multiplyMatrices(invBody, mesh.matrixWorld);

  const indexAttr = geo.getIndex();
  const triCount = indexAttr ? Math.floor(indexAttr.count / 3) : Math.floor(posAttr.count / 3);
  const frontIndices: number[] = [];
  const tailIndices: number[] = [];
  const v = new THREE.Vector3();

  for (let t = 0; t < triCount; t++) {
    const i0 = indexAttr ? indexAttr.getX(t * 3) : t * 3;
    const i1 = indexAttr ? indexAttr.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = indexAttr ? indexAttr.getX(t * 3 + 2) : t * 3 + 2;

    let sumZ = 0;
    v.fromBufferAttribute(posAttr, i0).applyMatrix4(toBody);
    sumZ += v.z;
    v.fromBufferAttribute(posAttr, i1).applyMatrix4(toBody);
    sumZ += v.z;
    v.fromBufferAttribute(posAttr, i2).applyMatrix4(toBody);
    sumZ += v.z;

    if (sumZ / 3 < -0.5) {
      tailIndices.push(i0, i1, i2);
    } else {
      frontIndices.push(i0, i1, i2);
    }
  }

  const combined = new Uint32Array(frontIndices.length + tailIndices.length);
  combined.set(frontIndices, 0);
  combined.set(tailIndices, frontIndices.length);
  geo.setIndex(new THREE.BufferAttribute(combined, 1));
  geo.clearGroups();
  geo.addGroup(0, frontIndices.length, 0);
  geo.addGroup(frontIndices.length, tailIndices.length, 1);
  mesh.material = [frontMat, tailMat];
}

function findNodeByNameOrPattern(
  root: THREE.Object3D,
  exact: string,
  pattern: RegExp
): THREE.Object3D | null {
  const direct = root.getObjectByName(exact);
  if (direct) return direct;
  const sanitized = root.getObjectByName(THREE.PropertyBinding.sanitizeNodeName(exact));
  if (sanitized) return sanitized;
  let found: THREE.Object3D | null = null;
  root.traverse((obj) => {
    if (!found && pattern.test(obj.name)) {
      found = obj;
    }
  });
  return found;
}

const SW_CENTER_X = 0.386;
const SW_CENTER_Y = 0.891;
const SW_CENTER_Z = 0.095;
const SW_RADIUS = 0.205;

function extractDb12SteeringWheel(
  model: THREE.Object3D,
  bodyGroup: THREE.Group,
  steeringWheelSpin: THREE.Group
): THREE.BufferGeometry[] {
  bodyGroup.updateMatrixWorld(true);
  const invBody = new THREE.Matrix4().copy(bodyGroup.matrixWorld).invert();
  const invSpin = new THREE.Matrix4().copy(steeringWheelSpin.matrixWorld).invert();
  const toBody = new THREE.Matrix4();
  const toSpin = new THREE.Matrix4();
  const normalMat = new THREE.Matrix3();
  const v0 = new THREE.Vector3();
  const v1 = new THREE.Vector3();
  const v2 = new THREE.Vector3();
  const nTmp = new THREE.Vector3();

  const candidateMeshes: THREE.Mesh[] = [];
  const nameFilter =
    /Coloured_Material1|InteriorA_Material1|int_Color|Base_Material1|GrilleNoAlpha5/i;
  model.traverse((obj) => {
    if (obj instanceof THREE.Mesh && nameFilter.test(obj.name)) {
      candidateMeshes.push(obj);
    }
  });

  const extractedGeos: THREE.BufferGeometry[] = [];
  for (let mIdx = 0; mIdx < candidateMeshes.length; mIdx++) {
    const mesh = candidateMeshes[mIdx];
    const geo = mesh.geometry;
    const pos = geo.getAttribute('position') as THREE.BufferAttribute | undefined;
    if (!pos) continue;
    const nrm = geo.getAttribute('normal') as THREE.BufferAttribute | undefined;
    const uv = geo.getAttribute('uv') as THREE.BufferAttribute | undefined;
    const idx = geo.getIndex();

    toBody.multiplyMatrices(invBody, mesh.matrixWorld);
    toSpin.multiplyMatrices(invSpin, mesh.matrixWorld);
    normalMat.getNormalMatrix(toSpin);

    const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
    const keepIdx: number[] = [];
    const swPos: number[] = [];
    const swNrm: number[] = [];
    const swUv: number[] = [];
    let moved = 0;

    for (let t = 0; t < triCount; t++) {
      const i0 = idx ? idx.getX(t * 3) : t * 3;
      const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;

      v0.fromBufferAttribute(pos, i0).applyMatrix4(toBody);
      v1.fromBufferAttribute(pos, i1).applyMatrix4(toBody);
      v2.fromBufferAttribute(pos, i2).applyMatrix4(toBody);

      const cx = (v0.x + v1.x + v2.x) / 3;
      const cy = (v0.y + v1.y + v2.y) / 3;
      const cz = (v0.z + v1.z + v2.z) / 3;
      const r = Math.hypot(cx - SW_CENTER_X, cy - SW_CENTER_Y);

      if (cz >= 0.015 && cz <= 0.195 && cy >= 0.705 && cy <= 1.075 && r <= SW_RADIUS) {
        moved++;
        const verts = [i0, i1, i2];
        for (let k = 0; k < 3; k++) {
          const vi = verts[k];
          v0.fromBufferAttribute(pos, vi).applyMatrix4(toSpin);
          swPos.push(v0.x, v0.y, v0.z);
          if (nrm) {
            nTmp.fromBufferAttribute(nrm, vi).applyMatrix3(normalMat).normalize();
            swNrm.push(nTmp.x, nTmp.y, nTmp.z);
          }
          if (uv) {
            swUv.push(uv.getX(vi), uv.getY(vi));
          }
        }
      } else {
        keepIdx.push(i0, i1, i2);
      }
    }

    if (moved === 0) continue;

    const keepArr =
      pos.count > 65535 ? new Uint32Array(keepIdx) : new Uint16Array(keepIdx);
    geo.setIndex(new THREE.BufferAttribute(keepArr, 1));

    const swGeo = new THREE.BufferGeometry();
    swGeo.setAttribute('position', new THREE.Float32BufferAttribute(swPos, 3));
    if (swNrm.length > 0) {
      swGeo.setAttribute('normal', new THREE.Float32BufferAttribute(swNrm, 3));
    } else {
      swGeo.computeVertexNormals();
    }
    if (swUv.length > 0) {
      swGeo.setAttribute('uv', new THREE.Float32BufferAttribute(swUv, 2));
    }
    extractedGeos.push(swGeo);

    const swMesh = new THREE.Mesh(swGeo, mesh.material);
    swMesh.castShadow = false;
    swMesh.receiveShadow = true;
    steeringWheelSpin.add(swMesh);
  }

  return extractedGeos;
}

function drawClusterScreen(
  ctx: CanvasRenderingContext2D,
  speedInt: number,
  gearText: string,
  rpmNorm: number,
  boostPsi: number,
  maxBoostPsi: number,
  redlineRpm: number
): void {
  const w = 512;
  const h = 192;
  ctx.fillStyle = '#070a0f';
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = '#1e2934';
  ctx.lineWidth = 4;
  ctx.strokeRect(4, 4, w - 8, h - 8);

  const barX = 24;
  const barY = 20;
  const barW = w - 48;
  const barH = 18;
  ctx.fillStyle = '#182028';
  ctx.fillRect(barX, barY, barW, barH);
  const clampedRpm = Math.max(0.03, Math.min(1, rpmNorm));
  const rpmGrad = ctx.createLinearGradient(barX, 0, barX + barW, 0);
  rpmGrad.addColorStop(0.0, '#27d980');
  rpmGrad.addColorStop(0.68, '#f5c231');
  rpmGrad.addColorStop(0.88, '#ff5b2e');
  rpmGrad.addColorStop(1.0, '#ff2626');
  ctx.fillStyle = rpmGrad;
  ctx.fillRect(barX, barY, barW * clampedRpm, barH);

  ctx.fillStyle = '#f4f8fc';
  ctx.font = '800 84px monospace';
  ctx.textAlign = 'center';
  ctx.fillText(`${speedInt}`, w * 0.5, 132);
  ctx.fillStyle = '#8b99aa';
  ctx.font = '700 22px sans-serif';
  ctx.fillText('KM/H', w * 0.5, 166);

  ctx.fillStyle = '#f5c231';
  ctx.font = '800 72px monospace';
  ctx.textAlign = 'left';
  ctx.fillText(gearText, 36, 136);
  ctx.fillStyle = '#7e8c9d';
  ctx.font = '700 18px sans-serif';
  ctx.fillText('GEAR', 36, 166);

  if (maxBoostPsi > 0) {
    const boostFrac = Math.max(0, Math.min(1, boostPsi / maxBoostPsi));
    ctx.fillStyle = '#4ad0ff';
    ctx.font = '700 36px monospace';
    ctx.textAlign = 'right';
    ctx.fillText(`${Math.round(boostPsi)}`, w - 36, 126);
    ctx.fillStyle = '#7e8c9d';
    ctx.font = '700 18px sans-serif';
    ctx.fillText('PSI', w - 36, 152);
    ctx.fillStyle = '#18242e';
    ctx.fillRect(w - 134, 162, 98, 8);
    ctx.fillStyle = '#38c7ff';
    ctx.fillRect(w - 134, 162, 98 * boostFrac, 8);
  } else {
    ctx.fillStyle = '#ff6b4a';
    ctx.font = '700 28px monospace';
    ctx.textAlign = 'right';
    ctx.fillText(`${Math.round(rpmNorm * redlineRpm)}`, w - 36, 124);
    ctx.fillStyle = '#7e8c9d';
    ctx.font = '700 16px sans-serif';
    ctx.fillText(`NA · ${Math.round(redlineRpm / 1000)}K`, w - 36, 152);
  }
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
  if (mat instanceof THREE.MeshPhysicalMaterial) {
    maps.push(mat.clearcoatNormalMap, mat.clearcoatRoughnessMap);
  }
  for (let i = 0; i < maps.length; i++) {
    const tex = maps[i];
    if (tex) {
      tex.anisotropy = aniso;
      tex.needsUpdate = true;
    }
  }
}

export async function loadCarModel(
  spec: CarSpec = CAR_CATALOG.db12,
  maxAnisotropy = 4,
  onProgress?: (percent: number) => void
): Promise<CarModel> {
  await MeshoptDecoder.ready;

  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);

  const modelUrl = `${import.meta.env.BASE_URL}${spec.modelFile}`;

  const gltf = await new Promise<Awaited<ReturnType<GLTFLoader['loadAsync']>>>(
    (resolve, reject) => {
      loader.load(
        modelUrl,
        (result) => resolve(result),
        (event) => {
          if (onProgress && event.lengthComputable && event.total > 0) {
            onProgress(Math.min(99, Math.round((event.loaded / event.total) * 100)));
          }
        },
        (err) => reject(err instanceof Error ? err : new Error(`Failed to load ${spec.name}`))
      );
    }
  );

  const root = new THREE.Group();
  root.name = `car-${spec.id}`;
  const bodyGroup = new THREE.Group();
  const exteriorShell = new THREE.Group();
  bodyGroup.add(exteriorShell);
  root.add(bodyGroup);

  const model = gltf.scene;
  exteriorShell.add(model);

  // Auto-scale to real length, keep +Z forward, center X/Z, ground tyres at Y = 0
  model.updateMatrixWorld(true);
  const rawBox = new THREE.Box3().setFromObject(model);
  const rawSize = new THREE.Vector3();
  rawBox.getSize(rawSize);

  const scaleFactor = spec.targetLengthM / Math.max(0.0001, rawSize.z);
  model.scale.setScalar(scaleFactor);
  model.updateMatrixWorld(true);

  const scaledBox = new THREE.Box3().setFromObject(model);
  const scaledCenter = new THREE.Vector3();
  scaledBox.getCenter(scaledCenter);
  model.position.set(-scaledCenter.x, -scaledBox.min.y, -scaledCenter.z);
  root.updateMatrixWorld(true);

  const allMaterials = new Set<THREE.Material>();
  const paintMaterials: PaintMatRecord[] = [];
  const tailLightMats: THREE.MeshStandardMaterial[] = [];
  const headLightMats: THREE.MeshStandardMaterial[] = [];
  let db12FrontLightMat: THREE.MeshStandardMaterial | null = null;
  let db12TailLightMat: THREE.MeshStandardMaterial | null = null;
  const replacedMaterials: THREE.Material[] = [];

  const disposeOld = (old: THREE.Material) => {
    replacedMaterials.push(old);
  };

  model.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    obj.castShadow = true;
    obj.receiveShadow = true;
    obj.frustumCulled = false;

    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    const updatedMats: THREE.Material[] = mats.map((m) => {
      const name = m.name || '';

      // Body paint (clearcoat 1.0 + live swatch recolor support!)
      if (spec.paintMatPattern.test(name)) {
        const phys = toPhysicalClone(m, {
          clearcoat: 1.0,
          clearcoatRoughness: 0.08,
          roughness: 0.26,
          envMapIntensity: 1.7,
        });
        paintMaterials.push({ mat: phys, originalColor: phys.color.clone() });
        disposeOld(m);
        allMaterials.add(phys);
        return phys;
      }

      // Red tail-light glass & emissive brake strips
      if (/red_glass|EXT_GLASS_RED|Tailght_EMISSIVE|EXT_TL_THIRD_BRAKE|Brake2Mtl|Rright1Mtl/i.test(name)) {
        const isGlass = /glass/i.test(name);
        const phys = toPhysicalClone(m, {
          color: new THREE.Color(0x9a0a0a),
          emissive: new THREE.Color(0xff1414),
          emissiveIntensity: 1.4,
          transparent: isGlass,
          opacity: isGlass ? 0.72 : 1.0,
          roughness: isGlass ? 0.06 : 0.25,
          metalness: 0.05,
          clearcoat: 1.0,
          envMapIntensity: 1.9,
          depthWrite: !isGlass,
        });
        tailLightMats.push(phys);
        disposeOld(m);
        allMaterials.add(phys);
        return phys;
      }

      // Headlight LEDs & DRLs
      if (/Headlight_led|EXT_HL_DRL|EXT_EMISSIVE_STRIP|Runl1Mtl/i.test(name) && m instanceof THREE.MeshStandardMaterial) {
        const hm = m.clone();
        hm.emissive = new THREE.Color(0xeef6ff);
        hm.emissiveIntensity = 1.6;
        hm.envMapIntensity = 1.4;
        headLightMats.push(hm);
        disposeOld(m);
        allMaterials.add(hm);
        return hm;
      }

      // Transparent reflective windows & light covers
      if (spec.windowMatPattern.test(name) || spec.headLensMatPattern.test(name)) {
        const isHeadLens = spec.headLensMatPattern.test(name);
        const phys = toPhysicalClone(m, {
          transparent: true,
          opacity: isHeadLens ? 0.28 : 0.22,
          roughness: 0.04,
          metalness: 0.06,
          clearcoat: 1.0,
          clearcoatRoughness: 0.02,
          envMapIntensity: 2.1,
          depthWrite: false,
        });
        disposeOld(m);
        allMaterials.add(phys);
        return phys;
      }

      // Metallic alloy rims
      if (spec.rimMatPattern.test(name)) {
        const phys = toPhysicalClone(m, {
          metalness: 0.88,
          roughness: 0.22,
          envMapIntensity: 1.5,
        });
        disposeOld(m);
        allMaterials.add(phys);
        return phys;
      }

      // DB12 combined Light_Geo material split by Z
      if (spec.id === 'db12' && /LightA_Material/i.test(name) && m instanceof THREE.MeshStandardMaterial) {
        const fm = m.clone();
        fm.envMapIntensity = 1.4;
        fm.emissiveIntensity = 1.35;
        const tm = m.clone();
        tm.envMapIntensity = 1.4;
        tm.emissive = new THREE.Color(0xff1818);
        tm.emissiveIntensity = 1.6;
        db12FrontLightMat = fm;
        db12TailLightMat = tm;
        headLightMats.push(fm);
        tailLightMats.push(tm);
        disposeOld(m);
        allMaterials.add(fm);
        allMaterials.add(tm);
        return fm;
      }

      if (m instanceof THREE.MeshStandardMaterial) {
        m.envMapIntensity = Math.max(m.envMapIntensity, 1.0);
      }
      allMaterials.add(m);
      return m;
    });

    obj.material = Array.isArray(obj.material) ? updatedMats : updatedMats[0];

    if (spec.id === 'db12' && /Light_Geo/i.test(obj.name) && db12FrontLightMat && db12TailLightMat) {
      splitLightMeshByZ(obj, bodyGroup, db12FrontLightMat, db12TailLightMat);
    }
  });

  for (const old of replacedMaterials) old.dispose();
  for (const mat of allMaterials) applyAnisotropy(mat, maxAnisotropy);

  // Create true-center wheel, disc & caliper pivots
  const wheels: WheelRig[] = [];
  const wheelBox = new THREE.Box3();
  const wheelWorldCenter = new THREE.Vector3();
  const wheelLocalCenter = new THREE.Vector3();

  for (const def of spec.wheelDefs) {
    const wheelObj = findNodeByNameOrPattern(model, def.name, def.pattern);
    if (!wheelObj) {
      console.warn(`[${spec.id}] Wheel node not found: ${def.name}`);
      continue;
    }

    root.updateMatrixWorld(true);
    wheelBox.setFromObject(wheelObj);
    wheelBox.getCenter(wheelWorldCenter);

    wheelLocalCenter.copy(wheelWorldCenter);
    bodyGroup.worldToLocal(wheelLocalCenter);

    const steerPivot = new THREE.Group();
    steerPivot.position.copy(wheelLocalCenter);
    bodyGroup.add(steerPivot);

    const spinPivot = new THREE.Group();
    steerPivot.add(spinPivot);
    spinPivot.attach(wheelObj);

    if (def.discPattern) {
      const discObj = findNodeByNameOrPattern(model, '', def.discPattern);
      if (discObj) {
        spinPivot.attach(discObj);
      }
    }

    if (def.isFront && def.caliperName) {
      const calObj = findNodeByNameOrPattern(model, def.caliperName, def.caliperPattern);
      if (calObj) {
        steerPivot.attach(calObj);
      }
    }

    wheels.push({ steerPivot, spinPivot, isFront: def.isFront, restY: steerPivot.position.y });
  }

  // Steering wheel rotation pivot
  const steeringColumnPivot = new THREE.Group();
  steeringColumnPivot.name = 'steering-column-pivot';
  const swPos = spec.steeringPivotPos ?? [SW_CENTER_X, SW_CENTER_Y, SW_CENTER_Z];
  steeringColumnPivot.position.set(swPos[0], swPos[1], swPos[2]);
  steeringColumnPivot.rotation.set(spec.steeringTiltX, 0, 0);
  bodyGroup.add(steeringColumnPivot);

  const steeringWheelSpin = new THREE.Group();
  steeringWheelSpin.name = 'steering-wheel-spin';
  steeringColumnPivot.add(steeringWheelSpin);
  let extractedSteeringGeos: THREE.BufferGeometry[] = [];

  if (spec.steeringMode === 'extract_db12') {
    root.updateMatrixWorld(true);
    extractedSteeringGeos = extractDb12SteeringWheel(model, bodyGroup, steeringWheelSpin);
  } else if (spec.steeringNodePattern) {
    const steerObj = findNodeByNameOrPattern(model, '', spec.steeringNodePattern);
    if (steerObj) {
      root.updateMatrixWorld(true);
      const sb = new THREE.Box3().setFromObject(steerObj);
      const sc = new THREE.Vector3();
      sb.getCenter(sc);
      bodyGroup.worldToLocal(sc);
      steeringColumnPivot.position.copy(sc);
      steeringColumnPivot.updateMatrixWorld(true);
      steeringWheelSpin.attach(steerObj);
    }
  }

  // Live digital instrument cluster mounted in the binnacle (synced with HUD)
  const clusterCanvas = document.createElement('canvas');
  clusterCanvas.width = 512;
  clusterCanvas.height = 192;
  const clusterCtx = clusterCanvas.getContext('2d')!;
  const clusterTex = new THREE.CanvasTexture(clusterCanvas);
  clusterTex.colorSpace = THREE.SRGBColorSpace;
  clusterTex.anisotropy = maxAnisotropy;
  const clusterGeo = new THREE.PlaneGeometry(spec.clusterSize[0], spec.clusterSize[1]);
  const clusterMat = new THREE.MeshBasicMaterial({
    map: clusterTex,
    toneMapped: false,
  });
  const clusterMesh = new THREE.Mesh(clusterGeo, clusterMat);
  clusterMesh.name = 'incar-cluster-screen';
  clusterMesh.position.set(spec.clusterPos[0], spec.clusterPos[1], spec.clusterPos[2]);
  clusterMesh.lookAt(spec.driverCam[0], spec.driverCam[1], spec.driverCam[2]);
  bodyGroup.add(clusterMesh);

  let lastClusterSpeed = -1;
  let lastClusterGear = '';
  let lastClusterRpmQ = -1;
  let lastClusterBoostQ = -1;
  drawClusterScreen(clusterCtx, 0, '1', 0.12, 0, spec.maxBoostPsi, spec.redlineRpm);
  clusterTex.needsUpdate = true;

  // Dual forward headlight beams
  const makeSpot = (x: number) => {
    const spot = new THREE.SpotLight(0xeef6ff, 44, 95, Math.PI * 0.21, 0.55, 1.35);
    spot.position.set(x, 0.72, spec.targetLengthM * 0.45);
    spot.target.position.set(x * 0.6, 0.1, 25);
    bodyGroup.add(spot);
    bodyGroup.add(spot.target);
    return spot;
  };
  const headlightL = makeSpot(0.68);
  const headlightR = makeSpot(-0.68);

  // Soft contact shadow grounded right under the tyres
  const shadowTex = createContactShadowTexture();
  shadowTex.anisotropy = maxAnisotropy;
  const shadowGeo = new THREE.PlaneGeometry(2.55, spec.targetLengthM + 0.55);
  const shadowMat = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    opacity: 0.78,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const shadowPlane = new THREE.Mesh(shadowGeo, shadowMat);
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.position.set(0, 0.025, 0.02);
  root.add(shadowPlane);

  if (onProgress) onProgress(100);

  const setNightMode = (isNight: boolean) => {
    const intensity = isNight ? 120 : 44;
    const dist = isNight ? 145 : 95;
    const angle = isNight ? Math.PI * 0.25 : Math.PI * 0.21;
    headlightL.intensity = intensity;
    headlightR.intensity = intensity;
    headlightL.distance = dist;
    headlightR.distance = dist;
    headlightL.angle = angle;
    headlightR.angle = angle;
  };

  const setPaintColor = (hex: number | null) => {
    for (let i = 0; i < paintMaterials.length; i++) {
      const rec = paintMaterials[i];
      if (hex === null) {
        rec.mat.color.copy(rec.originalColor);
      } else {
        rec.mat.color.setHex(hex);
      }
    }
  };

  const update = (telemetry: VehicleTelemetry, pose: InterpolatedPose, _time: number) => {
    root.position.copy(pose.position);
    root.quaternion.copy(pose.quaternion);

    bodyGroup.position.set(0, 0, 0);
    bodyGroup.rotation.set(0, 0, 0);

    for (let i = 0; i < wheels.length; i++) {
      const w = wheels[i];
      w.steerPivot.position.y = w.restY + (pose.wheelOffsetsY[i] ?? 0);
      w.spinPivot.rotation.x = pose.wheelSpin;
      if (w.isFront) {
        w.steerPivot.rotation.y = pose.visualSteerAngle;
      }
    }

    steeringWheelSpin.rotation.z = -telemetry.steerInput * 2.4;

    const spdInt = Math.max(0, Math.round(telemetry.speedKmh));
    const gearText = telemetry.gear === -1 ? 'R' : `${telemetry.gear}`;
    const rpmQ = Math.round((telemetry.rpm / telemetry.redlineRpm) * 100);
    const boostQ = Math.round(telemetry.boostPsi);
    if (
      spdInt !== lastClusterSpeed ||
      gearText !== lastClusterGear ||
      rpmQ !== lastClusterRpmQ ||
      boostQ !== lastClusterBoostQ
    ) {
      lastClusterSpeed = spdInt;
      lastClusterGear = gearText;
      lastClusterRpmQ = rpmQ;
      lastClusterBoostQ = boostQ;
      drawClusterScreen(
        clusterCtx,
        spdInt,
        gearText,
        telemetry.rpm / telemetry.redlineRpm,
        telemetry.boostPsi,
        telemetry.maxBoostPsi,
        telemetry.redlineRpm
      );
      clusterTex.needsUpdate = true;
    }

    const tailIntensity = telemetry.braking
      ? 4.8
      : telemetry.headlightsOn
        ? 1.5
        : 0.45;
    for (let i = 0; i < tailLightMats.length; i++) {
      tailLightMats[i].emissiveIntensity = tailIntensity;
    }
    const headIntensity = telemetry.headlightsOn ? 1.5 : 0.15;
    for (let i = 0; i < headLightMats.length; i++) {
      headLightMats[i].emissiveIntensity = headIntensity;
    }

    headlightL.visible = telemetry.headlightsOn;
    headlightR.visible = telemetry.headlightsOn;
  };

  const setWireframe = (enabled: boolean) => {
    for (const m of allMaterials) {
      if (
        m instanceof THREE.MeshStandardMaterial ||
        m instanceof THREE.MeshBasicMaterial
      ) {
        m.wireframe = enabled;
      }
    }
  };

  const dispose = () => {
    const geos = new Set<THREE.BufferGeometry>();
    const texs = new Set<THREE.Texture>();
    model.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        geos.add(obj.geometry);
      }
    });
    for (const g of geos) g.dispose();
    for (const m of allMaterials) {
      if (m instanceof THREE.MeshStandardMaterial) {
        if (m.map) texs.add(m.map);
        if (m.normalMap) texs.add(m.normalMap);
        if (m.roughnessMap) texs.add(m.roughnessMap);
        if (m.metalnessMap) texs.add(m.metalnessMap);
        if (m.emissiveMap) texs.add(m.emissiveMap);
        if (m.aoMap) texs.add(m.aoMap);
      }
      m.dispose();
    }
    for (const t of texs) t.dispose();
    shadowGeo.dispose();
    shadowMat.dispose();
    shadowTex.dispose();
    clusterGeo.dispose();
    clusterMat.dispose();
    clusterTex.dispose();
    for (let i = 0; i < extractedSteeringGeos.length; i++) {
      extractedSteeringGeos[i].dispose();
    }
  };

  return {
    spec,
    root,
    bodyGroup,
    exteriorShell,
    headlightL,
    headlightR,
    update,
    setNightMode,
    setPaintColor,
    setWireframe,
    dispose,
  };
}
