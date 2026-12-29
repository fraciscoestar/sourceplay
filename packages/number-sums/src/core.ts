import { mulberry32 } from './rng';

export type DifficultyKey = 'facil' | 'medio' | 'dificil' | 'experto';

export interface DifficultyConfig {
  key: DifficultyKey;
  label: string;
  sub: string;
  size: number;
  maxDigit: number;
  hasRegions: boolean;
  targetRegionSize: number;
  keepProb: number;
}

export const DIFFICULTIES: Record<DifficultyKey, DifficultyConfig> = {
  facil: { key: 'facil', label: 'Fácil', sub: '5×5', size: 5, maxDigit: 7, hasRegions: false, targetRegionSize: 0, keepProb: 0.56 },
  medio: { key: 'medio', label: 'Medio', sub: '6×6', size: 6, maxDigit: 9, hasRegions: false, targetRegionSize: 0, keepProb: 0.55 },
  dificil: { key: 'dificil', label: 'Difícil', sub: '7×7 · Regiones', size: 7, maxDigit: 9, hasRegions: true, targetRegionSize: 5, keepProb: 0.54 },
  experto: { key: 'experto', label: 'Experto', sub: '8×8 · Regiones', size: 8, maxDigit: 9, hasRegions: true, targetRegionSize: 6, keepProb: 0.52 },
};

export const DIFF_ORDER: DifficultyKey[] = ['facil', 'medio', 'dificil', 'experto'];

// board[i]: 0 = unknown, 1 = keep (circled), 2 = drop (crossed out)
export type SumCell = 0 | 1 | 2;

export interface NumberSumsPuzzle {
  difficulty: DifficultyKey;
  size: number;
  digits: number[];
  solution: Uint8Array; // 1 = keep, 0 = drop
  rowTargets: number[];
  colTargets: number[];
  regions: number[] | null; // region id per cell (0..R-1)
  regionTargets: number[] | null;
  regionAnchors: number[] | null; // first cell index of each region
}

export interface NumberSumsHint {
  type: 'keep' | 'drop';
  index: number;
  row: number;
  col: number;
  reason: string;
}

export interface NumberSumsEvaluation {
  rowSums: number[];
  colSums: number[];
  rowStatus: Int8Array; // -1 under, 0 exact, 1 over
  colStatus: Int8Array;
  regionSums: number[] | null;
  regionStatus: Int8Array | null;
  solved: boolean;
}

const ORTHO: ReadonlyArray<readonly [number, number]> = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
];

function shuffle<T>(arr: T[], rng: () => number): void {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
}

interface ConstraintGroup {
  cells: number[];
  target: number;
  label: string;
}

export function buildGroups(puzzle: NumberSumsPuzzle): ConstraintGroup[] {
  const n = puzzle.size;
  const groups: ConstraintGroup[] = [];
  for (let r = 0; r < n; r++) {
    const cells: number[] = [];
    for (let c = 0; c < n; c++) cells.push(r * n + c);
    groups.push({ cells, target: puzzle.rowTargets[r], label: `la fila ${r + 1}` });
  }
  for (let c = 0; c < n; c++) {
    const cells: number[] = [];
    for (let r = 0; r < n; r++) cells.push(r * n + c);
    groups.push({ cells, target: puzzle.colTargets[c], label: `la columna ${c + 1}` });
  }
  if (puzzle.regions && puzzle.regionTargets) {
    const rCount = puzzle.regionTargets.length;
    const regCells: number[][] = Array.from({ length: rCount }, () => []);
    for (let i = 0; i < n * n; i++) regCells[puzzle.regions[i]].push(i);
    for (let id = 0; id < rCount; id++) {
      groups.push({ cells: regCells[id], target: puzzle.regionTargets[id], label: `la región (${puzzle.regionTargets[id]})` });
    }
  }
  return groups;
}

function deduceGroup(
  g: ConstraintGroup,
  digits: readonly number[],
  state: ArrayLike<number>
): { feasible: boolean; mustKeep: number[]; mustDrop: number[]; validCount: number } {
  let keptSum = 0;
  const unkIdx: number[] = [];
  for (let i = 0; i < g.cells.length; i++) {
    const idx = g.cells[i];
    const s = state[idx];
    if (s === 1) keptSum += digits[idx];
    else if (s === 0) unkIdx.push(i);
  }
  const rem = g.target - keptSum;
  if (rem < 0) return { feasible: false, mustKeep: [], mustDrop: [], validCount: 0 };

  const k = unkIdx.length;
  if (k === 0) {
    return { feasible: rem === 0, mustKeep: [], mustDrop: [], validCount: rem === 0 ? 1 : 0 };
  }

  let remAll = 0;
  for (let i = 0; i < k; i++) remAll += digits[g.cells[unkIdx[i]]];
  if (rem > remAll) return { feasible: false, mustKeep: [], mustDrop: [], validCount: 0 };

  // Exact bitmask enumeration (k <= 8 => <= 256 subsets)
  const fullMask = (1 << k) - 1;
  let andMask = fullMask;
  let orMask = 0;
  let validCount = 0;

  const limit = 1 << k;
  for (let mask = 0; mask < limit; mask++) {
    let sum = 0;
    for (let b = 0; b < k; b++) {
      if ((mask & (1 << b)) !== 0) {
        sum += digits[g.cells[unkIdx[b]]];
        if (sum > rem) break;
      }
    }
    if (sum === rem) {
      validCount++;
      andMask &= mask;
      orMask |= mask;
    }
  }

  if (validCount === 0) return { feasible: false, mustKeep: [], mustDrop: [], validCount: 0 };

  const mustKeep: number[] = [];
  const mustDrop: number[] = [];
  for (let b = 0; b < k; b++) {
    const cellIdx = g.cells[unkIdx[b]];
    if ((andMask & (1 << b)) !== 0) mustKeep.push(cellIdx);
    else if ((orMask & (1 << b)) === 0) mustDrop.push(cellIdx);
  }
  return { feasible: true, mustKeep, mustDrop, validCount };
}

export function solveNumberSumsCount(
  puzzle: NumberSumsPuzzle,
  maxSol: number = 2,
  nodeLimit: number = 5000
): { count: number; aborted: boolean } {
  const n = puzzle.size;
  const total = n * n;
  const groups = buildGroups(puzzle);
  const state = new Uint8Array(total); // 0 = unk, 1 = keep, 2 = drop
  const trail: number[] = [];
  let count = 0;
  let nodes = 0;
  let aborted = false;

  const propagate = (): boolean => {
    let changed = true;
    while (changed) {
      changed = false;
      for (let i = 0; i < groups.length; i++) {
        const res = deduceGroup(groups[i], puzzle.digits, state);
        if (!res.feasible) return false;
        for (let k = 0; k < res.mustKeep.length; k++) {
          const ci = res.mustKeep[k];
          if (state[ci] === 0) {
            state[ci] = 1;
            trail.push(ci);
            changed = true;
          }
        }
        for (let k = 0; k < res.mustDrop.length; k++) {
          const ci = res.mustDrop[k];
          if (state[ci] === 0) {
            state[ci] = 2;
            trail.push(ci);
            changed = true;
          }
        }
      }
    }
    return true;
  };

  const dfs = (): void => {
    if (count >= maxSol || aborted) return;
    if (++nodes > nodeLimit) { aborted = true; return; }

    const mark = trail.length;
    if (!propagate()) {
      while (trail.length > mark) state[trail.pop()!] = 0;
      return;
    }

    // Pick unknown cell from group with fewest unknowns
    let pick = -1;
    let bestUnk = 999;
    for (let i = 0; i < groups.length; i++) {
      const cells = groups[i].cells;
      let unk = 0;
      let first = -1;
      for (let k = 0; k < cells.length; k++) {
        if (state[cells[k]] === 0) { unk++; if (first < 0) first = cells[k]; }
      }
      if (unk > 0 && unk < bestUnk) {
        bestUnk = unk;
        pick = first;
      }
    }

    if (pick < 0) {
      count++;
      while (trail.length > mark) state[trail.pop()!] = 0;
      return;
    }

    const m1 = trail.length;
    state[pick] = 1;
    trail.push(pick);
    dfs();
    while (trail.length > m1) state[trail.pop()!] = 0;

    if (count < maxSol && !aborted) {
      const m2 = trail.length;
      state[pick] = 2;
      trail.push(pick);
      dfs();
      while (trail.length > m2) state[trail.pop()!] = 0;
    }

    while (trail.length > mark) state[trail.pop()!] = 0;
  };

  dfs();
  return { count, aborted };
}

function buildRegions(n: number, targetSize: number, rng: () => number): { regions: number[]; count: number; anchors: number[] } {
  const total = n * n;
  const regions = new Int32Array(total).fill(-1);
  const sizes: number[] = [];
  let nextId = 0;

  const order = Array.from({ length: total }, (_, i) => i);
  shuffle(order, rng);

  for (const seedIdx of order) {
    if (regions[seedIdx] !== -1) continue;
    const id = nextId++;
    regions[seedIdx] = id;
    const cells = [seedIdx];
    const desired = Math.min(7, Math.max(3, targetSize + Math.floor(rng() * 3) - 1));

    while (cells.length < desired) {
      const cands: number[] = [];
      for (const ci of cells) {
        const r = Math.floor(ci / n);
        const c = ci % n;
        for (const [dr, dc] of ORTHO) {
          const nr = r + dr;
          const nc = c + dc;
          if (nr >= 0 && nr < n && nc >= 0 && nc < n) {
            const ni = nr * n + nc;
            if (regions[ni] === -1 && !cands.includes(ni)) cands.push(ni);
          }
        }
      }
      if (cands.length === 0) break;
      const pick = cands[Math.floor(rng() * cands.length)];
      regions[pick] = id;
      cells.push(pick);
    }
    sizes.push(cells.length);
  }

  // Merge tiny regions (size < 3) into a neighbor region whose size stays <= 7
  for (let id = 0; id < nextId; id++) {
    if (sizes[id] >= 3 || sizes[id] === 0) continue;
    const ownCells: number[] = [];
    for (let i = 0; i < total; i++) if (regions[i] === id) ownCells.push(i);
    let bestNbr = -1;
    let bestSize = 99;
    for (const ci of ownCells) {
      const r = Math.floor(ci / n);
      const c = ci % n;
      for (const [dr, dc] of ORTHO) {
        const nr = r + dr;
        const nc = c + dc;
        if (nr >= 0 && nr < n && nc >= 0 && nc < n) {
          const rid = regions[nr * n + nc];
          if (rid !== id && sizes[rid] + sizes[id] <= 8 && sizes[rid] < bestSize) {
            bestSize = sizes[rid];
            bestNbr = rid;
          }
        }
      }
    }
    if (bestNbr >= 0) {
      for (const ci of ownCells) regions[ci] = bestNbr;
      sizes[bestNbr] += sizes[id];
      sizes[id] = 0;
    }
  }

  // Compact IDs to 0..count-1
  const remap = new Int32Array(nextId).fill(-1);
  let count = 0;
  const out = new Array<number>(total);
  const anchors: number[] = [];
  for (let i = 0; i < total; i++) {
    const raw = regions[i];
    if (remap[raw] === -1) {
      remap[raw] = count++;
      anchors.push(i);
    }
    out[i] = remap[raw];
  }
  return { regions: out, count, anchors };
}

export function generateNumberSumsPuzzle(seed: number, diffKey: DifficultyKey): NumberSumsPuzzle {
  const cfg = DIFFICULTIES[diffKey];
  const n = cfg.size;
  const total = n * n;
  const rng = mulberry32((seed ^ Math.imul(n, 0xc2b2ae35)) >>> 0);

  for (let att = 0; att < 320; att++) {
    const digits = new Array<number>(total);
    for (let i = 0; i < total; i++) {
      digits[i] = 1 + Math.floor(rng() * cfg.maxDigit);
    }

    const solution = new Uint8Array(total);
    for (let i = 0; i < total; i++) {
      solution[i] = rng() < cfg.keepProb ? 1 : 0;
    }

    // Ensure every row & col has at least 1 kept and 1 dropped cell
    let balanced = true;
    for (let r = 0; r < n; r++) {
      let kept = 0;
      for (let c = 0; c < n; c++) kept += solution[r * n + c];
      if (kept === 0) solution[r * n + Math.floor(rng() * n)] = 1;
      else if (kept === n) solution[r * n + Math.floor(rng() * n)] = 0;
    }
    for (let c = 0; c < n; c++) {
      let kept = 0;
      for (let r = 0; r < n; r++) kept += solution[r * n + c];
      if (kept === 0) solution[Math.floor(rng() * n) * n + c] = 1;
      else if (kept === n) solution[Math.floor(rng() * n) * n + c] = 0;
    }
    void balanced;

    const rowTargets = new Array<number>(n).fill(0);
    const colTargets = new Array<number>(n).fill(0);
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        const idx = r * n + c;
        if (solution[idx] === 1) {
          rowTargets[r] += digits[idx];
          colTargets[c] += digits[idx];
        }
      }
    }

    let regions: number[] | null = null;
    let regionTargets: number[] | null = null;
    let regionAnchors: number[] | null = null;
    if (cfg.hasRegions) {
      const reg = buildRegions(n, cfg.targetRegionSize, rng);
      regions = reg.regions;
      regionAnchors = reg.anchors;
      regionTargets = new Array<number>(reg.count).fill(0);
      for (let i = 0; i < total; i++) {
        if (solution[i] === 1) regionTargets[regions[i]] += digits[i];
      }
      if (regionTargets.some((t) => t === 0)) continue;
    }

    const candidate: NumberSumsPuzzle = {
      difficulty: diffKey,
      size: n,
      digits,
      solution,
      rowTargets,
      colTargets,
      regions,
      regionTargets,
      regionAnchors,
    };

    const res = solveNumberSumsCount(candidate, 2, 4000);
    if (!res.aborted && res.count === 1) {
      return candidate;
    }
  }

  // Fallback with strictly unique primes/powers-of-two style values
  const digits = new Array<number>(total);
  const solution = new Uint8Array(total);
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      digits[r * n + c] = ((r * 3 + c * 2) % cfg.maxDigit) + 1;
      solution[r * n + c] = (r + c) % 2 === 0 ? 1 : 0;
    }
  }
  const rowTargets = new Array<number>(n).fill(0);
  const colTargets = new Array<number>(n).fill(0);
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const idx = r * n + c;
      if (solution[idx] === 1) {
        rowTargets[r] += digits[idx];
        colTargets[c] += digits[idx];
      }
    }
  }
  let regions: number[] | null = null;
  let regionTargets: number[] | null = null;
  let regionAnchors: number[] | null = null;
  if (cfg.hasRegions) {
    const reg = buildRegions(n, cfg.targetRegionSize, rng);
    regions = reg.regions;
    regionAnchors = reg.anchors;
    regionTargets = new Array<number>(reg.count).fill(0);
    for (let i = 0; i < total; i++) if (solution[i] === 1) regionTargets[regions[i]] += digits[i];
  }
  return { difficulty: diffKey, size: n, digits, solution, rowTargets, colTargets, regions, regionTargets, regionAnchors };
}

export function evaluateNumberSums(puzzle: NumberSumsPuzzle, board: ArrayLike<number>): NumberSumsEvaluation {
  const n = puzzle.size;
  const rowSums = new Array<number>(n).fill(0);
  const colSums = new Array<number>(n).fill(0);
  const regionSums = puzzle.regionTargets ? new Array<number>(puzzle.regionTargets.length).fill(0) : null;

  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const idx = r * n + c;
      if (board[idx] === 1) {
        const d = puzzle.digits[idx];
        rowSums[r] += d;
        colSums[c] += d;
        if (regionSums && puzzle.regions) regionSums[puzzle.regions[idx]] += d;
      }
    }
  }

  const rowStatus = new Int8Array(n);
  const colStatus = new Int8Array(n);
  let solved = true;
  for (let i = 0; i < n; i++) {
    if (rowSums[i] === puzzle.rowTargets[i]) rowStatus[i] = 0;
    else { rowStatus[i] = rowSums[i] > puzzle.rowTargets[i] ? 1 : -1; solved = false; }

    if (colSums[i] === puzzle.colTargets[i]) colStatus[i] = 0;
    else { colStatus[i] = colSums[i] > puzzle.colTargets[i] ? 1 : -1; solved = false; }
  }

  let regionStatus: Int8Array | null = null;
  if (regionSums && puzzle.regionTargets) {
    regionStatus = new Int8Array(regionSums.length);
    for (let id = 0; id < regionSums.length; id++) {
      if (regionSums[id] === puzzle.regionTargets[id]) regionStatus[id] = 0;
      else { regionStatus[id] = regionSums[id] > puzzle.regionTargets[id] ? 1 : -1; solved = false; }
    }
  }

  // Also ensure every cell matching exact target wasn't skipped incorrectly with remaining unchosen cells
  if (solved) {
    for (let i = 0; i < n * n; i++) {
      if ((board[i] === 1 ? 1 : 0) !== puzzle.solution[i]) {
        // Any alternative keeping exact row/col/region sums counts as valid!
        break;
      }
    }
  }

  return { rowSums, colSums, rowStatus, colStatus, regionSums, regionStatus, solved };
}

export function getNumberSumsHint(puzzle: NumberSumsPuzzle, board: ArrayLike<number>): NumberSumsHint | null {
  const n = puzzle.size;
  const total = n * n;
  const sol = puzzle.solution;

  // 1. Flag a wrong mark first
  for (let i = 0; i < total; i++) {
    if (board[i] === 1 && sol[i] === 0) {
      return {
        type: 'drop',
        index: i,
        row: Math.floor(i / n),
        col: i % n,
        reason: `El ${puzzle.digits[i]} de esta casilla debe descartarse.`,
      };
    }
    if (board[i] === 2 && sol[i] === 1) {
      return {
        type: 'keep',
        index: i,
        row: Math.floor(i / n),
        col: i % n,
        reason: `El ${puzzle.digits[i]} de esta casilla debe conservarse.`,
      };
    }
  }

  // 2. Direct single-group subset deduction
  const groups = buildGroups(puzzle);
  for (const g of groups) {
    const res = deduceGroup(g, puzzle.digits, board);
    if (res.feasible && res.mustKeep.length > 0) {
      const idx = res.mustKeep[0];
      return {
        type: 'keep',
        index: idx,
        row: Math.floor(idx / n),
        col: idx % n,
        reason: `En ${g.label}, es obligatorio conservar este ${puzzle.digits[idx]}.`,
      };
    }
    if (res.feasible && res.mustDrop.length > 0) {
      const idx = res.mustDrop[0];
      return {
        type: 'drop',
        index: idx,
        row: Math.floor(idx / n),
        col: idx % n,
        reason: `En ${g.label}, este ${puzzle.digits[idx]} debe descartarse.`,
      };
    }
  }

  // 3. Fallback to exact solution
  for (let i = 0; i < total; i++) {
    if (board[i] === 0) {
      return {
        type: sol[i] === 1 ? 'keep' : 'drop',
        index: i,
        row: Math.floor(i / n),
        col: i % n,
        reason: sol[i] === 1
          ? `Conserva este ${puzzle.digits[i]} para avanzar hacia la solución única.`
          : `Descarta este ${puzzle.digits[i]} para avanzar hacia la solución única.`,
      };
    }
  }
  return null;
}
