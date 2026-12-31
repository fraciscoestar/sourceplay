import { mulberry32 } from './rng';

export type DifficultyKey = 'facil' | 'medio' | 'dificil' | 'experto';

export interface DifficultyConfig {
  key: DifficultyKey;
  label: string;
  size: number;
  sub: string;
  minMilestones: number;
  maxMilestones: number;
  allowsClosed: boolean;
}

export const DIFF_ORDER: DifficultyKey[] = ['facil', 'medio', 'dificil', 'experto'];

export const DIFFICULTIES: Record<DifficultyKey, DifficultyConfig> = {
  facil: {
    key: 'facil',
    label: 'Fácil',
    size: 5,
    sub: '5×5',
    minMilestones: 0,
    maxMilestones: 0,
    allowsClosed: false,
  },
  medio: {
    key: 'medio',
    label: 'Medio',
    size: 6,
    sub: '6×6',
    minMilestones: 2,
    maxMilestones: 2,
    allowsClosed: false,
  },
  dificil: {
    key: 'dificil',
    label: 'Difícil',
    size: 7,
    sub: '7×7',
    minMilestones: 3,
    maxMilestones: 4,
    allowsClosed: false,
  },
  experto: {
    key: 'experto',
    label: 'Experto',
    size: 8,
    sub: '8×8',
    minMilestones: 5,
    maxMilestones: 6,
    allowsClosed: true,
  },
};

const KNIGHT_DELTAS: ReadonlyArray<readonly [number, number]> = [
  [-2, -1],
  [-2, 1],
  [-1, -2],
  [-1, 2],
  [1, -2],
  [1, 2],
  [2, -1],
  [2, 1],
];

/**
 * Symmetric blocked-square patterns for 7×7 (49 squares: 25 even, 24 odd).
 * Every pattern preserves |L - D| <= 1 so an open Hamiltonian knight's tour exists.
 */
const SEVEN_BLOCKED_PATTERNS: ReadonlyArray<ReadonlyArray<readonly [number, number]>> = [
  // 1 blocked square (center even -> 24L / 24D)
  [[3, 3]],
  // 2 blocked squares (both even -> 23L / 24D)
  [[0, 0], [6, 6]],
  [[0, 6], [6, 0]],
  [[1, 1], [5, 5]],
  [[1, 5], [5, 1]],
  [[2, 2], [4, 4]],
  [[2, 4], [4, 2]],
  [[0, 2], [6, 4]],
  [[0, 4], [6, 2]],
  [[2, 0], [4, 6]],
  [[4, 0], [2, 6]],
  [[1, 3], [5, 3]],
  [[3, 1], [3, 5]],
  [[0, 0], [0, 6]],
  [[6, 0], [6, 6]],
  [[0, 0], [6, 0]],
  [[0, 6], [6, 6]],
  // 4 blocked squares (2 even + 2 odd -> 23L / 22D)
  [[0, 0], [6, 6], [2, 3], [4, 3]],
  [[0, 6], [6, 0], [3, 2], [3, 4]],
  [[1, 1], [5, 5], [1, 4], [5, 2]],
  [[1, 5], [5, 1], [1, 2], [5, 4]],
  [[2, 2], [4, 4], [2, 3], [4, 3]],
  [[2, 4], [4, 2], [3, 2], [3, 4]],
  [[0, 2], [6, 4], [2, 1], [4, 5]],
  [[0, 4], [6, 2], [2, 5], [4, 1]],
  [[1, 3], [5, 3], [3, 2], [3, 4]],
  [[3, 1], [3, 5], [2, 3], [4, 3]],
];

export interface MilestoneEntry {
  step: number;
  cell: number;
}

export interface KnightsTourPuzzle {
  size: number;
  difficulty: DifficultyKey;
  closedTour: boolean;
  blocked: number[];
  blockedCount: number;
  targetLength: number;
  startCell: number;
  /** 1-based stepNumber -> cellIndex (always contains 1 -> startCell). */
  milestones: Record<number, number>;
  /** Sorted list of milestones (including step 1). */
  milestoneList: MilestoneEntry[];
  /** Length size*size; 0 if cell is not a milestone, otherwise 1-based required step. */
  milestoneStepByCell: number[];
  neighbors: number[][];
  distMatrix: Uint8Array;
  solutionPath: number[];
}

export interface GenerateOptions {
  closedTour?: boolean;
}

export interface MoveCheckResult {
  allowed: boolean;
  code?: 'blocked' | 'visited' | 'not-knight' | 'wrong-step-cell' | 'early-milestone' | 'not-closed';
  reason?: string;
}

export interface TourEvaluation {
  visitedCount: number;
  targetLength: number;
  solved: boolean;
  closedSatisfied: boolean;
  nextMilestoneStep: number | null;
  nextMilestoneCell: number | null;
  legalMoves: number[];
  reservedMoves: number[];
  closingMoves: number[];
}

export interface KnightsTourHint {
  kind: 'move' | 'backtrack';
  targetCell: number;
  rewindToStep?: number;
  reason: string;
}

export function isKnightMove(a: number, b: number, size: number): boolean {
  const ar = Math.floor(a / size);
  const ac = a % size;
  const br = Math.floor(b / size);
  const bc = b % size;
  const dr = Math.abs(ar - br);
  const dc = Math.abs(ac - bc);
  return (dr === 1 && dc === 2) || (dr === 2 && dc === 1);
}

function buildNeighbors(size: number, blocked: number[]): number[][] {
  const total = size * size;
  const neighbors: number[][] = Array.from({ length: total }, () => []);
  for (let i = 0; i < total; i++) {
    if (blocked[i]) continue;
    const r = Math.floor(i / size);
    const c = i % size;
    for (let d = 0; d < KNIGHT_DELTAS.length; d++) {
      const nr = r + KNIGHT_DELTAS[d][0];
      const nc = c + KNIGHT_DELTAS[d][1];
      if (nr >= 0 && nr < size && nc >= 0 && nc < size) {
        const j = nr * size + nc;
        if (!blocked[j]) neighbors[i].push(j);
      }
    }
  }
  return neighbors;
}

function computeDistMatrix(size: number, blocked: number[], neighbors: number[][]): Uint8Array {
  const total = size * size;
  const dist = new Uint8Array(total * total);
  dist.fill(255);
  const queue = new Int32Array(total);
  for (let src = 0; src < total; src++) {
    if (blocked[src]) continue;
    const base = src * total;
    dist[base + src] = 0;
    let head = 0;
    let tail = 0;
    queue[tail++] = src;
    while (head < tail) {
      const u = queue[head++];
      const du = dist[base + u] + 1;
      const adj = neighbors[u];
      for (let i = 0; i < adj.length; i++) {
        const v = adj[i];
        if (dist[base + v] === 255) {
          dist[base + v] = du;
          queue[tail++] = v;
        }
      }
    }
  }
  return dist;
}

function centerDistSq(cell: number, size: number): number {
  const center = (size - 1) / 2;
  const r = Math.floor(cell / size) - center;
  const c = (cell % size) - center;
  return r * r + c * c;
}

function cellParity(cell: number, size: number): number {
  return (Math.floor(cell / size) + (cell % size)) & 1;
}

function isUnvisitedConnected(
  startNode: number,
  expectedCount: number,
  visited: Uint8Array,
  blocked: number[],
  neighbors: number[][],
  queue: Int32Array,
  seen: Uint8Array,
  stamp: number,
): boolean {
  if (expectedCount <= 1) return true;
  let head = 0;
  let tail = 0;
  const startAdj = neighbors[startNode];
  for (let i = 0; i < startAdj.length; i++) {
    const nb = startAdj[i];
    if (!visited[nb] && !blocked[nb] && seen[nb] !== stamp) {
      seen[nb] = stamp;
      queue[tail++] = nb;
    }
  }
  if (tail === 0) return false;
  while (head < tail) {
    const u = queue[head++];
    const adj = neighbors[u];
    for (let i = 0; i < adj.length; i++) {
      const v = adj[i];
      if (!visited[v] && !blocked[v] && seen[v] !== stamp) {
        seen[v] = stamp;
        queue[tail++] = v;
      }
    }
  }
  return tail === expectedCount;
}

type TieMode = 'farthest-center' | 'random' | 'next-milestone';

interface SearchOutcome {
  status: 'solved' | 'unsolvable' | 'timeout';
  path?: number[];
}

interface SearchContext {
  size: number;
  total: number;
  targetLength: number;
  closedTour: boolean;
  startCell: number;
  blocked: number[];
  neighbors: number[][];
  distMatrix: Uint8Array;
  milestoneCellByStep: Int32Array;
  milestoneStepByCell: Int32Array;
  milestoneList: MilestoneEntry[];
  visited: Uint8Array;
  deg: Int32Array;
  path: Int32Array;
  adjMark: Uint8Array;
  bfsQueue: Int32Array;
  bfsSeen: Uint8Array;
  bfsStamp: number;
  nodeCount: number;
  nodeLimit: number;
  hitLimit: boolean;
  tieMode: TieMode;
  rng: () => number;
  priority: Float64Array;
}

function getNextMilestone(ctx: SearchContext, afterStep: number): MilestoneEntry | null {
  for (let i = 0; i < ctx.milestoneList.length; i++) {
    const m = ctx.milestoneList[i];
    if (m.step > afterStep) return m;
  }
  return null;
}

function checkForwardConstraints(ctx: SearchContext, next: number, nextStep: number): boolean {
  const rem = ctx.targetLength - nextStep;
  if (rem === 0) {
    if (!ctx.closedTour) return true;
    const adjStart = ctx.neighbors[ctx.startCell];
    for (let i = 0; i < adjStart.length; i++) {
      if (adjStart[i] === next) return true;
    }
    return false;
  }

  // Distance + parity check to all remaining milestones.
  const nextParity = cellParity(next, ctx.size);
  const base = next * ctx.total;
  let checkedNext = false;
  for (let i = 0; i < ctx.milestoneList.length; i++) {
    const m = ctx.milestoneList[i];
    if (m.step <= nextStep) continue;
    const delta = m.step - nextStep;
    if (ctx.distMatrix[base + m.cell] > delta) return false;
    if (((nextParity ^ cellParity(m.cell, ctx.size)) & 1) !== (delta & 1)) return false;
    if (!checkedNext) {
      checkedNext = true;
      // If remaining steps > 1 and next milestone is locked, ensure we didn't trap it.
      if (rem === 1 && m.cell !== next && m.step === ctx.targetLength) {
        // The single remaining cell must be m.cell and adjacent to next.
        const adj = ctx.neighbors[next];
        let found = false;
        for (let j = 0; j < adj.length; j++) {
          if (adj[j] === m.cell) {
            found = true;
            break;
          }
        }
        if (!found) return false;
      }
    }
  }

  if (ctx.closedTour) {
    const jumpsToClose = ctx.targetLength - nextStep + 1;
    if (ctx.distMatrix[base + ctx.startCell] > jumpsToClose) return false;
    if (rem >= 1) {
      const startAdj = ctx.neighbors[ctx.startCell];
      let hasOpenStartNeighbor = false;
      for (let i = 0; i < startAdj.length; i++) {
        if (!ctx.visited[startAdj[i]]) {
          hasOpenStartNeighbor = true;
          break;
        }
      }
      if (!hasOpenStartNeighbor) return false;
    }
  }

  if (rem === 1) {
    const adj = ctx.neighbors[next];
    let lastCell = -1;
    for (let i = 0; i < adj.length; i++) {
      const nb = adj[i];
      if (!ctx.visited[nb]) {
        lastCell = nb;
        break;
      }
    }
    if (lastCell === -1) return false;
    const reqLast = ctx.milestoneCellByStep[ctx.targetLength];
    if (reqLast !== -1 && reqLast !== lastCell) return false;
    const mStep = ctx.milestoneStepByCell[lastCell];
    if (mStep !== 0 && mStep !== ctx.targetLength) return false;
    if (ctx.closedTour) {
      const startAdj = ctx.neighbors[ctx.startCell];
      let closes = false;
      for (let i = 0; i < startAdj.length; i++) {
        if (startAdj[i] === lastCell) {
          closes = true;
          break;
        }
      }
      if (!closes) return false;
    }
    return true;
  }

  // Mark neighbors of `next` for O(1) adjacency lookup during degree check.
  const nextAdj = ctx.neighbors[next];
  for (let i = 0; i < nextAdj.length; i++) {
    ctx.adjMark[nextAdj[i]] = 1;
  }

  let deg1NonAdjCount = 0;
  let valid = true;
  const reqFinal = ctx.milestoneCellByStep[ctx.targetLength];

  for (let u = 0; u < ctx.total; u++) {
    if (ctx.blocked[u] || ctx.visited[u]) continue;
    const d = ctx.deg[u];
    if (d === 0) {
      valid = false;
      break;
    }
    if (d === 1 && ctx.adjMark[u] === 0) {
      // u must be the final step (targetLength).
      const mStep = ctx.milestoneStepByCell[u];
      if (mStep !== 0 && mStep < ctx.targetLength) {
        valid = false;
        break;
      }
      if (reqFinal !== -1 && reqFinal !== u) {
        valid = false;
        break;
      }
      if (ctx.closedTour) {
        const sAdj = ctx.neighbors[ctx.startCell];
        let isStartAdj = false;
        for (let k = 0; k < sAdj.length; k++) {
          if (sAdj[k] === u) {
            isStartAdj = true;
            break;
          }
        }
        if (!isStartAdj) {
          valid = false;
          break;
        }
      }
      deg1NonAdjCount++;
      if (deg1NonAdjCount > 1) {
        valid = false;
        break;
      }
    }
  }

  for (let i = 0; i < nextAdj.length; i++) {
    ctx.adjMark[nextAdj[i]] = 0;
  }

  return valid;
}

function searchRecursive(ctx: SearchContext, step: number): boolean {
  if (step === ctx.targetLength) {
    return true;
  }
  ctx.nodeCount++;
  if (ctx.nodeCount > ctx.nodeLimit) {
    ctx.hitLimit = true;
    return false;
  }

  const cur = ctx.path[step - 1];
  const nextStep = step + 1;
  const requiredCell = ctx.milestoneCellByStep[nextStep];
  const adj = ctx.neighbors[cur];

  const cands: number[] = [];
  if (requiredCell !== -1) {
    if (!ctx.visited[requiredCell]) {
      for (let i = 0; i < adj.length; i++) {
        if (adj[i] === requiredCell) {
          cands.push(requiredCell);
          break;
        }
      }
    }
  } else {
    for (let i = 0; i < adj.length; i++) {
      const nb = adj[i];
      if (!ctx.visited[nb] && ctx.milestoneStepByCell[nb] === 0) {
        cands.push(nb);
      }
    }
  }

  if (cands.length === 0) return false;

  // Periodic connectivity pruning when branching or near constrained stages.
  if (ctx.targetLength - step > 2 && (cands.length > 1 || ctx.nodeCount === 1 || ctx.nodeCount % 16 === 0)) {
    ctx.bfsStamp++;
    if (ctx.bfsStamp === 255) {
      ctx.bfsSeen.fill(0);
      ctx.bfsStamp = 1;
    }
    if (!isUnvisitedConnected(cur, ctx.targetLength - step, ctx.visited, ctx.blocked, ctx.neighbors, ctx.bfsQueue, ctx.bfsSeen, ctx.bfsStamp)) {
      return false;
    }
  }

  // Sort candidates by Warnsdorff's rule (min onward degree), breaking ties deterministically.
  if (cands.length > 1) {
    const nextMs = ctx.tieMode === 'next-milestone' ? getNextMilestone(ctx, nextStep) : null;
    const keys: Array<{ cell: number; deg: number; tie: number }> = [];
    for (let i = 0; i < cands.length; i++) {
      const c = cands[i];
      let tie = ctx.priority[c];
      if (ctx.tieMode === 'farthest-center') {
        // Larger distance from center sorted first -> negate distance.
        tie = -centerDistSq(c, ctx.size) + ctx.priority[c] * 0.001;
      } else if (ctx.tieMode === 'next-milestone' && nextMs) {
        tie = ctx.distMatrix[c * ctx.total + nextMs.cell] + ctx.priority[c] * 0.001;
      }
      keys.push({ cell: c, deg: ctx.deg[c], tie });
    }
    keys.sort((a, b) => a.deg - b.deg || a.tie - b.tie);
    for (let i = 0; i < keys.length; i++) {
      cands[i] = keys[i].cell;
    }
  }

  for (let i = 0; i < cands.length; i++) {
    const nb = cands[i];
    ctx.visited[nb] = 1;
    ctx.path[step] = nb;
    const nbAdj = ctx.neighbors[nb];
    for (let j = 0; j < nbAdj.length; j++) {
      ctx.deg[nbAdj[j]]--;
    }

    if (checkForwardConstraints(ctx, nb, nextStep) && searchRecursive(ctx, nextStep)) {
      return true;
    }

    for (let j = 0; j < nbAdj.length; j++) {
      ctx.deg[nbAdj[j]]++;
    }
    ctx.visited[nb] = 0;
    if (ctx.hitLimit) return false;
  }

  return false;
}

function buildSearchContext(
  size: number,
  blocked: number[],
  neighbors: number[][],
  distMatrix: Uint8Array,
  closedTour: boolean,
  startCell: number,
  milestoneList: MilestoneEntry[],
  prefix: number[],
  nodeLimit: number,
  tieMode: TieMode,
  rng: () => number,
): SearchContext | null {
  const total = size * size;
  const targetLength = total - blocked.reduce((s, b) => s + b, 0);
  const milestoneCellByStep = new Int32Array(targetLength + 1);
  milestoneCellByStep.fill(-1);
  const milestoneStepByCell = new Int32Array(total);
  for (let i = 0; i < milestoneList.length; i++) {
    const m = milestoneList[i];
    milestoneCellByStep[m.step] = m.cell;
    milestoneStepByCell[m.cell] = m.step;
  }

  const visited = new Uint8Array(total);
  const path = new Int32Array(targetLength);

  // Validate prefix strictly.
  for (let i = 0; i < prefix.length; i++) {
    const cell = prefix[i];
    const step = i + 1;
    if (cell < 0 || cell >= total || blocked[cell] || visited[cell]) return null;
    if (i > 0 && !isKnightMove(prefix[i - 1], cell, size)) return null;
    if (milestoneCellByStep[step] !== -1 && milestoneCellByStep[step] !== cell) return null;
    if (milestoneStepByCell[cell] !== 0 && milestoneStepByCell[cell] !== step) return null;
    visited[cell] = 1;
    path[i] = cell;
  }

  const deg = new Int32Array(total);
  for (let u = 0; u < total; u++) {
    if (blocked[u]) continue;
    let d = 0;
    const adj = neighbors[u];
    for (let j = 0; j < adj.length; j++) {
      if (!visited[adj[j]]) d++;
    }
    deg[u] = d;
  }

  const priority = new Float64Array(total);
  for (let u = 0; u < total; u++) {
    priority[u] = rng();
  }

  return {
    size,
    total,
    targetLength,
    closedTour,
    startCell,
    blocked,
    neighbors,
    distMatrix,
    milestoneCellByStep,
    milestoneStepByCell,
    milestoneList,
    visited,
    deg,
    path,
    adjMark: new Uint8Array(total),
    bfsQueue: new Int32Array(total),
    bfsSeen: new Uint8Array(total),
    bfsStamp: 0,
    nodeCount: 0,
    nodeLimit,
    hitLimit: false,
    tieMode,
    rng,
    priority,
  };
}

function solveFromPrefix(
  size: number,
  blocked: number[],
  neighbors: number[][],
  distMatrix: Uint8Array,
  closedTour: boolean,
  startCell: number,
  milestoneList: MilestoneEntry[],
  prefix: number[],
  nodeLimit: number,
  tieMode: TieMode,
  rng: () => number,
): SearchOutcome {
  if (prefix.length === 0) return { status: 'unsolvable' };
  const ctx = buildSearchContext(
    size,
    blocked,
    neighbors,
    distMatrix,
    closedTour,
    startCell,
    milestoneList,
    prefix,
    nodeLimit,
    tieMode,
    rng,
  );
  if (!ctx) return { status: 'unsolvable' };
  if (!checkForwardConstraints(ctx, prefix[prefix.length - 1], prefix.length)) {
    return { status: 'unsolvable' };
  }
  if (prefix.length === ctx.targetLength) {
    return { status: 'solved', path: prefix.slice() };
  }
  const ok = searchRecursive(ctx, prefix.length);
  if (ok) {
    return { status: 'solved', path: Array.from(ctx.path) };
  }
  return { status: ctx.hitLimit ? 'timeout' : 'unsolvable' };
}

function findTour(
  size: number,
  blocked: number[],
  neighbors: number[][],
  distMatrix: Uint8Array,
  closedTour: boolean,
  rng: () => number,
  candidateStarts: number[],
): number[] {
  const startPool = candidateStarts.slice();
  // Shuffle startPool deterministically.
  for (let i = startPool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = startPool[i];
    startPool[i] = startPool[j];
    startPool[j] = tmp;
  }

  // First try fast Warnsdorff passes with low node limits so generation stays < 5ms.
  for (let attempt = 0; attempt < 120; attempt++) {
    const startCell = startPool[attempt % startPool.length];
    const mode: TieMode = attempt % 3 === 0 ? 'farthest-center' : 'random';
    const limit = attempt < 40 ? 600 : 3000;
    const msList: MilestoneEntry[] = [{ step: 1, cell: startCell }];
    const out = solveFromPrefix(
      size,
      blocked,
      neighbors,
      distMatrix,
      closedTour,
      startCell,
      msList,
      [startCell],
      limit,
      mode,
      rng,
    );
    if (out.status === 'solved' && out.path) {
      return out.path;
    }
  }

  // Fallback with higher node budget from the shuffled start cells.
  for (let attempt = 0; attempt < startPool.length; attempt++) {
    const startCell = startPool[attempt];
    const msList: MilestoneEntry[] = [{ step: 1, cell: startCell }];
    const out = solveFromPrefix(
      size,
      blocked,
      neighbors,
      distMatrix,
      closedTour,
      startCell,
      msList,
      [startCell],
      60000,
      'farthest-center',
      rng,
    );
    if (out.status === 'solved' && out.path) {
      return out.path;
    }
  }

  throw new Error(`No se pudo generar un recorrido válido (${size}×${size}, closed=${closedTour})`);
}

function chooseStartCandidates(size: number, blocked: number[], neighbors: number[][]): number[] {
  const total = size * size;
  let evenCount = 0;
  let oddCount = 0;
  for (let i = 0; i < total; i++) {
    if (blocked[i]) continue;
    if (cellParity(i, size) === 0) evenCount++;
    else oddCount++;
  }
  const requiredParity = evenCount > oddCount ? 0 : oddCount > evenCount ? 1 : -1;
  const cands: number[] = [];
  for (let i = 0; i < total; i++) {
    if (blocked[i] || neighbors[i].length === 0) continue;
    if (requiredParity === -1 || cellParity(i, size) === requiredParity) {
      cands.push(i);
    }
  }
  return cands;
}

function pickMilestones(
  tour: number[],
  cfg: DifficultyConfig,
  rng: () => number,
): MilestoneEntry[] {
  const list: MilestoneEntry[] = [{ step: 1, cell: tour[0] }];
  if (cfg.maxMilestones <= 0) return list;

  const span = cfg.maxMilestones - cfg.minMilestones;
  const count = cfg.minMilestones + (span > 0 ? Math.floor(rng() * (span + 1)) : 0);
  const targetLen = tour.length;
  const minEdge = 4;
  const minStep = minEdge;
  const maxStep = targetLen - 3;

  const pickedSteps: number[] = [];
  for (let i = 1; i <= count; i++) {
    const base = Math.round((i * targetLen) / (count + 1));
    const jitter = Math.floor(rng() * 5) - 2; // -2..+2
    const prev = pickedSteps.length > 0 ? pickedSteps[pickedSteps.length - 1] : 1;
    const remainingSlots = count - i;
    const hi = maxStep - remainingSlots * 4;
    const lo = Math.max(minStep, prev + 4);
    const step = Math.max(lo, Math.min(hi, base + jitter));
    pickedSteps.push(step);
    list.push({ step, cell: tour[step - 1] });
  }
  return list;
}

export function generateKnightsTourPuzzle(
  seed: number,
  difficulty: DifficultyKey,
  options?: GenerateOptions,
): KnightsTourPuzzle {
  const cfg = DIFFICULTIES[difficulty];
  const size = cfg.size;
  const total = size * size;
  const closedTour = cfg.allowsClosed && Boolean(options?.closedTour);
  const rng = mulberry32(seed ^ (closedTour ? 0x51F7A3C1 : 0x13579BDF) ^ (size * 0x9E3779B1));

  const blocked = new Array<number>(total).fill(0);
  let blockedCount = 0;

  if (difficulty === 'dificil') {
    const patIdx = Math.floor(rng() * SEVEN_BLOCKED_PATTERNS.length);
    const pattern = SEVEN_BLOCKED_PATTERNS[patIdx];
    for (let i = 0; i < pattern.length; i++) {
      const [r, c] = pattern[i];
      const idx = r * size + c;
      if (blocked[idx] === 0) {
        blocked[idx] = 1;
        blockedCount++;
      }
    }
  }

  const neighbors = buildNeighbors(size, blocked);
  const distMatrix = computeDistMatrix(size, blocked, neighbors);
  const startCandidates = chooseStartCandidates(size, blocked, neighbors);
  const solutionPath = findTour(size, blocked, neighbors, distMatrix, closedTour, rng, startCandidates);

  const milestoneList = pickMilestones(solutionPath, cfg, rng);
  const milestones: Record<number, number> = {};
  const milestoneStepByCell = new Array<number>(total).fill(0);
  for (let i = 0; i < milestoneList.length; i++) {
    const m = milestoneList[i];
    milestones[m.step] = m.cell;
    milestoneStepByCell[m.cell] = m.step;
  }

  return {
    size,
    difficulty,
    closedTour,
    blocked,
    blockedCount,
    targetLength: total - blockedCount,
    startCell: solutionPath[0],
    milestones,
    milestoneList,
    milestoneStepByCell,
    neighbors,
    distMatrix,
    solutionPath,
  };
}

export function checkMove(
  puzzle: KnightsTourPuzzle,
  path: number[],
  targetCell: number,
): MoveCheckResult {
  const total = puzzle.size * puzzle.size;
  if (targetCell < 0 || targetCell >= total) {
    return { allowed: false, code: 'not-knight', reason: 'Casilla fuera del tablero' };
  }
  if (puzzle.blocked[targetCell] === 1) {
    return { allowed: false, code: 'blocked', reason: 'Casilla bloqueada' };
  }
  if (path.indexOf(targetCell) !== -1) {
    return { allowed: false, code: 'visited', reason: 'Casilla ya visitada' };
  }
  if (path.length === 0) {
    if (targetCell !== puzzle.startCell) {
      return { allowed: false, code: 'wrong-step-cell', reason: 'El paso 1 debe caer en la casilla marcada' };
    }
    return { allowed: true };
  }
  const cur = path[path.length - 1];
  if (!isKnightMove(cur, targetCell, puzzle.size)) {
    return { allowed: false, code: 'not-knight', reason: 'El caballo salta en forma de L' };
  }
  const nextStep = path.length + 1;
  const reqCell = puzzle.milestones[nextStep];
  if (reqCell !== undefined && reqCell !== targetCell) {
    return { allowed: false, code: 'wrong-step-cell', reason: `El paso ${nextStep} debe caer en la casilla marcada` };
  }
  const cellMilestone = puzzle.milestoneStepByCell[targetCell];
  if (cellMilestone > nextStep) {
    return { allowed: false, code: 'early-milestone', reason: `Reserva esa casilla para el paso ${cellMilestone}` };
  }
  if (puzzle.closedTour && nextStep === puzzle.targetLength && !isKnightMove(targetCell, puzzle.startCell, puzzle.size)) {
    return { allowed: false, code: 'not-closed', reason: 'La última casilla debe conectar con la casilla 1' };
  }
  return { allowed: true };
}

export function evaluateKnightsTour(puzzle: KnightsTourPuzzle, path: number[]): TourEvaluation {
  const visitedCount = path.length;
  const targetLength = puzzle.targetLength;
  const visitedSet = new Uint8Array(puzzle.size * puzzle.size);
  for (let i = 0; i < path.length; i++) {
    visitedSet[path[i]] = 1;
  }

  let nextMilestoneStep: number | null = null;
  let nextMilestoneCell: number | null = null;
  for (let i = 0; i < puzzle.milestoneList.length; i++) {
    const m = puzzle.milestoneList[i];
    if (m.step > visitedCount) {
      nextMilestoneStep = m.step;
      nextMilestoneCell = m.cell;
      break;
    }
  }

  const legalMoves: number[] = [];
  const reservedMoves: number[] = [];
  const closingMoves: number[] = [];

  if (visitedCount > 0 && visitedCount < targetLength) {
    const cur = path[visitedCount - 1];
    const adj = puzzle.neighbors[cur];
    for (let i = 0; i < adj.length; i++) {
      const nb = adj[i];
      if (visitedSet[nb]) continue;
      const res = checkMove(puzzle, path, nb);
      if (res.allowed) {
        legalMoves.push(nb);
      } else if (res.code === 'early-milestone' || res.code === 'wrong-step-cell' || res.code === 'not-closed') {
        reservedMoves.push(nb);
      }
    }
  }

  if (puzzle.closedTour) {
    const startAdj = puzzle.neighbors[puzzle.startCell];
    for (let i = 0; i < startAdj.length; i++) {
      const nb = startAdj[i];
      if (!visitedSet[nb]) closingMoves.push(nb);
    }
  }

  const closedSatisfied =
    !puzzle.closedTour ||
    (visitedCount === targetLength && isKnightMove(path[visitedCount - 1], puzzle.startCell, puzzle.size));

  const solved = visitedCount === targetLength && closedSatisfied && verifyPath(puzzle, path);

  return {
    visitedCount,
    targetLength,
    solved,
    closedSatisfied,
    nextMilestoneStep,
    nextMilestoneCell,
    legalMoves,
    reservedMoves,
    closingMoves,
  };
}

export function verifyPath(puzzle: KnightsTourPuzzle, path: number[]): boolean {
  if (path.length === 0 || path.length > puzzle.targetLength) return false;
  const total = puzzle.size * puzzle.size;
  const seen = new Uint8Array(total);
  for (let i = 0; i < path.length; i++) {
    const cell = path[i];
    const step = i + 1;
    if (cell < 0 || cell >= total || puzzle.blocked[cell] || seen[cell]) return false;
    if (i > 0 && !isKnightMove(path[i - 1], cell, puzzle.size)) return false;
    const req = puzzle.milestones[step];
    if (req !== undefined && req !== cell) return false;
    const mStep = puzzle.milestoneStepByCell[cell];
    if (mStep !== 0 && mStep !== step) return false;
    seen[cell] = 1;
  }
  if (path.length === puzzle.targetLength && puzzle.closedTour) {
    if (!isKnightMove(path[path.length - 1], puzzle.startCell, puzzle.size)) return false;
  }
  return true;
}

function isPrefixOfSolution(puzzle: KnightsTourPuzzle, path: number[]): boolean {
  if (path.length > puzzle.solutionPath.length) return false;
  for (let i = 0; i < path.length; i++) {
    if (path[i] !== puzzle.solutionPath[i]) return false;
  }
  return true;
}

function findCompletion(puzzle: KnightsTourPuzzle, prefix: number[]): SearchOutcome {
  if (!verifyPath(puzzle, prefix)) return { status: 'unsolvable' };
  if (prefix.length === puzzle.targetLength) return { status: 'solved', path: prefix.slice() };
  if (isPrefixOfSolution(puzzle, prefix)) return { status: 'solved', path: puzzle.solutionPath.slice() };

  const strategies: Array<{ mode: TieMode; limit: number; salt: number }> = [
    { mode: 'next-milestone', limit: 6000, salt: 0x1A2B3C4D },
    { mode: 'farthest-center', limit: 10000, salt: 0x5E6F7A8B },
    { mode: 'random', limit: 10000, salt: 0x9C0D1E2F },
    { mode: 'random', limit: 12000, salt: 0x41B2C3D4 },
  ];

  let anyTimeout = false;
  for (let i = 0; i < strategies.length; i++) {
    const st = strategies[i];
    const out = solveFromPrefix(
      puzzle.size,
      puzzle.blocked,
      puzzle.neighbors,
      puzzle.distMatrix,
      puzzle.closedTour,
      puzzle.startCell,
      puzzle.milestoneList,
      prefix,
      st.limit,
      st.mode,
      mulberry32(st.salt ^ (prefix.length * 131)),
    );
    if (out.status === 'solved') return out;
    if (out.status === 'timeout') anyTimeout = true;
  }
  return { status: anyTimeout ? 'timeout' : 'unsolvable' };
}

export function getKnightsTourHint(
  puzzle: KnightsTourPuzzle,
  path: number[],
): KnightsTourHint | null {
  if (path.length === 0 || path.length >= puzzle.targetLength) return null;

  const outcome = findCompletion(puzzle, path);
  if (outcome.status === 'solved' && outcome.path) {
    return {
      kind: 'move',
      targetCell: outcome.path[path.length],
      reason: 'Salta a la casilla marcada',
    };
  }

  // Binary search the latest solvable step along the player's current path (1-based).
  let lo = 1;
  let hi = path.length - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const res = findCompletion(puzzle, path.slice(0, mid));
    if (res.status === 'solved') {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }

  return {
    kind: 'backtrack',
    rewindToStep: lo,
    targetCell: path[lo - 1],
    reason: `Sin salida desde aquí — retrocede al paso ${lo}`,
  };
}
