import {
  buildPuzzle,
  checkVictory,
  computeClues,
  computeLineClues,
  countMismatchedLines,
  getLineCompletedClues,
  shouldAutofillLine,
  SIZES,
  SizeKey,
  solveByLineLogic,
} from './nonogram-core';
import { parseSeed, mulberry32 } from './rng';

function assert(cond: boolean, msg: string): void {
  if (!cond) {
    throw new Error(`Assertion failed: ${msg}`);
  }
}

function assertEq<T>(actual: T, expected: T, msg: string): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    throw new Error(`Assertion failed: ${msg} (got ${a}, expected ${e})`);
  }
}

function countSegments(line: number[]): number {
  let segs = 0;
  let inSeg = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === 1 && !inSeg) {
      segs++;
      inSeg = true;
    } else if (line[i] !== 1) {
      inSeg = false;
    }
  }
  return segs;
}

// 1. computeLineClues
assertEq(computeLineClues([0, 0, 0, 0, 0]), [0], 'all zeros -> [0]');
assertEq(computeLineClues([2, 2, 0, 2]), [0], 'crosses/zeros -> [0]');
assertEq(computeLineClues([1, 1, 0, 1]), [2, 1], 'mixed runs');
assertEq(computeLineClues([1, 1, 1, 1, 1]), [5], 'full line');
assertEq(computeLineClues([0, 1, 2, 1, 1, 0, 1]), [1, 2, 1], 'runs separated by cross and zero');

// 2. solveByLineLogic
{
  // Simple unambiguous 5x5 cross/plus
  const grid = [
    0, 0, 1, 0, 0,
    0, 0, 1, 0, 0,
    1, 1, 1, 1, 1,
    0, 0, 1, 0, 0,
    0, 0, 1, 0, 0,
  ];
  const { rowClues, colClues } = computeClues(grid, 5, 5);
  assertEq(solveByLineLogic(rowClues, colClues, 5, 5), grid, 'plus 5x5 solved uniquely');

  // Ambiguous 2x2 diagonal
  const diag = [1, 0, 0, 1];
  const diagClues = computeClues(diag, 2, 2);
  assert(solveByLineLogic(diagClues.rowClues, diagClues.colClues, 2, 2) === null, '2x2 diagonal ambiguous');

  // Contradictory clues
  assert(solveByLineLogic([[3], [0]], [[1], [1]], 2, 2) === null, 'contradiction returns null');
}

// 3. checkVictory accepts alternate clue-consistent solutions
{
  const rowClues = [[1], [1]];
  const colClues = [[1], [1]];
  assert(checkVictory([1, 0, 0, 1], rowClues, colClues, 2, 2), 'diagonal A wins');
  assert(checkVictory([0, 1, 1, 0], rowClues, colClues, 2, 2), 'diagonal B also wins');
  assert(!checkVictory([1, 1, 0, 0], rowClues, colClues, 2, 2), 'invalid board fails');
  assertEq(countMismatchedLines([1, 1, 0, 0], rowClues, colClues, 2, 2), 2, '2 mismatched rows');
  // Crosses (2) treated as empty (0)
  assert(checkVictory([1, 2, 2, 1], rowClues, colClues, 2, 2), 'crosses treated as empty');
}

// 4. getLineCompletedClues edge cases
assertEq(getLineCompletedClues([0, 0, 0], [0]), [false], '[0] incomplete if empty cells remain');
assertEq(getLineCompletedClues([2, 0, 2], [0]), [false], '[0] incomplete if one cell empty');
assertEq(getLineCompletedClues([2, 2, 2], [0]), [true], '[0] complete when all crossed');
assertEq(getLineCompletedClues([2, 1, 2], [0]), [false], '[0] incomplete when filled exists');
assertEq(getLineCompletedClues([1, 1, 0, 1, 1], [2]), [false], 'excess filled [1,1,0,1,1] vs [2]');
assertEq(getLineCompletedClues([0, 1, 1, 0, 0], [2]), [true], 'exact run [0,1,1,0,0] vs [2]');
assertEq(getLineCompletedClues([1, 1, 2, 0, 0], [2, 1]), [true, false], 'left-bounded prefix match');
assertEq(getLineCompletedClues([0, 0, 2, 1, 0], [2, 1]), [false, false], 'unbounded right run');
assertEq(getLineCompletedClues([0, 0, 2, 1, 2], [2, 1]), [false, true], 'right-bounded suffix match');
assertEq(getLineCompletedClues([1, 2, 0, 2, 1], [1, 1]), [true, true], 'both ends bounded');
assertEq(getLineCompletedClues([0, 1, 2, 0, 0], [1, 1]), [false, false], 'unbounded left cell before run');
assertEq(getLineCompletedClues([1, 2, 0], [1, 1]), [true, false], 'leftIdx/rightIdx non-overlap');
assertEq(getLineCompletedClues([2, 1, 2], [1, 1]), [true, false], 'single run matches at most one clue');

// 5. shouldAutofillLine
assert(!shouldAutofillLine([0, 0, 0], [0]), 'never autofill [0]');
assert(!shouldAutofillLine([2, 2, 2], [0]), 'never autofill complete [0]');
assert(!shouldAutofillLine([1, 1, 0, 0], [2, 1]), 'incomplete line does not autofill');
assert(!shouldAutofillLine([1, 1, 0, 1, 1], [2]), 'excess run does not autofill');
assert(shouldAutofillLine([1, 1, 0, 1, 0], [2, 1]), 'matching runs with empty cell autofill');
assert(!shouldAutofillLine([1, 1, 2, 1, 2], [2, 1]), 'no empty cells -> false');

// 6. buildPuzzle across difficulties: uniqueness, maxSegments, determinism, speed
const counts: Array<[SizeKey, number, number]> = [
  ['facil', 50, 3],
  ['medio', 30, 4],
  ['dificil', 20, 4],
  ['experto', 15, 4],
];

for (const [sizeKey, numSeeds, maxSeg] of counts) {
  const { rows, cols } = SIZES[sizeKey];
  let maxMs = 0;
  let totalMs = 0;
  for (let i = 0; i < numSeeds; i++) {
    const seed = 1000 + i * 7919;
    const t0 = performance.now();
    const p = buildPuzzle(seed, sizeKey);
    const dt = performance.now() - t0;
    totalMs += dt;
    if (dt > maxMs) maxMs = dt;

    assertEq(p.rows, rows, `${sizeKey} seed ${seed} rows`);
    assertEq(p.cols, cols, `${sizeKey} seed ${seed} cols`);
    assertEq(p.solution.length, rows * cols, `${sizeKey} seed ${seed} length`);

    const filled = p.solution.filter((v) => v === 1).length;
    assert(filled > 0 && filled < rows * cols, `${sizeKey} seed ${seed} non-trivial fill (${filled})`);

    // Verify clues match solution
    const recomputed = computeClues(p.solution, rows, cols);
    assertEq(p.rowClues, recomputed.rowClues, `${sizeKey} seed ${seed} rowClues`);
    assertEq(p.colClues, recomputed.colClues, `${sizeKey} seed ${seed} colClues`);

    // Verify maxSegments on BOTH rows and columns
    for (let r = 0; r < rows; r++) {
      const segs = countSegments(p.solution.slice(r * cols, r * cols + cols));
      assert(segs <= maxSeg, `${sizeKey} seed ${seed} row ${r} has ${segs} > ${maxSeg} segments`);
    }
    for (let c = 0; c < cols; c++) {
      const col = Array.from({ length: rows }, (_, r) => p.solution[r * cols + c]);
      const segs = countSegments(col);
      assert(segs <= maxSeg, `${sizeKey} seed ${seed} col ${c} has ${segs} > ${maxSeg} segments`);
    }

    // Verify uniquely line-solvable
    const solved = solveByLineLogic(p.rowClues, p.colClues, rows, cols);
    assert(solved !== null, `${sizeKey} seed ${seed} must be uniquely line-solvable`);
    assertEq(solved, p.solution, `${sizeKey} seed ${seed} solved grid matches solution`);
  }

  // Determinism check
  const a = buildPuzzle(424242, sizeKey);
  const b = buildPuzzle(424242, sizeKey);
  assertEq(a.solution, b.solution, `${sizeKey} determinism`);

  const avgMs = totalMs / numSeeds;
  console.log(`nonogram ${sizeKey} (${rows}x${cols}, ${numSeeds} seeds): avg ${avgMs.toFixed(1)}ms, max ${maxMs.toFixed(1)}ms`);
  if (sizeKey === 'experto') {
    assert(avgMs < 50, `experto avg ${avgMs.toFixed(1)}ms >= 50ms`);
  }
}

// 7. rng.ts parseSeed checks
assertEq(parseSeed('12345'), 12345, 'small numeric seed parses directly');
assertEq(parseSeed('0'), 0, 'zero seed');
assertEq(parseSeed('4294967295'), 0xFFFFFFFF, 'max uint32 parses directly');
assert(parseSeed('4294967296') !== 4294967296, 'overflow uint32 hashes');
assert(parseSeed('99999999999999') !== 99999999999999, 'long numeric hashes');
assertEq(parseSeed('hola'), parseSeed('hola'), 'string seed deterministic');
assert(mulberry32(parseSeed('test'))() >= 0 && mulberry32(parseSeed('test'))() < 1, 'mulberry32 range');

console.log('ALL NONOGRAM TESTS PASSED');
