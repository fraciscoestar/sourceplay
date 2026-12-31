import {
  DIFFICULTIES,
  DIFF_ORDER,
  DifficultyKey,
  computeDeadlockedCrates,
  computeStaticDeadlocksAndDists,
  findWalkPath,
  generateSokobanLevel,
  getSokobanHint,
  isSolved,
  solveOptimalPushes,
  tryStep,
} from './core';

function assert(cond: boolean, msg: string): asserts cond {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
}

function replaySolution(
  level: ReturnType<typeof generateSokobanLevel>
): void {
  let worker = level.initialWorker;
  let crates = level.initialCrates.slice();
  const dOff = [-level.width, level.width, -1, 1];

  assert(!isSolved(level, crates), `${level.templateId}: initial state must not already be solved`);

  for (let i = 0; i < level.solutionPushes.length; i++) {
    const mv = level.solutionPushes[i];
    const stand = mv.from - dOff[mv.dir];
    const walk = findWalkPath(level, crates, worker, stand);
    assert(walk !== null, `${level.templateId}: step ${i} walk from ${worker} to ${stand} unreachable`);
    worker = stand;

    const res = tryStep(level, worker, crates, mv.dir);
    assert(res.moved && res.pushed, `${level.templateId}: step ${i} push failed`);
    assert(res.pushedFrom === mv.from && res.pushedTo === mv.to, `${level.templateId}: step ${i} mismatch from/to`);
    worker = res.worker;
    crates = res.crates;
  }

  assert(isSolved(level, crates), `${level.templateId}: replay did not solve level`);
  assert(
    level.solutionPushes.length === level.par,
    `${level.templateId}: solutionPushes.length (${level.solutionPushes.length}) !== par (${level.par})`
  );
}

function checkConnectivity(level: ReturnType<typeof generateSokobanLevel>): void {
  const { width, height, walls } = level;
  const total = width * height;
  let floorCount = 0;
  let start = -1;
  for (let i = 0; i < total; i++) {
    if (walls[i] === 0) {
      if (start === -1) start = i;
      floorCount++;
    }
  }
  assert(floorCount === level.floorCount, `floorCount mismatch: ${floorCount} vs ${level.floorCount}`);
  const seen = new Uint8Array(total);
  const q = [start];
  seen[start] = 1;
  for (let i = 0; i < q.length; i++) {
    const cur = q[i];
    for (const n of [cur - width, cur + width, cur - 1, cur + 1]) {
      if (walls[n] === 0 && !seen[n]) {
        seen[n] = 1;
        q.push(n);
      }
    }
  }
  assert(q.length === floorCount, `room is disconnected: ${q.length}/${floorCount}`);
  // Ensure outer frame is all walls.
  for (let c = 0; c < width; c++) {
    assert(walls[c] === 1 && walls[(height - 1) * width + c] === 1, 'top/bottom border must be walls');
  }
  for (let r = 0; r < height; r++) {
    assert(walls[r * width] === 1 && walls[r * width + width - 1] === 1, 'left/right border must be walls');
  }
}

function testStaticDeadlockAndHint(): void {
  // Hand-crafted 5x5 grid with outer walls (interior 3x3):
  // #####
  // #...#
  // #...#
  // #..G#
  // #####
  // Cell (1,1)=6 is top-left corner (non-goal) -> static deadlock!
  const width = 5;
  const height = 5;
  const walls = new Uint8Array(width * height);
  walls.fill(1);
  for (let r = 1; r <= 3; r++) {
    for (let c = 1; c <= 3; c++) walls[r * width + c] = 0;
  }
  const goals = [3 * width + 3]; // (3,3)
  const goalMask = new Uint8Array(width * height);
  goalMask[goals[0]] = 1;
  const { staticDeadlocks, goalDists } = computeStaticDeadlocksAndDists(width, height, walls, goals);

  assert(staticDeadlocks[1 * width + 1] === 1, 'top-left corner must be static deadlock');
  assert(staticDeadlocks[1 * width + 3] === 1, 'top-right corner must be static deadlock');
  assert(staticDeadlocks[3 * width + 1] === 1, 'bottom-left corner must be static deadlock');
  assert(staticDeadlocks[3 * width + 3] === 0, 'goal corner must NOT be static deadlock');
  // Top row (1,2) has wall above it and only corners on left/right (no goal on row 1) -> dead wall-line!
  assert(staticDeadlocks[1 * width + 2] === 1, 'dead wall-line cell (1,2) must be static deadlock');
  // Cell (2,2) can reach goal via (2,3)? Wait: pulling from (3,3) up to (2,3) requires (1,3) floor -> valid!
  assert(staticDeadlocks[2 * width + 2] === 0, 'center cell (2,2) should be reachable');

  const level = { width, height, walls, goals, goalMask, staticDeadlocks, goalDists };
  // Hint detects corner deadlock!
  const deadHint = getSokobanHint(level, 2 * width + 2, [1 * width + 1]);
  assert(deadHint !== null && deadHint.status === 'deadlock', 'hint must report deadlock for corner crate');
  const deadSet = computeDeadlockedCrates(level, [1 * width + 1]);
  assert(deadSet.has(1 * width + 1), 'computeDeadlockedCrates must flag corner crate');

  // Walk path works
  const path = findWalkPath(level, [2 * width + 2], 1 * width + 1, 3 * width + 3);
  assert(path !== null && path.length === 4, 'walk path should go around crate in 4 steps');
  assert(!path.includes(2 * width + 2), 'walk path must avoid crate');
  assert(findWalkPath(level, [2 * width + 2], 1 * width + 1, 2 * width + 2) === null, 'cannot walk onto crate');
}

function testFreezeSoundness(): void {
  // Compare solver with and without freeze pruning on several facil/medio seeds.
  for (const diff of ['facil', 'medio'] as DifficultyKey[]) {
    for (let s = 1; s <= 5; s++) {
      const lvl = generateSokobanLevel(s, diff);
      const solNoFreeze = solveOptimalPushes(lvl, lvl.initialWorker, lvl.initialCrates, 45_000, false);
      assert(solNoFreeze !== null, `no-freeze solver failed on ${diff} seed ${s}`);
      assert(
        solNoFreeze.length === lvl.par,
        `freeze pruning changed optimal par on ${diff} seed ${s}: ${lvl.par} vs ${solNoFreeze.length}`
      );
    }
  }
}

function run(): void {
  testStaticDeadlockAndHint();

  const ranges: Record<DifficultyKey, number> = {
    facil: 15,
    medio: 15,
    dificil: 10,
    experto: 8,
  };

  for (const diff of DIFF_ORDER) {
    const cfg = DIFFICULTIES[diff];
    const maxSeed = ranges[diff];
    let totalMs = 0;
    let maxMs = 0;
    let minPar = Infinity;
    let maxPar = 0;
    const templatesSeen = new Set<string>();

    for (let seed = 1; seed <= maxSeed; seed++) {
      const t0 = Date.now();
      const lvl = generateSokobanLevel(seed, diff);
      const dt = Date.now() - t0;
      totalMs += dt;
      if (dt > maxMs) maxMs = dt;
      if (lvl.par < minPar) minPar = lvl.par;
      if (lvl.par > maxPar) maxPar = lvl.par;
      templatesSeen.add(lvl.templateId);

      // Dimensions check
      assert(lvl.width === cfg.innerW + 2 && lvl.height === cfg.innerH + 2, `${diff} seed ${seed}: bad dimensions ${lvl.width}x${lvl.height}`);
      // Crate/goal count check
      assert(lvl.goals.length === lvl.initialCrates.length, `${diff} seed ${seed}: goals != crates`);
      assert(lvl.crateCount >= cfg.minCrates && lvl.crateCount <= cfg.maxCrates, `${diff} seed ${seed}: crateCount ${lvl.crateCount} out of range`);
      // Par range check
      assert(lvl.par >= cfg.minOpt && lvl.par <= cfg.maxOpt, `${diff} seed ${seed}: par ${lvl.par} not in [${cfg.minOpt}, ${cfg.maxOpt}]`);
      // Connectivity & border check
      checkConnectivity(lvl);
      // Determinism check
      const lvl2 = generateSokobanLevel(seed, diff);
      assert(
        lvl.initialWorker === lvl2.initialWorker &&
          lvl.par === lvl2.par &&
          lvl.goals.join(',') === lvl2.goals.join(',') &&
          lvl.initialCrates.join(',') === lvl2.initialCrates.join(','),
        `${diff} seed ${seed}: non-deterministic output`
      );
      // Exact replay check
      replaySolution(lvl);
      // Deadlock check on initial state
      assert(computeDeadlockedCrates(lvl, lvl.initialCrates).size === 0, `${diff} seed ${seed}: initial state has deadlocked crate`);
      // Hint works from start
      const hint = getSokobanHint(lvl, lvl.initialWorker, lvl.initialCrates);
      assert(hint !== null && hint.status === 'move', `${diff} seed ${seed}: start hint failed`);
      assert(hint.remainingPushes === lvl.par, `${diff} seed ${seed}: hint remainingPushes ${hint.remainingPushes} != par ${lvl.par}`);
    }

    const avgMs = totalMs / maxSeed;
    console.log(
      `[OK] ${diff.padEnd(8)} seeds=1..${String(maxSeed).padEnd(2)} | par=[${minPar}..${maxPar}] (target ${cfg.minOpt}..${cfg.maxOpt}) | avg=${avgMs.toFixed(1)}ms max=${maxMs}ms | templates=${templatesSeen.size}`
    );
  }

  testFreezeSoundness();
  console.log('[OK] Freeze pruning matches unpruned optimal A* on facil & medio seeds 1..5');
  console.log('[OK] Static deadlock, corner hint & walk BFS tests passed');
}

run();
