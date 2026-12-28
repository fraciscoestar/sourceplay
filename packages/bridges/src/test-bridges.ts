import {
  DIFFICULTIES,
  DIFF_ORDER,
  analyzeBridges,
  buildVisibilityGraph,
  canIncrementEdge,
  generateBridgesPuzzle,
  getBridgesHint,
  solveBridges,
} from './core';

let passed = 0;

function assert(cond: boolean, msg: string): void {
  if (!cond) {
    throw new Error(`ASSERTION FAILED: ${msg}`);
  }
  passed++;
}

// 1. Ambiguous 2x2 rectangle detection
{
  const coords = [
    { r: 0, c: 0 },
    { r: 0, c: 2 },
    { r: 2, c: 0 },
    { r: 2, c: 2 },
  ];
  const { edges, islandEdges } = buildVisibilityGraph(4, coords);
  const islands = coords.map((pt, id) => ({ id, r: pt.r, c: pt.c, target: 3 }));
  const res = solveBridges(islands, edges, islandEdges, 2, 5000);
  assert(res.status === 'multiple' && res.solutions.length === 2, `2x2 target-3 rectangle must be ambiguous, got ${res.status}`);
}

// 2. Crossing detection & disconnected-but-satisfied rejection
{
  const coords = [
    { r: 0, c: 2 },
    { r: 2, c: 0 },
    { r: 2, c: 4 },
    { r: 4, c: 2 },
  ];
  const { edges, islandEdges } = buildVisibilityGraph(5, coords);
  assert(edges.length === 2 && edges[0].crosses.includes(1) && edges[1].crosses.includes(0), 'plus-sign edges must cross');
  const mockPuzzle = {
    difficulty: 'facil' as const,
    size: 5,
    islands: coords.map((pt, id) => ({ id, r: pt.r, c: pt.c, target: 1 })),
    edges,
    islandEdges,
    solution: [1, 0],
  };
  const blocked = canIncrementEdge(mockPuzzle, [1, 0], 1);
  assert(!blocked.ok, 'cannot place bridge crossing an active bridge');

  // Two separate pairs satisfied (all targets met, but disconnected!)
  const dCoords = [
    { r: 0, c: 0 }, { r: 0, c: 2 },
    { r: 2, c: 0 }, { r: 2, c: 2 },
  ];
  const dg = buildVisibilityGraph(4, dCoords);
  const dp = {
    difficulty: 'facil' as const,
    size: 4,
    islands: dCoords.map((pt, id) => ({ id, r: pt.r, c: pt.c, target: 1 })),
    edges: dg.edges,
    islandEdges: dg.islandEdges,
    solution: [1, 0, 0, 1],
  };
  const eTop = dg.edges.findIndex((e) => e.a === 0 && e.b === 1);
  const eBot = dg.edges.findIndex((e) => e.a === 2 && e.b === 3);
  const counts = [0, 0, 0, 0];
  counts[eTop] = 1;
  counts[eBot] = 1;
  const an = analyzeBridges(dp, counts);
  assert(an.satisfiedCount === 4 && !an.isConnected && !an.isSolved, 'disconnected satisfied islands must NOT count as solved');
}

// 3. Seeded generation across all 4 difficulties with independent uniqueness verification
for (const diff of DIFF_ORDER) {
  const cfg = DIFFICULTIES[diff];
  let totalMs = 0;
  let maxMs = 0;
  let uniqueCount = 0;
  let minIsl = Infinity;
  let maxIsl = 0;
  const seen = new Set<string>();

  for (let i = 0; i < 20; i++) {
    const seed = 3000 + i * 8191;
    const t0 = performance.now();
    const puzzle = generateBridgesPuzzle(seed, diff);
    const dt = performance.now() - t0;
    totalMs += dt;
    if (dt > maxMs) maxMs = dt;

    const V = puzzle.islands.length;
    if (V < minIsl) minIsl = V;
    if (V > maxIsl) maxIsl = V;

    assert(V >= cfg.minIslands && V <= cfg.maxIslands, `${diff} seed ${seed}: island count ${V} out of [${cfg.minIslands},${cfg.maxIslands}]`);

    // Zero orthogonally adjacent islands
    for (let a = 0; a < V; a++) {
      const ia = puzzle.islands[a];
      assert(ia.target >= 1 && ia.target <= 8, `${diff} seed ${seed}: island target ${ia.target} out of [1,8]`);
      for (let b = a + 1; b < V; b++) {
        const ib = puzzle.islands[b];
        const manhattan = Math.abs(ia.r - ib.r) + Math.abs(ia.c - ib.c);
        assert(manhattan >= 2, `${diff} seed ${seed}: islands ${a} and ${b} are orthogonally adjacent`);
      }
    }

    // Solution must pass analyzeBridges
    const solAnalysis = analyzeBridges(puzzle, puzzle.solution);
    assert(solAnalysis.isSolved, `${diff} seed ${seed}: solution must be valid, connected, and crossing-free`);

    // Independent strict uniqueness check with generous nodeLimit
    const check = solveBridges(puzzle.islands, puzzle.edges, puzzle.islandEdges, 2, 25000);
    assert(check.status === 'unique', `${diff} seed ${seed}: expected unique solution, got ${check.status} (nodes=${check.nodes})`);
    if (check.status === 'unique') uniqueCount++;

    // Determinism
    const puzzle2 = generateBridgesPuzzle(seed, diff);
    assert(
      puzzle.solution.join(',') === puzzle2.solution.join(',') &&
        puzzle.islands.map((x) => `${x.r}:${x.c}:${x.target}`).join('|') ===
          puzzle2.islands.map((x) => `${x.r}:${x.c}:${x.target}`).join('|'),
      `${diff} seed ${seed}: deterministic generation`
    );
    seen.add(puzzle.islands.map((x) => `${x.r}:${x.c}:${x.target}`).join('|'));

    // Hint test: deliberate wrong bridge flagged for removal
    const wrongEdge = puzzle.edges.findIndex((_, eid) => puzzle.solution[eid] < 2);
    if (wrongEdge !== -1) {
      const badCounts = puzzle.solution.slice();
      badCounts[wrongEdge] = puzzle.solution[wrongEdge] + 1;
      const badHint = getBridgesHint(puzzle, badCounts);
      assert(badHint !== null && badHint.action === 'remove' && badHint.edgeId === wrongEdge, `${diff} seed ${seed}: hint flags wrong bridge`);
    }

    // Follow hints from empty board to completion
    const cur = new Array<number>(puzzle.edges.length).fill(0);
    let safety = puzzle.edges.length * 3 + 5;
    while (!analyzeBridges(puzzle, cur).isSolved && safety-- > 0) {
      const h = getBridgesHint(puzzle, cur);
      assert(h !== null, `${diff} seed ${seed}: hint must exist while unsolved`);
      if (!h) break;
      if (h.action === 'remove') cur[h.edgeId]--;
      else cur[h.edgeId]++;
    }
    assert(analyzeBridges(puzzle, cur).isSolved, `${diff} seed ${seed}: hints solve board completely`);
  }

  console.log(
    `bridges ${diff} (${cfg.size}x${cfg.size}): avg ${(totalMs / 20).toFixed(2)}ms, max ${maxMs.toFixed(2)}ms, islands ${minIsl}..${maxIsl}, uniqueSol ${uniqueCount}/20, distinct ${seen.size}/20`
  );
}

console.log(`ALL ${passed} BRIDGES TESTS PASSED`);
