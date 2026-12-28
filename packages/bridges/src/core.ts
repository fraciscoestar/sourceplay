import { mulberry32 } from './rng';

export type DifficultyKey = 'facil' | 'medio' | 'dificil' | 'experto';

export interface DifficultyConfig {
  key: DifficultyKey;
  label: string;
  sub: string;
  size: number;
  minIslands: number;
  maxIslands: number;
}

export const DIFF_ORDER: DifficultyKey[] = ['facil', 'medio', 'dificil', 'experto'];

export const DIFFICULTIES: Record<DifficultyKey, DifficultyConfig> = {
  facil: { key: 'facil', label: 'Fácil', sub: '6×6', size: 6, minIslands: 7, maxIslands: 9 },
  medio: { key: 'medio', label: 'Medio', sub: '8×8', size: 8, minIslands: 12, maxIslands: 15 },
  dificil: { key: 'dificil', label: 'Difícil', sub: '10×10', size: 10, minIslands: 18, maxIslands: 22 },
  experto: { key: 'experto', label: 'Experto', sub: '12×12', size: 12, minIslands: 24, maxIslands: 30 },
};

export interface Island {
  id: number;
  r: number;
  c: number;
  target: number;
}

export interface BridgeEdge {
  id: number;
  a: number;
  b: number;
  orientation: 'h' | 'v';
  crosses: number[];
}

export interface BridgesPuzzle {
  difficulty: DifficultyKey;
  size: number;
  islands: Island[];
  edges: BridgeEdge[];
  islandEdges: number[][];
  solution: number[];
}

export interface SolveResult {
  status: 'none' | 'unique' | 'multiple' | 'limit';
  solutions: number[][];
  nodes: number;
}

export function buildVisibilityGraph(
  size: number,
  coords: Array<{ r: number; c: number }>
): { edges: BridgeEdge[]; islandEdges: number[][] } {
  const grid = new Int32Array(size * size);
  grid.fill(-1);
  for (let i = 0; i < coords.length; i++) {
    grid[coords[i].r * size + coords[i].c] = i;
  }

  const edges: BridgeEdge[] = [];
  const islandEdges: number[][] = Array.from({ length: coords.length }, () => []);

  for (let a = 0; a < coords.length; a++) {
    const { r, c } = coords[a];
    // Scan east (+c)
    for (let cc = c + 1; cc < size; cc++) {
      const b = grid[r * size + cc];
      if (b !== -1) {
        const id = edges.length;
        edges.push({ id, a, b, orientation: 'h', crosses: [] });
        islandEdges[a].push(id);
        islandEdges[b].push(id);
        break;
      }
    }
    // Scan south (+r)
    for (let rr = r + 1; rr < size; rr++) {
      const b = grid[rr * size + c];
      if (b !== -1) {
        const id = edges.length;
        edges.push({ id, a, b, orientation: 'v', crosses: [] });
        islandEdges[a].push(id);
        islandEdges[b].push(id);
        break;
      }
    }
  }

  // Precompute pairwise H/V crossings
  for (let i = 0; i < edges.length; i++) {
    const e1 = edges[i];
    if (e1.orientation !== 'h') continue;
    const hr = coords[e1.a].r;
    const hc1 = Math.min(coords[e1.a].c, coords[e1.b].c);
    const hc2 = Math.max(coords[e1.a].c, coords[e1.b].c);

    for (let j = 0; j < edges.length; j++) {
      const e2 = edges[j];
      if (e2.orientation !== 'v') continue;
      const vc = coords[e2.a].c;
      const vr1 = Math.min(coords[e2.a].r, coords[e2.b].r);
      const vr2 = Math.max(coords[e2.a].r, coords[e2.b].r);

      if (hc1 < vc && vc < hc2 && vr1 < hr && hr < vr2) {
        e1.crosses.push(j);
        e2.crosses.push(i);
      }
    }
  }

  return { edges, islandEdges };
}

export function solveBridges(
  islands: Island[],
  edges: BridgeEdge[],
  islandEdges: number[][],
  maxSolutions: number = 2,
  nodeLimit: number = 6000
): SolveResult {
  const V = islands.length;
  const E = edges.length;
  const solutions: number[][] = [];
  let nodes = 0;
  let hitLimit = false;

  const minInit = new Uint8Array(E);
  const maxInit = new Uint8Array(E);
  maxInit.fill(2);

  // Reusable scratch buffers for BFS & component checks
  const visited = new Uint8Array(V);
  const compId = new Int32Array(V);
  const queue = new Int32Array(V);
  const sumMinArr = new Int16Array(V);
  const sumMaxArr = new Int16Array(V);

  function propagate(minVal: Uint8Array, maxVal: Uint8Array): boolean {
    let changed = true;
    while (changed) {
      changed = false;

      // 1. Crossing exclusion
      for (let e = 0; e < E; e++) {
        if (minVal[e] >= 1) {
          const crosses = edges[e].crosses;
          for (let k = 0; k < crosses.length; k++) {
            const x = crosses[k];
            if (maxVal[x] > 0) {
              if (minVal[x] > 0) return false;
              maxVal[x] = 0;
              changed = true;
            }
          }
        }
      }

      // 2. Island degree tightening
      for (let i = 0; i < V; i++) {
        const inc = islandEdges[i];
        let sMin = 0;
        let sMax = 0;
        for (let k = 0; k < inc.length; k++) {
          const e = inc[k];
          sMin += minVal[e];
          sMax += maxVal[e];
        }
        const t = islands[i].target;
        if (sMin > t || sMax < t) return false;
        sumMinArr[i] = sMin;
        sumMaxArr[i] = sMax;

        for (let k = 0; k < inc.length; k++) {
          const e = inc[k];
          const lo = minVal[e];
          const hi = maxVal[e];
          if (lo === hi) continue;

          const newMax = lo + (t - sMin);
          if (newMax < hi) {
            maxVal[e] = newMax;
            changed = true;
          }
          const newMin = hi - (sMax - t);
          if (newMin > lo) {
            if (newMin > maxVal[e]) return false;
            minVal[e] = newMin;
            changed = true;
          }
        }
      }

      if (changed) continue;

      // 3. Global reachability using edges with maxVal > 0
      visited.fill(0);
      let head = 0;
      let tail = 0;
      visited[0] = 1;
      queue[tail++] = 0;
      while (head < tail) {
        const u = queue[head++];
        const inc = islandEdges[u];
        for (let k = 0; k < inc.length; k++) {
          const e = inc[k];
          if (maxVal[e] === 0) continue;
          const ed = edges[e];
          const v = ed.a === u ? ed.b : ed.a;
          if (!visited[v]) {
            visited[v] = 1;
            queue[tail++] = v;
          }
        }
      }
      if (tail < V) return false;

      // 4. Closed sub-component isolation check (committed edges minVal > 0)
      compId.fill(-1);
      let numComps = 0;
      const compMembers: number[][] = [];
      for (let start = 0; start < V; start++) {
        if (compId[start] !== -1) continue;
        const cid = numComps++;
        const members: number[] = [];
        head = 0;
        tail = 0;
        compId[start] = cid;
        queue[tail++] = start;
        while (head < tail) {
          const u = queue[head++];
          members.push(u);
          const inc = islandEdges[u];
          for (let k = 0; k < inc.length; k++) {
            const e = inc[k];
            if (minVal[e] === 0) continue;
            const ed = edges[e];
            const v = ed.a === u ? ed.b : ed.a;
            if (compId[v] === -1) {
              compId[v] = cid;
              queue[tail++] = v;
            }
          }
        }
        compMembers.push(members);
      }

      if (numComps > 1) {
        for (let cid = 0; cid < numComps; cid++) {
          const members = compMembers[cid];
          let escapeEdge = -1;
          let escapeCount = 0;
          for (let m = 0; m < members.length; m++) {
            const u = members[m];
            if (sumMinArr[u] >= islands[u].target) continue;
            const inc = islandEdges[u];
            for (let k = 0; k < inc.length; k++) {
              const e = inc[k];
              if (maxVal[e] === 0) continue;
              const ed = edges[e];
              const v = ed.a === u ? ed.b : ed.a;
              if (compId[v] === cid) continue;
              if (sumMinArr[v] >= islands[v].target) continue;
              escapeEdge = e;
              escapeCount++;
              if (escapeCount > 1) break;
            }
            if (escapeCount > 1) break;
          }
          if (escapeCount === 0) return false;
          if (escapeCount === 1 && minVal[escapeEdge] === 0) {
            minVal[escapeEdge] = 1;
            changed = true;
            break;
          }
        }
      }
    }

    return true;
  }

  function isFullyConnected(vals: Uint8Array): boolean {
    visited.fill(0);
    let head = 0;
    let tail = 0;
    visited[0] = 1;
    queue[tail++] = 0;
    while (head < tail) {
      const u = queue[head++];
      const inc = islandEdges[u];
      for (let k = 0; k < inc.length; k++) {
        const e = inc[k];
        if (vals[e] === 0) continue;
        const ed = edges[e];
        const v = ed.a === u ? ed.b : ed.a;
        if (!visited[v]) {
          visited[v] = 1;
          queue[tail++] = v;
        }
      }
    }
    return tail === V;
  }

  function search(minVal: Uint8Array, maxVal: Uint8Array): void {
    if (hitLimit || solutions.length >= maxSolutions) return;
    nodes++;
    if (nodes > nodeLimit) {
      hitLimit = true;
      return;
    }

    if (!propagate(minVal, maxVal)) return;

    // Pick undecided edge via MRV on tightest unsaturated island
    let bestEdge = -1;
    let bestIslandSlack = 999;
    let bestCross = -1;

    for (let i = 0; i < V; i++) {
      const inc = islandEdges[i];
      let sMin = 0;
      let sMax = 0;
      let hasUndecided = false;
      for (let k = 0; k < inc.length; k++) {
        const e = inc[k];
        sMin += minVal[e];
        sMax += maxVal[e];
        if (minVal[e] < maxVal[e]) hasUndecided = true;
      }
      if (!hasUndecided) continue;
      const slack = sMax - islands[i].target;
      const rem = islands[i].target - sMin;
      const metric = slack * 16 + rem;
      if (metric < bestIslandSlack) {
        bestIslandSlack = metric;
        bestCross = -1;
        for (let k = 0; k < inc.length; k++) {
          const e = inc[k];
          if (minVal[e] < maxVal[e]) {
            const cr = edges[e].crosses.length;
            if (cr > bestCross) {
              bestCross = cr;
              bestEdge = e;
            }
          }
        }
      }
    }

    if (bestEdge === -1) {
      if (isFullyConnected(minVal)) {
        solutions.push(Array.from(minVal));
      }
      return;
    }

    const lo = minVal[bestEdge];
    const hi = maxVal[bestEdge];
    for (let v = hi; v >= lo; v--) {
      if (hitLimit || solutions.length >= maxSolutions) return;
      const nextMin = minVal.slice();
      const nextMax = maxVal.slice();
      nextMin[bestEdge] = v;
      nextMax[bestEdge] = v;
      search(nextMin, nextMax);
    }
  }

  search(minInit, maxInit);

  if (hitLimit) return { status: 'limit', solutions, nodes };
  if (solutions.length === 0) return { status: 'none', solutions, nodes };
  if (solutions.length === 1) return { status: 'unique', solutions, nodes };
  return { status: 'multiple', solutions, nodes };
}

export interface BridgesAnalysis {
  islandCounts: number[];
  overloaded: boolean[];
  satisfied: boolean[];
  satisfiedCount: number;
  hasCrossing: boolean;
  isConnected: boolean;
  componentIds: number[];
  totalBridges: number;
  isSolved: boolean;
}

export function analyzeBridges(puzzle: BridgesPuzzle, counts: number[]): BridgesAnalysis {
  const V = puzzle.islands.length;
  const E = puzzle.edges.length;
  const islandCounts = new Array<number>(V).fill(0);
  let totalBridges = 0;
  let hasCrossing = false;

  for (let e = 0; e < E; e++) {
    const val = counts[e];
    if (val <= 0) continue;
    totalBridges += val;
    const ed = puzzle.edges[e];
    islandCounts[ed.a] += val;
    islandCounts[ed.b] += val;
    if (!hasCrossing) {
      for (let k = 0; k < ed.crosses.length; k++) {
        if (counts[ed.crosses[k]] > 0) {
          hasCrossing = true;
          break;
        }
      }
    }
  }

  const overloaded = new Array<boolean>(V).fill(false);
  const satisfied = new Array<boolean>(V).fill(false);
  let satisfiedCount = 0;
  for (let i = 0; i < V; i++) {
    const t = puzzle.islands[i].target;
    if (islandCounts[i] > t) overloaded[i] = true;
    else if (islandCounts[i] === t) {
      satisfied[i] = true;
      satisfiedCount++;
    }
  }

  // Connected components
  const componentIds = new Array<number>(V).fill(-1);
  let numComps = 0;
  const queue: number[] = [];
  for (let s = 0; s < V; s++) {
    if (componentIds[s] !== -1) continue;
    const cid = numComps++;
    componentIds[s] = cid;
    queue.length = 0;
    queue.push(s);
    while (queue.length > 0) {
      const u = queue.shift() as number;
      const inc = puzzle.islandEdges[u];
      for (let k = 0; k < inc.length; k++) {
        const e = inc[k];
        if (counts[e] <= 0) continue;
        const ed = puzzle.edges[e];
        const v = ed.a === u ? ed.b : ed.a;
        if (componentIds[v] === -1) {
          componentIds[v] = cid;
          queue.push(v);
        }
      }
    }
  }

  const isConnected = V > 0 && numComps === 1;
  return {
    islandCounts,
    overloaded,
    satisfied,
    satisfiedCount,
    hasCrossing,
    isConnected,
    componentIds,
    totalBridges,
    isSolved: !hasCrossing && satisfiedCount === V && isConnected,
  };
}

export function canIncrementEdge(
  puzzle: BridgesPuzzle,
  counts: number[],
  edgeId: number,
  reverse: boolean = false
): { ok: true; nextCount: number } | { ok: false; crossingEdgeId: number } {
  const cur = counts[edgeId];
  const nextCount = reverse ? (cur + 2) % 3 : (cur + 1) % 3;
  if (nextCount === 0) return { ok: true, nextCount: 0 };

  if (cur === 0) {
    const crosses = puzzle.edges[edgeId].crosses;
    for (let k = 0; k < crosses.length; k++) {
      const x = crosses[k];
      if (counts[x] > 0) {
        return { ok: false, crossingEdgeId: x };
      }
    }
  }
  return { ok: true, nextCount };
}

export interface BridgesHint {
  edgeId: number;
  action: 'remove' | 'add1' | 'add2';
}

export function getBridgesHint(puzzle: BridgesPuzzle, counts: number[]): BridgesHint | null {
  const analysis = analyzeBridges(puzzle, counts);
  if (analysis.isSolved) return null;

  const E = puzzle.edges.length;
  // Step 1: Flag any over-built / wrong bridge
  let bestWrong = -1;
  let bestWrongScore = -1;
  for (let e = 0; e < E; e++) {
    if (counts[e] > puzzle.solution[e]) {
      const ed = puzzle.edges[e];
      let score = 1;
      if (analysis.overloaded[ed.a] || analysis.overloaded[ed.b]) score += 10;
      for (const x of ed.crosses) {
        if (puzzle.solution[x] > 0 && counts[x] === 0) score += 5;
      }
      if (score > bestWrongScore) {
        bestWrongScore = score;
        bestWrong = e;
      }
    }
  }
  if (bestWrong !== -1) {
    return { edgeId: bestWrong, action: 'remove' };
  }

  // Step 2: Pick missing bridge favoring crisp human deductions
  let bestEdge = -1;
  let bestScore = -1;

  for (let e = 0; e < E; e++) {
    const need = puzzle.solution[e] - counts[e];
    if (need <= 0) continue;
    const ed = puzzle.edges[e];
    let score = 0;

    for (const u of [ed.a, ed.b]) {
      const rem = puzzle.islands[u].target - analysis.islandCounts[u];
      const inc = puzzle.islandEdges[u];
      let openEdges = 0;
      let cap = 0;
      for (const ie of inc) {
        if (counts[ie] >= 2) continue;
        let blocked = false;
        if (counts[ie] === 0) {
          for (const x of puzzle.edges[ie].crosses) {
            if (counts[x] > 0) {
              blocked = true;
              break;
            }
          }
        }
        if (blocked) continue;
        openEdges++;
        cap += 2 - counts[ie];
      }
      if (openEdges === 1) score = Math.max(score, 100);
      else if (cap === rem) score = Math.max(score, 80);
      else score = Math.max(score, Math.max(1, 30 - openEdges * 4 - (cap - rem)));
    }

    if (score > bestScore) {
      bestScore = score;
      bestEdge = e;
    }
  }

  if (bestEdge === -1) return null;
  const diff = puzzle.solution[bestEdge] - counts[bestEdge];
  return { edgeId: bestEdge, action: diff >= 2 ? 'add2' : 'add1' };
}

function shuffle<T>(arr: T[], rng: () => number): void {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
}

function isSolutionConnected(V: number, edges: BridgeEdge[], islandEdges: number[][], vals: number[]): boolean {
  const seen = new Uint8Array(V);
  const q: number[] = [0];
  seen[0] = 1;
  let count = 1;
  while (q.length > 0) {
    const u = q.pop() as number;
    const inc = islandEdges[u];
    for (let k = 0; k < inc.length; k++) {
      const e = inc[k];
      if (vals[e] === 0) continue;
      const ed = edges[e];
      const v = ed.a === u ? ed.b : ed.a;
      if (!seen[v]) {
        seen[v] = 1;
        count++;
        q.push(v);
      }
    }
  }
  return count === V;
}

function recomputeTargets(coords: Array<{ r: number; c: number }>, edges: BridgeEdge[], sol: number[]): Island[] {
  const deg = new Int32Array(coords.length);
  for (let e = 0; e < edges.length; e++) {
    deg[edges[e].a] += sol[e];
    deg[edges[e].b] += sol[e];
  }
  return coords.map((pt, id) => ({ id, r: pt.r, c: pt.c, target: deg[id] }));
}

const DIRS_4 = [
  [-1, 0],
  [0, 1],
  [1, 0],
  [0, -1],
] as const;

function buildRandomLayout(
  size: number,
  minIslands: number,
  maxIslands: number,
  rng: () => number
): { coords: Array<{ r: number; c: number }>; edges: BridgeEdge[]; islandEdges: number[][]; sol: number[] } | null {
  const targetN = minIslands + Math.floor(rng() * (maxIslands - minIslands + 1));
  const occ = new Uint8Array(size * size); // 0=empty, 1=island, 2=bridge
  const coords: Array<{ r: number; c: number }> = [];
  const treeEdges: Array<{ a: number; b: number; w: number }> = [];

  const r0 = Math.floor(rng() * size);
  const c0 = Math.floor(rng() * size);
  coords.push({ r: r0, c: c0 });
  occ[r0 * size + c0] = 1;

  const hasAdjacentIsland = (r: number, c: number): boolean => {
    for (const [dr, dc] of DIRS_4) {
      const nr = r + dr;
      const nc = c + dc;
      if (nr >= 0 && nr < size && nc >= 0 && nc < size && occ[nr * size + nc] === 1) {
        return true;
      }
    }
    return false;
  };

  let stall = 0;
  const maxStep = Math.min(5, size - 1);
  while (coords.length < targetN && stall < targetN * 25) {
    stall++;
    const u = Math.floor(rng() * coords.length);
    const { r, c } = coords[u];
    const dOrder = [0, 1, 2, 3];
    shuffle(dOrder, rng);

    let placed = false;
    for (const di of dOrder) {
      const [dr, dc] = DIRS_4[di];
      const candidates: Array<{ nr: number; nc: number; dist: number }> = [];
      for (let dist = 2; dist <= maxStep; dist++) {
        const nr = r + dr * dist;
        const nc = c + dc * dist;
        if (nr < 0 || nr >= size || nc < 0 || nc >= size) break;
        const midCell = occ[(r + dr * (dist - 1)) * size + (c + dc * (dist - 1))];
        if (midCell !== 0) break;
        if (occ[nr * size + nc] !== 0) break;
        if (!hasAdjacentIsland(nr, nc)) {
          candidates.push({ nr, nc, dist });
        }
      }
      if (candidates.length === 0) continue;

      // Favor shorter gaps (2..3) for clean dense layouts
      const pick = candidates[rng() < 0.72 ? 0 : Math.floor(rng() * candidates.length)];
      const newId = coords.length;
      coords.push({ r: pick.nr, c: pick.nc });
      occ[pick.nr * size + pick.nc] = 1;
      for (let s = 1; s < pick.dist; s++) {
        occ[(r + dr * s) * size + (c + dc * s)] = 2;
      }
      treeEdges.push({ a: u, b: newId, w: rng() < 0.48 ? 2 : 1 });
      placed = true;
      stall = 0;
      break;
    }
    if (!placed) continue;
  }

  if (coords.length < minIslands) return null;

  const { edges, islandEdges } = buildVisibilityGraph(size, coords);
  const sol = new Array<number>(edges.length).fill(0);

  const edgeLookup = new Map<string, number>();
  for (const e of edges) {
    const key = e.a < e.b ? `${e.a}:${e.b}` : `${e.b}:${e.a}`;
    edgeLookup.set(key, e.id);
  }

  for (const te of treeEdges) {
    const key = te.a < te.b ? `${te.a}:${te.b}` : `${te.b}:${te.a}`;
    const eid = edgeLookup.get(key);
    if (eid !== undefined) sol[eid] = te.w;
  }

  // Add non-crossing extra chord edges for interesting loops & density
  const extraOrder = edges.map((e) => e.id).filter((id) => sol[id] === 0);
  shuffle(extraOrder, rng);

  for (const eid of extraOrder) {
    const e = edges[eid];
    let blocked = false;
    for (const x of e.crosses) {
      if (sol[x] > 0) {
        blocked = true;
        break;
      }
    }
    if (blocked) continue;
    if (rng() < 0.36) {
      sol[eid] = rng() < 0.5 ? 2 : 1;
    }
  }

  return { coords, edges, islandEdges, sol };
}

function tryGenerateUnique(
  diffKey: DifficultyKey,
  size: number,
  minIslands: number,
  maxIslands: number,
  maxAttempts: number,
  rng: () => number
): BridgesPuzzle | null {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const layout = buildRandomLayout(size, minIslands, maxIslands, rng);
    if (!layout) continue;

    const { coords, edges, islandEdges } = layout;
    const sol = layout.sol.slice();
    let islands = recomputeTargets(coords, edges, sol);
    if (islands.some((isl) => isl.target < 1 || isl.target > 8)) continue;

    let res = solveBridges(islands, edges, islandEdges, 2, 3000);
    if (res.status === 'unique') {
      return { difficulty: diffKey, size, islands, edges, islandEdges, solution: sol };
    }

    // Targeted ambiguity repair when exactly multiple solutions found
    let repairs = 0;
    while (res.status === 'multiple' && repairs < 6) {
      repairs++;
      const s0 = res.solutions[0];
      const s1 = res.solutions[1];
      const diffEdges: number[] = [];
      for (let e = 0; e < edges.length; e++) {
        if (s0[e] !== s1[e]) diffEdges.push(e);
      }
      shuffle(diffEdges, rng);

      // Prefer 1 <-> 2 flips (guaranteed to preserve connectivity & planarity!)
      diffEdges.sort((a, b) => {
        const scoreA = sol[a] >= 1 ? 0 : 1;
        const scoreB = sol[b] >= 1 ? 0 : 1;
        return scoreA - scoreB;
      });

      let improved = false;
      for (const e of diffEdges.slice(0, 6)) {
        const oldVal = sol[e];
        const candidates: number[] = [];
        if (oldVal === 1) candidates.push(2, 0);
        else if (oldVal === 2) candidates.push(1, 0);
        else {
          let crossesActive = false;
          for (const x of edges[e].crosses) {
            if (sol[x] > 0) {
              crossesActive = true;
              break;
            }
          }
          if (!crossesActive) candidates.push(1, 2);
        }

        for (const nv of candidates) {
          sol[e] = nv;
          const nextIslands = recomputeTargets(coords, edges, sol);
          const ed = edges[e];
          if (
            nextIslands[ed.a].target < 1 ||
            nextIslands[ed.a].target > 8 ||
            nextIslands[ed.b].target < 1 ||
            nextIslands[ed.b].target > 8
          ) {
            sol[e] = oldVal;
            continue;
          }
          if (nv === 0 && !isSolutionConnected(coords.length, edges, islandEdges, sol)) {
            sol[e] = oldVal;
            continue;
          }
          const nextRes = solveBridges(nextIslands, edges, islandEdges, 2, 3000);
          if (nextRes.status === 'unique') {
            return {
              difficulty: diffKey,
              size,
              islands: nextIslands,
              edges,
              islandEdges,
              solution: sol,
            };
          }
          if (nextRes.status === 'multiple') {
            let nextDiff = 0;
            for (let k = 0; k < edges.length; k++) {
              if (nextRes.solutions[0][k] !== nextRes.solutions[1][k]) nextDiff++;
            }
            if (nextDiff < diffEdges.length) {
              islands = nextIslands;
              res = nextRes;
              improved = true;
              break;
            }
          }
          sol[e] = oldVal;
        }
        if (improved) break;
      }
      if (!improved) break;
    }
  }
  return null;
}

export function generateBridgesPuzzle(seed: number, diffKey: DifficultyKey): BridgesPuzzle {
  const cfg = DIFFICULTIES[diffKey];
  const rng = mulberry32(seed ^ (cfg.size * 0x517cc1b7));

  const primary = tryGenerateUnique(diffKey, cfg.size, cfg.minIslands, cfg.maxIslands, 120, rng);
  if (primary) return primary;

  // Slightly relaxed island floor fallback — still strictly verified unique!
  const relaxed = tryGenerateUnique(
    diffKey,
    cfg.size,
    Math.max(5, cfg.minIslands - 2),
    cfg.maxIslands,
    120,
    rng
  );
  if (relaxed) return relaxed;

  // Absolute guaranteed unique fallback chain (never throws)
  const coords = [
    { r: 0, c: 0 },
    { r: 0, c: 2 },
    { r: 2, c: 2 },
    { r: 2, c: 0 },
  ];
  const { edges, islandEdges } = buildVisibilityGraph(cfg.size, coords);
  // Ensure order matches edges
  const eMap = new Map<string, number>();
  edges.forEach((e) => eMap.set(`${e.a}:${e.b}`, e.id));
  const cleanSol = new Array<number>(edges.length).fill(0);
  cleanSol[eMap.get('0:1') ?? 0] = 2;
  cleanSol[eMap.get('1:2') ?? 1] = 1;
  cleanSol[eMap.get('0:3') ?? 2] = 2;
  const islands = recomputeTargets(coords, edges, cleanSol);
  return { difficulty: diffKey, size: cfg.size, islands, edges, islandEdges, solution: cleanSol };
}
