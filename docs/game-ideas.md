# SourcePlay — Game Roadmap & Technical Catalog

This document is the **living roadmap** of **unimplemented** candidate minijuegos for **SourcePlay**. All 34 shipped games live in `apps/selector/src/main.ts` (occupying dev ports `5174–5207`).

> **Roadmap maintenance rule**: Every entry here is a future candidate only. Whenever a game is implemented and merged into the selector, **remove it** from the catalog (§2), the comparison matrix (§3), and the implementation waves (§4) so this file stays strictly accurate and never collects stale items.

---

## 1. SourcePlay Quality Bar & Shared Standards

Every new game added from this roadmap must conform to the shared architecture and UX baseline across `packages/shared` and the shipped packages:

- **Deterministic seeds**: Seeded PRNG (`mulberry32` + `parseSeed` with uint32 overflow hashing) so every `#seed` reproduces the exact same puzzle across sessions and devices.
- **Four difficulty tiers**: `Fácil`, `Medio`, `Difícil`, and `Experto`, presented through the unified `.diff-vertical-grid` start menu and `.ticket` / `.tag` bar.
- **Mathematical guarantees**: Every generated puzzle must be verified by an exact solver or constructive proof before display — unique solution where deduction requires it, exact optimal par/move counts where optimization is the goal, and zero unsolvable or guessing boards.
- **Shared visual system (`@sourceplay/shared/style.css` + sandbox-safe `theme.ts`)**:
  - `body.sp-game-page` shell, single sticky `.sp-header` (`60px`), no duplicate `<h1>`.
  - Tactile paper-and-ink palette with AA contrast in both light and dark themes (`--paper`, `--paper-deep`, `--ink`, `--teal`, `--amber`, `--navy`, `--danger`).
  - Unified z-index hierarchy (`.sp-header: 100` < `.tooltip: 120` < `.overlay: 200` < `.toast: 250`).
  - Inline SVG data-URI favicon (no `/favicon.ico` 404s) and zero hardcoded `localhost` links in production bundles.
- **Core UX baseline**: Undo/Redo where reversible, per-session Checkpoints (DOM-built / XSS-safe via `safeGetStorage`), Hint button powered by the real solver, Help modal (`?`), live timer synced at `250ms`, and clean keyboard + pointer/touch interactions.
- **Mobile-first & touch parity**: Every game and the selector **must** work cleanly on mobile phones (`375×667`, zero horizontal overflow). Never rely exclusively on right-click, hover, or physical keyboard shortcuts — every action needs an explicit tap/touch control, on-screen tool toggle, or on-screen keyboard. Use `touch-action: manipulation` (tap grids/buttons) or `touch-action: none` (drag/swipe boards) with `user-select: none`, `@media (hover: none)`-safe tooltips, and `min-width: 0` / viewport-bounded sizing so even `Experto` boards keep legible, comfortable tap targets.
- **Sequential dev ports**: Shipped games occupy `5174–5207`. New candidate packages start at port **`5208`**.
- **Verification**: Standalone core test suite (`esbuild` + `node`) checking solvability, uniqueness/optimality, determinism, edge cases, and generation speed; strict `tsc --noEmit`; `npm run build:all`; real light-theme `.jpg` cover capture (`scripts/capture-covers.py`); desktop and `375×667` mobile browser check (including `Experto` boards).

---

## 2. Candidate Games Catalog

**0 pending candidate games.** All 13 previously planned roadmap games have been implemented and wired into `apps/selector/src/main.ts` (`Bucle`, `Sin Repetir`, `Islas y Mar`, `Calcudoku`, `Rascacielos`, `Kakuro`, `Flujo`, `Láseres y Espejos`, `Almacén`, `Recorrido del Caballo`, `Solitario de Fichas`, `Mosaico de Pentominós`, and `Cuadro de Letras`).

New candidate game proposals can be added here following §1 (Quality Bar) and §5 (Checklist), starting at dev port `5208`.

---

## 3. Comparison Matrix

| # | Game | Category | Package / Port | Guarantee / Solver | Optimal Par / Hint | Target Gen Time | Reused Assets | Effort |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| — | *No pending candidates* | — | `5208+` | — | — | — | — | — |

---

## 4. Suggested Implementation Waves

*No pending implementation waves.* Add future candidate waves here when new games are proposed.

---

## 5. Cover Asset & Roadmap Maintenance Checklist

When implementing any game from this roadmap:
1. Follow `AGENTS.md` and `scripts/capture-covers.py` (`npm run capture-covers`) to capture a real light-theme `.jpg` screenshot of `.board-wrap` saved at `apps/selector/public/assets/covers/<game-id>.jpg` (no hand-drawn SVGs or dark-theme captures).
2. Wire the package into `package.json`, `scripts/assemble-build.js`, and `apps/selector/src/main.ts` using its reserved dev port.
3. Verify standalone tests, strict `tsc --noEmit`, `npm run build:all`, desktop + **`375×667` mobile touch usability (including `Experto` boards, zero horizontal overflow, full touch parity without right-click or physical keyboard)**, and visual card framing inside the `16:10` selector grid.
4. **Remove the implemented game** from `docs/game-ideas.md` (§2 catalog, §3 comparison matrix, and §4 wave list) in the same change.
