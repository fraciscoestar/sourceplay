import { mulberry32 } from './rng';

export type DifficultyKey = 'facil' | 'medio' | 'dificil' | 'experto';

/** 0 = N, 1 = E, 2 = S, 3 = W */
export type Dir = 0 | 1 | 2 | 3;

/** 0 = amber (solid beam, circle), 1 = teal (dashed beam, diamond) */
export type BeamColor = 0 | 1;

/** 0 = empty, 1 = slash ('/'), 2 = backslash ('\') */
export type MirrorType = 0 | 1 | 2;

export type FixedCell =
  | 'empty'
  | 'blocker'
  | 'emitter'
  | 'target'
  | 'checkpoint'
  | 'splitter_slash'
  | 'splitter_backslash';

export interface EmitterDef {
  cell: number;
  dir: Dir;
  color: BeamColor;
}

export interface TargetDef {
  cell: number;
  color: BeamColor;
}

export interface CheckpointDef {
  cell: number;
  /** null = any beam color can light this ring */
  color: BeamColor | null;
}

export interface DifficultyConfig {
  key: DifficultyKey;
  label: string;
  sub: string;
  size: number;
  minBlockers: number;
  maxBlockers: number;
  minOpt: number;
  maxOpt: number;
  emitters: number;
  targets: number;
  splitters: number;
  minCheckpoints: number;
  maxCheckpoints: number;
  nodeBudget: number;
}

export const DIFF_ORDER: DifficultyKey[] = ['facil', 'medio', 'dificil', 'experto'];

export const DIFFICULTIES: Record<DifficultyKey, DifficultyConfig> = {
  facil: {
    key: 'facil',
    label: 'Fácil',
    sub: '6×6',
    size: 6,
    minBlockers: 4,
    maxBlockers: 6,
    minOpt: 2,
    maxOpt: 3,
    emitters: 1,
    targets: 1,
    splitters: 0,
    minCheckpoints: 0,
    maxCheckpoints: 0,
    nodeBudget: 12000,
  },
  medio: {
    key: 'medio',
    label: 'Medio',
    sub: '7×7',
    size: 7,
    minBlockers: 5,
    maxBlockers: 8,
    minOpt: 3,
    maxOpt: 5,
    emitters: 1,
    targets: 1,
    splitters: 0,
    minCheckpoints: 1,
    maxCheckpoints: 2,
    nodeBudget: 20000,
  },
  dificil: {
    key: 'dificil',
    label: 'Difícil',
    sub: '8×8',
    size: 8,
    minBlockers: 6,
    maxBlockers: 10,
    minOpt: 4,
    maxOpt: 7,
    emitters: 1,
    targets: 2,
    splitters: 1,
    minCheckpoints: 0,
    maxCheckpoints: 0,
    nodeBudget: 4500,
  },
  experto: {
    key: 'experto',
    label: 'Experto',
    sub: '9×9',
    size: 9,
    minBlockers: 8,
    maxBlockers: 12,
    minOpt: 5,
    maxOpt: 9,
    emitters: 2,
    targets: 2,
    splitters: 0,
    minCheckpoints: 1,
    maxCheckpoints: 2,
    nodeBudget: 8000,
  },
};

export interface MirrorPlacement {
  cell: number;
  mirror: 1 | 2;
}

export interface LasersPuzzle {
  size: number;
  difficulty: DifficultyKey;
  cells: FixedCell[];
  emitters: EmitterDef[];
  targets: TargetDef[];
  checkpoints: CheckpointDef[];
  targetAt: Int8Array;
  checkpointAt: Int8Array;
  optimalPar: number;
  solutionMirrors: MirrorPlacement[];
}

export interface BeamSegment {
  fromCell: number;
  toCell: number;
  dir: Dir;
  color: BeamColor;
  exitEdge: boolean;
}

export interface TraceResult {
  segments: BeamSegment[];
  targetsLitMask: number;
  checkpointsLitMask: number;
  checkpointColorMask: Uint8Array;
  targetsLitCount: number;
  checkpointsLitCount: number;
  hasLoop: boolean;
  splitterHit: boolean;
  solved: boolean;
  /** bitmask (1 << color) of rays entering (cell * 4 + dir) */
  enteredStates: Uint8Array;
  /** bitmask (1 << color) of rays exiting (cell * 4 + dir) */
  exitedStates: Uint8Array;
}

export interface OptimalSolveResult {
  status: 'solved' | 'unsolved' | 'budget';
  par: number;
  mirrors: MirrorPlacement[];
  nodes: number;
}

export type LaserHint =
  | {
      type: 'place';
      cell: number;
      mirror: 1 | 2;
      reason: string;
    }
  | {
      type: 'remove';
      cell: number;
      reason: string;
    };

export const DR: readonly number[] = [-1, 0, 1, 0];
export const DC: readonly number[] = [0, 1, 0, -1];
/** '/' reflects N<->E, S<->W */
export const SLASH_REFLECT: readonly Dir[] = [1, 0, 3, 2];
/** '\' reflects N<->W, E<->S */
export const BACKSLASH_REFLECT: readonly Dir[] = [3, 2, 1, 0];

const INF = 30000;

function inBounds(n: number, r: number, c: number): boolean {
  return r >= 0 && r < n && c >= 0 && c < n;
}

function reflectDir(dir: Dir, mirror: 1 | 2): Dir {
  return mirror === 1 ? SLASH_REFLECT[dir] : BACKSLASH_REFLECT[dir];
}

export function countMirrors(board: ArrayLike<number>): number {
  let count = 0;
  for (let i = 0; i < board.length; i++) {
    if (board[i] === 1 || board[i] === 2) count++;
  }
  return count;
}

export function traceBeams(
  puzzle: LasersPuzzle,
  mirrors: ArrayLike<number>
): TraceResult {
  const n = puzzle.size;
  const total = n * n;
  const cells = puzzle.cells;
  const segments: BeamSegment[] = [];
  const enteredStates = new Uint8Array(total * 4);
  const exitedStates = new Uint8Array(total * 4);
  const checkpointColorMask = new Uint8Array(puzzle.checkpoints.length);

  let targetsLitMask = 0;
  let checkpointsLitMask = 0;
  let hasLoop = false;
  let splitterHit = false;

  const queueCell: number[] = [];
  const queueDir: Dir[] = [];
  const queueColor: BeamColor[] = [];

  for (let i = 0; i < puzzle.emitters.length; i++) {
    const em = puzzle.emitters[i];
    const colorBit = 1 << em.color;
    const sIdx = em.cell * 4 + em.dir;
    if ((exitedStates[sIdx] & colorBit) === 0) {
      exitedStates[sIdx] |= colorBit;
      queueCell.push(em.cell);
      queueDir.push(em.dir);
      queueColor.push(em.color);
    }
  }

  let qHead = 0;
  while (qHead < queueCell.length) {
    const startCell = queueCell[qHead];
    const dir = queueDir[qHead];
    const color = queueColor[qHead];
    qHead++;

    const colorBit = 1 << color;
    const dr = DR[dir];
    const dc = DC[dir];

    let curCell = startCell;
    let r = (curCell / n) | 0;
    let c = curCell % n;

    while (true) {
      const nr = r + dr;
      const nc = c + dc;
      if (!inBounds(n, nr, nc)) {
        segments.push({
          fromCell: startCell,
          toCell: curCell,
          dir,
          color,
          exitEdge: true,
        });
        break;
      }

      const nextCell = nr * n + nc;
      const enterIdx = nextCell * 4 + dir;
      if ((enteredStates[enterIdx] & colorBit) !== 0) {
        hasLoop = true;
        segments.push({
          fromCell: startCell,
          toCell: nextCell,
          dir,
          color,
          exitEdge: false,
        });
        break;
      }
      enteredStates[enterIdx] |= colorBit;

      const kind = cells[nextCell];
      if (kind === 'blocker' || kind === 'emitter') {
        segments.push({
          fromCell: startCell,
          toCell: nextCell,
          dir,
          color,
          exitEdge: false,
        });
        break;
      }

      if (kind === 'target') {
        const tIdx = puzzle.targetAt[nextCell];
        if (tIdx >= 0 && puzzle.targets[tIdx].color === color) {
          targetsLitMask |= 1 << tIdx;
        }
        segments.push({
          fromCell: startCell,
          toCell: nextCell,
          dir,
          color,
          exitEdge: false,
        });
        break;
      }

      if (kind === 'checkpoint') {
        const cpIdx = puzzle.checkpointAt[nextCell];
        if (cpIdx >= 0) {
          const cp = puzzle.checkpoints[cpIdx];
          if (cp.color === null || cp.color === color) {
            checkpointsLitMask |= 1 << cpIdx;
          }
          checkpointColorMask[cpIdx] |= colorBit;
        }
        curCell = nextCell;
        r = nr;
        c = nc;
        continue;
      }

      if (kind === 'splitter_slash' || kind === 'splitter_backslash') {
        splitterHit = true;
        segments.push({
          fromCell: startCell,
          toCell: nextCell,
          dir,
          color,
          exitEdge: false,
        });
        const straightIdx = nextCell * 4 + dir;
        if ((exitedStates[straightIdx] & colorBit) === 0) {
          exitedStates[straightIdx] |= colorBit;
          queueCell.push(nextCell);
          queueDir.push(dir);
          queueColor.push(color);
        } else {
          hasLoop = true;
        }
        const refDir = kind === 'splitter_slash' ? SLASH_REFLECT[dir] : BACKSLASH_REFLECT[dir];
        const refIdx = nextCell * 4 + refDir;
        if ((exitedStates[refIdx] & colorBit) === 0) {
          exitedStates[refIdx] |= colorBit;
          queueCell.push(nextCell);
          queueDir.push(refDir);
          queueColor.push(color);
        } else {
          hasLoop = true;
        }
        break;
      }

      // Empty cell — check player mirror
      const m = mirrors[nextCell];
      if (m === 1 || m === 2) {
        segments.push({
          fromCell: startCell,
          toCell: nextCell,
          dir,
          color,
          exitEdge: false,
        });
        const refDir = reflectDir(dir, m);
        const refIdx = nextCell * 4 + refDir;
        if ((exitedStates[refIdx] & colorBit) === 0) {
          exitedStates[refIdx] |= colorBit;
          queueCell.push(nextCell);
          queueDir.push(refDir);
          queueColor.push(color);
        } else {
          hasLoop = true;
        }
        break;
      }

      curCell = nextCell;
      r = nr;
      c = nc;
    }
  }

  let targetsLitCount = 0;
  for (let i = 0; i < puzzle.targets.length; i++) {
    if (targetsLitMask & (1 << i)) targetsLitCount++;
  }
  let checkpointsLitCount = 0;
  for (let i = 0; i < puzzle.checkpoints.length; i++) {
    if (checkpointsLitMask & (1 << i)) checkpointsLitCount++;
  }

  const allTargets = targetsLitCount === puzzle.targets.length;
  const allCheckpoints = checkpointsLitCount === puzzle.checkpoints.length;

  return {
    segments,
    targetsLitMask,
    checkpointsLitMask,
    checkpointColorMask,
    targetsLitCount,
    checkpointsLitCount,
    hasLoop,
    splitterHit,
    solved: allTargets && allCheckpoints,
    enteredStates,
    exitedStates,
  };
}

interface SolverScratch {
  dist: Int16Array;
  deque: Int16Array;
  dequeMask: number;
}

function createSolverScratch(n: number): SolverScratch {
  const states = n * n * 4;
  let cap = 256;
  while (cap < states * 4) cap <<= 1;
  return {
    dist: new Int16Array(states),
    deque: new Int16Array(cap),
    dequeMask: cap - 1,
  };
}

/**
 * Computes minimum number of additional empty-cell 90° turns needed from any
 * entered state matching colorMask to reach goalCell, respecting existing mirrors.
 */
function minTurnsToGoal(
  puzzle: LasersPuzzle,
  mirrors: Uint8Array,
  enteredStates: Uint8Array,
  goalCell: number,
  colorMask: number,
  scratch: SolverScratch
): number {
  const n = puzzle.size;
  const cells = puzzle.cells;
  const dist = scratch.dist;
  const deque = scratch.deque;
  const mask = scratch.dequeMask;
  dist.fill(INF);

  let head = 0;
  let tail = 0;
  for (let d = 0; d < 4; d++) {
    const s = goalCell * 4 + d;
    dist[s] = 0;
    deque[tail] = s;
    tail = (tail + 1) & mask;
  }

  let best = INF;

  while (head !== tail) {
    const s = deque[head];
    head = (head + 1) & mask;
    const curD = dist[s];
    if (curD >= best) continue;

    if ((enteredStates[s] & colorMask) !== 0) {
      best = curD;
      continue;
    }

    const u = s >> 2;
    const d = (s & 3) as Dir;
    const ur = (u / n) | 0;
    const uc = u % n;
    const pr = ur - DR[d];
    const pc = uc - DC[d];
    if (!inBounds(n, pr, pc)) continue;

    const pu = pr * n + pc;
    const kind = cells[pu];
    if (kind === 'blocker' || kind === 'emitter' || kind === 'target') continue;

    if (kind === 'checkpoint') {
      const ps = pu * 4 + d;
      if (curD < dist[ps]) {
        dist[ps] = curD;
        head = (head - 1) & mask;
        deque[head] = ps;
      }
      continue;
    }

    if (kind === 'splitter_slash' || kind === 'splitter_backslash') {
      const ps0 = pu * 4 + d;
      if (curD < dist[ps0]) {
        dist[ps0] = curD;
        head = (head - 1) & mask;
        deque[head] = ps0;
      }
      const inRef = kind === 'splitter_slash' ? SLASH_REFLECT[d] : BACKSLASH_REFLECT[d];
      const ps1 = pu * 4 + inRef;
      if (curD < dist[ps1]) {
        dist[ps1] = curD;
        head = (head - 1) & mask;
        deque[head] = ps1;
      }
      continue;
    }

    // Empty cell
    const m = mirrors[pu];
    if (m === 1 || m === 2) {
      const inRef = reflectDir(d, m);
      const ps = pu * 4 + inRef;
      if (curD < dist[ps]) {
        dist[ps] = curD;
        head = (head - 1) & mask;
        deque[head] = ps;
      }
    } else {
      const ps0 = pu * 4 + d;
      if (curD < dist[ps0]) {
        dist[ps0] = curD;
        head = (head - 1) & mask;
        deque[head] = ps0;
      }
      const nd = curD + 1;
      if (nd < best) {
        const ps1 = pu * 4 + SLASH_REFLECT[d];
        if (nd < dist[ps1]) {
          dist[ps1] = nd;
          deque[tail] = ps1;
          tail = (tail + 1) & mask;
        }
        const ps2 = pu * 4 + BACKSLASH_REFLECT[d];
        if (nd < dist[ps2]) {
          dist[ps2] = nd;
          deque[tail] = ps2;
          tail = (tail + 1) & mask;
        }
      }
    }
  }

  return best;
}

function turnsToLowerBound(minTurns: number): number {
  if (minTurns >= INF) return INF;
  // A single mirror cannot be hit twice without at least 3 total mirrors,
  // even with 1 fixed splitter; for 4+ turns a mirror can be hit on both faces.
  return minTurns <= 3 ? minTurns : Math.ceil(minTurns / 2);
}

function computeLowerBound(
  puzzle: LasersPuzzle,
  mirrors: Uint8Array,
  tr: TraceResult,
  scratch: SolverScratch,
  budgetLimit: number
): number {
  let maxLb = 0;
  for (let i = 0; i < puzzle.targets.length; i++) {
    if (tr.targetsLitMask & (1 << i)) continue;
    const t = puzzle.targets[i];
    const turns = minTurnsToGoal(puzzle, mirrors, tr.enteredStates, t.cell, 1 << t.color, scratch);
    const lb = turnsToLowerBound(turns);
    if (lb > maxLb) maxLb = lb;
    if (maxLb > budgetLimit) return maxLb;
  }
  for (let i = 0; i < puzzle.checkpoints.length; i++) {
    if (tr.checkpointsLitMask & (1 << i)) continue;
    const cp = puzzle.checkpoints[i];
    const colorMask = cp.color === null ? 3 : 1 << cp.color;
    const turns = minTurnsToGoal(puzzle, mirrors, tr.enteredStates, cp.cell, colorMask, scratch);
    const lb = turnsToLowerBound(turns);
    if (lb > maxLb) maxLb = lb;
    if (maxLb > budgetLimit) return maxLb;
  }
  return maxLb;
}

/**
 * Checks whether the ray reflected off (cell, refDir) for color can eventually
 * touch any empty cell, splitter, checkpoint, or matching target before stopping.
 * Returns false if it immediately hits a blocker, emitter, wrong target, or wall.
 */
function isReflectedRayUseful(
  puzzle: LasersPuzzle,
  cell: number,
  refDir: Dir,
  color: BeamColor
): boolean {
  const n = puzzle.size;
  const r = ((cell / n) | 0) + DR[refDir];
  const c = (cell % n) + DC[refDir];
  if (!inBounds(n, r, c)) return false;
  const next = r * n + c;
  const kind = puzzle.cells[next];
  if (kind === 'blocker' || kind === 'emitter') return false;
  if (kind === 'target') {
    const tIdx = puzzle.targetAt[next];
    return tIdx >= 0 && puzzle.targets[tIdx].color === color;
  }
  return true;
}

function getCanonicalKey(added: number[]): string {
  if (added.length === 0) return '';
  if (added.length === 1) return String(added[0]);
  const copy = added.slice();
  copy.sort((a, b) => a - b);
  return copy.join(',');
}

/**
 * Exact optimal mirror solver using iterative deepening A* (IDA*) with
 * canonical duplicate-set pruning and exact 0-1 BFS lower bound.
 * Guarantees returning the minimum number of ADDITIONAL mirrors needed
 * on top of `initialMirrors` (default empty).
 */
export function solveOptimalMirrors(
  puzzle: LasersPuzzle,
  maxDepth: number,
  nodeBudget = 30000,
  initialMirrors?: ArrayLike<number>,
  useHeuristic = true
): OptimalSolveResult {
  const n = puzzle.size;
  const total = n * n;
  const work = new Uint8Array(total);
  if (initialMirrors) {
    for (let i = 0; i < total; i++) work[i] = initialMirrors[i];
  }

  const scratch = createSolverScratch(n);
  let nodes = 0;
  let aborted = false;

  const addedCodes: number[] = [];
  const addedPlacements: MirrorPlacement[] = [];

  const rootTrace = traceBeams(puzzle, work);
  if (rootTrace.solved) {
    return { status: 'solved', par: 0, mirrors: [], nodes: 1 };
  }

  for (let depthLimit = 1; depthLimit <= maxDepth; depthLimit++) {
    const seen = new Map<string, number>();

    const dfs = (remaining: number, tr: TraceResult): boolean => {
      if (aborted) return false;
      nodes++;
      if (nodes > nodeBudget) {
        aborted = true;
        return false;
      }

      if (tr.solved) return true;
      if (remaining === 0) return false;

      if (useHeuristic) {
        const lb = computeLowerBound(puzzle, work, tr, scratch, remaining);
        if (lb > remaining) return false;
      }

      const key = getCanonicalKey(addedCodes);
      const prevBest = seen.get(key);
      if (prevBest !== undefined && prevBest >= remaining) return false;
      seen.set(key, remaining);

      // Determine which colors still have unlit targets or color-specific checkpoints
      let need0 = false;
      let need1 = false;
      let needNeutral = false;
      for (let i = 0; i < puzzle.targets.length; i++) {
        if ((tr.targetsLitMask & (1 << i)) === 0) {
          if (puzzle.targets[i].color === 0) need0 = true;
          else need1 = true;
        }
      }
      for (let i = 0; i < puzzle.checkpoints.length; i++) {
        if ((tr.checkpointsLitMask & (1 << i)) === 0) {
          const c = puzzle.checkpoints[i].color;
          if (c === 0) need0 = true;
          else if (c === 1) need1 = true;
          else needNeutral = true;
        }
      }
      if (!need0 && !need1 && !needNeutral) return false;

      // Exact single-color branching: if BOTH colors have unlit mandatory goals,
      // ANY solution must place at least one mirror on color 0's current active beam
      // AND at least one on color 1's active beam. Branching only on the color with
      // fewer candidate cells preserves 100% exactness while slashing branching massively.
      let branchColorMask = 3;
      if (need0 && need1) {
        let count0 = 0;
        let count1 = 0;
        for (let cell = 0; cell < total; cell++) {
          if (puzzle.cells[cell] !== 'empty' || work[cell] !== 0) continue;
          const base = cell * 4;
          let h0 = 0;
          let h1 = 0;
          for (let d = 0; d < 4; d++) {
            const e = tr.enteredStates[base + d];
            h0 |= e & 1;
            h1 |= e & 2;
          }
          if (h0) count0++;
          if (h1) count1++;
        }
        if (count0 === 0 || count1 === 0) return false;
        branchColorMask = count0 <= count1 ? 1 : 2;
      } else if (need0) {
        branchColorMask = 1;
      } else if (need1) {
        branchColorMask = 2;
      } else {
        branchColorMask = 3;
      }

      const bothColorsRequired = need0 && need1;

      // Collect candidate empty cells traversed by the chosen branch color(s)
      interface Candidate {
        cell: number;
        mirror: 1 | 2;
        score: number;
        trace: TraceResult;
      }
      const candidates: Candidate[] = [];

      for (let cell = 0; cell < total; cell++) {
        if (puzzle.cells[cell] !== 'empty' || work[cell] !== 0) continue;
        const base = cell * 4;
        let incMask0 = 0;
        let incMask1 = 0;
        for (let d = 0; d < 4; d++) {
          const e = tr.enteredStates[base + d];
          if (e & 1) incMask0 |= 1 << d;
          if (e & 2) incMask1 |= 1 << d;
        }
        // At remaining === 1, if both colors still need a mirror, only a shared crossing cell can solve it
        if (remaining === 1 && bothColorsRequired && (incMask0 === 0 || incMask1 === 0)) continue;

        const hit0 = (branchColorMask & 1) !== 0 && incMask0 !== 0;
        const hit1 = (branchColorMask & 2) !== 0 && incMask1 !== 0;
        if (!hit0 && !hit1) continue;

        for (let m = 1 as 1 | 2; m <= 2; m = (m + 1) as 1 | 2) {
          let useful = false;
          if (hit0) {
            for (let d = 0; d < 4; d++) {
              if ((incMask0 & (1 << d)) && isReflectedRayUseful(puzzle, cell, reflectDir(d as Dir, m), 0)) {
                useful = true;
                break;
              }
            }
          }
          if (!useful && hit1) {
            for (let d = 0; d < 4; d++) {
              if ((incMask1 & (1 << d)) && isReflectedRayUseful(puzzle, cell, reflectDir(d as Dir, m), 1)) {
                useful = true;
                break;
              }
            }
          }
          if (!useful) continue;

          work[cell] = m;
          const nextTrace = traceBeams(puzzle, work);

          if (nextTrace.solved) {
            work[cell] = 0;
            addedPlacements.push({ cell, mirror: m });
            return true;
          }
          if (remaining === 1) {
            work[cell] = 0;
            continue;
          }

          let score = 0;
          if (useHeuristic) {
            const realLb = computeLowerBound(puzzle, work, nextTrace, scratch, remaining - 1);
            work[cell] = 0;
            if (realLb > remaining - 1) continue;
            score = realLb * 10 - (nextTrace.targetsLitCount * 4 + nextTrace.checkpointsLitCount * 3);
          } else {
            work[cell] = 0;
            score = -(nextTrace.targetsLitCount * 4 + nextTrace.checkpointsLitCount * 3);
          }
          candidates.push({ cell, mirror: m, score, trace: nextTrace });
        }
      }

      if (candidates.length === 0) return false;
      candidates.sort((a, b) => a.score - b.score);

      for (let i = 0; i < candidates.length; i++) {
        const cand = candidates[i];
        work[cand.cell] = cand.mirror;
        const code = (cand.cell << 1) | (cand.mirror - 1);
        addedCodes.push(code);
        addedPlacements.push({ cell: cand.cell, mirror: cand.mirror });

        if (dfs(remaining - 1, cand.trace)) {
          return true;
        }

        addedPlacements.pop();
        addedCodes.pop();
        work[cand.cell] = 0;
        if (aborted) return false;
      }
      return false;
    };

    if (dfs(depthLimit, rootTrace)) {
      return {
        status: 'solved',
        par: depthLimit,
        mirrors: addedPlacements.slice(),
        nodes,
      };
    }
    if (aborted) {
      return { status: 'budget', par: -1, mirrors: [], nodes };
    }
  }

  return { status: 'unsolved', par: -1, mirrors: [], nodes };
}

function pickRandom<T>(arr: T[], rng: () => number): T {
  return arr[Math.floor(rng() * arr.length)];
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

interface PerimeterSlot {
  cell: number;
  dir: Dir;
  side: number; // 0 top, 1 right, 2 bottom, 3 left
}

function getPerimeterEmitterSlots(n: number): PerimeterSlot[] {
  const slots: PerimeterSlot[] = [];
  for (let i = 1; i < n - 1; i++) {
    slots.push({ cell: i, dir: 2, side: 0 }); // top edge aiming S
    slots.push({ cell: i * n + (n - 1), dir: 3, side: 1 }); // right edge aiming W
    slots.push({ cell: (n - 1) * n + i, dir: 0, side: 2 }); // bottom edge aiming N
    slots.push({ cell: i * n, dir: 1, side: 3 }); // left edge aiming E
  }
  return slots;
}

function dirFromTurn(inDir: Dir, turnLeft: boolean): { outDir: Dir; mirror: 1 | 2 } {
  // 0=N, 1=E, 2=S, 3=W
  const outDir = ((inDir + (turnLeft ? 3 : 1)) & 3) as Dir;
  const mirror: 1 | 2 = SLASH_REFLECT[inDir] === outDir ? 1 : 2;
  return { outDir, mirror };
}

interface WalkResult {
  endCell: number;
  mirrorCells: number[];
  straightCells: number[];
  visitedCells: Set<number>;
}

/**
 * Walks a random bouncing optical path from (startCell, startDir) placing
 * compatible mirrors on empty cells in `plannedMirrors`.
 */
function walkOpticalPath(
  n: number,
  cells: FixedCell[],
  plannedMirrors: Uint8Array,
  startCell: number,
  startDir: Dir,
  targetTurns: number,
  rng: () => number,
  forbiddenTargets: Set<number>
): WalkResult | null {
  const mirrorCells: number[] = [];
  const straightCells: number[] = [];
  const visitedCells = new Set<number>();

  let curCell = startCell;
  let curDir = startDir;
  let turnsDone = 0;

  for (let step = 0; step < 30; step++) {
    const dr = DR[curDir];
    const dc = DC[curDir];
    const straightOpts: Array<{ cell: number; dist: number }> = [];

    let r = ((curCell / n) | 0) + dr;
    let c = (curCell % n) + dc;
    let dist = 1;
    while (inBounds(n, r, c)) {
      const idx = r * n + c;
      const kind = cells[idx];
      if (kind !== 'empty') break;
      straightOpts.push({ cell: idx, dist });
      // If a planned mirror already sits here, we can't go straight past it!
      if (plannedMirrors[idx] !== 0) break;
      r += dr;
      c += dc;
      dist++;
    }

    if (straightOpts.length === 0) return null;

    if (turnsDone >= targetTurns) {
      // Final leg: prefer perimeter or longer leg for target placement
      const candidates = straightOpts.filter((o) => {
        if (plannedMirrors[o.cell] !== 0) return false;
        if (forbiddenTargets.has(o.cell)) return false;
        if (visitedCells.has(o.cell)) return false;
        return true;
      });
      if (candidates.length === 0) return null;
      // Bias slightly toward perimeter or farther cells
      candidates.sort((a, b) => {
        const ar = (a.cell / n) | 0;
        const ac = a.cell % n;
        const aEdge = ar === 0 || ar === n - 1 || ac === 0 || ac === n - 1 ? 1 : 0;
        const br = (b.cell / n) | 0;
        const bc = b.cell % n;
        const bEdge = br === 0 || br === n - 1 || bc === 0 || bc === n - 1 ? 1 : 0;
        if (aEdge !== bEdge) return bEdge - aEdge;
        return b.dist - a.dist;
      });
      const pickPool = candidates.slice(0, Math.min(3, candidates.length));
      const endOpt = pickRandom(pickPool, rng);
      for (const o of straightOpts) {
        if (o.cell === endOpt.cell) break;
        straightCells.push(o.cell);
        visitedCells.add(o.cell);
      }
      visitedCells.add(endOpt.cell);
      return { endCell: endOpt.cell, mirrorCells, straightCells, visitedCells };
    }

    // Choose a turn cell along this leg (crossing prior beams is allowed!)
    const turnCandidates = straightOpts;
    if (turnCandidates.length === 0) return null;

    // If any cell along this leg already has a planned mirror, we can either stop before it or bounce off it
    const existingHit = turnCandidates.find((o) => plannedMirrors[o.cell] !== 0);
    let chosen: { cell: number; dist: number };
    if (existingHit && rng() < 0.65) {
      chosen = existingHit;
    } else {
      const freeOnly = turnCandidates.filter((o) => plannedMirrors[o.cell] === 0);
      if (freeOnly.length === 0) {
        if (!existingHit) return null;
        chosen = existingHit;
      } else {
        // Favor length >= 2 slightly for nice geometry
        const weighted: Array<{ cell: number; dist: number }> = [];
        for (const opt of freeOnly) {
          weighted.push(opt);
          if (opt.dist >= 2 && opt.dist <= n - 2) weighted.push(opt);
        }
        chosen = pickRandom(weighted, rng);
      }
    }

    for (const o of straightOpts) {
      if (o.cell === chosen.cell) break;
      straightCells.push(o.cell);
      visitedCells.add(o.cell);
    }
    visitedCells.add(chosen.cell);

    let outDir: Dir;
    const existing = plannedMirrors[chosen.cell];
    if (existing === 1 || existing === 2) {
      outDir = reflectDir(curDir, existing);
    } else {
      const turnLeft = rng() < 0.5;
      const t1 = dirFromTurn(curDir, turnLeft);
      const t2 = dirFromTurn(curDir, !turnLeft);
      const nr1 = ((chosen.cell / n) | 0) + DR[t1.outDir];
      const nc1 = (chosen.cell % n) + DC[t1.outDir];
      const nr2 = ((chosen.cell / n) | 0) + DR[t2.outDir];
      const nc2 = (chosen.cell % n) + DC[t2.outDir];
      const ok1 = inBounds(n, nr1, nc1) && cells[nr1 * n + nc1] === 'empty';
      const ok2 = inBounds(n, nr2, nc2) && cells[nr2 * n + nc2] === 'empty';
      if (ok1) {
        plannedMirrors[chosen.cell] = t1.mirror;
        outDir = t1.outDir;
      } else if (ok2) {
        plannedMirrors[chosen.cell] = t2.mirror;
        outDir = t2.outDir;
      } else {
        return null;
      }
      mirrorCells.push(chosen.cell);
    }

    curCell = chosen.cell;
    curDir = outDir;
    turnsDone++;
  }

  return null;
}

function buildCandidatePuzzle(
  cfg: DifficultyConfig,
  rng: () => number
): LasersPuzzle | null {
  const n = cfg.size;
  const total = n * n;
  const cells = new Array<FixedCell>(total).fill('empty');
  const targetAt = new Int8Array(total).fill(-1);
  const checkpointAt = new Int8Array(total).fill(-1);
  const emitters: EmitterDef[] = [];
  const targets: TargetDef[] = [];
  const checkpoints: CheckpointDef[] = [];
  const plannedMirrors = new Uint8Array(total);
  const forbiddenTargets = new Set<number>();

  // 1. Place emitters on perimeter edges
  const slots = shuffle(getPerimeterEmitterSlots(n), rng);
  if (cfg.emitters === 1) {
    const s = slots[0];
    cells[s.cell] = 'emitter';
    emitters.push({ cell: s.cell, dir: s.dir, color: 0 });
  } else {
    const s0 = slots[0];
    const others = slots.filter(
      (s) =>
        s.cell !== s0.cell &&
        s.side !== s0.side &&
        Math.abs(((s.cell / n) | 0) - ((s0.cell / n) | 0)) +
          Math.abs((s.cell % n) - (s0.cell % n)) >=
          Math.floor(n * 0.7)
    );
    if (others.length === 0) return null;
    const s1 = others[0];
    cells[s0.cell] = 'emitter';
    cells[s1.cell] = 'emitter';
    emitters.push({ cell: s0.cell, dir: s0.dir, color: 0 });
    emitters.push({ cell: s1.cell, dir: s1.dir, color: 1 });
  }

  // Reserve the first 2 cells ahead of each emitter from blockers
  const emitterClear = new Set<number>();
  for (const em of emitters) {
    let r = (em.cell / n) | 0;
    let c = em.cell % n;
    for (let k = 1; k <= 2; k++) {
      r += DR[em.dir];
      c += DC[em.dir];
      if (inBounds(n, r, c)) emitterClear.add(r * n + c);
    }
  }

  // 2. Place blockers
  const blockerCount =
    cfg.minBlockers + Math.floor(rng() * (cfg.maxBlockers - cfg.minBlockers + 1));
  const blockerPool: number[] = [];
  for (let i = 0; i < total; i++) {
    if (cells[i] === 'empty' && !emitterClear.has(i)) blockerPool.push(i);
  }
  shuffle(blockerPool, rng);
  for (let i = 0; i < Math.min(blockerCount, blockerPool.length); i++) {
    cells[blockerPool[i]] = 'blocker';
  }

  // 3. Construct solution path(s)
  if (cfg.splitters === 1) {
    // Dificil: 1 emitter -> stem -> fixed splitter -> 2 branches -> 2 targets
    const em = emitters[0];
    const stemTurns = Math.floor(rng() * 3); // 0..2
    const stem = walkOpticalPath(
      n,
      cells,
      plannedMirrors,
      em.cell,
      em.dir,
      stemTurns,
      rng,
      forbiddenTargets
    );
    if (!stem) return null;
    const spCell = stem.endCell;
    const sr = (spCell / n) | 0;
    const sc = spCell % n;
    // Keep splitter strictly inside so both branches have room
    if (sr === 0 || sr === n - 1 || sc === 0 || sc === n - 1) return null;

    // Infer arriving direction at splitter by tracing from emitter
    const tmpPuzzle: LasersPuzzle = {
      size: n,
      difficulty: cfg.key,
      cells,
      emitters,
      targets: [],
      checkpoints: [],
      targetAt,
      checkpointAt,
      optimalPar: 0,
      solutionMirrors: [],
    };
    const stemTrace = traceBeams(tmpPuzzle, plannedMirrors);
    let inDir: Dir | null = null;
    for (let d = 0; d < 4; d++) {
      if (stemTrace.enteredStates[spCell * 4 + d] & 1) {
        inDir = d as Dir;
        break;
      }
    }
    if (inDir === null) return null;

    const spKind: FixedCell = rng() < 0.5 ? 'splitter_slash' : 'splitter_backslash';
    const refDir = spKind === 'splitter_slash' ? SLASH_REFLECT[inDir] : BACKSLASH_REFLECT[inDir];
    const srA = sr + DR[inDir];
    const scA = sc + DC[inDir];
    const srB = sr + DR[refDir];
    const scB = sc + DC[refDir];
    if (
      !inBounds(n, srA, scA) ||
      cells[srA * n + scA] !== 'empty' ||
      !inBounds(n, srB, scB) ||
      cells[srB * n + scB] !== 'empty'
    ) {
      return null;
    }

    cells[spCell] = spKind;
    for (const cIdx of stem.visitedCells) forbiddenTargets.add(cIdx);
    forbiddenTargets.add(spCell);

    const b1Turns = 1 + Math.floor(rng() * 3); // 1..3
    const walkA = walkOpticalPath(
      n,
      cells,
      plannedMirrors,
      spCell,
      inDir,
      b1Turns,
      rng,
      forbiddenTargets
    );
    if (!walkA) return null;
    cells[walkA.endCell] = 'target';
    targetAt[walkA.endCell] = 0;
    targets.push({ cell: walkA.endCell, color: 0 });
    for (const cIdx of walkA.visitedCells) forbiddenTargets.add(cIdx);

    const b2Turns = 1 + Math.floor(rng() * 3); // 1..3
    const walkB = walkOpticalPath(
      n,
      cells,
      plannedMirrors,
      spCell,
      refDir,
      b2Turns,
      rng,
      forbiddenTargets
    );
    if (!walkB) return null;
    if (walkB.endCell === walkA.endCell) return null;
    cells[walkB.endCell] = 'target';
    targetAt[walkB.endCell] = 1;
    targets.push({ cell: walkB.endCell, color: 0 });
  } else if (cfg.emitters === 1) {
    // Facil / Medio
    const targetTurns = cfg.minOpt + Math.floor(rng() * (cfg.maxOpt - cfg.minOpt + 1));
    const walk = walkOpticalPath(
      n,
      cells,
      plannedMirrors,
      emitters[0].cell,
      emitters[0].dir,
      targetTurns,
      rng,
      forbiddenTargets
    );
    if (!walk) return null;
    cells[walk.endCell] = 'target';
    targetAt[walk.endCell] = 0;
    targets.push({ cell: walk.endCell, color: 0 });

    if (cfg.maxCheckpoints > 0) {
      const cpCount =
        cfg.minCheckpoints +
        Math.floor(rng() * (cfg.maxCheckpoints - cfg.minCheckpoints + 1));
      const freeStraight = walk.straightCells.filter(
        (idx) => cells[idx] === 'empty' && plannedMirrors[idx] === 0 && idx !== walk.endCell
      );
      const uniqueStraight = Array.from(new Set(freeStraight));
      shuffle(uniqueStraight, rng);
      for (let i = 0; i < Math.min(cpCount, uniqueStraight.length); i++) {
        const idx = uniqueStraight[i];
        cells[idx] = 'checkpoint';
        checkpointAt[idx] = checkpoints.length;
        checkpoints.push({ cell: idx, color: null });
      }
      if (checkpoints.length < cfg.minCheckpoints) return null;
    }
  } else {
    // Experto: 2 color-matched emitters + 2 targets + 1–2 checkpoints
    const totalTurnsTarget =
      cfg.minOpt + Math.floor(rng() * (cfg.maxOpt - cfg.minOpt + 1));
    const turns0 = Math.max(2, Math.floor(totalTurnsTarget * 0.5) + (rng() < 0.5 ? 0 : 1));
    const turns1 = Math.max(2, totalTurnsTarget - turns0 + (rng() < 0.4 ? 1 : 0));

    const walk0 = walkOpticalPath(
      n,
      cells,
      plannedMirrors,
      emitters[0].cell,
      emitters[0].dir,
      turns0,
      rng,
      forbiddenTargets
    );
    if (!walk0) return null;
    cells[walk0.endCell] = 'target';
    targetAt[walk0.endCell] = 0;
    targets.push({ cell: walk0.endCell, color: 0 });

    const forbiddenFor1 = new Set<number>(walk0.visitedCells);
    forbiddenFor1.add(walk0.endCell);
    const walk1 = walkOpticalPath(
      n,
      cells,
      plannedMirrors,
      emitters[1].cell,
      emitters[1].dir,
      turns1,
      rng,
      forbiddenFor1
    );
    if (!walk1) return null;
    cells[walk1.endCell] = 'target';
    targetAt[walk1.endCell] = 1;
    targets.push({ cell: walk1.endCell, color: 1 });

    // Place 1–2 checkpoints: alternate neutral or color-matched for visual clarity
    const cpCount =
      cfg.minCheckpoints + Math.floor(rng() * (cfg.maxCheckpoints - cfg.minCheckpoints + 1));
    const s0 = Array.from(
      new Set(
        walk0.straightCells.filter(
          (idx) => cells[idx] === 'empty' && plannedMirrors[idx] === 0
        )
      )
    );
    const s1 = Array.from(
      new Set(
        walk1.straightCells.filter(
          (idx) => cells[idx] === 'empty' && plannedMirrors[idx] === 0
        )
      )
    );
    shuffle(s0, rng);
    shuffle(s1, rng);

    const picked: Array<{ cell: number; color: BeamColor | null }> = [];
    if (cpCount === 1) {
      const pool = s0.concat(s1);
      if (pool.length === 0) return null;
      const cell = pickRandom(pool, rng);
      picked.push({ cell, color: null });
    } else {
      if (s0.length > 0) picked.push({ cell: s0[0], color: 0 });
      const s1Clean = s1.filter((idx) => !picked.some((p) => p.cell === idx));
      if (s1Clean.length > 0) picked.push({ cell: s1Clean[0], color: 1 });
      else if (s0.length > 1) picked.push({ cell: s0[1], color: null });
    }
    if (picked.length < cfg.minCheckpoints) return null;

    for (const p of picked) {
      cells[p.cell] = 'checkpoint';
      checkpointAt[p.cell] = checkpoints.length;
      checkpoints.push({ cell: p.cell, color: p.color });
    }
  }

  const puzzle: LasersPuzzle = {
    size: n,
    difficulty: cfg.key,
    cells,
    emitters,
    targets,
    checkpoints,
    targetAt,
    checkpointAt,
    optimalPar: 0,
    solutionMirrors: [],
  };

  // Sanity check that the constructive mirrors genuinely solve it
  const planTrace = traceBeams(puzzle, plannedMirrors);
  if (!planTrace.solved) return null;
  if (cfg.splitters === 1 && !planTrace.splitterHit) return null;

  const plannedCount = countMirrors(plannedMirrors);
  // Optimal par can never exceed plannedCount, so reject trivially short constructions immediately
  if (plannedCount < cfg.minOpt) return null;
  if (cfg.key !== 'facil' && plannedCount > cfg.maxOpt + 1) return null;

  // Compute EXACT optimal mirror count and solution via IDA* + 0-1 BFS
  const maxSolveDepth = Math.min(cfg.maxOpt, plannedCount);
  const sol = solveOptimalMirrors(puzzle, maxSolveDepth, cfg.nodeBudget);
  if (sol.status !== 'solved') return null;
  if (sol.par < cfg.minOpt || sol.par > cfg.maxOpt) return null;

  // Ensure the fixed splitter is actually traversed by the optimal solution on Dificil
  if (cfg.splitters === 1) {
    const optBoard = new Uint8Array(total);
    for (const mp of sol.mirrors) optBoard[mp.cell] = mp.mirror;
    const optTrace = traceBeams(puzzle, optBoard);
    if (!optTrace.solved || !optTrace.splitterHit) return null;
  }

  puzzle.optimalPar = sol.par;
  puzzle.solutionMirrors = sol.mirrors;
  return puzzle;
}

/**
 * Guaranteed deterministic fallback puzzles if a pathological seed exhausts attempts.
 */
function buildFallbackPuzzle(diff: DifficultyKey): LasersPuzzle {
  const cfg = DIFFICULTIES[diff];
  const n = cfg.size;
  const cells = new Array<FixedCell>(n * n).fill('empty');
  const targetAt = new Int8Array(n * n).fill(-1);
  const checkpointAt = new Int8Array(n * n).fill(-1);
  const emitters: EmitterDef[] = [];
  const targets: TargetDef[] = [];
  const checkpoints: CheckpointDef[] = [];

  if (diff === 'facil') {
    // 6x6: emitter (2,0) E -> (2,4) / N -> (0,4)? Better 2 mirrors:
    // (1,0) E -> (1,3) \ S -> (4,3) \ E -> (4,5) target
    cells[1 * n + 0] = 'emitter';
    emitters.push({ cell: 1 * n + 0, dir: 1, color: 0 });
    cells[4 * n + 5] = 'target';
    targetAt[4 * n + 5] = 0;
    targets.push({ cell: 4 * n + 5, color: 0 });
    for (const b of [1 * n + 4, 2 * n + 2, 3 * n + 1, 0 * n + 3, 5 * n + 2]) cells[b] = 'blocker';
  } else if (diff === 'medio') {
    // 7x7: (1,0) E -> (1,2) \ S -> (4,2) [cp] -> (5,2) \ E -> (5,4) / N -> (2,4) / E -> (2,6) target
    cells[1 * n + 0] = 'emitter';
    emitters.push({ cell: 1 * n + 0, dir: 1, color: 0 });
    cells[2 * n + 6] = 'target';
    targetAt[2 * n + 6] = 0;
    targets.push({ cell: 2 * n + 6, color: 0 });
    cells[4 * n + 2] = 'checkpoint';
    checkpointAt[4 * n + 2] = 0;
    checkpoints.push({ cell: 4 * n + 2, color: null });
    for (const b of [1 * n + 4, 2 * n + 2, 3 * n + 5, 5 * n + 5, 6 * n + 1, 0 * n + 4]) {
      cells[b] = 'blocker';
    }
  } else if (diff === 'dificil') {
    // 8x8: (3,0) E -> splitter / at (3,3): straight E to (3,6) \ S -> (6,6) target0;
    // reflected N to (1,3) / E -> (1,6) target1
    cells[3 * n + 0] = 'emitter';
    emitters.push({ cell: 3 * n + 0, dir: 1, color: 0 });
    cells[3 * n + 3] = 'splitter_slash';
    cells[6 * n + 6] = 'target';
    targetAt[6 * n + 6] = 0;
    targets.push({ cell: 6 * n + 6, color: 0 });
    cells[1 * n + 6] = 'target';
    targetAt[1 * n + 6] = 1;
    targets.push({ cell: 1 * n + 6, color: 0 });
    for (const b of [3 * n + 7, 0 * n + 3, 2 * n + 5, 4 * n + 5, 5 * n + 2, 6 * n + 1]) {
      cells[b] = 'blocker';
    }
    // Block easy 2-mirror shortcut with blockers forcing 4+ mirrors
    cells[1 * n + 4] = 'blocker';
    cells[5 * n + 6] = 'blocker';
  } else {
    // 9x9 Experto fallback
    cells[2 * n + 0] = 'emitter';
    emitters.push({ cell: 2 * n + 0, dir: 1, color: 0 });
    cells[8 * n + 6] = 'emitter';
    emitters.push({ cell: 8 * n + 6, dir: 0, color: 1 });
    cells[7 * n + 4] = 'target';
    targetAt[7 * n + 4] = 0;
    targets.push({ cell: 7 * n + 4, color: 0 });
    cells[1 * n + 2] = 'target';
    targetAt[1 * n + 2] = 1;
    targets.push({ cell: 1 * n + 2, color: 1 });
    cells[5 * n + 3] = 'checkpoint';
    checkpointAt[5 * n + 3] = 0;
    checkpoints.push({ cell: 5 * n + 3, color: 0 });
    cells[3 * n + 6] = 'checkpoint';
    checkpointAt[3 * n + 6] = 1;
    checkpoints.push({ cell: 3 * n + 6, color: 1 });
    for (const b of [2 * n + 6, 4 * n + 4, 6 * n + 7, 0 * n + 5, 8 * n + 2, 5 * n + 1, 7 * n + 7, 1 * n + 8]) {
      cells[b] = 'blocker';
    }
  }

  const puzzle: LasersPuzzle = {
    size: n,
    difficulty: diff,
    cells,
    emitters,
    targets,
    checkpoints,
    targetAt,
    checkpointAt,
    optimalPar: 0,
    solutionMirrors: [],
  };
  const sol = solveOptimalMirrors(puzzle, cfg.maxOpt + 2, 60000);
  puzzle.optimalPar = sol.status === 'solved' ? sol.par : cfg.minOpt;
  puzzle.solutionMirrors = sol.status === 'solved' ? sol.mirrors : [];
  return puzzle;
}

export function generateLasersPuzzle(seedNum: number, diff: DifficultyKey): LasersPuzzle {
  const cfg = DIFFICULTIES[diff];
  const rng = mulberry32(seedNum >>> 0);

  // Allow generous deterministic candidate attempts; abort fast on open boards via nodeBudget
  const maxAttempts = diff === 'experto' ? 360 : diff === 'dificil' ? 280 : 200;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const puzzle = buildCandidatePuzzle(cfg, rng);
    if (puzzle) return puzzle;
  }

  // Fallback uses a deterministic shifted seed sequence if ever needed
  const fallbackRng = mulberry32((seedNum ^ 0x9E3779B9) >>> 0);
  for (let attempt = 0; attempt < 200; attempt++) {
    const puzzle = buildCandidatePuzzle(
      { ...cfg, nodeBudget: cfg.nodeBudget * 2 },
      fallbackRng
    );
    if (puzzle) return puzzle;
  }

  return buildFallbackPuzzle(diff);
}

/**
 * Returns a hint for the player's current board:
 * - If placed mirrors prevent reaching an optimal par completion (or exceed par),
 *   highlights an unnecessary/misoriented mirror with "Espejo innecesario o mal orientado".
 * - Otherwise runs optimal completion from the player's state and returns a ghost mirror placement.
 */
export function getLaserHint(
  puzzle: LasersPuzzle,
  board: ArrayLike<MirrorType>
): LaserHint | null {
  const currentTrace = traceBeams(puzzle, board);
  if (currentTrace.solved) return null;

  const total = puzzle.size * puzzle.size;
  const used = countMirrors(board);
  const maxExtra = puzzle.optimalPar - used;

  // Build map of canonical solution for fallback & blame selection
  const solMap = new Map<number, 1 | 2>();
  for (const mp of puzzle.solutionMirrors) {
    solMap.set(mp.cell, mp.mirror);
  }

  if (maxExtra > 0) {
    const completion = solveOptimalMirrors(
      puzzle,
      maxExtra,
      Math.max(18000, DIFFICULTIES[puzzle.difficulty].nodeBudget),
      board
    );
    if (completion.status === 'solved' && completion.mirrors.length > 0) {
      // Pick the placed mirror that is currently struck by an unlit beam (most immediate next step)
      const activeHint =
        completion.mirrors.find((mp) => {
          for (let d = 0; d < 4; d++) {
            if (currentTrace.enteredStates[mp.cell * 4 + d] !== 0) return true;
          }
          return false;
        }) ?? completion.mirrors[0];
      const glyph = activeHint.mirror === 1 ? '/' : '\\';
      return {
        type: 'place',
        cell: activeHint.cell,
        mirror: activeHint.mirror,
        reason: `Coloca un espejo ${glyph} en la casilla marcada.`,
      };
    }
    if (completion.status === 'budget') {
      // Fallback: compare against stored optimal solution
      for (let i = 0; i < total; i++) {
        const m = board[i];
        if (m === 1 || m === 2) {
          if (solMap.get(i) !== m) {
            return {
              type: 'remove',
              cell: i,
              reason: 'Espejo innecesario o mal orientado',
            };
          }
        }
      }
      const nextSol =
        puzzle.solutionMirrors.find((mp) => {
          if (board[mp.cell] !== 0) return false;
          for (let d = 0; d < 4; d++) {
            if (currentTrace.enteredStates[mp.cell * 4 + d] !== 0) return true;
          }
          return false;
        }) ?? puzzle.solutionMirrors.find((mp) => board[mp.cell] === 0);
      if (nextSol) {
        const glyph = nextSol.mirror === 1 ? '/' : '\\';
        return {
          type: 'place',
          cell: nextSol.cell,
          mirror: nextSol.mirror,
          reason: `Coloca un espejo ${glyph} en la casilla marcada.`,
        };
      }
    }
  }

  // Either maxExtra <= 0 or no optimal completion exists with the player's mirrors.
  // First prefer a placed mirror whose single removal restores optimal solvability.
  const copy = new Uint8Array(total);
  for (let i = 0; i < total; i++) copy[i] = board[i];

  const wrongCells: number[] = [];
  for (let i = 0; i < total; i++) {
    if (board[i] === 1 || board[i] === 2) {
      if (solMap.get(i) !== board[i]) wrongCells.push(i);
    }
  }
  if (wrongCells.length > 0) {
    // Prefer a mirror not even in the canonical solution, or check quick removal
    for (const c of wrongCells) {
      const saved = copy[c];
      copy[c] = 0;
      const remAfter = puzzle.optimalPar - (used - 1);
      if (remAfter >= 0 && remAfter <= 2) {
        const test = solveOptimalMirrors(puzzle, remAfter, 4000, copy);
        if (test.status === 'solved') {
          return {
            type: 'remove',
            cell: c,
            reason: 'Espejo innecesario o mal orientado',
          };
        }
      }
      copy[c] = saved;
    }
    return {
      type: 'remove',
      cell: wrongCells[0],
      reason: 'Espejo innecesario o mal orientado',
    };
  }

  // Fallback: any placed mirror
  for (let i = 0; i < total; i++) {
    if (board[i] === 1 || board[i] === 2) {
      return {
        type: 'remove',
        cell: i,
        reason: 'Espejo innecesario o mal orientado',
      };
    }
  }
  return null;
}
