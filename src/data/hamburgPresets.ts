import type { DemoRoute, LngLat, RiderPreset } from '../types';

export const HAMBURG_CENTER: LngLat = {
  lng: 9.9937,
  lat: 53.5511,
};

export const RIDER_PRESETS: RiderPreset[] = [
  {
    id: 'road',
    name: 'Road / Rennrad',
    description: 'Strict asphalt preference, avoids cobbles, pavers & frequent stops',
    prefs: {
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
    prefs: {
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
    prefs: {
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
    prefs: {
      cobblestoneAversion: 35,
      trafficLightAversion: 85,
      avoidPavingStones: false,
      preferQuietStreets: true,
      allowSteps: false,
    },
  },
];

export const HAMBURG_DEMO_ROUTES: DemoRoute[] = [
  {
    id: 'rathaus-ottensen',
    name: 'Rathaus → Ottensen',
    subtitle: 'Dodges central cobbles & major signals',
    from: { label: 'Hamburg Rathaus', lng: 9.9924, lat: 53.5504 },
    to: { label: 'Ottensen (Spritzenplatz)', lng: 9.9325, lat: 53.5528 },
  },
  {
    id: 'eimsbuettel-hafencity',
    name: 'Eimsbüttel → Elbphilharmonie',
    subtitle: 'Classic Kopfsteinpflaster test run',
    from: { label: 'Osterstraße, Eimsbüttel', lng: 9.9518, lat: 53.5759 },
    to: { label: 'Elbphilharmonie', lng: 9.9841, lat: 53.5413 },
  },
  {
    id: 'eppendorf-altona',
    name: 'Eppendorf → Altona',
    subtitle: 'Cross-town smooth flow',
    from: { label: 'Eppendorfer Marktplatz', lng: 9.9896, lat: 53.5924 },
    to: { label: 'Bahnhof Altona', lng: 9.9351, lat: 53.5521 },
  },
  {
    id: 'alster-stadtpark',
    name: 'Alster → Stadtpark',
    subtitle: 'Lakeside bikeways vs. busy arterials',
    from: { label: 'Jungfernstieg (Alster)', lng: 9.9936, lat: 53.5528 },
    to: { label: 'Hamburger Stadtpark', lng: 10.0195, lat: 53.5962 },
  },
  {
    id: 'stpauli-blankenese',
    name: 'St. Pauli → Blankenese',
    subtitle: 'Elbe riverfront cruise avoiding steep cobbles',
    from: { label: 'St. Pauli Landungsbrücken', lng: 9.9704, lat: 53.5459 },
    to: { label: 'Blankenese (Elbstrand)', lng: 9.8124, lat: 53.5586 },
  },
];
