import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { WeatherPreset } from '../types';
import { GAS_STATION_CANOPY_BOUNDS } from './gasStationConfig';

export interface AtmosphereSystem {
  group: THREE.Group;
  setNightStars(starsRoot: THREE.Object3D): void;
  setWeather(weather: WeatherPreset): void;
  update(
    dt: number,
    cameraPos: THREE.Vector3,
    focusPos: THREE.Vector3,
    time: number,
    inTunnel?: boolean
  ): void;
  dispose(): void;
}

export function loadNightStars(): Promise<THREE.Object3D> {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const url = `${import.meta.env.BASE_URL}models/night-stars.glb`;
  return new Promise((resolve, reject) => {
    loader.load(
      url,
      (gltf) => {
        const starMat = new THREE.MeshBasicMaterial({
          color: 0xeaf3ff,
          fog: false,
          depthWrite: false,
          transparent: true,
          opacity: 0.94,
          side: THREE.DoubleSide,
        });
        gltf.scene.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            obj.material = starMat;
            obj.frustumCulled = false;
            obj.renderOrder = -1;
          }
        });
        gltf.scene.scale.setScalar(18.0);
        gltf.scene.frustumCulled = false;
        resolve(gltf.scene);
      },
      undefined,
      reject
    );
  });
}

interface PresetConfig {
  skyTop: string;
  skyMid: string;
  skyBottom: string;
  groundTint: string;
  sunDir: THREE.Vector3;
  sunColor: number;
  sunIntensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  rimColor: number;
  rimIntensity: number;
  fogColor: number;
  fogDensity: number;
  solarGlowAlpha: number;
  stripStrength: number;
  precipMode: 'rain' | 'snow' | 'none';
}

const PRESETS: Record<WeatherPreset, PresetConfig> = {
  monsoon: {
    skyTop: '#6e7b77',
    skyMid: '#94a099',
    skyBottom: '#afb9b1',
    groundTint: '#364038',
    sunDir: new THREE.Vector3(-0.32, 0.72, 0.61),
    sunColor: 0xc2d2d6,
    sunIntensity: 0.65,
    hemiSky: 0xbcc8c0,
    hemiGround: 0x354035,
    hemiIntensity: 1.15,
    rimColor: 0xbdd8ee,
    rimIntensity: 0.62,
    fogColor: 0xafb9b1,
    fogDensity: 0.0040,
    solarGlowAlpha: 0.0,
    stripStrength: 1.0,
    precipMode: 'rain',
  },
  morning: {
    skyTop: '#3e73ab',
    skyMid: '#8cb7dc',
    skyBottom: '#cde0ee',
    groundTint: '#3d4a3a',
    sunDir: new THREE.Vector3(0.50, 0.64, 0.58),
    sunColor: 0xfff3dc,
    sunIntensity: 1.95,
    hemiSky: 0xc0daf0,
    hemiGround: 0x3c4836,
    hemiIntensity: 1.05,
    rimColor: 0xd4e8f8,
    rimIntensity: 0.40,
    fogColor: 0xcde0ee,
    fogDensity: 0.0014,
    solarGlowAlpha: 0.28,
    stripStrength: 0.85,
    precipMode: 'none',
  },
  golden: {
    skyTop: '#2c3b59',
    skyMid: '#9c6e62',
    skyBottom: '#cfa17d',
    groundTint: '#342d2d',
    sunDir: new THREE.Vector3(-0.62, 0.30, 0.72),
    sunColor: 0xffbc80,
    sunIntensity: 1.85,
    hemiSky: 0xdca988,
    hemiGround: 0x322b2c,
    hemiIntensity: 0.95,
    rimColor: 0xc2d8ec,
    rimIntensity: 0.46,
    fogColor: 0xcfa17d,
    fogDensity: 0.0018,
    solarGlowAlpha: 0.32,
    stripStrength: 0.9,
    precipMode: 'none',
  },
  snow: {
    skyTop: '#7d8a8e',
    skyMid: '#a5b1b2',
    skyBottom: '#c0c9c6',
    groundTint: '#555f5d',
    sunDir: new THREE.Vector3(0.22, 0.78, 0.58),
    sunColor: 0xd8e4e8,
    sunIntensity: 0.75,
    hemiSky: 0xc8d4d2,
    hemiGround: 0x4b5654,
    hemiIntensity: 1.25,
    rimColor: 0xd2e6f5,
    rimIntensity: 0.52,
    fogColor: 0xc0c9c6,
    fogDensity: 0.0044,
    solarGlowAlpha: 0.0,
    stripStrength: 0.95,
    precipMode: 'snow',
  },
  night: {
    skyTop: '#03060f',
    skyMid: '#091326',
    skyBottom: '#111e33',
    groundTint: '#080d14',
    sunDir: new THREE.Vector3(-0.35, 0.62, 0.70),
    sunColor: 0x6f92cc,
    sunIntensity: 0.34,
    hemiSky: 0x1d2e4d,
    hemiGround: 0x0a0f14,
    hemiIntensity: 0.38,
    rimColor: 0x6a96cc,
    rimIntensity: 0.58,
    fogColor: 0x0c1424,
    fogDensity: 0.0025,
    solarGlowAlpha: 0.16,
    stripStrength: 0.55,
    precipMode: 'none',
  },
};

function drawOvercastSky(
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  cfg: PresetConfig
): void {
  const w = canvas.width;
  const h = canvas.height;
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0.0, cfg.skyTop);
  grad.addColorStop(0.32, cfg.skyMid);
  grad.addColorStop(0.50, cfg.skyBottom);
  grad.addColorStop(0.64, cfg.skyBottom);
  grad.addColorStop(1.0, cfg.groundTint);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  if (cfg.skyTop === '#03060f') {
    // Pale moon disc + soft halo (3D stars come from night-stars.glb)
    const moonX = w * 0.62;
    const moonY = h * 0.22;
    const halo = ctx.createRadialGradient(moonX, moonY, 6, moonX, moonY, 64);
    halo.addColorStop(0, 'rgba(212, 228, 255, 0.45)');
    halo.addColorStop(0.35, 'rgba(130, 165, 225, 0.14)');
    halo.addColorStop(1, 'rgba(12, 20, 36, 0)');
    ctx.fillStyle = halo;
    ctx.fillRect(moonX - 70, moonY - 70, 140, 140);
    ctx.fillStyle = 'rgba(232, 240, 255, 0.92)';
    ctx.beginPath();
    ctx.arc(moonX, moonY, 8.5, 0, Math.PI * 2);
    ctx.fill();
  } else if (cfg.solarGlowAlpha === 0) {
    for (let i = 0; i < 42; i++) {
      const cx = ((i * 97) % 100) * 0.01 * w;
      const cy = ((i * 37) % 42) * 0.01 * h;
      const rx = 55 + ((i * 23) % 70);
      const ry = 18 + ((i * 11) % 24);
      const g = ctx.createRadialGradient(cx, cy, 4, cx, cy, rx);
      const tone = i % 2 === 0 ? 'rgba(92, 104, 99, 0.09)' : 'rgba(202, 212, 205, 0.07)';
      g.addColorStop(0, tone);
      g.addColorStop(1, 'rgba(175, 185, 177, 0)');
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(1, ry / rx);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(0, 0, rx, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  } else {
    const sunGlow = ctx.createRadialGradient(w * 0.5, h * 0.45, 10, w * 0.5, h * 0.45, 160);
    sunGlow.addColorStop(0, `rgba(255, 245, 224, ${cfg.solarGlowAlpha})`);
    sunGlow.addColorStop(1, 'rgba(255, 245, 224, 0)');
    ctx.fillStyle = sunGlow;
    ctx.fillRect(0, 0, w, h);
  }
}

/**
 * Dedicated studio-like environment map with soft overhead light strips
 * strictly in the upper hemisphere so curved body panels & alloy rims catch
 * sleek reflections while the wet road retains its soft glare-free look.
 */
function drawStudioEnvMap(
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  cfg: PresetConfig
): void {
  drawOvercastSky(canvas, ctx, cfg);
  const w = canvas.width;
  const h = canvas.height;
  const s = cfg.stripStrength;

  // Soft studio softbox strips separated by subtle dark contrast bands (upper hemisphere only)
  const strips: Array<{ yCenter: number; height: number; alpha: number }> = [
    { yCenter: 0.11, height: 0.08, alpha: 0.42 * s },
    { yCenter: 0.24, height: 0.07, alpha: 0.34 * s },
    { yCenter: 0.36, height: 0.055, alpha: 0.24 * s },
  ];

  // Subtle dark band between strips for crisp automotive curve definition
  ctx.fillStyle = `rgba(28, 36, 34, ${0.22 * s})`;
  ctx.fillRect(0, h * 0.155, w, h * 0.045);
  ctx.fillRect(0, h * 0.285, w, h * 0.04);

  for (const st of strips) {
    const y0 = (st.yCenter - st.height * 0.5) * h;
    const y1 = (st.yCenter + st.height * 0.5) * h;
    const g = ctx.createLinearGradient(0, y0, 0, y1);
    g.addColorStop(0.0, 'rgba(242, 248, 245, 0)');
    g.addColorStop(0.35, `rgba(242, 248, 245, ${st.alpha})`);
    g.addColorStop(0.65, `rgba(242, 248, 245, ${st.alpha})`);
    g.addColorStop(1.0, 'rgba(242, 248, 245, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, y0, w, y1 - y0);
  }
}

export function createAtmosphere(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer
): AtmosphereSystem {
  const group = new THREE.Group();
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const sunLight = new THREE.DirectionalLight(0xc2d2d6, 0.65);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(1024, 1024);
  sunLight.shadow.camera.near = 2;
  sunLight.shadow.camera.far = 130;
  sunLight.shadow.camera.left = -34;
  sunLight.shadow.camera.right = 34;
  sunLight.shadow.camera.top = 34;
  sunLight.shadow.camera.bottom = -34;
  sunLight.shadow.bias = -0.0006;
  sunLight.shadow.normalBias = 0.03;
  sunLight.shadow.radius = 4;
  group.add(sunLight);
  group.add(sunLight.target);

  const hemiLight = new THREE.HemisphereLight(0xbcc8c0, 0x354035, 1.15);
  group.add(hemiLight);

  // Soft cool rim light separating car silhouette from dark forest background
  const rimLight = new THREE.DirectionalLight(
    PRESETS.monsoon.rimColor,
    PRESETS.monsoon.rimIntensity
  );
  rimLight.castShadow = false;
  group.add(rimLight);
  group.add(rimLight.target);

  const fog = new THREE.FogExp2(PRESETS.monsoon.fogColor, PRESETS.monsoon.fogDensity);
  const bgColor = new THREE.Color(PRESETS.monsoon.fogColor);
  scene.fog = fog;
  scene.background = bgColor;

  // Natural overcast sky dome canvas & texture
  const skyCanvas = document.createElement('canvas');
  skyCanvas.width = 512;
  skyCanvas.height = 256;
  const skyCtx = skyCanvas.getContext('2d')!;
  const skyTex = new THREE.CanvasTexture(skyCanvas);
  skyTex.colorSpace = THREE.SRGBColorSpace;
  skyTex.mapping = THREE.EquirectangularReflectionMapping;

  // Separate studio-strip canvas & texture for PMREM reflections
  const envCanvas = document.createElement('canvas');
  envCanvas.width = 512;
  envCanvas.height = 256;
  const envCtx = envCanvas.getContext('2d')!;
  const envTex = new THREE.CanvasTexture(envCanvas);
  envTex.colorSpace = THREE.SRGBColorSpace;
  envTex.mapping = THREE.EquirectangularReflectionMapping;

  const skyGeo = new THREE.SphereGeometry(2800, 24, 16);
  const skyMat = new THREE.MeshBasicMaterial({
    map: skyTex,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  group.add(skyDome);

  const rainCount = 650;
  const rainPositions = new Float32Array(rainCount * 6);
  const rainSeeds = new Float32Array(rainCount * 3);
  for (let i = 0; i < rainCount; i++) {
    rainSeeds[i * 3] = (Math.random() - 0.5) * 42;
    rainSeeds[i * 3 + 1] = Math.random() * 22;
    rainSeeds[i * 3 + 2] = (Math.random() - 0.5) * 42;
  }
  const rainGeo = new THREE.BufferGeometry();
  const rainPosAttr = new THREE.BufferAttribute(rainPositions, 3);
  rainGeo.setAttribute('position', rainPosAttr);
  const rainMat = new THREE.LineBasicMaterial({
    color: 0xcad6d2,
    transparent: true,
    opacity: 0.16,
    depthWrite: false,
  });
  const rainLines = new THREE.LineSegments(rainGeo, rainMat);
  rainLines.frustumCulled = false;
  group.add(rainLines);

  const snowCount = 700;
  const snowPositions = new Float32Array(snowCount * 3);
  const snowOffsets = new Float32Array(snowCount * 3);
  for (let i = 0; i < snowCount; i++) {
    snowOffsets[i * 3] = (Math.random() - 0.5) * 65;
    snowOffsets[i * 3 + 1] = Math.random() * 30;
    snowOffsets[i * 3 + 2] = (Math.random() - 0.5) * 65;
  }
  const snowGeo = new THREE.BufferGeometry();
  const snowPosAttr = new THREE.BufferAttribute(snowPositions, 3);
  snowGeo.setAttribute('position', snowPosAttr);
  const snowMat = new THREE.PointsMaterial({
    color: 0xe6eeec,
    size: 0.28,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
  });
  const snowPoints = new THREE.Points(snowGeo, snowMat);
  snowPoints.frustumCulled = false;
  group.add(snowPoints);

  let currentEnvRT: THREE.WebGLRenderTarget | null = null;
  let activeConfig: PresetConfig = PRESETS.monsoon;
  let activeWeather: WeatherPreset = 'monsoon';
  let starsRoot: THREE.Object3D | null = null;
  const currentSunDir = PRESETS.monsoon.sunDir.clone().normalize();

  const setNightStars = (stars: THREE.Object3D) => {
    if (starsRoot) group.remove(starsRoot);
    starsRoot = stars;
    starsRoot.visible = activeWeather === 'night';
    group.add(starsRoot);
  };

  const setWeather = (weather: WeatherPreset) => {
    activeWeather = weather;
    const cfg = PRESETS[weather];
    activeConfig = cfg;
    currentSunDir.copy(cfg.sunDir).normalize();

    sunLight.color.setHex(cfg.sunColor);
    sunLight.intensity = cfg.sunIntensity;
    hemiLight.color.setHex(cfg.hemiSky);
    hemiLight.groundColor.setHex(cfg.hemiGround);
    hemiLight.intensity = cfg.hemiIntensity;
    rimLight.color.setHex(cfg.rimColor);
    rimLight.intensity = cfg.rimIntensity;

    fog.color.setHex(cfg.fogColor);
    fog.density = cfg.fogDensity;
    bgColor.setHex(cfg.fogColor);

    drawOvercastSky(skyCanvas, skyCtx, cfg);
    skyTex.needsUpdate = true;

    drawStudioEnvMap(envCanvas, envCtx, cfg);
    envTex.needsUpdate = true;

    const envRT = pmrem.fromEquirectangular(envTex);
    if (currentEnvRT) currentEnvRT.dispose();
    currentEnvRT = envRT;
    scene.environment = envRT.texture;

    rainLines.visible = cfg.precipMode === 'rain';
    snowPoints.visible = cfg.precipMode === 'snow';
    if (starsRoot) starsRoot.visible = weather === 'night';
  };

  setWeather('monsoon');

  const update = (
    dt: number,
    cameraPos: THREE.Vector3,
    focusPos: THREE.Vector3,
    time: number,
    inTunnel = false
  ) => {
    skyDome.position.copy(cameraPos);
    if (starsRoot) {
      starsRoot.position.copy(cameraPos);
      starsRoot.rotation.y = time * 0.0022;
      starsRoot.visible = activeWeather === 'night' && !inTunnel;
    }

    // Shadow-map texel snapping keeps PCF shadows crisp across 12 km with zero swimming
    const shadowTexel = 96 / 2048;
    const snapX = Math.round(focusPos.x / shadowTexel) * shadowTexel;
    const snapY = Math.round(focusPos.y / shadowTexel) * shadowTexel;
    const snapZ = Math.round(focusPos.z / shadowTexel) * shadowTexel;
    sunLight.target.position.set(snapX, snapY, snapZ);
    sunLight.position.set(
      snapX + currentSunDir.x * 58,
      snapY + currentSunDir.y * 58,
      snapZ + currentSunDir.z * 58
    );
    sunLight.target.updateMatrixWorld();

    // Smoothly darken sky/sun & suppress rain/snow inside the Atal Tunnel
    const k = 1 - Math.exp(-6.0 * Math.max(0.001, dt));
    const targetSunI = inTunnel ? 0.08 : activeConfig.sunIntensity;
    const targetHemiI = inTunnel ? 0.30 : activeConfig.hemiIntensity;
    sunLight.intensity += (targetSunI - sunLight.intensity) * k;
    hemiLight.intensity += (targetHemiI - hemiLight.intensity) * k;
    rainLines.visible = !inTunnel && activeConfig.precipMode === 'rain';
    snowPoints.visible = !inTunnel && activeConfig.precipMode === 'snow';

    // Keep cool rim light positioned ahead, above & slightly offset behind the car silhouette
    let vx = focusPos.x - cameraPos.x;
    let vz = focusPos.z - cameraPos.z;
    const vLen = Math.hypot(vx, vz);
    if (vLen > 0.001) {
      vx /= vLen;
      vz /= vLen;
    } else {
      vx = 0;
      vz = 1;
    }
    rimLight.target.position.copy(focusPos);
    rimLight.position.set(
      focusPos.x + vx * 24 - vz * 14,
      focusPos.y + 13.5,
      focusPos.z + vz * 24 + vx * 14
    );
    rimLight.target.updateMatrixWorld();

    if (!inTunnel && activeConfig.precipMode === 'rain') {
      const cMinX = GAS_STATION_CANOPY_BOUNDS.minX;
      const cMaxX = GAS_STATION_CANOPY_BOUNDS.maxX;
      const cMinZ = GAS_STATION_CANOPY_BOUNDS.minZ;
      const cMaxZ = GAS_STATION_CANOPY_BOUNDS.maxZ;
      const cRoofY = GAS_STATION_CANOPY_BOUNDS.roofY;
      for (let i = 0; i < rainCount; i++) {
        const ox = rainSeeds[i * 3];
        const oy = ((rainSeeds[i * 3 + 1] - time * 30) % 22 + 22) % 22 - 5;
        const oz = rainSeeds[i * 3 + 2];
        const x = cameraPos.x + ox;
        const y = cameraPos.y + oy;
        const z = cameraPos.z + oz;
        // Stop rain falling through the gas station canopy roof onto the car
        if (
          x >= cMinX &&
          x <= cMaxX &&
          z >= cMinZ &&
          z <= cMaxZ &&
          y - 0.60 <= cRoofY
        ) {
          rainPosAttr.setXYZ(i * 2, 0, -999, 0);
          rainPosAttr.setXYZ(i * 2 + 1, 0, -999, 0);
          continue;
        }
        rainPosAttr.setXYZ(i * 2, x, y, z);
        rainPosAttr.setXYZ(i * 2 + 1, x - 0.05, y - 0.58, z - 0.025);
      }
      rainPosAttr.needsUpdate = true;
    } else if (!inTunnel && activeConfig.precipMode === 'snow') {
      const cMinX = GAS_STATION_CANOPY_BOUNDS.minX;
      const cMaxX = GAS_STATION_CANOPY_BOUNDS.maxX;
      const cMinZ = GAS_STATION_CANOPY_BOUNDS.minZ;
      const cMaxZ = GAS_STATION_CANOPY_BOUNDS.maxZ;
      const cRoofY = GAS_STATION_CANOPY_BOUNDS.roofY;
      for (let i = 0; i < snowCount; i++) {
        const ox = snowOffsets[i * 3] + Math.sin(time * 0.9 + i) * 1.4;
        const oy = ((snowOffsets[i * 3 + 1] - time * 3.6) % 30 + 30) % 30 - 8;
        const oz = snowOffsets[i * 3 + 2] + Math.cos(time * 0.7 + i * 1.3) * 1.2;
        const x = cameraPos.x + ox;
        const y = cameraPos.y + oy;
        const z = cameraPos.z + oz;
        if (x >= cMinX && x <= cMaxX && z >= cMinZ && z <= cMaxZ && y <= cRoofY) {
          snowPosAttr.setXYZ(i, 0, -999, 0);
          continue;
        }
        snowPosAttr.setXYZ(i, x, y, z);
      }
      snowPosAttr.needsUpdate = true;
    }
  };

  const dispose = () => {
    if (currentEnvRT) currentEnvRT.dispose();
    skyTex.dispose();
    envTex.dispose();
    skyGeo.dispose();
    skyMat.dispose();
    rainGeo.dispose();
    rainMat.dispose();
    snowGeo.dispose();
    snowMat.dispose();
    if (starsRoot) {
      const disposedMats = new Set<THREE.Material>();
      starsRoot.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          if (obj.material instanceof THREE.Material && !disposedMats.has(obj.material)) {
            disposedMats.add(obj.material);
            obj.material.dispose();
          }
        }
      });
    }
    pmrem.dispose();
  };

  return { group, setNightStars, setWeather, update, dispose };
}
