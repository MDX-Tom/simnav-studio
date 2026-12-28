"""Volume 6 · Source Development, Local Web Ops & Data Contracts (docs/development.html)."""

from __future__ import annotations

from . import (
    abstract,
    callout,
    code_block,
    h3_bi,
    inbrief,
    interpret,
    method_pair,
    p_bi,
    role,
    table,
)

CHAPTER = {
    "id": "development",
    "slug": "development",
    "filename": "development.html",
    "num": "06",
    "short_zh": "开发与数据",
    "short_en": "Development",
    "title_zh": "第 6 册 · 源码开发、Local Web 运维与数据规范",
    "title_en": "Vol. 6 · Source Development, Local Web Ops & Data Contracts",
    "summary_zh": "开发环境与工具链要求、setup_local_signing.sh 零身份泄漏签名机制、Local Web 跨平台启动与 Windows 原生 SwiftNIO 构建、PMDG SQLite 自定义导航库表字段契约、合成测试库与第三方 Vendor SHA-256 台账。",
    "summary_en": "Toolchain requirements, zero-leakage local signing via setup_local_signing.sh, cross-platform Local Web startup & Windows native SwiftNIO builds, PMDG SQLite schema contracts, Synthetic.sql fixtures, and vendored SHA-256 inventory.",
    "sections": [
        {
            "id": "sec-01",
            "num": "01",
            "kicker_zh": "01 · 开发环境、工具链与工程约束",
            "kicker_en": "01 · Environment, Toolchains & Project Constraints",
            "title_zh": "一次克隆，同时构建 Apple App 与跨平台 SwiftPM 服务端",
            "title_en": "One Clone to Build Both Apple Apps & Cross-Platform SwiftPM Server",
            "body": "\n".join([
                abstract(
                    "SimNav Studio 不存在第二个 Web 开发树，也不依赖旧版 Python server。所有前端代码只修改 <code>NavPlanner/Resources/Web/</code>，所有业务逻辑只修改 <code>NavPlanner/Core/</code>；请保留内部工程、Scheme、可执行文件与旧数据目录名 <code>NavPlanner</code>，切勿添加原生 AppKit 目标替代 Mac Catalyst。",
                    "SimNav Studio has no second Web source tree and no Python server. All UI edits live in <code>NavPlanner/Resources/Web/</code> and all domain logic lives in <code>NavPlanner/Core/</code>. Preserve the internal <code>NavPlanner</code> project/scheme/binary names and never add a separate AppKit target to replace Mac Catalyst.",
                ),
                table(
                    [
                        ("构建目标", "Target"),
                        ("必需工具链与平台要求", "Required Toolchain &amp; Host"),
                        ("关键版本锁定说明", "Pinned Manifest &amp; Compatibility"),
                    ],
                    [
                        [
                            (f"<strong>iOS / iPadOS &amp; Mac Catalyst</strong> {role('apple', 'Xcode', 'Xcode')}", f"<strong>iOS / iPadOS &amp; Mac Catalyst</strong> {role('apple', 'Xcode', 'Xcode')}"),
                            ("macOS + 完整 Xcode（Deployment Target iOS 17.0+；工程目标编译为 <strong>Swift 5.0 语言模式</strong>）", "macOS + full Xcode (iOS 17.0+ deployment target; target built in <strong>Swift 5.0 language mode</strong>)"),
                            ("支持 <code>generic/platform=iOS Simulator</code> 与 <code>generic/platform=macOS,variant=Mac Catalyst</code>；<code>NavPlanner/Resources/Database/.gitkeep</code> 允许无私有库 Debug 启动", "Supports iOS Simulator &amp; Mac Catalyst; <code>Database/.gitkeep</code> enables database-less Debug startup"),
                        ],
                        [
                            (f"<strong>Local Web 源码编译与单测</strong> {role('web', 'SwiftPM', 'SwiftPM')}", f"<strong>Local Web Source Build &amp; Tests</strong> {role('web', 'SwiftPM', 'SwiftPM')}"),
                            ("macOS 14+ / Linux / Windows x86_64，需 <strong>Swift 6.1+</strong> 工具链（Windows 另需 vcpkg SQLite）与 <code>curl</code>", "macOS 14+ / Linux / Windows x86_64 with <strong>Swift 6.1+</strong> toolchain (plus vcpkg SQLite on Windows) &amp; <code>curl</code>"),
                            ("<code>Package.swift</code> 声明 <code>swift-tools-version: 5.10</code>，搭配锁定文件 <code>Package.resolved</code>（Hummingbird <code>2.22.0</code>、SwiftNIO <code>2.101.3</code>），构建务必传 <code>--force-resolved-versions</code>", "<code>Package.swift</code> declares <code>swift-tools-version: 5.10</code> with pinned <code>Package.resolved</code> (Hummingbird <code>2.22.0</code>, SwiftNIO <code>2.101.3</code>); always pass <code>--force-resolved-versions</code>"),
                        ],
                        [
                            ("<strong>前端检查、文档站、浏览器回归与容器审计</strong>", "<strong>JS Lint, Docs Portal, Playwright &amp; Docker Audit</strong>"),
                            ("Node.js（<code>node --check</code>）、Python 3（<code>Tools/Docs/build_docs.py</code> &amp; <code>audit_docs.py</code>）、Playwright + Chromium/Edge（无头回归）、Docker Engine + Compose v2（<code>--docker-smoke</code>）", "Node.js (<code>node --check</code>), Python 3 (<code>Tools/Docs/build_docs.py</code> &amp; <code>audit_docs.py</code>), Playwright + Chromium/Edge (headless suites), Docker Engine + Compose v2 (<code>--docker-smoke</code>)"),
                            ("修改前端 JS 后必须重跑全部第一方 <code>node --check</code>、递增 <code>map.html</code> 的 <code>navplanner-resource-version</code> 防止旧资源缓存并核对 <code>shared/translations.js</code> 双语键；增删核心文件须同步更新 <code>Tools/LocalWeb/audit_web_release.sh</code> 的 <code>required_files</code>；修改 <code>Tools/Docs/</code> 或 <code>docs/</code> 后重跑 <code>build_docs.py</code> + <code>audit_docs.py</code>（改动 <code>fig-01</code> 时同步重渲 README WebP）", "Re-run <code>node --check</code> on all first-party JS, bump <code>navplanner-resource-version</code> in <code>map.html</code> on UI updates, and verify <code>translations.js</code> key parity; update <code>required_files</code> in <code>audit_web_release.sh</code> when core assets change; rebuild &amp; audit <code>docs/</code> via <code>build_docs.py</code> + <code>audit_docs.py</code> (and re-render README WebPs if <code>fig-01</code> changes)"),
                        ],
                    ],
                ),
                h3_bi("飞行记录本的构建边界", "Flight Log build boundaries"),
                p_bi(
                    '保持 <code>NavPlanner</code> 主 Scheme。<code>Core/FlightLog/</code> 的数据模型、分析、存储、服务、文件交换与 ZIP 归档同时编入 Apple App 和 SwiftPM 核心，不依赖 Core Location。<code>App/FlightLogController.swift</code> 负责 Apple 端调度。iPhone / iPad 使用 <code>FlightLogLocationSource</code>；Mac Catalyst 不创建定位源，Local Web 仅暴露<a href="architecture.html#sec-04">记录库接口</a>。',
                    'Keep the <code>NavPlanner</code> scheme. The models, analysis, storage, service, file exchange and ZIP archive in <code>Core/FlightLog/</code> build into the Apple app and SwiftPM core without Core Location. <code>App/FlightLogController.swift</code> coordinates the Apple host. iPhone/iPad use <code>FlightLogLocationSource</code>; Catalyst creates no location source and Local Web exposes only <a href="architecture.html#sec-04">library endpoints</a>.',
                ),
                p_bi(
                    "iOS / iPadOS 在 <code>Support/FlightLog-Info.plist</code> 注册 GPX、KML 和归档文档类型，声明使用期间定位、可选始终允许定位、临时精确定位与可选运动权限；用途说明提供中英文。后台模式为 <code>location</code>。记录库及 WAL、SHM 伴生文件使用 <code>completeUntilFirstUserAuthentication</code>，不保证系统持续交付位置。",
                    "The iOS/iPadOS host uses <code>Support/FlightLog-Info.plist</code> for GPX, KML and archive types, When In Use, optional Always, temporary precise location and optional motion access. Purpose strings are bilingual. The <code>location</code> background mode and <code>completeUntilFirstUserAuthentication</code> on SQLite, WAL and SHM support locked recording but do not guarantee continuous updates.",
                ),
                p_bi(
                    "只有 iOS / iPadOS 嵌入 <code>FlightLog.appex</code>。主应用与扩展共享 <code>FlightLogAttributes.swift</code> 和 <code>FlightLogIntents.swift</code>，通过 <code>NSSupportsLiveActivities</code> 与 <code>NSSupportsLiveActivitiesFrequentUpdates</code> 声明实时活动能力；实际刷新由系统调度。扩展显示状态、发出标记与暂停/继续操作，采集与写入留在主应用。主进程启动时注册指令依赖，不等待 SwiftUI 界面初始化。继续动作等待应用进入前台（最多约 4 秒），同样可打开并尝试继续中断恢复的记录。常规模拟器构建不初始化实时活动，仅显式启动参数 <code>-FlightLogSimulatorActivities</code> 可开启渲染。",
                    "Only iOS/iPadOS embeds <code>FlightLog.appex</code>. The host and widget share <code>FlightLogAttributes.swift</code> and <code>FlightLogIntents.swift</code>. The live activity support and frequent update flags request, but do not guarantee, system refreshes. The widget displays state and sends mark, pause and resume intents; capture and writes stay in the host app. The host registers the intent dependency at process startup, before SwiftUI creates a view. Resume waits up to about four seconds for activation and can open and resume an interrupted log. Simulator runs skip Live Activities unless explicitly launched with <code>-FlightLogSimulatorActivities</code>.",
                ),
                p_bi(
                    "默认使用 <code>CLLocationManager</code> 的 <code>.airborne</code> 连续更新（无距离过滤、关闭自动暂停），录制期间在 iOS 17+ 持有前台发起的 <code>CLBackgroundActivitySession</code>，支持 <code>auto / max / best</code> 三档精度策略（<code>max</code> 持续请求 <code>kCLLocationAccuracyBestForNavigation</code> 并在 <code>critical</code> 热状态下保护降档）。仅 Debug 可通过启动参数 <code>-FlightLogLiveUpdates</code> 改用 <code>CLLocationUpdate.liveUpdates(.airborne)</code> 做对照，两条管线不会同时采集。前台状态刷新、实时活动更新、定位采样是三个不同的时间尺度。",
                    "The default <code>CLLocationManager</code> path requests continuous <code>.airborne</code> updates with no distance filter and automatic pausing disabled, holding a foreground-initiated <code>CLBackgroundActivitySession</code> on iOS 17+ and supporting <code>auto / max / best</code> accuracy policies (<code>max</code> sustains <code>kCLLocationAccuracyBestForNavigation</code> unless thermal state reaches <code>critical</code>). Debug builds can use <code>-FlightLogLiveUpdates</code> to compare <code>CLLocationUpdate.liveUpdates(.airborne)</code> instead. The two paths never sample in parallel. Foreground polling, Live Activity updates and location measurements run on separate clocks.",
                ),
                code_block(
                    """
# 公开克隆后即可运行（无需私有导航数据库）
swift test --force-resolved-versions
swift build --product simnav-local-web --force-resolved-versions

# Apple iOS Simulator 与 Mac Catalyst 命令行 Debug 编译（仅编译可禁用签名）
xcodebuild -project NavPlanner.xcodeproj -scheme NavPlanner -configuration Debug \\
  -destination 'generic/platform=iOS Simulator' \\
  -derivedDataPath /private/tmp/NavPlannerDerived CODE_SIGNING_ALLOWED=NO build

xcodebuild -project NavPlanner.xcodeproj -scheme NavPlanner -configuration Debug \\
  -destination 'generic/platform=macOS,variant=Mac Catalyst' \\
  -derivedDataPath /private/tmp/NavPlannerDerived CODE_SIGNING_ALLOWED=NO build
""",
                    lang="bash",
                    caption=("公开克隆零私有数据快速验证命令", "Zero-private-data quick verification after a fresh public clone"),
                ),
            ]),
        },
        {
            "id": "sec-02",
            "num": "02",
            "kicker_zh": "02 · 零身份泄漏的本机私有签名机制",
            "kicker_en": "02 · Zero-Leakage Local Code Signing",
            "title_zh": "setup_local_signing.sh 如何彻底隔离个人开发者身份",
            "title_en": "How setup_local_signing.sh Isolates Maintainer Identity",
            "body": "\n".join([
                inbrief(
                    "已签名二进制和 <code>project.pbxproj</code> 极易泄漏维护者 Team ID 与证书身份。SimNav 通过受跟踪的 <code>Config/CodeSigning.xcconfig</code> 可选加载（<code>#include?</code>）Git 忽略的 <code>Config/CodeSigning.local.xcconfig</code>，使 Xcode GUI 与命令行在本机顺畅签名，而公开仓库与无签名发布永远保持零身份污染。",
                    "Signed binaries and <code>project.pbxproj</code> easily leak Team IDs and certificate metadata. SimNav's tracked <code>Config/CodeSigning.xcconfig</code> optionally includes (<code>#include?</code>) the Git-ignored <code>Config/CodeSigning.local.xcconfig</code>, enabling seamless local Xcode runs while keeping Git history and public unsigned builds identity-free.",
                ),
                code_block(
                    """
# 自动读取本机有效 Apple Development 证书 subject OU 写入本地忽略配置（不打印身份值）
Tools/Signing/setup_local_signing.sh

# 若个人 Apple 账号无法注册公开 Bundle ID (com.mdxtom.simnavstudio)，仅在本机覆盖：
Tools/Signing/setup_local_signing.sh --bundle-id com.example.simnavstudio --force
""",
                    lang="bash",
                    caption=("本机真机运行前的私有签名初始化（生成文件已被 .gitignore 排除）", "Initialize local device signing before opening Xcode (output file is Git-ignored)"),
                ),
                interpret(
                    [
                        (
                            "凭据红线",
                            "Credential Rule",
                            "真实 Apple Development / Distribution / Developer ID 凭据只留在 Xcode 与本机钥匙串，绝不得写入受跟踪 xcconfig、示例文件 <code>Config/CodeSigning.local.xcconfig.example</code>、脚本或日志。",
                            "Real Apple Development, Distribution, and Developer ID credentials remain exclusively in Xcode and Keychain—never in tracked xcconfigs, <code>CodeSigning.local.xcconfig.example</code>, scripts, or logs.",
                        ),
                        (
                            "发布覆盖优先级",
                            "Release Override",
                            "公开封包脚本 <code>Tools/Release/build_public_release.sh</code> 在 <code>xcodebuild</code> 命令行以最高优先级显式传 <code>CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY= DEVELOPMENT_TEAM=</code>，确保绝不误继承本机私有配置。",
                            "<code>Tools/Release/build_public_release.sh</code> passes empty signing flags at highest CLI precedence (<code>CODE_SIGNING_ALLOWED=NO DEVELOPMENT_TEAM=</code>), guaranteeing local overrides can never bleed into public artifacts.",
                        ),
                        (
                            "Bundle ID 沙盒边界",
                            "Sandbox Boundary",
                            "当前 Bundle Identifier 为 <code>com.mdxtom.simnavstudio</code>。Apple 平台将其视为与历史旧标识独立的 App，旧沙盒数据不会自动迁移。",
                            "The active Bundle Identifier is <code>com.mdxtom.simnavstudio</code>; Apple treats it as distinct from legacy identifiers and does not migrate older sandbox data automatically.",
                        ),
                    ],
                    "本机签名运维守则",
                    "Local Signing Operational Rules",
                ),
            ]),
        },
        {
            "id": "sec-03",
            "num": "03",
            "kicker_zh": "03 · Local Web 开发启动、跨平台构建与运维",
            "kicker_en": "03 · Local Web Startup, Cross-Platform Builds & Operations",
            "title_zh": "run.sh、Windows 原生 SwiftNIO 与 Docker 容器运维",
            "title_en": "run.sh, Native Windows SwiftNIO & Docker Container Ops",
            "body": "\n".join([
                p_bi(
                    "<code>Tools/LocalWeb/run.sh</code> 可从任意工作目录直接编译并启动本机服务器（默认监听 <code>http://127.0.0.1:8010</code>），直接服务仓库内 <code>NavPlanner/Resources/Web/</code> 而不生成冗余 UI 副本。若省略 <code>--database</code>，开发检出中会自动探测 Git 忽略的 <code>database/e_dfd_PMDG_release.s3db</code> 并复制进独立 Local Web 数据根，绝不就地修改原始数据库。",
                    "<code>Tools/LocalWeb/run.sh</code> builds and starts the native localhost server from any directory (default <code>http://127.0.0.1:8010</code>), serving <code>NavPlanner/Resources/Web/</code> directly without duplicating UI files. When <code>--database</code> is omitted, it detects the Git-ignored <code>database/e_dfd_PMDG_release.s3db</code> and copies it into the isolated Local Web data root without modifying the source file.",
                ),
                code_block(
                    """
# 1) macOS / Linux 开发启动（自定义写 Token 优先经环境变量传入）
SIMNAV_WRITE_TOKEN=devtoken0123456789abcdef Tools/LocalWeb/run.sh \\
  --port 8010 --data-dir /tmp/simnav-dev-data --no-open

# 2) 强制在 macOS/Linux 上验证便携式 SwiftNIO 传输层
SIMNAV_HTTP_TRANSPORT=nio Tools/LocalWeb/run.sh --no-open

# 3) Windows x86_64 本机构建并 Smoke 原生 SwiftNIO .exe + SQLite/Swift DLL
Tools/LocalWeb/build_windows_native.ps1 -OutputDirectory C:\\Temp\\SimNavLocalWeb-windows-x86_64
""",
                    lang="bash",
                    caption=("Local Web 开发启动、SwiftNIO 切换与 Windows 原生构建入口", "Local Web launch, SwiftNIO transport override, and Windows native build"),
                ),
                method_pair([
                    (
                        "三端发布启动器",
                        "Release Launchers",
                        "发行包解压目录 <code>SimNav-Studio-&lt;ver&gt;-web/</code> 内置三套启停脚本：macOS <code>run-macos.command</code>（优先原生通用二进制，Docker 兜底）、Windows <code>run-windows.ps1</code>（优先随包 SwiftNIO <code>simnav-local-web.exe</code> 与 DLL，无须 Swift/WSL，缺失时回退 Docker Desktop）、Linux <code>./run-linux.sh</code>（在固定镜像中编译运行原生 Swift）。",
                        "Extracted release root <code>SimNav-Studio-&lt;ver&gt;-web/</code> ships three launcher pairs: macOS <code>run-macos.command</code> (universal native binary preferred), Windows <code>run-windows.ps1</code> (bundled SwiftNIO <code>.exe</code> + DLLs preferred without Swift/WSL; Docker Desktop fallback), and Linux <code>./run-linux.sh</code> (pinned Docker Swift build).",
                    ),
                    (
                        "安全停止与无损升级",
                        "Safe Stop &amp; Upgrade",
                        "原生启动器按端口记录 PID，对应 <code>stop-*</code> 脚本会先校验进程可执行文件路径再停止；Docker <code>stop-*</code> 严格保留命名卷 <code>simnav-studio-web-data</code>。升级时只需替换为新版已审计目录并重新运行启动器，绝不可将旧目录 <code>app/</code> 拷入新包；用户已导入数据库在进程/容器重启及升级后继续生效。",
                        "Native launchers track per-port PIDs and <code>stop-*</code> scripts verify executable paths before terminating; Docker stop scripts preserve the named volume <code>simnav-studio-web-data</code>. Upgrade by replacing the package folder and relaunching—never copy old <code>app/</code> trees forward.",
                    ),
                ]),
            ]),
        },
        {
            "id": "sec-04",
            "num": "04",
            "kicker_zh": "04 · PMDG SQLite 自定义导航库契约与合成测试库",
            "kicker_en": "04 · PMDG SQLite Schema Contract & Synthetic Fixtures",
            "title_zh": "导入校验的必需核心表、可选增强表与 Synthetic.sql",
            "title_en": "Mandatory Core Tables, Optional Tables & Synthetic.sql",
            "body": "\n".join([
                p_bi(
                    "SimNav Studio 推荐直接使用 PMDG 导航数据库 <code>e_dfd_PMDG.s3db</code> 或基于其结构自定义。文件扩展名（<code>.s3db / .sqlite / .sqlite3 / .db</code>）仅作文件选择器过滤；导入时 <code>LocalDataStore.swift</code> 会将文件复制到沙盒/独立数据根的暂存文件，校验 <code>PRAGMA quick_check</code>、<code>tbl_header</code> 周期信息以及必需核心表与关键字段后以<strong>只读模式</strong>启用。不支持直接转换 CSV、JSON、原始 ARINC 424 文本或加密库。",
                    "SimNav Studio expects a valid <strong>SQLite 3</strong> database matching the PMDG navigation schema (e.g. <code>e_dfd_PMDG.s3db</code>). Extensions filter the picker only; on import <code>LocalDataStore.swift</code> copies the file to staging, enforces <code>PRAGMA quick_check</code>, <code>tbl_header</code> metadata, and mandatory core tables/columns, then mounts it strictly <strong>read-only</strong>.",
                ),
                table(
                    [
                        ("数据范围", "Data Domain"),
                        ("表名与核心字段", "Table &amp; Principal Columns"),
                        ("导入门禁级别", "Import Gate"),
                    ],
                    [
                        [("周期元数据", "Cycle Metadata"), ("<code>tbl_header</code>（<code>current_airac</code>、<code>revision</code>；一行 header）", "<code>tbl_header</code> (<code>current_airac</code>, <code>revision</code>; one header row)"), (role("security", "必需 · 缺即拒", "Required · Reject"), role("security", "Required · Reject", "Required · Reject"))],
                        [("机场", "Airports"), ("<code>tbl_airports</code>（<code>airport_identifier</code>、<code>iata_ata_designator</code>、<code>airport_name</code>、<code>airport_ref_latitude</code>、<code>airport_ref_longitude</code>）", "<code>tbl_airports</code> (<code>airport_identifier</code>, <code>iata_ata_designator</code>, <code>airport_name</code>, <code>airport_ref_latitude</code>, <code>airport_ref_longitude</code>)"), (role("security", "必需 · 缺即拒", "Required · Reject"), role("security", "Required · Reject", "Required · Reject"))],
                        [("跑道", "Runways"), ("<code>tbl_runways</code>（<code>airport_identifier</code>、<code>runway_identifier</code>、入口坐标、方位与尺寸；长度按英尺解释）", "<code>tbl_runways</code> (<code>airport_identifier</code>, <code>runway_identifier</code>, threshold coords, bearing, dimensions in feet)"), (role("security", "必需 · 缺即拒", "Required · Reject"), role("security", "Required · Reject", "Required · Reject"))],
                        [("航路与航路点", "Airways &amp; Fixes"), ("<code>tbl_enroute_waypoints</code>（<code>waypoint_identifier/latitude/longitude</code>）、<code>tbl_enroute_airways</code>（<code>route_identifier</code>、<code>seqno</code>、坐标、<code>direction_restriction</code> 等）", "<code>tbl_enroute_waypoints</code> &amp; <code>tbl_enroute_airways</code> (<code>route_identifier</code>, <code>seqno</code>, coords, <code>direction_restriction</code>)"), (role("security", "必需 · 缺即拒", "Required · Reject"), role("security", "Required · Reject", "Required · Reject"))],
                        [("通信与导航台", "Comms &amp; Navaids"), ("<code>tbl_airport_communication</code>、<code>tbl_terminal_waypoints</code>、<code>tbl_vhfnavaids</code>、<code>tbl_enroute_ndbnavaids</code>、<code>tbl_terminal_ndbnavaids</code>", "<code>tbl_airport_communication</code>, <code>tbl_terminal_waypoints</code>, <code>tbl_vhfnavaids</code>, <code>tbl_enroute_ndbnavaids</code>, <code>tbl_terminal_ndbnavaids</code>"), (role("core", "可选 · 缺则降级", "Optional · Graceful"), role("core", "Optional · Graceful", "Optional · Graceful"))],
                        [("终端程序与 ILS", "Procedures &amp; ILS"), ("<code>tbl_sids</code>、<code>tbl_stars</code>、<code>tbl_iaps</code>（含 <code>route_type</code>、<code>seqno</code>、path termination、圆弧/高度/速度字段）、<code>tbl_localizers_glideslopes</code>", "<code>tbl_sids</code>, <code>tbl_stars</code>, <code>tbl_iaps</code> (<code>route_type</code>, <code>seqno</code>, path termination, arc/alt/speed), <code>tbl_localizers_glideslopes</code>"), (role("core", "可选 · 缺则降级", "Optional · Graceful"), role("core", "Optional · Graceful", "Optional · Graceful"))],
                    ],
                    note=(
                        "标识符应为大写 ICAO/PMDG 规范值，经纬度为 WGS-84 十进制度，seqno 必须按飞行路径顺序递增；允许新增自定义表与索引，但不得重命名被查询的表或字段。",
                        "Identifiers must use uppercase ICAO/PMDG values, coordinates in WGS-84 decimal degrees, and seqno ordered along flight path. Extra tables/indexes are allowed, but queried table/column names must remain unchanged.",
                    ),
                ),
                code_block(
                    """
# 导入自定义数据库前的基础完整性与结构预检
sqlite3 -readonly custom.s3db "PRAGMA quick_check;"
sqlite3 -readonly custom.s3db "SELECT current_airac, revision FROM tbl_header LIMIT 1;"
sqlite3 -readonly custom.s3db "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name;"

# 使用仓库内置合成样本库（仅虚构机场与跨日界线航路，严禁作正式发行输入）测试 Web 封包审计
work=$(mktemp -d)
sqlite3 "$work/ci.sqlite" < LocalWeb/Tests/SimNavCoreTests/Fixtures/Synthetic.sql
Tools/LocalWeb/package_web_release.sh --database "$work/ci.sqlite" --output "$work/web"
Tools/LocalWeb/audit_web_release.sh "$work/web" --expected-database "$work/ci.sqlite"
""",
                    lang="bash",
                    caption=("SQLite 预检命令与 Synthetic.sql 无私有库打包审计流水线", "SQLite pre-import check and Synthetic.sql private-data-free Web audit"),
                ),
            ]),
        },
        {
            "id": "sec-05",
            "num": "05",
            "kicker_zh": "05 · 第三方 Vendor 与历史本地补丁台账",
            "kicker_en": "05 · Vendored Dependencies & Local Patch Inventory",
            "title_zh": "零 CDN 内置前端库 SHA-256 指纹、MapLibre WebP 补丁与离线字体",
            "title_en": "Zero-CDN Vendor SHA-256 Registry, MapLibre WebP Guard & Offline Fonts",
            "body": "\n".join([
                p_bi(
                    "SimNav Studio 将所有地图前端库直接打包于 <code>NavPlanner/Resources/Web/vendor/</code>，启动零外部 CDN 请求：包含 <strong>Leaflet 1.9.4</strong>、<strong>MapLibre GL JS 5.11.0</strong>、<strong>maplibre-contour</strong> 与 <strong>PMTiles</strong>。升级 MapLibre 时复核当前 source-cache 迁移、离线本地字体和 WKWebView WebP 探测保护；所有打包文件均由实际字节 SHA-256 锚定。",
                    "All frontend map libraries are vendored under <code>NavPlanner/Resources/Web/vendor/</code> with zero runtime CDN calls: <strong>Leaflet 1.9.4</strong>, <strong>MapLibre GL JS 5.11.0</strong>, <strong>maplibre-contour</strong>, and <strong>PMTiles</strong>. MapLibre upgrades re-verify the source-cache refactor, offline local fonts, and WKWebView WebP guard; every artifact is anchored by its exact SHA-256.",
                ),
                callout(
                    "note",
                    "重要历史本地补丁：vendor/maplibre-gl/maplibre-gl.js",
                    "Critical Local Patch: vendor/maplibre-gl/maplibre-gl.js",
                    "当前随库携带的 MapLibre GL JS 5.11.0 在上游字节上保留 WKWebView WebP 探测保护：在 <code>getImage</code> 初始化前置位内部标记（<code>\"undefined\"!=typeof document&amp;&amp;(_=!0)</code>），跳过启动内联 <code>data:image/webp</code> 探测，避免自定义 <code>navplanner://</code> 协议下的 ImageIO 探测错误。此版本还允许无 <code>glyphs</code> 的 style 使用本地系统字体；离线矢量只指定 <code>sans-serif</code> fallback，绝不附带远程 glyph endpoint。运行时 JS 不保留上游 <code>.map</code> 引用。<strong>MapLibre 升级需复核字体标签、该探测保护、camera sync 和离线首次切换，并刷新 SHA-256。</strong>",
                    "The vendored MapLibre GL JS 5.11.0 retains the WKWebView WebP probe guard: it sets the internal flag before <code>getImage</code> initializes (<code>\"undefined\"!=typeof document&amp;&amp;(_=!0)</code>), skipping inline <code>data:image/webp</code> startup detection that is noisy under the custom <code>navplanner://</code> scheme. This version also supports local system fonts when a style omits <code>glyphs</code>; offline vector styles use only the <code>sans-serif</code> fallback and contain no remote glyph endpoint. The shipped JS has no upstream source-map reference. <strong>Re-verify local labels, the probe guard, camera sync and first offline style activation on upgrades, then refresh SHA-256.</strong>",
                ),
                table(
                    [
                        ("<code>NavPlanner/Resources/Web/vendor/</code> 相对路径", "Relative Path under <code>vendor/</code>"),
                        ("SHA-256 指纹", "SHA-256 Digest"),
                    ],
                    [
                        [("<code>leaflet/images/marker-icon-2x.png</code>", "<code>leaflet/images/marker-icon-2x.png</code>"), ("<code>00179c4c1ee830d3a108412ae0d294f55776cfeb085c60129a39aa6fc4ae2528</code>", "<code>00179c4c1ee830d3a108412ae0d294f55776cfeb085c60129a39aa6fc4ae2528</code>")],
                        [("<code>leaflet/images/marker-icon.png</code>", "<code>leaflet/images/marker-icon.png</code>"), ("<code>574c3a5cca85f4114085b6841596d62f00d7c892c7b03f28cbfa301deb1dc437</code>", "<code>574c3a5cca85f4114085b6841596d62f00d7c892c7b03f28cbfa301deb1dc437</code>")],
                        [("<code>leaflet/images/marker-shadow.png</code>", "<code>leaflet/images/marker-shadow.png</code>"), ("<code>264f5c640339f042dd729062cfc04c17f8ea0f29882b538e3848ed8f10edb4da</code>", "<code>264f5c640339f042dd729062cfc04c17f8ea0f29882b538e3848ed8f10edb4da</code>")],
                        [("<code>leaflet/leaflet.css</code>", "<code>leaflet/leaflet.css</code>"), ("<code>337bfca5cabd03b39815b2700febe2b3b7edf55921c59cd49f88ecb328212303</code>", "<code>337bfca5cabd03b39815b2700febe2b3b7edf55921c59cd49f88ecb328212303</code>")],
                        [("<code>leaflet/leaflet.js</code>", "<code>leaflet/leaflet.js</code>"), ("<code>dc71f8a6880bc3ca1bd9fa8dc5f1af48c702dc510b0a78240a07c5feed7ce935</code>", "<code>dc71f8a6880bc3ca1bd9fa8dc5f1af48c702dc510b0a78240a07c5feed7ce935</code>")],
                        [("<code>maplibre-contour/index.min.js</code>", "<code>maplibre-contour/index.min.js</code>"), ("<code>3aefa03f39326ad81b1809dce540dc8f50f5f2b84921dbc24da1d531b7ecf638</code>", "<code>3aefa03f39326ad81b1809dce540dc8f50f5f2b84921dbc24da1d531b7ecf638</code>")],
                        [("<code>maplibre-gl/maplibre-gl.css</code>", "<code>maplibre-gl/maplibre-gl.css</code>"), ("<code>1dae8925ee5906e442f0fd7028dded2884381b9acd7a780e5270025e09fc7c5e</code>", "<code>1dae8925ee5906e442f0fd7028dded2884381b9acd7a780e5270025e09fc7c5e</code>")],
                        [("<code>maplibre-gl/maplibre-gl.js</code>（5.11.0，本地 WebP 补丁）", "<code>maplibre-gl/maplibre-gl.js</code> (5.11.0, local WebP guard)"), ("<code>44a4894b9e238439eeb144da8fb78ee5a23c34bba63861d5483c4d9889853f0a</code>", "<code>44a4894b9e238439eeb144da8fb78ee5a23c34bba63861d5483c4d9889853f0a</code>")],
                        [("<code>pmtiles/pmtiles.js</code>", "<code>pmtiles/pmtiles.js</code>"), ("<code>367c19f8936d1d6c1b1820b0dee053f793fc29277655c3e471f5ed4d37b5f045</code>", "<code>367c19f8936d1d6c1b1820b0dee053f793fc29277655c3e471f5ed4d37b5f045</code>")],
                    ],
                    cls="numbers",
                ),
            ]),
        },
    ],
}
