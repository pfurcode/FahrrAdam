import type { AnalyzedRoute, TravelMode } from '../types';
import {
  buildCumulativeDistances,
  interpolatePointAtDistance,
} from './navigationEngine';
import type { NavigationPositionInput, SimulationSpeed } from './types';

export const BASE_CYCLING_SPEED_MPS = 5.2; // ~18.7 km/h
export const BASE_WALKING_SPEED_MPS = 1.4; // ~5.0 km/h
const MAX_FRAME_DT_MS = 250;

export function getBaseSpeedForMode(mode?: TravelMode): number {
  return mode === 'walk' ? BASE_WALKING_SPEED_MPS : BASE_CYCLING_SPEED_MPS;
}

export interface RouteSimulatorOptions {
  route: AnalyzedRoute;
  speed?: SimulationSpeed;
  baseSpeedMps?: number;
  onTick: (input: NavigationPositionInput, distanceMeters: number) => void;
  onFinish?: () => void;
}

/**
 * Simulates riding a bicycle smoothly along an AnalyzedRoute using
 * requestAnimationFrame with clamped frame deltas.
 */
export class RouteSimulator {
  private readonly route: AnalyzedRoute;
  private readonly cumDist: number[];
  private readonly totalDistanceMeters: number;
  private readonly baseSpeedMps: number;
  private readonly onTick: (
    input: NavigationPositionInput,
    distanceMeters: number,
  ) => void;
  private readonly onFinish?: () => void;

  private speed: SimulationSpeed;
  private distanceMeters = 0;
  private playing = false;
  private destroyed = false;
  private rafId: number | null = null;
  private lastFrameMs: number | null = null;

  constructor(options: RouteSimulatorOptions) {
    this.route = options.route;
    this.cumDist = buildCumulativeDistances(options.route.coordinates ?? []);
    const geomTotal =
      this.cumDist.length > 0 ? this.cumDist[this.cumDist.length - 1] : 0;
    this.totalDistanceMeters =
      geomTotal > 0 ? geomTotal : Math.max(0, options.route.distanceMeters);
    this.speed = options.speed ?? 1;
    this.baseSpeedMps =
      typeof options.baseSpeedMps === 'number' &&
      Number.isFinite(options.baseSpeedMps) &&
      options.baseSpeedMps > 0
        ? options.baseSpeedMps
        : getBaseSpeedForMode(options.route.travelMode);
    this.onTick = options.onTick;
    this.onFinish = options.onFinish;
  }

  getBaseSpeedMps(): number {
    return this.baseSpeedMps;
  }

  start(): void {
    if (this.destroyed || this.playing) return;

    if (
      this.totalDistanceMeters > 0 &&
      this.distanceMeters >= this.totalDistanceMeters
    ) {
      this.distanceMeters = 0;
    }

    this.playing = true;
    this.lastFrameMs = null;
    this.scheduleFrame();
  }

  pause(): void {
    this.playing = false;
    this.lastFrameMs = null;
    if (this.rafId !== null) {
      if (typeof globalThis.cancelAnimationFrame === 'function') {
        globalThis.cancelAnimationFrame(this.rafId);
      }
      this.rafId = null;
    }
  }

  toggle(): void {
    if (this.playing) {
      this.pause();
    } else {
      this.start();
    }
  }

  isPlaying(): boolean {
    return this.playing;
  }

  setSpeed(speed: SimulationSpeed): void {
    this.speed = speed;
  }

  getSpeed(): SimulationSpeed {
    return this.speed;
  }

  setDistance(distanceMeters: number): void {
    if (!Number.isFinite(distanceMeters)) return;
    this.distanceMeters = Math.min(
      this.totalDistanceMeters,
      Math.max(0, distanceMeters),
    );
  }

  getDistance(): number {
    return this.distanceMeters;
  }

  destroy(): void {
    this.pause();
    this.destroyed = true;
  }

  private scheduleFrame(): void {
    if (!this.playing || this.destroyed) return;
    if (typeof globalThis.requestAnimationFrame !== 'function') {
      this.playing = false;
      return;
    }
    this.rafId = globalThis.requestAnimationFrame(this.handleFrame);
  }

  private readonly handleFrame = (frameTimestampMs: number): void => {
    this.rafId = null;
    if (!this.playing || this.destroyed) return;

    const nowPerf =
      typeof performance !== 'undefined' &&
      typeof performance.now === 'function'
        ? performance.now()
        : frameTimestampMs;

    const dtMs =
      this.lastFrameMs === null
        ? 0
        : Math.min(MAX_FRAME_DT_MS, Math.max(0, nowPerf - this.lastFrameMs));
    this.lastFrameMs = nowPerf;

    const advanceMeters = this.baseSpeedMps * this.speed * (dtMs / 1000);
    this.distanceMeters = Math.min(
      this.totalDistanceMeters,
      this.distanceMeters + advanceMeters,
    );

    const { lngLat, bearingDeg } = interpolatePointAtDistance(
      this.route.coordinates,
      this.cumDist,
      this.distanceMeters,
    );

    // Emit realistic cycling speed (baseSpeedMps) even during 2x/5x time-lapse preview
    const input: NavigationPositionInput = {
      lng: lngLat.lng,
      lat: lngLat.lat,
      headingDeg: bearingDeg,
      speedMps: this.baseSpeedMps,
      accuracyMeters: 4,
      timestampMs: Date.now(),
    };

    this.onTick(input, this.distanceMeters);

    if (this.distanceMeters >= this.totalDistanceMeters) {
      this.pause();
      this.onFinish?.();
      return;
    }

    this.scheduleFrame();
  };
}
