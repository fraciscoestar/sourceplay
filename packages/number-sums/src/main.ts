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
  NumberSumsHint,
  NumberSumsPuzzle,
  SumCell,
  evaluateNumberSums,
  generateNumberSumsPuzzle,
  getNumberSumsHint,
} from './core';
import { parseSeed, randomSeed } from './rng';

const CHECKPOINTS_KEY = 'sourceplay-number-sums-checkpoints-v1';
const MAX_HISTORY = 150;

interface Checkpoint {
  id: number;
  name: string;
  dateStr: string;
  seedNum: number;
  seedLabel: string;
  difficulty: DifficultyKey;
  board: SumCell[];
  elapsedTime: number;
}

interface GameState {
  seedNum: number;
  seedLabel: string;
  difficulty: DifficultyKey;
  puzzle: NumberSumsPuzzle;
  board: SumCell[];
  cursor: number | null;
  solved: boolean;
  startTime: number;
  elapsedBeforeLoad: number;
  history: SumCell[][];
  historyIndex: number;
}

let selectedDifficulty: DifficultyKey = 'medio';
let activeTool: 'keep' | 'drop' = 'keep';
let state: GameState | null = null;
let activeHint: NumberSumsHint | null = null;
let timerInterval: number | null = null;
let pendingGenTimeout: number | null = null;
let confirmAction: (() => void) | null = null;
let cellEls: HTMLButtonElement[] = [];
let rowClueEls: HTMLDivElement[] = [];
let colClueEls: HTMLDivElement[] = [];
let regBadgeEls: HTMLSpanElement[] = [];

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
const keptBadgeEl = getEl<HTMLElement>('keptBadge');
const diffTagEl = getEl<HTMLElement>('diffTag');
const toolKeepBtnEl = getEl<HTMLButtonElement>('toolKeepBtn');
const toolDropBtnEl = getEl<HTMLButtonElement>('toolDropBtn');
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

const showToast = createToast(toastEl, 2400);

function isCheckpointList(v: unknown): v is Checkpoint[] {
  if (!Array.isArray(v)) return false;
  return v.every(
    (item) =>
      typeof item === 'object' &&
      item !== null &&
      typeof (item as Checkpoint).id === 'number' &&
      typeof (item as Checkpoint).difficulty === 'string' &&
      (item as Checkpoint).difficulty in DIFFICULTIES &&
      Array.isArray((item as Checkpoint).board)
  );
}

function getCheckpoints(): Checkpoint[] {
  return safeGetStorage<Checkpoint[]>(CHECKPOINTS_KEY, isCheckpointList, []);
}

function saveCheckpoints(list: Checkpoint[]): void {
  safeSetStorage(CHECKPOINTS_KEY, list);
  loadCpBtnEl.disabled = list.length === 0;
}

function clearCheckpoints(): void {
  safeRemoveStorage(CHECKPOINTS_KEY);
  loadCpBtnEl.disabled = true;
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
    if (!state || state.solved) { stopTimer(); return; }
    timerEl.textContent = formatTime(getElapsedSeconds());
  }, 250);
}

function stopTimer(): void {
  if (timerInterval !== null) { clearInterval(timerInterval); timerInterval = null; }
}

function setTool(tool: 'keep' | 'drop'): void {
  activeTool = tool;
  toolKeepBtnEl.classList.toggle('active', tool === 'keep');
  toolKeepBtnEl.setAttribute('aria-pressed', String(tool === 'keep'));
  toolDropBtnEl.classList.toggle('active', tool === 'drop');
  toolDropBtnEl.setAttribute('aria-pressed', String(tool === 'drop'));
}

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

function buildBoardDom(): void {
  if (!state) return;
  const { size: n, digits, rowTargets, colTargets, regions, regionTargets, regionAnchors } = state.puzzle;
  boardEl.style.setProperty('--ns-size', String(n));
  boardEl.innerHTML = '';
  cellEls = [];
  rowClueEls = [];
  colClueEls = [];
  regBadgeEls = [];

  const corner = document.createElement('div');
  boardEl.appendChild(corner);

  for (let c = 0; c < n; c++) {
    const clue = document.createElement('div');
    clue.className = 'ns-clue';
    clue.textContent = String(colTargets[c]);
    boardEl.appendChild(clue);
    colClueEls.push(clue);
  }

  for (let r = 0; r < n; r++) {
    const rClue = document.createElement('div');
    rClue.className = 'ns-clue';
    rClue.textContent = String(rowTargets[r]);
    boardEl.appendChild(rClue);
    rowClueEls.push(rClue);

    for (let c = 0; c < n; c++) {
      const idx = r * n + c;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ns-cell';
      if (r === 0) btn.classList.add('outer-t');
      if (c === 0) btn.classList.add('outer-l');
      if (c === n - 1) btn.classList.add('outer-r');
      if (r === n - 1) btn.classList.add('outer-b');
      if (regions) {
        const reg = regions[idx];
        btn.classList.add(`r-${reg % 9}`);
        if (r > 0 && regions[(r - 1) * n + c] !== reg) btn.classList.add('bt');
        if (c > 0 && regions[r * n + (c - 1)] !== reg) btn.classList.add('bl');
        if (regionAnchors && regionTargets && regionAnchors[reg] === idx) {
          const badge = document.createElement('span');
          badge.className = 'ns-reg-badge';
          badge.textContent = String(regionTargets[reg]);
          btn.appendChild(badge);
          regBadgeEls[reg] = badge;
        }
      }
      const span = document.createElement('span');
      span.className = 'ns-digit';
      span.textContent = String(digits[idx]);
      btn.appendChild(span);
      btn.dataset.idx = String(idx);
      btn.setAttribute('role', 'gridcell');
      btn.setAttribute('aria-label', `Fila ${r + 1}, columna ${c + 1}, valor ${digits[idx]}`);
      boardEl.appendChild(btn);
      cellEls.push(btn);
    }
  }
  syncBoard();
}

function syncBoard(): void {
  if (!state) return;
  const ev = evaluateNumberSums(state.puzzle, state.board);
  const n = state.puzzle.size;
  for (let i = 0; i < n; i++) {
    rowClueEls[i].classList.toggle('exact', ev.rowStatus[i] === 0);
    rowClueEls[i].classList.toggle('over', ev.rowStatus[i] === 1);
    colClueEls[i].classList.toggle('exact', ev.colStatus[i] === 0);
    colClueEls[i].classList.toggle('over', ev.colStatus[i] === 1);
  }
  if (ev.regionStatus) {
    for (let id = 0; id < ev.regionStatus.length; id++) {
      const b = regBadgeEls[id];
      if (!b) continue;
      b.classList.toggle('exact', ev.regionStatus[id] === 0);
      b.classList.toggle('over', ev.regionStatus[id] === 1);
    }
  }

  let marked = 0;
  for (let i = 0; i < cellEls.length; i++) {
    const val = state.board[i];
    if (val !== 0) marked++;
    cellEls[i].classList.toggle('kept', val === 1);
    cellEls[i].classList.toggle('dropped', val === 2);
    cellEls[i].classList.toggle('cursor', state.cursor === i);
    cellEls[i].classList.toggle('hinted', activeHint !== null && activeHint.index === i);
  }
  keptBadgeEl.textContent = `Marcadas: ${marked}/${n * n}`;

  if (ev.solved && !state.solved) {
    state.solved = true;
    stopTimer();
    const secs = getElapsedSeconds();
    timerEl.textContent = formatTime(secs);
    winStatsEl.textContent = `${DIFFICULTIES[state.difficulty].label} · ${formatTime(secs)}`;
    updateHistoryButtons();
    window.setTimeout(() => {
      if (state && state.solved) winOverlayEl.classList.add('show');
    }, 240);
  }
}

function applyCellAction(idx: number, mode: 'keep' | 'drop'): void {
  if (!state || state.solved) return;
  const cur = state.board[idx];
  const next: SumCell = mode === 'keep' ? (cur === 1 ? 0 : 1) : cur === 2 ? 0 : 2;
  if (next === cur) return;
  state.board[idx] = next;
  state.cursor = idx;
  activeHint = null;
  pushHistory();
  syncBoard();
}

function triggerHint(): void {
  if (!state || state.solved) return;
  const hint = getNumberSumsHint(state.puzzle, state.board);
  if (!hint) { showToast('No hay pistas pendientes.'); return; }
  activeHint = hint;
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
  if (pendingGenTimeout !== null) { clearTimeout(pendingGenTimeout); pendingGenTimeout = null; }
  stopTimer();
  clearCheckpoints();
  closeAllModals();
  activeHint = null;
  setTool('keep');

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
    const puzzle = generateNumberSumsPuzzle(seedNum, diff);
    const empty = new Array<SumCell>(puzzle.size * puzzle.size).fill(0);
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
  const empty = new Array<SumCell>(state.puzzle.size * state.puzzle.size).fill(0);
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
  if (pendingGenTimeout !== null) { clearTimeout(pendingGenTimeout); pendingGenTimeout = null; }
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
      state.board = cp.board.slice() as SumCell[];
      state.elapsedBeforeLoad = cp.elapsedTime;
      state.solved = false;
      activeHint = null;
      state.history = [state.board.slice()];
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
  createHeader({ showBackButton: true, title: 'Sumas de Cuadrícula' });
  renderDiffMenu();
  loadCpBtnEl.disabled = getCheckpoints().length === 0;

  toolKeepBtnEl.addEventListener('click', () => setTool('keep'));
  toolDropBtnEl.addEventListener('click', () => setTool('drop'));
  startGameBtnEl.addEventListener('click', () => startNewGame(selectedDifficulty, menuSeedInputEl.value));
  menuSeedInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') startNewGame(selectedDifficulty, menuSeedInputEl.value);
  });
  menuHelpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpCloseBtnEl.addEventListener('click', () => helpModalEl.classList.remove('show'));

  boardEl.addEventListener('click', (e) => {
    const cell = (e.target as HTMLElement).closest('.ns-cell') as HTMLButtonElement | null;
    if (!cell || cell.dataset.idx === undefined) return;
    applyCellAction(Number(cell.dataset.idx), activeTool);
  });
  boardEl.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const cell = (e.target as HTMLElement).closest('.ns-cell') as HTMLButtonElement | null;
    if (!cell || cell.dataset.idx === undefined) return;
    applyCellAction(Number(cell.dataset.idx), activeTool === 'keep' ? 'drop' : 'keep');
  });

  undoBtnEl.addEventListener('click', undoMove);
  redoBtnEl.addEventListener('click', redoMove);
  hintBtnEl.addEventListener('click', triggerHint);
  restartBtnEl.addEventListener('click', () =>
    showConfirmModal('Reiniciar partida', 'Se borrarán todas tus marcas.', restartCurrentGame)
  );
  exitBtnEl.addEventListener('click', () => {
    if (state && !state.solved && state.historyIndex > 0) {
      showConfirmModal('Salir al menú', 'Se perderá el progreso actual.', exitToMenu);
    } else exitToMenu();
  });

  createCpBtnEl.addEventListener('click', () => {
    if (!state || state.solved) return;
    const list = getCheckpoints();
    if (list.length >= 3) { showToast('Límite de checkpoints alcanzado (máx. 3).'); return; }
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
      elapsedTime: getElapsedSeconds(),
    });
    saveCheckpoints(list);
    createCpOverlayEl.classList.remove('show');
    showToast('Checkpoint guardado.');
  });
  loadCpBtnEl.addEventListener('click', () => { renderCheckpointList(); loadCpOverlayEl.classList.add('show'); });
  closeLoadCpBtnEl.addEventListener('click', () => loadCpOverlayEl.classList.remove('show'));

  confirmCancelBtnEl.addEventListener('click', hideConfirmModal);
  confirmOkBtnEl.addEventListener('click', () => { const fn = confirmAction; hideConfirmModal(); if (fn) fn(); });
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
    if ((e.ctrlKey || e.metaKey) && lower === 'z') { e.preventDefault(); if (e.shiftKey) redoMove(); else undoMove(); return; }
    if ((e.ctrlKey || e.metaKey) && lower === 'y') { e.preventDefault(); redoMove(); return; }
    if (lower === 'h') { e.preventDefault(); triggerHint(); return; }

    const n = state.puzzle.size;
    let dr = 0; let dc = 0;
    if (e.key === 'ArrowUp') dr = -1;
    else if (e.key === 'ArrowDown') dr = 1;
    else if (e.key === 'ArrowLeft') dc = -1;
    else if (e.key === 'ArrowRight') dc = 1;
    if (dr !== 0 || dc !== 0) {
      e.preventDefault();
      const idx = state.cursor ?? 0;
      const r = (Math.floor(idx / n) + dr + n) % n;
      const c = (idx % n + dc + n) % n;
      state.cursor = r * n + c;
      syncBoard();
      return;
    }

    if (state.cursor !== null) {
      if (e.key === ' ' || lower === 'c') { e.preventDefault(); applyCellAction(state.cursor, 'keep'); }
      else if (lower === 'x') { e.preventDefault(); applyCellAction(state.cursor, 'drop'); }
    }
  });
}

document.addEventListener('DOMContentLoaded', init);
