import { mulberry32 } from './rng';

export type DifficultyKey = 'facil' | 'medio' | 'dificil' | 'experto';

export interface DifficultyConfig {
  key: DifficultyKey;
  label: string;
  sub: string;
  size: number;
}

export const DIFF_ORDER: DifficultyKey[] = ['facil', 'medio', 'dificil', 'experto'];

export const DIFFICULTIES: Record<DifficultyKey, DifficultyConfig> = {
  facil: { key: 'facil', label: 'Fácil', sub: '6×6', size: 6 },
  medio: { key: 'medio', label: 'Medio', sub: '7×7', size: 7 },
  dificil: { key: 'dificil', label: 'Difícil', sub: '8×8', size: 8 },
  experto: { key: 'experto', label: 'Experto', sub: '9×9', size: 9 },
};

// Cell states: 0 = empty, 1 = X mark, 2 = crown
export type CellState = 0 | 1 | 2;

export interface QueensPuzzle {
  difficulty: DifficultyKey;
  size: number;
  regions: number[]; // length size * size, values 0..size-1
  solution: number[]; // length size, solution[row] = col
}

export interface QueensHint {
  type: 'place' | 'remove';
  row: number;
  col: number;
  index: number;
  reason: string;
}

export interface QueensCountResult {
  count: number;
  firstSol: number[] | null;
  secondSol: number[] | null;
}

const ORTHO_DIRS: ReadonlyArray<readonly [number, number]> = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
];

function shuffle<T>(arr: T[], rng: () => number): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

export function generateQueensSolution(n: number, rng: () => number): number[] {
  const cols = new Int32Array(n).fill(-1);
  const usedCol = new Uint8Array(n);

  function bt(r: number): boolean {
    if (r === n) return true;
    const order = Array.from({ length: n }, (_, i) => i);
    shuffle(order, rng);
    for (let i = 0; i < order.length; i++) {
      const c = order[i];
      if (usedCol[c]) continue;
      if (r > 0 && Math.abs(cols[r - 1] - c) <= 1) continue;
      cols[r] = c;
      usedCol[c] = 1;
      if (bt(r + 1)) return true;
      usedCol[c] = 0;
      cols[r] = -1;
    }
    return false;
  }

  bt(0);
  return Array.from(cols);
}

export function solveQueensCount(
  n: number,
  regions: ArrayLike<number>,
  maxSol: number = 2
): QueensCountResult {
  const regCells: Array<Array<[number, number]>> = Array.from({ length: n }, () => []);
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      regCells[regions[r * n + c]].push([r, c]);
    }
  }

  const usedReg = new Uint8Array(n);
  const usedRow = new Uint8Array(n);
  const usedCol = new Uint8Array(n);
  const placedR = new Int32Array(n);
  const placedC = new Int32Array(n);
  const solCols = new Int32Array(n);

  let count = 0;
  let firstSol: number[] | null = null;
  let secondSol: number[] | null = null;

  function bt(depth: number): void {
    if (count >= maxSol) return;
    if (depth === n) {
      count++;
      if (count === 1) firstSol = Array.from(solCols);
      else if (count === 2) secondSol = Array.from(solCols);
      return;
    }

    // MRV over unused regions
    let bestReg = -1;
    let bestCand: Array<[number, number]> | null = null;
    for (let reg = 0; reg < n; reg++) {
      if (usedReg[reg]) continue;
      const cand: Array<[number, number]> = [];
      const cells = regCells[reg];
      for (let i = 0; i < cells.length; i++) {
        const [r, c] = cells[i];
        if (usedRow[r] || usedCol[c]) continue;
        let touch = false;
        for (let k = 0; k < depth; k++) {
          if (Math.abs(placedR[k] - r) <= 1 && Math.abs(placedC[k] - c) <= 1) {
            touch = true;
            break;
          }
        }
        if (!touch) cand.push([r, c]);
      }
      if (cand.length === 0) return;
      if (bestCand === null || cand.length < bestCand.length) {
        bestReg = reg;
        bestCand = cand;
        if (cand.length === 1) break;
      }
    }

    usedReg[bestReg] = 1;
    for (let i = 0; i < bestCand!.length; i++) {
      const [r, c] = bestCand![i];
      usedRow[r] = 1;
      usedCol[c] = 1;
      placedR[depth] = r;
      placedC[depth] = c;
      solCols[r] = c;
      bt(depth + 1);
      usedRow[r] = 0;
      usedCol[c] = 0;
      if (count >= maxSol) break;
    }
    usedReg[bestReg] = 0;
  }

  bt(0);
  return { count, firstSol, secondSol };
}

function isRegionConnected(n: number, regions: Int32Array, regId: number): boolean {
  let start = -1;
  let total = 0;
  for (let i = 0; i < n * n; i++) {
    if (regions[i] === regId) {
      if (start === -1) start = i;
      total++;
    }
  }
  if (total < 2) return false;

  const vis = new Uint8Array(n * n);
  const stack: number[] = [start];
  vis[start] = 1;
  let seen = 0;
  while (stack.length > 0) {
    const cur = stack.pop()!;
    seen++;
    const r = (cur / n) | 0;
    const c = cur - r * n;
    for (const [dr, dc] of ORTHO_DIRS) {
      const nr = r + dr;
      const nc = c + dc;
      if (nr >= 0 && nr < n && nc >= 0 && nc < n) {
        const ni = nr * n + nc;
        if (!vis[ni] && regions[ni] === regId) {
          vis[ni] = 1;
          stack.push(ni);
        }
      }
    }
  }
  return seen === total;
}

function tryBuildUniquePuzzle(n: number, rng: () => number): { regions: number[]; solution: number[] } | null {
  const sol = generateQueensSolution(n, rng);
  const total = n * n;
  const regions = new Int32Array(total).fill(-1);
  const frontiers: number[][] = Array.from({ length: n }, () => []);
  const sizes = new Int32Array(n).fill(1);
  const weights = Array.from({ length: n }, () => 0.3 + rng() * 1.7);

  for (let r = 0; r < n; r++) {
    const idx = r * n + sol[r];
    regions[idx] = r;
    for (const [dr, dc] of ORTHO_DIRS) {
      const nr = r + dr;
      const nc = sol[r] + dc;
      if (nr >= 0 && nr < n && nc >= 0 && nc < n) {
        frontiers[r].push(nr * n + nc);
      }
    }
  }

  let filled = n;
  while (filled < total) {
    let pickedReg = -1;
    let bestScore = -1;
    for (let reg = 0; reg < n; reg++) {
      const f = frontiers[reg];
      while (f.length > 0 && regions[f[f.length - 1]] !== -1) f.pop();
      if (f.length === 0) continue;
      // Favor empty-ish regions early so every region reaches size >= 2
      const tinyBonus = sizes[reg] < 2 ? 4 : 1;
      const sc = (rng() * weights[reg] * tinyBonus) / (1 + sizes[reg] * 0.25);
      if (sc > bestScore) {
        bestScore = sc;
        pickedReg = reg;
      }
    }
    if (pickedReg === -1) break;

    const f = frontiers[pickedReg];
    const pickIdx = Math.floor(rng() * f.length);
    const cell = f[pickIdx];
    f[pickIdx] = f[f.length - 1];
    f.pop();
    if (regions[cell] !== -1) continue;

    regions[cell] = pickedReg;
    sizes[pickedReg]++;
    filled++;
    const r = (cell / n) | 0;
    const c = cell - r * n;
    for (const [dr, dc] of ORTHO_DIRS) {
      const nr = r + dr;
      const nc = c + dc;
      if (nr >= 0 && nr < n && nc >= 0 && nc < n && regions[nr * n + nc] === -1) {
        f.push(nr * n + nc);
      }
    }
  }

  // Ensure no isolated 1-cell region exists before refinement
  for (let reg = 0; reg < n; reg++) {
    if (sizes[reg] < 2) {
      const cr = reg;
      const cc = sol[reg];
      const nbrCells: number[] = [];
      for (const [dr, dc] of ORTHO_DIRS) {
        const nr = cr + dr;
        const nc = cc + dc;
        if (nr >= 0 && nr < n && nc >= 0 && nc < n) {
          const ni = nr * n + nc;
          if (sol[nr] !== nc) nbrCells.push(ni);
        }
      }
      shuffle(nbrCells, rng);
      for (const ni of nbrCells) {
        const donor = regions[ni];
        if (sizes[donor] <= 2) continue;
        regions[ni] = reg;
        if (isRegionConnected(n, regions, donor)) {
          sizes[donor]--;
          sizes[reg]++;
          break;
        }
        regions[ni] = donor;
      }
    }
    if (sizes[reg] < 2) return null;
  }

  // Counterexample-guided refinement (up to 30 steps) to lock in uniqueness
  for (let step = 0; step < 30; step++) {
    const res = solveQueensCount(n, regions, 2);
    if (res.count === 1) {
      return { regions: Array.from(regions), solution: sol };
    }
    if (!res.secondSol) return null;

    const diffRows: number[] = [];
    for (let r = 0; r < n; r++) {
      if (res.secondSol[r] !== sol[r]) diffRows.push(r);
    }
    shuffle(diffRows, rng);

    let mutated = false;
    for (const r of diffRows) {
      const c: number = res.secondSol[r];
      const idx = r * n + c;
      const oldReg = regions[idx];
      if (sol[r] === c || sizes[oldReg] <= 2) continue;

      const nbrRegs: number[] = [];
      for (const [dr, dc] of ORTHO_DIRS) {
        const nr = r + dr;
        const nc = c + dc;
        if (nr >= 0 && nr < n && nc >= 0 && nc < n) {
          const reg2 = regions[nr * n + nc];
          if (reg2 !== oldReg && !nbrRegs.includes(reg2)) nbrRegs.push(reg2);
        }
      }
      shuffle(nbrRegs, rng);
      for (const reg2 of nbrRegs) {
        regions[idx] = reg2;
        if (isRegionConnected(n, regions, oldReg)) {
          sizes[oldReg]--;
          sizes[reg2]++;
          mutated = true;
          break;
        }
        regions[idx] = oldReg;
      }
      if (mutated) break;
    }
    if (!mutated) return null;
  }
  return null;
}

export function generateQueensPuzzle(seed: number, diffKey: DifficultyKey): QueensPuzzle {
  const cfg = DIFFICULTIES[diffKey];
  const n = cfg.size;
  const rng = mulberry32((seed ^ (n * 0x9e3779b1)) >>> 0);

  for (let att = 0; att < 150; att++) {
    const built = tryBuildUniquePuzzle(n, rng);
    if (built) {
      return {
        difficulty: diffKey,
        size: n,
        regions: built.regions,
        solution: built.solution,
      };
    }
  }

  // Deterministic backup seed search (practically never reached)
  const backupRng = mulberry32((1000 + n * 7919) >>> 0);
  for (let att = 0; att < 400; att++) {
    const built = tryBuildUniquePuzzle(n, backupRng);
    if (built) {
      return {
        difficulty: diffKey,
        size: n,
        regions: built.regions,
        solution: built.solution,
      };
    }
  }

  throw new Error(`No se pudo generar un tablero único de Coronas ${n}×${n}`);
}

export function findQueensConflicts(
  n: number,
  regions: readonly number[],
  board: readonly CellState[]
): Set<number> {
  const crowns: Array<[number, number, number]> = [];
  for (let i = 0; i < n * n; i++) {
    if (board[i] === 2) {
      const r = (i / n) | 0;
      crowns.push([i, r, i - r * n]);
    }
  }

  const conflicts = new Set<number>();
  for (let a = 0; a < crowns.length; a++) {
    const [ia, ra, ca] = crowns[a];
    const regA = regions[ia];
    for (let b = a + 1; b < crowns.length; b++) {
      const [ib, rb, cb] = crowns[b];
      const sameRow = ra === rb;
      const sameCol = ca === cb;
      const sameReg = regA === regions[ib];
      const touching = Math.abs(ra - rb) <= 1 && Math.abs(ca - cb) <= 1;
      if (sameRow || sameCol || sameReg || touching) {
        conflicts.add(ia);
        conflicts.add(ib);
      }
    }
  }
  return conflicts;
}

export function isQueensSolved(
  n: number,
  regions: readonly number[],
  board: readonly CellState[]
): boolean {
  let crownCount = 0;
  for (let i = 0; i < n * n; i++) {
    if (board[i] === 2) crownCount++;
  }
  if (crownCount !== n) return false;
  return findQueensConflicts(n, regions, board).size === 0;
}

export function applyAutoX(
  n: number,
  regions: readonly number[],
  board: readonly CellState[],
  row: number,
  col: number
): CellState[] {
  const next = board.slice();
  const idx = row * n + col;
  const reg = regions[idx];
  next[idx] = 2;

  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const i = r * n + c;
      if (i === idx || next[i] !== 0) continue;
      const sameLine = r === row || c === col;
      const sameReg = regions[i] === reg;
      const touching = Math.abs(r - row) <= 1 && Math.abs(c - col) <= 1;
      if (sameLine || sameReg || touching) {
        next[i] = 1;
      }
    }
  }
  return next;
}

export function getQueensHint(puzzle: QueensPuzzle, board: readonly CellState[]): QueensHint | null {
  const { size: n, regions, solution } = puzzle;

  // First check if any placed crown contradicts the unique solution
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const idx = r * n + c;
      if (board[idx] === 2 && solution[r] !== c) {
        return {
          type: 'remove',
          row: r,
          col: c,
          index: idx,
          reason: 'Esta corona no pertenece a la solución única.',
        };
      }
    }
  }

  // Prefer the missing region with the fewest empty cells
  let bestHint: { row: number; col: number; idx: number; score: number } | null = null;
  const regCount = new Int32Array(n);
  for (let i = 0; i < n * n; i++) {
    if (board[i] === 0) regCount[regions[i]]++;
  }

  for (let r = 0; r < n; r++) {
    const c = solution[r];
    const idx = r * n + c;
    if (board[idx] === 2) continue;
    const score = regCount[regions[idx]];
    if (bestHint === null || score < bestHint.score) {
      bestHint = { row: r, col: c, idx, score };
    }
  }

  if (!bestHint) return null;
  return {
    type: 'place',
    row: bestHint.row,
    col: bestHint.col,
    index: bestHint.idx,
    reason: 'Aquí debe ir una corona en la solución única.',
  };
}
