import { mulberry32 } from './rng';

export type DifficultyKey = 'facil' | 'medio' | 'dificil' | 'experto';
export type CageOp = '=' | '+' | '−' | '×' | '÷';

export interface DifficultyConfig {
  key: DifficultyKey;
  label: string;
  sub: string;
  size: number;
  ops: ReadonlyArray<Exclude<CageOp, '='>>;
  maxCageSize: number;
  minSingles: number;
  maxSingles: number;
  sizeWeights: ReadonlyArray<readonly [number, number]>; // [cageSize, weight]
}

export const DIFFICULTIES: Record<DifficultyKey, DifficultyConfig> = {
  facil: {
    key: 'facil',
    label: 'Fácil',
    sub: '4×4',
    size: 4,
    ops: ['+', '−'],
    maxCageSize: 3,
    minSingles: 1,
    maxSingles: 2,
    sizeWeights: [
      [2, 62],
      [3, 38],
    ],
  },
  medio: {
    key: 'medio',
    label: 'Medio',
    sub: '5×5',
    size: 5,
    ops: ['+', '−', '×'],
    maxCageSize: 3,
    minSingles: 0,
    maxSingles: 1,
    sizeWeights: [
      [2, 56],
      [3, 44],
    ],
  },
  dificil: {
    key: 'dificil',
    label: 'Difícil',
    sub: '6×6',
    size: 6,
    ops: ['+', '−', '×', '÷'],
    maxCageSize: 4,
    minSingles: 0,
    maxSingles: 1,
    sizeWeights: [
      [2, 52],
      [3, 34],
      [4, 14],
    ],
  },
  experto: {
    key: 'experto',
    label: 'Experto',
    sub: '7×7',
    size: 7,
    ops: ['+', '−', '×', '÷'],
    maxCageSize: 4,
    minSingles: 0,
    maxSingles: 0,
    sizeWeights: [
      [2, 60],
      [3, 28],
      [4, 12],
    ],
  },
};

export const DIFF_ORDER: DifficultyKey[] = ['facil', 'medio', 'dificil', 'experto'];

export const MAX_PRODUCT = 360;

export interface CalcudokuCage {
  id: number;
  cells: number[]; // row-major sorted cell indices; cells[0] holds corner clue
  op: CageOp;
  target: number;
  color: number; // 0..3 editorial tint index (graph-colored)
  tuples: Uint8Array; // flat list of valid value tuples, length = tupleCount * cells.length
  tupleCount: number;
}

export interface CalcudokuPuzzle {
  difficulty: DifficultyKey;
  size: number;
  cages: CalcudokuCage[];
  cellToCage: Int16Array;
  solution: Uint8Array; // 1..size
}

export interface CalcudokuEvaluation {
  conflicts: Uint8Array; // 1 if duplicate in row or column
  cageStatus: Int8Array; // 0 = incomplete/ok, 1 = satisfied, 2 = violated/unreachable
  filledCount: number;
  satisfiedCages: number;
  violatedCages: number;
  errorCount: number;
  digitCounts: Uint8Array; // length size + 1
  solved: boolean;
}

export interface CalcudokuHint {
  type: 'fix' | 'fill';
  index: number;
  row: number;
  col: number;
  value: number;
  reason: string;
}

export interface CalcudokuCountResult {
  count: number;
  aborted: boolean;
  altSolution?: Uint8Array;
}

const ORTHO: ReadonlyArray<readonly [number, number]> = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
];

export function formatCageClue(cage: Pick<CalcudokuCage, 'op' | 'target'>): string {
  return cage.op === '=' ? String(cage.target) : `${cage.target}${cage.op}`;
}

function shuffleInPlace<T>(arr: T[], rng: () => number): void {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
}

function weightedPick<T>(items: ReadonlyArray<readonly [T, number]>, rng: () => number): T {
  let total = 0;
  for (let i = 0; i < items.length; i++) total += items[i][1];
  let r = rng() * total;
  for (let i = 0; i < items.length; i++) {
    r -= items[i][1];
    if (r <= 0) return items[i][0];
  }
  return items[items.length - 1][0];
}

function popcount16(x: number): number {
  let c = 0;
  let v = x;
  while (v !== 0) {
    v &= v - 1;
    c++;
  }
  return c;
}

function bitToDigit(bit: number): number {
  return 31 - Math.clz32(bit);
}

function getNeighbors(idx: number, size: number): number[] {
  const r = Math.floor(idx / size);
  const c = idx % size;
  const out: number[] = [];
  for (let k = 0; k < 4; k++) {
    const nr = r + ORTHO[k][0];
    const nc = c + ORTHO[k][1];
    if (nr >= 0 && nr < size && nc >= 0 && nc < size) {
      out.push(nr * size + nc);
    }
  }
  return out;
}

export function isContiguous(cells: readonly number[], size: number): boolean {
  if (cells.length <= 1) return true;
  const set = new Set<number>(cells);
  const visited = new Set<number>();
  const stack = [cells[0]];
  visited.add(cells[0]);
  while (stack.length > 0) {
    const cur = stack.pop()!;
    const r = Math.floor(cur / size);
    const c = cur % size;
    for (let k = 0; k < 4; k++) {
      const nr = r + ORTHO[k][0];
      const nc = c + ORTHO[k][1];
      if (nr < 0 || nr >= size || nc < 0 || nc >= size) continue;
      const ni = nr * size + nc;
      if (set.has(ni) && !visited.has(ni)) {
        visited.add(ni);
        stack.push(ni);
      }
    }
  }
  return visited.size === cells.length;
}

function areAdjacentSets(a: readonly number[], b: readonly number[], size: number): boolean {
  const bSet = new Set<number>(b);
  for (let i = 0; i < a.length; i++) {
    const r = Math.floor(a[i] / size);
    const c = a[i] % size;
    for (let k = 0; k < 4; k++) {
      const nr = r + ORTHO[k][0];
      const nc = c + ORTHO[k][1];
      if (nr >= 0 && nr < size && nc >= 0 && nc < size && bSet.has(nr * size + nc)) {
        return true;
      }
    }
  }
  return false;
}

function generateLatinSquare(size: number, rng: () => number): Uint8Array {
  const area = size * size;
  const grid = new Uint8Array(area);
  const rowUsed = new Uint16Array(size);
  const colUsed = new Uint16Array(size);

  for (let attempt = 0; attempt < 24; attempt++) {
    grid.fill(0);
    rowUsed.fill(0);
    colUsed.fill(0);
    let steps = 0;
    const maxSteps = 1800;

    const fill = (pos: number): boolean => {
      if (pos === area) return true;
      if (++steps > maxSteps) return false;
      const r = Math.floor(pos / size);
      const c = pos % size;
      const avail: number[] = [];
      const used = rowUsed[r] | colUsed[c];
      for (let d = 1; d <= size; d++) {
        if ((used & (1 << d)) === 0) avail.push(d);
      }
      if (avail.length === 0) return false;
      shuffleInPlace(avail, rng);
      for (let i = 0; i < avail.length; i++) {
        const d = avail[i];
        const bit = 1 << d;
        grid[pos] = d;
        rowUsed[r] |= bit;
        colUsed[c] |= bit;
        if (fill(pos + 1)) return true;
        grid[pos] = 0;
        rowUsed[r] &= ~bit;
        colUsed[c] &= ~bit;
      }
      return false;
    };

    if (fill(0)) return grid;
  }

  // Fallback: shuffled cyclic Latin square
  const symbols = Array.from({ length: size }, (_, i) => i + 1);
  const rows = Array.from({ length: size }, (_, i) => i);
  const cols = Array.from({ length: size }, (_, i) => i);
  shuffleInPlace(symbols, rng);
  shuffleInPlace(rows, rng);
  shuffleInPlace(cols, rng);
  const transpose = rng() < 0.5;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const rr = transpose ? c : r;
      const cc = transpose ? r : c;
      grid[r * size + c] = symbols[(rows[rr] + cols[cc]) % size];
    }
  }
  return grid;
}

function partitionCages(cfg: DifficultyConfig, rng: () => number): number[][] {
  const size = cfg.size;
  const area = size * size;
  const targetSingles =
    cfg.minSingles === cfg.maxSingles
      ? cfg.minSingles
      : cfg.minSingles + Math.floor(rng() * (cfg.maxSingles - cfg.minSingles + 1));

  for (let attempt = 0; attempt < 40; attempt++) {
    const owner = new Int16Array(area).fill(-1);
    const cages: number[][] = [];

    // Optionally pre-seed spread-out single-cell cages
    if (targetSingles > 0) {
      const indices = Array.from({ length: area }, (_, i) => i);
      shuffleInPlace(indices, rng);
      for (const idx of indices) {
        if (cages.length >= targetSingles) break;
        const nbs = getNeighbors(idx, size);
        // Avoid placing two singles adjacent so remaining layout stays easy to merge
        if (nbs.some((nb) => owner[nb] !== -1)) continue;
        const cid = cages.length;
        cages.push([idx]);
        owner[idx] = cid;
      }
    }

    const order = Array.from({ length: area }, (_, i) => i);
    shuffleInPlace(order, rng);

    for (const start of order) {
      if (owner[start] !== -1) continue;
      const targetLen = weightedPick(cfg.sizeWeights, rng);
      const cid = cages.length;
      const cells = [start];
      owner[start] = cid;

      while (cells.length < targetLen) {
        const frontier: number[] = [];
        for (let i = 0; i < cells.length; i++) {
          const nbs = getNeighbors(cells[i], size);
          for (let j = 0; j < nbs.length; j++) {
            const nb = nbs[j];
            if (owner[nb] === -1 && !frontier.includes(nb)) {
              frontier.push(nb);
            }
          }
        }
        if (frontier.length === 0) break;
        const pick = frontier[Math.floor(rng() * frontier.length)];
        cells.push(pick);
        owner[pick] = cid;
      }
      cages.push(cells);
    }

    // Repair excess orphan 1-cell cages
    let repaired = true;
    let safety = 0;
    while (safety++ < 60) {
      const singles: number[] = [];
      for (let cid = 0; cid < cages.length; cid++) {
        if (cages[cid].length === 1) singles.push(cid);
      }
      if (singles.length <= cfg.maxSingles) break;

      const orphanCid = singles[singles.length - 1];
      const orphanCell = cages[orphanCid][0];
      const nbs = getNeighbors(orphanCell, size);
      shuffleInPlace(nbs, rng);

      // 1) Merge into an adjacent cage with length < maxCageSize (prefer smallest)
      let bestCid = -1;
      let bestLen = cfg.maxCageSize;
      for (const nb of nbs) {
        const nbCid = owner[nb];
        if (nbCid === orphanCid) continue;
        const nbLen = cages[nbCid].length;
        if (nbLen < bestLen) {
          bestLen = nbLen;
          bestCid = nbCid;
        }
      }
      if (bestCid !== -1) {
        cages[bestCid].push(orphanCell);
        owner[orphanCell] = bestCid;
        cages[orphanCid] = [];
        continue;
      }

      // 2) Steal one boundary cell from an adjacent cage of size >= 3 keeping it contiguous
      let stolen = false;
      for (const nb of nbs) {
        const nbCid = owner[nb];
        if (nbCid === orphanCid || cages[nbCid].length < 3) continue;
        const remaining = cages[nbCid].filter((x) => x !== nb);
        if (!isContiguous(remaining, size)) continue;
        cages[nbCid] = remaining;
        cages[orphanCid] = [orphanCell, nb];
        owner[nb] = orphanCid;
        stolen = true;
        break;
      }
      if (!stolen) {
        repaired = false;
        break;
      }
    }

    if (!repaired) continue;

    const finalCages = cages.filter((c) => c.length > 0);
    let singleCount = 0;
    let ok = true;
    for (const c of finalCages) {
      if (c.length === 1) singleCount++;
      if (c.length > cfg.maxCageSize || !isContiguous(c, size)) {
        ok = false;
        break;
      }
    }
    if (!ok || singleCount < cfg.minSingles || singleCount > cfg.maxSingles) {
      continue;
    }

    for (const c of finalCages) c.sort((a, b) => a - b);
    finalCages.sort((a, b) => a[0] - b[0]);
    return finalCages;
  }

  // Deterministic safe domino fallback (always contiguous, 0 or allowed singles)
  const fallback: number[][] = [];
  const used = new Uint8Array(area);
  for (let i = 0; i < area; i++) {
    if (used[i]) continue;
    const r = Math.floor(i / size);
    const c = i % size;
    if (c + 1 < size && !used[i + 1]) {
      used[i] = used[i + 1] = 1;
      fallback.push([i, i + 1]);
    } else if (r + 1 < size && !used[i + size]) {
      used[i] = used[i + size] = 1;
      fallback.push([i, i + size]);
    } else {
      // Attach to previous cage of size < maxCageSize if possible
      const last = fallback[fallback.length - 1];
      if (last && cfg.maxSingles === 0 && last.length < cfg.maxCageSize && areAdjacentSets([i], last, size)) {
        last.push(i);
        last.sort((a, b) => a - b);
        used[i] = 1;
      } else {
        used[i] = 1;
        fallback.push([i]);
      }
    }
  }
  return fallback;
}

function evalOpOnValues(op: CageOp, vals: readonly number[]): number | null {
  if (vals.length === 0) return null;
  if (op === '=') {
    return vals.length === 1 ? vals[0] : null;
  }
  if (op === '+') {
    let s = 0;
    for (let i = 0; i < vals.length; i++) s += vals[i];
    return s;
  }
  if (op === '×') {
    let p = 1;
    for (let i = 0; i < vals.length; i++) {
      p *= vals[i];
      if (p > MAX_PRODUCT) return null;
    }
    return p;
  }
  if (op === '−') {
    if (vals.length !== 2) return null;
    return Math.abs(vals[0] - vals[1]);
  }
  if (op === '÷') {
    if (vals.length !== 2) return null;
    const hi = Math.max(vals[0], vals[1]);
    const lo = Math.min(vals[0], vals[1]);
    if (lo <= 0 || hi % lo !== 0 || hi / lo <= 1) return null;
    return hi / lo;
  }
  return null;
}

function getCandidateOps(
  vals: readonly number[],
  allowedOps: ReadonlyArray<Exclude<CageOp, '='>>
): Array<{ op: CageOp; target: number }> {
  if (vals.length === 1) {
    return [{ op: '=', target: vals[0] }];
  }
  const out: Array<{ op: CageOp; target: number }> = [];
  for (let i = 0; i < allowedOps.length; i++) {
    const op = allowedOps[i];
    const t = evalOpOnValues(op, vals);
    if (t !== null) {
      out.push({ op, target: t });
    }
  }
  return out;
}

function pickOpForCage(
  vals: readonly number[],
  cfg: DifficultyConfig,
  rng: () => number
): { op: CageOp; target: number } {
  const cands = getCandidateOps(vals, cfg.ops);
  if (cands.length === 1) return cands[0];

  const weights: Array<readonly [{ op: CageOp; target: number }, number]> = cands.map((cand) => {
    if (cfg.key === 'facil') {
      return [cand, cand.op === '−' ? 45 : 55];
    }
    if (vals.length === 2) {
      if (cand.op === '÷') return [cand, 42];
      if (cand.op === '−') return [cand, 34];
      if (cand.op === '×') return [cand, 28];
      return [cand, 16];
    }
    // 3–4 cell cages
    return [cand, cand.op === '×' ? 56 : 44];
  });
  return weightedPick(weights, rng);
}

export function computeCageTuples(
  size: number,
  cells: readonly number[],
  op: CageOp,
  target: number
): { tuples: Uint8Array; tupleCount: number } {
  const k = cells.length;
  if (k === 1) {
    if (op === '=' && target >= 1 && target <= size) {
      return { tuples: new Uint8Array([target]), tupleCount: 1 };
    }
    return { tuples: new Uint8Array(0), tupleCount: 0 };
  }

  const rows = cells.map((i) => Math.floor(i / size));
  const cols = cells.map((i) => i % size);
  const sameLineMask = new Int32Array(k);
  for (let p = 0; p < k; p++) {
    let m = 0;
    for (let q = 0; q < p; q++) {
      if (rows[p] === rows[q] || cols[p] === cols[q]) {
        m |= 1 << q;
      }
    }
    sameLineMask[p] = m;
  }

  const out: number[] = [];

  if (k === 2 && (op === '−' || op === '÷')) {
    const mustDiffer = sameLineMask[1] !== 0;
    for (let a = 1; a <= size; a++) {
      if (op === '−') {
        const hi = a + target;
        if (hi <= size && (!mustDiffer || hi !== a)) {
          out.push(a, hi);
        }
        const lo = a - target;
        if (lo >= 1 && target !== 0 && (!mustDiffer || lo !== a)) {
          out.push(a, lo);
        }
      } else {
        if (target > 1) {
          const prod = a * target;
          if (prod <= size) {
            out.push(a, prod);
            out.push(prod, a);
          }
        }
      }
    }
    return { tuples: new Uint8Array(out), tupleCount: out.length / 2 };
  }

  const cur = new Uint8Array(k);

  if (op === '+') {
    const dfsAdd = (pos: number, sum: number): void => {
      const rem = k - pos;
      if (sum + rem > target || sum + rem * size < target) return;
      if (pos === k) {
        if (sum === target) {
          for (let i = 0; i < k; i++) out.push(cur[i]);
        }
        return;
      }
      const conflict = sameLineMask[pos];
      for (let d = 1; d <= size; d++) {
        let ok = true;
        if (conflict !== 0) {
          for (let q = 0; q < pos; q++) {
            if (((conflict >> q) & 1) !== 0 && cur[q] === d) {
              ok = false;
              break;
            }
          }
        }
        if (!ok) continue;
        cur[pos] = d;
        dfsAdd(pos + 1, sum + d);
      }
    };
    dfsAdd(0, 0);
  } else if (op === '×') {
    if (target < 1 || target > MAX_PRODUCT) {
      return { tuples: new Uint8Array(0), tupleCount: 0 };
    }
    const maxPow = [1, size, size * size, size * size * size, size * size * size * size];
    const dfsMul = (pos: number, prod: number): void => {
      const rem = k - pos;
      if (target % prod !== 0) return;
      if (target / prod > maxPow[rem]) return;
      if (pos === k) {
        if (prod === target) {
          for (let i = 0; i < k; i++) out.push(cur[i]);
        }
        return;
      }
      const conflict = sameLineMask[pos];
      for (let d = 1; d <= size; d++) {
        if (target % (prod * d) !== 0) continue;
        let ok = true;
        if (conflict !== 0) {
          for (let q = 0; q < pos; q++) {
            if (((conflict >> q) & 1) !== 0 && cur[q] === d) {
              ok = false;
              break;
            }
          }
        }
        if (!ok) continue;
        cur[pos] = d;
        dfsMul(pos + 1, prod * d);
      }
    };
    dfsMul(0, 1);
  }

  return { tuples: new Uint8Array(out), tupleCount: out.length / k };
}

function buildCage(
  id: number,
  cells: number[],
  op: CageOp,
  target: number,
  size: number,
  color = 0
): CalcudokuCage {
  const sorted = cells.slice().sort((a, b) => a - b);
  const { tuples, tupleCount } = computeCageTuples(size, sorted, op, target);
  return { id, cells: sorted, op, target, color, tuples, tupleCount };
}

function assignCageColors(size: number, cages: CalcudokuCage[]): void {
  const n = cages.length;
  const adj: number[][] = Array.from({ length: n }, () => []);
  const owner = new Int16Array(size * size).fill(-1);
  for (let i = 0; i < n; i++) {
    for (const cell of cages[i].cells) owner[cell] = i;
  }
  const seen = Array.from({ length: n }, () => new Set<number>());
  for (let i = 0; i < n; i++) {
    for (const cell of cages[i].cells) {
      const r = Math.floor(cell / size);
      const c = cell % size;
      for (let k = 0; k < 4; k++) {
        const nr = r + ORTHO[k][0];
        const nc = c + ORTHO[k][1];
        if (nr < 0 || nr >= size || nc < 0 || nc >= size) continue;
        const nb = owner[nr * size + nc];
        if (nb !== i && !seen[i].has(nb)) {
          seen[i].add(nb);
          adj[i].push(nb);
        }
      }
    }
  }

  // DSATUR greedy 4-coloring
  const colors = new Int8Array(n).fill(-1);
  for (let step = 0; step < n; step++) {
    let best = -1;
    let bestSat = -1;
    let bestDeg = -1;
    for (let i = 0; i < n; i++) {
      if (colors[i] !== -1) continue;
      let usedMask = 0;
      for (const nb of adj[i]) {
        if (colors[nb] !== -1) usedMask |= 1 << colors[nb];
      }
      const sat = popcount16(usedMask);
      const deg = adj[i].length;
      if (sat > bestSat || (sat === bestSat && deg > bestDeg)) {
        best = i;
        bestSat = sat;
        bestDeg = deg;
      }
    }
    const counts = [0, 0, 0, 0];
    let usedMask = 0;
    for (const nb of adj[best]) {
      if (colors[nb] !== -1) {
        usedMask |= 1 << colors[nb];
        counts[colors[nb]]++;
      }
    }
    let chosen = -1;
    for (let col = 0; col < 4; col++) {
      if ((usedMask & (1 << col)) === 0) {
        chosen = col;
        break;
      }
    }
    if (chosen === -1) {
      chosen = 0;
      for (let col = 1; col < 4; col++) {
        if (counts[col] < counts[chosen]) chosen = col;
      }
    }
    colors[best] = chosen;
    cages[best].color = chosen;
  }
}

function buildCellToCage(size: number, cages: readonly CalcudokuCage[]): Int16Array {
  const map = new Int16Array(size * size).fill(-1);
  for (let i = 0; i < cages.length; i++) {
    for (const cell of cages[i].cells) map[cell] = i;
  }
  return map;
}

function solveInternal(
  size: number,
  cages: readonly CalcudokuCage[],
  maxSolutions: number,
  maxNodes: number,
  avoidSol?: Uint8Array
): CalcudokuCountResult {
  const area = size * size;
  const allMask = ((1 << size) - 1) << 1;
  const rowOf = new Uint8Array(area);
  const colOf = new Uint8Array(area);
  for (let i = 0; i < area; i++) {
    rowOf[i] = Math.floor(i / size);
    colOf[i] = i % size;
  }
  const cellToCage = buildCellToCage(size, cages);
  const supported = new Uint16Array(8);

  let count = 0;
  let nodes = 0;
  let aborted = false;
  let altSolution: Uint8Array | undefined;

  const isSameAsAvoid = (arr: Uint8Array): boolean => {
    if (!avoidSol) return false;
    for (let i = 0; i < area; i++) {
      if (arr[i] !== avoidSol[i]) return false;
    }
    return true;
  };

  const assignCell = (
    idx: number,
    d: number,
    domains: Uint16Array,
    assigned: Uint8Array,
    rowUsed: Uint16Array,
    colUsed: Uint16Array,
    state: { unassigned: number }
  ): boolean => {
    const bit = 1 << d;
    if ((domains[idx] & bit) === 0) return false;
    if (assigned[idx] !== 0) return assigned[idx] === d;
    const r = rowOf[idx];
    const c = colOf[idx];
    if ((rowUsed[r] & bit) !== 0 || (colUsed[c] & bit) !== 0) return false;
    assigned[idx] = d;
    domains[idx] = bit;
    rowUsed[r] |= bit;
    colUsed[c] |= bit;
    state.unassigned--;
    return true;
  };

  const propagate = (
    domains: Uint16Array,
    assigned: Uint8Array,
    rowUsed: Uint16Array,
    colUsed: Uint16Array,
    state: { unassigned: number }
  ): boolean => {
    let changed = true;
    while (changed) {
      changed = false;

      // 1) Row/Col elimination & naked singles
      for (let i = 0; i < area; i++) {
        if (assigned[i] !== 0) continue;
        const next = domains[i] & ~(rowUsed[rowOf[i]] | colUsed[colOf[i]]);
        if (next === 0) return false;
        if (next !== domains[i]) {
          domains[i] = next;
          changed = true;
        }
        if ((next & (next - 1)) === 0) {
          if (!assignCell(i, bitToDigit(next), domains, assigned, rowUsed, colUsed, state)) {
            return false;
          }
          changed = true;
        }
      }

      // 2) Cage arc-consistency tuple pruning
      for (let ci = 0; ci < cages.length; ci++) {
        const cage = cages[ci];
        const cells = cage.cells;
        const k = cells.length;
        const tuples = cage.tuples;
        const tCount = cage.tupleCount;
        if (tCount === 0) return false;

        let allAssigned = true;
        for (let p = 0; p < k; p++) {
          if (assigned[cells[p]] === 0) {
            allAssigned = false;
            break;
          }
        }
        if (allAssigned) {
          // Verify quickly against tuples
          let match = false;
          for (let ti = 0; ti < tCount; ti++) {
            const base = ti * k;
            let ok = true;
            for (let p = 0; p < k; p++) {
              if (tuples[base + p] !== assigned[cells[p]]) {
                ok = false;
                break;
              }
            }
            if (ok) {
              match = true;
              break;
            }
          }
          if (!match) return false;
          continue;
        }

        for (let p = 0; p < k; p++) supported[p] = 0;
        let found = false;
        let allSupported = false;

        for (let ti = 0; ti < tCount; ti++) {
          const base = ti * k;
          let ok = true;
          for (let p = 0; p < k; p++) {
            if ((domains[cells[p]] & (1 << tuples[base + p])) === 0) {
              ok = false;
              break;
            }
          }
          if (ok) {
            found = true;
            let full = true;
            for (let p = 0; p < k; p++) {
              const nextSup = supported[p] | (1 << tuples[base + p]);
              supported[p] = nextSup;
              if (nextSup !== domains[cells[p]]) full = false;
            }
            if (full) {
              allSupported = true;
              break;
            }
          }
        }

        if (!found) return false;
        if (!allSupported) {
          for (let p = 0; p < k; p++) {
            const cell = cells[p];
            const next = domains[cell] & supported[p];
            if (next === 0) return false;
            if (next !== domains[cell]) {
              domains[cell] = next;
              changed = true;
              if ((next & (next - 1)) === 0 && assigned[cell] === 0) {
                if (!assignCell(cell, bitToDigit(next), domains, assigned, rowUsed, colUsed, state)) {
                  return false;
                }
              }
            }
          }
        }
      }

      if (changed) continue;

      // 3) Hidden singles in rows & columns
      for (let r = 0; r < size; r++) {
        let any = 0;
        let multi = 0;
        const rowBase = r * size;
        for (let c = 0; c < size; c++) {
          const m = domains[rowBase + c];
          multi |= any & m;
          any |= m;
        }
        if (any !== allMask) return false;
        let singles = any & ~multi & ~rowUsed[r];
        while (singles !== 0) {
          const bit = singles & -singles;
          singles ^= bit;
          const d = bitToDigit(bit);
          for (let c = 0; c < size; c++) {
            const idx = rowBase + c;
            if ((domains[idx] & bit) !== 0) {
              if (!assignCell(idx, d, domains, assigned, rowUsed, colUsed, state)) return false;
              changed = true;
              break;
            }
          }
        }
      }

      for (let c = 0; c < size; c++) {
        let any = 0;
        let multi = 0;
        for (let r = 0; r < size; r++) {
          const m = domains[r * size + c];
          multi |= any & m;
          any |= m;
        }
        if (any !== allMask) return false;
        let singles = any & ~multi & ~colUsed[c];
        while (singles !== 0) {
          const bit = singles & -singles;
          singles ^= bit;
          const d = bitToDigit(bit);
          for (let r = 0; r < size; r++) {
            const idx = r * size + c;
            if ((domains[idx] & bit) !== 0) {
              if (!assignCell(idx, d, domains, assigned, rowUsed, colUsed, state)) return false;
              changed = true;
              break;
            }
          }
        }
      }
    }
    return true;
  };

  const dfs = (
    domains: Uint16Array,
    assigned: Uint8Array,
    rowUsed: Uint16Array,
    colUsed: Uint16Array,
    unassignedInit: number
  ): void => {
    if (aborted || count >= maxSolutions) return;
    if (++nodes > maxNodes) {
      aborted = true;
      return;
    }

    const state = { unassigned: unassignedInit };
    if (!propagate(domains, assigned, rowUsed, colUsed, state)) return;
    if (state.unassigned === 0) {
      count++;
      if (avoidSol && !isSameAsAvoid(assigned)) {
        altSolution = assigned.slice();
      } else if (!avoidSol && count === 2) {
        altSolution = assigned.slice();
      }
      return;
    }

    // MRV selection; tie-break by smallest cage tuple density
    let best = -1;
    let bestPop = size + 1;
    let bestCageScore = Infinity;
    for (let i = 0; i < area; i++) {
      if (assigned[i] !== 0) continue;
      const p = popcount16(domains[i]);
      const cid = cellToCage[i];
      const cage = cages[cid];
      const score = cage.tupleCount / cage.cells.length;
      if (p < bestPop || (p === bestPop && score < bestCageScore)) {
        best = i;
        bestPop = p;
        bestCageScore = score;
      }
    }

    const mask = domains[best];
    const order: number[] = [];
    const avoidVal = avoidSol ? avoidSol[best] : 0;
    for (let d = 1; d <= size; d++) {
      if ((mask & (1 << d)) !== 0 && d !== avoidVal) order.push(d);
    }
    if (avoidVal !== 0 && (mask & (1 << avoidVal)) !== 0) {
      order.push(avoidVal);
    }

    for (let i = 0; i < order.length; i++) {
      if (aborted || count >= maxSolutions) return;
      const nextDom = domains.slice();
      const nextAssigned = assigned.slice();
      const nextRow = rowUsed.slice();
      const nextCol = colUsed.slice();
      const nextState = { unassigned: state.unassigned };
      if (!assignCell(best, order[i], nextDom, nextAssigned, nextRow, nextCol, nextState)) {
        continue;
      }
      dfs(nextDom, nextAssigned, nextRow, nextCol, nextState.unassigned);
    }
  };

  const domains = new Uint16Array(area).fill(allMask);
  const assigned = new Uint8Array(area);
  const rowUsed = new Uint16Array(size);
  const colUsed = new Uint16Array(size);
  dfs(domains, assigned, rowUsed, colUsed, area);

  return { count, aborted, altSolution };
}

export function countCalcudokuSolutions(
  puzzle: CalcudokuPuzzle,
  maxSolutions = 2,
  maxNodes = 25000
): CalcudokuCountResult {
  return solveInternal(puzzle.size, puzzle.cages, maxSolutions, maxNodes);
}

function splitFourCellCage(cells: readonly number[], size: number, rng: () => number): [number[], number[]] | null {
  if (cells.length !== 4) return null;
  const splits: Array<[number[], number[]]> = [];
  for (let b = 1; b < 4; b++) {
    const g1 = [cells[0], cells[b]];
    const g2 = cells.filter((_, idx) => idx !== 0 && idx !== b);
    if (isContiguous(g1, size) && isContiguous(g2, size)) {
      splits.push([g1, g2]);
    }
  }
  if (splits.length === 0) return null;
  return splits[Math.floor(rng() * splits.length)];
}

function resplitPair(
  c1: readonly number[],
  c2: readonly number[],
  maxCageSize: number,
  size: number,
  rng: () => number
): [number[], number[]] | null {
  const combined = [...c1, ...c2];
  const total = combined.length;
  if (total < 4) return null;
  const oldKey = [...c1].sort((a, b) => a - b).join(',');

  for (let tries = 0; tries < 24; tries++) {
    const start = combined[Math.floor(rng() * total)];
    const targetLen =
      total === 4 ? 2 : Math.max(2, Math.min(maxCageSize, total - maxCageSize + Math.floor(rng() * (2 * maxCageSize - total + 1))));
    const g1 = [start];
    const inG1 = new Set<number>(g1);
    while (g1.length < targetLen) {
      const frontier: number[] = [];
      for (const x of g1) {
        const nbs = getNeighbors(x, size);
        for (const nb of nbs) {
          if (!inG1.has(nb) && combined.includes(nb) && !frontier.includes(nb)) {
            frontier.push(nb);
          }
        }
      }
      if (frontier.length === 0) break;
      const pick = frontier[Math.floor(rng() * frontier.length)];
      g1.push(pick);
      inG1.add(pick);
    }
    if (g1.length < 2 || total - g1.length < 2 || g1.length > maxCageSize || total - g1.length > maxCageSize) {
      continue;
    }
    const g2 = combined.filter((x) => !inG1.has(x));
    if (!isContiguous(g2, size)) continue;
    g1.sort((a, b) => a - b);
    g2.sort((a, b) => a - b);
    const k1 = g1.join(',');
    const k2 = g2.join(',');
    if (k1 === oldKey || k2 === oldKey) continue;
    return [g1, g2];
  }
  return null;
}

function chooseOpKillingAlt(
  cells: readonly number[],
  sol: Uint8Array,
  alt: Uint8Array | undefined,
  cfg: DifficultyConfig,
  rng: () => number
): { op: CageOp; target: number } {
  const solVals = cells.map((i) => sol[i]);
  if (alt) {
    const altVals = cells.map((i) => alt[i]);
    const cands = getCandidateOps(solVals, cfg.ops);
    const killers = cands.filter((c) => evalOpOnValues(c.op, altVals) !== c.target);
    if (killers.length > 0) {
      return killers[Math.floor(rng() * killers.length)];
    }
  }
  return pickOpForCage(solVals, cfg, rng);
}

function tryRefineToUnique(
  cages: CalcudokuCage[],
  sol: Uint8Array,
  cfg: DifficultyConfig,
  rng: () => number,
  initialAlt: Uint8Array | undefined,
  maxSteps: number,
  maxNodes: number
): CalcudokuCage[] | null {
  const size = cfg.size;
  let current = cages.slice();
  let alt = initialAlt;

  for (let step = 0; step < maxSteps; step++) {
    const diffSet = new Set<number>();
    if (alt) {
      for (let i = 0; i < sol.length; i++) {
        if (sol[i] !== alt[i]) diffSet.add(i);
      }
    }

    const diffCageIdx: number[] = [];
    for (let i = 0; i < current.length; i++) {
      if (diffSet.size === 0 || current[i].cells.some((c) => diffSet.has(c))) {
        diffCageIdx.push(i);
      }
    }
    shuffleInPlace(diffCageIdx, rng);

    let modified = false;

    // Strategy A: Operator swap on a cage touching diffCells that eliminates altSol
    if (alt) {
      for (const ci of diffCageIdx) {
        const cage = current[ci];
        if (cage.cells.length < 2) continue;
        const solVals = cage.cells.map((i) => sol[i]);
        const altVals = cage.cells.map((i) => alt![i]);
        const cands = getCandidateOps(solVals, cfg.ops);
        const killers = cands.filter(
          (c) => c.op !== cage.op && evalOpOnValues(c.op, altVals) !== c.target
        );
        if (killers.length > 0) {
          const picked = killers[Math.floor(rng() * killers.length)];
          current[ci] = buildCage(ci, cage.cells, picked.op, picked.target, size);
          modified = true;
          break;
        }
      }
    }

    // Strategy B: Split a 4-cell diff cage into two 2-cell cages (never creates singletons)
    if (!modified) {
      for (const ci of diffCageIdx) {
        const cage = current[ci];
        if (cage.cells.length !== 4) continue;
        const sp = splitFourCellCage(cage.cells, size, rng);
        if (!sp) continue;
        const [g1, g2] = sp;
        const o1 = chooseOpKillingAlt(g1, sol, alt, cfg, rng);
        const o2 = chooseOpKillingAlt(g2, sol, alt, cfg, rng);
        const next = current.slice();
        next.splice(
          ci,
          1,
          buildCage(0, g1, o1.op, o1.target, size),
          buildCage(0, g2, o2.op, o2.target, size)
        );
        current = next;
        modified = true;
        break;
      }
    }

    // Strategy C: Merge a diff cage with an adjacent cage (prefer non-pure-diff neighbor) and re-split
    if (!modified) {
      const owner = buildCellToCage(size, current);
      for (const ci of diffCageIdx) {
        const c1 = current[ci];
        if (c1.cells.length < 2) continue;
        const neighborIds = new Set<number>();
        for (const cell of c1.cells) {
          for (const nb of getNeighbors(cell, size)) {
            const nc = owner[nb];
            if (nc !== ci && current[nc].cells.length >= 2) neighborIds.add(nc);
          }
        }
        const nbs = Array.from(neighborIds);
        shuffleInPlace(nbs, rng);
        // Prefer neighbors that contain a cell NOT in diffSet (breaks 2x2 intercalates)
        nbs.sort((a, b) => {
          const aOut = current[a].cells.some((x) => !diffSet.has(x)) ? 0 : 1;
          const bOut = current[b].cells.some((x) => !diffSet.has(x)) ? 0 : 1;
          return aOut - bOut;
        });

        for (const nci of nbs) {
          const c2 = current[nci];
          const resplit = resplitPair(c1.cells, c2.cells, cfg.maxCageSize, size, rng);
          if (!resplit) continue;
          const [g1, g2] = resplit;
          const o1 = chooseOpKillingAlt(g1, sol, alt, cfg, rng);
          const o2 = chooseOpKillingAlt(g2, sol, alt, cfg, rng);
          const next = current.slice();
          next[ci] = buildCage(ci, g1, o1.op, o1.target, size);
          next[nci] = buildCage(nci, g2, o2.op, o2.target, size);
          current = next;
          modified = true;
          break;
        }
        if (modified) break;
      }
    }

    // Strategy D: Peel one single-cell given only if allowed by difficulty maxSingles
    if (!modified && cfg.maxSingles > 0) {
      const singleCount = current.filter((c) => c.cells.length === 1).length;
      if (singleCount < cfg.maxSingles) {
        for (const ci of diffCageIdx) {
          const cage = current[ci];
          if (cage.cells.length < 3) continue;
          const cellCandidates = cage.cells.filter((x) => diffSet.has(x));
          for (const peel of cellCandidates) {
            const rem = cage.cells.filter((x) => x !== peel);
            if (!isContiguous(rem, size)) continue;
            const oRem = chooseOpKillingAlt(rem, sol, alt, cfg, rng);
            const next = current.slice();
            next.splice(
              ci,
              1,
              buildCage(0, [peel], '=', sol[peel], size),
              buildCage(0, rem, oRem.op, oRem.target, size)
            );
            current = next;
            modified = true;
            break;
          }
          if (modified) break;
        }
      }
    }

    if (!modified) return null;

    const res = solveInternal(size, current, 2, maxNodes, sol);
    if (!res.aborted && res.count === 1) {
      return current;
    }
    if (res.aborted || res.count === 0) {
      return null;
    }
    alt = res.altSolution;
  }

  return null;
}

export function generateCalcudokuPuzzle(seed: number, difficulty: DifficultyKey): CalcudokuPuzzle {
  const cfg = DIFFICULTIES[difficulty];
  const size = cfg.size;
  const rng = mulberry32(seed >>> 0);
  const maxNodes = size >= 7 ? 12000 : 18000;

  let sol = generateLatinSquare(size, rng);

  for (let attempt = 0; attempt < 220; attempt++) {
    if (attempt > 0 && attempt % 4 === 0) {
      sol = generateLatinSquare(size, rng);
    }

    const rawCages = partitionCages(cfg, rng);
    const cages: CalcudokuCage[] = rawCages.map((cells, idx) => {
      const vals = cells.map((i) => sol[i]);
      const { op, target } = pickOpForCage(vals, cfg, rng);
      return buildCage(idx, cells, op, target, size);
    });

    const check = solveInternal(size, cages, 2, maxNodes, sol);
    if (!check.aborted && check.count === 1) {
      return finalizePuzzle(difficulty, size, cages, sol);
    }

    if (!check.aborted && check.count >= 2) {
      const refined = tryRefineToUnique(
        cages,
        sol,
        cfg,
        rng,
        check.altSolution,
        size >= 7 ? 10 : 14,
        maxNodes
      );
      if (refined) {
        return finalizePuzzle(difficulty, size, refined, sol);
      }
    }
  }

  // Deterministic guaranteed-unique fallback: retry with tighter 2-cell pairs
  const tightCfg: DifficultyConfig = {
    ...cfg,
    sizeWeights: [[2, 100]],
    maxCageSize: 3,
  };
  for (let attempt = 0; attempt < 160; attempt++) {
    const tightSol = generateLatinSquare(size, rng);
    const rawCages = partitionCages(tightCfg, rng);
    const cages: CalcudokuCage[] = rawCages.map((cells, idx) => {
      const vals = cells.map((i) => tightSol[i]);
      const { op, target } = pickOpForCage(vals, cfg, rng);
      return buildCage(idx, cells, op, target, size);
    });
    const check = solveInternal(size, cages, 2, 35000, tightSol);
    if (!check.aborted && check.count === 1) {
      return finalizePuzzle(difficulty, size, cages, tightSol);
    }
    if (!check.aborted && check.count >= 2) {
      const refined = tryRefineToUnique(cages, tightSol, tightCfg, rng, check.altSolution, 16, 35000);
      if (refined) {
        return finalizePuzzle(difficulty, size, refined, tightSol);
      }
    }
  }

  throw new Error(`No se pudo generar un Calcudoku único para ${difficulty} (seed=${seed}).`);
}

function finalizePuzzle(
  difficulty: DifficultyKey,
  size: number,
  rawCages: CalcudokuCage[],
  solution: Uint8Array
): CalcudokuPuzzle {
  const cages = rawCages
    .map((c) => ({
      ...c,
      cells: c.cells.slice().sort((a, b) => a - b),
    }))
    .sort((a, b) => a.cells[0] - b.cells[0])
    .map((c, idx) => ({ ...c, id: idx }));

  assignCageColors(size, cages);
  const cellToCage = buildCellToCage(size, cages);
  return { difficulty, size, cages, cellToCage, solution };
}

function isCageReachableWithBoard(cage: CalcudokuCage, board: ArrayLike<number>): boolean {
  const cells = cage.cells;
  const k = cells.length;
  const tuples = cage.tuples;
  const tCount = cage.tupleCount;
  for (let ti = 0; ti < tCount; ti++) {
    const base = ti * k;
    let ok = true;
    for (let p = 0; p < k; p++) {
      const v = board[cells[p]];
      if (v !== 0 && tuples[base + p] !== v) {
        ok = false;
        break;
      }
    }
    if (ok) return true;
  }
  return false;
}

export function evaluateCalcudoku(
  puzzle: CalcudokuPuzzle,
  board: ArrayLike<number>
): CalcudokuEvaluation {
  const size = puzzle.size;
  const area = size * size;
  const conflicts = new Uint8Array(area);
  const digitCounts = new Uint8Array(size + 1);
  let filledCount = 0;

  for (let i = 0; i < area; i++) {
    const v = board[i];
    if (v >= 1 && v <= size) {
      filledCount++;
      digitCounts[v]++;
    }
  }

  // Row duplicates
  for (let r = 0; r < size; r++) {
    const firstIdx = new Int16Array(size + 1).fill(-1);
    for (let c = 0; c < size; c++) {
      const idx = r * size + c;
      const v = board[idx];
      if (v < 1 || v > size) continue;
      if (firstIdx[v] !== -1) {
        conflicts[firstIdx[v]] = 1;
        conflicts[idx] = 1;
      } else {
        firstIdx[v] = idx;
      }
    }
  }

  // Column duplicates
  for (let c = 0; c < size; c++) {
    const firstIdx = new Int16Array(size + 1).fill(-1);
    for (let r = 0; r < size; r++) {
      const idx = r * size + c;
      const v = board[idx];
      if (v < 1 || v > size) continue;
      if (firstIdx[v] !== -1) {
        conflicts[firstIdx[v]] = 1;
        conflicts[idx] = 1;
      } else {
        firstIdx[v] = idx;
      }
    }
  }

  const cageStatus = new Int8Array(puzzle.cages.length);
  let satisfiedCages = 0;
  let violatedCages = 0;

  for (let ci = 0; ci < puzzle.cages.length; ci++) {
    const cage = puzzle.cages[ci];
    const cells = cage.cells;
    let allFilled = true;
    let anyFilled = false;
    const vals: number[] = [];
    for (let p = 0; p < cells.length; p++) {
      const v = board[cells[p]];
      vals.push(v);
      if (v === 0) allFilled = false;
      else anyFilled = true;
    }

    if (allFilled) {
      const got = evalOpOnValues(cage.op, vals);
      // Also confirm no two cells in the same cage sharing row/col match (already checked by conflicts)
      if (got === cage.target && isCageReachableWithBoard(cage, board)) {
        cageStatus[ci] = 1;
        satisfiedCages++;
      } else {
        cageStatus[ci] = 2;
        violatedCages++;
      }
    } else if (anyFilled && !isCageReachableWithBoard(cage, board)) {
      cageStatus[ci] = 2;
      violatedCages++;
    }
  }

  let conflictCells = 0;
  for (let i = 0; i < area; i++) {
    if (conflicts[i] === 1) conflictCells++;
  }

  const solved =
    filledCount === area && conflictCells === 0 && satisfiedCages === puzzle.cages.length;

  return {
    conflicts,
    cageStatus,
    filledCount,
    satisfiedCages,
    violatedCages,
    errorCount: conflictCells + violatedCages,
    digitCounts,
    solved,
  };
}

export function getCalcudokuHint(
  puzzle: CalcudokuPuzzle,
  board: ArrayLike<number>
): CalcudokuHint | null {
  const size = puzzle.size;
  const area = size * size;
  const sol = puzzle.solution;
  const ev = evaluateCalcudoku(puzzle, board);
  if (ev.solved) return null;

  // 1) Flag any wrong placed cell first (prioritize active row/col conflicts)
  let firstWrong = -1;
  for (let i = 0; i < area; i++) {
    const v = board[i];
    if (v !== 0 && v !== sol[i]) {
      if (ev.conflicts[i] === 1) {
        const r = Math.floor(i / size);
        const c = i % size;
        return {
          type: 'fix',
          index: i,
          row: r,
          col: c,
          value: sol[i],
          reason: `Hay un ${v} duplicado en F${r + 1}C${c + 1}; aquí va un ${sol[i]}.`,
        };
      }
      if (firstWrong === -1) firstWrong = i;
    }
  }
  if (firstWrong !== -1) {
    const r = Math.floor(firstWrong / size);
    const c = firstWrong % size;
    const cage = puzzle.cages[puzzle.cellToCage[firstWrong]];
    const clue = formatCageClue(cage);
    return {
      type: 'fix',
      index: firstWrong,
      row: r,
      col: c,
      value: sol[firstWrong],
      reason: `Revisa la jaula ${clue} (F${r + 1}C${c + 1}): el ${board[firstWrong]} no corresponde; prueba con ${sol[firstWrong]}.`,
    };
  }

  // Build row/col masks from current (valid) placed digits
  const rowUsed = new Uint16Array(size);
  const colUsed = new Uint16Array(size);
  const allMask = ((1 << size) - 1) << 1;
  for (let i = 0; i < area; i++) {
    const v = board[i];
    if (v !== 0) {
      const bit = 1 << v;
      rowUsed[Math.floor(i / size)] |= bit;
      colUsed[i % size] |= bit;
    }
  }

  // 2) Single-cell given not yet filled
  for (const cage of puzzle.cages) {
    if (cage.op === '=' && board[cage.cells[0]] === 0) {
      const idx = cage.cells[0];
      return {
        type: 'fill',
        index: idx,
        row: Math.floor(idx / size),
        col: idx % size,
        value: cage.target,
        reason: `Casilla fija de valor ${cage.target}.`,
      };
    }
  }

  // 3) Last empty cell in a row or column
  for (let r = 0; r < size; r++) {
    let emptyIdx = -1;
    let emptyCount = 0;
    for (let c = 0; c < size; c++) {
      const idx = r * size + c;
      if (board[idx] === 0) {
        emptyIdx = idx;
        emptyCount++;
      }
    }
    if (emptyCount === 1 && emptyIdx !== -1) {
      const v = bitToDigit(allMask & ~rowUsed[r]);
      return {
        type: 'fill',
        index: emptyIdx,
        row: r,
        col: emptyIdx % size,
        value: v,
        reason: `Último número libre en la fila ${r + 1}: coloca un ${v}.`,
      };
    }
  }

  for (let c = 0; c < size; c++) {
    let emptyIdx = -1;
    let emptyCount = 0;
    for (let r = 0; r < size; r++) {
      const idx = r * size + c;
      if (board[idx] === 0) {
        emptyIdx = idx;
        emptyCount++;
      }
    }
    if (emptyCount === 1 && emptyIdx !== -1) {
      const v = bitToDigit(allMask & ~colUsed[c]);
      return {
        type: 'fill',
        index: emptyIdx,
        row: Math.floor(emptyIdx / size),
        col: c,
        value: v,
        reason: `Último número libre en la columna ${c + 1}: coloca un ${v}.`,
      };
    }
  }

  // 4) Last empty cell in a cage
  for (const cage of puzzle.cages) {
    let emptyIdx = -1;
    let emptyCount = 0;
    for (const cell of cage.cells) {
      if (board[cell] === 0) {
        emptyIdx = cell;
        emptyCount++;
      }
    }
    if (emptyCount === 1 && emptyIdx !== -1) {
      const v = sol[emptyIdx];
      return {
        type: 'fill',
        index: emptyIdx,
        row: Math.floor(emptyIdx / size),
        col: emptyIdx % size,
        value: v,
        reason: `Última casilla de la jaula ${formatCageClue(cage)}: coloca un ${v}.`,
      };
    }
  }

  // 5) Cage tuple filtering combined with row/col availability forces a cell
  for (const cage of puzzle.cages) {
    const cells = cage.cells;
    const k = cells.length;
    const validMasks = new Uint16Array(k);
    let lastValidTupleBase = -1;
    let validTupleCount = 0;
    for (let ti = 0; ti < cage.tupleCount; ti++) {
      const base = ti * k;
      let ok = true;
      for (let p = 0; p < k; p++) {
        const idx = cells[p];
        const val = cage.tuples[base + p];
        if (board[idx] !== 0) {
          if (board[idx] !== val) {
            ok = false;
            break;
          }
        } else {
          const r = Math.floor(idx / size);
          const c = idx % size;
          if (((rowUsed[r] | colUsed[c]) & (1 << val)) !== 0) {
            ok = false;
            break;
          }
        }
      }
      if (ok) {
        validTupleCount++;
        lastValidTupleBase = base;
        for (let p = 0; p < k; p++) validMasks[p] |= 1 << cage.tuples[base + p];
      }
    }

    for (let p = 0; p < k; p++) {
      const idx = cells[p];
      if (board[idx] !== 0) continue;
      if (popcount16(validMasks[p]) === 1) {
        const v = bitToDigit(validMasks[p]);
        const clue = formatCageClue(cage);
        if (validTupleCount === 1 && lastValidTupleBase !== -1) {
          const combo = Array.from(
            { length: k },
            (_, q) => cage.tuples[lastValidTupleBase + q]
          ).join(', ');
          return {
            type: 'fill',
            index: idx,
            row: Math.floor(idx / size),
            col: idx % size,
            value: v,
            reason: `La jaula ${clue} solo permite [${combo}]: aquí va un ${v}.`,
          };
        }
        return {
          type: 'fill',
          index: idx,
          row: Math.floor(idx / size),
          col: idx % size,
          value: v,
          reason: `En la jaula ${clue}, por fila y columna solo cabe un ${v} en F${Math.floor(idx / size) + 1}C${(idx % size) + 1}.`,
        };
      }
    }
  }

  // 6) Fallback: pick the most constrained empty cell (smallest cage tuple density)
  let bestIdx = -1;
  let bestScore = Infinity;
  for (let i = 0; i < area; i++) {
    if (board[i] !== 0) continue;
    const cage = puzzle.cages[puzzle.cellToCage[i]];
    const availCount = popcount16(allMask & ~(rowUsed[Math.floor(i / size)] | colUsed[i % size]));
    const score = availCount * 10 + cage.tupleCount / cage.cells.length;
    if (score < bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  if (bestIdx === -1) return null;

  const r = Math.floor(bestIdx / size);
  const c = bestIdx % size;
  const cage = puzzle.cages[puzzle.cellToCage[bestIdx]];
  const v = sol[bestIdx];
  return {
    type: 'fill',
    index: bestIdx,
    row: r,
    col: c,
    value: v,
    reason: `Pista en la jaula ${formatCageClue(cage)} (F${r + 1}C${c + 1}): coloca un ${v}.`,
  };
}
