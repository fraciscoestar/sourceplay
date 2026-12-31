import {
  DIFF_ORDER,
  PIECE_DEFS,
  Placement,
  evaluateBoard,
  generatePentominoPuzzle,
  getAllowedOrientations,
  getPentominoHint,
} from './core';

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

function placementSignature(placements: Placement[]): string {
  return placements
    .map((p) => `${p.pieceId}:${p.orientationIndex}@${p.r},${p.c}`)
    .sort()
    .join('|');
}

function main(): void {
  // 1. Verify exact D4 distinct orientation counts for all 12 classic pentominoes.
  const expectedAllOri: Record<string, number> = {
    F: 8, I: 2, L: 8, N: 8, P: 8, T: 4, U: 4, V: 4, W: 4, X: 1, Y: 8, Z: 4,
  };
  let totalAll = 0;
  for (const [id, expected] of Object.entries(expectedAllOri)) {
    const def = PIECE_DEFS[id as keyof typeof PIECE_DEFS];
    if (def.allOrientations.length !== expected) {
      throw new Error(`Piece ${id} expected ${expected} orientations, got ${def.allOrientations.length}`);
    }
    totalAll += expected;
  }
  assert(totalAll === 63, `Expected 63 total pentomino orientations, got ${totalAll}`);

  // 2. Test all 4 tiers.
  const specs = [
    { diff: 'facil' as const, seeds: 20, expectedPieces: 5, expectedPlayable: 20, expectedLocked: 1 },
    { diff: 'medio' as const, seeds: 20, expectedPieces: 6, expectedPlayable: 30, expectedLocked: 1 },
    { diff: 'dificil' as const, seeds: 20, expectedPieces: 8, expectedPlayable: 40, expectedLocked: 1 },
    { diff: 'experto' as const, seeds: 10, expectedPieces: 12, expectedPlayable: 60, expectedLocked: 0 },
  ];

  for (const spec of specs) {
    assert(DIFF_ORDER.includes(spec.diff), `Missing diff ${spec.diff}`);
    const seenSolutions = new Set<string>();
    const times: number[] = [];

    for (let seed = 1; seed <= spec.seeds; seed++) {
      const t0 = performance.now();
      const puzzle = generatePentominoPuzzle(seed, spec.diff);
      const dt = performance.now() - t0;
      times.push(dt);

      // Determinism check.
      const puzzle2 = generatePentominoPuzzle(seed, spec.diff);
      assert(
        placementSignature(puzzle.solution) === placementSignature(puzzle2.solution),
        `${spec.diff} seed=${seed} not deterministic`
      );
      assert(
        puzzle.rows === puzzle2.rows && puzzle.cols === puzzle2.cols,
        `${spec.diff} seed=${seed} dims not deterministic`
      );
      assert(
        puzzle.blockers.every((v, i) => v === puzzle2.blockers[i]),
        `${spec.diff} seed=${seed} blockers not deterministic`
      );

      // Shape / dimension checks.
      assert(puzzle.pieces.length === spec.expectedPieces, `${spec.diff} seed=${seed} piece count ${puzzle.pieces.length} != ${spec.expectedPieces}`);
      assert(puzzle.playableCount === spec.expectedPlayable, `${spec.diff} seed=${seed} playable ${puzzle.playableCount} != ${spec.expectedPlayable}`);
      assert(puzzle.lockedPieces.length === spec.expectedLocked, `${spec.diff} seed=${seed} locked ${puzzle.lockedPieces.length} != ${spec.expectedLocked}`);

      let blockerCount = 0;
      for (let i = 0; i < puzzle.blockers.length; i++) {
        if (puzzle.blockers[i] === 1) blockerCount++;
      }
      assert(
        puzzle.rows * puzzle.cols - blockerCount === spec.expectedPlayable,
        `${spec.diff} seed=${seed} blocker math mismatch`
      );

      if (spec.diff === 'experto') {
        if (seed % 2 === 0) {
          assert(puzzle.rows === 6 && puzzle.cols === 10, `experto even seed=${seed} expected 6x10`);
        } else {
          assert(puzzle.rows === 8 && puzzle.cols === 8 && blockerCount === 4, `experto odd seed=${seed} expected 8x8 w/ 4 holes`);
        }
      }

      if (spec.diff === 'facil') {
        assert(!puzzle.allowFlip, `facil must disallow flips`);
        for (const pl of puzzle.solution) {
          const rotCount = PIECE_DEFS[pl.pieceId].rotations.length;
          assert(pl.orientationIndex >= 0 && pl.orientationIndex < rotCount, `facil used flipped orientation for ${pl.pieceId}`);
          assert(
            getAllowedOrientations(pl.pieceId, false).length === rotCount,
            `facil allowed orientations mismatch`
          );
        }
      }

      // Full coverage, zero overlap, zero blocker hits.
      const ev = evaluateBoard(puzzle, puzzle.solution);
      assert(ev.solved && !ev.hasConflict && ev.coveredCount === spec.expectedPlayable, `${spec.diff} seed=${seed} invalid solution`);

      // Locked pieces must be a valid subset of solution.
      for (const lp of puzzle.lockedPieces) {
        const match = puzzle.solution.some(
          (sp) => sp.pieceId === lp.pieceId && sp.orientationIndex === lp.orientationIndex && sp.r === lp.r && sp.c === lp.c
        );
        assert(match, `${spec.diff} seed=${seed} locked piece not in solution`);
      }

      seenSolutions.add(placementSignature(puzzle.solution));

      // Hint from initial locked state must succeed.
      const hInit = getPentominoHint(puzzle, puzzle.lockedPieces);
      if (hInit === null || hInit.type !== 'place') {
        throw new Error(`${spec.diff} seed=${seed} initial hint failed`);
      }
      const afterInit = puzzle.lockedPieces.concat([hInit.placement]);
      assert(!evaluateBoard(puzzle, afterInit).hasConflict, `${spec.diff} seed=${seed} hint conflicts`);

      // Hint after removing 2 non-locked pieces from full solution must succeed.
      const removable = puzzle.solution.filter(
        (sp) => !puzzle.lockedPieces.some((lp) => lp.pieceId === sp.pieceId)
      );
      const partial = puzzle.solution.filter(
        (sp) => sp.pieceId !== removable[0].pieceId && sp.pieceId !== removable[1].pieceId
      );
      const hPartial = getPentominoHint(puzzle, partial);
      if (hPartial === null || hPartial.type !== 'place') {
        throw new Error(`${spec.diff} seed=${seed} partial hint failed`);
      }
      assert(!evaluateBoard(puzzle, partial.concat([hPartial.placement])).hasConflict, `${spec.diff} seed=${seed} partial hint conflicts`);
    }

    const avg = times.reduce((a, b) => a + b, 0) / times.length;
    const max = Math.max(...times);
    console.log(
      `[${spec.diff}] seeds=${spec.seeds} uniqueSolutions=${seenSolutions.size} avg=${avg.toFixed(2)}ms max=${max.toFixed(2)}ms`
    );
    assert(seenSolutions.size >= Math.min(spec.seeds, 4), `${spec.diff} lacked diversity (${seenSolutions.size})`);
  }

  // 3. Test live DLX Hint on a diverged solvable position and an intentional dead-end.
  // Dead-end on Experto 6x10 (seed 2): place X at (0,0) -> isolates single cell (0,0) in corner!
  const expertEven = generatePentominoPuzzle(2, 'experto');
  const badX: Placement = { pieceId: 'X', orientationIndex: 0, r: 0, c: 0 };
  const evBadX = evaluateBoard(expertEven, [badX]);
  assert(!evBadX.hasConflict, 'X at (0,0) should be legally placeable (leaving trapped corner cell)');
  const hDead0 = performance.now();
  const hDead = getPentominoHint(expertEven, [badX]);
  const hDeadDt = performance.now() - hDead0;
  assert(
    hDead !== null && hDead.type === 'dead-end' && hDead.message === 'Sin solución desde aquí — retira alguna pieza o usa Deshacer',
    `Expected dead-end hint for trapped corner X, got: ${JSON.stringify(hDead)}`
  );
  console.log(`[dead-end experto 6x10] detected in ${hDeadDt.toFixed(2)}ms: "${hDead!.message}"`);

  // Dead-end on Medio 5x6 (seed 1): find a placement that doesn't match solution and traps a cell.
  const medio = generatePentominoPuzzle(1, 'medio');
  let foundMedioDead = false;
  for (const pid of medio.pieces) {
    if (medio.lockedPieces.some((lp) => lp.pieceId === pid)) continue;
    const oris = getAllowedOrientations(pid, true);
    for (let o = 0; o < oris.length && !foundMedioDead; o++) {
      for (let r = 0; r <= medio.rows - oris[o].height && !foundMedioDead; r++) {
        for (let c = 0; c <= medio.cols - oris[o].width && !foundMedioDead; c++) {
          const cand = medio.lockedPieces.concat([{ pieceId: pid, orientationIndex: o, r, c }]);
          if (evaluateBoard(medio, cand).hasConflict) continue;
          const h = getPentominoHint(medio, cand);
          if (h && h.type === 'dead-end') {
            foundMedioDead = true;
            console.log(`[dead-end medio 5x6] detected with ${pid}@(${r},${c}): "${h.message}"`);
          }
        }
      }
    }
    if (foundMedioDead) break;
  }
  assert(foundMedioDead, 'Should detect at least one dead-end placement on medio');

  // Verify diverged (non-solution-matching) hint succeeds via general DLX on 6x10!
  const nonSolI: Placement = { pieceId: 'I', orientationIndex: 1, r: 0, c: 0 }; // vertical I on left edge
  const evI = evaluateBoard(expertEven, [nonSolI]);
  assert(!evI.hasConflict, 'vertical I at (0,0) should fit');
  const hDiv0 = performance.now();
  const hDiv = getPentominoHint(expertEven, [nonSolI]);
  const hDivDt = performance.now() - hDiv0;
  assert(hDiv !== null && hDiv.type === 'place', `Expected solvable hint from vertical I@(0,0), got ${JSON.stringify(hDiv)}`);
  console.log(`[diverged experto 6x10 hint] solved in ${hDivDt.toFixed(2)}ms: ${hDiv!.message}`);

  // Also test 8x8 odd seeds have varied hole patterns.
  const oddHoleMasks = new Set<string>();
  for (let s = 1; s <= 19; s += 2) {
    const p = generatePentominoPuzzle(s, 'experto');
    oddHoleMasks.add(Array.from(p.blockers).join(''));
  }
  console.log(`[experto 8x8 odd seeds] distinct hole patterns across 10 odd seeds: ${oddHoleMasks.size}`);
  assert(oddHoleMasks.size >= 3, 'Expected varied 8x8 hole patterns');

  console.log('ALL PENTOMINO TESTS PASSED!');
}

main();
