export interface LngLat {
  lng: number;
  lat: number;
}

export interface Waypoint {
  id: string;
  lng: number;
  lat: number;
  label: string;
}

export type TravelMode = 'bike' | 'walk';

export type ColorSchemePreference = 'system' | 'light' | 'dark';

export interface RoutingPrefs {
  /** Travel mode: smooth bicycle routing or pedestrian/walking routing */
  travelMode?: TravelMode;
  /** 0..100: Aversion to cobblestones, sett (Kopfsteinpflaster), rough surfaces, unpaved paths */
  cobblestoneAversion: number;
  /** 0..100: Aversion to traffic lights and signalized crossings */
  trafficLightAversion: number;
  /** Whether to also penalize concrete paving stones (paving_stones / Gehwegplatten) */
  avoidPavingStones: boolean;
  /** Whether to prefer quieter, lower-traffic streets */
  preferQuietStreets: boolean;
  /** Whether to allow stairs/steps (usually false for smooth riding / stroller-friendly walking) */
  allowSteps: boolean;
}

export interface RiderPreset {
  id: string;
  name: string;
  description: string;
  mode?: TravelMode;
  prefs: RoutingPrefs;
}

export type RouteId = 'smooth' | 'standard';

export type SurfaceCategory =
  | 'smooth'
  | 'paving_stones'
  | 'cobblestone'
  | 'unpaved'
  | 'unknown';

export interface AnalyzedSegment {
  coordinates: [number, number][];
  distanceMeters: number;
  startDistanceMeters: number;
  endDistanceMeters: number;
  timeSeconds: number;
  avgGradePercent: number;
  category: SurfaceCategory;
  isRoughSmoothness: boolean;
  surfaceTag: string | null;
  cyclewaySurfaceTag: string | null;
  smoothnessTag: string | null;
  highwayTag: string | null;
  rawWayTags: string;
}

export interface TrafficSignalCluster {
  id: string;
  lng: number;
  lat: number;
  nodeCount: number;
  distanceFromStartMeters: number;
  tags: string;
  /** Whether detected directly on the routed way or via nearby OSM proximity check */
  source?: 'route' | 'proximity';
  /** Distance in meters from the route polyline for proximity-detected signals */
  offsetMeters?: number;
}

export interface SurfaceStats {
  smooth: number;
  paving_stones: number;
  cobblestone: number;
  unpaved: number;
  unknown: number;
}

export type TurnManeuver =
  | 'continue'
  | 'turn-left'
  | 'slight-left'
  | 'sharp-left'
  | 'turn-right'
  | 'slight-right'
  | 'sharp-right'
  | 'keep-left'
  | 'keep-right'
  | 'u-turn'
  | 'roundabout'
  | 'arrive';

export interface TurnInstruction {
  index: number;
  coordIndex: number;
  lng: number;
  lat: number;
  maneuver: TurnManeuver;
  text: string;
  distanceFromStartMeters: number;
  segmentDistanceMeters: number;
  turnAngleDeg: number;
  exitNumber?: number;
  surfaceCategory: SurfaceCategory;
}

export interface ElevationPoint {
  distanceMeters: number;
  elevationMeters: number;
  gradePercent: number;
  lng: number;
  lat: number;
  coordIndex: number;
  category: SurfaceCategory;
}

export interface ElevationStats {
  ascendMeters: number;
  descendMeters: number;
  minElevationMeters: number;
  maxElevationMeters: number;
  maxGradePercent: number;
  minGradePercent: number;
}

export interface AnalyzedRoute {
  id: RouteId;
  name: string;
  distanceMeters: number;
  durationSeconds: number;
  ascendMeters: number;
  descendMeters: number;
  elevationStats: ElevationStats;
  elevationProfile: ElevationPoint[];
  turnInstructions: TurnInstruction[];
  knownSurfaceFraction: number;
  coordinates: [number, number, number][];
  segments: AnalyzedSegment[];
  surfaceStats: SurfaceStats;
  roughMeters: number;
  stoneAndPaverMeters: number;
  trafficLightJunctions: TrafficSignalCluster[];
  rawTrafficLightNodes: number;
  /** Status of nearby OSM proximity signal enrichment */
  proximitySignalsStatus?: 'idle' | 'enriched' | 'unavailable';
  /** Number of additional junctions discovered via proximity check */
  proximitySignalsAdded?: number;
  /** Travel mode used to compute this route */
  travelMode?: TravelMode;
  smoothnessScore: number; // 0..100
  profileUsed: string;
}

export interface RouteComparison {
  smooth: AnalyzedRoute;
  standard: AnalyzedRoute;
}

export interface GeocoderResult {
  label: string;
  sublabel: string;
  lng: number;
  lat: number;
  isCoordinate?: boolean;
}

export interface DemoRoute {
  id: string;
  name: string;
  subtitle: string;
  recommendedMode?: TravelMode;
  from: { label: string; lng: number; lat: number };
  to: { label: string; lng: number; lat: number };
}

export interface ExportOptions {
  includeTurnWaypoints?: boolean;
  includeTrafficSignals?: boolean;
}

export type MapContextAction = 'set-start' | 'add-via' | 'set-end';

export interface RouteHoverInfo {
  lngLat: LngLat;
  segmentIndex: number;
  category: SurfaceCategory;
  distanceMeters: number;
}

export interface SavedRoute {
  id: string;
  name: string;
  waypoints: Waypoint[];
  prefs: RoutingPrefs;
  savedAt: number;
  distanceMeters?: number;
  smoothnessScore?: number;
}
