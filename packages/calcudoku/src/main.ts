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
  CalcudokuHint,
  CalcudokuPuzzle,
  DIFFICULTIES,
  DIFF_ORDER,
  DifficultyKey,
  evaluateCalcudoku,
  formatCageClue,
  generateCalcudokuPuzzle,
  getCalcudokuHint,
} from './core';
import { parseSeed, randomSeed } from './rng';

const CHECKPOINTS_KEY = 'sourceplay-calcudoku-checkpoints-v1';
const MAX_HISTORY = 200;
const SVG_NS = 'http://www.w3.org/2000/svg';

interface BoardSnapshot {
  board: number[];
  notes: number[];
}

interface Checkpoint {
  id: number;
  name: string;
  dateStr: string;
  seedNum: number;
  seedLabel: string;
  difficulty: DifficultyKey;
  board: number[];
  notes: number[];
  elapsedTime: number;
}

interface GameState {
  seedNum: number;
  seedLabel: string;
  difficulty: DifficultyKey;
  puzzle: CalcudokuPuzzle;
  board: number[];
  notes: number[]; // bitmask per cell: bit d set => note d active
  cursor: number | null;
  solved: boolean;
  startTime: number;
  elapsedBeforeLoad: number;
  history: BoardSnapshot[];
  historyIndex: number;
}

let selectedDifficulty: DifficultyKey = 'medio';
let notesMode = false;
let state: GameState | null = null;
let activeHint: CalcudokuHint | null = null;
let timerInterval: number | null = null;
let pendingGenTimeout: number | null = null;
let confirmAction: (() => void) | null = null;
let cellEls: HTMLButtonElement[] = [];
let valueEls: HTMLSpanElement[] = [];
let noteSpanEls: HTMLSpanElement[][] = [];
let numpadKeyEls: HTMLButtonElement[] = [];

function getEl<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

const startMenuEl = getEl<HTMLDivElement>('startMenu');
const gameAreaEl = getEl<HTMLDivElement>('gameArea');
const menuDiffGridEl = getEl<HTMLDivElement>('menuDiffGrid');
const menuSeedInputEl = getEl<HTMLInputElement>('menuSeedInput');
const startGameBtnEl = getEl<HTMLButtonElement>('startGameBtn');
const menuHelpBtnEl = getEl<HTMLButtonElement>('menuHelpBtn');
const seedLabelEl = getEl<HTMLElement>('seedLabel');
const filledBadgeEl = getEl<HTMLElement>('filledBadge');
const diffTagEl = getEl<HTMLElement>('diffTag');
const boardEl = getEl<HTMLDivElement>('board');
const loadingVeilEl = getEl<HTMLDivElement>('loadingVeil');
const notesToggleBtnEl = getEl<HTMLButtonElement>('notesToggleBtn');
const eraseBtnEl = getEl<HTMLButtonElement>('eraseBtn');
const numpadEl = getEl<HTMLDivElement>('numpad');
const undoBtnEl = getEl<HTMLButtonElement>('undoBtn');
const redoBtnEl = getEl<HTMLButtonElement>('redoBtn');
const createCpBtnEl = getEl<HTMLButtonElement>('createCheckpointBtn');
const loadCpBtnEl = getEl<HTMLButtonElement>('gameLoadCheckpointBtn');
const hintBtnEl = getEl<HTMLButtonElement>('hintBtn');
const helpBtnEl = getEl<HTMLButtonElement>('helpBtn');
const restartBtnEl = getEl<HTMLButtonElement>('restartGameBtn');
const exitBtnEl = getEl<HTMLButtonElement>('exitToMenuBtn');
const cagesLabelEl = getEl<HTMLElement>('cagesLabel');
const timerEl = getEl<HTMLElement>('timer');
const toastEl = getEl<HTMLDivElement>('toast');
const helpModalEl = getEl<HTMLDivElement>('helpModal');
const helpCloseBtnEl = getEl<HTMLButtonElement>('helpCloseBtn');
const createCpOverlayEl = getEl<HTMLDivElement>('createCheckpointOverlay');
const cpNameInputEl = getEl<HTMLInputElement>('checkpointNameInput');
const cancelCreateCpBtnEl = getEl<HTMLButtonElement>('cancelCreateCheckpointBtn');
const saveCpBtnEl = getEl<HTMLButtonElement>('saveCheckpointBtn');
const loadCpOverlayEl = getEl<HTMLDivElement>('loadCheckpointOverlay');
const cpListEl = getEl<HTMLDivElement>('checkpointList');
const closeLoadCpBtnEl = getEl<HTMLButtonElement>('closeLoadCheckpointBtn');
const confirmOverlayEl = getEl<HTMLDivElement>('confirmOverlay');
const confirmTitleEl = getEl<HTMLElement>('confirmTitle');
const confirmDescEl = getEl<HTMLElement>('confirmDesc');
const confirmCancelBtnEl = getEl<HTMLButtonElement>('confirmCancelBtn');
const confirmOkBtnEl = getEl<HTMLButtonElement>('confirmOkBtn');
const winOverlayEl = getEl<HTMLDivElement>('winOverlay');
const winStatsEl = getEl<HTMLElement>('winStats');
const winRestartBtnEl = getEl<HTMLButtonElement>('winRestartBtn');
const winReplayBtnEl = getEl<HTMLButtonElement>('winReplayBtn');
const winHomeBtnEl = getEl<HTMLButtonElement>('winHomeBtn');

const showToast = createToast(toastEl, 2600);

function isNumberArray(v: unknown): v is number[] {
  return Array.isArray(v) && v.every((x) => typeof x === 'number' && Number.isFinite(x));
}

function isCheckpointList(v: unknown): v is Checkpoint[] {
  if (!Array.isArray(v)) return false;
  return v.every((item) => {
    if (typeof item !== 'object' || item === null) return false;
    const cp = item as Checkpoint;
    if (
      typeof cp.id !== 'number' ||
      typeof cp.name !== 'string' ||
      typeof cp.dateStr !== 'string' ||
      typeof cp.seedNum !== 'number' ||
      typeof cp.seedLabel !== 'string' ||
      typeof cp.elapsedTime !== 'number' ||
      typeof cp.difficulty !== 'string' ||
      !(cp.difficulty in DIFFICULTIES)
    ) {
      return false;
    }
    const expected = DIFFICULTIES[cp.difficulty].size ** 2;
    return isNumberArray(cp.board) && cp.board.length === expected && isNumberArray(cp.notes) && cp.notes.length === expected;
  });
}

function getCheckpoints(): Checkpoint[] {
  return safeGetStorage<Checkpoint[]>(CHECKPOINTS_KEY, isCheckpointList, []);
}

function saveCheckpoints(list: Checkpoint[]): void {
  safeSetStorage(CHECKPOINTS_KEY, list);
  updateCheckpointButtons();
}

function clearCheckpoints(): void {
  safeRemoveStorage(CHECKPOINTS_KEY);
  updateCheckpointButtons();
}

function updateCheckpointButtons(): void {
  loadCpBtnEl.disabled = getCheckpoints().length === 0;
}

function getElapsedSeconds(): number {
  if (!state) return 0;
  return state.elapsedBeforeLoad + (Date.now() - state.startTime) / 1000;
}

function startTimer(): void {
  stopTimer();
  if (!state) return;
  state.startTime = Date.now();
  timerEl.textContent = formatTime(getElapsedSeconds());
  timerInterval = window.setInterval(() => {
    if (!state || state.solved) {
      stopTimer();
      return;
    }
    timerEl.textContent = formatTime(getElapsedSeconds());
  }, 250);
}

function stopTimer(): void {
  if (timerInterval !== null) {
    clearInterval(timerInterval);
    timerInterval = null;
  }
}

function setNotesMode(on: boolean): void {
  notesMode = on;
  notesToggleBtnEl.classList.toggle('active', on);
  notesToggleBtnEl.setAttribute('aria-pressed', String(on));
  for (const btn of numpadKeyEls) {
    btn.classList.toggle('notes-mode', on);
  }
}

function makeSnapshot(s: GameState): BoardSnapshot {
  return { board: s.board.slice(), notes: s.notes.slice() };
}

function pushHistory(): void {
  if (!state) return;
  if (state.historyIndex < state.history.length - 1) {
    state.history = state.history.slice(0, state.historyIndex + 1);
  }
  state.history.push(makeSnapshot(state));
  if (state.history.length > MAX_HISTORY) {
    state.history.shift();
  } else {
    state.historyIndex++;
  }
  updateHistoryButtons();
}

function updateHistoryButtons(): void {
  undoBtnEl.disabled = !state || state.solved || state.historyIndex <= 0;
  redoBtnEl.disabled = !state || state.solved || state.historyIndex >= state.history.length - 1;
}

function undoMove(): void {
  if (!state || state.solved || state.historyIndex <= 0) return;
  state.historyIndex--;
  const snap = state.history[state.historyIndex];
  state.board = snap.board.slice();
  state.notes = snap.notes.slice();
  activeHint = null;
  syncBoard();
  updateHistoryButtons();
}

function redoMove(): void {
  if (!state || state.solved || state.historyIndex >= state.history.length - 1) return;
  state.historyIndex++;
  const snap = state.history[state.historyIndex];
  state.board = snap.board.slice();
  state.notes = snap.notes.slice();
  activeHint = null;
  syncBoard();
  updateHistoryButtons();
}

function buildCageWallsSvg(puzzle: CalcudokuPuzzle): SVGSVGElement {
  const n = puzzle.size;
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${n} ${n}`);
  svg.setAttribute('class', 'calc-walls-svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('preserveAspectRatio', 'none');

  const addLine = (x1: number, y1: number, x2: number, y2: number): void => {
    const line = document.createElementNS(SVG_NS, 'line');
    line.setAttribute('x1', String(x1));
    line.setAttribute('y1', String(y1));
    line.setAttribute('x2', String(x2));
    line.setAttribute('y2', String(y2));
    svg.appendChild(line);
  };

  // Internal horizontal borders between rows r-1 and r
  for (let r = 1; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (puzzle.cellToCage[(r - 1) * n + c] !== puzzle.cellToCage[r * n + c]) {
        addLine(c, r, c + 1, r);
      }
    }
  }
  // Internal vertical borders between cols c-1 and c
  for (let c = 1; c < n; c++) {
    for (let r = 0; r < n; r++) {
      if (puzzle.cellToCage[r * n + c - 1] !== puzzle.cellToCage[r * n + c]) {
        addLine(c, r, c, r + 1);
      }
    }
  }
  return svg;
}

function buildNumpadDom(size: number): void {
  numpadEl.style.setProperty('--calc-size', String(size));
  numpadEl.innerHTML = '';
  numpadKeyEls = [];
  for (let d = 1; d <= size; d++) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `calc-key${notesMode ? ' notes-mode' : ''}`;
    btn.dataset.digit = String(d);
    btn.textContent = String(d);
    btn.setAttribute('aria-label', `Número ${d}`);
    btn.addEventListener('click', () => enterDigit(d));
    numpadEl.appendChild(btn);
    numpadKeyEls.push(btn);
  }
}

function buildBoardDom(): void {
  if (!state) return;
  const { puzzle } = state;
  const n = puzzle.size;
  const noteCols = n <= 4 ? 2 : n <= 6 ? 3 : 4;

  boardEl.style.setProperty('--calc-size', String(n));
  boardEl.style.setProperty('--calc-note-cols', String(noteCols));
  boardEl.innerHTML = '';
  cellEls = [];
  valueEls = [];
  noteSpanEls = [];

  for (let i = 0; i < n * n; i++) {
    const r = Math.floor(i / n);
    const c = i % n;
    const cageId = puzzle.cellToCage[i];
    const cage = puzzle.cages[cageId];
    const isClueCell = cage.cells[0] === i;
    const isSingle = cage.op === '=';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `calc-cell tint-${cage.color}${isSingle ? ' single-cage' : ''}`;
    btn.dataset.idx = String(i);
    btn.dataset.row = String(r);
    btn.dataset.col = String(c);
    btn.setAttribute('role', 'gridcell');
    const clueText = formatCageClue(cage);
    btn.setAttribute(
      'aria-label',
      `Fila ${r + 1}, columna ${c + 1}, jaula ${clueText}`
    );

    if (isClueCell) {
      const clueEl = document.createElement('span');
      clueEl.className = 'calc-clue';
      clueEl.textContent = clueText;
      btn.appendChild(clueEl);
    }

    const valEl = document.createElement('span');
    valEl.className = 'calc-value';
    btn.appendChild(valEl);

    const notesWrap = document.createElement('span');
    notesWrap.className = 'calc-notes';
    notesWrap.setAttribute('aria-hidden', 'true');
    const spans: HTMLSpanElement[] = [];
    for (let d = 1; d <= n; d++) {
      const sp = document.createElement('span');
      sp.textContent = String(d);
      notesWrap.appendChild(sp);
      spans.push(sp);
    }
    btn.appendChild(notesWrap);

    boardEl.appendChild(btn);
    cellEls.push(btn);
    valueEls.push(valEl);
    noteSpanEls.push(spans);
  }

  boardEl.appendChild(buildCageWallsSvg(puzzle));
  buildNumpadDom(n);
  syncBoard();
}

function syncBoard(): void {
  if (!state) return;
  const { puzzle, board, notes, cursor } = state;
  const n = puzzle.size;
  const ev = evaluateCalcudoku(puzzle, board);

  const selRow = cursor !== null ? Math.floor(cursor / n) : -1;
  const selCol = cursor !== null ? cursor % n : -1;
  const selVal = cursor !== null ? board[cursor] : 0;

  for (let i = 0; i < cellEls.length; i++) {
    const el = cellEls[i];
    const r = Math.floor(i / n);
    const c = i % n;
    const val = board[i];
    const noteMask = notes[i];
    const cageId = puzzle.cellToCage[i];
    const cStatus = ev.cageStatus[cageId];
    const isSelected = cursor === i;
    const isPeer = !isSelected && cursor !== null && (r === selRow || c === selCol);
    const isSame = !isSelected && selVal !== 0 && val === selVal;
    const isHint = activeHint !== null && activeHint.index === i;

    const valEl = valueEls[i];
    const nextText = val === 0 ? '' : String(val);
    if (valEl.textContent !== nextText) {
      valEl.textContent = nextText;
    }

    const spans = noteSpanEls[i];
    for (let d = 1; d <= n; d++) {
      const on = val === 0 && (noteMask & (1 << d)) !== 0;
      spans[d - 1].classList.toggle('on', on);
    }

    el.classList.toggle('selected', isSelected);
    el.classList.toggle('peer', isPeer);
    el.classList.toggle('same', isSame);
    el.classList.toggle('conflict', ev.conflicts[i] === 1);
    el.classList.toggle('cage-satisfied', cStatus === 1);
    el.classList.toggle('cage-violated', cStatus === 2);
    el.classList.toggle('hinted', isHint);
    el.classList.toggle('fix', isHint && activeHint!.type === 'fix');
    el.setAttribute('aria-selected', String(isSelected));
  }

  for (let d = 1; d <= n; d++) {
    const keyBtn = numpadKeyEls[d - 1];
    if (keyBtn) {
      keyBtn.classList.toggle('used', ev.digitCounts[d] >= n);
    }
  }

  filledBadgeEl.textContent = `${ev.filledCount} / ${n * n}`;
  cagesLabelEl.textContent = `Jaulas: ${ev.satisfiedCages} / ${puzzle.cages.length}`;

  if (ev.solved && !state.solved) {
    state.solved = true;
    stopTimer();
    const secs = getElapsedSeconds();
    timerEl.textContent = formatTime(secs);
    const cfg = DIFFICULTIES[state.difficulty];
    winStatsEl.textContent = `${cfg.label} (${cfg.sub}) · ${formatTime(secs)} · ${puzzle.cages.length} jaulas`;
    updateHistoryButtons();
    window.setTimeout(() => {
      if (state && state.solved) winOverlayEl.classList.add('show');
    }, 240);
  }
}

function enterDigit(d: number): void {
  if (!state || state.solved) return;
  const n = state.puzzle.size;
  if (d < 1 || d > n) return;
  if (state.cursor === null) {
    showToast('Selecciona una casilla primero.');
    return;
  }
  const idx = state.cursor;

  if (notesMode) {
    if (state.board[idx] !== 0) return;
    state.notes[idx] ^= 1 << d;
    activeHint = null;
    pushHistory();
    syncBoard();
    return;
  }

  const next = state.board[idx] === d ? 0 : d;
  state.board[idx] = next;
  state.notes[idx] = 0;

  if (next !== 0) {
    const r = Math.floor(idx / n);
    const c = idx % n;
    const bit = 1 << next;
    for (let k = 0; k < n; k++) {
      state.notes[r * n + k] &= ~bit;
      state.notes[k * n + c] &= ~bit;
    }
  }

  activeHint = null;
  pushHistory();
  syncBoard();
}

function eraseSelected(): void {
  if (!state || state.solved) return;
  if (state.cursor === null) {
    showToast('Selecciona una casilla primero.');
    return;
  }
  const idx = state.cursor;
  if (state.board[idx] === 0 && state.notes[idx] === 0) return;
  state.board[idx] = 0;
  state.notes[idx] = 0;
  activeHint = null;
  pushHistory();
  syncBoard();
}

function triggerHint(): void {
  if (!state || state.solved) return;
  const hint = getCalcudokuHint(state.puzzle, state.board);
  if (!hint) {
    showToast('No hay pistas pendientes.');
    return;
  }
  activeHint = hint;
  state.cursor = hint.index;
  syncBoard();
  showToast(hint.reason);
}

function renderDiffMenu(): void {
  menuDiffGridEl.innerHTML = '';
  for (const key of DIFF_ORDER) {
    const cfg = DIFFICULTIES[key];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `diff-vertical-btn${key === selectedDifficulty ? ' active' : ''}`;
    btn.dataset.diff = key;
    const title = document.createElement('span');
    title.className = 'diff-title';
    title.textContent = cfg.label;
    const sub = document.createElement('span');
    sub.className = 'diff-sub';
    sub.textContent = cfg.sub;
    btn.append(title, sub);
    btn.addEventListener('click', () => {
      selectedDifficulty = key;
      menuDiffGridEl.querySelectorAll('.diff-vertical-btn').forEach((b) => {
        b.classList.toggle('active', (b as HTMLButtonElement).dataset.diff === key);
      });
    });
    menuDiffGridEl.appendChild(btn);
  }
}

function closeAllModals(): void {
  helpModalEl.classList.remove('show');
  createCpOverlayEl.classList.remove('show');
  loadCpOverlayEl.classList.remove('show');
  confirmOverlayEl.classList.remove('show');
  winOverlayEl.classList.remove('show');
}

function showConfirmModal(title: string, desc: string, onOk: () => void): void {
  confirmTitleEl.textContent = title;
  confirmDescEl.textContent = desc;
  confirmAction = onOk;
  confirmOverlayEl.classList.add('show');
}

function hideConfirmModal(): void {
  confirmOverlayEl.classList.remove('show');
  confirmAction = null;
}

function startNewGame(diff: DifficultyKey, rawSeed: string): void {
  if (pendingGenTimeout !== null) {
    clearTimeout(pendingGenTimeout);
    pendingGenTimeout = null;
  }
  stopTimer();
  clearCheckpoints();
  closeAllModals();
  activeHint = null;
  setNotesMode(false);

  const trimmed = rawSeed.trim();
  const seedNum = trimmed ? parseSeed(trimmed) : randomSeed();
  const seedLabel = trimmed || String(seedNum);
  const cfg = DIFFICULTIES[diff];

  startMenuEl.classList.add('hidden');
  gameAreaEl.classList.remove('hidden');
  seedLabelEl.textContent = seedLabel;
  diffTagEl.textContent = `${cfg.label.toUpperCase()} · ${cfg.sub}`;
  loadingVeilEl.classList.add('show');

  pendingGenTimeout = window.setTimeout(() => {
    pendingGenTimeout = null;
    const puzzle = generateCalcudokuPuzzle(seedNum, diff);
    const area = puzzle.size * puzzle.size;
    const emptyBoard = new Array<number>(area).fill(0);
    const emptyNotes = new Array<number>(area).fill(0);
    state = {
      seedNum,
      seedLabel,
      difficulty: diff,
      puzzle,
      board: emptyBoard,
      notes: emptyNotes,
      cursor: null,
      solved: false,
      startTime: Date.now(),
      elapsedBeforeLoad: 0,
      history: [{ board: emptyBoard.slice(), notes: emptyNotes.slice() }],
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
  const area = state.puzzle.size * state.puzzle.size;
  const emptyBoard = new Array<number>(area).fill(0);
  const emptyNotes = new Array<number>(area).fill(0);
  state.board = emptyBoard;
  state.notes = emptyNotes;
  state.cursor = null;
  state.solved = false;
  state.elapsedBeforeLoad = 0;
  state.history = [{ board: emptyBoard.slice(), notes: emptyNotes.slice() }];
  state.historyIndex = 0;
  closeAllModals();
  syncBoard();
  updateHistoryButtons();
  startTimer();
}

function exitToMenu(): void {
  if (pendingGenTimeout !== null) {
    clearTimeout(pendingGenTimeout);
    pendingGenTimeout = null;
  }
  stopTimer();
  clearCheckpoints();
  activeHint = null;
  state = null;
  closeAllModals();
  gameAreaEl.classList.add('hidden');
  startMenuEl.classList.remove('hidden');
}

function renderCheckpointList(): void {
  const list = getCheckpoints();
  cpListEl.innerHTML = '';
  if (list.length === 0) {
    const p = document.createElement('p');
    p.textContent = 'No hay checkpoints guardados.';
    cpListEl.appendChild(p);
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
    metaEl.textContent = `${DIFFICULTIES[cp.difficulty].label} · ${formatTime(cp.elapsedTime)}`;
    const dateEl = document.createElement('div');
    dateEl.className = 'checkpoint-card-date';
    dateEl.textContent = cp.dateStr;
    info.append(nameEl, metaEl, dateEl);

    const actions = document.createElement('div');
    actions.className = 'checkpoint-card-actions';
    const loadBtn = document.createElement('button');
    loadBtn.type = 'button';
    loadBtn.className = 'btn primary';
    loadBtn.textContent = 'Cargar';
    loadBtn.addEventListener('click', () => {
      if (!state) return;
      if (cp.board.length !== state.board.length) {
        showToast('Este checkpoint no coincide con el tamaño actual.');
        return;
      }
      state.board = cp.board.slice();
      state.notes = cp.notes.slice();
      state.elapsedBeforeLoad = cp.elapsedTime;
      state.solved = false;
      activeHint = null;
      state.history = [makeSnapshot(state)];
      state.historyIndex = 0;
      loadCpOverlayEl.classList.remove('show');
      syncBoard();
      updateHistoryButtons();
      startTimer();
      showToast(`Checkpoint "${cp.name}" cargado.`);
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn ghost';
    delBtn.textContent = '×';
    delBtn.setAttribute('aria-label', `Eliminar ${cp.name}`);
    delBtn.addEventListener('click', () => {
      saveCheckpoints(getCheckpoints().filter((x) => x.id !== cp.id));
      renderCheckpointList();
    });

    actions.append(loadBtn, delBtn);
    card.append(info, actions);
    cpListEl.appendChild(card);
  }
}

function init(): void {
  createHeader({ showBackButton: true, title: 'Calcudoku' });
  renderDiffMenu();
  updateCheckpointButtons();

  notesToggleBtnEl.addEventListener('click', () => setNotesMode(!notesMode));
  eraseBtnEl.addEventListener('click', eraseSelected);

  startGameBtnEl.addEventListener('click', () => startNewGame(selectedDifficulty, menuSeedInputEl.value));
  menuSeedInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') startNewGame(selectedDifficulty, menuSeedInputEl.value);
  });
  menuHelpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpCloseBtnEl.addEventListener('click', () => helpModalEl.classList.remove('show'));

  boardEl.addEventListener('click', (e) => {
    if (!state || state.solved) return;
    const cell = (e.target as HTMLElement).closest('.calc-cell') as HTMLButtonElement | null;
    if (!cell || cell.dataset.idx === undefined) return;
    const idx = Number(cell.dataset.idx);
    state.cursor = idx;
    if (activeHint && activeHint.index !== idx) activeHint = null;
    syncBoard();
  });

  undoBtnEl.addEventListener('click', undoMove);
  redoBtnEl.addEventListener('click', redoMove);
  hintBtnEl.addEventListener('click', triggerHint);
  restartBtnEl.addEventListener('click', () =>
    showConfirmModal('Reiniciar partida', 'Se borrarán todos los números y notas colocados.', restartCurrentGame)
  );
  exitBtnEl.addEventListener('click', () => {
    if (state && !state.solved && state.historyIndex > 0) {
      showConfirmModal('Salir al menú', 'Se perderá el progreso actual.', exitToMenu);
    } else {
      exitToMenu();
    }
  });

  createCpBtnEl.addEventListener('click', () => {
    if (!state || state.solved) return;
    const list = getCheckpoints();
    if (list.length >= 3) {
      showToast('Límite de checkpoints alcanzado (máx. 3).');
      return;
    }
    cpNameInputEl.value = `Checkpoint ${list.length + 1}`;
    createCpOverlayEl.classList.add('show');
    cpNameInputEl.focus();
  });
  cancelCreateCpBtnEl.addEventListener('click', () => createCpOverlayEl.classList.remove('show'));
  saveCpBtnEl.addEventListener('click', () => {
    if (!state || state.solved) return;
    const list = getCheckpoints();
    if (list.length >= 3) return;
    const now = new Date();
    list.push({
      id: Date.now() * 1000 + Math.floor(Math.random() * 1000),
      name:
        cpNameInputEl.value.trim() ||
        `Partida ${now.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}`,
      dateStr: now.toLocaleDateString('es-ES', {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      }),
      seedNum: state.seedNum,
      seedLabel: state.seedLabel,
      difficulty: state.difficulty,
      board: state.board.slice(),
      notes: state.notes.slice(),
      elapsedTime: getElapsedSeconds(),
    });
    saveCheckpoints(list);
    createCpOverlayEl.classList.remove('show');
    showToast('Checkpoint guardado.');
  });
  loadCpBtnEl.addEventListener('click', () => {
    renderCheckpointList();
    loadCpOverlayEl.classList.add('show');
  });
  closeLoadCpBtnEl.addEventListener('click', () => loadCpOverlayEl.classList.remove('show'));

  confirmCancelBtnEl.addEventListener('click', hideConfirmModal);
  confirmOkBtnEl.addEventListener('click', () => {
    const fn = confirmAction;
    hideConfirmModal();
    if (fn) fn();
  });

  winRestartBtnEl.addEventListener('click', restartCurrentGame);
  winReplayBtnEl.addEventListener('click', () => startNewGame(state ? state.difficulty : selectedDifficulty, ''));
  winHomeBtnEl.addEventListener('click', exitToMenu);

  bindModalDismiss(helpModalEl, () => helpModalEl.classList.remove('show'));
  bindModalDismiss(createCpOverlayEl, () => createCpOverlayEl.classList.remove('show'));
  bindModalDismiss(loadCpOverlayEl, () => loadCpOverlayEl.classList.remove('show'));
  bindModalDismiss(confirmOverlayEl, hideConfirmModal);

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeAllModals();
      return;
    }
    if (isAnyOverlayOpen()) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
    if (!state || gameAreaEl.classList.contains('hidden')) return;

    const lower = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && lower === 'z') {
      e.preventDefault();
      if (e.shiftKey) redoMove();
      else undoMove();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && lower === 'y') {
      e.preventDefault();
      redoMove();
      return;
    }
    if (lower === 'h') {
      e.preventDefault();
      triggerHint();
      return;
    }
    if (lower === 'n') {
      e.preventDefault();
      setNotesMode(!notesMode);
      return;
    }

    const n = state.puzzle.size;
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const idx = state.cursor ?? 0;
      let r = Math.floor(idx / n);
      let c = idx % n;
      if (state.cursor !== null) {
        if (e.key === 'ArrowUp') r = (r - 1 + n) % n;
        else if (e.key === 'ArrowDown') r = (r + 1) % n;
        else if (e.key === 'ArrowLeft') c = (c - 1 + n) % n;
        else if (e.key === 'ArrowRight') c = (c + 1) % n;
      }
      state.cursor = r * n + c;
      if (activeHint && activeHint.index !== state.cursor) activeHint = null;
      syncBoard();
      return;
    }

    if (e.key === 'Backspace' || e.key === 'Delete' || e.key === '0') {
      e.preventDefault();
      eraseSelected();
      return;
    }

    if (/^[1-9]$/.test(e.key)) {
      const digit = Number(e.key);
      if (digit >= 1 && digit <= n) {
        e.preventDefault();
        enterDigit(digit);
      }
    }
  });
}

document.addEventListener('DOMContentLoaded', init);
