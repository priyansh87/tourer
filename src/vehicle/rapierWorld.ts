import RAPIER from '@dimforge/rapier3d-compat';
import type { TrackSpline } from '../track/spline';
import {
  GAS_STATION_COLLIDERS,
  GAS_STATION_FORECOURT_PAD,
} from '../world/gasStationConfig';

export interface RapierTrackWorld {
  world: RAPIER.World;
  groundColliderHandles: Set<number>;
  wallColliderHandles: Set<number>;
  dispose(): void;
}

function buildWallRibbon(
  track: TrackSpline,
  side: 1 | -1
): { vertices: Float32Array; indices: Uint32Array } {
  const samples = track.samples;
  const n = samples.length;
  const positions: number[] = [];
  const indices: number[] = [];
  let segVertBase = -1;

  for (let i = 0; i < n; i++) {
    const s = samples[i];
    // Leave gas station exit apron wide open on the -X (right) side of the start straight
    const inStationOpening =
      side === -1 && s.pos.z >= -26.0 && s.pos.z <= 14.0;
    if (inStationOpening) {
      segVertBase = -1;
      continue;
    }

    const lat = side * (s.roadWidth * 0.5 + s.shoulderWidth + 1.15);
    const bx = s.pos.x + s.left.x * lat;
    const by = s.pos.y + s.left.y * lat - 0.5;
    const bz = s.pos.z + s.left.z * lat;

    const curBase = positions.length / 3;
    positions.push(bx, by, bz);
    positions.push(bx, by + 4.0, bz);

    if (segVertBase >= 0) {
      const a = segVertBase;
      const b = segVertBase + 1;
      const c = curBase;
      const d = curBase + 1;
      if (side === 1) {
        indices.push(a, c, b);
        indices.push(b, c, d);
      } else {
        indices.push(a, b, c);
        indices.push(b, d, c);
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

  // 1. Continuous road + extended shoulder trimesh (single source of truth from TrackSpline)
  const samples = track.samples;
  const n = samples.length;
  const cols = 5;
  const roadVerts = new Float32Array(n * cols * 3);
  const roadIndices = new Uint32Array((n - 1) * (cols - 1) * 6);
  let idxPtr = 0;

  for (let i = 0; i < n; i++) {
    const s = samples[i];
    const halfRoad = s.roadWidth * 0.5;
    const outerEdge = halfRoad + s.shoulderWidth + 3.2;
    const lats = [outerEdge, halfRoad, 0, -halfRoad, -outerEdge];
    const yOffsets = [-0.14, 0.03, 0.055, 0.03, -0.14];

    for (let c = 0; c < cols; c++) {
      const vIdx = (i * cols + c) * 3;
      roadVerts[vIdx] = s.pos.x + s.left.x * lats[c] + s.up.x * yOffsets[c];
      roadVerts[vIdx + 1] = s.pos.y + s.left.y * lats[c] + s.up.y * yOffsets[c];
      roadVerts[vIdx + 2] = s.pos.z + s.left.z * lats[c] + s.up.z * yOffsets[c];
    }

    if (i < n - 1) {
      for (let c = 0; c < cols - 1; c++) {
        const a = i * cols + c;
        const b = a + 1;
        const d = (i + 1) * cols + c;
        const e = d + 1;
        // CCW upward-facing winding matching roadMesh.ts
        roadIndices[idxPtr++] = a;
        roadIndices[idxPtr++] = b;
        roadIndices[idxPtr++] = d;
        roadIndices[idxPtr++] = b;
        roadIndices[idxPtr++] = e;
        roadIndices[idxPtr++] = d;
      }
    }
  }

  const roadCollider = world.createCollider(
    RAPIER.ColliderDesc.trimesh(roadVerts, roadIndices)
      .setFriction(1.0)
      .setRestitution(0.0)
  );
  groundColliderHandles.add(roadCollider.handle);

  // 2. Gas station flat concrete forecourt pad (top flush at y = GAS_STATION_FORECOURT_PAD.y)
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

  // 3. Gas station structure colliders (building, pump island, signs, poles, dumpster, kerb)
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

  // Forecourt outer west & back boundary walls
  const westWall = world.createCollider(
    RAPIER.ColliderDesc.cuboid(0.5, 2.5, 22.0)
      .setTranslation(-27.2, 2.0, -6.5)
      .setFriction(0.10)
      .setRestitution(0.12)
  );
  wallColliderHandles.add(westWall.handle);

  const backWall = world.createCollider(
    RAPIER.ColliderDesc.cuboid(14.0, 2.5, 0.5)
      .setTranslation(-14.5, 2.0, -25.2)
      .setFriction(0.10)
      .setRestitution(0.12)
  );
  wallColliderHandles.add(backWall.handle);

  // 4. Roadside cliff / parapet wall ribbons (leaving gas station exit apron open)
  const leftWall = buildWallRibbon(track, 1);
  if (leftWall.indices.length > 0) {
    const c = world.createCollider(
      RAPIER.ColliderDesc.trimesh(leftWall.vertices, leftWall.indices)
        .setFriction(0.10)
        .setRestitution(0.12)
    );
    wallColliderHandles.add(c.handle);
  }

  const rightWall = buildWallRibbon(track, -1);
  if (rightWall.indices.length > 0) {
    const c = world.createCollider(
      RAPIER.ColliderDesc.trimesh(rightWall.vertices, rightWall.indices)
        .setFriction(0.10)
        .setRestitution(0.12)
    );
    wallColliderHandles.add(c.handle);
  }

  const dispose = () => {
    world.free();
  };

  return {
    world,
    groundColliderHandles,
    wallColliderHandles,
    dispose,
  };
}
