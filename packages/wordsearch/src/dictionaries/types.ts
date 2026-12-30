export type LanguageCode = 'es' | 'en' | 'ru' | 'ja';
export type JaScript = 'hiragana' | 'katakana';

export interface LexiconEntry {
  gridWord: string;  // Normalized characters placed on grid
  display: string;   // Accented / Ё-preserved / Kana display form
  clue: string;      // Spanish clue (equals display for 'es')
  reading?: string;  // Latin transliteration (RU) or Hepburn Romaji (JA)
  kanji?: string;    // Kanji form when applicable (JA)
  isTarget: boolean; // True for high-frequency everyday target candidates
}

export interface LanguageDict {
  lang: LanguageCode;
  jaScript?: JaScript;
  targetPool: LexiconEntry[];          // curated target-worthy entries
  curatedShortWords: readonly string[]; // curated 3-char normalized gridWords (for soft-seeding)
  curatedShortSet: ReadonlySet<string>; // curated 3-char normalized gridWords (for Extra validation)
  curatedDisplayMap?: ReadonlyMap<string, string>; // optional accented display map for Extra words (ES)
  isExtraWord: (gridWord: string) => boolean;      // validates 3-char curated + 4–14 full dict
  fillerChars: string;                 // frequency-weighted filler characters
}

export function normalizeForLang(word: string, lang: LanguageCode): string {
  const nfc = word.normalize('NFC').trim();
  if (lang === 'ja') {
    return nfc;
  }
  if (lang === 'ru') {
    return nfc.toUpperCase();
  }
  // es / en: strip Spanish accents/diaeresis while keeping Ñ
  return nfc
    .toLowerCase()
    .replace(/[áäàâ]/g, 'a')
    .replace(/[éëèê]/g, 'e')
    .replace(/[íïìî]/g, 'i')
    .replace(/[óöòô]/g, 'o')
    .replace(/[úüùû]/g, 'u')
    .toUpperCase();
}
