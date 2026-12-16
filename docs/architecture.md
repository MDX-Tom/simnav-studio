# Architecture / 架构与职责

SimNav Studio 的三种交付方式使用一套界面和业务实现。`NavPlanner` 是兼容工程名，不是另一个产品。

```text
iOS / iPadOS & Mac Catalyst: AppRootView → MapContainerView → MapWebView → NavPlannerSchemeHandler ┐
                                                                                                   ├─ SimNavRuntimeRouter → Core
Local Web: browser → Hummingbird (macOS/Linux) or SwiftNIO → LocalWebRequestProcessor ───────────────┘
```

- `NavPlanner/Resources/Web` 是唯一 UI。Apple 从 bundle 加载 `map.html`，资源通过 `navplanner://app/`，浏览器通过本机 HTTP。`runtime.js` 适配文件选择、下载、文本导出（`exportTextFile`）、航路/方案包导入（`pickFlightPlanFile`）、剪贴板与平台能力；`NavPlanner/Features/Map/` 承载唯一的活跃 `WKWebView` 原生外壳（`MapWebView.swift` 与 `MapBridgeScriptHandler.swift` 处理原生分享导出、文件选取及快捷指令回调 `window.__simnavHandleShortcutRoute`）。`NavPlanner/App/SimNavShortcuts.swift` 在 `#if canImport(AppIntents) && !os(Linux) && !os(Windows)` 下提供 `PlanFlightRouteIntent` 与 `SimNavShortcutsProvider`，通过 `SimNavShortcutRouteNotification` 拉起 App 并自动切至 Plan 页规划绘制。
- `NavPlanner/Core` 是唯一业务核心。`Runtime/SimNavRuntimeRouter.swift` 描述路由；静态路径来自 `coreRoutes`，带版本、坐标或需求标记的资源由对应处理器解释；`Runtime/WeatherProxy.swift` 承载 Open-Meteo、AviationWeather METAR/TAF 与 SimBrief OFP 可选只读代理；`Runtime/TelemetryService.swift` 承载线程安全的模拟器实时跟飞遥测快照、仅绑定 `127.0.0.1` 的可选回环 UDP 监听与 HTTP 推流。`RuntimeFileBody` 固定打开的文件句柄，WebKit、Hummingbird 和 SwiftNIO 逐块传送大 Range，HEAD 不读取正文。App 和 Web 数据目录相互独立。
- `LocalDataStore` 持有活动标记、导入暂存和只读连接。短查询、规划/拟合和导航索引分队列。读任务绑定连接身份，切库后旧结果不能写回；新库身份使图层和规划分别重建。`PlannerCore/OverlayIndex.swift` 按需装入图层、粗筛候选并恢复数据库原顺序；精确筛选、标签预算、同分规则、程序几何、绕飞排除（`avoid` / `avoid_fixes`）以及经纬度自定义航点解析（如 `5030N/02000W`、`5030N02000W`、`N5030W02000`、`50N020W`、`50.5,-20.0`）仍在 `PlannerService`。不向导航库添加表。
- `Web/app.js` 负责工作台装配、交互式航路点编辑、ETOPS 覆盖圈、跟飞/离线演示飞行与状态提交；`pages/` 负责五页模块（其中 `pages/calculate.js` 负责 ALTN 大圆备降油量、高空 OAT/ISA 实测温度、离线气象快照、Cost Index / 阶梯爬升、可编辑阶梯高度、自定义 JSON 性能包与 Moving Map 剖面飞机标记同步）；`shared/translations.js` 提供双语文案，`shared/route-exchange.js` 为零外部依赖纯 ES 模块，负责 MSFS `.pln`、X-Plane `.fms`、PMDG `.rte`、GPX、GeoJSON 与 `.simnav` 工作空间方案包序列化/解析、`computeRunwayWind` 跑道风分量及 `computeRouteCorridorBounds` ±50 NM 航路走廊计算；诊断模块在调用探针或注入模拟器参数时加载。样式次序固定为 `styles.css` → `styles/pages.css` → `styles/map.css` → `styles/responsive.css`。设备断点改变不应改变徽标锚点。

## v122 拓展边界与新增 API / Phase 3 Extensions & API Boundaries

所有新增在线能力均为可选只读增强，断网或上游超时静默降级，绝不阻断本地核心；Local Web 侧由 `LocalWeb/Sources/SimNavLocalWeb/LocalWebRequestProcessor.swift` 统一施加回环 Host/Origin、方法限制与 CSRF Token 门禁：

| 路由 | 核心归属 | Local Web 安全边界 | 行为与降级语义 |
|---|---|---|---|
| `GET /api/weather/metar` | `WeatherProxy.swift` | 只读 GET/HEAD（回环 Host/Origin，无需写 Token；非 GET/HEAD 拒返 `405`） | `?icao=<ICAO>` 代理 AviationWeather.gov（5 分钟内存缓存、8 s 超时、1 MiB 上限）；断网/失败返回 `available: false` 的 200 JSON，不阻塞机场/跑道展示。 |
| `GET /api/simbrief/ofp` | `WeatherProxy.swift` | 只读 GET/HEAD（回环 Host/Origin，无需写 Token；非 GET/HEAD 拒返 `405`） | `?username=<PilotID>` 代理 SimBrief OFP JSON（10 s 超时、4 MiB 上限，自动识别 `lbs` 并换算 `kg`）；失败返回 `available: false` 静默降级。 |
| `GET /api/telemetry/state` | `TelemetryService.swift` | 只读 GET/HEAD（回环 Host/Origin，无需写 Token；非 GET/HEAD 拒返 `405`） | 返回实时飞机遥测快照（`active`/`connected`/`source`/`listening`/`udp_port`/坐标/高度/航向/地速/垂直速度及最多 1,200 点去重尾迹）。 |
| `POST /api/telemetry/config` | `TelemetryService.swift` | 强制 POST（非 POST 返 `405`）+ `X-SimNav-Token` + 回环 Host/Origin | 启停仅绑定 `127.0.0.1` 的本机 UDP 监听（默认关闭，默认端口 `49003`；Darwin/Glibc 采用纯 POSIX BSD Socket 解析 X-Plane `DATA\0` 与 UTF-8 JSON，Windows 安全回退至 HTTP 推流）并支持清空尾迹。 |
| `POST /api/telemetry/update` | `TelemetryService.swift` | 强制 POST（非 POST 返 `405`）+ `X-SimNav-Token` + 回环 Host/Origin，受共享 4 MiB 请求体上限保护 | 接收本机伴侣脚本/桥接推送的有限经纬度遥测 JSON，驱动地图飞机标记与 Calc 剖面同步。 |

既有 `/api/route/resolve`（GET 与 POST）同步支持可选参数 `avoid` / `avoid_fixes`（剔除避让航点并在无解时降级提示）以及经纬度自定义航点；离线地图下载弹窗结合 `computeRouteCorridorBounds` 支持沿航路 ±50 NM 自动框选，并可一并预热沿线 Terrarium DEM 瓦片与保存离线气象快照。

## 地图

`map/camera.js` 让滚轮、触控板和双指绕同一浮点投影原点连续变焦。单指和鼠标沿用 Leaflet 拖动、惯性与世界回绕，每次变焦提交根据最新 pane 位移求中心；滚轮停下不等于鼠标松开。双指变回单指时交还原拖动处理器。Leaflet 路径的裁剪缓冲在将露边时重新定位。依赖 Leaflet 1.9 的内部接口集中在这个适配器，升级 vendor 后重跑混合手势。

`map/raster.js` 采用 `cover → detail → refine` 渐进栅格管线，并以同源概览、前一网格和可用父图填补新请求，同时通过 `/api/map-cache/ready` 批量探测缓存就绪状态，待当前层像素就绪后再平滑替换。旧区域不做固定屏幕贴图。短手势复用网格，长捏合在同一级停留时也补高清图。UI 缩放改变界面大小，Offset 改变取图级别，两者不应互相抵消。没有任何本地或网络像素的区域不能凭空生成底图。

同源概览比显示缩放低约五级，最低 z1，每侧最多多取一格，按低优先级调度。预览层只在视角稳定后换级，不随手势逐帧请求；离线模式不会为了补边另开在线图源。

`map/vector-runtime.js`（v118 矢量底图运行时，v122 升级）按需懒加载本地 `maplibre-gl`、`pmtiles` 与 `maplibre-contour`。`connectVectorCamera` 将 MapLibre GL 相机与 Leaflet 连续相机精确同步：因 Leaflet 在 z0 采用 256 px 世界尺寸而 MapLibre 采用 512 px 世界尺寸，两者恒定保持 `GL z = Leaflet z - 1`；帧间残差通过 `translate3d` / `scale` 瞬时补偿并在 GL `render` 回调及隐藏态归零，同时把局部缩放动画桥接到连续 `flyTo` 以避免 250 ms 叠加层滞后。在线矢量样式基于 OpenFreeMap（`Topo Vector` 与 `Aero`），由 `buildOnlineVectorStyle` 在开启暗色模式时执行原生低眩光航空矢量调色；地形山影与等高线复用共享 Terrarium 瓦片源 `dem-shared`（`createTerrainSource` 注入 `installTerrainFetch` Worker 补丁，对后端返回的 `QUEUED`/`PENDING` 占位响应按 `X-Map-Retry-After-Ms` 退避重试，避免把透明占位图误判为真实高程）。离线 PMTiles 矢量包通过 `pmtiles://` 协议共享头与目录缓存，SQLite 矢量瓦片直接读取本地压缩/解压后的 PBF；`buildOfflineVectorStyle` 依据 `MapStore` 提供的 `vector_schema` 与 `vector_layers` 自动适配 **Protomaps v4** 与 **OpenMapTiles** 图层，并在暗色模式下原地切换为原生暗色航空矢量样式，不再把离线矢量图强踢回在线栅格底图。

`map/navigation.js` 让几何、符号和文字共享一个世界像素原点。底层 Canvas 绘制航路、跑道和 ILS；符号由 `map/sprites.js` 按类复用 SVG 标记。手机及不超过 50 万 CSS 像素的视口按类批量定位 SVG 文字。更大视口的 iPad 直接在 Canvas 绘字，Mac 和 Local Web 复用有总量上限的字图页。平移优先让父容器位移，缩放时按地理坐标重定位固定尺寸符号和文字。不同路径共用测量结果、配色和命中框。

`map/label-layout.js` 分开处理地理锚点密度和实际字框。导航点试排相邻位置，航路徽标只沿本段投影移动；规划标注与程序卡片相互避让，给地图控件留位。`app.js` 按移动方向预取，分帧布局固定同一份投影，先处理可见候选再处理边缘，重叠区优先沿用上次位置。z6–11 依据屏幕像素间距限制同类点、文字和重复徽标。z9 起显示终端点与可辨跑道，z10 起显示 ILS 线，z11 加跑道号，z12 展开 ILS 标识并解除区域点间距限制。航路徽标和航点编号避开其他字框与符号中心，主要导航文字最多允许 15% 的框重叠；程序卡片保留并选代价最低的位置。回包与提交均检查版本和覆盖范围。命中、悬停与键盘跟随显示后的要素，偏移文字不移动航点。

`OverlayIndex.swift` 以原始顺序索引航段、端点和各类点线数据。低于 z6 时共享 UI 选择 `airways=packed-v1`，只读取该级别绘制的航路。SNM1 小端头为 magic、条数、请求代际、字符串表偏移（各 UInt32）；每条 52 字节，四个 Float64 端点坐标和五个 UInt32 字符串索引，尾部为 JSON 字符串数组。`map/airways.js` 保留双精度端点及原始点击详情，用同一组投影做显示与命中；低倍多世界只绘制一份再重复显示。原对象数组和 `airways=rows-v1` 仍受支持，z6 及以上仍为 JSON。

`MapStore/OnlineTileCache.swift` 仍按图源和坐标合并工作，`/demand/<generation>/<consumer>` 对每个消费者单独排序，末尾可加 `/preview`。旧 URL 仍可读。`MapStore.swift` 维护离线目录和只读连接；唯一文件标识用于选取，旧名称只有明确无歧义才匹配。独立 PMTiles 从 v3 文件头读取范围；MBTiles 与 PMTiles 矢量资源会解析元数据中的 `vector_layers` 并归类 `vector_schema`（`protomaps` / `openmaptiles` / `unknown`），供前端精准构建日/夜矢量样式。不把栅格包解释成 MVT。

## Vendor inventory / 本地依赖

Leaflet 1.9.4、MapLibre GL JS 5.10.0；contour 与 PMTiles 的打包脚本未可靠标明发行版本，以下用实际字节定位，不猜测版本。

> **历史本地补丁记录（`vendor/maplibre-gl/maplibre-gl.js`）：** 当前随库携带的 MapLibre GL JS 5.10.0 包含一处历史本地补丁——在 `getImage` 初始化前直接将内部 WebP 探测完成标记置位（`"undefined"!=typeof document&&(_=!0)`），从而禁用运行时的内联 `data:image/webp` 探测并保持 `webpSupported = false`，避免在 Apple `WKWebView` 自定义 `navplanner://` 协议或严格 CSP 环境下触发异常探测请求。升级 MapLibre GL JS 前须复核该补丁及自定义协议下的资源/图片请求行为，同时复核 Leaflet 的相机、网格和投影钩子，重跑 [交互回归](validation.md) 与离线首次切换验证，并更新下表 SHA-256。

| `NavPlanner/Resources/Web/vendor/` 相对路径 | SHA-256 |
|---|---|
| `leaflet/images/marker-icon-2x.png` | `00179c4c1ee830d3a108412ae0d294f55776cfeb085c60129a39aa6fc4ae2528` |
| `leaflet/images/marker-icon.png` | `574c3a5cca85f4114085b6841596d62f00d7c892c7b03f28cbfa301deb1dc437` |
| `leaflet/images/marker-shadow.png` | `264f5c640339f042dd729062cfc04c17f8ea0f29882b538e3848ed8f10edb4da` |
| `leaflet/leaflet.css` | `337bfca5cabd03b39815b2700febe2b3b7edf55921c59cd49f88ecb328212303` |
| `leaflet/leaflet.js` | `dc71f8a6880bc3ca1bd9fa8dc5f1af48c702dc510b0a78240a07c5feed7ce935` |
| `maplibre-contour/index.min.js` | `3aefa03f39326ad81b1809dce540dc8f50f5f2b84921dbc24da1d531b7ecf638` |
| `maplibre-gl/maplibre-gl.css` | `43c1d886b5fdf0aac4e7135bd6f84b823d9f48283a648012665f9be52c01389f` |
| `maplibre-gl/maplibre-gl.js` | `9711df89702c353ce88d6d145a38d313e6887028514c0961a6218f9c6d895d84` |
| `pmtiles/pmtiles.js` | `367c19f8936d1d6c1b1820b0dee053f793fc29277655c3e471f5ed4d37b5f045` |
