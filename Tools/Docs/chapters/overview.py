"""Volume 1 · Product Overview & Core Workflows (docs/overview.html)."""

from __future__ import annotations

from . import (
    abstract,
    bi,
    callout,
    diagram,
    h3_bi,
    inbrief,
    interpret,
    ol_bi,
    p_bi,
    role,
    table,
    ul_bi,
    workflow_pair,
)

CHAPTER = {
    "id": "overview",
    "slug": "overview",
    "filename": "overview.html",
    "num": "01",
    "short_zh": "产品全景",
    "short_en": "Overview",
    "title_zh": "第 1 册 · 产品全景与核心工作流",
    "title_en": "Vol. 1 · Product Overview & Core Workflows",
    "summary_zh": "本地优先设计、三端平台差异、五个模拟飞行工作流实景、v150 源码中的飞行记录本与离线地图架构及其和 v1.0.0 发行版的区别。",
    "summary_en": "Local-first design, three platforms, five illustrated simulator workflows, and how Flight Log plus the Offline Atlas in v150 source differ from v1.0.0.",
    "sections": [
        {
            "id": "sec-01",
            "num": "01",
            "kicker_zh": "01 · 设计哲学与系统全景",
            "kicker_en": "01 · Philosophy & System Panorama",
            "title_zh": "为什么需要本地优先的一体化模拟飞行工作台？",
            "title_en": "Why a Local-First Unified Flight-Simulation Desk?",
            "body": "\n".join([
                abstract(
                    "SimNav Studio 将<strong>航路规划、机场与程序检查、飞行剖面与燃油估算、FR24 轨迹复盘、离线地图与本机实时跟飞</strong>收敛至单一工作台。全部核心业务均由同一套 Swift 引擎（<code>NavPlanner/Core</code>）与同一份 Web UI（<code>NavPlanner/Resources/Web</code>）本地计算，在线能力始终以虚线增强的方式存在，断网绝不中断主流程。",
                    "SimNav Studio unifies <strong>route planning, airport &amp; procedure inspection, flight profile &amp; fuel calculation, FR24 track replay, offline maps, and local moving-map telemetry</strong> inside one desk. Every core path runs locally on one Swift engine (<code>NavPlanner/Core</code>) and one Web UI (<code>NavPlanner/Resources/Web</code>); online integrations stay strictly optional dashed enhancements that degrade silently offline.",
                ),
                p_bi(
                    "传统模拟飞行规划往往在浏览器航图、独立桌面插件、在线气象页与外部转换器之间反复切换，且严重依赖外部账号或云端状态。SimNav Studio 反其道而行之：只要本地持有一份兼容 PMDG 结构的 SQLite 导航数据库，用户即可在完全离线状态下完成从自动航路规划、SID/STAR/APPROACH 弧线绘制到性能燃油与离线演示跟飞的全链路闭环。",
                    "Flight-sim workflows traditionally fragment across online chart portals, desktop plugins, weather tabs, and format converters. SimNav Studio flips the model: given a local PMDG-compatible SQLite navigation database, the entire pipeline—from automatic route resolution and SID/STAR/APPROACH arc geometry to fuel calculation and offline demo playback—operates locally with zero mandatory cloud dependency.",
                ),
                diagram(
                    "fig-01",
                    "三端共用工作台和 Swift 核心。中间是六个工作流及其可选在线服务，底部是六个本地数据域。",
                    "All three platforms share one workspace and Swift core. The middle shows six workflows and optional services; six local data domains appear below.",
                    [
                        ("blue", "UI / 传输入口", "UI / Transport Entry"),
                        ("teal", "本地优先核心", "Local-First Core"),
                        ("violet", "虚线可选在线增强", "Dashed Online Enhancement"),
                        ("amber", "本地存储与缓存域", "Local Data & Cache"),
                        ("rose", "安全门禁与约束", "Security & Constraints"),
                    ],
                ),
                interpret(
                    [
                        (
                            "设计原则",
                            "Core Principle",
                            "在<strong>计划</strong>中规划航路或导入 SimBrief 计划，结合<strong>机场</strong>的程序选择查看<strong>计算</strong>剖面。<strong>查询</strong>可将 FR24 实际航迹拟合成计划。<strong>记录</strong>独立保存个人航迹，也可将拟合结果发送到计划。<strong>设置</strong>管理数据源、地图和记录偏好。较短的手机横屏默认在地图旁显示一个工作面板，可在设置中选择三栏。重置与清理只作用于明确勾选的项目。",
                            "<strong>Plan</strong> builds a route or imports one from SimBrief. Procedures from <strong>Airport</strong> inform the <strong>Calc</strong> profile. <strong>Query</strong> matches FR24 tracks to a plan. <strong>Log</strong> independently stores personal tracks and can send a match to Plan. <strong>Settings</strong> manages data sources, maps and recording preferences. Compact landscape phones default to a map and one side panel; Settings also offers three columns. Reset affects only explicitly selected items.",
                        ),
                        (
                            "单源同构",
                            "Single Source",
                            "<code>NavPlanner</code> 是为兼容现有 Xcode 工程、Scheme、可执行文件与数据目录而保留的内部工程名，而非另一款产品。正式产品名为 <strong>SimNav Studio</strong>，桌面图标短名为 <strong>SimNav</strong>，Bundle Identifier 为 <code>com.mdxtom.simnavstudio</code>。",
                            "<code>NavPlanner</code> is the internal compatibility identifier preserved for the Xcode project, scheme, binary, and app-data directory—not a separate product. The formal brand is <strong>SimNav Studio</strong> (short icon name <strong>SimNav</strong>, Bundle ID <code>com.mdxtom.simnavstudio</code>).",
                        ),
                        (
                            "在线边界",
                            "Online Scope",
                            "Open-Meteo 高空风温、AviationWeather METAR/TAF、SimBrief OFP、Terrarium DEM 与 FR24 航班轨迹均为可选只读增强，超时、限流或离线时静默退回离线快照或本地确定性模型，从不阻断本地核心。",
                            "Open-Meteo upper-air winds, AviationWeather METAR/TAF, SimBrief OFP, Terrarium DEM, and FR24 tracks are optional read-only enhancements. Timeouts or offline states silently fall back to saved snapshots or local models without blocking local workflows.",
                        ),
                    ],
                    "架构一眼看懂",
                    "Reading the Architecture at a Glance",
                ),
            ]),
        },
        {
            "id": "sec-02",
            "num": "02",
            "kicker_zh": "02 · 三端正式交付矩阵",
            "kicker_en": "02 · Tri-Platform Delivery Matrix",
            "title_zh": "一套核心代码，三个正式运行平台",
            "title_en": "One Shared Codebase, Three Formal Platforms",
            "body": "\n".join([
                inbrief(
                    "SimNav Studio 正式交付 <strong>iOS / iPadOS App</strong>、<strong>macOS Catalyst App</strong> 与跨平台 <strong>Local Web（macOS / Windows / Linux）</strong>。三端运行完全相同的 Web 工作台与 Swift 规划内核，绝不维护第二套 UI 或独立后端。",
                    "SimNav Studio formally ships as an <strong>iOS / iPadOS App</strong>, a <strong>macOS Catalyst App</strong>, and cross-platform <strong>Local Web (macOS / Windows / Linux)</strong>. All three run the identical Web workspace and Swift core—there is no second frontend or backend to synchronize.",
                ),
                table(
                    [
                        ("正式平台", "Formal Platform"),
                        ("交付形态与签名边界", "Delivery & Signing"),
                        ("传输适配与数据隔离", "Transport & Data Isolation"),
                        ("适用角色", "Role"),
                    ],
                    [
                        [
                            ("<strong>iOS / iPadOS App</strong>", "<strong>iOS / iPadOS App</strong>"),
                            (
                                "Universal App；公开发布为 <code>-unsigned.ipa</code>（不含个人证书或 Profile，由用户以 AltStore / SideStore / Sideloadly 重签）",
                                "Universal App; public GitHub release ships as <code>-unsigned.ipa</code> (zero maintainer certs/profiles; user re-signs via AltStore / SideStore / Sideloadly)",
                            ),
                            (
                                "SwiftUI + <code>WKWebView</code> 经 <code>navplanner://</code> 与 <code>MapBridgeScriptHandler</code> 通信；支持 Apple Shortcuts（<code>AppIntents</code>）；数据驻留 App 沙盒",
                                "SwiftUI + <code>WKWebView</code> via <code>navplanner://</code> and <code>MapBridgeScriptHandler</code>; supports Apple Shortcuts (<code>AppIntents</code>); sandboxed App storage",
                            ),
                            role("apple", "Apple 端", "Apple Native"),
                        ],
                        [
                            ("<strong>macOS App</strong>", "<strong>macOS App</strong>"),
                            (
                                "arm64 + x86_64 Universal Mac Catalyst App；公开发布为 ad-hoc 签名、未 notarize 的 <code>-catalyst-adhoc.dmg</code>（非 AppKit 覆写或 iPad 封装）",
                                "Universal arm64/x86_64 Mac Catalyst App; public release ships as ad-hoc signed, unnotarized <code>-catalyst-adhoc.dmg</code> (not a separate AppKit port)",
                            ),
                            (
                                "复用同一 <code>NavPlannerSchemeHandler</code> 与三栏自适应布局；完整支持桌面键盘、大屏字页缓存与本地文件选择器",
                                "Shares <code>NavPlannerSchemeHandler</code> and three-pane responsive workspace; supports desktop keyboard, large-screen glyph atlas caching, and native file pickers",
                            ),
                            role("apple", "Apple 端", "Apple Native"),
                        ],
                        [
                            ("<strong>Local Web</strong><br>macOS / Windows / Linux", "<strong>Local Web</strong><br>macOS / Windows / Linux"),
                            (
                                "版本化 ZIP（<code>SimNav-Studio-&lt;ver&gt;-web/</code>）；macOS 优先原生通用二进制，Windows 优先原生 SwiftNIO <code>.exe</code>（无须 Swift/WSL），Linux/兜底走 Docker",
                                "Versioned ZIP (<code>SimNav-Studio-&lt;ver&gt;-web/</code>); macOS prefers universal native server, Windows prefers native SwiftNIO <code>.exe</code> (no Swift/WSL needed), Linux/fallback uses Docker",
                            ),
                            (
                                "仅绑定 <code>127.0.0.1</code>（默认 8010）；macOS/Linux 用 Hummingbird 2.22.0，Windows 用 SwiftNIO 2.101.3；独立 Local Web 数据根与命名 Docker Volume",
                                "Loopback <code>127.0.0.1</code> only (default 8010); Hummingbird 2.22.0 on macOS/Linux, SwiftNIO 2.101.3 on Windows; independent Web data root &amp; Docker volume",
                            ),
                            role("web", "Local Web", "Local Web"),
                        ],
                    ],
                    note=(
                        "UI 缩放策略保持跨端独立基准：UI Zoom 提供 -1 / 0 / +1 / +2 四档（每档步进 8%）；Local Web 的默认 0 档在浏览器中采用原 0 档的 92%（有效缩放 82.8%），同时保持 Apple 既有基线不变。",
                        "UI Zoom keeps platform-tuned baselines: four steps (-1 / 0 / +1 / +2, 8% per step). Local Web level 0 runs at 92% of the former baseline (82.8% effective browser scale) without altering Apple device baselines.",
                    ),
                ),
            ]),
        },
        {
            "id": "sec-03",
            "num": "03",
            "kicker_zh": "03 · 模拟飞行与个人记录",
            "kicker_en": "03 · Simulation and Personal Recording",
            "title_zh": "如何选择计划、查询或记录？",
            "title_en": "When to Use Plan, Query or Log",
            "body": "\n".join([
                inbrief(
                    '要规划航路，选「计划」；查找或拟合 FR24 航迹，选「查询」。要保存自己的实录，选「记录」打开<a href="ecosystem.html#sec-06">飞行记录本</a>。iPhone 或具备定位来源的 iPad 可直接记录，无需先做计划。Mac Catalyst 和 Local Web 可将 GPX / KML / CSV 航迹导入各自的本地记录簿，不采集设备位置。',
                    'Use <strong>Plan</strong> to build a route and <strong>Query</strong> to find or match FR24 tracks. Open <strong>Log</strong> for your <a href="ecosystem.html#sec-06">Flight Log</a>. Record on an iPhone or an iPad with a location source, even without a plan. Mac Catalyst and Local Web import GPX, KML or CSV tracks into their own local libraries without recording device location.',
                ),
                p_bi(
                    "以下五个模拟飞行场景沿用 v1.0.0 的 40 张截图（<code>Media/workflows/</code>），不显示后续新增的「记录」页签。用右上角语言和主题开关切换 iPhone 竖屏与 iPad 横屏截图的中英及日夜版本。",
                    "The five simulator walkthroughs use the 40 v1.0.0 screenshots in <code>Media/workflows/</code>, before the Log tab was added. Use the language and theme switches to see the matching iPhone portrait and iPad landscape captures.",
                ),
                h3_bi("工作流 01 · Plan：本地航路规划、可视化微调与格式交换", "Workflow 01 · Plan: Local Route Planning, Visual Editing & Exchange"),
                p_bi(
                    f"{role('core', '本地核心', 'Local Core')} {role('v122', 'v122 拓展', 'v122 Extended')} 在 <strong>Plan</strong> 页输入起降机场（支持 <code>⇄</code> 互换及可选 <code>ALTN</code> 备降场），留空即可触发全自动 SID/Airway/STAR 规划，或在两航点间插入 <code>***</code> 仅自动补全该航段。v122 起支持 5 种自定义经纬度坐标（如 <code>5030N/02000W</code>）、地图弹窗快捷 <strong>+ 航路 / DCT / 绕飞</strong>、可折叠航路点编辑器、<strong>ETOPS 60/120/180</strong> 覆盖圈，以及 MSFS <code>.pln</code> / X-Plane <code>.fms</code> / PMDG <code>.rte</code> / GPX / GeoJSON / <code>.simnav</code> 方案包双向交换与 SimBrief OFP 一键导入。",
                    f"{role('core', 'Local Core', 'Local Core')} {role('v122', 'v122 Extended', 'v122 Extended')} Enter departure and arrival in <strong>Plan</strong> (with <code>⇄</code> swap and optional <code>ALTN</code>), leave the route blank for full automatic SID/Airway/STAR resolution, or insert <code>***</code> to auto-bridge a segment. v122 adds five custom lat/lon formats (e.g. <code>5030N/02000W</code>), map popup actions (<strong>+ Route / DCT / Avoid</strong>), collapsible waypoint editing, <strong>ETOPS 60/120/180</strong> rings, six-format exchange (<code>.pln</code> / <code>.fms</code> / <code>.rte</code> / GPX / GeoJSON / <code>.simnav</code>), and optional SimBrief OFP import.",
                ),
                workflow_pair(
                    "01-plan",
                    "LGAV 至 EDDM 自动航路规划",
                    "Automatic route planning LGAV to EDDM",
                    "工作流 01 实景（LGAV → EDDM 自动规划）：左为 iPhone 竖屏紧凑操作抽屉，右为 iPad / macOS 横屏三栏视图。",
                    "Workflow 01 (LGAV → EDDM auto-plan): iPhone portrait compact sheet on the left, iPad / macOS three-column layout on the right.",
                ),
                h3_bi("工作流 02 · Airport：跑道风分量、实时 METAR 与多程序总览", "Workflow 02 · Airport: Runway Winds, Live METAR & Procedure Overview"),
                p_bi(
                    f"{role('core', '本地核心', 'Local Core')} {role('online', '可选 METAR', 'Optional METAR')} 在 <strong>Airport</strong> 页可于起飞、到达、手动与 <code>ALTN</code> 槽位间无缝切换。联网时顶部呈现实时 <strong>METAR / TAF</strong> 卡片（<code>VFR/MVFR/IFR/LIFR</code> 徽标、风向风速、QNH 与可展开原始报文），并自动在每条跑道旁标注整数化顶风/顺风与侧风分量（如 <code>RW03L HW 19</code>）；断网静默降级不阻断本地跑道、频率与 <code>SID/STAR/APPROACH</code> 查阅。选定具体跑道（如 <code>EDDM RW08R</code>）后点击 <strong>STAR</strong> 标题即可同屏预览全部兼容程序，并按公共入口航点分组聚焦。",
                    f"{role('core', 'Local Core', 'Local Core')} {role('online', 'Optional METAR', 'Optional METAR')} Switch smoothly across departure, arrival, manual, and <code>ALTN</code> slots in <strong>Airport</strong>. When online, a live <strong>METAR / TAF</strong> card (flight-category pill, wind, QNH, expandable raw reports) pairs with rounded runway headwind/tailwind tags (e.g. <code>RW03L HW 19</code>); offline degrades silently. Selecting a runway (e.g. <code>EDDM RW08R</code>) and tapping the <strong>STAR</strong> heading previews all compatible paths at once, grouped by common entry fix.",
                ),
                workflow_pair(
                    "02-procedure",
                    "EDDM RW08R 多 STAR 程序总览",
                    "EDDM RW08R STAR procedure overview",
                    "工作流 02 实景（EDDM RW08R STAR 总览）：10 条兼容进场程序与航点卡片同屏避让排布（重叠为 0）。",
                    "Workflow 02 (EDDM RW08R STAR overview): 10 compatible STAR trajectories and fix cards rendered with zero callout overlap.",
                ),
                h3_bi("工作流 03 · Calc：SimBrief 风格剖面、燃油、CI 与实时跟飞联动", "Workflow 03 · Calc: SimBrief-Style Profile, Fuel, CI & Moving-Map Sync"),
                p_bi(
                    f"{role('core', '本地核心', 'Local Core')} {role('online', '可选气象/DEM', 'Optional Weather/DEM')} 在 <strong>Calc</strong> 页选择两级机型（或导入自定义 JSON 机型性能包），配置 ZFW、携带燃油（支持一键补齐最低起飞油）、巡航高度、Mach、<strong>Cost Index（CI）</strong>与下降率。三段式 OFP 矢量剖面同步呈现 FL/hPa 双轴、云带、相对机头风羽、真实高空 <strong>OAT / ISA 偏差</strong>、Terrarium DEM 地形、降水柱、Procedure 高度约束、阶梯爬升建议与可编辑阶梯高度覆盖；设置备降场后按大圆距离核算真实 <code>ALTN</code> 油耗，开启实时跟飞或离线演示时同步显示飞机位置与距 TOD 剩余里程。",
                    f"{role('core', 'Local Core', 'Local Core')} {role('online', 'Optional Weather/DEM', 'Optional Weather/DEM')} Configure aircraft (or import custom JSON performance packs), ZFW, onboard fuel (with one-click Minimum T/Off fill), cruise FL, Mach, <strong>Cost Index (CI)</strong>, and descent rate in <strong>Calc</strong>. The three-band OFP profile integrates FL/hPa dual axes, pressure-level clouds, relative wind barbs, real upper-air <strong>OAT / ISA</strong>, Terrarium DEM terrain, precipitation bars, procedure altitude caps, step-climb hints, and interactive step-altitude overrides—plus great-circle <code>ALTN</code> fuel and live aircraft / distance-to-TOD markers.",
                ),
                workflow_pair(
                    "03-calculate",
                    "LGAV 至 EDDM 飞行剖面与燃油计算",
                    "LGAV to EDDM flight profile and fuel calculation",
                    "工作流 03 实景（A320-200 @ FL370 M0.78）：等比 SVG 三段式 OFP 剖面与紧凑双栏 Planned Fuel 简报。",
                    "Workflow 03 (A320-200 @ FL370 M0.78): aspect-locked three-band OFP profile and compact Planned Fuel table.",
                ),
                h3_bi("工作流 04 · Query：FR24 真实航班查询、回放与 Procedure-First 拟合", "Workflow 04 · Query: FR24 Lookup, Playback & Procedure-First Matching"),
                p_bi(
                    f"{role('online', '可选 FR24', 'Optional FR24')} {role('core', '本地拟合核心', 'Local Matching Core')} <strong>Query</strong> 页优先经共享 Swift <code>FR24Service</code> 静默查询航线最近 10 个航班或按航班号检索（无需官方 API 密钥）。仅当 FR24 触发人机验证时，才由用户显式打开隔离验证页（Apple 与 macOS Local Web 为 App 自有 WebKit，Windows/Linux 为私有 Chromium CDP）并在通过后自动回传会话与关闭窗口。已下载轨迹缓存在本地 GPX/JSON 中；点击拟合时自动同步实际起降机场并按 <strong>Procedure-First</strong> 优先识别完整 SID/STAR/APPROACH。",
                    f"{role('online', 'Optional FR24', 'Optional FR24')} {role('core', 'Local Matching Core', 'Local Matching Core')} <strong>Query</strong> talks to the shared Swift <code>FR24Service</code> first—no official API key required. Only if FR24 challenges the session does the user explicitly open an isolated verification window (App-owned WebKit on Apple &amp; macOS Local Web; private Chromium CDP on Windows/Linux), which syncs and closes automatically. Downloaded tracks cache locally as GPX/JSON and match against the local nav database using <strong>Procedure-First</strong> terminal recognition.",
                ),
                workflow_pair(
                    "04-fr24",
                    "FR24 航班轨迹绘制与高度速度剖面",
                    "FR24 track replay and altitude/speed profile",
                    "工作流 04 实景（A3 802 确定性 480 点轨迹）：地图模拟航迹与双轴高度/速度剖面联动检视。",
                    "Workflow 04 (A3 802 simulated 480-point track): map trajectory synchronized with dual-axis altitude/speed playback.",
                ),
                h3_bi("工作流 05 · Settings：离线地图、±50 NM 走廊、跟飞遥测与导航数据库", "Workflow 05 · Settings: Offline Maps, ±50 NM Corridors, Telemetry & Databases"),
                p_bi(
                    f"{role('core', '本地核心', 'Local Core')} {role('security', '隔离管理', 'Isolated Domains')} 在 <strong>Settings</strong> 页管理规划与跟飞资源：切换在线栅格/矢量底图（含原生暗色航空矢量与 Offset 清晰度）、调节在线与离线地图共用的五档叠加层密度、导入或按当前航路一键框选 <strong>±50 NM 航路走廊离线包</strong>（可选同步缓存沿线 DEM 与离线气象快照）、管理 PMDG 兼容导航数据库（导入校验/切换/恢复内置库）、配置仅监听 <code>127.0.0.1</code> 的模拟器 UDP 遥测（默认端口 <code>49003</code>）以及导出/恢复 <code>.simnav</code> 工作空间快照。",
                    f"{role('core', 'Local Core', 'Local Core')} {role('security', 'Isolated Domains', 'Isolated Domains')} <strong>Settings</strong> manages planning and simulator resources: switch online raster/vector basemaps (including native dark aviation vector styles and clarity offsets), choose one of five overlay densities for both online and offline maps, import or frame <strong>±50 NM route corridor packs</strong> (optionally pre-caching along-route DEM &amp; weather snapshots), import/switch/restore PMDG-compatible SQLite nav databases, configure the loopback-only (<code>127.0.0.1:49003</code>) simulator UDP receiver, and back up/restore <code>.simnav</code> workspaces.",
                ),
                workflow_pair(
                    "05-settings",
                    "航空矢量底图与叠加层密度设置",
                    "Aero basemap and overlay density settings",
                    "工作流 05 实景：航空图默认选中。叠加层密度的五个档位与地图工具栏同步。",
                    "Workflow 05: Aero is selected by default. The five density levels stay in sync with the map toolbar.",
                ),
            ]),
        },
        {
            "id": "sec-04",
            "num": "04",
            "kicker_zh": "04 · 当前源码树 vs 历史归档边界",
            "kicker_en": "04 · Active Source Tree vs. Historical Archive",
            "title_zh": "v150 源码、v1.0.0（构建 4）与历史归档",
            "title_en": "Source v150, Version 1.0.0 (Build 4) and Archives",
            "body": "\n".join([
                p_bi(
                    "当前源码 <code>20261229-workbench-v150</code> 支持计划变更对照、离线出发检查和实飞定位质量时间轴，保留紧凑图幅工具栏避让和 Apple 文件选择时序修复。下表的 v1.0.0（构建 4）IPA、DMG 与 Web ZIP 仍为 v132，不含「记录」或 Offline Atlas。历史发行包的验收不能替代本版测试。",
                    "Source <code>20261229-workbench-v150</code> adds plan comparison, offline preflight and a fix-quality timeline. It retains the compact toolbar and Apple picker fixes. The v1.0.0 (build 4) IPA, DMG and Web ZIP below still use v132, without Log or Offline Atlas. Release checks for those files do not validate the current source.",
                ),
                table(
                    [
                        ("维度", "Dimension"),
                        ("发行版（<code>v1.0.0 / v132</code>）", "Release (<code>v1.0.0 / v132</code>)"),
                        ("历史归档（<code>releases/release-0.1.0..0.1.2</code>）", "Historical Archives (<code>releases/release-0.1.0..0.1.2</code>)"),
                    ],
                    [
                        [
                            ("资源版本标记", "Resource Version"),
                            ("<code>navplanner-resource-version = 20261220-release-v132</code>", "<code>navplanner-resource-version = 20261220-release-v132</code>"),
                            ("封存各自发布提交的 manifest 与 SHA-256 校验清单", "Frozen under each release's manifest and SHA-256 sums"),
                        ],
                        [
                            ("地图与矢量内核", "Map &amp; Vector Kernel"),
                            ("连续浮点相机与目标累积 160 ms 按钮缩放滑行（含中断滑行单次 <code>zoomend</code> 收敛与连击控件穿透）、<code>cover→detail→refine</code> 渐进栅格、OpenFreeMap <code>Topo Vector</code>（保留道路/建筑）与默认的日/夜 <code>Aero</code>（屏蔽 8 类杂项源图层 + 28 个显式 ID）、语义水系/机场地形排序、真实基础瓦片就绪判定与严格离线故障恢复、离线 Protomaps v4 / OpenMapTiles 原生暗色矢量、<code>SNM1</code> 52B 航路 + 自动避让徽标的单向飞镖箭头 + 航段相对计划航路方向、跨日界线/极区保护走廊", "Continuous camera with target-accumulating 160 ms zoom glide (single-<code>zoomend</code> interruption &amp; rapid-click control passthrough), <code>cover→detail→refine</code> raster, OpenFreeMap <code>Topo Vector</code> (retaining roads/buildings) vs. the default Light/Dark <code>Aero</code> (suppressing 8 source-layer categories + 28 explicit IDs), semantic water/aeroway terrain ordering, genuine base-tile readiness &amp; strict offline recovery, offline Protomaps v4 / OpenMapTiles dark vector, <code>SNM1</code> 52B airways + badge-clearing one-way darts + leg-relative planned airway directions, and antimeridian/polar-guarded corridors"),
                            ("早期已审查快照，不包含后续 v117–v132 内核升级", "Earlier reviewed snapshots prior to v117–v132 kernel upgrades"),
                        ],
                        [
                            ("模拟飞行、端侧体验与验证边界", "Flight-Sim, Mobile UX &amp; Verification Scope"),
                            ("6 格式交换与无损 <code>.simnav</code>、SimBrief OFP、METAR/TAF 跑道风、自洽一键补齐最低起飞油、保留爬升/下降包线的阶梯高度覆盖、未改动 CI 失焦保留手调 Mach、右下角 EFB 跟飞（独立位置新鲜度、品红尾迹、<code>gs/20</code> 真 3 分钟预测向量、事务化 UDP 同步、HTTP/<code>bridge</code> 识别与共享沿航路 TOD）、Apple Shortcuts、iOS 三层零自动缩放锁与分场景表单字号策略、WebGL 上浮层移除 <code>backdrop-filter</code>、全安全区贴底导航栏、弹窗打开零漂移抽屉缩放、旋屏页签同步与 <code>NavPlannerSchemeHandler</code> 三队列/序列化生命周期加固；该版本的自动化与无头结果不代表真机或实网验收", "6-format exchange &amp; lossless <code>.simnav</code>, SimBrief OFP, METAR/TAF runway winds, self-consistent Fill Min Fuel solver, climb/descent-preserving step-altitude envelopes, unchanged-CI blur preserving manual Mach, bottom-right EFB Moving Map (separate position freshness, Aviation Magenta trail, true <code>gs/20</code> 3-min vector, transactional UDP sync, HTTP/<code>bridge</code> detection &amp; shared along-route TOD), Apple Shortcuts, 3-layer iOS zoom lock &amp; documented mobile form sizing, iOS/mobile <code>backdrop-filter</code> removal over WebGL, full safe-area flush bottom dock, popup-open zero-drift sheet resize, rotation tab reconciliation, and <code>NavPlannerSchemeHandler</code> 3-queue serialized lifecycle hardening; automated and headless results for that version do not establish physical-device or live-network acceptance"),
                            ("保持只读归档，严禁覆盖；用 <code>verify_archive.py</code> 离线核验", "Preserved read-only and never overwritten; verified offline via <code>verify_archive.py</code>"),
                        ],
                    ],
                ),
            ]),
        },
        {
            "id": "sec-05",
            "num": "05",
            "kicker_zh": "05 · 安全免责与数据权利边界",
            "kicker_en": "05 · Safety Notice & Data Rights",
            "title_zh": "模拟飞行与个人记录：使用边界及数据权利",
            "title_en": "Simulation and Personal Logs: Usage and Data Rights",
            "body": "\n".join([
                callout(
                    "caution",
                    "规划仅限模拟飞行，飞行记录本仅用于个人记录与复盘",
                    "Simulator planning and personal flight logging only",
                    "SimNav Studio 不是经过适航认证的航空软件，严禁用于真实飞行计划、真实导航、签派放行、运行决策或任何安全关键航空活动。真实飞行必须始终以官方航行资料、管制指令、适航机载设备及现行运行程序为准。",
                    "SimNav Studio is NOT certified aviation software and must NEVER be used for real-world flight planning, navigation, dispatch, operational decisions, or any safety-critical aviation activity. Real-world operations must rely exclusively on official aeronautical publications, ATC clearances, certified avionics, and current operational procedures.",
                ),
                ul_bi([
                    (
                        "<strong>公开仓库不含导航数据库</strong>：根级 <code>database/</code> 与开发 bundle 目录均已被 Git 忽略；用户导入的 PMDG <code>.s3db</code>、第三方离线地图包、底图服务与 FR24 数据受各自版权与条款约束，使用者须自行确认使用与再分发权利。",
                        "<strong>No navigation database in public Git</strong>: root <code>database/</code> and development bundle resources are Git-ignored. User-imported PMDG <code>.s3db</code> files, offline map packs, basemap providers, and FR24 data remain subject to third-party copyrights and terms.",
                    ),
                    (
                        "<strong>发行示例库授权门禁</strong>：本地构建的正式发行候选会将同一份 <code>database/e_dfd_PMDG_release.s3db</code> 逐字节封入 IPA、DMG 与 Web ZIP 以确保三端首次启动体验一致；在取得随附声明要求的书面再分发许可前，维护者不得公开发布含该数据库的二进制工件。",
                        "<strong>Release sample-database redistribution gate</strong>: local release builds bundle one byte-identical sample database across IPA, DMG, and Web ZIP for consistent first-launch experience. Maintainers must not publish artifacts containing that database until written redistribution permission is confirmed.",
                    ),
                    (
                        "<strong>零反爬绕过与零个人凭据泄漏</strong>：SimNav Studio 不绕过 Cloudflare、不自动化处理 CAPTCHA，不在公开源码或构建产物中包含任何个人证书、Team ID、账号邮箱或本机家目录路径。",
                        "<strong>Zero anti-bot bypass &amp; zero credential leakage</strong>: SimNav Studio never bypasses Cloudflare or automates CAPTCHAs, and enforces automated audits guaranteeing zero personal certificates, Team IDs, emails, or host home paths in tracked source or public artifacts.",
                    ),
                ]),
            ]),
        },
    ],
}
