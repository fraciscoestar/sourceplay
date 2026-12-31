import {
  DIFFICULTIES,
  DIFF_ORDER,
  DifficultyKey,
  SUM_MASKS,
  countKakuroSolutions,
  evaluateKakuro,
  generateKakuroPuzzle,
  getKakuroHint,
  getValidCombos,
} from './core';

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}

function testSumMasks(): void {
  const expected: number[][] = Array.from({ length: 10 }, () => new Array<number>(46).fill(0));
  for (let mask = 0; mask < 512; mask++) {
    let len = 0;
    let sum = 0;
    for (let d = 1; d <= 9; d++) {
      if (mask & (1 << (d - 1))) {
        len++;
        sum += d;
      }
    }
    expected[len][sum] |= mask;
  }
  for (let len = 0; len <= 9; len++) {
    for (let sum = 0; sum <= 45; sum++) {
      assert(
        SUM_MASKS[len][sum] === expected[len][sum],
        `SUM_MASKS[${len}][${sum}] mismatch: got ${SUM_MASKS[len][sum]}, expected ${expected[len][sum]}`
      );
    }
  }

  // Spot check classic Kakuro unique sums
  const c2_16 = getValidCombos(2, 16);
  assert(c2_16.length === 1 && c2_16[0][0] === 7 && c2_16[0][1] === 9, 'getValidCombos(2, 16) should be [[7,9]]');
  const c2_3 = getValidCombos(2, 3);
  assert(c2_3.length === 1 && c2_3[0][0] === 1 && c2_3[0][1] === 2, 'getValidCombos(2, 3) should be [[1,2]]');
  const c3_24 = getValidCombos(3, 24);
  assert(c3_24.length === 1 && c3_24[0].join(',') === '7,8,9', 'getValidCombos(3, 24) should be [[7,8,9]]');
  const c2_5_ex1 = getValidCombos(2, 5, 1 << 0);
  assert(c2_5_ex1.length === 1 && c2_5_ex1[0].join(',') === '2,3', 'excludedMask filter failed');
  const c3_10_req3 = getValidCombos(3, 10, 0, 1 << 2);
  assert(
    c3_10_req3.length === 2 &&
      c3_10_req3[0].join(',') === '1,3,6' &&
      c3_10_req3[1].join(',') === '2,3,5',
    `requiredMask filter failed: ${JSON.stringify(c3_10_req3)}`
  );
  console.log('SUM_MASKS & getValidCombos OK');
}

function arraysEqual(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function validateMaskAndRuns(diff: DifficultyKey, seed: number): number {
  const cfg = DIFFICULTIES[diff];
  const t0 = performance.now();
  const p = generateKakuroPuzzle(seed, diff);
  const dt = performance.now() - t0;

  assert(p.size === cfg.playable + 1, `${diff}#${seed}: wrong size ${p.size}`);
  assert(p.playable === cfg.playable, `${diff}#${seed}: wrong playable ${p.playable}`);
  assert(
    p.whiteCount >= cfg.minWhite && p.whiteCount <= cfg.maxWhite,
    `${diff}#${seed}: whiteCount ${p.whiteCount} outside [${cfg.minWhite}, ${cfg.maxWhite}]`
  );

  // Header row 0 and col 0 must be black
  for (let i = 0; i < p.size; i++) {
    assert(p.isWhite[i] === 0, `${diff}#${seed}: row 0 col ${i} must be black`);
    assert(p.isWhite[i * p.size] === 0, `${diff}#${seed}: row ${i} col 0 must be black`);
  }

  // Every maximal H and V run has length 2..maxLen
  for (let r = 1; r < p.size; r++) {
    let c = 1;
    while (c < p.size) {
      while (c < p.size && !p.isWhite[r * p.size + c]) c++;
      const start = c;
      while (c < p.size && p.isWhite[r * p.size + c]) c++;
      const len = c - start;
      if (len > 0) {
        assert(len >= 2 && len <= cfg.maxLen, `${diff}#${seed}: H run len ${len} invalid at r=${r}, c=${start}`);
        const clueIdx = r * p.size + (start - 1);
        assert(p.isWhite[clueIdx] === 0, `${diff}#${seed}: missing black H clue cell`);
        assert(p.acrossClue[clueIdx] > 0, `${diff}#${seed}: missing acrossClue sum`);
      }
    }
  }
  for (let c = 1; c < p.size; c++) {
    let r = 1;
    while (r < p.size) {
      while (r < p.size && !p.isWhite[r * p.size + c]) r++;
      const start = r;
      while (r < p.size && p.isWhite[r * p.size + c]) r++;
      const len = r - start;
      if (len > 0) {
        assert(len >= 2 && len <= cfg.maxLen, `${diff}#${seed}: V run len ${len} invalid at r=${start}, c=${c}`);
        const clueIdx = (start - 1) * p.size + c;
        assert(p.isWhite[clueIdx] === 0, `${diff}#${seed}: missing black V clue cell`);
        assert(p.downClue[clueIdx] > 0, `${diff}#${seed}: missing downClue sum`);
      }
    }
  }

  // Connectivity BFS
  const seen = new Uint8Array(p.size * p.size);
  const queue = [p.whiteIndices[0]];
  seen[p.whiteIndices[0]] = 1;
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    const r = Math.floor(cur / p.size);
    const c = cur % p.size;
    const neighbors = [
      c > 0 ? cur - 1 : -1,
      c + 1 < p.size ? cur + 1 : -1,
      r > 0 ? cur - p.size : -1,
      r + 1 < p.size ? cur + p.size : -1,
    ];
    for (const nb of neighbors) {
      if (nb >= 0 && p.isWhite[nb] && !seen[nb]) {
        seen[nb] = 1;
        queue.push(nb);
      }
    }
  }
  assert(queue.length === p.whiteCount, `${diff}#${seed}: mask disconnected (${queue.length}/${p.whiteCount})`);

  // Every white cell belongs to both H and V run, valid digit 1..9
  for (const idx of p.whiteIndices) {
    assert(p.acrossRunOf[idx] >= 0 && p.downRunOf[idx] >= 0, `${diff}#${seed}: white cell missing run ref`);
    const v = p.solution[idx];
    assert(v >= 1 && v <= 9, `${diff}#${seed}: invalid solution digit ${v}`);
  }

  // Exact sums & unique digits per run
  for (const run of p.runs) {
    assert(run.cells.length >= 2 && run.cells.length <= cfg.maxLen, `${diff}#${seed}: bad run length`);
    let sum = 0;
    const used = new Set<number>();
    for (const idx of run.cells) {
      const v = p.solution[idx];
      assert(!used.has(v), `${diff}#${seed}: duplicate digit ${v} in run ${run.id}`);
      used.add(v);
      sum += v;
    }
    assert(sum === run.sum, `${diff}#${seed}: run ${run.id} sum mismatch ${sum} != ${run.sum}`);
    if (run.dir === 'across') {
      assert(p.acrossClue[run.clueIdx] === run.sum, `${diff}#${seed}: acrossClue mismatch`);
    } else {
      assert(p.downClue[run.clueIdx] === run.sum, `${diff}#${seed}: downClue mismatch`);
    }
  }

  // Determinism check on seed 1 and 5
  if (seed === 1 || seed === 5) {
    const p2 = generateKakuroPuzzle(seed, diff);
    assert(arraysEqual(p.isWhite, p2.isWhite), `${diff}#${seed}: non-deterministic isWhite`);
    assert(arraysEqual(p.acrossClue, p2.acrossClue), `${diff}#${seed}: non-deterministic acrossClue`);
    assert(arraysEqual(p.downClue, p2.downClue), `${diff}#${seed}: non-deterministic downClue`);
    assert(arraysEqual(p.solution, p2.solution), `${diff}#${seed}: non-deterministic solution`);
  }

  // Uniqueness check (unbounded solver)
  const solCount = countKakuroSolutions(p, 2);
  assert(solCount === 1, `${diff}#${seed}: expected unique solution, got ${solCount}`);

  // Evaluation checks
  const emptyBoard = new Uint8Array(p.size * p.size);
  const evEmpty = evaluateKakuro(p, emptyBoard);
  assert(!evEmpty.solved && !evEmpty.hasErrors && evEmpty.filledCount === 0, `${diff}#${seed}: bad empty eval`);

  const evSolved = evaluateKakuro(p, p.solution);
  assert(evSolved.solved && !evSolved.hasErrors && evSolved.solvedRuns === p.runs.length, `${diff}#${seed}: bad solved eval`);

  // Hint checks
  const hEmpty = getKakuroHint(p, emptyBoard);
  assert(hEmpty !== null && hEmpty.type === 'place', `${diff}#${seed}: expected place hint on empty board`);
  assert(hEmpty!.value === p.solution[hEmpty!.index], `${diff}#${seed}: hint value mismatch`);
  assert(hEmpty!.reason.length > 5, `${diff}#${seed}: hint reason empty`);
  assert(getKakuroHint(p, p.solution) === null, `${diff}#${seed}: expected null hint on solved board`);

  // Wrong digit test + conflict/duplicate tests
  const wrongBoard = emptyBoard.slice();
  const targetCell = p.whiteIndices[0];
  const wrongDigit = p.solution[targetCell] === 9 ? 1 : p.solution[targetCell] + 1;
  wrongBoard[targetCell] = wrongDigit;
  const hFix = getKakuroHint(p, wrongBoard);
  assert(hFix !== null && hFix.type === 'fix' && hFix.index === targetCell, `${diff}#${seed}: fix hint failed`);

  // Duplicate detection test
  const dupBoard = emptyBoard.slice();
  const firstRun = p.runs[0];
  dupBoard[firstRun.cells[0]] = 5;
  dupBoard[firstRun.cells[1]] = 5;
  const evDup = evaluateKakuro(p, dupBoard);
  assert(
    evDup.hasErrors &&
      evDup.runStatus[firstRun.id] === 2 &&
      evDup.cellDuplicate[firstRun.cells[0]] === 1 &&
      evDup.cellDuplicate[firstRun.cells[1]] === 1,
    `${diff}#${seed}: duplicate detection failed`
  );

  // Wrong full sum test
  const badFull = p.solution.slice();
  const r0 = p.runs[0];
  const orig = badFull[r0.cells[0]];
  let alt = orig === 9 ? 1 : orig + 1;
  const inRun = new Set(r0.cells.map((idx) => badFull[idx]));
  while (inRun.has(alt)) alt = (alt % 9) + 1;
  badFull[r0.cells[0]] = alt;
  const evBadFull = evaluateKakuro(p, badFull);
  assert(evBadFull.hasErrors && evBadFull.runStatus[r0.id] === 2 && !evBadFull.solved, `${diff}#${seed}: bad full sum check failed`);

  // Impossible partial run test (pick a run of length >= 2 with sum <= 16 and put 9 so remaining sum <= 0 or impossible)
  const lowRun = p.runs.find((r) => r.sum <= r.cells.length + 7);
  if (lowRun) {
    const partialBad = emptyBoard.slice();
    partialBad[lowRun.cells[0]] = 9;
    const evPartial = evaluateKakuro(p, partialBad);
    assert(evPartial.hasErrors && evPartial.runStatus[lowRun.id] === 2, `${diff}#${seed}: impossible partial check failed`);
  }

  return dt;
}

function main(): void {
  testSumMasks();
  const seedCounts: Record<DifficultyKey, number> = {
    facil: 20,
    medio: 20,
    dificil: 20,
    experto: 10,
  };

  for (const diff of DIFF_ORDER) {
    const count = seedCounts[diff];
    let totalMs = 0;
    let maxMs = 0;
    for (let seed = 1; seed <= count; seed++) {
      const dt = validateMaskAndRuns(diff, seed);
      totalMs += dt;
      if (dt > maxMs) maxMs = dt;
    }
    const avgMs = totalMs / count;
    console.log(`${diff}: ${count} seeds OK | avg=${avgMs.toFixed(2)}ms | max=${maxMs.toFixed(2)}ms`);
  }
  console.log('ALL KAKURO TESTS PASSED');
}

main();
