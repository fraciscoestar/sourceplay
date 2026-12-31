import {
  VOWEL_MASK,
  bitToLetter,
  ensureCommonIndex,
  letterBit,
  maskOf,
  popcount,
  removeAccents,
} from './dict';
import { mulberry32 } from './rng';

export type DifficultyKey = 'facil' | 'medio' | 'dificil' | 'experto';

export interface DifficultyConfig {
  label: string;
  par: number;
  minVowels: number;
  sub: string;
}

export const DIFF_ORDER: readonly DifficultyKey[] = ['facil', 'medio', 'dificil', 'experto'];

export const DIFFICULTIES: Record<DifficultyKey, DifficultyConfig> = {
  facil: {
    label: 'Fácil',
    par: 5,
    minVowels: 4,
    sub: 'Par ≤ 5 palabras · 4+ vocales',
  },
  medio: {
    label: 'Medio',
    par: 4,
    minVowels: 3,
    sub: 'Par ≤ 4 palabras · 3+ vocales',
  },
  dificil: {
    label: 'Difícil',
    par: 3,
    minVowels: 2,
    sub: 'Par ≤ 3 palabras',
  },
  experto: {
    label: 'Experto',
    par: 2,
    minVowels: 2,
    sub: 'Reto de 2 palabras',
  },
};

export interface LetterBoxedPuzzle {
  seedNum: number;
  difficulty: DifficultyKey;
  par: number;
  sides: [string[], string[], string[], string[]];
  letters: string[];
  boxMask: number;
  letterSide: Int8Array; // indexed by letterBit (0..26), -1 if not in box
  sampleSolution: [string, string]; // accented display words
  sampleSolutionNorm: [string, string]; // uppercase unaccented words (A-Z, Ñ)
  vowelCount: number;
}

export interface NodePosition {
  letter: string;
  bit: number;
  side: number; // 0: top, 1: right, 2: bottom, 3: left
  slot: number; // 0..2
  x: number; // SVG 0..100 coordinates
  y: number; // SVG 0..100 coordinates
}

export function buildNodePositions(
  sides: [string[], string[], string[], string[]]
): NodePosition[] {
  const coords: ReadonlyArray<ReadonlyArray<[number, number]>> = [
    [[30, 18], [50, 18], [70, 18]], // Top (left -> right)
    [[82, 30], [82, 50], [82, 70]], // Right (top -> bottom)
    [[70, 82], [50, 82], [30, 82]], // Bottom (right -> left)
    [[18, 70], [18, 50], [18, 30]], // Left (bottom -> top)
  ];
  const out: NodePosition[] = [];
  for (let side = 0; side < 4; side++) {
    for (let slot = 0; slot < 3; slot++) {
      const letter = sides[side][slot];
      const [x, y] = coords[side][slot];
      out.push({ letter, bit: letterBit(letter.charCodeAt(0)), side, slot, x, y });
    }
  }
  return out;
}

function shuffleInPlace<T>(arr: T[], rng: () => number): void {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
}

function buildSideMap(sides: [string[], string[], string[], string[]]): Int8Array {
  const map = new Int8Array(27);
  map.fill(-1);
  for (let s = 0; s < 4; s++) {
    for (let k = 0; k < sides[s].length; k++) {
      const b = letterBit(sides[s][k].charCodeAt(0));
      if (b >= 0) map[b] = s;
    }
  }
  return map;
}

/**
 * Finds a valid 4-side partition (3 letters per side) such that no consecutive
 * letter pair inside w1Norm or w2Norm shares the same side.
 */
function solveSideAssignment(
  w1Norm: string,
  w2Norm: string,
  unionMask: number,
  rng: () => number
): [string[], string[], string[], string[]] | null {
  const bits: number[] = [];
  for (let b = 0; b < 27; b++) {
    if ((unionMask & (1 << b)) !== 0) bits.push(b);
  }
  if (bits.length !== 12) return null;

  // Randomize vertex order so produced boards distribute letters evenly across sides
  shuffleInPlace(bits, rng);

  const bitToLocal = new Int8Array(27);
  bitToLocal.fill(-1);
  for (let i = 0; i < 12; i++) bitToLocal[bits[i]] = i;

  const adj = new Int32Array(12);
  const addWordEdges = (w: string): boolean => {
    let prev = bitToLocal[letterBit(w.charCodeAt(0))];
    if (prev < 0) return false;
    for (let i = 1; i < w.length; i++) {
      const cur = bitToLocal[letterBit(w.charCodeAt(i))];
      if (cur < 0 || cur === prev) return false;
      adj[prev] |= 1 << cur;
      adj[cur] |= 1 << prev;
      prev = cur;
    }
    return true;
  };
  if (!addWordEdges(w1Norm) || !addWordEdges(w2Norm)) return null;

  const deg = new Int8Array(12);
  for (let i = 0; i < 12; i++) {
    const d = popcount(adj[i]);
    if (d > 9) return null; // Cannot leave room on other 3 sides (max 9 letters)
    deg[i] = d;
  }

  const assigned = new Int8Array(12);
  assigned.fill(-1);
  const sideMasks = new Int32Array(4);
  const sideCounts = new Int8Array(4);
  const sideOrder = [0, 1, 2, 3];

  // Symmetry breaking: pin the highest-degree node to side 0
  let seedNode = 0;
  for (let i = 1; i < 12; i++) {
    if (deg[i] > deg[seedNode]) seedNode = i;
  }
  assigned[seedNode] = 0;
  sideMasks[0] |= 1 << seedNode;
  sideCounts[0] = 1;

  let nodesVisited = 0;
  const MAX_NODES = 2500;

  const backtrack = (placed: number): boolean => {
    if (placed === 12) return true;
    if (++nodesVisited > MAX_NODES) return false;

    // MRV: pick unassigned vertex with fewest legal sides (tie-break: highest degree)
    let bestU = -1;
    let bestChoices = 5;
    let bestDeg = -1;
    let bestLegalMask = 0;

    for (let u = 0; u < 12; u++) {
      if (assigned[u] !== -1) continue;
      let legalMask = 0;
      let choices = 0;
      for (let s = 0; s < 4; s++) {
        if (sideCounts[s] < 3 && (adj[u] & sideMasks[s]) === 0) {
          legalMask |= 1 << s;
          choices++;
        }
      }
      if (choices === 0) return false;
      if (choices < bestChoices || (choices === bestChoices && deg[u] > bestDeg)) {
        bestU = u;
        bestChoices = choices;
        bestDeg = deg[u];
        bestLegalMask = legalMask;
      }
    }

    for (let oi = 0; oi < 4; oi++) {
      const s = sideOrder[oi];
      if ((bestLegalMask & (1 << s)) === 0) continue;
      assigned[bestU] = s;
      sideMasks[s] |= 1 << bestU;
      sideCounts[s]++;
      if (backtrack(placed + 1)) return true;
      sideCounts[s]--;
      sideMasks[s] ^= 1 << bestU;
      assigned[bestU] = -1;
    }
    return false;
  };

  if (!backtrack(1)) return null;

  const sides: [string[], string[], string[], string[]] = [[], [], [], []];
  for (let i = 0; i < 12; i++) {
    sides[assigned[i]].push(bitToLetter(bits[i]));
  }
  for (let s = 0; s < 4; s++) shuffleInPlace(sides[s], rng);

  // Shuffle side order itself for visual variety
  const perm = [0, 1, 2, 3];
  shuffleInPlace(perm, rng);
  return [sides[perm[0]], sides[perm[1]], sides[perm[2]], sides[perm[3]]];
}

export function generateLetterBoxedPuzzle(
  seedNum: number,
  difficulty: DifficultyKey
): LetterBoxedPuzzle {
  const diffIdx = DIFF_ORDER.indexOf(difficulty);
  const cfg = DIFFICULTIES[difficulty];
  const mixedSeed = (seedNum ^ Math.imul(diffIdx + 1, 0x9E3779B9)) >>> 0;
  const rng = mulberry32(mixedSeed);

  const { entries, byFirst } = ensureCommonIndex();
  // Filter W1 candidates to words rich enough to pair into 12 distinct letters
  const w1Pool = entries.filter((e) => e.pop >= 5);
  const order = w1Pool.slice();
  shuffleInPlace(order, rng);

  const maxW1Tries = Math.min(order.length, 450);

  for (let i = 0; i < maxW1Tries; i++) {
    const w1 = order[i];
    const follow = byFirst[w1.lastBit];
    if (follow.length === 0) continue;

    const minP2 = 13 - w1.pop;
    const startIdx = Math.floor(rng() * follow.length);

    for (let k = 0; k < follow.length; k++) {
      const w2 = follow[(startIdx + k) % follow.length];
      if (w2.pop < minP2 || w2.norm === w1.norm) continue;
      const unionMask = w1.mask | w2.mask;
      if (popcount(unionMask) !== 12) continue;

      const vowelCount = popcount(unionMask & VOWEL_MASK);
      if (vowelCount < cfg.minVowels) continue;

      const sides = solveSideAssignment(w1.norm, w2.norm, unionMask, rng);
      if (!sides) continue;

      const letterSide = buildSideMap(sides);
      const letters = [...sides[0], ...sides[1], ...sides[2], ...sides[3]];
      return {
        seedNum,
        difficulty,
        par: cfg.par,
        sides,
        letters,
        boxMask: unionMask,
        letterSide,
        sampleSolution: [w1.display, w2.display],
        sampleSolutionNorm: [w1.norm, w2.norm],
        vowelCount,
      };
    }
  }

  // Deterministic exhaustive fallback (ignoring vowel preference only if needed)
  for (let i = 0; i < order.length; i++) {
    const w1 = order[i];
    const follow = byFirst[w1.lastBit];
    const minP2 = 13 - w1.pop;
    for (let k = 0; k < follow.length; k++) {
      const w2 = follow[k];
      if (w2.pop < minP2 || w2.norm === w1.norm) continue;
      const unionMask = w1.mask | w2.mask;
      if (popcount(unionMask) !== 12) continue;
      const sides = solveSideAssignment(w1.norm, w2.norm, unionMask, rng);
      if (!sides) continue;
      return {
        seedNum,
        difficulty,
        par: cfg.par,
        sides,
        letters: [...sides[0], ...sides[1], ...sides[2], ...sides[3]],
        boxMask: unionMask,
        letterSide: buildSideMap(sides),
        sampleSolution: [w1.display, w2.display],
        sampleSolutionNorm: [w1.norm, w2.norm],
        vowelCount: popcount(unionMask & VOWEL_MASK),
      };
    }
  }

  throw new Error('No se pudo generar un cuadro válido de 2 palabras.');
}

export interface WordValidationResult {
  ok: boolean;
  norm?: string;
  display?: string;
  mask?: number;
  error?: string;
}

export function validateLetterBoxedWord(
  rawWord: string,
  puzzle: LetterBoxedPuzzle,
  anchor: string | null,
  usedNorms: ReadonlySet<string>,
  validWords: ReadonlyMap<string, string>
): WordValidationResult {
  const norm = removeAccents(rawWord.trim().toUpperCase());

  if (norm.length === 0) {
    return { ok: false, error: 'Escribe una palabra primero.' };
  }

  if (anchor !== null && norm[0] !== anchor) {
    return { ok: false, error: `Debe empezar por «${anchor}».` };
  }

  let prevSide = -1;
  for (let i = 0; i < norm.length; i++) {
    const ch = norm[i];
    const bit = letterBit(ch.charCodeAt(0));
    if (bit < 0 || puzzle.letterSide[bit] < 0) {
      return { ok: false, error: `La letra «${ch}» no está en el cuadro.` };
    }
    const s = puzzle.letterSide[bit];
    if (s === prevSide) {
      return { ok: false, error: 'Dos letras seguidas no pueden estar en el mismo lado.' };
    }
    prevSide = s;
  }

  if (norm.length < 4) {
    return { ok: false, error: 'Mínimo 4 letras por palabra.' };
  }

  if (usedNorms.has(norm)) {
    return { ok: false, error: 'Ya usaste esa palabra.' };
  }

  const display = validWords.get(norm);
  if (!display) {
    return { ok: false, error: `«${norm}» no está en el diccionario.` };
  }

  return {
    ok: true,
    norm,
    display,
    mask: maskOf(norm),
  };
}

export interface LetterBoxedHint {
  ok: boolean;
  message: string;
  startLetter?: string;
  suggestedNorm?: string;
  suggestedLen?: number;
  newLettersCount?: number;
}

export function getLetterBoxedHint(
  puzzle: LetterBoxedPuzzle,
  anchor: string | null,
  coveredMask: number,
  usedNorms: ReadonlySet<string>,
  validWords: ReadonlyMap<string, string>,
  commonWords: ReadonlyMap<string, string>
): LetterBoxedHint {
  const uncoveredMask = puzzle.boxMask & ~coveredMask;
  if (uncoveredMask === 0) {
    return { ok: false, message: 'Ya has cubierto las 12 letras.' };
  }

  // Build quick lookup of outgoing unused words per starting letter bit
  const hasOutgoing = new Uint8Array(27);
  const candidates: Array<{
    norm: string;
    mask: number;
    newCount: number;
    isCommon: boolean;
    firstBit: number;
    lastBit: number;
    finishes: boolean;
  }> = [];

  validWords.forEach((_disp, norm) => {
    if (usedNorms.has(norm) || norm.length < 4) return;
    const fb = letterBit(norm.charCodeAt(0));
    const lb = letterBit(norm.charCodeAt(norm.length - 1));
    if (fb >= 0) hasOutgoing[fb] = 1;
    if (anchor !== null && norm[0] !== anchor) return;
    const m = maskOf(norm);
    if (m <= 0) return;
    const newCount = popcount(m & uncoveredMask);
    candidates.push({
      norm,
      mask: m,
      newCount,
      isCommon: commonWords.has(norm),
      firstBit: fb,
      lastBit: lb,
      finishes: (m & uncoveredMask) === uncoveredMask,
    });
  });

  if (candidates.length === 0) {
    return {
      ok: false,
      message: anchor
        ? `No quedan palabras que empiecen por «${anchor}». Deshaz la última palabra.`
        : 'No hay pistas disponibles para este cuadro.',
    };
  }

  let best = candidates[0];
  let bestScore = -1e9;

  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    let score = 0;
    if (c.finishes) score += 10000;
    score += c.newCount * 120;
    if (c.isCommon) score += 90;
    // Slight preference for words that continue cleanly
    if (!c.finishes && c.lastBit >= 0 && hasOutgoing[c.lastBit]) score += 45;
    // Nudge toward verified 2-word solution when starting fresh or matching step 2
    if (anchor === null && c.norm === puzzle.sampleSolutionNorm[0]) score += 140;
    if (anchor !== null && c.norm === puzzle.sampleSolutionNorm[1]) score += 140;
    // Favor readable medium lengths when tied
    score -= Math.abs(c.norm.length - 7) * 3;
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }

  const prefix = best.norm.slice(0, Math.min(2, best.norm.length));
  const msg = best.finishes
    ? `¡Cierra el cuadro! Prueba una palabra de ${best.norm.length} letras que empiece por «${prefix}…».`
    : best.newCount > 0
      ? `Prueba una palabra de ${best.norm.length} letras que empiece por «${prefix}…» (+${best.newCount} ${best.newCount === 1 ? 'letra nueva' : 'letras nuevas'}).`
      : `Prueba una palabra de ${best.norm.length} letras que empiece por «${prefix}…» para conectar con otra salida.`;

  return {
    ok: true,
    message: msg,
    startLetter: best.norm[0],
    suggestedNorm: best.norm,
    suggestedLen: best.norm.length,
    newLettersCount: best.newCount,
  };
}
