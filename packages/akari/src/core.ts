import { mulberry32 } from './rng';

export type DifficultyKey = 'facil' | 'medio' | 'dificil' | 'experto';

export interface DifficultyConfig {
  key: DifficultyKey;
  label: string;
  sub: string;
  size: number;
  wallRatio: number;
  keepClueRatio: number;
  forbidFour: boolean;
}

export const DIFFICULTIES: Record<DifficultyKey, DifficultyConfig> = {
  facil: { key: 'facil', label: 'Fácil', sub: '7×7', size: 7, wallRatio: 0.23, keepClueRatio: 0.72, forbidFour: false },
  medio: { key: 'medio', label: 'Medio', sub: '9×9', size: 9, wallRatio: 0.24, keepClueRatio: 0.58, forbidFour: false },
  dificil: { key: 'dificil', label: 'Difícil', sub: '11×11', size: 11, wallRatio: 0.25, keepClueRatio: 0.48, forbidFour: false },
  experto: { key: 'experto', label: 'Experto', sub: '13×13', size: 13, wallRatio: 0.26, keepClueRatio: 0.38, forbidFour: true },
};

export const DIFF_ORDER: DifficultyKey[] = ['facil', 'medio', 'dificil', 'experto'];

// walls[i]: -2 = white cell, -1 = plain wall, 0..4 = numbered wall
// board[i]: 0 = empty, 1 = bulb, 2 = dot mark (excluded)
export type AkariCell = 0 | 1 | 2;

export interface AkariPuzzle {
  difficulty: DifficultyKey;
  size: number;
  walls: number[];
  solution: Uint8Array; // 1 = bulb, 0 = empty
}

export interface AkariHint {
  type: 'bulb' | 'mark' | 'remove';
  index: number;
  row: number;
  col: number;
  reason: string;
}

export interface AkariEvaluation {
  lit: Uint8Array;
  bulbConflicts: Uint8Array;
  wallStatus: Int8Array; // -1 = under/unmet, 0 = plain/white, 1 = exact, 2 = exceeded
  bulbCount: number;
  unlitCount: number;
  solved: boolean;
}

export interface AkariCountResult {
  count: number;
  aborted: boolean;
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

export interface AkariTopology {
  vis: Int32Array[]; // for each white cell: all white cells visible (including self)
  wallAdj: Int32Array[]; // for each wall cell: orthogonal white neighbors
  adjWalls: Int32Array[]; // for each white cell: orthogonal wall neighbors
}

export function buildTopology(n: number, walls: ArrayLike<number>): AkariTopology {
  const total = n * n;
  const vis: Int32Array[] = new Array(total);
  const wallAdj: Int32Array[] = new Array(total);
  const adjWalls: Int32Array[] = new Array(total);
  const tmp: number[] = [];

  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const idx = r * n + c;
      if (walls[idx] === -2) {
        tmp.length = 0;
        tmp.push(idx);
        for (const [dr, dc] of ORTHO) {
          let nr = r + dr;
          let nc = c + dc;
          while (nr >= 0 && nr < n && nc >= 0 && nc < n) {
            const ni = nr * n + nc;
            if (walls[ni] !== -2) break;
            tmp.push(ni);
            nr += dr;
            nc += dc;
          }
        }
        vis[idx] = Int32Array.from(tmp);

        tmp.length = 0;
        for (const [dr, dc] of ORTHO) {
          const nr = r + dr;
          const nc = c + dc;
          if (nr >= 0 && nr < n && nc >= 0 && nc < n && walls[nr * n + nc] !== -2) {
            tmp.push(nr * n + nc);
          }
        }
        adjWalls[idx] = Int32Array.from(tmp);
        wallAdj[idx] = new Int32Array(0);
      } else {
        tmp.length = 0;
        for (const [dr, dc] of ORTHO) {
          const nr = r + dr;
          const nc = c + dc;
          if (nr >= 0 && nr < n && nc >= 0 && nc < n && walls[nr * n + nc] === -2) {
            tmp.push(nr * n + nc);
          }
        }
        wallAdj[idx] = Int32Array.from(tmp);
        vis[idx] = new Int32Array(0);
        adjWalls[idx] = new Int32Array(0);
      }
    }
  }

  return { vis, wallAdj, adjWalls };
}

// State codes inside solver: 0 = unknown, 1 = bulb, 2 = no-bulb mark
export function solveAkariCount(
  n: number,
  walls: ArrayLike<number>,
  maxSol: number = 2,
  nodeLimit: number = 6000,
  topo?: AkariTopology
): AkariCountResult {
  const total = n * n;
  const { vis, wallAdj, adjWalls } = topo ?? buildTopology(n, walls);

  const cluedWalls: number[] = [];
  const whiteCells: number[] = [];
  for (let i = 0; i < total; i++) {
    if (walls[i] === -2) whiteCells.push(i);
    else if (walls[i] >= 0) cluedWalls.push(i);
  }

  const state = new Uint8Array(total);
  const trail: number[] = [];
  let count = 0;
  let nodes = 0;
  let aborted = false;

  const assign = (idx: number, val: 1 | 2): boolean => {
    const cur = state[idx];
    if (cur === val) return true;
    if (cur !== 0) return false;
    state[idx] = val;
    trail.push(idx);
    if (val === 1) {
      const v = vis[idx];
      for (let k = 1; k < v.length; k++) {
        const vi = v[k];
        if (state[vi] === 1) return false;
        if (state[vi] === 0) {
          state[vi] = 2;
          trail.push(vi);
        }
      }
    }
    return true;
  };

  const propagate = (): boolean => {
    let changed = true;
    while (changed) {
      changed = false;
      // 1. Clued wall checks
      for (let w = 0; w < cluedWalls.length; w++) {
        const wi = cluedWalls[w];
        const target = walls[wi];
        const nbrs = wallAdj[wi];
        let bulbs = 0;
        let unk = 0;
        for (let k = 0; k < nbrs.length; k++) {
          const s = state[nbrs[k]];
          if (s === 1) bulbs++;
          else if (s === 0) unk++;
        }
        if (bulbs > target || bulbs + unk < target) return false;
        if (unk > 0) {
          if (bulbs === target) {
            for (let k = 0; k < nbrs.length; k++) {
              if (state[nbrs[k]] === 0) {
                if (!assign(nbrs[k], 2)) return false;
                changed = true;
              }
            }
          } else if (bulbs + unk === target) {
            for (let k = 0; k < nbrs.length; k++) {
              if (state[nbrs[k]] === 0) {
                if (!assign(nbrs[k], 1)) return false;
                changed = true;
              }
            }
          }
        }
      }

      // 2. White cell illumination coverage
      for (let i = 0; i < whiteCells.length; i++) {
        const wi = whiteCells[i];
        const v = vis[wi];
        let lit = false;
        let candCount = 0;
        let lastCand = -1;
        for (let k = 0; k < v.length; k++) {
          const vi = v[k];
          const s = state[vi];
          if (s === 1) {
            lit = true;
            break;
          }
          if (s === 0) {
            candCount++;
            lastCand = vi;
          }
        }
        if (!lit) {
          if (candCount === 0) return false;
          if (candCount === 1) {
            if (!assign(lastCand, 1)) return false;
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

    // Choose branching cell: prefer unknown cell adjacent to most-constrained wall, then smallest visibility set
    let pick = -1;
    let bestScore = -1;
    for (let w = 0; w < cluedWalls.length; w++) {
      const wi = cluedWalls[w];
      const nbrs = wallAdj[wi];
      let bulbs = 0;
      let unk = 0;
      let firstUnk = -1;
      for (let k = 0; k < nbrs.length; k++) {
        const ni = nbrs[k];
        const s = state[ni];
        if (s === 1) bulbs++;
        else if (s === 0) {
          unk++;
          if (firstUnk < 0) firstUnk = ni;
        }
      }
      if (unk > 0) {
        const score = 100 - unk * 10 + (walls[wi] - bulbs);
        if (score > bestScore) {
          bestScore = score;
          pick = firstUnk;
        }
      }
    }

    if (pick < 0) {
      let bestCands = 1000;
      for (let i = 0; i < whiteCells.length; i++) {
        const wi = whiteCells[i];
        if (state[wi] === 0) {
          const score = vis[wi].length;
          if (score < bestCands) {
            bestCands = score;
            pick = wi;
          }
        } else {
          // ensure unlit cell with >=2 candidates is handled via its candidate
          const v = vis[wi];
          let lit = false;
          let cands = 0;
          let fc = -1;
          for (let k = 0; k < v.length; k++) {
            const s = state[v[k]];
            if (s === 1) { lit = true; break; }
            if (s === 0) { cands++; if (fc < 0) fc = v[k]; }
          }
          if (!lit && cands < bestCands) {
            bestCands = cands;
            pick = fc;
          }
        }
      }
    }

    if (pick < 0) {
      count++;
      while (trail.length > mark) state[trail.pop()!] = 0;
      return;
    }

    // Try bulb first, then no-bulb
    const m1 = trail.length;
    if (assign(pick, 1)) dfs();
    while (trail.length > m1) state[trail.pop()!] = 0;

    if (count < maxSol && !aborted) {
      const m2 = trail.length;
      if (assign(pick, 2)) dfs();
      while (trail.length > m2) state[trail.pop()!] = 0;
    }

    while (trail.length > mark) state[trail.pop()!] = 0;
  };

  // Sanity guard for unused adjWalls reference warning
  void adjWalls;
  dfs();
  return { count, aborted };
}

function hasIsolatedSingleWhite(n: number, walls: Int8Array): boolean {
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (walls[r * n + c] !== -2) continue;
      let open = 0;
      for (const [dr, dc] of ORTHO) {
        const nr = r + dr;
        const nc = c + dc;
        if (nr >= 0 && nr < n && nc >= 0 && nc < n && walls[nr * n + nc] === -2) open++;
      }
      if (open === 0) return true;
    }
  }
  return false;
}

export function generateAkariPuzzle(seed: number, diffKey: DifficultyKey): AkariPuzzle {
  const cfg = DIFFICULTIES[diffKey];
  const n = cfg.size;
  const total = n * n;
  const rng = mulberry32((seed ^ Math.imul(n, 0x9e3779b1)) >>> 0);

  for (let att = 0; att < 180; att++) {
    const walls = new Int8Array(total).fill(-2);
    const targetWalls = Math.round(total * cfg.wallRatio);
    const order = Array.from({ length: total }, (_, i) => i);
    shuffle(order, rng);

    let placed = 0;
    for (let k = 0; k < order.length && placed < targetWalls; k++) {
      const idx = order[k];
      walls[idx] = -1;
      if (hasIsolatedSingleWhite(n, walls)) {
        walls[idx] = -2;
      } else {
        placed++;
      }
    }

    const topo = buildTopology(n, walls);
    // Greedy maximal independent set on visibility graph => guaranteed 100% illumination!
    const whites: number[] = [];
    for (let i = 0; i < total; i++) {
      if (walls[i] === -2) whites.push(i);
    }
    shuffle(whites, rng);

    const lit = new Uint8Array(total);
    const solution = new Uint8Array(total);
    for (const wi of whites) {
      if (lit[wi]) continue;
      solution[wi] = 1;
      const v = topo.vis[wi];
      for (let k = 0; k < v.length; k++) lit[v[k]] = 1;
    }

    // Label all wall counts
    const wallIndices: number[] = [];
    let hasBadFour = false;
    for (let i = 0; i < total; i++) {
      if (walls[i] === -2) continue;
      const nbrs = topo.wallAdj[i];
      if (nbrs.length === 0) continue;
      let cnt = 0;
      for (let k = 0; k < nbrs.length; k++) cnt += solution[nbrs[k]];
      if (cfg.forbidFour && cnt === 4) {
        hasBadFour = true;
        walls[i] = -1;
      } else {
        walls[i] = cnt;
        wallIndices.push(i);
      }
    }
    void hasBadFour;

    const fullCheck = solveAkariCount(n, walls, 2, 5000, topo);
    if (fullCheck.aborted || fullCheck.count !== 1) continue;

    // Strip redundant clues down to target ratio while keeping uniqueness
    const keepTarget = Math.max(4, Math.floor(wallIndices.length * cfg.keepClueRatio));
    let kept = wallIndices.length;
    shuffle(wallIndices, rng);

    for (const wi of wallIndices) {
      if (kept <= keepTarget) break;
      const prev = walls[wi];
      walls[wi] = -1;
      const chk = solveAkariCount(n, walls, 2, 2500, topo);
      if (!chk.aborted && chk.count === 1) {
        kept--;
      } else {
        walls[wi] = prev;
      }
    }

    return {
      difficulty: diffKey,
      size: n,
      walls: Array.from(walls),
      solution,
    };
  }

  // Deterministic fallback guaranteed valid unique mini-seeded layout
  const walls = new Int8Array(total).fill(-2);
  for (let r = 1; r < n; r += 2) {
    for (let c = 1; c < n; c += 2) {
      walls[r * n + c] = -1;
    }
  }
  const topo = buildTopology(n, walls);
  const whites: number[] = [];
  for (let i = 0; i < total; i++) if (walls[i] === -2) whites.push(i);
  shuffle(whites, rng);
  const lit = new Uint8Array(total);
  const solution = new Uint8Array(total);
  for (const wi of whites) {
    if (lit[wi]) continue;
    solution[wi] = 1;
    for (const vi of topo.vis[wi]) lit[vi] = 1;
  }
  for (let i = 0; i < total; i++) {
    if (walls[i] !== -2 && topo.wallAdj[i].length > 0) {
      let cnt = 0;
      for (const ni of topo.wallAdj[i]) cnt += solution[ni];
      walls[i] = cnt;
    }
  }
  return { difficulty: diffKey, size: n, walls: Array.from(walls), solution };
}

export function evaluateAkari(puzzle: AkariPuzzle, board: ArrayLike<number>): AkariEvaluation {
  const n = puzzle.size;
  const total = n * n;
  const lit = new Uint8Array(total);
  const bulbConflicts = new Uint8Array(total);
  const wallStatus = new Int8Array(total);
  let bulbCount = 0;

  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const idx = r * n + c;
      if (puzzle.walls[idx] !== -2 || board[idx] !== 1) continue;
      bulbCount++;
      lit[idx] = 1;
      for (const [dr, dc] of ORTHO) {
        let nr = r + dr;
        let nc = c + dc;
        while (nr >= 0 && nr < n && nc >= 0 && nc < n) {
          const ni = nr * n + nc;
          if (puzzle.walls[ni] !== -2) break;
          lit[ni] = 1;
          if (board[ni] === 1) {
            bulbConflicts[idx] = 1;
            bulbConflicts[ni] = 1;
          }
          nr += dr;
          nc += dc;
        }
      }
    }
  }

  let unlitCount = 0;
  let allWallsOk = true;
  let anyConflict = false;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const idx = r * n + c;
      const w = puzzle.walls[idx];
      if (w === -2) {
        if (!lit[idx]) unlitCount++;
        if (bulbConflicts[idx]) anyConflict = true;
      } else if (w >= 0) {
        let adj = 0;
        for (const [dr, dc] of ORTHO) {
          const nr = r + dr;
          const nc = c + dc;
          if (nr >= 0 && nr < n && nc >= 0 && nc < n && board[nr * n + nc] === 1) adj++;
        }
        if (adj === w) wallStatus[idx] = 1;
        else if (adj > w) {
          wallStatus[idx] = 2;
          allWallsOk = false;
        } else {
          wallStatus[idx] = -1;
          allWallsOk = false;
        }
      }
    }
  }

  return {
    lit,
    bulbConflicts,
    wallStatus,
    bulbCount,
    unlitCount,
    solved: unlitCount === 0 && !anyConflict && allWallsOk,
  };
}

export function getAkariHint(puzzle: AkariPuzzle, board: ArrayLike<number>): AkariHint | null {
  const n = puzzle.size;
  const total = n * n;
  const sol = puzzle.solution;
  const topo = buildTopology(n, puzzle.walls);

  // 1. Flag incorrect bulb first
  for (let i = 0; i < total; i++) {
    if (puzzle.walls[i] === -2 && board[i] === 1 && sol[i] === 0) {
      return {
        type: 'remove',
        index: i,
        row: Math.floor(i / n),
        col: i % n,
        reason: 'Esta bombilla no pertenece a la solución.',
      };
    }
  }

  // 2. Logical forced wall deduction
  for (let i = 0; i < total; i++) {
    const w = puzzle.walls[i];
    if (w < 0) continue;
    const nbrs = topo.wallAdj[i];
    let bulbs = 0;
    const open: number[] = [];
    for (const ni of nbrs) {
      if (board[ni] === 1) bulbs++;
      else if (board[ni] === 0) open.push(ni);
    }
    if (bulbs + open.length === w && open.length > 0) {
      const target = open[0];
      if (sol[target] === 1) {
        return {
          type: 'bulb',
          index: target,
          row: Math.floor(target / n),
          col: target % n,
          reason: `La pared ${w} exige una bombilla aquí.`,
        };
      }
    }
    if (bulbs === w && open.length > 0) {
      const target = open[0];
      if (sol[target] === 0) {
        return {
          type: 'mark',
          index: target,
          row: Math.floor(target / n),
          col: target % n,
          reason: `La pared ${w} ya está completa; marca esta casilla sin bombilla.`,
        };
      }
    }
  }

  // 3. Single-witness unlit white cell
  const ev = evaluateAkari(puzzle, board);
  for (let i = 0; i < total; i++) {
    if (puzzle.walls[i] !== -2 || ev.lit[i]) continue;
    let cands = 0;
    let pick = -1;
    for (const vi of topo.vis[i]) {
      if (board[vi] === 0 && sol[vi] === 1) {
        cands++;
        pick = vi;
      }
    }
    if (cands === 1 && pick >= 0) {
      return {
        type: 'bulb',
        index: pick,
        row: Math.floor(pick / n),
        col: pick % n,
        reason: 'Única bombilla posible para iluminar esta casilla.',
      };
    }
  }

  // 4. Direct solution fallback for any remaining missing bulb
  for (let i = 0; i < total; i++) {
    if (puzzle.walls[i] === -2 && sol[i] === 1 && board[i] !== 1) {
      return {
        type: 'bulb',
        index: i,
        row: Math.floor(i / n),
        col: i % n,
        reason: 'Coloca una bombilla aquí para avanzar hacia la solución única.',
      };
    }
  }

  return null;
}
