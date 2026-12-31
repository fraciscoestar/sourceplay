import {
  DIFFICULTIES,
  DIFF_ORDER,
  areOrthAdjacent,
  evaluateFlow,
  generateFlowPuzzle,
  getFlowHint,
  solveFlowCount,
} from './core';

let passed = 0;

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
  passed++;
}

function hasSelfTouch(size: number, seg: readonly number[]): boolean {
  for (let i = 0; i < seg.length; i++) {
    for (let j = i + 2; j < seg.length; j++) {
      if (areOrthAdjacent(size, seg[i], seg[j])) return true;
    }
  }
  return false;
}

function hasBend(size: number, seg: readonly number[]): boolean {
  if (seg.length < 3) return false;
  const r0 = Math.floor(seg[0] / size);
  const c0 = seg[0] % size;
  let sameR = true;
  let sameC = true;
  for (let i = 1; i < seg.length; i++) {
    if (Math.floor(seg[i] / size) !== r0) sameR = false;
    if (seg[i] % size !== c0) sameC = false;
    if (!sameR && !sameC) return true;
  }
  return false;
}

const trialCounts: Record<string, number> = {
  facil: 20,
  medio: 20,
  dificil: 20,
  experto: 10,
};

for (const diff of DIFF_ORDER) {
  const cfg = DIFFICULTIES[diff];
  const trials = trialCounts[diff];
  let totalMs = 0;
  let maxMs = 0;
  let uniqueOk = 0;
  let totalBends = 0;
  let totalPairs = 0;

  for (let seed = 1; seed <= trials; seed++) {
    const t0 = performance.now();
    const p = generateFlowPuzzle(seed, diff);
    const dt = performance.now() - t0;
    totalMs += dt;
    if (dt > maxMs) maxMs = dt;

    assert(p.size === cfg.size, `${diff} seed ${seed}: size mismatch`);
    assert(
      p.pairs.length >= cfg.minPairs && p.pairs.length <= cfg.maxPairs,
      `${diff} seed ${seed}: pair count ${p.pairs.length} out of [${cfg.minPairs}, ${cfg.maxPairs}]`
    );
    assert(p.solution.length === p.pairs.length, `${diff} seed ${seed}: solution length mismatch`);

    // Determinism check
    const p2 = generateFlowPuzzle(seed, diff);
    assert(
      JSON.stringify(p.pairs) === JSON.stringify(p2.pairs) &&
        JSON.stringify(p.solution) === JSON.stringify(p2.solution),
      `${diff} seed ${seed}: non-deterministic generation`
    );

    // Valid Hamiltonian partition covering 100% cells, len >= 3, no adjacent endpoints, no self-touch
    const seen = new Uint8Array(p.size * p.size);
    let covered = 0;
    for (let c = 0; c < p.pairs.length; c++) {
      const pair = p.pairs[c];
      const seg = p.solution[c];
      assert(pair.id === c, `${diff} seed ${seed}: pair id mismatch`);
      assert(seg.length >= 3, `${diff} seed ${seed}: color ${c} length ${seg.length} < 3`);
      assert(
        seg[0] === pair.start && seg[seg.length - 1] === pair.end,
        `${diff} seed ${seed}: color ${c} endpoints mismatch`
      );
      assert(
        !areOrthAdjacent(p.size, pair.start, pair.end),
        `${diff} seed ${seed}: color ${c} endpoints are orthogonally adjacent`
      );
      assert(!hasSelfTouch(p.size, seg), `${diff} seed ${seed}: color ${c} has self-touch`);
      for (let i = 0; i < seg.length; i++) {
        const cell = seg[i];
        assert(cell >= 0 && cell < p.size * p.size, `${diff} seed ${seed}: cell out of bounds`);
        assert(seen[cell] === 0, `${diff} seed ${seed}: duplicate cell ${cell}`);
        seen[cell] = 1;
        covered++;
        if (i > 0) {
          assert(areOrthAdjacent(p.size, seg[i - 1], cell), `${diff} seed ${seed}: non-adjacent step`);
        }
      }
      if (hasBend(p.size, seg)) totalBends++;
      totalPairs++;
    }
    assert(covered === p.size * p.size, `${diff} seed ${seed}: coverage ${covered} !== ${p.size * p.size}`);

    // Evaluate solution -> solved!
    const evSol = evaluateFlow(p, p.solution);
    assert(evSol.solved, `${diff} seed ${seed}: solution does not pass evaluateFlow`);
    assert(evSol.filledCells === p.size * p.size, `${diff} seed ${seed}: filledCells mismatch`);
    assert(evSol.coveragePct === 100, `${diff} seed ${seed}: coveragePct !== 100`);
    assert(evSol.selfTouchEdges.length === 0, `${diff} seed ${seed}: selfTouchEdges non-empty`);

    // Evaluate empty -> not solved
    const emptyPaths: number[][] = p.pairs.map(() => []);
    const evEmpty = evaluateFlow(p, emptyPaths);
    assert(!evEmpty.solved, `${diff} seed ${seed}: empty board marked solved`);
    assert(evEmpty.connectedCount === 0, `${diff} seed ${seed}: empty connectedCount !== 0`);

    // Uniqueness check
    const pairCoords: [number, number][] = p.pairs.map((pr) => [pr.start, pr.end]);
    const cnt = solveFlowCount(p.size, pairCoords, 2, cfg.nodeBudget * 2);
    assert(!cnt.aborted, `${diff} seed ${seed}: uniqueness verification aborted`);
    assert(cnt.count === 1, `${diff} seed ${seed}: expected unique solution, got ${cnt.count}`);
    if (cnt.count === 1 && !cnt.aborted) uniqueOk++;

    // Hint validity on empty board
    const hint = getFlowHint(p, emptyPaths);
    assert(hint !== null, `${diff} seed ${seed}: missing hint on empty board`);
    if (hint) {
      const sol = p.solution[hint.colorId];
      assert(hint.cells.length >= 2, `${diff} seed ${seed}: hint too short`);
      for (let i = 0; i < hint.cells.length; i++) {
        assert(hint.cells[i] === sol[i], `${diff} seed ${seed}: hint does not match solution prefix`);
      }
      // Verify hint validity after introducing a wrong step
      const wrongPaths: number[][] = p.pairs.map(() => []);
      wrongPaths[0] = [p.pairs[0].start, -1];
      const fixHint = getFlowHint(p, wrongPaths);
      assert(fixHint !== null && fixHint.colorId === 0, `${diff} seed ${seed}: fix hint failed on diverged path`);
    }
  }

  console.log(
    `flow ${diff} (${cfg.size}x${cfg.size}): avg ${(totalMs / trials).toFixed(2)}ms, max ${maxMs.toFixed(2)}ms, unique ${uniqueOk}/${trials}, bends ${((totalBends / totalPairs) * 100).toFixed(0)}%`
  );
}

// Verify self-touch detection in evaluateFlow on a synthetic 3x3 board
{
  const synth = {
    size: 3,
    difficulty: 'facil' as const,
    pairs: [{ id: 0, start: 0, end: 3 }],
    solution: [[0, 1, 2, 5, 8, 7, 6, 3]],
  };
  const ev = evaluateFlow(synth, [[0, 1, 4, 3]]);
  assert(ev.selfTouchEdges.length > 0, 'expected self-touch edge between 0 and 3');
  assert(!ev.solved, 'board with self-touch must not solve');
}

console.log(`ALL ${passed} FLOW TESTS PASSED`);
