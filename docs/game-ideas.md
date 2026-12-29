# SourcePlay — Game Roadmap & Technical Catalog

This document is the **living roadmap** of **unimplemented** candidate minijuegos for **SourcePlay**. All 21 shipped games live in `apps/selector/src/main.ts` (occupying dev ports `5174–5194`).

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
- **Sequential dev ports**: Shipped games occupy `5174–5194`. New candidate packages start at port **`5195`** (`5195–5207` reserved below).
- **Verification**: Standalone core test suite (`esbuild` + `node`) checking solvability, uniqueness/optimality, determinism, edge cases, and generation speed; strict `tsc --noEmit`; `npm run build:all`; real light-theme `.jpg` cover capture (`scripts/capture-covers.py`); desktop and `375×667` mobile browser check (including `Experto` boards).

---

## 2. Candidate Games Catalog

13 candidate games organized across five categories, designed for crisp tactile play in SourcePlay's editorial paper-and-ink aesthetic.

### 2.1 Pure Logic & Paper-and-Pencil Classics (Nikoli & Placement)

#### 1. Cerca / Bucle (*Slitherlink*)
- **Package & dev port**: `packages/slitherlink` (`@sourceplay/slitherlink`), port `5195`.
- **Core rules**: A dot lattice displays `0–3` numeric clues inside cells. Draw segments between adjacent dots to form a **single closed, non-crossing, non-branching loop** so every clued cell has exactly that many loop edges around it. Unclued cells may have any number of edges (`0–3`).
- **Difficulty scaling**:
  - `Fácil`: `5×5` cell grid (`6×6` dots), dense clues (~55–65%), generous `0` and `3` anchors.
  - `Medio`: `7×7` cell grid (`8×8` dots), moderate clues (~45–52%).
  - `Difícil`: `9×9` cell grid (`10×10` dots), sparser clues (~38–44%), frequent diagonal `3–3` and `1–3` corridors.
  - `Experto`: `11×11` cell grid (`12×12` dots), minimal clues (~34–40%), no trivial isolated `0` boxes.
- **Deterministic generation, solver guarantee & performance**:
  - *Construction*: Grow a seeded simple-connected polyomino inside the `N×N` grid using randomized boundary expansion/carving (avoiding degenerate `1×1` squares and ensuring interior bends), then extract its exact perimeter edge set as the ground-truth loop and compute all cell edge counts.
  - *Uniqueness solver*: Edge states `unknown / on / off`. Run iterative constraint propagation:
    1. Cell satisfaction / exhaustion (`on == clue` -> remaining `off`; `on + unknown == clue` -> remaining `on`).
    2. Vertex degree-2 rules (degree `2` closes other incident edges; degree `1` with 1 unknown forces continuation; degree `0` with 1 unknown forces `off`).
    3. Classic Nikoli patterns (`0–3` adjacency, corner `3` / `1`, diagonal `3–3`, adjacent `3–3`).
    4. Union-Find premature-subloop rejection (forbid any `on` edge connecting two endpoints already in the same component unless it completes all `on` edges globally).
    5. Backtrack on highest-constraint cell/vertex (capped at 2 solutions) to verify uniqueness while greedily stripping clues.
  - *Target JS latency & mitigations*: `5×5`: `< 5 ms`; `7×7`: `5–20 ms`; `9×9`: `15–50 ms`; `11×11`: `40–140 ms`. Mitigate `11×11` tail latency with seeded bounded retries, precomputed edge-to-cell adjacency arrays (`Uint8Array`), and `.loading-veil` during generation.
- **Controls, UX, accessibility & `16:10` cover visual**:
  - *Controls*: Click/tap an edge to cycle `empty → line → X`; drag smoothly across dots to draw continuous `--ink`/`--teal` loop strokes; generous invisible edge hitboxes (`12–16px` perpendicular to each segment) plus an explicit **`Línea / X` tool toggle** so `11×11` edges remain comfortable by thumb on `375×667`; right-click marks `X` exclusions on desktop; keyboard dot-cursor + Arrow/WASD + Space/X.
  - *Hint*: Runs propagation from the player's current board state (or flags an incorrect edge) and highlights the forced segment + rule explanation toast.
  - *Visual & cover*: Looks extraordinary in `#ECE7D6` cream paper — crisp charcoal dots, serif numerals, bold hand-inked `--teal` loop winding around muted clue cells, subtle dashed `×` marks. Center the mid-game loop cluster cleanly for `16:10`.
- **Reused assets & estimated effort**: Shared header/timer/undo/checkpoints; custom SVG/CSS edge grid. **Effort: High** (richest propagation solver + crisp edge hit-testing).

#### 2. Sin Repetir (*Hitori*)
- **Package & dev port**: `packages/hitori` (`@sourceplay/hitori`), port `5196`.
- **Core rules**: A grid is completely filled with numbers `1..N`. Shade (darken) a subset of cells so that: (1) **no unshaded number repeats** in any row or column, (2) **no two shaded cells touch orthogonally**, and (3) **all unshaded cells form one orthogonally connected group**.
- **Difficulty scaling**:
  - `Fácil`: `5×5` grid (numbers `1–5`), generous `A-B-A` and `A-A-A` patterns.
  - `Medio`: `7×7` grid (numbers `1–7`).
  - `Difícil`: `9×9` grid (numbers `1–9`).
  - `Experto`: `11×11` grid (numbers `1–11`), fewer obvious pairs, heavier connectivity deductions.
- **Deterministic generation, solver guarantee & performance**:
  - *Construction*: Generate a seeded randomized `N×N` Latin square. Select an independent set of cells to shade (~20–28% of the board) while verifying via BFS that unshaded cells remain 1-connected. Overwrite each shaded cell with a value already present in its row or column (ensuring it creates a visible duplicate), leaving unshaded cells untouched.
  - *Uniqueness solver*: States `unknown / shaded / circled (unshaded)`. Propagation:
    1. `A–B–A` sandwich: `B` must be circled (shading `B` would force both adjacent `A`s to remain unshaded, creating a row/column duplicate).
    2. `A–A` pair with another `A` in the same row/col: the distant `A` must be shaded.
    3. Shading a cell immediately circles all 4 orthogonal neighbors; circling a cell immediately shades all matching values in the same row and column.
    4. Connectivity check (BFS / Tarjan articulation points): any cell whose shading would split the unshaded graph must be circled.
    5. Backtrack on duplicate-value groups capped at 2 solutions.
  - *Target JS latency & mitigations*: `5×5`: `< 2 ms`; `7×7`: `3–12 ms`; `9×9`: `10–35 ms`; `11×11`: `25–90 ms`. Use pre-allocated BFS queues and `Int32Array` stamp counters instead of allocating `Set`s during backtracking.
- **Controls, UX, accessibility & `16:10` cover visual**:
  - *Controls*: Click/tap cycles `neutral → shaded → circled` (optional tool lock toggle); right-click circles; live duplicate underlines + red border on adjacent shaded cells or disconnected unshaded pockets.
  - *Hint*: Points to a forced shade or circle (e.g., `"Sándwich 4-2-4"` or `"Evita aislar la zona superior"`).
  - *Visual & cover*: Stark editorial typography — cream numbered tiles, crisp ink-shaded blocks, delicate `--teal` rings around confirmed keepers. Super legible in `16:10` even at `9×9`.
- **Reused assets & estimated effort**: Shared shell + clean CSS grid. **Effort: Low–Medium**.

#### 3. Islas y Mar (*Nurikabe*)
- **Package & dev port**: `packages/nurikabe` (`@sourceplay/nurikabe`), port `5197`.
- **Core rules**: Paint cells either **sea** (dark/teal-slate) or **island** (cream). Every numbered clue belongs to an orthogonally connected island whose total cell count equals that number. Every island contains **exactly one clue**, no two islands touch orthogonally, all sea cells form a **single connected ocean**, and **no `2×2` block of sea** is allowed.
- **Difficulty scaling**:
  - `Fácil`: `5×5` grid, 4–5 small islands (max size 4).
  - `Medio`: `7×7` grid, 6–8 islands (max size 6).
  - `Difícil`: `8×8` grid, 7–10 islands (max size 8).
  - `Experto`: `9×9` grid, 9–12 islands (max size 10). *(Capped at `9×9` intentionally to guarantee fast live generation without stalling.)*
- **Deterministic generation, solver guarantee & performance**:
  - *Construction*: Start from an all-sea grid and grow seeded non-touching islands (respecting orthogonal separation) until ~45–55% land; run a connectivity & `2×2`-sea repair pass (expanding an adjacent non-merging island or carving a small `1`/`2` island inside any `2×2` pool) until the sea is 1-connected and `2×2`-free. Choose one clue cell per island (preferring non-trivial interior positions on higher tiers).
  - *Uniqueness solver*: Rich constraint propagator (the heart of Nurikabe):
    1. Completed `K`-islands surround themselves with sea; `1`-islands immediately box themselves in.
    2. Cells orthogonally adjacent to two distinct clues/partial islands must be sea.
    3. Unreachable cells (Manhattan distance > remaining budget of every unfinished island, or blocked from all islands) must be sea.
    4. Any `2×2` with 3 sea cells forces the 4th to be land.
    5. Single-liberty expansion: an unfinished island or disconnected sea component with only 1 legal neighbor must expand into it.
    6. Global connectivity check for sea components and maximum-capacity check for each clue.
    7. Backtracking with MRV on frontier cells (capped at 2 solutions, bounded node budget with fast retry on timeout).
  - *Target JS latency & mitigations*: `5×5`: `< 5 ms`; `7×7`: `10–35 ms`; `8×8`: `20–60 ms`; `9×9`: `40–150 ms` (with `.loading-veil` and fast bounded restart if a candidate hits node budget).
- **Controls, UX, accessibility & `16:10` cover visual**:
  - *Controls*: Click/tap cycles `unknown → sea → land dot` (plus explicit `Mar / Tierra` tool toggle + pointer drag-painting).
  - *Hint*: Explains the deduced rule (`"Evita bloque 2×2 de mar"`, `"Celda inalcanzable por ninguna isla"`, `"Única salida de la isla 4"`).
  - *Visual & cover*: Classic vintage nautical chart — muted slate-teal ocean with crisp `--ink` borders framing cream paper islands stamped with bold serif clue counts and subtle dots on confirmed land.
- **Reused assets & estimated effort**: Shared shell + drag-paint pattern from Nonogram. **Effort: High** (deepest logic propagator in §2.1).

---

### 2.2 Arithmetic & Numeric Deduction

#### 4. Calcudoku (*KenKen / MathDoku*)
- **Package & dev port**: `packages/calcudoku` (`@sourceplay/calcudoku`), port `5198`.
- **Core rules**: Fill an `N×N` grid with digits `1..N` so no digit repeats in any row or column (Latin square). Thick-bordered cages show a target number and operator (`+`, `−`, `×`, `÷`); the digits inside each cage must combine to equal the target (order-independent for `−` and `÷` on 2-cell cages).
- **Difficulty scaling**:
  - `Fácil`: `4×4`, operators `+` and `−`, 1–2 cell/3-cell cages, 1–2 single-cell givens.
  - `Medio`: `5×5`, operators `+`, `−`, `×`, cages up to 3 cells.
  - `Difícil`: `6×6`, all 4 operators (`+`, `−`, `×`, `÷`), cages up to 4 cells, max 1 single-cell given.
  - `Experto`: `7×7`, all 4 operators, cages up to 4 cells, **zero single-cell givens**.
- **Deterministic generation, solver guarantee & performance**:
  - *Construction*: Generate a seeded `N×N` Latin square via randomized backtracking/Fisher-Yates band swapping. Partition the grid into contiguous random polyomino cages (target size weights favoring 2–3 cells, repairing orphan 1-cells unless allowed). Choose operators deterministically (`−`/`÷` only for 2-cell cages when exact integer quotient exists; `+`/`×` for 2–4 cells, avoiding huge products).
  - *Uniqueness solver*: Precompute the exact valid tuple list for every cage respecting row/col distinctness inside the cage! Combine row/col bitmasks with arc-consistency tuple pruning (eliminate digits absent from all surviving tuples in that cage) + MRV backtracking capped at 2 solutions. On failure, split one oversized cage or retry with a fresh partition.
  - *Target JS latency & mitigations*: `4×4`: `< 2 ms`; `5×5`: `2–10 ms`; `6×6`: `8–30 ms`; `7×7`: `25–100 ms`. Reject ambiguous `×`/`+` swaps by splitting a cage in the conflicting region (counterexample-guided refinement).
- **Controls, UX, accessibility & `16:10` cover visual**:
  - *Controls*: Click/number-pad/direct keyboard (`1–7`), pencil-notes mode (`N` key or toggle), live arithmetic validation highlighting violated cages in `--danger` and completed valid cages subtly dimmed, undo/redo, checkpoints.
  - *Hint*: Fills a single forced cell (or flags a wrong entry) and explains the cage/Latin deduction.
  - *Visual & cover*: Directly harmonizes with Sudoku — thick `--ink` cage perimeters, crisp corner operator labels (`12×`, `2÷`, `9+`), warm `#ECE7D6` paper cells, subtle pale tint differentiating cages in light & dark mode.
- **Reused assets & estimated effort**: Reuses Sudoku's number-pad, pencil-note state, and Latin-bitmask patterns. **Effort: Medium**.

#### 5. Rascacielos (*Skyscrapers*)
- **Package & dev port**: `packages/skyscrapers` (`@sourceplay/skyscrapers`), port `5199`.
- **Core rules**: Fill an `N×N` grid with building heights `1..N` (unique per row and column). Clues printed around all four edges indicate how many buildings are **visible** looking straight along that row or column (taller buildings block shorter ones behind them).
- **Difficulty scaling**:
  - `Fácil`: `4×4` grid, ~75–85% of edge clues visible (+ optional 1–2 cell givens).
  - `Medio`: `5×5` grid, ~65–75% of edge clues visible, 0–1 cell givens.
  - `Difícil`: `6×6` grid, ~50–60% of edge clues visible, 0 cell givens.
  - `Experto`: `7×7` grid, minimal unique clue set (~38–48% visible clues), 0 cell givens.
- **Deterministic generation, solver guarantee & performance**:
  - *Construction*: Build a seeded `N×N` Latin square, compute all `4N` edge visibility counts (`left`, `right`, `top`, `bottom`), then shuffle clue positions and strip clues greedily one at a time while verifying uniqueness.
  - *Uniqueness solver*: For `N ≤ 6`, precompute all `N!` permutations (`24` / `120` / `720`) indexed by `(leftVis, rightVis)`! Each line maintains a surviving-permutation bitset/array and iteratively intersects cell candidate bitmasks across rows and columns until fixed point, then branches with MRV (capped at 2 solutions). For `N = 7`, use direct visibility-bound pruning + MRV backtracking (no `5040`-permutation table bloat needed).
  - *Target JS latency & mitigations*: `4×4`: `< 2 ms`; `5×5`: `2–8 ms`; `6×6`: `10–35 ms`; `7×7`: `25–120 ms`. Using `.loading-veil` + fixed retry budget ensures smooth `Experto` starts.
- **Controls, UX, accessibility & `16:10` cover visual**:
  - *Controls*: Number pad + direct keys (`1–7`), pencil notes, toggleable **height-bar silhouette** inside each cell so taller numbers look physically taller, clickable edge clues to toggle "satisfied / checked" dimming, keyboard navigation.
  - *Hint*: Identifies a logically forced height (e.g., clue `1` forces `N` adjacent, clue `N` forces `1..N` sequence, or line-constraint elimination).
  - *Visual & cover*: Architectural blueprint charm — clean outer margin clues with subtle directional arrowheads, crisp serif digits paired with graduated translucent `--teal`/`--amber` building silhouettes.
- **Reused assets & estimated effort**: Reuses Sudoku grid/notes/numpad UX. **Effort: Low–Medium**.

#### 6. Kakuro (*Sumas Cruzadas*)
- **Package & dev port**: `packages/kakuro` (`@sourceplay/kakuro`), port `5200`.
- **Core rules**: A crossword-like grid of black clue triangles and white cells. Fill every white cell with digits `1–9` so every horizontal or vertical white run sums to its triangle clue **with no repeated digits within the same run**.
- **Difficulty scaling**:
  - `Fácil`: `6×6` playable area (`7×7` incl. header), run lengths `2–4`, ~14–18 white cells.
  - `Medio`: `8×8` playable (`9×9` incl. header), run lengths `2–5`, ~26–32 white cells.
  - `Difícil`: `8×8`–`9×9` playable (`9×9`–`10×10` incl. header), run lengths `2–5`, ~34–44 white cells.
  - `Experto`: `9×9` playable (`10×10` incl. header), dense intersecting runs up to length `6`, ~46–56 white cells *(capped at `9×9` playable so diagonal split clue triangles stay crisp and legible on `375×667` mobile screens)*.
- **Deterministic generation, solver guarantee & performance**:
  - *Construction*: Carve a seeded connected crossword-style mask where every white run has length `2..maxLen` and every white cell belongs to both a horizontal and vertical run (iteratively flipping invalid 1-cell islands or >maxLen corridors). Fill valid digits via randomized MRV backtracking with bitmask run tracking; derive horizontal/vertical clue sums from the fill.
  - *Uniqueness solver*: Precompute static lookup table `SUM_MASKS[len][sum]` storing the 9-bit union mask of digits that can participate in *any* distinct subset of size `len` summing to `sum` (tiny: `< 10 kB`, built once in `< 0.5 ms`!). At each step, intersect each cell's domain with `SUM_MASKS[remLen][remSum]` from both its H and V runs (filtering out digits already used in that run), then MRV backtrack capped at 2 solutions. If non-unique, mutate one intersecting cell digit or regenerate the mask.
  - *Target JS latency & mitigations*: `6×6`: `< 5 ms`; `8×8`: `5–25 ms`; `9×9` (`Difícil`): `15–55 ms`; `9×9` dense (`Experto`): `25–120 ms` (use `.loading-veil` + node cap).
- **Controls, UX, accessibility & `16:10` cover visual**:
  - *Controls*: Number pad + direct keys (`1–9`), pencil notes, optional **"Combinaciones" reference popover** showing valid digit combos for the selected clue (no spoilers of *which* cell gets what; can be turned off or collapsed on `Experto`), live duplicate/sum-overflow highlights.
  - *Hint*: Reveals the next uniquely constrained cell using the `SUM_MASKS` intersection (e.g., `"16 en 2 celdas solo usa {7,9}"`).
  - *Visual & cover*: Classic split-diagonal dark clue cells (`down \ across`) with crisp light typography, warm cream input cells, unmistakable crossword-puzzle geometry in `16:10`.
- **Reused assets & estimated effort**: Reuses Sudoku input/notes UX; static `SUM_MASKS` helper. **Effort: Medium–High** (mask generation + uniqueness tuning for dense `9×9`).

---

### 2.3 Spatial, Routing, Paths & Optics

#### 7. Flujo (*Numberlink / Flow*)
- **Package & dev port**: `packages/flow` (`@sourceplay/flow`), port `5201`.
- **Core rules**: Connect each pair of matching colored/numbered endpoints with a continuous orthogonal pipe. Pipes **cannot cross, branch, or overlap**, and **100% of grid cells must be filled** to complete the board.
- **Difficulty scaling**:
  - `Fácil`: `5×5` grid, `4–5` pairs.
  - `Medio`: `6×6` grid, `5–6` pairs.
  - `Difícil`: `7×7` grid, `6–7` pairs.
  - `Experto`: `8×8` grid, `7–9` pairs.
- **Deterministic generation, solver guarantee & performance**:
  - *Construction*: Partition the entire `N×N` grid deterministically into `K` non-overlapping simple paths (e.g., generate a seeded Hamiltonian snake/backbite path and slice it into `K` segments of length `≥ 3`, then apply randomized endpoint-swap / corner-exchange perturbations to create organic bends while prohibiting adjacent endpoints and trivial `2×2` self-touching U-turns).
  - *Uniqueness solver*: Standard Numberlink without the full-coverage constraint can have multiple solutions; enforce 100% coverage! Backtrack pair-by-pair from the most constrained endpoint (MRV), pruning immediately on: (1) any isolated empty cell with `< 2` free neighbors, (2) any unfinished endpoint disconnected from its mate, (3) any `2×2` square containing 3 cells of the same color path (prevents redundant loops/shortcuts). Cap at 2 solutions to guarantee uniqueness (or at minimum reject multi-solution seeds cleanly).
  - *Target JS latency & mitigations*: `5×5`: `< 3 ms`; `6×6`: `3–15 ms`; `7×7`: `10–45 ms`; `8×8`: `25–120 ms`. Keep `K` proportional to `N` and reject segments shorter than `3`.
- **Controls, UX, accessibility & `16:10` cover visual**:
  - *Controls*: Smooth pointer/touch drag from an endpoint or existing pipe head; dragging backward erases back to that cell; dragging onto another pipe trims it cleanly at the crossing; **every endpoint displays a distinct number/letter (`1–9`) paired with its vintage color** for full colorblind accessibility.
  - *Hint*: Draws or highlights the next safe segment of one incomplete pair from the unique solution.
  - *Visual & cover*: Vibrant vintage fountain-pen inks (teal, amber, terracotta, navy, plum, sage, ochre, slate) forming rounded continuous SVG tubes between crisp numbered endpoint discs on cream graph paper.
- **Reused assets & estimated effort**: Shared shell + smooth drag-path mechanics + vintage palette tokens. **Effort: Medium**.

#### 8. Láseres y Espejos (*Laser Optics*)
- **Package & dev port**: `packages/lasers` (`@sourceplay/lasers`), port `5202`.
- **Core rules**: Place angled double-sided mirrors (`/` and `\`) on empty grid squares to guide laser beam(s) around solid opaque blocks so that **every target sensor** is illuminated (and every required checkpoint crystal is crossed on higher tiers) using **as few mirrors as possible**.
- **Difficulty scaling**:
  - `Fácil`: `6×6`, 1 emitter, 1 target, ~4–6 blockers, optimal `2–3` mirrors.
  - `Medio`: `7×7`, 1 emitter, 1 target + 1–2 pass-through checkpoint rings, optimal `3–5` mirrors.
  - `Difícil`: `8×8`, 1 emitter, 1 fixed beam **splitter** (`/`+`\` glass prism), 2 targets, optimal `4–7` mirrors.
  - `Experto`: `9×9`, 2 emitters (amber + teal), 2 color-matched targets + checkpoints/blockers (beams cross safely without blocking), optimal `5–9` mirrors.
- **Deterministic generation, solver guarantee & performance**:
  - *Construction*: Place seeded emitter(s) on perimeter cells, scatter opaque blockers (and optional fixed splitter/checkpoint cells), then trace a deterministic random bouncing path of target depth `D` to place the target receiver(s) at reachable endpoint cells with exact line-of-sight rules. Reject boards where the target is hit with fewer than `minOpt` mirrors.
  - *Exact optimal solver*: Run **BFS (0–1 / standard depth-limited BFS by mirror count)** directly on beam-segment intersections! From the active unlit beam tip, branch only on empty cells along the current ray (trying `/` or `\`) — typically only `2–4` useful bounces per ray, NOT the whole grid! State canonicalization sorts placed mirror coordinates (and tracks lit checkpoints/targets bitmask). Guarantees **100% solvability**, **exact minimum mirror par**, and **instant optimal Hint**.
  - *Target JS latency & mitigations*: `6×6`: `< 2 ms`; `7×7`: `2–10 ms`; `8×8`: `5–30 ms`; `9×9`: `10–60 ms` (cap mirror-search depth at `9` and reject excessive open-grid branching via blocker placement). Prevent infinite laser loops with a visited `(cell, dir)` bitmask during raycasting!
- **Controls, UX, accessibility & `16:10` cover visual**:
  - *Controls*: Click/tap an empty tile cycles `empty → / → \ → empty` (or click-drag hint); right-click flips orientation; live real-time SVG beam recalculates instantaneously on every change, with gentle pulsing hit glow on energized targets; **distinct dashed vs. solid beam strokes** distinguish emitter colors for colorblind safety.
  - *Hint*: Shows a ghost outline of the exact optimal mirror placement toward minimum par (or highlights an unnecessary/misangled mirror).
  - *Visual & cover*: Blueprint optics lab! Crisp geometric wall blocks, brass/amber emitter arrow, crisp tilted steel mirror bars, luminous `--amber`/`--teal` laser beams zig-zagging across `#ECE7D6` graph paper into target bullseyes.
- **Reused assets & estimated effort**: Shared shell + clean SVG raycast layer. **Effort: Medium**.

#### 9. Almacén (*Sokoban*)
- **Package & dev port**: `packages/sokoban` (`@sourceplay/sokoban`), port `5203`.
- **Core rules**: Control a warehouse worker pushing crates orthogonally onto target floor markers. Only **one crate** can be pushed at a time, crates can **never be pulled**, and crates trapped in un-goalable corners become deadlocks. Complete the room in as few pushes as possible (tracking both *pushes* and *steps*).
- **Difficulty scaling**:
  - `Fácil`: `6×6` interior, `2` crates, optimal `~6–12` pushes.
  - `Medio`: `7×7` interior, `3` crates, optimal `~12–22` pushes.
  - `Difícil`: `8×7` interior, `3–4` crates, internal pillar walls, optimal `~18–32` pushes.
  - `Experto`: `9×8` interior, `4–5` crates, tighter alcoves/corridors, optimal `~25–42` pushes.
- **Deterministic generation, solver guarantee & performance**:
  - *Construction*: Assemble compact room templates or carve deterministic interior wall layouts (`≤ 26–32` floor cells so state space stays tractable), place goals on valid interior/non-deadlock floor tiles, place crates on goals + worker beside them, and run **reverse-pull BFS** (worker pulls crates backward without pulling into walls) to sample deep reachable start positions!
  - *Exact optimal push solver*: Just like reverse-BFS generation avoids upper-bound traps, run a **forward A\*/BFS in push-metric** (each macro-move is a push, canonicalized by `(sorted crate indices, worker's reachable flood-fill component ID)`) with **static deadlock detection** (non-goal corners and wall-line dead zones with zero goals along that unbroken wall). Use Manhattan-matching heuristic (`min` sum of crate-to-goal distances) in A\* to find the **exact minimum pushes** and power live deadlock warnings + optimal Hint!
  - *Target JS latency & mitigations*: `6×6`: `< 5 ms`; `7×7`: `5–30 ms`; `8×7`: `20–90 ms`; `9×8`: `40–180 ms` (bound walkable area and run with `.loading-veil`, retrying seed layout if A\* node cap `40k` is hit).
- **Controls, UX, accessibility & `16:10` cover visual**:
  - *Controls*: Keyboard Arrows/WASD + swipe; **smart click-to-walk & click-adjacent-to-crate-to-push** (internal BFS walks worker around obstacles seamlessly so mobile touch feels effortless!); Undo/Redo, single-push step-back, instant Restart, live deadlock warning outline on trapped crates.
  - *Hint*: Highlights the exact next crate + push arrow toward optimal push par.
  - *Visual & cover*: Warm woodblock print vibe — hatched stone walls, stamped `--amber` crate boxes (turning `--teal` with checkmark when parked on goal), clear diamond goal pads, bold worker token on cream floor tiles.
- **Reused assets & estimated effort**: Shared shell + Undo/CP/keyboard + pathfinding helper. **Effort: High** (solver optimization + room-generator tuning for consistently fun, non-trivial layouts).

#### 10. Recorrido del Caballo (*Knight's Tour*)
- **Package & dev port**: `packages/knights-tour` (`@sourceplay/knights-tour`), port `5204`.
- **Core rules**: Move a chess knight in `L`-jumps (`±1, ±2`) across a board to visit **every open square exactly once**. Higher tiers add ordered numbered milestones (`1 → … → K`), blocked squares, or require a **closed tour** (final jump returns to square `1`).
- **Difficulty scaling**:
  - `Fácil`: `5×5` board (25 squares), open tour, starting square fixed.
  - `Medio`: `6×6` board (36 squares), open tour with 2 seeded intermediate milestones.
  - `Difícil`: `7×7` board (49 squares) with 3–4 milestones + 1–4 symmetric corner/interior blocked squares (keeping total playable squares even if closed).
  - `Experto`: `8×8` classic chessboard (64 squares) with 5–6 ordered milestones (optional **closed-tour** toggle).
- **Deterministic generation, solver guarantee & performance**:
  - *Construction*: Run seeded **Warnsdorff's rule** (prefer the onward square with minimum remaining unvisited knight degree, breaking ties deterministically via `mulberry32`) backed by fast backtracking. On `5×5`–`8×8`, Warnsdorff finds a valid open/closed tour in **`< 1 ms`**! Sample milestones along the generated tour (spacing them unevenly enough to pose genuine puzzles) and reveal `1` as the knight's starting perch.
  - *Live solvability Hint*: Because knight-tour dead ends happen easily, offer an optional **Hint** that runs a time-bounded Warnsdorff check from the player's current position to show a valid next jump (or warns if the current square sequence can no longer finish, suggesting which step to rewind to).
  - *Target JS latency & mitigations*: `< 2 ms` across all four sizes. Note parity theorem: no closed knight's tour exists on odd-area boards (`5×5`, `7×7`), so enforce even open-cell count whenever closed-tour mode is enabled!
- **Controls, UX, accessibility & `16:10` cover visual**:
  - *Controls*: Click/tap any highlighted legal `L`-jump target (subtle dots on reachable unvisited squares — toggleable off for purists); click any already-visited numbered square to **rewind directly** to that step; subtle thin SVG jump trail connecting consecutive moves; Undo/Redo + keyboard cursor.
  - *Visual & cover*: Refined vintage chessboard (`#ECE7D6` vs. warm `#DDD6C0` squares), crisp knight SVG silhouette, muted numbered jump stamps (`1, 2, 3…`), delicate dashed `--teal` arc trail linking visited squares, amber milestone rings for upcoming checkpoints.
- **Reused assets & estimated effort**: Shared shell + clean SVG arc overlay. **Effort: Low**.

---

### 2.4 Classic Combinatorial & Board-Craft Solo Puzzles

#### 11. Solitario de Fichas (*Peg Solitaire / Senku*)
- **Package & dev port**: `packages/peg-solitaire` (`@sourceplay/peg-solitaire`), port `5205`.
- **Core rules**: Jump one peg orthogonally over an adjacent peg into an empty hole, removing the jumped peg. Reduce the board until **only 1 peg remains** — ideally landing in the **highlighted center target hole** for a perfect finish.
- **Difficulty scaling**:
  - `Fácil`: Seeded mini-cross / compact layout (`10–14` pegs), guaranteed solvable to the center hole.
  - `Medio`: Seeded diamond / asymmetric board (`16–20` pegs), guaranteed solvable to the center hole.
  - `Difícil`: Classic 33-hole English cross with seeded partial configuration (`22–28` pegs), guaranteed solvable to the center hole.
  - `Experto`: Full classic **32-peg English Cross** (or **36-peg European/French Cross** on alt seed parity) leaving the final peg in the center hole (with an exact classic optimal finish).
- **Deterministic generation, solver guarantee & performance**:
  - *Construction*: Instead of randomly deleting holes (which creates unsolvable Pagoda-class violations!), generate `Fácil`/`Medio`/`Difícil` via **seeded reverse-jump expansion** starting from a single peg in the target center hole: pick a legal empty triple `(peg, mid=empty, src=empty)` and "un-jump" backward to split 1 peg into 2. Every generated layout is **100% mathematically guaranteed solvable to the exact center hole**!
  - *Solver & Hint*: Represent the entire board (up to 37 holes!) in a **BigInt** (or dual 32-bit `hi/lo` integer mask). Use memoized DFS with **Pagoda function** pruning + dihedral `D4` symmetry canonicalization (8× reduction) to verify and power live Hints (`"Salta ficha X sobre Y"`) and warn when no winning finish remains (suggesting rewind!). On full `32`-peg English Cross, seed a verified solution table/prefix so live Hints respond instantaneously even from move 1.
  - *Target JS latency & mitigations*: `Fácil`/`Medio`: `< 2 ms`; `Difícil`: `2–20 ms`; `Experto`: `< 5 ms` (using canonical classic-board table + DFS once ≤ 20 pegs remain).
- **Controls, UX, accessibility & `16:10` cover visual**:
  - *Controls*: Click/tap a peg to select, then click destination hole — OR **drag-and-jump** directly; keyboard cursor + Arrows/Enter; fast Undo/Redo + Checkpoints (crucial in peg solitaire!).
  - *Visual & cover*: Classic heirloom wooden solitaire board adapted to warm SourcePlay paper — circular recessed holes, tactile glossy-flat amber/navy peg discs with soft contact shadows, crisp `--teal` target ring around the center hole.
- **Reused assets & estimated effort**: Shared shell + Undo/CP. **Effort: Medium** (Pagoda pruning & `D4` symmetry for fast mid-game Hints).

#### 12. Mosaico de Pentominós (*Pentomino Packing*)
- **Package & dev port**: `packages/pentomino` (`@sourceplay/pentomino`), port `5206`.
- **Core rules**: Place every polyomino piece from the tray onto the board (allowing rotation and optional flip on higher tiers) so **every playable cell is covered exactly once** with zero overlaps and zero gaps.
- **Difficulty scaling**:
  - `Fácil`: `5×4` or `4×6` grid with **tetrominoes / small polyominoes** (rotation only, no flip needed; 1–2 pieces pre-locked).
  - `Medio`: `5×6` grid with **6 pentominoes** (rotate + flip).
  - `Difícil`: `5×8` grid with **8 pentominoes** + seeded carved hole/blocker cells (1–2 anchor pieces optionally placed on lower sub-seeds).
  - `Experto`: Classic **`6×10` rectangle with all 12 pentominoes** (rendered in **portrait `10×6` — 6 cols × 10 rows — on mobile** for larger thumb targets at `375px`, or `8×8` with 4 seeded blocker holes — famously 2,339+ solutions on standard `6×10`, or exact unique/few-solution silhouette with 2 pre-placed seeded anchor pieces!).
- **Deterministic generation, solver guarantee & performance**:
  - *Solver*: Knuth's **Algorithm X / Dancing Links (DLX)** models exact polyomino packing natively! Columns = `12` piece IDs + all playable board cells; rows = every valid `(piece, orientation, x, y)` placement. Finds a complete tiling in **`< 2 ms`** even for full `6×10` all-12 pentominoes!
  - *Construction*: Shuffle column/row tie-breaking via `mulberry32` to carve seeded blocker holes (guaranteeing parity/mod-5 region solvability) and solve via DLX. Optionally lock `1–2` pieces from the discovered solution on `Fácil`/`Medio` (or to fix a unique anchor challenge on `Experto`).
  - *Live Hint*: Run DLX on the remaining empty cells + unplaced tray pieces! If solvable, suggest one valid placement ghost; if the player painted themselves into an unsolvable dead-end, report it cleanly immediately instead of letting them guess endlessly.
  - *Target JS latency & mitigations*: `< 5 ms` across all 4 tiers. Use integer typed arrays (`Int32Array`) for DLX links so it runs allocation-free.
- **Controls, UX, accessibility & `16:10` cover visual**:
  - *Controls*: Drag-and-drop piece onto grid with live ghost snapping (applying a slight vertical touch-offset while dragging so thumbs never hide pieces) **plus** tap-to-select + tap-grid placement fallback; `R` / visible **`Rotar (90°)`** button, `F` / visible **`Voltear`** button (horizontal mirror), tap placed piece to lift back to tray, double-tap to rotate quickly on touch.
  - *Visual & cover*: Tactile wooden tangram/pentomino mosaic — 12 muted vintage paper/ink colors paired with crisp letter labels (`F, I, L, N, P, T, U, V, W, X, Y, Z`) toggleable for accessibility and strong ink seams between pieces. Stunning visual variety in `16:10`!
- **Reused assets & estimated effort**: Shared shell + clean drag/snap grid + reusable DLX module (can even help future exact-cover puzzles). **Effort: High** (pointer drag/rotate/flip polish on `375×667` mobile + DLX implementation).

---

### 2.5 Spanish Word Puzzles (Reusing `@sourceplay/wordle` Dictionary)

#### 13. Cuadro de Letras (*Letter Boxed*)
- **Package & dev port**: `packages/letter-boxed` (`@sourceplay/letter-boxed`), port `5207`.
- **Core rules**: Arrange **12 distinct Spanish letters** around the four sides of a square (3 letters per side). Form valid Spanish words (`3+` or `4+` letters) subject to two chaining rules: (1) consecutive letters in a word **cannot sit on the same side** of the square, and (2) every new word **must start with the last letter of the previous word**. Use **all 12 letters** at least once within the puzzle's target word count (par).
- **Difficulty scaling**:
  - `Fácil`: `3+`-letter words allowed, par `≤ 5` words (generous vowels).
  - `Medio`: `3+`-letter words allowed, par `≤ 4` words.
  - `Difícil`: `4+`-letter words allowed, par `≤ 3` words.
  - `Experto`: `4+`-letter words allowed, **reto de 2 palabras** (guaranteed verified 2-word common-lemma solution exists!).
- **Deterministic generation, solver guarantee & performance**:
  - *Reused dictionary*: Imports `@sourceplay/wordle/src/words` (`SECRET_POOL`) for guaranteed clean 2-word chains and lazy-imports `@sourceplay/wordle/src/dictionary-data` for rich player validation (accent-insensitive input, displays proper Spanish tildes).
  - *Constructive 2-word guarantee*: Instead of randomly tossing 12 letters on sides and hoping a short chain exists, pick a seeded valid **pair of common lemmas `(W1, W2)`** such that `last(W1) == first(W2)`, `union(letters(W1), letters(W2))` has **exactly 12 distinct letters**, and neither word contains any repeated adjacent letter (`AA`). Then run fast constraint backtracking over the 4 sides (`3` letters/side) forbidding any consecutive letter pair `(a, b)` inside `W1` or `W2` from sharing a side! Guarantees **100% solvability in 2 words** (and trivially within 3–5 words on easier tiers).
  - *Dynamic Hint*: Scans the pre-indexed dictionary bitmask of remaining uncovered letters starting from the current anchor letter, offering either a 2-letter prefix of a valid high-coverage word or showing one verified 2-word solution on post-win review!
  - *Target JS latency*: `< 10 ms` to generate a verified 12-letter side assignment once the lazy dictionary chunk loads (cached after first game).
- **Controls, UX, accessibility & `16:10` cover visual**:
  - *Controls*: Direct taps on the 12 perimeter letter nodes plus visible on-screen **`Borrar`**, **`Enviar`**, and **`Deshacer`** buttons (zero physical keyboard needed on mobile); physical keyboard also supported (auto-highlights legal next dots and dims same-side letters after each input, `Backspace` retracts the live thread, `Enter` commits word and locks its final letter as the next start letter).
  - *Visual & cover*: Iconic editorial square framed on cream paper — crisp hollow/filled ink nodes along the 4 edges, bold serif letters radiating outward, **live `--teal` SVG zig-zag threads** criss-crossing the square as words are built, dashed fainter ink lines showing previously used words! Instant visual signature in `16:10`.
- **Reused assets & estimated effort**: **Directly reuses `@sourceplay/wordle` dictionary chunk** + SVG line overlay. **Effort: Low–Medium**.

---

## 3. Comparison Matrix

| # | Game | Category | Package / Port | Guarantee / Solver | Optimal Par / Hint | Target Gen Time | Reused Assets | Effort |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | **Cerca / Bucle** (*Slitherlink*) | Logic | `slitherlink` / `5195` | Polyomino loop + unique solver | Logical edge Hint | `5–140 ms` | Shared UI + SVG | High |
| 2 | **Sin Repetir** (*Hitori*) | Logic | `hitori` / `5196` | Latin square + unique solver | Logical shade/circle Hint | `2–90 ms` | Shared UI | Low–Med |
| 3 | **Islas y Mar** (*Nurikabe*) | Logic | `nurikabe` / `5197` | Repair + unique propagator | Logical rule Hint | `5–150 ms` | Shared UI + drag-paint | High |
| 4 | **Calcudoku** (*KenKen*) | Arithmetic | `calcudoku` / `5198` | Latin + cage-tuple unique | Forced cell Hint | `2–100 ms` | Sudoku notes/numpad | Medium |
| 5 | **Rascacielos** (*Skyscrapers*) | Arithmetic | `skyscrapers` / `5199` | Line-perm bitset unique | Forced height Hint | `2–120 ms` | Sudoku notes/numpad | Low–Med |
| 6 | **Kakuro** (*Sumas Cruzadas*) | Arithmetic | `kakuro` / `5200` | Mask + `SUM_MASKS` unique | Combo-mask Hint | `5–120 ms` | Sudoku notes/numpad | Med–High |
| 7 | **Flujo** (*Numberlink*) | Spatial | `flow` / `5201` | Full-cover MRV unique | Next path segment Hint | `3–120 ms` | Shared UI + SVG drag | Medium |
| 8 | **Láseres y Espejos** | Optics | `lasers` / `5202` | Raycast + mirror BFS | Yes (exact min mirrors) | `2–60 ms` | Shared UI + SVG rays | Medium |
| 9 | **Almacén** (*Sokoban*) | Spatial | `sokoban` / `5203` | Reverse-pull + push A\* | Yes (exact min pushes) | `5–180 ms` | Shared UI + Undo/CP | High |
| 10 | **Recorrido del Caballo** | Spatial | `knights-tour` / `5204` | Warnsdorff + backtrack | Valid next jump Hint | `< 2 ms` | Shared UI + SVG arcs | Low |
| 11 | **Solitario de Fichas** (*Senku*) | Combinatorial | `peg-solitaire` / `5205` | Reverse-jump + Pagoda DFS | Winning jump Hint | `< 20 ms` | Shared UI + Undo/CP | Medium |
| 12 | **Mosaico de Pentominós** | Combinatorial | `pentomino` / `5206` | Exact-cover DLX | Live DLX placement / alert | `< 5 ms` | Shared UI + drag/snap | High |
| 13 | **Cuadro de Letras** | Word (ES) | `letter-boxed` / `5207` | 2-word chain + side CSP | Prefix / coverage Hint | `< 10 ms` | **Wordle dictionary** | Low–Med |

---

## 4. Suggested Implementation Waves

Grouping the 13 remaining games into three balanced waves keeps velocity high while spreading complex solvers across iterations:

- **Wave 1 — Iconic Paper Logic & Math** *(deepens Sudoku-sibling deduction)*
  1. **Calcudoku** (*KenKen*) — natural evolution of Sudoku with arithmetic cages.
  2. **Rascacielos** (*Skyscrapers*) — crisp architectural silhouettes and fast line-permutation solving.
  3. **Sin Repetir** (*Hitori*) — sharp editorial contrast and clean propagation rules.
  4. **Recorrido del Caballo** — classic chess puzzle with instant Warnsdorff generation.

- **Wave 2 — Tactile Spatial, Optics & Board Craft** *(signature visual centerpieces)*
  5. **Flujo** (*Numberlink*) — colorblind-safe numbered pipes with silky touch dragging.
  6. **Láseres y Espejos** — real-time SVG raycasting with exact minimum-mirror BFS.
  7. **Solitario de Fichas** (*Senku*) — guaranteed center-finish layouts via reverse-jump expansion.
  8. **Cuadro de Letras** (*Letter Boxed*) — Spanish word sibling with iconic zig-zag threads.

- **Wave 3 — Deep Algorithmic Flagships** *(highest solver craft & visual prestige)*
  9. **Cerca / Bucle** (*Slitherlink*) — crown jewel of Nikoli loop deduction.
  10. **Kakuro** (*Sumas Cruzadas*) — rich crossword-math layout backed by `SUM_MASKS` lookup.
  11. **Islas y Mar** (*Nurikabe*) — deep island/ocean constraint propagator.
  12. **Almacén** (*Sokoban*) — canonicalized push A\* with click-to-walk mobile controls.
  13. **Mosaico de Pentominós** — Knuth's Dancing Links exact-cover engine with rotate/flip snapping.

---

## 5. Cover Asset & Roadmap Maintenance Checklist

When implementing any game from this roadmap:
1. Follow `AGENTS.md` and `scripts/capture-covers.py` (`npm run capture-covers`) to capture a real light-theme `.jpg` screenshot of `.board-wrap` saved at `apps/selector/public/assets/covers/<game-id>.jpg` (no hand-drawn SVGs or dark-theme captures).
2. Wire the package into `package.json`, `scripts/assemble-build.js`, and `apps/selector/src/main.ts` using its reserved dev port.
3. Verify standalone tests, strict `tsc --noEmit`, `npm run build:all`, desktop + **`375×667` mobile touch usability (including `Experto` boards, zero horizontal overflow, full touch parity without right-click or physical keyboard)**, and visual card framing inside the `16:10` selector grid.
4. **Remove the implemented game** from `docs/game-ideas.md` (§2 catalog, §3 comparison matrix, and §4 wave list) in the same change.
