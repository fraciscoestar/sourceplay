import { SECRET_POOL, removeAccents } from '@sourceplay/wordle/src/words';

export { removeAccents };

export const VOWEL_MASK =
  (1 << 0) | // A
  (1 << 4) | // E
  (1 << 8) | // I
  (1 << 14) | // O
  (1 << 20); // U

export function letterBit(chCode: number): number {
  if (chCode >= 65 && chCode <= 90) return chCode - 65; // A-Z
  if (chCode === 209) return 26; // Ñ
  return -1;
}

export function bitToLetter(bit: number): string {
  return bit === 26 ? 'Ñ' : String.fromCharCode(65 + bit);
}

export function isValidAlpha(norm: string): boolean {
  for (let i = 0; i < norm.length; i++) {
    if (letterBit(norm.charCodeAt(i)) < 0) return false;
  }
  return norm.length > 0;
}

export function hasAdjacentDuplicate(norm: string): boolean {
  for (let i = 1; i < norm.length; i++) {
    if (norm.charCodeAt(i) === norm.charCodeAt(i - 1)) return true;
  }
  return false;
}

export function maskOf(normWord: string): number {
  let m = 0;
  for (let i = 0; i < normWord.length; i++) {
    const b = letterBit(normWord.charCodeAt(i));
    if (b < 0) return -1;
    m |= 1 << b;
  }
  return m;
}

export function popcount(x: number): number {
  let c = 0;
  let v = x;
  while (v !== 0) {
    v &= v - 1;
    c++;
  }
  return c;
}

export function canSpellNormInBox(norm: string, letterSide: Int8Array): boolean {
  if (norm.length < 4) return false;
  let prevSide = -1;
  for (let i = 0; i < norm.length; i++) {
    const b = letterBit(norm.charCodeAt(i));
    if (b < 0) return false;
    const s = letterSide[b];
    if (s < 0 || s === prevSide) return false;
    prevSide = s;
  }
  return true;
}

export interface CommonWordEntry {
  display: string;
  norm: string;
  mask: number;
  pop: number;
  firstBit: number;
  lastBit: number;
}

interface LemmaEntry {
  display: string;
  norm: string;
  mask: number;
  flags: string;
}

interface AffixRule {
  strip: string;
  add: string;
  condRe: RegExp | null;
}

// Synchronous common pool index (Wordle's 5,433 curated Spanish words, len >= 4)
let commonEntries: CommonWordEntry[] | null = null;
let commonByFirst: CommonWordEntry[][] | null = null;

// Lazy full Spanish dictionary index (Wordle's dictionary-data chunk)
let lemmaEntries: LemmaEntry[] | null = null;
let rulesByFlag: Map<string, AffixRule[]> | null = null;
let maxRuleStripLen = 0;
let fullLoadPromise: Promise<void> | null = null;

export function ensureCommonIndex(): {
  entries: CommonWordEntry[];
  byFirst: CommonWordEntry[][];
} {
  if (commonEntries !== null && commonByFirst !== null) {
    return { entries: commonEntries, byFirst: commonByFirst };
  }

  const entries: CommonWordEntry[] = [];
  const byFirst: CommonWordEntry[][] = Array.from({ length: 27 }, () => []);
  const seen = new Set<string>();

  for (let i = 0; i < SECRET_POOL.length; i++) {
    const display = SECRET_POOL[i].toUpperCase();
    const norm = removeAccents(display);
    if (norm.length < 4 || seen.has(norm) || !isValidAlpha(norm)) continue;
    if (hasAdjacentDuplicate(norm)) continue;
    const mask = maskOf(norm);
    if (mask <= 0) continue;
    const firstBit = letterBit(norm.charCodeAt(0));
    const lastBit = letterBit(norm.charCodeAt(norm.length - 1));
    if (firstBit < 0 || lastBit < 0) continue;
    seen.add(norm);
    const entry: CommonWordEntry = {
      display,
      norm,
      mask,
      pop: popcount(mask),
      firstBit,
      lastBit,
    };
    entries.push(entry);
    byFirst[firstBit].push(entry);
  }

  commonEntries = entries;
  commonByFirst = byFirst;
  return { entries: commonEntries, byFirst: commonByFirst };
}

export function isFullDictReady(): boolean {
  return lemmaEntries !== null && rulesByFlag !== null;
}

export function ensureFullDictionary(): Promise<void> {
  if (isFullDictReady()) return Promise.resolve();
  if (fullLoadPromise !== null) return fullLoadPromise;

  fullLoadPromise = import('@sourceplay/wordle/src/dictionary-data')
    .then(({ FLAG_SETS, LEMMAS_PACKED, AFFIX_RULES_PACKED }) => {
      const nextLemmas: LemmaEntry[] = [];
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
        const norm = removeAccents(display);
        const mask = maskOf(norm);
        if (mask <= 0) continue;
        nextLemmas.push({ display, norm, mask, flags });
      }

      const nextRules = new Map<string, AffixRule[]>();
      let nextMaxStrip = 0;
      const ruleLines = AFFIX_RULES_PACKED.split('\n');
      for (let i = 0; i < ruleLines.length; i++) {
        const line = ruleLines[i];
        if (!line) continue;
        const parts = line.split('\t');
        const flag = parts[0];
        const strip = parts[1];
        const add = parts[2];
        const cond = parts[3];
        if (strip.length > nextMaxStrip) nextMaxStrip = strip.length;
        const rule: AffixRule = {
          strip,
          add,
          condRe: cond === '.' ? null : new RegExp(cond + '$'),
        };
        const arr = nextRules.get(flag);
        if (arr) arr.push(rule);
        else nextRules.set(flag, [rule]);
      }

      lemmaEntries = nextLemmas;
      rulesByFlag = nextRules;
      maxRuleStripLen = nextMaxStrip;
    })
    .catch((err) => {
      fullLoadPromise = null;
      throw err;
    });

  return fullLoadPromise;
}

export interface BoxWordIndex {
  commonWords: Map<string, string>; // norm -> accented display
  allWords: Map<string, string>; // norm -> accented display (common + full dictionary)
  includesFull: boolean;
}

export function extractBoxWords(boxMask: number, letterSide: Int8Array): BoxWordIndex {
  const { entries: common } = ensureCommonIndex();
  const commonWords = new Map<string, string>();
  const allWords = new Map<string, string>();
  const invMask = ~boxMask;

  // Seed with curated common words first so familiar accented display forms win ties
  for (let i = 0; i < common.length; i++) {
    const e = common[i];
    if ((e.mask & invMask) !== 0) continue;
    if (!canSpellNormInBox(e.norm, letterSide)) continue;
    commonWords.set(e.norm, e.display);
    allWords.set(e.norm, e.display);
  }

  const includesFull = lemmaEntries !== null && rulesByFlag !== null;
  if (includesFull) {
    const lemmas = lemmaEntries!;
    const rulesMap = rulesByFlag!;

    for (let i = 0; i < lemmas.length; i++) {
      const e = lemmas[i];
      if ((e.mask & invMask) === 0 && e.norm.length >= 4 && !allWords.has(e.norm)) {
        if (canSpellNormInBox(e.norm, letterSide)) {
          allWords.set(e.norm, e.display);
        }
      }

      if (!e.flags) continue;

      // Fast immutable-prefix filter: skip stems whose untouched prefix breaks box letters or side transitions
      const checkLen = e.norm.length > maxRuleStripLen ? e.norm.length - maxRuleStripLen : 0;
      let prefixOk = true;
      let prevSide = -1;
      for (let k = 0; k < checkLen; k++) {
        const bit = letterBit(e.norm.charCodeAt(k));
        if (bit < 0) {
          prefixOk = false;
          break;
        }
        const s = letterSide[bit];
        if (s < 0 || s === prevSide) {
          prefixOk = false;
          break;
        }
        prevSide = s;
      }
      if (!prefixOk) continue;

      for (let fi = 0; fi < e.flags.length; fi++) {
        const rules = rulesMap.get(e.flags[fi]);
        if (!rules) continue;
        for (let ri = 0; ri < rules.length; ri++) {
          const r = rules[ri];
          if (r.condRe && !r.condRe.test(e.display)) continue;
          if (r.strip && !e.display.endsWith(r.strip)) continue;
          const form = (r.strip ? e.display.slice(0, -r.strip.length) : e.display) + r.add;
          if (form.length < 4) continue;
          const fn = removeAccents(form);
          if (allWords.has(fn)) continue;
          if (canSpellNormInBox(fn, letterSide)) {
            allWords.set(fn, form);
          }
        }
      }
    }
  }

  return { commonWords, allWords, includesFull };
}
