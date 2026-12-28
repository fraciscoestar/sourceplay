import {
  DIFFICULTIES,
  DIFF_ORDER,
  buildIcePuzzleDefinition,
  buildWallSlideTable,
  canSolveWithRedOnly,
  canSolveWithoutHelper,
  computeSlideTarget,
  generateIcePuzzle,
  getIceHint,
  solveIcePuzzle,
} from './core';

let passed = 0;

function assert(cond: boolean, msg: string): void {
  if (!cond) {
    throw new Error(`ASSERTION FAILED: ${msg}`);
  }
  passed++;
}

// 1. Slide target mechanics (edge, boulder, adjacent blocker, mid-ray blocker)
{
  const size = 5;
  const walls = new Array<boolean>(size * size).fill(false);
  walls[0 * size + 4] = true; // boulder at (0,4)
  const wallSlide = buildWallSlideTable(size, walls);
  const mock = { size, wallSlide };

  assert(computeSlideTarget(mock, 0, null, 1) === 3, 'stops before boulder at (0,4)');
  assert(computeSlideTarget(mock, 0, 2, 1) === 1, 'stops before helper puck at (0,2)');
  assert(computeSlideTarget(mock, 0, 1, 1) === 0, 'adjacent blocker gives no-op');
  assert(computeSlideTarget(mock, 0, null, 0) === 0, 'top edge stops in place');
  assert(computeSlideTarget(mock, 0, null, 2) === 20, 'slides down to bottom row');
}

// 2. Crafted 2-puck puzzle impossible without helper puck (though solvable with stationary helper)
{
  const size = 4;
  const walls = new Array<boolean>(size * size).fill(false);
  const p = buildIcePuzzleDefinition('dificil', size, 2, walls, 0, 15, 2);
  const alone = solveIcePuzzle({ ...p, numPucks: 1, startHelper: null }, 0, null);
  const both = solveIcePuzzle(p, 0, 15);
  assert(!alone.solvable, 'goal (0,2) must be impossible with 1 puck on empty 4x4');
  assert(both.solvable && both.moves.length === 2, `2-puck must solve in 2 moves, got ${both.moves.length}`);
  assert(both.moves[0].puck === 1 && both.moves[0].to === 3, 'helper must slide north to (0,3) first');
  assert(both.moves[1].puck === 0 && both.moves[1].to === 2, 'red then slides east and stops on goal (0,2)');

  // Test 2b: Stationary helper at (3,3) enables red-only path S -> E -> N
  assert(!canSolveWithoutHelper(p), '4x4 crafted board unsolvable without helper');
  assert(canSolveWithRedOnly(p), '4x4 crafted board IS solvable with stationary helper at (3,3)');

  // Crafted 10x10 board strictly requiring both pucks to move
  const size10 = 10;
  const walls10 = new Array<boolean>(size10 * size10).fill(false);
  walls10[2 * size10] = true; // (2,0)
  walls10[2 * size10 + 3] = true; // (2,3)
  const p10 = buildIcePuzzleDefinition('dificil', size10, 2, walls10, 0, 3, size10 + 2);
  assert(!canSolveWithoutHelper(p10), '10x10 crafted board unsolvable without helper');
  assert(!canSolveWithRedOnly(p10), '10x10 crafted board unsolvable with stationary helper');
  const sol10 = solveIcePuzzle(p10, p10.startRed, p10.startHelper);
  assert(sol10.solvable && sol10.moves.length === 3, `10x10 crafted board solves in 3 moves, got ${sol10.moves.length}`);
  assert(sol10.moves.some((m) => m.puck === 1) && sol10.moves.some((m) => m.puck === 0), '10x10 crafted solution uses both pucks');
}

// 3. Seeded generation across all 4 difficulties
for (const diff of DIFF_ORDER) {
  const cfg = DIFFICULTIES[diff];
  const sampleCount = cfg.numPucks === 2 ? 50 : 20;
  let totalMs = 0;
  let maxMs = 0;
  let minOpt = Infinity;
  let maxOpt = 0;
  let strictlyBoth = 0;
  const seen = new Set<string>();

  for (let i = 0; i < sampleCount; i++) {
    const seed = 2000 + i * 6551;
    const t0 = performance.now();
    const puzzle = generateIcePuzzle(seed, diff);
    const dt = performance.now() - t0;
    totalMs += dt;
    if (dt > maxMs) maxMs = dt;

    if (puzzle.optimalMoves < minOpt) minOpt = puzzle.optimalMoves;
    if (puzzle.optimalMoves > maxOpt) maxOpt = puzzle.optimalMoves;

    assert(puzzle.size === cfg.size, `${diff} seed ${seed}: expected size ${cfg.size}`);
    assert(!puzzle.walls[puzzle.startRed], `${diff} seed ${seed}: startRed not in wall`);
    assert(!puzzle.walls[puzzle.goalCell], `${diff} seed ${seed}: goalCell not in wall`);
    assert(puzzle.startRed !== puzzle.goalCell, `${diff} seed ${seed}: start != goal`);

    const sol = solveIcePuzzle(puzzle, puzzle.startRed, puzzle.startHelper);
    assert(sol.solvable, `${diff} seed ${seed}: must be solvable`);
    assert(sol.moves.length === puzzle.optimalMoves, `${diff} seed ${seed}: optimalMoves matches BFS`);

    // Replay solution step-by-step
    let r = puzzle.startRed;
    let h = puzzle.startHelper;
    for (const m of sol.moves) {
      const from = m.puck === 0 ? r : (h as number);
      const blocker = m.puck === 0 ? h : r;
      assert(from === m.from, `${diff} seed ${seed}: replay from matches`);
      const target = computeSlideTarget(puzzle, from, blocker, m.dir);
      assert(target === m.to && target !== from, `${diff} seed ${seed}: replay move is legal`);
      if (m.puck === 0) r = target;
      else h = target;
    }
    assert(r === puzzle.goalCell, `${diff} seed ${seed}: replay ends on goalCell`);

    if (cfg.numPucks === 2) {
      assert(h !== null && puzzle.startHelper !== null, `${diff} seed ${seed}: helper exists`);
      const noHelper = !canSolveWithoutHelper(puzzle);
      const noRedOnly = !canSolveWithRedOnly(puzzle);
      const usedHelper = sol.moves.some((m) => m.puck === 1);
      const usedRed = sol.moves.some((m) => m.puck === 0);
      assert(noHelper, `${diff} seed ${seed}: must be unsolvable without helper`);
      assert(noRedOnly, `${diff} seed ${seed}: must be unsolvable with stationary helper (red only)`);
      assert(usedHelper && usedRed, `${diff} seed ${seed}: optimal solution must move both pucks`);
      if (noHelper && noRedOnly && usedHelper && usedRed) {
        strictlyBoth++;
      }
    }

    // Hint must strictly reduce remaining optimal distance by 1
    const hint = getIceHint(puzzle, puzzle.startRed, puzzle.startHelper);
    assert(hint !== null, `${diff} seed ${seed}: hint exists at start`);
    if (hint) {
      const nr = hint.puck === 0 ? hint.to : puzzle.startRed;
      const nh = hint.puck === 1 ? hint.to : puzzle.startHelper;
      const after = solveIcePuzzle(puzzle, nr, nh);
      assert(after.solvable && after.moves.length === puzzle.optimalMoves - 1, `${diff} seed ${seed}: hint reduces distance by 1`);
    }

    // Determinism
    const puzzle2 = generateIcePuzzle(seed, diff);
    assert(
      puzzle.startRed === puzzle2.startRed &&
        puzzle.startHelper === puzzle2.startHelper &&
        puzzle.goalCell === puzzle2.goalCell &&
        puzzle.optimalMoves === puzzle2.optimalMoves,
      `${diff} seed ${seed}: deterministic generation`
    );

    seen.add(`${puzzle.startRed}:${puzzle.goalCell}:${puzzle.walls.map((w) => (w ? 1 : 0)).join('')}`);
  }

  const helperInfo = cfg.numPucks === 2 ? `, strictBoth ${strictlyBoth}/${sampleCount}` : '';
  console.log(
    `ice-slider ${diff} (${cfg.size}x${cfg.size}): avg ${(totalMs / sampleCount).toFixed(2)}ms, max ${maxMs.toFixed(2)}ms, opt ${minOpt}..${maxOpt}, unique ${seen.size}/${sampleCount}${helperInfo}`
  );
  if (cfg.numPucks === 2) {
    assert(
      strictlyBoth === sampleCount,
      `${diff}: expected all ${sampleCount} puzzles to strictly require moving both pucks, got ${strictlyBoth}`
    );
  }
}

console.log(`ALL ${passed} ICE-SLIDER TESTS PASSED`);
