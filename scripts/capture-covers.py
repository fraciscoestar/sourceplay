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
.p2-score-strip,
.bin-legend,
.cb-legend,
.cb-palette,
.sb-caret,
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
        "() => document.querySelectorAll('.cursor, .hinted, .selected').forEach(el => { el.classList.remove('cursor', 'hinted', 'selected'); })"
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


def stage_generic(page: Page, port: int, game_id: str, diff: str | None, seed: str | None) -> None:
    open_game(page, port, game_id, 720, 860)
    start_with_seed(page, diff, seed)
    page.wait_for_timeout(250)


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
