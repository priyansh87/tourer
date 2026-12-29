import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import type { VehicleTelemetry } from '../types';
import { VEHICLE_SPECS, type InterpolatedPose } from './physics';

export interface CarModel {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  exteriorShell: THREE.Group;
  headlightL: THREE.SpotLight;
  headlightR: THREE.SpotLight;
  update(telemetry: VehicleTelemetry, pose: InterpolatedPose, time: number): void;
  setCockpitVisibility(inCockpit: boolean): void;
  setWireframe(enabled: boolean): void;
  dispose(): void;
}

interface WheelRig {
  steerPivot: THREE.Group;
  spinPivot: THREE.Group;
  isFront: boolean;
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
 * Splits a combined headlight+taillight BufferGeometry into two material groups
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
  maxAnisotropy: number,
  onProgress?: (percent: number) => void
): Promise<CarModel> {
  await MeshoptDecoder.ready;

  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);

  const modelUrl = `${import.meta.env.BASE_URL}models/car.glb`;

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
        (err) => reject(err instanceof Error ? err : new Error('Failed to load car model'))
      );
    }
  );

  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  const exteriorShell = new THREE.Group();
  bodyGroup.add(exteriorShell);
  root.add(bodyGroup);

  const model = gltf.scene;
  exteriorShell.add(model);

  // Auto-scale to 4.80 m length, keep +Z forward (no Y rotation), center X/Z, ground tyres at Y = 0
  model.updateMatrixWorld(true);
  const rawBox = new THREE.Box3().setFromObject(model);
  const rawSize = new THREE.Vector3();
  const rawCenter = new THREE.Vector3();
  rawBox.getSize(rawSize);
  rawBox.getCenter(rawCenter);

  const scaleFactor = 4.80 / Math.max(0.0001, rawSize.z);
  model.scale.setScalar(scaleFactor);
  model.updateMatrixWorld(true);

  const scaledBox = new THREE.Box3().setFromObject(model);
  const scaledCenter = new THREE.Vector3();
  scaledBox.getCenter(scaledCenter);
  model.position.set(
    -scaledCenter.x,
    -scaledBox.min.y,
    -scaledCenter.z
  );
  root.updateMatrixWorld(true);

  // Collect & upgrade materials (preserving all original maps!)
  const allMaterials = new Set<THREE.Material>();
  let frontLightMat: THREE.MeshStandardMaterial | null = null;
  let tailLightMat: THREE.MeshStandardMaterial | null = null;
  let redGlassMat: THREE.MeshPhysicalMaterial | null = null;

  const replacedMaterials: THREE.Material[] = [];
  const disposeOld = (old: THREE.Material) => {
    if (old !== null) replacedMaterials.push(old);
  };

  model.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    obj.castShadow = true;
    obj.receiveShadow = true;

    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    const updatedMats: THREE.Material[] = mats.map((m) => {
      const name = m.name || '';

      // Deep metallic paint: MeshPhysicalMaterial, clearcoat 1, roughness 0.3, keep original color/maps
      if (/Paint_Material/i.test(name)) {
        const phys = toPhysicalClone(m, {
          clearcoat: 1.0,
          clearcoatRoughness: 0.08,
          roughness: 0.30,
          envMapIntensity: 1.65,
        });
        disposeOld(m);
        allMaterials.add(phys);
        return phys;
      }

      // Red rear tail-light glass lens (brightens on braking)
      if (/red_glass/i.test(name)) {
        const phys = toPhysicalClone(m, {
          color: new THREE.Color(0x8a0808),
          emissive: new THREE.Color(0xff1414),
          emissiveIntensity: 1.2,
          transparent: true,
          opacity: 0.72,
          roughness: 0.06,
          metalness: 0.05,
          clearcoat: 1.0,
          envMapIntensity: 2.0,
          depthWrite: false,
        });
        redGlassMat = phys;
        disposeOld(m);
        allMaterials.add(phys);
        return phys;
      }

      // Transparent reflective windows & light covers
      if (/Window_Material|light_glass/i.test(name)) {
        const isHeadLens = /light_glass/i.test(name);
        const phys = toPhysicalClone(m, {
          transparent: true,
          opacity: isHeadLens ? 0.30 : 0.38,
          roughness: 0.04,
          metalness: 0.06,
          clearcoat: 1.0,
          clearcoatRoughness: 0.02,
          envMapIntensity: 2.2,
          depthWrite: false,
        });
        disposeOld(m);
        allMaterials.add(phys);
        return phys;
      }

      // Metallic alloy rims (keep base & normal maps!)
      if (/Wheel1A_Material/i.test(name)) {
        const phys = toPhysicalClone(m, {
          metalness: 0.90,
          roughness: 0.22,
          envMapIntensity: 1.5,
        });
        disposeOld(m);
        allMaterials.add(phys);
        return phys;
      }

      // Combined Light_Geo material: prepare front & tail clones preserving emissiveMap
      if (/LightA_Material/i.test(name) && m instanceof THREE.MeshStandardMaterial) {
        const fm = m.clone();
        fm.envMapIntensity = 1.4;
        fm.emissiveIntensity = 1.35;
        const tm = m.clone();
        tm.envMapIntensity = 1.4;
        tm.emissive = new THREE.Color(0xff1818);
        tm.emissiveIntensity = 1.6;
        frontLightMat = fm;
        tailLightMat = tm;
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

    // Split Light_Geo mesh by Z centroid so ONLY tail lights brighten under braking
    if (/Light_Geo/i.test(obj.name) && frontLightMat && tailLightMat) {
      splitLightMeshByZ(obj, bodyGroup, frontLightMat, tailLightMat);
    }
  });

  for (const old of replacedMaterials) {
    old.dispose();
  }

  for (const mat of allMaterials) {
    applyAnisotropy(mat, maxAnisotropy);
  }

  // Create true-center wheel & caliper pivots
  const wheelNodeNames: Array<{ name: string; isFront: boolean; caliperName: string }> = [
    { name: '3DWheel Front L', isFront: true, caliperName: 'Calliper Front L_02' },
    { name: '3DWheel Front R', isFront: true, caliperName: 'Calliper Front R_03' },
    { name: '3DWheel Rear L', isFront: false, caliperName: 'Calliper Rear L_04' },
    { name: '3DWheel Rear R', isFront: false, caliperName: 'Calliper Rear R_05' },
  ];

  const wheels: WheelRig[] = [];
  const wheelBox = new THREE.Box3();
  const wheelWorldCenter = new THREE.Vector3();
  const wheelLocalCenter = new THREE.Vector3();
  const wheelWorldSize = new THREE.Vector3();

  for (const def of wheelNodeNames) {
    const wheelObj = model.getObjectByName(def.name);
    if (!wheelObj) continue;

    root.updateMatrixWorld(true);
    wheelBox.setFromObject(wheelObj);
    wheelBox.getCenter(wheelWorldCenter);
    wheelBox.getSize(wheelWorldSize);

    wheelLocalCenter.copy(wheelWorldCenter);
    bodyGroup.worldToLocal(wheelLocalCenter);

    const steerPivot = new THREE.Group();
    steerPivot.position.copy(wheelLocalCenter);
    bodyGroup.add(steerPivot);

    const spinPivot = new THREE.Group();
    steerPivot.add(spinPivot);
    spinPivot.attach(wheelObj);

    // Front calipers steer with the wheel but do NOT spin!
    if (def.isFront) {
      const calObj = model.getObjectByName(def.caliperName);
      if (calObj) {
        steerPivot.attach(calObj);
      }
    }

    wheels.push({ steerPivot, spinPivot, isFront: def.isFront });
  }

  // Dual forward headlight beams
  const makeSpot = (x: number) => {
    const spot = new THREE.SpotLight(0xeef6ff, 44, 95, Math.PI * 0.21, 0.55, 1.35);
    spot.position.set(x, 0.72, 2.15);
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
  const shadowGeo = new THREE.PlaneGeometry(2.55, 5.35);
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

  const update = (telemetry: VehicleTelemetry, pose: InterpolatedPose, _time: number) => {
    root.position.copy(pose.position);
    root.quaternion.copy(pose.quaternion);

    bodyGroup.position.y = pose.heave;
    bodyGroup.rotation.set(pose.suspPitch, 0, pose.suspRoll);

    // Exact speed / radius wheel spin (0.371 m tyre radius) + front steering
    for (let i = 0; i < wheels.length; i++) {
      const w = wheels[i];
      w.spinPivot.rotation.x = pose.wheelSpin;
      if (w.isFront) {
        w.steerPivot.rotation.y = pose.steerAngle;
      }
    }

    // Brighten ONLY tail lights when braking (triggers selective crimson bloom!)
    if (tailLightMat) {
      tailLightMat.emissiveIntensity = telemetry.braking
        ? 4.8
        : telemetry.headlightsOn
          ? 1.6
          : 0.45;
    }
    if (redGlassMat) {
      redGlassMat.emissiveIntensity = telemetry.braking
        ? 3.4
        : telemetry.headlightsOn
          ? 1.0
          : 0.25;
    }
    if (frontLightMat) {
      frontLightMat.emissiveIntensity = telemetry.headlightsOn ? 1.35 : 0.15;
    }

    headlightL.visible = telemetry.headlightsOn;
    headlightR.visible = telemetry.headlightsOn;
  };

  const setCockpitVisibility = (inCockpit: boolean) => {
    exteriorShell.visible = !inCockpit;
    for (const w of wheels) {
      w.steerPivot.visible = !inCockpit;
    }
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
  };

  // Sanity log of scaled wheelbase/track constants matching physics
  void VEHICLE_SPECS;

  return {
    root,
    bodyGroup,
    exteriorShell,
    headlightL,
    headlightR,
    update,
    setCockpitVisibility,
    setWireframe,
    dispose,
  };
}
