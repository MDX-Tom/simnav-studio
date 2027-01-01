#!/usr/bin/env python3
"""Static HTML documentation builder for SimNav Studio (zero external dependencies).

Generates all 10 file://-friendly bilingual light/dark HTML pages under docs/:
  - docs/index.html              (Portal home + 7-volume index + 8-diagram gallery)
  - docs/overview.html           (Vol. 1)
  - docs/architecture.html       (Vol. 2)
  - docs/map-engine.html         (Vol. 3)
  - docs/planner-calc.html       (Vol. 4)
  - docs/ecosystem.html          (Vol. 5)
  - docs/development.html        (Vol. 6)
  - docs/validation-release.html (Vol. 7)
  - docs/reader.html             (Combined 7-volume continuous reader)
  - docs/reference.html          (Live-search API, module, SQLite, env & CLI index)
"""

from __future__ import annotations

import argparse
import re
import sys
from html import escape
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
REPO_ROOT = SCRIPT_DIR.parent.parent
sys.path.insert(0, str(SCRIPT_DIR))

from chapters.validation_counts import BREAKDOWN, BREAKDOWN_PATTERN  # noqa: E402

from chapters import (  # noqa: E402
    FIGURES_BY_ID,
    FIGURES_META,
    bi,
    code_block,
    inbrief,
    p_bi,
    role,
)
from chapters import (  # noqa: E402
    architecture,
    development,
    ecosystem,
    map_engine,
    overview,
    planner_calc,
    reference_data,
    validation_release,
)

CHAPTERS = [
    overview.CHAPTER,
    architecture.CHAPTER,
    map_engine.CHAPTER,
    planner_calc.CHAPTER,
    ecosystem.CHAPTER,
    development.CHAPTER,
    validation_release.CHAPTER,
]
CHAPTER_BY_FILE = {ch["filename"]: ch for ch in CHAPTERS}
CHAPTER_SLUGS = {ch["filename"]: ch["slug"] for ch in CHAPTERS}

INLINE_SVG_TOKEN_RE = re.compile(r"<!--\s*INLINE_SVG:(fig-\d+)\s*-->")
XML_DECL_RE = re.compile(r"^\s*<\?xml[^>]*\?>\s*", re.IGNORECASE)
DOCTYPE_RE = re.compile(r"^\s*<!DOCTYPE[^>]*>\s*", re.IGNORECASE)
ID_ATTR_RE = re.compile(r'\bid="([^"]+)"')
CROSS_LINK_RE = re.compile(r'href="([a-z0-9-]+\.html)(#[^"]+)?"')
SVG_STYLE_RE = re.compile(r"<style\b[^>]*>.*?</style>\s*", re.S)
SVG_NODE_TAG_RE = re.compile(r'(<g\b[^>]*\bdata-node="[^"]+"[^>]*)(>)')
SVG_GALLERY_ATTR_RE = re.compile(r'\s+data-(?:node|label|source|desc|from|to)(?:-[a-z]+)?="[^"]*"')


def make_placeholder_svg(fig_id: str) -> str:
    """Fallback SVG used ONLY when --allow-placeholders is passed during isolated dry-runs."""
    meta = FIGURES_BY_ID[fig_id]
    prefix = meta["prefix"]
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720" role="img" '
        f'class="pb-svg pb-placeholder" data-figure="{escape(fig_id)}">'
        f'<defs><linearGradient id="{prefix}-bg" x1="0" y1="0" x2="1" y2="1">'
        f'<stop offset="0%" stop-color="#f8fafc"/><stop offset="100%" stop-color="#eef6f5"/>'
        f"</linearGradient></defs>"
        f'<rect width="1280" height="720" rx="16" fill="url(#{prefix}-bg)" stroke="#cbd5e1" stroke-width="1.5"/>'
        f'<text x="640" y="340" text-anchor="middle" font-family="system-ui,sans-serif" font-size="24" font-weight="700" fill="#142f43">'
        f'<tspan class="zh">{escape(meta["title_zh"])}</tspan>'
        f'<tspan class="en">{escape(meta["title_en"])}</tspan></text>'
        f'<text x="640" y="382" text-anchor="middle" font-family="system-ui,sans-serif" font-size="15" fill="#496276">'
        f"[Placeholder SVG — merge docs/figures/{escape(meta['file'])} and rerun build_docs.py]</text>"
        f"</svg>"
    )


def scope_svg_ids(svg_text: str, prefix: str) -> str:
    """Strip XML declarations and namespace any unprefixed IDs so multiple SVGs coexist cleanly."""
    cleaned = XML_DECL_RE.sub("", svg_text)
    cleaned = DOCTYPE_RE.sub("", cleaned).strip()
    ids = list(dict.fromkeys(ID_ATTR_RE.findall(cleaned)))
    remap = {old_id: f"{prefix}-{old_id}" for old_id in ids if not old_id.startswith(f"{prefix}-")}
    if not remap:
        return cleaned

    # Replace longest IDs first to avoid partial prefix collisions.
    for old_id in sorted(remap, key=len, reverse=True):
        new_id = remap[old_id]
        esc_old = re.escape(old_id)
        cleaned = re.sub(rf'\bid="{esc_old}"', f'id="{new_id}"', cleaned)
        cleaned = re.sub(rf"url\(\s*(['\"]?)#{esc_old}\1\s*\)", f"url(#{new_id})", cleaned)
        cleaned = re.sub(rf'(\b(?:xlink:)?href=")#({esc_old})"', rf"\1#{new_id}\"", cleaned)
        cleaned = re.sub(
            rf'\baria-labelledby="([^"]*\b){esc_old}(\b[^"]*)"',
            rf'aria-labelledby="\1{new_id}\2"',
            cleaned,
        )
    return cleaned


def load_svgs(figures_dir: Path, allow_placeholders: bool, *, update_counts: bool) -> dict[str, str]:
    svgs: dict[str, str] = {}
    missing: list[str] = []
    for meta in FIGURES_META:
        fig_id = meta["id"]
        svg_path = figures_dir / meta["file"]
        if svg_path.is_file():
            raw = svg_path.read_text(encoding="utf-8")
            if fig_id == "fig-08":
                updated = BREAKDOWN_PATTERN.sub(BREAKDOWN, raw)
                if update_counts and updated != raw:
                    svg_path.write_text(updated, encoding="utf-8")
                raw = updated
            svgs[fig_id] = scope_svg_ids(raw, meta["prefix"])
        elif allow_placeholders:
            svgs[fig_id] = make_placeholder_svg(fig_id)
        else:
            missing.append(str(svg_path))
    if missing:
        raise FileNotFoundError(
            "Missing PaperBanana SVG figures (pass --allow-placeholders for isolated dry-runs):\n  - "
            + "\n  - ".join(missing)
        )
    return svgs


def prepare_inline_svg(svg_text: str, fig_id: str, *, interactive: bool) -> str:
    """Optimize scoped SVG for inline HTML embedding:
    - Strip duplicate <style> blocks (shared styles live once in docs/assets/docs.css;
      standalone docs/figures/fig-*.svg files retain their own <style>).
    - Ensure data-figure attribute is present on <svg> for per-figure typography rules.
    - For interactive chapter/reader diagrams, add static tabindex/role on [data-node] groups
      so docs.js avoids runtime attribute mutation loops on DOMContentLoaded.
    - For static gallery thumbnails (index.html), strip unused data-* inspector metadata.
    """
    out = SVG_STYLE_RE.sub("", svg_text, count=1)
    if 'data-figure="' not in out[:300]:
        out = out.replace("<svg ", f'<svg data-figure="{escape(fig_id)}" ', 1)
    if interactive:
        def _add_a11y(m: re.Match[str]) -> str:
            head = m.group(1)
            extra = ""
            if 'tabindex="' not in head:
                extra += ' tabindex="0"'
            if 'role="' not in head:
                extra += ' role="button"'
            return f"{head}{extra}{m.group(2)}"
        out = SVG_NODE_TAG_RE.sub(_add_a11y, out)
    else:
        out = SVG_GALLERY_ATTR_RE.sub("", out)
    return out


def expand_inline_svgs(
    html: str,
    svgs: dict[str, str],
    suffix: str = "",
    *,
    interactive: bool = True,
) -> str:
    """Replace <!-- INLINE_SVG:fig-XX --> markers with scoped, build-optimized inline SVG markup."""
    def _replace(match: re.Match[str]) -> str:
        fig_id = match.group(1)
        svg = svgs[fig_id]
        if suffix:
            # Ensure even gallery thumbnails or duplicate embeds never share an ID.
            prefix = f"{FIGURES_BY_ID[fig_id]['prefix']}{suffix}"
            svg = scope_svg_ids(svg, prefix)
        return prepare_inline_svg(svg, fig_id, interactive=interactive)

    return INLINE_SVG_TOKEN_RE.sub(_replace, html)


def rewrite_reader_links(html: str, current_slug: str) -> str:
    """Rewrite inter-chapter links (foo.html#sec-02) to in-page anchors (#foo-sec-02) for reader.html."""
    def _replace(match: re.Match[str]) -> str:
        target_file = match.group(1)
        target_hash = match.group(2) or ""
        if target_file in CHAPTER_SLUGS:
            target_slug = CHAPTER_SLUGS[target_file]
            if target_hash:
                anchor = target_hash.lstrip("#")
                return f'href="#{target_slug}-{anchor}"'
            first_sec = CHAPTER_BY_FILE[target_file]["sections"][0]["id"]
            return f'href="#{target_slug}-{first_sec}"'
        return match.group(0)

    rewritten = CROSS_LINK_RE.sub(_replace, html)
    # Also rewrite local #sec-XX anchors within the same chapter to #{current_slug}-sec-XX.
    rewritten = re.sub(r'href="#(sec-\d+)"', rf'href="#{current_slug}-\1"', rewritten)
    return rewritten


def render_topbar(active_file: str) -> str:
    nav_items = [
        ("index.html", "文档目录", "Docs Home"),
        ("overview.html", "01 全景", "01 Overview"),
        ("architecture.html", "02 架构", "02 Architecture"),
        ("map-engine.html", "03 地图", "03 Map"),
        ("planner-calc.html", "04 航路", "04 Planner"),
        ("ecosystem.html", "05 生态", "05 Ecosystem"),
        ("development.html", "06 开发", "06 Dev"),
        ("validation-release.html", "07 发布", "07 Release"),
        ("reader.html", "合订本", "Reader"),
        ("reference.html", "速查索引", "Reference"),
    ]
    links = []
    for idx, (href, zh, en) in enumerate(nav_items):
        current = ' aria-current="page"' if href == active_file else ""
        cls = ""
        if idx == 0:
            cls = ' class="brand"' if active_file == "index.html" else ' class="back-home"'
        links.append(f'<a href="{href}"{cls}{current}>{bi(zh, en)}</a>')
    return (
        '<header class="topbar">\n'
        '  <div class="topbar-inner">\n'
        f'    <nav aria-label="Documentation navigation">{"".join(links)}</nav>\n'
        '    <div class="topbar-controls">\n'
        '      <button type="button" id="langToggle" class="ctrl-btn" data-lang-toggle aria-pressed="false" aria-label="Switch language">'
        '<span class="zh">EN</span><span class="en">中文</span></button>\n'
        '      <button type="button" id="themeToggle" class="ctrl-btn" data-theme-toggle aria-pressed="false" aria-label="Toggle color theme">'
        '<span class="theme-light"><span class="zh">☾ 暗色</span><span class="en">☾ Dark</span></span>'
        '<span class="theme-dark"><span class="zh">☀ 亮色</span><span class="en">☀ Light</span></span></button>\n'
        "    </div>\n"
        "  </div>\n"
        "</header>"
    )


def render_shell(
    *,
    active_file: str,
    title_zh: str,
    title_en: str,
    description: str,
    body_html: str,
    body_class: str = "",
) -> str:
    cls_attr = f' class="{escape(body_class)}"' if body_class else ""
    prepaint_script = (
        "<script>(function(){try{"
        "var r=document.documentElement,q=new URLSearchParams(location.search),"
        "pt=q.get('theme'),pl=q.get('lang'),"
        "st=localStorage.getItem('simnav-docs-theme'),sl=localStorage.getItem('simnav-docs-lang');"
        "var th=(pt==='dark'||pt==='light')?pt:(st==='dark'||st==='light')?st:r.dataset.theme;"
        "var lg=(pl==='en'||pl==='zh')?pl:(sl==='en'||sl==='zh')?sl:r.dataset.lang;"
        "if(th&&th!==r.dataset.theme)r.dataset.theme=th;"
        "if(lg&&lg!==r.dataset.lang){r.dataset.lang=lg;r.lang=lg==='en'?'en':'zh-CN';}"
        "}catch(e){}})();</script>"
    )
    return f"""<!doctype html>
<html lang="zh-CN" data-lang="zh" data-theme="light">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="description" content="{escape(description)}">
  <title data-zh="{escape(title_zh)}" data-en="{escape(title_en)}">{escape(title_zh)}</title>
  {prepaint_script}
  <link rel="stylesheet" href="assets/docs.css">
  <script defer src="assets/docs.js"></script>
</head>
<body{cls_attr} id="top">
{render_topbar(active_file)}
{body_html}
</body>
</html>
"""


def render_portal(svgs: dict[str, str]) -> str:
    total_sections = sum(len(ch["sections"]) for ch in CHAPTERS)

    volume_rows = []
    for ch in CHAPTERS:
        sec_count = len(ch["sections"])
        first_id = ch["sections"][0]["id"]
        volume_rows.append(
            '<div class="volume">'
            f'<a href="{ch["filename"]}">{bi(ch["title_zh"], ch["title_en"])}</a>'
            f'<span>{escape(ch["filename"])} · {bi(f"{sec_count} 节", f"{sec_count} sections")} · '
            f'{bi(ch["summary_zh"], ch["summary_en"])}</span>'
            f'<a href="reader.html#{ch["slug"]}-{first_id}">{bi("在合订本中读", "In Reader")}</a>'
            "</div>"
        )

    gallery_cards = []
    for meta in FIGURES_META:
        fig_id = meta["id"]
        fig_num = fig_id.split("-")[1]
        svg_thumb = prepare_inline_svg(svgs[fig_id], fig_id, interactive=False)
        gallery_cards.append(
            f'<a class="gallery-card" href="{meta["chapter"]}#{meta["anchor"]}">\n'
            f'  <div class="gallery-thumb" aria-hidden="true">{svg_thumb}</div>\n'
            f'  <div class="gallery-body">\n'
            f'    <div class="gallery-kicker">FIG {escape(fig_num)} · {escape(meta["chapter"])}</div>\n'
            f'    <div class="gallery-title">{bi(meta["title_zh"], meta["title_en"])}</div>\n'
            f'    <div class="gallery-desc">{bi(meta["subtitle_zh"], meta["subtitle_en"])}</div>\n'
            f"  </div>\n"
            f"</a>"
        )

    quick_links = [
        ("ecosystem.html#sec-06", "记录 · 飞行记录本", "Log · Flight Log"),
        ("reference.html#ref-routes", f"{len(reference_data.API_ROUTES)} 条 API 路由全表", f"{len(reference_data.API_ROUTES)} API Routes"),
        ("reference.html#ref-modules", "源码模块目录树", "Source File Tree"),
        ("reference.html#ref-sqlite", "PMDG SQLite 表契约", "PMDG SQLite Schema"),
        ("reference.html#ref-env", "环境变量速查", "Env Vars Reference"),
        ("reference.html#ref-cli", "常用验证与发布命令", "CLI Check Cheatsheet"),
    ]
    quick_nav = "".join(
        f'<a href="{href}">{bi(zh, en)}</a>' for href, zh, en in quick_links
    )

    body = f"""<main class="portal">
  <section class="portal-hero">
    <p class="kicker">
      <span>{bi("SIMNAV STUDIO · 工程与架构技术文档", "SIMNAV STUDIO · TECHNICAL DOCUMENTATION")}</span>
      <span>{bi("源码 v150 · 发行版 v1.0.0（v132）· 离线手册", "Source v150 · Release v1.0.0 (v132) · Offline manual")}</span>
    </p>
    <h1>{bi("SimNav Studio 技术手册", "SimNav Studio Technical Manual")}</h1>
    <p class="subtitle">{bi(
        "面向模拟飞行的一体化本地优先规划工作台（iOS / iPadOS、Mac Catalyst、Local Web）——覆盖系统架构、地图矢量内核、A* 与 ARINC 424 程序引擎、剖面燃油模型、实时跟飞与九层公开发布流水线。",
        "Complete technical reference for the local-first flight-simulation workspace (iOS / iPadOS, Mac Catalyst, Local Web)—covering architecture, vector map kernel, A* &amp; ARINC 424 procedures, profile/fuel modeling, live telemetry, and the nine-layer public release pipeline."
    )}</p>
    <div class="choices">
      <a href="overview.html">
        <small>{bi(f"OVERVIEW · {len(CHAPTERS[0]['sections'])} 节", f"OVERVIEW · {len(CHAPTERS[0]['sections'])} SECTIONS")}</small>
        <b>{bi("快速了解 · 产品总览", "Quick Start · Product Overview")}</b>
        <span>{bi("了解三端架构、六个工作流，以及当前源码与已发布版本的区别。", "Explore the three platforms, six workflows and differences between the source and the published release.")}</span>
      </a>
      <a href="reader.html">
        <small>{bi(f"READER · {total_sections} 节全册", f"READER · ALL {total_sections} SECTIONS")}</small>
        <b>{bi("连续阅读 · 七册合订本", "Continuous Read · Combined Edition")}</b>
        <span>{bi("在单个网页内连续阅读、全文过滤与 Cmd+F 检索全部七册正文及 8 幅交互式 PaperBanana 原理图。", "Read, filter, and Cmd+F search all seven volumes and all 8 interactive PaperBanana diagrams on one page.")}</span>
      </a>
    </div>
    <nav class="shortcuts" aria-label="Quick reference">{quick_nav}</nav>
  </section>

  <section id="volumes">
    <h2>{bi(f"按主题分册阅读（7 册 · {total_sections} 节）", f"Browse by Volume (7 Volumes · {total_sections} Sections)")}</h2>
    <div class="list">
      {"".join(volume_rows)}
    </div>
  </section>

  <section id="diagrams">
    <h2>{bi("8 幅 PaperBanana 交互式系统原理图", "8 Interactive PaperBanana Architecture Diagrams")}</h2>
    <p class="fine">{bi("全部图版采用原生 SVG 内联嵌入，无滤镜实时跟随日/夜主题与中/英语言切换；点击任意图卡直达所在章节并支持全屏缩放与节点源码联动。", "All diagrams are inline native SVGs synchronized live with Light/Dark theme and ZH/EN language switches; click any card to jump to its interactive chapter view.")}</p>
    <div class="gallery-grid">
      {"".join(gallery_cards)}
    </div>
  </section>

  <footer class="portal-footer">
    <span>{bi("仅供模拟飞行与个人记录复盘，严禁用于真实飞行规划或导航。", "For simulation and personal flight logging only. Never use for real-world planning or navigation.")}</span>
    <nav>
      <a href="reference.html">{bi("API 与模块速查索引", "Reference Index")}</a>
      <a href="reader.html">{bi("七册合订本", "Combined Reader")}</a>
      <a href="../README.zh-CN.md">{bi("仓库中文 README", "README (ZH)")}</a>
      <a href="../README.md">{bi("仓库英文 README", "README (EN)")}</a>
    </nav>
  </footer>
</main>"""
    return render_shell(
        active_file="index.html",
        title_zh="SimNav Studio · 技术文档总目录",
        title_en="SimNav Studio · Technical Documentation",
        description="SimNav Studio bilingual offline HTML technical documentation portal (7 volumes, 8 PaperBanana diagrams, combined reader, live reference index).",
        body_html=body,
        body_class="portal",
    )


def render_chapter(chapter: dict, idx: int, svgs: dict[str, str]) -> str:
    slug = chapter["slug"]
    rail_links = []
    compact_links = []
    for sec_idx, sec in enumerate(chapter["sections"]):
        cur = ' aria-current="location"' if sec_idx == 0 else ""
        label = f'<span>{sec["num"]}</span>{bi(sec["title_zh"], sec["title_en"])}'
        rail_links.append(f'<a href="#{sec["id"]}"{cur}>{label}</a>')
        compact_links.append(f'<a href="#{sec["id"]}">{label}</a>')
    rail_toc_html = "\n".join(rail_links)
    compact_toc_html = "\n".join(compact_links)

    articles = []
    for sec in chapter["sections"]:
        sec_body = expand_inline_svgs(sec["body"], svgs)
        reader_href = f'reader.html#{slug}-{sec["id"]}'
        articles.append(
            f'<article id="{sec["id"]}">\n'
            f'  <div class="kicker">'
            f'<span>{bi(sec["kicker_zh"], sec["kicker_en"])}</span>'
            f'<a href="{reader_href}">{bi("在合订本中查看 ↗", "View in Reader ↗")}</a>'
            f"</div>\n"
            f'  <h2>{bi(sec["title_zh"], sec["title_en"])}</h2>\n'
            f"  {sec_body}\n"
            f'  <footer>'
            f'<a href="{reader_href}">{bi("合订本定位", "Reader Anchor")}</a>'
            f'<a href="reference.html">{bi("API / 模块索引", "Reference Index")}</a>'
            f'<a href="#top">{bi("回到开头 ↑", "Back to Top ↑")}</a>'
            f"</footer>\n"
            f"</article>"
        )

    footer_links = []
    if idx > 0:
        prev_ch = CHAPTERS[idx - 1]
        footer_links.append(
            f'      <a class="pager-prev" href="{prev_ch["filename"]}">← {bi(prev_ch["title_zh"], prev_ch["title_en"])}</a>'
        )
    footer_links.append(f'      <a href="index.html">{bi("返回总目录", "Docs Home")}</a>')
    if idx + 1 < len(CHAPTERS):
        next_ch = CHAPTERS[idx + 1]
        footer_links.append(
            f'      <a class="pager-next" href="{next_ch["filename"]}">{bi(next_ch["title_zh"], next_ch["title_en"])} →</a>'
        )
    else:
        footer_links.append(
            f'      <a class="pager-next" href="reference.html">{bi("速查索引 · API 与模块全表", "Reference · API &amp; Modules")} →</a>'
        )
    footer_html = "\n".join(footer_links)

    body = f"""<main class="layout">
  <aside class="rail" aria-label="Section table of contents">
    <p class="rail-heading">{bi(f"第 {chapter['num']} 册目录", f"VOLUME {chapter['num']} TOC")}</p>
    <h2>{bi(chapter["short_zh"], chapter["short_en"])}</h2>
    <nav>
      {rail_toc_html}
    </nav>
    <div class="rail-extra">
      <a href="reader.html#{slug}-{chapter['sections'][0]['id']}"><span>≡</span>{bi("在合订本中读", "Open in Reader")}</a>
      <a href="reference.html"><span>⌕</span>{bi("速查索引", "Reference Index")}</a>
    </div>
  </aside>
  <div class="reading">
    <h1>{bi(chapter["title_zh"], chapter["title_en"])}</h1>
    <p class="fine">{bi(chapter["summary_zh"], chapter["summary_en"])}</p>
    <details class="compact">
      <summary>{bi("展开本册目录", "Chapter Contents")}</summary>
      {compact_toc_html}
    </details>
    {"".join(articles)}
    <footer class="site-footer" aria-label="Chapter pagination">
{footer_html}
    </footer>
  </div>
</main>"""

    return render_shell(
        active_file=chapter["filename"],
        title_zh=f"{chapter['title_zh']} · SimNav Studio",
        title_en=f"{chapter['title_en']} · SimNav Studio",
        description=chapter["summary_en"],
        body_html=body,
    )


def render_reader(svgs: dict[str, str]) -> str:
    rail_blocks = []
    compact_blocks = []
    articles = []
    quick_jumps = []

    for ch_idx, ch in enumerate(CHAPTERS):
        slug = ch["slug"]
        first_anchor = f"{slug}-{ch['sections'][0]['id']}"
        quick_jumps.append(f'<a href="#{first_anchor}">{bi(ch["num"] + " " + ch["short_zh"], ch["num"] + " " + ch["short_en"])}</a>')
        ch_rail_links = []
        ch_compact_links = []
        for sec_idx, sec in enumerate(ch["sections"]):
            anchor = f"{slug}-{sec['id']}"
            cur = ' aria-current="location"' if (ch_idx == 0 and sec_idx == 0) else ""
            label = f'<span>{sec["num"]}</span>{bi(sec["title_zh"], sec["title_en"])}'
            ch_rail_links.append(f'<a href="#{anchor}"{cur}>{label}</a>')
            ch_compact_links.append(f'<a href="#{anchor}">{label}</a>')
            rewritten_body = rewrite_reader_links(sec["body"], slug)
            rewritten_body = expand_inline_svgs(rewritten_body, svgs)
            keywords = f"{ch['short_zh']} {ch['short_en']} {sec['title_zh']} {sec['title_en']} {slug} {sec['id']}"
            articles.append(
                f'<article id="{anchor}" data-search="section" data-keywords="{escape(keywords)}">\n'
                f'  <div class="kicker">'
                f'<span>{bi(ch["title_zh"] + " · " + sec["kicker_zh"], ch["title_en"] + " · " + sec["kicker_en"])}</span>'
                f'<a href="{ch["filename"]}#{sec["id"]}">{bi("独立分册页 ↗", "Standalone Page ↗")}</a>'
                f"</div>\n"
                f'  <h2>{bi(sec["title_zh"], sec["title_en"])}</h2>\n'
                f"  {rewritten_body}\n"
                f'  <footer>'
                f'<a href="{ch["filename"]}#{sec["id"]}">{bi("分册单页", "Volume Page")}</a>'
                f'<a href="reference.html">{bi("速查索引", "Reference Index")}</a>'
                f'<a href="#top">{bi("回到开头 ↑", "Back to Top ↑")}</a>'
                f"</footer>\n"
                f"</article>"
            )
        heading = f'<h2>{bi(ch["num"] + " · " + ch["short_zh"], ch["num"] + " · " + ch["short_en"])}</h2>\n'
        rail_blocks.append(heading + "\n".join(ch_rail_links))
        compact_blocks.append(heading + "\n".join(ch_compact_links))

    total_sections = len(articles)
    body = f"""<main class="layout reader-layout">
  <aside class="rail" aria-label="Full documentation TOC">
    <p class="rail-heading">{bi(f"七册合订本 · {total_sections} 节", f"COMBINED READER · {total_sections} SECTIONS")}</p>
    <nav>
      {"".join(rail_blocks)}
    </nav>
  </aside>
  <div class="reading">
    <h1>{bi("SimNav Studio 全站七册合订本", "SimNav Studio Combined Technical Manual")}</h1>
    <p class="fine">{bi(f"完整收录第 1 至第 7 册全部 {total_sections} 节正文与 8 幅交互式 PaperBanana 原理图；全部跨册链接已重写为页内直达锚点，支持实时筛选与浏览器 Cmd+F 全文搜索。", f"All 7 volumes, {total_sections} sections, and 8 interactive PaperBanana diagrams in one continuous document. Cross-chapter links resolve in-page for uninterrupted reading and browser Cmd+F.")}</p>
    <div class="search">
      <div class="search-row">
        <input id="docSearch" type="search"
          placeholder="实时筛选全部 7 册 {total_sections} 节（如飞行记录本、SNM1、CSRF、RF/AF、PMTiles）…"
          data-placeholder-zh="实时筛选全部 7 册 {total_sections} 节（如飞行记录本、SNM1、CSRF、RF/AF、PMTiles）…"
          data-placeholder-en="Filter all 7 volumes / {total_sections} sections (e.g. Flight Log, SNM1, CSRF, RF/AF, PMTiles)…">
        <span id="docSearchCount" class="search-count"></span>
      </div>
      <nav aria-label="Volume shortcuts">{"".join(quick_jumps)}</nav>
    </div>
    <details class="compact">
      <summary>{bi("展开全站七册目录", "All 7 Volumes TOC")}</summary>
      {"".join(compact_blocks)}
    </details>
    <p id="docSearchEmpty" class="search-empty" hidden>{bi("未匹配到任何章节，请尝试其他关键词或清空筛选框。", "No sections matched your query. Try another keyword or clear the filter.")}</p>
    {"".join(articles)}
  </div>
</main>"""

    return render_shell(
        active_file="reader.html",
        title_zh="七册合订本 · SimNav Studio 技术文档",
        title_en="Combined Reader · SimNav Studio Technical Docs",
        description="Complete 7-volume single-page technical manual for SimNav Studio with all 8 PaperBanana diagrams and instant search filtering.",
        body_html=body,
    )


def render_reference() -> str:
    # 1) API Routes table (plain <tr> so docs.css keeps table-row layout while docs.js filters tbody tr)
    core_route_count = sum(path != "/healthz" for _, path, *_ in reference_data.API_ROUTES)
    route_intro = p_bi(
        '路由表按 <code>SimNavRuntimeRouter.coreRoutes</code> 声明的方法与路径列出，另含 Local Web 直接处理的 <code>/healthz</code>。Local Web 校验回环 Host/Origin、方法与写入令牌。<a href="ecosystem.html#sec-06">飞行记录本</a>的两条 POST 路由均需 <code>X-SimNav-Token</code>，只操作本地库；Apple 端受信主页面使用独立的 <code>flightLog</code> 消息桥。',
        'The table lists the methods and paths declared in <code>SimNavRuntimeRouter.coreRoutes</code> plus the separate Local Web <code>/healthz</code> probe. Local Web checks loopback Host/Origin, methods and write tokens. Both <a href="ecosystem.html#sec-06">Flight Log</a> POST routes require <code>X-SimNav-Token</code> and operate only on the local library. The trusted Apple main frame uses a separate <code>flightLog</code> message bridge.',
    )
    route_rows = []
    for method, path, owner, rkind, gate_zh, gate_en, desc_zh, desc_en in reference_data.API_ROUTES:
        kw = f"{method} {path} {owner} {gate_zh} {gate_en} {desc_zh} {desc_en}"
        route_rows.append(
            f'<tr data-keywords="{escape(kw)}">'
            f"<td><code>{escape(method)}</code></td>"
            f"<td><code>{escape(path)}</code></td>"
            f'<td>{role(rkind, escape(owner), escape(owner))}</td>'
            f"<td>{bi(escape(gate_zh), escape(gate_en))}</td>"
            f"<td>{bi(escape(desc_zh), escape(desc_en))}</td>"
            f"</tr>"
        )

    # 2) Source modules table
    mod_rows = []
    for path, rkind, desc_zh, desc_en in reference_data.SOURCE_MODULES:
        kw = f"{path} {rkind} {desc_zh} {desc_en}"
        mod_rows.append(
            f'<tr data-keywords="{escape(kw)}">'
            f"<td><code>{escape(path)}</code></td>"
            f'<td>{role(rkind, escape(rkind.upper()), escape(rkind.upper()))}</td>'
            f"<td>{bi(escape(desc_zh), escape(desc_en))}</td>"
            f"</tr>"
        )

    # 3) PMDG SQLite schema table
    sql_rows = []
    for tbl, req, cols, desc_zh, desc_en in reference_data.SQLITE_SCHEMA:
        kw = f"{tbl} {req} {cols} {desc_zh} {desc_en}"
        rkind = "security" if "Required" in req else "core"
        sql_rows.append(
            f'<tr data-keywords="{escape(kw)}">'
            f"<td><code>{escape(tbl)}</code></td>"
            f'<td>{role(rkind, escape(req.split(" / ")[0]), escape(req.split(" / ")[1]))}</td>'
            f"<td><code>{escape(cols)}</code></td>"
            f"<td>{bi(escape(desc_zh), escape(desc_en))}</td>"
            f"</tr>"
        )

    # 4) Environment variables table
    env_rows = []
    for name, scope, default, desc_zh, desc_en in reference_data.ENV_VARS:
        kw = f"{name} {scope} {default} {desc_zh} {desc_en}"
        env_rows.append(
            f'<tr data-keywords="{escape(kw)}">'
            f"<td><code>{escape(name)}</code></td>"
            f"<td>{escape(scope)}</td>"
            f"<td><code>{escape(default)}</code></td>"
            f"<td>{bi(escape(desc_zh), escape(desc_en))}</td>"
            f"</tr>"
        )

    # 5) CLI cheatsheet items (plain div[data-search] avoids .resources .ref-item/article>div 3-col grid)
    cli_blocks = []
    for idx_cli, (title_zh, title_en, kw, cmd) in enumerate(reference_data.CLI_CHEATSHEET, start=1):
        cli_blocks.append(
            f'<div id="cli-{idx_cli:02d}" class="cli-card" data-search="cli" data-keywords="{escape(kw + " " + title_zh + " " + title_en)}">\n'
            f"  <h3>{bi(title_zh, title_en)}</h3>\n"
            f"  {code_block(cmd, lang='bash')}\n"
            f"</div>"
        )

    body = f"""<main class="resources">
  <div class="volume-intro">
    <h1>{bi("API、源码模块、SQLite 与 CLI 速查索引", "API, Source Modules, SQLite &amp; CLI Reference Index")}</h1>
    {inbrief(
        "输入任意路由片段（如 <code>telemetry</code>、<code>metar</code>、<code>pmtiles</code>）、源码文件名（如 <code>vector-runtime.js</code>）、SQLite 表名或环境变量名即可全表实时筛选；点击下方分区锚点可快速跳转并重置筛选。",
        "Type any route fragment (<code>telemetry</code>, <code>metar</code>, <code>pmtiles</code>), source file (<code>vector-runtime.js</code>), SQLite table, or env var to filter live; click section anchors below to jump directly."
    )}
  </div>

  <div class="search">
    <div class="search-row">
      <input id="docSearch" type="search"
        placeholder="实时检索 API 路由、源码文件、SQLite 表、环境变量与 CLI 命令…"
        data-placeholder-zh="实时检索 API 路由、源码文件、SQLite 表、环境变量与 CLI 命令…"
        data-placeholder-en="Live filter API routes, source files, SQLite tables, env vars &amp; CLI commands…">
      <span id="docSearchCount" class="search-count"></span>
    </div>
    <nav aria-label="Reference sections">
      <a href="#ref-routes">{bi(f"API 路由 ({len(reference_data.API_ROUTES)})", f"API Routes ({len(reference_data.API_ROUTES)})")}</a>
      <a href="#ref-modules">{bi(f"源码模块树 ({len(reference_data.SOURCE_MODULES)})", f"Source Tree ({len(reference_data.SOURCE_MODULES)})")}</a>
      <a href="#ref-sqlite">{bi(f"SQLite 契约 ({len(reference_data.SQLITE_SCHEMA)})", f"SQLite Schema ({len(reference_data.SQLITE_SCHEMA)})")}</a>
      <a href="#ref-env">{bi(f"环境变量 ({len(reference_data.ENV_VARS)})", f"Env Vars ({len(reference_data.ENV_VARS)})")}</a>
      <a href="#ref-cli">{bi(f"CLI 命令 ({len(reference_data.CLI_CHEATSHEET)})", f"CLI Cheatsheet ({len(reference_data.CLI_CHEATSHEET)})")}</a>
    </nav>
  </div>

  <p id="docSearchEmpty" class="search-empty" hidden>{bi("没有匹配的索引项，请尝试更短关键词或清空筛选框。", "No reference items matched. Try a shorter keyword or clear the search box.")}</p>

  <section id="ref-routes">
    <h2>{bi(f"01 · HTTP 与 WKURLScheme 完整路由表（{core_route_count} 条 coreRoutes + /healthz）", f"01 · Complete HTTP &amp; WKURLScheme Route Table ({core_route_count} coreRoutes + /healthz)")}</h2>
    {route_intro}
    <div class="scroll">
      <table class="prose">
        <thead><tr>
          <th>{bi("方法", "Method")}</th>
          <th>{bi("路径", "Path")}</th>
          <th>{bi("归属模块", "Owner")}</th>
          <th>{bi("Local Web 安全边界", "Local Web Gate")}</th>
          <th>{bi("职责与语义", "Responsibility")}</th>
        </tr></thead>
        <tbody>{"".join(route_rows)}</tbody>
      </table>
    </div>
  </section>

  <section id="ref-modules">
    <h2>{bi("02 · Swift Core、Local Web 与 Web UI 源码目录树", "02 · Swift Core, Local Web &amp; Web UI Module Tree")}</h2>
    <div class="scroll">
      <table class="prose">
        <thead><tr>
          <th>{bi("仓库相对路径", "Repository Path")}</th>
          <th>{bi("归属层", "Layer")}</th>
          <th>{bi("模块职责", "Module Responsibility")}</th>
        </tr></thead>
        <tbody>{"".join(mod_rows)}</tbody>
      </table>
    </div>
  </section>

  <section id="ref-sqlite">
    <h2>{bi("03 · PMDG SQLite 导航数据库表与字段矩阵", "03 · PMDG SQLite Navigation Database Schema Matrix")}</h2>
    <div class="scroll">
      <table class="prose">
        <thead><tr>
          <th>{bi("表名", "Table")}</th>
          <th>{bi("校验级别", "Validation")}</th>
          <th>{bi("主要查询字段", "Principal Columns")}</th>
          <th>{bi("用途说明", "Purpose")}</th>
        </tr></thead>
        <tbody>{"".join(sql_rows)}</tbody>
      </table>
    </div>
  </section>

  <section id="ref-env">
    <h2>{bi("04 · 关键环境变量速查表", "04 · Environment Variables Reference")}</h2>
    <div class="scroll">
      <table class="prose">
        <thead><tr>
          <th>{bi("变量名", "Variable")}</th>
          <th>{bi("作用域", "Scope")}</th>
          <th>{bi("默认值", "Default")}</th>
          <th>{bi("说明", "Description")}</th>
        </tr></thead>
        <tbody>{"".join(env_rows)}</tbody>
      </table>
    </div>
  </section>

  <section id="ref-cli">
    <h2>{bi("05 · 常用静态检查、测试、回归与发布命令", "05 · Verification, Regression &amp; Release CLI Cheatsheet")}</h2>
    {"".join(cli_blocks)}
  </section>

  <footer class="site-footer">
    <a href="index.html">‹ {bi("返回文档总目录", "Back to Docs Home")}</a>
    <a href="reader.html">{bi("打开七册合订本", "Open Combined Reader")}</a>
    <a href="#top">{bi("回到开头 ↑", "Back to Top ↑")}</a>
  </footer>
</main>"""

    return render_shell(
        active_file="reference.html",
        title_zh="速查索引 · SimNav Studio 技术文档",
        title_en="Reference Index · SimNav Studio Technical Docs",
        description="Live-searchable reference index of SimNav Studio API routes, source modules, PMDG SQLite schema, environment variables, and CLI commands.",
        body_html=body,
    )


def build_all(output_dir: Path, figures_dir: Path, allow_placeholders: bool, dry_run: bool) -> list[tuple[str, int]]:
    # Make the standalone validation diagram agree with the inline copies.
    # Out-of-tree previews and dry runs never mutate the supplied figures.
    update_counts = not dry_run and output_dir == REPO_ROOT / "docs" and figures_dir == output_dir / "figures"
    svgs = load_svgs(figures_dir, allow_placeholders, update_counts=update_counts)
    pages: list[tuple[str, str]] = [
        ("index.html", render_portal(svgs)),
    ]
    for idx, ch in enumerate(CHAPTERS):
        pages.append((ch["filename"], render_chapter(ch, idx, svgs)))
    pages.append(("reader.html", render_reader(svgs)))
    pages.append(("reference.html", render_reference()))

    summary: list[tuple[str, int]] = []
    if not dry_run:
        output_dir.mkdir(parents=True, exist_ok=True)
    for filename, html in pages:
        encoded = html.encode("utf-8")
        if not dry_run:
            (output_dir / filename).write_bytes(encoded)
        summary.append((filename, len(encoded)))
    return summary


def main() -> int:
    parser = argparse.ArgumentParser(description="Build SimNav Studio static HTML documentation.")
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=REPO_ROOT / "docs",
        help="Destination directory for generated HTML files (default: <repo>/docs).",
    )
    parser.add_argument(
        "--figures-dir",
        type=Path,
        default=REPO_ROOT / "docs" / "figures",
        help="Directory containing fig-01..08.svg (default: <repo>/docs/figures).",
    )
    parser.add_argument(
        "--allow-placeholders",
        action="store_true",
        help="Allow placeholder SVGs when docs/figures/fig-01..08.svg are not yet present.",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Render all 10 pages in memory without writing files.",
    )
    args = parser.parse_args()

    summary = build_all(
        output_dir=args.output_dir.resolve(),
        figures_dir=args.figures_dir.resolve(),
        allow_placeholders=args.allow_placeholders,
        dry_run=args.dry_run,
    )
    mode = "DRY-RUN" if args.dry_run else f"BUILT -> {args.output_dir.resolve()}"
    print(f"[build_docs] {mode} ({len(summary)} pages):")
    for filename, size in summary:
        print(f"  - {filename:26s} {size:8d} bytes")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
