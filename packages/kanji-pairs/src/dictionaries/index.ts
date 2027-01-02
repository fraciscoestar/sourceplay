export type NokenLevel = 'n5' | 'n4' | 'n3' | 'n2' | 'n1';

export const NOKEN_ORDER: readonly NokenLevel[] = ['n5', 'n4', 'n3', 'n2', 'n1'];

export interface KanjiEntry {
  kanji: string;
  romaji: string;
  es: string;
}

export interface NokenMeta {
  key: NokenLevel;
  label: string;
  sub: string;
  count: number;
}

export const NOKEN_META: Record<NokenLevel, NokenMeta> = {
  n5: { key: 'n5', label: 'N5', sub: 'Básico · 1180 entradas', count: 1180 },
  n4: { key: 'n4', label: 'N4', sub: 'Elemental · 1300 entradas', count: 1300 },
  n3: { key: 'n3', label: 'N3', sub: 'Intermedio · 1400 entradas', count: 1400 },
  n2: { key: 'n2', label: 'N2', sub: 'Avanzado · 1400 entradas', count: 1400 },
  n1: { key: 'n1', label: 'N1', sub: 'Superior · 1550 entradas', count: 1550 },
};

const cache = new Map<NokenLevel, KanjiEntry[]>();

export function parsePackedDict(packed: string): KanjiEntry[] {
  const lines = packed.split('\n');
  const out: KanjiEntry[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const p1 = line.indexOf('|');
    if (p1 < 0) continue;
    const p2 = line.indexOf('|', p1 + 1);
    if (p2 < 0) continue;
    out.push({
      kanji: line.slice(0, p1),
      romaji: line.slice(p1 + 1, p2),
      es: line.slice(p2 + 1),
    });
  }
  return out;
}

export async function loadNokenDict(level: NokenLevel): Promise<KanjiEntry[]> {
  const cached = cache.get(level);
  if (cached) return cached;

  let mod: { PACKED: string };
  switch (level) {
    case 'n5':
      mod = await import('./n5');
      break;
    case 'n4':
      mod = await import('./n4');
      break;
    case 'n3':
      mod = await import('./n3');
      break;
    case 'n2':
      mod = await import('./n2');
      break;
    case 'n1':
      mod = await import('./n1');
      break;
  }
  const parsed = parsePackedDict(mod.PACKED);
  cache.set(level, parsed);
  return parsed;
}
