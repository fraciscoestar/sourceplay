import {
  D65_WHITE_X,
  D65_WHITE_Y,
  D65_WHITE_Z,
  DIFFICULTIES,
  DIFF_ORDER,
  PIGMENT_MAP,
  PIGMENTS,
  deltaE2000,
  deltaEToScore,
  evaluateMix,
  gcdArray,
  generateColorMixPuzzle,
  getColorMixHint,
  isExactRatio,
  mixPigments,
  spectrumToXyz,
} from './core';

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
}

function assertClose(actual: number, expected: number, tol: number, label: string): void {
  const err = Math.abs(actual - expected);
  if (err > tol) {
    throw new Error(`${label}: expected ${expected}, got ${actual} (err=${err.toFixed(6)} > ${tol})`);
  }
}

// 1. D65 white spectrum integrates to D65 white point
const whiteSpec = new Float64Array(36).fill(1.0);
const [wx, wy, wz] = spectrumToXyz(whiteSpec);
assertClose(wx, D65_WHITE_X, 0.05, 'D65 X');
assertClose(wy, D65_WHITE_Y, 0.05, 'D65 Y');
assertClose(wz, D65_WHITE_Z, 0.05, 'D65 Z');

// 2. Sharma, Wu & Dalal (2005) Table 1 CIEDE2000 reference pairs
const sharmaPairs: Array<[{ L: number; a: number; b: number }, { L: number; a: number; b: number }, number]> = [
  [{ L: 50.0, a: 2.6772, b: -79.7751 }, { L: 50.0, a: 0.0, b: -82.7485 }, 2.0425],
  [{ L: 50.0, a: 3.1571, b: -77.2803 }, { L: 50.0, a: 0.0, b: -82.7485 }, 2.8615],
  [{ L: 50.0, a: 2.8361, b: -74.0200 }, { L: 50.0, a: 0.0, b: -82.7485 }, 3.4412],
  [{ L: 50.0, a: -1.3802, b: -84.2814 }, { L: 50.0, a: 0.0, b: -82.7485 }, 1.0000],
  [{ L: 50.0, a: 0.0, b: 0.0 }, { L: 50.0, a: -1.0, b: 2.0 }, 2.3669],
  [{ L: 50.0, a: 2.5, b: 0.0 }, { L: 50.0, a: 0.0, b: -2.5 }, 4.3065],
  [{ L: 60.2574, a: -34.0099, b: 36.2677 }, { L: 60.4626, a: -34.1751, b: 39.4387 }, 1.2644],
  [{ L: 50.0, a: 2.4900, b: -0.0010 }, { L: 50.0, a: -2.4900, b: 0.0009 }, 7.1792],
  [{ L: 2.0776, a: 0.0795, b: -1.1350 }, { L: 0.9033, a: -0.0636, b: -0.5514 }, 0.9082],
];
for (let i = 0; i < sharmaPairs.length; i++) {
  const [l1, l2, exp] = sharmaPairs[i];
  assertClose(deltaE2000(l1, l2), exp, 1e-4, `Sharma pair #${i + 1}`);
}
assertClose(deltaEToScore(0).display, 100.0, 0.001, 'score(0)');
assert(deltaEToScore(1.0).display >= 98.5, `score(1.0) should be >=98.5, got ${deltaEToScore(1.0).display}`);
const s26 = deltaEToScore(2.6).display;
const s38 = deltaEToScore(3.8).display;
assert(s26 >= 94.0 && s26 <= 96.5, `score(2.6) expected ~95%, got ${s26}`);
assert(s38 >= 90.5 && s38 <= 93.5, `score(3.8) expected ~92%, got ${s38}`);
assert(deltaEToScore(1.0).raw > deltaEToScore(2.6).raw && deltaEToScore(2.6).raw > deltaEToScore(3.8).raw, 'score monotonicity');

// 3. Pigment library & subtractive physics checks
assert(PIGMENTS.length === 16, `Expected 16 pigments, got ${PIGMENTS.length}`);
const white = PIGMENT_MAP.get('blanco-titanio')!;
const black = PIGMENT_MAP.get('negro-marfil')!;
assert(white.lab.L > 93 && white.lab.C < 3, `Blanco Titanio L=${white.lab.L}, C=${white.lab.C}`);
assert(black.lab.L < 22, `Negro Marfil L=${black.lab.L}`);

const cyanYellow = mixPigments([
  { id: 'cian-ftalo', drops: 1 },
  { id: 'amarillo-limon', drops: 1 },
])!;
assert(
  cyanYellow.lab.h >= 105 && cyanYellow.lab.h <= 170 && cyanYellow.lab.C > 35,
  `Cian+Amarillo Limón should be vivid green, got h=${cyanYellow.lab.h.toFixed(1)}, C=${cyanYellow.lab.C.toFixed(1)}, hex=${cyanYellow.hex}`
);

const ultraYellow = mixPigments([
  { id: 'azul-ultramar', drops: 1 },
  { id: 'amarillo-cadmio', drops: 1 },
])!;
assert(
  ultraYellow.lab.h >= 95 && ultraYellow.lab.h <= 170,
  `Ultramar+Amarillo Cadmio should be botanical green, got h=${ultraYellow.lab.h.toFixed(1)}, C=${ultraYellow.lab.C.toFixed(1)}, hex=${ultraYellow.hex}`
);

const magCyan = mixPigments([
  { id: 'magenta-quinacridona', drops: 1 },
  { id: 'cian-ftalo', drops: 1 },
])!;
assert(
  magCyan.lab.h >= 270 && magCyan.lab.h <= 330,
  `Magenta+Cian should be violet-blue, got h=${magCyan.lab.h.toFixed(1)}, hex=${magCyan.hex}`
);

const ultraSienna = mixPigments([
  { id: 'azul-ultramar', drops: 1 },
  { id: 'siena-tostada', drops: 1 },
])!;
assert(
  ultraSienna.lab.L < 40 && ultraSienna.lab.C < 18,
  `Ultramar+Siena should be neutral dark slate, got L=${ultraSienna.lab.L.toFixed(1)}, C=${ultraSienna.lab.C.toFixed(1)}, hex=${ultraSienna.hex}`
);

// 4. Ratio scale invariance
const m1 = mixPigments([
  { id: 'azul-ultramar', drops: 1 },
  { id: 'blanco-titanio', drops: 2 },
])!;
const m2 = mixPigments([
  { id: 'azul-ultramar', drops: 2 },
  { id: 'blanco-titanio', drops: 4 },
])!;
assertClose(deltaE2000(m1.lab, m2.lab), 0, 1e-9, 'Ratio scale invariance');
assert(isExactRatio([1, 2, 0], [2, 4, 0]), 'isExactRatio failed for [1,2,0] vs [2,4,0]');

// 5. All 4 tiers x 25 seeds verification
for (const diff of DIFF_ORDER) {
  const cfg = DIFFICULTIES[diff];
  let totalMs = 0;
  let maxMs = 0;

  for (let seed = 1; seed <= 25; seed++) {
    const t0 = performance.now();
    const puz = generateColorMixPuzzle(seed, diff);
    const dt = performance.now() - t0;
    totalMs += dt;
    if (dt > maxMs) maxMs = dt;

    // Determinism
    const puz2 = generateColorMixPuzzle(seed, diff);
    assert(puz.target.hex === puz2.target.hex, `Determinism hex ${diff}#${seed}`);
    assert(puz.paletteIds.join(',') === puz2.paletteIds.join(','), `Determinism palette ${diff}#${seed}`);
    assert(puz.recipe.join(',') === puz2.recipe.join(','), `Determinism recipe ${diff}#${seed}`);

    // Constraints
    assert(puz.paletteIds.length === cfg.tubeCount, `Tube count ${diff}#${seed}`);
    assert(puz.paletteIds.includes('blanco-titanio'), `Must include white ${diff}#${seed}`);
    assert(gcdArray(puz.recipe) === 1, `gcd !== 1 on ${diff}#${seed}`);
    const active = puz.recipe.filter((d) => d > 0).length;
    assert(active >= cfg.minActive && active <= cfg.maxActive, `Active count ${active} on ${diff}#${seed}`);
    assert(puz.target.lab.L >= 16 && puz.target.lab.L <= 92, `L* out of range on ${diff}#${seed}: ${puz.target.lab.L}`);

    if (diff === 'experto') {
      assert(!puz.paletteIds.includes('negro-marfil'), `Experto must exclude Negro Marfil on #${seed}`);
      const hasComp =
        (puz.paletteIds.includes('azul-ultramar') && puz.paletteIds.includes('siena-tostada')) ||
        (puz.paletteIds.includes('verde-viridian') && puz.paletteIds.includes('carmin-alizarina')) ||
        (puz.paletteIds.includes('azul-cobalto') && puz.paletteIds.includes('sombra-tostada'));
      assert(hasComp, `Experto missing complementary darkening pair on #${seed}`);
    }

    // Non-triviality check
    for (const id of puz.paletteIds) {
      const p = PIGMENT_MAP.get(id)!;
      const sc = deltaEToScore(deltaE2000(p.lab, puz.target.lab)).display;
      assert(sc < 93.0, `Trivial pure tube ${id} (${sc}%) on ${diff}#${seed}`);
    }

    // Exact recipe scores 100.0%
    const ev = evaluateMix(puz, puz.recipe)!;
    assert(ev.score === 100.0 && ev.exactRatio && ev.passed, `Exact recipe failed on ${diff}#${seed}`);

    // Doubled recipe also scores 100.0%
    const doubled = puz.recipe.map((d) => d * 2);
    const ev2 = evaluateMix(puz, doubled)!;
    assert(ev2.score === 100.0 && ev2.exactRatio && ev2.passed, `Doubled recipe failed on ${diff}#${seed}`);

    // Hint sanity on empty & decoy bowls
    const emptyDrops = new Array(puz.paletteIds.length).fill(0);
    const h0 = getColorMixHint(puz, emptyDrops);
    assert(h0.message.length > 0, 'Empty hint missing');

    const decoyIdx = puz.recipe.findIndex((d) => d === 0);
    if (decoyIdx >= 0) {
      const dDrops = emptyDrops.slice();
      dDrops[decoyIdx] = 1;
      const hd = getColorMixHint(puz, dDrops);
      assert(hd.action === 'remove', `Expected remove hint for decoy on ${diff}#${seed}`);
    }
  }

  console.log(
    `[OK] color-mix ${diff.padEnd(7)} | 25 seeds | avg=${(totalMs / 25).toFixed(2)}ms max=${maxMs.toFixed(2)}ms`
  );
}

console.log('ALL COLOR-MIX TESTS PASSED', {
  cyanYellow: `${cyanYellow.hex} h=${cyanYellow.lab.h.toFixed(1)} C=${cyanYellow.lab.C.toFixed(1)}`,
  ultraYellow: `${ultraYellow.hex} h=${ultraYellow.lab.h.toFixed(1)} C=${ultraYellow.lab.C.toFixed(1)}`,
  magCyan: `${magCyan.hex} h=${magCyan.lab.h.toFixed(1)}`,
  ultraSienna: `${ultraSienna.hex} L=${ultraSienna.lab.L.toFixed(1)} C=${ultraSienna.lab.C.toFixed(1)}`,
  scores: { dE1: deltaEToScore(1.0).display, dE26: s26, dE38: s38 },
});
