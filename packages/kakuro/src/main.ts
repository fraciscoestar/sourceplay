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
  DIFFICULTIES,
  DIFF_ORDER,
  DifficultyKey,
  KakuroHint,
  KakuroPuzzle,
  KakuroRun,
  evaluateKakuro,
  generateKakuroPuzzle,
  getKakuroHint,
  getValidCombos,
} from './core';
import { parseSeed, randomSeed } from './rng';

const CHECKPOINTS_KEY = 'sourceplay-kakuro-checkpoints-v1';
const MAX_HISTORY = 150;

interface HistorySnapshot {
  board: Uint8Array;
  notes: Uint16Array;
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
  puzzle: KakuroPuzzle;
  board: Uint8Array;
  notes: Uint16Array;
  selected: number | null;
  solved: boolean;
  startTime: number;
  elapsedBeforeLoad: number;
  history: HistorySnapshot[];
  historyIndex: number;
}

let selectedDifficulty: DifficultyKey = 'medio';
let notesMode = false;
let combosOpen = false;
let state: GameState | null = null;
let activeHint: KakuroHint | null = null;
let timerInterval: number | null = null;
let pendingGenTimeout: number | null = null;
let confirmAction: (() => void) | null = null;
let cellEls: HTMLButtonElement[] = [];
let numpadBtns: HTMLButtonElement[] = [];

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
const notesToggleBtnEl = getEl<HTMLButtonElement>('notesToggleBtn');
const eraseBtnEl = getEl<HTMLButtonElement>('eraseBtn');
const combosToggleBtnEl = getEl<HTMLButtonElement>('combosToggleBtn');
const combosPanelEl = getEl<HTMLDivElement>('combosPanel');
const numpadEl = getEl<HTMLDivElement>('numpad');
const boardEl = getEl<HTMLDivElement>('board');
const loadingVeilEl = getEl<HTMLDivElement>('loadingVeil');
const undoBtnEl = getEl<HTMLButtonElement>('undoBtn');
const redoBtnEl = getEl<HTMLButtonElement>('redoBtn');
const createCpBtnEl = getEl<HTMLButtonElement>('createCheckpointBtn');
const loadCpBtnEl = getEl<HTMLButtonElement>('gameLoadCheckpointBtn');
const hintBtnEl = getEl<HTMLButtonElement>('hintBtn');
const helpBtnEl = getEl<HTMLButtonElement>('helpBtn');
const restartBtnEl = getEl<HTMLButtonElement>('restartGameBtn');
const exitBtnEl = getEl<HTMLButtonElement>('exitToMenuBtn');
const runsLabelEl = getEl<HTMLElement>('runsLabel');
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

function isCheckpointList(v: unknown): v is Checkpoint[] {
  if (!Array.isArray(v)) return false;
  return v.every(
    (item) =>
      typeof item === 'object' &&
      item !== null &&
      typeof (item as Checkpoint).id === 'number' &&
      typeof (item as Checkpoint).name === 'string' &&
      typeof (item as Checkpoint).seedNum === 'number' &&
      typeof (item as Checkpoint).difficulty === 'string' &&
      (item as Checkpoint).difficulty in DIFFICULTIES &&
      Array.isArray((item as Checkpoint).board) &&
      Array.isArray((item as Checkpoint).notes) &&
      typeof (item as Checkpoint).elapsedTime === 'number'
  );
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
  for (const btn of numpadBtns) {
    btn.classList.toggle('notes-mode', on);
  }
}

function setCombosOpen(open: boolean): void {
  combosOpen = open;
  combosToggleBtnEl.classList.toggle('active', open);
  combosToggleBtnEl.setAttribute('aria-pressed', String(open));
  combosToggleBtnEl.setAttribute('aria-expanded', String(open));
  combosPanelEl.classList.toggle('hidden', !open);
  if (open) renderCombosPanel();
}

function snapshot(): HistorySnapshot {
  return {
    board: state!.board.slice(),
    notes: state!.notes.slice(),
  };
}

function pushHistory(): void {
  if (!state) return;
  if (state.historyIndex < state.history.length - 1) {
    state.history = state.history.slice(0, state.historyIndex + 1);
  }
  state.history.push(snapshot());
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
  state.board = state.history[state.historyIndex].board.slice();
  state.notes = state.history[state.historyIndex].notes.slice();
  activeHint = null;
  syncBoard();
  updateHistoryButtons();
}

function redoMove(): void {
  if (!state || state.solved || state.historyIndex >= state.history.length - 1) return;
  state.historyIndex++;
  state.board = state.history[state.historyIndex].board.slice();
  state.notes = state.history[state.historyIndex].notes.slice();
  activeHint = null;
  syncBoard();
  updateHistoryButtons();
}

function buildNumpad(): void {
  numpadEl.innerHTML = '';
  numpadBtns = [];
  for (let d = 1; d <= 9; d++) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'kk-key';
    btn.dataset.digit = String(d);
    btn.textContent = String(d);
    btn.setAttribute('aria-label', `Dígito ${d}`);
    btn.addEventListener('click', () => handleDigitInput(d));
    numpadEl.appendChild(btn);
    numpadBtns.push(btn);
  }
}

function buildBoardDom(): void {
  if (!state) return;
  const { size: n, isWhite, acrossClue, downClue } = state.puzzle;
  boardEl.style.setProperty('--kk-size', String(n));
  boardEl.innerHTML = '';
  cellEls = [];

  for (let i = 0; i < n * n; i++) {
    const r = Math.floor(i / n);
    const c = i % n;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'kk-cell';
    btn.dataset.idx = String(i);
    btn.dataset.row = String(r);
    btn.dataset.col = String(c);
    btn.setAttribute('role', 'gridcell');

    if (isWhite[i]) {
      btn.classList.add('white');
      btn.setAttribute('aria-label', `Fila ${r}, columna ${c}`);
    } else if (acrossClue[i] >= 0 || downClue[i] >= 0) {
      btn.classList.add('clue');
      btn.tabIndex = -1;
      const halfA = document.createElement('span');
      halfA.className = 'kk-half-across';
      const halfD = document.createElement('span');
      halfD.className = 'kk-half-down';
      btn.append(halfA, halfD);

      const parts: string[] = [];
      if (acrossClue[i] >= 0) {
        const sp = document.createElement('span');
        sp.className = 'kk-clue-across';
        sp.textContent = String(acrossClue[i]);
        btn.appendChild(sp);
        parts.push(`horizontal ${acrossClue[i]}`);
      }
      if (downClue[i] >= 0) {
        const sp = document.createElement('span');
        sp.className = 'kk-clue-down';
        sp.textContent = String(downClue[i]);
        btn.appendChild(sp);
        parts.push(`vertical ${downClue[i]}`);
      }
      btn.setAttribute('aria-label', `Pista ${parts.join(', ')}`);
    } else {
      btn.classList.add('block');
      btn.tabIndex = -1;
      btn.setAttribute('aria-label', 'Casilla bloqueada');
    }

    boardEl.appendChild(btn);
    cellEls.push(btn);
  }
  syncBoard();
}

function renderRunCombosRow(dirSymbol: string, run: KakuroRun, board: Uint8Array): HTMLDivElement {
  const row = document.createElement('div');
  row.className = 'kk-combo-row';

  const label = document.createElement('span');
  label.className = 'kk-combo-label';
  label.textContent = `${dirSymbol} ${run.sum} (${run.cells.length})`;
  row.appendChild(label);

  const listEl = document.createElement('div');
  listEl.className = 'kk-combo-list';

  let placedMask = 0;
  for (let i = 0; i < run.cells.length; i++) {
    const v = board[run.cells[i]];
    if (v >= 1 && v <= 9) placedMask |= 1 << (v - 1);
  }

  const combos = getValidCombos(run.cells.length, run.sum, 0, placedMask);
  if (combos.length === 0) {
    const none = document.createElement('span');
    none.className = 'kk-combo-none';
    none.textContent = 'Sin combinación compatible';
    listEl.appendChild(none);
  } else {
    for (const combo of combos) {
      const chip = document.createElement('span');
      chip.className = 'kk-combo-chip';
      for (let j = 0; j < combo.length; j++) {
        if (j > 0) chip.appendChild(document.createTextNode('+'));
        const d = combo[j];
        if (placedMask & (1 << (d - 1))) {
          const mark = document.createElement('span');
          mark.className = 'used-digit';
          mark.textContent = String(d);
          chip.appendChild(mark);
        } else {
          chip.appendChild(document.createTextNode(String(d)));
        }
      }
      listEl.appendChild(chip);
    }
  }

  row.appendChild(listEl);
  return row;
}

function renderCombosPanel(): void {
  if (!combosOpen) return;
  combosPanelEl.innerHTML = '';
  if (!state || state.selected === null || !state.puzzle.isWhite[state.selected]) {
    const p = document.createElement('p');
    p.className = 'kk-combos-empty';
    p.textContent = 'Selecciona una casilla para ver sus combinaciones.';
    combosPanelEl.appendChild(p);
    return;
  }
  const aRun = state.puzzle.runs[state.puzzle.acrossRunOf[state.selected]];
  const dRun = state.puzzle.runs[state.puzzle.downRunOf[state.selected]];
  combosPanelEl.append(
    renderRunCombosRow('→', aRun, state.board),
    renderRunCombosRow('↓', dRun, state.board)
  );
}

function syncBoard(): void {
  if (!state) return;
  const { puzzle, board, notes, selected } = state;
  const ev = evaluateKakuro(puzzle, board);

  const selAcrossRun = selected !== null && puzzle.isWhite[selected] ? puzzle.acrossRunOf[selected] : -1;
  const selDownRun = selected !== null && puzzle.isWhite[selected] ? puzzle.downRunOf[selected] : -1;
  const selAcrossClue = selAcrossRun >= 0 ? puzzle.runs[selAcrossRun].clueIdx : -1;
  const selDownClue = selDownRun >= 0 ? puzzle.runs[selDownRun].clueIdx : -1;

  for (let i = 0; i < cellEls.length; i++) {
    const el = cellEls[i];
    if (puzzle.isWhite[i]) {
      const val = board[i];
      const nMask = notes[i];
      const renderKey = val > 0 ? `v:${val}` : nMask > 0 ? `n:${nMask}` : '';

      if (el.dataset.rk !== renderKey) {
        el.innerHTML = '';
        if (val > 0) {
          const sp = document.createElement('span');
          sp.className = 'kk-value';
          sp.textContent = String(val);
          el.appendChild(sp);
        } else if (nMask > 0) {
          const ng = document.createElement('div');
          ng.className = 'kk-notes';
          for (let d = 1; d <= 9; d++) {
            const ns = document.createElement('span');
            ns.textContent = String(d);
            if (nMask & (1 << (d - 1))) ns.classList.add('on');
            ng.appendChild(ns);
          }
          el.appendChild(ng);
        }
        el.dataset.rk = renderKey;
      }

      const inActiveRun =
        selAcrossRun >= 0 &&
        i !== selected &&
        (puzzle.acrossRunOf[i] === selAcrossRun || puzzle.downRunOf[i] === selDownRun);

      el.classList.toggle('selected', selected === i);
      el.classList.toggle('in-run', inActiveRun);
      el.classList.toggle('conflict', ev.cellConflict[i] === 1 && ev.cellDuplicate[i] === 0);
      el.classList.toggle('dup', ev.cellDuplicate[i] === 1);
      el.classList.toggle('hinted', activeHint !== null && activeHint.index === i);
      el.classList.toggle('fix', activeHint !== null && activeHint.index === i && activeHint.type === 'fix');
    } else if (puzzle.acrossClue[i] >= 0 || puzzle.downClue[i] >= 0) {
      el.classList.toggle('active-across', i === selAcrossClue);
      el.classList.toggle('active-down', i === selDownClue);
      el.classList.toggle('exact-across', puzzle.acrossClue[i] >= 0 && ev.clueAcrossStatus[i] === 1);
      el.classList.toggle('error-across', puzzle.acrossClue[i] >= 0 && ev.clueAcrossStatus[i] === 2);
      el.classList.toggle('exact-down', puzzle.downClue[i] >= 0 && ev.clueDownStatus[i] === 1);
      el.classList.toggle('error-down', puzzle.downClue[i] >= 0 && ev.clueDownStatus[i] === 2);
    }
  }

  // Dim numpad digits already placed elsewhere in the active across or down run
  let runUsedMask = 0;
  if (selAcrossRun >= 0 && selected !== null) {
    const aCells = puzzle.runs[selAcrossRun].cells;
    for (let j = 0; j < aCells.length; j++) {
      const idx = aCells[j];
      if (idx !== selected && board[idx] > 0) runUsedMask |= 1 << (board[idx] - 1);
    }
    const dCells = puzzle.runs[selDownRun].cells;
    for (let j = 0; j < dCells.length; j++) {
      const idx = dCells[j];
      if (idx !== selected && board[idx] > 0) runUsedMask |= 1 << (board[idx] - 1);
    }
  }
  for (let d = 1; d <= 9; d++) {
    numpadBtns[d - 1]?.classList.toggle('in-active-run', !notesMode && (runUsedMask & (1 << (d - 1))) !== 0);
  }

  filledBadgeEl.textContent = `${ev.filledCount} / ${puzzle.whiteCount}`;
  runsLabelEl.textContent = `Sumas: ${ev.solvedRuns} / ${puzzle.runs.length}`;
  renderCombosPanel();

  if (ev.solved && !state.solved) {
    state.solved = true;
    stopTimer();
    const secs = getElapsedSeconds();
    timerEl.textContent = formatTime(secs);
    winStatsEl.textContent = `${DIFFICULTIES[state.difficulty].label} · ${formatTime(secs)} · ${puzzle.runs.length} sumas`;
    updateHistoryButtons();
    window.setTimeout(() => {
      if (state && state.solved) winOverlayEl.classList.add('show');
    }, 240);
  }
}

function clearPeerNotes(cellIdx: number, digit: number): void {
  if (!state) return;
  const bit = ~(1 << (digit - 1));
  const aRun = state.puzzle.runs[state.puzzle.acrossRunOf[cellIdx]];
  const dRun = state.puzzle.runs[state.puzzle.downRunOf[cellIdx]];
  for (let j = 0; j < aRun.cells.length; j++) {
    const idx = aRun.cells[j];
    if (idx !== cellIdx) state.notes[idx] &= bit;
  }
  for (let j = 0; j < dRun.cells.length; j++) {
    const idx = dRun.cells[j];
    if (idx !== cellIdx) state.notes[idx] &= bit;
  }
}

function handleDigitInput(digit: number): void {
  if (!state || state.solved || state.selected === null) return;
  const idx = state.selected;
  if (!state.puzzle.isWhite[idx]) return;

  if (notesMode) {
    if (state.board[idx] > 0) return;
    const bit = 1 << (digit - 1);
    state.notes[idx] ^= bit;
    activeHint = null;
    pushHistory();
    syncBoard();
    return;
  }

  const next = state.board[idx] === digit ? 0 : digit;
  state.board[idx] = next;
  if (next > 0) {
    state.notes[idx] = 0;
    clearPeerNotes(idx, next);
  }
  activeHint = null;
  pushHistory();
  syncBoard();
}

function handleErase(): void {
  if (!state || state.solved || state.selected === null) return;
  const idx = state.selected;
  if (!state.puzzle.isWhite[idx]) return;
  if (state.board[idx] === 0 && state.notes[idx] === 0) return;
  if (state.board[idx] > 0) state.board[idx] = 0;
  else state.notes[idx] = 0;
  activeHint = null;
  pushHistory();
  syncBoard();
}

function triggerHint(): void {
  if (!state || state.solved) return;
  const hint = getKakuroHint(state.puzzle, state.board);
  if (!hint) {
    showToast('No hay pistas pendientes.');
    return;
  }
  activeHint = hint;
  state.selected = hint.index;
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
  setCombosOpen(false);

  const trimmed = rawSeed.trim();
  const seedNum = trimmed ? parseSeed(trimmed) : randomSeed();
  const seedLabel = trimmed || String(seedNum);
  const cfg = DIFFICULTIES[diff];

  startMenuEl.classList.add('hidden');
  gameAreaEl.classList.remove('hidden');
  seedLabelEl.textContent = seedLabel;
  diffTagEl.textContent = `${cfg.label.toUpperCase()} · ${cfg.playable}×${cfg.playable}`;
  loadingVeilEl.classList.add('show');

  pendingGenTimeout = window.setTimeout(() => {
    pendingGenTimeout = null;
    const puzzle = generateKakuroPuzzle(seedNum, diff);
    const gridN = puzzle.size * puzzle.size;
    const emptyBoard = new Uint8Array(gridN);
    const emptyNotes = new Uint16Array(gridN);
    const firstWhite = puzzle.whiteIndices.length > 0 ? puzzle.whiteIndices[0] : null;
    state = {
      seedNum,
      seedLabel,
      difficulty: diff,
      puzzle,
      board: emptyBoard,
      notes: emptyNotes,
      selected: firstWhite,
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
  const gridN = state.puzzle.size * state.puzzle.size;
  const emptyBoard = new Uint8Array(gridN);
  const emptyNotes = new Uint16Array(gridN);
  activeHint = null;
  state.board = emptyBoard;
  state.notes = emptyNotes;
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
  setCombosOpen(false);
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
      const expectedLen = state.puzzle.size * state.puzzle.size;
      if (cp.board.length !== expectedLen || cp.notes.length !== expectedLen) {
        showToast('Checkpoint incompatible con el tablero actual.');
        return;
      }
      state.board = Uint8Array.from(cp.board);
      state.notes = Uint16Array.from(cp.notes);
      state.elapsedBeforeLoad = cp.elapsedTime;
      state.solved = false;
      activeHint = null;
      state.history = [snapshot()];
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
  createHeader({ showBackButton: true, title: 'Kakuro' });
  renderDiffMenu();
  buildNumpad();
  updateCheckpointButtons();

  notesToggleBtnEl.addEventListener('click', () => setNotesMode(!notesMode));
  eraseBtnEl.addEventListener('click', handleErase);
  combosToggleBtnEl.addEventListener('click', () => setCombosOpen(!combosOpen));

  startGameBtnEl.addEventListener('click', () => startNewGame(selectedDifficulty, menuSeedInputEl.value));
  menuSeedInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') startNewGame(selectedDifficulty, menuSeedInputEl.value);
  });
  menuHelpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpCloseBtnEl.addEventListener('click', () => helpModalEl.classList.remove('show'));

  boardEl.addEventListener('click', (e) => {
    if (!state) return;
    const cell = (e.target as HTMLElement).closest('.kk-cell.white') as HTMLButtonElement | null;
    if (!cell || cell.dataset.idx === undefined) return;
    const idx = Number(cell.dataset.idx);
    if (!state.puzzle.isWhite[idx]) return;
    state.selected = idx;
    syncBoard();
  });

  undoBtnEl.addEventListener('click', undoMove);
  redoBtnEl.addEventListener('click', redoMove);
  hintBtnEl.addEventListener('click', triggerHint);
  restartBtnEl.addEventListener('click', () =>
    showConfirmModal('Reiniciar partida', 'Se borrarán todos los números y notas.', restartCurrentGame)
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
      board: Array.from(state.board),
      notes: Array.from(state.notes),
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
    if (lower === 'n') {
      e.preventDefault();
      setNotesMode(!notesMode);
      return;
    }
    if (lower === 'h') {
      e.preventDefault();
      triggerHint();
      return;
    }

    const n = state.puzzle.size;
    let dr = 0;
    let dc = 0;
    if (e.key === 'ArrowUp') dr = -1;
    else if (e.key === 'ArrowDown') dr = 1;
    else if (e.key === 'ArrowLeft') dc = -1;
    else if (e.key === 'ArrowRight') dc = 1;

    if (dr !== 0 || dc !== 0) {
      e.preventDefault();
      const base = state.selected ?? (state.puzzle.whiteIndices[0] ?? 0);
      let r = Math.floor(base / n);
      let c = base % n;
      for (let step = 0; step < n * n; step++) {
        c += dc;
        r += dr;
        if (dc !== 0) {
          if (c < 0) { c = n - 1; r = (r - 1 + n) % n; }
          else if (c >= n) { c = 0; r = (r + 1) % n; }
        }
        if (dr !== 0) {
          if (r < 0) { r = n - 1; c = (c - 1 + n) % n; }
          else if (r >= n) { r = 0; c = (c + 1) % n; }
        }
        const nextIdx = r * n + c;
        if (state.puzzle.isWhite[nextIdx]) {
          state.selected = nextIdx;
          syncBoard();
          break;
        }
      }
      return;
    }

    if (/^[1-9]$/.test(e.key)) {
      e.preventDefault();
      handleDigitInput(Number(e.key));
      return;
    }

    if (e.key === 'Backspace' || e.key === 'Delete' || e.key === '0') {
      e.preventDefault();
      handleErase();
    }
  });
}

document.addEventListener('DOMContentLoaded', init);
