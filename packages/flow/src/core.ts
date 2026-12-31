import { mulberry32 } from './rng';

export type DifficultyKey = 'facil' | 'medio' | 'dificil' | 'experto';

export interface DifficultyConfig {
  key: DifficultyKey;
  label: string;
  sub: string;
  size: number;
  minPairs: number;
  maxPairs: number;
  nodeBudget: number;
}

export const DIFF_ORDER: DifficultyKey[] = ['facil', 'medio', 'dificil', 'experto'];

export const DIFFICULTIES: Record<DifficultyKey, DifficultyConfig> = {
  facil: {
    key: 'facil',
    label: 'Fácil',
    sub: '5×5 · 4–5 flujos',
    size: 5,
    minPairs: 4,
    maxPairs: 5,
    nodeBudget: 12000,
  },
  medio: {
    key: 'medio',
    label: 'Medio',
    sub: '6×6 · 5–6 flujos',
    size: 6,
    minPairs: 5,
    maxPairs: 6,
    nodeBudget: 20000,
  },
  dificil: {
    key: 'dificil',
    label: 'Difícil',
    sub: '7×7 · 6–7 flujos',
    size: 7,
    minPairs: 6,
    maxPairs: 7,
    nodeBudget: 32000,
  },
  experto: {
    key: 'experto',
    label: 'Experto',
    sub: '8×8 · 7–9 flujos',
    size: 8,
    minPairs: 7,
    maxPairs: 9,
    nodeBudget: 50000,
  },
};

export interface FlowColor {
  id: number;
  name: string;
  light: string;
  lightInk: string;
  dark: string;
  darkInk: string;
}

/**
 * Vintage fountain-pen ink palette tuned for high contrast against both
 * cream (#ECE7D6) light paper and charcoal (#1B1A17) dark paper.
 * Every endpoint disc also carries its number (1–9) for colorblind safety.
 */
export const FLOW_PALETTE: readonly FlowColor[] = [
  { id: 0, name: 'Cerceta', light: '#0E6F68', lightInk: '#FFFDF7', dark: '#32B5AB', darkInk: '#141310' },
  { id: 1, name: 'Bermellón', light: '#B8323A', lightInk: '#FFFDF7', dark: '#EB6F75', darkInk: '#141310' },
  { id: 2, name: 'Ocre', light: '#D99B1C', lightInk: '#1D1B16', dark: '#EAB53B', darkInk: '#141310' },
  { id: 3, name: 'Añil marino', light: '#1F3B68', lightInk: '#FFFDF7', dark: '#6F9EE6', darkInk: '#141310' },
  { id: 4, name: 'Ciruela', light: '#7A2E66', lightInk: '#FFFDF7', dark: '#CE7AB8', darkInk: '#141310' },
  { id: 5, name: 'Salvia', light: '#2D7048', lightInk: '#FFFDF7', dark: '#70BF8F', darkInk: '#141310' },
  { id: 6, name: 'Cobre', light: '#8F5224', lightInk: '#FFFDF7', dark: '#D98F54', darkInk: '#141310' },
  { id: 7, name: 'Índigo', light: '#4D3E99', lightInk: '#FFFDF7', dark: '#9E8FF0', darkInk: '#141310' },
  { id: 8, name: 'Oliva', light: '#6E731A', lightInk: '#FFFDF7', dark: '#BCC258', darkInk: '#141310' },
];

export interface FlowPair {
  id: number;
  start: number;
  end: number;
}

export interface FlowPuzzle {
  size: number;
  difficulty: DifficultyKey;
  pairs: FlowPair[];
  /** Guaranteed unique chordless Hamiltonian partition, one cell sequence per pair */
  solution: number[][];
}

export interface FlowSolveResult {
  count: number;
  aborted: boolean;
  nodes: number;
  solution?: number[][];
}

export interface FlowEvaluation {
  connected: boolean[];
  connectedCount: number;
  totalPairs: number;
  filledCells: number;
  totalCells: number;
  coveragePct: number;
  /** Occupancy grid (-1 empty, colorId for endpoints and drawn pipe cells) */
  grid: Int32Array;
  /** Pipe-only grid (-1 empty or untouched endpoint, colorId for cells in paths with length >= 2) */
  pipeGrid: Int32Array;
  selfTouchCells: Set<number>;
  selfTouchEdges: [number, number][];
  invalidPath: boolean;
  solved: boolean;
}

export interface FlowHint {
  colorId: number;
  /** Complete prefix (starting from pair.start or pair.end) to apply for colorId */
  cells: number[];
  /** Newly added or highlighted cells for visual pulse */
  highlightCells: number[];
  kind: 'fix' | 'extend' | 'complete';
  reason: string;
}

export function areOrthAdjacent(size: number, a: number, b: number): boolean {
  const r1 = Math.floor(a / size);
  const c1 = a % size;
  const r2 = Math.floor(b / size);
  const c2 = b % size;
  return Math.abs(r1 - r2) + Math.abs(c1 - c2) === 1;
}

function buildAdjacency(size: number): { adj: Int32Array; adjLen: Int32Array } {
  const total = size * size;
  const adj = new Int32Array(total * 4);
  const adjLen = new Int32Array(total);
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const idx = r * size + c;
      let k = 0;
      if (r > 0) adj[idx * 4 + k++] = (r - 1) * size + c;
      if (r + 1 < size) adj[idx * 4 + k++] = (r + 1) * size + c;
      if (c > 0) adj[idx * 4 + k++] = r * size + (c - 1);
      if (c + 1 < size) adj[idx * 4 + k++] = r * size + (c + 1);
      adjLen[idx] = k;
    }
  }
  return { adj, adjLen };
}

/**
 * Generates a randomized Hamiltonian path on an N×N grid using
 * snake initialization followed by 10*N*N backbite MCMC moves.
 */
export function generateHamiltonianPath(size: number, rng: () => number): number[] {
  const total = size * size;
  const path = new Int32Array(total);
  const posOf = new Int32Array(total);
  const transpose = rng() < 0.5;
  const flipR = rng() < 0.5;
  const flipC = rng() < 0.5;

  let t = 0;
  for (let i = 0; i < size; i++) {
    for (let j = 0; j < size; j++) {
      const col = i % 2 === 0 ? j : size - 1 - j;
      let r = transpose ? col : i;
      let c = transpose ? i : col;
      if (flipR) r = size - 1 - r;
      if (flipC) c = size - 1 - c;
      const cell = r * size + c;
      path[t] = cell;
      posOf[cell] = t;
      t++;
    }
  }

  const { adj, adjLen } = buildAdjacency(size);
  const moves = 10 * total;
  const candidates = new Int32Array(4);

  for (let m = 0; m < moves; m++) {
    const useHead = rng() < 0.5;
    const endIdx = useHead ? 0 : total - 1;
    const endCell = path[endIdx];
    const immediateNeighbor = useHead ? path[1] : path[total - 2];

    let cLen = 0;
    const base = endCell * 4;
    const deg = adjLen[endCell];
    for (let k = 0; k < deg; k++) {
      const nb = adj[base + k];
      if (nb !== immediateNeighbor) {
        candidates[cLen++] = nb;
      }
    }
    if (cLen === 0) continue;

    const chosen = candidates[Math.floor(rng() * cLen)];
    const p = posOf[chosen];

    if (useHead) {
      // Reverse [0 .. p - 1]
      let lo = 0;
      let hi = p - 1;
      while (lo < hi) {
        const a = path[lo];
        const b = path[hi];
        path[lo] = b;
        path[hi] = a;
        posOf[b] = lo;
        posOf[a] = hi;
        lo++;
        hi--;
      }
    } else {
      // Reverse [p + 1 .. total - 1]
      let lo = p + 1;
      let hi = total - 1;
      while (lo < hi) {
        const a = path[lo];
        const b = path[hi];
        path[lo] = b;
        path[hi] = a;
        posOf[b] = lo;
        posOf[a] = hi;
        lo++;
        hi--;
      }
    }
  }

  return Array.from(path);
}

function hasPathSelfTouch(size: number, seg: number[]): boolean {
  const len = seg.length;
  for (let i = 0; i < len; i++) {
    const a = seg[i];
    const ar = Math.floor(a / size);
    const ac = a % size;
    for (let j = i + 2; j < len; j++) {
      const b = seg[j];
      const br = Math.floor(b / size);
      const bc = b % size;
      if (Math.abs(ar - br) + Math.abs(ac - bc) === 1) return true;
    }
  }
  return false;
}

function hasBend(size: number, seg: number[]): boolean {
  if (seg.length < 3) return false;
  const r0 = Math.floor(seg[0] / size);
  const c0 = seg[0] % size;
  let sameRow = true;
  let sameCol = true;
  for (let i = 1; i < seg.length; i++) {
    if (Math.floor(seg[i] / size) !== r0) sameRow = false;
    if (seg[i] % size !== c0) sameCol = false;
    if (!sameRow && !sameCol) return true;
  }
  return false;
}

interface ChordInterval {
  lo: number; // inclusive cut index >= i + 1
  hi: number; // inclusive cut index <= j
}

/**
 * Slices a Hamiltonian path into `k` contiguous chordless segments of length >= 3,
 * prioritizing cuts that break orthogonal self-touch chords (including 2×2 squares).
 */
function sliceIntoValidSegments(
  size: number,
  path: number[],
  k: number,
  rng: () => number,
  minBendRatio: number,
  minLongestLen: number
): number[][] | null {
  const total = path.length;
  if (k * 3 > total) return null;

  // Collect all chord intervals [i+1, j] for non-consecutive adjacent cells along path.
  const posOf = new Int32Array(total);
  for (let i = 0; i < total; i++) posOf[path[i]] = i;

  const intervals: ChordInterval[] = [];
  for (let i = 0; i < total; i++) {
    const cell = path[i];
    const r = Math.floor(cell / size);
    const c = cell % size;
    if (r + 1 < size) {
      const j = posOf[(r + 1) * size + c];
      if (j >= i + 2) intervals.push({ lo: i + 1, hi: j });
    }
    if (c + 1 < size) {
      const j = posOf[r * size + (c + 1)];
      if (j >= i + 2) intervals.push({ lo: i + 1, hi: j });
    }
  }

  // Sort by right endpoint for classic greedy interval stabbing with randomness.
  intervals.sort((a, b) => a.hi - b.hi || a.lo - b.lo);

  const numCuts = k - 1;
  const cuts: number[] = [];

  const isCutAllowed = (pos: number): boolean => {
    if (pos < 3 || pos > total - 3) return false;
    for (let i = 0; i < cuts.length; i++) {
      if (Math.abs(cuts[i] - pos) < 3) return false;
    }
    return true;
  };

  // Attempt randomized greedy stabbing of self-touch chords first.
  for (let i = 0; i < intervals.length; i++) {
    const iv = intervals[i];
    let covered = false;
    for (let c = 0; c < cuts.length; c++) {
      if (cuts[c] >= iv.lo && cuts[c] <= iv.hi) {
        covered = true;
        break;
      }
    }
    if (covered) continue;
    if (cuts.length >= numCuts) return null;

    // Collect valid cut positions inside [iv.lo, iv.hi]
    const options: number[] = [];
    for (let p = iv.lo; p <= iv.hi; p++) {
      if (isCutAllowed(p)) options.push(p);
    }
    if (options.length === 0) return null;

    // Prefer positions near the upper/middle range with randomness so remaining intervals also get hit
    const pick = options[Math.floor(rng() * options.length)];
    cuts.push(pick);
  }

  // Add remaining random cuts respecting min segment length 3 and avoiding overly huge segments
  let guard = 0;
  while (cuts.length < numCuts && guard < 80) {
    guard++;
    cuts.sort((a, b) => a - b);
    // Find longest current segment and split inside it
    const bounds = [0, ...cuts, total];
    const splittable: { start: number; end: number; len: number }[] = [];
    for (let i = 0; i < bounds.length - 1; i++) {
      const len = bounds[i + 1] - bounds[i];
      if (len >= 6) splittable.push({ start: bounds[i], end: bounds[i + 1], len });
    }
    if (splittable.length === 0) return null;

    // Weight selection toward longer segments
    let totalWeight = 0;
    for (const s of splittable) totalWeight += (s.len - 5) * (s.len - 5);
    let r = rng() * totalWeight;
    let chosen = splittable[0];
    for (const s of splittable) {
      r -= (s.len - 5) * (s.len - 5);
      if (r <= 0) {
        chosen = s;
        break;
      }
    }

    const minP = chosen.start + 3;
    const maxP = chosen.end - 3;
    const pos = minP + Math.floor(rng() * (maxP - minP + 1));
    if (isCutAllowed(pos)) cuts.push(pos);
  }

  if (cuts.length !== numCuts) return null;
  cuts.sort((a, b) => a - b);

  const segments: number[][] = [];
  let prev = 0;
  for (let i = 0; i < cuts.length; i++) {
    segments.push(path.slice(prev, cuts[i]));
    prev = cuts[i];
  }
  segments.push(path.slice(prev, total));

  let bendCount = 0;
  let longest = 0;
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (seg.length < 3) return null;
    if (seg.length > longest) longest = seg.length;
    if (areOrthAdjacent(size, seg[0], seg[seg.length - 1])) return null;
    if (hasPathSelfTouch(size, seg)) return null;
    if (hasBend(size, seg)) bendCount++;
  }

  if (bendCount < Math.ceil(k * minBendRatio)) return null;
  if (longest < minLongestLen) return null;

  // Shuffle color order deterministically so colors scatter across the grid
  for (let i = segments.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = segments[i];
    segments[i] = segments[j];
    segments[j] = tmp;
  }

  return segments;
}

/**
 * Exact uniqueness solver for 100%-coverage, non-self-touching Flow / Numberlink.
 * Uses:
 * - Zero non-consecutive orthogonal self-touch check (auto-closing when touching mate)
 * - Dead-end (degree < 2) pruning + forced move propagation from heads & empty degree-2 cells
 * - Single-pass empty-component island + pair-reachability bitmask check
 * - Two-ended MRV branching
 */
export function solveFlowCount(
  size: number,
  pairs: readonly [number, number][],
  maxSolutions = 2,
  maxNodes = 30000
): FlowSolveResult {
  const total = size * size;
  const k = pairs.length;
  const { adj, adjLen } = buildAdjacency(size);

  const grid = new Int32Array(total).fill(-1);
  const endA = new Int32Array(k);
  const endB = new Int32Array(k);
  const done = new Uint8Array(k);

  for (let c = 0; c < k; c++) {
    const [s, e] = pairs[c];
    if (grid[s] !== -1 || grid[e] !== -1 || s === e) {
      return { count: 0, aborted: false, nodes: 0 };
    }
    grid[s] = c;
    grid[e] = c;
    endA[c] = s;
    endB[c] = e;
    if (areOrthAdjacent(size, s, e)) {
      done[c] = 1;
    }
  }

  let emptyCount = total - k * 2;
  let remainingPairs = 0;
  for (let c = 0; c < k; c++) {
    if (!done[c]) remainingPairs++;
  }

  // Undo stack
  const maxStack = total + 16;
  const uCell = new Int32Array(maxStack);
  const uColor = new Int32Array(maxStack);
  const uSide = new Uint8Array(maxStack);
  const uPrevEnd = new Int32Array(maxStack);
  const uPrevDone = new Uint8Array(maxStack);
  let sp = 0;

  // Component BFS scratch buffers
  const compStampArr = new Int32Array(total);
  const queue = new Int32Array(total);
  let compStamp = 0;

  // For reconstructing first solution
  const parentCell = new Int32Array(total).fill(-1);
  let foundSolution: number[][] | undefined;

  let solutions = 0;
  let aborted = false;
  let nodes = 0;

  function canStep(c: number, from: number, nxt: number): boolean {
    if (grid[nxt] !== -1) return false;
    const other = from === endA[c] ? endB[c] : endA[c];
    const base = nxt * 4;
    const deg = adjLen[nxt];
    for (let i = 0; i < deg; i++) {
      const nb = adj[base + i];
      if (grid[nb] === c && nb !== from && nb !== other) return false;
    }
    return true;
  }

  function placeStep(c: number, side: number, nxt: number): void {
    const from = side === 0 ? endA[c] : endB[c];
    const other = side === 0 ? endB[c] : endA[c];
    uCell[sp] = nxt;
    uColor[sp] = c;
    uSide[sp] = side;
    uPrevEnd[sp] = from;
    uPrevDone[sp] = done[c];
    sp++;

    grid[nxt] = c;
    parentCell[nxt] = from;
    emptyCount--;

    if (side === 0) endA[c] = nxt;
    else endB[c] = nxt;

    // Check if nxt touches the opposite active end -> closes path cleanly
    const base = nxt * 4;
    const deg = adjLen[nxt];
    for (let i = 0; i < deg; i++) {
      if (adj[base + i] === other) {
        done[c] = 1;
        remainingPairs--;
        break;
      }
    }
  }

  function undoTo(targetSp: number): void {
    while (sp > targetSp) {
      sp--;
      const cell = uCell[sp];
      const c = uColor[sp];
      const side = uSide[sp];
      const prevEnd = uPrevEnd[sp];
      const prevDone = uPrevDone[sp];

      if (done[c] === 1 && prevDone === 0) {
        remainingPairs++;
      }
      done[c] = prevDone;
      if (side === 0) endA[c] = prevEnd;
      else endB[c] = prevEnd;
      grid[cell] = -1;
      parentCell[cell] = -1;
      emptyCount++;
    }
  }

  function extractSolution(): number[][] {
    const result: number[][] = [];
    for (let c = 0; c < k; c++) {
      const [s, e] = pairs[c];
      // Walk from endA backwards to s, and endB backwards to e, then join
      const sideA: number[] = [];
      let cur = endA[c];
      while (cur !== -1) {
        sideA.push(cur);
        if (cur === s) break;
        cur = parentCell[cur];
      }
      sideA.reverse();

      const sideB: number[] = [];
      cur = endB[c];
      while (cur !== -1) {
        sideB.push(cur);
        if (cur === e) break;
        cur = parentCell[cur];
      }
      result.push(sideA.concat(sideB));
    }
    return result;
  }

  function checkEmptyComponents(): boolean {
    if (emptyCount === 0) return remainingPairs === 0;
    if (remainingPairs === 0) return false;

    compStamp++;
    if (compStamp > 0x70000000) {
      compStampArr.fill(0);
      compStamp = 1;
    }

    let reachablePairs = 0;

    for (let i = 0; i < total; i++) {
      if (grid[i] !== -1 || compStampArr[i] === compStamp) continue;

      let head = 0;
      let tail = 0;
      queue[tail++] = i;
      compStampArr[i] = compStamp;

      let maskA = 0;
      let maskB = 0;

      while (head < tail) {
        const u = queue[head++];
        const base = u * 4;
        const deg = adjLen[u];
        for (let d = 0; d < deg; d++) {
          const nb = adj[base + d];
          const val = grid[nb];
          if (val === -1) {
            if (compStampArr[nb] !== compStamp) {
              compStampArr[nb] = compStamp;
              queue[tail++] = nb;
            }
          } else if (!done[val]) {
            if (nb === endA[val] && canStep(val, nb, u)) {
              maskA |= 1 << val;
            } else if (nb === endB[val] && canStep(val, nb, u)) {
              maskB |= 1 << val;
            }
          }
        }
      }

      const both = maskA & maskB;
      if (both === 0) return false;
      reachablePairs |= both;
    }

    for (let c = 0; c < k; c++) {
      if (!done[c] && (reachablePairs & (1 << c)) === 0) return false;
    }
    return true;
  }

  function propagate(): boolean {
    while (true) {
      if (remainingPairs === 0) return emptyCount === 0;

      let changed = false;

      // 1. Endpoint degree / forced move check
      for (let c = 0; c < k; c++) {
        if (done[c]) continue;

        let cntA = 0;
        let onlyA = -1;
        let base = endA[c] * 4;
        let deg = adjLen[endA[c]];
        for (let d = 0; d < deg; d++) {
          const nb = adj[base + d];
          if (canStep(c, endA[c], nb)) {
            cntA++;
            onlyA = nb;
          }
        }
        if (cntA === 0) return false;
        if (cntA === 1) {
          placeStep(c, 0, onlyA);
          changed = true;
          break;
        }

        let cntB = 0;
        let onlyB = -1;
        base = endB[c] * 4;
        deg = adjLen[endB[c]];
        for (let d = 0; d < deg; d++) {
          const nb = adj[base + d];
          if (canStep(c, endB[c], nb)) {
            cntB++;
            onlyB = nb;
          }
        }
        if (cntB === 0) return false;
        if (cntB === 1) {
          placeStep(c, 1, onlyB);
          changed = true;
          break;
        }
      }

      if (changed) continue;

      // 2. Empty cell degree-2 & forced extension check
      for (let e = 0; e < total; e++) {
        if (grid[e] !== -1) continue;
        let avail = 0;
        let epColor1 = -1;
        let epSide1 = 0;
        let epColor2 = -1;
        const base = e * 4;
        const deg = adjLen[e];
        for (let d = 0; d < deg; d++) {
          const nb = adj[base + d];
          const val = grid[nb];
          if (val === -1) {
            avail++;
          } else if (!done[val]) {
            if (nb === endA[val] && canStep(val, nb, e)) {
              avail++;
              if (epColor1 === -1) {
                epColor1 = val;
                epSide1 = 0;
              } else {
                epColor2 = val;
              }
            } else if (nb === endB[val] && canStep(val, nb, e)) {
              avail++;
              if (epColor1 === -1) {
                epColor1 = val;
                epSide1 = 1;
              } else {
                epColor2 = val;
              }
            }
          }
        }
        if (avail < 2) return false;
        if (avail === 2 && epColor1 !== -1) {
          if (epColor2 !== -1 && epColor2 !== epColor1) return false;
          placeStep(epColor1, epSide1, e);
          changed = true;
          break;
        }
      }

      if (changed) continue;

      // 3. Connected-component island + pair reachability check
      return checkEmptyComponents();
    }
  }

  function dfs(): void {
    if (solutions >= maxSolutions || aborted) return;
    nodes++;
    if (nodes > maxNodes) {
      aborted = true;
      return;
    }

    const mark = sp;
    if (!propagate()) {
      undoTo(mark);
      return;
    }

    if (remainingPairs === 0) {
      if (emptyCount === 0) {
        solutions++;
        if (solutions === 1 && maxSolutions >= 1) {
          foundSolution = extractSolution();
        }
      }
      undoTo(mark);
      return;
    }

    // MRV: choose open end with fewest legal next empty cells
    let bestColor = -1;
    let bestSide = 0;
    let bestCount = 99;
    const bestMoves = new Int32Array(4);
    const tmpMoves = new Int32Array(4);

    for (let c = 0; c < k; c++) {
      if (done[c]) continue;
      for (let side = 0; side < 2; side++) {
        const cur = side === 0 ? endA[c] : endB[c];
        let cnt = 0;
        const base = cur * 4;
        const deg = adjLen[cur];
        for (let d = 0; d < deg; d++) {
          const nb = adj[base + d];
          if (canStep(c, cur, nb)) {
            tmpMoves[cnt++] = nb;
          }
        }
        if (cnt === 0) {
          undoTo(mark);
          return;
        }
        if (cnt < bestCount) {
          bestCount = cnt;
          bestColor = c;
          bestSide = side;
          for (let j = 0; j < cnt; j++) bestMoves[j] = tmpMoves[j];
          if (bestCount === 2) break; // propagate guarantees >= 2
        }
      }
      if (bestCount === 2) break;
    }

    // Order moves closer to opposite endpoint first
    const target = bestSide === 0 ? endB[bestColor] : endA[bestColor];
    const tr = Math.floor(target / size);
    const tc = target % size;
    const ordered: number[] = [];
    for (let i = 0; i < bestCount; i++) ordered.push(bestMoves[i]);
    ordered.sort((a, b) => {
      const da = Math.abs(Math.floor(a / size) - tr) + Math.abs((a % size) - tc);
      const db = Math.abs(Math.floor(b / size) - tr) + Math.abs((b % size) - tc);
      return da - db;
    });

    for (let i = 0; i < ordered.length; i++) {
      const branchMark = sp;
      placeStep(bestColor, bestSide, ordered[i]);
      dfs();
      undoTo(branchMark);
      if (solutions >= maxSolutions || aborted) break;
    }

    undoTo(mark);
  }

  dfs();

  return {
    count: solutions,
    aborted,
    nodes,
    solution: foundSolution,
  };
}

/**
 * Generates a deterministic, mathematically unique 100%-coverage Flow puzzle.
 */
export function generateFlowPuzzle(seedNum: number, difficulty: DifficultyKey): FlowPuzzle {
  const cfg = DIFFICULTIES[difficulty];
  const { size, minPairs, maxPairs, nodeBudget } = cfg;
  const rng = mulberry32((seedNum ^ (size * 2654435761)) >>> 0);

  const maxOuterAttempts = 600;
  for (let attempt = 0; attempt < maxOuterAttempts; attempt++) {
    const k = minPairs + Math.floor(rng() * (maxPairs - minPairs + 1));
    const hPath = generateHamiltonianPath(size, rng);

    const minBendRatio = attempt < 180 ? 0.6 : attempt < 360 ? 0.45 : 0.0;
    const minLongest = attempt < 180 ? (size <= 5 ? 5 : 6) : 4;

    const triesPerPath = size >= 8 ? 8 : 5;
    for (let s = 0; s < triesPerPath; s++) {
      const segments = sliceIntoValidSegments(size, hPath, k, rng, minBendRatio, minLongest);
      if (!segments) continue;

      const pairCoords: [number, number][] = segments.map((seg) => [seg[0], seg[seg.length - 1]]);
      const res = solveFlowCount(size, pairCoords, 2, nodeBudget);
      if (!res.aborted && res.count === 1) {
        const pairs: FlowPair[] = pairCoords.map(([start, end], id) => ({ id, start, end }));
        return {
          size,
          difficulty,
          pairs,
          solution: segments,
        };
      }
    }
  }

  // Fallback with relaxed bend constraints while strictly preserving uniqueness & invariants
  for (let attempt = 0; attempt < 1200; attempt++) {
    const k = maxPairs;
    const hPath = generateHamiltonianPath(size, rng);
    const segments = sliceIntoValidSegments(size, hPath, k, rng, 0.0, 3);
    if (!segments) continue;
    const pairCoords: [number, number][] = segments.map((seg) => [seg[0], seg[seg.length - 1]]);
    const res = solveFlowCount(size, pairCoords, 2, nodeBudget * 2);
    if (!res.aborted && res.count === 1) {
      const pairs: FlowPair[] = pairCoords.map(([start, end], id) => ({ id, start, end }));
      return {
        size,
        difficulty,
        pairs,
        solution: segments,
      };
    }
  }

  throw new Error(`No se pudo generar un tablero único de Flujo (${difficulty}, semilla ${seedNum}).`);
}

/**
 * Evaluates a player's current pipe paths for connectivity, 100% coverage,
 * overlaps, and non-consecutive orthogonal self-touches.
 */
export function evaluateFlow(puzzle: FlowPuzzle, paths: readonly (readonly number[])[]): FlowEvaluation {
  const { size, pairs } = puzzle;
  const totalCells = size * size;
  const totalPairs = pairs.length;
  const grid = new Int32Array(totalCells).fill(-1);
  const pipeGrid = new Int32Array(totalCells).fill(-1);

  for (const p of pairs) {
    grid[p.start] = p.id;
    grid[p.end] = p.id;
  }

  const connected = new Array<boolean>(totalPairs).fill(false);
  let connectedCount = 0;
  let invalidPath = false;
  const selfTouchCells = new Set<number>();
  const selfTouchEdges: [number, number][] = [];

  for (let c = 0; c < totalPairs; c++) {
    const pair = pairs[c];
    const path = paths[c] ?? [];
    if (path.length === 0) continue;

    // Validate endpoints & consecutive steps & uniqueness inside path
    const seen = new Set<number>();
    let ok = true;
    const startsAtEp = path[0] === pair.start || path[0] === pair.end;
    if (!startsAtEp) ok = false;

    for (let i = 0; i < path.length; i++) {
      const cell = path[i];
      if (cell < 0 || cell >= totalCells || seen.has(cell)) {
        ok = false;
        break;
      }
      seen.add(cell);

      // Cannot overwrite another color's endpoint
      if (grid[cell] !== -1 && grid[cell] !== c) {
        ok = false;
      }
      // Cannot overlap another color's drawn pipe
      if (pipeGrid[cell] !== -1 && pipeGrid[cell] !== c) {
        ok = false;
      }

      if (i > 0 && !areOrthAdjacent(size, path[i - 1], cell)) {
        ok = false;
      }

      // Check self-touch with non-consecutive earlier cells in this pipe
      for (let j = 0; j < i - 1; j++) {
        if (areOrthAdjacent(size, path[j], cell)) {
          selfTouchCells.add(path[j]);
          selfTouchCells.add(cell);
          selfTouchEdges.push([path[j], cell]);
        }
      }

      if (path.length >= 2) {
        pipeGrid[cell] = c;
        grid[cell] = c;
      }
    }

    if (!ok) {
      invalidPath = true;
      continue;
    }

    const last = path[path.length - 1];
    const isComplete =
      path.length >= 2 &&
      ((path[0] === pair.start && last === pair.end) ||
        (path[0] === pair.end && last === pair.start));

    if (isComplete) {
      connected[c] = true;
      connectedCount++;
    }
  }

  let filledCells = 0;
  for (let i = 0; i < totalCells; i++) {
    if (pipeGrid[i] !== -1) filledCells++;
  }

  const coveragePct = totalCells > 0 ? Math.round((filledCells / totalCells) * 100) : 0;
  const solved =
    !invalidPath &&
    connectedCount === totalPairs &&
    filledCells === totalCells &&
    selfTouchEdges.length === 0;

  return {
    connected,
    connectedCount,
    totalPairs,
    filledCells,
    totalCells,
    coveragePct,
    grid,
    pipeGrid,
    selfTouchCells,
    selfTouchEdges,
    invalidPath,
    solved,
  };
}

function directionWord(size: number, from: number, to: number): string {
  const dr = Math.floor(to / size) - Math.floor(from / size);
  const dc = (to % size) - (from % size);
  if (dr === -1) return 'arriba';
  if (dr === 1) return 'abajo';
  if (dc === -1) return 'la izquierda';
  if (dc === 1) return 'la derecha';
  return 'adelante';
}

/**
 * Returns the next safe hint segment from the unique solution:
 * 1. Corrects a wrong/diverged or self-touching pair first.
 * 2. Otherwise extends an unfinished pair by 2–3 cells (or completes it).
 */
export function getFlowHint(puzzle: FlowPuzzle, paths: readonly (readonly number[])[]): FlowHint | null {
  const { size, pairs, solution } = puzzle;
  const ev = evaluateFlow(puzzle, paths);
  if (ev.solved) return null;

  const isMatchesPrefix = (playerPath: readonly number[], sol: readonly number[]): number => {
    if (playerPath.length === 0) return 0;
    const rev = playerPath[0] === sol[sol.length - 1];
    const target = rev ? [...sol].reverse() : sol;
    let matched = 0;
    for (let i = 0; i < playerPath.length; i++) {
      if (i < target.length && playerPath[i] === target[i]) matched++;
      else return -1; // diverged
    }
    return matched;
  };

  // Pass 1: find a diverged/wrong pair or a pair involved in self-touch
  for (let c = 0; c < pairs.length; c++) {
    const cur = paths[c] ?? [];
    const sol = solution[c];
    const matched = isMatchesPrefix(cur, sol);
    const hasTouch = cur.some((cell) => ev.selfTouchCells.has(cell));
    if (matched === -1 || hasTouch) {
      const target = cur.length > 0 && cur[0] === sol[sol.length - 1] ? [...sol].reverse() : sol.slice();
      const nextLen = Math.min(target.length, 3);
      const cells = target.slice(0, nextLen);
      const isComplete = nextLen === target.length;
      return {
        colorId: c,
        cells,
        highlightCells: cells.slice(1),
        kind: isComplete ? 'complete' : 'fix',
        reason: isComplete
          ? `Flujo ${c + 1} corregido y completado.`
          : `Flujo ${c + 1} redirigido hacia ${directionWord(size, cells[0], cells[1])}.`,
      };
    }
  }

  // Pass 2: pick shortest remaining unfinished pair to extend by 2–3 cells
  let bestColor = -1;
  let bestRem = 999;
  let bestTarget: number[] = [];
  let bestMatched = 0;

  for (let c = 0; c < pairs.length; c++) {
    const cur = paths[c] ?? [];
    const sol = solution[c];
    const matched = isMatchesPrefix(cur, sol);
    if (matched === sol.length) continue;
    const rem = sol.length - matched;
    if (rem < bestRem) {
      bestRem = rem;
      bestColor = c;
      bestMatched = matched;
      bestTarget = cur.length > 0 && cur[0] === sol[sol.length - 1] ? [...sol].reverse() : sol.slice();
    }
  }

  if (bestColor === -1) return null;

  const step = bestMatched === 0 ? 3 : 2;
  const nextLen = Math.min(bestTarget.length, Math.max(bestMatched, 1) + step);
  const cells = bestTarget.slice(0, nextLen);
  const highlightCells = bestTarget.slice(Math.max(bestMatched, 1), nextLen);
  const isComplete = nextLen === bestTarget.length;
  const fromCell = cells[Math.max(0, Math.max(bestMatched, 1) - 1)];
  const toCell = cells[Math.min(cells.length - 1, Math.max(bestMatched, 1))];

  return {
    colorId: bestColor,
    cells,
    highlightCells,
    kind: isComplete ? 'complete' : 'extend',
    reason: isComplete
      ? `Flujo ${bestColor + 1} completado.`
      : `Flujo ${bestColor + 1}: avanza hacia ${directionWord(size, fromCell, toCell)}.`,
  };
}

/**
 * Helper to apply a single step or drag target onto `paths` cleanly:
 * - Returns true if paths changed.
 */
export function applyPipeStep(
  puzzle: FlowPuzzle,
  paths: number[][],
  colorId: number,
  targetCell: number
): boolean {
  const { size, pairs } = puzzle;
  const pair = pairs[colorId];
  if (!pair) return false;

  // Reject another color's endpoint
  for (let c = 0; c < pairs.length; c++) {
    if (c !== colorId && (pairs[c].start === targetCell || pairs[c].end === targetCell)) {
      return false;
    }
  }

  const cur = paths[colorId];
  if (cur.length === 0) {
    if (targetCell === pair.start || targetCell === pair.end) {
      paths[colorId] = [targetCell];
      return true;
    }
    return false;
  }

  // Already in own pipe -> retract back to targetCell
  const existingIdx = cur.indexOf(targetCell);
  if (existingIdx !== -1) {
    if (existingIdx === cur.length - 1) return false;
    paths[colorId] = cur.slice(0, existingIdx + 1);
    return true;
  }

  const head = cur[cur.length - 1];
  // Already connected to mate? Do not extend past mate.
  const alreadyConnected =
    cur.length >= 2 &&
    ((cur[0] === pair.start && head === pair.end) ||
      (cur[0] === pair.end && head === pair.start));
  if (alreadyConnected) return false;

  if (!areOrthAdjacent(size, head, targetCell)) return false;

  // Trim any other color's pipe that occupies targetCell
  for (let c = 0; c < paths.length; c++) {
    if (c === colorId) continue;
    const other = paths[c];
    const hit = other.indexOf(targetCell);
    if (hit !== -1) {
      // Keep prefix strictly before hit (if that still has length >= 2, else clear)
      paths[c] = hit >= 2 ? other.slice(0, hit) : [];
    }
  }

  cur.push(targetCell);
  return true;
}
