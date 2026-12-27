import { mulberry32 } from './rng';

export type SizeKey = 'facil' | 'medio' | 'dificil' | 'experto';

export interface SizeConfig {
  label: string;
  rows: number;
  cols: number;
}

export const SIZES: Record<SizeKey, SizeConfig> = {
  facil:   { label: 'Fácil',   rows: 5,  cols: 5  },
  medio:   { label: 'Medio',   rows: 10, cols: 10 },
  dificil: { label: 'Difícil', rows: 15, cols: 15 },
  experto: { label: 'Experto', rows: 20, cols: 20 },
};

export const SIZE_ORDER: SizeKey[] = ['facil', 'medio', 'dificil', 'experto'];

export interface NonogramPuzzle {
  solution: number[];   // flat array: 1=filled, 0=empty
  rowClues: number[][]; // clue groups per row
  colClues: number[][]; // clue groups per column
  rows: number;
  cols: number;
}

/** Count consecutive segments of 1s in a line. Returns [0] if all empty. */
export function computeLineClues(line: number[]): number[] {
  const clues: number[] = [];
  let count = 0;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === 1) {
      count++;
    } else if (count > 0) {
      clues.push(count);
      count = 0;
    }
  }
  if (count > 0) clues.push(count);
  return clues.length > 0 ? clues : [0];
}

function countSegments(line: number[]): number {
  let segs = 0;
  let inSeg = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === 1 && !inSeg) {
      segs++;
      inSeg = true;
    } else if (line[i] !== 1) {
      inSeg = false;
    }
  }
  return segs;
}

/** Compute all row and column clues from a binary grid (1 = filled, anything else = empty). */
export function computeClues(
  grid: number[],
  rows: number,
  cols: number
): { rowClues: number[][]; colClues: number[][] } {
  const rowClues: number[][] = [];
  for (let r = 0; r < rows; r++) {
    rowClues.push(computeLineClues(grid.slice(r * cols, r * cols + cols)));
  }

  const colClues: number[][] = [];
  for (let c = 0; c < cols; c++) {
    const col: number[] = new Array(rows);
    for (let r = 0; r < rows; r++) {
      col[r] = grid[r * cols + c];
    }
    colClues.push(computeLineClues(col));
  }

  return { rowClues, colClues };
}

/**
 * Deduce forced cells on a single line using O(L * K) prefix/suffix DP.
 * line values: -1 = unknown, 0 = empty, 1 = filled.
 * Returns null if line has a contradiction, else { canFill, canEmpty } arrays or updated flags.
 */
function deduceLine(
  line: number[],
  clues: number[]
): { changed: boolean; contradiction: boolean } {
  const L = line.length;
  const isZero = clues.length === 1 && clues[0] === 0;
  let changed = false;

  if (isZero) {
    for (let i = 0; i < L; i++) {
      if (line[i] === 1) return { changed: false, contradiction: true };
      if (line[i] === -1) {
        line[i] = 0;
        changed = true;
      }
    }
    return { changed, contradiction: false };
  }

  const K = clues.length;
  // Prefix sum of forced 1s for O(1) range checks
  const prefOne = new Int32Array(L + 1);
  const prefZero = new Int32Array(L + 1);
  for (let i = 0; i < L; i++) {
    prefOne[i + 1] = prefOne[i] + (line[i] === 1 ? 1 : 0);
    prefZero[i + 1] = prefZero[i] + (line[i] === 0 ? 1 : 0);
  }
  const hasOne = (a: number, b: number) => (b > a ? prefOne[b] > prefOne[a] : false);
  const hasZero = (a: number, b: number) => (b > a ? prefZero[b] > prefZero[a] : false);

  // pre[j][i]: can first j clues fit inside line[0..i-1]?
  const stride = L + 1;
  const pre = new Uint8Array((K + 1) * stride);
  pre[0] = 1;
  for (let i = 1; i <= L; i++) {
    if (line[i - 1] !== 1) pre[i] = pre[i - 1];
  }

  for (let j = 1; j <= K; j++) {
    const len = clues[j - 1];
    const rowOff = j * stride;
    const prevOff = (j - 1) * stride;
    for (let i = len; i <= L; i++) {
      // Option 1: cell i-1 is empty
      if (line[i - 1] !== 1 && pre[rowOff + i - 1]) {
        pre[rowOff + i] = 1;
        continue;
      }
      // Option 2: clue j ends at i-1 (covers [i-len, i))
      if (!hasZero(i - len, i)) {
        if (j === 1) {
          if (!hasOne(0, i - len)) pre[rowOff + i] = 1;
        } else if (i - len - 1 >= 0 && line[i - len - 1] !== 1 && pre[prevOff + i - len - 1]) {
          pre[rowOff + i] = 1;
        }
      }
    }
  }

  if (!pre[K * stride + L]) {
    return { changed: false, contradiction: true };
  }

  // suf[j][i]: can clues[j..K-1] fit inside line[i..L-1]?
  const suf = new Uint8Array((K + 1) * stride);
  suf[K * stride + L] = 1;
  for (let i = L - 1; i >= 0; i--) {
    if (line[i] !== 1) suf[K * stride + i] = suf[K * stride + i + 1];
  }

  for (let j = K - 1; j >= 0; j--) {
    const len = clues[j];
    const rowOff = j * stride;
    const nextOff = (j + 1) * stride;
    for (let i = L - len; i >= 0; i--) {
      // Option 1: cell i is empty
      if (line[i] !== 1 && suf[rowOff + i + 1]) {
        suf[rowOff + i] = 1;
        continue;
      }
      // Option 2: clue j starts at i (covers [i, i+len))
      if (!hasZero(i, i + len)) {
        if (j === K - 1) {
          if (!hasOne(i + len, L)) suf[rowOff + i] = 1;
        } else if (i + len + 1 <= L && line[i + len] !== 1 && suf[nextOff + i + len + 1]) {
          suf[rowOff + i] = 1;
        }
      }
    }
  }

  const canEmpty = new Uint8Array(L);
  const canFill = new Uint8Array(L);

  // Mark cells that can be empty in some valid placement
  for (let i = 0; i < L; i++) {
    if (line[i] === 1) continue;
    for (let j = 0; j <= K; j++) {
      if (pre[j * stride + i] && suf[j * stride + i + 1]) {
        canEmpty[i] = 1;
        break;
      }
    }
  }

  // Difference array to mark cells covered by at least one valid clue placement
  const fillDiff = new Int32Array(L + 1);
  for (let j = 0; j < K; j++) {
    const len = clues[j];
    for (let start = 0; start <= L - len; start++) {
      const end = start + len;
      if (hasZero(start, end)) continue;
      // Check left boundary
      const leftOk = j === 0
        ? !hasOne(0, start)
        : start >= 1 && line[start - 1] !== 1 && pre[j * stride + start - 1] === 1;
      if (!leftOk) continue;
      // Check right boundary
      const rightOk = j === K - 1
        ? !hasOne(end, L)
        : end < L && line[end] !== 1 && suf[(j + 1) * stride + end + 1] === 1;
      if (!rightOk) continue;
      fillDiff[start]++;
      fillDiff[end]--;
    }
  }

  let running = 0;
  for (let i = 0; i < L; i++) {
    running += fillDiff[i];
    if (running > 0) canFill[i] = 1;
  }

  for (let i = 0; i < L; i++) {
    if (line[i] !== -1) continue;
    if (canFill[i] && !canEmpty[i]) {
      line[i] = 1;
      changed = true;
    } else if (canEmpty[i] && !canFill[i]) {
      line[i] = 0;
      changed = true;
    } else if (!canFill[i] && !canEmpty[i]) {
      return { changed: false, contradiction: true };
    }
  }

  return { changed, contradiction: false };
}

/**
 * Pure line-propagation Nonogram solver.
 * Returns the unique complete grid (0/1) if fully solvable by line logic alone,
 * or null if any cell remains ambiguous or contradictory.
 */
export function solveByLineLogic(
  rowClues: number[][],
  colClues: number[][],
  rows: number,
  cols: number
): number[] | null {
  const board = new Array<number>(rows * cols).fill(-1);
  const rowQueue = new Uint8Array(rows).fill(1);
  const colQueue = new Uint8Array(cols).fill(1);
  const line: number[] = [];

  let progress = true;
  while (progress) {
    progress = false;

    for (let r = 0; r < rows; r++) {
      if (!rowQueue[r]) continue;
      rowQueue[r] = 0;
      line.length = cols;
      const base = r * cols;
      for (let c = 0; c < cols; c++) line[c] = board[base + c];
      const before = line.slice();
      const res = deduceLine(line, rowClues[r]);
      if (res.contradiction) return null;
      if (res.changed) {
        progress = true;
        for (let c = 0; c < cols; c++) {
          if (line[c] !== before[c]) {
            board[base + c] = line[c];
            colQueue[c] = 1;
          }
        }
      }
    }

    for (let c = 0; c < cols; c++) {
      if (!colQueue[c]) continue;
      colQueue[c] = 0;
      line.length = rows;
      for (let r = 0; r < rows; r++) line[r] = board[r * cols + c];
      const before = line.slice();
      const res = deduceLine(line, colClues[c]);
      if (res.contradiction) return null;
      if (res.changed) {
        progress = true;
        for (let r = 0; r < rows; r++) {
          if (line[r] !== before[r]) {
            board[r * cols + c] = line[r];
            rowQueue[r] = 1;
          }
        }
      }
    }
  }

  for (let i = 0; i < board.length; i++) {
    if (board[i] === -1) return null;
  }
  return board;
}

function getPartialLineState(
  rowClues: number[][],
  colClues: number[][],
  rows: number,
  cols: number
): number[] | null {
  const board = new Array<number>(rows * cols).fill(-1);
  const rowQueue = new Uint8Array(rows).fill(1);
  const colQueue = new Uint8Array(cols).fill(1);
  const line: number[] = [];

  let progress = true;
  while (progress) {
    progress = false;
    for (let r = 0; r < rows; r++) {
      if (!rowQueue[r]) continue;
      rowQueue[r] = 0;
      line.length = cols;
      const base = r * cols;
      for (let c = 0; c < cols; c++) line[c] = board[base + c];
      const before = line.slice();
      const res = deduceLine(line, rowClues[r]);
      if (res.contradiction) return null;
      if (res.changed) {
        progress = true;
        for (let c = 0; c < cols; c++) {
          if (line[c] !== before[c]) {
            board[base + c] = line[c];
            colQueue[c] = 1;
          }
        }
      }
    }
    for (let c = 0; c < cols; c++) {
      if (!colQueue[c]) continue;
      colQueue[c] = 0;
      line.length = rows;
      for (let r = 0; r < rows; r++) line[r] = board[r * cols + c];
      const before = line.slice();
      const res = deduceLine(line, colClues[c]);
      if (res.contradiction) return null;
      if (res.changed) {
        progress = true;
        for (let r = 0; r < rows; r++) {
          if (line[r] !== before[r]) {
            board[r * cols + c] = line[r];
            rowQueue[r] = 1;
          }
        }
      }
    }
  }
  return board;
}

function reduceLineSegments(line: number[], rng: () => number, maxSegments: number): void {
  let attempts = 0;
  const L = line.length;
  while (attempts < 40 && countSegments(line) > maxSegments) {
    let merged = false;
    for (let i = 1; i < L - 1; i++) {
      if (line[i] === 0 && line[i - 1] === 1 && line[i + 1] === 1 && rng() < 0.75) {
        line[i] = 1;
        merged = true;
        break;
      }
    }
    if (!merged) {
      let minLen = Infinity;
      let minStart = -1;
      let cur = 0;
      let start = -1;
      for (let i = 0; i <= L; i++) {
        const v = i < L ? line[i] : 0;
        if (v === 1) {
          if (cur === 0) start = i;
          cur++;
        } else if (cur > 0) {
          if (cur < minLen) {
            minLen = cur;
            minStart = start;
          }
          cur = 0;
        }
      }
      if (minStart >= 0) {
        for (let i = minStart; i < minStart + minLen; i++) line[i] = 0;
      } else {
        break;
      }
    }
    attempts++;
  }
}

function clampSegments(grid: number[], rows: number, cols: number, rng: () => number, maxSegments: number): boolean {
  for (let pass = 0; pass < 12; pass++) {
    let changed = false;
    for (let r = 0; r < rows; r++) {
      const row = grid.slice(r * cols, r * cols + cols);
      if (countSegments(row) > maxSegments) {
        reduceLineSegments(row, rng, maxSegments);
        for (let c = 0; c < cols; c++) grid[r * cols + c] = row[c];
        changed = true;
      }
    }
    for (let c = 0; c < cols; c++) {
      const col = new Array<number>(rows);
      for (let r = 0; r < rows; r++) col[r] = grid[r * cols + c];
      if (countSegments(col) > maxSegments) {
        reduceLineSegments(col, rng, maxSegments);
        for (let r = 0; r < rows; r++) grid[r * cols + c] = col[r];
        changed = true;
      }
    }
    if (!changed) return true;
  }
  return checkAllSegments(grid, rows, cols, maxSegments);
}

function checkAllSegments(grid: number[], rows: number, cols: number, maxSegments: number): boolean {
  for (let r = 0; r < rows; r++) {
    if (countSegments(grid.slice(r * cols, r * cols + cols)) > maxSegments) return false;
  }
  const col = new Array<number>(rows);
  for (let c = 0; c < cols; c++) {
    for (let r = 0; r < rows; r++) col[r] = grid[r * cols + c];
    if (countSegments(col) > maxSegments) return false;
  }
  return true;
}

function generateRawCandidate(rows: number, cols: number, rng: () => number, density: number, maxSegments: number): number[] {
  const grid = new Array<number>(rows * cols);
  for (let i = 0; i < grid.length; i++) {
    grid[i] = rng() < density ? 1 : 0;
  }
  clampSegments(grid, rows, cols, rng, maxSegments);
  return grid;
}

function countFilled(grid: number[]): number {
  let c = 0;
  for (let i = 0; i < grid.length; i++) if (grid[i] === 1) c++;
  return c;
}

/**
 * Generate a deterministic, uniquely line-solvable Nonogram puzzle with
 * maxSegments enforced on BOTH rows and columns.
 */
export function buildPuzzle(seedNum: number, sizeKey: SizeKey): NonogramPuzzle {
  const { rows, cols } = SIZES[sizeKey];
  const rng = mulberry32(seedNum);
  const maxSegments = rows <= 5 ? 3 : 4;
  // Slightly higher density for larger boards yields much higher natural line-solvability
  const baseDensity = rows <= 5 ? 0.58 : rows <= 10 ? 0.62 : rows <= 15 ? 0.66 : 0.72;

  for (let attempt = 0; attempt < 40; attempt++) {
    const density = Math.min(0.84, baseDensity + Math.floor(attempt / 6) * 0.03);
    const grid = generateRawCandidate(rows, cols, rng, density, maxSegments);
    if (!checkAllSegments(grid, rows, cols, maxSegments)) continue;
    if (countFilled(grid) < Math.max(3, Math.floor(rows * 0.8))) continue;

    // Repair ambiguity by flipping up to 16 cells inside still-unknown lines while keeping maxSegments
    let solved = false;
    for (let fix = 0; fix < 16; fix++) {
      const { rowClues, colClues } = computeClues(grid, rows, cols);
      const partial = getPartialLineState(rowClues, colClues, rows, cols);
      if (!partial) break;
      const unknown: number[] = [];
      for (let i = 0; i < partial.length; i++) {
        if (partial[i] === -1) unknown.push(i);
      }
      if (unknown.length === 0) {
        solved = true;
        break;
      }

      // Try flipping an unknown cell that keeps both its row and col within maxSegments
      let flipped = false;
      const tries = Math.min(unknown.length, 10);
      for (let t = 0; t < tries; t++) {
        const idx = unknown[Math.floor(rng() * unknown.length)];
        const r = Math.floor(idx / cols);
        const c = idx % cols;
        const prev = grid[idx];
        grid[idx] = prev === 1 ? 0 : 1;

        const rowOk = countSegments(grid.slice(r * cols, r * cols + cols)) <= maxSegments;
        let colOk = false;
        if (rowOk) {
          const col = new Array<number>(rows);
          for (let rr = 0; rr < rows; rr++) col[rr] = grid[rr * cols + c];
          colOk = countSegments(col) <= maxSegments;
        }
        if (rowOk && colOk) {
          flipped = true;
          break;
        }
        grid[idx] = prev;
      }
      if (!flipped) break;
    }

    if (solved && countFilled(grid) > 0 && checkAllSegments(grid, rows, cols, maxSegments)) {
      const { rowClues, colClues } = computeClues(grid, rows, cols);
      return { solution: grid, rowClues, colClues, rows, cols };
    }
  }

  // Deterministic guaranteed-solvable fallback (blob + diagonal spine, clamped to maxSegments)
  const fallback = new Array<number>(rows * cols).fill(0);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (r === 0 || c === 0 || r === c || Math.abs(r - c) <= Math.floor(rows / 3)) {
        fallback[r * cols + c] = 1;
      }
    }
  }
  const { rowClues, colClues } = computeClues(fallback, rows, cols);
  return { solution: fallback, rowClues, colClues, rows, cols };
}

/** Verify victory by checking whether playerGrid satisfies ALL row and column clues. */
export function checkVictory(
  playerGrid: number[],
  rowClues: number[][],
  colClues: number[][],
  rows: number,
  cols: number
): boolean {
  return countMismatchedLines(playerGrid, rowClues, colClues, rows, cols) === 0;
}

function sameClues(a: number[], b: number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function countMismatchedLines(
  playerGrid: number[],
  rowClues: number[][],
  colClues: number[][],
  rows: number,
  cols: number
): number {
  let mismatches = 0;
  for (let r = 0; r < rows; r++) {
    const line = playerGrid.slice(r * cols, r * cols + cols);
    if (!sameClues(computeLineClues(line), rowClues[r])) mismatches++;
  }
  const col = new Array<number>(rows);
  for (let c = 0; c < cols; c++) {
    for (let r = 0; r < rows; r++) col[r] = playerGrid[r * cols + c];
    if (!sameClues(computeLineClues(col), colClues[c])) mismatches++;
  }
  return mismatches;
}

/**
 * Determine which clue indices on a single line are unambiguously completed.
 * Handles [0] strictly (only completed once every cell is marked with cross=2),
 * never marks clues completed when total filled cells exceed the clue sum,
 * and avoids double-matching runs from left and right.
 */
export function getLineCompletedClues(line: number[], clues: number[]): boolean[] {
  const result = new Array<boolean>(clues.length).fill(false);

  if (clues.length === 1 && clues[0] === 0) {
    result[0] = line.every((v) => v === 2);
    return result;
  }

  const runs = computeLineClues(line);
  if (sameClues(runs, clues)) {
    return result.fill(true);
  }

  let filledTotal = 0;
  let clueTotal = 0;
  for (let i = 0; i < line.length; i++) if (line[i] === 1) filledTotal++;
  for (let i = 0; i < clues.length; i++) clueTotal += clues[i];
  if (filledTotal > clueTotal) {
    return result;
  }

  // Match prefix runs bounded strictly by crosses (2) or line start
  let leftIdx = 0;
  let leftEnd = 0;
  let pos = 0;
  while (pos < line.length && leftIdx < clues.length) {
    while (pos < line.length && line[pos] === 2) pos++;
    if (pos >= line.length || line[pos] === 0) break;
    let len = 0;
    while (pos + len < line.length && line[pos + len] === 1) len++;
    const endedByBoundary = pos + len === line.length || line[pos + len] === 2;
    if (endedByBoundary && len === clues[leftIdx]) {
      result[leftIdx] = true;
      leftIdx++;
      pos += len;
      leftEnd = pos;
    } else {
      break;
    }
  }

  // Match suffix runs bounded strictly by crosses (2) or line end, without overlapping leftIdx or prefix cells
  let rightIdx = clues.length - 1;
  pos = line.length - 1;
  while (pos >= leftEnd && rightIdx >= leftIdx) {
    while (pos >= leftEnd && line[pos] === 2) pos--;
    if (pos < leftEnd || line[pos] === 0) break;
    let len = 0;
    while (pos - len >= leftEnd && line[pos - len] === 1) len++;
    const startIdx = pos - len + 1;
    const endedByBoundary = startIdx === 0 || line[startIdx - 1] === 2;
    if (endedByBoundary && len === clues[rightIdx]) {
      result[rightIdx] = true;
      rightIdx--;
      pos -= len;
    } else {
      break;
    }
  }

  return result;
}

/**
 * Only auto-fill remaining empty cells with crosses when the line's filled runs
 * ACTUALLY match the clue sequence (never for [0] lines or wrong runs).
 */
export function shouldAutofillLine(line: number[], clues: number[]): boolean {
  if (clues.length === 1 && clues[0] === 0) return false;
  if (!line.includes(0)) return false;
  return sameClues(computeLineClues(line), clues);
}
