# FahrrAdam

**Smooth bicycle & pedestrian routing powered by OpenStreetMap & BRouter — avoiding cobblestones (*Kopfsteinpflaster*), rough paving, steps, and traffic lights.**

Built for riding and walking in **Hamburg** and working **worldwide**, with **zero API keys required**.

---

## Why FahrrAdam?

Standard bike routers often send cyclists straight over granite cobblestones (`surface=sett`), rough concrete bike-path tiles (`surface=paving_stones`), and dozens of signalized intersections (`highway=traffic_signals`).

**FahrrAdam** dynamically generates a custom [BRouter](https://brouter.de/) routing profile (`.brf`) from live preference sliders and compares your **Smooth & Flowing** route side-by-side against a **Standard Bike (`fastbike`)** baseline so you can immediately see the trade-off in distance, cobblestones avoided, and traffic lights skipped.

### Real-World Hamburg Benchmarks

Measured live against OpenStreetMap data via `brouter.de` with default settings:

| Hamburg Route | Standard Bike (`fastbike`) | FahrrAdam Smooth |
| --- | --- | --- |
| **Eimsbüttel → Elbphilharmonie** | 5.89 km · **911 m** cobble · 1,765 m pavers · **23** lights (Score 34) | 7.08 km · **6 m** cobble · 732 m pavers · **14** lights (**Score 81**) |
| **Eppendorf → Altona** | 6.50 km · 0 m cobble · **36** lights (Score 71) | 8.76 km · 0 m cobble · **11** lights (**Score 88**) |
| **Rathaus → Ottensen** | 4.69 km · 14 m cobble · 1,606 m pavers · **14** lights (Score 63) | 5.49 km · **0 m** cobble · 1,109 m pavers · **9** lights (**Score 79**) |

---

## Features

- **Bicycle & Pedestrian Modes**
  - Switch between **Bicycle** (custom `.brf` vs `fastbike` baseline) and **Pedestrian / Walking** (custom `.brf` vs `hiking-beta` baseline), with mode-aware rider & walker presets (including step-free / stroller-friendly walking).
- **Live Smoothness & Flow Sliders**
  - **Cobblestone & rough surface aversion (0–100%)**: Penalizes `surface=sett`, `surface=cobblestone`, `stone`, `pebblestone`, `grass_paver`, bad `smoothness`, and unpaved tracks — while preserving streets that have a dedicated smooth cycleway (`cycleway:surface=asphalt|concrete`).
  - **Traffic light aversion (0–100%)**: Adds a configurable virtual detour cost per signalized node (`highway=traffic_signals`, `crossing=traffic_signals`, `traffic_signals=*`, `crossing:signals=yes`).
  - **Concrete pavers, quieter streets & steps toggles**: Optionally penalize `surface=paving_stones` (*Gehwegplatten*), steer away from high-traffic arterials via `consider_traffic`, and control stair/step avoidance.
- **Nearby OSM Traffic Light Detection & Surface Breakdown**
  - Color-coded route segments (**Emerald** = smooth asphalt/concrete, **Amber** = paving stones, **Red** = cobblestone/sett/rough, **Orange** = unpaved/gravel, **Slate** = untagged in OSM) with click/tap inspection of raw OSM tags.
  - Combines direct route-node detection with an **Overpass proximity check (within 30 m)** to catch traffic lights mapped on adjacent carriageways or separate sidepaths, clustering multi-node crossings within 35 m into single intersections.
  - Computes a 0–100 **Smoothness Score**, interactive elevation & grade chart, and OsmAnd-style turn instructions (`timode=3`).
- **On-Bike Turn-by-Turn Navigation HUD**
  - Full-screen glove-friendly navigation mode with live GPS tracking (plus built-in route simulator), real-time speed/pace, live ETA clock, remaining traffic lights counter, proactive upcoming traffic-light & rough-surface alerts, and Web Speech voice + haptic guidance.
- **Quick Planning, Appearance & Exports**
  - One-tap **My GPS** start, **Swap** waypoints, and **Round Trip** controls, plus click/tap or drag-to-reroute markers and **Photon** address autocomplete.
  - **OpenFreeMap** vector basemap with **System / Light / Dark** appearance override and a one-tap **CyclOSM** cycling layer toggle.
  - **GPX 1.1** & **GeoJSON** export (with optional turn instruction & traffic-signal waypoints), shareable route URLs (including `mode=bike|walk`), and local saved favorites/recents.

---

## Quick Start

### Prerequisites

- Node.js 20+ and npm

### Install & Run

```bash
git clone https://github.com/pfurcode/FahrrAdam.git
cd FahrrAdam
npm install
npm run dev
```

Open http://localhost:5173/ in your browser (or open the LAN URL printed by Vite from your phone on the same Wi-Fi).

### Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start Vite dev server with HMR (exposed on LAN via `host: true`) |
| `npm test` | Run the Vitest unit test suite (140+ tests across 16 suites) |
| `npm run build` | Type-check with `tsc` and build the production bundle into `dist/` |
| `npm run preview` | Preview the production build locally |

---

## How Surface Classification & Routing Work

1. **Profile Generation** ([`src/routing/profileBuilder.ts`](src/routing/profileBuilder.ts))
   - Maps UI slider values using quadratic curves to BRouter way cost penalties and node `initialcost` values (all tags verified against BRouter's `lookups.dat`).
   - Evaluates OSM surface tags in strict priority order:
     1. `cycleway:surface` — a smooth asphalt/concrete bike lane overrides a cobblestone main carriageway.
     2. `surface` — `asphalt`, `concrete`, `paving_stones`, `sett`, `cobblestone`, unpaved surfaces, etc.
     3. `smoothness` — downgrades broken paved surfaces (`bad`, `very_bad`, `horrible`, `impassable`).
2. **Parallel Route Comparison** ([`src/routing/brouterClient.ts`](src/routing/brouterClient.ts))
   - Uploads and caches the generated custom `.brf` profile at `https://brouter.de/brouter/profile`.
   - Fetches both the custom smooth route and the cached `fastbike` baseline in parallel with `format=geojson&timode=3`, automatically retrying once if BRouter evicts an older custom profile ID.
3. **Segment & Signal Analysis** ([`src/routing/routeAnalyzer.ts`](src/routing/routeAnalyzer.ts))
   - Parses BRouter's GeoJSON `messages` table and `voicehints` to align surface tags to geometry segments, compute elevation gain/loss and grades, cluster traffic-signal junctions, and calculate the 0–100 smoothness score.

---

## Project Structure

```text
FahrrAdam/
├── index.html                  # App entry point & color-scheme / PWA metadata
├── public/
│   ├── icon.svg                # Vector app icon
│   └── manifest.webmanifest    # PWA manifest for mobile home-screen install
├── src/
│   ├── main.ts                 # App state, event bindings, UI rendering
│   ├── types.ts                # Shared TypeScript interfaces
│   ├── data/
│   │   └── hamburgPresets.ts   # Hamburg default center & demo routes
│   ├── map/
│   │   ├── elevationChart.ts        # Interactive SVG elevation & grade profile chart
│   │   ├── mapController.ts         # MapLibre GL map, OpenFreeMap/CyclOSM, markers, popups
│   │   └── navigationLayer.ts       # Live GPS puck, heading cone & navigation camera overlay
│   ├── navigation/
│   │   ├── navigationEngine.ts      # Turn-by-turn state, ETA, speed/pace & upcoming alerts
│   │   ├── routeSimulator.ts        # Simulated GPS playback for testing navigation
│   │   ├── voiceGuide.ts            # Web Speech API voice announcements & haptics
│   │   └── types.ts                 # Navigation HUD & snapshot interfaces
│   ├── routing/
│   │   ├── profileBuilder.ts        # Custom BRouter bike & walk .brf generator & weights
│   │   ├── brouterClient.ts         # BRouter API client with caching & retry
│   │   ├── routeAnalyzer.ts         # Surface breakdown, signal clustering, elevation, turns
│   │   ├── trafficSignalEnricher.ts # Overpass 30 m proximity traffic-signal enrichment
│   │   ├── geocoder.ts              # Photon OSM place search & reverse geocoding
│   │   └── gpxExport.ts             # GPX 1.1 & GeoJSON export (turns & signal waypoints)
│   ├── ui/
│   │   ├── bottomSheet.ts           # Mobile draggable bottom-sheet controller
│   │   ├── helpDialog.ts            # Native <dialog> help & keyboard shortcuts modal
│   │   ├── icons.ts                 # Inline SVG icon helpers
│   │   ├── navigationHud.ts         # Full-screen on-bike/walking turn-by-turn HUD
│   │   ├── resultsPanel.ts          # Route comparison, surface breakdown, elevation & turns UI
│   │   ├── routeStorage.ts          # localStorage persistence (recents, favorites, prefs, theme)
│   │   ├── urlState.ts              # Shareable URL serialization (waypoints, mode & prefs)
│   │   └── waypointsPanel.ts        # Waypoint search, GPS start, swap & round-trip controls
│   ├── styles/
│   │   ├── main.css                 # Entry stylesheet importing modular token/layout styles
│   │   ├── tokens.css               # Design tokens & light/dark color-scheme variables
│   │   ├── shell.css                # Sidebar, bottom sheet & planning controls layout
│   │   ├── results.css              # Route comparison cards, charts & turn list styles
│   │   └── navigation.css           # Glove-friendly full-screen navigation HUD styles
│   └── utils/
│       └── html.ts             # HTML escaping utilities
├── vite.config.ts
└── tsconfig.json
```

---

## External Open Services (No API Keys Needed)

- **Map Data:** [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors (ODbL)
- **Routing Engine:** [BRouter](https://brouter.de/) (`brouter.de` public instance)
- **Geocoding:** [Photon](https://photon.komoot.io/) by Komoot
- **Nearby Traffic Signals:** [Overpass API](https://overpass-api.de/) (optional 30 m proximity enrichment)
- **Vector Basemap:** [OpenFreeMap](https://openfreemap.org/) (`liberty` & `dark` styles)
- **Cycling Overlay Basemap:** [CyclOSM](https://www.cyclosm.org/)

> **Deploying at higher volume?** All public endpoints above are intended for personal and low-volume use. For heavy traffic, self-host BRouter (e.g. via Docker with regional `.rd5` segments) and update `BROUTER_BASE` in [`src/routing/brouterClient.ts`](src/routing/brouterClient.ts).

---

## AI Disclosure & German Legal Notice (Impressum)

- **Created with AI:** This website and its source code were created using Artificial Intelligence (AI-assisted software development) under human direction and review. See [`AI_DISCLOSURE.md`](AI_DISCLOSURE.md) and the in-app **Created with AI** disclosure badge for details (EU AI Act / VO (EU) 2024/1689, Art. 50).
- **German Impressum & Datenschutz (§ 5 DDG / DSGVO):** The app includes an always-reachable **Impressum**, **Datenschutz**, and **KI-Hinweis** dialog (`#impressum`, `#datenschutz`, `#ki-hinweis`). Before deploying publicly in Germany, update your summonable postal address and contact details in [`src/legal/legalConfig.ts`](src/legal/legalConfig.ts).

---

## License

[MIT](LICENSE)
