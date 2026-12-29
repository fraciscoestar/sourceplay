import {
  DIFFICULTIES,
  DIFF_ORDER,
  evaluateNumberSums,
  generateNumberSumsPuzzle,
  getNumberSumsHint,
  solveNumberSumsCount,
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
    const p = generateNumberSumsPuzzle(seed, diff);
    const dt = performance.now() - t0;
    totalMs += dt;
    if (dt > maxMs) maxMs = dt;

    assert(p.size === cfg.size, `${diff} size mismatch`);
    const solBoard = Array.from(p.solution, (v) => (v === 1 ? 1 : 2));
    const ev = evaluateNumberSums(p, solBoard);
    assert(ev.solved, `${diff} seed ${seed}: solution does not solve board`);

    if (cfg.hasRegions) {
      assert(p.regions !== null && p.regionTargets !== null, `${diff} seed ${seed}: missing regions`);
      const counts = new Array<number>(p.regionTargets!.length).fill(0);
      for (const r of p.regions!) counts[r]++;
      for (const c of counts) assert(c <= 8, `${diff} seed ${seed}: region size ${c} > 8`);
    }

    const p2 = generateNumberSumsPuzzle(seed, diff);
    assert(JSON.stringify(p.digits) === JSON.stringify(p2.digits), `${diff} seed ${seed}: non-deterministic`);

    const cnt = solveNumberSumsCount(p, 2, 6000);
    if (cnt.count === 1 && !cnt.aborted) uniqueOk++;

    const empty = new Uint8Array(p.size * p.size);
    const hint = getNumberSumsHint(p, empty);
    assert(hint !== null, `${diff} seed ${seed}: hint missing`);
  }

  console.log(
    `number-sums ${diff} (${cfg.size}x${cfg.size}): avg ${(totalMs / trials).toFixed(2)}ms, max ${maxMs.toFixed(2)}ms, unique ${uniqueOk}/${trials}`
  );
  assert(uniqueOk === trials, `${diff}: expected all ${trials} unique, got ${uniqueOk}`);
}

console.log(`ALL ${passed} NUMBER-SUMS TESTS PASSED`);
