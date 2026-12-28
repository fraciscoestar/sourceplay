import {
  DIFFICULTIES,
  DIFF_ORDER,
  applyMove,
  applyStep,
  buildPuzzleDefinition,
  generatePuzzle,
  getOptimalHint,
  getPieceReachableMap,
  getPieceReachablePath,
  isSolved,
  posToRowCol,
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

// Verify each consecutive pair in pathPositions is a single 1-cell orthogonal step
function assertValidStepPath(
  puzzle: ReturnType<typeof buildPuzzleDefinition>,
  positions: number[],
  pieceIndex: number,
  pathPositions: number[],
  label: string
): void {
  assert(pathPositions.length >= 2, `${label}: path length >= 2`);
  assertEq(pathPositions[0], positions[pieceIndex], `${label}: path starts at piece pos`);
  let sim = positions.slice();
  for (let i = 1; i < pathPositions.length; i++) {
    const prev = posToRowCol(puzzle, pathPositions[i - 1]);
    const next = posToRowCol(puzzle, pathPositions[i]);
    const dx = next.c - prev.c;
    const dy = next.r - prev.r;
    assertEq(Math.abs(dx) + Math.abs(dy), 1, `${label}: step ${i} is 1 orthogonal cell`);
    const stepped = applyStep(puzzle, sim, pieceIndex, dx, dy);
    assert(stepped !== null && stepped[pieceIndex] === pathPositions[i], `${label}: step ${i} is legal`);
    sim = stepped!;
  }
}

// 1. Hand-built 4x4 tests: around-the-corner 1-move for ball, wall blocking, pocket exclusivity
{
  // Ball at LEFT_POCKET (16), single wall blocking (row 1, col 2) = cell 6 -> ball goes around via row 0 or 2 in 1 MOVE!
  const aroundWall = buildPuzzleDefinition('facil', 4, 4, 1, [6], ['ball'], [16], 0);
  const res = solvePuzzle(aroundWall, aroundWall.initialPositions);
  assert(res !== null && res.optimalMoves === 1, `ball navigates around wall in 1 move (got ${res?.optimalMoves})`);
  assertValidStepPath(aroundWall, aroundWall.initialPositions, 0, res!.firstMove!.pathPositions, 'ball around wall');
  const won = applyMove(aroundWall, aroundWall.initialPositions, 0, aroundWall.rightPocketIdx);
  assert(won !== null && isSolved(aroundWall, won), 'single continuous move reaches RIGHT_POCKET');

  // Cannot teleport through a disconnected full wall column
  const blockedCol = buildPuzzleDefinition('facil', 4, 4, 1, [2, 6, 10, 14], ['ball'], [16], 0);
  assert(solvePuzzle(blockedCol, blockedCol.initialPositions) === null, 'full wall column is unsolvable');
  assert(applyMove(blockedCol, blockedCol.initialPositions, 0, blockedCol.rightPocketIdx) === null, 'cannot jump across wall');

  // Yellow block cannot enter left or right pocket
  const blockNearDoor = buildPuzzleDefinition('facil', 4, 4, 1, [], ['ball', 'sq1'], [16, 4], 0);
  const sqReach = getPieceReachableMap(blockNearDoor, blockNearDoor.initialPositions, 1);
  assert(!sqReach.has(blockNearDoor.leftPocketIdx), 'yellow block cannot reach LEFT_POCKET');
  assert(!sqReach.has(blockNearDoor.rightPocketIdx), 'yellow block cannot reach RIGHT_POCKET');
  assert(applyMove(blockNearDoor, blockNearDoor.initialPositions, 1, blockNearDoor.leftPocketIdx) === null, 'applyMove rejects pocket');
}

// 2. L-tromino moving horizontally AND vertically in a single continuous move
{
  const lFree = buildPuzzleDefinition('medio', 4, 5, 2, [], ['ball', 'L0'], [20, 0], 0);
  // Move L0 from (0,0) right to (0,2) then down to (3,2) = pos 14
  const target = 3 * 4 + 2;
  const path = getPieceReachablePath(lFree, lFree.initialPositions, 1, target);
  assert(path !== null && path.length === 6, `L0 reaches (3,2) in 5 1-cell steps (got ${path?.length})`);
  assertValidStepPath(lFree, lFree.initialPositions, 1, path!, 'L0 continuous corner move');
  const moved = applyMove(lFree, lFree.initialPositions, 1, target);
  assert(moved !== null && moved[1] === target, 'applyMove places L0 at (3,2) in 1 move');

  // Multi-move L-tromino clearance + hint strictly decreases optimal moves by 1
  const lPuzzle = buildPuzzleDefinition(
    'medio',
    4,
    5,
    2,
    [],
    ['ball', 'L1', 'sq1', 'sq1'],
    [20, 6, 8, 12],
    0
  );
  const res = solvePuzzle(lPuzzle, lPuzzle.initialPositions);
  assert(res !== null && res.optimalMoves >= 1, `L-tromino puzzle solvable (got ${res?.optimalMoves})`);
  let cur = lPuzzle.initialPositions.slice();
  for (const mv of res!.path) {
    assertValidStepPath(lPuzzle, cur, mv.pieceIndex, mv.pathPositions, 'L-puzzle replay');
    const next = applyMove(lPuzzle, cur, mv.pieceIndex, mv.targetPos);
    assert(next !== null, 'L-puzzle applyMove legal');
    cur = next!;
  }
  assert(isSolved(lPuzzle, cur), 'L-puzzle replay wins');
}

// 3. Benchmark & verify 20 seeds per difficulty under continuous-move metric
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
    assert(p.walls.length >= cfg.minWalls && p.walls.length <= cfg.maxWalls, `${diff} seed ${seed} walls`);

    const solved = solvePuzzle(p, p.initialPositions, 120000);
    assert(solved !== null, `${diff} seed ${seed} solvable`);
    assertEq(solved!.optimalMoves, p.optimalMoves, `${diff} seed ${seed} optimalMoves exact`);

    let cur = p.initialPositions.slice();
    for (const mv of solved!.path) {
      assertValidStepPath(p, cur, mv.pieceIndex, mv.pathPositions, `${diff} seed ${seed}`);
      const next = applyMove(p, cur, mv.pieceIndex, mv.targetPos);
      assert(next !== null, `${diff} seed ${seed} applyMove legal`);
      cur = next!;
    }
    assert(isSolved(p, cur), `${diff} seed ${seed} replay wins`);

    if (i === 0) {
      const hint = getOptimalHint(p, p.initialPositions, 120000);
      assert(hint !== null, `${diff} hint exists`);
      const afterHint = applyMove(p, p.initialPositions, hint!.pieceIndex, hint!.targetPos)!;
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
