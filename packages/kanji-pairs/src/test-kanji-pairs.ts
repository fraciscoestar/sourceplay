import {
  BOARD_SIZE_ORDER,
  BOARD_SIZES,
  PAIR_MODES,
  dealKanjiBoard,
  getKanjiHint,
  isAvoidableMismatch,
  normalizeSpanish,
} from './core';
import { NOKEN_ORDER, parsePackedDict, type KanjiEntry, type NokenLevel } from './dictionaries';
import { PACKED as N1_PACKED } from './dictionaries/n1';
import { PACKED as N2_PACKED } from './dictionaries/n2';
import { PACKED as N3_PACKED } from './dictionaries/n3';
import { PACKED as N4_PACKED } from './dictionaries/n4';
import { PACKED as N5_PACKED } from './dictionaries/n5';

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
}

const CJK_RE = /^[\u4e00-\u9fff]{1,4}$/;
const KANA_RE = /[\u3040-\u30ff\u31f0-\u31ff]/;
const ROMAJI_RE = /^[a-zāīūēō' -]+$/;

const dicts: Record<NokenLevel, KanjiEntry[]> = {
  n5: parsePackedDict(N5_PACKED),
  n4: parsePackedDict(N4_PACKED),
  n3: parsePackedDict(N3_PACKED),
  n2: parsePackedDict(N2_PACKED),
  n1: parsePackedDict(N1_PACKED),
};

// 1. Dictionary integrity checks across all 5 Nōken levels
const globalKanji = new Set<string>();
for (const level of NOKEN_ORDER) {
  const entries = dicts[level];
  assert(entries.length >= 1000, `${level.toUpperCase()} has only ${entries.length} entries (< 1000)`);
  for (const e of entries) {
    assert(CJK_RE.test(e.kanji), `Invalid kanji in ${level}: ${e.kanji}`);
    assert(!globalKanji.has(e.kanji), `Duplicate kanji across levels: ${e.kanji} in ${level}`);
    globalKanji.add(e.kanji);
    assert(e.romaji.length > 0 && ROMAJI_RE.test(e.romaji), `Invalid romaji in ${level}: ${e.kanji} -> ${e.romaji}`);
    assert(e.es.length >= 2, `Empty Spanish in ${level}: ${e.kanji}`);
    assert(!KANA_RE.test(e.kanji + e.romaji + e.es), `Kana leaked in ${level}: ${e.kanji}|${e.romaji}|${e.es}`);
  }
  console.log(`[OK] dict ${level.toUpperCase()}: ${entries.length} disjoint pure-Kanji entries`);
}

// 2. Board dealing across all 5 Nōken x 2 modes x 4 sizes x 10 seeds = 400 boards
let dealsChecked = 0;
for (const noken of NOKEN_ORDER) {
  for (const mode of PAIR_MODES) {
    for (const sizeKey of BOARD_SIZE_ORDER) {
      const cfg = BOARD_SIZES[sizeKey];
      for (let seed = 1; seed <= 10; seed++) {
        const d1 = dealKanjiBoard(dicts[noken], seed, noken, mode, sizeKey);
        const d2 = dealKanjiBoard(dicts[noken], seed, noken, mode, sizeKey);
        assert(d1.cards.length === cfg.pairs * 2, `Card count mismatch on ${noken}/${mode}/${sizeKey}#${seed}`);
        assert(d1.pairs.length === cfg.pairs, `Pair count mismatch`);
        assert(
          d1.cards.map((c) => `${c.pairId}:${c.kind}:${c.kanji}`).join(',') ===
            d2.cards.map((c) => `${c.pairId}:${c.kind}:${c.kanji}`).join(','),
          `Non-deterministic deal on ${noken}/${mode}/${sizeKey}#${seed}`
        );
        const seenKanji = new Set<string>();
        const seenEs = new Set<string>();
        const pairCounts = new Map<number, number>();
        for (const p of d1.pairs) {
          assert(!seenKanji.has(p.kanji), `Duplicate kanji on board`);
          const nes = normalizeSpanish(p.es);
          assert(!seenEs.has(nes), `Duplicate Spanish "${p.es}" on board ${noken}/${mode}/${sizeKey}#${seed}`);
          seenKanji.add(p.kanji);
          seenEs.add(nes);
        }
        for (const c of d1.cards) {
          pairCounts.set(c.pairId, (pairCounts.get(c.pairId) ?? 0) + 1);
        }
        for (const cnt of pairCounts.values()) {
          assert(cnt === 2, `Pair does not have 2 cards`);
        }
        dealsChecked++;
      }
    }
  }
}

// 3. Avoidable error & hint logic tests
const sample = dealKanjiBoard(dicts.n5, 42, 'n5', 'kanji-kanji', 'medio');
const firstCard = sample.cards[0];
const partnerCard = sample.cards.find((c) => c.pairId === firstCard.pairId && c.index !== firstCard.index)!;
const wrongCard = sample.cards.find((c) => c.pairId !== firstCard.pairId)!;

assert(!isAvoidableMismatch(sample.cards, firstCard.index, wrongCard.index, new Set()), 'Fresh unseen mismatch should NOT be avoidable');
assert(isAvoidableMismatch(sample.cards, firstCard.index, wrongCard.index, new Set([partnerCard.index])), 'Mismatch with partner already seen IS avoidable');
assert(isAvoidableMismatch(sample.cards, firstCard.index, wrongCard.index, new Set([wrongCard.index])), 'Mismatch with second card already seen IS avoidable');

const hOpen = getKanjiHint(sample.cards, new Set(), new Set([partnerCard.index]), [firstCard.index]);
assert(hOpen !== null && hOpen.type === 'known' && hOpen.indices[0] === firstCard.index && hOpen.indices[1] === partnerCard.index, 'Hint with open card should point to known partner');

const hBoth = getKanjiHint(sample.cards, new Set(), new Set([firstCard.index, partnerCard.index]), []);
assert(hBoth !== null && hBoth.type === 'known', 'Hint should prioritize known pair');

const hPeek = getKanjiHint(sample.cards, new Set(), new Set(), []);
assert(hPeek !== null && hPeek.type === 'peek', 'Hint on blank board should peek');

console.log(`ALL KANJI-PAIRS TESTS PASSED (${globalKanji.size} total unique entries, ${dealsChecked} boards verified)`);
