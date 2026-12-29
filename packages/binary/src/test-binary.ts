import {
  BinVal,
  DIFFICULTIES,
  DIFF_ORDER,
  countBinarySolutions,
  findBinaryConflicts,
  generateBinaryPuzzle,
  getBinaryHint,
  isBinarySolved,
} from './core';

let passed = 0;
function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
  passed++;
}

// 1. Conflict checks: triple, imbalance, duplicate rows
{
  const triple: BinVal[] = [0, 0, 0, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1];
  assert(findBinaryConflicts(4, triple).cells.size >= 3, 'detects horizontal triple');

  const imbal: BinVal[] = [1, 1, 1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1];
  assert(findBinaryConflicts(4, imbal).badRows.has(0), 'detects row imbalance');

  const dup: BinVal[] = [0, 1, 0, 1, 0, 1, 0, 1, -1, -1, -1, -1, -1, -1, -1, -1];
  assert(findBinaryConflicts(4, dup).badRows.has(0) && findBinaryConflicts(4, dup).badRows.has(1), 'detects duplicate rows');
}

// 2. Seeded generation across all 4 difficulties
for (const diff of DIFF_ORDER) {
  const cfg = DIFFICULTIES[diff];
  const n = cfg.size;
  const sampleCount = n >= 12 ? 12 : 15;
  let totalMs = 0;
  let maxMs = 0;
  let minClues = Infinity;
  let maxClues = 0;
  const seen = new Set<string>();

  for (let i = 0; i < sampleCount; i++) {
    const seed = 9000 + i * 4111;
    const t0 = performance.now();
    const p = generateBinaryPuzzle(seed, diff);
    const dt = performance.now() - t0;
    totalMs += dt;
    if (dt > maxMs) maxMs = dt;

    assert(isBinarySolved(n, p.solution), `${diff} seed ${seed}: solution passes all 3 Takuzu rules`);
    const solCount = countBinarySolutions(n, p.givens, 2);
    assert(solCount === 1, `${diff} seed ${seed}: expected unique solution, got ${solCount}`);

    let clues = 0;
    for (const v of p.givens) if (v !== -1) clues++;
    if (clues < minClues) minClues = clues;
    if (clues > maxClues) maxClues = clues;
    assert(clues < n * n, `${diff} seed ${seed}: puzzle has empty cells`);

    if (i === 0) {
      const h = getBinaryHint(p, p.givens);
      assert(h !== null && p.givens[h.index] === -1 && p.solution[h.index] === h.value, `${diff}: hint matches solution`);
    }

    const p2 = generateBinaryPuzzle(seed, diff);
    assert(p.givens.join(',') === p2.givens.join(','), `${diff} seed ${seed}: deterministic`);
    seen.add(p.givens.join(','));
  }

  console.log(`binary ${diff} (${n}x${n}): avg ${(totalMs / sampleCount).toFixed(2)}ms, max ${maxMs.toFixed(2)}ms, clues ${minClues}..${maxClues}/${n * n}, unique ${seen.size}/${sampleCount}`);
  assert(seen.size === sampleCount, `${diff}: expected distinct boards`);
}

console.log(`ALL ${passed} BINARY TESTS PASSED`);
