"""Volume 3 · Map Kernel, Vector Rendering & Offline Maps (docs/map-engine.html)."""

from __future__ import annotations

from . import (
    abstract,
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
    "id": "map-engine",
    "slug": "map-engine",
    "filename": "map-engine.html",
    "num": "03",
    "short_zh": "地图内核",
    "short_en": "Map Engine",
    "title_zh": "第 3 册 · 地图内核、矢量渲染与离线地图",
    "title_en": "Vol. 3 · Map Kernel, Vector Rendering & Offline Maps",
    "summary_zh": "连续视口航路徽标、航路检索修正、多源在线底图与 OnlineTileCache 384 队列 LRU、连续浮点相机与 cover→detail→refine 渐进栅格、MapLibre 矢量同步与原生暗色样式、Canvas/SVG/CanvasInk 混合叠加层、SNM1 52B 二进制航路与离线包/±50 NM 航路走廊。",
    "summary_en": "Viewport-clipped airway badges, section-safe airway lookup, online basemaps & 384-slot OnlineTileCache LRU, continuous camera & cover→detail→refine raster pipeline, MapLibre vector sync & native dark aviation styles, hybrid Canvas/SVG/CanvasInk overlays, SNM1 52B airways, and offline formats & ±50 NM corridors.",
    "sections": [
        {
            "id": "sec-01",
            "num": "01",
            "kicker_zh": "01 · 多源底图与在线瓦片缓存调度",
            "kicker_en": "01 · Online Basemaps & Tile Cache Scheduling",
            "title_zh": "六类在线瓦片源、384 队列 LRU 与 /demand 代际淘汰",
            "title_en": "Six Online Tile Providers, 384-Slot Queue LRU & /demand Eviction",
            "body": "\n".join([
                abstract(
                    "地图底图的核心矛盾在于<strong>快速连续手势下的网络突发</strong>与<strong>弱网/高分屏下的视觉连续性</strong>。<code>MapStore/OnlineTileCache.swift</code> 将所有在线栅格与 Terrarium DEM 瓦片收口到单一 512 MiB 磁盘 LRU 缓存池，配合 8 个真实下载 worker、<code>maxPendingDownloads = 384</code> 溢出淘汰与 <code>/demand/&lt;gen&gt;/&lt;consumer&gt;</code> 代际取消，确保跨区域连续拖拽后新视口迅速收敛且绝不堆积过期请求。",
                    "Basemap loading must reconcile <strong>bursty network traffic during rapid pan/zoom</strong> with <strong>visual continuity on Retina screens and flaky links</strong>. <code>MapStore/OnlineTileCache.swift</code> funnels all online raster and Terrarium DEM tiles through one 512 MiB disk LRU pool backed by 8 workers, a <code>maxPendingDownloads = 384</code> overflow cap, and <code>/demand/&lt;gen&gt;/&lt;consumer&gt;</code> generation cancellation so stale bursts never starve the current viewport.",
                ),
                diagram(
                    "fig-03",
                    "地图多源加载、缓存域与离线格式管线：上方为在线栅格/OpenFreeMap 矢量/Terrarium DEM 与 OnlineTileCache 优先级队列；下方为 PMTiles v3、MBTiles、SQLite 魔数探测、Legacy tiles/ 及 ±50 NM 航路走廊打包链路。",
                    "Multi-source map loading, cache domains, and offline format pipeline: online raster / OpenFreeMap vector / Terrarium DEM via OnlineTileCache priority queues on top; PMTiles v3, MBTiles, SQLite magic detection, legacy tiles/, and ±50 NM corridor packaging below.",
                    [
                        ("blue", "在线图源与清晰度", "Online Sources &amp; Clarity"),
                        ("teal", "OnlineTileCache 调度", "OnlineTileCache Scheduler"),
                        ("amber", "离线地图与走廊存储", "Offline Packs &amp; Corridors"),
                        ("violet", "矢量样式与 DEM 共享", "Vector Styles &amp; Shared DEM"),
                    ],
                ),
                table(
                    [
                        ("图源 Key / 样式", "Provider Key / Style"),
                        ("类型与格式", "Kind &amp; Format"),
                        ("最高源级别", "Source Max Zoom"),
                        ("暗色模式地图行为", "Dark Mode Map Behavior"),
                    ],
                    [
                        [
                            ("<code>arcgis</code>", "<code>arcgis</code>"),
                            ("在线栅格 JPEG（双官方域名轮换）", "Online raster JPEG (dual official hosts)"),
                            ("z20", "z20"),
                            ("开启 Dark Mode Map 时切至原生 <code>arcgis-dark</code>（LOD 16，无 CSS 滤镜）", "Switches to native <code>arcgis-dark</code> (LOD 16, zero CSS filter)"),
                        ],
                        [
                            ("<code>arcgis-dark</code>", "<code>arcgis-dark</code>"),
                            ("ArcGIS World Dark Gray JPEG", "ArcGIS World Dark Gray JPEG"),
                            ("z16", "z16"),
                            ("原生暗色栅格基准；不支持暗色的其他栅格源亦回退至此", "Native dark raster baseline; unsupported raster sources fall back here"),
                        ],
                        [
                            ("<code>openstreetmap</code> / <code>opentopomap</code> / <code>google</code>", "<code>openstreetmap</code> / <code>opentopomap</code> / <code>google</code>"),
                            ("在线栅格 PNG / JPEG", "Online raster PNG / JPEG"),
                            ("z19 / z17 / z20", "z19 / z17 / z20"),
                            ("开启 Dark Mode Map 时自动切至 <code>arcgis-dark</code>，绝不对图面施加反色滤镜", "Switches to <code>arcgis-dark</code> when Dark Mode Map is enabled; no CSS invert"),
                        ],
                        [
                            (f"<code>Topo Vector</code> / <code>Aero</code>（默认） {role('v122', 'v123–v125 矢量', 'v123–v125 Vector')}", f"<code>Topo Vector</code> / <code>Aero</code> (default) {role('v122', 'v123–v125 Vector', 'v123–v125 Vector')}"),
                            ("OpenFreeMap MVT 矢量（需 WebGL）", "OpenFreeMap MVT vector (WebGL)"),
                            ("矢量连续超采", "Continuous vector"),
                            ("由 <code>buildOnlineVectorStyle</code> + <code>getVectorTerrainPaintSpec</code> 统一驱动日/夜样式并明确区分两种模式：<strong><code>Aero</code></strong> 屏蔽 <strong>8 类杂项源图层</strong>（<code>transportation</code>、<code>transportation_name</code>、<code>building</code>、<code>poi</code>、<code>park</code>、<code>landuse</code>、<code>aerodrome_label</code>、<code>housenumber</code>）与 <strong>28 个显式图层 ID</strong>，聚焦无缝水系、柔和国界与 z9+ 跑道；<strong><code>Topo Vector</code></strong> 则保留道路与建筑几何并配低干扰地形配色。二者均借 <code>resolveVectorTerrainInsertionIds</code> 按语义将山影/等高线严格插在最早可见 <code>water/waterway/aeroway</code> 图层之前、将等高线标注插在标签层之前", "Driven by <code>buildOnlineVectorStyle</code> &amp; <code>getVectorTerrainPaintSpec</code> with an explicit split between modes: <strong><code>Aero</code></strong> suppresses <strong>8 clutter source-layer categories</strong> (<code>transportation</code>, <code>transportation_name</code>, <code>building</code>, <code>poi</code>, <code>park</code>, <code>landuse</code>, <code>aerodrome_label</code>, <code>housenumber</code>) plus <strong>28 explicit layer ID patterns</strong> for clean water, subtle borders, and z9+ runways, whereas <strong><code>Topo Vector</code></strong> retains road and building geometry alongside topographic relief. Both call <code>resolveVectorTerrainInsertionIds</code> to place hillshade/contours semantically before the earliest visible <code>water/waterway/aeroway</code> layer and contour labels before label layers"),
                        ],
                        [
                            ("<code>terrain_terrarium</code>", "<code>terrain_terrarium</code>"),
                            ("AWS Terrarium RGB 高程 PNG", "AWS Terrarium RGB elevation PNG"),
                            ("z13（剖面采 z10）", "z13 (profile samples z10)"),
                            ("专供 MapLibre 山影/等高线与 Calc 地形剖面共享，独立 <code>demHot</code> 内存热缓存", "Shared by MapLibre hillshade/contours &amp; Calc terrain profile via dedicated <code>demHot</code> RAM cache"),
                        ],
                    ],
                ),
                interpret(
                    [
                        (
                            "三级优先级",
                            "3-Tier Priority",
                            "最多 8 个并发下载，按 <code>.visible &gt; .detail &gt; .preview</code> 排序，同级先进先出。Linux 和 Windows 使用独立工作线程，避免阻塞网络回调。384 个名额用满后，先淘汰最低优先级中等待最久的任务，不中断正在下载的瓦片。<code>/demand/{generation}/{consumer}</code> 为重叠区域保留 180 毫秒续期时间；所有视图都不再需要的旧任务才会取消。",
                            "Up to eight workers serve <code>.visible &gt; .detail &gt; .preview</code> in FIFO order within each class. Linux and Windows isolate blocking downloads from network callbacks. When all 384 slots are occupied, the oldest waiting job in the lowest priority class is evicted, not an active transfer. A new <code>/demand/{generation}/{consumer}</code> gives overlapping tiles 180 ms to renew before cancelling obsolete jobs with no remaining consumer.",
                        ),
                        (
                            "会话轮换防护",
                            "Session Rotation",
                            "每创建 <strong>48</strong> 个上游瓦片任务轮换 <code>URLSession</code>。请求超时 8 秒、资源超时 14 秒、失败冷却 8 秒。冷缓存请求不等待下载，优先显示可用父瓦片，否则立即返回带 <code>X-Map-Cache: QUEUED|PENDING</code> 的透明占位瓦片。",
                            "A new <code>URLSession</code> takes over after <strong>48</strong> download tasks. Timeouts are 8 s per request and 14 s per resource, with an 8 s failure cooldown. A cache miss does not block the map: it returns an eligible parent tile or a transparent placeholder marked <code>X-Map-Cache: QUEUED|PENDING</code>.",
                        ),
                        (
                            "清晰度 Offset",
                            "Clarity Offset",
                            "<code>Offset 0</code> 在 DPR ≥ 1.5 且非省流量模式下自适应 +1；<code>−1</code> 节省流量，<code>+1/+2</code> 锁定更高源级别（受图源上限约束），Canvas backing store 同步放大至 <code>min(2^offset, DPR)</code> 杜绝 Retina 二次降采样。Offset 只影响底图细腻度，绝不改变地理缩放或航路标签尺寸。",
                            "<code>Offset 0</code> adapts +1 when DPR ≥ 1.5 and Data Saver is off; <code>−1</code> saves bandwidth while <code>+1/+2</code> lock higher source levels (clamped to provider maxZoom) with Canvas backing store scaled by <code>min(2^offset, DPR)</code> to eliminate Retina double-downsampling without altering map scale or label size.",
                        ),
                    ],
                    "为什么这样调度？",
                    "Why This Scheduling Pipeline?",
                ),
            ]),
        },
        {
            "id": "sec-02",
            "num": "02",
            "kicker_zh": "02 · 连续浮点相机与渐进栅格管线",
            "kicker_en": "02 · Continuous Camera & Progressive Raster Pipeline",
            "title_zh": "camera.js 浮点投影原点与 raster.js cover→detail→refine",
            "title_en": "Floating-Point Origin in camera.js & cover→detail→refine in raster.js",
            "body": "\n".join([
                abstract(
                    "标准 Leaflet 默认以离散步进缩放并在 <code>viewprereset</code> 时清空画布，导致高频触控板/双指缩放闪烁露白。SimNav 通过 <code>map/camera.js</code> 接管连续浮点投影原点，并由 <code>map/raster.js</code> 在同一瓦片槽位内依次完成 <strong>cover（同源概览/父图兜底）→ detail（标准清晰度）→ refine（高分细化）</strong> 的无缝像素替换。",
                    "Stock Leaflet snaps zoom levels and wipes canvases on <code>viewprereset</code>, causing flicker during smooth trackpad or pinch gestures. <code>map/camera.js</code> unifies continuous floating-point zooming around one world-pixel origin while <code>map/raster.js</code> upgrades each slot smoothly across <strong>cover → detail → refine</strong> without blanking decoded pixels.",
                ),
                p_bi(
                    "同名重导产生新的资源身份。页面把 <code>tile_id</code> 与修订号写入瓦片地址，旧请求不改读另一窗口的当前包。用户指定的离线来源优先于暗色偏好：无暗色栅格时保留原包，不在线补图。任务进度按 <code>transfer_id</code> 读取，回前台核对终态，避免反复枚举全部图包。",
                    "Reimporting a name creates a new resource identity. Requests carry a <code>tile_id</code> and revision rather than following another window’s active package. Explicit offline selection takes precedence over dark styling: a raster without a dark variant stays offline. Progress reads by <code>transfer_id</code> and reconciles on return to the foreground without continuously listing every package.",
                ),
                diagram(
                    "fig-04",
                    "连续浮点相机与混合叠加层渲染管线：camera.js 统一世界原点驱动 MapLibre（GL z = Leaflet z − 1）与渐进栅格底图，上方承载 Canvas 航路/跑道 + sprites.js SVG 符号 + 设备自适应文字（SVG / Direct Canvas / CanvasInk LRU）+ label-layout.js z6–z12 避让及 SNM1 解码。",
                    "Continuous floating-point camera and hybrid overlay pipeline: camera.js synchronizes MapLibre (GL z = Leaflet z − 1) and progressive raster tiles beneath a three-layer navigation surface (Canvas geometry + sprites.js SVG symbols + adaptive text) plus label-layout.js z6–z12 staging and SNM1 decoding.",
                    [
                        ("blue", "相机与手势输入", "Camera &amp; Gesture Input"),
                        ("teal", "栅格/矢量同步引擎", "Raster &amp; Vector Sync"),
                        ("violet", "三层混合导航叠加", "3-Layer Hybrid Overlay"),
                        ("amber", "SNM1 压缩与图集缓存", "SNM1 &amp; Atlas Cache"),
                    ],
                ),
                method_pair([
                    (
                        "连续相机内核",
                        "camera.js",
                        "滚轮、触控板与双指捏合绕同一未取整的浮点锚点连续变焦，每帧仅调用一次 Leaflet 触摸预览并在空闲或手势交接时提交；滚轮停下不提前打断鼠标按住拖动，双指松开一指后剩余单指无缝交还原拖动处理器，且双指捏合通过 <code>isInteractiveMapSurfaceTarget</code> 严格要求两根触点均落在地图交互画布内（拒绝侧栏/滑块 + 地图的跨区误触）；地图捕获阶段的连击（<code>detail &gt; 1</code>）抑制先排除交互控件，确保快速连续点击 <code>+/−</code> 按钮完整送达缩放累积器；保留非 pinch 最终提交防止离线图停留在旧级别。所有对 Leaflet 1.9 内部钩子的依赖均集中在本文件内。",
                        "Wheel, trackpad, and pinch gestures zoom continuously around one unrounded anchor, invoking Leaflet's touch preview once per frame and committing on idle or handoff. Wheel stop never aborts a held mouse drag, releasing one finger of a pinch hands off cleanly to single-finger pan, and pinch detection enforces <code>isInteractiveMapSurfaceTarget</code> on both touches so sidebar/slider + map touches never hijack pinch zoom. The map container's capture-phase rapid-click (<code>detail &gt; 1</code>) suppression excludes interactive controls first so rapid <code>+/−</code> clicks reach the zoom accumulator cleanly, and non-pinch final commits always fire so offline maps never stick at an old level. All Leaflet 1.9 internal hooks stay isolated in this single adapter.",
                    ),
                    (
                        "渐进栅格替换",
                        "raster.js",
                        "拦截会清空画布的 <code>viewprereset</code> 路径，保留前一网格与同源低优先级概览（比显示缩放低约 5 级、最低 z1、每边最多多取 1 格，仅在视角稳定后换级）。在拉取新瓦片前先批量调用 <code>GET /api/map-cache/ready</code>（最多 96 项，按序返回目标就绪 <code>0</code>、父图可用 <code>1</code>、未缓存 <code>−1</code>），严格校验 PNG/JPEG 字节头拒绝把 1×1 占位图或 <code>QUEUED/PENDING</code> 误判为已覆盖，用 <code>createImageBitmap</code> 解码后立即 <code>close()</code> 释放显存。",
                        "Intercepts canvas-clearing <code>viewprereset</code> paths and preserves previous grids plus a same-origin overview (≈5 levels below view zoom, min z1, max 1-tile margin, updated only when settled). Probes <code>GET /api/map-cache/ready</code> in batches of up to 96 tiles (returning <code>0</code> target hit, <code>1</code> parent hit, <code>−1</code> miss), validates PNG/JPEG headers so 1×1 placeholders never count as decoded coverage, and calls <code>ImageBitmap.close()</code> immediately after drawing.",
                    ),
                ]),
            ]),
        },
        {
            "id": "sec-03",
            "num": "03",
            "kicker_zh": "03 · MapLibre 矢量运行时与原生暗色航空样式",
            "kicker_en": "03 · MapLibre Vector Runtime & Native Dark Aviation Styles",
            "title_zh": "GL z = Leaflet z − 1 精确对齐与 dem-shared 地形山影",
            "title_en": "Exact GL z = Leaflet z − 1 Sync & Shared dem-shared Terrain",
            "body": "\n".join([
                inbrief(
                    "<code>map/vector-runtime.js</code> 按需懒加载本地打包的 <code>maplibre-gl</code>（5.11.0）、<code>pmtiles</code> 与 <code>maplibre-contour</code>（零 CDN）。在保持 Leaflet 为唯一主相机与手势真值的前提下，实现 WebGL 矢量底图与航路叠加层的亚像素锁步同步；5.11 的本地字体 fallback 让离线 MVT 可显示地名而不请求远程 glyph。",
                    "<code>map/vector-runtime.js</code> lazily loads vendored <code>maplibre-gl</code> (5.11.0), <code>pmtiles</code> and <code>maplibre-contour</code> with zero CDN calls, keeping Leaflet as the single camera source of truth while locking WebGL vector tiles to navigation overlays at sub-pixel precision. MapLibre 5.11 local font fallback keeps offline MVT labels available without remote glyph requests.",
                ),
                interpret(
                    [
                        (
                            "缩放级差与中断滑行",
                            "Zoom Formula &amp; Glide Lifecycle",
                            "Leaflet 在 z0 定义世界尺寸为 <strong>256 px</strong>，而 MapLibre GL 定义为 <strong>512 px</strong>，因此 <code>connectVectorCamera</code> 恒定维持 <code>GL z = Leaflet z − 1</code>。帧间残差以瞬时 CSS <code>translate3d / scale</code> 补偿，并在 GL <code>render</code> 事件与隐藏态归零；按钮缩放（<code>+/−</code>）与双击缩放桥接至目标累积式 <strong>160 ms</strong> 三次缓出滑行，避免连续点击触发 <code>_stop()</code>/<code>zoomend</code> 风暴并消除传统 250 ms 叠加层滞后。若滑行途中被拖拽或平移打断，<code>cancelGlide</code> 严格收敛已开始的缩放状态并精确触发单次 <code>zoomend</code>，防止 Leaflet <code>worldCopyJump</code> 世界宽度记账与下游消费者遗漏缩放结束事件。",
                            "Because Leaflet uses a <strong>256 px</strong> world at z0 while MapLibre GL uses <strong>512 px</strong>, <code>connectVectorCamera</code> enforces <code>GL z = Leaflet z − 1</code>. Sub-frame residuals are compensated via instantaneous CSS <code>translate3d / scale</code> and zeroed on GL <code>render</code> or hide; button (<code>+/−</code>) and double-click zooms bridge to a target-accumulating <strong>160 ms</strong> cubic ease-out glide—preventing rapid-tap <code>_stop()</code>/<code>zoomend</code> storms and eliminating 250 ms overlay lag. When dragging or panning interrupts an active glide, <code>cancelGlide</code> closes the in-progress zoom cleanly with a single <code>zoomend</code> so Leaflet's <code>worldCopyJump</code> bookkeeping and listeners never lose sync.",
                        ),
                        (
                            "Aero vs Topo 矢量分化与语义排序",
                            "Aero vs. Topo Styling &amp; Semantic Ordering",
                            f"{role('v122', 'v123–v125 升级', 'v123–v125 Upgrade')} 首次启动、图源偏好无效或重置设置时使用 <code>Aero</code>。既有选择与离线模式不变。在线矢量图加载失败时仅临时回退至 ArcGIS，不改写偏好。在线 OpenFreeMap 由 <code>buildOnlineVectorStyle</code> 与 <code>getVectorTerrainPaintSpec</code> 明确分化两种模式：<strong><code>Aero</code></strong> 通过 8 类 <code>AERO_SUPPRESSED_SOURCE_LAYERS</code>（<code>transportation</code>、<code>transportation_name</code>、<code>building</code>、<code>poi</code>、<code>park</code>、<code>landuse</code>、<code>aerodrome_label</code>、<code>housenumber</code>）与 28 个 <code>AERO_SUPPRESSED_LAYER_IDS</code> 隐藏地面道路、建筑、POI 与杂项标签；<strong><code>Topo Vector</code></strong> 保留道路与建筑几何。离线 Atlas 仍以 Aero 为默认，也可选择地形矢量调色，并按包内 DEM 开启本地 hillshade；离线样式省略 glyph URL，5.11 使用系统字体显示标签。",
                            f"{role('v122', 'v123–v125 Upgrade', 'v123–v125 Upgrade')} First launch, invalid preferences and a settings reset select <code>Aero</code>. Existing choices and offline mode are preserved. Online vector failure temporarily falls back to ArcGIS without changing the saved preference. Online OpenFreeMap uses <code>buildOnlineVectorStyle</code> and <code>getVectorTerrainPaintSpec</code> for distinct Aero and Topo styles: <strong>Aero</strong> hides clutter via 8 <code>AERO_SUPPRESSED_SOURCE_LAYERS</code> and 28 explicit <code>AERO_SUPPRESSED_LAYER_IDS</code>, while <strong>Topo Vector</strong> retains roads and buildings. Offline Atlas also defaults to Aero, offers a terrain-vector palette and optional local hillshade when its package contains DEM. Offline styles omit glyph URLs and use system fonts for labels.",
                        ),
                        (
                            "真实基础瓦片就绪与严格离线恢复",
                            "Genuine Tile Readiness &amp; Strict Offline Recovery",
                            "当前版本优先检查 MapLibre 的 <code>style.tileManagers</code>，兼容旧版 <code>style.sourceCaches</code>，仅在两者均无法检查基础矢量源时回退到 <code>queryRenderedFeatures()</code>。地形和等高线不计入就绪判据。升级 MapLibre 时须重测这两处内部接口。选择<strong>离线地图</strong>但无可用包时，卸载原在线底图并保留本地导航叠加层。离线矢量故障、缺少本地 DEM 或 WebGL 上下文持续丢失时不启用在线回退。",
                            "The current version checks MapLibre’s <code>style.tileManagers</code> first, then legacy <code>style.sourceCaches</code>. It falls back to <code>queryRenderedFeatures()</code> only if neither exposes a base-vector source. Terrain and contours do not count. Retest these private interfaces on MapLibre upgrades. Choosing <strong>Offline</strong> without a usable package removes the previous online map but preserves local navigation overlays. Offline vector failures, missing local DEM and persistent WebGL context loss do not trigger online fallback.",
                        ),
                        (
                            "署名、控件与定位读数",
                            "Credits, Controls &amp; Fix Readouts",
                            "Leaflet 署名独占左下角。图幅宽度 ≤880 px 或高度 ≤440 px 时，以 <strong>ⓘ</strong> 展开来源；点击外部或按 Esc 关闭。跟飞、放大与缩小保持在右下角。定位精度读数按图幅收窄，极窄且低矮时优先保留水平和垂直精度。",
                            "Leaflet credits use the lower-left corner. At map widths ≤880 px or heights ≤440 px, use <strong>ⓘ</strong> to view sources and tap outside or press Escape to close. The Moving Map and zoom controls stay at lower right. Fix readouts prioritise horizontal and vertical accuracy on very narrow, short maps.",
                        ),
                        (
                            "共享地形源",
                            "Shared DEM",
                            "山影与等高线复用单一 Terrarium 源 <code>dem-shared</code>。<code>createTerrainSource</code> 通过 Worker 引导补丁 <code>installTerrainFetch</code> 拦截后端返回的 <code>X-Map-Cache: QUEUED/PENDING</code> 占位响应并按 <code>X-Map-Retry-After-Ms</code> 退避重试，避免 MapLibre 将透明 1×1 占位图解码为假海平面高程撕裂等高线。",
                            "Hillshade and contour lines share one Terrarium source (<code>dem-shared</code>). <code>createTerrainSource</code> injects an <code>installTerrainFetch</code> Worker bootstrap that detects <code>QUEUED/PENDING</code> placeholders and backs off per <code>X-Map-Retry-After-Ms</code> so transparent tiles never decode as bogus sea-level elevation spikes.",
                        ),
                    ],
                    "矢量内核四大关键不变量",
                    "Four Critical Vector-Runtime Invariants",
                ),
            ]),
        },
        {
            "id": "sec-04",
            "num": "04",
            "kicker_zh": "04 · 混合导航叠加层与分级标签避让",
            "kicker_en": "04 · Hybrid Navigation Overlays & Staged Label Layout",
            "title_zh": "三层绘制路径自适应与 z6–z12 单调密度分级",
            "title_en": "Device-Adaptive Three-Layer Rendering & z6–z12 Monotonic Staging",
            "body": "\n".join([
                p_bi(
                    "高密度空域（如法兰克福 EDDF 或北京 ZBAA）单视口可同时包含数千航段与上千导航点。<code>map/navigation.js</code>、<code>map/sprites.js</code> 与 <code>map/label-layout.js</code> 通过共享世界像素原点与分层渲染策略，在不牺牲任何点击精度或航点形状保真度的前提下，将空闲 WebContent CPU 降至 0% 并在移动/桌面全端保持跟手。",
                    "Dense terminal areas such as Frankfurt (EDDF) or Beijing (ZBAA) contain thousands of airway segments and fixes in one frame. <code>map/navigation.js</code>, <code>map/sprites.js</code>, and <code>map/label-layout.js</code> share one world-pixel origin with device-adaptive text rendering to sustain crisp hit-testing and 0% idle WebContent CPU across phones, tablets, and desktops.",
                ),
                table(
                    [
                        ("渲染层 / 设备档位", "Layer / Device Tier"),
                        ("实现模块与渲染载体", "Module &amp; Surface"),
                        ("内存预算与核心约束", "Budget &amp; Invariants"),
                    ],
                    [
                        [
                            ("底层线网与单向箭头", "Base Lines &amp; One-Way Darts"),
                            ("<code>map/navigation.js</code> + <code>map/airways.js</code>（密集线网单底层 Canvas）", "<code>map/navigation.js</code> + <code>map/airways.js</code> (dense geometry on one Canvas)"),
                            ("绘制航路、跑道、ILS 线与两阶段合批单向航路实心飞镖箭头（<code>strokeArrows()</code>，支持 <code>SNM1</code>/JSON，自默认 z6.5 / 选中 z4.5 启用）；最终徽标边界经空间栅格供箭头避让。Mac Catalyst 的稀疏计划/程序与宽点击路径使用边界较小的 Leaflet SVG；高流量机场/导航点标记和全高密度航网维持自适应 Canvas/SVG，避免把每个点复制为独立高开销节点。", "Dense airway lines and high-volume airport/navigation symbols retain their adaptive Canvas/SVG renderers. On Mac Catalyst, sparse plan/procedure strokes and wide hit paths use bounded Leaflet SVG surfaces instead of oversized padded retina canvases."),
                        ],
                        [
                            ("导航符号图层", "Navigation Symbols"),
                            ("<code>map/sprites.js</code>（每类单无笔触 SVG 路径 + <code>marker-mid</code>）", "<code>map/sprites.js</code> (per-kind strokeless SVG path + <code>marker-mid</code>)"),
                            ("严格保留首尾哨兵点以触发 <code>marker-mid</code> 落定固定朝向符号；航点不随几何放大，形状与命中框 100% 一致", "Preserves sentinel endpoints for <code>marker-mid</code> orientation; fixed-size symbols never distort under zoom and stay pixel-aligned with hit boxes"),
                        ],
                        [
                            ("手机 / ≤50 万 CSS px 文字", "Phone / ≤500k CSS px Text"),
                            ("<code>VectorInk</code>（按字体/语义分批 SVG 文字）", "<code>VectorInk</code> (batched SVG text by font/semantic)"),
                            ("条件 <code>device === 'phone' || screenArea &lt;= 500000</code>；规避 iOS 移动端位图图集开销并支持 <code>getStartPositionOfChar</code> 精确字符回归", "Triggered when <code>device === 'phone' || screenArea &lt;= 500000</code>; avoids mobile atlas churn and enables exact <code>getStartPositionOfChar</code> audits"),
                        ],
                        [
                            ("大屏 iPad 文字", "Large iPad Text"),
                            ("<code>CanvasInk</code> 直接 Canvas 绘字（无页缓存）", "<code>CanvasInk</code> direct Canvas draw (uncached)"),
                            ("<code>platform === 'ios'</code> 且面积 &gt; 50 万 CSS px 直接重放同源文字指令，平衡内存与 Retina 清晰度", "For <code>platform === 'ios'</code> above 500k CSS px, replays unified drawing commands directly for crisp Retina clarity within iOS memory limits"),
                        ],
                        [
                            ("Mac / Local Web 大屏文字", "Mac / Local Web Text"),
                            ("<code>CanvasInk</code> 分页图集 LRU", "<code>CanvasInk</code> paged glyph atlas LRU"),
                            ("按 <code>32 MiB / (pageW × pageH × 4 × ratio²)</code> 严格限定图集页数上限，跨主题/DPR 自动重建", "Strictly caps glyph atlas pages to <code>32 MiB</code> total RGBA bytes; rebuilds cleanly on theme or DPR change"),
                        ],
                    ],
                ),
                h3_bi("叠加层密度：五档调节", "Overlay Density: Five Levels"),
                p_bi(
                    "点击地图左侧工具栏底部的滑杆图标，或打开<strong>设置 → 地图选择 → 叠加层密度</strong>。<code>−2 / −1</code> 减少航点、文字和方向箭头，<code>0</code> 保留默认布局，<code>+1 / +2</code> 显示更多。两个入口同步，本机偏好键为 <code>navplannerMapOverlayDensity</code>。重置设置或读到无效值时恢复 <code>0</code>。",
                    "Use the sliders button at the bottom of the left map toolbar or <strong>Settings → Map Selection → Overlay density</strong>. <code>−2 / −1</code> reduce fixes, labels and direction arrows, <code>0</code> retains the default layout, and <code>+1 / +2</code> show more. Both controls share <code>navplannerMapOverlayDensity</code> in local storage. A reset or invalid value restores <code>0</code>.",
                ),
                p_bi(
                    "切档复用当前视口的导航数据，重新排布可见图层，不改变地理缩放、投影、符号大小或已规划航路。<code>chartDetail()</code> 在连续缩放级别间插值屏幕间距，再应用 −2 至 +2 密度偏移。航段徽标按投影后的线段等距幂二分布并裁剪至视口内；即使数据库未提供标签候选或整段中点在屏外，长而可见的航段仍有稳定编号。平移/缩放时徽标、弹窗锚点、点击命中始终对应同一段航路。近场最小间距与文字碰撞仍受保护。",
                    "Changing levels reuses current viewport data without changing the camera or route. <code>chartDetail()</code> interpolates screen spacing across fractional zoom levels, then applies the signed density offset. Projected airway segments receive dyadic, evenly spaced label candidates clipped to the viewport, so long visible legs remain labeled when the database supplies no hint or the whole-segment midpoint lies offscreen. Pan/zoom, visible badge, popup anchor and hit testing stay attached to the same segment; close-up spacing floors and text collisions remain guarded.",
                ),
                h3_bi("航路检索、断点与弹窗端点（v131）", "Airway Lookup, Section Breaks & Popup Endpoints (v131)"),
                p_bi(
                    "数据库可将长跨海航段的入航距离记在起点或终点；地图索引和规划器在两端核对该值，并以序号差的溢出安全运算、距离上限和极区跨缝守卫断开不连续子航段。航路端点的航线关联会校验真实坐标（包括日期线两侧的 ±180°），不再把远处同名点的航线挂到该点弹窗。搜索亦保留同类同名但坐标不同的结果。点击航段徽标会高亮并打开正确航段与区域详情。",
                    "Databases attach published inbound distance to different ends of long oceanic segments; the map index and planner check both endpoints and apply overflow-safe sequence gaps, distance caps and polar-seam guards. Popup connections require the actual endpoint coordinates (including ±180° copies), avoiding route associations from distant same-name fixes. Search retains distinct coordinates with the same kind/name, and badge clicks open the correct segment and area detail.",
                ),
                h3_bi("z6–z12 单调要素分层与标签避让规则（label-layout.js）", "z6–z12 Monotonic Staging & Label Avoidance (label-layout.js)"),
                table(
                    [
                        ("缩放档位", "Zoom Level"),
                        ("增量解锁要素与密度规则", "Staged Features &amp; Spacing Rules"),
                    ],
                    [
                        [
                            ("<strong>&lt; z6</strong>", "<strong>&lt; z6</strong>"),
                            ("使用 <code>airways=packed-v1</code> 52B 二进制协议；+1 / +2 档为可读航段增加稀疏编号，其他档仅显示航路骨干；低倍多世界单次光栅化后平铺复用", "Airway backbone via <code>airways=packed-v1</code> 52B binary protocol; +1 / +2 add sparse badges on readable legs; single-world rasterization tiled across multi-world views"),
                        ],
                        [
                            ("<strong>z6 – z8</strong>", "<strong>z6 – z8</strong>"),
                            ("切换 JSON 完整叠加层；按屏幕像素间距过滤同类点、文字与重复航路徽标；优先排布机场/台站，再排航路与交叉点", "Switches to JSON overlays; enforces screen-pixel spacing for same-type fixes and repeated airway badges; prioritizes airports/navaids over intersections"),
                        ],
                        [
                            ("<strong>z9</strong>", "<strong>z9</strong>"),
                            ("开始显示 <strong>终端航点（Terminal Waypoints）</strong> 与可辨跑道几何", "Unlocks <strong>Terminal Waypoints</strong> and discernible runway footprints"),
                        ],
                        [
                            ("<strong>z10</strong>", "<strong>z10</strong>"),
                            ("开始绘制 <strong>ILS 进近航向台延长线</strong>", "Unlocks <strong>ILS localizer course lines</strong>"),
                        ],
                        [
                            ("<strong>z11</strong>", "<strong>z11</strong>"),
                            ("叠加 <strong>跑道编号标签</strong>（保持机场/跑道/台站高优先级）", "Adds <strong>runway designator labels</strong> while preserving high-priority hierarchy"),
                        ],
                        [
                            ("<strong>≥ z12</strong>", "<strong>≥ z12</strong>"),
                            ("显示 <strong>ILS 标识</strong>，保留最小航点间距以避免重合", "Shows <strong>ILS identifiers</strong> while retaining minimum fix spacing to limit duplication"),
                        ],
                    ],
                    note=(
                        "避让与命中不变量：导航点本体永不移动，仅标签可试排相邻方位；航路徽标仅沿所属航段投影滑动并避开字框与符号中心；主要导航文字最多允许 15% 重叠（背景文字与其他文字或计划航路碰撞即避让），程序卡片始终保留并取最小代价方位；点击与键盘焦点永远绑定当前可见要素。",
                        "Avoidance &amp; hit invariants: waypoint symbols never move—only labels probe neighbor slots; airway badges slide strictly along their projected segment; primary nav text caps overlap at 15% (background text avoids other text and the planned route); procedure cards are always kept at minimum-cost placement; pointer/keyboard hits always match visible elements.",
                    ),
                ),
            ]),
        },
        {
            "id": "sec-05",
            "num": "05",
            "kicker_zh": "05 · SNM1 二进制压缩航路协议",
            "kicker_en": "05 · SNM1 Binary Packed Airways Protocol",
            "title_zh": "每条航段 52 字节：零逐条 JSON 解析的低缩放加速",
            "title_en": "52 Bytes per Segment: Zero Per-Row JSON Parsing Below z6",
            "body": "\n".join([
                p_bi(
                    "全球低缩放视图（<code>z &lt; 6</code>）可覆盖数万条航路航段。若以传统 JSON 对象数组序列化并由 JS 逐条解析，不仅传输体积庞大，还会引发显著 GC 停顿。<code>OverlayIndex.swift</code> 在 <code>/api/nav-overlay?airways=packed-v1</code> 下直接吐出小端二进制流 <code>SNM1</code>（<code>application/octet-stream</code>），前端 <code>map/airways.js</code> 通过 <code>DataView</code> 零拷贝读取坐标并仅为可读编号候选和用户点选的航段按索引组装详情对象。",
                    "Global views below <code>z6</code> span tens of thousands of airway segments. Serializing and parsing per-segment JSON objects adds transfer overhead and GC churn. Under <code>airways=packed-v1</code>, <code>OverlayIndex.swift</code> emits a compact little-endian binary stream (<code>SNM1</code>) decoded zero-copy via <code>DataView</code> in <code>map/airways.js</code>; string metadata is hydrated lazily only for readable badge candidates and clicked segments.",
                ),
                table(
                    [
                        ("区段", "Region"),
                        ("字节偏移", "Byte Offset"),
                        ("类型（小端）", "Type (Little-Endian)"),
                        ("字段含义与校验", "Field &amp; Validation"),
                    ],
                    [
                        [("文件头", "Header"), ("<code>0..3</code>", "<code>0..3</code>"), ("<code>UInt32</code>", "<code>UInt32</code>"), ("魔数 <code>0x314D4E53</code>（ASCII <code>\"SNM1\"</code>）", "Magic <code>0x314D4E53</code> (ASCII <code>\"SNM1\"</code>)")],
                        [("文件头", "Header"), ("<code>4..7</code>", "<code>4..7</code>"), ("<code>UInt32</code>", "<code>UInt32</code>"), ("航段总数 <code>count</code>", "Segment count <code>count</code>")],
                        [("文件头", "Header"), ("<code>8..11</code>", "<code>8..11</code>"), ("<code>UInt32</code>", "<code>UInt32</code>"), ("请求代际号 <code>generation</code>（用于丢弃迟到响应）", "Request <code>generation</code> (drops stale responses)")],
                        [("文件头", "Header"), ("<code>12..15</code>", "<code>12..15</code>"), ("<code>UInt32</code>", "<code>UInt32</code>"), ("字符串表偏移 <code>stringsOffset</code>（强断言等于 <code>16 + count × 52</code>）", "String table offset (asserted <code>== 16 + count × 52</code>)")],
                        [("记录体 × count", "Record × count"), ("<code>+0..+31</code>（32 B）", "<code>+0..+31</code> (32 B)"), ("<code>4 × Float64</code>", "<code>4 × Float64</code>"), ("已解缠绕端点双精度坐标 <code>lat1, lon1, lat2, lon2</code>", "Unwrapped double-precision endpoints <code>lat1, lon1, lat2, lon2</code>")],
                        [("记录体 × count", "Record × count"), ("<code>+32..+47</code> + <code>+48..+51</code>（20 B）", "<code>+32..+51</code> (20 B)"), ("<code>5 × UInt32</code>", "<code>5 × UInt32</code>"), ("字符串池下标：<code>name</code>、<code>from</code>、<code>to</code>、<code>direction</code>、<code>area_code</code>", "String-pool indices: <code>name</code>, <code>from</code>, <code>to</code>, <code>direction</code>, <code>area_code</code>")],
                        [("尾部字符串表", "Trailing Strings"), ("<code>stringsOffset..EOF</code>", "<code>stringsOffset..EOF</code>"), ("UTF-8 JSON Array", "UTF-8 JSON Array"), ("去重字符串数组；整包仅执行一次 <code>JSON.parse</code>", "Deduplicated string array; single <code>JSON.parse</code> per response")],
                    ],
                    cls="numbers",
                    note=(
                        "多世界绘制优化：当低缩放视口包含多个地球副本且单世界尺寸 ≤ 1024 px 时，AirwayLines.paint 仅把物理航段光栅化到一张离屏世界 Canvas 再水平重复 drawImage，同时保留双精度空间网格（64 px 格网 + long 桶）供任意世界副本精确命中检测。",
                        "Multi-world optimization: when zoomed out with world width ≤ 1024 px, AirwayLines.paint rasterizes physical segments once to an offscreen world Canvas and tiles it via drawImage while keeping double-precision 64 px spatial cells + long-segment buckets for exact hit-testing across world copies.",
                    ),
                ),
            ]),
        },
        {
            "id": "sec-06",
            "num": "06",
            "kicker_zh": "06 · Offline Atlas、航空矢量与可选地形 DEM",
            "kicker_en": "06 · Offline Atlas, Aviation Vector & Optional Terrain DEM",
            "title_zh": "导入地图兼容、按区域打包、版本隔离与严格离线读取",
            "title_en": "Imported Map Compatibility, Regional Packages, Edition Isolation & Strict Offline Reads",
            "body": "\n".join([
                p_bi(
                    "<code>MapStore.swift</code> 同时管理既有的 PMTiles v3、MBTiles、SQLite / Legacy 目录导入资源，以及新的本机 <code>atlas_v2</code> 瓦片库。导入资源继续只读，校验魔数与元数据后严格区分 raster / MVT；Atlas 下载包则用 UUID、包成员关系与共享瓦片内容分开管理，不改写用户导入包。",
                    "<code>MapStore.swift</code> retains imported PMTiles v3, MBTiles, SQLite and legacy directory resources while adding the local <code>atlas_v2</code> tile library. Imports stay read-only and are classified from file magic and metadata; downloaded packages use UUID membership records over shared tile content without rewriting imported packages.",
                ),
                p_bi(
                    "从地图管理器打开<strong>离线出发检查</strong>，按生效计划核对主航路、端点和备降航段。有待计算的修改时，需先重算，才可检查或下载航路走廊；不会自动切为当前视野估算。Aero 矢量与可选地形分别列出缺口、可复用瓦片、预计新增网络用量和落盘需求。检查仅读取本机 Atlas 索引，不检查外部导入包，也不自动下载。版次或报价变化须重新核对。实际网络流量与缓存提升、复用和预留预算分开统计。",
                    "Open <strong>Offline preflight</strong> in the map manager to check the applied route, endpoints and alternate leg. Pending edits require recalculation before checking or downloading a corridor. The viewport is not automatically substituted. Aero vector tiles and optional terrain show separate gaps, reuse, estimated network transfer and disk requirements. The check reads the local Atlas index only; it does not inspect external imports or start downloads. Review a changed edition or quote before resuming. Network bytes exclude local cache promotion, reuse and reservations.",
                ),
                table(
                    [
                        ("资源类型", "Resource Type"),
                        ("读取与存储", "Read &amp; Storage"),
                        ("边界", "Boundary"),
                    ],
                    [
                        [
                            ("<strong>PMTiles v3</strong><br><code>.pmtiles</code>", "<strong>PMTiles v3</strong><br><code>.pmtiles</code>"),
                            ("校验 127 字节小端固定头（魔数 <code>\"PMTiles\"</code> + 版本 <code>3</code>）与 JSON 元数据", "Validates 127-byte little-endian header (<code>\"PMTiles\"</code> + v3) &amp; JSON metadata"),
                            ("作为用户导入的只读本地资源，经 HTTP Range 按需读取；不由内置下载器批量拉取", "User-imported, read-only local resource served by HTTP Range; not bulk-fetched by the app"),
                        ],
                        [
                            ("<strong>MBTiles</strong><br><code>.mbtiles</code>", "<strong>MBTiles</strong><br><code>.mbtiles</code>"),
                            ("只读 SQLite <code>tiles</code> / <code>metadata</code> 表查询 + TMS Y 轴翻转", "Read-only SQLite <code>tiles</code>/<code>metadata</code> lookup + TMS Y-flip"),
                            ("保留原格式、文件名与 provider 元数据；按需读取并解压 MVT PBF", "Preserves the original format, filename and provider metadata; reads and inflates MVT PBF on demand"),
                        ],
                        [
                            ("<strong>Offline Atlas</strong><br><code>atlas.sqlite</code>", "<strong>Offline Atlas</strong><br><code>atlas.sqlite</code>"),
                            ("SQLite WAL 单库存储；内容键为 XYZ + layer + provider edition，包只保存成员映射", "One SQLite WAL database; content keys include XYZ, layer and provider edition, while packages store membership"),
                            ("同一版本的矢量瓦片及 Terrarium PNG 可跨包复用；移除包后仅回收无人引用的内容。新版本不会误复用旧数据", "Vector tiles of the same edition and Terrarium PNGs deduplicate across packages; deletion reclaims only unreferenced content, and editions never mix"),
                        ],
                        [
                            ("<strong>区域覆盖规划</strong><br><code>View / Rectangle / Route</code>", "<strong>Coverage planning</strong><br><code>View / Rectangle / Route</code>"),
                            ("当前视野、手绘矩形或当前航路走廊；同一算法输出预览、预算、下载与包成员", "Current view, drawn rectangle or active route corridor; one calculation feeds preview, budget, download and membership"),
                            ("取消或中断保留已完成瓦片并可续传；无可用离线 tile 时返回缺失，不静默请求联网底图", "Completed tiles survive cancellation and interruption; missing offline tiles stay missing rather than silently requesting an online basemap"),
                        ],
                    ],
                ),
                inbrief(
                    "<code>OfflineCoverage</code> spherical-samples route segments, pads each by the selected 10 / 25 / 50 / 100 NM side width, unwraps the antimeridian and rejects unsupported polar caps. It enumerates parent zooms and deduplicates route intersections before reporting a conservative per-zoom estimate; the estimate is not a promise of compressed download size. The durable store keeps partial coverage resumable and migrates older atlases transactionally.",
                    "<code>OfflineCoverage</code> spherical-samples route segments, pads each by the selected 10 / 25 / 50 / 100 NM side width, unwraps the antimeridian and rejects unsupported polar caps. It enumerates parent zooms and deduplicates route intersections before reporting a conservative per-zoom estimate; estimates are not a guarantee of compressed transfer size. The durable store keeps partial coverage resumable and transactionally migrates older atlases.",
                ),
                p_bi(
                    "默认离线样式为航空矢量；地形矢量调色和山影开关可单独选择。<code>MapLibre GL JS 5.11</code> 使用本地字体 fallback，离线样式不带远程 glyph URL；可选 Terrarium DEM 只在用户勾选后下载，供本地 hillshade 与计算剖面共用。缺失或超出包范围的 DEM 不从网络补取。",
                    "Aviation vector is the default offline style; terrain-vector colors and hillshade can be selected separately. <code>MapLibre GL JS 5.11</code> uses local font fallbacks for styles with no remote glyph URL. Terrarium DEM downloads only when selected and is shared by local hillshade and calculation profiles; missing or uncovered DEM tiles are never fetched from the network.",
                ),
                p_bi(
                    "OpenFreeMap 的现行服务条款要求每次由用户发起的离线下载不超过 3,000 张矢量瓦片且不超过 50 MB，最多 4 个并发请求，并用可识别应用的 User-Agent。Atlas 用可靠的 Content-Length 预留在途预算；长度未知时按每瓦片上限预留，并再次按实际收到字节硬性限额。超出范围需由用户分次启动独立下载。Terrarium DEM 来自 AWS Terrain Tiles，使用单独的 3,000 张 / 250 MB 本机预算与来源署名。不会批量下载 OSM 公共标准瓦片。",
                    "OpenFreeMap's current Terms of Service limit each user-started offline download to 3,000 vector tiles and 50 MB, at most four concurrent requests, and an identifying User-Agent. Atlas reserves reliable Content-Length values, reserves the per-tile ceiling when length is unknown, and also caps bytes actually received. Larger coverage requires separate user-started downloads. Terrarium DEM comes from AWS Terrain Tiles with a separate local 3,000-tile / 250 MB budget and source credits. Public OSM standard tiles are not bulk-downloaded.",
                ),
                p_bi(
                    "预览不下载网络地图瓦片：它用随包的公有领域 Natural Earth 1:110m 陆地轮廓做轻量定位图层；覆盖数量、范围与费用估算统一由 Swift 的球面采样器计算。SQLite WAL 数据库按 XYZ、DEM / 矢量层和地图版本去重；包只保存成员映射，航路点不会写入离线包。选择已有全覆盖时无需联网；部分包在同一版本下续传，若服务版本改变，重新估算后再继续，已保存瓦片不会被静默改绑。没有 DEM 的包会禁用地形阴影，离线计算剖面只读本地 Terrarium 数据。",
                    "The picker downloads no preview tiles. It uses bundled public-domain Natural Earth 1:110m land outlines; Swift's spherical sampler is the single source for coverage and budget. A SQLite WAL store deduplicates by XYZ, vector/DEM layer and edition; packages keep membership only, not route waypoints. Fully covered selections need no network. Partial packages resume on a pinned edition; after a provider rotation, revised estimates are shown before proceeding and saved tiles are not silently rebound. Relief is disabled for packages without DEM, and offline profile sampling reads only local Terrarium data.",
                ),
                p_bi(
                    "审阅依据（访问日期 2026-12-28）：<a href=\"https://openfreemap.org/tos/\">OpenFreeMap Terms of Service</a>、<a href=\"https://registry.opendata.aws/terrain-tiles/\">AWS Terrain Tiles Registry</a>、<a href=\"https://github.com/tilezen/joerd/blob/master/docs/attribution.md\">Tilezen / Mapzen Terrain attribution</a>、<a href=\"https://operations.osmfoundation.org/policies/tiles/\">OpenStreetMap Tile Usage Policy</a> 和 <a href=\"https://www.naturalearthdata.com/about/terms-of-use/\">Natural Earth Terms of Use</a>。这些通用地图与 DEM 不等于经认证的航空航图，也不保证用于地形净空或实际飞行导航。",
                    "Research sources checked 2026-12-28: <a href=\"https://openfreemap.org/tos/\">OpenFreeMap Terms of Service</a>, <a href=\"https://registry.opendata.aws/terrain-tiles/\">AWS Terrain Tiles Registry</a>, <a href=\"https://github.com/tilezen/joerd/blob/master/docs/attribution.md\">Tilezen / Mapzen Terrain attribution</a>, <a href=\"https://operations.osmfoundation.org/policies/tiles/\">OpenStreetMap Tile Usage Policy</a> and <a href=\"https://www.naturalearthdata.com/about/terms-of-use/\">Natural Earth Terms of Use</a>. These general map and DEM data are not certified aeronautical charts and do not guarantee terrain clearance or real-flight navigation suitability.",
                ),
            ]),
        },
    ],
}
