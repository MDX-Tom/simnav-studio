<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="Media/navplanner-hero-zh-Hans-dark.webp" />
  <source media="(prefers-color-scheme: light)" srcset="Media/navplanner-hero-zh-Hans.webp" />
  <img src="Media/navplanner-hero-zh-Hans.webp" alt="SimNav Studio 在 iPhone 与 iPad 上展示 LGAV 至 EDDM 航路及 STAR 选择" width="84%" />
</picture><br />

<p>
  <a href="https://github.com/MDX-Tom/simnav-studio/stargazers"><img src="https://img.shields.io/github/stars/MDX-Tom/simnav-studio?logo=github&label=Stars" alt="GitHub Stars" /></a>
  <img src="https://img.shields.io/badge/平台-iOS%20%7C%20macOS%20%7C%20Local%20Web-475569" alt="iOS、macOS 与 Local Web" />
  <img src="https://img.shields.io/badge/Swift-6.1%2B%20(SwiftPM%205.10%20%7C%20Xcode%205.0%20模式)-F05138?logo=swift&logoColor=white" alt="Swift 6.1+（SwiftPM 5.10，Xcode Swift 5.0 语言模式）" />
  <a href="https://github.com/MDX-Tom/simnav-studio/releases/tag/SimNav-Studio_1.0.0"><img src="https://img.shields.io/badge/正式版-v1.0.0-0F766E" alt="SimNav Studio v1.0.0 · Build 4" /></a>
</p>

<p>
  <a href="README.md"><img src="https://img.shields.io/badge/lang-English-2563EB.svg" alt="English" /></a>
  <a href="README.zh-CN.md"><img src="https://img.shields.io/badge/语言-简体中文-DC2626.svg" alt="简体中文" /></a>
</p>

<h1>SimNav Studio</h1>

<p><strong>Planning &amp; Navigation for Flight Simulation</strong></p>
<p>从航路规划到地图复盘，一站式、本地计算的模拟飞行工作台。</p>
<p>iPhone &amp; iPad App · macOS App · Local Web · 同一套本地优先核心</p>

<p>
  <a href="#documentation">技术文档</a> ·
  <a href="#overview">项目概览</a> ·
  <a href="#highlights">功能亮点</a> ·
  <a href="#showcase">界面展示</a> ·
  <a href="#workflows">核心工作流</a> ·
  <a href="#architecture">系统架构</a> ·
  <a href="#build-from-source">源码构建</a>
</p>

</div>

<!-- README_SYNC: README.md 与 README.zh-CN.md 必须保持结构同步；视觉素材须同时适配亮色与暗色主题。 -->

<a id="documentation"></a>

## 📖 [打开 SimNav Studio 技术文档总目录](docs/index.html)

SimNav Studio 内置零外部依赖、支持 **中文 / EN 一键切换** 与 **亮色 / 暗色原生联动** 的离线 HTML 技术手册（[`docs/`](docs/index.html)），内置 **8 幅交互式 PaperBanana 矢量原理图**（支持点击全屏缩放与节点源码路径高亮）。克隆仓库后在本地直接双击 [`docs/index.html`](docs/index.html) 即可打开（100% 兼容 `file://`，无需启动任何文档服务器）：

- **[文档门户总目录（`docs/index.html`）](docs/index.html)** — 首页导览、七册目录与 8 幅架构原理图预览廊
- **[七册全站合订本（`docs/reader.html`）](docs/reader.html)** — 单页连续阅读全部 37 节与 8 幅原理图，支持关键词实时筛选与浏览器 `Cmd+F`
- **[实时速查索引（`docs/reference.html`）](docs/reference.html)** — 一键检索 60 条核心路由与 `/healthz`、源码模块、PMDG SQLite 表契约、环境变量与 CLI 命令
- **按主题分册**：[01 产品全景](docs/overview.html) · [02 架构与安全](docs/architecture.html) · [03 地图与离线内核](docs/map-engine.html) · [04 航路与飞行计算](docs/planner-calc.html) · [05 跟飞、FR24 与生态](docs/ecosystem.html) · [06 开发与数据规范](docs/development.html) · [07 九层验证与发布](docs/validation-release.html)

<a id="overview"></a>

## 项目概览 ✈️

SimNav Studio 是一款本地优先的模拟飞行规划工作台，正式提供 **iPhone / iPad App**、**macOS App** 与运行在同一台电脑浏览器中的 **Local Web**。它把 **航路规划**、**机场与 Procedure 查看**、**FR24 轨迹下载、对照与拟合**、**离线地图**、**本地导航数据库**集中在同一个工作区中，在核心功能离线可用的基础上，串联从航线构思到地图复盘的完整流程。

Apple App 以 SwiftUI 构建外壳；Local Web 则从 localhost 直接提供完全相同的 `NavPlanner/Resources/Web/` 工作区。两种 transport 都调用同一个 Swift 规划与数据库 runtime，因此不需要维护第二套 UI 或业务后端。Apple 数据保存在 App 沙盒内，Local Web 使用独立数据根。

> [!NOTE]
> **[下载 SimNav Studio v1.0](https://github.com/MDX-Tom/simnav-studio/releases/tag/SimNav-Studio_1.0.0)**（1.0.0，Build 4） · 提供 iPhone / iPad 侧载包、Mac 通用安装映像和 Local Web 压缩包。三端使用相同的 AIRAC 2608 / 1 示例库和 `20261220-release-v132` 界面资源。首次启动默认使用航空矢量图；升级保留已选图源。安装前请核对 `SHA256SUMS.txt`。

| 正式平台 | 交付形式 | 当前源码状态 |
|---|---|---|
| **iOS / iPadOS App** | Universal App / release 未签名 IPA | 已支持 |
| **macOS App** | Universal Mac Catalyst App / ad-hoc DMG | 已支持 |
| **Local Web** | macOS、Windows、Linux 本机 localhost 浏览器 | 共用同一请求处理器与 Swift 核心；macOS/Linux 使用 Hummingbird；Windows 在包含经宿主 smoke 的原生 bundle 时使用 SwiftNIO adapter，否则使用 Docker Desktop fallback。 |

<p align="center">
  <strong>航线构思</strong> → <strong>自动规划</strong> → <strong>Procedure 选择</strong> → <strong>飞行剖面计算</strong> → <strong>地图复盘</strong>
</p>

> [!CAUTION]
> **规划功能仅限模拟飞行，飞行记录本仅用于个人记录与复盘。** SimNav Studio 不是认证航空软件，不得用于真实飞行计划、真实导航、签派放行、运行决策或任何安全关键航空活动。

<a id="highlights"></a>

## 功能亮点 ✨

|  | 能力 | 功能说明 |
|:--:|---|---|
| 🧭 | **本地航路规划与可视化编辑** | 构建并绘制航路，留空自动规划或用 `***` 规划片段，支持起降互换、备降场（`ALTN`）、航路点排序、经纬度自定义航点（如 `5030N/02000W`）、地图弹窗插入 / `DCT` / 绕飞排除，以及 ETOPS 60/120/180 覆盖圈。 |
| 📤 | **主流模拟器航路交换与 SimBrief** | 一键复制标准航路串；导入/导出 MSFS `.pln`、X-Plane `.fms`、PMDG `.rte`、GPX、GeoJSON 与 `.simnav` 工作空间方案包；支持可选 SimBrief Pilot ID 一键导入 OFP 及 Apple Shortcuts（App Intents）直达规划。 |
| 🛬 | **机场、Procedure 与实时气象** | 查看跑道、通信频率、`SID`、`STAR`、`APPROACH`（RF / AF 弧线、复飞段、等待航线几何），可选增强显示实时 METAR/TAF 与跑道顶风/侧风分量，断网静默降级。 |
| 🗺️ | **多图层工作区与实时跟飞** | 独立控制底图、航路、Procedure、FR24 轨迹、导航图层（支持五档密度和单向航路箭头）与 ETOPS 圈并支持撤销/重做；支持本机回环 `127.0.0.1` UDP（X-Plane `DATA` / JSON）、HTTP 推流或内置离线演示飞行，配顶部精简 HUD、品红尾迹、`gs/20` 3 分钟预测向量与共享沿航路 TOD 同步。 |
| 📐 | **飞行计算工作台** | 配置机型、重量、燃油、巡航、Cost Index（未改动失焦不覆写手调 Mach）、阶梯爬升建议、保留爬升/下降包线的阶梯高度覆盖、真实高空 OAT/ISA 温度、ALTN 备降油量、自洽一键补齐最低起飞油，以及可导入/导出的自定义 JSON 机型性能包。 |
| 📡 | **FR24 轨迹对照** | 先通过共享后端直接查询。只有 FR24 实际要求验证时，Apple/macOS Local Web 才打开 App 自有 WebKit 会话，Windows/Linux Local Web 才打开隔离的 Chromium 验证会话，完成后自动同步并关闭。无需填写官方 API，即可下载、绘制并拟合轨迹，Apple 文件选择器支持 GPX，Local Web 另支持 FR24 CSV/KML。 |
| 📓 | **[记录 · 飞行记录本](docs/ecosystem.html#sec-06)**（源码 `20261229-workbench-v150`，v1.0.0 不含此功能） | 在兼容的 iPhone / iPad 上实录，三端均可复盘。支持不中断记录的历史回看、补标、对照偏差、到访机场足迹和 `.simnavlog` 本地迁移。 |
| 💾 | **离线地图、暗色矢量与可选地形** | 导入 PMTiles（Protomaps v4 / OpenMapTiles）、MBTiles、SQLite 或旧版瓦片目录；也可按当前视野、手绘区域或 ±10/25/50/100 NM 航路走廊创建共享 OpenFreeMap 矢量包。可选 Terrarium DEM 用于本地地形阴影与计算剖面采样。 |
| 🗄️ | **本地导航数据库** | 导入 `.s3db`、`.sqlite`、`.sqlite3` 或 `.db`，切换数据库、删除未使用副本，并恢复内置数据库。 |

<a id="showcase"></a>

## 界面展示 🖥️

<table align="center" width="80%">
  <tr>
    <td align="center"><strong>亮色 · iPhone 18 Pro Max 竖屏</strong><br /><img alt="iPhone 亮色主题下预览按跑道筛选的 EDDM STAR 总览" src="Media/workflows/zh-Hans/day/02-procedure-iphone.webp" height="272" /></td>
    <td align="center"><strong>亮色 · iPad Pro 13 英寸横屏</strong><br /><img alt="iPad 亮色主题下预览按跑道筛选的 EDDM STAR 总览" src="Media/workflows/zh-Hans/day/02-procedure-ipad.webp" height="272" /></td>
  </tr>
  <tr>
    <td align="center"><strong>暗色 · iPhone 18 Pro Max 竖屏</strong><br /><img alt="iPhone 暗色主题下预览按跑道筛选的 EDDM STAR 总览" src="Media/workflows/zh-Hans/night/02-procedure-iphone.webp" height="272" /></td>
    <td align="center"><strong>暗色 · iPad Pro 13 英寸横屏</strong><br /><img alt="iPad 暗色主题下预览按跑道筛选的 EDDM STAR 总览" src="Media/workflows/zh-Hans/night/02-procedure-ipad.webp" height="272" /></td>
  </tr>
</table>

<p align="center"><sub>界面展示：EDDM RW08R STAR 程序预览页面</sub></p>

<a id="workflows"></a>

## 核心工作流 🧭

<details open>
<summary><strong>1 · 规划并绘制航路</strong></summary>

留空自动规划；整栏只填 `DCT` 表示起降场直飞。改动后，复制使用草稿，文件几何仍须重算。对照框只显示变化项，时间和油量为无风估算；取消保留上次有效计划。导入时若要替换未计算的输入，会先提示。地图上的撤销可同时找回草稿和上次绘制。

1. 打开 **计划** 页。
2. 输入起飞机场和到达机场（例如 `KLAX` 与 `KJFK`），可点击 `⇄` 一键互换起降，或按需填写可选备降场（`ALTN`）。
3. 选择起飞 / 到达跑道（在线获取 METAR 时会附带实时风分量提示），或保持自动选择。
4. 输入航路文本（支持 `5030N/02000W` 等经纬度自定义航点），留空自动规划整条航路，或在两个航点间输入 `***` 自动规划片段。
5. 点击 **计算并绘制**。随后可在地图点位弹窗直接点击 **+ 航路**、**DCT** 或 **绕飞**，或在可折叠 **航路点编辑器** 中微调点序、删除航点、添加自定义坐标与管理绕飞列表；在图层菜单可开启 **ETOPS 60 / 120 / 180 分钟** 覆盖圈。
6. 展开 **导入 / 导出与 SimBrief** 即可一键复制标准航路串、导入/导出 MSFS `.pln`、X-Plane `.fms`、PMDG `.rte`、GPX、GeoJSON 与 `.simnav` 方案包，或凭 SimBrief Pilot ID 一键导入 OFP（可选在线增强）。iOS/iPadOS/macOS 还支持通过 **Apple Shortcuts**（App Intents）快捷指令直接规划航线。

<table align="center" width="92%">
  <tr>
    <th align="center">iPhone</th>
    <th align="center">iPad/macOS</th>
  </tr>
  <tr>
    <td align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="Media/workflows/zh-Hans/night/01-plan-iphone.webp" /><source media="(prefers-color-scheme: light)" srcset="Media/workflows/zh-Hans/day/01-plan-iphone.webp" /><img alt="在 iPhone 上规划并绘制 LGAV 至 EDDM" src="Media/workflows/zh-Hans/day/01-plan-iphone.webp" height="313" /></picture></td>
    <td align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="Media/workflows/zh-Hans/night/01-plan-ipad.webp" /><source media="(prefers-color-scheme: light)" srcset="Media/workflows/zh-Hans/day/01-plan-ipad.webp" /><img alt="在 iPad 上规划并绘制 LGAV 至 EDDM" src="Media/workflows/zh-Hans/day/01-plan-ipad.webp" height="313" /></picture></td>
  </tr>
</table>

</details>

#

<details open>
<summary><strong>2 · 查看机场和 Procedure</strong></summary>

先看报文时间，再看风和气压。未知值显示为「—」。静风、可变风和缺少真风向时不推荐跑道；建议与已选跑道分别标注。

1. 生成航路后打开 **机场** 页，并在起飞、到达（如 EDDM）及可选 `ALTN` 备降场槽位间切换。
2. 查看顶部可选的实时 **METAR / TAF** 卡片（含 `VFR`/`MVFR`/`IFR`/`LIFR` 飞行类别徽标、风向风速、QNH、温度及可展开原始报文，断网静默降级）以及跑道顶风/侧风分量标签。
3. 点空槽位的搜索按钮可直接填写相应机场。起飞、到达场选择 `RW08R` 等跑道时，会同步修改计划并筛选程序；手动机场和备降场的跑道只用于预览。
4. 点击 **STAR** 标题在地图中预览全部匹配 STAR，或点击单个 Procedure 聚焦其路径，同步检查跑道资料、通信频率和完整程序几何。

<table align="center" width="92%">
  <tr>
    <th align="center">iPhone</th>
    <th align="center">iPad/macOS</th>
  </tr>
  <tr>
    <td align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="Media/workflows/zh-Hans/night/02-procedure-iphone.webp" /><source media="(prefers-color-scheme: light)" srcset="Media/workflows/zh-Hans/day/02-procedure-iphone.webp" /><img alt="在 iPhone 上选择 EDDM RW08R 并预览 STAR 总览" src="Media/workflows/zh-Hans/day/02-procedure-iphone.webp" height="313" /></picture></td>
    <td align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="Media/workflows/zh-Hans/night/02-procedure-ipad.webp" /><source media="(prefers-color-scheme: light)" srcset="Media/workflows/zh-Hans/day/02-procedure-ipad.webp" /><img alt="在 iPad 上选择 EDDM RW08R 并预览 STAR 总览" src="Media/workflows/zh-Hans/day/02-procedure-ipad.webp" height="313" /></picture></td>
  </tr>
</table>

</details>

#

<details open>
<summary><strong>3 · 计算飞行剖面与燃油</strong></summary>

先核对航程、时间、燃油和来源。情景比较可试算另一套高度和轮挡油，不改动当前输入。计划待计算时，原剖面只供参照，重算后再调整参数或补齐油量。切换图源或气象模型不会复用标成新来源的旧样本。

1. 先在 **计划** 页生成航路（可按需设置 `ALTN` 备降场），并选择所需 `SID`、`STAR` 或 `APPROACH`。
2. 打开 **计算** 页，选择飞机公司和具体机型（或导入/导出自定义 JSON 机型性能包），再调整 ZFW、携带燃油（支持一键 **补齐最低起飞油**）、巡航高度、巡航 Mach、**Cost Index (`CI`)**、下降率、气象数据源、重量单位和 QNH 单位。
3. 查看 SimBrief 风格航路剖面，包含相对航向风、真实高空 **OAT / ISA 偏差**、云、雨、地形、Procedure 高度限制、**阶梯爬升建议**、交互式 **阶梯高度分段覆盖**、QNH、缩放和平移控制；开启实时跟飞或离线演示飞行时，剖面同步显示飞机位置标记与距 TOD 剩余距离。
4. 检查地速 / 垂直速度剖面和燃油估算（设置备降场后按真实大圆距离计算 `ALTN` 航程油与时间）。

当前计算模型本地优先、可离线运行。在线气象（Open-Meteo 高空风温与 AviationWeather METAR/TAF）仅作为可选增强，不可用时自动降级为已保存的离线气象快照或本地 ISA 估算；Terrarium DEM 瓦片在离线缓存或联网可用时用于地形采样，否则降级为保守的本地地形估算。商业气象源授权仍不在当前项目范围内。

<table align="center" width="92%">
  <tr>
    <th align="center">iPhone</th>
    <th align="center">iPad/macOS</th>
  </tr>
  <tr>
    <td align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="Media/workflows/zh-Hans/night/03-calculate-iphone.webp" /><source media="(prefers-color-scheme: light)" srcset="Media/workflows/zh-Hans/day/03-calculate-iphone.webp" /><img alt="在 iPhone 上计算 LGAV 至 EDDM 飞行剖面" src="Media/workflows/zh-Hans/day/03-calculate-iphone.webp" height="313" /></picture></td>
    <td align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="Media/workflows/zh-Hans/night/03-calculate-ipad.webp" /><source media="(prefers-color-scheme: light)" srcset="Media/workflows/zh-Hans/day/03-calculate-ipad.webp" /><img alt="在 iPad 上计算 LGAV 至 EDDM 飞行剖面" src="Media/workflows/zh-Hans/day/03-calculate-ipad.webp" height="313" /></picture></td>
  </tr>
</table>

</details>

#

<details open>
<summary><strong>4 · FR24 轨迹：查询、下载、回放、拟合</strong></summary>

先确认是实际轨迹而非计划预览。结果保留查询时的起降点。多条 GPX 航迹可按编号选取，Local Web 也支持 KML，断段不连线。查询页可拟合至多 180,000 个有效点，支持跨日界线。拟合的是模拟航路，不代表实际放行航路。

1. 在计划页填写起飞机场和到达机场，再打开 **查询** 页。
2. 直接查询该航线最近最多 10 个航班，或手动搜索航班号 / flightId。Apple 与 Local Web 都会先通过同一 FR24 后端在后台尝试，无需填写官方 API。
   若 FR24 拒绝机场的首选 schedule code，共享后端会继续尝试对应的 IATA/ICAO 候选，并保留起飞或到达任一已成功的查询分支，而不是丢弃整条航线结果。
   手动航班号查询会直接读取 FR24 flight list，起降机场可以留空；选择记录并拟合时再按该记录的实际机场自动回填。
3. 只有 FR24 实际要求验证时，才手动打开 **FR24 验证页**并正常完成 FR24 / Cloudflare 验证。Apple 与 macOS Local Web 使用 App 自有 WebKit 会话，不启动 Edge、Chrome 或用户默认浏览器；Windows/Linux Local Web 才从实际环境选择私有 Chrome/Chromium/Edge 会话。Local Web 随后自动同步并关闭验证页；schedule、history 和 playback 继续由共享 Swift 后端处理，不再创建浏览器数据页。
4. 下载并绘制轨迹、导入 GPX（Local Web 还支持账户授权导出的 FR24 CSV/KML）、查看高度 / 速度剖面，或把当前轨迹拟合到本地航路引擎。

尚未起飞的航班会使用深灰色计划卡片显示。由于 FR24 此时还没有实际 playback，SimNav Studio 会明确提示这一限制，并可使用本地自动规划器以虚线绘制计划预览；虚线不是实际航迹或申报航路。预览不改变当前计划，无法确认任一机场时会提示缺失的代码，不会借用其他机场。

若已加载航班的实际起降机场与计划页不同，Query 会先确认两端机场，拟合成功后再更新计划。对于终端采样充分、跑道判断可靠的轨迹，系统会先匹配完整的 SID / STAR / Approach，再以 Procedure 边界为端点拟合中间航路。

下载轨迹会以 GPX、playback JSON 和 metadata 缓存在本机。Query 可检索缓存、绘制或拟合缓存轨迹、分享 GPX、收藏重要轨迹、打开缓存目录，并清理未收藏的下载记录。

> **在线增强功能。** FR24 为可选功能。Local Web 的私有验证会话和同步后的 FR24 状态只保存在独立数据根中，不读取用户的普通浏览器配置；启动、schedule、history 和 playback 都由共享 Swift FR24 后端处理，不创建浏览器数据页。只有用户手动点击**打开 FR24 验证页**时才显示窗口，验证会话被后端接受后自动关闭。macOS 的窗口由 App 自有 WebKit 承载；Windows/Linux Chromium fallback 的 DevTools 仅监听随机的私有回环端口。网络、会话或验证失败都不会阻断本地航路规划、机场查询、Procedure、nav-overlay 和离线地图。SimNav Studio 不绕过 Cloudflare，也不自动处理 CAPTCHA。

<table align="center" width="92%">
  <tr>
    <th align="center">iPhone</th>
    <th align="center">iPad/macOS</th>
  </tr>
  <tr>
    <td align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="Media/workflows/zh-Hans/night/04-fr24-iphone.webp" /><source media="(prefers-color-scheme: light)" srcset="Media/workflows/zh-Hans/day/04-fr24-iphone.webp" /><img alt="在 iPhone 上绘制并查看 LGAV 至 EDDM FR24 剖面" src="Media/workflows/zh-Hans/day/04-fr24-iphone.webp" height="313" /></picture></td>
    <td align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="Media/workflows/zh-Hans/night/04-fr24-ipad.webp" /><source media="(prefers-color-scheme: light)" srcset="Media/workflows/zh-Hans/day/04-fr24-ipad.webp" /><img alt="在 iPad 上绘制并查看 LGAV 至 EDDM FR24 剖面" src="Media/workflows/zh-Hans/day/04-fr24-ipad.webp" height="313" /></picture></td>
  </tr>
</table>

</details>

#

<details open>
<summary><strong>5 · 管理离线地图和导航数据库</strong></summary>

在设置页点当前图源，打开 **离线出发检查**，查看已应用计划的走廊、备降区、矢量和地形缺口。检查只读本地 Atlas，不检查外部包或自动下载。续传前核对版次与预算差额。**重置与清理** 默认不勾选项目，可按项重试，保留导航库、离线图、机型、记录和 FR24 收藏。

**选择底图**

首次启动或重置设置后，默认使用**航空图（Aero）**，隐藏 8 类杂项源图层与 28 个显式图层 ID。在 **设置 → 地图选择 → 在线地图来源** 中，可改用保留道路与建筑的**地形矢量**，或选择 ArcGIS 等栅格底图。升级时保留已选图源和离线模式；在线矢量图加载失败时临时回退到 ArcGIS，不覆盖已保存的选择。这两种矢量底图使用 OpenFreeMap 并需要 WebGL，按水系/机场语义严格排序地形图层，开启暗色地图时与离线 Protomaps v4 / OpenMapTiles 矢量包一样支持原生暗色航空矢量样式。

点击地图左侧工具栏最下方的滑杆图标，或打开 **设置 → 地图选择 → 叠加层密度**。可选 `-2`、`-1`、`0`（默认）、`+1`、`+2`，数值越大，显示的航点、标注和方向箭头越多。两处同步生效并在本机记住选择，不改变地图比例尺、底图清晰度或已规划航路。UI 缩放、地图清晰度和叠加层密度采用相同的分段按钮样式，前两项各四档，密度五档；调整按钮高度为原来的 85%。

仅选择栅格图源时显示清晰度设置。高密度屏幕上，**地图清晰度 Offset 0** 会先显示可用预览，再补高清栅格瓦片；浏览器报告开启节省流量时除外。**−1** 节省流量，**+1、+2** 固定请求更高层级，受图源上限约束。航路编号沿可见线段稳定定位；连续缩放和平移时，徽标点击仍打开正确航段。

地图来源位于左下角。图幅较窄或较矮时，点 **ⓘ** 查看，点外部或按 Esc 关闭。跟飞与缩放键固定在右下方，和飞行记录的定位精度读数分开。

**Offline Atlas、航空矢量与可选地形**

1. 打开 **设置** → **管理离线地图**。
2. 可导入 PMTiles、MBTiles、SQLite 瓦片库或旧版瓦片目录；也可从当前视野、手绘矩形或当前航路走廊（单侧 ±10/25/50/100 NM）创建本地 **OpenFreeMap 矢量包**。默认离线样式为 **Aero 航空矢量图**，可选 Terrarium DEM 用于地形阴影和计算剖面。
3. 每次用户发起的矢量传输上限为 **3,000 张且 50 MB**，最多 4 个并发请求；同时按在途预留和实际收到字节限额，预览估算仅供参考。DEM 可选并使用独立的本机预算（3,000 张 / 250 MB）。包会固定地图版本以支持续传；同版本矢量瓦片与 DEM 瓦片可跨包复用。
4. 离线模式只读取本机包内瓦片，缺失范围不会暗中回退联网。导入地图与共享 Atlas 分开管理；删除 Atlas 包时仍被其他包引用的瓦片会保留。

OpenFreeMap 图源与署名遵循其[现行服务条款](https://openfreemap.org/tos/)；可选 Terrarium 瓦片来自 [AWS Terrain Tiles](https://registry.opendata.aws/terrain-tiles/)，并遵循 [Mapzen/Tilezen 数据来源署名表](https://github.com/tilezen/joerd/blob/master/docs/attribution.md)。不会批量下载 OSM 公共标准瓦片。选区预览使用本机的 [Natural Earth 1:110m 陆地几何](https://www.naturalearthdata.com/downloads/110m-physical-vectors/110m-land/)，数据属公有领域，且不代表已下载覆盖范围。这些通用矢量图和 DEM 不是经过认证的航空图或地形净空数据。

在线地图缓存和离线地图包分开管理。清理在线缓存不会删除导入的地图包或导航数据库。

**实时跟飞遥测与 `.simnav` 工作空间方案包**

1. 点击地图右下角缩放控件上方的 **跟飞** 按钮展开不挤压布局的浮层面板，可开启 **实时遥测**（轮询 `/api/telemetry/state` 并独立跟踪位置新鲜度过期）、启动 100% 离线的 **沿航路演示飞行**（支持暂停与倍率调节），或切换视角跟随（含 20% 前视偏置、拖动自动解锁与顶部精简 HUD 一键居中）。
2. 在 **设置 → 模拟器遥测**（或直接于跟飞面板内，与设置页事务化双向同步）按需开启仅绑定本机回环（`127.0.0.1`，默认关闭）的 UDP 监听（默认端口 `49003`，兼容 X-Plane `DATA` 二进制包与通用 UTF-8 JSON 包），也可通过带 Token 的本地 HTTP 接口（`POST /api/telemetry/update`）推送状态。
3. 在 **设置 → 工作空间方案包**（或计划页导入/导出区）可一键导出或恢复完整 `.simnav` 方案包（含机场、航路、绕飞点、选定程序、机型与计算参数）。

**导航数据库**

1. 在 **设置** → **导航数据库** 中点击 **选择 s3db**。
2. 从 Files 中选择 `.s3db`、`.sqlite`、`.sqlite3` 或 `.db` 文件，格式须符合 [导入自定义导航数据库兼容格式](#nav-db-compatible-format) 部分所述。
3. 等待「文件」完成复制。验证通过后，SimNav Studio 才切换数据库并刷新航路、程序与导航叠加层缓存。取消选择或导入无效文件不会改变当前使用的数据库。

**外观与 UI 缩放**

1. 打开 **设置** → **外观**，可跟随系统主题或选择日间/夜间模式。
2. **暗色模式地图**默认关闭，因此暗色 UI 会继续使用与亮色 UI 完全相同的地图来源和配色。开启后采用原生暗色样式——在线 `地形矢量` / `航空图` 以及离线 Protomaps v4 / OpenMapTiles 矢量包均直接原地切换为低眩光暗色航空矢量样式（不将离线矢量包强踢回在线底图）；不支持的栅格图源则自动切换到 ArcGIS World Dark Gray。
3. UI 缩放提供 `-1`、`0`、`+1`、`+2`，默认等级为 `0`，每档以当前设备布局为基准相差 8%；Local Web 的等级 `0` / `100%` 采用原等级 0 大小的 92%（浏览器有效缩放为 82.8%），不改变 Apple 平台既有的等级 0 基准。
4. 文字、控件、面板与地图界面会一起缩放，不改变地图的地理缩放级别；Apple App 与 Local Web 执行同一份 UI 源码，同时保留各自的平台基准。切换页签时，地图与面板保持当前大小，手动拖动分隔条后也一样。
5. 全新安装默认使用图标风格 1 的“日间 / 默认”版本；设置中仍可选择三种风格各自的日间/夜间高饱和、默认和柔和版本。

<a id="nav-db-compatible-format"></a>
<details>
<summary><strong>导入自定义导航数据库兼容格式</strong></summary>


建议直接使用 PMDG 机型导航数据库 `e_dfd_PMDG.s3db`，或在其基础上自定义。

文件扩展名只用于文件选择器筛选；导入内容必须是有效的 **SQLite 3** 数据库，且采用 SimNav Studio 实际查询的 PMDG 风格导航数据库结构。App 会先把导入文件复制进自身
沙盒，再以只读方式打开该副本；不会转换 CSV、JSON、ARINC 424 原始文本、加密库
或任意自定义 SQLite 结构。

若要完整兼容航路规划、机场详情、Procedure 与导航图层，需保留下列数据表及其
现有 PMDG 字段名：

| 数据范围 | 必需表与主要字段 |
|---|---|
| 周期元数据 | `tbl_header`（`current_airac`、`revision`；一行 header） |
| 机场 | `tbl_airports`（`airport_identifier`、`iata_ata_designator`、`airport_name`、`airport_ref_latitude`、`airport_ref_longitude`） |
| 跑道与通讯 | `tbl_runways`（机场/跑道标识、入口坐标、方位与尺寸），`tbl_airport_communication`（机场标识、类型、频率与呼号） |
| 航点与导航台 | `tbl_enroute_waypoints`、`tbl_terminal_waypoints`、`tbl_vhfnavaids`、`tbl_enroute_ndbnavaids`、`tbl_terminal_ndbnavaids`（标识/名称、经纬度及对应表的类型/频率字段） |
| 航路 | `tbl_enroute_airways`（`route_identifier`、`seqno`、航点标识/坐标、方向、航路类型、高度/航向/距离字段） |
| Procedure | `tbl_sids`、`tbl_stars`、`tbl_iaps`（机场/程序/过渡标识、`route_type`、`seqno`、航点坐标、path termination、航向/圆弧、高度/速度及推荐/圆心航点字段） |
| ILS | `tbl_localizers_glideslopes`（机场/跑道/航向台标识、航向台坐标、方位与频率） |

标识符应使用正常的大写 ICAO/PMDG 值；经纬度使用 WGS 84 十进制度；Procedure
和航路的序号必须能按飞行路径顺序排序。方位/航向、跑道尺寸、高度、频率、
route type 与 path terminator 必须保持 PMDG 结构的单位和语义（程序把跑道长度
解释为英尺）。可以增加其他表和索引，但不能重命名程序查询的表或字段。

导入前可先执行以下基础完整性与结构检查：

```bash
sqlite3 -readonly custom.s3db "PRAGMA quick_check;"
sqlite3 -readonly custom.s3db \
  "SELECT current_airac, revision FROM tbl_header LIMIT 1;"
sqlite3 -readonly custom.s3db \
  "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name;"
```

`PRAGMA quick_check` 必须返回 `ok`。导入时，SimNav Studio 会校验 SQLite
完整性、`tbl_header` 周期元数据以及必需核心表和关键字段（`tbl_airports`、
`tbl_runways`、`tbl_enroute_waypoints`、`tbl_enroute_airways`）；缺少必需核心表
或关键字段的数据库会在导入阶段**直接被拒绝**。缺少可选表（如特定导航台、
Procedure 或 ILS 表）时，仅对应功能不可用。自定义数据库的准确性、合法性以及
导入或再分发权利由使用者自行负责。

</details>

<table align="center" width="92%">
  <tr>
    <th align="center">iPhone</th>
    <th align="center">iPad/macOS</th>
  </tr>
  <tr>
    <td align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="Media/workflows/zh-Hans/night/05-settings-iphone.webp" /><source media="(prefers-color-scheme: light)" srcset="Media/workflows/zh-Hans/day/05-settings-iphone.webp" /><img alt="在 iPhone 上选择航空图与叠加层密度" src="Media/workflows/zh-Hans/day/05-settings-iphone.webp" height="313" /></picture></td>
    <td align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="Media/workflows/zh-Hans/night/05-settings-ipad.webp" /><source media="(prefers-color-scheme: light)" srcset="Media/workflows/zh-Hans/day/05-settings-ipad.webp" /><img alt="在 iPad 上选择航空图与叠加层密度" src="Media/workflows/zh-Hans/day/05-settings-ipad.webp" height="313" /></picture></td>
  </tr>
</table>

</details>

<details>
<summary><strong>6 · 实录、复盘和迁移航迹（v150 源码）</strong></summary>

复盘可从定位覆盖率时间轴跳到异常区间。参考线端点外距离不计入左右偏峰值或 RMS。反推超过 180,000 点的航班时只对拟合输入抽样，不改原记录。导出前核对版本与裁剪范围。

1. 在兼容的 iPhone / iPad 上打开 **记录 → 开始记录**。可选精度、舱压或附加计划快照。关联时保存当时的航路。若要改用新计划，请取消勾选后重新关联。Core Location 不能证明仅使用卫星定位；舱压与定位高度 MSL、椭球高 HAE 分开存储。
2. 预设标记一触即存；自定义标记确认后才保存。点剖面回看历史点不会中断采集；点 **返回实时** 恢复跟踪。锁屏和快捷指令可快速标记、暂停或回前台继续。
3. 三端均可导入 GPX、KML、CSV 航迹或打开已有记录。局部缩放剖面、补打标记、核对机场和跑道，或对照计划与 FR24 实际航迹。阶段估算、最大偏差与均方根偏差仅供复盘。
4. 可导出 GPX、3D KML、CSV、GeoJSON 或深浅主题纪念卡 PNG。**排序与管理** 提供年份筛选、批量删除和本地 `.simnavlog` ZIP 迁移。归档含完整未裁剪数据、备注、收藏和所附计划；导入按 UUID 跳过已有记录，不自动同步。

详见[飞行记录本](docs/ecosystem.html#sec-06)。Mac Catalyst 与 Local Web 支持复盘和文件交换，不采集设备位置。

</details>

<a id="architecture"></a>

## 系统架构 🏗️

三端共用一套界面与 Swift 核心。图中区分了六个工作流与六个数据域；虚线表示可选的在线服务。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="Media/architecture/project-architecture-zh-dark.webp" />
  <source media="(prefers-color-scheme: light)" srcset="Media/architecture/project-architecture-zh-light.webp" />
  <img src="Media/architecture/project-architecture-zh-light.webp" alt="SimNav Studio 系统架构图：以核心工作流为主线" />
</picture>

SimBrief 向计划页提供飞行计划，FR24 向查询页提供航班与航迹，拟合后可发送到计划。记录页也可反推模拟航路，不改动原始记录。设备定位仅由 iOS / iPadOS 原生宿主采集，不依赖地图。

| 原理 | 实现边界 | 结果 |
|---|---|---|
| **核心本地优先** | `PlannerService` + `LocalDataStore` + `MapStore` + `TelemetryService` | 航路解析（含经纬度自定义航点与绕飞排除）、Procedure、nav-overlay、本地地图、本机回环跟飞 / 演示飞行和数据库查看在断网时继续工作。 |
| **Procedure-first 拟合** | 实际机场同步 → 终端 Procedure 拟合 → airway A* → 平滑 | 真实轨迹先保留 SID / STAR / APPROACH 语义，再匹配中间航路。 |
| **在线仅作增强** | FR24 会话、Open-Meteo、AviationWeather METAR/TAF、SimBrief OFP 与 Terrarium DEM 使用虚线可选路径 | 网络或会话失败时降级为离线快照或本地估算，不替代核心工作流。 |
| **类型化 payload 边界** | `navplanner://` 与 localhost HTTP adapter 后的共享 `SimNavRuntimeRouter` | 每一步通过 WebKit 或 HTTP 返回同一类 payload，不泄漏存储内部实现。 |
| **数据域分离** | 导航库、离线图包、瓦片缓存、快照与计划、遥测与 FR24、`FlightLog/log.sqlite` | 清理缓存不会删除个人航迹。 |

<a id="build-from-source"></a>

## 从源码构建 🛠️

[文档总目录](docs/index.html) · [架构与安全](docs/architecture.html) · [地图内核](docs/map-engine.html) · [开发与数据](docs/development.html) · [验证与发布](docs/validation-release.html) · [速查索引](docs/reference.html)

Docker 启动方式需要已运行的容器引擎。主机上的 Chromium 会话用于 FR24 增强功能；会话不可用时单独提示，不阻止本地规划、地图与导入。

### 环境要求

- Apple App：macOS 与 Xcode（Xcode 工程目标采用 Swift 5.0 语言模式）、iOS 17.0 及以上部署目标，以及 iPhone / iPad Simulator、Mac Catalyst 或真机目标
- Local Web 源码运行：macOS 14 及以上、Swift 6.1 及以上工具链（SwiftPM 清单 `swift-tools-version: 5.10`，配合锁定文件 `Package.resolved`）和 `curl`
- Local Web 发布包：macOS 使用随包原生 server；Windows 在包含经 Windows smoke 的原生 bundle 时直接运行 SwiftNIO `.exe` 与 Swift/SQLite DLL，否则使用 Docker Desktop；Linux 需要 Docker Engine 与 Compose v2
- 私有 App 或 Local Web 构建可选用本地导航数据库

### 快速开始

```bash
git clone https://github.com/MDX-Tom/simnav-studio.git
cd simnav-studio
Tools/Signing/setup_local_signing.sh
open NavPlanner.xcodeproj
```

签名脚本会从本机有效的 Apple Development 证书读取 Team ID，并且只写入
被 Git 忽略的 `Config/CodeSigning.local.xcconfig`。如果自己的账号无法注册
仓库公开 Bundle Identifier，可传入仅限本机的覆盖值，例如
`--bundle-id com.example.simnavstudio`。Simulator 构建不需要签名；真机运行前，
如果脚本提示没有有效 identity，请先在 Xcode 添加 Apple Account 并创建
Apple Development 证书。
如果 Xcode 后续提示没有可用 profile 或 profile 已过期，请打开
“Xcode → Settings → Accounts”刷新 Apple Account 与证书，再重新运行脚本。
账号凭据始终只留在 Xcode 与钥匙串中，不得复制进仓库。

产品正式名称为 **SimNav Studio**，桌面图标使用短名称 **SimNav**，Bundle
Identifier 为 `com.mdxtom.simnavstudio`。为保持源码兼容，现有
`NavPlanner.xcodeproj`、`NavPlanner` scheme、可执行文件和 App 数据路径名称
保持不变。由于 Bundle Identifier 已更换，Apple 平台会把它视为与旧标识版本
不同的 App，旧 App 沙盒中的数据不会自动迁移。

在 Xcode 中选择 **NavPlanner** scheme，再选择 iPhone、iPad 或 Mac Catalyst
目标并运行。Xcode 会自动读取被忽略的本机配置，不会把 Team ID 写回受跟踪的
工程文件。

Debug 无库也可构建和启动。需要规划时，可把本地数据库放在
`NavPlanner/Resources/Database/navdata.sqlite`，也可启动后从设置导入。
`Tools/Release/build_public_release.sh` 只接受通过校验的 `database/e_dfd_PMDG_release.s3db`，
在本次构建的独立目录中准备三端通用副本，不替换开发数据库。数据库文件均被 Git 忽略。

### 运行 Local Web

Local Web 开发入口会在 `http://127.0.0.1:8010` 启动原生 server，直接提供 App 的
唯一 Web 资源源，并把选定数据库复制到独立的 Local Web 数据目录：

```bash
Tools/LocalWeb/run.sh
```

在开发 checkout 中，如果被 Git 忽略的
`database/e_dfd_PMDG_release.s3db` 存在，脚本会自动检测；也可以显式指定：

```bash
Tools/LocalWeb/run.sh \
  --database /path/to/navigation.s3db \
  --data-dir /path/to/simnav-web-data \
  --port 8010
```

按 Control-C 停止 server。它只绑定 `127.0.0.1`；Host 与 Origin 只允许 loopback，
会改变状态的请求必须带页面注入的单进程 token。在设置中导入或选择的数据库，会在原生
进程或容器重启后继续保持启用。受跟踪封包工具会生成
`releases/release-<version>/web-bundle/SimNav-Studio-<version>-web.zip`；解压后目录为
`SimNav-Studio-<version>-web/`。Windows 在包含经宿主 smoke 的原生 bundle 时直接
运行 `simnav-local-web.exe` 与 runtime DLL，无需安装 Swift，也不启动 Linux、WSL 或
Docker；原生 bundle 缺失时回退 Docker Desktop。Linux 在固定容器中构建并运行原生 Swift
可执行文件。macOS Local Web 的显式 FR24 验证窗口由 App 自有 WebKit 承载，不启动第三方浏览器；
Windows/Linux 仅在该显式操作中从实际环境选择隔离的 Chrome/Chromium/Edge fallback。Linux
通过仅绑定 Compose 私有网关的 relay 连接，Windows 通过一次性随机 token 的宿主 relay 连接。
验证页自动同步后关闭；普通 Query、历史和 playback 请求直接由共享 Swift 后端处理，无需官方
API 或第二套 FR24 后端。
v1.0 的 Web ZIP 与 Apple 应用共享同一套 v132 界面和规划内核。

浏览器本身并不执行 Swift；各平台启动器会先启动一个只监听回环地址的 HTTP 进程。
Hummingbird 2.22.0 用于 macOS/Linux，但它不支持 Windows，因此 Windows `.exe` 在同一
请求处理器和 `SimNavRuntimeRouter` 上使用薄 SwiftNIO 2.101.3 transport。这是原生
Windows 进程，不是 Linux server。

<details>
<summary><strong>命令行构建</strong></summary>

```bash
xcodebuild -project NavPlanner.xcodeproj \
  -scheme NavPlanner \
  -configuration Debug \
  -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath /private/tmp/NavPlannerDerived \
  build
```

如果 `xcode-select` 指向 Command Line Tools，可显式指定完整 Xcode 开发目录：

```bash
DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer \
xcodebuild -project NavPlanner.xcodeproj \
  -scheme NavPlanner \
  -configuration Debug \
  -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath /private/tmp/NavPlannerDerived \
  build
```

</details>

### 安装 Releases 中的 iOS、macOS 与 Web

<details>
<summary><strong>查看原因</strong></summary>

GitHub 公开发布的 IPA 必须是用于侧载的未签名包，不得包含维护者证书、
Team ID、provisioning profile、账号邮箱、私钥、App Store Connect 密钥、
xcarchive 或原始构建日志。

本机 Apple Development 配置只能写入已被 Git 忽略的
`Config/CodeSigning.local.xcconfig`。受跟踪的
`Config/CodeSigning.xcconfig` 会可选加载该文件，因此 Xcode GUI 可以在本机
正常签名，而新克隆和公开 unsigned 构建不包含个人身份。没有私有 CI 凭据时，
Mac 工件只做 ad-hoc 签名且不进行 notarization；如未来需要 Developer ID /
App Store 签名，只能在受保护 CI 中从 Secret 临时导入。详见
[第 7 册 · 公开发布封包说明](docs/validation-release.html#sec-04)。

</details>

**安装 iPhone App 需通过 AltStore、SideStore、Sideloadly
或其他可信签名流程，使用自己的账号重新签名。**

<details>
<summary><strong>在 iPhone、iPad、Mac 与 Local Web 上安装</strong></summary>

#### iPhone 与 iPad

GitHub 提供的 IPA 未签名，不包含维护者证书或
provisioning profile，不能直接安装。

1. 下载带 `-unsigned.ipa` 后缀的 IPA 与 `SHA256SUMS.txt`，先复验校验和。release 根目录
   的校验文件严格只列 iOS IPA、macOS DMG 和 Web ZIP 三个工件。
2. 将 IPA 导入 AltStore、SideStore、Sideloadly 或其他可信签名工具。
3. 由工具使用安装者自己的 Apple Account 重新签名并安装。
4. 按工具与设备提示信任本地签名；仅在 iOS/iPadOS 明确要求时启用
   Developer Mode。

此外，也可以直接通过本机 Xcode 安装，先运行
`Tools/Signing/setup_local_signing.sh`，连接设备，在 NavPlanner scheme 中选择
该设备并点击 Run。生成的签名配置只留在当前 Mac，且始终被 Git 忽略。

#### Mac

1. 下载带 `-catalyst-adhoc.dmg` 后缀的 DMG，并复验 SHA-256。
2. 打开 DMG，将其中的 `SimNav-Studio-<version>-catalyst-adhoc.app` 拖入“应用程序”。
3. 首次启动时按住 Control 点击 App 并选择“打开”；如果 macOS 仍拦截，只有在
   已核实校验和与下载来源后，才使用“系统设置 → 隐私与安全性 → 仍要打开”。

当前 Mac 版本是 arm64/x86_64 universal Mac Catalyst App。它只有 ad-hoc
签名且未 notarize，因此不具备 Developer ID/Gatekeeper 公开分发信任；它也不是
原生 AppKit App 或 Designed-for-iPad Wrapper。

#### Local Web

Local Web 是第三个正式 release 平台。完成 Web 集成的 release 会把启动脚本和必要
payload 放在 `web-bundle/SimNav-Studio-<version>-web.zip` 中，解压后目录为
`SimNav-Studio-<version>-web/`：macOS 使用
`run-macos.command`，Linux 使用
`run-linux.sh`，Windows 使用 `run-windows.ps1`。macOS 优先使用 universal 原生
binary；Windows 优先使用随包原生 SwiftNIO `.exe`，只在缺失时使用 Docker；Linux 在
Docker 中以 Hummingbird transport 构建同一个 Swift 核心。Docker 模式的 FR24 专用浏览器
在宿主后台隐藏运行，并通过受限宿主桥连接（Linux 私有 Compose gateway、Windows 鉴权 relay）；
仅手动打开验证页时显示窗口，
FR24 业务仍只在共享 Swift core 实现。所有容器端口都只发布到 `127.0.0.1`；stop 脚本既能处理已记录
的原生进程，也能停止 Docker，并保留 Local Web 数据根 / 命名 volume。ZIP 内的版本化根目录自动携带并
启用与 IPA/DMG 完全同 SHA-256 的 release 导航数据库，但不携带用户地图、轨迹、会话、
缓存或 token；用户仍可从浏览器导入自己有权使用的数据。历史归档仍按各自的清单和校验值独立核验。

</details>

<a id="validation"></a>

## 校验与发布检查 ✅

<details>
<summary><strong>常用本地检查</strong></summary>

```bash
node --check NavPlanner/Resources/Web/app.js
node --check NavPlanner/Resources/Web/runtime.js
node --check NavPlanner/Resources/Web/ui-zoom.js
for f in NavPlanner/Resources/Web/{map,pages,shared,diagnostics}/*.js Tools/Parity/*.mjs; do
  node --check "$f"
done
plutil -lint NavPlanner.xcodeproj/project.pbxproj NavPlanner/Support/PrivacyInfo.xcprivacy
swift test --force-resolved-versions
swift build --product simnav-local-web --force-resolved-versions
# 以下为私有数据验证：2608/1 完整轨迹回归、2603/n3 夹具与指定发布库
SIMNAV_REQUIRE_FULL_DATABASE=1 swift test --force-resolved-versions
python3 Tools/Parity/run_all_parity.py
python3 Tools/Release/verify_archive.py releases/release-1.0.0
node --check docs/assets/docs.js
node --check Tools/Docs/render_architecture_webp.mjs
node Tools/Docs/render_architecture_webp.mjs
python3 Tools/Docs/build_docs.py
python3 Tools/Docs/audit_docs.py
# macOS：逐套件比对真实发现量
swift test --force-resolved-versions --skip-build list > /tmp/simnav-test-list.txt
python3 Tools/Docs/audit_docs.py --swift-list /tmp/simnav-test-list.txt
# 用另一终端指向已启动的隔离全库 Local Web 服务：
for suite in flight_log workbench offline_atlas map_interaction map_rendering; do
  SIMNAV_ORIGIN=http://127.0.0.1:8010 node "Tools/Parity/$suite.mjs"
done
Tools/LocalWeb/package_web_release.sh --output /tmp/SimNav-Web-check
Tools/LocalWeb/audit_web_release.sh /tmp/SimNav-Web-check --docker-smoke
```

`Tools/Parity` 会直接编译共享 Swift 核心，并在修改航路规划、轨迹拟合或 Procedure 几何后校验版本化的 Route 22、Track 10 与 Procedure 6 行为 fixture。

</details>

<details>
<summary><strong>发布前检查清单</strong></summary>

- 复核 `PrivacyInfo.xcprivacy` 是否覆盖实际网络、文件、缓存和可选 FR24 行为。
- 用最新 release 数据库替换 `database/e_dfd_PMDG_release.s3db`，检查其 AIRAC、`PRAGMA quick_check`、IPA/DMG 内 SHA-256 一致性及实际兼容性。
- 确认内置示例数据库、用户导入导航数据库、离线地图包和底图来源的授权与分发方式。
- 更新版本号、Build 号、显示名称、签名配置、App 图标和备用图标元数据。
- 在真机 iPhone/iPad（竖屏、横屏、底部安全区贴底栏、焦点与键盘防缩放）与 macOS 上完成公开发布前人工实测；自动化/无头测试与模拟器运行不能替代真机硬件与实网验收。
- 验证飞行模式下的启动、机场搜索、机场详情、航路规划（含自定义经纬度航点与绕飞排除）、Procedure 绘制、nav-overlay、离线地图（含原生暗色矢量样式与 ±50 NM 走廊缓存）、`.pln`/`.fms`/`.rte`/`.gpx`/`.geojson`/`.simnav` 导入导出、离线演示飞行 / 回环遥测，以及 METAR/TAF 与 SimBrief 断网静默降级。
- 验证 Apple/macOS Local Web 的 App 自有 WebKit 与 Windows/Linux 私有浏览器 FR24 会话、Cloudflare 处理、航线查询、playback 下载、GPX/CSV/KML 导入、剖面、下载失败、绘制、拟合、分享和缓存流程。
- 验证三套 Web 启动器、随包 Windows 原生 SwiftNIO 工件 smoke、两种 HTTP transport、Docker 回环发布、数据 volume 持久化、IPA/DMG/Web 数据库逐字节一致，以及发布包不含用户数据。
- 构建时保留所有不同版本的 `releases/release-<version>/`。同版本重建只能在新候选通过全部审计后原子替换该版本，不得触碰其他版本。
- 排查 Xcode 日志时优先过滤 `NavPlanner` 进程；beta 模拟器可能输出无关的系统服务错误。

</details>

<a id="project-layout"></a>

## 目录结构 🗂️

```text
.github/                       GitHub Actions 工作流（Apple Debug、Linux 容器、Windows 原生）
Config/                        公开签名 xcconfig（本机覆盖文件已被 Git 忽略）
NavPlanner.xcodeproj/          Xcode 工程
NavPlanner/
  App/                         SwiftUI App 入口、外壳与 SimNavShortcuts（App Intents）
  Core/                        共享数据库、规划服务、地图存储、runtime、TelemetryService、FlightLog 和 WebBridge
  FlightActivity/              飞行记录本实时活动数据、操作指令与 iOS/iPadOS 双语小组件
  Features/Map/                当前 WebView 外壳和原生文件入口
  Resources/Web/               App + Local Web 唯一工作区源
    map/                       相机、栅格、矢量运行时、导航绘制、符号、标签布局与压缩航路
    pages/                     计划、机场、查询、计算、记录与设置六个页面模块
    shared/                    双语文案、route-exchange 航路交换及 track-data 分段和高精度拟合传输
    styles/                    页面、地图、响应式及飞行记录本样式（log*.css）与情景比较（calculate.css）
    diagnostics/               Debug 渲染与性能探针
    vendor/                    本地内置 Leaflet、MapLibre GL JS、maplibre-contour、PMTiles
  Support/                     Asset Catalog、隐私清单及 en.lproj / zh-Hans.lproj 本地化
LocalWeb/                      共享 HTTP 处理器、Hummingbird/SwiftNIO adapter 与 SwiftPM 测试
Package.swift                  共享核心与 Local Web 的 SwiftPM 依赖图（tools-version 5.10；需 Swift 6.1+）
Tools/                         Local Web、发布、签名、图标、截图、parity 与 HTML 文档生成/审计工具（`Tools/Docs/`）
docs/                          双语亮暗离线 HTML 文档中心（`index.html`、7 册正文、`reader.html`、`reference.html`、`assets/`、8 幅 PaperBanana SVG 原理图 `figures/`）
Media/                         README 首页 Hero、40 张工作流截图与 PaperBanana 架构图 WebP 导出
```

<a id="data-notice"></a>

## 数据与安全说明 ⚠️

**SimNav Studio 仅用于模拟飞行、个人记录、复盘与学习。实际飞行必须始终以官方航行资料、管制指令、适航设备和当前运行程序为准。**

SimNav Studio 可能使用第三方或用户自行提供的内容，包括地图底图、机场与 Procedure 数据、AIRAC / 导航数据库、PMTiles / MBTiles / SQLite 地图包，以及 FR24 航班数据。这些内容可能受版权、数据库权利、商标、平台条款或再分发限制约束。

GitHub 公开源码仓库不包含导航数据库：根目录 `database/` 和开发用 bundle 资源均被 Git
忽略。每个本地生成的 release candidate 会把同一份选定示例数据库逐字节放入 IPA、DMG
与 Web，使三个平台首次启动时使用相同示例数据。其随附 notice 要求取得书面再分发许可；
权限确认前，维护者不得公开发布任何包含该数据库的工件。

Local Web 的可写数据库与缓存和 Apple App 完全分离。Web 首次启动会复制并启用随 release
携带的数据库；用户之后仍可通过文档说明的导入或 mount 流程选择自己的兼容数据库。

本 App 不保证第三方数据的准确性、完整性、可用性或法律状态。你需要自行确认拥有每项数据的使用、导入、缓存和分发权利。
