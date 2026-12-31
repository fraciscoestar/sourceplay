import { mulberry32 } from './rng';

export type DifficultyKey = 'facil' | 'medio' | 'dificil' | 'experto';

export interface DifficultyConfig {
  key: DifficultyKey;
  label: string;
  sub: string;
  size: number;
  minClues: number;
  maxClues: number;
  givensMin: number;
  givensMax: number;
}

export const DIFF_ORDER: DifficultyKey[] = ['facil', 'medio', 'dificil', 'experto'];

export const DIFFICULTIES: Record<DifficultyKey, DifficultyConfig> = {
  facil: {
    key: 'facil',
    label: 'Fácil',
    sub: '4×4',
    size: 4,
    minClues: 12,
    maxClues: 13,
    givensMin: 1,
    givensMax: 2,
  },
  medio: {
    key: 'medio',
    label: 'Medio',
    sub: '5×5',
    size: 5,
    minClues: 13,
    maxClues: 15,
    givensMin: 0,
    givensMax: 1,
  },
  dificil: {
    key: 'dificil',
    label: 'Difícil',
    sub: '6×6',
    size: 6,
    minClues: 12,
    maxClues: 14,
    givensMin: 0,
    givensMax: 0,
  },
  experto: {
    key: 'experto',
    label: 'Experto',
    sub: '7×7',
    size: 7,
    minClues: 11,
    maxClues: 13,
    givensMin: 0,
    givensMax: 0,
  },
};

export interface SkyscrapersClues {
  top: number[];
  bottom: number[];
  left: number[];
  right: number[];
}

export interface SkyscrapersPuzzle {
  size: number;
  clues: SkyscrapersClues;
  givens: number[];
  solution: number[];
}

export type ClueSide = 'top' | 'bottom' | 'left' | 'right';
/** 0 = neutral/pending, 1 = satisfied, 2 = violated */
export type ClueStatus = 0 | 1 | 2;

export interface SkyscrapersEval {
  conflicts: Uint8Array;
  clueStatus: Record<ClueSide, ClueStatus[]>;
  filledCount: number;
  totalCells: number;
  satisfiedClues: number;
  totalClues: number;
  solved: boolean;
}

export interface SkyscrapersHint {
  index: number;
  value: number;
  type: 'fix' | 'place';
  reason: string;
}

// ---------------------------------------------------------------------------
// Bit utilities
// ---------------------------------------------------------------------------

function popcount(x: number): number {
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  x = (x + (x >>> 4)) & 0x0f0f0f0f;
  return (Math.imul(x, 0x01010101) >>> 24);
}

/** Returns 1-based lowest set bit for nonzero mask. */
function minVal(mask: number): number {
  return 32 - Math.clz32(mask & -mask);
}

/** Returns 1-based highest set bit for nonzero mask. */
function maxVal(mask: number): number {
  return 32 - Math.clz32(mask);
}

function countVisibleArray(line: ArrayLike<number>, n: number, reverse: boolean): number {
  let max = 0;
  let vis = 0;
  if (!reverse) {
    for (let i = 0; i < n; i++) {
      const v = line[i];
      if (v > max) {
        max = v;
        vis++;
      }
    }
  } else {
    for (let i = n - 1; i >= 0; i--) {
      const v = line[i];
      if (v > max) {
        max = v;
        vis++;
      }
    }
  }
  return vis;
}

export function computeAllClues(solution: ArrayLike<number>, n: number): SkyscrapersClues {
  const top = new Array<number>(n);
  const bottom = new Array<number>(n);
  const left = new Array<number>(n);
  const right = new Array<number>(n);
  const col = new Uint8Array(n);

  for (let r = 0; r < n; r++) {
    const rowOff = r * n;
    let maxL = 0;
    let visL = 0;
    let maxR = 0;
    let visR = 0;
    for (let c = 0; c < n; c++) {
      const vl = solution[rowOff + c];
      if (vl > maxL) { maxL = vl; visL++; }
      const vr = solution[rowOff + n - 1 - c];
      if (vr > maxR) { maxR = vr; visR++; }
    }
    left[r] = visL;
    right[r] = visR;
  }

  for (let c = 0; c < n; c++) {
    for (let r = 0; r < n; r++) col[r] = solution[r * n + c];
    top[c] = countVisibleArray(col, n, false);
    bottom[c] = countVisibleArray(col, n, true);
  }

  return { top, bottom, left, right };
}

// ---------------------------------------------------------------------------
// Permutation tables for N <= 6 (24 / 120 / 720)
// ---------------------------------------------------------------------------

interface PermTable {
  n: number;
  count: number;
  words: number;
  perms: Uint8Array; // count * n (values 1..n)
  byPair: Uint32Array[][]; // [left][right] bitset (0 = wildcard)
  cellValMask: Uint32Array[][]; // [pos][val-1] bitset of perms with perm[pos] === val
  allOnes: Uint32Array;
}

const permTableCache = new Map<number, PermTable>();

function getPermTable(n: number): PermTable {
  const cached = permTableCache.get(n);
  if (cached) return cached;

  let fact = 1;
  for (let i = 2; i <= n; i++) fact *= i;
  const words = Math.ceil(fact / 32);
  const perms = new Uint8Array(fact * n);
  const cellValMask: Uint32Array[][] = Array.from({ length: n }, () =>
    Array.from({ length: n }, () => new Uint32Array(words))
  );
  const byPair: Uint32Array[][] = Array.from({ length: n + 1 }, () =>
    Array.from({ length: n + 1 }, () => new Uint32Array(words))
  );
  const allOnes = new Uint32Array(words);

  const cur = new Uint8Array(n);
  const used = new Uint8Array(n + 1);
  let idx = 0;

  function gen(pos: number): void {
    if (pos === n) {
      const off = idx * n;
      const w = idx >>> 5;
      const b = 1 << (idx & 31);
      allOnes[w] |= b;
      for (let i = 0; i < n; i++) {
        const v = cur[i];
        perms[off + i] = v;
        cellValMask[i][v - 1][w] |= b;
      }
      const lv = countVisibleArray(cur, n, false);
      const rv = countVisibleArray(cur, n, true);
      byPair[lv][rv][w] |= b;
      byPair[lv][0][w] |= b;
      byPair[0][rv][w] |= b;
      byPair[0][0][w] |= b;
      idx++;
      return;
    }
    for (let v = 1; v <= n; v++) {
      if (!used[v]) {
        used[v] = 1;
        cur[pos] = v;
        gen(pos + 1);
        used[v] = 0;
      }
    }
  }
  gen(0);

  const table: PermTable = { n, count: fact, words, perms, byPair, cellValMask, allOnes };
  permTableCache.set(n, table);
  return table;
}

// ---------------------------------------------------------------------------
// Sound visibility bounds for any partial line (used by N=7 solver & evaluator)
// ---------------------------------------------------------------------------

/**
 * Computes sound [minVis, maxVis] bounds for a line in viewing order (0 -> n-1).
 * Precondition: filled values in line are distinct, and cand[k] lists allowed
 * heights (bit v-1 for height v). Returns null if contradictory.
 */
function lineVisBounds(
  line: ArrayLike<number>,
  cand: ArrayLike<number>,
  n: number,
  fullMask: number
): [number, number] | null {
  const bitN = 1 << (n - 1);
  let usedMask = 0;
  let posN = -1;
  let earliestN = -1;

  for (let k = 0; k < n; k++) {
    const m = cand[k];
    if (m === 0) return null;
    const v = line[k];
    if (v > 0) {
      usedMask |= 1 << (v - 1);
      if (v === n) posN = k;
    }
    if (earliestN === -1 && (m & bitN) !== 0) earliestN = k;
  }
  if (earliestN === -1) return null;

  const remMask = fullMask & ~usedMask;

  // Exact prefix up to first empty cell
  let prefixMax = 0;
  let prefixVis = 0;
  let firstEmpty = n;
  for (let k = 0; k < n; k++) {
    const v = line[k];
    if (v === 0) { firstEmpty = k; break; }
    if (v > prefixMax) { prefixMax = v; prefixVis++; }
  }
  if (firstEmpty === n || prefixMax === n) {
    return [prefixVis, prefixVis];
  }

  // Sound minimum visibility
  let minVis = 0;
  let maxBefore = 0;
  if (posN !== -1) {
    for (let k = 0; k <= posN; k++) {
      const m = cand[k];
      const lo = minVal(m);
      const hi = maxVal(m);
      if (k === 0 || lo > maxBefore) minVis++;
      if (hi > maxBefore) maxBefore = hi;
    }
  } else {
    for (let k = 0; k < earliestN; k++) {
      const m = cand[k];
      const lo = minVal(m);
      const hi = maxVal(m);
      if (k === 0 || lo > maxBefore) minVis++;
      if (hi > maxBefore) maxBefore = hi;
    }
    minVis += 1; // N must sit somewhere >= earliestN and is always visible
  }

  // Sound maximum visibility
  const endK = posN !== -1 ? posN : n - 1;
  let curMinMax = prefixMax;
  let filledBeats = 0;
  let emptyBeats = 0;
  let availTallerMask = 0;
  for (let k = firstEmpty; k <= endK; k++) {
    const v = line[k];
    if (v > 0) {
      if (v > curMinMax) {
        filledBeats++;
        curMinMax = v;
      }
    } else {
      const taller = (cand[k] & remMask) & ~((1 << curMinMax) - 1);
      if (taller !== 0) {
        emptyBeats++;
        availTallerMask |= taller;
      }
    }
  }
  const maxVis = prefixVis + filledBeats + Math.min(emptyBeats, popcount(availTallerMask));
  if (minVis > maxVis) return null;
  return [minVis, maxVis];
}

// ---------------------------------------------------------------------------
// Solver for N <= 6: permutation bitsets per row/col, fixed-point intersection + MRV
// ---------------------------------------------------------------------------

function solvePermCount(
  n: number,
  clues: SkyscrapersClues,
  initial: ArrayLike<number>,
  maxSolutions: number,
  nodeLimit: number
): { count: number; nodes: number; propagatedCands?: Int32Array; solution?: number[] } {
  const table = getPermTable(n);
  const W = table.words;
  const fullMask = (1 << n) - 1;
  const nn = n * n;

  const rowBits = new Uint32Array(n * W);
  const colBits = new Uint32Array(n * W);
  const cand = new Int32Array(nn);
  for (let i = 0; i < nn; i++) {
    const v = initial[i];
    cand[i] = v > 0 ? (1 << (v - 1)) : fullMask;
  }

  for (let r = 0; r < n; r++) {
    const src = table.byPair[clues.left[r]][clues.right[r]];
    rowBits.set(src, r * W);
  }
  for (let c = 0; c < n; c++) {
    const src = table.byPair[clues.top[c]][clues.bottom[c]];
    colBits.set(src, c * W);
  }

  const tmpMask = new Uint32Array(W);
  const cellValMask = table.cellValMask;

  function propagate(rBits: Uint32Array, cBits: Uint32Array, cands: Int32Array): boolean {
    let changed = true;
    while (changed) {
      changed = false;

      // Filter rows by cell candidates, then tighten cell candidates by surviving row perms
      for (let r = 0; r < n; r++) {
        const rOff = r * W;
        const rowCellOff = r * n;
        for (let c = 0; c < n; c++) {
          const m = cands[rowCellOff + c];
          if (m === 0) return false;
          if (m === fullMask) continue;
          // build union mask of allowed perms for cell (r,c)
          tmpMask.fill(0);
          let bits = m;
          while (bits !== 0) {
            const lsb = bits & -bits;
            const vi = 31 - Math.clz32(lsb);
            const pm = cellValMask[c][vi];
            for (let w = 0; w < W; w++) tmpMask[w] |= pm[w];
            bits ^= lsb;
          }
          for (let w = 0; w < W; w++) rBits[rOff + w] &= tmpMask[w];
        }
        let any = 0;
        for (let w = 0; w < W; w++) any |= rBits[rOff + w];
        if (any === 0) return false;

        for (let c = 0; c < n; c++) {
          const prev = cands[rowCellOff + c];
          if ((prev & (prev - 1)) === 0) continue; // singleton already verified above
          let next = 0;
          let bits = prev;
          while (bits !== 0) {
            const lsb = bits & -bits;
            const vi = 31 - Math.clz32(lsb);
            const pm = cellValMask[c][vi];
            for (let w = 0; w < W; w++) {
              if ((rBits[rOff + w] & pm[w]) !== 0) {
                next |= lsb;
                break;
              }
            }
            bits ^= lsb;
          }
          if (next === 0) return false;
          if (next !== prev) {
            cands[rowCellOff + c] = next;
            changed = true;
          }
        }
      }

      // Filter cols by cell candidates, then tighten cell candidates by surviving col perms
      for (let c = 0; c < n; c++) {
        const cOff = c * W;
        for (let r = 0; r < n; r++) {
          const m = cands[r * n + c];
          if (m === 0) return false;
          if (m === fullMask) continue;
          tmpMask.fill(0);
          let bits = m;
          while (bits !== 0) {
            const lsb = bits & -bits;
            const vi = 31 - Math.clz32(lsb);
            const pm = cellValMask[r][vi];
            for (let w = 0; w < W; w++) tmpMask[w] |= pm[w];
            bits ^= lsb;
          }
          for (let w = 0; w < W; w++) cBits[cOff + w] &= tmpMask[w];
        }
        let any = 0;
        for (let w = 0; w < W; w++) any |= cBits[cOff + w];
        if (any === 0) return false;

        for (let r = 0; r < n; r++) {
          const idx = r * n + c;
          const prev = cands[idx];
          if ((prev & (prev - 1)) === 0) continue;
          let next = 0;
          let bits = prev;
          while (bits !== 0) {
            const lsb = bits & -bits;
            const vi = 31 - Math.clz32(lsb);
            const pm = cellValMask[r][vi];
            for (let w = 0; w < W; w++) {
              if ((cBits[cOff + w] & pm[w]) !== 0) {
                next |= lsb;
                break;
              }
            }
            bits ^= lsb;
          }
          if (next === 0) return false;
          if (next !== prev) {
            cands[idx] = next;
            changed = true;
          }
        }
      }
    }
    return true;
  }

  const ok = propagate(rowBits, colBits, cand);
  if (!ok) return { count: 0, nodes: 1 };
  if (maxSolutions === 0) {
    return { count: 0, nodes: 1, propagatedCands: cand };
  }

  let solutions = 0;
  let nodes = 0;
  let aborted = false;
  let firstSol: number[] | undefined;

  function dfs(rBits: Uint32Array, cBits: Uint32Array, cands: Int32Array): void {
    if (solutions >= maxSolutions || aborted) return;
    nodes++;
    if (nodes > nodeLimit) { aborted = true; return; }

    let bestIdx = -1;
    let bestCount = n + 1;
    for (let i = 0; i < nn; i++) {
      const m = cands[i];
      const cnt = popcount(m);
      if (cnt === 0) return;
      if (cnt > 1 && cnt < bestCount) {
        bestCount = cnt;
        bestIdx = i;
        if (cnt === 2) break;
      }
    }

    if (bestIdx === -1) {
      solutions++;
      if (!firstSol) {
        firstSol = new Array<number>(nn);
        for (let i = 0; i < nn; i++) firstSol[i] = minVal(cands[i]);
      }
      return;
    }

    let bits = cands[bestIdx];
    while (bits !== 0) {
      const lsb = bits & -bits;
      bits ^= lsb;
      const nextR = rBits.slice();
      const nextC = cBits.slice();
      const nextCands = cands.slice();
      nextCands[bestIdx] = lsb;
      if (propagate(nextR, nextC, nextCands)) {
        dfs(nextR, nextC, nextCands);
        if (solutions >= maxSolutions || aborted) return;
      }
    }
  }

  dfs(rowBits, colBits, cand);
  if (aborted) return { count: -1, nodes };
  return { count: solutions, nodes, solution: firstSol };
}

// ---------------------------------------------------------------------------
// Solver for N = 7: bitmask propagation + visibility bounds + exact partial line
// ---------------------------------------------------------------------------

function applyDistanceCluePrune(
  cand: Int32Array,
  n: number,
  clue: number,
  getIdx: (k: number) => number
): boolean {
  if (clue === 0) return true;
  if (clue === 1) {
    const idx = getIdx(0);
    const bitN = 1 << (n - 1);
    if ((cand[idx] & bitN) === 0) return false;
    cand[idx] = bitN;
    return true;
  }
  if (clue === n) {
    for (let k = 0; k < n; k++) {
      const idx = getIdx(k);
      const b = 1 << k;
      if ((cand[idx] & b) === 0) return false;
      cand[idx] = b;
    }
    return true;
  }
  for (let k = 0; k < n; k++) {
    const maxH = n - clue + 1 + k;
    if (maxH >= n) break;
    const allow = (1 << maxH) - 1;
    const idx = getIdx(k);
    const next = cand[idx] & allow;
    if (next === 0) return false;
    cand[idx] = next;
  }
  return true;
}

/**
 * Exact constraint tightening for a single line when empty count is small (<= 5).
 * Enumerates valid completions matching current candidates and both edge clues.
 */
function tightenSmallLine(
  lineCands: Int32Array,
  n: number,
  leftClue: number,
  rightClue: number,
  unionOut: Int32Array,
  emptyPos: Int32Array,
  assign: Int32Array
): boolean {
  let emptyCount = 0;
  let usedMask = 0;
  for (let k = 0; k < n; k++) {
    const m = lineCands[k];
    if (m === 0) return false;
    if ((m & (m - 1)) === 0) {
      if ((usedMask & m) !== 0) return false;
      usedMask |= m;
      assign[k] = minVal(m);
    } else {
      assign[k] = 0;
      emptyPos[emptyCount++] = k;
    }
  }
  if (emptyCount === 0) {
    if (leftClue > 0 && countVisibleArray(assign, n, false) !== leftClue) return false;
    if (rightClue > 0 && countVisibleArray(assign, n, true) !== rightClue) return false;
    for (let k = 0; k < n; k++) unionOut[k] = lineCands[k];
    return true;
  }
  if (emptyCount > 5) return true; // skip exact enumeration; use bounds instead

  // Sort empty positions by fewest candidates for faster pruning
  for (let i = 1; i < emptyCount; i++) {
    const p = emptyPos[i];
    const pc = popcount(lineCands[p]);
    let j = i - 1;
    while (j >= 0 && popcount(lineCands[emptyPos[j]]) > pc) {
      emptyPos[j + 1] = emptyPos[j];
      j--;
    }
    emptyPos[j + 1] = p;
  }

  for (let k = 0; k < n; k++) {
    unionOut[k] = assign[k] > 0 ? (1 << (assign[k] - 1)) : 0;
  }
  let foundAny = false;

  function rec(depth: number, used: number): void {
    if (depth === emptyCount) {
      if (leftClue > 0 && countVisibleArray(assign, n, false) !== leftClue) return;
      if (rightClue > 0 && countVisibleArray(assign, n, true) !== rightClue) return;
      foundAny = true;
      for (let i = 0; i < emptyCount; i++) {
        const p = emptyPos[i];
        unionOut[p] |= 1 << (assign[p] - 1);
      }
      return;
    }
    const p = emptyPos[depth];
    let avail = lineCands[p] & ~used;
    while (avail !== 0) {
      const lsb = avail & -avail;
      avail ^= lsb;
      const v = 32 - Math.clz32(lsb);
      assign[p] = v;
      rec(depth + 1, used | lsb);
    }
    assign[p] = 0;
  }

  rec(0, usedMask);
  return foundAny;
}

function solveBoundCount(
  n: number,
  clues: SkyscrapersClues,
  initial: ArrayLike<number>,
  maxSolutions: number,
  nodeLimit: number
): { count: number; nodes: number; propagatedCands?: Int32Array; solution?: number[] } {
  const fullMask = (1 << n) - 1;
  const nn = n * n;
  const cand = new Int32Array(nn);
  for (let i = 0; i < nn; i++) {
    const v = initial[i];
    cand[i] = v > 0 ? (1 << (v - 1)) : fullMask;
  }

  // Initial static distance pruning from all visible clues
  for (let r = 0; r < n; r++) {
    if (!applyDistanceCluePrune(cand, n, clues.left[r], (k) => r * n + k)) return { count: 0, nodes: 1 };
    if (!applyDistanceCluePrune(cand, n, clues.right[r], (k) => r * n + (n - 1 - k))) return { count: 0, nodes: 1 };
  }
  for (let c = 0; c < n; c++) {
    if (!applyDistanceCluePrune(cand, n, clues.top[c], (k) => k * n + c)) return { count: 0, nodes: 1 };
    if (!applyDistanceCluePrune(cand, n, clues.bottom[c], (k) => (n - 1 - k) * n + c)) return { count: 0, nodes: 1 };
  }

  const lineVals = new Int32Array(n);
  const lineCand = new Int32Array(n);
  const revVals = new Int32Array(n);
  const revCand = new Int32Array(n);
  const unionOut = new Int32Array(n);
  const emptyPos = new Int32Array(n);
  const assignTmp = new Int32Array(n);

  function checkLine(
    cands: Int32Array,
    clueA: number,
    clueB: number,
    getIdx: (k: number) => number
  ): -1 | 0 | 1 {
    if (clueA === 0 && clueB === 0) return 0;
    let emptyCnt = 0;
    let usedMask = 0;
    for (let k = 0; k < n; k++) {
      const m = cands[getIdx(k)];
      if (m === 0) return -1;
      lineCand[k] = m;
      if ((m & (m - 1)) === 0) {
        if ((usedMask & m) !== 0) return -1;
        usedMask |= m;
        lineVals[k] = minVal(m);
      } else {
        lineVals[k] = 0;
        emptyCnt++;
      }
    }

    if (emptyCnt === 0) {
      if (clueA > 0 && countVisibleArray(lineVals, n, false) !== clueA) return -1;
      if (clueB > 0 && countVisibleArray(lineVals, n, true) !== clueB) return -1;
      return 0;
    }

    if (clueA > 0) {
      const b = lineVisBounds(lineVals, lineCand, n, fullMask);
      if (!b || clueA < b[0] || clueA > b[1]) return -1;
    }
    if (clueB > 0) {
      for (let k = 0; k < n; k++) {
        revVals[k] = lineVals[n - 1 - k];
        revCand[k] = lineCand[n - 1 - k];
      }
      const b = lineVisBounds(revVals, revCand, n, fullMask);
      if (!b || clueB < b[0] || clueB > b[1]) return -1;
    }

    // Clue 2 tightening: if N is fixed at p >= 1, line[0] must be >= p;
    // if line[0] is fixed to h, N must be at index <= h and all cells between 0 and N < h.
    let lineChanged = false;
    if (clueA === 2) {
      const bitN = 1 << (n - 1);
      let posN = -1;
      for (let k = 0; k < n; k++) {
        if (lineVals[k] === n) { posN = k; break; }
      }
      if (posN >= 1) {
        const minFirst = posN;
        const allowedFirst = fullMask & ~((1 << (minFirst - 1)) - 1);
        lineCand[0] &= allowedFirst;
        if (lineCand[0] === 0) return -1;
        if (lineVals[0] > 0) {
          const cap = (1 << (lineVals[0] - 1)) - 1;
          for (let k = 1; k < posN; k++) {
            lineCand[k] &= cap;
            if (lineCand[k] === 0) return -1;
          }
        }
      } else if (lineVals[0] > 0) {
        const h = lineVals[0];
        for (let k = h + 1; k < n; k++) {
          lineCand[k] &= ~bitN;
          if (lineCand[k] === 0) return -1;
        }
      }
    }
    if (clueB === 2) {
      const bitN = 1 << (n - 1);
      let posN = -1;
      for (let k = 0; k < n; k++) {
        if (lineVals[n - 1 - k] === n) { posN = k; break; }
      }
      if (posN >= 1) {
        const minFirst = posN;
        const allowedFirst = fullMask & ~((1 << (minFirst - 1)) - 1);
        lineCand[n - 1] &= allowedFirst;
        if (lineCand[n - 1] === 0) return -1;
        if (lineVals[n - 1] > 0) {
          const cap = (1 << (lineVals[n - 1] - 1)) - 1;
          for (let k = 1; k < posN; k++) {
            lineCand[n - 1 - k] &= cap;
            if (lineCand[n - 1 - k] === 0) return -1;
          }
        }
      } else if (lineVals[n - 1] > 0) {
        const h = lineVals[n - 1];
        for (let k = h + 1; k < n; k++) {
          lineCand[n - 1 - k] &= ~bitN;
          if (lineCand[n - 1 - k] === 0) return -1;
        }
      }
    }

    for (let k = 0; k < n; k++) {
      const idx = getIdx(k);
      if (lineCand[k] !== cands[idx]) {
        cands[idx] = lineCand[k];
        lineChanged = true;
      }
    }

    if (emptyCnt <= 5) {
      if (!tightenSmallLine(lineCand, n, clueA, clueB, unionOut, emptyPos, assignTmp)) {
        return -1;
      }
      for (let k = 0; k < n; k++) {
        const idx = getIdx(k);
        const next = cands[idx] & unionOut[k];
        if (next === 0) return -1;
        if (next !== cands[idx]) {
          cands[idx] = next;
          lineChanged = true;
        }
      }
    }
    return lineChanged ? 1 : 0;
  }

  function propagate(cands: Int32Array): boolean {
    let changed = true;
    while (changed) {
      changed = false;

      // Naked singles elimination
      for (let i = 0; i < nn; i++) {
        const m = cands[i];
        if (m === 0) return false;
        if ((m & (m - 1)) === 0) {
          const r = (i / n) | 0;
          const c = i - r * n;
          const rowOff = r * n;
          for (let k = 0; k < n; k++) {
            if (k !== c) {
              const idx = rowOff + k;
              const prev = cands[idx];
              const next = prev & ~m;
              if (next === 0) return false;
              if (next !== prev) { cands[idx] = next; changed = true; }
            }
            if (k !== r) {
              const idx = k * n + c;
              const prev = cands[idx];
              const next = prev & ~m;
              if (next === 0) return false;
              if (next !== prev) { cands[idx] = next; changed = true; }
            }
          }
        }
      }

      // Hidden singles in rows
      for (let r = 0; r < n; r++) {
        const rowOff = r * n;
        for (let vi = 0; vi < n; vi++) {
          const bit = 1 << vi;
          let count = 0;
          let where = -1;
          for (let c = 0; c < n; c++) {
            if ((cands[rowOff + c] & bit) !== 0) {
              count++;
              where = rowOff + c;
              if (count > 1) break;
            }
          }
          if (count === 0) return false;
          if (count === 1 && cands[where] !== bit) {
            cands[where] = bit;
            changed = true;
          }
        }
      }

      // Hidden singles in cols
      for (let c = 0; c < n; c++) {
        for (let vi = 0; vi < n; vi++) {
          const bit = 1 << vi;
          let count = 0;
          let where = -1;
          for (let r = 0; r < n; r++) {
            const idx = r * n + c;
            if ((cands[idx] & bit) !== 0) {
              count++;
              where = idx;
              if (count > 1) break;
            }
          }
          if (count === 0) return false;
          if (count === 1 && cands[where] !== bit) {
            cands[where] = bit;
            changed = true;
          }
        }
      }

      // Clue bounds & small-line exact filtering
      for (let r = 0; r < n; r++) {
        const rowOff = r * n;
        const st = checkLine(cands, clues.left[r], clues.right[r], (k) => rowOff + k);
        if (st === -1) return false;
        if (st === 1) changed = true;
      }
      for (let c = 0; c < n; c++) {
        const st = checkLine(cands, clues.top[c], clues.bottom[c], (k) => k * n + c);
        if (st === -1) return false;
        if (st === 1) changed = true;
      }
    }
    return true;
  }

  // Track exact clue counts per row/col for MRV tie-breaking
  const rowClueWeight = new Uint8Array(n);
  const colClueWeight = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    rowClueWeight[i] = (clues.left[i] > 0 ? 1 : 0) + (clues.right[i] > 0 ? 1 : 0);
    colClueWeight[i] = (clues.top[i] > 0 ? 1 : 0) + (clues.bottom[i] > 0 ? 1 : 0);
  }

  if (!propagate(cand)) return { count: 0, nodes: 1 };
  if (maxSolutions === 0) {
    return { count: 0, nodes: 1, propagatedCands: cand };
  }

  let solutions = 0;
  let nodes = 0;
  let aborted = false;
  let firstSol: number[] | undefined;

  function dfs(cands: Int32Array): void {
    if (solutions >= maxSolutions || aborted) return;
    nodes++;
    if (nodes > nodeLimit) { aborted = true; return; }

    let bestIdx = -1;
    let bestCount = n + 1;
    let bestWeight = -1;

    for (let i = 0; i < nn; i++) {
      const m = cands[i];
      const cnt = popcount(m);
      if (cnt === 0) return;
      if (cnt > 1) {
        const r = (i / n) | 0;
        const c = i - r * n;
        const w = rowClueWeight[r] + colClueWeight[c];
        if (cnt < bestCount || (cnt === bestCount && w > bestWeight)) {
          bestCount = cnt;
          bestWeight = w;
          bestIdx = i;
        }
      }
    }

    if (bestIdx === -1) {
      solutions++;
      if (!firstSol) {
        firstSol = new Array<number>(nn);
        for (let i = 0; i < nn; i++) firstSol[i] = minVal(cands[i]);
      }
      return;
    }

    let bits = cands[bestIdx];
    while (bits !== 0) {
      const lsb = bits & -bits;
      bits ^= lsb;
      const next = cands.slice();
      next[bestIdx] = lsb;
      if (propagate(next)) {
        dfs(next);
        if (solutions >= maxSolutions || aborted) return;
      }
    }
  }

  dfs(cand);
  if (aborted) return { count: -1, nodes };
  return { count: solutions, nodes, solution: firstSol };
}

/**
 * Counts solutions up to `maxSolutions` (typically 2).
 * Returns -1 if `nodeLimit` was exceeded before finishing.
 */
export function countSolutions(
  size: number,
  clues: SkyscrapersClues,
  givens: ArrayLike<number>,
  maxSolutions = 2,
  nodeLimit = size <= 6 ? 15000 : 12000
): number {
  if (size <= 6) {
    return solvePermCount(size, clues, givens, maxSolutions, nodeLimit).count;
  }
  return solveBoundCount(size, clues, givens, maxSolutions, nodeLimit).count;
}

// ---------------------------------------------------------------------------
// Seeded Latin square generator
// ---------------------------------------------------------------------------

function generateLatinSquare(n: number, rng: () => number, peakBias = 0): number[] {
  const fullMask = (1 << n) - 1;
  const grid = new Array<number>(n * n).fill(0);
  const rowUsed = new Int32Array(n);
  const colUsed = new Int32Array(n);

  function shuffleDigits(arr: number[]): void {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
  }

  if (peakBias <= 0) {
    const firstRow = Array.from({ length: n }, (_, i) => i + 1);
    shuffleDigits(firstRow);
    for (let c = 0; c < n; c++) {
      const v = firstRow[c];
      grid[c] = v;
      rowUsed[0] |= 1 << (v - 1);
      colUsed[c] |= 1 << (v - 1);
    }

    const fillUniform = (pos: number): boolean => {
      if (pos === n * n) return true;
      const r = (pos / n) | 0;
      const c = pos - r * n;
      let avail = fullMask & ~(rowUsed[r] | colUsed[c]);
      if (avail === 0) return false;
      const opts: number[] = [];
      while (avail !== 0) {
        const lsb = avail & -avail;
        avail ^= lsb;
        opts.push(32 - Math.clz32(lsb));
      }
      shuffleDigits(opts);
      for (let i = 0; i < opts.length; i++) {
        const v = opts[i];
        const bit = 1 << (v - 1);
        grid[pos] = v;
        rowUsed[r] |= bit;
        colUsed[c] |= bit;
        if (fillUniform(pos + 1)) return true;
        rowUsed[r] ^= bit;
        colUsed[c] ^= bit;
        grid[pos] = 0;
      }
      return false;
    };

    fillUniform(n);
    return grid;
  }

  // Soft radial skyline peak bias: avoids hidden interior 2x2 swaps on 6x6/7x7
  // while keeping puzzles organic across all quadrants.
  const pr = 1 + rng() * Math.max(0, n - 3);
  const pc = 1 + rng() * Math.max(0, n - 3);
  const maxD = Math.max(pr, n - 1 - pr, pc, n - 1 - pc, 1);

  const fillBiased = (pos: number): boolean => {
    if (pos === n * n) return true;
    const r = (pos / n) | 0;
    const c = pos - r * n;
    let avail = fullMask & ~(rowUsed[r] | colUsed[c]);
    if (avail === 0) return false;
    const dist = Math.hypot(r - pr, c - pc) / maxD;
    const target = 1 + (1 - dist) * (n - 1);
    const scored: Array<{ v: number; s: number }> = [];
    while (avail !== 0) {
      const lsb = avail & -avail;
      avail ^= lsb;
      const v = 32 - Math.clz32(lsb);
      scored.push({ v, s: Math.abs(v - target) * peakBias + rng() * n });
    }
    scored.sort((a, b) => a.s - b.s);
    for (let i = 0; i < scored.length; i++) {
      const v = scored[i].v;
      const bit = 1 << (v - 1);
      grid[pos] = v;
      rowUsed[r] |= bit;
      colUsed[c] |= bit;
      if (fillBiased(pos + 1)) return true;
      rowUsed[r] ^= bit;
      colUsed[c] ^= bit;
      grid[pos] = 0;
    }
    return false;
  };

  fillBiased(0);
  return grid;
}

function countVisibleClues(clues: SkyscrapersClues): number {
  let total = 0;
  for (const v of clues.top) if (v > 0) total++;
  for (const v of clues.bottom) if (v > 0) total++;
  for (const v of clues.left) if (v > 0) total++;
  for (const v of clues.right) if (v > 0) total++;
  return total;
}

function cloneClues(clues: SkyscrapersClues): SkyscrapersClues {
  return {
    top: clues.top.slice(),
    bottom: clues.bottom.slice(),
    left: clues.left.slice(),
    right: clues.right.slice(),
  };
}

function shuffleArray<T>(arr: T[], rng: () => number): void {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
}

export function generateSkyscrapersPuzzle(seed: number, diff: DifficultyKey): SkyscrapersPuzzle {
  const cfg = DIFFICULTIES[diff];
  const n = cfg.size;
  const nn = n * n;
  const rng = mulberry32(seed);
  const fullNodeLimit = n <= 6 ? 15000 : 1800;
  const stripNodeLimit = n <= 6 ? 12000 : 750;
  const maxAttempts = 80;

  let bestPuzzle: SkyscrapersPuzzle | null = null;
  let bestClueCount = Infinity;
  let uniqueCandidates = 0;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    let peakBias = 0;
    if (n === 6) {
      peakBias = attempt < 6 ? 0 : attempt < 30 ? 1.8 : 2.5;
    } else if (n === 7) {
      peakBias = attempt < 20 ? 2.1 : 2.6;
    }

    const solution = generateLatinSquare(n, rng, peakBias);
    const clues = computeAllClues(solution, n);

    const givens = new Array<number>(nn).fill(0);
    const givenCount =
      cfg.givensMin === cfg.givensMax
        ? cfg.givensMin
        : cfg.givensMin + Math.floor(rng() * (cfg.givensMax - cfg.givensMin + 1));
    if (givenCount > 0) {
      const cells = Array.from({ length: nn }, (_, i) => i);
      shuffleArray(cells, rng);
      for (let i = 0; i < givenCount; i++) {
        givens[cells[i]] = solution[cells[i]];
      }
    }

    // Fast reject: full clue set must itself admit a unique solution
    if (countSolutions(n, clues, givens, 2, fullNodeLimit) !== 1) {
      continue;
    }

    const targetClues =
      cfg.minClues + Math.floor(rng() * (cfg.maxClues - cfg.minClues + 1));

    const order: Array<{ side: ClueSide; idx: number }> = [];
    const sides: ClueSide[] = ['top', 'bottom', 'left', 'right'];
    for (const side of sides) {
      for (let i = 0; i < n; i++) order.push({ side, idx: i });
    }
    shuffleArray(order, rng);

    let visible = n * 4;
    let timeouts = 0;
    for (let i = 0; i < order.length; i++) {
      if (visible <= targetClues) break;
      const { side, idx } = order[i];
      const saved = clues[side][idx];
      clues[side][idx] = 0;
      const solCount = countSolutions(n, clues, givens, 2, stripNodeLimit);
      if (solCount === 1) {
        visible--;
      } else {
        clues[side][idx] = saved;
        if (solCount === -1) {
          timeouts++;
          if (n === 7 && timeouts >= 4) break;
        }
      }
    }

    uniqueCandidates++;
    const candidate: SkyscrapersPuzzle = {
      size: n,
      clues: cloneClues(clues),
      givens: givens.slice(),
      solution,
    };

    if (visible >= cfg.minClues && visible <= cfg.maxClues) {
      return candidate;
    }

    if (visible < bestClueCount) {
      bestClueCount = visible;
      bestPuzzle = candidate;
    }

    if (bestPuzzle && ((bestClueCount <= cfg.maxClues + 1 && uniqueCandidates >= 2) || uniqueCandidates >= 4)) {
      return bestPuzzle;
    }
  }

  if (bestPuzzle) return bestPuzzle;

  // Ultra-rare safety loop: keep searching with strong skyline bias until proven unique
  for (let extra = 0; extra < 200; extra++) {
    const solution = generateLatinSquare(n, rng, n >= 6 ? 2.8 : 0);
    const clues = computeAllClues(solution, n);
    const givens = new Array<number>(nn).fill(0);
    for (let i = 0; i < cfg.givensMin; i++) givens[i] = solution[i];
    if (countSolutions(n, clues, givens, 2, n <= 6 ? 20000 : 12000) === 1) {
      return { size: n, clues, givens, solution };
    }
  }

  throw new Error(`No unique ${n}x${n} Skyscrapers puzzle found for seed ${seed}`);
}

// ---------------------------------------------------------------------------
// Live evaluation
// ---------------------------------------------------------------------------

export function evaluateSkyscrapers(
  puzzle: SkyscrapersPuzzle,
  board: ArrayLike<number>
): SkyscrapersEval {
  const n = puzzle.size;
  const nn = n * n;
  const fullMask = (1 << n) - 1;
  const conflicts = new Uint8Array(nn);

  let filledCount = 0;
  for (let i = 0; i < nn; i++) {
    if (board[i] > 0) filledCount++;
  }

  // Row duplicates
  for (let r = 0; r < n; r++) {
    const rowOff = r * n;
    for (let c1 = 0; c1 < n; c1++) {
      const v = board[rowOff + c1];
      if (v === 0) continue;
      for (let c2 = c1 + 1; c2 < n; c2++) {
        if (board[rowOff + c2] === v) {
          conflicts[rowOff + c1] = 1;
          conflicts[rowOff + c2] = 1;
        }
      }
    }
  }

  // Col duplicates
  for (let c = 0; c < n; c++) {
    for (let r1 = 0; r1 < n; r1++) {
      const v = board[r1 * n + c];
      if (v === 0) continue;
      for (let r2 = r1 + 1; r2 < n; r2++) {
        if (board[r2 * n + c] === v) {
          conflicts[r1 * n + c] = 1;
          conflicts[r2 * n + c] = 1;
        }
      }
    }
  }

  const clueStatus: Record<ClueSide, ClueStatus[]> = {
    top: new Array<ClueStatus>(n).fill(0),
    bottom: new Array<ClueStatus>(n).fill(0),
    left: new Array<ClueStatus>(n).fill(0),
    right: new Array<ClueStatus>(n).fill(0),
  };

  let totalClues = 0;
  let satisfiedClues = 0;

  const line = new Int32Array(n);
  const cand = new Int32Array(n);

  function evalLine(clue: number, getIdx: (k: number) => number): ClueStatus {
    if (clue === 0) return 0;
    totalClues++;
    let empty = 0;
    let usedMask = 0;
    let hasDup = false;
    for (let k = 0; k < n; k++) {
      const v = board[getIdx(k)];
      line[k] = v;
      if (v === 0) {
        empty++;
      } else {
        const bit = 1 << (v - 1);
        if ((usedMask & bit) !== 0) hasDup = true;
        usedMask |= bit;
      }
    }

    if (empty === 0) {
      const vis = countVisibleArray(line, n, false);
      if (vis !== clue) return 2;
      if (!hasDup) {
        satisfiedClues++;
        return 1;
      }
      return 0;
    }

    if (!hasDup) {
      const remMask = fullMask & ~usedMask;
      for (let k = 0; k < n; k++) {
        cand[k] = line[k] > 0 ? (1 << (line[k] - 1)) : remMask;
      }
      const b = lineVisBounds(line, cand, n, fullMask);
      if (b && (clue < b[0] || clue > b[1])) {
        return 2;
      }
    }
    return 0;
  }

  for (let i = 0; i < n; i++) {
    clueStatus.top[i] = evalLine(puzzle.clues.top[i], (k) => k * n + i);
    clueStatus.bottom[i] = evalLine(puzzle.clues.bottom[i], (k) => (n - 1 - k) * n + i);
    clueStatus.left[i] = evalLine(puzzle.clues.left[i], (k) => i * n + k);
    clueStatus.right[i] = evalLine(puzzle.clues.right[i], (k) => i * n + (n - 1 - k));
  }

  let hasConflict = false;
  for (let i = 0; i < nn; i++) {
    if (conflicts[i] === 1) { hasConflict = true; break; }
  }

  const solved =
    filledCount === nn &&
    !hasConflict &&
    satisfiedClues === totalClues;

  return {
    conflicts,
    clueStatus,
    filledCount,
    totalCells: nn,
    satisfiedClues,
    totalClues,
    solved,
  };
}

// ---------------------------------------------------------------------------
// Hint generator
// ---------------------------------------------------------------------------

export function getSkyscrapersHint(
  puzzle: SkyscrapersPuzzle,
  board: ArrayLike<number>
): SkyscrapersHint | null {
  const n = puzzle.size;
  const nn = n * n;

  // 1. Flag wrong cell if any non-given filled cell disagrees with solution
  for (let i = 0; i < nn; i++) {
    if (puzzle.givens[i] > 0) continue;
    const v = board[i];
    if (v > 0 && v !== puzzle.solution[i]) {
      const r = ((i / n) | 0) + 1;
      const c = (i % n) + 1;
      return {
        index: i,
        value: puzzle.solution[i],
        type: 'fix',
        reason: `En fila ${r}, col ${c} el edificio ${v} no encaja; debería ser ${puzzle.solution[i]}.`,
      };
    }
  }

  // 2a. Forced clue 1 -> N adjacent
  const sideLabels: Record<ClueSide, string> = {
    top: 'arriba',
    bottom: 'abajo',
    left: 'a la izquierda',
    right: 'a la derecha',
  };
  const checkSideOne = (side: ClueSide, getIdx: (lineIdx: number, k: number) => number): SkyscrapersHint | null => {
    const arr = puzzle.clues[side];
    for (let i = 0; i < n; i++) {
      if (arr[i] === 1) {
        const idx = getIdx(i, 0);
        if (board[idx] === 0) {
          return {
            index: idx,
            value: n,
            type: 'place',
            reason: `La pista 1 ${sideLabels[side]} obliga a colocar el edificio más alto (${n}) justo al borde.`,
          };
        }
      }
    }
    return null;
  };
  const h1 =
    checkSideOne('top', (c, k) => k * n + c) ||
    checkSideOne('bottom', (c, k) => (n - 1 - k) * n + c) ||
    checkSideOne('left', (r, k) => r * n + k) ||
    checkSideOne('right', (r, k) => r * n + (n - 1 - k));
  if (h1) return h1;

  // 2b. Forced clue N -> 1..N ascending
  const checkSideN = (side: ClueSide, getIdx: (lineIdx: number, k: number) => number): SkyscrapersHint | null => {
    const arr = puzzle.clues[side];
    for (let i = 0; i < n; i++) {
      if (arr[i] === n) {
        for (let k = 0; k < n; k++) {
          const idx = getIdx(i, k);
          if (board[idx] === 0) {
            return {
              index: idx,
              value: k + 1,
              type: 'place',
              reason: `La pista ${n} ${sideLabels[side]} obliga a formar la escalera 1…${n}.`,
            };
          }
        }
      }
    }
    return null;
  };
  const hN =
    checkSideN('top', (c, k) => k * n + c) ||
    checkSideN('bottom', (c, k) => (n - 1 - k) * n + c) ||
    checkSideN('left', (r, k) => r * n + k) ||
    checkSideN('right', (r, k) => r * n + (n - 1 - k));
  if (hN) return hN;

  // 2c. Single missing digit in row or col
  for (let r = 0; r < n; r++) {
    let emptyIdx = -1;
    let emptyCount = 0;
    let used = 0;
    for (let c = 0; c < n; c++) {
      const idx = r * n + c;
      if (board[idx] === 0) { emptyIdx = idx; emptyCount++; }
      else used |= 1 << (board[idx] - 1);
    }
    if (emptyCount === 1) {
      const val = minVal(((1 << n) - 1) & ~used);
      if (val === puzzle.solution[emptyIdx]) {
        return {
          index: emptyIdx,
          value: val,
          type: 'place',
          reason: `Es la única altura (${val}) que falta en la fila ${r + 1}.`,
        };
      }
    }
  }
  for (let c = 0; c < n; c++) {
    let emptyIdx = -1;
    let emptyCount = 0;
    let used = 0;
    for (let r = 0; r < n; r++) {
      const idx = r * n + c;
      if (board[idx] === 0) { emptyIdx = idx; emptyCount++; }
      else used |= 1 << (board[idx] - 1);
    }
    if (emptyCount === 1) {
      const val = minVal(((1 << n) - 1) & ~used);
      if (val === puzzle.solution[emptyIdx]) {
        return {
          index: emptyIdx,
          value: val,
          type: 'place',
          reason: `Es la única altura (${val}) que falta en la columna ${c + 1}.`,
        };
      }
    }
  }

  // 2d. Single candidate from constraint propagation
  const propResult =
    n <= 6
      ? solvePermCount(n, puzzle.clues, board, 0, 1000)
      : solveBoundCount(n, puzzle.clues, board, 0, 1000);
  if (propResult.propagatedCands) {
    const pc = propResult.propagatedCands;
    for (let i = 0; i < nn; i++) {
      if (board[i] === 0 && popcount(pc[i]) === 1) {
        const val = minVal(pc[i]);
        if (val === puzzle.solution[i]) {
          const r = ((i / n) | 0) + 1;
          const c = (i % n) + 1;
          return {
            index: i,
            value: val,
            type: 'place',
            reason: `Por las pistas visibles y descartes de fila y columna, en fila ${r}, col ${c} solo cabe ${val}.`,
          };
        }
      }
    }
  }

  // 2e. Fallback: best empty cell (most clues on row/col, fewest empties)
  let bestIdx = -1;
  let bestScore = -1;
  for (let i = 0; i < nn; i++) {
    if (board[i] !== 0) continue;
    const r = (i / n) | 0;
    const c = i % n;
    let score =
      (puzzle.clues.left[r] > 0 ? 2 : 0) +
      (puzzle.clues.right[r] > 0 ? 2 : 0) +
      (puzzle.clues.top[c] > 0 ? 2 : 0) +
      (puzzle.clues.bottom[c] > 0 ? 2 : 0);
    for (let k = 0; k < n; k++) {
      if (board[r * n + k] > 0) score++;
      if (board[k * n + c] > 0) score++;
    }
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }

  if (bestIdx === -1) return null;
  const r = ((bestIdx / n) | 0) + 1;
  const c = (bestIdx % n) + 1;
  const val = puzzle.solution[bestIdx];
  return {
    index: bestIdx,
    value: val,
    type: 'place',
    reason: `Pista de avance: en fila ${r}, col ${c} va un edificio de altura ${val}.`,
  };
}

export { countVisibleClues };
