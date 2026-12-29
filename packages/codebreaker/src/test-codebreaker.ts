import {
  DIFFICULTIES,
  DIFF_ORDER,
  GuessRecord,
  checkHardModeConsistency,
  evaluateGuess,
  generateSecretCode,
  getCodebreakerHint,
} from './core';

let passed = 0;
function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
  passed++;
}

// 1. evaluateGuess multiset edge cases
{
  const r1 = evaluateGuess([0, 1, 2, 3], [0, 1, 2, 3]);
  assert(r1.exact === 4 && r1.misplaced === 0, 'all exact');
  const r2 = evaluateGuess([0, 1, 2, 3], [3, 2, 1, 0]);
  assert(r2.exact === 0 && r2.misplaced === 4, 'all misplaced');
  const r3 = evaluateGuess([0, 0, 1, 2], [0, 1, 0, 0]);
  assert(r3.exact === 1 && r3.misplaced === 2, 'duplicate multiset matching');
  const r4 = evaluateGuess([0, 0, 0, 1], [1, 1, 1, 2]);
  assert(r4.exact === 0 && r4.misplaced === 1, 'excess duplicate guess counts once');
}

// 2. Hard Mode consistency check
{
  const history: GuessRecord[] = [{ guess: [0, 1, 2, 3], exact: 2, misplaced: 0 }];
  assert(checkHardModeConsistency([0, 1, 4, 5], history).valid, 'consistent guess passes');
  assert(!checkHardModeConsistency([4, 5, 4, 5], history).valid, 'inconsistent guess rejected');
}

// 3. Minimax solver converges within maxAttempts across all 4 difficulties (including Hard Mode!)
for (const diff of DIFF_ORDER) {
  const cfg = DIFFICULTIES[diff];
  let maxUsed = 0;
  let totalUsed = 0;

  for (let i = 0; i < 12; i++) {
    const seed = 8000 + i * 1999;
    const secret = generateSecretCode(seed, diff);
    assert(secret.length === cfg.codeLen, `${diff}: length matches`);
    if (!cfg.allowRepeats) {
      assert(new Set(secret).size === cfg.codeLen, `${diff}: no repeats`);
    }

    const secret2 = generateSecretCode(seed, diff);
    assert(secret.join(',') === secret2.join(','), `${diff}: deterministic secret`);

    const history: GuessRecord[] = [];
    let solvedAt = -1;
    for (let turn = 1; turn <= cfg.maxAttempts; turn++) {
      const hint = getCodebreakerHint(cfg, history);
      if (cfg.hardMode && history.length > 0) {
        assert(checkHardModeConsistency(hint.suggestion, history).valid, `${diff}: hint is Hard Mode valid`);
      }
      const res = evaluateGuess(secret, hint.suggestion);
      history.push({ guess: hint.suggestion, exact: res.exact, misplaced: res.misplaced });
      if (res.exact === cfg.codeLen) {
        solvedAt = turn;
        break;
      }
    }
    assert(solvedAt !== -1 && solvedAt <= cfg.maxAttempts, `${diff} seed ${seed}: solver solved within ${cfg.maxAttempts} (got ${solvedAt})`);
    if (solvedAt > maxUsed) maxUsed = solvedAt;
    totalUsed += solvedAt;
  }

  console.log(`codebreaker ${diff} (${cfg.codeLen}x${cfg.numColors}): avg ${(totalUsed / 12).toFixed(2)} attempts, max ${maxUsed}/10`);
}

console.log(`ALL ${passed} CODEBREAKER TESTS PASSED`);
