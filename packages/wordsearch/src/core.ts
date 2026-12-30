import {
  getSpanishDict,
  normalizeForLang,
  type JaScript,
  type LanguageCode,
  type LanguageDict,
  type LexiconEntry,
} from './dictionaries';
import { hashSeed, mulberry32, parseSeed } from './rng';

export type { JaScript, LanguageCode, LanguageDict, LexiconEntry };

export type DifficultyKey = 'facil' | 'medio' | 'dificil' | 'experto';

export interface LanguageMeta {
  code: LanguageCode;
  label: string;
  sub: string;
  shortTag: string;
  isLearn: boolean;
}

export const LANGUAGE_ORDER: LanguageCode[] = ['es', 'en', 'ru', 'ja'];

export const LANGUAGES: Record<LanguageCode, LanguageMeta> = {
  es: { code: 'es', label: 'Español', sub: 'Modo normal', shortTag: '', isLearn: false },
  en: { code: 'en', label: 'Inglés', sub: 'Aprender · EN', shortTag: 'EN', isLearn: true },
  ru: { code: 'ru', label: 'Ruso', sub: 'Aprender · RU', shortTag: 'RU', isLearn: true },
  ja: { code: 'ja', label: 'Japonés', sub: 'Aprender · JA', shortTag: 'JA', isLearn: true },
};

export function pickJaScript(seedStr: string): JaScript {
  const prng = mulberry32((parseSeed(seedStr) ^ 0x9e3779b9) >>> 0);
  return prng() < 0.75 ? 'hiragana' : 'katakana';
}

export interface WordEntry {
  clue: string;      // Spanish clue shown in list (equals display in 'es')
  display: string;   // Target language display (accents / Ё / Kana)
  gridWord: string;  // Normalized characters placed on grid
  reading?: string;  // Transliteration (RU) or Hepburn Romaji (JA)
  kanji?: string;    // Kanji form when applicable (JA)
  start: [number, number]; // [row, col]
  end: [number, number];   // [row, col]
}

export interface ExtraWordEntry {
  display: string;
  gridWord: string;
}

export interface WordSearchBoard {
  grid: string[][];
  size: number;
  words: WordEntry[];
  extraWords: Map<string, ExtraWordEntry>;
  seed: string;
  difficulty: DifficultyKey;
  lang: LanguageCode;
  jaScript?: JaScript;
}

export interface HintZone {
  top: number;
  left: number;
  size: number;
}

export interface WordSearchOptions {
  lang?: LanguageCode;
  jaScript?: JaScript;
  dict?: LanguageDict;
  wordPool?: readonly string[];
}

export const DIFFICULTIES: Record<DifficultyKey, { label: string; size: number; wordCount: number; hint: string }> = {
  facil: { label: 'Fácil', size: 8, wordCount: 5, hint: '8×8 · 5 palabras' },
  medio: { label: 'Medio', size: 10, wordCount: 7, hint: '10×10 · 7 palabras' },
  dificil: { label: 'Difícil', size: 12, wordCount: 8, hint: '12×12 · 8 palabras' },
  experto: { label: 'Experto', size: 14, wordCount: 10, hint: '14×14 · 10 palabras' },
};

const MIN_TARGET_EXTRAS: Record<DifficultyKey, number> = {
  facil: 2,
  medio: 3,
  dificil: 4,
  experto: 5,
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

export function cleanWord(word: string): string {
  return normalizeForLang(word, 'es');
}

export function isPalindrome(word: string): boolean {
  const chars = Array.from(word);
  for (let i = 0, j = chars.length - 1; i < j; i++, j--) {
    if (chars[i] !== chars[j]) return false;
  }
  return true;
}

function reverseStr(s: string): string {
  return Array.from(s).reverse().join('');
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
  const useBackward = prng() < backProb;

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
  const chars = Array.from(word);
  const len = chars.length;
  if (len === 0) return 0;
  let count = 0;

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (grid[r][c] !== chars[0]) continue;
      for (let d = 0; d < ALL_DIRECTIONS.length; d++) {
        const dir = ALL_DIRECTIONS[d];
        const endR = r + dir.dy * (len - 1);
        const endC = c + dir.dx * (len - 1);
        if (endR < 0 || endR >= size || endC < 0 || endC >= size) continue;
        let match = true;
        for (let k = 1; k < len; k++) {
          if (grid[r + dir.dy * k][c + dir.dx * k] !== chars[k]) {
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
  chars: string[],
  startR: number,
  startC: number,
  dir: Direction,
  requireEmptyOnly = false
): { ok: boolean; intersections: number } {
  const size = grid.length;
  const endR = startR + dir.dy * (chars.length - 1);
  const endC = startC + dir.dx * (chars.length - 1);
  if (endR < 0 || endR >= size || endC < 0 || endC >= size) {
    return { ok: false, intersections: 0 };
  }

  let intersections = 0;
  for (let k = 0; k < chars.length; k++) {
    const r = startR + dir.dy * k;
    const c = startC + dir.dx * k;
    const existing = grid[r][c];
    if (requireEmptyOnly) {
      if (existing !== '') return { ok: false, intersections: 0 };
      continue;
    }
    // Prevent collinear sharing of any cell along the exact same line axis
    if ((axisMask[r][c] & dir.axisBit) !== 0) {
      return { ok: false, intersections: 0 };
    }
    if (existing !== '' && existing !== chars[k]) {
      return { ok: false, intersections: 0 };
    }
    if (existing === chars[k]) {
      intersections++;
    }
  }
  return { ok: true, intersections };
}

function placeWord(
  grid: string[][],
  axisMask: number[][],
  chars: string[],
  startR: number,
  startC: number,
  dir: Direction
): void {
  for (let k = 0; k < chars.length; k++) {
    const r = startR + dir.dy * k;
    const c = startC + dir.dx * k;
    grid[r][c] = chars[k];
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

export function isValidGridWordForLang(
  gridWord: string,
  lang: LanguageCode,
  jaScript?: JaScript
): boolean {
  if (lang === 'ja') {
    if (jaScript === 'hiragana') return /^[\u3041-\u3096]+$/.test(gridWord);
    if (jaScript === 'katakana') return /^[\u30A1-\u30FA\u30FC]+$/.test(gridWord);
    return /^[\u3041-\u3096]+$/.test(gridWord) || /^[\u30A1-\u30FA\u30FC]+$/.test(gridWord);
  }
  if (lang === 'ru') {
    return /^[А-ЯЁ]+$/.test(gridWord);
  }
  if (lang === 'en') {
    return /^[A-Z]+$/.test(gridWord);
  }
  return /^[A-ZÑ]+$/.test(gridWord);
}

export function findExtraWordsOnGrid(
  grid: string[][],
  targetGridWords: ReadonlySet<string>,
  isExtraWord: (gridWord: string) => boolean,
  displayMap?: ReadonlyMap<string, string>
): Map<string, ExtraWordEntry> {
  const size = grid.length;
  const extras = new Map<string, ExtraWordEntry>();

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      for (let d = 0; d < ALL_DIRECTIONS.length; d++) {
        const dir = ALL_DIRECTIONS[d];
        let str = '';
        for (let k = 0; k < size; k++) {
          const nr = r + dir.dy * k;
          const nc = c + dir.dx * k;
          if (nr < 0 || nr >= size || nc < 0 || nc >= size) break;
          str += grid[nr][nc];
          if (k >= 1 && !targetGridWords.has(str) && !extras.has(str) && isExtraWord(str)) {
            extras.set(str, {
              display: displayMap?.get(str) ?? str,
              gridWord: str,
            });
          }
        }
      }
    }
  }

  return extras;
}

export function getHintZoneSize(boardSize: number): number {
  return Math.max(2, Math.floor(boardSize / 2));
}

export function computeHintZone(
  start: [number, number],
  boardSize: number,
  seedKey: string,
  zoneSize = getHintZoneSize(boardSize)
): HintZone {
  const clampedSize = Math.min(Math.max(1, zoneSize), boardSize);
  const [sr, sc] = start;

  const minTop = Math.max(0, sr - clampedSize + 1);
  const maxTop = Math.min(boardSize - clampedSize, sr);
  const minLeft = Math.max(0, sc - clampedSize + 1);
  const maxLeft = Math.min(boardSize - clampedSize, sc);

  const prng = mulberry32(hashSeed(seedKey));
  const top = minTop + Math.floor(prng() * (maxTop - minTop + 1));
  const left = minLeft + Math.floor(prng() * (maxLeft - minLeft + 1));
  return { top, left, size: clampedSize };
}

function trySoftSeedExtras(
  grid: string[][],
  axisMask: number[][],
  entries: readonly WordEntry[],
  chosenGridWords: readonly string[],
  lang: LanguageCode,
  jaScript: JaScript | undefined,
  resolvedDiff: DifficultyKey,
  curatedShortWords: readonly string[],
  isExtraWord: (gridWord: string) => boolean,
  displayMap: ReadonlyMap<string, string> | undefined,
  prng: () => number
): void {
  const targetMin = MIN_TARGET_EXTRAS[resolvedDiff];
  const size = grid.length;
  const targetSet = new Set(chosenGridWords);

  // Soft-seed only when sparse (e.g. small 8x8 Japanese Katakana boards)
  const naturalExtras = findExtraWordsOnGrid(grid, targetSet, isExtraWord, displayMap);
  if (naturalExtras.size >= targetMin) return;

  const candidates: string[] = [];
  for (let i = 0; i < curatedShortWords.length; i++) {
    const gw = curatedShortWords[i];
    const len = Array.from(gw).length;
    if (len < 2 || len > Math.min(5, size)) continue;
    if (targetSet.has(gw)) continue;
    if (!isValidGridWordForLang(gw, lang, jaScript)) continue;
    if (hasSubstringConflict(gw, chosenGridWords as string[])) continue;
    candidates.push(gw);
  }
  if (candidates.length === 0) return;

  const checkTargetCounts = (): boolean => {
    for (let i = 0; i < entries.length; i++) {
      const expected = isPalindrome(entries[i].gridWord) ? 2 : 1;
      if (countWordOccurrences(grid, entries[i].gridWord) !== expected) {
        return false;
      }
    }
    return true;
  };

  const needed = targetMin - naturalExtras.size;
  let placedCount = 0;
  const usedExtras = new Set<string>();
  const dirs = resolvedDiff === 'facil' ? FORWARD_DIRECTIONS : ALL_DIRECTIONS;

  for (let tries = 0; tries < 90 && placedCount < needed; tries++) {
    const gw = candidates[Math.floor(prng() * candidates.length)];
    if (usedExtras.has(gw)) continue;
    const chars = Array.from(gw);
    const dir = dirs[Math.floor(prng() * dirs.length)];
    const r = Math.floor(prng() * size);
    const c = Math.floor(prng() * size);
    const check = canPlaceWord(grid, axisMask, chars, r, c, dir, true);
    if (!check.ok) continue;

    // Place tentatively strictly on empty cells
    for (let k = 0; k < chars.length; k++) {
      grid[r + dir.dy * k][c + dir.dx * k] = chars[k];
    }
    if (!checkTargetCounts()) {
      for (let k = 0; k < chars.length; k++) {
        grid[r + dir.dy * k][c + dir.dx * k] = '';
      }
      continue;
    }
    for (let k = 0; k < chars.length; k++) {
      axisMask[r + dir.dy * k][c + dir.dx * k] |= dir.axisBit;
    }
    usedExtras.add(gw);
    placedCount++;
  }
}

export function generateWordSearch(
  difficulty: DifficultyKey,
  seedStr: string,
  wordPoolOrOptions?: readonly string[] | WordSearchOptions
): WordSearchBoard {
  const cfg = DIFFICULTIES[difficulty] || DIFFICULTIES.medio;
  const resolvedDiff: DifficultyKey = DIFFICULTIES[difficulty] ? difficulty : 'medio';
  const size = cfg.size;
  const wordCount = cfg.wordCount;
  const numericSeed = parseSeed(seedStr);

  let lang: LanguageCode = 'es';
  let optJaScript: JaScript | undefined;
  let customPool: readonly string[] | undefined;
  let dict: LanguageDict | undefined;

  if (Array.isArray(wordPoolOrOptions)) {
    customPool = wordPoolOrOptions;
  } else if (wordPoolOrOptions && typeof wordPoolOrOptions === 'object') {
    const opts = wordPoolOrOptions as WordSearchOptions;
    lang = opts.lang ?? 'es';
    optJaScript = opts.jaScript;
    dict = opts.dict;
    customPool = opts.wordPool;
  }

  const resolvedJaScript: JaScript | undefined =
    lang === 'ja' ? (dict?.jaScript ?? optJaScript ?? pickJaScript(seedStr)) : undefined;

  const activeDict = dict ?? (lang === 'es' ? getSpanishDict() : undefined);
  if (!activeDict) {
    throw new Error(`Dictionary for language '${lang}' must be loaded before generating board`);
  }

  const fillerChars = Array.from(activeDict.fillerChars);
  const minTargetLen = lang === 'es' ? 4 : lang === 'ja' ? 2 : 3;
  const maxTwoKana = lang === 'ja' ? Math.min(2, Math.floor(wordCount / 3) + 1) : 0;

  const filtered: LexiconEntry[] = [];
  const seenGrid = new Set<string>();
  const sourceItems: readonly LexiconEntry[] = customPool
    ? customPool.map((display) => ({
        gridWord: normalizeForLang(display, lang),
        display,
        clue: display,
        isTarget: true,
      }))
    : activeDict.targetPool;

  for (let i = 0; i < sourceItems.length; i++) {
    const item = sourceItems[i];
    const gridWord = item.gridWord || normalizeForLang(item.display, lang);
    const charLen = Array.from(gridWord).length;
    if (charLen < minTargetLen || charLen > size) continue;
    if (!isValidGridWordForLang(gridWord, lang, resolvedJaScript)) continue;
    if (seenGrid.has(gridWord)) continue;
    seenGrid.add(gridWord);
    filtered.push({ ...item, gridWord });
  }

  for (let attempt = 0; attempt < 500; attempt++) {
    const prng = mulberry32((numericSeed + attempt) >>> 0);

    // Select wordCount conflict-free words (also unique by normalized Spanish clue in Learn mode)
    const chosen: LexiconEntry[] = [];
    const chosenGridWords: string[] = [];
    const chosenClues = new Set<string>();
    let twoKanaCount = 0;
    let guard = 0;
    while (chosen.length < wordCount && guard < 450 && filtered.length > 0) {
      guard++;
      const pick = filtered[Math.floor(prng() * filtered.length)];
      const pickLen = lang === 'ja' ? Array.from(pick.gridWord).length : 0;
      if (lang === 'ja' && pickLen === 2 && twoKanaCount >= maxTwoKana) continue;
      if (hasSubstringConflict(pick.gridWord, chosenGridWords)) continue;
      if (lang !== 'es') {
        const clueKey = normalizeForLang(pick.clue, 'es');
        if (chosenClues.has(clueKey)) continue;
        chosenClues.add(clueKey);
      }
      chosen.push(pick);
      chosenGridWords.push(pick.gridWord);
      if (lang === 'ja' && pickLen === 2) twoKanaCount++;
    }
    if (chosen.length < wordCount) continue;

    // Place longest words first for tighter intersections
    const placementOrder = chosen
      .slice()
      .sort((a, b) => Array.from(b.gridWord).length - Array.from(a.gridWord).length);
    const grid: string[][] = Array.from({ length: size }, () => new Array<string>(size).fill(''));
    const axisMask: number[][] = Array.from({ length: size }, () => new Array<number>(size).fill(0));
    const entries: WordEntry[] = [];
    let placedAll = true;

    const requiredTypes: Array<'H' | 'V' | 'D'> = ['H', 'V', 'D'];

    for (let idx = 0; idx < placementOrder.length; idx++) {
      const item = placementOrder[idx];
      const chars = Array.from(item.gridWord);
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
              const check = canPlaceWord(grid, axisMask, chars, r, c, dir);
              if (check.ok && check.intersections > 0) {
                candidates.push({ r, c, dir, score: check.intersections });
              }
            }
          }
        }
        if (candidates.length > 0) {
          const maxScore = Math.max(...candidates.map((x) => x.score));
          const top = candidates.filter((x) => x.score === maxScore);
          const pick = top[Math.floor(prng() * top.length)];
          placeWord(grid, axisMask, chars, pick.r, pick.c, pick.dir);
          entries.push({
            clue: item.clue,
            display: item.display,
            gridWord: item.gridWord,
            reading: item.reading,
            kanji: item.kanji,
            start: [pick.r, pick.c],
            end: [
              pick.r + pick.dir.dy * (chars.length - 1),
              pick.c + pick.dir.dx * (chars.length - 1),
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
          const check = canPlaceWord(grid, axisMask, chars, r, c, dir);
          if (check.ok) {
            placeWord(grid, axisMask, chars, r, c, dir);
            entries.push({
              clue: item.clue,
              display: item.display,
              gridWord: item.gridWord,
              reading: item.reading,
              kanji: item.kanji,
              start: [r, c],
              end: [
                r + dir.dy * (chars.length - 1),
                c + dir.dx * (chars.length - 1),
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

    // For non-Spanish Learn modes (especially Japanese Kana), gently seed a few extra words
    // strictly inside empty cells before random filler so every board has extras to discover.
    if (lang !== 'es' && !customPool) {
      trySoftSeedExtras(
        grid,
        axisMask,
        entries,
        chosenGridWords,
        lang,
        resolvedJaScript,
        resolvedDiff,
        activeDict.curatedShortWords,
        activeDict.isExtraWord,
        activeDict.curatedDisplayMap,
        prng
      );
    }

    // Fill remaining empty cells with weighted language filler characters
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (grid[r][c] === '') {
          grid[r][c] = fillerChars[Math.floor(prng() * fillerChars.length)];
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

    const targetGridWordSet = new Set(entries.map((e) => e.gridWord));
    const extraWords = findExtraWordsOnGrid(
      grid,
      targetGridWordSet,
      activeDict.isExtraWord,
      activeDict.curatedDisplayMap
    );

    // Sort display list alphabetically by Spanish clue (never leak placement order)
    entries.sort((a, b) => a.clue.localeCompare(b.clue, 'es'));

    return {
      grid,
      size,
      words: entries,
      extraWords,
      seed: seedStr,
      difficulty: resolvedDiff,
      lang,
      jaScript: resolvedJaScript,
    };
  }

  throw new Error(`Could not generate valid wordsearch for lang=${lang}, difficulty=${resolvedDiff}, seed=${seedStr}`);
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

export function matchExtraPath(
  grid: string[][],
  path: [number, number][],
  extraWords: ReadonlyMap<string, ExtraWordEntry>,
  alreadyFound?: ReadonlySet<string> | ReadonlyMap<string, unknown>
): ExtraWordEntry | null {
  if (path.length < 2) return null;
  let fwd = '';
  for (let i = 0; i < path.length; i++) {
    const [r, c] = path[i];
    fwd += grid[r][c];
  }
  const bwd = reverseStr(fwd);
  const fEntry = extraWords.get(fwd) ?? null;
  const bEntry = extraWords.get(bwd) ?? null;
  if (alreadyFound) {
    if (fEntry && !alreadyFound.has(fEntry.gridWord)) return fEntry;
    if (bEntry && !alreadyFound.has(bEntry.gridWord)) return bEntry;
  }
  return fEntry ?? bEntry;
}
