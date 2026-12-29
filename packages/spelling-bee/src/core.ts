import {
  DictMode,
  ensureCommonIndex,
  extractBonusWordsForHive,
  extractWordsForMask,
  letterBit,
  maskOf,
  removeAccents,
} from './dict';
import { mulberry32 } from './rng';

export type DifficultyKey = 'facil' | 'medio' | 'dificil' | 'experto';

export interface DifficultyConfig {
  key: DifficultyKey;
  label: string;
  sub: string;
  mode: DictMode;
  minWords: number;
  maxWords: number;
  winRatio: number;
}

export const DIFF_ORDER: DifficultyKey[] = ['facil', 'medio', 'dificil', 'experto'];

export const DIFFICULTIES: Record<DifficultyKey, DifficultyConfig> = {
  facil: {
    key: 'facil',
    label: 'Fácil',
    sub: 'Base común · meta 40%',
    mode: 'common',
    minWords: 16,
    maxWords: 55,
    winRatio: 0.4,
  },
  medio: {
    key: 'medio',
    label: 'Medio',
    sub: 'Base común · meta 60%',
    mode: 'common',
    minWords: 22,
    maxWords: 90,
    winRatio: 0.6,
  },
  dificil: {
    key: 'dificil',
    label: 'Difícil',
    sub: 'Base amplia · meta 45%',
    mode: 'lemmas',
    minWords: 35,
    maxWords: 260,
    winRatio: 0.45,
  },
  experto: {
    key: 'experto',
    label: 'Experto',
    sub: 'Completo · meta 55%',
    mode: 'full',
    minWords: 50,
    maxWords: 360,
    winRatio: 0.55,
  },
};

export interface RankDef {
  label: string;
  ratio: number;
}

export const RANKS: RankDef[] = [
  { label: 'Principiante', ratio: 0 },
  { label: 'Aprendiz', ratio: 0.15 },
  { label: 'Notable', ratio: 0.3 },
  { label: 'Destacado', ratio: 0.45 },
  { label: 'Brillante', ratio: 0.6 },
  { label: 'Genio', ratio: 0.75 },
  { label: 'Maestro', ratio: 1.0 },
];

export interface BeePuzzle {
  difficulty: DifficultyKey;
  mode: DictMode;
  center: string;
  outer: string[]; // length 6
  mask: number;
  validWords: Map<string, string>; // norm -> accented display (core words)
  bonusWords: Map<string, string>; // norm -> accented display (extra valid Spanish words)
  pangrams: Set<string>; // norm pangram words (core)
  totalScore: number;
  winTarget: number;
}

export type SubmitStatus =
  | 'ok'
  | 'pangram'
  | 'bonus'
  | 'bonus-pangram'
  | 'too-short'
  | 'missing-center'
  | 'bad-letter'
  | 'already-found'
  | 'invalid';

export interface SubmitResult {
  status: SubmitStatus;
  norm?: string;
  display?: string;
  points?: number;
  isBonus?: boolean;
  message: string;
}

export interface BeeHint {
  prefix: string;
  length: number;
  isPangram: boolean;
}

export function scoreWord(normWord: string, isPangram: boolean): number {
  if (normWord.length < 4) return 0;
  if (normWord.length === 4) return 1;
  return normWord.length + (isPangram ? 7 : 0);
}

export function getRankInfo(score: number, totalScore: number): { label: string; nextLabel: string | null; nextScore: number | null; pct: number } {
  const ratio = totalScore > 0 ? Math.min(1, score / totalScore) : 0;
  let idx = 0;
  for (let i = 0; i < RANKS.length; i++) {
    if (ratio >= RANKS[i].ratio) idx = i;
  }
  const next = idx + 1 < RANKS.length ? RANKS[idx + 1] : null;
  return {
    label: RANKS[idx].label,
    nextLabel: next ? next.label : null,
    nextScore: next ? Math.ceil(totalScore * next.ratio) : null,
    pct: Math.round(ratio * 100),
  };
}

function shuffle<T>(arr: T[], rng: () => number): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

export function generateBeePuzzle(seed: number, diffKey: DifficultyKey): BeePuzzle {
  const cfg = DIFFICULTIES[diffKey];
  const { pangramMasks } = ensureCommonIndex();
  const rng = mulberry32((seed ^ (cfg.minWords * 0x9e3779b1) ^ (cfg.mode.length * 0x85ebca6b)) >>> 0);

  const masksOrder = pangramMasks.slice();
  shuffle(masksOrder, rng);

  let best: { mask: number; center: string; outer: string[]; words: Map<string, string>; pangrams: string[]; dist: number } | null = null;
  const maxScan = Math.min(masksOrder.length, 45);
  const targetMid = (cfg.minWords + cfg.maxWords) / 2;

  for (let mi = 0; mi < maxScan; mi++) {
    const mask = masksOrder[mi];
    const buckets = extractWordsForMask(mask, cfg.mode);
    shuffle(buckets, rng);

    for (let bi = 0; bi < buckets.length; bi++) {
      const b = buckets[bi];
      if (b.pangrams.length === 0) continue;
      const count = b.words.size;
      if (count >= cfg.minWords && count <= cfg.maxWords) {
        return buildBeePuzzle(diffKey, cfg, mask, b.center, b.outer, b.words, b.pangrams, rng);
      }
      const dist = count < cfg.minWords ? cfg.minWords - count : count - cfg.maxWords;
      if (!best || dist < best.dist || (dist === best.dist && Math.abs(count - targetMid) < Math.abs(best.words.size - targetMid))) {
        best = { mask, center: b.center, outer: b.outer, words: b.words, pangrams: b.pangrams, dist };
      }
    }
    if (best && best.words.size >= 10 && mi >= 18) break;
  }

  if (best) {
    return buildBeePuzzle(diffKey, cfg, best.mask, best.center, best.outer, best.words, best.pangrams, rng);
  }

  // Fallback to first pangram mask
  const mask = pangramMasks[0];
  const fallbackBucket = extractWordsForMask(mask, 'common')[0];
  return buildBeePuzzle(diffKey, cfg, mask, fallbackBucket.center, fallbackBucket.outer, fallbackBucket.words, fallbackBucket.pangrams, rng);
}

function buildBeePuzzle(
  diffKey: DifficultyKey,
  cfg: DifficultyConfig,
  mask: number,
  center: string,
  outer: string[],
  words: Map<string, string>,
  pangramList: string[],
  rng: () => number
): BeePuzzle {
  const pangrams = new Set(pangramList);
  let totalScore = 0;
  for (const norm of words.keys()) {
    totalScore += scoreWord(norm, pangrams.has(norm));
  }
  const winTarget = Math.max(1, Math.ceil(totalScore * cfg.winRatio));
  const bonusWords =
    cfg.mode === 'full' ? new Map<string, string>() : extractBonusWordsForHive(mask, center, words);
  return {
    difficulty: diffKey,
    mode: cfg.mode,
    center,
    outer: shuffle(outer.slice(), rng),
    mask,
    validWords: words,
    bonusWords,
    pangrams,
    totalScore,
    winTarget,
  };
}

export function submitBeeWord(
  puzzle: BeePuzzle,
  foundSet: ReadonlySet<string>,
  rawInput: string
): SubmitResult {
  const norm = removeAccents(rawInput.trim().toUpperCase());
  if (norm.length < 4) {
    return { status: 'too-short', message: 'La palabra debe tener al menos 4 letras.' };
  }

  const wm = maskOf(norm);
  if (wm <= 0 || (wm & ~puzzle.mask) !== 0) {
    return { status: 'bad-letter', message: 'Usa solo las 7 letras del panal.' };
  }

  const cBit = 1 << letterBit(puzzle.center.charCodeAt(0));
  if ((wm & cBit) === 0) {
    return { status: 'missing-center', message: `Debe incluir la letra central «${puzzle.center}».` };
  }

  if (foundSet.has(norm)) {
    return { status: 'already-found', message: 'Ya encontraste esa palabra.' };
  }

  const display = puzzle.validWords.get(norm);
  if (display) {
    const isPangram = puzzle.pangrams.has(norm);
    const points = scoreWord(norm, isPangram);
    return {
      status: isPangram ? 'pangram' : 'ok',
      norm,
      display,
      points,
      isBonus: false,
      message: isPangram ? `¡PANGRAMA! ${display} (+${points} pts)` : `${display} (+${points} pts)`,
    };
  }

  const bonusDisplay = puzzle.bonusWords.get(norm);
  if (bonusDisplay) {
    const isPangram = wm === puzzle.mask;
    const points = scoreWord(norm, isPangram);
    return {
      status: isPangram ? 'bonus-pangram' : 'bonus',
      norm,
      display: bonusDisplay,
      points,
      isBonus: true,
      message: isPangram
        ? `¡PANGRAMA EXTRA! ${bonusDisplay} (+${points} pts)`
        : `Extra: ${bonusDisplay} (+${points} pts)`,
    };
  }

  return { status: 'invalid', message: 'No es una palabra válida en español.' };
}

export function getBeeHint(puzzle: BeePuzzle, foundSet: ReadonlySet<string>): BeeHint | null {
  let chosenNorm: string | null = null;

  // Suggest an unfound pangram once user has found at least 2 words, otherwise shortest unfound
  if (foundSet.size >= 2) {
    for (const p of puzzle.pangrams) {
      if (!foundSet.has(p)) {
        chosenNorm = p;
        break;
      }
    }
  }
  if (!chosenNorm) {
    let bestLen = Infinity;
    for (const norm of puzzle.validWords.keys()) {
      if (foundSet.has(norm)) continue;
      if (norm.length < bestLen) {
        bestLen = norm.length;
        chosenNorm = norm;
      }
    }
  }
  if (!chosenNorm) return null;
  const display = puzzle.validWords.get(chosenNorm)!;
  return {
    prefix: display.slice(0, 2),
    length: chosenNorm.length,
    isPangram: puzzle.pangrams.has(chosenNorm),
  };
}
