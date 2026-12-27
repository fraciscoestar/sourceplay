import { mulberry32 } from './rng';
import {
  computeKeyboardStatuses,
  evaluateLetrosoGuess,
  evaluateNormalGuess,
  filterInputChar,
  removeAccents,
  type TileEvaluation,
} from './wordle-core';
import {
  ensureDictionaryLoaded,
  getSeededWord,
  isValidWord,
  SECRET_POOL,
  SECRET_POOL_ACCENTED,
} from './words';

let passed = 0;

function assert(cond: boolean, msg: string): void {
  if (!cond) {
    throw new Error(`ASSERTION FAILED: ${msg}`);
  }
  passed++;
}

function assertEq<T>(actual: T, expected: T, msg: string): void {
  if (actual !== expected) {
    throw new Error(`ASSERTION FAILED: ${msg} (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`);
  }
  passed++;
}

function assertCountsBounded(evals: TileEvaluation[], secret: string, label: string): void {
  const secretCounts = new Map<string, number>();
  for (const ch of secret) secretCounts.set(ch, (secretCounts.get(ch) || 0) + 1);
  const usedCounts = new Map<string, number>();
  for (const t of evals) {
    if (t.status === 'correct' || t.status === 'present') {
      usedCounts.set(t.char, (usedCounts.get(t.char) || 0) + 1);
    }
  }
  for (const [ch, count] of usedCounts) {
    const max = secretCounts.get(ch) || 0;
    assert(count <= max, `${label}: char '${ch}' colored ${count}x but secret only has ${max}x`);
  }
}

function describeRow(evals: TileEvaluation[]): string {
  return evals.map((t) => `${t.char}:${t.status[0]}${t.isStart ? '^' : ''}${t.isEnd ? '$' : ''}${t.connectedLeft ? '<' : ''}${t.connectedRight ? '>' : ''}`).join(' ');
}

function testLetrosoOfficialExamples(): void {
  // 1. EJEMPLO vs POBRE
  {
    const r = evaluateLetrosoGuess('POBRE', 'EJEMPLO');
    assertCountsBounded(r, 'EJEMPLO', 'EJEMPLO vs POBRE');
    assertEq(r[0].status, 'correct', `POBRE P status (${describeRow(r)})`);
    assert(!r[0].isStart && !r[0].connectedRight, 'POBRE P not start/connected');
    assertEq(r[1].status, 'correct', `POBRE O status (${describeRow(r)})`);
    assert(!r[1].connectedLeft && !r[1].isEnd, 'POBRE O not connected/end');
    assertEq(r[2].status, 'absent', 'POBRE B absent');
    assertEq(r[3].status, 'absent', 'POBRE R absent');
    assertEq(r[4].status, 'present', 'POBRE E present');
  }

  // 2. EJEMPLO vs AMPLIA
  {
    const r = evaluateLetrosoGuess('AMPLIA', 'EJEMPLO');
    assertCountsBounded(r, 'EJEMPLO', 'EJEMPLO vs AMPLIA');
    assertEq(r[0].status, 'absent', 'AMPLIA A0 absent');
    assertEq(r[1].status, 'correct', 'AMPLIA M correct');
    assert(!r[1].connectedLeft && r[1].connectedRight, 'AMPLIA M connectedRight');
    assertEq(r[2].status, 'correct', 'AMPLIA P correct');
    assert(r[2].connectedLeft && r[2].connectedRight, 'AMPLIA P connected both sides');
    assertEq(r[3].status, 'correct', 'AMPLIA L correct');
    assert(r[3].connectedLeft && !r[3].connectedRight, 'AMPLIA L connectedLeft');
    assertEq(r[4].status, 'absent', 'AMPLIA I absent');
    assertEq(r[5].status, 'absent', 'AMPLIA A5 absent');
  }

  // 3. EJEMPLO vs EJERCITO
  {
    const r = evaluateLetrosoGuess('EJERCITO', 'EJEMPLO');
    assertCountsBounded(r, 'EJEMPLO', 'EJEMPLO vs EJERCITO');
    assert(r[0].status === 'correct' && r[0].isStart && r[0].connectedRight, 'EJERCITO E0 start+>');
    assert(r[1].status === 'correct' && r[1].connectedLeft && r[1].connectedRight, 'EJERCITO J1 <->');
    assert(r[2].status === 'correct' && r[2].connectedLeft && !r[2].connectedRight, 'EJERCITO E2 <');
    assertEq(r[3].status, 'absent', 'EJERCITO R absent');
    assertEq(r[4].status, 'absent', 'EJERCITO C absent');
    assertEq(r[5].status, 'absent', 'EJERCITO I absent');
    assertEq(r[6].status, 'absent', 'EJERCITO T absent');
    assert(r[7].status === 'correct' && r[7].isEnd && !r[7].connectedLeft, 'EJERCITO O7 end');
  }

  // 4. EJEMPLO vs EJEMPLO
  {
    const r = evaluateLetrosoGuess('EJEMPLO', 'EJEMPLO');
    assert(r[0].isStart && r[r.length - 1].isEnd, 'EJEMPLO win start/end caps');
    for (let i = 0; i < r.length; i++) {
      assertEq(r[i].status, 'correct', `EJEMPLO[${i}] correct`);
      assertEq(r[i].connectedLeft, i > 0, `EJEMPLO[${i}] connectedLeft`);
      assertEq(r[i].connectedRight, i < r.length - 1, `EJEMPLO[${i}] connectedRight`);
    }
  }

  // 5. EXAMPLE vs PERMIT, IMPLY, EXCUSE, EXAMPLE
  {
    const permit = evaluateLetrosoGuess('PERMIT', 'EXAMPLE');
    assertCountsBounded(permit, 'EXAMPLE', 'EXAMPLE vs PERMIT');
    assert(permit[0].status === 'correct' && !permit[0].isStart, 'PERMIT P correct not start');
    assert(permit[1].status === 'correct' && !permit[1].connectedLeft && !permit[1].isEnd, 'PERMIT E correct gap');
    assertEq(permit[3].status, 'present', 'PERMIT M present');

    const imply = evaluateLetrosoGuess('IMPLY', 'EXAMPLE');
    assertCountsBounded(imply, 'EXAMPLE', 'EXAMPLE vs IMPLY');
    assert(imply[1].status === 'correct' && imply[1].connectedRight, 'IMPLY M>');
    assert(imply[2].status === 'correct' && imply[2].connectedLeft && imply[2].connectedRight, 'IMPLY <P>');
    assert(imply[3].status === 'correct' && imply[3].connectedLeft, 'IMPLY <L');

    const excuse = evaluateLetrosoGuess('EXCUSE', 'EXAMPLE');
    assertCountsBounded(excuse, 'EXAMPLE', 'EXAMPLE vs EXCUSE');
    assert(excuse[0].status === 'correct' && excuse[0].isStart && excuse[0].connectedRight, 'EXCUSE E0 start+>');
    assert(excuse[1].status === 'correct' && excuse[1].connectedLeft && !excuse[1].connectedRight, 'EXCUSE X1 <');
    assert(excuse[5].status === 'correct' && excuse[5].isEnd && !excuse[5].connectedLeft, 'EXCUSE E5 end');

    const exact = evaluateLetrosoGuess('EXAMPLE', 'EXAMPLE');
    assert(exact.every((t) => t.status === 'correct') && exact[0].isStart && exact[6].isEnd, 'EXAMPLE exact');
  }

  // 6. IRON vs STREAMING
  {
    const r = evaluateLetrosoGuess('STREAMING', 'IRON');
    assertCountsBounded(r, 'IRON', 'IRON vs STREAMING');
    assertEq(r[2].status, 'correct', `STREAMING R correct (${describeRow(r)})`);
    assertEq(r[6].status, 'present', `STREAMING I present (${describeRow(r)})`);
    assertEq(r[7].status, 'correct', `STREAMING N correct (${describeRow(r)})`);
  }
}

function testLetrosoEdgeCases(): void {
  // Single non-boundary match demotion
  {
    const r = evaluateLetrosoGuess('LUNA', 'GATO');
    assertEq(r[3].status, 'present', `GATO vs LUNA A demoted to present (${describeRow(r)})`);
    assertEq(r[0].status, 'absent', 'L absent');
    assertEq(r[1].status, 'absent', 'U absent');
    assertEq(r[2].status, 'absent', 'N absent');
  }
  {
    const r = evaluateLetrosoGuess('TASA', 'GATO');
    assertCountsBounded(r, 'GATO', 'GATO vs TASA');
    assertEq(r[0].status, 'present', 'TASA T present');
    assertEq(r[1].status, 'present', 'TASA A1 present');
    assertEq(r[2].status, 'absent', 'TASA S absent');
    assertEq(r[3].status, 'absent', 'TASA A3 absent');
  }

  // Single boundary match stays green
  {
    const r = evaluateLetrosoGuess('GRIS', 'GATO');
    assert(r[0].status === 'correct' && r[0].isStart, `GATO vs GRIS G start (${describeRow(r)})`);
    assertEq(r[1].status, 'absent', 'GRIS R absent');
  }
  {
    const r = evaluateLetrosoGuess('PINO', 'GATO');
    assert(r[3].status === 'correct' && r[3].isEnd, `GATO vs PINO O end (${describeRow(r)})`);
  }

  // Boundary tie-breaking
  {
    const r = evaluateLetrosoGuess('SALA', 'CASA');
    assertCountsBounded(r, 'CASA', 'CASA vs SALA');
    assertEq(r[0].status, 'correct', `CASA vs SALA S0 correct (${describeRow(r)})`);
    assertEq(r[1].status, 'present', `CASA vs SALA A1 present (${describeRow(r)})`);
    assertEq(r[2].status, 'absent', 'CASA vs SALA L2 absent');
    assert(r[3].status === 'correct' && r[3].isEnd, 'CASA vs SALA A3 end');
  }

  // Adjacency tie-breaking
  {
    const r = evaluateLetrosoGuess('PROSA', 'PERRO');
    assertCountsBounded(r, 'PERRO', 'PERRO vs PROSA');
    assert(r[0].status === 'correct' && r[0].isStart, `PERRO vs PROSA P0 start (${describeRow(r)})`);
    assert(r[1].status === 'correct' && r[1].connectedRight, `PERRO vs PROSA R1> (${describeRow(r)})`);
    assert(r[2].status === 'correct' && r[2].connectedLeft, `PERRO vs PROSA O2< (${describeRow(r)})`);
  }

  // No double-consumption regression tests
  const pairs: Array<[string, string]> = [
    ['SALTO', 'EJEMPLO'],
    ['CARPA', 'CASA'],
    ['AC', 'ABAC'],
    ['BALA', 'CABAL'],
    ['ALALA', 'CALA'],
    ['EJEJE', 'EJEMPLO'],
  ];
  for (const [guess, secret] of pairs) {
    assertCountsBounded(evaluateLetrosoGuess(guess, secret), secret, `${secret} vs ${guess}`);
  }
}

function testNormalAndInput(): void {
  // Duplicate letters
  {
    const r = evaluateNormalGuess('SALA', 'CASA');
    assertCountsBounded(r, 'CASA', 'normal CASA vs SALA');
    assertEq(r[0].status, 'present', 'SALA S present');
    assertEq(r[1].status, 'correct', 'SALA A1 correct');
    assertEq(r[2].status, 'absent', 'SALA L absent');
    assertEq(r[3].status, 'correct', 'SALA A3 correct');
  }
  {
    const r = evaluateNormalGuess('CARRO', 'PERRO');
    assertEq(r.map((t) => t.status).join(','), 'absent,absent,correct,correct,correct', 'PERRO vs CARRO');
  }
  {
    const r = evaluateNormalGuess('ARBOL', 'ROBAR');
    assertCountsBounded(r, 'ROBAR', 'normal ROBAR vs ARBOL');
    assertEq(r.map((t) => t.status).join(','), 'present,present,correct,present,absent', 'ROBAR vs ARBOL');
  }

  // Tildes sensitivity
  {
    const r = evaluateNormalGuess('ARBOL', 'ÁRBOL');
    assertEq(r[0].status, 'absent', 'ÁRBOL vs ARBOL: A !== Á');
    assert(r.slice(1).every((t) => t.status === 'correct'), 'ÁRBOL vs ARBOL: RBOL correct');
  }
  {
    const r = evaluateNormalGuess('PINGUINO', 'PINGÜINO');
    assertEq(r[4].status, 'absent', 'PINGÜINO vs PINGUINO: U !== Ü');
  }

  // Input filtering
  assertEq(filterInputChar('ü', true), 'Ü', 'filter ü tildes on');
  assertEq(filterInputChar('ü', false), 'U', 'filter ü tildes off');
  assertEq(filterInputChar('ñ', true), 'Ñ', 'filter ñ tildes on');
  assertEq(filterInputChar('ñ', false), 'Ñ', 'filter ñ tildes off');
  assertEq(filterInputChar('á', true), 'Á', 'filter á tildes on');
  assertEq(filterInputChar('á', false), 'A', 'filter á tildes off');
  assertEq(filterInputChar('5', true), null, 'filter digit null');
  assertEq(filterInputChar('-', false), null, 'filter symbol null');

  // Keyboard status priority: correct > present > absent
  const kb = computeKeyboardStatuses([
    evaluateNormalGuess('CASA', 'CAMA'),
    evaluateNormalGuess('ALAS', 'CAMA'),
  ]);
  assertEq(kb.get('A'), 'correct', 'kb A keeps correct');
  assertEq(kb.get('C'), 'correct', 'kb C correct');
  assertEq(kb.get('S'), 'absent', 'kb S absent');
}

async function testDictionaryAndSecretPool(): Promise<void> {
  const t0 = performance.now();
  await ensureDictionaryLoaded();
  const elapsed = performance.now() - t0;
  console.log(`Dictionary loaded in ${elapsed.toFixed(1)} ms`);
  assert(elapsed < 150, `Dictionary load too slow: ${elapsed.toFixed(1)} ms`);

  // Everyday Spanish words & inflections accepted
  const spanishValid = [
    'CASA', 'CASAS', 'PERRO', 'PERROS', 'BUENO', 'BUENA', 'NIÑO', 'NIÑA',
    'MÚSICA', 'NUEVO', 'PEQUEÑO', 'TENGO', 'TIENES', 'HABLO', 'COMÍA',
    'FELICES', 'CAMIONES', 'ÁRBOL', 'CANCIÓN', 'PINGÜINO', 'CIGÜEÑA',
    'EJEMPLO', 'POBRE', 'AMPLIA', 'EJÉRCITO',
    // Irregular short-stem forms
    'VAMOS', 'SOMOS', 'DAMOS', 'VEMOS', 'FUERON', 'ESTÁN',
    'LUCES', 'PECES', 'SOLES', 'MARES',
  ];
  for (const w of spanishValid) {
    assert(isValidWord(w, true), `Expected Spanish word valid (tildes=true): ${w}`);
    assert(isValidWord(w, false), `Expected Spanish word valid (tildes=false): ${w}`);
  }

  // Strict tildes mode checks
  assertEq(isValidWord('ÁRBOL', true), true, 'ÁRBOL valid tildes=true');
  assertEq(isValidWord('ARBOL', true), false, 'ARBOL invalid tildes=true');
  assertEq(isValidWord('ARBOL', false), true, 'ARBOL valid tildes=false');
  assertEq(isValidWord('CÁSA', true), false, 'CÁSA invalid tildes=true');
  assertEq(isValidWord('PÚBLICO', true), true, 'PÚBLICO valid tildes=true');
  assertEq(isValidWord('PUBLICO', true), true, 'PUBLICO valid tildes=true');
  assertEq(isValidWord('PUBLICÓ', true), true, 'PUBLICÓ valid tildes=true');
  assertEq(isValidWord('ESTAN', true), false, 'ESTAN invalid tildes=true');
  assertEq(isValidWord('ESTAN', false), true, 'ESTAN valid tildes=false');
  assertEq(isValidWord('COMIA', true), false, 'COMIA invalid tildes=true');
  assertEq(isValidWord('COMIA', false), true, 'COMIA valid tildes=false');

  // English / garbage words rejected in BOTH modes and absent from SECRET_POOL
  const secretSet = new Set(SECRET_POOL);
  const banned = [
    'WORLD', 'HELLO', 'WATER', 'CHANGE', 'PEOPLE', 'BECAUSE', 'FRIEND', 'SCHOOL',
    'MOTHER', 'FATHER', 'SYSTEM', 'NUMBER', 'ENGAGING', 'INTERRUPT', 'HOUSE', 'LIGHT',
    'QUEEN', 'BROOKLYN', 'HALLOWEEN', 'COOL', 'WILD', 'CRACK', 'POOL', 'CRASH', 'SHOW',
    'WHISKEY', 'HACKER', 'SOFTWARE', 'MARKETING', 'PARKING', 'STREAMING', 'PLAYING',
    'WORKING', 'MITCHMAN', 'WITDT', 'TROEKES', 'FLIBBLE',
  ];
  for (const w of banned) {
    assertEq(isValidWord(w, false), false, `English/garbage rejected (normal): ${w}`);
    assertEq(isValidWord(w, true), false, `English/garbage rejected (tildes): ${w}`);
    assert(!secretSet.has(w), `English/garbage absent from SECRET_POOL: ${w}`);
  }

  // SECRET_POOL integrity & balance
  assert(SECRET_POOL.length >= 3500, `SECRET_POOL too small: ${SECRET_POOL.length}`);
  assert(SECRET_POOL_ACCENTED.length >= 700, `SECRET_POOL_ACCENTED too small: ${SECRET_POOL_ACCENTED.length}`);
  const lenCounts = new Map<number, number>();
  for (const w of SECRET_POOL) {
    assert(/^[A-ZÑÁÉÍÓÚÜ]{4,10}$/.test(w), `Invalid secret word format: ${w}`);
    assert(isValidWord(w, true), `Secret word rejected by isValidWord(true): ${w}`);
    assert(isValidWord(removeAccents(w), false), `Normalized secret word rejected by isValidWord(false): ${w}`);
    lenCounts.set(w.length, (lenCounts.get(w.length) || 0) + 1);
  }
  for (let len = 4; len <= 10; len++) {
    assert((lenCounts.get(len) || 0) > 0, `Missing secret words of length ${len}`);
  }

  // Seed determinism & exclude
  const w1 = getSeededWord(mulberry32(12345), false);
  const w2 = getSeededWord(mulberry32(12345), false);
  assertEq(w1, w2, 'getSeededWord deterministic for same seed');
  const w3 = getSeededWord(mulberry32(12345), false, new Set([w1]));
  assert(w3 !== w1, 'getSeededWord respects exclude set');
}

async function main(): Promise<void> {
  testLetrosoOfficialExamples();
  testLetrosoEdgeCases();
  testNormalAndInput();
  await testDictionaryAndSecretPool();
  console.log(`ALL ${passed} WORDLE TESTS PASSED`);
}

main().catch((err) => {
  console.error(err);
  throw err;
});
