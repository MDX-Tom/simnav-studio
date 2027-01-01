"""Volume 4 · Route Engine, Procedure Geometry & Flight Calculation (docs/planner-calc.html)."""

from __future__ import annotations

from . import (
    abstract,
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
    "id": "planner-calc",
    "slug": "planner-calc",
    "filename": "planner-calc.html",
    "num": "04",
    "short_zh": "航路与计算",
    "short_en": "Planner & Calc",
    "title_zh": "第 4 册 · 航路引擎、程序几何与飞行计算",
    "title_en": "Vol. 4 · Route Engine, Procedure Geometry & Flight Calculation",
    "summary_zh": "本地航路解析（别名/自定义坐标/绕飞/***）、A* 单向航路与跨日界线解缠绕、ARINC 424 RF/AF 弧线与 Procedure-First 轨迹拟合，以及 Calc 剖面、燃油、ALTN、CI、阶梯爬升与气象/DEM 融合模型。",
    "summary_en": "Local route resolution (aliases, custom coordinates, avoid fixes, ***), directional A* & antimeridian unwrapping, ARINC 424 RF/AF arcs & Procedure-First track matching, plus Calc profile, fuel, ALTN, CI, step climbs, and weather/DEM fusion.",
    "sections": [
        {
            "id": "sec-01",
            "num": "01",
            "kicker_zh": "01 · 本地航路解析、绕飞与自定义坐标",
            "kicker_en": "01 · Local Route Resolution, Avoid Fixes & Custom Coordinates",
            "title_zh": "从空白自动规划到可视化微调与五种经纬度自定义航点",
            "title_en": "From Blank Auto-Planning to Visual Editing & Five Lat/Lon Formats",
            "body": "\n".join([
                abstract(
                    "<code>PlannerCore/PlannerService.swift</code> 的 <code>routeResolvePayload</code> 在纯本地完成全部航路语法解析、跑道/程序自动衔接与航路图搜索。用户既可留空一键自动规划整条航线，也可用 <code>***</code> 只自动补全局部航段、声明 <code>avoid_fixes</code> 强制绕飞特定点位，或在跨洋航段直接键入五种标准经纬度坐标航点。",
                    "<code>PlannerService.routeResolvePayload</code> resolves every route locally—handling blank full auto-planning, <code>***</code> segment bridging, <code>avoid_fixes</code> exclusions, and five custom latitude/longitude waypoint notations for oceanic tracks without external servers.",
                ),
                p_bi(
                    "整栏输入 <code>DCT</code> 表示两端点直飞；留空表示自动规划。改动后上次绘制只供参照。复制读取草稿，.simnav 不附旧航线的阶梯高度；几何导出需先重算。对照框只列变化，时间和最低轮挡油量按统一无风条件估算。取消、失败或被后续编辑取代都不覆盖上次有效计划；撤销同时还原机场、程序和算量。导入前若已有未计算的输入，会提示替换。撤销与重做分别还原编辑内容和生效几何。计算时可以在同一个按钮位置停止请求。",
                    "Use <code>DCT</code> alone for a direct flight or leave the field blank for automatic routing. Edits leave the previous drawing for reference. Copy uses the draft; .simnav omits stale step overrides. Recalculate before exporting geometry. Review shows only changes and compares time and minimum block fuel in still air. Cancellation, failure or supersession preserves the applied plan. Undo restores airports, procedures and calculation settings together. Replacing an uncalculated draft requires confirmation. Undo and Redo preserve edits separately from the applied geometry. While calculating, the main button becomes Stop.",
                ),
                p_bi(
                    "空机场槽位可直达搜索。精确 IATA / ICAO 与航路解析使用同一机场映射。用 ↑ / ↓ 选择，Enter 确认，Esc 关闭。起降场选择跑道同步更新计划约束和程序筛选；手动机场、备降场的跑道选择仅筛选预览。",
                    "An empty airport slot opens search. Exact IATA and ICAO matches use the route planner’s airport mapping. Use ↑ / ↓ to navigate, Enter to select and Esc to close. Departure and arrival runways update the plan and filter procedures. Manual and alternate runway choices only filter the preview.",
                ),
                diagram(
                    "fig-05",
                    "本地航路规划 A* 与 Procedure-First 轨迹拟合原理：左侧展示航路词法解析、机场代码内存映射、绕飞/自定义坐标、A* 航路图搜索与跨 ±180° 解缠绕；右侧展示 FR24 稠密轨迹经实际机场回填、平行跑道中心线推断与完整 SID/STAR/APPROACH RF/AF 弧线优先拟合，再以 A* 桥接巡航段。",
                    "Local A* route planning and Procedure-First track matching: left shows token resolution, airport map lookup, avoid-fixes/custom coordinates, directional A*, and ±180° unwrapping; right shows FR24 dense track matching via actual-airport backfill, parallel runway centerline inference, full SID/STAR/APPROACH RF/AF fit, and enroute A* bridging.",
                    [
                        ("blue", "输入与词法解析", "Input &amp; Token Resolution"),
                        ("teal", "A* 与程序几何内核", "A* &amp; Procedure Kernel"),
                        ("violet", "FR24 轨迹输入", "FR24 Track Input"),
                        ("amber", "SQLite 航路与程序库", "SQLite Airway/Proc Tables"),
                    ],
                ),
                interpret(
                    [
                        (
                            "查找优先级",
                            "Lookup Precedence",
                            "<strong>起降点</strong>优先按机场 ICAO / IATA 内存索引解析，失败再回退普通点；<strong>航路中段 Token</strong> 则严格按 <code>机场 ICAO → Enroute Waypoint → Terminal Waypoint → VOR → NDB → 机场 IATA（兜底）</code> 顺序查找——因此如 <code>FRE</code> 同时作为 IATA 与航点时，航路中仍精确解析为航点（由 RouteParity 锁定）。",
                            "<strong>Departure / arrival</strong> resolve against the in-memory airport ICAO/IATA map first; <strong>mid-route tokens</strong> strictly follow <code>Airport ICAO → Enroute Waypoint → Terminal Waypoint → VOR → NDB → Airport IATA (fallback)</code>, guaranteeing ambiguous codes like <code>FRE</code> resolve as waypoints inside routes (locked by RouteParity).",
                        ),
                        (
                            "绕飞与可视化编辑",
                            "Avoid &amp; Visual Edit",
                            f"{role('v122', 'v122 新增', 'v122 New')} <code>/api/route/resolve</code>（GET 与 POST）新增可选参数 <code>avoid</code> / <code>avoid_fixes</code>；A* 扩展边与同航路贯通候选均跳过排除集合（非空排除集复用航路图但不污染默认缓存）。前端地图点位弹窗提供一键 <strong>+ 航路 / DCT / 绕飞</strong>，配合可折叠航路点编辑器与 <strong>ETOPS 60 / 120 / 180 分钟</strong>覆盖圈形成完整交互闭环。",
                            f"{role('v122', 'v122 New', 'v122 New')} <code>/api/route/resolve</code> (GET &amp; POST) accepts <code>avoid</code> / <code>avoid_fixes</code>, pruning excluded nodes across A* expansion without polluting default route caches. Map popups add one-click <strong>+ Route / DCT / Avoid</strong> actions alongside a collapsible Waypoint Editor and <strong>ETOPS 60 / 120 / 180 min</strong> rings.",
                        ),
                        (
                            "错误语义固化",
                            "Strict Error Semantics",
                            "多词航路中以 <code>DCT</code> 开头、缺少 <code>DCT</code> 目标、航路缺退出点或 <code>***</code> 缺终点时，检查结构化错误。自动规划绕飞后没有连续航路时，可能返回带 <code>warnings</code> 的直飞结果；不能只按 HTTP 状态判断是否已找到连续航路。",
                            "Check for structured errors on a leading or dangling <code>DCT</code> in a multi-token route, a missing airway exit or a dangling <code>***</code>. If avoidance leaves no connected route, automatic planning can return a direct leg with <code>warnings</code>. HTTP status alone does not establish route continuity.",
                        ),
                    ],
                    "航路词法与交互契约",
                    "Route Lexer & Interaction Contracts",
                ),
                h3_bi("v122 支持的五种自定义经纬度航点格式", "Five Custom Lat/Lon Waypoint Formats Supported in v122"),
                table(
                    [
                        ("格式类别", "Format Style"),
                        ("合法示例", "Valid Example"),
                        ("解析坐标（WGS-84）", "Parsed Coordinates (WGS-84)"),
                    ],
                    [
                        [("度分斜杠（ARINC / 海洋惯例）", "Deg-Min with slash"), ("<code>5030N/02000W</code>", "<code>5030N/02000W</code>"), ("<code>+50.5000°, −20.0000°</code>", "<code>+50.5000°, −20.0000°</code>")],
                        [("紧凑度分（无斜杠）", "Compact Deg-Min"), ("<code>5030N02000W</code>", "<code>5030N02000W</code>"), ("<code>+50.5000°, −20.0000°</code>", "<code>+50.5000°, −20.0000°</code>")],
                        [("半球前置度分", "Leading-hemisphere Deg-Min"), ("<code>N5030W02000</code> / <code>N5030/W02000</code>", "<code>N5030W02000</code> / <code>N5030/W02000</code>"), ("<code>+50.5000°, −20.0000°</code>", "<code>+50.5000°, −20.0000°</code>")],
                        [("整度海洋点", "Whole-degree oceanic"), ("<code>50N020W</code> / <code>50N/020W</code>", "<code>50N020W</code> / <code>50N/020W</code>"), ("<code>+50.0000°, −20.0000°</code>", "<code>+50.0000°, −20.0000°</code>")],
                        [("十进制度逗号对", "Decimal degree pair"), ("<code>50.5,-20.0</code>", "<code>50.5,-20.0</code>"), ("<code>+50.5000°, −20.0000°</code>", "<code>+50.5000°, −20.0000°</code>")],
                    ],
                ),
            ]),
        },
        {
            "id": "sec-02",
            "num": "02",
            "kicker_zh": "02 · A* 航路图搜索与跨 ±180° 解缠绕",
            "kicker_en": "02 · Airway Graph A* & Cross-Antimeridian Unwrapping",
            "title_zh": "1° 空间桶加速、单向航路约束与跨日界线几何",
            "title_en": "1° Spatial Buckets, One-Way Restrictions & Antimeridian Geometry",
            "body": "\n".join([
                inbrief(
                    "SimNav 在首次规划时从 <code>tbl_enroute_airways</code> 构建带 <code>nodesByIdent</code> 与 <strong>1° 空间分桶</strong> 的内存航路图，并将底层最短路搜索从朴素 Dijkstra 升级为保持最优性的 <strong>A* 算法</strong>（球面大圆距离作可采纳启发式函数）——真实 480 点样本的 Swift 匹配耗时由 <strong>77.45 s 骤降至 3.18 s</strong>。",
                    "On first resolution, SimNav builds an in-memory airway graph with <code>nodesByIdent</code> and <strong>1° spatial buckets</strong> from <code>tbl_enroute_airways</code>, replacing plain Dijkstra with admissible great-circle <strong>A* search</strong>—cutting real 480-point Swift matching latency from <strong>77.45 s down to 3.18 s</strong> while preserving optimality.",
                ),
                p_bi(
                    "同名航路按入口、出口坐标、发布分段、方向和后续连接判别，不使用首条同名记录。跨日界线沿短弧计算距离。遇同台 VOR / NDB 时，须有库内台站、地区和坐标依据才能选用航路发布的锚点，不放宽普通同名点的 0.5 NM 匹配距离。",
                    "Namesake airways are resolved by entry and exit coordinates, published section, direction and onward connectivity, not database order. Distances use the short arc across the date line. Paired VOR/NDB anchors require station, region and position evidence; the normal 0.5 NM identity tolerance is unchanged.",
                ),
                method_pair([
                    (
                        "单向与同分确定性",
                        "Direction &amp; Tie-Break",
                        "建图严格按 <code>route_identifier + seqno</code> 分段并遵守 PMDG <code>direction_restriction</code>（单向航段仅建合法方向边）；输出计划航段时，<code>legRelativeAirwayDirection</code> 与 <code>combineAirwayLegDirections</code> 将数据库限制换算为相对当前航段行进方向的语义值——<code>F</code>（顺向单行）、<code>B</code>（逆向单行）、<code>U</code>（无限制双向）、<code>mixed</code>（跨多子段混合限制）或未知（<code>nil</code>/空，前端绝不臆断为双向 <code>↔</code>）；优先队列引入确定性 key tie-break，保证跨平台、冷/热缓存结果逐字节一致，不会在同长度路径间随机抖动。",
                        "Graph partitioning follows <code>route_identifier + seqno</code> and honors PMDG <code>direction_restriction</code> (one-way edges only in the legal direction). Planned leg payloads convert raw database restrictions relative to traversal direction via <code>legRelativeAirwayDirection</code> and <code>combineAirwayLegDirections</code> into <code>F</code> (forward one-way), <code>B</code> (reverse one-way), <code>U</code> (unrestricted bidirectional), <code>mixed</code> (multi-segment mixed restrictions), or unknown (<code>nil</code>/empty—never promoted to bidirectional <code>↔</code> in popups). Deterministic heap tie-breaks ensure byte-identical cold and warm routes across macOS, Linux, and Windows.",
                    ),
                    (
                        "连续与重复航路合并",
                        "Airway Compaction",
                        "自动航路后处理执行两级压缩：若相邻切换的航路可由前一条航路合法直贯且无明显绕远，则合并为单条连续段；同时压缩 <code>A → B → A</code> 形式的重复航路显示，并分别生成简洁 <code>route_display</code> 与保留手工航点的展开视图。",
                        "Two-stage post-processing collapses temporary switches onto a continuing legal airway when distance penalty is negligible and merges repeated <code>A → B → A</code> segments, producing both concise <code>route_display</code> and expanded fix-preserving views.",
                    ),
                    (
                        "跨 ±180° 解缠绕",
                        "Antimeridian Unwrap",
                        "太平洋航线（如 <code>NFFN → NSTU</code>、<code>PHNL → PGUM</code>、<code>NN G224 TUT</code>）若直接按 <code>[-180°, +180°]</code> 连线会在地图上撕裂出横贯全球的大直线。核心层沿航向连续累加 ±360° 输出解缠绕经度序列，前端折线与 <code>AirwayLines</code> 在多世界副本中按统一投影无缝绘制与命中。",
                        "Trans-Pacific legs (e.g. <code>NFFN → NSTU</code>, <code>PHNL → PGUM</code>, <code>NN G224 TUT</code>) would tear across the globe if plotted raw in <code>[-180°, +180°]</code>. The Swift core continuously unwraps longitudes by ±360°, allowing frontend polylines and <code>AirwayLines</code> to draw and hit-test seamlessly across world copies.",
                    ),
                ]),
            ]),
        },
        {
            "id": "sec-03",
            "num": "03",
            "kicker_zh": "03 · ARINC 424 程序几何与 Procedure-First 轨迹拟合",
            "kicker_en": "03 · ARINC 424 Procedure Geometry & Procedure-First Track Matching",
            "title_zh": "RF/AF 弧线、复飞等待几何与实际航迹与程序分支匹配",
            "title_en": "RF/AF Arcs, Missed-Approach Holding & Complete Procedure-First Matching",
            "body": "\n".join([
                abstract(
                    "终端区程序并非简单折线：它包含 <code>route_type</code> 分支拼接、<strong>RF / AF 恒定半径弧线</strong>、到达跑道后的 <strong>MAP 复飞切换</strong> 以及复飞末端 <strong>HA/HF/HM 等待航线</strong>。在拟合真实 FR24 轨迹时，SimNav 坚持 <strong>Procedure-First</strong> 原则——哪怕雷达采样在起飞后或进近前有缺失，系统仍完整还原整套合法程序而非截断成残缺折线。",
                    "Terminal procedures are far more than straight polylines: they combine <code>route_type</code> transitions, <strong>RF / AF constant-radius arcs</strong>, runway-triggered <strong>MAP missed-approach splits</strong>, and terminal <strong>HA/HF/HM holding racetracks</strong>. When matching real FR24 tracks, SimNav enforces <strong>Procedure-First</strong> semantics—preserving complete legal procedures even when ADS-B samples are sparse near the runway.",
                ),
                p_bi(
                    "手选 SID 或 STAR 限制自动规划。导入手工航路时，程序边界必须与航路点同名且位置相符。指定过渡不存在时，不把公共段冒充指定分支。查询页最多拟合 180,000 点，40,000 点起通过 <code>track_f64le</code> 发送交错小端双精度纬经度与 <code>track_count</code>，仍受普通 4 MiB 请求上限约束。地理经度保持 ±180° 内，只有绘制坐标解缠绕。",
                    "A selected SID or STAR constrains automatic routing. An imported manual route rejoins a terminal branch only at a matching name and position. A missing named transition never falls back to a falsely labeled common leg. Query accepts up to 180,000 fixes for matching. At 40,000 or more, <code>track_f64le</code> carries interleaved little-endian binary64 latitude/longitude pairs with <code>track_count</code> under the normal 4 MiB request cap. Only drawing coordinates unwrap beyond ±180°.",
                ),
                interpret(
                    [
                        (
                            "RF/AF 与复飞几何",
                            "RF/AF &amp; Missed",
                            "<code>buildProcedureGeometry</code> 按 <code>route_type + seqno</code> 归一化数据库行（过滤如 <code>ZULS R10L LS995</code> 中无半径且圆心为 <code>LSC*</code> 的异常行以杜绝错误大圆弧）；对合法 <code>RF/AF</code> 按圆心、磁航向与前后相邻点打分并自适应弦高插值弧线；遇到跑道航点即把路径切分为 <code>primary_path</code>（青/橙/紫）与 <code>missed_path</code>，并在 <code>HA/HF/HM</code> 末端按入航航向、等待时间/距离与左右转弯方向绘制完整盘旋圈。",
                            "<code>buildProcedureGeometry</code> normalizes rows by <code>route_type + seqno</code> (filtering bogus zero-radius <code>LSC*</code> center rows like <code>ZULS R10L LS995</code>), scores arc direction from center fix, magnetic course, and adjacent points to interpolate adaptive RF/AF arcs, splits <code>primary_path</code> vs. <code>missed_path</code> at the runway fix, and synthesizes full <code>HA/HF/HM</code> holding racetracks.",
                        ),
                        (
                            "平行跑道中心线推断",
                            "Parallel Runways",
                            "FR24 轨迹常缺少起飞滑跑前段，仅比对跑道入口点距离极易误判平行跑道（如首都机场 <code>ZBAA RW36R</code> vs <code>RW36L</code>）。SimNav 改为综合计算机场近端轨迹点到<strong>跑道延长中心线的横向垂直距离、航向吻合度与轻量纵向投影</strong>，精准区分平行跑道并将跑道号统一补零为 <code>RW03</code> 标准形态。",
                            "Because ADS-B tracks often begin airborne, threshold-only proximity misclassifies parallel runways (e.g. <code>ZBAA RW36R</code> vs. <code>RW36L</code>). SimNav scores lateral distance to the <strong>extended runway centerline</strong>, heading alignment, and mild along-track weight, normalizing runway IDs to zero-padded <code>RW03</code> form.",
                        ),
                        (
                            "Procedure-First 四步",
                            "Procedure-First Flow",
                            "① 同步实际起降机场回 Plan → ② 推断起降跑道并合成全部兼容 <code>common + transition</code> 完整候选（不再截断前 40 项，确保 ZPPP 第 82 项 <code>MEB1J ALL</code> 参选）→ ③ 依次匹配完整 SID / STAR / APPROACH（例如 CA1519 虽在 <code>AA138</code> 偏离仍完整保留 <code>ZBAA ELKU9Z RW36R</code> 至 <code>ELKUR</code>）→ ④ 以已选程序边界作为端点调用 A* 桥接巡航段。",
                            "① Sync actual airports back to Plan → ② Infer runways and build all compatible <code>common + transition</code> candidates (removing old 40-item caps so ZPPP's 82nd STAR <code>MEB1J ALL</code> participates) → ③ Fit complete SID / STAR / APPROACH (e.g. CA1519 preserves full <code>ZBAA ELKU9Z RW36R</code> through <code>ELKUR</code>) → ④ Bridge enroute airways between procedure boundaries with A*.",
                        ),
                        (
                            "批量多程序总览",
                            "Batch Overview",
                            "<code>POST /api/procedure-preview/{type}/{airport}</code> 按每 400 个唯一程序标识分块，单次 SQLite 查询批量合成跑道下所有程序路径（641 个变体与单条查询 6 位坐标签名 0 差异，单类耗时 18–44 ms），前端以独立 Canvas 层绘制并缓存 24 项 LRU。",
                            "<code>POST /api/procedure-preview/{type}/{airport}</code> chunks unique IDs in batches of 400 and synthesizes all runway procedures in one SQLite round-trip (641 variants match single queries to 6 decimal places in 18–44 ms), rendered on a dedicated Canvas layer with 24-entry LRU caching.",
                        ),
                    ],
                    "程序与轨迹核心算法拆解",
                    "Procedure & Track Algorithm Breakdown",
                ),
            ]),
        },
        {
            "id": "sec-04",
            "num": "04",
            "kicker_zh": "04 · 飞行计算工作台（Calc）模型",
            "kicker_en": "04 · Flight Calculation Desk (Calc) Model",
            "title_zh": "三段式 SimBrief 风格剖面、燃油、ALTN、CI 与阶梯爬升",
            "title_en": "Three-Band SimBrief Profile, Fuel, ALTN, CI & Step Climbs",
            "body": "\n".join([
                abstract(
                    "<code>pages/calculate.js</code> 构建了一套完全本地优先的性能与剖面计算引擎：读取 Plan 页航路与已选程序高度约束，按两级机型参数（或用户导入的自定义 JSON 性能包）积分计算爬升/巡航/下降剖面、地速/垂直速度、大圆 <code>ALTN</code> 备降油量与 <code>PLANNED FUEL</code> 简报；在线气象与 DEM 仅以虚线方式叠加增强。",
                    "<code>pages/calculate.js</code> delivers a local-first profile and fuel calculator consuming the active route, procedure altitude limits, and built-in or user-imported JSON aircraft performance packs—integrating climb/cruise/descent legs, GS/VS curves, great-circle <code>ALTN</code> trip fuel, and a SimBrief-style <code>PLANNED FUEL</code> sheet while keeping weather and DEM strictly optional.",
                ),
                p_bi(
                    "先核对航程、时间、燃油缺口和来源，再调整参数。情景对比在同一航路上试算巡航高度和轮挡油，不改原输入。修改待计算时，上次剖面只读，不能补油或写入机型参数。重量滑块、对照和辅助功能树使用相同的 kg 或 lb 单位，巡航滑块以 FL 为单位。切换显示单位不会改写内部的 kg 或 ft。未解析的备降场按估算显示，不沿用上一次选择。自定义机型用厂商键与机型代码共同标识，同名型号可分属不同厂商。",
                    "Check distance, time, fuel margin and sources before editing parameters. Compare cruise altitude and block fuel on the same route without changing the original inputs. While edits are pending the previous profile is read-only. Fuel and aircraft changes require recalculation. Weight sliders, comparisons and accessible values share the selected kg or lb unit. The cruise slider uses FL. Unit changes leave internal kg and ft unchanged. Unresolved alternates use a labelled estimate, never the last airport. Custom aircraft are keyed by manufacturer and type so identically named types can coexist.",
                ),
                diagram(
                    "fig-06",
                    "飞行计算页剖面、燃油、DEM 与气象融合模型：左侧汇总航路/程序约束、机型性能包与 ZFW/Fuel/CI/ALTN/阶梯覆盖输入；中枢由本地估算内核与虚线增强（Open-Meteo OAT-ISA + METAR + Terrarium DEM z10 + 离线快照）融合；右侧输出三段式 OFP 剖面、GS/VS 曲线、燃油简报与 Moving Map TOD 同步。",
                    "Flight calculation fusion model: route/procedure constraints, aircraft performance packs, and ZFW/Fuel/CI/ALTN/step overrides on the left; local core model fused with dashed enhancements (Open-Meteo OAT/ISA, METAR, Terrarium DEM z10, offline snapshots) in the center; three-band OFP profile, GS/VS chart, fuel breakdown, and Moving Map TOD sync on the right.",
                    [
                        ("blue", "规划与性能输入", "Route &amp; Aircraft Inputs"),
                        ("teal", "本地剖面与燃油内核", "Local Profile &amp; Fuel Core"),
                        ("violet", "虚线气象/DEM 增强", "Dashed Weather / DEM"),
                        ("amber", "OFP 剖面与跟飞联动", "OFP Charts &amp; TOD Sync"),
                    ],
                ),
                table(
                    [
                        ("计算维度", "Calculation Aspect"),
                        ("本地核心实现（断网 100% 可用）", "Local-First Behavior (100% Offline)"),
                        ("v122–v125 拓展与精度细节", "v122–v125 Extensions &amp; Precision Details"),
                    ],
                    [
                        [
                            ("<strong>机型与自定义性能包</strong>", "<strong>Aircraft &amp; Custom Packs</strong>"),
                            ("内置波音、空客、巴航工业、庞巴迪、麦道、COMAC 常见喷气客货机参数（<code>MTOW/MLW/MZFW/OEW</code>、升限、经济/最大 Mach、阶段油耗率）", "Built-in Boeing, Airbus, Embraer, Bombardier, McDonnell Douglas &amp; COMAC profiles (weights, ceiling, ECON/MAX Mach, phase burn)"),
                            (f"{role('v122', 'v122', 'v122')} 支持导入/导出自定义 JSON 机型性能包并即时参与全套剖面与油耗估算", f"{role('v122', 'v122', 'v122')} Import/export custom JSON aircraft performance packs with instant integration across profiles and fuel"),
                        ],
                        [
                            ("<strong>Cost Index 与阶梯爬升</strong>", "<strong>Cost Index &amp; Step Climbs</strong>"),
                            ("自动计算 TOC/TOD、爬升率质量衰减与恒定下降率（0–4000 fpm）；统一 ZFW/燃油滑块交互与视觉高度及键盘 <code>focus-visible</code> 样式", "Computes TOC/TOD, weight-adjusted climb rate, and constant descent (0–4000 fpm); unified ZFW/fuel slider track &amp; hit height plus consistent keyboard <code>focus-visible</code> rings"),
                            (f"{role('v122', 'v122–v125', 'v122–v125')} <strong>Cost Index（CI）</strong>通过 <code>commitCostIndexValue</code> 仅在真实提交值变化时重算 Mach——未修改失焦或清空失焦均回填当前 CI 并保留手调 Mach；<strong>交互式阶梯高度覆盖</strong>仅作用于含巡航段的航段（<code>cruiseEligibleLegKeys</code>），并受动态爬升/下降包线（<code>climbSlopeAtAlt</code> / <code>descentSlopeAtAlt</code>）、地形 +1,500 ft 净空、升限与程序限制约束，完整保留真实爬升与下降过渡而非把整段拉平为巡航高度", f"{role('v122', 'v122–v125', 'v122–v125')} <strong>Cost Index (CI)</strong> uses <code>commitCostIndexValue</code> to recompute Mach only on a genuine committed change—unchanged or empty blur normalizes the field while preserving manual Mach. Interactive <strong>step-altitude overrides</strong> apply only to cruise-eligible legs (<code>cruiseEligibleLegKeys</code>) and obey dynamic climb/descent slopes (<code>climbSlopeAtAlt</code> / <code>descentSlopeAtAlt</code>), terrain +1,500 ft clearance, ceiling, and procedure limits—preserving real climb/descent ramps instead of flattening an entire leg"),
                        ],
                        [
                            ("<strong>燃油与 ALTN 备降油</strong>", "<strong>Fuel &amp; ALTN Trip Fuel</strong>"),
                            ("紧凑双栏 SimBrief <code>PLANNED FUEL</code>（<code>TRIP / CONT 15 MIN / ALTN / FINRES / MINIMUM T/OFF / EXTRA / TAXI / BLOCK</code>），支持 <code>lb/kg</code> 与 <code>inHg/hPa</code> 切换", "Compact SimBrief <code>PLANNED FUEL</code> sheet with <code>lb/kg</code> and <code>inHg/hPa</code> toggles"),
                            (f"{role('v122', 'v122–v125', 'v122–v125')} 设置 <code>ALTN</code> 后按真实大圆距离重算备降油与时间；集成全宽 <strong>补齐最低起飞油（<code>fillMinimumTakeoffFuel</code>）</strong>从当前输入重新建模，最多迭代 12 轮求解计入燃油增重反馈（<code>weightRatio</code>）的自洽起飞油并在提示成功前复核最终剖面零缺口，若受重量/油箱上限约束无可行解则如实提示剩余缺口；<code>.simnav</code> 往返保留合法 <code>0</code> 燃油、兼容 <code>runways/selectedRunways</code> 并在首轮建图保留导入的阶梯覆盖", f"{role('v122', 'v122–v125', 'v122–v125')} Computes real great-circle <code>ALTN</code> fuel &amp; time when an alternate is set. The integrated <strong>Fill Min Takeoff Fuel (<code>fillMinimumTakeoffFuel</code>)</strong> solver rebuilds from current inputs and iterates up to 12 passes accounting for carried-fuel weight feedback (<code>weightRatio</code>), verifying zero shortfall before reporting success—or reporting the exact remaining shortfall when weight/tank limits bind. <code>.simnav</code> round-trips preserve valid zero fuel, normalize <code>runways/selectedRunways</code>, and retain imported step overrides across initial profile creation"),
                        ],
                        [
                            ("<strong>三段式 OFP SVG 与跟飞</strong>", "<strong>3-Band OFP SVG &amp; Sync</strong>"),
                            ("上层 FL/hPa + 局部 Procedure <code>+ / − / B / exact</code> 约束符号；中层独立地形面积带；底层独立 Windy 降水带；<code>viewBox</code> 严锁真实布局尺寸（轴比 1.000）", "Top FL/hPa + local procedure caps; middle dedicated terrain band; bottom Windy rain band; aspect-locked SVG <code>viewBox</code> (ratio 1.000)"),
                            (f"{role('v122', 'v122–v125', 'v122–v125')} 与地图顶部 HUD 共用 <code>projectTelemetryOntoRoute()</code> 沿航路进度解算：演示模式直接读取累计里程，实时遥测综合航向、上一位置连续性与段距离消除往返/重叠航路歧义，两处统一输出一致的飞机位置与距 TOD 剩余海里数，并在位置过期时同步退出活跃态", f"{role('v122', 'v122–v125', 'v122–v125')} Shares <code>projectTelemetryOntoRoute()</code> with the map HUD: Demo mode uses cumulative progress directly while Live mode disambiguates overlapping or out-and-back legs via heading alignment, prior continuity, and segment distance—driving identical aircraft progress and distance-to-TOD everywhere, and clearing live state cleanly on position expiry"),
                        ],
                    ],
                ),
            ]),
        },
        {
            "id": "sec-05",
            "num": "05",
            "kicker_zh": "05 · 可选气象代理、Terrarium DEM 与静默降级",
            "kicker_en": "05 · Optional Weather Proxy, Terrarium DEM & Silent Fallback",
            "title_zh": "Single-Flight 气象缓存、球面 DEM 采样与离线气象快照",
            "title_en": "Single-Flight Weather Caching, Spherical DEM & Offline Snapshots",
            "body": "\n".join([
                p_bi(
                    "离线天气要求航路几何、模型、时次及采样版本相符。恢复联网只触发一次刷新。地形样本另按图源、离线包版本及 DEM 身份隔离，切图立即失效。每个窗口独立持有地形请求代次；闲置 90 秒的消费者在后续请求时回收，不取消其他窗口仍需要的任务。",
                    "Offline weather must match route geometry, model, forecast time and sampling version. Reconnection triggers one refresh. Terrain samples are keyed separately by source, package revision and DEM identity. Switching source invalidates old terrain immediately. Each window owns its request generation; consumers idle for 90 seconds are reclaimed on demand without cancelling work still needed elsewhere.",
                ),
                method_pair([
                    (
                        "Open-Meteo 代理",
                        "Open-Meteo Proxy",
                        f"{role('online', '可选增强', 'Optional')} <code>WeatherProxy.swift</code> 代理 Open-Meteo <code>ecmwf_ifs025</code> 与 <code>gfs_seamless</code> 气压层风/温/云与降水。采用线程安全内存缓存（64 项、<strong>5 分钟 fresh TTL</strong>、<strong>30 分钟 stale TTL</strong>）与同键 <strong>single-flight 合并</strong>（14 s 上游超时 / 16 s 等待超时）：上游失败时自动返回未过期 stale（带 <code>X-Weather-Cache: HIT|MISS|STALE</code>），前端在切换模型或航路变化时取消过期 fetch 并保留上一份有效剖面避免闪烁。v122 利用气压层实测气温在剖面上渲染真实 <strong>OAT 与 ISA 偏差</strong>，相对风按大圆航迹计算来风角 <code>β = wrap(windFrom − course)</code>。",
                        f"{role('online', 'Optional', 'Optional')} <code>WeatherProxy.swift</code> proxies Open-Meteo <code>ecmwf_ifs025</code> and <code>gfs_seamless</code> pressure-level winds, temperatures, clouds, and precipitation with a thread-safe 64-entry RAM cache (<strong>5 min fresh</strong> / <strong>30 min stale</strong>) and <strong>single-flight coalescing</strong> (14 s upstream / 16 s wait). Failures serve valid stale entries (<code>X-Weather-Cache: HIT|MISS|STALE</code>); v122 computes real upper-air <strong>OAT / ISA deviation</strong> and great-circle relative wind barbs <code>β = wrap(windFrom − course)</code>.",
                    ),
                    (
                        "METAR / 跑道风",
                        "METAR &amp; Wind",
                        f"{role('online', '可选增强', 'Optional')} <code>GET /api/weather/metar?icao=XXXX</code> 代理 AviationWeather.gov（8 s 超时、1 MiB 上限、5 min 缓存 128 项），前端 <code>shared/route-exchange.js</code> 的 <code>computeRunwayWind</code> 将风向风速投影到每条跑道真/磁航向，整数化显示顶风/顺风标签（<code>HW</code>/<code>TW</code>）与侧风分量，根除 <code>HW -0.3</code> 小数噪点。",
                        f"{role('online', 'Optional', 'Optional')} <code>GET /api/weather/metar?icao=XXXX</code> proxies AviationWeather.gov (8 s timeout, 1 MiB cap, 5 min / 128-entry cache). <code>computeRunwayWind</code> projects wind onto each runway heading and rounds integer tags (<code>HW</code>/<code>TW</code> + crosswind), eliminating fractional jitter like <code>HW -0.3</code>.",
                    ),
                    (
                        "Terrarium DEM",
                        "Terrarium DEM",
                        "地形剖面按大圆球面插值异步采样 <code>/api/terrain/terrarium/10/{x}/{y}.png</code>（全局并发 4、双线性插值），<strong>严格只接受 <code>X-Map-Cache: HIT</code> 的真实瓦片</strong>——透明占位图与 <code>QUEUED/PENDING</code> 绝不入缓存，单瓦片连续失败 8 次进入 5 分钟冷却，且绝不把程序计划高度误读作地面海拔（如 ZBAA→ZULS 实测 ZULS 采样 11,719 ft 与机场标高 11,715 ft 精准吻合）。离线时优先读取走廊预缓存 DEM 或退回保守地形兜底。",
                        "Terrain elevation samples <code>/api/terrain/terrarium/10/{x}/{y}.png</code> along spherical great-circle intervals (concurrency 4, bilinear interpolation), accepting <strong>strictly <code>X-Map-Cache: HIT</code></strong> tiles so placeholders never pollute cache (8 failures trigger a 5 min cooldown) and procedure altitudes never contaminate ground elevation (ZBAA→ZULS samples ZULS at 11,719 ft vs. 11,715 ft field elevation).",
                    ),
                    (
                        "离线气象快照",
                        "Offline Snapshots",
                        f"{role('v122', 'v122 降级', 'v122 Fallback')} 联网或打包 ±50 NM 航路走廊时可将当前航线的气象剖面保存为本地离线快照；后续断网进入 Calc 页时优先加载离线快照，无快照时再平滑降级至本地确定性 ISA 模型。",
                        f"{role('v122', 'v122 Fallback', 'v122 Fallback')} Online sessions or ±50 NM corridor packs can snapshot route weather locally; disconnected Calc sessions load saved snapshots first before falling back to local deterministic ISA estimates.",
                    ),
                ]),
            ]),
        },
    ],
}
