import { iconSvg } from './icons';

export class HelpDialog {
  private dialog: HTMLDialogElement;
  private pointerDownOutside = false;

  constructor(host: HTMLElement = document.body) {
    this.dialog = document.createElement('dialog');
    this.dialog.id = 'help-dialog';
    this.dialog.className = 'help-dialog';
    this.dialog.setAttribute('closedby', 'any');
    this.dialog.setAttribute('aria-labelledby', 'help-dialog-title');

    this.dialog.innerHTML = `
      <div class="help-dialog-inner">
        <header class="help-dialog-header">
          <div class="help-dialog-heading">
            <img class="help-brand-icon" src="./icon.svg" alt="" width="28" height="28" />
            <div>
              <h1 id="help-dialog-title" class="help-dialog-title">About FahrrAdam</h1>
              <p class="help-dialog-subtitle">Smoothness scoring, OSM tags &amp; shortcuts</p>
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
              <span>Smoothness Scoring (0–100)</span>
            </h2>
            <p class="help-text">
              Every route is analyzed segment-by-segment using live OpenStreetMap tags returned by BRouter.
              The score penalizes cobblestones &amp; sett (<em>Kopfsteinpflaster</em>), rough smoothness,
              unpaved gravel/dirt, concrete pavers when avoided, and clustered traffic-light intersections
              (signals within 35 m are grouped into one junction).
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
                <span><code>smoothness</code> — refines ride feel (<code>good</code>, <code>bad</code>, <code>very_bad</code>, <code>horrible</code>)</span>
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
                <dd>Swap start &amp; destination</dd>
              </div>
              <div class="shortcut-row">
                <dt><kbd>1</kbd> <span class="shortcut-sep">/</span> <kbd>2</kbd></dt>
                <dd>Switch between Smooth and Standard Bike</dd>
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
              ${iconSvg('bike', 15)}
              <span>Map &amp; Navigation Tips</span>
            </h2>
            <ul class="help-tips-list">
              <li>Tap, right-click, or long-press anywhere on the map to set Start, Via, or Destination.</li>
              <li>Drag <strong>A</strong>, <strong>B</strong>, or via markers to fine-tune your path.</li>
              <li>Tap any colored route segment to inspect raw OSM tags, or tap a surface legend item to jump to those stretches.</li>
              <li>Scrub the elevation profile or tap any turn-by-turn cue to preview that spot on the map.</li>
              <li>Tap <strong>Go</strong> (or press <kbd>N</kbd>) for full-screen GPS guidance, voice cues, cobblestone alerts, or a ride simulation.</li>
            </ul>
          </section>
        </div>

        <footer class="help-dialog-footer">
          <form method="dialog">
            <button type="submit" class="btn btn--primary help-done-btn">Done</button>
          </form>
        </footer>
      </div>
    `;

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
