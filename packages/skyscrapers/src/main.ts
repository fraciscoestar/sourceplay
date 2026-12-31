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
  ClueSide,
  DIFFICULTIES,
  DIFF_ORDER,
  DifficultyKey,
  SkyscrapersHint,
  SkyscrapersPuzzle,
  evaluateSkyscrapers,
  generateSkyscrapersPuzzle,
  getSkyscrapersHint,
} from './core';
import { parseSeed, randomSeed } from './rng';

const CHECKPOINTS_KEY = 'sourceplay-skyscrapers-checkpoints-v1';
const MAX_HISTORY = 150;
const SVG_NS = 'http://www.w3.org/2000/svg';

interface Snapshot {
  board: number[];
  notes: number[];
}

interface CheckedClues {
  top: boolean[];
  bottom: boolean[];
  left: boolean[];
  right: boolean[];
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
  checkedClues: CheckedClues;
  elapsedTime: number;
}

interface GameState {
  seedNum: number;
  seedLabel: string;
  difficulty: DifficultyKey;
  puzzle: SkyscrapersPuzzle;
  board: number[];
  notes: number[];
  checkedClues: CheckedClues;
  cursor: number | null;
  solved: boolean;
  startTime: number;
  elapsedBeforeLoad: number;
  history: Snapshot[];
  historyIndex: number;
}

let selectedDifficulty: DifficultyKey = 'medio';
let notesMode = false;
let showHeights = true;
let state: GameState | null = null;
let activeHint: SkyscrapersHint | null = null;
let timerInterval: number | null = null;
let pendingGenTimeout: number | null = null;
let confirmAction: (() => void) | null = null;

let cellEls: HTMLButtonElement[] = [];
let cellBarEls: HTMLSpanElement[] = [];
let cellValEls: HTMLSpanElement[] = [];
let cellNoteSpans: HTMLSpanElement[][] = [];
let clueEls: Record<ClueSide, Array<HTMLButtonElement | null>> = {
  top: [],
  bottom: [],
  left: [],
  right: [],
};
let digitKeyEls: HTMLButtonElement[] = [];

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
const cluesBadgeEl = getEl<HTMLElement>('cluesBadge');
const diffTagEl = getEl<HTMLElement>('diffTag');
const notesToggleBtnEl = getEl<HTMLButtonElement>('notesToggleBtn');
const heightsToggleBtnEl = getEl<HTMLButtonElement>('heightsToggleBtn');
const boardEl = getEl<HTMLDivElement>('board');
const loadingVeilEl = getEl<HTMLDivElement>('loadingVeil');
const numpadEl = getEl<HTMLDivElement>('numpad');
const undoBtnEl = getEl<HTMLButtonElement>('undoBtn');
const redoBtnEl = getEl<HTMLButtonElement>('redoBtn');
const createCpBtnEl = getEl<HTMLButtonElement>('createCheckpointBtn');
const loadCpBtnEl = getEl<HTMLButtonElement>('gameLoadCheckpointBtn');
const hintBtnEl = getEl<HTMLButtonElement>('hintBtn');
const helpBtnEl = getEl<HTMLButtonElement>('helpBtn');
const restartBtnEl = getEl<HTMLButtonElement>('restartGameBtn');
const exitBtnEl = getEl<HTMLButtonElement>('exitToMenuBtn');
const filledLabelEl = getEl<HTMLElement>('filledLabel');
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

function emptyCheckedClues(n: number): CheckedClues {
  return {
    top: new Array<boolean>(n).fill(false),
    bottom: new Array<boolean>(n).fill(false),
    left: new Array<boolean>(n).fill(false),
    right: new Array<boolean>(n).fill(false),
  };
}

function cloneCheckedClues(src: CheckedClues): CheckedClues {
  return {
    top: src.top.slice(),
    bottom: src.bottom.slice(),
    left: src.left.slice(),
    right: src.right.slice(),
  };
}

function isBoolArray(v: unknown, len?: number): v is boolean[] {
  return (
    Array.isArray(v) &&
    (len === undefined || v.length === len) &&
    v.every((x) => typeof x === 'boolean')
  );
}

function isCheckedClues(v: unknown): v is CheckedClues {
  if (typeof v !== 'object' || v === null) return false;
  const c = v as CheckedClues;
  return (
    isBoolArray(c.top) &&
    isBoolArray(c.bottom) &&
    isBoolArray(c.left) &&
    isBoolArray(c.right)
  );
}

function isCheckpointList(v: unknown): v is Checkpoint[] {
  if (!Array.isArray(v)) return false;
  return v.every((item) => {
    if (typeof item !== 'object' || item === null) return false;
    const cp = item as Checkpoint;
    return (
      typeof cp.id === 'number' &&
      typeof cp.name === 'string' &&
      typeof cp.dateStr === 'string' &&
      typeof cp.seedNum === 'number' &&
      typeof cp.seedLabel === 'string' &&
      typeof cp.difficulty === 'string' &&
      cp.difficulty in DIFFICULTIES &&
      Array.isArray(cp.board) &&
      cp.board.every((x) => typeof x === 'number') &&
      Array.isArray(cp.notes) &&
      cp.notes.every((x) => typeof x === 'number') &&
      typeof cp.elapsedTime === 'number' &&
      isCheckedClues(cp.checkedClues)
    );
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
  for (const btn of digitKeyEls) {
    btn.classList.toggle('is-notes-mode', on);
  }
}

function setShowHeights(on: boolean): void {
  showHeights = on;
  heightsToggleBtnEl.classList.toggle('active', on);
  heightsToggleBtnEl.setAttribute('aria-pressed', String(on));
  boardEl.classList.toggle('show-heights', on);
}

function pushHistory(): void {
  if (!state) return;
  if (state.historyIndex < state.history.length - 1) {
    state.history = state.history.slice(0, state.historyIndex + 1);
  }
  state.history.push({
    board: state.board.slice(),
    notes: state.notes.slice(),
  });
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

function makeBackspaceSvg(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2.2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(SVG_NS, 'path');
  p.setAttribute('d', 'M21 4H8l-7 8 7 8h13a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2z');
  const l1 = document.createElementNS(SVG_NS, 'line');
  l1.setAttribute('x1', '18');
  l1.setAttribute('y1', '9');
  l1.setAttribute('x2', '12');
  l1.setAttribute('y2', '15');
  const l2 = document.createElementNS(SVG_NS, 'line');
  l2.setAttribute('x1', '12');
  l2.setAttribute('y1', '9');
  l2.setAttribute('x2', '18');
  l2.setAttribute('y2', '15');
  svg.append(p, l1, l2);
  return svg;
}

function buildNumpadDom(n: number): void {
  numpadEl.textContent = '';
  digitKeyEls = [];
  for (let d = 1; d <= n; d++) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `sk-key${notesMode ? ' is-notes-mode' : ''}`;
    btn.dataset.digit = String(d);
    btn.textContent = String(d);
    btn.setAttribute('aria-label', `Altura ${d}`);
    btn.addEventListener('click', () => handleDigitInput(d));
    numpadEl.appendChild(btn);
    digitKeyEls.push(btn);
  }

  const eraseBtn = document.createElement('button');
  eraseBtn.type = 'button';
  eraseBtn.id = 'eraseBtn';
  eraseBtn.className = 'sk-key sk-key-erase';
  eraseBtn.setAttribute('aria-label', 'Borrar casilla');
  eraseBtn.title = 'Borrar (Retroceso / Supr / 0)';
  const label = document.createElement('span');
  label.textContent = 'Borrar';
  eraseBtn.append(makeBackspaceSvg(), label);
  eraseBtn.addEventListener('click', handleErase);
  numpadEl.appendChild(eraseBtn);
}

function makeClueEl(side: ClueSide, idx: number, value: number): HTMLButtonElement | HTMLDivElement {
  if (value === 0) {
    const empty = document.createElement('div');
    empty.className = 'sk-clue-empty';
    empty.setAttribute('aria-hidden', 'true');
    return empty;
  }
  const sideDesc: Record<ClueSide, string> = {
    top: 'desde arriba',
    bottom: 'desde abajo',
    left: 'desde la izquierda',
    right: 'desde la derecha',
  };
  const arrows: Record<ClueSide, string> = {
    top: '↓',
    bottom: '↑',
    left: '→',
    right: '←',
  };
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `sk-clue dir-${side}`;
  btn.dataset.side = side;
  btn.dataset.idx = String(idx);
  btn.setAttribute('aria-pressed', 'false');
  btn.setAttribute('aria-label', `Pista ${value} ${sideDesc[side]}`);

  const numSpan = document.createElement('span');
  numSpan.className = 'sk-clue-num';
  numSpan.textContent = String(value);

  const arrowSpan = document.createElement('span');
  arrowSpan.className = 'sk-clue-arrow';
  arrowSpan.setAttribute('aria-hidden', 'true');
  arrowSpan.textContent = arrows[side];

  if (side === 'bottom' || side === 'right') {
    btn.append(arrowSpan, numSpan);
  } else {
    btn.append(numSpan, arrowSpan);
  }
  return btn;
}

function makeCornerEl(): HTMLDivElement {
  const el = document.createElement('div');
  el.className = 'sk-corner';
  el.setAttribute('aria-hidden', 'true');
  return el;
}

function buildBoardDom(): void {
  if (!state) return;
  const n = state.puzzle.size;
  const noteCols = n <= 4 ? 2 : 3;
  boardEl.style.setProperty('--sk-n', String(n));
  boardEl.style.setProperty('--sk-note-cols', String(noteCols));
  boardEl.classList.toggle('show-heights', showHeights);
  boardEl.textContent = '';

  cellEls = new Array(n * n);
  cellBarEls = new Array(n * n);
  cellValEls = new Array(n * n);
  cellNoteSpans = new Array(n * n);
  clueEls = {
    top: new Array(n).fill(null),
    bottom: new Array(n).fill(null),
    left: new Array(n).fill(null),
    right: new Array(n).fill(null),
  };

  // Row 0: corner + top clues + corner
  boardEl.appendChild(makeCornerEl());
  for (let c = 0; c < n; c++) {
    const el = makeClueEl('top', c, state.puzzle.clues.top[c]);
    boardEl.appendChild(el);
    clueEls.top[c] = el instanceof HTMLButtonElement ? el : null;
  }
  boardEl.appendChild(makeCornerEl());

  // Middle rows: left clue + N cells + right clue
  for (let r = 0; r < n; r++) {
    const leftEl = makeClueEl('left', r, state.puzzle.clues.left[r]);
    boardEl.appendChild(leftEl);
    clueEls.left[r] = leftEl instanceof HTMLButtonElement ? leftEl : null;

    for (let c = 0; c < n; c++) {
      const idx = r * n + c;
      const isGiven = state.puzzle.givens[idx] > 0;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sk-cell';
      if (isGiven) btn.classList.add('is-given');
      if (r === n - 1) btn.classList.add('edge-bottom');
      if (c === n - 1) btn.classList.add('edge-right');
      btn.dataset.idx = String(idx);
      btn.dataset.r = String(r);
      btn.dataset.c = String(c);
      btn.setAttribute('role', 'gridcell');

      const bar = document.createElement('span');
      bar.className = 'sk-bar';
      bar.setAttribute('aria-hidden', 'true');

      const valSpan = document.createElement('span');
      valSpan.className = 'sk-val';

      const notesDiv = document.createElement('div');
      notesDiv.className = 'sk-notes';
      notesDiv.setAttribute('aria-hidden', 'true');
      const spans: HTMLSpanElement[] = [];
      for (let d = 1; d <= n; d++) {
        const sp = document.createElement('span');
        sp.textContent = String(d);
        notesDiv.appendChild(sp);
        spans.push(sp);
      }

      btn.append(bar, valSpan, notesDiv);
      boardEl.appendChild(btn);

      cellEls[idx] = btn;
      cellBarEls[idx] = bar;
      cellValEls[idx] = valSpan;
      cellNoteSpans[idx] = spans;
    }

    const rightEl = makeClueEl('right', r, state.puzzle.clues.right[r]);
    boardEl.appendChild(rightEl);
    clueEls.right[r] = rightEl instanceof HTMLButtonElement ? rightEl : null;
  }

  // Bottom row: corner + bottom clues + corner
  boardEl.appendChild(makeCornerEl());
  for (let c = 0; c < n; c++) {
    const el = makeClueEl('bottom', c, state.puzzle.clues.bottom[c]);
    boardEl.appendChild(el);
    clueEls.bottom[c] = el instanceof HTMLButtonElement ? el : null;
  }
  boardEl.appendChild(makeCornerEl());

  syncBoard();
}

function syncBoard(): void {
  if (!state) return;
  const n = state.puzzle.size;
  const ev = evaluateSkyscrapers(state.puzzle, state.board);

  const selIdx = state.cursor;
  const selR = selIdx !== null ? (selIdx / n) | 0 : -1;
  const selC = selIdx !== null ? selIdx % n : -1;
  const selVal = selIdx !== null ? state.board[selIdx] : 0;

  const digitCounts = new Int32Array(n + 1);

  for (let i = 0; i < n * n; i++) {
    const r = (i / n) | 0;
    const c = i % n;
    const v = state.board[i];
    if (v > 0 && ev.conflicts[i] === 0) digitCounts[v]++;

    const el = cellEls[i];
    const bar = cellBarEls[i];
    const valSpan = cellValEls[i];
    const spans = cellNoteSpans[i];

    el.classList.toggle('has-val', v > 0);
    el.classList.toggle('is-selected', selIdx === i);
    el.classList.toggle('is-peer', selIdx !== null && selIdx !== i && (r === selR || c === selC));
    el.classList.toggle('is-same', selVal > 0 && v === selVal && selIdx !== i);
    el.classList.toggle('is-conflict', ev.conflicts[i] === 1);
    el.classList.toggle('is-hinted', activeHint !== null && activeHint.index === i);
    el.classList.toggle('is-fix', activeHint !== null && activeHint.index === i && activeHint.type === 'fix');

    if (v > 0) {
      valSpan.textContent = String(v);
      bar.style.setProperty('--sk-h', String(v / n));
      for (let d = 0; d < n; d++) spans[d].classList.remove('on');
      const isGiven = state.puzzle.givens[i] > 0;
      el.setAttribute('aria-label', `Fila ${r + 1}, columna ${c + 1}, altura ${v}${isGiven ? ' (fija)' : ''}`);
    } else {
      valSpan.textContent = '';
      bar.style.setProperty('--sk-h', '0');
      const mask = state.notes[i];
      for (let d = 0; d < n; d++) {
        spans[d].classList.toggle('on', (mask & (1 << d)) !== 0);
      }
      el.setAttribute('aria-label', `Fila ${r + 1}, columna ${c + 1}, vacía`);
    }
  }

  for (const side of ['top', 'bottom', 'left', 'right'] as const) {
    const arr = clueEls[side];
    for (let i = 0; i < n; i++) {
      const btn = arr[i];
      if (!btn) continue;
      const st = ev.clueStatus[side][i];
      btn.classList.toggle('is-satisfied', st === 1);
      btn.classList.toggle('is-violated', st === 2);
      const checked = state.checkedClues[side][i];
      btn.classList.toggle('is-checked', checked);
      btn.setAttribute('aria-pressed', String(checked));
    }
  }

  for (let d = 1; d <= n; d++) {
    const key = digitKeyEls[d - 1];
    if (key) key.classList.toggle('is-done', !notesMode && digitCounts[d] >= n);
  }

  cluesBadgeEl.textContent = `Pistas: ${ev.satisfiedClues}/${ev.totalClues}`;
  filledLabelEl.textContent = `Casillas: ${ev.filledCount}/${ev.totalCells}`;

  if (ev.solved && !state.solved) {
    state.solved = true;
    stopTimer();
    const secs = getElapsedSeconds();
    timerEl.textContent = formatTime(secs);
    winStatsEl.textContent = `${DIFFICULTIES[state.difficulty].label} (${n}×${n}) · ${formatTime(secs)}`;
    updateHistoryButtons();
    window.setTimeout(() => {
      if (state && state.solved) winOverlayEl.classList.add('show');
    }, 240);
  }
}

function clearPeerNotes(r: number, c: number, digit: number): void {
  if (!state) return;
  const n = state.puzzle.size;
  const bit = ~(1 << (digit - 1));
  for (let k = 0; k < n; k++) {
    state.notes[r * n + k] &= bit;
    state.notes[k * n + c] &= bit;
  }
}

function handleDigitInput(digit: number): void {
  if (!state || state.solved) return;
  const n = state.puzzle.size;
  if (digit < 1 || digit > n) return;
  if (state.cursor === null) {
    showToast('Selecciona primero una casilla.');
    return;
  }
  const idx = state.cursor;
  if (state.puzzle.givens[idx] > 0) {
    showToast('Esa casilla es fija.');
    return;
  }

  if (notesMode) {
    if (state.board[idx] > 0) {
      state.board[idx] = 0;
    }
    const bit = 1 << (digit - 1);
    state.notes[idx] ^= bit;
    activeHint = null;
    pushHistory();
    syncBoard();
    return;
  }

  const prev = state.board[idx];
  const next = prev === digit ? 0 : digit;
  state.board[idx] = next;
  state.notes[idx] = 0;
  if (next > 0) {
    clearPeerNotes((idx / n) | 0, idx % n, next);
  }
  activeHint = null;
  pushHistory();
  syncBoard();
}

function handleErase(): void {
  if (!state || state.solved || state.cursor === null) return;
  const idx = state.cursor;
  if (state.puzzle.givens[idx] > 0) return;
  if (state.board[idx] === 0 && state.notes[idx] === 0) return;
  state.board[idx] = 0;
  state.notes[idx] = 0;
  activeHint = null;
  pushHistory();
  syncBoard();
}

function toggleClueCheck(side: ClueSide, idx: number): void {
  if (!state) return;
  state.checkedClues[side][idx] = !state.checkedClues[side][idx];
  syncBoard();
}

function triggerHint(): void {
  if (!state || state.solved) return;
  const hint = getSkyscrapersHint(state.puzzle, state.board);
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
  menuDiffGridEl.textContent = '';
  for (const key of DIFF_ORDER) {
    const cfg = DIFFICULTIES[key];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `diff-vertical-btn${key === selectedDifficulty ? ' active' : ''}`;
    btn.dataset.diff = key;
    const title = document.createElement('span');
    title.className = 'diff-name';
    title.textContent = cfg.label;
    const sub = document.createElement('span');
    sub.className = 'diff-hint';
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
  setShowHeights(true);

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
    const puzzle = generateSkyscrapersPuzzle(seedNum, diff);
    const initialBoard = puzzle.givens.slice();
    const initialNotes = new Array<number>(puzzle.size * puzzle.size).fill(0);
    const firstEmpty = initialBoard.findIndex((v) => v === 0);
    state = {
      seedNum,
      seedLabel,
      difficulty: diff,
      puzzle,
      board: initialBoard,
      notes: initialNotes,
      checkedClues: emptyCheckedClues(puzzle.size),
      cursor: firstEmpty >= 0 ? firstEmpty : 0,
      solved: false,
      startTime: Date.now(),
      elapsedBeforeLoad: 0,
      history: [{ board: initialBoard.slice(), notes: initialNotes.slice() }],
      historyIndex: 0,
    };
    loadingVeilEl.classList.remove('show');
    buildNumpadDom(puzzle.size);
    buildBoardDom();
    updateHistoryButtons();
    startTimer();
  }, 20);
}

function restartCurrentGame(): void {
  if (!state) return;
  activeHint = null;
  const initialBoard = state.puzzle.givens.slice();
  const initialNotes = new Array<number>(state.puzzle.size * state.puzzle.size).fill(0);
  state.board = initialBoard;
  state.notes = initialNotes;
  state.checkedClues = emptyCheckedClues(state.puzzle.size);
  state.solved = false;
  state.elapsedBeforeLoad = 0;
  state.history = [{ board: initialBoard.slice(), notes: initialNotes.slice() }];
  state.historyIndex = 0;
  setNotesMode(false);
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
  cpListEl.textContent = '';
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
      const n = state.puzzle.size;
      if (cp.board.length !== n * n || cp.notes.length !== n * n || cp.checkedClues.top.length !== n) {
        showToast('Este checkpoint no corresponde al tablero actual.');
        return;
      }
      state.board = cp.board.slice();
      state.notes = cp.notes.slice();
      state.checkedClues = cloneCheckedClues(cp.checkedClues);
      state.elapsedBeforeLoad = cp.elapsedTime;
      state.solved = false;
      activeHint = null;
      state.history = [{ board: state.board.slice(), notes: state.notes.slice() }];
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
  createHeader({ showBackButton: true, title: 'Rascacielos' });
  renderDiffMenu();
  updateCheckpointButtons();

  notesToggleBtnEl.addEventListener('click', () => {
    setNotesMode(!notesMode);
    syncBoard();
  });
  heightsToggleBtnEl.addEventListener('click', () => {
    setShowHeights(!showHeights);
  });

  startGameBtnEl.addEventListener('click', () => startNewGame(selectedDifficulty, menuSeedInputEl.value));
  menuSeedInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') startNewGame(selectedDifficulty, menuSeedInputEl.value);
  });
  menuHelpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpCloseBtnEl.addEventListener('click', () => helpModalEl.classList.remove('show'));

  boardEl.addEventListener('click', (e) => {
    if (!state) return;
    const target = e.target as HTMLElement;
    const clueBtn = target.closest('.sk-clue') as HTMLButtonElement | null;
    if (clueBtn && clueBtn.dataset.side && clueBtn.dataset.idx !== undefined) {
      toggleClueCheck(clueBtn.dataset.side as ClueSide, Number(clueBtn.dataset.idx));
      return;
    }
    const cellBtn = target.closest('.sk-cell') as HTMLButtonElement | null;
    if (cellBtn && cellBtn.dataset.idx !== undefined) {
      state.cursor = Number(cellBtn.dataset.idx);
      syncBoard();
    }
  });

  undoBtnEl.addEventListener('click', undoMove);
  redoBtnEl.addEventListener('click', redoMove);
  hintBtnEl.addEventListener('click', triggerHint);
  restartBtnEl.addEventListener('click', () =>
    showConfirmModal('Reiniciar partida', 'Se borrarán todos los edificios y notas colocados.', restartCurrentGame)
  );
  exitBtnEl.addEventListener('click', () => {
    if (state && !state.solved && state.historyIndex > 0) {
      showConfirmModal('Salir al menú', 'Se perderá el progreso actual.', exitToMenu);
    } else exitToMenu();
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
      name: cpNameInputEl.value.trim() || `Partida ${now.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}`,
      dateStr: now.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }),
      seedNum: state.seedNum,
      seedLabel: state.seedLabel,
      difficulty: state.difficulty,
      board: state.board.slice(),
      notes: state.notes.slice(),
      checkedClues: cloneCheckedClues(state.checkedClues),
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
    if (e.key === 'Escape') { closeAllModals(); return; }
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
    if (lower === 'h') { e.preventDefault(); triggerHint(); return; }
    if (lower === 'n') { e.preventDefault(); setNotesMode(!notesMode); syncBoard(); return; }

    const n = state.puzzle.size;
    if (e.key === 'Backspace' || e.key === 'Delete' || e.key === '0') {
      e.preventDefault();
      handleErase();
      return;
    }
    if (/^[1-9]$/.test(e.key)) {
      const d = Number(e.key);
      if (d <= n) {
        e.preventDefault();
        handleDigitInput(d);
      }
      return;
    }

    let dr = 0;
    let dc = 0;
    if (e.key === 'ArrowUp') dr = -1;
    else if (e.key === 'ArrowDown') dr = 1;
    else if (e.key === 'ArrowLeft') dc = -1;
    else if (e.key === 'ArrowRight') dc = 1;
    if (dr !== 0 || dc !== 0) {
      e.preventDefault();
      const idx = state.cursor ?? 0;
      const r = (((idx / n) | 0) + dr + n) % n;
      const c = ((idx % n) + dc + n) % n;
      state.cursor = r * n + c;
      syncBoard();
    }
  });
}

document.addEventListener('DOMContentLoaded', init);
