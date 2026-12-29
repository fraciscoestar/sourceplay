import {
  DIFFICULTIES,
  DIFF_ORDER,
  buildMinesPuzzleFromLayout,
  chordCell,
  deduceNextStep,
  floodReveal,
  generateMinesPuzzle,
  getMinesHint,
  isBoardNoGuessSolvable,
} from './core';

let passed = 0;

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
  passed++;
}

// 1. Subset subtraction on 1-2-1 wall pattern
{
  // 3x3 board with row 0 revealed as [1, 2, 1], mines at (1,0) and (1,2), (1,1) safe
  const mines = new Uint8Array([0, 0, 0, 1, 0, 1, 0, 0, 0]);
  const p = buildMinesPuzzleFromLayout('facil', 3, 3, mines, 0);
  const revealed = new Uint8Array([1, 1, 1, 0, 0, 0, 0, 0, 0]);
  const flagged = new Uint8Array(9);
  const step = deduceNextStep(3, 3, 2, revealed, flagged, p.adj);
  assert(step !== null, '1-2-1 pattern must deduce a logical step');
  assert(step!.safe.includes(4) || step!.mines.includes(3) || step!.mines.includes(5), '1-2-1 finds safe center or side mines');
}

// 2. Chord click & wrong flag boom
{
  const mines = new Uint8Array([1, 0, 0, 0, 0, 0, 0, 0, 0]);
  const p = buildMinesPuzzleFromLayout('facil', 3, 3, mines, 8);
  const revealed = new Uint8Array(9);
  const flagged = new Uint8Array(9);
  revealed[1] = 1; // adj=1
  flagged[0] = 1; // correct flag
  const ok = chordCell(p, revealed, flagged, 1);
  assert(ok.hitMine === null && ok.opened.length > 0, 'valid chord opens safe neighbors');

  const badRev = new Uint8Array(9);
  const badFlag = new Uint8Array(9);
  badRev[1] = 1;
  badFlag[2] = 1; // wrong flag
  const boom = chordCell(p, badRev, badFlag, 1);
  assert(boom.hitMine === 0, 'wrong flag chord detonates mine at 0');
}

// 3. Seeded generation across all 4 difficulties: 0-opening, exact mine count, 100% no-guess, hints, determinism
for (const diff of DIFF_ORDER) {
  const cfg = DIFFICULTIES[diff];
  let totalMs = 0;
  let maxMs = 0;
  const seen = new Set<string>();

  for (let i = 0; i < 20; i++) {
    const seed = 7000 + i * 2909;
    const t0 = performance.now();
    const p = generateMinesPuzzle(seed, diff);
    const dt = performance.now() - t0;
    totalMs += dt;
    if (dt > maxMs) maxMs = dt;

    let count = 0;
    for (let k = 0; k < p.mines.length; k++) count += p.mines[k];
    assert(count === cfg.mines, `${diff} seed ${seed}: mine count ${count} === ${cfg.mines}`);
    assert(!p.mines[p.startIdx] && p.adj[p.startIdx] === 0, `${diff} seed ${seed}: startIdx is 0-opening`);
    assert(isBoardNoGuessSolvable(p.rows, p.cols, p.mines, p.startIdx), `${diff} seed ${seed}: no-guess solvable`);

    // Verify hint at start points to startIdx, and after opening points to valid deduction
    if (i === 0) {
      const rev = new Uint8Array(p.rows * p.cols);
      const flag = new Uint8Array(p.rows * p.cols);
      const h0 = getMinesHint(p, rev, flag);
      assert(h0 !== null && h0.type === 'reveal' && h0.index === p.startIdx, `${diff}: initial hint points to startIdx`);
      floodReveal(p.rows, p.cols, p.adj, rev, flag, p.startIdx);
      const h1 = getMinesHint(p, rev, flag);
      assert(h1 !== null, `${diff}: post-opening hint exists`);
      if (h1!.type === 'reveal') assert(!p.mines[h1!.index], `${diff}: hint reveal is safe`);
      if (h1!.type === 'flag') assert(p.mines[h1!.index] === 1, `${diff}: hint flag is mine`);
    }

    const p2 = generateMinesPuzzle(seed, diff);
    assert(p.startIdx === p2.startIdx && p.mines.join('') === p2.mines.join(''), `${diff} seed ${seed}: deterministic`);
    seen.add(`${p.startIdx}:${p.mines.join('')}`);
  }

  console.log(`minesweeper ${diff} (${cfg.rows}x${cfg.cols}, ${cfg.mines}m): avg ${(totalMs / 20).toFixed(2)}ms, max ${maxMs.toFixed(2)}ms, unique ${seen.size}/20`);
  assert(seen.size === 20, `${diff}: expected 20 distinct puzzles`);
}

console.log(`ALL ${passed} MINESWEEPER TESTS PASSED`);
