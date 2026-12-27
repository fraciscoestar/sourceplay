export type DifficultyKey = 'facil' | 'medio' | 'dificil' | 'experto';

export interface BoardSize {
  label: string;
  hint: string;
  cols: number;
  rows: number;
}

export const SIZES: Record<DifficultyKey, BoardSize> = {
  facil: {
    label: 'Fácil',
    hint: '3×3',
    cols: 3,
    rows: 3,
  },
  medio: {
    label: 'Medio',
    hint: '4×4',
    cols: 4,
    rows: 4,
  },
  dificil: {
    label: 'Difícil',
    hint: '6×5',
    cols: 6,
    rows: 5,
  },
  experto: {
    label: 'Experto',
    hint: '7×7',
    cols: 7,
    rows: 7,
  },
};

export const SIZE_ORDER: DifficultyKey[] = ['facil', 'medio', 'dificil', 'experto'];

/**
 * Checks if a flat sliding puzzle configuration (0 = empty) is mathematically solvable
 * relative to the standard goal [1, 2, ..., rows*cols-1, 0].
 */
export function isSolvable(board: number[], rows: number, cols: number): boolean {
  const size = rows * cols;
  if (rows < 2 || cols < 2 || board.length !== size) return false;

  const seen = new Uint8Array(size);
  let emptyIndex = -1;
  for (let i = 0; i < size; i++) {
    const v = board[i];
    if (!Number.isInteger(v) || v < 0 || v >= size || seen[v]) return false;
    seen[v] = 1;
    if (v === 0) emptyIndex = i;
  }
  if (emptyIndex === -1) return false;

  let inversions = 0;
  for (let i = 0; i < size; i++) {
    const a = board[i];
    if (a === 0) continue;
    for (let j = i + 1; j < size; j++) {
      const b = board[j];
      if (b !== 0 && a > b) inversions++;
    }
  }

  if (cols % 2 === 1) {
    return inversions % 2 === 0;
  }

  const emptyRowFromBottom = rows - Math.floor(emptyIndex / cols);
  return (inversions + emptyRowFromBottom) % 2 === 1;
}

/**
 * Generates a uniformly random, deterministically solvable sliding puzzle board
 * via Fisher-Yates shuffle + parity correction (never returns an already-solved board).
 */
export function generatePuzzle(
  rows: number,
  cols: number,
  rng: () => number
): { board: number[]; emptyIndex: number } {
  const size = rows * cols;
  const board = Array.from({ length: size }, (_, i) => i);

  for (let attempt = 0; attempt < 20; attempt++) {
    for (let i = size - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = board[i];
      board[i] = board[j];
      board[j] = tmp;
    }

    if (!isSolvable(board, rows, cols)) {
      // Swap the first two non-zero tiles to flip inversion parity
      let first = -1;
      let second = -1;
      for (let i = 0; i < size; i++) {
        if (board[i] !== 0) {
          if (first === -1) first = i;
          else {
            second = i;
            break;
          }
        }
      }
      const tmp = board[first];
      board[first] = board[second];
      board[second] = tmp;
    }

    if (!isSolved(board)) {
      return { board, emptyIndex: board.indexOf(0) };
    }
  }

  // Deterministic non-solved fallback (swap last two tiles into valid state after 1 legal move)
  const fallback = Array.from({ length: size }, (_, i) => (i === size - 1 ? 0 : i + 1));
  fallback[size - 1] = fallback[size - 2];
  fallback[size - 2] = 0;
  return { board: fallback, emptyIndex: size - 2 };
}

/**
 * Returns the 1D index positions of tiles adjacent to the empty space (0)
 * that can be slid into the empty space in a single step.
 */
export function getMovableTiles(emptyIndex: number, rows: number, cols: number): number[] {
  const moves: number[] = [];
  const r = Math.floor(emptyIndex / cols);
  const c = emptyIndex % cols;

  if (r > 0) moves.push((r - 1) * cols + c);
  if (r < rows - 1) moves.push((r + 1) * cols + c);
  if (c > 0) moves.push(r * cols + (c - 1));
  if (c < cols - 1) moves.push(r * cols + (c + 1));

  return moves;
}

/**
 * Slides one or more tiles in the same row or column toward the empty space.
 * Returns null if tileIndex is out of bounds, empty, or not aligned with the blank space.
 */
export function slideTile(
  board: number[],
  rows: number,
  cols: number,
  tileIndex: number
): { nextBoard: number[]; emptyIndex: number; movedCount: number } | null {
  const size = rows * cols;
  if (board.length !== size || tileIndex < 0 || tileIndex >= size) return null;

  const emptyIndex = board.indexOf(0);
  if (emptyIndex === -1 || tileIndex === emptyIndex) return null;

  const emptyRow = Math.floor(emptyIndex / cols);
  const emptyCol = emptyIndex % cols;
  const tileRow = Math.floor(tileIndex / cols);
  const tileCol = tileIndex % cols;

  if (tileRow !== emptyRow && tileCol !== emptyCol) return null;

  const nextBoard = board.slice();
  let movedCount = 0;

  if (tileRow === emptyRow) {
    const step = tileCol > emptyCol ? 1 : -1;
    for (let c = emptyCol; c !== tileCol; c += step) {
      nextBoard[emptyRow * cols + c] = nextBoard[emptyRow * cols + (c + step)];
      movedCount++;
    }
    nextBoard[tileIndex] = 0;
  } else {
    const step = tileRow > emptyRow ? 1 : -1;
    for (let r = emptyRow; r !== tileRow; r += step) {
      nextBoard[r * cols + emptyCol] = nextBoard[(r + step) * cols + emptyCol];
      movedCount++;
    }
    nextBoard[tileIndex] = 0;
  }

  return { nextBoard, emptyIndex: tileIndex, movedCount };
}

/**
 * Checks if the board is in its solved configuration: [1, 2, ..., size-1, 0].
 */
export function isSolved(board: number[]): boolean {
  const size = board.length;
  if (size === 0) return false;
  for (let i = 0; i < size - 1; i++) {
    if (board[i] !== i + 1) return false;
  }
  return board[size - 1] === 0;
}
