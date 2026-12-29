import * as THREE from 'three';
import type { WeatherPreset } from '../types';

export interface AtmosphereSystem {
  group: THREE.Group;
  setWeather(weather: WeatherPreset): void;
  update(dt: number, cameraPos: THREE.Vector3, time: number): void;
}

interface PresetConfig {
  skyTop: string;
  skyMid: string;
  skyBottom: string;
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
  precipMode: 'rain' | 'snow' | 'none';
}

const PRESETS: Record<WeatherPreset, PresetConfig> = {
  monsoon: {
    skyTop: '#233142',
    skyMid: '#4c6075',
    skyBottom: '#8598a8',
    sunDir: new THREE.Vector3(-0.35, 0.55, 0.72),
    sunColor: 0xcfe0f5,
    sunIntensity: 1.9,
    hemiSky: 0x8ea6be,
    hemiGround: 0x2a3338,
    hemiIntensity: 1.15,
    rimColor: 0x9ec4e8,
    rimIntensity: 0.9,
    fogColor: 0x6f8294,
    fogDensity: 0.0024,
    precipMode: 'rain',
  },
  morning: {
    skyTop: '#1f5fa8',
    skyMid: '#7cb1df',
    skyBottom: '#dcebf7',
    sunDir: new THREE.Vector3(0.55, 0.62, 0.56),
    sunColor: 0xfff5e0,
    sunIntensity: 3.1,
    hemiSky: 0xaed4f5,
    hemiGround: 0x3b4836,
    hemiIntensity: 1.0,
    rimColor: 0xdbeeff,
    rimIntensity: 0.75,
    fogColor: 0xb7d0e6,
    fogDensity: 0.00095,
    precipMode: 'none',
  },
  golden: {
    skyTop: '#233252',
    skyMid: '#9a6156',
    skyBottom: '#f2b16d',
    sunDir: new THREE.Vector3(-0.68, 0.24, 0.69),
    sunColor: 0xffb36c,
    sunIntensity: 3.0,
    hemiSky: 0xe6a77e,
    hemiGround: 0x302930,
    hemiIntensity: 0.95,
    rimColor: 0xffcc88,
    rimIntensity: 1.1,
    fogColor: 0xc48b6c,
    fogDensity: 0.00145,
    precipMode: 'none',
  },
  snow: {
    skyTop: '#4c5f73',
    skyMid: '#8fa1b3',
    skyBottom: '#cfd8e2',
    sunDir: new THREE.Vector3(0.2, 0.72, 0.66),
    sunColor: 0xe8f2ff,
    sunIntensity: 2.1,
    hemiSky: 0xd0e0f0,
    hemiGround: 0x4b5660,
    hemiIntensity: 1.35,
    rimColor: 0xe4f0ff,
    rimIntensity: 0.85,
    fogColor: 0xbac7d4,
    fogDensity: 0.0028,
    precipMode: 'snow',
  },
};

function createSkyCanvas(cfg: PresetConfig): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, c.height);
  grad.addColorStop(0.0, cfg.skyTop);
  grad.addColorStop(0.42, cfg.skyMid);
  grad.addColorStop(0.56, cfg.skyBottom);
  grad.addColorStop(0.75, '#4c5660');
  grad.addColorStop(1.0, '#1b2024');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, c.width, c.height);

  // Soft horizon glow / specular reflection band (makes the black Supra SHINE!)
  const sunGlow = ctx.createRadialGradient(
    c.width * 0.5,
    c.height * 0.44,
    8,
    c.width * 0.5,
    c.height * 0.44,
    180
  );
  sunGlow.addColorStop(0, 'rgba(255,255,255,0.75)');
  sunGlow.addColorStop(0.4, 'rgba(255,255,255,0.18)');
  sunGlow.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = sunGlow;
  ctx.fillRect(0, 0, c.width, c.height);

  // Crisp light streak across upper sky for automotive clearcoat highlights
  const strip = ctx.createLinearGradient(0, c.height * 0.25, 0, c.height * 0.36);
  strip.addColorStop(0, 'rgba(255,255,255,0)');
  strip.addColorStop(0.5, 'rgba(255,255,255,0.34)');
  strip.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = strip;
  ctx.fillRect(0, c.height * 0.25, c.width, c.height * 0.11);

  return c;
}

export function createAtmosphere(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer
): AtmosphereSystem {
  const group = new THREE.Group();
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const sunLight = new THREE.DirectionalLight(0xffffff, 2.2);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(1024, 1024);
  sunLight.shadow.camera.near = 2;
  sunLight.shadow.camera.far = 160;
  sunLight.shadow.camera.left = -42;
  sunLight.shadow.camera.right = 42;
  sunLight.shadow.camera.top = 42;
  sunLight.shadow.camera.bottom = -42;
  sunLight.shadow.bias = -0.0008;
  group.add(sunLight);
  group.add(sunLight.target);

  const hemiLight = new THREE.HemisphereLight(0xaad0f0, 0x333c36, 1.1);
  group.add(hemiLight);

  // Back/rim directional light to carve out the glossy black Supra silhouette
  const rimLight = new THREE.DirectionalLight(0xc2dcff, 0.9);
  rimLight.position.set(30, 25, -45);
  group.add(rimLight);

  // Sky dome mesh
  const skyGeo = new THREE.SphereGeometry(2800, 24, 16);
  const skyMat = new THREE.MeshBasicMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  group.add(skyDome);

  // Rain streaks (line segments around camera)
  const rainCount = 900;
  const rainPositions = new Float32Array(rainCount * 6);
  const rainSeeds = new Float32Array(rainCount * 3);
  for (let i = 0; i < rainCount; i++) {
    rainSeeds[i * 3] = (Math.random() - 0.5) * 70;
    rainSeeds[i * 3 + 1] = Math.random() * 34;
    rainSeeds[i * 3 + 2] = (Math.random() - 0.5) * 70;
  }
  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPositions, 3));
  const rainMat = new THREE.LineBasicMaterial({
    color: 0xd0e4ff,
    transparent: true,
    opacity: 0.36,
    depthWrite: false,
  });
  const rainLines = new THREE.LineSegments(rainGeo, rainMat);
  rainLines.frustumCulled = false;
  group.add(rainLines);

  // 3D Snowflakes
  const snowCount = 700;
  const snowPositions = new Float32Array(snowCount * 3);
  const snowOffsets = new Float32Array(snowCount * 3);
  for (let i = 0; i < snowCount; i++) {
    snowOffsets[i * 3] = (Math.random() - 0.5) * 65;
    snowOffsets[i * 3 + 1] = Math.random() * 30;
    snowOffsets[i * 3 + 2] = (Math.random() - 0.5) * 65;
  }
  const snowGeo = new THREE.BufferGeometry();
  snowGeo.setAttribute('position', new THREE.BufferAttribute(snowPositions, 3));
  const snowMat = new THREE.PointsMaterial({
    color: 0xf4f8ff,
    size: 0.34,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
  });
  const snowPoints = new THREE.Points(snowGeo, snowMat);
  snowPoints.frustumCulled = false;
  group.add(snowPoints);

  let currentEnvRT: THREE.WebGLRenderTarget | null = null;
  let currentSkyTex: THREE.CanvasTexture | null = null;
  let activeConfig = PRESETS.monsoon;
  let currentSunDir = PRESETS.monsoon.sunDir.clone().normalize();

  const setWeather = (weather: WeatherPreset) => {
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

    scene.fog = new THREE.FogExp2(cfg.fogColor, cfg.fogDensity);
    scene.background = new THREE.Color(cfg.fogColor);

    const skyCanvas = createSkyCanvas(cfg);
    if (currentSkyTex) currentSkyTex.dispose();
    currentSkyTex = new THREE.CanvasTexture(skyCanvas);
    currentSkyTex.colorSpace = THREE.SRGBColorSpace;
    currentSkyTex.mapping = THREE.EquirectangularReflectionMapping;

    skyMat.map = currentSkyTex;
    skyMat.needsUpdate = true;

    const envRT = pmrem.fromEquirectangular(currentSkyTex);
    if (currentEnvRT) currentEnvRT.dispose();
    currentEnvRT = envRT;
    scene.environment = envRT.texture;

    rainLines.visible = cfg.precipMode === 'rain';
    snowPoints.visible = cfg.precipMode === 'snow';
  };

  setWeather('monsoon');

  const update = (_dt: number, cameraPos: THREE.Vector3, time: number) => {
    skyDome.position.copy(cameraPos);

    // Keep shadow frustum tightly centered around the player
    sunLight.target.position.copy(cameraPos);
    sunLight.position
      .copy(cameraPos)
      .addScaledVector(currentSunDir, 72);
    rimLight.position.set(
      cameraPos.x - currentSunDir.x * 40,
      cameraPos.y + 28,
      cameraPos.z - currentSunDir.z * 40
    );

    if (activeConfig.precipMode === 'rain') {
      const pos = rainGeo.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < rainCount; i++) {
        const ox = rainSeeds[i * 3];
        const oy = ((rainSeeds[i * 3 + 1] - time * 38) % 34 + 34) % 34 - 10;
        const oz = rainSeeds[i * 3 + 2];
        const x = cameraPos.x + ox;
        const y = cameraPos.y + oy;
        const z = cameraPos.z + oz;
        pos.setXYZ(i * 2, x, y, z);
        pos.setXYZ(i * 2 + 1, x - 0.14, y - 1.75, z - 0.08);
      }
      pos.needsUpdate = true;
    } else if (activeConfig.precipMode === 'snow') {
      const pos = snowGeo.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < snowCount; i++) {
        const ox = snowOffsets[i * 3] + Math.sin(time * 0.9 + i) * 1.4;
        const oy = ((snowOffsets[i * 3 + 1] - time * 3.8) % 30 + 30) % 30 - 8;
        const oz = snowOffsets[i * 3 + 2] + Math.cos(time * 0.7 + i * 1.3) * 1.2;
        pos.setXYZ(i, cameraPos.x + ox, cameraPos.y + oy, cameraPos.z + oz);
      }
      pos.needsUpdate = true;
    }
  };

  return { group, setWeather, update };
}
