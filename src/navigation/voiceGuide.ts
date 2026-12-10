import type { TravelMode } from '../types';
import type { NavigationSnapshot } from './types';

interface VoiceModeThresholds {
  preTurnMaxMeters: number;
  preTurnMinMeters: number;
  immediateTurnMaxMeters: number;
  nowTurnMaxMeters: number;
  surfaceWarnMaxMeters: number;
  trafficLightWarnMaxMeters: number;
}

const VOICE_MODE_THRESHOLDS: Record<TravelMode, VoiceModeThresholds> = {
  bike: {
    preTurnMaxMeters: 210,
    preTurnMinMeters: 70,
    immediateTurnMaxMeters: 55,
    nowTurnMaxMeters: 20,
    surfaceWarnMaxMeters: 120,
    trafficLightWarnMaxMeters: 110,
  },
  walk: {
    preTurnMaxMeters: 95,
    preTurnMinMeters: 35,
    immediateTurnMaxMeters: 25,
    nowTurnMaxMeters: 10,
    surfaceWarnMaxMeters: 60,
    trafficLightWarnMaxMeters: 55,
  },
};

const OFF_ROUTE_THROTTLE_MS = 15_000;
const TRAFFIC_LIGHT_THROTTLE_MS = 18_000;

export type AnnouncementKind =
  | 'arrival'
  | 'off-route'
  | 'rejoin'
  | 'turn-immediate'
  | 'turn-pre'
  | 'surface'
  | 'traffic-light';

export interface VoiceAnnouncementEvent {
  phrase: string;
  kind: AnnouncementKind;
}

const HAPTIC_PATTERNS: Record<AnnouncementKind, number | number[]> = {
  arrival: [50, 40, 90],
  'off-route': [65, 50, 65],
  rejoin: 25,
  'turn-immediate': [40, 35, 40],
  'turn-pre': 30,
  surface: 25,
  'traffic-light': 20,
};

/**
 * Safely triggers a subtle haptic vibration pattern via the Web Vibration API.
 * Never throws in unsupported browsers, Node, or Vitest environments.
 */
export function triggerHaptic(pattern: number | number[]): boolean {
  if (typeof navigator === 'undefined') return false;
  const vibrate = (navigator as { vibrate?: (p: number | number[]) => boolean })
    .vibrate;
  if (typeof vibrate !== 'function') return false;
  try {
    return Boolean(vibrate.call(navigator, pattern));
  } catch {
    return false;
  }
}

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
  private lastTrafficLightAnnouncedAtMs: number | null = null;
  private readonly announcedPreTurnCues = new Set<number>();
  private readonly announcedImmediateCues = new Set<number>();
  private readonly announcedSurfaceKeys = new Set<string>();
  private readonly announcedTrafficLightKeys = new Set<number>();

  evaluate(snapshot: NavigationSnapshot, nowMs = Date.now()): string | null {
    return this.evaluateWithEvent(snapshot, nowMs)?.phrase ?? null;
  }

  evaluateWithEvent(
    snapshot: NavigationSnapshot,
    nowMs = Date.now(),
  ): VoiceAnnouncementEvent | null {
    const mode: TravelMode = snapshot.travelMode ?? 'bike';
    const thresholds = VOICE_MODE_THRESHOLDS[mode];

    // 1. Arrival (announced once)
    if (snapshot.arrived) {
      this.wasOffRoute = false;
      if (!this.announcedArrival) {
        this.announcedArrival = true;
        return {
          phrase: 'You have arrived at your destination.',
          kind: 'arrival',
        };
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
          return {
            phrase: 'Off route. Follow the line to rejoin, or recalculate.',
            kind: 'off-route',
          };
        }
      }
      return null;
    }

    if (this.wasOffRoute) {
      this.wasOffRoute = false;
      return {
        phrase: 'Back on route.',
        kind: 'rejoin',
      };
    }

    // 3. Turn announcements (mode-aware pre-turn and immediate)
    const cue = snapshot.currentCue;
    const cueIndex = snapshot.currentCueIndex;
    const distToTurn = snapshot.distanceToNextTurnMeters;

    if (cue && cue.maneuver !== 'arrive') {
      const text = cleanCueText(cue.text);

      if (
        distToTurn <= thresholds.immediateTurnMaxMeters &&
        !this.announcedImmediateCues.has(cueIndex)
      ) {
        this.announcedImmediateCues.add(cueIndex);
        this.announcedPreTurnCues.add(cueIndex);
        if (distToTurn <= thresholds.nowTurnMaxMeters) {
          return {
            phrase: `Now, ${text}.`,
            kind: 'turn-immediate',
          };
        }
        return {
          phrase: `In ${formatSpokenDistance(distToTurn)}, ${text}.`,
          kind: 'turn-immediate',
        };
      }

      if (
        distToTurn <= thresholds.preTurnMaxMeters &&
        distToTurn > thresholds.preTurnMinMeters &&
        !this.announcedPreTurnCues.has(cueIndex)
      ) {
        this.announcedPreTurnCues.add(cueIndex);
        return {
          phrase: `In ${formatSpokenDistance(distToTurn)}, ${text}.`,
          kind: 'turn-pre',
        };
      }
    }

    // 4. Upcoming rough surface warning (cobblestone / unpaved)
    const alert = snapshot.upcomingSurfaceAlert;
    if (
      alert &&
      (alert.category === 'cobblestone' || alert.category === 'unpaved') &&
      alert.distanceMeters <= thresholds.surfaceWarnMaxMeters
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
          return {
            phrase: `Heads up: cobblestones ahead in ${spokenDist}.`,
            kind: 'surface',
          };
        }
        return {
          phrase: `Unpaved path ahead in ${spokenDist}.`,
          kind: 'surface',
        };
      }
    }

    // 5. Upcoming traffic light warning (deduplicated per junction & throttled)
    const signalDist = snapshot.upcomingTrafficLightMeters;
    if (
      signalDist !== null &&
      signalDist > 0 &&
      signalDist <= thresholds.trafficLightWarnMaxMeters
    ) {
      const signalBucket =
        Math.round((snapshot.distanceAlongRouteMeters + signalDist) / 20) * 20;
      const canAnnounceSignal =
        !this.announcedTrafficLightKeys.has(signalBucket) &&
        (this.lastTrafficLightAnnouncedAtMs === null ||
          nowMs - this.lastTrafficLightAnnouncedAtMs >=
            TRAFFIC_LIGHT_THROTTLE_MS);

      if (canAnnounceSignal) {
        this.announcedTrafficLightKeys.add(signalBucket);
        this.lastTrafficLightAnnouncedAtMs = nowMs;
        return {
          phrase: `Traffic light ahead in ${formatSpokenDistance(signalDist)}.`,
          kind: 'traffic-light',
        };
      }
    }

    return null;
  }

  reset(): void {
    this.announcedArrival = false;
    this.wasOffRoute = false;
    this.lastOffRouteAnnouncedAtMs = null;
    this.lastTrafficLightAnnouncedAtMs = null;
    this.announcedPreTurnCues.clear();
    this.announcedImmediateCues.clear();
    this.announcedSurfaceKeys.clear();
    this.announcedTrafficLightKeys.clear();
  }
}

export interface VoiceGuideOptions {
  enabled?: boolean;
  hapticsEnabled?: boolean;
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
  private hapticsEnabled: boolean;
  private readonly lang: string;
  private readonly rate: number;

  constructor(options?: VoiceGuideOptions) {
    this.enabled = options?.enabled ?? true;
    this.hapticsEnabled = options?.hapticsEnabled ?? true;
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

  isHapticsEnabled(): boolean {
    return this.hapticsEnabled;
  }

  setHapticsEnabled(enabled: boolean): void {
    this.hapticsEnabled = enabled;
  }

  processSnapshot(snapshot: NavigationSnapshot, nowMs = Date.now()): string | null {
    const event = this.scheduler.evaluateWithEvent(snapshot, nowMs);
    if (!event) return null;

    if (this.hapticsEnabled) {
      triggerHaptic(HAPTIC_PATTERNS[event.kind]);
    }
    if (this.enabled) {
      this.speakNow(event.phrase);
    }
    return event.phrase;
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
