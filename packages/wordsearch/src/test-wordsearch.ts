import {
  cleanWord,
  computeHintZone,
  countWordOccurrences,
  DIFFICULTIES,
  findExtraWordsOnGrid,
  generateWordSearch,
  getHintZoneSize,
  getSnappedPath,
  isPalindrome,
  isValidGridWordForLang,
  matchExtraPath,
  matchSelectionPath,
  pickJaScript,
  type DifficultyKey,
  type JaScript,
  type LanguageCode,
} from './core';
import { loadLanguageDict, normalizeForLang } from './dictionaries';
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

async function run(): Promise<void> {
  // 1. Spanish wordlist quality & purity (existing guarantees)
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

  // 2. Determinism & multi-seed generation across all difficulties (Spanish default)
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
      assertEq(board.lang, 'es', `${diff} seed-${s} lang`);

      for (let r = 0; r < board.size; r++) {
        for (let c = 0; c < board.size; c++) {
          const ch = board.grid[r][c];
          assert(/^[A-ZÑ]$/.test(ch), `${diff} invalid cell '${ch}'`);
          if (ch === 'K') kwCount.K++;
          if (ch === 'W') kwCount.W++;
          kwCount.total++;
        }
      }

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

        const rev = Array.from(w.gridWord).reverse().join('');
        for (let j = i + 1; j < board.words.length; j++) {
          const o = board.words[j].gridWord;
          assert(
            !w.gridWord.includes(o) && !o.includes(w.gridWord) && !rev.includes(o) && !o.includes(rev),
            `Substring conflict between ${w.gridWord} and ${o}`
          );
        }

        const path = getSnappedPath(w.start, w.end, board.size);
        const revPath = path.slice().reverse();
        assertEq(matchSelectionPath(board.grid, path, board.words)?.gridWord, w.gridWord, `forward match ${w.gridWord}`);
        assertEq(matchSelectionPath(board.grid, revPath, board.words)?.gridWord, w.gridWord, `reverse match ${w.gridWord}`);
      }
      assert(hasH && hasV && hasD, `${diff} seed-${s} includes H, V, and D`);
    }
  }

  assert(kwCount.W / kwCount.total < 0.005, `Excessive W filler rate: ${kwCount.W}/${kwCount.total}`);
  assert(kwCount.K / kwCount.total < 0.005, `Excessive K filler rate: ${kwCount.K}/${kwCount.total}`);

  // 3. Load all 5 full dictionary variants & verify inflections, curation, and anglicism filters
  const esDict = await loadLanguageDict('es');
  const enDict = await loadLanguageDict('en');
  const ruDict = await loadLanguageDict('ru');
  const jaHiraDict = await loadLanguageDict('ja', 'hiragana');
  const jaKataDict = await loadLanguageDict('ja', 'katakana');

  // Spanish clean 2-letter + full 3–14 Hunspell + anglicism rejections
  for (const w of ['AL', 'EL', 'FE', 'IR', 'YA']) {
    assert(esDict.isExtraWord(w), `ES clean 2-letter should accept ${w}`);
  }
  for (const w of ['CM', 'CL', 'BV', 'CF']) {
    assert(!esDict.isExtraWord(w), `ES 2-letter should reject abbreviation ${w}`);
  }
  for (const w of ['SOL', 'MAR', 'IRA', 'OCA', 'CASAS', 'CORREN', 'VAMOS', 'ARBOLES', 'CAMINANDO']) {
    assert(esDict.isExtraWord(w), `ES full dict should accept ${w}`);
  }
  for (const w of ['HOUSE', 'SOFTWARE', 'TEST', 'ABC', 'AVD']) {
    assert(!esDict.isExtraWord(w), `ES full dict should reject ${w}`);
  }

  // English clean 2-letter + full 3–14 Hunspell (suffix, prefix, cross)
  for (const w of ['AM', 'BE', 'GO', 'OX', 'UP']) {
    assert(enDict.isExtraWord(w), `EN clean 2-letter should accept ${w}`);
  }
  for (const w of ['BD', 'BF', 'BK', 'CC']) {
    assert(!enDict.isExtraWord(w), `EN 2-letter should reject abbreviation ${w}`);
  }
  for (const w of ['CAT', 'DOG', 'EKE', 'ODE', 'CATS', 'WALKED', 'WALKING', 'UNHAPPINESS', 'REPLAYED', 'DISAGREEING']) {
    assert(enDict.isExtraWord(w), `EN full dict should accept ${w}`);
  }
  for (const w of ['ABL', 'ABR', 'ACC']) {
    assert(!enDict.isExtraWord(w), `EN full dict should reject abbreviation ${w}`);
  }
  const enTargetMap = new Map(enDict.targetPool.map((e) => [e.gridWord, e]));
  assertEq(enTargetMap.get('MAD')?.clue, 'Loco', 'EN MAD clue should be Loco');
  assertEq(enTargetMap.get('CROOKED')?.clue, 'Torcido', 'EN CROOKED clue should be Torcido');

  // Russian clean 2-letter + full 3–14 Hunspell (preserving Ё)
  for (const w of ['ЁЖ', 'АД', 'ДА', 'ЕЁ', 'УМ', 'ЮГ']) {
    assert(ruDict.isExtraWord(w), `RU clean 2-letter should accept ${w}`);
  }
  for (const w of ['ДМ', 'ДН', 'ГЛ', 'ГМ']) {
    assert(!ruDict.isExtraWord(w), `RU 2-letter should reject abbreviation ${w}`);
  }
  for (const w of ['ДОМ', 'КОТ', 'ЛЁД', 'АУЛ', 'ДОМА', 'ДОМОВ', 'КОШКИ', 'КЛЁНЫ', 'ЁЛКИ']) {
    assert(ruDict.isExtraWord(w), `RU full dict should accept ${w}`);
  }
  for (const w of ['АБС', 'АВТ', 'АТМ']) {
    assert(!ruDict.isExtraWord(w), `RU full dict should reject abbreviation ${w}`);
  }
  assert(ruDict.fillerChars.includes('Ё'), 'RU fillerChars must include Ё');

  // Japanese per-seed Hiragana vs Katakana distribution (seeds 1..100, ~75/25)
  let hiraSeedCount = 0;
  let kataSeedCount = 0;
  for (let s = 1; s <= 100; s++) {
    const sc = pickJaScript(String(s));
    if (sc === 'hiragana') hiraSeedCount++;
    else kataSeedCount++;
  }
  assert(
    hiraSeedCount >= 62 && hiraSeedCount <= 88 && kataSeedCount >= 12 && kataSeedCount <= 38,
    `pickJaScript distribution off 75/25 target: hira=${hiraSeedCount}, kata=${kataSeedCount}`
  );
  console.log(`JA script distribution (seeds 1..100): hiragana=${hiraSeedCount}, katakana=${kataSeedCount}`);

  // Japanese full EDICT 2–14 checks, cross-script rejection & iconic 2-kana targets
  for (const w of ['ねこ', 'いぬ', 'やま', 'おなじ', 'いちまん']) {
    assert(jaHiraDict.isExtraWord(w), `JA Hira full EDICT accepts ${w}`);
  }
  for (const w of ['パン', 'アスキー']) {
    assert(!jaHiraDict.isExtraWord(w), `JA Hira rejects Katakana ${w}`);
  }
  for (const w of ['パン', 'バス', 'ドア', 'アンド', 'アスキー']) {
    assert(jaKataDict.isExtraWord(w), `JA Kata full EDICT accepts ${w}`);
  }
  for (const w of ['ねこ', 'いちまん']) {
    assert(!jaKataDict.isExtraWord(w), `JA Kata rejects Hiragana ${w}`);
  }

  const jaHiraTargetSet = new Set(jaHiraDict.targetPool.map((e) => e.gridWord));
  const jaKataTargetSet = new Set(jaKataDict.targetPool.map((e) => e.gridWord));
  for (const w of ['ねこ', 'いぬ', 'やま', 'みず']) {
    assert(jaHiraTargetSet.has(w), `JA Hira targets should include ${w}`);
  }
  for (const w of ['パン', 'バス', 'ドア', 'ゼロ']) {
    assert(jaKataTargetSet.has(w), `JA Kata targets should include ${w}`);
  }

  // Check script purity of fillers and targetPools
  assert(/^[\u3041-\u3096]+$/.test(jaHiraDict.fillerChars), 'JA Hira filler strictly hiragana');
  assert(/^[\u30A1-\u30FA]+$/.test(jaKataDict.fillerChars), 'JA Kata filler strictly katakana');
  for (const e of jaHiraDict.targetPool) {
    assert(isValidGridWordForLang(e.gridWord, 'ja', 'hiragana'), `JA Hira target invalid: ${e.gridWord}`);
  }
  for (const e of jaKataDict.targetPool) {
    assert(isValidGridWordForLang(e.gridWord, 'ja', 'katakana'), `JA Kata target invalid: ${e.gridWord}`);
  }

  // 4. Board generation across all 5 full dictionary variants × 4 difficulties
  const variants: Array<{ label: string; lang: LanguageCode; jaScript?: JaScript; dict: typeof esDict; cellRe: RegExp }> = [
    { label: 'es', lang: 'es', dict: esDict, cellRe: /^[A-ZÑ]$/ },
    { label: 'en', lang: 'en', dict: enDict, cellRe: /^[A-Z]$/ },
    { label: 'ru', lang: 'ru', dict: ruDict, cellRe: /^[А-ЯЁ]$/ },
    { label: 'ja:hiragana', lang: 'ja', jaScript: 'hiragana', dict: jaHiraDict, cellRe: /^[\u3041-\u3096]$/ },
    { label: 'ja:katakana', lang: 'ja', jaScript: 'katakana', dict: jaKataDict, cellRe: /^[\u30A1-\u30FA\u30FC]$/ },
  ];

  for (const v of variants) {
    assert(v.dict.targetPool.length >= 500, `${v.label} targetPool too small: ${v.dict.targetPool.length}`);
    const minLen = v.lang === 'ja' ? 2 : v.lang === 'es' ? 4 : 3;

    for (const e of v.dict.targetPool) {
      assert(e.clue.trim().length > 0, `${v.label} empty clue for ${e.display}`);
      const charLen = Array.from(e.gridWord).length;
      assert(charLen >= minLen && charLen <= 10, `${v.label} invalid length ${charLen} for ${e.gridWord}`);
      if (v.lang === 'ru' || v.lang === 'ja') {
        assert(!!e.reading && e.reading.length > 0, `${v.label} missing reading for ${e.display}`);
      }
    }

    for (const diff of diffs) {
      const cfg = DIFFICULTIES[diff];
      let totalExtras = 0;
      let totalMs = 0;

      for (let s = 1; s <= 10; s++) {
        const t0 = performance.now();
        const board = generateWordSearch(diff, `ml-${s}`, { lang: v.lang, jaScript: v.jaScript, dict: v.dict });
        totalMs += performance.now() - t0;

        assertEq(board.size, cfg.size, `${v.label} ${diff} seed ${s}: size`);
        assertEq(board.words.length, cfg.wordCount, `${v.label} ${diff} seed ${s}: wordCount`);
        assertEq(board.lang, v.lang, `${v.label} ${diff} seed ${s}: lang`);
        if (v.lang === 'ja') {
          assertEq(board.jaScript, v.jaScript, `${v.label} ${diff} seed ${s}: jaScript`);
        }

        // Every cell strictly matches script
        for (let r = 0; r < board.size; r++) {
          for (let c = 0; c < board.size; c++) {
            assert(v.cellRe.test(board.grid[r][c]), `${v.label} invalid grid cell '${board.grid[r][c]}'`);
          }
        }

        // Unique Spanish clues in Learn mode
        const clues = new Set<string>();
        const targetSet = new Set<string>();
        for (const w of board.words) {
          targetSet.add(w.gridWord);
          assert(isValidGridWordForLang(w.gridWord, v.lang, v.jaScript), `${v.label} invalid target ${w.gridWord}`);
          const expected = isPalindrome(w.gridWord) ? 2 : 1;
          assertEq(countWordOccurrences(board.grid, w.gridWord), expected, `${v.label} ${diff} exact count ${w.gridWord}`);
          if (v.lang !== 'es') {
            const ck = normalizeForLang(w.clue, 'es');
            assert(!clues.has(ck), `${v.label} ${diff} duplicate Spanish clue: ${w.clue}`);
            clues.add(ck);
          }
        }

        // Extra words: script-pure, non-empty, disjoint from targets
        assert(board.extraWords.size > 0, `${v.label} ${diff} ml-${s}: expected > 0 extraWords`);
        for (const ew of board.extraWords.keys()) {
          assert(!targetSet.has(ew), `${v.label} ${diff}: extra ${ew} collides with target`);
          assert(isValidGridWordForLang(ew, v.lang, v.jaScript), `${v.label} invalid extra ${ew}`);
        }

        // Rescan matches board.extraWords exactly
        const rescanned = findExtraWordsOnGrid(board.grid, targetSet, v.dict.isExtraWord, v.dict.curatedDisplayMap);
        assertEq(rescanned.size, board.extraWords.size, `${v.label} ${diff}: extra count matches rescan`);

        // Verify matchExtraPath forward & reverse & disambiguation
        const firstExtra = Array.from(board.extraWords.keys())[0];
        const revExtra = Array.from(firstExtra).reverse().join('');
        const expectedRev = board.extraWords.has(revExtra) ? revExtra : firstExtra;
        const eChars = Array.from(firstExtra);
        const dirs = [[0, 1], [1, 0], [1, 1], [0, -1], [-1, 0], [-1, -1], [1, -1], [-1, 1]];
        let matchedForward = false;
        let matchedReverse = false;
        let matchedDisambig = true;
        outer: for (let r = 0; r < board.size; r++) {
          for (let c = 0; c < board.size; c++) {
            for (const [dr, dc] of dirs) {
              const path: [number, number][] = [];
              let ok = true;
              for (let k = 0; k < eChars.length; k++) {
                const nr = r + dr * k;
                const nc = c + dc * k;
                if (nr < 0 || nr >= board.size || nc < 0 || nc >= board.size || board.grid[nr][nc] !== eChars[k]) {
                  ok = false;
                  break;
                }
                path.push([nr, nc]);
              }
              if (ok) {
                matchedForward = matchExtraPath(board.grid, path, board.extraWords)?.gridWord === firstExtra;
                matchedReverse = matchExtraPath(board.grid, path.slice().reverse(), board.extraWords)?.gridWord === expectedRev;
                if (board.extraWords.has(revExtra) && revExtra !== firstExtra) {
                  matchedDisambig =
                    matchExtraPath(board.grid, path, board.extraWords, new Set([firstExtra]))?.gridWord === revExtra;
                }
                break outer;
              }
            }
          }
        }
        assert(matchedForward && matchedReverse && matchedDisambig, `${v.label} ${diff}: matchExtraPath fwd/rev for ${firstExtra}`);

        totalExtras += board.extraWords.size;
      }

      const avgMs = totalMs / 10;
      assert(avgMs < 50, `${v.label} ${diff} generation too slow: ${avgMs.toFixed(1)}ms`);

      const d1 = generateWordSearch(diff, 'det-check', { lang: v.lang, jaScript: v.jaScript, dict: v.dict });
      const d2 = generateWordSearch(diff, 'det-check', { lang: v.lang, jaScript: v.jaScript, dict: v.dict });
      assertEq(JSON.stringify(d1.grid), JSON.stringify(d2.grid), `${v.label} ${diff} determinism`);

      console.log(
        `wordsearch ${v.label} ${diff}: avg ${avgMs.toFixed(1)}ms, avg extras ${(totalExtras / 10).toFixed(1)}`
      );
    }
  }

  // 5. Half-board hint zone bounds, containment, determinism, and non-centering offset
  assertEq(getHintZoneSize(8), 4, '8x8 hint zone size is 4');
  assertEq(getHintZoneSize(10), 5, '10x10 hint zone size is 5');
  assertEq(getHintZoneSize(12), 6, '12x12 hint zone size is 6');
  assertEq(getHintZoneSize(14), 7, '14x14 hint zone size is 7');

  for (const boardSize of [8, 10, 12, 14]) {
    const expectedSize = boardSize / 2;
    let centeredCount = 0;
    const zoneTests = 50;
    for (let i = 0; i < zoneTests; i++) {
      const margin = Math.max(1, Math.floor(expectedSize / 2));
      const span = Math.max(1, boardSize - margin * 2);
      const sr = margin + (i % span);
      const sc = margin + ((i * 3) % span);
      const z1 = computeHintZone([sr, sc], boardSize, `hint-test-${boardSize}-${i}`);
      const z2 = computeHintZone([sr, sc], boardSize, `hint-test-${boardSize}-${i}`);
      assertEq(JSON.stringify(z1), JSON.stringify(z2), `hint zone deterministic ${boardSize} #${i}`);
      assertEq(z1.size, expectedSize, `hint zone size for ${boardSize}x${boardSize}`);
      assert(z1.top >= 0 && z1.top + z1.size <= boardSize, `hint zone top in bounds (${boardSize})`);
      assert(z1.left >= 0 && z1.left + z1.size <= boardSize, `hint zone left in bounds (${boardSize})`);
      assert(sr >= z1.top && sr < z1.top + z1.size, `hint zone contains start row (${boardSize})`);
      assert(sc >= z1.left && sc < z1.left + z1.size, `hint zone contains start col (${boardSize})`);
      if (z1.top + Math.floor(z1.size / 2) === sr && z1.left + Math.floor(z1.size / 2) === sc) {
        centeredCount++;
      }
    }
    assert(
      centeredCount < zoneTests / 2,
      `hint zone (${boardSize}x${boardSize}) should be randomly offset, not always centered (${centeredCount}/${zoneTests})`
    );
  }

  // 6. Palindrome handling via wordPool parameter (no global mutation)
  const palBoard = generateWordSearch('facil', 'pal-seed', ['RADAR', 'SALAS', 'SOLOS', 'SOMOS', 'SERES']);
  assertEq(palBoard.words.length, 5, 'palindrome board word count');
  for (const w of palBoard.words) {
    assertEq(countWordOccurrences(palBoard.grid, w.gridWord), 2, `palindrome ${w.gridWord} appears twice`);
  }

  // 7. 8-way direction snapping
  const snapDiag = getSnappedPath([2, 2], [4, 5], 10);
  assertEq(snapDiag.length, 4, 'diagonal snap length');
  assertEq(snapDiag[snapDiag.length - 1].join(','), '5,5', 'diagonal snap endpoint');

  // 8. RNG parseSeed overflow safety
  assertEq(parseSeed('12345'), 12345, 'parseSeed normal uint32');
  assert(
    parseSeed('999999999999999999999') !== parseSeed('999999999999999999998'),
    'parseSeed hashes huge numeric strings without collision'
  );
  assertEq(parseSeed('abc'), hashSeed('abc'), 'parseSeed hashes text');
  const r = mulberry32(42)();
  assert(r >= 0 && r < 1, 'mulberry32 range');

  console.log(`ALL ${passed} WORDSEARCH TESTS PASSED`);
}

run().catch((err) => {
  throw err;
});
