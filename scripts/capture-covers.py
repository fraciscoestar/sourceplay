#!/usr/bin/env python3
"""Capture real light-theme gameplay cover screenshots for SourcePlay games.

Usage:
  python3 scripts/capture-covers.py                 # capture default remaining covers
  python3 scripts/capture-covers.py --all           # same as default
  python3 scripts/capture-covers.py circuit bridges # capture specific game IDs
  python3 scripts/capture-covers.py --generic <id> [--diff medio] [--seed 42]
"""

from __future__ import annotations

import argparse
import functools
import http.server
import io
import os
import sys
import threading
import time
from pathlib import Path

from PIL import Image

REPO_ROOT = Path(__file__).resolve().parent.parent
DIST_DIR = REPO_ROOT / "apps" / "selector" / "dist"
COVERS_DIR = REPO_ROOT / "apps" / "selector" / "public" / "assets" / "covers"

if not os.environ.get("PLAYWRIGHT_BROWSERS_PATH") and Path("/opt/ms-playwright").exists():
    os.environ["PLAYWRIGHT_BROWSERS_PATH"] = "/opt/ms-playwright"

from playwright.sync_api import Page, sync_playwright  # noqa: E402

DEFAULT_GAMES = [
    "wordle",
    "block-escape",
    "circuit",
    "ice-slider",
    "bridges",
    "queens",
    "minesweeper",
    "binary",
    "spelling-bee",
    "codebreaker",
    "akari",
    "tents",
    "number-sums",
    "zip",
    "powers-2048",
    "word-ladder",
    "slitherlink",
    "hitori",
    "nurikabe",
    "calcudoku",
    "skyscrapers",
    "kakuro",
    "flow",
    "lasers",
    "sokoban",
    "knights-tour",
    "peg-solitaire",
    "pentomino",
    "letter-boxed",
    "color-mix",
    "kanji-pairs",
]
TARGET_WIDTH = 520
PAD_PX = 36
JPEG_QUALITY = 92

HIDE_CHROME_CSS = """
.sp-header,
.ticket,
.controls,
.ice-puck-switch,
.q-autox-bar,
.ms-tool-bar,
.ak-tool-bar,
.tn-tool-bar,
.ns-tool-bar,
.sl-tool-bar,
.ht-tool-bar,
.nk-tool-bar,
.calc-tool-bar,
.calc-numpad,
.sk-tool-bar,
.sk-numpad,
.kk-tool-bar,
.kk-combos-panel,
.kk-numpad,
.fl-color-bar,
.ls-tool-bar,
.soko-dpad,
.kt-tool-bar,
.pm-tool-bar,
.pm-tray,
.pm-drag-ghost,
.lb-chain-wrap,
.lb-input-bar,
.p2-score-strip,
.bin-legend,
.cb-legend,
.cb-palette,
.sb-caret,
.cm-tool-bar,
.cm-palette,
.kp-study-bar,
.toast,
#keyboard,
.loading-veil {
  visibility: hidden !important;
}
"""


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format: str, *args: object) -> None:
        pass


def start_static_server(directory: Path) -> tuple[http.server.ThreadingHTTPServer, int]:
    handler = functools.partial(QuietHandler, directory=str(directory))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, port


def wait_game_ready(page: Page, timeout_ms: int = 10000) -> None:
    page.evaluate("() => document.fonts ? document.fonts.ready : Promise.resolve()")
    page.wait_for_function(
        """() => {
            const veil = document.querySelector('.loading-veil');
            return !veil || !veil.classList.contains('show');
        }""",
        timeout=timeout_ms,
    )
    page.wait_for_timeout(120)


def open_game(page: Page, port: int, game_id: str, width: int, height: int) -> None:
    page.set_viewport_size({"width": width, "height": height})
    url = f"http://127.0.0.1:{port}/games/{game_id}/index.html?theme=light"
    page.goto(url, wait_until="domcontentloaded")
    page.evaluate("() => document.fonts ? document.fonts.ready : Promise.resolve()")
    page.wait_for_selector("#startGameBtn", state="visible", timeout=10000)
    page.evaluate(
        """() => {
            document.documentElement.classList.add('light-theme');
            document.documentElement.classList.remove('dark-theme');
            document.documentElement.style.colorScheme = 'light';
        }"""
    )


def start_with_seed(page: Page, diff: str | None, seed: str | None) -> None:
    if diff:
        btn = page.locator(f'button.diff-vertical-btn[data-diff="{diff}"], button.diff-vertical-btn[data-key="{diff}"]')
        if btn.count() == 0:
            raise RuntimeError(f"Difficulty button '{diff}' not found")
        btn.first.click()
    if seed is not None:
        seed_input = page.locator("#menuSeedInput")
        if seed_input.count() > 0:
            seed_input.fill(seed)
    page.locator("#startGameBtn").click()
    page.wait_for_selector("#gameArea:not(.hidden)", timeout=10000)
    wait_game_ready(page)


def capture_board(page: Page, game_id: str, pad_px: int = PAD_PX, width_out: int = TARGET_WIDTH) -> Path:
    page.mouse.move(0, 0)
    page.evaluate(
        """() => {
            document.querySelectorAll('.cursor, .is-cursor, .is-mismatch, .hinted, .is-hinted, .is-hint, .is-fix, .selected, .is-selected, .peer, .is-peer, .same, .is-same, .in-run, .in-active-run, .active-across, .active-down, .hint-on, .hint-off, .hint-sea, .hint-land, .hint-ghost, .hint-place, .hint-remove, .hint-add, .hint-reduce, .hint-from, .hint-mid, .hint-to, .hinted-rewind, .closing-target').forEach(el => {
                el.classList.remove('cursor', 'is-cursor', 'is-mismatch', 'hinted', 'is-hinted', 'is-hint', 'is-fix', 'selected', 'is-selected', 'peer', 'is-peer', 'same', 'is-same', 'in-run', 'in-active-run', 'active-across', 'active-down', 'hint-on', 'hint-off', 'hint-sea', 'hint-land', 'hint-ghost', 'hint-place', 'hint-remove', 'hint-add', 'hint-reduce', 'hint-from', 'hint-mid', 'hint-to', 'hinted-rewind', 'closing-target');
            });
            document.querySelectorAll('.fl-hint-stroke, .soko-hint-svg > *').forEach(el => el.remove());
            document.querySelectorAll('.sl-cursor-halo.visible').forEach(el => el.classList.remove('visible'));
            if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        }"""
    )
    page.add_style_tag(content=HIDE_CHROME_CSS)
    page.wait_for_timeout(120)

    box = page.locator(".board-wrap").bounding_box()
    if not box:
        raise RuntimeError(f"Could not find .board-wrap bounding box for {game_id}")

    vp = page.viewport_size or {"width": 720, "height": 860}
    left = max(0.0, box["x"] - pad_px)
    top = max(0.0, box["y"] - pad_px)
    right = min(float(vp["width"]), box["x"] + box["width"] + pad_px)
    bottom = min(float(vp["height"]), box["y"] + box["height"] + pad_px)

    png_bytes = page.screenshot(full_page=False)
    img = Image.open(io.BytesIO(png_bytes)).convert("RGB")
    scale_x = img.width / vp["width"]
    scale_y = img.height / vp["height"]

    crop_box = (
        round(left * scale_x),
        round(top * scale_y),
        round(right * scale_x),
        round(bottom * scale_y),
    )
    cropped = img.crop(crop_box)
    new_height = round(cropped.height * (width_out / cropped.width))
    resized = cropped.resize((width_out, new_height), Image.Resampling.LANCZOS)

    COVERS_DIR.mkdir(parents=True, exist_ok=True)
    out_path = COVERS_DIR / f"{game_id}.jpg"
    resized.save(out_path, format="JPEG", quality=JPEG_QUALITY, optimize=True)
    print(f"Captured {out_path.relative_to(REPO_ROOT)} ({width_out}x{new_height})")
    return out_path


def stage_wordle(page: Page, port: int) -> None:
    guesses = ["PLANO", "CALOR", "RADIO", "LIBRO", "CAMPO", "MUNDO", "TORRE", "NORTE"]
    active_prefix = "MAR"

    for seed in range(1, 61):
        open_game(page, port, "wordle", 520, 560)
        start_with_seed(page, None, str(seed))
        # Ensure it's a 5-letter target word so all rows look crisp and compact
        first_row_tiles = page.locator("#board .row-guess").first.locator(".tile").count()
        if first_row_tiles != 5:
            continue

        submitted = 0
        solved = False
        for word in guesses:
            if submitted >= 3:
                break
            page.keyboard.type(word)
            page.wait_for_timeout(40)
            page.locator("#submitGuessBtn").click()
            page.wait_for_timeout(200)
            rows_now = page.locator("#board .row-guess").count()
            if page.locator("#winOverlay.show").count() > 0:
                solved = True
                break
            if rows_now > submitted + 1:
                submitted += 1

        if solved or submitted < 3:
            continue

        correct_n = page.locator("#board .tile.correct").count()
        present_n = page.locator("#board .tile.present").count()
        absent_n = page.locator("#board .tile.absent").count()
        if correct_n >= 2 and present_n >= 2 and absent_n >= 3:
            page.keyboard.type(active_prefix)
            page.wait_for_timeout(350)
            print(f"  wordle seed={seed}: correct={correct_n}, present={present_n}, absent={absent_n}")
            return

    raise RuntimeError("Could not find a suitable 5-letter Wordle seed in 1..60")


def stage_block_escape(page: Page, port: int) -> None:
    open_game(page, port, "block-escape", 720, 860)
    start_with_seed(page, "experto", "1120373175")
    page.keyboard.press("ArrowRight")
    page.wait_for_timeout(200)


def stage_circuit(page: Page, port: int) -> None:
    open_game(page, port, "circuit", 720, 860)
    start_with_seed(page, "medio", "42")

    for _ in range(18):
        if page.locator("#winOverlay.show").count() > 0:
            break
        energized = page.locator(".cc-tile.energized").count()
        total = page.locator(".cc-tile").count()
        if total > 0 and energized >= max(18, total // 2):
            break
        page.locator("#hintBtn").click()
        page.wait_for_timeout(60)
        hinted = page.locator(".cc-tile.hinted")
        if hinted.count() == 0:
            break
        box = hinted.first.bounding_box()
        if not box:
            break
        page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
        page.wait_for_timeout(100)

    # Clear any stray hint ring if present
    page.wait_for_timeout(260)


def stage_ice_slider(page: Page, port: int) -> None:
    open_game(page, port, "ice-slider", 720, 860)
    start_with_seed(page, "dificil", "18")
    page.wait_for_timeout(250)


def stage_bridges(page: Page, port: int) -> None:
    open_game(page, port, "bridges", 720, 860)
    start_with_seed(page, "medio", "42")

    for _ in range(14):
        if page.locator("#winOverlay.show").count() > 0:
            break
        page.locator("#hintBtn").click()
        page.wait_for_timeout(60)
        hint_line = page.locator(".br-hint-line")
        if hint_line.count() == 0:
            break
        cls = hint_line.first.get_attribute("class") or ""
        if "remove" in cls:
            break
        toast_text = page.locator("#toast").text_content() or ""
        box = hint_line.first.bounding_box()
        if not box:
            break
        cx = box["x"] + box["width"] / 2
        cy = box["y"] + box["height"] / 2
        page.mouse.click(cx, cy)
        page.wait_for_timeout(60)
        if "doble" in toast_text.lower() and page.locator(".br-hint-line").count() > 0:
            page.mouse.click(cx, cy)
            page.wait_for_timeout(60)

    page.wait_for_timeout(220)


def stage_queens(page: Page, port: int) -> None:
    open_game(page, port, "queens", 720, 860)
    start_with_seed(page, "medio", "42")
    # Enable Auto-X briefly for 2 crowns so the board shows regions, crowns, and crisp X marks
    page.locator("#autoXBtn").click()
    for step in range(4):
        if step == 2:
            page.locator("#autoXBtn").click()
        page.locator("#hintBtn").click()
        page.wait_for_timeout(50)
        hinted = page.locator(".q-cell.hinted")
        if hinted.count() == 0:
            break
        # Click twice from empty -> X -> crown (or once if already X from Auto-X)
        idx = hinted.first.get_attribute("data-idx")
        el = page.locator(f'.q-cell[data-idx="{idx}"]')
        for _ in range(3):
            if el.get_attribute("data-val") == "2":
                break
            el.click()
            page.wait_for_timeout(40)
    page.wait_for_timeout(180)


def stage_minesweeper(page: Page, port: int) -> None:
    open_game(page, port, "minesweeper", 720, 860)
    start_with_seed(page, "medio", "42")
    start_cell = page.locator(".ms-start-cell")
    if start_cell.count() > 0:
        start_cell.first.click()
        page.wait_for_timeout(120)
    for _ in range(8):
        page.locator("#hintBtn").click()
        page.wait_for_timeout(40)
        hinted = page.locator(".ms-cell.hinted")
        if hinted.count() == 0:
            break
        toast_text = (page.locator("#toast").text_content() or "").lower()
        if "marca mina" in toast_text:
            page.locator("#toolFlagBtn").click()
            hinted.first.click()
            page.locator("#toolDigBtn").click()
        else:
            hinted.first.click()
        page.wait_for_timeout(50)
    page.wait_for_timeout(180)


def stage_binary(page: Page, port: int) -> None:
    open_game(page, port, "binary", 720, 860)
    start_with_seed(page, "medio", "42")
    for _ in range(10):
        page.locator("#hintBtn").click()
        page.wait_for_timeout(40)
        hinted = page.locator(".bin-cell.hinted")
        if hinted.count() == 0:
            break
        toast_text = (page.locator("#toast").text_content() or "").lower()
        want = "1" if "azulado" in toast_text else "0"
        idx = hinted.first.get_attribute("data-idx")
        el = page.locator(f'.bin-cell[data-idx="{idx}"]')
        for _ in range(3):
            if el.get_attribute("data-val") == want:
                break
            el.click()
            page.wait_for_timeout(30)
    page.wait_for_timeout(180)


def stage_spelling_bee(page: Page, port: int) -> None:
    open_game(page, port, "spelling-bee", 540, 740)
    start_with_seed(page, "medio", "42")
    # Submit 4 real Spanish words so progress bar and found-words strip feel alive
    for word in ["ARCO", "ROCA", "FARO", "FINCA"]:
        page.keyboard.type(word)
        page.wait_for_timeout(40)
        page.keyboard.press("Enter")
        page.wait_for_timeout(80)
    page.keyboard.type("FRANC")
    page.wait_for_timeout(200)


def stage_codebreaker(page: Page, port: int) -> None:
    open_game(page, port, "codebreaker", 540, 820)
    start_with_seed(page, "medio", "42")
    # Submit 6 varied guesses + 2 partial tokens on row 7 so center 16:10 crop is rich
    for seq in ["1234", "3561", "2465", "5143", "6321", "4256"]:
        if page.locator("#victoryOverlay.show, #lossOverlay.show").count() > 0:
            break
        page.keyboard.type(seq)
        page.wait_for_timeout(40)
        page.locator("#submitBtn").click()
        page.wait_for_timeout(80)
    if page.locator("#victoryOverlay.show, #lossOverlay.show").count() == 0:
        page.keyboard.type("36")
    page.wait_for_timeout(180)


def stage_akari(page: Page, port: int) -> None:
    open_game(page, port, "akari", 720, 860)
    start_with_seed(page, "medio", "42")
    for _ in range(45):
        if page.locator("#winOverlay.show").count() > 0 or page.locator(".ak-cell.bulb").count() >= 6:
            break
        page.locator("#hintBtn").click()
        page.wait_for_timeout(35)
        hinted = page.locator(".ak-cell.hinted")
        if hinted.count() == 0:
            break
        toast_text = (page.locator("#toast").text_content() or "").lower()
        idx = hinted.first.get_attribute("data-idx")
        el = page.locator(f'.ak-cell[data-idx="{idx}"]')
        if "sin bombilla" in toast_text:
            page.locator("#toolMarkBtn").click()
            el.click()
            page.locator("#toolBulbBtn").click()
        else:
            el.click()
        page.wait_for_timeout(35)
    page.wait_for_timeout(180)


def stage_tents(page: Page, port: int) -> None:
    open_game(page, port, "tents", 720, 860)
    start_with_seed(page, "medio", "42")
    # Clear 0-tally rows/columns in one click first so subsequent hints place tents
    for i in range(page.locator(".tn-clue.exact").count()):
        page.locator(".tn-clue.exact").nth(i).click()
        page.wait_for_timeout(25)
    for _ in range(35):
        if page.locator("#winOverlay.show").count() > 0 or page.locator('.tn-cell[data-val="1"]').count() >= 6:
            break
        page.locator("#hintBtn").click()
        page.wait_for_timeout(35)
        hinted = page.locator(".tn-cell.hinted")
        if hinted.count() == 0:
            break
        toast_text = (page.locator("#toast").text_content() or "").lower()
        idx = hinted.first.get_attribute("data-idx")
        el = page.locator(f'.tn-cell[data-idx="{idx}"]')
        if "hierba" in toast_text:
            page.locator("#toolGrassBtn").click()
            el.click()
            page.locator("#toolTentBtn").click()
        else:
            el.click()
        page.wait_for_timeout(35)
    page.wait_for_timeout(180)


def stage_number_sums(page: Page, port: int) -> None:
    open_game(page, port, "number-sums", 720, 860)
    start_with_seed(page, "dificil", "42")
    for _ in range(16):
        page.locator("#hintBtn").click()
        page.wait_for_timeout(40)
        hinted = page.locator(".ns-cell.hinted")
        if hinted.count() == 0:
            break
        toast_text = (page.locator("#toast").text_content() or "").lower()
        idx = hinted.first.get_attribute("data-idx")
        el = page.locator(f'.ns-cell[data-idx="{idx}"]')
        if "descart" in toast_text:
            page.locator("#toolDropBtn").click()
            el.click()
            page.locator("#toolKeepBtn").click()
        else:
            el.click()
        page.wait_for_timeout(35)
    page.wait_for_timeout(180)


def stage_zip(page: Page, port: int) -> None:
    open_game(page, port, "zip", 720, 860)
    start_with_seed(page, "medio", "42")
    for _ in range(19):
        page.locator("#hintBtn").click()
        page.wait_for_timeout(35)
        hinted = page.locator(".zip-cell.hinted")
        if hinted.count() == 0:
            break
        box = hinted.first.bounding_box()
        if not box:
            break
        page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
        page.wait_for_timeout(35)
    page.wait_for_timeout(180)


def stage_powers_2048(page: Page, port: int) -> None:
    open_game(page, port, "powers-2048", 560, 760)
    start_with_seed(page, "experto", "42")
    seq = ["ArrowLeft", "ArrowDown", "ArrowLeft", "ArrowUp", "ArrowRight", "ArrowDown"] * 7
    for key in seq:
        if page.locator("#winOverlay.show, #loseOverlay.show").count() > 0:
            break
        page.keyboard.press(key)
        page.wait_for_timeout(35)
    page.wait_for_timeout(200)


def stage_word_ladder(page: Page, port: int) -> None:
    open_game(page, port, "word-ladder", 540, 800)
    start_with_seed(page, "medio", "42")
    # Optimal path for medio seed 42: LIMAR -> TIMAR -> TIRAR -> MIRAR -> MORAR -> MORAL
    for idx, ch in [(0, "T"), (2, "R"), (0, "M")]:
        tiles = page.locator("#activeRungRow .wl-tile.active")
        tiles.nth(idx).click()
        page.wait_for_timeout(35)
        page.keyboard.press(ch)
        page.wait_for_timeout(35)
        page.keyboard.press("Enter")
        page.wait_for_timeout(90)
    # Type partial next step (MORAR) on row 4 without submitting
    page.locator("#activeRungRow .wl-tile.active").nth(1).click()
    page.wait_for_timeout(35)
    page.keyboard.press("O")
    page.wait_for_timeout(180)


def stage_slitherlink(page: Page, port: int) -> None:
    open_game(page, port, "slitherlink", 720, 880)
    start_with_seed(page, "medio", "42")
    arc_edges = [
        36, 90, 30, 91, 99, 107, 52, 53,
        54, 55, 111, 48, 47, 101, 39, 92,
        32, 33, 94, 41, 95, 87, 79, 20,
        19, 77, 25, 76, 68, 11,
    ]
    x_edges = [24, 84, 31, 83]
    page.evaluate(
        """() => {
            window.__slEdgeCenter = (edgeIdx) => {
                const svg = document.getElementById('boardSvg');
                const line = svg.querySelector(`.sl-hit-edge[data-edge="${edgeIdx}"]`);
                if (!line) return null;
                const x = (parseFloat(line.getAttribute('x1')) + parseFloat(line.getAttribute('x2'))) / 2;
                const y = (parseFloat(line.getAttribute('y1')) + parseFloat(line.getAttribute('y2'))) / 2;
                const pt = svg.createSVGPoint();
                pt.x = x;
                pt.y = y;
                const sp = pt.matrixTransform(svg.getScreenCTM());
                return [sp.x, sp.y];
            };
        }"""
    )
    page.locator("#toolLineBtn").click()
    for e in arc_edges:
        pt = page.evaluate(f"() => window.__slEdgeCenter({e})")
        if pt:
            page.mouse.click(pt[0], pt[1])
            page.wait_for_timeout(15)
    page.locator("#toolXBtn").click()
    for e in x_edges:
        pt = page.evaluate(f"() => window.__slEdgeCenter({e})")
        if pt:
            page.mouse.click(pt[0], pt[1])
            page.wait_for_timeout(15)
    page.evaluate("() => { const s = document.getElementById('boardSvg'); if (s) s.blur(); }")
    page.wait_for_timeout(200)


def stage_hitori(page: Page, port: int) -> None:
    open_game(page, port, "hitori", 720, 880)
    start_with_seed(page, "medio", "42")
    for _ in range(18):
        if page.locator("#winOverlay.show").count() > 0:
            break
        page.locator("#hintBtn").click()
        page.wait_for_timeout(30)
        hinted = page.locator(".ht-cell.hinted")
        if hinted.count() == 0:
            break
        toast_text = (page.locator("#toast").text_content() or "").lower()
        if "sombrea" in toast_text and "sin sombrear" not in toast_text:
            page.locator("#toolShadeBtn").click()
        else:
            page.locator("#toolCircleBtn").click()
        hinted.first.click()
        page.wait_for_timeout(30)
    page.wait_for_timeout(200)


def stage_nurikabe(page: Page, port: int) -> None:
    open_game(page, port, "nurikabe", 720, 880)
    start_with_seed(page, "medio", "42")
    for _ in range(24):
        if page.locator("#winOverlay.show").count() > 0:
            break
        page.locator("#hintBtn").click()
        page.wait_for_timeout(30)
        sea_h = page.locator(".nk-cell.hint-sea")
        land_h = page.locator(".nk-cell.hint-land")
        if sea_h.count() > 0:
            page.locator("#toolSeaBtn").click()
            sea_h.first.click()
        elif land_h.count() > 0:
            page.locator("#toolLandBtn").click()
            land_h.first.click()
        else:
            break
        page.wait_for_timeout(25)
    page.wait_for_timeout(200)


def stage_calcudoku(page: Page, port: int) -> None:
    open_game(page, port, "calcudoku", 720, 920)
    start_with_seed(page, "medio", "42")
    sol = [
        1, 4, 2, 5, 3,
        5, 2, 1, 3, 4,
        3, 1, 5, 4, 2,
        4, 5, 3, 2, 1,
        2, 3, 4, 1, 5,
    ]
    # Fill 12 balanced mid-game cells across rows 0-3 (skip already-filled givens)
    fill_indices = [0, 1, 3, 5, 6, 8, 10, 11, 12, 14, 16, 18]
    for idx in fill_indices:
        cell = page.locator(f'.calc-cell[data-idx="{idx}"]')
        if cell.count() == 0:
            continue
        cell.click()
        page.keyboard.press(str(sol[idx]))
        page.wait_for_timeout(25)
    page.keyboard.press("Escape")
    page.wait_for_timeout(200)


def stage_skyscrapers(page: Page, port: int) -> None:
    open_game(page, port, "skyscrapers", 720, 920)
    start_with_seed(page, "medio", "42")
    sol = [
        4, 1, 5, 3, 2,
        5, 3, 4, 2, 1,
        1, 4, 2, 5, 3,
        2, 5, 3, 1, 4,
        3, 2, 1, 4, 5,
    ]
    fill_indices = [0, 1, 2, 3, 4, 6, 7, 9, 10, 12, 13, 16, 18]
    for idx in fill_indices:
        cell = page.locator(f'.sk-cell[data-idx="{idx}"]')
        if cell.count() == 0:
            continue
        cls = cell.get_attribute("class") or ""
        if "given" in cls:
            continue
        cell.click()
        page.keyboard.press(str(sol[idx]))
        page.wait_for_timeout(25)
    page.keyboard.press("Escape")
    page.wait_for_timeout(200)


def stage_kakuro(page: Page, port: int) -> None:
    open_game(page, port, "kakuro", 720, 960)
    # Seed 5 has a much fuller central crossword (31 white cells, 19 in center)
    start_with_seed(page, "medio", "5")
    moves = [
        (16, 8), (17, 9), (20, 8), (21, 9),
        (23, 5), (24, 9), (25, 7), (26, 8),
        (29, 7), (30, 5), (31, 2), (32, 8),
        (33, 6), (40, 3),
    ]
    for idx, val in moves:
        cell = page.locator(f'.kk-cell.white[data-idx="{idx}"]')
        if cell.count() == 0:
            continue
        cell.click()
        page.keyboard.press(str(val))
        page.wait_for_timeout(25)
    page.keyboard.press("Escape")
    page.wait_for_timeout(200)


def stage_flow(page: Page, port: int) -> None:
    open_game(page, port, "flow", 720, 880)
    start_with_seed(page, "medio", "42")
    for _ in range(5):
        if page.locator("#winOverlay.show").count() > 0:
            break
        page.locator("#hintBtn").click()
        page.wait_for_timeout(80)
    # Wait briefly for hint auto-clear / strip dashed overlay in capture_board
    page.wait_for_timeout(200)


def stage_lasers(page: Page, port: int) -> None:
    open_game(page, port, "lasers", 720, 880)
    start_with_seed(page, "experto", "42")
    for _ in range(4):
        if page.locator("#winOverlay.show").count() > 0:
            break
        page.locator("#hintBtn").click()
        page.wait_for_timeout(45)
        hinted = page.locator(".hint-place")
        if hinted.count() == 0:
            break
        toast_text = page.locator("#toast").text_content() or ""
        if "\\" in toast_text:
            page.locator("#toolBackslashBtn").click()
        else:
            page.locator("#toolSlashBtn").click()
        hinted.first.click()
        page.wait_for_timeout(50)
    page.wait_for_timeout(220)


def stage_sokoban(page: Page, port: int) -> None:
    open_game(page, port, "sokoban", 720, 900)
    start_with_seed(page, "medio", "42")
    arrows = [
        "ArrowUp", "ArrowLeft",
        "ArrowRight", "ArrowDown", "ArrowDown", "ArrowDown",
        "ArrowLeft", "ArrowLeft", "ArrowUp", "ArrowUp", "ArrowUp",
        "ArrowUp", "ArrowUp",
        "ArrowRight", "ArrowUp", "ArrowLeft",
        "ArrowLeft",
    ]
    for key in arrows:
        page.keyboard.press(key)
        page.wait_for_timeout(45)
    page.wait_for_timeout(240)


def stage_knights_tour(page: Page, port: int) -> None:
    open_game(page, port, "knights-tour", 720, 880)
    start_with_seed(page, "medio", "42")
    for _ in range(11):
        if page.locator("#winOverlay.show").count() > 0:
            break
        page.locator("#hintBtn").click()
        page.wait_for_timeout(35)
        hinted = page.locator(".kt-bg-cell.hinted, .hinted")
        if hinted.count() == 0:
            break
        box = hinted.first.bounding_box()
        if not box:
            break
        page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
        page.wait_for_timeout(50)
    page.wait_for_timeout(200)


def stage_peg_solitaire(page: Page, port: int) -> None:
    open_game(page, port, "peg-solitaire", 720, 860)
    start_with_seed(page, "experto", "2")
    for _ in range(5):
        if page.locator("#winOverlay.show").count() > 0:
            break
        page.locator("#hintBtn").click()
        page.wait_for_timeout(40)
        src = page.locator(".hint-from")
        dst = page.locator(".hint-to")
        if src.count() == 0 or dst.count() == 0:
            break
        src.first.click()
        page.wait_for_timeout(50)
        dst.first.click()
        page.wait_for_timeout(140)
    page.wait_for_timeout(220)


def stage_pentomino(page: Page, port: int) -> None:
    open_game(page, port, "pentomino", 720, 960)
    start_with_seed(page, "experto", "2")
    # Place 8 of 12 colorful pentominoes using the exact DLX hint button
    for _ in range(8):
        badge_before = page.locator("#placedBadge").text_content() or ""
        page.locator("#hintBtn").click()
        page.wait_for_timeout(40)
        coords = page.evaluate(
            """() => Array.from(document.querySelectorAll('.pm-cell.hint-ghost')).map(el => [el.dataset.dr, el.dataset.dc])"""
        )
        if not coords:
            break
        placed = False
        for dr, dc in coords:
            if page.locator(".pm-cell.hint-ghost").count() == 0:
                page.locator("#hintBtn").click()
                page.wait_for_timeout(30)
            page.locator(f'.pm-cell[data-dr="{dr}"][data-dc="{dc}"]').click()
            page.wait_for_timeout(30)
            if (page.locator("#placedBadge").text_content() or "") != badge_before:
                placed = True
                break
        if not placed:
            break
    page.wait_for_timeout(200)


def stage_letter_boxed(page: Page, port: int) -> None:
    open_game(page, port, "letter-boxed", 640, 860)
    start_with_seed(page, "medio", "42")
    # Commit word 1 ("CONSULTAR") -> faint dashed ink zig-zag across square
    for ch in "CONSULTAR":
        page.locator(f'.lb-node-btn[data-letter="{ch}"]').click()
        page.wait_for_timeout(25)
    page.locator("#lbSubmitBtn").click()
    page.wait_for_timeout(120)
    # Type partial word 2 ("EVEREN" after auto-prefilled anchor 'R') -> bold solid teal zig-zag
    for ch in "EVEREN":
        page.locator(f'.lb-node-btn[data-letter="{ch}"]').click()
        page.wait_for_timeout(25)
    page.wait_for_timeout(220)


def stage_generic(page: Page, port: int, game_id: str, diff: str | None, seed: str | None) -> None:
    open_game(page, port, game_id, 720, 860)
    start_with_seed(page, diff, seed)
    page.wait_for_timeout(250)


def stage_color_mix(page: Page, port: int) -> None:
    page.set_viewport_size({"width": 620, "height": 900})
    url = f"http://127.0.0.1:{port}/games/color-mix/index.html?theme=light&diff=medio&seed=11"
    page.goto(url, wait_until="domcontentloaded")
    page.wait_for_selector("#gameArea:not(.hidden)", timeout=10000)
    wait_game_ready(page)

    def apply_drops(counts: list[int]) -> None:
        clear_btn = page.locator("#clearBowlBtn")
        if not clear_btn.is_disabled():
            clear_btn.click()
        plus_btns = page.locator(".cm-tube .cm-step-btn.plus")
        total = plus_btns.count()
        for idx, n in enumerate(counts):
            if idx >= total:
                break
            for _ in range(n):
                plus_btns.nth(idx).click()

    # seed=11 palette: blanco-titanio, bermellon, magenta-quinacridona, verde-viridian, siena-tostada
    # 3 vivid progressive brushstrokes approaching warm terracotta (#AE492B) without winning
    for combo in ([1, 0, 1, 1, 0], [0, 1, 2, 0, 1], [1, 1, 0, 0, 2]):
        if page.locator("#winOverlay.show").count() > 0:
            break
        apply_drops(combo)
        if page.locator("#testMixBtn").is_enabled():
            page.locator("#testMixBtn").click()
            page.wait_for_timeout(40)

    # Leave a rich coral-sienna blend sitting in the live ceramic bowl
    if page.locator("#winOverlay.show").count() == 0:
        apply_drops([1, 2, 0, 0, 1])
    page.wait_for_timeout(120)


def stage_kanji_pairs(page: Page, port: int) -> None:
    page.set_viewport_size({"width": 620, "height": 900})
    url = f"http://127.0.0.1:{port}/games/kanji-pairs/index.html?theme=light&noken=n5&mode=kanji-kanji&diff=medio&seed=48"
    page.goto(url, wait_until="domcontentloaded")
    page.wait_for_selector("#gameArea:not(.hidden) .kp-card", timeout=10000)
    wait_game_ready(page)

    # Disable flip transition for deterministic instant card staging
    page.add_style_tag(content=".kp-card-inner { transition: none !important; }")

    # Match 3 iconic pairs (人 Persona, 母子 Madre y niño, 山 Montaña — zero ellipsis)
    for pid in (0, 2, 7):
        pair_cards = page.locator(f'.kp-card[data-pair-id="{pid}"]')
        if pair_cards.count() == 2:
            pair_cards.nth(0).click()
            pair_cards.nth(1).click()

    # Open 2 different unmatched cards in rows 1-2 (prevent mismatch auto-close during capture)
    page.evaluate(
        """() => {
            const origSetTimeout = window.setTimeout;
            window.setTimeout = function(fn, ms, ...args) {
                if (ms === 720) return 0;
                return origSetTimeout.call(window, fn, ms, ...args);
            };
        }"""
    )
    page.locator('.kp-card[data-index="4"]').click()
    page.locator('.kp-card[data-index="5"]').click()

    page.wait_for_timeout(120)


STAGERS = {
    "wordle": stage_wordle,
    "block-escape": stage_block_escape,
    "circuit": stage_circuit,
    "ice-slider": stage_ice_slider,
    "bridges": stage_bridges,
    "queens": stage_queens,
    "minesweeper": stage_minesweeper,
    "binary": stage_binary,
    "spelling-bee": stage_spelling_bee,
    "codebreaker": stage_codebreaker,
    "akari": stage_akari,
    "tents": stage_tents,
    "number-sums": stage_number_sums,
    "zip": stage_zip,
    "powers-2048": stage_powers_2048,
    "word-ladder": stage_word_ladder,
    "slitherlink": stage_slitherlink,
    "hitori": stage_hitori,
    "nurikabe": stage_nurikabe,
    "calcudoku": stage_calcudoku,
    "skyscrapers": stage_skyscrapers,
    "kakuro": stage_kakuro,
    "flow": stage_flow,
    "lasers": stage_lasers,
    "sokoban": stage_sokoban,
    "knights-tour": stage_knights_tour,
    "peg-solitaire": stage_peg_solitaire,
    "pentomino": stage_pentomino,
    "letter-boxed": stage_letter_boxed,
    "color-mix": stage_color_mix,
    "kanji-pairs": stage_kanji_pairs,
}


def main() -> int:
    parser = argparse.ArgumentParser(description="Capture light-theme cover screenshots for SourcePlay games.")
    parser.add_argument("games", nargs="*", help="Game IDs to capture (default: remaining 5 games).")
    parser.add_argument("--all", action="store_true", help="Capture all default configured games.")
    parser.add_argument("--generic", metavar="GAME_ID", help="Capture any future game using generic startup.")
    parser.add_argument("--diff", default="medio", help="Difficulty key for --generic mode (default: medio).")
    parser.add_argument("--seed", default="42", help="Seed value for --generic mode (default: 42).")
    args = parser.parse_args()

    if not DIST_DIR.exists():
        print(f"Error: {DIST_DIR} does not exist. Run 'npm run build:all' first.", file=sys.stderr)
        return 1

    server, port = start_static_server(DIST_DIR)
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            context = browser.new_context(device_scale_factor=2)
            page = context.new_page()

            if args.generic:
                stage_generic(page, port, args.generic, args.diff, args.seed)
                capture_board(page, args.generic)
            else:
                targets = DEFAULT_GAMES if (args.all or not args.games) else args.games
                for game_id in targets:
                    if game_id in STAGERS:
                        STAGERS[game_id](page, port)
                    else:
                        print(f"No custom stager for '{game_id}', using generic startup (diff={args.diff}, seed={args.seed})")
                        stage_generic(page, port, game_id, args.diff, args.seed)
                    capture_board(page, game_id)

            browser.close()
    finally:
        server.shutdown()
        server.server_close()

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
