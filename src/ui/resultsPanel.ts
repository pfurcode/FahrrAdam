import { ElevationChart } from '../map/elevationChart';
import type {
  AnalyzedRoute,
  LngLat,
  RouteComparison,
  RouteId,
  RoutingPrefs,
  SurfaceCategory,
  TurnInstruction,
  TurnManeuver,
} from '../types';
import {
  escapeHtml,
  formatDeltaDistance,
  formatDistance,
  formatDuration,
} from '../utils/html';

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

const SURFACE_CATEGORIES: ReadonlyArray<{
  key: SurfaceCategory;
  label: string;
  shortLabel: string;
  swatch: string;
}> = [
  {
    key: 'smooth',
    label: 'Smooth asphalt/concrete',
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
    label: 'Cobblestone / rough',
    shortLabel: 'Cobblestone',
    swatch: 'var(--surface-cobble)',
  },
  {
    key: 'unpaved',
    label: 'Unpaved / gravel',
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

function maneuverIcon(maneuver: TurnManeuver): string {
  switch (maneuver) {
    case 'turn-left':
      return '↰';
    case 'slight-left':
    case 'keep-left':
      return '↖';
    case 'sharp-left':
      return '↙';
    case 'turn-right':
      return '↱';
    case 'slight-right':
    case 'keep-right':
      return '↗';
    case 'sharp-right':
      return '↘';
    case 'u-turn':
      return '↺';
    case 'roundabout':
      return '◎';
    case 'arrive':
      return '🏁';
    default:
      return '↑';
  }
}

function buildSavingsText(
  smooth: AnalyzedRoute,
  standard: AnalyzedRoute,
  prefs: RoutingPrefs,
): string {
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
  if (savedCobble > 10) wins.push(`${formatDistance(savedCobble)} fewer cobblestones`);
  if (savedPavers > 50 && prefs.avoidPavingStones) {
    wins.push(`${formatDistance(savedPavers)} fewer paving stones`);
  }
  if (savedLights > 0) {
    wins.push(`${savedLights} fewer traffic light${savedLights === 1 ? '' : 's'}`);
  }

  if (wins.length === 0) {
    if (smooth.surfaceStats.cobblestone < 10 && smooth.trafficLightJunctions.length <= 3) {
      return 'Already a very smooth, low-signal route — standard and FahrrAdam routes are nearly identical.';
    }
    return `Smoothness score ${smooth.smoothnessScore}/100 (${formatDistance(
      smooth.surfaceStats.cobblestone,
    )} cobblestone, ${smooth.trafficLightJunctions.length} traffic lights).`;
  }

  const detourNote =
    deltaDist > 20
      ? ` for +${formatDistance(deltaDist)}`
      : deltaDist < -20
        ? ` and ${formatDistance(Math.abs(deltaDist))} shorter`
        : ' with virtually no extra distance';

  return `✨ Avoided ${wins.join(' & ')}${detourNote}.`;
}

interface ComparisonDom {
  root: HTMLDivElement;
  scoreBadge: HTMLSpanElement;
  savingsBanner: HTMLDivElement;
  deltaPills: HTMLDivElement;
  tabSmooth: HTMLButtonElement;
  tabSmoothMetric: HTMLSpanElement;
  tabSmoothSub: HTMLSpanElement;
  tabStandard: HTMLButtonElement;
  tabStandardMetric: HTMLSpanElement;
  tabStandardSub: HTMLSpanElement;
  statCobbleBtn: HTMLButtonElement;
  statCobble: HTMLSpanElement;
  statCobbleHint: HTMLSpanElement;
  statLights: HTMLSpanElement;
  statScore: HTMLSpanElement;
  statClimb: HTMLSpanElement;
  surfaceBar: HTMLDivElement;
  barSegments: Map<SurfaceCategory, HTMLSpanElement>;
  legendButtons: Map<SurfaceCategory, { btn: HTMLButtonElement; val: HTMLSpanElement }>;
  highlightBar: HTMLDivElement;
  highlightLabel: HTMLSpanElement;
  highlightJumpBtn: HTMLButtonElement;
  coverageNote: HTMLParagraphElement;
  elevationHost: HTMLDivElement;
  cuesDetails: HTMLDetailsElement;
  cuesSummary: HTMLElement;
  cuesList: HTMLDivElement;
  btnFavorite: HTMLButtonElement;
}

export class ResultsPanel {
  private container: HTMLElement;
  private callbacks: ResultsPanelCallbacks;
  private statusSlot: HTMLDivElement;
  private dom: ComparisonDom | null = null;
  private elevationChart: ElevationChart | null = null;
  private currentState: ResultsPanelState | null = null;
  private lastRenderedRouteRef: AnalyzedRoute | null = null;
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

    if (state.loading) {
      this.hideComparison();
      this.statusSlot.hidden = false;
      this.statusSlot.innerHTML = `
        <div class="status-banner">
          <progress aria-label="Calculating route" class="loading-spinner"></progress>
          <span>Calculating smooth route &amp; comparing against standard bike routing…</span>
        </div>
      `;
      return;
    }

    if (state.error) {
      this.hideComparison();
      this.clearHighlight();
      this.statusSlot.hidden = false;
      this.statusSlot.innerHTML = `
        <div class="status-banner status-banner--error" role="alert">
          <span class="error-banner-text">⚠️ ${escapeHtml(state.error)}</span>
          ${
            this.callbacks.onRetry
              ? '<button type="button" class="btn btn--sm error-retry-btn" id="btn-retry-route">↻ Retry</button>'
              : ''
          }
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
        <div class="status-banner">
          Pick a Hamburg demo above, search any address worldwide, or tap the map to place Start &amp; Destination.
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
    const total = Math.max(1, active.distanceMeters);

    // Auto-clear pinned category if the newly active route has 0 m of that category
    if (this.pinnedCategory !== null && active.surfaceStats[this.pinnedCategory] <= 0) {
      this.clearHighlight();
    }

    dom.scoreBadge.textContent = `Score ${active.smoothnessScore}/100`;
    dom.savingsBanner.textContent = buildSavingsText(smooth, standard, state.prefs);

    this.renderDeltaPills(dom.deltaPills, smooth, standard);

    // Route tabs (updated in-place so active button keeps keyboard focus!)
    dom.tabSmooth.setAttribute('aria-pressed', String(state.activeRouteId === 'smooth'));
    dom.tabSmoothMetric.textContent = `${formatDistance(smooth.distanceMeters)} · ${formatDuration(smooth.durationSeconds)}`;
    dom.tabSmoothSub.textContent = `${Math.round(smooth.surfaceStats.cobblestone)} m cobble · ${smooth.trafficLightJunctions.length} lights`;

    dom.tabStandard.setAttribute('aria-pressed', String(state.activeRouteId === 'standard'));
    dom.tabStandardMetric.textContent = `${formatDistance(standard.distanceMeters)} · ${formatDuration(standard.durationSeconds)}`;
    dom.tabStandardSub.textContent = `${Math.round(standard.surfaceStats.cobblestone)} m cobble · ${standard.trafficLightJunctions.length} lights`;

    // Key stats with WCAG AA high-contrast text classes
    const cobbleMeters = active.surfaceStats.cobblestone;
    const cobbleClass =
      cobbleMeters < 25
        ? 'stat-value--good'
        : cobbleMeters < 200
          ? 'stat-value--warn'
          : 'stat-value--bad';
    const scoreClass =
      active.smoothnessScore >= 75
        ? 'stat-value--good'
        : active.smoothnessScore >= 55
          ? 'stat-value--warn'
          : 'stat-value--bad';

    dom.statCobble.textContent = formatDistance(cobbleMeters);
    dom.statCobble.className = `stat-value ${cobbleClass}`;
    const hasCobble = cobbleMeters > 0;
    dom.statCobbleBtn.disabled = !hasCobble;
    dom.statCobbleBtn.title = hasCobble
      ? 'Click to highlight and jump to cobblestone segments on the map'
      : 'No cobblestone segments on this route';
    dom.statCobbleHint.hidden = !hasCobble;

    dom.statLights.textContent = String(active.trafficLightJunctions.length);

    dom.statScore.textContent = `${active.smoothnessScore}/100`;
    dom.statScore.className = `stat-value ${scoreClass}`;

    dom.statClimb.textContent = `↗ ${Math.round(active.ascendMeters)} m`;

    // Visual-only surface stacked bar + interactive legend (patched in-place to preserve focus)
    const barSummaryParts: string[] = [];
    for (const c of SURFACE_CATEGORIES) {
      const meters = active.surfaceStats[c.key];
      const pct = (meters / total) * 100;
      const segSpan = dom.barSegments.get(c.key);
      if (segSpan) {
        if (pct <= 0.1) {
          segSpan.hidden = true;
          segSpan.style.width = '0%';
        } else {
          segSpan.hidden = false;
          segSpan.style.width = `${pct.toFixed(2)}%`;
          segSpan.title = `${c.label}: ${formatDistance(meters)} (${Math.round(pct)}%)`;
          barSummaryParts.push(`${c.shortLabel} ${Math.round(pct)}%`);
        }
      }

      const legendEntry = dom.legendButtons.get(c.key);
      if (legendEntry) {
        const showItem = meters > 0 || c.key === 'smooth' || c.key === 'cobblestone';
        legendEntry.btn.hidden = !showItem;
        legendEntry.btn.disabled = meters <= 0;
        legendEntry.val.textContent = `${formatDistance(meters)} (${Math.round(pct)}%)`;
      }
    }
    dom.surfaceBar.setAttribute(
      'aria-label',
      barSummaryParts.length > 0
        ? `Surface distribution: ${barSummaryParts.join(', ')}`
        : 'Surface quality distribution',
    );

    this.syncHighlightClasses();

    // OSM surface tag coverage note
    const knownPct = Math.round(active.knownSurfaceFraction * 100);
    if (knownPct < 75) {
      dom.coverageNote.hidden = false;
      dom.coverageNote.textContent = `OSM surface tags cover ${knownPct}% of this route (untagged segments default to neutral).`;
    } else {
      dom.coverageNote.hidden = true;
    }

    // Favorite toggle button state
    dom.btnFavorite.setAttribute('aria-pressed', String(state.isFavorited));
    dom.btnFavorite.textContent = state.isFavorited ? '★ Saved' : '☆ Save';
    dom.btnFavorite.title = state.isFavorited
      ? 'Remove route from saved favorites'
      : 'Save route to favorites';

    // Only re-render ElevationChart & Turn Cues when the active route object actually changed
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
    this.container.innerHTML = '';
  }

  private hideComparison(): void {
    if (this.dom) {
      this.dom.root.hidden = true;
    }
  }

  private clearHighlight(): void {
    const hadHighlight = this.pinnedCategory !== null || this.hoveredCategory !== null;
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

    const catMeta = SURFACE_CATEGORIES.find((c) => c.key === this.pinnedCategory);
    this.dom.highlightBar.hidden = false;
    this.dom.highlightLabel.textContent = `Highlighting: ${catMeta?.shortLabel ?? this.pinnedCategory}`;

    if (this.lastFocusedSegment && this.lastFocusedSegment.total > 0) {
      this.dom.highlightJumpBtn.textContent = `Next (${this.lastFocusedSegment.index + 1}/${this.lastFocusedSegment.total})`;
    } else {
      this.dom.highlightJumpBtn.textContent = 'Jump to segment';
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
          this.callbacks.onHoverPoint(pt ? { lng: pt.lng, lat: pt.lat } : null);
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
    const pills: Array<{ text: string; tone: 'good' | 'warn' | 'bad' | 'neutral' }> = [];

    const deltaCobble = Math.round(
      smooth.surfaceStats.cobblestone - standard.surfaceStats.cobblestone,
    );
    if (deltaCobble <= -10) {
      pills.push({ text: `${formatDeltaDistance(deltaCobble)} cobble`, tone: 'good' });
    } else if (deltaCobble >= 10) {
      pills.push({ text: `${formatDeltaDistance(deltaCobble)} cobble`, tone: 'bad' });
    }

    const deltaLights =
      smooth.trafficLightJunctions.length - standard.trafficLightJunctions.length;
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

    const deltaDist = Math.round(smooth.distanceMeters - standard.distanceMeters);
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
    dom.cuesSummary.textContent = `Turn-by-turn directions (${cues.length})`;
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
        <span class="cue-icon" aria-hidden="true">${maneuverIcon(cue.maneuver)}</span>
        <span class="cue-main">
          <span class="cue-text">${escapeHtml(cue.text)}</span>
          ${legText}
        </span>
        <span class="cue-meta">
          <span class="cue-surface-dot surface-bar-seg--${cue.surfaceCategory}" aria-hidden="true"></span>
          <span>${escapeHtml(formatDistance(cue.distanceFromStartMeters))}</span>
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
      <div class="section-heading">
        <h2 class="section-title">Route Comparison</h2>
        <span class="control-value" data-ref="score-badge"></span>
      </div>

      <div class="savings-banner" data-ref="savings-banner"></div>
      <div class="delta-pills" data-ref="delta-pills" aria-label="Smooth vs Standard deltas"></div>

      <div class="route-tabs" role="group" aria-label="Choose route to inspect">
        <button type="button" class="route-tab" id="tab-smooth" aria-pressed="true">
          <span class="route-tab-name">FahrrAdam Smooth</span>
          <span class="route-tab-metric" data-ref="smooth-metric"></span>
          <span class="route-tab-sub" data-ref="smooth-sub"></span>
        </button>

        <button type="button" class="route-tab" id="tab-standard" aria-pressed="false">
          <span class="route-tab-name">Standard Bike</span>
          <span class="route-tab-metric" data-ref="standard-metric"></span>
          <span class="route-tab-sub" data-ref="standard-sub"></span>
        </button>
      </div>

      <div class="stats-grid">
        <button type="button" class="stat-box stat-box--action" data-ref="stat-cobble-btn">
          <span class="stat-label">Cobblestone</span>
          <span class="stat-value" data-ref="stat-cobble"></span>
          <span class="stat-action-hint" data-ref="stat-cobble-hint" hidden>Inspect →</span>
        </button>
        <div class="stat-box">
          <span class="stat-label">Traffic lights</span>
          <span class="stat-value" data-ref="stat-lights"></span>
        </div>
        <div class="stat-box">
          <span class="stat-label">Smooth score</span>
          <span class="stat-value" data-ref="stat-score"></span>
        </div>
        <div class="stat-box">
          <span class="stat-label">Climb</span>
          <span class="stat-value" data-ref="stat-climb"></span>
        </div>
      </div>

      <div class="surface-breakdown">
        <div class="surface-bar" data-ref="surface-bar" role="img" aria-label="Surface quality distribution"></div>
        <div class="surface-legend" data-ref="surface-legend" role="group" aria-label="Highlight surface category on map"></div>
        <div class="highlight-bar" data-ref="highlight-bar" hidden>
          <span class="highlight-bar__label" data-ref="highlight-label"></span>
          <div class="highlight-bar__actions">
            <button type="button" class="btn btn--sm" data-ref="highlight-jump">Jump to segment</button>
            <button type="button" class="btn btn--sm" data-ref="highlight-clear">Clear</button>
          </div>
        </div>
        <p class="control-hint" data-ref="coverage-note" hidden></p>
      </div>

      <div class="elevation-chart-host" data-ref="elevation-host"></div>

      <details class="cues-details" data-ref="cues-details" hidden>
        <summary class="cues-summary" data-ref="cues-summary">Turn-by-turn directions</summary>
        <div class="cues-list" data-ref="cues-list"></div>
      </details>

      <div class="nav-cta-row">
        <button
          type="button"
          class="btn btn--nav"
          id="btn-start-navigation"
          title="Open live turn-by-turn navigation & ride preview (N)"
        >
          🧭 Start Turn-by-Turn Navigation
        </button>
      </div>

      <div class="export-row">
        <button type="button" class="btn btn--primary" id="btn-export-gpx" title="Download GPX with turn waypoints">
          ⬇ GPX
        </button>
        <button type="button" class="btn" id="btn-export-geojson" title="Download analyzed GeoJSON">
          GeoJSON
        </button>
        <button type="button" class="btn" id="btn-share" title="Copy shareable route link">
          🔗 Share
        </button>
        <button type="button" class="btn" id="btn-favorite" aria-pressed="false" title="Save route to favorites">
          ☆ Save
        </button>
      </div>
    `;

    const surfaceBar = root.querySelector<HTMLDivElement>('[data-ref="surface-bar"]')!;
    const surfaceLegend = root.querySelector<HTMLDivElement>('[data-ref="surface-legend"]')!;
    const barSegments = new Map<SurfaceCategory, HTMLSpanElement>();
    const legendButtons = new Map<
      SurfaceCategory,
      { btn: HTMLButtonElement; val: HTMLSpanElement }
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
          <span>${escapeHtml(c.label)}</span>
        </span>
        <span class="legend-val"></span>
      `;
      const valEl = legendBtn.querySelector<HTMLSpanElement>('.legend-val')!;
      legendBtn.addEventListener('click', () => this.togglePinCategory(c.key));
      legendBtn.addEventListener('mouseenter', () => {
        if (!legendBtn.disabled) this.previewHoverCategory(c.key);
      });
      legendBtn.addEventListener('mouseleave', () => this.previewHoverCategory(null));
      surfaceLegend.append(legendBtn);
      legendButtons.set(c.key, { btn: legendBtn, val: valEl });
    }

    const tabSmooth = root.querySelector<HTMLButtonElement>('#tab-smooth')!;
    const tabStandard = root.querySelector<HTMLButtonElement>('#tab-standard')!;
    const btnFavorite = root.querySelector<HTMLButtonElement>('#btn-favorite')!;
    const statCobbleBtn = root.querySelector<HTMLButtonElement>('[data-ref="stat-cobble-btn"]')!;
    const highlightJumpBtn = root.querySelector<HTMLButtonElement>('[data-ref="highlight-jump"]')!;
    const highlightClearBtn = root.querySelector<HTMLButtonElement>('[data-ref="highlight-clear"]')!;

    tabSmooth.addEventListener('click', () => this.callbacks.onSelectRoute('smooth'));
    tabStandard.addEventListener('click', () => this.callbacks.onSelectRoute('standard'));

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

    root.querySelector<HTMLButtonElement>('#btn-start-navigation')?.addEventListener('click', () => {
      const active = this.getActiveRoute();
      if (active) this.callbacks.onStartNavigation?.(active);
    });
    root.querySelector<HTMLButtonElement>('#btn-export-gpx')?.addEventListener('click', () => {
      const active = this.getActiveRoute();
      if (active) this.callbacks.onExportGpx(active);
    });
    root.querySelector<HTMLButtonElement>('#btn-export-geojson')?.addEventListener('click', () => {
      const active = this.getActiveRoute();
      if (active) this.callbacks.onExportGeoJson(active);
    });
    root.querySelector<HTMLButtonElement>('#btn-share')?.addEventListener('click', () => {
      this.callbacks.onShare();
    });
    btnFavorite.addEventListener('click', () => {
      const active = this.getActiveRoute();
      if (active) this.callbacks.onToggleFavorite(active);
    });

    this.dom = {
      root,
      scoreBadge: root.querySelector<HTMLSpanElement>('[data-ref="score-badge"]')!,
      savingsBanner: root.querySelector<HTMLDivElement>('[data-ref="savings-banner"]')!,
      deltaPills: root.querySelector<HTMLDivElement>('[data-ref="delta-pills"]')!,
      tabSmooth,
      tabSmoothMetric: root.querySelector<HTMLSpanElement>('[data-ref="smooth-metric"]')!,
      tabSmoothSub: root.querySelector<HTMLSpanElement>('[data-ref="smooth-sub"]')!,
      tabStandard,
      tabStandardMetric: root.querySelector<HTMLSpanElement>('[data-ref="standard-metric"]')!,
      tabStandardSub: root.querySelector<HTMLSpanElement>('[data-ref="standard-sub"]')!,
      statCobbleBtn,
      statCobble: root.querySelector<HTMLSpanElement>('[data-ref="stat-cobble"]')!,
      statCobbleHint: root.querySelector<HTMLSpanElement>('[data-ref="stat-cobble-hint"]')!,
      statLights: root.querySelector<HTMLSpanElement>('[data-ref="stat-lights"]')!,
      statScore: root.querySelector<HTMLSpanElement>('[data-ref="stat-score"]')!,
      statClimb: root.querySelector<HTMLSpanElement>('[data-ref="stat-climb"]')!,
      surfaceBar,
      barSegments,
      legendButtons,
      highlightBar: root.querySelector<HTMLDivElement>('[data-ref="highlight-bar"]')!,
      highlightLabel: root.querySelector<HTMLSpanElement>('[data-ref="highlight-label"]')!,
      highlightJumpBtn,
      coverageNote: root.querySelector<HTMLParagraphElement>('[data-ref="coverage-note"]')!,
      elevationHost: root.querySelector<HTMLDivElement>('[data-ref="elevation-host"]')!,
      cuesDetails: root.querySelector<HTMLDetailsElement>('[data-ref="cues-details"]')!,
      cuesSummary: root.querySelector<HTMLElement>('[data-ref="cues-summary"]')!,
      cuesList: root.querySelector<HTMLDivElement>('[data-ref="cues-list"]')!,
      btnFavorite,
    };

    this.container.append(root);
    return this.dom;
  }
}
