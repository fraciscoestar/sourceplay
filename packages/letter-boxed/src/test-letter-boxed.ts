import {
  DIFFICULTIES,
  DIFF_ORDER,
  buildNodePositions,
  generateLetterBoxedPuzzle,
  getLetterBoxedHint,
  validateLetterBoxedWord,
} from './core';
import {
  VOWEL_MASK,
  canSpellNormInBox,
  ensureFullDictionary,
  extractBoxWords,
  letterBit,
  maskOf,
  popcount,
} from './dict';

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
}

async function runTests(): Promise<void> {
  const timings: Record<string, number[]> = {};
  const sampleAccentedChecked = { count: 0 };

  for (const diff of DIFF_ORDER) {
    timings[diff] = [];
    const cfg = DIFFICULTIES[diff];

    for (let seed = 1; seed <= 20; seed++) {
      const t0 = performance.now();
      const p = generateLetterBoxedPuzzle(seed, diff);
      const dt = performance.now() - t0;
      timings[diff].push(dt);

      // 1. Determinism check
      const p2 = generateLetterBoxedPuzzle(seed, diff);
      assert(
        JSON.stringify(p.sides) === JSON.stringify(p2.sides) &&
          p.sampleSolutionNorm[0] === p2.sampleSolutionNorm[0] &&
          p.sampleSolutionNorm[1] === p2.sampleSolutionNorm[1],
        `${diff} seed ${seed}: non-deterministic generation`
      );

      // 2. 12 distinct letters, 3 per side
      assert(p.sides.length === 4, `${diff} seed ${seed}: expected 4 sides`);
      const seen = new Set<string>();
      for (let s = 0; s < 4; s++) {
        assert(p.sides[s].length === 3, `${diff} seed ${seed}: side ${s} length != 3`);
        for (const ch of p.sides[s]) {
          assert(!seen.has(ch), `${diff} seed ${seed}: duplicate letter ${ch}`);
          assert(letterBit(ch.charCodeAt(0)) >= 0, `${diff} seed ${seed}: invalid letter ${ch}`);
          seen.add(ch);
        }
      }
      assert(seen.size === 12, `${diff} seed ${seed}: expected 12 distinct letters`);
      assert(popcount(p.boxMask) === 12, `${diff} seed ${seed}: boxMask popcount != 12`);

      // Node geometry sanity (12 nodes in 0..100 box)
      const nodes = buildNodePositions(p.sides);
      assert(nodes.length === 12, `${diff} seed ${seed}: expected 12 node positions`);

      // 3. Vowel threshold
      const vowels = popcount(p.boxMask & VOWEL_MASK);
      assert(
        vowels === p.vowelCount && vowels >= cfg.minVowels,
        `${diff} seed ${seed}: vowels=${vowels} < ${cfg.minVowels}`
      );
      if (diff === 'facil') {
        assert(vowels >= 4, `facil seed ${seed}: expected >= 4 vowels, got ${vowels}`);
      } else if (diff === 'medio') {
        assert(vowels >= 3, `medio seed ${seed}: expected >= 3 vowels, got ${vowels}`);
      }

      // 4. Sample 2-word solution validity
      const [w1, w2] = p.sampleSolutionNorm;
      const [w1Disp, w2Disp] = p.sampleSolution;
      assert(w1.length >= 4 && w2.length >= 4, `${diff} seed ${seed}: solution word < 4 chars`);
      assert(w1 !== w2, `${diff} seed ${seed}: duplicate words in solution`);
      assert(
        w1[w1.length - 1] === w2[0],
        `${diff} seed ${seed}: last(W1)='${w1[w1.length - 1]}' !== first(W2)='${w2[0]}'`
      );
      assert(canSpellNormInBox(w1, p.letterSide), `${diff} seed ${seed}: W1 '${w1}' illegal in box`);
      assert(canSpellNormInBox(w2, p.letterSide), `${diff} seed ${seed}: W2 '${w2}' illegal in box`);
      const m1 = maskOf(w1);
      const m2 = maskOf(w2);
      assert((m1 | m2) === p.boxMask, `${diff} seed ${seed}: solution does not cover all 12 letters`);

      // 5. Validation checks using common pool index
      const boxIdx = extractBoxWords(p.boxMask, p.letterSide);
      assert(boxIdx.allWords.has(w1) && boxIdx.allWords.has(w2), `${diff} seed ${seed}: solution missing in boxIdx`);

      const emptyUsed = new Set<string>();
      // Accept unaccented uppercase and lowercase
      const ok1 = validateLetterBoxedWord(w1.toLowerCase(), p, null, emptyUsed, boxIdx.allWords);
      assert(ok1.ok && ok1.norm === w1 && ok1.display === w1Disp, `${diff} seed ${seed}: failed unaccented W1 validation`);

      // Accept accented display form
      const ok1Acc = validateLetterBoxedWord(w1Disp, p, null, emptyUsed, boxIdx.allWords);
      assert(ok1Acc.ok && ok1Acc.norm === w1, `${diff} seed ${seed}: failed accented W1 validation`);
      if (w1Disp !== w1 || w2Disp !== w2) sampleAccentedChecked.count++;

      // Step 2 with correct anchor
      const usedAfter1 = new Set([w1]);
      const ok2 = validateLetterBoxedWord(w2Disp, p, w1[w1.length - 1], usedAfter1, boxIdx.allWords);
      assert(ok2.ok && ok2.norm === w2, `${diff} seed ${seed}: failed W2 validation with anchor`);

      // Reject duplicate word
      const rejDup = validateLetterBoxedWord(w1, p, null, usedAfter1, boxIdx.allWords);
      assert(!rejDup.ok, `${diff} seed ${seed}: duplicate word should be rejected`);

      // Reject wrong anchor
      const wrongAnchor = p.letters.find((ch) => ch !== w2[0])!;
      const rejAnchor = validateLetterBoxedWord(w2, p, wrongAnchor, usedAfter1, boxIdx.allWords);
      assert(!rejAnchor.ok, `${diff} seed ${seed}: wrong anchor should be rejected`);

      // Reject < 4 letters
      const shortLegal = p.sides[0][0] + p.sides[1][0] + p.sides[2][0];
      const rejShort = validateLetterBoxedWord(shortLegal, p, null, emptyUsed, boxIdx.allWords);
      assert(!rejShort.ok, `${diff} seed ${seed}: 3-letter word should be rejected`);

      // Reject same-side consecutive transition
      const sameSide = p.sides[0][0] + p.sides[0][1] + p.sides[1][0] + p.sides[2][0];
      const rejSide = validateLetterBoxedWord(sameSide, p, null, emptyUsed, boxIdx.allWords);
      assert(!rejSide.ok, `${diff} seed ${seed}: same-side transition should be rejected`);

      // Reject letter outside box
      let outside = '';
      for (let b = 0; b < 27; b++) {
        if ((p.boxMask & (1 << b)) === 0) {
          outside = b === 26 ? 'Ñ' : String.fromCharCode(65 + b);
          break;
        }
      }
      const rejOutside = validateLetterBoxedWord(
        outside + p.sides[0][0] + p.sides[1][0] + p.sides[2][0],
        p,
        null,
        emptyUsed,
        boxIdx.allWords
      );
      assert(!rejOutside.ok, `${diff} seed ${seed}: outside letter should be rejected`);

      // 6. Hint validity (fresh & mid-game)
      const hint1 = getLetterBoxedHint(p, null, 0, emptyUsed, boxIdx.allWords, boxIdx.commonWords);
      assert(hint1.ok && !!hint1.suggestedNorm, `${diff} seed ${seed}: fresh hint failed`);
      assert(
        canSpellNormInBox(hint1.suggestedNorm!, p.letterSide),
        `${diff} seed ${seed}: hint1 '${hint1.suggestedNorm}' illegal`
      );
      assert(
        hint1.startLetter === hint1.suggestedNorm![0],
        `${diff} seed ${seed}: hint1 startLetter mismatch`
      );

      const hint2 = getLetterBoxedHint(
        p,
        w1[w1.length - 1],
        m1,
        usedAfter1,
        boxIdx.allWords,
        boxIdx.commonWords
      );
      assert(hint2.ok && !!hint2.suggestedNorm, `${diff} seed ${seed}: step-2 hint failed`);
      assert(
        hint2.suggestedNorm![0] === w1[w1.length - 1],
        `${diff} seed ${seed}: hint2 wrong anchor`
      );
      assert(
        canSpellNormInBox(hint2.suggestedNorm!, p.letterSide),
        `${diff} seed ${seed}: hint2 illegal`
      );
    }
  }

  // 7. Full lazy dictionary expansion check (accepts inflected/longer words >= 4)
  await ensureFullDictionary();
  const sampleP = generateLetterBoxedPuzzle(42, 'medio');
  const fullIdx = extractBoxWords(sampleP.boxMask, sampleP.letterSide);
  assert(fullIdx.includesFull, 'full dictionary did not load');
  assert(
    fullIdx.allWords.size >= fullIdx.commonWords.size,
    'full dictionary should be >= common word count'
  );
  let longestLen = 0;
  fullIdx.allWords.forEach((_disp, norm) => {
    assert(norm.length >= 4, `found word shorter than 4 chars: ${norm}`);
    assert(canSpellNormInBox(norm, sampleP.letterSide), `illegal full-dict word: ${norm}`);
    if (norm.length > longestLen) longestLen = norm.length;
  });

  // Report summary
  console.log('Letter Boxed tests PASSED (4 tiers × 20 seeds = 80 puzzles)');
  for (const diff of DIFF_ORDER) {
    const arr = timings[diff];
    const avg = arr.reduce((a, b) => a + b, 0) / arr.length;
    const max = Math.max(...arr);
    console.log(`  ${diff}: avg ${avg.toFixed(2)} ms, max ${max.toFixed(2)} ms`);
  }
  console.log(
    `  accented sample words checked: ${sampleAccentedChecked.count}`
  );
  console.log(
    `  seed 42 medio dict: common=${fullIdx.commonWords.size}, full=${fullIdx.allWords.size}, maxLen=${longestLen}`
  );
}

runTests().catch((err) => {
  throw err;
});
