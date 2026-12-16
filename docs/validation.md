# Validation / 验证矩阵

SwiftPM 测试与 Local Web 原生构建需要 **Swift 6.1+** 工具链（搭配仓库锁定文件 `Package.resolved`）。

| 层级 | 入口 | 检查范围 |
|---|---|---|
| 公开 SwiftPM | `swift test --force-resolved-versions` | `LocalWeb/Tests/SimNavCoreTests`（含 `PackageBoundaryTests`、`PerformanceRemediationTests`、`ResourceLifecycleTests`、`AuditRemediationRegressionTests`）的合成库、离线包（含矢量 `vector_layers`/`vector_schema`）、路由（含 `avoid_fixes` 与经纬度自定义航点）、`TelemetryService` 遥测、队列与快照；`SimNavLocalWebTests`（含跨平台 `NIOLocalWebServerTests` 与 `LocalWebRequestProcessorTests`）的 Keep-Alive 流水线、并发隔离、Range 流式传输、新路由安全门禁（只读 GET `/api/weather/metar`・`/api/simbrief/ofp`・`/api/telemetry/state`，POST+CSRF `/api/telemetry/config`・`/api/telemetry/update`）与启动。缺少私有数据时仅跳过依赖真实周期的测试；宿主浏览器探针也需要对应运行环境。 |
| 完整轨迹 | `SIMNAV_REQUIRE_FULL_DATABASE=1 swift test --force-resolved-versions` | 使用 2608/1（SHA-256 `11e6d7d0d7796808d7804205496269ac6b088dc36cfdbf1e97cbc4d118c505bf`）对比四份完整拟合 JSON，冷、热结果一致。缺库直接失败。 |
| 历史行为 | `python3 Tools/Parity/run_all_parity.py` | 2603/n3（SHA-256 `f08e04591a5b78c16b7808aed1ee257922de86e1c02ba6909d1878dd7c935932`），航路 22、轨迹 10、程序 6。显式 `NAVPLANNER_PARITY_DATABASE` 指向错库时拒绝执行。不自动重写预期。 |
| 图形交互 | `Tools/Parity/map_interaction.mjs` | 使用真实导航数据和受控命中/等待瓦片，测放大、缩小、反向、同帧输入、按住、松手、地图/界面各档。 |
| 叠加层绘制 | `Tools/Parity/map_rendering.mjs` | 使用 2608/1，测密集区拖动反向接滚轮、点按与键盘命中、开关、规划航路、STAR 及 5,000 点合成轨迹。另测 DPR 3 的北京两级视图、法兰克福密集区、原生暗色图与慕尼黑程序卡片。 |
| 工作台端到端 | `Tools/Parity/workbench.mjs` | 验证五页联动（计划、机场、计算、查询、设置）、无库启动、手输航路、自动规划、CA1519 手动历史、天气换源与故障恢复、跨日期线及缓存清理流程；v122 拓展功能同步核验航路格式导入/导出（`.pln`/`.fms`/`.rte`/`.gpx`/`.geojson`/`.simnav`）、绕飞排除与自定义坐标点、ALTN/ETOPS/CI/阶梯爬升/自定义性能包、±50 NM 走廊框选、METAR/SimBrief 断网降级及离线演示跟飞。 |
| 矢量底图联动 | `SIMNAV_VECTOR=1` 配合 `map_rendering.mjs` | 在隔离数据根中启用覆盖慕尼黑（48.32, 11.78，地图 z9）的离线矢量包，浏览器须支持 WebGL。实拖期间从 GL `render` 事件检查中心和缩放连续变化、松手后与 Leaflet 的级差为 1，再点选航点；另复核 Protomaps v4 / OpenMapTiles 与在线 `Topo Vector` / `Aero` 开启 Dark Mode Map 时的原生暗色矢量渲染。默认回归不依赖矢量包。 |
| 平台 | Xcode Debug 与 [Web 工具](../Tools/LocalWeb/README.md) | iOS Simulator、Catalyst（含 `SimNavShortcuts` App Intents 回调与原生文本导出/文件选取桥接）、两套 HTTP 适配器及 `Tools/LocalWeb/audit_web_release.sh`（核验 `shared/route-exchange.js`、`TelemetryService.swift` 等完整发布清单），检查普通/后缀 Range、HEAD、416、断开、上传和重启。Windows 原生、Docker 容器和实体设备分别记录，不能相互代替。 |
| 归档 | `python3 Tools/Release/verify_archive.py releases/release-<version>` | 离线比对本版本的工件清单、ZIP 树哈希与解压后体积（`unpacked_size_bytes`）。新候选仍走严格的[正式审计](../Tools/Release/README.md)。 |

## 地图基准

用独立目录运行优化版本机服务，配备已安装的 Playwright 和 Chromium 系浏览器。`PLAYWRIGHT_PATH` 可指向本机 Playwright 包，`BROWSER_PATH` 可指向浏览器可执行文件。不在用户的日常数据目录运行回归。

```bash
swift build -c release --product simnav-local-web --force-resolved-versions
.build/release/simnav-local-web --web-root "$PWD/NavPlanner/Resources/Web" \
  --database "$PWD/database/e_dfd_PMDG_release.s3db" --data-dir "$(mktemp -d)" --port 8010
# 在另一个终端中：
SIMNAV_ORIGIN=http://127.0.0.1:8010 node Tools/Parity/map_interaction.mjs
SIMNAV_ORIGIN=http://127.0.0.1:8010 node Tools/Parity/map_rendering.mjs
SIMNAV_ORIGIN=http://127.0.0.1:8010 node Tools/Parity/workbench.mjs
```

在 1800×1100、DPR 1、z4 下，每帧发送一次 `deltaY=-24`，共 20 次，期望 z7.12；正反输入应能回到原位。记录输入耗时、帧间隔 P95、请求数和整图重置，单独检查中心与四周是否有有效像素、高清瓦片是否收敛。浏览器采样不是实体显示器帧率；受控响应也不是公网测速。对照 `window.navplannerPerformanceProbe.runHeldMapInteraction` 的标签、符号、徽标误差与形状，另做 WebKit 和触控设备回归。

绘制探针 `diagnostics/rendering.js` 可由 Apple Debug 启动配置 `navigationRendering: true` 调用。区分程序 `panBy`、经 Leaflet 的 DOM 拖动及浏览器鼠标输入。连续拖动时检查指针下地理点误差 < 1 px、未提前结束、Canvas 未露边，另记 `dataMissFrames`（当前数据边界暂未覆盖整个视野，不能用画布尺寸代替）。计时保留长帧，包含请求、换层、惯性及稳定后 350 ms。`map_interaction.mjs` 另测双指放大、保留一指续拖和按住不松时的高清收敛。

手机回归用 440×956、DPR 3、地图内部 430×546 CSS px，保留 Local Web 默认界面缩放。用 `getStartPositionOfChar` 与 `getScreenCTM` 读取各标签首字真实屏幕坐标，逐批核对字符总数；按锚点统计可见符号及文字，检查相交框、移位中心命中、AA129 三角与编号一致命中、暗图 SZY 触控详情、航路开关还原及 RW08R 十张进场卡片。在 EDDF 机场中心逐级测 z7–12，再缩回 z9，检查标签密度、字框和符号遮挡、终端点分级、七个跑道方向与 ILS 标识。实体 iPhone 另测默认 UI 比例、明暗切换、连续双指和松手后的同视口原像素截图；无头测试不能替代设备合成器、物理触摸或帧率验收。

脚本还会在 1366×1024、DPR 2 的触控环境分别从 z16、13、11、8、6 开始，在新图持续等待时直接缩小 3.12 级，检查中心和距四边 6% 的四点；再模拟双指开合与滚轮转拖动。测试点应在投影支持的纬度范围内。`inputRequests` 只计输入阶段，`requests` 含随后 16 帧，不是上游下载数。

功能样本包括 `ELKUR → ZSSS` 手输 `YQG`、`LGAV → EDDM` 的 RW08R STAR 总览与撤销、`ZBAA → ZULS` 自动规划、CA1519 手动历史、天气换源失败及恢复、清空后的 DEM 任务、跨日期线、重复地图名、故障恢复和无库启动。实际版本和机器性能须随每次结果记录。
