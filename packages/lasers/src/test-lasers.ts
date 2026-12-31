import {
  DIFFICULTIES,
  DIFF_ORDER,
  DifficultyKey,
  LasersPuzzle,
  MirrorType,
  countMirrors,
  generateLasersPuzzle,
  getLaserHint,
  solveOptimalMirrors,
  traceBeams,
} from './core';

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

function boardFromMirrors(puzzle: LasersPuzzle, mirrors: Array<{ cell: number; mirror: 1 | 2 }>): MirrorType[] {
  const b = new Array<MirrorType>(puzzle.size * puzzle.size).fill(0);
  for (const mp of mirrors) b[mp.cell] = mp.mirror;
  return b;
}

function testLoopGuard(): void {
  // Hand-crafted 5x5 rectangle of 4 mirrors creating an infinite beam loop
  const n = 5;
  const cells = new Array(n * n).fill('empty');
  const targetAt = new Int8Array(n * n).fill(-1);
  const checkpointAt = new Int8Array(n * n).fill(-1);
  cells[1 * n + 0] = 'emitter';
  cells[4 * n + 4] = 'target';
  targetAt[4 * n + 4] = 0;

  const puzzle: LasersPuzzle = {
    size: n,
    difficulty: 'facil',
    cells,
    emitters: [{ cell: 1 * n + 0, dir: 1, color: 0 }],
    targets: [{ cell: 4 * n + 4, color: 0 }],
    checkpoints: [],
    targetAt,
    checkpointAt,
    optimalPar: 2,
    solutionMirrors: [],
  };

  // Emitter (1,0) E -> splitter_slash at (1,1) injects straight E:
  // (1,3) \ S -> (3,3) / W -> (3,1) \ N -> (1,1) / E -> (1,3) \ ... LOOP!
  cells[1 * n + 1] = 'splitter_slash';
  const b = new Array<MirrorType>(n * n).fill(0);
  b[1 * n + 3] = 2; // '\'
  b[3 * n + 3] = 1; // '/'
  b[3 * n + 1] = 2; // '\'

  const tr = traceBeams(puzzle, b);
  assert(tr.hasLoop, 'Expected loop-guard to detect closed 4-corner splitter cycle');
  assert(!tr.solved, 'Closed loop must not falsely solve puzzle');
  assert(tr.segments.length >= 4 && tr.segments.length < 20, `Loop segments count unexpected: ${tr.segments.length}`);

  // Also test back-and-forth reflection loop via double splitter
  cells[1 * n + 3] = 'splitter_backslash';
  const b2 = new Array<MirrorType>(n * n).fill(0);
  b2[3 * n + 3] = 1; // '/'
  b2[3 * n + 1] = 2; // '\'
  const tr2 = traceBeams(puzzle, b2);
  assert(tr2.hasLoop && tr2.segments.length < 50, 'Double-splitter loop must terminate safely');
  console.log('Loop-guard tests passed.');
}

function testHeuristicAdmissibility(): void {
  // Verify on several puzzles from facil/medio/dificil that heuristic solver par matches unpruned solver par
  const cases: Array<[DifficultyKey, number]> = [
    ['facil', 1],
    ['facil', 2],
    ['facil', 3],
    ['medio', 1],
    ['medio', 2],
    ['dificil', 1],
    ['dificil', 2],
  ];
  for (const [diff, seed] of cases) {
    const p = generateLasersPuzzle(seed, diff);
    if (p.optimalPar <= 4) {
      const unpruned = solveOptimalMirrors(p, p.optimalPar, 200000, undefined, false);
      if (unpruned.status === 'solved') {
        assert(
          unpruned.par === p.optimalPar,
          `Heuristic mismatch on ${diff}#${seed}: heuristic=${p.optimalPar}, unpruned=${unpruned.par}`
        );
      }
    }
  }
  console.log('Heuristic admissibility spot-check passed.');
}

function runSuite(): void {
  testLoopGuard();

  for (const diff of DIFF_ORDER) {
    const cfg = DIFFICULTIES[diff];
    const seedCount = diff === 'experto' ? 10 : 20;
    const times: number[] = [];
    let parSum = 0;

    for (let seed = 1; seed <= seedCount; seed++) {
      const t0 = performance.now();
      const p = generateLasersPuzzle(seed, diff);
      const dt = performance.now() - t0;
      times.push(dt);

      // 1. Determinism check on first 3 seeds
      if (seed <= 3) {
        const p2 = generateLasersPuzzle(seed, diff);
        assert(
          p.optimalPar === p2.optimalPar &&
            JSON.stringify(p.cells) === JSON.stringify(p2.cells) &&
            JSON.stringify(p.solutionMirrors) === JSON.stringify(p2.solutionMirrors),
          `Non-deterministic generation for ${diff}#${seed}`
        );
      }

      // 2. Bounds & structural checks
      assert(p.size === cfg.size, `Wrong board size on ${diff}#${seed}: ${p.size}`);
      assert(p.emitters.length === cfg.emitters, `Wrong emitter count on ${diff}#${seed}`);
      assert(p.targets.length === cfg.targets, `Wrong target count on ${diff}#${seed}`);
      assert(
        p.checkpoints.length >= cfg.minCheckpoints && p.checkpoints.length <= cfg.maxCheckpoints,
        `Wrong checkpoint count on ${diff}#${seed}: ${p.checkpoints.length}`
      );
      const splitterCount = p.cells.filter((c) => c === 'splitter_slash' || c === 'splitter_backslash').length;
      assert(splitterCount === cfg.splitters, `Wrong splitter count on ${diff}#${seed}: ${splitterCount}`);
      assert(
        p.optimalPar >= cfg.minOpt && p.optimalPar <= cfg.maxOpt,
        `Par out of range on ${diff}#${seed}: par=${p.optimalPar} expected ${cfg.minOpt}..${cfg.maxOpt}`
      );
      assert(
        p.solutionMirrors.length === p.optimalPar,
        `Solution mirror count mismatch on ${diff}#${seed}`
      );

      // 3. Solution lights 100% targets & checkpoints
      const solBoard = boardFromMirrors(p, p.solutionMirrors);
      const tr = traceBeams(p, solBoard);
      assert(tr.solved, `Solution did not solve ${diff}#${seed}`);
      assert(
        tr.targetsLitCount === p.targets.length,
        `Not all targets lit on ${diff}#${seed}`
      );
      assert(
        tr.checkpointsLitCount === p.checkpoints.length,
        `Not all checkpoints lit on ${diff}#${seed}`
      );
      if (diff === 'dificil') {
        assert(tr.splitterHit, `Optimal solution did not use splitter on ${diff}#${seed}`);
      }

      // 4. Empty board must not be already solved
      const emptyBoard = new Array<MirrorType>(p.size * p.size).fill(0);
      assert(!traceBeams(p, emptyBoard).solved, `Empty board already solved on ${diff}#${seed}`);

      // 5. Optimality check: optimalPar - 1 cannot solve (on sampled seeds for all tiers)
      if (seed <= 4) {
        const below = solveOptimalMirrors(p, p.optimalPar - 1, Math.max(80000, cfg.nodeBudget * 3));
        assert(
          below.status !== 'solved',
          `Found shorter solution on ${diff}#${seed}: got ${below.par} < ${p.optimalPar}`
        );
        if (below.status === 'budget') {
          console.log(`  [note] ${diff}#${seed} below-par check hit node budget (${below.nodes} nodes)`);
        }
      }

      // 6. Hint validity:
      // 6a. On empty board -> must return 'place' hint matching an optimal mirror
      const hEmpty = getLaserHint(p, emptyBoard);
      assert(hEmpty !== null && hEmpty.type === 'place', `Expected place hint on empty ${diff}#${seed}`);
      if (hEmpty && hEmpty.type === 'place') {
        assert(p.cells[hEmpty.cell] === 'empty', `Hint pointed to non-empty cell on ${diff}#${seed}`);
        const withHint = emptyBoard.slice();
        withHint[hEmpty.cell] = hEmpty.mirror;
        if (p.optimalPar <= 5 || seed <= 3) {
          const check = solveOptimalMirrors(p, p.optimalPar - 1, cfg.nodeBudget * 2, withHint);
          assert(
            check.status !== 'unsolved',
            `Hint led to suboptimal dead end on ${diff}#${seed}`
          );
        }
      }

      // 6b. On partial optimal board (remove last mirror) -> must return 'place'
      if (p.solutionMirrors.length >= 2) {
        const partial = solBoard.slice();
        const removed = p.solutionMirrors[p.solutionMirrors.length - 1];
        partial[removed.cell] = 0;
        const hPartial = getLaserHint(p, partial);
        assert(
          hPartial !== null && hPartial.type === 'place',
          `Expected place hint on partial ${diff}#${seed}, got ${JSON.stringify(hPartial)}`
        );
      }

      // 6c. On wrong mirror (extra mirror on empty non-solution cell) -> must return 'remove'
      const solSet = new Set(p.solutionMirrors.map((m) => m.cell));
      const wrongBoard = solBoard.slice();
      // Replace one solution mirror with wrong orientation OR add extra mirror
      const targetFix = p.solutionMirrors[0];
      wrongBoard[targetFix.cell] = targetFix.mirror === 1 ? 2 : 1;
      if (!traceBeams(p, wrongBoard).solved) {
        const hWrong = getLaserHint(p, wrongBoard);
        assert(
          hWrong !== null &&
            hWrong.type === 'remove' &&
            hWrong.reason === 'Espejo innecesario o mal orientado',
          `Expected remove hint on flipped mirror for ${diff}#${seed}, got ${JSON.stringify(hWrong)}`
        );
      }
      // Also test exceeding par
      const extraIdx = p.cells.findIndex((c, idx) => c === 'empty' && !solSet.has(idx));
      if (extraIdx >= 0 && countMirrors(solBoard) === p.optimalPar) {
        const overBoard = emptyBoard.slice();
        for (let i = 0; i < p.solutionMirrors.length - 1; i++) {
          overBoard[p.solutionMirrors[i].cell] = p.solutionMirrors[i].mirror;
        }
        overBoard[extraIdx] = 1;
        if (!traceBeams(p, overBoard).solved) {
          // Put one more mirror so count == par while unsolved
          const hOver = getLaserHint(p, overBoard);
          assert(hOver !== null, `Expected non-null hint on overBoard ${diff}#${seed}`);
        }
      }

      // 6d. On solved board -> hint must be null
      assert(getLaserHint(p, solBoard) === null, `Solved board must return null hint on ${diff}#${seed}`);

      parSum += p.optimalPar;
    }

    const avg = times.reduce((a, b) => a + b, 0) / times.length;
    const max = Math.max(...times);
    console.log(
      `[${diff}] ${seedCount} seeds OK | par avg=${(parSum / seedCount).toFixed(2)} | gen avg=${avg.toFixed(1)}ms max=${max.toFixed(1)}ms`
    );
  }

  testHeuristicAdmissibility();
  console.log('ALL LASERS TESTS PASSED.');
}

runSuite();
