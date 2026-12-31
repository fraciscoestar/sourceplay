import { mulberry32 } from './rng';

export type DifficultyKey = 'facil' | 'medio' | 'dificil' | 'experto';

export const DIFF_ORDER: readonly DifficultyKey[] = ['facil', 'medio', 'dificil', 'experto'];

export interface DifficultyConfig {
  label: string;
  sub: string;
  pieceSize: 4 | 5;
  allowFlip: boolean;
  lockedCount: number;
}

export const DIFFICULTIES: Record<DifficultyKey, DifficultyConfig> = {
  facil: {
    label: 'Fácil',
    sub: '5×4 · sin volteo',
    pieceSize: 4,
    allowFlip: false,
    lockedCount: 1,
  },
  medio: {
    label: 'Medio',
    sub: '5×6 · 6 pentominós',
    pieceSize: 5,
    allowFlip: true,
    lockedCount: 1,
  },
  dificil: {
    label: 'Difícil',
    sub: '6×8 · 8 pentominós',
    pieceSize: 5,
    allowFlip: true,
    lockedCount: 1,
  },
  experto: {
    label: 'Experto',
    sub: '12 pentominós',
    pieceSize: 5,
    allowFlip: true,
    lockedCount: 0,
  },
};

export type PentominoId =
  | 'F'
  | 'I'
  | 'L'
  | 'N'
  | 'P'
  | 'T'
  | 'U'
  | 'V'
  | 'W'
  | 'X'
  | 'Y'
  | 'Z';

export type TetrominoId = 'I4' | 'O4' | 'L4' | 'J4' | 'S4' | 'Z4';

export type PieceId = PentominoId | TetrominoId;

export const PENTOMINO_IDS: readonly PentominoId[] = [
  'F', 'I', 'L', 'N', 'P', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z',
];

export const TETROMINO_IDS: readonly TetrominoId[] = [
  'I4', 'O4', 'L4', 'J4', 'S4', 'Z4',
];

export interface Orientation {
  readonly cells: ReadonlyArray<readonly [number, number]>;
  readonly height: number;
  readonly width: number;
  readonly key: string;
}

export interface PieceMeta {
  readonly id: PieceId;
  readonly label: string;
  readonly size: 4 | 5;
  readonly rotations: readonly Orientation[];
  readonly allOrientations: readonly Orientation[];
}

export interface Placement {
  pieceId: PieceId;
  orientationIndex: number;
  r: number;
  c: number;
}

export interface PentominoPuzzle {
  rows: number;
  cols: number;
  /** 1 = blocked/carved hole, 0 = playable cell */
  blockers: Uint8Array;
  playableCount: number;
  pieces: PieceId[];
  pieceSize: 4 | 5;
  allowFlip: boolean;
  solution: Placement[];
  lockedPieces: Placement[];
  variantLabel: string;
}

export type PentominoHint =
  | { type: 'place'; placement: Placement; message: string }
  | { type: 'dead-end'; message: string };

export interface EvaluationResult {
  /** Index into board: pieceId or null */
  grid: Array<PieceId | null>;
  placedCount: number;
  totalPieces: number;
  coveredCount: number;
  playableCount: number;
  hasConflict: boolean;
  solved: boolean;
}

type CellCoord = readonly [number, number];

function normalizeCoords(raw: ReadonlyArray<CellCoord>): Orientation {
  let minR = Infinity;
  let minC = Infinity;
  for (let i = 0; i < raw.length; i++) {
    if (raw[i][0] < minR) minR = raw[i][0];
    if (raw[i][1] < minC) minC = raw[i][1];
  }
  const shifted: Array<[number, number]> = raw.map(([r, c]) => [r - minR, c - minC]);
  shifted.sort((a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]));
  let maxR = 0;
  let maxC = 0;
  let key = '';
  for (let i = 0; i < shifted.length; i++) {
    const [r, c] = shifted[i];
    if (r > maxR) maxR = r;
    if (c > maxC) maxC = c;
    key += (i > 0 ? ';' : '') + r + ',' + c;
  }
  return { cells: shifted, height: maxR + 1, width: maxC + 1, key };
}

function buildPieceMeta(id: PieceId, label: string, size: 4 | 5, base: ReadonlyArray<CellCoord>): PieceMeta {
  const rotMap = new Map<string, Orientation>();
  const rotations: Orientation[] = [];
  let cur: ReadonlyArray<CellCoord> = base;
  for (let k = 0; k < 4; k++) {
    const ori = normalizeCoords(cur);
    if (!rotMap.has(ori.key)) {
      rotMap.set(ori.key, ori);
      rotations.push(ori);
    }
    cur = ori.cells.map(([r, c]) => [c, -r]);
  }

  const allMap = new Map<string, Orientation>(rotMap);
  const allOrientations: Orientation[] = rotations.slice();
  const flippedBase: ReadonlyArray<CellCoord> = base.map(([r, c]) => [r, -c]);
  cur = flippedBase;
  for (let k = 0; k < 4; k++) {
    const ori = normalizeCoords(cur);
    if (!allMap.has(ori.key)) {
      allMap.set(ori.key, ori);
      allOrientations.push(ori);
    }
    cur = ori.cells.map(([r, c]) => [c, -r]);
  }

  return { id, label, size, rotations, allOrientations };
}

export const PIECE_DEFS: Record<PieceId, PieceMeta> = {
  // 12 classic pentominoes
  F: buildPieceMeta('F', 'F', 5, [[0, 1], [0, 2], [1, 0], [1, 1], [2, 1]]),
  I: buildPieceMeta('I', 'I', 5, [[0, 0], [0, 1], [0, 2], [0, 3], [0, 4]]),
  L: buildPieceMeta('L', 'L', 5, [[0, 0], [1, 0], [2, 0], [3, 0], [3, 1]]),
  N: buildPieceMeta('N', 'N', 5, [[0, 1], [1, 0], [1, 1], [2, 0], [3, 0]]),
  P: buildPieceMeta('P', 'P', 5, [[0, 0], [0, 1], [1, 0], [1, 1], [2, 0]]),
  T: buildPieceMeta('T', 'T', 5, [[0, 0], [0, 1], [0, 2], [1, 1], [2, 1]]),
  U: buildPieceMeta('U', 'U', 5, [[0, 0], [0, 2], [1, 0], [1, 1], [1, 2]]),
  V: buildPieceMeta('V', 'V', 5, [[0, 0], [1, 0], [2, 0], [2, 1], [2, 2]]),
  W: buildPieceMeta('W', 'W', 5, [[0, 0], [1, 0], [1, 1], [2, 1], [2, 2]]),
  X: buildPieceMeta('X', 'X', 5, [[0, 1], [1, 0], [1, 1], [1, 2], [2, 1]]),
  Y: buildPieceMeta('Y', 'Y', 5, [[0, 1], [1, 0], [1, 1], [2, 1], [3, 1]]),
  Z: buildPieceMeta('Z', 'Z', 5, [[0, 0], [0, 1], [1, 1], [2, 1], [2, 2]]),
  // 6 parity-balanced one-sided tetrominoes for 5x4 rotation-only Facil
  I4: buildPieceMeta('I4', 'I', 4, [[0, 0], [0, 1], [0, 2], [0, 3]]),
  O4: buildPieceMeta('O4', 'O', 4, [[0, 0], [0, 1], [1, 0], [1, 1]]),
  L4: buildPieceMeta('L4', 'L', 4, [[0, 0], [1, 0], [2, 0], [2, 1]]),
  J4: buildPieceMeta('J4', 'J', 4, [[0, 1], [1, 1], [2, 1], [2, 0]]),
  S4: buildPieceMeta('S4', 'S', 4, [[0, 1], [0, 2], [1, 0], [1, 1]]),
  Z4: buildPieceMeta('Z4', 'Z', 4, [[0, 0], [0, 1], [1, 1], [1, 2]]),
};

export function getAllowedOrientations(pieceId: PieceId, allowFlip: boolean): readonly Orientation[] {
  const def = PIECE_DEFS[pieceId];
  return allowFlip ? def.allOrientations : def.rotations;
}

export function findOrientationIndex(
  pieceId: PieceId,
  rawCells: ReadonlyArray<CellCoord>,
  allowFlip: boolean
): number {
  const target = normalizeCoords(rawCells);
  const oris = getAllowedOrientations(pieceId, allowFlip);
  for (let i = 0; i < oris.length; i++) {
    if (oris[i].key === target.key) return i;
  }
  return 0;
}

export function rotateOrientationIndex(
  pieceId: PieceId,
  oriIdx: number,
  allowFlip: boolean,
  clockwise: boolean
): number {
  const oris = getAllowedOrientations(pieceId, allowFlip);
  const ori = oris[oriIdx % oris.length];
  const rotated: ReadonlyArray<CellCoord> = clockwise
    ? ori.cells.map(([r, c]) => [c, -r])
    : ori.cells.map(([r, c]) => [-c, r]);
  return findOrientationIndex(pieceId, rotated, allowFlip);
}

export function flipOrientationIndex(
  pieceId: PieceId,
  oriIdx: number,
  allowFlip: boolean,
  axis: 'horizontal' | 'vertical'
): number {
  if (!allowFlip) return oriIdx;
  const oris = getAllowedOrientations(pieceId, allowFlip);
  const ori = oris[oriIdx % oris.length];
  const flipped: ReadonlyArray<CellCoord> =
    axis === 'horizontal'
      ? ori.cells.map(([r, c]) => [r, -c])
      : ori.cells.map(([r, c]) => [-r, c]);
  return findOrientationIndex(pieceId, flipped, allowFlip);
}

/** Occupied cell offset closest to the piece's centroid (keeps label solidly inside the tile). */
export function getLabelCellOffset(cells: ReadonlyArray<CellCoord>): CellCoord {
  let sumR = 0;
  let sumC = 0;
  for (let i = 0; i < cells.length; i++) {
    sumR += cells[i][0];
    sumC += cells[i][1];
  }
  const avgR = sumR / cells.length;
  const avgC = sumC / cells.length;
  let best = cells[0];
  let bestDist = Infinity;
  for (let i = 0; i < cells.length; i++) {
    const [r, c] = cells[i];
    const dist = Math.abs(r - avgR) + Math.abs(c - avgC);
    if (
      dist < bestDist - 1e-9 ||
      (Math.abs(dist - bestDist) <= 1e-9 && (r < best[0] || (r === best[0] && c < best[1])))
    ) {
      bestDist = dist;
      best = cells[i];
    }
  }
  return best;
}

export function canPlace(
  puzzle: PentominoPuzzle,
  grid: ReadonlyArray<PieceId | null>,
  placement: Placement
): boolean {
  const oris = getAllowedOrientations(placement.pieceId, puzzle.allowFlip);
  const ori = oris[placement.orientationIndex];
  if (!ori) return false;
  const { rows, cols, blockers } = puzzle;
  for (let i = 0; i < ori.cells.length; i++) {
    const rr = placement.r + ori.cells[i][0];
    const cc = placement.c + ori.cells[i][1];
    if (rr < 0 || rr >= rows || cc < 0 || cc >= cols) return false;
    const idx = rr * cols + cc;
    if (blockers[idx] === 1) return false;
    if (grid[idx] !== null) return false;
  }
  return true;
}

export function evaluateBoard(
  puzzle: PentominoPuzzle,
  placements: ReadonlyArray<Placement>
): EvaluationResult {
  const total = puzzle.rows * puzzle.cols;
  const grid = new Array<PieceId | null>(total).fill(null);
  const seen = new Set<PieceId>();
  let hasConflict = false;
  let coveredCount = 0;

  for (let p = 0; p < placements.length; p++) {
    const pl = placements[p];
    if (seen.has(pl.pieceId)) hasConflict = true;
    seen.add(pl.pieceId);
    const oris = getAllowedOrientations(pl.pieceId, puzzle.allowFlip);
    const ori = oris[pl.orientationIndex];
    if (!ori) {
      hasConflict = true;
      continue;
    }
    for (let i = 0; i < ori.cells.length; i++) {
      const rr = pl.r + ori.cells[i][0];
      const cc = pl.c + ori.cells[i][1];
      if (rr < 0 || rr >= puzzle.rows || cc < 0 || cc >= puzzle.cols) {
        hasConflict = true;
        continue;
      }
      const idx = rr * puzzle.cols + cc;
      if (puzzle.blockers[idx] === 1 || grid[idx] !== null) {
        hasConflict = true;
        continue;
      }
      grid[idx] = pl.pieceId;
      coveredCount++;
    }
  }

  const solved =
    !hasConflict &&
    seen.size === puzzle.pieces.length &&
    coveredCount === puzzle.playableCount;

  return {
    grid,
    placedCount: seen.size,
    totalPieces: puzzle.pieces.length,
    coveredCount,
    playableCount: puzzle.playableCount,
    hasConflict,
    solved,
  };
}

/** Fast necessary-condition check on remaining empty playable cells. */
function checkComponentsFeasible(
  rows: number,
  cols: number,
  blockedOrFilled: Uint8Array,
  pieceSize: 4 | 5,
  candidatePieces: ReadonlyArray<PieceId>,
  neededPieces: number
): boolean {
  const total = rows * cols;
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  let totalAbsDiff = 0;

  for (let start = 0; start < total; start++) {
    if (blockedOrFilled[start] === 1 || visited[start] === 1) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    visited[start] = 1;
    let black = 0;
    let white = 0;

    while (head < tail) {
      const cur = queue[head++];
      const r = (cur / cols) | 0;
      const c = cur - r * cols;
      if ((r + c) & 1) black++;
      else white++;

      if (r > 0) {
        const nb = cur - cols;
        if (blockedOrFilled[nb] === 0 && visited[nb] === 0) {
          visited[nb] = 1;
          queue[tail++] = nb;
        }
      }
      if (r + 1 < rows) {
        const nb = cur + cols;
        if (blockedOrFilled[nb] === 0 && visited[nb] === 0) {
          visited[nb] = 1;
          queue[tail++] = nb;
        }
      }
      if (c > 0) {
        const nb = cur - 1;
        if (blockedOrFilled[nb] === 0 && visited[nb] === 0) {
          visited[nb] = 1;
          queue[tail++] = nb;
        }
      }
      if (c + 1 < cols) {
        const nb = cur + 1;
        if (blockedOrFilled[nb] === 0 && visited[nb] === 0) {
          visited[nb] = 1;
          queue[tail++] = nb;
        }
      }
    }

    if (tail % pieceSize !== 0) return false;
    totalAbsDiff += Math.abs(black - white);
  }

  // Exact checkerboard parity bound.
  if (pieceSize === 4) {
    // Our tetromino set {I4,O4,L4,J4,S4,Z4} is all (2,2) balanced.
    if (totalAbsDiff !== 0) return false;
  } else {
    // Each non-X pentomino shifts (b-w) by at most 1; X shifts it by at most 3.
    const hasX = candidatePieces.indexOf('X') !== -1;
    const maxDiff = neededPieces + (hasX ? 2 : 0);
    if (totalAbsDiff > maxDiff) return false;
  }
  return true;
}

interface DlxResult {
  solved: boolean;
  hitLimit: boolean;
  placements: Placement[];
}

/**
 * Allocation-free Knuth's Algorithm X / Dancing Links (DLX) using Int32Array buffers.
 * Finds one exact cover packing all `remainingPieces` onto all 0-cells of `occupied`.
 */
function solveWithDLX(
  rows: number,
  cols: number,
  occupied: Uint8Array,
  candidatePieces: ReadonlyArray<PieceId>,
  pieceSize: 4 | 5,
  allowFlip: boolean,
  rng: (() => number) | null,
  maxNodes: number,
  piecesOptional: boolean = false
): DlxResult {
  const K = candidatePieces.length;
  const totalBoard = rows * cols;
  const cellToCol = new Int32Array(totalBoard).fill(-1);
  let M = 0;
  for (let i = 0; i < totalBoard; i++) {
    if (occupied[i] === 0) {
      cellToCol[i] = K + M + 1; // 1-indexed DLX column
      M++;
    }
  }

  if (K === 0) {
    return { solved: M === 0, hitLimit: false, placements: [] };
  }
  if (M % pieceSize !== 0) {
    return { solved: false, hitLimit: false, placements: [] };
  }
  const neededPieces = M / pieceSize;
  if (piecesOptional ? K < neededPieces : K !== neededPieces) {
    return { solved: false, hitLimit: false, placements: [] };
  }
  if (!checkComponentsFeasible(rows, cols, occupied, pieceSize, candidatePieces, neededPieces)) {
    return { solved: false, hitLimit: false, placements: [] };
  }

  const numCols = K + M;
  const stride = pieceSize + 1;

  // Count upper bound of rows accurately to allocate typed arrays once.
  let maxRows = 0;
  for (let p = 0; p < K; p++) {
    const oris = getAllowedOrientations(candidatePieces[p], allowFlip);
    for (let o = 0; o < oris.length; o++) {
      const h = oris[o].height;
      const w = oris[o].width;
      if (h <= rows && w <= cols) {
        maxRows += (rows - h + 1) * (cols - w + 1);
      }
    }
  }

  const rowPieceIdx = new Int32Array(maxRows);
  const rowOriIdx = new Int32Array(maxRows);
  const rowR = new Int32Array(maxRows);
  const rowC = new Int32Array(maxRows);
  const rowColsFlat = new Int32Array(maxRows * stride);

  let numRows = 0;
  for (let p = 0; p < K; p++) {
    const pid = candidatePieces[p];
    const pCol = p + 1;
    const oris = getAllowedOrientations(pid, allowFlip);
    for (let o = 0; o < oris.length; o++) {
      const ori = oris[o];
      const maxR = rows - ori.height;
      const maxC = cols - ori.width;
      const cells = ori.cells;
      for (let r = 0; r <= maxR; r++) {
        for (let c = 0; c <= maxC; c++) {
          let fits = true;
          const baseOffset = numRows * stride;
          rowColsFlat[baseOffset] = pCol;
          for (let j = 0; j < pieceSize; j++) {
            const rr = r + cells[j][0];
            const cc = c + cells[j][1];
            const bIdx = rr * cols + cc;
            if (occupied[bIdx] === 1) {
              fits = false;
              break;
            }
            rowColsFlat[baseOffset + 1 + j] = cellToCol[bIdx];
          }
          if (fits) {
            rowPieceIdx[numRows] = p;
            rowOriIdx[numRows] = o;
            rowR[numRows] = r;
            rowC[numRows] = c;
            numRows++;
          }
        }
      }
    }
  }

  if (numRows < neededPieces) {
    return { solved: false, hitLimit: false, placements: [] };
  }

  // Build row insertion order (shuffled with rng for diverse seeded solutions).
  const rowOrder = new Int32Array(numRows);
  for (let i = 0; i < numRows; i++) rowOrder[i] = i;
  if (rng) {
    for (let i = numRows - 1; i > 0; i--) {
      const j = (rng() * (i + 1)) | 0;
      const tmp = rowOrder[i];
      rowOrder[i] = rowOrder[j];
      rowOrder[j] = tmp;
    }
  }

  const nodeCapacity = numCols + 1 + numRows * stride;
  const L = new Int32Array(nodeCapacity);
  const R = new Int32Array(nodeCapacity);
  const U = new Int32Array(nodeCapacity);
  const D = new Int32Array(nodeCapacity);
  const col = new Int32Array(nodeCapacity);
  const rowId = new Int32Array(nodeCapacity);
  const colSize = new Int32Array(numCols + 1);

  // Initialize circular column header list; secondary piece columns stay self-linked.
  if (piecesOptional) {
    for (let c = 1; c <= K; c++) {
      L[c] = c;
      R[c] = c;
      U[c] = c;
      D[c] = c;
      col[c] = c;
      colSize[c] = 0;
    }
    L[0] = numCols;
    R[0] = K + 1;
    U[0] = 0;
    D[0] = 0;
    col[0] = 0;
    for (let c = K + 1; c <= numCols; c++) {
      L[c] = c === K + 1 ? 0 : c - 1;
      R[c] = c === numCols ? 0 : c + 1;
      U[c] = c;
      D[c] = c;
      col[c] = c;
      colSize[c] = 0;
    }
  } else {
    for (let c = 0; c <= numCols; c++) {
      L[c] = c === 0 ? numCols : c - 1;
      R[c] = c === numCols ? 0 : c + 1;
      U[c] = c;
      D[c] = c;
      col[c] = c;
      colSize[c] = 0;
    }
  }

  let nodeCount = numCols + 1;
  for (let idx = 0; idx < numRows; idx++) {
    const rid = rowOrder[idx];
    const baseOffset = rid * stride;
    let firstNode = -1;
    for (let j = 0; j < stride; j++) {
      const c = rowColsFlat[baseOffset + j];
      const n = nodeCount++;
      col[n] = c;
      rowId[n] = rid;
      colSize[c]++;

      // Insert at bottom of column c.
      U[n] = U[c];
      D[n] = c;
      D[U[c]] = n;
      U[c] = n;

      if (firstNode === -1) {
        firstNode = n;
        L[n] = n;
        R[n] = n;
      } else {
        L[n] = L[firstNode];
        R[n] = firstNode;
        R[L[firstNode]] = n;
        L[firstNode] = n;
      }
    }
  }

  // Quick zero-column check on primary columns before searching.
  const firstPrimary = piecesOptional ? K + 1 : 1;
  for (let c = firstPrimary; c <= numCols; c++) {
    if (colSize[c] === 0) {
      return { solved: false, hitLimit: false, placements: [] };
    }
  }

  const solutionRows = new Int32Array(K);
  let solutionLen = 0;
  let nodesVisited = 0;
  let hitLimit = false;

  function cover(c: number): void {
    R[L[c]] = R[c];
    L[R[c]] = L[c];
    for (let i = D[c]; i !== c; i = D[i]) {
      for (let j = R[i]; j !== i; j = R[j]) {
        U[D[j]] = U[j];
        D[U[j]] = D[j];
        colSize[col[j]]--;
      }
    }
  }

  function uncover(c: number): void {
    for (let i = U[c]; i !== c; i = U[i]) {
      for (let j = L[i]; j !== i; j = L[j]) {
        colSize[col[j]]++;
        U[D[j]] = j;
        D[U[j]] = j;
      }
    }
    R[L[c]] = c;
    L[R[c]] = c;
  }

  function search(depth: number): boolean {
    if (R[0] === 0) {
      solutionLen = depth;
      return true;
    }
    if (++nodesVisited > maxNodes) {
      hitLimit = true;
      return false;
    }

    let bestC = R[0];
    let bestSize = colSize[bestC];
    if (bestSize > 0) {
      for (let c = R[bestC]; c !== 0; c = R[c]) {
        const s = colSize[c];
        if (s < bestSize) {
          bestSize = s;
          bestC = c;
          if (s === 0) break;
        }
      }
    }
    if (bestSize === 0) return false;

    cover(bestC);
    for (let r = D[bestC]; r !== bestC; r = D[r]) {
      solutionRows[depth] = rowId[r];
      for (let j = R[r]; j !== r; j = R[j]) {
        cover(col[j]);
      }
      if (search(depth + 1)) return true;
      for (let j = L[r]; j !== r; j = L[j]) {
        uncover(col[j]);
      }
      if (hitLimit) break;
    }
    uncover(bestC);
    return false;
  }

  const solved = search(0);
  if (!solved) {
    return { solved: false, hitLimit, placements: [] };
  }

  const placements: Placement[] = new Array(solutionLen);
  for (let i = 0; i < solutionLen; i++) {
    const rid = solutionRows[i];
    placements[i] = {
      pieceId: candidatePieces[rowPieceIdx[rid]],
      orientationIndex: rowOriIdx[rid],
      r: rowR[rid],
      c: rowC[rid],
    };
  }
  return { solved: true, hitLimit: false, placements };
}

function shuffle<T>(arr: T[], rng: () => number): T[] {
  const out = arr.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = (rng() * (i + 1)) | 0;
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

function makeBlockers(rows: number, cols: number, holes: ReadonlyArray<CellCoord>): Uint8Array<ArrayBuffer> {
  const b = new Uint8Array(rows * cols);
  for (let i = 0; i < holes.length; i++) {
    b[holes[i][0] * cols + holes[i][1]] = 1;
  }
  return b;
}

function generateSymmetricHoles6x8(rng: () => number): Array<CellCoord> {
  // Top-left 3x4 quadrant: every pair of distinct cells mirrors 4-way to 8 distinct blockers.
  const quad: CellCoord[] = [];
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 4; c++) quad.push([r, c]);
  }
  const picked = shuffle(quad, rng);
  const a = picked[0];
  const b = picked[1];
  return [
    [a[0], a[1]], [a[0], 7 - a[1]], [5 - a[0], a[1]], [5 - a[0], 7 - a[1]],
    [b[0], b[1]], [b[0], 7 - b[1]], [5 - b[0], b[1]], [5 - b[0], 7 - b[1]],
  ];
}

// Curated symmetric 4-hole patterns for 8x8 (center 2x2 is always guaranteed solvable fallback).
const EXPERT_8X8_HOLE_PATTERNS: ReadonlyArray<ReadonlyArray<CellCoord>> = [
  [[3, 3], [3, 4], [4, 3], [4, 4]], // classic center 2x2
  [[0, 0], [0, 7], [7, 0], [7, 7]], // 4 corners
  [[1, 1], [1, 6], [6, 1], [6, 6]], // inner corners
  [[2, 2], [2, 5], [5, 2], [5, 5]], // diamond ring
  [[0, 3], [0, 4], [7, 3], [7, 4]], // top/bottom center notches
  [[3, 0], [4, 0], [3, 7], [4, 7]], // left/right center notches
  [[2, 3], [3, 5], [5, 4], [4, 2]], // pinwheel
  [[1, 3], [3, 6], [6, 4], [4, 1]], // wide pinwheel
];

function solveRandomized(
  rows: number,
  cols: number,
  blockers: Uint8Array,
  pieces: ReadonlyArray<PieceId>,
  pieceSize: 4 | 5,
  allowFlip: boolean,
  rng: () => number,
  maxNodesPerTry: number,
  maxTries: number,
  piecesOptional: boolean = false
): Placement[] | null {
  for (let t = 0; t < maxTries; t++) {
    const res = solveWithDLX(rows, cols, blockers, pieces, pieceSize, allowFlip, rng, maxNodesPerTry, piecesOptional);
    if (res.solved) return res.placements;
    if (!res.hitLimit) return null; // Mathematically proven unsolvable for this configuration.
  }
  return null;
}

export function generatePentominoPuzzle(seedNum: number, difficulty: DifficultyKey): PentominoPuzzle {
  const rng = mulberry32(seedNum ^ 0x51F2A93D);

  if (difficulty === 'facil') {
    const rows = 4;
    const cols = 5;
    const blockers = new Uint8Array(rows * cols);
    const pool = shuffle(TETROMINO_IDS.slice(), rng);
    let solution = solveRandomized(rows, cols, blockers, pool, 4, false, rng, 5000, 6, true);
    if (!solution) {
      solution = solveWithDLX(rows, cols, blockers, ['I4', 'O4', 'L4', 'J4', 'S4'], 4, false, null, 20000).placements;
    }
    const chosen: PieceId[] = solution.map((p) => p.pieceId).sort();
    const lockIdx = (rng() * solution.length) | 0;
    const lockedPieces = [solution[lockIdx]];
    return {
      rows,
      cols,
      blockers,
      playableCount: 20,
      pieces: chosen,
      pieceSize: 4,
      allowFlip: false,
      solution,
      lockedPieces,
      variantLabel: '5×4 · sin volteo',
    };
  }

  if (difficulty === 'medio') {
    const rows = 5;
    const cols = 6;
    const blockers = new Uint8Array(rows * cols);
    const pool = shuffle(PENTOMINO_IDS.slice(), rng);
    let solution = solveRandomized(rows, cols, blockers, pool, 5, true, rng, 4000, 10, true);
    if (!solution) {
      solution = solveWithDLX(rows, cols, blockers, ['F', 'I', 'L', 'P', 'T', 'U'], 5, true, null, 100000).placements;
    }
    const chosen: PieceId[] = solution.map((p) => p.pieceId).sort();
    const lockIdx = (rng() * solution.length) | 0;
    const lockedPieces = [solution[lockIdx]];
    return {
      rows,
      cols,
      blockers,
      playableCount: 30,
      pieces: chosen,
      pieceSize: 5,
      allowFlip: true,
      solution,
      lockedPieces,
      variantLabel: '5×6 · 6 pentominós',
    };
  }

  if (difficulty === 'dificil') {
    const rows = 6;
    const cols = 8;
    let blockers = new Uint8Array(rows * cols);
    let solution: Placement[] | null = null;

    for (let hTry = 0; hTry < 20 && !solution; hTry++) {
      const candBlockers = makeBlockers(rows, cols, generateSymmetricHoles6x8(rng));
      if (!checkComponentsFeasible(rows, cols, candBlockers, 5, PENTOMINO_IDS, 8)) {
        continue;
      }
      const pool = shuffle(PENTOMINO_IDS.slice(), rng);
      const sol = solveRandomized(rows, cols, candBlockers, pool, 5, true, rng, 4000, 4, true);
      if (sol) {
        blockers = candBlockers;
        solution = sol;
        break;
      }
    }
    if (!solution) {
      // Pure 5x8 block inside 6x8 (bottom row blocked) guaranteed always solvable.
      blockers = makeBlockers(rows, cols, [
        [5, 0], [5, 1], [5, 2], [5, 3], [5, 4], [5, 5], [5, 6], [5, 7],
      ]);
      solution = solveWithDLX(rows, cols, blockers, PENTOMINO_IDS, 5, true, rng, 200000, true).placements;
    }

    const chosen: PieceId[] = solution.map((p) => p.pieceId).sort();
    const lockIdx = (rng() * solution.length) | 0;
    const lockedPieces = [solution[lockIdx]];
    return {
      rows,
      cols,
      blockers,
      playableCount: 40,
      pieces: chosen,
      pieceSize: 5,
      allowFlip: true,
      solution,
      lockedPieces,
      variantLabel: '6×8 · 8 huecos',
    };
  }

  // Experto: all 12 classic pentominoes (60 cells).
  const allPieces: PieceId[] = PENTOMINO_IDS.slice();
  const isEvenSeed = (seedNum >>> 0) % 2 === 0;

  if (isEvenSeed) {
    const rows = 6;
    const cols = 10;
    const blockers = new Uint8Array(rows * cols);
    let solution = solveRandomized(rows, cols, blockers, allPieces, 5, true, rng, 4000, 35);
    if (!solution) {
      solution = solveWithDLX(rows, cols, blockers, allPieces, 5, true, null, 500000).placements;
    }
    return {
      rows,
      cols,
      blockers,
      playableCount: 60,
      pieces: allPieces,
      pieceSize: 5,
      allowFlip: true,
      solution,
      lockedPieces: [],
      variantLabel: '6×10 · 12 pentominós',
    };
  }

  // Odd seeds: 8x8 with 4 symmetric carved blocker holes.
  const rows = 8;
  const cols = 8;
  const patternOrder = shuffle(EXPERT_8X8_HOLE_PATTERNS.slice(), rng);
  let blockers = new Uint8Array(rows * cols);
  let solution: Placement[] | null = null;
  for (let i = 0; i < patternOrder.length; i++) {
    const cand = makeBlockers(rows, cols, patternOrder[i]);
    const sol = solveRandomized(rows, cols, cand, allPieces, 5, true, rng, 4000, 12);
    if (sol) {
      blockers = cand;
      solution = sol;
      break;
    }
  }
  if (!solution) {
    // Classic center 2x2 is mathematically guaranteed solvable (65 distinct solutions).
    blockers = makeBlockers(rows, cols, EXPERT_8X8_HOLE_PATTERNS[0]);
    solution = solveWithDLX(rows, cols, blockers, allPieces, 5, true, null, 500000).placements;
  }
  return {
    rows,
    cols,
    blockers,
    playableCount: 60,
    pieces: allPieces,
    pieceSize: 5,
    allowFlip: true,
    solution,
    lockedPieces: [],
    variantLabel: '8×8 · 4 huecos',
  };
}

function getPlacementCellKey(puzzle: PentominoPuzzle, pl: Placement): string {
  const ori = getAllowedOrientations(pl.pieceId, puzzle.allowFlip)[pl.orientationIndex];
  if (!ori) return '';
  const idxs = ori.cells.map(([dr, dc]) => (pl.r + dr) * puzzle.cols + (pl.c + dc));
  idxs.sort((a, b) => a - b);
  return `${pl.pieceId}:${idxs.join(',')}`;
}

export function getPentominoHint(
  puzzle: PentominoPuzzle,
  currentPlacements: ReadonlyArray<Placement>
): PentominoHint | null {
  const ev = evaluateBoard(puzzle, currentPlacements);
  if (ev.solved) return null;
  if (ev.hasConflict) {
    return {
      type: 'dead-end',
      message: 'Hay piezas superpuestas — retira alguna pieza o usa Deshacer',
    };
  }

  const placedIds = new Set<PieceId>(currentPlacements.map((p) => p.pieceId));
  const remainingPieces = puzzle.pieces.filter((id) => !placedIds.has(id));
  if (remainingPieces.length === 0) return null;

  // Fast path: if every placed piece matches puzzle.solution exactly, offer the next solution piece.
  const solKeys = new Set(puzzle.solution.map((pl) => getPlacementCellKey(puzzle, pl)));
  const matchesSolution = currentPlacements.every((pl) => solKeys.has(getPlacementCellKey(puzzle, pl)));
  if (matchesSolution) {
    const next = puzzle.solution.find((pl) => !placedIds.has(pl.pieceId));
    if (next) {
      return {
        type: 'place',
        placement: { ...next },
        message: `Prueba a colocar la pieza ${PIECE_DEFS[next.pieceId].label} aquí.`,
      };
    }
  }

  // General path: run DLX from the player's actual remaining empty board.
  const occupied = new Uint8Array(puzzle.rows * puzzle.cols);
  for (let i = 0; i < occupied.length; i++) {
    occupied[i] = puzzle.blockers[i] === 1 || ev.grid[i] !== null ? 1 : 0;
  }

  const res = solveWithDLX(
    puzzle.rows,
    puzzle.cols,
    occupied,
    remainingPieces,
    puzzle.pieceSize,
    puzzle.allowFlip,
    null,
    400000
  );

  if (res.solved && res.placements.length > 0) {
    const pick = res.placements[0];
    return {
      type: 'place',
      placement: pick,
      message: `Prueba a colocar la pieza ${PIECE_DEFS[pick.pieceId].label} aquí.`,
    };
  }

  return {
    type: 'dead-end',
    message: 'Sin solución desde aquí — retira alguna pieza o usa Deshacer',
  };
}
