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
  CellState,
  DIFFICULTIES,
  DIFF_ORDER,
  DifficultyKey,
  QueensHint,
  QueensPuzzle,
  applyAutoX,
  findQueensConflicts,
  generateQueensPuzzle,
  getQueensHint,
  isQueensSolved,
} from './core';
import { parseSeed, randomSeed } from './rng';

interface GameState {
  seedNum: number;
  seedLabel: string;
  difficulty: DifficultyKey;
  puzzle: QueensPuzzle;
  board: CellState[];
  cursor: number | null;
  solved: boolean;
  startTime: number;
  elapsedBeforeLoad: number;
  history: CellState[][];
  historyIndex: number;
}

interface Checkpoint {
  id: number;
  name: string;
  dateStr: string;
  seedNum: number;
  seedLabel: string;
  difficulty: DifficultyKey;
  board: CellState[];
  elapsedTime: number;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const STORAGE_KEY = 'sourceplay-queens-checkpoints';
const MAX_HISTORY = 150;

let state: GameState | null = null;
let selectedDifficulty: DifficultyKey = 'medio';
let autoXEnabled = false;
let timerInterval: number | null = null;
let pendingGenTimeout: number | null = null;
let confirmCallback: (() => void) | null = null;
let activeHint: QueensHint | null = null;
let dragPaintMode: { pointerId: number; startIdx: number; painting: boolean; targetVal: 0 | 1; dirty: boolean } | null = null;
let cellEls: HTMLButtonElement[] = [];

// DOM refs
const startMenuEl = document.getElementById('startMenu') as HTMLDivElement;
const gameAreaEl = document.getElementById('gameArea') as HTMLDivElement;
const menuDiffGridEl = document.getElementById('menuDiffGrid') as HTMLDivElement;
const menuSeedInputEl = document.getElementById('menuSeedInput') as HTMLInputElement;
const startGameBtnEl = document.getElementById('startGameBtn') as HTMLButtonElement;
const menuHelpBtnEl = document.getElementById('menuHelpBtn') as HTMLButtonElement;

const seedLabelEl = document.getElementById('seedLabel') as HTMLElement;
const diffTagEl = document.getElementById('diffTag') as HTMLElement;
const autoXBtnEl = document.getElementById('autoXBtn') as HTMLButtonElement;
const boardEl = document.getElementById('board') as HTMLDivElement;
const loadingVeilEl = document.getElementById('loadingVeil') as HTMLDivElement;
const crownsLabelEl = document.getElementById('crownsLabel') as HTMLElement;
const timerEl = document.getElementById('timer') as HTMLElement;

const undoBtnEl = document.getElementById('undoBtn') as HTMLButtonElement;
const redoBtnEl = document.getElementById('redoBtn') as HTMLButtonElement;
const createCpBtnEl = document.getElementById('createCheckpointBtn') as HTMLButtonElement;
const loadCpBtnEl = document.getElementById('gameLoadCheckpointBtn') as HTMLButtonElement;
const hintBtnEl = document.getElementById('hintBtn') as HTMLButtonElement;
const helpBtnEl = document.getElementById('helpBtn') as HTMLButtonElement;
const restartBtnEl = document.getElementById('restartGameBtn') as HTMLButtonElement;
const exitBtnEl = document.getElementById('exitToMenuBtn') as HTMLButtonElement;

const toastEl = document.getElementById('toast') as HTMLDivElement;
const showToast = createToast(toastEl, 2400);

const helpModalEl = document.getElementById('helpModal') as HTMLDivElement;
const helpCloseBtnEl = document.getElementById('helpCloseBtn') as HTMLButtonElement;

const createCpOverlayEl = document.getElementById('createCheckpointOverlay') as HTMLDivElement;
const cpNameInputEl = document.getElementById('checkpointNameInput') as HTMLInputElement;
const cancelCpBtnEl = document.getElementById('cancelCreateCheckpointBtn') as HTMLButtonElement;
const saveCpBtnEl = document.getElementById('saveCheckpointBtn') as HTMLButtonElement;

const loadCpOverlayEl = document.getElementById('loadCheckpointOverlay') as HTMLDivElement;
const cpListEl = document.getElementById('checkpointList') as HTMLDivElement;
const closeCpBtnEl = document.getElementById('closeLoadCheckpointBtn') as HTMLButtonElement;

const confirmOverlayEl = document.getElementById('confirmOverlay') as HTMLDivElement;
const confirmTitleEl = document.getElementById('confirmTitle') as HTMLElement;
const confirmDescEl = document.getElementById('confirmDesc') as HTMLElement;
const confirmCancelBtnEl = document.getElementById('confirmCancelBtn') as HTMLButtonElement;
const confirmOkBtnEl = document.getElementById('confirmOkBtn') as HTMLButtonElement;

const winOverlayEl = document.getElementById('winOverlay') as HTMLDivElement;
const winStatsEl = document.getElementById('winStats') as HTMLElement;
const winRestartBtnEl = document.getElementById('winRestartBtn') as HTMLButtonElement;
const winReplayBtnEl = document.getElementById('winReplayBtn') as HTMLButtonElement;
const winHomeBtnEl = document.getElementById('winHomeBtn') as HTMLButtonElement;

function makeCrownSvg(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'q-crown');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', 'M3 18l1.6-10 4.4 4.2L12 5l3 7.2L19.4 8 21 18zM4 20h16');
  svg.appendChild(path);
  return svg;
}

function makeXSvg(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'q-x');
  svg.setAttribute('aria-hidden', 'true');
  const l1 = document.createElementNS(SVG_NS, 'line');
  l1.setAttribute('x1', '5');
  l1.setAttribute('y1', '5');
  l1.setAttribute('x2', '19');
  l1.setAttribute('y2', '19');
  const l2 = document.createElementNS(SVG_NS, 'line');
  l2.setAttribute('x1', '19');
  l2.setAttribute('y1', '5');
  l2.setAttribute('x2', '5');
  l2.setAttribute('y2', '19');
  svg.append(l1, l2);
  return svg;
}

// Checkpoints
function isValidCheckpoint(v: unknown): v is Checkpoint {
  if (!v || typeof v !== 'object') return false;
  const c = v as Record<string, unknown>;
  if (typeof c.id !== 'number' || typeof c.name !== 'string' || typeof c.dateStr !== 'string') return false;
  if (typeof c.seedNum !== 'number' || typeof c.seedLabel !== 'string') return false;
  if (typeof c.difficulty !== 'string' || !DIFF_ORDER.includes(c.difficulty as DifficultyKey)) return false;
  const n = DIFFICULTIES[c.difficulty as DifficultyKey].size;
  if (!Array.isArray(c.board) || c.board.length !== n * n) return false;
  if (!c.board.every((x) => x === 0 || x === 1 || x === 2)) return false;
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
  createCpBtnEl.disabled = !state || state.solved || list.length >= 3;
  loadCpBtnEl.disabled = list.length === 0;
}

// Timer & Modals
function getElapsedSeconds(): number {
  if (!state) return 0;
  return Math.floor((Date.now() - state.startTime) / 1000) + state.elapsedBeforeLoad;
}

function updateTimerDisplay(): void {
  timerEl.textContent = state ? formatTime(getElapsedSeconds()) : '00:00';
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

function cancelTimers(): void {
  if (pendingGenTimeout !== null) {
    clearTimeout(pendingGenTimeout);
    pendingGenTimeout = null;
  }
  loadingVeilEl.classList.remove('show');
}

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

function closeAllModals(): void {
  hideConfirmModal();
  helpModalEl.classList.remove('show');
  createCpOverlayEl.classList.remove('show');
  loadCpOverlayEl.classList.remove('show');
  winOverlayEl.classList.remove('show');
}

// History
function pushHistory(): void {
  if (!state) return;
  if (state.historyIndex < state.history.length - 1) {
    state.history = state.history.slice(0, state.historyIndex + 1);
  }
  state.history.push(state.board.slice());
  if (state.history.length > MAX_HISTORY) state.history.shift();
  else state.historyIndex++;
  updateHistoryButtons();
}

function updateHistoryButtons(): void {
  undoBtnEl.disabled = !state || state.solved || state.historyIndex <= 0;
  redoBtnEl.disabled = !state || state.solved || state.historyIndex >= state.history.length - 1;
}

function undoMove(): void {
  if (!state || state.solved || state.historyIndex <= 0) return;
  state.historyIndex--;
  state.board = state.history[state.historyIndex].slice();
  activeHint = null;
  syncBoard();
  updateHistoryButtons();
}

function redoMove(): void {
  if (!state || state.solved || state.historyIndex >= state.history.length - 1) return;
  state.historyIndex++;
  state.board = state.history[state.historyIndex].slice();
  activeHint = null;
  syncBoard();
  updateHistoryButtons();
}

// Board Rendering
function buildBoardDom(): void {
  if (!state) return;
  const { size: n, regions } = state.puzzle;
  boardEl.style.setProperty('--q-size', String(n));
  boardEl.innerHTML = '';
  cellEls = [];

  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const idx = r * n + c;
      const reg = regions[idx];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `q-cell r-${reg % 9}`;
      if (r === 0) btn.classList.add('first-row');
      else if (regions[(r - 1) * n + c] !== reg) btn.classList.add('bt');
      if (c === 0) btn.classList.add('first-col');
      else if (regions[r * n + (c - 1)] !== reg) btn.classList.add('bl');
      btn.dataset.idx = String(idx);
      btn.setAttribute('role', 'gridcell');
      btn.setAttribute('aria-label', `Fila ${r + 1}, columna ${c + 1}`);
      boardEl.appendChild(btn);
      cellEls.push(btn);
    }
  }
  syncBoard();
}

function syncBoard(): void {
  if (!state) return;
  const { size: n, regions } = state.puzzle;
  const conflicts = findQueensConflicts(n, regions, state.board);
  let crownCount = 0;

  for (let i = 0; i < cellEls.length; i++) {
    const el = cellEls[i];
    const val = state.board[i];
    if (val === 2) crownCount++;

    const prevRendered = el.dataset.val;
    if (prevRendered !== String(val)) {
      el.innerHTML = '';
      if (val === 1) el.appendChild(makeXSvg());
      else if (val === 2) el.appendChild(makeCrownSvg());
      el.dataset.val = String(val);
    }
    el.classList.toggle('conflict', conflicts.has(i));
    el.classList.toggle('cursor', state.cursor === i && !state.solved);
    const isHint = activeHint !== null && activeHint.index === i;
    el.classList.toggle('hinted', isHint);
    el.classList.toggle('remove', isHint && activeHint!.type === 'remove');
  }

  crownsLabelEl.textContent = `Coronas: ${crownCount}/${n}`;
  hintBtnEl.disabled = state.solved;
  restartBtnEl.disabled = state.solved;
  updateCheckpointButtons();
}

function checkWin(): void {
  if (!state || state.solved) return;
  if (!isQueensSolved(state.puzzle.size, state.puzzle.regions, state.board)) return;
  state.solved = true;
  activeHint = null;
  stopTimer();
  updateTimerDisplay();
  syncBoard();
  updateHistoryButtons();
  winStatsEl.textContent = `Completado en ${formatTime(getElapsedSeconds())} (${state.puzzle.size}×${state.puzzle.size}).`;
  winOverlayEl.classList.add('show');
}

function setCellValue(idx: number, nextVal: CellState, recordHistory: boolean = true): void {
  if (!state || state.solved) return;
  const cur = state.board[idx];
  if (cur === nextVal) return;

  const n = state.puzzle.size;
  const r = (idx / n) | 0;
  const c = idx - r * n;
  if (nextVal === 2 && autoXEnabled) {
    state.board = applyAutoX(n, state.puzzle.regions, state.board, r, c);
  } else {
    state.board[idx] = nextVal;
  }

  activeHint = null;
  if (recordHistory) pushHistory();
  syncBoard();
  checkWin();
}

function cycleCell(idx: number): void {
  if (!state || state.solved) return;
  const cur = state.board[idx];
  const next: CellState = cur === 0 ? 1 : cur === 1 ? 2 : 0;
  state.cursor = idx;
  setCellValue(idx, next, true);
}

function toggleXCell(idx: number): void {
  if (!state || state.solved) return;
  const cur = state.board[idx];
  const next: CellState = cur === 1 ? 0 : 1;
  state.cursor = idx;
  setCellValue(idx, next, true);
}

function showHint(): void {
  if (!state || state.solved) return;
  const hint = getQueensHint(state.puzzle, state.board);
  if (!hint) {
    showToast('No hay más pistas disponibles.');
    return;
  }
  activeHint = hint;
  state.cursor = hint.index;
  syncBoard();
  showToast(`Pista: ${hint.reason}`);
}

function toggleAutoX(): void {
  autoXEnabled = !autoXEnabled;
  autoXBtnEl.classList.toggle('active', autoXEnabled);
  autoXBtnEl.setAttribute('aria-pressed', String(autoXEnabled));
  showToast(autoXEnabled ? 'Auto-X activado.' : 'Auto-X desactivado.');
}

// Game Lifecycle
function startNewGame(diff: DifficultyKey, seedInput: string): void {
  cancelTimers();
  stopTimer();
  closeAllModals();
  activeHint = null;
  clearCheckpoints();

  const clean = seedInput.trim();
  const seedNum = clean.length > 0 ? parseSeed(clean) : randomSeed();
  const seedLabel = clean.length > 0 ? clean : `#${seedNum}`;
  const cfg = DIFFICULTIES[diff];

  startMenuEl.classList.add('hidden');
  gameAreaEl.classList.remove('hidden');
  seedLabelEl.textContent = seedLabel;
  diffTagEl.textContent = `${cfg.label.toUpperCase()} · ${cfg.sub}`;
  loadingVeilEl.classList.add('show');

  pendingGenTimeout = window.setTimeout(() => {
    pendingGenTimeout = null;
    const puzzle = generateQueensPuzzle(seedNum, diff);
    const empty = new Array<CellState>(puzzle.size * puzzle.size).fill(0);
    state = {
      seedNum,
      seedLabel,
      difficulty: diff,
      puzzle,
      board: empty,
      cursor: null,
      solved: false,
      startTime: Date.now(),
      elapsedBeforeLoad: 0,
      history: [empty.slice()],
      historyIndex: 0,
    };
    loadingVeilEl.classList.remove('show');
    buildBoardDom();
    updateHistoryButtons();
    startTimer();
  }, 20);
}

function restartCurrentGame(): void {
  if (!state) return;
  activeHint = null;
  const empty = new Array<CellState>(state.puzzle.size * state.puzzle.size).fill(0);
  state.board = empty;
  state.solved = false;
  state.elapsedBeforeLoad = 0;
  state.history = [empty.slice()];
  state.historyIndex = 0;
  closeAllModals();
  syncBoard();
  updateHistoryButtons();
  startTimer();
}

function exitToMenu(): void {
  cancelTimers();
  stopTimer();
  clearCheckpoints();
  activeHint = null;
  state = null;
  closeAllModals();
  gameAreaEl.classList.add('hidden');
  startMenuEl.classList.remove('hidden');
  updateCheckpointButtons();
}

// Checkpoints UI
function openCreateCheckpointModal(): void {
  if (!state || state.solved) return;
  const list = getCheckpoints();
  if (list.length >= 3) {
    showToast('Límite de checkpoints alcanzado (máx. 3).');
    return;
  }
  cpNameInputEl.value = `Checkpoint ${list.length + 1}`;
  createCpOverlayEl.classList.add('show');
  cpNameInputEl.focus();
}

function handleSaveCheckpoint(): void {
  if (!state || state.solved) return;
  const list = getCheckpoints();
  if (list.length >= 3) {
    createCpOverlayEl.classList.remove('show');
    return;
  }
  const now = new Date();
  const name = cpNameInputEl.value.trim() || `Partida ${now.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}`;
  list.push({
    id: Date.now() * 1000 + Math.floor(Math.random() * 1000),
    name,
    dateStr: now.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }),
    seedNum: state.seedNum,
    seedLabel: state.seedLabel,
    difficulty: state.difficulty,
    board: state.board.slice(),
    elapsedTime: getElapsedSeconds(),
  });
  saveCheckpoints(list);
  createCpOverlayEl.classList.remove('show');
  showToast('Checkpoint guardado.');
}

function renderCheckpointList(): void {
  const list = getCheckpoints();
  cpListEl.innerHTML = '';
  if (list.length === 0) {
    const empty = document.createElement('p');
    empty.textContent = 'No hay checkpoints guardados.';
    cpListEl.appendChild(empty);
    return;
  }
  for (const cp of list) {
    const card = document.createElement('div');
    card.className = 'checkpoint-card';

    const info = document.createElement('div');
    info.className = 'checkpoint-card-info';
    const nameEl = document.createElement('div');
    nameEl.className = 'checkpoint-card-name';
    nameEl.textContent = cp.name;
    const metaEl = document.createElement('div');
    metaEl.className = 'checkpoint-card-meta';
    metaEl.textContent = `${DIFFICULTIES[cp.difficulty].label} · ${formatTime(cp.elapsedTime)} · ${cp.dateStr}`;
    info.append(nameEl, metaEl);

    const actions = document.createElement('div');
    actions.className = 'checkpoint-card-actions';
    const loadBtn = document.createElement('button');
    loadBtn.type = 'button';
    loadBtn.className = 'btn primary';
    loadBtn.textContent = 'Cargar';
    loadBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      loadCpOverlayEl.classList.remove('show');
      if (state && !state.solved) {
        showConfirmModal('Cargar checkpoint', 'Se perderá el progreso actual no guardado.', () => performLoad(cp.id));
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
      showConfirmModal('Borrar checkpoint', 'Esta acción no se puede deshacer.', () => {
        saveCheckpoints(getCheckpoints().filter((x) => x.id !== cp.id));
        if (getCheckpoints().length === 0) loadCpOverlayEl.classList.remove('show');
        else renderCheckpointList();
        showToast('Checkpoint eliminado.');
      });
    });
    actions.append(loadBtn, delBtn);
    card.append(info, actions);
    cpListEl.appendChild(card);
  }
}

function performLoad(id: number): void {
  const cp = getCheckpoints().find((x) => x.id === id);
  if (!cp) return;
  cancelTimers();
  stopTimer();
  const puzzle = generateQueensPuzzle(cp.seedNum, cp.difficulty);
  state = {
    seedNum: cp.seedNum,
    seedLabel: cp.seedLabel,
    difficulty: cp.difficulty,
    puzzle,
    board: cp.board.slice(),
    cursor: null,
    solved: false,
    startTime: Date.now(),
    elapsedBeforeLoad: cp.elapsedTime,
    history: [cp.board.slice()],
    historyIndex: 0,
  };
  const cfg = DIFFICULTIES[cp.difficulty];
  seedLabelEl.textContent = cp.seedLabel;
  diffTagEl.textContent = `${cfg.label.toUpperCase()} · ${cfg.sub}`;
  closeAllModals();
  startMenuEl.classList.add('hidden');
  gameAreaEl.classList.remove('hidden');
  buildBoardDom();
  updateHistoryButtons();
  startTimer();
  showToast('Checkpoint cargado.');
}

// Difficulty buttons & events
function buildDifficultyButtons(): void {
  menuDiffGridEl.innerHTML = '';
  for (const key of DIFF_ORDER) {
    const cfg = DIFFICULTIES[key];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `diff-vertical-btn${selectedDifficulty === key ? ' active' : ''}`;
    btn.dataset.diff = key;
    const name = document.createElement('span');
    name.className = 'diff-name';
    name.textContent = cfg.label;
    const hint = document.createElement('span');
    hint.className = 'diff-hint';
    hint.textContent = cfg.sub;
    btn.append(name, hint);
    btn.addEventListener('click', () => {
      selectedDifficulty = key;
      menuDiffGridEl.querySelectorAll('.diff-vertical-btn').forEach((b) => {
        const active = (b as HTMLButtonElement).dataset.diff === key;
        b.classList.toggle('active', active);
        b.setAttribute('aria-pressed', String(active));
      });
    });
    menuDiffGridEl.appendChild(btn);
  }
}

function cellIndexFromEvent(e: PointerEvent): number | null {
  const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('.q-cell') as HTMLButtonElement | null;
  if (!el || el.dataset.idx === undefined) return null;
  const idx = parseInt(el.dataset.idx, 10);
  return Number.isNaN(idx) ? null : idx;
}

function handleBoardPointerDown(e: PointerEvent): void {
  if (!state || state.solved || isAnyOverlayOpen()) return;
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  const idx = cellIndexFromEvent(e);
  if (idx === null) return;
  e.preventDefault();

  const cur = state.board[idx];
  const targetVal: 0 | 1 = cur === 1 ? 0 : 1;
  dragPaintMode = { pointerId: e.pointerId, startIdx: idx, painting: false, targetVal, dirty: false };
}

function handleBoardPointerMove(e: PointerEvent): void {
  if (!dragPaintMode || e.pointerId !== dragPaintMode.pointerId || !state || state.solved) return;
  const idx = cellIndexFromEvent(e);
  if (idx === null) return;
  if (!dragPaintMode.painting) {
    if (idx === dragPaintMode.startIdx) return;
    dragPaintMode.painting = true;
    const startVal = state.board[dragPaintMode.startIdx];
    if (startVal !== 2 && startVal !== dragPaintMode.targetVal) {
      state.board[dragPaintMode.startIdx] = dragPaintMode.targetVal;
      dragPaintMode.dirty = true;
    }
  }
  const cur = state.board[idx];
  if (cur !== 2 && cur !== dragPaintMode.targetVal) {
    state.board[idx] = dragPaintMode.targetVal;
    dragPaintMode.dirty = true;
    activeHint = null;
    syncBoard();
  }
}

function handleBoardPointerUp(e: PointerEvent): void {
  if (!dragPaintMode || e.pointerId !== dragPaintMode.pointerId) return;
  const ctx = dragPaintMode;
  dragPaintMode = null;
  if (!state || state.solved) return;
  if (!ctx.painting) {
    cycleCell(ctx.startIdx);
  } else if (ctx.dirty) {
    pushHistory();
    syncBoard();
  }
}

function handleKeyDown(e: KeyboardEvent): void {
  if (e.key === 'Escape') {
    if (confirmOverlayEl.classList.contains('show')) hideConfirmModal();
    else if (createCpOverlayEl.classList.contains('show')) createCpOverlayEl.classList.remove('show');
    else if (loadCpOverlayEl.classList.contains('show')) loadCpOverlayEl.classList.remove('show');
    else if (helpModalEl.classList.contains('show')) helpModalEl.classList.remove('show');
    return;
  }
  if (isAnyOverlayOpen()) return;
  const target = e.target as HTMLElement | null;
  if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
  if (!state || state.solved || gameAreaEl.classList.contains('hidden')) return;

  const lower = e.key.toLowerCase();
  if (e.ctrlKey || e.metaKey) {
    if (lower === 'z' && !e.shiftKey) { e.preventDefault(); undoMove(); }
    else if ((lower === 'z' && e.shiftKey) || lower === 'y') { e.preventDefault(); redoMove(); }
    return;
  }

  const n = state.puzzle.size;
  if (lower === 'h') { e.preventDefault(); showHint(); return; }
  if (lower === 'a') { e.preventDefault(); toggleAutoX(); return; }

  let dr = 0;
  let dc = 0;
  if (e.key === 'ArrowUp' || lower === 'w') dr = -1;
  else if (e.key === 'ArrowDown' || lower === 's') dr = 1;
  else if (e.key === 'ArrowLeft') dc = -1;
  else if (e.key === 'ArrowRight' || lower === 'd') dc = 1;

  if (dr !== 0 || dc !== 0) {
    e.preventDefault();
    const cur = state.cursor ?? 0;
    const r = (((cur / n) | 0) + dr + n) % n;
    const c = ((cur % n) + dc + n) % n;
    state.cursor = r * n + c;
    syncBoard();
    return;
  }
  if (state.cursor === null) return;
  if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); cycleCell(state.cursor); }
  else if (lower === 'x') { e.preventDefault(); toggleXCell(state.cursor); }
  else if (lower === 'c') {
    e.preventDefault();
    const next: CellState = state.board[state.cursor] === 2 ? 0 : 2;
    setCellValue(state.cursor, next, true);
  }
}

function init(): void {
  createHeader({ showBackButton: true, title: 'Coronas' });
  buildDifficultyButtons();

  startGameBtnEl.addEventListener('click', () => startNewGame(selectedDifficulty, menuSeedInputEl.value));
  menuSeedInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') startNewGame(selectedDifficulty, menuSeedInputEl.value);
  });
  menuHelpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpCloseBtnEl.addEventListener('click', () => helpModalEl.classList.remove('show'));

  autoXBtnEl.addEventListener('click', toggleAutoX);
  undoBtnEl.addEventListener('click', undoMove);
  redoBtnEl.addEventListener('click', redoMove);
  hintBtnEl.addEventListener('click', showHint);
  createCpBtnEl.addEventListener('click', openCreateCheckpointModal);
  loadCpBtnEl.addEventListener('click', () => {
    if (getCheckpoints().length === 0) return;
    renderCheckpointList();
    loadCpOverlayEl.classList.add('show');
  });
  cancelCpBtnEl.addEventListener('click', () => createCpOverlayEl.classList.remove('show'));
  saveCpBtnEl.addEventListener('click', handleSaveCheckpoint);
  cpNameInputEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') handleSaveCheckpoint(); });
  closeCpBtnEl.addEventListener('click', () => loadCpOverlayEl.classList.remove('show'));

  confirmCancelBtnEl.addEventListener('click', hideConfirmModal);
  confirmOkBtnEl.addEventListener('click', () => {
    const cb = confirmCallback;
    hideConfirmModal();
    if (cb) cb();
  });

  restartBtnEl.addEventListener('click', () => {
    if (!state || state.solved) return;
    showConfirmModal('Reiniciar partida', 'Se limpiará el tablero actual.', restartCurrentGame);
  });
  exitBtnEl.addEventListener('click', () => {
    if (state && !state.solved) {
      showConfirmModal('Salir al menú', 'Se perderá la partida actual y sus checkpoints.', exitToMenu);
    } else exitToMenu();
  });
  winRestartBtnEl.addEventListener('click', restartCurrentGame);
  winReplayBtnEl.addEventListener('click', () => startNewGame(state ? state.difficulty : selectedDifficulty, ''));
  winHomeBtnEl.addEventListener('click', exitToMenu);

  bindModalDismiss(helpModalEl, () => helpModalEl.classList.remove('show'));
  bindModalDismiss(createCpOverlayEl, () => createCpOverlayEl.classList.remove('show'));
  bindModalDismiss(loadCpOverlayEl, () => loadCpOverlayEl.classList.remove('show'));
  bindModalDismiss(confirmOverlayEl, hideConfirmModal);

  boardEl.addEventListener('pointerdown', handleBoardPointerDown);
  window.addEventListener('pointermove', handleBoardPointerMove);
  window.addEventListener('pointerup', handleBoardPointerUp);
  window.addEventListener('pointercancel', handleBoardPointerUp);
  boardEl.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (!state || state.solved || isAnyOverlayOpen()) return;
    const cell = (e.target as Element | null)?.closest('.q-cell') as HTMLButtonElement | null;
    if (!cell || cell.dataset.idx === undefined) return;
    const idx = parseInt(cell.dataset.idx, 10);
    if (!Number.isNaN(idx)) toggleXCell(idx);
  });

  document.addEventListener('keydown', handleKeyDown);
  updateCheckpointButtons();
}

document.addEventListener('DOMContentLoaded', init);
