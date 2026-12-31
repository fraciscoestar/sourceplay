import { mulberry32 } from './rng';

export type DifficultyKey = 'facil' | 'medio' | 'dificil' | 'experto';

export interface DifficultyConfig {
  key: DifficultyKey;
  label: string;
  sub: string;
  size: number;
  minShadeCount: number;
  maxShadeCount: number;
}

export const DIFF_ORDER: DifficultyKey[] = ['facil', 'medio', 'dificil', 'experto'];

export const DIFFICULTIES: Record<DifficultyKey, DifficultyConfig> = {
  facil: {
    key: 'facil',
    label: 'Fácil',
    sub: '5×5',
    size: 5,
    minShadeCount: 5,
    maxShadeCount: 7,
  },
  medio: {
    key: 'medio',
    label: 'Medio',
    sub: '7×7',
    size: 7,
    minShadeCount: 10,
    maxShadeCount: 14,
  },
  dificil: {
    key: 'dificil',
    label: 'Difícil',
    sub: '9×9',
    size: 9,
    minShadeCount: 17,
    maxShadeCount: 23,
  },
  experto: {
    key: 'experto',
    label: 'Experto',
    sub: '11×11',
    size: 11,
    minShadeCount: 24,
    maxShadeCount: 33,
  },
};

/** 0 = neutral/unknown, 1 = shaded, 2 = circled/unshaded */
export type HitoriCell = 0 | 1 | 2;

export interface HitoriPuzzle {
  size: number;
  grid: number[];
  solution: HitoriCell[];
  shadedCount: number;
  difficulty: DifficultyKey;
}

export interface HitoriEval {
  adjacentConflicts: Uint8Array;
  adjacentConflictCount: number;
  disconnectedCells: Uint8Array;
  disconnectedComponents: number;
  isConnected: boolean;
  duplicateCells: Uint8Array;
  duplicateCellCount: number;
  shadedCount: number;
  circledCount: number;
  solved: boolean;
}

export interface HitoriHint {
  index: number;
  action: 'shade' | 'circle' | 'clear';
  rule: 'wrong' | 'neighbor' | 'dup-circled' | 'sandwich' | 'pair' | 'connectivity' | 'propagate' | 'deduce';
  reason: string;
}

const DR = [-1, 1, 0, 0];
const DC = [0, 0, -1, 1];
// 8-neighbors in clockwise cyclic order starting at N
const R8_DR = [-1, -1, 0, 1, 1, 1, 0, -1];
const R8_DC = [0, 1, 1, 1, 0, -1, -1, -1];

function shuffle<T>(arr: T[], rand: () => number): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

/**
 * Reusable zero-allocation scratch buffers for BFS connectivity checks
 * and constraint propagation inside the solver.
 */
class SolverScratch {
  readonly n: number;
  readonly nn: number;
  readonly queue: Int32Array;
  readonly seen: Int32Array;
  stamp = 0;

  constructor(n: number) {
    this.n = n;
    this.nn = n * n;
    this.queue = new Int32Array(this.nn);
    this.seen = new Int32Array(this.nn);
  }

  /**
   * Necessary condition for shading `idx` to possibly disconnect the grid:
   * in the 8-ring around `idx`, there must be at least 2 transitions between
   * unshaded (in-bounds, board !== 1) and blocked (OOB or shaded).
   */
  couldDisconnect(board: Uint8Array, idx: number): boolean {
    const n = this.n;
    const r = (idx / n) | 0;
    const c = idx % n;
    let transitions = 0;
    let prevOk = false;
    let firstOk = false;
    for (let k = 0; k < 8; k++) {
      const nr = r + R8_DR[k];
      const nc = c + R8_DC[k];
      const ok = nr >= 0 && nr < n && nc >= 0 && nc < n && board[nr * n + nc] !== 1;
      if (k === 0) {
        firstOk = ok;
      } else if (ok !== prevOk) {
        transitions++;
      }
      prevOk = ok;
    }
    if (firstOk !== prevOk) transitions++;
    return transitions >= 4;
  }

  /**
   * Verifies via BFS that all non-shaded cells (excluding optional `extraShaded`)
   * form a single 4-connected component.
   */
  isConnected(board: Uint8Array, extraShaded = -1): boolean {
    const n = this.n;
    const nn = this.nn;
    let start = -1;
    let total = 0;
    for (let i = 0; i < nn; i++) {
      if (i !== extraShaded && board[i] !== 1) {
        if (start === -1) start = i;
        total++;
      }
    }
    if (total <= 1) return true;

    let stamp = this.stamp + 1;
    if (stamp >= 0x70000000) {
      this.seen.fill(0);
      stamp = 1;
    }
    this.stamp = stamp;

    const queue = this.queue;
    const seen = this.seen;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    seen[start] = stamp;

    while (head < tail) {
      const cur = queue[head++];
      const r = (cur / n) | 0;
      const c = cur % n;

      if (r > 0) {
        const nb = cur - n;
        if (nb !== extraShaded && board[nb] !== 1 && seen[nb] !== stamp) {
          seen[nb] = stamp;
          queue[tail++] = nb;
        }
      }
      if (r < n - 1) {
        const nb = cur + n;
        if (nb !== extraShaded && board[nb] !== 1 && seen[nb] !== stamp) {
          seen[nb] = stamp;
          queue[tail++] = nb;
        }
      }
      if (c > 0) {
        const nb = cur - 1;
        if (nb !== extraShaded && board[nb] !== 1 && seen[nb] !== stamp) {
          seen[nb] = stamp;
          queue[tail++] = nb;
        }
      }
      if (c < n - 1) {
        const nb = cur + 1;
        if (nb !== extraShaded && board[nb] !== 1 && seen[nb] !== stamp) {
          seen[nb] = stamp;
          queue[tail++] = nb;
        }
      }
    }
    return tail === total;
  }
}

function assignCell(
  n: number,
  board: Uint8Array,
  propQueue: Int32Array,
  tailRef: { tail: number },
  idx: number,
  val: 1 | 2
): boolean {
  const cur = board[idx];
  if (cur === val) return true;
  if (cur !== 0) return false;
  if (val === 1) {
    const r = (idx / n) | 0;
    const c = idx % n;
    if (r > 0 && board[idx - n] === 1) return false;
    if (r < n - 1 && board[idx + n] === 1) return false;
    if (c > 0 && board[idx - 1] === 1) return false;
    if (c < n - 1 && board[idx + 1] === 1) return false;
  }
  board[idx] = val;
  propQueue[tailRef.tail++] = idx;
  return true;
}

/**
 * Applies static A-B-A sandwich and A-A pair rules derived purely from grid values.
 */
function applyStaticPatterns(
  n: number,
  grid: readonly number[],
  board: Uint8Array,
  propQueue: Int32Array,
  tailRef: { tail: number }
): boolean {
  // Horizontal & vertical A-B-A sandwich -> B must be circled (2)
  for (let r = 0; r < n; r++) {
    const rowOff = r * n;
    for (let c = 1; c < n - 1; c++) {
      if (grid[rowOff + c - 1] === grid[rowOff + c + 1]) {
        if (!assignCell(n, board, propQueue, tailRef, rowOff + c, 2)) return false;
      }
    }
  }
  for (let c = 0; c < n; c++) {
    for (let r = 1; r < n - 1; r++) {
      if (grid[(r - 1) * n + c] === grid[(r + 1) * n + c]) {
        if (!assignCell(n, board, propQueue, tailRef, r * n + c, 2)) return false;
      }
    }
  }

  // Horizontal & vertical A-A pair -> any other A in same row/col must be shaded (1)
  for (let r = 0; r < n; r++) {
    const rowOff = r * n;
    for (let c = 0; c < n - 1; c++) {
      const v = grid[rowOff + c];
      if (grid[rowOff + c + 1] === v) {
        for (let k = 0; k < n; k++) {
          if (k !== c && k !== c + 1 && grid[rowOff + k] === v) {
            if (!assignCell(n, board, propQueue, tailRef, rowOff + k, 1)) return false;
          }
        }
      }
    }
  }
  for (let c = 0; c < n; c++) {
    for (let r = 0; r < n - 1; r++) {
      const v = grid[r * n + c];
      if (grid[(r + 1) * n + c] === v) {
        for (let k = 0; k < n; k++) {
          if (k !== r && k !== r + 1 && grid[k * n + c] === v) {
            if (!assignCell(n, board, propQueue, tailRef, k * n + c, 1)) return false;
          }
        }
      }
    }
  }

  return true;
}

/**
 * Propagates all Hitori logical rules until fixpoint:
 * - Shading circles all 4 orthogonal neighbors
 * - Circling shades all matching numbers in same row & col
 * - Connectivity check circles any unknown cell whose shading splits the board
 */
function propagate(
  n: number,
  grid: readonly number[],
  board: Uint8Array,
  scratch: SolverScratch,
  propQueue: Int32Array,
  initialTail: number,
  checkConnectivity: boolean
): boolean {
  const nn = n * n;
  const tailRef = { tail: initialTail };
  let head = 0;

  while (true) {
    while (head < tailRef.tail) {
      const idx = propQueue[head++];
      const val = board[idx];
      const r = (idx / n) | 0;
      const c = idx % n;

      if (val === 1) {
        if (r > 0 && !assignCell(n, board, propQueue, tailRef, idx - n, 2)) return false;
        if (r < n - 1 && !assignCell(n, board, propQueue, tailRef, idx + n, 2)) return false;
        if (c > 0 && !assignCell(n, board, propQueue, tailRef, idx - 1, 2)) return false;
        if (c < n - 1 && !assignCell(n, board, propQueue, tailRef, idx + 1, 2)) return false;
      } else if (val === 2) {
        const gVal = grid[idx];
        const rowOff = r * n;
        for (let k = 0; k < n; k++) {
          const j = rowOff + k;
          if (j !== idx && grid[j] === gVal) {
            if (!assignCell(n, board, propQueue, tailRef, j, 1)) return false;
          }
        }
        for (let k = 0; k < n; k++) {
          const j = k * n + c;
          if (j !== idx && grid[j] === gVal) {
            if (!assignCell(n, board, propQueue, tailRef, j, 1)) return false;
          }
        }
      }
    }

    if (!checkConnectivity) return true;
    if (!scratch.isConnected(board)) return false;

    let added = false;
    for (let i = 0; i < nn; i++) {
      if (board[i] === 0 && scratch.couldDisconnect(board, i)) {
        if (!scratch.isConnected(board, i)) {
          if (!assignCell(n, board, propQueue, tailRef, i, 2)) return false;
          added = true;
          break;
        }
      }
    }
    if (!added) return true;
  }
}

export interface SolveResult {
  count: number;
  solutions: HitoriCell[][];
  nodes: number;
  aborted: boolean;
}

/**
 * Counts canonical (minimal) Hitori solutions up to `maxSolutions`,
 * branching only on cells that currently share a duplicate value in their row/col.
 */
export function solveHitori(
  n: number,
  grid: readonly number[],
  maxSolutions = 2,
  maxNodes = 4000,
  initialBoard?: readonly HitoriCell[]
): SolveResult {
  const nn = n * n;
  const scratch = new SolverScratch(n);
  const rootBoard = new Uint8Array(nn);
  const rootQueue = new Int32Array(nn);
  const tailRef = { tail: 0 };

  if (initialBoard) {
    for (let i = 0; i < nn; i++) {
      const v = initialBoard[i];
      if (v === 1 || v === 2) {
        if (!assignCell(n, rootBoard, rootQueue, tailRef, i, v)) {
          return { count: 0, solutions: [], nodes: 0, aborted: false };
        }
      }
    }
  }

  const solutions: HitoriCell[][] = [];
  let nodes = 0;
  let aborted = false;

  if (!applyStaticPatterns(n, grid, rootBoard, rootQueue, tailRef)) {
    return { count: 0, solutions, nodes, aborted };
  }
  if (!propagate(n, grid, rootBoard, scratch, rootQueue, tailRef.tail, true)) {
    return { count: 0, solutions, nodes, aborted };
  }

  // Pre-allocate recursion buffers by max depth (bounded by nn)
  const search = (board: Uint8Array): void => {
    if (aborted || solutions.length >= maxSolutions) return;
    nodes++;
    if (nodes > maxNodes) {
      aborted = true;
      return;
    }

    // MRV / most-constrained remaining duplicate cell
    let bestIdx = -1;
    let bestScore = -1;
    for (let i = 0; i < nn; i++) {
      if (board[i] !== 0) continue;
      const r = (i / n) | 0;
      const c = i % n;
      const gVal = grid[i];
      const rowOff = r * n;
      let dupCount = 0;
      for (let k = 0; k < n; k++) {
        const j = rowOff + k;
        if (j !== i && board[j] !== 1 && grid[j] === gVal) dupCount++;
      }
      for (let k = 0; k < n; k++) {
        const j = k * n + c;
        if (j !== i && board[j] !== 1 && grid[j] === gVal) dupCount++;
      }
      if (dupCount === 0) continue;

      // Boost cells adjacent to unknowns so circling/shading cascades fast
      let score = dupCount * 4;
      if (r > 0 && board[i - n] === 0) score++;
      if (r < n - 1 && board[i + n] === 0) score++;
      if (c > 0 && board[i - 1] === 0) score++;
      if (c < n - 1 && board[i + 1] === 0) score++;
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }

    if (bestIdx === -1) {
      if (!scratch.isConnected(board)) return;
      const sol = new Array<HitoriCell>(nn);
      for (let i = 0; i < nn; i++) sol[i] = board[i] === 1 ? 1 : 2;
      solutions.push(sol);
      return;
    }

    // Try circling (2) first because it immediately shades all row/col duplicates
    for (const choice of [2, 1] as const) {
      if (aborted || solutions.length >= maxSolutions) return;
      const next = board.slice();
      const pq = new Int32Array(nn);
      const ref = { tail: 0 };
      if (!assignCell(n, next, pq, ref, bestIdx, choice)) continue;
      if (!propagate(n, grid, next, scratch, pq, ref.tail, true)) continue;
      search(next);
    }
  };

  search(rootBoard);
  return { count: solutions.length, solutions, nodes, aborted };
}

/** Generates a randomized N×N Latin square using cyclic base + permutations + 2×2 swaps. */
function generateLatinSquare(n: number, rand: () => number): number[] {
  const rows = shuffle(Array.from({ length: n }, (_, i) => i), rand);
  const cols = shuffle(Array.from({ length: n }, (_, i) => i), rand);
  const syms = shuffle(Array.from({ length: n }, (_, i) => i + 1), rand);
  const grid = new Array<number>(n * n);
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      grid[r * n + c] = syms[(rows[r] + cols[c]) % n];
    }
  }

  // Random 2×2 intercalate swaps break cyclic symmetry across larger grids
  const swapAttempts = n * n;
  for (let t = 0; t < swapAttempts; t++) {
    const r1 = Math.floor(rand() * n);
    const r2 = Math.floor(rand() * n);
    if (r1 === r2) continue;
    const c1 = Math.floor(rand() * n);
    const v1 = grid[r1 * n + c1];
    const v2 = grid[r2 * n + c1];
    // Find c2 in r1 with v2
    let c2 = -1;
    for (let c = 0; c < n; c++) {
      if (grid[r1 * n + c] === v2) { c2 = c; break; }
    }
    if (c2 !== -1 && grid[r2 * n + c2] === v1) {
      grid[r1 * n + c1] = v2;
      grid[r2 * n + c1] = v1;
      grid[r1 * n + c2] = v1;
      grid[r2 * n + c2] = v2;
    }
  }
  return grid;
}

function chooseShadedValue(
  n: number,
  grid: readonly number[],
  shaded: Uint8Array,
  idx: number,
  rand: () => number,
  excludeVal = -1
): number | null {
  const r = (idx / n) | 0;
  const c = idx % n;
  const rowOff = r * n;
  const preferred: number[] = [];
  const fallback: number[] = [];

  for (let k = 0; k < n; k++) {
    if (k !== c && shaded[rowOff + k] === 0) {
      const v = grid[rowOff + k];
      if (v === excludeVal) continue;
      const dist = Math.abs(k - c);
      if (dist <= 2) preferred.push(v);
      else fallback.push(v);
    }
    if (k !== r && shaded[k * n + c] === 0) {
      const v = grid[k * n + c];
      if (v === excludeVal) continue;
      const dist = Math.abs(k - r);
      if (dist <= 2) preferred.push(v);
      else fallback.push(v);
    }
  }

  // Slight bias toward distance 1–2 peers increases clean A-A and A-B-A deductions
  if (preferred.length > 0 && (fallback.length === 0 || rand() < 0.6)) {
    return preferred[Math.floor(rand() * preferred.length)];
  }
  if (fallback.length > 0) {
    return fallback[Math.floor(rand() * fallback.length)];
  }
  return null;
}

function makeCandidate(
  cfg: DifficultyConfig,
  rand: () => number
): { grid: number[]; solution: HitoriCell[]; shaded: Uint8Array; shadedCount: number } | null {
  const n = cfg.size;
  const nn = n * n;
  const base = generateLatinSquare(n, rand);
  const shaded = new Uint8Array(nn);
  const scratch = new SolverScratch(n);
  const target =
    cfg.minShadeCount +
    Math.floor(rand() * (cfg.maxShadeCount - cfg.minShadeCount + 1));

  const order = shuffle(Array.from({ length: nn }, (_, i) => i), rand);
  let shadedCount = 0;

  for (let o = 0; o < nn && shadedCount < target; o++) {
    const idx = order[o];
    const r = (idx / n) | 0;
    const c = idx % n;
    let adj = false;
    if (r > 0 && shaded[idx - n] === 1) adj = true;
    else if (r < n - 1 && shaded[idx + n] === 1) adj = true;
    else if (c > 0 && shaded[idx - 1] === 1) adj = true;
    else if (c < n - 1 && shaded[idx + 1] === 1) adj = true;
    if (adj) continue;

    if (scratch.couldDisconnect(shaded, idx) && !scratch.isConnected(shaded, idx)) continue;
    shaded[idx] = 1;
    shadedCount++;
  }

  if (shadedCount < Math.max(3, cfg.minShadeCount - 1)) return null;

  const grid = base.slice();
  for (let i = 0; i < nn; i++) {
    if (shaded[i] === 1) {
      const v = chooseShadedValue(n, base, shaded, i, rand);
      if (v === null) return null;
      grid[i] = v;
    }
  }

  const solution: HitoriCell[] = new Array<HitoriCell>(nn);
  for (let i = 0; i < nn; i++) solution[i] = shaded[i] === 1 ? 1 : 2;
  return { grid, solution, shaded, shadedCount };
}

/** Checks that a candidate grid satisfies all 3 Hitori rules under `sol`. */
export function isValidHitoriSolution(
  n: number,
  grid: readonly number[],
  sol: readonly HitoriCell[]
): boolean {
  const nn = n * n;
  const scratch = new SolverScratch(n);
  const board = new Uint8Array(nn);
  for (let i = 0; i < nn; i++) {
    board[i] = sol[i] === 1 ? 1 : 2;
  }

  // Rule 1: no adjacent shaded cells
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const i = r * n + c;
      if (board[i] !== 1) continue;
      if (r + 1 < n && board[i + n] === 1) return false;
      if (c + 1 < n && board[i + 1] === 1) return false;
    }
  }

  // Rule 2: no duplicate unshaded numbers in any row or column
  const seen = new Uint8Array(n + 1);
  for (let r = 0; r < n; r++) {
    seen.fill(0);
    const rowOff = r * n;
    for (let c = 0; c < n; c++) {
      const i = rowOff + c;
      if (board[i] === 1) continue;
      const v = grid[i];
      if (v < 1 || v > n || seen[v] === 1) return false;
      seen[v] = 1;
    }
  }
  for (let c = 0; c < n; c++) {
    seen.fill(0);
    for (let r = 0; r < n; r++) {
      const i = r * n + c;
      if (board[i] === 1) continue;
      const v = grid[i];
      if (v < 1 || v > n || seen[v] === 1) return false;
      seen[v] = 1;
    }
  }

  // Rule 3: unshaded cells are 1-connected
  return scratch.isConnected(board);
}

/**
 * Deterministically generates a unique-solution Hitori puzzle for the given seed and difficulty.
 */
export function generateHitoriPuzzle(seed: number, difficulty: DifficultyKey): HitoriPuzzle {
  const cfg = DIFFICULTIES[difficulty];
  const n = cfg.size;
  const nn = n * n;
  const rand = mulberry32(seed ^ (n * 0x9E3779B1));
  const nodeBudget = n >= 11 ? 1800 : n >= 9 ? 2500 : 4000;

  for (let attempt = 0; attempt < 250; attempt++) {
    const cand = makeCandidate(cfg, rand);
    if (!cand) continue;

    // Try candidate and up to 6 targeted local repairs when 2 solutions are found
    let res = solveHitori(n, cand.grid, 2, nodeBudget);
    for (let repair = 0; repair < 6 && res.count === 2 && !res.aborted; repair++) {
      // Find a shaded cell in our intended solution that became unshaded in the alternate solution
      const alt = res.solutions[0].every((v, i) => v === cand.solution[i])
        ? res.solutions[1]
        : res.solutions[0];
      const diffs: number[] = [];
      for (let i = 0; i < nn; i++) {
        if (cand.shaded[i] === 1 && alt[i] !== 1) diffs.push(i);
      }
      if (diffs.length === 0) break;
      const pick = diffs[Math.floor(rand() * diffs.length)];
      const oldVal = cand.grid[pick];
      const newVal = chooseShadedValue(n, cand.grid, cand.shaded, pick, rand, oldVal);
      if (newVal === null) break;
      cand.grid[pick] = newVal;
      res = solveHitori(n, cand.grid, 2, nodeBudget);
      if (res.count === 2 && !res.aborted) continue;
      if (res.count !== 1) {
        cand.grid[pick] = oldVal;
        break;
      }
    }

    if (!res.aborted && res.count === 1) {
      return {
        size: n,
        grid: cand.grid,
        solution: res.solutions[0],
        shadedCount: cand.shadedCount,
        difficulty,
      };
    }
  }

  // Deterministic safe fallback (guaranteed unique via exact construction)
  return generateFallbackPuzzle(seed, difficulty);
}

/**
 * Fallback that greedily adds independent shaded cells only if the board stays unique.
 */
function generateFallbackPuzzle(seed: number, difficulty: DifficultyKey): HitoriPuzzle {
  const cfg = DIFFICULTIES[difficulty];
  const n = cfg.size;
  const nn = n * n;
  const rand = mulberry32((seed + 0x51F7A3) >>> 0);
  const grid = generateLatinSquare(n, rand);
  const shaded = new Uint8Array(nn);
  const scratch = new SolverScratch(n);
  const order = shuffle(Array.from({ length: nn }, (_, i) => i), rand);
  let shadedCount = 0;

  for (let o = 0; o < nn && shadedCount < cfg.minShadeCount; o++) {
    const idx = order[o];
    const r = (idx / n) | 0;
    const c = idx % n;
    if (
      (r > 0 && shaded[idx - n] === 1) ||
      (r < n - 1 && shaded[idx + n] === 1) ||
      (c > 0 && shaded[idx - 1] === 1) ||
      (c < n - 1 && shaded[idx + 1] === 1)
    ) {
      continue;
    }
    if (scratch.couldDisconnect(shaded, idx) && !scratch.isConnected(shaded, idx)) continue;
    const newVal = chooseShadedValue(n, grid, shaded, idx, rand);
    if (newVal === null) continue;
    const prev = grid[idx];
    grid[idx] = newVal;
    shaded[idx] = 1;
    const check = solveHitori(n, grid, 2, 2000);
    if (!check.aborted && check.count === 1) {
      shadedCount++;
    } else {
      grid[idx] = prev;
      shaded[idx] = 0;
    }
  }

  const finalCheck = solveHitori(n, grid, 2, 2000);
  const sol = finalCheck.solutions[0] ?? Array.from({ length: nn }, (_, i) => (shaded[i] === 1 ? 1 : 2) as HitoriCell);
  return {
    size: n,
    grid,
    solution: sol,
    shadedCount,
    difficulty,
  };
}

/**
 * Evaluates live player board for conflicts, connectivity, duplicate values, and win state.
 */
export function evaluateHitori(puzzle: HitoriPuzzle, board: readonly HitoriCell[]): HitoriEval {
  const n = puzzle.size;
  const nn = n * n;
  const adjacentConflicts = new Uint8Array(nn);
  const disconnectedCells = new Uint8Array(nn);
  const duplicateCells = new Uint8Array(nn);

  let shadedCount = 0;
  let circledCount = 0;
  for (let i = 0; i < nn; i++) {
    if (board[i] === 1) shadedCount++;
    else if (board[i] === 2) circledCount++;
  }

  // 1. Adjacent shaded cells
  let adjacentConflictCount = 0;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const i = r * n + c;
      if (board[i] !== 1) continue;
      let hit = false;
      for (let d = 0; d < 4; d++) {
        const nr = r + DR[d];
        const nc = c + DC[d];
        if (nr >= 0 && nr < n && nc >= 0 && nc < n && board[nr * n + nc] === 1) {
          hit = true;
          break;
        }
      }
      if (hit) {
        adjacentConflicts[i] = 1;
        adjacentConflictCount++;
      }
    }
  }

  // 2. Duplicate numbers among non-shaded cells (neutral or circled)
  const counts = new Int32Array(n + 1);
  for (let r = 0; r < n; r++) {
    counts.fill(0);
    const rowOff = r * n;
    for (let c = 0; c < n; c++) {
      const i = rowOff + c;
      if (board[i] !== 1) counts[puzzle.grid[i]]++;
    }
    for (let c = 0; c < n; c++) {
      const i = rowOff + c;
      if (board[i] !== 1 && counts[puzzle.grid[i]] >= 2) duplicateCells[i] = 1;
    }
  }
  for (let c = 0; c < n; c++) {
    counts.fill(0);
    for (let r = 0; r < n; r++) {
      const i = r * n + c;
      if (board[i] !== 1) counts[puzzle.grid[i]]++;
    }
    for (let r = 0; r < n; r++) {
      const i = r * n + c;
      if (board[i] !== 1 && counts[puzzle.grid[i]] >= 2) duplicateCells[i] = 1;
    }
  }
  let duplicateCellCount = 0;
  for (let i = 0; i < nn; i++) {
    if (duplicateCells[i] === 1) duplicateCellCount++;
  }

  // 3. Connected components of non-shaded cells
  const compOf = new Int32Array(nn);
  compOf.fill(-1);
  const compSizes: number[] = [];
  const queue = new Int32Array(nn);
  for (let i = 0; i < nn; i++) {
    if (board[i] === 1 || compOf[i] !== -1) continue;
    const compId = compSizes.length;
    let head = 0;
    let tail = 0;
    queue[tail++] = i;
    compOf[i] = compId;
    while (head < tail) {
      const cur = queue[head++];
      const r = (cur / n) | 0;
      const c = cur % n;
      for (let d = 0; d < 4; d++) {
        const nr = r + DR[d];
        const nc = c + DC[d];
        if (nr < 0 || nr >= n || nc < 0 || nc >= n) continue;
        const nb = nr * n + nc;
        if (board[nb] !== 1 && compOf[nb] === -1) {
          compOf[nb] = compId;
          queue[tail++] = nb;
        }
      }
    }
    compSizes.push(tail);
  }

  const disconnectedComponents = compSizes.length;
  const isConnected = disconnectedComponents <= 1;
  if (!isConnected) {
    let maxSize = 0;
    let maxCount = 0;
    for (let k = 0; k < compSizes.length; k++) {
      if (compSizes[k] > maxSize) {
        maxSize = compSizes[k];
        maxCount = 1;
      } else if (compSizes[k] === maxSize) {
        maxCount++;
      }
    }
    for (let i = 0; i < nn; i++) {
      const cid = compOf[i];
      if (cid === -1) continue;
      if (maxCount > 1 || compSizes[cid] < maxSize) {
        disconnectedCells[i] = 1;
      }
    }
  }

  const solved =
    adjacentConflictCount === 0 && isConnected && duplicateCellCount === 0;

  return {
    adjacentConflicts,
    adjacentConflictCount,
    disconnectedCells,
    disconnectedComponents,
    isConnected,
    duplicateCells,
    duplicateCellCount,
    shadedCount,
    circledCount,
    solved,
  };
}

function hasRemainingDuplicate(
  n: number,
  grid: readonly number[],
  board: readonly number[] | Uint8Array,
  idx: number
): boolean {
  const r = (idx / n) | 0;
  const c = idx % n;
  const v = grid[idx];
  const rowOff = r * n;
  for (let k = 0; k < n; k++) {
    const j = rowOff + k;
    if (j !== idx && board[j] !== 1 && grid[j] === v) return true;
  }
  for (let k = 0; k < n; k++) {
    const j = k * n + c;
    if (j !== idx && board[j] !== 1 && grid[j] === v) return true;
  }
  return false;
}

/**
 * Returns a single logical hint in Spanish, checking mistakes before deducing next move.
 */
export function getHitoriHint(
  puzzle: HitoriPuzzle,
  board: readonly HitoriCell[]
): HitoriHint | null {
  const n = puzzle.size;
  const nn = n * n;
  const grid = puzzle.grid;
  const sol = puzzle.solution;

  // 1. Flag incorrect player marks first
  for (let i = 0; i < nn; i++) {
    if (board[i] === 1 && sol[i] !== 1) {
      return {
        index: i,
        action: 'clear',
        rule: 'wrong',
        reason: `Casilla incorrecta: el ${grid[i]} debe quedar sin sombrear.`,
      };
    }
    if (board[i] === 2 && sol[i] === 1) {
      return {
        index: i,
        action: 'clear',
        rule: 'wrong',
        reason: `Casilla incorrecta: el ${grid[i]} debe sombrearse.`,
      };
    }
  }

  // Already solved (under 3 Hitori rules)
  if (evaluateHitori(puzzle, board).solved) return null;

  // 2. Neighbor of shaded cell -> must be circled
  for (let i = 0; i < nn; i++) {
    if (board[i] !== 0) continue;
    const r = (i / n) | 0;
    const c = i % n;
    for (let d = 0; d < 4; d++) {
      const nr = r + DR[d];
      const nc = c + DC[d];
      if (nr >= 0 && nr < n && nc >= 0 && nc < n && board[nr * n + nc] === 1) {
        return {
          index: i,
          action: 'circle',
          rule: 'neighbor',
          reason: `Vecina de casilla sombreada: el ${grid[i]} debe quedar sin sombrear.`,
        };
      }
    }
  }

  // 3. Duplicate of circled cell -> must be shaded
  for (let i = 0; i < nn; i++) {
    if (board[i] !== 0) continue;
    const r = (i / n) | 0;
    const c = i % n;
    const v = grid[i];
    const rowOff = r * n;
    for (let k = 0; k < n; k++) {
      const j = rowOff + k;
      if (j !== i && board[j] === 2 && grid[j] === v) {
        return {
          index: i,
          action: 'shade',
          rule: 'dup-circled',
          reason: `Duplicado de casilla rodeada (${v}): debe sombrearse.`,
        };
      }
    }
    for (let k = 0; k < n; k++) {
      const j = k * n + c;
      if (j !== i && board[j] === 2 && grid[j] === v) {
        return {
          index: i,
          action: 'shade',
          rule: 'dup-circled',
          reason: `Duplicado de casilla rodeada (${v}): debe sombrearse.`,
        };
      }
    }
  }

  // 4. A-B-A sandwich -> B must be circled
  for (let r = 0; r < n; r++) {
    const rowOff = r * n;
    for (let c = 1; c < n - 1; c++) {
      const idx = rowOff + c;
      if (board[idx] !== 0) continue;
      const a = grid[rowOff + c - 1];
      if (a === grid[rowOff + c + 1]) {
        return {
          index: idx,
          action: 'circle',
          rule: 'sandwich',
          reason: `Sándwich ${a}-${grid[idx]}-${a}: la central debe quedar sin sombrear.`,
        };
      }
    }
  }
  for (let c = 0; c < n; c++) {
    for (let r = 1; r < n - 1; r++) {
      const idx = r * n + c;
      if (board[idx] !== 0) continue;
      const a = grid[(r - 1) * n + c];
      if (a === grid[(r + 1) * n + c]) {
        return {
          index: idx,
          action: 'circle',
          rule: 'sandwich',
          reason: `Sándwich ${a}-${grid[idx]}-${a}: la central debe quedar sin sombrear.`,
        };
      }
    }
  }

  // 5. Adjacent A-A pair -> any distant A in same row/col must be shaded
  for (let r = 0; r < n; r++) {
    const rowOff = r * n;
    for (let c = 0; c < n - 1; c++) {
      const v = grid[rowOff + c];
      if (grid[rowOff + c + 1] === v) {
        for (let k = 0; k < n; k++) {
          const idx = rowOff + k;
          if (k !== c && k !== c + 1 && grid[idx] === v && board[idx] === 0) {
            return {
              index: idx,
              action: 'shade',
              rule: 'pair',
              reason: `Pareja contigua ${v}-${v}: el ${v} lejano debe sombrearse.`,
            };
          }
        }
      }
    }
  }
  for (let c = 0; c < n; c++) {
    for (let r = 0; r < n - 1; r++) {
      const v = grid[r * n + c];
      if (grid[(r + 1) * n + c] === v) {
        for (let k = 0; k < n; k++) {
          const idx = k * n + c;
          if (k !== r && k !== r + 1 && grid[idx] === v && board[idx] === 0) {
            return {
              index: idx,
              action: 'shade',
              rule: 'pair',
              reason: `Pareja contigua ${v}-${v}: el ${v} lejano debe sombrearse.`,
            };
          }
        }
      }
    }
  }

  // 6. Connectivity check: shading this unknown disconnects the board
  const scratch = new SolverScratch(n);
  const work = Uint8Array.from(board);
  for (let i = 0; i < nn; i++) {
    if (work[i] === 0 && hasRemainingDuplicate(n, grid, work, i)) {
      if (scratch.couldDisconnect(work, i) && !scratch.isConnected(work, i)) {
        return {
          index: i,
          action: 'circle',
          rule: 'connectivity',
          reason: `Evita aislar un grupo de casillas: el ${grid[i]} debe quedar sin sombrear.`,
        };
      }
    }
  }

  // 7. Single-step contradiction (one-level lookahead) on duplicate cells
  const pq = new Int32Array(nn);
  for (let i = 0; i < nn; i++) {
    if (board[i] !== 0 || !hasRemainingDuplicate(n, grid, board, i)) continue;
    const trialShade = Uint8Array.from(board);
    const refS = { tail: 0 };
    if (
      !assignCell(n, trialShade, pq, refS, i, 1) ||
      !propagate(n, grid, trialShade, scratch, pq, refS.tail, true)
    ) {
      return {
        index: i,
        action: 'circle',
        rule: 'deduce',
        reason: `Si sombreas el ${grid[i]} se produce un bloqueo: déjala sin sombrear.`,
      };
    }

    const trialCircle = Uint8Array.from(board);
    const refC = { tail: 0 };
    if (
      !assignCell(n, trialCircle, pq, refC, i, 2) ||
      !propagate(n, grid, trialCircle, scratch, pq, refC.tail, true)
    ) {
      return {
        index: i,
        action: 'shade',
        rule: 'deduce',
        reason: `Si rodeas el ${grid[i]} se produce un bloqueo: debe sombrearse.`,
      };
    }
  }

  // 8. Final fallback: reveal a needed shaded duplicate cell from the unique solution
  for (let i = 0; i < nn; i++) {
    if (board[i] === 0 && sol[i] === 1) {
      return {
        index: i,
        action: 'shade',
        rule: 'propagate',
        reason: `Deducción de la solución única: este ${grid[i]} debe sombrearse.`,
      };
    }
  }

  return null;
}
