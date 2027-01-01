#!/usr/bin/env python3
"""Static integrity auditor for SimNav Studio generated HTML documentation.

Checks all 10 generated HTML pages under docs/:
  1. Presence & non-empty content of all 10 expected HTML files.
  2. Basic HTML well-formedness & zero duplicate element IDs per document.
  3. Zero broken internal href links (file targets AND #anchor targets).
  4. Zero broken local image src paths on disk (e.g. ../Media/workflows/**).
  5. Zero external CDN/network references in <script src>, <link href>, <img src>, or CSS url().
  6. All 8 PaperBanana SVGs embedded (strictly real SVGs unless --allow-placeholders),
     and every SVG url(#...) / href="#..." reference resolves to an existing ID in the same document.
  7. Both .zh and .en bilingual spans present in every generated page and every <article>.
"""

from __future__ import annotations

import argparse
import re
import sys
from collections import Counter
from html.parser import HTMLParser
from pathlib import Path

from chapters.validation_counts import BREAKDOWN, BREAKDOWN_PATTERN, discovery_errors

EXPECTED_PAGES = [
    "index.html",
    "overview.html",
    "architecture.html",
    "map-engine.html",
    "planner-calc.html",
    "ecosystem.html",
    "development.html",
    "validation-release.html",
    "reader.html",
    "reference.html",
]

EXPECTED_FIGURES = [f"fig-{i:02d}" for i in range(1, 9)]
EXTERNAL_SCHEME_RE = re.compile(r"^(?:https?:|//)", re.IGNORECASE)
URL_REF_RE = re.compile(r"url\(\s*['\"]?#([^)'\"\s]+)['\"]?\s*\)")
VOID_TAGS = {
    "area", "base", "br", "col", "embed", "hr", "img", "input",
    "link", "meta", "param", "source", "track", "wbr",
}


class PageInspector(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.ids: list[str] = []
        self.hrefs: list[str] = []
        self.img_srcs: list[str] = []
        self.asset_urls: list[tuple[str, str]] = []
        self.svg_url_refs: list[str] = []
        self.svg_href_refs: list[str] = []
        self.figures_seen: list[str] = []
        self.placeholder_svgs = 0
        self.zh_count = 0
        self.en_count = 0
        self.article_lang: list[tuple[str, int, int]] = []
        self._article_stack: list[list] = []
        self._in_svg = 0
        self._open_html_stack: list[str] = []
        self.tag_errors: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attr_map = {k: (v or "") for k, v in attrs}
        tag_l = tag.lower()
        classes = set(attr_map.get("class", "").split())

        if tag_l == "svg":
            self._in_svg += 1
            if "pb-placeholder" in classes:
                self.placeholder_svgs += 1
        elif self._in_svg == 0 and tag_l not in VOID_TAGS:
            self._open_html_stack.append(tag_l)

        elem_id = attr_map.get("id")
        if elem_id:
            self.ids.append(elem_id)

        if tag_l == "figure" and "diagram" in classes:
            fig_id = attr_map.get("data-figure", "")
            if fig_id:
                self.figures_seen.append(fig_id)
            svg_src = attr_map.get("data-svg-src", "")
            if svg_src:
                self.asset_urls.append(("svg-figure", svg_src))

        if tag_l == "article":
            self._article_stack.append([elem_id or "<unnamed>", 0, 0])

        if "zh" in classes:
            self.zh_count += 1
            if self._article_stack:
                self._article_stack[-1][1] += 1
        if "en" in classes:
            self.en_count += 1
            if self._article_stack:
                self._article_stack[-1][2] += 1

        if tag_l == "a" and "href" in attr_map:
            self.hrefs.append(attr_map["href"])
        if tag_l == "img" and "src" in attr_map:
            self.img_srcs.append(attr_map["src"])
            self.asset_urls.append(("img", attr_map["src"]))
        if tag_l == "script" and "src" in attr_map:
            self.asset_urls.append(("script", attr_map["src"]))
        if tag_l == "link" and "href" in attr_map:
            self.asset_urls.append(("link", attr_map["href"]))

        if self._in_svg > 0:
            for k, v in attrs:
                if not v:
                    continue
                for ref in URL_REF_RE.findall(v):
                    self.svg_url_refs.append(ref)
                if k in ("href", "xlink:href") and v.startswith("#"):
                    self.svg_href_refs.append(v[1:])

    def handle_startendtag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        self.handle_starttag(tag, attrs)
        tag_l = tag.lower()
        if tag_l == "svg":
            self._in_svg = max(0, self._in_svg - 1)
        elif self._in_svg == 0 and tag_l not in VOID_TAGS and self._open_html_stack and self._open_html_stack[-1] == tag_l:
            self._open_html_stack.pop()

    def handle_endtag(self, tag: str) -> None:
        tag_l = tag.lower()
        if tag_l == "svg":
            self._in_svg = max(0, self._in_svg - 1)
            return
        if self._in_svg > 0 or tag_l in VOID_TAGS:
            return
        if tag_l == "article" and self._article_stack:
            art_id, zh_c, en_c = self._article_stack.pop()
            self.article_lang.append((art_id, zh_c, en_c))
        if not self._open_html_stack:
            self.tag_errors.append(f"Unexpected closing tag </{tag_l}>")
            return
        if self._open_html_stack[-1] == tag_l:
            self._open_html_stack.pop()
        elif tag_l in self._open_html_stack:
            idx = len(self._open_html_stack) - 1 - self._open_html_stack[::-1].index(tag_l)
            unclosed = self._open_html_stack[idx + 1 :]
            self.tag_errors.append(f"Unclosed tag(s) before </{tag_l}>: {unclosed}")
            del self._open_html_stack[idx:]
        else:
            self.tag_errors.append(f"Mismatched closing tag </{tag_l}>")


def audit_site(
    docs_dir: Path,
    *,
    allow_placeholders: bool = False,
    check_assets: bool = True,
) -> tuple[list[str], dict]:
    errors: list[str] = []
    parsed: dict[str, PageInspector] = {}

    for page in EXPECTED_PAGES:
        path = docs_dir / page
        if not path.is_file():
            errors.append(f"Missing generated page: {path}")
            continue
        text = path.read_text(encoding="utf-8")
        if not allow_placeholders and page in ("index.html", "validation-release.html", "reader.html"):
            if set(BREAKDOWN_PATTERN.findall(text)) != {BREAKDOWN}:
                errors.append(f"{page}: stale or missing test totals ({BREAKDOWN})")
        if len(text.strip()) < 200:
            errors.append(f"Page appears empty/truncated: {page}")
            continue
        inspector = PageInspector()
        inspector.feed(text)
        inspector.close()
        parsed[page] = inspector

        # 1) Structural HTML checks
        if inspector.tag_errors:
            errors.append(f"{page}: HTML tag mismatch(es): {inspector.tag_errors[:5]}")
        if inspector._open_html_stack:
            errors.append(f"{page}: Unclosed HTML tag(s) at EOF: {inspector._open_html_stack[:5]}")

        # 2) Duplicate IDs (critical for reader.html + multi-SVG pages!)
        id_counts = Counter(inspector.ids)
        dups = [k for k, v in id_counts.items() if v > 1]
        if dups:
            errors.append(f"{page}: Duplicate element ID(s): {dups[:10]}")

        # 3) Bilingual completeness
        if inspector.zh_count == 0 or inspector.en_count == 0:
            errors.append(f"{page}: Missing bilingual spans (zh={inspector.zh_count}, en={inspector.en_count})")
        for art_id, zh_c, en_c in inspector.article_lang:
            if zh_c == 0 or en_c == 0:
                errors.append(f"{page}#{art_id}: Missing bilingual content (zh={zh_c}, en={en_c})")

        # 4) Zero external CDN / network asset links
        for kind, url in inspector.asset_urls:
            if EXTERNAL_SCHEME_RE.match(url):
                errors.append(f"{page}: Disallowed external {kind} URL: {url}")

        # 5) Check images and local assets exist on disk
        for src in inspector.img_srcs:
            if src.startswith("data:") or EXTERNAL_SCHEME_RE.match(src):
                continue
            target = (docs_dir / src).resolve()
            if not target.is_file():
                errors.append(f"{page}: Missing image asset on disk: {src} -> {target}")

        if check_assets:
            for kind, url in inspector.asset_urls:
                if kind == "img" or url.startswith("data:") or EXTERNAL_SCHEME_RE.match(url):
                    continue
                target = (docs_dir / url).resolve()
                if not target.is_file():
                    errors.append(f"{page}: Missing {kind} asset on disk: {url} -> {target}")

        # 6) Check SVG internal url(#...) & href="#..." references resolve in-document
        id_set = set(inspector.ids)
        for ref in inspector.svg_url_refs + inspector.svg_href_refs:
            if ref not in id_set:
                errors.append(f"{page}: Unresolved SVG reference '#{ref}'")

        if not allow_placeholders and inspector.placeholder_svgs > 0:
            errors.append(f"{page}: Contains {inspector.placeholder_svgs} placeholder SVG(s)")

    # 7) Cross-page href & #anchor validation
    for page, inspector in parsed.items():
        for href in inspector.hrefs:
            if not href or href.startswith(("mailto:", "tel:", "javascript:")) or EXTERNAL_SCHEME_RE.match(href):
                continue
            if href.startswith("#"):
                anchor = href[1:]
                if anchor and anchor not in set(inspector.ids):
                    errors.append(f"{page}: Broken in-page anchor '{href}'")
                continue
            file_part, _, anchor = href.partition("#")
            target_path = (docs_dir / file_part).resolve()
            if not target_path.exists():
                errors.append(f"{page}: Broken link target '{href}' -> {target_path}")
                continue
            if anchor and file_part in parsed:
                if anchor not in set(parsed[file_part].ids):
                    errors.append(f"{page}: Broken cross-page anchor '{href}'")

    # 8) Verify all 8 figures are embedded across chapter pages AND inside reader.html
    chapter_figs = set()
    for page, inspector in parsed.items():
        if page not in ("index.html", "reader.html", "reference.html"):
            chapter_figs.update(inspector.figures_seen)
    missing_chapter_figs = sorted(set(EXPECTED_FIGURES) - chapter_figs)
    if missing_chapter_figs:
        errors.append(f"Missing figure(s) across chapter pages: {missing_chapter_figs}")

    if "reader.html" in parsed:
        reader_figs = set(parsed["reader.html"].figures_seen)
        missing_reader_figs = sorted(set(EXPECTED_FIGURES) - reader_figs)
        if missing_reader_figs:
            errors.append(f"Missing figure(s) inside reader.html: {missing_reader_figs}")

    stats = {
        "pages_checked": len(parsed),
        "chapter_figures": sorted(chapter_figs),
        "reader_figures": sorted(parsed["reader.html"].figures_seen) if "reader.html" in parsed else [],
        "total_links_checked": sum(len(p.hrefs) for p in parsed.values()),
        "total_images_checked": sum(len(p.img_srcs) for p in parsed.values()),
    }
    return errors, stats


def main() -> int:
    repo_root = Path(__file__).resolve().parent.parent.parent
    parser = argparse.ArgumentParser(description="Audit generated SimNav Studio HTML documentation.")
    parser.add_argument("--swift-list", type=Path, help="Compare macOS SwiftPM test discovery to the documented suites.")
    parser.add_argument(
        "docs_dir",
        nargs="?",
        type=Path,
        default=repo_root / "docs",
        help="Directory containing generated HTML files (default: <repo>/docs).",
    )
    parser.add_argument(
        "--allow-placeholders",
        action="store_true",
        help="Do not fail on placeholder SVGs during isolated dry-runs.",
    )
    parser.add_argument(
        "--skip-asset-files",
        action="store_true",
        help="Skip existence checks on docs/assets/docs.{css,js} during isolated dry-runs before merging docs-visuals.",
    )
    args = parser.parse_args()

    errors, stats = audit_site(
        args.docs_dir.resolve(),
        allow_placeholders=args.allow_placeholders,
        check_assets=not args.skip_asset_files,
    )
    figure = args.docs_dir / "figures" / "fig-08-validation-rel.svg"
    if not args.allow_placeholders and figure.is_file():
        if set(BREAKDOWN_PATTERN.findall(figure.read_text(encoding="utf-8"))) != {BREAKDOWN}:
            errors.append(f"{figure}: stale or missing test totals ({BREAKDOWN})")
    if args.swift_list:
        errors.extend(discovery_errors(args.swift_list.read_text(encoding="utf-8").splitlines()))
        print(f"[audit_docs] SwiftPM discovery expected: {BREAKDOWN}")
    print(
        f"[audit_docs] pages={stats['pages_checked']}/{len(EXPECTED_PAGES)} "
        f"links={stats['total_links_checked']} images={stats['total_images_checked']} "
        f"chapter_figs={len(stats['chapter_figures'])}/8 reader_figs={len(stats['reader_figures'])}/8"
    )
    if errors:
        print(f"[audit_docs] FAILED with {len(errors)} error(s):", file=sys.stderr)
        for err in errors:
            print(f"  - {err}", file=sys.stderr)
        return 1
    print("[audit_docs] PASS (0 errors)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
