import type {
  CameraMode,
  GameMode,
  GameState,
  PaceNote,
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
  private loadingEl!: HTMLElement;
  private loadingLabel!: HTMLElement;
  private loadingPct!: HTMLElement;
  private loadingFill!: HTMLElement;
  private driveCta!: HTMLButtonElement;
  private modelReady = false;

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
          <div class="title-eyebrow">HIMACHAL SPECIAL STAGE · SS1</div>
          <div class="title-logo">MANALI<br/>TOURER</div>
          <div class="title-sub">Solang Hairpins · 2.2 km · 2024 Aston Martin DB12</div>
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

          <div class="model-loading" id="model-loading">
            <div class="loading-row">
              <span id="loading-label">Loading car model…</span>
              <span id="loading-pct">0%</span>
            </div>
            <div class="loading-track">
              <div class="loading-fill" id="loading-fill"></div>
            </div>
          </div>

          <button class="drive-cta" id="drive-cta" disabled>LOADING…</button>
        </div>

        <div class="credits-line">
          Car model: &ldquo;2024 Aston Martin DB12&rdquo; by
          <a href="https://sketchfab.com/ddiaz-design" target="_blank" rel="noreferrer">Ddiaz Design</a>
          (<a href="https://sketchfab.com/3d-models/2024-aston-martin-db12-8c4ca9512b5344b394df814642be2f3d" target="_blank" rel="noreferrer">Sketchfab</a>,
          <a href="http://creativecommons.org/licenses/by-nc-sa/4.0/" target="_blank" rel="noreferrer">CC BY-NC-SA 4.0</a>)
          — Modified for Manali Tourer. Non-commercial fan project, not affiliated with or endorsed by Aston Martin.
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
    `;

    this.titleEl = this.root.querySelector('#title-overlay')!;
    this.drivingEl = this.root.querySelector('#hud-driving')!;
    this.pauseEl = this.root.querySelector('#pause-modal')!;
    this.finishEl = this.root.querySelector('#finish-modal')!;
    this.countdownEl = this.root.querySelector('#countdown-overlay')!;
    this.countdownNum = this.root.querySelector('#countdown-num')!;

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
    this.loadingEl = this.root.querySelector('#model-loading')!;
    this.loadingLabel = this.root.querySelector('#loading-label')!;
    this.loadingPct = this.root.querySelector('#loading-pct')!;
    this.loadingFill = this.root.querySelector('#loading-fill')!;
    this.driveCta = this.root.querySelector('#drive-cta')!;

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

  setLoadingProgress(percent: number): void {
    const p = Math.max(0, Math.min(100, percent));
    this.loadingPct.textContent = `${p}%`;
    this.loadingFill.style.width = `${p}%`;
  }

  setModelReady(): void {
    this.modelReady = true;
    this.loadingEl.classList.add('hidden');
    this.driveCta.disabled = false;
    this.driveCta.textContent = this.mode === 'stage' ? 'DRIVE STAGE →' : 'FREE DRIVE →';
  }

  setLoadingError(message: string): void {
    this.modelReady = false;
    this.loadingEl.classList.add('error');
    this.loadingLabel.textContent = `Load failed: ${message}`;
    this.loadingPct.textContent = 'ERR';
    this.driveCta.disabled = true;
    this.driveCta.textContent = 'MODEL ERROR';
  }

  setPersonalBest(pb: StageRecord | null): void {
    this.pbLine.textContent = pb ? `${formatTime(pb.totalTime)} · ${WEATHER_LABELS[pb.weather]}` : '--:--.--';
  }

  setState(state: GameState, mode: GameMode): void {
    this.mode = mode;
    this.titleEl.classList.toggle('hidden', state !== 'title');
    this.drivingEl.classList.toggle('hidden', state === 'title' || state === 'finished');
    this.pauseEl.classList.toggle('hidden', state !== 'paused');
    this.finishEl.classList.toggle('hidden', state !== 'finished');
    this.countdownEl.classList.toggle('hidden', state !== 'countdown');
    this.timerLabel.textContent = mode === 'stage' ? 'STAGE TIMER' : 'SCENIC TOURER';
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
          <div class="tc-stat-label">Sector 1 · Gorge</div>
          <div class="tc-stat-val">${formatTime(record.sectors[0])}</div>
        </div>
        <div class="tc-stat">
          <div class="tc-stat-label">Sector 2 · Hairpins</div>
          <div class="tc-stat-val">${formatTime(record.sectors[1] - record.sectors[0])}</div>
        </div>
        <div class="tc-stat">
          <div class="tc-stat-label">Sector 3 · Snowline</div>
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
