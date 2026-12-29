import * as THREE from 'three';
import type { VehicleTelemetry } from '../types';

export interface SupraCarMesh {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  exteriorShell: THREE.Group;
  hoodOnlyMesh: THREE.Group;
  frontWheels: THREE.Group[];
  rearWheels: THREE.Group[];
  brakeLightMat: THREE.MeshStandardMaterial;
  headlightL: THREE.SpotLight;
  headlightR: THREE.SpotLight;
  flameMesh: THREE.Mesh;
  update(telemetry: VehicleTelemetry, pos: THREE.Vector3, time: number): void;
  setCockpitVisibility(inCockpit: boolean): void;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 128, 12, 64, 128, 118);
  g.addColorStop(0, 'rgba(0,0,0,0.88)');
  g.addColorStop(0.55, 'rgba(0,0,0,0.52)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 256);
  return new THREE.CanvasTexture(c);
}

/**
 * Glossy Jet-Black Mk4 Toyota Supra (JZA80) — procedural high-craft model.
 * Orientation: forward = +Z, up = +Y, left = +X, right = -X.
 */
export function buildSupraCar(): SupraCarMesh {
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const exteriorShell = new THREE.Group();
  bodyGroup.add(exteriorShell);

  const hoodOnlyMesh = new THREE.Group();
  bodyGroup.add(hoodOnlyMesh);

  // Signature shining jet-black metallic clearcoat paint!
  const paintMat = new THREE.MeshPhysicalMaterial({
    color: 0x06070a,
    metalness: 0.88,
    roughness: 0.11,
    clearcoat: 1.0,
    clearcoatRoughness: 0.035,
    envMapIntensity: 2.35,
    reflectivity: 1.0,
  });

  const trimMat = new THREE.MeshStandardMaterial({
    color: 0x101216,
    metalness: 0.4,
    roughness: 0.48,
  });

  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x05090f,
    metalness: 0.25,
    roughness: 0.06,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    envMapIntensity: 2.2,
    transparent: true,
    opacity: 0.9,
  });

  const chromeMat = new THREE.MeshStandardMaterial({
    color: 0xd8dee6,
    metalness: 0.95,
    roughness: 0.12,
  });

  const intercoolerMat = new THREE.MeshStandardMaterial({
    color: 0xc2cbd4,
    metalness: 0.9,
    roughness: 0.28,
  });

  // --- Sculpted Mk4 Supra Lower Chassis & Wide Haunches ---
  const chassisMain = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.48, 4.34), paintMat);
  chassisMain.position.set(0, 0.50, 0.0);
  chassisMain.castShadow = true;
  exteriorShell.add(chassisMain);

  // Sculpted side skirts & lower splitter
  const skirtL = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.16, 2.7), paintMat);
  skirtL.position.set(0.90, 0.26, -0.05);
  const skirtR = skirtL.clone();
  skirtR.position.x = -0.90;
  exteriorShell.add(skirtL, skirtR);

  const frontSplitter = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.08, 0.52), trimMat);
  frontSplitter.position.set(0, 0.22, 2.02);
  exteriorShell.add(frontSplitter);

  // Wide muscular rear haunches (signature Mk4 curves)
  const haunchGeo = new THREE.BoxGeometry(0.28, 0.46, 1.55);
  const haunchL = new THREE.Mesh(haunchGeo, paintMat);
  haunchL.position.set(0.84, 0.56, -1.25);
  const haunchR = haunchL.clone();
  haunchR.position.x = -0.84;
  exteriorShell.add(haunchL, haunchR);

  // Rounded front bumper nose & iconic gaping front intake w/ silver intercooler!
  const noseBumper = new THREE.Mesh(new THREE.CylinderGeometry(0.89, 0.91, 0.44, 18), paintMat);
  noseBumper.scale.set(1.0, 1.0, 0.45);
  noseBumper.position.set(0, 0.46, 2.05);
  exteriorShell.add(noseBumper);

  const intakeHole = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.24, 0.16), trimMat);
  intakeHole.position.set(0, 0.34, 2.34);
  exteriorShell.add(intakeHole);

  const intercooler = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.18, 0.06), intercoolerMat);
  intercooler.position.set(0, 0.34, 2.40);
  exteriorShell.add(intercooler);

  // Long sleek sloping Mk4 hood (visible in BOTH exterior and hood/cockpit cameras!)
  const hoodGeo = new THREE.BoxGeometry(1.66, 0.14, 1.65);
  const hood = new THREE.Mesh(hoodGeo, paintMat);
  hood.position.set(0, 0.72, 1.24);
  hood.rotation.x = 0.075;
  hoodOnlyMesh.add(hood);

  // Subtle hood power bulge
  const bulge = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.06, 1.22), paintMat);
  bulge.position.set(0, 0.78, 1.20);
  bulge.rotation.x = 0.075;
  hoodOnlyMesh.add(bulge);

  // Sleek front fender arches (also visible from cockpit)
  const fFenderL = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.22, 1.38), paintMat);
  fFenderL.position.set(0.82, 0.72, 1.22);
  fFenderL.rotation.x = 0.07;
  const fFenderR = fFenderL.clone();
  fFenderR.position.x = -0.82;
  hoodOnlyMesh.add(fFenderL, fFenderR);

  // Wrap-around dark-tinted fastback cabin & roofline
  const cabinShape = new THREE.Shape();
  cabinShape.moveTo(-1.82, 0.72); // rear tail edge
  cabinShape.quadraticCurveTo(-1.05, 1.18, -0.45, 1.22); // fastback rear glass
  cabinShape.lineTo(0.24, 1.22); // roof
  cabinShape.lineTo(0.95, 0.74); // steep front windshield
  cabinShape.lineTo(-1.82, 0.72);

  const cabinGeo = new THREE.ExtrudeGeometry(cabinShape, {
    depth: 1.46,
    bevelEnabled: true,
    bevelThickness: 0.06,
    bevelSize: 0.04,
    bevelSegments: 3,
  });
  // Rotate so shape X maps to car Z, extrusion depth maps to car X
  cabinGeo.rotateY(Math.PI / 2);
  cabinGeo.translate(-0.73, 0, 0);
  const cabin = new THREE.Mesh(cabinGeo, glassMat);
  cabin.castShadow = true;
  exteriorShell.add(cabin);

  // Glossy black roof cap sitting cleanly over the cabin
  const roofCap = new THREE.Mesh(new THREE.BoxGeometry(1.38, 0.07, 0.88), paintMat);
  roofCap.position.set(0, 1.25, -0.10);
  exteriorShell.add(roofCap);

  // Sculpted rear deck / trunk lid
  const rearDeck = new THREE.Mesh(new THREE.BoxGeometry(1.74, 0.22, 0.92), paintMat);
  rearDeck.position.set(0, 0.78, -1.78);
  exteriorShell.add(rearDeck);

  // ICONIC Mk4 Supra Curved Hoop Rear Wing!
  const wingGroup = new THREE.Group();
  const wingArch = new THREE.Mesh(
    new THREE.TorusGeometry(0.76, 0.065, 10, 24, Math.PI),
    paintMat
  );
  wingArch.scale.set(1.06, 0.56, 2.2);
  wingArch.position.set(0, 0.86, -1.96);
  wingGroup.add(wingArch);

  const wingBlade = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.055, 0.28), paintMat);
  wingBlade.position.set(0, 1.28, -1.96);
  wingBlade.rotation.x = -0.10;
  wingGroup.add(wingBlade);
  exteriorShell.add(wingGroup);

  // Aerodynamic side mirrors
  const mirrorL = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.11, 0.16), paintMat);
  mirrorL.position.set(0.95, 0.86, 0.52);
  const mirrorR = mirrorL.clone();
  mirrorR.position.x = -0.95;
  exteriorShell.add(mirrorL, mirrorR);

  // Rear diffuser & dual big-bore chrome exhausts (2JZ cannon!)
  const diffuser = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.20, 0.22), trimMat);
  diffuser.position.set(0, 0.28, -2.14);
  exteriorShell.add(diffuser);

  const exhaustGeo = new THREE.CylinderGeometry(0.065, 0.072, 0.26, 12);
  exhaustGeo.rotateX(Math.PI / 2);
  const exL = new THREE.Mesh(exhaustGeo, chromeMat);
  exL.position.set(0.52, 0.26, -2.24);
  const exR = exL.clone();
  exR.position.x = -0.52;
  exteriorShell.add(exL, exR);

  // Turbo anti-lag / shift backfire flame!
  const flameMat = new THREE.MeshBasicMaterial({
    color: 0xff8c24,
    transparent: true,
    opacity: 0.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const flameGeo = new THREE.ConeGeometry(0.11, 0.58, 8);
  flameGeo.rotateX(-Math.PI / 2);
  const flameMesh = new THREE.Mesh(flameGeo, flameMat);
  flameMesh.position.set(0.52, 0.26, -2.55);
  exteriorShell.add(flameMesh);

  // Rear license plate ("HP 58 · SUPRA")
  const pCanvas = document.createElement('canvas');
  pCanvas.width = 256;
  pCanvas.height = 64;
  const pctx = pCanvas.getContext('2d')!;
  pctx.fillStyle = '#f2f2f2';
  pctx.fillRect(0, 0, 256, 64);
  pctx.strokeStyle = '#141414';
  pctx.lineWidth = 6;
  pctx.strokeRect(4, 4, 248, 56);
  pctx.fillStyle = '#111111';
  pctx.font = '800 32px "JetBrains Mono", monospace';
  pctx.textAlign = 'center';
  pctx.textBaseline = 'middle';
  pctx.fillText('HP58·2JZ', 128, 34);
  const plateTex = new THREE.CanvasTexture(pCanvas);
  plateTex.colorSpace = THREE.SRGBColorSpace;
  const plateMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(0.56, 0.14),
    new THREE.MeshBasicMaterial({ map: plateTex })
  );
  plateMesh.rotation.y = Math.PI;
  plateMesh.position.set(0, 0.46, -2.20);
  exteriorShell.add(plateMesh);

  // --- Signature Mk4 Supra Quad-Circle Taillights ---
  const brakeLightMat = new THREE.MeshStandardMaterial({
    color: 0xcc1818,
    emissive: 0xff1616,
    emissiveIntensity: 0.9,
    roughness: 0.2,
  });
  const tailHousingMat = new THREE.MeshStandardMaterial({ color: 0x160a0a, roughness: 0.25 });
  const tailPodGeo = new THREE.CylinderGeometry(0.068, 0.068, 0.05, 14);
  tailPodGeo.rotateX(Math.PI / 2);
  for (const side of [-1, 1]) {
    const housing = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.18, 0.06), tailHousingMat);
    housing.position.set(side * 0.56, 0.62, -2.18);
    exteriorShell.add(housing);
    for (let j = 0; j < 4; j++) {
      const pod = new THREE.Mesh(tailPodGeo, brakeLightMat);
      pod.position.set(side * (0.36 + j * 0.125), 0.62, -2.21);
      exteriorShell.add(pod);
    }
  }

  // --- Xenon Headlights + Real Dual SpotLight Beams ---
  const hlMat = new THREE.MeshStandardMaterial({
    color: 0xf4f8ff,
    emissive: 0xdcf0ff,
    emissiveIntensity: 2.2,
    roughness: 0.1,
  });
  const hlHousingGeo = new THREE.BoxGeometry(0.36, 0.12, 0.12);
  const hlL = new THREE.Mesh(hlHousingGeo, hlMat);
  hlL.position.set(0.62, 0.58, 2.26);
  hlL.rotation.y = 0.22;
  const hlR = hlL.clone();
  hlR.position.x = -0.62;
  hlR.rotation.y = -0.22;
  exteriorShell.add(hlL, hlR);

  const makeSpot = (x: number) => {
    const spot = new THREE.SpotLight(0xeef6ff, 48, 95, Math.PI * 0.21, 0.55, 1.35);
    spot.position.set(x, 0.66, 2.2);
    spot.target.position.set(x * 0.6, 0.1, 24);
    bodyGroup.add(spot);
    bodyGroup.add(spot.target);
    return spot;
  };
  const headlightL = makeSpot(0.60);
  const headlightR = makeSpot(-0.60);

  // --- 4 Detailed Deep-Dish 5-Spoke Gunmetal/Bronze Wheels + Red Brake Calipers ---
  const tireGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.28, 20);
  tireGeo.rotateZ(Math.PI / 2);
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.85, metalness: 0.05 });

  const rimGeo = new THREE.CylinderGeometry(0.24, 0.24, 0.29, 16);
  rimGeo.rotateZ(Math.PI / 2);
  const rimMat = new THREE.MeshStandardMaterial({ color: 0x73634a, metalness: 0.88, roughness: 0.26 });

  const lipGeo = new THREE.TorusGeometry(0.24, 0.02, 8, 20);
  lipGeo.rotateY(Math.PI / 2);

  const caliperMat = new THREE.MeshStandardMaterial({ color: 0xd92626, metalness: 0.3, roughness: 0.4 });
  const caliperGeo = new THREE.BoxGeometry(0.08, 0.15, 0.11);

  const makeWheel = (x: number, z: number): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(x, 0.34, z);

    const spinGroup = new THREE.Group();
    spinGroup.name = 'spin';
    const tire = new THREE.Mesh(tireGeo, tireMat);
    const rim = new THREE.Mesh(rimGeo, rimMat);
    spinGroup.add(tire, rim);

    const lip = new THREE.Mesh(lipGeo, chromeMat);
    lip.position.x = x > 0 ? 0.135 : -0.135;
    spinGroup.add(lip);

    // 5 spokes so wheel spin reads clearly!
    const spokeGeo = new THREE.BoxGeometry(0.04, 0.44, 0.065);
    for (let s = 0; s < 5; s++) {
      const sp = new THREE.Mesh(spokeGeo, chromeMat);
      sp.position.x = x > 0 ? 0.13 : -0.13;
      sp.rotation.x = (s / 5) * Math.PI * 2;
      spinGroup.add(sp);
    }

    pivot.add(spinGroup);

    const caliper = new THREE.Mesh(caliperGeo, caliperMat);
    caliper.position.set(x > 0 ? 0.09 : -0.09, 0.05, -0.14);
    pivot.add(caliper);

    root.add(pivot);
    return pivot;
  };

  // Front wheels at +Z = +1.34, Rear wheels at -Z = -1.30
  const frontWheels = [makeWheel(0.84, 1.34), makeWheel(-0.84, 1.34)];
  const rearWheels = [makeWheel(0.86, -1.30), makeWheel(-0.86, -1.30)];

  // Grounded soft contact shadow under Supra chassis
  const shadowPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(2.6, 5.2),
    new THREE.MeshBasicMaterial({
      map: createContactShadowTexture(),
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    })
  );
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.position.y = 0.035;
  root.add(shadowPlane);

  const update = (telemetry: VehicleTelemetry, pos: THREE.Vector3, _time: number) => {
    root.position.copy(pos);
    root.rotation.set(0, telemetry.yaw, 0);

    // Apply suspension squat/dive, roll, heave
    bodyGroup.position.y = telemetry.heave;
    bodyGroup.rotation.set(telemetry.pitch, 0, telemetry.roll);

    // Spin & steer wheels cleanly using traveled arc length / wheel radius (0.34 m)
    const wheelAngle = telemetry.s / 0.34;
    for (const w of frontWheels) {
      w.rotation.y = telemetry.steerAngle;
      const sg = w.getObjectByName('spin');
      if (sg) sg.rotation.x = wheelAngle;
    }
    for (const w of rearWheels) {
      const sg = w.getObjectByName('spin');
      if (sg) sg.rotation.x = wheelAngle;
    }

    // Brake lights flare brilliantly under braking
    brakeLightMat.emissiveIntensity = telemetry.braking ? 3.8 : telemetry.headlightsOn ? 1.1 : 0.35;

    // Headlights
    hlMat.emissiveIntensity = telemetry.headlightsOn ? 2.8 : 0.15;
    headlightL.visible = telemetry.headlightsOn;
    headlightR.visible = telemetry.headlightsOn;

    // Exhaust backfire pop
    if (telemetry.backfireIntensity > 0.05) {
      flameMat.opacity = telemetry.backfireIntensity * 0.92;
      const s = 0.65 + telemetry.backfireIntensity * 0.9;
      flameMesh.scale.set(s, s, s * (1 + Math.random() * 0.4));
    } else {
      flameMat.opacity = 0;
    }
  };

  const setCockpitVisibility = (inCockpit: boolean) => {
    exteriorShell.visible = !inCockpit;
    hoodOnlyMesh.visible = true;
    for (const w of frontWheels) w.visible = !inCockpit;
    for (const w of rearWheels) w.visible = !inCockpit;
  };

  return {
    root,
    bodyGroup,
    exteriorShell,
    hoodOnlyMesh,
    frontWheels,
    rearWheels,
    brakeLightMat,
    headlightL,
    headlightR,
    flameMesh,
    update,
    setCockpitVisibility,
  };
}
