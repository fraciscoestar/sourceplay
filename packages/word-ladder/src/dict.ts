import { SECRET_POOL, removeAccents } from '@sourceplay/wordle/src/words';

export { removeAccents };

export interface LadderGraph {
  words: string[]; // normWords
  display: Map<string, string>; // normWord -> accented display word
  adj: Map<string, string[]>; // normWord -> neighbor normWords (Hamming distance 1)
}

interface AffixRule {
  strip: string;
  add: string;
  condRe: RegExp | null;
}

const commonGraphCache = new Map<number, LadderGraph>();
const fullGraphCache = new Map<number, LadderGraph>();

let fullWordMaps: Map<number, Map<string, string>> | null = null;
let fullLemmaGraphs = new Map<number, LadderGraph>();
let fullLoadPromise: Promise<void> | null = null;

function isValidAlpha(norm: string): boolean {
  for (let i = 0; i < norm.length; i++) {
    const c = norm.charCodeAt(i);
    if (!((c >= 65 && c <= 90) || c === 209)) return false; // A-Z or Ñ
  }
  return true;
}

export function buildWildcardGraph(displayMap: Map<string, string>): LadderGraph {
  const words = Array.from(displayMap.keys());
  const buckets = new Map<string, string[]>();

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    for (let p = 0; p < w.length; p++) {
      const key = w.slice(0, p) + '_' + w.slice(p + 1);
      const arr = buckets.get(key);
      if (arr) arr.push(w);
      else buckets.set(key, [w]);
    }
  }

  const adj = new Map<string, string[]>();
  for (let i = 0; i < words.length; i++) adj.set(words[i], []);

  buckets.forEach((group) => {
    if (group.length < 2) return;
    for (let i = 0; i < group.length; i++) {
      const u = group[i];
      const uAdj = adj.get(u)!;
      for (let j = i + 1; j < group.length; j++) {
        const v = group[j];
        uAdj.push(v);
        adj.get(v)!.push(u);
      }
    }
  });

  return { words, display: displayMap, adj };
}

export function ensureCommonGraph(length: number): LadderGraph {
  const cached = commonGraphCache.get(length);
  if (cached) return cached;

  const displayMap = new Map<string, string>();
  for (let i = 0; i < SECRET_POOL.length; i++) {
    const display = SECRET_POOL[i].toUpperCase();
    if (display.length !== length) continue;
    const norm = removeAccents(display);
    if (norm.length !== length || !isValidAlpha(norm)) continue;
    if (!displayMap.has(norm)) displayMap.set(norm, display);
  }
  const graph = buildWildcardGraph(displayMap);
  commonGraphCache.set(length, graph);
  return graph;
}

export function isFullDictReady(): boolean {
  return fullWordMaps !== null;
}

export function ensureFullDictionary(): Promise<void> {
  if (fullWordMaps !== null) return Promise.resolve();
  if (fullLoadPromise !== null) return fullLoadPromise;

  fullLoadPromise = import('@sourceplay/wordle/src/dictionary-data')
    .then(({ FLAG_SETS, LEMMAS_PACKED, AFFIX_RULES_PACKED }) => {
      const maps = new Map<number, Map<string, string>>();
      const lemmaMaps = new Map<number, Map<string, string>>();
      for (const len of [4, 5, 6]) {
        maps.set(len, new Map<string, string>());
        lemmaMaps.set(len, new Map<string, string>());
      }

      // Seed with common pool display words so common accent forms take precedence
      for (const len of [4, 5, 6]) {
        const cg = ensureCommonGraph(len);
        const dest = maps.get(len)!;
        const ldest = lemmaMaps.get(len)!;
        cg.display.forEach((disp, norm) => {
          dest.set(norm, disp);
          ldest.set(norm, disp);
        });
      }

      const rulesByFlag = new Map<string, AffixRule[]>();
      const ruleLines = AFFIX_RULES_PACKED.split('\n');
      for (let i = 0; i < ruleLines.length; i++) {
        const line = ruleLines[i];
        if (!line) continue;
        const parts = line.split('\t');
        const flag = parts[0];
        const rule: AffixRule = {
          strip: parts[1],
          add: parts[2],
          condRe: parts[3] === '.' ? null : new RegExp(parts[3] + '$'),
        };
        const arr = rulesByFlag.get(flag);
        if (arr) arr.push(rule);
        else rulesByFlag.set(flag, [rule]);
      }

      const addWord = (raw: string, isLemma: boolean) => {
        const len = raw.length;
        if (len < 4 || len > 6) return;
        const norm = removeAccents(raw);
        if (norm.length !== len || !isValidAlpha(norm)) return;
        const m = maps.get(len)!;
        if (!m.has(norm)) m.set(norm, raw);
        if (isLemma) {
          const lm = lemmaMaps.get(len)!;
          if (!lm.has(norm)) lm.set(norm, raw);
        }
      };

      const lines = LEMMAS_PACKED.split('\n');
      let prev = '';
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!line) continue;
        const p = line.charCodeAt(0) - 48;
        const lc = line.charCodeAt(line.length - 1);
        let suffix: string;
        let flags = '';
        if (lc >= 97 && lc <= 122) {
          suffix = line.slice(1, -1);
          flags = FLAG_SETS[lc - 97] || '';
        } else {
          suffix = line.slice(1);
        }
        const display = prev.slice(0, p) + suffix;
        prev = display;
        addWord(display, true);

        if (!flags) continue;
        for (let fi = 0; fi < flags.length; fi++) {
          const rules = rulesByFlag.get(flags[fi]);
          if (!rules) continue;
          for (let ri = 0; ri < rules.length; ri++) {
            const r = rules[ri];
            if (r.condRe && !r.condRe.test(display)) continue;
            if (r.strip && !display.endsWith(r.strip)) continue;
            const form = (r.strip ? display.slice(0, -r.strip.length) : display) + r.add;
            if (form.length >= 4 && form.length <= 6) {
              addWord(form, false);
            }
          }
        }
      }

      fullWordMaps = maps;
      fullLemmaGraphs = new Map<number, LadderGraph>();
      lemmaMaps.forEach((lm, len) => {
        // Store lazy builder inputs via empty cache replacement
        void lm;
        fullLemmaGraphs.delete(len);
      });
      cachedLemmaMaps = lemmaMaps;
    })
    .catch((err) => {
      fullLoadPromise = null;
      throw err;
    });

  return fullLoadPromise;
}

let cachedLemmaMaps: Map<number, Map<string, string>> | null = null;

export function getValidWordMap(length: number): Map<string, string> {
  if (fullWordMaps && fullWordMaps.has(length)) return fullWordMaps.get(length)!;
  return ensureCommonGraph(length).display;
}

export function getFullLemmaGraph(length: number): LadderGraph {
  const cached = fullLemmaGraphs.get(length);
  if (cached) return cached;
  if (cachedLemmaMaps && cachedLemmaMaps.has(length)) {
    const g = buildWildcardGraph(cachedLemmaMaps.get(length)!);
    fullLemmaGraphs.set(length, g);
    return g;
  }
  return ensureCommonGraph(length);
}

export function getFullValidationGraph(length: number): LadderGraph {
  const cached = fullGraphCache.get(length);
  if (cached) return cached;
  const g = buildWildcardGraph(getValidWordMap(length));
  fullGraphCache.set(length, g);
  return g;
}
