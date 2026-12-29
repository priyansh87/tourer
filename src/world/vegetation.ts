import * as THREE from 'three';
import type { TrackSpline } from '../track/spline';
import type { TerrainAssets } from '../track/terrain';
import type { QualityPreset } from '../types';

export interface VegetationAssets {
  group: THREE.Group;
  setQuality(quality: QualityPreset): void;
}

function seededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function buildVegetation(
  track: TrackSpline,
  terrain: TerrainAssets
): VegetationAssets {
  const group = new THREE.Group();
  const rand = seededRandom(20261229);

  // Deodar / Himalayan Cedar tree geometries (3 tiered conical crowns + bark trunk)
  const trunkGeo = new THREE.CylinderGeometry(0.22, 0.42, 4.8, 5);
  trunkGeo.translate(0, 2.4, 0);
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x3b2c22, roughness: 0.95 });

  const tier1Geo = new THREE.ConeGeometry(3.2, 6.2, 7);
  tier1Geo.translate(0, 6.0, 0);
  const tier2Geo = new THREE.ConeGeometry(2.45, 5.4, 7);
  tier2Geo.translate(0, 9.2, 0);
  const tier3Geo = new THREE.ConeGeometry(1.55, 4.6, 6);
  tier3Geo.translate(0, 12.1, 0);

  const foliageMat = new THREE.MeshStandardMaterial({
    color: 0xffffff, // tinted via instance colors
    roughness: 0.9,
    metalness: 0.02,
    flatShading: true,
  });

  // Generate candidate tree positions flanking the entire Manali road
  const maxTrees = 2600;
  const treeMatrices: THREE.Matrix4[] = [];
  const treeColors: THREE.Color[] = [];
  const dummy = new THREE.Object3D();

  const samples = track.samples;
  for (let i = 0; i < samples.length && treeMatrices.length < maxTrees; i += 2) {
    const s = samples[i];
    // Trees thin out above snowline (~115–145 m)
    const density = s.elevation > 135 ? 1 : s.elevation > 105 ? 2 : 5;
    for (let k = 0; k < density; k++) {
      if (treeMatrices.length >= maxTrees) break;
      const side = rand() < 0.5 ? 1 : -1;
      const dist = s.roadWidth * 0.5 + 6.5 + Math.pow(rand(), 1.35) * 95;
      const alongJitter = (rand() - 0.5) * 18;
      const tx = s.pos.x + s.left.x * side * dist + s.tangent.x * alongJitter;
      const tz = s.pos.z + s.left.z * side * dist + s.tangent.z * alongJitter;

      // Ensure tree never spawns on ANY other switchback tier
      const check = track.queryTerrainSample(tx, tz);
      if (check.dist < check.sample.roadWidth * 0.5 + 4.4) continue;

      const ty = terrain.sampleHeight(tx, tz);
      if (ty < -26) continue; // out of river water

      const scale = 0.72 + rand() * 1.15;
      dummy.position.set(tx, ty - 0.45, tz);
      dummy.rotation.set(
        (rand() - 0.5) * 0.06,
        rand() * Math.PI * 2,
        (rand() - 0.5) * 0.06
      );
      dummy.scale.set(scale * (0.85 + rand() * 0.25), scale * (0.9 + rand() * 0.35), scale * (0.85 + rand() * 0.25));
      dummy.updateMatrix();
      treeMatrices.push(dummy.matrix.clone());

      // Rich deodar pine palette, frosted slightly at high elevation
      const hue = 0.30 + (rand() - 0.5) * 0.08;
      const sat = 0.34 + rand() * 0.18;
      const light = 0.14 + rand() * 0.10;
      const col = new THREE.Color().setHSL(hue, sat, light);
      if (ty > 108) {
        col.lerp(new THREE.Color(0xc8d8e6), Math.min(0.65, (ty - 108) / 48));
      }
      treeColors.push(col);
    }
  }

  const count = treeMatrices.length;
  const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, count);
  const t1Inst = new THREE.InstancedMesh(tier1Geo, foliageMat, count);
  const t2Inst = new THREE.InstancedMesh(tier2Geo, foliageMat, count);
  const t3Inst = new THREE.InstancedMesh(tier3Geo, foliageMat, count);

  for (let i = 0; i < count; i++) {
    trunkInst.setMatrixAt(i, treeMatrices[i]);
    t1Inst.setMatrixAt(i, treeMatrices[i]);
    t2Inst.setMatrixAt(i, treeMatrices[i]);
    t3Inst.setMatrixAt(i, treeMatrices[i]);
    t1Inst.setColorAt(i, treeColors[i]);
    t2Inst.setColorAt(i, treeColors[i]);
    t3Inst.setColorAt(i, treeColors[i]);
  }
  trunkInst.instanceMatrix.needsUpdate = true;
  t1Inst.instanceMatrix.needsUpdate = true;
  t2Inst.instanceMatrix.needsUpdate = true;
  t3Inst.instanceMatrix.needsUpdate = true;
  if (t1Inst.instanceColor) t1Inst.instanceColor.needsUpdate = true;
  if (t2Inst.instanceColor) t2Inst.instanceColor.needsUpdate = true;
  if (t3Inst.instanceColor) t3Inst.instanceColor.needsUpdate = true;

  // Trees cast no heavy shadows for rock-solid 60 FPS; compute generous bounds
  trunkInst.frustumCulled = false;
  t1Inst.frustumCulled = false;
  t2Inst.frustumCulled = false;
  t3Inst.frustumCulled = false;

  group.add(trunkInst, t1Inst, t2Inst, t3Inst);

  // Himalayan Granite Boulders along road shoulders & cliff edges
  const rockGeo = new THREE.IcosahedronGeometry(1.0, 1);
  const rp = rockGeo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < rp.count; i++) {
    const x = rp.getX(i);
    const y = rp.getY(i);
    const z = rp.getZ(i);
    const j = 0.78 + Math.abs(Math.sin(x * 3.1 + y * 2.4 + z * 4.2)) * 0.42;
    rp.setXYZ(i, x * j, y * j * 0.72, z * j);
  }
  rockGeo.computeVertexNormals();

  const rockMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.94,
    metalness: 0.03,
    flatShading: true,
  });

  const maxRocks = 950;
  const rockMatrices: THREE.Matrix4[] = [];
  const rockColors: THREE.Color[] = [];

  for (let i = 0; i < samples.length && rockMatrices.length < maxRocks; i += 3) {
    const s = samples[i];
    const amt = s.elevation > 100 ? 3 : 2;
    for (let k = 0; k < amt; k++) {
      if (rockMatrices.length >= maxRocks) break;
      const side = rand() < 0.5 ? 1 : -1;
      const dist = s.roadWidth * 0.5 + 3.2 + Math.pow(rand(), 1.4) * 32;
      const rx = s.pos.x + s.left.x * side * dist + (rand() - 0.5) * 8;
      const rz = s.pos.z + s.left.z * side * dist + (rand() - 0.5) * 8;

      const check = track.queryTerrainSample(rx, rz);
      if (check.dist < check.sample.roadWidth * 0.5 + 2.4) continue;

      const ry = terrain.sampleHeight(rx, rz);
      const sx = 0.6 + rand() * 2.4;
      const sy = 0.45 + rand() * 1.9;
      const sz = 0.6 + rand() * 2.4;

      dummy.position.set(rx, ry + sy * 0.15, rz);
      dummy.rotation.set(rand() * Math.PI, rand() * Math.PI, rand() * Math.PI);
      dummy.scale.set(sx, sy, sz);
      dummy.updateMatrix();
      rockMatrices.push(dummy.matrix.clone());

      const v = 0.30 + rand() * 0.22;
      const col = new THREE.Color(v, v * 1.02, v * 1.06);
      if (ry > 112 && rand() < 0.6) {
        col.lerp(new THREE.Color(0xd0dbe8), 0.55);
      }
      rockColors.push(col);
    }
  }

  const rockInst = new THREE.InstancedMesh(rockGeo, rockMat, rockMatrices.length);
  for (let i = 0; i < rockMatrices.length; i++) {
    rockInst.setMatrixAt(i, rockMatrices[i]);
    rockInst.setColorAt(i, rockColors[i]);
  }
  rockInst.instanceMatrix.needsUpdate = true;
  if (rockInst.instanceColor) rockInst.instanceColor.needsUpdate = true;
  rockInst.frustumCulled = false;
  group.add(rockInst);

  // Alpine snowbank mounds lining Sector 3 shoulders
  const snowBankGeo = new THREE.SphereGeometry(1.0, 8, 6);
  snowBankGeo.scale(1.9, 0.42, 3.2);
  const snowBankMat = new THREE.MeshStandardMaterial({
    color: 0xdbe6f2,
    roughness: 0.78,
    metalness: 0.04,
  });

  const bankMatrices: THREE.Matrix4[] = [];
  for (let i = 0; i < samples.length; i += 5) {
    const s = samples[i];
    if (s.snowFactor < 0.18) continue;
    for (const side of [-1, 1]) {
      const dist = s.roadWidth * 0.5 + s.shoulderWidth + 0.9 + rand() * 2.2;
      const bx = s.pos.x + s.left.x * side * dist;
      const bz = s.pos.z + s.left.z * side * dist;
      const by = s.pos.y - 0.1;
      dummy.position.set(bx, by, bz);
      dummy.lookAt(bx + s.tangent.x * 5, by, bz + s.tangent.z * 5);
      const sc = 0.75 + s.snowFactor * 0.85 + rand() * 0.4;
      dummy.scale.set(sc, sc * 0.9, sc);
      dummy.updateMatrix();
      bankMatrices.push(dummy.matrix.clone());
    }
  }

  if (bankMatrices.length > 0) {
    const bankInst = new THREE.InstancedMesh(snowBankGeo, snowBankMat, bankMatrices.length);
    bankMatrices.forEach((m, i) => bankInst.setMatrixAt(i, m));
    bankInst.instanceMatrix.needsUpdate = true;
    bankInst.frustumCulled = false;
    group.add(bankInst);
  }

  const setQuality = (quality: QualityPreset) => {
    const factor = quality === 'low' ? 0.35 : quality === 'medium' ? 0.68 : 1.0;
    const tCount = Math.floor(count * factor);
    const rCount = Math.floor(rockMatrices.length * factor);
    trunkInst.count = tCount;
    t1Inst.count = tCount;
    t2Inst.count = tCount;
    t3Inst.count = tCount;
    rockInst.count = rCount;
  };

  setQuality('high');

  return { group, setQuality };
}
