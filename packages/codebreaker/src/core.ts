import { mulberry32 } from './rng';

export type DifficultyKey = 'facil' | 'medio' | 'dificil' | 'experto';

export interface DifficultyConfig {
  key: DifficultyKey;
  label: string;
  sub: string;
  tag: string;
  codeLen: number;
  numColors: number;
  allowRepeats: boolean;
  maxAttempts: number;
  hardMode: boolean;
}

export const DIFF_ORDER: DifficultyKey[] = ['facil', 'medio', 'dificil', 'experto'];

export const DIFFICULTIES: Record<DifficultyKey, DifficultyConfig> = {
  facil: {
    key: 'facil',
    label: 'Fácil',
    sub: '4 huecos · 6 símb. · sin repetir',
    tag: 'FÁCIL',
    codeLen: 4,
    numColors: 6,
    allowRepeats: false,
    maxAttempts: 10,
    hardMode: false,
  },
  medio: {
    key: 'medio',
    label: 'Medio',
    sub: '4 huecos · 6 símb. · repetir',
    tag: 'MEDIO',
    codeLen: 4,
    numColors: 6,
    allowRepeats: true,
    maxAttempts: 10,
    hardMode: false,
  },
  dificil: {
    key: 'dificil',
    label: 'Difícil',
    sub: '5 huecos · 8 símb. · repetir',
    tag: 'DIFÍCIL',
    codeLen: 5,
    numColors: 8,
    allowRepeats: true,
    maxAttempts: 10,
    hardMode: false,
  },
  experto: {
    key: 'experto',
    label: 'Experto',
    sub: '5 huecos · 8 símb. · Estricto',
    tag: 'EXPERTO · ESTRICTO',
    codeLen: 5,
    numColors: 8,
    allowRepeats: true,
    maxAttempts: 10,
    hardMode: true,
  },
};

export interface ClueResult {
  exact: number;
  misplaced: number;
}

export interface GuessRecord {
  guess: number[];
  exact: number;
  misplaced: number;
}

export type ConsistencyCheck =
  | { valid: true }
  | {
      valid: false;
      rowIndex: number;
      expectedExact: number;
      expectedMisplaced: number;
      actualExact: number;
      actualMisplaced: number;
    };

export interface CodebreakerHint {
  suggestion: number[];
  remaining: number;
}

export function evaluateGuess(secret: readonly number[], guess: readonly number[]): ClueResult {
  const len = secret.length;
  let exact = 0;
  const secCounts = new Int8Array(10);
  const guessCounts = new Int8Array(10);

  for (let i = 0; i < len; i++) {
    if (secret[i] === guess[i]) {
      exact++;
    } else {
      secCounts[secret[i]]++;
      guessCounts[guess[i]]++;
    }
  }

  let misplaced = 0;
  for (let c = 0; c < 10; c++) {
    misplaced += Math.min(secCounts[c], guessCounts[c]);
  }
  return { exact, misplaced };
}

export function checkHardModeConsistency(
  guess: readonly number[],
  history: readonly GuessRecord[]
): ConsistencyCheck {
  for (let i = 0; i < history.length; i++) {
    const prev = history[i];
    const res = evaluateGuess(guess, prev.guess);
    if (res.exact !== prev.exact || res.misplaced !== prev.misplaced) {
      return {
        valid: false,
        rowIndex: i,
        expectedExact: prev.exact,
        expectedMisplaced: prev.misplaced,
        actualExact: res.exact,
        actualMisplaced: res.misplaced,
      };
    }
  }
  return { valid: true };
}

export function generateSecretCode(seed: number, diffKey: DifficultyKey): number[] {
  const cfg = DIFFICULTIES[diffKey];
  const rng = mulberry32((seed ^ (cfg.codeLen * 0x9e3779b1) ^ (cfg.numColors * 0x85ebca6b)) >>> 0);

  if (cfg.allowRepeats) {
    const out: number[] = [];
    for (let i = 0; i < cfg.codeLen; i++) {
      out.push(Math.floor(rng() * cfg.numColors));
    }
    return out;
  }

  const pool = Array.from({ length: cfg.numColors }, (_, i) => i);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = pool[i];
    pool[i] = pool[j];
    pool[j] = tmp;
  }
  return pool.slice(0, cfg.codeLen);
}

function getConsistentCodes(cfg: DifficultyConfig, history: readonly GuessRecord[]): number[][] {
  const { codeLen, numColors, allowRepeats } = cfg;
  const out: number[][] = [];
  const cur = new Array<number>(codeLen);
  const used = new Uint8Array(numColors);

  function bt(pos: number): void {
    if (pos === codeLen) {
      for (let i = 0; i < history.length; i++) {
        const h = history[i];
        const res = evaluateGuess(cur, h.guess);
        if (res.exact !== h.exact || res.misplaced !== h.misplaced) return;
      }
      out.push(cur.slice());
      return;
    }
    for (let c = 0; c < numColors; c++) {
      if (!allowRepeats && used[c]) continue;
      cur[pos] = c;
      if (!allowRepeats) used[c] = 1;
      bt(pos + 1);
      if (!allowRepeats) used[c] = 0;
    }
  }

  bt(0);
  return out;
}

export function getCodebreakerHint(
  cfg: DifficultyConfig,
  history: readonly GuessRecord[]
): CodebreakerHint {
  if (history.length === 0) {
    if (!cfg.allowRepeats) {
      return {
        suggestion: Array.from({ length: cfg.codeLen }, (_, i) => i),
        remaining: cfg.codeLen === 4 ? 360 : 6720,
      };
    }
    return {
      suggestion:
        cfg.codeLen === 4 ? [0, 0, 1, 1] : [0, 0, 1, 1, 2],
      remaining: Math.pow(cfg.numColors, cfg.codeLen),
    };
  }

  const consistent = getConsistentCodes(cfg, history);
  if (consistent.length === 0) {
    return { suggestion: Array.from({ length: cfg.codeLen }, (_, i) => i % cfg.numColors), remaining: 0 };
  }
  if (consistent.length <= 2) {
    return { suggestion: consistent[0], remaining: consistent.length };
  }

  // Minimax over consistent candidates (always Hard Mode valid!)
  const maxCands = consistent.length <= 180 ? consistent.length : 80;
  const maxTargets = consistent.length <= 260 ? consistent.length : 220;
  const candStep = consistent.length / maxCands;
  const targetStep = consistent.length / maxTargets;

  let bestCode = consistent[0];
  let bestWorst = Infinity;
  const bucketSize = cfg.codeLen + 1;

  for (let ci = 0; ci < maxCands; ci++) {
    const cand = consistent[Math.floor(ci * candStep)];
    const buckets = new Int32Array(bucketSize * bucketSize);
    let worst = 0;

    for (let ti = 0; ti < maxTargets; ti++) {
      const target = consistent[Math.floor(ti * targetStep)];
      const res = evaluateGuess(target, cand);
      const bIdx = res.exact * bucketSize + res.misplaced;
      const cnt = ++buckets[bIdx];
      if (cnt > worst) {
        worst = cnt;
        if (worst >= bestWorst) break;
      }
    }

    if (worst < bestWorst) {
      bestWorst = worst;
      bestCode = cand;
    }
  }

  return { suggestion: bestCode, remaining: consistent.length };
}
