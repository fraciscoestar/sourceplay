// Front-coded & Hunspell affix-compressed full-dictionary matcher for Sopa de Letras (4–14 chars)

export interface AffixDictData {
  flagSets: string[];
  lemmasPacked: string;     // front-coded: <prefixChar><suffix>[\t<flagIdxBase36>]
  sfxRulesPacked: string;   // lines: <flag>\t<strip>\t<add>\t<cond>\t<cross:1|0>
  pfxRulesPacked?: string;  // lines: <flag>\t<strip>\t<add>\t<cond>\t<cross:1|0>
  stripAccents?: boolean;   // true for ES (accent-stripped grid), false for EN/RU
  minLen?: number;          // minimum accepted word length (default 3)
}

interface ParsedRule {
  flag: string;
  strip: string;
  normStrip: string;
  add: string;
  normAdd: string;
  cross: boolean;
  condRe: RegExp | null;
}

interface NormStemEntry {
  stem: string;
  flags: string;
}

function normalizeEsUpper(str: string): string {
  return str
    .replace(/Á/g, 'A')
    .replace(/É/g, 'E')
    .replace(/Í/g, 'I')
    .replace(/Ó/g, 'O')
    .replace(/Ú/g, 'U')
    .replace(/Ü/g, 'U');
}

function pushToMap<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const existing = map.get(key);
  if (existing) {
    existing.push(value);
  } else {
    map.set(key, [value]);
  }
}

export function unpackFrontCoded(packed: string): string[] {
  const lines = packed.split('\n');
  const out: string[] = [];
  let prev = '';
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const prefixLen = line.charCodeAt(0) - 48;
    const word = prev.slice(0, prefixLen) + line.slice(1);
    out.push(word);
    prev = word;
  }
  return out;
}

function parseRules(
  packed: string | undefined,
  isPrefix: boolean,
  stripAccents: boolean
): { byAdd: Map<string, ParsedRule[]>; maxAddLen: number } {
  const byAdd = new Map<string, ParsedRule[]>();
  let maxAddLen = 0;
  if (!packed) return { byAdd, maxAddLen };

  const lines = packed.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const parts = line.split('\t');
    const flag = parts[0];
    const strip = parts[1] || '';
    const add = parts[2] || '';
    const cond = parts[3] || '.';
    const cross = parts[4] === '1';
    const normStrip = stripAccents ? normalizeEsUpper(strip) : strip;
    const normAdd = stripAccents ? normalizeEsUpper(add) : add;
    const rule: ParsedRule = {
      flag,
      strip,
      normStrip,
      add,
      normAdd,
      cross,
      condRe: cond === '.' ? null : new RegExp(isPrefix ? '^' + cond : cond + '$'),
    };
    const key = stripAccents ? normAdd : add;
    if (key.length > maxAddLen) maxAddLen = key.length;
    pushToMap(byAdd, key, rule);
  }
  return { byAdd, maxAddLen };
}

export function createAffixMatcher(data: AffixDictData): (gridWord: string) => boolean {
  const stripAccents = Boolean(data.stripAccents);
  const minLen = data.minLen ?? 3;
  const { byAdd: sfxByAdd } = parseRules(data.sfxRulesPacked, false, stripAccents);
  const { byAdd: pfxByAdd, maxAddLen: maxPfxLen } = parseRules(data.pfxRulesPacked, true, stripAccents);
  const hasPfx = pfxByAdd.size > 0;

  if (stripAccents) {
    const normBaseSet = new Set<string>();
    const normStemEntries = new Map<string, NormStemEntry[]>();

    const lemmaLines = data.lemmasPacked.split('\n');
    let prev = '';
    for (let i = 0; i < lemmaLines.length; i++) {
      const line = lemmaLines[i];
      if (!line) continue;
      const prefixLen = line.charCodeAt(0) - 48;
      const tabIdx = line.indexOf('\t');
      let suffix: string;
      let flags = '';
      if (tabIdx !== -1) {
        suffix = line.slice(1, tabIdx);
        const flagIdx = parseInt(line.slice(tabIdx + 1), 36);
        flags = data.flagSets[flagIdx] || '';
      } else {
        suffix = line.slice(1);
      }
      const stem = prev.slice(0, prefixLen) + suffix;
      prev = stem;

      const normStem = normalizeEsUpper(stem);
      if (stem.length >= minLen && stem.length <= 14) {
        normBaseSet.add(normStem);
      }
      if (flags && stem.length >= 1 && stem.length <= 14) {
        pushToMap(normStemEntries, normStem, { stem, flags });
      }
    }

    return (gridWord: string): boolean => {
      const len = gridWord.length;
      if (len < minLen || len > 14) return false;
      if (normBaseSet.has(gridWord)) return true;

      // Suffix-only match (includes k = 0 for full-stem irregulars and k = len for zero-add rules)
      for (let k = 0; k <= len; k++) {
        const rules = sfxByAdd.get(gridWord.slice(k));
        if (!rules) continue;
        const prefix = gridWord.slice(0, k);
        for (let i = 0; i < rules.length; i++) {
          const r = rules[i];
          const entries = normStemEntries.get(prefix + r.normStrip);
          if (!entries) continue;
          for (let j = 0; j < entries.length; j++) {
            const e = entries[j];
            if (e.flags.includes(r.flag) && (!r.condRe || r.condRe.test(e.stem))) {
              return true;
            }
          }
        }
      }

      // Prefix-only & cross-product Prefix+Suffix match (when prefix rules exist)
      if (hasPfx) {
        const pLimit = Math.min(maxPfxLen, len - 1);
        for (let p = 1; p <= pLimit; p++) {
          const pRules = pfxByAdd.get(gridWord.slice(0, p));
          if (!pRules) continue;
          const tail = gridWord.slice(p);
          for (let pi = 0; pi < pRules.length; pi++) {
            const pr = pRules[pi];
            const rest = pr.normStrip + tail;
            const directEntries = normStemEntries.get(rest);
            if (directEntries) {
              for (let j = 0; j < directEntries.length; j++) {
                const e = directEntries[j];
                if (e.flags.includes(pr.flag) && (!pr.condRe || pr.condRe.test(e.stem))) {
                  return true;
                }
              }
            }
            if (!pr.cross) continue;
            for (let k = 0; k <= rest.length; k++) {
              const sRules = sfxByAdd.get(rest.slice(k));
              if (!sRules) continue;
              const prefix = rest.slice(0, k);
              for (let si = 0; si < sRules.length; si++) {
                const sr = sRules[si];
                if (!sr.cross) continue;
                const entries = normStemEntries.get(prefix + sr.normStrip);
                if (!entries) continue;
                for (let j = 0; j < entries.length; j++) {
                  const e = entries[j];
                  if (
                    e.flags.includes(sr.flag) &&
                    e.flags.includes(pr.flag) &&
                    (!sr.condRe || sr.condRe.test(e.stem)) &&
                    (!pr.condRe || pr.condRe.test(e.stem))
                  ) {
                    return true;
                  }
                }
              }
            }
          }
        }
      }

      return false;
    };
  }

  // Exact-character matcher (EN, RU — preserves Russian Ё)
  const baseSet = new Set<string>();
  const stemFlags = new Map<string, string>();

  const lemmaLines = data.lemmasPacked.split('\n');
  let prev = '';
  for (let i = 0; i < lemmaLines.length; i++) {
    const line = lemmaLines[i];
    if (!line) continue;
    const prefixLen = line.charCodeAt(0) - 48;
    const tabIdx = line.indexOf('\t');
    let suffix: string;
    let flags = '';
    if (tabIdx !== -1) {
      suffix = line.slice(1, tabIdx);
      const flagIdx = parseInt(line.slice(tabIdx + 1), 36);
      flags = data.flagSets[flagIdx] || '';
    } else {
      suffix = line.slice(1);
    }
    const stem = prev.slice(0, prefixLen) + suffix;
    prev = stem;

    if (stem.length >= minLen && stem.length <= 14) {
      baseSet.add(stem);
    }
    if (flags && stem.length >= 1 && stem.length <= 14) {
      stemFlags.set(stem, flags);
    }
  }

  return (gridWord: string): boolean => {
    const len = gridWord.length;
    if (len < minLen || len > 14) return false;
    if (baseSet.has(gridWord)) return true;

    // Suffix-only match
    for (let k = 0; k <= len; k++) {
      const rules = sfxByAdd.get(gridWord.slice(k));
      if (!rules) continue;
      const prefix = gridWord.slice(0, k);
      for (let i = 0; i < rules.length; i++) {
        const r = rules[i];
        const stem = prefix + r.strip;
        const fl = stemFlags.get(stem);
        if (fl && fl.includes(r.flag) && (!r.condRe || r.condRe.test(stem))) {
          return true;
        }
      }
    }

    // Prefix-only & cross-product Prefix+Suffix match (e.g. EN: UNHAPPINESS, REPLAYED, DISAGREEING)
    if (hasPfx) {
      const pLimit = Math.min(maxPfxLen, len - 1);
      for (let p = 1; p <= pLimit; p++) {
        const pRules = pfxByAdd.get(gridWord.slice(0, p));
        if (!pRules) continue;
        const tail = gridWord.slice(p);
        for (let pi = 0; pi < pRules.length; pi++) {
          const pr = pRules[pi];
          const rest = pr.strip + tail;
          const directFl = stemFlags.get(rest);
          if (directFl && directFl.includes(pr.flag) && (!pr.condRe || pr.condRe.test(rest))) {
            return true;
          }
          if (!pr.cross) continue;
          for (let k = 0; k <= rest.length; k++) {
            const sRules = sfxByAdd.get(rest.slice(k));
            if (!sRules) continue;
            const prefix = rest.slice(0, k);
            for (let si = 0; si < sRules.length; si++) {
              const sr = sRules[si];
              if (!sr.cross) continue;
              const stem = prefix + sr.strip;
              const fl = stemFlags.get(stem);
              if (
                fl &&
                fl.includes(sr.flag) &&
                fl.includes(pr.flag) &&
                (!sr.condRe || sr.condRe.test(stem)) &&
                (!pr.condRe || pr.condRe.test(stem))
              ) {
                return true;
              }
            }
          }
        }
      }
    }

    return false;
  };
}

export function createFrontCodedSetMatcher(
  packed: string,
  minLen = 2
): (gridWord: string) => boolean {
  const words = unpackFrontCoded(packed);
  const set = new Set<string>(words);
  return (gridWord: string): boolean => {
    const len = Array.from(gridWord).length;
    return len >= minLen && len <= 14 && set.has(gridWord);
  };
}
