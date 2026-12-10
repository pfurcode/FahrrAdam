import type { NavigationSnapshot } from './types';

const PRE_TURN_MAX_METERS = 210;
const PRE_TURN_MIN_METERS = 70;
const IMMEDIATE_TURN_MAX_METERS = 55;
const NOW_TURN_MAX_METERS = 20;
const SURFACE_WARN_MAX_METERS = 120;
const OFF_ROUTE_THROTTLE_MS = 15_000;

/**
 * Formats a distance in meters into natural spoken English:
 * - under 200 m: rounded to nearest 10 m
 * - 200 m..999 m: rounded to nearest 50 m
 * - 1000 m+: rounded to nearest 0.1 km
 */
export function formatSpokenDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters <= 0) {
    return '0 meters';
  }

  if (meters < 200) {
    const rounded = Math.max(10, Math.round(meters / 10) * 10);
    return `${rounded} meters`;
  }

  if (meters < 1000) {
    const rounded = Math.round(meters / 50) * 50;
    if (rounded >= 1000) {
      return '1 kilometer';
    }
    return `${rounded} meters`;
  }

  const km = Math.round((meters / 1000) * 10) / 10;
  if (km === 1) {
    return '1 kilometer';
  }
  return `${Number.isInteger(km) ? km.toFixed(0) : km.toFixed(1)} kilometers`;
}

function cleanCueText(text: string): string {
  return text.trim().replace(/\.+$/, '');
}

/**
 * Pure deduplicating scheduler that turns NavigationSnapshots into spoken phrases.
 */
export class VoiceAnnouncementScheduler {
  private announcedArrival = false;
  private wasOffRoute = false;
  private lastOffRouteAnnouncedAtMs: number | null = null;
  private readonly announcedPreTurnCues = new Set<number>();
  private readonly announcedImmediateCues = new Set<number>();
  private readonly announcedSurfaceKeys = new Set<string>();

  evaluate(snapshot: NavigationSnapshot, nowMs = Date.now()): string | null {
    // 1. Arrival (announced once)
    if (snapshot.arrived) {
      this.wasOffRoute = false;
      if (!this.announcedArrival) {
        this.announcedArrival = true;
        return 'You have arrived at your destination.';
      }
      return null;
    }

    // 2. Off-route & rejoin transitions
    if (snapshot.offRoute) {
      if (!this.wasOffRoute) {
        this.wasOffRoute = true;
        const canAnnounce =
          this.lastOffRouteAnnouncedAtMs === null ||
          nowMs - this.lastOffRouteAnnouncedAtMs >= OFF_ROUTE_THROTTLE_MS;
        if (canAnnounce) {
          this.lastOffRouteAnnouncedAtMs = nowMs;
          return 'Off route. Follow the line to rejoin, or recalculate.';
        }
      }
      return null;
    }

    if (this.wasOffRoute) {
      this.wasOffRoute = false;
      return 'Back on route.';
    }

    // 3. Turn announcements (pre-turn and immediate)
    const cue = snapshot.currentCue;
    const cueIndex = snapshot.currentCueIndex;
    const distToTurn = snapshot.distanceToNextTurnMeters;

    if (cue && cue.maneuver !== 'arrive') {
      const text = cleanCueText(cue.text);

      if (
        distToTurn <= IMMEDIATE_TURN_MAX_METERS &&
        !this.announcedImmediateCues.has(cueIndex)
      ) {
        this.announcedImmediateCues.add(cueIndex);
        this.announcedPreTurnCues.add(cueIndex);
        if (distToTurn <= NOW_TURN_MAX_METERS) {
          return `Now, ${text}.`;
        }
        return `In ${formatSpokenDistance(distToTurn)}, ${text}.`;
      }

      if (
        distToTurn <= PRE_TURN_MAX_METERS &&
        distToTurn > PRE_TURN_MIN_METERS &&
        !this.announcedPreTurnCues.has(cueIndex)
      ) {
        this.announcedPreTurnCues.add(cueIndex);
        return `In ${formatSpokenDistance(distToTurn)}, ${text}.`;
      }
    }

    // 4. Upcoming rough surface warning (cobblestone / unpaved)
    const alert = snapshot.upcomingSurfaceAlert;
    if (
      alert &&
      (alert.category === 'cobblestone' || alert.category === 'unpaved') &&
      alert.distanceMeters <= SURFACE_WARN_MAX_METERS
    ) {
      const segStartBucket =
        Math.round(
          (snapshot.distanceAlongRouteMeters + alert.distanceMeters) / 10,
        ) * 10;
      const surfaceKey = `${alert.category}:${segStartBucket}`;

      if (!this.announcedSurfaceKeys.has(surfaceKey)) {
        this.announcedSurfaceKeys.add(surfaceKey);
        const spokenDist = formatSpokenDistance(alert.distanceMeters);
        if (alert.category === 'cobblestone') {
          return `Heads up: cobblestones ahead in ${spokenDist}.`;
        }
        return `Unpaved path ahead in ${spokenDist}.`;
      }
    }

    return null;
  }

  reset(): void {
    this.announcedArrival = false;
    this.wasOffRoute = false;
    this.lastOffRouteAnnouncedAtMs = null;
    this.announcedPreTurnCues.clear();
    this.announcedImmediateCues.clear();
    this.announcedSurfaceKeys.clear();
  }
}

export interface VoiceGuideOptions {
  enabled?: boolean;
  lang?: string;
  rate?: number;
}

function getSpeechSynthesis(): SpeechSynthesis | null {
  if (
    typeof window === 'undefined' ||
    !('speechSynthesis' in window) ||
    !window.speechSynthesis
  ) {
    return null;
  }
  return window.speechSynthesis;
}

/**
 * Browser SpeechSynthesis wrapper paired with VoiceAnnouncementScheduler.
 */
export class VoiceGuide {
  private readonly scheduler = new VoiceAnnouncementScheduler();
  private enabled: boolean;
  private readonly lang: string;
  private readonly rate: number;

  constructor(options?: VoiceGuideOptions) {
    this.enabled = options?.enabled ?? true;
    this.lang = options?.lang ?? 'en-US';
    this.rate = options?.rate ?? 1.0;
  }

  isSupported(): boolean {
    return (
      getSpeechSynthesis() !== null &&
      typeof SpeechSynthesisUtterance !== 'undefined'
    );
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.cancelSpeech();
    }
  }

  processSnapshot(snapshot: NavigationSnapshot): string | null {
    const phrase = this.scheduler.evaluate(snapshot);
    if (phrase && this.enabled) {
      this.speakNow(phrase);
    }
    return phrase;
  }

  speakNow(text: string): void {
    const trimmed = text.trim();
    if (!trimmed || !this.isSupported()) return;

    const synth = getSpeechSynthesis();
    if (!synth) return;

    try {
      synth.cancel();
      const utterance = new SpeechSynthesisUtterance(trimmed);
      utterance.lang = this.lang;
      utterance.rate = this.rate;
      synth.speak(utterance);
    } catch {
      // Ignore browser autoplay / speech synthesis errors
    }
  }

  reset(): void {
    this.scheduler.reset();
    this.cancelSpeech();
  }

  destroy(): void {
    this.reset();
  }

  private cancelSpeech(): void {
    const synth = getSpeechSynthesis();
    if (!synth) return;
    try {
      synth.cancel();
    } catch {
      // Ignore
    }
  }
}

interface WakeLockSentinelLike {
  readonly released?: boolean;
  release(): Promise<void>;
  addEventListener?(type: 'release', listener: () => void): void;
  removeEventListener?(type: 'release', listener: () => void): void;
}

interface NavigatorWithWakeLock {
  wakeLock?: {
    request(type: 'screen'): Promise<WakeLockSentinelLike>;
  };
}

/**
 * Safely manages Screen Wake Lock API with automatic re-acquire on tab visibility return.
 */
export class WakeLockManager {
  private desiredActive = false;
  private sentinel: WakeLockSentinelLike | null = null;
  private listeningVisibility = false;

  async acquire(): Promise<boolean> {
    this.desiredActive = true;
    this.attachVisibilityListener();
    return this.requestSentinel();
  }

  async release(): Promise<void> {
    this.desiredActive = false;
    this.detachVisibilityListener();

    const current = this.sentinel;
    this.sentinel = null;
    if (current) {
      current.removeEventListener?.('release', this.handleSentinelRelease);
      try {
        await current.release();
      } catch {
        // Ignore already-released sentinel errors
      }
    }
  }

  isActive(): boolean {
    return this.sentinel !== null && !this.sentinel.released;
  }

  destroy(): void {
    void this.release();
  }

  private async requestSentinel(): Promise<boolean> {
    if (typeof navigator === 'undefined') return false;
    const wakeLock = (navigator as unknown as NavigatorWithWakeLock).wakeLock;
    if (!wakeLock || typeof wakeLock.request !== 'function') {
      return false;
    }

    if (this.isActive()) {
      return true;
    }

    try {
      const sentinel = await wakeLock.request('screen');
      if (!this.desiredActive) {
        try {
          await sentinel.release();
        } catch {
          // Ignore
        }
        return false;
      }
      this.sentinel = sentinel;
      sentinel.addEventListener?.('release', this.handleSentinelRelease);
      return true;
    } catch {
      return false;
    }
  }

  private readonly handleSentinelRelease = (): void => {
    this.sentinel = null;
  };

  private readonly handleVisibilityChange = (): void => {
    if (
      this.desiredActive &&
      typeof document !== 'undefined' &&
      document.visibilityState === 'visible' &&
      !this.isActive()
    ) {
      void this.requestSentinel();
    }
  };

  private attachVisibilityListener(): void {
    if (this.listeningVisibility || typeof document === 'undefined') return;
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    this.listeningVisibility = true;
  }

  private detachVisibilityListener(): void {
    if (!this.listeningVisibility || typeof document === 'undefined') return;
    document.removeEventListener(
      'visibilitychange',
      this.handleVisibilityChange,
    );
    this.listeningVisibility = false;
  }
}
