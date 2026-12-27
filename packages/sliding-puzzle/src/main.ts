import {
  bindModalDismiss,
  createHeader,
  createToast,
  formatTime,
  isAnyOverlayOpen,
  safeGetStorage,
  safeRemoveStorage,
  safeSetStorage,
} from '@sourceplay/shared';
import { mulberry32, parseSeed, randomSeed } from './rng';
import {
  DifficultyKey,
  SIZES,
  SIZE_ORDER,
  generatePuzzle,
  isSolved,
  isSolvable,
  slideTile as computeSlide,
} from './sliding-puzzle-core';

interface HistoryEntry {
  board: number[];
  moveCount: number;
}

interface GameState {
  seedNum: number;
  seedLabel: string;
  difficulty: DifficultyKey;
  rows: number;
  cols: number;
  board: number[];
  emptyIndex: number;
  initialBoard: number[];
  initialEmptyIndex: number;
  solved: boolean;
  moveCount: number;
  startTime: number;
  elapsedBeforeLoad: number;
  history: HistoryEntry[];
  historyIndex: number;
}

interface Checkpoint {
  id: number;
  name: string;
  dateStr: string;
  board: number[];
  emptyIndex: number;
  initialBoard: number[];
  initialEmptyIndex: number;
  difficulty: DifficultyKey;
  seedNum: number;
  seedLabel: string;
  moveCount: number;
  elapsedTime: number;
  rows: number;
  cols: number;
}

const STORAGE_KEY = 'sourceplay-sliding-checkpoints';
const MAX_HISTORY = 100;
const SWIPE_THRESHOLD_PX = 24;

let state: GameState | null = null;
let timerInterval: number | null = null;
let selectedDifficulty: DifficultyKey = 'medio';
let confirmCallback: (() => void) | null = null;
let swipeStart: { x: number; y: number; pointerId: number } | null = null;

// DOM elements
let startMenuEl: HTMLElement;
let gameAreaEl: HTMLElement;
let menuDiffGridEl: HTMLElement;
let menuSeedInputEl: HTMLInputElement;
let startGameBtnEl: HTMLButtonElement;
let menuHelpBtnEl: HTMLButtonElement;
let seedLabelEl: HTMLElement;
let diffTagEl: HTMLElement;
let boardEl: HTMLElement;
let timerEl: HTMLElement;
let movesLabelEl: HTMLElement;

let undoBtnEl: HTMLButtonElement;
let redoBtnEl: HTMLButtonElement;
let createCheckpointBtnEl: HTMLButtonElement;
let gameLoadCheckpointBtnEl: HTMLButtonElement;
let helpBtnEl: HTMLButtonElement;
let restartGameBtnEl: HTMLButtonElement;
let exitToMenuBtnEl: HTMLButtonElement;

let helpModalEl: HTMLElement;
let helpCloseBtnEl: HTMLButtonElement;

let createCheckpointOverlayEl: HTMLElement;
let checkpointNameInputEl: HTMLInputElement;
let cancelCreateCheckpointBtnEl: HTMLButtonElement;
let saveCheckpointBtnEl: HTMLButtonElement;

let loadCheckpointOverlayEl: HTMLElement;
let checkpointListEl: HTMLElement;
let closeLoadCheckpointBtnEl: HTMLButtonElement;

let confirmOverlayEl: HTMLElement;
let confirmTitleEl: HTMLElement;
let confirmDescEl: HTMLElement;
let confirmCancelBtnEl: HTMLButtonElement;
let confirmOkBtnEl: HTMLButtonElement;

let winOverlayEl: HTMLElement;
let winStatsEl: HTMLElement;
let winNewBtnEl: HTMLButtonElement;
let winMenuBtnEl: HTMLButtonElement;

let showToast: (msg: string) => void;

function formatMoves(count: number): string {
  return count === 1 ? '1 movimiento' : `${count} movimientos`;
}

// ─────────────────────────────────────────────
// Storage validation
// ─────────────────────────────────────────────

function isValidCheckpoint(v: unknown): v is Checkpoint {
  if (!v || typeof v !== 'object') return false;
  const c = v as Record<string, unknown>;
  if (typeof c.id !== 'number' || typeof c.name !== 'string' || typeof c.dateStr !== 'string') return false;
  if (typeof c.difficulty !== 'string' || !SIZE_ORDER.includes(c.difficulty as DifficultyKey)) return false;
  if (typeof c.seedNum !== 'number' || typeof c.seedLabel !== 'string') return false;
  if (typeof c.rows !== 'number' || typeof c.cols !== 'number' || c.rows < 2 || c.cols < 2) return false;
  if (!Array.isArray(c.board) || !isSolvable(c.board as number[], c.rows, c.cols)) return false;
  if (!Array.isArray(c.initialBoard) || !isSolvable(c.initialBoard as number[], c.rows, c.cols)) return false;
  if (typeof c.emptyIndex !== 'number' || c.board[c.emptyIndex] !== 0) return false;
  if (typeof c.initialEmptyIndex !== 'number' || c.initialBoard[c.initialEmptyIndex] !== 0) return false;
  if (typeof c.moveCount !== 'number' || !Number.isInteger(c.moveCount) || c.moveCount < 0) return false;
  if (typeof c.elapsedTime !== 'number' || !Number.isFinite(c.elapsedTime) || c.elapsedTime < 0) return false;
  return true;
}

function isCheckpointList(v: unknown): v is Checkpoint[] {
  return Array.isArray(v) && v.every(isValidCheckpoint);
}

function getCheckpoints(): Checkpoint[] {
  return safeGetStorage(STORAGE_KEY, isCheckpointList, []);
}

function saveCheckpoints(list: Checkpoint[]): void {
  safeSetStorage(STORAGE_KEY, list);
  updateCheckpointButtons();
}

function clearCheckpoints(): void {
  safeRemoveStorage(STORAGE_KEY);
  updateCheckpointButtons();
}

function updateCheckpointButtons(): void {
  const list = getCheckpoints();
  createCheckpointBtnEl.disabled = !state || state.solved || list.length >= 3;
  gameLoadCheckpointBtnEl.disabled = list.length === 0;
}

// ─────────────────────────────────────────────
// Timer
// ─────────────────────────────────────────────

function getElapsedSeconds(): number {
  if (!state) return 0;
  return Math.floor((Date.now() - state.startTime) / 1000) + state.elapsedBeforeLoad;
}

function updateTimerDisplay(): void {
  if (!state) {
    timerEl.textContent = '00:00';
    return;
  }
  timerEl.textContent = formatTime(getElapsedSeconds());
}

function startTimer(): void {
  stopTimer();
  if (!state) return;
  state.startTime = Date.now();
  updateTimerDisplay();
  timerInterval = window.setInterval(() => {
    if (!state || state.solved) return;
    updateTimerDisplay();
  }, 250);
}

function stopTimer(): void {
  if (timerInterval !== null) {
    clearInterval(timerInterval);
    timerInterval = null;
  }
}

// ─────────────────────────────────────────────
// Modals
// ─────────────────────────────────────────────

function showConfirmModal(title: string, desc: string, onConfirm: () => void): void {
  confirmTitleEl.textContent = title;
  confirmDescEl.textContent = desc;
  confirmCallback = onConfirm;
  confirmOverlayEl.classList.add('show');
}

function hideConfirmModal(): void {
  confirmOverlayEl.classList.remove('show');
  confirmCallback = null;
}

function openHelpModal(): void {
  helpModalEl.classList.add('show');
}

function closeHelpModal(): void {
  helpModalEl.classList.remove('show');
}

function closeAllModals(): void {
  hideConfirmModal();
  helpModalEl.classList.remove('show');
  createCheckpointOverlayEl.classList.remove('show');
  loadCheckpointOverlayEl.classList.remove('show');
  winOverlayEl.classList.remove('show');
}

// ─────────────────────────────────────────────
// UI & Board Rendering
// ─────────────────────────────────────────────

function buildDifficultySelector(): void {
  menuDiffGridEl.innerHTML = '';
  SIZE_ORDER.forEach((key) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'diff-vertical-btn';
    btn.dataset.key = key;

    const nameSpan = document.createElement('span');
    nameSpan.className = 'diff-name';
    nameSpan.textContent = SIZES[key].label;

    const hintSpan = document.createElement('span');
    hintSpan.className = 'diff-hint';
    hintSpan.textContent = SIZES[key].hint;

    btn.appendChild(nameSpan);
    btn.appendChild(hintSpan);
    btn.addEventListener('click', () => {
      selectedDifficulty = key;
      updateDifficultyHighlight();
    });
    menuDiffGridEl.appendChild(btn);
  });
  updateDifficultyHighlight();
}

function updateDifficultyHighlight(): void {
  menuDiffGridEl.querySelectorAll<HTMLButtonElement>('.diff-vertical-btn').forEach((b) => {
    const active = b.dataset.key === selectedDifficulty;
    b.classList.toggle('active', active);
    b.setAttribute('aria-pressed', String(active));
  });
}

function applyBoardDimensions(): void {
  if (!state) return;
  boardEl.style.setProperty('--cols', String(state.cols));
  boardEl.style.setProperty('--rows', String(state.rows));
  boardEl.style.setProperty('--aspect', `${state.cols} / ${state.rows}`);
  seedLabelEl.textContent = '#' + state.seedLabel;
  diffTagEl.textContent = SIZES[state.difficulty].label;
}

function setControlsLocked(locked: boolean): void {
  restartGameBtnEl.disabled = locked;
}

function renderBoard(): void {
  if (!state) return;
  const { board, emptyIndex, cols, solved } = state;
  const emptyRow = Math.floor(emptyIndex / cols);
  const emptyCol = emptyIndex % cols;

  boardEl.innerHTML = '';
  board.forEach((val, idx) => {
    const tile = document.createElement('div');
    tile.className = 'tile';
    tile.setAttribute('role', 'gridcell');

    if (val === 0) {
      tile.classList.add('empty');
      tile.setAttribute('aria-label', 'Espacio vacío');
    } else {
      const tileValue = document.createElement('span');
      tileValue.className = 'tile-value';
      tileValue.textContent = String(val);
      tile.appendChild(tileValue);
      tile.setAttribute('aria-label', `Ficha ${val}`);

      if (val === idx + 1) {
        tile.classList.add('in-place');
      }

      const r = Math.floor(idx / cols);
      const c = idx % cols;
      if (!solved && (r === emptyRow || c === emptyCol)) {
        tile.classList.add('movable');
        tile.dataset.index = String(idx);
      }
    }

    boardEl.appendChild(tile);
  });
}

function updateMovesLabel(): void {
  const count = state ? state.moveCount : 0;
  movesLabelEl.textContent = `Movimientos: ${count}`;
}

function updateHistoryButtons(): void {
  const locked = !state || state.solved;
  undoBtnEl.disabled = locked || state!.historyIndex <= 0;
  redoBtnEl.disabled = locked || state!.historyIndex >= state!.history.length - 1;
}

// ─────────────────────────────────────────────
// Gameplay Actions
// ─────────────────────────────────────────────

function performSlide(tileIndex: number): void {
  if (!state || state.solved) return;
  const result = computeSlide(state.board, state.rows, state.cols, tileIndex);
  if (!result) return;

  state.board = result.nextBoard;
  state.emptyIndex = result.emptyIndex;
  state.moveCount += result.movedCount;

  pushHistoryState();
  updateMovesLabel();
  renderBoard();
  checkWin();
}

function checkWin(): void {
  if (!state || !isSolved(state.board)) return;
  state.solved = true;
  stopTimer();
  updateTimerDisplay();
  setControlsLocked(true);
  updateHistoryButtons();
  updateCheckpointButtons();

  const elapsed = getElapsedSeconds();
  winStatsEl.textContent = `Completado en ${formatTime(elapsed)} con ${formatMoves(state.moveCount)}.`;
  winOverlayEl.classList.add('show');
}

function pushHistoryState(): void {
  if (!state) return;
  state.history = state.history.slice(0, state.historyIndex + 1);
  state.history.push({ board: state.board.slice(), moveCount: state.moveCount });
  if (state.history.length > MAX_HISTORY) {
    state.history.shift();
  } else {
    state.historyIndex++;
  }
  updateHistoryButtons();
}

function undoMove(): void {
  if (!state || state.historyIndex <= 0 || state.solved) return;
  state.historyIndex--;
  const snap = state.history[state.historyIndex];
  state.board = snap.board.slice();
  state.emptyIndex = state.board.indexOf(0);
  state.moveCount = snap.moveCount;
  updateMovesLabel();
  renderBoard();
  updateHistoryButtons();
}

function redoMove(): void {
  if (!state || state.historyIndex >= state.history.length - 1 || state.solved) return;
  state.historyIndex++;
  const snap = state.history[state.historyIndex];
  state.board = snap.board.slice();
  state.emptyIndex = state.board.indexOf(0);
  state.moveCount = snap.moveCount;
  updateMovesLabel();
  renderBoard();
  updateHistoryButtons();
}

function newGame(diffKey: DifficultyKey, seedNum: number, seedLabel: string): void {
  const config = SIZES[diffKey];
  const rng = mulberry32(seedNum);
  const { board, emptyIndex } = generatePuzzle(config.rows, config.cols, rng);

  state = {
    seedNum,
    seedLabel: seedLabel.replace(/^#/, ''),
    difficulty: diffKey,
    rows: config.rows,
    cols: config.cols,
    board: board.slice(),
    emptyIndex,
    initialBoard: board.slice(),
    initialEmptyIndex: emptyIndex,
    solved: false,
    moveCount: 0,
    startTime: Date.now(),
    elapsedBeforeLoad: 0,
    history: [{ board: board.slice(), moveCount: 0 }],
    historyIndex: 0,
  };

  closeAllModals();
  startMenuEl.classList.add('hidden');
  gameAreaEl.classList.remove('hidden');
  setControlsLocked(false);
  applyBoardDimensions();
  renderBoard();
  updateMovesLabel();
  updateHistoryButtons();
  updateCheckpointButtons();
  startTimer();
}

function handleStartGame(): void {
  const seedInput = menuSeedInputEl.value.trim();
  const seedNum = seedInput ? parseSeed(seedInput) : randomSeed();
  const seedLabel = seedInput || String(seedNum);
  clearCheckpoints();
  newGame(selectedDifficulty, seedNum, seedLabel);
  menuSeedInputEl.value = '';
}

function handleRestart(): void {
  if (!state || state.solved) return;
  showConfirmModal(
    'Reiniciar partida',
    'Se restablecerá el tablero al estado inicial y se perderá el historial de movimientos.',
    () => {
      if (!state) return;
      state.board = state.initialBoard.slice();
      state.emptyIndex = state.initialEmptyIndex;
      state.moveCount = 0;
      state.solved = false;
      state.elapsedBeforeLoad = 0;
      state.history = [{ board: state.initialBoard.slice(), moveCount: 0 }];
      state.historyIndex = 0;

      setControlsLocked(false);
      renderBoard();
      updateMovesLabel();
      updateHistoryButtons();
      updateCheckpointButtons();
      startTimer();
      showToast('Partida reiniciada.');
    }
  );
}

function goToMainMenu(): void {
  stopTimer();
  clearCheckpoints();
  state = null;
  closeAllModals();
  gameAreaEl.classList.add('hidden');
  startMenuEl.classList.remove('hidden');
  updateCheckpointButtons();
}

function handleExit(): void {
  if (state && !state.solved) {
    showConfirmModal(
      'Salir al menú',
      'Se perderá la partida actual y todos sus checkpoints.',
      goToMainMenu
    );
  } else {
    goToMainMenu();
  }
}

// ─────────────────────────────────────────────
// Checkpoints UI (DOM-built, XSS-safe)
// ─────────────────────────────────────────────

function openCreateCheckpointModal(): void {
  if (!state || state.solved) return;
  const list = getCheckpoints();
  if (list.length >= 3) {
    showToast('Límite de checkpoints alcanzado (máx. 3).');
    return;
  }
  checkpointNameInputEl.value = `Checkpoint ${list.length + 1}`;
  createCheckpointOverlayEl.classList.add('show');
  checkpointNameInputEl.focus();
}

function handleSaveCheckpoint(): void {
  if (!state || state.solved) return;
  const list = getCheckpoints();
  if (list.length >= 3) {
    showToast('Límite de checkpoints alcanzado.');
    createCheckpointOverlayEl.classList.remove('show');
    return;
  }

  const now = new Date();
  const name =
    checkpointNameInputEl.value.trim() ||
    `Partida ${now.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}`;

  const newCp: Checkpoint = {
    id: Date.now() * 1000 + Math.floor(Math.random() * 1000),
    name,
    dateStr: now.toLocaleDateString('es-ES', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }),
    board: state.board.slice(),
    emptyIndex: state.emptyIndex,
    initialBoard: state.initialBoard.slice(),
    initialEmptyIndex: state.initialEmptyIndex,
    difficulty: state.difficulty,
    seedNum: state.seedNum,
    seedLabel: state.seedLabel,
    moveCount: state.moveCount,
    elapsedTime: getElapsedSeconds(),
    rows: state.rows,
    cols: state.cols,
  };

  list.push(newCp);
  saveCheckpoints(list);
  createCheckpointOverlayEl.classList.remove('show');
  showToast('Checkpoint guardado.');
}

function renderCheckpointList(): void {
  const list = getCheckpoints();
  checkpointListEl.innerHTML = '';

  if (list.length === 0) {
    const empty = document.createElement('p');
    empty.textContent = 'No hay checkpoints guardados.';
    checkpointListEl.appendChild(empty);
    return;
  }

  list.forEach((cp) => {
    const card = document.createElement('div');
    card.className = 'checkpoint-card';

    const info = document.createElement('div');
    info.className = 'checkpoint-card-info';

    const nameEl = document.createElement('div');
    nameEl.className = 'checkpoint-card-name';
    nameEl.textContent = cp.name;

    const metaEl = document.createElement('div');
    metaEl.className = 'checkpoint-card-meta';
    metaEl.textContent = `${SIZES[cp.difficulty].label} · ${formatMoves(cp.moveCount)} · ${formatTime(cp.elapsedTime)} · ${cp.dateStr}`;

    info.appendChild(nameEl);
    info.appendChild(metaEl);

    const actions = document.createElement('div');
    actions.className = 'checkpoint-card-actions';

    const loadBtn = document.createElement('button');
    loadBtn.type = 'button';
    loadBtn.className = 'btn primary';
    loadBtn.textContent = 'Cargar';
    loadBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      loadCheckpointOverlayEl.classList.remove('show');
      if (state && !state.solved) {
        showConfirmModal(
          'Cargar checkpoint',
          'Se perderá el progreso de la partida actual no guardada.',
          () => performLoad(cp.id)
        );
      } else {
        performLoad(cp.id);
      }
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn ghost';
    delBtn.style.borderColor = 'var(--danger)';
    delBtn.style.color = 'var(--danger)';
    delBtn.textContent = 'Borrar';
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      showConfirmModal(
        'Borrar checkpoint',
        'Esta acción no se puede deshacer.',
        () => performDelete(cp.id)
      );
    });

    actions.appendChild(loadBtn);
    actions.appendChild(delBtn);

    card.appendChild(info);
    card.appendChild(actions);
    checkpointListEl.appendChild(card);
  });
}

function openLoadCheckpointModal(): void {
  const list = getCheckpoints();
  if (list.length === 0) return;
  renderCheckpointList();
  loadCheckpointOverlayEl.classList.add('show');
}

function performLoad(id: number): void {
  const cp = getCheckpoints().find((item) => item.id === id);
  if (!cp) return;

  stopTimer();
  state = {
    seedNum: cp.seedNum,
    seedLabel: cp.seedLabel.replace(/^#/, ''),
    difficulty: cp.difficulty,
    rows: cp.rows,
    cols: cp.cols,
    board: cp.board.slice(),
    emptyIndex: cp.emptyIndex,
    initialBoard: cp.initialBoard.slice(),
    initialEmptyIndex: cp.initialEmptyIndex,
    solved: false,
    moveCount: cp.moveCount,
    startTime: Date.now(),
    elapsedBeforeLoad: cp.elapsedTime,
    history: [{ board: cp.board.slice(), moveCount: cp.moveCount }],
    historyIndex: 0,
  };

  closeAllModals();
  startMenuEl.classList.add('hidden');
  gameAreaEl.classList.remove('hidden');
  setControlsLocked(false);
  applyBoardDimensions();
  renderBoard();
  updateMovesLabel();
  updateHistoryButtons();
  updateCheckpointButtons();
  startTimer();
  showToast('Checkpoint cargado.');
}

function performDelete(id: number): void {
  const list = getCheckpoints().filter((item) => item.id !== id);
  saveCheckpoints(list);
  if (list.length === 0) {
    checkpointListEl.innerHTML = '';
    loadCheckpointOverlayEl.classList.remove('show');
  } else {
    renderCheckpointList();
  }
  showToast('Checkpoint eliminado.');
}

// ─────────────────────────────────────────────
// Event Wiring (delegated click, swipe, keyboard)
// ─────────────────────────────────────────────

function slideInDirection(dir: 'up' | 'down' | 'left' | 'right'): void {
  if (!state || state.solved) return;
  const emptyRow = Math.floor(state.emptyIndex / state.cols);
  const emptyCol = state.emptyIndex % state.cols;
  let tileRow = emptyRow;
  let tileCol = emptyCol;

  if (dir === 'up') tileRow = emptyRow + 1;
  else if (dir === 'down') tileRow = emptyRow - 1;
  else if (dir === 'left') tileCol = emptyCol + 1;
  else if (dir === 'right') tileCol = emptyCol - 1;

  if (tileRow >= 0 && tileRow < state.rows && tileCol >= 0 && tileCol < state.cols) {
    performSlide(tileRow * state.cols + tileCol);
  }
}

function setupEventListeners(): void {
  startGameBtnEl.addEventListener('click', handleStartGame);
  menuSeedInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleStartGame();
    }
  });

  menuHelpBtnEl.addEventListener('click', openHelpModal);
  helpBtnEl.addEventListener('click', openHelpModal);
  helpCloseBtnEl.addEventListener('click', closeHelpModal);

  undoBtnEl.addEventListener('click', undoMove);
  redoBtnEl.addEventListener('click', redoMove);
  createCheckpointBtnEl.addEventListener('click', openCreateCheckpointModal);
  gameLoadCheckpointBtnEl.addEventListener('click', openLoadCheckpointModal);
  restartGameBtnEl.addEventListener('click', handleRestart);
  exitToMenuBtnEl.addEventListener('click', handleExit);

  cancelCreateCheckpointBtnEl.addEventListener('click', () => {
    createCheckpointOverlayEl.classList.remove('show');
  });
  saveCheckpointBtnEl.addEventListener('click', handleSaveCheckpoint);
  checkpointNameInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleSaveCheckpoint();
    }
  });

  closeLoadCheckpointBtnEl.addEventListener('click', () => {
    loadCheckpointOverlayEl.classList.remove('show');
  });

  confirmCancelBtnEl.addEventListener('click', hideConfirmModal);
  confirmOkBtnEl.addEventListener('click', () => {
    const cb = confirmCallback;
    hideConfirmModal();
    if (cb) cb();
  });

  winNewBtnEl.addEventListener('click', () => {
    const diff = state ? state.difficulty : selectedDifficulty;
    const seed = randomSeed();
    clearCheckpoints();
    newGame(diff, seed, String(seed));
  });
  winMenuBtnEl.addEventListener('click', goToMainMenu);

  bindModalDismiss(helpModalEl, closeHelpModal);
  bindModalDismiss(createCheckpointOverlayEl, () => createCheckpointOverlayEl.classList.remove('show'));
  bindModalDismiss(loadCheckpointOverlayEl, () => loadCheckpointOverlayEl.classList.remove('show'));
  bindModalDismiss(confirmOverlayEl, hideConfirmModal);

  // Delegated board click + swipe gesture
  boardEl.addEventListener('pointerdown', (e) => {
    if (!state || state.solved || isAnyOverlayOpen()) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    swipeStart = { x: e.clientX, y: e.clientY, pointerId: e.pointerId };
  });

  boardEl.addEventListener('pointerup', (e) => {
    if (!swipeStart || e.pointerId !== swipeStart.pointerId) return;
    const dx = e.clientX - swipeStart.x;
    const dy = e.clientY - swipeStart.y;
    swipeStart = null;
    if (!state || state.solved || isAnyOverlayOpen()) return;

    if (Math.hypot(dx, dy) >= SWIPE_THRESHOLD_PX) {
      if (Math.abs(dx) >= Math.abs(dy)) {
        slideInDirection(dx > 0 ? 'right' : 'left');
      } else {
        slideInDirection(dy > 0 ? 'down' : 'up');
      }
      return;
    }

    const target = (e.target as Element | null)?.closest('.tile.movable') as HTMLElement | null;
    if (target && target.dataset.index !== undefined) {
      performSlide(parseInt(target.dataset.index, 10));
    }
  });

  boardEl.addEventListener('pointercancel', () => {
    swipeStart = null;
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (confirmOverlayEl.classList.contains('show')) {
        e.preventDefault();
        hideConfirmModal();
      } else if (createCheckpointOverlayEl.classList.contains('show')) {
        e.preventDefault();
        createCheckpointOverlayEl.classList.remove('show');
      } else if (loadCheckpointOverlayEl.classList.contains('show')) {
        e.preventDefault();
        loadCheckpointOverlayEl.classList.remove('show');
      } else if (helpModalEl.classList.contains('show')) {
        e.preventDefault();
        closeHelpModal();
      }
      return;
    }

    if (isAnyOverlayOpen()) return;
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
      return;
    }
    if (!state || state.solved || gameAreaEl.classList.contains('hidden')) return;

    const lower = e.key.toLowerCase();
    if (e.ctrlKey || e.metaKey) {
      if (lower === 'z' && !e.shiftKey) {
        e.preventDefault();
        undoMove();
      } else if ((lower === 'z' && e.shiftKey) || lower === 'y') {
        e.preventDefault();
        redoMove();
      }
      return;
    }
    if (e.altKey) return;

    if (e.key === 'ArrowUp' || lower === 'w') {
      e.preventDefault();
      slideInDirection('up');
    } else if (e.key === 'ArrowDown' || lower === 's') {
      e.preventDefault();
      slideInDirection('down');
    } else if (e.key === 'ArrowLeft' || lower === 'a') {
      e.preventDefault();
      slideInDirection('left');
    } else if (e.key === 'ArrowRight' || lower === 'd') {
      e.preventDefault();
      slideInDirection('right');
    }
  });
}

function initGame(): void {
  createHeader({ showBackButton: true, title: 'Rompecabezas' });

  startMenuEl = document.getElementById('startMenu')!;
  gameAreaEl = document.getElementById('gameArea')!;
  menuDiffGridEl = document.getElementById('menuDiffGrid')!;
  menuSeedInputEl = document.getElementById('menuSeedInput') as HTMLInputElement;
  startGameBtnEl = document.getElementById('startGameBtn') as HTMLButtonElement;
  menuHelpBtnEl = document.getElementById('menuHelpBtn') as HTMLButtonElement;

  seedLabelEl = document.getElementById('seedLabel')!;
  diffTagEl = document.getElementById('diffTag')!;
  boardEl = document.getElementById('board')!;
  timerEl = document.getElementById('timer')!;
  movesLabelEl = document.getElementById('movesLabel')!;

  undoBtnEl = document.getElementById('undoBtn') as HTMLButtonElement;
  redoBtnEl = document.getElementById('redoBtn') as HTMLButtonElement;
  createCheckpointBtnEl = document.getElementById('createCheckpointBtn') as HTMLButtonElement;
  gameLoadCheckpointBtnEl = document.getElementById('gameLoadCheckpointBtn') as HTMLButtonElement;
  helpBtnEl = document.getElementById('helpBtn') as HTMLButtonElement;
  restartGameBtnEl = document.getElementById('restartGameBtn') as HTMLButtonElement;
  exitToMenuBtnEl = document.getElementById('exitToMenuBtn') as HTMLButtonElement;

  const toastEl = document.getElementById('toast')!;
  showToast = createToast(toastEl, 2400);

  helpModalEl = document.getElementById('helpModal')!;
  helpCloseBtnEl = document.getElementById('helpCloseBtn') as HTMLButtonElement;

  createCheckpointOverlayEl = document.getElementById('createCheckpointOverlay')!;
  checkpointNameInputEl = document.getElementById('checkpointNameInput') as HTMLInputElement;
  cancelCreateCheckpointBtnEl = document.getElementById('cancelCreateCheckpointBtn') as HTMLButtonElement;
  saveCheckpointBtnEl = document.getElementById('saveCheckpointBtn') as HTMLButtonElement;

  loadCheckpointOverlayEl = document.getElementById('loadCheckpointOverlay')!;
  checkpointListEl = document.getElementById('checkpointList')!;
  closeLoadCheckpointBtnEl = document.getElementById('closeLoadCheckpointBtn') as HTMLButtonElement;

  confirmOverlayEl = document.getElementById('confirmOverlay')!;
  confirmTitleEl = document.getElementById('confirmTitle')!;
  confirmDescEl = document.getElementById('confirmDesc')!;
  confirmCancelBtnEl = document.getElementById('confirmCancelBtn') as HTMLButtonElement;
  confirmOkBtnEl = document.getElementById('confirmOkBtn') as HTMLButtonElement;

  winOverlayEl = document.getElementById('winOverlay')!;
  winStatsEl = document.getElementById('winStats')!;
  winNewBtnEl = document.getElementById('winNewBtn') as HTMLButtonElement;
  winMenuBtnEl = document.getElementById('winMenuBtn') as HTMLButtonElement;

  buildDifficultySelector();
  setupEventListeners();
  updateCheckpointButtons();
}

document.addEventListener('DOMContentLoaded', initGame);
