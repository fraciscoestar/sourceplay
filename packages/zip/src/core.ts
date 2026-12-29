import { mulberry32 } from './rng';

export type DifficultyKey = 'facil' | 'medio' | 'dificil' | 'experto';

export interface DifficultyConfig {
  key: DifficultyKey;
  label: string;
  sub: string;
  size: number;
  baseCheckpoints: number;
  baseWalls: number;
  maxWalls: number;
  maxCheckpoints: number;
}

export const DIFFICULTIES: Record<DifficultyKey, DifficultyConfig> = {
  facil: { key: 'facil', label: 'Fácil', sub: '5×5', size: 5, baseCheckpoints: 6, baseWalls: 0, maxWalls: 0, maxCheckpoints: 10 },
  medio: { key: 'medio', label: 'Medio', sub: '6×6', size: 6, baseCheckpoints: 7, baseWalls: 3, maxWalls: 8, maxCheckpoints: 11 },
  dificil: { key: 'dificil', label: 'Difícil', sub: '7×7', size: 7, baseCheckpoints: 9, baseWalls: 6, maxWalls: 14, maxCheckpoints: 13 },
  experto: { key: 'experto', label: 'Experto', sub: '8×8', size: 8, baseCheckpoints: 12, baseWalls: 14, maxWalls: 26, maxCheckpoints: 18 },
};

export const DIFF_ORDER: DifficultyKey[] = ['facil', 'medio', 'dificil', 'experto'];

export interface ZipPuzzle {
  difficulty: DifficultyKey;
  size: number;
  solution: number[]; // ordered cell indices length N*N
  checkpoints: Int32Array; // -1 or 1..K per cell
  checkpointCells: number[]; // index 0 -> cell of checkpoint 1, etc.
  walls: Set<string>; // canonical "min,max" blocked edge keys
}

export interface ZipHint {
  type: 'next' | 'rewind';
  cellIdx: number;
  rewindToStep?: number;
  reason: string;
}

const ORTHO: ReadonlyArray<readonly [number, number]> = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
];

export function edgeKey(a: number, b: number): string {
  return a < b ? `${a},${b}` : `${b},${a}`;
}

export function isWallBetween(walls: ReadonlySet<string>, a: number, b: number): boolean {
  return walls.has(edgeKey(a, b));
}

export function areOrthoNeighbors(n: number, a: number, b: number): boolean {
  const ar = Math.floor(a / n);
  const ac = a % n;
  const br = Math.floor(b / n);
  const bc = b % n;
  return Math.abs(ar - br) + Math.abs(ac - bc) === 1;
}

function generateHamiltonianPath(n: number, rng: () => number): number[] {
  const total = n * n;
  const path: number[] = [];
  for (let r = 0; r < n; r++) {
    if (r % 2 === 0) {
      for (let c = 0; c < n; c++) path.push(r * n + c);
    } else {
      for (let c = n - 1; c >= 0; c--) path.push(r * n + c);
    }
  }

  const pos = new Int32Array(total);
  for (let i = 0; i < total; i++) pos[path[i]] = i;

  const reverseRange = (l: number, r: number): void => {
    let i = l;
    let j = r;
    while (i < j) {
      const tmp = path[i];
      path[i] = path[j];
      path[j] = tmp;
      pos[path[i]] = i;
      pos[path[j]] = j;
      i++;
      j--;
    }
  };

  // Backbite MCMC moves
  const iters = n * n * 10;
  for (let step = 0; step < iters; step++) {
    const flipTail = rng() < 0.5;
    const endCell = flipTail ? path[total - 1] : path[0];
    const er = Math.floor(endCell / n);
    const ec = endCell % n;

    const nbrs: number[] = [];
    for (const [dr, dc] of ORTHO) {
      const nr = er + dr;
      const nc = ec + dc;
      if (nr >= 0 && nr < n && nc >= 0 && nc < n) {
        const ni = nr * n + nc;
        const p = pos[ni];
        if (flipTail ? p < total - 2 : p > 1) nbrs.push(p);
      }
    }
    if (nbrs.length === 0) continue;
    const targetPos = nbrs[Math.floor(rng() * nbrs.length)];
    if (flipTail) reverseRange(targetPos + 1, total - 1);
    else reverseRange(0, targetPos - 1);
  }

  return path;
}

export function solveZipCount(
  n: number,
  checkpoints: ArrayLike<number>,
  checkpointCells: readonly number[],
  walls: ReadonlySet<string>,
  maxSol: number = 2,
  nodeLimit: number = 20000
): { count: number; firstSol: number[] | null; secondSol: number[] | null; aborted: boolean } {
  const total = n * n;
  const kTotal = checkpointCells.length;
  const adj: number[][] = Array.from({ length: total }, () => []);
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const idx = r * n + c;
      for (const [dr, dc] of ORTHO) {
        const nr = r + dr;
        const nc = c + dc;
        if (nr >= 0 && nr < n && nc >= 0 && nc < n) {
          const ni = nr * n + nc;
          if (!isWallBetween(walls, idx, ni)) adj[idx].push(ni);
        }
      }
    }
  }

  const visited = new Uint8Array(total);
  const path = new Int32Array(total);
  const bfsSeen = new Int32Array(total);
  const bfsQ = new Int32Array(total);
  let bfsStamp = 0;

  let count = 0;
  let firstSol: number[] | null = null;
  let secondSol: number[] | null = null;
  let nodes = 0;
  let aborted = false;

  const endCell = checkpointCells[kTotal - 1];

  const isRemainingConnected = (curCell: number, remainingCount: number): boolean => {
    if (remainingCount <= 1) return true;
    bfsStamp++;
    let head = 0;
    let tail = 0;
    bfsSeen[curCell] = bfsStamp;
    bfsQ[tail++] = curCell;
    let reached = 0;
    while (head < tail) {
      const u = bfsQ[head++];
      const nbrs = adj[u];
      for (let i = 0; i < nbrs.length; i++) {
        const v = nbrs[i];
        if (!visited[v] && bfsSeen[v] !== bfsStamp) {
          bfsSeen[v] = bfsStamp;
          bfsQ[tail++] = v;
          reached++;
        }
      }
    }
    return reached === remainingCount;
  };

  const dfs = (cur: number, step: number, nextCp: number): void => {
    if (count >= maxSol || aborted) return;
    if (++nodes > nodeLimit) {
      aborted = true;
      return;
    }

    path[step] = cur;
    if (step === total - 1) {
      if (cur === endCell && nextCp === kTotal) {
        count++;
        if (count === 1) firstSol = Array.from(path);
        else if (count === 2) secondSol = Array.from(path);
      }
      return;
    }

    const rem = total - 1 - step;
    const targetCpCell = checkpointCells[nextCp];
    // Manhattan bound to next checkpoint & parity/distance feasibility
    const cr = Math.floor(cur / n);
    const cc = cur % n;
    const tr = Math.floor(targetCpCell / n);
    const tc = targetCpCell % n;
    const dist = Math.abs(cr - tr) + Math.abs(cc - tc);
    if (dist > rem) return;

    // Cannot arrive at final end cell before visiting all cells
    if (cur === endCell) return;

    // Check unvisited dead-ends: any unvisited cell (except endCell) with 0 free neighbors fails;
    // any unvisited cell (except endCell) with 1 free neighbor must be adjacent to cur (forced next move!)
    const nbrs = adj[cur];
    let forcedMove = -1;
    for (let i = 0; i < total; i++) {
      if (visited[i] || i === endCell) continue;
      let freeDeg = 0;
      let adjToCur = false;
      const inbrs = adj[i];
      for (let k = 0; k < inbrs.length; k++) {
        const nb = inbrs[k];
        if (nb === cur) adjToCur = true;
        else if (!visited[nb]) freeDeg++;
      }
      if (freeDeg === 0) {
        if (!adjToCur) return;
        if (forcedMove !== -1 && forcedMove !== i) return;
        forcedMove = i;
      }
    }

    if (!isRemainingConnected(cur, rem)) return;

    const tryNext = (nxt: number): void => {
      if (visited[nxt]) return;
      const cpVal = checkpoints[nxt];
      let nextNextCp = nextCp;
      if (cpVal !== -1) {
        if (cpVal !== nextCp + 1) return;
        nextNextCp = nextCp + 1;
      }
      visited[nxt] = 1;
      dfs(nxt, step + 1, nextNextCp);
      visited[nxt] = 0;
    };

    if (forcedMove !== -1) {
      tryNext(forcedMove);
      return;
    }

    // Order neighbors by Warnsdorff (fewest onward unvisited neighbors)
    const cands: Array<{ cell: number; deg: number }> = [];
    for (let i = 0; i < nbrs.length; i++) {
      const nb = nbrs[i];
      if (visited[nb]) continue;
      const cpVal = checkpoints[nb];
      if (cpVal !== -1 && cpVal !== nextCp + 1) continue;
      let deg = 0;
      const nn = adj[nb];
      for (let k = 0; k < nn.length; k++) if (!visited[nn[k]]) deg++;
      cands.push({ cell: nb, deg });
    }
    cands.sort((a, b) => a.deg - b.deg);

    for (let i = 0; i < cands.length; i++) {
      tryNext(cands[i].cell);
      if (count >= maxSol || aborted) return;
    }
  };

  const startCell = checkpointCells[0];
  visited[startCell] = 1;
  dfs(startCell, 0, 1);

  return { count, firstSol, secondSol, aborted };
}

function buildCheckpoints(n: number, path: readonly number[], indices: number[]): { checkpoints: Int32Array; checkpointCells: number[] } {
  indices.sort((a, b) => a - b);
  const checkpoints = new Int32Array(n * n).fill(-1);
  const checkpointCells: number[] = [];
  for (let i = 0; i < indices.length; i++) {
    const cell = path[indices[i]];
    checkpoints[cell] = i + 1;
    checkpointCells.push(cell);
  }
  return { checkpoints, checkpointCells };
}

export function generateZipPuzzle(seed: number, diffKey: DifficultyKey): ZipPuzzle {
  const cfg = DIFFICULTIES[diffKey];
  const n = cfg.size;
  const total = n * n;
  const rng = mulberry32((seed ^ Math.imul(n, 0x27d4eb2f)) >>> 0);

  for (let att = 0; att < 90; att++) {
    const sol = generateHamiltonianPath(n, rng);
    const solEdges = new Set<string>();
    for (let i = 0; i < total - 1; i++) solEdges.add(edgeKey(sol[i], sol[i + 1]));

    // Initial well-spaced checkpoint indices along solution
    const cpIndices: number[] = [0, total - 1];
    const innerCount = cfg.baseCheckpoints - 2;
    for (let k = 1; k <= innerCount; k++) {
      const target = Math.round((k * (total - 1)) / (innerCount + 1));
      const jitter = Math.floor(rng() * 3) - 1;
      const idx = Math.max(1, Math.min(total - 2, target + jitter));
      if (!cpIndices.includes(idx)) cpIndices.push(idx);
    }

    // Seed initial non-solution walls between orthogonal neighbors
    const walls = new Set<string>();
    const nonSolEdges: string[] = [];
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        const a = r * n + c;
        if (c + 1 < n) {
          const b = a + 1;
          const ek = edgeKey(a, b);
          if (!solEdges.has(ek)) nonSolEdges.push(ek);
        }
        if (r + 1 < n) {
          const b = a + n;
          const ek = edgeKey(a, b);
          if (!solEdges.has(ek)) nonSolEdges.push(ek);
        }
      }
    }
    for (let i = nonSolEdges.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const t = nonSolEdges[i]; nonSolEdges[i] = nonSolEdges[j]; nonSolEdges[j] = t;
    }
    for (let i = 0; i < Math.min(cfg.baseWalls, nonSolEdges.length); i++) {
      walls.add(nonSolEdges[i]);
    }

    // Counterexample-guided refinement: add walls or checkpoints until unique!
    let ok = false;
    for (let step = 0; step < 26; step++) {
      const { checkpoints, checkpointCells } = buildCheckpoints(n, sol, cpIndices);
      const res = solveZipCount(n, checkpoints, checkpointCells, walls, 2, 8000);
      if (!res.aborted && res.count === 1) {
        ok = true;
        break;
      }
      if (res.aborted) {
        // Add checkpoint in longest gap to tighten search space
        cpIndices.sort((a, b) => a - b);
        let bestGap = -1;
        let mid = -1;
        for (let i = 0; i < cpIndices.length - 1; i++) {
          const gap = cpIndices[i + 1] - cpIndices[i];
          if (gap > bestGap) { bestGap = gap; mid = Math.floor((cpIndices[i] + cpIndices[i + 1]) / 2); }
        }
        if (mid > 0 && !cpIndices.includes(mid) && cpIndices.length < cfg.maxCheckpoints) {
          cpIndices.push(mid);
          continue;
        }
        // Else add a wall
        if (walls.size < cfg.maxWalls) {
          const extra = nonSolEdges.find((e) => !walls.has(e));
          if (extra) { walls.add(extra); continue; }
        }
        break;
      }
      if (!res.secondSol) break;

      // Prefer blocking a differing edge with a wall if budget allows
      let addedWall = false;
      if (walls.size < cfg.maxWalls) {
        const diffEdges: string[] = [];
        for (let i = 0; i < total - 1; i++) {
          const ek = edgeKey(res.secondSol[i], res.secondSol[i + 1]);
          if (!solEdges.has(ek) && !walls.has(ek)) diffEdges.push(ek);
        }
        if (diffEdges.length > 0) {
          walls.add(diffEdges[Math.floor(rng() * diffEdges.length)]);
          addedWall = true;
        }
      }
      if (!addedWall) {
        if (cpIndices.length >= cfg.maxCheckpoints) break;
        const diffIdx: number[] = [];
        for (let i = 1; i < total - 1; i++) {
          if (res.secondSol[i] !== sol[i] && !cpIndices.includes(i)) diffIdx.push(i);
        }
        if (diffIdx.length === 0) break;
        cpIndices.push(diffIdx[Math.floor(rng() * diffIdx.length)]);
      }
    }

    if (ok) {
      const { checkpoints, checkpointCells } = buildCheckpoints(n, sol, cpIndices);
      return { difficulty: diffKey, size: n, solution: sol, checkpoints, checkpointCells, walls };
    }
  }

  // Fallback: serpentine path with guaranteed unique wall corridor
  const sol: number[] = [];
  for (let r = 0; r < n; r++) {
    if (r % 2 === 0) for (let c = 0; c < n; c++) sol.push(r * n + c);
    else for (let c = n - 1; c >= 0; c--) sol.push(r * n + c);
  }
  const solEdges = new Set<string>();
  for (let i = 0; i < total - 1; i++) solEdges.add(edgeKey(sol[i], sol[i + 1]));
  const walls = new Set<string>();
  if (cfg.maxWalls > 0) {
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        const a = r * n + c;
        if (c + 1 < n && !solEdges.has(edgeKey(a, a + 1))) walls.add(edgeKey(a, a + 1));
        if (r + 1 < n && !solEdges.has(edgeKey(a, a + n))) walls.add(edgeKey(a, a + n));
      }
    }
  }
  const cpIdx = [0, Math.floor(total / 2), total - 1];
  const { checkpoints, checkpointCells } = buildCheckpoints(n, sol, cpIdx);
  return { difficulty: diffKey, size: n, solution: sol, checkpoints, checkpointCells, walls };
}

export function isZipSolved(puzzle: ZipPuzzle, path: readonly number[]): boolean {
  const total = puzzle.size * puzzle.size;
  if (path.length !== total) return false;
  if (path[0] !== puzzle.checkpointCells[0]) return false;
  if (path[total - 1] !== puzzle.checkpointCells[puzzle.checkpointCells.length - 1]) return false;

  const seen = new Uint8Array(total);
  let nextCp = 1;
  for (let i = 0; i < total; i++) {
    const cell = path[i];
    if (seen[cell]) return false;
    seen[cell] = 1;
    if (i > 0) {
      if (!areOrthoNeighbors(puzzle.size, path[i - 1], cell)) return false;
      if (isWallBetween(puzzle.walls, path[i - 1], cell)) return false;
    }
    const cp = puzzle.checkpoints[cell];
    if (cp !== -1) {
      if (cp !== nextCp) return false;
      nextCp++;
    }
  }
  return nextCp === puzzle.checkpointCells.length + 1;
}

export function nextExpectedCheckpoint(puzzle: ZipPuzzle, path: readonly number[]): number {
  let nextCp = 1;
  for (let i = 0; i < path.length; i++) {
    if (puzzle.checkpoints[path[i]] === nextCp) nextCp++;
  }
  return nextCp;
}

export function getZipHint(puzzle: ZipPuzzle, path: readonly number[]): ZipHint | null {
  const sol = puzzle.solution;
  if (isZipSolved(puzzle, path)) return null;

  for (let i = 0; i < path.length; i++) {
    if (path[i] !== sol[i]) {
      const rewindIdx = Math.max(0, i - 1);
      return {
        type: 'rewind',
        cellIdx: path[rewindIdx],
        rewindToStep: rewindIdx,
        reason: `El camino se desvió en el paso ${i + 1}. Retrocede hasta la casilla marcada.`,
      };
    }
  }

  if (path.length < sol.length) {
    return {
      type: 'next',
      cellIdx: sol[path.length],
      reason: 'Siguiente casilla del único camino posible.',
    };
  }
  return null;
}
