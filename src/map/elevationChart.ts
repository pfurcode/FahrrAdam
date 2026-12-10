import { haversineMeters } from '../routing/routeAnalyzer';
import type { AnalyzedRoute, ElevationPoint, SurfaceCategory } from '../types';
import { iconSvg } from '../ui/icons';
import { escapeHtml, formatDistance } from '../utils/html';

export interface ElevationChartCallbacks {
  onHover: (pt: ElevationPoint | null) => void;
  onSelect?: (pt: ElevationPoint) => void;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const VIEW_W = 360;
const VIEW_H = 122;
const PAD_LEFT = 36;
const PAD_RIGHT = 10;
const PAD_TOP = 12;
const PAD_BOTTOM = 22;
const PLOT_W = VIEW_W - PAD_LEFT - PAD_RIGHT;
const PLOT_H = VIEW_H - PAD_TOP - PAD_BOTTOM;

const ALL_CATEGORIES: readonly SurfaceCategory[] = [
  'smooth',
  'paving_stones',
  'cobblestone',
  'unpaved',
  'unknown',
];

const SURFACE_CSS_COLOR: Record<SurfaceCategory, string> = {
  smooth: 'var(--surface-smooth, #10b981)',
  paving_stones: 'var(--surface-pavers, #f59e0b)',
  cobblestone: 'var(--surface-cobble, #ef4444)',
  unpaved: 'var(--surface-unpaved, #d97706)',
  unknown: 'var(--surface-unknown, #8e8e93)',
};

const SURFACE_SHORT_LABELS: Record<SurfaceCategory, string> = {
  smooth: 'Smooth',
  paving_stones: 'Paving stones',
  cobblestone: 'Cobblestone',
  unpaved: 'Unpaved',
  unknown: 'Untagged',
};

const IDLE_READOUT_TEXT = 'Scrub profile to inspect on map';

let nextChartInstanceId = 1;

function ensureElevationFallbackStyles(): void {
  if (typeof document === 'undefined') return;
  if (document.getElementById('fahrr-elevation-fallback-styles')) return;

  const style = document.createElement('style');
  style.id = 'fahrr-elevation-fallback-styles';
  style.textContent = `
:where(.elevation-chart) {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  padding: 0.85rem;
  border-radius: var(--r-md, 0.95rem);
  background: var(--bg-card, #ffffff);
  border: 1px solid var(--border-color, rgba(17, 19, 21, 0.09));
}
:where(.elevation-chart__header) {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.35rem 0.6rem;
}
:where(.elevation-chart__title-group) {
  display: inline-flex;
  align-items: center;
  gap: 0.38rem;
  font-size: 0.82rem;
  font-weight: 700;
  color: var(--text-primary, #111315);
}
:where(.elevation-chart__metrics) {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.45rem;
  font-size: 0.74rem;
  font-variant-numeric: tabular-nums;
  color: var(--text-secondary, #5c6370);
}
:where(.elevation-chart__metric strong) {
  color: var(--text-primary, #111315);
  font-weight: 700;
}
:where(.elevation-chart__grade-badge) {
  display: inline-flex;
  align-items: center;
  padding: 0.1rem 0.45rem;
  border-radius: 9999px;
  background: var(--bg-subtle, #e9eaef);
  color: var(--text-primary, #111315);
  font-size: 0.7rem;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
:where(.elevation-chart__svg-wrap) {
  position: relative;
  border-radius: 0.65rem;
  background: var(--bg-surface, #f2f2f7);
  padding: 0.25rem 0.2rem 0.1rem;
  touch-action: pan-y;
}
:where(.elevation-chart__svg) {
  display: block;
  inline-size: 100%;
  block-size: auto;
  cursor: crosshair;
  outline: none;
  border-radius: 0.5rem;
}
:where(.elevation-chart__svg:focus-visible) {
  outline: 2px solid var(--brand, #00875a);
  outline-offset: 2px;
}
:where(.elevation-chart__grid) {
  stroke: var(--border-color, rgba(17, 19, 21, 0.09));
  stroke-width: 1;
  stroke-dasharray: 2 3;
}
:where(.elevation-chart__axis-label) {
  fill: var(--text-tertiary, #868e9a);
  font-size: 9px;
  font-family: inherit;
  font-variant-numeric: tabular-nums;
  user-select: none;
}
:where(.elevation-chart__crosshair-line) {
  stroke: var(--text-secondary, #5c6370);
  stroke-width: 1.25;
  stroke-dasharray: 2.5 2.5;
  pointer-events: none;
}
:where(.elevation-chart__crosshair-halo) {
  pointer-events: none;
}
:where(.elevation-chart__crosshair-dot) {
  stroke: var(--bg-card, #ffffff);
  stroke-width: 2;
  pointer-events: none;
}
:where(.elevation-chart__readout) {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.35rem;
  min-block-size: 1.75rem;
  padding: 0.26rem 0.65rem;
  border-radius: 9999px;
  background: var(--bg-surface, #f2f2f7);
  font-size: 0.74rem;
  font-variant-numeric: tabular-nums;
  color: var(--text-secondary, #5c6370);
}
:where(.elevation-chart__readout--active) {
  color: var(--text-primary, #111315);
}
:where(.elevation-chart__surface-pill) {
  display: inline-flex;
  align-items: center;
  gap: 0.32rem;
  font-weight: 600;
}
:where(.elevation-chart__swatch) {
  inline-size: 0.5rem;
  block-size: 0.5rem;
  border-radius: 9999px;
  flex-shrink: 0;
}
:where(.elevation-chart__empty) {
  font-size: 0.78rem;
  color: var(--text-secondary, #5c6370);
  padding: 0.75rem;
  border-radius: var(--r-md, 0.95rem);
  background: var(--bg-card, #ffffff);
  border: 1px dashed var(--border-color, rgba(17, 19, 21, 0.14));
  text-align: center;
}
`;
  document.head.append(style);
}

/**
 * Extracts and sanitizes elevation points from an AnalyzedRoute, falling back
 * to synthesizing cumulative distances from 3D coordinates when needed.
 */
export function normalizeElevationPoints(route: AnalyzedRoute): ElevationPoint[] {
  const raw = route.elevationProfile;
  if (Array.isArray(raw) && raw.length >= 2) {
    const valid: ElevationPoint[] = [];
    for (const pt of raw) {
      if (
        Number.isFinite(pt.distanceMeters) &&
        Number.isFinite(pt.lng) &&
        Number.isFinite(pt.lat)
      ) {
        valid.push({
          ...pt,
          elevationMeters: Number.isFinite(pt.elevationMeters) ? pt.elevationMeters : 0,
          gradePercent: Number.isFinite(pt.gradePercent) ? pt.gradePercent : 0,
          category: pt.category ?? 'unknown',
        });
      }
    }
    if (valid.length >= 2) return valid;
  }

  // Graceful fallback if elevationProfile is missing but 3D coordinates exist
  const coords = route.coordinates;
  if (!Array.isArray(coords) || coords.length < 2) return [];
  const synthesized: ElevationPoint[] = [];
  let cumDist = 0;
  for (let i = 0; i < coords.length; i++) {
    const [lng, lat, rawEle] = coords[i];
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    const ele = Number.isFinite(rawEle) ? rawEle : 0;
    if (synthesized.length > 0) {
      const prev = synthesized[synthesized.length - 1];
      cumDist += haversineMeters(prev.lng, prev.lat, lng, lat);
    }
    synthesized.push({
      distanceMeters: cumDist,
      elevationMeters: ele,
      gradePercent: 0,
      lng,
      lat,
      coordIndex: i,
      category: 'unknown',
    });
  }
  return synthesized.length >= 2 ? synthesized : [];
}

/** Formats a slope grade percentage with explicit sign and zero-tolerance clamping. */
export function formatGrade(gradePercent: number): string {
  if (!Number.isFinite(gradePercent) || Math.abs(gradePercent) < 0.05) return '0.0%';
  return `${gradePercent > 0 ? '+' : ''}${gradePercent.toFixed(1)}%`;
}

/** Binary-searches sorted elevation points for the index nearest `targetDist`. */
export function findNearestIndexByDistance(
  points: readonly ElevationPoint[],
  targetDist: number,
): number {
  if (points.length === 0) return -1;
  if (points.length === 1 || !Number.isFinite(targetDist)) return 0;

  let lo = 0;
  let hi = points.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (points[mid].distanceMeters < targetDist) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  if (lo > 0) {
    const prevDiff = Math.abs(points[lo - 1].distanceMeters - targetDist);
    const curDiff = Math.abs(points[lo].distanceMeters - targetDist);
    if (prevDiff < curDiff) return lo - 1;
  }
  return lo;
}

export class ElevationChart {
  private container: HTMLElement;
  private callbacks: ElevationChartCallbacks;
  private readonly instanceId: number;
  private points: ElevationPoint[] = [];
  private minDist = 0;
  private distSpan = 1;
  private yMin = 0;
  private ySpan = 4;

  private svgEl: SVGSVGElement | null = null;
  private crosshairLine: SVGLineElement | null = null;
  private crosshairHalo: SVGCircleElement | null = null;
  private crosshairDot: SVGCircleElement | null = null;
  private readoutEl: HTMLDivElement | null = null;
  private activeIndex: number | null = null;
  private isPointerDown = false;
  private destroyed = false;

  private readonly onPointerMove = (e: PointerEvent): void => {
    if (this.destroyed || this.points.length < 2) return;
    const idx = this.clientXToPointIndex(e.clientX);
    if (idx === null) return;
    this.setActiveIndex(idx, true);
  };

  private readonly onPointerDown = (e: PointerEvent): void => {
    if (this.destroyed || this.points.length < 2) return;
    this.isPointerDown = true;
    const idx = this.clientXToPointIndex(e.clientX);
    if (idx !== null) {
      this.setActiveIndex(idx, true);
    }
  };

  private readonly onPointerUp = (): void => {
    this.isPointerDown = false;
  };

  private readonly onPointerCancel = (): void => {
    if (this.destroyed) return;
    this.isPointerDown = false;
    if (document.activeElement !== this.svgEl) {
      this.clearActiveIndex(true);
    }
  };

  private readonly onPointerLeave = (): void => {
    if (this.destroyed) return;
    this.isPointerDown = false;
    if (document.activeElement !== this.svgEl) {
      this.clearActiveIndex(true);
    }
  };

  private readonly onClick = (e: MouseEvent): void => {
    if (this.destroyed || this.points.length < 2) return;
    const idx = this.clientXToPointIndex(e.clientX);
    if (idx === null) return;
    this.setActiveIndex(idx, true);
    this.callbacks.onSelect?.(this.points[idx]);
  };

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (this.destroyed || this.points.length < 2) return;
    const step = Math.max(
      1,
      Math.round(this.points.length * (e.shiftKey ? 0.1 : 0.025)),
    );
    const cur = this.activeIndex ?? 0;

    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      this.setActiveIndex(Math.min(this.points.length - 1, cur + step), true);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      this.setActiveIndex(Math.max(0, cur - step), true);
    } else if (e.key === 'Home') {
      e.preventDefault();
      this.setActiveIndex(0, true);
    } else if (e.key === 'End') {
      e.preventDefault();
      this.setActiveIndex(this.points.length - 1, true);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      const pt = this.points[this.activeIndex ?? 0];
      if (pt) this.callbacks.onSelect?.(pt);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      this.clearActiveIndex(true);
    }
  };

  private readonly onFocus = (): void => {
    if (this.destroyed || this.points.length < 2) return;
    if (this.activeIndex === null) {
      this.setActiveIndex(0, true);
    }
  };

  private readonly onBlur = (): void => {
    if (this.destroyed) return;
    if (!this.isPointerDown) {
      this.clearActiveIndex(true);
    }
  };

  constructor(container: HTMLElement, callbacks: ElevationChartCallbacks) {
    ensureElevationFallbackStyles();
    this.container = container;
    this.callbacks = callbacks;
    this.instanceId = nextChartInstanceId++;
  }

  public render(route: AnalyzedRoute): void {
    if (this.destroyed) return;
    this.detachSvgListeners();
    this.activeIndex = null;
    this.isPointerDown = false;
    this.points = normalizeElevationPoints(route);

    if (this.points.length < 2) {
      this.svgEl = null;
      this.crosshairLine = null;
      this.crosshairHalo = null;
      this.crosshairDot = null;
      this.readoutEl = null;
      this.container.innerHTML = `<div class="elevation-chart__empty">No elevation profile available for this route.</div>`;
      return;
    }

    this.minDist = this.points[0].distanceMeters;
    const maxDist = this.points[this.points.length - 1].distanceMeters;
    this.distSpan = Math.max(1, maxDist - this.minDist);

    let rawMin = Number.POSITIVE_INFINITY;
    let rawMax = Number.NEGATIVE_INFINITY;
    for (const pt of this.points) {
      if (pt.elevationMeters < rawMin) rawMin = pt.elevationMeters;
      if (pt.elevationMeters > rawMax) rawMax = pt.elevationMeters;
    }
    if (!Number.isFinite(rawMin) || !Number.isFinite(rawMax)) {
      rawMin = 0;
      rawMax = 0;
    }

    const rawSpan = rawMax - rawMin;
    if (rawSpan < 4) {
      const mid = (rawMin + rawMax) / 2;
      this.yMin = mid - 2;
      this.ySpan = 4;
    } else {
      const pad = rawSpan * 0.14;
      this.yMin = rawMin - pad;
      this.ySpan = Math.max(4, rawSpan + pad * 2);
    }

    const stats = route.elevationStats;
    const ascend = Number.isFinite(stats?.ascendMeters)
      ? Math.round(stats.ascendMeters)
      : Math.round(route.ascendMeters || 0);
    const descend = Number.isFinite(stats?.descendMeters)
      ? Math.round(stats.descendMeters)
      : Math.round(route.descendMeters || 0);
    const minEle = Number.isFinite(stats?.minElevationMeters)
      ? Math.round(stats.minElevationMeters)
      : Math.round(rawMin);
    const maxEle = Number.isFinite(stats?.maxElevationMeters)
      ? Math.round(stats.maxElevationMeters)
      : Math.round(rawMax);
    const maxGrade = Number.isFinite(stats?.maxGradePercent)
      ? stats.maxGradePercent
      : 0;

    const root = document.createElement('div');
    root.className = 'elevation-chart';

    // Refined iOS card header
    const header = document.createElement('div');
    header.className = 'elevation-chart__header';
    header.innerHTML =
      `<span class="elevation-chart__title-group">` +
      `${iconSvg('mountain', 15, 'elevation-chart__title-icon')}` +
      `<span class="elevation-chart__title">Elevation</span>` +
      `</span>` +
      `<span class="elevation-chart__metrics">` +
      `<span class="elevation-chart__metric elevation-chart__metric--ascend" title="Total climb (${minEle}–${maxEle} m)"><strong>+${ascend} m</strong></span>` +
      `<span class="elevation-chart__metric elevation-chart__metric--descend" title="Total descent">−${descend} m</span>` +
      (Math.abs(maxGrade) >= 0.5
        ? `<span class="elevation-chart__grade-badge" title="Steepest uphill grade">Max ${escapeHtml(
            formatGrade(maxGrade),
          )}</span>`
        : '') +
      `</span>`;

    // SVG plot container
    const svgWrap = document.createElement('div');
    svgWrap.className = 'elevation-chart__svg-wrap';
    const svg = this.buildSvg(maxDist);
    svgWrap.append(svg);

    // Live scrub readout pill (screen-reader announcements are handled by SVG role="slider" aria-valuetext)
    const readout = document.createElement('div');
    readout.className = 'elevation-chart__readout';
    readout.textContent = IDLE_READOUT_TEXT;

    root.append(header, svgWrap, readout);
    this.container.replaceChildren(root);

    this.svgEl = svg;
    this.readoutEl = readout;
    this.attachSvgListeners();
  }

  /**
   * Synchronizes the chart crosshair from external map hover events without
   * emitting `onHover` back (preventing callback loops).
   */
  public setExternalHoverDistance(distanceMeters: number | null): void {
    if (this.destroyed || this.points.length < 2) return;
    if (distanceMeters === null || !Number.isFinite(distanceMeters)) {
      this.clearActiveIndex(false);
      return;
    }
    const idx = findNearestIndexByDistance(this.points, distanceMeters);
    if (idx >= 0) {
      this.setActiveIndex(idx, false);
    }
  }

  public destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.detachSvgListeners();
    this.points = [];
    this.svgEl = null;
    this.crosshairLine = null;
    this.crosshairHalo = null;
    this.crosshairDot = null;
    this.readoutEl = null;
    this.activeIndex = null;
    this.isPointerDown = false;
    this.container.replaceChildren();
  }

  private gradientId(cat: SurfaceCategory): string {
    return `fahrr-elev-grad-${this.instanceId}-${cat}`;
  }

  private mapX(distanceMeters: number): number {
    const frac = Math.max(0, Math.min(1, (distanceMeters - this.minDist) / this.distSpan));
    return PAD_LEFT + frac * PLOT_W;
  }

  private mapY(elevationMeters: number): number {
    const frac = Math.max(0, Math.min(1, (elevationMeters - this.yMin) / this.ySpan));
    return PAD_TOP + (1 - frac) * PLOT_H;
  }

  private buildSvg(maxDist: number): SVGSVGElement {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'elevation-chart__svg');
    svg.setAttribute('viewBox', `0 0 ${VIEW_W} ${VIEW_H}`);
    svg.setAttribute('tabindex', '0');
    svg.setAttribute('role', 'slider');
    svg.setAttribute('aria-label', 'Route elevation profile');
    svg.setAttribute('aria-valuemin', '0');
    svg.setAttribute('aria-valuemax', String(Math.round(maxDist)));
    svg.setAttribute('aria-valuenow', '0');
    svg.setAttribute(
      'aria-valuetext',
      `Elevation profile over ${formatDistance(maxDist)}. Use left and right arrow keys to inspect.`,
    );

    // Vertical soft area gradients per surface category
    const defs = document.createElementNS(SVG_NS, 'defs');
    for (const cat of ALL_CATEGORIES) {
      const color = SURFACE_CSS_COLOR[cat];
      const grad = document.createElementNS(SVG_NS, 'linearGradient');
      grad.setAttribute('id', this.gradientId(cat));
      grad.setAttribute('x1', '0');
      grad.setAttribute('y1', '0');
      grad.setAttribute('x2', '0');
      grad.setAttribute('y2', '1');

      const stopTop = document.createElementNS(SVG_NS, 'stop');
      stopTop.setAttribute('offset', '0%');
      stopTop.setAttribute('stop-color', color);
      stopTop.setAttribute('stop-opacity', '0.34');

      const stopBottom = document.createElementNS(SVG_NS, 'stop');
      stopBottom.setAttribute('offset', '100%');
      stopBottom.setAttribute('stop-color', color);
      stopBottom.setAttribute('stop-opacity', '0.02');

      grad.append(stopTop, stopBottom);
      defs.append(grad);
    }
    svg.append(defs);

    const baselineY = PAD_TOP + PLOT_H;
    const yTicks = [
      { y: PAD_TOP, label: `${Math.round(this.yMin + this.ySpan)}m` },
      { y: PAD_TOP + PLOT_H / 2, label: `${Math.round(this.yMin + this.ySpan / 2)}m` },
      { y: baselineY, label: `${Math.round(this.yMin)}m` },
    ];

    // Gridlines and Y-axis ticks
    for (let i = 0; i < yTicks.length; i++) {
      const tick = yTicks[i];
      const line = document.createElementNS(SVG_NS, 'line');
      line.setAttribute(
        'class',
        i === yTicks.length - 1
          ? 'elevation-chart__grid elevation-chart__grid--baseline'
          : 'elevation-chart__grid',
      );
      line.setAttribute('x1', String(PAD_LEFT));
      line.setAttribute('x2', String(PAD_LEFT + PLOT_W));
      line.setAttribute('y1', tick.y.toFixed(1));
      line.setAttribute('y2', tick.y.toFixed(1));
      svg.append(line);

      const text = document.createElementNS(SVG_NS, 'text');
      text.setAttribute('class', 'elevation-chart__axis-label');
      text.setAttribute('x', String(PAD_LEFT - 6));
      text.setAttribute('y', (tick.y + 3).toFixed(1));
      text.setAttribute('text-anchor', 'end');
      text.textContent = tick.label;
      svg.append(text);
    }

    // X-axis distance labels
    const xTicks = [
      { x: PAD_LEFT, anchor: 'start', label: '0' },
      {
        x: PAD_LEFT + PLOT_W / 2,
        anchor: 'middle',
        label: formatDistance(this.minDist + this.distSpan / 2),
      },
      { x: PAD_LEFT + PLOT_W, anchor: 'end', label: formatDistance(maxDist) },
    ];
    for (const tick of xTicks) {
      const text = document.createElementNS(SVG_NS, 'text');
      text.setAttribute('class', 'elevation-chart__axis-label');
      text.setAttribute('x', tick.x.toFixed(1));
      text.setAttribute('y', String(VIEW_H - 5));
      text.setAttribute('text-anchor', tick.anchor);
      text.textContent = tick.label;
      svg.append(text);
    }

    // Group contiguous surface-category runs with 1-point overlap so segments join seamlessly
    const runs: Array<{ category: SurfaceCategory; pts: ElevationPoint[] }> = [];
    for (let i = 0; i < this.points.length; i++) {
      const pt = this.points[i];
      const cat = pt.category ?? 'unknown';
      const currentRun = runs[runs.length - 1];
      if (!currentRun) {
        runs.push({ category: cat, pts: [pt] });
      } else if (currentRun.category === cat) {
        currentRun.pts.push(pt);
      } else {
        currentRun.pts.push(pt);
        runs.push({ category: cat, pts: [pt] });
      }
    }

    // Render soft vertical gradient area fills first, then crisp strokes on top
    for (const run of runs) {
      if (run.pts.length < 2) continue;
      const firstX = this.mapX(run.pts[0].distanceMeters);
      const lastX = this.mapX(run.pts[run.pts.length - 1].distanceMeters);

      const lineCmds = run.pts
        .map((pt, idx) => {
          const x = this.mapX(pt.distanceMeters).toFixed(1);
          const y = this.mapY(pt.elevationMeters).toFixed(1);
          return `${idx === 0 ? 'M' : 'L'}${x},${y}`;
        })
        .join(' ');

      const areaPath = document.createElementNS(SVG_NS, 'path');
      areaPath.setAttribute(
        'd',
        `${lineCmds} L${lastX.toFixed(1)},${baselineY.toFixed(1)} L${firstX.toFixed(
          1,
        )},${baselineY.toFixed(1)} Z`,
      );
      areaPath.setAttribute('fill', `url(#${this.gradientId(run.category)})`);
      areaPath.setAttribute('stroke', 'none');
      svg.append(areaPath);
    }

    for (const run of runs) {
      if (run.pts.length < 2) continue;
      const color = SURFACE_CSS_COLOR[run.category] ?? SURFACE_CSS_COLOR.unknown;
      const lineCmds = run.pts
        .map((pt, idx) => {
          const x = this.mapX(pt.distanceMeters).toFixed(1);
          const y = this.mapY(pt.elevationMeters).toFixed(1);
          return `${idx === 0 ? 'M' : 'L'}${x},${y}`;
        })
        .join(' ');

      const strokePath = document.createElementNS(SVG_NS, 'path');
      strokePath.setAttribute('d', lineCmds);
      strokePath.setAttribute('fill', 'none');
      strokePath.setAttribute('stroke', color);
      strokePath.setAttribute('stroke-width', '2.4');
      strokePath.setAttribute('stroke-linecap', 'round');
      strokePath.setAttribute('stroke-linejoin', 'round');
      svg.append(strokePath);
    }

    // Crosshair vertical rule + glowing halo + crisp white-ringed dot (hidden when idle)
    const crosshairLine = document.createElementNS(SVG_NS, 'line');
    crosshairLine.setAttribute('class', 'elevation-chart__crosshair-line');
    crosshairLine.setAttribute('y1', String(PAD_TOP));
    crosshairLine.setAttribute('y2', String(baselineY));
    crosshairLine.setAttribute('visibility', 'hidden');

    const crosshairHalo = document.createElementNS(SVG_NS, 'circle');
    crosshairHalo.setAttribute('class', 'elevation-chart__crosshair-halo');
    crosshairHalo.setAttribute('r', '7.5');
    crosshairHalo.setAttribute('fill-opacity', '0.24');
    crosshairHalo.setAttribute('visibility', 'hidden');

    const crosshairDot = document.createElementNS(SVG_NS, 'circle');
    crosshairDot.setAttribute('class', 'elevation-chart__crosshair-dot');
    crosshairDot.setAttribute('r', '4.2');
    crosshairDot.setAttribute('visibility', 'hidden');

    svg.append(crosshairLine, crosshairHalo, crosshairDot);
    this.crosshairLine = crosshairLine;
    this.crosshairHalo = crosshairHalo;
    this.crosshairDot = crosshairDot;

    return svg;
  }

  private attachSvgListeners(): void {
    if (!this.svgEl) return;
    this.svgEl.addEventListener('pointermove', this.onPointerMove);
    this.svgEl.addEventListener('pointerdown', this.onPointerDown);
    this.svgEl.addEventListener('pointerup', this.onPointerUp);
    this.svgEl.addEventListener('pointercancel', this.onPointerCancel);
    this.svgEl.addEventListener('pointerleave', this.onPointerLeave);
    this.svgEl.addEventListener('click', this.onClick);
    this.svgEl.addEventListener('keydown', this.onKeyDown);
    this.svgEl.addEventListener('focus', this.onFocus);
    this.svgEl.addEventListener('blur', this.onBlur);
  }

  private detachSvgListeners(): void {
    if (!this.svgEl) return;
    this.svgEl.removeEventListener('pointermove', this.onPointerMove);
    this.svgEl.removeEventListener('pointerdown', this.onPointerDown);
    this.svgEl.removeEventListener('pointerup', this.onPointerUp);
    this.svgEl.removeEventListener('pointercancel', this.onPointerCancel);
    this.svgEl.removeEventListener('pointerleave', this.onPointerLeave);
    this.svgEl.removeEventListener('click', this.onClick);
    this.svgEl.removeEventListener('keydown', this.onKeyDown);
    this.svgEl.removeEventListener('focus', this.onFocus);
    this.svgEl.removeEventListener('blur', this.onBlur);
  }

  private clientXToPointIndex(clientX: number): number | null {
    if (!this.svgEl || this.points.length < 2) return null;
    const rect = this.svgEl.getBoundingClientRect();
    if (rect.width <= 0) return null;

    const svgX = ((clientX - rect.left) / rect.width) * VIEW_W;
    const clampedX = Math.max(PAD_LEFT, Math.min(PAD_LEFT + PLOT_W, svgX));
    const frac = (clampedX - PAD_LEFT) / PLOT_W;
    const targetDist = this.minDist + frac * this.distSpan;
    const idx = findNearestIndexByDistance(this.points, targetDist);
    return idx >= 0 ? idx : null;
  }

  private setActiveIndex(idx: number, emit: boolean): void {
    if (this.activeIndex === idx) return;
    const pt = this.points[idx];
    if (!pt) return;
    this.activeIndex = idx;

    const x = this.mapX(pt.distanceMeters);
    const y = this.mapY(pt.elevationMeters);
    const color = SURFACE_CSS_COLOR[pt.category] ?? SURFACE_CSS_COLOR.unknown;
    const surfaceLabel =
      SURFACE_SHORT_LABELS[pt.category] ?? SURFACE_SHORT_LABELS.unknown;

    if (this.crosshairLine) {
      this.crosshairLine.setAttribute('x1', x.toFixed(1));
      this.crosshairLine.setAttribute('x2', x.toFixed(1));
      this.crosshairLine.setAttribute('visibility', 'visible');
    }
    if (this.crosshairHalo) {
      this.crosshairHalo.setAttribute('cx', x.toFixed(1));
      this.crosshairHalo.setAttribute('cy', y.toFixed(1));
      this.crosshairHalo.setAttribute('fill', color);
      this.crosshairHalo.setAttribute('visibility', 'visible');
    }
    if (this.crosshairDot) {
      this.crosshairDot.setAttribute('cx', x.toFixed(1));
      this.crosshairDot.setAttribute('cy', y.toFixed(1));
      this.crosshairDot.setAttribute('fill', color);
      this.crosshairDot.setAttribute('visibility', 'visible');
    }

    if (this.svgEl) {
      this.svgEl.setAttribute('aria-valuenow', String(Math.round(pt.distanceMeters)));
      this.svgEl.setAttribute(
        'aria-valuetext',
        `${formatDistance(pt.distanceMeters)}, elevation ${Math.round(
          pt.elevationMeters,
        )} meters, grade ${formatGrade(pt.gradePercent)}, ${surfaceLabel}`,
      );
    }

    if (this.readoutEl) {
      this.readoutEl.classList.add('elevation-chart__readout--active');
      this.readoutEl.innerHTML =
        `<span class="elevation-chart__readout-main">` +
        `<strong>${escapeHtml(formatDistance(pt.distanceMeters))}</strong>` +
        `<span class="elevation-chart__readout-sep" aria-hidden="true">·</span>` +
        `<span>${Math.round(pt.elevationMeters)} m</span>` +
        `<span class="elevation-chart__readout-sep" aria-hidden="true">·</span>` +
        `<span>${escapeHtml(formatGrade(pt.gradePercent))}</span>` +
        `</span>` +
        `<span class="elevation-chart__surface-pill">` +
        `<span class="elevation-chart__swatch" style="background:${color}" aria-hidden="true"></span>` +
        `<span>${escapeHtml(surfaceLabel)}</span>` +
        `</span>`;
    }

    if (emit) {
      this.callbacks.onHover(pt);
    }
  }

  private clearActiveIndex(emit: boolean): void {
    const hadActive = this.activeIndex !== null;
    this.activeIndex = null;

    if (this.crosshairLine) {
      this.crosshairLine.setAttribute('visibility', 'hidden');
    }
    if (this.crosshairHalo) {
      this.crosshairHalo.setAttribute('visibility', 'hidden');
    }
    if (this.crosshairDot) {
      this.crosshairDot.setAttribute('visibility', 'hidden');
    }
    if (this.readoutEl) {
      this.readoutEl.classList.remove('elevation-chart__readout--active');
      this.readoutEl.textContent = IDLE_READOUT_TEXT;
    }

    if (emit && hadActive) {
      this.callbacks.onHover(null);
    }
  }
}
