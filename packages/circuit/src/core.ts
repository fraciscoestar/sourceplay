import { mulberry32 } from './rng';

export type DifficultyKey = 'facil' | 'medio' | 'dificil' | 'experto';

export interface DifficultyConfig {
  key: DifficultyKey;
  label: string;
  sub: string;
  size: number;
  wrap: boolean;
}

export const DIFF_ORDER: DifficultyKey[] = ['facil', 'medio', 'dificil', 'experto'];

export const DIFFICULTIES: Record<DifficultyKey, DifficultyConfig> = {
  facil: { key: 'facil', label: 'Fácil', sub: '5×5', size: 5, wrap: false },
  medio: { key: 'medio', label: 'Medio', sub: '7×7', size: 7, wrap: false },
  dificil: { key: 'dificil', label: 'Difícil', sub: '9×9', size: 9, wrap: false },
  experto: { key: 'experto', label: 'Experto', sub: '11×11 · Bordes unidos', size: 11, wrap: true },
};

export const DIR_N = 1;
export const DIR_E = 2;
export const DIR_S = 4;
export const DIR_W = 8;

export const ALL_DIRS = [DIR_N, DIR_E, DIR_S, DIR_W] as const;

export function oppositeDir(dirBit: number): number {
  switch (dirBit) {
    case DIR_N: return DIR_S;
    case DIR_E: return DIR_W;
    case DIR_S: return DIR_N;
    case DIR_W: return DIR_E;
    default: return 0;
  }
}

export function popcount4(mask: number): number {
  const m = mask & 0xf;
  return (m & 1) + ((m >>> 1) & 1) + ((m >>> 2) & 1) + ((m >>> 3) & 1);
}

export function rotateMaskCW(mask: number, steps: number): number {
  const s = ((steps % 4) + 4) % 4;
  const m = mask & 0xf;
  if (s === 0) return m;
  return ((m << s) | (m >>> (4 - s))) & 0xf;
}

export function maskSymmetryOrder(mask: number): 1 | 2 | 4 {
  const m = mask & 0xf;
  if (m === 0 || m === 15) return 1;
  if (m === (DIR_N | DIR_S) || m === (DIR_E | DIR_W)) return 2;
  return 4;
}

export function minRotationsBetween(cur: number, sol: number): 0 | 1 | 2 {
  const c = cur & 0xf;
  const t = sol & 0xf;
  for (let s = 0; s < 4; s++) {
    if (rotateMaskCW(c, s) === t) {
      return (s === 3 ? 1 : s) as 0 | 1 | 2;
    }
  }
  return 0;
}

export function getNeighbor(idx: number, dirBit: number, size: number, wrap: boolean): number {
  let r = Math.floor(idx / size);
  let c = idx % size;
  if (dirBit === DIR_N) r -= 1;
  else if (dirBit === DIR_E) c += 1;
  else if (dirBit === DIR_S) r += 1;
  else if (dirBit === DIR_W) c -= 1;
  else return -1;

  if (wrap) {
    r = (r + size) % size;
    c = (c + size) % size;
    return r * size + c;
  }

  if (r < 0 || r >= size || c < 0 || c >= size) return -1;
  return r * size + c;
}

function isWrapStep(idx: number, dirBit: number, size: number): boolean {
  const r = Math.floor(idx / size);
  const c = idx % size;
  if (dirBit === DIR_N && r === 0) return true;
  if (dirBit === DIR_S && r === size - 1) return true;
  if (dirBit === DIR_W && c === 0) return true;
  if (dirBit === DIR_E && c === size - 1) return true;
  return false;
}

export function countWrapEdges(masks: number[], size: number): number {
  let count = 0;
  for (let i = 0; i < size * size; i++) {
    const c = i % size;
    const r = Math.floor(i / size);
    if (c === size - 1 && (masks[i] & DIR_E) !== 0) {
      const nb = r * size;
      if ((masks[nb] & DIR_W) !== 0) count++;
    }
    if (r === size - 1 && (masks[i] & DIR_S) !== 0) {
      const nb = c;
      if ((masks[nb] & DIR_N) !== 0) count++;
    }
  }
  return count;
}

export interface CircuitAnalysis {
  energized: boolean[];
  energizedCount: number;
  inLoop: boolean[];
  hasLoop: boolean;
  openEnds: number;
  isSolved: boolean;
}

export function analyzeCircuit(
  masks: number[],
  size: number,
  sourceIndex: number,
  wrap: boolean
): CircuitAnalysis {
  const total = size * size;
  const adj: Array<Array<{ to: number; edgeId: number }>> = Array.from({ length: total }, () => []);
  let openEnds = 0;
  let edgeId = 0;

  for (let u = 0; u < total; u++) {
    const m = masks[u] & 0xf;
    for (const d of ALL_DIRS) {
      if ((m & d) === 0) continue;
      const v = getNeighbor(u, d, size, wrap);
      if (v === -1 || (masks[v] & oppositeDir(d)) === 0) {
        openEnds++;
      } else if (u < v || (u === v && d < oppositeDir(d))) {
        adj[u].push({ to: v, edgeId });
        adj[v].push({ to: u, edgeId });
        edgeId++;
      }
    }
  }

  // BFS from power source
  const energized = new Array<boolean>(total).fill(false);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;
  energized[sourceIndex] = true;
  queue[tail++] = sourceIndex;
  while (head < tail) {
    const u = queue[head++];
    const neighbors = adj[u];
    for (let i = 0; i < neighbors.length; i++) {
      const v = neighbors[i].to;
      if (!energized[v]) {
        energized[v] = true;
        queue[tail++] = v;
      }
    }
  }
  const energizedCount = tail;

  // Iterative Tarjan bridge finding across entire mutual graph
  // Any non-bridge edge lies on at least one simple cycle.
  const disc = new Int32Array(total);
  const low = new Int32Array(total);
  const parentEdge = new Int32Array(total);
  const parentNode = new Int32Array(total);
  const edgeIdx = new Int32Array(total);
  parentEdge.fill(-1);
  parentNode.fill(-1);

  const inLoop = new Array<boolean>(total).fill(false);
  let timer = 0;
  const stackNode = new Int32Array(total);

  for (let start = 0; start < total; start++) {
    if (disc[start] !== 0) continue;
    let sp = 0;
    disc[start] = ++timer;
    low[start] = disc[start];
    stackNode[sp++] = start;

    while (sp > 0) {
      const u = stackNode[sp - 1];
      const neighbors = adj[u];
      if (edgeIdx[u] < neighbors.length) {
        const edge = neighbors[edgeIdx[u]++];
        const v = edge.to;
        if (edge.edgeId === parentEdge[u]) continue;

        if (disc[v] === 0) {
          parentNode[v] = u;
          parentEdge[v] = edge.edgeId;
          disc[v] = ++timer;
          low[v] = disc[v];
          stackNode[sp++] = v;
        } else {
          // Back-edge: part of a cycle
          if (disc[v] < low[u]) low[u] = disc[v];
          inLoop[u] = true;
          inLoop[v] = true;
        }
      } else {
        sp--;
        const p = parentNode[u];
        if (p !== -1) {
          if (low[u] < low[p]) low[p] = low[u];
          if (low[u] <= disc[p]) {
            inLoop[u] = true;
            inLoop[p] = true;
          }
        }
      }
    }
  }

  let hasLoop = false;
  for (let i = 0; i < total; i++) {
    if (inLoop[i]) {
      hasLoop = true;
      break;
    }
  }

  return {
    energized,
    energizedCount,
    inLoop,
    hasLoop,
    openEnds,
    isSolved: energizedCount === total && openEnds === 0 && !hasLoop,
  };
}

export interface CircuitPuzzle {
  difficulty: DifficultyKey;
  size: number;
  wrap: boolean;
  sourceIndex: number;
  solutionMasks: number[];
  initialMasks: number[];
  optimalMoves: number;
}

function generateSpanningTree(size: number, wrap: boolean, rng: () => number): number[] {
  const total = size * size;
  const masks = new Array<number>(total).fill(0);
  const visited = new Array<boolean>(total).fill(false);
  const deg = new Int8Array(total);

  const source = Math.floor(size / 2) * size + Math.floor(size / 2);
  visited[source] = true;
  const frontier: number[] = [source];

  const getUnvisitedDirs = (u: number): Array<{ dir: number; v: number; wrapped: boolean }> => {
    const out: Array<{ dir: number; v: number; wrapped: boolean }> = [];
    for (const dir of ALL_DIRS) {
      const v = getNeighbor(u, dir, size, wrap);
      if (v !== -1 && !visited[v]) {
        out.push({ dir, v, wrapped: wrap && isWrapStep(u, dir, size) });
      }
    }
    return out;
  };

  while (frontier.length > 0) {
    let fIdx = rng() < 0.5 ? frontier.length - 1 : Math.floor(rng() * frontier.length);
    let u = frontier[fIdx];
    let opts = getUnvisitedDirs(u);

    // Avoid degree-4 crosses when another frontier node of degree < 3 has space
    if (opts.length > 0 && deg[u] >= 3) {
      const altIndices: number[] = [];
      for (let i = 0; i < frontier.length; i++) {
        const cand = frontier[i];
        if (deg[cand] < 3 && getUnvisitedDirs(cand).length > 0) {
          altIndices.push(i);
        }
      }
      if (altIndices.length > 0) {
        fIdx = altIndices[Math.floor(rng() * altIndices.length)];
        u = frontier[fIdx];
        opts = getUnvisitedDirs(u);
      }
    }

    if (opts.length === 0) {
      frontier[fIdx] = frontier[frontier.length - 1];
      frontier.pop();
      continue;
    }

    let choice = opts[Math.floor(rng() * opts.length)];
    if (wrap) {
      const wrapOpts = opts.filter((o) => o.wrapped);
      if (wrapOpts.length > 0 && rng() < 0.72) {
        choice = wrapOpts[Math.floor(rng() * wrapOpts.length)];
      }
    }

    masks[u] |= choice.dir;
    masks[choice.v] |= oppositeDir(choice.dir);
    deg[u]++;
    deg[choice.v]++;
    visited[choice.v] = true;
    frontier.push(choice.v);
  }

  return masks;
}

export function generateCircuitPuzzle(seed: number, diffKey: DifficultyKey): CircuitPuzzle {
  const cfg = DIFFICULTIES[diffKey];
  const { size, wrap } = cfg;
  const total = size * size;
  const sourceIndex = Math.floor(size / 2) * size + Math.floor(size / 2);
  const rng = mulberry32(seed ^ (size * 0x9e3779b1));

  let bestSolution: number[] | null = null;
  let bestWrap = -1;
  const maxAttempts = wrap ? 12 : 1;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const sol = generateSpanningTree(size, wrap, rng);
    const wrapCount = wrap ? countWrapEdges(sol, size) : 0;
    if (!wrap || wrapCount >= 4) {
      bestSolution = sol;
      bestWrap = wrapCount;
      break;
    }
    if (wrapCount > bestWrap) {
      bestSolution = sol;
      bestWrap = wrapCount;
    }
  }

  const solutionMasks = bestSolution ?? generateSpanningTree(size, wrap, rng);
  const initialMasks = solutionMasks.slice();

  for (let i = 0; i < total; i++) {
    const order = maskSymmetryOrder(solutionMasks[i]);
    if (order === 1) continue;
    let offset = 0;
    if (rng() < 0.82) {
      offset = 1 + Math.floor(rng() * (order - 1));
    }
    initialMasks[i] = rotateMaskCW(solutionMasks[i], offset);
  }

  // Guarantee the starting state is never already solved
  if (analyzeCircuit(initialMasks, size, sourceIndex, wrap).isSolved) {
    for (let i = 0; i < total; i++) {
      if (maskSymmetryOrder(solutionMasks[i]) > 1) {
        initialMasks[i] = rotateMaskCW(initialMasks[i], 1);
        break;
      }
    }
  }

  let optimalMoves = 0;
  for (let i = 0; i < total; i++) {
    optimalMoves += minRotationsBetween(initialMasks[i], solutionMasks[i]);
  }

  return {
    difficulty: diffKey,
    size,
    wrap,
    sourceIndex,
    solutionMasks,
    initialMasks,
    optimalMoves,
  };
}

export interface CircuitHint {
  index: number;
  deltaSteps: 1 | -1 | 2;
  wasLocked: boolean;
}

export function getCircuitHint(
  puzzle: CircuitPuzzle,
  masks: number[],
  locked: boolean[]
): CircuitHint | null {
  const analysis = analyzeCircuit(masks, puzzle.size, puzzle.sourceIndex, puzzle.wrap);
  if (analysis.isSolved) return null;

  const total = puzzle.size * puzzle.size;
  const nearEnergized: number[] = [];
  const otherUnlocked: number[] = [];
  const lockedWrong: number[] = [];

  for (let i = 0; i < total; i++) {
    if ((masks[i] & 0xf) === (puzzle.solutionMasks[i] & 0xf)) continue;
    if (locked[i]) {
      lockedWrong.push(i);
      continue;
    }
    let touchesEnergized = analysis.energized[i];
    if (!touchesEnergized) {
      for (const d of ALL_DIRS) {
        const nb = getNeighbor(i, d, puzzle.size, puzzle.wrap);
        if (nb !== -1 && analysis.energized[nb]) {
          touchesEnergized = true;
          break;
        }
      }
    }
    if (touchesEnergized) nearEnergized.push(i);
    else otherUnlocked.push(i);
  }

  const pick =
    nearEnergized.length > 0
      ? nearEnergized[0]
      : otherUnlocked.length > 0
      ? otherUnlocked[0]
      : lockedWrong.length > 0
      ? lockedWrong[0]
      : -1;

  if (pick === -1) return null;

  const cur = masks[pick] & 0xf;
  const sol = puzzle.solutionMasks[pick] & 0xf;
  let deltaSteps: 1 | -1 | 2 = 2;
  if (rotateMaskCW(cur, 1) === sol) deltaSteps = 1;
  else if (rotateMaskCW(cur, 3) === sol) deltaSteps = -1;

  return {
    index: pick,
    deltaSteps,
    wasLocked: locked[pick],
  };
}
