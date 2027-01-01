"""Shared content helpers and chapter registry for SimNav Studio HTML docs."""

from __future__ import annotations

from html import escape
from typing import Iterable, Sequence

from .validation_counts import TOTAL

# Canonical 8 PaperBanana figures (aligned with docs-visuals & docs-research #48/#49)
FIGURES_META = [
    {
        "id": "fig-01",
        "prefix": "f1",
        "file": "fig-01-architecture.svg",
        "chapter": "overview.html",
        "anchor": "sec-01",
        "reader_anchor": "overview-sec-01",
        "title_zh": "图 1 · SimNav Studio 系统全景与核心工作流架构",
        "title_en": "Fig. 1 · SimNav Studio System Panorama & Core Workflow Architecture",
        "subtitle_zh": "三端同源界面与 Swift 核心 · 六个工作流 · 可选在线服务 · 六个本地数据域",
        "subtitle_en": "Three Platforms · Six Workflows · Optional Online Services · Six Local Data Domains",
        "webp_en_light": "../Media/architecture/project-architecture-en-light.webp",
        "webp_zh_light": "../Media/architecture/project-architecture-zh-light.webp",
    },
    {
        "id": "fig-02",
        "prefix": "f2",
        "file": "fig-02-platforms.svg",
        "chapter": "architecture.html",
        "anchor": "sec-01",
        "reader_anchor": "architecture-sec-01",
        "title_zh": "图 2 · 三端同源与本地安全传输架构",
        "title_en": "Fig. 2 · Tri-Platform Shared Core & Local Security Transport",
        "subtitle_zh": "Apple WKWebView vs Hummingbird / SwiftNIO · 回环 Host/Origin/CSRF 门禁 · SimNavRuntimeRouter",
        "subtitle_en": "Apple WKWebView vs Hummingbird / SwiftNIO · Loopback Host/Origin/CSRF Gate · SimNavRuntimeRouter",
    },
    {
        "id": "fig-03",
        "prefix": "f3",
        "file": "fig-03-map-sources.svg",
        "chapter": "map-engine.html",
        "anchor": "sec-01",
        "reader_anchor": "map-engine-sec-01",
        "title_zh": "图 3 · 地图多源加载、缓存域与离线格式管线",
        "title_en": "Fig. 3 · Multi-Source Map Loading, Cache Domains & Offline Formats",
        "subtitle_zh": "默认 Aero · 384 项等待队列与磁盘 LRU · PMTiles v3 / MBTiles / SQLite 识别 · 视野/手绘/±10–100 NM 航路走廊与 DEM 限额",
        "subtitle_en": "Aero Default · 384 Queued Tiles and Disk LRU · PMTiles v3 / MBTiles / SQLite Detection · viewport/drawn/±10–100 NM Corridors & DEM caps",
    },
    {
        "id": "fig-04",
        "prefix": "f4",
        "file": "fig-04-render-kernel.svg",
        "chapter": "map-engine.html",
        "anchor": "sec-02",
        "reader_anchor": "map-engine-sec-02",
        "title_zh": "图 4 · 连续浮点相机与混合叠加层渲染管线",
        "title_en": "Fig. 4 · Continuous Floating-Point Camera & Hybrid Overlay Kernel",
        "subtitle_zh": "GL z = Leaflet z − 1 · Canvas + SVG · SNM1 52B · 五档叠加层密度",
        "subtitle_en": "GL z = Leaflet z − 1 · Canvas + SVG · SNM1 52B · Five Overlay Densities",
    },
    {
        "id": "fig-05",
        "prefix": "f5",
        "file": "fig-05-planner-track.svg",
        "chapter": "planner-calc.html",
        "anchor": "sec-01",
        "reader_anchor": "planner-calc-sec-01",
        "title_zh": "图 5 · 本地航路规划 A* 与 Procedure-First 轨迹拟合原理",
        "title_en": "Fig. 5 · Local A* Route Planning & Procedure-First Track Matching",
        "subtitle_zh": "别名/自定义坐标/绕飞 A* 与跨 ±180° 解缠绕 · 平行跑道中心线推断 · RF/AF 弧线优先拟合",
        "subtitle_en": "Custom Fixes / Avoid-Fixes A* & Antimeridian Unwrap · Parallel Runway Inference · RF/AF Procedure-First",
    },
    {
        "id": "fig-06",
        "prefix": "f6",
        "file": "fig-06-calc-model.svg",
        "chapter": "planner-calc.html",
        "anchor": "sec-04",
        "reader_anchor": "planner-calc-sec-04",
        "title_zh": "图 6 · 飞行计算页剖面、燃油、DEM 与气象融合模型",
        "title_en": "Fig. 6 · Flight Calculation Profile, Fuel, DEM & Weather Fusion Model",
        "subtitle_zh": "本地估算内核 · Open-Meteo OAT/ISA + METAR + Terrarium DEM z10 增强 · ALTN 油量与 TOD 联动",
        "subtitle_en": "Local Core Model · Open-Meteo OAT/ISA + METAR + Terrarium DEM z10 · ALTN Fuel & TOD Sync",
    },
    {
        "id": "fig-07",
        "prefix": "f7",
        "file": "fig-07-telemetry-eco.svg",
        "chapter": "ecosystem.html",
        "anchor": "sec-01",
        "reader_anchor": "ecosystem-sec-01",
        "title_zh": "图 7 · 实时跟飞、FR24 与模拟器生态边界",
        "title_en": "Fig. 7 · Live Telemetry, FR24 & Simulator Ecosystem Boundaries",
        "subtitle_zh": "模拟器遥测 / 离线演示 · SimBrief 与 FR24 · 快捷指令、实时活动和设备记录",
        "subtitle_en": "Simulator Telemetry / Offline Demo · SimBrief and FR24 · Shortcuts, Live Activities and Device Logs",
    },
    {
        "id": "fig-08",
        "prefix": "f8",
        "file": "fig-08-validation-rel.svg",
        "chapter": "validation-release.html",
        "anchor": "sec-01",
        "reader_anchor": "validation-release-sec-01",
        "title_zh": "图 8 · 九层验证矩阵与三端同库公开发布流水线",
        "title_en": "Fig. 8 · Nine-Layer Validation Matrix & Tri-Platform Release Pipeline",
        "subtitle_zh": f"{TOTAL} 项全库测试 + 38 项 Parity + Playwright + Xcode · 单库 SHA-256 隔离封包 · RENAME_SWAP 原子发布",
        "subtitle_en": f"{TOTAL} Full-DB Tests + 38 Parity Cases + Playwright + Xcode · Single-DB SHA-256 Staging · RENAME_SWAP Atomic Publish",
    },
]

FIGURES_BY_ID = {item["id"]: item for item in FIGURES_META}


def bi(zh: str, en: str, tag: str = "span") -> str:
    """Wrap bilingual inline or block fragments."""
    return f'<{tag} class="zh">{zh}</{tag}><{tag} class="en">{en}</{tag}>'


def p_bi(zh: str, en: str, cls: str = "") -> str:
    cls_attr = f' class="{cls}"' if cls else ""
    return f"<p{cls_attr}>{bi(zh, en)}</p>"


def h3_bi(zh: str, en: str) -> str:
    return f"<h3>{bi(zh, en)}</h3>"


def role(kind: str, zh: str, en: str) -> str:
    """Semantic badge pill. Kinds: core, online, apple, web, security, v122."""
    return f'<span class="role {escape(kind)}">{bi(zh, en)}</span>'


def abstract(zh: str, en: str) -> str:
    return f'<div class="abstract">{bi(zh, en, "p")}</div>'


def inbrief(zh: str, en: str) -> str:
    return f'<div class="inbrief">{bi(zh, en, "p")}</div>'


def interpret(
    items: Sequence[tuple[str, str, str, str]],
    heading_zh: str = "",
    heading_en: str = "",
    cls: str = "interpret",
) -> str:
    """Structured key-value engineering breakdown block (matches report.css .interpret/.method-pair)."""
    parts = [f'<div class="{escape(cls)}">']
    if heading_zh or heading_en:
        parts.append(f"<strong>{bi(heading_zh, heading_en)}</strong>")
    for label_zh, label_en, body_zh, body_en in items:
        parts.append(
            f"<p><b>{bi(label_zh, label_en)}</b><span>{bi(body_zh, body_en)}</span></p>"
        )
    parts.append("</div>")
    return "\n".join(parts)


def method_pair(items: Sequence[tuple[str, str, str, str]]) -> str:
    return interpret(items, cls="method-pair")


def ul_bi(items: Sequence[tuple[str, str]], cls: str = "") -> str:
    cls_attr = f' class="{cls}"' if cls else ""
    lis = "\n".join(f"  <li>{bi(zh, en)}</li>" for zh, en in items)
    return f"<ul{cls_attr}>\n{lis}\n</ul>"


def ol_bi(items: Sequence[tuple[str, str]], cls: str = "") -> str:
    cls_attr = f' class="{cls}"' if cls else ""
    lis = "\n".join(f"  <li>{bi(zh, en)}</li>" for zh, en in items)
    return f"<ol{cls_attr}>\n{lis}\n</ol>"


def table(
    headers: Sequence[tuple[str, str]],
    rows: Sequence[Sequence[tuple[str, str] | str]],
    cls: str = "prose",
    note: tuple[str, str] | None = None,
) -> str:
    """Booktabs academic table wrapped in .scroll horizontal container."""
    thead = "".join(f"<th>{bi(zh, en)}</th>" for zh, en in headers)
    body_rows = []
    for row in rows:
        cells = []
        for cell in row:
            if isinstance(cell, tuple):
                cells.append(f"<td>{bi(cell[0], cell[1])}</td>")
            else:
                cells.append(f"<td>{cell}</td>")
        body_rows.append(f"<tr>{''.join(cells)}</tr>")
    tbl_cls = f' class="{escape(cls)}"' if cls else ""
    html = (
        f'<div class="scroll"><table{tbl_cls}>'
        f"<thead><tr>{thead}</tr></thead>"
        f"<tbody>{''.join(body_rows)}</tbody>"
        f"</table></div>"
    )
    if note:
        html += f'\n<p class="tabnote">{bi(note[0], note[1])}</p>'
    return html


def code_block(
    code: str,
    lang: str = "bash",
    caption: tuple[str, str] | None = None,
) -> str:
    cap_html = ""
    if caption:
        cap_html = f'<p class="tabnote">{bi(caption[0], caption[1])}</p>\n'
    return (
        f"{cap_html}"
        f'<div class="code-block">'
        f'<pre><code class="language-{escape(lang)}">{escape(code.strip())}</code></pre>'
        f'<button type="button" class="code-copy-btn" data-code-copy aria-label="Copy code">'
        f'{bi("复制", "Copy")}</button>'
        f"</div>"
    )


def callout(
    kind: str,
    title_zh: str,
    title_en: str,
    body_zh: str,
    body_en: str,
) -> str:
    """Semantic notice/caution callout box aligned with docs.css (.callout, .warn, .security)."""
    kind_map = {
        "caution": "callout security",
        "security": "callout security",
        "warn": "callout warn",
        "warning": "callout warn",
        "note": "callout",
        "tip": "callout",
    }
    cls = kind_map.get(kind, "callout")
    return (
        f'<aside class="{cls}">'
        f"<p><strong>{bi(title_zh, title_en)}</strong></p>"
        f"{p_bi(body_zh, body_en)}"
        f"</aside>"
    )


def details_box(summary_zh: str, summary_en: str, body_html: str, open_by_default: bool = False) -> str:
    open_attr = " open" if open_by_default else ""
    return (
        f'<details class="fold-box"{open_attr}>'
        f"<summary>{bi(summary_zh, summary_en)}</summary>"
        f'<div class="fold-body">{body_html}</div>'
        f"</details>"
    )


def diagram(
    fig_id: str,
    caption_zh: str,
    caption_en: str,
    key_items: Sequence[tuple[str, str, str]],
    hint_zh: str = "点击图面或右上角放大键进入全屏缩放看图；悬停或点选任意模块卡片即可高亮上下游连线并查看对应源码路径。",
    hint_en: str = "Click the diagram or zoom button to inspect fullscreen; hover or click any module card to highlight connected flows and reveal source paths.",
) -> str:
    """Placeholder token expanded by build_docs.py into an inline scoped PaperBanana SVG figure."""
    meta = FIGURES_BY_ID[fig_id]
    fig_num = fig_id.split("-")[1] if "-" in fig_id else fig_id
    role_map = {
        "blue": "apple",
        "teal": "core",
        "violet": "online",
        "amber": "v122",
        "rose": "security",
    }
    key_html = " · ".join(
        f'<span class="role {role_map.get(swatch, "core")}">{bi(zh, en)}</span>'
        for swatch, zh, en in key_items
    )
    return (
        f'<figure class="diagram" data-figure="{escape(fig_id)}" '
        f'data-figure-id="FIG {escape(fig_num)}" '
        f'data-title-zh="{escape(meta["title_zh"])}" '
        f'data-title-en="{escape(meta["title_en"])}" '
        f'data-svg-src="figures/{escape(meta["file"])}">\n'
        f'  <div class="diagram-toolbar">\n'
        f'    <div class="diagram-toolbar-title">'
        f'<span class="role core">FIG {escape(fig_num)}</span>'
        f'<span>{bi(meta["title_zh"], meta["title_en"])}</span></div>\n'
        f'    <div class="diagram-toolbar-actions">\n'
        f'      <a class="diagram-btn" href="figures/{escape(meta["file"])}" target="_blank" rel="noopener">SVG ↗</a>\n'
        f'      <button type="button" class="diagram-btn diagram-zoom" data-diagram-zoom aria-label="Zoom diagram">'
        f'{bi("放大查看 ⤢", "Zoom ⤢")}</button>\n'
        f"    </div>\n"
        f"  </div>\n"
        f'  <div class="diagram-stage" data-diagram-stage><!-- INLINE_SVG:{escape(fig_id)} --></div>\n'
        f'  <div class="diagram-inspector" data-diagram-inspector aria-live="polite">'
        f'<span class="diagram-inspector-hint">{bi("提示：" + hint_zh, "Tip: " + hint_en)}</span></div>\n'
        f"  <figcaption>{bi(caption_zh, caption_en)}</figcaption>\n"
        f"</figure>\n"
        f'<p class="key">{bi("图例语义：", "Legend: ")}{key_html}</p>'
    )


def workflow_pair(
    slug: str,
    alt_zh: str,
    alt_en: str,
    caption_zh: str,
    caption_en: str,
) -> str:
    """Bilingual + Light/Dark adaptive iPhone & iPad workflow screenshot pair (Lightbox-ready .shot-card)."""
    def _img(device: str) -> str:
        zh_day = f"../Media/workflows/zh-Hans/day/{slug}-{device}.webp"
        zh_night = f"../Media/workflows/zh-Hans/night/{slug}-{device}.webp"
        en_day = f"../Media/workflows/en/day/{slug}-{device}.webp"
        en_night = f"../Media/workflows/en/night/{slug}-{device}.webp"
        label = "iPhone" if device == "iphone" else "iPad / macOS"
        w, h = (720, 1565) if device == "iphone" else (1400, 1050)
        attrs = f'width="{w}" height="{h}" loading="lazy" decoding="async"'
        return (
            f'<figure class="shot-card">'
            f'<span class="zh">'
            f'<img class="theme-light" src="{zh_day}" alt="{escape(alt_zh)}（{label} 亮色）" {attrs}>'
            f'<img class="theme-dark" src="{zh_night}" alt="{escape(alt_zh)}（{label} 暗色）" {attrs}>'
            f"</span>"
            f'<span class="en">'
            f'<img class="theme-light" src="{en_day}" alt="{escape(alt_en)} ({label} light)" {attrs}>'
            f'<img class="theme-dark" src="{en_night}" alt="{escape(alt_en)} ({label} dark)" {attrs}>'
            f"</span>"
            f'<figcaption>{label} · {bi(alt_zh, alt_en)}</figcaption>'
            f"</figure>"
        )

    return (
        f'<div class="pair">\n'
        f'  {_img("iphone")}\n'
        f'  {_img("ipad")}\n'
        f"</div>\n"
        f'<p class="fine">{bi(caption_zh, caption_en)}</p>'
    )
