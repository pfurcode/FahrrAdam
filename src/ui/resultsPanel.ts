import { ElevationChart } from '../map/elevationChart';
import type {
  AnalyzedRoute,
  LngLat,
  RouteComparison,
  RouteId,
  RoutingPrefs,
  SurfaceCategory,
  TurnInstruction,
} from '../types';
import {
  escapeHtml,
  formatDeltaDistance,
  formatDistance,
  formatDuration,
} from '../utils/html';
import { iconSvg } from './icons';
import { getManeuverSvg } from './navigationHud';

export interface ResultsPanelState {
  loading: boolean;
  error: string | null;
  comparison: RouteComparison | null;
  activeRouteId: RouteId;
  prefs: RoutingPrefs;
  isFavorited: boolean;
}

export interface ResultsPanelCallbacks {
  onSelectRoute: (routeId: RouteId) => void;
  onHighlightCategory: (category: SurfaceCategory | null) => void;
  onFocusCategorySegment?: (
    category: SurfaceCategory,
  ) => { index: number; total: number } | null;
  onHoverPoint: (lngLat: LngLat | null) => void;
  onHoverCue?: (cue: TurnInstruction | null) => void;
  onFlyTo: (lngLat: LngLat, zoom?: number) => void;
  onExportGpx: (route: AnalyzedRoute) => void;
  onExportGeoJson: (route: AnalyzedRoute) => void;
  onShare: () => void;
  onToggleFavorite: (route: AnalyzedRoute) => void;
  onStartNavigation?: (route: AnalyzedRoute) => void;
  onRetry?: () => void;
}

const GAUGE_RADIUS = 24;
const GAUGE_CIRCUMFERENCE = 2 * Math.PI * GAUGE_RADIUS;

const SURFACE_CATEGORIES: ReadonlyArray<{
  key: SurfaceCategory;
  label: string;
  shortLabel: string;
  swatch: string;
}> = [
  {
    key: 'smooth',
    label: 'Smooth asphalt & concrete',
    shortLabel: 'Smooth',
    swatch: 'var(--surface-smooth)',
  },
  {
    key: 'paving_stones',
    label: 'Paving stones',
    shortLabel: 'Paving stones',
    swatch: 'var(--surface-pavers)',
  },
  {
    key: 'cobblestone',
    label: 'Cobblestone & rough',
    shortLabel: 'Cobblestone',
    swatch: 'var(--surface-cobble)',
  },
  {
    key: 'unpaved',
    label: 'Unpaved & gravel',
    shortLabel: 'Unpaved',
    swatch: 'var(--surface-unpaved)',
  },
  {
    key: 'unknown',
    label: 'Untagged in OSM',
    shortLabel: 'Untagged',
    swatch: 'var(--surface-unknown)',
  },
];

interface SavingsSummary {
  headline: string;
  note: string | null;
}

function formatEta(durationSeconds: number): string {
  const safeSec = Number.isFinite(durationSeconds) && durationSeconds > 0 ? durationSeconds : 0;
  const arrival = new Date(Date.now() + safeSec * 1000);
  const timeStr = arrival.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });
  return `Arrive ~${timeStr}`;
}

function buildSavingsSummary(
  smooth: AnalyzedRoute,
  standard: AnalyzedRoute,
  prefs: RoutingPrefs,
): SavingsSummary {
  const isWalk = (smooth.travelMode ?? prefs.travelMode) === 'walk';
  const savedCobble = Math.round(
    standard.surfaceStats.cobblestone - smooth.surfaceStats.cobblestone,
  );
  const savedPavers = Math.round(
    standard.surfaceStats.paving_stones - smooth.surfaceStats.paving_stones,
  );
  const savedLights =
    standard.trafficLightJunctions.length - smooth.trafficLightJunctions.length;
  const deltaDist = Math.round(smooth.distanceMeters - standard.distanceMeters);

  const wins: string[] = [];
  if (savedCobble > 10) wins.push(`${formatDistance(savedCobble)} cobblestones`);
  if (savedPavers > 50 && prefs.avoidPavingStones) {
    wins.push(`${formatDistance(savedPavers)} pavers`);
  }
  if (savedLights > 0) {
    wins.push(`${savedLights} light${savedLights === 1 ? '' : 's'}`);
  }

  if (wins.length === 0) {
    if (
      smooth.surfaceStats.cobblestone < 10 &&
      smooth.trafficLightJunctions.length <= 3
    ) {
      return {
        headline: isWalk
          ? 'Already a pleasant, low-signal walk'
          : 'Already a smooth, low-signal route',
        note: 'Smooth and Standard routes match closely',
      };
    }
    return {
      headline: isWalk ? 'Balanced urban walk' : 'Balanced urban bike route',
      note: `${formatDistance(smooth.surfaceStats.cobblestone)} cobble · ${smooth.trafficLightJunctions.length} lights`,
    };
  }

  const note =
    deltaDist > 20
      ? `+${formatDistance(deltaDist)} detour`
      : deltaDist < -20
        ? `${formatDistance(Math.abs(deltaDist))} shorter`
        : 'Virtually no extra distance';

  return {
    headline: `Avoided ${wins.join(' & ')}`,
    note,
  };
}

interface ComparisonDom {
  root: HTMLDivElement;
  gauge: HTMLDivElement;
  gaugeArc: SVGCircleElement;
  gaugeValue: HTMLSpanElement;
  heroEyebrow: HTMLSpanElement;
  savingsHeadline: HTMLParagraphElement;
  savingsNote: HTMLParagraphElement;
  routeEtaRow: HTMLDivElement;
  routeEtaTrip: HTMLSpanElement;
  routeEtaArrive: HTMLSpanElement;
  deltaPills: HTMLDivElement;
  tabSmooth: HTMLButtonElement;
  tabSmoothName: HTMLSpanElement;
  tabSmoothMetric: HTMLSpanElement;
  tabSmoothSub: HTMLSpanElement;
  tabStandard: HTMLButtonElement;
  tabStandardName: HTMLSpanElement;
  tabStandardMetric: HTMLSpanElement;
  tabStandardSub: HTMLSpanElement;
  btnStartNav: HTMLButtonElement;
  btnStartNavLabel: HTMLSpanElement;
  btnStartNavMeta: HTMLSpanElement;
  statCobbleBtn: HTMLButtonElement;
  statCobble: HTMLSpanElement;
  statCobbleHint: HTMLSpanElement;
  statLightsBox: HTMLDivElement;
  statLights: HTMLSpanElement;
  statLightsProximity: HTMLSpanElement;
  statSmoothLabel: HTMLSpanElement;
  statSmoothPct: HTMLSpanElement;
  statClimb: HTMLSpanElement;
  surfaceCardTitle: HTMLHeadingElement;
  surfaceBar: HTMLDivElement;
  barSegments: Map<SurfaceCategory, HTMLSpanElement>;
  legendButtons: Map<
    SurfaceCategory,
    { btn: HTMLButtonElement; dist: HTMLSpanElement; pct: HTMLSpanElement }
  >;
  highlightBar: HTMLDivElement;
  highlightSwatch: HTMLSpanElement;
  highlightLabel: HTMLSpanElement;
  highlightJumpBtn: HTMLButtonElement;
  highlightJumpText: HTMLSpanElement;
  coverageNote: HTMLSpanElement;
  elevationHost: HTMLDivElement;
  cuesDetails: HTMLDetailsElement;
  cuesCount: HTMLSpanElement;
  cuesList: HTMLDivElement;
  btnFavorite: HTMLButtonElement;
  favIcon: HTMLSpanElement;
  favLabel: HTMLSpanElement;
}

export class ResultsPanel {
  private container: HTMLElement;
  private callbacks: ResultsPanelCallbacks;
  private statusSlot: HTMLDivElement;
  private dom: ComparisonDom | null = null;
  private elevationChart: ElevationChart | null = null;
  private currentState: ResultsPanelState | null = null;
  private lastRenderedRouteRef: AnalyzedRoute | null = null;
  private lastFavoritedState: boolean | null = null;
  private pinnedCategory: SurfaceCategory | null = null;
  private hoveredCategory: SurfaceCategory | null = null;
  private lastFocusedSegment: { index: number; total: number } | null = null;

  constructor(container: HTMLElement, callbacks: ResultsPanelCallbacks) {
    this.container = container;
    this.callbacks = callbacks;

    this.container.innerHTML = '';
    this.statusSlot = document.createElement('div');
    this.statusSlot.className = 'results-status-slot';
    this.container.append(this.statusSlot);
  }

  public render(state: ResultsPanelState): void {
    const prevComparison = this.currentState?.comparison ?? null;
    this.currentState = state;

    const isWalkPref = state.prefs.travelMode === 'walk';

    if (state.loading) {
      this.hideComparison();
      this.statusSlot.hidden = false;
      this.statusSlot.innerHTML = `
        <div class="results-state-card results-state-card--loading" role="status" aria-live="polite">
          <div class="loading-header">
            <progress aria-label="Calculating route" class="loading-spinner"></progress>
            <div class="loading-copy">
              <span class="loading-title">Finding the smoothest ${isWalkPref ? 'walk' : 'ride'}…</span>
              <span class="loading-sub">Comparing surface quality &amp; nearby signals</span>
            </div>
          </div>
          <div class="skeleton-stack" aria-hidden="true">
            <div class="skeleton-hero">
              <span class="skeleton-circle"></span>
              <div class="skeleton-lines">
                <span class="skeleton-bar skeleton-bar--wide"></span>
                <span class="skeleton-bar skeleton-bar--mid"></span>
              </div>
            </div>
            <div class="skeleton-tabs">
              <span class="skeleton-card"></span>
              <span class="skeleton-card"></span>
            </div>
          </div>
        </div>
      `;
      return;
    }

    if (state.error) {
      this.hideComparison();
      this.clearHighlight();
      this.statusSlot.hidden = false;
      this.statusSlot.innerHTML = `
        <div class="results-state-card results-state-card--error" role="alert">
          <span class="state-icon state-icon--error" aria-hidden="true">${iconSvg('alert', 18)}</span>
          <div class="state-body">
            <p class="error-banner-text">${escapeHtml(state.error)}</p>
            ${
              this.callbacks.onRetry
                ? `<button type="button" class="error-retry-btn" id="btn-retry-route">${iconSvg('refresh', 14)}<span>Retry</span></button>`
                : ''
            }
          </div>
        </div>
      `;
      this.statusSlot
        .querySelector<HTMLButtonElement>('#btn-retry-route')
        ?.addEventListener('click', () => {
          this.callbacks.onRetry?.();
        });
      return;
    }

    if (!state.comparison) {
      this.hideComparison();
      this.clearHighlight();
      this.statusSlot.hidden = false;
      this.statusSlot.innerHTML = `
        <div class="results-state-card results-state-card--empty">
          <span class="state-icon state-icon--empty" aria-hidden="true">${iconSvg('route', 22)}</span>
          <p class="empty-state-text">
            Tap the map, search an address, or pick a Hamburg ${isWalkPref ? 'walk' : 'ride'} to compare routes.
          </p>
        </div>
      `;
      return;
    }

    if (prevComparison !== state.comparison) {
      this.clearHighlight();
    }

    this.statusSlot.hidden = true;
    const dom = this.ensureComparisonDom();
    dom.root.hidden = false;

    const { smooth, standard } = state.comparison;
    const active = state.activeRouteId === 'smooth' ? smooth : standard;
    const isWalk = (active.travelMode ?? state.prefs.travelMode) === 'walk';
    const total = Math.max(1, active.distanceMeters);

    // Auto-clear pinned category if the newly active route has 0 m of that category
    if (
      this.pinnedCategory !== null &&
      active.surfaceStats[this.pinnedCategory] <= 0
    ) {
      this.clearHighlight();
    }

    // 1. Hero Circular Smoothness / Walkability Gauge + Savings Summary + ETA
    const score = Math.max(0, Math.min(100, Math.round(active.smoothnessScore)));
    const scoreTone = score >= 75 ? 'good' : score >= 55 ? 'warn' : 'bad';
    const dashOffset = GAUGE_CIRCUMFERENCE * (1 - score / 100);

    dom.gauge.className = `score-gauge score-gauge--${scoreTone}`;
    dom.gauge.setAttribute(
      'aria-label',
      `${isWalk ? 'Walkability' : 'Smoothness'} score ${score} out of 100`,
    );
    dom.gaugeArc.style.strokeDashoffset = dashOffset.toFixed(2);
    dom.gaugeValue.textContent = String(score);

    dom.heroEyebrow.textContent = isWalk
      ? state.activeRouteId === 'smooth'
        ? 'Smooth Walk'
        : 'Standard Walk'
      : state.activeRouteId === 'smooth'
        ? 'FahrrAdam Smooth'
        : 'Standard Bike';

    const savings = buildSavingsSummary(smooth, standard, state.prefs);
    dom.savingsHeadline.textContent = savings.headline;
    if (savings.note) {
      dom.savingsNote.hidden = false;
      dom.savingsNote.textContent = savings.note;
    } else {
      dom.savingsNote.hidden = true;
    }

    dom.routeEtaRow.hidden = false;
    dom.routeEtaTrip.textContent = `${formatDistance(active.distanceMeters)} · ${formatDuration(active.durationSeconds)}`;
    dom.routeEtaArrive.textContent = formatEta(active.durationSeconds);

    this.renderDeltaPills(dom.deltaPills, smooth, standard);

    // 2. Route Selector Cards (in-place updates preserve keyboard focus!)
    dom.tabSmoothName.textContent = isWalk ? 'Smooth Walk' : 'FahrrAdam Smooth';
    dom.tabSmooth.setAttribute(
      'aria-pressed',
      String(state.activeRouteId === 'smooth'),
    );
    dom.tabSmoothMetric.textContent = `${formatDistance(smooth.distanceMeters)} · ${formatDuration(smooth.durationSeconds)}`;
    dom.tabSmoothSub.textContent = `${Math.round(smooth.surfaceStats.cobblestone)} m cobble · ${smooth.trafficLightJunctions.length} lights`;

    dom.tabStandardName.textContent = isWalk ? 'Standard Walk' : 'Standard Bike';
    dom.tabStandard.setAttribute(
      'aria-pressed',
      String(state.activeRouteId === 'standard'),
    );
    dom.tabStandardMetric.textContent = `${formatDistance(standard.distanceMeters)} · ${formatDuration(standard.durationSeconds)}`;
    dom.tabStandardSub.textContent = `${Math.round(standard.surfaceStats.cobblestone)} m cobble · ${standard.trafficLightJunctions.length} lights`;

    // Primary Start Ride / Start Walk CTA
    dom.btnStartNavLabel.textContent = isWalk ? 'Start Walk' : 'Start Ride';
    dom.btnStartNavMeta.hidden = false;
    dom.btnStartNavMeta.textContent = formatDuration(active.durationSeconds);
    dom.btnStartNav.title = isWalk
      ? 'Open live turn-by-turn walking navigation & preview (N)'
      : 'Open live turn-by-turn ride navigation & preview (N)';

    // 3. 4-Tile Metrics Grid
    const cobbleMeters = active.surfaceStats.cobblestone;
    const cobbleClass =
      cobbleMeters < 25
        ? 'stat-value--good'
        : cobbleMeters < 200
          ? 'stat-value--warn'
          : 'stat-value--bad';

    const smoothPct = Math.max(
      0,
      Math.min(100, Math.round((active.surfaceStats.smooth / total) * 100)),
    );
    const smoothPctClass =
      smoothPct >= 75
        ? 'stat-value--good'
        : smoothPct >= 50
          ? 'stat-value--warn'
          : 'stat-value--bad';

    dom.statCobble.textContent = formatDistance(cobbleMeters);
    dom.statCobble.className = `stat-value ${cobbleClass}`;
    const hasCobble = cobbleMeters > 0;
    dom.statCobbleBtn.disabled = !hasCobble;
    dom.statCobbleBtn.title = hasCobble
      ? 'Tap to highlight and jump to cobblestone segments on the map'
      : 'No cobblestone segments on this route';
    dom.statCobbleHint.hidden = !hasCobble;

    const totalLights = active.trafficLightJunctions.length;
    const proximityAdded = active.proximitySignalsAdded ?? 0;
    dom.statLights.textContent = String(totalLights);
    if (proximityAdded > 0) {
      dom.statLightsProximity.hidden = false;
      dom.statLightsProximity.innerHTML = `${iconSvg('radar', 10)}<span>incl. +${proximityAdded} nearby</span>`;
      dom.statLightsBox.title = `${totalLights} traffic light junction${totalLights === 1 ? '' : 's'} (including ${proximityAdded} detected nearby via OSM proximity)`;
    } else {
      dom.statLightsProximity.hidden = true;
      dom.statLightsProximity.textContent = '';
      dom.statLightsBox.title = 'Signalized intersections & traffic lights';
    }

    dom.statSmoothLabel.textContent = isWalk ? 'Footpath' : 'Bikeway';
    dom.statSmoothPct.textContent = `${smoothPct}%`;
    dom.statSmoothPct.className = `stat-value ${smoothPctClass}`;

    dom.statClimb.textContent = `+${Math.round(active.ascendMeters)} m`;
    dom.surfaceCardTitle.textContent = isWalk
      ? 'Walkability & Surface'
      : 'Smoothness & Surface';

    // 4. Surface Quality Breakdown Card (patched in-place to preserve focus)
    const barSummaryParts: string[] = [];
    for (const c of SURFACE_CATEGORIES) {
      const meters = active.surfaceStats[c.key];
      const pct = (meters / total) * 100;
      const segSpan = dom.barSegments.get(c.key);
      if (segSpan) {
        if (pct <= 0.1) {
          segSpan.hidden = true;
          segSpan.style.flexGrow = '0';
          segSpan.style.flexBasis = '0%';
        } else {
          segSpan.hidden = false;
          segSpan.style.flexGrow = pct.toFixed(2);
          segSpan.style.flexBasis = '0%';
          segSpan.title = `${c.label}: ${formatDistance(meters)} (${Math.round(pct)}%)`;
          barSummaryParts.push(`${c.shortLabel} ${Math.round(pct)}%`);
        }
      }

      const legendEntry = dom.legendButtons.get(c.key);
      if (legendEntry) {
        const showItem =
          meters > 0 || c.key === 'smooth' || c.key === 'cobblestone';
        legendEntry.btn.hidden = !showItem;
        legendEntry.btn.disabled = meters <= 0;
        legendEntry.dist.textContent = formatDistance(meters);
        legendEntry.pct.textContent = `${Math.round(pct)}%`;
      }
    }
    dom.surfaceBar.setAttribute(
      'aria-label',
      barSummaryParts.length > 0
        ? `Surface distribution: ${barSummaryParts.join(', ')}`
        : 'Surface quality distribution',
    );

    this.syncHighlightClasses();

    // OSM surface tag coverage pill
    const knownPct = Math.round(active.knownSurfaceFraction * 100);
    if (knownPct < 75) {
      dom.coverageNote.hidden = false;
      dom.coverageNote.textContent = `OSM ${knownPct}% tagged`;
      dom.coverageNote.title = `OpenStreetMap surface tags cover ${knownPct}% of this route; untagged segments default to neutral.`;
    } else {
      dom.coverageNote.hidden = true;
    }

    // 5. Favorite action tile (in-place update to preserve keyboard focus)
    dom.btnFavorite.setAttribute('aria-pressed', String(state.isFavorited));
    dom.btnFavorite.title = state.isFavorited
      ? 'Remove route from saved favorites'
      : 'Save route to favorites';
    if (this.lastFavoritedState !== state.isFavorited) {
      this.lastFavoritedState = state.isFavorited;
      dom.favIcon.innerHTML = iconSvg(
        state.isFavorited ? 'star-filled' : 'star',
        18,
      );
      dom.favLabel.textContent = state.isFavorited ? 'Saved' : 'Save';
    }

    // 6. Only re-render ElevationChart & Turn Cues when the active route object actually changed
    if (this.lastRenderedRouteRef !== active) {
      this.lastRenderedRouteRef = active;
      this.lastFocusedSegment = null;
      this.syncHighlightBar();
      this.ensureElevationChart(dom.elevationHost).render(active);
      this.renderTurnCues(dom, active.turnInstructions);
    }
  }

  public setExternalHoverDistance(distanceMeters: number | null): void {
    this.elevationChart?.setExternalHoverDistance(distanceMeters);
  }

  public destroy(): void {
    this.elevationChart?.destroy();
    this.elevationChart = null;
    this.dom = null;
    this.lastRenderedRouteRef = null;
    this.lastFavoritedState = null;
    this.container.innerHTML = '';
  }

  private hideComparison(): void {
    if (this.dom) {
      this.dom.root.hidden = true;
    }
  }

  private clearHighlight(): void {
    const hadHighlight =
      this.pinnedCategory !== null || this.hoveredCategory !== null;
    this.pinnedCategory = null;
    this.hoveredCategory = null;
    this.lastFocusedSegment = null;
    if (hadHighlight) {
      this.callbacks.onHighlightCategory(null);
    }
    this.syncHighlightClasses();
  }

  private getEffectiveHighlight(): SurfaceCategory | null {
    return this.pinnedCategory ?? this.hoveredCategory;
  }

  private syncHighlightBar(): void {
    if (!this.dom) return;
    if (!this.pinnedCategory) {
      this.dom.highlightBar.hidden = true;
      return;
    }

    const catMeta = SURFACE_CATEGORIES.find(
      (c) => c.key === this.pinnedCategory,
    );
    this.dom.highlightBar.hidden = false;
    this.dom.highlightSwatch.style.background =
      catMeta?.swatch ?? 'var(--brand)';
    this.dom.highlightLabel.textContent =
      catMeta?.shortLabel ?? this.pinnedCategory;

    if (this.lastFocusedSegment && this.lastFocusedSegment.total > 0) {
      this.dom.highlightJumpText.textContent = `Next (${this.lastFocusedSegment.index + 1}/${this.lastFocusedSegment.total})`;
    } else {
      this.dom.highlightJumpText.textContent = 'Jump';
    }
  }

  private syncHighlightClasses(): void {
    if (!this.dom) return;
    const effective = this.getEffectiveHighlight();

    for (const c of SURFACE_CATEGORIES) {
      const isHighlighted = effective === c.key;
      const isDimmed = effective !== null && !isHighlighted;
      const isPinned = this.pinnedCategory === c.key;

      const segSpan = this.dom.barSegments.get(c.key);
      if (segSpan) {
        segSpan.classList.toggle('is-highlighted', isHighlighted);
        segSpan.classList.toggle('is-dimmed', isDimmed);
      }

      const legendEntry = this.dom.legendButtons.get(c.key);
      if (legendEntry) {
        legendEntry.btn.setAttribute('aria-pressed', String(isPinned));
        legendEntry.btn.classList.toggle('is-highlighted', isHighlighted);
        legendEntry.btn.classList.toggle('is-dimmed', isDimmed);
      }
    }

    this.syncHighlightBar();
  }

  private togglePinCategory(category: SurfaceCategory): void {
    const active = this.getActiveRoute();
    if (active && active.surfaceStats[category] <= 0) return;

    this.pinnedCategory = this.pinnedCategory === category ? null : category;
    this.lastFocusedSegment = null;
    this.syncHighlightClasses();
    this.callbacks.onHighlightCategory(this.getEffectiveHighlight());
  }

  private jumpToPinnedOrCategory(category: SurfaceCategory): void {
    const active = this.getActiveRoute();
    if (!active || active.surfaceStats[category] <= 0) return;

    if (this.pinnedCategory !== category) {
      this.pinnedCategory = category;
      this.lastFocusedSegment = null;
      this.callbacks.onHighlightCategory(category);
    }

    const res = this.callbacks.onFocusCategorySegment?.(category) ?? null;
    this.lastFocusedSegment = res;
    this.syncHighlightClasses();
  }

  private previewHoverCategory(category: SurfaceCategory | null): void {
    this.hoveredCategory = category;
    if (this.pinnedCategory === null) {
      this.syncHighlightClasses();
      this.callbacks.onHighlightCategory(category);
    }
  }

  private ensureElevationChart(host: HTMLDivElement): ElevationChart {
    if (!this.elevationChart) {
      this.elevationChart = new ElevationChart(host, {
        onHover: (pt) => {
          this.callbacks.onHoverPoint(
            pt ? { lng: pt.lng, lat: pt.lat } : null,
          );
        },
        onSelect: (pt) => {
          this.callbacks.onFlyTo({ lng: pt.lng, lat: pt.lat }, 16);
        },
      });
    }
    return this.elevationChart;
  }

  private renderDeltaPills(
    container: HTMLDivElement,
    smooth: AnalyzedRoute,
    standard: AnalyzedRoute,
  ): void {
    const pills: Array<{
      text: string;
      tone: 'good' | 'warn' | 'bad' | 'neutral';
    }> = [];

    const deltaCobble = Math.round(
      smooth.surfaceStats.cobblestone - standard.surfaceStats.cobblestone,
    );
    if (deltaCobble <= -10) {
      pills.push({
        text: `${formatDeltaDistance(deltaCobble)} cobble`,
        tone: 'good',
      });
    } else if (deltaCobble >= 10) {
      pills.push({
        text: `${formatDeltaDistance(deltaCobble)} cobble`,
        tone: 'bad',
      });
    }

    const deltaLights =
      smooth.trafficLightJunctions.length -
      standard.trafficLightJunctions.length;
    if (deltaLights < 0) {
      pills.push({
        text: `−${Math.abs(deltaLights)} light${Math.abs(deltaLights) === 1 ? '' : 's'}`,
        tone: 'good',
      });
    } else if (deltaLights > 0) {
      pills.push({
        text: `+${deltaLights} light${deltaLights === 1 ? '' : 's'}`,
        tone: 'warn',
      });
    }

    const deltaDist = Math.round(
      smooth.distanceMeters - standard.distanceMeters,
    );
    if (Math.abs(deltaDist) >= 20) {
      pills.push({
        text: formatDeltaDistance(deltaDist),
        tone: deltaDist < 0 ? 'good' : 'neutral',
      });
    }

    const deltaScore = smooth.smoothnessScore - standard.smoothnessScore;
    if (deltaScore >= 3) {
      pills.push({ text: `+${deltaScore} score`, tone: 'good' });
    } else if (deltaScore <= -3) {
      pills.push({ text: `−${Math.abs(deltaScore)} score`, tone: 'warn' });
    }

    if (pills.length === 0) {
      container.hidden = true;
      container.innerHTML = '';
      return;
    }

    container.hidden = false;
    container.innerHTML = pills
      .map(
        (p) =>
          `<span class="delta-pill delta-pill--${p.tone}">${escapeHtml(p.text)}</span>`,
      )
      .join('');
  }

  private renderTurnCues(dom: ComparisonDom, cues: TurnInstruction[]): void {
    if (cues.length === 0) {
      dom.cuesDetails.hidden = true;
      dom.cuesList.innerHTML = '';
      return;
    }

    dom.cuesDetails.hidden = false;
    dom.cuesCount.textContent = String(cues.length);
    dom.cuesList.innerHTML = '';

    for (const cue of cues) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cue-item';
      const legText =
        cue.segmentDistanceMeters > 0
          ? `<span class="cue-leg">for ${escapeHtml(formatDistance(cue.segmentDistanceMeters))}</span>`
          : '';
      btn.innerHTML = `
        <span class="cue-icon" aria-hidden="true">${getManeuverSvg(cue.maneuver, cue.exitNumber)}</span>
        <span class="cue-main">
          <span class="cue-text">${escapeHtml(cue.text)}</span>
          ${legText}
        </span>
        <span class="cue-meta">
          <span class="cue-surface-dot surface-bar-seg--${cue.surfaceCategory}" aria-hidden="true"></span>
          <span class="cue-dist">${escapeHtml(formatDistance(cue.distanceFromStartMeters))}</span>
        </span>
      `;

      const handleEnter = () => {
        this.callbacks.onHoverCue?.(cue);
        this.setExternalHoverDistance(cue.distanceFromStartMeters);
      };
      const handleLeave = () => {
        this.callbacks.onHoverCue?.(null);
        this.setExternalHoverDistance(null);
      };

      btn.addEventListener('mouseenter', handleEnter);
      btn.addEventListener('focus', handleEnter);
      btn.addEventListener('mouseleave', handleLeave);
      btn.addEventListener('blur', handleLeave);
      btn.addEventListener('click', () => {
        this.callbacks.onHoverCue?.(cue);
        this.setExternalHoverDistance(cue.distanceFromStartMeters);
        this.callbacks.onFlyTo({ lng: cue.lng, lat: cue.lat }, 16.5);
      });
      dom.cuesList.append(btn);
    }
  }

  private getActiveRoute(): AnalyzedRoute | null {
    if (!this.currentState?.comparison) return null;
    return this.currentState.activeRouteId === 'smooth'
      ? this.currentState.comparison.smooth
      : this.currentState.comparison.standard;
  }

  private ensureComparisonDom(): ComparisonDom {
    if (this.dom) return this.dom;

    const root = document.createElement('div');
    root.className = 'results-comparison';

    root.innerHTML = `
      <div class="results-hero-card">
        <div class="score-gauge score-gauge--good" data-ref="gauge" role="img" aria-label="Smoothness score">
          <svg class="score-gauge__svg" width="60" height="60" viewBox="0 0 60 60" aria-hidden="true" focusable="false">
            <circle class="score-gauge__track" cx="30" cy="30" r="${GAUGE_RADIUS}" />
            <circle
              class="score-gauge__arc"
              data-ref="gauge-arc"
              cx="30"
              cy="30"
              r="${GAUGE_RADIUS}"
              stroke-dasharray="${GAUGE_CIRCUMFERENCE.toFixed(2)}"
              stroke-dashoffset="${GAUGE_CIRCUMFERENCE.toFixed(2)}"
            />
          </svg>
          <span class="score-gauge__center" aria-hidden="true">
            <span class="score-gauge__value" data-ref="gauge-value">0</span>
            <span class="score-gauge__caption">/100</span>
          </span>
        </div>

        <div class="results-hero-body">
          <span class="results-hero-eyebrow" data-ref="hero-eyebrow">FahrrAdam Smooth</span>
          <p class="savings-headline" data-ref="savings-headline"></p>
          <p class="savings-note" data-ref="savings-note" hidden></p>
          <div class="route-eta-row" data-ref="route-eta-row" hidden>
            <span data-ref="route-eta-trip"></span>
            <span class="eta-pill">
              ${iconSvg('clock', 12)}
              <span data-ref="route-eta-arrive"></span>
            </span>
          </div>
          <div class="delta-pills" data-ref="delta-pills" aria-label="Smooth versus Standard deltas"></div>
        </div>
      </div>

      <div class="route-tabs" role="group" aria-label="Choose route to inspect">
        <button type="button" class="route-tab" id="tab-smooth" aria-pressed="true">
          <span class="route-tab-top">
            <span class="route-tab-name" data-ref="smooth-name">FahrrAdam Smooth</span>
            <span class="route-tab-check" aria-hidden="true">${iconSvg('check', 11)}</span>
          </span>
          <span class="route-tab-metric" data-ref="smooth-metric"></span>
          <span class="route-tab-sub" data-ref="smooth-sub"></span>
        </button>

        <button type="button" class="route-tab" id="tab-standard" aria-pressed="false">
          <span class="route-tab-top">
            <span class="route-tab-name" data-ref="standard-name">Standard Bike</span>
            <span class="route-tab-check" aria-hidden="true">${iconSvg('check', 11)}</span>
          </span>
          <span class="route-tab-metric" data-ref="standard-metric"></span>
          <span class="route-tab-sub" data-ref="standard-sub"></span>
        </button>
      </div>

      <div class="nav-cta-row">
        <button
          type="button"
          class="btn-start-nav"
          id="btn-start-navigation"
          title="Open live turn-by-turn navigation & ride preview (N)"
        >
          ${iconSvg('navigation', 18, 'btn-start-nav__icon')}
          <span data-ref="start-nav-label">Start Ride</span>
          <span class="btn-start-nav__meta" data-ref="start-nav-meta" hidden></span>
        </button>
      </div>

      <div class="stats-grid" aria-label="Route metrics">
        <button type="button" class="stat-box stat-box--action" data-ref="stat-cobble-btn">
          <span class="stat-head">
            <span class="stat-label">Cobble</span>
            <span class="stat-action-hint" data-ref="stat-cobble-hint" hidden aria-hidden="true">${iconSvg('arrow-up-right', 13)}</span>
          </span>
          <span class="stat-value" data-ref="stat-cobble"></span>
        </button>

        <div class="stat-box" data-ref="stat-lights-box" title="Signalized intersections & traffic lights">
          <span class="stat-head">
            ${iconSvg('traffic-light', 13, 'stat-head-icon')}
            <span class="stat-label">Lights</span>
          </span>
          <div class="stat-value-row">
            <span class="stat-value" data-ref="stat-lights"></span>
            <span class="signal-badge-proximity" data-ref="stat-lights-proximity" hidden></span>
          </div>
        </div>

        <div class="stat-box" title="Percentage of smooth asphalt & concrete surface">
          <span class="stat-head">
            ${iconSvg('gauge', 13, 'stat-head-icon')}
            <span class="stat-label" data-ref="stat-smooth-label">Bikeway</span>
          </span>
          <span class="stat-value" data-ref="stat-smooth-pct"></span>
        </div>

        <div class="stat-box" title="Total elevation gain">
          <span class="stat-head">
            ${iconSvg('mountain', 13, 'stat-head-icon')}
            <span class="stat-label">Climb</span>
          </span>
          <span class="stat-value" data-ref="stat-climb"></span>
        </div>
      </div>

      <div class="surface-card">
        <div class="surface-card__header">
          <h3 class="surface-card__title" data-ref="surface-card-title">Smoothness &amp; Surface</h3>
          <span class="coverage-pill" data-ref="coverage-note" hidden></span>
        </div>

        <div class="surface-bar" data-ref="surface-bar" role="img" aria-label="Surface quality distribution"></div>

        <div class="highlight-bar" data-ref="highlight-bar" hidden>
          <span class="highlight-bar__info">
            <span class="highlight-bar__swatch" data-ref="highlight-swatch" aria-hidden="true"></span>
            <span class="highlight-bar__label" data-ref="highlight-label"></span>
          </span>
          <div class="highlight-bar__actions">
            <button type="button" class="highlight-pill-btn highlight-pill-btn--primary" data-ref="highlight-jump">
              <span data-ref="highlight-jump-text">Jump</span>
              ${iconSvg('arrow-up-right', 13)}
            </button>
            <button type="button" class="highlight-pill-btn" data-ref="highlight-clear" aria-label="Clear surface highlight">
              <span>Clear</span>
            </button>
          </div>
        </div>

        <div class="surface-legend" data-ref="surface-legend" role="group" aria-label="Highlight surface category on map"></div>
      </div>

      <div class="elevation-chart-host" data-ref="elevation-host"></div>

      <details class="cues-details" data-ref="cues-details" hidden>
        <summary class="cues-summary" data-ref="cues-summary">
          <span class="cues-summary__left">
            ${iconSvg('list', 16, 'cues-summary__icon')}
            <span class="cues-summary__title">Turn-by-turn directions</span>
          </span>
          <span class="cues-summary__right">
            <span class="cues-count-badge" data-ref="cues-count">0</span>
            ${iconSvg('chevron-down', 16, 'cues-summary__chevron')}
          </span>
        </summary>
        <div class="cues-list" data-ref="cues-list"></div>
      </details>

      <div class="export-row" role="group" aria-label="Export and save route">
        <button type="button" class="action-tile" id="btn-export-gpx" title="Download GPX with turn waypoints">
          <span class="action-tile__icon" aria-hidden="true">${iconSvg('download', 18)}</span>
          <span class="action-tile__label">GPX</span>
        </button>
        <button type="button" class="action-tile" id="btn-export-geojson" title="Download analyzed GeoJSON">
          <span class="action-tile__icon" aria-hidden="true">${iconSvg('code', 18)}</span>
          <span class="action-tile__label">GeoJSON</span>
        </button>
        <button type="button" class="action-tile" id="btn-share" title="Copy shareable route link">
          <span class="action-tile__icon" aria-hidden="true">${iconSvg('share', 18)}</span>
          <span class="action-tile__label">Share</span>
        </button>
        <button type="button" class="action-tile action-tile--favorite" id="btn-favorite" aria-pressed="false" title="Save route to favorites">
          <span class="action-tile__icon" data-ref="fav-icon" aria-hidden="true">${iconSvg('star', 18)}</span>
          <span class="action-tile__label" data-ref="fav-label">Save</span>
        </button>
      </div>
    `;

    const surfaceBar = root.querySelector<HTMLDivElement>(
      '[data-ref="surface-bar"]',
    )!;
    const surfaceLegend = root.querySelector<HTMLDivElement>(
      '[data-ref="surface-legend"]',
    )!;
    const barSegments = new Map<SurfaceCategory, HTMLSpanElement>();
    const legendButtons = new Map<
      SurfaceCategory,
      { btn: HTMLButtonElement; dist: HTMLSpanElement; pct: HTMLSpanElement }
    >();

    for (const c of SURFACE_CATEGORIES) {
      const segSpan = document.createElement('span');
      segSpan.className = `surface-bar-seg surface-bar-seg--${c.key}`;
      segSpan.dataset['category'] = c.key;
      surfaceBar.append(segSpan);
      barSegments.set(c.key, segSpan);

      const legendBtn = document.createElement('button');
      legendBtn.type = 'button';
      legendBtn.className = 'legend-item-btn';
      legendBtn.dataset['category'] = c.key;
      legendBtn.setAttribute('aria-pressed', 'false');
      legendBtn.innerHTML = `
        <span class="legend-left">
          <span class="legend-swatch" style="background:${c.swatch}" aria-hidden="true"></span>
          <span class="legend-label">${escapeHtml(c.label)}</span>
        </span>
        <span class="legend-right">
          <span class="legend-dist"></span>
          <span class="legend-pct"></span>
        </span>
      `;
      const distEl = legendBtn.querySelector<HTMLSpanElement>('.legend-dist')!;
      const pctEl = legendBtn.querySelector<HTMLSpanElement>('.legend-pct')!;
      legendBtn.addEventListener('click', () => this.togglePinCategory(c.key));
      legendBtn.addEventListener('mouseenter', () => {
        if (!legendBtn.disabled) this.previewHoverCategory(c.key);
      });
      legendBtn.addEventListener('mouseleave', () =>
        this.previewHoverCategory(null),
      );
      surfaceLegend.append(legendBtn);
      legendButtons.set(c.key, { btn: legendBtn, dist: distEl, pct: pctEl });
    }

    const tabSmooth = root.querySelector<HTMLButtonElement>('#tab-smooth')!;
    const tabStandard = root.querySelector<HTMLButtonElement>('#tab-standard')!;
    const btnFavorite = root.querySelector<HTMLButtonElement>('#btn-favorite')!;
    const statCobbleBtn = root.querySelector<HTMLButtonElement>(
      '[data-ref="stat-cobble-btn"]',
    )!;
    const highlightJumpBtn = root.querySelector<HTMLButtonElement>(
      '[data-ref="highlight-jump"]',
    )!;
    const highlightClearBtn = root.querySelector<HTMLButtonElement>(
      '[data-ref="highlight-clear"]',
    )!;

    tabSmooth.addEventListener('click', () =>
      this.callbacks.onSelectRoute('smooth'),
    );
    tabStandard.addEventListener('click', () =>
      this.callbacks.onSelectRoute('standard'),
    );

    statCobbleBtn.addEventListener('click', () => {
      this.jumpToPinnedOrCategory('cobblestone');
    });

    highlightJumpBtn.addEventListener('click', () => {
      if (this.pinnedCategory) {
        this.jumpToPinnedOrCategory(this.pinnedCategory);
      }
    });

    highlightClearBtn.addEventListener('click', () => {
      this.clearHighlight();
    });

    root
      .querySelector<HTMLButtonElement>('#btn-start-navigation')
      ?.addEventListener('click', () => {
        const active = this.getActiveRoute();
        if (active) this.callbacks.onStartNavigation?.(active);
      });
    root
      .querySelector<HTMLButtonElement>('#btn-export-gpx')
      ?.addEventListener('click', () => {
        const active = this.getActiveRoute();
        if (active) this.callbacks.onExportGpx(active);
      });
    root
      .querySelector<HTMLButtonElement>('#btn-export-geojson')
      ?.addEventListener('click', () => {
        const active = this.getActiveRoute();
        if (active) this.callbacks.onExportGeoJson(active);
      });
    root
      .querySelector<HTMLButtonElement>('#btn-share')
      ?.addEventListener('click', () => {
        this.callbacks.onShare();
      });
    btnFavorite.addEventListener('click', () => {
      const active = this.getActiveRoute();
      if (active) this.callbacks.onToggleFavorite(active);
    });

    this.dom = {
      root,
      gauge: root.querySelector<HTMLDivElement>('[data-ref="gauge"]')!,
      gaugeArc: root.querySelector<SVGCircleElement>('[data-ref="gauge-arc"]')!,
      gaugeValue: root.querySelector<HTMLSpanElement>(
        '[data-ref="gauge-value"]',
      )!,
      heroEyebrow: root.querySelector<HTMLSpanElement>(
        '[data-ref="hero-eyebrow"]',
      )!,
      savingsHeadline: root.querySelector<HTMLParagraphElement>(
        '[data-ref="savings-headline"]',
      )!,
      savingsNote: root.querySelector<HTMLParagraphElement>(
        '[data-ref="savings-note"]',
      )!,
      routeEtaRow: root.querySelector<HTMLDivElement>(
        '[data-ref="route-eta-row"]',
      )!,
      routeEtaTrip: root.querySelector<HTMLSpanElement>(
        '[data-ref="route-eta-trip"]',
      )!,
      routeEtaArrive: root.querySelector<HTMLSpanElement>(
        '[data-ref="route-eta-arrive"]',
      )!,
      deltaPills: root.querySelector<HTMLDivElement>(
        '[data-ref="delta-pills"]',
      )!,
      tabSmooth,
      tabSmoothName: root.querySelector<HTMLSpanElement>(
        '[data-ref="smooth-name"]',
      )!,
      tabSmoothMetric: root.querySelector<HTMLSpanElement>(
        '[data-ref="smooth-metric"]',
      )!,
      tabSmoothSub: root.querySelector<HTMLSpanElement>(
        '[data-ref="smooth-sub"]',
      )!,
      tabStandard,
      tabStandardName: root.querySelector<HTMLSpanElement>(
        '[data-ref="standard-name"]',
      )!,
      tabStandardMetric: root.querySelector<HTMLSpanElement>(
        '[data-ref="standard-metric"]',
      )!,
      tabStandardSub: root.querySelector<HTMLSpanElement>(
        '[data-ref="standard-sub"]',
      )!,
      btnStartNav: root.querySelector<HTMLButtonElement>(
        '#btn-start-navigation',
      )!,
      btnStartNavLabel: root.querySelector<HTMLSpanElement>(
        '[data-ref="start-nav-label"]',
      )!,
      btnStartNavMeta: root.querySelector<HTMLSpanElement>(
        '[data-ref="start-nav-meta"]',
      )!,
      statCobbleBtn,
      statCobble: root.querySelector<HTMLSpanElement>(
        '[data-ref="stat-cobble"]',
      )!,
      statCobbleHint: root.querySelector<HTMLSpanElement>(
        '[data-ref="stat-cobble-hint"]',
      )!,
      statLightsBox: root.querySelector<HTMLDivElement>(
        '[data-ref="stat-lights-box"]',
      )!,
      statLights: root.querySelector<HTMLSpanElement>(
        '[data-ref="stat-lights"]',
      )!,
      statLightsProximity: root.querySelector<HTMLSpanElement>(
        '[data-ref="stat-lights-proximity"]',
      )!,
      statSmoothLabel: root.querySelector<HTMLSpanElement>(
        '[data-ref="stat-smooth-label"]',
      )!,
      statSmoothPct: root.querySelector<HTMLSpanElement>(
        '[data-ref="stat-smooth-pct"]',
      )!,
      statClimb: root.querySelector<HTMLSpanElement>(
        '[data-ref="stat-climb"]',
      )!,
      surfaceCardTitle: root.querySelector<HTMLHeadingElement>(
        '[data-ref="surface-card-title"]',
      )!,
      surfaceBar,
      barSegments,
      legendButtons,
      highlightBar: root.querySelector<HTMLDivElement>(
        '[data-ref="highlight-bar"]',
      )!,
      highlightSwatch: root.querySelector<HTMLSpanElement>(
        '[data-ref="highlight-swatch"]',
      )!,
      highlightLabel: root.querySelector<HTMLSpanElement>(
        '[data-ref="highlight-label"]',
      )!,
      highlightJumpBtn,
      highlightJumpText: root.querySelector<HTMLSpanElement>(
        '[data-ref="highlight-jump-text"]',
      )!,
      coverageNote: root.querySelector<HTMLSpanElement>(
        '[data-ref="coverage-note"]',
      )!,
      elevationHost: root.querySelector<HTMLDivElement>(
        '[data-ref="elevation-host"]',
      )!,
      cuesDetails: root.querySelector<HTMLDetailsElement>(
        '[data-ref="cues-details"]',
      )!,
      cuesCount: root.querySelector<HTMLSpanElement>('[data-ref="cues-count"]')!,
      cuesList: root.querySelector<HTMLDivElement>('[data-ref="cues-list"]')!,
      btnFavorite,
      favIcon: root.querySelector<HTMLSpanElement>('[data-ref="fav-icon"]')!,
      favLabel: root.querySelector<HTMLSpanElement>('[data-ref="fav-label"]')!,
    };

    this.container.append(root);
    return this.dom;
  }
}
