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
  BinVal,
  BinaryHint,
  BinaryPuzzle,
  DIFFICULTIES,
  DIFF_ORDER,
  DifficultyKey,
  findBinaryConflicts,
  generateBinaryPuzzle,
  getBinaryHint,
  isBinarySolved,
} from './core';
import { parseSeed, randomSeed } from './rng';

interface GameState {
  seedNum: number;
  seedLabel: string;
  difficulty: DifficultyKey;
  puzzle: BinaryPuzzle;
  grid: BinVal[];
  cursor: number | null;
  solved: boolean;
  startTime: number;
  elapsedBeforeLoad: number;
  history: BinVal[][];
  historyIndex: number;
}

interface Checkpoint {
  id: number;
  name: string;
  dateStr: string;
  seedNum: number;
  seedLabel: string;
  difficulty: DifficultyKey;
  grid: BinVal[];
  elapsedTime: number;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const STORAGE_KEY = 'sourceplay-binary-checkpoints';
const MAX_HISTORY = 150;

let state: GameState | null = null;
let selectedDifficulty: DifficultyKey = 'medio';
let timerInterval: number | null = null;
let pendingGenTimeout: number | null = null;
let confirmCallback: (() => void) | null = null;
let activeHint: BinaryHint | null = null;
let cellEls: HTMLButtonElement[] = [];
let rowCounterEls: HTMLDivElement[] = [];
let colCounterEls: HTMLDivElement[] = [];

// DOM refs
const startMenuEl = document.getElementById('startMenu') as HTMLDivElement;
const gameAreaEl = document.getElementById('gameArea') as HTMLDivElement;
const menuDiffGridEl = document.getElementById('menuDiffGrid') as HTMLDivElement;
const menuSeedInputEl = document.getElementById('menuSeedInput') as HTMLInputElement;
const startGameBtnEl = document.getElementById('startGameBtn') as HTMLButtonElement;
const menuHelpBtnEl = document.getElementById('menuHelpBtn') as HTMLButtonElement;

const seedLabelEl = document.getElementById('seedLabel') as HTMLElement;
const diffTagEl = document.getElementById('diffTag') as HTMLElement;
const boardEl = document.getElementById('board') as HTMLDivElement;
const loadingVeilEl = document.getElementById('loadingVeil') as HTMLDivElement;
const progressLabelEl = document.getElementById('progressLabel') as HTMLElement;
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

function makeTokenSvg(val: 0 | 1): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'bin-token');
  svg.setAttribute('aria-hidden', 'true');
  if (val === 0) {
    const outer = document.createElementNS(SVG_NS, 'circle');
    outer.setAttribute('cx', '12'); outer.setAttribute('cy', '12'); outer.setAttribute('r', '9.2');
    outer.setAttribute('fill', 'var(--bin-amber)');
    outer.setAttribute('stroke', 'var(--bin-amber-border)');
    outer.setAttribute('stroke-width', '2');
    const inner = document.createElementNS(SVG_NS, 'circle');
    inner.setAttribute('cx', '12'); inner.setAttribute('cy', '12'); inner.setAttribute('r', '3.6');
    inner.setAttribute('fill', 'none');
    inner.setAttribute('stroke', 'var(--bin-amber-glyph)');
    inner.setAttribute('stroke-width', '2');
    svg.append(outer, inner);
  } else {
    const outer = document.createElementNS(SVG_NS, 'polygon');
    outer.setAttribute('points', '12,2.5 21.5,12 12,21.5 2.5,12');
    outer.setAttribute('fill', 'var(--bin-teal)');
    outer.setAttribute('stroke', 'var(--bin-teal-border)');
    outer.setAttribute('stroke-width', '2');
    outer.setAttribute('stroke-linejoin', 'round');
    const inner = document.createElementNS(SVG_NS, 'polygon');
    inner.setAttribute('points', '12,7.8 16.2,12 12,16.2 7.8,12');
    inner.setAttribute('fill', 'var(--bin-teal-glyph)');
    svg.append(outer, inner);
  }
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
  if (!Array.isArray(c.grid) || c.grid.length !== n * n) return false;
  if (!c.grid.every((x) => x === -1 || x === 0 || x === 1)) return false;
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
  state.history.push(state.grid.slice());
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
  state.grid = state.history[state.historyIndex].slice();
  activeHint = null;
  syncBoard();
  updateHistoryButtons();
}

function redoMove(): void {
  if (!state || state.solved || state.historyIndex >= state.history.length - 1) return;
  state.historyIndex++;
  state.grid = state.history[state.historyIndex].slice();
  activeHint = null;
  syncBoard();
  updateHistoryButtons();
}

function buildBoardDom(): void {
  if (!state) return;
  const { size: n, givens } = state.puzzle;
  boardEl.style.setProperty('--bin-size', String(n));
  boardEl.innerHTML = '';
  cellEls = [];
  rowCounterEls = [];
  colCounterEls = [];

  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const idx = r * n + c;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `bin-cell${givens[idx] !== -1 ? ' given' : ''}`;
      btn.dataset.idx = String(idx);
      btn.setAttribute('role', 'gridcell');
      btn.setAttribute('aria-label', `Fila ${r + 1}, columna ${c + 1}`);
      boardEl.appendChild(btn);
      cellEls.push(btn);
    }
    const rc = document.createElement('div');
    rc.className = 'bin-counter';
    boardEl.appendChild(rc);
    rowCounterEls.push(rc);
  }

  for (let c = 0; c < n; c++) {
    const cc = document.createElement('div');
    cc.className = 'bin-counter';
    boardEl.appendChild(cc);
    colCounterEls.push(cc);
  }

  const corner = document.createElement('div');
  boardEl.appendChild(corner);
  syncBoard();
}

function syncBoard(): void {
  if (!state) return;
  const { size: n, givens } = state.puzzle;
  const half = n >> 1;
  const conf = findBinaryConflicts(n, state.grid);
  let filled = 0;

  for (let i = 0; i < n * n; i++) {
    const el = cellEls[i];
    const v = state.grid[i];
    if (v !== -1) filled++;
    if (el.dataset.val !== String(v)) {
      el.innerHTML = '';
      if (v === 0 || v === 1) el.appendChild(makeTokenSvg(v));
      if (givens[i] !== -1) {
        const dot = document.createElement('span');
        dot.className = 'bin-given-dot';
        el.appendChild(dot);
      }
      el.dataset.val = String(v);
    }
    el.classList.toggle('conflict', conf.cells.has(i));
    el.classList.toggle('cursor', state.cursor === i && !state.solved);
    el.classList.toggle('hinted', activeHint !== null && activeHint.index === i);
  }

  for (let r = 0; r < n; r++) {
    let c0 = 0;
    let c1 = 0;
    for (let c = 0; c < n; c++) {
      const v = state.grid[r * n + c];
      if (v === 0) c0++;
      else if (v === 1) c1++;
    }
    const rc = rowCounterEls[r];
    rc.textContent = `${c0}/${c1}`;
    rc.classList.toggle('balanced', c0 === half && c1 === half && !conf.badRows.has(r));
    rc.classList.toggle('bad', conf.badRows.has(r));
  }

  for (let c = 0; c < n; c++) {
    let c0 = 0;
    let c1 = 0;
    for (let r = 0; r < n; r++) {
      const v = state.grid[r * n + c];
      if (v === 0) c0++;
      else if (v === 1) c1++;
    }
    const cc = colCounterEls[c];
    cc.textContent = `${c0}/${c1}`;
    cc.classList.toggle('balanced', c0 === half && c1 === half && !conf.badCols.has(c));
    cc.classList.toggle('bad', conf.badCols.has(c));
  }

  progressLabelEl.textContent = `Casillas: ${filled}/${n * n}`;
  hintBtnEl.disabled = state.solved;
  restartBtnEl.disabled = state.solved;
  updateCheckpointButtons();
}

function checkWin(): void {
  if (!state || state.solved) return;
  if (!isBinarySolved(state.puzzle.size, state.grid)) return;
  state.solved = true;
  activeHint = null;
  stopTimer();
  updateTimerDisplay();
  syncBoard();
  updateHistoryButtons();
  winStatsEl.textContent = `Completado en ${formatTime(getElapsedSeconds())} (${state.puzzle.size}×${state.puzzle.size}).`;
  winOverlayEl.classList.add('show');
}

function setCell(idx: number, val: BinVal): void {
  if (!state || state.solved || state.puzzle.givens[idx] !== -1) return;
  if (state.grid[idx] === val) return;
  state.grid[idx] = val;
  state.cursor = idx;
  activeHint = null;
  pushHistory();
  syncBoard();
  checkWin();
}

function cycleCell(idx: number, reverse: boolean = false): void {
  if (!state || state.solved || state.puzzle.givens[idx] !== -1) return;
  const cur = state.grid[idx];
  const next: BinVal = reverse
    ? cur === -1 ? 1 : cur === 1 ? 0 : -1
    : cur === -1 ? 0 : cur === 0 ? 1 : -1;
  setCell(idx, next);
}

function showHint(): void {
  if (!state || state.solved) return;
  const hint = getBinaryHint(state.puzzle, state.grid);
  if (!hint) {
    showToast('No hay pistas disponibles.');
    return;
  }
  activeHint = hint;
  state.cursor = hint.index;
  syncBoard();
  const tokenName = hint.value === 0 ? 'ámbar (círculo)' : 'azulado (rombo)';
  showToast(`Pista (${tokenName}): ${hint.reason}`);
}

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
    const puzzle = generateBinaryPuzzle(seedNum, diff);
    state = {
      seedNum,
      seedLabel,
      difficulty: diff,
      puzzle,
      grid: puzzle.givens.slice(),
      cursor: null,
      solved: false,
      startTime: Date.now(),
      elapsedBeforeLoad: 0,
      history: [puzzle.givens.slice()],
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
  state.grid = state.puzzle.givens.slice();
  state.solved = false;
  state.elapsedBeforeLoad = 0;
  state.history = [state.puzzle.givens.slice()];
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
  if (list.length >= 3) { createCpOverlayEl.classList.remove('show'); return; }
  const now = new Date();
  const name = cpNameInputEl.value.trim() || `Partida ${now.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}`;
  list.push({
    id: Date.now() * 1000 + Math.floor(Math.random() * 1000),
    name,
    dateStr: now.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }),
    seedNum: state.seedNum,
    seedLabel: state.seedLabel,
    difficulty: state.difficulty,
    grid: state.grid.slice(),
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
    loadBtn.type = 'button'; loadBtn.className = 'btn primary'; loadBtn.textContent = 'Cargar';
    loadBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      loadCpOverlayEl.classList.remove('show');
      if (state && !state.solved) {
        showConfirmModal('Cargar checkpoint', 'Se perderá el progreso actual no guardado.', () => performLoad(cp.id));
      } else performLoad(cp.id);
    });
    const delBtn = document.createElement('button');
    delBtn.type = 'button'; delBtn.className = 'btn ghost';
    delBtn.style.borderColor = 'var(--danger)'; delBtn.style.color = 'var(--danger)';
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
  cancelTimers(); stopTimer();
  const puzzle = generateBinaryPuzzle(cp.seedNum, cp.difficulty);
  state = {
    seedNum: cp.seedNum,
    seedLabel: cp.seedLabel,
    difficulty: cp.difficulty,
    puzzle,
    grid: cp.grid.slice(),
    cursor: null,
    solved: false,
    startTime: Date.now(),
    elapsedBeforeLoad: cp.elapsedTime,
    history: [cp.grid.slice()],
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

function buildDifficultyButtons(): void {
  menuDiffGridEl.innerHTML = '';
  for (const key of DIFF_ORDER) {
    const cfg = DIFFICULTIES[key];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `diff-vertical-btn${selectedDifficulty === key ? ' active' : ''}`;
    btn.dataset.diff = key;
    const name = document.createElement('span'); name.className = 'diff-name'; name.textContent = cfg.label;
    const hint = document.createElement('span'); hint.className = 'diff-hint'; hint.textContent = cfg.sub;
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

function init(): void {
  createHeader({ showBackButton: true, title: 'Binario' });
  buildDifficultyButtons();

  startGameBtnEl.addEventListener('click', () => startNewGame(selectedDifficulty, menuSeedInputEl.value));
  menuSeedInputEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') startNewGame(selectedDifficulty, menuSeedInputEl.value); });
  menuHelpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpCloseBtnEl.addEventListener('click', () => helpModalEl.classList.remove('show'));

  undoBtnEl.addEventListener('click', undoMove);
  redoBtnEl.addEventListener('click', redoMove);
  hintBtnEl.addEventListener('click', showHint);
  createCpBtnEl.addEventListener('click', openCreateCheckpointModal);
  loadCpBtnEl.addEventListener('click', () => {
    if (getCheckpoints().length === 0) return;
    renderCheckpointList(); loadCpOverlayEl.classList.add('show');
  });
  cancelCpBtnEl.addEventListener('click', () => createCpOverlayEl.classList.remove('show'));
  saveCpBtnEl.addEventListener('click', handleSaveCheckpoint);
  cpNameInputEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') handleSaveCheckpoint(); });
  closeCpBtnEl.addEventListener('click', () => loadCpOverlayEl.classList.remove('show'));

  confirmCancelBtnEl.addEventListener('click', hideConfirmModal);
  confirmOkBtnEl.addEventListener('click', () => { const cb = confirmCallback; hideConfirmModal(); if (cb) cb(); });

  restartBtnEl.addEventListener('click', () => {
    if (!state || state.solved) return;
    showConfirmModal('Reiniciar partida', 'Se restablecerá el tablero a las pistas iniciales.', restartCurrentGame);
  });
  exitBtnEl.addEventListener('click', () => {
    if (state && !state.solved) showConfirmModal('Salir al menú', 'Se perderá la partida actual y sus checkpoints.', exitToMenu);
    else exitToMenu();
  });
  winRestartBtnEl.addEventListener('click', restartCurrentGame);
  winReplayBtnEl.addEventListener('click', () => startNewGame(state ? state.difficulty : selectedDifficulty, ''));
  winHomeBtnEl.addEventListener('click', exitToMenu);

  bindModalDismiss(helpModalEl, () => helpModalEl.classList.remove('show'));
  bindModalDismiss(createCpOverlayEl, () => createCpOverlayEl.classList.remove('show'));
  bindModalDismiss(loadCpOverlayEl, () => loadCpOverlayEl.classList.remove('show'));
  bindModalDismiss(confirmOverlayEl, hideConfirmModal);

  boardEl.addEventListener('click', (e) => {
    if (!state || state.solved || isAnyOverlayOpen()) return;
    const cell = (e.target as Element | null)?.closest('.bin-cell') as HTMLButtonElement | null;
    if (!cell || cell.dataset.idx === undefined) return;
    const idx = parseInt(cell.dataset.idx, 10);
    if (!Number.isNaN(idx)) cycleCell(idx, false);
  });
  boardEl.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (!state || state.solved || isAnyOverlayOpen()) return;
    const cell = (e.target as Element | null)?.closest('.bin-cell') as HTMLButtonElement | null;
    if (!cell || cell.dataset.idx === undefined) return;
    const idx = parseInt(cell.dataset.idx, 10);
    if (!Number.isNaN(idx)) cycleCell(idx, true);
  });

  document.addEventListener('keydown', (e) => {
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
    if (lower === 'h') { e.preventDefault(); showHint(); return; }

    const n = state.puzzle.size;
    let dr = 0; let dc = 0;
    if (e.key === 'ArrowUp' || lower === 'w') dr = -1;
    else if (e.key === 'ArrowDown' || lower === 's') dr = 1;
    else if (e.key === 'ArrowLeft' || lower === 'a') dc = -1;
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
    if (e.key === '1') { e.preventDefault(); setCell(state.cursor, 0); }
    else if (e.key === '2') { e.preventDefault(); setCell(state.cursor, 1); }
    else if (e.key === 'Backspace' || e.key === 'Delete') { e.preventDefault(); setCell(state.cursor, -1); }
    else if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); cycleCell(state.cursor, false); }
  });
}

document.addEventListener('DOMContentLoaded', init);
