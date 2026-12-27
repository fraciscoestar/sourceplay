import {
  cleanWord,
  countWordOccurrences,
  DIFFICULTIES,
  generateWordSearch,
  getSnappedPath,
  isPalindrome,
  matchSelectionPath,
  type DifficultyKey,
} from './core';
import { hashSeed, mulberry32, parseSeed } from './rng';
import { SPANISH_WORDS } from './words';

let passed = 0;

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
  passed++;
}

function assertEq<T>(actual: T, expected: T, msg: string): void {
  if (actual !== expected) {
    throw new Error(`ASSERTION FAILED: ${msg} (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`);
  }
  passed++;
}

// 1. Wordlist quality & purity
assert(SPANISH_WORDS.length >= 4500, `SPANISH_WORDS too small: ${SPANISH_WORDS.length}`);
assertEq(cleanWord('áéíóúüñ'), 'AEIOUUÑ', 'cleanWord preserves Ñ and strips accents');

const seenNorm = new Set<string>();
const banned = [
  'SHOW', 'SHERIFF', 'ROCK', 'OKAY', 'CHANCE', 'BABE', 'JERSEY', 'JAZZ', 'CHEF',
  'FILM', 'SANDWICH', 'SOFTWARE', 'HALLOWEEN', 'QUEEN', 'WILD', 'JEEP', 'HOCKEY',
  'CRACK', 'SUSHI', 'TICKET', 'WHISKEY', 'WESTERN', 'KARATE', 'HACKER', 'POOL',
  'CRASH', 'KETCHUP', 'GHETTO', 'COOL', 'ZOOM', 'CHANGE', 'TOTENKOPF', 'NAZI',
  'FUHRER', 'DRACULA', 'BROOKLYN', 'TENNESSEE', 'PITTSBURGH', 'WISCONSIN',
  'WINCHESTER', 'BRIGHTON', 'MIERDA', 'PUTA', 'CARAJO', 'JODER', 'COÑO',
  'CABRÓN', 'PENDEJO', 'MARICÓN', 'PORNO', 'VERGA', 'FOLLAR', 'POLLA', 'PERRA',
  'BABYLON', 'ANAKIN', 'KRYPTON', 'KAPLAN', 'HOOVER',
];
const wordSet = new Set(SPANISH_WORDS);
for (const w of banned) {
  assert(!wordSet.has(w), `Banned word present in wordsearch wordlist: ${w}`);
}
for (const w of SPANISH_WORDS) {
  assert(/^[A-ZÑÁÉÍÓÚÜ]{4,10}$/.test(w), `Invalid word format: ${w}`);
  const norm = cleanWord(w);
  assert(!seenNorm.has(norm), `Accent-stripped collision for ${w} (${norm})`);
  seenNorm.add(norm);
}

// 2. Determinism & multi-seed generation across all difficulties
const diffs: DifficultyKey[] = ['facil', 'medio', 'dificil', 'experto'];
const kwCount = { K: 0, W: 0, total: 0 };

for (const diff of diffs) {
  const cfg = DIFFICULTIES[diff];
  const b1 = generateWordSearch(diff, 'sourceplay');
  const b2 = generateWordSearch(diff, 'sourceplay');
  assertEq(JSON.stringify(b1.grid), JSON.stringify(b2.grid), `${diff} determinism grid`);
  assertEq(JSON.stringify(b1.words), JSON.stringify(b2.words), `${diff} determinism words`);

  for (let s = 1; s <= 15; s++) {
    const board = generateWordSearch(diff, `seed-${s}`);
    assertEq(board.size, cfg.size, `${diff} seed-${s} size`);
    assertEq(board.words.length, cfg.wordCount, `${diff} seed-${s} word count`);

    // Every cell is valid uppercase Spanish letter
    for (let r = 0; r < board.size; r++) {
      for (let c = 0; c < board.size; c++) {
        const ch = board.grid[r][c];
        assert(/^[A-ZÑ]$/.test(ch), `${diff} invalid cell '${ch}'`);
        if (ch === 'K') kwCount.K++;
        if (ch === 'W') kwCount.W++;
        kwCount.total++;
      }
    }

    // Check direction types & exact occurrence counts & no forward/backward substrings
    let hasH = false;
    let hasV = false;
    let hasD = false;
    for (let i = 0; i < board.words.length; i++) {
      const w = board.words[i];
      const expected = isPalindrome(w.gridWord) ? 2 : 1;
      assertEq(countWordOccurrences(board.grid, w.gridWord), expected, `${diff} seed-${s} exact count for ${w.gridWord}`);

      const dr = w.end[0] - w.start[0];
      const dc = w.end[1] - w.start[1];
      if (dr === 0) hasH = true;
      else if (dc === 0) hasV = true;
      else hasD = true;

      if (diff === 'facil') {
        assert(dr >= 0 && dc >= 0, `facil must not use backward direction: ${w.gridWord} (${dr},${dc})`);
      }

      const rev = [...w.gridWord].reverse().join('');
      for (let j = i + 1; j < board.words.length; j++) {
        const o = board.words[j].gridWord;
        assert(
          !w.gridWord.includes(o) && !o.includes(w.gridWord) && !rev.includes(o) && !o.includes(rev),
          `Substring conflict between ${w.gridWord} and ${o}`
        );
      }

      // Verify matchSelectionPath works forward and reversed
      const path = getSnappedPath(w.start, w.end, board.size);
      const revPath = path.slice().reverse();
      assertEq(matchSelectionPath(board.grid, path, board.words)?.gridWord, w.gridWord, `forward match ${w.gridWord}`);
      assertEq(matchSelectionPath(board.grid, revPath, board.words)?.gridWord, w.gridWord, `reverse match ${w.gridWord}`);
    }
    assert(hasH && hasV && hasD, `${diff} seed-${s} includes H, V, and D`);
  }
}

// Verify weighted filler doesn't spam K/W
assert(kwCount.W / kwCount.total < 0.005, `Excessive W filler rate: ${kwCount.W}/${kwCount.total}`);
assert(kwCount.K / kwCount.total < 0.005, `Excessive K filler rate: ${kwCount.K}/${kwCount.total}`);

// 3. Palindrome handling via wordPool parameter (no global mutation)
const palBoard = generateWordSearch('facil', 'pal-seed', ['RADAR', 'SALAS', 'SOLOS', 'SOMOS', 'SERES']);
assertEq(palBoard.words.length, 5, 'palindrome board word count');
for (const w of palBoard.words) {
  assertEq(countWordOccurrences(palBoard.grid, w.gridWord), 2, `palindrome ${w.gridWord} appears twice`);
}

// 4. 8-way direction snapping
const snapDiag = getSnappedPath([2, 2], [4, 5], 10);
assertEq(snapDiag.length, 4, 'diagonal snap length');
assertEq(snapDiag[snapDiag.length - 1].join(','), '5,5', 'diagonal snap endpoint');

// 5. RNG parseSeed overflow safety
assertEq(parseSeed('12345'), 12345, 'parseSeed normal uint32');
assert(
  parseSeed('999999999999999999999') !== parseSeed('999999999999999999998'),
  'parseSeed hashes huge numeric strings without collision'
);
assertEq(parseSeed('abc'), hashSeed('abc'), 'parseSeed hashes text');
const r = mulberry32(42)();
assert(r >= 0 && r < 1, 'mulberry32 range');

console.log(`ALL ${passed} WORDSEARCH TESTS PASSED`);
