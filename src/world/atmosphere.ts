import * as THREE from 'three';
import type { WeatherPreset } from '../types';

export interface AtmosphereSystem {
  group: THREE.Group;
  setWeather(weather: WeatherPreset): void;
  update(
    dt: number,
    cameraPos: THREE.Vector3,
    focusPos: THREE.Vector3,
    time: number
  ): void;
  dispose(): void;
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
  fogColor: number;
  fogDensity: number;
  solarGlowAlpha: number;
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
    fogColor: 0xafb9b1,
    fogDensity: 0.0040,
    solarGlowAlpha: 0.0, // Pure soft overcast — zero harsh white glare on wet tarmac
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
    fogColor: 0xcde0ee,
    fogDensity: 0.0014,
    solarGlowAlpha: 0.28,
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
    fogColor: 0xcfa17d,
    fogDensity: 0.0018,
    solarGlowAlpha: 0.32,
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
    fogColor: 0xc0c9c6,
    fogDensity: 0.0044,
    solarGlowAlpha: 0.0,
    precipMode: 'snow',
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
  grad.addColorStop(0.64, cfg.skyBottom); // Exact fogColor match across entire horizon band
  grad.addColorStop(1.0, cfg.groundTint);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Subtle diffused cloud mottling on overcast presets (no bright specular hotspot!)
  if (cfg.solarGlowAlpha === 0) {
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
    // Gentle horizon warmth only for Morning / Golden Hour (never a blown-out glare spot)
    const sunGlow = ctx.createRadialGradient(w * 0.5, h * 0.45, 10, w * 0.5, h * 0.45, 160);
    sunGlow.addColorStop(0, `rgba(255, 245, 224, ${cfg.solarGlowAlpha})`);
    sunGlow.addColorStop(1, 'rgba(255, 245, 224, 0)');
    ctx.fillStyle = sunGlow;
    ctx.fillRect(0, 0, w, h);
  }
}

export function createAtmosphere(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer
): AtmosphereSystem {
  const group = new THREE.Group();
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  // Weak cool overcast directional light with soft PCF shadows following the car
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

  // Soft grey-green overcast hemisphere light
  const hemiLight = new THREE.HemisphereLight(0xbcc8c0, 0x354035, 1.15);
  group.add(hemiLight);

  // Reusable fog & background instances (zero allocations when switching weather)
  const fog = new THREE.FogExp2(PRESETS.monsoon.fogColor, PRESETS.monsoon.fogDensity);
  const bgColor = new THREE.Color(PRESETS.monsoon.fogColor);
  scene.fog = fog;
  scene.background = bgColor;

  // Reusable sky canvas & texture
  const skyCanvas = document.createElement('canvas');
  skyCanvas.width = 512;
  skyCanvas.height = 256;
  const skyCtx = skyCanvas.getContext('2d')!;
  const skyTex = new THREE.CanvasTexture(skyCanvas);
  skyTex.colorSpace = THREE.SRGBColorSpace;
  skyTex.mapping = THREE.EquirectangularReflectionMapping;

  const skyGeo = new THREE.SphereGeometry(2800, 24, 16);
  const skyMat = new THREE.MeshBasicMaterial({
    map: skyTex,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  group.add(skyDome);

  // Thinner, shorter, more transparent rain streaks tightly around the camera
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
  const currentSunDir = PRESETS.monsoon.sunDir.clone().normalize();

  const setWeather = (weather: WeatherPreset) => {
    const cfg = PRESETS[weather];
    activeConfig = cfg;
    currentSunDir.copy(cfg.sunDir).normalize();

    sunLight.color.setHex(cfg.sunColor);
    sunLight.intensity = cfg.sunIntensity;
    hemiLight.color.setHex(cfg.hemiSky);
    hemiLight.groundColor.setHex(cfg.hemiGround);
    hemiLight.intensity = cfg.hemiIntensity;

    fog.color.setHex(cfg.fogColor);
    fog.density = cfg.fogDensity;
    bgColor.setHex(cfg.fogColor);

    drawOvercastSky(skyCanvas, skyCtx, cfg);
    skyTex.needsUpdate = true;

    const envRT = pmrem.fromEquirectangular(skyTex);
    if (currentEnvRT) currentEnvRT.dispose();
    currentEnvRT = envRT;
    scene.environment = envRT.texture;

    rainLines.visible = cfg.precipMode === 'rain';
    snowPoints.visible = cfg.precipMode === 'snow';
  };

  setWeather('monsoon');

  const update = (
    _dt: number,
    cameraPos: THREE.Vector3,
    focusPos: THREE.Vector3,
    time: number
  ) => {
    skyDome.position.copy(cameraPos);

    // Directional PCF soft shadow frustum tracks the car smoothly (zero allocations)
    sunLight.target.position.copy(focusPos);
    sunLight.position.set(
      focusPos.x + currentSunDir.x * 58,
      focusPos.y + currentSunDir.y * 58,
      focusPos.z + currentSunDir.z * 58
    );
    sunLight.target.updateMatrixWorld();

    if (activeConfig.precipMode === 'rain') {
      for (let i = 0; i < rainCount; i++) {
        const ox = rainSeeds[i * 3];
        const oy = ((rainSeeds[i * 3 + 1] - time * 30) % 22 + 22) % 22 - 5;
        const oz = rainSeeds[i * 3 + 2];
        const x = cameraPos.x + ox;
        const y = cameraPos.y + oy;
        const z = cameraPos.z + oz;
        rainPosAttr.setXYZ(i * 2, x, y, z);
        rainPosAttr.setXYZ(i * 2 + 1, x - 0.05, y - 0.58, z - 0.025);
      }
      rainPosAttr.needsUpdate = true;
    } else if (activeConfig.precipMode === 'snow') {
      for (let i = 0; i < snowCount; i++) {
        const ox = snowOffsets[i * 3] + Math.sin(time * 0.9 + i) * 1.4;
        const oy = ((snowOffsets[i * 3 + 1] - time * 3.6) % 30 + 30) % 30 - 8;
        const oz = snowOffsets[i * 3 + 2] + Math.cos(time * 0.7 + i * 1.3) * 1.2;
        snowPosAttr.setXYZ(i, cameraPos.x + ox, cameraPos.y + oy, cameraPos.z + oz);
      }
      snowPosAttr.needsUpdate = true;
    }
  };

  const dispose = () => {
    if (currentEnvRT) currentEnvRT.dispose();
    skyTex.dispose();
    skyGeo.dispose();
    skyMat.dispose();
    rainGeo.dispose();
    rainMat.dispose();
    snowGeo.dispose();
    snowMat.dispose();
    pmrem.dispose();
  };

  return { group, setWeather, update, dispose };
}
