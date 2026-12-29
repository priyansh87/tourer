import type {
  CameraMode,
  CarId,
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
import { CAR_CATALOG, CAR_LIST, type CarSpec } from '../vehicle/carCatalog';
import type { TrackSpline } from '../track/spline';
import { ZONE_META } from '../track/trackData';

export type MenuTab = 'home' | 'garage' | 'event' | 'showroom';

export interface HudCallbacks {
  onStart: (mode: GameMode, weather: WeatherPreset, quality: QualityPreset) => void;
  onSelectCar: (carId: CarId) => void;
  onSelectPaint: (carId: CarId, hex: number | null) => void;
  onWeatherChange: (weather: WeatherPreset) => void;
  onQualityChange: (quality: QualityPreset) => void;
  onOrbitViewChange: (view: OrbitView) => void;
  onToggleWireframe: () => void;
  onCycleCamera: () => void;
  onToggleMute: () => void;
  onToggleTc: () => void;
  onResume: () => void;
  onRestart: () => void;
  onSwitchMode: () => void;
  onMainMenu: () => void;
  onSkipIntro: () => void;
  onDismissBrand: () => void;
}

const LOADING_TIPS: readonly string[] = [
  'Switch between the Aston Martin DB12 (S1 878) and Porsche 911 GT3 RS Weissach (S2 924) in GARAGE.',
  'Press C in-game to cycle Chase, Close Chase, Driver POV, Dashcam, and Hood cameras.',
  'Hold SPACE to kick the rear out on wet tarmac — the 911 GT3 RS revs cleanly to 9,000 RPM.',
  'Press P anytime to open the live Rapier physics & drag telemetry overlay.',
  'Repaint either car live in the Garage with factory or custom paint swatches.',
];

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
  private activeCarId: CarId = 'db12';
  private activeTab: MenuTab = 'home';
  private lastPaceNoteId = -1;
  private selectedPaintByCar: Record<CarId, number> = { db12: 0, gt3rs: 0 };
  private tipIdx = 0;
  private tipTimer = 0;
  private modelReady = false;
  private brandDismissed = false;

  private brandScreen!: HTMLElement;
  private titleEl!: HTMLElement;
  private drivingEl!: HTMLElement;
  private pauseEl!: HTMLElement;
  private finishEl!: HTMLElement;
  private countdownEl!: HTMLElement;
  private countdownNum!: HTMLElement;
  private introSkipEl!: HTMLElement;

  // Forza nav & panels
  private navPiClass!: HTMLElement;
  private navPiScore!: HTMLElement;
  private navCarName!: HTMLElement;
  private pbVal!: HTMLElement;
  private homeCarPiClass!: HTMLElement;
  private homeCarPiScore!: HTMLElement;
  private homeCarMake!: HTMLElement;
  private homeCarName!: HTMLElement;
  private homeCarMeta!: HTMLElement;
  private homeEventSummary!: HTMLElement;
  private driveCta!: HTMLButtonElement;
  private eventDriveCta!: HTMLButtonElement;

  // Garage
  private garageSpecName!: HTMLElement;
  private garageSpecSub!: HTMLElement;
  private garageSpecHp!: HTMLElement;
  private garageSpecWt!: HTMLElement;
  private garageSpec0100!: HTMLElement;
  private garageSpecTop!: HTMLElement;
  private barSpeed!: HTMLElement;
  private barHandling!: HTMLElement;
  private barAccel!: HTMLElement;
  private barBraking!: HTMLElement;
  private valSpeed!: HTMLElement;
  private valHandling!: HTMLElement;
  private valAccel!: HTMLElement;
  private valBraking!: HTMLElement;
  private paintRow!: HTMLElement;
  private paintNameEl!: HTMLElement;
  private garageLoadBanner!: HTMLElement;
  private garageLoadText!: HTMLElement;
  private garageLoadFill!: HTMLElement;

  // In-game HUD
  private timerLabel!: HTMLElement;
  private timerVal!: HTMLElement;
  private zoneLabel!: HTMLElement;
  private progFill!: HTMLElement;
  private minimapCanvas!: HTMLCanvasElement;
  private minimapCtx!: CanvasRenderingContext2D;
  private splitToast!: HTMLElement;
  private splitTimer = 0;
  private pnBanner!: HTMLElement;
  private pnArrow!: HTMLElement;
  private pnLabel!: HTMLElement;
  private pnDist!: HTMLElement;
  private pnMod!: HTMLElement;
  private camPill!: HTMLButtonElement;
  private weatherPill!: HTMLButtonElement;
  private tcPill!: HTMLButtonElement;
  private mutePill!: HTMLButtonElement;
  private launchBadge!: HTMLElement;
  private driftBadge!: HTMLElement;
  private surfaceBadge!: HTMLElement;
  private speedVal!: HTMLElement;
  private gearVal!: HTMLElement;
  private rpmFill!: HTMLElement;
  private boostLabel!: HTMLElement;
  private boostFill!: HTMLElement;
  private boostVal!: HTMLElement;

  // Loading screen
  private loadingScreen!: HTMLElement;
  private lsStatus!: HTMLElement;
  private lsPct!: HTMLElement;
  private lsFill!: HTMLElement;
  private lsRoadProgress!: SVGPathElement;
  private lsChipCar!: HTMLElement;
  private lsChipStation!: HTMLElement;
  private lsChipPhysics!: HTMLElement;
  private lsTip!: HTMLElement;
  private lsError!: HTMLElement;
  private lsErrorMsg!: HTMLElement;
  private lsRetryBtn!: HTMLButtonElement;

  // Debug overlay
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
    tc: HTMLElement;
    lc: HTMLElement;
  };

  constructor(root: HTMLElement, cb: HudCallbacks) {
    this.root = root;
    this.cb = cb;
    this.renderShell();
  }

  private renderShell(): void {
    const carCardsHtml = CAR_LIST.map((c) => {
      const cls = c.piClass === 'S2' ? 'pi-s2' : 'pi-s1';
      return `
        <button class="garage-car-card ${c.id === this.activeCarId ? 'active' : ''}" data-car="${c.id}">
          <div class="gcc-top">
            <span class="gcc-make">${c.make}</span>
            <span class="pi-badge ${cls}"><b>${c.piClass}</b><em>${c.piScore}</em></span>
          </div>
          <div class="gcc-name">${c.year} ${c.shortName}</div>
          <div class="gcc-meta">${c.powerHp} HP · ${c.weightKg} KG · ${c.engineLabel}</div>
        </button>
      `;
    }).join('');

    this.root.innerHTML = `
      <!-- BRAND SPLASH SCREEN -->
      <div class="brand-screen" id="brand-screen">
        <div class="brand-bg-glow"></div>
        <div class="brand-inner">
          <svg class="brand-crest" viewBox="0 0 120 90" width="96" height="72" aria-hidden="true">
            <path d="M10 74 L44 22 L60 44 L78 16 L110 74 Z" fill="none" stroke="currentColor" stroke-width="4" stroke-linejoin="round"/>
            <path d="M32 74 L60 36 L88 74" fill="none" stroke="#f2b705" stroke-width="3.5" stroke-linejoin="round"/>
            <line x1="6" y1="80" x2="114" y2="80" stroke="#f2b705" stroke-width="3" stroke-linecap="round"/>
          </svg>
          <div class="brand-studio">HIMALAYAN MOTORSPORT PRESENTS</div>
          <div class="brand-wordmark">MANALI <span>TOURER</span></div>
          <div class="brand-tagline">DILLI–MANALI EXPRESSWAY · NH-3 · EST. 2026</div>
          <div class="brand-skip">PRESS ANY KEY OR CLICK TO CONTINUE</div>
        </div>
      </div>

      <!-- FORZA-STYLE LIVE SHOWROOM MENU -->
      <div class="forza-menu hidden" id="title-overlay">
        <header class="fm-topbar">
          <div class="fm-brand">
            <span class="fm-monogram">MT</span>
            <span class="fm-brand-name">MANALI <b>TOURER</b></span>
          </div>

          <nav class="fm-tabs" id="fm-tabs">
            <button class="fm-tab active" data-tab="home">HOME</button>
            <button class="fm-tab" data-tab="garage">GARAGE</button>
            <button class="fm-tab" data-tab="event">EVENT</button>
            <button class="fm-tab" data-tab="showroom">SHOWROOM</button>
          </nav>

          <div class="fm-topbar-right">
            <div class="fm-pb-chip">
              <span>PB</span>
              <b id="pb-val">--:--.--</b>
            </div>
            <div class="fm-active-car" id="fm-active-car-chip">
              <span class="pi-badge pi-s1" id="nav-pi-class"><b>S1</b><em id="nav-pi-score">878</em></span>
              <span class="fm-ac-name" id="nav-car-name">DB12</span>
            </div>
          </div>
        </header>

        <!-- TAB: HOME -->
        <section class="fm-panel fm-home" data-panel="home">
          <div class="fm-hero-header">
            <div class="fm-eyebrow">NH-3 · DILLI–MANALI EXPRESSWAY · 6.0 KM</div>
            <h1 class="fm-hero-title">MANALI<br/><span>TOURER</span></h1>
            <p class="fm-hero-sub" id="home-event-summary">SPECIAL STAGE · MONSOON MIST · HIGH GRAPHICS</p>
          </div>

          <div class="fm-home-card">
            <div class="fm-hc-top">
              <div>
                <div class="fm-hc-make" id="home-car-make">ASTON MARTIN</div>
                <div class="fm-hc-name" id="home-car-name">2024 Aston Martin DB12</div>
              </div>
              <span class="pi-badge pi-s1" id="home-pi-badge"><b id="home-pi-class">S1</b><em id="home-pi-score">878</em></span>
            </div>
            <div class="fm-hc-meta" id="home-car-meta">671 HP · 1480 KG · 0–100 3.6 s · 250 km/h</div>

            <div class="fm-home-actions">
              <button class="fm-cta" id="drive-cta" disabled>LOADING…</button>
              <div class="fm-quick-row">
                <button class="fm-tile-btn" data-jump-tab="garage">CHANGE CAR</button>
                <button class="fm-tile-btn" data-jump-tab="event">EVENT &amp; WEATHER</button>
              </div>
            </div>
          </div>
        </section>

        <!-- TAB: GARAGE -->
        <section class="fm-panel fm-garage hidden" data-panel="garage">
          <div class="fm-section-label">SELECT VEHICLE · LIVE SHOWROOM</div>
          <div class="garage-list" id="garage-car-list">
            ${carCardsHtml}
          </div>

          <div class="garage-load-banner hidden" id="garage-load-banner">
            <div class="glb-row">
              <span id="garage-load-text">LOADING…</span>
            </div>
            <div class="glb-track"><div class="glb-fill" id="garage-load-fill"></div></div>
          </div>

          <div class="garage-spec-card">
            <div class="gsc-header">
              <div>
                <div class="gsc-name" id="gsc-name">2024 Aston Martin DB12</div>
                <div class="gsc-sub" id="gsc-sub">RWD · 4.0L V8 Twin-Turbo</div>
              </div>
            </div>

            <div class="gsc-stats-grid">
              <div><span>POWER</span><b id="gsc-hp">671 HP</b></div>
              <div><span>WEIGHT</span><b id="gsc-wt">1480 KG</b></div>
              <div><span>0–100</span><b id="gsc-0100">3.6 s</b></div>
              <div><span>TOP SPD</span><b id="gsc-top">250 km/h</b></div>
            </div>

            <div class="gsc-bars">
              <div class="gsc-bar-row"><span>SPEED</span><div class="gsc-track"><div class="gsc-fill" id="bar-speed"></div></div><b id="val-speed">8.8</b></div>
              <div class="gsc-bar-row"><span>HANDLING</span><div class="gsc-track"><div class="gsc-fill" id="bar-handling"></div></div><b id="val-handling">8.4</b></div>
              <div class="gsc-bar-row"><span>ACCEL</span><div class="gsc-track"><div class="gsc-fill" id="bar-accel"></div></div><b id="val-accel">8.5</b></div>
              <div class="gsc-bar-row"><span>BRAKING</span><div class="gsc-track"><div class="gsc-fill" id="bar-braking"></div></div><b id="val-braking">8.6</b></div>
            </div>

            <div class="paint-picker">
              <div class="paint-header">
                <span>FACTORY &amp; CUSTOM PAINT</span>
                <b id="paint-name">Iridescent Green</b>
              </div>
              <div class="paint-swatches" id="paint-swatches"></div>
            </div>
          </div>
        </section>

        <!-- TAB: EVENT -->
        <section class="fm-panel fm-event hidden" data-panel="event">
          <div class="fm-section-label">EVENT &amp; CONDITIONS · NH-3 EXPRESSWAY</div>
          <div class="title-controls-panel">
            <div class="option-row">
              <span class="option-label">Mode</span>
              <div class="pill-group" id="mode-pills">
                <button class="pill-btn active" data-mode="stage">Special Stage</button>
                <button class="pill-btn" data-mode="tourer">Scenic Tourer</button>
              </div>
            </div>

            <div class="option-row">
              <span class="option-label">Weather &amp; Lighting</span>
              <div class="pill-group" id="weather-pills">
                <button class="pill-btn active" data-weather="monsoon">Monsoon</button>
                <button class="pill-btn" data-weather="morning">Morning</button>
                <button class="pill-btn" data-weather="golden">Golden</button>
                <button class="pill-btn" data-weather="snow">Snow</button>
                <button class="pill-btn" data-weather="night">Night</button>
              </div>
            </div>

            <div class="option-row">
              <span class="option-label">Graphics Quality</span>
              <div class="pill-group" id="quality-pills">
                <button class="pill-btn" data-quality="low">Low</button>
                <button class="pill-btn" data-quality="medium">Medium</button>
                <button class="pill-btn active" data-quality="high">High</button>
              </div>
            </div>

            <button class="fm-cta" id="event-drive-cta" disabled>LOADING…</button>
          </div>
        </section>

        <!-- TAB: SHOWROOM (FORZAVISTA) -->
        <section class="fm-panel fm-showroom hidden" data-panel="showroom">
          <div class="fm-sr-bottom">
            <div class="orbit-view-bar" id="orbit-view-pills">
              <span class="option-label">Camera</span>
              <button class="pill-btn active" data-view="auto">Orbit</button>
              <button class="pill-btn" data-view="side">Side</button>
              <button class="pill-btn" data-view="rear">Rear</button>
              <button class="pill-btn" data-view="rear34">Rear 3/4</button>
              <button class="pill-btn" data-view="front">Front</button>
              <button class="pill-btn" data-view="top">Top</button>
              <button class="pill-btn" id="wireframe-btn">Wire</button>
            </div>

            <div class="controls-cheat">
              <span><kbd>WASD</kbd> Drive</span>
              <span><kbd>SPACE</kbd> Handbrake</span>
              <span><kbd>C</kbd> Camera</span>
              <span><kbd>R</kbd> Reset</span>
              <span><kbd>L</kbd> Lights</span>
              <span><kbd>H</kbd> Horn</span>
              <span><kbd>M</kbd> Mute</span>
              <span><kbd>P</kbd> Debug</span>
              <span><kbd>Q/E</kbd> Tabs</span>
              <span><kbd>ESC</kbd> Menu</span>
            </div>

            <div class="credits-line">
              Cars: &ldquo;2024 Aston Martin DB12&rdquo; by
              <a href="https://sketchfab.com/ddiaz-design" target="_blank" rel="noreferrer">Ddiaz Design</a>
              (CC BY-NC-SA 4.0) &amp; &ldquo;Porsche 911 GT3 RS Weissach&rdquo; (modified for Manali Tourer, non-commercial fan project).
              Gas Station: &ldquo;Abandoned Gas Station&rdquo; by
              <a href="https://sketchfab.com/IdkCallMeJunia" target="_blank" rel="noreferrer">Mondels</a>
              (CC BY 4.0). Asphalt:
              <a href="https://polyhaven.com/a/asphalt_02" target="_blank" rel="noreferrer">Poly Haven</a> (CC0).
            </div>
          </div>
        </section>
      </div>

      <!-- IN-GAME HUD -->
      <div class="hud-driving hidden" id="hud-driving">
        <div class="hud-timer-box">
          <div class="timer-label" id="timer-label">STAGE TIMER</div>
          <div class="timer-value" id="timer-val">00:00.00</div>
          <div class="zone-line" id="zone-label">MONSOON FOREST · 0.0 KM</div>
          <div class="stage-progress">
            <div class="stage-progress-fill" id="prog-fill"></div>
            <div class="stage-tick" style="left:33.3%"></div>
            <div class="stage-tick" style="left:50%"></div>
            <div class="stage-tick" style="left:70.8%"></div>
            <div class="stage-tick" style="left:83.3%"></div>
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
          <button class="hud-pill" id="tc-pill">TC ON</button>
          <button class="hud-pill" id="cam-pill">CHASE</button>
          <button class="hud-pill" id="mute-pill">SFX ON</button>
        </div>

        <div class="hud-alerts">
          <div class="launch-badge hidden" id="launch-badge">LAUNCH</div>
          <div class="drift-badge hidden" id="drift-badge">DRIFT 0m</div>
          <div class="surface-badge" id="surface-badge">WET TARMAC</div>
          <div class="minimap-wrap">
            <canvas id="minimap-canvas" width="296" height="296"></canvas>
          </div>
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
            <span id="boost-label">TURBO</span>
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

      <!-- FORZA-STYLE LOADING SCREEN -->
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
          <div class="ls-sub">NH-3 · MANALI MOUNTAIN STAGE · 12.0 KM</div>

          <div class="ls-progress-panel">
            <div class="ls-top-row">
              <div class="ls-status-wrap">
                <div class="ls-spinner"></div>
                <span class="ls-status" id="ls-status">PREPARING EXPRESSWAY…</span>
              </div>
              <span class="ls-pct" id="ls-pct">0%</span>
            </div>
            <div class="ls-track">
              <div class="ls-fill" id="ls-fill"></div>
            </div>
            <div class="ls-chips">
              <span class="ls-chip" id="ls-chip-physics">RAPIER PHYSICS</span>
              <span class="ls-chip done">EXPRESSWAY ✓</span>
              <span class="ls-chip" id="ls-chip-car">CAR 0%</span>
              <span class="ls-chip" id="ls-chip-station">STATION 0%</span>
            </div>
          </div>

          <div class="ls-tip-bar" id="ls-tip">${LOADING_TIPS[0]}</div>

          <div class="ls-error hidden" id="ls-error">
            <div class="ls-error-msg" id="ls-error-msg">Unable to load assets.</div>
            <button class="fm-cta ls-retry-btn" id="ls-retry-btn">RETRY</button>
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
            <button class="fm-cta" id="btn-resume">RESUME</button>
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
          <span class="dbg-k">TURBO / NA</span><span class="dbg-v" id="dbg-boost">0.0 PSI</span>
          <span class="dbg-k">SPEED</span><span class="dbg-v" id="dbg-spd">0.0 KM/H</span>
          <span class="dbg-k">V_LONG / LAT</span><span class="dbg-v"><span id="dbg-vlong">0.0</span> / <span id="dbg-vlat">0.0</span> m/s</span>
          <span class="dbg-k">WHEEL STEER</span><span class="dbg-v" id="dbg-steer">0.0 deg</span>
          <span class="dbg-k">ENGINE F</span><span class="dbg-v" id="dbg-feng">0 N</span>
          <span class="dbg-k">TOTAL DRAG</span><span class="dbg-v" id="dbg-drag">0 N</span>
          <span class="dbg-k">AERO / ROLL</span><span class="dbg-v"><span id="dbg-aero">0</span> / <span id="dbg-roll">0</span> N</span>
          <span class="dbg-k">SLOPE F</span><span class="dbg-v" id="dbg-slope">0 N</span>
          <span class="dbg-k">SURFACE</span><span class="dbg-v" id="dbg-surf">wet_tarmac</span>
          <span class="dbg-k">COLLIDING</span><span class="dbg-v" id="dbg-col">NO</span>
          <span class="dbg-k">TC / YAW</span><span class="dbg-v" id="dbg-tc">ON</span>
          <span class="dbg-k">LAUNCH / ABS</span><span class="dbg-v" id="dbg-lc">IDLE</span>
          <span class="dbg-k">NAN GUARD</span><span class="dbg-v" id="dbg-nan">OK</span>
        </div>
      </div>
    `;

    // Query elements
    this.brandScreen = this.root.querySelector('#brand-screen')!;
    this.titleEl = this.root.querySelector('#title-overlay')!;
    this.drivingEl = this.root.querySelector('#hud-driving')!;
    this.pauseEl = this.root.querySelector('#pause-modal')!;
    this.finishEl = this.root.querySelector('#finish-modal')!;
    this.countdownEl = this.root.querySelector('#countdown-overlay')!;
    this.countdownNum = this.root.querySelector('#countdown-num')!;
    this.introSkipEl = this.root.querySelector('#intro-skip-overlay')!;

    this.navPiClass = this.root.querySelector('#nav-pi-class b')!;
    this.navPiScore = this.root.querySelector('#nav-pi-score')!;
    this.navCarName = this.root.querySelector('#nav-car-name')!;
    this.pbVal = this.root.querySelector('#pb-val')!;
    this.homeCarPiClass = this.root.querySelector('#home-pi-class')!;
    this.homeCarPiScore = this.root.querySelector('#home-pi-score')!;
    this.homeCarMake = this.root.querySelector('#home-car-make')!;
    this.homeCarName = this.root.querySelector('#home-car-name')!;
    this.homeCarMeta = this.root.querySelector('#home-car-meta')!;
    this.homeEventSummary = this.root.querySelector('#home-event-summary')!;
    this.driveCta = this.root.querySelector('#drive-cta')!;
    this.eventDriveCta = this.root.querySelector('#event-drive-cta')!;

    this.garageSpecName = this.root.querySelector('#gsc-name')!;
    this.garageSpecSub = this.root.querySelector('#gsc-sub')!;
    this.garageSpecHp = this.root.querySelector('#gsc-hp')!;
    this.garageSpecWt = this.root.querySelector('#gsc-wt')!;
    this.garageSpec0100 = this.root.querySelector('#gsc-0100')!;
    this.garageSpecTop = this.root.querySelector('#gsc-top')!;
    this.barSpeed = this.root.querySelector('#bar-speed')!;
    this.barHandling = this.root.querySelector('#bar-handling')!;
    this.barAccel = this.root.querySelector('#bar-accel')!;
    this.barBraking = this.root.querySelector('#bar-braking')!;
    this.valSpeed = this.root.querySelector('#val-speed')!;
    this.valHandling = this.root.querySelector('#val-handling')!;
    this.valAccel = this.root.querySelector('#val-accel')!;
    this.valBraking = this.root.querySelector('#val-braking')!;
    this.paintRow = this.root.querySelector('#paint-swatches')!;
    this.paintNameEl = this.root.querySelector('#paint-name')!;
    this.garageLoadBanner = this.root.querySelector('#garage-load-banner')!;
    this.garageLoadText = this.root.querySelector('#garage-load-text')!;
    this.garageLoadFill = this.root.querySelector('#garage-load-fill')!;

    this.timerLabel = this.root.querySelector('#timer-label')!;
    this.timerVal = this.root.querySelector('#timer-val')!;
    this.zoneLabel = this.root.querySelector('#zone-label')!;
    this.progFill = this.root.querySelector('#prog-fill')!;
    this.minimapCanvas = this.root.querySelector('#minimap-canvas')!;
    this.minimapCtx = this.minimapCanvas.getContext('2d')!;
    this.splitToast = this.root.querySelector('#split-toast')!;
    this.pnBanner = this.root.querySelector('#pn-banner')!;
    this.pnArrow = this.root.querySelector('#pn-arrow')!;
    this.pnLabel = this.root.querySelector('#pn-label')!;
    this.pnDist = this.root.querySelector('#pn-dist')!;
    this.pnMod = this.root.querySelector('#pn-mod')!;
    this.camPill = this.root.querySelector('#cam-pill')!;
    this.weatherPill = this.root.querySelector('#weather-pill')!;
    this.tcPill = this.root.querySelector('#tc-pill')!;
    this.mutePill = this.root.querySelector('#mute-pill')!;
    this.launchBadge = this.root.querySelector('#launch-badge')!;
    this.driftBadge = this.root.querySelector('#drift-badge')!;
    this.surfaceBadge = this.root.querySelector('#surface-badge')!;
    this.speedVal = this.root.querySelector('#speed-val')!;
    this.gearVal = this.root.querySelector('#gear-val')!;
    this.rpmFill = this.root.querySelector('#rpm-fill')!;
    this.boostLabel = this.root.querySelector('#boost-label')!;
    this.boostFill = this.root.querySelector('#boost-fill')!;
    this.boostVal = this.root.querySelector('#boost-val')!;

    this.loadingScreen = this.root.querySelector('#loading-screen')!;
    this.lsStatus = this.root.querySelector('#ls-status')!;
    this.lsPct = this.root.querySelector('#ls-pct')!;
    this.lsFill = this.root.querySelector('#ls-fill')!;
    this.lsRoadProgress = this.root.querySelector('#ls-road-progress')!;
    this.lsChipCar = this.root.querySelector('#ls-chip-car')!;
    this.lsChipStation = this.root.querySelector('#ls-chip-station')!;
    this.lsChipPhysics = this.root.querySelector('#ls-chip-physics')!;
    this.lsTip = this.root.querySelector('#ls-tip')!;
    this.lsError = this.root.querySelector('#ls-error')!;
    this.lsErrorMsg = this.root.querySelector('#ls-error-msg')!;
    this.lsRetryBtn = this.root.querySelector('#ls-retry-btn')!;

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
      tc: this.root.querySelector('#dbg-tc')!,
      lc: this.root.querySelector('#dbg-lc')!,
    };

    // Wire events
    this.brandScreen.addEventListener('click', () => this.cb.onDismissBrand());
    this.introSkipEl.addEventListener('click', () => this.cb.onSkipIntro());
    this.lsRetryBtn.addEventListener('click', () => window.location.reload());

    this.root.querySelectorAll('#fm-tabs .fm-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.setMenuTab((btn as HTMLElement).dataset.tab as MenuTab);
      });
    });

    this.root.querySelectorAll('[data-jump-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.setMenuTab((btn as HTMLElement).dataset.jumpTab as MenuTab);
      });
    });

    this.root.querySelector('#fm-active-car-chip')!.addEventListener('click', () => {
      this.setMenuTab('garage');
    });

    this.root.querySelectorAll('#garage-car-list .garage-car-card').forEach((btn) => {
      btn.addEventListener('click', () => {
        const carId = (btn as HTMLElement).dataset.car as CarId;
        this.cb.onSelectCar(carId);
      });
    });

    this.root.querySelectorAll('#mode-pills .pill-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.mode = (btn as HTMLElement).dataset.mode as GameMode;
        this.root.querySelectorAll('#mode-pills .pill-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.syncEventSummary();
        this.syncDriveCtas();
      });
    });

    this.root.querySelectorAll('#weather-pills .pill-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.weather = (btn as HTMLElement).dataset.weather as WeatherPreset;
        this.syncWeatherButtons();
        this.syncEventSummary();
        this.cb.onWeatherChange(this.weather);
      });
    });

    this.root.querySelectorAll('#quality-pills .pill-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.quality = (btn as HTMLElement).dataset.quality as QualityPreset;
        this.root.querySelectorAll('#quality-pills .pill-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.syncEventSummary();
        this.cb.onQualityChange(this.quality);
      });
    });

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

    const onStartClick = () => {
      if (!this.modelReady) return;
      this.cb.onStart(this.mode, this.weather, this.quality);
    };
    this.driveCta.addEventListener('click', onStartClick);
    this.eventDriveCta.addEventListener('click', onStartClick);

    this.camPill.addEventListener('click', () => this.cb.onCycleCamera());
    this.tcPill.addEventListener('click', () => this.cb.onToggleTc());
    this.mutePill.addEventListener('click', () => this.cb.onToggleMute());
    const weatherOrder: WeatherPreset[] = ['monsoon', 'morning', 'golden', 'snow', 'night'];
    this.weatherPill.addEventListener('click', () => {
      const idx = (weatherOrder.indexOf(this.weather) + 1) % weatherOrder.length;
      this.weather = weatherOrder[idx];
      this.syncWeatherButtons();
      this.syncEventSummary();
      this.cb.onWeatherChange(this.weather);
    });

    this.root.querySelector('#btn-resume')!.addEventListener('click', () => this.cb.onResume());
    this.root.querySelector('#btn-pause-restart')!.addEventListener('click', () => this.cb.onRestart());
    this.root.querySelector('#btn-pause-mode')!.addEventListener('click', () => this.cb.onSwitchMode());
    this.root.querySelector('#btn-pause-menu')!.addEventListener('click', () => this.cb.onMainMenu());

    this.setActiveCar(CAR_CATALOG.db12);
    this.syncEventSummary();
  }

  private syncDriveCtas(): void {
    const text = !this.modelReady
      ? 'LOADING…'
      : this.mode === 'stage'
        ? 'DRIVE NOW →'
        : 'FREE DRIVE →';
    this.driveCta.disabled = !this.modelReady;
    this.eventDriveCta.disabled = !this.modelReady;
    this.driveCta.textContent = text;
    this.eventDriveCta.textContent = text;
  }

  private syncEventSummary(): void {
    const modeLabel = this.mode === 'stage' ? 'SPECIAL STAGE' : 'SCENIC TOURER';
    this.homeEventSummary.textContent = `${modeLabel} · ${WEATHER_LABELS[this.weather].toUpperCase()} · ${QUALITY_LABELS[this.quality].toUpperCase()} GRAPHICS`;
  }

  private syncWeatherButtons(): void {
    this.root.querySelectorAll('#weather-pills .pill-btn').forEach((b) => {
      b.classList.toggle('active', (b as HTMLElement).dataset.weather === this.weather);
    });
    this.weatherPill.textContent = WEATHER_LABELS[this.weather];
  }

  private renderPaintSwatches(spec: CarSpec): void {
    const selectedIdx = this.selectedPaintByCar[spec.id] ?? 0;
    this.paintRow.innerHTML = spec.paints
      .map(
        (p, idx) =>
          `<button class="paint-swatch ${idx === selectedIdx ? 'active' : ''}" data-paint-idx="${idx}" title="${p.name}" style="background:${p.swatch}"></button>`
      )
      .join('');
    this.paintNameEl.textContent = spec.paints[selectedIdx]?.name ?? 'Factory';

    this.paintRow.querySelectorAll('.paint-swatch').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number((btn as HTMLElement).dataset.paintIdx);
        this.selectedPaintByCar[spec.id] = idx;
        this.paintRow.querySelectorAll('.paint-swatch').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        const paint = spec.paints[idx];
        this.paintNameEl.textContent = paint.name;
        this.cb.onSelectPaint(spec.id, paint.hex);
      });
    });
  }

  setMenuTab(tab: MenuTab): void {
    this.activeTab = tab;
    this.root.querySelectorAll('#fm-tabs .fm-tab').forEach((b) => {
      b.classList.toggle('active', (b as HTMLElement).dataset.tab === tab);
    });
    this.root.querySelectorAll('.fm-panel').forEach((p) => {
      p.classList.toggle('hidden', (p as HTMLElement).dataset.panel !== tab);
    });
  }

  cycleMenuTab(dir: 1 | -1): void {
    const order: MenuTab[] = ['home', 'garage', 'event', 'showroom'];
    const idx = (order.indexOf(this.activeTab) + dir + order.length) % order.length;
    this.setMenuTab(order[idx]);
  }

  setActiveCar(spec: CarSpec): void {
    this.activeCarId = spec.id;
    const piCls = spec.piClass === 'S2' ? 'pi-s2' : 'pi-s1';

    this.root.querySelectorAll('#garage-car-list .garage-car-card').forEach((btn) => {
      btn.classList.toggle('active', (btn as HTMLElement).dataset.car === spec.id);
    });

    const navBadge = this.root.querySelector('#nav-pi-class')!;
    navBadge.className = `pi-badge ${piCls}`;
    this.navPiClass.textContent = spec.piClass;
    this.navPiScore.textContent = `${spec.piScore}`;
    this.navCarName.textContent = spec.shortName;

    const homeBadge = this.root.querySelector('#home-pi-badge')!;
    homeBadge.className = `pi-badge ${piCls}`;
    this.homeCarPiClass.textContent = spec.piClass;
    this.homeCarPiScore.textContent = `${spec.piScore}`;
    this.homeCarMake.textContent = spec.make.toUpperCase();
    this.homeCarName.textContent = spec.name;
    this.homeCarMeta.textContent = `${spec.powerHp} HP · ${spec.weightKg} KG · 0–100 ${spec.zeroToHundred} · ${spec.topSpeedLabel}`;

    this.garageSpecName.textContent = spec.name;
    this.garageSpecSub.textContent = spec.drivetrain;
    this.garageSpecHp.textContent = `${spec.powerHp} HP`;
    this.garageSpecWt.textContent = `${spec.weightKg} KG`;
    this.garageSpec0100.textContent = spec.zeroToHundred;
    this.garageSpecTop.textContent = spec.topSpeedLabel;

    this.barSpeed.style.width = `${spec.stats.speed * 10}%`;
    this.barHandling.style.width = `${spec.stats.handling * 10}%`;
    this.barAccel.style.width = `${spec.stats.accel * 10}%`;
    this.barBraking.style.width = `${spec.stats.braking * 10}%`;
    this.valSpeed.textContent = spec.stats.speed.toFixed(1);
    this.valHandling.textContent = spec.stats.handling.toFixed(1);
    this.valAccel.textContent = spec.stats.accel.toFixed(1);
    this.valBraking.textContent = spec.stats.braking.toFixed(1);

    this.renderPaintSwatches(spec);
  }

  setCarLoading(label: string | null, pct = 0): void {
    if (!label) {
      this.garageLoadBanner.classList.add('hidden');
      return;
    }
    this.garageLoadBanner.classList.remove('hidden');
    this.garageLoadText.textContent = `${label} ${Math.round(pct)}%`;
    this.garageLoadFill.style.width = `${Math.max(4, Math.min(100, pct))}%`;
  }

  hideBrandScreen(): void {
    if (this.brandDismissed) return;
    this.brandDismissed = true;
    this.brandScreen.classList.add('fade-out');
    window.setTimeout(() => {
      this.brandScreen.classList.add('hidden');
    }, 520);
  }

  tickLoadingTips(dt: number): void {
    if (this.modelReady) return;
    this.tipTimer += dt;
    if (this.tipTimer >= 3.6) {
      this.tipTimer = 0;
      this.tipIdx = (this.tipIdx + 1) % LOADING_TIPS.length;
      this.lsTip.textContent = LOADING_TIPS[this.tipIdx];
    }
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

  setLoadingStatus(overallPct: number, carPct: number, stationPct: number, physicsReady: boolean): void {
    const p = Math.max(0, Math.min(100, Math.round(overallPct)));
    const cp = Math.max(0, Math.min(100, Math.round(carPct)));
    const sp = Math.max(0, Math.min(100, Math.round(stationPct)));

    this.lsPct.textContent = `${p}%`;
    this.lsFill.style.width = `${p}%`;
    this.lsRoadProgress.style.strokeDashoffset = `${100 - p}`;

    this.lsChipPhysics.textContent = physicsReady ? 'RAPIER ✓' : 'RAPIER…';
    this.lsChipPhysics.classList.toggle('done', physicsReady);
    this.lsChipCar.textContent = cp >= 100 ? 'DB12 ✓' : `DB12 ${cp}%`;
    this.lsChipCar.classList.toggle('done', cp >= 100);
    this.lsChipStation.textContent = sp >= 100 ? 'STATION ✓' : `STATION ${sp}%`;
    this.lsChipStation.classList.toggle('done', sp >= 100);

    if (p >= 100) {
      this.lsStatus.textContent = 'READY · 12.0 KM MANALI STAGE';
    } else if (!physicsReady) {
      this.lsStatus.textContent = 'INITIALIZING RAPIER VEHICLE PHYSICS…';
    } else if (cp < 100 && sp < 100) {
      this.lsStatus.textContent = 'STREAMING DB12 & MANALI FUEL STATION…';
    } else if (cp < 100) {
      this.lsStatus.textContent = 'PREPARING 2024 ASTON MARTIN DB12…';
    } else {
      this.lsStatus.textContent = 'BUILDING MANALI FUEL STATION…';
    }
  }

  setModelReady(): void {
    this.modelReady = true;
    this.setLoadingStatus(100, 100, 100, true);
    this.syncDriveCtas();
    window.setTimeout(() => {
      this.loadingScreen.classList.add('fade-out');
      window.setTimeout(() => {
        this.loadingScreen.classList.add('hidden');
      }, 560);
    }, 240);
  }

  setLoadingError(message: string): void {
    this.modelReady = false;
    this.hideBrandScreen();
    this.loadingScreen.classList.remove('hidden', 'fade-out');
    this.lsStatus.textContent = 'ASSET LOAD FAILED';
    this.lsPct.textContent = 'ERR';
    this.lsErrorMsg.textContent = message;
    this.lsError.classList.remove('hidden');
    this.syncDriveCtas();
  }

  setPersonalBest(pb: StageRecord | null): void {
    this.pbVal.textContent = pb ? `${formatTime(pb.totalTime)}` : '--:--.--';
  }

  setState(state: GameState, mode: GameMode): void {
    this.mode = mode;
    this.titleEl.classList.toggle('hidden', state !== 'title');
    this.drivingEl.classList.toggle(
      'hidden',
      state === 'brand' || state === 'title' || state === 'intro' || state === 'finished'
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

  setTcEnabled(enabled: boolean): void {
    this.tcPill.textContent = enabled ? 'TC ON' : 'TC OFF';
    this.tcPill.classList.toggle('off', !enabled);
    if (!enabled) this.tcPill.classList.remove('intervene');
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
    v.boost.textContent =
      CAR_CATALOG[this.activeCarId].maxBoostPsi > 0
        ? `${stats.boostPsi.toFixed(1)} PSI`
        : 'NA 9K';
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
    v.tc.textContent = stats.tcEnabled ? (stats.tcActive ? 'ON · ACTIVE' : 'ON') : 'OFF';
    v.tc.classList.toggle('dbg-warn', stats.tcActive || !stats.tcEnabled);
    v.lc.textContent = `${stats.launchState.toUpperCase()}${stats.absActive ? ' · ABS' : ''}`;
    v.lc.classList.toggle('dbg-warn', stats.launchState === 'armed' || stats.absActive);
    v.nan.textContent = stats.nanGuardTriggered ? 'TRIPPED' : 'OK';
    v.nan.classList.toggle('dbg-warn', stats.nanGuardTriggered);
  }

  showSplitToast(text: string, tone: 'fast' | 'slow' | 'info'): void {
    this.splitToast.textContent = text;
    this.splitToast.className = `split-toast ${tone}`;
    this.splitTimer = 3.2;
  }

  showFinishCard(record: StageRecord, isNewPb: boolean, pb: StageRecord | null): void {
    const carLabel = record.carId ? CAR_CATALOG[record.carId].shortName : CAR_CATALOG[this.activeCarId].shortName;
    const inner = this.root.querySelector('#finish-card-inner')!;
    inner.innerHTML = `
      <div class="tc-header">
        <div class="tc-title">STAGE TIME CARD</div>
        ${isNewPb ? '<span class="pb-badge">NEW PB!</span>' : ''}
      </div>
      <div class="tc-total">${formatTime(record.totalTime)}</div>
      <div class="tc-grid">
        <div class="tc-stat">
          <div class="tc-stat-label">1 · Monsoon Forest</div>
          <div class="tc-stat-val">${formatTime(record.sectors[0] ?? 0)}</div>
        </div>
        <div class="tc-stat">
          <div class="tc-stat-label">2 · Village &amp; Beas</div>
          <div class="tc-stat-val">${formatTime((record.sectors[1] ?? 0) - (record.sectors[0] ?? 0))}</div>
        </div>
        <div class="tc-stat">
          <div class="tc-stat-label">3 · Hairpin Climb</div>
          <div class="tc-stat-val">${formatTime((record.sectors[2] ?? 0) - (record.sectors[1] ?? 0))}</div>
        </div>
        <div class="tc-stat">
          <div class="tc-stat-label">4 · Atal Tunnel</div>
          <div class="tc-stat-val">${formatTime((record.sectors[3] ?? 0) - (record.sectors[2] ?? 0))}</div>
        </div>
        <div class="tc-stat">
          <div class="tc-stat-label">5 · Snow Sunrise</div>
          <div class="tc-stat-val">${formatTime((record.sectors[4] ?? record.totalTime) - (record.sectors[3] ?? 0))}</div>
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
          <div class="tc-stat-label">Vehicle</div>
          <div class="tc-stat-val">${carLabel}</div>
        </div>
        <div class="tc-stat">
          <div class="tc-stat-label">Weather</div>
          <div class="tc-stat-val">${WEATHER_LABELS[record.weather]}</div>
        </div>
      </div>
      <div class="tc-actions">
        <button class="fm-cta" id="fin-again">DRIVE AGAIN</button>
        <button class="tc-btn-secondary" id="fin-tourer">SCENIC TOURER</button>
        <button class="tc-btn-secondary" id="fin-menu">MAIN MENU</button>
      </div>
    `;

    inner.querySelector('#fin-again')!.addEventListener('click', () => this.cb.onRestart());
    inner.querySelector('#fin-tourer')!.addEventListener('click', () => this.cb.onSwitchMode());
    inner.querySelector('#fin-menu')!.addEventListener('click', () => this.cb.onMainMenu());
  }

  private drawMinimap(track: TrackSpline, carX: number, carZ: number, carYaw: number, carS: number): void {
    const ctx = this.minimapCtx;
    const size = this.minimapCanvas.width;
    const half = size * 0.5;
    const radius = half - 10;
    const mapRangeM = 340;
    const scale = radius / mapRangeM;
    // Rotate map so car heading points straight UP
    const cosY = Math.cos(carYaw);
    const sinY = Math.sin(carYaw);

    ctx.clearRect(0, 0, size, size);
    ctx.save();
    ctx.beginPath();
    ctx.arc(half, half, half - 2, 0, Math.PI * 2);
    ctx.clip();

    // Subtle radar rings & crosshair
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.10)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(half, half, radius * 0.5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(half - radius, half);
    ctx.lineTo(half + radius, half);
    ctx.moveTo(half, half - radius);
    ctx.lineTo(half, half + radius);
    ctx.stroke();

    // Draw road window around current car s (±450 m, zero heap allocation)
    const centerIdx = Math.max(0, Math.min(track.samples.length - 1, Math.round((carS + 20) / 2)));
    const lo = Math.max(0, centerIdx - 230);
    const hi = Math.min(track.samples.length - 1, centerIdx + 230);

    // Dark outline behind white road ribbon
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    let started = false;
    for (let i = lo; i <= hi; i += 2) {
      const p = track.samples[i].pos;
      const dx = p.x - carX;
      const dz = p.z - carZ;
      const rx = -(dx * cosY - dz * sinY) * scale;
      const ry = -(dx * sinY + dz * cosY) * scale;
      if (!started) {
        ctx.moveTo(half + rx, half + ry);
        started = true;
      } else {
        ctx.lineTo(half + rx, half + ry);
      }
    }
    ctx.strokeStyle = 'rgba(10, 14, 18, 0.8)';
    ctx.lineWidth = 15;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(244, 246, 248, 0.94)';
    ctx.lineWidth = 10;
    ctx.stroke();

    // Highlight zone checkpoint dots on the road
    for (let z = 0; z < track.zoneCheckpoints.length; z++) {
      const cp = track.zoneCheckpoints[z];
      if (Math.abs(cp.endS - carS) > mapRangeM * 1.15) continue;
      const sPt = track.getSampleAtS(cp.endS).pos;
      const dx = sPt.x - carX;
      const dz = sPt.z - carZ;
      const rx = -(dx * cosY - dz * sinY) * scale;
      const ry = -(dx * sinY + dz * cosY) * scale;
      ctx.fillStyle = z === 4 ? '#ef3b32' : '#f2b705';
      ctx.beginPath();
      ctx.arc(half + rx, half + ry, 7, 0, Math.PI * 2);
      ctx.fill();
    }

    // North marker orbiting rim (world +Z direction)
    const northX = sinY * (radius - 12);
    const northY = -cosY * (radius - 12);
    ctx.fillStyle = '#0e1318';
    ctx.beginPath();
    ctx.arc(half + northX, half + northY, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#f5f7fa';
    ctx.font = '800 17px "Barlow Condensed", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', half + northX, half + northY + 1);

    // Player chevron arrow centered
    ctx.fillStyle = '#ff4b32';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(half, half - 14);
    ctx.lineTo(half + 10, half + 11);
    ctx.lineTo(half, half + 5);
    ctx.lineTo(half - 10, half + 11);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.restore();
  }

  update(
    dt: number,
    tel: VehicleTelemetry,
    elapsedSec: number,
    activeNote: PaceNote | null,
    noteDistM: number,
    track?: TrackSpline,
    carX = 0,
    carZ = 0
  ): void {
    this.timerVal.textContent = formatTime(elapsedSec);
    this.progFill.style.width = `${(tel.progress * 100).toFixed(1)}%`;
    const zName = ZONE_META[tel.zone]?.name ?? 'MONSOON FOREST';
    const km = Math.max(0, tel.s / 1000).toFixed(1);
    this.zoneLabel.textContent = `${zName} · ${km} KM`;
    if (track) {
      this.drawMinimap(track, carX, carZ, tel.yaw, tel.s);
    }

    if (this.splitTimer > 0) {
      this.splitTimer -= dt;
      if (this.splitTimer <= 0) {
        this.splitToast.classList.add('hidden');
      }
    }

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

    this.speedVal.textContent = `${Math.round(tel.speedKmh)}`;
    this.gearVal.textContent = tel.gear === -1 ? 'R' : `${tel.gear}`;
    const rpmPct = Math.max(4, Math.min(100, (tel.rpm / tel.redlineRpm) * 100));
    this.rpmFill.style.width = `${rpmPct.toFixed(1)}%`;

    if (tel.maxBoostPsi > 0) {
      this.boostLabel.textContent = 'TURBO';
      const boostPct = Math.max(0, Math.min(100, (tel.boostPsi / tel.maxBoostPsi) * 100));
      this.boostFill.style.width = `${boostPct.toFixed(1)}%`;
      this.boostVal.textContent = `${tel.boostPsi.toFixed(0)} PSI`;
    } else {
      this.boostLabel.textContent = 'NA RPM';
      this.boostFill.style.width = `${rpmPct.toFixed(1)}%`;
      this.boostVal.textContent = `${(tel.rpm / 1000).toFixed(1)}K`;
    }

    if (tel.launchState === 'armed') {
      this.launchBadge.textContent = 'LAUNCH';
      this.launchBadge.className = 'launch-badge armed';
    } else if (tel.launchState === 'launching') {
      this.launchBadge.textContent = 'LAUNCH!';
      this.launchBadge.className = 'launch-badge launching';
    } else {
      this.launchBadge.classList.add('hidden');
    }

    this.tcPill.textContent = tel.tcEnabled ? 'TC ON' : 'TC OFF';
    this.tcPill.classList.toggle('off', !tel.tcEnabled);
    this.tcPill.classList.toggle('intervene', tel.tcActive || tel.absActive);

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
