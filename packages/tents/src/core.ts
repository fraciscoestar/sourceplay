import { mulberry32 } from './rng';

export type DifficultyKey = 'facil' | 'medio' | 'dificil' | 'experto';

export interface DifficultyConfig {
  key: DifficultyKey;
  label: string;
  sub: string;
  size: number;
  minTrees: number;
  maxTrees: number;
}

export const DIFFICULTIES: Record<DifficultyKey, DifficultyConfig> = {
  facil: { key: 'facil', label: 'Fácil', sub: '6×6', size: 6, minTrees: 6, maxTrees: 7 },
  medio: { key: 'medio', label: 'Medio', sub: '8×8', size: 8, minTrees: 11, maxTrees: 13 },
  dificil: { key: 'dificil', label: 'Difícil', sub: '10×10', size: 10, minTrees: 18, maxTrees: 21 },
  experto: { key: 'experto', label: 'Experto', sub: '12×12', size: 12, minTrees: 25, maxTrees: 29 },
};

export const DIFF_ORDER: DifficultyKey[] = ['facil', 'medio', 'dificil', 'experto'];

// board[i]: 0 = empty, 1 = tent, 2 = grass (for non-tree cells)
export type TentsCell = 0 | 1 | 2;

export interface TentsPuzzle {
  difficulty: DifficultyKey;
  size: number;
  trees: Uint8Array; // 1 = tree, 0 = open
  solution: Uint8Array; // 1 = tent, 0 = open/tree
  rowClues: number[];
  colClues: number[];
  treeCount: number;
}

export interface TentsHint {
  type: 'tent' | 'grass' | 'remove';
  index: number;
  row: number;
  col: number;
  reason: string;
}

export interface TentsEvaluation {
  tentConflicts: Uint8Array; // touching tents or tents without adj tree
  rowCounts: number[];
  colCounts: number[];
  rowStatus: Int8Array; // -1 under, 0 exact, 1 over
  colStatus: Int8Array;
  tentCount: number;
  solved: boolean;
}

const ORTHO: ReadonlyArray<readonly [number, number]> = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
];

const EIGHT: ReadonlyArray<readonly [number, number]> = [
  [-1, -1], [-1, 0], [-1, 1],
  [0, -1],           [0, 1],
  [1, -1],  [1, 0],  [1, 1],
];

function shuffle<T>(arr: T[], rng: () => number): void {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
}

export function hasPerfectTreeTentMatching(
  n: number,
  trees: ArrayLike<number>,
  tents: ArrayLike<number>
): boolean {
  const treeList: number[] = [];
  const tentIdxMap = new Int32Array(n * n).fill(-1);
  let tentTotal = 0;
  for (let i = 0; i < n * n; i++) {
    if (trees[i] === 1) treeList.push(i);
    if (tents[i] === 1) tentIdxMap[i] = tentTotal++;
  }
  if (treeList.length !== tentTotal) return false;

  const adj: number[][] = treeList.map((ti) => {
    const r = Math.floor(ti / n);
    const c = ti % n;
    const list: number[] = [];
    for (const [dr, dc] of ORTHO) {
      const nr = r + dr;
      const nc = c + dc;
      if (nr >= 0 && nr < n && nc >= 0 && nc < n) {
        const id = tentIdxMap[nr * n + nc];
        if (id >= 0) list.push(id);
      }
    }
    return list;
  });

  const matchTent = new Int32Array(tentTotal).fill(-1);
  const seen = new Int32Array(tentTotal);
  let stamp = 0;

  const tryAugment = (u: number): boolean => {
    const nbrs = adj[u];
    for (let k = 0; k < nbrs.length; k++) {
      const v = nbrs[k];
      if (seen[v] === stamp) continue;
      seen[v] = stamp;
      if (matchTent[v] === -1 || tryAugment(matchTent[v])) {
        matchTent[v] = u;
        return true;
      }
    }
    return false;
  };

  for (let u = 0; u < treeList.length; u++) {
    stamp++;
    if (!tryAugment(u)) return false;
  }
  return true;
}

// Check upper bound of non-adjacent tents placeable in a 1D slice of unknowns
function maxPack1D(state: Uint8Array, start: number, stride: number, n: number): number {
  let cap = 0;
  let run = 0;
  for (let i = 0; i < n; i++) {
    if (state[start + i * stride] === 0) run++;
    else {
      if (run > 0) {
        cap += (run + 1) >> 1;
        run = 0;
      }
    }
  }
  if (run > 0) cap += (run + 1) >> 1;
  return cap;
}

export function solveTentsCount(
  n: number,
  trees: ArrayLike<number>,
  rowClues: readonly number[],
  colClues: readonly number[],
  maxSol: number = 2,
  nodeLimit: number = 12000
): { count: number; aborted: boolean } {
  const total = n * n;
  const state = new Uint8Array(total); // 0 = unk, 1 = tent, 2 = grass/tree
  const treeCells: number[] = [];
  const treeAdj: number[][] = [];
  const cellHasTree = new Uint8Array(total);

  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const idx = r * n + c;
      if (trees[idx] === 1) {
        state[idx] = 2;
        treeCells.push(idx);
        const nbrs: number[] = [];
        for (const [dr, dc] of ORTHO) {
          const nr = r + dr;
          const nc = c + dc;
          if (nr >= 0 && nr < n && nc >= 0 && nc < n && trees[nr * n + nc] === 0) {
            const ni = nr * n + nc;
            nbrs.push(ni);
            cellHasTree[ni] = 1;
          }
        }
        treeAdj.push(nbrs);
      }
    }
  }

  for (let i = 0; i < total; i++) {
    if (trees[i] === 0 && cellHasTree[i] === 0) state[i] = 2;
  }

  const trail: number[] = [];
  let count = 0;
  let nodes = 0;
  let aborted = false;

  const setVal = (idx: number, v: 1 | 2): boolean => {
    const cur = state[idx];
    if (cur === v) return true;
    if (cur !== 0) return false;
    state[idx] = v;
    trail.push(idx);
    if (v === 1) {
      const r = Math.floor(idx / n);
      const c = idx % n;
      for (const [dr, dc] of EIGHT) {
        const nr = r + dr;
        const nc = c + dc;
        if (nr >= 0 && nr < n && nc >= 0 && nc < n) {
          const ni = nr * n + nc;
          if (state[ni] === 1) return false;
          if (state[ni] === 0) {
            state[ni] = 2;
            trail.push(ni);
          }
        }
      }
    }
    return true;
  };

  const propagate = (): boolean => {
    let changed = true;
    while (changed) {
      changed = false;
      // Row constraints
      for (let r = 0; r < n; r++) {
        let tents = 0;
        let unk = 0;
        for (let c = 0; c < n; c++) {
          const s = state[r * n + c];
          if (s === 1) tents++;
          else if (s === 0) unk++;
        }
        const need = rowClues[r] - tents;
        if (need < 0 || need > unk) return false;
        if (need === 0 && unk > 0) {
          for (let c = 0; c < n; c++) {
            const idx = r * n + c;
            if (state[idx] === 0) {
              if (!setVal(idx, 2)) return false;
              changed = true;
            }
          }
        } else if (need > 0) {
          const cap = maxPack1D(state, r * n, 1, n);
          if (cap < need) return false;
          if (need === unk) {
            for (let c = 0; c < n; c++) {
              const idx = r * n + c;
              if (state[idx] === 0) {
                if (!setVal(idx, 1)) return false;
                changed = true;
              }
            }
          } else if (cap === need) {
            // Forced odd-length runs in row
            let c = 0;
            while (c < n) {
              if (state[r * n + c] !== 0) { c++; continue; }
              let end = c;
              while (end < n && state[r * n + end] === 0) end++;
              const len = end - c;
              if (len % 2 === 1) {
                for (let k = c; k < end; k += 2) {
                  if (!setVal(r * n + k, 1)) return false;
                  changed = true;
                }
              }
              c = end;
            }
          }
        }
      }

      // Column constraints
      for (let c = 0; c < n; c++) {
        let tents = 0;
        let unk = 0;
        for (let r = 0; r < n; r++) {
          const s = state[r * n + c];
          if (s === 1) tents++;
          else if (s === 0) unk++;
        }
        const need = colClues[c] - tents;
        if (need < 0 || need > unk) return false;
        if (need === 0 && unk > 0) {
          for (let r = 0; r < n; r++) {
            const idx = r * n + c;
            if (state[idx] === 0) {
              if (!setVal(idx, 2)) return false;
              changed = true;
            }
          }
        } else if (need > 0) {
          const cap = maxPack1D(state, c, n, n);
          if (cap < need) return false;
          if (need === unk) {
            for (let r = 0; r < n; r++) {
              const idx = r * n + c;
              if (state[idx] === 0) {
                if (!setVal(idx, 1)) return false;
                changed = true;
              }
            }
          } else if (cap === need) {
            let r = 0;
            while (r < n) {
              if (state[r * n + c] !== 0) { r++; continue; }
              let end = r;
              while (end < n && state[end * n + c] === 0) end++;
              const len = end - r;
              if (len % 2 === 1) {
                for (let k = r; k < end; k += 2) {
                  if (!setVal(k * n + c, 1)) return false;
                  changed = true;
                }
              }
              r = end;
            }
          }
        }
      }

      // Tree feasibility & single-liberty forcing
      for (let t = 0; t < treeAdj.length; t++) {
        const nbrs = treeAdj[t];
        let hasTent = false;
        let unk = 0;
        let lastUnk = -1;
        for (let k = 0; k < nbrs.length; k++) {
          const s = state[nbrs[k]];
          if (s === 1) { hasTent = true; break; }
          if (s === 0) { unk++; lastUnk = nbrs[k]; }
        }
        if (!hasTent) {
          if (unk === 0) return false;
          if (unk === 1) {
            if (!setVal(lastUnk, 1)) return false;
            changed = true;
          }
        }
      }
    }
    return true;
  };

  const dfs = (): void => {
    if (count >= maxSol || aborted) return;
    if (++nodes > nodeLimit) {
      aborted = true;
      return;
    }

    const mark = trail.length;
    if (!propagate()) {
      while (trail.length > mark) state[trail.pop()!] = 0;
      return;
    }

    // Choose unknown cell in most-constrained line or tree
    let pick = -1;
    let bestSlack = 1000;
    for (let r = 0; r < n; r++) {
      let tents = 0;
      let unk = 0;
      let firstUnk = -1;
      for (let c = 0; c < n; c++) {
        const s = state[r * n + c];
        if (s === 1) tents++;
        else if (s === 0) { unk++; if (firstUnk < 0) firstUnk = r * n + c; }
      }
      if (unk > 0) {
        const slack = Math.min(unk - (rowClues[r] - tents), rowClues[r] - tents);
        if (slack < bestSlack) { bestSlack = slack; pick = firstUnk; }
      }
    }
    for (let c = 0; c < n; c++) {
      let tents = 0;
      let unk = 0;
      let firstUnk = -1;
      for (let r = 0; r < n; r++) {
        const s = state[r * n + c];
        if (s === 1) tents++;
        else if (s === 0) { unk++; if (firstUnk < 0) firstUnk = r * n + c; }
      }
      if (unk > 0) {
        const slack = Math.min(unk - (colClues[c] - tents), colClues[c] - tents);
        if (slack < bestSlack) { bestSlack = slack; pick = firstUnk; }
      }
    }

    if (pick < 0) {
      // All cells decided — verify exact 1-to-1 tree/tent matching!
      const tents = new Uint8Array(total);
      for (let i = 0; i < total; i++) if (state[i] === 1) tents[i] = 1;
      if (hasPerfectTreeTentMatching(n, trees, tents)) {
        count++;
      }
      while (trail.length > mark) state[trail.pop()!] = 0;
      return;
    }

    const m1 = trail.length;
    if (setVal(pick, 1)) dfs();
    while (trail.length > m1) state[trail.pop()!] = 0;

    if (count < maxSol && !aborted) {
      const m2 = trail.length;
      if (setVal(pick, 2)) dfs();
      while (trail.length > m2) state[trail.pop()!] = 0;
    }

    while (trail.length > mark) state[trail.pop()!] = 0;
  };

  dfs();
  return { count, aborted };
}

export function generateTentsPuzzle(seed: number, diffKey: DifficultyKey): TentsPuzzle {
  const cfg = DIFFICULTIES[diffKey];
  const n = cfg.size;
  const total = n * n;
  const rng = mulberry32((seed ^ Math.imul(n, 0x85ebca6b)) >>> 0);

  for (let att = 0; att < 260; att++) {
    const targetTrees = cfg.minTrees + Math.floor(rng() * (cfg.maxTrees - cfg.minTrees + 1));
    const order = Array.from({ length: total }, (_, i) => i);
    shuffle(order, rng);

    const trees = new Uint8Array(total);
    const tents = new Uint8Array(total);
    const blocked = new Uint8Array(total);
    let placed = 0;

    for (let k = 0; k < order.length && placed < targetTrees; k++) {
      const ti = order[k];
      if (blocked[ti] || trees[ti]) continue;
      const r = Math.floor(ti / n);
      const c = ti % n;

      // Pick an available orthogonal neighbor for its paired tree
      const treeCands: number[] = [];
      for (const [dr, dc] of ORTHO) {
        const nr = r + dr;
        const nc = c + dc;
        if (nr >= 0 && nr < n && nc >= 0 && nc < n) {
          const ni = nr * n + nc;
          if (!trees[ni] && !tents[ni]) treeCands.push(ni);
        }
      }
      if (treeCands.length === 0) continue;
      const treePos = treeCands[Math.floor(rng() * treeCands.length)];

      tents[ti] = 1;
      trees[treePos] = 1;
      placed++;
      for (const [dr, dc] of EIGHT) {
        const nr = r + dr;
        const nc = c + dc;
        if (nr >= 0 && nr < n && nc >= 0 && nc < n) blocked[nr * n + nc] = 1;
      }
      blocked[ti] = 1;
    }

    if (placed < cfg.minTrees) continue;

    const rowClues = new Array<number>(n).fill(0);
    const colClues = new Array<number>(n).fill(0);
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (tents[r * n + c] === 1) {
          rowClues[r]++;
          colClues[c]++;
        }
      }
    }

    const res = solveTentsCount(n, trees, rowClues, colClues, 2, 10000);
    if (!res.aborted && res.count === 1) {
      return {
        difficulty: diffKey,
        size: n,
        trees,
        solution: tents,
        rowClues,
        colClues,
        treeCount: placed,
      };
    }
  }

  // Guaranteed deterministic fallback (checkerboard-spaced pairs)
  const trees = new Uint8Array(total);
  const tents = new Uint8Array(total);
  let placed = 0;
  for (let r = 0; r < n; r += 2) {
    for (let c = 0; c < n - 1; c += 2) {
      if (placed >= cfg.minTrees) break;
      tents[r * n + c] = 1;
      trees[r * n + c + 1] = 1;
      placed++;
    }
  }
  const rowClues = new Array<number>(n).fill(0);
  const colClues = new Array<number>(n).fill(0);
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (tents[r * n + c] === 1) {
        rowClues[r]++;
        colClues[c]++;
      }
    }
  }
  return { difficulty: diffKey, size: n, trees, solution: tents, rowClues, colClues, treeCount: placed };
}

export function evaluateTents(puzzle: TentsPuzzle, board: ArrayLike<number>): TentsEvaluation {
  const n = puzzle.size;
  const total = n * n;
  const tentConflicts = new Uint8Array(total);
  const rowCounts = new Array<number>(n).fill(0);
  const colCounts = new Array<number>(n).fill(0);
  const tentsOnly = new Uint8Array(total);
  let tentCount = 0;
  let anyConflict = false;

  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const idx = r * n + c;
      if (puzzle.trees[idx] === 1 || board[idx] !== 1) continue;
      tentsOnly[idx] = 1;
      tentCount++;
      rowCounts[r]++;
      colCounts[c]++;

      let adjTree = false;
      for (const [dr, dc] of ORTHO) {
        const nr = r + dr;
        const nc = c + dc;
        if (nr >= 0 && nr < n && nc >= 0 && nc < n && puzzle.trees[nr * n + nc] === 1) {
          adjTree = true;
          break;
        }
      }
      if (!adjTree) {
        tentConflicts[idx] = 1;
        anyConflict = true;
      }

      for (const [dr, dc] of EIGHT) {
        const nr = r + dr;
        const nc = c + dc;
        if (nr >= 0 && nr < n && nc >= 0 && nc < n) {
          const ni = nr * n + nc;
          if (puzzle.trees[ni] === 0 && board[ni] === 1) {
            tentConflicts[idx] = 1;
            tentConflicts[ni] = 1;
            anyConflict = true;
          }
        }
      }
    }
  }

  const rowStatus = new Int8Array(n);
  const colStatus = new Int8Array(n);
  let countsOk = true;
  for (let i = 0; i < n; i++) {
    if (rowCounts[i] === puzzle.rowClues[i]) rowStatus[i] = 0;
    else if (rowCounts[i] > puzzle.rowClues[i]) { rowStatus[i] = 1; countsOk = false; }
    else { rowStatus[i] = -1; countsOk = false; }

    if (colCounts[i] === puzzle.colClues[i]) colStatus[i] = 0;
    else if (colCounts[i] > puzzle.colClues[i]) { colStatus[i] = 1; countsOk = false; }
    else { colStatus[i] = -1; countsOk = false; }
  }

  const solved =
    !anyConflict &&
    countsOk &&
    tentCount === puzzle.treeCount &&
    hasPerfectTreeTentMatching(n, puzzle.trees, tentsOnly);

  return { tentConflicts, rowCounts, colCounts, rowStatus, colStatus, tentCount, solved };
}

export function getTentsHint(puzzle: TentsPuzzle, board: ArrayLike<number>): TentsHint | null {
  const n = puzzle.size;
  const total = n * n;
  const sol = puzzle.solution;

  for (let i = 0; i < total; i++) {
    if (puzzle.trees[i] === 0 && board[i] === 1 && sol[i] === 0) {
      return {
        type: 'remove',
        index: i,
        row: Math.floor(i / n),
        col: i % n,
        reason: 'Esta tienda no pertenece a la solución.',
      };
    }
  }

  // Row/col full or exhausted hints
  for (let r = 0; r < n; r++) {
    let tents = 0;
    const unk: number[] = [];
    for (let c = 0; c < n; c++) {
      const idx = r * n + c;
      if (puzzle.trees[idx]) continue;
      if (board[idx] === 1) tents++;
      else if (board[idx] === 0) unk.push(idx);
    }
    if (tents === puzzle.rowClues[r] && unk.length > 0) {
      const target = unk.find((id) => sol[id] === 0);
      if (target !== undefined) {
        return {
          type: 'grass',
          index: target,
          row: Math.floor(target / n),
          col: target % n,
          reason: `La fila ${r + 1} ya completó sus tiendas; marca hierba aquí.`,
        };
      }
    }
    if (tents + unk.length === puzzle.rowClues[r] && unk.length > 0) {
      const target = unk.find((id) => sol[id] === 1);
      if (target !== undefined) {
        return {
          type: 'tent',
          index: target,
          row: Math.floor(target / n),
          col: target % n,
          reason: `La fila ${r + 1} necesita una tienda en esta casilla.`,
        };
      }
    }
  }

  for (let c = 0; c < n; c++) {
    let tents = 0;
    const unk: number[] = [];
    for (let r = 0; r < n; r++) {
      const idx = r * n + c;
      if (puzzle.trees[idx]) continue;
      if (board[idx] === 1) tents++;
      else if (board[idx] === 0) unk.push(idx);
    }
    if (tents === puzzle.colClues[c] && unk.length > 0) {
      const target = unk.find((id) => sol[id] === 0);
      if (target !== undefined) {
        return {
          type: 'grass',
          index: target,
          row: Math.floor(target / n),
          col: target % n,
          reason: `La columna ${c + 1} ya completó sus tiendas; marca hierba aquí.`,
        };
      }
    }
    if (tents + unk.length === puzzle.colClues[c] && unk.length > 0) {
      const target = unk.find((id) => sol[id] === 1);
      if (target !== undefined) {
        return {
          type: 'tent',
          index: target,
          row: Math.floor(target / n),
          col: target % n,
          reason: `La columna ${c + 1} necesita una tienda en esta casilla.`,
        };
      }
    }
  }

  // Fallback next missing tent
  for (let i = 0; i < total; i++) {
    if (puzzle.trees[i] === 0 && sol[i] === 1 && board[i] !== 1) {
      return {
        type: 'tent',
        index: i,
        row: Math.floor(i / n),
        col: i % n,
        reason: 'Coloca una tienda aquí para avanzar hacia la solución única.',
      };
    }
  }
  return null;
}
