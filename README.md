<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="Media/navplanner-hero-en-dark.webp" />
  <source media="(prefers-color-scheme: light)" srcset="Media/navplanner-hero-en.webp" />
  <img src="Media/navplanner-hero-en.webp" alt="SimNav Studio on iPhone and iPad, showing the LGAV to EDDM route and STAR selection" width="84%" />
</picture><br />

<p>
  <a href="https://github.com/MDX-Tom/simnav-studio/stargazers"><img src="https://img.shields.io/github/stars/MDX-Tom/simnav-studio?logo=github&label=Stars" alt="GitHub Stars" /></a>
  <img src="https://img.shields.io/badge/Platforms-iOS%20%7C%20macOS%20%7C%20Local%20Web-475569" alt="iOS, macOS, and Local Web" />
  <img src="https://img.shields.io/badge/Swift-6.1%2B%20(SwiftPM%205.10%20%7C%20Xcode%205.0%20mode)-F05138?logo=swift&logoColor=white" alt="Swift 6.1+ (SwiftPM 5.10, Xcode Swift 5.0 language mode)" />
  <a href="https://github.com/MDX-Tom/simnav-studio/releases/tag/SimNav-Studio_1.0.0"><img src="https://img.shields.io/badge/Release-v1.0.0-0F766E" alt="SimNav Studio v1.0.0 · Build 4" /></a>
</p>

<p>
  <a href="README.md"><img src="https://img.shields.io/badge/lang-English-2563EB.svg" alt="English" /></a>
  <a href="README.zh-CN.md"><img src="https://img.shields.io/badge/语言-简体中文-DC2626.svg" alt="简体中文" /></a>
</p>

<h1>SimNav Studio</h1>

<p><strong>Planning &amp; Navigation for Flight Simulation</strong></p>
<p>From route planning to map review—an all-in-one flight-simulation workspace with local computation.</p>
<p>iPhone &amp; iPad App · macOS App · Local Web · One shared local-first core</p>

<p>
  <a href="#documentation">Docs</a> ·
  <a href="#overview">Overview</a> ·
  <a href="#highlights">Highlights</a> ·
  <a href="#showcase">Showcase</a> ·
  <a href="#workflows">Workflows</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#build-from-source">Build</a>
</p>

</div>

<!-- README_SYNC: Keep README.md and README.zh-CN.md structurally aligned; visual assets must work in both light and dark themes. -->

<a id="documentation"></a>

## 📖 [Open Technical Documentation Portal](docs/index.html)

SimNav Studio ships a self-contained, zero-dependency **bilingual (EN / 中文) Light/Dark offline HTML technical manual** under [`docs/`](docs/index.html)—complete with **8 interactive PaperBanana architecture diagrams** (click to zoom &amp; inspect source paths). Clone the repository and double-click [`docs/index.html`](docs/index.html) directly in any browser (`file://`, no build server required):

- **[Documentation Portal (`docs/index.html`)](docs/index.html)** — Front door, 7-volume directory, and 8-diagram visual gallery
- **[Combined 7-Volume Reader (`docs/reader.html`)](docs/reader.html)** — All 37 sections and 8 diagrams in one continuous searchable page (`Cmd+F` &amp; live keyword filter)
- **[Live Reference Index (`docs/reference.html`)](docs/reference.html)** — Filter 60 core routes plus `/healthz`, source modules, PMDG SQLite schema, env vars &amp; CLI checks
- **Individual Volumes**: [01 Overview](docs/overview.html) · [02 Architecture &amp; Security](docs/architecture.html) · [03 Map Kernel &amp; Offline Maps](docs/map-engine.html) · [04 Route Engine &amp; Calc](docs/planner-calc.html) · [05 Telemetry, FR24 &amp; Sim Ecosystem](docs/ecosystem.html) · [06 Development &amp; SQLite](docs/development.html) · [07 Nine-Layer Validation &amp; Release](docs/validation-release.html)

<a id="overview"></a>

## Overview ✈️

SimNav Studio is a local-first planning desk for flight simulation, delivered as an **iPhone / iPad App**, a **macOS App**, and **Local Web** for a browser on the same computer. It brings **route planning**, **airport and procedure inspection**, **FR24 track download, comparison, and matching**, **offline maps**, and **local navigation databases** into one workspace—connecting an end-to-end workflow from route idea to map review while keeping core features available offline.

The Apple Apps use a SwiftUI shell around the shared Web workspace; Local Web serves that exact same `NavPlanner/Resources/Web/` tree over localhost. Both transports call the same Swift planner and database runtime, so there is no second UI or business backend to synchronize. Apple data remains in the App sandbox, while Local Web uses its own data root.

> [!NOTE]
> **[Download SimNav Studio v1.0](https://github.com/MDX-Tom/simnav-studio/releases/tag/SimNav-Studio_1.0.0)** (1.0.0, build 4) · Choose the iPhone/iPad sideload package, universal Mac disk image, or Local Web ZIP. All three include the same AIRAC 2608 / 1 sample database and `20261220-release-v132` UI. Aero is the default on first launch; upgrades keep your selected map. Verify your download against `SHA256SUMS.txt`.

| Formal platform | Delivery | Current source status |
|---|---|---|
| **iOS / iPadOS App** | Universal App / unsigned release IPA | Supported |
| **macOS App** | Universal Mac Catalyst App / ad-hoc DMG | Supported |
| **Local Web** | localhost browser on macOS, Windows, and Linux | One shared request processor and Swift core; Hummingbird serves macOS/Linux, while Windows uses the native SwiftNIO adapter when its host-built bundle is included and otherwise uses the Docker Desktop fallback. |

<p align="center">
  <strong>Route idea</strong> → <strong>Automatic planning</strong> → <strong>Procedure selection</strong> → <strong>Flight profile calculation</strong> → <strong>Map replay</strong>
</p>

> [!CAUTION]
> **Planning is for flight simulation only. Flight Log is for personal recording and review.** SimNav Studio is not certified aviation software and must not be used for real-world flight planning, navigation, dispatch, operational decisions, or any safety-critical aviation activity.

<a id="highlights"></a>

## Highlights ✨

|  | Capability | What it brings |
|:--:|---|---|
| 🧭 | **Local route planning & visual editing** | Build and draw routes, leave Route blank for full auto-planning or insert `***` for segments, swap airports, set an alternate (`ALTN`), edit waypoint order or custom lat/lon fixes (e.g. `5030N/02000W`), insert / `DCT` / avoid fixes directly from map popups, and toggle ETOPS 60/120/180 rings. |
| 📤 | **Simulator exchange & SimBrief** | Copy standard route strings in one click; import and export MSFS `.pln`, X-Plane `.fms`, PMDG `.rte`, GPX, GeoJSON, and `.simnav` workspace bundles; optionally import a SimBrief OFP by Pilot ID or launch routes via Apple Shortcuts (`AppIntents`). |
| 🛬 | **Airports, procedures & METAR/TAF** | Browse runways, frequencies, `SID`, `STAR`, and `APPROACH` paths (RF / AF arcs, missed approaches, holding geometry), enhanced with optional live METAR/TAF cards and runway headwind/crosswind hints that degrade silently offline. |
| 🗺️ | **Layered map & Moving Map** | Toggle basemaps, route types, procedures, FR24 tracks, nav overlays (five density levels and one-way airway arrows), and ETOPS rings; undo, redo, or clear drawings; follow simulator flights via loopback `127.0.0.1` UDP (X-Plane `DATA` / JSON), HTTP push, or built-in offline demo playback with slim HUD, Aviation Magenta trail, `gs/20` 3-min vector, and shared along-route TOD sync. |
| 📐 | **Flight calculation desk** | Configure aircraft, weights, fuel, cruise, Cost Index (preserving manual Mach on unchanged blur), step-climb hints, climb/descent-preserving step-altitude overrides, real upper-air OAT/ISA temperatures, ALTN fuel, self-consistent one-click minimum takeoff fuel fill, and custom importable JSON aircraft performance packs. |
| 📡 | **FR24 track comparison** | Query first through the shared backend. Only if FR24 requests verification, open the App-owned WebKit session on Apple/macOS Local Web or a private Chromium session on Windows/Linux Local Web; Local Web syncs and closes it automatically. Download, draw, and match tracks without an official API credential; Apple file pickers import GPX; Local Web also imports FR24 CSV and KML. |
| 📓 | **[Log · Flight Log](docs/ecosystem.html#sec-06)** (source `20261229-workbench-v150`, not in v1.0.0) | Record on a compatible iPhone or iPad, then review on any platform. Inspect history without stopping acquisition, annotate fixes, compare tracks, explore visited airports and transfer full flights locally with `.simnavlog`. |
| 💾 | **Offline maps, vector dark & optional terrain** | Import PMTiles (Protomaps v4 / OpenMapTiles), MBTiles, SQLite or legacy tile directories. Build shared OpenFreeMap vector packages from the viewport, a drawn region, or ±10/25/50/100 NM route corridors; optional Terrarium DEM enables local hillshade and terrain samples in the calculation profile. |
| 🗄️ | **Local navigation databases** | Import `.s3db`, `.sqlite`, `.sqlite3`, or `.db`, switch databases, remove unused copies, and restore the bundled database. |

<a id="showcase"></a>

## Interface Showcase 🖥️

<table align="center" width="80%">
  <tr>
    <td align="center"><strong>Light · iPhone 18 Pro Max portrait</strong><br /><img alt="SimNav Studio light theme on iPhone previewing the runway-filtered EDDM STAR overview" src="Media/workflows/en/day/02-procedure-iphone.webp" height="272" /></td>
    <td align="center"><strong>Light · iPad Pro 13-inch landscape</strong><br /><img alt="SimNav Studio light theme on iPad previewing the runway-filtered EDDM STAR overview" src="Media/workflows/en/day/02-procedure-ipad.webp" height="272" /></td>
  </tr>
  <tr>
    <td align="center"><strong>Dark · iPhone 18 Pro Max portrait</strong><br /><img alt="SimNav Studio dark theme on iPhone previewing the runway-filtered EDDM STAR overview" src="Media/workflows/en/night/02-procedure-iphone.webp" height="272" /></td>
    <td align="center"><strong>Dark · iPad Pro 13-inch landscape</strong><br /><img alt="SimNav Studio dark theme on iPad previewing the runway-filtered EDDM STAR overview" src="Media/workflows/en/night/02-procedure-ipad.webp" height="272" /></td>
  </tr>
</table>

<p align="center"><sub>Interface showcase: EDDM RW08R STAR procedure preview.</sub></p>

<a id="workflows"></a>

## Core Workflows 🧭

<details open>
<summary><strong>1 · Plan and draw a route</strong></summary>

Leave the route blank for auto-planning or use `DCT` alone for a direct flight. After an edit, copy uses the draft; recompute before exporting geometry. Review shows only changed fields, with still-air time and fuel estimates. Cancel to keep the applied plan. Before replacing an uncalculated draft, review the prompt. Map Undo brings back both your edits and the last drawing.

1. Open the **Plan** tab.
2. Enter departure and arrival airports (for example `KLAX` and `KJFK`), optionally tap `⇄` to swap them, or fill an optional alternate airport (`ALTN`).
3. Pick runways (with optional live wind component tags when METAR is available) or keep automatic selection.
4. Enter a route string (including custom lat/lon fixes such as `5030N/02000W`), leave it blank for full auto-planning, or use `***` between fixes to auto-plan a segment.
5. Tap **Calculate & Draw**. Refine the route visually from map point popups (**+ Route**, **DCT**, **Avoid**) or the collapsible **Waypoint Editor** (reorder, delete, add custom coordinates, manage avoid fixes), and toggle **ETOPS 60 / 120 / 180 min** rings in the map layer menu.
6. Expand **Import / Export & SimBrief** to copy the standard route string, export/import MSFS `.pln`, X-Plane `.fms`, PMDG `.rte`, GPX, GeoJSON, or `.simnav` workspace bundles, or pull the latest OFP using your SimBrief Pilot ID (optional online enhancement). On iOS/iPadOS/macOS, you can also open routes directly through **Apple Shortcuts** (`AppIntents`).

<table align="center" width="92%">
  <tr>
    <th align="center">iPhone</th>
    <th align="center">iPad/macOS</th>
  </tr>
  <tr>
    <td align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="Media/workflows/en/night/01-plan-iphone.webp" /><source media="(prefers-color-scheme: light)" srcset="Media/workflows/en/day/01-plan-iphone.webp" /><img alt="Plan and draw LGAV to EDDM on iPhone" src="Media/workflows/en/day/01-plan-iphone.webp" height="313" /></picture></td>
    <td align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="Media/workflows/en/night/01-plan-ipad.webp" /><source media="(prefers-color-scheme: light)" srcset="Media/workflows/en/day/01-plan-ipad.webp" /><img alt="Plan and draw LGAV to EDDM on iPad" src="Media/workflows/en/day/01-plan-ipad.webp" height="313" /></picture></td>
  </tr>
</table>

</details>

#

<details open>
<summary><strong>2 · Inspect airports and procedures</strong></summary>

Check the observation time first. Missing values show as “—”. Calm, variable or unknown winds do not produce a runway recommendation. The suggested and selected runways are separate.

1. Build a route, then open the **Airport** tab and switch between departure, arrival (e.g. EDDM), and optional `ALTN` slots.
2. Review the optional live **METAR / TAF** card (`VFR`/`MVFR`/`IFR`/`LIFR` badge, wind, QNH, temperature, and expandable raw reports—degrades silently offline) alongside runway headwind/crosswind hints.
3. An empty slot opens the corresponding search field. Selecting a departure or arrival runway (e.g. `RW08R`) changes the plan and filters procedures. Manual and alternate runway filters only affect the preview.
4. Tap the **STAR** heading to preview all matching STAR paths, or tap one procedure to focus its path, reviewing runway data, communication frequencies, and visible procedure geometry together.

<table align="center" width="92%">
  <tr>
    <th align="center">iPhone</th>
    <th align="center">iPad/macOS</th>
  </tr>
  <tr>
    <td align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="Media/workflows/en/night/02-procedure-iphone.webp" /><source media="(prefers-color-scheme: light)" srcset="Media/workflows/en/day/02-procedure-iphone.webp" /><img alt="Select EDDM RW08R and preview its STAR overview on iPhone" src="Media/workflows/en/day/02-procedure-iphone.webp" height="313" /></picture></td>
    <td align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="Media/workflows/en/night/02-procedure-ipad.webp" /><source media="(prefers-color-scheme: light)" srcset="Media/workflows/en/day/02-procedure-ipad.webp" /><img alt="Select EDDM RW08R and preview its STAR overview on iPad" src="Media/workflows/en/day/02-procedure-ipad.webp" height="313" /></picture></td>
  </tr>
</table>

</details>

#

<details open>
<summary><strong>3 · Calculate profiles and fuel</strong></summary>

Start with distance, time, fuel and sources. Compare a different altitude and block fuel without changing your inputs. If the route has pending edits, recalculate it before filling fuel or adjusting the applied plan. Changing maps or weather models never relabels stale samples as current.

1. Build a route in **Plan** (with an optional `ALTN` airport) and select any required `SID`, `STAR`, or `APPROACH`.
2. Open **Calc**, select manufacturer and aircraft type (or import/export custom JSON aircraft performance packs), then adjust ZFW, fuel on board (or tap **Fill Min Takeoff Fuel**), cruise altitude, cruise Mach, **Cost Index (`CI`)**, descent rate, weather source, weight unit, and QNH unit.
3. Review the SimBrief-style route profile with relative wind, real upper-air **OAT / ISA deviation**, cloud, precipitation, terrain, procedure altitude limits, **step-climb hints**, interactive **step-altitude segment overrides**, QNH, zoom/pan controls, and the synced **Moving Map** aircraft position & distance-to-TOD marker when live telemetry or demo flight is active.
4. Check the ground-speed / vertical-speed profile and fuel breakdown (including real great-circle `ALTN` trip fuel when an alternate is set).

The calculation model is local-first and works offline. Online weather (Open-Meteo upper-air winds/temperatures and AviationWeather METAR/TAF) is an optional enhancement that falls back to saved offline weather snapshots or local ISA estimates when unavailable; Terrarium DEM tiles are sampled when cached or online and degrade to a conservative local terrain estimate otherwise. Commercial weather-source licensing remains outside the project scope.

<table align="center" width="92%">
  <tr>
    <th align="center">iPhone</th>
    <th align="center">iPad/macOS</th>
  </tr>
  <tr>
    <td align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="Media/workflows/en/night/03-calculate-iphone.webp" /><source media="(prefers-color-scheme: light)" srcset="Media/workflows/en/day/03-calculate-iphone.webp" /><img alt="Calculate the LGAV to EDDM flight profile on iPhone" src="Media/workflows/en/day/03-calculate-iphone.webp" height="313" /></picture></td>
    <td align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="Media/workflows/en/night/03-calculate-ipad.webp" /><source media="(prefers-color-scheme: light)" srcset="Media/workflows/en/day/03-calculate-ipad.webp" /><img alt="Calculate the LGAV to EDDM flight profile on iPad" src="Media/workflows/en/day/03-calculate-ipad.webp" height="313" /></picture></td>
  </tr>
</table>

</details>

#

<details open>
<summary><strong>4 · FR24 tracks: query, download, replay, and match</strong></summary>

Distinguish actual tracks from plan previews. Results retain the endpoints used for the search. Select a numbered GPX track, or a KML track on Local Web. Gaps stay separate. Query can fit up to 180,000 valid points, including date-line crossings. The result is a simulated route, not a clearance.

1. Fill departure and arrival airports in Plan, then open **Query**.
2. Query up to 10 recent flights for the route, or search a flight number / flightId manually. Apple and Local Web first use the shared FR24 backend in the background; no official API credential is requested.
   If FR24 rejects an airport's preferred schedule code, the shared backend retries its equivalent IATA/ICAO candidates and keeps a successful departure or arrival branch instead of discarding the whole route result.
   A manual flight-number search reads FR24's flight list directly, so departure and arrival may remain blank; the selected record supplies the airports for matching.
3. Only if FR24 actually requests verification, explicitly open **FR24 Verification** and complete the normal FR24 / Cloudflare check. Apple and macOS Local Web use an App-owned WebKit session, so they do not launch Edge, Chrome, or the user's default browser. Windows/Linux Local Web use a private Chrome/Chromium/Edge session selected from the actual environment. Local Web transfers the verified session and closes the page automatically. Schedule, history, and playback continue through the shared Swift backend rather than browser data tabs.
4. Download and draw a track, import GPX (or an authorized FR24 CSV/KML export in Local Web), inspect altitude / speed profiles, or match the current track against the local route engine.

Flights that have not departed are shown as deep-gray scheduled cards. Because FR24 has no actual playback for them yet, SimNav Studio clearly labels the limitation and can draw a dashed preview generated by the local auto-planner; the dashed line is neither an actual track nor a filed route. Previewing leaves your plan intact. If either airport is missing, the app reports the code instead of substituting another airport.

When a loaded flight reports different actual airports, Query resolves both endpoints and updates Plan once matching succeeds. For dense tracks with reliable terminal samples, matching identifies the complete SID / STAR / Approach first, then fits the enroute airway between procedure boundaries.

Downloaded tracks are cached locally as GPX, playback JSON, and metadata. Query can search the cache, draw or match cached tracks, share GPX, favorite important tracks, open the cache folder, and clear non-favorited downloads.

> **Online enhancement.** FR24 is optional. Local Web keeps its private verification session and copied FR24 state under the independent Local Web data root and never reads the user's normal browser profile. Startup, schedule lookup, history, and playback use the shared Swift FR24 backend without opening browser data pages. A verification window is shown only after the user explicitly chooses **Open FR24 Verification Page**, and it closes after the session is accepted. macOS owns that window through WebKit; Windows/Linux Chromium fallback keeps its randomized DevTools listener on private loopback only. Network, session, or verification failures never block local planning, airport lookup, procedures, nav overlays, or offline maps. SimNav Studio does not bypass Cloudflare or automate CAPTCHA challenges.

<table align="center" width="92%">
  <tr>
    <th align="center">iPhone</th>
    <th align="center">iPad/macOS</th>
  </tr>
  <tr>
    <td align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="Media/workflows/en/night/04-fr24-iphone.webp" /><source media="(prefers-color-scheme: light)" srcset="Media/workflows/en/day/04-fr24-iphone.webp" /><img alt="Draw and inspect an LGAV to EDDM FR24 profile on iPhone" src="Media/workflows/en/day/04-fr24-iphone.webp" height="313" /></picture></td>
    <td align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="Media/workflows/en/night/04-fr24-ipad.webp" /><source media="(prefers-color-scheme: light)" srcset="Media/workflows/en/day/04-fr24-ipad.webp" /><img alt="Draw and inspect an LGAV to EDDM FR24 profile on iPad" src="Media/workflows/en/day/04-fr24-ipad.webp" height="313" /></picture></td>
  </tr>
</table>

</details>

#

<details open>
<summary><strong>5 · Manage offline maps and navigation databases</strong></summary>

Tap the current map in Settings and open **Offline preflight**. Check the applied route, alternate, vector and terrain gaps. It reads the local Atlas index without inspecting external packages or starting a download. Review edition and budget changes before resuming. **Reset & Cleanup** starts with nothing selected, retries individual items and keeps databases, offline maps, aircraft packs, flights and FR24 favorites.

**Choose a base map**

**Aero** is the default online vector map on first launch and after a settings reset. It suppresses 8 clutter source-layer categories and 28 explicit layer IDs. In **Settings → Map Selection → Online Map Source**, choose **Topo Vector** to retain roads and buildings or select a raster map such as **ArcGIS**. Existing selections and offline mode are preserved. If the online vector map fails to load, ArcGIS temporarily takes over without replacing your saved choice. Both vector styles use OpenFreeMap, require WebGL, order terrain semantically beneath water and aeroways, and support native dark aviation vector styling alongside offline Protomaps v4 / OpenMapTiles vector packages.

Use the sliders button at the bottom of the left map toolbar or **Settings → Map Selection → Overlay density**. Choose `-2`, `-1`, `0` (default), `+1`, or `+2` to show fewer or more fixes, labels, and direction arrows. Both controls update together and remember the choice locally. The camera, basemap detail, and planned route stay unchanged. UI zoom, raster clarity and overlay density use matching segmented controls with four, four and five choices respectively; adjustment buttons are 85% of their former height.

The clarity setting appears only for raster sources. On high-density screens, **Map Clarity Offset 0** shows an available preview while finer raster tiles load, unless the browser reports Data Saver. Choose **−1** to reduce traffic. **+1** and **+2** request higher levels up to the source limit. Raster clarity changes image detail, not the map scale or the size of route labels. Airway badges remain attached to their visible segments while zooming and panning.

Map credits sit in the lower-left corner. On narrow or short maps, tap **ⓘ** to read the sources. Tap outside or press Escape to close them. Moving Map and zoom stay on the right, separate from Flight Log accuracy readings.

**Offline Atlas, Aero vector & optional terrain**

1. Open **Settings** → **Manage Offline Maps**.
2. Import PMTiles, MBTiles, SQLite tile stores or legacy tile directories, or create a local **OpenFreeMap vector** package for the current view, a drawn rectangle, or the active route corridor (±10/25/50/100 NM). **Aero vector** is the default offline style; an optional Terrarium DEM package enables terrain shading and calculation-profile sampling.
3. Vector transfer is limited to **3,000 tiles and 50 MB per user-started download**, with no more than four concurrent requests. Limits are enforced against reserved in-flight and received bytes; the preview is an estimate. DEM is optional and has a separate local budget (3,000 tiles / 250 MB). Interrupted packages can resume on their pinned map edition; same-edition vector tiles and DEM tiles deduplicate across packages.
4. Offline mode serves only local package tiles. Missing coverage does not silently fall back to network. Imported map packages remain separate from the shared Atlas store; deleting an Atlas package preserves any tile still referenced elsewhere.

OpenFreeMap source data and attribution follow its [current Terms of Service](https://openfreemap.org/tos/). Optional Terrarium tiles come from [AWS Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) with [Mapzen/Tilezen source credits](https://github.com/tilezen/joerd/blob/master/docs/attribution.md). Public OSM standard tiles are not bulk-downloaded. The picker preview uses local, public-domain [Natural Earth 1:110m land geometry](https://www.naturalearthdata.com/downloads/110m-physical-vectors/110m-land/); it is not part of downloaded map coverage. These general vector/DEM resources are not certified aeronautical charts or terrain-clearance data.

Online map cache and offline packages are managed separately. Clearing the online cache does not remove imported maps or navigation databases.

**Moving Map telemetry & `.simnav` workspace bundles**

1. Tap the bottom-right **Track / Moving Map** button above the zoom controls to open its non-shifting popover, start **Live Telemetry** (polling `/api/telemetry/state` with separate position-freshness expiry), launch a 100% offline **Demo Flight** along the active route (with speed multiplier and pause), or toggle camera follow (with 20% look-ahead and drag auto-unlock / 1-tap recenter via the top-center slim HUD).
2. In **Settings → Simulator Telemetry** (or directly inside the Moving Map popover, which syncs transactionally with Settings), optionally enable the loopback-only (`127.0.0.1`, off by default) UDP listener (default port `49003`) for X-Plane `DATA` binary packets or UTF-8 JSON packets, or push JSON updates over authenticated local HTTP (`POST /api/telemetry/update`).
3. In **Settings → Workspace Backup** (or Plan's exchange drawer), export and restore complete `.simnav` workspace snapshots (airports, route, avoid fixes, procedures, aircraft, and calculation inputs).

**Navigation databases**

1. In **Settings** → **Navigation Database**, tap **Choose s3db**.
2. Pick a `.s3db`, `.sqlite`, `.sqlite3`, or `.db` file from Files; its format must match the [custom navigation-database compatibility](#nav-db-compatible-format) section below.
3. After validation, SimNav Studio switches to the imported database and refreshes route, procedure, and nav-overlay caches. Wait for Files to finish copying before selecting another file. Cancelling the picker or choosing an invalid database leaves the current selection unchanged.

**Appearance and UI scale**

1. Open **Settings** → **Appearance** to follow the system theme or select light/dark mode.
2. **Dark Mode Map** is off by default, so a dark UI keeps the same map source and colors as the light UI. When enabled, SimNav uses native dark styling—switching online `Topo Vector` / `Aero` and offline Protomaps v4 / OpenMapTiles vector packages in place to low-glare dark aviation vector styles without forcing offline vector maps back online, while unsupported raster sources switch to ArcGIS World Dark Gray.
3. UI Zoom provides `-1`, `0`, `+1`, and `+2`; level `0` is the default and every step changes the current device layout by 8%. In Local Web, level `0` / `100%` is 92% of the former level-0 size (an effective browser scale of 82.8%), without changing Apple layout baselines.
4. Text, controls, panels, and map chrome scale together. The geographic map zoom is unchanged; Apple and Local Web execute the same UI source while retaining their platform-specific level-0 baselines. Switching tabs keeps the map and panel at their current sizes, including after you drag the divider.
5. Icon style 1, Day / Default, is the fresh-install default. Settings keeps all three icon styles and their Day/Night High, Default, and Soft variants available.

<a id="nav-db-compatible-format"></a>
<details>
<summary><strong>Custom navigation-database compatibility</strong></summary>

It is recommended to use the PMDG aircraft navigation database
`e_dfd_PMDG.s3db`, or customize a copy of it.

The extension is only a file-picker filter: the imported file must be a valid
**SQLite 3** database using the PMDG-style navigation schema queried by
SimNav Studio. The app copies an import into its sandbox and opens that copy
read-only. It does not convert CSV, JSON, ARINC 424 source text, encrypted
databases, or arbitrary SQLite schemas.

Full route-planning, airport, procedure, and overlay compatibility requires
these tables and their existing PMDG field names:

| Data area | Required tables and principal fields |
|---|---|
| Cycle metadata | `tbl_header` (`current_airac`, `revision`; one header row) |
| Airports | `tbl_airports` (`airport_identifier`, `iata_ata_designator`, `airport_name`, `airport_ref_latitude`, `airport_ref_longitude`) |
| Runways & communications | `tbl_runways` (airport/runway identifiers, threshold coordinates, bearing and dimensions), `tbl_airport_communication` (airport identifier, type, frequency and callsign) |
| Fixes & navaids | `tbl_enroute_waypoints`, `tbl_terminal_waypoints`, `tbl_vhfnavaids`, `tbl_enroute_ndbnavaids`, `tbl_terminal_ndbnavaids` (identifier/name, latitude/longitude and the table's type/frequency fields) |
| Airways | `tbl_enroute_airways` (`route_identifier`, `seqno`, waypoint identifier/coordinates, direction, route type, altitude/course/distance fields) |
| Procedures | `tbl_sids`, `tbl_stars`, `tbl_iaps` (airport/procedure/transition identifiers, `route_type`, `seqno`, waypoint coordinates, path termination, course/arc, altitude/speed and recommended/center-fix fields) |
| ILS | `tbl_localizers_glideslopes` (airport/runway/localizer identifiers, localizer coordinates, bearing and frequency) |

Identifiers should use their normal uppercase ICAO/PMDG values; latitude and
longitude are WGS 84 decimal degrees; procedure and airway sequence values must
sort in flight-path order. Bearings/courses, runway dimensions, altitude fields,
frequencies, route types, and path terminators must retain the units and
semantics of the PMDG schema (the app interprets runway length as feet).
Additional tables and indexes are allowed, but renaming the queried tables or
columns is not.

Before importing, a basic integrity and schema check can be run with:

```bash
sqlite3 -readonly custom.s3db "PRAGMA quick_check;"
sqlite3 -readonly custom.s3db \
  "SELECT current_airac, revision FROM tbl_header LIMIT 1;"
sqlite3 -readonly custom.s3db \
  "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name;"
```

`PRAGMA quick_check` must return `ok`. On import, SimNav Studio validates SQLite
integrity, `tbl_header` cycle metadata, and required core tables and columns
(`tbl_airports`, `tbl_runways`, `tbl_enroute_waypoints`, `tbl_enroute_airways`);
a database missing required core tables or columns is **rejected directly on
import**. Missing optional tables (such as specific navaids, procedures, or ILS
tables) leave only those optional features unavailable. You are responsible for
the accuracy, legality, and import or redistribution rights of every custom
database.

</details>

<table align="center" width="92%">
  <tr>
    <th align="center">iPhone</th>
    <th align="center">iPad/macOS</th>
  </tr>
  <tr>
    <td align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="Media/workflows/en/night/05-settings-iphone.webp" /><source media="(prefers-color-scheme: light)" srcset="Media/workflows/en/day/05-settings-iphone.webp" /><img alt="Aero basemap and overlay density on iPhone" src="Media/workflows/en/day/05-settings-iphone.webp" height="313" /></picture></td>
    <td align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="Media/workflows/en/night/05-settings-ipad.webp" /><source media="(prefers-color-scheme: light)" srcset="Media/workflows/en/day/05-settings-ipad.webp" /><img alt="Aero basemap and overlay density on iPad" src="Media/workflows/en/day/05-settings-ipad.webp" height="313" /></picture></td>
  </tr>
</table>

</details>

<details>
<summary><strong>6 · Record, review and move a flight (v150 source)</strong></summary>

Use the fix-coverage timeline to inspect gaps. Distances beyond reference endpoints do not count as left/right peaks or RMS XTE. For flights above 180,000 fixes only the matching input is sampled; the original log is untouched. Check revision and trim range before export.

1. On a compatible iPhone or iPad, open **Log → Start recording**. Choose precision, optionally enable cabin pressure or attach a plan. Attaching freezes the route at that moment. Uncheck and reselect to use a newer plan. Core Location does not establish a GNSS-only fix. Pressure is stored separately from MSL and HAE.
2. Tap a mark preset to save immediately. Custom marks are saved only on confirmation. Inspect a past point in the profile without interrupting capture; **Go live** restores tracking. Lock Screen controls and Shortcuts offer mark, pause and foreground resume.
3. On all three platforms, import GPX, KML or CSV tracks, or open a saved record. Zoom the plot, annotate a sample, review suggested airports and runways, and compare the track with a plan or recorded FR24 flight. Phase estimates, peak and RMS deviations are for review.
4. Export GPX, 3D KML, CSV, GeoJSON or a themed souvenir PNG. **Sort & manage** also offers year filters, batch deletion and local `.simnavlog` ZIP transfer. The archive includes full untrimmed data, notes, favorites and attached plans. Matching UUIDs are skipped on import. There is no automatic sync.

See [Flight Log](docs/ecosystem.html#sec-06) for limits and interpretation. Mac Catalyst and Local Web review and exchange files; they do not record device locations.

</details>

<a id="architecture"></a>

## Architecture 🏗️

The three platforms share one interface and Swift core. The diagram separates six workflows from six data domains; dashed arrows indicate optional network services.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="Media/architecture/project-architecture-en-dark.webp" />
  <source media="(prefers-color-scheme: light)" srcset="Media/architecture/project-architecture-en-light.webp" />
  <img src="Media/architecture/project-architecture-en-light.webp" alt="SimNav Studio architecture: workflow-first system design" />
</picture>

SimBrief feeds Plan. FR24 feeds Query, which can send a matched route to Plan. Log can also match a recorded track without changing the original. Only the native iOS/iPadOS host acquires positions, independently of the map.

| Principle | Implementation boundary | Result |
|---|---|---|
| **Local-first core** | `PlannerService` + `LocalDataStore` + `MapStore` + `TelemetryService` | Route resolution (including custom coordinates and avoid fixes), procedures, nav-overlay, local maps, loopback Moving Map / demo flight, and database inspection continue without network access. |
| **Procedure-first matching** | actual-airport sync → terminal procedure fit → airway A* → smoothing | Recorded tracks preserve SID / STAR / APPROACH context before enroute matching. |
| **Online as enhancement** | FR24 session, Open-Meteo, AviationWeather METAR/TAF, SimBrief OFP, and Terrarium DEM are dashed optional paths | Network/session failures fall back to saved snapshots or local estimates and do not replace the core workflow. |
| **Typed payload boundaries** | shared `SimNavRuntimeRouter` behind `navplanner://` and localhost HTTP adapters | Each stage returns the same typed payload through WebKit or HTTP without sharing storage internals. |
| **Separate data domains** | Navigation DB, map packages, tile cache, snapshots and plans, telemetry and FR24, plus `FlightLog/log.sqlite` | Clearing caches leaves personal tracks intact. |

<a id="build-from-source"></a>

## Build From Source 🛠️

[Docs Portal](docs/index.html) · [Architecture](docs/architecture.html) · [Map Kernel](docs/map-engine.html) · [Development](docs/development.html) · [Validation &amp; Release](docs/validation-release.html) · [API Reference](docs/reference.html)

Docker needs a running engine. A Chromium host session is optional for core planning and map use; if the FR24 bridge is unavailable, the launcher reports this separately.

### Requirements

- Apple Apps: macOS with Xcode (target compiled in Swift 5.0 language mode), an iOS 17.0-or-later deployment target, and an iPhone / iPad Simulator, Mac Catalyst destination, or physical device
- Local Web from source: macOS 14 or later, Swift 6.1 or later toolchain (SwiftPM manifest `swift-tools-version: 5.10` with pinned `Package.resolved`), and `curl`
- Packaged Local Web: the bundled macOS server runs natively; Windows runs the bundled SwiftNIO `.exe` directly when a Windows-smoked native bundle is included, otherwise it uses Docker Desktop; Linux requires Docker Engine with Compose v2
- Optional local navigation database for private App or Local Web builds

### Quick start

```bash
git clone https://github.com/MDX-Tom/simnav-studio.git
cd simnav-studio
Tools/Signing/setup_local_signing.sh
open NavPlanner.xcodeproj
```

The signing helper reads the Team ID from a valid Apple Development certificate
and writes it only to the Git-ignored
`Config/CodeSigning.local.xcconfig`. If your account cannot provision the public
Bundle Identifier, pass a private override such as
`--bundle-id com.example.simnavstudio`. Simulator builds do not require signing.
For a physical device, first add your Apple Account and create an Apple
Development certificate in Xcode if the helper reports that no identity exists.
If Xcode later reports that no profile is available or that a profile expired,
open **Xcode → Settings → Accounts**, refresh the Apple Account and certificates,
then rerun the helper. Account credentials remain in Xcode and Keychain and must
never be copied into this repository.

The product is branded **SimNav Studio** and appears under the short icon name
**SimNav**. Its Bundle Identifier is `com.mdxtom.simnavstudio`. The existing
`NavPlanner.xcodeproj`, `NavPlanner` scheme, executable, and app-data path names
remain unchanged for source compatibility. Because the Bundle Identifier has
changed, Apple platforms treat this build as a separate app from installations
using the previous identifier; their sandbox data does not migrate automatically.

In Xcode, select the **NavPlanner** scheme, choose an iPhone, iPad, or Mac
Catalyst destination, and run the app. Xcode automatically reads the ignored
local configuration; it does not write the Team ID into the tracked project.

Debug builds work without a database. For planning, optionally place a local database at
`NavPlanner/Resources/Database/navdata.sqlite`, or import one from Settings after
launch. Public release builds do not use that development copy:
`Tools/Release/build_public_release.sh` requires the latest local
`database/e_dfd_PMDG_release.s3db`, validates it, and stages an isolated copy for all three targets. It never replaces the development database. Database files are Git-ignored.

### Run Local Web

The Local Web development entry starts the native server on
`http://127.0.0.1:8010`, serves the canonical App Web resources directly, and
copies the selected database into a separate Local Web data directory:

```bash
Tools/LocalWeb/run.sh
```

In a development checkout the script automatically detects the Git-ignored
`database/e_dfd_PMDG_release.s3db` when present. You can also select inputs
explicitly:

```bash
Tools/LocalWeb/run.sh \
  --database /path/to/navigation.s3db \
  --data-dir /path/to/simnav-web-data \
  --port 8010
```

Press Control-C to stop the server. It binds only to `127.0.0.1`; Host and
Origin are restricted to loopback, and state-changing requests require the
per-process token injected into the shared page. A database imported or selected
in Settings remains active after the native process or container restarts.
Tracked packaging generates `releases/release-<version>/web-bundle/SimNav-Studio-<version>-web.zip`;
it extracts to `SimNav-Studio-<version>-web/` with the macOS, Windows, and Linux launchers. The Windows launcher runs
`simnav-local-web.exe` and its bundled runtime DLLs directly when a
Windows-smoked native bundle is present—without installing Swift or starting
Linux, WSL, or Docker—and otherwise falls back to Docker Desktop. Linux builds
and runs the native Swift executable inside the pinned container. macOS Local Web owns its explicit
FR24 verification window through WebKit and never launches a third-party browser. Windows/Linux use
an isolated Chrome/Chromium/Edge fallback selected from the actual environment only for that explicit
verification action; Linux connects through a private Compose-gateway relay, while Windows uses an
ephemeral authenticated host relay. Normal Query, history, and playback requests use the shared Swift
backend without a browser data page or a second FR24 backend. Chromium fallback keeps its randomized
DevTools port on private loopback; only the private relay can reach it in Docker mode. The v1.0 Web ZIP shares the v132 UI and planning core with the Apple apps.

The browser does not execute Swift itself: each launcher starts a loopback HTTP
process. Hummingbird 2.22.0 is used on macOS/Linux but does not support Windows,
so the Windows executable uses a thin direct SwiftNIO 2.101.3 transport over the
same request processor and `SimNavRuntimeRouter`. This is a native Windows
process, not a Linux server.

<details>
<summary><strong>Command-line build</strong></summary>

```bash
xcodebuild -project NavPlanner.xcodeproj \
  -scheme NavPlanner \
  -configuration Debug \
  -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath /private/tmp/NavPlannerDerived \
  build
```

If `xcode-select` points to Command Line Tools, set the full Xcode developer directory explicitly:

```bash
DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer \
xcodebuild -project NavPlanner.xcodeproj \
  -scheme NavPlanner \
  -configuration Debug \
  -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath /private/tmp/NavPlannerDerived \
  build
```

</details>

### Install the iOS, macOS, and Web Releases

<details>
<summary><strong>Why this matters</strong></summary>

Public GitHub IPA assets must be unsigned sideload packages. They must not
contain a maintainer certificate, Team ID, provisioning profile, account email,
private key, App Store Connect key, xcarchive, or raw build log.

Local Apple Development settings belong only in the Git-ignored
`Config/CodeSigning.local.xcconfig`. The tracked
`Config/CodeSigning.xcconfig` optionally includes that file, so Xcode GUI builds
work locally while a fresh clone and public unsigned builds contain no private
identity. A Mac artifact without private CI credentials is ad-hoc signed and
not notarized; Developer ID/App Store signing, if ever used, must import
credentials only from protected CI secrets. See
[Vol. 7 · Public Release Packaging](docs/validation-release.html#sec-04).

</details>

**Installing the iPhone app requires AltStore, SideStore, Sideloadly, or another
trusted signing workflow that re-signs it with your own account.**

<details>
<summary><strong>Install on iPhone, iPad, Mac, and Local Web</strong></summary>

#### iPhone and iPad

The GitHub IPA is unsigned, contains no maintainer certificate or provisioning
profile, and cannot be installed directly.

1. Download the `-unsigned.ipa` and `SHA256SUMS.txt`, then verify the checksum. The release-root
   checksum file lists exactly the iOS IPA, macOS DMG, and Web ZIP.
2. Import the IPA into AltStore, SideStore, Sideloadly, or another signing tool
   you trust.
3. Let that tool re-sign the IPA with your own Apple Account and install it.
4. Follow the tool and device prompts to trust the resulting local signature;
   enable Developer Mode only when iOS/iPadOS requests it.

Alternatively, you can install directly from local Xcode by running
`Tools/Signing/setup_local_signing.sh`, connecting the device, selecting it as
the internal **NavPlanner** scheme destination, and pressing Run. The generated signing file remains
only on that Mac and is ignored by Git.

#### Mac

1. Download the `-catalyst-adhoc.dmg` and verify its SHA-256.
2. Open the DMG and drag the bundled `SimNav-Studio-<version>-catalyst-adhoc.app` to Applications.
3. On first launch, Control-click the app and choose **Open**. If macOS still
   blocks it, use **System Settings → Privacy & Security → Open Anyway** only
   after verifying the checksum and download source.

The current Mac build is a universal arm64/x86_64 Mac Catalyst app. It is
ad-hoc signed and not notarized, so it does not have Developer ID/Gatekeeper
public-distribution trust; it is not a native AppKit app or a Designed-for-iPad
wrapper.

#### Local Web

Local Web is the third formal release platform. A Web-enabled release places
its launchers and required payload inside `web-bundle/SimNav-Studio-<version>-web.zip`;
after extraction the package root is `SimNav-Studio-<version>-web/`. macOS uses
`run-macos.command`, Linux uses `run-linux.sh`, and Windows uses
`run-windows.ps1`. The macOS launcher prefers its universal native binary;
Windows prefers a packaged native SwiftNIO `.exe` and uses Docker only when that
bundle is absent; Linux builds the same Swift core with Hummingbird in Docker. In Docker mode the
managed FR24 browser stays off-screen on the host and is connected through a restricted host bridge
(private Compose gateway on Linux, authenticated relay on Windows); only the explicit verification
action reveals its window, while all FR24 business logic stays in the shared Swift core. Every container port is
published only to `127.0.0.1`; stop scripts handle recorded native processes or Docker and preserve
the Local Web data root / named volume.
The Web package includes the exact release-selected navigation database shipped in the IPA/DMG and
activates a private copy on first launch. It contains no user map, track, FR24 session, cache, or token;
import additional data you are permitted to use from the browser. Older archives retain their own manifests and checksums.

</details>

<a id="validation"></a>

## Validation & Release Checks ✅

<details>
<summary><strong>Useful local checks</strong></summary>

```bash
node --check NavPlanner/Resources/Web/app.js
node --check NavPlanner/Resources/Web/runtime.js
node --check NavPlanner/Resources/Web/ui-zoom.js
for f in NavPlanner/Resources/Web/{map,pages,shared,diagnostics}/*.js Tools/Parity/*.mjs; do
  node --check "$f"
done
plutil -lint NavPlanner.xcodeproj/project.pbxproj NavPlanner/Support/PrivacyInfo.xcprivacy
swift test --force-resolved-versions
swift build --product simnav-local-web --force-resolved-versions
# Private-data checks: 2608/1 full track regression, 2603/n3 parity fixtures, and release-selected database
SIMNAV_REQUIRE_FULL_DATABASE=1 swift test --force-resolved-versions
python3 Tools/Parity/run_all_parity.py
python3 Tools/Release/verify_archive.py releases/release-1.0.0
node --check docs/assets/docs.js
node --check Tools/Docs/render_architecture_webp.mjs
node Tools/Docs/render_architecture_webp.mjs
python3 Tools/Docs/build_docs.py
python3 Tools/Docs/audit_docs.py
# macOS: verify discovery counts for each suite
swift test --force-resolved-versions --skip-build list > /tmp/simnav-test-list.txt
python3 Tools/Docs/audit_docs.py --swift-list /tmp/simnav-test-list.txt
# In a second terminal, with a disposable full-database Local Web server:
for suite in flight_log workbench offline_atlas map_interaction map_rendering; do
  SIMNAV_ORIGIN=http://127.0.0.1:8010 node "Tools/Parity/$suite.mjs"
done
Tools/LocalWeb/package_web_release.sh --output /tmp/SimNav-Web-check
Tools/LocalWeb/audit_web_release.sh /tmp/SimNav-Web-check --docker-smoke
```

`Tools/Parity` compiles the shared Swift core and checks versioned Route 22, Track 10, and Procedure 6 behavior fixtures after route-planning, track-matching, or procedure-geometry changes.

</details>

<details>
<summary><strong>Release checklist</strong></summary>

- Review `PrivacyInfo.xcprivacy` against actual network, file, cache, and optional FR24 behavior.
- Replace `database/e_dfd_PMDG_release.s3db` with the latest release database; verify its AIRAC, `PRAGMA quick_check`, bundled SHA-256 parity, and compatibility in both the IPA and DMG.
- Confirm licensing and distribution rights for the bundled example database, imported navigation databases, offline map packages, and basemap sources.
- Update version, build number, display name, signing, app icon, and alternate-icon metadata.
- Test on physical iPhone/iPad hardware (portrait, landscape, safe-area dock, focus/keyboard zoom lock) and macOS before public release; automated/headless suites and simulator runs do not replace physical-device or live-network acceptance.
- Verify airplane-mode launch, airport search, airport detail, route planning (including custom coordinates and avoid fixes), procedure drawing, nav-overlay rendering, offline maps (including native dark vector styles and ±50 NM corridor caching), `.pln`/`.fms`/`.rte`/`.gpx`/`.geojson`/`.simnav` exchange, offline demo flight / loopback telemetry, and silent offline fallback for METAR/TAF and SimBrief.
- Verify Apple/macOS Local Web App-owned WebKit and Windows/Linux private-browser FR24 sessions, Cloudflare handling, route query, playback download, GPX/CSV/KML import, profile, failed-download, drawing, matching, sharing, and cache paths.
- Verify all three Web launchers, native Windows SwiftNIO artifact smoke when included, both HTTP transports, Docker loopback publication, data-volume persistence, exact IPA/DMG/Web database parity, and the absence of user data.
- Preserve every different `releases/release-<version>/` directory when building. A same-version rebuild may replace only that version, atomically and only after the new candidate passes all audits.
- Filter Xcode logs by the `NavPlanner` process; beta simulators may print unrelated system-service errors.

</details>

<a id="project-layout"></a>

## Project Layout 🗂️

```text
.github/                       GitHub Actions workflows (Apple Debug, Linux container, Windows native)
Config/                        Public signing xcconfig (local override is Git-ignored)
NavPlanner.xcodeproj/          Xcode project
NavPlanner/
  App/                         SwiftUI app entry, shell, and SimNavShortcuts (App Intents)
  Core/                        Shared database, planner, map store, runtime, TelemetryService, FlightLog, WebBridge
  FlightActivity/              Live Activity attributes, intents and the bilingual iOS/iPadOS widget
  Features/Map/                Active WebView shell and native file handling
  Resources/Web/               Single App + Local Web workspace source
    map/                       Camera, raster, vector runtime, navigation, sprites, label layout, airways
    pages/                     Plan, Airport, Query, Calc, Log, and Settings page modules
    shared/                    Translations, route-exchange helpers and track-data segmentation / binary64 transport
    styles/                    Page, map, responsive and Flight Log (log*.css) styles plus scenario comparison (calculate.css)
    diagnostics/               Debug rendering and performance probes
    vendor/                    Vendored Leaflet, MapLibre GL JS, maplibre-contour, PMTiles
  Support/                     Asset catalog, privacy manifest and en.lproj / zh-Hans.lproj localization
LocalWeb/                      Shared HTTP processor, Hummingbird/SwiftNIO adapters, and SwiftPM tests
Package.swift                  Shared-core and Local Web SwiftPM graph (tools-version 5.10; Swift 6.1+)
Tools/                         Local Web, release, signing, icon, screenshot, parity, and HTML docs tools (`Tools/Docs/`)
docs/                          Offline bilingual HTML docs (`index.html`, 7 volumes, `reader.html`, `reference.html`, `assets/`, 8 PaperBanana SVGs in `figures/`)
Media/                         README hero, 40 workflow screenshots, and PaperBanana architecture WebP exports
```

<a id="data-notice"></a>

## Data & Safety Notice ⚠️

**SimNav Studio is for flight simulation, personal logging, review and learning only. For real-world aviation, always rely on official aeronautical publications, ATC instructions, certified avionics, and current operational procedures.**

SimNav Studio may use third-party or user-supplied materials, including basemaps, airport and procedure data, AIRAC / navigation databases, PMTiles / MBTiles / SQLite packages, and FR24 flight data. These materials may be subject to copyright, database rights, trademarks, platform terms, or redistribution restrictions.

The public GitHub source
repository does **not** include a navigation database: the root `database/`
directory and the development bundle resource are Git-ignored. Each locally generated release
candidate bundles one release-selected example database byte-for-byte in its IPA, DMG, and Web
artifacts, so all three platforms have the same first-launch sample data. The accompanying notice
requires written redistribution permission; the maintainers must not publish any artifact containing
that database until permission is confirmed.

Local Web keeps its writable database and caches separate from the Apple App.
The Web server copies and activates its bundled release database on first launch. Users may later
select their own compatible database through the documented import or mount flow.

This app does not guarantee the accuracy, completeness, availability, or legal status of third-party data. You are responsible for confirming your right to use, import, cache, and distribute each data source.
