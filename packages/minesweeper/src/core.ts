import { mulberry32 } from './rng';

export type DifficultyKey = 'facil' | 'medio' | 'dificil' | 'experto';

export interface DifficultyConfig {
  key: DifficultyKey;
  label: string;
  sub: string;
  rows: number;
  cols: number;
  mines: number;
}

export const DIFF_ORDER: DifficultyKey[] = ['facil', 'medio', 'dificil', 'experto'];

export const DIFFICULTIES: Record<DifficultyKey, DifficultyConfig> = {
  facil: { key: 'facil', label: 'Fácil', sub: '9×9 · 10 minas', rows: 9, cols: 9, mines: 10 },
  medio: { key: 'medio', label: 'Medio', sub: '12×12 · 22 minas', rows: 12, cols: 12, mines: 22 },
  dificil: { key: 'dificil', label: 'Difícil', sub: '16×16 · 38 minas', rows: 16, cols: 16, mines: 38 },
  experto: { key: 'experto', label: 'Experto', sub: '18×18 · 56 minas', rows: 18, cols: 18, mines: 56 },
};

export interface MinesPuzzle {
  difficulty: DifficultyKey;
  rows: number;
  cols: number;
  totalMines: number;
  mines: Uint8Array; // 0 safe, 1 mine
  adj: Int8Array; // adjacent mine counts 0..8
  startIdx: number; // guaranteed safe 0-opening start tile
}

export interface DeductionStep {
  safe: number[];
  mines: number[];
  reason: string;
}

export interface MinesHint {
  type: 'reveal' | 'flag' | 'unflag';
  index: number;
  reason: string;
}

function shuffle<T>(arr: T[], rng: () => number): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

export function getNeighbors(rows: number, cols: number, idx: number): number[] {
  const r = (idx / cols) | 0;
  const c = idx - r * cols;
  const out: number[] = [];
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      if (dr === 0 && dc === 0) continue;
      const nr = r + dr;
      const nc = c + dc;
      if (nr >= 0 && nr < rows && nc >= 0 && nc < cols) {
        out.push(nr * cols + nc);
      }
    }
  }
  return out;
}

export function computeAdjacency(rows: number, cols: number, mines: Uint8Array): Int8Array {
  const n = rows * cols;
  const adj = new Int8Array(n);
  for (let i = 0; i < n; i++) {
    if (!mines[i]) continue;
    const nbrs = getNeighbors(rows, cols, i);
    for (let k = 0; k < nbrs.length; k++) {
      adj[nbrs[k]]++;
    }
  }
  return adj;
}

export function floodReveal(
  rows: number,
  cols: number,
  adj: Int8Array,
  revealed: Uint8Array,
  flagged: Uint8Array,
  startIdx: number
): number[] {
  if (revealed[startIdx] || flagged[startIdx]) return [];
  const opened: number[] = [];
  const stack: number[] = [startIdx];
  revealed[startIdx] = 1;

  while (stack.length > 0) {
    const cur = stack.pop()!;
    opened.push(cur);
    if (adj[cur] === 0) {
      const nbrs = getNeighbors(rows, cols, cur);
      for (let k = 0; k < nbrs.length; k++) {
        const nb = nbrs[k];
        if (!revealed[nb] && !flagged[nb]) {
          revealed[nb] = 1;
          stack.push(nb);
        }
      }
    }
  }
  return opened;
}

interface ClueConstraint {
  cells: number[];
  rem: number;
  mask: Set<number>;
}

export function deduceNextStep(
  rows: number,
  cols: number,
  totalMines: number,
  revealed: Uint8Array,
  flagged: Uint8Array,
  adj: Int8Array,
  nbrTable?: number[][]
): DeductionStep | null {
  const n = rows * cols;
  const safeSet = new Set<number>();
  const mineSet = new Set<number>();
  const clues: ClueConstraint[] = [];
  let flagCount = 0;

  for (let i = 0; i < n; i++) {
    if (flagged[i]) {
      flagCount++;
      continue;
    }
    if (!revealed[i] || adj[i] === 0) continue;
    const nbrs = nbrTable ? nbrTable[i] : getNeighbors(rows, cols, i);
    let localFlags = 0;
    const unk: number[] = [];
    for (let k = 0; k < nbrs.length; k++) {
      const nb = nbrs[k];
      if (flagged[nb]) localFlags++;
      else if (!revealed[nb]) unk.push(nb);
    }
    if (unk.length === 0) continue;
    const rem = adj[i] - localFlags;
    if (rem === 0) {
      for (let k = 0; k < unk.length; k++) safeSet.add(unk[k]);
    } else if (rem === unk.length) {
      for (let k = 0; k < unk.length; k++) mineSet.add(unk[k]);
    } else if (rem > 0 && rem < unk.length) {
      clues.push({ cells: unk, rem, mask: new Set(unk) });
    }
  }

  if (safeSet.size > 0 || mineSet.size > 0) {
    return {
      safe: Array.from(safeSet),
      mines: Array.from(mineSet),
      reason:
        safeSet.size > 0
          ? 'Deducción directa: las minas de una pista ya están marcadas.'
          : 'Deducción directa: estas casillas deben contener minas.',
    };
  }

  // Pairwise coupled subset subtraction: if A.cells ⊂ B.cells
  for (let a = 0; a < clues.length; a++) {
    const ca = clues[a];
    for (let b = 0; b < clues.length; b++) {
      if (a === b) continue;
      const cb = clues[b];
      if (ca.cells.length >= cb.cells.length) continue;
      let isSub = true;
      for (let k = 0; k < ca.cells.length; k++) {
        if (!cb.mask.has(ca.cells[k])) {
          isSub = false;
          break;
        }
      }
      if (!isSub) continue;
      const diff: number[] = [];
      for (let k = 0; k < cb.cells.length; k++) {
        const cell = cb.cells[k];
        if (!ca.mask.has(cell)) diff.push(cell);
      }
      const diffRem = cb.rem - ca.rem;
      if (diffRem === 0) {
        for (let k = 0; k < diff.length; k++) safeSet.add(diff[k]);
      } else if (diffRem === diff.length) {
        for (let k = 0; k < diff.length; k++) mineSet.add(diff[k]);
      }
    }
  }

  if (safeSet.size > 0 || mineSet.size > 0) {
    return {
      safe: Array.from(safeSet),
      mines: Array.from(mineSet),
      reason: 'Combinando dos pistas vecinas se deduce esta casilla.',
    };
  }

  // Global remaining-mine check
  const remMines = totalMines - flagCount;
  const allUnk: number[] = [];
  for (let i = 0; i < n; i++) {
    if (!revealed[i] && !flagged[i]) allUnk.push(i);
  }
  if (allUnk.length === 0) return null;

  if (remMines === 0) {
    return {
      safe: allUnk,
      mines: [],
      reason: 'Ya están marcadas todas las minas: el resto son seguras.',
    };
  }
  if (remMines === allUnk.length) {
    return {
      safe: [],
      mines: allUnk,
      reason: 'Las casillas restantes coinciden con las minas pendientes.',
    };
  }

  // Small endgame exact enumeration (<= 24 unknown cells)
  if (clues.length > 0 && allUnk.length <= 24) {
    const unkIdx = new Map<number, number>();
    for (let k = 0; k < allUnk.length; k++) unkIdx.set(allUnk[k], k);
    const cList = clues.map((c) => ({
      idx: c.cells.map((u) => unkIdx.get(u)!),
      rem: c.rem,
    }));
    const alwaysMine = new Uint8Array(allUnk.length).fill(1);
    const alwaysSafe = new Uint8Array(allUnk.length).fill(1);
    const assign = new Int8Array(allUnk.length).fill(-1);
    let sols = 0;

    function bt(pos: number, usedM: number): void {
      if (sols > 256) return;
      if (usedM > remMines || usedM + (allUnk.length - pos) < remMines) return;
      if (pos === allUnk.length) {
        for (let ci = 0; ci < cList.length; ci++) {
          const c = cList[ci];
          let s = 0;
          for (let j = 0; j < c.idx.length; j++) s += assign[c.idx[j]];
          if (s !== c.rem) return;
        }
        sols++;
        for (let k = 0; k < allUnk.length; k++) {
          if (assign[k] === 0) alwaysMine[k] = 0;
          else alwaysSafe[k] = 0;
        }
        return;
      }
      for (const val of [0, 1]) {
        assign[pos] = val;
        let ok = true;
        for (let ci = 0; ci < cList.length; ci++) {
          const c = cList[ci];
          let m = 0;
          let un = 0;
          for (let j = 0; j < c.idx.length; j++) {
            const v = assign[c.idx[j]];
            if (v === 1) m++;
            else if (v === -1) un++;
          }
          if (m > c.rem || m + un < c.rem) {
            ok = false;
            break;
          }
        }
        if (ok) bt(pos + 1, usedM + val);
        assign[pos] = -1;
      }
    }

    bt(0, 0);
    if (sols > 0 && sols <= 256) {
      const forcedSafe: number[] = [];
      const forcedMines: number[] = [];
      for (let k = 0; k < allUnk.length; k++) {
        if (alwaysSafe[k]) forcedSafe.push(allUnk[k]);
        else if (alwaysMine[k]) forcedMines.push(allUnk[k]);
      }
      if (forcedSafe.length > 0 || forcedMines.length > 0) {
        return {
          safe: forcedSafe,
          mines: forcedMines,
          reason: 'Por recuento exacto de minas restantes, esta casilla está forzada.',
        };
      }
    }
  }

  return null;
}

export function isBoardNoGuessSolvable(
  rows: number,
  cols: number,
  mines: Uint8Array,
  startIdx: number
): boolean {
  const n = rows * cols;
  let totalMines = 0;
  for (let i = 0; i < n; i++) totalMines += mines[i];
  const safeTotal = n - totalMines;

  const nbrTable: number[][] = Array.from({ length: n }, (_, i) => getNeighbors(rows, cols, i));
  const adj = computeAdjacency(rows, cols, mines);
  const revealed = new Uint8Array(n);
  const flagged = new Uint8Array(n);

  let revCount = floodReveal(rows, cols, adj, revealed, flagged, startIdx).length;
  while (revCount < safeTotal) {
    const step = deduceNextStep(rows, cols, totalMines, revealed, flagged, adj, nbrTable);
    if (!step) return false;
    for (let k = 0; k < step.mines.length; k++) {
      flagged[step.mines[k]] = 1;
    }
    for (let k = 0; k < step.safe.length; k++) {
      const opened = floodReveal(rows, cols, adj, revealed, flagged, step.safe[k]);
      revCount += opened.length;
    }
  }
  return true;
}

export function buildMinesPuzzleFromLayout(
  difficulty: DifficultyKey,
  rows: number,
  cols: number,
  mines: Uint8Array,
  startIdx: number
): MinesPuzzle {
  let totalMines = 0;
  for (let i = 0; i < mines.length; i++) totalMines += mines[i];
  return {
    difficulty,
    rows,
    cols,
    totalMines,
    mines,
    adj: computeAdjacency(rows, cols, mines),
    startIdx,
  };
}

function tryGenerate(cfg: DifficultyConfig, rng: () => number): MinesPuzzle | null {
  const { rows, cols, mines: mineCount, key } = cfg;
  const n = rows * cols;
  const startR = 1 + Math.floor(rng() * (rows - 2));
  const startC = 1 + Math.floor(rng() * (cols - 2));
  const startIdx = startR * cols + startC;

  const forbid = new Set<number>();
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      forbid.add((startR + dr) * cols + (startC + dc));
    }
  }

  const pool: number[] = [];
  for (let i = 0; i < n; i++) {
    if (!forbid.has(i)) pool.push(i);
  }
  shuffle(pool, rng);

  const mines = new Uint8Array(n);
  for (let k = 0; k < mineCount; k++) {
    mines[pool[k]] = 1;
  }

  if (!isBoardNoGuessSolvable(rows, cols, mines, startIdx)) return null;
  return buildMinesPuzzleFromLayout(key, rows, cols, mines, startIdx);
}

export function generateMinesPuzzle(seed: number, diffKey: DifficultyKey): MinesPuzzle {
  const cfg = DIFFICULTIES[diffKey];
  const rng = mulberry32((seed ^ (cfg.rows * 0x85ebca6b) ^ (cfg.mines * 0xc2b2ae35)) >>> 0);

  for (let att = 0; att < 500; att++) {
    const p = tryGenerate(cfg, rng);
    if (p) return p;
  }

  const backupRng = mulberry32((4242 + cfg.rows * 997) >>> 0);
  for (let att = 0; att < 1000; att++) {
    const p = tryGenerate(cfg, backupRng);
    if (p) return p;
  }

  throw new Error(`No se pudo generar un tablero sin suerte de Buscaminas ${cfg.rows}×${cfg.cols}`);
}

export function chordCell(
  puzzle: MinesPuzzle,
  revealed: Uint8Array,
  flagged: Uint8Array,
  idx: number
): { opened: number[]; hitMine: number | null } {
  if (!revealed[idx] || puzzle.adj[idx] === 0) return { opened: [], hitMine: null };
  const nbrs = getNeighbors(puzzle.rows, puzzle.cols, idx);
  let flagCount = 0;
  for (let k = 0; k < nbrs.length; k++) {
    if (flagged[nbrs[k]]) flagCount++;
  }
  if (flagCount !== puzzle.adj[idx]) return { opened: [], hitMine: null };

  const allOpened: number[] = [];
  for (let k = 0; k < nbrs.length; k++) {
    const nb = nbrs[k];
    if (revealed[nb] || flagged[nb]) continue;
    if (puzzle.mines[nb]) {
      return { opened: allOpened, hitMine: nb };
    }
    const opened = floodReveal(puzzle.rows, puzzle.cols, puzzle.adj, revealed, flagged, nb);
    for (let j = 0; j < opened.length; j++) allOpened.push(opened[j]);
  }
  return { opened: allOpened, hitMine: null };
}

export function getMinesHint(
  puzzle: MinesPuzzle,
  revealed: Uint8Array,
  flagged: Uint8Array
): MinesHint | null {
  const { rows, cols, totalMines, mines, adj, startIdx } = puzzle;
  const n = rows * cols;

  // Report wrongly flagged cells first
  for (let i = 0; i < n; i++) {
    if (flagged[i] && !mines[i]) {
      return {
        type: 'unflag',
        index: i,
        reason: 'Esta bandera está colocada en una casilla segura.',
      };
    }
  }

  if (!revealed[startIdx]) {
    return {
      type: 'reveal',
      index: startIdx,
      reason: 'Empieza abriendo la casilla segura marcada.',
    };
  }

  const step = deduceNextStep(rows, cols, totalMines, revealed, flagged, adj);
  if (step) {
    if (step.safe.length > 0) {
      return { type: 'reveal', index: step.safe[0], reason: step.reason };
    }
    if (step.mines.length > 0) {
      return { type: 'flag', index: step.mines[0], reason: step.reason };
    }
  }
  return null;
}
