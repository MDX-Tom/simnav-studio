"""Volume 7 · Nine-Layer Validation Matrix & Public Release Pipeline (docs/validation-release.html)."""

from __future__ import annotations

from .validation_counts import BREAKDOWN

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
            "title_zh": "从静态检查到无头构建、真机验收与归档复核",
            "title_en": "Static Checks, Headless Builds, Device Acceptance and Archives",
            "body": "\n".join([
                abstract(
                    "SimNav Studio 采用<strong>九层递进验证矩阵</strong>，无头检查和模拟器运行均不替代真机验收，也不以新 AIRAC 周期覆盖旧行为预期。公开克隆即可跑通静态门禁与 SwiftPM 单测，具备私有导航库后进一步锁死 2608/1 完整拟合、2603/n3 38 项历史 Parity 与 Playwright 高密度图形回归。",
                    "SimNav Studio enforces a <strong>nine-layer validation matrix</strong>. Neither headless checks nor simulator runs replace physical-device acceptance, and newer AIRAC data does not overwrite frozen behavior fixtures. Public clones run static and SwiftPM suites immediately; private nav databases unlock 2608/1 full track checks, 2603/n3 38-case Parity, and Playwright rendering benchmarks.",
                ),
                diagram(
                    "fig-08",
                    "左侧列出静态检查、全库 SwiftPM 测试、38 项历史 Parity、五套无头交互回归与平台验收。右侧展示使用同一份导航库构建 IPA、DMG 和 Web ZIP，并在发布前审计各工件。",
                    "The left side covers static checks, full-database SwiftPM tests, 38 parity fixtures, five headless suites and platform acceptance. The right side shows how one staged navigation database feeds the IPA, DMG and Web ZIP and how artifacts are audited before publication.",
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
                            ("全量第一方 JS/MJS 语法、<code>translations.js</code> 中英键对齐、<code>map.html</code> 资源版本标记（<code>20261229-workbench-v150</code>）、HTML 文档站 10 页 / 8 图零断链审计（CI 同步门禁）、Xcode <code>pbxproj</code> 与 <code>PrivacyInfo.xcprivacy</code> 合法性、零 <code>DEVELOPMENT_TEAM</code> 泄漏", "All first-party JS/MJS syntax, bilingual key parity, <code>map.html</code> resource version (<code>20261229-workbench-v150</code>), 10-page / 8-figure HTML docs zero-broken-link audit (CI-enforced), <code>pbxproj</code>/<code>PrivacyInfo.xcprivacy</code> lint, zero leaked <code>DEVELOPMENT_TEAM</code>"),
                        ],
                        [
                            ("<strong>L2 公开 SwiftPM</strong><br>（自动化）", "<strong>L2 Public SwiftPM</strong><br>(Automated)"),
                            ("<code>swift test --force-resolved-versions</code>", "<code>swift test --force-resolved-versions</code>"),
                            ("<code>SimNavCoreTests</code>：合成库、离线矢量、绕飞与自定义坐标、计划航段方向、遥测、METAR/SimBrief、资源生命周期与飞行记录本；<code>SimNavLocalWebTests</code>：Hummingbird / SwiftNIO Keep-Alive、Range、Host/Origin/CSRF/405 和记录库导入导出。", "<code>SimNavCoreTests</code>: synthetic DB, offline vectors, avoid/custom fixes, planned leg direction, telemetry, METAR/SimBrief, lifecycle and Flight Log. <code>SimNavLocalWebTests</code>: Hummingbird / SwiftNIO keep-alive, Range, Host/Origin/CSRF/405 and log library import/export."),
                        ],
                        [
                            ("<strong>L3 2608/1 全库轨迹</strong><br>（自动化）", "<strong>L3 2608/1 Full DB</strong><br>(Automated)"),
                            ("<code>SIMNAV_REQUIRE_FULL_DATABASE=1 swift test --force-resolved-versions</code>", "<code>SIMNAV_REQUIRE_FULL_DATABASE=1 swift test --force-resolved-versions</code>"),
                            (f"v150 macOS：<strong>{BREAKDOWN} 项</strong>。绑定 2608/1，包含 4 份完整轨迹冷热拟合对照，缺库即失败。", f"v150 macOS: <strong>{BREAKDOWN} tests</strong>. Requires 2608/1, including four full cold/warm track matches. Missing data fails the gate."),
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
                            ("2608/1 下测密集区拖动反向接滚轮、5,000 点轨迹、440×956 DPR 3 手机 SVG 首字 <code>getStartPositionOfChar</code> 核验、EDDF z7–12 分级及 z9 五档密度切换（核对标注数量、点击命中、比例尺与数据复用）、EDDM RW08R 10 张 STAR 卡片避让、窄幅 ZSPD→ZBAA 五个航路标签及起降点不互遮；<code>SIMNAV_VECTOR=1</code> 另验慕尼黑 z9 离线矢量 <code>GL z = Leaflet z − 1</code> 与原生暗色矢量", "Dense drag+wheel, 5k-point track, 440×956 DPR 3 SVG char placement, EDDF z7–12 staging and all five z9 density levels (label counts, hit testing, fixed camera, payload reuse), EDDM RW08R 10 STAR cards and narrow ZSPD→ZBAA endpoint and airway label separation; <code>SIMNAV_VECTOR=1</code> verifies Munich z9 offline GL &amp; dark vector"),
                        ],
                        [
                            ("<strong>L7 工作台与记录本</strong><br>无头 Playwright", "<strong>L7 Workbench and Flight Log</strong><br>Headless Playwright"),
                            ("<code>workbench.mjs</code> + <code>flight_log.mjs</code> + <code>offline_atlas.mjs</code>", "<code>workbench.mjs</code> + <code>flight_log.mjs</code> + <code>offline_atlas.mjs</code>"),
                            ("工作台检查计划提交与取消、草稿恢复、键盘与弹窗隔离、六格式往返、手选程序、工作区恢复、底图回退、查询竞态、航迹与计划预览、算量写入与单位、天气地形、主题重置和数据库选择回调（取消、失败、重试、成功）。记录本检查定位桥替身、剖面、回拨、对照、归档、署名和地图角落的按钮避让。离线地图脚本检查选区、预算、DEM 开关和删除确认。无头测试不替代真机「文件」、真实定位或上游下载验收。", "Workbench checks apply/cancel, draft recovery, dialog shortcut isolation, six-format round trips, hand-selected procedures, workspace recovery, map fallback, search races, track and plan previews, fuel writes and units, weather and terrain, theme/reset and database picker callbacks (cancel, fail, retry, succeed). Flight Log checks the location bridge double, profiles, clock rollback, comparisons, archives and map corner controls. Offline Atlas checks selection, estimates, DEM controls and deletion confirmation. Headless tests do not verify real Files providers, positioning or upstream downloads."),
                        ],
                        [
                            ("<strong>L8 平台编译、真机与容器</strong><br>（无头构建 + 待真机验收）", "<strong>L8 Platforms, Hardware &amp; Docker</strong><br>(Headless Build + Pending Hardware)"),
                            ("无头 <code>xcodebuild</code> 双端 · <code>audit_web_release.sh</code><br>真机 iPhone/iPad &amp; 实网人工验收", "Headless <code>xcodebuild</code> iOS/Catalyst · <code>audit_web_release.sh</code><br>Physical-device / host and live-network acceptance"),
                            ("无头编译 iOS Simulator Debug、iOS 设备无签名 Release 和 Mac Catalyst Debug，审计 Web 临时包。编译模拟器目标不启动模拟器，不验证锁屏交互。Windows 原生与 Linux 容器需要各自的运行测试。", "Build iOS Simulator Debug, unsigned iOS device Release and Mac Catalyst Debug headlessly. Audit a temporary Web package. A simulator build does not boot the simulator or validate lock-screen actions. Native Windows and Linux containers require separate runtime tests."),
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
                    "v132 的 85 项测试是历史基线。现行全库门禁覆盖短时失锁、时钟回拨、混合地速、CSV 引号和 BOM、KML 高度继承、归档原子写入和无航向跑道识别。<code>--filter FlightLog</code> 只运行子集。<code>flight_log.mjs</code> 在隔离 Web 目录上验证历史回看、标记、滚轮与双指缩放、布局、脚本桥替身、纪念卡、迁移与 5,000 条记录的搜索。合成负载实测归档往返 86,400 定位点和 8,640 舱压样本。另在本机 Local Web 用接近 512 MiB 的 CSV、GPX 与 KML 文件分别导入 10 万点，并确认超限请求返回 413。这些结果不代表设备保证 1 Hz 采样。",
                    "The 85 tests from v132 are historical. The full gate covers short outages, clock rollback, mixed speeds, quoted CSV with BOM, KML altitude inheritance, atomic archive transfer and runway detection without course. <code>--filter FlightLog</code> is a subset. Against a disposable Web data root, <code>flight_log.mjs</code> covers history inspection, marks, wheel and pinch zoom, layout, a device bridge double, souvenir cards, migration and search across 5,000 entries. A synthetic archive round trip verifies 86,400 fixes and 8,640 pressure samples. Separate near-512 MiB CSV, GPX and KML uploads each import 100,000 fixes on Local Web, and oversized requests receive 413. These checks do not guarantee 1 Hz device sampling.",
                ),
                p_bi(
                    "另行检查六个移动页签和五个详情页签切换、跨日界线、地图与剖面不跨缺口连线、无定位时保存标记、导出裁剪不改原档。真机锁屏、实时活动到期、外设断连、舱压、耗电、实飞精度及跨设备 GPX 导出再导入均需独立验证。比对回读时核对测量时间、段界、缺失高度和点数，不能用截图替代。",
                    "Separately check switching among six mobile and five detail tabs, antimeridian crossings, map and profile gaps, time-only marks and non-destructive export trimming. Physical-device lock, Live Activity expiry, accessory loss, cabin pressure, power consumption, in-flight accuracy and cross-device GPX transfer require independent verification. Compare measurement times, segment boundaries, missing heights and point counts after reimport, not screenshots alone.",
                ),
                callout(
                    "warn",
                    "验证边界声明 · 自动化/无头门禁 vs 真机硬件验收",
                    "Validation Boundary · Automated/Headless Gates vs. Physical Hardware Acceptance",
                    "L1–L7、无头 <code>xcodebuild</code> 编译、Web 封包审计和模拟器运行均<strong>不能替代真机硬件验收</strong>。公开发布前仍须在真实 iPhone / iPad 硬件上复核触摸缩放锁、软键盘焦点、紧凑圆角安全贴底栏与 iPad 横屏布局，在 Windows 宿主机完成原生 SwiftNIO 构建实测，并对真实上游 FR24、SimBrief 及 X-Plane / MSFS 遥测链路进行实网验证。常规验证使用无头工具，不启动模拟器或实时活动渲染。历史截图与早期版本审计记录亦不可跨版本充当当前源码的真机放行证据。",
                    "L1–L7, headless <code>xcodebuild</code> builds, Web packaging audits and simulator runs <strong>never substitute for physical-device acceptance</strong>. Prior to any public release, verify touch/auto-zoom locking, keyboard focus, compact bezel-safe dock geometry, and iPad landscape rotation on real iPhone/iPad hardware, run native SwiftNIO builds on a Windows host, and exercise live upstream FR24, SimBrief, and X-Plane/MSFS telemetry. Routine validation stays headless and does not start a simulator or render Live Activities. Historical screenshots and earlier-version audits cannot certify a newer source revision on physical hardware.",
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
                p_bi(
                    "套件发现量以 <code>chapters/validation_counts.py</code> 为单一清单，生成章节与图 8 的合计。Apple CI 以 <code>swift test --force-resolved-versions list</code> 逐套件比对；Linux 容器与 Windows 原生 CI 按条件编译范围核对同一清单。发现量不能替代执行结果。地图探针按相同相机逐项配对按住与释放后的几何、标注、投影和模式，形状错配必须为 0，锚点误差须小于 1 CSS px。",
                    "The suite inventory in <code>chapters/validation_counts.py</code> feeds the chapter and Fig. 8 totals. Apple CI compares each suite against <code>swift test --force-resolved-versions list</code>; the Linux container and native Windows gates adjust that inventory for platform-specific tests. Discovery is not execution. Map probes pair held and released geometry, labels, projection and rendering mode at the same camera and require zero shape mismatches and anchor errors below one CSS pixel.",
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

# 2) 另开终端依次执行交互、渲染、工作台与飞行记录本回归（可选 SIMNAV_VECTOR=1）
SIMNAV_ORIGIN=http://127.0.0.1:8010 node Tools/Parity/map_interaction.mjs
SIMNAV_ORIGIN=http://127.0.0.1:8010 node Tools/Parity/map_rendering.mjs
SIMNAV_ORIGIN=http://127.0.0.1:8010 node Tools/Parity/workbench.mjs
SIMNAV_ORIGIN=http://127.0.0.1:8010 node Tools/Parity/offline_atlas.mjs
SIMNAV_ORIGIN=http://127.0.0.1:8010 node Tools/Parity/flight_log.mjs
""",
                    lang="bash",
                    caption=("隔离 Local Web 与五套 Playwright 回归", "Isolated Local Web and five Playwright suites"),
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
                            "① 无签名 IPA：主程序与 <code>FlightLog.appex</code> 分别执行 <code>strip -S -x</code>，审计扩展 ID、版本、构建号、arm64 iOS 平台、签名和本机路径。② 通用 Catalyst DMG：仅临时签名，不嵌入该扩展。③ Web ZIP：内含 <code>web-manifest.json</code>（schema 2）和逐文件校验和。三端的发布清单是另一个文件 <code>metadata/build-manifest.json</code>（schema 6）；顶层 <code>SHA256SUMS.txt</code> 只列三件下载工件。",
                            "① Unsigned IPA: apply <code>strip -S -x</code> to the host and <code>FlightLog.appex</code>; audit the extension ID, version, build, arm64 iOS platform, signing and local paths. ② Universal Catalyst DMG: ad hoc only, without the widget. ③ Web ZIP: contains <code>web-manifest.json</code> (schema 2) and per-file checksums. The separate release-wide <code>metadata/build-manifest.json</code> uses schema 6. Root <code>SHA256SUMS.txt</code> lists only the three downloadable artifacts.",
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
