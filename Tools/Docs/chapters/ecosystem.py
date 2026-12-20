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
    "summary_zh": "TelemetryService 回环 UDP / HTTP 推流 / 离线演示跟飞与剖面 TOD 联动、FR24 后端优先与隔离验证机制、6 格式航路交换与 .simnav 方案包、SimBrief OFP 只读代理及 Apple Shortcuts AppIntents。",
    "summary_en": "TelemetryService loopback UDP / HTTP push / offline demo playback with profile TOD sync, backend-first FR24 with isolated verification, 6-format simulator route exchange & .simnav bundles, SimBrief OFP proxy, and Apple Shortcuts AppIntents.",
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
                diagram(
                    "fig-07",
                    "实时跟飞、FR24 与模拟器生态边界：中枢为三路遥测入口汇聚 TelemetryService（1,200 点去重尾迹）驱动 Map + Calc 联动；两侧并列 route-exchange.js 六格式交换、SimBrief 只读代理、FR24 后端优先与隔离验证窗口，以及 Apple Shortcuts AppIntents。",
                    "Moving Map, FR24, and simulator ecosystem boundaries: three telemetry sources converge on TelemetryService (1,200-point deduplicated trail) driving Map + Calc sync, flanked by 6-format route-exchange.js, read-only SimBrief proxy, backend-first FR24 with isolated verification, and Apple Shortcuts AppIntents.",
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
                        [("<strong>通用轨迹</strong> <code>.gpx</code>", "<strong>Universal</strong> <code>.gpx</code>"), ("<code>exportRouteGpx</code>", "<code>exportRouteGpx</code>"), ("双向支持；标准 GPX 1.1 <code>&lt;rte&gt;/&lt;rtept&gt;</code>，兼作外部航图与设备交换格式", "Bidirectional; standard GPX 1.1 <code>&lt;rte&gt;/&lt;rtept&gt;</code> for external EFBs and tools")],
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
    ],
}
