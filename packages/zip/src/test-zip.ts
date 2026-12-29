import {
  DIFFICULTIES,
  DIFF_ORDER,
  generateZipPuzzle,
  getZipHint,
  isZipSolved,
  solveZipCount,
} from './core';

let passed = 0;
function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
  passed++;
}

for (const diff of DIFF_ORDER) {
  const cfg = DIFFICULTIES[diff];
  let totalMs = 0;
  let maxMs = 0;
  let uniqueOk = 0;
  const trials = 12;

  for (let seed = 1; seed <= trials; seed++) {
    const t0 = performance.now();
    const p = generateZipPuzzle(seed, diff);
    const dt = performance.now() - t0;
    totalMs += dt;
    if (dt > maxMs) maxMs = dt;

    assert(p.size === cfg.size, `${diff} size mismatch`);
    assert(isZipSolved(p, p.solution), `${diff} seed ${seed}: solution does not solve board`);

    const p2 = generateZipPuzzle(seed, diff);
    assert(JSON.stringify(p.solution) === JSON.stringify(p2.solution), `${diff} seed ${seed}: non-deterministic`);

    const cnt = solveZipCount(p.size, p.checkpoints, p.checkpointCells, p.walls, 2, 25000);
    if (cnt.count === 1 && !cnt.aborted) uniqueOk++;

    const hint = getZipHint(p, [p.checkpointCells[0]]);
    assert(hint !== null && hint.type === 'next' && hint.cellIdx === p.solution[1], `${diff} seed ${seed}: wrong next hint`);

    const badHint = getZipHint(p, [p.checkpointCells[0], (p.solution[1] + 1) % (p.size * p.size)]);
    assert(badHint !== null && badHint.type === 'rewind', `${diff} seed ${seed}: missing rewind hint`);
  }

  console.log(
    `zip ${diff} (${cfg.size}x${cfg.size}): avg ${(totalMs / trials).toFixed(2)}ms, max ${maxMs.toFixed(2)}ms, unique ${uniqueOk}/${trials}`
  );
  assert(uniqueOk === trials, `${diff}: expected all ${trials} unique, got ${uniqueOk}`);
}

console.log(`ALL ${passed} ZIP TESTS PASSED`);
