"""Live-searchable reference datasets for docs/reference.html."""

from __future__ import annotations

# One row per SimNavRuntimeRouter.coreRoutes descriptor, plus Local Web's /healthz.
API_ROUTES = [
    # Health
    ("GET", "/healthz", "LocalWebRequestProcessor", "web", "回环 Host/Origin（零阻塞直出）", "Loopback Host/Origin (zero-blocking fast path)", "服务健康探针，返回 {\"status\":\"ok\"}", "Health probe returning {\"status\":\"ok\"}"),
    # Navigation & Airport queries
    ("GET", "/api/header", "PlannerService", "core", "GET/HEAD（脱敏路径）", "GET/HEAD (sanitized paths)", "返回当前活动数据库状态、AIRAC 周期、revision 与名称", "Active database status, AIRAC cycle, revision & filename"),
    ("GET", "/api/search", "PlannerService", "core", "GET/HEAD", "GET/HEAD", "按 ?q= 模糊检索机场、航点与导航台", "Search airports, waypoints, and navaids via ?q="),
    ("GET", "/api/airport/{ident}", "PlannerService", "core", "GET/HEAD", "GET/HEAD", "机场详情：坐标、跑道、通信频率与按 group_identifier 分组的 SID/STAR/APPROACH 摘要", "Airport detail: coords, runways, comms, and grouped SID/STAR/APPROACH summaries"),
    ("POST", "/api/airport/detect", "PlannerService", "core", "POST + X-SimNav-Token", "POST + X-SimNav-Token", "按航迹起终点坐标与航向匹配最近本地 PMDG 机场及跑道（供飞行记录本自动识别起降）", "Matches track start/end coordinates & course against local PMDG airports/runways for Flight Log"),
    ("GET", "/api/procedure/{type}/{airport}/{procedure}/{transition}", "PlannerService", "core", "GET/HEAD", "GET/HEAD", "单条程序完整几何（items、path、primary_path、missed_path、RF/AF 弧线与等待航线）", "Single procedure geometry (items, path, primary_path, missed_path, RF/AF arcs & holds)"),
    ("POST", "/api/procedure-preview/{type}/{airport}", "PlannerService", "core", "POST + X-SimNav-Token", "POST + X-SimNav-Token", "单次 SQLite 查询（400 分块）批量合成指定跑道筛选下的多条程序总览几何", "Batch-synthesizes multi-procedure runway overview geometry in 400-ID chunks"),
    ("GET", "/api/airway/{airway}", "PlannerService", "core", "GET/HEAD", "GET/HEAD", "查询单条航路的完整航段与端点坐标", "Returns full segment geometry and endpoints for a single airway"),
    ("GET", "/api/nav-overlay", "OverlayIndex + PlannerService", "core", "GET/HEAD", "GET/HEAD", "按视口 bounds/zoom/generation 返回导航叠加层；z<6 支持 airways=packed-v1（SNM1 52B 二进制）与 rows-v1", "Viewport nav overlay; below z6 supports airways=packed-v1 (SNM1 52B binary) & rows-v1"),
    # Route & Track Matching
    ("GET", "/api/route/resolve", "PlannerService", "core", "也接受 POST + X-SimNav-Token", "Also accepts POST + X-SimNav-Token", "解析起降/跑道/航路串（留空自动规划、*** 分段、5 种经纬度自定义点、avoid/avoid_fixes 绕飞）", "Resolves route (blank auto-plan, *** bridge, 5 lat/lon custom fixes, avoid/avoid_fixes)"),
    ("POST", "/api/route/track-match", "PlannerService", "core", "POST + X-SimNav-Token", "POST + X-SimNav-Token", "对任意轨迹点列执行 Procedure-First 拟合与 A* 航路匹配", "Runs Procedure-First terminal matching and enroute A* bridging on track points"),
    ("GET", "/api/route/fr24-match", "FR24Service + PlannerService", "apple", "Local Web 返回 405，请用 POST", "Local Web returns 405; use POST", "核心保留按查询参数拟合 FR24 轨迹的入口", "Core variant accepting FR24 matching parameters in the query string"),
    ("POST", "/api/route/fr24-match", "FR24Service + PlannerService", "core", "强制 POST + Token（Local Web 禁 GET）", "POST-only + Token (GET rejected on Local Web)", "对指定 FR24 缓存或下载航班执行实际机场同步与航路拟合", "Matches a downloaded/cached FR24 track after syncing actual airports"),
    # Database Management
    ("GET", "/api/databases/list", "LocalDataStore", "core", "GET/HEAD（脱敏路径）", "GET/HEAD (sanitized paths)", "列出可用导航数据库列表、文件大小与活动状态", "Lists available nav databases, sizes, and active selection"),
    ("POST", "/api/databases/import", "LocalDataStore", "security", "POST + Token · 流式上限 8 GiB", "POST + Token · Streaming cap 8 GiB", "校验 PRAGMA quick_check 与必需 PMDG 核心表后导入并激活新导航库", "Validates PRAGMA quick_check & required PMDG tables, then imports & activates DB"),
    ("POST", "/api/databases/select", "LocalDataStore", "core", "POST + X-SimNav-Token", "POST + X-SimNav-Token", "切换当前活动导航库并刷新连接 UUID 身份使旧缓存失效", "Switches active DB and rotates connection UUID to invalidate stale caches"),
    ("POST", "/api/databases/delete", "LocalDataStore", "core", "POST + X-SimNav-Token", "POST + X-SimNav-Token", "删除未使用的用户数据库（禁止删除当前活跃库与内置基准库）", "Deletes an inactive user database (protects active and bundled copies)"),
    ("POST", "/api/databases/restore-bundled", "LocalDataStore", "core", "POST + X-SimNav-Token", "POST + X-SimNav-Token", "恢复随 App/发布包附带的基准 navdata.sqlite", "Restores the bundled baseline navdata.sqlite"),
    # Offline Maps
    ("GET", "/api/offline-maps", "MapStore", "core", "GET/HEAD", "GET/HEAD", "列出离线地图包（含唯一 ID、格式、bounds、zoom、vector_layers 与 vector_schema）与可下载源", "Lists offline map packs (ID, format, bounds, zoom, vector_layers, vector_schema) & providers"),
    ("POST", "/api/offline-maps/import", "MapStore", "security", "POST + Token · 流式上限 64 GiB", "POST + Token · Streaming cap 64 GiB", "导入 PMTiles v3 / MBTiles / SQLite 离线地图包并探测矢量 Schema", "Imports PMTiles v3 / MBTiles / SQLite map packs and probes vector schema"),
    ("POST", "/api/offline-maps/select", "MapStore", "core", "POST + X-SimNav-Token", "POST + X-SimNav-Token", "切换当前激活的离线地图资源", "Selects active offline map resource"),
    ("POST", "/api/offline-maps/delete", "MapStore", "core", "POST + X-SimNav-Token", "POST + X-SimNav-Token", "删除指定离线地图资源", "Deletes an offline map resource"),
    ("POST", "/api/offline-maps/compact", "MapStore", "core", "POST + X-SimNav-Token", "POST + X-SimNav-Token", "压缩/整理离线存储", "Compacts offline map storage"),
    ("POST", "/api/offline-maps/download", "MapStore", "core", "POST + X-SimNav-Token", "POST + X-SimNav-Token", "按框选区域或 ±50 NM 航路走廊启动异步离线 SQLite 瓦片包下载", "Starts async regional or ±50 NM route-corridor offline tile download"),
    ("POST", "/api/offline-maps/cancel", "MapStore", "core", "POST + X-SimNav-Token", "POST + X-SimNav-Token", "取消进行中的离线地图下载任务", "Cancels an in-progress offline download job"),
    ("GET", "/api/offline-maps/tile/{z}/{x}/{y}", "MapStore", "core", "GET/HEAD", "GET/HEAD", "从当前激活离线包读取瓦片（缺块返回透明占位）", "Reads a tile from the active offline resource (transparent fallback on miss)"),
    ("GET", "/api/offline-maps/resource/{name}/{z}/{x}/{y}", "MapStore", "core", "GET/HEAD", "GET/HEAD", "按指定资源 ID/名称读取 MBTiles/SQLite/目录瓦片（自动 gunzip MVT）", "Reads a tile from a named resource (auto-gunzips compressed MVT)"),
    ("GET", "/api/offline-maps/pmtiles/{name}.pmtiles", "MapStore + RuntimeFileBody", "core", "GET/HEAD（支持 HTTP Range）", "GET/HEAD (HTTP Range streaming)", "通过 RuntimeFileBody 零内存缓冲逐块流式响应 PMTiles HTTP Range 请求", "Streams PMTiles HTTP Range chunks via RuntimeFileBody without buffering full file"),
    # Online Map Cache & Terrain DEM
    ("GET", "/api/map-cache/status", "OnlineTileCache", "core", "GET/HEAD", "GET/HEAD", "返回在线瓦片缓存磁盘占用、文件数、队列与配额状态", "Returns online tile cache bytes, file count, queue depth, and quota"),
    ("GET", "/api/map-cache/ready", "OnlineTileCache", "core", "GET/HEAD", "GET/HEAD", "批量探测最多 96 项热缓存瓦片状态（0 目标就绪 / 1 父图可用 / -1 未缓存）", "Batch-probes up to 96 hot tiles (0 target hit, 1 parent hit, -1 miss)"),
    ("POST", "/api/map-cache/clear", "OnlineTileCache", "core", "POST + X-SimNav-Token", "POST + X-SimNav-Token", "清空 MapCacheV3 在线瓦片缓存（绝不影响离线包与导航数据库）", "Clears MapCacheV3 online tiles only (never touches offline packs or nav DBs)"),
    ("GET", "/api/map-cache/{provider}/{z}/{x}/{y}", "OnlineTileCache", "online", "GET/HEAD（支持 /demand/<gen>/<consumer>）", "GET/HEAD (supports /demand/<gen>/<consumer>)", "获取/调度在线栅格瓦片（arcgis / arcgis-dark / openstreetmap / opentopomap / google）", "Serves or schedules online raster tiles with generation-based priority eviction"),
    ("GET", "/api/terrain/terrarium/{z}/{x}/{y}.png", "OnlineTileCache", "online", "GET/HEAD", "GET/HEAD", "代理并缓存 AWS Terrarium RGB 高程 PNG（冷未命中立即返 QUEUED/PENDING 占位头）", "Proxies/caches Terrarium RGB elevation PNG (returns QUEUED/PENDING header on cold miss)"),
    # Weather, METAR, SimBrief (v122)
    ("GET", "/api/weather/open-meteo", "WeatherProxy", "online", "GET/HEAD", "GET/HEAD", "代理 Open-Meteo 气压层风温云雨（single-flight、5m fresh / 30m stale、X-Weather-Cache 头）", "Proxies Open-Meteo pressure-level weather (single-flight, 5m fresh / 30m stale)"),
    ("GET", "/api/weather/metar", "WeatherProxy", "v122", "只读 GET/HEAD（免 Token；非 GET 返 405）", "Read-only GET/HEAD (no token; 405 otherwise)", "代理 AviationWeather.gov 实时 METAR/TAF（5m 缓存 128 项、8s 超时、1 MiB 上限、离线静默降级）", "Proxies AviationWeather METAR/TAF (5m/128 cache, 8s timeout, 1 MiB cap, silent fallback)"),
    ("GET", "/api/simbrief/ofp", "WeatherProxy", "v122", "只读 GET/HEAD（免 Token；非 GET 返 405）", "Read-only GET/HEAD (no token; 405 otherwise)", "凭 ?username=PilotID 只读拉取 SimBrief OFP JSON（10s 超时、4 MiB 上限、自动 lbs→kg）", "Fetches SimBrief OFP JSON by Pilot ID (10s timeout, 4 MiB cap, auto lbs→kg)"),
    # Moving Map Telemetry (v122)
    ("GET", "/api/telemetry/state", "TelemetryService", "v122", "只读 GET/HEAD（免 Token；非 GET 返 405）", "Read-only GET/HEAD (no token; 405 otherwise)", "返回实时遥测状态快照与最多 1,200 点去重尾迹", "Returns live aircraft telemetry snapshot and up to 1,200 trail points"),
    ("POST", "/api/telemetry/config", "TelemetryService", "v122", "强制 POST + X-SimNav-Token", "POST-only + X-SimNav-Token", "启停仅绑定 127.0.0.1 的本机 UDP 监听（默认 49003）或清空尾迹", "Toggles loopback 127.0.0.1 UDP listener (default 49003) or clears trail"),
    ("POST", "/api/telemetry/update", "TelemetryService", "v122", "强制 POST + X-SimNav-Token（4 MiB 上限）", "POST-only + X-SimNav-Token (4 MiB cap)", "接收伴侣脚本推送的有限坐标 JSON 更新地图与 Calc 剖面（越界坐标拒返 400）", "Ingests finite telemetry JSON from local bridges (rejects out-of-range coords with 400)"),
    # Flight Log: Local Web library only, not the native device bridge.
    ("POST", "/api/log", "FlightLogService", "web", "POST + X-SimNav-Token（含读取）", "POST + X-SimNav-Token, including reads", "飞行记录本本地库：JSON action 仅限 list、open、edit、delete、export、footprints；不控制采集", "Local Flight Log library only: JSON action list, open, edit, delete, export or footprints; no recorder controls"),
    ("POST", "/api/log/import", "FlightLogService", "web", "POST + X-SimNav-Token + X-SimNav-Filename（.gpx/.kml/.csv，≤512 MiB）", "POST + X-SimNav-Token + X-SimNav-Filename (.gpx/.kml/.csv, ≤512 MiB)", "流式发送 GPX / KML / CSV 航迹原始文件（非 multipart），存为本地新记录，不改计划", "Stream raw GPX / KML / CSV track bytes (not multipart) into a new local Flight Log entry without changing the plan"),
    # FR24 Cache, Access, Verification & Query
    ("GET", "/api/fr24/cache/status", "FR24Service", "online", "GET/HEAD", "GET/HEAD", "返回 FR24 本地下载缓存条目数、收藏数与磁盘体积", "FR24 local cache count, favorites, and disk size"),
    ("GET", "/api/fr24/cache/list", "FR24Service", "online", "GET/HEAD", "GET/HEAD", "检索本地已缓存 FR24 轨迹元数据列表", "Lists and filters locally cached FR24 track metadata"),
    ("GET", "/api/fr24/cache/file/{cacheKey}", "FR24Service", "online", "GET/HEAD", "GET/HEAD", "读取单条缓存轨迹的 GPX 或 playback JSON", "Reads cached GPX or playback JSON by cacheKey"),
    ("POST", "/api/fr24/cache/delete", "FR24Service", "online", "POST + X-SimNav-Token", "POST + X-SimNav-Token", "删除单条缓存轨迹", "Deletes a single cached FR24 track"),
    ("POST", "/api/fr24/cache/favorite", "FR24Service", "online", "POST + X-SimNav-Token", "POST + X-SimNav-Token", "切换缓存轨迹收藏标记（防止被批量清理）", "Toggles favorite protection on a cached track"),
    ("POST", "/api/fr24/cache/share", "FR24Service", "online", "POST + X-SimNav-Token", "POST + X-SimNav-Token", "准备 GPX 文件供系统分享或导出", "Prepares cached GPX file for native sharing/download"),
    ("POST", "/api/fr24/cache/clear", "FR24Service", "online", "POST + X-SimNav-Token", "POST + X-SimNav-Token", "清理所有未收藏的 FR24 下载缓存", "Clears all non-favorited FR24 downloads"),
    ("GET", "/api/fr24/access/status", "FR24Service", "online", "GET/HEAD", "GET/HEAD", "查询当前 FR24 私有会话状态与可用性", "Reports private FR24 session status and readiness"),
    ("POST", "/api/fr24/access/probe", "FR24Service", "online", "POST + X-SimNav-Token", "POST + X-SimNav-Token", "用共享 Swift 后端探测当前 FR24 会话是否有效", "Probes private FR24 session validity via shared Swift backend"),
    ("POST", "/api/fr24/access/update", "FR24Service", "online", "POST + X-SimNav-Token", "POST + X-SimNav-Token", "保存更新后的 FR24 会话凭据至隔离 Config/fr24-session.json", "Persists updated FR24 session to isolated Config/fr24-session.json"),
    ("POST", "/api/fr24/access/clear", "FR24Service", "online", "POST + X-SimNav-Token", "POST + X-SimNav-Token", "清除本机 FR24 私有会话状态", "Clears private FR24 session state"),
    ("POST", "/api/fr24/browser/open", "LocalWebFR24BrowserFetch / WebKit", "security", "POST + X-SimNav-Token", "POST + X-SimNav-Token", "用户显式触发：打开隔离 WebKit（macOS）或私有回环 CDP Chromium（Win/Linux）验证窗", "Explicit user action: opens isolated WebKit (macOS) or private loopback CDP Chromium (Win/Linux)"),
    ("POST", "/api/fr24/browser/sync", "FR24Service", "security", "POST + X-SimNav-Token", "POST + X-SimNav-Token", "从隔离验证窗口回传已通过的会话并自动关闭验证窗", "Syncs verified session from isolated verification window and closes it"),
    ("GET", "/api/fr24/browser/status", "FR24Service", "online", "GET/HEAD", "GET/HEAD", "查询验证浏览器桥可用性与当前窗口状态", "Reports verification browser bridge availability and state"),
    ("GET", "/api/fr24/search", "FR24Service", "online", "GET/HEAD", "GET/HEAD", "按起降机场查最近 10 个航班（IATA/ICAO 回退重试并保留单边成功分支）", "Queries recent flights for airport pair with IATA/ICAO retry fallback"),
    ("GET", "/api/fr24/history", "FR24Service", "online", "GET/HEAD", "GET/HEAD", "查询指定航线历史记录", "Queries flight history for a route"),
    ("GET", "/api/fr24/manual-history", "FR24Service", "online", "GET/HEAD", "GET/HEAD", "按航班号直接查询 FR24 flight list（起降可留空，匹配前自动回填实际机场）", "Manual flight-number lookup (airports optional; actual airports backfilled before match)"),
    ("POST", "/api/fr24/download", "FR24Service", "online", "POST + X-SimNav-Token", "POST + X-SimNav-Token", "下载指定 flightId 的完整 playback 轨迹并缓存为 GPX + JSON", "Downloads playback track for flightId and caches as GPX + JSON"),
]

SOURCE_MODULES = [
    # Apple App
    ("NavPlanner/App/NavPlannerApp.swift", "apple", "SwiftUI App 生命周期入口", "SwiftUI app lifecycle entry point"),
    ("NavPlanner/App/AppEnvironment.swift", "apple", "共享 Swift 业务服务容器与原生事件分发", "Shared Swift core service container & native event dispatcher"),
    ("NavPlanner/App/FlightLogController.swift", "apple", "应用级飞行记录本控制器：串行处理采集、一键启动授权、状态切换、PNG 纪念卡分享和写入；Catalyst 只管理记录库", "App-wide Flight Log controller serializing samples, one-tap authorization start, PNG souvenir sharing and writes; library only on Catalyst"),
    ("NavPlanner/App/FlightLogLocationSource.swift", "apple", "iPhone / iPad 的 Core Location 定位、CLBackgroundActivitySession 锁屏保活、三档精度（auto/max/best）与可选 Always 升级及独立舱压采集", "iPhone/iPad Core Location, CLBackgroundActivitySession lock-screen continuity, 3-tier accuracy (auto/max/best), optional Always upgrade & independent cabin pressure"),
    ("NavPlanner/App/FlightLogActivity.swift", "apple", "本机发起、合并更新与结束飞行记录本实时活动", "Starts, coalesces updates to and ends the local Flight Log Live Activity"),
    ("NavPlanner/FlightActivity/FlightLogAttributes.swift", "apple", "主应用与小组件共享的实时活动状态、过期时间与记录链接", "Shared Live Activity state, freshness rules and link to the log entry"),
    ("NavPlanner/FlightActivity/FlightLogWidget.swift", "apple", "FlightLog 扩展：锁屏与灵动岛显示，不采集定位", "FlightLog WidgetKit extension: Lock Screen and Dynamic Island display, not a location source"),
    ("NavPlanner/App/AppRootView.swift", "apple", "主窗口壳层、文件导入/分享弹窗与 FR24 验证 Sheet", "Root window shell, file pickers, share sheets, and FR24 verification sheet"),
    ("NavPlanner/App/SimNavShortcuts.swift", "v122", "Apple Shortcuts（AppIntents）：PlanFlightRouteIntent 与冷启动路由投递", "Apple Shortcuts (AppIntents): PlanFlightRouteIntent & cold-launch route handoff"),
    ("NavPlanner/Features/Map/MapContainerView.swift", "apple", "SwiftUI 地图容器与系统主题同步", "SwiftUI map host container and system appearance sync"),
    ("NavPlanner/Features/Map/MapWebView.swift", "apple", "唯一活跃 WKWebView 封装、fileURL 加载、快捷键回调与模拟器调试注入", "Active WKWebView wrapper, fileURL loader, shortcut callback & simulator debug hook"),
    # Swift Core
    ("NavPlanner/Core/Runtime/SimNavRuntimeRouter.swift", "core", "传输无关统一路由表（58 条 coreRoutes）与响应组装", "Transport-neutral router (58 coreRoutes) & response dispatcher"),
    ("NavPlanner/Core/FlightLog/FlightLogModels.swift", "core", "飞行记录本数据模型（含 OOOI 阶段摘要、全球足迹索引）、FlightLogSource 协议与预留的 verifiedGNSS 来源", "Flight Log data models (incl. OOOI phase summary & footprints index), FlightLogSource protocol & reserved verifiedGNSS provenance"),
    ("NavPlanner/Core/FlightLog/FlightLogAnalysis.swift", "core", "按测量时间校验样本、分段、估算 OOOI/TOC/TOD 飞行阶段、独立 ISA 客舱高度换算与足迹 Douglas-Peucker 抽稀", "Validates fixes by time, splits segments, estimates OOOI/TOC/TOD phases, computes independent ISA cabin altitude & simplifies footprint tracks"),
    ("NavPlanner/Core/FlightLog/FlightLogStore.swift", "core", "独立可写 SQLite WAL 记录库（iOS WAL/SHM 文件保护）：事务提交批次与摘要，按序重建记录", "Separate writable SQLite WAL library (with iOS WAL/SHM file protection): atomic batch/summary commits & ordered reconstruction"),
    ("NavPlanner/Core/FlightLog/FlightLogService.swift", "core", "录制计时、中断恢复、全球足迹聚合、记录库操作与分页读取", "Recording clock, interruption recovery, global footprints aggregation, library commands & paginated reads"),
    ("NavPlanner/Core/FlightLog/FlightLogExchange.swift", "core", "分段 GPX / KML / CSV 航迹导入、选段与 GPX / 3D KML 2.2 / CSV / GeoJSON 导出", "Segmented GPX / KML / CSV track import, range selection & GPX / 3D KML 2.2 / CSV / GeoJSON export"),
    ("NavPlanner/Core/Runtime/RuntimeResponse.swift", "core", "RuntimeResponse 与流式零缓冲大 Range 载体 RuntimeFileBody", "RuntimeResponse and streaming zero-buffer Range carrier RuntimeFileBody"),
    ("NavPlanner/Core/Runtime/SimNavWebResourceStore.swift", "core", "共享静态 Web 资源安全读取、MIME 映射与路径穿越防护", "Safe static Web asset reader, MIME mapping & path-traversal protection"),
    ("NavPlanner/Core/Runtime/WeatherProxy.swift", "online", "Open-Meteo single-flight 代理、AviationWeather METAR/TAF 与 SimBrief OFP 代理", "Open-Meteo single-flight proxy, AviationWeather METAR/TAF & SimBrief OFP proxy"),
    ("NavPlanner/Core/Runtime/TelemetryService.swift", "v122", "线程安全遥测快照（独立 positionUpdatedAt/positionFresh 与空值观测、formatterLock 复用 ISO8601DateFormatter）、127.0.0.1:49003 POSIX UDP、HTTP 推流与 1,200 点尾迹", "Thread-safe telemetry snapshot (separate positionUpdatedAt/positionFresh, nullable metrics, formatterLock ISO8601DateFormatter), 127.0.0.1:49003 POSIX UDP, HTTP push & 1,200-pt trail"),
    ("NavPlanner/Core/LocalDataStore/LocalDataStore.swift", "core", "三队列只读连接池、UUID 切库失效、PMDG 核心表导入校验与 .active-database 管理", "3-lane read pool, UUID switch invalidation, PMDG schema validation & .active-database"),
    ("NavPlanner/Core/LocalDataStore/SQLiteDatabase.swift", "core", "跨平台 SQLite3/CSQLite 轻量只读封装与协作取消钩子", "Cross-platform SQLite3/CSQLite read-only wrapper with cancellation hooks"),
    ("NavPlanner/Core/PlannerCore/PlannerService.swift", "core", "A* 航路规划与分段检索、自定义坐标、绕飞排除、计划航段方向、RF/AF 程序几何、Procedure-First 拟合及跨日界线解缠绕", "A* routing and airway section lookup, custom/avoid fixes, leg-relative airway direction, RF/AF geometry, Procedure-First track matching & antimeridian unwrap"),
    ("NavPlanner/Core/PlannerCore/OverlayIndex.swift", "core", "按需空间索引、坐标端点关联、断点过滤与 SNM1 52B 编码", "On-demand spatial index, segment-break filtering, coordinate-correct endpoints & SNM1 binary encoding"),
    ("NavPlanner/Core/MapStore/MapStore.swift", "core", "离线地图管理：PMTiles v3 127B 头、MBTiles gunzip、SQLite 魔数探测、vector_schema 归类与下载器", "Offline map store: PMTiles v3 127B header, MBTiles gunzip, SQLite magic, vector_schema & downloader"),
    ("NavPlanner/Core/MapStore/OnlineTileCache.swift", "online", "6 类在线瓦片/DEM 调度、8 worker、384 队列 LRU、48 任务会话轮换与 512 MiB 磁盘配额", "6-provider online tile/DEM cache, 8 workers, 384-slot LRU, 48-task session rotation & 512 MiB quota"),
    ("NavPlanner/Core/FR24/FR24Service.swift", "online", "共享 FR24 航线查询、IATA/ICAO 回退、playback 下载与本地 GPX/JSON 缓存", "Shared FR24 lookup, IATA/ICAO retry fallback, playback downloads & GPX/JSON cache"),
    ("NavPlanner/Core/WebBridge/NavPlannerSchemeHandler.swift", "apple", "Apple WKURLSchemeHandler 三队列（light 12 / heavy 4 / network 4）、请求快照与 SchemeTaskContext 序列化生命周期守卫", "Apple WKURLSchemeHandler 3 queues (light 12 / heavy 4 / network 4), request snapshotting & SchemeTaskContext serialized lifecycle"),
    ("NavPlanner/Core/WebBridge/MapBridgeScriptHandler.swift", "apple", "文件、分享、图标和 FR24 原生桥；受信主页面通过 WKScriptMessageHandlerWithReply 调用 flightLog", "Native pickers, sharing, icons and FR24; flightLog via WKScriptMessageHandlerWithReply for the trusted main frame"),
    # Local Web
    ("LocalWeb/Sources/SimNavLocalWebCLI/SimNavLocalWebCLI.swift", "web", "simnav-local-web 可执行入口；Windows 测试单独链接服务模块，避免与 XCTest 的 main 冲突", "simnav-local-web entry point; Windows tests link the server module without a second main"),
    ("LocalWeb/Sources/SimNavLocalWeb/LocalWebRequestProcessor.swift", "security", "回环 Host/Origin、CSRF Token、方法 405；JSON 4 MiB、GPX 512 MiB、导航库 8 GiB、离线图 64 GiB", "Loopback Host/Origin, CSRF token, 405 checks; caps: JSON 4 MiB, GPX 512 MiB, DB 8 GiB, maps 64 GiB"),
    ("LocalWeb/Sources/SimNavLocalWeb/LocalWebHTTPServer.swift", "web", "macOS/Linux Hummingbird 2.22.0 适配器、/healthz 直出与独立有界阻塞池", "macOS/Linux Hummingbird 2.22.0 adapter, /healthz fast path & bounded worker pools"),
    ("LocalWeb/Sources/SimNavLocalWeb/NIOHTTPServer.swift", "web", "Windows 原生（及跨平台可选）SwiftNIO 2.101.3 适配器、双池与 Keep-Alive 串行化", "Windows native (& optional cross-platform) SwiftNIO 2.101.3 adapter with Keep-Alive serialization"),
    ("LocalWeb/Sources/SimNavLocalWeb/LocalWebSettings.swift", "web", "环境变量与 CLI 参数加载（SIMNAV_WRITE_TOKEN 优先于 --write-token）", "Env var & CLI loader (SIMNAV_WRITE_TOKEN prioritized over --write-token)"),
    ("LocalWeb/Sources/SimNavLocalWeb/LocalWebFR24WebKitVerification.swift", "apple", "macOS Local Web 专用 App 自有 WebKit FR24 验证窗口", "macOS Local Web App-owned WebKit FR24 verification window"),
    ("LocalWeb/Sources/SimNavLocalWeb/LocalWebFR24BrowserFetch.swift", "security", "Windows/Linux 隔离 Chromium/Edge 私有回环 CDP 适配器与中继支持", "Windows/Linux isolated Chromium/Edge private-loopback CDP adapter & relays"),
    # Web UI
    ("NavPlanner/Resources/Web/app.js", "core", "工作台总装配、航路交互、ETOPS、航路重载恢复、跟飞与演示", "Workbench orchestration, airway UI, reload recovery, ETOPS rings & live/demo telemetry"),
    ("NavPlanner/Resources/Web/runtime.js", "core", "Apple/Browser 平台抽象（文件导入导出、工作区内存恢复、剪贴板与 CSRF/API origin）", "Apple/Browser abstraction (file I/O, in-memory active-workspace restore, clipboard & CSRF/API origin)"),
    ("NavPlanner/Resources/Web/map/camera.js", "core", "连续浮点投影相机、滚轮/触控板/双指统一手势、跨区多指防误触（isInteractiveMapSurfaceTarget）与 Leaflet 1.9 内部钩子封装", "Continuous floating-point camera, unified wheel/pinch gestures, cross-surface pinch guard (isInteractiveMapSurfaceTarget) & Leaflet 1.9 adapter"),
    ("NavPlanner/Resources/Web/map/raster.js", "core", "cover→detail→refine 渐进栅格管线、viewprereset 防护与 /api/map-cache/ready 探测", "cover→detail→refine progressive raster pipeline, viewprereset guard & ready probe"),
    ("NavPlanner/Resources/Web/map/vector-runtime.js", "v122", "MapLibre 懒加载、GL z = Leaflet z − 1、160 ms 滑行单次 zoomend 收敛、Aero（8 源层类+28 显式 ID 屏蔽）与 Topo 样式分化、语义水系/机场地形排序与 dem-shared 补丁", "Lazy MapLibre runtime, GL z = Leaflet z − 1, single-zoomend 160 ms glide, Aero (8 source-layer categories + 28 IDs) vs. Topo split, semantic terrain ordering & dem-shared patch"),
    ("NavPlanner/Resources/Web/map/navigation.js", "core", "三层混合导航绘制（Canvas 线网 + SVG 符号 + 设备自适应文字）与统一命中", "3-layer hybrid navigation renderer (Canvas + SVG symbols + adaptive text) & hit-testing"),
    ("NavPlanner/Resources/Web/map/sprites.js", "core", "marker-mid SVG 符号路径、VectorInk 批量文字与 32 MiB CanvasInk 分页图集 LRU", "marker-mid SVG sprites, batched VectorInk & 32 MiB CanvasInk paged glyph LRU"),
    ("NavPlanner/Resources/Web/map/label-layout.js", "core", "五档叠加层密度、z6–z12 单调要素分层、锚点/字框避让与程序卡片最小代价排布", "Five overlay densities, z6–z12 monotonic staging, anchor/label avoidance & minimum-cost procedure cards"),
    ("NavPlanner/Resources/Web/map/airways.js", "core", "SNM1 52B 二进制航路零拷贝解码、单向飞镖箭头与实放徽标空间避让（AirwayLines.setBadges）、单世界离屏复用与 64 px 命中网格", "SNM1 52B zero-copy decoder, viewport-clipped projected-segment labels, placed-badge dart clearance, coordinate-aligned popup hits, single-world tiling & 64 px grid"),
    ("NavPlanner/Resources/Web/pages/plan.js", "core", "Plan 页：起降互换、ALTN、自动/手动航路、航路点编辑器与导入导出面板", "Plan tab: swap, ALTN, auto/manual routing, waypoint editor & exchange drawer"),
    ("NavPlanner/Resources/Web/pages/airport.js", "core", "Airport 页：起降/手动/ALTN 槽位、实时 METAR/TAF 卡片、跑道风标签与多程序总览", "Airport tab: 4 slots, live METAR/TAF card, runway wind tags & multi-procedure overview"),
    ("NavPlanner/Resources/Web/pages/calculate.js", "core", "Calc 页：三段式 OFP SVG、自洽最低起飞油求解、爬升/下降包线阶梯覆盖、未改动 CI 保留手调 Mach、ALTN 备降油、自定义性能包与共享 projectTelemetryOntoRoute TOD", "Calc tab: 3-band OFP SVG, self-consistent Fill Min Fuel, climb/descent-preserving step overrides, unchanged-CI Mach preservation, ALTN fuel, custom packs & shared projectTelemetryOntoRoute TOD"),
    ("NavPlanner/Resources/Web/pages/query.js", "online", "Query 页：FR24 航线/航班号检索、隔离验证触发、计划态虚线预览、本地缓存管理与拟合", "Query tab: FR24 search, isolated auth trigger, scheduled preview, cache & matching"),
    ("NavPlanner/Resources/Web/pages/log.js", "core", "记录页（记录本/实录驾驶舱/复盘三态）：生涯统计、一键开录、快捷标记、自动回放、机场自动识别与模拟航路反推、OOOI 阶段及量化对照（XTE/ΔAlt/ΔDist）", "Log tab (Logbook/Live/Debrief): career stats, one-tap start, quick marks, auto-playback, airport auto-detect & Real-to-Sim route match, OOOI phases & quantified XTE/ΔAlt/ΔDist comparison"),
    ("NavPlanner/Resources/Web/pages/log-map.js", "core", "实录分段绘制、多模式航迹着色（青绿/高度/地速/质量）、TOC/TOD 标记、裁剪预览、跨页保留与交互式全球足迹地图", "Flight Log map: segmented tracks, multi-mode coloring (teal/altitude/speed/quality), TOC/TOD pins, trim preview, cross-tab pin & interactive global footprints map"),
    ("NavPlanner/Resources/Web/pages/log-profile.js", "core", "实录高度、地速、计划/FR24 对照与独立 ISA 客舱高度剖面，时间游标联动", "Flight Log profile: altitude, ground speed, Plan/FR24 overlay & independent ISA cabin altitude sub-strip with synced time cursor"),
    ("NavPlanner/Resources/Web/pages/log-library.js", "core", "嵌入式记录簿检索、本地库机场自动补全、编辑、3D KML/GPX/GeoJSON/CSV 导出预览与本地高清双语飞行纪念卡 PNG 生成", "Embedded logbook search, local-DB airport autocomplete, editing, 3D KML/GPX/GeoJSON/CSV export preview & local HiDPI bilingual Souvenir Card PNG generator"),
    ("NavPlanner/Resources/Web/styles/log.css", "core", "飞行记录本布局、仪表与操作按钮样式", "Flight Log layout, readings and controls"),
    ("NavPlanner/Resources/Web/styles/log-profile.css", "core", "实录剖面曲线、图例与游标样式", "Flight Log profile curves, legend and cursor styles"),
    ("NavPlanner/Resources/Web/styles/log-library.css", "core", "本地记录库与导出控件样式", "Flight Log library and export controls"),
    ("NavPlanner/Resources/Web/pages/settings.js", "core", "Settings 页：默认航空矢量图、UI 缩放、栅格清晰度、叠加层密度、±50 NM 走廊离线下载、导库、回环 UDP 遥测与 .simnav 备份", "Settings tab: default Aero, UI zoom, raster clarity, overlay density, ±50 NM corridors, nav DBs, UDP telemetry & .simnav backup"),
    ("NavPlanner/Resources/Web/shared/route-exchange.js", "v122", "零依赖 ES 模块：6 格式双向导入导出与无损 .simnav 规范化、标准航路串、computeRunwayWind 与跨日界线/极区保护 ±50 NM 走廊框选", "Zero-dep ES module: 6-format exchange & normalized .simnav, standard route copy, computeRunwayWind & antimeridian/polar-guarded ±50 NM corridors"),
    ("NavPlanner/Resources/Web/shared/translations.js", "core", "中英文全站 UI 双语字典（CI 强制键对齐）", "Synchronized Chinese/English UI translation dictionary"),
]

ENV_VARS = [
    ("SIMNAV_WEB_PORT", "Local Web", "8010", "Local Web 监听端口（仅回环 127.0.0.1）", "Local Web loopback listening port"),
    ("SIMNAV_DATA_DIR", "Local Web", "平台默认独立目录", "覆盖 Local Web 独立数据根目录", "Overrides independent Local Web data root"),
    ("SIMNAV_DATABASE", "Local Web", "自动探测发布库/内置库", "指定首次启动种子导航数据库路径", "Seeds initial Local Web navigation database"),
    ("SIMNAV_WEB_ROOT", "Local Web", "NavPlanner/Resources/Web", "覆盖静态前端资源根目录", "Overrides static Web resource root"),
    ("SIMNAV_WRITE_TOKEN", "Security", "每进程随机 32 字符", "自定义 16–128 字符 CSRF 写 Token（优先于 --write-token 避免暴露于 ps）", "Custom 16–128 char CSRF write token (preferred over CLI flag)"),
    ("SIMNAV_HTTP_TRANSPORT", "Local Web", "hummingbird (macOS/Linux) / nio (Win)", "设为 nio 可在 macOS/Linux 上强制启用便携式 SwiftNIO 传输层", "Set to nio on macOS/Linux to test portable SwiftNIO transport"),
    ("SIMNAV_SWIFT_BIN", "Local Web", "PATH swift", "指定 Swift 6.1+ 可执行文件路径", "Explicit Swift 6.1+ binary path"),
    ("SIMNAV_FR24_CDP_ENDPOINT", "FR24 Docker", "未设置", "Docker 模式下指向受限宿主中继的私有 CDP 端点", "Private host relay CDP endpoint for Docker FR24 verification"),
    ("SIMNAV_FR24_CDP_TOKEN", "FR24 Docker", "未设置", "Windows Docker 一次性宿主中继鉴权 Token", "Ephemeral auth token for Windows Docker FR24 relay"),
    ("SIMNAV_FR24_WEBKIT_VERIFICATION", "FR24 macOS", "1", "设为 0 可禁用 macOS 原生 WebKit 验证窗改走 Chromium 调试路径", "Set 0 to bypass macOS native WebKit verification window"),
    ("SIMNAV_REQUIRE_FULL_DATABASE", "Validation", "0", "设为 1 强制 swift test 执行 2608/1 4 份完整轨迹拟合（缺库即失败）", "Set 1 to require 2608/1 full-DB track tests (fail if missing)"),
    ("NAVPLANNER_PARITY_DATABASE", "Validation", "自动探测 2603/n3", "显式指定 2603/n3 Core Parity 数据库路径（错库 fail closed）", "Explicit 2603/n3 DB path for Core Parity (fails closed on mismatch)"),
    ("SIMNAV_ORIGIN", "Playwright", "http://127.0.0.1:8010", "Playwright 回归目标 Local Web 地址", "Target Local Web origin for Playwright suites"),
    ("SIMNAV_VECTOR", "Playwright", "0", "设为 1 启用 map_rendering.mjs 慕尼黑 z9 离线矢量实拖回归", "Set 1 to enable Munich z9 offline vector tests in map_rendering.mjs"),
    ("PLAYWRIGHT_PATH / BROWSER_PATH", "Playwright", "playwright / 默认浏览器", "指定本机 Playwright 包与无头 Chromium/Edge 路径", "Local Playwright package and Chromium/Edge binary paths"),
    ("SIMNAV_WINDOWS_NATIVE_BUNDLE", "Release", "未设置", "将已 smoke 的 Windows SwiftNIO 产物注入正式 Web 发布包", "Injects smoked Windows SwiftNIO bundle into public Web ZIP"),
    ("NAVPLANNER_CAPTURE_FILTER", "Screenshots", "全部 40 张", "过滤 capture_readme_screenshots.sh 定向重拍指定子集", "Filters capture_readme_screenshots.sh to a subset"),
    ("NAVPLANNER_IPHONE_UDID / IPAD_UDID", "Screenshots", "自动探测", "显式指定截图回归目标 iPhone / iPad 模拟器 UDID", "Explicit iPhone / iPad simulator UDIDs for screenshot regression"),
    ("NAVPLANNER_SCREENSHOT_OUT_DIR", "Screenshots", "${TMPDIR:-/tmp}/simnav-readme-screenshots", "覆盖 README 截图脚本的原始 PNG、联系表与日志归档目录（默认在仓库外临时目录）", "Overrides archive directory for README screenshot raw PNGs, contact sheets & logs (defaults outside repo)"),
]

SQLITE_SCHEMA = [
    ("tbl_header", "必需 / Required", "current_airac, revision", "周期元数据（单行），导库与发布封包均强制读取", "Single-row cycle metadata checked on import and release"),
    ("tbl_airports", "必需 / Required", "airport_identifier, iata_ata_designator, airport_name, airport_ref_latitude, airport_ref_longitude, elevation", "机场主表；启动低优先级预建 ICAO/IATA 内存索引", "Airport master table; pre-indexed by ICAO/IATA in RAM"),
    ("tbl_runways", "必需 / Required", "airport_identifier, runway_identifier, runway_latitude, runway_longitude, runway_true_bearing, runway_length, runway_width", "跑道几何与尺寸（长度单位为英尺）；供平行跑道推断与风分量计算", "Runway geometry (length in feet); used for parallel-runway & wind calc"),
    ("tbl_enroute_waypoints", "必需 / Required", "waypoint_identifier, waypoint_latitude, waypoint_longitude, area_code, icao_code", "航路航点主表；Route Token 查找优先级高于终端点与导航台", "Enroute fixes; higher route-token precedence than terminal/navaids"),
    ("tbl_enroute_airways", "必需 / Required", "route_identifier, seqno, waypoint_identifier, waypoint_latitude, waypoint_longitude, direction_restriction, route_type", "航路图/航线叠加来源；过滤不连续断点，长跨海段检查两端距离、序号差溢出与极区跨缝；端点按坐标关联", "Source for the A* graph and SNM1 overlays; protects section breaks, endpoint coordinates, sequence overflow and polar seams"),
    ("tbl_airport_communication", "可选 / Optional", "airport_identifier, communication_type, communication_frequency, callsign", "机场通信频率（ATIS / Tower / Approach 等）", "Airport radio frequencies (ATIS / Tower / Approach)"),
    ("tbl_terminal_waypoints", "可选 / Optional", "waypoint_identifier, waypoint_latitude, waypoint_longitude, region_code", "终端区航点；地图自 z9 起单调解锁显示", "Terminal fixes; unlocked monotonically at map z9+"),
    ("tbl_vhfnavaids", "可选 / Optional", "vor_identifier, vor_name, vor_latitude, vor_longitude, vor_frequency, navaid_class", "VOR / DME / VORTAC 甚高频导航台", "VOR / DME / VORTAC navaids"),
    ("tbl_enroute_ndbnavaids / tbl_terminal_ndbnavaids", "可选 / Optional", "ndb_identifier, ndb_name, ndb_latitude, ndb_longitude, ndb_frequency", "航路与终端 NDB 无方向信标台", "Enroute and terminal NDB beacons"),
    ("tbl_sids / tbl_stars / tbl_iaps", "可选 / Optional", "airport_identifier, procedure_identifier, transition_identifier, route_type, seqno, waypoint_*, path_termination, center_waypoint, altitude1, altitude2, speed_limit", "ARINC 424 终端程序表：支持 RF/AF 弧线、MAP 复飞切换与 HA/HF/HM 盘旋", "ARINC 424 terminal procedures (RF/AF arcs, MAP missed, HA/HF/HM holds)"),
    ("tbl_localizers_glideslopes", "可选 / Optional", "airport_identifier, runway_identifier, llz_identifier, llz_latitude, llz_longitude, llz_bearing, llz_frequency", "ILS 航向台/下滑道数据；地图自 z10 画线、z12 展开标识", "ILS localizer/glideslope data; lines at z10, labels at z12"),
]

CLI_CHEATSHEET = [
    (
        "静态语法与安全卫生门禁",
        "Static Syntax & Hygiene Gate",
        "static lint node check plutil git diff",
        """node --check NavPlanner/Resources/Web/app.js NavPlanner/Resources/Web/runtime.js NavPlanner/Resources/Web/ui-zoom.js
for f in NavPlanner/Resources/Web/{map,pages,shared,diagnostics}/*.js Tools/Parity/*.mjs; do node --check "$f"; done
plutil -lint NavPlanner.xcodeproj/project.pbxproj NavPlanner/Support/PrivacyInfo.xcprivacy
git diff --check""",
    ),
    (
        "SwiftPM 公开与 2608/1 全库单测（Core + LocalWeb）",
        "SwiftPM Public & 2608/1 Full-DB Tests (Core + LocalWeb)",
        "swift test unit full database 2608",
        """swift test --force-resolved-versions
SIMNAV_REQUIRE_FULL_DATABASE=1 swift test --force-resolved-versions""",
    ),
    (
        "2603/n3 Core Parity（Route 22 + Track 10 + Procedure 6）",
        "2603/n3 Core Parity (Route 22 + Track 10 + Procedure 6)",
        "parity route track procedure 2603",
        """python3 Tools/Parity/run_all_parity.py
# 单独只读查看某库快照（不修改 fixture）：
NAVPLANNER_PARITY_DATABASE=/abs/path/navdata.sqlite python3 Tools/RouteParity/route_parity.py --dump""",
    ),
    (
        "Local Web 启动与隔离 Playwright 回归",
        "Local Web Launch & Isolated Playwright Suites",
        "local web playwright map interaction rendering workbench vector",
        """swift build -c release --product simnav-local-web --force-resolved-versions
.build/release/simnav-local-web --web-root "$PWD/NavPlanner/Resources/Web" \\
  --database "$PWD/database/e_dfd_PMDG_release.s3db" --data-dir "$(mktemp -d)" --port 8010
SIMNAV_ORIGIN=http://127.0.0.1:8010 node Tools/Parity/map_interaction.mjs
SIMNAV_ORIGIN=http://127.0.0.1:8010 node Tools/Parity/map_rendering.mjs
SIMNAV_ORIGIN=http://127.0.0.1:8010 node Tools/Parity/workbench.mjs""",
    ),
    (
        "公开发布封包、Web Docker 审计与历史归档复核",
        "Public Release Packaging, Web Docker Audit & Archive Check",
        "release build audit docker smoke verify archive ipa dmg web zip",
        """Tools/Release/build_public_release.sh
Tools/Release/audit_public_release.sh releases/release-<version>
python3 Tools/Release/verify_archive.py releases/release-1.0.0
Tools/LocalWeb/package_web_release.sh --output /tmp/SimNav-Web --build-macos-native
Tools/LocalWeb/audit_web_release.sh /tmp/SimNav-Web --docker-smoke""",
    ),
    (
        "重新生成 HTML 文档站并运行全站零断链审计",
        "Rebuild HTML Docs Site & Run Zero-Broken-Link Audit",
        "docs build audit html svg",
        """python3 Tools/Docs/build_docs.py
python3 Tools/Docs/audit_docs.py""",
    ),
]
