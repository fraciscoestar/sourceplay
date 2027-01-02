# SourcePlay — Game Roadmap & Technical Catalog

This document is the **living roadmap** of **unimplemented** candidate minijuegos for **SourcePlay**. All 36 shipped games live in `apps/selector/src/main.ts` (occupying dev ports `5174–5209`).

> **Roadmap maintenance rule**: Every entry here is a future candidate only. Whenever a game is implemented and merged into the selector, **remove it** from the catalog (§2), the comparison matrix (§3), and the implementation waves (§4) so this file stays strictly accurate and never collects stale items.

---

## 1. SourcePlay Quality Bar & Shared Standards

Every new game added from this roadmap must conform to the shared architecture and UX baseline across `packages/shared` and the shipped packages:

- **Distinct mechanical identity**: Avoid reskins of shipped square-grid Latin puzzles, Nikoli cell-shading boards, single-word letter tiles, or orthogonal pipe grids. Prioritize **new geometries** (continuous 2D space, hexagonal lattices, lever trees, crease stacks, circular pits, pegboards) and **new cognitive skills** (kinematic momentum, mechanical ratios, cryptanalysis, semantic grouping, verbal deduction, algebraic synthesis).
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
- **Selector search & category integration**: Every new game entry in `apps/selector/src/main.ts` must specify `category` (`'logica' | 'numeros' | 'palabras' | 'caminos' | 'ingenio'`) and rich Spanish/English `keywords` so the selector's search bar and category chips discover it immediately.
- **Sequential dev ports**: Shipped games occupy `5174–5209`. New candidate packages start at port **`5210`** (`5210–5221` reserved below).
- **Verification**: Standalone core test suite (`esbuild` + `node`) checking solvability, uniqueness/optimality, determinism, edge cases, and generation speed; strict `tsc --noEmit`; `npm run build:all`; real light-theme `.jpg` cover capture (`scripts/capture-covers.py`); desktop and `375×667` mobile browser check (including `Experto` boards).

---

## 2. Candidate Games Catalog

12 candidate games across non-overlapping genres, deliberately chosen to break away from SourcePlay's existing 36 games in topology, interaction verb, and mental model.

### 2.1 Kinematics, Continuous Geometry & Graph Topology

#### 1. Carrera de Papel (*Vector Racetrack*)
- **Package, port & category**: `packages/racetrack` (`@sourceplay/racetrack`), port `5210`, category `caminos` (`Caminos`).
- **Core rules**: Classic Martin Gardner pen-and-graph-paper racing with **2D inertia**. Your racer starts on the starting line with velocity `(0, 0)`. If your previous move had velocity vector `(vx, vy)`, your next position would naturally coast to the principal point `(x + vx, y + vy)`, and you may adjust each axis by at most `±1`: new velocity `(vx + ax, vy + ay)` with `ax, ay ∈ {-1, 0, +1}` (a `3×3` reticle of 9 candidate lattice intersections). High speed covers straightaways fast, but braking from speed `4` takes `4 + 3 + 2 + 1 = 10` grid squares — overshoot a hairpin and you crash into the track wall! Cross the finish line in the **minimum number of turns (`par`)**.
- **Difficulty scaling**:
  - `Fácil`: `14×12` open S-curve sprint, wide lane (`4` units), optimal `~7–10` turns.
  - `Medio`: `18×14` U-turn & chicane sprint, medium lane (`3` units), optimal `~11–15` turns.
  - `Difícil`: `20×16` **closed circuit lap** with ordered sector gates (prevents reversing across finish), tighter apexes (`2.5` units), optimal `~16–22` turns.
  - `Experto`: `24×18` technical Grand Prix circuit with narrow chicanes (`2` units) + interior island chicanes requiring high-speed diagonal braking lines, optimal `~22–30` turns.
- **Deterministic generation, solver guarantee & performance**:
  - *Construction*: Perturb seeded Catmull-Rom spline waypoints via `mulberry32`, rasterize a signed distance field onto the integer lattice to define track interior, start line, ordered sector checkpoints, and finish line. Verify every step with exact supercover Bresenham segment-vs-wall collision so fast diagonal vectors can never tunnel across thin corners.
  - *Exact optimal solver*: Run **standard BFS** over kinematic state `(x, y, vx, vy, sector)`. Because track bounds naturally cap `|vx|, |vy| ≤ 6`, reachable state space is only `~12,000–35,000` states. BFS guarantees **100% solvability**, **exact minimum-turn `par`**, and powers an instant optimal racing-line **Hint**!
  - *Target JS latency*: `< 8 ms` across all 4 tiers.
- **Controls, UX, accessibility & `16:10` cover visual**:
  - *Controls*: Tap any of the `9` highlighted `3×3` inertia reticle dots directly on the track **OR** tap the dedicated **`3×3` acceleration pad (`↖ ↑ ↗ / ← • → / ↙ ↓ ↘`)** below `.board-wrap` (so even `24×18` `Experto` circuits have huge `44×44px` thumb buttons on `375×667`!); numpad `1–9` / Arrows + Enter on keyboard; Undo/Redo lets players experiment with braking points freely. Moves that would hit a wall show subtle red `×` markers on the reticle.
  - *Visual & cover*: Pure graph-paper nostalgia — hand-inked double-bordered track curbs, checkered finish banner, sweeping `--teal` spline trajectory with dots spacing wider under acceleration and tighter under braking, and the crisp `3×3` inertia reticle!
- **Reused assets & estimated effort**: Shared shell + SVG track/vector renderer. **Effort: Medium**.

#### 2. Desenredo (*Planarity / Graph Untangling*)
- **Package, port & category**: `packages/untangle` (`@sourceplay/untangle`), port `5211`, category `caminos` (`Caminos`).
- **Core rules**: Circular pins are linked by taut straight threads in **continuous 2D Euclidean space** (no grid!). Drag pins anywhere on the paper canvas until **zero threads cross each other** (a valid planar embedding). Higher tiers add **fixed brass anchor pins** that cannot be moved, forcing you to route the flexible pins around them.
- **Difficulty scaling**:
  - `Fácil`: `8–10` free pins, `~13–17` threads, `0` fixed anchors.
  - `Medio`: `12–15` free pins, `~20–27` threads, `0` fixed anchors.
  - `Difícil`: `17–20` pins, `~30–38` threads, **`1–2` locked brass anchor pins** (stamped with a rivet icon).
  - `Experto`: `22–26` pins, `~42–55` threads, **`2–3` locked brass anchor pins** requiring outer-face inversion deductions.
- **Deterministic generation, solver guarantee & performance**:
  - *Construction*: Sample `V` well-spaced hidden planar coordinates in `[100, 900]²` via seeded Poisson-disc sampling (`minDist ≥ 130`), compute a **Bowyer–Watson Delaunay triangulation** (100% planar by definition!), and deterministically remove chords while keeping the graph **biconnected** (every vertex degree `≥ 2`, varied face sizes `3–6`). Lock `0–3` pins at their true planar coordinates, then scramble all remaining pins onto a seeded circle/spiral permutation guaranteed to have `≥ minCrossings` initial intersections.
  - *Collision math & Hint*: Exact orientation-determinant segment intersection (`O(E²)` for `E ≤ 55` takes `< 0.1 ms` per `pointermove` frame at 60 fps!) plus minimum pin-to-segment clearance (`minClearance`) so stacking two pins or parking a pin directly atop a thread counts as an unresolved overlap. **Hint** identifies the movable pin involved in the most crossings and pulses a soft ghost ring toward a crossing-reducing planar position (using the stored ground-truth embedding or a fast Tutte barycentric spring step from current neighbors!).
  - *Target JS latency*: `< 3 ms` across all 4 tiers.
- **Controls, UX, accessibility & `16:10` cover visual**:
  - *Controls*: Smooth pointer/touch drag (`touch-action: none`) with generous `38px` hit halos, live crossing counter (`Cruces: 11`), Undo/Redo per drop, and keyboard pin-cycling (`Tab` + Arrow nudges). Crossed threads render as dashed `--danger` terracotta; uncrossed threads render as solid `--teal` / `--ink` (colorblind-safe via dash pattern + pin crossing-count halo).
  - *Visual & cover*: Striking mid-solve geometric web on `#ECE7D6` cream paper — half the graph already opened into clean `--teal` triangles/quads on one side, remaining terracotta crossings clustered around ivory & brass pins on the other.
- **Reused assets & estimated effort**: Shared shell + continuous SVG/Canvas layer. **Effort: Low–Medium**.

---

### 2.2 Mechanical Systems, Folding & Territory Optimization

#### 3. Engranajes (*Clockwork Gear Train & Ratios*)
- **Package, port & category**: `packages/gears` (`@sourceplay/gears`), port `5212`, category `ingenio` (`Ingenio`).
- **Core rules**: A watchmaker's blueprint features fixed mounting axles, one powered **driver gear** spinning at `↻ 1×`, and `1–3` **target escapement dials** labeled with a required **rotation direction (`↻` or `↺`) and exact speed ratio** (e.g., `↺ 2×`, `↻ 1/2×`, `↺ 3/2×`). Mount toothed gears from your tray onto empty axles so every target dial turns at its exact direction and speed ratio **without overlapping gears or creating an odd-cycle mechanical jam**.
- **Difficulty scaling**:
  - `Fácil`: `1` target dial, `3–4` tray gears (`8T, 16T`), direction + simple `1× / 2× / 1/2×` ratio, no decoys.
  - `Medio`: `2` target dials, `4–5` tray gears (`8T, 12T, 16T, 24T`), branching gear train.
  - `Difícil`: `2` target dials + **`1` compound double-axle bushing** (two concentric gears locked to the same shaft share angular speed `ω` while stepping radius up/down!) + `1` decoy gear in tray.
  - `Experto`: `3` target dials + `1–2` compound bushings + tight axle spacing where naive paths create **odd-cycle jams** or wrong ratios, `1–2` decoy gears, exact minimum-gear `par`.
- **Deterministic generation, solver guarantee & performance**:
  - *Exact integer geometry*: Place axles on a half-unit grid (`2x, 2y ∈ ℤ`) with gear radii `r ∈ {1, 1.5, 2, 3}` (`8, 12, 16, 24` teeth). Two gears mesh **iff** `(2Δx)² + (2Δy)² === (2r₁ + 2r₂)²` (100% exact integer arithmetic — zero floating-point drift, supporting both orthogonal and `3-4-5` diagonal meshing!) and collide if `< (2r₁ + 2r₂)²` on distinct axles.
  - *Exact rational kinematics & solver*: Propagate angular velocity as exact reduced fractions `±(num / den)` via BFS from the driver: meshing multiplies by `-(T₁ / T₂)`; compound axles preserve `+(num / den)`. Any two meshing gears with incompatible velocities trigger a `BLOQUEO` jam state. Backtracking over `8–15` axles and `4–8` gears solves the entire blueprint in **`< 2 ms`**, verifying solvability and exact minimum-gear `par`.
- **Controls, UX, accessibility & `16:10` cover visual**:
  - *Controls*: Tap a gear in the tray (`8T`, `12T`, `16T`, `24T`) then tap an axle peg to mount it — **or** drag-and-drop directly with a `-44px` vertical touch offset; tap a mounted gear to return it to the tray. Valid meshing trains rotate smoothly in real-time SVG (respecting `prefers-reduced-motion`), while jammed loops pulse red with tooth-lock markers.
  - *Visual & cover*: Horological blueprint beauty — intermeshing brass (`--amber`), blued-steel (`--navy`), and verdigris (`--teal`) toothed SVG gears with spokes, axle rivets, curved spin arrows (`↻`/`↺`), and fractional ratio plaques (`3/2×`).
- **Reused assets & estimated effort**: Shared shell + procedural SVG involute gear generator. **Effort: Medium–High**.

#### 4. Pliegues (*Non-Commutative Paper Layer Folding*)
- **Package, port & category**: `packages/paper-fold` (`@sourceplay/paper-fold`), port `5213`, category `ingenio` (`Ingenio`).
- **Core rules**: A two-sided sheet of paper is divided by dashed crease lines into sections printed with geometric ink motifs on **both the front (cream) and back (Kraft tan) faces**. Each move folds an outer flap (`Arriba`, `Abajo`, `Izquierda`, `Derecha` along any active crease) inward over the adjacent sections. Because 3D paper folding is **non-commutative** — folding flips a packet's front/back faces AND reverses its vertical z-stacking order — the **sequence of folds** determines which motifs end up visible! Fold the sheet down into the target packet size (`1×1` or `2×2`) so the exposed top emblem (and bottom emblem on `Experto`!) matches the target stamp.
- **Difficulty scaling**:
  - `Fácil`: `2×3` or `3×3` sheet folding to `1×1`, `3–4` folds, target has `2–3` distinct quadrant/strip motifs.
  - `Medio`: `3×3` or `3×4` sheet folding to `2×2` mosaic, `3–4` multi-layer folds with buried decoy patches.
  - `Difícil`: `4×4` sheet folding to `2×2` mosaic, `4–5` folds requiring multi-cell packet flips (`2`-column flap folded together).
  - `Experto`: `4×4` or `4×5` sheet folding to `2×2` where **both the Top (`Anverso`) and Bottom (`Reverso`) faces** must simultaneously match two target stamps in exact minimum folds (`par`)!
- **Deterministic generation, solver guarantee & performance**:
  - *Exact facet-stack physics*: Represent each active grid cell `(r, c)` as an ordered vertical array of oriented facets `(origId, face: 0|1)`. Folding crease `k` reverses the z-order of every folded cell's stack (`top ↔ bottom`), toggles `face ^= 1` on every facet in that stack, and places it atop the mirror cell across crease `k`.
  - *Construction & exhaustive BFS*: Execute a seeded non-trivial fold sequence from a blank `R×C` sheet down to the target dimensions, stamp the target pattern onto the final exposed top (and bottom) facets, paint misleading decoy motifs onto buried interior facets, then run **exhaustive BFS** over all legal fold sequences (`< 8,000` reachable states) to compute **exact minimum-fold `par`** and guarantee non-trivial ordering constraints in **`< 5 ms`**.
- **Controls, UX, accessibility & `16:10` cover visual**:
  - *Controls*: Swipe inward from any sheet edge across a crease line **OR** tap explicit crease-fold arrow pills along the margins (`touch-action: none` on sheet, `manipulation` on buttons); **`Ver Reverso`** flip-peek button lets players inspect the underside at any time; Undo/Redo + Hint showing the next crease line and fold arrow.
  - *Visual & cover*: Tactile editorial stationery — warm `#ECE7D6` front paper contrasting against `#D5C7AA` Kraft reverse flaps, crisp dashed crease lines, layered paper-thickness drop shadows, and a bold `--teal`/`--amber` heraldic target seal preview corner.
- **Reused assets & estimated effort**: Shared shell + SVG/CSS 2.5D flap animation. **Effort: Medium**.

#### 5. Marea de Tinta (*Hexagonal Stained-Glass Flood*)
- **Package, port & category**: `packages/hex-flood` (`@sourceplay/hex-flood`), port `5214`, category `ingenio` (`Ingenio`).
- **Core rules**: A **hexagonal** stained-glass mosaic is partitioned into contiguous colored shards (`5–7` vintage inks). Starting from the anchor shard (marked with a crown/star pin), tap an ink swatch each turn to flood your territory with that color, absorbing all orthogonally-hex-adjacent shards of the chosen ink. Unify **100% of the hexagonal mosaic** into a single ink within the **exact optimal move `par`** (with a small forgiveness buffer on lower tiers, zero buffer on `Experto`).
- **Difficulty scaling**:
  - `Fácil`: `37`-hex board (radius `3`, `~14–16` multi-hex shards), `5` inks, budget `par + 2`.
  - `Medio`: `61`-hex board (radius `4`, `~18–21` shards), `5` inks, budget `par + 1`.
  - `Difícil`: `61–75` hex board (`~22–25` shards), `6` inks, budget **`par`** (exact optimal moves required!).
  - `Experto`: `91`-hex board (radius `5`, `~25–28` shards) + `3–6` **inert stone hexes** acting as barriers that force longer wraparound flood routes, `6` inks, budget **`par`** (exact optimal moves!).
- **Deterministic generation, solver guarantee & performance**:
  - *Shard-clustering trick*: Instead of coloring individual hexes independently (which creates noisy confetti and blows up Flood-It's NP-hard state space), partition the hex lattice into **`M ≤ 28` organic 2-to-5-hex monochromatic shards** (guaranteeing no two adjacent shards share an ink).
  - *Exact `uint32` A\* solver*: Because `M ≤ 28`, any flood territory is a **single 32-bit integer bitmask `mask`**! Run **A\* search** from `mask = 1 << anchor` to `mask = (1 << M) - 1` using the **strictly admissible heuristic** `h(mask) = max(remainingDistinctInks(mask), maxGraphShortestPathDistance(mask))` (since one flood step reduces maximum graph eccentricity by at most `1` AND eliminates at most `1` remaining color). Finds the **100% mathematically exact minimum move `par`** and live optimal next-ink **Hint** in **`< 15 ms`**!
- **Controls, UX, accessibility & `16:10` cover visual**:
  - *Controls*: Tap either the large ink-swatch buttons below the board **OR** tap any adjacent shard directly on the hex mosaic to flood into its color! **Full colorblind parity**: every ink color carries a distinct subtle engraved micro-emblem (`●, ◆, ▲, ★, ✚, ■`) toggleable/visible inside each shard and swatch.
  - *Visual & cover*: First true hexagonal board in SourcePlay — leaded stained-glass `--ink` borders framing rich watercolor-ink hex clusters on `#ECE7D6` paper, with a crisp white/ink wave contour outlining the player's expanding territory.
- **Reused assets & estimated effort**: Shared shell + pointy-top SVG hex renderer + `uint32` A\*. **Effort: Medium**.

#### 6. Siembra (*Chain-Harvest Solo Mancala*)
- **Package, port & category**: `packages/mancala` (`@sourceplay/mancala`), port `5215`, category `ingenio` (`Ingenio`).
- **Core rules**: A carved wooden/paper Mancala board holds `N` seed pits leading counter-clockwise into a large **Granero** (store). Tap any non-empty pit containing `k` seeds to pick them all up and **sow them one-by-one** into subsequent pits (including the Granero, wrapping around the board if `k` exceeds distance to the Granero).
  - **Chain-harvest rule**: If the **final seed of a sow lands in the Granero**, your **turn continues for free** (`+0` turns — chain combo!). If the final seed lands in any regular pit, your **turn ends** (`+1` turn).
  - Harvest **all seeds into the Granero** within the puzzle's **exact minimum turn `par`**!
- **Difficulty scaling**:
  - `Fácil`: `5` pits, `10–14` seeds, optimal `1–2` turns (budget `par + 1`).
  - `Medio`: `6` pits, `14–20` seeds, optimal `2–3` turns (budget `par`).
  - `Difícil`: `8` oval pits (2 rows of 4 + Granero), `18–26` seeds, optimal `2–3` turns requiring wrap-around sows (`k > N`).
  - `Experto`: `8–10` oval pits, `20–30` seeds, **Reto de 1 solo turno** (`par = 1` — the entire board must be cleared in **one unbroken multi-sow chain** where every single sow lands its last seed squarely in the Granero!).
- **Deterministic generation, solver guarantee & performance**:
  - *Construction*: Generate `Experto` (`par = 1`) boards via **seeded reverse un-sowing** from an empty board (repeatedly pulling `d` seeds out of the Granero and un-dropping `1` per preceding pit back into pit `d`, including wrap-around un-sows!), guaranteeing 100% single-turn clearability! For `Medio`/`Difícil`, interleave `1–2` non-Granero reverse steps and verify exact minimum turns forward.
  - *Exact `0-1 BFS` solver*: Model sowing from pit `i` as a `0`-cost edge if `(i - k)` lands on the Granero, and a `1`-cost edge otherwise (breaking ties by minimum total sows). **`0-1 BFS` (deque)** finds the **exact minimum turns (`par`) and minimum sows** in **`< 10 ms`**, powering instant optimal **Hints** and live warnings if `remainingTurns < minTurnsFromHere`.
- **Controls, UX, accessibility & `16:10` cover visual**:
  - *Controls*: Tap any pit to sow (hover/long-press or toggleable **`Destino`** indicator subtly marks which pit a sow's *final* seed will reach, hidden on `Experto`!); step-by-step animated pebble drop (`prefers-reduced-motion` safe), fast Undo/Redo.
  - *Visual & cover*: Carved oval Mancala tray on cream paper — recessed circular bowls holding clustered `--teal`, `--amber`, and `--navy` botanical seed pebbles alongside bold numeric pit tallies and a large right-hand Granero bowl.
- **Reused assets & estimated effort**: Shared shell + `0-1 BFS` deque solver. **Effort: Low–Medium**.

---

### 2.3 Physical Equilibrium & Algebraic Synthesis

#### 7. Balanza (*Archimedean Torque Mobile*)
- **Package, port & category**: `packages/balance` (`@sourceplay/balance`), port `5216`, category `numeros` (`Números`).
- **Core rules**: A suspended **hanging mobile** of horizontal beams, strings, and geometric charms (`●`, `▲`, `■`, `◆`, `★`, `⬢`, `▼`) hangs from a ceiling hook displaying the mobile's **total mass** (plus `0–2` stamped charm weights on easier tiers).
  - **Identical shapes have identical positive integer weights**; **different shapes have different weights** (`1..M`).
  - Every horizontal beam must be in **exact rotational equilibrium (zero net torque)** around its suspension fulcrum: `∑(weight × leverDistance)` on the left arm must equal `∑(weight × leverDistance)` on the right arm, and each beam transmits the **total sum of weights** hanging below it to its parent string!
  - Deduce the exact integer weight of every shape so **every beam in the mobile levels horizontally**.
- **Difficulty scaling**:
  - `Fácil`: `2` beams, `3` distinct shapes (weights in `1..6`), top total mass + `1` starter weight revealed, live arm-torque subtotals visible.
  - `Medio`: `3` beams, `4` distinct shapes (weights in `1..9`), top total mass revealed (`0` individual weights!), lever arms with integer ticks `1..3`.
  - `Difícil`: `4` beams (asymmetric depth + multi-hook arms where 2 strings hang at ticks `1` and `3` on the same side!), `5` shapes (`1..12`), torque subtotals hidden.
  - `Experto`: `5` nested beams, `6–7` shapes (`1..15`), **only the top hook's total mass is given** (pure homogeneous ratio propagation + integer divisibility + `allDifferent` deduction!).
- **Deterministic generation, solver guarantee & performance**:
  - *Construction*: Build a seeded bottom-up mobile tree (`2–5` internal beam nodes, `4–9` charm leaves), assign distinct seeded integer weights `w[shape]` to shapes, compute exact sub-tree masses bottom-up, and choose integer lever arm distances `d_L, d_R ∈ {1..4}` (or 2-hook split arms) so `torque_L === torque_R` holds exactly at every beam!
  - *Uniqueness solver*: Given only the tree topology, lever ticks, shape IDs on leaves, and top total mass `T` (plus any starter clue), run constraint-propagated backtracking over `K ≤ 7` distinct integers in `1..M` using GCD ratio reduction on bottom leaves (`w_A · d_A = w_B · d_B ⇒ w_A : w_B = d_B : d_A`). Checks **all solutions in `< 0.5 ms`** and rejects any mobile where `countSolutions !== 1`!
- **Controls, UX, accessibility & `16:10` cover visual**:
  - *Controls*: Tap a shape token in the legend strip (or directly on the mobile) and tap a number on the on-screen numpad (`1..15`, plus pencil candidate notes!). As weights are entered, **beams physically tilt smoothly (`±12°`) in SVG** toward the heavier side and click into a horizontal `--teal` level lock when balanced!
  - *Visual & cover*: Calder-inspired kinetic sculpture rendered as an architectural engraving — thin suspension threads, notched horizontal brass/ink balance bars with fulcrum triangles, total-mass medallion at the top hook, and colorful geometric charms (`--teal` circle, `--amber` triangle, `--danger` diamond, `--navy` square). Instant visual standout in `16:10`!
- **Reused assets & estimated effort**: Shared shell + numpad/notes + SVG tree layout. **Effort: Medium**.

#### 8. Cifras (*Exact Target Arithmetic*)
- **Package, port & category**: `packages/countdown` (`@sourceplay/countdown`), port `5217`, category `numeros` (`Números`).
- **Core rules**: Inspired by Spain's classic *El Juego de las Cifras* (*Cifras y Letras*): you are dealt **6 number cards** (drawn from small numbers `1–10` and large numbers `25, 50, 75, 100`) and a **3-digit target (`101–999`)**. Combine any two available cards using `+`, `−`, `×`, or exact integer `÷` (intermediate results must be positive integers with zero remainder) to produce a new derived card, repeating up to 5 steps until **one card equals the exact target** (ideally matching the **minimum-operations `par`**).
- **Difficulty scaling**:
  - `Fácil`: `6` cards (`1` large + `5` small), target `101–499` solvable in **`2–3` operations** with many distinct solution paths (`≥ 12`).
  - `Medio`: `6` cards (`2` large + `4` small), target `101–999` requiring **at least `3–4` operations** (no 1–2 step shortcuts).
  - `Difícil`: `6` cards (`2–3` large or `6` small), target `101–999` requiring **`4–5` operations** and mandatory `×` or exact `÷`.
  - `Experto`: `6` cards (including classic tough `4`-large `{25, 50, 75, 100}` + `2` small), target `101–999` requiring **all `5` operations (all 6 cards consumed!)** with `1–4` rare algebraic paths (such as `(a ± b) ÷ c` or distributive offset `(75 × 9 − 8)`).
- **Deterministic generation, solver guarantee & performance**:
  - *Exhaustive exact solver*: Recursively explore all pair reductions `(a, b) → {a+b, |a-b|>0, a*b, a/b if a%b===0}` with sorted-multiset memoization (`Uint32` / string hash). Across 6 cards, exhaustive enumeration of **every reachable target, minimum operation count `par`, and path count** finishes in **`< 3 ms`**!
  - *Hint*: From the player's current active cards on the table, re-runs the solver (`< 1 ms`); if the target is still reachable, reveals the next optimal operation (`"Combina 75 × 8"`) or just the two cards to pair; if the player painted themselves into an unsolvable subset, warns `"Desde estas cartas ya no se alcanza 743 — deshaz un paso"`.
- **Controls, UX, accessibility & `16:10` cover visual**:
  - *Controls*: Pure 3-tap ergonomics (`Tap Card A → Tap Operator [+ − × ÷] → Tap Card B`), instantly minting a new derived paper card while recording the equation (`75 × 8 = 600`) on a lined scratchpad below; tapping a logged equation line rewinds/undoes cleanly; full keyboard expression/shortcut support.
  - *Visual & cover*: Zero grid — an editorial desk layout inside `.board-wrap`: bold stamped target ticket (`OBJETIVO: 743`), 6 tactile numbered ivory/amber cards (used cards neatly crossed/dimmed, derived card accented in `--teal`), and 2–3 crisp fountain-pen equation lines in progress!
- **Reused assets & estimated effort**: Shared shell + fast multiset solver. **Effort: Low–Medium**.

---

### 2.4 Verbal Deduction & Combinatorial Card Logic

#### 9. Expediente (*Einstein / Detective Cross-Elimination Dossier*)
- **Package, port & category**: `packages/logic-grid` (`@sourceplay/logic-grid`), port `5218`, category `logica` (`Lógica`).
- **Core rules**: Classic **Einstein / Zebra deductive mystery** presented as a Spanish case dossier (*Expreso Nocturno*, *Café Literario*, *Observatorio*, *Subasta de Arte*, *Jardín Botánico*). Given `K` categories of `N` items each (e.g., *Sospechoso*, *Objeto*, *Lugar*, *Hora*) and a bulleted list of truthful Spanish clues (*"Quien llevaba el reloj de bolsillo llegó exactamente una hora antes que la persona del salón azul"*), mark intersections on the triangular **cross-elimination matrix** with `✗` (impossible) or `✓` (confirmed match) to deduce every `1-to-1` pairing without guessing.
- **Difficulty scaling**:
  - `Fácil`: `3` categories × `3` items (`3` sub-blocks of `3×3` → `6×6` matrix), `4–5` direct & simple relational clues.
  - `Medio`: `3` categories × `4` items (`3` sub-blocks of `4×4` → `8×8` matrix), `5–7` clues including ordered domain steps (`Hora: 18:00, 19:00, 20:00, 21:00`).
  - `Difícil`: `4` categories × `4` items (`6` sub-blocks of `4×4` → `12×12` triangular matrix), `7–9` clues requiring cross-block transitivity (`A=B ∧ B≠C ⇒ A≠C`).
  - `Experto`: `4` categories × `4` items (`12×12` matrix), minimal clue set using **disjunctive & compound relational clues** (*"De entre Lucía y quien pidió té, uno estuvo en la biblioteca y el otro llegó a las 18:00"*), `Auto-X` off by default.
- **Deterministic generation, solver guarantee & performance**:
  - *Construction & uniqueness solver*: Sample a seeded theme pack and ground-truth bijection across `K` categories. Generate a candidate pool of typed Spanish AST clues (`DirectEq`, `DirectNeq`, `OrderLess`, `OrderDiff`, `EitherOrPair`) rendered with clean Spanish agreement, then greedily strip clues while verifying via **exact arc-consistency + cross-block transitive closure + domain-permutation solver** (`< 4 ms` for `4×4`, total space `(4!)³ = 13,824`!) that **`countSolutions === 1`** AND every clue is necessary.
  - *Hint*: Runs deductive propagation step-by-step from the player's current grid (catching any erroneous `✓`/`✗` first) and highlights both **the exact clue sentence** and **the deduced matrix cell** with a plain-Spanish explanation!
- **Controls, UX, accessibility & `16:10` cover visual**:
  - *Controls & `375×667` mobile fit*: Matrix headers display **crisp custom SVG icons + 2-letter tags** so even the `12×12` triangular grid fits comfortably inside `375px` with `~26px` tap cells and zero horizontal overflow, paired with a live **inspector banner** above the grid showing the full Spanish names of any tapped cell (`Dra. Vega ↔ Violín`), toggleable `Auto-X` when placing `✓`, and tap-to-strike-through completed clues in the notebook below!
  - *Visual & cover*: 1940s detective magazine aesthetic — stepped triangular matrix on cream paper with thick `--ink` sub-block dividers, engraved vector header icons (key, teacup, lantern, pocket watch), `--teal` `✓` stamps, and muted `×` marks.
- **Reused assets & estimated effort**: Shared shell + Spanish themed clue generator + icon headers. **Effort: Medium–High**.

#### 10. Tríadas (*Multi-Attribute $\mathbb{F}_3^4$ Card Combinatorics*)
- **Package, port & category**: `packages/triads` (`@sourceplay/triads`), port `5219`, category `logica` (`Lógica`).
- **Core rules**: `9` or `12` illustrated cards are dealt face-up in a `3×3` or `3×4` tableau. Every card displays **4 visual attributes**, each taking **3 values** (forming points in the finite affine space $AG(4, 3) = \mathbb{F}_3^4$):
  1. **Figura**: Rombo (`◆`), Óvalo (`●`), Escudo (`▲`).
  2. **Color**: Verde azulado (`--teal`), Terracota (`--danger`), Ámbar (`--amber`).
  3. **Cantidad**: `1`, `2`, or `3` emblems.
  4. **Relleno**: Sólido, Rayado (striped hatch), Hueco (outline).
  - Three cards form a valid **Tríada** iff, **for every attribute independently**, the three cards are either **all identical** or **all different** ($a + b + c \equiv 0 \pmod 3$).
  - Unlike casual speed-tappers, SourcePlay's **Tríadas** is a **pure untimed/par deductive tableau**: discover **all `K` hidden Tríadas** present in the static deal — and on **`Experto` (`Partición Exacta`)**, partition all `12` cards into **`4` mutually disjoint Tríadas** using every card **exactly once**!
- **Difficulty scaling**:
  - `Fácil`: `9` cards (`3×3`), **3 active attributes** (`Relleno` locked solid), find all `4` Tríadas in the deal.
  - `Medio`: `12` cards (`3×4`), all **4 attributes**, find all `5` Tríadas in the deal.
  - `Difícil`: `12` cards (`3×4`), all **4 attributes**, dense intersections — find all `7` overlapping Tríadas (wrong submission explains which specific attribute violated the rule, e.g., `"Relleno: dos sólidos y uno hueco"`).
  - `Experto`: `12` cards (`3×4`), all **4 attributes**, **`Partición Exacta`** — divide the 12 cards into **`4` non-overlapping Tríadas** covering 100% of the board (decoy overlapping triads exist, so grabbing the wrong triad leaves an un-partitionable remainder — verified **uniquely partitionable**!).
- **Deterministic generation, solver guarantee & performance**:
  - *Exact solver*: Over `12` cards drawn from the `81`-card deck, $\binom{12}{3} = 220$ triples are scanned via `((a[d] + b[d] + c[d]) % 3 === 0)` in **`< 0.03 ms`**. For `Experto`, construct 4 disjoint valid triads (`12` distinct cards) and run exact-cover backtracking over all valid triads within those 12 cards (`< 0.2 ms`) requiring **at least `2` decoy overlapping triads** (so it isn't trivial!) while **`countDisjointPartitions === 1`**!
- **Controls, UX, accessibility & `16:10` cover visual**:
  - *Controls*: Tap 3 cards to form/test a Tríada (or un-group a placed partition triad on `Experto` with full Undo/Redo); Hint reveals 1–2 anchor cards of an undiscovered Tríada (or warns on `Experto` if a locked triad blocks the unique partition!). **Colorblind parity**: distinct solid/striped/hollow fills + optional `Etiquetas` corner color-code stamp (`V / R / A`).
  - *Visual & cover*: 12 crisp round-cornered miniature cards on `#ECE7D6` paper featuring precision SVG botanical/geometric emblems in solid, fine-hatched, and hollow ink treatments, with 2 cards softly ringed in `--teal`.
- **Reused assets & estimated effort**: Shared shell + clean SVG card renderer. **Effort: Low–Medium**.

---

### 2.5 Spanish Cryptanalysis & Semantic Wordplay

#### 11. Criptograma (*Spanish Proverb & Literary Substitution Cipher*)
- **Package, port & category**: `packages/cryptogram` (`@sourceplay/cryptogram`), port `5220`, category `palabras` (`Palabras`).
- **Core rules**: An authentic **Spanish refrán, proverbio, or public-domain literary aphorism** (Cervantes, Machado, Quevedo, Lorca, Concepción Arenal, Rosalía de Castro, refranero clásico) has been encrypted with a **monoalphabetic derangement cipher**: every letter in the Spanish alphabet maps `1-to-1` to a different cipher letter (`σ(L) ≠ L`), while spaces and punctuation remain intact. Use word lengths, repeated-letter patterns (`QUE`, `DEL`, `PARA`, `COMO`, double `LL`/`RR`/`CC`), and letter frequencies to decrypt the complete message.
- **Difficulty scaling**:
  - `Fácil`: Famous Spanish refrán (`40–60` letters), **`3` starter letters pre-revealed**, written tildes preserved above encrypted vowels (a huge grammatical clue!), live cipher-frequency counts displayed beneath each cipher letter.
  - `Medio`: Proverb or literary quote (`45–75` letters), **`1` starter letter pre-revealed**, written tildes preserved, frequency counts visible.
  - `Difícil`: Literary aphorism (`55–90` letters), **`0` starter letters revealed**, **written tildes stripped** during encryption (restored in celebration on solve!), frequency counts visible.
  - `Experto`: Rich literary quote with lower high-frequency function-word density (`60–95` letters), **`0` starter letters**, **tildes stripped**, frequency counts hidden (pure pattern & isomorphism cryptanalysis!).
- **Deterministic generation, solver guarantee & performance**:
  - *Curated corpus & uniqueness verification*: Bundle **400+ curated Spanish quotes/refranes** (with author/source attribution shown in the win modal!). Pre-verify (and test in `test-cryptogram.ts` against `@sourceplay/wordle`'s Spanish dictionary) that every quote in the corpus has a **unique plaintext word-pattern solution** (`≥ 13` distinct letters, `≥ 7` words, zero isomorphic single-word ambiguities). Generate the cipher via a seeded Sattolo/rejection derangement `σ` (`< 0.1 ms`).
  - *Hint*: Flags an incorrect player letter substitution first; otherwise reveals the single cipher letter with highest constraint leverage (`"La letra cifrada 'X' representa la 'E'"`).
- **Controls, UX, accessibility & `16:10` cover visual**:
  - *Controls*: Tap any letter cell in the quote — every twin slot sharing that cipher letter illuminates across the entire dispatch; tap a letter on the **compact on-screen Spanish QWERTY keyboard (`A–Z, Ñ`)** (or physical keyboard) to fill all twin slots simultaneously! Duplicate-assignment warning highlights clashes in `--amber`/`--danger` if two different cipher letters are assigned the same plaintext letter; `Arrows` / `Tab` jump cleanly to the next undeciphered slot.
  - *Visual & cover*: Vintage Spanish telegraph / typewriter dispatch on `#ECE7D6` paper — wrapped word blocks with bold uppercase ink slots above crisp rules and muted monospace cipher letters + frequency tallies underneath, ~55% decoded mid-sentence.
- **Reused assets & estimated effort**: Shared shell + on-screen keyboard pattern from Wordle + curated quote bank. **Effort: Medium**.

#### 12. Conexiones (*Spanish Semantic & Wordplay 4×4 Grouping*)
- **Package, port & category**: `packages/connections` (`@sourceplay/connections`), port `5221`, category `palabras` (`Palabras`).
- **Core rules**: Unlike every orthographic word game in SourcePlay, **Conexiones** tests **meaning, polysemy, culture, and lateral wordplay**. `16` Spanish words (`12` on `Fácil`) sit on shuffled paper tiles. Select groups of `4` words that share a hidden conceptual or linguistic thread — watching out for intentional **palabras puente (red-herring crossovers)** that plausibly fit two different categories (e.g., `BANCO`, `PUENTE`, `GATO`, `PLANTA`, `RADIO`, `CORONA`) — before running out of mistake lives!
- **Difficulty scaling**:
  - `Fácil`: `12` words (`3` groups of `4`), clear thematic categories, `0` intentional traps, `5` lives + `"¡A falta de una!"` (*3 of 4 match*) alert.
  - `Medio`: `16` words (`4` groups of `4`: tiers 1–3), `1` intentional polysemy crossover word, `4` lives + `"¡A falta de una!"` alert.
  - `Difícil`: `16` words (`4` groups of `4`: tiers 2–4 including *modismos / palabras compuestas*), `2–3` crossover traps, `4` lives + `"¡A falta de una!"` alert.
  - `Experto`: `16` words (`4` groups of `4`: high-overlap polysemy, refranero, hidden prefixes/affixes, e.g. *"Palabras que cambian de significado con tilde"*, *"Siguen a 'MEDIA…'"*), `3–4` crossover traps, **`3` lives**, and **`"¡A falta de una!"` disabled** so you must deduce all 4 groups simultaneously before committing!
- **Deterministic generation, solver guarantee & performance**:
  - *Curated tag-graph engine*: Bundle an offline bank of **240+ handcrafted Spanish categories** (each with `4–6` canonical words + explicit cross-category `tags` marking every secondary category a word could ambiguously satisfy!).
  - *Uniqueness guarantee*: For a given `#seed` and difficulty, sample 4 categories matching the target tier distribution and desired crossover count, pick 4 words per category, and verify on the **bipartite word-to-category compatibility graph** that **no alternative 4×4 exact cover exists** (so a "red herring" lures the eye into a 5-word cluster whose remaining 11 words *cannot* form 3 valid groups — guaranteeing 100% fair, unambiguous deduction in `< 2 ms`!).
  - *Hint*: Pairs two unsolved words that truly belong to the same group (`"PISTA: 'PUENTE' y 'CEJILLA' van juntas"`) without spoiling the remaining two!
- **Controls, UX, accessibility & `16:10` cover visual**:
  - *Controls*: `4×4` grid of tactile word cards (`touch-action: manipulation`, responsive font scaling for longer Spanish words on `375×667`), **`Mezclar`**, **`Deseleccionar`**, and **`Enviar`** buttons, plus a **`Notas / Colores`** tagger on `Difícil`/`Experto` so players can pre-sort hypotheses visually before spending a life! Solved groups collapse into full-width color-coded banner strips (`--teal`, `--amber`, `--navy`, plum) displaying the category title and its 4 words.
  - *Visual & cover*: 1–2 solved category banners stacked cleanly above 8–12 cream word cards (with 3 cards selected in crisp `--ink` ink-inversion), instantly readable at thumbnail scale in `16:10`.
- **Reused assets & estimated effort**: Shared shell + curated Spanish category & polysemy-tag corpus. **Effort: Medium**.

---

## 3. Comparison Matrix

| # | Game | Category | Package / Port | Guarantee / Solver | Optimal Par / Hint | Target Gen Time | Reused Assets | Effort |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | **Carrera de Papel** (*Vector Racetrack*) | `Caminos` | `racetrack` / `5210` | `(x,y,vx,vy)` kinematic BFS | Exact min turns + racing-line Hint | `< 8 ms` | Shared UI + SVG | Medium |
| 2 | **Desenredo** (*Planarity*) | `Caminos` | `untangle` / `5211` | Delaunay planar + segment checks | Crossing count + planar pin Hint | `< 3 ms` | Shared UI + SVG | Low–Med |
| 3 | **Engranajes** (*Clockwork Gears*) | `Ingenio` | `gears` / `5212` | Integer radii + rational ratio BFS | Exact min gears + placement Hint | `< 2 ms` | Shared UI + SVG gears | Med–High |
| 4 | **Pliegues** (*Paper Layer Folding*) | `Ingenio` | `paper-fold` / `5213` | Facet-stack reversal + fold BFS | Exact min folds + next-crease Hint | `< 5 ms` | Shared UI + SVG flaps | Medium |
| 5 | **Marea de Tinta** (*Hex Flood*) | `Ingenio` | `hex-flood` / `5214` | Shard clustering + `uint32` A\* | Exact min flood moves + ink Hint | `< 15 ms` | Shared UI + hex SVG | Medium |
| 6 | **Siembra** (*Solo Mancala*) | `Ingenio` | `mancala` / `5215` | Reverse un-sow + `0-1 BFS` deque | Exact min turns (1-turn Experto) | `< 10 ms` | Shared UI | Low–Med |
| 7 | **Balanza** (*Torque Mobile*) | `Números` | `balance` / `5216` | Tree torque GCD + `allDiff` unique | Exact unique weights + beam Hint | `< 1 ms` | Shared UI + numpad | Medium |
| 8 | **Cifras** (*Target Arithmetic*) | `Números` | `countdown` / `5217` | Exhaustive 6-card multiset DFS | Exact min ops + next-pair Hint | `< 3 ms` | Shared UI | Low–Med |
| 9 | **Expediente** (*Einstein Logic Grid*) | `Lógica` | `logic-grid` / `5218` | Transitive-closure bijection unique | Clue + cell deductive explanation | `< 4 ms` | Shared UI + SVG icons | Med–High |
| 10 | **Tríadas** (*$\mathbb{F}_3^4$ Combinatorics*) | `Lógica` | `triads` / `5219` | $\mathbb{F}_3^4$ scan + unique partition cover | Anchor card / partition Hint | `< 1 ms` | Shared UI + SVG cards | Low–Med |
| 11 | **Criptograma** (*Proverb Cipher*) | `Palabras` | `cryptogram` / `5220` | Derangement + word-pattern unique | Clash check + highest-leverage letter | `< 1 ms` | Wordle dict + keyboard | Medium |
| 12 | **Conexiones** (*Semantic 4×4*) | `Palabras` | `connections` / `5221` | Bipartite tag-graph unique 4×4 cover | Same-group pair Hint | `< 2 ms` | Shared UI | Medium |

---

## 4. Suggested Implementation Waves

Grouping the 12 remaining games into three balanced waves delivers maximum mechanical variety in every release:

- **Wave 1 — Iconic Paper Classics & Continuous Topology** *(zero square-grid overlap)*
  1. **Carrera de Papel** (*Vector Racetrack*) — momentum racing right on SourcePlay's signature graph paper.
  2. **Cifras** (*Exact Target Arithmetic*) — beloved Spanish *Cifras* scratchpad synthesis.
  3. **Balanza** (*Archimedean Torque Mobile*) — live tilting SVG hanging mobiles with unique integer deduction.
  4. **Desenredo** (*Planarity*) — silky continuous 2D thread-untangling around brass anchor pins.

- **Wave 2 — New Topologies, Semantics & Cryptanalysis**
  5. **Marea de Tinta** (*Hexagonal Stained-Glass Flood*) — hexagonal territory optimization backed by `uint32` A\*.
  6. **Criptograma** (*Proverb Cipher*) — Spanish refranes & literary quotes decrypted on an editorial dispatch.
  7. **Tríadas** (*$\mathbb{F}_3^4$ Combinatorics*) — visual attribute logic culminating in `Experto` disjoint partitioning.
  8. **Siembra** (*Chain-Harvest Solo Mancala*) — counter-clockwise pebble sowing with 1-turn chain-combo mastery.

- **Wave 3 — Mechanical Craft, Folding & Deductive Dossiers**
  9. **Engranajes** (*Clockwork Gear Train*) — intermeshing toothed gears, compound bushings, and exact RPM ratios.
  10. **Pliegues** (*Non-Commutative Paper Folding*) — two-sided front/Kraft paper stacking and z-order deduction.
  11. **Expediente** (*Einstein Logic Dossier*) — themed Spanish mystery dossiers with transitive cross-elimination.
  12. **Conexiones** (*Semantic 4×4 Grouping*) — Spanish polysemy, idioms, and lateral wordplay with verified traps.

---

## 5. Cover Asset & Roadmap Maintenance Checklist

When implementing any game from this roadmap:
1. Follow `AGENTS.md` and `scripts/capture-covers.py` (`npm run capture-covers`) to capture a real light-theme `.jpg` screenshot of `.board-wrap` saved at `apps/selector/public/assets/covers/<game-id>.jpg` (no hand-drawn SVGs or dark-theme captures).
2. Wire the package into `package.json`, `scripts/assemble-build.js`, and `apps/selector/src/main.ts` using its reserved dev port, including its `category` (`'logica' | 'numeros' | 'palabras' | 'caminos' | 'ingenio'`) and `keywords` for selector search & filtering.
3. Verify standalone tests, strict `tsc --noEmit`, `npm run build:all`, desktop + **`375×667` mobile touch usability (including `Experto` boards, zero horizontal overflow, full touch parity without right-click or physical keyboard)**, and visual card framing inside the `16:10` selector grid.
4. **Remove the implemented game** from `docs/game-ideas.md` (§2 catalog, §3 comparison matrix, and §4 wave list) in the same change.
