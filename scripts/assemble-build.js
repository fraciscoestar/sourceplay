const fs = require('fs');
const path = require('path');

function copyDirSync(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  let entries = fs.readdirSync(src, { withFileTypes: true });

  for (let entry of entries) {
    let srcPath = path.join(src, entry.name);
    let destPath = path.join(dest, entry.name);

    if (entry.isDirectory()) {
      copyDirSync(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

const selectorDist = path.join(__dirname, '../apps/selector/dist');
const sudokuDist = path.join(__dirname, '../packages/sudoku/dist');
const targetSudokuPath = path.join(selectorDist, 'games/sudoku');
const nonogramDist = path.join(__dirname, '../packages/nonogram/dist');
const targetNonogramPath = path.join(selectorDist, 'games/nonogram');
const wordsearchDist = path.join(__dirname, '../packages/wordsearch/dist');
const targetWordsearchPath = path.join(selectorDist, 'games/wordsearch');

console.log('Ensamblando despliegue final de SourcePlay...');

if (!fs.existsSync(selectorDist)) {
  console.error('Error: Compilación de selector no encontrada. Ejecuta build primero.');
  process.exit(1);
}

if (fs.existsSync(sudokuDist)) {
  console.log(`Copiando build de Sudoku de ${sudokuDist} a ${targetSudokuPath}...`);
  copyDirSync(sudokuDist, targetSudokuPath);
  console.log('¡Sudoku copiado con éxito!');
} else {
  console.warn('Advertencia: Compilación de Sudoku no encontrada.');
}

if (fs.existsSync(nonogramDist)) {
  console.log(`Copiando build de Nonograma de ${nonogramDist} a ${targetNonogramPath}...`);
  copyDirSync(nonogramDist, targetNonogramPath);
  console.log('¡Nonograma copiado con éxito!');
} else {
  console.warn('Advertencia: Compilación de Nonograma no encontrada.');
}

if (fs.existsSync(wordsearchDist)) {
  console.log(`Copiando build de Sopa de letras de ${wordsearchDist} a ${targetWordsearchPath}...`);
  copyDirSync(wordsearchDist, targetWordsearchPath);
  console.log('¡Sopa de letras copiada con éxito!');
} else {
  console.warn('Advertencia: Compilación de Sopa de letras no encontrada.');
}

const slidingPuzzleDist = path.join(__dirname, '../packages/sliding-puzzle/dist');
const targetSlidingPuzzlePath = path.join(selectorDist, 'games/sliding-puzzle');

if (fs.existsSync(slidingPuzzleDist)) {
  console.log(`Copiando build de Rompecabezas de ${slidingPuzzleDist} a ${targetSlidingPuzzlePath}...`);
  copyDirSync(slidingPuzzleDist, targetSlidingPuzzlePath);
  console.log('¡Rompecabezas copiado con éxito!');
} else {
  console.warn('Advertencia: Compilación de Rompecabezas no encontrada.');
}

const lightsOutDist = path.join(__dirname, '../packages/lights-out/dist');
const targetLightsOutPath = path.join(selectorDist, 'games/lights-out');

if (fs.existsSync(lightsOutDist)) {
  console.log(`Copiando build de Apaga las Luces de ${lightsOutDist} a ${targetLightsOutPath}...`);
  copyDirSync(lightsOutDist, targetLightsOutPath);
  console.log('¡Apaga las Luces copiado con éxito!');
} else {
  console.warn('Advertencia: Compilación de Apaga las Luces no encontrada.');
}

const wordleDist = path.join(__dirname, '../packages/wordle/dist');
const targetWordlePath = path.join(selectorDist, 'games/wordle');

if (fs.existsSync(wordleDist)) {
  console.log(`Copiando build de Palabra del Día de ${wordleDist} a ${targetWordlePath}...`);
  copyDirSync(wordleDist, targetWordlePath);
  console.log('¡Palabra del Día copiada con éxito!');
} else {
  console.warn('Advertencia: Compilación de Palabra del Día no encontrada.');
}

const blockEscapeDist = path.join(__dirname, '../packages/block-escape/dist');
const targetBlockEscapePath = path.join(selectorDist, 'games/block-escape');

if (fs.existsSync(blockEscapeDist)) {
  console.log(`Copiando build de Desbloqueo de ${blockEscapeDist} a ${targetBlockEscapePath}...`);
  copyDirSync(blockEscapeDist, targetBlockEscapePath);
  console.log('¡Desbloqueo copiado con éxito!');
} else {
  console.warn('Advertencia: Compilación de Desbloqueo no encontrada.');
}

const circuitDist = path.join(__dirname, '../packages/circuit/dist');
const targetCircuitPath = path.join(selectorDist, 'games/circuit');

if (fs.existsSync(circuitDist)) {
  console.log(`Copiando build de Circuito de ${circuitDist} a ${targetCircuitPath}...`);
  copyDirSync(circuitDist, targetCircuitPath);
  console.log('¡Circuito copiado con éxito!');
} else {
  console.warn('Advertencia: Compilación de Circuito no encontrada.');
}

const iceSliderDist = path.join(__dirname, '../packages/ice-slider/dist');
const targetIceSliderPath = path.join(selectorDist, 'games/ice-slider');

if (fs.existsSync(iceSliderDist)) {
  console.log(`Copiando build de Deslizar sobre Hielo de ${iceSliderDist} a ${targetIceSliderPath}...`);
  copyDirSync(iceSliderDist, targetIceSliderPath);
  console.log('¡Deslizar sobre Hielo copiado con éxito!');
} else {
  console.warn('Advertencia: Compilación de Deslizar sobre Hielo no encontrada.');
}

const bridgesDist = path.join(__dirname, '../packages/bridges/dist');
const targetBridgesPath = path.join(selectorDist, 'games/bridges');

if (fs.existsSync(bridgesDist)) {
  console.log(`Copiando build de Puentes de ${bridgesDist} a ${targetBridgesPath}...`);
  copyDirSync(bridgesDist, targetBridgesPath);
  console.log('¡Puentes copiado con éxito!');
} else {
  console.warn('Advertencia: Compilación de Puentes no encontrada.');
}

const extraGames = [
  ['queens', 'Coronas'],
  ['minesweeper', 'Buscaminas Sin Suerte'],
  ['binary', 'Binario'],
  ['spelling-bee', 'Panal de Letras'],
  ['codebreaker', 'Código Secreto'],
  ['akari', 'Ilumina'],
  ['tents', 'Tiendas y Árboles'],
  ['number-sums', 'Sumas de Cuadrícula'],
  ['zip', 'Camino Numérico'],
  ['powers-2048', '2048 de Papel'],
  ['word-ladder', 'Escalera de Palabras'],
  ['slitherlink', 'Bucle'],
  ['hitori', 'Sin Repetir'],
  ['nurikabe', 'Islas y Mar'],
  ['calcudoku', 'Calcudoku'],
  ['skyscrapers', 'Rascacielos'],
  ['kakuro', 'Kakuro'],
  ['flow', 'Flujo'],
  ['lasers', 'Láseres y Espejos'],
  ['sokoban', 'Almacén'],
  ['knights-tour', 'Recorrido del Caballo'],
  ['peg-solitaire', 'Solitario de Fichas'],
  ['pentomino', 'Mosaico de Pentominós'],
  ['letter-boxed', 'Cuadro de Letras'],
  ['color-mix', 'Taller de Color'],
  ['kanji-pairs', 'Memoria Kanji'],
];

for (const [id, label] of extraGames) {
  const src = path.join(__dirname, `../packages/${id}/dist`);
  const dest = path.join(selectorDist, `games/${id}`);
  if (fs.existsSync(src)) {
    console.log(`Copiando build de ${label} de ${src} a ${dest}...`);
    copyDirSync(src, dest);
    console.log(`¡${label} copiado con éxito!`);
  } else {
    console.warn(`Advertencia: Compilación de ${label} no encontrada.`);
  }
}

console.log('Ensamblado completado con éxito.');
