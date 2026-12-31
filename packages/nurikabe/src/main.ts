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
  NurikabeCell,
  NurikabeHint,
  NurikabePuzzle,
  evaluateNurikabe,
  generateNurikabePuzzle,
  getNurikabeHint,
} from './core';
import { parseSeed, randomSeed } from './rng';

const CHECKPOINTS_KEY = 'sourceplay-nurikabe-checkpoints-v1';
const MAX_HISTORY = 150;
const SVG_NS = 'http://www.w3.org/2000/svg';

type ToolMode = 'cycle' | 'sea' | 'land';

interface Checkpoint {
  id: number;
  name: string;
  dateStr: string;
  seedNum: number;
  seedLabel: string;
  difficulty: DifficultyKey;
  board: NurikabeCell[];
  elapsedTime: number;
}

interface GameState {
  seedNum: number;
  seedLabel: string;
  difficulty: DifficultyKey;
  puzzle: NurikabePuzzle;
  board: NurikabeCell[];
  cursor: number | null;
  solved: boolean;
  startTime: number;
  elapsedBeforeLoad: number;
  history: NurikabeCell[][];
  historyIndex: number;
}

let selectedDifficulty: DifficultyKey = 'medio';
let activeTool: ToolMode = 'cycle';
let state: GameState | null = null;
let activeHint: NurikabeHint | null = null;
let timerInterval: number | null = null;
let pendingGenTimeout: number | null = null;
let confirmAction: (() => void) | null = null;
let cellEls: HTMLButtonElement[] = [];

// Drag-paint state (1 drag gesture = 1 undo step)
let isDragging = false;
let dragPointerId: number | null = null;
let dragPaintValue: NurikabeCell = 0;
let dragChanged = false;
let lastDraggedIdx = -1;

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
const progressBadgeEl = getEl<HTMLElement>('progressBadge');
const diffTagEl = getEl<HTMLElement>('diffTag');
const toolCycleBtnEl = getEl<HTMLButtonElement>('toolCycleBtn');
const toolSeaBtnEl = getEl<HTMLButtonElement>('toolSeaBtn');
const toolLandBtnEl = getEl<HTMLButtonElement>('toolLandBtn');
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
const countsLabelEl = getEl<HTMLElement>('countsLabel');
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

function makeCheckSvg(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('class', 'nk-clue-check');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2.6');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const poly = document.createElementNS(SVG_NS, 'polyline');
  poly.setAttribute('points', '2.5 8.5 6.2 12.2 13.5 4');
  svg.appendChild(poly);
  return svg;
}

function makeLandDotEl(): HTMLSpanElement {
  const s = document.createElement('span');
  s.className = 'nk-land-dot';
  s.setAttribute('aria-hidden', 'true');
  return s;
}

function isValidCellVal(v: unknown): v is NurikabeCell {
  return v === 0 || v === 1 || v === 2;
}

function isCheckpointList(v: unknown): v is Checkpoint[] {
  if (!Array.isArray(v)) return false;
  return v.every(
    (item) =>
      typeof item === 'object' &&
      item !== null &&
      typeof (item as Checkpoint).id === 'number' &&
      typeof (item as Checkpoint).name === 'string' &&
      typeof (item as Checkpoint).dateStr === 'string' &&
      typeof (item as Checkpoint).seedNum === 'number' &&
      typeof (item as Checkpoint).difficulty === 'string' &&
      (item as Checkpoint).difficulty in DIFFICULTIES &&
      typeof (item as Checkpoint).elapsedTime === 'number' &&
      Array.isArray((item as Checkpoint).board) &&
      (item as Checkpoint).board.every(isValidCellVal)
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

function setTool(tool: ToolMode): void {
  activeTool = tool;
  toolCycleBtnEl.classList.toggle('active', tool === 'cycle');
  toolCycleBtnEl.setAttribute('aria-pressed', String(tool === 'cycle'));
  toolSeaBtnEl.classList.toggle('active', tool === 'sea');
  toolSeaBtnEl.setAttribute('aria-pressed', String(tool === 'sea'));
  toolLandBtnEl.classList.toggle('active', tool === 'land');
  toolLandBtnEl.setAttribute('aria-pressed', String(tool === 'land'));
}

function pushHistory(): void {
  if (!state) return;
  if (state.historyIndex < state.history.length - 1) {
    state.history = state.history.slice(0, state.historyIndex + 1);
  }
  state.history.push(state.board.slice());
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

function computeNextState(cur: NurikabeCell, mode: ToolMode): NurikabeCell {
  if (mode === 'cycle') {
    if (cur === 0) return 1;
    if (cur === 1) return 2;
    return 0;
  }
  if (mode === 'sea') return cur === 1 ? 0 : 1;
  return cur === 2 ? 0 : 2;
}

function computeOppositeState(cur: NurikabeCell, mode: ToolMode): NurikabeCell {
  if (mode === 'cycle') {
    if (cur === 0) return 2;
    if (cur === 2) return 1;
    return 0;
  }
  if (mode === 'sea') return cur === 2 ? 0 : 2;
  return cur === 1 ? 0 : 1;
}

function buildBoardDom(): void {
  if (!state) return;
  const { size: n, clues } = state.puzzle;
  boardEl.style.setProperty('--nk-size', String(n));
  boardEl.innerHTML = '';
  cellEls = [];

  for (let i = 0; i < n * n; i++) {
    const r = Math.floor(i / n);
    const c = i % n;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'nk-cell';
    btn.dataset.idx = String(i);
    btn.setAttribute('role', 'gridcell');

    if (clues[i] > 0) {
      btn.classList.add('clue');
      btn.tabIndex = -1;
      const num = document.createElement('span');
      num.className = 'nk-clue-num';
      num.textContent = String(clues[i]);
      btn.appendChild(num);
      btn.appendChild(makeCheckSvg());
      btn.setAttribute('aria-label', `Isla de tamaño ${clues[i]}, fila ${r + 1}, columna ${c + 1}`);
    } else {
      btn.setAttribute('aria-label', `Fila ${r + 1}, columna ${c + 1}`);
    }

    boardEl.appendChild(btn);
    cellEls.push(btn);
  }
  syncBoard();
}

function getEffectiveState(i: number): NurikabeCell {
  if (!state) return 0;
  return state.puzzle.clues[i] > 0 ? 2 : state.board[i];
}

function syncBoard(): void {
  if (!state) return;
  const ev = evaluateNurikabe(state.puzzle, state.board);

  // If player solved with remaining neutral cells, auto-fill them as sea
  if (ev.solved && !state.solved) {
    for (let i = 0; i < state.board.length; i++) {
      if (state.puzzle.clues[i] === 0 && state.board[i] === 0) {
        state.board[i] = 1;
      }
    }
    state.solved = true;
    stopTimer();
    const secs = getElapsedSeconds();
    timerEl.textContent = formatTime(secs);
    winStatsEl.textContent = `${DIFFICULTIES[state.difficulty].label} · ${formatTime(secs)} · ${state.puzzle.clueCount} islas`;
    updateHistoryButtons();
    window.setTimeout(() => {
      if (state && state.solved) winOverlayEl.classList.add('show');
    }, 280);
  }

  const n = state.puzzle.size;
  const { clues } = state.puzzle;

  for (let i = 0; i < cellEls.length; i++) {
    const el = cellEls[i];
    const clue = clues[i];
    const eff = getEffectiveState(i);
    const r = Math.floor(i / n);
    const c = i % n;

    // Coastline seams: crisp ink edge between sea (1) and land (2)
    let seamT = false;
    let seamR = false;
    let seamB = false;
    let seamL = false;
    if (eff === 1 || eff === 2) {
      const opp: NurikabeCell = eff === 1 ? 2 : 1;
      if (r > 0 && getEffectiveState(i - n) === opp) seamT = true;
      if (r + 1 < n && getEffectiveState(i + n) === opp) seamB = true;
      if (c > 0 && getEffectiveState(i - 1) === opp) seamL = true;
      if (c + 1 < n && getEffectiveState(i + 1) === opp) seamR = true;
    }

    el.classList.toggle('seam-t', seamT);
    el.classList.toggle('seam-r', seamR);
    el.classList.toggle('seam-b', seamB);
    el.classList.toggle('seam-l', seamL);

    if (clue > 0) {
      const status = ev.clueStatus[i];
      el.classList.toggle('exact', status === 1);
      el.classList.toggle('conflict', status === 2 || ev.landConflicts[i] === 1);
      el.classList.toggle('cursor', !state.solved && state.cursor === i);
      continue;
    }

    const val = state.board[i];
    if (el.dataset.val !== String(val)) {
      el.innerHTML = '';
      if (val === 2) el.appendChild(makeLandDotEl());
      el.dataset.val = String(val);
      const stateText = val === 1 ? 'mar' : val === 2 ? 'tierra' : 'vacía';
      el.setAttribute('aria-label', `Fila ${r + 1}, columna ${c + 1}: ${stateText}`);
    }

    el.classList.toggle('sea', val === 1);
    el.classList.toggle('land', val === 2);
    el.classList.toggle(
      'conflict',
      ev.poolConflicts[i] === 1 || ev.landConflicts[i] === 1 || ev.seaConflicts[i] === 1
    );
    el.classList.toggle('cursor', !state.solved && state.cursor === i);

    const isHinted = activeHint !== null && activeHint.index === i;
    el.classList.toggle('hinted', isHinted);
    el.classList.toggle('hint-sea', isHinted && activeHint!.value === 1);
    el.classList.toggle('hint-land', isHinted && activeHint!.value === 2);
  }

  const finalLand = state.solved ? state.puzzle.totalLand : ev.landCount;
  const finalCompleted = state.solved ? state.puzzle.clueCount : ev.completedIslands;
  progressBadgeEl.textContent = `Islas: ${finalCompleted}/${state.puzzle.clueCount}`;
  countsLabelEl.textContent = `Tierra: ${finalLand}/${state.puzzle.totalLand}`;
}

function applySingleCell(idx: number, next: NurikabeCell): void {
  if (!state || state.solved || state.puzzle.clues[idx] > 0) return;
  if (state.board[idx] === next) return;
  state.board[idx] = next;
  state.cursor = idx;
  activeHint = null;
  pushHistory();
  syncBoard();
}

function cellIdxFromPoint(x: number, y: number): number | null {
  const hit = document.elementFromPoint(x, y) as HTMLElement | null;
  if (!hit) return null;
  const cell = hit.closest('.nk-cell') as HTMLButtonElement | null;
  if (!cell || cell.dataset.idx === undefined) return null;
  return Number(cell.dataset.idx);
}

function handlePointerDown(e: PointerEvent): void {
  if (!state || state.solved) return;
  if (e.button !== 0 && e.pointerType === 'mouse') return;
  const cell = (e.target as HTMLElement).closest('.nk-cell') as HTMLButtonElement | null;
  if (!cell || cell.dataset.idx === undefined) return;
  const idx = Number(cell.dataset.idx);
  state.cursor = idx;

  if (state.puzzle.clues[idx] > 0) {
    syncBoard();
    return;
  }

  e.preventDefault();
  isDragging = true;
  dragPointerId = e.pointerId;
  dragChanged = false;
  lastDraggedIdx = idx;
  dragPaintValue = computeNextState(state.board[idx], activeTool);

  if (state.board[idx] !== dragPaintValue) {
    state.board[idx] = dragPaintValue;
    dragChanged = true;
    activeHint = null;
  }

  try {
    boardEl.setPointerCapture(e.pointerId);
  } catch {
    // Some browsers/synthetic events may reject capture
  }
  syncBoard();
}

function handlePointerMove(e: PointerEvent): void {
  if (!isDragging || !state || state.solved) return;
  if (dragPointerId !== null && e.pointerId !== dragPointerId) return;
  const idx = cellIdxFromPoint(e.clientX, e.clientY);
  if (idx === null || idx === lastDraggedIdx) return;
  lastDraggedIdx = idx;
  state.cursor = idx;
  if (state.puzzle.clues[idx] > 0) return;

  if (state.board[idx] !== dragPaintValue) {
    state.board[idx] = dragPaintValue;
    dragChanged = true;
    activeHint = null;
    syncBoard();
  }
}

function finishDrag(e?: PointerEvent): void {
  if (!isDragging) return;
  if (e && dragPointerId !== null && e.pointerId !== dragPointerId) return;
  const pid = dragPointerId;
  isDragging = false;
  dragPointerId = null;
  lastDraggedIdx = -1;
  if (pid !== null) {
    try {
      if (boardEl.hasPointerCapture(pid)) boardEl.releasePointerCapture(pid);
    } catch {
      // Ignore release errors
    }
  }
  if (dragChanged && state) {
    pushHistory();
    dragChanged = false;
  }
}

function triggerHint(): void {
  if (!state || state.solved) return;
  const hint = getNurikabeHint(state.puzzle, state.board);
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
  finishDrag();
  stopTimer();
  clearCheckpoints();
  closeAllModals();
  activeHint = null;
  setTool('cycle');

  const trimmed = rawSeed.trim();
  const seedNum = trimmed ? parseSeed(trimmed) : randomSeed();
  const seedLabel = trimmed || String(seedNum);
  const cfg = DIFFICULTIES[diff];

  startMenuEl.classList.add('hidden');
  gameAreaEl.classList.remove('hidden');
  seedLabelEl.textContent = seedLabel;
  diffTagEl.textContent = `${cfg.label.toUpperCase()} · ${cfg.sub}`;
  progressBadgeEl.textContent = 'Islas: —';
  countsLabelEl.textContent = 'Tierra: —';
  loadingVeilEl.classList.add('show');

  pendingGenTimeout = window.setTimeout(() => {
    pendingGenTimeout = null;
    const puzzle = generateNurikabePuzzle(seedNum, diff);
    const empty = new Array<NurikabeCell>(puzzle.size * puzzle.size).fill(0);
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
  finishDrag();
  activeHint = null;
  const empty = new Array<NurikabeCell>(state.puzzle.size * state.puzzle.size).fill(0);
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
  if (pendingGenTimeout !== null) {
    clearTimeout(pendingGenTimeout);
    pendingGenTimeout = null;
  }
  finishDrag();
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
      if (cp.board.length !== state.puzzle.size * state.puzzle.size) {
        showToast('Este checkpoint no corresponde al tablero actual.');
        return;
      }
      state.board = cp.board.slice();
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
  createHeader({ showBackButton: true, title: 'Islas y Mar' });
  renderDiffMenu();
  updateCheckpointButtons();

  toolCycleBtnEl.addEventListener('click', () => setTool('cycle'));
  toolSeaBtnEl.addEventListener('click', () => setTool('sea'));
  toolLandBtnEl.addEventListener('click', () => setTool('land'));

  startGameBtnEl.addEventListener('click', () =>
    startNewGame(selectedDifficulty, menuSeedInputEl.value)
  );
  menuSeedInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') startNewGame(selectedDifficulty, menuSeedInputEl.value);
  });
  menuHelpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpCloseBtnEl.addEventListener('click', () => helpModalEl.classList.remove('show'));

  boardEl.addEventListener('pointerdown', handlePointerDown);
  boardEl.addEventListener('pointermove', handlePointerMove);
  boardEl.addEventListener('pointerup', finishDrag);
  boardEl.addEventListener('pointercancel', finishDrag);
  boardEl.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (!state || state.solved) return;
    const cell = (e.target as HTMLElement).closest('.nk-cell') as HTMLButtonElement | null;
    if (!cell || cell.dataset.idx === undefined) return;
    const idx = Number(cell.dataset.idx);
    if (state.puzzle.clues[idx] > 0) return;
    applySingleCell(idx, computeOppositeState(state.board[idx], activeTool));
  });

  undoBtnEl.addEventListener('click', undoMove);
  redoBtnEl.addEventListener('click', redoMove);
  hintBtnEl.addEventListener('click', triggerHint);
  restartBtnEl.addEventListener('click', () =>
    showConfirmModal(
      'Reiniciar partida',
      'Se borrarán todas las casillas marcadas.',
      restartCurrentGame
    )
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
  winReplayBtnEl.addEventListener('click', () =>
    startNewGame(state ? state.difficulty : selectedDifficulty, '')
  );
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

    const n = state.puzzle.size;
    let dr = 0;
    let dc = 0;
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

    const isControlBtn = t !== null && t.tagName === 'BUTTON' && !t.classList.contains('nk-cell');
    if (state.cursor !== null && !state.solved && state.puzzle.clues[state.cursor] === 0) {
      if ((e.key === ' ' || e.key === 'Enter') && !isControlBtn) {
        e.preventDefault();
        applySingleCell(state.cursor, computeNextState(state.board[state.cursor], activeTool));
      } else if (lower === 'm') {
        e.preventDefault();
        applySingleCell(state.cursor, computeNextState(state.board[state.cursor], 'sea'));
      } else if (lower === 't') {
        e.preventDefault();
        applySingleCell(state.cursor, computeNextState(state.board[state.cursor], 'land'));
      }
    }
  });
}

document.addEventListener('DOMContentLoaded', init);
