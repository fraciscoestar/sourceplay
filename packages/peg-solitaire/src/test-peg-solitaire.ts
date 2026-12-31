import {
  BitBoard,
  DIFFICULTIES,
  DifficultyKey,
  applyMove,
  cloneState,
  countPegs,
  evaluatePegBoard,
  generatePegPuzzle,
  getBoardGeometry,
  getLegalMoves,
  getPegHint,
  hasPeg,
  isMoveLegal,
  setPeg,
  statesEqual,
} from './core';

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

function nowMs(): number {
  return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
}

function verifySolution(puzzle: ReturnType<typeof generatePegPuzzle>, label: string): void {
  let cur = cloneState(puzzle.initialState);
  assert(countPegs(cur) === puzzle.initialPegCount, `${label}: initialPegCount mismatch`);

  for (let i = 0; i < puzzle.solutionMoves.length; i++) {
    const mv = puzzle.solutionMoves[i];
    assert(
      isMoveLegal(puzzle.geometry, cur, mv),
      `${label}: move #${i} (${mv.from}->${mv.mid}->${mv.to}) is illegal`,
    );
    cur = applyMove(cur, mv);
  }

  const ev = evaluatePegBoard(puzzle, cur);
  assert(ev.pegCount === 1, `${label}: expected 1 peg after solution, got ${ev.pegCount}`);
  assert(ev.solved, `${label}: expected solved === true`);
  assert(
    ev.inTarget && hasPeg(cur, puzzle.targetHole),
    `${label}: final peg did not land at targetHole ${puzzle.targetHole}`,
  );
}

function runDifficultyBatch(diff: DifficultyKey, expectedHoles: number): void {
  const cfg = DIFFICULTIES[diff];
  let sumMs = 0;
  let maxMs = 0;
  let emptyTargets = 0;

  for (let seed = 1; seed <= 20; seed++) {
    const t0 = nowMs();
    const p1 = generatePegPuzzle(seed, diff);
    const dt = nowMs() - t0;
    sumMs += dt;
    if (dt > maxMs) maxMs = dt;

    // Determinism check
    const p2 = generatePegPuzzle(seed, diff);
    assert(statesEqual(p1.initialState, p2.initialState), `${diff}#${seed}: non-deterministic initialState`);
    assert(p1.targetHole === p2.targetHole, `${diff}#${seed}: non-deterministic targetHole`);
    assert(
      p1.solutionMoves.length === p2.solutionMoves.length &&
        p1.solutionMoves.every(
          (m, i) =>
            m.from === p2.solutionMoves[i].from &&
            m.mid === p2.solutionMoves[i].mid &&
            m.to === p2.solutionMoves[i].to,
        ),
      `${diff}#${seed}: non-deterministic solutionMoves`,
    );

    assert(p1.holeCount === expectedHoles, `${diff}#${seed}: expected ${expectedHoles} holes, got ${p1.holeCount}`);
    assert(
      p1.initialPegCount >= cfg.minPegs && p1.initialPegCount <= cfg.maxPegs,
      `${diff}#${seed}: peg count ${p1.initialPegCount} out of range [${cfg.minPegs}, ${cfg.maxPegs}]`,
    );
    assert(
      p1.solutionMoves.length === p1.initialPegCount - 1,
      `${diff}#${seed}: expected ${p1.initialPegCount - 1} solution moves, got ${p1.solutionMoves.length}`,
    );

    if (!hasPeg(p1.initialState, p1.targetHole)) emptyTargets++;
    verifySolution(p1, `${diff}#${seed}`);
  }

  console.log(
    `[OK] ${diff}: 20/20 seeds verified | holes=${expectedHoles} | emptyTargets=${emptyTargets}/20 | gen avg=${(sumMs / 20).toFixed(3)}ms max=${maxMs.toFixed(3)}ms`,
  );
}

function runExpertChecks(): void {
  // Even seed: English 32-peg
  for (const seed of [2, 100]) {
    const t0 = nowMs();
    const p = generatePegPuzzle(seed, 'experto');
    const dt = nowMs() - t0;
    assert(p.shape === 'english', `experto#${seed}: expected english shape`);
    assert(p.holeCount === 33, `experto#${seed}: expected 33 holes, got ${p.holeCount}`);
    assert(p.initialPegCount === 32, `experto#${seed}: expected 32 pegs, got ${p.initialPegCount}`);
    assert(p.solutionMoves.length === 31, `experto#${seed}: expected 31 moves, got ${p.solutionMoves.length}`);
    assert(!hasPeg(p.initialState, p.targetHole), `experto#${seed}: center target should start empty`);
    verifySolution(p, `experto-english#${seed}`);
    console.log(`[OK] experto-english#${seed}: 33 holes, 32 pegs, 31 moves verified | gen=${dt.toFixed(3)}ms`);
  }

  // Odd seed: European 36-peg
  for (const seed of [1, 77]) {
    const t0 = nowMs();
    const p = generatePegPuzzle(seed, 'experto');
    const dt = nowMs() - t0;
    assert(p.shape === 'european', `experto#${seed}: expected european shape`);
    assert(p.holeCount === 37, `experto#${seed}: expected 37 holes, got ${p.holeCount}`);
    assert(p.initialPegCount === 36, `experto#${seed}: expected 36 pegs, got ${p.initialPegCount}`);
    assert(p.solutionMoves.length === 35, `experto#${seed}: expected 35 moves, got ${p.solutionMoves.length}`);
    verifySolution(p, `experto-european#${seed}`);
    console.log(`[OK] experto-european#${seed}: 37 holes, 36 pegs, 35 moves verified | gen=${dt.toFixed(3)}ms`);
  }
}

function runHintAndDeadEndChecks(): void {
  const cases: Array<{ diff: DifficultyKey; seed: number; label: string }> = [
    { diff: 'facil', seed: 3, label: 'facil#3' },
    { diff: 'medio', seed: 5, label: 'medio#5' },
    { diff: 'dificil', seed: 7, label: 'dificil#7' },
    { diff: 'experto', seed: 2, label: 'experto-english#2' },
    { diff: 'experto', seed: 1, label: 'experto-european#1' },
  ];

  for (const tc of cases) {
    const p = generatePegPuzzle(tc.seed, tc.diff);

    // Move 1 hint
    const t0 = nowMs();
    const h1 = getPegHint(p, p.initialState);
    const dt1 = nowMs() - t0;
    assert(h1.kind === 'move' && h1.move !== undefined, `${tc.label}: move-1 hint missing`);
    assert(isMoveLegal(p.geometry, p.initialState, h1.move!), `${tc.label}: move-1 hint illegal`);
    assert(h1.toTarget === true, `${tc.label}: move-1 hint should lead to target`);

    // Hint after applying valid move 1
    const after1 = applyMove(p.initialState, h1.move!);
    const t1 = nowMs();
    const h2 = getPegHint(p, after1);
    const dt2 = nowMs() - t1;
    assert(h2.kind === 'move' && h2.move !== undefined, `${tc.label}: move-2 hint missing`);
    assert(isMoveLegal(p.geometry, after1, h2.move!), `${tc.label}: move-2 hint illegal`);
    assert(h2.toTarget === true, `${tc.label}: move-2 hint should lead to target`);

    console.log(
      `[OK] hint ${tc.label}: m1=${dt1.toFixed(3)}ms m2=${dt2.toFixed(3)}ms (${h1.move!.from}->${h1.move!.to})`,
    );
  }

  // Symmetry test on English Cross: play ALL 4 possible symmetric opening moves to center (3,3)
  const eng = generatePegPuzzle(2, 'experto');
  const openMoves = getLegalMoves(eng.geometry, eng.initialState);
  assert(openMoves.length === 4, `english opening should have 4 legal moves, got ${openMoves.length}`);
  for (let i = 0; i < openMoves.length; i++) {
    const s1 = applyMove(eng.initialState, openMoves[i]);
    const t0 = nowMs();
    const h = getPegHint(eng, s1);
    const dt = nowMs() - t0;
    assert(h.kind === 'move' && h.move !== undefined && h.toTarget === true, `english sym opening #${i} hint failed`);
    assert(isMoveLegal(eng.geometry, s1, h.move!), `english sym opening #${i} hint illegal`);
    console.log(`[OK] english sym opening #${i}: hint in ${dt.toFixed(3)}ms`);
  }

  // Dead-end 1: two isolated pegs with zero legal moves
  const mini = generatePegPuzzle(1, 'facil');
  const mg = getBoardGeometry('mini-cross');
  let isolated: BitBoard = { lo: 0, hi: 0 };
  isolated = setPeg(isolated, mg.rcToId[0 * 5 + 1], true);
  isolated = setPeg(isolated, mg.rcToId[4 * 5 + 3], true);
  const evIso = evaluatePegBoard(mini, isolated);
  assert(evIso.deadEnd === true, 'expected isolated pegs to be deadEnd');
  const hIso = getPegHint(mini, isolated);
  assert(hIso.kind === 'dead-end', `expected dead-end hint for isolated pegs, got ${hIso.kind}`);
  console.log(`[OK] dead-end (no legal moves): "${hIso.reason}"`);

  // Dead-end 2: parity-impossible board that STILL has legal moves
  // On European board, full 37 holes minus center (3,3) has 36 pegs with Klein-4 parity (0,0,0) -> impossible to ever leave 1 peg!
  const euro = generatePegPuzzle(1, 'experto');
  const eg = euro.geometry;
  let euroCenterEmpty: BitBoard = { lo: 0, hi: 0 };
  const centerId = eg.rcToId[3 * 7 + 3];
  for (let i = 0; i < eg.holeCount; i++) {
    if (i !== centerId) euroCenterEmpty = setPeg(euroCenterEmpty, i, true);
  }
  assert(getLegalMoves(eg, euroCenterEmpty).length === 4, 'euro center-empty has 4 legal opening moves');
  const tParity = nowMs();
  const hParity = getPegHint(euro, euroCenterEmpty);
  const dtParity = nowMs() - tParity;
  assert(
    hParity.kind === 'dead-end',
    `expected Klein-4 parity dead-end for euro center-empty, got ${hParity.kind}: ${hParity.reason}`,
  );
  console.log(`[OK] dead-end (European center-empty Klein-4 parity) in ${dtParity.toFixed(3)}ms: "${hParity.reason}"`);

  // Divergent valid move hint test on facil (take a different legal move off the solution path and verify solver recovers)
  const fac = generatePegPuzzle(4, 'facil');
  const legal = getLegalMoves(fac.geometry, fac.initialState);
  const alt = legal.find((m) => m.from !== fac.solutionMoves[0].from || m.to !== fac.solutionMoves[0].to);
  if (alt) {
    const sAlt = applyMove(fac.initialState, alt);
    const tAlt = nowMs();
    const hAlt = getPegHint(fac, sAlt);
    const dtAlt = nowMs() - tAlt;
    if (hAlt.kind === 'move') {
      assert(isMoveLegal(fac.geometry, sAlt, hAlt.move!), 'divergent facil hint illegal');
    }
    console.log(`[OK] divergent facil#4 hint in ${dtAlt.toFixed(3)}ms: kind=${hAlt.kind} toTarget=${hAlt.toTarget}`);
  }
}

runDifficultyBatch('facil', 21);
runDifficultyBatch('medio', 25);
runDifficultyBatch('dificil', 33);
runExpertChecks();
runHintAndDeadEndChecks();
console.log('ALL PEG SOLITAIRE CHECKS PASSED.');
