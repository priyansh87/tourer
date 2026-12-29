import * as THREE from 'three';
import type { TrackSpline } from '../track/spline';
import { BRO_SIGN_SPECS, TRACK_ZONES, type BroSignSpec } from '../track/trackData';
import { STAGE_START_LINE_S } from './gasStationConfig';

export interface WorldProps {
  group: THREE.Group;
  setStartLight(stage: 'off' | 'red' | 'amber' | 'green'): void;
  update(time: number): void;
  dispose(): void;
}

const GUARD_RAIL_CURVATURE_THRESHOLD = 0.0085;

function createSignTexture(spec: BroSignSpec): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  if (spec.style === 'yellow') {
    ctx.fillStyle = '#e7b932';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.strokeStyle = '#181818';
    ctx.lineWidth = 18;
    ctx.strokeRect(12, 12, c.width - 24, c.height - 24);
    ctx.fillStyle = '#141414';
  } else if (spec.style === 'warning') {
    ctx.fillStyle = '#cf3229';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.strokeStyle = '#f5f2e8';
    ctx.lineWidth = 16;
    ctx.strokeRect(12, 12, c.width - 24, c.height - 24);
    ctx.fillStyle = '#ffffff';
  } else {
    ctx.fillStyle = '#f2ede0';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.fillStyle = '#e3aa1f';
    ctx.fillRect(0, 0, c.width, 92);
    ctx.strokeStyle = '#1d2226';
    ctx.lineWidth = 12;
    ctx.strokeRect(8, 8, c.width - 16, c.height - 16);
    ctx.fillStyle = '#181c20';
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '800 56px "Barlow Condensed", Arial, sans-serif';
  ctx.fillText(spec.title, c.width / 2, spec.style === 'milestone' ? 50 : 96);

  ctx.font = '700 38px "Barlow Condensed", Arial, sans-serif';
  ctx.fillText(spec.subtitle, c.width / 2, spec.style === 'milestone' ? 175 : 178);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createBannerTexture(title: string, subtitle: string, accent: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 192;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#101419';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = accent;
  ctx.fillRect(0, 0, c.width, 16);
  ctx.fillRect(0, c.height - 16, c.width, 16);
  ctx.fillStyle = '#f4f6f8';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '800 76px "Barlow Condensed", Arial, sans-serif';
  ctx.fillText(title, c.width / 2, 76);
  ctx.fillStyle = accent;
  ctx.font = '700 34px "JetBrains Mono", monospace';
  ctx.fillText(subtitle, c.width / 2, 140);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function buildWorldProps(track: TrackSpline): WorldProps {
  const group = new THREE.Group();
  const samples = track.samples;

  const disposableGeos: THREE.BufferGeometry[] = [];
  const disposableMats: THREE.Material[] = [];
  const disposableTexs: THREE.Texture[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    disposableGeos.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    disposableMats.push(m);
    return m;
  };
  const trackTex = <T extends THREE.Texture>(t: T): T => {
    disposableTexs.push(t);
    return t;
  };

  // 1. Yellow-and-black painted Himalayan bollards (outside shoulder + margin; skip sharp curve rail zones)
  const bollardGeo = trackGeo(new THREE.BoxGeometry(0.32, 0.96, 0.32));
  const bc = document.createElement('canvas');
  bc.width = 64;
  bc.height = 128;
  const bctx = bc.getContext('2d')!;
  bctx.fillStyle = '#f2c12e';
  bctx.fillRect(0, 0, 64, 128);
  bctx.fillStyle = '#17191c';
  bctx.fillRect(0, 26, 64, 22);
  bctx.fillRect(0, 74, 64, 22);
  bctx.fillStyle = '#ff3830';
  bctx.fillRect(20, 8, 24, 12);
  const bollardTex = trackTex(new THREE.CanvasTexture(bc));
  bollardTex.colorSpace = THREE.SRGBColorSpace;
  const bollardMat = trackMat(new THREE.MeshStandardMaterial({ map: bollardTex, roughness: 0.7 }));

  const bMats: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();
  for (let i = 6; i < samples.length - 8; i += 6) {
    const s = samples[i];
    if (s.s < 8 || s.s > track.totalLength - 8) continue;
    const isSharp = Math.abs(s.curvature) > GUARD_RAIL_CURVATURE_THRESHOLD;
    const railSide = s.curvature > 0 ? -1 : 1;

    if (!isSharp && i % 18 !== 0) continue;
    const sides = isSharp ? [-railSide] : [-1, 1];
    for (const side of sides) {
      const dist = s.roadWidth * 0.5 + s.shoulderWidth + 0.45;
      dummy.position
        .copy(s.pos)
        .addScaledVector(s.left, side * dist)
        .addScaledVector(s.up, 0.42);

      // Verify clearance against adjacent switchback tiers
      const check = track.queryTerrainSample(dummy.position.x, dummy.position.z);
      const minClearance = check.sample.roadWidth * 0.5 + check.sample.shoulderWidth;
      if (check.dist < minClearance + 0.25) continue;

      dummy.lookAt(
        dummy.position.x + s.tangent.x * 5,
        dummy.position.y,
        dummy.position.z + s.tangent.z * 5
      );
      dummy.updateMatrix();
      bMats.push(dummy.matrix.clone());
    }
  }
  const bollardInst = new THREE.InstancedMesh(bollardGeo, bollardMat, bMats.length);
  bMats.forEach((m, idx) => bollardInst.setMatrixAt(idx, m));
  bollardInst.instanceMatrix.needsUpdate = true;
  bollardInst.frustumCulled = false;
  group.add(bollardInst);

  // 2. Iconic BRO Road Signs & Milestones (strictly outside road + shoulder + board half-width margin)
  const poleMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x3b4046, roughness: 0.6, metalness: 0.6 }));
  const poleGeo = trackGeo(new THREE.CylinderGeometry(0.06, 0.07, 3.2, 6));
  const boardGeo = trackGeo(new THREE.BoxGeometry(2.6, 1.3, 0.08));

  for (const spec of BRO_SIGN_SPECS) {
    const s = track.getSampleAtFraction(spec.fraction);
    const dist = s.roadWidth * 0.5 + s.shoulderWidth + 2.6;
    const sx = s.pos.x + s.left.x * spec.side * dist;
    const sz = s.pos.z + s.left.z * spec.side * dist;

    // Multi-tier clearance check so sign boards never clip road/shoulder
    const check = track.queryTerrainSample(sx, sz);
    const minClearance = check.sample.roadWidth * 0.5 + check.sample.shoulderWidth;
    if (check.dist < minClearance + 2.0) continue;

    const signGroup = new THREE.Group();
    signGroup.position.set(sx, s.pos.y + s.left.y * spec.side * dist, sz);
    signGroup.lookAt(
      signGroup.position.x - s.tangent.x * 10,
      signGroup.position.y,
      signGroup.position.z - s.tangent.z * 10
    );

    const pole = new THREE.Mesh(poleGeo, poleMat);
    pole.position.y = 1.6;
    signGroup.add(pole);

    const signTex = trackTex(createSignTexture(spec));
    const signMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: signTex,
        roughness: 0.5,
        metalness: 0.15,
      })
    );
    const board = new THREE.Mesh(boardGeo, signMat);
    board.position.y = 2.65;
    signGroup.add(board);

    group.add(signGroup);
  }

  // 3. Tibetan Prayer Flags (Lungta) overhead — poles strictly outside road + shoulder + margin
  const flagFractions = [0.22, 0.44, 0.52, 0.62, 0.76, 0.88];
  const flagColors = [0x1c63c9, 0xf2f4f7, 0xd9352b, 0x269948, 0xf2c629];
  const flagMeshes: { mesh: THREE.Mesh; phase: number; baseY: number }[] = [];
  const flagGeo = trackGeo(new THREE.PlaneGeometry(0.46, 0.38));
  const flagPoleGeo = trackGeo(new THREE.CylinderGeometry(0.08, 0.11, 6.2, 6));
  const flagMats = flagColors.map((col) =>
    trackMat(
      new THREE.MeshStandardMaterial({
        color: col,
        roughness: 0.85,
        side: THREE.DoubleSide,
      })
    )
  );
  const ropeMat = trackMat(new THREE.LineBasicMaterial({ color: 0x222222 }));

  for (const frac of flagFractions) {
    const s = track.getSampleAtFraction(frac);
    const spanHalf = s.roadWidth * 0.5 + s.shoulderWidth + 2.2;
    const poleH = 6.2;

    const pLeft = s.pos.clone().addScaledVector(s.left, spanHalf);
    const pRight = s.pos.clone().addScaledVector(s.left, -spanHalf);

    for (const base of [pLeft, pRight]) {
      const p = new THREE.Mesh(flagPoleGeo, poleMat);
      p.position.set(base.x, base.y + poleH * 0.5 - 0.3, base.z);
      group.add(p);
    }

    const numFlags = 18;
    const ropePts: THREE.Vector3[] = [];
    for (let i = 0; i <= numFlags; i++) {
      const t = i / numFlags;
      const pt = new THREE.Vector3().lerpVectors(pLeft, pRight, t);
      const sag = Math.sin(t * Math.PI) * 1.15;
      pt.y += poleH - 0.65 - sag;
      ropePts.push(pt);

      if (i < numFlags) {
        const fm = new THREE.Mesh(flagGeo, flagMats[i % flagMats.length]);
        fm.position.copy(pt).add(new THREE.Vector3(0, -0.22, 0));
        fm.lookAt(
          fm.position.x + s.tangent.x * 5,
          fm.position.y,
          fm.position.z + s.tangent.z * 5
        );
        group.add(fm);
        flagMeshes.push({ mesh: fm, phase: i * 0.55 + frac * 17, baseY: fm.position.y });
      }
    }

    const ropeGeo = trackGeo(new THREE.BufferGeometry().setFromPoints(ropePts));
    group.add(new THREE.Line(ropeGeo, ropeMat));
  }

  // 4. Cliffside Waterfall in Sector 2 feeding the wet tarmac zone
  const wfSample = track.getSampleAtFraction(TRACK_ZONES.waterfallFraction);
  const wfGroup = new THREE.Group();
  const wfPos = wfSample.pos
    .clone()
    .addScaledVector(wfSample.left, wfSample.roadWidth * 0.5 + wfSample.shoulderWidth + 2.4);
  wfGroup.position.copy(wfPos);
  wfGroup.lookAt(
    wfPos.x - wfSample.left.x * 10,
    wfPos.y,
    wfPos.z - wfSample.left.z * 10
  );

  const wfc = document.createElement('canvas');
  wfc.width = 128;
  wfc.height = 256;
  const wfctx = wfc.getContext('2d')!;
  wfctx.fillStyle = '#4b7e96';
  wfctx.fillRect(0, 0, 128, 256);
  for (let i = 0; i < 65; i++) {
    const x = Math.random() * 128;
    const h = 40 + Math.random() * 110;
    wfctx.fillStyle = `rgba(225, 244, 255, ${0.25 + Math.random() * 0.55})`;
    wfctx.fillRect(x, Math.random() * 256, 3 + Math.random() * 7, h);
  }
  const wfTex = trackTex(new THREE.CanvasTexture(wfc));
  wfTex.wrapS = THREE.RepeatWrapping;
  wfTex.wrapT = THREE.RepeatWrapping;
  wfTex.colorSpace = THREE.SRGBColorSpace;

  const wfMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: wfTex,
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
    })
  );
  const wfSheet = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(7.2, 26)), wfMat);
  wfSheet.position.set(0, 11.5, 0);
  wfGroup.add(wfSheet);

  const mistMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0xdcebf5,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
    })
  );
  const mistBlob = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(4.5, 10, 8)), mistMat);
  mistBlob.scale.set(1.8, 0.75, 1.1);
  mistBlob.position.set(0, 1.2, 2.2);
  wfGroup.add(mistBlob);
  group.add(wfGroup);

  // 5. Slim Start Gate positioned on the road timing line (STAGE_START_LINE_S)
  const startS = track.getSampleAtS(STAGE_START_LINE_S);
  const startGroup = new THREE.Group();
  startGroup.position.copy(startS.pos);
  startGroup.lookAt(
    startS.pos.x + startS.tangent.x * 10,
    startS.pos.y,
    startS.pos.z + startS.tangent.z * 10
  );

  const gantryMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x6b747a, roughness: 0.55, metalness: 0.45 })
  );
  const lampHousingMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x242a30, roughness: 0.6, metalness: 0.35 })
  );
  const span = startS.roadWidth + startS.shoulderWidth * 2 + 1.0;
  const startLegGeo = trackGeo(new THREE.CylinderGeometry(0.11, 0.13, 4.45, 8));
  for (const xSide of [-1, 1]) {
    const leg = new THREE.Mesh(startLegGeo, gantryMat);
    leg.position.set(xSide * span * 0.5, 2.22, 0);
    startGroup.add(leg);
  }
  const topBeam = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(span + 0.3, 0.14, 0.14)),
    gantryMat
  );
  topBeam.position.set(0, 4.35, 0);
  startGroup.add(topBeam);

  const startBannerTex = trackTex(
    createBannerTexture('DILLI – MANALI', 'EXPRESSWAY · NH-3 · 6.0 KM', '#f2b705')
  );
  const bannerWidth = Math.min(span - 0.6, 8.2);
  const crossBanner = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(bannerWidth, 0.58, 0.12)),
    trackMat(new THREE.MeshStandardMaterial({ map: startBannerTex, roughness: 0.62 }))
  );
  crossBanner.position.set(0, 4.18, 0);
  startGroup.add(crossBanner);

  const lampBar = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(2.1, 0.34, 0.18)),
    lampHousingMat
  );
  lampBar.position.set(0, 3.62, 0);
  startGroup.add(lampBar);

  const bulbGeo = trackGeo(new THREE.SphereGeometry(0.13, 12, 10));
  const lightMats: THREE.MeshBasicMaterial[] = [];
  for (let i = 0; i < 3; i++) {
    const mat = trackMat(new THREE.MeshBasicMaterial({ color: 0x24282c }));
    lightMats.push(mat);
    const bulb = new THREE.Mesh(bulbGeo, mat);
    bulb.position.set((i - 1) * 0.62, 3.62, -0.10);
    startGroup.add(bulb);
  }

  // Painted white START timing strip directly beneath the start gantry
  const startStripCanvas = document.createElement('canvas');
  startStripCanvas.width = 256;
  startStripCanvas.height = 64;
  const sctx = startStripCanvas.getContext('2d')!;
  sctx.fillStyle = '#f2f4ee';
  sctx.fillRect(0, 18, 256, 28);
  sctx.fillStyle = '#1b2024';
  sctx.font = '800 22px sans-serif';
  sctx.textAlign = 'center';
  sctx.textBaseline = 'middle';
  sctx.fillText('START  /  प्रारंभ', 128, 32);
  const startStripTex = trackTex(new THREE.CanvasTexture(startStripCanvas));
  startStripTex.colorSpace = THREE.SRGBColorSpace;
  const startStrip = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(startS.roadWidth * 0.94, 1.45)),
    trackMat(
      new THREE.MeshStandardMaterial({
        map: startStripTex,
        roughness: 0.68,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      })
    )
  );
  startStrip.rotation.x = -Math.PI / 2;
  startStrip.position.y = 0.088;
  startGroup.add(startStrip);

  group.add(startGroup);

  // 6. Sector 1 & Sector 2 Checkpoint Flags (posts outside road + shoulder)
  const sectorPostGeo = trackGeo(new THREE.CylinderGeometry(0.14, 0.16, 4.8, 8));
  const sectorMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x24a3e0,
      emissive: 0x0e5b80,
      emissiveIntensity: 0.6,
      roughness: 0.4,
    })
  );
  const sectorPlaneGeo = trackGeo(new THREE.PlaneGeometry(3.4, 0.8));

  for (const [idx, sVal] of [track.sectorLengths[0], track.sectorLengths[1]].entries()) {
    const s = track.getSampleAtS(sVal);
    const gate = new THREE.Group();
    gate.position.copy(s.pos);
    gate.lookAt(s.pos.x + s.tangent.x * 10, s.pos.y, s.pos.z + s.tangent.z * 10);
    for (const side of [-1, 1]) {
      const p = new THREE.Mesh(sectorPostGeo, sectorMat);
      p.position.set(side * (s.roadWidth * 0.5 + s.shoulderWidth + 0.6), 2.4, 0);
      gate.add(p);
    }
    const labelTex = trackTex(createBannerTexture(`SECTOR ${idx + 1}`, 'SPLIT CHECKPOINT', '#24a3e0'));
    const label = new THREE.Mesh(
      sectorPlaneGeo,
      trackMat(new THREE.MeshBasicMaterial({ map: labelTex, side: THREE.DoubleSide }))
    );
    label.position.set(0, 4.8, 0);
    gate.add(label);
    group.add(gate);
  }

  // 7. Wooden Himachal Summit Finish Arch (posts outside road + shoulder)
  const finS = track.getSampleAtS(track.totalLength);
  const finGroup = new THREE.Group();
  finGroup.position.copy(finS.pos);
  finGroup.lookAt(finS.pos.x + finS.tangent.x * 10, finS.pos.y, finS.pos.z + finS.tangent.z * 10);
  const woodMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x5c3e26, roughness: 0.9 }));
  const fSpan = finS.roadWidth + finS.shoulderWidth * 2 + 1.4;
  const finPostGeo = trackGeo(new THREE.BoxGeometry(0.58, 7.6, 0.58));
  for (const xSide of [-1, 1]) {
    const post = new THREE.Mesh(finPostGeo, woodMat);
    post.position.set(xSide * fSpan * 0.5, 3.8, 0);
    finGroup.add(post);
  }
  const finBannerTex = trackTex(createBannerTexture('EXPRESSWAY FINISH', 'MANALI VALLEY ARRIVAL · 6.0 KM', '#32d97e'));
  const fBanner = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(fSpan + 0.8, 1.85, 0.55)),
    trackMat(new THREE.MeshStandardMaterial({ map: finBannerTex, roughness: 0.55 }))
  );
  fBanner.position.set(0, 6.7, 0);
  finGroup.add(fBanner);

  const chkCanvas = document.createElement('canvas');
  chkCanvas.width = 256;
  chkCanvas.height = 64;
  const cctx = chkCanvas.getContext('2d')!;
  for (let x = 0; x < 16; x++) {
    for (let y = 0; y < 4; y++) {
      cctx.fillStyle = (x + y) % 2 === 0 ? '#f4f4f4' : '#141414';
      cctx.fillRect(x * 16, y * 16, 16, 16);
    }
  }
  const chkTex = trackTex(new THREE.CanvasTexture(chkCanvas));
  chkTex.colorSpace = THREE.SRGBColorSpace;
  const chkStrip = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(finS.roadWidth, 2.0)),
    trackMat(
      new THREE.MeshStandardMaterial({
        map: chkTex,
        roughness: 0.7,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      })
    )
  );
  chkStrip.rotation.x = -Math.PI / 2;
  chkStrip.position.y = 0.085;
  finGroup.add(chkStrip);
  group.add(finGroup);

  const setStartLight = (stage: 'off' | 'red' | 'amber' | 'green') => {
    const color =
      stage === 'red'
        ? 0xff2828
        : stage === 'amber'
          ? 0xffaa18
          : stage === 'green'
            ? 0x22ff6e
            : 0x222222;
    for (const m of lightMats) {
      m.color.setHex(color);
    }
  };

  const update = (time: number) => {
    wfTex.offset.y = (time * 0.9) % 1;
    for (let i = 0; i < flagMeshes.length; i++) {
      const f = flagMeshes[i];
      f.mesh.rotation.x = Math.sin(time * 5.2 + f.phase) * 0.24 + 0.1;
      f.mesh.position.y = f.baseY + Math.sin(time * 4.0 + f.phase * 0.8) * 0.025;
    }
  };

  const dispose = () => {
    bollardInst.dispose();
    for (const g of disposableGeos) g.dispose();
    for (const m of disposableMats) m.dispose();
    for (const t of disposableTexs) t.dispose();
  };

  return { group, setStartLight, update, dispose };
}
