import { mulberry32 } from './rng';

export type DifficultyKey = 'facil' | 'medio' | 'dificil' | 'experto';

export const DIFF_ORDER: readonly DifficultyKey[] = ['facil', 'medio', 'dificil', 'experto'];

export interface DifficultyConfig {
  label: string;
  sub: string;
  size: number;
  minClueRatio: number;
  maxClueRatio: number;
  stripZerosFirst: boolean;
  minPerimeterFactor: number;
  targetFillMin: number;
  targetFillMax: number;
}

export const DIFFICULTIES: Record<DifficultyKey, DifficultyConfig> = {
  facil: {
    label: 'Fácil',
    sub: '5×5',
    size: 5,
    minClueRatio: 0.56,
    maxClueRatio: 0.64,
    stripZerosFirst: false,
    minPerimeterFactor: 2.8,
    targetFillMin: 0.36,
    targetFillMax: 0.64,
  },
  medio: {
    label: 'Medio',
    sub: '7×7',
    size: 7,
    minClueRatio: 0.45,
    maxClueRatio: 0.52,
    stripZerosFirst: false,
    minPerimeterFactor: 3.4,
    targetFillMin: 0.38,
    targetFillMax: 0.62,
  },
  dificil: {
    label: 'Difícil',
    sub: '9×9',
    size: 9,
    minClueRatio: 0.38,
    maxClueRatio: 0.44,
    stripZerosFirst: true,
    minPerimeterFactor: 4.0,
    targetFillMin: 0.38,
    targetFillMax: 0.62,
  },
  experto: {
    label: 'Experto',
    sub: '11×11',
    size: 11,
    minClueRatio: 0.34,
    maxClueRatio: 0.40,
    stripZerosFirst: true,
    minPerimeterFactor: 4.5,
    targetFillMin: 0.38,
    targetFillMax: 0.62,
  },
};

/** Board cell/edge state: 0 = vacío, 1 = línea, 2 = marca X */
export type EdgeState = 0 | 1 | 2;

export interface LatticeTopo {
  size: number;
  numVerts: number;
  numCells: number;
  numH: number;
  numV: number;
  numEdges: number;
  /** [v0, v1] for each edge */
  edgeVerts: Int32Array;
  /** [c0, c1] for each edge (-1 if border) */
  edgeCells: Int32Array;
  /** 1 for horizontal, 0 for vertical */
  edgeIsH: Uint8Array;
  edgeR: Uint8Array;
  edgeC: Uint8Array;
  /** [top, right, bottom, left] edge indices for each cell */
  cellEdges: Int32Array;
  /** [NW, NE, SE, SW] vertex indices for each cell */
  cellVerts: Int32Array;
  /** [up, right, down, left] edge indices for each vertex (-1 if out of bounds) */
  vertEdges: Int32Array;
  /** Max possible degree of vertex (2, 3, or 4) */
  vertDegMax: Uint8Array;
  /** [NW, NE, SE, SW] cell indices around each vertex (-1 if out of bounds) */
  vertCells: Int32Array;
}

const topoCache = new Map<number, LatticeTopo>();

export function hEdgeIndex(n: number, r: number, c: number): number {
  return r * n + c;
}

export function vEdgeIndex(n: number, r: number, c: number): number {
  return (n + 1) * n + r * (n + 1) + c;
}

export function getTopo(n: number): LatticeTopo {
  const cached = topoCache.get(n);
  if (cached) return cached;

  const numVerts = (n + 1) * (n + 1);
  const numCells = n * n;
  const numH = (n + 1) * n;
  const numV = n * (n + 1);
  const numEdges = numH + numV;

  const edgeVerts = new Int32Array(numEdges * 2);
  const edgeCells = new Int32Array(numEdges * 2);
  const edgeIsH = new Uint8Array(numEdges);
  const edgeR = new Uint8Array(numEdges);
  const edgeC = new Uint8Array(numEdges);

  for (let r = 0; r <= n; r++) {
    for (let c = 0; c < n; c++) {
      const e = r * n + c;
      edgeIsH[e] = 1;
      edgeR[e] = r;
      edgeC[e] = c;
      edgeVerts[e * 2] = r * (n + 1) + c;
      edgeVerts[e * 2 + 1] = r * (n + 1) + (c + 1);
      edgeCells[e * 2] = r > 0 ? (r - 1) * n + c : -1;
      edgeCells[e * 2 + 1] = r < n ? r * n + c : -1;
    }
  }

  for (let r = 0; r < n; r++) {
    for (let c = 0; c <= n; c++) {
      const e = numH + r * (n + 1) + c;
      edgeIsH[e] = 0;
      edgeR[e] = r;
      edgeC[e] = c;
      edgeVerts[e * 2] = r * (n + 1) + c;
      edgeVerts[e * 2 + 1] = (r + 1) * (n + 1) + c;
      edgeCells[e * 2] = c > 0 ? r * n + (c - 1) : -1;
      edgeCells[e * 2 + 1] = c < n ? r * n + c : -1;
    }
  }

  const cellEdges = new Int32Array(numCells * 4);
  const cellVerts = new Int32Array(numCells * 4);
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const ci = r * n + c;
      cellEdges[ci * 4] = r * n + c; // top
      cellEdges[ci * 4 + 1] = numH + r * (n + 1) + (c + 1); // right
      cellEdges[ci * 4 + 2] = (r + 1) * n + c; // bottom
      cellEdges[ci * 4 + 3] = numH + r * (n + 1) + c; // left

      cellVerts[ci * 4] = r * (n + 1) + c; // NW
      cellVerts[ci * 4 + 1] = r * (n + 1) + (c + 1); // NE
      cellVerts[ci * 4 + 2] = (r + 1) * (n + 1) + (c + 1); // SE
      cellVerts[ci * 4 + 3] = (r + 1) * (n + 1) + c; // SW
    }
  }

  const vertEdges = new Int32Array(numVerts * 4);
  const vertDegMax = new Uint8Array(numVerts);
  const vertCells = new Int32Array(numVerts * 4);
  for (let vr = 0; vr <= n; vr++) {
    for (let vc = 0; vc <= n; vc++) {
      const vi = vr * (n + 1) + vc;
      const up = vr > 0 ? numH + (vr - 1) * (n + 1) + vc : -1;
      const right = vc < n ? vr * n + vc : -1;
      const down = vr < n ? numH + vr * (n + 1) + vc : -1;
      const left = vc > 0 ? vr * n + (vc - 1) : -1;
      vertEdges[vi * 4] = up;
      vertEdges[vi * 4 + 1] = right;
      vertEdges[vi * 4 + 2] = down;
      vertEdges[vi * 4 + 3] = left;
      vertDegMax[vi] =
        (up >= 0 ? 1 : 0) + (right >= 0 ? 1 : 0) + (down >= 0 ? 1 : 0) + (left >= 0 ? 1 : 0);

      vertCells[vi * 4] = vr > 0 && vc > 0 ? (vr - 1) * n + (vc - 1) : -1; // NW
      vertCells[vi * 4 + 1] = vr > 0 && vc < n ? (vr - 1) * n + vc : -1; // NE
      vertCells[vi * 4 + 2] = vr < n && vc < n ? vr * n + vc : -1; // SE
      vertCells[vi * 4 + 3] = vr < n && vc > 0 ? vr * n + (vc - 1) : -1; // SW
    }
  }

  const topo: LatticeTopo = {
    size: n,
    numVerts,
    numCells,
    numH,
    numV,
    numEdges,
    edgeVerts,
    edgeCells,
    edgeIsH,
    edgeR,
    edgeC,
    cellEdges,
    cellVerts,
    vertEdges,
    vertDegMax,
    vertCells,
  };
  topoCache.set(n, topo);
  return topo;
}

export interface SlitherlinkPuzzle {
  size: number;
  /** Length N*N; values in {-1, 0, 1, 2, 3} */
  clues: Int8Array;
  /** Length numEdges; values in {0 (off), 1 (on)} */
  solution: Uint8Array;
  difficulty: DifficultyKey;
  numEdges: number;
}

export interface SlitherlinkEvaluation {
  /** Length N*N: 0 = neutral, 1 = satisfied, 2 = violated */
  cellStatus: Uint8Array;
  /** Length N*N: count of ON edges around each cell */
  cellOn: Uint8Array;
  /** Length numVerts: degree of ON edges at each vertex */
  vertDeg: Uint8Array;
  /** Length numVerts: 1 if branching (deg >= 3) or dead end (deg === 1 && unk === 0) */
  vertConflict: Uint8Array;
  /** Length numEdges: 1 if ON edge belongs to a premature/extra closed loop */
  edgeSubloop: Uint8Array;
  cluesSatisfied: number;
  cluesTotal: number;
  onCount: number;
  branchCount: number;
  subloopCount: number;
  solved: boolean;
}

export interface SlitherlinkHint {
  edge: number;
  action: 'on' | 'off';
  reason: string;
}

// Corner edge offsets per corner k in [0:NW, 1:NE, 2:SE, 3:SW]
// cellEdges order is [0:top, 1:right, 2:bottom, 3:left]
// vertEdges order is [0:up, 1:right, 2:down, 3:left]
const CORNER_CIN1 = [0, 0, 2, 2];
const CORNER_CIN2 = [3, 1, 1, 3];
const CORNER_COPP1 = [2, 2, 0, 0];
const CORNER_COPP2 = [1, 3, 3, 1];
const CORNER_OUT1 = [0, 0, 2, 2];
const CORNER_OUT2 = [3, 1, 1, 3];

// =========================================================================
// Fast Backtracking Solver with Trail + Endpoint Subloop Tracker
// =========================================================================

interface SolverCtx {
  topo: LatticeTopo;
  clues: Int8Array;
  state: Uint8Array;
  cellOn: Uint8Array;
  cellUnk: Uint8Array;
  vertOn: Uint8Array;
  vertUnk: Uint8Array;
  otherEnd: Int32Array;
  pathLen: Int32Array;
  onCount: number;
  unsatClues: number;
  loopClosed: boolean;

  trail: Int32Array;
  trailLen: number;
  oeTrailV: Int32Array;
  oeTrailOldOE: Int32Array;
  oeTrailOldLen: Int32Array;
  oeTrailLen: number;

  cellQ: Int32Array;
  inCellQ: Uint8Array;
  cellQHead: number;
  cellQTail: number;

  vertQ: Int32Array;
  inVertQ: Uint8Array;
  vertQHead: number;
  vertQTail: number;

  solutions: number;
  maxSolutions: number;
  nodes: number;
  maxNodes: number;
  aborted: boolean;
}

function createSolverCtx(topo: LatticeTopo, clues: Int8Array, maxSolutions: number, maxNodes: number): SolverCtx {
  const { numVerts, numCells, numEdges, vertDegMax } = topo;
  const cellUnk = new Uint8Array(numCells);
  cellUnk.fill(4);
  const vertUnk = new Uint8Array(numVerts);
  vertUnk.set(vertDegMax);
  const otherEnd = new Int32Array(numVerts);
  for (let i = 0; i < numVerts; i++) otherEnd[i] = i;

  let unsatClues = 0;
  for (let i = 0; i < numCells; i++) {
    if (clues[i] > 0) unsatClues++;
  }

  return {
    topo,
    clues,
    state: new Uint8Array(numEdges),
    cellOn: new Uint8Array(numCells),
    cellUnk,
    vertOn: new Uint8Array(numVerts),
    vertUnk,
    otherEnd,
    pathLen: new Int32Array(numVerts),
    onCount: 0,
    unsatClues,
    loopClosed: false,

    trail: new Int32Array(numEdges),
    trailLen: 0,
    oeTrailV: new Int32Array(numEdges * 4),
    oeTrailOldOE: new Int32Array(numEdges * 4),
    oeTrailOldLen: new Int32Array(numEdges * 4),
    oeTrailLen: 0,

    cellQ: new Int32Array(numCells + 4),
    inCellQ: new Uint8Array(numCells),
    cellQHead: 0,
    cellQTail: 0,

    vertQ: new Int32Array(numVerts + 4),
    inVertQ: new Uint8Array(numVerts),
    vertQHead: 0,
    vertQTail: 0,

    solutions: 0,
    maxSolutions,
    nodes: 0,
    maxNodes,
    aborted: false,
  };
}

function pushCell(ctx: SolverCtx, c: number): void {
  if (c < 0 || ctx.inCellQ[c] || ctx.clues[c] < 0) return;
  ctx.inCellQ[c] = 1;
  ctx.cellQ[ctx.cellQTail++] = c;
}

function pushVert(ctx: SolverCtx, v: number): void {
  if (ctx.inVertQ[v]) return;
  ctx.inVertQ[v] = 1;
  ctx.vertQ[ctx.vertQTail++] = v;
}

function clearQueues(ctx: SolverCtx): void {
  for (let i = ctx.cellQHead; i < ctx.cellQTail; i++) ctx.inCellQ[ctx.cellQ[i]] = 0;
  ctx.cellQHead = 0;
  ctx.cellQTail = 0;
  for (let i = ctx.vertQHead; i < ctx.vertQTail; i++) ctx.inVertQ[ctx.vertQ[i]] = 0;
  ctx.vertQHead = 0;
  ctx.vertQTail = 0;
}

function saveOE(ctx: SolverCtx, v: number): void {
  const idx = ctx.oeTrailLen++;
  ctx.oeTrailV[idx] = v;
  ctx.oeTrailOldOE[idx] = ctx.otherEnd[v];
  ctx.oeTrailOldLen[idx] = ctx.pathLen[v];
}

function assignEdge(ctx: SolverCtx, e: number, val: 1 | 2): boolean {
  const cur = ctx.state[e];
  if (cur === val) return true;
  if (cur !== 0) return false;

  const { edgeCells, edgeVerts, vertCells } = ctx.topo;
  const c0 = edgeCells[e * 2];
  const c1 = edgeCells[e * 2 + 1];
  const u = edgeVerts[e * 2];
  const v = edgeVerts[e * 2 + 1];

  if (val === 2) {
    ctx.state[e] = 2;
    ctx.trail[ctx.trailLen++] = e;
    let ok = true;
    if (c0 >= 0) {
      ctx.cellUnk[c0]--;
      if (ctx.clues[c0] >= 0 && ctx.cellOn[c0] + ctx.cellUnk[c0] < ctx.clues[c0]) ok = false;
      else pushCell(ctx, c0);
    }
    if (c1 >= 0) {
      ctx.cellUnk[c1]--;
      if (ctx.clues[c1] >= 0 && ctx.cellOn[c1] + ctx.cellUnk[c1] < ctx.clues[c1]) ok = false;
      else pushCell(ctx, c1);
    }
    ctx.vertUnk[u]--;
    ctx.vertUnk[v]--;
    if (ctx.vertOn[u] === 1 && ctx.vertUnk[u] === 0) ok = false;
    if (ctx.vertOn[v] === 1 && ctx.vertUnk[v] === 0) ok = false;
    if (!ok) return false;
    pushVert(ctx, u);
    pushVert(ctx, v);
    // Notify cells adjacent to u and v for corner rules (1/2/3)
    for (let k = 0; k < 4; k++) {
      const cu = vertCells[u * 4 + k];
      if (cu >= 0 && (ctx.clues[cu] === 1 || ctx.clues[cu] === 2 || ctx.clues[cu] === 3)) pushCell(ctx, cu);
      const cv = vertCells[v * 4 + k];
      if (cv >= 0 && (ctx.clues[cv] === 1 || ctx.clues[cv] === 2 || ctx.clues[cv] === 3)) pushCell(ctx, cv);
    }
    return true;
  }

  // val === 1 (ON): guard before mutating state/trail so rollback stays exact
  if (ctx.loopClosed) return false;
  const du = ctx.vertOn[u];
  const dv = ctx.vertOn[v];
  if (du >= 2 || dv >= 2) return false;

  ctx.state[e] = 1;
  ctx.trail[ctx.trailLen++] = e;
  ctx.onCount++;

  ctx.vertOn[u] = du + 1;
  ctx.vertUnk[u]--;
  ctx.vertOn[v] = dv + 1;
  ctx.vertUnk[v]--;

  let ok = true;
  if (c0 >= 0) {
    ctx.cellOn[c0]++;
    ctx.cellUnk[c0]--;
    const k0 = ctx.clues[c0];
    if (k0 >= 0) {
      if (ctx.cellOn[c0] > k0) ok = false;
      else if (ctx.cellOn[c0] === k0) ctx.unsatClues--;
      if (ok) pushCell(ctx, c0);
    }
  }
  if (c1 >= 0) {
    ctx.cellOn[c1]++;
    ctx.cellUnk[c1]--;
    const k1 = ctx.clues[c1];
    if (k1 >= 0) {
      if (ctx.cellOn[c1] > k1) ok = false;
      else if (ctx.cellOn[c1] === k1) ctx.unsatClues--;
      if (ok) pushCell(ctx, c1);
    }
  }
  if (!ok) return false;

  // Track path endpoints & detect loop closure
  if (du === 0 && dv === 0) {
    saveOE(ctx, u);
    saveOE(ctx, v);
    ctx.otherEnd[u] = v;
    ctx.otherEnd[v] = u;
    ctx.pathLen[u] = 1;
    ctx.pathLen[v] = 1;
  } else if (du === 1 && dv === 0) {
    const eu = ctx.otherEnd[u];
    saveOE(ctx, eu);
    saveOE(ctx, v);
    const len = ctx.pathLen[eu] + 1;
    ctx.otherEnd[eu] = v;
    ctx.otherEnd[v] = eu;
    ctx.pathLen[eu] = len;
    ctx.pathLen[v] = len;
    pushVert(ctx, eu);
  } else if (du === 0 && dv === 1) {
    const ev = ctx.otherEnd[v];
    saveOE(ctx, ev);
    saveOE(ctx, u);
    const len = ctx.pathLen[ev] + 1;
    ctx.otherEnd[ev] = u;
    ctx.otherEnd[u] = ev;
    ctx.pathLen[ev] = len;
    ctx.pathLen[u] = len;
    pushVert(ctx, ev);
  } else {
    const eu = ctx.otherEnd[u];
    const ev = ctx.otherEnd[v];
    if (eu === v) {
      const cycleLen = ctx.pathLen[u] + 1;
      if (cycleLen !== ctx.onCount || ctx.unsatClues !== 0) return false;
      ctx.loopClosed = true;
      return true;
    } else {
      saveOE(ctx, eu);
      saveOE(ctx, ev);
      const len = ctx.pathLen[eu] + ctx.pathLen[ev] + 1;
      ctx.otherEnd[eu] = ev;
      ctx.otherEnd[ev] = eu;
      ctx.pathLen[eu] = len;
      ctx.pathLen[ev] = len;
      pushVert(ctx, eu);
      pushVert(ctx, ev);
    }
  }

  pushVert(ctx, u);
  pushVert(ctx, v);
  for (let k = 0; k < 4; k++) {
    const cu = vertCells[u * 4 + k];
    if (cu >= 0 && (ctx.clues[cu] === 1 || ctx.clues[cu] === 2 || ctx.clues[cu] === 3)) pushCell(ctx, cu);
    const cv = vertCells[v * 4 + k];
    if (cv >= 0 && (ctx.clues[cv] === 1 || ctx.clues[cv] === 2 || ctx.clues[cv] === 3)) pushCell(ctx, cv);
  }
  return true;
}

function rollback(
  ctx: SolverCtx,
  savedTrail: number,
  savedOE: number,
  savedOnCount: number,
  savedUnsat: number,
  savedLoopClosed: boolean
): void {
  const { edgeCells, edgeVerts } = ctx.topo;
  while (ctx.trailLen > savedTrail) {
    const e = ctx.trail[--ctx.trailLen];
    const val = ctx.state[e];
    ctx.state[e] = 0;
    const c0 = edgeCells[e * 2];
    const c1 = edgeCells[e * 2 + 1];
    const u = edgeVerts[e * 2];
    const v = edgeVerts[e * 2 + 1];
    if (val === 1) {
      if (c0 >= 0) {
        ctx.cellOn[c0]--;
        ctx.cellUnk[c0]++;
      }
      if (c1 >= 0) {
        ctx.cellOn[c1]--;
        ctx.cellUnk[c1]++;
      }
      ctx.vertOn[u]--;
      ctx.vertUnk[u]++;
      ctx.vertOn[v]--;
      ctx.vertUnk[v]++;
    } else {
      if (c0 >= 0) ctx.cellUnk[c0]++;
      if (c1 >= 0) ctx.cellUnk[c1]++;
      ctx.vertUnk[u]++;
      ctx.vertUnk[v]++;
    }
  }
  while (ctx.oeTrailLen > savedOE) {
    const idx = --ctx.oeTrailLen;
    const v = ctx.oeTrailV[idx];
    ctx.otherEnd[v] = ctx.oeTrailOldOE[idx];
    ctx.pathLen[v] = ctx.oeTrailOldLen[idx];
  }
  ctx.onCount = savedOnCount;
  ctx.unsatClues = savedUnsat;
  ctx.loopClosed = savedLoopClosed;
  clearQueues(ctx);
}

function applyStaticPatterns(ctx: SolverCtx): boolean {
  const { size: n, cellEdges, vertEdges } = ctx.topo;
  const clues = ctx.clues;

  let positiveClues = 0;
  for (let i = 0; i < n * n; i++) if (clues[i] > 0) positiveClues++;

  // Corner rules + cell 0/3 initialization
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const ci = r * n + c;
      const k = clues[ci];
      if (k === 0) {
        for (let d = 0; d < 4; d++) {
          if (!assignEdge(ctx, cellEdges[ci * 4 + d], 2)) return false;
        }
      } else if (k >= 0) {
        pushCell(ctx, ci);
      }

      if (k !== 3) continue;

      // Adjacent 3-3 (horizontal)
      if (c + 1 < n && clues[ci + 1] === 3 && positiveClues > 2) {
        const rightE = cellEdges[ci * 4 + 1];
        const leftOuter = cellEdges[ci * 4 + 3];
        const rightOuter = cellEdges[(ci + 1) * 4 + 1];
        if (!assignEdge(ctx, rightE, 1)) return false;
        if (!assignEdge(ctx, leftOuter, 1)) return false;
        if (!assignEdge(ctx, rightOuter, 1)) return false;
        const vTop = r * (n + 1) + (c + 1);
        const vBot = (r + 1) * (n + 1) + (c + 1);
        const upOut = vertEdges[vTop * 4];
        const downOut = vertEdges[vBot * 4 + 2];
        if (upOut >= 0 && !assignEdge(ctx, upOut, 2)) return false;
        if (downOut >= 0 && !assignEdge(ctx, downOut, 2)) return false;
      }

      // Adjacent 3-3 (vertical)
      if (r + 1 < n && clues[ci + n] === 3 && positiveClues > 2) {
        const botE = cellEdges[ci * 4 + 2];
        const topOuter = cellEdges[ci * 4];
        const botOuter = cellEdges[(ci + n) * 4 + 2];
        if (!assignEdge(ctx, botE, 1)) return false;
        if (!assignEdge(ctx, topOuter, 1)) return false;
        if (!assignEdge(ctx, botOuter, 1)) return false;
        const vLeft = (r + 1) * (n + 1) + c;
        const vRight = (r + 1) * (n + 1) + (c + 1);
        const leftOut = vertEdges[vLeft * 4 + 3];
        const rightOut = vertEdges[vRight * 4 + 1];
        if (leftOut >= 0 && !assignEdge(ctx, leftOut, 2)) return false;
        if (rightOut >= 0 && !assignEdge(ctx, rightOut, 2)) return false;
      }

      // Diagonal 3-3 (down-right)
      if (r + 1 < n && c + 1 < n && clues[ci + n + 1] === 3) {
        if (!assignEdge(ctx, cellEdges[ci * 4], 1)) return false; // A top
        if (!assignEdge(ctx, cellEdges[ci * 4 + 3], 1)) return false; // A left
        const b = ci + n + 1;
        if (!assignEdge(ctx, cellEdges[b * 4 + 2], 1)) return false; // B bottom
        if (!assignEdge(ctx, cellEdges[b * 4 + 1], 1)) return false; // B right
      }

      // Diagonal 3-3 (down-left)
      if (r + 1 < n && c > 0 && clues[ci + n - 1] === 3) {
        if (!assignEdge(ctx, cellEdges[ci * 4], 1)) return false; // A top
        if (!assignEdge(ctx, cellEdges[ci * 4 + 1], 1)) return false; // A right
        const b = ci + n - 1;
        if (!assignEdge(ctx, cellEdges[b * 4 + 2], 1)) return false; // B bottom
        if (!assignEdge(ctx, cellEdges[b * 4 + 3], 1)) return false; // B left
      }
    }
  }

  // Board corner 2 rules
  if (clues[0] === 2) {
    if (!assignEdge(ctx, hEdgeIndex(n, 0, 1), 1)) return false;
    if (!assignEdge(ctx, vEdgeIndex(n, 1, 0), 1)) return false;
  }
  if (clues[n - 1] === 2) {
    if (!assignEdge(ctx, hEdgeIndex(n, 0, n - 2), 1)) return false;
    if (!assignEdge(ctx, vEdgeIndex(n, 1, n), 1)) return false;
  }
  if (clues[n * n - 1] === 2) {
    if (!assignEdge(ctx, hEdgeIndex(n, n, n - 2), 1)) return false;
    if (!assignEdge(ctx, vEdgeIndex(n, n - 2, n), 1)) return false;
  }
  if (clues[(n - 1) * n] === 2) {
    if (!assignEdge(ctx, hEdgeIndex(n, n, 1), 1)) return false;
    if (!assignEdge(ctx, vEdgeIndex(n, n - 2, 0), 1)) return false;
  }

  // Queue corner cells for 1/3 vertex rules (handles corner 1 & corner 3)
  pushCell(ctx, 0);
  pushCell(ctx, n - 1);
  pushCell(ctx, n * n - 1);
  pushCell(ctx, (n - 1) * n);

  return true;
}

function propagate(ctx: SolverCtx): boolean {
  const { cellEdges, cellVerts, vertEdges, edgeVerts, edgeCells } = ctx.topo;
  const clues = ctx.clues;
  const state = ctx.state;

  while (ctx.cellQHead < ctx.cellQTail || ctx.vertQHead < ctx.vertQTail) {
    if (ctx.loopClosed) {
      clearQueues(ctx);
      return ctx.unsatClues === 0;
    }

    if (ctx.cellQHead < ctx.cellQTail) {
      const c = ctx.cellQ[ctx.cellQHead++];
      ctx.inCellQ[c] = 0;
      const k = clues[c];
      if (k < 0) continue;

      const on = ctx.cellOn[c];
      const unk = ctx.cellUnk[c];
      if (on > k || on + unk < k) {
        clearQueues(ctx);
        return false;
      }

      if (unk > 0) {
        if (on === k) {
          for (let d = 0; d < 4; d++) {
            const e = cellEdges[c * 4 + d];
            if (state[e] === 0 && !assignEdge(ctx, e, 2)) {
              clearQueues(ctx);
              return false;
            }
          }
        } else if (on + unk === k) {
          for (let d = 0; d < 4; d++) {
            const e = cellEdges[c * 4 + d];
            if (state[e] === 0 && !assignEdge(ctx, e, 1)) {
              clearQueues(ctx);
              return false;
            }
          }
        }
      }

      if (ctx.loopClosed) {
        clearQueues(ctx);
        return ctx.unsatClues === 0;
      }

      // Generalized corner rules for 1, 2, and 3
      if ((k === 3 || k === 2 || k === 1) && ctx.cellUnk[c] > 0) {
        for (let corner = 0; corner < 4; corner++) {
          const vi = cellVerts[c * 4 + corner];
          const out1 = vertEdges[vi * 4 + CORNER_OUT1[corner]];
          const out2 = vertEdges[vi * 4 + CORNER_OUT2[corner]];
          const out1Off = out1 < 0 || state[out1] === 2;
          const out2Off = out2 < 0 || state[out2] === 2;
          const out1On = out1 >= 0 && state[out1] === 1;
          const out2On = out2 >= 0 && state[out2] === 1;
          const cIn1 = cellEdges[c * 4 + CORNER_CIN1[corner]];
          const cIn2 = cellEdges[c * 4 + CORNER_CIN2[corner]];
          const cOpp1 = cellEdges[c * 4 + CORNER_COPP1[corner]];
          const cOpp2 = cellEdges[c * 4 + CORNER_COPP2[corner]];

          if (k === 3) {
            if (out1Off && out2Off) {
              if (state[cIn1] === 0 && !assignEdge(ctx, cIn1, 1)) {
                clearQueues(ctx);
                return false;
              }
              if (state[cIn2] === 0 && !assignEdge(ctx, cIn2, 1)) {
                clearQueues(ctx);
                return false;
              }
            } else if (out1On || out2On) {
              if (state[cOpp1] === 0 && !assignEdge(ctx, cOpp1, 1)) {
                clearQueues(ctx);
                return false;
              }
              if (state[cOpp2] === 0 && !assignEdge(ctx, cOpp2, 1)) {
                clearQueues(ctx);
                return false;
              }
              if (out1On && out2 >= 0 && state[out2] === 0 && !assignEdge(ctx, out2, 2)) {
                clearQueues(ctx);
                return false;
              }
              if (out2On && out1 >= 0 && state[out1] === 0 && !assignEdge(ctx, out1, 2)) {
                clearQueues(ctx);
                return false;
              }
            }
          } else if (k === 1) {
            if (out1Off && out2Off) {
              if (state[cIn1] === 0 && !assignEdge(ctx, cIn1, 2)) {
                clearQueues(ctx);
                return false;
              }
              if (state[cIn2] === 0 && !assignEdge(ctx, cIn2, 2)) {
                clearQueues(ctx);
                return false;
              }
            } else if ((out1On && out2Off) || (out2On && out1Off)) {
              if (state[cOpp1] === 0 && !assignEdge(ctx, cOpp1, 2)) {
                clearQueues(ctx);
                return false;
              }
              if (state[cOpp2] === 0 && !assignEdge(ctx, cOpp2, 2)) {
                clearQueues(ctx);
                return false;
              }
            }
          } else {
            // k === 2 parity: if corner is blocked outside (out1Off && out2Off), opposite outer pair must match
            if (out1Off && out2Off) {
              const oppC = (corner + 2) & 3;
              const oppV = cellVerts[c * 4 + oppC];
              const o1 = vertEdges[oppV * 4 + CORNER_OUT1[oppC]];
              const o2 = vertEdges[oppV * 4 + CORNER_OUT2[oppC]];
              const o1Off = o1 < 0 || state[o1] === 2;
              const o2Off = o2 < 0 || state[o2] === 2;
              const o1On = o1 >= 0 && state[o1] === 1;
              const o2On = o2 >= 0 && state[o2] === 1;
              if (o1On || o2On) {
                if (state[cIn1] === 0 && !assignEdge(ctx, cIn1, 1)) { clearQueues(ctx); return false; }
                if (state[cIn2] === 0 && !assignEdge(ctx, cIn2, 1)) { clearQueues(ctx); return false; }
                if (state[cOpp1] === 0 && !assignEdge(ctx, cOpp1, 2)) { clearQueues(ctx); return false; }
                if (state[cOpp2] === 0 && !assignEdge(ctx, cOpp2, 2)) { clearQueues(ctx); return false; }
                if (o1On && o2 >= 0 && state[o2] === 0 && !assignEdge(ctx, o2, 1)) { clearQueues(ctx); return false; }
                if (o2On && o1 >= 0 && state[o1] === 0 && !assignEdge(ctx, o1, 1)) { clearQueues(ctx); return false; }
              } else if (o1Off && o2 >= 0 && state[o2] === 0) {
                if (!assignEdge(ctx, o2, 2)) { clearQueues(ctx); return false; }
              } else if (o2Off && o1 >= 0 && state[o1] === 0) {
                if (!assignEdge(ctx, o1, 2)) { clearQueues(ctx); return false; }
              }
            }
          }
          if (ctx.loopClosed) {
            clearQueues(ctx);
            return ctx.unsatClues === 0;
          }
        }
      }
      continue;
    }

    // Vertex rules
    const v = ctx.vertQ[ctx.vertQHead++];
    ctx.inVertQ[v] = 0;
    const on = ctx.vertOn[v];
    const unk = ctx.vertUnk[v];

    if (on > 2 || (on === 1 && unk === 0)) {
      clearQueues(ctx);
      return false;
    }

    if (unk > 0) {
      if (on === 2) {
        for (let d = 0; d < 4; d++) {
          const e = vertEdges[v * 4 + d];
          if (e >= 0 && state[e] === 0 && !assignEdge(ctx, e, 2)) {
            clearQueues(ctx);
            return false;
          }
        }
      } else if (on === 1 && unk === 1) {
        for (let d = 0; d < 4; d++) {
          const e = vertEdges[v * 4 + d];
          if (e >= 0 && state[e] === 0 && !assignEdge(ctx, e, 1)) {
            clearQueues(ctx);
            return false;
          }
        }
      } else if (on === 0 && unk === 1) {
        for (let d = 0; d < 4; d++) {
          const e = vertEdges[v * 4 + d];
          if (e >= 0 && state[e] === 0 && !assignEdge(ctx, e, 2)) {
            clearQueues(ctx);
            return false;
          }
        }
      } else if (on === 1 && unk >= 2) {
        // Anti-subloop check: forbid closing a premature loop via an edge from v to otherEnd[v]
        const oe = ctx.otherEnd[v];
        for (let d = 0; d < 4; d++) {
          const e = vertEdges[v * 4 + d];
          if (e < 0 || state[e] !== 0) continue;
          const u0 = edgeVerts[e * 2];
          const u1 = edgeVerts[e * 2 + 1];
          const otherV = u0 === v ? u1 : u0;
          if (otherV === oe) {
            let deltaSat = 0;
            const c0 = edgeCells[e * 2];
            const c1 = edgeCells[e * 2 + 1];
            if (c0 >= 0 && clues[c0] >= 0 && ctx.cellOn[c0] === clues[c0] - 1) deltaSat++;
            if (c1 >= 0 && clues[c1] >= 0 && ctx.cellOn[c1] === clues[c1] - 1) deltaSat++;
            if (ctx.pathLen[v] < ctx.onCount || ctx.unsatClues - deltaSat > 0) {
              if (!assignEdge(ctx, e, 2)) {
                clearQueues(ctx);
                return false;
              }
            }
          }
        }
      }
    }
  }
  return true;
}

function chooseBranchEdge(ctx: SolverCtx): number {
  const { numEdges, edgeCells, edgeVerts } = ctx.topo;
  const clues = ctx.clues;
  const state = ctx.state;
  let bestE = -1;
  let bestScore = -1;

  for (let e = 0; e < numEdges; e++) {
    if (state[e] !== 0) continue;
    let score = 0;
    const c0 = edgeCells[e * 2];
    const c1 = edgeCells[e * 2 + 1];
    if (c0 >= 0 && clues[c0] >= 0) {
      const k = clues[c0];
      const unk = ctx.cellUnk[c0];
      score += k === 3 ? 32 : k === 1 ? 26 : 16;
      score += (4 - unk) * 14;
      if (unk === 2) score += 20;
    }
    if (c1 >= 0 && clues[c1] >= 0) {
      const k = clues[c1];
      const unk = ctx.cellUnk[c1];
      score += k === 3 ? 32 : k === 1 ? 26 : 16;
      score += (4 - unk) * 14;
      if (unk === 2) score += 20;
    }
    const u = edgeVerts[e * 2];
    const v = edgeVerts[e * 2 + 1];
    if (ctx.vertOn[u] === 1) score += ctx.vertUnk[u] === 2 ? 95 : 50;
    if (ctx.vertOn[v] === 1) score += ctx.vertUnk[v] === 2 ? 95 : 50;
    if (ctx.vertUnk[u] === 2) score += 22;
    if (ctx.vertUnk[v] === 2) score += 22;
    if (score > bestScore) {
      bestScore = score;
      bestE = e;
    }
  }
  return bestE;
}

function search(ctx: SolverCtx): void {
  if (ctx.aborted || ctx.solutions >= ctx.maxSolutions) return;
  if (++ctx.nodes > ctx.maxNodes) {
    ctx.aborted = true;
    return;
  }

  if (ctx.loopClosed) {
    if (ctx.unsatClues === 0) ctx.solutions++;
    return;
  }

  const e = chooseBranchEdge(ctx);
  if (e === -1) {
    if (ctx.unsatClues === 0 && ctx.onCount > 0) {
      // Double check all vertices have degree 0 or 2 and form 1 loop
      if (isCtxSingleLoop(ctx)) ctx.solutions++;
    }
    return;
  }

  const u = ctx.topo.edgeVerts[e * 2];
  const v = ctx.topo.edgeVerts[e * 2 + 1];
  const first: 1 | 2 = ctx.vertOn[u] === 1 || ctx.vertOn[v] === 1 ? 1 : 2;
  const second: 1 | 2 = first === 1 ? 2 : 1;

  for (let pass = 0; pass < 2; pass++) {
    const val = pass === 0 ? first : second;
    const savedTrail = ctx.trailLen;
    const savedOE = ctx.oeTrailLen;
    const savedOn = ctx.onCount;
    const savedUnsat = ctx.unsatClues;
    const savedLoop = ctx.loopClosed;

    if (assignEdge(ctx, e, val) && propagate(ctx)) {
      search(ctx);
    }
    rollback(ctx, savedTrail, savedOE, savedOn, savedUnsat, savedLoop);

    if (ctx.aborted || ctx.solutions >= ctx.maxSolutions) return;
  }
}

function isCtxSingleLoop(ctx: SolverCtx): boolean {
  const { numVerts, vertEdges, edgeVerts } = ctx.topo;
  let startV = -1;
  for (let i = 0; i < numVerts; i++) {
    const d = ctx.vertOn[i];
    if (d !== 0 && d !== 2) return false;
    if (d === 2 && startV === -1) startV = i;
  }
  if (startV === -1) return false;

  let cur = startV;
  let prevE = -1;
  let steps = 0;
  while (true) {
    let nextE = -1;
    for (let d = 0; d < 4; d++) {
      const e = vertEdges[cur * 4 + d];
      if (e >= 0 && e !== prevE && ctx.state[e] === 1) {
        nextE = e;
        break;
      }
    }
    if (nextE < 0) return false;
    steps++;
    const a = edgeVerts[nextE * 2];
    const b = edgeVerts[nextE * 2 + 1];
    cur = a === cur ? b : a;
    prevE = nextE;
    if (cur === startV) break;
    if (steps > ctx.onCount) return false;
  }
  return steps === ctx.onCount;
}

/**
 * Counts valid single-loop solutions up to maxSolutions.
 * Returns -1 if maxNodes is exceeded.
 */
export function countSolutions(
  topo: LatticeTopo,
  clues: Int8Array,
  maxSolutions = 2,
  maxNodes = 12000,
  initialState?: Uint8Array | number[]
): number {
  const ctx = createSolverCtx(topo, clues, maxSolutions, maxNodes);
  if (initialState) {
    for (let e = 0; e < topo.numEdges; e++) {
      const st = initialState[e];
      if (st === 1 || st === 2) {
        if (!assignEdge(ctx, e, st)) return 0;
      }
    }
  }
  if (!applyStaticPatterns(ctx) || !propagate(ctx)) return 0;
  search(ctx);
  if (ctx.aborted) return -1;
  return ctx.solutions;
}

// =========================================================================
// Simply-Connected Polyomino Loop Generator
// =========================================================================

function hasPinchAtVertex(inside: Uint8Array, n: number, vr: number, vc: number): boolean {
  if (vr <= 0 || vr >= n || vc <= 0 || vc >= n) return false;
  const nw = inside[(vr - 1) * n + (vc - 1)];
  const ne = inside[(vr - 1) * n + vc];
  const se = inside[vr * n + vc];
  const sw = inside[vr * n + (vc - 1)];
  return nw === se && ne === sw && nw !== ne;
}

function cellToggleCreatesPinch(inside: Uint8Array, n: number, r: number, c: number): boolean {
  return (
    hasPinchAtVertex(inside, n, r, c) ||
    hasPinchAtVertex(inside, n, r, c + 1) ||
    hasPinchAtVertex(inside, n, r + 1, c) ||
    hasPinchAtVertex(inside, n, r + 1, c + 1)
  );
}

function isInteriorConnected(inside: Uint8Array, n: number, count: number, queue: Int32Array, seen: Uint8Array): boolean {
  if (count <= 0) return false;
  seen.fill(0);
  let start = -1;
  for (let i = 0; i < n * n; i++) {
    if (inside[i]) {
      start = i;
      break;
    }
  }
  if (start < 0) return false;
  let head = 0;
  let tail = 0;
  queue[tail++] = start;
  seen[start] = 1;
  while (head < tail) {
    const idx = queue[head++];
    const r = (idx / n) | 0;
    const c = idx - r * n;
    if (r > 0 && inside[idx - n] && !seen[idx - n]) { seen[idx - n] = 1; queue[tail++] = idx - n; }
    if (r + 1 < n && inside[idx + n] && !seen[idx + n]) { seen[idx + n] = 1; queue[tail++] = idx + n; }
    if (c > 0 && inside[idx - 1] && !seen[idx - 1]) { seen[idx - 1] = 1; queue[tail++] = idx - 1; }
    if (c + 1 < n && inside[idx + 1] && !seen[idx + 1]) { seen[idx + 1] = 1; queue[tail++] = idx + 1; }
  }
  return tail === count;
}

function isExteriorConnected(inside: Uint8Array, n: number, totalCells: number, insideCount: number, queue: Int32Array, seen: Uint8Array): boolean {
  // All exterior cells (0) must reach the outside border of the N×N grid
  const extCount = totalCells - insideCount;
  if (extCount === 0) return true;
  seen.fill(0);
  let head = 0;
  let tail = 0;
  for (let c = 0; c < n; c++) {
    if (!inside[c] && !seen[c]) { seen[c] = 1; queue[tail++] = c; }
    const b = (n - 1) * n + c;
    if (!inside[b] && !seen[b]) { seen[b] = 1; queue[tail++] = b; }
  }
  for (let r = 1; r < n - 1; r++) {
    const l = r * n;
    if (!inside[l] && !seen[l]) { seen[l] = 1; queue[tail++] = l; }
    const ri = r * n + (n - 1);
    if (!inside[ri] && !seen[ri]) { seen[ri] = 1; queue[tail++] = ri; }
  }
  while (head < tail) {
    const idx = queue[head++];
    const r = (idx / n) | 0;
    const c = idx - r * n;
    if (r > 0 && !inside[idx - n] && !seen[idx - n]) { seen[idx - n] = 1; queue[tail++] = idx - n; }
    if (r + 1 < n && !inside[idx + n] && !seen[idx + n]) { seen[idx + n] = 1; queue[tail++] = idx + n; }
    if (c > 0 && !inside[idx - 1] && !seen[idx - 1]) { seen[idx - 1] = 1; queue[tail++] = idx - 1; }
    if (c + 1 < n && !inside[idx + 1] && !seen[idx + 1]) { seen[idx + 1] = 1; queue[tail++] = idx + 1; }
  }
  return tail === extCount;
}

function insideNeighbors(inside: Uint8Array, n: number, r: number, c: number): number {
  let cnt = 0;
  if (r > 0 && inside[(r - 1) * n + c]) cnt++;
  if (r + 1 < n && inside[(r + 1) * n + c]) cnt++;
  if (c > 0 && inside[r * n + (c - 1)]) cnt++;
  if (c + 1 < n && inside[r * n + (c + 1)]) cnt++;
  return cnt;
}

function buildBoundaryEdges(topo: LatticeTopo, inside: Uint8Array): { edges: Uint8Array; clues: Int8Array; perimeter: number } {
  const { size: n, numEdges, numCells, edgeCells, cellEdges } = topo;
  const edges = new Uint8Array(numEdges);
  let perimeter = 0;
  for (let e = 0; e < numEdges; e++) {
    const c0 = edgeCells[e * 2];
    const c1 = edgeCells[e * 2 + 1];
    const in0 = c0 >= 0 ? inside[c0] : 0;
    const in1 = c1 >= 0 ? inside[c1] : 0;
    if (in0 !== in1) {
      edges[e] = 1;
      perimeter++;
    }
  }
  const clues = new Int8Array(numCells);
  for (let ci = 0; ci < numCells; ci++) {
    let cnt = 0;
    for (let d = 0; d < 4; d++) {
      if (edges[cellEdges[ci * 4 + d]] === 1) cnt++;
    }
    clues[ci] = cnt;
  }
  // Ensure n is referenced cleanly (already used via topo)
  void n;
  return { edges, clues, perimeter };
}

export function validateSingleLoop(topo: LatticeTopo, edgeOn: Uint8Array | number[]): boolean {
  const { numVerts, numEdges, vertEdges, edgeVerts } = topo;
  const deg = new Uint8Array(numVerts);
  let totalOn = 0;
  let startV = -1;
  for (let e = 0; e < numEdges; e++) {
    if (edgeOn[e] === 1) {
      totalOn++;
      const u = edgeVerts[e * 2];
      const v = edgeVerts[e * 2 + 1];
      deg[u]++;
      deg[v]++;
    }
  }
  if (totalOn === 0) return false;
  for (let i = 0; i < numVerts; i++) {
    if (deg[i] !== 0 && deg[i] !== 2) return false;
    if (deg[i] === 2 && startV === -1) startV = i;
  }
  if (startV === -1) return false;
  let cur = startV;
  let prevE = -1;
  let steps = 0;
  while (true) {
    let nextE = -1;
    for (let d = 0; d < 4; d++) {
      const e = vertEdges[cur * 4 + d];
      if (e >= 0 && e !== prevE && edgeOn[e] === 1) {
        nextE = e;
        break;
      }
    }
    if (nextE < 0) return false;
    steps++;
    const u = edgeVerts[nextE * 2];
    const v = edgeVerts[nextE * 2 + 1];
    cur = u === cur ? v : u;
    prevE = nextE;
    if (cur === startV) break;
    if (steps > totalOn) return false;
  }
  return steps === totalOn;
}

function generatePolyominoLoop(
  topo: LatticeTopo,
  cfg: DifficultyConfig,
  rng: () => number
): { edges: Uint8Array; clues: Int8Array } {
  const n = topo.size;
  const totalCells = n * n;
  const inside = new Uint8Array(totalCells);
  const queue = new Int32Array(totalCells);
  const seen = new Uint8Array(totalCells);

  const minFill = Math.max(5, Math.floor(totalCells * cfg.targetFillMin));
  const maxFill = Math.min(totalCells - 4, Math.ceil(totalCells * cfg.targetFillMax));
  const minPerimeter = Math.ceil(cfg.minPerimeterFactor * n);

  for (let attempt = 0; attempt < 60; attempt++) {
    inside.fill(0);
    // Start near center (slightly randomized) and grow a winding simply-connected polyomino
    const sr = Math.floor(n * 0.25 + rng() * n * 0.5);
    const sc = Math.floor(n * 0.25 + rng() * n * 0.5);
    inside[sr * n + sc] = 1;
    let count = 1;

    const targetFill = minFill + Math.floor(rng() * (maxFill - minFill + 1));

    // Grow phase: bias toward cells with 1 interior neighbor for richer bends/peninsulas
    let growGuard = 0;
    while (count < targetFill && growGuard++ < totalCells * 8) {
      const cand1: number[] = [];
      const cand2: number[] = [];
      const cand3: number[] = [];
      for (let r = 0; r < n; r++) {
        for (let c = 0; c < n; c++) {
          const ci = r * n + c;
          if (inside[ci]) continue;
          const nb = insideNeighbors(inside, n, r, c);
          if (nb === 0) continue;
          if (nb === 1) cand1.push(ci);
          else if (nb === 2) cand2.push(ci);
          else cand3.push(ci);
        }
      }
      let pool = cand1;
      const roll = rng();
      if (cand1.length > 0 && roll < 0.72) pool = cand1;
      else if (cand2.length > 0 && roll < 0.94) pool = cand2;
      else if (cand3.length > 0) pool = cand3;
      else if (cand2.length > 0) pool = cand2;
      else pool = cand1;
      if (pool.length === 0) break;

      const pick = pool[Math.floor(rng() * pool.length)];
      const pr = (pick / n) | 0;
      const pc = pick - pr * n;
      inside[pick] = 1;
      if (
        !cellToggleCreatesPinch(inside, n, pr, pc) &&
        isExteriorConnected(inside, n, totalCells, count + 1, queue, seen)
      ) {
        count++;
      } else {
        inside[pick] = 0;
      }
    }

    // Mutation phase: alternate carving bays & extending peninsulas to maximize bends and span
    const mutSteps = totalCells * 4;
    for (let s = 0; s < mutSteps; s++) {
      const wantAdd = count < minFill ? true : count > maxFill ? false : rng() < 0.5;
      const idx = Math.floor(rng() * totalCells);
      const r = (idx / n) | 0;
      const c = idx - r * n;
      const nb = insideNeighbors(inside, n, r, c);

      if (wantAdd && !inside[idx] && nb >= 1 && nb <= 2) {
        inside[idx] = 1;
        if (
          !cellToggleCreatesPinch(inside, n, r, c) &&
          isExteriorConnected(inside, n, totalCells, count + 1, queue, seen)
        ) {
          count++;
        } else {
          inside[idx] = 0;
        }
      } else if (!wantAdd && inside[idx] && nb >= 1 && nb <= 3 && count > minFill) {
        inside[idx] = 0;
        if (
          !cellToggleCreatesPinch(inside, n, r, c) &&
          isInteriorConnected(inside, n, count - 1, queue, seen) &&
          isExteriorConnected(inside, n, totalCells, count - 1, queue, seen)
        ) {
          count--;
        } else {
          inside[idx] = 1;
        }
      }
    }

    // Check bounding box span & bending quality
    let minR = n, maxR = -1, minC = n, maxC = -1;
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (inside[r * n + c]) {
          if (r < minR) minR = r;
          if (r > maxR) maxR = r;
          if (c < minC) minC = c;
          if (c > maxC) maxC = c;
        }
      }
    }
    const spanR = maxR - minR + 1;
    const spanC = maxC - minC + 1;
    const reqSpan = n <= 5 ? n - 1 : n;
    if (spanR < reqSpan || spanC < reqSpan) continue;

    const { edges, clues, perimeter } = buildBoundaryEdges(topo, inside);
    if (perimeter < minPerimeter) continue;

    // Require varied clues (not a plain rectangle!)
    let c3 = 0;
    let c1 = 0;
    for (let i = 0; i < totalCells; i++) {
      if (clues[i] === 3) c3++;
      else if (clues[i] === 1) c1++;
    }
    if (c3 < Math.max(2, Math.floor(n * 0.6)) || c1 < Math.max(2, Math.floor(n * 0.6))) continue;
    if (!validateSingleLoop(topo, edges)) continue;
    if (countSolutions(topo, clues, 2, 4000) !== 1) continue;

    return { edges, clues };
  }

  // Guaranteed fallback: carve simple winding shape from center row/col that is always valid
  inside.fill(0);
  const mid = Math.floor(n / 2);
  for (let c = 0; c < n; c++) inside[mid * n + c] = 1;
  for (let r = 0; r < n; r++) inside[r * n + mid] = 1;
  // Add alternating spurs (no pinch)
  for (let r = 0; r < n; r += 2) {
    if (r < mid && mid + 1 < n) inside[r * n + (mid + 1)] = 1;
    if (r > mid && mid - 1 >= 0) inside[r * n + (mid - 1)] = 1;
  }
  const built = buildBoundaryEdges(topo, inside);
  return { edges: built.edges, clues: built.clues };
}

function shuffleArray<T>(arr: T[], rng: () => number): void {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
}

export function generateSlitherlinkPuzzle(seed: number, difficulty: DifficultyKey): SlitherlinkPuzzle {
  const cfg = DIFFICULTIES[difficulty];
  const n = cfg.size;
  const topo = getTopo(n);
  const numCells = topo.numCells;
  const rng = mulberry32(seed >>> 0);

  const targetMaxClues = Math.round(numCells * cfg.maxClueRatio);
  const targetMinClues = Math.round(numCells * cfg.minClueRatio);
  const stopAt =
    difficulty === 'facil'
      ? targetMinClues + Math.floor(rng() * (targetMaxClues - targetMinClues + 1))
      : targetMinClues;
  const pass1Nodes = n >= 11 ? 450 : n >= 9 ? 900 : 3500;
  const pass2Nodes = n >= 11 ? 1200 : n >= 9 ? 2000 : 6000;
  const pass2Cap = n >= 11 ? 10 : 14;
  const maxCandidates = n >= 11 ? 2 : 3;

  let bestClues: Int8Array | null = null;
  let bestSolution: Uint8Array | null = null;
  let bestCount = numCells + 1;

  for (let attempt = 0; attempt < maxCandidates; attempt++) {
    const { edges: solution, clues: fullClues } = generatePolyominoLoop(topo, cfg, rng);
    const clues = new Int8Array(fullClues);

    // Build clue removal order
    const order: number[] = [];
    if (cfg.stripZerosFirst) {
      const isoZeros: number[] = [];
      const otherZeros: number[] = [];
      const twos: number[] = [];
      const rest: number[] = [];
      for (let r = 0; r < n; r++) {
        for (let c = 0; c < n; c++) {
          const ci = r * n + c;
          const k = fullClues[ci];
          if (k === 0) {
            const hasAdj3 =
              (r > 0 && fullClues[ci - n] === 3) ||
              (r + 1 < n && fullClues[ci + n] === 3) ||
              (c > 0 && fullClues[ci - 1] === 3) ||
              (c + 1 < n && fullClues[ci + 1] === 3);
            if (!hasAdj3) isoZeros.push(ci);
            else otherZeros.push(ci);
          } else if (k === 2) {
            twos.push(ci);
          } else {
            rest.push(ci);
          }
        }
      }
      shuffleArray(isoZeros, rng);
      shuffleArray(otherZeros, rng);
      shuffleArray(twos, rng);
      shuffleArray(rest, rng);
      order.push(...isoZeros, ...otherZeros, ...twos, ...rest);
    } else {
      for (let i = 0; i < numCells; i++) order.push(i);
      shuffleArray(order, rng);
    }

    let remaining = numCells;
    const aborted: number[] = [];
    for (let i = 0; i < order.length; i++) {
      if (remaining <= stopAt) break;
      const ci = order[i];
      const saved = clues[ci];
      clues[ci] = -1;
      const cnt = countSolutions(topo, clues, 2, pass1Nodes);
      if (cnt === 1) {
        remaining--;
      } else {
        clues[ci] = saved;
        if (cnt === -1) aborted.push(ci);
      }
    }

    // Pass 2: retry a bounded set of cells whose uniqueness check hit the node cap
    if (remaining > targetMaxClues && aborted.length > 0) {
      const limit = Math.min(aborted.length, pass2Cap);
      for (let i = 0; i < limit; i++) {
        if (remaining <= stopAt) break;
        const ci = aborted[i];
        const saved = clues[ci];
        clues[ci] = -1;
        const cnt = countSolutions(topo, clues, 2, pass2Nodes);
        if (cnt === 1) remaining--;
        else clues[ci] = saved;
      }
    }

    if (remaining < bestCount) {
      bestCount = remaining;
      bestClues = clues;
      bestSolution = solution;
    }
    if (remaining <= targetMaxClues) break;
  }

  return {
    size: n,
    clues: bestClues!,
    solution: bestSolution!,
    difficulty,
    numEdges: topo.numEdges,
  };
}

// =========================================================================
// Live Evaluation & Win/Conflict Detection
// =========================================================================

export function evaluateSlitherlink(
  puzzle: SlitherlinkPuzzle,
  board: Uint8Array | number[]
): SlitherlinkEvaluation {
  const topo = getTopo(puzzle.size);
  const { numCells, numVerts, numEdges, cellEdges, edgeVerts, vertEdges } = topo;

  const cellOn = new Uint8Array(numCells);
  const cellUnk = new Uint8Array(numCells);
  const cellStatus = new Uint8Array(numCells);
  const vertDeg = new Uint8Array(numVerts);
  const vertUnk = new Uint8Array(numVerts);
  const vertConflict = new Uint8Array(numVerts);
  const edgeSubloop = new Uint8Array(numEdges);

  let onCount = 0;
  for (let e = 0; e < numEdges; e++) {
    const val = board[e];
    if (val === 1) {
      onCount++;
      const u = edgeVerts[e * 2];
      const v = edgeVerts[e * 2 + 1];
      vertDeg[u]++;
      vertDeg[v]++;
    } else if (val === 0) {
      const u = edgeVerts[e * 2];
      const v = edgeVerts[e * 2 + 1];
      vertUnk[u]++;
      vertUnk[v]++;
    }
  }

  let cluesTotal = 0;
  let cluesSatisfied = 0;
  let allCluesOk = true;
  for (let c = 0; c < numCells; c++) {
    let on = 0;
    let unk = 0;
    for (let d = 0; d < 4; d++) {
      const val = board[cellEdges[c * 4 + d]];
      if (val === 1) on++;
      else if (val === 0) unk++;
    }
    cellOn[c] = on;
    cellUnk[c] = unk;
    const clue = puzzle.clues[c];
    if (clue >= 0) {
      cluesTotal++;
      if (on > clue || on + unk < clue) {
        cellStatus[c] = 2;
        allCluesOk = false;
      } else if (on === clue) {
        cellStatus[c] = 1;
        cluesSatisfied++;
      } else {
        allCluesOk = false;
      }
    }
  }

  let branchCount = 0;
  let allVertsValid = true;
  for (let v = 0; v < numVerts; v++) {
    const d = vertDeg[v];
    if (d >= 3) {
      vertConflict[v] = 1;
      branchCount++;
      allVertsValid = false;
    } else if (d === 1) {
      allVertsValid = false;
      if (vertUnk[v] === 0) vertConflict[v] = 1;
    }
  }

  // Detect closed loops & connected components of ON edges
  const visitedEdge = new Uint8Array(numEdges);
  let componentCount = 0;
  const closedComponents: number[][] = [];
  const stack: number[] = [];

  for (let startE = 0; startE < numEdges; startE++) {
    if (board[startE] !== 1 || visitedEdge[startE]) continue;
    componentCount++;
    const compEdges: number[] = [];
    let isClosed = true;
    stack.length = 0;
    stack.push(startE);
    visitedEdge[startE] = 1;

    while (stack.length > 0) {
      const e = stack.pop()!;
      compEdges.push(e);
      const u = edgeVerts[e * 2];
      const v = edgeVerts[e * 2 + 1];
      if (vertDeg[u] !== 2 || vertDeg[v] !== 2) isClosed = false;

      for (let d = 0; d < 4; d++) {
        const nu = vertEdges[u * 4 + d];
        if (nu >= 0 && board[nu] === 1 && !visitedEdge[nu]) {
          visitedEdge[nu] = 1;
          stack.push(nu);
        }
        const nv = vertEdges[v * 4 + d];
        if (nv >= 0 && board[nv] === 1 && !visitedEdge[nv]) {
          visitedEdge[nv] = 1;
          stack.push(nv);
        }
      }
    }
    if (isClosed) closedComponents.push(compEdges);
  }

  const solved =
    cluesTotal > 0 &&
    allCluesOk &&
    allVertsValid &&
    onCount > 0 &&
    componentCount === 1 &&
    closedComponents.length === 1;

  let subloopCount = 0;
  if (!solved && closedComponents.length > 0) {
    // Highlight any closed loop when multiple components exist or clues aren't all satisfied
    for (const comp of closedComponents) {
      if (componentCount > 1 || !allCluesOk || !allVertsValid) {
        subloopCount++;
        for (const e of comp) edgeSubloop[e] = 1;
      }
    }
  }

  return {
    cellStatus,
    cellOn,
    vertDeg,
    vertConflict,
    edgeSubloop,
    cluesSatisfied,
    cluesTotal,
    onCount,
    branchCount,
    subloopCount,
    solved,
  };
}

// =========================================================================
// Logical Hint Engine
// =========================================================================

function findSubloopHint(
  topo: LatticeTopo,
  clues: Int8Array,
  board: Uint8Array | number[]
): SlitherlinkHint | null {
  const { numVerts, numCells, numEdges, edgeVerts, vertEdges, edgeCells, cellEdges } = topo;
  const deg = new Uint8Array(numVerts);
  const cellOn = new Uint8Array(numCells);
  let onCount = 0;
  let unsatClues = 0;

  for (let e = 0; e < numEdges; e++) {
    if (board[e] === 1) {
      onCount++;
      deg[edgeVerts[e * 2]]++;
      deg[edgeVerts[e * 2 + 1]]++;
    }
  }
  for (let c = 0; c < numCells; c++) {
    let on = 0;
    for (let d = 0; d < 4; d++) if (board[cellEdges[c * 4 + d]] === 1) on++;
    cellOn[c] = on;
    if (clues[c] >= 0 && on < clues[c]) unsatClues++;
  }

  // Build endpoint map only for valid degree-<=2 paths
  const otherEnd = new Int32Array(numVerts);
  const pathLen = new Int32Array(numVerts);
  otherEnd.fill(-1);
  const seenE = new Uint8Array(numEdges);

  for (let v = 0; v < numVerts; v++) {
    if (deg[v] !== 1 || otherEnd[v] !== -1) continue;
    let cur = v;
    let prevE = -1;
    let len = 0;
    let ok = true;
    while (true) {
      let nextE = -1;
      for (let d = 0; d < 4; d++) {
        const e = vertEdges[cur * 4 + d];
        if (e >= 0 && e !== prevE && board[e] === 1) {
          nextE = e;
          break;
        }
      }
      if (nextE < 0) break;
      if (seenE[nextE]) { ok = false; break; }
      seenE[nextE] = 1;
      len++;
      const a = edgeVerts[nextE * 2];
      const b = edgeVerts[nextE * 2 + 1];
      cur = a === cur ? b : a;
      prevE = nextE;
      if (deg[cur] !== 2) {
        if (deg[cur] > 2) ok = false;
        break;
      }
    }
    if (ok && cur !== v && deg[cur] === 1) {
      otherEnd[v] = cur;
      otherEnd[cur] = v;
      pathLen[v] = len;
      pathLen[cur] = len;
    }
  }

  for (let e = 0; e < numEdges; e++) {
    if (board[e] !== 0) continue;
    const u = edgeVerts[e * 2];
    const v = edgeVerts[e * 2 + 1];
    if (deg[u] === 1 && deg[v] === 1 && otherEnd[u] === v) {
      let deltaSat = 0;
      const c0 = edgeCells[e * 2];
      const c1 = edgeCells[e * 2 + 1];
      if (c0 >= 0 && clues[c0] >= 0 && cellOn[c0] === clues[c0] - 1) deltaSat++;
      if (c1 >= 0 && clues[c1] >= 0 && cellOn[c1] === clues[c1] - 1) deltaSat++;
      if (pathLen[u] < onCount || unsatClues - deltaSat > 0) {
        return {
          edge: e,
          action: 'off',
          reason: 'Evita cerrar un sub-bucle: marca ×.',
        };
      }
    }
  }
  return null;
}

export function getSlitherlinkHint(
  puzzle: SlitherlinkPuzzle,
  board: Uint8Array | number[]
): SlitherlinkHint | null {
  const topo = getTopo(puzzle.size);
  const { size: n, numCells, numVerts, numEdges, cellEdges, cellVerts, vertEdges, edgeVerts } = topo;
  const clues = puzzle.clues;
  const sol = puzzle.solution;

  // 1. Check if player already has a wrong segment or X
  // Prioritize visible local conflicts first
  const ev = evaluateSlitherlink(puzzle, board);
  for (let e = 0; e < numEdges; e++) {
    if (board[e] === 1 && sol[e] === 0) {
      const u = edgeVerts[e * 2];
      const v = edgeVerts[e * 2 + 1];
      if (ev.vertDeg[u] >= 3 || ev.vertDeg[v] >= 3) {
        return {
          edge: e,
          action: 'off',
          reason: 'Este vértice tiene más de dos segmentos: quita este.',
        };
      }
      if (ev.edgeSubloop[e]) {
        return {
          edge: e,
          action: 'off',
          reason: 'Este segmento cierra un sub-bucle incorrecto.',
        };
      }
      return {
        edge: e,
        action: 'off',
        reason: 'Este segmento no forma parte del bucle solución.',
      };
    }
  }
  for (let e = 0; e < numEdges; e++) {
    if (board[e] === 2 && sol[e] === 1) {
      return {
        edge: e,
        action: 'on',
        reason: 'Aquí debe ir un segmento: la marca × bloquea la solución.',
      };
    }
  }

  // Helper to return only solution-consistent logical hints
  const confirm = (edge: number, action: 'on' | 'off', reason: string): SlitherlinkHint | null => {
    if (edge < 0 || board[edge] !== 0) return null;
    if ((action === 'on' && sol[edge] === 1) || (action === 'off' && sol[edge] === 0)) {
      return { edge, action, reason };
    }
    return null;
  };

  // 2. Adjacent 0-3 pattern hints (check before plain cell rules for instructive feedback!)
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const ci = r * n + c;
      if (clues[ci] !== 3) continue;
      const neighbors: Array<[number, number, number]> = [
        [r - 1, c, 0], // A is above -> shared is top edge of 3
        [r, c + 1, 1], // A is right
        [r + 1, c, 2], // A is below
        [r, c - 1, 3], // A is left
      ];
      for (const [nr, nc, dir] of neighbors) {
        if (nr < 0 || nr >= n || nc < 0 || nc >= n) continue;
        const ni = nr * n + nc;
        if (clues[ni] !== 0) continue;
        const sharedE = cellEdges[ci * 4 + dir];
        const h0 = confirm(sharedE, 'off', 'Patrón 0-3: el borde compartido debe ser ×.');
        if (h0) return h0;
        for (let d = 0; d < 4; d++) {
          if (d === dir) continue;
          const h1 = confirm(cellEdges[ci * 4 + d], 'on', 'Patrón 0-3: los otros 3 bordes del 3 llevan línea.');
          if (h1) return h1;
        }
        // Two outward arms from endpoints of shared edge
        const vA = edgeVerts[sharedE * 2];
        const vB = edgeVerts[sharedE * 2 + 1];
        const outDir = dir === 0 ? 1 : dir === 2 ? 1 : 0; // horizontal shared -> extend left/right, vertical -> up/down
        const perpPairs: [number, number] = outDir === 1 ? [3, 1] : [0, 2];
        for (const vv of [vA, vB]) {
          for (const pd of perpPairs) {
            const pe = vertEdges[vv * 4 + pd];
            if (pe >= 0 && pe !== sharedE && board[pe] === 0) {
              const hArm = confirm(pe, 'on', 'Patrón 0-3: el bucle continúa hacia fuera.');
              if (hArm) return hArm;
            }
          }
        }
      }
    }
  }

  // 3. Cell satisfaction / exhaustion
  for (let c = 0; c < numCells; c++) {
    const k = clues[c];
    if (k < 0) continue;
    let on = 0;
    let unk = 0;
    for (let d = 0; d < 4; d++) {
      const val = board[cellEdges[c * 4 + d]];
      if (val === 1) on++;
      else if (val === 0) unk++;
    }
    if (unk === 0) continue;
    if (on === k) {
      for (let d = 0; d < 4; d++) {
        const h = confirm(cellEdges[c * 4 + d], 'off', k === 0 ? 'Celda 0: todos sus bordes son ×.' : `Celda ${k} completa: marca × en el resto.`);
        if (h) return h;
      }
    } else if (on + unk === k) {
      for (let d = 0; d < 4; d++) {
        const h = confirm(cellEdges[c * 4 + d], 'on', `Celda ${k} necesita sus bordes restantes.`);
        if (h) return h;
      }
    }
  }

  // 4. Vertex degree-2 rules
  for (let v = 0; v < numVerts; v++) {
    let on = 0;
    let unk = 0;
    let unkEdge = -1;
    for (let d = 0; d < 4; d++) {
      const e = vertEdges[v * 4 + d];
      if (e < 0) continue;
      if (board[e] === 1) on++;
      else if (board[e] === 0) {
        unk++;
        unkEdge = e;
      }
    }
    if (unk === 0) continue;
    if (on === 2) {
      for (let d = 0; d < 4; d++) {
        const e = vertEdges[v * 4 + d];
        if (e >= 0) {
          const h = confirm(e, 'off', 'Vértice de grado 2: no pueden salir más líneas.');
          if (h) return h;
        }
      }
    } else if (on === 1 && unk === 1) {
      const h = confirm(unkEdge, 'on', 'El bucle no puede cortarse: continúa la línea.');
      if (h) return h;
    } else if (on === 0 && unk === 1) {
      const h = confirm(unkEdge, 'off', 'Sin salida en este vértice: marca ×.');
      if (h) return h;
    }
  }

  // 5. Premature subloop prevention
  const subHint = findSubloopHint(topo, clues, board);
  if (subHint) {
    const h = confirm(subHint.edge, subHint.action, subHint.reason);
    if (h) return h;
  }

  // 6. Nikoli static patterns (adjacent 3-3, diagonal 3-3, corners, generalized 1/3 vertex rules)
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const ci = r * n + c;
      if (clues[ci] !== 3) continue;
      if (c + 1 < n && clues[ci + 1] === 3) {
        const checks: Array<[number, 'on' | 'off']> = [
          [cellEdges[ci * 4 + 1], 'on'],
          [cellEdges[ci * 4 + 3], 'on'],
          [cellEdges[(ci + 1) * 4 + 1], 'on'],
          [vertEdges[(r * (n + 1) + (c + 1)) * 4], 'off'],
          [vertEdges[((r + 1) * (n + 1) + (c + 1)) * 4 + 2], 'off'],
        ];
        for (const [e, act] of checks) {
          const h = confirm(e, act, 'Patrón 3-3 adyacente.');
          if (h) return h;
        }
      }
      if (r + 1 < n && clues[ci + n] === 3) {
        const checks: Array<[number, 'on' | 'off']> = [
          [cellEdges[ci * 4 + 2], 'on'],
          [cellEdges[ci * 4], 'on'],
          [cellEdges[(ci + n) * 4 + 2], 'on'],
          [vertEdges[((r + 1) * (n + 1) + c) * 4 + 3], 'off'],
          [vertEdges[((r + 1) * (n + 1) + (c + 1)) * 4 + 1], 'off'],
        ];
        for (const [e, act] of checks) {
          const h = confirm(e, act, 'Patrón 3-3 adyacente.');
          if (h) return h;
        }
      }
      if (r + 1 < n && c + 1 < n && clues[ci + n + 1] === 3) {
        const b = ci + n + 1;
        const checks = [
          cellEdges[ci * 4],
          cellEdges[ci * 4 + 3],
          cellEdges[b * 4 + 2],
          cellEdges[b * 4 + 1],
        ];
        for (const e of checks) {
          const h = confirm(e, 'on', 'Patrón 3-3 diagonal.');
          if (h) return h;
        }
      }
      if (r + 1 < n && c > 0 && clues[ci + n - 1] === 3) {
        const b = ci + n - 1;
        const checks = [
          cellEdges[ci * 4],
          cellEdges[ci * 4 + 1],
          cellEdges[b * 4 + 2],
          cellEdges[b * 4 + 3],
        ];
        for (const e of checks) {
          const h = confirm(e, 'on', 'Patrón 3-3 diagonal.');
          if (h) return h;
        }
      }
    }
  }

  // Board corner 2 rules
  const corner2Checks: Array<[number, number[]]> = [
    [0, [hEdgeIndex(n, 0, 1), vEdgeIndex(n, 1, 0)]],
    [n - 1, [hEdgeIndex(n, 0, n - 2), vEdgeIndex(n, 1, n)]],
    [n * n - 1, [hEdgeIndex(n, n, n - 2), vEdgeIndex(n, n - 2, n)]],
    [(n - 1) * n, [hEdgeIndex(n, n, 1), vEdgeIndex(n, n - 2, 0)]],
  ];
  for (const [ci, es] of corner2Checks) {
    if (clues[ci] === 2) {
      for (const e of es) {
        const h = confirm(e, 'on', 'Esquina con 2: estas salidas siempre llevan línea.');
        if (h) return h;
      }
    }
  }

  // Generalized corner rules for 3 and 1
  for (let c = 0; c < numCells; c++) {
    const k = clues[c];
    if (k !== 3 && k !== 1) continue;
    for (let corner = 0; corner < 4; corner++) {
      const vi = cellVerts[c * 4 + corner];
      const out1 = vertEdges[vi * 4 + CORNER_OUT1[corner]];
      const out2 = vertEdges[vi * 4 + CORNER_OUT2[corner]];
      const isGridCorner = out1 < 0 && out2 < 0;
      const out1Off = out1 < 0 || board[out1] === 2;
      const out2Off = out2 < 0 || board[out2] === 2;
      const out1On = out1 >= 0 && board[out1] === 1;
      const out2On = out2 >= 0 && board[out2] === 1;
      const cIn1 = cellEdges[c * 4 + CORNER_CIN1[corner]];
      const cIn2 = cellEdges[c * 4 + CORNER_CIN2[corner]];
      const cOpp1 = cellEdges[c * 4 + CORNER_COPP1[corner]];
      const cOpp2 = cellEdges[c * 4 + CORNER_COPP2[corner]];

      if (k === 3) {
        if (out1Off && out2Off) {
          const msg = isGridCorner ? 'Esquina con 3: sus bordes exteriores llevan línea.' : 'Pista 3 en esquina cerrada.';
          const h = confirm(cIn1, 'on', msg) || confirm(cIn2, 'on', msg);
          if (h) return h;
        } else if (out1On || out2On) {
          const msg = 'Línea entrando a un 3: fija la esquina opuesta.';
          const h =
            confirm(cOpp1, 'on', msg) ||
            confirm(cOpp2, 'on', msg) ||
            (out1On ? confirm(out2, 'off', 'Línea entrando a un 3: no puede seguir recto.') : null) ||
            (out2On ? confirm(out1, 'off', 'Línea entrando a un 3: no puede seguir recto.') : null);
          if (h) return h;
        }
      } else {
        if (out1Off && out2Off) {
          const msg = isGridCorner ? 'Esquina con 1: sus bordes exteriores son ×.' : 'Pista 1 en esquina cerrada: marca ×.';
          const h = confirm(cIn1, 'off', msg) || confirm(cIn2, 'off', msg);
          if (h) return h;
        } else if ((out1On && out2Off) || (out2On && out1Off)) {
          const msg = 'Línea entrando a un 1: los bordes opuestos son ×.';
          const h = confirm(cOpp1, 'off', msg) || confirm(cOpp2, 'off', msg);
          if (h) return h;
        }
      }
    }
  }

  // 7. Fallback: reveal next best frontier edge consistent with unique solution
  let bestE = -1;
  let bestScore = -1;
  for (let e = 0; e < numEdges; e++) {
    if (board[e] !== 0) continue;
    let score = sol[e] === 1 ? 10 : 0;
    const u = edgeVerts[e * 2];
    const v = edgeVerts[e * 2 + 1];
    if (ev.vertDeg[u] === 1 || ev.vertDeg[v] === 1) score += 20;
    if (score > bestScore) {
      bestScore = score;
      bestE = e;
    }
  }
  if (bestE < 0) return null;
  return {
    edge: bestE,
    action: sol[bestE] === 1 ? 'on' : 'off',
    reason: sol[bestE] === 1 ? 'Este segmento forma parte del bucle solución.' : 'Aquí no pasa el bucle: marca ×.',
  };
}
