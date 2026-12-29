import * as THREE from 'three';
import type { VehicleTelemetry, WeatherPreset } from '../types';

interface Particle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  size: number;
}

export interface VehicleEffects {
  group: THREE.Group;
  update(
    dt: number,
    carPos: THREE.Vector3,
    carQuat: THREE.Quaternion,
    telemetry: VehicleTelemetry,
    weather: WeatherPreset
  ): void;
  clear(): void;
}

/**
 * Pooled wet tire spray / drift smoke / snow roost + rolling tarmac skid marks!
 */
export function buildVehicleEffects(): VehicleEffects {
  const group = new THREE.Group();

  // Tire spray & smoke particles
  const maxParticles = 240;
  const particles: Particle[] = [];
  for (let i = 0; i < maxParticles; i++) {
    particles.push({ x: 0, y: -999, z: 0, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 1, size: 1 });
  }
  const pPos = new Float32Array(maxParticles * 3);
  const pCol = new Float32Array(maxParticles * 3);
  const pGeo = new THREE.BufferGeometry();
  pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
  pGeo.setAttribute('color', new THREE.BufferAttribute(pCol, 3));

  const pMat = new THREE.PointsMaterial({
    size: 1.35,
    vertexColors: true,
    transparent: true,
    opacity: 0.48,
    depthWrite: false,
  });
  const pMesh = new THREE.Points(pGeo, pMat);
  pMesh.frustumCulled = false;
  group.add(pMesh);

  let pCursor = 0;
  const spawnParticle = (
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    r: number,
    g: number,
    b: number
  ) => {
    const p = particles[pCursor];
    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.life = life;
    p.maxLife = life;
    pCol[pCursor * 3] = r;
    pCol[pCursor * 3 + 1] = g;
    pCol[pCursor * 3 + 2] = b;
    pCursor = (pCursor + 1) % maxParticles;
  };

  // Rolling skid-mark quad buffer stamped directly under rear tires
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
  const dummy = new THREE.Object3D();
  dummy.position.set(0, -999, 0);
  dummy.updateMatrix();
  for (let i = 0; i < maxSkids; i++) skidInst.setMatrixAt(i, dummy.matrix);
  skidInst.instanceMatrix.needsUpdate = true;
  group.add(skidInst);

  let skidCursor = 0;
  let skidTimer = 0;
  const tmpFwd = new THREE.Vector3();

  const emitWheelSpray = (
    rx: number,
    rz: number,
    carY: number,
    sinY: number,
    cosY: number,
    emitSmoke: boolean,
    cr: number,
    cg: number,
    cb: number
  ) => {
    spawnParticle(
      rx + (Math.random() - 0.5) * 0.25,
      carY + 0.14,
      rz + (Math.random() - 0.5) * 0.25,
      (Math.random() - 0.5) * 1.6 - sinY * 2.2,
      0.8 + Math.random() * (emitSmoke ? 1.8 : 1.1),
      (Math.random() - 0.5) * 1.6 - cosY * 2.2,
      0.35 + Math.random() * 0.35,
      cr,
      cg,
      cb
    );
  };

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

  const update = (
    dt: number,
    carPos: THREE.Vector3,
    carQuat: THREE.Quaternion,
    tel: VehicleTelemetry,
    weather: WeatherPreset
  ) => {
    tmpFwd.set(0, 0, 1).applyQuaternion(carQuat);
    const yaw = Math.atan2(tmpFwd.x, tmpFwd.z);
    const sinY = Math.sin(yaw);
    const cosY = Math.cos(yaw);
    // Car forward = (sinY, 0, cosY), left = (cosY, 0, -sinY); DB12 rear axle Z = -1.395, half-track = 0.842
    const rearL_x = carPos.x - sinY * 1.395 + cosY * 0.842;
    const rearL_z = carPos.z - cosY * 1.395 - sinY * 0.842;
    const rearR_x = carPos.x - sinY * 1.395 - cosY * 0.842;
    const rearR_z = carPos.z - cosY * 1.395 + sinY * 0.842;

    const isWet = tel.surface === 'wet_tarmac' || weather === 'monsoon';
    const isSnow = tel.surface === 'snow_shoulder' || weather === 'snow';
    const emitSpray = isWet && tel.speedKmh > 38;
    const emitSmoke = tel.slipIntensity > 0.25 && tel.speedKmh > 18;

    if (emitSpray || emitSmoke) {
      const rate = emitSmoke ? 2 : 1;
      const cr = isSnow ? 0.92 : isWet ? 0.78 : 0.88;
      const cg = isSnow ? 0.95 : isWet ? 0.84 : 0.88;
      const cb = isSnow ? 1.0 : isWet ? 0.92 : 0.90;
      for (let k = 0; k < rate; k++) {
        emitWheelSpray(rearL_x, rearL_z, carPos.y, sinY, cosY, emitSmoke, cr, cg, cb);
        emitWheelSpray(rearR_x, rearR_z, carPos.y, sinY, cosY, emitSmoke, cr, cg, cb);
      }
      pGeo.getAttribute('color').needsUpdate = true;
    }

    // Stamp dual rear tire skid marks on drift / hard brake
    skidTimer += dt;
    if ((tel.slipIntensity > 0.28 || tel.braking) && tel.speedKmh > 20 && skidTimer > 0.03) {
      skidTimer = 0;
      stampSkid(rearL_x, rearL_z, carPos.y, tel.pitch, yaw, tel.speedMs);
      stampSkid(rearR_x, rearR_z, carPos.y, tel.pitch, yaw, tel.speedMs);
      skidInst.instanceMatrix.needsUpdate = true;
    }

    // Update particles
    for (let i = 0; i < maxParticles; i++) {
      const p = particles[i];
      if (p.life > 0) {
        p.life -= dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        p.vy -= 1.2 * dt;
        pPos[i * 3] = p.x;
        pPos[i * 3 + 1] = p.life > 0 ? p.y : -999;
        pPos[i * 3 + 2] = p.z;
      } else {
        pPos[i * 3 + 1] = -999;
      }
    }
    pGeo.getAttribute('position').needsUpdate = true;
  };

  const clear = () => {
    for (let i = 0; i < maxParticles; i++) particles[i].life = 0;
    dummy.position.set(0, -999, 0);
    dummy.updateMatrix();
    for (let i = 0; i < maxSkids; i++) skidInst.setMatrixAt(i, dummy.matrix);
    skidInst.instanceMatrix.needsUpdate = true;
  };

  return { group, update, clear };
}
