"""Volume 5 · Live Moving Map, FR24 & Simulator Ecosystem (docs/ecosystem.html)."""

from __future__ import annotations

from . import (
    abstract,
    callout,
    code_block,
    diagram,
    h3_bi,
    inbrief,
    interpret,
    method_pair,
    ol_bi,
    p_bi,
    role,
    table,
)

CHAPTER = {
    "id": "ecosystem",
    "slug": "ecosystem",
    "filename": "ecosystem.html",
    "num": "05",
    "short_zh": "生态与跟飞",
    "short_en": "Ecosystem",
    "title_zh": "第 5 册 · 实时跟飞、FR24 与模拟器生态",
    "title_en": "Vol. 5 · Live Moving Map, FR24 & Simulator Ecosystem",
    "summary_zh": "模拟器跟飞与演示、FR24、六种航路格式、SimBrief 与快捷指令；个人飞行实录、GPX / KML / CSV 导入、复盘对照与本地归档迁移。",
    "summary_en": "Simulator and demo flights, FR24, six plan formats, SimBrief and Shortcuts. Flight Log covers recording, GPX / KML / CSV import, debrief and local archive transfer.",
    "sections": [
        {
            "id": "sec-01",
            "num": "01",
            "kicker_zh": "01 · 实时跟飞与模拟器遥测引擎",
            "kicker_en": "01 · Live Moving Map & Telemetry Engine",
            "title_zh": "三路遥测入口：127.0.0.1:49003 UDP、HTTP 推流与离线演示飞行",
            "title_en": "Three Telemetry Inputs: 127.0.0.1:49003 UDP, HTTP Push & Demo Flight",
            "body": "\n".join([
                abstract(
                    "<code>Runtime/TelemetryService.swift</code> 为 SimNav Studio 引入安全、零外部驱动依赖的实时跟飞（Moving Map）能力。系统同时支持<strong>本机回环 UDP 监听</strong>、<strong>鉴权 HTTP JSON 推流</strong>与 <strong>100% 离线沿航路演示飞行</strong>，在地图实时绘制飞机朝向与 1,200 点尾迹的同时，将飞机当前里程与距 TOD 剩余距离实时同步至 Calc 剖面图。",
                    "<code>Runtime/TelemetryService.swift</code> brings safe, driver-free Moving Map telemetry to SimNav Studio across three input modes—<strong>loopback-only UDP</strong>, <strong>authenticated HTTP JSON push</strong>, and <strong>100% offline route Demo Flight</strong>—projecting aircraft heading, a 1,200-point trail, and live distance-to-TOD onto both the map and Calc profile.",
                ),
                p_bi(
                    "位置、高度、地速与航向各自计时，按来源和会话隔离，使用单调时间判断过期。只收到新航向不表示位置恢复；缺 MSL 或地速时不以 AGL、IAS 或 TAS 代替。离线演示与计算剖面共用球面航段插值，换计划时停止旧演示。",
                    "Position, altitude, ground speed and heading age independently on a monotonic clock, scoped to the source and session. Heading alone does not refresh position. AGL, IAS and TAS never fill in missing MSL or ground speed. The offline demo shares spherical leg interpolation with Calc and stops when the plan is replaced.",
                ),
                diagram(
                    "fig-07",
                    "模拟器 UDP / HTTP 通过 TelemetryService 提供最多 1,200 点的去重尾迹。离线演示在前端沿计划飞行。两者都能驱动地图和计算剖面，但不会写入个人记录本。",
                    "TelemetryService accepts simulator UDP / HTTP data and maintains up to 1,200 trail points. The offline demo follows the plan in the UI. Both drive the map and Calc profile without writing to the personal logbook.",
                    [
                        ("blue", "遥测与模拟器入口", "Telemetry &amp; Sim Inputs"),
                        ("teal", "TelemetryService 核心", "TelemetryService Core"),
                        ("violet", "FR24 / SimBrief 可选在线", "FR24 / SimBrief Optional"),
                        ("rose", "回环与隔离安全边界", "Loopback &amp; Isolation Gates"),
                    ],
                ),
                table(
                    [
                        ("遥测通道", "Telemetry Input"),
                        ("协议与端口边界", "Protocol &amp; Binding"),
                        ("平台支持与行为细节", "Platform Support &amp; Behavior"),
                    ],
                    [
                        [
                            (f"<strong>回环 UDP 监听</strong> {role('security', '默认关闭', 'Off by Default')}", f"<strong>Loopback UDP</strong> {role('security', 'Off by Default', 'Off by Default')}"),
                            ("仅绑定 <code>127.0.0.1</code>，默认端口 <code>49003</code>（范围 <code>1024–65535</code>），单包上限 8 KiB", "Binds strictly to <code>127.0.0.1</code>, default port <code>49003</code> (<code>1024–65535</code>), max 8 KiB/packet"),
                            ("macOS / iOS / Linux 使用纯 POSIX BSD Socket（无额外依赖）在后台线程轮询；同时解析 <strong>X-Plane <code>DATA\\0</code> 二进制帧</strong> 与通用 <strong>UTF-8 JSON</strong>；Windows 明确提示使用 HTTP 推流", "Pure POSIX BSD socket thread on macOS/iOS/Linux parsing both <strong>X-Plane <code>DATA\\0</code> binary</strong> and <strong>UTF-8 JSON</strong>; Windows safely directs bridges to HTTP push"),
                        ],
                        [
                            (f"<strong>鉴权 HTTP 推流</strong> {role('web', '全平台', 'All Platforms')}", f"<strong>HTTP Push</strong> {role('web', 'All Platforms', 'All Platforms')}"),
                            ("<code>POST /api/telemetry/update</code>（强制 POST + <code>X-SimNav-Token</code> + 回环校验）", "<code>POST /api/telemetry/update</code> (POST + <code>X-SimNav-Token</code> + loopback gate)"),
                            ("供 MSFS SimConnect / FSUIPC / X-Plane Python 伴侣脚本推送坐标、高度、航向、地速、垂直速度；越界坐标拒返 <code>400</code>；后端标记源为 <code>bridge</code>，前端 <code>isHttpTelemetrySource()</code> 将 <code>bridge</code> 与 <code>http</code> 统一识别为 <strong>HTTP</strong> 徽标并保留空值观测（缺失项显 <code>--</code> 而非伪造 <code>0</code>）", "Accepts JSON from MSFS SimConnect / FSUIPC / custom bridges (invalid coordinates rejected with <code>400</code>). Backend tags source as <code>bridge</code>, mapped explicitly alongside <code>http</code> by <code>isHttpTelemetrySource()</code> to the <strong>HTTP</strong> badge while preserving nullable metrics (rendered as <code>--</code> instead of fake <code>0</code>)"),
                        ],
                        [
                            (f"<strong>离线演示飞行</strong> {role('core', '100% 离线', '100% Offline')}", f"<strong>Demo Flight</strong> {role('core', '100% Offline', '100% Offline')}"),
                            ("纯前端按当前已规划航路插值推进（支持暂停、重播、1×/4×/8×/20× 倍速与进度条）", "Pure frontend playback along active route (pause, replay, 1×/4×/8×/20× speeds, and progress bar)"),
                            ("无需模拟器、无需网络即可在地图右下角 <strong>跟飞</strong> 图标（缩放控件正上方）一键展开浮层面板，配合顶部居中精简实时 HUD 条（<code>GS/ALT/HDG/VS/TOD</code>，按实际地图宽度自适应折叠）与 20% 前视偏置演练整条航路", "Launch directly from the bottom-right <strong>Track</strong> button (stacked above Zoom) with a non-shifting popover/card, width-adaptive top-center slim live HUD strip (<code>GS/ALT/HDG/VS/TOD</code>), and 20% look-ahead offset"),
                        ],
                    ],
                    note=(
                        "EFB 交互、位置新鲜度与事务化 UDP 同步（v123–v125）：TelemetryService 独立跟踪位置新鲜度（positionUpdatedAt / position_fresh / stale / position_age_seconds，仅含速度或航向的帧不会续命陈旧坐标；15 秒无有效位置自动标为过期；实例级 ISO8601DateFormatter 由 formatterLock 串行保护），仅在水平移动 ≥ 0.05 NM 或高度变化 ≥ 100 ft 时追加尾迹点（上限 1,200 点），前端按请求序号隔离每次跟飞，停止后再启动时忽略旧轮询返回的位置和错误。客户端另设过期期限确保断链或轮询失败时在 HUD、地图、居中与 Calc 剖面一致退出活跃态。地图以航电品红（日间 #D81B60 / 夜间 #FF4DA6）绘制本机与描边尾迹，并按精确 3 分钟公式 gs / 20 NM 绘制前向预测向量（地面静止 gs &lt; 15 kt 或缺航向时隐藏）；HUD 与 Calc 共用 resolveAlongRouteProgress() 解算沿航路进度与 TOD。拖动地图自动解除跟随（一键居中恢复锁定），跟飞浮层与设置页通过 parseValidUdpPort()、代际序号（telemetryConfigGen / telemetryAppliedStateSeq）实现事务化端口同步（保留已停用的自定义端口），清空尾迹仅提交 { clear_trail: true } 绝不意外重启已停止的 UDP 监听。",
                        "EFB UX, position freshness &amp; transactional UDP sync (v123–v125): TelemetryService tracks position freshness separately from generic packet timestamps (positionUpdatedAt / position_fresh / stale / position_age_seconds so speed/heading-only packets never refresh stale coordinates; 15 s expiry; instance-owned ISO8601DateFormatter guarded by formatterLock) and appends trail points after ≥ 0.05 NM or ≥ 100 ft deltas (1,200-point cap). Each live poll has a request ID. Stopping and restarting discards late positions and errors from the previous session. A client-side expiry deadline is also enforced so backend staleness or failed polls clear live state consistently across HUD, map, Recenter, and Calc. Map renders Aviation Magenta (#D81B60 day / #FF4DA6 night) ownship and cased trail with a true 3-minute geodesic heading vector strictly equal to gs / 20 NM (suppressed when gs &lt; 15 kt or heading is null), sharing resolveAlongRouteProgress() with Calc for consistent along-route progress and TOD. Dragging auto-unlocks Follow with 1-tap Recenter; Moving Map ↔ Settings UDP sync uses parseValidUdpPort() and generation guards (telemetryConfigGen / telemetryAppliedStateSeq) to preserve disabled custom ports, while Clear Trail sends { clear_trail: true } alone so a stopped listener is never restarted.",
                    ),
                ),
            ]),
        },
        {
            "id": "sec-02",
            "num": "02",
            "kicker_zh": "02 · FR24 后端优先架构与隔离验证边界",
            "kicker_en": "02 · Backend-First FR24 & Isolated Verification Boundaries",
            "title_zh": "不接触日常浏览器、不绕过人机校验的合规 FR24 集成",
            "title_en": "Compliant FR24 Integration Without Touching User Profiles or Bypassing Checks",
            "body": "\n".join([
                inbrief(
                    "Apple App 与 Local Web 共用同一套 Swift <code>FR24/FR24Service.swift</code>。所有航线查询、航班号历史、轨迹下载、缓存与拟合均在后台通过共享 Swift 后端直接执行，<strong>不要求官方 API 凭据、不打开浏览器数据页，也绝不读取用户日常浏览器的 Cookie 或配置</strong>。",
                    "Apple Apps and Local Web share one Swift <code>FR24/FR24Service.swift</code>. Route schedules, flight histories, playback downloads, caching, and track matching execute directly inside the Swift backend—requiring no official API key, opening no browser data tabs, and never touching user browser profiles.",
                ),
                p_bi(
                    "查询先区分真实航迹和计划预览。结果与历史查询沿用发起请求时的起降点。多条 GPX 航迹按编号选择，Local Web 也支持 KML 和 CSV。断段不连线。摘要标出点数、时间跨度、分段与跨日界线。清除或替换航迹会使旧拟合失效。FR24 的 JSON、GPX 和元信息按代写入，完成后才切换索引，未完成的写入不会替换可用旧版本。",
                    "Query distinguishes actual tracks from plan previews. Results and history stay bound to the original endpoints. Choose a numbered GPX track; Local Web also supports KML and CSV. Explicit breaks remain unconnected. The summary shows point count, time span, segments and date-line crossing. Clearing or replacing a track invalidates pending fits. FR24 stages JSON, GPX and metadata together and switches the index only after the complete generation has been written.",
                ),
                method_pair([
                    (
                        "韧性查询与计划态隔离",
                        "Resilient Lookup &amp; Scheduled Isolation",
                        "当 FR24 拒绝某机场的首选代码时，<code>FR24Service</code> 自动回退尝试其等价 IATA/ICAO 候选，并保留起飞或到达任一成功分支而非丢弃整条航线结果。对于尚未起飞的航班，UI 以深灰色计划卡片呈现并明确标注无实际轨迹，仅可按需由本地自动规划器绘制<strong>虚线预览</strong>，不代表实际或申报航路。预览独立解析起降机场，不改变计划、程序和跑道。若任一端无法确认，会提示缺失的机场，不借用当前计划的机场补线；清除绘制也会取消未完成的预览。",
                        "If FR24 rejects an airport's preferred code, <code>FR24Service</code> retries equivalent IATA/ICAO candidates and preserves whichever departure or arrival branch succeeded. Unflown flights appear as dark-gray scheduled cards whose optional local-planner <strong>dashed preview</strong> is explicitly labeled as synthetic—not an actual or filed track. The preview resolves both airports independently of the plan, procedures and runways. An unresolved endpoint is reported rather than borrowed from the plan. Clearing the track cancels a pending preview.",
                    ),
                    (
                        "Apple / macOS 验证窗口",
                        "Apple &amp; macOS WebKit",
                        f"{role('apple', '自有 WebKit', 'App-Owned WebKit')} 仅当 FR24 实际触发人机验证且用户主动点击 <strong>打开 FR24 验证页</strong> 时，Apple App 与 macOS Local Web（<code>LocalWebFR24WebKitVerification.swift</code>）才弹出 App 自有的隔离 <code>WKWebView</code> 窗口；用户正常完成验证后自动同步会话至 <code>Config/fr24-session.json</code> 并关闭窗口，全程不启动 Safari/Chrome/Edge。",
                        f"{role('apple', 'App-Owned WebKit', 'App-Owned WebKit')} Only when FR24 challenges a request and the user clicks <strong>Open FR24 Verification Page</strong> do Apple Apps and macOS Local Web (<code>LocalWebFR24WebKitVerification.swift</code>) open an App-owned isolated <code>WKWebView</code>; once verified, the session syncs into <code>Config/fr24-session.json</code> and closes automatically without launching external browsers.",
                    ),
                    (
                        "Win / Linux 隔离 CDP",
                        "Win / Linux Private CDP",
                        f"{role('web', '私有 Chromium', 'Private Chromium')} Windows 与 Linux Local Web 从宿主环境选取可用 Chrome/Chromium/Edge，在独立数据根下建立隔离临时 Profile 并监听<strong>随机非零本机回环 DevTools 端口</strong>。Docker 模式下，Linux 仅通过私有 Compose 网关中继、Windows 使用带一次性随机 Token 的临时宿主 PowerShell 中继（转发前剥离 Token）；Swift 侧通过锁定版 SwiftNIO WebSocket/HTTP 驱动会话交接。",
                        f"{role('web', 'Private Chromium', 'Private Chromium')} Windows and Linux Local Web select an installed Chrome/Chromium/Edge with an isolated profile under the Web data root and a <strong>randomized non-zero loopback DevTools port</strong>. Under Docker, Linux relays only over the private Compose gateway and Windows uses an ephemeral token-authenticated PowerShell relay (stripping the token before forwarding); SwiftNIO drives CDP handoff.",
                    ),
                ]),
                callout(
                    "note",
                    "合规与离线边界",
                    "Compliance & Offline Guarantee",
                    "SimNav Studio <strong>绝不绕过 Cloudflare，也绝不自动化处理 CAPTCHA</strong>。宿主无兼容浏览器或桌面环境时，启动器仅单独提示 FR24 验证桥不可用；本地规划、离线地图、GPX 导入（浏览器端另支持授权导出的 FR24 CSV 与 KML）与本地轨迹拟合均不受任何影响。",
                    "SimNav Studio <strong>never bypasses Cloudflare or automates CAPTCHAs</strong>. If a host lacks a browser or display, only the optional FR24 bridge reports unavailable—local planning, offline maps, GPX imports (plus authorized FR24 CSV/KML in Local Web), and local track matching remain 100% operational.",
                ),
            ]),
        },
        {
            "id": "sec-03",
            "num": "03",
            "kicker_zh": "03 · 六格式模拟器航路交换与 .simnav 方案包",
            "kicker_en": "03 · Six-Format Simulator Route Exchange & .simnav Bundles",
            "title_zh": "零依赖纯 ES 模块 route-exchange.js 双向解析与序列化",
            "title_en": "Zero-Dependency ES Module route-exchange.js Bidirectional Exchange",
            "body": "\n".join([
                p_bi(
                    f"{role('v122', 'v122 核心新增', 'v122 New')} <code>NavPlanner/Resources/Web/shared/route-exchange.js</code> 是纯 ES 模块（零第三方依赖，可由浏览器直接加载并在 Node 环境下独立单测），承接主流飞行模拟器航路格式、地理矢量格式与完整工作空间快照的双向导出与导入，并经 <code>runtime.js</code> 自动桥接浏览器下载或 Apple 原生分享/文件选择器（<code>exportTextFile</code> / <code>pickFlightPlanFile</code>）。",
                    f"{role('v122', 'v122 New', 'v122 New')} <code>NavPlanner/Resources/Web/shared/route-exchange.js</code> is a zero-dependency ES module (runnable directly in browsers and Node tests) implementing bidirectional import/export across major flight simulators, GIS formats, and full workspace snapshots—bridged through <code>runtime.js</code> to browser downloads or Apple native share/pickers (<code>exportTextFile</code> / <code>pickFlightPlanFile</code>).",
                ),
                p_bi(
                    "几何导出只读取同一份已应用计划，包含实际 AIRAC、跑道和适用的程序过渡。不同格式的表达力不同：FMS 使用程序字段，PLN、GPX、GeoJSON 可携带 SimNav 往返提示；RTE 侧重航路点几何，不保证保留全部程序元数据。修改航点后不再依赖不匹配的提示。内部往返测试不等于外部模拟器已验收。",
                    "Geometry exporters read one applied plan with its actual AIRAC, runways and applicable transitions. FMS uses procedure fields; PLN, GPX and GeoJSON can include SimNav round-trip hints. RTE focuses on waypoint geometry and may lose procedure metadata. Inconsistent hints are ignored after waypoint edits. Internal round trips do not certify external simulator compatibility.",
                ),
                table(
                    [
                        ("格式与扩展名", "Format &amp; Extension"),
                        ("导出函数", "Export Function"),
                        ("导入支持与数据结构特点", "Import &amp; Structural Notes"),
                    ],
                    [
                        [("<strong>标准航路串</strong>", "<strong>Standard Route String</strong>"), ("<code>formatStandardRouteString</code>", "<code>formatStandardRouteString</code>"), ("一键复制到剪贴板，自动保留航路名、<code>DCT</code> 与自定义坐标航点", "One-click clipboard copy preserving airways, <code>DCT</code>, and custom lat/lon tokens")],
                        [("<strong>MSFS 2020/2024</strong> <code>.pln</code>", "<strong>MSFS 2020/2024</strong> <code>.pln</code>"), ("<code>exportMSFSPln</code>", "<code>exportMSFSPln</code>"), ("双向支持；生成标准 SimBase.Document XML 与度分秒 <code>WorldPosition</code>（含海拔符号补零）", "Bidirectional; emits SimBase.Document XML with DMS <code>WorldPosition</code> and padded altitude")],
                        [("<strong>X-Plane 11/12</strong> <code>.fms</code>", "<strong>X-Plane 11/12</strong> <code>.fms</code>"), ("<code>exportXPlaneFms</code>", "<code>exportXPlaneFms</code>"), ("双向支持；标准 v1100 文本格式（<code>ADEP/ADES/NUMENR</code> 及航路/直飞类型码）", "Bidirectional; standard v1100 text format (<code>ADEP/ADES/NUMENR</code> &amp; fix type codes)")],
                        [("<strong>PMDG 机载 FMC</strong> <code>.rte</code>", "<strong>PMDG FMC</strong> <code>.rte</code>"), ("<code>exportPMDGRte</code>", "<code>exportPMDGRte</code>"), ("双向支持；兼容 PMDG 文本航路块、起降机场、航路标识与坐标段", "Bidirectional; compatible with PMDG waypoint blocks, airways, and coordinate sections")],
                        [("<strong>计划航路</strong> <code>.gpx</code>", "<strong>Planned route</strong> <code>.gpx</code>"), ("<code>exportRouteGpx</code>", "<code>exportRouteGpx</code>"), ('「计划」导出 GPX 1.1 <code>&lt;rte&gt;/&lt;rtept&gt;</code>。要保留实测时间、段界与缺口，请在<a href="#sec-06">飞行记录本</a>导入航迹。', 'Plan exports GPX 1.1 <code>&lt;rte&gt;/&lt;rtept&gt;</code>. Import tracks in <a href="#sec-06">Flight Log</a> to retain measurement times, segment boundaries and gaps.')],
                        [("<strong>地理矢量</strong> <code>.geojson</code>", "<strong>GIS</strong> <code>.geojson</code>"), ("<code>exportRouteGeoJson</code>", "<code>exportRouteGeoJson</code>"), ("双向支持；<code>FeatureCollection</code> 含航路 <code>LineString</code> 与带属性的航点 <code>Point</code>", "Bidirectional; <code>FeatureCollection</code> with route <code>LineString</code> and attributed fix <code>Point</code>s")],
                        [("<strong>工作空间快照</strong> <code>.simnav</code>", "<strong>Workspace Bundle</strong> <code>.simnav</code>"), ("<code>exportSimNavWorkspace</code>", "<code>exportSimNavWorkspace</code>"), ("双向无损往返；完整封存起降/备降机场、兼容 <code>runways/selectedRunways</code> 跑道键、航路、绕飞列表、已选 SID/STAR/APP、机型、合法 <code>0</code> 燃油及阶梯高度覆盖", "Lossless round-trip JSON storing airports/ALTN, normalized <code>runways/selectedRunways</code> keys, route, avoid fixes, procedures, aircraft, valid zero fuel, and step-altitude overrides")],
                    ],
                ),
            ]),
        },
        {
            "id": "sec-04",
            "num": "04",
            "kicker_zh": "04 · SimBrief OFP 与 Apple Shortcuts",
            "kicker_en": "04 · SimBrief OFP & Apple Shortcuts",
            "title_zh": "Pilot ID 只读导入与系统级快捷指令联动",
            "title_en": "Read-Only Pilot ID Import & System-Wide AppIntents",
            "body": "\n".join([
                method_pair([
                    (
                        "SimBrief OFP 代理",
                        "SimBrief OFP Proxy",
                        f"{role('online', '可选在线', 'Optional')} 在 Plan 页展开 <strong>导入 / 导出与 SimBrief</strong>，输入 Pilot ID / Username 即可调用 <code>GET /api/simbrief/ofp?username=...</code>。后端 <code>WeatherProxy.swift</code> 以 10 s 超时与 4 MiB 上限拉取只读 OFP JSON，自动识别单位字段并在 <code>lbs</code> 时按 <code>0.45359237</code> 精确折算为 <code>kg</code>，一键回填起降/备降场、航路、ZFW、燃油、巡航高度、CI 与机型提示；断网或查无计划时返回 <code>available: false</code> 静默降级。",
                        f"{role('online', 'Optional', 'Optional')} Expand <strong>Import / Export &amp; SimBrief</strong> in Plan and enter a Pilot ID / Username to query <code>GET /api/simbrief/ofp?username=...</code>. <code>WeatherProxy.swift</code> enforces a 10 s timeout and 4 MiB cap, auto-converting <code>lbs</code> to <code>kg</code> (×<code>0.45359237</code>) to populate airports/ALTN, route, ZFW, fuel, FL, CI, and aircraft—failing silently offline.",
                    ),
                    (
                        "Apple Shortcuts",
                        "Apple Shortcuts",
                        f"{role('apple', 'iOS / macOS', 'iOS / macOS')} <code>NavPlanner/App/SimNavShortcuts.swift</code> 在 Apple 平台编译 <code>PlanFlightRouteIntent</code> 与 <code>SimNavShortcutsProvider</code>（支持中英文 Siri / 快捷指令短语，如“在 SimNav 中规划航路”）。触发后先将标准化起降 ICAO 存入主线程 <code>SimNavShortcutRouteStore</code> 并发送 <code>SimNavShortcutRouteNotification</code>，即使冷启动也会在 <code>MapWebView</code> 就绪后调用 <code>window.__simnavHandleShortcutRoute(dep, arr)</code> 自动切至 Plan 页并规划绘制。",
                        f"{role('apple', 'iOS / macOS', 'iOS / macOS')} <code>NavPlanner/App/SimNavShortcuts.swift</code> exposes <code>PlanFlightRouteIntent</code> and <code>SimNavShortcutsProvider</code> with English and Chinese Siri/Shortcuts phrases. Triggering stores normalized ICAO codes in <code>SimNavShortcutRouteStore</code> and posts <code>SimNavShortcutRouteNotification</code>, invoking <code>window.__simnavHandleShortcutRoute(dep, arr)</code> once <code>MapWebView</code> is ready—even across cold launches.",
                    ),
                ]),
            ]),
        },
        {
            "id": "sec-05",
            "num": "05",
            "kicker_zh": "05 · 本机遥测对接示例",
            "kicker_en": "05 · Local Telemetry Bridge Recipes",
            "title_zh": "给模拟器插件与伴侣脚本的回环推送范例",
            "title_en": "Loopback Push Snippets for Simulator Plugins & Companion Scripts",
            "body": "\n".join([
                p_bi(
                    "无论是 X-Plane 原生 UDP 输出还是自编 MSFS SimConnect / Python 伴侣脚本，均可使用以下两段零依赖命令快速验证 Moving Map 实时跟飞链路：",
                    "Whether wiring X-Plane native UDP output or a custom MSFS SimConnect / Python companion script, use either zero-dependency snippet below to test the Moving Map telemetry pipeline locally:",
                ),
                code_block(
                    """
# 方式 A：向已启用的回环 UDP 端口 49003 发送 JSON 遥测帧（macOS / Linux）
python3 -c '
import json, socket
pkt = json.dumps({
  "lat": 39.9042, "lon": 116.4074,
  "altitude_ft": 35100, "heading_deg": 274.5,
  "ground_speed_kt": 462, "vertical_speed_fpm": 0
}).encode()
socket.socket(socket.AF_INET, socket.SOCK_DGRAM).sendto(pkt, ("127.0.0.1", 49003))
'

# 方式 B：全平台（含 Windows）经带 CSRF Token 的本机 HTTP 推流
curl -X POST http://127.0.0.1:8010/api/telemetry/update \\
  -H "Content-Type: application/json" \\
  -H "X-SimNav-Token: ${SIMNAV_WRITE_TOKEN}" \\
  -d '{"lat":48.3538,"lon":11.7861,"altitude_ft":9200,"heading_deg":83,"ground_speed_kt":220,"vertical_speed_fpm":-1100}'
""",
                    lang="bash",
                    caption=("两种合规回环遥测推送方式（严禁绑定非 127.0.0.1 地址）", "Two compliant loopback telemetry push methods (strictly 127.0.0.1)"),
                ),
            ]),
        },
        {
            "id": "sec-06",
            "num": "06",
            "kicker_zh": "06 · 记录 · v150 源码",
            "kicker_en": "06 · Log · Source v150",
            "title_zh": "飞行记录本：实录、复盘分析与多格式导出",
            "title_en": "Flight Log: Recording, Debrief Analytics & Multi-Format Export",
            "body": "\n".join([
                inbrief(
                    "在<strong>记录</strong>页打开重新设计的三态<strong>飞行记录本</strong>（记录本 / 实录驾驶舱 / 复盘分析），支持个人生涯统计与交互式<strong>全球足迹地图</strong>。iPhone 和具备定位来源的 iPad 可离线实录，支持一键请求定位权限并开始记录，不要求航班号、计划、导航库或模拟器。Mac Catalyst 和 Local Web 只用本地记录簿，可导入 <code>.gpx</code> / <code>.kml</code> / <code>.csv</code> 航迹复盘，不采集桌面或浏览器位置。各端不自动同步。",
                    "Open <strong>Log</strong> for the redesigned three-view <strong>Flight Log</strong> (Logbook, Live Cockpit, Debrief), complete with career stats and an interactive <strong>Global Footprints Map</strong>. iPhone and capable iPads record offline with one-tap permission-and-start, requiring no flight number, plan, database or simulator. Mac Catalyst and Local Web use the local library only (importing <code>.gpx</code>, <code>.kml</code>, or <code>.csv</code>) without collecting desktop or browser location. Libraries never sync automatically.",
                ),
                p_bi(
                    "监看只在实录准备页续租；进入记录本会停止预览，但不会停止已开始的记录。标记补注按持久 ID 写入，重名或同刻不会改变目标。定位覆盖率时间轴可跳转到质量变化、失锁和暂停。足迹中的独立单点不跨段连线。年份与卡片使用同一本地日历；批量操作会列出被筛选隐藏的已选项。",
                    "Preview renews only on the ready screen. Entering the logbook stops preview, not an active recording. Notes address persistent mark IDs even at identical times. The fix-coverage timeline links quality changes, outages and pauses. Footprints show isolated fixes without bridging breaks. Years and cards share the local calendar; bulk actions disclose selected flights outside the filter.",
                ),
                h3_bi("在 iPhone 或 iPad 上开始记录", "Start a recording on iPhone or iPad"),
                ol_bi([
                    (
                        "可直接点<strong>开始记录</strong>触发一键授权并在获得精确权限后自动开录。等待授权时退出记录页、转到后台或超过 45 秒将取消申请并保留输入；也可先点<strong>检查定位</strong>预览来源、最近测量时间与水平/垂直误差估计（前台 30 秒自动结束，不写入航迹）。若只有大致位置，可点<strong>允许本次精确定位</strong>；录制期间不强制要求始终允许，需要时展开<strong>后台定位权限（可选）</strong>，再点<strong>升级始终允许</strong>。识别为仅 Wi-Fi 的 iPad 需先收到系统提供的兼容外设定位。",
                        "Tap <strong>Start recording</strong> for seamless one-tap permission and auto-start once precise access is granted, or tap <strong>Check location</strong> first to inspect source, fix age and horizontal/vertical accuracy estimates (foreground preview stops automatically after 30 s and writes nothing). If access is approximate, choose <strong>Allow precise location</strong>; expand <strong>Background access (optional)</strong> to request Always; Always is not required to start. Leaving Log, entering the background or reaching 45 seconds cancels a pending start and retains your entries. A Wi-Fi-only iPad requires a compatible accessory delivering system fixes.",
                    ),
                    (
                        "可在<strong>航班信息（可选）</strong>中借助本地导航库自动补全填写机场、航班号和备注，或勾选<strong>关联当前计划快照</strong>。勾选时同时保留起降场和航路坐标，手动填写的机场优先。若要改用后续新计划，请取消勾选后重新关联。需要时勾选<strong>仅本次记录使用离线底图</strong>，不会更改日常底图偏好。若正在模拟器跟飞，先确认停止跟飞，计划会保留。计时立即开始，首个有效点才开启第一段。切页后可点地图上的记录 HUD 返回。",
                        "Under <strong>Flight details (optional)</strong>, enter airports (with local-DB autocomplete), flight number and notes or select <strong>Attach current plan snapshot</strong>. This freezes endpoints and route geometry together; hand-entered airports take precedence. Uncheck and reselect to use a newer plan. Use <strong>Offline basemap for this flight only</strong> to preserve your usual basemap preference. If simulator tracking is active, confirm stopping it; the plan stays intact. The clock starts immediately, and the first valid fix begins segment 1. Tap the on-map recording HUD to return after switching tabs.",
                    ),
                    (
                        "点<strong>标记</strong>后选预设，事件立即保存；可在下方补一句说明。<strong>自定义</strong>只有在点保存时才写入，取消不留记录。缺少新鲜定位时只记时间。拖动地图解除跟随；<strong>暂停</strong>停止采样和计时，在前台<strong>继续</strong>另起一段。",
                        "Choose a preset under <strong>Mark</strong> to save immediately, then add an optional note. A <strong>Custom</strong> mark is saved only on confirmation. Without a fresh fix, only the time is recorded. Panning stops following. <strong>Pause</strong> stops sampling and the clock; foreground <strong>Resume</strong> starts a new segment.",
                    ),
                    (
                        "点<strong>结束</strong>，再点<strong>结束并保存</strong>确认。若确认期间收到首个定位点，放弃空记录的选项会自动消失。没有有效点时可以只保留时间和事件，或<strong>放弃空记录</strong>。若进程中断，重开后核对已提交的数据，再决定继续新段或结束，不会自动补写中断期间的位置。若提示写入失败，请检查存储空间，在退出前重试。",
                        "Tap <strong>End</strong>, then confirm with <strong>End and save</strong>. The option to discard an empty log disappears as soon as a fix arrives. Without valid fixes, keep times and events only or choose <strong>Discard empty log</strong>. After a process interruption, review the last committed data on reopening and resume in a new segment or finish there. Missing positions are not reconstructed. If a write fails, check available storage and retry before closing.",
                    ),
                ]),
                h3_bi("怎样读懂时间、定位与高度", "Read the clocks, position and altitude"),
                p_bi(
                    "宽面板将仪表与剖面并排，窄面板可向下滚动。点击、横拖剖面或选择事件会锁定历史读数，后台记录不受影响。松手后仍停留在该点，点状态胶囊<strong>返回实时</strong>恢复跟踪。桌面悬停只预览，点击才选定。滚轮或双指可局部缩放，缩放后才出现<strong>重置</strong>。",
                    "Wide panels place the plot beside the instruments. On narrow panels scroll down to it. Tap, scrub horizontally or select an event to inspect history without stopping capture. Releasing keeps the selection; tap <strong>Go live</strong> to resume tracking. On desktop, hover to preview and click to select. Wheel or pinch to zoom; <strong>Reset</strong> appears only when zoomed.",
                ),
                p_bi(
                    "剖面用两条轻量虚线标出航迹断段；足够宽时会标出暂停或航迹间断，不再用大面积灰色填充遮住曲线。暂停期间不沿用上一段定位或舱压。客舱高度有独立刻度，只选客舱时占用整个绘图区。导入的航迹若采样较稀疏但间隔规律，拖动和回放都会显示同一连续段内最近的实测点及其 UTC 时间，不插值生成定位。",
                    "The profile marks track breaks with two subtle dashed guides. Wide gaps identify a pause or interruption without placing a large gray block over the curves. Readings never carry a fix or cabin pressure across a pause. Cabin altitude has its own scale and fills the plot when shown alone. For regularly spaced, sparse imports, both scrubbing and playback show the nearest measurement and its UTC time in the same continuous leg, not an interpolated fix.",
                ),
                method_pair([
                    (
                        "时间与覆盖",
                        "Coverage",
                        "实录的<strong>经过时间</strong>按起止时刻计算，包含中途暂停后再继续的间隔。若在暂停时结束，则以暂停时刻为终点。<strong>记录时间</strong>用单调时钟累计，扣除暂停，包含等待定位与期间缺测。水平与高度覆盖率分别按有效时长除以记录时间计算，不按点数。例如全程 60 分钟、中途暂停 10 分钟，若有效定位覆盖 45 分钟，水平覆盖率为 45 ÷ 50 = 90%。",
                        "For a live recording, <strong>Elapsed</strong> includes the time between a pause and a resume. If you end while paused, the pause time is the endpoint. <strong>Recorded</strong> uses a monotonic clock and excludes pauses but includes time spent waiting for fixes. Position and altitude coverage each divide usable time, not sample count, by recorded time. For example, 60 minutes elapsed with a 10-minute pause and 45 minutes of position coverage gives 45 ÷ 50 = 90%.",
                    ),
                    (
                        "延迟与断段",
                        "Delay and gaps",
                        "查看<strong>定位详情</strong>可区分 UTC 测量时间与交付延迟。最新定位超过 5 秒提示延迟，超过 15 秒不再作为当前读数。实录按测量时间分段：相邻有效点相隔超过 15 秒、来源变更或暂停后继续时另起一段。迟到的连续测量可以修正缺口。主动暂停和连续采样中的来源切换不计为定位中断。只累加段内距离，不用插值、计划、FR24 或模拟器尾迹填空。",
                        "<strong>Fix details</strong> separates UTC fix time from delivery delay. After 5 seconds a fix is marked delayed; after 15 seconds it is no longer shown as current. A gap of more than 15 seconds between valid measurements, a source change or a resume starts another segment. Late measurements can repair a gap if they show continuity. Pauses and source changes with continuous sampling do not count as lost fixes. Distance accrues only within segments. No interpolation, plan, FR24 data or simulator trail fills a gap.",
                    ),
                    (
                        "读数与基准",
                        "Readings",
                        "主高度为系统定位高度（近似平均海平面，MSL），不是飞行高度层。WGS‑84 椭球高（HAE）另存。垂直精度无效时可保留水平位置，高度和估算升降率留空。地速不是空速，真航迹是相对真北的移动方向，不是机头方向。可选客舱气压（hPa）独立计时，不替代或校正高度。",
                        "The main altitude is system location height above approximate mean sea level (MSL), not a flight level. WGS‑84 ellipsoid height (HAE) is separate. Invalid vertical accuracy can leave position intact while altitude and estimated vertical speed are blank. Ground speed is not airspeed; true track is direction of travel, not heading. Optional cabin pressure (hPa) has its own timestamps and never replaces or corrects altitude.",
                    ),
                ]),
                callout(
                    "note",
                    "系统定位不等于纯 GNSS",
                    "System location does not prove a GNSS-only fix",
                    "内置定位与「外设经系统」都由 Core Location 提供。精确位置授权或外设标志不能证明纯卫星解、双频、固定采样率或机舱内连续接收。<code>FlightLogSource</code> 协议的 <code>verifiedGNSS</code> 来源仅为将来可验证的直连适配器预留，并不表示已支持某款接收机。飞行记录本只供个人记录与事后复盘，不提供导航或安全告警。",
                    "Core Location supplies both built-in and <strong>System accessory</strong> fixes. Precise permission and accessory flags do not establish satellite-only positioning, dual-frequency use, a fixed sample rate or continuous cabin reception. The <code>FlightLogSource</code> protocol reserves <code>verifiedGNSS</code> for a future verified direct adapter. It does not indicate support for a specific receiver. Use Flight Log for personal review, not navigation or safety alerts.",
                ),
                h3_bi("记录设置、最高精度策略与锁屏保活", "Recording options, maximum accuracy & Lock Screen"),
                p_bi(
                    "记录页的<strong>定位与地图</strong>固定展开。已获精确定位权限时，可在记录页前台查看最近的水平 / 垂直误差估计；另有独立的<strong>地图经纬度、地图原始高度、锁屏经纬度、锁屏原始高度</strong>选项。原始高度分别标识系统 MSL 与 HAE，单位为米，绝不以气压计换算代替。没有新鲜定位、离开该页或手动停止检查后清除预览；预检和地图监看不写入航迹，也不为展示而自行请求定位权限。",
                    "<strong>Location &amp; map</strong> stays expanded on Log. With precise access already granted, Log can show the latest horizontal/vertical accuracy estimates in the foreground. Separate switches control <strong>map coordinates, map raw heights, Lock Screen coordinates and Lock Screen raw heights</strong>. Raw heights distinguish system MSL and HAE in meters and are never replaced by barometer estimates. Missing or stale fixes, leaving the tab or stopping the check clear the preview. Preview and monitoring never write a flight or ask for permission just to display a fix.",
                ),
                p_bi(
                    "在<strong>设置 → 飞行记录本</strong>中选择三档定位精度、单位、前台常亮、舱压与离线底图：<strong>始终满精度（<code>max</code>）</strong>在电池供电与熄屏下持续请求 <code>kCLLocationAccuracyBestForNavigation</code>（仅极端严重过热 <code>critical</code> 时保护降档）；<strong>自动高精度（<code>auto</code>）</strong>在接电且电量、节能模式与温度允许时请求 <code>BestForNavigation</code>，其余时间使用 <code>Best</code>；<strong>稳定高精度（<code>best</code>）</strong>固定 <code>Best</code>。锁屏或切页不会主动调低精度。",
                    "In <strong>Settings → Flight Log</strong>, choose 3-tier accuracy, units, screen wake, cabin pressure and offline maps: <strong>Maximum (<code>max</code>)</strong> requests <code>kCLLocationAccuracyBestForNavigation</code> continuously on battery and screen-off (stepping down only under <code>critical</code> thermal pressure); <strong>Adaptive (<code>auto</code>)</strong> requests <code>BestForNavigation</code> on external power when battery, Low Power Mode and thermals permit, otherwise <code>Best</code>; <strong>Best (<code>best</code>)</strong> stays fixed. Locking the screen or switching tabs never lowers requested accuracy.",
                ),
                p_bi(
                    "原生记录器在 iOS 17+ 录制期间持有前台发起的 <code>CLBackgroundActivitySession</code> 并结合 <code>allowsBackgroundLocationUpdates</code>、独立串行气压队列及 SQLite WAL/SHM <code>completeUntilFirstUserAuthentication</code> 文件保护，不依赖网页计时器或实时活动。锁屏实时活动同步公制/英制单位，默认仅显示状态、计时与最近更新时间；开启详情后锁屏可显示高度与地速，展开灵动岛显示真航迹与实录距离，数据过期自动隐藏读数。卡片关闭或到期不代表录制结束，需要时可在前台点<strong>重新显示实时活动</strong>。",
                    "On iOS 17+, the native recorder holds a foreground-initiated <code>CLBackgroundActivitySession</code> alongside <code>allowsBackgroundLocationUpdates</code>, a dedicated serial barometer queue and SQLite WAL/SHM <code>completeUntilFirstUserAuthentication</code> protection, independent of web timers or Live Activities. The Lock Screen Live Activity follows your metric/aviation unit choice, defaults to status/clock/freshness only, shows altitude and ground speed when details are enabled (plus true track and distance in the expanded Dynamic Island), and hides stale readings. Dismissing or expiring the card never stops recording; tap <strong>Restart Live Activity</strong> in the foreground if needed.",
                ),
                p_bi(
                    "iOS 17+ 锁屏实时活动和展开的灵动岛提供<strong>快速标记</strong>与<strong>暂停 / 继续</strong>。继续时打开应用并进入对应记录，待前台激活后恢复定位；因进程中断而恢复的记录也可使用该动作。也可使用对应的快捷指令。设备权限、锁屏策略与系统调度决定实际可用性。iOS 18+ 的定位会话诊断可在实录<strong>定位精度</strong>中查看；iOS 17 只显示请求状态。气压计仅在启用该选项并正式录制时启动，预检不会请求气压数据。",
                    "On iOS 17+, use <strong>Quick mark</strong> and <strong>Pause / Resume</strong> on the Lock Screen, expanded Dynamic Island or via Shortcuts. Resume opens the corresponding log and restarts positioning once the app is active. It can also continue a log recovered after process interruption. Availability depends on permissions, lock policy and system scheduling. In live <strong>Fix details</strong>, iOS 18+ shows session diagnostics; iOS 17 can only show that the session was requested. Optional cabin pressure starts only when recording, not during preflight.",
                ),
                h3_bi("本地导入、复盘分析、对照与多格式导出", "Local import, debrief analytics, comparison & export"),
                p_bi(
                    '从<strong>记录 → 导入航迹</strong>选择非空的 <code>.gpx</code>、<code>.kml</code>（含 <code>&lt;gx:MultiTrack&gt;</code>、<code>&lt;gx:Track&gt;</code> 与 <code>&lt;LineString&gt;</code>）或 <code>.csv</code>（兼容 SimNav 与 FR24 CSV，上限 512 MiB、100 万点、1 万事件）。段间时间重叠或记录时钟回拨时，剖面按采样顺序显示并保留各段几何与原始时间。每次导入均新增本地记录，不覆盖计划；仅含 <code>&lt;rte&gt;</code> 的计划文件请在<a href="#sec-03">计划</a>页导入。',
                    'Choose <strong>Log → Import</strong> with a nonempty <code>.gpx</code>, <code>.kml</code> (<code>&lt;gx:MultiTrack&gt;</code>, <code>&lt;gx:Track&gt;</code> and <code>&lt;LineString&gt;</code>) or <code>.csv</code> (SimNav &amp; FR24 CSV; up to 512 MiB, 1,000,000 points and 10,000 events). Overlapping segments or clock rollbacks switch the profile to sample order while preserving geometry and original timestamps. Each import creates a new local log without overwriting the active plan; import route-only <code>&lt;rte&gt;</code> files in <a href="#sec-03">Plan</a>.',
                ),
                p_bi(
                    "导入时，经过时间按首末有效点计算，记录时间只扣除文件中明确记录的暂停时段。若需保留暂停与继续事件，导出 GPX 或 CSV 时勾选<strong>标记和事件（含文本）</strong>。单凭段间缺口不能推断主动暂停，首个有效点之前的等待时间也不在文件的测量范围内。",
                    "On import, elapsed time spans the first and last valid fixes. Only explicit pause intervals are deducted from recorded time. Select <strong>Marks and events with text</strong> when exporting GPX or CSV to retain pause and resume events. A gap alone does not imply a pause, and time spent waiting for the first fix falls outside the measured span.",
                ),
                p_bi(
                    "记录本每批显示 50 条，搜索和收藏覆盖全部记录。点<strong>到访机场</strong>按机场筛选，点生涯极值打开对应航班。<strong>全球足迹</strong>按到访次数显示机场圆点，点圆点查看关联航班，点航线进入复盘。足迹与<strong>跨页保留</strong>相互独立；固定单条航迹后，其他页的地图胶囊可返回或取消固定。旧记录中超出支持范围的距离或时长不计入足迹统计，记录本身不会被改写。",
                    "The logbook shows 50 entries per batch; search and favorites cover the full library. Filter by a visited airport or open a career record. On <strong>Global Footprints</strong>, airport dots scale with visits. Select a dot for related flights or a track for its debrief. Footprints are independent of <strong>Pin on map</strong>: a pinned track has a return/unpin control on other tabs. Out-of-range distance or duration in older records is excluded from footprint totals without rewriting the records.",
                ),
                h3_bi("排序、批量管理与跨端迁移", "Sort, manage and transfer logs"),
                p_bi(
                    "打开搜索框旁的<strong>排序与管理</strong>，按时间、距离、时长或最高高度排序，或按年份筛选。选中已结束的记录后可批量删除或导出 <code>.simnavlog</code>。在另一设备导入该文件即可迁移。归档为本地 ZIP，包含完整轨迹、原始样本、舱压、事件、备注、收藏及所附计划快照，<strong>不应用分享裁剪或图片脱敏</strong>。单包上限 512 MiB，过大时请分批选择。",
                    "Open <strong>Sort &amp; manage</strong> beside search. Sort by time, distance, duration or peak altitude, or filter by year. Select finished flights to delete in bulk or export a <code>.simnavlog</code> file, then import it on another device. This local ZIP contains full tracks, raw samples, pressure, marks, notes, favorites and attached plan snapshots. <strong>Sharing trims and image redaction do not apply.</strong> Select fewer flights if the archive exceeds 512 MiB.",
                ),
                p_bi(
                    "归档与 <code>.simnav</code> 计划包不同。导入时先校验目录、分块和 CRC，再整体写入本地记录库。相同 UUID 会跳过，不覆盖已编辑的记录；不同 UUID 但起始时间、点数和航程相似的记录会保留并提示。各端不自动同步。",
                    "Unlike a <code>.simnav</code> plan bundle, a log archive is checked for directory consistency, chunk validity and CRC before one local transaction. Existing UUIDs are skipped, never overwritten. Different IDs with similar start times, point counts and distances are retained and flagged. There is no automatic sync.",
                ),
                h3_bi("复盘与偏差", "Review and deviations"),
                p_bi(
                    "最近点在参考航段范围外时，单独显示端点距离，不归入左右偏、峰值或 RMS；高度差按卡片注明的时间或进度对齐。反推计划在 180,000 点以内使用全部有效点，超出时仅为拟合抽取样本并保留首尾高密度段，不改变原始记录。导出时核对预览版本，记录若已在其他窗口变更，先刷新再导出。",
                    "An out-of-segment projection shows endpoint distance separately and does not enter signed, maximum or RMS XTE. The card identifies the time or progress alignment for altitude differences. Plan matching uses all valid fixes through 180,000; longer logs disclose a fitting-only sample preserving both terminal windows. The stored track is unchanged. Export checks the preview revision: refresh if another window has edited the record.",
                ),
                p_bi(
                    "复盘可用 1× / 5× / 20× / 60× 回放。剖面按可见时段绘制，局部缩放不改变全程纵轴。选定时刻后点读数旁的<strong>＋ 标记</strong>即可补标，包括导入的航迹。青绿为默认着色；切换高度、地速或质量才出现色标，缺高时用中性虚线。客舱副带中的浅色区为 6,000–8,000 ft 的 ISA 参考范围，不用于校准定位高度；点最大变化率可回看对应时刻。",
                    "Debrief supports 1× / 5× / 20× / 60× playback. Zoom redraws the visible time window without rescaling the vertical axes. Select a time and choose <strong>+ Mark</strong> to annotate even an imported flight. Teal is the default; altitude, speed and quality show contextual legends. Missing altitude uses a neutral dashed line. The cabin strip shows the 6,000–8,000 ft ISA reference band where visible, not a location-height correction. Select peak pressure-altitude rate to inspect its time.",
                ),
                p_bi(
                    "本地导航库通过 <code>POST /api/airport/detect</code> 建议起降机场和跑道。没有航迹向时使用加速或减速段估计；点 ICAO 直达机场页。已填写的机场优先。<code>POST /api/route/track-match</code> 反推模拟航路后可对照、查看计划或计算。Off/On、TOC/TOD、巡航高度和空中时长均为轨迹估算。起降过渡须各自连续；中途短时失锁可以保留分析，但超过 15 分钟的内部缺口、跨暂停或纯巡航片段不据此估算完整空中时长。",
                    "The local database suggests airports and runways through <code>POST /api/airport/detect</code>. Acceleration and rollout samples can supply missing course estimates. Open an ICAO code for airport details. Manual choices take precedence. After <code>POST /api/route/track-match</code>, compare, inspect the plan or go to Calc. Off/On, TOC/TOD, cruise altitude and airborne time are track estimates. Each takeoff and landing transition must be continuous. A short internal outage can be tolerated, but a gap over 15 minutes, an intervening pause or cruise alone cannot establish a complete flight.",
                ),
                p_bi(
                    "<strong>对照图层</strong>可叠加关联的计划快照（无快照时用当前计划）或「查询」中已载入的 FR24 实际航迹（绝不使用计划态虚线预览）。数值对照与地图使用相同断段，不把 FR24 缺口计入航程。计划快照只存几何，不引用其他计划的高度。实时计算<strong>左 / 右偏航距 XTE</strong>、<strong>高度差 ΔAlt</strong> 与<strong>总程差 ΔDist</strong>。双对照时指标以 FR24 为准。全程摘要列出最大左偏、最大右偏和均方根偏差；点极值可定位。剖面上的「FR24 · 相对时间」按各自起点对齐而非同一 UTC 时刻，两条高度曲线基准可能不同，不能用 FR24 校准定位高度。",
                    "<strong>Compare</strong> overlays the attached plan snapshot (or current plan) and/or a loaded actual FR24 track (never a dashed scheduled preview). Reference distances omit gaps. Saved plans are geometry-only and do not borrow elevations from the current plan. Read <strong>Cross-Track Error (XTE L/R)</strong>, <strong>Altitude Delta (ΔAlt)</strong>, and <strong>Distance Delta (ΔDist)</strong>. With both references enabled, the metrics use FR24. The summary shows left and right peaks and RMS XTE. Select a peak to locate the fix. On the profile, <strong>FR24 · elapsed</strong> aligns start times rather than absolute UTC, and FR24 is never a calibration reference for location altitude.",
                ),
                method_pair([
                    (
                        "GPX 1.1 &amp; 3D KML 2.2",
                        "GPX 1.1 &amp; 3D KML 2.2",
                        "GPX 逐段导出 <code>trk → trkseg → trkpt</code>（UTC 与有效 MSL 米值，标记写为 <code>wpt</code> / 扩展）。KML 2.2 支持 Google Earth <strong>3D 绝对海拔垂幕（<code>&lt;extrude&gt;</code> + <code>absolute</code>）</strong>，缺高点自动切分 <code>clampToGround</code> 避免伪 0 米陡降。独立点写为 Point；KML 回读仅使用明确标为 absolute 的高度，其余保留平面位置。",
                        "GPX exports segmented <code>trk → trkseg → trkpt</code> (UTC and valid MSL meters; marks as <code>wpt</code>/extensions). KML 2.2 outputs Google Earth <strong>3D extruded curtains (<code>&lt;extrude&gt;</code> + <code>absolute</code>)</strong> and splits missing-altitude runs to <code>clampToGround</code> rather than fabricating 0 m cliffs. Singletons use Point. On import only explicit absolute heights count as MSL; other geometries keep their horizontal positions.",
                    ),
                    (
                        "CSV &amp; GeoJSON",
                        "CSV &amp; GeoJSON",
                        "CSV 支持 UTF-8 BOM 与引号内多行标记，单条逻辑记录最多 1 MiB、1,024 列。按列导出时间、段号、MSL、HAE、地速、真航迹、来源、质量及可选原始样本/事件/客舱气压；GeoJSON 默认二维并拆分跨日界线线段，开启 3D 且有有效 HAE 时写第三维。",
                        "CSV supports UTF-8 BOMs and quoted multiline marks (up to 1 MiB and 1,024 fields per logical row). It writes timestamped rows for fixes, optional raw samples, events and cabin pressure; GeoJSON splits antimeridian lines in 2D by default and adds valid HAE as the 3rd coordinate when 3D is enabled.",
                    ),
                    (
                        "飞行纪念卡 PNG",
                        "Flight Souvenir PNG",
                        "仅未裁剪的全程可导出 1200×720 PNG。预览支持深浅主题和<strong>隐藏日期与备注</strong>。卡片保留轨迹与机场，分别列出记录时间和可估算的空中时长，不含客舱气压。选择脱敏也不能保证匿名。Apple 使用系统分享，Web 直接下载。",
                        "Export a 1200×720 PNG for a full, untrimmed flight. Choose a light or dark preview and optionally <strong>Hide date and notes</strong>. The card keeps the track and airports, separates recorded and estimated airborne times and omits pressure. Redaction does not guarantee anonymity. Apple uses system sharing; Web downloads directly.",
                    ),
                ]),
                p_bi(
                    '导出读取<a href="architecture.html#sec-05">本地原档</a>，而非屏幕抽稀点。对有时间的记录可选全程或片段，也可<strong>隐藏首尾各 2 分钟</strong>。时间重叠或回拨时禁用自动首尾裁剪，UTC 自选范围会覆盖所有时间重叠的段。核对预览的时间、点数和段数；没有有效点不可导出。若标记关联的位置点在范围外或时间未知，导出时会移除该标记的坐标。超出 GPX 导出上限时请缩短所选时段。裁剪只影响副本，不保证匿名。分享前检查是否选中了标记文本、备注、原始样本或舱压。',
                    'Export uses the <a href="architecture.html#sec-05">stored record</a>, not the simplified display. For timed tracks, choose the full flight or a range and optionally <strong>Trim 2 min from each end</strong>. End trimming is disabled for overlapping or reversed clocks; a custom UTC range includes all matching segments. Check the preview’s times, points and segments. An empty selection cannot be exported. A mark based on a fix outside the range or with unknown fix time loses its coordinates. Split oversized GPX exports into shorter ranges. Trimming changes only the copy and does not ensure anonymity. Check the options for event text, notes, raw fixes and cabin pressure before sharing.',
                ),
            ]),
        },
    ],
}
