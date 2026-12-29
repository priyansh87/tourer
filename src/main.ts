import * as THREE from 'three';
import './ui/styles.css';
import { TrackSpline } from './track/spline';
import { generatePaceNotes, getActivePaceNote } from './track/paceNotes';
import { buildRoadMesh } from './track/roadMesh';
import { buildTerrain } from './track/terrain';
import { createAtmosphere } from './world/atmosphere';
import { createPostProcessing } from './post/postProcessing';
import { buildVegetation } from './world/vegetation';
import { buildWorldProps } from './world/props';
import { VehiclePhysics } from './vehicle/physics';
import { loadCarModel, type CarModel } from './vehicle/carModel';
import { buildCockpit } from './vehicle/cockpit';
import { buildVehicleEffects } from './vehicle/effects';
import { CameraRig, type OrbitView } from './camera/cameraRig';
import { EngineAudio } from './audio/engineAudio';
import { InputManager } from './input/inputManager';
import { GameHud } from './ui/hud';
import type { GameMode, GameState, QualityPreset, StageRecord, WeatherPreset } from './types';

const PB_KEY = 'manali_tourer_pb_v1';

function loadPb(): StageRecord | null {
  try {
    const raw = localStorage.getItem(PB_KEY);
    return raw ? (JSON.parse(raw) as StageRecord) : null;
  } catch {
    return null;
  }
}

function savePb(record: StageRecord): void {
  try {
    localStorage.setItem(PB_KEY, JSON.stringify(record));
  } catch {
    // Ignore storage errors
  }
}

function main(): void {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  const windshieldCanvas = document.getElementById('windshield-canvas') as HTMLCanvasElement;
  const hudRoot = document.getElementById('hud-root') as HTMLElement;

  const getCappedPixelRatio = (q: QualityPreset) =>
    Math.min(window.devicePixelRatio, q === 'low' ? 1.0 : q === 'medium' ? 1.25 : 1.5);

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(getCappedPixelRatio('high'));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.96;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.2, 4200);
  const post = createPostProcessing(renderer, scene, camera);
  post.setSize(window.innerWidth, window.innerHeight, getCappedPixelRatio('high'));

  // Build Manali world
  const track = new TrackSpline();
  const paceNotes = generatePaceNotes(track);
  const atmosphere = createAtmosphere(scene, renderer);
  scene.add(atmosphere.group);

  const maxAnisotropy = renderer.capabilities.getMaxAnisotropy();
  const road = buildRoadMesh(track, maxAnisotropy);
  scene.add(road.group);

  const terrain = buildTerrain(track);
  scene.add(terrain.group);

  const vegetation = buildVegetation(track, terrain);
  scene.add(vegetation.group);

  const props = buildWorldProps(track);
  scene.add(props.group);

  // Vehicle physics, cockpit & tyre effects (GLB car loads asynchronously below)
  const physics = new VehiclePhysics(track);
  let car: CarModel | null = null;
  const cockpit = buildCockpit(windshieldCanvas);

  const effects = buildVehicleEffects();
  scene.add(effects.group);

  const cameraRig = new CameraRig(camera);
  const audio = new EngineAudio();
  const inputMgr = new InputManager();

  // State machine
  let gameState: GameState = 'title';
  let gameMode: GameMode = 'stage';
  let weather: WeatherPreset = 'monsoon';
  let quality: QualityPreset = 'high';
  let personalBest = loadPb();
  let wireframeOn = false;

  let countdownTimer = 0;
  let lastBeepStep = 4;
  let stageTime = 0;
  let sectorTimes: [number, number, number] = [0, 0, 0];
  let sectorPassed = [false, false];

  const applyQuality = (q: QualityPreset) => {
    quality = q;
    vegetation.setQuality(q);
    const pr = getCappedPixelRatio(q);
    renderer.setPixelRatio(pr);
    renderer.shadowMap.enabled = q !== 'low';
    post.setSize(window.innerWidth, window.innerHeight, pr);
  };

  const applyWeather = (w: WeatherPreset) => {
    weather = w;
    atmosphere.setWeather(w);
    road.setWeather(w);
    physics.setWeather(w);
    post.setWeather(w);
  };

  const startRun = (mode: GameMode, w: WeatherPreset, q: QualityPreset) => {
    if (!car) return; // Do not start countdown until car model is ready
    audio.unlock();
    gameMode = mode;
    applyWeather(w);
    applyQuality(q);
    physics.resetToStart();
    effects.clear();
    stageTime = 0;
    sectorTimes = [0, 0, 0];
    sectorPassed = [false, false];

    cameraRig.setMode('chase');
    car.setCockpitVisibility(false);
    hud.setCameraLabel('chase');

    if (mode === 'stage') {
      gameState = 'countdown';
      countdownTimer = 3.2;
      lastBeepStep = 4;
      props.setStartLight('red');
      hud.setCountdownText('3', false);
    } else {
      gameState = 'driving';
      props.setStartLight('green');
      hud.showSplitToast('SCENIC TOURER — ENJOY MANALI', 'info');
    }
    hud.setState(gameState, gameMode);
  };

  const toggleWireframe = () => {
    if (!car) return;
    wireframeOn = !wireframeOn;
    car.setWireframe(wireframeOn);
    hud.setWireframeActive(wireframeOn);
  };

  const hud = new GameHud(hudRoot, {
    onStart: startRun,
    onWeatherChange: (w) => {
      applyWeather(w);
    },
    onQualityChange: (q) => {
      applyQuality(q);
    },
    onOrbitViewChange: (view) => {
      cameraRig.setOrbitView(view);
    },
    onToggleWireframe: toggleWireframe,
    onCycleCamera: () => {
      if (gameState === 'title' || !car) return;
      const mode = cameraRig.cycleDrivingMode();
      car.setCockpitVisibility(mode === 'cockpit');
      hud.setCameraLabel(mode);
    },
    onToggleMute: () => {
      audio.unlock();
      hud.setMuted(audio.toggleMute());
    },
    onResume: () => {
      if (gameState === 'paused') {
        gameState = 'driving';
        hud.setState(gameState, gameMode);
      }
    },
    onRestart: () => {
      startRun(gameMode, weather, quality);
    },
    onSwitchMode: () => {
      const next: GameMode = gameMode === 'stage' ? 'tourer' : 'stage';
      startRun(next, weather, quality);
    },
    onMainMenu: () => {
      gameState = 'title';
      physics.resetToStart();
      effects.clear();
      cameraRig.setMode('orbit');
      if (car) car.setCockpitVisibility(false);
      props.setStartLight('off');
      hud.setPersonalBest(personalBest);
      hud.setState('title', gameMode);
    },
  });

  hud.setPersonalBest(personalBest);
  hud.setState('title', gameMode);

  // Load optimized GLB car model once with progress bar & error handling
  loadCarModel((pct) => {
    hud.setLoadingProgress(pct);
  })
    .then((loadedCar) => {
      car = loadedCar;
      scene.add(car.root);
      car.bodyGroup.add(cockpit.group);
      car.setWireframe(wireframeOn);
      car.update(physics.getTelemetry(), physics.position, 0);
      hud.setModelReady();
    })
    .catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : 'Unable to load car.glb';
      hud.setLoadingError(msg);
      console.error('Car model load error:', err);
    });

  // Clean resource disposal on unload
  window.addEventListener('beforeunload', () => {
    if (car) car.dispose();
    post.dispose();
    atmosphere.dispose();
    road.dispose();
    terrain.dispose();
    vegetation.dispose();
    props.dispose();
    renderer.dispose();
  });

  // Number keys 1–6 switch acceptance orbit views; V toggles wireframe
  const orbitKeyMap: Record<string, OrbitView> = {
    Digit1: 'auto',
    Digit2: 'side',
    Digit3: 'rear',
    Digit4: 'rear34',
    Digit5: 'front',
    Digit6: 'top',
  };
  window.addEventListener('keydown', (e) => {
    if (e.code === 'KeyV') {
      toggleWireframe();
      return;
    }
    if (gameState !== 'title') return;
    const view = orbitKeyMap[e.code];
    if (view) {
      cameraRig.setOrbitView(view);
      hud.setOrbitViewActive(view);
    }
  });

  // Resize handler
  window.addEventListener('resize', () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
    post.setSize(w, h, getCappedPixelRatio(quality));
    cockpit.resize(w, h);
  });

  // Fixed-timestep simulation loop (120 Hz physics)
  const FIXED_DT = 1 / 120;
  let accumulator = 0;
  let lastTs = performance.now();
  let elapsedClock = 0;

  const loop = (now: number) => {
    requestAnimationFrame(loop);
    const frameDt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
    lastTs = now;
    elapsedClock += frameDt;

    const input = inputMgr.sample(frameDt);

    if (input.mutePressed) {
      audio.unlock();
      hud.setMuted(audio.toggleMute());
    }

    if (gameState === 'driving' || gameState === 'countdown') {
      if (input.pausePressed) {
        gameState = 'paused';
        hud.setState('paused', gameMode);
      }
      if (input.cameraPressed && car) {
        const mode = cameraRig.cycleDrivingMode();
        car.setCockpitVisibility(mode === 'cockpit');
        hud.setCameraLabel(mode);
      }
      if (input.headlightsPressed) {
        physics.headlightsOn = !physics.headlightsOn;
      }
      if (input.resetPressed && gameState === 'driving') {
        physics.resetToRoad();
        hud.showSplitToast('RESET TO ROAD', 'info');
      }
    } else if (gameState === 'paused' && input.pausePressed) {
      gameState = 'driving';
      hud.setState('driving', gameMode);
    }

    // Countdown sequence (only runs after car model is ready)
    if (gameState === 'countdown' && car) {
      countdownTimer -= frameDt;
      const step = Math.ceil(countdownTimer);
      if (step !== lastBeepStep && step >= 1 && step <= 3) {
        lastBeepStep = step;
        hud.setCountdownText(`${step}`, false);
        props.setStartLight(step === 1 ? 'amber' : 'red');
        audio.playBeep(440, 0.14);
      }
      if (countdownTimer <= 0) {
        gameState = 'driving';
        props.setStartLight('green');
        audio.playBeep(880, 0.28);
        hud.setCountdownText('GO!', true);
        hud.setState('driving', gameMode);
      }
    }

    // Physics stepping
    if (car && (gameState === 'driving' || gameState === 'countdown')) {
      accumulator += frameDt;
      while (accumulator >= FIXED_DT) {
        physics.step(FIXED_DT, input, gameState === 'driving');
        if (physics.events.blowOff > 0.1) {
          audio.triggerBlowOff(physics.events.blowOff);
        }
        if (physics.events.wallHit > 0.08) {
          audio.triggerWallHit(physics.events.wallHit);
          cameraRig.addShake(physics.events.wallHit * 0.65);
        }
        accumulator -= FIXED_DT;
      }

      if (gameState === 'driving') {
        stageTime += frameDt;

        // Sector checkpoints (S1, S2)
        if (!sectorPassed[0] && physics.s >= track.sectorLengths[0]) {
          sectorPassed[0] = true;
          sectorTimes[0] = stageTime;
          if (personalBest) {
            const diff = stageTime - personalBest.sectors[0];
            const sign = diff <= 0 ? '' : '+';
            hud.showSplitToast(`S1  ${sign}${diff.toFixed(2)}s`, diff <= 0 ? 'fast' : 'slow');
          } else {
            hud.showSplitToast(`S1  ${stageTime.toFixed(2)}s`, 'info');
          }
        }
        if (!sectorPassed[1] && physics.s >= track.sectorLengths[1]) {
          sectorPassed[1] = true;
          sectorTimes[1] = stageTime;
          if (personalBest) {
            const diff = stageTime - personalBest.sectors[1];
            const sign = diff <= 0 ? '' : '+';
            hud.showSplitToast(`S2  ${sign}${diff.toFixed(2)}s`, diff <= 0 ? 'fast' : 'slow');
          } else {
            hud.showSplitToast(`S2  ${stageTime.toFixed(2)}s`, 'info');
          }
        }

        // Finish line
        if (physics.s >= track.totalLength) {
          if (gameMode === 'stage') {
            sectorTimes[2] = stageTime;
            const record: StageRecord = {
              totalTime: stageTime,
              sectors: [sectorTimes[0], sectorTimes[1], sectorTimes[2]],
              topSpeedKmh: physics.topSpeedKmh,
              longestDriftM: physics.longestDriftM,
              weather,
            };
            const isNewPb = !personalBest || record.totalTime < personalBest.totalTime;
            if (isNewPb) {
              personalBest = record;
              savePb(record);
            }
            gameState = 'finished';
            audio.playBeep(987, 0.35);
            hud.setState('finished', gameMode);
            hud.showFinishCard(record, isNewPb, personalBest);
          } else {
            hud.showSplitToast('SUMMIT REACHED! PRESS R OR ESC', 'fast');
            physics.resetToStart();
          }
        }
      }
    }

    const tel = physics.getTelemetry();

    // Update 3D car, cockpit, particles, camera, atmosphere, props, river
    if (car) {
      car.update(tel, physics.position, elapsedClock);
    }
    cockpit.update(tel, frameDt, weather, cameraRig.mode === 'cockpit' && gameState !== 'title');
    effects.update(frameDt, physics.position, tel, weather);
    cameraRig.update(frameDt, physics.position, tel, elapsedClock);
    atmosphere.update(frameDt, camera.position, physics.position, elapsedClock);
    props.update(elapsedClock);
    terrain.update(elapsedClock);

    // Update procedural audio
    audio.update(tel, gameState === 'driving' || gameState === 'countdown', input.horn);

    // Update DOM HUD
    if (gameState === 'driving' || gameState === 'countdown') {
      const active = getActivePaceNote(paceNotes, tel.s, tel.speedMs);
      hud.update(frameDt, tel, stageTime, active.note, active.distanceM);
    }

    post.render();
  };

  requestAnimationFrame(loop);
}

main();
