import { SECRET_WORDS_PACKED } from './secret-words';
import { removeAccents, unpackFrontCoded } from './wordle-core';

export { removeAccents };

export const SECRET_POOL: string[] = unpackFrontCoded(SECRET_WORDS_PACKED);
export const SECRET_POOL_ACCENTED: string[] = SECRET_POOL.filter((w) => /[ÁÉÍÓÚÜ]/.test(w));

interface AffixRule {
  flag: string;
  strip: string;
  normStrip: string;
  add: string;
  normAdd: string;
  condRe: RegExp | null;
}

interface NormStemEntry {
  stem: string;
  flags: string;
}

let lemmaFlags: Map<string, string> | null = null;
let normBaseSet: Set<string> | null = null;
let normStemEntries: Map<string, NormStemEntry[]> | null = null;
let rulesByAdd: Map<string, AffixRule[]> | null = null;
let rulesByNormAdd: Map<string, AffixRule[]> | null = null;
let loadPromise: Promise<void> | null = null;

function pushToMap<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const existing = map.get(key);
  if (existing) {
    existing.push(value);
  } else {
    map.set(key, [value]);
  }
}

export function isDictionaryReady(): boolean {
  return lemmaFlags !== null;
}

export function preloadDictionary(): Promise<void> {
  if (lemmaFlags !== null) {
    return Promise.resolve();
  }
  if (loadPromise !== null) {
    return loadPromise;
  }

  loadPromise = import('./dictionary-data')
    .then(({ FLAG_SETS, LEMMAS_PACKED, AFFIX_RULES_PACKED }) => {
      const nextLemmaFlags = new Map<string, string>();
      const nextNormBaseSet = new Set<string>();
      const nextNormStemEntries = new Map<string, NormStemEntry[]>();

      // Decode front-coded lemmas with optional trailing lowercase flag-set code
      const lemmaLines = LEMMAS_PACKED.split('\n');
      let prev = '';
      for (let i = 0; i < lemmaLines.length; i++) {
        const line = lemmaLines[i];
        if (!line) continue;
        const prefixLen = line.charCodeAt(0) - 48;
        const lastCode = line.charCodeAt(line.length - 1);
        let suffix: string;
        let flags = '';
        if (lastCode >= 97 && lastCode <= 122) {
          suffix = line.slice(1, -1);
          flags = FLAG_SETS[lastCode - 97] || '';
        } else {
          suffix = line.slice(1);
        }
        const word = prev.slice(0, prefixLen) + suffix;
        prev = word;

        nextLemmaFlags.set(word, flags);
        if (word.length >= 4 && word.length <= 10) {
          nextNormBaseSet.add(removeAccents(word));
        }
        if (flags) {
          pushToMap(nextNormStemEntries, removeAccents(word), { stem: word, flags });
        }
      }

      // Guarantee invariant: every word in SECRET_POOL is accepted in both modes
      for (let i = 0; i < SECRET_POOL.length; i++) {
        const word = SECRET_POOL[i];
        if (!nextLemmaFlags.has(word)) {
          nextLemmaFlags.set(word, '');
        }
        nextNormBaseSet.add(removeAccents(word));
      }

      // Parse compact affix rules into reverse-lookup maps keyed by added suffix
      const nextRulesByAdd = new Map<string, AffixRule[]>();
      const nextRulesByNormAdd = new Map<string, AffixRule[]>();
      const ruleLines = AFFIX_RULES_PACKED.split('\n');
      for (let i = 0; i < ruleLines.length; i++) {
        const line = ruleLines[i];
        if (!line) continue;
        const parts = line.split('\t');
        const flag = parts[0];
        const strip = parts[1];
        const add = parts[2];
        const cond = parts[3];
        const rule: AffixRule = {
          flag,
          strip,
          normStrip: removeAccents(strip),
          add,
          normAdd: removeAccents(add),
          condRe: cond === '.' ? null : new RegExp(cond + '$'),
        };
        pushToMap(nextRulesByAdd, rule.add, rule);
        pushToMap(nextRulesByNormAdd, rule.normAdd, rule);
      }

      lemmaFlags = nextLemmaFlags;
      normBaseSet = nextNormBaseSet;
      normStemEntries = nextNormStemEntries;
      rulesByAdd = nextRulesByAdd;
      rulesByNormAdd = nextRulesByNormAdd;
    })
    .catch((err) => {
      loadPromise = null;
      throw err;
    });

  return loadPromise;
}

export function ensureDictionaryLoaded(): Promise<void> {
  return preloadDictionary();
}

export function isValidWord(word: string, tildesMode: boolean = false): boolean {
  if (!word || word.length < 4 || word.length > 10 || lemmaFlags === null) {
    return false;
  }

  const upper = word.toUpperCase();

  if (tildesMode) {
    if (lemmaFlags.has(upper)) return true;
    // Start at k = 0 so full-stem irregular rules (e.g. IR -> VAMOS, SER -> SOMOS) match
    for (let k = 0; k <= upper.length; k++) {
      const rules = rulesByAdd!.get(upper.slice(k));
      if (!rules) continue;
      const prefix = upper.slice(0, k);
      for (let i = 0; i < rules.length; i++) {
        const r = rules[i];
        const stem = prefix + r.strip;
        const fl = lemmaFlags.get(stem);
        if (fl && fl.includes(r.flag) && (!r.condRe || r.condRe.test(stem))) {
          return true;
        }
      }
    }
    return false;
  }

  const norm = removeAccents(upper);
  if (normBaseSet!.has(norm)) return true;
  for (let k = 0; k <= norm.length; k++) {
    const rules = rulesByNormAdd!.get(norm.slice(k));
    if (!rules) continue;
    const prefix = norm.slice(0, k);
    for (let i = 0; i < rules.length; i++) {
      const r = rules[i];
      const entries = normStemEntries!.get(prefix + r.normStrip);
      if (!entries) continue;
      for (let j = 0; j < entries.length; j++) {
        const e = entries[j];
        if (e.flags.includes(r.flag) && (!r.condRe || r.condRe.test(e.stem))) {
          return true;
        }
      }
    }
  }
  return false;
}

export function isTooShort(word: string): boolean {
  return word.length < 4;
}

export function getSeededWord(
  prng: () => number,
  tildesMode: boolean,
  exclude?: Set<string>
): string {
  const pool = tildesMode && SECRET_POOL_ACCENTED.length > 0 ? SECRET_POOL_ACCENTED : SECRET_POOL;
  let picked = pool[Math.floor(prng() * pool.length)];

  if (exclude && exclude.size < pool.length) {
    for (let attempt = 0; attempt < 20; attempt++) {
      const candidate = tildesMode ? picked : removeAccents(picked);
      if (!exclude.has(candidate)) {
        return candidate;
      }
      picked = pool[Math.floor(prng() * pool.length)];
    }
  }

  return tildesMode ? picked : removeAccents(picked);
}
