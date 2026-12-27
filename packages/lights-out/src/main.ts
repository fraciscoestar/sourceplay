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
import { parseSeed, randomSeed } from './rng';
import {
  DifficultyKey,
  SIZES_META,
  SIZE_ORDER,
  buildPuzzle,
  solveLightsOut,
  toggleCell,
} from './lights-out-core';

interface GameState {
  seedNum: number;
  seedLabel: string;
  difficulty: DifficultyKey;
  N: number;
  board: number[];
  initialBoard: number[];
  solved: boolean;
  moveCount: number;
  optimalMoves: number;
  startTime: number;
  elapsedBeforeLoad: number;
  history: number[][];
  historyIndex: number;
}

interface Checkpoint {
  id: number;
  name: string;
  dateStr: string;
  board: number[];
  initialBoard: number[];
  difficulty: DifficultyKey;
  seedNum: number;
  seedLabel: string;
  moveCount: number;
  optimalMoves: number;
  elapsedTime: number;
  N: number;
}

const STORAGE_KEY = 'sourceplay-lights-out-checkpoints';
const MAX_HISTORY = 100;

let state: GameState | null = null;
let timerInterval: number | null = null;
let selectedDifficulty: DifficultyKey = 'medio';
let confirmCallback: (() => void) | null = null;
let focusedIndex = 0;
let hintTimeoutId: number | null = null;
let hintCellIndex: number | null = null;

// DOM references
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
let hintBtnEl: HTMLButtonElement;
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
let winOptimalStatsEl: HTMLElement;
let winRestartBtnEl: HTMLButtonElement;
let winReplayBtnEl: HTMLButtonElement;
let winHomeBtnEl: HTMLButtonElement;

let showToast: (msg: string) => void;

function formatMoves(count: number): string {
  return count === 1 ? '1 movimiento' : `${count} movimientos`;
}

// ─────────────────────────────────────────────
// Storage validation
// ─────────────────────────────────────────────

function isBinaryArray(v: unknown, len: number): v is number[] {
  return Array.isArray(v) && v.length === len && v.every((x) => x === 0 || x === 1);
}

function isValidCheckpoint(v: unknown): v is Checkpoint {
  if (!v || typeof v !== 'object') return false;
  const c = v as Record<string, unknown>;
  if (typeof c.id !== 'number' || typeof c.name !== 'string' || typeof c.dateStr !== 'string') return false;
  if (typeof c.difficulty !== 'string' || !SIZE_ORDER.includes(c.difficulty as DifficultyKey)) return false;
  if (typeof c.seedNum !== 'number' || typeof c.seedLabel !== 'string') return false;
  if (typeof c.N !== 'number' || !Number.isInteger(c.N) || c.N < 2) return false;
  const expected = c.N * c.N;
  if (!isBinaryArray(c.board, expected) || !isBinaryArray(c.initialBoard, expected)) return false;
  if (typeof c.moveCount !== 'number' || !Number.isInteger(c.moveCount) || c.moveCount < 0) return false;
  if (typeof c.optimalMoves !== 'number' || !Number.isInteger(c.optimalMoves) || c.optimalMoves < 0) return false;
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
// Timer & Hint cleanup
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

function clearHintFlash(): void {
  if (hintTimeoutId !== null) {
    clearTimeout(hintTimeoutId);
    hintTimeoutId = null;
  }
  if (hintCellIndex !== null) {
    const prev = boardEl.children[hintCellIndex] as HTMLElement | undefined;
    if (prev) prev.classList.remove('hint-flash');
    hintCellIndex = null;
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
// UI & Board DOM (built once, updated in-place)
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
    nameSpan.textContent = SIZES_META[key].label;

    const hintSpan = document.createElement('span');
    hintSpan.className = 'diff-hint';
    hintSpan.textContent = SIZES_META[key].hint;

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

function buildBoardDom(): void {
  if (!state) return;
  const N = state.N;
  boardEl.innerHTML = '';
  boardEl.style.setProperty('--cols', String(N));
  boardEl.style.setProperty('--rows', String(N));
  boardEl.dataset.size = String(N);

  for (let idx = 0; idx < N * N; idx++) {
    const tile = document.createElement('button');
    tile.type = 'button';
    tile.className = 'tile';
    tile.dataset.index = String(idx);
    tile.setAttribute('role', 'gridcell');
    tile.tabIndex = idx === focusedIndex ? 0 : -1;
    boardEl.appendChild(tile);
  }
  syncBoardDom();
}

function syncBoardDom(): void {
  if (!state) return;
  const { N, board, solved } = state;
  for (let idx = 0; idx < board.length; idx++) {
    const tile = boardEl.children[idx] as HTMLButtonElement | undefined;
    if (!tile) continue;
    const isOn = board[idx] === 1;
    const r = Math.floor(idx / N) + 1;
    const c = (idx % N) + 1;
    tile.classList.toggle('light-on', isOn);
    tile.classList.toggle('light-off', !isOn);
    tile.setAttribute('aria-pressed', String(isOn));
    tile.setAttribute('aria-label', `Fila ${r}, columna ${c}, ${isOn ? 'encendida' : 'apagada'}`);
    tile.tabIndex = idx === focusedIndex ? 0 : -1;
    tile.disabled = solved;
  }
}

function setControlsLocked(locked: boolean): void {
  hintBtnEl.disabled = locked;
  restartGameBtnEl.disabled = locked;
}

function updateMovesLabel(): void {
  movesLabelEl.textContent = `Movimientos: ${state ? state.moveCount : 0}`;
}

function updateHistoryButtons(): void {
  const locked = !state || state.solved;
  undoBtnEl.disabled = locked || state!.historyIndex <= 0;
  redoBtnEl.disabled = locked || state!.historyIndex >= state!.history.length - 1;
}

function updateTicket(): void {
  if (!state) return;
  seedLabelEl.textContent = '#' + state.seedLabel;
  diffTagEl.textContent = SIZES_META[state.difficulty].label;
}

// ─────────────────────────────────────────────
// Gameplay Actions
// ─────────────────────────────────────────────

function handleTileToggle(index: number): void {
  if (!state || state.solved) return;
  clearHintFlash();
  focusedIndex = index;
  state.board = toggleCell(state.board, state.N, index);
  state.moveCount++;
  updateMovesLabel();
  pushHistoryState();
  syncBoardDom();
  checkWin();
}

function checkWin(): void {
  if (!state) return;
  for (let i = 0; i < state.board.length; i++) {
    if (state.board[i] === 1) return;
  }

  state.solved = true;
  stopTimer();
  updateTimerDisplay();
  clearHintFlash();
  syncBoardDom();
  setControlsLocked(true);
  updateHistoryButtons();
  updateCheckpointButtons();

  const elapsed = getElapsedSeconds();
  winStatsEl.textContent = `Completado en ${formatTime(elapsed)} con ${formatMoves(state.moveCount)}.`;
  winOptimalStatsEl.textContent = `La mejor solución inicial requería ${formatMoves(state.optimalMoves)}.`;
  winOverlayEl.classList.add('show');
}

function pushHistoryState(): void {
  if (!state) return;
  state.history = state.history.slice(0, state.historyIndex + 1);
  state.history.push(state.board.slice());
  if (state.history.length > MAX_HISTORY) {
    state.history.shift();
  } else {
    state.historyIndex++;
  }
  updateHistoryButtons();
}

function undoMove(): void {
  if (!state || state.historyIndex <= 0 || state.solved) return;
  clearHintFlash();
  state.historyIndex--;
  state.board = state.history[state.historyIndex].slice();
  state.moveCount = Math.max(0, state.moveCount - 1);
  updateMovesLabel();
  syncBoardDom();
  updateHistoryButtons();
}

function redoMove(): void {
  if (!state || state.historyIndex >= state.history.length - 1 || state.solved) return;
  clearHintFlash();
  state.historyIndex++;
  state.board = state.history[state.historyIndex].slice();
  state.moveCount++;
  updateMovesLabel();
  syncBoardDom();
  updateHistoryButtons();
}

function triggerHint(): void {
  if (!state || state.solved) return;
  const optClicks = solveLightsOut(state.N, state.board);
  if (!optClicks) {
    showToast('Este tablero no tiene solución.');
    return;
  }

  const clickIndex = optClicks.indexOf(1);
  if (clickIndex === -1) {
    showToast('El tablero ya está resuelto.');
    return;
  }

  clearHintFlash();
  const cellEl = boardEl.children[clickIndex] as HTMLElement | undefined;
  if (cellEl) {
    void cellEl.offsetWidth;
    cellEl.classList.add('hint-flash');
    hintCellIndex = clickIndex;
    hintTimeoutId = window.setTimeout(() => {
      clearHintFlash();
    }, 1700);
  }

  const r = Math.floor(clickIndex / state.N) + 1;
  const c = (clickIndex % state.N) + 1;
  showToast(`Pista: pulsa fila ${r}, col ${c}`);
}

function newGame(diffKey: DifficultyKey, seedNum: number, seedLabel: string): void {
  clearHintFlash();
  const puzzle = buildPuzzle(seedNum, diffKey);

  state = {
    seedNum,
    seedLabel: seedLabel.replace(/^#/, ''),
    difficulty: diffKey,
    N: puzzle.N,
    board: puzzle.initialState.slice(),
    initialBoard: puzzle.initialState.slice(),
    solved: false,
    moveCount: 0,
    optimalMoves: puzzle.optimalMoves,
    startTime: Date.now(),
    elapsedBeforeLoad: 0,
    history: [puzzle.initialState.slice()],
    historyIndex: 0,
  };
  focusedIndex = 0;

  closeAllModals();
  startMenuEl.classList.add('hidden');
  gameAreaEl.classList.remove('hidden');
  setControlsLocked(false);
  updateTicket();
  buildBoardDom();
  updateMovesLabel();
  updateHistoryButtons();
  updateCheckpointButtons();
  startTimer();
}

function resetCurrentPuzzle(): void {
  if (!state) return;
  clearHintFlash();
  stopTimer();
  state.board = state.initialBoard.slice();
  state.moveCount = 0;
  state.solved = false;
  state.elapsedBeforeLoad = 0;
  state.history = [state.initialBoard.slice()];
  state.historyIndex = 0;
  focusedIndex = 0;

  closeAllModals();
  setControlsLocked(false);
  syncBoardDom();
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
      resetCurrentPuzzle();
      showToast('Partida reiniciada.');
    }
  );
}

function goToMainMenu(): void {
  clearHintFlash();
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
    initialBoard: state.initialBoard.slice(),
    difficulty: state.difficulty,
    seedNum: state.seedNum,
    seedLabel: state.seedLabel,
    moveCount: state.moveCount,
    optimalMoves: state.optimalMoves,
    elapsedTime: getElapsedSeconds(),
    N: state.N,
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
    metaEl.textContent = `${SIZES_META[cp.difficulty].label} · ${formatMoves(cp.moveCount)} · ${formatTime(cp.elapsedTime)} · ${cp.dateStr}`;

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
  if (list.length === 0) {
    loadCheckpointOverlayEl.classList.remove('show');
    return;
  }
  renderCheckpointList();
  loadCheckpointOverlayEl.classList.add('show');
}

function performLoad(id: number): void {
  const cp = getCheckpoints().find((item) => item.id === id);
  if (!cp) return;

  clearHintFlash();
  stopTimer();

  state = {
    seedNum: cp.seedNum,
    seedLabel: cp.seedLabel.replace(/^#/, ''),
    difficulty: cp.difficulty,
    N: cp.N,
    board: cp.board.slice(),
    initialBoard: cp.initialBoard.slice(),
    solved: false,
    moveCount: cp.moveCount,
    optimalMoves: cp.optimalMoves,
    startTime: Date.now(),
    elapsedBeforeLoad: cp.elapsedTime,
    history: [cp.board.slice()],
    historyIndex: 0,
  };
  focusedIndex = 0;

  closeAllModals();
  startMenuEl.classList.add('hidden');
  gameAreaEl.classList.remove('hidden');
  setControlsLocked(false);
  updateTicket();
  buildBoardDom();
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
// Event Wiring
// ─────────────────────────────────────────────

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
  hintBtnEl.addEventListener('click', triggerHint);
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

  winRestartBtnEl.addEventListener('click', () => {
    if (!state) return;
    resetCurrentPuzzle();
  });

  winReplayBtnEl.addEventListener('click', () => {
    const diff = state ? state.difficulty : selectedDifficulty;
    const seed = randomSeed();
    clearCheckpoints();
    newGame(diff, seed, String(seed));
  });

  winHomeBtnEl.addEventListener('click', goToMainMenu);

  bindModalDismiss(helpModalEl, closeHelpModal);
  bindModalDismiss(createCheckpointOverlayEl, () => createCheckpointOverlayEl.classList.remove('show'));
  bindModalDismiss(loadCheckpointOverlayEl, () => loadCheckpointOverlayEl.classList.remove('show'));
  bindModalDismiss(confirmOverlayEl, hideConfirmModal);

  // Delegated board click
  boardEl.addEventListener('click', (e) => {
    if (!state || state.solved || isAnyOverlayOpen()) return;
    const btn = (e.target as Element | null)?.closest('.tile') as HTMLButtonElement | null;
    if (!btn || btn.dataset.index === undefined) return;
    handleTileToggle(parseInt(btn.dataset.index, 10));
  });

  // Keyboard shortcuts + roving grid navigation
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

    if (lower === 'h') {
      e.preventDefault();
      triggerHint();
      return;
    }

    if (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const N = state.N;
      let r = Math.floor(focusedIndex / N);
      let c = focusedIndex % N;
      if (e.key === 'ArrowUp' && r > 0) r--;
      else if (e.key === 'ArrowDown' && r < N - 1) r++;
      else if (e.key === 'ArrowLeft' && c > 0) c--;
      else if (e.key === 'ArrowRight' && c < N - 1) c++;
      const nextIdx = r * N + c;
      if (nextIdx !== focusedIndex) {
        const prevBtn = boardEl.children[focusedIndex] as HTMLButtonElement | undefined;
        if (prevBtn) prevBtn.tabIndex = -1;
        focusedIndex = nextIdx;
        const nextBtn = boardEl.children[focusedIndex] as HTMLButtonElement | undefined;
        if (nextBtn) {
          nextBtn.tabIndex = 0;
          nextBtn.focus();
        }
      } else {
        const curBtn = boardEl.children[focusedIndex] as HTMLButtonElement | undefined;
        if (curBtn) curBtn.focus();
      }
    }
  });
}

function initGame(): void {
  createHeader({ showBackButton: true, title: 'Apaga las Luces' });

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
  hintBtnEl = document.getElementById('hintBtn') as HTMLButtonElement;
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
  winOptimalStatsEl = document.getElementById('winOptimalStats')!;
  winRestartBtnEl = document.getElementById('winRestartBtn') as HTMLButtonElement;
  winReplayBtnEl = document.getElementById('winReplayBtn') as HTMLButtonElement;
  winHomeBtnEl = document.getElementById('winHomeBtn') as HTMLButtonElement;

  buildDifficultySelector();
  setupEventListeners();
  updateCheckpointButtons();
}

document.addEventListener('DOMContentLoaded', initGame);
