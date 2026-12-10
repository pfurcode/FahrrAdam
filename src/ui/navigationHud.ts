import type {
  NavigationHudState,
  NavigationSourceMode,
  UpcomingSurfaceAlert,
} from '../navigation/types';
import type {
  SurfaceCategory,
  TravelMode,
  TurnInstruction,
  TurnManeuver,
} from '../types';
import { escapeHtml, formatDistance, formatDuration } from '../utils/html';
import { iconSvg } from './icons';

export interface NavigationHudCallbacks {
  onExit: () => void;
  onToggleVoice: () => void;
  onToggleCameraMode: () => void;
  onRecenter: () => void;
  onToggleSourceMode: (mode: NavigationSourceMode) => void;
  onToggleSimPlay: () => void;
  onCycleSimSpeed: () => void;
  onStepPrev: () => void;
  onStepNext: () => void;
  onSelectCue: (cueIndex: number) => void;
  onRecalculateFromGps: () => void;
}

const SURFACE_BADGE_LABELS: Record<SurfaceCategory, string> = {
  smooth: 'Smooth',
  paving_stones: 'Pavers',
  cobblestone: 'Cobble',
  unpaved: 'Unpaved',
  unknown: 'Untagged',
};

/**
 * Returns a crisp, bold, high-contrast inline SVG icon for a turn maneuver.
 */
export function getManeuverSvg(
  maneuver: TurnManeuver,
  exitNumber?: number,
): string {
  const open =
    '<svg aria-hidden="true" focusable="false" viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round">';
  const close = '</svg>';

  switch (maneuver) {
    case 'continue':
      return `${open}<path d="M24 41V10"/><path d="M14 20L24 9L34 20"/>${close}`;

    case 'turn-left':
      return `${open}<path d="M31 41V22C31 19.8 29.2 18 27 18H10"/><path d="M19 9L9 18L19 27"/>${close}`;

    case 'slight-left':
      return `${open}<path d="M29 41V27C29 24.5 28 22.1 26.2 20.3L14 9"/><path d="M13 21V9H25"/>${close}`;

    case 'sharp-left':
      return `${open}<path d="M33 41V15C33 11.5 28.8 9.8 26.3 12.2L11 28"/><path d="M11 16V28H23"/>${close}`;

    case 'turn-right':
      return `${open}<path d="M17 41V22C17 19.8 18.8 18 21 18H38"/><path d="M29 9L39 18L29 27"/>${close}`;

    case 'slight-right':
      return `${open}<path d="M19 41V27C19 24.5 20 22.1 21.8 20.3L34 9"/><path d="M35 21V9H23"/>${close}`;

    case 'sharp-right':
      return `${open}<path d="M15 41V15C15 11.5 19.2 9.8 21.7 12.2L37 28"/><path d="M37 16V28H25"/>${close}`;

    case 'keep-left':
      return `${open}<path d="M24 41V24L35 13" opacity="0.38"/><path d="M24 41V26C24 23.6 23.1 21.3 21.4 19.6L13 11"/><path d="M13 22V11H24"/>${close}`;

    case 'keep-right':
      return `${open}<path d="M24 41V24L13 13" opacity="0.38"/><path d="M24 41V26C24 23.6 24.9 21.3 26.6 19.6L35 11"/><path d="M35 22V11H24"/>${close}`;

    case 'u-turn':
      return `${open}<path d="M33 41V19C33 13.5 28.5 9 23 9C17.5 9 13 13.5 13 19V34"/><path d="M6 27L13 35L20 27"/>${close}`;

    case 'roundabout': {
      const hasExit =
        typeof exitNumber === 'number' &&
        Number.isFinite(exitNumber) &&
        exitNumber > 0;
      const exitText = hasExit
        ? `<text x="24" y="25.5" text-anchor="middle" dominant-baseline="central" fill="currentColor" stroke="none" font-size="13" font-weight="800" font-family="system-ui, sans-serif">${Math.round(exitNumber)}</text>`
        : '';
      return `${open}<circle cx="24" cy="24" r="10"/><path d="M24 42V34"/><path d="M31 17L39 9"/><path d="M31 9H39V17"/>${exitText}${close}`;
    }

    case 'arrive':
      return `${open}<path d="M13 41V9"/><path d="M13 10H36L31 18L36 26H13" fill="currentColor" fill-opacity="0.2"/><rect x="15" y="12" width="6" height="6" fill="currentColor" stroke="none"/><rect x="27" y="12" width="6" height="6" fill="currentColor" stroke="none"/><rect x="21" y="18" width="6" height="6" fill="currentColor" stroke="none"/>${close}`;
  }
}

/**
 * Formats a distance in meters for large HUD display.
 * - `< 1000m`: rounded to nearest 5m if > 50m, else nearest 1m.
 * - `>= 1000m` (including values that round up to 1000m): formatted in km with 1 decimal place.
 */
export function formatHudDistance(meters: number): {
  value: string;
  unit: string;
} {
  if (!Number.isFinite(meters) || meters <= 0) {
    return { value: '0', unit: 'm' };
  }

  if (meters < 1000) {
    const rounded =
      meters > 50 ? Math.round(meters / 5) * 5 : Math.round(meters);
    if (rounded < 1000) {
      return { value: String(rounded), unit: 'm' };
    }
    return { value: (rounded / 1000).toFixed(1), unit: 'km' };
  }

  const km = meters / 1000;
  return {
    value: km >= 100 ? String(Math.round(km)) : km.toFixed(1),
    unit: 'km',
  };
}

/**
 * Formats a timestamp in milliseconds as 24-hour local HH:MM (e.g. "18:42").
 */
export function formatEtaClock(timestampMs: number): string {
  if (!Number.isFinite(timestampMs)) return '--:--';
  const date = new Date(timestampMs);
  if (Number.isNaN(date.getTime())) return '--:--';
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function formatCompactMeters(meters: number): string {
  const { value, unit } = formatHudDistance(meters);
  return `${value} ${unit}`;
}

/**
 * Formats an upcoming rough-surface alert into a concise HUD label and semantic tone.
 */
export function formatSurfaceAlertText(alert: UpcomingSurfaceAlert): {
  label: string;
  tone: 'bad' | 'warn';
} {
  const dist = formatCompactMeters(alert.distanceMeters);
  const len = formatCompactMeters(alert.lengthMeters);

  switch (alert.category) {
    case 'cobblestone':
      return { label: `Cobblestones in ${dist} · ${len}`, tone: 'bad' };
    case 'unpaved':
      return { label: `Unpaved path in ${dist} · ${len}`, tone: 'warn' };
    case 'paving_stones':
      return { label: `Paving stones in ${dist} · ${len}`, tone: 'warn' };
    default:
      return { label: `Rough surface in ${dist} · ${len}`, tone: 'warn' };
  }
}

/**
 * Formats an upcoming traffic light alert into a concise HUD label.
 */
export function formatTrafficLightAlertText(meters: number): string {
  return `Traffic light in ${formatCompactMeters(meters)}`;
}

/**
 * Formats the remaining traffic lights count for the bottom telemetry bar.
 */
export function formatRemainingLightsLabel(count: number): string {
  const safe = Number.isFinite(count) ? Math.max(0, Math.round(count)) : 0;
  return safe === 1 ? '1 light left' : `${safe} lights left`;
}

/**
 * Formats live rider speed (km/h for bike, min:sec /km pace for walking).
 */
export function formatLiveSpeed(
  speedKmh: number | null,
  travelMode: TravelMode,
  sourceMode: NavigationSourceMode,
): string {
  if (speedKmh !== null && Number.isFinite(speedKmh)) {
    if (travelMode === 'walk') {
      if (speedKmh >= 1.5) {
        const totalSecPerKm = Math.round(3600 / speedKmh);
        const mins = Math.floor(totalSecPerKm / 60);
        const secs = String(totalSecPerKm % 60).padStart(2, '0');
        return `${mins}:${secs} /km`;
      }
      if (speedKmh >= 0.5) {
        return `${speedKmh.toFixed(1)} km/h`;
      }
    } else if (speedKmh >= 1) {
      return `${speedKmh.toFixed(1)} km/h`;
    }
  }
  return sourceMode === 'simulate' ? 'Preview' : 'GPS';
}

export interface NavigationModeCopy {
  endLabel: string;
  endAriaLabel: string;
  playLabel: string;
  pauseLabel: string;
  fallbackLabel: string;
  progressLabel: string;
  modeBadge: string;
}

export function getNavigationModeCopy(
  travelMode: TravelMode,
): NavigationModeCopy {
  if (travelMode === 'walk') {
    return {
      endLabel: 'End Walk',
      endAriaLabel: 'End walk navigation',
      playLabel: 'Play walk preview',
      pauseLabel: 'Pause walk preview',
      fallbackLabel: 'Try Walk Preview',
      progressLabel: 'Walk progress',
      modeBadge: 'Walk',
    };
  }
  return {
    endLabel: 'End Ride',
    endAriaLabel: 'End ride navigation',
    playLabel: 'Play ride preview',
    pauseLabel: 'Pause ride preview',
    fallbackLabel: 'Try Ride Preview',
    progressLabel: 'Ride progress',
    modeBadge: 'Bike',
  };
}

interface HudDom {
  root: HTMLElement;
  maneuverCard: HTMLDivElement;
  maneuverIcon: HTMLDivElement;
  distanceVal: HTMLSpanElement;
  distanceUnit: HTMLSpanElement;
  maneuverText: HTMLHeadingElement;
  surfaceBadge: HTMLSpanElement;
  surfaceBadgeDot: HTMLSpanElement;
  surfaceBadgeText: HTMLSpanElement;
  btnStepPrev: HTMLButtonElement;
  btnStepNext: HTMLButtonElement;
  thenBar: HTMLDivElement;
  thenIcon: HTMLSpanElement;
  thenText: HTMLSpanElement;
  thenDist: HTMLSpanElement;
  alertStrip: HTMLDivElement;
  surfaceAlertPill: HTMLDivElement;
  surfaceAlertText: HTMLSpanElement;
  signalAlertPill: HTMLDivElement;
  signalAlertText: HTMLSpanElement;
  offRouteBanner: HTMLDivElement;
  offRouteText: HTMLSpanElement;
  btnRecalc: HTMLButtonElement;
  gpsBanner: HTMLDivElement;
  gpsText: HTMLSpanElement;
  btnGpsFallback: HTMLButtonElement;
  btnRecenter: HTMLButtonElement;
  btnCamera: HTMLButtonElement;
  btnCameraIcon: HTMLSpanElement;
  btnCameraLabel: HTMLSpanElement;
  btnVoice: HTMLButtonElement;
  btnVoiceIcon: HTMLSpanElement;
  stepsDrawer: HTMLDivElement;
  stepsList: HTMLOListElement;
  btnStepsClose: HTMLButtonElement;
  progress: HTMLProgressElement;
  telemetryTime: HTMLSpanElement;
  telemetryEta: HTMLSpanElement;
  telemetryDist: HTMLSpanElement;
  telemetryLights: HTMLSpanElement;
  telemetryLightsText: HTMLSpanElement;
  telemetrySpeed: HTMLSpanElement;
  wakelock: HTMLSpanElement;
  btnModeGps: HTMLButtonElement;
  btnModeSim: HTMLButtonElement;
  simControls: HTMLDivElement;
  btnSimPlay: HTMLButtonElement;
  btnSimSpeed: HTMLButtonElement;
  btnSteps: HTMLButtonElement;
  stepsCount: HTMLSpanElement;
  btnEnd: HTMLButtonElement;
}

export class NavigationHud {
  private host: HTMLElement;
  private callbacks: NavigationHudCallbacks;
  private dom: HudDom;
  private stepsOpen = false;
  private lastManeuverKey = '';
  private lastThenKey = '';
  private lastCameraHeadingUp: boolean | null = null;
  private lastVoiceEnabled: boolean | null = null;
  private lastSimPlaying: boolean | null = null;
  private lastTravelMode: TravelMode | null = null;
  private lastCuesRef: TurnInstruction[] | null = null;
  private lastActiveCueIndex = -1;
  private stepItemEls: Array<{ li: HTMLLIElement; btn: HTMLButtonElement }> = [];

  constructor(host: HTMLElement, callbacks: NavigationHudCallbacks) {
    this.host = host;
    this.callbacks = callbacks;
    this.dom = this.createDom();
    this.host.append(this.dom.root);
  }

  public render(state: NavigationHudState): void {
    const { dom } = this;

    if (!state.active) {
      dom.root.hidden = true;
      if (this.stepsOpen) {
        this.setStepsOpen(false);
      }
      return;
    }

    dom.root.hidden = false;
    const snap = state.snapshot;
    const travelMode: TravelMode =
      state.travelMode ?? snap?.travelMode ?? 'bike';
    const modeCopy = getNavigationModeCopy(travelMode);

    if (this.lastTravelMode !== travelMode) {
      this.lastTravelMode = travelMode;
      dom.root.dataset.travelMode = travelMode;
      dom.progress.setAttribute('aria-label', modeCopy.progressLabel);
      dom.btnGpsFallback.textContent = modeCopy.fallbackLabel;
      dom.btnEnd.textContent = modeCopy.endLabel;
      dom.btnEnd.setAttribute('aria-label', modeCopy.endAriaLabel);
    }

    if (snap) {
      // Primary maneuver card
      dom.maneuverCard.classList.toggle('is-arrived', snap.arrived);

      const primaryKey = `${snap.currentCue.maneuver}:${snap.currentCue.exitNumber ?? ''}`;
      if (primaryKey !== this.lastManeuverKey) {
        this.lastManeuverKey = primaryKey;
        dom.maneuverIcon.innerHTML = getManeuverSvg(
          snap.currentCue.maneuver,
          snap.currentCue.exitNumber,
        );
      }

      const dist = formatHudDistance(snap.distanceToNextTurnMeters);
      dom.distanceVal.textContent = dist.value;
      dom.distanceUnit.textContent = dist.unit;
      dom.maneuverText.textContent = snap.currentCue.text;

      // Current surface quality pill
      dom.surfaceBadge.className = `nav-surface-badge nav-surface-badge--${snap.currentSurface}`;
      dom.surfaceBadgeDot.className = `nav-surface-dot nav-surface-dot--${snap.currentSurface} surface-bar-seg--${snap.currentSurface}`;
      dom.surfaceBadgeText.textContent =
        SURFACE_BADGE_LABELS[snap.currentSurface] ?? 'Untagged';

      // Step preview buttons
      dom.btnStepPrev.disabled = snap.currentCueIndex <= 0;
      dom.btnStepNext.disabled = snap.currentCueIndex >= snap.cues.length - 1;

      // Seamless attached "Then" shelf
      if (snap.followingCue && !snap.arrived) {
        dom.thenBar.hidden = false;
        const thenKey = `${snap.followingCue.maneuver}:${snap.followingCue.exitNumber ?? ''}`;
        if (thenKey !== this.lastThenKey) {
          this.lastThenKey = thenKey;
          dom.thenIcon.innerHTML = getManeuverSvg(
            snap.followingCue.maneuver,
            snap.followingCue.exitNumber,
          );
        }
        dom.thenText.textContent = `Then: ${snap.followingCue.text}`;
        if (
          snap.distanceToFollowingTurnMeters !== null &&
          snap.distanceToFollowingTurnMeters > 0
        ) {
          dom.thenDist.hidden = false;
          dom.thenDist.textContent = formatCompactMeters(
            snap.distanceToFollowingTurnMeters,
          );
        } else {
          dom.thenDist.hidden = true;
        }
      } else {
        dom.thenBar.hidden = true;
      }

      // High-visibility hazard & signal pills
      const hasSurfaceAlert = snap.upcomingSurfaceAlert !== null;
      const hasSignalAlert = snap.upcomingTrafficLightMeters !== null;
      dom.alertStrip.hidden = !hasSurfaceAlert && !hasSignalAlert;

      if (snap.upcomingSurfaceAlert) {
        const formatted = formatSurfaceAlertText(snap.upcomingSurfaceAlert);
        dom.surfaceAlertPill.hidden = false;
        dom.surfaceAlertPill.className = `nav-alert-pill nav-alert-pill--${formatted.tone}`;
        dom.surfaceAlertText.textContent = formatted.label;
      } else {
        dom.surfaceAlertPill.hidden = true;
      }

      if (snap.upcomingTrafficLightMeters !== null) {
        dom.signalAlertPill.hidden = false;
        dom.signalAlertText.textContent = formatTrafficLightAlertText(
          snap.upcomingTrafficLightMeters,
        );
      } else {
        dom.signalAlertPill.hidden = true;
      }

      // Off-route banner (role="alert")
      if (snap.offRoute) {
        dom.offRouteBanner.hidden = false;
        dom.offRouteText.textContent = `Off route · ${formatDistance(snap.crossTrackErrorMeters)}`;
        dom.btnRecalc.disabled = state.recalculating;
        dom.btnRecalc.textContent = state.recalculating
          ? 'Recalculating…'
          : 'Recalculate';
      } else {
        dom.offRouteBanner.hidden = true;
      }

      // Progress bar & 3-column cockpit telemetry
      const pct = Math.max(0, Math.min(100, snap.progressFraction * 100));
      dom.progress.value = Math.round(pct * 10) / 10;

      dom.telemetryTime.classList.toggle('is-arrived', snap.arrived);
      dom.telemetryTime.textContent = snap.arrived
        ? 'Arrived'
        : formatDuration(snap.remainingDurationSeconds);
      dom.telemetryDist.textContent = formatDistance(snap.remainingDistanceMeters);
      dom.telemetryEta.textContent = `ETA ${formatEtaClock(snap.etaTimestampMs)}`;

      dom.telemetrySpeed.textContent = formatLiveSpeed(
        snap.speedKmh,
        travelMode,
        state.sourceMode,
      );

      if (!snap.arrived && snap.remainingTrafficLightsCount > 0) {
        dom.telemetryLights.hidden = false;
        dom.telemetryLightsText.textContent = formatRemainingLightsLabel(
          snap.remainingTrafficLightsCount,
        );
      } else {
        dom.telemetryLights.hidden = true;
      }

      // Steps drawer list & compact badge count
      dom.stepsCount.textContent = String(snap.cues.length);
      this.syncStepsList(snap.cues, snap.currentCueIndex);
    }

    // GPS status pill
    const showGpsBanner =
      state.sourceMode === 'gps' &&
      (state.gpsStatus === 'locating' || state.gpsStatus === 'error');
    dom.gpsBanner.hidden = !showGpsBanner;
    if (showGpsBanner) {
      const isError = state.gpsStatus === 'error';
      dom.gpsBanner.classList.toggle('is-error', isError);
      dom.gpsBanner.setAttribute('role', isError ? 'alert' : 'status');
      dom.gpsText.textContent = isError
        ? state.gpsError || 'GPS location unavailable.'
        : 'Locating GPS signal…';
      dom.btnGpsFallback.hidden = !isError;
    } else {
      dom.gpsBanner.removeAttribute('role');
    }

    // Right-edge frosted glass controls
    dom.btnRecenter.hidden = state.followCamera;

    const isHeadingUp = state.cameraMode === 'heading-up';
    dom.btnCamera.setAttribute('aria-pressed', String(isHeadingUp));
    if (this.lastCameraHeadingUp !== isHeadingUp) {
      this.lastCameraHeadingUp = isHeadingUp;
      dom.btnCameraIcon.innerHTML = iconSvg(isHeadingUp ? 'compass' : 'north', 18);
      dom.btnCameraLabel.textContent = isHeadingUp ? '3D' : 'N';
      dom.btnCamera.setAttribute(
        'aria-label',
        isHeadingUp ? '3D heading-up map' : 'North-up map',
      );
    }

    dom.btnVoice.hidden = !state.voiceSupported;
    dom.btnVoice.setAttribute('aria-pressed', String(state.voiceEnabled));
    if (this.lastVoiceEnabled !== state.voiceEnabled) {
      this.lastVoiceEnabled = state.voiceEnabled;
      dom.btnVoiceIcon.innerHTML = iconSvg(
        state.voiceEnabled ? 'volume-on' : 'volume-off',
        20,
      );
      dom.btnVoice.setAttribute(
        'aria-label',
        state.voiceEnabled ? 'Mute voice guidance' : 'Enable voice guidance',
      );
    }

    // Wake lock indicator
    dom.wakelock.hidden = !state.wakeLockActive;

    // Source mode segmented control
    const isSim = state.sourceMode === 'simulate';
    dom.btnModeGps.setAttribute('aria-pressed', String(!isSim));
    dom.btnModeSim.setAttribute('aria-pressed', String(isSim));

    // Preview playback mini-controls
    dom.simControls.hidden = !isSim;
    dom.btnSimPlay.setAttribute('aria-pressed', String(state.simPlaying));
    if (this.lastSimPlaying !== state.simPlaying) {
      this.lastSimPlaying = state.simPlaying;
      dom.btnSimPlay.innerHTML = iconSvg(state.simPlaying ? 'pause' : 'play', 16);
    }
    dom.btnSimPlay.setAttribute(
      'aria-label',
      state.simPlaying ? modeCopy.pauseLabel : modeCopy.playLabel,
    );
    dom.btnSimSpeed.textContent = `${state.simSpeed}×`;
    dom.btnSimSpeed.setAttribute(
      'aria-label',
      `Preview speed ${state.simSpeed}×`,
    );
  }

  public focusPrimaryControl(): void {
    if (!this.dom.root.hidden) {
      this.dom.btnEnd.focus({ preventScroll: true });
    }
  }

  public destroy(): void {
    this.dom.root.remove();
    this.lastCuesRef = null;
    this.stepItemEls = [];
  }

  private setStepsOpen(open: boolean): void {
    this.stepsOpen = open;
    this.dom.stepsDrawer.hidden = !open;
    this.dom.btnSteps.setAttribute('aria-expanded', String(open));

    if (open && this.lastActiveCueIndex >= 0) {
      const entry = this.stepItemEls[this.lastActiveCueIndex];
      entry?.li.scrollIntoView?.({ block: 'nearest' });
    }
  }

  private syncStepsList(
    cues: TurnInstruction[],
    currentCueIndex: number,
  ): void {
    if (this.lastCuesRef !== cues) {
      this.lastCuesRef = cues;
      this.lastActiveCueIndex = -1;
      this.dom.stepsList.innerHTML = '';
      this.stepItemEls = [];

      cues.forEach((cue, idx) => {
        const li = document.createElement('li');
        li.className = 'nav-step-row';

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'nav-step-item';
        btn.innerHTML = `
          <span class="nav-step-item__icon" aria-hidden="true">${getManeuverSvg(cue.maneuver, cue.exitNumber)}</span>
          <span class="nav-step-item__body">
            <span class="nav-step-item__text">${escapeHtml(cue.text)}</span>
            <span class="nav-step-item__meta">
              <span class="nav-surface-dot nav-surface-dot--${cue.surfaceCategory} surface-bar-seg--${cue.surfaceCategory}" aria-hidden="true"></span>
              <span>${escapeHtml(formatDistance(cue.distanceFromStartMeters))}</span>
            </span>
          </span>
        `;
        btn.addEventListener('click', () => {
          this.callbacks.onSelectCue(idx);
        });

        li.append(btn);
        this.dom.stepsList.append(li);
        this.stepItemEls.push({ li, btn });
      });
    }

    if (this.lastActiveCueIndex !== currentCueIndex) {
      this.lastActiveCueIndex = currentCueIndex;
      for (let i = 0; i < this.stepItemEls.length; i++) {
        const { li, btn } = this.stepItemEls[i];
        const isPast = i < currentCueIndex;
        const isCurrent = i === currentCueIndex;
        li.classList.toggle('is-past', isPast);
        li.classList.toggle('is-current', isCurrent);
        btn.classList.toggle('is-past', isPast);
        btn.classList.toggle('is-current', isCurrent);
        if (isCurrent) {
          btn.setAttribute('aria-current', 'step');
        } else {
          btn.removeAttribute('aria-current');
        }
      }
    }
  }

  private createDom(): HudDom {
    const root = document.createElement('section');
    root.className = 'nav-hud';
    root.id = 'nav-hud';
    root.setAttribute('aria-label', 'Turn-by-turn navigation');
    root.hidden = true;

    root.innerHTML = `
      <div class="nav-top-stack">
        <div class="nav-banner-group">
          <div class="nav-maneuver-card" data-ref="maneuver-card">
            <div class="nav-maneuver-icon" data-ref="maneuver-icon"></div>
            <div class="nav-maneuver-main">
              <div class="nav-maneuver-meta">
                <div class="nav-distance">
                  <span class="nav-distance-val" data-ref="distance-val">0</span>
                  <span class="nav-distance-unit" data-ref="distance-unit">m</span>
                </div>
                <span class="nav-surface-badge nav-surface-badge--smooth" data-ref="surface-badge">
                  <span class="nav-surface-dot nav-surface-dot--smooth surface-bar-seg--smooth" data-ref="surface-badge-dot" aria-hidden="true"></span>
                  <span data-ref="surface-badge-text">Smooth</span>
                </span>
              </div>
              <h2 class="nav-maneuver-text" data-ref="maneuver-text">Head straight</h2>
            </div>
            <div class="nav-step-controls" role="group" aria-label="Preview turn steps">
              <button type="button" class="nav-step-btn" data-ref="btn-step-prev" aria-label="Previous turn instruction" title="Previous turn">
                ${iconSvg('chevron-left', 16)}
              </button>
              <button type="button" class="nav-step-btn" data-ref="btn-step-next" aria-label="Next turn instruction" title="Next turn">
                ${iconSvg('chevron-right', 16)}
              </button>
            </div>
          </div>

          <div class="nav-then-bar" data-ref="then-bar" hidden>
            <span class="nav-then-icon" data-ref="then-icon"></span>
            <span class="nav-then-text" data-ref="then-text"></span>
            <span class="nav-then-dist" data-ref="then-dist"></span>
          </div>
        </div>

        <div class="nav-alert-strip" data-ref="alert-strip" hidden>
          <div class="nav-alert-pill nav-alert-pill--warn" data-ref="surface-alert-pill" hidden>
            <span class="nav-alert-icon-wrap" aria-hidden="true">${iconSvg('alert', 15, 'nav-alert-icon')}</span>
            <span data-ref="surface-alert-text"></span>
          </div>
          <div class="nav-alert-pill nav-alert-pill--signal" data-ref="signal-alert-pill" hidden>
            <span class="nav-alert-icon-wrap" aria-hidden="true">${iconSvg('traffic-light', 15, 'nav-alert-icon')}</span>
            <span data-ref="signal-alert-text"></span>
          </div>
        </div>

        <div class="nav-offroute-banner" data-ref="offroute-banner" role="alert" hidden>
          <span class="nav-banner-lead">
            ${iconSvg('alert', 16, 'nav-banner-icon')}
            <span class="nav-offroute-text" data-ref="offroute-text">Off route</span>
          </span>
          <button type="button" class="nav-alert-action-btn" data-ref="btn-recalc">Recalculate</button>
        </div>

        <div class="nav-gps-banner" data-ref="gps-banner" hidden>
          <span class="nav-banner-lead">
            ${iconSvg('locate', 15, 'nav-banner-icon')}
            <span class="nav-gps-text" data-ref="gps-text">Locating GPS signal…</span>
          </span>
          <button type="button" class="nav-alert-action-btn" data-ref="btn-gps-fallback" hidden>Try Ride Preview</button>
        </div>
      </div>

      <div class="nav-middle-band">
        <div class="nav-side-controls" role="group" aria-label="Map navigation controls">
          <button type="button" class="nav-side-btn nav-recenter-btn" data-ref="btn-recenter" hidden>
            ${iconSvg('recenter', 18)}
            <span>Re-center</span>
          </button>
          <button type="button" class="nav-side-btn nav-side-btn--circle nav-side-btn--camera" data-ref="btn-camera" aria-pressed="true" aria-label="3D heading-up map">
            <span class="nav-side-btn__icon" data-ref="btn-camera-icon" aria-hidden="true">${iconSvg('compass', 18)}</span>
            <span class="nav-side-btn__sublabel" data-ref="btn-camera-label">3D</span>
          </button>
          <button type="button" class="nav-side-btn nav-side-btn--circle" data-ref="btn-voice" aria-pressed="true" aria-label="Mute voice guidance">
            <span class="nav-side-btn__icon" data-ref="btn-voice-icon" aria-hidden="true">${iconSvg('volume-on', 20)}</span>
          </button>
        </div>
      </div>

      <div class="nav-bottom-dock">
        <div class="nav-steps-drawer" id="nav-steps-drawer" data-ref="steps-drawer" hidden>
          <div class="nav-steps-drawer__header">
            <h3 class="nav-steps-drawer__title">Turn-by-turn steps</h3>
            <button type="button" class="nav-steps-drawer__close" data-ref="btn-steps-close" aria-label="Close steps list">
              ${iconSvg('close', 16)}
            </button>
          </div>
          <ol class="nav-steps-list" data-ref="steps-list" role="list"></ol>
        </div>

        <progress class="nav-progress" data-ref="progress" max="100" value="0" aria-label="Ride progress"></progress>

        <div class="nav-telemetry">
          <div class="nav-telemetry-col nav-telemetry-col--time">
            <span class="nav-telemetry-time" data-ref="telemetry-time">0 min</span>
          </div>
          <div class="nav-telemetry-col nav-telemetry-col--center">
            <span class="nav-telemetry-dist" data-ref="telemetry-dist">0 m</span>
            <span class="nav-telemetry-meta-row">
              <span class="nav-telemetry-eta" data-ref="telemetry-eta">ETA --:--</span>
              <span class="nav-telemetry-lights" data-ref="telemetry-lights" hidden>
                ${iconSvg('traffic-light', 12, 'nav-telemetry-lights-icon')}
                <span data-ref="telemetry-lights-text">0 lights left</span>
              </span>
            </span>
          </div>
          <div class="nav-telemetry-col nav-telemetry-col--right">
            <span class="nav-telemetry-speed" data-ref="telemetry-speed">GPS</span>
            <span class="nav-wakelock" data-ref="wakelock" title="Screen wake lock active" aria-label="Screen wake lock active" hidden>${iconSvg('sun', 14)}</span>
          </div>
        </div>

        <div class="nav-dock-actions">
          <div class="nav-mode-switch" role="group" aria-label="Position source">
            <button type="button" class="nav-mode-btn" data-ref="btn-mode-gps" aria-pressed="true">GPS</button>
            <button type="button" class="nav-mode-btn" data-ref="btn-mode-sim" aria-pressed="false">Preview</button>
          </div>

          <div class="nav-sim-controls" data-ref="sim-controls" role="group" aria-label="Ride preview playback" hidden>
            <button type="button" class="nav-dock-btn nav-dock-btn--icon" data-ref="btn-sim-play" aria-pressed="false" aria-label="Play ride preview">${iconSvg('play', 16)}</button>
            <button type="button" class="nav-dock-btn nav-dock-btn--speed" data-ref="btn-sim-speed" aria-label="Preview speed 1×">1×</button>
          </div>

          <button type="button" class="nav-dock-btn nav-steps-btn" data-ref="btn-steps" aria-expanded="false" aria-controls="nav-steps-drawer">
            ${iconSvg('list', 16)}
            <span class="nav-steps-label">Steps</span>
            <span class="nav-steps-count" data-ref="steps-count">0</span>
          </button>

          <button type="button" class="nav-end-btn" data-ref="btn-end" aria-label="End ride navigation">End Ride</button>
        </div>
      </div>
    `;

    const q = <T extends Element>(ref: string): T =>
      root.querySelector<T>(`[data-ref="${ref}"]`)!;

    const dom: HudDom = {
      root,
      maneuverCard: q('maneuver-card'),
      maneuverIcon: q('maneuver-icon'),
      distanceVal: q('distance-val'),
      distanceUnit: q('distance-unit'),
      maneuverText: q('maneuver-text'),
      surfaceBadge: q('surface-badge'),
      surfaceBadgeDot: q('surface-badge-dot'),
      surfaceBadgeText: q('surface-badge-text'),
      btnStepPrev: q('btn-step-prev'),
      btnStepNext: q('btn-step-next'),
      thenBar: q('then-bar'),
      thenIcon: q('then-icon'),
      thenText: q('then-text'),
      thenDist: q('then-dist'),
      alertStrip: q('alert-strip'),
      surfaceAlertPill: q('surface-alert-pill'),
      surfaceAlertText: q('surface-alert-text'),
      signalAlertPill: q('signal-alert-pill'),
      signalAlertText: q('signal-alert-text'),
      offRouteBanner: q('offroute-banner'),
      offRouteText: q('offroute-text'),
      btnRecalc: q('btn-recalc'),
      gpsBanner: q('gps-banner'),
      gpsText: q('gps-text'),
      btnGpsFallback: q('btn-gps-fallback'),
      btnRecenter: q('btn-recenter'),
      btnCamera: q('btn-camera'),
      btnCameraIcon: q('btn-camera-icon'),
      btnCameraLabel: q('btn-camera-label'),
      btnVoice: q('btn-voice'),
      btnVoiceIcon: q('btn-voice-icon'),
      stepsDrawer: q('steps-drawer'),
      stepsList: q('steps-list'),
      btnStepsClose: q('btn-steps-close'),
      progress: q('progress'),
      telemetryTime: q('telemetry-time'),
      telemetryEta: q('telemetry-eta'),
      telemetryDist: q('telemetry-dist'),
      telemetryLights: q('telemetry-lights'),
      telemetryLightsText: q('telemetry-lights-text'),
      telemetrySpeed: q('telemetry-speed'),
      wakelock: q('wakelock'),
      btnModeGps: q('btn-mode-gps'),
      btnModeSim: q('btn-mode-sim'),
      simControls: q('sim-controls'),
      btnSimPlay: q('btn-sim-play'),
      btnSimSpeed: q('btn-sim-speed'),
      btnSteps: q('btn-steps'),
      stepsCount: q('steps-count'),
      btnEnd: q('btn-end'),
    };

    dom.btnEnd.addEventListener('click', () => this.callbacks.onExit());
    dom.btnVoice.addEventListener('click', () => this.callbacks.onToggleVoice());
    dom.btnCamera.addEventListener('click', () =>
      this.callbacks.onToggleCameraMode(),
    );
    dom.btnRecenter.addEventListener('click', () => this.callbacks.onRecenter());
    dom.btnModeGps.addEventListener('click', () =>
      this.callbacks.onToggleSourceMode('gps'),
    );
    dom.btnModeSim.addEventListener('click', () =>
      this.callbacks.onToggleSourceMode('simulate'),
    );
    dom.btnSimPlay.addEventListener('click', () =>
      this.callbacks.onToggleSimPlay(),
    );
    dom.btnSimSpeed.addEventListener('click', () =>
      this.callbacks.onCycleSimSpeed(),
    );
    dom.btnStepPrev.addEventListener('click', () =>
      this.callbacks.onStepPrev(),
    );
    dom.btnStepNext.addEventListener('click', () =>
      this.callbacks.onStepNext(),
    );
    dom.btnRecalc.addEventListener('click', () =>
      this.callbacks.onRecalculateFromGps(),
    );
    dom.btnGpsFallback.addEventListener('click', () =>
      this.callbacks.onToggleSourceMode('simulate'),
    );
    dom.btnSteps.addEventListener('click', () =>
      this.setStepsOpen(!this.stepsOpen),
    );
    dom.btnStepsClose.addEventListener('click', () => {
      this.setStepsOpen(false);
      dom.btnSteps.focus({ preventScroll: true });
    });
    dom.stepsDrawer.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.stepsOpen) {
        e.stopPropagation();
        this.setStepsOpen(false);
        dom.btnSteps.focus({ preventScroll: true });
      }
    });

    return dom;
  }
}
