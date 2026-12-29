import * as THREE from 'three';
import type { TrackSpline } from '../track/spline';
import type { VehicleTelemetry, WeatherPreset } from '../types';
import { CAR_CATALOG, type CarSpec } from './carCatalog';

const MAX_PARTICLES = 960;

const FOG_PRESETS: Record<WeatherPreset, { color: number; density: number }> = {
  monsoon: { color: 0xafb9b1, density: 0.0040 },
  morning: { color: 0xcde0ee, density: 0.0014 },
  golden: { color: 0xcfa17d, density: 0.0018 },
  snow: { color: 0xc0c9c6, density: 0.0044 },
  night: { color: 0x0c1424, density: 0.0025 },
};

export interface VehicleEffects {
  group: THREE.Group;
  setCarSpec(spec: CarSpec): void;
  setWeather(weather: WeatherPreset): void;
  update(
    dt: number,
    carPos: THREE.Vector3,
    carQuat: THREE.Quaternion,
    cameraPos: THREE.Vector3,
    telemetry: VehicleTelemetry,
    weather: WeatherPreset,
    time: number
  ): void;
  clear(): void;
  dispose(): void;
}

/**
 * Generates a 512x512 2x2 soft sprite atlas:
 *   Tile 0 (top-left,    uv [0..0.5, 0.5..1]): soft mist / smoke / dust puff
 *   Tile 1 (top-right,   uv [0.5..1, 0.5..1]): fine water droplet cluster
 *   Tile 2 (bottom-left, uv [0..0.5, 0..0.5]): puddle splash fan / spray sheet
 *   Tile 3 (bottom-right,uv [0.5..1, 0..0.5]): small gravel stone / mineral chip
 */
function createParticleAtlasTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;

  const size = 512;
  const cell = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, size, size);

  // Tile 0 (top-left: x=0, y=0): soft organic multi-lobe mist/smoke/dust puff
  const lobes: Array<[number, number, number, number]> = [
    [128, 128, 92, 0.55],
    [98, 114, 62, 0.42],
    [156, 118, 58, 0.40],
    [116, 152, 60, 0.36],
    [146, 146, 56, 0.34],
  ];
  for (let i = 0; i < lobes.length; i++) {
    const [cx, cy, r, a] = lobes[i];
    const g = ctx.createRadialGradient(cx, cy, 4, cx, cy, r);
    g.addColorStop(0.0, `rgba(255,255,255,${a})`);
    g.addColorStop(0.45, `rgba(255,255,255,${(a * 0.62).toFixed(3)})`);
    g.addColorStop(0.78, `rgba(255,255,255,${(a * 0.16).toFixed(3)})`);
    g.addColorStop(1.0, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Tile 1 (top-right: x=256, y=0): fine water droplet cluster
  const drops: Array<[number, number, number, number, number]> = [
    [384, 126, 20, 32, 0.92],
    [340, 108, 12, 18, 0.78],
    [422, 114, 11, 17, 0.75],
    [362, 162, 10, 14, 0.70],
    [412, 158, 13, 18, 0.80],
    [386, 78, 9, 13, 0.66],
    [322, 148, 8, 11, 0.56],
    [442, 142, 8, 11, 0.54],
  ];
  for (let i = 0; i < drops.length; i++) {
    const [cx, cy, rx, ry, a] = drops[i];
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1, ry / rx);
    const g = ctx.createRadialGradient(0, -rx * 0.18, 1, 0, 0, rx);
    g.addColorStop(0.0, `rgba(255,255,255,${a})`);
    g.addColorStop(0.55, `rgba(240,248,255,${(a * 0.58).toFixed(3)})`);
    g.addColorStop(1.0, 'rgba(235,245,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Tile 2 (bottom-left: x=0, y=256): puddle splash fan / wispy sheet
  const fanCx = 128;
  const fanCy = 460;
  for (let i = 0; i < 9; i++) {
    const frac = i / 8;
    const ang = -Math.PI * 0.82 + frac * Math.PI * 0.64;
    const len = 105 + Math.sin(frac * Math.PI) * 58;
    const endX = fanCx + Math.cos(ang) * len;
    const endY = fanCy + Math.sin(ang) * len;
    const lg = ctx.createLinearGradient(fanCx, fanCy, endX, endY);
    lg.addColorStop(0.0, 'rgba(255,255,255,0.68)');
    lg.addColorStop(0.55, 'rgba(245,252,255,0.42)');
    lg.addColorStop(1.0, 'rgba(240,250,255,0)');
    ctx.strokeStyle = lg;
    ctx.lineCap = 'round';
    ctx.lineWidth = 18 + Math.sin(frac * Math.PI) * 14;
    ctx.beginPath();
    ctx.moveTo(fanCx + Math.cos(ang) * 14, fanCy + Math.sin(ang) * 14);
    ctx.lineTo(endX, endY);
    ctx.stroke();
  }
  const fanGlow = ctx.createRadialGradient(fanCx, fanCy - 28, 8, fanCx, fanCy - 56, 98);
  fanGlow.addColorStop(0.0, 'rgba(255,255,255,0.48)');
  fanGlow.addColorStop(0.6, 'rgba(255,255,255,0.18)');
  fanGlow.addColorStop(1.0, 'rgba(255,255,255,0)');
  ctx.fillStyle = fanGlow;
  ctx.beginPath();
  ctx.arc(fanCx, fanCy - 56, 98, 0, Math.PI * 2);
  ctx.fill();

  // Tile 3 (bottom-right: x=256, y=256): small angular gravel stone with smooth anti-aliased edge
  const stoneCx = cell + 128;
  const stoneCy = cell + 128;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(stoneCx - 58, stoneCy - 26);
  ctx.lineTo(stoneCx - 16, stoneCy - 64);
  ctx.lineTo(stoneCx + 48, stoneCy - 46);
  ctx.lineTo(stoneCx + 68, stoneCy + 10);
  ctx.lineTo(stoneCx + 32, stoneCy + 60);
  ctx.lineTo(stoneCx - 38, stoneCy + 54);
  ctx.lineTo(stoneCx - 66, stoneCy + 14);
  ctx.closePath();
  const sg = ctx.createRadialGradient(stoneCx - 16, stoneCy - 22, 8, stoneCx, stoneCy, 76);
  sg.addColorStop(0.0, 'rgba(255,255,255,1.0)');
  sg.addColorStop(0.75, 'rgba(210,206,200,0.98)');
  sg.addColorStop(1.0, 'rgba(130,126,120,0.92)');
  ctx.fillStyle = sg;
  ctx.fill();
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

const PARTICLE_VERTEX_SHADER = /* glsl */ `
  attribute vec4 aStartPos;  // xyz = spawnPos, w = birthTime
  attribute vec4 aVelocity;  // xyz = initialVel, w = lifetime
  attribute vec4 aStyle;     // x = startSize, y = endSize, z = gravity, w = drag
  attribute vec4 aVisual;    // x = tileIndex, y = baseAlpha, z = initRot, w = rotSpeed
  attribute vec4 aColor;     // rgb = tint, w = groundY

  uniform float uTime;

  varying vec2 vUv;
  varying float vLifeT;
  varying float vTile;
  varying float vAlpha;
  varying vec3 vColor;
  varying float vHeightAboveRoad;
  varying vec3 vWorldPos;
  varying float vCamDist;

  void main() {
    float age = uTime - aStartPos.w;
    float life = aVelocity.w;

    if (age < 0.0 || age >= life) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vAlpha = 0.0;
      vUv = uv;
      vLifeT = 1.0;
      vTile = 0.0;
      vColor = vec3(1.0);
      vHeightAboveRoad = 0.0;
      vWorldPos = vec3(0.0);
      vCamDist = 0.0;
      return;
    }

    float t = age / life;
    float tile = floor(aVisual.x + 0.5);
    float d = max(aStyle.w, 0.001);
    float dragInt = (1.0 - exp(-d * age)) / d;

    vec3 worldPos = aStartPos.xyz + aVelocity.xyz * dragInt;
    worldPos.y -= 0.5 * aStyle.z * age * age;

    if (tile < 0.5) {
      // Mist, smoke, dust: gentle curl sway and keep softly above the road surface
      worldPos.x += sin(age * 2.8 + aVisual.z) * 0.14 * t;
      worldPos.z += cos(age * 2.4 + aVisual.z * 1.3) * 0.14 * t;
      worldPos.y = max(worldPos.y, aColor.w + 0.04);
    } else if (worldPos.y < aColor.w - 0.06) {
      // Ballistic droplets / splashes / stones disappear below the road
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vAlpha = 0.0;
      vUv = uv;
      vLifeT = 1.0;
      vTile = tile;
      vColor = aColor.rgb;
      vHeightAboveRoad = -1.0;
      vWorldPos = worldPos;
      vCamDist = 0.0;
      return;
    }

    float size = mix(aStyle.x, aStyle.y, pow(t, 0.65));
    float ang = aVisual.z + aVisual.w * age;
    float ca = cos(ang);
    float sa = sin(ang);
    vec2 corner = position.xy * size;
    vec2 rotated = vec2(corner.x * ca - corner.y * sa, corner.x * sa + corner.y * ca);

    vec4 mvPos = modelViewMatrix * vec4(worldPos, 1.0);
    mvPos.xy += rotated;
    gl_Position = projectionMatrix * mvPos;

    // 2x2 atlas UV mapping (flipY=true: row 0 top canvas -> v=[0.5,1], row 1 bottom -> v=[0,0.5])
    float col = mod(tile, 2.0);
    float row = floor(tile * 0.5);
    float pad = 0.02;
    vec2 subUv = mix(vec2(pad), vec2(1.0 - pad), uv);
    vUv = vec2(col * 0.5 + subUv.x * 0.5, (1.0 - row) * 0.5 + subUv.y * 0.5);

    vLifeT = t;
    vTile = tile;
    vAlpha = aVisual.y;
    vColor = aColor.rgb;
    vHeightAboveRoad = worldPos.y - aColor.w;
    vWorldPos = worldPos;
    vCamDist = -mvPos.z;
  }
`;

const PARTICLE_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uAtlas;
  uniform vec3 uCarPos;
  uniform vec3 uCarFwd;
  uniform vec3 uCarLeft;
  uniform vec3 uCamPos;
  uniform vec3 uFogColor;
  uniform float uFogDensity;

  varying vec2 vUv;
  varying float vLifeT;
  varying float vTile;
  varying float vAlpha;
  varying vec3 vColor;
  varying float vHeightAboveRoad;
  varying vec3 vWorldPos;
  varying float vCamDist;

  void main() {
    vec4 tex = texture2D(uAtlas, vUv);
    if (tex.a < 0.004) discard;

    // Smooth birth/death fade (stones stay crisper until near end of arc)
    float fadeIn = smoothstep(0.0, 0.10, vLifeT);
    float fadeOut = vTile > 2.5
      ? (1.0 - smoothstep(0.75, 1.0, vLifeT))
      : (1.0 - smoothstep(0.42, 1.0, vLifeT));

    // Soft fade near the road surface so quads never cut hard lines across asphalt
    float roadFade = (vTile < 0.5 || (vTile > 1.5 && vTile < 2.5))
      ? smoothstep(-0.02, 0.24, vHeightAboveRoad)
      : smoothstep(-0.02, 0.07, vHeightAboveRoad);

    // Guard 1: never render particles inside the car body/cabin shell
    vec3 rel = vWorldPos - uCarPos;
    float lx = abs(dot(rel, uCarLeft));
    float lz = dot(rel, uCarFwd);
    float ly = rel.y;
    float insideX = 1.0 - smoothstep(0.78, 1.02, lx);
    float insideZ = smoothstep(-2.38, -2.05, lz) * (1.0 - smoothstep(2.05, 2.40, lz));
    float insideY = 1.0 - smoothstep(1.15, 1.48, ly);
    float carShellMask = 1.0 - insideX * insideZ * insideY;

    // Guard 2: keep camera-to-car sightline clear so spray/smoke never hides the car
    vec3 carCenter = uCarPos + vec3(0.0, 0.72, 0.0);
    vec3 seg = carCenter - uCamPos;
    float segLenSq = max(dot(seg, seg), 0.001);
    float segT = clamp(dot(vWorldPos - uCamPos, seg) / segLenSq, 0.0, 1.0);
    vec3 closest = uCamPos + seg * segT;
    float distToRay = length(vWorldPos - closest);
    float betweenMask = smoothstep(0.10, 0.24, segT) * (1.0 - smoothstep(0.90, 1.0, segT));
    float sightlineFade = mix(1.0, mix(0.14, 1.0, smoothstep(0.45, 1.45, distToRay)), betweenMask);

    float alpha = tex.a * vAlpha * fadeIn * fadeOut * roadFade * carShellMask * sightlineFade;
    if (alpha < 0.004) discard;

    vec3 col = tex.rgb * vColor;
    float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vCamDist * vCamDist);
    col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

    gl_FragColor = vec4(col, alpha);
  }
`;

/**
 * Pooled, instanced GPU particle system for wet mist/droplets (all 4 tyres, rear strongest),
 * thick drift smoke, gravel dust & stones, snow roost, and puddle splash bursts + skid marks.
 */
export function buildVehicleEffects(track: TrackSpline): VehicleEffects {
  const group = new THREE.Group();

  // Instanced GPU particle geometry
  const basePlane = new THREE.PlaneGeometry(1, 1);
  const instGeo = new THREE.InstancedBufferGeometry();
  instGeo.setAttribute('position', basePlane.getAttribute('position'));
  instGeo.setAttribute('uv', basePlane.getAttribute('uv'));
  if (basePlane.index) {
    instGeo.setIndex(basePlane.index);
  }
  basePlane.dispose();
  instGeo.instanceCount = MAX_PARTICLES;

  const aStartPosData = new Float32Array(MAX_PARTICLES * 4);
  const aVelocityData = new Float32Array(MAX_PARTICLES * 4);
  const aStyleData = new Float32Array(MAX_PARTICLES * 4);
  const aVisualData = new Float32Array(MAX_PARTICLES * 4);
  const aColorData = new Float32Array(MAX_PARTICLES * 4);

  for (let i = 0; i < MAX_PARTICLES; i++) {
    aStartPosData[i * 4 + 3] = -999;
    aVelocityData[i * 4 + 3] = 0.001;
  }

  const aStartPos = new THREE.InstancedBufferAttribute(aStartPosData, 4);
  const aVelocity = new THREE.InstancedBufferAttribute(aVelocityData, 4);
  const aStyle = new THREE.InstancedBufferAttribute(aStyleData, 4);
  const aVisual = new THREE.InstancedBufferAttribute(aVisualData, 4);
  const aColor = new THREE.InstancedBufferAttribute(aColorData, 4);

  aStartPos.setUsage(THREE.DynamicDrawUsage);
  aVelocity.setUsage(THREE.DynamicDrawUsage);
  aStyle.setUsage(THREE.DynamicDrawUsage);
  aVisual.setUsage(THREE.DynamicDrawUsage);
  aColor.setUsage(THREE.DynamicDrawUsage);

  instGeo.setAttribute('aStartPos', aStartPos);
  instGeo.setAttribute('aVelocity', aVelocity);
  instGeo.setAttribute('aStyle', aStyle);
  instGeo.setAttribute('aVisual', aVisual);
  instGeo.setAttribute('aColor', aColor);

  const atlasTex = createParticleAtlasTexture();
  const uniforms = {
    uTime: { value: 0 },
    uAtlas: { value: atlasTex },
    uCarPos: { value: new THREE.Vector3() },
    uCarFwd: { value: new THREE.Vector3(0, 0, 1) },
    uCarLeft: { value: new THREE.Vector3(1, 0, 0) },
    uCamPos: { value: new THREE.Vector3() },
    uFogColor: { value: new THREE.Color(FOG_PRESETS.monsoon.color) },
    uFogDensity: { value: FOG_PRESETS.monsoon.density },
  };

  const particleMat = new THREE.ShaderMaterial({
    vertexShader: PARTICLE_VERTEX_SHADER,
    fragmentShader: PARTICLE_FRAGMENT_SHADER,
    uniforms,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.NormalBlending,
  });

  const particleMesh = new THREE.Mesh(instGeo, particleMat);
  particleMesh.frustumCulled = false;
  particleMesh.renderOrder = 10;
  particleMesh.name = 'vehicle-gpu-particles';
  group.add(particleMesh);

  let pCursor = 0;
  let spawnedThisFrame = 0;
  const spawn = (
    x: number,
    y: number,
    z: number,
    birthTime: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    startSize: number,
    endSize: number,
    gravity: number,
    drag: number,
    tile: number,
    alpha: number,
    initRot: number,
    rotSpeed: number,
    r: number,
    g: number,
    b: number,
    groundY: number
  ) => {
    const i4 = pCursor * 4;
    aStartPosData[i4] = x;
    aStartPosData[i4 + 1] = y;
    aStartPosData[i4 + 2] = z;
    aStartPosData[i4 + 3] = birthTime;

    aVelocityData[i4] = vx;
    aVelocityData[i4 + 1] = vy;
    aVelocityData[i4 + 2] = vz;
    aVelocityData[i4 + 3] = life;

    aStyleData[i4] = startSize;
    aStyleData[i4 + 1] = endSize;
    aStyleData[i4 + 2] = gravity;
    aStyleData[i4 + 3] = drag;

    aVisualData[i4] = tile;
    aVisualData[i4 + 1] = alpha;
    aVisualData[i4 + 2] = initRot;
    aVisualData[i4 + 3] = rotSpeed;

    aColorData[i4] = r;
    aColorData[i4 + 1] = g;
    aColorData[i4 + 2] = b;
    aColorData[i4 + 3] = groundY;

    pCursor = (pCursor + 1) % MAX_PARTICLES;
    spawnedThisFrame++;
  };

  // Rolling skid-mark quad buffer stamped directly under rear tyres
  const maxSkids = 360;
  const skidGeo = new THREE.PlaneGeometry(0.32, 0.72);
  skidGeo.rotateX(-Math.PI / 2);
  const skidMat = new THREE.MeshBasicMaterial({
    color: 0x0b0c0e,
    transparent: true,
    opacity: 0.44,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
  });
  const skidInst = new THREE.InstancedMesh(skidGeo, skidMat, maxSkids);
  skidInst.frustumCulled = false;
  skidInst.name = 'vehicle-skid-marks';
  const dummy = new THREE.Object3D();
  dummy.position.set(0, -999, 0);
  dummy.updateMatrix();
  for (let i = 0; i < maxSkids; i++) skidInst.setMatrixAt(i, dummy.matrix);
  skidInst.instanceMatrix.needsUpdate = true;
  group.add(skidInst);

  let skidCursor = 0;
  let skidTimer = 0;

  // Pre-allocated basis vectors & per-wheel frame-rate-independent accumulators (FL, FR, RL, RR)
  const tmpFwd = new THREE.Vector3();
  const tmpLeft = new THREE.Vector3();
  const tmpUp = new THREE.Vector3();
  const wheelX = new Float32Array(4);
  const wheelY = new Float32Array(4);
  const wheelZ = new Float32Array(4);
  const wheelSide = new Float32Array([1, -1, 1, -1]);
  const wheelIsRear = new Uint8Array([0, 0, 1, 1]);

  const mistAcc = new Float32Array(4);
  const dropAcc = new Float32Array(4);
  const smokeAcc = new Float32Array(4);
  const dustAcc = new Float32Array(4);
  const stoneAcc = new Float32Array(4);
  const wheelPuddleCooldown = new Float32Array(4);
  const wheelLastPuddle = new Int16Array(4);
  wheelLastPuddle.fill(-1);

  const stampSkid = (
    rx: number,
    rz: number,
    carY: number,
    pitch: number,
    yaw: number,
    speedMs: number
  ) => {
    dummy.position.set(rx, carY + 0.055, rz);
    dummy.rotation.set(pitch * 0.4, yaw, 0);
    dummy.scale.set(1, 1, Math.max(0.8, speedMs * 0.06));
    dummy.updateMatrix();
    skidInst.setMatrixAt(skidCursor, dummy.matrix);
    skidCursor = (skidCursor + 1) % maxSkids;
  };

  const setWeather = (weather: WeatherPreset) => {
    const cfg = FOG_PRESETS[weather];
    uniforms.uFogColor.value.setHex(cfg.color);
    uniforms.uFogDensity.value = cfg.density;
  };

  const triggerPuddleSplash = (
    wIdx: number,
    groundY: number,
    speedNorm: number,
    time: number
  ) => {
    const wx = wheelX[wIdx];
    const wy = wheelY[wIdx];
    const wz = wheelZ[wIdx];
    const side = wheelSide[wIdx];
    const isRear = wheelIsRear[wIdx] === 1;
    const fx = tmpFwd.x;
    const fz = tmpFwd.z;
    const lx = tmpLeft.x * side;
    const lz = tmpLeft.z * side;
    const mult = isRear ? 1.0 : 0.78;

    // Short outward V-fan splash sheets (angled cleanly away from rear silhouette)
    const sheetCount = Math.max(4, Math.round((4 + speedNorm * 3) * mult));
    for (let k = 0; k < sheetCount; k++) {
      const spread = (Math.random() - 0.25) * 0.85;
      const outSpeed = (3.4 + speedNorm * 3.8 + Math.random() * 1.6) * mult;
      const backSpeed = (1.6 + speedNorm * 2.8 + Math.random() * 1.2) * (isRear ? 1.0 : 0.7);
      spawn(
        wx + lx * 0.14 + (Math.random() - 0.5) * 0.18,
        wy + 0.12,
        wz + lz * 0.14 + (Math.random() - 0.5) * 0.18,
        time,
        lx * outSpeed - fx * backSpeed + tmpLeft.x * spread,
        2.1 + speedNorm * 2.4 + Math.random() * 1.1,
        lz * outSpeed - fz * backSpeed + tmpLeft.z * spread,
        0.22 + Math.random() * 0.16,
        0.28 + speedNorm * 0.12,
        0.78 + speedNorm * 0.34,
        11.5,
        2.1,
        2,
        0.48 + speedNorm * 0.18,
        side * (0.28 + Math.random() * 0.5),
        side * (0.6 + Math.random() * 1.1),
        0.84,
        0.91,
        0.95,
        groundY
      );
    }

    // Crisp ballistic splash droplets
    const dropCount = Math.max(6, Math.round((6 + speedNorm * 4) * mult));
    for (let k = 0; k < dropCount; k++) {
      const outSpeed = 2.8 + speedNorm * 4.4 + Math.random() * 2.4;
      const backSpeed = 1.2 + speedNorm * 3.4 + Math.random() * 1.8;
      spawn(
        wx + lx * 0.1 + (Math.random() - 0.5) * 0.22,
        wy + 0.10,
        wz + lz * 0.1 + (Math.random() - 0.5) * 0.22,
        time,
        lx * outSpeed - fx * backSpeed + (Math.random() - 0.5) * 1.2,
        2.6 + speedNorm * 2.8 + Math.random() * 1.8,
        lz * outSpeed - fz * backSpeed + (Math.random() - 0.5) * 1.2,
        0.26 + Math.random() * 0.18,
        0.09 + Math.random() * 0.04,
        0.18 + Math.random() * 0.08,
        13.5,
        0.85,
        1,
        0.65 + Math.random() * 0.2,
        Math.random() * Math.PI * 2,
        (Math.random() - 0.5) * 3.0,
        0.86,
        0.93,
        0.98,
        groundY
      );
    }
  };

  let frontHalfTrack = CAR_CATALOG.db12.frontTrack * 0.5;
  let rearHalfTrack = CAR_CATALOG.db12.rearTrack * 0.5;
  let frontAxleZ = CAR_CATALOG.db12.frontAxleZ;
  let rearAxleZ = CAR_CATALOG.db12.rearAxleZ;

  const setCarSpec = (spec: CarSpec) => {
    frontHalfTrack = spec.frontTrack * 0.5;
    rearHalfTrack = spec.rearTrack * 0.5;
    frontAxleZ = spec.frontAxleZ;
    rearAxleZ = spec.rearAxleZ;
  };

  const update = (
    dt: number,
    carPos: THREE.Vector3,
    carQuat: THREE.Quaternion,
    cameraPos: THREE.Vector3,
    tel: VehicleTelemetry,
    weather: WeatherPreset,
    time: number
  ) => {
    spawnedThisFrame = 0;

    tmpFwd.set(0, 0, 1).applyQuaternion(carQuat).normalize();
    tmpLeft.set(1, 0, 0).applyQuaternion(carQuat).normalize();
    tmpUp.set(0, 1, 0).applyQuaternion(carQuat).normalize();

    uniforms.uTime.value = time;
    uniforms.uCarPos.value.copy(carPos);
    uniforms.uCarFwd.value.copy(tmpFwd);
    uniforms.uCarLeft.value.copy(tmpLeft);
    uniforms.uCamPos.value.copy(cameraPos);

    // 4 wheel contact patch positions (FL=0, FR=1, RL=2, RR=3)
    const fz = frontAxleZ;
    const rz = rearAxleZ;
    wheelX[0] = carPos.x + tmpFwd.x * fz + tmpLeft.x * frontHalfTrack;
    wheelY[0] = carPos.y + tmpFwd.y * fz + tmpLeft.y * frontHalfTrack;
    wheelZ[0] = carPos.z + tmpFwd.z * fz + tmpLeft.z * frontHalfTrack;

    wheelX[1] = carPos.x + tmpFwd.x * fz - tmpLeft.x * frontHalfTrack;
    wheelY[1] = carPos.y + tmpFwd.y * fz - tmpLeft.y * frontHalfTrack;
    wheelZ[1] = carPos.z + tmpFwd.z * fz - tmpLeft.z * frontHalfTrack;

    wheelX[2] = carPos.x + tmpFwd.x * rz + tmpLeft.x * rearHalfTrack;
    wheelY[2] = carPos.y + tmpFwd.y * rz + tmpLeft.y * rearHalfTrack;
    wheelZ[2] = carPos.z + tmpFwd.z * rz + tmpLeft.z * rearHalfTrack;

    wheelX[3] = carPos.x + tmpFwd.x * rz - tmpLeft.x * rearHalfTrack;
    wheelY[3] = carPos.y + tmpFwd.y * rz - tmpLeft.y * rearHalfTrack;
    wheelZ[3] = carPos.z + tmpFwd.z * rz - tmpLeft.z * rearHalfTrack;

    const speedNorm = Math.max(0, Math.min(1, (tel.speedKmh - 10) / 145));
    const slipNorm = Math.max(0, Math.min(1, tel.slipIntensity));
    const isWet =
      tel.surface === 'wet_tarmac' || (weather === 'monsoon' && tel.surface === 'tarmac');
    const isGravel = tel.surface === 'gravel_shoulder' || tel.surface === 'offroad';
    const isSnow = tel.surface === 'snow_shoulder';
    const isPaved = tel.surface === 'tarmac' || tel.surface === 'wet_tarmac';
    const puddlesActive = weather === 'monsoon' || weather === 'snow';

    // Per-wheel continuous emitters + puddle splash burst detection
    for (let w = 0; w < 4; w++) {
      if (wheelPuddleCooldown[w] > 0) {
        wheelPuddleCooldown[w] = Math.max(0, wheelPuddleCooldown[w] - dt);
      }

      const wx = wheelX[w];
      const wy = wheelY[w];
      const wz = wheelZ[w];
      const side = wheelSide[w];
      const isRear = wheelIsRear[w] === 1;
      const strength = isRear ? 1.0 : 0.42;
      const outX = tmpLeft.x * side;
      const outZ = tmpLeft.z * side;
      const groundY = wy - 0.02;

      // 1. Wet road: fine mist + droplets from all 4 tyres (rear strongest)
      if (isWet && tel.speedKmh > 18) {
        const mistRate = (8 + 26 * speedNorm + 14 * slipNorm) * strength;
        mistAcc[w] += mistRate * dt;
        while (mistAcc[w] >= 1) {
          mistAcc[w] -= 1;
          const back = 1.8 + speedNorm * 4.2 + Math.random() * 1.4;
          const out = (isRear ? 0.45 : 1.05) + Math.random() * 0.9;
          spawn(
            wx + outX * (isRear ? 0.05 : 0.14) + (Math.random() - 0.5) * 0.22,
            wy + 0.12 + Math.random() * 0.08,
            wz + outZ * (isRear ? 0.05 : 0.14) + (Math.random() - 0.5) * 0.22,
            time,
            -tmpFwd.x * back + outX * out + (Math.random() - 0.5) * 0.6,
            0.35 + speedNorm * 0.72 + Math.random() * 0.45,
            -tmpFwd.z * back + outZ * out + (Math.random() - 0.5) * 0.6,
            0.34 + Math.random() * 0.26,
            0.24 + speedNorm * 0.08,
            0.78 + speedNorm * 0.34,
            0.65,
            2.6,
            0,
            (0.14 + 0.12 * speedNorm) * (isRear ? 1.0 : 0.78),
            Math.random() * Math.PI * 2,
            (Math.random() - 0.5) * 1.4,
            0.78,
            0.84,
            0.89,
            groundY
          );
        }

        const dropRate = (6 + 18 * speedNorm + 10 * slipNorm) * strength;
        dropAcc[w] += dropRate * dt;
        while (dropAcc[w] >= 1) {
          dropAcc[w] -= 1;
          const back = 2.6 + speedNorm * 5.2 + Math.random() * 1.8;
          const out = (isRear ? 0.4 : 0.95) + Math.random() * 1.1;
          spawn(
            wx + (Math.random() - 0.5) * 0.20,
            wy + 0.10,
            wz + (Math.random() - 0.5) * 0.20,
            time,
            -tmpFwd.x * back + outX * out + (Math.random() - 0.5) * 0.8,
            1.4 + speedNorm * 1.9 + Math.random() * 0.9,
            -tmpFwd.z * back + outZ * out + (Math.random() - 0.5) * 0.8,
            0.28 + Math.random() * 0.18,
            0.07 + Math.random() * 0.03,
            0.15 + Math.random() * 0.06,
            9.8,
            0.9,
            1,
            0.48 + 0.2 * speedNorm,
            Math.random() * Math.PI * 2,
            (Math.random() - 0.5) * 2.5,
            0.83,
            0.90,
            0.95,
            groundY
          );
        }
      } else {
        mistAcc[w] = 0;
        dropAcc[w] = 0;
      }

      // 2. Drifting / high slip: thicker smoke (rear dominant; subtle front under heavy brake slip)
      const frontBrakeSmoke = !isRear && tel.braking && slipNorm > 0.45;
      if (isPaved && slipNorm > 0.15 && tel.speedKmh > 14 && (isRear || frontBrakeSmoke)) {
        const sMult = isRear ? 1.0 : 0.36;
        const smokeRate = slipNorm * (12 + 34 * speedNorm) * sMult;
        smokeAcc[w] += smokeRate * dt;
        while (smokeAcc[w] >= 1) {
          smokeAcc[w] -= 1;
          const back = 0.8 + speedNorm * 2.2 + Math.random() * 0.9;
          const out = 0.35 + Math.random() * 0.7;
          const shade = isWet ? 0.84 : 0.90;
          spawn(
            wx + (Math.random() - 0.5) * 0.24,
            wy + 0.15 + Math.random() * 0.06,
            wz + (Math.random() - 0.5) * 0.24,
            time,
            -tmpFwd.x * back + outX * out + (Math.random() - 0.5) * 0.85,
            0.55 + slipNorm * 0.85 + Math.random() * 0.45,
            -tmpFwd.z * back + outZ * out + (Math.random() - 0.5) * 0.85,
            0.65 + Math.random() * 0.48,
            0.30 + slipNorm * 0.08,
            1.15 + slipNorm * 0.42,
            -0.35,
            2.4,
            0,
            (0.24 + slipNorm * 0.22) * (isRear ? 1.0 : 0.65),
            Math.random() * Math.PI * 2,
            (Math.random() - 0.5) * 1.2,
            shade,
            shade,
            shade + 0.02,
            groundY
          );
        }
      } else {
        smokeAcc[w] = 0;
      }

      // 3. Gravel / offroad: dust clouds + small ballistic stones
      if (isGravel && tel.speedKmh > 12) {
        const gMult = isRear ? 1.0 : 0.45;
        const dustRate = (10 + 28 * speedNorm + 18 * slipNorm) * gMult;
        dustAcc[w] += dustRate * dt;
        while (dustAcc[w] >= 1) {
          dustAcc[w] -= 1;
          const back = 1.4 + speedNorm * 3.0 + Math.random() * 1.1;
          const out = 0.55 + Math.random() * 0.9;
          spawn(
            wx + (Math.random() - 0.5) * 0.25,
            wy + 0.14,
            wz + (Math.random() - 0.5) * 0.25,
            time,
            -tmpFwd.x * back + outX * out + (Math.random() - 0.5) * 0.8,
            0.55 + speedNorm * 0.85 + Math.random() * 0.5,
            -tmpFwd.z * back + outZ * out + (Math.random() - 0.5) * 0.8,
            0.55 + Math.random() * 0.42,
            0.28 + speedNorm * 0.10,
            1.12 + speedNorm * 0.40,
            0.35,
            2.2,
            0,
            0.24 + 0.16 * Math.max(speedNorm, slipNorm),
            Math.random() * Math.PI * 2,
            (Math.random() - 0.5) * 1.3,
            0.61,
            0.54,
            0.44,
            groundY
          );
        }

        const stoneRate = (5 + 16 * speedNorm + 14 * slipNorm) * gMult;
        stoneAcc[w] += stoneRate * dt;
        while (stoneAcc[w] >= 1) {
          stoneAcc[w] -= 1;
          const back = 3.2 + speedNorm * 6.0 + Math.random() * 2.5;
          const out = 0.7 + Math.random() * 1.8;
          const sSize = 0.055 + Math.random() * 0.05;
          spawn(
            wx + (Math.random() - 0.5) * 0.22,
            wy + 0.08,
            wz + (Math.random() - 0.5) * 0.22,
            time,
            -tmpFwd.x * back + outX * out + (Math.random() - 0.5) * 1.0,
            1.8 + speedNorm * 2.4 + Math.random() * 1.4,
            -tmpFwd.z * back + outZ * out + (Math.random() - 0.5) * 1.0,
            0.38 + Math.random() * 0.28,
            sSize,
            sSize * 0.9,
            15.5,
            0.4,
            3,
            0.95,
            Math.random() * Math.PI * 2,
            (Math.random() - 0.5) * 14.0,
            0.30 + Math.random() * 0.10,
            0.27 + Math.random() * 0.09,
            0.24 + Math.random() * 0.08,
            groundY
          );
        }
      } else {
        dustAcc[w] = 0;
        stoneAcc[w] = 0;
      }

      // 4. Snow shoulder: powdery white-blue roost
      if (isSnow && tel.speedKmh > 14) {
        const snMult = isRear ? 1.0 : 0.45;
        const snowRate = (9 + 24 * speedNorm + 14 * slipNorm) * snMult;
        dustAcc[w] += snowRate * dt;
        while (dustAcc[w] >= 1) {
          dustAcc[w] -= 1;
          const back = 1.6 + speedNorm * 3.4 + Math.random() * 1.1;
          const out = 0.6 + Math.random() * 1.0;
          spawn(
            wx + (Math.random() - 0.5) * 0.22,
            wy + 0.13,
            wz + (Math.random() - 0.5) * 0.22,
            time,
            -tmpFwd.x * back + outX * out + (Math.random() - 0.5) * 0.7,
            0.9 + speedNorm * 1.1 + Math.random() * 0.5,
            -tmpFwd.z * back + outZ * out + (Math.random() - 0.5) * 0.7,
            0.45 + Math.random() * 0.35,
            0.26,
            0.95 + speedNorm * 0.30,
            1.4,
            2.1,
            0,
            0.26 + 0.16 * speedNorm,
            Math.random() * Math.PI * 2,
            (Math.random() - 0.5) * 1.2,
            0.90,
            0.95,
            1.0,
            groundY
          );
        }
      }

      // 5. Puddle entry splash burst (one short burst per entry with cooldown)
      let hitPuddleIdx = -1;
      if (tel.speedKmh > 16) {
        for (let p = 0; p < track.puddles.length; p++) {
          const pd = track.puddles[p];
          if (!puddlesActive && !pd.inWetZone) continue;
          const dx = wx - pd.worldPos.x;
          const dz = wz - pd.worldPos.z;
          if (dx * dx + dz * dz <= pd.radius * pd.radius) {
            hitPuddleIdx = p;
            break;
          }
        }
      }
      if (hitPuddleIdx !== -1) {
        if (hitPuddleIdx !== wheelLastPuddle[w] && wheelPuddleCooldown[w] <= 0) {
          triggerPuddleSplash(w, groundY, speedNorm, time);
          wheelPuddleCooldown[w] = 0.38;
          wheelLastPuddle[w] = hitPuddleIdx;
        }
      } else {
        wheelLastPuddle[w] = -1;
      }
    }

    if (spawnedThisFrame > 0) {
      aStartPos.needsUpdate = true;
      aVelocity.needsUpdate = true;
      aStyle.needsUpdate = true;
      aVisual.needsUpdate = true;
      aColor.needsUpdate = true;
    }

    // Stamp dual rear tyre skid marks on drift / hard brake
    skidTimer += dt;
    if ((tel.slipIntensity > 0.28 || tel.braking) && tel.speedKmh > 20 && skidTimer > 0.03) {
      skidTimer = 0;
      const yaw = Math.atan2(tmpFwd.x, tmpFwd.z);
      stampSkid(wheelX[2], wheelZ[2], carPos.y, tel.pitch, yaw, tel.speedMs);
      stampSkid(wheelX[3], wheelZ[3], carPos.y, tel.pitch, yaw, tel.speedMs);
      skidInst.instanceMatrix.needsUpdate = true;
    }
  };

  const clear = () => {
    for (let i = 0; i < MAX_PARTICLES; i++) {
      aStartPosData[i * 4 + 3] = -999;
      aVelocityData[i * 4 + 3] = 0.001;
    }
    aStartPos.needsUpdate = true;
    aVelocity.needsUpdate = true;
    mistAcc.fill(0);
    dropAcc.fill(0);
    smokeAcc.fill(0);
    dustAcc.fill(0);
    stoneAcc.fill(0);
    wheelPuddleCooldown.fill(0);
    wheelLastPuddle.fill(-1);

    dummy.position.set(0, -999, 0);
    dummy.updateMatrix();
    for (let i = 0; i < maxSkids; i++) skidInst.setMatrixAt(i, dummy.matrix);
    skidInst.instanceMatrix.needsUpdate = true;
  };

  const dispose = () => {
    instGeo.dispose();
    particleMat.dispose();
    if (atlasTex) atlasTex.dispose();
    skidGeo.dispose();
    skidMat.dispose();
    skidInst.dispose();
  };

  return { group, setCarSpec, setWeather, update, clear, dispose };
}
