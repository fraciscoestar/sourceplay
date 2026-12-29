import {
  DIFF_ORDER,
  DIFFICULTIES,
  createInitialBoard,
  get2048Hint,
  hasAnyMove,
  slide2048,
  spawnDeterministicTile,
} from './core';

let passed = 0;
function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
  passed++;
}

// 1. Double-merge prevention: [2, 2, 2, 2] left -> [4, 4, 0, 0], score +8
const r1 = slide2048([2, 2, 2, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 4, 'left');
assert(r1.moved && r1.scoreGain === 8, 'double merge score failed');
assert(r1.nextGrid.slice(0, 4).join(',') === '4,4,0,0', 'double merge row failed');

// 2. [4, 4, 4, 0] right -> [0, 0, 4, 8]
const r2 = slide2048([4, 4, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 4, 'right');
assert(r2.nextGrid.slice(0, 4).join(',') === '0,0,4,8', 'right merge failed');

// 3. Stone blocker stops sliding & merging across it: [2, -1, 2, 0] left -> [2, -1, 2, 0]
const r3 = slide2048([2, -1, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 4, 'left');
assert(!r3.moved && r3.scoreGain === 0, 'stone blocker must prevent cross-stone merge');

// 4. Deterministic seed & stone count check
for (const diff of DIFF_ORDER) {
  const cfg = DIFFICULTIES[diff];
  const b1 = createInitialBoard(42, diff);
  const b2 = createInitialBoard(42, diff);
  assert(JSON.stringify(b1.grid) === JSON.stringify(b2.grid), `${diff} init not deterministic`);
  const stones = b1.grid.filter((v) => v === -1).length;
  assert(stones === cfg.stoneCount, `${diff} expected ${cfg.stoneCount} stone(s), got ${stones}`);
  assert(hasAnyMove(b1.grid, cfg.size), `${diff} init should have valid moves`);

  // Undo rollback determinism check
  const s1 = spawnDeterministicTile(b1.grid, 42, diff, b1.spawnStep);
  const s2 = spawnDeterministicTile(b1.grid, 42, diff, b1.spawnStep);
  assert(s1.spawnedIndex === s2.spawnedIndex && s1.spawnedValue === s2.spawnedValue, `${diff} spawn not deterministic`);

  const t0 = performance.now();
  const hint = get2048Hint(b1.grid, cfg.size, cfg.fourProb);
  const dt = performance.now() - t0;
  assert(hint !== null, `${diff} hint missing`);
  assert(slide2048(b1.grid, cfg.size, hint!).moved, `${diff} hint must be legal move`);
  console.log(`powers-2048 ${diff} (${cfg.size}x${cfg.size}): hint=${hint} in ${dt.toFixed(2)}ms`);
}

// 5. Game-over detection
const fullLocked = [2, 4, 2, 4, 8, 16, 8, 16, 2, 4, 2, 4, 8, 16, 8, -1];
assert(!hasAnyMove(fullLocked, 4), 'locked grid should report no moves');

console.log(`ALL ${passed} POWERS-2048 TESTS PASSED`);
