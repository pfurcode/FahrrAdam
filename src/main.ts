/**
 * @ai-generated FahrrAdam — Created with Artificial Intelligence (AI-assisted software development).
 * See AI_DISCLOSURE.md for full AI transparency details.
 */
import './styles/main.css';
import './styles/navigation.css';
import {
  getPresetsForMode,
  HAMBURG_CENTER,
  HAMBURG_DEMO_ROUTES,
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
import { enrichRouteComparisonWithProximitySignals } from './routing/trafficSignalEnricher';
import type {
  AnalyzedRoute,
  ColorSchemePreference,
  LngLat,
  MapContextAction,
  RouteComparison,
  RouteHoverInfo,
  RouteId,
  RoutingPrefs,
  SavedRoute,
  TravelMode,
  Waypoint,
} from './types';
import { BottomSheetController } from './ui/bottomSheet';
import { HelpDialog } from './ui/helpDialog';
import { iconSvg } from './ui/icons';
import { LegalDialog, type LegalSection } from './ui/legalDialog';
import { NavigationHud } from './ui/navigationHud';
import { ResultsPanel } from './ui/resultsPanel';
import {
  deleteFavoriteRoute,
  isRouteFavorited,
  loadColorSchemePref,
  loadFavoriteRoutes,
  loadRecentRoutes,
  loadSavedPrefs,
  recordRecentRoute,
  saveColorSchemePref,
  savePrefs,
  toggleFavoriteRoute,
} from './ui/routeStorage';
import { decodeStateFromUrl, encodeStateToUrl } from './ui/urlState';
import { WaypointsPanel } from './ui/waypointsPanel';
import { escapeHtml, formatDistance, formatDuration } from './utils/html';

// Fallback styling for <input type="checkbox" switch> on browsers without native support
// (replaces input-switch-polyfill whose unbundled import.meta.resolve() CSS fetch 404'd on GitHub Pages)
if (!('switch' in HTMLInputElement.prototype)) {
  document.documentElement.classList.add('no-native-switch');
}

type PlannerTab = 'overview' | 'route' | 'ride';

interface AppState {
  waypoints: Waypoint[];
  prefs: RoutingPrefs;
  comparison: RouteComparison | null;
  activeRouteId: RouteId;
  activeTab: PlannerTab;
  loading: boolean;
  error: string | null;
  basemap: BasemapMode;
  showSignals: boolean;
  gpsWatchId: number | null;
  colorScheme: ColorSchemePreference;
}

const state: AppState = {
  waypoints: [
    { id: 'wp-start', lng: Number.NaN, lat: Number.NaN, label: '' },
    { id: 'wp-end', lng: Number.NaN, lat: Number.NaN, label: '' },
  ],
  prefs: { ...DEFAULT_PREFS },
  comparison: null,
  activeRouteId: 'smooth',
  activeTab: 'overview',
  loading: false,
  error: null,
  basemap: 'clean',
  showSignals: true,
  gpsWatchId: null,
  colorScheme: 'system',
};

let mapController: MapController;
let bottomSheet: BottomSheetController;
let waypointsPanel: WaypointsPanel;
let resultsPanel: ResultsPanel;
let helpDialog: HelpDialog;
let legalDialog: LegalDialog;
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
let proximityAbortController: AbortController | null = null;
let routeDebounceTimer: number | null = null;
let toastDismissTimer: number | null = null;
let autoFocusOverviewOnRoute = false;
const reverseGeocodeControllers = new Map<string, AbortController>();
let gpsStartToken = 0;

function getTravelMode(): TravelMode {
  return state.prefs.travelMode === 'walk' ? 'walk' : 'bike';
}

function getValidWaypoints(): Waypoint[] {
  return state.waypoints.filter(
    (w) => Number.isFinite(w.lng) && Number.isFinite(w.lat),
  );
}

function prefsEqual(a: RoutingPrefs, b: RoutingPrefs): boolean {
  return (
    (a.travelMode ?? 'bike') === (b.travelMode ?? 'bike') &&
    a.cobblestoneAversion === b.cobblestoneAversion &&
    a.trafficLightAversion === b.trafficLightAversion &&
    a.avoidPavingStones === b.avoidPavingStones &&
    a.preferQuietStreets === b.preferQuietStreets &&
    a.allowSteps === b.allowSteps
  );
}

function shortPlaceName(label: string, fallback: string): string {
  const trimmed = label.trim();
  if (!trimmed) return fallback;
  const primary = trimmed.split(',')[0]?.trim();
  return primary || trimmed;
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
  if (!toast) return;
  if (toastDismissTimer !== null) {
    window.clearTimeout(toastDismissTimer);
    toastDismissTimer = null;
  }
  toast.textContent = message;
  toast.classList.add('is-visible');
  toastDismissTimer = window.setTimeout(() => {
    toast.classList.remove('is-visible');
    toastDismissTimer = null;
  }, 3200);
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
  if (proximityAbortController) {
    proximityAbortController.abort();
    proximityAbortController = null;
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
    syncPeekSummary();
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
        <div class="sheet-chrome" id="sheet-chrome">
          <button
            type="button"
            class="sheet-handle-btn"
            id="sheet-toggle"
            aria-expanded="true"
            aria-label="Expand route drawer"
          >
            <span class="sheet-handle-pill" aria-hidden="true"></span>
          </button>

          <header class="sidebar-header" id="sidebar-header">
            <div class="brand-group">
              <img class="brand-logo" src="./icon.svg?v=2" alt="" width="36" height="36" />
              <div class="brand-copy">
                <h1 class="brand-title">Fahrr<span class="brand-accent">Adam</span></h1>
                <p class="brand-subtitle" id="brand-subtitle">Smooth cycling · Hamburg</p>
              </div>
            </div>
            <div class="header-actions">
              <button
                type="button"
                class="btn btn--icon btn--sm header-icon-btn"
                id="btn-help"
                aria-label="About FahrrAdam and keyboard shortcuts"
                title="Help & shortcuts (?)"
              >
                ${iconSvg('help', 17)}
              </button>
              <button
                type="button"
                class="btn btn--sm header-icon-btn"
                id="btn-clear"
                title="Clear current route"
              >
                Clear
              </button>
            </div>
          </header>

          <div class="mode-switcher" role="group" aria-label="Travel mode">
            <button
              type="button"
              class="mode-pill"
              id="mode-btn-bike"
              data-travel-mode-btn="bike"
              aria-pressed="${getTravelMode() === 'bike' ? 'true' : 'false'}"
            >
              ${iconSvg('bike', 15)}
              <span>Bike</span>
            </button>
            <button
              type="button"
              class="mode-pill"
              id="mode-btn-walk"
              data-travel-mode-btn="walk"
              aria-pressed="${getTravelMode() === 'walk' ? 'true' : 'false'}"
            >
              ${iconSvg('walk', 15)}
              <span>Walk</span>
            </button>
          </div>

          <div class="sheet-peek-bar" id="sheet-summary-strip">
            <button
              type="button"
              class="sheet-peek-main"
              id="sheet-peek-trigger"
              aria-label="Route summary and destination"
            ></button>
            <button
              type="button"
              class="sheet-go-btn"
              id="btn-navigate"
              disabled
              title="Start live turn-by-turn navigation or ride preview (N)"
            >
              ${iconSvg('navigation', 15)}
              <span>Go</span>
            </button>
          </div>

          <div class="ios-segmented" role="tablist" aria-label="Planner sections">
            <button
              type="button"
              class="ios-seg-btn"
              id="tab-overview"
              role="tab"
              data-tab="overview"
              aria-selected="true"
              aria-controls="panel-overview"
              tabindex="0"
            >
              Overview
            </button>
            <button
              type="button"
              class="ios-seg-btn"
              id="tab-route"
              role="tab"
              data-tab="route"
              aria-selected="false"
              aria-controls="panel-route"
              tabindex="-1"
            >
              Route
            </button>
            <button
              type="button"
              class="ios-seg-btn"
              id="tab-ride"
              role="tab"
              data-tab="ride"
              aria-selected="false"
              aria-controls="panel-ride"
              tabindex="-1"
            >
              Ride Feel
            </button>
          </div>
        </div>

        <div class="sidebar-scroll" id="sidebar-scroll">
          <!-- Tab 1: Overview (Route Analysis, Elevation, Turn Cues) -->
          <div
            class="tab-panel"
            id="panel-overview"
            role="tabpanel"
            aria-labelledby="tab-overview"
          >
            <section
              class="results-host"
              id="results-panel"
              aria-label="Route analysis and comparison"
            ></section>

            <p class="attribution-note">
              Data by <a href="https://www.openstreetmap.org/" target="_blank" rel="noreferrer">OpenStreetMap</a>,
              <a href="https://brouter.de/" target="_blank" rel="noreferrer">BRouter</a> &amp;
              <a href="https://photon.komoot.io/" target="_blank" rel="noreferrer">Photon</a>.
            </p>
          </div>

          <!-- Tab 2: Route (Waypoints, Hamburg Quick Rides, Saved & Recent) -->
          <div
            class="tab-panel"
            id="panel-route"
            role="tabpanel"
            aria-labelledby="tab-route"
            hidden
          >
            <section class="sheet-section" aria-label="Route waypoints">
              <div class="section-heading">
                <h2 class="section-title">Waypoints</h2>
                <div class="waypoint-actions">
                  <button
                    type="button"
                    class="btn btn--sm btn--pill"
                    id="btn-gps-start"
                    title="Use my current GPS location as start"
                  >
                    ${iconSvg('locate', 14)}
                    <span>My GPS</span>
                  </button>
                  <button
                    type="button"
                    class="btn btn--sm btn--pill"
                    id="btn-swap"
                    title="Swap start and destination (S)"
                  >
                    ${iconSvg('swap', 14)}
                    <span>Swap</span>
                  </button>
                  <button
                    type="button"
                    class="btn btn--sm btn--icon btn--pill btn--mobile-clear"
                    id="btn-clear-route"
                    aria-label="Clear route"
                    title="Clear current route"
                  >
                    ${iconSvg('trash', 14)}
                  </button>
                </div>
              </div>

              <div class="waypoint-list" id="waypoint-list"></div>
            </section>

            <section class="sheet-section" aria-label="Hamburg Quick Routes">
              <div class="section-heading">
                <h2 class="section-title">Hamburg Quick Routes</h2>
              </div>
              <div class="demo-chips" role="list">
                ${HAMBURG_DEMO_ROUTES.map(
                  (demo) => `
                    <button
                      type="button"
                      class="demo-chip"
                      role="listitem"
                      data-demo-id="${escapeHtml(demo.id)}"
                      title="${escapeHtml(demo.subtitle)}"
                    >
                      <span class="demo-chip-head">
                        ${iconSvg(demo.recommendedMode === 'walk' ? 'walk' : 'bike', 14, 'demo-chip-icon')}
                        <span class="demo-chip-title">${escapeHtml(demo.name)}</span>
                      </span>
                      <span class="demo-chip-sub">${escapeHtml(demo.subtitle)}</span>
                    </button>
                  `,
                ).join('')}
              </div>
            </section>

            <section class="sheet-section" aria-label="Saved and recent routes">
              <details class="saved-details" id="saved-routes-details">
                <summary class="saved-summary" id="saved-routes-summary">
                  <span class="saved-summary-label" id="saved-routes-summary-text">Saved &amp; Recent Routes</span>
                  ${iconSvg('chevron-down', 16, 'saved-summary-chevron')}
                </summary>
                <div class="saved-routes-body" id="saved-routes-body"></div>
              </details>
            </section>
          </div>

          <!-- Tab 3: Ride Feel (Presets, Grouped Sliders, Grouped Switches) -->
          <div
            class="tab-panel"
            id="panel-ride"
            role="tabpanel"
            aria-labelledby="tab-ride"
            hidden
          >
            <section class="sheet-section" aria-label="Profile presets">
              <div class="section-heading">
                <h2 class="section-title" id="preset-section-title">Rider Profile</h2>
                <button type="button" class="btn btn--sm btn--pill" id="btn-reset-prefs">Reset</button>
              </div>

              <div class="preset-chips" id="preset-chips" role="group" aria-label="Profile quick presets"></div>
            </section>

            <section class="sheet-section" aria-label="Surface and flow sliders">
              <div class="ios-group">
                <div class="ios-group-item control-field">
                  <div class="control-header">
                    <label class="control-label" for="slider-cobble">Cobblestones &amp; rough roads</label>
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
                  <p class="control-hint">Penalizes Kopfsteinpflaster, rough surfaces &amp; unpaved tracks.</p>
                </div>

                <div class="ios-group-item control-field">
                  <div class="control-header">
                    <label class="control-label" for="slider-lights">Traffic lights</label>
                    <span class="control-value" id="val-lights">70% · ~330 m</span>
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
                  <p class="control-hint">Detour willingness per signalized intersection for smoother flow.</p>
                </div>
              </div>
            </section>

            <section class="sheet-section" aria-label="Street preferences">
              <div class="ios-group">
                <label class="ios-group-item switch-row" for="toggle-pavers">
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

                <label class="ios-group-item switch-row" for="toggle-quiet">
                  <span class="switch-text">
                    <span class="control-label">Prefer quieter streets</span>
                    <span class="control-hint">Steers away from busy multi-lane arterials</span>
                  </span>
                  <input
                    type="checkbox"
                    id="toggle-quiet"
                    switch
                    ${state.prefs.preferQuietStreets ? 'checked' : ''}
                  />
                </label>

                <label class="ios-group-item switch-row" for="toggle-steps">
                  <span class="switch-text">
                    <span class="control-label">Allow stairs &amp; steps</span>
                    <span class="control-hint" id="hint-steps">Permit carry-up pedestrian stairs &amp; footbridges</span>
                  </span>
                  <input
                    type="checkbox"
                    id="toggle-steps"
                    switch
                    ${state.prefs.allowSteps ? 'checked' : ''}
                  />
                </label>
              </div>
            </section>

            <section class="sheet-section" aria-label="Appearance">
              <div class="section-heading">
                <h2 class="section-title">Appearance</h2>
              </div>
              <div class="theme-segmented" role="group" aria-label="Color theme">
                <button
                  type="button"
                  class="theme-seg-btn"
                  data-theme-pref="system"
                  aria-pressed="${state.colorScheme === 'system' ? 'true' : 'false'}"
                >
                  ${iconSvg('monitor', 14)}
                  <span>System</span>
                </button>
                <button
                  type="button"
                  class="theme-seg-btn"
                  data-theme-pref="light"
                  aria-pressed="${state.colorScheme === 'light' ? 'true' : 'false'}"
                >
                  ${iconSvg('sun', 14)}
                  <span>Light</span>
                </button>
                <button
                  type="button"
                  class="theme-seg-btn"
                  data-theme-pref="dark"
                  aria-pressed="${state.colorScheme === 'dark' ? 'true' : 'false'}"
                >
                  ${iconSvg('moon', 14)}
                  <span>Dark</span>
                </button>
              </div>
            </section>
          </div>
        </div>

        <footer class="sidebar-legal-footer" aria-label="Legal and AI disclosure">
          <button
            type="button"
            class="legal-ai-badge"
            data-legal-open="ai"
            title="KI-Transparenzhinweis / AI Disclosure"
          >
            ${iconSvg('code', 12)}
            <span>Created with AI</span>
          </button>
          <nav class="legal-links" aria-label="Rechtliche Hinweise">
            <button type="button" class="legal-link-btn" data-legal-open="impressum">
              Impressum
            </button>
            <span class="legal-sep" aria-hidden="true">·</span>
            <button type="button" class="legal-link-btn" data-legal-open="datenschutz">
              Datenschutz
            </button>
          </nav>
        </footer>
      </aside>

      <main class="map-stage" aria-label="Interactive bicycle map">
        <div id="map"></div>

        <div class="map-brand-pill" id="map-brand-pill">
          <img class="map-brand-logo" src="./icon.svg?v=2" alt="" width="24" height="24" />
          <span class="map-brand-name">Fahrr<span class="brand-accent">Adam</span></span>
          <button
            type="button"
            class="map-brand-help"
            id="btn-help-mobile"
            aria-label="About FahrrAdam and keyboard shortcuts"
            title="Help & shortcuts (?)"
          >
            ${iconSvg('help', 16)}
          </button>
        </div>

        <div class="map-floating-top" id="map-floating-top" role="toolbar" aria-label="Map tools">
          <button
            type="button"
            class="map-ctrl-btn"
            id="btn-basemap"
            aria-pressed="false"
            aria-label="Toggle CyclOSM bicycle layer"
            title="Switch between clean map and CyclOSM bike map (B)"
          >
            ${iconSvg('layers', 18)}
            <span class="map-ctrl-label">CyclOSM</span>
          </button>
          <button
            type="button"
            class="map-ctrl-btn"
            id="btn-signals"
            aria-pressed="true"
            aria-label="Toggle traffic light markers"
            title="Toggle traffic light markers along route"
          >
            ${iconSvg('traffic-light', 18)}
            <span class="map-ctrl-label">Signals</span>
          </button>
          <button
            type="button"
            class="map-ctrl-btn"
            id="btn-fit-route"
            disabled
            aria-label="Fit route to map"
            title="Fit route to map view (F)"
          >
            ${iconSvg('fit-bounds', 18)}
            <span class="map-ctrl-label">Fit</span>
          </button>
          <button
            type="button"
            class="map-ctrl-btn"
            id="btn-follow-gps"
            aria-pressed="false"
            aria-label="Track live GPS location"
            title="Track live GPS location on the map"
          >
            ${iconSvg('locate', 18)}
            <span class="map-ctrl-label">GPS</span>
          </button>
        </div>

        <div class="map-hint-toast" id="map-toast" aria-hidden="true"></div>
      </main>
    </div>
  `;
}

function setActiveTab(tab: PlannerTab, focusTab = false): void {
  state.activeTab = tab;
  const tabs: PlannerTab[] = ['overview', 'route', 'ride'];

  for (const id of tabs) {
    const btn = document.getElementById(`tab-${id}`);
    const panel = document.getElementById(`panel-${id}`);
    const selected = id === tab;
    if (btn) {
      btn.setAttribute('aria-selected', String(selected));
      btn.tabIndex = selected ? 0 : -1;
      if (selected && focusTab) {
        btn.focus();
      }
    }
    if (panel) {
      panel.hidden = !selected;
    }
  }

  const scrollEl = document.getElementById('sidebar-scroll');
  if (scrollEl) {
    scrollEl.scrollTop = 0;
  }
}

function renderPresetChips(): void {
  const host = document.getElementById('preset-chips');
  if (!host) return;
  const mode = getTravelMode();
  const presets = getPresetsForMode(mode);
  const presetIcon = mode === 'walk' ? 'walk' : 'bike';

  host.innerHTML = presets
    .map(
      (preset) => `
        <button
          type="button"
          class="preset-chip"
          data-preset-id="${escapeHtml(preset.id)}"
          aria-pressed="${prefsEqual(state.prefs, preset.prefs) ? 'true' : 'false'}"
          title="${escapeHtml(preset.description)}"
        >
          <span class="preset-chip-head">
            ${iconSvg(presetIcon, 15, 'preset-chip-icon')}
            <span class="preset-chip-name">${escapeHtml(preset.name)}</span>
          </span>
          <span class="preset-chip-desc">${escapeHtml(preset.description)}</span>
        </button>
      `,
    )
    .join('');

  host.querySelectorAll<HTMLButtonElement>('[data-preset-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const preset = presets.find((p) => p.id === btn.dataset['presetId']);
      if (!preset) return;
      state.prefs = { ...preset.prefs, travelMode: mode };
      updatePreferenceControls();
      savePrefs(state.prefs);
      scheduleRouteCalculation(false);
      showToast(`${preset.name} profile applied`);
      announce(`Applied ${preset.name} profile`);
    });
  });
}

function applyColorScheme(pref: ColorSchemePreference, persist = true): void {
  state.colorScheme = pref;
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (meta) {
    meta.content = pref === 'system' ? 'light dark' : pref;
  }
  if (persist) {
    saveColorSchemePref(pref);
  }
  if (mapController) {
    mapController.setColorScheme(pref);
  }
  document.querySelectorAll<HTMLButtonElement>('[data-theme-pref]').forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset['themePref'] === pref));
  });
}

function syncTravelModeChrome(): void {
  const mode = getTravelMode();
  document.documentElement.dataset['travelMode'] = mode;

  document.querySelectorAll<HTMLButtonElement>('[data-travel-mode-btn]').forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset['travelModeBtn'] === mode));
  });

  const subtitle = document.getElementById('brand-subtitle');
  if (subtitle) {
    subtitle.textContent =
      mode === 'walk' ? 'Smooth walking · Hamburg' : 'Smooth cycling · Hamburg';
  }

  const rideTab = document.getElementById('tab-ride');
  if (rideTab) {
    rideTab.textContent = mode === 'walk' ? 'Walk Feel' : 'Ride Feel';
  }

  const presetTitle = document.getElementById('preset-section-title');
  if (presetTitle) {
    presetTitle.textContent = mode === 'walk' ? 'Walking Profile' : 'Rider Profile';
  }

  const stepsHint = document.getElementById('hint-steps');
  if (stepsHint) {
    stepsHint.textContent =
      mode === 'walk'
        ? 'Disable for step-free, stroller & wheelchair friendly walking'
        : 'Permit carry-up pedestrian stairs & footbridges';
  }

  renderPresetChips();
}

function setTravelMode(
  mode: TravelMode,
  options: { triggerRoute?: boolean; silent?: boolean } = {},
): void {
  const prev = getTravelMode();
  if (prev === mode) {
    syncTravelModeChrome();
    return;
  }

  const presets = getPresetsForMode(mode);
  const defaultForMode = presets[0]?.prefs;
  state.prefs = {
    ...state.prefs,
    travelMode: mode,
    // Sensible steps default when switching to walk (unless user already toggled): keep current or allow steps for stroll
    ...(mode === 'walk' && prev === 'bike' && defaultForMode
      ? { allowSteps: defaultForMode.allowSteps }
      : {}),
  };

  syncTravelModeChrome();
  updatePreferenceControls();
  savePrefs(state.prefs);
  syncPeekSummary();

  if (options.triggerRoute !== false && getValidWaypoints().length >= 2) {
    scheduleRouteCalculation(false);
  }

  if (!options.silent) {
    showToast(
      mode === 'walk'
        ? 'Pedestrian mode active — footways, parks & crossings'
        : 'Bike mode active — smooth cycleways & flow',
    );
    announce(mode === 'walk' ? 'Switched to Pedestrian mode' : 'Switched to Bicycle mode');
  }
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
    lightsVal.textContent = `${state.prefs.trafficLightAversion}% · ~${weights.trafficSignalCost} m`;
  }

  const paversToggle = document.getElementById('toggle-pavers') as HTMLInputElement | null;
  const quietToggle = document.getElementById('toggle-quiet') as HTMLInputElement | null;
  const stepsToggle = document.getElementById('toggle-steps') as HTMLInputElement | null;
  if (paversToggle) paversToggle.checked = state.prefs.avoidPavingStones;
  if (quietToggle) quietToggle.checked = state.prefs.preferQuietStreets;
  if (stepsToggle) stepsToggle.checked = state.prefs.allowSteps;

  const activePresets = getPresetsForMode(getTravelMode());
  document.querySelectorAll<HTMLButtonElement>('[data-preset-id]').forEach((btn) => {
    const preset = activePresets.find((p) => p.id === btn.dataset['presetId']);
    const isMatch = preset ? prefsEqual(state.prefs, preset.prefs) : false;
    btn.setAttribute('aria-pressed', String(isMatch));
  });
}

function renderSavedRoutesList(): void {
  const body = document.getElementById('saved-routes-body');
  const summaryText = document.getElementById('saved-routes-summary-text');
  if (!body || !summaryText) return;

  const favorites = loadFavoriteRoutes();
  const recent = loadRecentRoutes();
  const totalCount = favorites.length + recent.length;

  summaryText.textContent =
    totalCount > 0
      ? `Saved (${favorites.length}) & Recent (${recent.length})`
      : 'Saved & Recent Routes';

  body.innerHTML = '';

  if (totalCount === 0) {
    const empty = document.createElement('p');
    empty.className = 'saved-empty';
    empty.textContent =
      'Calculated routes appear here automatically. Tap Save on any route to star it.';
    body.append(empty);
    return;
  }

  const renderGroup = (
    title: string,
    iconName: 'star-filled' | 'clock',
    items: SavedRoute[],
    removable: boolean,
  ): void => {
    if (items.length === 0) return;

    const heading = document.createElement('div');
    heading.className = 'saved-group-label';
    heading.innerHTML = `${iconSvg(iconName, 13)}<span>${escapeHtml(title)}</span>`;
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
        delBtn.innerHTML = iconSvg('close', 14);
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

  renderGroup('Favorites', 'star-filled', favorites, true);
  renderGroup('Recent', 'clock', recent, false);
}

function syncPeekSummary(): void {
  const trigger = document.getElementById('sheet-peek-trigger');
  const bar = document.getElementById('sheet-summary-strip');
  if (!trigger || !bar) return;

  if (state.comparison) {
    const active =
      state.activeRouteId === 'smooth'
        ? state.comparison.smooth
        : state.comparison.standard;
    const valid = getValidWaypoints();
    const startLabel = shortPlaceName(valid[0]?.label ?? '', 'Start');
    const endLabel = shortPlaceName(
      valid[valid.length - 1]?.label ?? '',
      'Destination',
    );
    const titleText = `${startLabel} → ${endLabel}`;
    const scoreClass =
      active.smoothnessScore >= 75
        ? 'sheet-score-pill--good'
        : active.smoothnessScore >= 55
          ? 'sheet-score-pill--warn'
          : 'sheet-score-pill--bad';
    const modePrefix = state.activeRouteId === 'standard' ? 'Standard · ' : '';

    bar.classList.remove('is-empty');
    trigger.innerHTML = `
      <span class="sheet-peek-title">${escapeHtml(titleText)}</span>
      <span class="sheet-peek-meta">
        <span>${escapeHtml(modePrefix + formatDistance(active.distanceMeters))} · ${escapeHtml(formatDuration(active.durationSeconds))}</span>
        <span class="sheet-score-pill ${scoreClass}">${active.smoothnessScore}/100</span>
      </span>
    `;
    trigger.setAttribute(
      'aria-label',
      `${titleText}, ${formatDistance(active.distanceMeters)}, ${formatDuration(active.durationSeconds)}, smoothness score ${active.smoothnessScore} out of 100`,
    );
    return;
  }

  if (state.loading) {
    bar.classList.remove('is-empty');
    trigger.innerHTML = `
      <span class="sheet-peek-title">Calculating smooth route…</span>
      <span class="sheet-peek-meta">Checking OSM surfaces &amp; traffic lights</span>
    `;
    trigger.setAttribute('aria-label', 'Calculating smooth route');
    return;
  }

  bar.classList.add('is-empty');
  const promptText = getTravelMode() === 'walk' ? 'Where to walk?' : 'Where to ride?';
  trigger.innerHTML = `
    <span class="sheet-peek-search">
      ${iconSvg('search', 16, 'sheet-peek-search-icon')}
      <span class="sheet-peek-placeholder">${promptText}</span>
    </span>
  `;
  trigger.setAttribute('aria-label', `${promptText} Open route search`);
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

  syncPeekSummary();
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

function syncMapInsets(): void {
  if (!mapController) return;

  const mapStage = document.querySelector<HTMLElement>('.map-stage');
  const brandPill = document.getElementById('map-brand-pill');
  const floatingTop = document.getElementById('map-floating-top');

  if (mapStage) {
    const stageRect = mapStage.getBoundingClientRect();
    let topInset = 64;
    if (window.innerWidth < 860 && brandPill) {
      const brandRect = brandPill.getBoundingClientRect();
      topInset = Math.max(58, Math.round(brandRect.bottom - stageRect.top + 14));
    } else if (floatingTop) {
      const topRect = floatingTop.getBoundingClientRect();
      topInset = Math.max(58, Math.round(topRect.bottom - stageRect.top + 14));
    }
    mapController.setTopInset(topInset);
  }

  if (window.innerWidth >= 860) {
    const sidebarEl = document.getElementById('sidebar');
    const sidebarRight = sidebarEl ? Math.round(sidebarEl.getBoundingClientRect().right) : 408;
    mapController.setLeftInset(sidebarRight + 28);
    mapController.setBottomInset(0);
    return;
  }

  mapController.setLeftInset(0);
  const visibleHeight = bottomSheet ? bottomSheet.getVisibleHeightPx() : 160;
  // Cap bottom inset when sheet is 'full' so fitBounds still frames cleanly for half/peek
  const capped = Math.min(
    Math.round(window.innerHeight * 0.56),
    Math.max(120, visibleHeight + 14),
  );
  mapController.setBottomInset(capped);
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
  proximityAbortController?.abort();
  proximityAbortController = null;
  const controller = new AbortController();
  routeAbortController = controller;
  const { signal } = controller;

  const mode = getTravelMode();
  state.loading = true;
  state.error = null;
  syncResultsPanel();
  announce(mode === 'walk' ? 'Calculating smooth walking route' : 'Calculating smooth bike route');

  try {
    const comparison = await calculateRouteComparison(waypoints, state.prefs, signal);
    if (signal.aborted) return;

    state.comparison = comparison;
    state.loading = false;

    const shouldRevealOverview = autoFocusOverviewOnRoute || state.activeTab === 'route';
    autoFocusOverviewOnRoute = false;
    if (shouldRevealOverview) {
      setActiveTab('overview');
      if (bottomSheet?.isMobileViewport()) {
        bottomSheet.setDetent('half', true);
      }
    }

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
    announce(
      `Route ready. ${comparison.smooth.name} is ${formatDistance(comparison.smooth.distanceMeters)}, smoothness score ${comparison.smooth.smoothnessScore} of 100.`,
    );

    // Progressive, non-blocking Overpass proximity check for nearby OSM traffic lights
    // (catches signals mapped on adjacent carriageways parallel to cycleways/footways).
    const proxController = new AbortController();
    proximityAbortController = proxController;
    void enrichRouteComparisonWithProximitySignals(comparison, proxController.signal)
      .then((enriched) => {
        if (proxController.signal.aborted) return;
        if (state.comparison !== comparison) return;

        const prevActive =
          state.activeRouteId === 'smooth' ? comparison.smooth : comparison.standard;
        const nextActive =
          state.activeRouteId === 'smooth' ? enriched.smooth : enriched.standard;
        const added = Math.max(
          0,
          nextActive.trafficLightJunctions.length - prevActive.trafficLightJunctions.length,
        );

        state.comparison = enriched;
        mapController.renderComparison(enriched, state.activeRouteId, false);
        syncResultsPanel();

        if (added > 0) {
          const msg = `+${added} nearby traffic ${added === 1 ? 'light' : 'lights'} detected`;
          showToast(msg);
          announce(msg);
        }
      })
      .catch(() => {
        // Graceful degradation: ignore abort/network failures during optional enrichment
      })
      .finally(() => {
        if (proximityAbortController === proxController) {
          proximityAbortController = null;
        }
      });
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

  autoFocusOverviewOnRoute = true;
  waypointsPanel.render(state.waypoints);
  mapController.setWaypoints(state.waypoints);
  syncPeekSummary();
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
  syncPeekSummary();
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
      showToast('Maximum 6 waypoints reached — remove a via stop first.');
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

  autoFocusOverviewOnRoute = true;
  waypointsPanel.render(state.waypoints);
  mapController.setWaypoints(state.waypoints);
  syncPeekSummary();
  scheduleRouteCalculation(false);
  void resolveWaypointLabel(targetId, lngLat);
}

function handleRouteHover(info: RouteHoverInfo | null): void {
  resultsPanel.setExternalHoverDistance(info ? info.distanceMeters : null);
}

function loadDemoRoute(demoId: string, silent = false): void {
  const demo = HAMBURG_DEMO_ROUTES.find((d) => d.id === demoId);
  if (!demo) return;

  if (demo.recommendedMode && demo.recommendedMode !== getTravelMode()) {
    setTravelMode(demo.recommendedMode, { triggerRoute: false, silent: true });
  }

  cancelAllReverseGeocodes();
  gpsStartToken++;
  state.waypoints = [
    { id: 'wp-start', ...demo.from },
    { id: 'wp-end', ...demo.to },
  ];
  state.activeRouteId = 'smooth';
  autoFocusOverviewOnRoute = true;
  waypointsPanel.render(state.waypoints, true);
  mapController.setWaypoints(state.waypoints);
  syncPeekSummary();
  scheduleRouteCalculation(false);
  if (!silent) {
    showToast(`Loading ${demo.name}`);
  }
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
  state.prefs = { ...saved.prefs, travelMode: saved.prefs.travelMode ?? 'bike' };
  state.activeRouteId = 'smooth';
  autoFocusOverviewOnRoute = true;

  syncTravelModeChrome();
  updatePreferenceControls();
  savePrefs(state.prefs);
  waypointsPanel.render(state.waypoints, true);
  mapController.setWaypoints(state.waypoints);
  syncPeekSummary();
  scheduleRouteCalculation(false);
  showToast(`Loaded ${saved.name}`);
}

function makeRoundTrip(): void {
  const valid = getValidWaypoints();
  if (valid.length < 2) return;
  if (state.waypoints.length >= 6) {
    showToast('Maximum 6 waypoints reached — remove a stop first.');
    return;
  }
  const start = valid[0];
  const end = valid[valid.length - 1];
  const alreadyLoop =
    Math.abs(start.lng - end.lng) < 0.0005 && Math.abs(start.lat - end.lat) < 0.0005;
  if (alreadyLoop) {
    showToast('Route is already a round trip');
    return;
  }

  state.waypoints.push({
    id: `wp-return-${Date.now().toString(36)}`,
    lng: start.lng,
    lat: start.lat,
    label: start.label,
  });
  waypointsPanel.render(state.waypoints, true);
  mapController.setWaypoints(state.waypoints);
  syncPeekSummary();
  scheduleRouteCalculation(false);
  showToast('Round trip created — returning to start');
  announce('Round trip created');
}

function swapWaypoints(): void {
  cancelAllReverseGeocodes();
  state.waypoints.reverse();
  waypointsPanel.render(state.waypoints, true);
  mapController.setWaypoints(state.waypoints);
  syncPeekSummary();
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
  autoFocusOverviewOnRoute = false;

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
  setActiveTab('route');
  if (bottomSheet?.isMobileViewport()) {
    bottomSheet.setDetent('half', true);
  }
  syncResultsPanel();
  window.history.replaceState({}, '', window.location.pathname);
  showToast('Route cleared — tap map or search to plan a ride');
  announce('Route cleared');
}

function toggleBasemap(): void {
  const btnBasemap = document.getElementById('btn-basemap');
  state.basemap = state.basemap === 'clean' ? 'cyclosm' : 'clean';
  mapController.setBasemapMode(state.basemap);
  btnBasemap?.setAttribute('aria-pressed', String(state.basemap === 'cyclosm'));
  showToast(
    state.basemap === 'cyclosm' ? 'CyclOSM bicycle map active' : 'Clean vector map active',
  );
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
  const activeRoute = getActiveAnalyzedRoute();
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
    travelMode: activeRoute?.travelMode ?? getTravelMode(),
    hapticsEnabled: voiceGuide.isHapticsEnabled(),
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
  bottomSheet?.refresh();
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

function handleGpsStart(targetWaypointId?: string): void {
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
      const idx = targetWaypointId
        ? Math.max(
            0,
            state.waypoints.findIndex((w) => w.id === targetWaypointId),
          )
        : 0;
      const targetId = state.waypoints[idx].id;
      state.waypoints[idx] = {
        id: targetId,
        ...lngLat,
        label: `${lngLat.lat.toFixed(4)}, ${lngLat.lng.toFixed(4)}`,
      };
      waypointsPanel.render(state.waypoints, true);
      mapController.setWaypoints(state.waypoints);
      mapController.setGpsLocation(lngLat, true);
      syncPeekSummary();
      scheduleRouteCalculation(false);
      void resolveWaypointLabel(targetId, lngLat);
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
      showToast('Shareable route link copied');
      announce('Shareable route link copied to clipboard');
    } catch {
      window.history.replaceState({}, '', shareUrl);
      showToast('URL updated — copy from your address bar');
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
  showToast(favorited ? 'Route saved to favorites' : 'Removed from favorites');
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

  document.querySelectorAll<HTMLButtonElement>('[data-travel-mode-btn]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset['travelModeBtn'] === 'walk' ? 'walk' : 'bike';
      setTravelMode(mode);
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-theme-pref]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pref = (btn.dataset['themePref'] ?? 'system') as ColorSchemePreference;
      applyColorScheme(pref, true);
      const label = pref === 'system' ? 'System' : pref === 'light' ? 'Light' : 'Dark';
      showToast(`${label} theme applied`);
      announce(`Theme set to ${label}`);
    });
  });

  window.addEventListener('storage', (e) => {
    if (e.key === 'fahrradam:color-scheme') {
      applyColorScheme(loadColorSchemePref(), false);
    }
  });

  document.getElementById('btn-reset-prefs')?.addEventListener('click', () => {
    const mode = getTravelMode();
    const presets = getPresetsForMode(mode);
    state.prefs =
      mode === 'walk' && presets[0]
        ? { ...presets[0].prefs, travelMode: 'walk' }
        : { ...DEFAULT_PREFS, travelMode: 'bike' };
    updatePreferenceControls();
    savePrefs(state.prefs);
    scheduleRouteCalculation(false);
    showToast(mode === 'walk' ? 'Walk preferences reset' : 'Ride preferences reset');
  });

  // Segmented control tabs + WAI-ARIA arrow-key navigation
  const tabOrder: PlannerTab[] = ['overview', 'route', 'ride'];
  document.querySelectorAll<HTMLButtonElement>('.ios-seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset['tab'] as PlannerTab | undefined;
      if (!tab) return;
      setActiveTab(tab);
      if (bottomSheet?.isMobileViewport() && bottomSheet.getDetent() === 'peek') {
        bottomSheet.setDetent('half', true);
      }
    });

    btn.addEventListener('keydown', (e) => {
      const currentIdx = tabOrder.indexOf(state.activeTab);
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        setActiveTab(tabOrder[(currentIdx + 1) % tabOrder.length], true);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setActiveTab(tabOrder[(currentIdx - 1 + tabOrder.length) % tabOrder.length], true);
      } else if (e.key === 'Home') {
        e.preventDefault();
        setActiveTab(tabOrder[0], true);
      } else if (e.key === 'End') {
        e.preventDefault();
        setActiveTab(tabOrder[tabOrder.length - 1], true);
      }
    });
  });

  // Route peek hero tap: open Route search when empty, expand from peek, or jump to Route editor
  document.getElementById('sheet-peek-trigger')?.addEventListener('click', () => {
    if (!state.comparison) {
      setActiveTab('route');
      if (bottomSheet?.isMobileViewport()) {
        bottomSheet.setDetent('full', true);
      }
      const firstEmpty =
        state.waypoints.find((w) => !Number.isFinite(w.lng) || !Number.isFinite(w.lat)) ??
        state.waypoints[0];
      if (firstEmpty) {
        window.requestAnimationFrame(() => waypointsPanel.focusWaypoint(firstEmpty.id));
      }
      return;
    }

    if (bottomSheet?.isMobileViewport() && bottomSheet.getDetent() === 'peek') {
      bottomSheet.setDetent('half', true);
      return;
    }

    setActiveTab(state.activeTab === 'route' ? 'overview' : 'route');
  });

  document.getElementById('btn-swap')?.addEventListener('click', swapWaypoints);
  document.getElementById('btn-clear')?.addEventListener('click', clearRoute);
  document.getElementById('btn-clear-route')?.addEventListener('click', clearRoute);
  document.getElementById('btn-gps-start')?.addEventListener('click', () => handleGpsStart());
  document.getElementById('btn-help')?.addEventListener('click', () => helpDialog.open());
  document.getElementById('btn-help-mobile')?.addEventListener('click', () => helpDialog.open());

  document.querySelectorAll<HTMLButtonElement>('[data-legal-open]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const section = (btn.dataset['legalOpen'] ?? 'impressum') as LegalSection;
      legalDialog.open(section);
    });
  });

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
    showToast(state.showSignals ? 'Traffic light markers shown' : 'Traffic light markers hidden');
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

  const handleViewportChange = (): void => {
    if (window.scrollX !== 0 || window.scrollY !== 0) {
      window.scrollTo(0, 0);
    }
    syncMapInsets();
    if (document.activeElement?.classList.contains('wp-input')) {
      waypointsPanel?.ensureInputVisible();
    }
  };

  window.addEventListener('resize', handleViewportChange);
  window.addEventListener('orientationchange', handleViewportChange);
  window.visualViewport?.addEventListener('resize', handleViewportChange);
  window.visualViewport?.addEventListener('scroll', handleViewportChange);

  // Guard against accidental iOS Safari page pinch-zoom on UI chrome outside the map canvas
  // and prevent Safari from leaving the document scrolled after dismissing the virtual keyboard.
  const preventChromePinch = (e: Event): void => {
    if (e.target instanceof Element && e.target.closest('#map')) return;
    e.preventDefault();
  };
  document.addEventListener('gesturestart', preventChromePinch, { passive: false });
  document.addEventListener('gesturechange', preventChromePinch, { passive: false });
  document.addEventListener('focusout', () => {
    window.setTimeout(() => {
      if (window.scrollX !== 0 || window.scrollY !== 0) {
        window.scrollTo(0, 0);
      }
      bottomSheet?.refresh();
      syncMapInsets();
    }, 80);
  });

  // Non-conflicting global keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (helpDialog.isOpen() || legalDialog.isOpen()) return;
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

  state.colorScheme = loadColorSchemePref();
  renderShell();
  syncTravelModeChrome();
  updatePreferenceControls();
  renderSavedRoutesList();

  legalDialog = new LegalDialog(document.body);
  helpDialog = new HelpDialog(document.body, {
    onOpenLegal: (section) => legalDialog.open(section),
  });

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

  const sidebarEl = document.getElementById('sidebar');
  const sheetChromeEl = document.getElementById('sheet-chrome');
  const sheetHandleEl = document.getElementById('sheet-toggle');
  if (sidebarEl && sheetChromeEl) {
    bottomSheet = new BottomSheetController({
      sheetEl: sidebarEl,
      dragZoneEls: [sheetChromeEl],
      handleBtnEl: sheetHandleEl,
      initialDetent: 'half',
      onDetentChange: () => {
        syncMapInsets();
      },
    });
  }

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
      syncPeekSummary();
      if (shouldRoute) {
        autoFocusOverviewOnRoute = true;
        scheduleRouteCalculation(false);
      }
    },
    onPickLocation: (lngLat) => {
      mapController.flyTo(lngLat, 14);
    },
    onInputFocus: (waypointId) => {
      if (bottomSheet?.isMobileViewport()) {
        bottomSheet.setDetent('full', true);
      }
      window.requestAnimationFrame(() => {
        waypointsPanel.ensureInputVisible(waypointId);
      });
      // Re-align after iOS software keyboard animation settles
      window.setTimeout(() => {
        bottomSheet?.refresh();
        waypointsPanel.ensureInputVisible(waypointId);
      }, 300);
    },
    onAnnounce: announce,
    onUseMyLocation: (wpId) => handleGpsStart(wpId),
    onReverseRoute: swapWaypoints,
    onMakeRoundTrip: makeRoundTrip,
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
      downloadGpx(route, getValidWaypoints(), {
        includeTurnWaypoints: true,
        includeTrafficSignals: state.showSignals,
      });
      showToast('GPX with turns & signals downloaded');
    },
    onExportGeoJson: (route) => {
      downloadGeoJson(route, getValidWaypoints(), {
        includeTrafficSignals: state.showSignals,
      });
      showToast('Analyzed GeoJSON downloaded');
    },
    onShare: handleShare,
    onToggleFavorite: handleToggleFavorite,
    onStartNavigation: (route) => startNavigation(route),
    onRetry: () => scheduleRouteCalculation(false),
  });

  applyColorScheme(state.colorScheme, false);
  waypointsPanel.render(state.waypoints, true);
  setActiveTab('overview');
  syncResultsPanel();
  bindEvents();
  bottomSheet?.refresh();
  syncMapInsets();

  if (getValidWaypoints().length >= 2) {
    mapController.setWaypoints(state.waypoints);
    scheduleRouteCalculation(false);
  } else {
    // Load the flagship Eimsbüttel -> Elbphilharmonie Hamburg demo on first visit
    // so riders immediately see cobblestone & traffic-light avoidance in action.
    loadDemoRoute('eimsbuettel-hafencity', true);
  }
  const hash = window.location.hash.toLowerCase();
  if (hash === '#impressum') {
    legalDialog.open('impressum');
  } else if (hash === '#datenschutz') {
    legalDialog.open('datenschutz');
  } else if (hash === '#ki-hinweis' || hash === '#ai') {
    legalDialog.open('ai');
  }
}

bootstrap();
