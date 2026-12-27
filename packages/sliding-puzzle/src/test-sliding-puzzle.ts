import {
  SIZES,
  SIZE_ORDER,
  generatePuzzle,
  getMovableTiles,
  isSolved,
  isSolvable,
  slideTile,
} from './sliding-puzzle-core';
import { mulberry32, parseSeed } from './rng';

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
}

function assertEq<T>(actual: T, expected: T, msg: string): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`Assertion failed: ${msg} (got ${a}, expected ${e})`);
}

// 1. isSolvable truth table
assert(isSolvable([1, 2, 3, 4, 5, 6, 7, 8, 0], 3, 3), '3x3 solved');
assert(!isSolvable([1, 2, 3, 4, 5, 6, 8, 7, 0], 3, 3), '3x3 swapped 7/8 unsolvable');
assert(isSolvable([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 0], 4, 4), '4x4 solved');
assert(!isSolvable([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 15, 14, 0], 4, 4), '4x4 swapped 14/15 unsolvable');
assert(isSolvable([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 0, 13, 14, 15, 12], 4, 4), '4x4 one vertical slide solvable');
assert(!isSolvable([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 0, 13, 15, 14, 12], 4, 4), '4x4 odd+even unsolvable');
// 6x5 even width
const solved6x5 = Array.from({ length: 30 }, (_, i) => (i === 29 ? 0 : i + 1));
assert(isSolvable(solved6x5, 5, 6), '6x5 solved');
const swap6x5 = solved6x5.slice();
swap6x5[27] = 29;
swap6x5[28] = 28;
assert(!isSolvable(swap6x5, 5, 6), '6x5 single swap unsolvable');
// Invalid permutations
assert(!isSolvable([1, 1, 2, 0], 2, 2), 'duplicate tile rejected');
assert(!isSolvable([1, 2, 3], 2, 2), 'wrong length rejected');

// 2. generatePuzzle: solvable, never pre-solved, uniform blank parity distribution
for (const key of SIZE_ORDER) {
  const { rows, cols } = SIZES[key];
  let evenBlank = 0;
  let oddBlank = 0;
  for (let i = 0; i < 60; i++) {
    const rng = mulberry32(100 + i * 31);
    const { board, emptyIndex } = generatePuzzle(rows, cols, rng);
    assertEq(board.length, rows * cols, `${key} length`);
    assertEq(board[emptyIndex], 0, `${key} emptyIndex matches 0`);
    assert(isSolvable(board, rows, cols), `${key} seed ${i} solvable`);
    assert(!isSolved(board), `${key} seed ${i} not pre-solved`);

    const r = Math.floor(emptyIndex / cols);
    const c = emptyIndex % cols;
    if ((r + c) % 2 === 0) evenBlank++;
    else oddBlank++;
  }
  assert(evenBlank > 5 && oddBlank > 5, `${key} blank spans both parities (${evenBlank}/${oddBlank})`);
  // Determinism
  const a = generatePuzzle(rows, cols, mulberry32(99999));
  const b = generatePuzzle(rows, cols, mulberry32(99999));
  assertEq(a.board, b.board, `${key} deterministic`);
}

// 3. slideTile: single-tile, multi-tile row & column, invalid moves
{
  const b = [
    1, 2, 3,
    4, 5, 6,
    7, 8, 0,
  ];
  // Multi-tile horizontal slide: click tile 7 (idx 6) -> slides 8 and 7 right
  const h = slideTile(b, 3, 3, 6);
  assert(h !== null, 'row multi-slide valid');
  assertEq(h!.nextBoard, [1, 2, 3, 4, 5, 6, 0, 7, 8], 'row multi-slide result');
  assertEq(h!.movedCount, 2, 'row multi-slide count');
  assertEq(h!.emptyIndex, 6, 'row multi-slide emptyIndex');
  assert(isSolvable(h!.nextBoard, 3, 3), 'row multi-slide stays solvable');

  // Multi-tile vertical slide: click tile 3 (idx 2) -> slides 6 and 3 down
  const v = slideTile(b, 3, 3, 2);
  assert(v !== null, 'col multi-slide valid');
  assertEq(v!.nextBoard, [1, 2, 0, 4, 5, 3, 7, 8, 6], 'col multi-slide result');
  assertEq(v!.movedCount, 2, 'col multi-slide count');
  assertEq(v!.emptyIndex, 2, 'col multi-slide emptyIndex');

  // Diagonal / empty / out-of-bounds rejected
  assert(slideTile(b, 3, 3, 0) === null, 'diagonal rejected');
  assert(slideTile(b, 3, 3, 8) === null, 'empty tile rejected');
  assert(slideTile(b, 3, 3, -1) === null, 'negative index rejected');
  assert(slideTile(b, 3, 3, 9) === null, 'oob index rejected');

  // Single-tile slide back and forth
  const s1 = slideTile(b, 3, 3, 7);
  assertEq(s1!.movedCount, 1, 'single slide count');
  assert(!isSolved(s1!.nextBoard), 'moved board not solved');
  const s2 = slideTile(s1!.nextBoard, 3, 3, 8);
  assert(isSolved(s2!.nextBoard), 'slide back solves board');
}

// 4. getMovableTiles
assertEq(getMovableTiles(4, 3, 3).sort((a, b) => a - b), [1, 3, 5, 7], 'center movable tiles');
assertEq(getMovableTiles(0, 3, 3).sort((a, b) => a - b), [1, 3], 'corner movable tiles');

// 5. rng.ts parseSeed
assertEq(parseSeed('42'), 42, 'numeric seed');
assertEq(parseSeed('4294967295'), 0xFFFFFFFF, 'max uint32');
assert(parseSeed('999999999999') !== 999999999999, 'overflow hashed');

console.log('ALL SLIDING PUZZLE TESTS PASSED');
