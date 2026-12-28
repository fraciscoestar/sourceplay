import { mulberry32 } from './rng';

export type DifficultyKey = 'facil' | 'medio' | 'dificil' | 'experto';

export interface DifficultyConfig {
  key: DifficultyKey;
  label: string;
  sub: string;
  size: number;
  numPucks: 1 | 2;
  boulderRatio: number;
  minOptimal: number;
  targetOptimal: number;
}

export const DIFF_ORDER: DifficultyKey[] = ['facil', 'medio', 'dificil', 'experto'];

export const DIFFICULTIES: Record<DifficultyKey, DifficultyConfig> = {
  facil: {
    key: 'facil',
    label: 'Fácil',
    sub: '6×6 · 1 ficha',
    size: 6,
    numPucks: 1,
    boulderRatio: 0.18,
    minOptimal: 5,
    targetOptimal: 6,
  },
  medio: {
    key: 'medio',
    label: 'Medio',
    sub: '8×8 · 1 ficha',
    size: 8,
    numPucks: 1,
    boulderRatio: 0.17,
    minOptimal: 7,
    targetOptimal: 9,
  },
  dificil: {
    key: 'dificil',
    label: 'Difícil',
    sub: '10×10 · 2 fichas',
    size: 10,
    numPucks: 2,
    boulderRatio: 0.16,
    minOptimal: 7,
    targetOptimal: 9,
  },
  experto: {
    key: 'experto',
    label: 'Experto',
    sub: '12×12 · 2 fichas',
    size: 12,
    numPucks: 2,
    boulderRatio: 0.15,
    minOptimal: 9,
    targetOptimal: 11,
  },
};

export type IceDir = 0 | 1 | 2 | 3; // 0: N, 1: E, 2: S, 3: W
export const DIR_NAMES = ['arriba', 'derecha', 'abajo', 'izquierda'] as const;
const DR = [-1, 0, 1, 0] as const;
const DC = [0, 1, 0, -1] as const;

export interface IcePuzzle {
  difficulty: DifficultyKey;
  size: number;
  numPucks: 1 | 2;
  walls: boolean[];
  startRed: number;
  startHelper: number | null;
  goalCell: number;
  optimalMoves: number;
  wallSlide: Int16Array;
}

export interface IceMove {
  puck: 0 | 1; // 0 = red, 1 = helper stopper
  dir: IceDir;
  from: number;
  to: number;
}

export interface IceSolveResult {
  solvable: boolean;
  moves: IceMove[];
}

export function buildWallSlideTable(size: number, walls: boolean[]): Int16Array {
  const total = size * size;
  const table = new Int16Array(total * 4);
  for (let idx = 0; idx < total; idx++) {
    const r = Math.floor(idx / size);
    const c = idx % size;
    for (let dir = 0; dir < 4; dir++) {
      if (walls[idx]) {
        table[idx * 4 + dir] = idx;
        continue;
      }
      let cr = r;
      let cc = c;
      while (true) {
        const nr = cr + DR[dir];
        const nc = cc + DC[dir];
        if (nr < 0 || nr >= size || nc < 0 || nc >= size) break;
        if (walls[nr * size + nc]) break;
        cr = nr;
        cc = nc;
      }
      table[idx * 4 + dir] = cr * size + cc;
    }
  }
  return table;
}

export function computeSlideTarget(
  puzzle: Pick<IcePuzzle, 'size' | 'wallSlide'>,
  from: number,
  blocker: number | null,
  dir: IceDir
): number {
  const { size, wallSlide } = puzzle;
  const wallStop = wallSlide[from * 4 + dir];
  if (blocker === null) return wallStop;

  const fr = Math.floor(from / size);
  const fc = from % size;
  const wr = Math.floor(wallStop / size);
  const wc = wallStop % size;
  const br = Math.floor(blocker / size);
  const bc = blocker % size;

  if (dir === 0 && fc === bc && wr <= br && br < fr) {
    return (br + 1) * size + fc;
  }
  if (dir === 1 && fr === br && fc < bc && bc <= wc) {
    return fr * size + (bc - 1);
  }
  if (dir === 2 && fc === bc && fr < br && br <= wr) {
    return (br - 1) * size + fc;
  }
  if (dir === 3 && fr === br && wc <= bc && bc < fc) {
    return fr * size + (bc + 1);
  }

  return wallStop;
}

function bfsRedOnlyDistances(
  size: number,
  wallSlide: Int16Array,
  startRed: number,
  staticHelper: number | null
): Int32Array {
  const total = size * size;
  const dist = new Int32Array(total);
  dist.fill(-1);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;
  dist[startRed] = 0;
  queue[tail++] = startRed;

  const br = staticHelper === null ? -1 : (staticHelper / size) | 0;
  const bc = staticHelper === null ? -1 : staticHelper - br * size;

  while (head < tail) {
    const cur = queue[head++];
    const nextDist = dist[cur] + 1;
    const base = cur * 4;
    const rr = (cur / size) | 0;
    const rc = cur - rr * size;
    for (let dir = 0; dir < 4; dir++) {
      let next = wallSlide[base + dir];
      if (staticHelper !== null) {
        const wr = (next / size) | 0;
        const wc = next - wr * size;
        if (dir === 0 && rc === bc && wr <= br && br < rr) next = (br + 1) * size + rc;
        else if (dir === 1 && rr === br && rc < bc && bc <= wc) next = rr * size + (bc - 1);
        else if (dir === 2 && rc === bc && rr < br && br <= wr) next = (br - 1) * size + rc;
        else if (dir === 3 && rr === br && wc <= bc && bc < rc) next = rr * size + (bc + 1);
      }
      if (next !== cur && dist[next] === -1) {
        dist[next] = nextDist;
        queue[tail++] = next;
      }
    }
  }

  return dist;
}

export function canSolveWithoutHelper(puzzle: IcePuzzle): boolean {
  return bfsRedOnlyDistances(puzzle.size, puzzle.wallSlide, puzzle.startRed, null)[puzzle.goalCell] !== -1;
}

export function canSolveWithRedOnly(puzzle: IcePuzzle): boolean {
  return bfsRedOnlyDistances(puzzle.size, puzzle.wallSlide, puzzle.startRed, puzzle.startHelper)[puzzle.goalCell] !== -1;
}

export function solveIcePuzzle(
  puzzle: IcePuzzle,
  redCell: number,
  helperCell: number | null
): IceSolveResult {
  const { size, numPucks, goalCell, wallSlide } = puzzle;
  if (redCell === goalCell) return { solvable: true, moves: [] };

  const total = size * size;

  if (numPucks === 1 || helperCell === null) {
    const dist = new Int32Array(total);
    const parent = new Int32Array(total);
    const parentDir = new Int8Array(total);
    dist.fill(-1);
    parent.fill(-1);
    const queue = new Int32Array(total);
    let head = 0;
    let tail = 0;

    dist[redCell] = 0;
    queue[tail++] = redCell;

    let found = false;
    while (head < tail) {
      const cur = queue[head++];
      const base = cur * 4;
      for (let dir = 0; dir < 4; dir++) {
        const next = wallSlide[base + dir];
        if (next === cur || dist[next] !== -1) continue;
        dist[next] = dist[cur] + 1;
        parent[next] = cur;
        parentDir[next] = dir;
        if (next === goalCell) {
          found = true;
          break;
        }
        queue[tail++] = next;
      }
      if (found) break;
    }

    if (!found) return { solvable: false, moves: [] };

    const moves: IceMove[] = [];
    let s = goalCell;
    while (parent[s] !== -1) {
      moves.push({
        puck: 0,
        dir: parentDir[s] as IceDir,
        from: parent[s],
        to: s,
      });
      s = parent[s];
    }
    moves.reverse();
    return { solvable: true, moves };
  }

  // 2-puck exact flat-array BFS
  const numStates = total * total;
  const dist = new Int32Array(numStates);
  const parent = new Int32Array(numStates);
  const parentAction = new Int8Array(numStates); // puck * 4 + dir
  const queue = new Int32Array(numStates);
  dist.fill(-1);
  parent.fill(-1);

  const startState = redCell * total + helperCell;
  let head = 0;
  let tail = 0;
  dist[startState] = 0;
  queue[tail++] = startState;

  let goalState = -1;

  while (head < tail) {
    const state = queue[head++];
    const r = (state / total) | 0;
    const h = state - r * total;
    const nextDist = dist[state] + 1;

    // Move puck 0 (red), blocked by helper h
    const rr = (r / size) | 0;
    const rc = r - rr * size;
    const hr = (h / size) | 0;
    const hc = h - hr * size;

    for (let dir = 0; dir < 4; dir++) {
      let nr = wallSlide[r * 4 + dir];
      const wr = (nr / size) | 0;
      const wc = nr - wr * size;
      if (dir === 0 && rc === hc && wr <= hr && hr < rr) nr = (hr + 1) * size + rc;
      else if (dir === 1 && rr === hr && rc < hc && hc <= wc) nr = rr * size + (hc - 1);
      else if (dir === 2 && rc === hc && rr < hr && hr <= wr) nr = (hr - 1) * size + rc;
      else if (dir === 3 && rr === hr && wc <= hc && hc < rc) nr = rr * size + (hc + 1);

      if (nr !== r) {
        const nextState = nr * total + h;
        if (dist[nextState] === -1) {
          dist[nextState] = nextDist;
          parent[nextState] = state;
          parentAction[nextState] = dir;
          if (nr === goalCell) {
            goalState = nextState;
            break;
          }
          queue[tail++] = nextState;
        }
      }
    }
    if (goalState !== -1) break;

    // Move puck 1 (helper), blocked by red r
    for (let dir = 0; dir < 4; dir++) {
      let nh = wallSlide[h * 4 + dir];
      const wr = (nh / size) | 0;
      const wc = nh - wr * size;
      if (dir === 0 && hc === rc && wr <= rr && rr < hr) nh = (rr + 1) * size + hc;
      else if (dir === 1 && hr === rr && hc < rc && rc <= wc) nh = hr * size + (rc - 1);
      else if (dir === 2 && hc === rc && hr < rr && rr <= wr) nh = (rr - 1) * size + hc;
      else if (dir === 3 && hr === rr && wc <= rc && rc < hc) nh = hr * size + (rc + 1);

      if (nh !== h) {
        const nextState = r * total + nh;
        if (dist[nextState] === -1) {
          dist[nextState] = nextDist;
          parent[nextState] = state;
          parentAction[nextState] = 4 + dir;
          queue[tail++] = nextState;
        }
      }
    }
  }

  if (goalState === -1) return { solvable: false, moves: [] };

  const moves: IceMove[] = [];
  let s = goalState;
  while (parent[s] !== -1) {
    const p = parent[s];
    const act = parentAction[s];
    const puck = (act >= 4 ? 1 : 0) as 0 | 1;
    const dir = (act & 3) as IceDir;
    const pr = (p / total) | 0;
    const ph = p - pr * total;
    const sr = (s / total) | 0;
    const sh = s - sr * total;
    moves.push({
      puck,
      dir,
      from: puck === 0 ? pr : ph,
      to: puck === 0 ? sr : sh,
    });
    s = p;
  }
  moves.reverse();
  return { solvable: true, moves };
}

export function getIceHint(
  puzzle: IcePuzzle,
  redCell: number,
  helperCell: number | null
): IceMove | null {
  const res = solveIcePuzzle(puzzle, redCell, helperCell);
  if (!res.solvable || res.moves.length === 0) return null;
  return res.moves[0];
}

export function buildIcePuzzleDefinition(
  difficulty: DifficultyKey,
  size: number,
  numPucks: 1 | 2,
  walls: boolean[],
  startRed: number,
  startHelper: number | null,
  goalCell: number
): IcePuzzle {
  const wallSlide = buildWallSlideTable(size, walls);
  const partial: IcePuzzle = {
    difficulty,
    size,
    numPucks,
    walls,
    startRed,
    startHelper,
    goalCell,
    optimalMoves: 0,
    wallSlide,
  };
  const sol = solveIcePuzzle(partial, startRed, startHelper);
  partial.optimalMoves = sol.solvable ? sol.moves.length : 0;
  return partial;
}

function createRandomWalls(size: number, ratio: number, rng: () => number): boolean[] {
  const total = size * size;
  const walls = new Array<boolean>(total).fill(false);
  const targetWalls = Math.floor(total * ratio);
  let placed = 0;

  // Avoid isolating single border cells with walls too aggressively
  let tries = 0;
  while (placed < targetWalls && tries < targetWalls * 6) {
    tries++;
    const idx = Math.floor(rng() * total);
    if (walls[idx]) continue;
    const r = Math.floor(idx / size);
    const c = idx % size;
    // Slight preference away from outer corners so boards stay open and kinetic
    if ((r === 0 || r === size - 1) && (c === 0 || c === size - 1) && rng() < 0.7) continue;
    walls[idx] = true;
    placed++;
  }
  return walls;
}

function pickOpenCell(walls: boolean[], rng: () => number, exclude: number): number {
  const total = walls.length;
  const open: number[] = [];
  for (let i = 0; i < total; i++) {
    if (!walls[i] && i !== exclude) open.push(i);
  }
  if (open.length === 0) return -1;
  return open[Math.floor(rng() * open.length)];
}

export function generateIcePuzzle(seed: number, diffKey: DifficultyKey): IcePuzzle {
  const cfg = DIFFICULTIES[diffKey];
  const { size, numPucks, boulderRatio, minOptimal, targetOptimal } = cfg;
  const total = size * size;
  const rng = mulberry32(seed ^ (size * 0x85ebca6b) ^ (numPucks * 0xc2b2ae35));

  if (numPucks === 1) {
    let best: IcePuzzle | null = null;
    for (let attempt = 0; attempt < 80; attempt++) {
      const walls = createRandomWalls(size, boulderRatio, rng);
      const startRed = pickOpenCell(walls, rng, -1);
      if (startRed === -1) continue;
      const wallSlide = buildWallSlideTable(size, walls);
      const dist = bfsRedOnlyDistances(size, wallSlide, startRed, null);

      let maxD = 0;
      const maxCells: number[] = [];
      for (let i = 0; i < total; i++) {
        if (i === startRed || walls[i] || dist[i] === -1) continue;
        if (dist[i] > maxD) {
          maxD = dist[i];
          maxCells.length = 0;
          maxCells.push(i);
        } else if (dist[i] === maxD) {
          maxCells.push(i);
        }
      }
      if (maxCells.length === 0 || maxD < 2) continue;

      const goalCell = maxCells[Math.floor(rng() * maxCells.length)];
      const cand: IcePuzzle = {
        difficulty: diffKey,
        size,
        numPucks: 1,
        walls,
        startRed,
        startHelper: null,
        goalCell,
        optimalMoves: maxD,
        wallSlide,
      };

      if (maxD >= targetOptimal) {
        return cand;
      }
      if (!best || maxD > best.optimalMoves) {
        best = cand;
      }
    }
    if (best) return best;
  }

  // 2-puck Ricochet generation: goal MUST be strictly unsolvable without moving the helper puck
  let bestStrict: IcePuzzle | null = null;
  let bestStrictOpt = -1;
  let bestFallback: IcePuzzle | null = null;

  const numStates = total * total;
  const dist2 = new Int32Array(numStates);
  const queue = new Int32Array(numStates);
  const bestForRed = new Int32Array(total);

  for (let attempt = 0; attempt < 100; attempt++) {
    const walls = createRandomWalls(size, boulderRatio, rng);
    const startRed = pickOpenCell(walls, rng, -1);
    const startHelper = pickOpenCell(walls, rng, startRed);
    if (startRed === -1 || startHelper === -1) continue;

    const wallSlide = buildWallSlideTable(size, walls);
    const distAlone = bfsRedOnlyDistances(size, wallSlide, startRed, null);
    const distStatic = bfsRedOnlyDistances(size, wallSlide, startRed, startHelper);

    // Full 2-puck BFS tracking min moves for each red landing cell
    dist2.fill(-1);
    bestForRed.fill(-1);

    const startState = startRed * total + startHelper;
    let head = 0;
    let tail = 0;
    dist2[startState] = 0;
    bestForRed[startRed] = 0;
    queue[tail++] = startState;

    // Limit queue expansion only if an unusually huge empty board appears (12x12 max is 20736)
    while (head < tail) {
      const state = queue[head++];
      const d = dist2[state];
      if (d >= targetOptimal + 12) continue;

      const r = (state / total) | 0;
      const h = state - r * total;
      const nextDist = d + 1;

      const rr = (r / size) | 0;
      const rc = r - rr * size;
      const hr = (h / size) | 0;
      const hc = h - hr * size;

      // Move red puck (0)
      for (let dir = 0; dir < 4; dir++) {
        let nr = wallSlide[r * 4 + dir];
        const wr = (nr / size) | 0;
        const wc = nr - wr * size;
        if (dir === 0 && rc === hc && wr <= hr && hr < rr) nr = (hr + 1) * size + rc;
        else if (dir === 1 && rr === hr && rc < hc && hc <= wc) nr = rr * size + (hc - 1);
        else if (dir === 2 && rc === hc && rr < hr && hr <= wr) nr = (hr - 1) * size + rc;
        else if (dir === 3 && rr === hr && wc <= hc && hc < rc) nr = rr * size + (hc + 1);

        if (nr !== r) {
          const ns = nr * total + h;
          if (dist2[ns] === -1) {
            dist2[ns] = nextDist;
            if (bestForRed[nr] === -1) bestForRed[nr] = nextDist;
            queue[tail++] = ns;
          }
        }
      }

      // Move helper puck (1)
      for (let dir = 0; dir < 4; dir++) {
        let nh = wallSlide[h * 4 + dir];
        const wr = (nh / size) | 0;
        const wc = nh - wr * size;
        if (dir === 0 && hc === rc && wr <= rr && rr < hr) nh = (rr + 1) * size + hc;
        else if (dir === 1 && hr === rr && hc < rc && rc <= wc) nh = hr * size + (rc - 1);
        else if (dir === 2 && hc === rc && hr < rr && rr <= wr) nh = (rr - 1) * size + hc;
        else if (dir === 3 && hr === rr && wc <= rc && rc < hc) nh = hr * size + (rc + 1);

        if (nh !== h) {
          const ns = r * total + nh;
          if (dist2[ns] === -1) {
            dist2[ns] = nextDist;
            queue[tail++] = ns;
          }
        }
      }
    }

    // Score candidate goals strictly unsolvable both without helper and with stationary helper
    let chosenGoal = -1;
    let chosenDist = -1;
    const minNeeded = attempt < 45 ? minOptimal : Math.max(4, minOptimal - 2);

    for (let r = 0; r < total; r++) {
      if (r === startRed || r === startHelper || walls[r]) continue;
      if (distAlone[r] !== -1 || distStatic[r] !== -1) continue;
      const d2 = bestForRed[r];
      if (d2 < minNeeded) continue;

      if (d2 > chosenDist || (d2 === chosenDist && rng() < 0.35)) {
        chosenGoal = r;
        chosenDist = d2;
      }
    }

    if (chosenGoal !== -1) {
      const cand: IcePuzzle = {
        difficulty: diffKey,
        size,
        numPucks: 2,
        walls,
        startRed,
        startHelper,
        goalCell: chosenGoal,
        optimalMoves: chosenDist,
        wallSlide,
      };
      const verified = solveIcePuzzle(cand, startRed, startHelper);
      if (verified.solvable && verified.moves.some((m) => m.puck === 1) && verified.moves.some((m) => m.puck === 0)) {
        cand.optimalMoves = verified.moves.length;
        if (cand.optimalMoves >= targetOptimal) {
          return cand;
        }
        if (cand.optimalMoves > bestStrictOpt) {
          bestStrictOpt = cand.optimalMoves;
          bestStrict = cand;
        }
      }
    }

    // Track best strict fallback (still strictly requires moving the helper puck)
    let fbGoal = -1;
    let fbDist = 0;
    for (let r = 0; r < total; r++) {
      if (r === startRed || r === startHelper || walls[r]) continue;
      if (distAlone[r] !== -1 || distStatic[r] !== -1) continue;
      if (bestForRed[r] > fbDist) {
        fbDist = bestForRed[r];
        fbGoal = r;
      }
    }
    if (fbGoal !== -1 && fbDist >= 2 && (!bestFallback || fbDist > bestFallback.optimalMoves)) {
      bestFallback = {
        difficulty: diffKey,
        size,
        numPucks: 2,
        walls,
        startRed,
        startHelper,
        goalCell: fbGoal,
        optimalMoves: fbDist,
        wallSlide,
      };
    }
  }

  if (bestStrict) return bestStrict;
  if (bestFallback) return bestFallback;

  // Absolute deterministic safety board (never reached in practice)
  const walls = new Array<boolean>(total).fill(false);
  if (numPucks === 2) {
    walls[2 * size] = true; // (2, 0)
    walls[2 * size + 3] = true; // (2, 3)
    return buildIcePuzzleDefinition(diffKey, size, numPucks, walls, 0, 3, size + 2);
  }
  walls[size + 2] = true;
  walls[2 * size + 1] = true;
  return buildIcePuzzleDefinition(diffKey, size, numPucks, walls, 0, null, total - 1);
}
