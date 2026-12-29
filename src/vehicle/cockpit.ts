import * as THREE from 'three';
import type { VehicleTelemetry, WeatherPreset } from '../types';

export interface CockpitView {
  group: THREE.Group;
  update(telemetry: VehicleTelemetry, dt: number, weather: WeatherPreset, active: boolean): void;
  resize(w: number, h: number): void;
}

interface RainDrop {
  x: number;
  y: number;
  len: number;
  speed: number;
  size: number;
}

/**
 * Right-Hand-Drive Mk4 Supra driver-oriented wrap-around cockpit +
 * animated windshield rain/snow streaks overlay canvas!
 */
export function buildCockpit(windshieldCanvas: HTMLCanvasElement): CockpitView {
  const group = new THREE.Group();
  group.visible = false;

  const dashMat = new THREE.MeshStandardMaterial({
    color: 0x13161b,
    roughness: 0.85,
    metalness: 0.08,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: 0x22262e,
    roughness: 0.5,
    metalness: 0.4,
  });

  // Main upper dash shelf wrapping forward around driver
  const dashBase = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.34, 0.48), dashMat);
  dashBase.position.set(0, 0.84, 0.46);
  group.add(dashBase);

  // Driver binnacle hood (RHD: driver on right side, x = -0.34 in our +Z forward / -X right convention)
  const binnacle = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.20, 0.28), dashMat);
  binnacle.position.set(-0.34, 0.99, 0.38);
  group.add(binnacle);

  // Angled iconic Mk4 Supra center console wrap facing the driver
  const centerConsole = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.38, 0.38), dashMat);
  centerConsole.position.set(0.02, 0.80, 0.34);
  centerConsole.rotation.y = -0.28;
  group.add(centerConsole);

  // Crisp glowing gauge canvas (Tachometer, Speedometer, Turbo Boost PSI)
  const gCanvas = document.createElement('canvas');
  gCanvas.width = 512;
  gCanvas.height = 192;
  const gctx = gCanvas.getContext('2d')!;
  const gaugeTex = new THREE.CanvasTexture(gCanvas);
  gaugeTex.colorSpace = THREE.SRGBColorSpace;
  const gaugePlane = new THREE.Mesh(
    new THREE.PlaneGeometry(0.42, 0.145),
    new THREE.MeshBasicMaterial({ map: gaugeTex })
  );
  gaugePlane.rotation.y = Math.PI; // face backward toward driver at -Z
  gaugePlane.position.set(-0.34, 0.99, 0.235);
  group.add(gaugePlane);

  // A-pillars & upper windshield header framing the Manali mountains!
  const pillarGeo = new THREE.BoxGeometry(0.08, 0.64, 0.08);
  const pLeft = new THREE.Mesh(pillarGeo, dashMat);
  pLeft.position.set(0.70, 1.15, 0.42);
  pLeft.rotation.x = 0.56;
  pLeft.rotation.z = -0.14;
  const pRight = new THREE.Mesh(pillarGeo, dashMat);
  pRight.position.set(-0.70, 1.15, 0.42);
  pRight.rotation.x = 0.56;
  pRight.rotation.z = 0.14;
  group.add(pLeft, pRight);

  const roofHeader = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.08, 0.22), dashMat);
  roofHeader.position.set(0, 1.38, 0.22);
  group.add(roofHeader);

  // Rear-view mirror
  const mirror = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.06, 0.04), trimMat);
  mirror.position.set(0, 1.28, 0.24);
  group.add(mirror);

  // 3-spoke sport steering wheel turning with steerAngle
  const wheelPivot = new THREE.Group();
  wheelPivot.position.set(-0.34, 0.89, 0.12);
  wheelPivot.rotation.x = -0.28;
  group.add(wheelPivot);

  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.165, 0.019, 10, 28), dashMat);
  wheelPivot.add(rim);

  // Yellow top-center rally stripe on wheel!
  const topMark = new THREE.Mesh(
    new THREE.TorusGeometry(0.165, 0.022, 8, 8, 0.18),
    new THREE.MeshBasicMaterial({ color: 0xf2b705 })
  );
  topMark.rotation.z = Math.PI * 0.5 - 0.09;
  wheelPivot.add(topMark);

  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.04, 14), trimMat);
  hub.rotation.x = Math.PI / 2;
  wheelPivot.add(hub);

  const spokeGeo = new THREE.BoxGeometry(0.032, 0.15, 0.02);
  const spL = new THREE.Mesh(spokeGeo, trimMat);
  spL.position.set(0.085, 0, 0);
  spL.rotation.z = Math.PI / 2;
  const spR = spL.clone();
  spR.position.x = -0.085;
  const spB = new THREE.Mesh(spokeGeo, trimMat);
  spB.position.set(0, -0.085, 0);
  wheelPivot.add(spL, spR, spB);

  // Windshield 2D rain/snow overlay canvas
  const wctx = windshieldCanvas.getContext('2d')!;
  let cw = window.innerWidth;
  let ch = window.innerHeight;
  const drops: RainDrop[] = [];
  for (let i = 0; i < 85; i++) {
    drops.push({
      x: Math.random() * cw,
      y: Math.random() * ch,
      len: 14 + Math.random() * 28,
      speed: 220 + Math.random() * 340,
      size: 1.5 + Math.random() * 2.5,
    });
  }
  let wiperPhase = 0;

  const resize = (w: number, h: number) => {
    cw = w;
    ch = h;
    windshieldCanvas.width = w;
    windshieldCanvas.height = h;
  };
  resize(window.innerWidth, window.innerHeight);

  const drawGauges = (tel: VehicleTelemetry) => {
    gctx.fillStyle = '#07090d';
    gctx.fillRect(0, 0, 512, 192);

    const drawDial = (
      cx: number,
      cy: number,
      r: number,
      frac: number,
      color: string,
      label: string,
      valueText: string
    ) => {
      gctx.beginPath();
      gctx.arc(cx, cy, r, Math.PI * 0.75, Math.PI * 2.25);
      gctx.strokeStyle = '#242b35';
      gctx.lineWidth = 10;
      gctx.stroke();

      gctx.beginPath();
      gctx.arc(cx, cy, r, Math.PI * 0.75, Math.PI * 0.75 + Math.PI * 1.5 * Math.max(0, Math.min(1, frac)));
      gctx.strokeStyle = color;
      gctx.lineWidth = 10;
      gctx.stroke();

      // Needle
      const ang = Math.PI * 0.75 + Math.PI * 1.5 * Math.max(0, Math.min(1, frac));
      gctx.beginPath();
      gctx.moveTo(cx, cy);
      gctx.lineTo(cx + Math.cos(ang) * (r - 12), cy + Math.sin(ang) * (r - 12));
      gctx.strokeStyle = '#ff6b2b';
      gctx.lineWidth = 4;
      gctx.stroke();

      gctx.fillStyle = '#f2f5f8';
      gctx.font = '700 28px "JetBrains Mono", monospace';
      gctx.textAlign = 'center';
      gctx.fillText(valueText, cx, cy + 36);
      gctx.fillStyle = '#8b97a8';
      gctx.font = '700 15px "Barlow Condensed", sans-serif';
      gctx.fillText(label, cx, cy + 56);
    };

    const rpmFrac = tel.rpm / tel.redlineRpm;
    drawDial(105, 102, 68, rpmFrac, rpmFrac > 0.85 ? '#ff2a2a' : '#ff9922', 'RPM', tel.gear === -1 ? 'R' : `${tel.gear}`);
    drawDial(256, 98, 76, tel.speedKmh / 240, '#ffd46b', 'KM/H', `${Math.round(tel.speedKmh)}`);
    drawDial(407, 102, 62, tel.boostPsi / tel.maxBoostPsi, '#38c7ff', 'BOOST', `${Math.round(tel.boostPsi)}`);
    gaugeTex.needsUpdate = true;
  };

  const update = (tel: VehicleTelemetry, dt: number, weather: WeatherPreset, active: boolean) => {
    group.visible = active;
    if (!active) {
      wctx.clearRect(0, 0, cw, ch);
      return;
    }

    // Rotate steering wheel (+steerAngle = left = counter-clockwise from driver)
    wheelPivot.rotation.z = -tel.steerAngle * 3.1;
    drawGauges(tel);

    // Windshield rain / snow streak overlay
    wctx.clearRect(0, 0, cw, ch);
    if (weather === 'monsoon' || weather === 'snow') {
      const speedPush = Math.min(1.6, tel.speedMs * 0.04);
      const isSnow = weather === 'snow';
      wctx.strokeStyle = isSnow ? 'rgba(240, 248, 255, 0.55)' : 'rgba(205, 228, 255, 0.34)';
      wctx.fillStyle = 'rgba(240, 248, 255, 0.55)';
      wctx.lineCap = 'round';

      const cx = cw * 0.5;
      const cy = ch * 0.72;
      for (let i = 0; i < drops.length; i++) {
        const d = drops[i];
        const dx = d.x - cx;
        const dy = d.y - cy;
        const dist = Math.hypot(dx, dy) + 1;

        if (speedPush > 0.25) {
          // Radial slipstream streaks sweeping outward along glass with speed!
          d.x += (dx / dist) * d.speed * speedPush * dt * 1.1;
          d.y += (dy / dist) * d.speed * speedPush * dt * 0.85 - dt * 120;
        } else {
          d.y += d.speed * (isSnow ? 0.22 : 0.45) * dt;
        }

        if (d.x < -20 || d.x > cw + 20 || d.y < -20 || d.y > ch + 20) {
          d.x = Math.random() * cw;
          d.y = Math.random() * ch * 0.85;
        }

        if (isSnow) {
          wctx.beginPath();
          wctx.arc(d.x, d.y, d.size * 1.3, 0, Math.PI * 2);
          wctx.fill();
        } else {
          wctx.lineWidth = d.size * 0.7;
          wctx.beginPath();
          wctx.moveTo(d.x, d.y);
          const lx = speedPush > 0.25 ? (dx / dist) * d.len * (0.4 + speedPush) : 0;
          const ly = speedPush > 0.25 ? (dy / dist) * d.len * (0.4 + speedPush) : d.len * 0.65;
          wctx.lineTo(d.x - lx, d.y - ly);
          wctx.stroke();
        }
      }

      // Subtle sweeping windshield wiper blade in Monsoon mode
      if (!isSnow) {
        wiperPhase += dt * (2.4 + speedPush * 1.2);
        const sweep = Math.sin(wiperPhase) * 0.92;
        const baseX = cw * 0.36;
        const baseY = ch * 0.98;
        const bladeLen = ch * 0.56;
        const ang = -Math.PI * 0.5 + sweep * 0.85;
        wctx.strokeStyle = 'rgba(18, 22, 26, 0.42)';
        wctx.lineWidth = 6;
        wctx.beginPath();
        wctx.moveTo(baseX, baseY);
        wctx.lineTo(baseX + Math.cos(ang) * bladeLen, baseY + Math.sin(ang) * bladeLen);
        wctx.stroke();
      }
    }
  };

  return { group, update, resize };
}
