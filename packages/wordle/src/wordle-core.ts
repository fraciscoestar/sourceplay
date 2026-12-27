export type TileStatus = 'correct' | 'present' | 'absent';

export interface TileEvaluation {
  char: string;
  status: TileStatus;
  isStart: boolean;
  isEnd: boolean;
  connectedLeft: boolean;
  connectedRight: boolean;
}

const ACCENT_MAP: Record<string, string> = {
  'Á': 'A',
  'É': 'E',
  'Í': 'I',
  'Ó': 'O',
  'Ú': 'U',
  'Ü': 'U',
  'á': 'A',
  'é': 'E',
  'í': 'I',
  'ó': 'O',
  'ú': 'U',
  'ü': 'U',
};

// Accent/diaeresis removal helper preserving Ñ
export function removeAccents(str: string): string {
  return str.replace(/[ÁÉÍÓÚÜáéíóúü]/g, (m) => ACCENT_MAP[m] || m);
}

export function filterInputChar(char: string, tildesMode: boolean): string | null {
  const upper = char.toUpperCase();
  if (/^[A-ZÑ]$/.test(upper)) {
    return upper;
  }
  if (/^[ÁÉÍÓÚÜ]$/.test(upper)) {
    return tildesMode ? upper : removeAccents(upper);
  }
  return null;
}

// Standard two-pass Wordle evaluation (fixed-length mode)
export function evaluateNormalGuess(guess: string, secret: string): TileEvaluation[] {
  const n = guess.length;
  const m = secret.length;
  const result: TileEvaluation[] = new Array(n);
  const remaining = new Map<string, number>();

  for (let i = 0; i < n; i++) {
    const ch = guess[i];
    if (i < m && ch === secret[i]) {
      result[i] = {
        char: ch,
        status: 'correct',
        isStart: false,
        isEnd: false,
        connectedLeft: false,
        connectedRight: false,
      };
    } else {
      result[i] = {
        char: ch,
        status: 'absent',
        isStart: false,
        isEnd: false,
        connectedLeft: false,
        connectedRight: false,
      };
    }
  }

  // Count unmatched characters in secret
  for (let j = 0; j < m; j++) {
    if (j < n && guess[j] === secret[j]) continue;
    const ch = secret[j];
    remaining.set(ch, (remaining.get(ch) || 0) + 1);
  }

  // Second pass: mark present letters up to available secret count
  for (let i = 0; i < n; i++) {
    if (result[i].status === 'correct') continue;
    const ch = guess[i];
    const count = remaining.get(ch) || 0;
    if (count > 0) {
      result[i].status = 'present';
      remaining.set(ch, count - 1);
    }
  }

  return result;
}

interface LetrosoState {
  greens: number;
  boundaries: number;
  connected: number;
  prevI: number;
  prevJ: number;
}

function isBetterState(a: LetrosoState, b: LetrosoState): boolean {
  if (a.greens !== b.greens) return a.greens > b.greens;
  if (a.boundaries !== b.boundaries) return a.boundaries > b.boundaries;
  return a.connected > b.connected;
}

// Exact Letroso evaluation via optimal LCS DP prioritizing (greens, boundaries, connected)
// plus the single non-boundary match demotion rule.
export function evaluateLetrosoGuess(guess: string, secret: string): TileEvaluation[] {
  const n = guess.length;
  const m = secret.length;
  const dp: Array<Array<LetrosoState | null>> = Array.from({ length: n }, () =>
    new Array<LetrosoState | null>(m).fill(null)
  );

  let bestState: LetrosoState | null = null;
  let bestI = -1;
  let bestJ = -1;

  for (let i = 0; i < n; i++) {
    const gc = guess[i];
    for (let j = 0; j < m; j++) {
      if (gc !== secret[j]) continue;

      const isStartPair = i === 0 && j === 0 ? 1 : 0;
      const isEndPair = i === n - 1 && j === m - 1 ? 1 : 0;

      // Base case: start subsequence at (i, j)
      let current: LetrosoState = {
        greens: 1,
        boundaries: isStartPair + isEndPair,
        connected: 0,
        prevI: -1,
        prevJ: -1,
      };

      // Extend from any strictly earlier matching pair (pi, pj)
      for (let pi = 0; pi < i; pi++) {
        for (let pj = 0; pj < j; pj++) {
          const prev = dp[pi][pj];
          if (!prev) continue;
          const candidate: LetrosoState = {
            greens: prev.greens + 1,
            boundaries: prev.boundaries + isEndPair,
            connected: prev.connected + (pi === i - 1 && pj === j - 1 ? 1 : 0),
            prevI: pi,
            prevJ: pj,
          };
          if (isBetterState(candidate, current)) {
            current = candidate;
          }
        }
      }

      dp[i][j] = current;
      if (!bestState || isBetterState(current, bestState)) {
        bestState = current;
        bestI = i;
        bestJ = j;
      }
    }
  }

  // Single non-boundary match demotion rule:
  // If only 1 letter aligns and it is neither the confirmed start nor confirmed end,
  // demote it to yellow (present) because relative order has no anchor.
  const alignedPairs: Array<[number, number]> = [];
  if (bestState && !(bestState.greens === 1 && bestState.boundaries === 0)) {
    let ci = bestI;
    let cj = bestJ;
    while (ci !== -1 && cj !== -1) {
      alignedPairs.push([ci, cj]);
      const st = dp[ci][cj]!;
      ci = st.prevI;
      cj = st.prevJ;
    }
    alignedPairs.reverse();
  }

  const greenMap = new Map<number, number>(alignedPairs);
  const usedSecret = new Set<number>(alignedPairs.map(([, j]) => j));

  const remaining = new Map<string, number>();
  for (let j = 0; j < m; j++) {
    if (usedSecret.has(j)) continue;
    const ch = secret[j];
    remaining.set(ch, (remaining.get(ch) || 0) + 1);
  }

  const result: TileEvaluation[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const ch = guess[i];
    const secretIdx = greenMap.get(i);
    if (secretIdx !== undefined) {
      result[i] = {
        char: ch,
        status: 'correct',
        isStart: i === 0 && secretIdx === 0,
        isEnd: i === n - 1 && secretIdx === m - 1,
        connectedLeft: i > 0 && greenMap.get(i - 1) === secretIdx - 1,
        connectedRight: i < n - 1 && greenMap.get(i + 1) === secretIdx + 1,
      };
    } else {
      const count = remaining.get(ch) || 0;
      if (count > 0) {
        remaining.set(ch, count - 1);
        result[i] = {
          char: ch,
          status: 'present',
          isStart: false,
          isEnd: false,
          connectedLeft: false,
          connectedRight: false,
        };
      } else {
        result[i] = {
          char: ch,
          status: 'absent',
          isStart: false,
          isEnd: false,
          connectedLeft: false,
          connectedRight: false,
        };
      }
    }
  }

  return result;
}

export function evaluateGuess(guess: string, secret: string, letrosoMode: boolean): TileEvaluation[] {
  return letrosoMode ? evaluateLetrosoGuess(guess, secret) : evaluateNormalGuess(guess, secret);
}

export function computeKeyboardStatuses(rows: TileEvaluation[][]): Map<string, TileStatus> {
  const statuses = new Map<string, TileStatus>();
  for (const row of rows) {
    for (const tile of row) {
      const prev = statuses.get(tile.char);
      if (tile.status === 'correct') {
        statuses.set(tile.char, 'correct');
      } else if (tile.status === 'present' && prev !== 'correct') {
        statuses.set(tile.char, 'present');
      } else if (tile.status === 'absent' && !prev) {
        statuses.set(tile.char, 'absent');
      }
    }
  }
  return statuses;
}

// Fast linear decoder for single-digit prefix front-coded newline-separated lists
export function unpackFrontCoded(packed: string): string[] {
  if (!packed) return [];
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
