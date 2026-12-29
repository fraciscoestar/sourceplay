import {
  DIFFICULTIES,
  DIFF_ORDER,
  evaluateTents,
  generateTentsPuzzle,
  getTentsHint,
  hasPerfectTreeTentMatching,
  solveTentsCount,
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
    const p = generateTentsPuzzle(seed, diff);
    const dt = performance.now() - t0;
    totalMs += dt;
    if (dt > maxMs) maxMs = dt;

    assert(p.size === cfg.size, `${diff} size mismatch`);
    const ev = evaluateTents(p, p.solution);
    assert(ev.solved, `${diff} seed ${seed}: solution failed evaluateTents`);
    assert(hasPerfectTreeTentMatching(p.size, p.trees, p.solution), `${diff} seed ${seed}: missing perfect matching`);

    const p2 = generateTentsPuzzle(seed, diff);
    assert(
      p.rowClues.join(',') === p2.rowClues.join(',') && p.colClues.join(',') === p2.colClues.join(','),
      `${diff} seed ${seed}: non-deterministic`
    );

    const cnt = solveTentsCount(p.size, p.trees, p.rowClues, p.colClues, 2, 15000);
    if (cnt.count === 1 && !cnt.aborted) uniqueOk++;

    const empty = new Uint8Array(p.size * p.size);
    const hint = getTentsHint(p, empty);
    assert(hint !== null, `${diff} seed ${seed}: hint missing`);
  }

  console.log(
    `tents ${diff} (${cfg.size}x${cfg.size}): avg ${(totalMs / trials).toFixed(2)}ms, max ${maxMs.toFixed(2)}ms, unique ${uniqueOk}/${trials}`
  );
  assert(uniqueOk === trials, `${diff}: expected all ${trials} unique, got ${uniqueOk}`);
}

console.log(`ALL ${passed} TENTS TESTS PASSED`);
