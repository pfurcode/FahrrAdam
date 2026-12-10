import { parseCoordinateQuery, searchPlaces } from '../routing/geocoder';
import type { GeocoderResult, LngLat, Waypoint } from '../types';
import { escapeHtml } from '../utils/html';
import { iconSvg } from './icons';

export interface WaypointsPanelCallbacks {
  getCenter: () => LngLat;
  onChange: (waypoints: Waypoint[], shouldRoute: boolean) => void;
  onPickLocation?: (lngLat: LngLat) => void;
  onAnnounce?: (message: string) => void;
  onInputFocus?: (waypointId: string) => void;
  /** Optional: fills Start (or the given waypoint) with current GPS location */
  onUseMyLocation?: (waypointId: string) => void;
  /** Optional: reverses start & destination order (falls back to built-in reverse if omitted) */
  onReverseRoute?: () => void;
  /** Optional: appends start as return destination to create a round-trip loop */
  onMakeRoundTrip?: () => void;
}

interface RowState {
  waypointId: string;
  row: HTMLDivElement;
  rail: HTMLDivElement;
  dot: HTMLSpanElement;
  inputWrap: HTMLDivElement;
  input: HTMLInputElement;
  listbox: HTMLUListElement;
  actionBtn: HTMLButtonElement;
  listboxId: string;
  searchTimer: number | null;
  searchAbort: AbortController | null;
  results: GeocoderResult[];
  activeIndex: number;
}

const MAX_WAYPOINTS = 6;

function normalizeParsedCoordinate(
  parsed: LngLat | GeocoderResult | null,
): GeocoderResult | null {
  if (!parsed) return null;
  if ('label' in parsed && typeof parsed.label === 'string') {
    return { ...parsed, isCoordinate: true };
  }
  return {
    label: `${parsed.lat.toFixed(5)}, ${parsed.lng.toFixed(5)}`,
    sublabel: 'Direct coordinates',
    lng: parsed.lng,
    lat: parsed.lat,
    isCoordinate: true,
  };
}

export class WaypointsPanel {
  private container: HTMLElement;
  private callbacks: WaypointsPanelCallbacks;
  private waypoints: Waypoint[] = [];
  private rows = new Map<string, RowState>();
  private quickBar: HTMLDivElement | null = null;
  private quickRoundTripBtn: HTMLButtonElement | null = null;

  constructor(container: HTMLElement, callbacks: WaypointsPanelCallbacks) {
    this.container = container;
    this.callbacks = callbacks;
  }

  public render(waypoints: Waypoint[], forceSync = false): void {
    this.waypoints = waypoints;
    const activeIds = new Set(waypoints.map((w) => w.id));

    // Clean up removed waypoint rows and cancel any in-flight geocoding
    for (const [id, rowState] of this.rows.entries()) {
      if (!activeIds.has(id)) {
        this.cancelSearch(rowState);
        rowState.row.remove();
        this.rows.delete(id);
      }
    }

    waypoints.forEach((wp, idx) => {
      let rowState = this.rows.get(wp.id);
      if (!rowState) {
        rowState = this.createRow(wp.id);
        this.rows.set(wp.id, rowState);
      }

      const isStart = idx === 0;
      const isEnd = idx === waypoints.length - 1;
      const dotClass = isStart
        ? 'wp-dot--start'
        : isEnd
          ? 'wp-dot--end'
          : 'wp-dot--via';
      const placeholder = isStart
        ? 'Start — search or tap map'
        : isEnd
          ? 'Destination — search or tap map'
          : `Via stop ${idx}`;

      rowState.row.classList.toggle('is-first', isStart);
      rowState.row.classList.toggle('is-last', isEnd);
      rowState.dot.className = `wp-dot ${dotClass}`;
      rowState.input.placeholder = placeholder;
      rowState.input.setAttribute('aria-label', placeholder);
      rowState.listbox.setAttribute('aria-label', `${placeholder} suggestions`);

      if (forceSync) {
        this.cancelSearch(rowState);
        this.closeListbox(rowState, true);
      }

      // Focus-preserving: never overwrite active user typing unless explicitly forced
      if (
        (forceSync || document.activeElement !== rowState.input) &&
        rowState.input.value !== wp.label
      ) {
        rowState.input.value = wp.label;
      }

      if (isStart && this.callbacks.onUseMyLocation) {
        rowState.actionBtn.innerHTML = iconSvg('locate', 15);
        rowState.actionBtn.title = 'Use my current location as start';
        rowState.actionBtn.setAttribute('aria-label', 'Use my current location as start');
        rowState.actionBtn.dataset['action'] = 'locate';
        rowState.actionBtn.className = 'wp-action-btn wp-action-btn--locate';
        rowState.actionBtn.hidden = false;
        rowState.actionBtn.tabIndex = 0;
      } else if (!isStart && !isEnd) {
        rowState.actionBtn.innerHTML = iconSvg('close', 14);
        rowState.actionBtn.title = 'Remove via point';
        rowState.actionBtn.setAttribute('aria-label', `Remove via point ${idx}`);
        rowState.actionBtn.dataset['action'] = 'remove';
        rowState.actionBtn.className = 'wp-action-btn wp-action-btn--remove';
        rowState.actionBtn.hidden = false;
        rowState.actionBtn.tabIndex = 0;
      } else if (isEnd && waypoints.length < MAX_WAYPOINTS) {
        rowState.actionBtn.innerHTML = iconSvg('plus', 15);
        rowState.actionBtn.title = 'Add intermediate via point';
        rowState.actionBtn.setAttribute('aria-label', 'Add intermediate via point');
        rowState.actionBtn.dataset['action'] = 'add';
        rowState.actionBtn.className = 'wp-action-btn wp-action-btn--add';
        rowState.actionBtn.hidden = false;
        rowState.actionBtn.tabIndex = 0;
      } else {
        rowState.actionBtn.innerHTML = '';
        rowState.actionBtn.title = '';
        rowState.actionBtn.removeAttribute('aria-label');
        rowState.actionBtn.dataset['action'] = 'none';
        rowState.actionBtn.className = 'wp-action-btn';
        rowState.actionBtn.hidden = true;
        rowState.actionBtn.tabIndex = -1;
      }

      // Preserve DOM order without detaching already-ordered nodes (keeps focus intact)
      const currentChildAtIdx = this.container.children[idx];
      if (currentChildAtIdx !== rowState.row) {
        this.container.insertBefore(rowState.row, currentChildAtIdx ?? null);
      }
    });

    this.syncQuickActionsBar();
  }

  public focusWaypoint(waypointId: string): void {
    const rowState = this.rows.get(waypointId);
    rowState?.input.focus();
  }

  public ensureInputVisible(waypointId?: string): void {
    let rowState: RowState | undefined;
    if (waypointId) {
      rowState = this.rows.get(waypointId);
    } else {
      for (const candidate of this.rows.values()) {
        if (document.activeElement === candidate.input) {
          rowState = candidate;
          break;
        }
      }
    }
    if (!rowState) return;
    if (typeof rowState.row.scrollIntoView === 'function') {
      rowState.row.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }
  }

  public destroy(): void {
    for (const rowState of this.rows.values()) {
      this.cancelSearch(rowState);
    }
    this.rows.clear();
    this.quickBar = null;
    this.quickRoundTripBtn = null;
    this.container.innerHTML = '';
  }

  private ensureQuickActionsBar(): void {
    if (this.quickBar) return;

    const bar = document.createElement('div');
    bar.className = 'quick-route-actions';
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', 'Quick route actions');
    bar.hidden = true;

    const roundTripBtn = document.createElement('button');
    roundTripBtn.type = 'button';
    roundTripBtn.className = 'quick-action-chip';
    roundTripBtn.innerHTML = `${iconSvg('repeat', 14)}<span>Round Trip</span>`;
    roundTripBtn.title = 'Return back to start as a round-trip loop';
    roundTripBtn.addEventListener('click', () => {
      this.callbacks.onMakeRoundTrip?.();
    });

    bar.append(roundTripBtn);
    this.container.append(bar);

    this.quickBar = bar;
    this.quickRoundTripBtn = roundTripBtn;
  }

  private syncQuickActionsBar(): void {
    const validWaypoints = this.waypoints.filter(
      (w) => Number.isFinite(w.lng) && Number.isFinite(w.lat),
    );
    const hasTwoValid = validWaypoints.length >= 2;
    const first = validWaypoints[0];
    const last = validWaypoints[validWaypoints.length - 1];
    const isAlreadyLoop =
      hasTwoValid &&
      Math.abs(first.lng - last.lng) < 1e-5 &&
      Math.abs(first.lat - last.lat) < 1e-5;

    const showRoundTrip =
      Boolean(this.callbacks.onMakeRoundTrip) &&
      hasTwoValid &&
      !isAlreadyLoop &&
      this.waypoints.length < MAX_WAYPOINTS;

    if (!showRoundTrip) {
      if (this.quickBar) {
        this.quickBar.hidden = true;
      }
      return;
    }

    this.ensureQuickActionsBar();
    if (!this.quickBar || !this.quickRoundTripBtn) {
      return;
    }

    this.quickRoundTripBtn.hidden = false;
    this.quickBar.hidden = false;

    // Keep quick action bar pinned after all waypoint rows
    if (this.container.lastElementChild !== this.quickBar) {
      this.container.append(this.quickBar);
    }
  }

  private createRow(waypointId: string): RowState {
    const row = document.createElement('div');
    row.className = 'waypoint-row';
    row.dataset['waypointId'] = waypointId;

    const rail = document.createElement('div');
    rail.className = 'wp-rail';
    rail.setAttribute('aria-hidden', 'true');

    const dot = document.createElement('span');
    dot.className = 'wp-dot';
    rail.append(dot);

    const inputWrap = document.createElement('div');
    inputWrap.className = 'wp-input-wrap';

    const listboxId = `wp-listbox-${waypointId.replace(/[^a-zA-Z0-9_-]/g, '')}`;

    const input = document.createElement('input');
    input.type = 'search';
    input.className = 'wp-input';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.enterKeyHint = 'search';
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-haspopup', 'listbox');
    input.setAttribute('aria-expanded', 'false');
    input.setAttribute('aria-controls', listboxId);

    const listbox = document.createElement('ul');
    listbox.id = listboxId;
    listbox.className = 'wp-suggestions';
    listbox.setAttribute('role', 'listbox');
    listbox.hidden = true;

    const actionBtn = document.createElement('button');
    actionBtn.type = 'button';
    actionBtn.className = 'wp-action-btn';

    const rowState: RowState = {
      waypointId,
      row,
      rail,
      dot,
      inputWrap,
      input,
      listbox,
      actionBtn,
      listboxId,
      searchTimer: null,
      searchAbort: null,
      results: [],
      activeIndex: -1,
    };

    input.addEventListener('focus', () => {
      this.callbacks.onInputFocus?.(rowState.waypointId);
    });

    input.addEventListener('input', () => {
      const idx = this.waypoints.findIndex((w) => w.id === rowState.waypointId);
      if (idx === -1) return;
      const wp = this.waypoints[idx];
      wp.label = input.value;

      this.cancelSearch(rowState);

      const query = input.value.trim();

      // Only clear existing coordinates & wipe/recalc route when the field is actually emptied;
      // typing a replacement search preserves the current route until a suggestion/coordinate is chosen.
      if (query === '') {
        this.closeListbox(rowState, true);
        if (Number.isFinite(wp.lng) || Number.isFinite(wp.lat)) {
          wp.lng = Number.NaN;
          wp.lat = Number.NaN;
          this.callbacks.onChange(this.waypoints, true);
        }
        return;
      }

      if (query.length < 2) {
        this.closeListbox(rowState, true);
        return;
      }

      // Direct coordinate paste resolves synchronously without waiting for debounce
      const directCoord = normalizeParsedCoordinate(parseCoordinateQuery(query));
      if (directCoord) {
        rowState.results = [directCoord];
        this.renderListbox(rowState);
        this.setActiveOption(rowState, 0);
        return;
      }

      rowState.searchTimer = window.setTimeout(() => {
        void this.runSearch(rowState, query);
      }, 240);
    });

    input.addEventListener('keydown', (e) => {
      const hasResults = rowState.results.length > 0;
      const isOpen = !rowState.listbox.hidden && hasResults;

      if (e.key === 'ArrowDown') {
        if (!hasResults) return;
        e.preventDefault();
        if (!isOpen) {
          this.openListbox(rowState, 0);
        } else {
          const next = (rowState.activeIndex + 1) % rowState.results.length;
          this.setActiveOption(rowState, next);
        }
        return;
      }

      if (e.key === 'ArrowUp') {
        if (!isOpen) return;
        e.preventDefault();
        const prev =
          rowState.activeIndex <= 0
            ? rowState.results.length - 1
            : rowState.activeIndex - 1;
        this.setActiveOption(rowState, prev);
        return;
      }

      if (e.key === 'Enter') {
        if (isOpen) {
          e.preventDefault();
          const chosen = rowState.results[rowState.activeIndex >= 0 ? rowState.activeIndex : 0];
          if (chosen) {
            this.selectResult(rowState, chosen);
          }
          return;
        }

        // Allow immediate Enter resolution for pasted coordinates even before debounce fires
        const directCoord = normalizeParsedCoordinate(parseCoordinateQuery(input.value));
        if (directCoord) {
          e.preventDefault();
          this.selectResult(rowState, directCoord);
        }
        return;
      }

      if (e.key === 'Escape') {
        if (!isOpen) return;
        e.preventDefault();
        e.stopPropagation();
        this.closeListbox(rowState, false);
        return;
      }

      if (e.key === 'Tab') {
        this.closeListbox(rowState, false);
      }
    });

    inputWrap.addEventListener('focusout', (e) => {
      const nextTarget = e.relatedTarget as Node | null;
      if (nextTarget && inputWrap.contains(nextTarget)) return;
      this.closeListbox(rowState, false);
    });

    actionBtn.addEventListener('click', () => {
      const action = actionBtn.dataset['action'];
      const idx = this.waypoints.findIndex((w) => w.id === rowState.waypointId);
      if (idx === -1) return;

      if (action === 'locate') {
        this.callbacks.onUseMyLocation?.(rowState.waypointId);
      } else if (action === 'remove') {
        this.waypoints.splice(idx, 1);
        this.render(this.waypoints);
        this.callbacks.onChange(this.waypoints, true);
      } else if (action === 'add' && this.waypoints.length < MAX_WAYPOINTS) {
        const newId = `wp-via-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
        this.waypoints.splice(this.waypoints.length - 1, 0, {
          id: newId,
          lng: Number.NaN,
          lat: Number.NaN,
          label: '',
        });
        this.render(this.waypoints);
        this.callbacks.onChange(this.waypoints, false);
        this.focusWaypoint(newId);
      }
    });

    inputWrap.append(input, listbox);
    row.append(rail, inputWrap, actionBtn);
    return rowState;
  }

  private async runSearch(rowState: RowState, query: string): Promise<void> {
    const controller = new AbortController();
    rowState.searchAbort = controller;

    try {
      const results = await searchPlaces(
        query,
        this.callbacks.getCenter(),
        controller.signal,
      );
      if (controller.signal.aborted) return;

      rowState.results = results;
      this.renderListbox(rowState);

      if (results.length > 0) {
        this.callbacks.onAnnounce?.(
          `${results.length} location suggestion${results.length === 1 ? '' : 's'} available. Use arrow keys to navigate.`,
        );
      }
    } catch {
      // Ignore aborted or transient geocoder errors
    } finally {
      if (rowState.searchAbort === controller) {
        rowState.searchAbort = null;
      }
    }
  }

  private renderListbox(rowState: RowState): void {
    rowState.listbox.innerHTML = '';
    rowState.activeIndex = -1;
    rowState.input.removeAttribute('aria-activedescendant');

    if (rowState.results.length === 0) {
      rowState.listbox.hidden = true;
      rowState.row.classList.remove('is-suggestions-open');
      rowState.input.setAttribute('aria-expanded', 'false');
      return;
    }

    rowState.results.forEach((result, i) => {
      const li = document.createElement('li');
      li.id = `${rowState.listboxId}-opt-${i}`;
      li.className = 'wp-suggestion-item';
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', 'false');

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.tabIndex = -1;
      btn.className = 'wp-suggestion-btn';

      const leadIcon = iconSvg(
        result.isCoordinate ? 'locate' : 'pin',
        15,
        'wp-suggestion-icon',
      );
      const coordBadge = result.isCoordinate
        ? '<span class="wp-coord-badge">Coords</span>'
        : '';

      btn.innerHTML = `
        <span class="wp-suggestion-lead" aria-hidden="true">${leadIcon}</span>
        <span class="wp-suggestion-copy">
          <span class="wp-suggestion-primary">${escapeHtml(result.label)}${coordBadge}</span>
          ${result.sublabel ? `<span class="wp-suggestion-sub">${escapeHtml(result.sublabel)}</span>` : ''}
        </span>
      `;

      // Prevent input blur before click fires while keeping click accessible for pointer & AT
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
      });
      btn.addEventListener('click', () => {
        this.selectResult(rowState, result);
      });
      btn.addEventListener('mouseenter', () => {
        this.setActiveOption(rowState, i);
      });

      li.append(btn);
      rowState.listbox.append(li);
    });

    rowState.listbox.hidden = false;
    rowState.row.classList.add('is-suggestions-open');
    rowState.input.setAttribute('aria-expanded', 'true');
    if (document.activeElement === rowState.input) {
      this.ensureInputVisible(rowState.waypointId);
    }
  }

  private openListbox(rowState: RowState, initialIndex: number): void {
    if (rowState.results.length === 0) return;
    rowState.listbox.hidden = false;
    rowState.row.classList.add('is-suggestions-open');
    rowState.input.setAttribute('aria-expanded', 'true');
    this.setActiveOption(rowState, initialIndex);
  }

  private setActiveOption(rowState: RowState, index: number): void {
    const items = rowState.listbox.querySelectorAll<HTMLLIElement>('[role="option"]');
    if (index < 0 || index >= items.length) {
      rowState.activeIndex = -1;
      rowState.input.removeAttribute('aria-activedescendant');
      items.forEach((item) => {
        item.setAttribute('aria-selected', 'false');
        item.querySelector('.wp-suggestion-btn')?.classList.remove('is-active');
      });
      return;
    }

    rowState.activeIndex = index;
    items.forEach((item, i) => {
      const isActive = i === index;
      item.setAttribute('aria-selected', String(isActive));
      item.querySelector('.wp-suggestion-btn')?.classList.toggle('is-active', isActive);
    });

    const activeItem = items[index];
    rowState.input.setAttribute('aria-activedescendant', activeItem.id);
    activeItem.scrollIntoView({ block: 'nearest' });
  }

  private closeListbox(rowState: RowState, clearResults: boolean): void {
    rowState.listbox.hidden = true;
    rowState.row.classList.remove('is-suggestions-open');
    rowState.input.setAttribute('aria-expanded', 'false');
    rowState.input.removeAttribute('aria-activedescendant');
    rowState.activeIndex = -1;
    if (clearResults) {
      rowState.results = [];
      rowState.listbox.innerHTML = '';
    }
  }

  private selectResult(rowState: RowState, picked: GeocoderResult): void {
    const idx = this.waypoints.findIndex((w) => w.id === rowState.waypointId);
    if (idx === -1) return;

    this.cancelSearch(rowState);
    this.closeListbox(rowState, true);

    const formattedLabel = picked.isCoordinate
      ? picked.label
      : picked.sublabel
        ? `${picked.label}, ${picked.sublabel.split(',')[0]}`
        : picked.label;

    this.waypoints[idx] = {
      id: rowState.waypointId,
      lng: picked.lng,
      lat: picked.lat,
      label: formattedLabel,
    };

    rowState.input.value = formattedLabel;
    rowState.input.blur();
    this.callbacks.onPickLocation?.({ lng: picked.lng, lat: picked.lat });
    this.callbacks.onChange(this.waypoints, true);
  }

  private cancelSearch(rowState: RowState): void {
    if (rowState.searchTimer !== null) {
      window.clearTimeout(rowState.searchTimer);
      rowState.searchTimer = null;
    }
    if (rowState.searchAbort) {
      rowState.searchAbort.abort();
      rowState.searchAbort = null;
    }
  }
}
