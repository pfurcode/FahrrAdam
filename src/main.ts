import './styles/main.css';
import { HAMBURG_CENTER, HAMBURG_DEMO_ROUTES } from './data/hamburgPresets';
import { MapController, type BasemapMode } from './map/mapController';
import { calculateRouteComparison } from './routing/brouterClient';
import { reverseGeocode, searchPlaces } from './routing/geocoder';
import { downloadGpx } from './routing/gpxExport';
import { computeProfileWeights, DEFAULT_PREFS } from './routing/profileBuilder';
import type {
  AnalyzedRoute,
  GeocoderResult,
  LngLat,
  RouteComparison,
  RoutingPrefs,
  SurfaceCategory,
  Waypoint,
} from './types';
import { decodeStateFromUrl, encodeStateToUrl } from './ui/urlState';

// Conditional polyfill for <input type="checkbox" switch> per Modern Web Guidance
if (!('switch' in HTMLInputElement.prototype)) {
  void import('input-switch-polyfill');
}

interface AppState {
  waypoints: Waypoint[];
  prefs: RoutingPrefs;
  comparison: RouteComparison | null;
  activeRouteId: 'smooth' | 'standard';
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
let routeAbortController: AbortController | null = null;
let routeDebounceTimer: number | null = null;

function formatDistance(meters: number): string {
  if (meters >= 1000) return `${(meters / 1000).toFixed(2)} km`;
  return `${Math.round(meters)} m`;
}

function formatDuration(seconds: number): string {
  const mins = Math.max(1, Math.round(seconds / 60));
  if (mins >= 60) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return `${h}h ${m}m`;
  }
  return `${mins} min`;
}

function escapeHtml(str: string): string {
  return str
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function getValidWaypoints(): Waypoint[] {
  return state.waypoints.filter(
    (w) => Number.isFinite(w.lng) && Number.isFinite(w.lat),
  );
}

function syncSliderVars(slider: HTMLInputElement): void {
  slider.style.setProperty('--attr-min', slider.min || '0');
  slider.style.setProperty('--attr-max', slider.max || '100');
  slider.style.setProperty('--control-value', slider.value);
}

function renderShell(): void {
  const app = document.getElementById('app');
  if (!app) return;

  app.innerHTML = `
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

        <header class="sidebar-header">
          <div class="brand-group">
            <img class="brand-logo" src="${import.meta.env.BASE_URL}icon.svg" alt="" width="34" height="34" />
            <div>
              <h1 class="brand-title">FahrrAdam</h1>
              <p class="brand-subtitle">Smooth bike routing · Hamburg &amp; beyond</p>
            </div>
          </div>
          <button
            type="button"
            class="btn btn--sm"
            id="btn-clear"
            title="Clear current route"
          >
            Clear
          </button>
        </header>

        <div class="sidebar-scroll">
          <!-- Waypoints -->
          <section class="panel-card" aria-label="Route waypoints">
            <div class="section-heading">
              <h2 class="section-title">Route</h2>
              <div class="waypoint-actions">
                <button type="button" class="btn btn--sm" id="btn-gps-start" title="Use my current GPS location as start">
                  My GPS
                </button>
                <button type="button" class="btn btn--sm" id="btn-swap" title="Swap start and destination">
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
                    data-demo-id="${demo.id}"
                    title="${escapeHtml(demo.subtitle)}"
                  >
                    ${escapeHtml(demo.name)}
                  </button>
                `,
              ).join('')}
            </div>
          </section>

          <!-- Smoothness & Flow Controls -->
          <section class="panel-card" aria-label="Smooth ride preferences">
            <div class="section-heading">
              <h2 class="section-title">Ride Preferences</h2>
              <button type="button" class="btn btn--sm" id="btn-reset-prefs">Reset</button>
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
          </section>

          <!-- Results & Comparison -->
          <section class="panel-card" id="results-panel" aria-live="polite" aria-label="Route analysis and comparison">
            <div class="status-banner">
              Pick a Hamburg demo above, search any address worldwide, or tap the map to place Start &amp; Destination.
            </div>
          </section>

          <p class="attribution-note">
            Powered by <a href="https://www.openstreetmap.org/" target="_blank" rel="noreferrer">OpenStreetMap</a>,
            <a href="https://brouter.de/" target="_blank" rel="noreferrer">BRouter</a> &amp;
            <a href="https://photon.komoot.io/" target="_blank" rel="noreferrer">Photon</a>.
          </p>
        </div>
      </aside>

      <main class="map-stage" aria-label="Interactive bicycle map">
        <div id="map"></div>

        <div class="map-floating-top">
          <button
            type="button"
            class="map-pill"
            id="btn-basemap"
            aria-pressed="false"
            title="Switch between clean map and CyclOSM bike map"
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
            id="btn-follow-gps"
            aria-pressed="false"
            title="Track live GPS location on the map"
          >
            📍 Live GPS
          </button>
        </div>

        <div class="map-hint-toast" id="map-toast">
          Tap map to set Start &amp; Destination · Tap any route segment to inspect OSM surface tags
        </div>
      </main>
    </div>
  `;
}

function renderWaypoints(): void {
  const list = document.getElementById('waypoint-list');
  if (!list) return;

  list.innerHTML = '';

  state.waypoints.forEach((wp, idx) => {
    const isStart = idx === 0;
    const isEnd = idx === state.waypoints.length - 1;
    const dotClass = isStart
      ? 'wp-dot--start'
      : isEnd
        ? 'wp-dot--end'
        : 'wp-dot--via';
    const placeholder = isStart
      ? 'Start (search or tap map)'
      : isEnd
        ? 'Destination (search or tap map)'
        : `Via point ${idx}`;

    const row = document.createElement('div');
    row.className = 'waypoint-row';

    const dot = document.createElement('span');
    dot.className = `wp-dot ${dotClass}`;
    dot.setAttribute('aria-hidden', 'true');

    const inputWrap = document.createElement('div');
    inputWrap.className = 'wp-input-wrap';

    const input = document.createElement('input');
    input.type = 'search';
    input.className = 'wp-input';
    input.placeholder = placeholder;
    input.value = wp.label;
    input.autocomplete = 'off';
    input.setAttribute('aria-label', placeholder);

    const suggestionsList = document.createElement('ul');
    suggestionsList.className = 'wp-suggestions';
    suggestionsList.hidden = true;

    let searchAbort: AbortController | null = null;
    let searchTimer: number | null = null;

    input.addEventListener('input', () => {
      wp.label = input.value;
      if (searchTimer) window.clearTimeout(searchTimer);
      searchAbort?.abort();

      if (input.value.trim().length < 2) {
        suggestionsList.hidden = true;
        suggestionsList.innerHTML = '';
        return;
      }

      searchTimer = window.setTimeout(async () => {
        searchAbort = new AbortController();
        try {
          const results = await searchPlaces(
            input.value,
            mapController.getCenter(),
            searchAbort.signal,
          );
          renderSuggestions(suggestionsList, results, (picked) => {
            state.waypoints[idx] = {
              id: wp.id,
              lng: picked.lng,
              lat: picked.lat,
              label: picked.sublabel
                ? `${picked.label}, ${picked.sublabel.split(',')[0]}`
                : picked.label,
            };
            suggestionsList.hidden = true;
            renderWaypoints();
            mapController.setWaypoints(getValidWaypoints());
            mapController.flyTo({ lng: picked.lng, lat: picked.lat }, 14);
            scheduleRouteCalculation(false);
          });
        } catch {
          // Ignore aborted requests
        }
      }, 240);
    });

    input.addEventListener('blur', () => {
      window.setTimeout(() => {
        suggestionsList.hidden = true;
      }, 180);
    });

    inputWrap.append(input, suggestionsList);

    const actionBtn = document.createElement('button');
    actionBtn.type = 'button';
    actionBtn.className = 'btn btn--icon btn--sm';

    if (!isStart && !isEnd) {
      actionBtn.textContent = '✕';
      actionBtn.title = 'Remove via point';
      actionBtn.setAttribute('aria-label', 'Remove via point');
      actionBtn.addEventListener('click', () => {
        state.waypoints.splice(idx, 1);
        renderWaypoints();
        mapController.setWaypoints(getValidWaypoints());
        scheduleRouteCalculation(false);
      });
    } else if (isEnd && state.waypoints.length < 6) {
      actionBtn.textContent = '+';
      actionBtn.title = 'Add intermediate via point';
      actionBtn.setAttribute('aria-label', 'Add via point');
      actionBtn.addEventListener('click', () => {
        state.waypoints.splice(state.waypoints.length - 1, 0, {
          id: `wp-via-${Date.now()}`,
          lng: Number.NaN,
          lat: Number.NaN,
          label: '',
        });
        renderWaypoints();
      });
    } else {
      actionBtn.style.visibility = 'hidden';
      actionBtn.tabIndex = -1;
    }

    row.append(dot, inputWrap, actionBtn);
    list.append(row);
  });
}

function renderSuggestions(
  container: HTMLUListElement,
  results: GeocoderResult[],
  onSelect: (result: GeocoderResult) => void,
): void {
  container.innerHTML = '';
  if (results.length === 0) {
    container.hidden = true;
    return;
  }

  for (const r of results) {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'wp-suggestion-btn';
    btn.innerHTML = `
      <span class="wp-suggestion-primary">${escapeHtml(r.label)}</span>
      ${r.sublabel ? `<span class="wp-suggestion-sub">${escapeHtml(r.sublabel)}</span>` : ''}
    `;
    btn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      onSelect(r);
    });
    li.append(btn);
    container.append(li);
  }
  container.hidden = false;
}

function updatePreferenceLabels(): void {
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
  if (paversToggle) paversToggle.checked = state.prefs.avoidPavingStones;
  if (quietToggle) quietToggle.checked = state.prefs.preferQuietStreets;
}

function buildSavingsText(smooth: AnalyzedRoute, standard: AnalyzedRoute): string {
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
  if (savedPavers > 50 && state.prefs.avoidPavingStones) {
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

function renderResults(): void {
  const panel = document.getElementById('results-panel');
  if (!panel) return;

  if (state.loading) {
    panel.innerHTML = `
      <div class="status-banner">
        <span class="spinner" aria-hidden="true"></span>
        <span>Calculating smooth route &amp; comparing against standard bike routing…</span>
      </div>
    `;
    return;
  }

  if (state.error) {
    panel.innerHTML = `
      <div class="status-banner status-banner--error">
        <span>⚠️ ${escapeHtml(state.error)}</span>
      </div>
    `;
    return;
  }

  if (!state.comparison) {
    panel.innerHTML = `
      <div class="status-banner">
        Pick a Hamburg demo above, search any address worldwide, or tap the map to place Start &amp; Destination.
      </div>
    `;
    return;
  }

  const { smooth, standard } = state.comparison;
  const active = state.activeRouteId === 'smooth' ? smooth : standard;
  const total = Math.max(1, active.distanceMeters);

  const categories: Array<{
    key: SurfaceCategory;
    label: string;
    swatch: string;
  }> = [
    { key: 'smooth', label: 'Smooth asphalt/concrete', swatch: 'var(--surface-smooth)' },
    { key: 'paving_stones', label: 'Paving stones', swatch: 'var(--surface-pavers)' },
    { key: 'cobblestone', label: 'Cobblestone / rough', swatch: 'var(--surface-cobble)' },
    { key: 'unpaved', label: 'Unpaved / gravel', swatch: 'var(--surface-unpaved)' },
    { key: 'unknown', label: 'Untagged in OSM', swatch: 'var(--surface-unknown)' },
  ];

  const cobbleClass =
    active.surfaceStats.cobblestone < 25
      ? 'stat-value--good'
      : active.surfaceStats.cobblestone < 200
        ? 'stat-value--warn'
        : 'stat-value--bad';

  const scoreClass =
    active.smoothnessScore >= 75
      ? 'stat-value--good'
      : active.smoothnessScore >= 55
        ? 'stat-value--warn'
        : 'stat-value--bad';

  panel.innerHTML = `
    <div class="section-heading">
      <h2 class="section-title">Route Comparison</h2>
      <span class="control-value">Score ${active.smoothnessScore}/100</span>
    </div>

    <div class="savings-banner">${escapeHtml(buildSavingsText(smooth, standard))}</div>

    <div class="route-tabs" role="group" aria-label="Choose route to inspect">
      <button
        type="button"
        class="route-tab"
        id="tab-smooth"
        aria-pressed="${state.activeRouteId === 'smooth'}"
      >
        <span class="route-tab-name">FahrrAdam Smooth</span>
        <span class="route-tab-metric">${formatDistance(smooth.distanceMeters)} · ${formatDuration(smooth.durationSeconds)}</span>
        <span class="route-tab-sub">${Math.round(smooth.surfaceStats.cobblestone)} m cobble · ${smooth.trafficLightJunctions.length} lights</span>
      </button>

      <button
        type="button"
        class="route-tab"
        id="tab-standard"
        aria-pressed="${state.activeRouteId === 'standard'}"
      >
        <span class="route-tab-name">Standard Bike</span>
        <span class="route-tab-metric">${formatDistance(standard.distanceMeters)} · ${formatDuration(standard.durationSeconds)}</span>
        <span class="route-tab-sub">${Math.round(standard.surfaceStats.cobblestone)} m cobble · ${standard.trafficLightJunctions.length} lights</span>
      </button>
    </div>

    <div class="stats-grid">
      <div class="stat-box">
        <span class="stat-label">Cobblestone</span>
        <span class="stat-value ${cobbleClass}">${formatDistance(active.surfaceStats.cobblestone)}</span>
      </div>
      <div class="stat-box">
        <span class="stat-label">Traffic lights</span>
        <span class="stat-value">${active.trafficLightJunctions.length}</span>
      </div>
      <div class="stat-box">
        <span class="stat-label">Smooth score</span>
        <span class="stat-value ${scoreClass}">${active.smoothnessScore}/100</span>
      </div>
    </div>

    <div class="surface-bar" role="img" aria-label="Surface quality distribution">
      ${categories
        .map((c) => {
          const pct = (active.surfaceStats[c.key] / total) * 100;
          if (pct <= 0.1) return '';
          return `<span class="surface-bar-seg--${c.key}" style="width:${pct.toFixed(2)}%" title="${c.label}: ${formatDistance(active.surfaceStats[c.key])}"></span>`;
        })
        .join('')}
    </div>

    <div class="surface-legend">
      ${categories
        .filter((c) => active.surfaceStats[c.key] > 0 || c.key === 'smooth' || c.key === 'cobblestone')
        .map((c) => {
          const meters = active.surfaceStats[c.key];
          const pct = Math.round((meters / total) * 100);
          return `
            <div class="legend-item">
              <span class="legend-left">
                <span class="legend-swatch" style="background:${c.swatch}"></span>
                <span>${c.label}</span>
              </span>
              <span class="legend-val">${formatDistance(meters)} (${pct}%)</span>
            </div>
          `;
        })
        .join('')}
    </div>

    <div class="export-row">
      <button type="button" class="btn btn--primary" id="btn-export-gpx">
        ⬇ Export GPX for Bike Nav
      </button>
      <button type="button" class="btn" id="btn-share" title="Copy shareable route link">
        🔗 Share
      </button>
    </div>
  `;

  document.getElementById('tab-smooth')?.addEventListener('click', () => {
    state.activeRouteId = 'smooth';
    if (state.comparison) {
      mapController.renderComparison(state.comparison, 'smooth', false);
    }
    renderResults();
  });

  document.getElementById('tab-standard')?.addEventListener('click', () => {
    state.activeRouteId = 'standard';
    if (state.comparison) {
      mapController.renderComparison(state.comparison, 'standard', false);
    }
    renderResults();
  });

  document.getElementById('btn-export-gpx')?.addEventListener('click', () => {
    downloadGpx(active, getValidWaypoints());
    showToast('GPX downloaded — open in OsmAnd, Komoot, or Organic Maps!');
  });

  document.getElementById('btn-share')?.addEventListener('click', async () => {
    const shareUrl = encodeStateToUrl(getValidWaypoints(), state.prefs);
    try {
      await navigator.clipboard.writeText(shareUrl);
      showToast('Shareable route link copied to clipboard!');
    } catch {
      window.history.replaceState({}, '', shareUrl);
      showToast('URL updated — copy from your address bar!');
    }
  });
}

function showToast(message: string): void {
  const toast = document.getElementById('map-toast');
  if (toast) toast.textContent = message;
}

function scheduleRouteCalculation(debounced = true): void {
  const valid = getValidWaypoints();
  if (valid.length < 2) {
    state.comparison = null;
    state.error = null;
    mapController.clearRoutes();
    renderResults();
    return;
  }

  if (routeDebounceTimer) window.clearTimeout(routeDebounceTimer);
  routeDebounceTimer = window.setTimeout(
    () => {
      void runRouteCalculation(valid);
    },
    debounced ? 320 : 20,
  );
}

async function runRouteCalculation(waypoints: Waypoint[]): Promise<void> {
  routeAbortController?.abort();
  routeAbortController = new AbortController();
  const { signal } = routeAbortController;

  state.loading = true;
  state.error = null;
  renderResults();

  try {
    const comparison = await calculateRouteComparison(waypoints, state.prefs, signal);
    if (signal.aborted) return;

    state.comparison = comparison;
    state.loading = false;
    mapController.renderComparison(comparison, state.activeRouteId, true);
    renderResults();

    const shareUrl = encodeStateToUrl(waypoints, state.prefs);
    window.history.replaceState({}, '', shareUrl);
    showToast('Tap any colored route segment to inspect OSM surface tags · Drag A/B pins to adjust');
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') return;
    state.loading = false;
    state.error =
      err instanceof Error ? err.message : 'Could not calculate route from BRouter.';
    renderResults();
  }
}

async function handleMapClick(lngLat: LngLat): Promise<void> {
  const emptyIdx = state.waypoints.findIndex(
    (w) => !Number.isFinite(w.lng) || !Number.isFinite(w.lat),
  );

  let targetIdx: number;
  if (emptyIdx !== -1) {
    targetIdx = emptyIdx;
  } else {
    // Replace destination if both start & end are already set
    targetIdx = state.waypoints.length - 1;
  }

  const placeholderLabel = `${lngLat.lat.toFixed(4)}, ${lngLat.lng.toFixed(4)}`;
  state.waypoints[targetIdx] = {
    id: state.waypoints[targetIdx].id,
    lng: lngLat.lng,
    lat: lngLat.lat,
    label: placeholderLabel,
  };

  renderWaypoints();
  mapController.setWaypoints(getValidWaypoints());
  scheduleRouteCalculation(false);

  const resolvedLabel = await reverseGeocode(lngLat.lng, lngLat.lat);
  if (
    state.waypoints[targetIdx] &&
    state.waypoints[targetIdx].lng === lngLat.lng &&
    state.waypoints[targetIdx].lat === lngLat.lat
  ) {
    state.waypoints[targetIdx].label = resolvedLabel;
    renderWaypoints();
  }
}

async function handleWaypointDrag(waypointId: string, lngLat: LngLat): Promise<void> {
  const target = state.waypoints.find((w) => w.id === waypointId);
  if (!target) return;

  target.lng = lngLat.lng;
  target.lat = lngLat.lat;
  target.label = `${lngLat.lat.toFixed(4)}, ${lngLat.lng.toFixed(4)}`;

  renderWaypoints();
  scheduleRouteCalculation(false);

  const resolvedLabel = await reverseGeocode(lngLat.lng, lngLat.lat);
  if (target.lng === lngLat.lng && target.lat === lngLat.lat) {
    target.label = resolvedLabel;
    renderWaypoints();
  }
}

function loadDemoRoute(demoId: string): void {
  const demo = HAMBURG_DEMO_ROUTES.find((d) => d.id === demoId);
  if (!demo) return;

  state.waypoints = [
    { id: 'wp-start', ...demo.from },
    { id: 'wp-end', ...demo.to },
  ];
  state.activeRouteId = 'smooth';
  renderWaypoints();
  mapController.setWaypoints(getValidWaypoints());
  scheduleRouteCalculation(false);
}

function toggleGpsFollow(): void {
  const btn = document.getElementById('btn-follow-gps');
  if (state.gpsWatchId !== null) {
    navigator.geolocation.clearWatch(state.gpsWatchId);
    state.gpsWatchId = null;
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
      showToast(`GPS unavailable: ${err.message}`);
      btn?.setAttribute('aria-pressed', 'false');
      state.gpsWatchId = null;
    },
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 },
  );
}

function bindEvents(): void {
  const sliderCobble = document.getElementById('slider-cobble') as HTMLInputElement;
  const sliderLights = document.getElementById('slider-lights') as HTMLInputElement;
  const togglePavers = document.getElementById('toggle-pavers') as HTMLInputElement;
  const toggleQuiet = document.getElementById('toggle-quiet') as HTMLInputElement;

  sliderCobble.addEventListener('input', () => {
    state.prefs.cobblestoneAversion = Number(sliderCobble.value);
    updatePreferenceLabels();
    scheduleRouteCalculation(true);
  });

  sliderLights.addEventListener('input', () => {
    state.prefs.trafficLightAversion = Number(sliderLights.value);
    updatePreferenceLabels();
    scheduleRouteCalculation(true);
  });

  togglePavers.addEventListener('change', () => {
    state.prefs.avoidPavingStones = togglePavers.checked;
    scheduleRouteCalculation(false);
  });

  toggleQuiet.addEventListener('change', () => {
    state.prefs.preferQuietStreets = toggleQuiet.checked;
    scheduleRouteCalculation(false);
  });

  document.getElementById('btn-reset-prefs')?.addEventListener('click', () => {
    state.prefs = { ...DEFAULT_PREFS };
    updatePreferenceLabels();
    scheduleRouteCalculation(false);
  });

  document.getElementById('btn-swap')?.addEventListener('click', () => {
    state.waypoints.reverse();
    renderWaypoints();
    mapController.setWaypoints(getValidWaypoints());
    scheduleRouteCalculation(false);
  });

  document.getElementById('btn-clear')?.addEventListener('click', () => {
    routeAbortController?.abort();
    state.waypoints = [
      { id: 'wp-start', lng: Number.NaN, lat: Number.NaN, label: '' },
      { id: 'wp-end', lng: Number.NaN, lat: Number.NaN, label: '' },
    ];
    state.comparison = null;
    state.error = null;
    state.loading = false;
    renderWaypoints();
    mapController.setWaypoints([]);
    mapController.clearRoutes();
    renderResults();
    window.history.replaceState({}, '', window.location.pathname);
    showToast('Route cleared — tap map to set new Start & Destination');
  });

  document.getElementById('btn-gps-start')?.addEventListener('click', () => {
    if (!('geolocation' in navigator)) {
      showToast('Geolocation not available in this browser.');
      return;
    }
    showToast('Locating your GPS position…');
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lngLat = { lng: pos.coords.longitude, lat: pos.coords.latitude };
        const label = await reverseGeocode(lngLat.lng, lngLat.lat);
        state.waypoints[0] = { id: 'wp-start', ...lngLat, label };
        renderWaypoints();
        mapController.setWaypoints(getValidWaypoints());
        mapController.setGpsLocation(lngLat, true);
        scheduleRouteCalculation(false);
      },
      (err) => showToast(`Could not get GPS: ${err.message}`),
      { enableHighAccuracy: true, timeout: 10000 },
    );
  });

  document.querySelectorAll<HTMLButtonElement>('[data-demo-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset['demoId'];
      if (id) loadDemoRoute(id);
    });
  });

  const btnBasemap = document.getElementById('btn-basemap');
  btnBasemap?.addEventListener('click', () => {
    state.basemap = state.basemap === 'clean' ? 'cyclosm' : 'clean';
    mapController.setBasemapMode(state.basemap);
    btnBasemap.setAttribute('aria-pressed', String(state.basemap === 'cyclosm'));
  });

  const btnSignals = document.getElementById('btn-signals');
  btnSignals?.addEventListener('click', () => {
    state.showSignals = !state.showSignals;
    mapController.setShowSignals(state.showSignals);
    btnSignals.setAttribute('aria-pressed', String(state.showSignals));
  });

  document.getElementById('btn-follow-gps')?.addEventListener('click', toggleGpsFollow);

  // Mobile bottom sheet collapse/expand
  const sidebar = document.getElementById('sidebar');
  const sheetToggle = document.getElementById('sheet-toggle');
  sheetToggle?.addEventListener('click', () => {
    state.sheetCollapsed = !state.sheetCollapsed;
    sidebar?.classList.toggle('is-collapsed', state.sheetCollapsed);
    sheetToggle.setAttribute('aria-expanded', String(!state.sheetCollapsed));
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
  }

  renderShell();
  updatePreferenceLabels();

  const mapEl = document.getElementById('map');
  if (!mapEl) throw new Error('Map container missing.');

  const initialCenter =
    getValidWaypoints()[0]
      ? { lng: getValidWaypoints()[0].lng, lat: getValidWaypoints()[0].lat }
      : HAMBURG_CENTER;

  mapController = new MapController(mapEl, initialCenter, {
    onMapClick: (lngLat) => void handleMapClick(lngLat),
    onWaypointDrag: (idx, lngLat) => void handleWaypointDrag(idx, lngLat),
  });

  renderWaypoints();
  bindEvents();

  if (getValidWaypoints().length >= 2) {
    mapController.setWaypoints(getValidWaypoints());
    scheduleRouteCalculation(false);
  } else {
    // Load the flagship Eimsbüttel -> Elbphilharmonie Hamburg demo on first visit
    // so Adam immediately sees cobblestone & traffic-light avoidance in action!
    loadDemoRoute('eimsbuettel-hafencity');
  }
}

bootstrap();
