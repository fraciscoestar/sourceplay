import {
  DifficultyKey,
  HitoriCell,
  evaluateHitori,
  generateHitoriPuzzle,
  getHitoriHint,
  isValidHitoriSolution,
  solveHitori,
} from './core';

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}

const plans: { diff: DifficultyKey; seeds: number[] }[] = [
  { diff: 'facil', seeds: Array.from({ length: 20 }, (_, i) => i + 1) },
  { diff: 'medio', seeds: Array.from({ length: 20 }, (_, i) => i + 1) },
  { diff: 'dificil', seeds: Array.from({ length: 20 }, (_, i) => i + 1) },
  { diff: 'experto', seeds: Array.from({ length: 10 }, (_, i) => i + 1) },
];

const ruleCounts: Record<string, number> = {};

for (const plan of plans) {
  let totalMs = 0;
  let maxMs = 0;
  let totalShaded = 0;
  let maxHintSteps = 0;

  for (const seed of plan.seeds) {
    const t0 = performance.now();
    const p = generateHitoriPuzzle(seed, plan.diff);
    const dt = performance.now() - t0;
    totalMs += dt;
    if (dt > maxMs) maxMs = dt;
    totalShaded += p.shadedCount;

    // 1. Determinism check
    const p2 = generateHitoriPuzzle(seed, plan.diff);
    assert(
      p.grid.length === p2.grid.length && p.grid.every((v, i) => v === p2.grid[i]),
      `Non-deterministic grid for ${plan.diff} seed=${seed}`
    );
    assert(
      p.solution.every((v, i) => v === p2.solution[i]),
      `Non-deterministic solution for ${plan.diff} seed=${seed}`
    );

    // 2. Solution validity under all 3 Hitori rules
    assert(
      isValidHitoriSolution(p.size, p.grid, p.solution),
      `Invalid solution for ${plan.diff} seed=${seed}`
    );

    // 3. Unique solution === 1
    const check = solveHitori(p.size, p.grid, 2, 10000);
    assert(
      !check.aborted && check.count === 1,
      `Expected unique solution for ${plan.diff} seed=${seed}, got count=${check.count} aborted=${check.aborted}`
    );

    // 4. Evaluator recognizes empty as unsolved, conflicts/disconnects, and solution as solved
    const empty = new Array<HitoriCell>(p.size * p.size).fill(0);
    const evEmpty = evaluateHitori(p, empty);
    assert(!evEmpty.solved, `Empty board reported solved for ${plan.diff} seed=${seed}`);
    assert(evEmpty.isConnected, `Empty board disconnected for ${plan.diff} seed=${seed}`);
    assert(evEmpty.adjacentConflictCount === 0, `Empty board has adjacent conflicts`);

    if (seed === 1) {
      const adjBoard = empty.slice();
      adjBoard[0] = 1;
      adjBoard[1] = 1;
      const evAdj = evaluateHitori(p, adjBoard);
      assert(evAdj.adjacentConflictCount === 2, `Adjacent shaded conflict count mismatch`);
      assert(!evAdj.solved, `Conflicting board reported solved`);

      const discBoard = empty.slice();
      discBoard[1] = 1;
      discBoard[p.size] = 1;
      const evDisc = evaluateHitori(p, discBoard);
      assert(!evDisc.isConnected && evDisc.disconnectedCells[0] === 1, `Corner pocket disconnect not detected`);
      assert(!evDisc.solved, `Disconnected board reported solved`);
    }

    const evSol = evaluateHitori(p, p.solution);
    assert(evSol.solved, `Solution not recognized as solved for ${plan.diff} seed=${seed}`);
    assert(evSol.duplicateCellCount === 0, `Solution has duplicates`);
    assert(evSol.adjacentConflictCount === 0, `Solution has adjacent conflicts`);
    assert(evSol.isConnected, `Solution is disconnected`);

    // 5. Hint validity: wrong mark detection + full hint-driven play to win
    const wrongBoard = empty.slice();
    const firstShaded = p.solution.indexOf(1);
    assert(firstShaded >= 0, `No shaded cell in ${plan.diff} seed=${seed}`);
    wrongBoard[firstShaded] = 2;
    const wrongHint = getHitoriHint(p, wrongBoard);
    assert(
      wrongHint !== null && wrongHint.rule === 'wrong' && wrongHint.index === firstShaded && wrongHint.action === 'clear',
      `Failed wrong-mark hint on ${plan.diff} seed=${seed}`
    );

    const cur = empty.slice();
    let steps = 0;
    const maxAllowed = p.size * p.size + 5;
    while (!evaluateHitori(p, cur).solved && steps < maxAllowed) {
      const h = getHitoriHint(p, cur);
      assert(h !== null, `Hint returned null before solved for ${plan.diff} seed=${seed}`);
      ruleCounts[h!.rule] = (ruleCounts[h!.rule] ?? 0) + 1;
      if (h!.action === 'shade') {
        assert(p.solution[h!.index] === 1, `Hint shade contradicts solution (${h!.rule}: ${h!.reason})`);
        cur[h!.index] = 1;
      } else if (h!.action === 'circle') {
        assert(p.solution[h!.index] === 2, `Hint circle contradicts solution (${h!.rule}: ${h!.reason})`);
        cur[h!.index] = 2;
      } else {
        throw new Error(`Unexpected clear hint during clean solve (${h!.rule}: ${h!.reason})`);
      }
      steps++;
    }
    assert(evaluateHitori(p, cur).solved, `Hint-driven solve failed for ${plan.diff} seed=${seed}`);
    if (steps > maxHintSteps) maxHintSteps = steps;
  }

  const avgMs = totalMs / plan.seeds.length;
  const avgShaded = totalShaded / plan.seeds.length;
  console.log(
    `[OK] ${plan.diff} (${plan.seeds.length} seeds): avg=${avgMs.toFixed(1)}ms max=${maxMs.toFixed(1)}ms avgShaded=${avgShaded.toFixed(1)} maxHintSteps=${maxHintSteps}`
  );
}
console.log('Hint rules used:', JSON.stringify(ruleCounts));
console.log('ALL HITORI TESTS PASSED');
