import { mulberry32 } from './rng';

export type DifficultyKey = 'facil' | 'medio' | 'dificil' | 'experto';
export type Direction = 'up' | 'down' | 'left' | 'right';

export interface DifficultyConfig {
  key: DifficultyKey;
  label: string;
  sub: string;
  size: number;
  target: number;
  fourProb: number;
  allowUndo: boolean;
  stoneCount: number;
}

export const DIFFICULTIES: Record<DifficultyKey, DifficultyConfig> = {
  facil: { key: 'facil', label: 'Fácil', sub: '5×5 · 1024', size: 5, target: 1024, fourProb: 0.1, allowUndo: true, stoneCount: 0 },
  medio: { key: 'medio', label: 'Medio', sub: '4×4 · 2048', size: 4, target: 2048, fourProb: 0.1, allowUndo: true, stoneCount: 0 },
  dificil: { key: 'dificil', label: 'Difícil', sub: '4×4 · Sin deshacer', size: 4, target: 2048, fourProb: 0.2, allowUndo: false, stoneCount: 0 },
  experto: { key: 'experto', label: 'Experto', sub: '4×4 · Piedra fija', size: 4, target: 2048, fourProb: 0.2, allowUndo: false, stoneCount: 1 },
};

export const DIFF_ORDER: DifficultyKey[] = ['facil', 'medio', 'dificil', 'experto'];
export const DIRECTIONS: Direction[] = ['up', 'right', 'down', 'left'];

export const DIR_LABELS: Record<Direction, string> = {
  up: '↑ Arriba',
  down: '↓ Abajo',
  left: '← Izquierda',
  right: '→ Derecha',
};

// grid[i]: 0 = empty, -1 = immovable stone blocker, >0 = power of two
export interface SlideResult {
  nextGrid: number[];
  moved: boolean;
  scoreGain: number;
  mergedIndices: number[];
}

function slideSegment(seg: number[]): { out: number[]; scoreGain: number; mergedPos: number[] } {
  const vals: number[] = [];
  for (let i = 0; i < seg.length; i++) if (seg[i] > 0) vals.push(seg[i]);

  const out: number[] = [];
  const mergedPos: number[] = [];
  let scoreGain = 0;
  let i = 0;
  while (i < vals.length) {
    if (i + 1 < vals.length && vals[i] === vals[i + 1]) {
      const merged = vals[i] * 2;
      mergedPos.push(out.length);
      out.push(merged);
      scoreGain += merged;
      i += 2;
    } else {
      out.push(vals[i]);
      i++;
    }
  }
  while (out.length < seg.length) out.push(0);
  return { out, scoreGain, mergedPos };
}

function slideLineWithStones(line: number[]): { out: number[]; scoreGain: number; mergedLocal: number[] } {
  const n = line.length;
  const out = new Array<number>(n).fill(0);
  const mergedLocal: number[] = [];
  let scoreGain = 0;
  let start = 0;

  while (start < n) {
    if (line[start] === -1) {
      out[start] = -1;
      start++;
      continue;
    }
    let end = start;
    while (end < n && line[end] !== -1) end++;
    const seg = slideSegment(line.slice(start, end));
    for (let k = 0; k < seg.out.length; k++) out[start + k] = seg.out[k];
    for (const mp of seg.mergedPos) mergedLocal.push(start + mp);
    scoreGain += seg.scoreGain;
    start = end;
  }

  return { out, scoreGain, mergedLocal };
}

export function slide2048(grid: readonly number[], size: number, dir: Direction): SlideResult {
  const nextGrid = new Array<number>(size * size).fill(0);
  const mergedIndices: number[] = [];
  let scoreGain = 0;
  let moved = false;

  const isHorizontal = dir === 'left' || dir === 'right';
  const reversed = dir === 'right' || dir === 'down';

  for (let outer = 0; outer < size; outer++) {
    const indices: number[] = [];
    const line: number[] = [];
    for (let inner = 0; inner < size; inner++) {
      const k = reversed ? size - 1 - inner : inner;
      const idx = isHorizontal ? outer * size + k : k * size + outer;
      indices.push(idx);
      line.push(grid[idx]);
    }

    const res = slideLineWithStones(line);
    scoreGain += res.scoreGain;
    for (let i = 0; i < size; i++) {
      const idx = indices[i];
      nextGrid[idx] = res.out[i];
      if (nextGrid[idx] !== grid[idx]) moved = true;
    }
    for (const ml of res.mergedLocal) mergedIndices.push(indices[ml]);
  }

  return { nextGrid, moved, scoreGain, mergedIndices };
}

export function spawnDeterministicTile(
  grid: readonly number[],
  seedNum: number,
  diffKey: DifficultyKey,
  spawnStep: number
): { nextGrid: number[]; spawnedIndex: number; spawnedValue: number } {
  const cfg = DIFFICULTIES[diffKey];
  const empties: number[] = [];
  for (let i = 0; i < grid.length; i++) if (grid[i] === 0) empties.push(i);
  const nextGrid = grid.slice();
  if (empties.length === 0) return { nextGrid, spawnedIndex: -1, spawnedValue: 0 };

  const rng = mulberry32((seedNum ^ Math.imul(spawnStep + 1, 0x9e3779b1) ^ Math.imul(cfg.size, 0x85ebca6b)) >>> 0);
  const pick = empties[Math.floor(rng() * empties.length)];
  const val = rng() < cfg.fourProb ? 4 : 2;
  nextGrid[pick] = val;
  return { nextGrid, spawnedIndex: pick, spawnedValue: val };
}

export function createInitialBoard(
  seedNum: number,
  diffKey: DifficultyKey
): { grid: number[]; spawnStep: number; lastSpawned: number } {
  const cfg = DIFFICULTIES[diffKey];
  const size = cfg.size;
  let grid = new Array<number>(size * size).fill(0);

  if (cfg.stoneCount > 0) {
    const rng = mulberry32((seedNum ^ 0x5f3759df) >>> 0);
    // Avoid blocking corners so classic corner-building strategy stays rewarding
    const candidates: number[] = [];
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        const isCorner = (r === 0 || r === size - 1) && (c === 0 || c === size - 1);
        if (!isCorner) candidates.push(r * size + c);
      }
    }
    const stoneIdx = candidates[Math.floor(rng() * candidates.length)];
    grid[stoneIdx] = -1;
  }

  let s1 = spawnDeterministicTile(grid, seedNum, diffKey, 0);
  let s2 = spawnDeterministicTile(s1.nextGrid, seedNum, diffKey, 1);
  return { grid: s2.nextGrid, spawnStep: 2, lastSpawned: s2.spawnedIndex };
}

export function hasAnyMove(grid: readonly number[], size: number): boolean {
  for (let i = 0; i < grid.length; i++) if (grid[i] === 0) return true;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const v = grid[r * size + c];
      if (v <= 0) continue;
      if (c + 1 < size && grid[r * size + c + 1] === v) return true;
      if (r + 1 < size && grid[(r + 1) * size + c] === v) return true;
    }
  }
  return false;
}

export function maxTileValue(grid: readonly number[]): number {
  let m = 0;
  for (let i = 0; i < grid.length; i++) if (grid[i] > m) m = grid[i];
  return m;
}

function evalHeuristic(grid: readonly number[], size: number): number {
  let empties = 0;
  let maxVal = 0;
  let maxIdx = 0;
  let smoothness = 0;
  let monoRow = 0;
  let monoCol = 0;

  for (let i = 0; i < grid.length; i++) {
    const v = grid[i];
    if (v === 0) empties++;
    else if (v > maxVal) { maxVal = v; maxIdx = i; }
  }

  for (let r = 0; r < size; r++) {
    let inc = 0; let dec = 0;
    for (let c = 0; c < size - 1; c++) {
      const a = grid[r * size + c];
      const b = grid[r * size + c + 1];
      if (a > 0 && b > 0) {
        const la = Math.log2(a);
        const lb = Math.log2(b);
        smoothness -= Math.abs(la - lb);
        if (la > lb) dec += la - lb;
        else inc += lb - la;
      }
    }
    monoRow -= Math.min(inc, dec);
  }

  for (let c = 0; c < size; c++) {
    let inc = 0; let dec = 0;
    for (let r = 0; r < size - 1; r++) {
      const a = grid[r * size + c];
      const b = grid[(r + 1) * size + c];
      if (a > 0 && b > 0) {
        const la = Math.log2(a);
        const lb = Math.log2(b);
        smoothness -= Math.abs(la - lb);
        if (la > lb) dec += la - lb;
        else inc += lb - la;
      }
    }
    monoCol -= Math.min(inc, dec);
  }

  const mr = Math.floor(maxIdx / size);
  const mc = maxIdx % size;
  const cornerBonus = (mr === 0 || mr === size - 1) && (mc === 0 || mc === size - 1) ? Math.log2(Math.max(2, maxVal)) * 2.4 : 0;

  return empties * 2.8 + smoothness * 0.25 + (monoRow + monoCol) * 1.1 + cornerBonus;
}

export function get2048Hint(grid: readonly number[], size: number, fourProb: number): Direction | null {
  const maxDepth = size >= 5 ? 2 : 3;

  const expectimax = (g: readonly number[], depth: number, isChance: boolean): number => {
    if (depth === 0) return evalHeuristic(g, size);

    if (!isChance) {
      let best = -1e9;
      let any = false;
      for (let d = 0; d < 4; d++) {
        const res = slide2048(g, size, DIRECTIONS[d]);
        if (!res.moved) continue;
        any = true;
        const val = res.scoreGain * 0.08 + expectimax(res.nextGrid, depth - 1, true);
        if (val > best) best = val;
      }
      return any ? best : -1e6;
    }

    const empties: number[] = [];
    for (let i = 0; i < g.length; i++) if (g[i] === 0) empties.push(i);
    if (empties.length === 0) return evalHeuristic(g, size);

    // Sample up to 6 empty cells for fast < 5ms responsiveness on desktop & mobile
    const stride = empties.length > 6 ? empties.length / 6 : 1;
    let total = 0;
    let sampled = 0;
    for (let k = 0; k < empties.length && sampled < 6; k += stride) {
      const idx = empties[Math.floor(k)];
      const tmp = g.slice();
      tmp[idx] = 2;
      const v2 = expectimax(tmp, depth - 1, false);
      tmp[idx] = 4;
      const v4 = expectimax(tmp, depth - 1, false);
      total += (1 - fourProb) * v2 + fourProb * v4;
      sampled++;
    }
    return total / sampled;
  };

  let bestDir: Direction | null = null;
  let bestScore = -1e9;
  for (const dir of DIRECTIONS) {
    const res = slide2048(grid, size, dir);
    if (!res.moved) continue;
    const score = res.scoreGain * 0.1 + expectimax(res.nextGrid, maxDepth - 1, true);
    if (score > bestScore) {
      bestScore = score;
      bestDir = dir;
    }
  }
  return bestDir;
}
