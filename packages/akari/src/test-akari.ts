import {
  DIFFICULTIES,
  DIFF_ORDER,
  evaluateAkari,
  generateAkariPuzzle,
  getAkariHint,
  solveAkariCount,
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
  const trials = 16;

  for (let seed = 1; seed <= trials; seed++) {
    const t0 = performance.now();
    const p = generateAkariPuzzle(seed, diff);
    const dt = performance.now() - t0;
    totalMs += dt;
    if (dt > maxMs) maxMs = dt;

    assert(p.size === cfg.size, `${diff} size mismatch`);
    const ev = evaluateAkari(p, p.solution);
    assert(ev.solved, `${diff} seed ${seed}: solution does not solve board`);
    assert(ev.unlitCount === 0, `${diff} seed ${seed}: unlit cells in solution`);

    const p2 = generateAkariPuzzle(seed, diff);
    assert(JSON.stringify(p.walls) === JSON.stringify(p2.walls), `${diff} seed ${seed}: non-deterministic`);

    const cnt = solveAkariCount(p.size, p.walls, 2, 12000);
    if (cnt.count === 1 && !cnt.aborted) uniqueOk++;

    const empty = new Uint8Array(p.size * p.size);
    const hint = getAkariHint(p, empty);
    assert(hint !== null, `${diff} seed ${seed}: hint missing on empty board`);
  }

  console.log(
    `akari ${diff} (${cfg.size}x${cfg.size}): avg ${(totalMs / trials).toFixed(2)}ms, max ${maxMs.toFixed(2)}ms, unique ${uniqueOk}/${trials}`
  );
  assert(uniqueOk === trials, `${diff}: expected all ${trials} unique, got ${uniqueOk}`);
}

console.log(`ALL ${passed} AKARI TESTS PASSED`);
