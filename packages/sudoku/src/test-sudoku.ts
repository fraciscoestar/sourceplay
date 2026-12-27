import { boxOf, buildPuzzle, countSolutions, DIFFICULTIES, DIFFICULTY_ORDER } from './sudoku-core';
import { hashSeed, mulberry32, parseSeed } from './rng';

let passed = 0;

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
  passed++;
}

function assertEq<T>(actual: T, expected: T, msg: string): void {
  if (actual !== expected) {
    throw new Error(`ASSERTION FAILED: ${msg} (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`);
  }
  passed++;
}

function isValidSolution(grid: number[]): boolean {
  if (grid.length !== 81) return false;
  const rows = new Array<number>(9).fill(0);
  const cols = new Array<number>(9).fill(0);
  const boxes = new Array<number>(9).fill(0);
  for (let i = 0; i < 81; i++) {
    const v = grid[i];
    if (v < 1 || v > 9) return false;
    const r = Math.floor(i / 9);
    const c = i % 9;
    const b = boxOf(r, c);
    const bit = 1 << (v - 1);
    if ((rows[r] | cols[c] | boxes[b]) & bit) return false;
    rows[r] |= bit;
    cols[c] |= bit;
    boxes[b] |= bit;
  }
  return true;
}

// 1. countSolutions invalid-grid regression tests
const { solved, puzzle } = buildPuzzle(1001, 'medio');
assert(isValidSolution(solved), 'solved board valid');
assertEq(countSolutions(solved, 2), 1, 'valid solved grid has 1 solution');
assertEq(countSolutions(puzzle, 2), 1, 'generated puzzle has unique solution');

const dupFull = solved.slice();
dupFull[0] = dupFull[1];
assertEq(countSolutions(dupFull, 2), 0, 'duplicate full grid returns 0 solutions');

const sparseInvalid = new Array<number>(81).fill(0);
sparseInvalid[0] = 1;
sparseInvalid[1] = 1;
const t0 = performance.now();
assertEq(countSolutions(sparseInvalid, 2), 0, 'sparse duplicate grid returns 0 immediately');
assert(performance.now() - t0 < 50, 'sparse duplicate grid does not hang');

// Multiple solutions detection on empty grid
assertEq(countSolutions(new Array<number>(81).fill(0), 2), 2, 'empty grid capped at limit=2');

// 2. Generation across all 4 difficulties x 15 seeds
for (const diff of DIFFICULTY_ORDER) {
  const target = DIFFICULTIES[diff].clues;
  for (let s = 1; s <= 15; s++) {
    const res = buildPuzzle(s * 97, diff);
    assert(isValidSolution(res.solved), `${diff} seed ${s} valid solved`);
    assertEq(countSolutions(res.puzzle, 2), 1, `${diff} seed ${s} unique puzzle`);
    const clues = res.puzzle.filter((v) => v !== 0).length;
    for (let i = 0; i < 81; i++) {
      if (res.puzzle[i] !== 0) {
        assertEq(res.puzzle[i], res.solved[i], `${diff} seed ${s} clue matches solution`);
      }
    }
    if (diff !== 'experto') {
      assertEq(clues, target, `${diff} seed ${s} hits exact clue count`);
    } else {
      assert(clues >= 17 && clues <= 26, `experto seed ${s} reasonable clue count (${clues})`);
    }
  }
}

// 3. Determinism
const a = buildPuzzle(424242, 'dificil');
const b = buildPuzzle(424242, 'dificil');
assertEq(a.puzzle.join(','), b.puzzle.join(','), 'buildPuzzle deterministic');

// 4. RNG parseSeed overflow safety
assertEq(parseSeed('12345'), 12345, 'parseSeed normal uint32');
assert(
  parseSeed('999999999999999999999') !== parseSeed('999999999999999999998'),
  'parseSeed hashes huge numeric strings without collision'
);
assertEq(parseSeed('abc'), hashSeed('abc'), 'parseSeed hashes text');
const r = mulberry32(99)();
assert(r >= 0 && r < 1, 'mulberry32 range');

console.log(`ALL ${passed} SUDOKU TESTS PASSED`);
