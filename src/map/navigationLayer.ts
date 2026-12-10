import maplibregl from 'maplibre-gl';
import type { NavigationMapPose } from '../navigation/types';
import { haversineMeters } from '../routing/routeAnalyzer';
import type { AnalyzedRoute, TurnInstruction } from '../types';

export interface NavigationCameraOptions {
  center: [number, number];
  zoom: number;
  bearing: number;
  pitch: number;
  padding: {
    top: number;
    bottom: number;
    left: number;
    right: number;
  };
  duration: number;
}

const COMPLETED_SOURCE_ID = 'nav-completed-route';
const COMPLETED_LAYER_ID = 'nav-completed-route-line';
const NEXT_TURN_SOURCE_ID = 'nav-next-turn';
const NEXT_TURN_HALO_LAYER_ID = 'nav-next-turn-halo';
const NEXT_TURN_RING_LAYER_ID = 'nav-next-turn-ring';
const NEXT_TURN_DOT_LAYER_ID = 'nav-next-turn-dot';

const EMPTY_FEATURE_COLLECTION: GeoJSON.FeatureCollection = {
  type: 'FeatureCollection',
  features: [],
};

/**
 * Computes the shortest signed angular delta in degrees from `fromDeg` to `toDeg`,
 * always normalized into `(-180, 180]` so camera and puck rotations never spin
 * the long way across the 0° / 360° boundary.
 */
export function shortestBearingDelta(fromDeg: number, toDeg: number): number {
  if (!Number.isFinite(fromDeg) || !Number.isFinite(toDeg)) return 0;
  let delta = ((((toDeg - fromDeg) % 360) + 540) % 360) - 180;
  if (delta === -180) delta = 180;
  return delta === 0 ? 0 : delta;
}

/**
 * Slices a 3D route polyline from distance `0` up to `distanceAlongRouteMeters`,
 * interpolating the final vertex accurately so the completed-route overlay terminates
 * cleanly at the rider's snapped position.
 */
export function sliceCompletedRouteCoordinates(
  coordinates: [number, number, number][],
  distanceAlongRouteMeters: number,
): [number, number][] {
  if (
    !Number.isFinite(distanceAlongRouteMeters) ||
    distanceAlongRouteMeters <= 1 ||
    coordinates.length < 2
  ) {
    return [];
  }

  const first = coordinates[0];
  if (!Number.isFinite(first[0]) || !Number.isFinite(first[1])) {
    return [];
  }

  const result: [number, number][] = [[first[0], first[1]]];
  let accumulated = 0;

  for (let i = 1; i < coordinates.length; i++) {
    const prev = coordinates[i - 1];
    const curr = coordinates[i];
    if (
      !Number.isFinite(prev[0]) ||
      !Number.isFinite(prev[1]) ||
      !Number.isFinite(curr[0]) ||
      !Number.isFinite(curr[1])
    ) {
      continue;
    }

    const segLen = haversineMeters(prev[0], prev[1], curr[0], curr[1]);
    if (accumulated + segLen >= distanceAlongRouteMeters) {
      const remaining = distanceAlongRouteMeters - accumulated;
      if (segLen > 1e-6) {
        const t = Math.max(0, Math.min(1, remaining / segLen));
        const lng = prev[0] + t * (curr[0] - prev[0]);
        const lat = prev[1] + t * (curr[1] - prev[1]);
        if (t > 0 || result.length === 1) {
          result.push([lng, lat]);
        }
      }
      break;
    }

    accumulated += segLen;
    result.push([curr[0], curr[1]]);
  }

  return result.length >= 2 ? result : [];
}

/**
 * Builds MapLibre `easeTo` camera options for active turn-by-turn navigation.
 * In `'heading-up'` mode, tilts the map and biases top padding so the rider chevron
 * sits in the lower-third with generous forward look-ahead.
 */
export function buildNavigationCameraOptions(
  pose: NavigationMapPose,
  viewportHeightPx: number,
  reducedMotion: boolean,
): NavigationCameraOptions {
  const duration = reducedMotion ? 0 : 450;
  const center: [number, number] = [pose.position.lng, pose.position.lat];

  if (pose.cameraMode === 'heading-up') {
    const safeHeight =
      Number.isFinite(viewportHeightPx) && viewportHeightPx > 0 ? viewportHeightPx : 640;
    const top = Math.min(180, Math.round(safeHeight * 0.28));
    const bottom = Math.min(140, Math.round(safeHeight * 0.2));
    return {
      center,
      zoom: 17.2,
      bearing: Number.isFinite(pose.bearingDeg) ? pose.bearingDeg : 0,
      pitch: 46,
      padding: { top, bottom, left: 24, right: 24 },
      duration,
    };
  }

  return {
    center,
    zoom: 16.4,
    bearing: 0,
    pitch: 0,
    padding: { top: 130, bottom: 130, left: 24, right: 24 },
    duration,
  };
}

function ensureNavOverlayStyles(): void {
  if (typeof document === 'undefined') return;
  if (document.getElementById('fahrr-nav-overlay-styles')) return;

  const style = document.createElement('style');
  style.id = 'fahrr-nav-overlay-styles';
  style.textContent = `
:where(.nav-rider-puck) {
  position: relative;
  inline-size: 46px;
  block-size: 46px;
  display: grid;
  place-items: center;
  pointer-events: none;
  --rider-bearing: 0deg;
}
:where(.nav-rider-puck__halo) {
  position: absolute;
  inset: 3px;
  border-radius: 50%;
  background: rgba(0, 135, 90, 0.22);
  box-shadow:
    0 0 0 2.5px rgba(255, 255, 255, 0.92),
    0 4px 12px rgba(15, 23, 42, 0.24);
}
:where(.nav-rider-puck__rotor) {
  position: relative;
  inline-size: 32px;
  block-size: 32px;
  display: grid;
  place-items: center;
  transform: rotate(var(--rider-bearing, 0deg));
  will-change: transform;
  filter: drop-shadow(0 3px 8px rgba(3, 24, 17, 0.42));
}
:where(.nav-rider-puck__svg) {
  inline-size: 30px;
  block-size: 30px;
  display: block;
}
:where(.nav-rider-puck.is-off-route .nav-rider-puck__halo) {
  background: rgba(239, 68, 68, 0.26);
  box-shadow:
    0 0 0 2.5px rgba(255, 255, 255, 0.92),
    0 4px 12px rgba(185, 28, 28, 0.34);
}
:where(.nav-rider-puck.is-off-route .nav-rider-puck__arrow-fill) {
  fill: #dc2626;
}
`;
  document.head.append(style);
}

function createRiderPuckElement(): HTMLDivElement {
  ensureNavOverlayStyles();

  const root = document.createElement('div');
  root.className = 'nav-rider-puck';
  root.setAttribute('role', 'img');
  root.setAttribute('aria-label', 'Your navigation position');

  const halo = document.createElement('span');
  halo.className = 'nav-rider-puck__halo';
  halo.setAttribute('aria-hidden', 'true');

  const rotor = document.createElement('span');
  rotor.className = 'nav-rider-puck__rotor';
  rotor.setAttribute('aria-hidden', 'true');
  rotor.innerHTML =
    '<svg class="nav-rider-puck__svg" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg">' +
    '<path class="nav-rider-puck__arrow-fill" d="M16 3L27.5 27L16 21.8L4.5 27L16 3Z" ' +
    'fill="#00875a" stroke="#ffffff" stroke-width="2.6" stroke-linejoin="round"/>' +
    '</svg>';

  root.append(halo, rotor);
  return root;
}

export class NavigationMapOverlay {
  private map: maplibregl.Map;
  private active = false;
  private activeRoute: AnalyzedRoute | null = null;
  private lastPose: NavigationMapPose | null = null;
  private isDarkBasemap = false;
  private reducedMotion = false;
  private destroyed = false;

  // Rider DOM marker
  private riderMarker: maplibregl.Marker | null = null;
  private riderElement: HTMLDivElement | null = null;
  private displayedPuckAngleDeg: number | null = null;

  // Programmatic camera move guard
  private programmaticMove = false;
  private programmaticMoveToken = 0;
  private programmaticTimer: number | null = null;
  private pendingMoveEndHandler: (() => void) | null = null;

  // Next-turn pulsing animation
  private pulseRafId: number | null = null;

  private readonly onMapRotate = (): void => {
    if (this.destroyed || !this.lastPose || !this.riderElement) return;
    this.syncRiderPuckRotation(this.lastPose.bearingDeg);
  };

  constructor(map: maplibregl.Map) {
    this.map = map;
    this.map.on('rotate', this.onMapRotate);
  }

  /**
   * Idempotently ensures navigation GeoJSON sources and layers exist in the
   * current MapLibre style. Safe to call repeatedly on `style.load`.
   */
  public ensureLayers(isDarkBasemap: boolean): void {
    if (this.destroyed) return;
    this.isDarkBasemap = isDarkBasemap;
    if (!this.map.isStyleLoaded()) return;

    const accentColor = isDarkBasemap ? '#30d158' : '#00875a';
    const contrastStroke = isDarkBasemap ? '#0b0d0e' : '#ffffff';
    const completedColor = isDarkBasemap ? '#485461' : '#94a3b8';

    if (!this.map.getSource(COMPLETED_SOURCE_ID)) {
      this.map.addSource(COMPLETED_SOURCE_ID, {
        type: 'geojson',
        data: EMPTY_FEATURE_COLLECTION,
      });
    }

    if (!this.map.getLayer(COMPLETED_LAYER_ID)) {
      const beforeId = this.map.getLayer('focused-cue-halo')
        ? 'focused-cue-halo'
        : undefined;
      this.map.addLayer(
        {
          id: COMPLETED_LAYER_ID,
          type: 'line',
          source: COMPLETED_SOURCE_ID,
          layout: {
            'line-join': 'round',
            'line-cap': 'round',
          },
          paint: {
            'line-color': completedColor,
            'line-width': 6.5,
            'line-opacity': isDarkBasemap ? 0.84 : 0.8,
          },
        },
        beforeId,
      );
    }

    if (!this.map.getSource(NEXT_TURN_SOURCE_ID)) {
      this.map.addSource(NEXT_TURN_SOURCE_ID, {
        type: 'geojson',
        data: EMPTY_FEATURE_COLLECTION,
      });
    }

    if (!this.map.getLayer(NEXT_TURN_HALO_LAYER_ID)) {
      this.map.addLayer({
        id: NEXT_TURN_HALO_LAYER_ID,
        type: 'circle',
        source: NEXT_TURN_SOURCE_ID,
        paint: {
          'circle-radius': 20,
          'circle-color': accentColor,
          'circle-opacity': 0.24,
        },
      });
    }

    if (!this.map.getLayer(NEXT_TURN_RING_LAYER_ID)) {
      this.map.addLayer({
        id: NEXT_TURN_RING_LAYER_ID,
        type: 'circle',
        source: NEXT_TURN_SOURCE_ID,
        paint: {
          'circle-radius': 12,
          'circle-color': 'rgba(0, 0, 0, 0)',
          'circle-stroke-color': accentColor,
          'circle-stroke-width': 3,
        },
      });
    }

    if (!this.map.getLayer(NEXT_TURN_DOT_LAYER_ID)) {
      this.map.addLayer({
        id: NEXT_TURN_DOT_LAYER_ID,
        type: 'circle',
        source: NEXT_TURN_SOURCE_ID,
        paint: {
          'circle-radius': 5.5,
          'circle-color': contrastStroke,
          'circle-stroke-color': accentColor,
          'circle-stroke-width': 2.5,
        },
      });
    }
  }

  public setActive(
    active: boolean,
    activeRoute: AnalyzedRoute | null,
    isDarkBasemap: boolean,
    reducedMotion: boolean,
  ): void {
    if (this.destroyed) return;
    const wasActive = this.active;
    this.active = active;
    this.activeRoute = activeRoute;
    this.isDarkBasemap = isDarkBasemap;
    this.reducedMotion = reducedMotion;

    if (!active) {
      this.clear();
      if (wasActive) {
        const duration = reducedMotion ? 0 : 450;
        this.runProgrammaticCameraMove(duration, () => {
          this.map.easeTo({
            pitch: 0,
            bearing: 0,
            padding: { top: 0, bottom: 0, left: 0, right: 0 },
            duration,
          });
        });
      }
      return;
    }

    if (this.map.isStyleLoaded()) {
      this.ensureLayers(isDarkBasemap);
      if (this.lastPose) {
        this.syncPoseVisuals(this.lastPose);
      }
    }
  }

  public setActiveRoute(route: AnalyzedRoute | null): void {
    if (this.destroyed) return;
    this.activeRoute = route;
    if (this.active && this.lastPose) {
      this.updateCompletedRouteSource(this.lastPose.distanceAlongRouteMeters);
    }
  }

  public updatePose(pose: NavigationMapPose, reducedMotion: boolean): void {
    if (this.destroyed) return;
    this.lastPose = pose;
    this.reducedMotion = reducedMotion;

    this.syncPoseVisuals(pose);

    if (pose.followCamera) {
      const containerHeight =
        this.map.getContainer()?.clientHeight ||
        (typeof window !== 'undefined' ? window.innerHeight : 640);
      const cameraOpts = buildNavigationCameraOptions(
        pose,
        containerHeight,
        reducedMotion,
      );
      const targetBearing =
        this.map.getBearing() +
        shortestBearingDelta(this.map.getBearing(), cameraOpts.bearing);

      this.runProgrammaticCameraMove(cameraOpts.duration, () => {
        this.map.easeTo({
          ...cameraOpts,
          bearing: targetBearing,
        });
      });
    }
  }

  /**
   * Re-applies the visual state (rider puck + GeoJSON sources) for a pose without
   * issuing a camera move. Used after basemap `style.load` transitions.
   */
  public syncPoseVisuals(pose: NavigationMapPose): void {
    if (this.destroyed) return;
    this.lastPose = pose;

    if (this.map.isStyleLoaded()) {
      this.ensureLayers(this.isDarkBasemap);
    }

    this.updateRiderMarker(pose);
    this.updateCompletedRouteSource(pose.distanceAlongRouteMeters);
    this.updateNextTurnSource(pose.nextCue);
  }

  public isProgrammaticCameraMove(): boolean {
    return this.programmaticMove;
  }

  public clear(): void {
    this.stopNextTurnPulse();
    this.lastPose = null;
    this.displayedPuckAngleDeg = null;

    if (this.riderMarker) {
      this.riderMarker.remove();
      this.riderMarker = null;
      this.riderElement = null;
    }

    if (this.destroyed || !this.map.isStyleLoaded()) return;

    (
      this.map.getSource(COMPLETED_SOURCE_ID) as maplibregl.GeoJSONSource | undefined
    )?.setData(EMPTY_FEATURE_COLLECTION);
    (
      this.map.getSource(NEXT_TURN_SOURCE_ID) as maplibregl.GeoJSONSource | undefined
    )?.setData(EMPTY_FEATURE_COLLECTION);
  }

  public destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.active = false;

    this.stopNextTurnPulse();
    this.clearProgrammaticTimer();
    this.detachPendingMoveEnd();
    this.programmaticMove = false;
    this.programmaticMoveToken++;

    this.map.off('rotate', this.onMapRotate);

    if (this.riderMarker) {
      this.riderMarker.remove();
      this.riderMarker = null;
      this.riderElement = null;
    }

    this.activeRoute = null;
    this.lastPose = null;
    this.displayedPuckAngleDeg = null;
  }

  private updateRiderMarker(pose: NavigationMapPose): void {
    if (
      typeof document === 'undefined' ||
      !Number.isFinite(pose.position.lng) ||
      !Number.isFinite(pose.position.lat)
    ) {
      return;
    }

    if (!this.riderMarker || !this.riderElement) {
      const host = document.createElement('div');
      host.className = 'map-marker-host';
      this.riderElement = createRiderPuckElement();
      host.append(this.riderElement);
      this.riderMarker = new maplibregl.Marker({
        element: host,
        anchor: 'center',
      })
        .setLngLat([pose.position.lng, pose.position.lat])
        .addTo(this.map);
    } else {
      this.riderMarker.setLngLat([pose.position.lng, pose.position.lat]);
    }

    this.riderElement.classList.toggle('is-off-route', pose.offRoute);
    this.syncRiderPuckRotation(pose.bearingDeg);
  }

  private syncRiderPuckRotation(bearingDeg: number): void {
    if (!this.riderElement) return;
    const mapBearing = this.map.getBearing();
    const relativeBearing =
      (Number.isFinite(bearingDeg) ? bearingDeg : 0) -
      (Number.isFinite(mapBearing) ? mapBearing : 0);

    if (this.displayedPuckAngleDeg === null) {
      this.displayedPuckAngleDeg = ((relativeBearing % 360) + 360) % 360;
    } else {
      this.displayedPuckAngleDeg += shortestBearingDelta(
        this.displayedPuckAngleDeg,
        relativeBearing,
      );
    }

    this.riderElement.style.setProperty(
      '--rider-bearing',
      `${this.displayedPuckAngleDeg.toFixed(1)}deg`,
    );
  }

  private updateCompletedRouteSource(distanceAlongRouteMeters: number): void {
    if (!this.map.isStyleLoaded()) return;
    const source = this.map.getSource(COMPLETED_SOURCE_ID) as
      | maplibregl.GeoJSONSource
      | undefined;
    if (!source) return;

    const coords = this.activeRoute
      ? sliceCompletedRouteCoordinates(
          this.activeRoute.coordinates,
          distanceAlongRouteMeters,
        )
      : [];

    if (coords.length < 2) {
      source.setData(EMPTY_FEATURE_COLLECTION);
      return;
    }

    source.setData({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {},
          geometry: {
            type: 'LineString',
            coordinates: coords,
          },
        },
      ],
    });
  }

  private updateNextTurnSource(nextCue: TurnInstruction | null): void {
    if (!this.map.isStyleLoaded()) return;
    const source = this.map.getSource(NEXT_TURN_SOURCE_ID) as
      | maplibregl.GeoJSONSource
      | undefined;
    if (!source) return;

    if (!nextCue || !Number.isFinite(nextCue.lng) || !Number.isFinite(nextCue.lat)) {
      source.setData(EMPTY_FEATURE_COLLECTION);
      this.stopNextTurnPulse();
      return;
    }

    source.setData({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {
            maneuver: nextCue.maneuver,
            text: nextCue.text,
          },
          geometry: {
            type: 'Point',
            coordinates: [nextCue.lng, nextCue.lat],
          },
        },
      ],
    });

    if (this.reducedMotion) {
      this.stopNextTurnPulse();
      if (this.map.getLayer(NEXT_TURN_HALO_LAYER_ID)) {
        this.map.setPaintProperty(NEXT_TURN_HALO_LAYER_ID, 'circle-radius', 20);
        this.map.setPaintProperty(NEXT_TURN_HALO_LAYER_ID, 'circle-opacity', 0.24);
      }
    } else {
      this.startNextTurnPulse();
    }
  }

  private startNextTurnPulse(): void {
    if (this.pulseRafId !== null || typeof window === 'undefined') return;

    const tick = (nowMs: number): void => {
      if (this.destroyed || this.reducedMotion || !this.lastPose?.nextCue) {
        this.pulseRafId = null;
        return;
      }

      if (this.map.isStyleLoaded() && this.map.getLayer(NEXT_TURN_HALO_LAYER_ID)) {
        const phase = (Math.sin((nowMs / 1000) * Math.PI * 1.4) + 1) / 2; // 0..1
        this.map.setPaintProperty(
          NEXT_TURN_HALO_LAYER_ID,
          'circle-radius',
          17 + phase * 8,
        );
        this.map.setPaintProperty(
          NEXT_TURN_HALO_LAYER_ID,
          'circle-opacity',
          0.14 + (1 - phase) * 0.18,
        );
      }

      this.pulseRafId = window.requestAnimationFrame(tick);
    };

    this.pulseRafId = window.requestAnimationFrame(tick);
  }

  private stopNextTurnPulse(): void {
    if (this.pulseRafId !== null && typeof window !== 'undefined') {
      window.cancelAnimationFrame(this.pulseRafId);
      this.pulseRafId = null;
    }
  }

  private runProgrammaticCameraMove(durationMs: number, execute: () => void): void {
    this.clearProgrammaticTimer();
    this.detachPendingMoveEnd();

    const token = ++this.programmaticMoveToken;
    this.programmaticMove = true;

    try {
      execute();
    } catch {
      if (this.programmaticMoveToken === token) {
        this.programmaticMove = false;
      }
      return;
    }

    if (durationMs <= 0 || !this.map.isMoving()) {
      if (this.programmaticMoveToken === token) {
        this.programmaticMove = false;
      }
      return;
    }

    const onMoveEnd = (): void => {
      if (this.programmaticMoveToken === token) {
        this.programmaticMove = false;
        this.clearProgrammaticTimer();
        this.pendingMoveEndHandler = null;
      }
    };

    this.pendingMoveEndHandler = onMoveEnd;
    this.map.once('moveend', onMoveEnd);

    if (typeof window !== 'undefined') {
      this.programmaticTimer = window.setTimeout(() => {
        this.programmaticTimer = null;
        if (this.programmaticMoveToken === token) {
          this.programmaticMove = false;
          this.detachPendingMoveEnd();
        }
      }, durationMs + 120);
    }
  }

  private clearProgrammaticTimer(): void {
    if (this.programmaticTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.programmaticTimer);
      this.programmaticTimer = null;
    }
  }

  private detachPendingMoveEnd(): void {
    if (this.pendingMoveEndHandler) {
      this.map.off('moveend', this.pendingMoveEndHandler);
      this.pendingMoveEndHandler = null;
    }
  }
}
