import { mulberry32 } from './rng';

export type DifficultyKey = 'facil' | 'medio' | 'dificil' | 'experto';

export interface DifficultyConfig {
  key: DifficultyKey;
  label: string;
  sub: string;
  playable: number;
  size: number;
  maxLen: number;
  minWhite: number;
  maxWhite: number;
}

export const DIFF_ORDER: DifficultyKey[] = ['facil', 'medio', 'dificil', 'experto'];

export const DIFFICULTIES: Record<DifficultyKey, DifficultyConfig> = {
  facil: {
    key: 'facil',
    label: 'Fácil',
    sub: '6×6 · 2–4',
    playable: 6,
    size: 7,
    maxLen: 4,
    minWhite: 14,
    maxWhite: 18,
  },
  medio: {
    key: 'medio',
    label: 'Medio',
    sub: '8×8 · 2–5',
    playable: 8,
    size: 9,
    maxLen: 5,
    minWhite: 26,
    maxWhite: 32,
  },
  dificil: {
    key: 'dificil',
    label: 'Difícil',
    sub: '9×9 · 2–5',
    playable: 9,
    size: 10,
    maxLen: 5,
    minWhite: 34,
    maxWhite: 44,
  },
  experto: {
    key: 'experto',
    label: 'Experto',
    sub: '9×9 · 2–6',
    playable: 9,
    size: 10,
    maxLen: 6,
    minWhite: 46,
    maxWhite: 56,
  },
};

export interface KakuroRun {
  id: number;
  dir: 'across' | 'down';
  clueIdx: number;
  sum: number;
  cells: number[];
}

export interface KakuroPuzzle {
  size: number;
  playable: number;
  isWhite: Uint8Array;
  acrossClue: Int16Array;
  downClue: Int16Array;
  acrossRunOf: Int16Array;
  downRunOf: Int16Array;
  runs: KakuroRun[];
  solution: Uint8Array;
  whiteIndices: number[];
  whiteCount: number;
  maxLen: number;
}

export interface KakuroEvaluation {
  filledCount: number;
  solvedRuns: number;
  runStatus: Uint8Array;        // 0 = neutral/partial valid, 1 = exact, 2 = conflict/impossible
  clueAcrossStatus: Uint8Array; // indexed by size*size
  clueDownStatus: Uint8Array;   // indexed by size*size
  cellDuplicate: Uint8Array;    // indexed by size*size (1 = duplicate digit in a run)
  cellConflict: Uint8Array;     // indexed by size*size (1 = filled cell inside invalid run)
  hasErrors: boolean;
  solved: boolean;
}

export interface KakuroHint {
  index: number;
  type: 'fix' | 'place';
  value: number;
  reason: string;
}

// 9-bit mask for digits 1..9: bit (d - 1) represents digit d.
const FULL_MASK = 0x1FF;

export const SUM_MASKS: number[][] = Array.from({ length: 10 }, () => new Array<number>(46).fill(0));
const COMBOS_BY_LEN_SUM: number[][][] = Array.from({ length: 10 }, () =>
  Array.from({ length: 46 }, () => [])
);

const POPCOUNT = new Uint8Array(512);
const LOWEST_DIGIT = new Uint8Array(512);

(function initSumTables(): void {
  for (let mask = 0; mask < 512; mask++) {
    let len = 0;
    let sum = 0;
    let first = 0;
    for (let d = 1; d <= 9; d++) {
      if (mask & (1 << (d - 1))) {
        len++;
        sum += d;
        if (first === 0) first = d;
      }
    }
    POPCOUNT[mask] = len;
    LOWEST_DIGIT[mask] = first;
    SUM_MASKS[len][sum] |= mask;
    COMBOS_BY_LEN_SUM[len][sum].push(mask);
  }
  // Sort each combo list lexicographically by ascending digits (e.g. 1+3+6 before 2+3+5)
  for (let len = 0; len <= 9; len++) {
    for (let sum = 0; sum <= 45; sum++) {
      const list = COMBOS_BY_LEN_SUM[len][sum];
      if (list.length > 1) {
        list.sort((a, b) => {
          const da = maskToDigits(a);
          const db = maskToDigits(b);
          for (let i = 0; i < da.length; i++) {
            if (da[i] !== db[i]) return da[i] - db[i];
          }
          return 0;
        });
      }
    }
  }
})();

export function maskToDigits(mask: number): number[] {
  const out: number[] = [];
  for (let d = 1; d <= 9; d++) {
    if (mask & (1 << (d - 1))) out.push(d);
  }
  return out;
}

export function getValidCombos(
  len: number,
  sum: number,
  excludedMask = 0,
  requiredMask = 0
): number[][] {
  if (len < 0 || len > 9 || sum < 0 || sum > 45) return [];
  const list = COMBOS_BY_LEN_SUM[len][sum];
  const result: number[][] = [];
  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    if ((m & excludedMask) !== 0) continue;
    if ((m & requiredMask) !== requiredMask) continue;
    result.push(maskToDigits(m));
  }
  return result;
}

function hasDisjointCombo(len: number, sum: number, usedMask: number): boolean {
  if (len < 0 || len > 9 || sum < 0 || sum > 45) return false;
  if (SUM_MASKS[len][sum] === 0) return false;
  if ((SUM_MASKS[len][sum] & ~usedMask) === 0 && len > 0) return false;
  const list = COMBOS_BY_LEN_SUM[len][sum];
  for (let i = 0; i < list.length; i++) {
    if ((list[i] & usedMask) === 0) return true;
  }
  return false;
}

function shuffleInPlace<T>(arr: T[], rng: () => number): void {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
}

function randInt(rng: () => number, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1));
}

// ---------------------------------------------------------------------------
// Mask generation & repair
// ---------------------------------------------------------------------------

function countWhite(mask: Uint8Array): number {
  let c = 0;
  for (let i = 0; i < mask.length; i++) c += mask[i];
  return c;
}

function isValidMask(mask: Uint8Array, p: number, maxLen: number): boolean {
  const total = countWhite(mask);
  if (total === 0) return false;
  for (let r = 0; r < p; r++) {
    let c = 0;
    while (c < p) {
      while (c < p && !mask[r * p + c]) c++;
      const start = c;
      while (c < p && mask[r * p + c]) c++;
      const len = c - start;
      if (len > 0 && (len < 2 || len > maxLen)) return false;
    }
  }
  for (let c = 0; c < p; c++) {
    let r = 0;
    while (r < p) {
      while (r < p && !mask[r * p + c]) r++;
      const start = r;
      while (r < p && mask[r * p + c]) r++;
      const len = r - start;
      if (len > 0 && (len < 2 || len > maxLen)) return false;
    }
  }
  // Connectivity check
  const n = p * p;
  const seen = new Uint8Array(n);
  const queue = new Int32Array(n);
  let startIdx = -1;
  for (let i = 0; i < n; i++) {
    if (mask[i]) { startIdx = i; break; }
  }
  let head = 0;
  let tail = 0;
  queue[tail++] = startIdx;
  seen[startIdx] = 1;
  while (head < tail) {
    const cur = queue[head++];
    const r = Math.floor(cur / p);
    const c = cur % p;
    if (c > 0 && mask[cur - 1] && !seen[cur - 1]) { seen[cur - 1] = 1; queue[tail++] = cur - 1; }
    if (c + 1 < p && mask[cur + 1] && !seen[cur + 1]) { seen[cur + 1] = 1; queue[tail++] = cur + 1; }
    if (r > 0 && mask[cur - p] && !seen[cur - p]) { seen[cur - p] = 1; queue[tail++] = cur - p; }
    if (r + 1 < p && mask[cur + p] && !seen[cur + p]) { seen[cur + p] = 1; queue[tail++] = cur + p; }
  }
  return tail === total;
}

function normalizeMaskOrigin(mask: Uint8Array, p: number): { width: number; height: number } {
  let minR = p, maxR = -1, minC = p, maxC = -1;
  for (let r = 0; r < p; r++) {
    for (let c = 0; c < p; c++) {
      if (mask[r * p + c]) {
        if (r < minR) minR = r;
        if (r > maxR) maxR = r;
        if (c < minC) minC = c;
        if (c > maxC) maxC = c;
      }
    }
  }
  if (maxR < 0) return { width: 0, height: 0 };
  if (minR > 0 || minC > 0) {
    const shifted = new Uint8Array(p * p);
    for (let r = minR; r <= maxR; r++) {
      for (let c = minC; c <= maxC; c++) {
        shifted[(r - minR) * p + (c - minC)] = mask[r * p + c];
      }
    }
    mask.set(shifted);
  }
  return { width: maxC - minC + 1, height: maxR - minR + 1 };
}

function maxRunLenOk(mask: Uint8Array, p: number, maxLen: number): boolean {
  for (let r = 0; r < p; r++) {
    let run = 0;
    for (let c = 0; c < p; c++) {
      if (mask[r * p + c]) {
        run++;
        if (run > maxLen) return false;
      } else {
        run = 0;
      }
    }
  }
  for (let c = 0; c < p; c++) {
    let run = 0;
    for (let r = 0; r < p; r++) {
      if (mask[r * p + c]) {
        run++;
        if (run > maxLen) return false;
      } else {
        run = 0;
      }
    }
  }
  return true;
}

function stampRect(mask: Uint8Array, p: number, r0: number, c0: number, h: number, w: number): number {
  let added = 0;
  for (let r = r0; r < r0 + h; r++) {
    for (let c = c0; c < c0 + w; c++) {
      const idx = r * p + c;
      if (!mask[idx]) {
        mask[idx] = 1;
        added++;
      }
    }
  }
  return added;
}

function touchesOrOverlaps(mask: Uint8Array, p: number, r0: number, c0: number, h: number, w: number): boolean {
  for (let r = r0; r < r0 + h; r++) {
    for (let c = c0; c < c0 + w; c++) {
      if (mask[r * p + c]) return true;
      if (r > 0 && mask[(r - 1) * p + c]) return true;
      if (r + 1 < p && mask[(r + 1) * p + c]) return true;
      if (c > 0 && mask[r * p + (c - 1)]) return true;
      if (c + 1 < p && mask[r * p + (c + 1)]) return true;
    }
  }
  return false;
}

function generateMask(cfg: DifficultyConfig, rng: () => number): Uint8Array {
  const p = cfg.playable;
  const n = p * p;

  // Precompute all candidate 2x2 block positions
  const blocks: Array<[number, number]> = [];
  for (let r = 0; r <= p - 2; r++) {
    for (let c = 0; c <= p - 2; c++) {
      blocks.push([r, c]);
    }
  }

  for (let attempt = 0; attempt < 300; attempt++) {
    const symmetric = attempt < 160 && rng() < 0.65;
    const target = randInt(rng, cfg.minWhite, cfg.maxWhite);
    const mask = new Uint8Array(n);

    // Seed near a random starting position (or central anchor when symmetric)
    if (symmetric) {
      const sr = randInt(rng, Math.max(0, Math.floor(p / 2) - 2), Math.min(p - 2, Math.floor(p / 2)));
      const sc = randInt(rng, Math.max(0, Math.floor(p / 2) - 2), Math.min(p - 2, Math.floor(p / 2)));
      stampRect(mask, p, sr, sc, 2, 2);
      stampRect(mask, p, p - 2 - sr, p - 2 - sc, 2, 2);
      if (!isValidMask(mask, p, cfg.maxLen)) {
        // Connect the symmetric pair via center 2x2
        mask.fill(0);
        const cr = Math.floor((p - 2) / 2);
        stampRect(mask, p, cr, cr, 2, 2);
      }
    } else {
      const sr = randInt(rng, 0, p - 2);
      const sc = randInt(rng, 0, p - 2);
      stampRect(mask, p, sr, sc, 2, 2);
    }

    let cur = countWhite(mask);
    let stuck = 0;
    const minSpan = p <= 6 ? p - 2 : p - 1;

    while (cur < target && stuck < 40) {
      shuffleInPlace(blocks, rng);
      let bestR = -1;
      let bestC = -1;
      let bestScore = -1e9;
      let checked = 0;

      for (let i = 0; i < blocks.length && checked < 18; i++) {
        const [r, c] = blocks[i];
        if (!touchesOrOverlaps(mask, p, r, c, 2, 2)) continue;

        const trial = mask.slice();
        let added = stampRect(trial, p, r, c, 2, 2);
        if (symmetric) {
          added += stampRect(trial, p, p - 2 - r, p - 2 - c, 2, 2);
        }
        if (added === 0 || cur + added > cfg.maxWhite) continue;
        checked++;
        if (!maxRunLenOk(trial, p, cfg.maxLen)) continue;

        const centerR = (p - 2) / 2;
        const spread = Math.abs(r - centerR) + Math.abs(c - centerR);
        const overlapBonus = added === 3 ? 2.5 : added === 2 ? 1.5 : added === 1 ? 1.0 : 0;
        const score = overlapBonus + spread * 0.35 + rng() * 3.0;
        if (score > bestScore) {
          bestScore = score;
          bestR = r;
          bestC = c;
        }
      }

      if (bestR === -1) {
        if (symmetric && cur < cfg.minWhite) break;
        stuck++;
        break;
      }

      cur += stampRect(mask, p, bestR, bestC, 2, 2);
      if (symmetric) {
        cur += stampRect(mask, p, p - 2 - bestR, p - 2 - bestC, 2, 2);
      }
      stuck = 0;
    }

    // Optional organic corner carving (1–3 passes) to break chunky rectangles
    const carves = randInt(rng, 1, p >= 8 ? 5 : 2);
    for (let k = 0; k < carves && cur > cfg.minWhite; k++) {
      const whites: number[] = [];
      for (let i = 0; i < n; i++) if (mask[i]) whites.push(i);
      shuffleInPlace(whites, rng);
      for (let j = 0; j < Math.min(whites.length, 10); j++) {
        const idx = whites[j];
        const trial = mask.slice();
        trial[idx] = 0;
        if (isValidMask(trial, p, cfg.maxLen)) {
          mask[idx] = 0;
          cur--;
          break;
        }
      }
    }

    // Top up with safe single cells if slightly below minWhite
    if (cur < cfg.minWhite) {
      const empties: number[] = [];
      for (let i = 0; i < n; i++) if (!mask[i]) empties.push(i);
      shuffleInPlace(empties, rng);
      for (let j = 0; j < empties.length && cur < cfg.minWhite; j++) {
        const idx = empties[j];
        const r = Math.floor(idx / p);
        const c = idx % p;
        const hasH = (c > 0 && mask[idx - 1]) || (c + 1 < p && mask[idx + 1]);
        const hasV = (r > 0 && mask[idx - p]) || (r + 1 < p && mask[idx + p]);
        if (!hasH || !hasV) continue;
        const trial = mask.slice();
        trial[idx] = 1;
        if (maxRunLenOk(trial, p, cfg.maxLen)) {
          mask[idx] = 1;
          cur++;
        }
      }
    }

    if (cur >= cfg.minWhite && cur <= cfg.maxWhite && isValidMask(mask, p, cfg.maxLen)) {
      const box = normalizeMaskOrigin(mask, p);
      if (attempt < 180 && (box.width < minSpan || box.height < minSpan)) continue;
      if (isValidMask(mask, p, cfg.maxLen)) return mask;
    }
  }

  // Deterministic valid fallback masks per size
  const fallback = new Uint8Array(n);
  if (p === 6) {
    const rows = ['110000', '111000', '011100', '001110', '000111', '000011'];
    for (let r = 0; r < 6; r++) for (let c = 0; c < 6; c++) fallback[r * 6 + c] = rows[r][c] === '1' ? 1 : 0;
    return fallback;
  }
  for (let d = 0; d <= p - 2; d++) stampRect(fallback, p, d, d, 2, 2);
  let cur = countWhite(fallback);
  for (let i = 0; i < blocks.length && cur < cfg.minWhite; i++) {
    const [r, c] = blocks[i];
    if (!touchesOrOverlaps(fallback, p, r, c, 2, 2)) continue;
    const trial = fallback.slice();
    const added = stampRect(trial, p, r, c, 2, 2);
    if (added > 0 && cur + added <= cfg.maxWhite && maxRunLenOk(trial, p, cfg.maxLen)) {
      fallback.set(trial);
      cur += added;
    }
  }
  return fallback;
}

// ---------------------------------------------------------------------------
// Compact topology & uniqueness solver
// ---------------------------------------------------------------------------

interface CompactRun {
  id: number;
  dir: 'across' | 'down';
  clueIdx: number;
  sum: number;
  cells: number[]; // compact white indices 0..whiteCount-1
}

interface Topology {
  size: number;
  playable: number;
  isWhite: Uint8Array;
  whiteIndices: number[];
  whiteCount: number;
  compactOf: Int16Array;
  acrossRunOfCell: Int16Array; // compact cell -> run id
  downRunOfCell: Int16Array;   // compact cell -> run id
  runs: CompactRun[];
}

function buildTopology(playable: number, pMask: Uint8Array): Topology {
  const size = playable + 1;
  const gridN = size * size;
  const isWhite = new Uint8Array(gridN);
  const compactOf = new Int16Array(gridN).fill(-1);
  const whiteIndices: number[] = [];

  for (let r = 0; r < playable; r++) {
    for (let c = 0; c < playable; c++) {
      if (pMask[r * playable + c]) {
        const gIdx = (r + 1) * size + (c + 1);
        isWhite[gIdx] = 1;
        compactOf[gIdx] = whiteIndices.length;
        whiteIndices.push(gIdx);
      }
    }
  }

  const whiteCount = whiteIndices.length;
  const acrossRunOfCell = new Int16Array(whiteCount).fill(-1);
  const downRunOfCell = new Int16Array(whiteCount).fill(-1);
  const runs: CompactRun[] = [];

  // Horizontal runs
  for (let r = 1; r < size; r++) {
    let c = 1;
    while (c < size) {
      while (c < size && !isWhite[r * size + c]) c++;
      const start = c;
      while (c < size && isWhite[r * size + c]) c++;
      if (c - start >= 2) {
        const id = runs.length;
        const clueIdx = r * size + (start - 1);
        const cells: number[] = [];
        for (let x = start; x < c; x++) {
          const cid = compactOf[r * size + x];
          cells.push(cid);
          acrossRunOfCell[cid] = id;
        }
        runs.push({ id, dir: 'across', clueIdx, sum: 0, cells });
      }
    }
  }

  // Vertical runs
  for (let c = 1; c < size; c++) {
    let r = 1;
    while (r < size) {
      while (r < size && !isWhite[r * size + c]) r++;
      const start = r;
      while (r < size && isWhite[r * size + c]) r++;
      if (r - start >= 2) {
        const id = runs.length;
        const clueIdx = (start - 1) * size + c;
        const cells: number[] = [];
        for (let y = start; y < r; y++) {
          const cid = compactOf[y * size + c];
          cells.push(cid);
          downRunOfCell[cid] = id;
        }
        runs.push({ id, dir: 'down', clueIdx, sum: 0, cells });
      }
    }
  }

  return { size, playable, isWhite, whiteIndices, whiteCount, compactOf, acrossRunOfCell, downRunOfCell, runs };
}

interface SolveResult {
  count: number;
  aborted: boolean;
  solutions: Uint8Array[];
}

function solveCompact(
  topo: Topology,
  runSums: Int16Array,
  maxSolutions: number,
  nodeLimit: number
): SolveResult {
  const { whiteCount, runs, acrossRunOfCell, downRunOfCell } = topo;
  const numRuns = runs.length;
  const solutions: Uint8Array[] = [];
  let count = 0;
  let nodes = 0;
  let aborted = false;

  const qCap = numRuns + 1;
  const queue = new Int32Array(qCap);
  const inQueue = new Uint8Array(numRuns);
  const remCells = new Int32Array(10);

  let qHead = 0;
  let qTail = 0;

  function enqueueRun(rid: number): void {
    if (!inQueue[rid]) {
      inQueue[rid] = 1;
      queue[qTail] = rid;
      qTail++;
      if (qTail === qCap) qTail = 0;
    }
  }

  function enqueueOther(cell: number, sourceRun: number): void {
    const other = acrossRunOfCell[cell] === sourceRun ? downRunOfCell[cell] : acrossRunOfCell[cell];
    enqueueRun(other);
  }

  function propagate(dom: Int32Array, initialRunA: number, initialRunB: number): boolean {
    inQueue.fill(0);
    qHead = 0;
    qTail = 0;
    if (initialRunA === -1) {
      for (let i = 0; i < numRuns; i++) enqueueRun(i);
    } else {
      enqueueRun(initialRunA);
      if (initialRunB !== initialRunA) enqueueRun(initialRunB);
    }

    while (qHead !== qTail) {
      const rid = queue[qHead];
      qHead++;
      if (qHead === qCap) qHead = 0;
      inQueue[rid] = 0;
      const run = runs[rid];
      const cells = run.cells;
      const targetSum = runSums[rid];

      let usedMask = 0;
      let curSum = 0;
      let remLen = 0;

      for (let i = 0; i < cells.length; i++) {
        const cid = cells[i];
        const m = dom[cid];
        if (m === 0) return false;
        if ((m & (m - 1)) === 0) {
          if (usedMask & m) return false;
          usedMask |= m;
          curSum += LOWEST_DIGIT[m];
        } else {
          remCells[remLen++] = cid;
        }
      }

      const remSum = targetSum - curSum;
      if (remLen === 0) {
        if (remSum !== 0) return false;
        continue;
      }
      if (remSum <= 0 || remSum > 45) return false;

      if (remLen === 1) {
        if (remSum > 9) return false;
        const bit = 1 << (remSum - 1);
        if (usedMask & bit) return false;
        const cid = remCells[0];
        if ((dom[cid] & bit) === 0) return false;
        if (dom[cid] !== bit) {
          dom[cid] = bit;
          enqueueOther(cid, rid);
        }
        continue;
      }

      if (remLen === 2) {
        const c0 = remCells[0];
        const c1 = remCells[1];
        const m0 = dom[c0] & ~usedMask;
        const m1 = dom[c1] & ~usedMask;
        let new0 = 0;
        let new1 = 0;
        for (let d0 = 1; d0 <= 9; d0++) {
          const b0 = 1 << (d0 - 1);
          if ((m0 & b0) === 0) continue;
          const d1 = remSum - d0;
          if (d1 < 1 || d1 > 9 || d1 === d0) continue;
          const b1 = 1 << (d1 - 1);
          if (m1 & b1) {
            new0 |= b0;
            new1 |= b1;
          }
        }
        if (new0 === 0 || new1 === 0) return false;
        if (new0 !== dom[c0]) {
          dom[c0] = new0;
          enqueueOther(c0, rid);
        }
        if (new1 !== dom[c1]) {
          dom[c1] = new1;
          enqueueOther(c1, rid);
        }
        continue;
      }

      // remLen >= 3: SUM_MASKS quick gate + exact disjoint combo union & mandatory-digit singles
      const baseMask = SUM_MASKS[remLen][remSum] & ~usedMask;
      if (baseMask === 0) return false;
      const combos = COMBOS_BY_LEN_SUM[remLen][remSum];
      let unionMask = 0;
      let mustMask = FULL_MASK;

      for (let k = 0; k < combos.length; k++) {
        const s = combos[k];
        if (s & usedMask) continue;
        let ok = true;
        for (let i = 0; i < remLen; i++) {
          if ((s & dom[remCells[i]]) === 0) {
            ok = false;
            break;
          }
        }
        if (ok) {
          unionMask |= s;
          mustMask &= s;
        }
      }

      if (unionMask === 0) return false;

      for (let i = 0; i < remLen; i++) {
        const cid = remCells[i];
        const nm = dom[cid] & unionMask;
        if (nm === 0) return false;
        if (nm !== dom[cid]) {
          dom[cid] = nm;
          enqueueOther(cid, rid);
        }
      }

      if (mustMask !== 0) {
        let bits = mustMask;
        while (bits !== 0) {
          const bit = bits & -bits;
          bits ^= bit;
          let spotCount = 0;
          let lastCid = -1;
          for (let i = 0; i < remLen; i++) {
            const cid = remCells[i];
            if (dom[cid] & bit) {
              spotCount++;
              lastCid = cid;
            }
          }
          if (spotCount === 0) return false;
          if (spotCount === 1 && dom[lastCid] !== bit) {
            dom[lastCid] = bit;
            enqueueOther(lastCid, rid);
          }
        }
      }
    }
    return true;
  }

  function dfs(dom: Int32Array): void {
    if (count >= maxSolutions || aborted) return;
    nodes++;
    if (nodeLimit > 0 && nodes > nodeLimit) {
      aborted = true;
      return;
    }

    let bestCell = -1;
    let bestSize = 10;
    let bestRunSum = 99;

    for (let i = 0; i < whiteCount; i++) {
      const m = dom[i];
      const sz = POPCOUNT[m];
      if (sz === 0) return;
      if (sz > 1) {
        const rMin = Math.min(runs[acrossRunOfCell[i]].cells.length, runs[downRunOfCell[i]].cells.length);
        if (sz < bestSize || (sz === bestSize && rMin < bestRunSum)) {
          bestSize = sz;
          bestCell = i;
          bestRunSum = rMin;
          if (sz === 2 && rMin === 2) break;
        }
      }
    }

    if (bestCell === -1) {
      count++;
      const sol = new Uint8Array(whiteCount);
      for (let i = 0; i < whiteCount; i++) sol[i] = LOWEST_DIGIT[dom[i]];
      solutions.push(sol);
      return;
    }

    let candidates = dom[bestCell];
    const rA = acrossRunOfCell[bestCell];
    const rD = downRunOfCell[bestCell];
    while (candidates !== 0) {
      const bit = candidates & -candidates;
      candidates ^= bit;
      const nextDom = dom.slice();
      nextDom[bestCell] = bit;
      if (propagate(nextDom, rA, rD)) {
        dfs(nextDom);
        if (count >= maxSolutions || aborted) return;
      }
    }
  }

  const rootDom = new Int32Array(whiteCount).fill(FULL_MASK);
  if (propagate(rootDom, -1, -1)) {
    dfs(rootDom);
  }
  return { count, aborted, solutions };
}

export function countKakuroSolutions(puzzle: KakuroPuzzle, maxSolutions = 2): number {
  const { size, playable, isWhite, runs: pRuns } = puzzle;
  const pMask = new Uint8Array(playable * playable);
  for (let r = 0; r < playable; r++) {
    for (let c = 0; c < playable; c++) {
      pMask[r * playable + c] = isWhite[(r + 1) * size + (c + 1)];
    }
  }
  const topo = buildTopology(playable, pMask);
  const runSums = new Int16Array(topo.runs.length);
  for (let i = 0; i < topo.runs.length; i++) {
    const tRun = topo.runs[i];
    const match = pRuns.find((pr) => pr.dir === tRun.dir && pr.clueIdx === tRun.clueIdx);
    runSums[i] = match ? match.sum : 0;
  }
  return solveCompact(topo, runSums, maxSolutions, 0).count;
}

// ---------------------------------------------------------------------------
// Digit filling & counterexample-guided uniqueness repair
// ---------------------------------------------------------------------------

function fillDigits(
  topo: Topology,
  rng: () => number,
  favorExtremes: boolean,
  nodeLimit: number
): Uint8Array | null {
  const { whiteCount, runs, acrossRunOfCell, downRunOfCell } = topo;
  const vals = new Uint8Array(whiteCount);
  const runUsed = new Int32Array(runs.length);
  let nodes = 0;

  const orderPool = [1, 2, 3, 4, 5, 6, 7, 8, 9];

  function dfs(filled: number): boolean {
    if (filled === whiteCount) return true;
    nodes++;
    if (nodes > nodeLimit) return false;

    let bestCell = -1;
    let bestOptions = 10;
    let bestMask = 0;
    for (let i = 0; i < whiteCount; i++) {
      if (vals[i] !== 0) continue;
      const avail = FULL_MASK & ~(runUsed[acrossRunOfCell[i]] | runUsed[downRunOfCell[i]]);
      const cnt = POPCOUNT[avail];
      if (cnt === 0) return false;
      if (cnt < bestOptions || (cnt === bestOptions && rng() < 0.25)) {
        bestOptions = cnt;
        bestCell = i;
        bestMask = avail;
      }
    }

    const rA = acrossRunOfCell[bestCell];
    const rD = downRunOfCell[bestCell];
    const digits: number[] = [];
    for (let i = 0; i < orderPool.length; i++) {
      const d = orderPool[i];
      if (bestMask & (1 << (d - 1))) digits.push(d);
    }
    if (favorExtremes) {
      // Gently bias digits to match polarity (low/high) of already-placed digits in the same runs
      let sumPlaced = 0;
      let countPlaced = 0;
      const aCells = runs[rA].cells;
      for (let i = 0; i < aCells.length; i++) {
        const v = vals[aCells[i]];
        if (v > 0) { sumPlaced += v; countPlaced++; }
      }
      const dCells = runs[rD].cells;
      for (let i = 0; i < dCells.length; i++) {
        const v = vals[dCells[i]];
        if (v > 0) { sumPlaced += v; countPlaced++; }
      }
      const anchor = countPlaced > 0 ? sumPlaced / countPlaced : rng() < 0.5 ? 2.5 : 7.5;
      const scores = new Array<number>(10);
      for (let i = 0; i < digits.length; i++) {
        const d = digits[i];
        scores[d] = Math.abs(d - anchor) + rng() * 3.8;
      }
      digits.sort((a, b) => scores[a] - scores[b]);
    } else {
      shuffleInPlace(digits, rng);
    }

    for (let i = 0; i < digits.length; i++) {
      const d = digits[i];
      const bit = 1 << (d - 1);
      vals[bestCell] = d;
      runUsed[rA] |= bit;
      runUsed[rD] |= bit;
      if (dfs(filled + 1)) return true;
      vals[bestCell] = 0;
      runUsed[rA] ^= bit;
      runUsed[rD] ^= bit;
      if (nodes > nodeLimit) return false;
    }
    return false;
  }

  return dfs(0) ? vals : null;
}

function computeRunSums(topo: Topology, vals: Uint8Array, out: Int16Array): void {
  const { runs } = topo;
  for (let i = 0; i < runs.length; i++) {
    let s = 0;
    const cells = runs[i].cells;
    for (let j = 0; j < cells.length; j++) s += vals[cells[j]];
    out[i] = s;
  }
}

function makeUniqueFromFill(
  topo: Topology,
  vals: Uint8Array,
  rng: () => number,
  maxMutations: number
): Int16Array | null {
  const { runs, acrossRunOfCell, downRunOfCell, whiteCount } = topo;
  const runSums = new Int16Array(runs.length);
  const runUsed = new Int32Array(runs.length);
  const tabu = new Int32Array(whiteCount);

  for (let i = 0; i < whiteCount; i++) {
    const bit = 1 << (vals[i] - 1);
    runUsed[acrossRunOfCell[i]] |= bit;
    runUsed[downRunOfCell[i]] |= bit;
  }

  const nodeLimit = whiteCount >= 40 ? 1200 : 1800;

  for (let step = 0; step <= maxMutations; step++) {
    computeRunSums(topo, vals, runSums);
    const res = solveCompact(topo, runSums, 2, nodeLimit);
    if (res.aborted || res.count === 0) return null;
    if (res.count === 1) {
      return runSums;
    }
    if (step === maxMutations) break;

    const solA = res.solutions[0];
    const solB = res.solutions[1];
    const amb: number[] = [];
    for (let i = 0; i < whiteCount; i++) {
      if (solA[i] !== solB[i]) amb.push(i);
    }
    if (amb.length === 0) break;
    shuffleInPlace(amb, rng);

    let bestCell = -1;
    let bestDigit = -1;
    let bestScore = 1e9;
    const nonTabu = amb.filter((c) => tabu[c] <= step);
    const pool = nonTabu.length > 0 ? nonTabu : amb;
    const pickCount = Math.min(pool.length, 10);

    for (let k = 0; k < pickCount; k++) {
      const cid = pool[k];
      const oldD = vals[cid];
      const oldBit = 1 << (oldD - 1);
      const rA = acrossRunOfCell[cid];
      const rD = downRunOfCell[cid];
      const avail = FULL_MASK & ~((runUsed[rA] ^ oldBit) | (runUsed[rD] ^ oldBit)) & ~oldBit;
      if (avail === 0) continue;

      const baseSumA = runSums[rA] - oldD;
      const baseSumD = runSums[rD] - oldD;
      const lenA = runs[rA].cells.length;
      const lenD = runs[rD].cells.length;
      const oldNA = COMBOS_BY_LEN_SUM[lenA][runSums[rA]].length;
      const oldND = COMBOS_BY_LEN_SUM[lenD][runSums[rD]].length;

      for (let d = 1; d <= 9; d++) {
        if ((avail & (1 << (d - 1))) === 0) continue;
        const nA = COMBOS_BY_LEN_SUM[lenA][baseSumA + d].length;
        const nD = COMBOS_BY_LEN_SUM[lenD][baseSumD + d].length;
        // Strongly reward tightening runs toward unique combos and penalize loosening
        const delta = nA * nD - oldNA * oldND;
        const uniqBonus = (nA === 1 ? -12 : 0) + (nD === 1 ? -12 : 0);
        const score = delta + nA * 0.8 + nD * 0.8 + uniqBonus + rng() * (step > 10 ? 6 : 2);
        if (score < bestScore) {
          bestScore = score;
          bestCell = cid;
          bestDigit = d;
        }
      }
    }

    if (bestCell === -1) {
      let fallbackDone = false;
      for (let k = 0; k < amb.length && !fallbackDone; k++) {
        const refRun = rng() < 0.5 ? acrossRunOfCell[amb[k]] : downRunOfCell[amb[k]];
        const cells = runs[refRun].cells;
        for (let j = 0; j < cells.length; j++) {
          const cid = cells[j];
          if (tabu[cid] > step) continue;
          const oldD = vals[cid];
          const oldBit = 1 << (oldD - 1);
          const rA = acrossRunOfCell[cid];
          const rD = downRunOfCell[cid];
          const avail = FULL_MASK & ~((runUsed[rA] ^ oldBit) | (runUsed[rD] ^ oldBit)) & ~oldBit;
          if (avail === 0) continue;
          const opts = maskToDigits(avail);
          bestCell = cid;
          bestDigit = opts[Math.floor(rng() * opts.length)];
          fallbackDone = true;
          break;
        }
      }
      if (!fallbackDone) return null;
    }

    // Apply mutation and lock cell briefly to prevent ping-ponging
    const oldD = vals[bestCell];
    const oldBit = 1 << (oldD - 1);
    const newBit = 1 << (bestDigit - 1);
    const rA = acrossRunOfCell[bestCell];
    const rD = downRunOfCell[bestCell];
    runUsed[rA] = (runUsed[rA] ^ oldBit) | newBit;
    runUsed[rD] = (runUsed[rD] ^ oldBit) | newBit;
    vals[bestCell] = bestDigit;
    tabu[bestCell] = step + 5;
  }

  return null;
}

function finalizePuzzle(topo: Topology, vals: Uint8Array, runSums: Int16Array, maxLen: number): KakuroPuzzle {
  const { size, playable, isWhite, whiteIndices, whiteCount, runs: cRuns } = topo;
  const gridN = size * size;
  const acrossClue = new Int16Array(gridN).fill(-1);
  const downClue = new Int16Array(gridN).fill(-1);
  const acrossRunOf = new Int16Array(gridN).fill(-1);
  const downRunOf = new Int16Array(gridN).fill(-1);
  const solution = new Uint8Array(gridN);
  const runs: KakuroRun[] = [];

  for (let i = 0; i < whiteCount; i++) {
    solution[whiteIndices[i]] = vals[i];
  }

  for (let i = 0; i < cRuns.length; i++) {
    const cr = cRuns[i];
    const gCells = cr.cells.map((cid) => whiteIndices[cid]);
    const sum = runSums[i];
    runs.push({ id: i, dir: cr.dir, clueIdx: cr.clueIdx, sum, cells: gCells });
    if (cr.dir === 'across') {
      acrossClue[cr.clueIdx] = sum;
      for (let j = 0; j < gCells.length; j++) acrossRunOf[gCells[j]] = i;
    } else {
      downClue[cr.clueIdx] = sum;
      for (let j = 0; j < gCells.length; j++) downRunOf[gCells[j]] = i;
    }
  }

  return {
    size,
    playable,
    isWhite,
    acrossClue,
    downClue,
    acrossRunOf,
    downRunOf,
    runs,
    solution,
    whiteIndices,
    whiteCount,
    maxLen,
  };
}

export function generateKakuroPuzzle(seed: number, difficulty: DifficultyKey): KakuroPuzzle {
  const cfg = DIFFICULTIES[difficulty];
  const rng = mulberry32(seed ^ 0x5A3C9E17);

  const maxMasks = difficulty === 'experto' ? 80 : 60;
  const fillsPerMask = difficulty === 'experto' ? 6 : 5;
  const maxMutations = difficulty === 'experto' ? 50 : difficulty === 'dificil' ? 28 : 25;

  for (let mAttempt = 0; mAttempt < maxMasks; mAttempt++) {
    const pMask = generateMask(cfg, rng);
    const topo = buildTopology(cfg.playable, pMask);

    for (let fAttempt = 0; fAttempt < fillsPerMask; fAttempt++) {
      const favorExtremes = fAttempt >= 1 || difficulty === 'dificil' || difficulty === 'experto';
      const vals = fillDigits(topo, rng, favorExtremes, 900);
      if (!vals) continue;

      const uniqueSums = makeUniqueFromFill(topo, vals, rng, maxMutations);
      if (uniqueSums) {
        return finalizePuzzle(topo, vals, uniqueSums, cfg.maxLen);
      }
    }
  }

  // Deterministic last-resort loop (guaranteed to terminate on valid masks)
  for (let extra = 0; extra < 400; extra++) {
    const pMask = generateMask(cfg, rng);
    const topo = buildTopology(cfg.playable, pMask);
    const vals = fillDigits(topo, rng, true, 1600);
    if (!vals) continue;
    const uniqueSums = makeUniqueFromFill(topo, vals, rng, 65);
    if (uniqueSums) {
      return finalizePuzzle(topo, vals, uniqueSums, cfg.maxLen);
    }
  }

  throw new Error(`No se pudo generar un Kakuro único para ${difficulty} con semilla ${seed}.`);
}

// ---------------------------------------------------------------------------
// Live evaluation
// ---------------------------------------------------------------------------

export function evaluateKakuro(puzzle: KakuroPuzzle, board: Uint8Array): KakuroEvaluation {
  const gridN = puzzle.size * puzzle.size;
  const runStatus = new Uint8Array(puzzle.runs.length);
  const clueAcrossStatus = new Uint8Array(gridN);
  const clueDownStatus = new Uint8Array(gridN);
  const cellDuplicate = new Uint8Array(gridN);
  const cellConflict = new Uint8Array(gridN);

  let filledCount = 0;
  for (let i = 0; i < puzzle.whiteIndices.length; i++) {
    if (board[puzzle.whiteIndices[i]] > 0) filledCount++;
  }

  let solvedRuns = 0;
  let hasErrors = false;

  for (let r = 0; r < puzzle.runs.length; r++) {
    const run = puzzle.runs[r];
    const cells = run.cells;
    let curSum = 0;
    let emptyCount = 0;
    let usedMask = 0;
    let hasDup = false;
    const counts = new Uint8Array(10);

    for (let j = 0; j < cells.length; j++) {
      const v = board[cells[j]];
      if (v >= 1 && v <= 9) {
        counts[v]++;
        if (counts[v] > 1) hasDup = true;
        usedMask |= 1 << (v - 1);
        curSum += v;
      } else {
        emptyCount++;
      }
    }

    if (hasDup) {
      for (let j = 0; j < cells.length; j++) {
        const idx = cells[j];
        const v = board[idx];
        if (v >= 1 && v <= 9 && counts[v] > 1) {
          cellDuplicate[idx] = 1;
          cellConflict[idx] = 1;
        }
      }
    }

    let status: 0 | 1 | 2 = 0;
    if (hasDup) {
      status = 2;
    } else if (emptyCount === 0) {
      if (curSum === run.sum) {
        status = 1;
        solvedRuns++;
      } else {
        status = 2;
      }
    } else {
      const remSum = run.sum - curSum;
      if (remSum <= 0 || remSum > 45 || !hasDisjointCombo(emptyCount, remSum, usedMask)) {
        status = 2;
      }
    }

    if (status === 2) {
      hasErrors = true;
      for (let j = 0; j < cells.length; j++) {
        if (board[cells[j]] > 0) cellConflict[cells[j]] = 1;
      }
    }

    runStatus[r] = status;
    if (run.dir === 'across') clueAcrossStatus[run.clueIdx] = status;
    else clueDownStatus[run.clueIdx] = status;
  }

  const solved =
    filledCount === puzzle.whiteCount &&
    !hasErrors &&
    solvedRuns === puzzle.runs.length;

  return {
    filledCount,
    solvedRuns,
    runStatus,
    clueAcrossStatus,
    clueDownStatus,
    cellDuplicate,
    cellConflict,
    hasErrors,
    solved,
  };
}

// ---------------------------------------------------------------------------
// Hint engine
// ---------------------------------------------------------------------------

function computeRunCandidateMask(run: KakuroRun, board: Uint8Array): {
  remLen: number;
  remSum: number;
  usedMask: number;
  candMask: number;
} {
  let remLen = 0;
  let curSum = 0;
  let usedMask = 0;
  for (let i = 0; i < run.cells.length; i++) {
    const v = board[run.cells[i]];
    if (v >= 1 && v <= 9) {
      curSum += v;
      usedMask |= 1 << (v - 1);
    } else {
      remLen++;
    }
  }
  const remSum = run.sum - curSum;
  if (remLen === 0 || remSum <= 0 || remSum > 45) {
    return { remLen, remSum, usedMask, candMask: 0 };
  }
  const combos = COMBOS_BY_LEN_SUM[remLen][remSum];
  let candMask = 0;
  for (let k = 0; k < combos.length; k++) {
    if ((combos[k] & usedMask) === 0) candMask |= combos[k];
  }
  if (candMask === 0) {
    candMask = SUM_MASKS[remLen][remSum] & ~usedMask;
  }
  return { remLen, remSum, usedMask, candMask };
}

function formatSet(mask: number): string {
  return `{${maskToDigits(mask).join(', ')}}`;
}

export function getKakuroHint(puzzle: KakuroPuzzle, board: Uint8Array): KakuroHint | null {
  const ev = evaluateKakuro(puzzle, board);
  if (ev.solved) return null;

  // 1. Flag a wrong digit first (preferring one currently in conflict/duplicate)
  let firstWrong = -1;
  for (let i = 0; i < puzzle.whiteIndices.length; i++) {
    const idx = puzzle.whiteIndices[i];
    const v = board[idx];
    if (v > 0 && v !== puzzle.solution[idx]) {
      if (ev.cellDuplicate[idx]) {
        return {
          index: idx,
          type: 'fix',
          value: puzzle.solution[idx],
          reason: `El ${v} se repite en su suma; cámbialo.`,
        };
      }
      if (ev.cellConflict[idx]) {
        return {
          index: idx,
          type: 'fix',
          value: puzzle.solution[idx],
          reason: `El ${v} genera una suma imposible; revisa esta casilla.`,
        };
      }
      if (firstWrong === -1) firstWrong = idx;
    }
  }
  if (firstWrong !== -1) {
    return {
      index: firstWrong,
      type: 'fix',
      value: puzzle.solution[firstWrong],
      reason: `El ${board[firstWrong]} no pertenece a la solución aquí.`,
    };
  }

  // 2. Most constrained empty cell via SUM_MASKS / combo intersection
  let bestIdx = -1;
  let bestCount = 10;
  let bestRunLen = 10;
  let bestInfo: {
    aRun: KakuroRun;
    dRun: KakuroRun;
    aStat: ReturnType<typeof computeRunCandidateMask>;
    dStat: ReturnType<typeof computeRunCandidateMask>;
    inter: number;
  } | null = null;

  for (let i = 0; i < puzzle.whiteIndices.length; i++) {
    const idx = puzzle.whiteIndices[i];
    if (board[idx] !== 0) continue;
    const aRun = puzzle.runs[puzzle.acrossRunOf[idx]];
    const dRun = puzzle.runs[puzzle.downRunOf[idx]];
    const aStat = computeRunCandidateMask(aRun, board);
    const dStat = computeRunCandidateMask(dRun, board);
    const inter = aStat.candMask & dStat.candMask;
    const cnt = POPCOUNT[inter];
    const minLen = Math.min(aStat.remLen, dStat.remLen);

    if (
      bestIdx === -1 ||
      cnt < bestCount ||
      (cnt === bestCount && minLen < bestRunLen)
    ) {
      bestIdx = idx;
      bestCount = cnt;
      bestRunLen = minLen;
      bestInfo = { aRun, dRun, aStat, dStat, inter };
    }
  }

  if (bestIdx === -1 || !bestInfo) return null;

  const sol = puzzle.solution[bestIdx];
  const { aRun, dRun, aStat, dStat, inter } = bestInfo;
  let reason: string;

  if (aStat.remLen === 1) {
    reason = `Último dígito de la suma horizontal (${aRun.sum}): falta ${sol}.`;
  } else if (dStat.remLen === 1) {
    reason = `Último dígito de la suma vertical (${dRun.sum}): falta ${sol}.`;
  } else if (POPCOUNT[inter] === 1 && POPCOUNT[aStat.candMask] > 1 && POPCOUNT[dStat.candMask] > 1) {
    reason = `La intersección de ${aRun.sum} (H) y ${dRun.sum} (V) solo permite ${sol}.`;
  } else if (POPCOUNT[aStat.candMask] === aStat.remLen && aStat.usedMask === 0) {
    reason = `${aRun.sum} en ${aRun.cells.length} casillas solo usa ${formatSet(aStat.candMask)}.`;
  } else if (POPCOUNT[dStat.candMask] === dStat.remLen && dStat.usedMask === 0) {
    reason = `${dRun.sum} en ${dRun.cells.length} casillas solo usa ${formatSet(dStat.candMask)}.`;
  } else if (POPCOUNT[aStat.candMask] === aStat.remLen) {
    reason = `Las ${aStat.remLen} casillas libres de ${aRun.sum} (H) solo admiten ${formatSet(aStat.candMask)}.`;
  } else if (POPCOUNT[dStat.candMask] === dStat.remLen) {
    reason = `Las ${dStat.remLen} casillas libres de ${dRun.sum} (V) solo admiten ${formatSet(dStat.candMask)}.`;
  } else if (POPCOUNT[inter] > 0) {
    reason = `Esta casilla solo puede tomar ${formatSet(inter)}; prueba con ${sol}.`;
  } else {
    reason = `Aquí va el ${sol}.`;
  }

  return {
    index: bestIdx,
    type: 'place',
    value: sol,
    reason,
  };
}
