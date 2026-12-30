import { SPANISH_WORDS } from '../words';
import { createAffixMatcher, createFrontCodedSetMatcher } from './affix';
import { SPANISH_EXTRA_2 } from './es-extra-2';
import {
  normalizeForLang,
  type JaScript,
  type LanguageCode,
  type LanguageDict,
  type LexiconEntry,
} from './types';

export type { JaScript, LanguageCode, LanguageDict, LexiconEntry };
export { normalizeForLang };

// Weighted Spanish letter pool (excludes K/W filler spam)
const SPANISH_FILLER_CHARS =
  'EEEEEEEEEEAAAAAAAAAOOOOOOOSSSSSSRRRRRRNNNNNNIIIIIIDDDDDLLLLLCCCCCTTTTTUUUUMMMPPPBBGGVVYYQHFFZJJÑX';

let spanishFallbackCache: LanguageDict | null = null;
const dictCache = new Map<string, LanguageDict>();
const dictPromises = new Map<string, Promise<LanguageDict>>();

function dictCacheKey(lang: LanguageCode, jaScript?: JaScript): string {
  return lang === 'ja' ? `ja:${jaScript ?? 'hiragana'}` : lang;
}

function buildSpanishBase(): {
  targetPool: LexiconEntry[];
  targetSet: Set<string>;
  curatedShortWords: string[];
  curatedShortSet: Set<string>;
  curatedDisplayMap: Map<string, string>;
} {
  const targetPool: LexiconEntry[] = [];
  const targetSet = new Set<string>();
  const curatedShortWords: string[] = [];
  const curatedShortSet = new Set<string>();
  const curatedDisplayMap = new Map<string, string>();

  for (let i = 0; i < SPANISH_WORDS.length; i++) {
    const display = SPANISH_WORDS[i];
    const gridWord = normalizeForLang(display, 'es');
    const entry: LexiconEntry = {
      gridWord,
      display,
      clue: display,
      isTarget: true,
    };
    targetPool.push(entry);
    targetSet.add(gridWord);
    if (!curatedDisplayMap.has(gridWord)) curatedDisplayMap.set(gridWord, display);
  }

  for (let i = 0; i < SPANISH_EXTRA_2.length; i++) {
    const display = SPANISH_EXTRA_2[i];
    const gridWord = normalizeForLang(display, 'es');
    if (!curatedShortSet.has(gridWord)) {
      curatedShortSet.add(gridWord);
      curatedShortWords.push(gridWord);
    }
    if (!curatedDisplayMap.has(gridWord)) curatedDisplayMap.set(gridWord, display);
  }

  return { targetPool, targetSet, curatedShortWords, curatedShortSet, curatedDisplayMap };
}

function makeExtraChecker(
  lang: LanguageCode,
  targetSet: ReadonlySet<string>,
  curatedShortSet: ReadonlySet<string>,
  fullMatcher: ((gridWord: string) => boolean) | null
): (gridWord: string) => boolean {
  if (lang === 'ja') {
    // Japanese uses full EDICT for 2–14 kana strictly for the active script
    return (gridWord: string): boolean => {
      const len = Array.from(gridWord).length;
      if (len < 2 || len > 14) return false;
      if (targetSet.has(gridWord)) return true;
      return fullMatcher ? fullMatcher(gridWord) : false;
    };
  }
  // ES / EN / RU: clean curated 2-letter set + full Hunspell 3–14 with inflections
  return (gridWord: string): boolean => {
    const len = gridWord.length;
    if (len === 2) return curatedShortSet.has(gridWord);
    if (len >= 3 && len <= 14) {
      if (targetSet.has(gridWord)) return true;
      return fullMatcher ? fullMatcher(gridWord) : false;
    }
    return false;
  };
}

// Synchronous curated-only fallback for synchronous callers (does NOT populate full dictCache)
export function getSpanishDict(): LanguageDict {
  if (spanishFallbackCache) return spanishFallbackCache;
  const base = buildSpanishBase();
  spanishFallbackCache = {
    lang: 'es',
    targetPool: base.targetPool,
    curatedShortWords: base.curatedShortWords,
    curatedShortSet: base.curatedShortSet,
    curatedDisplayMap: base.curatedDisplayMap,
    isExtraWord: makeExtraChecker('es', base.targetSet, base.curatedShortSet, null),
    fillerChars: SPANISH_FILLER_CHARS,
  };
  return spanishFallbackCache;
}

function unpackTargets(
  lang: LanguageCode,
  packed: string,
  format: 'en' | 'ru' | 'ja-hira' | 'ja-kata'
): { targetPool: LexiconEntry[]; targetSet: Set<string> } {
  const targetPool: LexiconEntry[] = [];
  const targetSet = new Set<string>();
  const lines = packed.split('\n');

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const parts = line.split('|');
    const display = parts[0];
    const clue = parts[1];
    if (!display || !clue) continue;
    const gridWord = normalizeForLang(display, lang);
    if (targetSet.has(gridWord)) continue;
    targetSet.add(gridWord);

    let reading: string | undefined;
    let kanji: string | undefined;
    if (format === 'ru' || format === 'ja-kata') {
      reading = parts[2] || undefined;
    } else if (format === 'ja-hira') {
      reading = parts[2] || undefined;
      kanji = parts[3] || undefined;
    }

    targetPool.push({
      gridWord,
      display,
      clue,
      reading,
      kanji,
      isTarget: true,
    });
  }

  return { targetPool, targetSet };
}

function buildShortSet(words: readonly string[], lang: LanguageCode): {
  curatedShortWords: string[];
  curatedShortSet: Set<string>;
} {
  const curatedShortWords: string[] = [];
  const curatedShortSet = new Set<string>();
  for (let i = 0; i < words.length; i++) {
    const gw = normalizeForLang(words[i], lang);
    if (!curatedShortSet.has(gw)) {
      curatedShortSet.add(gw);
      curatedShortWords.push(gw);
    }
  }
  return { curatedShortWords, curatedShortSet };
}

export function getCachedLanguageDict(lang: LanguageCode, jaScript?: JaScript): LanguageDict | null {
  return dictCache.get(dictCacheKey(lang, jaScript)) ?? null;
}

export function loadLanguageDict(lang: LanguageCode, jaScript?: JaScript): Promise<LanguageDict> {
  const key = dictCacheKey(lang, jaScript);
  const cached = dictCache.get(key);
  if (cached) return Promise.resolve(cached);
  const existing = dictPromises.get(key);
  if (existing) return existing;

  let promise: Promise<LanguageDict>;

  if (lang === 'es') {
    promise = import('./es-full').then((full) => {
      const base = buildSpanishBase();
      const fullMatcher = createAffixMatcher({
        flagSets: full.ES_FULL_FLAG_SETS,
        lemmasPacked: full.ES_FULL_LEMMAS_PACKED,
        sfxRulesPacked: full.ES_FULL_SFX_RULES_PACKED,
        stripAccents: true,
        minLen: 3,
      });
      return {
        lang: 'es',
        targetPool: base.targetPool,
        curatedShortWords: base.curatedShortWords,
        curatedShortSet: base.curatedShortSet,
        curatedDisplayMap: base.curatedDisplayMap,
        isExtraWord: makeExtraChecker('es', base.targetSet, base.curatedShortSet, fullMatcher),
        fillerChars: SPANISH_FILLER_CHARS,
      };
    });
  } else if (lang === 'en') {
    promise = Promise.all([import('./en'), import('./en-full')]).then(([cur, full]) => {
      const { targetPool, targetSet } = unpackTargets('en', cur.EN_TARGETS_PACKED, 'en');
      const { curatedShortWords, curatedShortSet } = buildShortSet(cur.EN_CURATED_2, 'en');
      const fullMatcher = createAffixMatcher({
        flagSets: full.EN_FULL_FLAG_SETS,
        lemmasPacked: full.EN_FULL_LEMMAS_PACKED,
        sfxRulesPacked: full.EN_FULL_SFX_RULES_PACKED,
        pfxRulesPacked: full.EN_FULL_PFX_RULES_PACKED,
        stripAccents: false,
        minLen: 3,
      });
      return {
        lang: 'en',
        targetPool,
        curatedShortWords,
        curatedShortSet,
        isExtraWord: makeExtraChecker('en', targetSet, curatedShortSet, fullMatcher),
        fillerChars: cur.EN_FILLER_CHARS,
      };
    });
  } else if (lang === 'ru') {
    promise = Promise.all([import('./ru'), import('./ru-full')]).then(([cur, full]) => {
      const { targetPool, targetSet } = unpackTargets('ru', cur.RU_TARGETS_PACKED, 'ru');
      const { curatedShortWords, curatedShortSet } = buildShortSet(cur.RU_CURATED_2, 'ru');
      const fullMatcher = createAffixMatcher({
        flagSets: full.RU_FULL_FLAG_SETS,
        lemmasPacked: full.RU_FULL_LEMMAS_PACKED,
        sfxRulesPacked: full.RU_FULL_SFX_RULES_PACKED,
        stripAccents: false,
        minLen: 3,
      });
      return {
        lang: 'ru',
        targetPool,
        curatedShortWords,
        curatedShortSet,
        isExtraWord: makeExtraChecker('ru', targetSet, curatedShortSet, fullMatcher),
        fillerChars: cur.RU_FILLER_CHARS,
      };
    });
  } else {
    const script: JaScript = jaScript ?? 'hiragana';
    if (script === 'hiragana') {
      promise = Promise.all([import('./ja'), import('./ja-hira-full')]).then(([cur, full]) => {
        const { targetPool, targetSet } = unpackTargets('ja', cur.JA_HIRA_TARGETS_PACKED, 'ja-hira');
        const shortSeeds = targetPool
          .filter((e) => {
            const l = Array.from(e.gridWord).length;
            return l >= 2 && l <= 3;
          })
          .map((e) => e.gridWord);
        const { curatedShortWords, curatedShortSet } = buildShortSet(shortSeeds, 'ja');
        const fullMatcher = createFrontCodedSetMatcher(full.JA_HIRA_FULL_PACKED, 2);
        return {
          lang: 'ja',
          jaScript: 'hiragana',
          targetPool,
          curatedShortWords,
          curatedShortSet,
          isExtraWord: makeExtraChecker('ja', targetSet, curatedShortSet, fullMatcher),
          fillerChars: cur.JA_HIRA_FILLER_CHARS,
        };
      });
    } else {
      promise = Promise.all([import('./ja'), import('./ja-kata-full')]).then(([cur, full]) => {
        const { targetPool, targetSet } = unpackTargets('ja', cur.JA_KATA_TARGETS_PACKED, 'ja-kata');
        const shortSeeds = targetPool
          .filter((e) => {
            const l = Array.from(e.gridWord).length;
            return l >= 2 && l <= 3;
          })
          .map((e) => e.gridWord);
        const { curatedShortWords, curatedShortSet } = buildShortSet(shortSeeds, 'ja');
        const fullMatcher = createFrontCodedSetMatcher(full.JA_KATA_FULL_PACKED, 2);
        return {
          lang: 'ja',
          jaScript: 'katakana',
          targetPool,
          curatedShortWords,
          curatedShortSet,
          isExtraWord: makeExtraChecker('ja', targetSet, curatedShortSet, fullMatcher),
          fillerChars: cur.JA_KATA_FILLER_CHARS,
        };
      });
    }
  }

  promise = promise
    .then((dict) => {
      dictCache.set(key, dict);
      return dict;
    })
    .catch((err) => {
      dictPromises.delete(key);
      throw err;
    });

  dictPromises.set(key, promise);
  return promise;
}
