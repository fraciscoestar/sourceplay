import type { KanjiEntry, NokenLevel } from './dictionaries';
import { hashSeed, mulberry32 } from './rng';

export type PairMode = 'kanji-kanji' | 'kanji-es';
export type BoardSizeKey = 'facil' | 'medio' | 'dificil' | 'experto';

export const PAIR_MODES: readonly PairMode[] = ['kanji-kanji', 'kanji-es'];
export const BOARD_SIZE_ORDER: readonly BoardSizeKey[] = ['facil', 'medio', 'dificil', 'experto'];

export interface PairModeMeta {
  key: PairMode;
  label: string;
  shortTag: string;
  sub: string;
}

export const PAIR_MODE_META: Record<PairMode, PairModeMeta> = {
  'kanji-kanji': {
    key: 'kanji-kanji',
    label: 'Kanji ↔ Kanji',
    shortTag: 'K↔K',
    sub: 'Parejas idénticas con estudio en vivo',
  },
  'kanji-es': {
    key: 'kanji-es',
    label: 'Kanji ↔ Español',
    shortTag: 'K↔ES',
    sub: 'Une el kanji con su traducción y lectura',
  },
};

export interface BoardSizeConfig {
  key: BoardSizeKey;
  label: string;
  sub: string;
  pairs: number;
  colsDesktop: number;
  rowsDesktop: number;
  colsMobile: number;
  rowsMobile: number;
}

export const BOARD_SIZES: Record<BoardSizeKey, BoardSizeConfig> = {
  facil: {
    key: 'facil',
    label: 'Fácil',
    sub: '6 parejas · 12 cartas',
    pairs: 6,
    colsDesktop: 4,
    rowsDesktop: 3,
    colsMobile: 3,
    rowsMobile: 4,
  },
  medio: {
    key: 'medio',
    label: 'Medio',
    sub: '8 parejas · 16 cartas',
    pairs: 8,
    colsDesktop: 4,
    rowsDesktop: 4,
    colsMobile: 4,
    rowsMobile: 4,
  },
  dificil: {
    key: 'dificil',
    label: 'Difícil',
    sub: '10 parejas · 20 cartas',
    pairs: 10,
    colsDesktop: 5,
    rowsDesktop: 4,
    colsMobile: 4,
    rowsMobile: 5,
  },
  experto: {
    key: 'experto',
    label: 'Experto',
    sub: '15 parejas · 30 cartas',
    pairs: 15,
    colsDesktop: 6,
    rowsDesktop: 5,
    colsMobile: 5,
    rowsMobile: 6,
  },
};

export interface CardSpec {
  index: number;
  pairId: number;
  kind: 'kanji' | 'es';
  kanji: string;
  romaji: string;
  es: string;
}

export interface KanjiBoardDeal {
  noken: NokenLevel;
  pairMode: PairMode;
  sizeKey: BoardSizeKey;
  pairs: KanjiEntry[];
  cards: CardSpec[];
}

export interface HintResult {
  indices: [number, number];
  type: 'known' | 'peek';
}

export function normalizeSpanish(es: string): string {
  return es
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
}

function shuffle<T>(arr: T[], rng: () => number): void {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
}

export function dealKanjiBoard(
  entries: readonly KanjiEntry[],
  seedNum: number,
  noken: NokenLevel,
  pairMode: PairMode,
  sizeKey: BoardSizeKey
): KanjiBoardDeal {
  const cfg = BOARD_SIZES[sizeKey];
  const mixKey = `${noken}|${pairMode}|${sizeKey}`;
  const combinedSeed = (seedNum ^ hashSeed(mixKey)) >>> 0;
  const rng = mulberry32(combinedSeed);

  if (entries.length < cfg.pairs) {
    throw new Error(`Insufficient entries for ${noken}/${sizeKey}: ${entries.length} < ${cfg.pairs}`);
  }

  // Deterministic Fisher-Yates index order to draw unique kanji AND unique normalized es
  const order = entries.map((_, i) => i);
  shuffle(order, rng);

  const chosen: KanjiEntry[] = [];
  const usedKanji = new Set<string>();
  const usedEs = new Set<string>();

  for (let i = 0; i < order.length && chosen.length < cfg.pairs; i++) {
    const e = entries[order[i]];
    const normEs = normalizeSpanish(e.es);
    if (!normEs || usedKanji.has(e.kanji) || usedEs.has(normEs)) continue;
    usedKanji.add(e.kanji);
    usedEs.add(normEs);
    chosen.push(e);
  }

  if (chosen.length < cfg.pairs) {
    throw new Error(`Could not sample ${cfg.pairs} distinct Spanish translations for ${noken}`);
  }

  const rawCards: Omit<CardSpec, 'index'>[] = [];
  chosen.forEach((entry, pairId) => {
    rawCards.push({
      pairId,
      kind: 'kanji',
      kanji: entry.kanji,
      romaji: entry.romaji,
      es: entry.es,
    });
    rawCards.push({
      pairId,
      kind: pairMode === 'kanji-es' ? 'es' : 'kanji',
      kanji: entry.kanji,
      romaji: entry.romaji,
      es: entry.es,
    });
  });

  shuffle(rawCards, rng);
  const cards: CardSpec[] = rawCards.map((c, index) => ({ ...c, index }));

  return {
    noken,
    pairMode,
    sizeKey,
    pairs: chosen,
    cards,
  };
}

export function isAvoidableMismatch(
  cards: readonly CardSpec[],
  idxA: number,
  idxB: number,
  seenBeforeTurn: ReadonlySet<number>
): boolean {
  if (seenBeforeTurn.has(idxA) || seenBeforeTurn.has(idxB)) {
    return true;
  }
  const pairIdA = cards[idxA]?.pairId;
  for (let i = 0; i < cards.length; i++) {
    if (i !== idxA && cards[i].pairId === pairIdA && seenBeforeTurn.has(i)) {
      return true;
    }
  }
  return false;
}

export function getKanjiHint(
  cards: readonly CardSpec[],
  matchedPairIds: ReadonlySet<number>,
  seenIndices: ReadonlySet<number>,
  flippedIndices: readonly number[]
): HintResult | null {
  // 1. If exactly one unmatched card is currently open, point to its partner
  if (flippedIndices.length === 1) {
    const openIdx = flippedIndices[0];
    const openCard = cards[openIdx];
    if (openCard && !matchedPairIds.has(openCard.pairId)) {
      const partner = cards.find((c) => c.pairId === openCard.pairId && c.index !== openIdx);
      if (partner) {
        return {
          indices: [openIdx, partner.index],
          type: seenIndices.has(partner.index) ? 'known' : 'peek',
        };
      }
    }
  }

  // 2. Prefer an unmatched pair where BOTH cards were previously seen
  const byPair = new Map<number, number[]>();
  for (const c of cards) {
    if (matchedPairIds.has(c.pairId)) continue;
    const arr = byPair.get(c.pairId) ?? [];
    arr.push(c.index);
    byPair.set(c.pairId, arr);
  }

  let fallback: [number, number] | null = null;
  for (const pairIdxs of byPair.values()) {
    if (pairIdxs.length !== 2) continue;
    const [a, b] = pairIdxs;
    if (seenIndices.has(a) && seenIndices.has(b)) {
      return { indices: [a, b], type: 'known' };
    }
    if (!fallback) fallback = [a, b];
  }

  return fallback ? { indices: fallback, type: 'peek' } : null;
}

export function formatStudyBanner(card: Pick<CardSpec, 'kanji' | 'romaji' | 'es'>): string {
  return `${card.kanji} — ${card.es} · ${card.romaji}`;
}
