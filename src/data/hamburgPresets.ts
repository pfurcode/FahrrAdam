import type { DemoRoute, LngLat, RiderPreset, TravelMode } from '../types';

export const HAMBURG_CENTER: LngLat = {
  lng: 9.9937,
  lat: 53.5511,
};

export const RIDER_PRESETS: RiderPreset[] = [
  {
    id: 'road',
    name: 'Road / Rennrad',
    description: 'Strict asphalt preference, avoids cobbles, pavers & frequent stops',
    mode: 'bike',
    prefs: {
      travelMode: 'bike',
      cobblestoneAversion: 95,
      trafficLightAversion: 80,
      avoidPavingStones: true,
      preferQuietStreets: true,
      allowSteps: false,
    },
  },
  {
    id: 'city-smooth',
    name: 'City Smooth',
    description: 'Balanced daily ride minimizing Kopfsteinpflaster & red lights',
    mode: 'bike',
    prefs: {
      travelMode: 'bike',
      cobblestoneAversion: 85,
      trafficLightAversion: 70,
      avoidPavingStones: true,
      preferQuietStreets: true,
      allowSteps: false,
    },
  },
  {
    id: 'cargo-comfort',
    name: 'Cargo / Comfort',
    description: 'Low-vibration quiet streets for wide tires & family cargo bikes',
    mode: 'bike',
    prefs: {
      travelMode: 'bike',
      cobblestoneAversion: 92,
      trafficLightAversion: 55,
      avoidPavingStones: false,
      preferQuietStreets: true,
      allowSteps: false,
    },
  },
  {
    id: 'gravel-quiet',
    name: 'Gravel / Quiet',
    description: 'Prefers calm greenways & park paths while dodging traffic signals',
    mode: 'bike',
    prefs: {
      travelMode: 'bike',
      cobblestoneAversion: 35,
      trafficLightAversion: 85,
      avoidPavingStones: false,
      preferQuietStreets: true,
      allowSteps: false,
    },
  },
];

export const WALKER_PRESETS: RiderPreset[] = [
  {
    id: 'smooth-stroll',
    name: 'Smooth Stroll',
    description: 'Comfortable urban walk avoiding cobbles & long red lights',
    mode: 'walk',
    prefs: {
      travelMode: 'walk',
      cobblestoneAversion: 80,
      trafficLightAversion: 70,
      avoidPavingStones: false,
      preferQuietStreets: true,
      allowSteps: true,
    },
  },
  {
    id: 'step-free-stroller',
    name: 'Step-Free / Stroller',
    description: 'Strict smooth paths with zero stairs for strollers, wheelchairs & luggage',
    mode: 'walk',
    prefs: {
      travelMode: 'walk',
      cobblestoneAversion: 95,
      trafficLightAversion: 60,
      avoidPavingStones: true,
      preferQuietStreets: true,
      allowSteps: false,
    },
  },
  {
    id: 'green-quiet',
    name: 'Green & Quiet',
    description: 'Parks, waterfront footpaths & calm streets dodging traffic lights',
    mode: 'walk',
    prefs: {
      travelMode: 'walk',
      cobblestoneAversion: 40,
      trafficLightAversion: 85,
      avoidPavingStones: false,
      preferQuietStreets: true,
      allowSteps: true,
    },
  },
  {
    id: 'direct-walk',
    name: 'Direct Walk',
    description: 'Minimal detours with light cobble and signal avoidance',
    mode: 'walk',
    prefs: {
      travelMode: 'walk',
      cobblestoneAversion: 25,
      trafficLightAversion: 25,
      avoidPavingStones: false,
      preferQuietStreets: false,
      allowSteps: true,
    },
  },
];

export function getPresetsForMode(mode: TravelMode): RiderPreset[] {
  return mode === 'walk' ? WALKER_PRESETS : RIDER_PRESETS;
}

export const HAMBURG_DEMO_ROUTES: DemoRoute[] = [
  {
    id: 'rathaus-ottensen',
    name: 'Rathaus → Ottensen',
    subtitle: 'Dodges central cobbles & major signals',
    recommendedMode: 'bike',
    from: { label: 'Hamburg Rathaus', lng: 9.9924, lat: 53.5504 },
    to: { label: 'Ottensen (Spritzenplatz)', lng: 9.9325, lat: 53.5528 },
  },
  {
    id: 'eimsbuettel-hafencity',
    name: 'Eimsbüttel → Elbphilharmonie',
    subtitle: 'Classic Kopfsteinpflaster test run',
    recommendedMode: 'bike',
    from: { label: 'Osterstraße, Eimsbüttel', lng: 9.9518, lat: 53.5759 },
    to: { label: 'Elbphilharmonie', lng: 9.9841, lat: 53.5413 },
  },
  {
    id: 'eppendorf-altona',
    name: 'Eppendorf → Altona',
    subtitle: 'Cross-town smooth flow',
    recommendedMode: 'bike',
    from: { label: 'Eppendorfer Marktplatz', lng: 9.9896, lat: 53.5924 },
    to: { label: 'Bahnhof Altona', lng: 9.9351, lat: 53.5521 },
  },
  {
    id: 'alster-stadtpark',
    name: 'Alster → Stadtpark',
    subtitle: 'Lakeside bikeways vs. busy arterials',
    recommendedMode: 'bike',
    from: { label: 'Jungfernstieg (Alster)', lng: 9.9936, lat: 53.5528 },
    to: { label: 'Hamburger Stadtpark', lng: 10.0195, lat: 53.5962 },
  },
  {
    id: 'stpauli-blankenese',
    name: 'St. Pauli → Blankenese',
    subtitle: 'Elbe riverfront cruise avoiding steep cobbles',
    recommendedMode: 'bike',
    from: { label: 'St. Pauli Landungsbrücken', lng: 9.9704, lat: 53.5459 },
    to: { label: 'Blankenese (Elbstrand)', lng: 9.8124, lat: 53.5586 },
  },
  {
    id: 'planten-speicherstadt',
    name: 'Planten un Blomen → Speicherstadt',
    subtitle: 'Park footpaths & calm crossings to historic canals',
    recommendedMode: 'walk',
    from: { label: 'Planten un Blomen (Dammtor)', lng: 9.9885, lat: 53.5608 },
    to: { label: 'Speicherstadt (Poggenmühlen-Brücke)', lng: 9.9996, lat: 53.5453 },
  },
  {
    id: 'alster-schanze-walk',
    name: 'Außenalster → Sternschanze',
    subtitle: 'Quiet lakeside stroll dodging busy intersections',
    recommendedMode: 'walk',
    from: { label: 'Außenalster (Schwanenwik)', lng: 10.0135, lat: 53.5637 },
    to: { label: 'Sternschanze (Schulterblatt)', lng: 9.9628, lat: 53.5629 },
  },
];
