import { mulberry32 } from './rng';

export type DifficultyKey = 'facil' | 'medio' | 'dificil' | 'experto';

export interface LightsOutPuzzle {
  initialState: number[]; // 1 = on, 0 = off
  optimalMoves: number;
  initialClicks: number[];
  N: number;
}

export const SIZES: Record<DifficultyKey, number> = {
  facil: 4,
  medio: 5,
  dificil: 7,
  experto: 9,
};

export const SIZES_META: Record<DifficultyKey, { label: string; hint: string; size: number }> = {
  facil: { label: 'Fácil', hint: '4×4', size: 4 },
  medio: { label: 'Medio', hint: '5×5', size: 5 },
  dificil: { label: 'Difícil', hint: '7×7', size: 7 },
  experto: { label: 'Experto', hint: '9×9', size: 9 },
};

export const SIZE_ORDER: DifficultyKey[] = ['facil', 'medio', 'dificil', 'experto'];

export const SIZES_LABELS: Record<DifficultyKey, string> = {
  facil: 'Fácil (4×4)',
  medio: 'Medio (5×5)',
  dificil: 'Difícil (7×7)',
  experto: 'Experto (9×9)',
};

function toggleCellInPlace(state: number[], size: number, index: number): void {
  const r = Math.floor(index / size);
  const c = index % size;
  state[index] ^= 1;
  if (r > 0) state[(r - 1) * size + c] ^= 1;
  if (r < size - 1) state[(r + 1) * size + c] ^= 1;
  if (c > 0) state[r * size + (c - 1)] ^= 1;
  if (c < size - 1) state[r * size + (c + 1)] ^= 1;
}

/**
 * Returns a new board array after toggling `index` and its orthogonal neighbors.
 */
export function toggleCell(state: number[], size: number, index: number): number[] {
  const next = state.slice();
  if (size <= 0 || state.length !== size * size || index < 0 || index >= state.length) {
    return next;
  }
  toggleCellInPlace(next, size, index);
  return next;
}

/**
 * Solves Lights Out using Gaussian elimination and nullspace search over GF(2).
 * Returns binary click vector minimizing total clicks, or null if invalid/unsolvable.
 */
export function solveLightsOut(N: number, state: number[]): number[] | null {
  const M = N * N;
  if (!Number.isInteger(N) || N < 1 || state.length !== M) {
    return null;
  }

  // Build augmented matrix M x (M + 1)
  const matrix: number[][] = Array.from({ length: M }, () => new Array<number>(M + 1).fill(0));
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      const idx = r * N + c;
      matrix[idx][idx] = 1;
      if (r > 0) matrix[idx][(r - 1) * N + c] = 1;
      if (r < N - 1) matrix[idx][(r + 1) * N + c] = 1;
      if (c > 0) matrix[idx][r * N + (c - 1)] = 1;
      if (c < N - 1) matrix[idx][r * N + (c + 1)] = 1;
      matrix[idx][M] = state[idx] & 1;
    }
  }

  // Gaussian elimination over GF(2)
  const pivots = new Array<number>(M).fill(-1);
  let rank = 0;
  for (let col = 0; col < M; col++) {
    let pivotRow = -1;
    for (let row = rank; row < M; row++) {
      if (matrix[row][col] === 1) {
        pivotRow = row;
        break;
      }
    }
    if (pivotRow === -1) continue;

    if (pivotRow !== rank) {
      const temp = matrix[rank];
      matrix[rank] = matrix[pivotRow];
      matrix[pivotRow] = temp;
    }

    pivots[col] = rank;
    for (let row = 0; row < M; row++) {
      if (row !== rank && matrix[row][col] === 1) {
        for (let c = col; c <= M; c++) {
          matrix[row][c] ^= matrix[rank][c];
        }
      }
    }
    rank++;
  }

  // Check solvability
  for (let row = rank; row < M; row++) {
    if (matrix[row][M] === 1) {
      return null;
    }
  }

  // Particular solution
  const y0 = new Array<number>(M).fill(0);
  for (let col = 0; col < M; col++) {
    const pRow = pivots[col];
    if (pRow !== -1) {
      y0[col] = matrix[pRow][M];
    }
  }

  // Build nullspace basis
  const freeVars: number[] = [];
  for (let col = 0; col < M; col++) {
    if (pivots[col] === -1) freeVars.push(col);
  }

  const basis: number[][] = [];
  for (const freeCol of freeVars) {
    const vec = new Array<number>(M).fill(0);
    vec[freeCol] = 1;
    for (let col = 0; col < M; col++) {
      const pRow = pivots[col];
      if (pRow !== -1) {
        vec[col] = matrix[pRow][freeCol];
      }
    }
    basis.push(vec);
  }

  let bestSolution = y0.slice();
  let minWeight = y0.reduce((sum, val) => sum + val, 0);

  // Guard bit-shift overflow and exponential blowup on pathological grids
  if (basis.length > 0 && basis.length < 20) {
    const numCombinations = 1 << basis.length;
    for (let i = 1; i < numCombinations; i++) {
      const current = y0.slice();
      for (let j = 0; j < basis.length; j++) {
        if ((i >> j) & 1) {
          for (let idx = 0; idx < M; idx++) {
            current[idx] ^= basis[j][idx];
          }
        }
      }
      let weight = 0;
      for (let idx = 0; idx < M; idx++) weight += current[idx];
      if (weight < minWeight) {
        minWeight = weight;
        bestSolution = current;
      }
    }
  }

  return bestSolution;
}

/**
 * Generates a guaranteed solvable, non-trivial Lights Out board.
 * Rejects puzzles requiring fewer than 2 optimal moves when N >= 4.
 */
export function buildPuzzle(seedNum: number, difficultyKey: DifficultyKey): LightsOutPuzzle {
  const N = SIZES[difficultyKey];
  const M = N * N;
  const minMoves = N >= 4 ? 2 : 1;
  const rng = mulberry32(seedNum);

  for (let attempt = 0; attempt < 100; attempt++) {
    const initialClicks = new Array<number>(M).fill(0);
    const initialState = new Array<number>(M).fill(0);

    for (let i = 0; i < M; i++) {
      if (rng() < 0.5) {
        initialClicks[i] = 1;
        toggleCellInPlace(initialState, N, i);
      }
    }

    let activeCount = 0;
    for (let i = 0; i < M; i++) activeCount += initialState[i];
    if (activeCount === 0) continue;

    const optimalSol = solveLightsOut(N, initialState);
    if (!optimalSol) continue;
    const optimalMoves = optimalSol.reduce((sum, val) => sum + val, 0);
    if (optimalMoves >= minMoves) {
      return { initialState, optimalMoves, initialClicks, N };
    }
  }

  // Deterministic non-trivial fallback (opposite corners)
  const fallbackClicks = new Array<number>(M).fill(0);
  const fallbackState = new Array<number>(M).fill(0);
  fallbackClicks[0] = 1;
  toggleCellInPlace(fallbackState, N, 0);
  if (M > 1) {
    fallbackClicks[M - 1] = 1;
    toggleCellInPlace(fallbackState, N, M - 1);
  }
  const fallbackSol = solveLightsOut(N, fallbackState);
  const optimalMoves = fallbackSol ? fallbackSol.reduce((sum, val) => sum + val, 0) : 2;
  return { initialState: fallbackState, optimalMoves, initialClicks: fallbackClicks, N };
}
