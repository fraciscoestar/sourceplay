import {
  DIFFICULTIES,
  DIFF_ORDER,
  DifficultyKey,
  checkMove,
  evaluateKnightsTour,
  generateKnightsTourPuzzle,
  getKnightsTourHint,
  isKnightMove,
  verifyPath,
} from './core';

function assert(cond: unknown, msg: string): void {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
}

function isSymmetricBlocked(size: number, blocked: number[]): boolean {
  const has = (r: number, c: number) => blocked[r * size + c] === 1;
  let rot180 = true;
  let mirrorH = true;
  let mirrorV = true;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (has(r, c) !== has(size - 1 - r, size - 1 - c)) rot180 = false;
      if (has(r, c) !== has(r, size - 1 - c)) mirrorH = false;
      if (has(r, c) !== has(size - 1 - r, c)) mirrorV = false;
    }
  }
  return rot180 || mirrorH || mirrorV;
}

function testTier(diff: DifficultyKey, closedTour: boolean): void {
  const cfg = DIFFICULTIES[diff];
  const label = `${diff}${closedTour ? ' (closed)' : ''}`;
  const times: number[] = [];

  for (let seed = 1; seed <= 20; seed++) {
    const t0 = performance.now();
    const p1 = generateKnightsTourPuzzle(seed, diff, { closedTour });
    const dt = performance.now() - t0;
    times.push(dt);

    // Determinism check
    const p2 = generateKnightsTourPuzzle(seed, diff, { closedTour });
    assert(p1.size === cfg.size, `${label} seed=${seed}: wrong size ${p1.size}`);
    assert(p1.closedTour === closedTour, `${label} seed=${seed}: closedTour mismatch`);
    assert(p1.startCell === p2.startCell, `${label} seed=${seed}: nondeterministic startCell`);
    assert(
      JSON.stringify(p1.blocked) === JSON.stringify(p2.blocked),
      `${label} seed=${seed}: nondeterministic blocked`,
    );
    assert(
      JSON.stringify(p1.solutionPath) === JSON.stringify(p2.solutionPath),
      `${label} seed=${seed}: nondeterministic solutionPath`,
    );
    assert(
      JSON.stringify(p1.milestones) === JSON.stringify(p2.milestones),
      `${label} seed=${seed}: nondeterministic milestones`,
    );

    // Blocked square invariants
    if (diff === 'dificil') {
      assert(
        p1.blockedCount >= 1 && p1.blockedCount <= 4,
        `${label} seed=${seed}: blockedCount=${p1.blockedCount} out of [1,4]`,
      );
      assert(
        isSymmetricBlocked(p1.size, p1.blocked),
        `${label} seed=${seed}: blocked squares are not symmetric`,
      );
    } else {
      assert(p1.blockedCount === 0, `${label} seed=${seed}: expected 0 blocked squares`);
    }

    // Milestone count invariants (intermediate = milestoneList.length - 1)
    const intermediate = p1.milestoneList.length - 1;
    assert(
      intermediate >= cfg.minMilestones && intermediate <= cfg.maxMilestones,
      `${label} seed=${seed}: intermediate milestones=${intermediate} out of [${cfg.minMilestones},${cfg.maxMilestones}]`,
    );
    assert(p1.milestones[1] === p1.startCell, `${label} seed=${seed}: milestone 1 must be startCell`);

    // Full Hamiltonian knight path check
    const path = p1.solutionPath;
    assert(path.length === p1.targetLength, `${label} seed=${seed}: path length ${path.length} != ${p1.targetLength}`);
    assert(verifyPath(p1, path), `${label} seed=${seed}: solutionPath failed verifyPath`);
    const seen = new Set(path);
    assert(seen.size === p1.targetLength, `${label} seed=${seed}: duplicate cells in solutionPath`);
    for (let i = 0; i < path.length; i++) {
      assert(p1.blocked[path[i]] === 0, `${label} seed=${seed}: solutionPath visits blocked cell`);
      if (i > 0) {
        assert(isKnightMove(path[i - 1], path[i], p1.size), `${label} seed=${seed}: non-knight jump at step ${i + 1}`);
      }
    }
    for (const m of p1.milestoneList) {
      assert(path[m.step - 1] === m.cell, `${label} seed=${seed}: milestone step ${m.step} mismatch`);
    }
    if (closedTour) {
      assert(
        isKnightMove(path[path.length - 1], path[0], p1.size),
        `${label} seed=${seed}: closed tour does not return to start`,
      );
    }

    const evEnd = evaluateKnightsTour(p1, path);
    assert(evEnd.solved, `${label} seed=${seed}: evaluateKnightsTour did not report solved`);

    // Milestone enforcement check via checkMove
    if (intermediate > 0) {
      const m = p1.milestoneList[1];
      const beforeMs = path.slice(0, m.step - 1);
      const wrongTarget = p1.neighbors[beforeMs[beforeMs.length - 1]].find(
        (nb) => nb !== m.cell && beforeMs.indexOf(nb) === -1,
      );
      if (wrongTarget !== undefined) {
        const chk = checkMove(p1, beforeMs, wrongTarget);
        assert(!chk.allowed && chk.code === 'wrong-step-cell', `${label} seed=${seed}: missed wrong-step-cell check`);
        assert(
          chk.reason === `El paso ${m.step} debe caer en la casilla marcada`,
          `${label} seed=${seed}: unexpected wrong-step-cell message: ${chk.reason}`,
        );
      }

      // Check early-milestone reservation if any knight neighbor of an earlier non-milestone step IS a later milestone
      for (let s = 1; s < p1.targetLength - 2; s++) {
        if (p1.milestones[s + 1] !== undefined) continue;
        const prefix = path.slice(0, s);
        const cur = prefix[prefix.length - 1];
        const earlyMs = p1.neighbors[cur].find(
          (nb) => prefix.indexOf(nb) === -1 && p1.milestoneStepByCell[nb] > s + 1,
        );
        if (earlyMs !== undefined) {
          const chk = checkMove(p1, prefix, earlyMs);
          assert(!chk.allowed && chk.code === 'early-milestone', `${label} seed=${seed}: missed early-milestone check`);
          assert(
            chk.reason === `Reserva esa casilla para el paso ${p1.milestoneStepByCell[earlyMs]}`,
            `${label} seed=${seed}: unexpected early-milestone message: ${chk.reason}`,
          );
          break;
        }
      }
    }

    // Hint check from start and mid-tour
    const hStart = getKnightsTourHint(p1, [p1.startCell]);
    assert(hStart !== null && hStart.kind === 'move', `${label} seed=${seed}: hint failed from start`);
    assert(
      checkMove(p1, [p1.startCell], hStart!.targetCell).allowed,
      `${label} seed=${seed}: start hint returned illegal move`,
    );
    assert(
      hStart!.reason === 'Salta a la casilla marcada',
      `${label} seed=${seed}: unexpected hint reason ${hStart!.reason}`,
    );

    const midLen = Math.floor(p1.targetLength / 2);
    const midPrefix = path.slice(0, midLen);
    const hMid = getKnightsTourHint(p1, midPrefix);
    assert(hMid !== null && hMid.kind === 'move', `${label} seed=${seed}: hint failed at mid-tour`);
    assert(
      checkMove(p1, midPrefix, hMid!.targetCell).allowed,
      `${label} seed=${seed}: mid hint returned illegal move`,
    );
  }

  const avg = times.reduce((a, b) => a + b, 0) / times.length;
  const max = Math.max(...times);
  console.log(`[PASS] ${label.padEnd(18)} seeds 1..20 | avg=${avg.toFixed(2)}ms | max=${max.toFixed(2)}ms`);
}

function testNonSolutionHintAndDeadEnd(): void {
  // 1) Off-solution legal move hint test on 6x6
  const p6 = generateKnightsTourPuzzle(7, 'medio');
  const altNext = p6.neighbors[p6.startCell].find(
    (nb) => nb !== p6.solutionPath[1] && p6.milestoneStepByCell[nb] === 0,
  );
  if (altNext !== undefined) {
    const h = getKnightsTourHint(p6, [p6.startCell, altNext]);
    assert(h !== null, 'Off-solution hint returned null');
    if (h!.kind === 'move') {
      assert(
        checkMove(p6, [p6.startCell, altNext], h!.targetCell).allowed,
        'Off-solution hint move is illegal',
      );
      console.log(`[PASS] off-solution hint  6x6 move -> cell ${h!.targetCell}`);
    } else {
      assert(h!.rewindToStep === 1, 'Off-solution unsolvable move should rewind to 1');
      console.log(`[PASS] off-solution hint  6x6 backtrack -> step ${h!.rewindToStep}`);
    }
  }

  // 2) Contrived dead-end test on 5x5: corner (0,4)=4 gets stranded once (1,2)=7 and (2,3)=13 are visited.
  const base5 = generateKnightsTourPuzzle(1, 'facil');
  const deadPuzzle = {
    ...base5,
    startCell: 0,
    milestones: { 1: 0 },
    milestoneList: [{ step: 1, cell: 0 }],
    milestoneStepByCell: [1, ...new Array<number>(24).fill(0)],
    solutionPath: [0], // force hint solver to run real search instead of shortcutting solutionPath
  };
  const trapPath = [0, 7, 14, 3, 6, 13];
  assert(verifyPath(deadPuzzle, trapPath), 'Contrived trapPath itself must be a valid knight path');
  const hDead = getKnightsTourHint(deadPuzzle, trapPath);
  assert(hDead !== null && hDead.kind === 'backtrack', `Expected backtrack hint on dead-end, got ${JSON.stringify(hDead)}`);
  assert(
    hDead!.rewindToStep !== undefined && hDead!.rewindToStep >= 1 && hDead!.rewindToStep < trapPath.length,
    `Invalid rewindToStep: ${hDead!.rewindToStep}`,
  );
  assert(
    hDead!.reason === `Sin salida desde aquí — retrocede al paso ${hDead!.rewindToStep}`,
    `Unexpected dead-end reason: ${hDead!.reason}`,
  );

  // Confirm the suggested rewind prefix IS solvable!
  const rewound = trapPath.slice(0, hDead!.rewindToStep);
  const hRecovered = getKnightsTourHint(deadPuzzle, rewound);
  assert(
    hRecovered !== null && hRecovered.kind === 'move',
    `Rewound step ${hDead!.rewindToStep} should be solvable, got ${JSON.stringify(hRecovered)}`,
  );
  console.log(`[PASS] dead-end detect    5x5 trapped (0,4) -> "${hDead!.reason}" (recovery verified)`);

  // 3) Verify closed tour rejects non-closing final square via checkMove
  const pClosed = generateKnightsTourPuzzle(3, 'experto', { closedTour: true });
  const preFinal = pClosed.solutionPath.slice(0, pClosed.targetLength - 1);
  const validFinal = pClosed.solutionPath[pClosed.targetLength - 1];
  assert(checkMove(pClosed, preFinal, validFinal).allowed, 'Valid closed final move rejected');
  // Test synthetic non-closing check
  const fakeNonClosing = pClosed.neighbors[preFinal[preFinal.length - 1]].find(
    (nb) => !isKnightMove(nb, pClosed.startCell, pClosed.size) && preFinal.indexOf(nb) === -1,
  );
  if (fakeNonClosing !== undefined) {
    const chk = checkMove(pClosed, preFinal, fakeNonClosing);
    assert(!chk.allowed && chk.code === 'not-closed', 'Closed tour failed to reject non-closing final square');
  }
  console.log('[PASS] closed tour end    verified closing neighbor enforcement');
}

function main(): void {
  for (const diff of DIFF_ORDER) {
    testTier(diff, false);
  }
  testTier('experto', true);
  testNonSolutionHintAndDeadEnd();
  console.log('\nALL KNIGHTS TOUR TESTS PASSED');
}

main();
