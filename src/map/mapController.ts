import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { NavigationMapPose } from '../navigation/types';
import type {
  AnalyzedRoute,
  AnalyzedSegment,
  LngLat,
  MapContextAction,
  RouteComparison,
  RouteHoverInfo,
  RouteId,
  SurfaceCategory,
  TrafficSignalCluster,
  TurnInstruction,
  Waypoint,
} from '../types';
import { iconSvg } from '../ui/icons';
import { escapeHtml, formatDistance } from '../utils/html';
import { NavigationMapOverlay } from './navigationLayer';

export type BasemapMode = 'clean' | 'cyclosm';
export type { MapContextAction, RouteHoverInfo, RouteId };

export interface SegmentProjection {
  lngLat: LngLat;
  distanceMeters: number;
}

export interface SignalDisplayInfo {
  isProximity: boolean;
  source: 'route' | 'proximity';
  title: string;
  badgeLabel: string;
  distanceLabel: string;
  nodeSummary: string;
  ariaLabel: string;
  offsetMeters: number | null;
}

export function resolveColorSchemeIsDark(
  override: 'light' | 'dark' | 'system' | null,
  mediaMatches: boolean,
): boolean {
  if (override === 'dark') return true;
  if (override === 'light') return false;
  return mediaMatches;
}

function readMetaColorSchemeOverride(): 'light' | 'dark' | null {
  if (typeof document === 'undefined') return null;
  const content = document
    .querySelector('meta[name="color-scheme"]')
    ?.getAttribute('content')
    ?.trim();
  if (content === 'light' || content === 'dark') return content;
  return null;
}

export function buildSignalDisplayInfo(
  cluster: TrafficSignalCluster,
): SignalDisplayInfo {
  const isProximity = cluster.source === 'proximity';
  const source: 'route' | 'proximity' = isProximity ? 'proximity' : 'route';
  const offsetMeters =
    typeof cluster.offsetMeters === 'number' && Number.isFinite(cluster.offsetMeters)
      ? Math.max(0, Math.round(cluster.offsetMeters))
      : null;

  const title = isProximity
    ? offsetMeters !== null
      ? `Traffic Light (Nearby ~${offsetMeters}m)`
      : 'Traffic Light (Nearby)'
    : 'Traffic Light (On Route)';

  const badgeLabel = isProximity
    ? offsetMeters !== null
      ? `Nearby ~${offsetMeters}m`
      : 'Nearby OSM'
    : 'On Route';

  const distanceLabel = Number.isFinite(cluster.distanceFromStartMeters)
    ? `at ${formatDistance(cluster.distanceFromStartMeters)}`
    : '';

  const nodeSummary = `${cluster.nodeCount} OSM signal node${
    cluster.nodeCount > 1 ? 's' : ''
  }`;

  const ariaLabel = `${title}${distanceLabel ? ` ${distanceLabel}` : ''} (${nodeSummary})`;

  return {
    isProximity,
    source,
    title,
    badgeLabel,
    distanceLabel,
    nodeSummary,
    ariaLabel,
    offsetMeters,
  };
}

export function buildSignalsGeoJson(
  clusters: TrafficSignalCluster[],
): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: clusters
      .filter((c) => Number.isFinite(c.lng) && Number.isFinite(c.lat))
      .map((cluster) => {
        const info = buildSignalDisplayInfo(cluster);
        return {
          type: 'Feature' as const,
          properties: {
            id: cluster.id,
            source: info.source,
            isProximity: info.isProximity,
            offsetMeters: info.offsetMeters,
            distanceFromStartMeters: cluster.distanceFromStartMeters,
            nodeCount: cluster.nodeCount,
            tags: cluster.tags,
            title: info.title,
            badgeLabel: info.badgeLabel,
          },
          geometry: {
            type: 'Point' as const,
            coordinates: [cluster.lng, cluster.lat],
          },
        };
      }),
  };
}

const ARROW_IMAGE_ID = 'fahrr-direction-arrow';
const HIT_BOX_PX = 8;
const LONG_PRESS_MS = 520;
const LONG_PRESS_MOVE_PX = 8;

const SURFACE_COLORS: Record<SurfaceCategory, string> = {
  smooth: '#10b981',
  paving_stones: '#f59e0b',
  cobblestone: '#ef4444',
  unpaved: '#d97706',
  unknown: '#64748b',
};

const SURFACE_LABELS: Record<SurfaceCategory, string> = {
  smooth: 'Smooth (Asphalt / Concrete)',
  paving_stones: 'Paving Stones (Concrete Pavers)',
  cobblestone: 'Cobblestone / Sett / Rough',
  unpaved: 'Unpaved / Gravel',
  unknown: 'Untagged Surface (OSM)',
};

const CONTEXT_MENU_ACTIONS: ReadonlyArray<{
  action: MapContextAction;
  label: string;
  badge: string;
  badgeClass: string;
}> = [
  {
    action: 'set-start',
    label: 'Set as Start',
    badge: 'A',
    badgeClass: 'map-context-menu__badge--start',
  },
  {
    action: 'add-via',
    label: 'Add Via Point',
    badge: '+',
    badgeClass: 'map-context-menu__badge--via',
  },
  {
    action: 'set-end',
    label: 'Set as Destination',
    badge: 'B',
    badgeClass: 'map-context-menu__badge--end',
  },
];

function ensureMapFallbackStyles(): void {
  if (typeof document === 'undefined') return;
  if (document.getElementById('fahrr-map-fallback-styles')) return;

  const style = document.createElement('style');
  style.id = 'fahrr-map-fallback-styles';
  style.textContent = `
:where(.map-context-menu__badge) {
  inline-size: 1.25rem;
  block-size: 1.25rem;
  border-radius: 50%;
  display: grid;
  place-items: center;
  font-size: 0.68rem;
  font-weight: 800;
  color: #ffffff;
  flex-shrink: 0;
}
:where(.map-context-menu__badge--start) { background: #059669; }
:where(.map-context-menu__badge--via) { background: #2563eb; }
:where(.map-context-menu__badge--end) { background: #dc2626; }
:where(.popup-via-btn) {
  margin-block-start: 0.45rem;
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  padding: 0.24rem 0.55rem;
  border-radius: 0.45rem;
  border: 1px solid var(--border-color, #d7e2e6);
  background: var(--bg-subtle, #f3f6f7);
  color: var(--brand, #0f766e);
  font-family: inherit;
  font-size: 0.74rem;
  font-weight: 650;
  cursor: pointer;
}
:where(.popup-via-btn:hover),
:where(.popup-via-btn:focus-visible) {
  background: var(--brand-soft, #e6f6f4);
  border-color: var(--brand, #0f766e);
  outline: none;
}
:where(.popup-via-btn:focus-visible) {
  box-shadow: 0 0 0 2px var(--brand, #0f766e);
}
`;
  document.head.append(style);
}

function createBasemapStyle(
  mode: BasemapMode,
  isDark: boolean,
): string | maplibregl.StyleSpecification {
  if (mode === 'cyclosm') {
    return {
      version: 8,
      sources: {
        basemap: {
          type: 'raster',
          tiles: [
            'https://a.tile-cyclosm.openstreetmap.fr/cyclosm/{z}/{x}/{y}.png',
            'https://b.tile-cyclosm.openstreetmap.fr/cyclosm/{z}/{x}/{y}.png',
            'https://c.tile-cyclosm.openstreetmap.fr/cyclosm/{z}/{x}/{y}.png',
          ],
          tileSize: 256,
          attribution:
            '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &amp; <a href="https://www.cyclosm.org/">CyclOSM</a>',
        },
      },
      layers: [{ id: 'basemap-layer', type: 'raster', source: 'basemap' }],
    };
  }

  // OpenFreeMap: 100% free, open-source vector tiles with no API key required
  return isDark
    ? 'https://tiles.openfreemap.org/styles/dark'
    : 'https://tiles.openfreemap.org/styles/liberty';
}

function createDirectionArrowImage(): {
  width: number;
  height: number;
  data: Uint8ClampedArray;
} | null {
  if (typeof document === 'undefined') return null;
  const size = 32;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, size, size);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(10, 6);
  ctx.lineTo(22, 16);
  ctx.lineTo(10, 26);
  ctx.stroke();

  const imgData = ctx.getImageData(0, 0, size, size);
  return { width: size, height: size, data: imgData.data };
}

/**
 * Projects a map point onto an analyzed route segment polyline, returning both
 * the snapped coordinate on the segment and the interpolated route distance.
 */
export function projectPointOnSegment(
  segment: AnalyzedSegment,
  lngLat: LngLat,
): SegmentProjection {
  const coords = segment.coordinates;
  if (coords.length === 0) {
    return { lngLat, distanceMeters: segment.startDistanceMeters };
  }
  if (coords.length === 1) {
    return {
      lngLat: { lng: coords[0][0], lat: coords[0][1] },
      distanceMeters: segment.startDistanceMeters,
    };
  }

  const cosLat = Math.max(0.01, Math.cos((lngLat.lat * Math.PI) / 180));
  let totalPlanar = 0;
  const cumLen: number[] = [0];
  for (let i = 1; i < coords.length; i++) {
    const dx = (coords[i][0] - coords[i - 1][0]) * cosLat;
    const dy = coords[i][1] - coords[i - 1][1];
    totalPlanar += Math.hypot(dx, dy);
    cumLen.push(totalPlanar);
  }

  if (totalPlanar <= 1e-12) {
    return {
      lngLat: { lng: coords[0][0], lat: coords[0][1] },
      distanceMeters: segment.startDistanceMeters,
    };
  }

  let bestDistSq = Number.POSITIVE_INFINITY;
  let bestPlanarAlong = 0;
  let bestLng = coords[0][0];
  let bestLat = coords[0][1];

  const px = lngLat.lng * cosLat;
  const py = lngLat.lat;

  for (let i = 1; i < coords.length; i++) {
    const ax = coords[i - 1][0] * cosLat;
    const ay = coords[i - 1][1];
    const bx = coords[i][0] * cosLat;
    const by = coords[i][1];

    const abx = bx - ax;
    const aby = by - ay;
    const abLenSq = abx * abx + aby * aby;
    const t =
      abLenSq > 1e-18
        ? Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / abLenSq))
        : 0;

    const cx = ax + t * abx;
    const cy = ay + t * aby;
    const dSq = (px - cx) * (px - cx) + (py - cy) * (py - cy);
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestPlanarAlong = cumLen[i - 1] + t * (cumLen[i] - cumLen[i - 1]);
      bestLng = coords[i - 1][0] + t * (coords[i][0] - coords[i - 1][0]);
      bestLat = coords[i - 1][1] + t * (coords[i][1] - coords[i - 1][1]);
    }
  }

  const span = Math.max(0, segment.endDistanceMeters - segment.startDistanceMeters);
  const frac = Math.max(0, Math.min(1, bestPlanarAlong / totalPlanar));
  return {
    lngLat: { lng: bestLng, lat: bestLat },
    distanceMeters: segment.startDistanceMeters + frac * span,
  };
}

/**
 * Projects a map point onto an analyzed route segment and returns the interpolated
 * distance in meters from the start of the route.
 */
export function projectDistanceAlongSegment(
  segment: AnalyzedSegment,
  lngLat: LngLat,
): number {
  return projectPointOnSegment(segment, lngLat).distanceMeters;
}

function getSegmentMidpoint(segment: AnalyzedSegment): LngLat {
  const coords = segment.coordinates;
  if (coords.length === 0) return { lng: 0, lat: 0 };
  if (coords.length === 1) return { lng: coords[0][0], lat: coords[0][1] };

  const cosLat = Math.max(0.01, Math.cos((coords[0][1] * Math.PI) / 180));
  const cumLen: number[] = [0];
  let total = 0;
  for (let i = 1; i < coords.length; i++) {
    const dx = (coords[i][0] - coords[i - 1][0]) * cosLat;
    const dy = coords[i][1] - coords[i - 1][1];
    total += Math.hypot(dx, dy);
    cumLen.push(total);
  }

  if (total <= 1e-12) {
    const mid = coords[Math.floor(coords.length / 2)];
    return { lng: mid[0], lat: mid[1] };
  }

  const target = total / 2;
  for (let i = 1; i < coords.length; i++) {
    if (cumLen[i] >= target) {
      const segLen = cumLen[i] - cumLen[i - 1];
      const t = segLen > 1e-12 ? (target - cumLen[i - 1]) / segLen : 0;
      return {
        lng: coords[i - 1][0] + t * (coords[i][0] - coords[i - 1][0]),
        lat: coords[i - 1][1] + t * (coords[i][1] - coords[i - 1][1]),
      };
    }
  }

  const last = coords[coords.length - 1];
  return { lng: last[0], lat: last[1] };
}

export interface MapCallbacks {
  onMapClick: (lngLat: LngLat) => void;
  onWaypointDrag: (waypointId: string, lngLat: LngLat) => void;
  onSelectRoute?: (routeId: RouteId) => void;
  onContextAction?: (action: MapContextAction, lngLat: LngLat) => void;
  onRouteHover?: (info: RouteHoverInfo | null) => void;
  onUserMapInteraction?: () => void;
}

interface SegmentPopupDetails {
  category: SurfaceCategory;
  distanceMeters: number;
  avgGradePercent: number;
  surfaceTag: string;
  cyclewaySurfaceTag: string;
  smoothnessTag: string;
  highwayTag: string;
  ordinalLabel?: string;
}

export class MapController {
  private container: HTMLElement;
  private map: maplibregl.Map;
  private basemapMode: BasemapMode = 'clean';
  private colorSchemeOverride: 'light' | 'dark' | null = null;
  private isDark: boolean;
  private waypointMarkers: maplibregl.Marker[] = [];
  private signalMarkers: maplibregl.Marker[] = [];
  private gpsMarker: maplibregl.Marker | null = null;
  private activePopup: maplibregl.Popup | null = null;
  private showSignals = true;
  private lastComparison: RouteComparison | null = null;
  private lastActiveRouteId: RouteId = 'smooth';
  private pendingFitBounds = false;
  private highlightedCategory: SurfaceCategory | null = null;
  private lastHoverPoint: LngLat | null = null;
  private focusedCue: TurnInstruction | null = null;
  private categoryCycleIndex = new Map<SurfaceCategory, number>();
  private hoveredSegmentId: number | null = null;
  private isHoveringActiveRoute = false;
  private isHoveringComparisonRoute = false;
  private topInsetPx: number | null = null;
  private bottomInsetPx: number | null = null;
  private leftInsetPx: number | null = null;
  private callbacks: MapCallbacks;
  private colorSchemeMedia: MediaQueryList;
  private reducedMotionMedia: MediaQueryList;
  private styleVersion = 0;
  private destroyed = false;
  private navOverlay: NavigationMapOverlay;
  private navigationModeActive = false;
  private lastNavigationPose: NavigationMapPose | null = null;

  // Hover throttling
  private hoverRafId: number | null = null;
  private pendingHoverEvent: maplibregl.MapMouseEvent | null = null;

  // Mobile long-press context menu state
  private longPressTimer: number | null = null;
  private longPressStartX = 0;
  private longPressStartY = 0;

  // Context menu
  private contextMenuEl: HTMLDivElement;
  private contextCoordsEl: HTMLDivElement;
  private contextLngLat: LngLat | null = null;

  // Bound event listeners for leak-free cleanup
  private readonly onColorSchemeChange = (e: MediaQueryListEvent): void => {
    if (this.destroyed || this.colorSchemeOverride !== null) return;
    const nextDark = resolveColorSchemeIsDark(null, e.matches);
    if (nextDark === this.isDark) return;
    this.isDark = nextDark;
    if (this.basemapMode === 'clean') {
      this.applyStyle();
    }
  };

  private readonly onCanvasMouseLeave = (): void => {
    if (this.destroyed) return;
    this.cancelPendingHover();
    this.clearRouteHoverState();
  };

  private readonly onTouchStart = (e: TouchEvent): void => {
    if (this.destroyed) return;
    if (e.touches.length !== 1) {
      this.cancelLongPress();
      return;
    }
    if (
      e.target instanceof Element &&
      e.target.closest('button, .maplibregl-ctrl, .maplibregl-popup, .map-context-menu')
    ) {
      this.cancelLongPress();
      return;
    }

    const touch = e.touches[0];
    this.longPressStartX = touch.clientX;
    this.longPressStartY = touch.clientY;
    this.cancelLongPress();

    this.longPressTimer = window.setTimeout(() => {
      this.longPressTimer = null;
      if (this.destroyed) return;
      const rect = this.container.getBoundingClientRect();
      const x = this.longPressStartX - rect.left;
      const y = this.longPressStartY - rect.top;
      if (x < 0 || y < 0 || x > rect.width || y > rect.height) return;
      const unproj = this.map.unproject([x, y]);
      this.openContextMenu(new maplibregl.Point(x, y), {
        lng: unproj.lng,
        lat: unproj.lat,
      });
    }, LONG_PRESS_MS);
  };

  private readonly onTouchMove = (e: TouchEvent): void => {
    if (this.longPressTimer === null) return;
    if (e.touches.length !== 1) {
      this.cancelLongPress();
      return;
    }
    const touch = e.touches[0];
    if (
      Math.hypot(
        touch.clientX - this.longPressStartX,
        touch.clientY - this.longPressStartY,
      ) > LONG_PRESS_MOVE_PX
    ) {
      this.cancelLongPress();
    }
  };

  private readonly onTouchEnd = (): void => {
    this.cancelLongPress();
  };

  private readonly onDocumentPointerDown = (e: PointerEvent): void => {
    if (this.contextMenuEl.hidden) return;
    if (e.target instanceof Node && this.contextMenuEl.contains(e.target)) return;
    this.closeContextMenu(false);
  };

  private readonly onDocumentKeyDown = (e: KeyboardEvent): void => {
    if (this.contextMenuEl.hidden) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this.closeContextMenu(true);
      return;
    }
    if (e.key === 'Tab') {
      this.closeContextMenu(false);
      return;
    }

    const items = Array.from(
      this.contextMenuEl.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
    );
    if (items.length === 0) return;

    const currentIdx = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      items[(currentIdx + 1 + items.length) % items.length].focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      items[(currentIdx - 1 + items.length) % items.length].focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      e.stopPropagation();
      items[0].focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      e.stopPropagation();
      items[items.length - 1].focus();
    } else if (
      e.key.length === 1 &&
      e.key !== ' ' &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey
    ) {
      // Prevent global single-key shortcuts (s, f, b, 1, 2, ?) from firing behind the open menu
      e.preventDefault();
      e.stopPropagation();
    }
  };

  constructor(container: HTMLElement, initialCenter: LngLat, callbacks: MapCallbacks) {
    ensureMapFallbackStyles();
    this.container = container;
    this.callbacks = callbacks;
    this.colorSchemeMedia = window.matchMedia('(prefers-color-scheme: dark)');
    this.reducedMotionMedia = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.colorSchemeOverride = readMetaColorSchemeOverride();
    this.isDark = resolveColorSchemeIsDark(
      this.colorSchemeOverride,
      this.colorSchemeMedia.matches,
    );

    this.map = new maplibregl.Map({
      container,
      style: createBasemapStyle(this.basemapMode, this.isDark),
      center: [initialCenter.lng, initialCenter.lat],
      zoom: 12.6,
      attributionControl: { compact: true },
    });

    this.navOverlay = new NavigationMapOverlay(this.map);

    this.map.addControl(
      new maplibregl.NavigationControl({ showCompass: true }),
      'top-right',
    );
    this.map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-right');

    // Build accessible right-click / long-press context menu inside map container
    const { menu, coordsEl } = this.createContextMenuElement();
    this.contextMenuEl = menu;
    this.contextCoordsEl = coordsEl;
    this.container.append(this.contextMenuEl);

    const initialVersion = ++this.styleVersion;
    this.map.once('load', () => {
      if (this.destroyed || initialVersion !== this.styleVersion) return;
      this.onStyleReady();
    });

    // Bind ALL map-level interaction listeners ONCE in constructor (zero leak across setStyle)
    this.map.on('click', (e) => {
      if (this.destroyed) return;
      if (!this.contextMenuEl.hidden) {
        this.closeContextMenu(false);
        return;
      }

      const bbox = this.hitBBox(e.point);

      if (this.map.getLayer('active-route-segments')) {
        const activeHits = this.map.queryRenderedFeatures(bbox, {
          layers: ['active-route-segments'],
        });
        if (activeHits.length > 0) {
          this.showSegmentPopupFromFeature(activeHits[0], e.lngLat);
          return;
        }
      }

      if (this.map.getLayer('comparison-route-line')) {
        const compHits = this.map.queryRenderedFeatures(bbox, {
          layers: ['comparison-route-line'],
        });
        if (compHits.length > 0) {
          this.dismissActivePopup();
          const inactiveId: RouteId =
            this.lastActiveRouteId === 'smooth' ? 'standard' : 'smooth';
          this.callbacks.onSelectRoute?.(inactiveId);
          return;
        }
      }

      // Clicking empty map while a popup is open dismisses the popup first
      if (this.activePopup?.isOpen()) {
        this.dismissActivePopup();
        return;
      }

      if (this.navigationModeActive) return;

      this.callbacks.onMapClick({ lng: e.lngLat.lng, lat: e.lngLat.lat });
    });

    this.map.on('mousemove', (e) => {
      if (this.destroyed) return;
      this.pendingHoverEvent = e;
      if (this.hoverRafId === null) {
        this.hoverRafId = window.requestAnimationFrame(() => {
          this.hoverRafId = null;
          const ev = this.pendingHoverEvent;
          this.pendingHoverEvent = null;
          if (ev && !this.destroyed) {
            this.processPointerMove(ev);
          }
        });
      }
    });

    this.map.on('contextmenu', (e) => {
      if (this.destroyed) return;
      e.originalEvent.preventDefault();
      this.openContextMenu(e.point, { lng: e.lngLat.lng, lat: e.lngLat.lat });
    });

    this.map.on('movestart', () => {
      this.cancelLongPress();
      if (!this.contextMenuEl.hidden) {
        this.closeContextMenu(false);
      }
    });

    const handleUserNavInteraction = (hasOriginalEvent: boolean): void => {
      if (this.destroyed || !this.navigationModeActive) return;
      if (!hasOriginalEvent) return;
      if (this.navOverlay.isProgrammaticCameraMove()) return;
      this.callbacks.onUserMapInteraction?.();
    };

    this.map.on('dragstart', () => {
      handleUserNavInteraction(true);
    });

    this.map.on('pitchstart', (e) => {
      handleUserNavInteraction(Boolean(e.originalEvent));
    });

    this.map.on('rotatestart', (e) => {
      handleUserNavInteraction(Boolean(e.originalEvent));
    });

    this.map.getCanvas().addEventListener('mouseleave', this.onCanvasMouseLeave);
    this.container.addEventListener('touchstart', this.onTouchStart, { passive: true });
    this.container.addEventListener('touchmove', this.onTouchMove, { passive: true });
    this.container.addEventListener('touchend', this.onTouchEnd, { passive: true });
    this.container.addEventListener('touchcancel', this.onTouchEnd, { passive: true });
    this.colorSchemeMedia.addEventListener('change', this.onColorSchemeChange);
  }

  public getCenter(): LngLat {
    const c = this.map.getCenter();
    return { lng: c.lng, lat: c.lat };
  }

  public flyTo(lngLat: LngLat, zoom = 14): void {
    if (this.destroyed) return;
    this.map.flyTo({
      center: [lngLat.lng, lngLat.lat],
      zoom,
      duration: this.prefersReducedMotion() ? 0 : 600,
    });
  }

  public setBasemapMode(mode: BasemapMode): void {
    if (this.destroyed || this.basemapMode === mode) return;
    this.basemapMode = mode;
    this.applyStyle();
  }

  public setColorScheme(resolvedScheme: 'light' | 'dark' | 'system'): void {
    if (this.destroyed) return;
    this.colorSchemeOverride =
      resolvedScheme === 'system' ? null : resolvedScheme;
    const nextDark = resolveColorSchemeIsDark(
      this.colorSchemeOverride,
      this.colorSchemeMedia.matches,
    );
    if (nextDark === this.isDark) return;
    this.isDark = nextDark;
    if (this.basemapMode === 'clean') {
      this.applyStyle();
    }
  }

  public setShowSignals(show: boolean): void {
    if (this.destroyed) return;
    this.showSignals = show;
    this.renderSignalMarkers();
  }

  public setTopInset(px: number): void {
    if (!Number.isFinite(px) || px < 0) {
      this.topInsetPx = null;
      return;
    }
    this.topInsetPx = Math.round(px);
  }

  public setBottomInset(px: number): void {
    if (!Number.isFinite(px) || px < 0) {
      this.bottomInsetPx = null;
      return;
    }
    this.bottomInsetPx = Math.round(px);
  }

  public setLeftInset(px: number): void {
    if (!Number.isFinite(px) || px < 0) {
      this.leftInsetPx = null;
      return;
    }
    this.leftInsetPx = Math.round(px);
  }

  public setGpsLocation(lngLat: LngLat, centerMap = false): void {
    if (this.destroyed) return;
    if (!this.gpsMarker) {
      const host = document.createElement('div');
      host.className = 'map-marker-host';
      const el = document.createElement('div');
      el.className = 'gps-dot';
      el.setAttribute('role', 'img');
      el.setAttribute('aria-label', 'Your current GPS position');
      host.append(el);
      this.gpsMarker = new maplibregl.Marker({ element: host, anchor: 'center' })
        .setLngLat([lngLat.lng, lngLat.lat])
        .addTo(this.map);
    } else {
      this.gpsMarker.setLngLat([lngLat.lng, lngLat.lat]);
    }
    if (centerMap) {
      this.flyTo(lngLat, Math.max(this.map.getZoom(), 15));
    }
  }

  public clearGpsLocation(): void {
    this.gpsMarker?.remove();
    this.gpsMarker = null;
  }

  /**
   * Accepts the full waypoints array (including empty NaN slots) so Start (A),
   * Via (1..N), and Destination (B) badges never drift and drags emit stable wp.id.
   */
  public setWaypoints(waypoints: Waypoint[]): void {
    if (this.destroyed) return;
    for (const marker of this.waypointMarkers) marker.remove();
    this.waypointMarkers = [];

    waypoints.forEach((wp, index) => {
      if (!Number.isFinite(wp.lng) || !Number.isFinite(wp.lat)) return;
      const isStart = index === 0;
      const isEnd = index === waypoints.length - 1 && waypoints.length > 1;
      const badge = isStart ? 'A' : isEnd ? 'B' : String(index);
      const roleName = isStart ? 'Start' : isEnd ? 'Destination' : `Via point ${index}`;
      const labelText = wp.label.trim() || `${wp.lat.toFixed(4)}, ${wp.lng.toFixed(4)}`;

      const host = document.createElement('div');
      host.className = 'map-marker-host';
      const el = document.createElement('button');
      el.type = 'button';
      el.className = `fahrr-marker ${
        isStart ? 'fahrr-marker--start' : isEnd ? 'fahrr-marker--end' : 'fahrr-marker--via'
      }`;
      el.textContent = badge;
      el.title = `${roleName}: ${labelText} (drag to move)`;
      el.setAttribute('aria-label', `${roleName}: ${labelText}. Drag on map to move.`);

      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.closeContextMenu(false);
      });
      host.append(el);

      const marker = new maplibregl.Marker({
        element: host,
        anchor: 'center',
        draggable: true,
      })
        .setLngLat([wp.lng, wp.lat])
        .addTo(this.map);

      marker.on('dragstart', () => {
        this.closeContextMenu(false);
      });

      marker.on('dragend', () => {
        if (this.destroyed) return;
        const pos = marker.getLngLat();
        this.callbacks.onWaypointDrag(wp.id, { lng: pos.lng, lat: pos.lat });
      });

      this.waypointMarkers.push(marker);
    });
  }

  public clearRoutes(): void {
    if (this.destroyed) return;
    this.lastComparison = null;
    this.pendingFitBounds = false;
    this.highlightedCategory = null;
    this.lastHoverPoint = null;
    this.focusedCue = null;
    this.categoryCycleIndex.clear();
    this.dismissActivePopup();
    this.closeContextMenu(false);
    this.clearRouteHoverState();
    this.clearSignalMarkers();
    if (!this.map.isStyleLoaded()) return;

    const empty: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };
    (this.map.getSource('comparison-route') as maplibregl.GeoJSONSource | undefined)?.setData(
      empty,
    );
    (this.map.getSource('active-route') as maplibregl.GeoJSONSource | undefined)?.setData(
      empty,
    );
    (this.map.getSource('route-hover-point') as maplibregl.GeoJSONSource | undefined)?.setData(
      empty,
    );
    (this.map.getSource('focused-cue') as maplibregl.GeoJSONSource | undefined)?.setData(
      empty,
    );
    this.navOverlay.setActiveRoute(null);
    this.applyCategoryHighlight();
  }

  public renderComparison(
    comparison: RouteComparison,
    activeId: RouteId,
    fitBounds = true,
  ): void {
    if (this.destroyed) return;

    // Clear stale transient state from previous route / comparison
    this.cancelPendingHover();
    this.dismissActivePopup();
    this.clearRouteHoverState();
    this.lastHoverPoint = null;
    this.focusedCue = null;
    this.categoryCycleIndex.clear();

    this.lastComparison = comparison;
    this.lastActiveRouteId = activeId;
    if (fitBounds) {
      this.pendingFitBounds = true;
    }

    if (!this.map.isStyleLoaded()) return;
    this.syncRouteDataToStyle();
  }

  public fitToCurrentRoutes(bottomInsetPx?: number): void {
    if (this.destroyed || !this.lastComparison) return;
    if (bottomInsetPx !== undefined) {
      this.setBottomInset(bottomInsetPx);
    }
    this.fitToRoutes(this.lastComparison.smooth, this.lastComparison.standard);
  }

  public setHighlightedCategory(category: SurfaceCategory | null): void {
    if (this.destroyed || this.highlightedCategory === category) return;
    this.highlightedCategory = category;
    this.applyCategoryHighlight();
  }

  public setHoverPoint(lngLat: LngLat | null): void {
    if (this.destroyed) return;
    this.lastHoverPoint = lngLat;
    this.updateHoverPointSource();
  }

  public setFocusedCue(cue: TurnInstruction | null): void {
    if (this.destroyed) return;
    this.focusedCue = cue;
    this.updateFocusedCueSource();
  }

  /**
   * Cycles sequentially along the active route through segments matching `category`,
   * flying smoothly to each segment's midpoint and opening its OSM tag popup.
   */
  public focusNextSegmentOfCategory(
    category: SurfaceCategory,
  ): { index: number; total: number } | null {
    if (this.destroyed) return null;
    const activeRoute = this.getActiveRoute();
    if (!activeRoute) return null;

    const matching = activeRoute.segments
      .filter((seg) => seg.category === category && seg.coordinates.length >= 2)
      .sort((a, b) => a.startDistanceMeters - b.startDistanceMeters);

    if (matching.length === 0) return null;

    const currentIdx = (this.categoryCycleIndex.get(category) ?? 0) % matching.length;
    this.categoryCycleIndex.set(category, (currentIdx + 1) % matching.length);

    const seg = matching[currentIdx];
    const midpoint = getSegmentMidpoint(seg);
    this.flyTo(midpoint, Math.max(this.map.getZoom(), 16));

    const ordinal = currentIdx + 1;
    this.openSegmentPopup(
      {
        category: seg.category,
        distanceMeters: Math.round(seg.distanceMeters),
        avgGradePercent: seg.avgGradePercent,
        surfaceTag: seg.surfaceTag ?? '',
        cyclewaySurfaceTag: seg.cyclewaySurfaceTag ?? '',
        smoothnessTag: seg.smoothnessTag ?? '',
        highwayTag: seg.highwayTag ?? '',
        ordinalLabel: `${ordinal}/${matching.length}`,
      },
      midpoint,
    );

    return { index: ordinal, total: matching.length };
  }

  public setNavigationMode(active: boolean): void {
    if (this.destroyed) return;
    this.navigationModeActive = active;
    if (active) {
      this.closeContextMenu(false);
      this.dismissActivePopup();
    } else {
      this.lastNavigationPose = null;
    }
    this.navOverlay.setActive(
      active,
      this.getActiveRoute(),
      this.isDarkBasemap,
      this.prefersReducedMotion(),
    );
  }

  public updateNavigationPose(pose: NavigationMapPose): void {
    if (this.destroyed) return;
    this.lastNavigationPose = pose;
    this.navOverlay.setActiveRoute(this.getActiveRoute());
    this.navOverlay.updatePose(pose, this.prefersReducedMotion());
  }

  public clearNavigationState(): void {
    if (this.destroyed) return;
    this.navigationModeActive = false;
    this.lastNavigationPose = null;
    this.navOverlay.clear();
  }

  public destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.styleVersion++;

    this.cancelPendingHover();
    this.cancelLongPress();
    this.closeContextMenu(false);
    this.dismissActivePopup();
    this.navOverlay.destroy();

    for (const marker of this.waypointMarkers) marker.remove();
    this.waypointMarkers = [];
    this.clearSignalMarkers();
    this.clearGpsLocation();

    this.colorSchemeMedia.removeEventListener('change', this.onColorSchemeChange);
    this.map.getCanvas().removeEventListener('mouseleave', this.onCanvasMouseLeave);
    this.container.removeEventListener('touchstart', this.onTouchStart);
    this.container.removeEventListener('touchmove', this.onTouchMove);
    this.container.removeEventListener('touchend', this.onTouchEnd);
    this.container.removeEventListener('touchcancel', this.onTouchEnd);
    document.removeEventListener('pointerdown', this.onDocumentPointerDown, true);
    document.removeEventListener('keydown', this.onDocumentKeyDown, true);

    this.contextMenuEl.remove();
    this.map.remove();
  }

  /** CyclOSM is always a bright raster basemap regardless of OS dark mode */
  private get isDarkBasemap(): boolean {
    return this.isDark && this.basemapMode === 'clean';
  }

  private prefersReducedMotion(): boolean {
    return this.reducedMotionMedia.matches;
  }

  private hitBBox(point: maplibregl.Point): [maplibregl.PointLike, maplibregl.PointLike] {
    return [
      [point.x - HIT_BOX_PX, point.y - HIT_BOX_PX],
      [point.x + HIT_BOX_PX, point.y + HIT_BOX_PX],
    ];
  }

  private dismissActivePopup(): void {
    if (this.activePopup) {
      this.activePopup.remove();
      this.activePopup = null;
    }
  }

  private cancelPendingHover(): void {
    if (this.hoverRafId !== null) {
      window.cancelAnimationFrame(this.hoverRafId);
      this.hoverRafId = null;
    }
    this.pendingHoverEvent = null;
  }

  private cancelLongPress(): void {
    if (this.longPressTimer !== null) {
      window.clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
    }
  }

  private applyStyle(): void {
    const version = ++this.styleVersion;
    this.cancelPendingHover();
    this.clearRouteHoverState();

    this.map.setStyle(createBasemapStyle(this.basemapMode, this.isDark));
    this.map.once('style.load', () => {
      if (this.destroyed || version !== this.styleVersion) return;
      this.onStyleReady();
    });
  }

  private onStyleReady(): void {
    this.ensureRouteLayers();
    if (this.lastComparison) {
      this.syncRouteDataToStyle();
    } else {
      this.updateHoverPointSource();
      this.updateFocusedCueSource();
    }
    if (this.navigationModeActive) {
      this.navOverlay.setActiveRoute(this.getActiveRoute());
      if (this.lastNavigationPose) {
        this.navOverlay.syncPoseVisuals(this.lastNavigationPose);
      }
    }
  }

  private syncRouteDataToStyle(): void {
    if (!this.lastComparison || !this.map.isStyleLoaded()) return;
    this.ensureRouteLayers();
    this.clearHoveredSegmentFeatureState();

    const activeRoute =
      this.lastActiveRouteId === 'smooth'
        ? this.lastComparison.smooth
        : this.lastComparison.standard;
    const otherRoute =
      this.lastActiveRouteId === 'smooth'
        ? this.lastComparison.standard
        : this.lastComparison.smooth;

    const comparisonGeoJson: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features:
        otherRoute.coordinates.length >= 2
          ? [
              {
                type: 'Feature',
                properties: { id: otherRoute.id, name: otherRoute.name },
                geometry: {
                  type: 'LineString',
                  coordinates: otherRoute.coordinates.map(([lng, lat]) => [lng, lat]),
                },
              },
            ]
          : [],
    };

    const activeGeoJson: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: activeRoute.segments.map((seg, idx) => ({
        type: 'Feature',
        id: idx,
        properties: {
          idx,
          category: seg.category,
          color: SURFACE_COLORS[seg.category] ?? SURFACE_COLORS.unknown,
          distanceMeters: Math.round(seg.distanceMeters),
          startDistanceMeters: seg.startDistanceMeters,
          endDistanceMeters: seg.endDistanceMeters,
          avgGradePercent: seg.avgGradePercent,
          isRoughSmoothness: seg.isRoughSmoothness,
          surfaceTag: seg.surfaceTag ?? '',
          cyclewaySurfaceTag: seg.cyclewaySurfaceTag ?? '',
          smoothnessTag: seg.smoothnessTag ?? '',
          highwayTag: seg.highwayTag ?? '',
          rawWayTags: seg.rawWayTags,
        },
        geometry: {
          type: 'LineString',
          coordinates: seg.coordinates,
        },
      })),
    };

    (this.map.getSource('comparison-route') as maplibregl.GeoJSONSource | undefined)?.setData(
      comparisonGeoJson,
    );
    (this.map.getSource('active-route') as maplibregl.GeoJSONSource | undefined)?.setData(
      activeGeoJson,
    );

    this.applyCategoryHighlight();
    this.updateHoverPointSource();
    this.updateFocusedCueSource();
    this.renderSignalMarkers();
    if (this.navigationModeActive) {
      this.navOverlay.setActiveRoute(activeRoute);
    }

    if (this.pendingFitBounds) {
      this.pendingFitBounds = false;
      this.fitToCurrentRoutes();
    }
  }

  private ensureDirectionArrowImage(): void {
    if (this.map.hasImage(ARROW_IMAGE_ID)) return;
    const arrow = createDirectionArrowImage();
    if (!arrow) return;
    this.map.addImage(ARROW_IMAGE_ID, arrow, { sdf: true, pixelRatio: 2 });
  }

  private ensureRouteLayers(): void {
    const darkMap = this.isDarkBasemap;
    const brandColor = darkMap ? '#2dd4bf' : '#0f766e';
    const contrastStroke = darkMap ? '#020617' : '#ffffff';

    this.ensureDirectionArrowImage();

    if (!this.map.getSource('comparison-route')) {
      this.map.addSource('comparison-route', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });

      this.map.addLayer({
        id: 'comparison-route-line',
        type: 'line',
        source: 'comparison-route',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': darkMap ? '#94a3b8' : '#475569',
          'line-width': 4,
          'line-opacity': 0.58,
          'line-dasharray': [2.2, 2],
        },
      });
    }

    if (!this.map.getSource('active-route')) {
      this.map.addSource('active-route', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });

      this.map.addLayer({
        id: 'active-route-casing',
        type: 'line',
        source: 'active-route',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': contrastStroke,
          'line-width': 9,
          'line-opacity': 0.88,
        },
      });

      this.map.addLayer({
        id: 'active-route-segments',
        type: 'line',
        source: 'active-route',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': ['get', 'color'],
          'line-width': ['case', ['boolean', ['feature-state', 'hover'], false], 7.5, 5.5],
          'line-opacity': 0.96,
        },
      });

      if (this.map.hasImage(ARROW_IMAGE_ID)) {
        this.map.addLayer({
          id: 'active-route-arrows',
          type: 'symbol',
          source: 'active-route',
          layout: {
            'symbol-placement': 'line',
            'symbol-spacing': 110,
            'icon-image': ARROW_IMAGE_ID,
            'icon-size': 0.58,
            'icon-rotation-alignment': 'map',
            'icon-allow-overlap': true,
            'icon-ignore-placement': true,
          },
          paint: {
            'icon-color': contrastStroke,
            'icon-halo-color': darkMap
              ? 'rgba(255, 255, 255, 0.35)'
              : 'rgba(15, 23, 42, 0.35)',
            'icon-halo-width': 0.8,
            'icon-opacity': 0.92,
          },
        });
      }
    }

    if (!this.map.getSource('focused-cue')) {
      this.map.addSource('focused-cue', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });

      this.map.addLayer({
        id: 'focused-cue-halo',
        type: 'circle',
        source: 'focused-cue',
        paint: {
          'circle-radius': 16,
          'circle-color': brandColor,
          'circle-opacity': 0.24,
        },
      });

      this.map.addLayer({
        id: 'focused-cue-ring',
        type: 'circle',
        source: 'focused-cue',
        paint: {
          'circle-radius': 10,
          'circle-color': 'rgba(0, 0, 0, 0)',
          'circle-stroke-color': brandColor,
          'circle-stroke-width': 2.5,
        },
      });

      this.map.addLayer({
        id: 'focused-cue-dot',
        type: 'circle',
        source: 'focused-cue',
        paint: {
          'circle-radius': 4.5,
          'circle-color': contrastStroke,
          'circle-stroke-color': brandColor,
          'circle-stroke-width': 2,
        },
      });
    }

    if (!this.map.getSource('route-hover-point')) {
      this.map.addSource('route-hover-point', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });

      this.map.addLayer({
        id: 'route-hover-point-halo',
        type: 'circle',
        source: 'route-hover-point',
        paint: {
          'circle-radius': 11,
          'circle-color': brandColor,
          'circle-opacity': 0.25,
        },
      });

      this.map.addLayer({
        id: 'route-hover-point-dot',
        type: 'circle',
        source: 'route-hover-point',
        paint: {
          'circle-radius': 5.5,
          'circle-color': brandColor,
          'circle-stroke-color': contrastStroke,
          'circle-stroke-width': 2.5,
        },
      });
    }

    this.navOverlay.ensureLayers(this.isDarkBasemap);
    this.applyCategoryHighlight();
  }

  private applyCategoryHighlight(): void {
    if (!this.map.isStyleLoaded()) return;

    const cat = this.highlightedCategory;
    if (this.map.getLayer('active-route-segments')) {
      if (cat === null) {
        this.map.setPaintProperty('active-route-segments', 'line-width', [
          'case',
          ['boolean', ['feature-state', 'hover'], false],
          7.5,
          5.5,
        ]);
        this.map.setPaintProperty('active-route-segments', 'line-opacity', 0.96);
      } else {
        this.map.setPaintProperty('active-route-segments', 'line-width', [
          'case',
          ['==', ['get', 'category'], cat],
          8.5,
          ['boolean', ['feature-state', 'hover'], false],
          6.5,
          4,
        ]);
        this.map.setPaintProperty('active-route-segments', 'line-opacity', [
          'case',
          ['==', ['get', 'category'], cat],
          1,
          0.22,
        ]);
      }
    }

    if (this.map.getLayer('active-route-casing')) {
      if (cat === null) {
        this.map.setPaintProperty('active-route-casing', 'line-width', 9);
        this.map.setPaintProperty('active-route-casing', 'line-opacity', 0.88);
      } else {
        this.map.setPaintProperty('active-route-casing', 'line-width', [
          'case',
          ['==', ['get', 'category'], cat],
          12,
          7,
        ]);
        this.map.setPaintProperty('active-route-casing', 'line-opacity', [
          'case',
          ['==', ['get', 'category'], cat],
          0.95,
          0.2,
        ]);
      }
    }

    if (this.map.getLayer('active-route-arrows')) {
      if (cat === null) {
        this.map.setPaintProperty('active-route-arrows', 'icon-opacity', 0.92);
      } else {
        this.map.setPaintProperty('active-route-arrows', 'icon-opacity', [
          'case',
          ['==', ['get', 'category'], cat],
          1,
          0.18,
        ]);
      }
    }
  }

  private updateHoverPointSource(): void {
    if (!this.map.isStyleLoaded()) return;
    const source = this.map.getSource('route-hover-point') as
      | maplibregl.GeoJSONSource
      | undefined;
    if (!source) return;

    if (
      !this.lastHoverPoint ||
      !Number.isFinite(this.lastHoverPoint.lng) ||
      !Number.isFinite(this.lastHoverPoint.lat)
    ) {
      source.setData({ type: 'FeatureCollection', features: [] });
      return;
    }

    source.setData({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {},
          geometry: {
            type: 'Point',
            coordinates: [this.lastHoverPoint.lng, this.lastHoverPoint.lat],
          },
        },
      ],
    });
  }

  private updateFocusedCueSource(): void {
    if (!this.map.isStyleLoaded()) return;
    const source = this.map.getSource('focused-cue') as
      | maplibregl.GeoJSONSource
      | undefined;
    if (!source) return;

    if (
      !this.focusedCue ||
      !Number.isFinite(this.focusedCue.lng) ||
      !Number.isFinite(this.focusedCue.lat)
    ) {
      source.setData({ type: 'FeatureCollection', features: [] });
      return;
    }

    source.setData({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { text: this.focusedCue.text },
          geometry: {
            type: 'Point',
            coordinates: [this.focusedCue.lng, this.focusedCue.lat],
          },
        },
      ],
    });
  }

  private processPointerMove(e: maplibregl.MapMouseEvent): void {
    if (!this.map.isStyleLoaded()) return;

    const bbox = this.hitBBox(e.point);
    const canvas = this.map.getCanvas();

    if (this.map.getLayer('active-route-segments')) {
      const hits = this.map.queryRenderedFeatures(bbox, {
        layers: ['active-route-segments'],
      });
      if (hits.length > 0) {
        const hit = hits[0];
        const props = hit.properties ?? {};
        const segIdx = Number(props['idx']);
        const category = ((props['category'] as SurfaceCategory | undefined) ??
          'unknown') as SurfaceCategory;

        canvas.style.cursor = 'pointer';
        this.setComparisonHover(false);

        if (Number.isFinite(segIdx)) {
          this.setHoveredSegmentId(segIdx);
        }

        const activeRoute = this.getActiveRoute();
        const segment =
          activeRoute && Number.isFinite(segIdx) ? activeRoute.segments[segIdx] : undefined;
        const rawLngLat: LngLat = { lng: e.lngLat.lng, lat: e.lngLat.lat };
        const projection = segment
          ? projectPointOnSegment(segment, rawLngLat)
          : {
              lngLat: rawLngLat,
              distanceMeters: Number(props['startDistanceMeters'] ?? 0),
            };

        this.isHoveringActiveRoute = true;
        this.setHoverPoint(projection.lngLat);
        this.callbacks.onRouteHover?.({
          lngLat: projection.lngLat,
          segmentIndex: Number.isFinite(segIdx) ? segIdx : 0,
          category,
          distanceMeters: projection.distanceMeters,
        });
        return;
      }
    }

    if (this.map.getLayer('comparison-route-line')) {
      const compHits = this.map.queryRenderedFeatures(bbox, {
        layers: ['comparison-route-line'],
      });
      if (compHits.length > 0) {
        this.clearHoveredSegmentFeatureState();
        if (this.isHoveringActiveRoute) {
          this.isHoveringActiveRoute = false;
          this.setHoverPoint(null);
          this.callbacks.onRouteHover?.(null);
        }
        this.setComparisonHover(true);
        canvas.style.cursor = 'pointer';
        return;
      }
    }

    this.clearRouteHoverState();
  }

  private setHoveredSegmentId(id: number): void {
    if (this.hoveredSegmentId === id) return;
    this.clearHoveredSegmentFeatureState();
    if (!this.map.getSource('active-route')) return;
    this.hoveredSegmentId = id;
    this.map.setFeatureState({ source: 'active-route', id }, { hover: true });
  }

  private clearHoveredSegmentFeatureState(): void {
    if (this.hoveredSegmentId === null) return;
    if (this.map.isStyleLoaded() && this.map.getSource('active-route')) {
      this.map.setFeatureState(
        { source: 'active-route', id: this.hoveredSegmentId },
        { hover: false },
      );
    }
    this.hoveredSegmentId = null;
  }

  private setComparisonHover(hovered: boolean): void {
    if (this.isHoveringComparisonRoute === hovered) return;
    this.isHoveringComparisonRoute = hovered;
    if (!this.map.isStyleLoaded() || !this.map.getLayer('comparison-route-line')) return;
    this.map.setPaintProperty('comparison-route-line', 'line-opacity', hovered ? 0.88 : 0.58);
    this.map.setPaintProperty('comparison-route-line', 'line-width', hovered ? 5.2 : 4);
  }

  private clearRouteHoverState(): void {
    this.clearHoveredSegmentFeatureState();
    this.setComparisonHover(false);
    this.map.getCanvas().style.cursor = '';
    if (this.isHoveringActiveRoute) {
      this.isHoveringActiveRoute = false;
      this.setHoverPoint(null);
      this.callbacks.onRouteHover?.(null);
    }
  }

  private getActiveRoute(): AnalyzedRoute | null {
    if (!this.lastComparison) return null;
    return this.lastActiveRouteId === 'smooth'
      ? this.lastComparison.smooth
      : this.lastComparison.standard;
  }

  private showSegmentPopupFromFeature(
    feature: maplibregl.MapGeoJSONFeature,
    lngLat: maplibregl.LngLat,
  ): void {
    const p = feature.properties ?? {};
    const rawCat = p['category'] as SurfaceCategory | undefined;
    this.openSegmentPopup(
      {
        category: rawCat && rawCat in SURFACE_LABELS ? rawCat : 'unknown',
        distanceMeters: Number(p['distanceMeters'] || 0),
        avgGradePercent: Number(p['avgGradePercent'] ?? 0),
        surfaceTag: String(p['surfaceTag'] ?? ''),
        cyclewaySurfaceTag: String(p['cyclewaySurfaceTag'] ?? ''),
        smoothnessTag: String(p['smoothnessTag'] ?? ''),
        highwayTag: String(p['highwayTag'] ?? ''),
      },
      { lng: lngLat.lng, lat: lngLat.lat },
    );
  }

  private openSegmentPopup(details: SegmentPopupDetails, lngLat: LngLat): void {
    const label = SURFACE_LABELS[details.category] ?? SURFACE_LABELS.unknown;
    const gradeText =
      Number.isFinite(details.avgGradePercent) && Math.abs(details.avgGradePercent) >= 0.3
        ? ` · ${details.avgGradePercent > 0 ? '+' : ''}${details.avgGradePercent.toFixed(1)}% grade`
        : '';
    const ordinalText = details.ordinalLabel ? ` (${details.ordinalLabel})` : '';

    const tags: string[] = [];
    if (details.cyclewaySurfaceTag) {
      tags.push(`cycleway:surface=${details.cyclewaySurfaceTag}`);
    }
    if (details.surfaceTag) tags.push(`surface=${details.surfaceTag}`);
    if (details.smoothnessTag) tags.push(`smoothness=${details.smoothnessTag}`);
    if (details.highwayTag) tags.push(`highway=${details.highwayTag}`);

    const content = document.createElement('div');
    const titleEl = document.createElement('div');
    titleEl.className = 'popup-title';
    titleEl.textContent = `${label} · ${formatDistance(details.distanceMeters)}${gradeText}${ordinalText}`;

    const tagsEl = document.createElement('div');
    tagsEl.className = 'popup-tags';
    tagsEl.textContent = tags.join(' · ') || 'No OSM surface tag on this way';

    content.append(titleEl, tagsEl);

    if (this.callbacks.onContextAction) {
      const viaBtn = document.createElement('button');
      viaBtn.type = 'button';
      viaBtn.className = 'popup-via-btn';
      viaBtn.textContent = '+ Add Via Here';
      viaBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.dismissActivePopup();
        this.callbacks.onContextAction?.('add-via', lngLat);
      });
      content.append(viaBtn);
    }

    this.dismissActivePopup();
    this.activePopup = new maplibregl.Popup({ closeButton: true, maxWidth: '280px' })
      .setLngLat([lngLat.lng, lngLat.lat])
      .setDOMContent(content)
      .addTo(this.map);

    this.activePopup.on('close', () => {
      this.activePopup = null;
    });
  }

  private clearSignalMarkers(): void {
    for (const m of this.signalMarkers) m.remove();
    this.signalMarkers = [];
  }

  private renderSignalMarkers(): void {
    this.clearSignalMarkers();
    if (!this.showSignals || !this.lastComparison) return;

    const activeRoute = this.getActiveRoute();
    if (!activeRoute) return;

    for (const cluster of activeRoute.trafficLightJunctions) {
      if (!Number.isFinite(cluster.lng) || !Number.isFinite(cluster.lat)) continue;

      const info = buildSignalDisplayInfo(cluster);
      const host = document.createElement('div');
      host.className = 'map-marker-host';
      const el = document.createElement('button');
      el.type = 'button';
      el.className = `signal-marker ${
        info.isProximity ? 'signal-marker--proximity' : 'signal-marker--route'
      }`;
      el.dataset['source'] = info.source;
      el.innerHTML = iconSvg('traffic-light', 14);
      el.title = info.ariaLabel;
      el.setAttribute('aria-label', info.ariaLabel);

      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.closeContextMenu(false);
        this.dismissActivePopup();
        const badgeIcon = info.isProximity ? iconSvg('radar', 11) : '';
        const badgeClass = info.isProximity
          ? 'popup-signal-badge--proximity'
          : 'popup-signal-badge--route';
        const metaParts = [
          info.distanceLabel ? `${info.distanceLabel}` : '',
          `${info.nodeSummary} clustered`,
          cluster.tags ? cluster.tags : '',
        ].filter(Boolean);

        this.activePopup = new maplibregl.Popup({ closeButton: true, maxWidth: '270px' })
          .setLngLat([cluster.lng, cluster.lat])
          .setHTML(
            `<div class="popup-signal-header">` +
              `<span class="popup-title" style="padding-inline-end:0">${escapeHtml(info.title)}</span>` +
              `<span class="popup-signal-badge ${badgeClass}">${badgeIcon}${escapeHtml(info.badgeLabel)}</span>` +
            `</div>` +
            `<div class="popup-tags">${escapeHtml(metaParts.join(' · '))}</div>`,
          )
          .addTo(this.map);

        this.activePopup.on('close', () => {
          this.activePopup = null;
        });
      });

      host.append(el);
      const marker = new maplibregl.Marker({ element: host, anchor: 'center' })
        .setLngLat([cluster.lng, cluster.lat])
        .addTo(this.map);
      this.signalMarkers.push(marker);
    }
  }

  private createContextMenuElement(): {
    menu: HTMLDivElement;
    coordsEl: HTMLDivElement;
  } {
    const menu = document.createElement('div');
    menu.className = 'map-context-menu';
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', 'Map waypoint actions');
    menu.hidden = true;

    const coordsEl = document.createElement('div');
    coordsEl.className = 'map-context-menu__coords';
    menu.append(coordsEl);

    for (const item of CONTEXT_MENU_ACTIONS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'map-context-menu__item';
      btn.setAttribute('role', 'menuitem');
      btn.dataset['action'] = item.action;
      btn.innerHTML =
        `<span class="map-context-menu__badge ${item.badgeClass}" aria-hidden="true">${escapeHtml(
          item.badge,
        )}</span>` + `<span>${escapeHtml(item.label)}</span>`;

      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const targetLngLat = this.contextLngLat;
        this.closeContextMenu(false);
        if (targetLngLat) {
          this.callbacks.onContextAction?.(item.action, targetLngLat);
        }
      });

      menu.append(btn);
    }

    return { menu, coordsEl };
  }

  private openContextMenu(point: maplibregl.Point, lngLat: LngLat): void {
    this.dismissActivePopup();
    this.contextLngLat = lngLat;
    this.contextCoordsEl.textContent = `${lngLat.lat.toFixed(5)}, ${lngLat.lng.toFixed(5)}`;

    // Reveal first to measure actual dimensions before clamping inside map container
    this.contextMenuEl.hidden = false;
    const menuWidth = this.contextMenuEl.offsetWidth || 190;
    const menuHeight = this.contextMenuEl.offsetHeight || 140;
    const maxX = Math.max(8, this.container.clientWidth - menuWidth - 8);
    const maxY = Math.max(8, this.container.clientHeight - menuHeight - 8);
    const left = Math.max(8, Math.min(Math.round(point.x), maxX));
    const top = Math.max(8, Math.min(Math.round(point.y), maxY));

    this.contextMenuEl.style.left = `${left}px`;
    this.contextMenuEl.style.top = `${top}px`;

    document.addEventListener('pointerdown', this.onDocumentPointerDown, true);
    document.addEventListener('keydown', this.onDocumentKeyDown, true);

    const firstItem = this.contextMenuEl.querySelector<HTMLButtonElement>('[role="menuitem"]');
    firstItem?.focus();
  }

  private closeContextMenu(restoreFocus: boolean): void {
    if (this.contextMenuEl.hidden) return;
    this.contextMenuEl.hidden = true;
    this.contextLngLat = null;
    document.removeEventListener('pointerdown', this.onDocumentPointerDown, true);
    document.removeEventListener('keydown', this.onDocumentKeyDown, true);
    if (restoreFocus && !this.destroyed) {
      this.map.getCanvas().focus();
    }
  }

  private fitToRoutes(a: AnalyzedRoute, b: AnalyzedRoute): void {
    const bounds = new maplibregl.LngLatBounds();
    for (const [lng, lat] of a.coordinates) {
      if (Number.isFinite(lng) && Number.isFinite(lat)) {
        bounds.extend([lng, lat]);
      }
    }
    for (const [lng, lat] of b.coordinates) {
      if (Number.isFinite(lng) && Number.isFinite(lat)) {
        bounds.extend([lng, lat]);
      }
    }

    if (bounds.isEmpty()) return;

    const isMobile = window.innerWidth < 860;
    let padding: maplibregl.PaddingOptions;

    if (isMobile) {
      const maxVerticalBudget = Math.max(96, window.innerHeight - 120);
      const rawTop = this.topInsetPx !== null ? Math.max(48, this.topInsetPx) : 96;
      const rawBottom =
        this.bottomInsetPx !== null
          ? this.bottomInsetPx
          : Math.round(window.innerHeight * 0.28);
      const topPad = Math.min(rawTop, Math.round(maxVerticalBudget * 0.42));
      const bottomPad = Math.max(48, Math.min(rawBottom, maxVerticalBudget - topPad));
      padding = { top: topPad, right: 28, bottom: bottomPad, left: 28 };
    } else {
      const topPad =
        this.topInsetPx !== null ? Math.max(56, Math.min(this.topInsetPx, 160)) : 64;
      const leftPad =
        this.leftInsetPx !== null
          ? Math.max(56, Math.min(this.leftInsetPx, Math.round(window.innerWidth * 0.55)))
          : 56;
      padding = { top: topPad, right: 56, bottom: 64, left: leftPad };
    }

    this.map.fitBounds(bounds, {
      padding,
      maxZoom: 15.5,
      duration: this.prefersReducedMotion() ? 0 : 650,
    });
  }
}
