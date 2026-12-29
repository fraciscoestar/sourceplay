import { SECRET_POOL, removeAccents } from '@sourceplay/wordle/src/words';

export { removeAccents };

export type DictMode = 'common' | 'lemmas' | 'full';

export function letterBit(chCode: number): number {
  if (chCode >= 65 && chCode <= 90) return chCode - 65; // A-Z
  if (chCode === 209) return 26; // Ñ
  return -1;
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

export function lettersFromMask(mask: number): string[] {
  const out: string[] = [];
  for (let b = 0; b < 27; b++) {
    if ((mask & (1 << b)) !== 0) {
      out.push(b === 26 ? 'Ñ' : String.fromCharCode(65 + b));
    }
  }
  return out;
}

interface WordEntry {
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

// Lazy synchronous common pool index (reuses Wordle's 5,433 curated Spanish words)
let commonEntries: WordEntry[] | null = null;
let pangramMasks: number[] | null = null;

// Lazy async full dictionary index (reuses Wordle's dictionary-data chunk)
let lemmaEntries: WordEntry[] | null = null;
let rulesByFlag: Map<string, AffixRule[]> | null = null;
let maxRuleStripLen = 0;
let fullLoadPromise: Promise<void> | null = null;

export function ensureCommonIndex(): { entries: WordEntry[]; pangramMasks: number[] } {
  if (commonEntries !== null && pangramMasks !== null) {
    return { entries: commonEntries, pangramMasks };
  }

  const entries: WordEntry[] = [];
  const masks = new Set<number>();
  const seenNorm = new Set<string>();

  for (let i = 0; i < SECRET_POOL.length; i++) {
    const display = SECRET_POOL[i].toUpperCase();
    const norm = removeAccents(display);
    if (norm.length < 4 || seenNorm.has(norm)) continue;
    const m = maskOf(norm);
    if (m <= 0) continue;
    seenNorm.add(norm);
    entries.push({ display, norm, mask: m, flags: '' });
    if (popcount(m) === 7) masks.add(m);
  }

  commonEntries = entries;
  pangramMasks = Array.from(masks);
  return { entries: commonEntries, pangramMasks };
}

export function isFullDictReady(): boolean {
  return lemmaEntries !== null && rulesByFlag !== null;
}

export function ensureFullDictionary(): Promise<void> {
  if (isFullDictReady()) return Promise.resolve();
  if (fullLoadPromise !== null) return fullLoadPromise;

  fullLoadPromise = import('@sourceplay/wordle/src/dictionary-data')
    .then(({ FLAG_SETS, LEMMAS_PACKED, AFFIX_RULES_PACKED }) => {
      const nextLemmas: WordEntry[] = [];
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

export interface MaskBucket {
  center: string;
  outer: string[];
  words: Map<string, string>; // normWord -> accented displayWord
  pangrams: string[]; // normWords that use all 7 letters
}

export function extractWordsForMask(mask: number, mode: DictMode): MaskBucket[] {
  const { entries: common } = ensureCommonIndex();
  const letters = lettersFromMask(mask);
  const buckets: MaskBucket[] = letters.map((center, idx) => ({
    center,
    outer: letters.filter((_, j) => j !== idx),
    words: new Map<string, string>(),
    pangrams: [],
  }));
  const bits = letters.map((ch) => 1 << letterBit(ch.charCodeAt(0)));
  const invMask = ~mask;

  const addWord = (norm: string, display: string, wm: number) => {
    if (norm.length < 4 || wm <= 0 || (wm & invMask) !== 0) return;
    const isPangram = wm === mask;
    for (let i = 0; i < 7; i++) {
      if ((wm & bits[i]) !== 0) {
        const b = buckets[i];
        if (!b.words.has(norm)) {
          b.words.set(norm, display);
          if (isPangram) b.pangrams.push(norm);
        }
      }
    }
  };

  for (let i = 0; i < common.length; i++) {
    const e = common[i];
    if ((e.mask & invMask) === 0) addWord(e.norm, e.display, e.mask);
  }

  if (mode !== 'common' && lemmaEntries !== null) {
    const expandInflections = mode === 'full' && rulesByFlag !== null;
    for (let i = 0; i < lemmaEntries.length; i++) {
      const e = lemmaEntries[i];
      if ((e.mask & invMask) === 0) {
        addWord(e.norm, e.display, e.mask);
      }
      if (!expandInflections || !e.flags) continue;

      // Fast prefix filter: skip stems whose immutable prefix has disallowed letters
      const checkLen = e.norm.length > maxRuleStripLen ? e.norm.length - maxRuleStripLen : 0;
      let prefixOk = true;
      for (let k = 0; k < checkLen; k++) {
        const bit = letterBit(e.norm.charCodeAt(k));
        if (bit < 0 || (mask & (1 << bit)) === 0) {
          prefixOk = false;
          break;
        }
      }
      if (!prefixOk) continue;

      for (let fi = 0; fi < e.flags.length; fi++) {
        const rules = rulesByFlag!.get(e.flags[fi]);
        if (!rules) continue;
        for (let ri = 0; ri < rules.length; ri++) {
          const r = rules[ri];
          if (r.condRe && !r.condRe.test(e.display)) continue;
          if (r.strip && !e.display.endsWith(r.strip)) continue;
          const form = (r.strip ? e.display.slice(0, -r.strip.length) : e.display) + r.add;
          if (form.length < 4 || form.length > 14) continue;
          const fn = removeAccents(form);
          const fm = maskOf(fn);
          if (fm > 0 && (fm & invMask) === 0) {
            addWord(fn, form, fm);
          }
        }
      }
    }
  }

  return buckets;
}

export function extractBonusWordsForHive(
  mask: number,
  center: string,
  coreWords: ReadonlyMap<string, string>
): Map<string, string> {
  const bonus = new Map<string, string>();
  if (lemmaEntries === null) return bonus;

  const invMask = ~mask;
  const centerBit = 1 << letterBit(center.charCodeAt(0));

  for (let i = 0; i < lemmaEntries.length; i++) {
    const e = lemmaEntries[i];
    if (
      (e.mask & invMask) === 0 &&
      (e.mask & centerBit) !== 0 &&
      e.norm.length >= 4 &&
      !coreWords.has(e.norm) &&
      !bonus.has(e.norm)
    ) {
      bonus.set(e.norm, e.display);
    }

    if (rulesByFlag === null || !e.flags) continue;

    const checkLen = e.norm.length > maxRuleStripLen ? e.norm.length - maxRuleStripLen : 0;
    let prefixOk = true;
    for (let k = 0; k < checkLen; k++) {
      const bit = letterBit(e.norm.charCodeAt(k));
      if (bit < 0 || (mask & (1 << bit)) === 0) {
        prefixOk = false;
        break;
      }
    }
    if (!prefixOk) continue;

    for (let fi = 0; fi < e.flags.length; fi++) {
      const rules = rulesByFlag.get(e.flags[fi]);
      if (!rules) continue;
      for (let ri = 0; ri < rules.length; ri++) {
        const r = rules[ri];
        if (r.condRe && !r.condRe.test(e.display)) continue;
        if (r.strip && !e.display.endsWith(r.strip)) continue;
        const form = (r.strip ? e.display.slice(0, -r.strip.length) : e.display) + r.add;
        if (form.length < 4 || form.length > 14) continue;
        const fn = removeAccents(form);
        const fm = maskOf(fn);
        if (
          fm > 0 &&
          (fm & invMask) === 0 &&
          (fm & centerBit) !== 0 &&
          !coreWords.has(fn) &&
          !bonus.has(fn)
        ) {
          bonus.set(fn, form);
        }
      }
    }
  }

  return bonus;
}
