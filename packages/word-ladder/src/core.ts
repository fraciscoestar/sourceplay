import {
  LadderGraph,
  ensureCommonGraph,
  getFullLemmaGraph,
  getFullValidationGraph,
  getValidWordMap,
  removeAccents,
} from './dict';
import { mulberry32 } from './rng';

export type DifficultyKey = 'facil' | 'medio' | 'dificil' | 'experto';

export interface DifficultyConfig {
  key: DifficultyKey;
  label: string;
  sub: string;
  length: number;
  minPar: number;
  maxPar: number;
  needsFullDictForGen: boolean;
}

export const DIFFICULTIES: Record<DifficultyKey, DifficultyConfig> = {
  facil: { key: 'facil', label: 'Fácil', sub: '4 letras · Par 3–4', length: 4, minPar: 3, maxPar: 4, needsFullDictForGen: false },
  medio: { key: 'medio', label: 'Medio', sub: '5 letras · Par 4–5', length: 5, minPar: 4, maxPar: 5, needsFullDictForGen: false },
  dificil: { key: 'dificil', label: 'Difícil', sub: '5 letras · Par 6–8', length: 5, minPar: 6, maxPar: 8, needsFullDictForGen: false },
  experto: { key: 'experto', label: 'Experto', sub: '6 letras · Par 6–9', length: 6, minPar: 6, maxPar: 9, needsFullDictForGen: true },
};

export const DIFF_ORDER: DifficultyKey[] = ['facil', 'medio', 'dificil', 'experto'];

export interface LadderPuzzle {
  difficulty: DifficultyKey;
  length: number;
  startNorm: string;
  startDisplay: string;
  targetNorm: string;
  targetDisplay: string;
  par: number;
  optimalPath: string[]; // display words including start and target
}

export interface StepValidation {
  ok: boolean;
  norm?: string;
  display?: string;
  changedIndex?: number;
  error?: string;
}

export interface LadderHint {
  type: 'step' | 'rewind';
  pos?: number;
  mask?: string;
  rewindIndex?: number;
  message: string;
}

export function hammingDistance(a: string, b: string): number {
  if (a.length !== b.length) return -1;
  let d = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) d++;
  return d;
}

export function diffIndex(a: string, b: string): number {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return i;
  return -1;
}

function bfsDistancesFrom(graph: LadderGraph, start: string): { dist: Map<string, number>; parent: Map<string, string | null> } {
  const dist = new Map<string, number>();
  const parent = new Map<string, string | null>();
  dist.set(start, 0);
  parent.set(start, null);
  const q: string[] = [start];
  let head = 0;
  while (head < q.length) {
    const u = q[head++];
    const d = dist.get(u)!;
    const nbrs = graph.adj.get(u);
    if (!nbrs) continue;
    for (let i = 0; i < nbrs.length; i++) {
      const v = nbrs[i];
      if (!dist.has(v)) {
        dist.set(v, d + 1);
        parent.set(v, u);
        q.push(v);
      }
    }
  }
  return { dist, parent };
}

function reconstructPath(parent: Map<string, string | null>, target: string, display: Map<string, string>): string[] {
  const normPath: string[] = [];
  let cur: string | null | undefined = target;
  while (cur) {
    normPath.push(cur);
    cur = parent.get(cur);
  }
  normPath.reverse();
  return normPath.map((w) => display.get(w) ?? w);
}

export function findShortestPath(graph: LadderGraph, start: string, target: string): string[] | null {
  if (start === target) return [graph.display.get(start) ?? start];
  const parent = new Map<string, string | null>();
  parent.set(start, null);
  const q: string[] = [start];
  let head = 0;
  while (head < q.length) {
    const u = q[head++];
    const nbrs = graph.adj.get(u);
    if (!nbrs) continue;
    for (let i = 0; i < nbrs.length; i++) {
      const v = nbrs[i];
      if (parent.has(v)) continue;
      parent.set(v, u);
      if (v === target) return reconstructPath(parent, target, graph.display);
      q.push(v);
    }
  }
  return null;
}

function pickFromGraph(
  graph: LadderGraph,
  cfg: DifficultyConfig,
  rng: () => number
): LadderPuzzle | null {
  const wellConnected = graph.words.filter((w) => (graph.adj.get(w)?.length ?? 0) >= 2);
  if (wellConnected.length < 2) return null;

  for (let att = 0; att < 120; att++) {
    const start = wellConnected[Math.floor(rng() * wellConnected.length)];
    const { dist, parent } = bfsDistancesFrom(graph, start);
    const cands: string[] = [];
    dist.forEach((d, w) => {
      if (d >= cfg.minPar && d <= cfg.maxPar && (graph.adj.get(w)?.length ?? 0) >= 1) {
        cands.push(w);
      }
    });
    if (cands.length === 0) continue;
    const target = cands[Math.floor(rng() * cands.length)];
    const optimalPath = reconstructPath(parent, target, graph.display);
    return {
      difficulty: cfg.key,
      length: cfg.length,
      startNorm: start,
      startDisplay: graph.display.get(start) ?? start,
      targetNorm: target,
      targetDisplay: graph.display.get(target) ?? target,
      par: optimalPath.length - 1,
      optimalPath,
    };
  }
  return null;
}

export function generateLadderPuzzle(seed: number, diffKey: DifficultyKey): LadderPuzzle {
  const cfg = DIFFICULTIES[diffKey];
  const rng = mulberry32((seed ^ Math.imul(cfg.length, 0x9e3779b1)) >>> 0);

  // Try common curated Spanish graph first
  const common = ensureCommonGraph(cfg.length);
  const commonHit = pickFromGraph(common, cfg, rng);
  if (commonHit) return commonHit;

  // Fallback to full Spanish lemma graph (especially helpful for 6-letter long ladders)
  const lemmaGraph = getFullLemmaGraph(cfg.length);
  const lemmaHit = pickFromGraph(lemmaGraph, cfg, rng);
  if (lemmaHit) return lemmaHit;

  // Relaxed range fallback on lemma graph
  const relaxed: DifficultyConfig = { ...cfg, minPar: 2, maxPar: 12 };
  const anyHit = pickFromGraph(lemmaGraph, relaxed, rng);
  if (anyHit) return anyHit;

  // Ultimate deterministic fallback
  const fallbackWords = common.words.filter((w) => (common.adj.get(w)?.length ?? 0) >= 1);
  const s = fallbackWords[0] ?? 'CASA';
  const t = common.adj.get(s)?.[0] ?? 'CASO';
  return {
    difficulty: diffKey,
    length: s.length,
    startNorm: s,
    startDisplay: common.display.get(s) ?? s,
    targetNorm: t,
    targetDisplay: common.display.get(t) ?? t,
    par: 1,
    optimalPath: [common.display.get(s) ?? s, common.display.get(t) ?? t],
  };
}

export function validateLadderStep(
  prevNorm: string,
  candidateRaw: string,
  usedNorms: ReadonlySet<string>,
  length: number
): StepValidation {
  const norm = removeAccents(candidateRaw.trim().toUpperCase());
  if (norm.length !== length) {
    return { ok: false, error: `Escribe exactamente ${length} letras.` };
  }
  const dist = hammingDistance(prevNorm, norm);
  if (dist === 0) {
    return { ok: false, error: 'Debes cambiar exactamente una letra.' };
  }
  if (dist !== 1) {
    return { ok: false, error: `Solo puedes cambiar 1 letra (has cambiado ${dist}).` };
  }
  if (usedNorms.has(norm)) {
    return { ok: false, error: 'Ya usaste esa palabra en la escalera.' };
  }
  const map = getValidWordMap(length);
  const display = map.get(norm);
  if (!display) {
    return { ok: false, error: `«${candidateRaw.toUpperCase()}» no está en el diccionario.` };
  }
  return {
    ok: true,
    norm,
    display,
    changedIndex: diffIndex(prevNorm, norm),
  };
}

export function getLadderHint(puzzle: LadderPuzzle, currentNorm: string, rungCount: number): LadderHint {
  if (currentNorm === puzzle.targetNorm) {
    return { type: 'step', message: '¡Ya alcanzaste la palabra objetivo!' };
  }

  // First try common graph shortest path for crisp everyday Spanish hints
  const common = ensureCommonGraph(puzzle.length);
  let path = common.adj.has(currentNorm) && common.adj.has(puzzle.targetNorm)
    ? findShortestPath(common, currentNorm, puzzle.targetNorm)
    : null;

  if (!path) {
    const full = getFullValidationGraph(puzzle.length);
    path = findShortestPath(full, currentNorm, puzzle.targetNorm);
  }

  if (path && path.length >= 2) {
    const nextNorm = removeAccents(path[1]);
    const pos = diffIndex(currentNorm, nextNorm);
    const maskChars = currentNorm.split('');
    if (pos >= 0) maskChars[pos] = '_';
    return {
      type: 'step',
      pos,
      mask: maskChars.join(''),
      message: `Pista: cambia la letra ${pos + 1} (${maskChars.join('')}) → faltan ${path.length - 1} paso(s).`,
    };
  }

  return {
    type: 'rewind',
    rewindIndex: Math.max(0, rungCount - 2),
    message: 'Desde esta palabra no hay puente cercano. Prueba a retroceder un peldaño.',
  };
}
