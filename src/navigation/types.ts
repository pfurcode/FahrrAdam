import type {
  LngLat,
  RouteId,
  SurfaceCategory,
  TravelMode,
  TurnInstruction,
} from '../types';

export type NavigationSourceMode = 'gps' | 'simulate';

export type NavigationCameraMode = 'heading-up' | 'north-up';

export type SimulationSpeed = 1 | 2 | 5;

export type GpsStatus = 'idle' | 'locating' | 'tracking' | 'error';

export interface NavigationPositionInput {
  lng: number;
  lat: number;
  headingDeg?: number | null;
  speedMps?: number | null;
  accuracyMeters?: number | null;
  timestampMs?: number;
}

export interface UpcomingSurfaceAlert {
  category: SurfaceCategory;
  distanceMeters: number;
  lengthMeters: number;
}

export interface NavigationSnapshot {
  routeId: RouteId;
  routeName: string;
  rawPosition: LngLat;
  snappedPosition: LngLat;
  /** Rider display bearing in degrees (0 = North, clockwise 0..360) */
  headingDeg: number;
  /** Forward tangent bearing of the route polyline at the snapped point */
  routeBearingDeg: number;
  speedKmh: number | null;
  accuracyMeters: number | null;
  distanceAlongRouteMeters: number;
  totalDistanceMeters: number;
  remainingDistanceMeters: number;
  remainingDurationSeconds: number;
  etaTimestampMs: number;
  progressFraction: number;
  crossTrackErrorMeters: number;
  offRoute: boolean;
  arrived: boolean;
  /** Normalized turn instructions (guaranteed non-empty and ending with 'arrive') */
  cues: TurnInstruction[];
  currentCueIndex: number;
  currentCue: TurnInstruction;
  distanceToNextTurnMeters: number;
  followingCue: TurnInstruction | null;
  distanceToFollowingTurnMeters: number | null;
  currentSurface: SurfaceCategory;
  upcomingSurfaceAlert: UpcomingSurfaceAlert | null;
  upcomingTrafficLightMeters: number | null;
  remainingTrafficLightsCount: number;
  travelMode: TravelMode;
}

export interface NavigationMapPose {
  /** Snapped position when on-route, or raw GPS position when off-route */
  position: LngLat;
  rawPosition: LngLat;
  bearingDeg: number;
  accuracyMeters: number | null;
  distanceAlongRouteMeters: number;
  nextCue: TurnInstruction | null;
  offRoute: boolean;
  cameraMode: NavigationCameraMode;
  followCamera: boolean;
}

export interface NavigationHudState {
  active: boolean;
  snapshot: NavigationSnapshot | null;
  sourceMode: NavigationSourceMode;
  cameraMode: NavigationCameraMode;
  followCamera: boolean;
  voiceEnabled: boolean;
  voiceSupported: boolean;
  wakeLockActive: boolean;
  simPlaying: boolean;
  simSpeed: SimulationSpeed;
  gpsStatus: GpsStatus;
  gpsError: string | null;
  recalculating: boolean;
  travelMode: TravelMode;
  hapticsEnabled?: boolean;
}
