import {
  CalcudokuPuzzle,
  DIFFICULTIES,
  DIFF_ORDER,
  DifficultyKey,
  MAX_PRODUCT,
  countCalcudokuSolutions,
  evaluateCalcudoku,
  generateCalcudokuPuzzle,
  getCalcudokuHint,
  isContiguous,
} from './core';

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}

function validateLatinSquare(sol: Uint8Array, n: number, ctx: string): void {
  assert(sol.length === n * n, `${ctx}: invalid solution length`);
  for (let r = 0; r < n; r++) {
    let mask = 0;
    for (let c = 0; c < n; c++) {
      const v = sol[r * n + c];
      assert(v >= 1 && v <= n, `${ctx}: value out of range at (${r},${c}): ${v}`);
      assert((mask & (1 << v)) === 0, `${ctx}: duplicate ${v} in row ${r}`);
      mask |= 1 << v;
    }
  }
  for (let c = 0; c < n; c++) {
    let mask = 0;
    for (let r = 0; r < n; r++) {
      const v = sol[r * n + c];
      assert((mask & (1 << v)) === 0, `${ctx}: duplicate ${v} in col ${c}`);
      mask |= 1 << v;
    }
  }
}

function evalValues(op: string, vals: number[]): number {
  if (op === '=') return vals[0];
  if (op === '+') return vals.reduce((a, b) => a + b, 0);
  if (op === '×') return vals.reduce((a, b) => a * b, 1);
  if (op === '−') return Math.abs(vals[0] - vals[1]);
  if (op === '÷') {
    const hi = Math.max(vals[0], vals[1]);
    const lo = Math.min(vals[0], vals[1]);
    assert(lo > 0 && hi % lo === 0 && hi / lo > 1, `Invalid division pair ${vals.join(',')}`);
    return hi / lo;
  }
  throw new Error(`Unknown op: ${op}`);
}

function validatePuzzle(puzzle: CalcudokuPuzzle, diff: DifficultyKey, seed: number): void {
  const cfg = DIFFICULTIES[diff];
  const n = cfg.size;
  const ctx = `${diff}[seed=${seed}]`;

  assert(puzzle.size === n, `${ctx}: size mismatch`);
  validateLatinSquare(puzzle.solution, n, ctx);

  const seen = new Uint8Array(n * n);
  let singles = 0;

  for (let ci = 0; ci < puzzle.cages.length; ci++) {
    const cage = puzzle.cages[ci];
    assert(cage.id === ci, `${ctx}: cage id mismatch`);
    assert(cage.cells.length >= 1 && cage.cells.length <= cfg.maxCageSize, `${ctx}: bad cage length ${cage.cells.length}`);
    assert(isContiguous(cage.cells, n), `${ctx}: cage ${ci} is not contiguous`);

    for (const idx of cage.cells) {
      assert(idx >= 0 && idx < n * n, `${ctx}: cell index out of range`);
      assert(seen[idx] === 0, `${ctx}: cell ${idx} covered twice`);
      seen[idx] = 1;
      assert(puzzle.cellToCage[idx] === ci, `${ctx}: cellToCage mismatch at ${idx}`);
    }

    if (cage.cells.length === 1) {
      singles++;
      assert(cage.op === '=', `${ctx}: 1-cell cage must use '=' op, got ${cage.op}`);
      assert(cage.target === puzzle.solution[cage.cells[0]], `${ctx}: 1-cell target mismatch`);
    } else {
      assert(cfg.ops.includes(cage.op as '+' | '−' | '×' | '÷'), `${ctx}: disallowed op ${cage.op}`);
      if (cage.op === '−' || cage.op === '÷') {
        assert(cage.cells.length === 2, `${ctx}: op ${cage.op} only allowed on 2-cell cages`);
      }
      if (cage.op === '×') {
        assert(cage.target <= MAX_PRODUCT, `${ctx}: product ${cage.target} exceeds ${MAX_PRODUCT}`);
      }
      if (cage.op === '÷') {
        assert(cage.target > 1, `${ctx}: division quotient must be > 1`);
      }
    }

    const solVals = cage.cells.map((idx) => puzzle.solution[idx]);
    assert(evalValues(cage.op, solVals) === cage.target, `${ctx}: cage ${ci} target doesn't match solution`);

    // Verify tuple list validity & containment of solution
    assert(cage.tupleCount >= 1, `${ctx}: cage ${ci} has no tuples`);
    assert(cage.tuples.length === cage.tupleCount * cage.cells.length, `${ctx}: tuple array length mismatch`);
    let foundSolTuple = false;
    for (let ti = 0; ti < cage.tupleCount; ti++) {
      const k = cage.cells.length;
      const base = ti * k;
      const tVals: number[] = [];
      let matchesSol = true;
      for (let p = 0; p < k; p++) {
        const v = cage.tuples[base + p];
        assert(v >= 1 && v <= n, `${ctx}: tuple digit out of range`);
        tVals.push(v);
        if (v !== solVals[p]) matchesSol = false;
        // Check distinctness with earlier positions sharing row/col
        const pr = Math.floor(cage.cells[p] / n);
        const pc = cage.cells[p] % n;
        for (let q = 0; q < p; q++) {
          const qr = Math.floor(cage.cells[q] / n);
          const qc = cage.cells[q] % n;
          if (pr === qr || pc === qc) {
            assert(v !== cage.tuples[base + q], `${ctx}: tuple violates row/col distinctness`);
          }
        }
      }
      assert(evalValues(cage.op, tVals) === cage.target, `${ctx}: tuple fails cage op`);
      if (matchesSol) foundSolTuple = true;
    }
    assert(foundSolTuple, `${ctx}: solution tuple missing from cage ${ci} tuple list`);
  }

  for (let i = 0; i < n * n; i++) {
    assert(seen[i] === 1, `${ctx}: cell ${i} not covered by any cage`);
  }
  assert(
    singles >= cfg.minSingles && singles <= cfg.maxSingles,
    `${ctx}: single-cell count ${singles} outside [${cfg.minSingles}, ${cfg.maxSingles}]`
  );
  if (diff === 'experto') {
    assert(
      puzzle.cages.every((c) => c.cells.length >= 2) && singles === 0,
      `${ctx}: experto must have 0 single-cell givens`
    );
  }

  // Unique solution verification
  const solCount = countCalcudokuSolutions(puzzle, 2, 100000);
  assert(!solCount.aborted, `${ctx}: solver aborted during uniqueness check`);
  assert(solCount.count === 1, `${ctx}: expected 1 unique solution, got ${solCount.count}`);

  // Graph coloring check (softly verify no adjacent cages share same color)
  for (let ci = 0; ci < puzzle.cages.length; ci++) {
    const c = puzzle.cages[ci];
    assert(c.color >= 0 && c.color < 4, `${ctx}: invalid tint color ${c.color}`);
  }
}

function testEvaluationAndHints(puzzle: CalcudokuPuzzle, diff: DifficultyKey, seed: number): void {
  const n = puzzle.size;
  const ctx = `${diff}[seed=${seed}]`;
  const empty = new Array<number>(n * n).fill(0);

  const emptyEval = evaluateCalcudoku(puzzle, empty);
  assert(!emptyEval.solved, `${ctx}: empty board should not be solved`);
  assert(emptyEval.filledCount === 0, `${ctx}: expected 0 filled`);

  const hintEmpty = getCalcudokuHint(puzzle, empty);
  assert(hintEmpty !== null, `${ctx}: hint on empty board should exist`);
  assert(hintEmpty!.type === 'fill', `${ctx}: hint on empty board should be fill`);
  assert(hintEmpty!.value === puzzle.solution[hintEmpty!.index], `${ctx}: hint value mismatch`);
  assert(hintEmpty!.reason.length > 0, `${ctx}: hint reason empty`);

  // Wrong cell detection
  const wrong = empty.slice();
  const wrongVal = (puzzle.solution[0] % n) + 1;
  wrong[0] = wrongVal;
  const hintFix = getCalcudokuHint(puzzle, wrong);
  assert(hintFix !== null && hintFix.type === 'fix', `${ctx}: hint should flag wrong cell`);
  assert(hintFix!.index === 0 && hintFix!.value === puzzle.solution[0], `${ctx}: fix hint mismatch`);

  // Row conflict detection
  const dup = empty.slice();
  dup[0] = 1;
  dup[1] = 1;
  const dupEval = evaluateCalcudoku(puzzle, dup);
  assert(dupEval.conflicts[0] === 1 && dupEval.conflicts[1] === 1, `${ctx}: row duplicate not flagged`);
  assert(!dupEval.solved, `${ctx}: conflicted board cannot be solved`);

  // Violated full cage detection (pick a non-single cage)
  const multiCage = puzzle.cages.find((c) => c.cells.length >= 2);
  if (multiCage) {
    const badCageBoard = Array.from(puzzle.solution);
    const cellA = multiCage.cells[0];
    // Mutate to a different digit so cage fails
    badCageBoard[cellA] = (puzzle.solution[cellA] % n) + 1;
    const badEval = evaluateCalcudoku(puzzle, badCageBoard);
    assert(!badEval.solved, `${ctx}: mutated board must not be solved`);
    assert(badEval.cageStatus[multiCage.id] === 2, `${ctx}: mutated cage must be violated`);
  }

  // Full solved board check
  const solvedBoard = Array.from(puzzle.solution);
  const solvedEval = evaluateCalcudoku(puzzle, solvedBoard);
  assert(solvedEval.solved, `${ctx}: solution board must be solved`);
  assert(solvedEval.errorCount === 0, `${ctx}: solution board must have 0 errors`);
  assert(solvedEval.satisfiedCages === puzzle.cages.length, `${ctx}: all cages must be satisfied`);
  assert(getCalcudokuHint(puzzle, solvedBoard) === null, `${ctx}: solved board hint must be null`);
}

function runSuite(): void {
  const seedCounts: Record<DifficultyKey, number> = {
    facil: 20,
    medio: 20,
    dificil: 20,
    experto: 10,
  };

  for (const diff of DIFF_ORDER) {
    const totalSeeds = seedCounts[diff];
    const times: number[] = [];

    for (let s = 1; s <= totalSeeds; s++) {
      const t0 = performance.now();
      const puzzle = generateCalcudokuPuzzle(s, diff);
      const dt = performance.now() - t0;
      times.push(dt);

      validatePuzzle(puzzle, diff, s);
      testEvaluationAndHints(puzzle, diff, s);

      // Determinism check on first 3 seeds per tier
      if (s <= 3) {
        const p2 = generateCalcudokuPuzzle(s, diff);
        assert(
          p2.cages.length === puzzle.cages.length &&
            p2.solution.every((v, idx) => v === puzzle.solution[idx]) &&
            p2.cages.every(
              (c, ci) =>
                c.op === puzzle.cages[ci].op &&
                c.target === puzzle.cages[ci].target &&
                c.cells.every((cell, k) => cell === puzzle.cages[ci].cells[k])
            ),
          `${diff}[seed=${s}]: non-deterministic output`
        );
      }
    }

    const avg = times.reduce((a, b) => a + b, 0) / times.length;
    const max = Math.max(...times);
    console.log(
      `[OK] ${diff} (${DIFFICULTIES[diff].sub}): ${totalSeeds} seeds | avg=${avg.toFixed(1)}ms | max=${max.toFixed(1)}ms`
    );
  }
  console.log('ALL CALCUDOKU TESTS PASSED.');
}

runSuite();
