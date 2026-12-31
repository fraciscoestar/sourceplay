import { mulberry32 } from './rng';

export type DifficultyKey = 'facil' | 'medio' | 'dificil' | 'experto';

export interface DifficultyConfig {
  key: DifficultyKey;
  label: string;
  sub: string;
  innerW: number;
  innerH: number;
  minCrates: number;
  maxCrates: number;
  minOpt: number;
  maxOpt: number;
  maxFloor: number;
}

export const DIFF_ORDER: DifficultyKey[] = ['facil', 'medio', 'dificil', 'experto'];

export const DIFFICULTIES: Record<DifficultyKey, DifficultyConfig> = {
  facil: {
    key: 'facil',
    label: 'Fácil',
    sub: '6×6 · 2 cajas',
    innerW: 6,
    innerH: 6,
    minCrates: 2,
    maxCrates: 2,
    minOpt: 6,
    maxOpt: 12,
    maxFloor: 32,
  },
  medio: {
    key: 'medio',
    label: 'Medio',
    sub: '7×7 · 3 cajas',
    innerW: 7,
    innerH: 7,
    minCrates: 3,
    maxCrates: 3,
    minOpt: 12,
    maxOpt: 22,
    maxFloor: 40,
  },
  dificil: {
    key: 'dificil',
    label: 'Difícil',
    sub: '8×7 · 3–4 cajas',
    innerW: 8,
    innerH: 7,
    minCrates: 3,
    maxCrates: 4,
    minOpt: 18,
    maxOpt: 32,
    maxFloor: 44,
  },
  experto: {
    key: 'experto',
    label: 'Experto',
    sub: '9×8 · 4–5 cajas',
    innerW: 9,
    innerH: 8,
    minCrates: 4,
    maxCrates: 5,
    minOpt: 25,
    maxOpt: 42,
    maxFloor: 56,
  },
};

export type Dir = 0 | 1 | 2 | 3; // 0: U, 1: D, 2: L, 3: R
export const DIR_DR: readonly number[] = [-1, 1, 0, 0];
export const DIR_DC: readonly number[] = [0, 0, -1, 1];
export const DIR_ARROWS: readonly string[] = ['↑', '↓', '←', '→'];
export const DIR_LABELS: readonly string[] = ['arriba', 'abajo', 'izquierda', 'derecha'];

export interface PushMove {
  from: number;
  to: number;
  dir: Dir;
}

export interface SokobanLevel {
  width: number;
  height: number;
  walls: Uint8Array;
  goals: number[];
  goalMask: Uint8Array;
  initialCrates: number[];
  initialWorker: number;
  par: number;
  solutionPushes: PushMove[];
  staticDeadlocks: Uint8Array;
  goalDists: Int32Array[];
  crateCount: number;
  floorCount: number;
  templateId: string;
}

export type SokobanHint =
  | {
      status: 'move';
      from: number;
      to: number;
      dir: Dir;
      remainingPushes: number;
      message: string;
    }
  | {
      status: 'deadlock';
      message: string;
    };

export interface StepResult {
  moved: boolean;
  pushed: boolean;
  worker: number;
  crates: number[];
  pushedFrom?: number;
  pushedTo?: number;
}

export interface PushSideOption {
  dir: Dir;
  standCell: number;
  toCell: number;
  walkPath: number[];
}

interface RoomTemplate {
  id: string;
  rows: string[];
  curatedGoals?: number[][]; // list of [r, c] sets in interior coords
}

const INF = 1_000_000;

// Architectural interior templates (outer frame of walls is wrapped automatically).
const TEMPLATES: Record<DifficultyKey, RoomTemplate[]> = {
  facil: [
    {
      id: 'f-pillar',
      rows: [
        '#.....',
        '...#..',
        '......',
        '..##..',
        '......',
        '#....#',
      ],
    },
    {
      id: 'f-bays',
      rows: [
        '......',
        '.#..#.',
        '......',
        '...#..',
        '#.....',
        '##..##',
      ],
    },
    {
      id: 'f-lroom',
      rows: [
        '##....',
        '#.....',
        '..##..',
        '......',
        '....#.',
        '......',
      ],
    },
    {
      id: 'f-court',
      rows: [
        '......',
        '..#...',
        '..#...',
        '....#.',
        '.#....',
        '......',
      ],
    },
    {
      id: 'f-alcove',
      rows: [
        '#....#',
        '......',
        '.##...',
        '......',
        '...##.',
        '......',
      ],
    },
    {
      id: 'f-split',
      rows: [
        '......',
        '.#.#..',
        '......',
        '......',
        '..#.#.',
        '#....#',
      ],
    },
    {
      id: 'f-dock',
      rows: [
        '###...',
        '......',
        '..#...',
        '......',
        '...#..',
        '...###',
      ],
    },
    {
      id: 'f-vault',
      rows: [
        '....##',
        '.#....',
        '......',
        '..##..',
        '......',
        '##....',
      ],
    },
  ],
  medio: [
    {
      id: 'm-lab',
      rows: [
        '.......',
        '.#.#.#.',
        '.......',
        '.#.#.#.',
        '.......',
        '.#.#.#.',
        '.......',
      ],
      curatedGoals: [[0, 0], [0, 6], [6, 3]],
    },
    {
      id: 'm-pier',
      rows: [
        '.......',
        '.##.##.',
        '.......',
        '...#...',
        '.......',
        '.##.##.',
        '.......',
      ],
      curatedGoals: [[0, 0], [0, 6], [6, 3]],
    },
    {
      id: 'm-bays',
      rows: [
        '.......',
        '.##.#..',
        '.......',
        '..#..#.',
        '.#..#..',
        '.......',
        '##...##',
      ],
      curatedGoals: [[0, 0], [0, 6], [4, 0]],
    },
    {
      id: 'm-hall',
      rows: [
        '.......',
        '.#.##..',
        '.......',
        '.#..#..',
        '.......',
        '..##.#.',
        '.......',
      ],
      curatedGoals: [[0, 0], [0, 6], [6, 6]],
    },
    {
      id: 'm-cross',
      rows: [
        '#.....#',
        '.......',
        '.##.#..',
        '.......',
        '..#.##.',
        '.......',
        '#.....#',
      ],
      curatedGoals: [[0, 1], [3, 6], [6, 5]],
    },
    {
      id: 'm-dock',
      rows: [
        '.......',
        '.#..##.',
        '.......',
        '..##...',
        '.......',
        '.##..#.',
        '.......',
      ],
      curatedGoals: [[0, 0], [6, 0], [0, 6]],
    },
    {
      id: 'm-split',
      rows: [
        '.......',
        '.##..#.',
        '.......',
        '.#.#.#.',
        '.......',
        '.#..##.',
        '.......',
      ],
      curatedGoals: [[0, 0], [6, 6], [0, 6]],
    },
    {
      id: 'm-depot',
      rows: [
        '.......',
        '..###..',
        '.......',
        '.#...#.',
        '.......',
        '.#.#.#.',
        '.......',
      ],
      curatedGoals: [[0, 0], [0, 6], [6, 3]],
    },
  ],
  dificil: [
    {
      id: 'd-lab',
      rows: [
        '........',
        '.##..##.',
        '........',
        '.#.##.#.',
        '........',
        '.##..##.',
        '........',
      ],
      curatedGoals: [[0, 0], [0, 7], [6, 0], [6, 7]],
    },
    {
      id: 'd-cross',
      rows: [
        '........',
        '.#.##.#.',
        '........',
        '..#..#..',
        '........',
        '.##..##.',
        '........',
      ],
      curatedGoals: [[0, 0], [0, 7], [6, 0], [6, 7]],
    },
    {
      id: 'd-bays',
      rows: [
        '........',
        '.##..#..',
        '........',
        '.#.##.#.',
        '........',
        '..#..##.',
        '........',
      ],
      curatedGoals: [[0, 0], [0, 7], [6, 0], [6, 7]],
    },
    {
      id: 'd-vault',
      rows: [
        '........',
        '.###.##.',
        '........',
        '.#...#..',
        '........',
        '.##.###.',
        '........',
      ],
      curatedGoals: [[0, 0], [0, 7], [6, 0], [6, 7]],
    },
    {
      id: 'd-silo',
      rows: [
        '........',
        '.#.#.#..',
        '........',
        '..####..',
        '........',
        '..#.#.#.',
        '........',
      ],
      curatedGoals: [[0, 0], [0, 7], [6, 0], [6, 7]],
    },
    {
      id: 'd-hall',
      rows: [
        '........',
        '.##.#.#.',
        '........',
        '.#....#.',
        '........',
        '.#.#.##.',
        '........',
      ],
      curatedGoals: [[0, 0], [0, 7], [6, 0], [6, 7]],
    },
    {
      id: 'd-twin',
      rows: [
        '........',
        '.#.##.#.',
        '........',
        '.#.##.#.',
        '........',
        '.#.##.#.',
        '........',
      ],
      curatedGoals: [[0, 0], [0, 7], [6, 0], [6, 7]],
    },
    {
      id: 'd-wing3',
      rows: [
        '........',
        '.###.###',
        '........',
        '##..#..#',
        '........',
        '.##..##.',
        '........',
      ],
      curatedGoals: [[0, 0], [0, 7], [6, 3]],
    },
  ],
  experto: [
    {
      id: 'e-baffles5',
      rows: [
        '.........',
        '.###.###.',
        '.........',
        '##..#..##',
        '.........',
        '.#.#.#.#.',
        '.........',
        '.........',
      ],
      curatedGoals: [[0, 0], [0, 8], [7, 0], [7, 8], [7, 4]],
    },
    {
      id: 'e-maze4',
      rows: [
        '.........',
        '###.#.###',
        '.........',
        '.##.#.##.',
        '.........',
        '###...###',
        '#.......#',
        '###...###',
      ],
      curatedGoals: [[0, 0], [0, 8], [6, 1], [6, 7]],
    },
    {
      id: 'e-corners5',
      rows: [
        '.........',
        '.#.#.#.#.',
        '.........',
        '..#...#..',
        '..#...#..',
        '.........',
        '.#.#.#.#.',
        '.........',
      ],
      curatedGoals: [[0, 0], [0, 8], [7, 0], [7, 8], [0, 4]],
    },
    {
      id: 'e-lab4',
      rows: [
        '.........',
        '.##...##.',
        '....#....',
        '.#..#..#.',
        '.#.....#.',
        '....#....',
        '.##...##.',
        '.........',
      ],
      curatedGoals: [[0, 0], [0, 8], [7, 0], [7, 8]],
    },
    {
      id: 'e-gates4',
      rows: [
        '.........',
        '.#.##..#.',
        '.........',
        '##..#..##',
        '...#.#...',
        '.#.....#.',
        '.##.#.##.',
        '.........',
      ],
      curatedGoals: [[0, 0], [0, 8], [7, 0], [7, 8]],
    },
    {
      id: 'e-tiers5',
      rows: [
        '.........',
        '.##.#.##.',
        '.........',
        '.#..#..#.',
        '.........',
        '.##.#.##.',
        '.........',
        '..#...#..',
      ],
      curatedGoals: [[0, 0], [0, 8], [7, 0], [7, 8], [0, 4]],
    },
    {
      id: 'e-cross5',
      rows: [
        '.........',
        '.#.##.#.#',
        '.........',
        '.##...##.',
        '.........',
        '.#.#.#.#.',
        '.........',
        '.##...##.',
      ],
      curatedGoals: [[0, 0], [0, 8], [7, 0], [7, 8], [4, 4]],
    },
    {
      id: 'e-depot5',
      rows: [
        '.........',
        '.###.###.',
        '.........',
        '.#..#..#.',
        '.#..#..#.',
        '.........',
        '.###.###.',
        '.........',
      ],
      curatedGoals: [[0, 0], [0, 8], [7, 0], [7, 8], [7, 4]],
    },
  ],
};

function sortSmall(arr: number[]): void {
  for (let i = 1; i < arr.length; i++) {
    const v = arr[i];
    let j = i - 1;
    while (j >= 0 && arr[j] > v) {
      arr[j + 1] = arr[j];
      j--;
    }
    arr[j + 1] = v;
  }
}

function packCratesAndReach(crates: number[], minReach: number): number {
  let key = minReach;
  for (let i = crates.length - 1; i >= 0; i--) {
    key = key * 128 + crates[i];
  }
  return key;
}

function isFloorConnected(walls: Uint8Array, width: number, height: number): number {
  const total = width * height;
  let first = -1;
  let count = 0;
  for (let i = 0; i < total; i++) {
    if (walls[i] === 0) {
      if (first === -1) first = i;
      count++;
    }
  }
  if (count === 0) return 0;
  const seen = new Uint8Array(total);
  const q = new Int32Array(total);
  let head = 0;
  let tail = 0;
  seen[first] = 1;
  q[tail++] = first;
  while (head < tail) {
    const cur = q[head++];
    const r = Math.floor(cur / width);
    const c = cur % width;
    if (r > 0 && walls[cur - width] === 0 && !seen[cur - width]) {
      seen[cur - width] = 1;
      q[tail++] = cur - width;
    }
    if (r < height - 1 && walls[cur + width] === 0 && !seen[cur + width]) {
      seen[cur + width] = 1;
      q[tail++] = cur + width;
    }
    if (c > 0 && walls[cur - 1] === 0 && !seen[cur - 1]) {
      seen[cur - 1] = 1;
      q[tail++] = cur - 1;
    }
    if (c < width - 1 && walls[cur + 1] === 0 && !seen[cur + 1]) {
      seen[cur + 1] = 1;
      q[tail++] = cur + 1;
    }
  }
  return tail === count ? count : -1;
}

export function computeStaticDeadlocksAndDists(
  width: number,
  height: number,
  walls: Uint8Array,
  goals: number[]
): { staticDeadlocks: Uint8Array; goalDists: Int32Array[] } {
  const total = width * height;
  const dOffset = [-width, width, -1, 1];
  const goalDists: Int32Array[] = [];
  const reachableFromAny = new Uint8Array(total);
  const q = new Int32Array(total);

  for (let gi = 0; gi < goals.length; gi++) {
    const g = goals[gi];
    const dist = new Int32Array(total);
    dist.fill(INF);
    let head = 0;
    let tail = 0;
    dist[g] = 0;
    reachableFromAny[g] = 1;
    q[tail++] = g;
    while (head < tail) {
      const p = q[head++];
      const nd = dist[p] + 1;
      for (let d = 0; d < 4; d++) {
        // Pull crate from p back to prevCrate = p - offset; worker must stand at p - 2*offset.
        const off = dOffset[d];
        const prevCrate = p - off;
        const prevWorker = prevCrate - off;
        if (prevCrate < 0 || prevCrate >= total || prevWorker < 0 || prevWorker >= total) continue;
        // Row-wrap guard since outer frame is always walls, but stay safe for unit tests.
        const pr = Math.floor(p / width);
        const pc = p % width;
        const pcr = pr - DIR_DR[d];
        const pcc = pc - DIR_DC[d];
        const pwr = pcr - DIR_DR[d];
        const pwc = pcc - DIR_DC[d];
        if (pcr < 0 || pcr >= height || pcc < 0 || pcc >= width) continue;
        if (pwr < 0 || pwr >= height || pwc < 0 || pwc >= width) continue;
        if (walls[prevCrate] === 1 || walls[prevWorker] === 1) continue;
        if (dist[prevCrate] > nd) {
          dist[prevCrate] = nd;
          reachableFromAny[prevCrate] = 1;
          q[tail++] = prevCrate;
        }
      }
    }
    goalDists.push(dist);
  }

  const staticDeadlocks = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    if (walls[i] === 0 && reachableFromAny[i] === 0) {
      staticDeadlocks[i] = 1;
    }
  }
  return { staticDeadlocks, goalDists };
}

function isFrozenCrate(
  cell: number,
  width: number,
  walls: Uint8Array,
  staticDeadlocks: Uint8Array,
  crateMark: Int32Array,
  crateStamp: number,
  visited: Uint8Array
): boolean {
  visited[cell] = 1;

  // Horizontal axis blocked?
  const l = cell - 1;
  const r = cell + 1;
  let blockedH = false;
  if (walls[l] === 1 || walls[r] === 1) {
    blockedH = true;
  } else if (staticDeadlocks[l] === 1 && staticDeadlocks[r] === 1) {
    blockedH = true;
  } else if (crateMark[l] === crateStamp) {
    if (visited[l] === 1 || isFrozenCrate(l, width, walls, staticDeadlocks, crateMark, crateStamp, visited)) {
      blockedH = true;
    }
  } else if (crateMark[r] === crateStamp) {
    if (visited[r] === 1 || isFrozenCrate(r, width, walls, staticDeadlocks, crateMark, crateStamp, visited)) {
      blockedH = true;
    }
  }

  if (!blockedH) {
    visited[cell] = 0;
    return false;
  }

  // Vertical axis blocked?
  const u = cell - width;
  const d = cell + width;
  let blockedV = false;
  if (walls[u] === 1 || walls[d] === 1) {
    blockedV = true;
  } else if (staticDeadlocks[u] === 1 && staticDeadlocks[d] === 1) {
    blockedV = true;
  } else if (crateMark[u] === crateStamp) {
    if (visited[u] === 1 || isFrozenCrate(u, width, walls, staticDeadlocks, crateMark, crateStamp, visited)) {
      blockedV = true;
    }
  } else if (crateMark[d] === crateStamp) {
    if (visited[d] === 1 || isFrozenCrate(d, width, walls, staticDeadlocks, crateMark, crateStamp, visited)) {
      blockedV = true;
    }
  }

  visited[cell] = 0;
  return blockedV;
}

function hasAnyDeadlock(
  crates: number[],
  pushedIdx: number,
  width: number,
  walls: Uint8Array,
  goalMask: Uint8Array,
  staticDeadlocks: Uint8Array,
  crateMark: Int32Array,
  crateStamp: number,
  visited: Uint8Array
): boolean {
  const c = crates[pushedIdx];
  if (goalMask[c] === 0 && staticDeadlocks[c] === 1) return true;

  // Quick 2x2 block check around the newly pushed crate.
  const offsets = [
    [0, 1, width, width + 1],
    [-1, 0, width - 1, width],
    [-width, -width + 1, 0, 1],
    [-width - 1, -width, -1, 0],
  ];
  for (let o = 0; o < 4; o++) {
    const sq = offsets[o];
    let allBlocked = true;
    let unparked = false;
    for (let j = 0; j < 4; j++) {
      const idx = c + sq[j];
      if (walls[idx] === 1) continue;
      if (crateMark[idx] === crateStamp) {
        if (goalMask[idx] === 0) unparked = true;
        continue;
      }
      allBlocked = false;
      break;
    }
    if (allBlocked && unparked) return true;
  }

  // Recursive freeze check on non-goal crate that moved or any adjacent non-goal crate.
  if (goalMask[c] === 0 && isFrozenCrate(c, width, walls, staticDeadlocks, crateMark, crateStamp, visited)) {
    return true;
  }
  const adj = [c - 1, c + 1, c - width, c + width];
  for (let a = 0; a < 4; a++) {
    const n = adj[a];
    if (crateMark[n] === crateStamp && goalMask[n] === 0) {
      if (isFrozenCrate(n, width, walls, staticDeadlocks, crateMark, crateStamp, visited)) {
        return true;
      }
    }
  }
  return false;
}

export function computeDeadlockedCrates(
  level: Pick<SokobanLevel, 'width' | 'height' | 'walls' | 'goalMask' | 'staticDeadlocks'>,
  crates: number[]
): Set<number> {
  const total = level.width * level.height;
  const crateMark = new Int32Array(total);
  const visited = new Uint8Array(total);
  const dead = new Set<number>();
  for (let i = 0; i < crates.length; i++) crateMark[crates[i]] = 1;

  for (let i = 0; i < crates.length; i++) {
    const c = crates[i];
    if (level.goalMask[c] === 1) continue;
    if (level.staticDeadlocks[c] === 1) {
      dead.add(c);
      continue;
    }
    if (isFrozenCrate(c, level.width, level.walls, level.staticDeadlocks, crateMark, 1, visited)) {
      dead.add(c);
    }
  }
  return dead;
}

// Exact minimum-weight bipartite matching via bitmask DP (k <= 5 -> <= 32 states).
function matchingHeuristic(crates: number[], goalDists: Int32Array[], dpBuf: Int32Array): number {
  const k = crates.length;
  const full = 1 << k;
  dpBuf[0] = 0;
  for (let mask = 1; mask < full; mask++) {
    let bits = 0;
    let t = mask;
    while (t) {
      bits++;
      t &= t - 1;
    }
    const cratePos = crates[bits - 1];
    let best = INF;
    for (let g = 0; g < k; g++) {
      if ((mask & (1 << g)) !== 0) {
        const d = goalDists[g][cratePos];
        if (d >= INF) continue;
        const cand = dpBuf[mask ^ (1 << g)] + d;
        if (cand < best) best = cand;
      }
    }
    dpBuf[mask] = best;
  }
  return dpBuf[full - 1];
}

export function solveOptimalPushes(
  level: Pick<SokobanLevel, 'width' | 'height' | 'walls' | 'goals' | 'goalMask' | 'staticDeadlocks' | 'goalDists'>,
  startWorker: number,
  startCrates: number[],
  nodeCap = 35_000,
  useFreezePruning = true
): PushMove[] | null {
  const { width, height, walls, goalMask, staticDeadlocks, goalDists } = level;
  const total = width * height;
  const k = startCrates.length;
  if (k === 0) return [];
  if (k !== level.goals.length || k > 5 || total >= 128) return null;

  const dOff = [-width, width, -1, 1];
  const initCrates = startCrates.slice();
  sortSmall(initCrates);

  // Check if already solved.
  let initSolved = true;
  for (let i = 0; i < k; i++) {
    if (goalMask[initCrates[i]] === 0) {
      initSolved = false;
      break;
    }
  }
  if (initSolved) return [];

  const dpBuf = new Int32Array(1 << k);
  const initH = matchingHeuristic(initCrates, goalDists, dpBuf);
  if (initH >= INF) return null;

  const maxNodes = nodeCap + 4;
  const nodeCrates = new Uint8Array(maxNodes * k);
  const nodeG = new Uint16Array(maxNodes);
  const nodeParent = new Int32Array(maxNodes);
  const nodePushFrom = new Uint8Array(maxNodes);
  const nodePushTo = new Uint8Array(maxNodes);
  const nodePushDir = new Uint8Array(maxNodes);
  const nodeWorker = new Uint8Array(maxNodes);

  const reachMark = new Int32Array(total);
  const crateMark = new Int32Array(total);
  const childReachMark = new Int32Array(total);
  const childCrateMark = new Int32Array(total);
  const visitedFreeze = new Uint8Array(total);
  const bfsQ = new Int32Array(total);
  let reachStamp = 0;
  let crateStamp = 0;
  let childReachStamp = 0;
  let childCrateStamp = 0;

  function floodReach(worker: number, cratesArr: number[] | Uint8Array, offset: number): number {
    reachStamp++;
    crateStamp++;
    for (let i = 0; i < k; i++) {
      crateMark[cratesArr[offset + i]] = crateStamp;
    }
    let head = 0;
    let tail = 0;
    reachMark[worker] = reachStamp;
    bfsQ[tail++] = worker;
    let minReach = worker;
    while (head < tail) {
      const cur = bfsQ[head++];
      if (cur < minReach) minReach = cur;
      const u = cur - width;
      if (walls[u] === 0 && crateMark[u] !== crateStamp && reachMark[u] !== reachStamp) {
        reachMark[u] = reachStamp;
        bfsQ[tail++] = u;
      }
      const d = cur + width;
      if (walls[d] === 0 && crateMark[d] !== crateStamp && reachMark[d] !== reachStamp) {
        reachMark[d] = reachStamp;
        bfsQ[tail++] = d;
      }
      const l = cur - 1;
      if (walls[l] === 0 && crateMark[l] !== crateStamp && reachMark[l] !== reachStamp) {
        reachMark[l] = reachStamp;
        bfsQ[tail++] = l;
      }
      const r = cur + 1;
      if (walls[r] === 0 && crateMark[r] !== crateStamp && reachMark[r] !== reachStamp) {
        reachMark[r] = reachStamp;
        bfsQ[tail++] = r;
      }
    }
    return minReach;
  }

  // Initial deadlock check.
  floodReach(startWorker, initCrates, 0);
  if (useFreezePruning) {
    for (let i = 0; i < k; i++) {
      if (hasAnyDeadlock(initCrates, i, width, walls, goalMask, staticDeadlocks, crateMark, crateStamp, visitedFreeze)) {
        return null;
      }
    }
  } else {
    for (let i = 0; i < k; i++) {
      if (goalMask[initCrates[i]] === 0 && staticDeadlocks[initCrates[i]] === 1) return null;
    }
  }

  // Min-heap of node IDs ordered by priority = (f << 8) + (255 - g).
  const heapCap = maxNodes * 2 + 16;
  const heapNode = new Int32Array(heapCap);
  const heapPrio = new Int32Array(heapCap);
  let heapSize = 0;

  function heapPush(nodeId: number, prio: number): void {
    let idx = heapSize++;
    if (idx >= heapNode.length) return;
    heapNode[idx] = nodeId;
    heapPrio[idx] = prio;
    while (idx > 0) {
      const p = (idx - 1) >> 1;
      if (heapPrio[p] <= heapPrio[idx]) break;
      const tn = heapNode[p];
      const tp = heapPrio[p];
      heapNode[p] = heapNode[idx];
      heapPrio[p] = heapPrio[idx];
      heapNode[idx] = tn;
      heapPrio[idx] = tp;
      idx = p;
    }
  }

  function heapPop(): number {
    const top = heapNode[0];
    heapSize--;
    if (heapSize > 0) {
      heapNode[0] = heapNode[heapSize];
      heapPrio[0] = heapPrio[heapSize];
      let idx = 0;
      while (true) {
        const l = (idx << 1) + 1;
        const r = l + 1;
        let smallest = idx;
        if (l < heapSize && heapPrio[l] < heapPrio[smallest]) smallest = l;
        if (r < heapSize && heapPrio[r] < heapPrio[smallest]) smallest = r;
        if (smallest === idx) break;
        const tn = heapNode[idx];
        const tp = heapPrio[idx];
        heapNode[idx] = heapNode[smallest];
        heapPrio[idx] = heapPrio[smallest];
        heapNode[smallest] = tn;
        heapPrio[smallest] = tp;
        idx = smallest;
      }
    }
    return top;
  }

  const bestG = new Map<number, number>();
  const nodeKey = new Float64Array(maxNodes);
  let nodeCount = 0;

  const initMinReach = floodReach(startWorker, initCrates, 0);
  const initKey = packCratesAndReach(initCrates, initMinReach);
  for (let i = 0; i < k; i++) nodeCrates[i] = initCrates[i];
  nodeG[0] = 0;
  nodeParent[0] = -1;
  nodeWorker[0] = startWorker;
  nodeKey[0] = initKey;
  nodeCount = 1;
  bestG.set(initKey, 0);
  heapPush(0, (initH << 8) + 255);

  const curCrates = new Array<number>(k);
  const nextCrates = new Array<number>(k);
  let expanded = 0;

  while (heapSize > 0) {
    const curId = heapPop();
    const curG = nodeG[curId];
    const curKey = nodeKey[curId];
    if (bestG.get(curKey) !== curG) continue;

    expanded++;
    if (expanded > nodeCap) return null;

    const base = curId * k;
    let solved = true;
    for (let i = 0; i < k; i++) {
      const c = nodeCrates[base + i];
      curCrates[i] = c;
      if (goalMask[c] === 0) solved = false;
    }
    if (solved) {
      const path: PushMove[] = [];
      let id = curId;
      while (nodeParent[id] !== -1) {
        path.push({
          from: nodePushFrom[id],
          to: nodePushTo[id],
          dir: nodePushDir[id] as Dir,
        });
        id = nodeParent[id];
      }
      path.reverse();
      return path;
    }

    // Populate reachMark & crateMark for current state.
    floodReach(nodeWorker[curId], nodeCrates, base);
    const parentReachStamp = reachStamp;
    const parentCrateStamp = crateStamp;
    const nextG = curG + 1;

    for (let ci = 0; ci < k; ci++) {
      const from = curCrates[ci];
      for (let d = 0; d < 4; d++) {
        const off = dOff[d];
        const stand = from - off;
        const to = from + off;
        if (walls[to] === 1) continue;
        if (staticDeadlocks[to] === 1 && goalMask[to] === 0) continue;
        if (crateMark[to] === parentCrateStamp) continue;
        if (reachMark[stand] !== parentReachStamp) continue;

        for (let i = 0; i < k; i++) nextCrates[i] = curCrates[i];
        nextCrates[ci] = to;

        // Check freeze deadlock before allocating state.
        if (useFreezePruning) {
          crateMark[from] = 0;
          crateMark[to] = parentCrateStamp;
          const dead = hasAnyDeadlock(nextCrates, ci, width, walls, goalMask, staticDeadlocks, crateMark, parentCrateStamp, visitedFreeze);
          crateMark[to] = 0;
          crateMark[from] = parentCrateStamp;
          if (dead) continue;
        }

        const h = matchingHeuristic(nextCrates, goalDists, dpBuf);
        if (h >= INF) continue;

        sortSmall(nextCrates);
        // Compute reachable min cell for worker standing at `from` using dedicated child buffers.
        childReachStamp++;
        childCrateStamp++;
        for (let i = 0; i < k; i++) childCrateMark[nextCrates[i]] = childCrateStamp;
        let qh = 0;
        let qt = 0;
        childReachMark[from] = childReachStamp;
        bfsQ[qt++] = from;
        let minReach = from;
        while (qh < qt) {
          const v = bfsQ[qh++];
          if (v < minReach) minReach = v;
          const vu = v - width;
          if (walls[vu] === 0 && childCrateMark[vu] !== childCrateStamp && childReachMark[vu] !== childReachStamp) {
            childReachMark[vu] = childReachStamp;
            bfsQ[qt++] = vu;
          }
          const vd = v + width;
          if (walls[vd] === 0 && childCrateMark[vd] !== childCrateStamp && childReachMark[vd] !== childReachStamp) {
            childReachMark[vd] = childReachStamp;
            bfsQ[qt++] = vd;
          }
          const vl = v - 1;
          if (walls[vl] === 0 && childCrateMark[vl] !== childCrateStamp && childReachMark[vl] !== childReachStamp) {
            childReachMark[vl] = childReachStamp;
            bfsQ[qt++] = vl;
          }
          const vr = v + 1;
          if (walls[vr] === 0 && childCrateMark[vr] !== childCrateStamp && childReachMark[vr] !== childReachStamp) {
            childReachMark[vr] = childReachStamp;
            bfsQ[qt++] = vr;
          }
        }

        const key = packCratesAndReach(nextCrates, minReach);
        const prev = bestG.get(key);
        if (prev !== undefined && prev <= nextG) continue;
        if (nodeCount >= maxNodes) continue;

        bestG.set(key, nextG);
        const nid = nodeCount++;
        const nbase = nid * k;
        for (let i = 0; i < k; i++) nodeCrates[nbase + i] = nextCrates[i];
        nodeG[nid] = nextG;
        nodeParent[nid] = curId;
        nodePushFrom[nid] = from;
        nodePushTo[nid] = to;
        nodePushDir[nid] = d;
        nodeWorker[nid] = from;
        nodeKey[nid] = key;

        const f = nextG + h;
        const prio = (f << 8) + Math.max(0, 255 - nextG);
        heapPush(nid, prio);
      }
    }
  }
  return null;
}

function buildInteriorGrid(
  rows: string[],
  transform: number,
  allowTranspose: boolean
): { innerW: number; innerH: number; width: number; height: number; walls: Uint8Array; mapCoord: (r: number, c: number) => [number, number] } {
  const srcH = rows.length;
  const srcW = rows[0].length;
  const useTranspose = allowTranspose && (transform & 4) !== 0;
  const flipH = (transform & 1) !== 0;
  const flipV = (transform & 2) !== 0;

  const mapCoord = (r: number, c: number): [number, number] => {
    let nr = flipV ? srcH - 1 - r : r;
    let nc = flipH ? srcW - 1 - c : c;
    if (useTranspose) {
      const tmp = nr;
      nr = nc;
      nc = tmp;
    }
    return [nr + 1, nc + 1]; // +1 for outer wall frame
  };

  const innerH = useTranspose ? srcW : srcH;
  const innerW = useTranspose ? srcH : srcW;
  const width = innerW + 2;
  const height = innerH + 2;
  const walls = new Uint8Array(width * height);
  walls.fill(1);

  for (let r = 0; r < srcH; r++) {
    for (let c = 0; c < srcW; c++) {
      if (rows[r][c] !== '#') {
        const [gr, gc] = mapCoord(r, c);
        walls[gr * width + gc] = 0;
      }
    }
  }

  return { innerW, innerH, width, height, walls, mapCoord };
}

function mutateWalls(
  walls: Uint8Array,
  width: number,
  height: number,
  rng: () => number,
  maxFloor: number,
  minFloor: number
): void {
  const mutations = Math.floor(rng() * 4);
  for (let m = 0; m < mutations; m++) {
    const r = 1 + Math.floor(rng() * (height - 2));
    const c = 1 + Math.floor(rng() * (width - 2));
    const idx = r * width + c;
    const prev = walls[idx];
    const next = prev === 1 ? 0 : 1;
    // Count floor neighbors for aesthetic sanity.
    const floorN =
      (walls[idx - width] === 0 ? 1 : 0) +
      (walls[idx + width] === 0 ? 1 : 0) +
      (walls[idx - 1] === 0 ? 1 : 0) +
      (walls[idx + 1] === 0 ? 1 : 0);
    if (next === 0 && floorN === 0) continue;
    walls[idx] = next;
    const count = isFloorConnected(walls, width, height);
    if (count < minFloor || count > maxFloor) {
      walls[idx] = prev;
    }
  }
}

function pickGoals(
  width: number,
  height: number,
  walls: Uint8Array,
  k: number,
  rng: () => number
): number[] | null {
  const floors: number[] = [];
  for (let i = 0; i < width * height; i++) {
    if (walls[i] === 0) floors.push(i);
  }
  if (floors.length < k + 4) return null;

  // Score floor cells slightly preferring alcoves/edges/corners so goals look authentic.
  const candidates = floors.map((idx) => {
    const wallNeighbors =
      walls[idx - width] + walls[idx + width] + walls[idx - 1] + walls[idx + 1];
    return { idx, wallNeighbors };
  });

  for (let attempt = 0; attempt < 20; attempt++) {
    const chosen: number[] = [];
    const used = new Set<number>();
    for (let gi = 0; gi < k; gi++) {
      let totalW = 0;
      const weights: number[] = [];
      for (let i = 0; i < candidates.length; i++) {
        const cand = candidates[i];
        if (used.has(cand.idx)) {
          weights.push(0);
          continue;
        }
        // Avoid clustering goals directly side-by-side too often, prefer 1-3 wall neighbors.
        let w = cand.wallNeighbors === 3 ? 4.5 : cand.wallNeighbors === 2 ? 3.2 : cand.wallNeighbors === 1 ? 2.0 : 1.0;
        const cr = Math.floor(cand.idx / width);
        const cc = cand.idx % width;
        let minD = 99;
        for (let j = 0; j < chosen.length; j++) {
          const gr = Math.floor(chosen[j] / width);
          const gc = chosen[j] % width;
          const d = Math.abs(cr - gr) + Math.abs(cc - gc);
          if (d < minD) minD = d;
        }
        if (minD === 1) w *= 0.45;
        else if (minD >= 3) w *= 1.4;
        weights.push(w);
        totalW += w;
      }
      if (totalW <= 0) break;
      let pick = rng() * totalW;
      let pickedIdx = -1;
      for (let i = 0; i < candidates.length; i++) {
        pick -= weights[i];
        if (pick <= 0 && weights[i] > 0) {
          pickedIdx = candidates[i].idx;
          break;
        }
      }
      if (pickedIdx === -1) break;
      chosen.push(pickedIdx);
      used.add(pickedIdx);
    }
    if (chosen.length === k) {
      sortSmall(chosen);
      return chosen;
    }
  }
  return null;
}

interface ReverseCandidate {
  crates: number[];
  worker: number;
  depth: number;
  offGoal: number;
  distSum: number;
}

function sampleReversePullCandidates(
  width: number,
  height: number,
  walls: Uint8Array,
  goals: number[],
  goalMask: Uint8Array,
  goalDists: Int32Array[],
  rng: () => number,
  minOpt: number,
  maxOpt: number,
  expandBudget: number
): ReverseCandidate[] {
  const total = width * height;
  const k = goals.length;
  const dOff = [-width, width, -1, 1];
  const crateMark = new Int32Array(total);
  const reachMark = new Int32Array(total);
  const childCrateMark = new Int32Array(total);
  const childReachMark = new Int32Array(total);
  const bfsQ = new Int32Array(total);
  let markStamp = 0;
  let childStamp = 0;

  const initWorkers: number[] = [];
  const initUsed = new Set<number>(goals);
  for (const g of goals) {
    for (let d = 0; d < 4; d++) {
      const n = g + dOff[d];
      if (walls[n] === 0 && !initUsed.has(n)) {
        initUsed.add(n);
        initWorkers.push(n);
      }
    }
  }
  if (initWorkers.length === 0) return [];

  const dpBuf = new Int32Array(1 << k);
  const visited = new Set<number>();
  const frontier: { crates: number[]; worker: number; depth: number; h: number }[] = [];
  const deepPool: ReverseCandidate[] = [];

  for (const iw of initWorkers) {
    const startCrates = goals.slice();
    sortSmall(startCrates);
    childStamp++;
    for (let i = 0; i < k; i++) childCrateMark[startCrates[i]] = childStamp;
    let qh = 0;
    let qt = 0;
    childReachMark[iw] = childStamp;
    bfsQ[qt++] = iw;
    let minR = iw;
    while (qh < qt) {
      const v = bfsQ[qh++];
      if (v < minR) minR = v;
      for (let d = 0; d < 4; d++) {
        const nn = v + dOff[d];
        if (walls[nn] === 0 && childCrateMark[nn] !== childStamp && childReachMark[nn] !== childStamp) {
          childReachMark[nn] = childStamp;
          bfsQ[qt++] = nn;
        }
      }
    }
    const key = packCratesAndReach(startCrates, minR);
    if (!visited.has(key)) {
      visited.add(key);
      frontier.push({ crates: startCrates, worker: iw, depth: 0, h: 0 });
    }
  }

  // Slight per-call bias so seeds sample different heights in [minOpt..maxOpt].
  const targetH = Math.min(maxOpt - 1, Math.max(Math.floor(minOpt * 0.72), minOpt + Math.floor(rng() * Math.max(1, (maxOpt - minOpt) * 0.6))));
  const minCollectH = Math.max(2, Math.floor(minOpt * 0.62));
  let expanded = 0;

  while (frontier.length > 0 && expanded < expandBudget) {
    expanded++;
    let pickIdx = frontier.length - 1;
    if (frontier.length > 1) {
      const tCount = 3;
      let bestScore = -1e9;
      for (let t = 0; t < tCount; t++) {
        const idx = Math.floor(rng() * frontier.length);
        const st = frontier[idx];
        const distFromTarget = Math.abs(st.h - targetH);
        const score = st.h * 1.15 - distFromTarget * 0.45 + rng() * 3.5;
        if (score > bestScore) {
          bestScore = score;
          pickIdx = idx;
        }
      }
    }
    const st = frontier[pickIdx];
    frontier[pickIdx] = frontier[frontier.length - 1];
    frontier.pop();

    let offGoal = 0;
    for (let i = 0; i < k; i++) if (goalMask[st.crates[i]] === 0) offGoal++;
    if (offGoal === k && st.h >= minCollectH && st.h <= maxOpt) {
      deepPool.push({
        crates: st.crates,
        worker: st.worker,
        depth: st.depth,
        offGoal,
        distSum: st.h,
      });
    }

    markStamp++;
    for (let i = 0; i < k; i++) crateMark[st.crates[i]] = markStamp;
    let qh = 0;
    let qt = 0;
    reachMark[st.worker] = markStamp;
    bfsQ[qt++] = st.worker;
    while (qh < qt) {
      const cur = bfsQ[qh++];
      for (let d = 0; d < 4; d++) {
        const n = cur + dOff[d];
        if (walls[n] === 0 && crateMark[n] !== markStamp && reachMark[n] !== markStamp) {
          reachMark[n] = markStamp;
          bfsQ[qt++] = n;
        }
      }
    }

    for (let ci = 0; ci < k; ci++) {
      const p = st.crates[ci];
      for (let d = 0; d < 4; d++) {
        const off = dOff[d];
        const prevCrate = p - off;
        const prevWorker = prevCrate - off;
        if (walls[prevCrate] === 1 || walls[prevWorker] === 1) continue;
        if (crateMark[prevCrate] === markStamp || crateMark[prevWorker] === markStamp) continue;
        if (reachMark[prevCrate] !== markStamp) continue;

        const nextCrates = st.crates.slice();
        nextCrates[ci] = prevCrate;
        sortSmall(nextCrates);

        childStamp++;
        for (let i = 0; i < k; i++) childCrateMark[nextCrates[i]] = childStamp;
        let ch = 0;
        let ct = 0;
        childReachMark[prevWorker] = childStamp;
        bfsQ[ct++] = prevWorker;
        let minR = prevWorker;
        while (ch < ct) {
          const v = bfsQ[ch++];
          if (v < minR) minR = v;
          for (let dd = 0; dd < 4; dd++) {
            const nn = v + dOff[dd];
            if (walls[nn] === 0 && childCrateMark[nn] !== childStamp && childReachMark[nn] !== childStamp) {
              childReachMark[nn] = childStamp;
              bfsQ[ct++] = nn;
            }
          }
        }

        const key = packCratesAndReach(nextCrates, minR);
        if (visited.has(key)) continue;
        visited.add(key);

        const h = matchingHeuristic(nextCrates, goalDists, dpBuf);
        if (h >= INF || h > maxOpt) continue;
        frontier.push({ crates: nextCrates, worker: prevWorker, depth: st.depth + 1, h });
      }
    }
  }

  // Sort by closeness to targetH (preferring high h too), then pick diverse slice across the pool.
  deepPool.sort((a, b) => {
    const da = Math.abs(a.distSum - targetH);
    const db = Math.abs(b.distSum - targetH);
    if (da !== db) return da - db;
    return b.distSum - a.distSum;
  });

  const picked: ReverseCandidate[] = [];
  const samplePool = deepPool.slice(0, Math.min(deepPool.length, 60));
  // Shuffle top slice for strong seed variety.
  for (let i = samplePool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = samplePool[i];
    samplePool[i] = samplePool[j];
    samplePool[j] = tmp;
  }
  for (let i = 0; i < Math.min(samplePool.length, 24); i++) {
    picked.push(samplePool[i]);
  }
  return picked;
}

// Curated verified fallback levels (100% hand-checked connected, guaranteed solvable in target par range).
interface CuratedSeedLayout {
  id: string;
  difficulty: DifficultyKey;
  rows: string[]; // interior only: # wall, . floor, G goal
}

const CURATED_FALLBACKS: CuratedSeedLayout[] = [
  {
    id: 'fb-facil-1',
    difficulty: 'facil',
    rows: [
      '#....G',
      '..#...',
      '......',
      '..##..',
      '......',
      'G...##',
    ],
  },
  {
    id: 'fb-medio-1',
    difficulty: 'medio',
    rows: [
      'G.....G',
      '.##.##.',
      '.......',
      '...#...',
      '.......',
      '.##.##.',
      '...G...',
    ],
  },
  {
    id: 'fb-dificil-1',
    difficulty: 'dificil',
    rows: [
      'G......G',
      '.#.##.#.',
      '........',
      '..#..#..',
      '........',
      '.##..##.',
      'G......G',
    ],
  },
  {
    id: 'fb-experto-1',
    difficulty: 'experto',
    rows: [
      'G.......G',
      '.###.###.',
      '.........',
      '##..#..##',
      '.........',
      '.#.#.#.#.',
      '.........',
      'G...G...G',
    ],
  },
  {
    id: 'fb-experto-2',
    difficulty: 'experto',
    rows: [
      'G.......G',
      '###.#.###',
      '.........',
      '.##.#.##.',
      '.........',
      '###...###',
      '#G.....G#',
      '###...###',
    ],
  },
  {
    id: 'fb-experto-3',
    difficulty: 'experto',
    rows: [
      'G...G...G',
      '.#.#.#.#.',
      '.........',
      '..#...#..',
      '..#...#..',
      '.........',
      '.#.#.#.#.',
      'G.......G',
    ],
  },
];

function tryBuildLevelFromRoom(
  width: number,
  height: number,
  walls: Uint8Array,
  goals: number[],
  cfg: DifficultyConfig,
  rng: () => number,
  templateId: string,
  allowRelaxedFloor = false
): SokobanLevel | null {
  const floorCount = isFloorConnected(walls, width, height);
  if (floorCount < 0) return null;
  if (!allowRelaxedFloor && floorCount > cfg.maxFloor) return null;

  const total = width * height;
  const goalMask = new Uint8Array(total);
  for (const g of goals) goalMask[g] = 1;

  const { staticDeadlocks, goalDists } = computeStaticDeadlocksAndDists(width, height, walls, goals);

  let aliveCount = 0;
  for (let i = 0; i < total; i++) {
    if (walls[i] === 0 && staticDeadlocks[i] === 0) aliveCount++;
  }
  if (aliveCount < goals.length + 3) return null;

  const expandBudget =
    cfg.key === 'experto' ? 2800 : cfg.key === 'dificil' ? 1800 : cfg.key === 'medio' ? 1100 : 500;

  const candidates = sampleReversePullCandidates(
    width,
    height,
    walls,
    goals,
    goalMask,
    goalDists,
    rng,
    cfg.minOpt,
    cfg.maxOpt,
    expandBudget
  );

  const genNodeCap = cfg.key === 'experto' ? 16_000 : cfg.key === 'dificil' ? 20_000 : 25_000;
  const maxSolveChecks = cfg.key === 'experto' ? 10 : cfg.key === 'dificil' ? 10 : 12;
  for (let ci = 0; ci < Math.min(candidates.length, maxSolveChecks); ci++) {
    const cand = candidates[ci];
    if (cand.distSum > cfg.maxOpt) continue;

    const sol = solveOptimalPushes(
      { width, height, walls, goals, goalMask, staticDeadlocks, goalDists },
      cand.worker,
      cand.crates,
      genNodeCap,
      true
    );
    if (!sol) continue;
    if (sol.length < cfg.minOpt || sol.length > cfg.maxOpt) continue;

    return {
      width,
      height,
      walls: walls.slice(),
      goals: goals.slice(),
      goalMask,
      initialCrates: cand.crates.slice(),
      initialWorker: cand.worker,
      par: sol.length,
      solutionPushes: sol,
      staticDeadlocks,
      goalDists,
      crateCount: goals.length,
      floorCount,
      templateId,
    };
  }
  return null;
}

export function generateSokobanLevel(seedNum: number, difficulty: DifficultyKey): SokobanLevel {
  const cfg = DIFFICULTIES[difficulty];
  const rng = mulberry32((seedNum ^ (difficulty.charCodeAt(0) * 0x9e3779b1)) >>> 0);
  const templates = TEMPLATES[difficulty];
  const allowTranspose = cfg.innerW === cfg.innerH;
  const maxAttempts = difficulty === 'experto' ? 28 : difficulty === 'dificil' ? 28 : 24;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const tmpl = templates[Math.floor(rng() * templates.length)];
    const transform = Math.floor(rng() * (allowTranspose ? 8 : 4));
    const built = buildInteriorGrid(tmpl.rows, transform, allowTranspose);
    const { width, height, walls, mapCoord } = built;

    const useCurated = Boolean(
      tmpl.curatedGoals && (difficulty === 'experto' || attempt < 18 || attempt % 2 === 0)
    );
    if (!useCurated) {
      mutateWalls(walls, width, height, rng, cfg.maxFloor, cfg.minCrates + 10);
    }

    let goals: number[] | null = null;
    if (useCurated && tmpl.curatedGoals) {
      goals = tmpl.curatedGoals.map(([r, c]) => {
        const [gr, gc] = mapCoord(r, c);
        return gr * width + gc;
      });
      sortSmall(goals);
    } else {
      const k =
        cfg.minCrates === cfg.maxCrates
          ? cfg.minCrates
          : cfg.minCrates + Math.floor(rng() * (cfg.maxCrates - cfg.minCrates + 1));
      goals = pickGoals(width, height, walls, k, rng);
    }
    if (!goals) continue;

    const lvl = tryBuildLevelFromRoom(width, height, walls, goals, cfg, rng, tmpl.id, useCurated);
    if (lvl) return lvl;
  }

  // Fallback pass: guaranteed curated layouts with fresh seeded reverse-pull exploration.
  const fallbacks = CURATED_FALLBACKS.filter((f) => f.difficulty === difficulty);
  for (let fi = 0; fi < fallbacks.length * 8; fi++) {
    const fb = fallbacks[fi % fallbacks.length];
    const transform = Math.floor(rng() * (allowTranspose ? 8 : 4));
    const built = buildInteriorGrid(fb.rows, transform, allowTranspose);
    const { width, height, walls } = built;
    const goals: number[] = [];
    for (let r = 0; r < fb.rows.length; r++) {
      for (let c = 0; c < fb.rows[r].length; c++) {
        if (fb.rows[r][c] === 'G') {
          const [gr, gc] = built.mapCoord(r, c);
          goals.push(gr * width + gc);
        }
      }
    }
    sortSmall(goals);
    const lvl = tryBuildLevelFromRoom(width, height, walls, goals, cfg, rng, fb.id, true);
    if (lvl) return lvl;
  }

  throw new Error(`No se pudo generar un nivel válido para ${difficulty} (semilla ${seedNum})`);
}

export function isSolved(level: Pick<SokobanLevel, 'goalMask'>, crates: number[]): boolean {
  for (let i = 0; i < crates.length; i++) {
    if (level.goalMask[crates[i]] === 0) return false;
  }
  return true;
}

export function tryStep(
  level: Pick<SokobanLevel, 'width' | 'height' | 'walls'>,
  worker: number,
  crates: number[],
  dir: Dir
): StepResult {
  const { width, walls } = level;
  const off = [ -width, width, -1, 1 ][dir];
  const next = worker + off;
  if (walls[next] === 1) {
    return { moved: false, pushed: false, worker, crates };
  }
  const crateIdx = crates.indexOf(next);
  if (crateIdx === -1) {
    return { moved: true, pushed: false, worker: next, crates };
  }
  const beyond = next + off;
  if (walls[beyond] === 1 || crates.includes(beyond)) {
    return { moved: false, pushed: false, worker, crates };
  }
  const nextCrates = crates.slice();
  nextCrates[crateIdx] = beyond;
  sortSmall(nextCrates);
  return {
    moved: true,
    pushed: true,
    worker: next,
    crates: nextCrates,
    pushedFrom: next,
    pushedTo: beyond,
  };
}

export function findWalkPath(
  level: Pick<SokobanLevel, 'width' | 'height' | 'walls'>,
  crates: number[],
  startWorker: number,
  targetCell: number
): number[] | null {
  if (startWorker === targetCell) return [];
  const { width, height, walls } = level;
  const total = width * height;
  if (targetCell < 0 || targetCell >= total) return null;
  if (walls[targetCell] === 1 || crates.includes(targetCell)) return null;

  const blocked = new Uint8Array(total);
  for (let i = 0; i < total; i++) blocked[i] = walls[i];
  for (let i = 0; i < crates.length; i++) blocked[crates[i]] = 1;

  const prev = new Int32Array(total);
  prev.fill(-1);
  const q = new Int32Array(total);
  let head = 0;
  let tail = 0;
  prev[startWorker] = startWorker;
  q[tail++] = startWorker;
  const dOff = [-width, width, -1, 1];

  while (head < tail) {
    const cur = q[head++];
    for (let d = 0; d < 4; d++) {
      const n = cur + dOff[d];
      if (n < 0 || n >= total || blocked[n] === 1 || prev[n] !== -1) continue;
      prev[n] = cur;
      if (n === targetCell) {
        const path: number[] = [];
        let x = targetCell;
        while (x !== startWorker) {
          path.push(x);
          x = prev[x];
        }
        path.reverse();
        return path;
      }
      q[tail++] = n;
    }
  }
  return null;
}

export function findReachablePushSides(
  level: Pick<SokobanLevel, 'width' | 'height' | 'walls'>,
  crates: number[],
  worker: number,
  crateCell: number
): PushSideOption[] {
  const { width, walls } = level;
  const dOff = [-width, width, -1, 1];
  const out: PushSideOption[] = [];
  for (let d = 0; d < 4; d++) {
    const off = dOff[d];
    const toCell = crateCell + off;
    const standCell = crateCell - off;
    if (walls[toCell] === 1 || crates.includes(toCell)) continue;
    if (walls[standCell] === 1 || crates.includes(standCell)) continue;
    const walkPath = findWalkPath(level, crates, worker, standCell);
    if (walkPath !== null) {
      out.push({ dir: d as Dir, standCell, toCell, walkPath });
    }
  }
  return out;
}

export function getSokobanHint(
  level: Pick<SokobanLevel, 'width' | 'height' | 'walls' | 'goals' | 'goalMask' | 'staticDeadlocks' | 'goalDists'>,
  worker: number,
  crates: number[],
  nodeCap = 50_000
): SokobanHint | null {
  if (isSolved(level, crates)) return null;

  const dead = computeDeadlockedCrates(level, crates);
  if (dead.size > 0) {
    return { status: 'deadlock', message: 'Estado sin salida — usa Deshacer' };
  }

  const sol = solveOptimalPushes(level, worker, crates, nodeCap, true);
  if (!sol || sol.length === 0) {
    return { status: 'deadlock', message: 'Estado sin salida — usa Deshacer' };
  }

  const mv = sol[0];
  return {
    status: 'move',
    from: mv.from,
    to: mv.to,
    dir: mv.dir,
    remainingPushes: sol.length,
    message: `Empuja la caja hacia ${DIR_LABELS[mv.dir]} (${sol.length} ${sol.length === 1 ? 'empuje' : 'empujes'} restantes)`,
  };
}
