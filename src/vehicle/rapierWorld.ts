import RAPIER from '@dimforge/rapier3d-compat';
import type { TrackSpline } from '../track/spline';
import { CHUNK_LENGTH_M } from '../track/roadMesh';
import { APARTMENT_COMPLEXES, findComplexAtS } from '../track/trackData';
import {
  GAS_STATION_COLLIDERS,
  GAS_STATION_FORECOURT_PAD,
} from '../world/gasStationConfig';

const PHYS_CHUNK_BEHIND = 1;
const PHYS_CHUNK_AHEAD = 2;

export interface RapierTrackWorld {
  world: RAPIER.World;
  groundColliderHandles: Set<number>;
  wallColliderHandles: Set<number>;
  updateChunks(currentS: number): void;
  dispose(): void;
}

interface PhysicsChunk {
  colliders: RAPIER.Collider[];
}

function buildWallRibbonForSpan(
  track: TrackSpline,
  iStart: number,
  iEnd: number,
  side: 1 | -1
): { vertices: Float32Array; indices: Uint32Array } {
  const samples = track.samples;
  const positions: number[] = [];
  const indices: number[] = [];
  let segVertBase = -1;

  for (let i = iStart; i <= iEnd; i++) {
    const s = samples[i];
    // Leave gas station exit apron wide open on the -X (right) side
    if (side === -1 && s.s >= -26.0 && s.s <= 18.0) {
      segVertBase = -1;
      continue;
    }

    // Leave drive-in apartment complex driveways wide open
    const cpx = findComplexAtS(s.s);
    if (cpx && cpx.side === side && s.s >= cpx.sStart + 4.0 && s.s <= cpx.sEnd - 4.0) {
      segVertBase = -1;
      continue;
    }

    const halfRoad = s.roadWidth * 0.5;
    const hasRail = !s.isTunnel && (side === 1 ? s.guardrailLeft : s.guardrailRight);
    const hasRetaining = !s.isTunnel && !s.isBridge && s.retainingWallSide === side;

    // Place collision face flush with the solid guardrail, tunnel wall, bridge curb, or safety edge
    let latDist: number;
    let wallH = 3.2;
    if (s.isTunnel) {
      latDist = 5.1;
      wallH = 4.2;
    } else if (s.isBridge) {
      latDist = halfRoad + 0.58;
      wallH = 2.0;
    } else if (hasRail) {
      latDist = halfRoad + 0.56;
      wallH = 1.65;
    } else if (hasRetaining) {
      latDist = halfRoad + s.shoulderWidth + 0.35;
      wallH = 4.2;
    } else {
      latDist = halfRoad + s.shoulderWidth + 1.35;
      wallH = 3.0;
    }

    const lat = side * latDist;
    const bx = s.pos.x + s.left.x * lat;
    const by = s.pos.y + s.left.y * lat - 0.35;
    const bz = s.pos.z + s.left.z * lat;

    const curBase = positions.length / 3;
    positions.push(bx, by, bz);
    positions.push(bx, by + wallH, bz);

    if (segVertBase >= 0) {
      const a = segVertBase;
      const b = segVertBase + 1;
      const c = curBase;
      const d = curBase + 1;
      if (side === 1) {
        indices.push(a, c, b, b, c, d);
      } else {
        indices.push(a, b, c, b, d, c);
      }
    }
    segVertBase = curBase;
  }

  return {
    vertices: new Float32Array(positions),
    indices: new Uint32Array(indices),
  };
}

export function createRapierTrackWorld(track: TrackSpline): RapierTrackWorld {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.integrationParameters.dt = 1 / 120;

  const groundColliderHandles = new Set<number>();
  const wallColliderHandles = new Set<number>();

  // Permanent Gas Station forecourt pad & structure colliders
  const padMinX = -28.5;
  const padMaxX = -3.6;
  const padMinZ = -26.5;
  const padMaxZ = 13.5;
  const padCollider = world.createCollider(
    RAPIER.ColliderDesc.cuboid(
      (padMaxX - padMinX) * 0.5,
      0.5,
      (padMaxZ - padMinZ) * 0.5
    )
      .setTranslation(
        (padMinX + padMaxX) * 0.5,
        GAS_STATION_FORECOURT_PAD.y - 0.5,
        (padMinZ + padMaxZ) * 0.5
      )
      .setFriction(1.0)
      .setRestitution(0.0)
  );
  groundColliderHandles.add(padCollider.handle);

  for (let i = 0; i < GAS_STATION_COLLIDERS.length; i++) {
    const box = GAS_STATION_COLLIDERS[i];
    const col = world.createCollider(
      RAPIER.ColliderDesc.cuboid(
        (box.maxX - box.minX) * 0.5,
        2.0,
        (box.maxZ - box.minZ) * 0.5
      )
        .setTranslation(
          (box.minX + box.maxX) * 0.5,
          2.0,
          (box.minZ + box.maxZ) * 0.5
        )
        .setFriction(0.12)
        .setRestitution(0.12)
    );
    wallColliderHandles.add(col.handle);
  }

  const westWall = world.createCollider(
    RAPIER.ColliderDesc.cuboid(0.5, 2.5, 22.0)
      .setTranslation(-27.2, 2.0, -6.5)
      .setFriction(0.1)
      .setRestitution(0.12)
  );
  wallColliderHandles.add(westWall.handle);

  const backWall = world.createCollider(
    RAPIER.ColliderDesc.cuboid(14.0, 2.5, 0.5)
      .setTranslation(-14.5, 2.0, -25.2)
      .setFriction(0.1)
      .setRestitution(0.12)
  );
  wallColliderHandles.add(backWall.handle);

  const samples = track.samples;
  const minChunk = Math.floor(samples[0].s / CHUNK_LENGTH_M);
  const maxChunk = Math.floor(samples[samples.length - 1].s / CHUNK_LENGTH_M);

  const chunkSampleBounds = new Map<number, [number, number]>();
  for (let c = minChunk; c <= maxChunk; c++) {
    const s0 = c * CHUNK_LENGTH_M;
    const s1 = s0 + CHUNK_LENGTH_M;
    let iStart = -1;
    let iEnd = -1;
    // Overlap 6 m across chunk seams so suspension raycasts never drop through seams
    for (let i = 0; i < samples.length; i++) {
      const s = samples[i].s;
      if (s >= s0 - 6.0 && iStart < 0) iStart = i;
      if (s <= s1 + 6.0) iEnd = i;
    }
    if (iStart >= 0 && iEnd > iStart) {
      chunkSampleBounds.set(c, [iStart, iEnd]);
    }
  }

  const activeChunks = new Map<number, PhysicsChunk>();
  let lastCenterChunk = -99999;

  const buildPhysicsChunk = (chunkIdx: number): PhysicsChunk | null => {
    const bounds = chunkSampleBounds.get(chunkIdx);
    if (!bounds) return null;
    const [iStart, iEnd] = bounds;
    const n = iEnd - iStart + 1;
    const colliders: RAPIER.Collider[] = [];

    // 1. Road + shoulder trimesh
    const cols = 5;
    const roadVerts = new Float32Array(n * cols * 3);
    const roadIndices = new Uint32Array((n - 1) * (cols - 1) * 6);
    let idxPtr = 0;

    for (let k = 0; k < n; k++) {
      const s = samples[iStart + k];
      const halfRoad = s.roadWidth * 0.5;
      const outerEdge = halfRoad + s.shoulderWidth + 3.2;
      const lats = [outerEdge, halfRoad, 0, -halfRoad, -outerEdge];
      const yOffsets = [-0.14, 0.03, 0.055, 0.03, -0.14];

      for (let c = 0; c < cols; c++) {
        const vIdx = (k * cols + c) * 3;
        roadVerts[vIdx] = s.pos.x + s.left.x * lats[c] + s.up.x * yOffsets[c];
        roadVerts[vIdx + 1] = s.pos.y + s.left.y * lats[c] + s.up.y * yOffsets[c];
        roadVerts[vIdx + 2] = s.pos.z + s.left.z * lats[c] + s.up.z * yOffsets[c];
      }

      if (k < n - 1) {
        for (let c = 0; c < cols - 1; c++) {
          const a = k * cols + c;
          const b = a + 1;
          const d = (k + 1) * cols + c;
          const e = d + 1;
          roadIndices[idxPtr++] = a;
          roadIndices[idxPtr++] = b;
          roadIndices[idxPtr++] = d;
          roadIndices[idxPtr++] = b;
          roadIndices[idxPtr++] = e;
          roadIndices[idxPtr++] = d;
        }
      }
    }

    const roadCol = world.createCollider(
      RAPIER.ColliderDesc.trimesh(roadVerts, roadIndices)
        .setFriction(1.0)
        .setRestitution(0.0)
    );
    groundColliderHandles.add(roadCol.handle);
    colliders.push(roadCol);

    // 2. Solid left & right guardrail / retaining wall / tunnel / bridge curb colliders
    const leftWall = buildWallRibbonForSpan(track, iStart, iEnd, 1);
    if (leftWall.indices.length > 0) {
      const c = world.createCollider(
        RAPIER.ColliderDesc.trimesh(leftWall.vertices, leftWall.indices)
          .setFriction(0.14)
          .setRestitution(0.16)
      );
      wallColliderHandles.add(c.handle);
      colliders.push(c);
    }

    const rightWall = buildWallRibbonForSpan(track, iStart, iEnd, -1);
    if (rightWall.indices.length > 0) {
      const c = world.createCollider(
        RAPIER.ColliderDesc.trimesh(rightWall.vertices, rightWall.indices)
          .setFriction(0.14)
          .setRestitution(0.16)
      );
      wallColliderHandles.add(c.handle);
      colliders.push(c);
    }

    // 3. Drive-in apartment complex courtyard ground, perimeter walls & solid building colliders
    const chunkStartS = chunkIdx * CHUNK_LENGTH_M;
    const chunkEndS = chunkStartS + CHUNK_LENGTH_M;
    for (let ci = 0; ci < APARTMENT_COMPLEXES.length; ci++) {
      const cpx = APARTMENT_COMPLEXES[ci];
      const sMid = (cpx.sStart + cpx.sEnd) * 0.5;
      if (sMid < chunkStartS || sMid >= chunkEndS) continue;

      const ms = track.getSampleAtS(sMid);
      const halfRoad = ms.roadWidth * 0.5;
      const len = cpx.sEnd - cpx.sStart;
      const depth = cpx.depthM;
      const roadYaw = Math.atan2(ms.tangent.x, ms.tangent.z);
      const halfY = roadYaw * 0.5;
      const qYaw = { x: 0, y: Math.sin(halfY), z: 0, w: Math.cos(halfY) };
      const sinY = Math.sin(roadYaw);
      const cosY = Math.cos(roadYaw);
      // Basis vectors matching atan2(tangent.x, tangent.z): +Z = forward, +X = left
      const fwdX = sinY;
      const fwdZ = cosY;
      const leftX = cosY;
      const leftZ = -sinY;

      // Ground courtyard pad flush with road edge at ms.pos.y + 0.03
      const padCenterOut = halfRoad + depth * 0.5 + 0.5;
      const padX = ms.pos.x + leftX * cpx.side * padCenterOut;
      const padZ = ms.pos.z + leftZ * cpx.side * padCenterOut;
      const padCol = world.createCollider(
        RAPIER.ColliderDesc.cuboid((depth + 2.0) * 0.5, 0.5, (len + 2.0) * 0.5)
          .setTranslation(padX, ms.pos.y + 0.03 - 0.5, padZ)
          .setRotation(qYaw)
          .setFriction(1.0)
          .setRestitution(0.0)
      );
      groundColliderHandles.add(padCol.handle);
      colliders.push(padCol);

      // Back boundary wall + 2 flanking side walls (leaving road entrance completely open)
      const backOut = halfRoad + depth + 0.6;
      const backCol = world.createCollider(
        RAPIER.ColliderDesc.cuboid(0.5, 2.5, (len + 1.0) * 0.5)
          .setTranslation(
            ms.pos.x + leftX * cpx.side * backOut,
            ms.pos.y + 2.0,
            ms.pos.z + leftZ * cpx.side * backOut
          )
          .setRotation(qYaw)
          .setFriction(0.12)
          .setRestitution(0.14)
      );
      wallColliderHandles.add(backCol.handle);
      colliders.push(backCol);

      for (const sSign of [-1, 1] as const) {
        const sideCol = world.createCollider(
          RAPIER.ColliderDesc.cuboid(depth * 0.5, 2.5, 0.5)
            .setTranslation(
              ms.pos.x + leftX * cpx.side * padCenterOut + fwdX * sSign * (len * 0.5),
              ms.pos.y + 2.0,
              ms.pos.z + leftZ * cpx.side * padCenterOut + fwdZ * sSign * (len * 0.5)
            )
            .setRotation(qYaw)
            .setFriction(0.12)
            .setRestitution(0.14)
        );
        wallColliderHandles.add(sideCol.handle);
        colliders.push(sideCol);
      }

      // Solid cuboid collider for each building inside the complex
      for (let bi = 0; bi < cpx.buildings.length; bi++) {
        const b = cpx.buildings[bi];
        const bOut = halfRoad + b.offsetOut;
        const bx = ms.pos.x + leftX * cpx.side * bOut + fwdX * b.offsetS;
        const bz = ms.pos.z + leftZ * cpx.side * bOut + fwdZ * b.offsetS;
        const byaw = roadYaw + b.yawOffset;
        const qb = { x: 0, y: Math.sin(byaw * 0.5), z: 0, w: Math.cos(byaw * 0.5) };
        const bCol = world.createCollider(
          RAPIER.ColliderDesc.cuboid(b.footprintZ * 0.5, 6.0, b.footprintX * 0.5)
            .setTranslation(bx, ms.pos.y + 6.0, bz)
            .setRotation(qb)
            .setFriction(0.16)
            .setRestitution(0.12)
        );
        wallColliderHandles.add(bCol.handle);
        colliders.push(bCol);
      }
    }

    return { colliders };
  };

  const removePhysicsChunk = (ch: PhysicsChunk) => {
    for (let i = 0; i < ch.colliders.length; i++) {
      const col = ch.colliders[i];
      groundColliderHandles.delete(col.handle);
      wallColliderHandles.delete(col.handle);
      world.removeCollider(col, false);
    }
  };

  const updateChunks = (currentS: number) => {
    const centerChunk = Math.floor(currentS / CHUNK_LENGTH_M);
    if (centerChunk === lastCenterChunk) return;
    lastCenterChunk = centerChunk;

    const keepMin = Math.max(minChunk, centerChunk - PHYS_CHUNK_BEHIND);
    const keepMax = Math.min(maxChunk, centerChunk + PHYS_CHUNK_AHEAD);

    for (const [idx, ch] of activeChunks) {
      if (idx < keepMin || idx > keepMax) {
        removePhysicsChunk(ch);
        activeChunks.delete(idx);
      }
    }

    for (let idx = keepMin; idx <= keepMax; idx++) {
      if (activeChunks.has(idx)) continue;
      const ch = buildPhysicsChunk(idx);
      if (ch) activeChunks.set(idx, ch);
    }
  };

  updateChunks(0);

  const dispose = () => {
    world.free();
  };

  return {
    world,
    groundColliderHandles,
    wallColliderHandles,
    updateChunks,
    dispose,
  };
}
