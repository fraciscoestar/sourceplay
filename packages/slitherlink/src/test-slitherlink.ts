import {
  DIFFICULTIES,
  DIFF_ORDER,
  DifficultyKey,
  countSolutions,
  evaluateSlitherlink,
  generateSlitherlinkPuzzle,
  getSlitherlinkHint,
  getTopo,
  hEdgeIndex,
  vEdgeIndex,
  validateSingleLoop,
} from './core';

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

function testTier(diff: DifficultyKey, seedCount: number): void {
  const cfg = DIFFICULTIES[diff];
  const topo = getTopo(cfg.size);
  const times: number[] = [];
  const densities: number[] = [];
  const perimeters: number[] = [];

  for (let seed = 1; seed <= seedCount; seed++) {
    const t0 = performance.now();
    const puzzle = generateSlitherlinkPuzzle(seed, diff);
    const dt = performance.now() - t0;
    times.push(dt);

    // Determinism check on first 3 seeds per tier
    if (seed <= 3) {
      const again = generateSlitherlinkPuzzle(seed, diff);
      assert(puzzle.clues.length === again.clues.length, `${diff}#${seed}: clues length mismatch`);
      for (let i = 0; i < puzzle.clues.length; i++) {
        assert(puzzle.clues[i] === again.clues[i], `${diff}#${seed}: non-deterministic clue at ${i}`);
      }
      for (let i = 0; i < puzzle.solution.length; i++) {
        assert(puzzle.solution[i] === again.solution[i], `${diff}#${seed}: non-deterministic solution at ${i}`);
      }
    }

    // Valid single closed loop
    assert(validateSingleLoop(topo, puzzle.solution), `${diff}#${seed}: solution is not a valid single closed loop`);

    // Perimeter & clue count accuracy
    let perimeter = 0;
    for (let e = 0; e < topo.numEdges; e++) if (puzzle.solution[e] === 1) perimeter++;
    perimeters.push(perimeter);

    let revealed = 0;
    for (let c = 0; c < topo.numCells; c++) {
      const k = puzzle.clues[c];
      assert(k >= -1 && k <= 3, `${diff}#${seed}: invalid clue ${k} at cell ${c}`);
      if (k >= 0) {
        revealed++;
        let actual = 0;
        for (let d = 0; d < 4; d++) {
          if (puzzle.solution[topo.cellEdges[c * 4 + d]] === 1) actual++;
        }
        assert(actual === k, `${diff}#${seed}: clue mismatch at cell ${c}: expected ${actual}, got ${k}`);
      }
    }
    densities.push((revealed / topo.numCells) * 100);

    // Uniqueness check with generous node cap
    const solCount = countSolutions(topo, puzzle.clues, 2, 200000);
    assert(solCount === 1, `${diff}#${seed}: expected unique solution (1), got ${solCount} (clues=${revealed}/${topo.numCells})`);

    // Solved evaluation check
    const solvedEv = evaluateSlitherlink(puzzle, puzzle.solution);
    assert(solvedEv.solved, `${diff}#${seed}: solution did not evaluate as solved`);
    assert(solvedEv.cluesSatisfied === solvedEv.cluesTotal, `${diff}#${seed}: solved clues mismatch`);
    assert(solvedEv.branchCount === 0 && solvedEv.subloopCount === 0, `${diff}#${seed}: solved has conflicts`);

    // Empty board evaluation check
    const empty = new Uint8Array(topo.numEdges);
    const emptyEv = evaluateSlitherlink(puzzle, empty);
    assert(!emptyEv.solved, `${diff}#${seed}: empty board evaluated as solved`);

    // Hint validity check: walk all hints from empty board to complete solution on seed <= 5
    if (seed <= 5) {
      const play = new Uint8Array(topo.numEdges);
      for (let step = 0; step < topo.numEdges; step++) {
        const hint = getSlitherlinkHint(puzzle, play);
        assert(hint !== null, `${diff}#${seed}: hint returned null before complete at step ${step}`);
        if (hint!.action === 'on') {
          assert(puzzle.solution[hint!.edge] === 1, `${diff}#${seed}: hint suggested ON for OFF edge ${hint!.edge} (${hint!.reason})`);
          play[hint!.edge] = 1;
        } else {
          assert(puzzle.solution[hint!.edge] === 0, `${diff}#${seed}: hint suggested OFF for ON edge ${hint!.edge} (${hint!.reason})`);
          play[hint!.edge] = 2;
        }
        const curEv = evaluateSlitherlink(puzzle, play);
        if (curEv.solved) break;
      }
      assert(evaluateSlitherlink(puzzle, play).solved, `${diff}#${seed}: following hints did not reach solved state`);

      // Test wrong ON edge hint detection
      const wrongOnIdx = Array.from(puzzle.solution).findIndex((v) => v === 0);
      if (wrongOnIdx >= 0) {
        const badBoard = new Uint8Array(topo.numEdges);
        badBoard[wrongOnIdx] = 1;
        const h = getSlitherlinkHint(puzzle, badBoard);
        assert(h !== null && h.edge === wrongOnIdx && h.action === 'off', `${diff}#${seed}: hint failed to flag wrong ON edge`);
      }

      // Test wrong OFF edge hint detection
      const wrongOffIdx = Array.from(puzzle.solution).findIndex((v) => v === 1);
      if (wrongOffIdx >= 0) {
        const badBoard = new Uint8Array(topo.numEdges);
        badBoard[wrongOffIdx] = 2;
        const h = getSlitherlinkHint(puzzle, badBoard);
        assert(h !== null && h.edge === wrongOffIdx && h.action === 'on', `${diff}#${seed}: hint failed to flag wrong OFF edge`);
      }
    }
  }

  const avgMs = times.reduce((a, b) => a + b, 0) / times.length;
  const maxMs = Math.max(...times);
  const avgDens = densities.reduce((a, b) => a + b, 0) / densities.length;
  const minDens = Math.min(...densities);
  const maxDens = Math.max(...densities);
  const avgPerim = perimeters.reduce((a, b) => a + b, 0) / perimeters.length;

  console.log(
    `[PASS] ${diff.padEnd(8)} (${cfg.size}x${cfg.size}, n=${seedCount}): ` +
      `avg=${avgMs.toFixed(1)}ms max=${maxMs.toFixed(1)}ms | ` +
      `clues=${avgDens.toFixed(1)}% (${minDens.toFixed(1)}-${maxDens.toFixed(1)}%) | ` +
      `avgPerim=${avgPerim.toFixed(1)}`
  );
}

function testConflictDetection(): void {
  const puzzle = generateSlitherlinkPuzzle(42, 'medio');
  const n = puzzle.size;
  const topo = getTopo(n);

  // 1. Branching vertex (deg >= 3 at vertex (1, 1))
  const branchBoard = new Uint8Array(topo.numEdges);
  const v = 1 * (n + 1) + 1;
  branchBoard[topo.vertEdges[v * 4]] = 1; // up
  branchBoard[topo.vertEdges[v * 4 + 1]] = 1; // right
  branchBoard[topo.vertEdges[v * 4 + 2]] = 1; // down
  const branchEv = evaluateSlitherlink(puzzle, branchBoard);
  assert(branchEv.branchCount >= 1 && branchEv.vertConflict[v] === 1, 'branching vertex conflict not detected');
  assert(!branchEv.solved, 'branching board must not be solved');

  // 2. Premature subloop (tiny 1x1 loop around cell (0,0))
  const subBoard = new Uint8Array(topo.numEdges);
  subBoard[hEdgeIndex(n, 0, 0)] = 1;
  subBoard[hEdgeIndex(n, 1, 0)] = 1;
  subBoard[vEdgeIndex(n, 0, 0)] = 1;
  subBoard[vEdgeIndex(n, 0, 1)] = 1;
  const subEv = evaluateSlitherlink(puzzle, subBoard);
  assert(subEv.subloopCount >= 1, 'premature closed subloop not detected');
  assert(subEv.edgeSubloop[hEdgeIndex(n, 0, 0)] === 1, 'subloop edge flag missing');
  assert(!subEv.solved, 'premature subloop must not be solved');

  // 3. Two disjoint closed loops (even if we place 2 tiny squares)
  const twoLoopBoard = new Uint8Array(subBoard);
  twoLoopBoard[hEdgeIndex(n, n - 1, n - 1)] = 1;
  twoLoopBoard[hEdgeIndex(n, n, n - 1)] = 1;
  twoLoopBoard[vEdgeIndex(n, n - 1, n - 1)] = 1;
  twoLoopBoard[vEdgeIndex(n, n - 1, n)] = 1;
  const twoEv = evaluateSlitherlink(puzzle, twoLoopBoard);
  assert(twoEv.subloopCount === 2, `expected 2 subloops, got ${twoEv.subloopCount}`);

  // 4. Clue overflow / underflow
  let cluedCell = -1;
  for (let c = 0; c < topo.numCells; c++) {
    if (puzzle.clues[c] >= 0 && puzzle.clues[c] <= 2) {
      cluedCell = c;
      break;
    }
  }
  assert(cluedCell >= 0, 'no cell with clue <= 2 found');
  const overflowBoard = new Uint8Array(topo.numEdges);
  for (let d = 0; d < 4; d++) overflowBoard[topo.cellEdges[cluedCell * 4 + d]] = 1;
  const overflowEv = evaluateSlitherlink(puzzle, overflowBoard);
  assert(overflowEv.cellStatus[cluedCell] === 2, 'clue overflow conflict not detected');

  console.log('[PASS] conflict detection (branching, subloop, double-loop, clue overflow)');
}

for (const diff of DIFF_ORDER) {
  testTier(diff, diff === 'experto' ? 10 : 20);
}
testConflictDetection();
console.log('ALL SLITHERLINK TESTS PASSED');
