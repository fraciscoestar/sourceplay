import { mulberry32 } from './rng';

export type DifficultyKey = 'facil' | 'medio' | 'dificil' | 'experto';

export interface DifficultyConfig {
  key: DifficultyKey;
  label: string;
  sub: string;
  tagShort: string;
  tubeCount: number;
  minActive: number;
  maxActive: number;
  minDrops: number;
  maxDrops: number;
  maxSingleDrop: number;
  attempts: number;
  threshold: number;
  noteAxes: number;
  excludeBlack: boolean;
}

export const DIFF_ORDER: DifficultyKey[] = ['facil', 'medio', 'dificil', 'experto'];

export const DIFFICULTIES: Record<DifficultyKey, DifficultyConfig> = {
  facil: {
    key: 'facil',
    label: 'Fácil',
    sub: '4 tubos · Meta ≥ 92% · 6 pruebas',
    tagShort: 'FÁCIL · ≥92%',
    tubeCount: 4,
    minActive: 2,
    maxActive: 2,
    minDrops: 2,
    maxDrops: 4,
    maxSingleDrop: 3,
    attempts: 6,
    threshold: 92.0,
    noteAxes: 3,
    excludeBlack: false,
  },
  medio: {
    key: 'medio',
    label: 'Medio',
    sub: '5 tubos · Meta ≥ 95% · 6 pruebas',
    tagShort: 'MEDIO · ≥95%',
    tubeCount: 5,
    minActive: 2,
    maxActive: 3,
    minDrops: 3,
    maxDrops: 6,
    maxSingleDrop: 4,
    attempts: 6,
    threshold: 95.0,
    noteAxes: 3,
    excludeBlack: false,
  },
  dificil: {
    key: 'dificil',
    label: 'Difícil',
    sub: '6 tubos · Meta ≥ 97% · 5 pruebas',
    tagShort: 'DIFÍCIL · ≥97%',
    tubeCount: 6,
    minActive: 3,
    maxActive: 3,
    minDrops: 4,
    maxDrops: 7,
    maxSingleDrop: 4,
    attempts: 5,
    threshold: 97.0,
    noteAxes: 2,
    excludeBlack: false,
  },
  experto: {
    key: 'experto',
    label: 'Experto',
    sub: '7 tubos sin Negro · Meta ≥ 98.5%',
    tagShort: 'EXPERTO · ≥98.5%',
    tubeCount: 7,
    minActive: 3,
    maxActive: 4,
    minDrops: 4,
    maxDrops: 8,
    maxSingleDrop: 4,
    attempts: 5,
    threshold: 98.5,
    noteAxes: 1,
    excludeBlack: true,
  },
};

export interface LabColor {
  L: number;
  a: number;
  b: number;
  C: number;
  h: number; // degrees [0, 360)
}

export interface MixedColor {
  hex: string;
  rgb: [number, number, number];
  lab: LabColor;
  spectrum: Float64Array;
}

export interface PigmentDef {
  id: string;
  name: string;
  shortName: string;
  strength: number;
  reflectance: Float64Array;
  ks: Float64Array;
  hex: string;
  lab: LabColor;
}

export interface ColorMixPuzzle {
  difficulty: DifficultyKey;
  paletteIds: string[];
  recipe: number[]; // parallel to paletteIds, gcd === 1
  target: MixedColor;
  attempts: number;
  threshold: number;
  noteAxes: number;
}

export interface TrialEvaluation {
  mix: MixedColor;
  deltaE: number;
  score: number; // 0..100 rounded to 1 decimal
  rawScore: number;
  exactRatio: boolean;
  passed: boolean;
  notes: string[];
}

export interface ColorHint {
  message: string;
  pigmentId: string;
  action: 'remove' | 'add' | 'reduce';
}

// ---------------------------------------------------------------------------
// 36-band spectral grid (380..730 nm, 10 nm step)
// ---------------------------------------------------------------------------
export const BAND_COUNT = 36;
export const D65_WHITE_X = 95.047;
export const D65_WHITE_Y = 100.0;
export const D65_WHITE_Z = 108.883;

// CIE 1931 2-deg observer xbar, ybar, zbar * D65 SPD (380..730 nm, 10 nm step)
// Standard Wyman/CIE smooth values, then exact-normalized to D65_WHITE_{X,Y,Z}.
const RAW_D65: readonly number[] = [
  50.0, 54.6, 82.8, 91.5, 93.4, 86.7, 104.9, 117.0, 117.8, 114.9,
  115.9, 108.8, 109.4, 107.8, 104.8, 107.7, 104.4, 104.0, 100.0, 96.3,
  95.8, 88.7, 90.0, 89.6, 87.7, 83.3, 83.7, 80.0, 80.2, 82.3,
  78.3, 69.7, 71.6, 74.3, 61.6, 69.9,
];

const RAW_XBAR: readonly number[] = [
  0.0014, 0.0042, 0.0143, 0.0435, 0.1344, 0.2839, 0.3483, 0.3362, 0.2908, 0.1954,
  0.0956, 0.0320, 0.0049, 0.0093, 0.0633, 0.1655, 0.2904, 0.4334, 0.5945, 0.7621,
  0.9163, 1.0263, 1.0622, 1.0026, 0.8544, 0.6424, 0.4479, 0.2835, 0.1649, 0.0874,
  0.0468, 0.0227, 0.0114, 0.0058, 0.0029, 0.0014,
];

const RAW_YBAR: readonly number[] = [
  0.0000, 0.0001, 0.0004, 0.0012, 0.0040, 0.0116, 0.0230, 0.0380, 0.0600, 0.0910,
  0.1390, 0.2080, 0.3230, 0.5030, 0.7100, 0.8620, 0.9540, 0.9950, 0.9950, 0.9520,
  0.8700, 0.7570, 0.6310, 0.5030, 0.3810, 0.2650, 0.1750, 0.1070, 0.0610, 0.0320,
  0.0170, 0.0082, 0.0041, 0.0021, 0.0010, 0.0005,
];

const RAW_ZBAR: readonly number[] = [
  0.0065, 0.0201, 0.0679, 0.2074, 0.6456, 1.3856, 1.7471, 1.7721, 1.6692, 1.2876,
  0.8130, 0.4652, 0.2720, 0.1582, 0.0782, 0.0422, 0.0203, 0.0087, 0.0039, 0.0021,
  0.0017, 0.0011, 0.0008, 0.0003, 0.0002, 0.0000, 0.0000, 0.0000, 0.0000, 0.0000,
  0.0000, 0.0000, 0.0000, 0.0000, 0.0000, 0.0000,
];

const WX = new Float64Array(BAND_COUNT);
const WY = new Float64Array(BAND_COUNT);
const WZ = new Float64Array(BAND_COUNT);

(function initWeights(): void {
  let sx = 0;
  let sy = 0;
  let sz = 0;
  for (let i = 0; i < BAND_COUNT; i++) {
    const x = RAW_XBAR[i] * RAW_D65[i];
    const y = RAW_YBAR[i] * RAW_D65[i];
    const z = RAW_ZBAR[i] * RAW_D65[i];
    WX[i] = x;
    WY[i] = y;
    WZ[i] = z;
    sx += x;
    sy += y;
    sz += z;
  }
  const fx = D65_WHITE_X / sx;
  const fy = D65_WHITE_Y / sy;
  const fz = D65_WHITE_Z / sz;
  for (let i = 0; i < BAND_COUNT; i++) {
    WX[i] *= fx;
    WY[i] *= fy;
    WZ[i] *= fz;
  }
})();

export function spectrumToXyz(spectrum: ArrayLike<number>): [number, number, number] {
  let X = 0;
  let Y = 0;
  let Z = 0;
  for (let i = 0; i < BAND_COUNT; i++) {
    const r = spectrum[i];
    X += r * WX[i];
    Y += r * WY[i];
    Z += r * WZ[i];
  }
  return [X, Y, Z];
}

function labF(t: number): number {
  const delta = 6 / 29;
  const d3 = delta * delta * delta;
  if (t > d3) return Math.cbrt(t);
  return t / (3 * delta * delta) + 4 / 29;
}

export function xyzToLab(X: number, Y: number, Z: number): LabColor {
  const fx = labF(X / D65_WHITE_X);
  const fy = labF(Y / D65_WHITE_Y);
  const fz = labF(Z / D65_WHITE_Z);
  const L = 116 * fy - 16;
  const a = 500 * (fx - fy);
  const b = 200 * (fy - fz);
  const C = Math.hypot(a, b);
  let h = (Math.atan2(b, a) * 180) / Math.PI;
  if (h < 0) h += 360;
  return { L, a, b, C, h };
}

function linearToSrgbByte(c: number): number {
  const clamped = c < 0 ? 0 : c > 1 ? 1 : c;
  const s = clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  return Math.max(0, Math.min(255, Math.round(s * 255)));
}

export function xyzToSrgb(X: number, Y: number, Z: number): { rgb: [number, number, number]; hex: string } {
  const x = X / 100;
  const y = Y / 100;
  const z = Z / 100;
  const rl = 3.2404542 * x - 1.5371385 * y - 0.4985314 * z;
  const gl = -0.9692660 * x + 1.8760108 * y + 0.0415560 * z;
  const bl = 0.0556434 * x - 0.2040259 * y + 1.0572252 * z;
  const r = linearToSrgbByte(rl);
  const g = linearToSrgbByte(gl);
  const b = linearToSrgbByte(bl);
  const hex =
    '#' +
    r.toString(16).padStart(2, '0') +
    g.toString(16).padStart(2, '0') +
    b.toString(16).padStart(2, '0');
  return { rgb: [r, g, b], hex: hex.toUpperCase() };
}

export function spectrumToMixedColor(spectrum: Float64Array): MixedColor {
  const [X, Y, Z] = spectrumToXyz(spectrum);
  const lab = xyzToLab(X, Y, Z);
  const { rgb, hex } = xyzToSrgb(X, Y, Z);
  return { hex, rgb, lab, spectrum };
}

// ---------------------------------------------------------------------------
// Exact Sharma–Wu–Dalal (2005) CIEDE2000
// ---------------------------------------------------------------------------
export function deltaE2000(
  lab1: { L: number; a: number; b: number },
  lab2: { L: number; a: number; b: number }
): number {
  const { L: L1, a: a1, b: b1 } = lab1;
  const { L: L2, a: a2, b: b2 } = lab2;
  const rad = Math.PI / 180;
  const deg = 180 / Math.PI;

  const C1 = Math.hypot(a1, b1);
  const C2 = Math.hypot(a2, b2);
  const Cbar = (C1 + C2) / 2;
  const Cbar7 = Math.pow(Cbar, 7);
  const G = 0.5 * (1 - Math.sqrt(Cbar7 / (Cbar7 + 6103515625))); // 25^7

  const a1p = (1 + G) * a1;
  const a2p = (1 + G) * a2;
  const C1p = Math.hypot(a1p, b1);
  const C2p = Math.hypot(a2p, b2);

  let h1p = C1p === 0 ? 0 : Math.atan2(b1, a1p) * deg;
  if (h1p < 0) h1p += 360;
  let h2p = C2p === 0 ? 0 : Math.atan2(b2, a2p) * deg;
  if (h2p < 0) h2p += 360;

  const dLp = L2 - L1;
  const dCp = C2p - C1p;

  let dhp = 0;
  if (C1p * C2p !== 0) {
    const diff = h2p - h1p;
    if (Math.abs(diff) <= 180) dhp = diff;
    else if (diff > 180) dhp = diff - 360;
    else dhp = diff + 360;
  }
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp / 2) * rad);

  const Lbarp = (L1 + L2) / 2;
  const Cbarp = (C1p + C2p) / 2;

  let hbarp = h1p + h2p;
  if (C1p * C2p !== 0) {
    const absDiff = Math.abs(h1p - h2p);
    if (absDiff <= 180) hbarp = (h1p + h2p) / 2;
    else if (h1p + h2p < 360) hbarp = (h1p + h2p + 360) / 2;
    else hbarp = (h1p + h2p - 360) / 2;
  }

  const T =
    1 -
    0.17 * Math.cos((hbarp - 30) * rad) +
    0.24 * Math.cos(2 * hbarp * rad) +
    0.32 * Math.cos((3 * hbarp + 6) * rad) -
    0.20 * Math.cos((4 * hbarp - 63) * rad);

  const dTheta = 30 * Math.exp(-Math.pow((hbarp - 275) / 25, 2));
  const Cbarp7 = Math.pow(Cbarp, 7);
  const Rc = 2 * Math.sqrt(Cbarp7 / (Cbarp7 + 6103515625));
  const Lbarp50 = Lbarp - 50;
  const Sl = 1 + (0.015 * Lbarp50 * Lbarp50) / Math.sqrt(20 + Lbarp50 * Lbarp50);
  const Sc = 1 + 0.045 * Cbarp;
  const Sh = 1 + 0.015 * Cbarp * T;
  const Rt = -Math.sin(2 * dTheta * rad) * Rc;

  const tL = dLp / Sl;
  const tC = dCp / Sc;
  const tH = dHp / Sh;
  return Math.sqrt(tL * tL + tC * tC + tH * tH + Rt * tC * tH);
}

// Calibrated so dE=0 -> 100.0%, dE=1.0 -> 98.9%, dE=2.6 -> 95.3%, dE=3.8 -> 92.1%
export function deltaEToScore(dE: number): { raw: number; display: number } {
  if (dE < 0.04) return { raw: 100, display: 100.0 };
  const raw = Math.max(0, Math.min(100, 100 * Math.exp(-Math.pow(dE / 20.5, 1.48))));
  const display = Math.min(99.9, Math.round(raw * 10) / 10);
  return { raw, display };
}

// ---------------------------------------------------------------------------
// 16 named Spanish atelier pigments (smooth Gaussian/sigmoid spectral curves)
// ---------------------------------------------------------------------------
function sigmoid(x: number): number {
  if (x > 40) return 1;
  if (x < -40) return 0;
  return 1 / (1 + Math.exp(-x));
}

function gauss(x: number, mu: number, sigma: number): number {
  const z = (x - mu) / sigma;
  return Math.exp(-0.5 * z * z);
}

function clampR(r: number): number {
  return r < 0.018 ? 0.018 : r > 0.95 ? 0.95 : r;
}

function buildSpectrum(fn: (nm: number) => number): Float64Array {
  const out = new Float64Array(BAND_COUNT);
  for (let i = 0; i < BAND_COUNT; i++) {
    out[i] = clampR(fn(380 + i * 10));
  }
  return out;
}

function spectrumToKS(ref: Float64Array): Float64Array {
  const ks = new Float64Array(BAND_COUNT);
  for (let i = 0; i < BAND_COUNT; i++) {
    const r = ref[i];
    ks[i] = ((1 - r) * (1 - r)) / (2 * r);
  }
  return ks;
}

function makePigment(
  id: string,
  name: string,
  shortName: string,
  strength: number,
  fn: (nm: number) => number
): PigmentDef {
  const reflectance = buildSpectrum(fn);
  const ks = spectrumToKS(reflectance);
  const mixed = spectrumToMixedColor(reflectance);
  return { id, name, shortName, strength, reflectance, ks, hex: mixed.hex, lab: mixed.lab };
}

export const PIGMENTS: readonly PigmentDef[] = [
  makePigment('blanco-titanio', 'Blanco Titanio', 'Blanco', 1.0, (nm) =>
    0.92 + 0.02 * sigmoid((nm - 420) / 15) - 0.08 * sigmoid((400 - nm) / 12)
  ),
  makePigment('negro-marfil', 'Negro Marfil', 'Negro', 1.65, () => 0.026),
  makePigment('amarillo-limon', 'Amarillo Limón', 'A. Limón', 1.15, (nm) =>
    0.018 + 0.90 * sigmoid((nm - 504) / 11) - 0.05 * sigmoid((nm - 665) / 30)
  ),
  makePigment('amarillo-cadmio', 'Amarillo Cadmio', 'A. Cadmio', 1.35, (nm) =>
    0.018 + 0.89 * sigmoid((nm - 518) / 14)
  ),
  makePigment('ocre-amarillo', 'Ocre Amarillo', 'Ocre', 1.0, (nm) =>
    0.042 + 0.56 * sigmoid((nm - 525) / 28) * (1 - 0.14 * sigmoid((nm - 670) / 35))
  ),
  makePigment('naranja-cadmio', 'Naranja Cadmio', 'Naranja', 1.15, (nm) =>
    0.026 + 0.85 * sigmoid((nm - 565) / 14)
  ),
  makePigment('bermellon', 'Bermellón', 'Bermellón', 1.2, (nm) =>
    0.026 + 0.82 * sigmoid((nm - 592) / 13)
  ),
  makePigment('carmin-alizarina', 'Carmín Alizarina', 'Carmín', 1.45, (nm) =>
    0.025 + 0.06 * gauss(nm, 435, 25) + 0.72 * sigmoid((nm - 622) / 14)
  ),
  makePigment('magenta-quinacridona', 'Magenta Quinacridona', 'Magenta', 1.35, (nm) =>
    0.03 + 0.44 * gauss(nm, 428, 32) + 0.78 * sigmoid((nm - 610) / 16)
  ),
  makePigment('violeta-cobalto', 'Violeta Cobalto', 'Violeta', 1.15, (nm) =>
    0.032 + 0.52 * gauss(nm, 425, 34) + 0.36 * sigmoid((nm - 650) / 20)
  ),
  makePigment('azul-ultramar', 'Azul Ultramar', 'Ultramar', 1.15, (nm) =>
    0.022 + 0.56 * gauss(nm, 456, 36) + 0.055 * gauss(nm, 526, 26) + 0.09 * sigmoid((nm - 672) / 22)
  ),
  makePigment('azul-cobalto', 'Azul Cobalto', 'Cobalto', 1.15, (nm) =>
    0.026 + 0.58 * gauss(nm, 466, 38) + 0.05 * gauss(nm, 710, 26)
  ),
  makePigment('cian-ftalo', 'Cian Ftalo', 'Cian Ftalo', 1.15, (nm) =>
    0.020 + 0.62 * gauss(nm, 496, 40) + 0.12 * gauss(nm, 534, 24)
  ),
  makePigment('verde-viridian', 'Verde Viridián', 'Viridián', 1.25, (nm) =>
    0.026 + 0.46 * gauss(nm, 520, 34)
  ),
  makePigment('siena-tostada', 'Tierra de Siena Tostada', 'Siena', 1.2, (nm) =>
    0.025 + 0.42 * sigmoid((nm - 595) / 30) * (0.9 + 0.1 * gauss(nm, 640, 45))
  ),
  makePigment('sombra-tostada', 'Sombra Tostada', 'Sombra', 1.35, (nm) =>
    0.022 + 0.24 * sigmoid((nm - 580) / 42)
  ),
];

export const PIGMENT_MAP: ReadonlyMap<string, PigmentDef> = new Map(PIGMENTS.map((p) => [p.id, p]));

export const COMPLEMENTARY_PAIRS: readonly (readonly [string, string])[] = [
  ['azul-ultramar', 'siena-tostada'],
  ['verde-viridian', 'carmin-alizarina'],
  ['azul-cobalto', 'sombra-tostada'],
];

export function mixPigments(entries: ReadonlyArray<{ id: string; drops: number }>): MixedColor | null {
  let totalWeight = 0;
  const ksMix = new Float64Array(BAND_COUNT);

  for (let k = 0; k < entries.length; k++) {
    const { id, drops } = entries[k];
    if (drops <= 0) continue;
    const p = PIGMENT_MAP.get(id);
    if (!p) continue;
    const w = drops * p.strength;
    totalWeight += w;
    for (let i = 0; i < BAND_COUNT; i++) {
      ksMix[i] += w * p.ks[i];
    }
  }

  if (totalWeight <= 0) return null;

  const ref = new Float64Array(BAND_COUNT);
  for (let i = 0; i < BAND_COUNT; i++) {
    const ks = ksMix[i] / totalWeight;
    ref[i] = clampR(1 + ks - Math.sqrt(ks * ks + 2 * ks));
  }
  return spectrumToMixedColor(ref);
}

export function mixByPaletteDrops(paletteIds: readonly string[], drops: readonly number[]): MixedColor | null {
  const list: { id: string; drops: number }[] = [];
  for (let i = 0; i < paletteIds.length; i++) {
    if ((drops[i] ?? 0) > 0) list.push({ id: paletteIds[i], drops: drops[i] });
  }
  return mixPigments(list);
}

export function gcd(a: number, b: number): number {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x;
}

export function gcdArray(nums: readonly number[]): number {
  let g = 0;
  for (let i = 0; i < nums.length; i++) {
    if (nums[i] > 0) g = g === 0 ? nums[i] : gcd(g, nums[i]);
  }
  return g;
}

export function reduceDrops(drops: readonly number[]): number[] {
  const g = gcdArray(drops);
  if (g <= 1) return drops.slice();
  return drops.map((d) => d / g);
}

export function isExactRatio(playerDrops: readonly number[], targetDrops: readonly number[]): boolean {
  const a = reduceDrops(playerDrops);
  const b = reduceDrops(targetDrops);
  if (a.length !== b.length) return false;
  let hasAny = false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
    if (a[i] > 0) hasAny = true;
  }
  return hasAny;
}

export function formatFormulaText(paletteIds: readonly string[], drops: readonly number[], short = true): string {
  const parts: string[] = [];
  for (let i = 0; i < paletteIds.length; i++) {
    const d = drops[i] ?? 0;
    if (d <= 0) continue;
    const p = PIGMENT_MAP.get(paletteIds[i]);
    if (!p) continue;
    parts.push(`${d} ${short ? p.shortName : p.name}`);
  }
  return parts.join(' + ');
}

function circularHueDelta(hMix: number, hTarget: number): number {
  let d = hMix - hTarget;
  while (d > 180) d -= 360;
  while (d < -180) d += 360;
  return d;
}

function hueDirectionLabel(target: LabColor, mix: LabColor): string {
  const da = mix.a - target.a;
  const db = mix.b - target.b;
  // Warmth axis (yellow-red vs blue-green)
  const targetWarm = target.a * 0.5 + target.b * 0.85;
  const mixWarm = mix.a * 0.5 + mix.b * 0.85;
  const dWarm = mixWarm - targetWarm;

  if (Math.abs(da) > Math.abs(db) * 1.15) {
    return da > 0 ? 'Tira a rojizo/cálido' : 'Tira a verdoso/frío';
  }
  if (Math.abs(db) > Math.abs(da) * 1.15) {
    return db > 0 ? 'Tira a amarillento' : 'Tira a azulado';
  }
  return dWarm > 0 ? 'Demasiado cálida' : 'Demasiado fría';
}

export function getStudioFeedback(
  mixLab: LabColor,
  targetLab: LabColor,
  dE: number,
  maxAxes: number
): string[] {
  if (dE < 0.8) return ['¡Prácticamente idéntica!'];

  const candidates: Array<{ mag: number; text: string }> = [];
  const dL = mixLab.L - targetLab.L;
  const dC = mixLab.C - targetLab.C;
  const dh = circularHueDelta(mixLab.h, targetLab.h);
  const dHueArc =
    mixLab.C > 6 && targetLab.C > 6
      ? 2 * Math.sqrt(mixLab.C * targetLab.C) * Math.sin((Math.abs(dh) * Math.PI) / 360)
      : Math.hypot(mixLab.a - targetLab.a, mixLab.b - targetLab.b);

  if (Math.abs(dL) >= 1.2) {
    candidates.push({
      mag: Math.abs(dL) * 1.05,
      text: dL > 0 ? 'Más clara' : 'Más oscura',
    });
  }
  if (Math.abs(dC) >= 2.2) {
    candidates.push({
      mag: Math.abs(dC) * 0.62,
      text: dC > 0 ? 'Más saturada' : 'Más apagada',
    });
  }
  if (dHueArc >= 2.2 || candidates.length === 0) {
    candidates.push({
      mag: dHueArc * 0.85,
      text: hueDirectionLabel(targetLab, mixLab),
    });
  }

  candidates.sort((a, b) => b.mag - a.mag);
  return candidates.slice(0, Math.max(1, maxAxes)).map((c) => c.text);
}

export function evaluateMix(
  puzzle: ColorMixPuzzle,
  playerDrops: readonly number[]
): TrialEvaluation | null {
  const mix = mixByPaletteDrops(puzzle.paletteIds, playerDrops);
  if (!mix) return null;
  const dE = deltaE2000(mix.lab, puzzle.target.lab);
  const { raw, display } = deltaEToScore(dE);
  const exactRatio = isExactRatio(playerDrops, puzzle.recipe);
  const finalScore = exactRatio ? 100.0 : display;
  const passed = exactRatio || finalScore >= puzzle.threshold;
  const notes = exactRatio
    ? ['¡Proporción exacta del taller!']
    : getStudioFeedback(mix.lab, puzzle.target.lab, dE, puzzle.noteAxes);
  return {
    mix,
    deltaE: exactRatio ? 0 : dE,
    score: finalScore,
    rawScore: exactRatio ? 100 : raw,
    exactRatio,
    passed,
    notes,
  };
}

export function getColorMixHint(
  puzzle: ColorMixPuzzle,
  playerDrops: readonly number[]
): ColorHint {
  const pSum = playerDrops.reduce((s, d) => s + d, 0);
  const tSum = puzzle.recipe.reduce((s, d) => s + d, 0);

  // 1. Flag any decoy tube with drops
  for (let i = 0; i < puzzle.paletteIds.length; i++) {
    if (puzzle.recipe[i] === 0 && (playerDrops[i] ?? 0) > 0) {
      const p = PIGMENT_MAP.get(puzzle.paletteIds[i])!;
      return {
        pigmentId: p.id,
        action: 'remove',
        message: `El tubo ${p.name} no interviene en esta fórmula.`,
      };
    }
  }

  // 2. If bowl is empty, recommend a primary active non-white pigment
  if (pSum === 0) {
    let bestIdx = 0;
    let bestVal = -1;
    for (let i = 0; i < puzzle.paletteIds.length; i++) {
      if (puzzle.recipe[i] > bestVal && puzzle.paletteIds[i] !== 'blanco-titanio') {
        bestVal = puzzle.recipe[i];
        bestIdx = i;
      }
    }
    const p = PIGMENT_MAP.get(puzzle.paletteIds[bestIdx])!;
    return {
      pigmentId: p.id,
      action: 'add',
      message: `Empieza probando una base con ${p.name}.`,
    };
  }

  // 3. Compare normalized drop proportions
  let maxDeficit = -1;
  let deficitIdx = -1;
  let maxExcess = -1;
  let excessIdx = -1;

  for (let i = 0; i < puzzle.paletteIds.length; i++) {
    const targetProp = puzzle.recipe[i] / tSum;
    const playerProp = (playerDrops[i] ?? 0) / pSum;
    const diff = targetProp - playerProp;
    if (diff > maxDeficit) {
      maxDeficit = diff;
      deficitIdx = i;
    }
    if (-diff > maxExcess) {
      maxExcess = -diff;
      excessIdx = i;
    }
  }

  if (maxDeficit >= 0.01 && deficitIdx >= 0 && (maxDeficit >= maxExcess || (playerDrops[deficitIdx] ?? 0) === 0)) {
    const p = PIGMENT_MAP.get(puzzle.paletteIds[deficitIdx])!;
    return {
      pigmentId: p.id,
      action: 'add',
      message:
        (playerDrops[deficitIdx] ?? 0) === 0
          ? `Falta incorporar ${p.name} a la mezcla.`
          : `Añade un toque más de ${p.name}.`,
    };
  }

  if (maxExcess >= 0.01 && excessIdx >= 0) {
    const p = PIGMENT_MAP.get(puzzle.paletteIds[excessIdx])!;
    return {
      pigmentId: p.id,
      action: 'reduce',
      message: `Sobra ${p.name} en proporción al resto.`,
    };
  }

  const p = PIGMENT_MAP.get(puzzle.paletteIds[0])!;
  return {
    pigmentId: p.id,
    action: 'add',
    message: '¡Proporción exacta! Pulsa Probar muestra para confirmar.',
  };
}

// ---------------------------------------------------------------------------
// Deterministic Puzzle Generator
// ---------------------------------------------------------------------------
function shuffle<T>(arr: T[], rng: () => number): void {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
}

function randInt(rng: () => number, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1));
}

// Hue bucket groups to guarantee diverse artist palettes
const WARM_PIGMENTS = ['amarillo-limon', 'amarillo-cadmio', 'ocre-amarillo', 'naranja-cadmio', 'bermellon', 'carmin-alizarina', 'magenta-quinacridona'];
const COOL_PIGMENTS = ['violeta-cobalto', 'azul-ultramar', 'azul-cobalto', 'cian-ftalo', 'verde-viridian'];
const EARTH_PIGMENTS = ['ocre-amarillo', 'siena-tostada', 'sombra-tostada'];

function pickPalette(cfg: DifficultyConfig, rng: () => number): string[] {
  const chosen = new Set<string>(['blanco-titanio']);

  if (cfg.excludeBlack) {
    const compPair = COMPLEMENTARY_PAIRS[Math.floor(rng() * COMPLEMENTARY_PAIRS.length)];
    chosen.add(compPair[0]);
    chosen.add(compPair[1]);
  } else if (cfg.key !== 'facil' && rng() < 0.45) {
    chosen.add('negro-marfil');
  }

  const warms = WARM_PIGMENTS.slice();
  const cools = COOL_PIGMENTS.slice();
  const earths = EARTH_PIGMENTS.slice();
  shuffle(warms, rng);
  shuffle(cools, rng);
  shuffle(earths, rng);

  // Guarantee at least one warm and one cool pigment so mixing is expressive
  for (const w of warms) {
    if (chosen.size >= cfg.tubeCount) break;
    if (!chosen.has(w)) {
      chosen.add(w);
      break;
    }
  }
  for (const c of cools) {
    if (chosen.size >= cfg.tubeCount) break;
    if (!chosen.has(c)) {
      chosen.add(c);
      break;
    }
  }
  if (cfg.tubeCount >= 5 && chosen.size < cfg.tubeCount && rng() < 0.65) {
    for (const e of earths) {
      if (!chosen.has(e)) {
        chosen.add(e);
        break;
      }
    }
  }

  const remaining = PIGMENTS.map((p) => p.id).filter(
    (id) => !chosen.has(id) && !(cfg.excludeBlack && id === 'negro-marfil')
  );
  shuffle(remaining, rng);
  for (const id of remaining) {
    if (chosen.size >= cfg.tubeCount) break;
    chosen.add(id);
  }

  const list = Array.from(chosen);
  // Sort by canonical palette order for intuitive atelier tube layout
  const order = new Map(PIGMENTS.map((p, idx) => [p.id, idx]));
  list.sort((a, b) => (order.get(a) ?? 99) - (order.get(b) ?? 99));
  return list;
}

export function generateColorMixPuzzle(seedNum: number, difficulty: DifficultyKey): ColorMixPuzzle {
  const cfg = DIFFICULTIES[difficulty];
  const rng = mulberry32((seedNum ^ (difficulty.length * 0x9e3779b1)) >>> 0);

  for (let attempt = 0; attempt < 240; attempt++) {
    const paletteIds = pickPalette(cfg, rng);
    const activeCount = randInt(rng, cfg.minActive, cfg.maxActive);
    const indices = paletteIds.map((_, i) => i);
    shuffle(indices, rng);
    const activeIndices = indices.slice(0, activeCount);

    // Ensure Negro Marfil isn't combined trivially with only White on medium/hard if better options exist
    const recipe = new Array<number>(paletteIds.length).fill(0);
    for (const idx of activeIndices) {
      recipe[idx] = 1;
    }
    const targetDrops = randInt(rng, Math.max(activeCount, cfg.minDrops), cfg.maxDrops);
    let left = targetDrops - activeCount;
    let guard = 0;
    while (left > 0 && guard < 40) {
      guard++;
      const idx = activeIndices[Math.floor(rng() * activeIndices.length)];
      if (recipe[idx] < cfg.maxSingleDrop) {
        recipe[idx]++;
        left--;
      }
    }

    if (gcdArray(recipe) !== 1) continue;

    // On Experto, require at least one chromatic pigment and avoid pure white+earth triviality
    const target = mixByPaletteDrops(paletteIds, recipe);
    if (!target) continue;
    if (target.lab.L < 16 || target.lab.L > 92) continue;

    // Reject if any single pure tube already scores >= 93.0% against target
    let trivial = false;
    for (let i = 0; i < paletteIds.length; i++) {
      const p = PIGMENT_MAP.get(paletteIds[i])!;
      const dE = deltaE2000(p.lab, target.lab);
      if (deltaEToScore(dE).display >= 93.0) {
        trivial = true;
        break;
      }
    }
    if (trivial) continue;

    return {
      difficulty,
      paletteIds,
      recipe,
      target,
      attempts: cfg.attempts,
      threshold: cfg.threshold,
      noteAxes: cfg.noteAxes,
    };
  }

  // Deterministic guaranteed fallback palette & recipe
  const fallbackIds = cfg.excludeBlack
    ? ['blanco-titanio', 'amarillo-cadmio', 'bermellon', 'violeta-cobalto', 'azul-ultramar', 'cian-ftalo', 'siena-tostada'].slice(0, cfg.tubeCount)
    : ['blanco-titanio', 'negro-marfil', 'amarillo-cadmio', 'bermellon', 'azul-ultramar', 'cian-ftalo'].slice(0, cfg.tubeCount);
  const fallbackRecipe = new Array<number>(fallbackIds.length).fill(0);
  fallbackRecipe[0] = 2;
  fallbackRecipe[Math.min(2, fallbackIds.length - 1)] = 1;
  if (cfg.minActive >= 3 && fallbackIds.length >= 5) {
    fallbackRecipe[4] = 1;
  } else {
    fallbackRecipe[fallbackIds.length - 1] = 1;
  }
  const target = mixByPaletteDrops(fallbackIds, fallbackRecipe)!;
  return {
    difficulty,
    paletteIds: fallbackIds,
    recipe: fallbackRecipe,
    target,
    attempts: cfg.attempts,
    threshold: cfg.threshold,
    noteAxes: cfg.noteAxes,
  };
}
