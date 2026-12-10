import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type {
  AnalyzedRoute,
  AnalyzedSegment,
  LngLat,
  MapContextAction,
  RouteComparison,
  RouteHoverInfo,
  RouteId,
  SurfaceCategory,
  Waypoint,
} from '../types';
import { escapeHtml, formatDistance } from '../utils/html';

export type BasemapMode = 'clean' | 'cyclosm';
export type { MapContextAction, RouteHoverInfo, RouteId };

const ARROW_IMAGE_ID = 'fahrr-direction-arrow';
const HIT_BOX_PX = 8;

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
:where(.map-context-menu) {
  position: absolute;
  z-index: 30;
  min-inline-size: 11.5rem;
  padding: 0.3rem;
  border-radius: 0.7rem;
  border: 1px solid var(--border-color, #d7e2e6);
  background: var(--bg-surface, #ffffff);
  color: var(--text-primary, #102026);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.22);
  display: flex;
  flex-direction: column;
  gap: 0.12rem;
  font-family: inherit;
}
:where(.map-context-menu[hidden]) {
  display: none;
}
:where(.map-context-menu__coords) {
  padding: 0.25rem 0.55rem 0.35rem;
  font-size: 0.7rem;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  color: var(--text-secondary, #4a6069);
  border-block-end: 1px solid var(--border-color, #d7e2e6);
  margin-block-end: 0.15rem;
}
:where(.map-context-menu__item) {
  display: flex;
  align-items: center;
  gap: 0.55rem;
  inline-size: 100%;
  min-block-size: 2.15rem;
  padding: 0.38rem 0.55rem;
  border: 0;
  border-radius: 0.45rem;
  background: transparent;
  color: var(--text-primary, #102026);
  font-family: inherit;
  font-size: 0.82rem;
  font-weight: 600;
  text-align: start;
  cursor: pointer;
}
:where(.map-context-menu__item:hover),
:where(.map-context-menu__item:focus-visible) {
  background: var(--brand-soft, #e6f6f4);
  outline: none;
}
:where(.map-context-menu__item:focus-visible) {
  box-shadow: inset 0 0 0 2px var(--brand, #0f766e);
}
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
:where(.signal-marker) {
  min-inline-size: 24px;
  min-block-size: 24px;
  padding: 0;
  font-family: inherit;
  line-height: 1;
}
:where(.signal-marker:focus-visible),
:where(.fahrr-marker:focus-visible) {
  outline: 2.5px solid var(--brand, #0f766e);
  outline-offset: 2px;
}
:where(.fahrr-marker) {
  padding: 0;
  font-family: inherit;
}
:where(.maplibregl-popup-tip) {
  border-left-color: var(--bg-surface, #ffffff);
  border-right-color: var(--bg-surface, #ffffff);
}
:where(.maplibregl-popup-close-button) {
  color: var(--text-secondary, #4a6069);
  font-size: 1rem;
  padding: 0.15rem 0.4rem;
}
:where(.maplibregl-popup-close-button:hover),
:where(.maplibregl-popup-close-button:focus-visible) {
  color: var(--text-primary, #102026);
  background: var(--brand-soft, #e6f6f4);
  outline: none;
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

function projectDistanceAlongSegment(segment: AnalyzedSegment, lngLat: LngLat): number {
  const coords = segment.coordinates;
  if (coords.length < 2) return segment.startDistanceMeters;

  const span = Math.max(0, segment.endDistanceMeters - segment.startDistanceMeters);
  if (span <= 0) return segment.startDistanceMeters;

  // Approximate planar projection scaled by cos(lat) for sub-km segment interpolation
  const cosLat = Math.cos((lngLat.lat * Math.PI) / 180);
  let totalPlanar = 0;
  const cumLen: number[] = [0];
  for (let i = 1; i < coords.length; i++) {
    const dx = (coords[i][0] - coords[i - 1][0]) * cosLat;
    const dy = coords[i][1] - coords[i - 1][1];
    totalPlanar += Math.hypot(dx, dy);
    cumLen.push(totalPlanar);
  }
  if (totalPlanar <= 1e-12) return segment.startDistanceMeters;

  let bestDistSq = Number.POSITIVE_INFINITY;
  let bestPlanarAlong = 0;

  for (let i = 1; i < coords.length; i++) {
    const ax = coords[i - 1][0] * cosLat;
    const ay = coords[i - 1][1];
    const bx = coords[i][0] * cosLat;
    const by = coords[i][1];
    const px = lngLat.lng * cosLat;
    const py = lngLat.lat;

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
    }
  }

  const frac = Math.max(0, Math.min(1, bestPlanarAlong / totalPlanar));
  return segment.startDistanceMeters + frac * span;
}

export interface MapCallbacks {
  onMapClick: (lngLat: LngLat) => void;
  onWaypointDrag: (waypointId: string, lngLat: LngLat) => void;
  onSelectRoute?: (routeId: RouteId) => void;
  onContextAction?: (action: MapContextAction, lngLat: LngLat) => void;
  onRouteHover?: (info: RouteHoverInfo | null) => void;
}

export class MapController {
  private container: HTMLElement;
  private map: maplibregl.Map;
  private basemapMode: BasemapMode = 'clean';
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
  private hoveredSegmentId: number | null = null;
  private isHoveringActiveRoute = false;
  private isHoveringComparisonRoute = false;
  private bottomInsetPx: number | null = null;
  private callbacks: MapCallbacks;
  private colorSchemeMedia: MediaQueryList;
  private reducedMotionMedia: MediaQueryList;
  private styleVersion = 0;
  private destroyed = false;

  // Hover throttling
  private hoverRafId: number | null = null;
  private pendingHoverEvent: maplibregl.MapMouseEvent | null = null;

  // Context menu
  private contextMenuEl: HTMLDivElement;
  private contextCoordsEl: HTMLDivElement;
  private contextLngLat: LngLat | null = null;

  // Bound event listeners for leak-free cleanup
  private readonly onColorSchemeChange = (e: MediaQueryListEvent): void => {
    if (this.destroyed) return;
    this.isDark = e.matches;
    if (this.basemapMode === 'clean') {
      this.applyStyle();
    }
  };

  private readonly onCanvasMouseLeave = (): void => {
    if (this.destroyed) return;
    this.cancelPendingHover();
    this.clearRouteHoverState();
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
      items[(currentIdx + 1 + items.length) % items.length].focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      items[(currentIdx - 1 + items.length) % items.length].focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      items[0].focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      items[items.length - 1].focus();
    }
  };

  constructor(container: HTMLElement, initialCenter: LngLat, callbacks: MapCallbacks) {
    ensureMapFallbackStyles();
    this.container = container;
    this.callbacks = callbacks;
    this.colorSchemeMedia = window.matchMedia('(prefers-color-scheme: dark)');
    this.reducedMotionMedia = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.isDark = this.colorSchemeMedia.matches;

    this.map = new maplibregl.Map({
      container,
      style: createBasemapStyle(this.basemapMode, this.isDark),
      center: [initialCenter.lng, initialCenter.lat],
      zoom: 12.6,
      attributionControl: { compact: true },
    });

    this.map.addControl(
      new maplibregl.NavigationControl({ showCompass: true }),
      'top-right',
    );
    this.map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-right');

    // Build accessible right-click context menu inside map container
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
          this.showSegmentPopup(activeHits[0], e.lngLat);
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
      if (!this.contextMenuEl.hidden) {
        this.closeContextMenu(false);
      }
    });

    this.map.getCanvas().addEventListener('mouseleave', this.onCanvasMouseLeave);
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

  public setShowSignals(show: boolean): void {
    if (this.destroyed) return;
    this.showSignals = show;
    this.renderSignalMarkers();
  }

  public setBottomInset(px: number): void {
    if (!Number.isFinite(px) || px < 0) {
      this.bottomInsetPx = null;
      return;
    }
    this.bottomInsetPx = Math.round(px);
  }

  public setGpsLocation(lngLat: LngLat, centerMap = false): void {
    if (this.destroyed) return;
    if (!this.gpsMarker) {
      const el = document.createElement('div');
      el.className = 'gps-dot';
      el.setAttribute('role', 'img');
      el.setAttribute('aria-label', 'Your current GPS position');
      this.gpsMarker = new maplibregl.Marker({ element: el })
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
      });

      const marker = new maplibregl.Marker({ element: el, draggable: true })
        .setLngLat([wp.lng, wp.lat])
        .addTo(this.map);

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
    this.applyCategoryHighlight();
  }

  public renderComparison(
    comparison: RouteComparison,
    activeId: RouteId,
    fitBounds = true,
  ): void {
    if (this.destroyed) return;
    this.lastComparison = comparison;
    this.lastActiveRouteId = activeId;
    if (fitBounds) {
      this.pendingFitBounds = true;
    }

    if (!this.map.isStyleLoaded()) return;
    this.ensureRouteLayers();

    // Clear stale feature-state before replacing active route features
    this.clearHoveredSegmentFeatureState();

    const activeRoute = activeId === 'smooth' ? comparison.smooth : comparison.standard;
    const otherRoute = activeId === 'smooth' ? comparison.standard : comparison.smooth;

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
    this.renderSignalMarkers();

    if (this.pendingFitBounds) {
      this.pendingFitBounds = false;
      this.fitToCurrentRoutes();
    }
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

  public destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.styleVersion++;

    this.cancelPendingHover();
    this.closeContextMenu(false);
    this.dismissActivePopup();

    for (const marker of this.waypointMarkers) marker.remove();
    this.waypointMarkers = [];
    this.clearSignalMarkers();
    this.clearGpsLocation();

    this.colorSchemeMedia.removeEventListener('change', this.onColorSchemeChange);
    this.map.getCanvas().removeEventListener('mouseleave', this.onCanvasMouseLeave);
    document.removeEventListener('pointerdown', this.onDocumentPointerDown, true);
    document.removeEventListener('keydown', this.onDocumentKeyDown, true);

    this.contextMenuEl.remove();
    this.map.remove();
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

  private applyStyle(): void {
    const version = ++this.styleVersion;
    this.hoveredSegmentId = null;
    this.isHoveringComparisonRoute = false;

    this.map.setStyle(createBasemapStyle(this.basemapMode, this.isDark));
    this.map.once('style.load', () => {
      if (this.destroyed || version !== this.styleVersion) return;
      this.onStyleReady();
    });
  }

  private onStyleReady(): void {
    this.ensureRouteLayers();
    if (this.lastComparison) {
      const shouldFit = this.pendingFitBounds;
      this.renderComparison(this.lastComparison, this.lastActiveRouteId, shouldFit);
    } else {
      this.updateHoverPointSource();
    }
  }

  private ensureDirectionArrowImage(): void {
    if (this.map.hasImage(ARROW_IMAGE_ID)) return;
    const arrow = createDirectionArrowImage();
    if (!arrow) return;
    this.map.addImage(ARROW_IMAGE_ID, arrow, { sdf: true, pixelRatio: 2 });
  }

  private ensureRouteLayers(): void {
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
          'line-color': this.isDark ? '#94a3b8' : '#475569',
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
          'line-color': this.isDark ? '#020617' : '#ffffff',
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
            'icon-color': this.isDark ? '#020617' : '#ffffff',
            'icon-halo-color': this.isDark
              ? 'rgba(255, 255, 255, 0.35)'
              : 'rgba(15, 23, 42, 0.35)',
            'icon-halo-width': 0.8,
            'icon-opacity': 0.92,
          },
        });
      }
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
          'circle-color': this.isDark ? '#2dd4bf' : '#0f766e',
          'circle-opacity': 0.25,
        },
      });

      this.map.addLayer({
        id: 'route-hover-point-dot',
        type: 'circle',
        source: 'route-hover-point',
        paint: {
          'circle-radius': 5.5,
          'circle-color': this.isDark ? '#2dd4bf' : '#0f766e',
          'circle-stroke-color': this.isDark ? '#020617' : '#ffffff',
          'circle-stroke-width': 2.5,
        },
      });
    }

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
        const lngLat: LngLat = { lng: e.lngLat.lng, lat: e.lngLat.lat };
        const distanceMeters = segment
          ? projectDistanceAlongSegment(segment, lngLat)
          : Number(props['startDistanceMeters'] ?? 0);

        this.isHoveringActiveRoute = true;
        this.callbacks.onRouteHover?.({
          lngLat,
          segmentIndex: Number.isFinite(segIdx) ? segIdx : 0,
          category,
          distanceMeters,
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
      this.callbacks.onRouteHover?.(null);
    }
  }

  private getActiveRoute(): AnalyzedRoute | null {
    if (!this.lastComparison) return null;
    return this.lastActiveRouteId === 'smooth'
      ? this.lastComparison.smooth
      : this.lastComparison.standard;
  }

  private showSegmentPopup(
    feature: maplibregl.MapGeoJSONFeature,
    lngLat: maplibregl.LngLat,
  ): void {
    const p = feature.properties ?? {};
    const rawCat = p['category'] as SurfaceCategory | undefined;
    const label =
      (rawCat && SURFACE_LABELS[rawCat]) || SURFACE_LABELS.unknown;
    const dist = Number(p['distanceMeters'] || 0);
    const grade = Number(p['avgGradePercent']);
    const gradeText =
      Number.isFinite(grade) && Math.abs(grade) >= 0.3
        ? ` · ${grade > 0 ? '+' : ''}${grade.toFixed(1)}% grade`
        : '';

    const details: string[] = [];
    if (p['cyclewaySurfaceTag']) details.push(`cycleway:surface=${p['cyclewaySurfaceTag']}`);
    if (p['surfaceTag']) details.push(`surface=${p['surfaceTag']}`);
    if (p['smoothnessTag']) details.push(`smoothness=${p['smoothnessTag']}`);
    if (p['highwayTag']) details.push(`highway=${p['highwayTag']}`);

    this.dismissActivePopup();
    this.activePopup = new maplibregl.Popup({ closeButton: true, maxWidth: '280px' })
      .setLngLat(lngLat)
      .setHTML(
        `<div class="popup-title">${escapeHtml(label)} · ${escapeHtml(
          formatDistance(dist),
        )}${escapeHtml(gradeText)}</div>` +
          `<div class="popup-tags">${escapeHtml(
            details.join(' · ') || 'No OSM surface tag on this way',
          )}</div>`,
      )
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

      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'signal-marker';
      el.textContent = '🚦';

      const nodeSummary = `${cluster.nodeCount} OSM signal node${
        cluster.nodeCount > 1 ? 's' : ''
      }`;
      const distLabel = Number.isFinite(cluster.distanceFromStartMeters)
        ? ` at ${formatDistance(cluster.distanceFromStartMeters)}`
        : '';
      const ariaLabel = `Traffic light crossing${distLabel} (${nodeSummary})`;
      el.title = ariaLabel;
      el.setAttribute('aria-label', ariaLabel);

      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.closeContextMenu(false);
        this.dismissActivePopup();
        this.activePopup = new maplibregl.Popup({ closeButton: true, maxWidth: '250px' })
          .setLngLat([cluster.lng, cluster.lat])
          .setHTML(
            `<div class="popup-title">Traffic light crossing${escapeHtml(distLabel)}</div>` +
              `<div class="popup-tags">${escapeHtml(nodeSummary)} clustered${
                cluster.tags ? ` · ${escapeHtml(cluster.tags)}` : ''
              }</div>`,
          )
          .addTo(this.map);

        this.activePopup.on('close', () => {
          this.activePopup = null;
        });
      });

      const marker = new maplibregl.Marker({ element: el })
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
    const rawMobileBottom =
      this.bottomInsetPx !== null
        ? this.bottomInsetPx
        : Math.round(window.innerHeight * 0.28);
    const clampedMobileBottom = Math.max(
      48,
      Math.min(rawMobileBottom, Math.max(48, window.innerHeight - 160)),
    );

    this.map.fitBounds(bounds, {
      padding: isMobile
        ? { top: 64, right: 28, bottom: clampedMobileBottom, left: 28 }
        : { top: 64, right: 56, bottom: 64, left: 56 },
      maxZoom: 15.5,
      duration: this.prefersReducedMotion() ? 0 : 650,
    });
  }
}
