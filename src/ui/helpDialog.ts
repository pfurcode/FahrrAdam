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
          <div>
            <h2 id="help-dialog-title" class="help-dialog-title">About FahrrAdam &amp; Shortcuts</h2>
            <p class="help-dialog-subtitle">How smooth routing, surface tags, and keyboard controls work</p>
          </div>
          <form method="dialog">
            <button
              type="submit"
              class="btn btn--icon btn--sm"
              aria-label="Close help dialog"
              title="Close (Esc)"
            >
              ✕
            </button>
          </form>
        </header>

        <div class="help-dialog-body">
          <section class="help-section">
            <h3 class="help-section-title">Smoothness Scoring (0–100)</h3>
            <p class="help-text">
              Every route is analyzed segment-by-segment using live OpenStreetMap tags returned by BRouter.
              The score penalizes cobblestones &amp; sett (<em>Kopfsteinpflaster</em>), rough smoothness,
              unpaved gravel/dirt, concrete pavers when avoided, and clustered traffic-light intersections
              (signals within 35 m are grouped into one junction).
            </p>
          </section>

          <section class="help-section">
            <h3 class="help-section-title">OSM Surface Tag Priority</h3>
            <p class="help-text">
              Bike lanes often have smooth asphalt even along cobblestone streets. FahrrAdam evaluates tags in strict priority order:
            </p>
            <ol class="help-priority-list">
              <li><code>cycleway:surface</code> — dedicated cycleway surface overrides the main road</li>
              <li><code>surface</code> — road surface (<code>asphalt</code>, <code>concrete</code>, <code>paving_stones</code>, <code>sett</code>, <code>cobblestone</code>, …)</li>
              <li><code>smoothness</code> — upgrades/downgrades ride feel (e.g. <code>bad</code>, <code>very_bad</code>, <code>horrible</code>)</li>
            </ol>
          </section>

          <section class="help-section">
            <h3 class="help-section-title">Keyboard Shortcuts</h3>
            <dl class="shortcuts-list">
              <div class="shortcut-row">
                <dt><kbd>S</kbd></dt>
                <dd>Swap start &amp; destination</dd>
              </div>
              <div class="shortcut-row">
                <dt><kbd>1</kbd> / <kbd>2</kbd></dt>
                <dd>Switch between FahrrAdam Smooth and Standard Bike</dd>
              </div>
              <div class="shortcut-row">
                <dt><kbd>N</kbd></dt>
                <dd>Start or exit live turn-by-turn navigation mode</dd>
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
                <dd>Close dialog, context menu, or search suggestions</dd>
              </div>
            </dl>
          </section>

          <section class="help-section">
            <h3 class="help-section-title">Map &amp; Elevation Tips</h3>
            <ul class="help-tips-list">
              <li>Click or right-click anywhere on the map to set Start, Via, or Destination.</li>
              <li>Drag <strong>A</strong>, <strong>B</strong>, or via markers to fine-tune your path.</li>
              <li>Click any colored route segment to inspect its raw OSM tags, or click a surface legend item to highlight it on the map.</li>
              <li>Hover or click the elevation profile or any turn-by-turn cue to inspect that exact spot.</li>
              <li>Click <strong>Start Turn-by-Turn Navigation</strong> (or press <kbd>N</kbd>) for full-screen live GPS guidance, voice cues, cobblestone alerts, or an interactive ride preview simulation.</li>
            </ul>
          </section>
        </div>

        <footer class="help-dialog-footer">
          <form method="dialog">
            <button type="submit" class="btn btn--primary">Got it</button>
          </form>
        </footer>
      </div>
    `;

    // Mandatory fallback for browsers without native <dialog closedby="any"> support (e.g. Safari)
    // Uses pointerdown + pointerup bounds checks so dragging text inside the dialog never closes it.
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

  private isInsideDialogContent(clientX: number, clientY: number): boolean {
    const rect = this.dialog.getBoundingClientRect();
    return (
      rect.top <= clientY &&
      clientY <= rect.top + rect.height &&
      rect.left <= clientX &&
      clientX <= rect.left + rect.width
    );
  }

  private handlePointerDown = (event: PointerEvent): void => {
    this.pointerDownOutside =
      event.target === this.dialog &&
      !this.isInsideDialogContent(event.clientX, event.clientY);
  };

  private handlePointerUp = (event: PointerEvent): void => {
    const shouldClose =
      this.pointerDownOutside &&
      event.target === this.dialog &&
      !this.isInsideDialogContent(event.clientX, event.clientY);
    this.pointerDownOutside = false;
    if (shouldClose && this.dialog.open) {
      this.dialog.close();
    }
  };

  private handlePointerReset = (): void => {
    this.pointerDownOutside = false;
  };
}
