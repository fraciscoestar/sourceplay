import { mulberry32 } from './rng';

export type DifficultyKey = 'facil' | 'medio' | 'dificil' | 'experto';

/** Cell values: 0 = unknown, 1 = sea, 2 = land */
export type NurikabeCell = 0 | 1 | 2;

export interface DifficultyConfig {
  key: DifficultyKey;
  label: string;
  sub: string;
  size: number;
  minIslands: number;
  maxIslands: number;
  maxIslandSize: number;
  targetLandMin: number;
  targetLandMax: number;
  maxNodes: number;
}

export const DIFF_ORDER: DifficultyKey[] = ['facil', 'medio', 'dificil', 'experto'];

export const DIFFICULTIES: Record<DifficultyKey, DifficultyConfig> = {
  facil: {
    key: 'facil',
    label: 'Fácil',
    sub: '5×5',
    size: 5,
    minIslands: 4,
    maxIslands: 5,
    maxIslandSize: 4,
    targetLandMin: 0.40,
    targetLandMax: 0.56,
    maxNodes: 2500,
  },
  medio: {
    key: 'medio',
    label: 'Medio',
    sub: '7×7',
    size: 7,
    minIslands: 6,
    maxIslands: 8,
    maxIslandSize: 6,
    targetLandMin: 0.42,
    targetLandMax: 0.55,
    maxNodes: 3500,
  },
  dificil: {
    key: 'dificil',
    label: 'Difícil',
    sub: '8×8',
    size: 8,
    minIslands: 7,
    maxIslands: 10,
    maxIslandSize: 8,
    targetLandMin: 0.42,
    targetLandMax: 0.55,
    maxNodes: 5000,
  },
  experto: {
    key: 'experto',
    label: 'Experto',
    sub: '9×9',
    size: 9,
    minIslands: 9,
    maxIslands: 12,
    maxIslandSize: 10,
    targetLandMin: 0.42,
    targetLandMax: 0.54,
    maxNodes: 7000,
  },
};

export interface NurikabePuzzle {
  size: number;
  clues: number[];
  solution: number[];
  totalLand: number;
  totalSea: number;
  clueCount: number;
}

export interface NurikabeEvaluation {
  /** 0 = incomplete/ok, 1 = exact island complete, 2 = conflict (oversized / merged / trapped) */
  clueStatus: Uint8Array;
  /** 1 if cell is part of a 2x2 sea block */
  poolConflicts: Uint8Array;
  /** 1 if cell is part of an invalid land component (oversized, merged clues, trapped unclued land) */
  landConflicts: Uint8Array;
  /** 1 if cell is part of a disconnected/trapped sea component */
  seaConflicts: Uint8Array;
  /** Count of exact non-conflicting clue islands */
  completedIslands: number;
  seaCount: number;
  landCount: number;
  unknownCount: number;
  hasConflict: boolean;
  solved: boolean;
}

export type NurikabeHintKind =
  | 'wrong-mark'
  | 'complete-island'
  | 'separate-islands'
  | 'unreachable'
  | 'avoid-pool'
  | 'island-single-exit'
  | 'sea-single-exit'
  | 'unclued-land-exit'
  | 'sea-connectivity'
  | 'logic-fallback';

export interface NurikabeHint {
  index: number;
  /** Target state: 1 = sea, 2 = land */
  value: 1 | 2;
  kind: NurikabeHintKind;
  reason: string;
}

export interface SolveResult {
  status: 'unique' | 'multiple' | 'none' | 'timeout';
  solutions: number[][];
  nodes: number;
}

interface BoardCtx {
  n: number;
  total: number;
  adj: number[][];
  clueIndices: number[];
  clueSizes: number[];
  clueIdAt: Int32Array;
  totalLand: number;
  targetSea: number;
}

interface PropagateWorkspace {
  compOf: Int32Array;
  bfsQ: Int32Array;
  visited: Uint8Array;
  dist: Int32Array;
  reachableAny: Uint8Array;
  seaCompOf: Int32Array;
  libMark: Int32Array;
  markEpoch: number;
}

const ADJ_CACHE = new Map<number, number[][]>();

function getAdj(n: number): number[][] {
  let cached = ADJ_CACHE.get(n);
  if (cached) return cached;
  cached = new Array<number[]>(n * n);
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const list: number[] = [];
      if (r > 0) list.push((r - 1) * n + c);
      if (r + 1 < n) list.push((r + 1) * n + c);
      if (c > 0) list.push(r * n + (c - 1));
      if (c + 1 < n) list.push(r * n + (c + 1));
      cached[r * n + c] = list;
    }
  }
  ADJ_CACHE.set(n, cached);
  return cached;
}

function makeCtx(n: number, clues: number[]): BoardCtx {
  const total = n * n;
  const clueIdAt = new Int32Array(total).fill(-1);
  const clueIndices: number[] = [];
  const clueSizes: number[] = [];
  let totalLand = 0;
  for (let i = 0; i < total; i++) {
    if (clues[i] > 0) {
      clueIdAt[i] = clueIndices.length;
      clueIndices.push(i);
      clueSizes.push(clues[i]);
      totalLand += clues[i];
    }
  }
  return {
    n,
    total,
    adj: getAdj(n),
    clueIndices,
    clueSizes,
    clueIdAt,
    totalLand,
    targetSea: total - totalLand,
  };
}

function makeWorkspace(total: number): PropagateWorkspace {
  return {
    compOf: new Int32Array(total),
    bfsQ: new Int32Array(total),
    visited: new Uint8Array(total),
    dist: new Int32Array(total),
    reachableAny: new Uint8Array(total),
    seaCompOf: new Int32Array(total),
    libMark: new Int32Array(total),
    markEpoch: 1,
  };
}

function nextEpoch(ws: PropagateWorkspace): number {
  ws.markEpoch++;
  if (ws.markEpoch > 0x70000000) {
    ws.libMark.fill(0);
    ws.markEpoch = 1;
  }
  return ws.markEpoch;
}

/** Check whether an unknown cell `u` would legally merge into neighbor land components. */
function checkUnknownLandPlacement(
  ctx: BoardCtx,
  grid: Uint8Array,
  u: number,
  compOf: Int32Array,
  compSize: number[],
  compClueCount: number[],
  compClueId: number[],
  maxUnfinishedTarget: number
): 'ok' | 'must-sea' {
  const nbs = ctx.adj[u];
  let seen0 = -1;
  let seen1 = -1;
  let seen2 = -1;
  let seenCount = 0;
  let cluedCount = 0;
  let cluedComp = -1;
  let uncluedSum = 0;

  for (let j = 0; j < nbs.length; j++) {
    const nb = nbs[j];
    if (grid[nb] !== 2) continue;
    const cid = compOf[nb];
    if (cid === seen0 || cid === seen1 || cid === seen2) continue;
    if (seenCount === 0) seen0 = cid;
    else if (seenCount === 1) seen1 = cid;
    else if (seenCount === 2) seen2 = cid;
    seenCount++;

    if (compClueCount[cid] > 0) {
      cluedCount++;
      cluedComp = cid;
      if (cluedCount >= 2) return 'must-sea';
    } else {
      uncluedSum += compSize[cid];
    }
  }

  if (cluedCount === 1) {
    const target = ctx.clueSizes[compClueId[cluedComp]];
    if (compSize[cluedComp] + 1 + uncluedSum > target) return 'must-sea';
  } else if (uncluedSum > 0) {
    // Needs at least +1 for `u` and +1 for some unfinished clue cell.
    if (uncluedSum + 2 > maxUnfinishedTarget) return 'must-sea';
  }

  return 'ok';
}

interface LandComponents {
  numComps: number;
  compSize: number[];
  compClueCount: number[];
  compClueId: number[];
  compCells: number[][];
  maxUnfinishedTarget: number;
}

function buildLandComponents(
  ctx: BoardCtx,
  grid: Uint8Array,
  ws: PropagateWorkspace
): LandComponents | null {
  const { total, adj, clueIdAt, clueSizes } = ctx;
  const { compOf, bfsQ } = ws;
  compOf.fill(-1);

  const compSize: number[] = [];
  const compClueCount: number[] = [];
  const compClueId: number[] = [];
  const compCells: number[][] = [];
  let maxUnfinishedTarget = 0;

  for (let start = 0; start < total; start++) {
    if (grid[start] !== 2 || compOf[start] !== -1) continue;
    const cid = compSize.length;
    let head = 0;
    let tail = 0;
    bfsQ[tail++] = start;
    compOf[start] = cid;
    let cluesFound = 0;
    let firstClue = -1;
    const cells: number[] = [];

    while (head < tail) {
      const cur = bfsQ[head++];
      cells.push(cur);
      const qid = clueIdAt[cur];
      if (qid !== -1) {
        cluesFound++;
        if (firstClue === -1) firstClue = qid;
      }
      const nbs = adj[cur];
      for (let j = 0; j < nbs.length; j++) {
        const nb = nbs[j];
        if (grid[nb] === 2 && compOf[nb] === -1) {
          compOf[nb] = cid;
          bfsQ[tail++] = nb;
        }
      }
    }

    if (cluesFound >= 2) return null;
    if (cluesFound === 1) {
      const target = clueSizes[firstClue];
      if (cells.length > target) return null;
      if (cells.length < target && target > maxUnfinishedTarget) {
        maxUnfinishedTarget = target;
      }
    }

    compSize.push(cells.length);
    compClueCount.push(cluesFound);
    compClueId.push(firstClue);
    compCells.push(cells);
  }

  return {
    numComps: compSize.length,
    compSize,
    compClueCount,
    compClueId,
    compCells,
    maxUnfinishedTarget,
  };
}

function cellTouchesOtherCluedComp(
  ctx: BoardCtx,
  grid: Uint8Array,
  u: number,
  ownCompId: number,
  compOf: Int32Array,
  compClueCount: number[]
): boolean {
  const nbs = ctx.adj[u];
  for (let j = 0; j < nbs.length; j++) {
    const nb = nbs[j];
    if (grid[nb] !== 2) continue;
    const cid = compOf[nb];
    if (cid !== ownCompId && compClueCount[cid] > 0) return true;
  }
  return false;
}

function cellUncluedNeighborOverflow(
  ctx: BoardCtx,
  grid: Uint8Array,
  u: number,
  ownSize: number,
  target: number,
  compOf: Int32Array,
  compSize: number[],
  compClueCount: number[]
): boolean {
  const nbs = ctx.adj[u];
  let seen0 = -1;
  let seen1 = -1;
  let seen2 = -1;
  let seenCount = 0;
  let uncluedSum = 0;

  for (let j = 0; j < nbs.length; j++) {
    const nb = nbs[j];
    if (grid[nb] !== 2) continue;
    const cid = compOf[nb];
    if (compClueCount[cid] > 0) continue;
    if (cid === seen0 || cid === seen1 || cid === seen2) continue;
    if (seenCount === 0) seen0 = cid;
    else if (seenCount === 1) seen1 = cid;
    else if (seenCount === 2) seen2 = cid;
    seenCount++;
    uncluedSum += compSize[cid];
  }

  return ownSize + 1 + uncluedSum > target;
}

/**
 * Constraint propagator for Nurikabe.
 * Returns true if consistent, false if a contradiction is found.
 */
function propagate(ctx: BoardCtx, grid: Uint8Array, ws: PropagateWorkspace): boolean {
  const { n, total, adj, clueSizes, totalLand, targetSea } = ctx;
  const { compOf, bfsQ, visited, dist, reachableAny, seaCompOf } = ws;

  if (totalLand === 0 || targetSea === 0) return false;

  let changed = true;
  while (changed) {
    changed = false;

    // 1. Budget checks
    let curSea = 0;
    let curLand = 0;
    let curUnk = 0;
    for (let i = 0; i < total; i++) {
      const v = grid[i];
      if (v === 1) curSea++;
      else if (v === 2) curLand++;
      else curUnk++;
    }
    if (curLand > totalLand || curSea > targetSea) return false;
    if (curLand === totalLand && curUnk > 0) {
      for (let i = 0; i < total; i++) {
        if (grid[i] === 0) {
          grid[i] = 1;
          curSea++;
        }
      }
      curUnk = 0;
      changed = true;
    } else if (curSea === targetSea && curUnk > 0) {
      for (let i = 0; i < total; i++) {
        if (grid[i] === 0) {
          grid[i] = 2;
          curLand++;
        }
      }
      curUnk = 0;
      changed = true;
    }

    // 2. 2x2 sea blocks
    for (let r = 0; r < n - 1; r++) {
      const row = r * n;
      for (let c = 0; c < n - 1; c++) {
        const a = row + c;
        const b = a + 1;
        const d = a + n;
        const e = d + 1;
        let seaCnt = 0;
        let unkCnt = 0;
        let lastUnk = -1;
        if (grid[a] === 1) seaCnt++;
        else if (grid[a] === 0) { unkCnt++; lastUnk = a; }
        if (grid[b] === 1) seaCnt++;
        else if (grid[b] === 0) { unkCnt++; lastUnk = b; }
        if (grid[d] === 1) seaCnt++;
        else if (grid[d] === 0) { unkCnt++; lastUnk = d; }
        if (grid[e] === 1) seaCnt++;
        else if (grid[e] === 0) { unkCnt++; lastUnk = e; }

        if (seaCnt === 4) return false;
        if (seaCnt === 3 && unkCnt === 1) {
          grid[lastUnk] = 2;
          changed = true;
        }
      }
    }

    // 3. Land component analysis
    const lc = buildLandComponents(ctx, grid, ws);
    if (!lc) return false;
    const { numComps, compSize, compClueCount, compClueId, compCells, maxUnfinishedTarget } = lc;

    // 3a. Completed islands surround their orthogonal perimeter with sea.
    for (let cid = 0; cid < numComps; cid++) {
      if (compClueCount[cid] !== 1) continue;
      const target = clueSizes[compClueId[cid]];
      if (compSize[cid] !== target) continue;
      const cells = compCells[cid];
      for (let k = 0; k < cells.length; k++) {
        const nbs = adj[cells[k]];
        for (let j = 0; j < nbs.length; j++) {
          const nb = nbs[j];
          if (grid[nb] === 0) {
            grid[nb] = 1;
            changed = true;
          }
        }
      }
    }

    // 3b. Unknown cells that would merge >=2 clues or overflow a target must be sea.
    for (let u = 0; u < total; u++) {
      if (grid[u] !== 0) continue;
      if (
        checkUnknownLandPlacement(
          ctx,
          grid,
          u,
          compOf,
          compSize,
          compClueCount,
          compClueId,
          maxUnfinishedTarget
        ) === 'must-sea'
      ) {
        grid[u] = 1;
        changed = true;
      }
    }

    // 3c. Single-liberty expansion + L-corner separation for rem === 1
    for (let cid = 0; cid < numComps; cid++) {
      const cluesFound = compClueCount[cid];
      const size = compSize[cid];
      let target = -1;
      if (cluesFound === 1) {
        target = clueSizes[compClueId[cid]];
        if (size === target) continue;
      }

      const epoch = nextEpoch(ws);
      const libs: number[] = [];
      const cells = compCells[cid];
      for (let k = 0; k < cells.length; k++) {
        const nbs = adj[cells[k]];
        for (let j = 0; j < nbs.length; j++) {
          const nb = nbs[j];
          if (grid[nb] !== 0 || ws.libMark[nb] === epoch) continue;
          ws.libMark[nb] = epoch;
          if (
            checkUnknownLandPlacement(
              ctx,
              grid,
              nb,
              compOf,
              compSize,
              compClueCount,
              compClueId,
              maxUnfinishedTarget
            ) === 'ok'
          ) {
            libs.push(nb);
          }
        }
      }

      if (libs.length === 0) return false;
      if (libs.length === 1) {
        grid[libs[0]] = 2;
        changed = true;
        break;
      }

      // If island needs exactly 1 more cell, any unknown cell outside the island
      // and outside libs that touches ALL liberties must be sea.
      if (cluesFound === 1 && target - size === 1 && libs.length === 2) {
        const a = libs[0];
        const b = libs[1];
        const nbsA = adj[a];
        for (let j = 0; j < nbsA.length; j++) {
          const w = nbsA[j];
          if (grid[w] !== 0 || w === b || ws.libMark[w] === epoch) continue;
          if (adj[b].indexOf(w) !== -1) {
            grid[w] = 1;
            changed = true;
          }
        }
      }
    }

    if (changed) continue;

    // 4. Reachability from unfinished clued islands
    reachableAny.fill(0);
    for (let cid = 0; cid < numComps; cid++) {
      if (compClueCount[cid] !== 1) continue;
      const target = clueSizes[compClueId[cid]];
      const size = compSize[cid];
      if (size === target) continue;

      const rem = target - size;
      dist.fill(-1);
      let head = 0;
      let tail = 0;
      const cells = compCells[cid];
      for (let k = 0; k < cells.length; k++) {
        const cell = cells[k];
        dist[cell] = 0;
        bfsQ[tail++] = cell;
        reachableAny[cell] = 1;
      }

      while (head < tail) {
        const cur = bfsQ[head++];
        const d = dist[cur];
        if (d >= rem) continue;
        const nbs = adj[cur];
        for (let j = 0; j < nbs.length; j++) {
          const nb = nbs[j];
          if (dist[nb] !== -1 || grid[nb] === 1) continue;
          const nbComp = compOf[nb];
          if (nbComp !== -1 && nbComp !== cid && compClueCount[nbComp] > 0) continue;
          if (cellTouchesOtherCluedComp(ctx, grid, nb, cid, compOf, compClueCount)) continue;
          if (
            grid[nb] === 0 &&
            cellUncluedNeighborOverflow(ctx, grid, nb, size, target, compOf, compSize, compClueCount)
          ) {
            continue;
          }
          dist[nb] = d + 1;
          bfsQ[tail++] = nb;
          reachableAny[nb] = 1;
        }
      }

      const reachCount = tail;
      if (reachCount < target) return false;
      if (reachCount === target) {
        let added = false;
        for (let k = 0; k < tail; k++) {
          const cell = bfsQ[k];
          if (grid[cell] === 0) {
            grid[cell] = 2;
            added = true;
            changed = true;
          }
        }
        if (added) break;
      }
    }

    if (changed) continue;

    // Cells unreachable by any unfinished island (and not in a finished island) must be sea.
    for (let i = 0; i < total; i++) {
      const v = grid[i];
      if (v === 1) continue;
      if (v === 2) {
        const cid = compOf[i];
        if (compClueCount[cid] === 1 && compSize[cid] === clueSizes[compClueId[cid]]) continue;
        if (reachableAny[i] === 0) return false;
      } else if (reachableAny[i] === 0) {
        grid[i] = 1;
        changed = true;
      }
    }

    if (changed) continue;

    // 5. Global sea connectivity & sealed-off unknown cells
    let firstSea = -1;
    curSea = 0;
    for (let i = 0; i < total; i++) {
      if (grid[i] === 1) {
        if (firstSea === -1) firstSea = i;
        curSea++;
      }
    }

    if (firstSea !== -1) {
      visited.fill(0);
      let head = 0;
      let tail = 0;
      visited[firstSea] = 1;
      bfsQ[tail++] = firstSea;
      let reachedSea = 0;

      while (head < tail) {
        const cur = bfsQ[head++];
        if (grid[cur] === 1) reachedSea++;
        const nbs = adj[cur];
        for (let j = 0; j < nbs.length; j++) {
          const nb = nbs[j];
          if (!visited[nb] && grid[nb] !== 2) {
            visited[nb] = 1;
            bfsQ[tail++] = nb;
          }
        }
      }

      if (reachedSea < curSea) return false;
      for (let i = 0; i < total; i++) {
        if (grid[i] === 0 && !visited[i]) {
          grid[i] = 2;
          changed = true;
        }
      }

      if (changed) continue;

      // 6. Sea component single-exit (whenever more sea is still needed)
      if (curSea < targetSea) {
        seaCompOf.fill(-1);
        let seaComps = 0;
        for (let start = 0; start < total; start++) {
          if (grid[start] !== 1 || seaCompOf[start] !== -1) continue;
          const scid = seaComps++;
          let h2 = 0;
          let t2 = 0;
          seaCompOf[start] = scid;
          bfsQ[t2++] = start;
          const epoch = nextEpoch(ws);
          let unkCount = 0;
          let lastUnk = -1;

          while (h2 < t2) {
            const cur = bfsQ[h2++];
            const nbs = adj[cur];
            for (let j = 0; j < nbs.length; j++) {
              const nb = nbs[j];
              if (grid[nb] === 1) {
                if (seaCompOf[nb] === -1) {
                  seaCompOf[nb] = scid;
                  bfsQ[t2++] = nb;
                }
              } else if (grid[nb] === 0 && ws.libMark[nb] !== epoch) {
                ws.libMark[nb] = epoch;
                unkCount++;
                lastUnk = nb;
              }
            }
          }

          if (unkCount === 0) return false;
          if (unkCount === 1) {
            grid[lastUnk] = 1;
            changed = true;
            break;
          }
        }
      }
    }
  }

  return true;
}

export function isValidNurikabeSolution(size: number, clues: number[], grid: number[]): boolean {
  const total = size * size;
  if (clues.length !== total || grid.length !== total) return false;
  const adj = getAdj(size);

  let seaTotal = 0;
  let firstSea = -1;
  let clueCount = 0;
  for (let i = 0; i < total; i++) {
    const v = grid[i];
    if (v !== 1 && v !== 2) return false;
    if (clues[i] > 0) {
      clueCount++;
      if (v !== 2) return false;
    }
    if (v === 1) {
      if (firstSea === -1) firstSea = i;
      seaTotal++;
    }
  }
  if (seaTotal === 0 || clueCount === 0) return false;

  // No 2x2 sea blocks
  for (let r = 0; r < size - 1; r++) {
    const row = r * size;
    for (let c = 0; c < size - 1; c++) {
      const a = row + c;
      if (grid[a] === 1 && grid[a + 1] === 1 && grid[a + size] === 1 && grid[a + size + 1] === 1) {
        return false;
      }
    }
  }

  // Sea must be 1-connected
  const seen = new Uint8Array(total);
  const q = new Int32Array(total);
  let head = 0;
  let tail = 0;
  seen[firstSea] = 1;
  q[tail++] = firstSea;
  while (head < tail) {
    const cur = q[head++];
    const nbs = adj[cur];
    for (let j = 0; j < nbs.length; j++) {
      const nb = nbs[j];
      if (!seen[nb] && grid[nb] === 1) {
        seen[nb] = 1;
        q[tail++] = nb;
      }
    }
  }
  if (tail !== seaTotal) return false;

  // Every land component has exactly 1 clue and matches its value
  let visitedClues = 0;
  for (let i = 0; i < total; i++) {
    if (grid[i] !== 2 || seen[i]) continue;
    head = 0;
    tail = 0;
    seen[i] = 1;
    q[tail++] = i;
    let cFound = 0;
    let cTarget = 0;
    while (head < tail) {
      const cur = q[head++];
      if (clues[cur] > 0) {
        cFound++;
        cTarget = clues[cur];
        visitedClues++;
      }
      const nbs = adj[cur];
      for (let j = 0; j < nbs.length; j++) {
        const nb = nbs[j];
        if (!seen[nb] && grid[nb] === 2) {
          seen[nb] = 1;
          q[tail++] = nb;
        }
      }
    }
    if (cFound !== 1 || tail !== cTarget) return false;
  }

  return visitedClues === clueCount;
}

function chooseBranchCell(
  ctx: BoardCtx,
  grid: Uint8Array,
  ws: PropagateWorkspace
): { idx: number; firstVal: 1 | 2 } {
  const { n, total, adj, clueSizes } = ctx;
  const lc = buildLandComponents(ctx, grid, ws);
  if (lc) {
    const { numComps, compSize, compClueCount, compClueId, compCells, maxUnfinishedTarget } = lc;
    const { compOf } = ws;

    // 1. MRV on unfinished clued islands / unclued land components (smallest liberty count >= 2)
    let bestLibCell = -1;
    let bestLibCount = 999;

    for (let cid = 0; cid < numComps; cid++) {
      if (compClueCount[cid] === 1) {
        const target = clueSizes[compClueId[cid]];
        if (compSize[cid] === target) continue;
      }
      const epoch = nextEpoch(ws);
      let libCount = 0;
      let firstLib = -1;
      const cells = compCells[cid];
      for (let k = 0; k < cells.length; k++) {
        const nbs = adj[cells[k]];
        for (let j = 0; j < nbs.length; j++) {
          const nb = nbs[j];
          if (grid[nb] !== 0 || ws.libMark[nb] === epoch) continue;
          ws.libMark[nb] = epoch;
          if (
            checkUnknownLandPlacement(
              ctx,
              grid,
              nb,
              compOf,
              compSize,
              compClueCount,
              compClueId,
              maxUnfinishedTarget
            ) === 'ok'
          ) {
            if (firstLib === -1) firstLib = nb;
            libCount++;
          }
        }
      }
      if (libCount >= 2 && libCount < bestLibCount) {
        bestLibCount = libCount;
        bestLibCell = firstLib;
        if (bestLibCount === 2) return { idx: bestLibCell, firstVal: 2 };
      }
    }
    if (bestLibCell !== -1) return { idx: bestLibCell, firstVal: 2 };
  }

  // 2. Unknown cell in a 2x2 window with 2 sea cells
  let bestIdx = -1;
  let bestScore = -1;
  for (let i = 0; i < total; i++) {
    if (grid[i] !== 0) continue;
    const r = Math.floor(i / n);
    const c = i % n;
    let score = 0;
    const nbs = adj[i];
    for (let j = 0; j < nbs.length; j++) {
      const v = grid[nbs[j]];
      if (v === 1) score += 2;
      else if (v === 2) score += 3;
    }
    // Bonus for 2x2 windows containing 2 sea + 2 unknown
    for (let dr = -1; dr <= 0; dr++) {
      for (let dc = -1; dc <= 0; dc++) {
        const rr = r + dr;
        const cc = c + dc;
        if (rr < 0 || rr >= n - 1 || cc < 0 || cc >= n - 1) continue;
        const a = rr * n + cc;
        let seaCnt = 0;
        let unkCnt = 0;
        const ids = [a, a + 1, a + n, a + n + 1];
        for (let k = 0; k < 4; k++) {
          const v = grid[ids[k]];
          if (v === 1) seaCnt++;
          else if (v === 0) unkCnt++;
        }
        if (seaCnt === 2 && unkCnt === 2) score += 6;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  return { idx: bestIdx, firstVal: 1 };
}

function singletonProbe(
  ctx: BoardCtx,
  grid: Uint8Array,
  ws: PropagateWorkspace,
  maxNodesRef: { nodes: number; limit: number }
): boolean {
  const { total, adj } = ctx;
  const trialWs = makeWorkspace(total);
  let madeProgress = true;

  while (madeProgress) {
    madeProgress = false;
    for (let i = 0; i < total; i++) {
      if (grid[i] !== 0) continue;
      // Only probe frontier cells to stay ultra-fast
      let isFrontier = false;
      const nbs = adj[i];
      for (let j = 0; j < nbs.length; j++) {
        if (grid[nbs[j]] !== 0) {
          isFrontier = true;
          break;
        }
      }
      if (!isFrontier) continue;

      maxNodesRef.nodes++;
      if (maxNodesRef.nodes > maxNodesRef.limit) return true; // stop probing, let search decide timeout

      const tSea = grid.slice();
      tSea[i] = 1;
      if (!propagate(ctx, tSea, trialWs)) {
        grid[i] = 2;
        if (!propagate(ctx, grid, ws)) return false;
        madeProgress = true;
        continue;
      }

      const tLand = grid.slice();
      tLand[i] = 2;
      if (!propagate(ctx, tLand, trialWs)) {
        grid[i] = 1;
        if (!propagate(ctx, grid, ws)) return false;
        madeProgress = true;
      }
    }
  }
  return true;
}

export function solveNurikabe(
  size: number,
  clues: number[],
  maxSolutions = 2,
  maxNodes = 6000
): SolveResult {
  const ctx = makeCtx(size, clues);
  const root = new Uint8Array(ctx.total);
  for (let i = 0; i < ctx.total; i++) {
    if (clues[i] > 0) root[i] = 2;
  }

  const ws = makeWorkspace(ctx.total);
  const solutions: number[][] = [];
  const counter = { nodes: 0, limit: maxNodes };
  let timedOut = false;

  if (!propagate(ctx, root, ws)) {
    return { status: 'none', solutions, nodes: 1 };
  }

  function dfs(grid: Uint8Array, depth: number): void {
    if (timedOut || solutions.length >= maxSolutions) return;
    counter.nodes++;
    if (counter.nodes > counter.limit) {
      timedOut = true;
      return;
    }

    if (depth === 0 && size >= 7) {
      if (!singletonProbe(ctx, grid, ws, counter)) return;
      if (counter.nodes > counter.limit) {
        timedOut = true;
        return;
      }
    }

    let firstUnk = -1;
    for (let i = 0; i < ctx.total; i++) {
      if (grid[i] === 0) {
        firstUnk = i;
        break;
      }
    }

    if (firstUnk === -1) {
      const sol = Array.from(grid);
      if (isValidNurikabeSolution(size, clues, sol)) {
        solutions.push(sol);
      }
      return;
    }

    const { idx, firstVal } = chooseBranchCell(ctx, grid, ws);
    const branchIdx = idx !== -1 ? idx : firstUnk;
    const secondVal: 1 | 2 = firstVal === 1 ? 2 : 1;

    const g1 = grid.slice();
    g1[branchIdx] = firstVal;
    if (propagate(ctx, g1, ws)) {
      dfs(g1, depth + 1);
    }

    if (timedOut || solutions.length >= maxSolutions) return;

    const g2 = grid.slice();
    g2[branchIdx] = secondVal;
    if (propagate(ctx, g2, ws)) {
      dfs(g2, depth + 1);
    }
  }

  dfs(root, 0);

  if (solutions.length >= maxSolutions) {
    return { status: 'multiple', solutions, nodes: counter.nodes };
  }
  if (timedOut) {
    return { status: 'timeout', solutions, nodes: counter.nodes };
  }
  if (solutions.length === 1) {
    return { status: 'unique', solutions, nodes: counter.nodes };
  }
  return { status: 'none', solutions, nodes: counter.nodes };
}

function shuffle<T>(arr: T[], rng: () => number): void {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
}

function findSeaComponents(n: number, grid: number[]): number[][] {
  const total = n * n;
  const adj = getAdj(n);
  const seen = new Uint8Array(total);
  const comps: number[][] = [];
  const q = new Int32Array(total);

  for (let i = 0; i < total; i++) {
    if (grid[i] !== 1 || seen[i]) continue;
    let head = 0;
    let tail = 0;
    seen[i] = 1;
    q[tail++] = i;
    const comp: number[] = [];
    while (head < tail) {
      const cur = q[head++];
      comp.push(cur);
      const nbs = adj[cur];
      for (let j = 0; j < nbs.length; j++) {
        const nb = nbs[j];
        if (grid[nb] === 1 && !seen[nb]) {
          seen[nb] = 1;
          q[tail++] = nb;
        }
      }
    }
    comps.push(comp);
  }
  return comps;
}

function findLandComponents(n: number, grid: number[]): number[][] {
  const total = n * n;
  const adj = getAdj(n);
  const seen = new Uint8Array(total);
  const comps: number[][] = [];
  const q = new Int32Array(total);

  for (let i = 0; i < total; i++) {
    if (grid[i] !== 2 || seen[i]) continue;
    let head = 0;
    let tail = 0;
    seen[i] = 1;
    q[tail++] = i;
    const comp: number[] = [];
    while (head < tail) {
      const cur = q[head++];
      comp.push(cur);
      const nbs = adj[cur];
      for (let j = 0; j < nbs.length; j++) {
        const nb = nbs[j];
        if (grid[nb] === 2 && !seen[nb]) {
          seen[nb] = 1;
          q[tail++] = nb;
        }
      }
    }
    comps.push(comp);
  }
  return comps;
}

function isSeaConnected(n: number, grid: number[]): boolean {
  const total = n * n;
  const adj = getAdj(n);
  let seaTotal = 0;
  let firstSea = -1;
  for (let i = 0; i < total; i++) {
    if (grid[i] === 1) {
      if (firstSea === -1) firstSea = i;
      seaTotal++;
    }
  }
  if (seaTotal === 0) return false;
  const seen = new Uint8Array(total);
  const q = new Int32Array(total);
  let head = 0;
  let tail = 0;
  seen[firstSea] = 1;
  q[tail++] = firstSea;
  while (head < tail) {
    const cur = q[head++];
    const nbs = adj[cur];
    for (let j = 0; j < nbs.length; j++) {
      const nb = nbs[j];
      if (grid[nb] === 1 && !seen[nb]) {
        seen[nb] = 1;
        q[tail++] = nb;
      }
    }
  }
  return tail === seaTotal;
}

function hasSeaPool(n: number, grid: number[]): boolean {
  for (let r = 0; r < n - 1; r++) {
    const row = r * n;
    for (let c = 0; c < n - 1; c++) {
      const a = row + c;
      if (grid[a] === 1 && grid[a + 1] === 1 && grid[a + n] === 1 && grid[a + n + 1] === 1) {
        return true;
      }
    }
  }
  return false;
}

function isIslandStillConnectedAfterRemoval(n: number, grid: number[], cell: number, owner: Int32Array): boolean {
  const adj = getAdj(n);
  const id = owner[cell];
  const nbs = adj[cell].filter((nb) => owner[nb] === id);
  if (nbs.length <= 1) return true;
  const total = n * n;
  const seen = new Uint8Array(total);
  const q = new Int32Array(total);
  let head = 0;
  let tail = 0;
  seen[cell] = 1;
  seen[nbs[0]] = 1;
  q[tail++] = nbs[0];
  let reached = 1;
  while (head < tail) {
    const cur = q[head++];
    const cnbs = adj[cur];
    for (let j = 0; j < cnbs.length; j++) {
      const nb = cnbs[j];
      if (!seen[nb] && owner[nb] === id && grid[nb] === 2) {
        seen[nb] = 1;
        q[tail++] = nb;
        reached++;
      }
    }
  }
  let expected = 0;
  for (let i = 0; i < nbs.length; i++) {
    if (seen[nbs[i]]) expected++;
  }
  return expected === nbs.length && reached > 0;
}

function buildCandidateGrid(
  cfg: DifficultyConfig,
  rng: () => number,
  maxIslandsSlack: number
): { grid: number[]; islands: number[][] } | null {
  const n = cfg.size;
  const total = n * n;
  const adj = getAdj(n);
  const grid = new Array<number>(total).fill(1);
  const owner = new Int32Array(total).fill(-1);

  const desiredIslands =
    cfg.minIslands + Math.floor(rng() * (cfg.maxIslands - cfg.minIslands + 1 + maxIslandsSlack));
  const islands: { cells: number[]; targetSize: number }[] = [];

  // Seed non-touching island origins
  const candidates: number[] = [];
  for (let i = 0; i < total; i++) candidates.push(i);
  shuffle(candidates, rng);

  for (const pos of candidates) {
    if (islands.length >= desiredIslands) break;
    const nbs = adj[pos];
    let touches = false;
    for (let j = 0; j < nbs.length; j++) {
      if (owner[nbs[j]] !== -1) {
        touches = true;
        break;
      }
    }
    if (touches) continue;
    const id = islands.length;
    grid[pos] = 2;
    owner[pos] = id;
    const maxS = Math.max(1, cfg.maxIslandSize);
    // Bias toward varied 2..maxS-1 sizes while keeping occasional 1s
    let targetSize = 1;
    const roll = rng();
    if (roll < 0.14) targetSize = 1;
    else if (roll < 0.42) targetSize = Math.min(maxS, 2 + Math.floor(rng() * 2));
    else targetSize = Math.min(maxS, 2 + Math.floor(rng() * (maxS - 1)));
    islands.push({ cells: [pos], targetSize });
  }

  if (islands.length < cfg.minIslands) return null;

  const targetLandFrac =
    cfg.targetLandMin + rng() * (cfg.targetLandMax - cfg.targetLandMin);
  const targetLand = Math.round(total * targetLandFrac);
  let curLand = islands.length;

  function canAdd(id: number, cell: number): boolean {
    if (grid[cell] !== 1) return false;
    const nbs = adj[cell];
    for (let j = 0; j < nbs.length; j++) {
      const nbOwner = owner[nbs[j]];
      if (nbOwner !== -1 && nbOwner !== id) return false;
    }
    return true;
  }

  // Grow islands in shuffled round-robin passes
  let grew = true;
  while (grew && curLand < targetLand) {
    grew = false;
    const order = islands.map((_, idx) => idx);
    shuffle(order, rng);
    for (const id of order) {
      if (curLand >= targetLand) break;
      const isl = islands[id];
      if (isl.cells.length >= isl.targetSize) continue;

      const frontier: number[] = [];
      for (const cell of isl.cells) {
        const nbs = adj[cell];
        for (let j = 0; j < nbs.length; j++) {
          const nb = nbs[j];
          if (canAdd(id, nb) && frontier.indexOf(nb) === -1) {
            frontier.push(nb);
          }
        }
      }
      if (frontier.length === 0) continue;
      shuffle(frontier, rng);

      let chosen = -1;
      for (const f of frontier) {
        grid[f] = 2;
        if (isSeaConnected(n, grid)) {
          chosen = f;
          break;
        }
        grid[f] = 1;
      }
      if (chosen !== -1) {
        owner[chosen] = id;
        isl.cells.push(chosen);
        curLand++;
        grew = true;
      }
    }
  }

  // Repair pass: eliminate 2x2 sea blocks and reconnect any disconnected sea
  const maxAllowedIslands = cfg.maxIslands + maxIslandsSlack;
  for (let iter = 0; iter < 24; iter++) {
    let fixedSomething = false;

    // 1. Repair 2x2 sea pools
    const pools: number[] = [];
    for (let r = 0; r < n - 1; r++) {
      const row = r * n;
      for (let c = 0; c < n - 1; c++) {
        const a = row + c;
        if (grid[a] === 1 && grid[a + 1] === 1 && grid[a + n] === 1 && grid[a + n + 1] === 1) {
          pools.push(a);
        }
      }
    }

    if (pools.length > 0) {
      shuffle(pools, rng);
      const a = pools[0];
      const corners = [a, a + 1, a + n, a + n + 1];
      shuffle(corners, rng);

      let patched = false;
      // Option A: expand an adjacent non-merging island under max size
      for (const cell of corners) {
        const adjIds: number[] = [];
        for (const nb of adj[cell]) {
          const o = owner[nb];
          if (o !== -1 && adjIds.indexOf(o) === -1) adjIds.push(o);
        }
        if (adjIds.length === 1) {
          const oid = adjIds[0];
          if (islands[oid].cells.length < cfg.maxIslandSize) {
            grid[cell] = 2;
            owner[cell] = oid;
            islands[oid].cells.push(cell);
            patched = true;
            fixedSomething = true;
            break;
          }
        }
      }

      // Option B: spawn a new 1-island inside the pool if isolated
      if (!patched && islands.length < maxAllowedIslands) {
        for (const cell of corners) {
          let isolated = true;
          for (const nb of adj[cell]) {
            if (owner[nb] !== -1) {
              isolated = false;
              break;
            }
          }
          if (isolated) {
            const newId = islands.length;
            grid[cell] = 2;
            owner[cell] = newId;
            islands.push({ cells: [cell], targetSize: 1 });
            patched = true;
            fixedSomething = true;
            break;
          }
        }
      }

      if (!patched) return null;
    }

    // 2. Repair disconnected sea components
    const seaComps = findSeaComponents(n, grid);
    if (seaComps.length > 1) {
      seaComps.sort((x, y) => x.length - y.length);
      const seaId = new Int32Array(total).fill(-1);
      for (let s = 0; s < seaComps.length; s++) {
        for (const cell of seaComps[s]) seaId[cell] = s;
      }

      let carved = false;
      const smallSet = seaComps[0];
      const bridgeCandidates: number[] = [];
      for (const sCell of smallSet) {
        for (const nb of adj[sCell]) {
          if (grid[nb] === 2 && bridgeCandidates.indexOf(nb) === -1) {
            bridgeCandidates.push(nb);
          }
        }
      }
      shuffle(bridgeCandidates, rng);

      for (const landCell of bridgeCandidates) {
        const oid = owner[landCell];
        if (islands[oid].cells.length <= 1) continue;
        // Prefer land cells touching >=2 distinct sea components
        const touchComps = new Set<number>();
        for (const nb of adj[landCell]) {
          if (seaId[nb] !== -1) touchComps.add(seaId[nb]);
        }
        if (touchComps.size < 2) continue;
        if (!isIslandStillConnectedAfterRemoval(n, grid, landCell, owner)) continue;

        grid[landCell] = 1;
        owner[landCell] = -1;
        islands[oid].cells = islands[oid].cells.filter((x) => x !== landCell);
        carved = true;
        fixedSomething = true;
        break;
      }

      if (!carved) {
        // Fallback: carve any non-articulation cell touching smallSet
        for (const landCell of bridgeCandidates) {
          const oid = owner[landCell];
          if (islands[oid].cells.length <= 1) continue;
          if (!isIslandStillConnectedAfterRemoval(n, grid, landCell, owner)) continue;
          grid[landCell] = 1;
          owner[landCell] = -1;
          islands[oid].cells = islands[oid].cells.filter((x) => x !== landCell);
          carved = true;
          fixedSomething = true;
          break;
        }
      }

      if (!carved) return null;
    }

    if (!fixedSomething) break;
  }

  if (hasSeaPool(n, grid) || !isSeaConnected(n, grid)) return null;

  const finalIslands = findLandComponents(n, grid);
  if (finalIslands.length < cfg.minIslands || finalIslands.length > maxAllowedIslands) {
    return null;
  }
  for (const isl of finalIslands) {
    if (isl.length > cfg.maxIslandSize) return null;
  }

  return { grid, islands: finalIslands };
}

function pickInitialClues(
  n: number,
  islands: number[][],
  rng: () => number,
  diff: DifficultyKey
): { clues: number[]; clueCellOfIsland: number[] } {
  const clues = new Array<number>(n * n).fill(0);
  const clueCellOfIsland = new Array<number>(islands.length).fill(0);

  for (let i = 0; i < islands.length; i++) {
    const cells = islands[i];
    if (cells.length === 1 || diff === 'facil') {
      const idx = cells[Math.floor(rng() * cells.length)];
      clues[idx] = cells.length;
      clueCellOfIsland[i] = idx;
      continue;
    }
    // Slight preference for interior / higher-degree cells on harder tiers
    const weighted = cells.slice();
    shuffle(weighted, rng);
    weighted.sort((a, b) => {
      const ar = Math.floor(a / n);
      const ac = a % n;
      const br = Math.floor(b / n);
      const bc = b % n;
      const aEdge = ar === 0 || ar === n - 1 || ac === 0 || ac === n - 1 ? 0 : 1;
      const bEdge = br === 0 || br === n - 1 || bc === 0 || bc === n - 1 ? 0 : 1;
      return bEdge - aEdge;
    });
    const pickPool = weighted.slice(0, Math.max(1, Math.ceil(weighted.length / 2)));
    const idx = pickPool[Math.floor(rng() * pickPool.length)];
    clues[idx] = cells.length;
    clueCellOfIsland[i] = idx;
  }

  return { clues, clueCellOfIsland };
}

function makePuzzleFrom(n: number, clues: number[], solution: number[]): NurikabePuzzle {
  let totalLand = 0;
  let clueCount = 0;
  for (let i = 0; i < clues.length; i++) {
    if (clues[i] > 0) {
      totalLand += clues[i];
      clueCount++;
    }
  }
  return {
    size: n,
    clues,
    solution,
    totalLand,
    totalSea: n * n - totalLand,
    clueCount,
  };
}

export function generateNurikabePuzzle(seed: number, diff: DifficultyKey): NurikabePuzzle {
  const cfg = DIFFICULTIES[diff];
  const rng = mulberry32(seed >>> 0);
  const n = cfg.size;

  const maxAttempts = diff === 'experto' ? 350 : 250;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const slack = attempt > 120 ? 2 : attempt > 60 ? 1 : 0;
    const cand = buildCandidateGrid(cfg, rng, slack);
    if (!cand) continue;

    const { grid, islands } = cand;
    const { clues, clueCellOfIsland } = pickInitialClues(n, islands, rng, diff);

    // Quick initial uniqueness check
    const maxRelocations = diff === 'facil' ? 6 : 10;
    let curClues = clues.slice();
    let curClueCells = clueCellOfIsland.slice();
    const triedKeys = new Set<string>();

    for (let reloc = 0; reloc <= maxRelocations; reloc++) {
      const key = curClueCells.join(',');
      if (triedKeys.has(key)) break;
      triedKeys.add(key);

      const res = solveNurikabe(n, curClues, 2, cfg.maxNodes);
      if (res.status === 'unique') {
        return makePuzzleFrom(n, curClues, res.solutions[0]);
      }
      if (res.status === 'none') break;

      if (res.status === 'multiple' && res.solutions.length >= 2) {
        // Counterexample-guided relocation: pick an island where altSol turned a land cell into sea
        const alt = res.solutions[0].every((v, i) => v === grid[i])
          ? res.solutions[1]
          : res.solutions[0];

        const relocOptions: { islandIdx: number; newCell: number }[] = [];
        for (let islIdx = 0; islIdx < islands.length; islIdx++) {
          const cells = islands[islIdx];
          if (cells.length <= 1) continue;
          for (const c of cells) {
            if (c !== curClueCells[islIdx] && alt[c] === 1) {
              relocOptions.push({ islandIdx: islIdx, newCell: c });
            }
          }
        }
        if (relocOptions.length === 0) break;
        shuffle(relocOptions, rng);

        let moved = false;
        for (const opt of relocOptions) {
          const oldCell = curClueCells[opt.islandIdx];
          const nextCells = curClueCells.slice();
          nextCells[opt.islandIdx] = opt.newCell;
          if (triedKeys.has(nextCells.join(','))) continue;
          curClues = curClues.slice();
          curClues[oldCell] = 0;
          curClues[opt.newCell] = islands[opt.islandIdx].length;
          curClueCells = nextCells;
          moved = true;
          break;
        }
        if (!moved) break;
      } else {
        // Timeout: relocate clue in largest multi-cell island toward another position or bail early
        if (reloc >= 1) break;
        const multi = islands
          .map((cells, idx) => ({ idx, len: cells.length }))
          .filter((x) => x.len >= 3)
          .sort((a, b) => b.len - a.len);
        if (multi.length === 0) break;
        const pick = multi[0].idx;
        const oldCell = curClueCells[pick];
        const alts = islands[pick].filter((c) => c !== oldCell);
        const newCell = alts[Math.floor(rng() * alts.length)];
        curClues = curClues.slice();
        curClues[oldCell] = 0;
        curClues[newCell] = islands[pick].length;
        curClueCells = curClueCells.slice();
        curClueCells[pick] = newCell;
      }
    }
  }

  // Deterministic high-budget fallback (strictly verified unique)
  for (let extra = 0; extra < 400; extra++) {
    const relaxed: DifficultyConfig = {
      ...cfg,
      minIslands: Math.max(cfg.minIslands, Math.ceil(n * n * 0.12)),
      maxIslands: Math.min(n * n, cfg.maxIslands + 4),
      maxIslandSize: Math.max(3, cfg.maxIslandSize - 2),
      maxNodes: cfg.maxNodes * 3,
    };
    const cand = buildCandidateGrid(relaxed, rng, 2);
    if (!cand) continue;
    const { clues } = pickInitialClues(n, cand.islands, rng, 'facil');
    const res = solveNurikabe(n, clues, 2, relaxed.maxNodes);
    if (res.status === 'unique') {
      return makePuzzleFrom(n, clues, res.solutions[0]);
    }
  }

  throw new Error(`Could not generate a unique Nurikabe puzzle for ${diff} (seed ${seed})`);
}

export function evaluateNurikabe(puzzle: NurikabePuzzle, board: NurikabeCell[]): NurikabeEvaluation {
  const n = puzzle.size;
  const total = n * n;
  const adj = getAdj(n);
  const { clues } = puzzle;

  const clueStatus = new Uint8Array(total);
  const poolConflicts = new Uint8Array(total);
  const landConflicts = new Uint8Array(total);
  const seaConflicts = new Uint8Array(total);

  let seaCount = 0;
  let landCount = 0;
  let unknownCount = 0;
  let hasConflict = false;

  // Effective live grid where clues are always land (2)
  const live = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    if (clues[i] > 0) {
      live[i] = 2;
      landCount++;
    } else {
      const v = board[i];
      live[i] = v;
      if (v === 1) seaCount++;
      else if (v === 2) landCount++;
      else unknownCount++;
    }
  }

  // 1. Live 2x2 sea blocks (strictly painted sea)
  for (let r = 0; r < n - 1; r++) {
    const row = r * n;
    for (let c = 0; c < n - 1; c++) {
      const a = row + c;
      if (live[a] === 1 && live[a + 1] === 1 && live[a + n] === 1 && live[a + n + 1] === 1) {
        poolConflicts[a] = 1;
        poolConflicts[a + 1] = 1;
        poolConflicts[a + n] = 1;
        poolConflicts[a + n + 1] = 1;
        hasConflict = true;
      }
    }
  }

  // 2. Live land components
  const seen = new Uint8Array(total);
  const q = new Int32Array(total);
  let completedIslands = 0;

  for (let i = 0; i < total; i++) {
    if (live[i] !== 2 || seen[i]) continue;
    let head = 0;
    let tail = 0;
    seen[i] = 1;
    q[tail++] = i;
    const compClues: number[] = [];
    let hasUnknownNeighbor = false;

    while (head < tail) {
      const cur = q[head++];
      if (clues[cur] > 0) compClues.push(cur);
      const nbs = adj[cur];
      for (let j = 0; j < nbs.length; j++) {
        const nb = nbs[j];
        if (live[nb] === 2 && !seen[nb]) {
          seen[nb] = 1;
          q[tail++] = nb;
        } else if (live[nb] === 0) {
          hasUnknownNeighbor = true;
        }
      }
    }

    if (compClues.length >= 2) {
      hasConflict = true;
      for (const cc of compClues) clueStatus[cc] = 2;
      for (let k = 0; k < tail; k++) landConflicts[q[k]] = 1;
    } else if (compClues.length === 1) {
      const cc = compClues[0];
      const target = clues[cc];
      if (tail > target) {
        hasConflict = true;
        clueStatus[cc] = 2;
        for (let k = 0; k < tail; k++) landConflicts[q[k]] = 1;
      } else if (tail === target) {
        clueStatus[cc] = 1;
        completedIslands++;
      } else if (!hasUnknownNeighbor) {
        hasConflict = true;
        clueStatus[cc] = 2;
        for (let k = 0; k < tail; k++) landConflicts[q[k]] = 1;
      }
    } else if (!hasUnknownNeighbor) {
      // Unclued land component completely trapped by sea/border
      hasConflict = true;
      for (let k = 0; k < tail; k++) landConflicts[q[k]] = 1;
    }
  }

  // 3. Live sea component connectivity (sealed-off sea pockets)
  const seaComps: { cells: number[]; hasUnknownExit: boolean }[] = [];
  for (let i = 0; i < total; i++) {
    if (live[i] !== 1 || seen[i]) continue;
    let head = 0;
    let tail = 0;
    seen[i] = 1;
    q[tail++] = i;
    const cells: number[] = [];
    let hasUnknownExit = false;
    while (head < tail) {
      const cur = q[head++];
      cells.push(cur);
      const nbs = adj[cur];
      for (let j = 0; j < nbs.length; j++) {
        const nb = nbs[j];
        if (live[nb] === 1 && !seen[nb]) {
          seen[nb] = 1;
          q[tail++] = nb;
        } else if (live[nb] === 0) {
          hasUnknownExit = true;
        }
      }
    }
    seaComps.push({ cells, hasUnknownExit });
  }

  if (seaComps.length > 1) {
    if (unknownCount === 0) {
      hasConflict = true;
      for (const sc of seaComps) {
        for (const cell of sc.cells) seaConflicts[cell] = 1;
      }
    } else {
      for (const sc of seaComps) {
        if (!sc.hasUnknownExit) {
          hasConflict = true;
          for (const cell of sc.cells) seaConflicts[cell] = 1;
        }
      }
    }
  }

  // 4. Win condition: treating remaining neutral cells (0) as sea (1),
  // check every Nurikabe rule strictly.
  let solved = false;
  if (!hasConflict && completedIslands === puzzle.clueCount && landCount === puzzle.totalLand) {
    const eff = new Array<number>(total);
    for (let i = 0; i < total; i++) {
      eff[i] = live[i] === 2 ? 2 : 1;
    }
    solved = isValidNurikabeSolution(n, clues, eff);
  }

  return {
    clueStatus,
    poolConflicts,
    landConflicts,
    seaConflicts,
    completedIslands,
    seaCount,
    landCount,
    unknownCount,
    hasConflict,
    solved,
  };
}

export function getNurikabeHint(puzzle: NurikabePuzzle, board: NurikabeCell[]): NurikabeHint | null {
  const n = puzzle.size;
  const total = n * n;
  const { clues, solution } = puzzle;

  // 1. Check wrong marks first
  for (let i = 0; i < total; i++) {
    if (clues[i] > 0) continue;
    const v = board[i];
    if (v !== 0 && v !== solution[i]) {
      const target = solution[i] as 1 | 2;
      return {
        index: i,
        value: target,
        kind: 'wrong-mark',
        reason:
          target === 2
            ? 'Esta casilla está marcada como mar, pero debe ser tierra.'
            : 'Esta casilla está marcada como tierra, pero debe ser mar.',
      };
    }
  }

  const ctx = makeCtx(n, clues);
  const grid = new Uint8Array(total);
  let hasUnknown = false;
  for (let i = 0; i < total; i++) {
    if (clues[i] > 0) {
      grid[i] = 2;
    } else {
      grid[i] = board[i];
      if (grid[i] === 0) hasUnknown = true;
    }
  }
  if (!hasUnknown) return null;

  const ws = makeWorkspace(total);
  const lc = buildLandComponents(ctx, grid, ws);
  if (!lc) {
    // Safety fallback if board already inconsistent (shouldn't happen after step 1)
    for (let i = 0; i < total; i++) {
      if (grid[i] === 0) {
        const target = solution[i] as 1 | 2;
        return {
          index: i,
          value: target,
          kind: 'logic-fallback',
          reason: target === 1 ? 'Esta casilla debe ser mar.' : 'Esta casilla debe ser tierra.',
        };
      }
    }
    return null;
  }

  const { adj, clueSizes, totalLand, targetSea } = ctx;
  const { numComps, compSize, compClueCount, compClueId, compCells, maxUnfinishedTarget } = lc;
  const { compOf, bfsQ, visited, dist, reachableAny } = ws;

  // 2. Completed island perimeter -> sea
  for (let cid = 0; cid < numComps; cid++) {
    if (compClueCount[cid] !== 1) continue;
    const target = clueSizes[compClueId[cid]];
    if (compSize[cid] !== target) continue;
    for (const cell of compCells[cid]) {
      for (const nb of adj[cell]) {
        if (grid[nb] === 0) {
          return {
            index: nb,
            value: 1,
            kind: 'complete-island',
            reason: `La isla ${target} ya está completa: rodéala de mar.`,
          };
        }
      }
    }
  }

  // 3. Avoid 2x2 sea block
  for (let r = 0; r < n - 1; r++) {
    const row = r * n;
    for (let c = 0; c < n - 1; c++) {
      const a = row + c;
      const cells = [a, a + 1, a + n, a + n + 1];
      let seaCnt = 0;
      let unkCnt = 0;
      let lastUnk = -1;
      for (const id of cells) {
        if (grid[id] === 1) seaCnt++;
        else if (grid[id] === 0) { unkCnt++; lastUnk = id; }
      }
      if (seaCnt === 3 && unkCnt === 1) {
        return {
          index: lastUnk,
          value: 2,
          kind: 'avoid-pool',
          reason: 'Evita un bloque 2×2 de mar: esta casilla debe ser tierra.',
        };
      }
    }
  }

  // 4. Separation between two islands / merge overflow
  for (let u = 0; u < total; u++) {
    if (grid[u] !== 0) continue;
    if (
      checkUnknownLandPlacement(
        ctx,
        grid,
        u,
        compOf,
        compSize,
        compClueCount,
        compClueId,
        maxUnfinishedTarget
      ) === 'must-sea'
    ) {
      return {
        index: u,
        value: 1,
        kind: 'separate-islands',
        reason: 'Separación entre islas: unir esta tierra rompería el tamaño o fusionaría pistas.',
      };
    }
  }

  // 5. Single liberty for unfinished islands / unclued land + L-corner pinch
  for (let cid = 0; cid < numComps; cid++) {
    const cluesFound = compClueCount[cid];
    const size = compSize[cid];
    let target = -1;
    if (cluesFound === 1) {
      target = clueSizes[compClueId[cid]];
      if (size === target) continue;
    }

    const epoch = nextEpoch(ws);
    const libs: number[] = [];
    for (const cell of compCells[cid]) {
      for (const nb of adj[cell]) {
        if (grid[nb] !== 0 || ws.libMark[nb] === epoch) continue;
        ws.libMark[nb] = epoch;
        if (
          checkUnknownLandPlacement(
            ctx,
            grid,
            nb,
            compOf,
            compSize,
            compClueCount,
            compClueId,
            maxUnfinishedTarget
          ) === 'ok'
        ) {
          libs.push(nb);
        }
      }
    }
    if (libs.length === 1) {
      if (cluesFound === 1) {
        return {
          index: libs[0],
          value: 2,
          kind: 'island-single-exit',
          reason: `Única salida de la isla ${target} para seguir creciendo.`,
        };
      }
      return {
        index: libs[0],
        value: 2,
        kind: 'unclued-land-exit',
        reason: 'Única salida de este grupo de tierra para alcanzar una pista.',
      };
    }
    if (cluesFound === 1 && target - size === 1 && libs.length === 2) {
      const a = libs[0];
      const b = libs[1];
      for (const w of adj[a]) {
        if (grid[w] !== 0 || w === b || ws.libMark[w] === epoch) continue;
        if (adj[b].indexOf(w) !== -1) {
          return {
            index: w,
            value: 1,
            kind: 'separate-islands',
            reason: `Elija la salida que elija la isla ${target}, esta esquina debe ser mar.`,
          };
        }
      }
    }
  }

  // 6. Sea single-exit & global counts
  let curSea = 0;
  let curLand = 0;
  let firstSea = -1;
  for (let i = 0; i < total; i++) {
    if (grid[i] === 1) {
      if (firstSea === -1) firstSea = i;
      curSea++;
    } else if (grid[i] === 2) curLand++;
  }

  if (curLand === totalLand) {
    for (let i = 0; i < total; i++) {
      if (grid[i] === 0) {
        return {
          index: i,
          value: 1,
          kind: 'unreachable',
          reason: 'Todas las casillas de tierra ya están completas: el resto es mar.',
        };
      }
    }
  }
  if (curSea === targetSea) {
    for (let i = 0; i < total; i++) {
      if (grid[i] === 0) {
        return {
          index: i,
          value: 2,
          kind: 'sea-connectivity',
          reason: 'El mar ya tiene todas sus casillas: el resto debe ser tierra.',
        };
      }
    }
  }

  if (firstSea !== -1 && curSea < targetSea) {
    const seaCompOf = ws.seaCompOf;
    seaCompOf.fill(-1);
    let scid = 0;
    for (let start = 0; start < total; start++) {
      if (grid[start] !== 1 || seaCompOf[start] !== -1) continue;
      const myId = scid++;
      let h = 0;
      let t = 0;
      seaCompOf[start] = myId;
      bfsQ[t++] = start;
      const epoch = nextEpoch(ws);
      let unkCount = 0;
      let lastUnk = -1;
      while (h < t) {
        const cur = bfsQ[h++];
        for (const nb of adj[cur]) {
          if (grid[nb] === 1 && seaCompOf[nb] === -1) {
            seaCompOf[nb] = myId;
            bfsQ[t++] = nb;
          } else if (grid[nb] === 0 && ws.libMark[nb] !== epoch) {
            ws.libMark[nb] = epoch;
            unkCount++;
            lastUnk = nb;
          }
        }
      }
      if (unkCount === 1) {
        return {
          index: lastUnk,
          value: 1,
          kind: 'sea-single-exit',
          reason: 'Única salida del mar para mantenerse conectado.',
        };
      }
    }
  }

  // 7. Unreachable cells & exact reachable area
  reachableAny.fill(0);
  for (let cid = 0; cid < numComps; cid++) {
    if (compClueCount[cid] !== 1) continue;
    const target = clueSizes[compClueId[cid]];
    const size = compSize[cid];
    if (size === target) continue;
    const rem = target - size;
    dist.fill(-1);
    let head = 0;
    let tail = 0;
    for (const cell of compCells[cid]) {
      dist[cell] = 0;
      bfsQ[tail++] = cell;
      reachableAny[cell] = 1;
    }
    while (head < tail) {
      const cur = bfsQ[head++];
      const d = dist[cur];
      if (d >= rem) continue;
      for (const nb of adj[cur]) {
        if (dist[nb] !== -1 || grid[nb] === 1) continue;
        const nbComp = compOf[nb];
        if (nbComp !== -1 && nbComp !== cid && compClueCount[nbComp] > 0) continue;
        if (cellTouchesOtherCluedComp(ctx, grid, nb, cid, compOf, compClueCount)) continue;
        if (
          grid[nb] === 0 &&
          cellUncluedNeighborOverflow(ctx, grid, nb, size, target, compOf, compSize, compClueCount)
        ) {
          continue;
        }
        dist[nb] = d + 1;
        bfsQ[tail++] = nb;
        reachableAny[nb] = 1;
      }
    }
    if (tail === target) {
      for (let k = 0; k < tail; k++) {
        const cell = bfsQ[k];
        if (grid[cell] === 0) {
          return {
            index: cell,
            value: 2,
            kind: 'island-single-exit',
            reason: `La isla ${target} necesita todas sus casillas alcanzables para completarse.`,
          };
        }
      }
    }
  }

  for (let i = 0; i < total; i++) {
    if (grid[i] === 0 && reachableAny[i] === 0) {
      return {
        index: i,
        value: 1,
        kind: 'unreachable',
        reason: 'Casilla inalcanzable por ninguna isla: debe ser mar.',
      };
    }
  }

  // 8. Sealed-off unknown cells from sea
  if (firstSea !== -1) {
    visited.fill(0);
    let head = 0;
    let tail = 0;
    visited[firstSea] = 1;
    bfsQ[tail++] = firstSea;
    while (head < tail) {
      const cur = bfsQ[head++];
      for (const nb of adj[cur]) {
        if (!visited[nb] && grid[nb] !== 2) {
          visited[nb] = 1;
          bfsQ[tail++] = nb;
        }
      }
    }
    for (let i = 0; i < total; i++) {
      if (grid[i] === 0 && !visited[i]) {
        return {
          index: i,
          value: 2,
          kind: 'sea-connectivity',
          reason: 'Esta casilla quedaría aislada del resto del mar: debe ser tierra.',
        };
      }
    }
  }

  // 9. 1-ply contradiction lookahead hint
  const trialWs = makeWorkspace(total);
  for (let i = 0; i < total; i++) {
    if (grid[i] !== 0) continue;
    let frontier = false;
    for (const nb of adj[i]) {
      if (grid[nb] !== 0) { frontier = true; break; }
    }
    if (!frontier) continue;

    const tSea = grid.slice();
    tSea[i] = 1;
    if (!propagate(ctx, tSea, trialWs)) {
      return {
        index: i,
        value: 2,
        kind: 'logic-fallback',
        reason: 'Si esta casilla fuese mar, provocaría una contradicción: debe ser tierra.',
      };
    }
    const tLand = grid.slice();
    tLand[i] = 2;
    if (!propagate(ctx, tLand, trialWs)) {
      return {
        index: i,
        value: 1,
        kind: 'logic-fallback',
        reason: 'Si esta casilla fuese tierra, provocaría una contradicción: debe ser mar.',
      };
    }
  }

  // 10. Deep fallback matching the unique solution
  for (let i = 0; i < total; i++) {
    if (grid[i] === 0) {
      const target = solution[i] as 1 | 2;
      return {
        index: i,
        value: target,
        kind: 'logic-fallback',
        reason:
          target === 1
            ? 'Deducción avanzada: esta casilla debe ser mar.'
            : 'Deducción avanzada: esta casilla debe ser tierra.',
      };
    }
  }
  return null;
}
