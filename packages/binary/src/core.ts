import { mulberry32 } from './rng';

export type DifficultyKey = 'facil' | 'medio' | 'dificil' | 'experto';
export type BinVal = -1 | 0 | 1; // -1 empty, 0 amber (circle), 1 teal (diamond)

export interface DifficultyConfig {
  key: DifficultyKey;
  label: string;
  sub: string;
  size: number;
  clueFloorRatio: number;
}

export const DIFF_ORDER: DifficultyKey[] = ['facil', 'medio', 'dificil', 'experto'];

export const DIFFICULTIES: Record<DifficultyKey, DifficultyConfig> = {
  facil: { key: 'facil', label: 'Fácil', sub: '6×6', size: 6, clueFloorRatio: 0.42 },
  medio: { key: 'medio', label: 'Medio', sub: '8×8', size: 8, clueFloorRatio: 0.38 },
  dificil: { key: 'dificil', label: 'Difícil', sub: '10×10', size: 10, clueFloorRatio: 0.35 },
  experto: { key: 'experto', label: 'Experto', sub: '12×12', size: 12, clueFloorRatio: 0.34 },
};

export interface BinaryPuzzle {
  difficulty: DifficultyKey;
  size: number;
  givens: BinVal[];
  solution: (0 | 1)[];
}

export interface BinaryHint {
  index: number;
  value: 0 | 1;
  reason: string;
}

export interface BinaryConflictResult {
  cells: Set<number>;
  badRows: Set<number>;
  badCols: Set<number>;
  message: string | null;
}

const lineCache = new Map<number, Int8Array[]>();

function shuffle<T>(arr: T[], rng: () => number): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

export function generateValidLines(n: number): Int8Array[] {
  const cached = lineCache.get(n);
  if (cached) return cached;

  const half = n >> 1;
  const out: Int8Array[] = [];
  const cur = new Int8Array(n);

  function bt(pos: number, c0: number, c1: number): void {
    if (pos === n) {
      out.push(cur.slice());
      return;
    }
    if (c0 < half && !(pos >= 2 && cur[pos - 1] === 0 && cur[pos - 2] === 0)) {
      cur[pos] = 0;
      bt(pos + 1, c0 + 1, c1);
    }
    if (c1 < half && !(pos >= 2 && cur[pos - 1] === 1 && cur[pos - 2] === 1)) {
      cur[pos] = 1;
      bt(pos + 1, c0, c1 + 1);
    }
  }

  bt(0, 0, 0);
  lineCache.set(n, out);
  return out;
}

export function generateCompleteBinaryBoard(n: number, rng: () => number): (0 | 1)[] {
  const half = n >> 1;
  const validLines = generateValidLines(n);
  const order = Array.from({ length: validLines.length }, (_, i) => i);

  for (let attempt = 0; attempt < 25; attempt++) {
    shuffle(order, rng);
    const grid = new Int8Array(n * n).fill(-1);
    const col0 = new Int8Array(n);
    const col1 = new Int8Array(n);
    const usedRow = new Uint8Array(validLines.length);
    let nodes = 0;

    function bt(r: number): boolean {
      if (++nodes > 35000) return false;
      if (r === n) {
        const seenCols = new Set<string>();
        for (let c = 0; c < n; c++) {
          let key = '';
          for (let rr = 0; rr < n; rr++) key += grid[rr * n + c];
          if (seenCols.has(key)) return false;
          seenCols.add(key);
        }
        return true;
      }

      const start = Math.floor(rng() * order.length);
      for (let k = 0; k < order.length; k++) {
        const idx = order[(start + k) % order.length];
        if (usedRow[idx]) continue;
        const line = validLines[idx];
        let ok = true;
        for (let c = 0; c < n; c++) {
          const v = line[c];
          if ((v === 0 ? col0[c] : col1[c]) >= half) { ok = false; break; }
          if (r >= 2 && grid[(r - 1) * n + c] === v && grid[(r - 2) * n + c] === v) { ok = false; break; }
        }
        if (!ok) continue;
        usedRow[idx] = 1;
        for (let c = 0; c < n; c++) {
          const v = line[c];
          grid[r * n + c] = v;
          if (v === 0) col0[c]++;
          else col1[c]++;
        }
        if (bt(r + 1)) return true;
        usedRow[idx] = 0;
        for (let c = 0; c < n; c++) {
          const v = line[c];
          grid[r * n + c] = -1;
          if (v === 0) col0[c]--;
          else col1[c]--;
        }
      }
      return false;
    }

    if (bt(0)) return Array.from(grid) as (0 | 1)[];
  }

  throw new Error(`No se pudo generar un tablero Binario ${n}×${n}`);
}

interface LineStep {
  index: number;
  value: 0 | 1;
  reason: string;
}

function getLineIndices(n: number, isRow: boolean, lineIdx: number): number[] {
  const out = new Array<number>(n);
  if (isRow) {
    const base = lineIdx * n;
    for (let i = 0; i < n; i++) out[i] = base + i;
  } else {
    for (let i = 0; i < n; i++) out[i] = i * n + lineIdx;
  }
  return out;
}

export function findSingleLogicalStep(n: number, grid: readonly BinVal[]): LineStep | null {
  const half = n >> 1;

  // 1. Triple avoidance
  for (const isRow of [true, false]) {
    for (let l = 0; l < n; l++) {
      const idx = getLineIndices(n, isRow, l);
      for (let i = 0; i < n - 2; i++) {
        const a = grid[idx[i]];
        const b = grid[idx[i + 1]];
        const c = grid[idx[i + 2]];
        if (a !== -1 && a === b && c === -1) {
          return { index: idx[i + 2], value: (1 - a) as 0 | 1, reason: 'Evita tres fichas iguales seguidas.' };
        }
        if (b !== -1 && b === c && a === -1) {
          return { index: idx[i], value: (1 - b) as 0 | 1, reason: 'Evita tres fichas iguales seguidas.' };
        }
        if (a !== -1 && a === c && b === -1) {
          return { index: idx[i + 1], value: (1 - a) as 0 | 1, reason: 'Evita tres fichas iguales seguidas.' };
        }
      }
    }
  }

  // 2. Balance completion
  for (const isRow of [true, false]) {
    for (let l = 0; l < n; l++) {
      const idx = getLineIndices(n, isRow, l);
      let c0 = 0;
      let c1 = 0;
      let firstEmpty = -1;
      for (let i = 0; i < n; i++) {
        const v = grid[idx[i]];
        if (v === 0) c0++;
        else if (v === 1) c1++;
        else if (firstEmpty === -1) firstEmpty = idx[i];
      }
      if (firstEmpty !== -1) {
        if (c0 === half) {
          return {
            index: firstEmpty,
            value: 1,
            reason: `La ${isRow ? 'fila' : 'columna'} ya completó sus fichas ámbar.`,
          };
        }
        if (c1 === half) {
          return {
            index: firstEmpty,
            value: 0,
            reason: `La ${isRow ? 'fila' : 'columna'} ya completó sus fichas verde azulado.`,
          };
        }
      }
    }
  }

  // 3. Duplicate completed line avoidance (when a line has exactly 2 empty cells)
  for (const isRow of [true, false]) {
    const lines = Array.from({ length: n }, (_, l) => getLineIndices(n, isRow, l));
    const complete: number[][] = [];
    for (let l = 0; l < n; l++) {
      if (lines[l].every((i) => grid[i] !== -1)) complete.push(lines[l]);
    }
    if (complete.length === 0) continue;

    for (let l = 0; l < n; l++) {
      const idx = lines[l];
      const empties: number[] = [];
      for (let i = 0; i < n; i++) if (grid[idx[i]] === -1) empties.push(i);
      if (empties.length !== 2) continue;
      for (const comp of complete) {
        let match = true;
        for (let i = 0; i < n; i++) {
          if (grid[idx[i]] !== -1 && grid[idx[i]] !== grid[comp[i]]) {
            match = false;
            break;
          }
        }
        if (match) {
          const e0 = empties[0];
          const compVal = grid[comp[e0]] as 0 | 1;
          return {
            index: idx[e0],
            value: (1 - compVal) as 0 | 1,
            reason: `Evita duplicar una ${isRow ? 'fila' : 'columna'} completa.`,
          };
        }
      }
    }
  }

  return null;
}

function isBoardConsistent(n: number, grid: Int8Array): boolean {
  const half = n >> 1;
  for (const isRow of [true, false]) {
    const seenComplete = new Set<string>();
    for (let l = 0; l < n; l++) {
      let c0 = 0;
      let c1 = 0;
      let complete = true;
      let runVal = -1;
      let runLen = 0;
      let key = '';

      for (let i = 0; i < n; i++) {
        const v = isRow ? grid[l * n + i] : grid[i * n + l];
        if (v === -1) {
          complete = false;
          runVal = -1;
          runLen = 0;
        } else {
          if (v === 0) c0++;
          else c1++;
          if (c0 > half || c1 > half) return false;
          if (v === runVal) {
            runLen++;
            if (runLen >= 3) return false;
          } else {
            runVal = v;
            runLen = 1;
          }
          if (complete) key += v;
        }
      }
      if (complete) {
        if (seenComplete.has(key)) return false;
        seenComplete.add(key);
      }
    }
  }
  return true;
}

export function propagateBinaryInPlace(n: number, grid: Int8Array): boolean {
  const half = n >> 1;
  let changed = true;

  while (changed) {
    changed = false;

    for (let isRow = 0; isRow < 2; isRow++) {
      const completeMask0 = new Int32Array(n);
      const completeMask1 = new Int32Array(n);
      let completeCount = 0;

      for (let l = 0; l < n; l++) {
        let c0 = 0;
        let c1 = 0;
        let runVal = -1;
        let runLen = 0;
        let m0 = 0;
        let m1 = 0;

        for (let i = 0; i < n; i++) {
          const idx = isRow ? l * n + i : i * n + l;
          const v = grid[idx];
          if (v === -1) {
            runVal = -1;
            runLen = 0;
          } else {
            if (v === 0) { c0++; m0 |= 1 << i; }
            else { c1++; m1 |= 1 << i; }
            if (c0 > half || c1 > half) return false;
            if (v === runVal) {
              if (++runLen >= 3) return false;
            } else {
              runVal = v;
              runLen = 1;
            }
          }

          if (i >= 2) {
            const idx0 = isRow ? l * n + (i - 2) : (i - 2) * n + l;
            const idx1 = isRow ? l * n + (i - 1) : (i - 1) * n + l;
            const a = grid[idx0];
            const b = grid[idx1];
            const c = grid[idx];
            if (a !== -1 && a === b && c === -1) {
              const nv = 1 - a;
              grid[idx] = nv;
              if (nv === 0) { c0++; m0 |= 1 << i; } else { c1++; m1 |= 1 << i; }
              if (c0 > half || c1 > half) return false;
              runVal = nv; runLen = 1; changed = true;
            } else if (b !== -1 && b === c && a === -1) {
              const nv = 1 - b;
              grid[idx0] = nv;
              if (nv === 0) { c0++; m0 |= 1 << (i - 2); } else { c1++; m1 |= 1 << (i - 2); }
              if (c0 > half || c1 > half) return false;
              changed = true;
            } else if (a !== -1 && a === c && b === -1) {
              const nv = 1 - a;
              grid[idx1] = nv;
              if (nv === 0) { c0++; m0 |= 1 << (i - 1); } else { c1++; m1 |= 1 << (i - 1); }
              if (c0 > half || c1 > half) return false;
              runVal = c; runLen = 1; changed = true;
            }
          }
        }

        if (c0 + c1 < n) {
          if (c0 === half) {
            for (let i = 0; i < n; i++) {
              const idx = isRow ? l * n + i : i * n + l;
              if (grid[idx] === -1) { grid[idx] = 1; m1 |= 1 << i; c1++; changed = true; }
            }
          } else if (c1 === half) {
            for (let i = 0; i < n; i++) {
              const idx = isRow ? l * n + i : i * n + l;
              if (grid[idx] === -1) { grid[idx] = 0; m0 |= 1 << i; c0++; changed = true; }
            }
          }
        }

        if (c0 + c1 === n) {
          for (let k = 0; k < completeCount; k++) {
            if (completeMask0[k] === m0 && completeMask1[k] === m1) return false;
          }
          completeMask0[completeCount] = m0;
          completeMask1[completeCount] = m1;
          completeCount++;
        }
      }

      if (completeCount > 0) {
        const fullMask = (1 << n) - 1;
        for (let l = 0; l < n; l++) {
          let m0 = 0;
          let m1 = 0;
          let filled = 0;
          for (let i = 0; i < n; i++) {
            const v = grid[isRow ? l * n + i : i * n + l];
            if (v === 0) { m0 |= 1 << i; filled++; }
            else if (v === 1) { m1 |= 1 << i; filled++; }
          }
          if (filled !== n - 2) continue;
          for (let k = 0; k < completeCount; k++) {
            if ((completeMask0[k] & m0) === m0 && (completeMask1[k] & m1) === m1) {
              let rem = fullMask & ~(m0 | m1);
              while (rem !== 0) {
                const bit = rem & -rem;
                const pos = 31 - Math.clz32(bit);
                const idx = isRow ? l * n + pos : pos * n + l;
                grid[idx] = (completeMask1[k] & bit) !== 0 ? 0 : 1;
                rem ^= bit;
              }
              changed = true;
              break;
            }
          }
        }
      }
    }
  }

  return isBoardConsistent(n, grid);
}

export function countBinarySolutions(
  n: number,
  puzzleGrid: readonly BinVal[],
  limit: number = 2
): number {
  let solutions = 0;
  let nodes = 0;

  function bt(src: Int8Array): void {
    if (solutions >= limit || ++nodes > 15000) return;
    const work = src.slice();
    if (!propagateBinaryInPlace(n, work)) return;

    let emptyIdx = -1;
    for (let i = 0; i < n * n; i++) {
      if (work[i] === -1) {
        emptyIdx = i;
        break;
      }
    }
    if (emptyIdx === -1) {
      solutions++;
      return;
    }

    for (const val of [0, 1]) {
      work[emptyIdx] = val;
      bt(work);
      if (solutions >= limit) return;
    }
  }

  bt(Int8Array.from(puzzleGrid));
  return solutions;
}

export function generateBinaryPuzzle(seed: number, diffKey: DifficultyKey): BinaryPuzzle {
  const cfg = DIFFICULTIES[diffKey];
  const n = cfg.size;
  const total = n * n;
  const minClues = Math.floor(total * cfg.clueFloorRatio);
  const rng = mulberry32((seed ^ (n * 0x9e3779b1)) >>> 0);

  const solution = generateCompleteBinaryBoard(n, rng);
  const givens: BinVal[] = solution.slice();
  const indices = Array.from({ length: total }, (_, i) => i);
  shuffle(indices, rng);

  let clueCount = total;
  for (let k = 0; k < indices.length; k++) {
    if (clueCount <= minClues) break;
    const idx = indices[k];
    const saved = givens[idx];
    givens[idx] = -1;
    // Fast human-propagator check first, fallback to exact uniqueness check
    const test = Int8Array.from(givens);
    const propOk = propagateBinaryInPlace(n, test) && test.every((v) => v !== -1);
    if (propOk || countBinarySolutions(n, givens, 2) === 1) {
      clueCount--;
    } else {
      givens[idx] = saved;
    }
  }

  return {
    difficulty: diffKey,
    size: n,
    givens,
    solution,
  };
}

export function findBinaryConflicts(n: number, grid: readonly BinVal[]): BinaryConflictResult {
  const half = n >> 1;
  const cells = new Set<number>();
  const badRows = new Set<number>();
  const badCols = new Set<number>();
  let message: string | null = null;

  for (const isRow of [true, false]) {
    const completeMap = new Map<string, number>();
    for (let l = 0; l < n; l++) {
      const idx = getLineIndices(n, isRow, l);
      let c0 = 0;
      let c1 = 0;
      let complete = true;
      let key = '';

      for (let i = 0; i < n; i++) {
        const v = grid[idx[i]];
        if (v === -1) complete = false;
        else {
          if (v === 0) c0++;
          else c1++;
          key += v;
        }
        if (i >= 2 && v !== -1 && v === grid[idx[i - 1]] && v === grid[idx[i - 2]]) {
          cells.add(idx[i]);
          cells.add(idx[i - 1]);
          cells.add(idx[i - 2]);
          if (isRow) badRows.add(l);
          else badCols.add(l);
          message = message ?? 'No puede haber tres fichas iguales seguidas.';
        }
      }

      if (c0 > half || c1 > half) {
        if (isRow) badRows.add(l);
        else badCols.add(l);
        message = message ?? 'Cada fila y columna debe tener la misma cantidad de cada ficha.';
      }

      if (complete) {
        const prev = completeMap.get(key);
        if (prev !== undefined) {
          if (isRow) { badRows.add(prev); badRows.add(l); }
          else { badCols.add(prev); badCols.add(l); }
          for (const cell of idx) cells.add(cell);
          for (const cell of getLineIndices(n, isRow, prev)) cells.add(cell);
          message = message ?? `No puede haber dos ${isRow ? 'filas' : 'columnas'} iguales.`;
        } else {
          completeMap.set(key, l);
        }
      }
    }
  }

  return { cells, badRows, badCols, message };
}

export function isBinarySolved(n: number, grid: readonly BinVal[]): boolean {
  for (let i = 0; i < n * n; i++) {
    if (grid[i] === -1) return false;
  }
  const conf = findBinaryConflicts(n, grid);
  return conf.cells.size === 0 && conf.badRows.size === 0 && conf.badCols.size === 0;
}

export function getBinaryHint(puzzle: BinaryPuzzle, grid: readonly BinVal[]): BinaryHint | null {
  const { size: n, solution } = puzzle;

  for (let i = 0; i < n * n; i++) {
    if (grid[i] !== -1 && grid[i] !== solution[i]) {
      return {
        index: i,
        value: solution[i],
        reason: 'Esta casilla contradice la solución única.',
      };
    }
  }

  const logical = findSingleLogicalStep(n, grid);
  if (logical) return logical;

  for (let i = 0; i < n * n; i++) {
    if (grid[i] === -1) {
      return {
        index: i,
        value: solution[i],
        reason: 'Coloca esta ficha para avanzar hacia la solución única.',
      };
    }
  }
  return null;
}
