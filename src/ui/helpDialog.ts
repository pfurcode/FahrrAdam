import { iconSvg } from './icons';
import type { LegalSection } from './legalDialog';

export interface HelpDialogOptions {
  onOpenLegal?: (section: LegalSection) => void;
}

export class HelpDialog {
  private dialog: HTMLDialogElement;
  private pointerDownOutside = false;

  constructor(host: HTMLElement = document.body, options: HelpDialogOptions = {}) {
    this.dialog = document.createElement('dialog');
    this.dialog.id = 'help-dialog';
    this.dialog.className = 'help-dialog';
    this.dialog.setAttribute('closedby', 'any');
    this.dialog.setAttribute('aria-labelledby', 'help-dialog-title');

    this.dialog.innerHTML = `
      <div class="help-dialog-inner">
        <header class="help-dialog-header">
          <div class="help-dialog-heading">
            <img class="help-brand-icon" src="./icon.svg?v=2" alt="" width="28" height="28" />
            <div>
              <h1 id="help-dialog-title" class="help-dialog-title">About Fahrr<span class="brand-accent">Adam</span></h1>
              <p class="help-dialog-subtitle">Bike &amp; walk routing, nearby signals &amp; shortcuts</p>
            </div>
          </div>
          <form method="dialog">
            <button
              type="submit"
              class="btn btn--icon help-close-btn"
              aria-label="Close help dialog"
              title="Close (Esc)"
              autofocus
            >
              ${iconSvg('close', 16)}
            </button>
          </form>
        </header>

        <div class="help-dialog-body">
          <section class="help-card">
            <h2 class="help-section-title">
              ${iconSvg('gauge', 15)}
              <span>Bike &amp; Pedestrian Scoring (0–100)</span>
            </h2>
            <p class="help-text">
              Switch effortlessly between <strong>Bike</strong> and <strong>Walk</strong> modes. Every route is
              analyzed segment-by-segment using live OpenStreetMap tags returned by BRouter—scoring smoothness
              and walkability by penalizing cobblestones &amp; sett (<em>Kopfsteinpflaster</em>), rough surfaces,
              unpaved tracks, concrete pavers when avoided, and signalized intersections.
            </p>
          </section>

          <section class="help-card">
            <h2 class="help-section-title">
              ${iconSvg('radar', 15)}
              <span>Nearby OSM Traffic Light Detection</span>
            </h2>
            <p class="help-text">
              Dedicated bike paths and sidewalks often run parallel to the main road where OpenStreetMap places
              <code>highway=traffic_signals</code> nodes. FahrrAdam combines direct on-route signal nodes with a
              <strong>nearby OSM proximity check</strong> and clusters junctions within 35&nbsp;m—marking
              proximity-detected lights with an amber ring on the map and an <em>incl. +N nearby</em> badge.
            </p>
          </section>

          <section class="help-card">
            <h2 class="help-section-title">
              ${iconSvg('layers', 15)}
              <span>OSM Surface Tag Priority</span>
            </h2>
            <p class="help-text">
              Bike lanes often have smooth asphalt even along cobblestone streets. FahrrAdam evaluates tags in strict priority order:
            </p>
            <ol class="help-priority-list">
              <li>
                <span class="help-priority-num" aria-hidden="true">1</span>
                <span><code>cycleway:surface</code> — dedicated cycleway surface overrides the main road</span>
              </li>
              <li>
                <span class="help-priority-num" aria-hidden="true">2</span>
                <span><code>surface</code> — road surface (<code>asphalt</code>, <code>concrete</code>, <code>paving_stones</code>, <code>sett</code>, <code>cobblestone</code>)</span>
              </li>
              <li>
                <span class="help-priority-num" aria-hidden="true">3</span>
                <span><code>smoothness</code> — refines ride &amp; walk feel (<code>good</code>, <code>bad</code>, <code>very_bad</code>, <code>horrible</code>)</span>
              </li>
            </ol>
          </section>

          <section class="help-card">
            <h2 class="help-section-title">
              ${iconSvg('sliders', 15)}
              <span>Keyboard Shortcuts</span>
            </h2>
            <dl class="shortcuts-list">
              <div class="shortcut-row">
                <dt><kbd>S</kbd></dt>
                <dd>Swap / reverse start &amp; destination</dd>
              </div>
              <div class="shortcut-row">
                <dt><kbd>1</kbd> <span class="shortcut-sep">/</span> <kbd>2</kbd></dt>
                <dd>Switch between Smooth and Standard route</dd>
              </div>
              <div class="shortcut-row">
                <dt><kbd>N</kbd></dt>
                <dd>Start or exit live turn-by-turn navigation</dd>
              </div>
              <div class="shortcut-row">
                <dt><kbd>F</kbd></dt>
                <dd>Fit active routes into map view</dd>
              </div>
              <div class="shortcut-row">
                <dt><kbd>B</kbd></dt>
                <dd>Toggle CyclOSM bicycle basemap layer</dd>
              </div>
              <div class="shortcut-row">
                <dt><kbd>?</kbd></dt>
                <dd>Open this guide &amp; shortcuts reference</dd>
              </div>
              <div class="shortcut-row">
                <dt><kbd>Esc</kbd></dt>
                <dd>Close dialog, menu, or exit navigation</dd>
              </div>
            </dl>
          </section>

          <section class="help-card">
            <h2 class="help-section-title">
              ${iconSvg('navigation', 15)}
              <span>On-Bike Navigation &amp; Planning Tips</span>
            </h2>
            <ul class="help-tips-list">
              <li>Use <strong>From GPS</strong>, <strong>Reverse</strong>, and <strong>Round Trip</strong> chips in the Route tab for one-tap planning on the go.</li>
              <li>Tap, right-click, or long-press anywhere on the map to set Start, Via, or Destination, or drag markers to fine-tune.</li>
              <li>Tap any colored route segment or traffic-light marker to inspect OSM tags and proximity offsets.</li>
              <li>Tap <strong>Start Ride</strong> / <strong>Start Walk</strong> (or press <kbd>N</kbd>) for full-screen GPS turn-by-turn guidance, voice cues, cobblestone alerts, screen wake lock, or a live simulation.</li>
              <li>Switch between <strong>System</strong>, <strong>Light</strong>, and <strong>Dark</strong> appearance in the Ride Feel tab for bright-sunlight or night-ride legibility.</li>
            </ul>
          </section>

          <section class="help-card legal-card--ai">
            <h2 class="help-section-title">
              ${iconSvg('code', 15)}
              <span>AI Disclosure &amp; German Legal Notice</span>
            </h2>
            <p class="help-text">
              This website and its source code were created with the assistance of Artificial Intelligence
              (AI-assisted software development) under human review.
            </p>
            <div class="help-legal-actions">
              <button type="button" class="btn btn--sm btn--pill" data-open-legal="impressum">Impressum (§ 5 DDG)</button>
              <button type="button" class="btn btn--sm btn--pill" data-open-legal="datenschutz">Datenschutz</button>
              <button type="button" class="btn btn--sm btn--pill" data-open-legal="ai">KI-Hinweis</button>
            </div>
          </section>
        </div>

        <footer class="help-dialog-footer">
          <form method="dialog">
            <button type="submit" class="btn btn--primary help-done-btn">Done</button>
          </form>
        </footer>
      </div>
    `;

    this.dialog.querySelectorAll<HTMLButtonElement>('[data-open-legal]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const section = (btn.dataset['openLegal'] ?? 'impressum') as LegalSection;
        this.close();
        options.onOpenLegal?.(section);
      });
    });

    // Fallback for browsers without native <dialog closedby="any"> support (e.g. Safari).
    // Checks pointer coordinates on both pointerdown and pointerup so text-selection drags never dismiss.
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      this.dialog.addEventListener('pointerdown', this.handlePointerDown);
      this.dialog.addEventListener('pointerup', this.handlePointerUp);
      this.dialog.addEventListener('pointercancel', this.handlePointerReset);
      this.dialog.addEventListener('close', this.handlePointerReset);
    }

    host.append(this.dialog);
  }

  public open(): void {
    if (!this.dialog.open) {
      this.dialog.showModal();
    }
  }

  public close(): void {
    if (this.dialog.open) {
      this.dialog.close();
    }
  }

  public isOpen(): boolean {
    return this.dialog.open;
  }

  public destroy(): void {
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      this.dialog.removeEventListener('pointerdown', this.handlePointerDown);
      this.dialog.removeEventListener('pointerup', this.handlePointerUp);
      this.dialog.removeEventListener('pointercancel', this.handlePointerReset);
      this.dialog.removeEventListener('close', this.handlePointerReset);
    }
    this.dialog.remove();
  }

  private isOutsideDialogContent(clientX: number, clientY: number): boolean {
    const rect = this.dialog.getBoundingClientRect();
    return (
      clientX < rect.left ||
      clientX > rect.right ||
      clientY < rect.top ||
      clientY > rect.bottom
    );
  }

  private handlePointerDown = (event: PointerEvent): void => {
    this.pointerDownOutside = this.isOutsideDialogContent(event.clientX, event.clientY);
  };

  private handlePointerUp = (event: PointerEvent): void => {
    const shouldClose =
      this.pointerDownOutside && this.isOutsideDialogContent(event.clientX, event.clientY);
    this.pointerDownOutside = false;
    if (shouldClose && this.dialog.open) {
      this.dialog.close();
    }
  };

  private handlePointerReset = (): void => {
    this.pointerDownOutside = false;
  };
}
