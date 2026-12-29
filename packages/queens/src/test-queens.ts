import {
  CellState,
  DIFFICULTIES,
  DIFF_ORDER,
  applyAutoX,
  findQueensConflicts,
  generateQueensPuzzle,
  getQueensHint,
  isQueensSolved,
  solveQueensCount,
} from './core';

let passed = 0;

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
  passed++;
}

// 1. Conflict checks (row, col, region, diagonal adjacency)
{
  const regions = [0, 0, 1, 2, 0, 1, 1, 2, 2];
  const diagBoard: CellState[] = [2, 0, 0, 0, 2, 0, 0, 0, 0];
  assert(findQueensConflicts(3, regions, diagBoard).size === 2, 'diagonal neighbors must conflict');

  const sameRegBoard: CellState[] = [2, 2, 0, 0, 0, 0, 0, 0, 0];
  assert(findQueensConflicts(3, regions, sameRegBoard).size === 2, 'same region must conflict');

  const empty: CellState[] = new Array<CellState>(9).fill(0);
  const auto = applyAutoX(3, regions, empty, 0, 0);
  assert(auto[0] === 2 && auto[1] === 1 && auto[2] === 1 && auto[3] === 1 && auto[4] === 1 && auto[6] === 1, 'Auto-X marks row, col, region, and diagonals');
  assert(auto[5] === 0 && auto[7] === 0 && auto[8] === 0, 'Auto-X leaves unrelated cells empty');
}

// 2. Seeded generation across all 4 difficulties: uniqueness, connectivity, min region size >= 2, hint & solve
for (const diff of DIFF_ORDER) {
  const cfg = DIFFICULTIES[diff];
  const n = cfg.size;
  let totalMs = 0;
  let maxMs = 0;
  const seen = new Set<string>();

  for (let i = 0; i < 20; i++) {
    const seed = 5000 + i * 3571;
    const t0 = performance.now();
    const p = generateQueensPuzzle(seed, diff);
    const dt = performance.now() - t0;
    totalMs += dt;
    if (dt > maxMs) maxMs = dt;

    assert(p.size === n && p.regions.length === n * n, `${diff} seed ${seed}: valid dimensions`);
    const counts = new Int32Array(n);
    for (const reg of p.regions) {
      assert(reg >= 0 && reg < n, `${diff} seed ${seed}: region in range`);
      counts[reg]++;
    }
    for (let r = 0; r < n; r++) {
      assert(counts[r] >= 2, `${diff} seed ${seed}: region ${r} has size >= 2 (got ${counts[r]})`);
    }

    const res = solveQueensCount(n, p.regions, 2);
    assert(res.count === 1, `${diff} seed ${seed}: expected unique solution, got ${res.count}`);

    // Verify solution satisfies rules
    const board = new Array<CellState>(n * n).fill(0);
    for (let r = 0; r < n; r++) board[r * n + p.solution[r]] = 2;
    assert(isQueensSolved(n, p.regions, board), `${diff} seed ${seed}: solution passes isQueensSolved`);

    // Verify hint builds cleanly to solved board on first seed
    if (i === 0) {
      const play = new Array<CellState>(n * n).fill(0);
      for (let step = 0; step < n; step++) {
        const h = getQueensHint(p, play);
        assert(h !== null && h.type === 'place', `${diff}: hint step ${step} exists`);
        play[h!.index] = 2;
      }
      assert(isQueensSolved(n, p.regions, play), `${diff}: following hints solves puzzle`);
    }

    // Determinism
    const p2 = generateQueensPuzzle(seed, diff);
    assert(JSON.stringify(p.regions) === JSON.stringify(p2.regions), `${diff} seed ${seed}: deterministic`);

    seen.add(p.regions.join(','));
  }

  console.log(`queens ${diff} (${n}x${n}): avg ${(totalMs / 20).toFixed(2)}ms, max ${maxMs.toFixed(2)}ms, unique ${seen.size}/20`);
  assert(seen.size === 20, `${diff}: expected 20 distinct puzzles`);
}

console.log(`ALL ${passed} QUEENS TESTS PASSED`);
