import { SIZE_ORDER, SIZES, buildPuzzle, solveLightsOut, toggleCell } from './lights-out-core';
import { parseSeed } from './rng';

function assert(condition: boolean, msg: string): void {
  if (!condition) throw new Error(`Assertion failed: ${msg}`);
}

function assertEq<T>(actual: T, expected: T, msg: string): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`Assertion failed: ${msg} (got ${a}, expected ${e})`);
}

function weight(vec: number[]): number {
  let s = 0;
  for (let i = 0; i < vec.length; i++) s += vec[i];
  return s;
}

// 1. toggleCell purity & boundaries
{
  const empty3 = new Array<number>(9).fill(0);
  const center = toggleCell(empty3, 3, 4);
  assertEq(empty3, new Array(9).fill(0), 'toggleCell must not mutate input');
  assertEq(center, [0, 1, 0, 1, 1, 1, 0, 1, 0], 'center toggle cross');
  const corner = toggleCell(empty3, 3, 0);
  assertEq(corner, [1, 1, 0, 1, 0, 0, 0, 0, 0], 'corner toggle');
  assertEq(toggleCell([0, 0, 0], 2, 0), [0, 0, 0], 'mismatched length ignored');
}

// 2. Basic solvable / invalid / unsolvable checks
assertEq(solveLightsOut(2, [0, 0, 0, 0]), [0, 0, 0, 0], 'empty 2x2 needs 0 clicks');
assert(solveLightsOut(2, [1, 0, 0]) === null, 'invalid length returns null');
assert(solveLightsOut(0, []) === null, 'zero size returns null');

// Known unsolvable single-corner states for N=4 (nullity 4) and N=5 (nullity 2)
// Wait: for N=4 and N=5 verify whether [1,0,...] is unsolvable or find one outside column space
{
  // For N=5, quiet pattern [0,1,1,1,0, 1,0,1,0,1, 1,1,0,1,1, 1,0,1,0,1, 0,1,1,1,0] is orthogonal to every button
  const quiet5 = [
    0, 1, 1, 1, 0,
    1, 0, 1, 0, 1,
    1, 1, 0, 1, 1,
    1, 0, 1, 0, 1,
    0, 1, 1, 1, 0,
  ];
  // Any board with odd dot product against quiet5 is unsolvable -> single cell at (0,1)
  const unsolv5 = new Array<number>(25).fill(0);
  unsolv5[1] = 1;
  assert(solveLightsOut(5, unsolv5) === null, '5x5 unsolvable board returns null');

  // For N=4, quiet pattern [0,1,1,1, 1,0,1,0, 1,1,0,0, 1,0,0,0] -> check dot product with index 1
  const unsolv4 = new Array<number>(16).fill(0);
  unsolv4[0] = 1;
  // Wait: verify at least one basis vector yields null on 4x4
  let foundUnsolv4 = false;
  for (let i = 0; i < 16; i++) {
    const test = new Array<number>(16).fill(0);
    test[i] = 1;
    if (solveLightsOut(4, test) === null) {
      foundUnsolv4 = true;
      break;
    }
  }
  assert(foundUnsolv4, '4x4 has unsolvable single-light state');
  void unsolv4;
  void quiet5;
}

// 3. Multi-seed verification: solvability, optimality <= initialClicks weight, optimalMoves >= 2, hint reduces by 1
for (const sz of SIZE_ORDER) {
  const N = SIZES[sz];
  for (let i = 0; i < 12; i++) {
    const seed = 1000 + i * 977;
    const puzzle = buildPuzzle(seed, sz);
    assertEq(puzzle.N, N, `${sz} size`);
    assert(puzzle.optimalMoves >= 2, `${sz} seed ${seed} optimalMoves (${puzzle.optimalMoves}) >= 2`);

    const optClicks = solveLightsOut(N, puzzle.initialState);
    assert(optClicks !== null, `${sz} seed ${seed} solvable`);
    assertEq(weight(optClicks!), puzzle.optimalMoves, `${sz} seed ${seed} optimalMoves matches solver`);

    // Optimality vs generation click vector
    const genWeight = weight(puzzle.initialClicks);
    assert(puzzle.optimalMoves <= genWeight, `${sz} seed ${seed} optimal <= genClicks`);

    // Applying optimal clicks turns off all lights
    let board = puzzle.initialState.slice();
    for (let idx = 0; idx < optClicks!.length; idx++) {
      if (optClicks![idx] === 1) {
        board = toggleCell(board, N, idx);
      }
    }
    assertEq(weight(board), 0, `${sz} seed ${seed} optimal solution clears board`);

    // Mid-game hint reduces optimal moves by exactly 1
    const firstHint = optClicks!.indexOf(1);
    const afterHint = toggleCell(puzzle.initialState, N, firstHint);
    const nextSol = solveLightsOut(N, afterHint);
    assert(nextSol !== null, `${sz} seed ${seed} solvable after hint`);
    assertEq(weight(nextSol!), puzzle.optimalMoves - 1, `${sz} seed ${seed} hint strictly reduces optimal moves by 1`);
  }

  // Determinism
  const p1 = buildPuzzle(54321, sz);
  const p2 = buildPuzzle(54321, sz);
  assertEq(p1.initialState, p2.initialState, `${sz} deterministic`);
}

// 4. rng.ts parseSeed
assertEq(parseSeed('777'), 777, 'numeric seed');
assertEq(parseSeed('4294967295'), 0xFFFFFFFF, 'max uint32');
assert(parseSeed('999999999999') !== 999999999999, 'overflow hashed');

console.log('ALL LIGHTS OUT TESTS PASSED');
