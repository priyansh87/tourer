import type {
  CameraMode,
  GameMode,
  GameState,
  PaceNote,
  PhysicsDebugStats,
  QualityPreset,
  StageRecord,
  VehicleTelemetry,
  WeatherPreset,
} from '../types';
import { QUALITY_LABELS, WEATHER_LABELS } from '../types';

import type { OrbitView } from '../camera/cameraRig';

export interface HudCallbacks {
  onStart: (mode: GameMode, weather: WeatherPreset, quality: QualityPreset) => void;
  onWeatherChange: (weather: WeatherPreset) => void;
  onQualityChange: (quality: QualityPreset) => void;
  onOrbitViewChange: (view: OrbitView) => void;
  onToggleWireframe: () => void;
  onCycleCamera: () => void;
  onToggleMute: () => void;
  onResume: () => void;
  onRestart: () => void;
  onSwitchMode: () => void;
  onMainMenu: () => void;
  onSkipIntro: () => void;
}

function formatTime(sec: number): string {
  const s = Math.max(0, sec);
  const mins = Math.floor(s / 60);
  const rem = s - mins * 60;
  const whole = Math.floor(rem);
  const hundredths = Math.floor((rem - whole) * 100);
  return `${String(mins).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${String(hundredths).padStart(2, '0')}`;
}

function paceArrowSvg(note: PaceNote): string {
  const isLeft = note.direction === 'left';
  const flip = isLeft ? 'scale(-1, 1) translate(-40, 0)' : '';
  const color =
    note.severity === 'hairpin' || note.severity === 1
      ? '#ff4a40'
      : note.severity === 2 || note.severity === 3
        ? '#ff9830'
        : note.severity === 4
          ? '#f2c629'
          : '#32d97e';

  if (note.severity === 'hairpin') {
    return `<svg viewBox="0 0 40 40" width="32" height="32"><g transform="${flip}" fill="none" stroke="${color}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 34 L12 14 A8 8 0 0 1 28 14 L28 28"/><polyline points="21,21 28,28 35,21"/></g></svg>`;
  }
  if (note.severity === 1 || note.severity === 2) {
    return `<svg viewBox="0 0 40 40" width="32" height="32"><g transform="${flip}" fill="none" stroke="${color}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 34 L12 16 Q12 10 22 10 L32 10"/><polyline points="25,4 32,10 25,16"/></g></svg>`;
  }
  return `<svg viewBox="0 0 40 40" width="32" height="32"><g transform="${flip}" fill="none" stroke="${color}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"><path d="M14 34 L14 22 Q14 14 28 8"/><polyline points="21,5 30,7 26,16"/></g></svg>`;
}

const SURF_LABELS: Record<VehicleTelemetry['surface'], string> = {
  tarmac: 'DRY TARMAC',
  wet_tarmac: 'WET TARMAC',
  gravel_shoulder: 'GRAVEL SHOULDER',
  snow_shoulder: 'SNOW / ICE',
  offroad: 'OFF ROAD',
};

export class GameHud {
  private readonly root: HTMLElement;
  private readonly cb: HudCallbacks;

  private mode: GameMode = 'stage';
  private weather: WeatherPreset = 'monsoon';
  private quality: QualityPreset = 'high';
  private lastPaceNoteId = -1;

  private titleEl!: HTMLElement;
  private drivingEl!: HTMLElement;
  private pauseEl!: HTMLElement;
  private finishEl!: HTMLElement;
  private countdownEl!: HTMLElement;
  private countdownNum!: HTMLElement;
  private introSkipEl!: HTMLElement;

  private timerLabel!: HTMLElement;
  private timerVal!: HTMLElement;
  private progFill!: HTMLElement;
  private splitToast!: HTMLElement;
  private splitTimer = 0;

  private pnBanner!: HTMLElement;
  private pnArrow!: HTMLElement;
  private pnLabel!: HTMLElement;
  private pnDist!: HTMLElement;
  private pnMod!: HTMLElement;

  private camPill!: HTMLButtonElement;
  private weatherPill!: HTMLButtonElement;
  private mutePill!: HTMLButtonElement;

  private driftBadge!: HTMLElement;
  private surfaceBadge!: HTMLElement;
  private speedVal!: HTMLElement;
  private gearVal!: HTMLElement;
  private rpmFill!: HTMLElement;
  private boostFill!: HTMLElement;
  private boostVal!: HTMLElement;

  private pbLine!: HTMLElement;
  private loadingScreen!: HTMLElement;
  private lsStatus!: HTMLElement;
  private lsPct!: HTMLElement;
  private lsFill!: HTMLElement;
  private lsRoadProgress!: SVGPathElement;
  private lsChipCar!: HTMLElement;
  private lsChipStation!: HTMLElement;
  private lsError!: HTMLElement;
  private lsErrorMsg!: HTMLElement;
  private lsRetryBtn!: HTMLButtonElement;
  private driveCta!: HTMLButtonElement;
  private modelReady = false;

  private debugEl!: HTMLElement;
  private dbgVals!: {
    thr: HTMLElement;
    brk: HTMLElement;
    gear: HTMLElement;
    rpm: HTMLElement;
    boost: HTMLElement;
    spd: HTMLElement;
    vLong: HTMLElement;
    vLat: HTMLElement;
    steer: HTMLElement;
    fEng: HTMLElement;
    drag: HTMLElement;
    aero: HTMLElement;
    roll: HTMLElement;
    slope: HTMLElement;
    surf: HTMLElement;
    col: HTMLElement;
    nan: HTMLElement;
  };

  constructor(root: HTMLElement, cb: HudCallbacks) {
    this.root = root;
    this.cb = cb;
    this.renderShell();
  }

  private renderShell(): void {
    this.root.innerHTML = `
      <!-- TITLE SCREEN -->
      <div class="title-overlay" id="title-overlay">
        <div class="title-header">
          <div class="title-eyebrow">NH-3 · DILLI–MANALI EXPRESSWAY</div>
          <div class="title-logo">MANALI<br/>TOURER</div>
          <div class="title-sub">Dilli–Manali Expressway · 6.0 km · 2024 Aston Martin DB12</div>
        </div>

        <div class="title-controls-panel">
          <div class="pb-line" id="pb-line">
            <span>PERSONAL BEST (SS1)</span>
            <span id="pb-val">--:--.--</span>
          </div>

          <div class="option-row">
            <span class="option-label">Mode</span>
            <div class="pill-group" id="mode-pills">
              <button class="pill-btn active" data-mode="stage">Special Stage</button>
              <button class="pill-btn" data-mode="tourer">Scenic Tourer</button>
            </div>
          </div>

          <div class="option-row">
            <span class="option-label">Weather & Light</span>
            <div class="pill-group" id="weather-pills">
              <button class="pill-btn active" data-weather="monsoon">Monsoon</button>
              <button class="pill-btn" data-weather="morning">Morning</button>
              <button class="pill-btn" data-weather="golden">Golden</button>
              <button class="pill-btn" data-weather="snow">Snow</button>
            </div>
          </div>

          <div class="option-row">
            <span class="option-label">Graphics</span>
            <div class="pill-group" id="quality-pills">
              <button class="pill-btn" data-quality="low">Low</button>
              <button class="pill-btn" data-quality="medium">Medium</button>
              <button class="pill-btn active" data-quality="high">High</button>
            </div>
          </div>

          <button class="drive-cta" id="drive-cta" disabled>LOADING…</button>
        </div>

        <div class="credits-line">
          Car: &ldquo;2024 Aston Martin DB12&rdquo; by
          <a href="https://sketchfab.com/ddiaz-design" target="_blank" rel="noreferrer">Ddiaz Design</a>
          (<a href="https://sketchfab.com/3d-models/2024-aston-martin-db12-8c4ca9512b5344b394df814642be2f3d" target="_blank" rel="noreferrer">Sketchfab</a>,
          <a href="http://creativecommons.org/licenses/by-nc-sa/4.0/" target="_blank" rel="noreferrer">CC BY-NC-SA 4.0</a>)
          — modified.
          Gas Station: &ldquo;Abandoned Gas Station&rdquo; by
          <a href="https://sketchfab.com/IdkCallMeJunia" target="_blank" rel="noreferrer">Mondels</a>
          (<a href="https://sketchfab.com/3d-models/abandoned-gas-station-723841490e264be39b2e3ca8e0a1df87" target="_blank" rel="noreferrer">Sketchfab</a>,
          <a href="http://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>)
          — modified.
          Moss slab:
          <a href="https://sketchfab.com/tijerin_art" target="_blank" rel="noreferrer">Tijerín Art Studio</a>
          (<a href="http://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>).
          Asphalt:
          <a href="https://polyhaven.com/a/asphalt_02" target="_blank" rel="noreferrer">Poly Haven</a> (CC0).
        </div>

        <div class="title-bottom-row">
          <div class="controls-cheat">
            <span><kbd>WASD</kbd> / <kbd>ARROWS</kbd> Drive</span>
            <span><kbd>SPACE</kbd> Handbrake</span>
            <span><kbd>C</kbd> Camera</span>
            <span><kbd>R</kbd> Reset</span>
            <span><kbd>L</kbd> Lights</span>
            <span><kbd>H</kbd> Horn</span>
            <span><kbd>M</kbd> Mute</span>
            <span><kbd>P</kbd> Debug</span>
            <span><kbd>ESC</kbd> Menu</span>
          </div>

          <div class="orbit-view-bar" id="orbit-view-pills">
            <span class="option-label">Inspect</span>
            <button class="pill-btn active" data-view="auto">Orbit</button>
            <button class="pill-btn" data-view="side">Side</button>
            <button class="pill-btn" data-view="rear">Rear</button>
            <button class="pill-btn" data-view="rear34">Rear 3/4</button>
            <button class="pill-btn" data-view="front">Front</button>
            <button class="pill-btn" data-view="top">Top</button>
            <button class="pill-btn" id="wireframe-btn">Wire</button>
          </div>
        </div>
      </div>

      <!-- IN-GAME HUD -->
      <div class="hud-driving hidden" id="hud-driving">
        <div class="hud-timer-box">
          <div class="timer-label" id="timer-label">STAGE TIMER</div>
          <div class="timer-value" id="timer-val">00:00.00</div>
          <div class="stage-progress">
            <div class="stage-progress-fill" id="prog-fill"></div>
            <div class="stage-tick" style="left:34%"></div>
            <div class="stage-tick" style="left:70%"></div>
          </div>
          <div class="split-toast hidden" id="split-toast"></div>
        </div>

        <div class="pacenote-banner hidden" id="pn-banner">
          <div class="pn-arrow" id="pn-arrow"></div>
          <div class="pn-text-col">
            <div class="pn-label" id="pn-label">3 LEFT</div>
            <div class="pn-meta">
              <span id="pn-dist">120m</span>
              <span class="pn-mod hidden" id="pn-mod"></span>
            </div>
          </div>
        </div>

        <div class="hud-quick-bar">
          <button class="hud-pill" id="weather-pill">MONSOON</button>
          <button class="hud-pill" id="cam-pill">CHASE</button>
          <button class="hud-pill" id="mute-pill">SFX ON</button>
        </div>

        <div class="hud-alerts">
          <div class="drift-badge hidden" id="drift-badge">DRIFT 0m</div>
          <div class="surface-badge" id="surface-badge">WET TARMAC</div>
        </div>

        <div class="hud-cluster">
          <div class="cluster-top">
            <div class="speed-block">
              <span class="speed-val" id="speed-val">0</span>
              <span class="speed-unit">KM/H</span>
            </div>
            <div class="gear-badge" id="gear-val">1</div>
          </div>
          <div class="rpm-bar-track">
            <div class="rpm-bar-fill" id="rpm-fill"></div>
          </div>
          <div class="boost-row">
            <span>TURBO</span>
            <div class="boost-track">
              <div class="boost-fill" id="boost-fill"></div>
            </div>
            <span id="boost-val">0 PSI</span>
          </div>
        </div>
      </div>

      <!-- COUNTDOWN -->
      <div class="countdown-overlay hidden" id="countdown-overlay">
        <div class="countdown-num" id="countdown-num">3</div>
      </div>

      <!-- INTRO ORBIT SKIP OVERLAY -->
      <div class="intro-skip-overlay hidden" id="intro-skip-overlay">
        <div class="intro-skip-pill">
          MANALI FUEL STATION · PRESS <kbd>SPACE</kbd> / <kbd>ENTER</kbd> OR CLICK TO SKIP
        </div>
      </div>

      <!-- FULL-SCREEN ATMOSPHERIC LOADING SCREEN -->
      <div class="loading-screen" id="loading-screen">
        <div class="ls-rain"></div>
        <svg class="ls-mountains" viewBox="0 0 1440 360" preserveAspectRatio="none" aria-hidden="true">
          <path class="ls-peak-far" d="M0,250 L140,165 L260,210 L420,96 L585,190 L760,72 L945,176 L1120,108 L1285,182 L1440,122 L1440,360 L0,360 Z"/>
          <path class="ls-peak-mid" d="M0,285 L190,205 L350,255 L520,158 L690,238 L880,148 L1075,244 L1260,174 L1440,232 L1440,360 L0,360 Z"/>
          <path class="ls-peak-near" d="M0,318 L240,262 L440,302 L680,248 L920,298 L1190,258 L1440,305 L1440,360 L0,360 Z"/>
          <path class="ls-road-track" pathLength="100" d="M120,336 C320,300 420,320 560,278 C710,234 790,266 940,224 C1085,184 1210,214 1340,166"/>
          <path class="ls-road-progress" id="ls-road-progress" pathLength="100" d="M120,336 C320,300 420,320 560,278 C710,234 790,266 940,224 C1085,184 1210,214 1340,166"/>
        </svg>

        <div class="ls-content">
          <div class="ls-eyebrow">HIMACHAL PRADESH · NH-3 · ALT 2,050 M</div>
          <div class="ls-title">MANALI<br/><span>TOURER</span></div>
          <div class="ls-sub">NH-3 · DILLI–MANALI EXPRESSWAY · 2024 ASTON MARTIN DB12</div>

          <div class="ls-progress-panel">
            <div class="ls-top-row">
              <span class="ls-status" id="ls-status">PREPARING MONSOON STAGE…</span>
              <span class="ls-pct" id="ls-pct">0%</span>
            </div>
            <div class="ls-track">
              <div class="ls-fill" id="ls-fill"></div>
            </div>
            <div class="ls-chips">
              <span class="ls-chip done">WORLD ✓</span>
              <span class="ls-chip" id="ls-chip-car">CAR 0%</span>
              <span class="ls-chip" id="ls-chip-station">STATION 0%</span>
            </div>
          </div>

          <div class="ls-error hidden" id="ls-error">
            <div class="ls-error-msg" id="ls-error-msg">Unable to load assets.</div>
            <button class="drive-cta ls-retry-btn" id="ls-retry-btn">RETRY</button>
          </div>
        </div>
      </div>

      <!-- PAUSE MODAL -->
      <div class="modal-backdrop hidden" id="pause-modal">
        <div class="time-card">
          <div class="tc-header">
            <div class="tc-title">PAUSED</div>
          </div>
          <div class="tc-actions">
            <button class="drive-cta" id="btn-resume">RESUME</button>
            <button class="tc-btn-secondary" id="btn-pause-restart">RESTART STAGE</button>
            <button class="tc-btn-secondary" id="btn-pause-mode">SWITCH MODE</button>
            <button class="tc-btn-secondary" id="btn-pause-menu">MAIN MENU</button>
          </div>
        </div>
      </div>

      <!-- FINISH TIME CARD -->
      <div class="modal-backdrop hidden" id="finish-modal">
        <div class="time-card" id="finish-card-inner"></div>
      </div>

      <!-- DEBUG OVERLAY (KEY P) -->
      <div class="debug-overlay hidden" id="debug-overlay">
        <div class="dbg-title">PHYSICS DEBUG [P]</div>
        <div class="dbg-grid">
          <span class="dbg-k">THROTTLE</span><span class="dbg-v" id="dbg-thr">0.00</span>
          <span class="dbg-k">BRAKE</span><span class="dbg-v" id="dbg-brk">0.00</span>
          <span class="dbg-k">GEAR / RPM</span><span class="dbg-v"><span id="dbg-gear">1</span> · <span id="dbg-rpm">900</span></span>
          <span class="dbg-k">TURBO</span><span class="dbg-v" id="dbg-boost">0.0 PSI</span>
          <span class="dbg-k">SPEED</span><span class="dbg-v" id="dbg-spd">0.0 KM/H</span>
          <span class="dbg-k">V_LONG / LAT</span><span class="dbg-v"><span id="dbg-vlong">0.0</span> / <span id="dbg-vlat">0.0</span> m/s</span>
          <span class="dbg-k">WHEEL STEER</span><span class="dbg-v" id="dbg-steer">0.0 deg</span>
          <span class="dbg-k">ENGINE F</span><span class="dbg-v" id="dbg-feng">0 N</span>
          <span class="dbg-k">TOTAL DRAG</span><span class="dbg-v" id="dbg-drag">0 N</span>
          <span class="dbg-k">AERO / ROLL</span><span class="dbg-v"><span id="dbg-aero">0</span> / <span id="dbg-roll">0</span> N</span>
          <span class="dbg-k">SLOPE F</span><span class="dbg-v" id="dbg-slope">0 N</span>
          <span class="dbg-k">SURFACE</span><span class="dbg-v" id="dbg-surf">wet_tarmac</span>
          <span class="dbg-k">COLLIDING</span><span class="dbg-v" id="dbg-col">NO</span>
          <span class="dbg-k">NAN GUARD</span><span class="dbg-v" id="dbg-nan">OK</span>
        </div>
      </div>
    `;

    this.titleEl = this.root.querySelector('#title-overlay')!;
    this.drivingEl = this.root.querySelector('#hud-driving')!;
    this.pauseEl = this.root.querySelector('#pause-modal')!;
    this.finishEl = this.root.querySelector('#finish-modal')!;
    this.countdownEl = this.root.querySelector('#countdown-overlay')!;
    this.countdownNum = this.root.querySelector('#countdown-num')!;
    this.introSkipEl = this.root.querySelector('#intro-skip-overlay')!;
    this.introSkipEl.addEventListener('click', () => this.cb.onSkipIntro());

    this.timerLabel = this.root.querySelector('#timer-label')!;
    this.timerVal = this.root.querySelector('#timer-val')!;
    this.progFill = this.root.querySelector('#prog-fill')!;
    this.splitToast = this.root.querySelector('#split-toast')!;

    this.pnBanner = this.root.querySelector('#pn-banner')!;
    this.pnArrow = this.root.querySelector('#pn-arrow')!;
    this.pnLabel = this.root.querySelector('#pn-label')!;
    this.pnDist = this.root.querySelector('#pn-dist')!;
    this.pnMod = this.root.querySelector('#pn-mod')!;

    this.camPill = this.root.querySelector('#cam-pill')!;
    this.weatherPill = this.root.querySelector('#weather-pill')!;
    this.mutePill = this.root.querySelector('#mute-pill')!;

    this.driftBadge = this.root.querySelector('#drift-badge')!;
    this.surfaceBadge = this.root.querySelector('#surface-badge')!;
    this.speedVal = this.root.querySelector('#speed-val')!;
    this.gearVal = this.root.querySelector('#gear-val')!;
    this.rpmFill = this.root.querySelector('#rpm-fill')!;
    this.boostFill = this.root.querySelector('#boost-fill')!;
    this.boostVal = this.root.querySelector('#boost-val')!;
    this.pbLine = this.root.querySelector('#pb-val')!;
    this.loadingScreen = this.root.querySelector('#loading-screen')!;
    this.lsStatus = this.root.querySelector('#ls-status')!;
    this.lsPct = this.root.querySelector('#ls-pct')!;
    this.lsFill = this.root.querySelector('#ls-fill')!;
    this.lsRoadProgress = this.root.querySelector('#ls-road-progress')!;
    this.lsChipCar = this.root.querySelector('#ls-chip-car')!;
    this.lsChipStation = this.root.querySelector('#ls-chip-station')!;
    this.lsError = this.root.querySelector('#ls-error')!;
    this.lsErrorMsg = this.root.querySelector('#ls-error-msg')!;
    this.lsRetryBtn = this.root.querySelector('#ls-retry-btn')!;
    this.lsRetryBtn.addEventListener('click', () => window.location.reload());
    this.driveCta = this.root.querySelector('#drive-cta')!;

    this.debugEl = this.root.querySelector('#debug-overlay')!;
    this.dbgVals = {
      thr: this.root.querySelector('#dbg-thr')!,
      brk: this.root.querySelector('#dbg-brk')!,
      gear: this.root.querySelector('#dbg-gear')!,
      rpm: this.root.querySelector('#dbg-rpm')!,
      boost: this.root.querySelector('#dbg-boost')!,
      spd: this.root.querySelector('#dbg-spd')!,
      vLong: this.root.querySelector('#dbg-vlong')!,
      vLat: this.root.querySelector('#dbg-vlat')!,
      steer: this.root.querySelector('#dbg-steer')!,
      fEng: this.root.querySelector('#dbg-feng')!,
      drag: this.root.querySelector('#dbg-drag')!,
      aero: this.root.querySelector('#dbg-aero')!,
      roll: this.root.querySelector('#dbg-roll')!,
      slope: this.root.querySelector('#dbg-slope')!,
      surf: this.root.querySelector('#dbg-surf')!,
      col: this.root.querySelector('#dbg-col')!,
      nan: this.root.querySelector('#dbg-nan')!,
    };

    // Wire mode pills
    this.root.querySelectorAll('#mode-pills .pill-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.mode = (btn as HTMLElement).dataset.mode as GameMode;
        this.root.querySelectorAll('#mode-pills .pill-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.root.querySelector('#drive-cta')!.textContent = !this.modelReady
          ? 'LOADING…'
          : this.mode === 'stage'
            ? 'DRIVE STAGE →'
            : 'FREE DRIVE →';
      });
    });

    // Wire orbit view acceptance pills
    this.root.querySelectorAll('#orbit-view-pills .pill-btn[data-view]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const view = (btn as HTMLElement).dataset.view as OrbitView;
        this.setOrbitViewActive(view);
        this.cb.onOrbitViewChange(view);
      });
    });

    this.root.querySelector('#wireframe-btn')!.addEventListener('click', () => {
      this.cb.onToggleWireframe();
    });

    // Wire weather pills
    this.root.querySelectorAll('#weather-pills .pill-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.weather = (btn as HTMLElement).dataset.weather as WeatherPreset;
        this.syncWeatherButtons();
        this.cb.onWeatherChange(this.weather);
      });
    });

    // Wire quality pills
    this.root.querySelectorAll('#quality-pills .pill-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.quality = (btn as HTMLElement).dataset.quality as QualityPreset;
        this.root.querySelectorAll('#quality-pills .pill-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.cb.onQualityChange(this.quality);
      });
    });

    this.driveCta.addEventListener('click', () => {
      if (!this.modelReady) return;
      this.cb.onStart(this.mode, this.weather, this.quality);
    });

    // Quick in-game pills
    this.camPill.addEventListener('click', () => this.cb.onCycleCamera());
    this.mutePill.addEventListener('click', () => this.cb.onToggleMute());
    const weatherOrder: WeatherPreset[] = ['monsoon', 'morning', 'golden', 'snow'];
    this.weatherPill.addEventListener('click', () => {
      const idx = (weatherOrder.indexOf(this.weather) + 1) % weatherOrder.length;
      this.weather = weatherOrder[idx];
      this.syncWeatherButtons();
      this.cb.onWeatherChange(this.weather);
    });

    // Pause buttons
    this.root.querySelector('#btn-resume')!.addEventListener('click', () => this.cb.onResume());
    this.root.querySelector('#btn-pause-restart')!.addEventListener('click', () => this.cb.onRestart());
    this.root.querySelector('#btn-pause-mode')!.addEventListener('click', () => this.cb.onSwitchMode());
    this.root.querySelector('#btn-pause-menu')!.addEventListener('click', () => this.cb.onMainMenu());
  }

  private syncWeatherButtons(): void {
    this.root.querySelectorAll('#weather-pills .pill-btn').forEach((b) => {
      b.classList.toggle('active', (b as HTMLElement).dataset.weather === this.weather);
    });
    this.weatherPill.textContent = WEATHER_LABELS[this.weather];
  }

  setOrbitViewActive(view: OrbitView): void {
    this.root.querySelectorAll('#orbit-view-pills .pill-btn[data-view]').forEach((b) => {
      b.classList.toggle('active', (b as HTMLElement).dataset.view === view);
    });
  }

  setWireframeActive(enabled: boolean): void {
    const btn = this.root.querySelector('#wireframe-btn');
    if (btn) btn.classList.toggle('active', enabled);
  }

  setLoadingStatus(overallPct: number, carPct: number, stationPct: number): void {
    const p = Math.max(0, Math.min(100, Math.round(overallPct)));
    const cp = Math.max(0, Math.min(100, Math.round(carPct)));
    const sp = Math.max(0, Math.min(100, Math.round(stationPct)));

    this.lsPct.textContent = `${p}%`;
    this.lsFill.style.width = `${p}%`;
    this.lsRoadProgress.style.strokeDashoffset = `${100 - p}`;

    this.lsChipCar.textContent = cp >= 100 ? 'CAR ✓' : `CAR ${cp}%`;
    this.lsChipCar.classList.toggle('done', cp >= 100);
    this.lsChipStation.textContent = sp >= 100 ? 'STATION ✓' : `STATION ${sp}%`;
    this.lsChipStation.classList.toggle('done', sp >= 100);

    if (p >= 100) {
      this.lsStatus.textContent = 'ENGINE READY · SOLANG VALLEY';
    } else if (cp < 100 && sp < 100) {
      this.lsStatus.textContent = 'STREAMING DB12 & MANALI FUEL STATION…';
    } else if (cp < 100) {
      this.lsStatus.textContent = 'TUNING 2024 ASTON MARTIN DB12…';
    } else {
      this.lsStatus.textContent = 'BUILDING MANALI FUEL STATION…';
    }
  }

  setModelReady(): void {
    this.modelReady = true;
    this.setLoadingStatus(100, 100, 100);
    this.driveCta.disabled = false;
    this.driveCta.textContent = this.mode === 'stage' ? 'DRIVE STAGE →' : 'FREE DRIVE →';
    window.setTimeout(() => {
      this.loadingScreen.classList.add('fade-out');
      window.setTimeout(() => {
        this.loadingScreen.classList.add('hidden');
      }, 580);
    }, 220);
  }

  setLoadingError(message: string): void {
    this.modelReady = false;
    this.loadingScreen.classList.remove('hidden', 'fade-out');
    this.lsStatus.textContent = 'ASSET LOAD FAILED';
    this.lsPct.textContent = 'ERR';
    this.lsErrorMsg.textContent = message;
    this.lsError.classList.remove('hidden');
    this.driveCta.disabled = true;
    this.driveCta.textContent = 'MODEL ERROR';
  }

  setPersonalBest(pb: StageRecord | null): void {
    this.pbLine.textContent = pb ? `${formatTime(pb.totalTime)} · ${WEATHER_LABELS[pb.weather]}` : '--:--.--';
  }

  setState(state: GameState, mode: GameMode): void {
    this.mode = mode;
    this.titleEl.classList.toggle('hidden', state !== 'title');
    this.drivingEl.classList.toggle(
      'hidden',
      state === 'title' || state === 'intro' || state === 'finished'
    );
    this.introSkipEl.classList.toggle('hidden', state !== 'intro');
    this.pauseEl.classList.toggle('hidden', state !== 'paused');
    this.finishEl.classList.toggle('hidden', state !== 'finished');
    this.countdownEl.classList.toggle('hidden', state !== 'countdown');
    this.timerLabel.textContent = mode === 'stage' ? 'STAGE TIMER' : 'SCENIC TOURER';
  }

  setTimerPrompt(waitingForStartLine: boolean, mode: GameMode): void {
    if (mode === 'tourer') {
      this.timerLabel.textContent = 'SCENIC TOURER';
    } else {
      this.timerLabel.textContent = waitingForStartLine ? 'DRIVE TO START LINE' : 'STAGE TIMER';
    }
  }

  setCountdownText(text: string, isGo: boolean): void {
    this.countdownNum.textContent = text;
    this.countdownNum.classList.toggle('go', isGo);
  }

  setCameraLabel(cam: CameraMode): void {
    this.camPill.textContent = cam.toUpperCase();
  }

  setMuted(muted: boolean): void {
    this.mutePill.textContent = muted ? 'MUTED' : 'SFX ON';
  }

  toggleDebugOverlay(): boolean {
    const hidden = this.debugEl.classList.toggle('hidden');
    return !hidden;
  }

  isDebugOverlayVisible(): boolean {
    return !this.debugEl.classList.contains('hidden');
  }

  updateDebugOverlay(stats: PhysicsDebugStats): void {
    const v = this.dbgVals;
    v.thr.textContent = stats.throttle.toFixed(2);
    v.brk.textContent = stats.brake.toFixed(2);
    v.gear.textContent = stats.gear === -1 ? 'R' : `${stats.gear}`;
    v.rpm.textContent = `${Math.round(stats.rpm)}`;
    v.boost.textContent = `${stats.boostPsi.toFixed(1)} PSI`;
    v.spd.textContent = `${stats.speedKmh.toFixed(1)} KM/H`;
    v.vLong.textContent = stats.vLongMs.toFixed(2);
    v.vLat.textContent = stats.vLatMs.toFixed(2);
    v.steer.textContent = `${stats.visualSteerDeg.toFixed(1)} deg`;
    v.fEng.textContent = `${Math.round(stats.engineForceN)} N`;
    v.drag.textContent = `${Math.round(stats.totalDragN)} N`;
    v.aero.textContent = `${Math.round(stats.aeroDragN)}`;
    v.roll.textContent = `${Math.round(stats.rollingDragN)}`;
    v.slope.textContent = `${Math.round(stats.slopeForceN)} N`;
    v.surf.textContent = stats.surface;
    v.col.textContent = stats.colliding ? 'YES' : 'NO';
    v.col.classList.toggle('dbg-warn', stats.colliding);
    v.nan.textContent = stats.nanGuardTriggered ? 'TRIPPED' : 'OK';
    v.nan.classList.toggle('dbg-warn', stats.nanGuardTriggered);
  }

  showSplitToast(text: string, tone: 'fast' | 'slow' | 'info'): void {
    this.splitToast.textContent = text;
    this.splitToast.className = `split-toast ${tone}`;
    this.splitTimer = 3.2;
  }

  showFinishCard(record: StageRecord, isNewPb: boolean, pb: StageRecord | null): void {
    const inner = this.root.querySelector('#finish-card-inner')!;
    inner.innerHTML = `
      <div class="tc-header">
        <div class="tc-title">STAGE TIME CARD</div>
        ${isNewPb ? '<span class="pb-badge">NEW PB!</span>' : ''}
      </div>
      <div class="tc-total">${formatTime(record.totalTime)}</div>
      <div class="tc-grid">
        <div class="tc-stat">
          <div class="tc-stat-label">Sector 1 · Valley</div>
          <div class="tc-stat-val">${formatTime(record.sectors[0])}</div>
        </div>
        <div class="tc-stat">
          <div class="tc-stat-label">Sector 2 · Beas Gorge</div>
          <div class="tc-stat-val">${formatTime(record.sectors[1] - record.sectors[0])}</div>
        </div>
        <div class="tc-stat">
          <div class="tc-stat-label">Sector 3 · Manali Approach</div>
          <div class="tc-stat-val">${formatTime(record.sectors[2] - record.sectors[1])}</div>
        </div>
        <div class="tc-stat">
          <div class="tc-stat-label">Personal Best</div>
          <div class="tc-stat-val">${pb ? formatTime(pb.totalTime) : formatTime(record.totalTime)}</div>
        </div>
        <div class="tc-stat">
          <div class="tc-stat-label">Top Speed</div>
          <div class="tc-stat-val">${Math.round(record.topSpeedKmh)} KM/H</div>
        </div>
        <div class="tc-stat">
          <div class="tc-stat-label">Longest Drift</div>
          <div class="tc-stat-val">${Math.round(record.longestDriftM)} m</div>
        </div>
        <div class="tc-stat">
          <div class="tc-stat-label">Weather</div>
          <div class="tc-stat-val">${WEATHER_LABELS[record.weather]}</div>
        </div>
        <div class="tc-stat">
          <div class="tc-stat-label">Graphics</div>
          <div class="tc-stat-val">${QUALITY_LABELS[this.quality]}</div>
        </div>
      </div>
      <div class="tc-actions">
        <button class="drive-cta" id="fin-again">DRIVE AGAIN</button>
        <button class="tc-btn-secondary" id="fin-tourer">SCENIC TOURER</button>
        <button class="tc-btn-secondary" id="fin-menu">MAIN MENU</button>
      </div>
    `;

    inner.querySelector('#fin-again')!.addEventListener('click', () => this.cb.onRestart());
    inner.querySelector('#fin-tourer')!.addEventListener('click', () => this.cb.onSwitchMode());
    inner.querySelector('#fin-menu')!.addEventListener('click', () => this.cb.onMainMenu());
  }

  update(
    dt: number,
    tel: VehicleTelemetry,
    elapsedSec: number,
    activeNote: PaceNote | null,
    noteDistM: number
  ): void {
    this.timerVal.textContent = formatTime(elapsedSec);
    this.progFill.style.width = `${(tel.progress * 100).toFixed(1)}%`;

    if (this.splitTimer > 0) {
      this.splitTimer -= dt;
      if (this.splitTimer <= 0) {
        this.splitToast.classList.add('hidden');
      }
    }

    // Pace note banner
    if (activeNote) {
      this.pnBanner.className = `pacenote-banner sev-${activeNote.severity}`;
      if (activeNote.id !== this.lastPaceNoteId) {
        this.lastPaceNoteId = activeNote.id;
        this.pnArrow.innerHTML = paceArrowSvg(activeNote);
      }
      this.pnLabel.textContent = activeNote.label;
      this.pnDist.textContent = `${noteDistM}m`;
      if (activeNote.modifier) {
        this.pnMod.textContent = activeNote.modifier;
        const modClass =
          activeNote.modifier === 'WET'
            ? 'pn-mod wet'
            : activeNote.modifier === 'CAUTION'
              ? 'pn-mod'
              : 'pn-mod info';
        this.pnMod.className = modClass;
      } else {
        this.pnMod.classList.add('hidden');
      }
    } else {
      this.lastPaceNoteId = -1;
      this.pnBanner.classList.add('hidden');
    }

    // Telemetry cluster
    this.speedVal.textContent = `${Math.round(tel.speedKmh)}`;
    this.gearVal.textContent = tel.gear === -1 ? 'R' : `${tel.gear}`;
    const rpmPct = Math.max(4, Math.min(100, (tel.rpm / tel.redlineRpm) * 100));
    this.rpmFill.style.width = `${rpmPct.toFixed(1)}%`;

    const boostPct = Math.max(0, Math.min(100, (tel.boostPsi / tel.maxBoostPsi) * 100));
    this.boostFill.style.width = `${boostPct.toFixed(1)}%`;
    this.boostVal.textContent = `${tel.boostPsi.toFixed(0)} PSI`;

    // Drift & surface badge
    if (tel.drifting) {
      this.driftBadge.textContent = `DRIFT ${Math.round(tel.driftDistanceM)}m`;
      this.driftBadge.classList.remove('hidden');
    } else {
      this.driftBadge.classList.add('hidden');
    }

    this.surfaceBadge.textContent = SURF_LABELS[tel.surface];
    this.surfaceBadge.classList.toggle('warn', tel.offroadWarning || tel.surface === 'snow_shoulder');
  }
}
