import {
  DIFFICULTIES,
  DIFF_ORDER,
  generateLadderPuzzle,
  getLadderHint,
  hammingDistance,
  validateLadderStep,
} from './core';
import { ensureFullDictionary, removeAccents } from './dict';

let passed = 0;
function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
  passed++;
}

async function run(): Promise<void> {
  const tLoad = performance.now();
  await ensureFullDictionary();
  console.log(`word-ladder full dict loaded in ${(performance.now() - tLoad).toFixed(1)}ms`);

  for (const diff of DIFF_ORDER) {
    const cfg = DIFFICULTIES[diff];
    let totalMs = 0;
    let maxMs = 0;
    const trials = 12;

    for (let seed = 1; seed <= trials; seed++) {
      const t0 = performance.now();
      const p = generateLadderPuzzle(seed, diff);
      const dt = performance.now() - t0;
      totalMs += dt;
      if (dt > maxMs) maxMs = dt;

      assert(p.length === cfg.length, `${diff} seed ${seed}: length mismatch`);
      assert(p.par >= cfg.minPar && p.par <= cfg.maxPar, `${diff} seed ${seed}: par ${p.par} outside [${cfg.minPar},${cfg.maxPar}]`);
      assert(p.optimalPath.length === p.par + 1, `${diff} seed ${seed}: path len mismatch`);

      // Verify every step in optimalPath has Hamming distance 1
      for (let i = 1; i < p.optimalPath.length; i++) {
        const a = removeAccents(p.optimalPath[i - 1]);
        const b = removeAccents(p.optimalPath[i]);
        assert(hammingDistance(a, b) === 1, `${diff} seed ${seed}: invalid step ${a} -> ${b}`);
      }

      // Verify step validation accepts the optimal next rung
      const check = validateLadderStep(p.startNorm, p.optimalPath[1], new Set([p.startNorm]), p.length);
      assert(check.ok, `${diff} seed ${seed}: valid step rejected (${check.error})`);

      // Verify determinism
      const p2 = generateLadderPuzzle(seed, diff);
      assert(p.startNorm === p2.startNorm && p.targetNorm === p2.targetNorm, `${diff} seed ${seed}: non-deterministic`);

      // Verify hint
      const hint = getLadderHint(p, p.startNorm, 1);
      assert(hint.type === 'step' && hint.pos !== undefined && hint.pos >= 0, `${diff} seed ${seed}: bad hint`);
    }

    console.log(
      `word-ladder ${diff} (${cfg.length}L, par ${cfg.minPar}-${cfg.maxPar}): avg ${(totalMs / trials).toFixed(2)}ms, max ${maxMs.toFixed(2)}ms`
    );
  }

  console.log(`ALL ${passed} WORD-LADDER TESTS PASSED`);
}

run().catch((err) => {
  console.error(err);
  throw err;
});
