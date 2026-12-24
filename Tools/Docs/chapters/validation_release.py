"""Volume 7 · Nine-Layer Validation Matrix & Public Release Pipeline (docs/validation-release.html)."""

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
    "id": "validation-release",
    "slug": "validation-release",
    "filename": "validation-release.html",
    "num": "07",
    "short_zh": "验证与发布",
    "short_en": "Validation & Release",
    "title_zh": "第 7 册 · 验证矩阵、行为回归与公开发布流水线",
    "title_en": "Vol. 7 · Nine-Layer Validation & Public Release Pipeline",
    "summary_zh": "静态门禁、SwiftPM、2608/1 全库、2603/n3 Core Parity 38 用例、Playwright 与截图回归、飞行记录本的自动化与真机验收边界、三端同库 SHA-256 封包和原子发布。",
    "summary_en": "Static checks, SwiftPM, 2608/1 full database, 38 Core Parity fixtures on 2603/n3, Playwright and screenshot regressions, limits of automated Flight Log checks, single-DB SHA-256 packaging and atomic publishing.",
    "sections": [
        {
            "id": "sec-01",
            "num": "01",
            "kicker_zh": "01 · 九层验证漏斗全景",
            "kicker_en": "01 · Nine-Layer Validation Funnel",
            "title_zh": "逐层锁定确定性：从静态检查到双模拟器实测与归档复核",
            "title_en": "Layered Determinism: From Static Gates to Simulators & Archive Audits",
            "body": "\n".join([
                abstract(
                    "SimNav Studio 采用<strong>九层递进验证矩阵</strong>，绝不用无头测试代替设备合成器验收，也绝不用新 AIRAC 周期覆盖旧行为预期。公开克隆即可跑通静态门禁与 SwiftPM 单测，具备私有导航库后进一步锁死 2608/1 完整拟合、2603/n3 38 项历史 Parity 与 Playwright 高密度图形回归。",
                    "SimNav Studio enforces a <strong>nine-layer validation matrix</strong>—never substituting headless checks for physical/simulator compositors and never overwriting frozen AIRAC behavior expectations. Public clones run static and SwiftPM suites immediately; private nav databases unlock 2608/1 full track checks, 2603/n3 38-case Parity, and Playwright rendering benchmarks.",
                ),
                diagram(
                    "fig-08",
                    "九层验证矩阵与三端同库公开发布流水线：左侧展示九层递进验证漏斗（静态门禁 → SwiftPM 85 项 → 2608/1 → 2603/n3 Parity 38 → Playwright 交互/渲染/工作台/矢量 → Xcode 双端与真机/模拟器/容器边界 → 归档审计）；右侧展示单一 e_dfd_PMDG_release.s3db 隔离暂存、三端并行封包、零身份泄漏审计与 RENAME_SWAP 原子发布。",
                    "Nine-layer validation matrix and tri-platform public release pipeline: the nine-tier verification funnel on the left flows into single-database SHA-256 staging, parallel IPA/DMG/Web ZIP builds, zero-identity-leak auditing, and RENAME_SWAP atomic publishing on the right.",
                    [
                        ("blue", "自动化测试与回归", "Automated Tests &amp; Parity"),
                        ("teal", "三端同库构建引擎", "Tri-Platform Build Engine"),
                        ("amber", "SHA-256 隔离暂存与归档", "SHA-256 Staging &amp; Archive"),
                        ("rose", "零泄漏审计与原子替换", "Zero-Leak Audit &amp; Atomic Swap"),
                    ],
                ),
                table(
                    [
                        ("层级", "Layer"),
                        ("入口命令 / 工具", "Entrypoint"),
                        ("验证范围与失败门禁（Fail-Closed）", "Scope &amp; Fail-Closed Gate"),
                    ],
                    [
                        [
                            ("<strong>L1 静态门禁</strong><br>（自动化）", "<strong>L1 Static Gates</strong><br>(Automated)"),
                            ("<code>node --check</code> (Web / Parity / Docs)<br><code>plutil -lint</code> · <code>audit_docs.py</code> · <code>git diff --check</code>", "<code>node --check</code> (Web / Parity / Docs)<br><code>plutil -lint</code> · <code>audit_docs.py</code> · <code>git diff --check</code>"),
                            ("全量第一方 JS/MJS 语法、<code>translations.js</code> 中英键对齐、<code>map.html</code> 资源版本标记（<code>20261224-panel-layout-v140</code>）、HTML 文档站 10 页 / 8 图零断链审计（CI 同步门禁）、Xcode <code>pbxproj</code> 与 <code>PrivacyInfo.xcprivacy</code> 合法性、零 <code>DEVELOPMENT_TEAM</code> 泄漏", "All first-party JS/MJS syntax, bilingual key parity, <code>map.html</code> resource version (<code>20261224-panel-layout-v140</code>), 10-page / 8-figure HTML docs zero-broken-link audit (CI-enforced), <code>pbxproj</code>/<code>PrivacyInfo.xcprivacy</code> lint, zero leaked <code>DEVELOPMENT_TEAM</code>"),
                        ],
                        [
                            ("<strong>L2 公开 SwiftPM</strong><br>（自动化）", "<strong>L2 Public SwiftPM</strong><br>(Automated)"),
                            ("<code>swift test --force-resolved-versions</code>", "<code>swift test --force-resolved-versions</code>"),
                            ("<code>SimNavCoreTests</code>：合成库、离线矢量、绕飞与自定义坐标、计划航段方向、遥测、METAR/SimBrief、资源生命周期与飞行记录本；<code>SimNavLocalWebTests</code>：Hummingbird / SwiftNIO Keep-Alive、Range、Host/Origin/CSRF/405 和记录库导入导出。", "<code>SimNavCoreTests</code>: synthetic DB, offline vectors, avoid/custom fixes, planned leg direction, telemetry, METAR/SimBrief, lifecycle and Flight Log. <code>SimNavLocalWebTests</code>: Hummingbird / SwiftNIO keep-alive, Range, Host/Origin/CSRF/405 and log library import/export."),
                        ],
                        [
                            ("<strong>L3 2608/1 全库轨迹</strong><br>（自动化）", "<strong>L3 2608/1 Full DB</strong><br>(Automated)"),
                            ("<code>SIMNAV_REQUIRE_FULL_DATABASE=1 swift test --force-resolved-versions</code>", "<code>SIMNAV_REQUIRE_FULL_DATABASE=1 swift test --force-resolved-versions</code>"),
                            ("绑定 2608/1（SHA-256 <code>11e6d7d0...8c505bf</code>）比对 4 份真实拟合 JSON，验证冷/热缓存结果 100% 一致，缺库直接失败", "Pins 2608/1 (SHA-256 <code>11e6d7d0...8c505bf</code>) for 4 complete track JSON fixtures with cold/warm parity; fails if DB absent"),
                        ],
                        [
                            ("<strong>L4 2603/n3 Core Parity</strong><br>（自动化）", "<strong>L4 2603/n3 Parity</strong><br>(Automated)"),
                            ("<code>python3 Tools/Parity/run_all_parity.py</code><br>（或 Xcode <code>ParityChecks</code> Scheme）", "<code>python3 Tools/Parity/run_all_parity.py</code><br>(or Xcode <code>ParityChecks</code> Scheme)"),
                            ("绑定 2603/n3（SHA-256 <code>f08e0459...935932</code>）：Route <strong>22</strong> + Track <strong>10</strong> + Procedure <strong>6</strong> = <strong>38/38</strong>；错库直接 fail closed，不自动重写预期。L521 和 A450 长航段已按数据库逐点核对并与手输航路交叉验证", "Pins 2603/n3 (SHA-256 <code>f08e0459...935932</code>): Route <strong>22</strong> + Track <strong>10</strong> + Procedure <strong>6</strong> = <strong>38/38</strong>; fails closed on wrong DB. L521 and A450 long legs cross-checked against database fixes and manual routes"),
                        ],
                        [
                            ("<strong>L5 地图连续交互</strong><br>（无头 Playwright）", "<strong>L5 Map Interaction</strong><br>(Headless Playwright)"),
                            ("<code>SIMNAV_ORIGIN=... node Tools/Parity/map_interaction.mjs</code>", "<code>SIMNAV_ORIGIN=... node Tools/Parity/map_interaction.mjs</code>"),
                            ("1800×1100 z4 连续 20 帧滚轮缩放（至 z7.12 并反向复位）、1366×1024 DPR 2 触控多级直缩（z16/13/11/8/6 缩 3.12 级）、双指切单指续拖、五点无缺图与锚点误差 &lt; 1 px", "1800×1100 20-frame wheel zoom/reverse, 1366×1024 DPR 2 multi-level zoom-out, pinch-to-pan handoff, 5-point pixel coverage &amp; &lt; 1 px anchor error"),
                        ],
                        [
                            ("<strong>L6 叠加层与矢量实拖</strong><br>（无头 Playwright）", "<strong>L6 Rendering &amp; Vector</strong><br>(Headless Playwright)"),
                            ("<code>node Tools/Parity/map_rendering.mjs</code><br>（可选 <code>SIMNAV_VECTOR=1</code>）", "<code>node Tools/Parity/map_rendering.mjs</code><br>(optional <code>SIMNAV_VECTOR=1</code>)"),
                            ("2608/1 下测密集区拖动反向接滚轮、5,000 点轨迹、440×956 DPR 3 手机 SVG 首字 <code>getStartPositionOfChar</code> 核验、EDDF z7–12 分级及 z9 五档密度切换（核对标注数量、点击命中、比例尺与数据复用）、EDDM RW08R 10 张 STAR 卡片零重叠；<code>SIMNAV_VECTOR=1</code> 另验慕尼黑 z9 离线矢量 <code>GL z = Leaflet z − 1</code> 与原生暗色矢量", "Dense drag+wheel, 5k-point track, 440×956 DPR 3 SVG char placement, EDDF z7–12 staging and all five z9 density levels (label counts, hit testing, fixed camera, payload reuse), EDDM RW08R 10 STAR cards zero-overlap; <code>SIMNAV_VECTOR=1</code> verifies Munich z9 offline GL &amp; dark vector"),
                        ],
                        [
                            ("<strong>L7 工作台与 v132 探针</strong><br>（无头 Playwright）", "<strong>L7 Workbench &amp; v132 Probes</strong><br>(Headless Playwright)"),
                            ("<code>node Tools/Parity/workbench.mjs</code><br>+ 隔离 <code>v132</code> 航路/手势/面板压力回归", "<code>node Tools/Parity/workbench.mjs</code><br>+ isolated <code>v132</code> airway/gesture/panel stress probes"),
                            ("v132 五页联动基线、无库启动、手输/自动规划、CA1519 历史、计划预览缺失机场与清除竞态、Aero 默认值与重置回退、长航段标签/命中与面板尺寸收敛、天气故障恢复、跟飞重启后旧轮询隔离、无离线包时卸载在线底图、跨日界线、缓存清理 + v122–v132 全套（6 格式往返、L888 航段徽标/点击、五档缩放标签与投影命中、绕飞/坐标、ALTN/ETOPS、1 次点击自洽补齐最低起飞油、未改动/清空 CI 失焦保留手调 Mach、真实 <code>detail=1,2,3</code> 连击缩放累积、竖→横→竖页签同步、弹窗打开零漂移抽屉缩放、窄屏 HUD 与控件不重叠、统一分段按钮高度与键盘焦点）", "v132 five-tab baseline, empty-DB launch, manual/auto plan, CA1519, missing preview endpoints and late responses after clearing, Aero defaults/reset/fallback, visible airway labels/hits and mobile-panel fit, weather fallback, late telemetry after restart, empty-catalog offline switch, antimeridian, cache clear + v122–v132 probes (6-format round-trip, viewport-clipped sparse-airway labels & popup hits, five-level continuous-zoom label count and projection hits, avoid/coords, ALTN/ETOPS, 1-click Fill Min Fuel convergence, unchanged/empty CI blur preserving manual Mach, real <code>detail=1,2,3</code> zoom accumulation, portrait→landscape→portrait tab reconciliation, popup-open zero-drift sheet resize, non-overlapping right-rail &amp; narrow HUD, matching segmented button heights &amp; keyboard focus)"),
                        ],
                        [
                            ("<strong>L8 平台编译、真机与容器</strong><br>（无头构建 + 待真机验收）", "<strong>L8 Platforms, Hardware &amp; Docker</strong><br>(Headless Build + Pending Hardware)"),
                            ("无头 <code>xcodebuild</code> 双端 · <code>audit_web_release.sh</code><br>真机 iPhone/iPad &amp; 实网人工验收", "Headless <code>xcodebuild</code> iOS/Catalyst · <code>audit_web_release.sh</code><br>Physical-device / host and live-network acceptance"),
                            ("无头验证覆盖 iOS Simulator 与 Mac Catalyst 编译、Web 封包审计和 Docker 双传输测试。Windows 原生工作流在移除工具链搜索路径后，以随包 DLL 启动 SwiftNIO 服务，检查回环监听、数据库导入和重启持久化。<strong>真机与真实上游服务另行验收。</strong>", "Headless checks cover iOS Simulator and Mac Catalyst builds, Web packaging and both Docker transports. The Windows workflow starts SwiftNIO with the bundled DLLs and no toolchain on PATH, then checks loopback binding, database import and restart persistence. <strong>Physical devices and live services require separate validation.</strong>"),
                        ],
                        [
                            ("<strong>L9 归档与公开审计</strong><br>（自动化）", "<strong>L9 Archive &amp; Release Audit</strong><br>(Automated)"),
                            ("<code>verify_archive.py releases/release-&lt;ver&gt;</code><br><code>audit_public_release.sh</code>", "<code>verify_archive.py releases/release-&lt;ver&gt;</code><br><code>audit_public_release.sh</code>"),
                            ("离线校验历史归档（<code>release-0.1.0</code> / <code>0.1.1</code> / <code>0.1.2</code>）manifest、ZIP 树哈希与 <code>unpacked_size_bytes</code>；新候选强制执行零身份泄漏与三端同库逐字节复验", "Offline audit of historical archives (<code>release-0.1.0</code> / <code>0.1.1</code> / <code>0.1.2</code>) manifests/ZIP hashes/unpacked sizes; strict zero-identity-leak and 3-platform DB parity audit on new candidates"),
                        ],
                    ],
                ),
                h3_bi("飞行记录本：如何区分测试数据与实测结果", "Flight Log: test inputs versus field evidence"),
                p_bi(
                    "85 项单测和五页工作台是 v132 基线。针对 v140 源码，可用 <code>swift test --force-resolved-versions --filter FlightLog</code> 检查合成数据的乱序与断段、水平与高度独立校验、暂停与恢复、写入回滚、分段 GPX / 3D KML / CSV 交换、OOOI 阶段估算、ISA 客舱高度、足迹聚合及 <code>/api/airport/detect</code>。在隔离的 Local Web 数据目录上运行 <code>node Tools/Parity/flight_log.mjs</code>，检查时间重叠、稀疏航迹、编辑草稿、权限恢复、离线启动、起降自动识别、多模式高度着色、PNG 纪念卡、全球足迹地图、反推草稿保护、跨日界线对照、开录交接、首点抵达时的结束确认、暂停恢复增量加载、标记草稿、日间选中态、切换页签和手动拖动后的面板尺寸、剖面与底栏的边界、暂停断段与读数、纵向滚动和 5,000 条记录的分批显示与全库搜索。24 小时、86,400 个样本是负载测试输入，不代表真机按 1 Hz 采样。",
                    "The 85 tests and five-tab workbench describe the v132 baseline. For v140 source, use <code>swift test --force-resolved-versions --filter FlightLog</code> to check out-of-order synthetic data, gaps, independent position and altitude validation, pause and recovery, write rollback, segmented GPX / 3D KML / CSV exchange, OOOI phase estimation, ISA cabin altitude, footprints and <code>/api/airport/detect</code>. Run <code>node Tools/Parity/flight_log.mjs</code> against a disposable Local Web data directory to check overlapping tracks, sparse fixes, edit drafts, permission recovery, offline startup, airport auto-detect, altitude track coloring, PNG souvenir rendering, global footprints, first-fix confirmation, incremental resume, mark drafts, day-mode controls, stable panel geometry across tab changes before and after a drag, profile clearance above the tab bar, pause gaps and readings, vertical scrolling and paged rendering with full search across 5,000 logs. A 24-hour, 86,400-sample workload is a test input, not a 1 Hz device sampling guarantee.",
                ),
                p_bi(
                    "另行检查六个移动页签和五个详情页签切换、跨日界线、地图与剖面不跨缺口连线、无定位时保存标记、导出裁剪不改原档。真机锁屏、实时活动到期、外设断连、舱压、耗电、实飞精度及跨设备 GPX 导出再导入均需独立验证。比对回读时核对测量时间、段界、缺失高度和点数，不能用截图替代。",
                    "Separately check switching among six mobile and five detail tabs, antimeridian crossings, map and profile gaps, time-only marks and non-destructive export trimming. Physical-device lock, Live Activity expiry, accessory loss, cabin pressure, power consumption, in-flight accuracy and cross-device GPX transfer require independent verification. Compare measurement times, segment boundaries, missing heights and point counts after reimport, not screenshots alone.",
                ),
                callout(
                    "warn",
                    "验证边界声明 · 自动化/无头门禁 vs 真机硬件验收",
                    "Validation Boundary · Automated/Headless Gates vs. Physical Hardware Acceptance",
                    "L1–L7、无头 <code>xcodebuild</code> 编译及 Web 封包审计<strong>不能替代真机硬件验收</strong>。公开发布前仍须在真实 iPhone / iPad 硬件上复核触摸缩放锁、软键盘焦点、紧凑圆角安全贴底栏与 iPad 横屏布局，在 Windows 宿主机完成原生 SwiftNIO 构建实测，并对真实上游 FR24、SimBrief 及 X-Plane / MSFS 遥测链路进行实网验证。iPhone 18 Pro Max 与 iPad Pro 13-inch 的模拟器测试不属于真机验收。历史截图与早期版本审计记录亦不可跨版本充当当前源码的真机放行证据。",
                    "L1–L7, headless <code>xcodebuild</code> builds and Web packaging audits <strong>never substitute for physical-device acceptance</strong>. Prior to any public release, verify touch/auto-zoom locking, keyboard focus, compact bezel-safe dock geometry, and iPad landscape rotation on real iPhone/iPad hardware, run native Windows SwiftNIO host builds and the iPhone 18 Pro Max / iPad Pro 13-inch simulators (not physical-device certification), and exercise live upstream FR24, SimBrief, and X-Plane/MSFS telemetry. Historical screenshots and earlier-version audits cannot certify a newer source revision on physical hardware.",
                ),
            ]),
        },
        {
            "id": "sec-02",
            "num": "02",
            "kicker_zh": "02 · Core Parity 38 项历史行为基线明细",
            "kicker_en": "02 · Core Parity 38 Frozen Behavior Fixtures",
            "title_zh": "Route 22 + Track 10 + Procedure 6：直接编译 Swift 核心的确定性回归",
            "title_en": "Route 22 + Track 10 + Procedure 6: Compiled Swift Core Regression",
            "body": "\n".join([
                p_bi(
                    "<code>Tools/Parity/run_all_parity.py</code> 依次调用三组独立 Swift 探针（直接编译 <code>PlannerService</code>、<code>LocalDataStore</code> 与 <code>SQLiteDatabase</code>，输出放入自动清理的 <code>/private/tmp/SimNav*</code>），将当前完整摘要的 canonical SHA-256 与关键可读字段同 <code>Fixtures/expected.json</code> 比对。仅允许检查其他周期时，可对单项脚本传入 <code>--dump</code>（只读打印，绝不修改 fixture）。",
                    "<code>Tools/Parity/run_all_parity.py</code> runs three compiled Swift probes directly against <code>PlannerService</code>, <code>LocalDataStore</code>, and <code>SQLiteDatabase</code> (staging binaries in ephemeral <code>/private/tmp/SimNav*</code>), comparing canonical SHA-256 digests and readable fields against <code>Fixtures/expected.json</code>. Passing <code>--dump</code> inspects other cycles read-only without mutating fixtures.",
                ),
                table(
                    [
                        ("套件与脚本", "Suite &amp; Script"),
                        ("用例总数", "Count"),
                        ("固化样本与核心断言明细", "Pinned Cases &amp; Key Assertions"),
                    ],
                    [
                        [
                            ("<strong>RouteParity</strong><br><code>Tools/RouteParity/route_parity.py</code>", "<strong>RouteParity</strong><br><code>Tools/RouteParity/route_parity.py</code>"),
                            ("<strong>22</strong>", "<strong>22</strong>"),
                            ("<strong>8 条自动航线</strong>：<code>ZBAA→ZSPD</code>、<code>KLAX→KPSP</code>、<code>RJTT→PHNL</code>、<code>EGLL→KJFK</code>、<code>YSSY→NZAA</code>、<code>VHHH→WSSS</code>、<code>OMDB→EDDF</code>、<code>AGGF→AYKM</code>；<br><strong>6 条跨日界线</strong>：自动 <code>NFFN→NSTU</code>、<code>NSTU→NFFN</code>、<code>PHNL→PGUM</code>、<code>NFFN→NSFA</code>，手动 <code>NN G224 TUT</code>、<code>TUT G224 NN</code>；<br><strong>3 条手动语法</strong>：<code>DODGR V370 GARNE</code>、<code>DODGR DCT GARNE</code>、<code>DODGR *** GARNE</code>；<br><strong>1 条优先级</strong>：<code>FRE</code> 同时为 IATA 与航点时仍解为航点；<br><strong>4 条错误语义</strong>：起始 <code>DCT</code>、缺 <code>DCT</code> 目标、航路缺 exit、<code>***</code> 缺目标", "<strong>8 auto routes</strong> (<code>ZBAA→ZSPD</code> .. <code>AGGF→AYKM</code>); <strong>6 antimeridian</strong> (<code>NFFN↔NSTU</code>, <code>PHNL→PGUM</code>, <code>NFFN→NSFA</code>, <code>NN G224 TUT</code>, <code>TUT G224 NN</code>); <strong>3 manual syntax</strong> (<code>V370</code>/<code>DCT</code>/<code>***</code>); <strong>1 precedence</strong> (<code>FRE</code> as waypoint); <strong>4 error semantics</strong>"),
                        ],
                        [
                            ("<strong>TrackParity</strong><br><code>Tools/TrackParity/track_parity.py</code>", "<strong>TrackParity</strong><br><code>Tools/TrackParity/track_parity.py</code>"),
                            ("<strong>10</strong>", "<strong>10</strong>"),
                            ("<strong>5 条离线合成轨迹</strong>：<code>KLAX→KPSP</code> airway / <code>***</code>、<code>ZBAA→ZSPD</code>、<code>VHHH→WSSS</code>、<code>NFFN→NSTU</code>；<br><strong>3 条稠密真实轨迹</strong>（显式锁定完整 Procedure 首末航点与跑道，防截断）：<code>ZPPP→ZBAA</code>（<code>DAD9W RW03</code> / <code>GUVB7X ALL</code>）、部分 SID 的 <code>ZBAA→ZSSS</code>（CA1519：<code>ELKU9Z RW36R</code> 至 <code>ELKUR</code> + <code>SAS62A RW18B</code> + <code>I18LZ SS201</code>）、平行跑道 <code>ZBAA→ZPPP</code>（CA1475：<code>RUSD9Z RW36R</code> + <code>MEB1J ALL</code> + <code>I03-Y ALL</code>）；<br><strong>2 条错误语义</strong>：导入点不足、出发机场无法解析", "<strong>5 synthetic tracks</strong>; <strong>3 dense real tracks</strong> locking complete unclipped procedures &amp; parallel runways (<code>ZPPP→ZBAA</code>, CA1519 <code>ZBAA→ZSSS</code>, CA1475 <code>ZBAA→ZPPP</code>); <strong>2 error cases</strong>"),
                        ],
                        [
                            ("<strong>ProcedureParity</strong><br><code>Tools/ProcedureParity/procedure_parity.py</code>", "<strong>ProcedureParity</strong><br><code>Tools/ProcedureParity/procedure_parity.py</code>"),
                            ("<strong>6</strong>", "<strong>6</strong>"),
                            ("SID RF 弧线 <code>BIAR ASKU1D RW19</code>（5 项 / 28 点）；STAR RF 弧线 <code>MTCH NOSO1L RW05</code>（3 项 / 26 点）；复飞与末端盘旋 <code>07FA R05-P ALL</code>（7 项 / 48 点，missed 45）；过渡+跑道合并 <code>07FA R05-P ADONE</code>（9 项 / 50 点）；异常 <code>LSC*</code> RF 大圆回归 <code>ZULS R10L LS995</code>（36 项 / 588 点）；空结果容错 <code>XXXX NOPE ALL</code>", "SID RF <code>BIAR ASKU1D RW19</code>; STAR RF <code>MTCH NOSO1L RW05</code>; missed+holding <code>07FA R05-P ALL</code>; transition merge <code>07FA R05-P ADONE</code>; <code>LSC*</code> arc regression <code>ZULS R10L LS995</code>; empty tolerance <code>XXXX NOPE ALL</code>"),
                        ],
                    ],
                ),
            ]),
        },
        {
            "id": "sec-03",
            "num": "03",
            "kicker_zh": "03 · Playwright 图形基准与 README 40 图回归",
            "kicker_en": "03 · Playwright Benchmarks & 40-Image README Screenshot Suite",
            "title_zh": "隔离实例地图性能回归与 5 场景双端 40 张 WebP 自动化拍摄",
            "title_en": "Isolated Map Benchmarks & Automated 5-Scene / 40-WebP Capture",
            "body": "\n".join([
                p_bi(
                    "地图渲染与交互回归绝不在用户的日常数据目录中运行，而是使用 Release 编译的 <code>simnav-local-web</code> 配独立临时 <code>--data-dir</code> 启动。需安装本机 Playwright（<code>PLAYWRIGHT_PATH</code>）与 Chromium/Edge（<code>BROWSER_PATH</code>）。",
                    "Browser rendering and workbench benchmarks always run against a release-built <code>simnav-local-web</code> using a fresh temporary <code>--data-dir</code>—never touching user data.",
                ),
                code_block(
                    """
# 1) 启动隔离 Local Web 实例（2608/1 完整导航库）
swift build -c release --product simnav-local-web --force-resolved-versions
.build/release/simnav-local-web --web-root "$PWD/NavPlanner/Resources/Web" \\
  --database "$PWD/database/e_dfd_PMDG_release.s3db" --data-dir "$(mktemp -d)" --port 8010

# 2) 另开终端依次执行交互、密集叠加层渲染、工作台 E2E（可选 SIMNAV_VECTOR=1）
SIMNAV_ORIGIN=http://127.0.0.1:8010 node Tools/Parity/map_interaction.mjs
SIMNAV_ORIGIN=http://127.0.0.1:8010 node Tools/Parity/map_rendering.mjs
SIMNAV_ORIGIN=http://127.0.0.1:8010 node Tools/Parity/workbench.mjs
""",
                    lang="bash",
                    caption=("隔离 Local Web + Playwright 三大浏览器回归命令", "Isolated Local Web + Playwright three-suite browser regression"),
                ),
                h3_bi("README 5 场景 × 双设备 × 中英 × 日夜 = 40 张 WebP 截图规程", "README 5 Scenes × 2 Devices × 2 Languages × 2 Themes = 40 WebP Spec"),
                p_bi(
                    "<code>Tools/ReadmeScreenshots/capture_readme_screenshots.sh</code> 自动探测可用 iPhone（竖屏）与 iPad（横屏三栏）模拟器（亦可用 <code>NAVPLANNER_IPHONE_UDID</code> / <code>NAVPLANNER_IPAD_UDID</code> 指定，或用 <code>NAVPLANNER_CAPTURE_FILTER</code> 定向重拍），等待 Debug 日志确认 <code>NavPlanner screenshot ready</code> 且 <code>clippedPoints: 0</code>、<code>clippedLabels: 0</code> 与 SVG 剖面轴比等比后，将每张严格压缩至 <strong>&lt; 150 KB</strong> 输出到 <code>Media/workflows/</code>，并等距垂直居中合成 4 张首页 Hero（1450×900 pt 画布上 iPad 含 7 pt 框上下留白精确各 30.5 pt / 61 px）。原始 PNG、日志与 8 张联系表归档至 <code>${NAVPLANNER_SCREENSHOT_OUT_DIR:-${TMPDIR:-/tmp}/simnav-readme-screenshots}/readme-*</code>（不写入仓库内目录）。",
                    "<code>Tools/ReadmeScreenshots/capture_readme_screenshots.sh</code> auto-detects available iPhone (portrait) and iPad (landscape 3-pane) simulators (overridable via <code>NAVPLANNER_IPHONE_UDID</code> / <code>NAVPLANNER_IPAD_UDID</code> / <code>NAVPLANNER_CAPTURE_FILTER</code>), asserts <code>clippedPoints: 0</code>, <code>clippedLabels: 0</code>, and aspect-locked SVG charts, compresses every WebP under <strong>150 KB</strong> into <code>Media/workflows/</code>, and composites the 4 Hero images with exact 30.5 pt (61 px) vertical symmetry. Raw PNGs, logs, and 8 contact sheets archive to <code>${NAVPLANNER_SCREENSHOT_OUT_DIR:-${TMPDIR:-/tmp}/simnav-readme-screenshots}/readme-*</code> (outside the repository).",
                ),
                table(
                    [
                        ("编号", "No."),
                        ("场景", "Scene"),
                        ("固定重放动作（统一基于 LGAV → EDDM）", "Deterministic Replay Action (LGAV → EDDM)"),
                    ],
                    [
                        [("<code>01</code>", "<code>01</code>"), ("<strong>Plan</strong>", "<strong>Plan</strong>"), ("留空自动规划 LGAV → EDDM，关闭密集 nav-overlay；iPhone 展开 banner 至地图占 52%，重新 fit 留 52 px 边距", "Auto-plan LGAV → EDDM with dense nav-overlay off; iPhone sheet exposes 52% map height; re-fit with 52 px padding")],
                        [("<code>02</code>", "<code>02</code>"), ("<strong>Airport / STAR</strong>", "<strong>Airport / STAR</strong>"), ("切至 EDDM，<strong>先选 RW08R</strong>，点 STAR 标题进入 10 条程序总览并按总览几何 fit（防跨国主线拉小机场）；iPhone 地图占 58%", "Switch to EDDM, select <strong>RW08R</strong>, tap STAR heading for 10-procedure overview, fit overview geometry; iPhone map 58%")],
                        [("<code>03</code>", "<code>03</code>"), ("<strong>Calculate</strong>", "<strong>Calculate</strong>"), ("选 A320-200，设 ZFW/燃油/FL370/M0.78/下降率，滚至航路剖面并强断言 SVG 横纵缩放比等比", "Select A320-200 at FL370 M0.78, scroll to route profile, assert 1:1 SVG axis aspect ratio")],
                        [("<code>04</code>", "<code>04</code>"), ("<strong>FR24</strong>", "<strong>FR24</strong>"), ("加载确定性 A3 802 / 480 点本地航迹，绘制并展示高度/速度剖面（同步断言 SVG 轴比）", "Load deterministic A3 802 / 480-point track, draw and display altitude/speed profile with aspect check")],
                        [("<code>05</code>", "<code>05</code>"), ("<strong>Settings</strong>", "<strong>Settings</strong>"), ("打开设置，核对航空图和叠加层密度选项", "Open Settings and check the Aero source and overlay density controls")],
                    ],
                ),
            ]),
        },
        {
            "id": "sec-04",
            "num": "04",
            "kicker_zh": "04 · 三端同库公开发布封包与零身份泄漏审计",
            "kicker_en": "04 · Tri-Platform Single-DB Release Packaging & Zero-Leak Audit",
            "title_zh": "无签名 IPA、Ad-hoc Catalyst DMG、Web ZIP 与 RENAME_SWAP 原子发布",
            "title_en": "Unsigned IPA, Ad-hoc Catalyst DMG, Web ZIP & RENAME_SWAP Atomic Publish",
            "body": "\n".join([
                abstract(
                    "SimNav Studio 借鉴 UTM、Provenance 的开源侧载规范：公开 GitHub 工件绝不携带维护者个人证书、Team ID 或 Profile。<code>Tools/Release/build_public_release.sh</code> 从单一 <code>database/e_dfd_PMDG_release.s3db</code> 隔离暂存出发，一次性并行产出三端逐字节同库工件，经强制独立审计后再通过 Darwin <code>RENAME_SWAP / RENAME_EXCL</code> 原子发布。",
                    "Following the open-source sideloading model of UTM and Provenance, public GitHub assets never include maintainer certificates, Team IDs, or profiles. <code>Tools/Release/build_public_release.sh</code> stages one validated <code>database/e_dfd_PMDG_release.s3db</code> across all three platforms, runs mandatory audits, and publishes atomically via Darwin <code>RENAME_SWAP / RENAME_EXCL</code>.",
                ),
                interpret(
                    [
                        (
                            "单一数据库暂存",
                            "Single-DB Staging",
                            "构建前须将最新授权示例库放入 Git 忽略的 <code>database/e_dfd_PMDG_release.s3db</code>（严禁使用 <code>e_dfd_PMDG_local.s3db</code>、开发库或合成库）。脚本先校 <code>PRAGMA quick_check</code> 与核心 PMDG 表，在私有临时目录 <code>releases/.navplanner-build-*</code> 内准备 <code>Database/navdata.sqlite</code> 并以 <code>NAVPLANNER_DATABASE_DIR</code> 注入本次 Xcode 构建，同时逐字节拷入 Web 包；封包结束复验源文件、IPA、DMG 与 Web 四处 SHA-256 完全一致。",
                            "Place the validated release DB at Git-ignored <code>database/e_dfd_PMDG_release.s3db</code> (never dev or synthetic DBs). The script validates <code>PRAGMA quick_check</code> and core PMDG tables, stages an isolated copy inside <code>releases/.navplanner-build-*</code> injected via <code>NAVPLANNER_DATABASE_DIR</code>, copies it byte-for-byte into the Web ZIP, and asserts identical SHA-256 across source, IPA, DMG, and Web.",
                        ),
                        (
                            "三端正式产出",
                            "Three Shipped Artifacts",
                            "① <code>SimNav-Studio-&lt;ver&gt;-unsigned.ipa</code>（关闭签名、无 Profile）；② <code>SimNav-Studio-&lt;ver&gt;-catalyst-adhoc.dmg</code>（Universal arm64/x86_64，仅 <code>codesign --sign -</code>，未 notarize）；③ <code>web-bundle/SimNav-Studio-&lt;ver&gt;-web.zip</code>（单一顶层目录 <code>SimNav-Studio-&lt;ver&gt;-web/</code>，含三平台启停脚本、manifest schema 6 与逐文件 checksum；传入 <code>SIMNAV_WINDOWS_NATIVE_BUNDLE</code> 时自动内置已 smoke 的 Windows SwiftNIO <code>.exe</code>）。顶层 <code>SHA256SUMS.txt</code> 严格只列这 3 个下载工件。",
                            "① <code>-unsigned.ipa</code> (no signing/profiles); ② <code>-catalyst-adhoc.dmg</code> (universal arm64/x86_64, ad-hoc signed only); ③ <code>web-bundle/SimNav-Studio-&lt;ver&gt;-web.zip</code> (single top-level root, manifest schema 6, optional smoked Windows native bundle via <code>SIMNAV_WINDOWS_NATIVE_BUNDLE</code>). Root <code>SHA256SUMS.txt</code> lists strictly these 3 deliverables.",
                        ),
                        (
                            "原子发布与历史保全",
                            "Atomic Swap &amp; History",
                            "<code>releases/</code> 中每个不同版本号必须长期保留于独立 <code>release-VERSION/</code> 目录，<strong>严禁删除、移动或覆盖其他既有版本</strong>。仅当用户明确要求重建同一版本号且新候选通过全部审计后，才使用 Darwin <code>RENAME_SWAP</code> 原子交换（全新版本用 <code>RENAME_EXCL</code>）；所有临时构建日志、DerivedData 与暂存目录在正常退出、失败或中断信号下均自动销毁。",
                            "Every distinct <code>releases/release-VERSION/</code> is preserved permanently—never deleting or overwriting other versions. Same-version rebuilds atomically swap via Darwin <code>RENAME_SWAP</code> only after every audit passes (new versions use <code>RENAME_EXCL</code>); temporary staging dirs auto-clean on exit, error, or signal.",
                        ),
                        (
                            "零泄漏阻断审计",
                            "Zero-Leak Blocking Audit",
                            "<code>audit_public_release.sh</code> 发现任一以下问题即强制失败：公开源码含具体 Development Team、IPA 含签名/Profile、二进制含证书 Authority 或 TeamIdentifier、包含开发者家目录路径/账号邮箱/原始日志/xcarchive、DMG 内 App 与暂存不一致、Web 含用户数据或 Docker Hummingbird/SwiftNIO 双传输 smoke 失败。Web 包文本、App 文本及发布元数据的扫描只接受“未匹配”（退出码 1），读取出错也会中止审计。",
                            "<code>audit_public_release.sh</code> fails hard on any leaked Development Team, embedded IPA signature/profile, certificate Authority/TeamIdentifier, developer home paths/emails, raw logs/xcarchives, DMG mismatch, user data in Web ZIP, or Docker Hummingbird/SwiftNIO smoke failure. Scans of Web package text, app text and release metadata accept only a no-match result (exit code 1); read errors also stop the audit.",
                        ),
                    ],
                    "公开发布四大铁律",
                    "Four Iron Rules of Public Releases",
                ),
                code_block(
                    """
# 1) 全自动构建并审计三端正式公开发布候选（可选注入 Windows 原生 bundle）
# export SIMNAV_WINDOWS_NATIVE_BUNDLE=/path/to/SimNavLocalWeb-windows-x86_64
Tools/Release/build_public_release.sh

# 2) 独立复跑某候选的严格公开审计 / 或只读复核历史归档
Tools/Release/audit_public_release.sh releases/release-<version>
python3 Tools/Release/verify_archive.py releases/release-1.0.0

# 3) 独立打包并 Docker 双传输（Hummingbird + 强制 SwiftNIO）审计 Web 候选
Tools/LocalWeb/package_web_release.sh --output /tmp/SimNav-Web --build-macos-native \\
  --database database/e_dfd_PMDG_release.s3db
Tools/LocalWeb/audit_web_release.sh /tmp/SimNav-Web \\
  --expected-database database/e_dfd_PMDG_release.s3db --docker-smoke
""",
                    lang="bash",
                    caption=("公开发布封包、独立审计与历史归档复核命令", "Release packaging, independent audit, and read-only archive verification"),
                ),
            ]),
        },
        {
            "id": "sec-05",
            "num": "05",
            "kicker_zh": "05 · 发布前人工复核与参考实践",
            "kicker_en": "05 · Pre-Release Checklist & Upstream References",
            "title_zh": "终端安装指引、正式商店签名边界与参考实现",
            "title_en": "End-User Install Guidance, Formal Store Signing & References",
            "body": "\n".join([
                method_pair([
                    (
                        "终端用户安装",
                        "End-User Install",
                        "<strong>iPhone / iPad</strong>：核验 <code>SHA256SUMS.txt</code> 后将 <code>-unsigned.ipa</code> 导入 AltStore / SideStore / Sideloadly 以个人账号重签安装（或本机跑 <code>setup_local_signing.sh</code> 经 Xcode 直装）；<strong>Mac</strong>：核验 DMG 后拖入应用程序，首次右键“打开”并在核对校验和后按需允许；<strong>Local Web</strong>：解压 ZIP 运行对应平台启动器并访问 <code>http://127.0.0.1:8010</code>。",
                        "<strong>iPhone / iPad</strong>: verify <code>SHA256SUMS.txt</code> and re-sign <code>-unsigned.ipa</code> via AltStore / SideStore / Sideloadly (or build locally with Xcode); <strong>Mac</strong>: verify DMG, drag to Applications, Control-click Open; <strong>Local Web</strong>: unzip, run platform launcher, open <code>http://127.0.0.1:8010</code>.",
                    ),
                    (
                        "正式商店 / 公证边界",
                        "Store / Notarization",
                        "若未来启用正式 Developer ID 公证或 App Store 分发，P12 / Profile / API Key 只能于受保护私有 CI 中从 encrypted secrets 临时导入并在 job 结束即刻销毁临时 keychain，且仅在维护者明确同意公开最终签名身份后方可发布。排查 Xcode 日志时请按 <code>NavPlanner</code> 进程过滤，避免 beta 模拟器无关系统噪声。",
                        "If official Developer ID notarization or App Store signing is ever added, credentials must be imported solely from protected private CI encrypted secrets into ephemeral keychains destroyed on job exit, and published only with explicit maintainer consent to expose signing identity. Filter Xcode logs by the <code>NavPlanner</code> process.",
                    ),
                    (
                        "开源参考范例",
                        "Open-Source Precedents",
                        "无签名 IPA 与私有 CI 签名隔离参考了 <strong>UTM</strong>（<code>build_utm.sh</code> / <code>package.sh</code> / <code>CodeSigning.xcconfig.sample</code>）、<strong>Provenance</strong>（unsigned IPA workflow）及 GitHub Actions Encrypted Secrets 最佳实践。",
                        "Unsigned IPA and private CI signing isolation follow proven open-source patterns from <strong>UTM</strong> (<code>build_utm.sh</code>, <code>package.sh</code>, <code>CodeSigning.xcconfig.sample</code>), <strong>Provenance</strong>, and GitHub Actions encrypted secrets guidance.",
                    ),
                ]),
                callout(
                    "tip",
                    "发布前终检清单（必过项）",
                    "Final Pre-Release Verification Checklist",
                    "发布前须复核：① <code>PrivacyInfo.xcprivacy</code> 与实际网络/缓存/FR24 行为一致；② 飞行模式下启动、搜索、规划（含自定义坐标/绕飞）、程序绘制、离线图（含原生暗色矢量与 ±50 NM 走廊）、6 格式交换、离线演示跟飞与 METAR/SimBrief 静默降级全通；③ iPhone 竖/横屏与 iPad 竖/横屏布局无裁切；④ 三套 Web 启动器与 Docker 双传输持久化全通；⑤ <code>releases/</code> 所有历史版本完好无损。",
                    "Before publishing verify: ① <code>PrivacyInfo.xcprivacy</code> matches real network/cache/FR24 behavior; ② airplane-mode launch, planning (custom coords/avoid), procedures, offline maps (dark vector + ±50 NM corridors), 6-format exchange, demo playback, and silent METAR/SimBrief fallback; ③ iPhone &amp; iPad portrait/landscape layouts; ④ all 3 Web launchers &amp; Docker dual-transport persistence; ⑤ every historical version under <code>releases/</code> remains intact.",
                ),
            ]),
        },
    ],
}
