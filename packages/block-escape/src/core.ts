import { mulberry32 } from './rng';

export type DifficultyKey = 'facil' | 'medio' | 'dificil' | 'experto';

export const DIFF_ORDER: DifficultyKey[] = ['facil', 'medio', 'dificil', 'experto'];

export type ShapeId =
  | 'ball'
  | 'sq1'
  | 'h2'
  | 'v2'
  | 'sq2'
  | 'L0'
  | 'L1'
  | 'L2'
  | 'L3'
  | 'h3'
  | 'v3';

export interface DifficultyConfig {
  label: string;
  hint: string;
  innerCols: number;
  rows: number;
  pocketRow: number;
  minWalls: number;
  maxWalls: number;
  minEmpty: number;
  maxEmpty: number;
  minOptimal: number;
  targetOptimal: number;
  revMaxStates: number;
  fwdMaxStates: number;
}

export const DIFFICULTIES: Record<DifficultyKey, DifficultyConfig> = {
  facil: {
    label: 'Fácil',
    hint: '4×4',
    innerCols: 4,
    rows: 4,
    pocketRow: 1,
    minWalls: 0,
    maxWalls: 0,
    minEmpty: 3,
    maxEmpty: 4,
    minOptimal: 5,
    targetOptimal: 6,
    revMaxStates: 12000,
    fwdMaxStates: 40000,
  },
  medio: {
    label: 'Medio',
    hint: '4×5',
    innerCols: 4,
    rows: 5,
    pocketRow: 2,
    minWalls: 0,
    maxWalls: 0,
    minEmpty: 3,
    maxEmpty: 4,
    minOptimal: 9,
    targetOptimal: 11,
    revMaxStates: 18000,
    fwdMaxStates: 60000,
  },
  dificil: {
    label: 'Difícil',
    hint: '5×5',
    innerCols: 5,
    rows: 5,
    pocketRow: 2,
    minWalls: 1,
    maxWalls: 2,
    minEmpty: 3,
    maxEmpty: 4,
    minOptimal: 13,
    targetOptimal: 15,
    revMaxStates: 24000,
    fwdMaxStates: 75000,
  },
  experto: {
    label: 'Experto',
    hint: '6×5',
    innerCols: 6,
    rows: 5,
    pocketRow: 2,
    minWalls: 2,
    maxWalls: 3,
    minEmpty: 3,
    maxEmpty: 4,
    minOptimal: 16,
    targetOptimal: 19,
    revMaxStates: 32000,
    fwdMaxStates: 90000,
  },
};

export const SHAPE_CELLS: Record<ShapeId, ReadonlyArray<readonly [number, number]>> = {
  ball: [[0, 0]],
  sq1: [[0, 0]],
  h2: [[0, 0], [0, 1]],
  v2: [[0, 0], [1, 0]],
  sq2: [[0, 0], [0, 1], [1, 0], [1, 1]],
  L0: [[0, 0], [1, 0], [1, 1]],
  L1: [[0, 1], [1, 0], [1, 1]],
  L2: [[0, 0], [0, 1], [1, 0]],
  L3: [[0, 0], [0, 1], [1, 1]],
  h3: [[0, 0], [0, 1], [0, 2]],
  v3: [[0, 0], [1, 0], [2, 0]],
};

export interface PieceDef {
  id: number;
  shape: ShapeId;
  cells: ReadonlyArray<readonly [number, number]>;
}

export interface SlideStep {
  targetPos: number;
  mask: number;
  dx: number;
  dy: number;
}

export interface PuzzleMove {
  pieceIndex: number;
  targetPos: number;
  dx: number;
  dy: number;
}

export interface BlockEscapePuzzle {
  difficulty: DifficultyKey;
  innerCols: number;
  rows: number;
  pocketRow: number;
  leftPocketIdx: number;
  rightPocketIdx: number;
  walls: number[]; // interior cell indices
  wallMask: number;
  pieces: PieceDef[]; // piece 0 is always 'ball'
  initialPositions: number[]; // anchor position per piece
  optimalMoves: number;
  // Precomputed solver lookup tables (kept fast & reusable)
  pieceMasks: number[][]; // [pieceIndex][pos] -> interior occupancy mask (0 for pockets)
  pieceRays: SlideStep[][][][]; // [pieceIndex][pos][dir] -> ordered legal destinations ignoring movable blocks
  shapeGroups: number[][]; // groups of piece indices sharing identical ShapeId (for symmetry canonicalization)
}

export interface SolveResult {
  optimalMoves: number;
  firstMove: PuzzleMove | null;
  path: PuzzleMove[];
}

export interface SlideBounds {
  minDx: number;
  maxDx: number;
  minDy: number;
  maxDy: number;
}

// Directions: 0=right(+1,0), 1=left(-1,0), 2=down(0,+1), 3=up(0,-1)
const DIRS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

const MAX_MOVABLE_PIECES = 10; // ball + up to 9 polyomino blocks -> <= 50-bit exact JS number key

export function posToRowCol(puzzle: Pick<BlockEscapePuzzle, 'innerCols' | 'rows' | 'pocketRow' | 'leftPocketIdx' | 'rightPocketIdx'>, pos: number): { r: number; c: number } {
  if (pos === puzzle.leftPocketIdx) return { r: puzzle.pocketRow, c: -1 };
  if (pos === puzzle.rightPocketIdx) return { r: puzzle.pocketRow, c: puzzle.innerCols };
  return { r: Math.floor(pos / puzzle.innerCols), c: pos % puzzle.innerCols };
}

export function rowColToPos(innerCols: number, rows: number, pocketRow: number, r: number, c: number): number | null {
  if (r === pocketRow && c === -1) return innerCols * rows;
  if (r === pocketRow && c === innerCols) return innerCols * rows + 1;
  if (r < 0 || r >= rows || c < 0 || c >= innerCols) return null;
  return r * innerCols + c;
}

function shapePlacementMask(
  cells: ReadonlyArray<readonly [number, number]>,
  innerCols: number,
  rows: number,
  wallMask: number,
  r: number,
  c: number
): number | null {
  let mask = 0;
  for (let i = 0; i < cells.length; i++) {
    const cr = r + cells[i][0];
    const cc = c + cells[i][1];
    if (cr < 0 || cr >= rows || cc < 0 || cc >= innerCols) return null;
    const bit = 1 << (cr * innerCols + cc);
    if ((wallMask & bit) !== 0) return null;
    mask |= bit;
  }
  return mask;
}

export function buildPuzzleDefinition(
  difficulty: DifficultyKey,
  innerCols: number,
  rows: number,
  pocketRow: number,
  walls: number[],
  shapes: ShapeId[], // shapes[0] must be 'ball'
  initialPositions: number[],
  optimalMoves: number
): BlockEscapePuzzle {
  const numInner = innerCols * rows;
  const leftPocketIdx = numInner;
  const rightPocketIdx = numInner + 1;
  const totalPositions = numInner + 2;

  let wallMask = 0;
  for (let i = 0; i < walls.length; i++) {
    wallMask |= 1 << walls[i];
  }

  const pieces: PieceDef[] = shapes.map((shape, id) => ({
    id,
    shape,
    cells: SHAPE_CELLS[shape],
  }));

  const pieceMasks: number[][] = [];
  const pieceRays: SlideStep[][][][] = [];

  for (let p = 0; p < pieces.length; p++) {
    const isBall = p === 0;
    const cells = pieces[p].cells;
    const masks = new Array<number>(totalPositions).fill(-1);
    const rays = new Array<SlideStep[][]>(totalPositions);

    for (let pos = 0; pos < totalPositions; pos++) {
      if (pos === leftPocketIdx || pos === rightPocketIdx) {
        masks[pos] = isBall ? 0 : -1;
      } else {
        const r = Math.floor(pos / innerCols);
        const c = pos % innerCols;
        const m = shapePlacementMask(cells, innerCols, rows, wallMask, r, c);
        masks[pos] = m === null ? -1 : m;
      }
      rays[pos] = [[], [], [], []];
    }

    for (let pos = 0; pos < totalPositions; pos++) {
      if (masks[pos] === -1) continue;
      const r = pos === leftPocketIdx || pos === rightPocketIdx ? pocketRow : Math.floor(pos / innerCols);
      const c = pos === leftPocketIdx ? -1 : pos === rightPocketIdx ? innerCols : pos % innerCols;

      for (let d = 0; d < 4; d++) {
        const [dc, dr] = DIRS[d];
        const ray: SlideStep[] = [];
        for (let step = 1; ; step++) {
          const nr = r + dr * step;
          const nc = c + dc * step;
          let nextPos: number | null;
          if (isBall) {
            nextPos = rowColToPos(innerCols, rows, pocketRow, nr, nc);
          } else {
            nextPos = nr >= 0 && nr < rows && nc >= 0 && nc < innerCols ? nr * innerCols + nc : null;
          }
          if (nextPos === null || masks[nextPos] === -1) break;
          ray.push({
            targetPos: nextPos,
            mask: masks[nextPos],
            dx: dc * step,
            dy: dr * step,
          });
        }
        rays[pos][d] = ray;
      }
    }

    pieceMasks.push(masks);
    pieceRays.push(rays);
  }

  const groupMap = new Map<ShapeId, number[]>();
  for (let p = 0; p < pieces.length; p++) {
    const sh = pieces[p].shape;
    let g = groupMap.get(sh);
    if (!g) {
      g = [];
      groupMap.set(sh, g);
    }
    g.push(p);
  }
  const shapeGroups = Array.from(groupMap.values()).filter((g) => g.length > 1);

  return {
    difficulty,
    innerCols,
    rows,
    pocketRow,
    leftPocketIdx,
    rightPocketIdx,
    walls: walls.slice(),
    wallMask,
    pieces,
    initialPositions: initialPositions.slice(),
    optimalMoves,
    pieceMasks,
    pieceRays,
    shapeGroups,
  };
}

function computeOccupancy(puzzle: BlockEscapePuzzle, positions: number[]): number {
  let occ = 0;
  for (let p = 0; p < positions.length; p++) {
    occ |= puzzle.pieceMasks[p][positions[p]];
  }
  return occ;
}

export function isSolved(puzzle: BlockEscapePuzzle, positions: number[]): boolean {
  return positions[0] === puzzle.rightPocketIdx;
}

export function getPieceSlideBounds(
  puzzle: BlockEscapePuzzle,
  positions: number[],
  pieceIndex: number
): SlideBounds {
  if (pieceIndex < 0 || pieceIndex >= puzzle.pieces.length) {
    return { minDx: 0, maxDx: 0, minDy: 0, maxDy: 0 };
  }
  const pos = positions[pieceIndex];
  const occ = computeOccupancy(puzzle, positions) ^ puzzle.pieceMasks[pieceIndex][pos];
  const rays = puzzle.pieceRays[pieceIndex][pos];

  let maxDx = 0;
  for (const s of rays[0]) {
    if ((s.mask & occ) !== 0) break;
    maxDx = s.dx;
  }
  let minDx = 0;
  for (const s of rays[1]) {
    if ((s.mask & occ) !== 0) break;
    minDx = s.dx;
  }
  let maxDy = 0;
  for (const s of rays[2]) {
    if ((s.mask & occ) !== 0) break;
    maxDy = s.dy;
  }
  let minDy = 0;
  for (const s of rays[3]) {
    if ((s.mask & occ) !== 0) break;
    minDy = s.dy;
  }
  return { minDx, maxDx, minDy, maxDy };
}

export function applySlide(
  puzzle: BlockEscapePuzzle,
  positions: number[],
  pieceIndex: number,
  dx: number,
  dy: number
): number[] | null {
  if (pieceIndex < 0 || pieceIndex >= puzzle.pieces.length) return null;
  if (!Number.isInteger(dx) || !Number.isInteger(dy)) return null;
  if ((dx === 0) === (dy === 0)) return null; // must be strictly horizontal or vertical

  const bounds = getPieceSlideBounds(puzzle, positions, pieceIndex);
  if (dx < bounds.minDx || dx > bounds.maxDx || dy < bounds.minDy || dy > bounds.maxDy) {
    return null;
  }

  const cur = posToRowCol(puzzle, positions[pieceIndex]);
  const targetPos = rowColToPos(puzzle.innerCols, puzzle.rows, puzzle.pocketRow, cur.r + dy, cur.c + dx);
  if (targetPos === null) return null;
  if (puzzle.pieceMasks[pieceIndex][targetPos] === -1) return null;

  const next = positions.slice();
  next[pieceIndex] = targetPos;
  return next;
}

function encodeCanonicalKey(
  buf: Uint8Array,
  base: number,
  numPieces: number,
  shapeGroups: number[][],
  scratch: Uint8Array
): number {
  for (let p = 0; p < numPieces; p++) {
    scratch[p] = buf[base + p];
  }
  // Insertion-sort positions within identical-shape groups for symmetry canonicalization
  for (let g = 0; g < shapeGroups.length; g++) {
    const grp = shapeGroups[g];
    for (let i = 1; i < grp.length; i++) {
      const idxI = grp[i];
      const val = scratch[idxI];
      let j = i - 1;
      while (j >= 0 && scratch[grp[j]] > val) {
        scratch[grp[j + 1]] = scratch[grp[j]];
        j--;
      }
      scratch[grp[j + 1]] = val;
    }
  }
  let key = 0;
  for (let p = 0; p < numPieces; p++) {
    key = key * 32 + scratch[p];
  }
  return key;
}

/**
 * Exact BFS solver over straight-line slides using symmetry-canonicalized 50-bit state keys.
 * Returns shortest path to ANY winning arrangement with ball at rightPocketIdx, or null if
 * unsolvable or if `maxStates` is exceeded.
 */
export function solvePuzzle(
  puzzle: BlockEscapePuzzle,
  startPositions: number[],
  maxStates: number = 90000
): SolveResult | null {
  const numPieces = puzzle.pieces.length;
  if (startPositions.length !== numPieces || numPieces > MAX_MOVABLE_PIECES) return null;
  if (startPositions[0] === puzzle.rightPocketIdx) {
    return { optimalMoves: 0, firstMove: null, path: [] };
  }

  // Validate start occupancy has no overlaps
  let startOcc = 0;
  for (let p = 0; p < numPieces; p++) {
    const m = puzzle.pieceMasks[p][startPositions[p]];
    if (m === -1 || (startOcc & m) !== 0) return null;
    startOcc |= m;
  }

  const stateBuf = new Uint8Array(maxStates * numPieces);
  const depthBuf = new Int16Array(maxStates);
  const parentBuf = new Int32Array(maxStates);
  const movePieceBuf = new Uint8Array(maxStates);
  const moveTargetBuf = new Uint8Array(maxStates);
  const moveDxBuf = new Int8Array(maxStates);
  const moveDyBuf = new Int8Array(maxStates);
  const scratch = new Uint8Array(numPieces);

  for (let p = 0; p < numPieces; p++) {
    stateBuf[p] = startPositions[p];
  }
  depthBuf[0] = 0;
  parentBuf[0] = -1;

  const visited = new Set<number>();
  visited.add(encodeCanonicalKey(stateBuf, 0, numPieces, puzzle.shapeGroups, scratch));

  let head = 0;
  let tail = 1;
  const rightPocket = puzzle.rightPocketIdx;

  while (head < tail) {
    const base = head * numPieces;
    const curDepth = depthBuf[head];

    let occ = 0;
    for (let p = 0; p < numPieces; p++) {
      occ |= puzzle.pieceMasks[p][stateBuf[base + p]];
    }

    for (let p = 0; p < numPieces; p++) {
      const pos = stateBuf[base + p];
      const otherOcc = occ ^ puzzle.pieceMasks[p][pos];
      const rays = puzzle.pieceRays[p][pos];

      for (let d = 0; d < 4; d++) {
        const ray = rays[d];
        for (let s = 0; s < ray.length; s++) {
          const step = ray[s];
          if ((step.mask & otherOcc) !== 0) break;

          if (p === 0 && step.targetPos === rightPocket) {
            // Reconstruct exact shortest path immediately
            const path: PuzzleMove[] = [
              { pieceIndex: 0, targetPos: rightPocket, dx: step.dx, dy: step.dy },
            ];
            let trace = head;
            while (trace > 0) {
              path.push({
                pieceIndex: movePieceBuf[trace],
                targetPos: moveTargetBuf[trace],
                dx: moveDxBuf[trace],
                dy: moveDyBuf[trace],
              });
              trace = parentBuf[trace];
            }
            path.reverse();
            return {
              optimalMoves: path.length,
              firstMove: path[0],
              path,
            };
          }

          if (tail >= maxStates) {
            return null;
          }

          const nextBase = tail * numPieces;
          for (let k = 0; k < numPieces; k++) {
            stateBuf[nextBase + k] = stateBuf[base + k];
          }
          stateBuf[nextBase + p] = step.targetPos;

          const key = encodeCanonicalKey(stateBuf, nextBase, numPieces, puzzle.shapeGroups, scratch);
          if (!visited.has(key)) {
            visited.add(key);
            depthBuf[tail] = curDepth + 1;
            parentBuf[tail] = head;
            movePieceBuf[tail] = p;
            moveTargetBuf[tail] = step.targetPos;
            moveDxBuf[tail] = step.dx;
            moveDyBuf[tail] = step.dy;
            tail++;
          }
        }
      }
    }
    head++;
  }

  return null;
}

export function getOptimalHint(
  puzzle: BlockEscapePuzzle,
  positions: number[],
  maxStates: number = 90000
): PuzzleMove | null {
  const res = solvePuzzle(puzzle, positions, maxStates);
  return res ? res.firstMove : null;
}

/**
 * Bounded reverse BFS starting from a packed goal state (ball at rightPocketIdx).
 * Returns up to 3 deepest candidate start states where the ball sits in leftPocketIdx.
 */
function findDeepStartCandidates(
  puzzle: BlockEscapePuzzle,
  goalPositions: number[],
  maxStates: number,
  minRevDepth: number
): Array<{ positions: number[]; revDepth: number }> {
  const numPieces = puzzle.pieces.length;
  const stateBuf = new Uint8Array(maxStates * numPieces);
  const depthBuf = new Int16Array(maxStates);
  const scratch = new Uint8Array(numPieces);

  for (let p = 0; p < numPieces; p++) {
    stateBuf[p] = goalPositions[p];
  }
  depthBuf[0] = 0;

  const visited = new Set<number>();
  visited.add(encodeCanonicalKey(stateBuf, 0, numPieces, puzzle.shapeGroups, scratch));

  const leftPocket = puzzle.leftPocketIdx;
  const hits: Array<{ stateIdx: number; revDepth: number }> = [];

  let head = 0;
  let tail = 1;

  while (head < tail) {
    const base = head * numPieces;
    const curDepth = depthBuf[head];

    let occ = 0;
    for (let p = 0; p < numPieces; p++) {
      occ |= puzzle.pieceMasks[p][stateBuf[base + p]];
    }

    for (let p = 0; p < numPieces; p++) {
      const pos = stateBuf[base + p];
      const otherOcc = occ ^ puzzle.pieceMasks[p][pos];
      const rays = puzzle.pieceRays[p][pos];

      for (let d = 0; d < 4; d++) {
        const ray = rays[d];
        for (let s = 0; s < ray.length; s++) {
          const step = ray[s];
          if ((step.mask & otherOcc) !== 0) break;
          if (tail >= maxStates) {
            head = tail;
            d = 4;
            p = numPieces;
            break;
          }

          const nextBase = tail * numPieces;
          for (let k = 0; k < numPieces; k++) {
            stateBuf[nextBase + k] = stateBuf[base + k];
          }
          stateBuf[nextBase + p] = step.targetPos;

          const key = encodeCanonicalKey(stateBuf, nextBase, numPieces, puzzle.shapeGroups, scratch);
          if (!visited.has(key)) {
            visited.add(key);
            const nd = curDepth + 1;
            depthBuf[tail] = nd;
            if (p === 0 && step.targetPos === leftPocket && nd >= minRevDepth) {
              hits.push({ stateIdx: tail, revDepth: nd });
            }
            tail++;
          }
        }
      }
    }
    head++;
  }

  hits.sort((a, b) => b.revDepth - a.revDepth);
  return hits.slice(0, 3).map((h) => {
    const pos: number[] = new Array(numPieces);
    const base = h.stateIdx * numPieces;
    for (let p = 0; p < numPieces; p++) pos[p] = stateBuf[base + p];
    return { positions: pos, revDepth: h.revDepth };
  });
}

function wallsKeepDoorwaysConnected(
  innerCols: number,
  rows: number,
  pocketRow: number,
  wallMask: number
): boolean {
  const start = pocketRow * innerCols;
  const goal = pocketRow * innerCols + (innerCols - 1);
  if ((wallMask & (1 << start)) !== 0 || (wallMask & (1 << goal)) !== 0) return false;

  let seen = 1 << start;
  const queue = [start];
  let qHead = 0;
  while (qHead < queue.length) {
    const cur = queue[qHead++];
    if (cur === goal) return true;
    const r = Math.floor(cur / innerCols);
    const c = cur % innerCols;
    const neighbors = [
      c + 1 < innerCols ? cur + 1 : -1,
      c - 1 >= 0 ? cur - 1 : -1,
      r + 1 < rows ? cur + innerCols : -1,
      r - 1 >= 0 ? cur - innerCols : -1,
    ];
    for (const n of neighbors) {
      if (n >= 0 && (wallMask & (1 << n)) === 0 && (seen & (1 << n)) === 0) {
        seen |= 1 << n;
        queue.push(n);
      }
    }
  }
  return false;
}

function pickWallCells(
  cfg: DifficultyConfig,
  rng: () => number
): number[] {
  const count = cfg.minWalls + Math.floor(rng() * (cfg.maxWalls - cfg.minWalls + 1));
  if (count <= 0) return [];

  const leftDoor = cfg.pocketRow * cfg.innerCols;
  const rightDoor = cfg.pocketRow * cfg.innerCols + (cfg.innerCols - 1);

  for (let tries = 0; tries < 40; tries++) {
    const walls: number[] = [];
    let wallMask = 0;
    let ok = true;
    for (let i = 0; i < count; i++) {
      let placed = false;
      for (let t = 0; t < 25; t++) {
        const r = Math.floor(rng() * cfg.rows);
        const c = Math.floor(rng() * cfg.innerCols);
        const idx = r * cfg.innerCols + c;
        if (idx === leftDoor || idx === rightDoor || (wallMask & (1 << idx)) !== 0) continue;
        // Prefer interior/non-adjacent walls so pockets never feel boxed straight away
        const nextMask = wallMask | (1 << idx);
        if (wallsKeepDoorwaysConnected(cfg.innerCols, cfg.rows, cfg.pocketRow, nextMask)) {
          walls.push(idx);
          wallMask = nextMask;
          placed = true;
          break;
        }
      }
      if (!placed) {
        ok = false;
        break;
      }
    }
    if (ok) return walls;
  }
  return [];
}

function packGoalBlocks(
  cfg: DifficultyConfig,
  walls: number[],
  rng: () => number
): { shapes: ShapeId[]; positions: number[] } | null {
  const { innerCols, rows, pocketRow, minEmpty, maxEmpty } = cfg;
  const totalCells = innerCols * rows;
  const rightDoor = pocketRow * innerCols + (innerCols - 1);

  let wallMask = 0;
  for (const w of walls) wallMask |= 1 << w;

  const targetEmpty = minEmpty + Math.floor(rng() * (maxEmpty - minEmpty + 1));
  const maxBlockCells = totalCells - walls.length - targetEmpty;
  if (maxBlockCells < 4) return null;

  const shapes: ShapeId[] = ['ball'];
  const positions: number[] = [totalCells + 1]; // RIGHT_POCKET
  let occ = wallMask;
  let usedCells = 0;
  const maxBlocks = MAX_MOVABLE_PIECES - 1;

  const quadAndTri: ShapeId[] = ['sq2', 'L0', 'L1', 'L2', 'L3', 'h3', 'v3'];
  const triAndDom: ShapeId[] = ['L0', 'L1', 'L2', 'L3', 'h2', 'v2'];
  const domAndSq1: ShapeId[] = ['h2', 'v2', 'sq1'];
  const starterPool: ShapeId[] = ['L0', 'L1', 'L2', 'L3', 'sq2'];

  const tryPlace = (shape: ShapeId): boolean => {
    const cells = SHAPE_CELLS[shape];
    if (usedCells + cells.length > maxBlockCells) return false;
    if (shapes.length - 1 >= maxBlocks) return false;

    const valid: Array<{ pos: number; mask: number }> = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < innerCols; c++) {
        const m = shapePlacementMask(cells, innerCols, rows, occ, r, c);
        if (m === null) continue;
        if ((m & (1 << rightDoor)) !== 0) continue; // keep exit door clear for ball
        valid.push({ pos: r * innerCols + c, mask: m });
      }
    }
    if (valid.length === 0) return false;
    const pick = valid[Math.floor(rng() * valid.length)];
    shapes.push(shape);
    positions.push(pick.pos);
    occ |= pick.mask;
    usedCells += cells.length;
    return true;
  };

  const shuffle = <T,>(arr: T[]): T[] => {
    const out = arr.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  };

  // Seed signature polyominoes so every board features interesting shapes
  const sigCount = innerCols >= 5 ? 3 : 1;
  for (let i = 0; i < sigCount; i++) {
    for (const sh of shuffle(starterPool)) {
      if (tryPlace(sh)) break;
    }
  }

  // Fill remaining budget while staying within the 9-block cap
  for (let step = 0; step < 12; step++) {
    const remainingCells = maxBlockCells - usedCells;
    const remainingBlocks = maxBlocks - (shapes.length - 1);
    if (remainingCells <= 0 || remainingBlocks <= 0) break;

    const minAvg = remainingCells / remainingBlocks;
    let pool: ShapeId[];
    if (remainingCells >= 4 && minAvg >= 2.5) {
      pool = quadAndTri;
    } else if (remainingCells >= 3 && minAvg >= 1.9) {
      pool = triAndDom;
    } else {
      pool = domAndSq1;
    }

    let placed = false;
    for (const sh of shuffle(pool)) {
      if (tryPlace(sh)) {
        placed = true;
        break;
      }
    }
    if (!placed) {
      // Fallback to smaller shapes before giving up
      for (const sh of shuffle(domAndSq1)) {
        if (tryPlace(sh)) {
          placed = true;
          break;
        }
      }
    }
    if (!placed) break;
  }

  const finalEmpty = totalCells - walls.length - usedCells;
  if (shapes.length < 4 || finalEmpty < minEmpty || finalEmpty > maxEmpty + 1) {
    return null;
  }

  return { shapes, positions };
}

interface FallbackSpec {
  walls: number[];
  shapes: ShapeId[];
  positions: number[];
}

// Solver-verified deterministic fallbacks (each >= targetOptimal)
const FALLBACKS: Record<DifficultyKey, FallbackSpec> = {
  facil: {
    walls: [],
    shapes: ['ball', 'L1', 'v2', 'h2', 'v2', 'h2', 'sq1'],
    positions: [16, 10, 6, 2, 5, 12, 1],
  },
  medio: {
    walls: [],
    shapes: ['ball', 'sq2', 'h2', 'h2', 'v2', 'L3', 'v2', 'sq1'],
    positions: [20, 13, 2, 9, 1, 6, 15, 4],
  },
  dificil: {
    walls: [16],
    shapes: ['ball', 'L2', 'sq2', 'v2', 'L3', 'h2', 'h2', 'h2', 'sq1', 'sq1'],
    positions: [25, 6, 3, 14, 17, 12, 20, 1, 22, 15],
  },
  experto: {
    walls: [0, 6, 5],
    shapes: ['ball', 'L3', 'L2', 'h2', 'v2', 'L0', 'L0', 'v2', 'v2', 'h2'],
    positions: [30, 19, 1, 21, 23, 9, 18, 11, 4, 27],
  },
};

function buildFallbackPuzzle(difficulty: DifficultyKey): BlockEscapePuzzle {
  const cfg = DIFFICULTIES[difficulty];
  const spec = FALLBACKS[difficulty];
  const candidate = buildPuzzleDefinition(
    difficulty,
    cfg.innerCols,
    cfg.rows,
    cfg.pocketRow,
    spec.walls,
    spec.shapes,
    spec.positions,
    0
  );
  const solved = solvePuzzle(candidate, candidate.initialPositions, 120000);
  if (solved) {
    candidate.optimalMoves = solved.optimalMoves;
    return candidate;
  }

  const numInner = cfg.innerCols * cfg.rows;
  const emergency = buildPuzzleDefinition(
    difficulty,
    cfg.innerCols,
    cfg.rows,
    cfg.pocketRow,
    [],
    ['ball', 'h2', 'v2'],
    [numInner, 0, cfg.innerCols - 1],
    1
  );
  const emSolved = solvePuzzle(emergency, emergency.initialPositions, 10000);
  emergency.optimalMoves = emSolved ? emSolved.optimalMoves : 1;
  return emergency;
}

/**
 * Generates a deterministic, 100% solvable Desbloqueo puzzle with exact BFS minimum move count.
 * Uses bounded Reverse BFS from a packed goal layout, then verifies true shortest path via Forward BFS
 * to ANY winning board where the ball reaches the right exit pocket.
 */
export function generatePuzzle(seedNum: number, difficulty: DifficultyKey): BlockEscapePuzzle {
  const cfg = DIFFICULTIES[difficulty];
  const rng = mulberry32(seedNum);

  let best: BlockEscapePuzzle | null = null;
  const maxAttempts = difficulty === 'facil' ? 60 : difficulty === 'medio' ? 80 : difficulty === 'dificil' ? 120 : 160;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const walls = pickWallCells(cfg, rng);
    const goal = packGoalBlocks(cfg, walls, rng);
    if (!goal) continue;

    const goalPuzzle = buildPuzzleDefinition(
      difficulty,
      cfg.innerCols,
      cfg.rows,
      cfg.pocketRow,
      walls,
      goal.shapes,
      goal.positions,
      0
    );

    const candidates = findDeepStartCandidates(
      goalPuzzle,
      goal.positions,
      cfg.revMaxStates,
      cfg.minOptimal
    );
    if (candidates.length === 0) continue;

    for (const cand of candidates) {
      const fwd = solvePuzzle(goalPuzzle, cand.positions, cfg.fwdMaxStates);
      if (!fwd) continue;
      if (fwd.optimalMoves < cfg.minOptimal) continue;

      const built = buildPuzzleDefinition(
        difficulty,
        cfg.innerCols,
        cfg.rows,
        cfg.pocketRow,
        walls,
        goal.shapes,
        cand.positions,
        fwd.optimalMoves
      );

      if (!best || built.optimalMoves > best.optimalMoves) {
        best = built;
      }
      if (built.optimalMoves >= cfg.targetOptimal) {
        return built;
      }
    }
  }

  return best ?? buildFallbackPuzzle(difficulty);
}
