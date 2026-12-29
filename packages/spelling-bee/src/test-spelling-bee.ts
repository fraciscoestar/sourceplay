import {
  DIFF_ORDER,
  generateBeePuzzle,
  getBeeHint,
  getRankInfo,
  scoreWord,
  submitBeeWord,
} from './core';
import { ensureFullDictionary, popcount } from './dict';

let passed = 0;
function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
  passed++;
}

async function run(): Promise<void> {
  // 1. Scoring & ranks
  assert(scoreWord('CASA', false) === 1, '4-letter word scores 1');
  assert(scoreWord('CASAS', false) === 5, '5-letter word scores 5');
  assert(scoreWord('PALABRA', true) === 14, '7-letter pangram scores 7+7=14');
  assert(getRankInfo(0, 100).label === 'Principiante', '0% rank is Principiante');
  assert(getRankInfo(100, 100).label === 'Maestro', '100% rank is Maestro');

  // 2. Load full dictionary once so all 4 modes work
  await ensureFullDictionary();

  // 3. Seeded generation across all 4 difficulties
  for (const diff of DIFF_ORDER) {
    let totalMs = 0;
    let minWords = Infinity;
    let maxWords = 0;
    const seen = new Set<string>();

    for (let i = 0; i < 8; i++) {
      const seed = 3000 + i * 1777;
      const t0 = performance.now();
      const p = generateBeePuzzle(seed, diff);
      totalMs += performance.now() - t0;

      assert(popcount(p.mask) === 7, `${diff} seed ${seed}: 7 distinct letters`);
      assert(p.outer.length === 6 && !p.outer.includes(p.center), `${diff} seed ${seed}: 6 distinct outer letters`);
      assert(p.pangrams.size >= 1, `${diff} seed ${seed}: at least 1 pangram`);
      assert(p.validWords.size >= 10, `${diff} seed ${seed}: has >= 10 words (got ${p.validWords.size})`);
      assert(p.winTarget >= 1 && p.winTarget <= p.totalScore, `${diff} seed ${seed}: valid winTarget`);

      if (diff === 'experto') {
        assert(p.bonusWords.size === 0, `${diff} seed ${seed}: no bonusWords in full mode`);
      } else {
        assert(p.bonusWords.size > 0, `${diff} seed ${seed}: has bonusWords (got ${p.bonusWords.size})`);
        for (const bw of p.bonusWords.keys()) {
          assert(!p.validWords.has(bw), `${diff} seed ${seed}: bonus word ${bw} not in validWords`);
        }
      }

      if (p.validWords.size < minWords) minWords = p.validWords.size;
      if (p.validWords.size > maxWords) maxWords = p.validWords.size;

      if (i === 0) {
        const found = new Set<string>();
        assert(submitBeeWord(p, found, 'AB').status === 'too-short', `${diff}: rejects < 4 letters`);
        assert(submitBeeWord(p, found, 'ZZZZ').status === 'bad-letter', `${diff}: rejects foreign letters`);
        const missingCenterWord = p.outer[0].repeat(4);
        assert(submitBeeWord(p, found, missingCenterWord).status === 'missing-center', `${diff}: rejects missing center`);
        const fakeWord = p.center.repeat(4);
        if (!p.validWords.has(fakeWord) && !p.bonusWords.has(fakeWord)) {
          assert(submitBeeWord(p, found, fakeWord).status === 'invalid', `${diff}: rejects invalid word ${fakeWord}`);
        }
        const firstNorm = Array.from(p.validWords.keys())[0];
        const okRes = submitBeeWord(p, found, firstNorm);
        assert(okRes.status === 'ok' || okRes.status === 'pangram', `${diff}: accepts valid word`);
        found.add(firstNorm);
        assert(submitBeeWord(p, found, firstNorm).status === 'already-found', `${diff}: rejects duplicate`);

        if (diff !== 'experto') {
          const firstBonus = Array.from(p.bonusWords.keys())[0];
          const bonusRes = submitBeeWord(p, found, firstBonus);
          assert(
            (bonusRes.status === 'bonus' || bonusRes.status === 'bonus-pangram') &&
              bonusRes.isBonus === true &&
              (bonusRes.points ?? 0) >= 1,
            `${diff}: accepts bonus word ${firstBonus}`
          );
          found.add(firstBonus);
          assert(submitBeeWord(p, found, firstBonus).status === 'already-found', `${diff}: rejects duplicate bonus word`);
        }

        const h = getBeeHint(p, found);
        assert(h !== null && h.length >= 4 && h.prefix.length === 2, `${diff}: hint returns valid prefix`);
        assert(getBeeHint(p, new Set(p.validWords.keys())) === null, `${diff}: hints only cover core words`);
      }

      const p2 = generateBeePuzzle(seed, diff);
      assert(p.center === p2.center && p.mask === p2.mask, `${diff} seed ${seed}: deterministic`);
      seen.add(`${p.center}:${p.mask}`);
    }

    console.log(`spelling-bee ${diff}: avg ${(totalMs / 8).toFixed(1)}ms, words ${minWords}..${maxWords}, unique ${seen.size}/8`);
  }

  console.log(`ALL ${passed} SPELLING-BEE TESTS PASSED`);
}

run().catch((err) => {
  throw err;
});
