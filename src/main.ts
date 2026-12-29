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
import { createInterpolatedPose, initRapier, VehiclePhysics } from './vehicle/physics';
import { loadCarModel, type CarModel } from './vehicle/carModel';
import { loadGasStation, type GasStationAssets } from './world/gasStation';
import { GAS_STATION_UNLOAD_S, STAGE_START_LINE_S } from './world/gasStationConfig';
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
  const hudRoot = document.getElementById('hud-root') as HTMLElement;

  const getPixelRatio = () => Math.min(window.devicePixelRatio || 1, 2);
  const initialPr = getPixelRatio();

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(initialPr);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.96;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.05, 4200);
  const post = createPostProcessing(renderer, scene, camera);
  post.setSize(window.innerWidth, window.innerHeight, initialPr);

  // Build Manali world
  const track = new TrackSpline();
  const paceNotes = generatePaceNotes(track);
  const atmosphere = createAtmosphere(scene, renderer);
  scene.add(atmosphere.group);

  const maxAnisotropy = renderer.capabilities.getMaxAnisotropy();
  const road = buildRoadMesh(track, maxAnisotropy);
  scene.add(road.group);

  const terrain = buildTerrain(track, maxAnisotropy);
  scene.add(terrain.group);

  const vegetation = buildVegetation(track, terrain);
  scene.add(vegetation.group);

  const props = buildWorldProps(track);
  scene.add(props.group);

  // Vehicle physics (initialized after Rapier WASM loads) & tyre effects
  let physics: VehiclePhysics | null = null;
  const renderPose = createInterpolatedPose();
  let car: CarModel | null = null;
  let gasStation: GasStationAssets | null = null;
  let stationReloading = false;

  const effects = buildVehicleEffects(track);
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

  const INTRO_DURATION = 4.0;
  let introTimer = 0;
  let stageTimerRunning = false;
  let countdownTimer = 0;
  let lastBeepStep = 4;
  let stageTime = 0;
  let sectorTimes: [number, number, number] = [0, 0, 0];
  let sectorPassed = [false, false];

  const applyQuality = (q: QualityPreset) => {
    quality = q;
    vegetation.setQuality(q);
    const pr = getPixelRatio();
    renderer.setPixelRatio(pr);
    renderer.shadowMap.enabled = q !== 'low';
    post.setSize(window.innerWidth, window.innerHeight, pr);
  };

  const applyWeather = (w: WeatherPreset) => {
    weather = w;
    atmosphere.setWeather(w);
    road.setWeather(w);
    if (physics) physics.setWeather(w);
    effects.setWeather(w);
    if (gasStation) gasStation.setWeather(w);
    post.setWeather(w);
  };

  const ensureGasStationLoaded = () => {
    if (gasStation?.isLoaded() || stationReloading) return;
    stationReloading = true;
    loadGasStation(maxAnisotropy)
      .then((station) => {
        stationReloading = false;
        if (physics && physics.s > GAS_STATION_UNLOAD_S && gameState === 'driving' && stageTimerRunning) {
          station.dispose();
          return;
        }
        gasStation = station;
        gasStation.setWeather(weather);
        scene.add(gasStation.group);
      })
      .catch((err: unknown) => {
        stationReloading = false;
        console.error('Gas station reload error:', err);
      });
  };

  const FIXED_DT = 1 / 120;
  let accumulator = 0;
  let lastTs = performance.now();
  let elapsedClock = 0;

  const resetFrameClock = () => {
    lastTs = performance.now();
    accumulator = 0;
  };

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) resetFrameClock();
  });
  window.addEventListener('focus', resetFrameClock);

  const finishIntro = (skipped: boolean) => {
    if (gameState !== 'intro') return;
    gameState = 'driving';
    if (skipped) {
      cameraRig.setMode('chase');
      cameraRig.snap();
    } else {
      cameraRig.mode = 'chase';
    }
    hud.setCameraLabel('chase');
    hud.setState('driving', gameMode);
    hud.setTimerPrompt(true, gameMode);
    hud.showSplitToast(
      gameMode === 'stage' ? 'DRIVE OUT TO START LINE' : 'SCENIC TOURER — ENJOY MANALI',
      'info'
    );
  };

  const startRun = (mode: GameMode, w: WeatherPreset, q: QualityPreset) => {
    if (!car || !physics) return;
    audio.unlock();
    ensureGasStationLoaded();
    gameMode = mode;
    applyWeather(w);
    applyQuality(q);
    physics.resetToStart();
    effects.clear();
    stageTime = 0;
    stageTimerRunning = false;
    sectorTimes = [0, 0, 0];
    sectorPassed = [false, false];
    introTimer = 0;
    resetFrameClock();

    hud.setCameraLabel('chase');
    props.setStartLight('amber');

    gameState = 'intro';
    audio.playEngineStart();
    hud.setState('intro', gameMode);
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
      hud.setCameraLabel(mode);
    },
    onToggleMute: () => {
      audio.unlock();
      hud.setMuted(audio.toggleMute());
    },
    onResume: () => {
      if (gameState === 'paused') {
        gameState = 'driving';
        resetFrameClock();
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
      ensureGasStationLoaded();
      if (physics) physics.resetToStart();
      effects.clear();
      stageTimerRunning = false;
      resetFrameClock();
      cameraRig.setMode('orbit');
      cameraRig.snap();
      props.setStartLight('off');
      hud.setPersonalBest(personalBest);
      hud.setState('title', gameMode);
    },
    onSkipIntro: () => {
      finishIntro(true);
    },
  });

  hud.setPersonalBest(personalBest);
  hud.setState('title', gameMode);

  // Load optimized car + gas station GLB models in parallel with live full-screen loading screen
  let carPct = 0;
  let stationPct = 0;
  const updateCombinedProgress = () => {
    hud.setLoadingStatus(carPct * 0.45 + stationPct * 0.55, carPct, stationPct);
  };

  Promise.all([
    initRapier(),
    loadCarModel(maxAnisotropy, (pct) => {
      carPct = pct;
      updateCombinedProgress();
    }),
    loadGasStation(maxAnisotropy, (pct) => {
      stationPct = pct;
      updateCombinedProgress();
    }),
  ])
    .then(([, loadedCar, loadedStation]) => {
      physics = new VehiclePhysics(track);
      physics.setWeather(weather);
      car = loadedCar;
      gasStation = loadedStation;
      gasStation.setWeather(weather);
      scene.add(gasStation.group);
      scene.add(car.root);
      car.setWireframe(wireframeOn);

      // Sync first frame before fading out loading screen so car + station appear instantly
      physics.getInterpolatedPose(1, renderPose);
      const tel = physics.getTelemetry();
      car.update(tel, renderPose, 0);
      car.root.updateMatrixWorld(true);
      cameraRig.update(
        0.016,
        renderPose.position,
        renderPose.quaternion,
        renderPose.heave,
        tel,
        0,
        car.bodyGroup
      );
      gasStation.update(0.016, 0);
      atmosphere.update(0.016, camera.position, renderPose.position, 0);
      post.render();

      hud.setModelReady();
    })
    .catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : 'Unable to load models';
      hud.setLoadingError(msg);
      console.error('Model load error:', err);
    });

  // Clean resource disposal on unload
  window.addEventListener('beforeunload', () => {
    if (physics) physics.dispose();
    if (car) car.dispose();
    if (gasStation) gasStation.dispose();
    effects.dispose();
    post.dispose();
    atmosphere.dispose();
    road.dispose();
    terrain.dispose();
    vegetation.dispose();
    props.dispose();
    renderer.dispose();
  });

  // Number keys 1–6 switch acceptance orbit views; V toggles wireframe; Space/Enter/Esc skips intro
  const orbitKeyMap: Record<string, OrbitView> = {
    Digit1: 'auto',
    Digit2: 'side',
    Digit3: 'rear',
    Digit4: 'rear34',
    Digit5: 'front',
    Digit6: 'top',
  };
  window.addEventListener('keydown', (e) => {
    if (gameState === 'intro') {
      if (e.code === 'Space' || e.code === 'Enter' || e.code === 'Escape') {
        e.preventDefault();
        finishIntro(true);
      }
      return;
    }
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

  // Resize handler (updates both renderer and composer pixel ratio & size)
  window.addEventListener('resize', () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const pr = getPixelRatio();
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(pr);
    renderer.setSize(w, h);
    post.setSize(w, h, pr);
  });

  // Fixed-timestep simulation loop (120 Hz physics with interpolated render poses)
  let debugLogTimer = 0;
  const loop = (now: number) => {
    requestAnimationFrame(loop);
    const rawDt = (now - lastTs) / 1000;
    lastTs = now;
    if (rawDt > 0.25) {
      // Discard accumulated time after tab switches, OS sleep, or window drags
      accumulator = 0;
    }
    const frameDt = Math.min(0.05, Math.max(0.0002, rawDt));
    elapsedClock += frameDt;

    const input = inputMgr.sample(frameDt);

    if (input.mutePressed) {
      audio.unlock();
      hud.setMuted(audio.toggleMute());
    }

    if (input.debugPressed) {
      hud.toggleDebugOverlay();
    }

    if (gameState === 'driving' || gameState === 'countdown') {
      if (input.pausePressed) {
        gameState = 'paused';
        hud.setState('paused', gameMode);
      }
      if (input.cameraPressed && car) {
        const mode = cameraRig.cycleDrivingMode();
        hud.setCameraLabel(mode);
      }
      if (input.headlightsPressed && physics) {
        physics.headlightsOn = !physics.headlightsOn;
      }
      if (input.resetPressed && gameState === 'driving' && physics) {
        physics.resetToRoad();
        accumulator = 0;
        cameraRig.snap();
        hud.showSplitToast('RESET TO ROAD', 'info');
      }
    } else if (gameState === 'paused' && input.pausePressed) {
      gameState = 'driving';
      resetFrameClock();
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

    // Skippable 4 s intro camera orbit under the gas station canopy
    if (gameState === 'intro' && car) {
      introTimer += frameDt;
      if ((input.throttle > 0.25 && introTimer > 0.35) || introTimer >= INTRO_DURATION) {
        finishIntro(input.throttle > 0.25 && introTimer < INTRO_DURATION);
      }
    }

    // 1. Physics (120 Hz fixed step via Rapier DynamicRayCastVehicleController)
    let alpha = 1;
    if (
      car &&
      physics &&
      (gameState === 'driving' || gameState === 'countdown' || gameState === 'intro')
    ) {
      accumulator = Math.min(accumulator + frameDt, FIXED_DT * 6);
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
      alpha = Math.max(0, Math.min(1, accumulator / FIXED_DT));

      if (gameState === 'driving') {
        // Unload gas station strictly once well past start line & far behind in mist
        if (
          gasStation &&
          gasStation.isLoaded() &&
          stageTimerRunning &&
          physics.s > GAS_STATION_UNLOAD_S
        ) {
          gasStation.unload();
          gasStation = null;
        }

        // Start stage timer only once player drives out and crosses start line on the road
        if (!stageTimerRunning && physics.s >= STAGE_START_LINE_S) {
          stageTimerRunning = true;
          props.setStartLight('green');
          hud.setTimerPrompt(false, gameMode);
          if (gameMode === 'stage') {
            audio.playBeep(880, 0.28);
            hud.showSplitToast('GO! TIMING STARTED', 'fast');
          }
        }

        if (stageTimerRunning) {
          stageTime += frameDt;
        }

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
            ensureGasStationLoaded();
            physics.resetToStart();
            stageTimerRunning = false;
            stageTime = 0;
            accumulator = 0;
            cameraRig.snap();
          }
        }
      }
    } else {
      accumulator = 0;
    }

    if (!physics) {
      post.render();
      return;
    }

    physics.getInterpolatedPose(alpha, renderPose);
    const tel = physics.getTelemetry();

    // 2. Car visuals (interpolated pose) + refresh bodyGroup world matrix for interior cameras
    if (car) {
      car.update(tel, renderPose, elapsedClock);
      car.root.updateMatrixWorld(true);
    }

    // 3. Camera (follows interpolated pose) + followers & GPU particles
    if (gameState === 'intro') {
      cameraRig.updateIntro(
        Math.min(1, introTimer / INTRO_DURATION),
        frameDt,
        renderPose.position,
        renderPose.quaternion,
        elapsedClock
      );
    } else {
      cameraRig.update(
        frameDt,
        renderPose.position,
        renderPose.quaternion,
        renderPose.heave,
        tel,
        elapsedClock,
        car ? car.bodyGroup : null
      );
    }
    effects.update(
      frameDt,
      renderPose.position,
      renderPose.quaternion,
      camera.position,
      tel,
      weather,
      elapsedClock
    );
    atmosphere.update(frameDt, camera.position, renderPose.position, elapsedClock);
    if (gasStation && gasStation.isLoaded()) {
      gasStation.update(frameDt, elapsedClock);
    }
    props.update(elapsedClock);
    terrain.update(elapsedClock);

    // Update procedural audio
    audio.update(
      tel,
      gameState === 'driving' || gameState === 'countdown' || gameState === 'intro',
      input.horn
    );

    // Update DOM HUD & periodic 0.5 s physics log
    if (gameState === 'driving' || gameState === 'countdown') {
      const active = getActivePaceNote(paceNotes, tel.s, tel.speedMs);
      hud.update(frameDt, tel, stageTime, active.note, active.distanceM);
    }
    if (gameState === 'driving') {
      debugLogTimer += frameDt;
      if (debugLogTimer >= 0.5) {
        debugLogTimer -= 0.5;
        const d = physics.getDebugStats();
        console.log(
          `[PHYS] thr=${d.throttle.toFixed(2)} gear=${d.gear} rpm=${Math.round(d.rpm)} fEng=${Math.round(d.engineForceN)}N drag=${Math.round(d.totalDragN)}N (aero=${Math.round(d.aeroDragN)} roll=${Math.round(d.rollingDragN)}) spd=${d.speedKmh.toFixed(1)}km/h vLat=${d.vLatMs.toFixed(2)}m/s steer=${d.visualSteerDeg.toFixed(1)}deg`
        );
      }
    }
    if (hud.isDebugOverlayVisible()) {
      hud.updateDebugOverlay(physics.getDebugStats());
    }

    // 4. Render
    post.render();
  };

  requestAnimationFrame(loop);
}

main();
