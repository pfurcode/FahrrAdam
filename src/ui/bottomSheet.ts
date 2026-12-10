/**
 * FahrrAdam — True 3-Detent iOS Bottom Sheet Controller
 *
 * Manages real-time pointer tracking, rubber-band over-drag damping,
 * velocity-aware snapping, and detent cycling ('peek' | 'half' | 'full')
 * on mobile viewports (< 860px). Clears inline transforms on desktop so
 * the sidebar renders as a floating glass panel.
 */

export type SheetDetent = 'peek' | 'half' | 'full';

export interface VisualViewportMetrics {
  /** Visible viewport height in CSS px (area above software keyboard) */
  visibleHeight: number;
  /** Bottom inset in CSS px between layout viewport bottom and visual viewport bottom */
  bottomInset: number;
  /** Visual viewport top offset relative to layout viewport */
  topOffset: number;
  /** True when a software keyboard is open (bottom inset >= 100px) */
  isKeyboardOpen: boolean;
}

const KEYBOARD_INSET_THRESHOLD_PX = 100;

export function computeVisualViewportMetrics(
  layoutHeight: number,
  vv?: Pick<VisualViewport, 'height' | 'offsetTop'> | null,
): VisualViewportMetrics {
  const safeLayout = Number.isFinite(layoutHeight) && layoutHeight > 0 ? layoutHeight : 0;
  if (!vv || !Number.isFinite(vv.height) || vv.height <= 0) {
    return {
      visibleHeight: Math.round(safeLayout),
      bottomInset: 0,
      topOffset: 0,
      isKeyboardOpen: false,
    };
  }

  const topOffset = Math.max(0, Number.isFinite(vv.offsetTop) ? vv.offsetTop : 0);
  const visibleHeight = Math.round(safeLayout > 0 ? Math.min(vv.height, safeLayout) : vv.height);
  const bottomInset = Math.max(0, Math.round(safeLayout - (topOffset + vv.height)));

  return {
    visibleHeight,
    bottomInset,
    topOffset: Math.round(topOffset),
    isKeyboardOpen: bottomInset >= KEYBOARD_INSET_THRESHOLD_PX,
  };
}

export interface BottomSheetOptions {
  sheetEl: HTMLElement;
  dragZoneEls: HTMLElement[];
  handleBtnEl?: HTMLElement | null;
  breakpointPx?: number;
  initialDetent?: SheetDetent;
  onDetentChange?: (detent: SheetDetent, visibleHeightPx: number) => void;
}

const DRAG_THRESHOLD_PX = 6;
const FLICK_VELOCITY_PX_PER_MS = 0.42;
const FAST_FLICK_VELOCITY_PX_PER_MS = 1.05;
const RUBBER_BAND_LIMIT_PX = 64;
const PEEK_CONTENT_FALLBACK_PX = 118;

const DETENT_ORDER: readonly SheetDetent[] = ['peek', 'half', 'full'];

function rubberBand(distance: number, limit: number): number {
  const abs = Math.abs(distance);
  return (abs * limit) / (abs + limit);
}

function isNonDraggableInteractive(target: EventTarget | null, handleBtnEl: HTMLElement | null): boolean {
  if (!(target instanceof Element)) return false;
  if (handleBtnEl && handleBtnEl.contains(target)) return false;
  // Never hijack taps on explicit action buttons, tabs, links, or form fields
  const interactive = target.closest(
    '.sheet-go-btn, .header-actions, .header-icon-btn, [role="tab"], input, select, textarea, a',
  );
  return interactive !== null;
}

export class BottomSheetController {
  private readonly sheetEl: HTMLElement;
  private readonly dragZoneEls: HTMLElement[];
  private readonly handleBtnEl: HTMLElement | null;
  private readonly breakpointPx: number;
  private readonly onDetentChange?: (detent: SheetDetent, visibleHeightPx: number) => void;
  private readonly reducedMotionMedia: MediaQueryList;

  private detent: SheetDetent;
  private keyboardOpen = false;
  private destroyed = false;

  // Active gesture state
  private activePointerId: number | null = null;
  private activeDragEl: HTMLElement | null = null;
  private startClientY = 0;
  private startTranslateY = 0;
  private currentTranslateY = 0;
  private isDragging = false;
  private suppressNextClick = false;

  // Velocity tracking (recent pointer samples)
  private lastClientY = 0;
  private lastTimestamp = 0;
  private velocityY = 0;

  constructor(options: BottomSheetOptions) {
    this.sheetEl = options.sheetEl;
    this.dragZoneEls = options.dragZoneEls;
    this.handleBtnEl = options.handleBtnEl ?? null;
    this.breakpointPx = options.breakpointPx ?? 860;
    this.onDetentChange = options.onDetentChange;
    this.detent = options.initialDetent ?? 'half';
    this.reducedMotionMedia = window.matchMedia('(prefers-reduced-motion: reduce)');

    for (const el of this.dragZoneEls) {
      el.addEventListener('pointerdown', this.handlePointerDown);
      el.addEventListener('pointermove', this.handlePointerMove);
      el.addEventListener('pointerup', this.handlePointerUp);
      el.addEventListener('pointercancel', this.handlePointerCancel);
      el.addEventListener('click', this.handleDragZoneClick, true);
    }

    this.handleBtnEl?.addEventListener('click', this.handleGrabberClick);
    window.addEventListener('resize', this.handleViewportResize);
    window.addEventListener('orientationchange', this.handleViewportResize);
    window.visualViewport?.addEventListener('resize', this.handleViewportResize);
    window.visualViewport?.addEventListener('scroll', this.handleViewportResize);

    // Apply initial detent synchronously without initial jump animation
    this.applyDetent(this.detent, false, true);
  }

  public getDetent(): SheetDetent {
    return this.detent;
  }

  public isMobileViewport(): boolean {
    return window.innerWidth < this.breakpointPx;
  }

  public isKeyboardOpen(): boolean {
    return this.keyboardOpen;
  }

  public setDetent(detent: SheetDetent, animate = true): void {
    if (this.destroyed) return;
    this.applyDetent(detent, animate, false);
  }

  public cycleDetent(): void {
    const idx = DETENT_ORDER.indexOf(this.detent);
    const next = DETENT_ORDER[(idx + 1) % DETENT_ORDER.length];
    this.setDetent(next, true);
  }

  public getVisibleHeightPx(): number {
    if (!this.isMobileViewport()) return 0;
    const heights = this.computeDetentVisibleHeights();
    return heights[this.detent];
  }

  public refresh(): void {
    if (this.destroyed) return;
    this.applyDetent(this.detent, false, false);
  }

  public destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;

    for (const el of this.dragZoneEls) {
      el.removeEventListener('pointerdown', this.handlePointerDown);
      el.removeEventListener('pointermove', this.handlePointerMove);
      el.removeEventListener('pointerup', this.handlePointerUp);
      el.removeEventListener('pointercancel', this.handlePointerCancel);
      el.removeEventListener('click', this.handleDragZoneClick, true);
    }

    this.handleBtnEl?.removeEventListener('click', this.handleGrabberClick);
    window.removeEventListener('resize', this.handleViewportResize);
    window.removeEventListener('orientationchange', this.handleViewportResize);
    window.visualViewport?.removeEventListener('resize', this.handleViewportResize);
    window.visualViewport?.removeEventListener('scroll', this.handleViewportResize);
  }

  private getSafeAreaBottomPx(): number {
    const style = window.getComputedStyle(this.sheetEl);
    const parsed = Number.parseFloat(style.scrollMarginBottom || '0');
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }

  private getViewportMetrics(): VisualViewportMetrics {
    const layoutHeight = window.innerHeight || document.documentElement.clientHeight || 0;
    return computeVisualViewportMetrics(layoutHeight, window.visualViewport);
  }

  private getViewportHeightPx(): number {
    return this.getViewportMetrics().visibleHeight;
  }

  private getSheetHeightPx(): number {
    const metrics = this.getViewportMetrics();
    const vh = metrics.visibleHeight;
    // When the iOS virtual keyboard is open, fill almost the entire visual viewport
    // above the keyboard so address inputs and autocomplete suggestions stay unobstructed.
    const targetFull = metrics.isKeyboardOpen
      ? Math.max(200, Math.round(vh - 8))
      : Math.max(260, Math.round(vh * 0.91));
    this.sheetEl.style.setProperty('--sheet-height', `${targetFull}px`);
    return targetFull;
  }

  private syncKeyboardInset(metrics: VisualViewportMetrics): void {
    this.keyboardOpen = metrics.isKeyboardOpen;
    const insetValue = `${metrics.bottomInset}px`;
    this.sheetEl.style.setProperty('--keyboard-inset', insetValue);
    document.documentElement.style.setProperty('--keyboard-inset', insetValue);
    this.sheetEl.classList.toggle('is-keyboard-open', metrics.isKeyboardOpen);
  }

  private computeDetentVisibleHeights(): Record<SheetDetent, number> {
    const vh = this.getViewportHeightPx();
    const sheetH = this.getSheetHeightPx();
    const safeBottom = this.getSafeAreaBottomPx();

    // Measure actual peek chrome height (grabber + peek hero strip) so Go button never clips
    const handleEl = this.handleBtnEl;
    const peekBarEl = this.sheetEl.querySelector<HTMLElement>('.sheet-peek-bar');
    const measuredChrome =
      (handleEl ? handleEl.offsetHeight : 22) +
      (peekBarEl ? peekBarEl.offsetHeight : 64) +
      18;

    const desiredPeek = Math.max(PEEK_CONTENT_FALLBACK_PX, measuredChrome) + safeBottom;
    const half = Math.round(Math.min(sheetH - 44, Math.max(desiredPeek + 110, vh * 0.56)));
    const peek = Math.round(Math.min(half - 56, desiredPeek));

    return {
      peek: Math.max(106, peek),
      half: Math.max(240, half),
      full: sheetH,
    };
  }

  private computeDetentOffsets(): Record<SheetDetent, number> {
    const sheetH = this.getSheetHeightPx();
    const visible = this.computeDetentVisibleHeights();
    return {
      full: 0,
      half: Math.max(0, Math.round(sheetH - visible.half)),
      peek: Math.max(0, Math.round(sheetH - visible.peek)),
    };
  }

  private applyDetent(detent: SheetDetent, animate: boolean, forceNotify: boolean): void {
    const prev = this.detent;
    this.detent = detent;

    const metrics = this.getViewportMetrics();
    this.syncKeyboardInset(metrics);

    if (!this.isMobileViewport()) {
      this.sheetEl.classList.remove('is-dragging', 'is-no-transition');
      this.sheetEl.style.transform = '';
      this.sheetEl.style.removeProperty('--sheet-height');
      this.sheetEl.style.removeProperty('--sheet-offset-y');
      this.sheetEl.dataset['detent'] = 'desktop';
      this.handleBtnEl?.setAttribute('aria-expanded', 'true');
      if (forceNotify || prev !== detent) {
        this.onDetentChange?.(detent, 0);
      }
      return;
    }

    const offsets = this.computeDetentOffsets();
    const targetY = offsets[detent];
    this.currentTranslateY = targetY;

    const shouldSkipAnim = !animate || this.reducedMotionMedia.matches;
    this.sheetEl.classList.remove('is-dragging');
    this.sheetEl.classList.toggle('is-no-transition', shouldSkipAnim);
    this.sheetEl.dataset['detent'] = detent;
    this.sheetEl.style.setProperty('--sheet-offset-y', `${targetY}px`);
    this.sheetEl.style.transform = `translate3d(0, ${targetY}px, 0)`;

    if (shouldSkipAnim) {
      // Flush layout before re-enabling transitions for future user gestures
      void this.sheetEl.offsetHeight;
      this.sheetEl.classList.remove('is-no-transition');
    }

    if (this.handleBtnEl) {
      this.handleBtnEl.setAttribute('aria-expanded', String(detent !== 'peek'));
      const nextHint =
        detent === 'peek'
          ? 'Expand route drawer to half height'
          : detent === 'half'
            ? 'Expand route drawer to full height'
            : 'Collapse route drawer to compact bar';
      this.handleBtnEl.setAttribute('aria-label', nextHint);
    }

    const visibleHeight = this.computeDetentVisibleHeights()[detent];
    this.onDetentChange?.(detent, visibleHeight);
  }

  private readonly handleViewportResize = (): void => {
    if (this.destroyed || this.isDragging) return;
    this.applyDetent(this.detent, false, true);
  };

  private readonly handlePointerDown = (e: PointerEvent): void => {
    if (this.destroyed || !this.isMobileViewport()) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (isNonDraggableInteractive(e.target, this.handleBtnEl)) return;

    const dragEl = e.currentTarget as HTMLElement;
    this.activePointerId = e.pointerId;
    this.activeDragEl = dragEl;
    this.startClientY = e.clientY;
    this.lastClientY = e.clientY;
    this.lastTimestamp = e.timeStamp || performance.now();
    this.velocityY = 0;
    this.isDragging = false;
    this.suppressNextClick = false;

    const offsets = this.computeDetentOffsets();
    this.startTranslateY = offsets[this.detent];
    this.currentTranslateY = this.startTranslateY;
  };

  private readonly handlePointerMove = (e: PointerEvent): void => {
    if (this.destroyed || this.activePointerId !== e.pointerId) return;
    if (!this.isMobileViewport()) return;

    const deltaY = e.clientY - this.startClientY;

    if (!this.isDragging) {
      if (Math.abs(deltaY) < DRAG_THRESHOLD_PX) return;
      this.isDragging = true;
      this.suppressNextClick = true;
      this.sheetEl.classList.add('is-dragging');
      try {
        this.activeDragEl?.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture is unavailable in synthetic tests
      }
    }

    const now = e.timeStamp || performance.now();
    const dt = Math.max(1, now - this.lastTimestamp);
    const instantVel = (e.clientY - this.lastClientY) / dt;
    // Exponential smoothing prevents noisy single-frame velocity spikes on iOS touch
    this.velocityY = this.velocityY * 0.45 + instantVel * 0.55;
    this.lastClientY = e.clientY;
    this.lastTimestamp = now;

    const offsets = this.computeDetentOffsets();
    const minY = offsets.full;
    const maxY = offsets.peek;
    const rawY = this.startTranslateY + deltaY;

    let dampedY = rawY;
    if (rawY < minY) {
      dampedY = minY - rubberBand(minY - rawY, RUBBER_BAND_LIMIT_PX);
    } else if (rawY > maxY) {
      dampedY = maxY + rubberBand(rawY - maxY, RUBBER_BAND_LIMIT_PX);
    }

    this.currentTranslateY = dampedY;
    this.sheetEl.style.transform = `translate3d(0, ${dampedY.toFixed(1)}px, 0)`;
  };

  private readonly handlePointerUp = (e: PointerEvent): void => {
    if (this.destroyed || this.activePointerId !== e.pointerId) return;

    const wasDragging = this.isDragging;
    const finalY = this.currentTranslateY;
    const velocity = this.velocityY;

    this.releaseGesture(e.pointerId);

    if (!wasDragging) return;

    const target = this.pickTargetDetent(finalY, velocity);
    this.applyDetent(target, true, false);

    // Clear trailing click suppression after current event turn
    window.setTimeout(() => {
      this.suppressNextClick = false;
    }, 60);
  };

  private readonly handlePointerCancel = (e: PointerEvent): void => {
    if (this.destroyed || this.activePointerId !== e.pointerId) return;
    const wasDragging = this.isDragging;
    this.releaseGesture(e.pointerId);
    if (wasDragging) {
      this.applyDetent(this.detent, true, false);
    }
    this.suppressNextClick = false;
  };

  private readonly handleDragZoneClick = (e: MouseEvent): void => {
    if (!this.suppressNextClick) return;
    e.preventDefault();
    e.stopPropagation();
    this.suppressNextClick = false;
  };

  private readonly handleGrabberClick = (): void => {
    if (this.destroyed || !this.isMobileViewport()) return;
    this.cycleDetent();
  };

  private releaseGesture(pointerId: number): void {
    if (this.activeDragEl) {
      try {
        if (this.activeDragEl.hasPointerCapture(pointerId)) {
          this.activeDragEl.releasePointerCapture(pointerId);
        }
      } catch {
        // Ignore
      }
    }
    this.activePointerId = null;
    this.activeDragEl = null;
    this.isDragging = false;
    this.sheetEl.classList.remove('is-dragging');
  }

  private pickTargetDetent(currentY: number, velocityY: number): SheetDetent {
    const offsets = this.computeDetentOffsets();
    const currentIdx = DETENT_ORDER.indexOf(this.detent);

    // Fast flick UP (negative velocity) -> expand sheet
    if (velocityY < -FLICK_VELOCITY_PX_PER_MS) {
      if (velocityY < -FAST_FLICK_VELOCITY_PX_PER_MS) {
        return 'full';
      }
      return DETENT_ORDER[Math.min(DETENT_ORDER.length - 1, currentIdx + 1)];
    }

    // Fast flick DOWN (positive velocity) -> collapse sheet
    if (velocityY > FLICK_VELOCITY_PX_PER_MS) {
      if (velocityY > FAST_FLICK_VELOCITY_PX_PER_MS) {
        return 'peek';
      }
      return DETENT_ORDER[Math.max(0, currentIdx - 1)];
    }

    // Gentle release -> snap to nearest detent
    let bestDetent: SheetDetent = this.detent;
    let bestDist = Number.POSITIVE_INFINITY;
    for (const candidate of DETENT_ORDER) {
      const dist = Math.abs(currentY - offsets[candidate]);
      if (dist < bestDist) {
        bestDist = dist;
        bestDetent = candidate;
      }
    }
    return bestDetent;
  }
}
