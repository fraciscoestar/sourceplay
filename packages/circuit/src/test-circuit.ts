import {
  DIFF_ORDER,
  DIR_E,
  DIR_N,
  DIR_S,
  DIR_W,
  analyzeCircuit,
  countWrapEdges,
  generateCircuitPuzzle,
  getCircuitHint,
  maskSymmetryOrder,
  minRotationsBetween,
  popcount4,
  rotateMaskCW,
} from './core';

let passed = 0;

function assert(cond: boolean, msg: string): void {
  if (!cond) {
    throw new Error(`ASSERTION FAILED: ${msg}`);
  }
  passed++;
}

// 1. Rotation & symmetry helpers
assert(rotateMaskCW(DIR_N, 1) === DIR_E, 'N rotates CW to E');
assert(rotateMaskCW(DIR_E, 1) === DIR_S, 'E rotates CW to S');
assert(rotateMaskCW(DIR_S, 1) === DIR_W, 'S rotates CW to W');
assert(rotateMaskCW(DIR_W, 1) === DIR_N, 'W rotates CW to N');
assert(rotateMaskCW(DIR_N | DIR_E, -1) === (DIR_N | DIR_W), 'NE rotates CCW to NW');

assert(maskSymmetryOrder(0) === 1, 'empty symmetry 1');
assert(maskSymmetryOrder(15) === 1, 'cross symmetry 1');
assert(maskSymmetryOrder(DIR_N | DIR_S) === 2, 'vertical pipe symmetry 2');
assert(maskSymmetryOrder(DIR_E | DIR_W) === 2, 'horizontal pipe symmetry 2');
assert(maskSymmetryOrder(DIR_N | DIR_E) === 4, 'elbow symmetry 4');
assert(maskSymmetryOrder(DIR_N) === 4, 'end-cap symmetry 4');

assert(minRotationsBetween(DIR_N | DIR_S, DIR_E | DIR_W) === 1, 'straight 90deg = 1');
assert(minRotationsBetween(DIR_N, DIR_S) === 2, 'end-cap 180deg = 2');
assert(minRotationsBetween(DIR_N, DIR_W) === 1, 'end-cap CCW = 1');
assert(minRotationsBetween(15, 15) === 0, 'cross = 0');

// 2. Analysis: 2x2 loop detection
{
  const loop2x2 = [
    DIR_E | DIR_S, DIR_W | DIR_S,
    DIR_N | DIR_E, DIR_N | DIR_W,
  ];
  const res = analyzeCircuit(loop2x2, 2, 0, false);
  assert(res.hasLoop, '2x2 closed ring must detect loop');
  assert(res.inLoop.every(Boolean), 'all 4 tiles in 2x2 ring marked inLoop');
  assert(res.openEnds === 0, '2x2 closed ring has 0 open ends');
  assert(!res.isSolved, 'loop must never be considered solved');
}

// 3. Analysis: toroidal wrap connections
{
  // 3x3 single chain wrapping across left/right edges
  const wrapMasks = new Array(9).fill(0);
  // center (1,1)=4 connects W to (1,0)=3, (1,0) wraps W to (1,2)=5
  wrapMasks[4] = DIR_W;
  wrapMasks[3] = DIR_E | DIR_W;
  wrapMasks[5] = DIR_E;
  const noWrap = analyzeCircuit(wrapMasks, 3, 4, false);
  const withWrap = analyzeCircuit(wrapMasks, 3, 4, true);
  assert(!noWrap.energized[5] && noWrap.openEnds === 2, 'bounded mode must not wrap across edges');
  assert(withWrap.energized[5] && withWrap.openEnds === 0 && !withWrap.hasLoop, 'wrap mode must connect seam');
}

// 4. Seeded generation, spanning tree validity, wrap edges, hint replay & determinism
for (const diff of DIFF_ORDER) {
  let totalMs = 0;
  let maxMs = 0;
  const seen = new Set<string>();

  for (let i = 0; i < 20; i++) {
    const seed = 1000 + i * 7919;
    const t0 = performance.now();
    const puzzle = generateCircuitPuzzle(seed, diff);
    const dt = performance.now() - t0;
    totalMs += dt;
    if (dt > maxMs) maxMs = dt;

    const total = puzzle.size * puzzle.size;
    let degreeSum = 0;
    for (let k = 0; k < total; k++) {
      degreeSum += popcount4(puzzle.solutionMasks[k]);
    }
    assert(degreeSum === 2 * (total - 1), `${diff} seed ${seed}: spanning tree degree sum`);

    const solAnalysis = analyzeCircuit(puzzle.solutionMasks, puzzle.size, puzzle.sourceIndex, puzzle.wrap);
    assert(solAnalysis.isSolved, `${diff} seed ${seed}: solution must satisfy isSolved`);

    const initAnalysis = analyzeCircuit(puzzle.initialMasks, puzzle.size, puzzle.sourceIndex, puzzle.wrap);
    assert(!initAnalysis.isSolved, `${diff} seed ${seed}: initial state must not start solved`);
    assert(puzzle.optimalMoves > 0, `${diff} seed ${seed}: optimalMoves > 0`);

    if (puzzle.wrap) {
      const wraps = countWrapEdges(puzzle.solutionMasks, puzzle.size);
      assert(wraps >= 4, `${diff} seed ${seed}: expected >= 4 wrap edges, got ${wraps}`);
    }

    // Determinism
    const puzzle2 = generateCircuitPuzzle(seed, diff);
    assert(
      puzzle.initialMasks.join(',') === puzzle2.initialMasks.join(',') &&
        puzzle.solutionMasks.join(',') === puzzle2.solutionMasks.join(','),
      `${diff} seed ${seed}: deterministic generation`
    );
    seen.add(puzzle.solutionMasks.join(','));

    // Follow hints to completion in exact optimalMoves rotations
    const cur = puzzle.initialMasks.slice();
    const locked = new Array<boolean>(total).fill(false);
    let stepsUsed = 0;
    while (!analyzeCircuit(cur, puzzle.size, puzzle.sourceIndex, puzzle.wrap).isSolved) {
      const hint = getCircuitHint(puzzle, cur, locked);
      assert(hint !== null, `${diff} seed ${seed}: hint must exist while unsolved`);
      if (hint === null) break;
      const moveCost = hint.deltaSteps === 2 ? 2 : 1;
      cur[hint.index] = rotateMaskCW(cur[hint.index], hint.deltaSteps);
      stepsUsed += moveCost;
      assert(stepsUsed <= puzzle.optimalMoves, `${diff} seed ${seed}: hint steps exceeded optimalMoves`);
    }
    // Note: an alternate valid acyclic layout could occasionally be hit earlier, so <= optimalMoves is exact
    assert(stepsUsed <= puzzle.optimalMoves, `${diff} seed ${seed}: solved via hints within optimalMoves`);
  }

  console.log(
    `circuit ${diff}: avg ${(totalMs / 20).toFixed(2)}ms, max ${maxMs.toFixed(2)}ms, unique ${seen.size}/20`
  );
}

console.log(`ALL ${passed} CIRCUIT TESTS PASSED`);
