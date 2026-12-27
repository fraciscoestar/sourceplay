import { SPANISH_WORDS } from './words';
import { mulberry32, parseSeed } from './rng';

export type DifficultyKey = 'facil' | 'medio' | 'dificil' | 'experto';

export interface WordEntry {
  display: string;
  gridWord: string;
  start: [number, number]; // [row, col]
  end: [number, number];   // [row, col]
}

export interface WordSearchBoard {
  grid: string[][];
  size: number;
  words: WordEntry[];
  seed: string;
  difficulty: DifficultyKey;
}

export const DIFFICULTIES: Record<DifficultyKey, { label: string; size: number; wordCount: number; hint: string }> = {
  facil: { label: 'Fácil', size: 8, wordCount: 5, hint: '8×8 · 5 palabras' },
  medio: { label: 'Medio', size: 10, wordCount: 7, hint: '10×10 · 7 palabras' },
  dificil: { label: 'Difícil', size: 12, wordCount: 8, hint: '12×12 · 8 palabras' },
  experto: { label: 'Experto', size: 14, wordCount: 10, hint: '14×14 · 10 palabras' },
};

interface Direction {
  dx: number; // col delta
  dy: number; // row delta
  axisBit: number; // 1=H, 2=V, 4=diag \, 8=diag /
  type: 'H' | 'V' | 'D';
}

const FORWARD_DIRECTIONS: Direction[] = [
  { dx: 1, dy: 0, axisBit: 1, type: 'H' },
  { dx: 0, dy: 1, axisBit: 2, type: 'V' },
  { dx: 1, dy: 1, axisBit: 4, type: 'D' },
];

const BACKWARD_DIRECTIONS: Direction[] = [
  { dx: -1, dy: 0, axisBit: 1, type: 'H' },
  { dx: 0, dy: -1, axisBit: 2, type: 'V' },
  { dx: -1, dy: 1, axisBit: 8, type: 'D' },
  { dx: 1, dy: -1, axisBit: 8, type: 'D' },
  { dx: -1, dy: -1, axisBit: 4, type: 'D' },
];

const ALL_DIRECTIONS: Direction[] = [...FORWARD_DIRECTIONS, ...BACKWARD_DIRECTIONS];

// Weighted Spanish letter pool (excludes K/W filler spam)
const SPANISH_FILLER_LETTERS =
  'EEEEEEEEEEAAAAAAAAAOOOOOOOSSSSSSRRRRRRNNNNNNIIIIIIDDDDDLLLLLCCCCCTTTTTUUUUMMMPPPBBGGVVYYQHFFZJJÑX';

export function cleanWord(word: string): string {
  return word
    .toLowerCase()
    .replace(/[áä]/g, 'a')
    .replace(/[éë]/g, 'e')
    .replace(/[íï]/g, 'i')
    .replace(/[óö]/g, 'o')
    .replace(/[úü]/g, 'u')
    .toUpperCase();
}

export function isPalindrome(word: string): boolean {
  for (let i = 0, j = word.length - 1; i < j; i++, j--) {
    if (word[i] !== word[j]) return false;
  }
  return true;
}

function reverseStr(s: string): string {
  let out = '';
  for (let i = s.length - 1; i >= 0; i--) out += s[i];
  return out;
}

function getBackwardProb(difficulty: DifficultyKey): number {
  switch (difficulty) {
    case 'facil': return 0.0;
    case 'medio': return 0.15;
    case 'dificil': return 0.30;
    case 'experto': return 5 / 8;
  }
}

function pickDirection(difficulty: DifficultyKey, prng: () => number, requiredType?: 'H' | 'V' | 'D'): Direction {
  const backProb = getBackwardProb(difficulty);
  const useBackward = difficulty === 'experto'
    ? prng() < backProb
    : prng() < backProb;

  const fwd = requiredType
    ? FORWARD_DIRECTIONS.filter((d) => d.type === requiredType)
    : FORWARD_DIRECTIONS;
  const bwd = requiredType
    ? BACKWARD_DIRECTIONS.filter((d) => d.type === requiredType)
    : BACKWARD_DIRECTIONS;

  if (useBackward && bwd.length > 0) {
    return bwd[Math.floor(prng() * bwd.length)];
  }
  return fwd[Math.floor(prng() * fwd.length)];
}

export function countWordOccurrences(grid: string[][], word: string): number {
  const size = grid.length;
  const len = word.length;
  let count = 0;

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (grid[r][c] !== word[0]) continue;
      for (let d = 0; d < ALL_DIRECTIONS.length; d++) {
        const dir = ALL_DIRECTIONS[d];
        const endR = r + dir.dy * (len - 1);
        const endC = c + dir.dx * (len - 1);
        if (endR < 0 || endR >= size || endC < 0 || endC >= size) continue;
        let match = true;
        for (let k = 1; k < len; k++) {
          if (grid[r + dir.dy * k][c + dir.dx * k] !== word[k]) {
            match = false;
            break;
          }
        }
        if (match) count++;
      }
    }
  }
  return count;
}

function canPlaceWord(
  grid: string[][],
  axisMask: number[][],
  word: string,
  startR: number,
  startC: number,
  dir: Direction
): { ok: boolean; intersections: number } {
  const size = grid.length;
  const endR = startR + dir.dy * (word.length - 1);
  const endC = startC + dir.dx * (word.length - 1);
  if (endR < 0 || endR >= size || endC < 0 || endC >= size) {
    return { ok: false, intersections: 0 };
  }

  let intersections = 0;
  for (let k = 0; k < word.length; k++) {
    const r = startR + dir.dy * k;
    const c = startC + dir.dx * k;
    const existing = grid[r][c];
    // Prevent collinear sharing of any cell along the exact same line axis
    if ((axisMask[r][c] & dir.axisBit) !== 0) {
      return { ok: false, intersections: 0 };
    }
    if (existing !== '' && existing !== word[k]) {
      return { ok: false, intersections: 0 };
    }
    if (existing === word[k]) {
      intersections++;
    }
  }
  return { ok: true, intersections };
}

function placeWord(
  grid: string[][],
  axisMask: number[][],
  word: string,
  startR: number,
  startC: number,
  dir: Direction
): void {
  for (let k = 0; k < word.length; k++) {
    const r = startR + dir.dy * k;
    const c = startC + dir.dx * k;
    grid[r][c] = word[k];
    axisMask[r][c] |= dir.axisBit;
  }
}

function hasSubstringConflict(candidate: string, existingList: string[]): boolean {
  const rev = reverseStr(candidate);
  for (let i = 0; i < existingList.length; i++) {
    const ex = existingList[i];
    if (
      ex.includes(candidate) ||
      candidate.includes(ex) ||
      ex.includes(rev) ||
      rev.includes(ex)
    ) {
      return true;
    }
  }
  return false;
}

export function generateWordSearch(
  difficulty: DifficultyKey,
  seedStr: string,
  wordPool?: readonly string[]
): WordSearchBoard {
  const cfg = DIFFICULTIES[difficulty] || DIFFICULTIES.medio;
  const resolvedDiff: DifficultyKey = DIFFICULTIES[difficulty] ? difficulty : 'medio';
  const size = cfg.size;
  const wordCount = cfg.wordCount;
  const numericSeed = parseSeed(seedStr);

  const sourcePool = wordPool ?? SPANISH_WORDS;
  const filtered: Array<{ display: string; gridWord: string }> = [];
  const seenGrid = new Set<string>();
  for (let i = 0; i < sourcePool.length; i++) {
    const display = sourcePool[i];
    const gridWord = cleanWord(display);
    if (gridWord.length < 4 || gridWord.length > size) continue;
    if (!/^[A-ZÑ]+$/.test(gridWord)) continue;
    if (seenGrid.has(gridWord)) continue;
    seenGrid.add(gridWord);
    filtered.push({ display, gridWord });
  }

  for (let attempt = 0; attempt < 500; attempt++) {
    const prng = mulberry32((numericSeed + attempt) >>> 0);

    // Select wordCount conflict-free words
    const chosen: Array<{ display: string; gridWord: string }> = [];
    const chosenGridWords: string[] = [];
    let guard = 0;
    while (chosen.length < wordCount && guard < 400 && filtered.length > 0) {
      guard++;
      const pick = filtered[Math.floor(prng() * filtered.length)];
      if (hasSubstringConflict(pick.gridWord, chosenGridWords)) continue;
      chosen.push(pick);
      chosenGridWords.push(pick.gridWord);
    }
    if (chosen.length < wordCount) continue;

    // Place longest words first for tighter intersections
    const placementOrder = chosen.slice().sort((a, b) => b.gridWord.length - a.gridWord.length);
    const grid: string[][] = Array.from({ length: size }, () => new Array<string>(size).fill(''));
    const axisMask: number[][] = Array.from({ length: size }, () => new Array<number>(size).fill(0));
    const entries: WordEntry[] = [];
    let placedAll = true;

    const requiredTypes: Array<'H' | 'V' | 'D'> = ['H', 'V', 'D'];

    for (let idx = 0; idx < placementOrder.length; idx++) {
      const item = placementOrder[idx];
      const reqType = idx < requiredTypes.length ? requiredTypes[idx] : undefined;
      let placed = false;

      // Prefer intersections for later words
      if (idx >= 1) {
        const candidates: Array<{ r: number; c: number; dir: Direction; score: number }> = [];
        const backProb = getBackwardProb(resolvedDiff);
        const dirs = ALL_DIRECTIONS.filter((d) => (!reqType || d.type === reqType));
        for (let d = 0; d < dirs.length; d++) {
          const dir = dirs[d];
          const isBack = BACKWARD_DIRECTIONS.includes(dir);
          if (isBack && backProb === 0) continue;
          if (isBack && prng() > backProb * 1.15) continue;
          for (let r = 0; r < size; r++) {
            for (let c = 0; c < size; c++) {
              const check = canPlaceWord(grid, axisMask, item.gridWord, r, c, dir);
              if (check.ok && check.intersections > 0) {
                candidates.push({ r, c, dir, score: check.intersections });
              }
            }
          }
        }
        if (candidates.length > 0) {
          // Pick randomly among best intersections
          const maxScore = Math.max(...candidates.map((x) => x.score));
          const top = candidates.filter((x) => x.score === maxScore);
          const pick = top[Math.floor(prng() * top.length)];
          placeWord(grid, axisMask, item.gridWord, pick.r, pick.c, pick.dir);
          entries.push({
            display: item.display,
            gridWord: item.gridWord,
            start: [pick.r, pick.c],
            end: [
              pick.r + pick.dir.dy * (item.gridWord.length - 1),
              pick.c + pick.dir.dx * (item.gridWord.length - 1),
            ],
          });
          placed = true;
        }
      }

      if (!placed) {
        for (let tries = 0; tries < 80; tries++) {
          const dir = pickDirection(resolvedDiff, prng, reqType);
          const r = Math.floor(prng() * size);
          const c = Math.floor(prng() * size);
          const check = canPlaceWord(grid, axisMask, item.gridWord, r, c, dir);
          if (check.ok) {
            placeWord(grid, axisMask, item.gridWord, r, c, dir);
            entries.push({
              display: item.display,
              gridWord: item.gridWord,
              start: [r, c],
              end: [
                r + dir.dy * (item.gridWord.length - 1),
                c + dir.dx * (item.gridWord.length - 1),
              ],
            });
            placed = true;
            break;
          }
        }
      }

      if (!placed) {
        placedAll = false;
        break;
      }
    }

    if (!placedAll) continue;

    // Fill empty cells with weighted Spanish filler letters
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (grid[r][c] === '') {
          grid[r][c] = SPANISH_FILLER_LETTERS[Math.floor(prng() * SPANISH_FILLER_LETTERS.length)];
        }
      }
    }

    // Verify exact occurrence count for every target word (no accidental duplicates)
    let validCounts = true;
    for (let i = 0; i < entries.length; i++) {
      const expected = isPalindrome(entries[i].gridWord) ? 2 : 1;
      if (countWordOccurrences(grid, entries[i].gridWord) !== expected) {
        validCounts = false;
        break;
      }
    }
    if (!validCounts) continue;

    // Sort display list alphabetically in Spanish (never leak placement order)
    entries.sort((a, b) => a.display.localeCompare(b.display, 'es'));

    return {
      grid,
      size,
      words: entries,
      seed: seedStr,
      difficulty: resolvedDiff,
    };
  }

  throw new Error(`Could not generate valid wordsearch for difficulty=${resolvedDiff}, seed=${seedStr}`);
}

const OCTANT_DIRS: ReadonlyArray<[number, number]> = [
  [0, 1],   // 0: E
  [1, 1],   // 1: SE
  [1, 0],   // 2: S
  [1, -1],  // 3: SW
  [0, -1],  // 4: W
  [-1, -1], // 5: NW
  [-1, 0],  // 6: N
  [-1, 1],  // 7: NE
];

// Snap any drag vector to the nearest of the 8 compass directions
export function getSnappedPath(
  start: [number, number],
  current: [number, number],
  size: number
): [number, number][] {
  const [sr, sc] = start;
  const [cr, cc] = current;
  const dr = cr - sr;
  const dc = cc - sc;
  if (dr === 0 && dc === 0) return [[sr, sc]];

  const angle = Math.atan2(dr, dc);
  const octant = ((Math.round(angle / (Math.PI / 4)) % 8) + 8) % 8;
  const [stepR, stepC] = OCTANT_DIRS[octant];
  const dist = Math.max(Math.abs(dr), Math.abs(dc));

  const path: [number, number][] = [];
  for (let i = 0; i <= dist; i++) {
    const r = sr + stepR * i;
    const c = sc + stepC * i;
    if (r < 0 || r >= size || c < 0 || c >= size) break;
    path.push([r, c]);
  }
  return path;
}

export function matchSelectionPath(
  grid: string[][],
  path: [number, number][],
  words: readonly WordEntry[]
): WordEntry | null {
  if (path.length < 2) return null;
  let fwd = '';
  for (let i = 0; i < path.length; i++) {
    const [r, c] = path[i];
    fwd += grid[r][c];
  }
  const bwd = reverseStr(fwd);
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (w.gridWord === fwd || w.gridWord === bwd) {
      return w;
    }
  }
  return null;
}
