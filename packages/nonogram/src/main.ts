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
import {
  buildPuzzle,
  checkVictory,
  countMismatchedLines,
  getLineCompletedClues,
  shouldAutofillLine,
  SIZES,
  SIZE_ORDER,
  SizeKey,
} from './nonogram-core';
import { parseSeed, randomSeed } from './rng';

interface GameState {
  seedNum: number;
  seedLabel: string;
  sizeKey: SizeKey;
  rows: number;
  cols: number;
  solution: number[];       // 1=filled, 0=empty
  solutionFilled: number;
  grid: number[];           // 0=empty, 1=filled, 2=cross
  rowClues: number[][];
  colClues: number[][];
  tool: 'fill' | 'cross';
  solved: boolean;
  startTime: number;
  history: number[][];
  historyIndex: number;
  elapsedBeforeLoad: number;
}

interface Checkpoint {
  id: string;
  name: string;
  dateStr: string;
  sizeKey: SizeKey;
  seedNum: number;
  seedLabel: string;
  grid: number[];
  solution: number[];
  rowClues: number[][];
  colClues: number[][];
  rows: number;
  cols: number;
  elapsedTime: number;
  progress: string;
}

type DragAction = 'fill' | 'cross' | 'clear';

const STORAGE_KEY = 'sourceplay-nonogram-checkpoints';

let state: GameState | null = null;
let timerId: number | null = null;
let confirmCallback: (() => void) | null = null;
let selectedMenuSize: SizeKey = 'medio';
let kbFocusIndex: number | null = null;

// Drag state
let activePointerId: number | null = null;
let dragAction: DragAction | null = null;
let dragStartCellState: number | null = null;
let dragStartRow: number | null = null;
let dragStartCol: number | null = null;
let lastDragRow: number | null = null;
let lastDragCol: number | null = null;
let dragAxis: 'row' | 'col' | null = null;
let dragChangedAnyCell = false;

// DOM References
const startMenu = document.getElementById('startMenu') as HTMLDivElement;
const gameArea = document.getElementById('gameArea') as HTMLDivElement;
const menuSizeGrid = document.getElementById('menuSizeGrid') as HTMLDivElement;
const menuSeedInput = document.getElementById('menuSeedInput') as HTMLInputElement;
const startGameBtn = document.getElementById('startGameBtn') as HTMLButtonElement;
const menuHelpBtn = document.getElementById('menuHelpBtn') as HTMLButtonElement;

const nonogramWrap = document.getElementById('nonogramWrap') as HTMLDivElement;
const boardEl = document.getElementById('board') as HTMLDivElement;
const colCluesEl = document.getElementById('colClues') as HTMLDivElement;
const rowCluesEl = document.getElementById('rowClues') as HTMLDivElement;

const seedLabelEl = document.getElementById('seedLabel') as HTMLElement;
const sizeTagEl = document.getElementById('sizeTag') as HTMLElement;
const timerEl = document.getElementById('timer') as HTMLElement;
const progressLabelEl = document.getElementById('progressLabel') as HTMLElement;
const toastEl = document.getElementById('toast') as HTMLDivElement;

const toolFillBtn = document.getElementById('toolFill') as HTMLButtonElement;
const toolCrossBtn = document.getElementById('toolCross') as HTMLButtonElement;

const undoBtn = document.getElementById('undoBtn') as HTMLButtonElement;
const redoBtn = document.getElementById('redoBtn') as HTMLButtonElement;
const createCpBtn = document.getElementById('createCheckpointBtn') as HTMLButtonElement;
const loadCpBtn = document.getElementById('gameLoadCheckpointBtn') as HTMLButtonElement;
const helpBtn = document.getElementById('helpBtn') as HTMLButtonElement;
const restartBtn = document.getElementById('restartGameBtn') as HTMLButtonElement;
const exitBtn = document.getElementById('exitToMenuBtn') as HTMLButtonElement;

const helpModal = document.getElementById('helpModal') as HTMLDivElement;
const helpCloseBtn = document.getElementById('helpCloseBtn') as HTMLButtonElement;

const createCpOverlay = document.getElementById('createCheckpointOverlay') as HTMLDivElement;
const cpNameInput = document.getElementById('checkpointNameInput') as HTMLInputElement;
const saveCpBtn = document.getElementById('saveCheckpointBtn') as HTMLButtonElement;
const cancelCpBtn = document.getElementById('cancelCreateCheckpointBtn') as HTMLButtonElement;

const loadCpOverlay = document.getElementById('loadCheckpointOverlay') as HTMLDivElement;
const cpListEl = document.getElementById('checkpointList') as HTMLDivElement;
const closeCpBtn = document.getElementById('closeLoadCheckpointBtn') as HTMLButtonElement;

const confirmOverlay = document.getElementById('confirmOverlay') as HTMLDivElement;
const confirmTitleEl = document.getElementById('confirmTitle') as HTMLElement;
const confirmDescEl = document.getElementById('confirmDesc') as HTMLElement;
const confirmOkBtn = document.getElementById('confirmOkBtn') as HTMLButtonElement;
const confirmCancelBtn = document.getElementById('confirmCancelBtn') as HTMLButtonElement;

const winOverlay = document.getElementById('winOverlay') as HTMLDivElement;
const winStatsEl = document.getElementById('winStats') as HTMLElement;
const winNewBtn = document.getElementById('winNewBtn') as HTMLButtonElement;
const winMenuBtn = document.getElementById('winMenuBtn') as HTMLButtonElement;

const errorModalOverlay = document.getElementById('errorModalOverlay') as HTMLDivElement;
const errorModalDescEl = document.getElementById('errorModalDesc') as HTMLElement;
const errorModalCloseBtn = document.getElementById('errorModalCloseBtn') as HTMLButtonElement;

const showToast = createToast(toastEl, 2400);

// ─────────────────────────────────────────────
// Storage validation
// ─────────────────────────────────────────────

function isClueMatrix(v: unknown, expectedLen: number): v is number[][] {
  return (
    Array.isArray(v) &&
    v.length === expectedLen &&
    v.every((row) => Array.isArray(row) && row.length > 0 && row.every((n) => typeof n === 'number' && Number.isInteger(n) && n >= 0))
  );
}

function isValidCheckpoint(v: unknown): v is Checkpoint {
  if (!v || typeof v !== 'object') return false;
  const c = v as Record<string, unknown>;
  if (typeof c.id !== 'string' || typeof c.name !== 'string' || typeof c.dateStr !== 'string') return false;
  if (typeof c.sizeKey !== 'string' || !SIZE_ORDER.includes(c.sizeKey as SizeKey)) return false;
  if (typeof c.seedNum !== 'number' || typeof c.seedLabel !== 'string') return false;
  if (typeof c.rows !== 'number' || typeof c.cols !== 'number' || c.rows <= 0 || c.cols <= 0) return false;
  const total = c.rows * c.cols;
  if (!Array.isArray(c.grid) || c.grid.length !== total || !c.grid.every((x) => x === 0 || x === 1 || x === 2)) return false;
  if (!Array.isArray(c.solution) || c.solution.length !== total || !c.solution.every((x) => x === 0 || x === 1)) return false;
  if (!isClueMatrix(c.rowClues, c.rows) || !isClueMatrix(c.colClues, c.cols)) return false;
  if (typeof c.elapsedTime !== 'number' || !Number.isFinite(c.elapsedTime) || c.elapsedTime < 0) return false;
  if (typeof c.progress !== 'string') return false;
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
  createCpBtn.disabled = !state || state.solved || list.length >= 3;
  loadCpBtn.disabled = list.length === 0;
}

// ─────────────────────────────────────────────
// Timer
// ─────────────────────────────────────────────

function getElapsedSeconds(): number {
  if (!state) return 0;
  return Math.floor((Date.now() - state.startTime) / 1000) + state.elapsedBeforeLoad;
}

function updateTimerDisplay(): void {
  timerEl.textContent = formatTime(getElapsedSeconds());
}

function startTimer(): void {
  stopTimer();
  updateTimerDisplay();
  timerId = window.setInterval(() => {
    if (!state || state.solved) return;
    updateTimerDisplay();
  }, 250);
}

function stopTimer(): void {
  if (timerId !== null) {
    clearInterval(timerId);
    timerId = null;
  }
}

// ─────────────────────────────────────────────
// History (Undo / Redo)
// ─────────────────────────────────────────────

function pushHistoryState(): void {
  if (!state) return;
  state.history = state.history.slice(0, state.historyIndex + 1);
  state.history.push(state.grid.slice());
  state.historyIndex = state.history.length - 1;
  updateHistoryButtons();
}

function undoMove(): void {
  if (!state || state.historyIndex <= 0 || state.solved) return;
  state.historyIndex--;
  state.grid = state.history[state.historyIndex].slice();
  renderAll();
  updateHistoryButtons();
}

function redoMove(): void {
  if (!state || state.historyIndex >= state.history.length - 1 || state.solved) return;
  state.historyIndex++;
  state.grid = state.history[state.historyIndex].slice();
  renderAll();
  updateHistoryButtons();
}

function updateHistoryButtons(): void {
  const locked = !state || state.solved;
  undoBtn.disabled = locked || state!.historyIndex <= 0;
  redoBtn.disabled = locked || state!.historyIndex >= state!.history.length - 1;
}

// ─────────────────────────────────────────────
// Modals
// ─────────────────────────────────────────────

function showConfirmModal(title: string, desc: string, onConfirm: () => void): void {
  confirmTitleEl.textContent = title;
  confirmDescEl.textContent = desc;
  confirmCallback = onConfirm;
  confirmOverlay.classList.add('show');
}

function hideConfirmModal(): void {
  confirmOverlay.classList.remove('show');
  confirmCallback = null;
}

function openHelpModal(): void {
  helpModal.classList.add('show');
}

function closeHelpModal(): void {
  helpModal.classList.remove('show');
}

function closeAllModals(): void {
  hideConfirmModal();
  helpModal.classList.remove('show');
  createCpOverlay.classList.remove('show');
  loadCpOverlay.classList.remove('show');
  winOverlay.classList.remove('show');
  errorModalOverlay.classList.remove('show');
}

// ─────────────────────────────────────────────
// Checkpoints UI (DOM-built, XSS-safe)
// ─────────────────────────────────────────────

function renderCheckpointList(): void {
  const list = getCheckpoints();
  cpListEl.innerHTML = '';
  if (list.length === 0) {
    const empty = document.createElement('p');
    empty.textContent = 'No hay checkpoints guardados.';
    cpListEl.appendChild(empty);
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
    metaEl.textContent = `${SIZES[cp.sizeKey].label} · ${cp.progress} · ${cp.dateStr}`;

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
      confirmLoadCheckpoint(cp.id);
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn ghost';
    delBtn.style.borderColor = 'var(--danger)';
    delBtn.style.color = 'var(--danger)';
    delBtn.textContent = 'Borrar';
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      confirmDeleteCheckpoint(cp.id);
    });

    actions.appendChild(loadBtn);
    actions.appendChild(delBtn);

    card.appendChild(info);
    card.appendChild(actions);
    cpListEl.appendChild(card);
  });
}

function confirmLoadCheckpoint(id: string): void {
  const cp = getCheckpoints().find((c) => c.id === id);
  if (!cp) return;

  const executeLoad = () => {
    state = {
      seedNum: cp.seedNum,
      seedLabel: cp.seedLabel,
      sizeKey: cp.sizeKey,
      rows: cp.rows,
      cols: cp.cols,
      solution: cp.solution.slice(),
      solutionFilled: cp.solution.filter((v) => v === 1).length,
      grid: cp.grid.slice(),
      rowClues: cp.rowClues.map((r) => r.slice()),
      colClues: cp.colClues.map((c) => c.slice()),
      tool: 'fill',
      solved: false,
      startTime: Date.now(),
      elapsedBeforeLoad: cp.elapsedTime,
      history: [cp.grid.slice()],
      historyIndex: 0,
    };
    kbFocusIndex = null;
    loadCpOverlay.classList.remove('show');
    winOverlay.classList.remove('show');
    errorModalOverlay.classList.remove('show');
    startMenu.classList.add('hidden');
    gameArea.classList.remove('hidden');
    buildBoard();
    setTool('fill');
    setControlsLocked(false);
    renderAll();
    updateTicket();
    updateHistoryButtons();
    updateCheckpointButtons();
    startTimer();
    showToast('Partida cargada.');
  };

  if (state && !state.solved) {
    showConfirmModal(
      'Cargar checkpoint',
      '¿Estás seguro? Se perderá el progreso de la partida actual.',
      executeLoad
    );
  } else {
    executeLoad();
  }
}

function confirmDeleteCheckpoint(id: string): void {
  showConfirmModal(
    'Borrar checkpoint',
    '¿Estás seguro de que deseas eliminar este checkpoint? Esta acción no se puede deshacer.',
    () => {
      const list = getCheckpoints().filter((c) => c.id !== id);
      saveCheckpoints(list);
      if (list.length === 0) {
        cpListEl.innerHTML = '';
        loadCpOverlay.classList.remove('show');
      } else {
        renderCheckpointList();
      }
      showToast('Checkpoint eliminado.');
    }
  );
}

// ─────────────────────────────────────────────
// Board DOM & rendering
// ─────────────────────────────────────────────

function buildBoard(): void {
  if (!state) return;
  const { rows, cols, rowClues, colClues } = state;

  boardEl.innerHTML = '';
  colCluesEl.innerHTML = '';
  rowCluesEl.innerHTML = '';

  nonogramWrap.style.setProperty('--ng-rows', String(rows));
  nonogramWrap.style.setProperty('--ng-cols', String(cols));
  nonogramWrap.className = 'nonogram-wrap size-' + state.sizeKey;

  colCluesEl.style.gridTemplateColumns = `repeat(${cols}, var(--cell-size))`;
  colClues.forEach((clue) => {
    const cell = document.createElement('div');
    cell.className = 'clue-cell col-clue-cell';
    clue.forEach((n) => {
      const s = document.createElement('span');
      s.textContent = String(n);
      cell.appendChild(s);
    });
    colCluesEl.appendChild(cell);
  });

  rowCluesEl.style.gridTemplateRows = `repeat(${rows}, var(--cell-size))`;
  rowClues.forEach((clue) => {
    const cell = document.createElement('div');
    cell.className = 'clue-cell row-clue-cell';
    clue.forEach((n) => {
      const s = document.createElement('span');
      s.textContent = String(n);
      cell.appendChild(s);
    });
    rowCluesEl.appendChild(cell);
  });

  boardEl.style.gridTemplateColumns = `repeat(${cols}, var(--cell-size))`;
  boardEl.style.gridTemplateRows = `repeat(${rows}, var(--cell-size))`;

  for (let i = 0; i < rows * cols; i++) {
    const r = Math.floor(i / cols);
    const c = i % cols;
    const cell = document.createElement('div');
    cell.className = 'ng-cell';
    cell.dataset.index = String(i);
    cell.dataset.row = String(r);
    cell.dataset.col = String(c);
    cell.setAttribute('role', 'gridcell');
    cell.setAttribute('aria-label', `Fila ${r + 1}, columna ${c + 1}`);

    if (c === cols - 1) cell.classList.add('edge-right');
    if (r === rows - 1) cell.classList.add('edge-bottom');
    if (cols > 5 && c % 5 === 0 && c !== 0) cell.classList.add('border-left-bold');
    if (rows > 5 && r % 5 === 0 && r !== 0) cell.classList.add('border-top-bold');

    boardEl.appendChild(cell);
  }

  updateKbFocusVisual();
}

function updateKbFocusVisual(): void {
  const prev = boardEl.querySelector('.ng-cell.kb-focus');
  if (prev) prev.classList.remove('kb-focus');
  if (kbFocusIndex !== null && state) {
    const el = boardEl.children[kbFocusIndex] as HTMLElement | undefined;
    if (el) el.classList.add('kb-focus');
  }
}

function renderCell(i: number): void {
  if (!state) return;
  const cell = boardEl.children[i] as HTMLElement | undefined;
  if (!cell) return;
  const v = state.grid[i];
  cell.classList.toggle('filled', v === 1);
  cell.classList.toggle('crossed', v === 2);
}

function renderAll(): void {
  if (!state) return;
  for (let i = 0; i < state.rows * state.cols; i++) {
    renderCell(i);
  }
  updateProgress();
}

function updateProgress(): void {
  if (!state) return;
  let playerFilled = 0;
  for (let i = 0; i < state.grid.length; i++) {
    if (state.grid[i] === 1) playerFilled++;
  }
  const pct = state.solutionFilled > 0
    ? Math.round((playerFilled / state.solutionFilled) * 100)
    : 100;
  progressLabelEl.textContent = `${playerFilled}/${state.solutionFilled} celdas (${pct}%)`;
  updateCluesStatus();
}

function updateCluesStatus(): void {
  if (!state) return;
  const { rows, cols, rowClues, colClues, grid } = state;

  for (let r = 0; r < rows; r++) {
    const rowLine = grid.slice(r * cols, r * cols + cols);
    const completed = getLineCompletedClues(rowLine, rowClues[r]);
    const cell = rowCluesEl.children[r] as HTMLElement | undefined;
    if (cell) {
      for (let k = 0; k < completed.length; k++) {
        const span = cell.children[k] as HTMLElement | undefined;
        if (span) span.classList.toggle('completed', completed[k]);
      }
    }
  }

  for (let c = 0; c < cols; c++) {
    const colLine: number[] = new Array(rows);
    for (let r = 0; r < rows; r++) colLine[r] = grid[r * cols + c];
    const completed = getLineCompletedClues(colLine, colClues[c]);
    const cell = colCluesEl.children[c] as HTMLElement | undefined;
    if (cell) {
      for (let k = 0; k < completed.length; k++) {
        const span = cell.children[k] as HTMLElement | undefined;
        if (span) span.classList.toggle('completed', completed[k]);
      }
    }
  }
}

function updateTicket(): void {
  if (!state) return;
  seedLabelEl.textContent = '#' + state.seedLabel;
  sizeTagEl.textContent = SIZES[state.sizeKey].label;
}

// ─────────────────────────────────────────────
// Autofill, victory & errors
// ─────────────────────────────────────────────

function applyAutofillCrosses(): void {
  if (!state) return;
  const { rows, cols, rowClues, colClues, grid } = state;
  let changed = false;

  for (let r = 0; r < rows; r++) {
    const rowLine = grid.slice(r * cols, r * cols + cols);
    if (shouldAutofillLine(rowLine, rowClues[r])) {
      for (let c = 0; c < cols; c++) {
        const idx = r * cols + c;
        if (grid[idx] === 0) {
          grid[idx] = 2;
          renderCell(idx);
          changed = true;
        }
      }
    }
  }

  for (let c = 0; c < cols; c++) {
    const colLine: number[] = new Array(rows);
    for (let r = 0; r < rows; r++) colLine[r] = grid[r * cols + c];
    if (shouldAutofillLine(colLine, colClues[c])) {
      for (let r = 0; r < rows; r++) {
        const idx = r * cols + c;
        if (grid[idx] === 0) {
          grid[idx] = 2;
          renderCell(idx);
          changed = true;
        }
      }
    }
  }

  if (changed) {
    updateProgress();
  }
}

function setControlsLocked(locked: boolean): void {
  toolFillBtn.disabled = locked;
  toolCrossBtn.disabled = locked;
  restartBtn.disabled = locked;
}

function handleWin(): void {
  if (!state) return;
  state.solved = true;
  stopTimer();
  updateTimerDisplay();
  const elapsed = getElapsedSeconds();
  winStatsEl.textContent = `Tamaño ${SIZES[state.sizeKey].label} · semilla #${state.seedLabel} · tiempo ${formatTime(elapsed)}`;
  winOverlay.classList.add('show');
  setControlsLocked(true);
  updateHistoryButtons();
  updateCheckpointButtons();
}

function showErrorModal(mismatchedLines: number): void {
  const noun = mismatchedLines === 1
    ? '1 fila o columna no coincide'
    : `${mismatchedLines} filas o columnas no coinciden`;
  errorModalDescEl.textContent = `El tablero tiene todas las celdas rellenas, pero ${noun} con sus pistas. Revisa tu solución.`;
  errorModalOverlay.classList.add('show');
}

function checkGameStatus(wasFillAction: boolean): void {
  if (!state || state.solved) return;
  let currentBlocks = 0;
  for (let i = 0; i < state.grid.length; i++) {
    if (state.grid[i] === 1) currentBlocks++;
  }

  if (checkVictory(state.grid, state.rowClues, state.colClues, state.rows, state.cols)) {
    handleWin();
    return;
  }

  if (wasFillAction && currentBlocks === state.solutionFilled) {
    const mismatched = countMismatchedLines(
      state.grid,
      state.rowClues,
      state.colClues,
      state.rows,
      state.cols
    );
    showErrorModal(mismatched);
  }
}

// ─────────────────────────────────────────────
// Pointer drag interaction (delegated, axis-locked, interpolated)
// ─────────────────────────────────────────────

function getCellIndexFromEventTarget(el: Element | null): number | null {
  if (!el) return null;
  const cell = el.closest('.ng-cell') as HTMLElement | null;
  if (!cell || !boardEl.contains(cell)) return null;
  const raw = cell.dataset.index;
  if (raw === undefined) return null;
  const idx = parseInt(raw, 10);
  return Number.isNaN(idx) ? null : idx;
}

function applyToCell(i: number): void {
  if (!state || dragAction === null || dragStartCellState === null) return;
  if (state.grid[i] !== dragStartCellState) return;

  const newVal = dragAction === 'clear' ? 0 : dragAction === 'fill' ? 1 : 2;
  if (state.grid[i] === newVal) return;

  if (newVal === 1) {
    let currentBlocks = 0;
    for (let k = 0; k < state.grid.length; k++) {
      if (state.grid[k] === 1) currentBlocks++;
    }
    if (currentBlocks >= state.solutionFilled) {
      showToast(`Límite de bloques alcanzado (${state.solutionFilled}/${state.solutionFilled})`);
      return;
    }
  }

  state.grid[i] = newVal;
  dragChangedAnyCell = true;
  renderCell(i);
}

function startPointerDrag(e: PointerEvent): void {
  if (!state || state.solved || isAnyOverlayOpen()) return;
  if (e.button !== 0 && e.button !== 2) return;
  const idx = getCellIndexFromEventTarget(e.target as Element | null);
  if (idx === null) return;

  e.preventDefault();
  activePointerId = e.pointerId;
  if (boardEl.setPointerCapture) {
    try {
      boardEl.setPointerCapture(e.pointerId);
    } catch {
      // Ignore capture errors
    }
  }

  const r = Math.floor(idx / state.cols);
  const c = idx % state.cols;
  kbFocusIndex = idx;
  updateKbFocusVisual();

  dragStartRow = r;
  dragStartCol = c;
  lastDragRow = r;
  lastDragCol = c;
  dragAxis = null;
  dragStartCellState = state.grid[idx];
  dragChangedAnyCell = false;

  const effectiveTool: 'fill' | 'cross' = e.button === 2 ? 'cross' : state.tool;
  const toolVal = effectiveTool === 'fill' ? 1 : 2;
  dragAction = dragStartCellState === toolVal ? 'clear' : effectiveTool;

  applyToCell(idx);
  if (dragChangedAnyCell) updateProgress();
}

function movePointerDrag(e: PointerEvent): void {
  if (activePointerId === null || e.pointerId !== activePointerId) return;
  if (!state || state.solved || dragStartRow === null || dragStartCol === null) return;

  const under = document.elementFromPoint(e.clientX, e.clientY);
  const idx = getCellIndexFromEventTarget(under);
  if (idx === null) return;

  const r = Math.floor(idx / state.cols);
  const c = idx % state.cols;

  if (dragAxis === null) {
    if (r === dragStartRow && c !== dragStartCol) {
      dragAxis = 'row';
    } else if (c === dragStartCol && r !== dragStartRow) {
      dragAxis = 'col';
    } else if (r !== dragStartRow && c !== dragStartCol) {
      const dr = Math.abs(r - dragStartRow);
      const dc = Math.abs(c - dragStartCol);
      dragAxis = dc >= dr ? 'row' : 'col';
    } else {
      return;
    }
  }

  const targetRow = dragAxis === 'row' ? dragStartRow : r;
  const targetCol = dragAxis === 'col' ? dragStartCol : c;
  const prevRow = lastDragRow ?? dragStartRow;
  const prevCol = lastDragCol ?? dragStartCol;

  const prevChanged = dragChangedAnyCell;
  if (dragAxis === 'row') {
    const step = targetCol >= prevCol ? 1 : -1;
    for (let col = prevCol + step; step > 0 ? col <= targetCol : col >= targetCol; col += step) {
      applyToCell(targetRow * state.cols + col);
    }
  } else {
    const step = targetRow >= prevRow ? 1 : -1;
    for (let row = prevRow + step; step > 0 ? row <= targetRow : row >= targetRow; row += step) {
      applyToCell(row * state.cols + targetCol);
    }
  }

  lastDragRow = targetRow;
  lastDragCol = targetCol;
  kbFocusIndex = targetRow * state.cols + targetCol;
  updateKbFocusVisual();

  if (dragChangedAnyCell !== prevChanged || dragChangedAnyCell) {
    updateProgress();
  }
}

function endPointerDrag(e: PointerEvent): void {
  if (activePointerId === null || e.pointerId !== activePointerId) return;
  const pointerId = activePointerId;
  activePointerId = null;

  if (boardEl.hasPointerCapture && boardEl.hasPointerCapture(pointerId)) {
    try {
      boardEl.releasePointerCapture(pointerId);
    } catch {
      // Ignore release errors
    }
  }

  const action = dragAction;
  const didChange = dragChangedAnyCell;
  dragAction = null;
  dragStartCellState = null;
  dragStartRow = null;
  dragStartCol = null;
  lastDragRow = null;
  lastDragCol = null;
  dragAxis = null;
  dragChangedAnyCell = false;

  if (didChange && action !== null) {
    if (action === 'fill') {
      applyAutofillCrosses();
    }
    pushHistoryState();
    checkGameStatus(action === 'fill');
  }
}

// ─────────────────────────────────────────────
// Tool selection
// ─────────────────────────────────────────────

function setTool(tool: 'fill' | 'cross'): void {
  if (!state) return;
  state.tool = tool;
  toolFillBtn.classList.toggle('active', tool === 'fill');
  toolCrossBtn.classList.toggle('active', tool === 'cross');
  toolFillBtn.setAttribute('aria-pressed', String(tool === 'fill'));
  toolCrossBtn.setAttribute('aria-pressed', String(tool === 'cross'));
}

// ─────────────────────────────────────────────
// New game & menu navigation
// ─────────────────────────────────────────────

function newGame(sizeKey: SizeKey, seedNum: number, seedLabel: string | null): void {
  stopTimer();
  const puzzle = buildPuzzle(seedNum, sizeKey);
  const emptyGrid = new Array<number>(puzzle.rows * puzzle.cols).fill(0);
  state = {
    seedNum,
    seedLabel: seedLabel ? seedLabel.replace(/^#/, '') : String(seedNum),
    sizeKey,
    rows: puzzle.rows,
    cols: puzzle.cols,
    solution: puzzle.solution,
    solutionFilled: puzzle.solution.filter((v) => v === 1).length,
    grid: emptyGrid,
    rowClues: puzzle.rowClues,
    colClues: puzzle.colClues,
    tool: 'fill',
    solved: false,
    startTime: Date.now(),
    elapsedBeforeLoad: 0,
    history: [emptyGrid.slice()],
    historyIndex: 0,
  };
  kbFocusIndex = 0;
  closeAllModals();
  setControlsLocked(false);
  buildBoard();
  setTool('fill');
  renderAll();
  updateTicket();
  updateHistoryButtons();
  updateCheckpointButtons();
  startTimer();
}

function goToMainMenu(): void {
  stopTimer();
  clearCheckpoints();
  state = null;
  kbFocusIndex = null;
  closeAllModals();
  gameArea.classList.add('hidden');
  startMenu.classList.remove('hidden');
  updateCheckpointButtons();
}

function buildMenuSizeDOM(): void {
  menuSizeGrid.innerHTML = '';
  SIZE_ORDER.forEach((key) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'diff-vertical-btn';
    const { label, rows, cols } = SIZES[key];
    const nameSpan = document.createElement('span');
    nameSpan.className = 'diff-name';
    nameSpan.textContent = label;
    const hintSpan = document.createElement('span');
    hintSpan.className = 'diff-hint';
    hintSpan.textContent = `${cols}×${rows}`;
    b.appendChild(nameSpan);
    b.appendChild(hintSpan);
    b.dataset.key = key;
    b.addEventListener('click', () => {
      selectedMenuSize = key;
      updateMenuSizeHighlight();
    });
    menuSizeGrid.appendChild(b);
  });
  updateMenuSizeHighlight();
}

function updateMenuSizeHighlight(): void {
  menuSizeGrid.querySelectorAll<HTMLButtonElement>('.diff-vertical-btn').forEach((btn) => {
    const active = btn.dataset.key === selectedMenuSize;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
}

// ─────────────────────────────────────────────
// Keyboard handling
// ─────────────────────────────────────────────

function applyKeyboardToggle(): void {
  if (!state || state.solved || kbFocusIndex === null) return;
  const idx = kbFocusIndex;
  const prev = state.grid[idx];
  const toolVal = state.tool === 'fill' ? 1 : 2;
  const action: DragAction = prev === toolVal ? 'clear' : state.tool;
  const newVal = action === 'clear' ? 0 : toolVal;

  if (newVal === 1) {
    let currentBlocks = 0;
    for (let k = 0; k < state.grid.length; k++) {
      if (state.grid[k] === 1) currentBlocks++;
    }
    if (currentBlocks >= state.solutionFilled) {
      showToast(`Límite de bloques alcanzado (${state.solutionFilled}/${state.solutionFilled})`);
      return;
    }
  }

  state.grid[idx] = newVal;
  renderCell(idx);
  updateProgress();
  if (action === 'fill') {
    applyAutofillCrosses();
  }
  pushHistoryState();
  checkGameStatus(action === 'fill');
}

function handleKeyDown(e: KeyboardEvent): void {
  if (e.key === 'Escape') {
    if (confirmOverlay.classList.contains('show')) {
      e.preventDefault();
      hideConfirmModal();
    } else if (errorModalOverlay.classList.contains('show')) {
      e.preventDefault();
      errorModalOverlay.classList.remove('show');
    } else if (createCpOverlay.classList.contains('show')) {
      e.preventDefault();
      createCpOverlay.classList.remove('show');
    } else if (loadCpOverlay.classList.contains('show')) {
      e.preventDefault();
      loadCpOverlay.classList.remove('show');
    } else if (helpModal.classList.contains('show')) {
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
  if (!state || state.solved || gameArea.classList.contains('hidden')) return;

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

  if (lower === 'f' || e.key === '1') {
    setTool('fill');
    return;
  }
  if (lower === 'x' || e.key === '2') {
    setTool('cross');
    return;
  }

  if (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.preventDefault();
    const cur = kbFocusIndex ?? 0;
    let r = Math.floor(cur / state.cols);
    let c = cur % state.cols;
    if (e.key === 'ArrowUp') r = (r - 1 + state.rows) % state.rows;
    else if (e.key === 'ArrowDown') r = (r + 1) % state.rows;
    else if (e.key === 'ArrowLeft') c = (c - 1 + state.cols) % state.cols;
    else if (e.key === 'ArrowRight') c = (c + 1) % state.cols;
    kbFocusIndex = r * state.cols + c;
    updateKbFocusVisual();
    return;
  }

  if (e.key === ' ' || e.key === 'Enter') {
    if (target && target.closest('button, a')) return;
    e.preventDefault();
    applyKeyboardToggle();
  }
}

// ─────────────────────────────────────────────
// Init
// ─────────────────────────────────────────────

function initNonogram(): void {
  createHeader({ showBackButton: true, title: 'Nonograma' });
  buildMenuSizeDOM();

  document.addEventListener('keydown', handleKeyDown);

  boardEl.addEventListener('pointerdown', startPointerDrag);
  boardEl.addEventListener('pointermove', movePointerDrag);
  boardEl.addEventListener('pointerup', endPointerDrag);
  boardEl.addEventListener('pointercancel', endPointerDrag);
  boardEl.addEventListener('contextmenu', (e) => e.preventDefault());

  bindModalDismiss(helpModal, closeHelpModal);
  bindModalDismiss(createCpOverlay, () => createCpOverlay.classList.remove('show'));
  bindModalDismiss(loadCpOverlay, () => loadCpOverlay.classList.remove('show'));
  bindModalDismiss(confirmOverlay, hideConfirmModal);
  bindModalDismiss(errorModalOverlay, () => errorModalOverlay.classList.remove('show'));

  confirmOkBtn.addEventListener('click', () => {
    const cb = confirmCallback;
    hideConfirmModal();
    if (cb) cb();
  });
  confirmCancelBtn.addEventListener('click', hideConfirmModal);

  menuHelpBtn.addEventListener('click', openHelpModal);
  helpBtn.addEventListener('click', openHelpModal);
  helpCloseBtn.addEventListener('click', closeHelpModal);

  toolFillBtn.addEventListener('click', () => setTool('fill'));
  toolCrossBtn.addEventListener('click', () => setTool('cross'));

  undoBtn.addEventListener('click', undoMove);
  redoBtn.addEventListener('click', redoMove);

  restartBtn.addEventListener('click', () => {
    if (!state || state.solved) return;
    showConfirmModal(
      'Reiniciar nonograma',
      '¿Estás seguro? Se perderá todo tu progreso en esta partida.',
      () => {
        if (!state) return;
        const empty = new Array<number>(state.rows * state.cols).fill(0);
        state.grid = empty;
        state.startTime = Date.now();
        state.elapsedBeforeLoad = 0;
        state.history = [empty.slice()];
        state.historyIndex = 0;
        setTool('fill');
        renderAll();
        updateHistoryButtons();
        updateTimerDisplay();
        showToast('Nonograma restablecido.');
      }
    );
  });

  exitBtn.addEventListener('click', () => {
    if (!state) return;
    if (state.solved) {
      goToMainMenu();
      return;
    }
    showConfirmModal(
      'Salir al menú',
      '¿Estás seguro? Se perderá el progreso de la partida actual.',
      goToMainMenu
    );
  });

  const startFromMenu = () => {
    const raw = menuSeedInput.value.trim();
    const seedNum = raw ? parseSeed(raw) : randomSeed();
    clearCheckpoints();
    startMenu.classList.add('hidden');
    gameArea.classList.remove('hidden');
    newGame(selectedMenuSize, seedNum, raw || null);
    menuSeedInput.value = '';
  };

  startGameBtn.addEventListener('click', startFromMenu);
  menuSeedInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      startFromMenu();
    }
  });

  createCpBtn.addEventListener('click', () => {
    if (!state || state.solved) return;
    const list = getCheckpoints();
    if (list.length >= 3) {
      showToast('Límite de 3 checkpoints alcanzado.');
      return;
    }
    cpNameInput.value = `Checkpoint ${list.length + 1}`;
    createCpOverlay.classList.add('show');
    cpNameInput.focus();
  });

  cancelCpBtn.addEventListener('click', () => {
    createCpOverlay.classList.remove('show');
  });

  const saveCheckpoint = () => {
    if (!state || state.solved) return;
    const name = cpNameInput.value.trim();
    if (!name) {
      showToast('Escribe un nombre para el checkpoint.');
      return;
    }
    const list = getCheckpoints();
    if (list.length >= 3) {
      showToast('Límite de 3 checkpoints alcanzado.');
      return;
    }

    const elapsed = getElapsedSeconds();
    let playerFilled = 0;
    for (let i = 0; i < state.grid.length; i++) {
      if (state.grid[i] === 1) playerFilled++;
    }
    const now = new Date();
    const cp: Checkpoint = {
      id: `${Date.now()}-${Math.floor(Math.random() * 10000)}`,
      name,
      dateStr:
        now.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }) +
        ' ' +
        now.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit' }),
      sizeKey: state.sizeKey,
      seedNum: state.seedNum,
      seedLabel: state.seedLabel,
      grid: state.grid.slice(),
      solution: state.solution.slice(),
      rowClues: state.rowClues.map((r) => r.slice()),
      colClues: state.colClues.map((c) => c.slice()),
      rows: state.rows,
      cols: state.cols,
      elapsedTime: elapsed,
      progress: `${playerFilled}/${state.solutionFilled}`,
    };
    list.push(cp);
    saveCheckpoints(list);
    createCpOverlay.classList.remove('show');
    showToast('Checkpoint creado.');
  };

  saveCpBtn.addEventListener('click', saveCheckpoint);
  cpNameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      saveCheckpoint();
    }
  });

  loadCpBtn.addEventListener('click', () => {
    renderCheckpointList();
    loadCpOverlay.classList.add('show');
  });
  closeCpBtn.addEventListener('click', () => {
    loadCpOverlay.classList.remove('show');
  });

  winNewBtn.addEventListener('click', () => {
    const key = state ? state.sizeKey : selectedMenuSize;
    const seed = randomSeed();
    clearCheckpoints();
    newGame(key, seed, null);
  });
  winMenuBtn.addEventListener('click', goToMainMenu);

  errorModalCloseBtn.addEventListener('click', () => {
    errorModalOverlay.classList.remove('show');
  });

  updateCheckpointButtons();
}

document.addEventListener('DOMContentLoaded', initNonogram);
