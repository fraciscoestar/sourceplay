import {
  bindModalDismiss,
  createHeader,
  createToast,
  formatTime,
  isAnyOverlayOpen,
} from '@sourceplay/shared';
import {
  DIFFICULTIES,
  generateWordSearch,
  getSnappedPath,
  matchSelectionPath,
  type DifficultyKey,
  type WordEntry,
  type WordSearchBoard,
} from './core';
import { randomSeed } from './rng';

// State
let currentDifficulty: DifficultyKey = 'medio';
let activeBoard: WordSearchBoard | null = null;
let foundWords = new Map<string, { path: [number, number][]; color: string }>();
let isGameOver = true;
let startTime = 0;
let timerInterval: number | null = null;
let hintTimeoutId: number | null = null;
let onConfirmCallback: (() => void) | null = null;

// Selection state
let activePointerId: number | null = null;
let isDragging = false;
let hasMovedDuringDrag = false;
let startCell: [number, number] | null = null;
let currentCell: [number, number] | null = null;

const CAPSULE_COLORS = [
  '#0F6E64', // teal
  '#233A5E', // navy
  '#C97A18', // warm amber
  '#A3452E', // terracotta
  '#5E4B8B', // plum
  '#2E7D32', // forest
  '#007791', // cerulean
  '#8C4A32', // sienna
  '#6B5B95', // slate violet
  '#3A6B35', // olive
];

// DOM Elements
const startMenuEl = document.getElementById('startMenu') as HTMLDivElement;
const gameAreaEl = document.getElementById('gameArea') as HTMLDivElement;
const menuDiffGrid = document.getElementById('menuDiffGrid') as HTMLDivElement;
const menuSeedInput = document.getElementById('menuSeedInput') as HTMLInputElement;
const startGameBtn = document.getElementById('startGameBtn') as HTMLButtonElement;
const menuHelpBtn = document.getElementById('menuHelpBtn') as HTMLButtonElement;

const boardEl = document.getElementById('board') as HTMLDivElement;
const svgOverlay = document.getElementById('overlays-svg') as unknown as SVGSVGElement;
const SVG_NS = 'http://www.w3.org/2000/svg';
let foundLayer: SVGGElement | null = null;
let selectionLayer: SVGGElement | null = null;
const wordListEl = document.getElementById('wordList') as HTMLDivElement;
const seedLabelEl = document.getElementById('seedLabel') as HTMLElement;
const diffTagEl = document.getElementById('diffTag') as HTMLElement;
const progressLabelEl = document.getElementById('progressLabel') as HTMLElement;
const timerEl = document.getElementById('timer') as HTMLElement;

const restartGameBtn = document.getElementById('restartGameBtn') as HTMLButtonElement;
const exitToMenuBtn = document.getElementById('exitToMenuBtn') as HTMLButtonElement;
const hintBtn = document.getElementById('hintBtn') as HTMLButtonElement;
const helpBtn = document.getElementById('helpBtn') as HTMLButtonElement;
const toastEl = document.getElementById('toast') as HTMLDivElement;

const helpModal = document.getElementById('helpModal') as HTMLDivElement;
const helpCloseBtn = document.getElementById('helpCloseBtn') as HTMLButtonElement;

const confirmOverlay = document.getElementById('confirmOverlay') as HTMLDivElement;
const confirmTitle = document.getElementById('confirmTitle') as HTMLElement;
const confirmDesc = document.getElementById('confirmDesc') as HTMLElement;
const confirmCancelBtn = document.getElementById('confirmCancelBtn') as HTMLButtonElement;
const confirmOkBtn = document.getElementById('confirmOkBtn') as HTMLButtonElement;

const winOverlay = document.getElementById('winOverlay') as HTMLDivElement;
const winStatsEl = document.getElementById('winStats') as HTMLElement;
const winNewBtn = document.getElementById('winNewBtn') as HTMLButtonElement;
const winMenuBtn = document.getElementById('winMenuBtn') as HTMLButtonElement;

const showToast = createToast(toastEl, 2200);

function renderMenuDiffs(): void {
  menuDiffGrid.innerHTML = '';
  (Object.keys(DIFFICULTIES) as DifficultyKey[]).forEach((key) => {
    const d = DIFFICULTIES[key];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'diff-vertical-btn';
    btn.setAttribute('aria-pressed', key === currentDifficulty ? 'true' : 'false');
    if (key === currentDifficulty) btn.classList.add('active');

    const nameSpan = document.createElement('span');
    nameSpan.className = 'diff-name';
    nameSpan.textContent = d.label;

    const hintSpan = document.createElement('span');
    hintSpan.className = 'diff-hint';
    hintSpan.textContent = d.hint;

    btn.append(nameSpan, hintSpan);
    btn.addEventListener('click', () => {
      currentDifficulty = key;
      Array.from(menuDiffGrid.children).forEach((el) => {
        const active = el === btn;
        el.classList.toggle('active', active);
        el.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
    });
    menuDiffGrid.appendChild(btn);
  });
}

function updateTimerDisplay(): void {
  const sec = Math.floor((Date.now() - startTime) / 1000);
  timerEl.textContent = formatTime(sec);
}

function startTimer(): void {
  stopTimer();
  startTime = Date.now();
  updateTimerDisplay();
  timerInterval = window.setInterval(updateTimerDisplay, 250);
}

function stopTimer(): void {
  if (timerInterval !== null) {
    clearInterval(timerInterval);
    timerInterval = null;
  }
}

function clearHintHighlight(): void {
  if (hintTimeoutId !== null) {
    clearTimeout(hintTimeoutId);
    hintTimeoutId = null;
  }
  boardEl.querySelectorAll('.cell.hint-cell').forEach((el) => el.classList.remove('hint-cell'));
}

function clearSelection(): void {
  activePointerId = null;
  isDragging = false;
  hasMovedDuringDrag = false;
  startCell = null;
  currentCell = null;
  clearHighlights();
}

function clearHighlights(): void {
  boardEl.querySelectorAll('.cell.selecting, .cell.start-cell').forEach((c) => {
    c.classList.remove('selecting', 'start-cell');
  });
  renderSelectionOverlay([]);
}

function setupGame(difficulty: DifficultyKey, seed: string): void {
  winOverlay.classList.remove('show');
  confirmOverlay.classList.remove('show');
  helpModal.classList.remove('show');
  clearHintHighlight();
  clearSelection();

  activeBoard = generateWordSearch(difficulty, seed);
  foundWords.clear();
  isGameOver = false;
  hintBtn.disabled = false;

  seedLabelEl.textContent = `#${seed}`;
  diffTagEl.textContent = DIFFICULTIES[difficulty].label;

  renderBoard();
  renderWordList();
  updateProgress();
  startTimer();

  startMenuEl.classList.add('hidden');
  gameAreaEl.classList.remove('hidden');
}

function getCellElement(r: number, c: number): HTMLDivElement | null {
  if (!activeBoard) return null;
  return boardEl.children[r * activeBoard.size + c] as HTMLDivElement | null;
}

function renderBoard(): void {
  if (!activeBoard) return;
  const size = activeBoard.size;
  boardEl.innerHTML = '';
  boardEl.style.gridTemplateColumns = `repeat(${size}, 1fr)`;
  boardEl.style.gridTemplateRows = `repeat(${size}, 1fr)`;
  const fontSize = size >= 14 ? 'clamp(10px, 2.7vw, 15px)' : size >= 12 ? 'clamp(11px, 3vw, 16px)' : 'clamp(13px, 3.6vw, 19px)';
  boardEl.style.setProperty('--cell-font', fontSize);

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const cell = document.createElement('div');
      cell.className = 'cell';
      cell.setAttribute('role', 'gridcell');
      cell.setAttribute('aria-label', `Fila ${r + 1}, columna ${c + 1}: ${activeBoard.grid[r][c]}`);

      const span = document.createElement('span');
      span.className = 'letter';
      span.textContent = activeBoard.grid[r][c];
      cell.appendChild(span);

      boardEl.appendChild(cell);
    }
  }

  renderSvgOverlays();
}

function renderWordList(): void {
  if (!activeBoard) return;
  wordListEl.innerHTML = '';
  for (const w of activeBoard.words) {
    const el = document.createElement('div');
    el.className = 'word-item';
    el.textContent = w.display;
    const found = foundWords.get(w.gridWord);
    if (found) {
      el.classList.add('found');
      el.style.setProperty('--word-color', found.color);
    }
    wordListEl.appendChild(el);
  }
}

function updateProgress(): void {
  if (!activeBoard) return;
  progressLabelEl.textContent = `Palabras: ${foundWords.size} / ${activeBoard.words.length}`;
}

function ensureSvgLayers(): { found: SVGGElement; selection: SVGGElement } {
  if (!foundLayer || !selectionLayer || !svgOverlay.contains(foundLayer) || !svgOverlay.contains(selectionLayer)) {
    svgOverlay.innerHTML = '';
    foundLayer = document.createElementNS(SVG_NS, 'g');
    selectionLayer = document.createElementNS(SVG_NS, 'g');
    svgOverlay.append(foundLayer, selectionLayer);
  }
  return { found: foundLayer, selection: selectionLayer };
}

function renderSelectionOverlay(path: [number, number][]): void {
  if (!activeBoard) {
    if (selectionLayer) selectionLayer.innerHTML = '';
    return;
  }
  const size = activeBoard.size;
  svgOverlay.setAttribute('viewBox', `0 0 ${size} ${size}`);
  const { selection } = ensureSvgLayers();
  selection.innerHTML = '';
  if (path.length === 0) return;

  const [r0, c0] = path[0];
  if (path.length >= 2) {
    const [r1, c1] = path[path.length - 1];
    const line = document.createElementNS(SVG_NS, 'line');
    line.setAttribute('x1', String(c0 + 0.5));
    line.setAttribute('y1', String(r0 + 0.5));
    line.setAttribute('x2', String(c1 + 0.5));
    line.setAttribute('y2', String(r1 + 0.5));
    line.setAttribute('stroke-width', '0.82');
    line.setAttribute('class', 'selection-capsule');
    selection.appendChild(line);
  }

  const startCap = document.createElementNS(SVG_NS, 'circle');
  startCap.setAttribute('cx', String(c0 + 0.5));
  startCap.setAttribute('cy', String(r0 + 0.5));
  startCap.setAttribute('r', '0.41');
  startCap.setAttribute('class', 'selection-start-cap');
  selection.appendChild(startCap);
}

function renderSvgOverlays(): void {
  if (!activeBoard) return;
  const size = activeBoard.size;
  svgOverlay.setAttribute('viewBox', `0 0 ${size} ${size}`);
  const { found } = ensureSvgLayers();
  found.innerHTML = '';

  for (const data of foundWords.values()) {
    const { path, color } = data;
    if (path.length === 0) continue;
    const [r0, c0] = path[0];
    const [r1, c1] = path[path.length - 1];

    const line = document.createElementNS(SVG_NS, 'line');
    line.setAttribute('x1', String(c0 + 0.5));
    line.setAttribute('y1', String(r0 + 0.5));
    line.setAttribute('x2', String(c1 + 0.5));
    line.setAttribute('y2', String(r1 + 0.5));
    line.setAttribute('stroke', color);
    line.setAttribute('stroke-width', '0.82');
    line.setAttribute('class', 'overlay-capsule');
    found.appendChild(line);
  }
}

function getCoordFromPointer(e: PointerEvent): [number, number] | null {
  if (!activeBoard) return null;
  const rect = boardEl.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return null;
  const relX = e.clientX - rect.left;
  const relY = e.clientY - rect.top;
  const c = Math.floor((relX / rect.width) * activeBoard.size);
  const r = Math.floor((relY / rect.height) * activeBoard.size);
  if (r < 0 || r >= activeBoard.size || c < 0 || c >= activeBoard.size) return null;
  return [r, c];
}

function applyPathHighlight(path: [number, number][]): void {
  clearHighlights();
  if (path.length === 0) return;
  renderSelectionOverlay(path);
  const [sr, sc] = path[0];
  const startEl = getCellElement(sr, sc);
  if (startEl) startEl.classList.add('start-cell');
  for (let i = 1; i < path.length; i++) {
    const el = getCellElement(path[i][0], path[i][1]);
    if (el) el.classList.add('selecting');
  }
}

function validateAndConsumePath(path: [number, number][]): boolean {
  if (!activeBoard || path.length < 2) return false;
  const unfound = activeBoard.words.filter((w) => !foundWords.has(w.gridWord));
  const matched: WordEntry | null = matchSelectionPath(activeBoard.grid, path, unfound);
  if (matched) {
    const color = CAPSULE_COLORS[foundWords.size % CAPSULE_COLORS.length];
    foundWords.set(matched.gridWord, { path, color });
    showToast(`¡Encontrada: ${matched.display}!`);
    renderWordList();
    renderSvgOverlays();
    updateProgress();
    if (foundWords.size === activeBoard.words.length) {
      handleWin();
    }
    return true;
  }

  // Check if user re-selected an already found word
  const foundList = activeBoard.words.filter((w) => foundWords.has(w.gridWord));
  const alreadyFound = matchSelectionPath(activeBoard.grid, path, foundList);
  if (alreadyFound) {
    showToast(`Ya encontraste "${alreadyFound.display}"`);
  }
  return false;
}

function handleWin(): void {
  if (!activeBoard) return;
  isGameOver = true;
  stopTimer();
  updateTimerDisplay();
  hintBtn.disabled = true;
  clearSelection();

  const total = activeBoard.words.length;
  const wordNoun = total === 1 ? 'palabra' : 'palabras';
  const elapsed = formatTime(Math.floor((Date.now() - startTime) / 1000));
  winStatsEl.textContent = `Encontraste ${total} ${wordNoun} en ${elapsed} (semilla #${activeBoard.seed}).`;
  winOverlay.classList.add('show');
}

function handleHint(): void {
  if (!activeBoard || isGameOver || isAnyOverlayOpen()) return;
  const target = activeBoard.words.find((w) => !foundWords.has(w.gridWord));
  if (!target) return;
  clearHintHighlight();
  const [r, c] = target.start;
  const el = getCellElement(r, c);
  if (el) {
    el.classList.add('hint-cell');
  }
  showToast(`Pista: "${target.display}" empieza en fila ${r + 1}, col ${c + 1}`);
  hintTimeoutId = window.setTimeout(() => {
    clearHintHighlight();
  }, 2200);
}

// Delegated pointer events on #board (clean drag + tap-tap fallback)
boardEl.addEventListener('pointerdown', (e: PointerEvent) => {
  if (isGameOver || isAnyOverlayOpen() || !activeBoard) return;
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  const coord = getCoordFromPointer(e);
  if (!coord) return;

  e.preventDefault();
  activePointerId = e.pointerId;
  try {
    boardEl.setPointerCapture(e.pointerId);
  } catch {
    // Ignore engines that reject capture on synthetic events
  }

  // Tap-tap completion when a prior startCell was armed and not dragging
  if (startCell && !isDragging) {
    if (startCell[0] === coord[0] && startCell[1] === coord[1]) {
      // Tapping same cell cancels selection
      clearSelection();
      return;
    }
    const path = getSnappedPath(startCell, coord, activeBoard.size);
    if (validateAndConsumePath(path)) {
      clearSelection();
      return;
    }
    // Otherwise fall through to start a fresh drag from the new cell
  }

  isDragging = true;
  hasMovedDuringDrag = false;
  startCell = coord;
  currentCell = coord;
  applyPathHighlight([coord]);
});

boardEl.addEventListener('pointermove', (e: PointerEvent) => {
  if (!isDragging || !startCell || !activeBoard || e.pointerId !== activePointerId) return;
  const coord = getCoordFromPointer(e);
  if (!coord) return;
  if (coord[0] !== startCell[0] || coord[1] !== startCell[1]) {
    hasMovedDuringDrag = true;
  }
  currentCell = coord;
  const path = getSnappedPath(startCell, coord, activeBoard.size);
  applyPathHighlight(path);
});

function finishPointer(e: PointerEvent): void {
  if (e.pointerId !== activePointerId) return;
  if (boardEl.hasPointerCapture && boardEl.hasPointerCapture(e.pointerId)) {
    try {
      boardEl.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
  }
  activePointerId = null;

  if (!isDragging || !startCell || !activeBoard) {
    isDragging = false;
    return;
  }

  const end = currentCell ?? startCell;
  const path = getSnappedPath(startCell, end, activeBoard.size);
  isDragging = false;

  if (hasMovedDuringDrag && path.length >= 2) {
    validateAndConsumePath(path);
    clearSelection();
  } else {
    // Keep startCell armed for tap-tap selection
    applyPathHighlight([startCell]);
  }
}

boardEl.addEventListener('pointerup', finishPointer);
boardEl.addEventListener('pointercancel', (e) => {
  if (e.pointerId === activePointerId) {
    clearSelection();
  }
});

// Confirmation & modals
function askConfirmation(title: string, desc: string, onConfirm: () => void): void {
  confirmTitle.textContent = title;
  confirmDesc.textContent = desc;
  onConfirmCallback = onConfirm;
  confirmOverlay.classList.add('show');
  confirmCancelBtn.focus();
}

function closeConfirm(): void {
  confirmOverlay.classList.remove('show');
  onConfirmCallback = null;
}

confirmCancelBtn.addEventListener('click', closeConfirm);
confirmOkBtn.addEventListener('click', () => {
  const cb = onConfirmCallback;
  closeConfirm();
  if (cb) cb();
});

function openHelp(): void {
  helpModal.classList.add('show');
  helpCloseBtn.focus();
}

function closeHelp(): void {
  helpModal.classList.remove('show');
}

bindModalDismiss(confirmOverlay, closeConfirm);
bindModalDismiss(helpModal, closeHelp);

menuHelpBtn.addEventListener('click', openHelp);
helpBtn.addEventListener('click', openHelp);
helpCloseBtn.addEventListener('click', closeHelp);
hintBtn.addEventListener('click', handleHint);

function goToMenu(): void {
  stopTimer();
  clearHintHighlight();
  clearSelection();
  isGameOver = true;
  winOverlay.classList.remove('show');
  confirmOverlay.classList.remove('show');
  helpModal.classList.remove('show');
  gameAreaEl.classList.add('hidden');
  startMenuEl.classList.remove('hidden');
}

function startFromMenu(): void {
  const seed = menuSeedInput.value.trim() || String(randomSeed());
  setupGame(currentDifficulty, seed);
}

startGameBtn.addEventListener('click', startFromMenu);
menuSeedInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !startMenuEl.classList.contains('hidden') && !isAnyOverlayOpen()) {
    e.preventDefault();
    startFromMenu();
  }
});

restartGameBtn.addEventListener('click', () => {
  if (!activeBoard) return;
  const doRestart = () => setupGame(activeBoard!.difficulty, activeBoard!.seed);
  if (foundWords.size === 0 || isGameOver) {
    doRestart();
  } else {
    askConfirmation(
      '¿Reiniciar partida?',
      'Se borrarán todas las palabras encontradas y se reiniciará el cronómetro.',
      doRestart
    );
  }
});

exitToMenuBtn.addEventListener('click', () => {
  if (foundWords.size === 0 || isGameOver) {
    goToMenu();
  } else {
    askConfirmation(
      '¿Salir al menú?',
      'Se perderá el progreso de la partida actual.',
      goToMenu
    );
  }
});

winNewBtn.addEventListener('click', () => {
  const nextSeed = String(randomSeed());
  setupGame(currentDifficulty, nextSeed);
});

winMenuBtn.addEventListener('click', goToMenu);

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (helpModal.classList.contains('show')) {
      closeHelp();
      e.preventDefault();
    } else if (confirmOverlay.classList.contains('show')) {
      closeConfirm();
      e.preventDefault();
    } else if (!isGameOver && startCell) {
      clearSelection();
      e.preventDefault();
    }
  }
});

// Init
createHeader({ showBackButton: true, title: 'Sopa de Letras' });
renderMenuDiffs();
