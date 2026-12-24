# SimNav Studio Local Web

**Core startup / 核心启动** — Docker fallback requires a running container engine and Compose v2. The optional FR24 browser verification bridge requires a local display/browser; if unavailable, local planning, offline maps, calculations, and telemetry remain fully operational. A previously running server is never forcefully restarted by the launchers.

Docker 兜底方式需要运行中的容器引擎与 Compose v2；缺少桌面或兼容浏览器仅影响可选的 FR24 验证页，不影响本地规划、离线地图、计算与跟飞核心。启动器不会强制重启已运行的服务。

Local Web is the third formal **SimNav Studio** platform alongside iOS/iPadOS and macOS. It serves the single canonical `app/NavPlanner/Resources/Web` workspace (source: `20261224-panel-layout-v140`) and compiles the same Swift core (`SimNavCore`) used by the Apple apps—there is no second frontend or backend implementation.

## Start / 启动

- **macOS**: double-click `run-macos.command`. Uses the bundled universal native server (Hummingbird 2.22.0) by default; Docker is the fallback. Explicit FR24 verification uses an App-owned WebKit window without launching external browsers.
- **Windows**: right-click `run-windows.ps1` → **Run with PowerShell**. When the packaged native SwiftNIO `simnav-local-web.exe` and its runtime DLLs are included, it runs directly as a native Windows process (no Swift toolchain, Linux, WSL, or Docker required); otherwise it falls back to Docker Desktop.
- **Linux**: run `./run-linux.sh`. Builds and runs the native Linux Swift server inside the pinned container image while keeping any optional FR24 Chromium process off-screen until explicit verification.

Open <http://127.0.0.1:8010>. Set `SIMNAV_WEB_PORT` before launching to choose another port. The server binds strictly to loopback (`127.0.0.1`), enforces loopback `Host`/`Origin` validation plus a per-process CSRF write token (`X-SimNav-Token`), and is never exposed to the LAN or Internet.

macOS 双击 `run-macos.command`；Windows 用 PowerShell 运行 `run-windows.ps1`（包含随包原生 SwiftNIO `.exe` 时直接本地运行，无需 Swift/WSL/Docker，缺失时回退 Docker Desktop）；Linux 运行 `./run-linux.sh`。默认访问 <http://127.0.0.1:8010>，仅限本机回环访问。

## Highlights / 核心特性

- **Log → Flight Log / 记录 → 飞行记录本** (v140 source, not the v1.0.0 ZIP / v140 源码，非 v1.0.0 压缩包): Import `.gpx`, `.kml` or `.csv` **tracks** (≤512 MiB) into the local library, explore Global Footprints, auto-detect airports & match to Sim Route, review estimated OOOI phases, ISA cabin altitude and quantified XTE/ΔAlt/ΔDist comparisons, and export GPX, 3D KML, CSV, GeoJSON or local PNG Souvenir Card. Use Plan for GPX **routes**. Local Web does not record browser location or sync with the app. 将 `.gpx/.kml/.csv` **航迹**（≤512 MiB）导入本地记录簿，浏览全球足迹、自动识别起降并反推模拟航路、复盘 OOOI 阶段/独立 ISA 客舱高度/量化偏航对照，并导出 GPX、3D KML、CSV、GeoJSON 或本地 PNG 纪念卡。GPX **航路**请在「计划」页导入。Local Web 不采集浏览器位置，也不与 App 自动同步。
- **Aero / 航空图**: the default vector map on first launch. Existing map preferences are preserved. Choose overlay density from −2 to +2 on the map or in Settings. 首次启动默认使用航空矢量图，升级保留已有图源；在地图或设置中选择五档叠加层密度，默认 0。
- **Local-first route & procedure core**: automatic and `***` segment planning, custom lat/lon fixes (`5030N/02000W`), `avoid_fixes` visual exclusion, ETOPS 60/120/180 rings, ARINC 424 RF/AF procedures, and Procedure-First track matching.
- **Simulator exchange & SimBrief**: bidirectional MSFS `.pln`, X-Plane `.fms`, PMDG `.rte`, GPX, GeoJSON, and `.simnav` workspace bundles, plus optional read-only SimBrief OFP import.
- **Maps, native dark vectors & corridors**: continuous floating-point camera, OpenFreeMap `Topo Vector`/`Aero` & offline Protomaps v4/OpenMapTiles native dark aviation vector styles, and ±50 NM route corridor packs (tiles + Terrarium DEM + offline weather snapshots).
- **Flight calculation & live Moving Map**: SimBrief-style 3-band profile, real upper-air OAT/ISA & live METAR/TAF runway wind components (degrading silently offline), real great-circle `ALTN` fuel, Cost Index, step-altitude overrides, custom JSON performance packs, plus loopback `127.0.0.1:49003` UDP (macOS/Linux) / authenticated HTTP push (`POST /api/telemetry/update`, all platforms including Windows) and 100% offline Demo Flight.

## Data Root, Navigation Database & FR24 / 数据根、导航库与 FR24

- The Local Web data root is completely isolated from the Apple apps. On first launch the server copies the bundled release `Database/navdata.sqlite` (byte-identical to the matching IPA/DMG release) into the independent Web data root and activates it automatically.
- Databases later imported in Settings persist across process restarts, container restarts, and package upgrades; **Restore bundled database** reverts to the bundled release copy. No user maps, tracks, cookies, FR24 sessions, caches, tokens, or logs are shipped in this package.
- FR24 lookup, history, and playback run through the shared Swift `FR24Service` without an official API key or browser data tabs. Only if FR24 challenges a session and you explicitly click **Open FR24 Verification Page** does Local Web show its isolated verification window (App-owned WebKit on macOS; private loopback-CDP Chrome/Chromium/Edge on Windows/Linux, bridged via the private Compose gateway on Linux or an ephemeral authenticated PowerShell relay on Windows), then syncs and closes it automatically. SimNav Studio never reads your normal browser profile, never bypasses Cloudflare, and never automates CAPTCHAs.

## Stop, Upgrade & Integrity / 停止、升级与完整性

- Use the matching `stop-*` script (`stop-macos.command`, `stop-windows.ps1`, `stop-linux.sh`) to stop a recorded native process (verifying executable path before stopping) or the Docker fallback. Pressing `Control-C` in a native terminal also stops it cleanly.
- Stopping preserves all Local Web data and the named Docker volume `simnav-studio-web-data`. To upgrade, replace this directory with a newer verified package and run the launcher again—never copy an older `app/` tree into a newer release.
- `SHA256SUMS.txt` covers every shipped file except itself. `web-manifest.json` records the source revision, HTTP transports (Hummingbird / SwiftNIO), bundled database metadata, and included native binaries. The shipped `Package.swift` and SwiftPM tests remain directly runnable on every supported host.
