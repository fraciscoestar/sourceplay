import {
  DIFF_ORDER,
  DIFFICULTIES,
  computeAllClues,
  countSolutions,
  countVisibleClues,
  evaluateSkyscrapers,
  generateSkyscrapersPuzzle,
  getSkyscrapersHint,
} from './core';

function assert(cond: unknown, msg: string): void {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
}

function isValidLatinSquare(grid: number[], n: number): boolean {
  if (grid.length !== n * n) return false;
  const full = (1 << n) - 1;
  for (let r = 0; r < n; r++) {
    let mask = 0;
    for (let c = 0; c < n; c++) {
      const v = grid[r * n + c];
      if (!Number.isInteger(v) || v < 1 || v > n) return false;
      mask |= 1 << (v - 1);
    }
    if (mask !== full) return false;
  }
  for (let c = 0; c < n; c++) {
    let mask = 0;
    for (let r = 0; r < n; r++) {
      const v = grid[r * n + c];
      mask |= 1 << (v - 1);
    }
    if (mask !== full) return false;
  }
  return true;
}

function run(): void {
  for (const diff of DIFF_ORDER) {
    const cfg = DIFFICULTIES[diff];
    const seedCount = diff === 'experto' ? 10 : 20;
    let totalMs = 0;
    let maxMs = 0;
    let minCluesSeen = Infinity;
    let maxCluesSeen = -Infinity;
    let totalCluesSeen = 0;

    for (let seed = 1; seed <= seedCount; seed++) {
      const t0 = performance.now();
      const puzzle = generateSkyscrapersPuzzle(seed, diff);
      const dt = performance.now() - t0;
      totalMs += dt;
      if (dt > maxMs) maxMs = dt;

      // 1. Determinism
      const puzzle2 = generateSkyscrapersPuzzle(seed, diff);
      assert(
        JSON.stringify(puzzle) === JSON.stringify(puzzle2),
        `${diff} seed=${seed}: non-deterministic output`
      );

      const n = cfg.size;
      assert(puzzle.size === n, `${diff} seed=${seed}: wrong size ${puzzle.size}`);

      // 2. Valid Latin square solution
      assert(
        isValidLatinSquare(puzzle.solution, n),
        `${diff} seed=${seed}: invalid Latin square solution`
      );

      // 3. Clue accuracy
      const expectedClues = computeAllClues(puzzle.solution, n);
      for (const side of ['top', 'bottom', 'left', 'right'] as const) {
        assert(puzzle.clues[side].length === n, `${diff} seed=${seed}: wrong clue length on ${side}`);
        for (let i = 0; i < n; i++) {
          const cv = puzzle.clues[side][i];
          if (cv !== 0) {
            assert(
              cv === expectedClues[side][i],
              `${diff} seed=${seed}: clue mismatch on ${side}[${i}] got=${cv} expected=${expectedClues[side][i]}`
            );
          }
        }
      }

      // 4. Clue count tracking
      const vis = countVisibleClues(puzzle.clues);
      totalCluesSeen += vis;
      if (vis < minCluesSeen) minCluesSeen = vis;
      if (vis > maxCluesSeen) maxCluesSeen = vis;

      // 5. Given count matches spec and matches solution
      let givenCount = 0;
      for (let i = 0; i < n * n; i++) {
        const g = puzzle.givens[i];
        if (g !== 0) {
          givenCount++;
          assert(
            g === puzzle.solution[i],
            `${diff} seed=${seed}: given[${i}]=${g} != solution[${i}]=${puzzle.solution[i]}`
          );
        }
      }
      assert(
        givenCount >= cfg.givensMin && givenCount <= cfg.givensMax,
        `${diff} seed=${seed}: givenCount=${givenCount} outside [${cfg.givensMin},${cfg.givensMax}]`
      );

      // 6. Unique solution === 1 (independent generous limit)
      const solCount = countSolutions(n, puzzle.clues, puzzle.givens, 2, n <= 6 ? 50000 : 100000);
      assert(
        solCount === 1,
        `${diff} seed=${seed}: expected unique solution=1, got ${solCount} (clues=${vis})`
      );

      // 7. Win evaluation on solution, not solved on givens
      const evStart = evaluateSkyscrapers(puzzle, puzzle.givens);
      assert(!evStart.solved, `${diff} seed=${seed}: initial board already solved`);

      const evSol = evaluateSkyscrapers(puzzle, puzzle.solution);
      assert(evSol.solved, `${diff} seed=${seed}: solution did not evaluate as solved`);
      assert(evSol.satisfiedClues === vis, `${diff} seed=${seed}: satisfiedClues mismatch`);

      // Conflict detection test: duplicate a digit in row 0 if board empty slots exist
      const dupBoard = puzzle.givens.slice();
      if (dupBoard[0] === 0 && dupBoard[1] === 0) {
        dupBoard[0] = 1;
        dupBoard[1] = 1;
        const evDup = evaluateSkyscrapers(puzzle, dupBoard);
        assert(evDup.conflicts[0] === 1 && evDup.conflicts[1] === 1, `${diff} seed=${seed}: duplicate conflict not flagged`);
        assert(!evDup.solved, `${diff} seed=${seed}: duplicate board solved`);
      }

      // 8. Hint validity: on givens -> valid place matching solution; on wrong cell -> fix hint
      const hint = getSkyscrapersHint(puzzle, puzzle.givens);
      assert(hint !== null, `${diff} seed=${seed}: hint returned null on initial board`);
      assert(hint!.type === 'place', `${diff} seed=${seed}: expected place hint on clean board`);
      assert(
        hint!.value === puzzle.solution[hint!.index],
        `${diff} seed=${seed}: hint value ${hint!.value} != solution ${puzzle.solution[hint!.index]}`
      );
      assert(puzzle.givens[hint!.index] === 0, `${diff} seed=${seed}: hint pointed to a given`);

      const wrongBoard = puzzle.givens.slice();
      const emptyIdx = puzzle.givens.findIndex((x) => x === 0);
      wrongBoard[emptyIdx] = (puzzle.solution[emptyIdx] % n) + 1;
      const fixHint = getSkyscrapersHint(puzzle, wrongBoard);
      assert(fixHint !== null && fixHint.type === 'fix', `${diff} seed=${seed}: expected fix hint for wrong cell`);
      assert(fixHint!.index === emptyIdx, `${diff} seed=${seed}: fix hint pointed to wrong cell`);
      assert(fixHint!.value === puzzle.solution[emptyIdx], `${diff} seed=${seed}: fix hint wrong value`);
    }

    const avgMs = totalMs / seedCount;
    const avgClues = totalCluesSeen / seedCount;
    const totalPossible = cfg.size * 4;
    console.log(
      `[PASS] ${diff} (${cfg.size}x${cfg.size}, ${seedCount} seeds) | avg=${avgMs.toFixed(1)}ms max=${maxMs.toFixed(1)}ms | clues=${minCluesSeen}-${maxCluesSeen} (avg ${avgClues.toFixed(1)}/${totalPossible}, ${((avgClues / totalPossible) * 100).toFixed(1)}%)`
    );
  }
  console.log('ALL SKYSCRAPERS TESTS PASSED');
}

run();
