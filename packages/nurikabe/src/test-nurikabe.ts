import {
  DIFF_ORDER,
  DifficultyKey,
  NurikabeCell,
  evaluateNurikabe,
  generateNurikabePuzzle,
  getNurikabeHint,
  isValidNurikabeSolution,
  solveNurikabe,
} from './core';

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

function nowMs(): number {
  return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
}

const seedCounts: Record<DifficultyKey, number> = {
  facil: 20,
  medio: 20,
  dificil: 20,
  experto: 10,
};

for (const diff of DIFF_ORDER) {
  const count = seedCounts[diff];
  let totalMs = 0;
  let maxMs = 0;
  let minClues = 999;
  let maxClues = 0;

  for (let seed = 1; seed <= count; seed++) {
    const t0 = nowMs();
    const puzzle = generateNurikabePuzzle(seed, diff);
    const dt = nowMs() - t0;
    totalMs += dt;
    if (dt > maxMs) maxMs = dt;
    if (puzzle.clueCount < minClues) minClues = puzzle.clueCount;
    if (puzzle.clueCount > maxClues) maxClues = puzzle.clueCount;

    // 1. Determinism check on first 3 seeds per tier
    if (seed <= 3) {
      const p2 = generateNurikabePuzzle(seed, diff);
      assert(
        puzzle.clues.length === p2.clues.length &&
          puzzle.clues.every((v, i) => v === p2.clues[i]) &&
          puzzle.solution.every((v, i) => v === p2.solution[i]),
        `${diff} seed ${seed}: not deterministic`
      );
    }

    // 2. Solution validity
    assert(
      isValidNurikabeSolution(puzzle.size, puzzle.clues, puzzle.solution),
      `${diff} seed ${seed}: solution violates Nurikabe rules`
    );

    // 3. Independent uniqueness check with high node budget
    const verify = solveNurikabe(puzzle.size, puzzle.clues, 2, 100000);
    assert(
      verify.status === 'unique' && verify.solutions.length === 1,
      `${diff} seed ${seed}: expected unique solution, got ${verify.status} (${verify.solutions.length} sols, ${verify.nodes} nodes)`
    );
    assert(
      verify.solutions[0].every((v, i) => v === puzzle.solution[i]),
      `${diff} seed ${seed}: verified solution differs from stored solution`
    );

    // 4. Empty board evaluation
    const n = puzzle.size;
    const empty = new Array<NurikabeCell>(n * n).fill(0);
    const evEmpty = evaluateNurikabe(puzzle, empty);
    assert(!evEmpty.solved, `${diff} seed ${seed}: empty board must not be solved`);
    assert(!evEmpty.hasConflict, `${diff} seed ${seed}: empty board must not have conflicts`);

    // 5. Full solution evaluation
    const fullSol = puzzle.solution.map((v, i) => (puzzle.clues[i] > 0 ? 0 : (v as NurikabeCell)));
    const evFull = evaluateNurikabe(puzzle, fullSol);
    assert(evFull.solved, `${diff} seed ${seed}: full solution must be solved`);
    assert(!evFull.hasConflict, `${diff} seed ${seed}: full solution must not conflict`);

    // 6. Land-only solution (leaving sea as neutral 0) must also win
    const landOnly = puzzle.solution.map((v, i) =>
      puzzle.clues[i] > 0 ? 0 : v === 2 ? 2 : 0
    ) as NurikabeCell[];
    const evLandOnly = evaluateNurikabe(puzzle, landOnly);
    assert(evLandOnly.solved, `${diff} seed ${seed}: land-only valid solution must win`);

    // 7. Hint validity on empty board
    const h0 = getNurikabeHint(puzzle, empty);
    assert(h0 !== null, `${diff} seed ${seed}: expected a hint on empty board`);
    assert(
      puzzle.clues[h0!.index] === 0 && h0!.value === puzzle.solution[h0!.index],
      `${diff} seed ${seed}: hint mismatch at ${h0!.index}`
    );

    // 8. Wrong-mark hint detection
    const wrongBoard = empty.slice();
    const flipIdx = puzzle.clues.findIndex((c) => c === 0);
    wrongBoard[flipIdx] = puzzle.solution[flipIdx] === 1 ? 2 : 1;
    const hw = getNurikabeHint(puzzle, wrongBoard);
    assert(hw !== null && hw.kind === 'wrong-mark' && hw.index === flipIdx, `${diff} seed ${seed}: wrong-mark hint failed`);

    // 9. Conflict detection checks (on seed 1 per tier)
    if (seed === 1) {
      // Force a 2x2 sea pool at any valid window
      const poolBoard = empty.slice();
      for (let r = 0; r < n - 1; r++) {
        let placed = false;
        for (let c = 0; c < n - 1; c++) {
          const ids = [r * n + c, r * n + c + 1, (r + 1) * n + c, (r + 1) * n + c + 1];
          if (ids.every((id) => puzzle.clues[id] === 0)) {
            for (const id of ids) poolBoard[id] = 1;
            const evPool = evaluateNurikabe(puzzle, poolBoard);
            assert(evPool.hasConflict && ids.every((id) => evPool.poolConflicts[id] === 1), `${diff}: 2x2 sea pool not flagged`);
            placed = true;
            break;
          }
        }
        if (placed) break;
      }

      // Full hint walkthrough to solve!
      const play = empty.slice();
      let steps = 0;
      while (steps <= n * n) {
        if (evaluateNurikabe(puzzle, play).solved) break;
        const h = getNurikabeHint(puzzle, play);
        assert(h !== null, `${diff} seed 1: hint returned null before solved at step ${steps}`);
        assert(h!.value === puzzle.solution[h!.index], `${diff} seed 1: hint disagreed with solution at step ${steps}`);
        play[h!.index] = h!.value;
        steps++;
      }
      assert(evaluateNurikabe(puzzle, play).solved, `${diff} seed 1: hint walkthrough did not solve board`);
    }
  }

  console.log(
    `[PASS] ${diff.padEnd(8)} (${count} seeds): avg=${(totalMs / count).toFixed(1)}ms max=${maxMs.toFixed(1)}ms clues=${minClues}-${maxClues}`
  );
}

// Explicit conflict test: sealed sea pocket & oversized island
{
  const puzzle = generateNurikabePuzzle(42, 'medio');
  const n = puzzle.size;
  const board = new Array<NurikabeCell>(n * n).fill(0);
  // Find a clue and surround it with land to check oversized conflict if clue === 1
  const oneIdx = puzzle.clues.findIndex((c) => c === 1);
  if (oneIdx !== -1) {
    const r = Math.floor(oneIdx / n);
    const c = oneIdx % n;
    const nb = r > 0 ? (r - 1) * n + c : (r + 1) * n + c;
    if (puzzle.clues[nb] === 0) {
      board[nb] = 2;
      const ev = evaluateNurikabe(puzzle, board);
      assert(ev.hasConflict && ev.clueStatus[oneIdx] === 2 && ev.landConflicts[nb] === 1, 'Oversized island conflict not detected');
    }
  }
  // Sealed sea pocket at top-left corner (0,0) if not clue and (0,1),(1,0) not clues
  if (puzzle.clues[0] === 0 && puzzle.clues[1] === 0 && puzzle.clues[n] === 0) {
    const b2 = new Array<NurikabeCell>(n * n).fill(0);
    b2[0] = 1;
    b2[1] = 2;
    b2[n] = 2;
    // Place another sea cell far away
    const farSea = puzzle.solution.findIndex((v, i) => v === 1 && i > 2 * n);
    if (farSea !== -1) {
      b2[farSea] = 1;
      const ev2 = evaluateNurikabe(puzzle, b2);
      assert(ev2.hasConflict && ev2.seaConflicts[0] === 1, 'Sealed sea pocket conflict not detected');
    }
  }
}

console.log('ALL NURIKABE CORE TESTS PASSED!');
