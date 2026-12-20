"""Volume 2 · System Architecture, Tri-Platform Parity & Security (docs/architecture.html)."""

from __future__ import annotations

from . import (
    abstract,
    code_block,
    diagram,
    h3_bi,
    inbrief,
    interpret,
    method_pair,
    p_bi,
    role,
    table,
)

CHAPTER = {
    "id": "architecture",
    "slug": "architecture",
    "filename": "architecture.html",
    "num": "02",
    "short_zh": "系统架构",
    "short_en": "Architecture",
    "title_zh": "第 2 册 · 系统架构、三端同源与安全边界",
    "title_en": "Vol. 2 · System Architecture, Tri-Platform Parity & Security",
    "summary_zh": "Apple WKWebView 与 Local Web Hummingbird/SwiftNIO 双传输同源架构、SimNavRuntimeRouter 统一路由、LocalDataStore 三通道并发与 UUID 失效、回环 Host/Origin/CSRF 门禁及五大分离缓存域。",
    "summary_en": "Apple WKWebView vs. Local Web Hummingbird/SwiftNIO dual transports, SimNavRuntimeRouter dispatch, LocalDataStore multi-lane concurrency & UUID invalidation, loopback Host/Origin/CSRF security gates, and five separated cache domains.",
    "sections": [
        {
            "id": "sec-01",
            "num": "01",
            "kicker_zh": "01 · 双传输单核心架构",
            "kicker_en": "01 · Dual-Transport Single-Core Architecture",
            "title_zh": "Apple 原生外壳与跨平台 Local Web 如何共享唯一内核？",
            "title_en": "How Apple Native Shell & Cross-Platform Local Web Share One Core",
            "body": "\n".join([
                abstract(
                    "SimNav Studio 通过<strong>传输无关的 <code>SimNavRuntimeRouter</code></strong> 彻底解耦协议层与业务层：Apple 端借 <code>WKURLSchemeHandler</code>（<code>navplanner://</code>）直接调用 Swift 核心，Local Web 则经 Hummingbird（macOS/Linux）或 SwiftNIO（Windows）把 HTTP 请求归一为同一 <code>RuntimeRequest</code>，确保三端行为、校验与返回 payload 逐字节一致。",
                    "SimNav Studio decouples transport from domain logic behind a <strong>transport-neutral <code>SimNavRuntimeRouter</code></strong>. Apple Apps invoke Swift directly through <code>WKURLSchemeHandler</code> (<code>navplanner://</code>), while Local Web normalizes HTTP traffic from Hummingbird (macOS/Linux) or SwiftNIO (Windows) into the exact same <code>RuntimeRequest</code>, guaranteeing identical behavior and typed payloads across all three platforms.",
                ),
                diagram(
                    "fig-02",
                    "三端同源与本地安全传输架构：左侧 Apple SwiftUI + WKWebView（双队列 SchemeHandler + MapBridge + AppIntents），右侧 macOS/Linux Hummingbird 与 Windows SwiftNIO 经 LocalWebRequestProcessor 安全门禁汇入共享 SimNavRuntimeRouter 与独立数据根。",
                    "Tri-platform shared core and local security transport: Apple SwiftUI + WKWebView (dual-queue SchemeHandler + MapBridge + AppIntents) on the left and macOS/Linux Hummingbird + Windows SwiftNIO through LocalWebRequestProcessor on the right converging onto SimNavRuntimeRouter and isolated data roots.",
                    [
                        ("blue", "平台传输适配器", "Platform Transport Adapter"),
                        ("rose", "回环/Host/Origin/CSRF 门禁", "Loopback/Host/Origin/CSRF Gate"),
                        ("teal", "共享 Swift 业务核心", "Shared Swift Core"),
                        ("amber", "独立数据根与流式 Range", "Isolated Data Roots & Streaming Range"),
                    ],
                ),
                method_pair([
                    (
                        "Apple 传输链",
                        "Apple Path",
                        f"{role('apple', 'Apple 端', 'Apple Native')} <code>AppRootView → MapContainerView → MapWebView</code> 以 <code>loadFileURL</code> 加载 Bundle 中的 <code>Web/map.html</code>（规避 iOS 27 模拟器对 <code>.app</code> 沙盒扩展失败），并借 <code>&lt;base href=\"navplanner://app/\"&gt;</code> 将资源、vendor 与 API 全部路由至 <code>NavPlannerSchemeHandler</code>。该处理器将请求拆分为三条隔离队列：<code>lightOperationQueue</code>（并发 12）、<code>heavyOperationQueue</code>（并发 4，专承 <code>/route/</code>、<code>/fr24/</code>、<code>/databases/</code> 与离线地图下载/导入）以及 <code>networkOperationQueue</code>（并发 4，隔离 <code>/api/weather/</code> 与 <code>/api/simbrief/</code> 上游网络请求避免拖慢本地规划）；在启动时立即快照 <code>urlSchemeTask.request</code>，并借锁保护的 <code>SchemeTaskContext</code>（<code>running / stopped / completed</code> 状态机与 <code>beginTerminalCallback()</code>）在每次回调前复检取消状态，彻底消除重入 <code>webView(_:stop:)</code> 导致的生命周期竞态。",
                        f"{role('apple', 'Apple Native', 'Apple Native')} <code>AppRootView → MapContainerView → MapWebView</code> loads bundled <code>Web/map.html</code> via <code>loadFileURL</code> (avoiding iOS 27 Simulator sandbox-extension errors) with <code>&lt;base href=\"navplanner://app/\"&gt;</code> so assets, vendors, and APIs route through <code>NavPlannerSchemeHandler</code>. Traffic isolates across three queues: <code>lightOperationQueue</code> (12 concurrent), <code>heavyOperationQueue</code> (4 concurrent for <code>/route/</code>, <code>/fr24/</code>, <code>/databases/</code>, and offline map transfers), and <code>networkOperationQueue</code> (4 concurrent isolating <code>/api/weather/</code> and <code>/api/simbrief/</code>). Each task snapshots <code>urlSchemeTask.request</code> on start and guards every delivery callback through a lock-protected <code>SchemeTaskContext</code> (<code>running / stopped / completed</code> + <code>beginTerminalCallback()</code>) to eliminate reentrant <code>webView(_:stop:)</code> completion races.",
                    ),
                    (
                        "原生能力桥接",
                        "Native Bridge",
                        "<code>MapBridgeScriptHandler</code> 承载 12 类原生消息（导库、导离线图、导 GPX、切换备用图标、FR24 WebKit 验证/同步、打开缓存目录、原生分享 <code>shareFile</code>、文本导出 <code>exportTextFile</code>、航路文件选取 <code>pickFlightPlanFile</code>、表单焦点与 Debug 诊断）；<code>NavPlanner/App/SimNavShortcuts.swift</code> 在 <code>#if canImport(AppIntents)</code> 下提供 <code>PlanFlightRouteIntent</code>，触发 <code>SimNavShortcutRouteNotification</code> 回调前端 <code>window.__simnavHandleShortcutRoute</code> 自动规划绘制。",
                        "<code>MapBridgeScriptHandler</code> bridges 12 native capabilities (DB/offline-map/GPX pickers, alternate icons, FR24 WebKit verification/sync, cache folder reveal, <code>shareFile</code>, <code>exportTextFile</code>, <code>pickFlightPlanFile</code>, form focus, and debug diagnostics). <code>SimNavShortcuts.swift</code> exposes <code>PlanFlightRouteIntent</code> under <code>#if canImport(AppIntents)</code>, notifying <code>window.__simnavHandleShortcutRoute</code> to plan and draw on launch.",
                    ),
                    (
                        "Hummingbird 池",
                        "Hummingbird Pool",
                        f"{role('web', 'macOS / Linux', 'macOS / Linux')} Local Web 默认采用锁定版 <strong>Hummingbird 2.22.0</strong>（<code>LocalWebHTTPServer.swift</code>）。为防止同步 SQLite/网络阻塞 Swift 协作线程池，采用三组独立有界 <code>OperationQueue</code>：<code>apiWorkerPool</code>（上限 16）、<code>staticWorkerPool</code>（<code>max(4, CPU)</code>）与 <code>fileIO</code>（<code>max(4, CPU)</code>）；<code>/healthz</code> 零阻塞直出，即使 API 池满载也不拖慢健康探针。",
                        f"{role('web', 'macOS / Linux', 'macOS / Linux')} Local Web defaults to pinned <strong>Hummingbird 2.22.0</strong> (<code>LocalWebHTTPServer.swift</code>). To ensure synchronous SQLite or upstream I/O never starves Swift's cooperative pool, it isolates work into bounded queues: <code>apiWorkerPool</code> (cap 16), <code>staticWorkerPool</code> (<code>max(4, CPU)</code>), and <code>fileIO</code> (<code>max(4, CPU)</code>), while <code>/healthz</code> bypasses all queues with zero blocking I/O.",
                    ),
                    (
                        "Windows NIO",
                        "Windows NIO",
                        f"{role('web', 'Windows 原生', 'Windows Native')} 因 Hummingbird 2.22.0 不支持 Windows，<code>NIOHTTPServer.swift</code> 直接基于锁定版 <strong>SwiftNIO 2.101.3</strong> 构建薄传输层（macOS/Linux 亦可通过 <code>SIMNAV_HTTP_TRANSPORT=nio</code> 强制切换以供交叉审计）：独立配置 <code>MultiThreadedEventLoopGroup(cores)</code>、<code>ioPool</code>（<code>max(4, cores)</code>）与 <code>requestPool</code>（<code>max(8, cores×2)</code>），并在单连接内严格串行化 HTTP/1.1 Keep-Alive 流水线与 <code>RuntimeFileBody</code> 流式 Range 分块传送。",
                        f"{role('web', 'Windows Native', 'Windows Native')} Because Hummingbird 2.22.0 does not target Windows, <code>NIOHTTPServer.swift</code> implements a thin direct transport on pinned <strong>SwiftNIO 2.101.3</strong> (also selectable on macOS/Linux via <code>SIMNAV_HTTP_TRANSPORT=nio</code> for cross-transport audits). It provisions dedicated <code>MultiThreadedEventLoopGroup</code>, <code>ioPool</code> (<code>max(4, cores)</code>), and <code>requestPool</code> (<code>max(8, cores×2)</code>) threads with strict per-connection HTTP/1.1 Keep-Alive pipelining serialization and chunked <code>RuntimeFileBody</code> Range streaming.",
                    ),
                ]),
            ]),
        },
        {
            "id": "sec-02",
            "num": "02",
            "kicker_zh": "02 · 共享运行时路由与流式响应",
            "kicker_en": "02 · Unified Runtime Router & Streaming I/O",
            "title_zh": "SimNavRuntimeRouter、RuntimeFileBody 与前端装配顺序",
            "title_en": "SimNavRuntimeRouter, RuntimeFileBody & Web Assembly Order",
            "body": "\n".join([
                p_bi(
                    "<code>NavPlanner/Core/Runtime/SimNavRuntimeRouter.swift</code> 声明了 <strong>55 条 <code>coreRoutes</code> 规范路由</strong>（详见 <a href=\"reference.html#ref-routes\">速查索引 · 完整 API 路由表</a>），覆盖导航库查询、航路规划、轨迹拟合、离线地图 Range/Tile、在线瓦片缓存、DEM 地形、气象/METAR/SimBrief 代理、遥测跟飞与 FR24 全生命周期。对于大体积离线包（如数 GB 的 PMTiles Range 读取），<code>RuntimeFileBody</code> 持有已打开的只读文件句柄并逐块流式写出，<code>HEAD</code> 请求绝不读取正文。",
                    "<code>NavPlanner/Core/Runtime/SimNavRuntimeRouter.swift</code> declares <strong>55 canonical <code>coreRoutes</code></strong> (see the <a href=\"reference.html#ref-routes\">Reference Index · Complete API Table</a>) spanning nav-DB queries, route resolution, track matching, offline-map Range/tile reads, online tile cache, Terrarium DEM, weather/METAR/SimBrief proxies, telemetry, and FR24 operations. For multi-gigabyte PMTiles Range reads, <code>RuntimeFileBody</code> streams directly from an open read-only file descriptor without buffering the whole payload in RAM, and <code>HEAD</code> requests never read body bytes.",
                ),
                interpret(
                    [
                        (
                            "前端唯一 UI",
                            "Single Web UI",
                            "<code>NavPlanner/Resources/Web/</code> 是 Apple App 与 Local Web 唯一的 UI 源码树：<code>app.js</code> 负责工作台装配与状态提交；<code>runtime.js</code> 抹平 Apple/Browser 平台差异（文件选取、下载、<code>exportTextFile</code>、<code>pickFlightPlanFile</code>、剪贴板）；<code>pages/{plan,airport,calculate,query,settings}.js</code> 承载五页逻辑；<code>shared/translations.js</code> 提供中英双语键；<code>shared/route-exchange.js</code> 为零依赖 ES 模块；<code>diagnostics/{probes,rendering}.js</code> 仅在显式调用探针或注入模拟器调试参数时懒加载。",
                            "<code>NavPlanner/Resources/Web/</code> is the single UI tree shared by Apple Apps and Local Web: <code>app.js</code> orchestrates the workbench; <code>runtime.js</code> abstracts platform capabilities (file pickers, downloads, <code>exportTextFile</code>, <code>pickFlightPlanFile</code>, clipboard); <code>pages/*.js</code> implements the five tabs; <code>shared/translations.js</code> holds synchronized bilingual strings; <code>shared/route-exchange.js</code> is a zero-dependency ES module; and <code>diagnostics/*.js</code> loads lazily only under explicit probes or simulator debug flags.",
                        ),
                        (
                            "样式级联顺序",
                            "CSS Cascade Order",
                            "<code>map.html</code> 严格锁定样式加载次序：<code>styles.css</code> → <code>styles/pages.css</code> → <code>styles/map.css</code> → <code>styles/responsive.css</code>。设备断点变化不得破坏航路徽标锚点（<code>--airway-badge-height</code> 统一驱动 CSS 与 JS 测量）。",
                            "<code>map.html</code> locks stylesheet order to <code>styles.css</code> → <code>styles/pages.css</code> → <code>styles/map.css</code> → <code>styles/responsive.css</code>. Responsive breakpoint changes must never drift airway badge anchors (CSS and JS share <code>--airway-badge-height</code>).",
                        ),
                        (
                            "移动端视口、字号与 WebGL 合成约束",
                            "Mobile Viewport, Form Sizing &amp; WebGL Guardrails",
                            "iOS 端叠加三层防自动缩放防线（<code>MapWebView.swift</code> 设 <code>ignoresViewportScaleLimits = false</code> 并于 <code>scrollViewDidZoom</code> 复位 1.0×、<code>map.html</code> 锁定 <code>maximum-scale=1.0, user-scalable=no</code>、以及区分端侧的表单字号策略）：原生 iOS 移动端（<code>data-platform=\"ios\"</code>）常规控件采用协调的 <code>12.5px</code> 视觉字号，移动浏览器（Safari 会忽略 <code>maximum-scale</code>）强制 <code>max(16px, calc(16px / var(--ui-zoom-scale, 1)))</code>；存在两处有意设计的特例——<code>.search-wrap &gt; input</code> 与 <code>.route-input-wrap &gt; textarea</code> 在两端均采用 <code>≥16px</code> 排版字号配 <code>transform: scale(0.59375)</code>（宽度 <code>168.421%</code>）缩放呈现，<code>#telemetryLivePortInput</code> 在 iOS 与移动端统一保持 <code>≥16px</code>（高 36 px）以确保端口数字输入稳定。为规避 iOS/移动端 Metal WebGL 回读卡顿，覆盖在地图画布之上的浮层——包括跟飞顶部 HUD（<code>#telemetryHudStrip</code>）、跟飞面板（<code>#telemetryPanel</code>）、导航点弹窗（<code>.nav-point-popup</code> 含尖角与标题栏）、地图类型菜单（<code>.map-type-menu</code>）、ETOPS 浮层（<code>#etopsPopover</code>）及底部导航栏（<code>.mobile-bottom-tabs</code>）与滚动/拖拽中的抽屉——全部关闭 <code>backdrop-filter</code> 并改用高不透明底色。此外，底部 5 页签栏采用紧凑 27 px 视觉按钮（配 <code>::after</code> 无重叠 37 px 触控热区）直接贴底铺满，左右按 <code>min(20px, env(safe-area-inset-bottom)*0.59)</code> 向内避让大圆角全面屏边框（Face ID iPhone 上达 20 pt，彻底消除外侧按钮被圆角遮挡），底部留白按 <code>min(env(safe-area-inset-bottom), max(19px, env*0.72 + 1px)) / var(--ui-zoom-scale, 1)</code> 收敛（Face ID iPhone 上保持 25.5 pt 净空即 13 pt Home Indicator 上方 12.5 pt 舒展空间、整栏总高 57.5 pt 较原 83 pt 省出 25.5 pt），抽屉保留精简 25 px 独立把手行（22 px 把手条）且在 resize 事务期间暂禁 Leaflet 弹窗 <code>keepInView</code> 以确保弹窗打开时亦零地理漂移，并在横竖屏切换时通过 <code>reconcileWorkbenchTabsForLayoutTransition</code> 同步 <code>mobileTab</code> 与 <code>detailTab</code>、重设键盘基准视口高度。",
                            "iOS applies three layered auto-zoom defenses (<code>MapWebView.swift</code> <code>ignoresViewportScaleLimits = false</code> + <code>scrollViewDidZoom</code> 1.0× reset, locked <code>map.html</code> <code>maximum-scale=1.0, user-scalable=no</code>, and platform-differentiated form sizing): native iOS (<code>data-platform=\"ios\"</code>) styles standard controls at a balanced <code>12.5px</code> visual scale while Mobile Web enforces <code>max(16px, calc(16px / var(--ui-zoom-scale, 1)))</code> because Safari ignores <code>maximum-scale</code>. Two intentional exceptions exist: <code>.search-wrap &gt; input</code> and <code>.route-input-wrap &gt; textarea</code> use a <code>≥16px</code> layout font scaled visually by <code>transform: scale(0.59375)</code> (<code>168.421%</code> width) across both mobile layouts, and <code>#telemetryLivePortInput</code> retains the <code>≥16px</code> (<code>36px</code> tall) rule across iOS and mobile layouts for reliable port entry. To prevent Metal WebGL backdrop readback stalls on iOS/mobile, <code>backdrop-filter</code> is disabled across map-overlaid surfaces—specifically telemetry HUD (<code>#telemetryHudStrip</code>), telemetry panel (<code>#telemetryPanel</code>), navigation popups (<code>.nav-point-popup</code> wrapper/tip/head), map-type menu (<code>.map-type-menu</code>), ETOPS popover (<code>#etopsPopover</code>), bottom tab bar (<code>.mobile-bottom-tabs</code>), and active sheet drag/scroll states—substituting high-opacity fills. The flush bottom 5-tab dock pairs compact 27 px pill buttons (with non-overlapping 37 px <code>::after</code> touch targets) with bezel-corner-aware inline inset <code>min(20px, env(safe-area-inset-bottom)*0.59)</code> (20 pt on Face ID iPhone so outer pills never clip against large OLED display corners) and balanced bottom clearance <code>min(env(safe-area-inset-bottom), max(19px, env*0.72 + 1px)) / var(--ui-zoom-scale, 1)</code> (25.5 pt on Face ID iPhone = 12.5 pt above the 13 pt Home Indicator, total height 57.5 pt vs. 83 pt); the dedicated slim 25 px sheet handle row (22 px cap) suppresses popup <code>keepInView</code> during deferred <code>invalidateSize</code> transactions for zero-drift resizing even with open popups; and layout transitions call <code>reconcileWorkbenchTabsForLayoutTransition</code> to keep <code>mobileTab</code> and <code>detailTab</code> synchronized while rebasing the unfocused keyboard viewport height.",
                        ),
                        (
                            "路径脱敏边界",
                            "Path Sanitization",
                            "Local Web 构造 <code>SimNavRuntimeRouter</code> 时默认置 <code>exposesLocalFilePaths = false</code>，确保 <code>/api/header</code>、<code>/api/databases/list</code> 等公开 JSON 响应仅暴露文件名与安全状态，不向浏览器泄漏宿主绝对路径。",
                            "Local Web constructs <code>SimNavRuntimeRouter</code> with <code>exposesLocalFilePaths = false</code> so public JSON endpoints such as <code>/api/header</code> and <code>/api/databases/list</code> report filenames and status without exposing host absolute directory paths.",
                        ),
                    ],
                    "核心运行时不变量",
                    "Core Runtime Invariants",
                ),
            ]),
        },
        {
            "id": "sec-03",
            "num": "03",
            "kicker_zh": "03 · LocalDataStore 并发与身份隔离",
            "kicker_en": "03 · LocalDataStore Concurrency & Identity Isolation",
            "title_zh": "三队列读写隔离与切库 UUID 身份失效",
            "title_en": "Three-Lane Read Isolation & Database-Switch UUID Invalidation",
            "body": "\n".join([
                inbrief(
                    "地图平移时会以数十毫秒间隔触发大量 <code>/api/nav-overlay</code> 查询，同时用户可能在规划跨洋航路或于 Settings 切换整套导航数据库。<code>LocalDataStore</code> 通过<strong>三队列分道 + 连接 UUID 身份校验</strong>，做到短查询不被重计算阻塞、旧库飞行中查询绝不污染新库缓存。",
                    "Map panning emits frequent <code>/api/nav-overlay</code> reads while the user may simultaneously resolve a long-haul route or switch databases in Settings. <code>LocalDataStore</code> combines <strong>three dedicated queues</strong> with <strong>connection UUID identity checks</strong> so short lookups never stall behind heavy planning and in-flight reads from a superseded database can never commit back.",
                ),
                table(
                    [
                        ("队列 / 通道", "Queue / Lane"),
                        ("串行队列标识", "DispatchQueue Label"),
                        ("连接与职责边界", "Handle &amp; Responsibility"),
                    ],
                    [
                        [
                            ("主控制与短查询", "Control &amp; Short Reads"),
                            ("<code>com.navplanner.local-data</code>", "<code>com.navplanner.local-data</code>"),
                            ("持有主只读 <code>SQLiteDatabase</code>、<code>.active-database</code> 持久化标记、导入暂存与切库切换；执行 <code>/header</code>、<code>/search</code>、<code>/airport</code> 等毫秒级查询", "Owns primary read-only <code>SQLiteDatabase</code>, <code>.active-database</code> marker, staging imports, and switches; serves millisecond lookups (<code>/header</code>, <code>/search</code>, <code>/airport</code>)"),
                        ],
                        [
                            ("规划与拟合通道", "Planning Lane"),
                            ("<code>com.navplanner.planning</code>", "<code>com.navplanner.planning</code>"),
                            ("按需创建独立只读 <code>readers[.planning]</code> 连接，专责 A* 航路解析、Procedure 几何与 FR24 轨迹拟合，不阻塞地图叠加层与搜索", "Lazily opens dedicated read-only <code>readers[.planning]</code> handle for A* route resolution, procedure geometry, and track matching without blocking overlays or search"),
                        ],
                        [
                            ("地图叠加层通道", "Overlay Lane"),
                            ("<code>com.navplanner.overlay</code>", "<code>com.navplanner.overlay</code>"),
                            ("按需创建独立只读 <code>readers[.overlay]</code> 连接，配合 <code>OverlayIndex.swift</code> 粗筛空间候选并恢复 SQL 原始顺序；支持 <code>shouldCancel</code> 及时中止过期视口", "Lazily opens dedicated read-only <code>readers[.overlay]</code> handle paired with <code>OverlayIndex.swift</code> spatial indexing; honors <code>shouldCancel</code> to drop superseded viewports"),
                        ],
                    ],
                ),
                p_bi(
                    "<strong>切库身份失效机制</strong>：每次成功导入、切换或恢复数据库时，<code>database</code> 属性的 <code>didSet</code> 立即清空 <code>readers</code> 字典并生成全新 <code>SQLiteDatabase.identity</code>（UUID）。此前已在 <code>planning</code> 或 <code>overlay</code> 通道上运行的闭包继续安全持有旧句柄直至返回，但在提交结果前强制校验 <code>database?.identity == snapshot.identity</code>；若身份不符则丢弃过期结果并触发航路图缓存与 <code>OverlayIndex</code> 各自重建。SimNav 始终以只读模式打开导航库，绝不向用户 SQLite 文件写入额外表。",
                    "<strong>Switch identity invalidation</strong>: whenever a database is imported, selected, or restored, assigning <code>database</code> clears <code>readers</code> atomically and establishes a new <code>SQLiteDatabase.identity</code> UUID. In-flight closures on the planning or overlay lane safely finish on their old handle, then check <code>database?.identity == snapshot.identity</code> before committing—dropping stale outputs and forcing independent airway-graph and <code>OverlayIndex</code> rebuilds. Navigation databases are always opened strictly read-only; no extra tables are ever injected.",
                ),
            ]),
        },
        {
            "id": "sec-04",
            "num": "04",
            "kicker_zh": "04 · Local Web 纵深安全门禁",
            "kicker_en": "04 · Local Web Defense-in-Depth Security Gates",
            "title_zh": "回环绑定、Host/Origin 校验、CSRF Token 与流式上传上限",
            "title_en": "Loopback Binding, Host/Origin Checks, CSRF Token & Upload Caps",
            "body": "\n".join([
                abstract(
                    "虽然 Local Web 面向本机浏览器，但恶意网页仍可能尝试 DNS Rebinding 或跨站 POST 攻击本机服务。<code>LocalWebRequestProcessor.swift</code> 在进入任何路由前集中实施五道硬门禁，Hummingbird 与 SwiftNIO 共享同一套鉴权代码，杜绝跨平台实现漂移。",
                    "Even a localhost service faces browser-originated DNS-rebinding and cross-site POST threats. <code>LocalWebRequestProcessor.swift</code> enforces five unified security gates before any route executes, shared identically by Hummingbird and SwiftNIO to prevent cross-platform drift.",
                ),
                table(
                    [
                        ("安全层", "Security Gate"),
                        ("强制策略与状态码", "Enforcement &amp; HTTP Status"),
                        ("工程细节", "Implementation Detail"),
                    ],
                    [
                        [
                            (f"{role('security', '监听地址', 'Bind Host')}", f"{role('security', 'Bind Host', 'Bind Host')}"),
                            ("默认仅绑定 <code>127.0.0.1</code>（端口 8010）", "Binds strictly to <code>127.0.0.1</code> (default port 8010)"),
                            ("绝不向局域网或公网暴露；仅显式标记的 Docker 容器内部允许监听 <code>0.0.0.0</code> 且宿主机端口发布仍锁定 <code>127.0.0.1</code>", "Never exposed to LAN/Internet; only the explicitly marked Docker container binds <code>0.0.0.0</code> internally while host publication stays locked to <code>127.0.0.1</code>"),
                        ],
                        [
                            (f"{role('security', 'Host / Origin', 'Host / Origin')}", f"{role('security', 'Host / Origin', 'Host / Origin')}"),
                            ("仅允许回环 Host 与 Origin；非法一律 <code>403</code> 且不返 <code>ACAO</code>", "Loopback Host/Origin only; rejects foreign values with <code>403</code> and no <code>ACAO</code> header"),
                            ("彻底阻断 DNS Rebinding 与外部网页跨域探测；合法回环 <code>OPTIONS</code> 预检返回 <code>204</code> 并显式暴露 18 个缓存/气象/Range 响应头", "Blocks DNS rebinding and cross-origin probing; valid loopback <code>OPTIONS</code> preflight returns <code>204</code> exposing 18 cache/weather/Range headers"),
                        ],
                        [
                            (f"{role('security', 'CSRF 写 Token', 'CSRF Write Token')}", f"{role('security', 'CSRF Token', 'CSRF Token')}"),
                            ("所有变更动词及 POST-only 接口强制校验 <code>X-SimNav-Token</code>（缺失/不匹配返 <code>403</code>）", "All mutating methods and POST-only endpoints require <code>X-SimNav-Token</code> (<code>403</code> on mismatch)"),
                            ("每进程生成 32 位随机 Token（自定义优先经 <code>SIMNAV_WRITE_TOKEN</code> 环境变量传入，避免命令行参数暴露至 <code>ps</code>）；加载 <code>map.html</code> 时动态替换 <code>__SIMNAV_WRITE_TOKEN__</code> 并附 <code>Cache-Control: no-store</code>，常量时间比对 <code>tokensEqual</code>", "Per-process random token (custom tokens passed via <code>SIMNAV_WRITE_TOKEN</code> env var to avoid process-list exposure); injected into <code>map.html</code> with <code>Cache-Control: no-store</code> and verified in constant time via <code>tokensEqual</code>"),
                        ],
                        [
                            (f"{role('security', '方法契约', 'Method Gate')}", f"{role('security', 'Method Gate', 'Method Gate')}"),
                            ("方法不符强制返回 <code>405</code> + <code>Allow</code> 头", "Strict method validation returns <code>405</code> with <code>Allow</code> header"),
                            ("只读增强路由（<code>/api/weather/metar</code>、<code>/api/simbrief/ofp</code>、<code>/api/telemetry/state</code>）仅允 <code>GET/HEAD</code>（免写 Token）；副作用路由（<code>/api/route/fr24-match</code>、<code>/api/telemetry/config</code>、<code>/api/telemetry/update</code>）强制 <code>POST</code> + Token", "Read-only enhancements (<code>/weather/metar</code>, <code>/simbrief/ofp</code>, <code>/telemetry/state</code>) allow <code>GET/HEAD</code> only (no write token); side-effecting routes (<code>/route/fr24-match</code>, <code>/telemetry/config</code>, <code>/telemetry/update</code>) mandate <code>POST</code> + token"),
                        ],
                        [
                            (f"{role('security', '体积与路径门禁', 'Body &amp; Path Caps')}", f"{role('security', 'Body &amp; Path Caps', 'Body &amp; Path Caps')}"),
                            ("普通 API <strong>4 MiB</strong> · 导库 <strong>8 GiB</strong> · 离线图 <strong>64 GiB</strong>。SwiftNIO 超限时先发 <code>413</code> 并关闭写端，再丢弃在途数据，最多等待 1 秒，避免 Windows 客户端只收到连接重置。路径越界返回 <code>400/404</code>。", "JSON APIs <strong>4 MiB</strong> · DB upload <strong>8 GiB</strong> · Offline map <strong>64 GiB</strong>. On overflow SwiftNIO sends <code>413</code>, closes the write side and discards in-flight bytes for at most one second to avoid a connection reset on Windows. Traversal returns <code>400/404</code>."),
                            ("静态路径经 <code>standardizePath</code> 归一化防逃逸；大文件上传按 <code>X-SimNav-Filename</code> 校验扩展名并直写独立 UUID 暂存目录 <code>Uploads/&lt;UUID&gt;/</code>，绝不加载整文件入内存", "Static paths normalized against traversal; large uploads validate extension from <code>X-SimNav-Filename</code> and stream into isolated <code>Uploads/&lt;UUID&gt;/</code> directories without buffering into RAM"),
                        ],
                    ],
                ),
                h3_bi("v122 新增五条拓展接口安全与降级矩阵", "v122 Five Extension Endpoints: Security & Fallback Matrix"),
                table(
                    [
                        ("路由", "Endpoint"),
                        ("核心归属", "Core Owner"),
                        ("Local Web 安全门禁", "Local Web Gate"),
                        ("行为与离线降级语义", "Behavior &amp; Offline Fallback"),
                    ],
                    [
                        [
                            ("<code>GET /api/weather/metar</code>", "<code>GET /api/weather/metar</code>"),
                            ("<code>WeatherProxy.swift</code>", "<code>WeatherProxy.swift</code>"),
                            ("只读 GET/HEAD（免 Token；非 GET/HEAD 返 <code>405</code>）", "Read-only GET/HEAD (no write token; <code>405</code> otherwise)"),
                            ("<code>?icao=XXXX</code> 代理 AviationWeather（5 min 内存缓存、128 条上限、8 s 超时、1 MiB 限额）；断网返回 <code>200</code> + <code>available: false</code>", "<code>?icao=XXXX</code> proxies AviationWeather (5 min cache, 128 cap, 8 s timeout, 1 MiB cap); offline returns <code>200</code> with <code>available: false</code>"),
                        ],
                        [
                            ("<code>GET /api/simbrief/ofp</code>", "<code>GET /api/simbrief/ofp</code>"),
                            ("<code>WeatherProxy.swift</code>", "<code>WeatherProxy.swift</code>"),
                            ("只读 GET/HEAD（免 Token；非 GET/HEAD 返 <code>405</code>）", "Read-only GET/HEAD (no write token; <code>405</code> otherwise)"),
                            ("<code>?username=PilotID</code> 代理 SimBrief OFP JSON（10 s 超时、4 MiB 限额，自动识别 <code>lbs</code> 按 0.45359237 换算 <code>kg</code>）；失败静默降级", "<code>?username=PilotID</code> fetches SimBrief OFP JSON (10 s timeout, 4 MiB cap, auto <code>lbs→kg</code> conversion); degrades silently on failure"),
                        ],
                        [
                            ("<code>GET /api/telemetry/state</code>", "<code>GET /api/telemetry/state</code>"),
                            ("<code>TelemetryService.swift</code>", "<code>TelemetryService.swift</code>"),
                            ("只读 GET/HEAD（免 Token；非 GET/HEAD 返 <code>405</code>）", "Read-only GET/HEAD (no write token; <code>405</code> otherwise)"),
                            ("返回线程安全遥测快照（<code>active/connected/source/listening/udp_port</code>、经纬高/航向/GS/VS 及最多 1,200 点尾迹）", "Returns thread-safe telemetry snapshot (status, coordinates, altitude, heading, GS, VS, and up to 1,200 deduplicated trail points)"),
                        ],
                        [
                            ("<code>POST /api/telemetry/config</code>", "<code>POST /api/telemetry/config</code>"),
                            ("<code>TelemetryService.swift</code>", "<code>TelemetryService.swift</code>"),
                            ("强制 POST + <code>X-SimNav-Token</code> + 回环校验", "POST-only + <code>X-SimNav-Token</code> + loopback gate"),
                            ("启停仅绑定 <code>127.0.0.1</code> 的本机 UDP 监听（默认关闭、默认端口 <code>49003</code>）或清空尾迹；Windows 安全提示改用 HTTP 推流", "Toggles loopback-only <code>127.0.0.1</code> UDP listener (off by default, port <code>49003</code>) or clears trail; Windows advises HTTP push"),
                        ],
                        [
                            ("<code>POST /api/telemetry/update</code>", "<code>POST /api/telemetry/update</code>"),
                            ("<code>TelemetryService.swift</code>", "<code>TelemetryService.swift</code>"),
                            ("强制 POST + <code>X-SimNav-Token</code> + 4 MiB 上限", "POST-only + <code>X-SimNav-Token</code> + 4 MiB cap"),
                            ("接收本机伴侣脚本推送的有限坐标 JSON（越界坐标拒返 <code>400</code>），同步更新地图飞机图标与 Calc 剖面", "Ingests finite telemetry JSON from companion bridges (out-of-range coords rejected with <code>400</code>), syncing map and Calc profile"),
                        ],
                    ],
                ),
            ]),
        },
        {
            "id": "sec-05",
            "num": "05",
            "kicker_zh": "05 · 五大分离存储与缓存域",
            "kicker_en": "05 · Five Separated Storage & Cache Domains",
            "title_zh": "独立数据根与互不误伤的五域隔离设计",
            "title_en": "Independent Data Roots & Non-Interfering Five-Domain Isolation",
            "body": "\n".join([
                p_bi(
                    "Apple App 数据驻留在沙盒内，Local Web 拥有完全独立的数据根目录（可通过 <code>--data-dir</code> 或 <code>SIMNAV_DATA_DIR</code> 指定，Docker 持久化于命名卷 <code>simnav-studio-web-data</code>）。在同一数据根内部，五大状态域严格按子目录分离，清理任何一层缓存都绝不会波及用户导入的导航数据库、离线地图包或收藏航迹。",
                    "Apple Apps keep storage inside the App sandbox while Local Web uses an independent data root (configurable via <code>--data-dir</code> / <code>SIMNAV_DATA_DIR</code>, or Docker volume <code>simnav-studio-web-data</code>). Inside every data root, five distinct domains keep import, refresh, cleanup, and rollback strictly scoped.",
                ),
                table(
                    [
                        ("数据域", "Domain"),
                        ("目录 / 存储载体", "Directory / Store"),
                        ("写入与清理策略", "Write &amp; Eviction Policy"),
                    ],
                    [
                        [
                            ("<strong>1. 导航数据库</strong>", "<strong>1. Navigation DB</strong>"),
                            ("<code>Databases/</code> + <code>.active-database</code>", "<code>Databases/</code> + <code>.active-database</code>"),
                            ("首次启动复制内置/发行库；用户后续导入持久保留且升级不覆盖；禁止删除当前活跃库与内置基准库", "First launch seeds bundled/release copy; subsequent user imports persist across upgrades; active &amp; bundled copies are protected from deletion"),
                        ],
                        [
                            ("<strong>2. 离线地图包</strong>", "<strong>2. Offline Maps</strong>"),
                            ("<code>MapOffline/</code>（PMTiles / MBTiles / SQLite / <code>tiles/</code>）", "<code>MapOffline/</code> (PMTiles / MBTiles / SQLite / <code>tiles/</code>)"),
                            ("按唯一十六进制文件名 ID 选取；清理在线瓦片缓存绝不删除此处资源", "Selected by unique hex filename ID; clearing online tile cache never touches offline packages"),
                        ],
                        [
                            ("<strong>3. 在线瓦片与 DEM 缓存</strong>", "<strong>3. Online Tile &amp; DEM Cache</strong>"),
                            ("<code>MapCacheV3/</code>（512 MiB 磁盘 LRU + <code>rasterHot</code>/<code>demHot</code>）", "<code>MapCacheV3/</code> (512 MiB disk LRU + <code>rasterHot</code>/<code>demHot</code>)"),
                            ("<code>POST /api/map-cache/clear</code> 仅清空在线栅格/DEM 缓存并递增前端 URL 版本段 <code>_v...</code>", "<code>POST /api/map-cache/clear</code> evicts only online raster/DEM tiles and bumps the frontend <code>_v...</code> path segment"),
                        ],
                        [
                            ("<strong>4. FR24 缓存与私有会话</strong>", "<strong>4. FR24 Cache &amp; Session</strong>"),
                            ("<code>FR24/</code>（GPX/JSON/元数据）+ <code>Config/fr24-session.json</code>", "<code>FR24/</code> (GPX/JSON/meta) + <code>Config/fr24-session.json</code>"),
                            ("支持一键清理未收藏轨迹；WebKit / Chromium 私有验证 Profile 同样受限于独立数据根，不接触用户日常浏览器配置", "Supports clearing non-favorited downloads; private WebKit/Chromium verification profiles stay isolated inside the data root"),
                        ],
                        [
                            ("<strong>5. 暂存与内存代理缓存</strong>", "<strong>5. Staging &amp; Proxy Caches</strong>"),
                            ("<code>Uploads/&lt;UUID&gt;/</code> + <code>WeatherProxy</code> 内存 LRU", "<code>Uploads/&lt;UUID&gt;/</code> + <code>WeatherProxy</code> in-memory LRU"),
                            ("上传完成后立即回收 UUID 暂存目录；Open-Meteo（64 项，5m 新鲜/30m 过期降级）与 METAR（128 项，5m）纯内存管理", "UUID upload staging cleaned immediately after import; Open-Meteo (64 entries, 5m fresh / 30m stale) and METAR (128 entries, 5m) live strictly in RAM"),
                        ],
                    ],
                ),
                code_block(
                    """
# 示例：为隔离测试或独立环境指定 Local Web 数据根
Tools/LocalWeb/run.sh \\
  --database /path/to/e_dfd_PMDG_release.s3db \\
  --data-dir /tmp/simnav-isolated-data \\
  --port 8010
""",
                    lang="bash",
                    caption=("隔离数据根启动示例（不触碰默认开发或生产目录）", "Launching Local Web with an isolated data root (leaves default data untouched)"),
                ),
            ]),
        },
    ],
}
