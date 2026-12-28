# SourcePlay — Game Ideas & Viability Catalog

This document captures candidate minijuegos for **SourcePlay**, starting with a technical viability study of the user-proposed **Ball Escape / Polyomino Sliding Puzzle**, followed by eight additional concepts chosen to complement the existing six games (*Sudoku*, *Nonograma*, *Sopa de letras*, *Rompecabezas*, *Apaga las Luces*, and *Palabra del Día*).

---

## 1. SourcePlay Quality Bar & Shared Standards

Every new game added to the monorepo should conform to the shared architecture and UX baseline established across `packages/shared` and the existing packages:

- **Deterministic seeds**: Seeded PRNG (`mulberry32` + `parseSeed` with uint32 overflow hashing) so every `#seed` reproduces the exact same puzzle across sessions and devices.
- **Four difficulty tiers**: `Fácil`, `Medio`, `Difícil`, and `Experto`, displayed via the unified `.diff-vertical-grid` menu and `.ticket` / `.tag` bar.
- **Guaranteed solvability (and uniqueness where applicable)**: Generated puzzles must be mathematically verified by a solver before presentation — never rely on naive random shuffles or guesswork.
- **Shared visual system (`@sourceplay/shared/style.css`)**:
  - `body.sp-game-page` shell, single sticky `.sp-header` (`60px`), no duplicate `<h1>`.
  - Tactile paper-and-ink palette with AA contrast in both light and dark themes (`--paper`, `--paper-deep`, `--ink`, `--teal`, `--amber`, `--navy`, `--danger`).
  - Unified z-index hierarchy (`.sp-header: 100` < `.tooltip: 120` < `.overlay: 200` < `.toast: 250`).
  - Inline SVG data-URI favicon (no `/favicon.ico` 404s) and `16/10`-friendly cover thumbnail in `apps/selector/public/assets/covers/`.
- **Core UX features**: Undo/Redo, per-session Checkpoints (DOM-built / XSS-safe, validated via `safeGetStorage`), Hint button when an exact solver exists, Help modal (`?`), live timer synced at `250ms`, and clean keyboard + pointer/touch interactions.
- **Verification**: Standalone core unit test suite (run via `esbuild` + `node`) verifying solvability, uniqueness/optimality, edge cases, determinism, and generation speed; clean `tsc --noEmit` and `npm run build:all`; desktop and `375×667` mobile browser check.

---

## 2. Deep Dive: Ball Escape / Polyomino Sliding Puzzle (*Paso Libre* / *Desbloqueo*)

**Verdict: Completely viable and a strong fit for SourcePlay**, provided the `Experto` board size and open-cell budget are constrained so exact BFS stays fast in the browser.

### 2.1 Concept & Board Layout

A **Klotski-style 2D polyomino sliding puzzle**:

- **Chamber**: An interior rectangular grid (`W × H`) with a `1×1` **left entrance pocket** (ball starts here) and a `1×1` **right exit pocket** (goal).
- **Pieces**: Mixed non-rotating polyomino blocks sliding orthogonally inside the chamber:
  - Squares: `2×2`, `1×1`
  - Dominoes / bars: `2×1`, `1×2` (optionally `3×1` / `1×3` on wider boards)
  - Bent pieces: `L`-trominoes (3-cell corners)
  - Optional **fixed pillar / wall cells** on `Difícil` and `Experto` to create richer routing while keeping the search space tight.
- **Objective**: Rearrange pieces so the red ball reaches the right exit pocket in as few moves as possible.

### 2.2 Open Rule Decisions (Confirm Before Coding)

Two rule choices change both game feel and solver modeling and should be locked in prior to implementation:

1. **Ball behavior**:
   - **Option A — Carry the ball as a piece (Klotski-style)**: The ball is itself a `1×1` movable piece. Players pull it into the chamber, park it in alcoves while shifting polyominoes around it, and guide it into the right pocket. *(Richer puzzles; directly matches "carry the ball to the other side".)*
   - **Option B — Path-clear**: Players only slide blocking blocks; the moment an open orthogonal path connects the left pocket to the right pocket, the ball rolls across automatically. *(Simpler UX and smaller reachable state space.)*
2. **What counts as 1 step**:
   - **Option A — Straight-line slide (Rush Hour style)**: Sliding a piece any distance along a single row or column counts as 1 move. *(Most intuitive for pointer dragging and keeps move counts readable.)*
   - **Option B — Single-cell step**: Moving a piece 1 cell orthogonally counts as 1 move. *(More granular; aligns naturally with single arrow-key presses.)*

Both variants work identically with BFS; only the neighbor-expansion function changes.

### 2.3 Algorithmic Viability & Exact Minimum-Steps Solver

Because every legal slide is reversible, **Breadth-First Search (BFS)** guarantees both **100% solvability** and the **exact minimum move count**, and also powers an exact **Hint** button (just like *Apaga las Luces*).

#### Fast State Representation
- **32-bit bitboard (`Int32`)**: Grids up to 32 total cells (e.g., `5×5` + 2 pockets = `27` cells; `6×5` + 2 pockets = `32` cells) fit in a single 32-bit integer mask. Arbitrary polyomino collision checks (`L`, `T`, `2×2`, bars) become a single bitwise `&` check after clearing the moving piece's current mask.
- **Symmetry canonicalization**: Identical shapes (e.g., two `1×1` squares or two horizontal `2×1` bars) are interchangeable in the visited-state hash key. Sorting piece indices within each shape class before hashing shrinks the visited graph by roughly **10×–100×**.

#### Seeded Generation (Reverse BFS + Forward BFS Verification)
1. Pack a deterministic randomized layout with the ball in the **right exit pocket** and a tight empty-cell count (typically `3–5` cells).
2. Run a **bounded reverse BFS** (e.g., capped at `25k–40k` states) to discover deep reachable states where the ball sits in the **left entrance pocket**.
3. **Avoid the single-goal upper-bound trap**: Reverse-BFS depth from *one* goal arrangement is only an **upper bound** on the true optimal solution, because the player wins under *any* yellow-block arrangement that puts the ball in the right pocket. Before accepting a candidate puzzle, run a **forward BFS** from that start state that stops immediately on the *first* state with the ball in the exit pocket. This yields the **exact true minimum steps** and filters out accidental short solutions.

### 2.4 Difficulty Scaling & State-Space Constraint

| Difficulty | Suggested Grid | Total Cells (incl. 2 pockets) | Typical Reachable States | Target JS BFS Time | Notes |
| --- | --- | --- | --- | --- | --- |
| **Fácil** | `4×4` + pockets | 18 | ~50 – 2,000 | `< 2 ms` | Quick warm-up, ~4–8 min moves |
| **Medio** | `4×5` + pockets *(sketch size)* | 22 | ~1,000 – 15,000 | `5 – 25 ms` | Classic Klotski feel, ~10–18 min moves |
| **Difícil** | `5×5` + pockets | 27 | ~5,000 – 50,000 | `20 – 100 ms` | Keep 3–4 empty cells + larger polyominoes |
| **Experto** | `6×5` (or `5×6`) + pockets | 32 | Bounded via constraints | `50 – 150 ms` | Needs tight packing / fixed pillars (see below) |

**Main technical risk (`Experto` / `6×6`+)**: An open `6×6` grid with free 2D movement, many `1×1` pieces, and 6+ empty cells explodes into millions of reachable states — far too slow for live synchronous BFS.

**Mitigations**:
1. **Tight packing**: Limit empty space to `3–4` cells and favor 3- and 4-cell polyominoes over many `1×1` squares — tighter boards are simultaneously *harder for humans* and *much smaller for BFS*.
2. **Fixed wall/pillar cells**: Adding `1–3` immovable walls on `Difícil`/`Experto` creates compelling routing around `L`-shapes while slashing the state graph by an order of magnitude.
3. **Web Worker + `.loading-veil`**: Offloading BFS to a worker (or showing the shared spinner veil like Sudoku) keeps the UI responsive even on `50–150 ms` seeds.

### 2.5 Controls, Visuals & UX Fit
- **Visuals**: Warm amber/ochre (`--amber`) or teal-accented polyomino tiles with crisp `--ink` borders, terracotta/red ball token (`--danger` adjusted for contrast), subtle recess styling on the left/right pockets.
- **Controls**: Smooth pointer drag along the piece's legal axis with live collision clamping; keyboard navigation (Tab/Arrows to select piece, Arrows/WASD to slide, `H` for exact optimal hint).
- **Win modal**: Compare player moves against the exact BFS optimal par (matching *Apaga las Luces*).

---

## 3. Additional New Game Proposals

### 3.1 Spatial & Movement Puzzles

#### 1. Tuberías / Circuito (*Netwalk / Pipes*)
- **Core rules**: Rotate orthogonal pipe/wire segments (`│`, `└`, `┬`, `┼`, end-caps) on a grid until every tile connects back to the central power source with zero open ends and zero loops.
- **Difficulty scaling**: `Fácil` (`5×5`), `Medio` (`7×7`), `Difícil` (`9×9`), `Experto` (`11×11`, optional wrap-around mode).
- **Generation & solvability**: Generate a deterministic spanning tree rooted at the center in $O(N)$, record each tile's target orientation, and scramble rotations. Guaranteed 100% solvable; **exact minimum rotations** computable directly in $O(N)$ (accounting for `180°` symmetry on `│` and `0`-rotation symmetry on `┼`).
- **UX & aesthetic fit**: Looks like a crisp architectural blueprint in SourcePlay's paper-grid theme; energized segments glow `--teal` from the source. Supports left-click rotate CW, right-click CCW, long-press/double-tap to lock a verified tile, and keyboard navigation.
- **Estimated effort**: Low–Medium.

#### 2. Deslizar sobre Hielo (*Ice Slider / Ricochet*)
- **Core rules**: Push a ball/puck orthogonally across an icy grid containing boulders/walls. Once pushed, the puck keeps sliding until it hits a wall or edge. Reach the target flag in as few slides as possible.
- **Difficulty scaling**: `Fácil` (`6×6`), `Medio` (`8×8`), `Difícil` (`10×10`), `Experto` (`12×12`, optional multi-stop checkpoints or 2 pucks where one acts as a blocker).
- **Generation & solvability**: Place deterministic obstacles + start tile and run BFS over grid positions (only `W × H` states for 1 puck!) to pick the target tile with the deepest shortest path. Rejects trivial paths; guarantees exact optimal par and instant **Hint** arrows even on `12×12`.
- **UX & aesthetic fit**: Great kinetic contrast with the slower polyomino sliding puzzle; crisp swipe, click-direction, and arrow/WASD controls with smooth CSS glide animations.
- **Estimated effort**: Low.

#### 3. Puentes (*Hashiwokakero / Bridges*)
- **Core rules**: Connect numbered islands (values `1–8`) with horizontal or vertical bridges (single or double, never crossing) so each island's bridge count matches its number and all islands form a single connected component.
- **Difficulty scaling**: `Fácil` (`6×6`, ~6–8 islands), `Medio` (`8×8`, ~12–15 islands), `Difícil` (`10×10`, ~18–22 islands), `Experto` (`12×12`, ~24–30 islands).
- **Generation & solvability**: Build a deterministic planar spanning graph first, randomly add parallel/secondary non-crossing edges, derive island numbers from final degrees, then run a constraint-propagation + backtracking solver to verify a **unique solution** (or line-deduction solvability).
- **UX & aesthetic fit**: Outstanding match for SourcePlay's ink-on-paper editorial theme. Supports drag-between-islands or click-edge cycling (`0 → 1 → 2 → 0` bridges), live dimming of satisfied islands, and error highlighting on over-bridged islands.
- **Estimated effort**: Medium–High (unique-solution verification + crisp SVG bridge rendering).

---

### 3.2 Pure Logic Deduction

#### 4. Reinas / Coronas (*Queens / Colored Star Battle*)
- **Core rules**: Divide an `N × N` grid into `N` irregular colored regions. Place **one crown per row, per column, and per region** such that no two crowns touch — not even diagonally.
- **Difficulty scaling**: `Fácil` (`6×6`), `Medio` (`7×7`), `Difícil` (`8×8`), `Experto` (`9×9` or `10×10`).
- **Generation & solvability**: First generate a valid non-touching permutation solution, grow `N` contiguous regions around those crown cells via seeded randomized flood-fill, then run an exact backtracking counter (capped at 2 solutions) to **guarantee uniqueness**. Re-shape or retry on ambiguity.
- **UX & aesthetic fit**: Fast 1–3 minute sessions (modern viral puzzle format). Tap cycles `empty → X → crown` (matching Nonogram's ergonomic feel); muted vintage paper region tints ensure strong contrast in both light and dark modes (plus subtle region border strokes for colorblind accessibility).
- **Estimated effort**: Medium.

#### 5. Buscaminas Sin Suerte (*No-Guess Minesweeper*)
- **Core rules**: Classic Minesweeper (uncover safe tiles using adjacent mine counts, flag mines, chord-click satisfied numbers), with **zero 50/50 guessing**.
- **Difficulty scaling**: `Fácil` (`9×9`, 10 mines), `Medio` (`12×12`, 24 mines), `Difícil` (`16×16`, 40 mines), `Experto` (`16×22` or `18×18`, ~60–65 mines with mobile-friendly pan/fit).
- **Generation & solvability**: Generate a minefield with the player's **first click guaranteed to open a `0`-cell clearing**, then run a deterministic logic solver (single-cell constraint propagation + coupled subset subtraction between adjacent frontier clues) to verify 100% of safe tiles can be deduced logically with zero guesses.
- **UX & aesthetic fit**: Universally understood, pairs cleanly with SourcePlay's existing Undo-free/checkpoint-or-hint conventions, timer, flag/dig tool toggle (like Nonogram's `Rellenar`/`Cruz`), and long-press mobile flagging.
- **Estimated effort**: Medium (logic solver quality is the core piece).

#### 6. Binario (*Takuzu / 0h h1*)
- **Core rules**: Fill an even `N × N` grid with two contrasting tokens (amber and teal) obeying three rules:
  1. No three identical tokens adjacent horizontally or vertically.
  2. Equal number of amber and teal tokens in every row and every column.
  3. No two rows (and no two columns) may be identical.
- **Difficulty scaling**: `Fácil` (`6×6`), `Medio` (`8×8`), `Difícil` (`10×10`), `Experto` (`12×12`).
- **Generation & solvability**: Backtrack a valid complete board under seeded ordering, then dig clues (Sudoku-style) while verifying **unique solvability** with constraint propagation + solution counter.
- **UX & aesthetic fit**: Minimalist, lightning-fast on mobile, naturally colorblind-safe when paired with distinct inner shapes or subtle glyphs (e.g., circle vs. diamond/bar), instant conflict indicators on triples/imbalances/duplicates.
- **Estimated effort**: Low.

---

### 3.3 Spanish Word & Code-Breaking

#### 7. Panal de Letras (*Spanish Spelling Bee*)
- **Core rules**: Seven hexagonal letters arranged in a honeycomb (1 mandatory center letter, 6 outer letters). Form valid Spanish words of **4+ letters** using only the 7 letters (letters may repeat), always including the center letter. *Pangramas* use all 7 letters for bonus points.
- **Difficulty scaling**: Determined by target score / valid-word pool size or mode rules: `Fácil` (smaller curated common-lemma pool, generous ranks), `Medio` (standard lemma pool), `Difícil` (larger vocabulary / accent-agnostic vs. exact-accent toggle), `Experto` (includes inflections from the full dictionary + higher rank thresholds).
- **Generation & solvability**: **Directly reuses the Spanish dictionary built for `packages/wordle`** (`~357k` forms / `~5.4k` clean lemmas with vulgarity filtering already applied). Pick 7 distinct letters guaranteed to yield at least one *pangrama* and a target valid-word count (e.g., `20–50` words) per seed.
- **UX & aesthetic fit**: Shares Wordle's lazy dictionary chunk architecture (keeps initial bundle tiny), hexagonal SVG/CSS honeycombs in `--amber` (center) and `--paper-deep` (outer), shuffle button, progress bar with Spanish rank labels, and found-word list.
- **Estimated effort**: Low–Medium (dictionary pipeline already exists!).

#### 8. Código Secreto (*Mastermind / Codebreaker*)
- **Core rules**: Deduce a hidden sequence of `4–6` tokens (colors paired with distinct numbers or geometric shapes for colorblind safety) within a fixed number of attempts. After each guess, pegs indicate exact matches (right token, right position) and misplaced matches (right token, wrong position).
- **Difficulty scaling**:
  - `Fácil`: 4 slots, 6 symbols, no repeats, 10 attempts.
  - `Medio`: 4 slots, 6 symbols, repeats allowed, 10 attempts.
  - `Difícil`: 5 slots, 8 symbols, repeats allowed, 10 attempts.
  - `Experto`: 5–6 slots, 8 symbols, repeats allowed, **Hard Mode** (subsequent guesses must stay consistent with all prior clues — mirroring Wordle's strict constraint check).
- **Generation & solvability**: Instant seeded secret code; clue feedback is exact $O(L)$ multiset matching. Optional Hint button suggests a consistent candidate via Knuth-style / entropy filtering (on 4×6 = 1,296 codes, exact minimax takes `< 10 ms`).
- **UX & aesthetic fit**: Direct visual sibling to Wordle — crisp grid rows, tactile palette/keyboard picker, clear exact vs. partial peg feedback, zero asset bloat.
- **Estimated effort**: Low.

---

## 4. Comparison Matrix & Suggested Roadmap

| Game | Category | Guarantee / Solver | Exact Optimal Par & Hint | Reuses Existing Assets | Effort |
| --- | --- | --- | --- | --- | --- |
| **Paso Libre** *(Ball Escape)* | Spatial | Reverse + Forward BFS (`Int32` bitboard) | Yes (exact min moves) | Shared UI + Undo/CP | High |
| **Tuberías / Circuito** | Spatial | Spanning tree | Yes ($O(N)$ min rotations) | Shared UI + SVG | Low–Med |
| **Deslizar sobre Hielo** | Spatial | Grid BFS | Yes (exact min slides) | Shared UI + Swipe | Low |
| **Puentes** *(Hashi)* | Spatial | Planar graph + solver | Optional | Shared UI + SVG | Med–High |
| **Reinas / Coronas** | Logic | Region flood-fill + unique solver | Optional | Shared UI + Nonogram tool UX | Medium |
| **Buscaminas Sin Suerte** | Logic | Constraint + subset logic solver | Logical next-cell hint | Shared UI + Nonogram tool UX | Medium |
| **Binario** *(Takuzu)* | Logic | Backtrack + dig holes (unique) | Constraint hint | Shared UI + Sudoku grid UX | Low |
| **Panal de Letras** | Word (ES) | Seeded pangram filter | Shows remaining count / hints | **Wordle Spanish dictionary** | Low–Med |
| **Código Secreto** | Deduction | Exact clue + optional Hard Mode | Optional minimax hint | Wordle row/feedback UX | Low |

### Recommended Build Order
1. **Quick wins (high impact, lowest risk)**: **Binario**, **Deslizar sobre Hielo**, or **Código Secreto** — clean core algorithms, minimal edge cases, fast to polish.
2. **Highest synergy with existing repo**: **Panal de Letras** — leverages the clean, lazy-loaded Spanish dictionary already built for Wordle.
3. **Standout signature puzzles**: **Paso Libre** *(Ball Escape — once the 2 rule choices in §2.2 are decided)* and **Reinas / Coronas** — deeply rewarding, strong mobile appeal, and visually iconic in SourcePlay's paper-and-ink style.
