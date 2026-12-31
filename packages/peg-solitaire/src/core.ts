import { mulberry32 } from './rng';

export type DifficultyKey = 'facil' | 'medio' | 'dificil' | 'experto';

export type BoardShape = 'mini-cross' | 'diamond' | 'english' | 'european';

export interface DifficultyConfig {
  key: DifficultyKey;
  label: string;
  sub: string;
  minPegs: number;
  maxPegs: number;
}

export const DIFF_ORDER: DifficultyKey[] = ['facil', 'medio', 'dificil', 'experto'];

export const DIFFICULTIES: Record<DifficultyKey, DifficultyConfig> = {
  facil: {
    key: 'facil',
    label: 'Fácil',
    sub: '5×5 · 10–14 fichas',
    minPegs: 10,
    maxPegs: 14,
  },
  medio: {
    key: 'medio',
    label: 'Medio',
    sub: 'Diamante · 16–20 fichas',
    minPegs: 16,
    maxPegs: 20,
  },
  dificil: {
    key: 'dificil',
    label: 'Difícil',
    sub: 'Inglés · 22–28 fichas',
    minPegs: 22,
    maxPegs: 28,
  },
  experto: {
    key: 'experto',
    label: 'Experto',
    sub: 'Clásico 32 / 36 fichas',
    minPegs: 32,
    maxPegs: 36,
  },
};

export interface BitBoard {
  lo: number;
  hi: number;
}

export interface HoleCoord {
  r: number;
  c: number;
}

export interface PegMove {
  from: number;
  mid: number;
  to: number;
}

export interface BoardGeometry {
  shape: BoardShape;
  variantLabel: string;
  gridSize: number;
  holes: HoleCoord[];
  rcToId: number[];
  holeCount: number;
  moves: PegMove[];
  mFL: Uint32Array;
  mFH: Uint32Array;
  mML: Uint32Array;
  mMH: Uint32Array;
  mTL: Uint32Array;
  mTH: Uint32Array;
  mAL: Uint32Array;
  mAH: Uint32Array;
  adjL: Uint32Array;
  adjH: Uint32Array;
  d1: Uint8Array;
  d2: Uint8Array;
  syms: Int32Array[];
  invSyms: Int32Array[];
  pagodas: Int8Array[];
}

export interface PegPuzzle {
  difficulty: DifficultyKey;
  shape: BoardShape;
  variantLabel: string;
  gridSize: number;
  holeCount: number;
  targetHole: number;
  initialState: BitBoard;
  initialPegCount: number;
  solutionMoves: PegMove[];
  geometry: BoardGeometry;
}

export interface PegEvaluation {
  pegCount: number;
  legalMoves: PegMove[];
  solved: boolean;
  inTarget: boolean;
  deadEnd: boolean;
}

export interface PegHint {
  kind: 'move' | 'dead-end';
  move?: PegMove;
  toTarget?: boolean;
  reason: string;
}

// Verified 31-move solution for the classic 32-peg English Cross: empty (3,3) -> target (3,3)
const ENGLISH_EXPERT_PAIRS: ReadonlyArray<readonly [number, number]> = [
  [4, 16], [7, 9], [0, 8], [2, 0], [15, 3], [0, 8], [27, 15], [20, 22],
  [23, 21], [25, 23], [32, 24], [23, 25], [26, 24], [6, 20], [20, 22], [17, 29],
  [30, 32], [9, 7], [7, 21], [21, 23], [32, 24], [19, 17], [17, 29], [5, 17],
  [12, 10], [10, 24], [29, 17], [16, 14], [28, 16], [17, 15], [14, 16],
];

// Verified 35-move solution for the classic 36-peg European / French Cross: empty (2,3) -> target (4,3)
// (Center-to-center is mathematically impossible on the 37-hole board by Klein-4 diagonal parity.)
const EUROPEAN_EXPERT_PAIRS: ReadonlyArray<readonly [number, number]> = [
  [9, 11], [0, 10], [6, 4], [19, 6], [14, 12], [27, 13], [7, 20], [3, 5],
  [11, 13], [2, 12], [1, 11], [11, 9], [8, 10], [13, 11], [25, 27], [36, 26],
  [30, 32], [17, 30], [15, 17], [21, 19], [33, 31], [19, 32], [28, 26], [34, 24],
  [17, 30], [22, 24], [35, 25], [29, 31], [32, 30], [30, 17], [11, 9], [18, 16],
  [9, 23], [26, 24], [23, 25],
];

const TWO_POW_32 = 4294967296;
const DIRS: ReadonlyArray<readonly [number, number]> = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
];

export function packState(lo: number, hi: number): number {
  return (hi >>> 0) * TWO_POW_32 + (lo >>> 0);
}

export function cloneState(state: BitBoard): BitBoard {
  return { lo: state.lo >>> 0, hi: state.hi >>> 0 };
}

export function statesEqual(a: BitBoard, b: BitBoard): boolean {
  return (a.lo >>> 0) === (b.lo >>> 0) && (a.hi >>> 0) === (b.hi >>> 0);
}

export function hasPeg(state: BitBoard, holeId: number): boolean {
  if (holeId < 32) return ((state.lo >>> holeId) & 1) === 1;
  return ((state.hi >>> (holeId - 32)) & 1) === 1;
}

export function setPeg(state: BitBoard, holeId: number, occupied: boolean): BitBoard {
  let lo = state.lo >>> 0;
  let hi = state.hi >>> 0;
  if (holeId < 32) {
    const mask = (1 << holeId) >>> 0;
    lo = occupied ? (lo | mask) >>> 0 : (lo & ~mask) >>> 0;
  } else {
    const mask = (1 << (holeId - 32)) >>> 0;
    hi = occupied ? (hi | mask) >>> 0 : (hi & ~mask) >>> 0;
  }
  return { lo, hi };
}

function popcount32(v: number): number {
  let x = v >>> 0;
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

export function countPegs(state: BitBoard): number {
  return popcount32(state.lo) + popcount32(state.hi);
}

function isHoleInShape(shape: BoardShape, r: number, c: number): boolean {
  if (shape === 'mini-cross') {
    return !((r === 0 || r === 4) && (c === 0 || c === 4));
  }
  if (shape === 'diamond') {
    return Math.abs(r - 3) + Math.abs(c - 3) <= 3;
  }
  if (shape === 'english') {
    return !((r < 2 || r > 4) && (c < 2 || c > 4));
  }
  // European / French 37-hole cross: 7x7 minus the 12 outer corner holes
  if ((r === 0 || r === 6) && (c <= 1 || c >= 5)) return false;
  if ((r === 1 || r === 5) && (c === 0 || c === 6)) return false;
  return true;
}

function buildValidPagodas(
  gridSize: number,
  holes: HoleCoord[],
  moves: PegMove[],
): Int8Array[] {
  const n = holes.length;
  const result: Int8Array[] = [];
  const seen = new Set<string>();

  const tryAdd = (w: Int8Array): void => {
    let anyNonZero = false;
    for (let i = 0; i < n; i++) {
      if (w[i] !== 0) {
        anyNonZero = true;
        break;
      }
    }
    if (!anyNonZero) return;
    for (let i = 0; i < moves.length; i++) {
      const mv = moves[i];
      if (w[mv.from] + w[mv.mid] < w[mv.to]) return;
    }
    const sig = Array.from(w).join(',');
    if (seen.has(sig)) return;
    seen.add(sig);
    result.push(w);
  };

  if (gridSize === 7) {
    const rawTemplates: number[][][] = [
      // Golden BCG cross pagoda
      [
        [0, 0, -1, 0, -1, 0, 0],
        [0, 0, 1, 1, 1, 0, 0],
        [-1, 1, 0, 1, 0, 1, -1],
        [0, 1, 1, 1, 1, 1, 0],
        [-1, 1, 0, 1, 0, 1, -1],
        [0, 0, 1, 1, 1, 0, 0],
        [0, 0, -1, 0, -1, 0, 0],
      ],
      // BCG center-2 pagoda
      [
        [0, 0, -1, 0, -1, 0, 0],
        [0, 0, 1, 1, 1, 0, 0],
        [-1, 1, 0, 1, 0, 1, -1],
        [0, 1, 1, 2, 1, 1, 0],
        [-1, 1, 0, 1, 0, 1, -1],
        [0, 0, 1, 1, 1, 0, 0],
        [0, 0, -1, 0, -1, 0, 0],
      ],
      // Bell / BCG arm-tip pagoda
      [
        [0, 0, -1, 1, -1, 0, 0],
        [0, 0, 1, 0, 1, 0, 0],
        [-1, 1, 0, 1, 0, 1, -1],
        [1, 0, 1, 0, 1, 0, 1],
        [-1, 1, 0, 1, 0, 1, -1],
        [0, 0, 1, 0, 1, 0, 0],
        [0, 0, -1, 1, -1, 0, 0],
      ],
      // Central diamond resource
      [
        [0, 0, 0, 1, 0, 0, 0],
        [0, 0, 1, 0, 1, 0, 0],
        [0, 1, 0, 1, 0, 1, 0],
        [1, 0, 1, 0, 1, 0, 1],
        [0, 1, 0, 1, 0, 1, 0],
        [0, 0, 1, 0, 1, 0, 0],
        [0, 0, 0, 1, 0, 0, 0],
      ],
    ];
    for (const grid of rawTemplates) {
      const w = new Int8Array(n);
      for (let i = 0; i < n; i++) {
        w[i] = grid[holes[i].r][holes[i].c];
      }
      tryAdd(w);
    }
    const vecs1D: number[][] = [
      [0, 1, 1, 0, 1, 1, 0],
      [1, 0, 1, 1, 0, 1, 1],
      [1, 1, 0, 1, 1, 0, 1],
      [0, 1, 0, 1, 0, 1, 0],
      [1, 0, 1, 0, 1, 0, 1],
      [-1, 1, 0, 1, 0, 1, -1],
    ];
    for (const vx of vecs1D) {
      for (const vy of vecs1D) {
        // Keep only standard 0/1 products and pure center lines
        if (vx[0] < 0 && vy[0] < 0) continue;
        const w = new Int8Array(n);
        for (let i = 0; i < n; i++) {
          const h = holes[i];
          w[i] = vx[0] < 0 ? (h.r === 3 ? vx[h.c] : 0) : vy[0] < 0 ? (h.c === 3 ? vy[h.r] : 0) : vx[h.c] & vy[h.r];
        }
        tryAdd(w);
      }
    }
  } else {
    // 5x5 mini-cross valid 0/1/negative pagodas
    const vecs5: number[][] = [
      [0, 1, 0, 1, 0],
      [1, 0, 1, 0, 1],
      [0, 1, 1, 0, 1],
      [1, 0, 1, 1, 0],
      [-1, 1, 0, 1, -1],
    ];
    for (const vx of vecs5) {
      for (const vy of vecs5) {
        if (vx[0] < 0 && vy[0] < 0) continue;
        const w = new Int8Array(n);
        for (let i = 0; i < n; i++) {
          const h = holes[i];
          w[i] = vx[0] < 0 ? (h.r === 2 ? vx[h.c] : 0) : vy[0] < 0 ? (h.c === 2 ? vy[h.r] : 0) : vx[h.c] & vy[h.r];
        }
        tryAdd(w);
      }
    }
    const wCheckerA = new Int8Array(n);
    const wCheckerB = new Int8Array(n);
    for (let i = 0; i < n; i++) {
      wCheckerA[i] = (holes[i].r + holes[i].c) % 2;
      wCheckerB[i] = (holes[i].r + holes[i].c + 1) % 2;
    }
    tryAdd(wCheckerA);
    tryAdd(wCheckerB);
  }

  return result;
}

const GEOMETRY_CACHE = new Map<BoardShape, BoardGeometry>();

export function getBoardGeometry(shape: BoardShape): BoardGeometry {
  const cached = GEOMETRY_CACHE.get(shape);
  if (cached) return cached;

  const gridSize = shape === 'mini-cross' ? 5 : 7;
  const center = (gridSize - 1) >> 1;
  const holes: HoleCoord[] = [];
  const rcToId = new Array<number>(gridSize * gridSize).fill(-1);

  for (let r = 0; r < gridSize; r++) {
    for (let c = 0; c < gridSize; c++) {
      if (isHoleInShape(shape, r, c)) {
        rcToId[r * gridSize + c] = holes.length;
        holes.push({ r, c });
      }
    }
  }

  const holeCount = holes.length;
  const moves: PegMove[] = [];
  for (let i = 0; i < holeCount; i++) {
    const { r, c } = holes[i];
    for (const [dr, dc] of DIRS) {
      const mr = r + dr;
      const mc = c + dc;
      const tr = r + 2 * dr;
      const tc = c + 2 * dc;
      if (tr < 0 || tr >= gridSize || tc < 0 || tc >= gridSize) continue;
      const mid = rcToId[mr * gridSize + mc];
      const to = rcToId[tr * gridSize + tc];
      if (mid !== -1 && to !== -1) {
        moves.push({ from: i, mid, to });
      }
    }
  }

  const mFL = new Uint32Array(moves.length);
  const mFH = new Uint32Array(moves.length);
  const mML = new Uint32Array(moves.length);
  const mMH = new Uint32Array(moves.length);
  const mTL = new Uint32Array(moves.length);
  const mTH = new Uint32Array(moves.length);
  const mAL = new Uint32Array(moves.length);
  const mAH = new Uint32Array(moves.length);

  for (let i = 0; i < moves.length; i++) {
    const { from, mid, to } = moves[i];
    if (from < 32) mFL[i] = (1 << from) >>> 0;
    else mFH[i] = (1 << (from - 32)) >>> 0;
    if (mid < 32) mML[i] = (1 << mid) >>> 0;
    else mMH[i] = (1 << (mid - 32)) >>> 0;
    if (to < 32) mTL[i] = (1 << to) >>> 0;
    else mTH[i] = (1 << (to - 32)) >>> 0;
    mAL[i] = (mFL[i] | mML[i] | mTL[i]) >>> 0;
    mAH[i] = (mFH[i] | mMH[i] | mTH[i]) >>> 0;
  }

  const adjL = new Uint32Array(holeCount);
  const adjH = new Uint32Array(holeCount);
  const d1 = new Uint8Array(holeCount);
  const d2 = new Uint8Array(holeCount);

  for (let i = 0; i < holeCount; i++) {
    const { r, c } = holes[i];
    d1[i] = (r + c) % 3;
    d2[i] = (r - c + 12) % 3;
    for (const [dr, dc] of DIRS) {
      const nr = r + dr;
      const nc = c + dc;
      if (nr < 0 || nr >= gridSize || nc < 0 || nc >= gridSize) continue;
      const nid = rcToId[nr * gridSize + nc];
      if (nid === -1) continue;
      if (nid < 32) adjL[i] = (adjL[i] | (1 << nid)) >>> 0;
      else adjH[i] = (adjH[i] | (1 << (nid - 32))) >>> 0;
    }
  }

  const syms: Int32Array[] = [];
  const invSyms: Int32Array[] = [];
  for (let flip = 0; flip < 2; flip++) {
    for (let rot = 0; rot < 4; rot++) {
      const map = new Int32Array(holeCount);
      const inv = new Int32Array(holeCount);
      for (let i = 0; i < holeCount; i++) {
        let r = holes[i].r - center;
        let c = holes[i].c - center;
        if (flip === 1) c = -c;
        for (let k = 0; k < rot; k++) {
          const tmp = r;
          r = c;
          c = -tmp;
        }
        const mapped = rcToId[(r + center) * gridSize + (c + center)];
        map[i] = mapped;
        inv[mapped] = i;
      }
      syms.push(map);
      invSyms.push(inv);
    }
  }

  const variantLabel =
    shape === 'mini-cross'
      ? 'Cruz 5×5'
      : shape === 'diamond'
        ? 'Diamante 7×7'
        : shape === 'english'
          ? 'Inglés 33'
          : 'Europeo 37';

  const pagodas = buildValidPagodas(gridSize, holes, moves);

  const geom: BoardGeometry = {
    shape,
    variantLabel,
    gridSize,
    holes,
    rcToId,
    holeCount,
    moves,
    mFL,
    mFH,
    mML,
    mMH,
    mTL,
    mTH,
    mAL,
    mAH,
    adjL,
    adjH,
    d1,
    d2,
    syms,
    invSyms,
    pagodas,
  };
  GEOMETRY_CACHE.set(shape, geom);
  return geom;
}

function moveFromPair(geom: BoardGeometry, from: number, to: number): PegMove {
  const fh = geom.holes[from];
  const th = geom.holes[to];
  const mr = (fh.r + th.r) >> 1;
  const mc = (fh.c + th.c) >> 1;
  const mid = geom.rcToId[mr * geom.gridSize + mc];
  if (mid === -1 || Math.abs(fh.r - th.r) + Math.abs(fh.c - th.c) !== 2) {
    throw new Error(`Invalid jump pair ${from} -> ${to} on ${geom.shape}`);
  }
  return { from, mid, to };
}

function fullBoardExcept(holeCount: number, emptyHole: number): BitBoard {
  let lo = 0;
  let hi = 0;
  for (let i = 0; i < holeCount; i++) {
    if (i === emptyHole) continue;
    if (i < 32) lo |= 1 << i;
    else hi |= 1 << (i - 32);
  }
  return { lo: lo >>> 0, hi: hi >>> 0 };
}

export function isMoveLegal(geom: BoardGeometry, state: BitBoard, move: PegMove): boolean {
  if (
    move.from < 0 ||
    move.from >= geom.holeCount ||
    move.mid < 0 ||
    move.mid >= geom.holeCount ||
    move.to < 0 ||
    move.to >= geom.holeCount
  ) {
    return false;
  }
  return hasPeg(state, move.from) && hasPeg(state, move.mid) && !hasPeg(state, move.to);
}

export function applyMove(state: BitBoard, move: PegMove): BitBoard {
  let lo = state.lo >>> 0;
  let hi = state.hi >>> 0;
  for (const id of [move.from, move.mid, move.to]) {
    if (id < 32) lo = (lo ^ (1 << id)) >>> 0;
    else hi = (hi ^ (1 << (id - 32))) >>> 0;
  }
  return { lo, hi };
}

export function getLegalMoves(geom: BoardGeometry, state: BitBoard): PegMove[] {
  const { moves, mFL, mFH, mML, mMH, mTL, mTH } = geom;
  const lo = state.lo >>> 0;
  const hi = state.hi >>> 0;
  const out: PegMove[] = [];
  for (let i = 0; i < moves.length; i++) {
    // Check single-bit presence via !== 0 to avoid signed/unsigned mismatch on bit 31
    if (
      ((lo & mFL[i]) | (hi & mFH[i])) !== 0 &&
      ((lo & mML[i]) | (hi & mMH[i])) !== 0 &&
      ((lo & mTL[i]) | (hi & mTH[i])) === 0
    ) {
      out.push(moves[i]);
    }
  }
  return out;
}

export function getLegalMovesFrom(geom: BoardGeometry, state: BitBoard, fromHole: number): PegMove[] {
  return getLegalMoves(geom, state).filter((m) => m.from === fromHole);
}

export function evaluatePegBoard(puzzle: PegPuzzle, state: BitBoard): PegEvaluation {
  const pegCount = countPegs(state);
  const legalMoves = getLegalMoves(puzzle.geometry, state);
  const solved = pegCount === 1;
  const inTarget = solved && hasPeg(state, puzzle.targetHole);
  const deadEnd = pegCount > 1 && legalMoves.length === 0;
  return { pegCount, legalMoves, solved, inTarget, deadEnd };
}

function generateReverseExpanded(
  geom: BoardGeometry,
  targetHole: number,
  targetPegs: number,
  rng: () => number,
): { initialState: BitBoard; solutionMoves: PegMove[] } {
  const { moves, mFL, mFH, mML, mMH, mTL, mTH, mAL, mAH, holes } = geom;
  const targetCoord = holes[targetHole];
  let fallback: { initialState: BitBoard; solutionMoves: PegMove[] } | null = null;

  // Prefer a starting layout where the target hole is visually empty so the player sees the goal right away.
  const collectRevCandidates = (lo: number, hi: number, pegs: number): { idxs: number[]; weights: number[]; total: number } => {
    const idxs: number[] = [];
    const weights: number[] = [];
    let total = 0;
    for (let i = 0; i < moves.length; i++) {
      // Reverse jump of (from -> mid -> to): currently to=1, mid=0, from=0
      if (
        ((lo & mTL[i]) | (hi & mTH[i])) !== 0 &&
        ((lo & mML[i]) | (hi & mMH[i])) === 0 &&
        ((lo & mFL[i]) | (hi & mFH[i])) === 0
      ) {
        const mv = moves[i];
        const fh = holes[mv.from];
        const df = Math.abs(fh.r - targetCoord.r) + Math.abs(fh.c - targetCoord.c);
        // Slightly prefer compact expansion while keeping strong variety across arms
        let w = 1.0 + Math.max(0, 4 - df) * 0.22;
        if (pegs === 1) w = 1.0;
        if (mv.to === targetHole) w *= 2.0;
        idxs.push(i);
        weights.push(w);
        total += w;
      }
    }
    return { idxs, weights, total };
  };

  for (let attempt = 0; attempt < 90; attempt++) {
    let lo = targetHole < 32 ? (1 << targetHole) >>> 0 : 0;
    let hi = targetHole >= 32 ? (1 << (targetHole - 32)) >>> 0 : 0;
    const revMoves: PegMove[] = [];
    let pegs = 1;
    let stuck = false;

    while (pegs < targetPegs) {
      const { idxs, weights, total } = collectRevCandidates(lo, hi, pegs);
      if (idxs.length === 0) {
        stuck = true;
        break;
      }
      let pick = rng() * total;
      let chosenIdx = idxs[idxs.length - 1];
      for (let k = 0; k < idxs.length; k++) {
        pick -= weights[k];
        if (pick <= 0) {
          chosenIdx = idxs[k];
          break;
        }
      }
      lo = (lo ^ mAL[chosenIdx]) >>> 0;
      hi = (hi ^ mAH[chosenIdx]) >>> 0;
      revMoves.push(moves[chosenIdx]);
      pegs++;
    }

    if (!stuck && pegs === targetPegs) {
      const candidateState: BitBoard = { lo, hi };
      const solutionMoves = revMoves.reverse();
      if (!fallback) fallback = { initialState: candidateState, solutionMoves };
      if (!hasPeg(candidateState, targetHole)) {
        return { initialState: candidateState, solutionMoves };
      }
    }
  }

  if (fallback) return fallback;

  // Randomized D4-canonical backtracking DFS fallback for tight shapes (e.g. all 8 canonical 20-peg states on the 25-hole diamond)
  const activeSyms = geom.syms.filter((s) => s[targetHole] === targetHole);
  const visited = new Set<number>();
  const path: PegMove[] = [];
  let nodes = 0;
  const maxNodes = 150000;
  const initLo = targetHole < 32 ? (1 << targetHole) >>> 0 : 0;
  const initHi = targetHole >= 32 ? (1 << (targetHole - 32)) >>> 0 : 0;

  const backtrack = (lo: number, hi: number, pegs: number): BitBoard | null => {
    if (pegs === targetPegs) return { lo, hi };
    if (++nodes > maxNodes) return null;
    const key = canonicalKey(lo, hi, activeSyms);
    if (visited.has(key)) return null;

    const { idxs } = collectRevCandidates(lo, hi, pegs);
    // Fisher-Yates shuffle using seeded rng
    for (let i = idxs.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = idxs[i];
      idxs[i] = idxs[j];
      idxs[j] = tmp;
    }

    for (let k = 0; k < idxs.length; k++) {
      const chosenIdx = idxs[k];
      const nl = (lo ^ mAL[chosenIdx]) >>> 0;
      const nh = (hi ^ mAH[chosenIdx]) >>> 0;
      path.push(moves[chosenIdx]);
      const res = backtrack(nl, nh, pegs + 1);
      if (res) return res;
      path.pop();
    }

    visited.add(key);
    return null;
  };

  const solvedState = backtrack(initLo, initHi, 1);
  if (solvedState) {
    return { initialState: solvedState, solutionMoves: path.reverse() };
  }

  throw new Error(`Reverse-jump expansion could not reach ${targetPegs} pegs on ${geom.shape}`);
}

export function generatePegPuzzle(seedNum: number, difficulty: DifficultyKey): PegPuzzle {
  const cfg = DIFFICULTIES[difficulty];
  const rng = mulberry32(seedNum ^ 0x51f15e);

  if (difficulty === 'experto') {
    const isEuro = (seedNum & 1) === 1;
    const shape: BoardShape = isEuro ? 'european' : 'english';
    const geom = getBoardGeometry(shape);
    const startHole = isEuro
      ? geom.rcToId[2 * geom.gridSize + 3]
      : geom.rcToId[3 * geom.gridSize + 3];
    const targetHole = isEuro
      ? geom.rcToId[4 * geom.gridSize + 3]
      : geom.rcToId[3 * geom.gridSize + 3];
    const rawPairs = isEuro ? EUROPEAN_EXPERT_PAIRS : ENGLISH_EXPERT_PAIRS;
    const solutionMoves = rawPairs.map(([f, t]) => moveFromPair(geom, f, t));
    const initialState = fullBoardExcept(geom.holeCount, startHole);

    return {
      difficulty,
      shape,
      variantLabel: geom.variantLabel,
      gridSize: geom.gridSize,
      holeCount: geom.holeCount,
      targetHole,
      initialState,
      initialPegCount: geom.holeCount - 1,
      solutionMoves,
      geometry: geom,
    };
  }

  const shape: BoardShape =
    difficulty === 'facil' ? 'mini-cross' : difficulty === 'medio' ? 'diamond' : 'english';
  const geom = getBoardGeometry(shape);
  const center = (geom.gridSize - 1) >> 1;
  const targetHole = geom.rcToId[center * geom.gridSize + center];
  const targetPegs = cfg.minPegs + Math.floor(rng() * (cfg.maxPegs - cfg.minPegs + 1));
  const { initialState, solutionMoves } = generateReverseExpanded(geom, targetHole, targetPegs, rng);

  return {
    difficulty,
    shape,
    variantLabel: geom.variantLabel,
    gridSize: geom.gridSize,
    holeCount: geom.holeCount,
    targetHole,
    initialState,
    initialPegCount: countPegs(initialState),
    solutionMoves,
    geometry: geom,
  };
}

// ---------- Klein-4 Diagonal Parity & Pagoda Pruning ----------

function checkKlein4Parity(
  geom: BoardGeometry,
  lo: number,
  hi: number,
  pegs: number,
  targetHole: number | null,
): boolean {
  let d1c0 = 0;
  let d1c1 = 0;
  let d1c2 = 0;
  let d2c0 = 0;
  let d2c1 = 0;
  let d2c2 = 0;

  let tmp = lo;
  while (tmp !== 0) {
    const bit = tmp & -tmp;
    const i = 31 - Math.clz32(bit);
    const a = geom.d1[i];
    if (a === 0) d1c0 ^= 1;
    else if (a === 1) d1c1 ^= 1;
    else d1c2 ^= 1;
    const b = geom.d2[i];
    if (b === 0) d2c0 ^= 1;
    else if (b === 1) d2c1 ^= 1;
    else d2c2 ^= 1;
    tmp ^= bit;
  }
  tmp = hi;
  while (tmp !== 0) {
    const bit = tmp & -tmp;
    const i = 32 + 31 - Math.clz32(bit);
    const a = geom.d1[i];
    if (a === 0) d1c0 ^= 1;
    else if (a === 1) d1c1 ^= 1;
    else d1c2 ^= 1;
    const b = geom.d2[i];
    if (b === 0) d2c0 ^= 1;
    else if (b === 1) d2c1 ^= 1;
    else d2c2 ^= 1;
    tmp ^= bit;
  }

  const flip = (pegs - 1) & 1;
  d1c0 ^= flip;
  d1c1 ^= flip;
  d1c2 ^= flip;
  d2c0 ^= flip;
  d2c1 ^= flip;
  d2c2 ^= flip;

  if (d1c0 + d1c1 + d1c2 !== 1 || d2c0 + d2c1 + d2c2 !== 1) return false;

  if (targetHole !== null) {
    const td1 = geom.d1[targetHole];
    const td2 = geom.d2[targetHole];
    const ok1 = td1 === 0 ? d1c0 === 1 : td1 === 1 ? d1c1 === 1 : d1c2 === 1;
    const ok2 = td2 === 0 ? d2c0 === 1 : td2 === 1 ? d2c1 === 1 : d2c2 === 1;
    if (!ok1 || !ok2) return false;
  }
  return true;
}

function checkPagodas(geom: BoardGeometry, lo: number, hi: number, targetHole: number): boolean {
  const { pagodas } = geom;
  for (let p = 0; p < pagodas.length; p++) {
    const w = pagodas[p];
    let sum = 0;
    let tmp = lo;
    while (tmp !== 0) {
      const bit = tmp & -tmp;
      sum += w[31 - Math.clz32(bit)];
      tmp ^= bit;
    }
    tmp = hi;
    while (tmp !== 0) {
      const bit = tmp & -tmp;
      sum += w[32 + 31 - Math.clz32(bit)];
      tmp ^= bit;
    }
    if (sum < w[targetHole]) return false;
  }
  return true;
}

function applySym(lo: number, hi: number, sym: Int32Array): BitBoard {
  let nl = 0;
  let nh = 0;
  let tmp = lo;
  while (tmp !== 0) {
    const bit = tmp & -tmp;
    const mapped = sym[31 - Math.clz32(bit)];
    if (mapped < 32) nl |= 1 << mapped;
    else nh |= 1 << (mapped - 32);
    tmp ^= bit;
  }
  tmp = hi;
  while (tmp !== 0) {
    const bit = tmp & -tmp;
    const mapped = sym[32 + 31 - Math.clz32(bit)];
    if (mapped < 32) nl |= 1 << mapped;
    else nh |= 1 << (mapped - 32);
    tmp ^= bit;
  }
  return { lo: nl >>> 0, hi: nh >>> 0 };
}

function canonicalKey(lo: number, hi: number, syms: Int32Array[]): number {
  let best = packState(lo, hi);
  for (let s = 1; s < syms.length; s++) {
    const sym = syms[s];
    let nl = 0;
    let nh = 0;
    let tmp = lo;
    while (tmp !== 0) {
      const bit = tmp & -tmp;
      const mapped = sym[31 - Math.clz32(bit)];
      if (mapped < 32) nl |= 1 << mapped;
      else nh |= 1 << (mapped - 32);
      tmp ^= bit;
    }
    tmp = hi;
    while (tmp !== 0) {
      const bit = tmp & -tmp;
      const mapped = sym[32 + 31 - Math.clz32(bit)];
      if (mapped < 32) nl |= 1 << mapped;
      else nh |= 1 << (mapped - 32);
      tmp ^= bit;
    }
    const key = packState(nl, nh);
    if (key < best) best = key;
  }
  return best;
}

function tryMatchSolutionTable(puzzle: PegPuzzle, state: BitBoard): PegMove | null {
  const geom = puzzle.geometry;
  const target = puzzle.targetHole;
  const table = new Map<number, number>();
  let cur = cloneState(puzzle.initialState);
  for (let i = 0; i < puzzle.solutionMoves.length; i++) {
    table.set(packState(cur.lo, cur.hi), i);
    cur = applyMove(cur, puzzle.solutionMoves[i]);
  }

  for (let s = 0; s < geom.syms.length; s++) {
    const sym = geom.syms[s];
    if (sym[target] !== target) continue;
    const mapped = applySym(state.lo, state.hi, sym);
    const idx = table.get(packState(mapped.lo, mapped.hi));
    if (idx !== undefined) {
      const solMove = puzzle.solutionMoves[idx];
      const inv = geom.invSyms[s];
      return {
        from: inv[solMove.from],
        mid: inv[solMove.mid],
        to: inv[solMove.to],
      };
    }
  }
  return null;
}

interface SearchResult {
  move: PegMove | null;
  exhausted: boolean;
}

function dfsSolve(
  geom: BoardGeometry,
  start: BitBoard,
  startPegs: number,
  targetHole: number | null,
  maxNodes: number,
): SearchResult {
  if (!checkKlein4Parity(geom, start.lo, start.hi, startPegs, targetHole)) {
    return { move: null, exhausted: true };
  }
  if (targetHole !== null && !checkPagodas(geom, start.lo, start.hi, targetHole)) {
    return { move: null, exhausted: true };
  }

  const { moves, mFL, mFH, mML, mMH, mTL, mTH, mAL, mAH, holes, syms } = geom;
  const activeSyms =
    targetHole === null ? syms : syms.filter((s) => s[targetHole] === targetHole);
  const tLo = targetHole !== null && targetHole < 32 ? (1 << targetHole) >>> 0 : 0;
  const tHi = targetHole !== null && targetHole >= 32 ? (1 << (targetHole - 32)) >>> 0 : 0;
  const focus = targetHole !== null ? holes[targetHole] : { r: (geom.gridSize - 1) >> 1, c: (geom.gridSize - 1) >> 1 };

  // Prefer clearing outer pegs inward toward the target
  const moveOrder = Array.from({ length: moves.length }, (_, i) => i).sort((a, b) => {
    const ma = moves[a];
    const mb = moves[b];
    const dfa = (holes[ma.from].r - focus.r) ** 2 + (holes[ma.from].c - focus.c) ** 2;
    const dta = (holes[ma.to].r - focus.r) ** 2 + (holes[ma.to].c - focus.c) ** 2;
    const dfb = (holes[mb.from].r - focus.r) ** 2 + (holes[mb.from].c - focus.c) ** 2;
    const dtb = (holes[mb.to].r - focus.r) ** 2 + (holes[mb.to].c - focus.c) ** 2;
    return (dfb - dtb) * 4 + dfb - ((dfa - dta) * 4 + dfa);
  });

  const visited = new Set<number>();
  let nodes = 0;
  let capped = false;
  let firstMove: PegMove | null = null;

  const recurse = (lo: number, hi: number, pegs: number, depth: number): boolean => {
    if (pegs === 1) {
      if (targetHole === null) return true;
      return (lo >>> 0) === tLo && (hi >>> 0) === tHi;
    }
    if (targetHole !== null && !checkPagodas(geom, lo, hi, targetHole)) return false;
    if (++nodes > maxNodes) {
      capped = true;
      return false;
    }
    const key = canonicalKey(lo, hi, activeSyms);
    if (visited.has(key)) return false;

    for (let oi = 0; oi < moveOrder.length; oi++) {
      const i = moveOrder[oi];
      if (
        ((lo & mFL[i]) | (hi & mFH[i])) !== 0 &&
        ((lo & mML[i]) | (hi & mMH[i])) !== 0 &&
        ((lo & mTL[i]) | (hi & mTH[i])) === 0
      ) {
        const nl = (lo ^ mAL[i]) >>> 0;
        const nh = (hi ^ mAH[i]) >>> 0;
        if (recurse(nl, nh, pegs - 1, depth + 1)) {
          if (depth === 0) firstMove = moves[i];
          return true;
        }
        if (capped) return false;
      }
    }
    visited.add(key);
    return false;
  };

  const found = recurse(start.lo >>> 0, start.hi >>> 0, startPegs, 0);
  return { move: found ? firstMove : null, exhausted: !capped };
}

function beamSolve(
  geom: BoardGeometry,
  start: BitBoard,
  startPegs: number,
  targetHole: number | null,
  beamWidth: number,
): PegMove | null {
  if (!checkKlein4Parity(geom, start.lo, start.hi, startPegs, targetHole)) return null;
  if (targetHole !== null && !checkPagodas(geom, start.lo, start.hi, targetHole)) return null;

  const { moves, mFL, mFH, mML, mMH, mTL, mTH, mAL, mAH, adjL, adjH, holes, syms } = geom;
  const activeSyms =
    targetHole === null ? syms : syms.filter((s) => s[targetHole] === targetHole);
  const tLo = targetHole !== null && targetHole < 32 ? (1 << targetHole) >>> 0 : 0;
  const tHi = targetHole !== null && targetHole >= 32 ? (1 << (targetHole - 32)) >>> 0 : 0;
  const focus = targetHole !== null ? holes[targetHole] : { r: (geom.gridSize - 1) >> 1, c: (geom.gridSize - 1) >> 1 };

  const dist2 = new Float32Array(geom.holeCount);
  for (let i = 0; i < geom.holeCount; i++) {
    dist2[i] = (holes[i].r - focus.r) ** 2 + (holes[i].c - focus.c) ** 2;
  }

  const scoreState = (lo: number, hi: number): number => {
    let iso = 0;
    let d = 0;
    let tmp = lo;
    while (tmp !== 0) {
      const bit = tmp & -tmp;
      const i = 31 - Math.clz32(bit);
      d += dist2[i];
      if ((lo & adjL[i]) === 0 && (hi & adjH[i]) === 0) iso++;
      tmp ^= bit;
    }
    tmp = hi;
    while (tmp !== 0) {
      const bit = tmp & -tmp;
      const i = 32 + 31 - Math.clz32(bit);
      d += dist2[i];
      if ((lo & adjL[i]) === 0 && (hi & adjH[i]) === 0) iso++;
      tmp ^= bit;
    }
    let mob = 0;
    for (let i = 0; i < moves.length; i++) {
      if (
        ((lo & mFL[i]) | (hi & mFH[i])) !== 0 &&
        ((lo & mML[i]) | (hi & mMH[i])) !== 0 &&
        ((lo & mTL[i]) | (hi & mTH[i])) === 0
      ) {
        mob++;
      }
    }
    return iso * 30 + d * 0.6 - mob * 1.5;
  };

  interface BeamNode {
    lo: number;
    hi: number;
    firstMove: number;
    score: number;
  }

  let layer: BeamNode[] = [{ lo: start.lo >>> 0, hi: start.hi >>> 0, firstMove: -1, score: 0 }];
  const steps = startPegs - 1;

  for (let step = 0; step < steps; step++) {
    const nextMap = new Map<number, BeamNode>();
    for (let idx = 0; idx < layer.length; idx++) {
      const node = layer[idx];
      const { lo, hi } = node;
      for (let i = 0; i < moves.length; i++) {
        if (
          ((lo & mFL[i]) | (hi & mFH[i])) !== 0 &&
          ((lo & mML[i]) | (hi & mMH[i])) !== 0 &&
          ((lo & mTL[i]) | (hi & mTH[i])) === 0
        ) {
          const nl = (lo ^ mAL[i]) >>> 0;
          const nh = (hi ^ mAH[i]) >>> 0;
          const firstMove = step === 0 ? i : node.firstMove;
          if (step === steps - 1) {
            if (targetHole === null || (nl === tLo && nh === tHi)) {
              return moves[firstMove];
            }
            continue;
          }
          if (targetHole !== null && !checkPagodas(geom, nl, nh, targetHole)) continue;
          const key = canonicalKey(nl, nh, activeSyms);
          if (nextMap.has(key)) continue;
          nextMap.set(key, { lo: nl, hi: nh, firstMove, score: scoreState(nl, nh) });
        }
      }
    }
    if (nextMap.size === 0) return null;
    const arr = Array.from(nextMap.values());
    arr.sort((a, b) => a.score - b.score);
    layer = arr.length > beamWidth ? arr.slice(0, beamWidth) : arr;
  }

  return null;
}

export function getPegHint(puzzle: PegPuzzle, state: BitBoard): PegHint {
  const geom = puzzle.geometry;
  const pegs = countPegs(state);
  if (pegs <= 1) {
    return { kind: 'dead-end', reason: '¡Ya queda una sola ficha!' };
  }

  const legal = getLegalMoves(geom, state);
  if (legal.length === 0) {
    return { kind: 'dead-end', reason: 'No quedan saltos legales — retrocede o reinicia.' };
  }

  // 1. Instant lookup along verified solution table (including D4 target-fixing symmetries)
  const tableMove = tryMatchSolutionTable(puzzle, state);
  if (tableMove && isMoveLegal(geom, state, tableMove)) {
    return {
      kind: 'move',
      move: tableMove,
      toTarget: true,
      reason: 'Siguiente salto hacia el agujero meta.',
    };
  }

  // 2. Try bounded D4-canonical DFS + Pagoda + Klein-4 parity toward exact targetHole
  const targetDfsBudget = pegs <= 16 ? 70000 : pegs <= 22 ? 35000 : 12000;
  const targetDfs = dfsSolve(geom, state, pegs, puzzle.targetHole, targetDfsBudget);
  if (targetDfs.move) {
    return {
      kind: 'move',
      move: targetDfs.move,
      toTarget: true,
      reason: 'Salto verificado hacia el agujero meta.',
    };
  }

  // 3. For larger divergent boards where DFS hit its node cap, try fast beam search toward targetHole
  if (!targetDfs.exhausted) {
    const beamMove = beamSolve(geom, state, pegs, puzzle.targetHole, pegs <= 26 ? 900 : 600);
    if (beamMove) {
      return {
        kind: 'move',
        move: beamMove,
        toTarget: true,
        reason: 'Salto verificado hacia el agujero meta.',
      };
    }
  }

  // 4. Fallback: check whether ANY 1-peg finish is still reachable
  const anyDfs = dfsSolve(geom, state, pegs, null, 25000);
  if (anyDfs.move) {
    return {
      kind: 'move',
      move: anyDfs.move,
      toTarget: false,
      reason: 'Sin final en la meta — salto para dejar una sola ficha.',
    };
  }
  if (!anyDfs.exhausted) {
    const anyBeam = beamSolve(geom, state, pegs, null, 450);
    if (anyBeam) {
      return {
        kind: 'move',
        move: anyBeam,
        toTarget: false,
        reason: 'Sin final en la meta — salto alternativo.',
      };
    }
  }

  if (anyDfs.exhausted) {
    return {
      kind: 'dead-end',
      reason: 'Sin salida desde aquí — retrocede con Deshacer.',
    };
  }

  return {
    kind: 'dead-end',
    reason: 'Sin salida clara desde aquí — prueba a retroceder.',
  };
}
