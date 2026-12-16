# Development / 开发入口

先读 [模块边界](architecture.md) 与 [验证矩阵](validation.md)。保留工程、scheme、可执行文件与旧数据目录名 `NavPlanner`。没有第二个 Web 开发树。

## 公开克隆

使用完整 Xcode（工程目标采用 Swift 5.0 语言模式）、**Swift 6.1+** 工具链与项目的 SwiftPM 锁文件（`Package.swift` 声明 `swift-tools-version: 5.10`）。`NavPlanner/Resources/Database/.gitkeep` 允许没有私有库的 Debug 构建；此时可从设置导入数据库，或先运行不需要私有数据的单测。App 与 Local Web 均支持导入/导出主流模拟器航路与方案包（`.pln`、`.fms`、`.rte`、`.gpx`、`.geojson`、`.simnav`），FR24 轨迹在 App 端支持 GPX、浏览器端另支持 CSV 和 KML。导库会校验完整性、周期和必需核心表及关键字段（缺失核心表或字段将直接拒绝导入）；缺少可选导航台、程序或 ILS 表时，仅相应数据不可用。`NavPlanner/App/SimNavShortcuts.swift` 仅在 Apple 平台通过 `#if canImport(AppIntents)` 编入；`TelemetryService.swift` 的本机回环（`127.0.0.1`）UDP 监听默认关闭，macOS/Linux 使用纯 POSIX Socket，Windows 安全回退至带 `X-SimNav-Token` 的 `POST /api/telemetry/update` HTTP 推流。

```bash
swift test --force-resolved-versions
swift build --product simnav-local-web --force-resolved-versions
# 自定义写 Token 优先通过环境变量传入（避免 CLI 参数暴露到进程列表）
# SIMNAV_WRITE_TOKEN=... Tools/LocalWeb/run.sh
Tools/LocalWeb/run.sh
```

Apple 目标分别使用 `generic/platform=iOS Simulator` 和 `generic/platform=macOS,variant=Mac Catalyst`。仅编译时可指定 `CODE_SIGNING_ALLOWED=NO`；实际运行按 [README](../README.md) 配置本地签名。请勿添加原生 AppKit 目标来替代 Catalyst。Local Web 只在本机访问。Docker 版依赖容器引擎；FR24 浏览器增强不可用时，离线资料和本地服务仍可用。

## 私有数据与测试数据

- 开发库：`NavPlanner/Resources/Database/navdata.sqlite`，也可在运行后导入。首次使用和用户选择分别由各运行环境保存，后者优先。不要修改原始数据库或用户的活动标记来运行回归。
- 可再生样本：`LocalWeb/Tests/SimNavCoreTests/Fixtures/Synthetic.sql`。只有虚构机场和一段跨日期线航路，不可用作正式发行数据。以下命令的目录必须是新建的；审计需要 Docker Compose，`--docker-smoke` 还需要可运行的 Docker 引擎。

```bash
work=$(mktemp -d)
sqlite3 "$work/ci.sqlite" < LocalWeb/Tests/SimNavCoreTests/Fixtures/Synthetic.sql
Tools/LocalWeb/package_web_release.sh --database "$work/ci.sqlite" --output "$work/web"
Tools/LocalWeb/audit_web_release.sh "$work/web" --expected-database "$work/ci.sqlite"
```

- 私有完整检查按 [验证矩阵](validation.md) 选择准确的数据版本（如 `SIMNAV_REQUIRE_FULL_DATABASE=1 swift test --force-resolved-versions`、`Tools/Parity/workbench.mjs` 与 `SIMNAV_VECTOR=1` 矢量回归），不能用新周期覆盖旧的行为预期。发布步骤只见 [Tools/Release](../Tools/Release/README.md)，不得把合成库、用户导入或开发库作为正式输入。
- 版本与 Build 从 Xcode 配置读取，Web 资源标识由 `map.html` 的 `navplanner-resource-version`（当前源码树为 v122）给出。既有工件以自身 manifest、数据库指纹及校验清单为准，不代表当前代码。源码审计、历史归档核验和生成新版本是三个不同操作。
- 修改前端 JS（含新增 `NavPlanner/Resources/Web/shared/route-exchange.js`）后应执行全量第一方 `node --check`，并保证 `shared/translations.js` 中英键一致；修改 `NavPlanner/Core/` 或 `NavPlanner/Resources/Web/` 核心清单文件时须同步更新 `Tools/LocalWeb/audit_web_release.sh` 的 `required_files`。
