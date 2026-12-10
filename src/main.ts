import './styles/main.css';
import './styles/navigation.css';
import {
  HAMBURG_CENTER,
  HAMBURG_DEMO_ROUTES,
  RIDER_PRESETS,
} from './data/hamburgPresets';
import { MapController, type BasemapMode } from './map/mapController';
import { NavigationEngine } from './navigation/navigationEngine';
import { RouteSimulator } from './navigation/routeSimulator';
import type {
  GpsStatus,
  NavigationCameraMode,
  NavigationHudState,
  NavigationMapPose,
  NavigationPositionInput,
  NavigationSnapshot,
  NavigationSourceMode,
  SimulationSpeed,
} from './navigation/types';
import { VoiceGuide, WakeLockManager } from './navigation/voiceGuide';
import { calculateRouteComparison } from './routing/brouterClient';
import { reverseGeocode } from './routing/geocoder';
import { downloadGeoJson, downloadGpx } from './routing/gpxExport';
import { computeProfileWeights, DEFAULT_PREFS } from './routing/profileBuilder';
import type {
  AnalyzedRoute,
  LngLat,
  MapContextAction,
  RouteComparison,
  RouteHoverInfo,
  RouteId,
  RoutingPrefs,
  SavedRoute,
  Waypoint,
} from './types';
import { HelpDialog } from './ui/helpDialog';
import { NavigationHud } from './ui/navigationHud';
import { ResultsPanel } from './ui/resultsPanel';
import {
  deleteFavoriteRoute,
  isRouteFavorited,
  loadFavoriteRoutes,
  loadRecentRoutes,
  loadSavedPrefs,
  recordRecentRoute,
  savePrefs,
  toggleFavoriteRoute,
} from './ui/routeStorage';
import { decodeStateFromUrl, encodeStateToUrl } from './ui/urlState';
import { WaypointsPanel } from './ui/waypointsPanel';
import { escapeHtml, formatDistance, formatDuration } from './utils/html';

// Conditional polyfill for <input type="checkbox" switch> per Modern Web Guidance
if (!('switch' in HTMLInputElement.prototype)) {
  void import('input-switch-polyfill');
}

interface AppState {
  waypoints: Waypoint[];
  prefs: RoutingPrefs;
  comparison: RouteComparison | null;
  activeRouteId: RouteId;
  loading: boolean;
  error: string | null;
  basemap: BasemapMode;
  showSignals: boolean;
  gpsWatchId: number | null;
  sheetCollapsed: boolean;
}

const state: AppState = {
  waypoints: [
    { id: 'wp-start', lng: Number.NaN, lat: Number.NaN, label: '' },
    { id: 'wp-end', lng: Number.NaN, lat: Number.NaN, label: '' },
  ],
  prefs: { ...DEFAULT_PREFS },
  comparison: null,
  activeRouteId: 'smooth',
  loading: false,
  error: null,
  basemap: 'clean',
  showSignals: true,
  gpsWatchId: null,
  sheetCollapsed: false,
};

let mapController: MapController;
let waypointsPanel: WaypointsPanel;
let resultsPanel: ResultsPanel;
let helpDialog: HelpDialog;
let navigationHud: NavigationHud;

let navEngine: NavigationEngine | null = null;
let navSimulator: RouteSimulator | null = null;
let navGpsWatchId: number | null = null;
let navRecalcAbortController: AbortController | null = null;
let navReturnFocusEl: HTMLElement | null = null;
const voiceGuide = new VoiceGuide({ enabled: true });
const wakeLockManager = new WakeLockManager();

interface NavRuntimeState {
  active: boolean;
  snapshot: NavigationSnapshot | null;
  sourceMode: NavigationSourceMode;
  cameraMode: NavigationCameraMode;
  followCamera: boolean;
  voiceEnabled: boolean;
  wakeLockActive: boolean;
  simSpeed: SimulationSpeed;
  gpsStatus: GpsStatus;
  gpsError: string | null;
  recalculating: boolean;
}

const navState: NavRuntimeState = {
  active: false,
  snapshot: null,
  sourceMode: 'gps',
  cameraMode: 'heading-up',
  followCamera: true,
  voiceEnabled: true,
  wakeLockActive: false,
  simSpeed: 2,
  gpsStatus: 'idle',
  gpsError: null,
  recalculating: false,
};

let routeAbortController: AbortController | null = null;
let routeDebounceTimer: number | null = null;
const reverseGeocodeControllers = new Map<string, AbortController>();
let gpsStartToken = 0;

function getValidWaypoints(): Waypoint[] {
  return state.waypoints.filter(
    (w) => Number.isFinite(w.lng) && Number.isFinite(w.lat),
  );
}

function prefsEqual(a: RoutingPrefs, b: RoutingPrefs): boolean {
  return (
    a.cobblestoneAversion === b.cobblestoneAversion &&
    a.trafficLightAversion === b.trafficLightAversion &&
    a.avoidPavingStones === b.avoidPavingStones &&
    a.preferQuietStreets === b.preferQuietStreets &&
    a.allowSteps === b.allowSteps
  );
}

function syncSliderVars(slider: HTMLInputElement): void {
  slider.style.setProperty('--attr-min', slider.min || '0');
  slider.style.setProperty('--attr-max', slider.max || '100');
  slider.style.setProperty('--control-value', slider.value);
}

function announce(message: string): void {
  const el = document.getElementById('sr-announcer');
  if (!el) return;
  el.textContent = '';
  window.requestAnimationFrame(() => {
    el.textContent = message;
  });
}

function showToast(message: string): void {
  const toast = document.getElementById('map-toast');
  if (toast) toast.textContent = message;
}

function cancelPendingRouteCalculation(): void {
  if (routeDebounceTimer !== null) {
    window.clearTimeout(routeDebounceTimer);
    routeDebounceTimer = null;
  }
  if (routeAbortController) {
    routeAbortController.abort();
    routeAbortController = null;
  }
}

function cancelAllReverseGeocodes(): void {
  for (const controller of reverseGeocodeControllers.values()) {
    controller.abort();
  }
  reverseGeocodeControllers.clear();
}

async function resolveWaypointLabel(
  waypointId: string,
  lngLat: LngLat,
): Promise<void> {
  reverseGeocodeControllers.get(waypointId)?.abort();
  const controller = new AbortController();
  reverseGeocodeControllers.set(waypointId, controller);

  try {
    const resolved = await reverseGeocode(lngLat.lng, lngLat.lat, controller.signal);
    if (controller.signal.aborted) return;

    const target = state.waypoints.find((w) => w.id === waypointId);
    if (!target) return;
    if (target.lng !== lngLat.lng || target.lat !== lngLat.lat) return;

    target.label = resolved;
    waypointsPanel.render(state.waypoints);
    mapController.setWaypoints(state.waypoints);
  } catch {
    // Ignore aborted requests
  } finally {
    if (reverseGeocodeControllers.get(waypointId) === controller) {
      reverseGeocodeControllers.delete(waypointId);
    }
  }
}

function renderShell(): void {
  const app = document.getElementById('app');
  if (!app) return;

  app.innerHTML = `
    <div id="sr-announcer" class="visually-hidden" role="status" aria-live="polite" aria-atomic="true"></div>
    <div class="app-shell">
      <aside class="sidebar" id="sidebar" aria-label="Route planning panel">
        <button
          type="button"
          class="sheet-handle-btn"
          id="sheet-toggle"
          aria-expanded="true"
          aria-label="Toggle route planner drawer"
        >
          <span class="sheet-handle-pill"></span>
        </button>

        <header class="sidebar-header" id="sidebar-header">
          <div class="brand-group">
            <img class="brand-logo" src="./icon.svg" alt="" width="34" height="34" />
            <div>
              <h1 class="brand-title">FahrrAdam</h1>
              <p class="brand-subtitle">Smooth bike routing · Hamburg &amp; beyond</p>
            </div>
          </div>
          <div class="header-actions">
            <button
              type="button"
              class="btn btn--icon btn--sm"
              id="btn-help"
              aria-label="About FahrrAdam and keyboard shortcuts"
              title="Help & keyboard shortcuts (?)"
            >
              ?
            </button>
            <button
              type="button"
              class="btn btn--sm"
              id="btn-clear"
              title="Clear current route"
            >
              Clear
            </button>
          </div>
        </header>

        <button
          type="button"
          class="sheet-summary-strip"
          id="sheet-summary-strip"
          aria-label="Expand route details"
          hidden
        ></button>

        <div class="sidebar-scroll">
          <!-- Waypoints & Demos -->
          <section class="panel-card" aria-label="Route waypoints">
            <div class="section-heading">
              <h2 class="section-title">Route</h2>
              <div class="waypoint-actions">
                <button type="button" class="btn btn--sm" id="btn-gps-start" title="Use my current GPS location as start">
                  My GPS
                </button>
                <button type="button" class="btn btn--sm" id="btn-swap" title="Swap start and destination (S)">
                  ⇅ Swap
                </button>
              </div>
            </div>

            <div class="waypoint-list" id="waypoint-list"></div>

            <div class="demo-chips" aria-label="Quick Hamburg demo routes">
              ${HAMBURG_DEMO_ROUTES.map(
                (demo) => `
                  <button
                    type="button"
                    class="demo-chip"
                    data-demo-id="${escapeHtml(demo.id)}"
                    title="${escapeHtml(demo.subtitle)}"
                  >
                    ${escapeHtml(demo.name)}
                  </button>
                `,
              ).join('')}
            </div>

            <details class="saved-details" id="saved-routes-details">
              <summary class="saved-summary" id="saved-routes-summary">Saved &amp; Recent Routes</summary>
              <div class="saved-routes-body" id="saved-routes-body"></div>
            </details>
          </section>

          <!-- Smoothness & Flow Controls -->
          <section class="panel-card" aria-label="Smooth ride preferences">
            <div class="section-heading">
              <h2 class="section-title">Ride Preferences</h2>
              <button type="button" class="btn btn--sm" id="btn-reset-prefs">Reset</button>
            </div>

            <div class="preset-chips" role="group" aria-label="Rider profile quick presets">
              ${RIDER_PRESETS.map(
                (preset) => `
                  <button
                    type="button"
                    class="preset-chip"
                    data-preset-id="${escapeHtml(preset.id)}"
                    aria-pressed="false"
                    title="${escapeHtml(preset.description)}"
                  >
                    ${escapeHtml(preset.name)}
                  </button>
                `,
              ).join('')}
            </div>

            <div class="control-field">
              <div class="control-header">
                <label class="control-label" for="slider-cobble">Avoid cobblestones &amp; rough roads</label>
                <span class="control-value" id="val-cobble">85%</span>
              </div>
              <input
                type="range"
                id="slider-cobble"
                class="smooth-slider"
                min="0"
                max="100"
                step="5"
                value="${state.prefs.cobblestoneAversion}"
                aria-valuetext="85 percent cobblestone avoidance"
              />
              <p class="control-hint">Penalizes Kopfsteinpflaster (sett), cobblestones, bad smoothness &amp; unpaved tracks while keeping smooth bike lanes.</p>
            </div>

            <div class="control-field">
              <div class="control-header">
                <label class="control-label" for="slider-lights">Avoid traffic lights</label>
                <span class="control-value" id="val-lights">70% (~330 m/light)</span>
              </div>
              <input
                type="range"
                id="slider-lights"
                class="smooth-slider"
                min="0"
                max="100"
                step="5"
                value="${state.prefs.trafficLightAversion}"
                aria-valuetext="70 percent traffic light avoidance"
              />
              <p class="control-hint">Willingness to detour around signalized crossings for a flowing ride.</p>
            </div>

            <label class="switch-row" for="toggle-pavers">
              <span class="switch-text">
                <span class="control-label">Also avoid concrete pavers</span>
                <span class="control-hint">Penalizes paving_stones / Gehwegplatten bike paths</span>
              </span>
              <input
                type="checkbox"
                id="toggle-pavers"
                switch
                ${state.prefs.avoidPavingStones ? 'checked' : ''}
              />
            </label>

            <label class="switch-row" for="toggle-quiet">
              <span class="switch-text">
                <span class="control-label">Prefer quieter streets</span>
                <span class="control-hint">Steers away from high-traffic arterials</span>
              </span>
              <input
                type="checkbox"
                id="toggle-quiet"
                switch
                ${state.prefs.preferQuietStreets ? 'checked' : ''}
              />
            </label>

            <label class="switch-row" for="toggle-steps">
              <span class="switch-text">
                <span class="control-label">Allow stairs &amp; steps</span>
                <span class="control-hint">Permit carry-up pedestrian stairs &amp; bridges</span>
              </span>
              <input
                type="checkbox"
                id="toggle-steps"
                switch
                ${state.prefs.allowSteps ? 'checked' : ''}
              />
            </label>
          </section>

          <!-- Results & Comparison (live announcements handled exclusively via #sr-announcer) -->
          <section class="panel-card" id="results-panel" aria-label="Route analysis and comparison"></section>

          <p class="attribution-note">
            Powered by <a href="https://www.openstreetmap.org/" target="_blank" rel="noreferrer">OpenStreetMap</a>,
            <a href="https://brouter.de/" target="_blank" rel="noreferrer">BRouter</a> &amp;
            <a href="https://photon.komoot.io/" target="_blank" rel="noreferrer">Photon</a>.
          </p>
        </div>
      </aside>

      <main class="map-stage" aria-label="Interactive bicycle map">
        <div id="map"></div>

        <div class="map-floating-top" id="map-floating-top">
          <button
            type="button"
            class="map-pill"
            id="btn-basemap"
            aria-pressed="false"
            title="Switch between clean map and CyclOSM bike map (B)"
          >
            🗺️ CyclOSM Bike Layer
          </button>
          <button
            type="button"
            class="map-pill"
            id="btn-signals"
            aria-pressed="true"
            title="Toggle traffic light markers along route"
          >
            🚦 Traffic Lights
          </button>
          <button
            type="button"
            class="map-pill"
            id="btn-fit-route"
            disabled
            title="Fit route to map view (F)"
          >
            ⤢ Fit Route
          </button>
          <button
            type="button"
            class="map-pill btn--nav"
            id="btn-navigate"
            disabled
            title="Start live turn-by-turn navigation or ride preview (N)"
          >
            🧭 Navigate
          </button>
          <button
            type="button"
            class="map-pill"
            id="btn-follow-gps"
            aria-pressed="false"
            title="Track live GPS location on the map"
          >
            📍 Live GPS
          </button>
        </div>

        <div class="map-hint-toast" id="map-toast">
          Tap or right-click map to set Start &amp; Destination · Tap any route segment to inspect OSM tags
        </div>
      </main>
    </div>
  `;
}

function updatePreferenceControls(): void {
  const weights = computeProfileWeights(state.prefs);

  const cobbleSlider = document.getElementById('slider-cobble') as HTMLInputElement | null;
  const lightsSlider = document.getElementById('slider-lights') as HTMLInputElement | null;
  const cobbleVal = document.getElementById('val-cobble');
  const lightsVal = document.getElementById('val-lights');

  if (cobbleSlider) {
    cobbleSlider.value = String(state.prefs.cobblestoneAversion);
    cobbleSlider.setAttribute(
      'aria-valuetext',
      `${state.prefs.cobblestoneAversion} percent cobblestone avoidance`,
    );
    syncSliderVars(cobbleSlider);
  }
  if (lightsSlider) {
    lightsSlider.value = String(state.prefs.trafficLightAversion);
    lightsSlider.setAttribute(
      'aria-valuetext',
      `${state.prefs.trafficLightAversion} percent traffic light avoidance, roughly ${weights.trafficSignalCost} meters per light`,
    );
    syncSliderVars(lightsSlider);
  }
  if (cobbleVal) {
    cobbleVal.textContent = `${state.prefs.cobblestoneAversion}%`;
  }
  if (lightsVal) {
    lightsVal.textContent = `${state.prefs.trafficLightAversion}% (~${weights.trafficSignalCost} m/light)`;
  }

  const paversToggle = document.getElementById('toggle-pavers') as HTMLInputElement | null;
  const quietToggle = document.getElementById('toggle-quiet') as HTMLInputElement | null;
  const stepsToggle = document.getElementById('toggle-steps') as HTMLInputElement | null;
  if (paversToggle) paversToggle.checked = state.prefs.avoidPavingStones;
  if (quietToggle) quietToggle.checked = state.prefs.preferQuietStreets;
  if (stepsToggle) stepsToggle.checked = state.prefs.allowSteps;

  document.querySelectorAll<HTMLButtonElement>('[data-preset-id]').forEach((btn) => {
    const preset = RIDER_PRESETS.find((p) => p.id === btn.dataset['presetId']);
    const isMatch = preset ? prefsEqual(state.prefs, preset.prefs) : false;
    btn.setAttribute('aria-pressed', String(isMatch));
  });
}

function renderSavedRoutesList(): void {
  const body = document.getElementById('saved-routes-body');
  const summary = document.getElementById('saved-routes-summary');
  if (!body || !summary) return;

  const favorites = loadFavoriteRoutes();
  const recent = loadRecentRoutes();
  const totalCount = favorites.length + recent.length;

  summary.textContent =
    totalCount > 0
      ? `Saved (${favorites.length}) & Recent (${recent.length})`
      : 'Saved & Recent Routes';

  body.innerHTML = '';

  if (totalCount === 0) {
    const empty = document.createElement('p');
    empty.className = 'saved-empty';
    empty.textContent =
      'Calculated routes appear here automatically. Click Save on any route to star it.';
    body.append(empty);
    return;
  }

  const renderGroup = (
    title: string,
    items: SavedRoute[],
    removable: boolean,
  ): void => {
    if (items.length === 0) return;

    const heading = document.createElement('div');
    heading.className = 'saved-group-label';
    heading.textContent = title;
    body.append(heading);

    const list = document.createElement('div');
    list.className = 'saved-route-list';

    for (const item of items) {
      const row = document.createElement('div');
      row.className = 'saved-route-item';

      const loadBtn = document.createElement('button');
      loadBtn.type = 'button';
      loadBtn.className = 'saved-route-load';
      const metaParts: string[] = [];
      if (item.distanceMeters !== undefined) {
        metaParts.push(formatDistance(item.distanceMeters));
      }
      if (item.smoothnessScore !== undefined) {
        metaParts.push(`Score ${item.smoothnessScore}/100`);
      }
      loadBtn.innerHTML = `
        <span class="saved-route-name">${escapeHtml(item.name)}</span>
        ${metaParts.length > 0 ? `<span class="saved-route-meta">${escapeHtml(metaParts.join(' · '))}</span>` : ''}
      `;
      loadBtn.addEventListener('click', () => loadSavedRoute(item));
      row.append(loadBtn);

      if (removable) {
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'saved-route-del';
        delBtn.textContent = '✕';
        delBtn.title = 'Delete saved route';
        delBtn.setAttribute('aria-label', `Delete saved route ${item.name}`);
        delBtn.addEventListener('click', () => {
          deleteFavoriteRoute(item.id);
          renderSavedRoutesList();
          syncResultsPanel();
        });
        row.append(delBtn);
      }

      list.append(row);
    }

    body.append(list);
  };

  renderGroup('★ Favorites', favorites, true);
  renderGroup('Recent', recent, false);
}

function syncCollapsedSheetSummary(): void {
  const sidebar = document.getElementById('sidebar');
  const strip = document.getElementById('sheet-summary-strip');
  if (!strip) return;

  if (!state.comparison) {
    strip.hidden = true;
    strip.innerHTML = '';
    sidebar?.classList.remove('has-summary');
    return;
  }

  const active =
    state.activeRouteId === 'smooth' ? state.comparison.smooth : state.comparison.standard;
  const routeLabel = state.activeRouteId === 'smooth' ? 'Smooth' : 'Standard';
  const cobbleMeters = Math.round(active.surfaceStats.cobblestone);
  const scoreClass =
    active.smoothnessScore >= 75
      ? 'stat-value--good'
      : active.smoothnessScore >= 55
        ? 'stat-value--warn'
        : 'stat-value--bad';

  strip.hidden = false;
  sidebar?.classList.add('has-summary');
  strip.innerHTML = `
    <span class="sheet-summary-main">
      <strong>${escapeHtml(routeLabel)}</strong> · ${escapeHtml(formatDistance(active.distanceMeters))} · ${escapeHtml(formatDuration(active.durationSeconds))}
    </span>
    <span class="sheet-summary-sub">
      ${cobbleMeters} m cobble · <strong class="${scoreClass}">${active.smoothnessScore}/100</strong>
    </span>
  `;
}

function syncResultsPanel(): void {
  const btnFit = document.getElementById('btn-fit-route') as HTMLButtonElement | null;
  if (btnFit) {
    btnFit.disabled = state.comparison === null;
  }
  const btnNav = document.getElementById('btn-navigate') as HTMLButtonElement | null;
  if (btnNav) {
    btnNav.disabled = state.comparison === null;
  }

  resultsPanel.render({
    loading: state.loading,
    error: state.error,
    comparison: state.comparison,
    activeRouteId: state.activeRouteId,
    prefs: state.prefs,
    isFavorited: isRouteFavorited(state.waypoints),
  });

  syncCollapsedSheetSummary();
  syncMapInsets();
}

function setActiveRoute(routeId: RouteId): void {
  if (state.activeRouteId === routeId) return;
  state.activeRouteId = routeId;
  if (state.comparison) {
    mapController.renderComparison(state.comparison, routeId, false);
  }
  syncResultsPanel();
  announce(
    routeId === 'smooth'
      ? 'Showing FahrrAdam Smooth route'
      : 'Showing Standard Bike route',
  );
}

function setSheetCollapsed(collapsed: boolean): void {
  const sidebar = document.getElementById('sidebar');
  const sheetToggle = document.getElementById('sheet-toggle');
  if (state.sheetCollapsed === collapsed) return;
  state.sheetCollapsed = collapsed;
  sidebar?.classList.toggle('is-collapsed', collapsed);
  sheetToggle?.setAttribute('aria-expanded', String(!collapsed));
  syncMapInsets();
}

function syncMapInsets(): void {
  const floatingTop = document.getElementById('map-floating-top');
  const mapStage = document.querySelector<HTMLElement>('.map-stage');
  if (floatingTop && mapStage) {
    const stageRect = mapStage.getBoundingClientRect();
    const topRect = floatingTop.getBoundingClientRect();
    const topInset = Math.max(56, Math.round(topRect.bottom - stageRect.top + 14));
    mapController.setTopInset(topInset);
  }

  const sidebar = document.getElementById('sidebar');
  if (!sidebar) return;
  if (window.innerWidth >= 860) {
    mapController.setBottomInset(0);
    return;
  }

  const sidebarRect = sidebar.getBoundingClientRect();
  const visibleHeight = Math.max(0, Math.round(window.innerHeight - sidebarRect.top));
  const inset = state.sheetCollapsed
    ? Math.max(88, visibleHeight + 16)
    : Math.min(Math.round(window.innerHeight * 0.55), Math.round(sidebarRect.height * 0.52));
  mapController.setBottomInset(inset);
}

function scheduleRouteCalculation(debounced = true): void {
  const valid = getValidWaypoints();
  if (valid.length < 2) {
    cancelPendingRouteCalculation();
    state.loading = false;
    state.comparison = null;
    state.error = null;
    mapController.clearRoutes();
    syncResultsPanel();
    return;
  }

  if (routeDebounceTimer !== null) {
    window.clearTimeout(routeDebounceTimer);
    routeDebounceTimer = null;
  }

  routeDebounceTimer = window.setTimeout(
    () => {
      routeDebounceTimer = null;
      void runRouteCalculation(getValidWaypoints());
    },
    debounced ? 320 : 20,
  );
}

async function runRouteCalculation(waypoints: Waypoint[]): Promise<void> {
  if (waypoints.length < 2) return;

  routeAbortController?.abort();
  const controller = new AbortController();
  routeAbortController = controller;
  const { signal } = controller;

  state.loading = true;
  state.error = null;
  syncResultsPanel();
  announce('Calculating smooth bike route');

  try {
    const comparison = await calculateRouteComparison(waypoints, state.prefs, signal);
    if (signal.aborted) return;

    state.comparison = comparison;
    state.loading = false;
    syncMapInsets();
    mapController.renderComparison(comparison, state.activeRouteId, true);

    recordRecentRoute(waypoints, state.prefs, {
      distanceMeters: comparison.smooth.distanceMeters,
      smoothnessScore: comparison.smooth.smoothnessScore,
    });
    renderSavedRoutesList();
    syncResultsPanel();

    const shareUrl = encodeStateToUrl(waypoints, state.prefs);
    window.history.replaceState({}, '', shareUrl);
    showToast('Tap any colored route segment to inspect OSM tags · Drag A/B pins to adjust');
    announce(
      `Route ready. FahrrAdam Smooth is ${formatDistance(comparison.smooth.distanceMeters)}, smoothness score ${comparison.smooth.smoothnessScore} of 100.`,
    );
  } catch (err) {
    if (signal.aborted || (err instanceof Error && err.name === 'AbortError')) return;
    state.loading = false;
    state.comparison = null;
    state.error =
      err instanceof Error ? err.message : 'Could not calculate route from BRouter.';
    mapController.clearRoutes();
    syncResultsPanel();
    announce(`Routing error: ${state.error}`);
  } finally {
    if (routeAbortController === controller) {
      routeAbortController = null;
    }
  }
}

function handleMapClick(lngLat: LngLat): void {
  const emptyIdx = state.waypoints.findIndex(
    (w) => !Number.isFinite(w.lng) || !Number.isFinite(w.lat),
  );
  const targetIdx = emptyIdx !== -1 ? emptyIdx : state.waypoints.length - 1;
  const targetId = state.waypoints[targetIdx].id;

  state.waypoints[targetIdx] = {
    id: targetId,
    lng: lngLat.lng,
    lat: lngLat.lat,
    label: `${lngLat.lat.toFixed(4)}, ${lngLat.lng.toFixed(4)}`,
  };

  waypointsPanel.render(state.waypoints);
  mapController.setWaypoints(state.waypoints);
  scheduleRouteCalculation(false);
  void resolveWaypointLabel(targetId, lngLat);
}

function handleWaypointDrag(waypointId: string, lngLat: LngLat): void {
  const target = state.waypoints.find((w) => w.id === waypointId);
  if (!target) return;

  target.lng = lngLat.lng;
  target.lat = lngLat.lat;
  target.label = `${lngLat.lat.toFixed(4)}, ${lngLat.lng.toFixed(4)}`;

  waypointsPanel.render(state.waypoints);
  mapController.setWaypoints(state.waypoints);
  scheduleRouteCalculation(false);
  void resolveWaypointLabel(target.id, lngLat);
}

function handleContextAction(action: MapContextAction, lngLat: LngLat): void {
  const placeholder = `${lngLat.lat.toFixed(4)}, ${lngLat.lng.toFixed(4)}`;
  let targetId: string;

  if (action === 'set-start') {
    targetId = state.waypoints[0].id;
    state.waypoints[0] = { id: targetId, lng: lngLat.lng, lat: lngLat.lat, label: placeholder };
  } else if (action === 'set-end') {
    const endIdx = state.waypoints.length - 1;
    targetId = state.waypoints[endIdx].id;
    state.waypoints[endIdx] = { id: targetId, lng: lngLat.lng, lat: lngLat.lat, label: placeholder };
  } else {
    if (state.waypoints.length >= 6) {
      showToast('Maximum 6 waypoints reached — remove a via point first.');
      return;
    }
    targetId = `wp-via-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
    state.waypoints.splice(state.waypoints.length - 1, 0, {
      id: targetId,
      lng: lngLat.lng,
      lat: lngLat.lat,
      label: placeholder,
    });
  }

  waypointsPanel.render(state.waypoints);
  mapController.setWaypoints(state.waypoints);
  scheduleRouteCalculation(false);
  void resolveWaypointLabel(targetId, lngLat);
}

function handleRouteHover(info: RouteHoverInfo | null): void {
  resultsPanel.setExternalHoverDistance(info ? info.distanceMeters : null);
}

function loadDemoRoute(demoId: string): void {
  const demo = HAMBURG_DEMO_ROUTES.find((d) => d.id === demoId);
  if (!demo) return;

  cancelAllReverseGeocodes();
  gpsStartToken++;
  state.waypoints = [
    { id: 'wp-start', ...demo.from },
    { id: 'wp-end', ...demo.to },
  ];
  state.activeRouteId = 'smooth';
  waypointsPanel.render(state.waypoints, true);
  mapController.setWaypoints(state.waypoints);
  scheduleRouteCalculation(false);
}

function loadSavedRoute(saved: SavedRoute): void {
  cancelAllReverseGeocodes();
  gpsStartToken++;
  state.waypoints = saved.waypoints.map((w, idx, arr) => ({
    id:
      idx === 0
        ? 'wp-start'
        : idx === arr.length - 1
          ? 'wp-end'
          : `wp-via-${idx}`,
    lng: w.lng,
    lat: w.lat,
    label: w.label,
  }));
  state.prefs = { ...saved.prefs };
  state.activeRouteId = 'smooth';

  updatePreferenceControls();
  savePrefs(state.prefs);
  waypointsPanel.render(state.waypoints, true);
  mapController.setWaypoints(state.waypoints);
  scheduleRouteCalculation(false);
  showToast(`Loaded route: ${saved.name}`);
}

function swapWaypoints(): void {
  cancelAllReverseGeocodes();
  state.waypoints.reverse();
  waypointsPanel.render(state.waypoints, true);
  mapController.setWaypoints(state.waypoints);
  scheduleRouteCalculation(false);
  announce('Swapped start and destination');
}

function clearRoute(): void {
  if (navState.active) {
    stopNavigation(false);
  }
  cancelPendingRouteCalculation();
  cancelAllReverseGeocodes();
  gpsStartToken++;

  state.waypoints = [
    { id: 'wp-start', lng: Number.NaN, lat: Number.NaN, label: '' },
    { id: 'wp-end', lng: Number.NaN, lat: Number.NaN, label: '' },
  ];
  state.comparison = null;
  state.error = null;
  state.loading = false;

  waypointsPanel.render(state.waypoints, true);
  mapController.setWaypoints(state.waypoints);
  mapController.clearRoutes();
  syncResultsPanel();
  window.history.replaceState({}, '', window.location.pathname);
  showToast('Route cleared — tap map to set new Start & Destination');
  announce('Route cleared');
}

function toggleBasemap(): void {
  const btnBasemap = document.getElementById('btn-basemap');
  state.basemap = state.basemap === 'clean' ? 'cyclosm' : 'clean';
  mapController.setBasemapMode(state.basemap);
  btnBasemap?.setAttribute('aria-pressed', String(state.basemap === 'cyclosm'));
  announce(
    state.basemap === 'cyclosm' ? 'Switched to CyclOSM bike map' : 'Switched to clean vector map',
  );
}

function stopGpsWatch(): void {
  if (state.gpsWatchId !== null) {
    navigator.geolocation.clearWatch(state.gpsWatchId);
    state.gpsWatchId = null;
  }
}

function getActiveAnalyzedRoute(): AnalyzedRoute | null {
  if (!state.comparison) return null;
  return state.activeRouteId === 'smooth'
    ? state.comparison.smooth
    : state.comparison.standard;
}

function buildNavHudState(): NavigationHudState {
  return {
    active: navState.active,
    snapshot: navState.snapshot,
    sourceMode: navState.sourceMode,
    cameraMode: navState.cameraMode,
    followCamera: navState.followCamera,
    voiceEnabled: navState.voiceEnabled,
    voiceSupported: voiceGuide.isSupported(),
    wakeLockActive: navState.wakeLockActive,
    simPlaying: navSimulator?.isPlaying() ?? false,
    simSpeed: navState.simSpeed,
    gpsStatus: navState.gpsStatus,
    gpsError: navState.gpsError,
    recalculating: navState.recalculating,
  };
}

function syncNavigationHud(): void {
  navigationHud.render(buildNavHudState());
}

function buildMapPoseFromSnapshot(snapshot: NavigationSnapshot): NavigationMapPose {
  return {
    position: snapshot.offRoute ? snapshot.rawPosition : snapshot.snappedPosition,
    rawPosition: snapshot.rawPosition,
    bearingDeg: snapshot.headingDeg,
    accuracyMeters: snapshot.accuracyMeters,
    distanceAlongRouteMeters: snapshot.distanceAlongRouteMeters,
    nextCue: snapshot.arrived ? null : snapshot.currentCue,
    offRoute: snapshot.offRoute,
    cameraMode: navState.cameraMode,
    followCamera: navState.followCamera,
  };
}

function applyNavigationSnapshot(snapshot: NavigationSnapshot, speak = true): void {
  const prevCueIndex = navState.snapshot?.currentCueIndex ?? -1;
  const prevArrived = navState.snapshot?.arrived ?? false;

  navState.snapshot = snapshot;
  mapController.updateNavigationPose(buildMapPoseFromSnapshot(snapshot));
  syncNavigationHud();

  if (speak) {
    voiceGuide.processSnapshot(snapshot);
  }

  if (snapshot.arrived && !prevArrived) {
    announce('You have arrived at your destination');
  } else if (snapshot.currentCueIndex !== prevCueIndex) {
    announce(
      `Next: ${snapshot.currentCue.text} in ${formatDistance(snapshot.distanceToNextTurnMeters)}`,
    );
  }
}

function stopNavGpsWatch(): void {
  if (navGpsWatchId !== null) {
    navigator.geolocation.clearWatch(navGpsWatchId);
    navGpsWatchId = null;
  }
}

function startNavGpsWatch(): void {
  stopNavGpsWatch();
  if (!('geolocation' in navigator)) {
    navState.gpsStatus = 'error';
    navState.gpsError = 'Geolocation is not supported in this browser.';
    syncNavigationHud();
    return;
  }

  navState.gpsStatus = 'locating';
  navState.gpsError = null;
  syncNavigationHud();

  navGpsWatchId = navigator.geolocation.watchPosition(
    (pos) => {
      if (!navState.active || navState.sourceMode !== 'gps' || !navEngine) return;
      navState.gpsStatus = 'tracking';
      navState.gpsError = null;
      const input: NavigationPositionInput = {
        lng: pos.coords.longitude,
        lat: pos.coords.latitude,
        headingDeg: pos.coords.heading,
        speedMps: pos.coords.speed,
        accuracyMeters: pos.coords.accuracy,
        timestampMs: pos.timestamp || Date.now(),
      };
      const snap = navEngine.updatePosition(input);
      applyNavigationSnapshot(snap, true);
    },
    (err) => {
      if (!navState.active || navState.sourceMode !== 'gps') return;
      stopNavGpsWatch();
      navState.gpsStatus = 'error';
      navState.gpsError = err.message || 'Could not determine GPS location.';
      syncNavigationHud();
    },
    { enableHighAccuracy: true, maximumAge: 1500, timeout: 12000 },
  );
}

function attachRouteToNavigation(route: AnalyzedRoute): void {
  navSimulator?.destroy();
  navEngine = new NavigationEngine(route);
  voiceGuide.reset();

  navSimulator = new RouteSimulator({
    route,
    speed: navState.simSpeed,
    onTick: (input) => {
      if (!navState.active || navState.sourceMode !== 'simulate' || !navEngine) return;
      const snap = navEngine.updatePosition(input);
      applyNavigationSnapshot(snap, true);
    },
    onFinish: () => {
      syncNavigationHud();
    },
  });
}

function setNavigationSourceMode(mode: NavigationSourceMode, autoPlaySim = true): void {
  if (!navState.active || !navEngine) return;
  if (navState.sourceMode === mode) {
    if (mode === 'simulate' && autoPlaySim && navSimulator && !navSimulator.isPlaying()) {
      navSimulator.start();
      syncNavigationHud();
    }
    return;
  }

  navState.sourceMode = mode;
  navState.followCamera = true;
  navState.gpsError = null;

  if (mode === 'simulate') {
    stopNavGpsWatch();
    navState.gpsStatus = 'idle';
    const currentDist = navState.snapshot?.distanceAlongRouteMeters ?? 0;
    navSimulator?.setDistance(currentDist);
    if (autoPlaySim) {
      navSimulator?.start();
    }
    const snap = navEngine.getSnapshotAtDistance(currentDist, 5.0);
    applyNavigationSnapshot(snap, false);
    announce('Switched to interactive ride preview');
  } else {
    navSimulator?.pause();
    startNavGpsWatch();
    announce('Switched to live GPS navigation');
  }
}

function jumpNavigationToCue(cueIndex: number): void {
  if (!navState.active || !navEngine) return;
  const cues = navEngine.getCues();
  if (cues.length === 0) return;

  const clamped = Math.max(0, Math.min(cues.length - 1, cueIndex));
  if (navState.sourceMode === 'gps') {
    stopNavGpsWatch();
    navState.sourceMode = 'simulate';
    navState.gpsStatus = 'idle';
    navState.gpsError = null;
  }
  navSimulator?.pause();
  navState.followCamera = true;
  voiceGuide.reset();

  const snap = navEngine.getSnapshotAtCueIndex(clamped);
  navSimulator?.setDistance(snap.distanceAlongRouteMeters);
  applyNavigationSnapshot(snap, false);
}

function handleRecalculateFromGps(): void {
  if (!navState.active || navState.recalculating || !navState.snapshot) return;
  const currentPos = navState.snapshot.rawPosition;
  const dest = state.waypoints[state.waypoints.length - 1];
  if (!dest || !Number.isFinite(dest.lng) || !Number.isFinite(dest.lat)) return;

  navRecalcAbortController?.abort();
  const controller = new AbortController();
  navRecalcAbortController = controller;

  navState.recalculating = true;
  syncNavigationHud();
  announce('Recalculating smooth bike route from your current position');

  const startId = state.waypoints[0]?.id ?? 'wp-start';
  const recalcWaypoints: Waypoint[] = [
    {
      id: startId,
      lng: currentPos.lng,
      lat: currentPos.lat,
      label: `${currentPos.lat.toFixed(4)}, ${currentPos.lng.toFixed(4)}`,
    },
    dest,
  ];

  void (async () => {
    try {
      const comparison = await calculateRouteComparison(
        recalcWaypoints,
        state.prefs,
        controller.signal,
      );
      if (controller.signal.aborted || !navState.active) return;

      state.waypoints = recalcWaypoints;
      state.comparison = comparison;
      waypointsPanel.render(state.waypoints, true);
      mapController.setWaypoints(state.waypoints);
      mapController.renderComparison(comparison, state.activeRouteId, false);
      syncResultsPanel();

      const updatedRoute =
        state.activeRouteId === 'smooth' ? comparison.smooth : comparison.standard;
      attachRouteToNavigation(updatedRoute);
      navState.recalculating = false;
      navState.followCamera = true;

      const snap = navEngine!.updatePosition({
        lng: currentPos.lng,
        lat: currentPos.lat,
        timestampMs: Date.now(),
      });
      applyNavigationSnapshot(snap, false);
      if (navState.voiceEnabled) {
        voiceGuide.speakNow('Route recalculated.');
      }
      announce('Route recalculated from your current location');
      void resolveWaypointLabel(startId, currentPos);
    } catch (err) {
      if (controller.signal.aborted) return;
      navState.recalculating = false;
      navState.gpsError =
        err instanceof Error ? err.message : 'Could not recalculate route.';
      syncNavigationHud();
      announce('Could not recalculate route');
    } finally {
      if (navRecalcAbortController === controller) {
        navRecalcAbortController = null;
      }
    }
  })();
}

function startNavigation(routeOverride?: AnalyzedRoute): void {
  const route = routeOverride ?? getActiveAnalyzedRoute();
  if (!route) {
    showToast('Calculate a route first to start turn-by-turn navigation.');
    return;
  }

  navReturnFocusEl =
    document.activeElement instanceof HTMLElement ? document.activeElement : null;

  // Pause planning-mode GPS dot so navigation puck is the single rider indicator
  if (state.gpsWatchId !== null) {
    stopGpsWatch();
    mapController.clearGpsLocation();
    document.getElementById('btn-follow-gps')?.setAttribute('aria-pressed', 'false');
  }

  navState.active = true;
  navState.cameraMode = 'heading-up';
  navState.followCamera = true;
  navState.recalculating = false;
  navState.gpsError = null;
  navState.sourceMode = 'geolocation' in navigator ? 'gps' : 'simulate';

  attachRouteToNavigation(route);

  const shell = document.querySelector('.app-shell');
  shell?.classList.add('is-navigating');
  mapController.setNavigationMode(true);

  const initialSnap = navEngine!.getInitialSnapshot();
  applyNavigationSnapshot(initialSnap, false);
  // Re-sync camera after fullscreen layout reflow so MapLibre centers on full viewport
  window.requestAnimationFrame(() => {
    if (navState.active && navState.snapshot) {
      mapController.updateNavigationPose(buildMapPoseFromSnapshot(navState.snapshot));
    }
  });

  if (navState.sourceMode === 'gps') {
    startNavGpsWatch();
  } else {
    navSimulator?.start();
    syncNavigationHud();
  }

  void wakeLockManager.acquire().then((acquired) => {
    if (!navState.active) return;
    navState.wakeLockActive = acquired;
    syncNavigationHud();
  });

  navigationHud.focusPrimaryControl();
  announce(
    `Turn-by-turn navigation started for ${route.name}. ${initialSnap.currentCue.text}.`,
  );
}

function stopNavigation(restoreFocus = true): void {
  if (!navState.active) return;

  navState.active = false;
  navState.recalculating = false;
  navState.gpsStatus = 'idle';
  navState.gpsError = null;
  navState.wakeLockActive = false;

  stopNavGpsWatch();
  navRecalcAbortController?.abort();
  navRecalcAbortController = null;

  navSimulator?.destroy();
  navSimulator = null;
  navEngine = null;
  voiceGuide.reset();
  void wakeLockManager.release();

  const shell = document.querySelector('.app-shell');
  shell?.classList.remove('is-navigating');
  mapController.setNavigationMode(false);
  mapController.clearNavigationState();

  navState.snapshot = null;
  syncNavigationHud();
  syncMapInsets();

  if (restoreFocus && navReturnFocusEl?.isConnected) {
    navReturnFocusEl.focus();
  }
  navReturnFocusEl = null;
  announce('Exited turn-by-turn navigation');
}

function toggleGpsFollow(): void {
  const btn = document.getElementById('btn-follow-gps');
  if (state.gpsWatchId !== null) {
    stopGpsWatch();
    mapController.clearGpsLocation();
    btn?.setAttribute('aria-pressed', 'false');
    showToast('Live GPS tracking stopped');
    return;
  }

  if (!('geolocation' in navigator)) {
    showToast('Geolocation is not supported in this browser.');
    return;
  }

  btn?.setAttribute('aria-pressed', 'true');
  let firstFix = true;
  state.gpsWatchId = navigator.geolocation.watchPosition(
    (pos) => {
      mapController.setGpsLocation(
        { lng: pos.coords.longitude, lat: pos.coords.latitude },
        firstFix,
      );
      firstFix = false;
    },
    (err) => {
      stopGpsWatch();
      mapController.clearGpsLocation();
      showToast(`GPS unavailable: ${err.message}`);
      btn?.setAttribute('aria-pressed', 'false');
    },
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 },
  );
}

function handleGpsStart(): void {
  if (!('geolocation' in navigator)) {
    showToast('Geolocation not available in this browser.');
    return;
  }
  const token = ++gpsStartToken;
  showToast('Locating your GPS position…');
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      if (token !== gpsStartToken) return;
      const lngLat = { lng: pos.coords.longitude, lat: pos.coords.latitude };
      const startId = state.waypoints[0].id;
      state.waypoints[0] = {
        id: startId,
        ...lngLat,
        label: `${lngLat.lat.toFixed(4)}, ${lngLat.lng.toFixed(4)}`,
      };
      waypointsPanel.render(state.waypoints, true);
      mapController.setWaypoints(state.waypoints);
      mapController.setGpsLocation(lngLat, true);
      scheduleRouteCalculation(false);
      void resolveWaypointLabel(startId, lngLat);
    },
    (err) => {
      if (token !== gpsStartToken) return;
      showToast(`Could not get GPS: ${err.message}`);
    },
    { enableHighAccuracy: true, timeout: 10000 },
  );
}

function handleShare(): void {
  const shareUrl = encodeStateToUrl(getValidWaypoints(), state.prefs);
  void (async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      showToast('Shareable route link copied to clipboard!');
      announce('Shareable route link copied to clipboard');
    } catch {
      window.history.replaceState({}, '', shareUrl);
      showToast('URL updated — copy from your address bar!');
    }
  })();
}

function handleToggleFavorite(active: AnalyzedRoute): void {
  const { favorited } = toggleFavoriteRoute(getValidWaypoints(), state.prefs, {
    distanceMeters: active.distanceMeters,
    smoothnessScore: active.smoothnessScore,
  });
  renderSavedRoutesList();
  syncResultsPanel();
  showToast(favorited ? 'Route saved to favorites ★' : 'Removed from saved favorites');
  announce(favorited ? 'Route saved to favorites' : 'Route removed from favorites');
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(
    target.closest(
      'input, textarea, select, [contenteditable="true"], [role="combobox"], [role="slider"], [role="menu"], [role="menuitem"]',
    ),
  );
}

function bindSheetSwipeGesture(): void {
  const handle = document.getElementById('sheet-toggle');
  const header = document.getElementById('sidebar-header');
  const targets = [handle, header].filter((el): el is HTMLElement => el !== null);

  for (const el of targets) {
    let startY: number | null = null;
    let swiped = false;

    el.addEventListener('pointerdown', (e) => {
      if (window.innerWidth >= 860) return;
      // Don't hijack taps on header action buttons (?, Clear)
      if (e.target instanceof Element && e.target.closest('.header-actions')) return;
      startY = e.clientY;
      swiped = false;
    });

    el.addEventListener('pointerup', (e) => {
      if (startY === null || window.innerWidth >= 860) return;
      const deltaY = e.clientY - startY;
      startY = null;
      if (Math.abs(deltaY) < 28) return;
      swiped = true;
      setSheetCollapsed(deltaY > 0);
    });

    el.addEventListener('pointercancel', () => {
      startY = null;
      swiped = false;
    });

    // Prevent the trailing click on the handle button from immediately undoing a swipe
    if (el === handle) {
      el.addEventListener('click', (e) => {
        if (swiped) {
          e.preventDefault();
          swiped = false;
          return;
        }
        setSheetCollapsed(!state.sheetCollapsed);
      });
    }
  }
}

function bindEvents(): void {
  const sliderCobble = document.getElementById('slider-cobble') as HTMLInputElement;
  const sliderLights = document.getElementById('slider-lights') as HTMLInputElement;
  const togglePavers = document.getElementById('toggle-pavers') as HTMLInputElement;
  const toggleQuiet = document.getElementById('toggle-quiet') as HTMLInputElement;
  const toggleSteps = document.getElementById('toggle-steps') as HTMLInputElement;

  sliderCobble.addEventListener('input', () => {
    state.prefs.cobblestoneAversion = Number(sliderCobble.value);
    updatePreferenceControls();
    savePrefs(state.prefs);
    scheduleRouteCalculation(true);
  });

  sliderLights.addEventListener('input', () => {
    state.prefs.trafficLightAversion = Number(sliderLights.value);
    updatePreferenceControls();
    savePrefs(state.prefs);
    scheduleRouteCalculation(true);
  });

  togglePavers.addEventListener('change', () => {
    state.prefs.avoidPavingStones = togglePavers.checked;
    updatePreferenceControls();
    savePrefs(state.prefs);
    scheduleRouteCalculation(false);
  });

  toggleQuiet.addEventListener('change', () => {
    state.prefs.preferQuietStreets = toggleQuiet.checked;
    updatePreferenceControls();
    savePrefs(state.prefs);
    scheduleRouteCalculation(false);
  });

  toggleSteps.addEventListener('change', () => {
    state.prefs.allowSteps = toggleSteps.checked;
    updatePreferenceControls();
    savePrefs(state.prefs);
    scheduleRouteCalculation(false);
  });

  document.querySelectorAll<HTMLButtonElement>('[data-preset-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const preset = RIDER_PRESETS.find((p) => p.id === btn.dataset['presetId']);
      if (!preset) return;
      state.prefs = { ...preset.prefs };
      updatePreferenceControls();
      savePrefs(state.prefs);
      scheduleRouteCalculation(false);
      showToast(`Applied ${preset.name} profile`);
      announce(`Applied ${preset.name} rider profile`);
    });
  });

  document.getElementById('btn-reset-prefs')?.addEventListener('click', () => {
    state.prefs = { ...DEFAULT_PREFS };
    updatePreferenceControls();
    savePrefs(state.prefs);
    scheduleRouteCalculation(false);
  });

  document.getElementById('btn-swap')?.addEventListener('click', swapWaypoints);
  document.getElementById('btn-clear')?.addEventListener('click', clearRoute);
  document.getElementById('btn-gps-start')?.addEventListener('click', handleGpsStart);
  document.getElementById('btn-help')?.addEventListener('click', () => helpDialog.open());

  document.querySelectorAll<HTMLButtonElement>('[data-demo-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset['demoId'];
      if (id) loadDemoRoute(id);
    });
  });

  document.getElementById('btn-basemap')?.addEventListener('click', toggleBasemap);

  const btnSignals = document.getElementById('btn-signals');
  btnSignals?.addEventListener('click', () => {
    state.showSignals = !state.showSignals;
    mapController.setShowSignals(state.showSignals);
    btnSignals.setAttribute('aria-pressed', String(state.showSignals));
  });

  document.getElementById('btn-fit-route')?.addEventListener('click', () => {
    if (state.comparison) {
      syncMapInsets();
      mapController.fitToCurrentRoutes();
    }
  });

  document.getElementById('btn-navigate')?.addEventListener('click', () => {
    startNavigation();
  });

  document.getElementById('btn-follow-gps')?.addEventListener('click', toggleGpsFollow);

  document.getElementById('sheet-summary-strip')?.addEventListener('click', () => {
    setSheetCollapsed(false);
  });

  bindSheetSwipeGesture();
  window.addEventListener('resize', syncMapInsets);

  // Non-conflicting global keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (helpDialog.isOpen()) return;
    if (document.querySelector('.map-context-menu:not([hidden])')) return;
    if (isEditableElement(e.target)) return;

    if (e.key === 'Escape' && navState.active) {
      e.preventDefault();
      stopNavigation();
      return;
    }

    if (e.key === '?') {
      e.preventDefault();
      helpDialog.open();
      return;
    }

    const lower = e.key.toLowerCase();
    if (lower === 'n') {
      if (navState.active) {
        e.preventDefault();
        stopNavigation();
      } else if (state.comparison) {
        e.preventDefault();
        startNavigation();
      }
      return;
    }

    if (navState.active) {
      if (e.key === 'ArrowRight' && navState.snapshot) {
        e.preventDefault();
        jumpNavigationToCue(navState.snapshot.currentCueIndex + 1);
      } else if (e.key === 'ArrowLeft' && navState.snapshot) {
        e.preventDefault();
        jumpNavigationToCue(navState.snapshot.currentCueIndex - 1);
      } else if (
        e.key === ' ' &&
        navState.sourceMode === 'simulate' &&
        !(e.target instanceof HTMLButtonElement)
      ) {
        e.preventDefault();
        navSimulator?.toggle();
        syncNavigationHud();
      }
      return;
    }

    if (lower === 's') {
      e.preventDefault();
      swapWaypoints();
    } else if (e.key === '1' && state.comparison) {
      e.preventDefault();
      setActiveRoute('smooth');
    } else if (e.key === '2' && state.comparison) {
      e.preventDefault();
      setActiveRoute('standard');
    } else if (lower === 'f' && state.comparison) {
      e.preventDefault();
      syncMapInsets();
      mapController.fitToCurrentRoutes();
    } else if (lower === 'b') {
      e.preventDefault();
      toggleBasemap();
    }
  });

  window.addEventListener('pagehide', () => {
    stopNavigation(false);
    stopGpsWatch();
    cancelPendingRouteCalculation();
    cancelAllReverseGeocodes();
  });
}

function bootstrap(): void {
  const restored = decodeStateFromUrl();
  if (restored) {
    state.prefs = restored.prefs;
    if (restored.waypoints.length >= 2) {
      state.waypoints = restored.waypoints;
    } else if (restored.waypoints.length === 1) {
      state.waypoints = [
        restored.waypoints[0],
        { id: 'wp-end', lng: Number.NaN, lat: Number.NaN, label: '' },
      ];
    }
  } else {
    const savedPrefs = loadSavedPrefs();
    if (savedPrefs) {
      state.prefs = savedPrefs;
    }
  }

  renderShell();
  updatePreferenceControls();
  renderSavedRoutesList();

  helpDialog = new HelpDialog(document.body);

  const mapEl = document.getElementById('map');
  if (!mapEl) throw new Error('Map container missing.');

  const initialValid = getValidWaypoints();
  const initialCenter = initialValid[0]
    ? { lng: initialValid[0].lng, lat: initialValid[0].lat }
    : HAMBURG_CENTER;

  mapController = new MapController(mapEl, initialCenter, {
    onMapClick: handleMapClick,
    onWaypointDrag: handleWaypointDrag,
    onSelectRoute: setActiveRoute,
    onContextAction: handleContextAction,
    onRouteHover: handleRouteHover,
    onUserMapInteraction: () => {
      if (!navState.active || !navState.followCamera) return;
      navState.followCamera = false;
      syncNavigationHud();
    },
  });

  const mapStageEl = document.querySelector<HTMLElement>('.map-stage');
  if (!mapStageEl) throw new Error('Map stage container missing.');

  navigationHud = new NavigationHud(mapStageEl, {
    onExit: () => stopNavigation(),
    onToggleVoice: () => {
      navState.voiceEnabled = !navState.voiceEnabled;
      voiceGuide.setEnabled(navState.voiceEnabled);
      syncNavigationHud();
      announce(navState.voiceEnabled ? 'Voice guidance enabled' : 'Voice guidance muted');
    },
    onToggleCameraMode: () => {
      navState.cameraMode =
        navState.cameraMode === 'heading-up' ? 'north-up' : 'heading-up';
      navState.followCamera = true;
      if (navState.snapshot) {
        mapController.updateNavigationPose(buildMapPoseFromSnapshot(navState.snapshot));
      }
      syncNavigationHud();
      announce(
        navState.cameraMode === 'heading-up'
          ? '3D heading-up camera mode'
          : 'North-up camera mode',
      );
    },
    onRecenter: () => {
      navState.followCamera = true;
      if (navState.snapshot) {
        mapController.updateNavigationPose(buildMapPoseFromSnapshot(navState.snapshot));
      }
      syncNavigationHud();
    },
    onToggleSourceMode: (mode) => setNavigationSourceMode(mode, true),
    onToggleSimPlay: () => {
      if (!navState.active || !navSimulator) return;
      if (navState.sourceMode !== 'simulate') {
        setNavigationSourceMode('simulate', true);
        return;
      }
      navSimulator.toggle();
      syncNavigationHud();
    },
    onCycleSimSpeed: () => {
      const order: SimulationSpeed[] = [1, 2, 5];
      const nextIdx = (order.indexOf(navState.simSpeed) + 1) % order.length;
      navState.simSpeed = order[nextIdx];
      navSimulator?.setSpeed(navState.simSpeed);
      syncNavigationHud();
    },
    onStepPrev: () => {
      if (!navState.snapshot) return;
      jumpNavigationToCue(navState.snapshot.currentCueIndex - 1);
    },
    onStepNext: () => {
      if (!navState.snapshot) return;
      jumpNavigationToCue(navState.snapshot.currentCueIndex + 1);
    },
    onSelectCue: (cueIndex) => jumpNavigationToCue(cueIndex),
    onRecalculateFromGps: handleRecalculateFromGps,
  });

  const waypointListEl = document.getElementById('waypoint-list');
  if (!waypointListEl) throw new Error('Waypoint list missing.');

  waypointsPanel = new WaypointsPanel(waypointListEl, {
    getCenter: () => mapController.getCenter(),
    onChange: (waypoints, shouldRoute) => {
      state.waypoints = waypoints;
      mapController.setWaypoints(state.waypoints);
      if (shouldRoute) {
        scheduleRouteCalculation(false);
      }
    },
    onPickLocation: (lngLat) => {
      mapController.flyTo(lngLat, 14);
    },
    onAnnounce: announce,
  });

  const resultsPanelEl = document.getElementById('results-panel');
  if (!resultsPanelEl) throw new Error('Results panel missing.');

  resultsPanel = new ResultsPanel(resultsPanelEl, {
    onSelectRoute: setActiveRoute,
    onHighlightCategory: (cat) => mapController.setHighlightedCategory(cat),
    onFocusCategorySegment: (cat) => mapController.focusNextSegmentOfCategory(cat),
    onHoverPoint: (lngLat) => mapController.setHoverPoint(lngLat),
    onHoverCue: (cue) => mapController.setFocusedCue(cue),
    onFlyTo: (lngLat, zoom = 16) => mapController.flyTo(lngLat, zoom),
    onExportGpx: (route) => {
      downloadGpx(route, getValidWaypoints(), { includeTurnWaypoints: true });
      showToast('GPX with turn cues downloaded — open in OsmAnd, Komoot, or Organic Maps!');
    },
    onExportGeoJson: (route) => {
      downloadGeoJson(route, getValidWaypoints());
      showToast('Analyzed GeoJSON downloaded!');
    },
    onShare: handleShare,
    onToggleFavorite: handleToggleFavorite,
    onStartNavigation: (route) => startNavigation(route),
    onRetry: () => scheduleRouteCalculation(false),
  });

  waypointsPanel.render(state.waypoints, true);
  syncResultsPanel();
  bindEvents();
  syncMapInsets();

  if (getValidWaypoints().length >= 2) {
    mapController.setWaypoints(state.waypoints);
    scheduleRouteCalculation(false);
  } else {
    // Load the flagship Eimsbüttel -> Elbphilharmonie Hamburg demo on first visit
    // so riders immediately see cobblestone & traffic-light avoidance in action.
    loadDemoRoute('eimsbuettel-hafencity');
  }
}

bootstrap();
