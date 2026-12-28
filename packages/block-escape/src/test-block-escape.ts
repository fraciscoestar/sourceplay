import {
  DIFFICULTIES,
  DIFF_ORDER,
  applySlide,
  buildPuzzleDefinition,
  generatePuzzle,
  getOptimalHint,
  getPieceSlideBounds,
  isSolved,
  solvePuzzle,
} from './core';
import { mulberry32, parseSeed } from './rng';

let passed = 0;

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
  passed++;
}

function assertEq<T>(actual: T, expected: T, msg: string): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`Assertion failed: ${msg} (got ${a}, expected ${e})`);
  passed++;
}

// 1. Hand-built 4x4 tests: ball slide straight through, blocked by wall/piece, pocket exclusivity
{
  const open = buildPuzzleDefinition(
    'facil',
    4,
    4,
    1,
    [],
    ['ball', 'sq2'],
    [16, 8], // ball at LEFT_POCKET, 2x2 block at row 2 col 0 (clear of row 1)
    0
  );
  assert(!isSolved(open, open.initialPositions), 'not solved at left pocket');
  const bBounds = getPieceSlideBounds(open, open.initialPositions, 0);
  assertEq(bBounds, { minDx: 0, maxDx: 5, minDy: 0, maxDy: 0 }, 'ball slides straight across open row to right pocket');

  const won = applySlide(open, open.initialPositions, 0, 5, 0);
  assert(won !== null && isSolved(open, won), 'single straight slide solves open row');

  const openRes = solvePuzzle(open, open.initialPositions);
  assert(openRes !== null && openRes.optimalMoves === 1, 'exact optimal move count is 1');

  // Yellow block cannot enter pocket
  const blockNearDoor = buildPuzzleDefinition(
    'facil',
    4,
    4,
    1,
    [],
    ['ball', 'sq1'],
    [16, 4], // sq1 at (row 1, col 0) right next to LEFT_POCKET
    0
  );
  const sqBounds = getPieceSlideBounds(blockNearDoor, blockNearDoor.initialPositions, 1);
  assertEq(sqBounds.minDx, 0, 'yellow block cannot slide left into LEFT_POCKET');
  assert(applySlide(blockNearDoor, blockNearDoor.initialPositions, 1, -1, 0) === null, 'applySlide rejects yellow block in pocket');

  // Wall blocks straight-line slide
  const walled = buildPuzzleDefinition(
    'facil',
    4,
    4,
    1,
    [6], // wall at row 1, col 2
    ['ball'],
    [16],
    0
  );
  const wBounds = getPieceSlideBounds(walled, walled.initialPositions, 0);
  assertEq(wBounds.maxDx, 2, 'wall stops ball slide');
  assert(applySlide(walled, walled.initialPositions, 0, 3, 0) === null, 'cannot jump over wall');
  const blockedCol = buildPuzzleDefinition('facil', 4, 4, 1, [2, 6, 10, 14], ['ball'], [16], 0);
  assert(solvePuzzle(blockedCol, blockedCol.initialPositions) === null, 'full wall column is unsolvable');
}

// 2. Hand-built L-tromino clearance test + symmetry canonicalization
{
  const lPuzzle = buildPuzzleDefinition(
    'medio',
    4,
    5,
    2,
    [],
    ['ball', 'L1', 'sq1', 'sq1'],
    [20, 6, 8, 12], // L1 at (1,2),(2,1),(2,2) blocking row 2
    0
  );
  const res = solvePuzzle(lPuzzle, lPuzzle.initialPositions);
  assert(res !== null && res.optimalMoves >= 2, `L-tromino puzzle solvable (got ${res?.optimalMoves})`);
  let cur = lPuzzle.initialPositions.slice();
  for (const mv of res!.path) {
    const next = applySlide(lPuzzle, cur, mv.pieceIndex, mv.dx, mv.dy);
    assert(next !== null, `replay step legal: piece ${mv.pieceIndex} (${mv.dx},${mv.dy})`);
    cur = next!;
  }
  assert(isSolved(lPuzzle, cur), 'L-tromino replay solves puzzle');

  // Hint strictly reduces optimal moves by 1
  const h = getOptimalHint(lPuzzle, lPuzzle.initialPositions);
  assert(h !== null, 'hint exists');
  const afterH = applySlide(lPuzzle, lPuzzle.initialPositions, h!.pieceIndex, h!.dx, h!.dy)!;
  const res2 = solvePuzzle(lPuzzle, afterH);
  assertEq(res2!.optimalMoves, res!.optimalMoves - 1, 'hint reduces optimal moves by exactly 1');
}

// 3. Benchmark & verify 20 seeds per difficulty
for (const diff of DIFF_ORDER) {
  const cfg = DIFFICULTIES[diff];
  let totalMs = 0;
  let maxMs = 0;
  let minOpt = Infinity;
  let maxOpt = 0;
  const uniqLayouts = new Set<string>();

  for (let i = 0; i < 20; i++) {
    const seed = 1000 + i * 7919;
    const t0 = performance.now();
    const p = generatePuzzle(seed, diff);
    const dt = performance.now() - t0;
    totalMs += dt;
    if (dt > maxMs) maxMs = dt;
    if (p.optimalMoves < minOpt) minOpt = p.optimalMoves;
    if (p.optimalMoves > maxOpt) maxOpt = p.optimalMoves;
    uniqLayouts.add(`${p.walls.join(',')}|${p.pieces.map((x) => x.shape).join(',')}|${p.initialPositions.join(',')}`);

    assertEq(p.innerCols, cfg.innerCols, `${diff} innerCols`);
    assertEq(p.rows, cfg.rows, `${diff} rows`);
    assertEq(p.initialPositions[0], p.leftPocketIdx, `${diff} seed ${seed} ball starts at LEFT_POCKET`);
    assert(p.optimalMoves >= cfg.minOptimal, `${diff} seed ${seed} optimalMoves (${p.optimalMoves}) >= ${cfg.minOptimal}`);
    assert(p.walls.length >= cfg.minWalls && p.walls.length <= cfg.maxWalls, `${diff} seed ${seed} walls (${p.walls.length})`);

    // Independently verify exact shortest path and step-by-step legality
    const solved = solvePuzzle(p, p.initialPositions, 120000);
    assert(solved !== null, `${diff} seed ${seed} solvable`);
    assertEq(solved!.optimalMoves, p.optimalMoves, `${diff} seed ${seed} optimalMoves exact`);

    let cur = p.initialPositions.slice();
    for (const mv of solved!.path) {
      const next = applySlide(p, cur, mv.pieceIndex, mv.dx, mv.dy);
      assert(next !== null, `${diff} seed ${seed} replay step legal`);
      cur = next!;
    }
    assert(isSolved(p, cur), `${diff} seed ${seed} replay wins`);

    // Verify hint reduces optimal by 1 on first seed
    if (i === 0) {
      const hint = getOptimalHint(p, p.initialPositions, 120000);
      assert(hint !== null, `${diff} hint exists`);
      const afterHint = applySlide(p, p.initialPositions, hint!.pieceIndex, hint!.dx, hint!.dy)!;
      const nextSolve = solvePuzzle(p, afterHint, 120000);
      assertEq(nextSolve!.optimalMoves, p.optimalMoves - 1, `${diff} hint reduces optimal moves by 1`);
    }
  }

  // Determinism check
  const a = generatePuzzle(424242, diff);
  const b = generatePuzzle(424242, diff);
  assertEq(a.initialPositions, b.initialPositions, `${diff} determinism`);
  assertEq(a.walls, b.walls, `${diff} wall determinism`);
  assertEq(a.optimalMoves, b.optimalMoves, `${diff} optimal determinism`);

  const avgMs = totalMs / 20;
  console.log(
    `block-escape ${diff} (${cfg.innerCols}x${cfg.rows}): avg ${avgMs.toFixed(1)}ms, max ${maxMs.toFixed(1)}ms, opt ${minOpt}..${maxOpt}, unique ${uniqLayouts.size}/20`
  );
  assert(uniqLayouts.size >= 15, `${diff} diversity too low (${uniqLayouts.size}/20)`);
}

// 4. RNG parseSeed checks
assertEq(parseSeed('12345'), 12345, 'numeric seed');
assertEq(parseSeed('4294967295'), 0xFFFFFFFF, 'max uint32');
assert(parseSeed('999999999999') !== 999999999999, 'overflow hashed');
assert(mulberry32(7)() >= 0 && mulberry32(7)() < 1, 'mulberry32 range');

console.log(`ALL ${passed} BLOCK-ESCAPE TESTS PASSED`);
