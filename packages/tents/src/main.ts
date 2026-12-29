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
  TentsCell,
  TentsHint,
  TentsPuzzle,
  evaluateTents,
  generateTentsPuzzle,
  getTentsHint,
} from './core';
import { parseSeed, randomSeed } from './rng';

const CHECKPOINTS_KEY = 'sourceplay-tents-checkpoints-v1';
const MAX_HISTORY = 150;
const SVG_NS = 'http://www.w3.org/2000/svg';

interface Checkpoint {
  id: number;
  name: string;
  dateStr: string;
  seedNum: number;
  seedLabel: string;
  difficulty: DifficultyKey;
  board: TentsCell[];
  elapsedTime: number;
}

interface GameState {
  seedNum: number;
  seedLabel: string;
  difficulty: DifficultyKey;
  puzzle: TentsPuzzle;
  board: TentsCell[];
  cursor: number | null;
  solved: boolean;
  startTime: number;
  elapsedBeforeLoad: number;
  history: TentsCell[][];
  historyIndex: number;
}

let selectedDifficulty: DifficultyKey = 'medio';
let activeTool: 'tent' | 'grass' = 'tent';
let state: GameState | null = null;
let activeHint: TentsHint | null = null;
let timerInterval: number | null = null;
let pendingGenTimeout: number | null = null;
let confirmAction: (() => void) | null = null;
let cellEls: HTMLButtonElement[] = [];
let rowClueEls: HTMLButtonElement[] = [];
let colClueEls: HTMLButtonElement[] = [];

function makeTreeSvg(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'tn-svg');
  svg.setAttribute('aria-hidden', 'true');
  const trunk = document.createElementNS(SVG_NS, 'rect');
  trunk.setAttribute('x', '10');
  trunk.setAttribute('y', '16');
  trunk.setAttribute('width', '4');
  trunk.setAttribute('height', '6');
  trunk.setAttribute('rx', '1');
  trunk.setAttribute('fill', '#6B4F35');
  svg.appendChild(trunk);
  const crown = document.createElementNS(SVG_NS, 'polygon');
  crown.setAttribute('points', '12,2.5 20.5,14 16,14 19,18 5,18 8,14 3.5,14');
  crown.setAttribute('fill', 'var(--tn-tree-fill)');
  crown.setAttribute('stroke', 'var(--ink)');
  crown.setAttribute('stroke-width', '1.4');
  crown.setAttribute('stroke-linejoin', 'round');
  svg.appendChild(crown);
  return svg;
}

function makeTentSvg(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'tn-svg');
  svg.setAttribute('aria-hidden', 'true');
  const body = document.createElementNS(SVG_NS, 'polygon');
  body.setAttribute('points', '12,4 21,20 3,20');
  body.setAttribute('fill', 'var(--tn-tent-fill)');
  body.setAttribute('stroke', 'var(--ink)');
  body.setAttribute('stroke-width', '1.7');
  body.setAttribute('stroke-linejoin', 'round');
  svg.appendChild(body);
  const door = document.createElementNS(SVG_NS, 'polygon');
  door.setAttribute('points', '12,12.5 15.2,20 8.8,20');
  door.setAttribute('fill', '#211F1A');
  svg.appendChild(door);
  return svg;
}

function makeGrassSvg(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'tn-grass-tuft');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(SVG_NS, 'path');
  p.setAttribute('d', 'M6 19c1-4 1.8-8 2-10M12 19V7M18 19c-1-4-1.8-8-2-10');
  p.setAttribute('fill', 'none');
  p.setAttribute('stroke', 'var(--tn-grass-mark)');
  p.setAttribute('stroke-width', '2.4');
  p.setAttribute('stroke-linecap', 'round');
  svg.appendChild(p);
  return svg;
}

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
const tentsBadgeEl = getEl<HTMLElement>('tentsBadge');
const diffTagEl = getEl<HTMLElement>('diffTag');
const toolTentBtnEl = getEl<HTMLButtonElement>('toolTentBtn');
const toolGrassBtnEl = getEl<HTMLButtonElement>('toolGrassBtn');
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
const treesLabelEl = getEl<HTMLElement>('treesLabel');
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
      typeof (item as Checkpoint).name === 'string' &&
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

function setTool(tool: 'tent' | 'grass'): void {
  activeTool = tool;
  toolTentBtnEl.classList.toggle('active', tool === 'tent');
  toolTentBtnEl.setAttribute('aria-pressed', String(tool === 'tent'));
  toolGrassBtnEl.classList.toggle('active', tool === 'grass');
  toolGrassBtnEl.setAttribute('aria-pressed', String(tool === 'grass'));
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

function autoGrassLine(axis: 'row' | 'col', index: number): void {
  if (!state || state.solved) return;
  const n = state.puzzle.size;
  const ev = evaluateTents(state.puzzle, state.board);
  const status = axis === 'row' ? ev.rowStatus[index] : ev.colStatus[index];
  if (status !== 0) return;
  let changed = false;
  for (let k = 0; k < n; k++) {
    const idx = axis === 'row' ? index * n + k : k * n + index;
    if (state.puzzle.trees[idx] === 0 && state.board[idx] === 0) {
      state.board[idx] = 2;
      changed = true;
    }
  }
  if (changed) {
    activeHint = null;
    pushHistory();
    syncBoard();
  }
}

function buildBoardDom(): void {
  if (!state) return;
  const { size: n, trees, rowClues, colClues } = state.puzzle;
  boardEl.style.setProperty('--tn-size', String(n));
  boardEl.innerHTML = '';
  cellEls = [];
  rowClueEls = [];
  colClueEls = [];

  const corner = document.createElement('div');
  corner.className = 'tn-corner';
  boardEl.appendChild(corner);

  for (let c = 0; c < n; c++) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'tn-clue';
    btn.textContent = String(colClues[c]);
    btn.dataset.col = String(c);
    btn.setAttribute('aria-label', `Columna ${c + 1}: ${colClues[c]} tiendas`);
    btn.addEventListener('click', () => autoGrassLine('col', c));
    boardEl.appendChild(btn);
    colClueEls.push(btn);
  }

  for (let r = 0; r < n; r++) {
    const rbtn = document.createElement('button');
    rbtn.type = 'button';
    rbtn.className = 'tn-clue';
    rbtn.textContent = String(rowClues[r]);
    rbtn.dataset.row = String(r);
    rbtn.setAttribute('aria-label', `Fila ${r + 1}: ${rowClues[r]} tiendas`);
    rbtn.addEventListener('click', () => autoGrassLine('row', r));
    boardEl.appendChild(rbtn);
    rowClueEls.push(rbtn);

    for (let c = 0; c < n; c++) {
      const idx = r * n + c;
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'tn-cell';
      cell.dataset.idx = String(idx);
      cell.setAttribute('role', 'gridcell');
      if (trees[idx] === 1) {
        cell.classList.add('tree');
        cell.tabIndex = -1;
        cell.appendChild(makeTreeSvg());
        cell.setAttribute('aria-label', `Árbol en fila ${r + 1}, columna ${c + 1}`);
      } else {
        cell.setAttribute('aria-label', `Fila ${r + 1}, columna ${c + 1}`);
      }
      boardEl.appendChild(cell);
      cellEls.push(cell);
    }
  }
  syncBoard();
}

function syncBoard(): void {
  if (!state) return;
  const ev = evaluateTents(state.puzzle, state.board);
  for (let i = 0; i < state.puzzle.size; i++) {
    rowClueEls[i].classList.toggle('exact', ev.rowStatus[i] === 0);
    rowClueEls[i].classList.toggle('over', ev.rowStatus[i] === 1);
    colClueEls[i].classList.toggle('exact', ev.colStatus[i] === 0);
    colClueEls[i].classList.toggle('over', ev.colStatus[i] === 1);
  }
  for (let i = 0; i < cellEls.length; i++) {
    if (state.puzzle.trees[i] === 1) continue;
    const el = cellEls[i];
    const val = state.board[i];
    if (el.dataset.val !== String(val)) {
      el.innerHTML = '';
      if (val === 1) el.appendChild(makeTentSvg());
      else if (val === 2) el.appendChild(makeGrassSvg());
      el.dataset.val = String(val);
    }
    el.classList.toggle('grass', val === 2);
    el.classList.toggle('conflict', ev.tentConflicts[i] === 1);
    el.classList.toggle('cursor', state.cursor === i);
    el.classList.toggle('hinted', activeHint !== null && activeHint.index === i);
    el.classList.toggle('remove', activeHint !== null && activeHint.index === i && activeHint.type === 'remove');
  }
  tentsBadgeEl.textContent = `Tiendas: ${ev.tentCount}/${state.puzzle.treeCount}`;
  treesLabelEl.textContent = `Árboles: ${state.puzzle.treeCount}`;

  if (ev.solved && !state.solved) {
    state.solved = true;
    stopTimer();
    const secs = getElapsedSeconds();
    timerEl.textContent = formatTime(secs);
    winStatsEl.textContent = `${DIFFICULTIES[state.difficulty].label} · ${formatTime(secs)} · ${state.puzzle.treeCount} tiendas`;
    updateHistoryButtons();
    window.setTimeout(() => {
      if (state && state.solved) winOverlayEl.classList.add('show');
    }, 240);
  }
}

function applyCellAction(idx: number, mode: 'tent' | 'grass'): void {
  if (!state || state.solved || state.puzzle.trees[idx] === 1) return;
  const cur = state.board[idx];
  const next: TentsCell = mode === 'tent' ? (cur === 1 ? 0 : 1) : cur === 2 ? 0 : 2;
  if (next === cur) return;
  state.board[idx] = next;
  state.cursor = idx;
  activeHint = null;
  pushHistory();
  syncBoard();
}

function triggerHint(): void {
  if (!state || state.solved) return;
  const hint = getTentsHint(state.puzzle, state.board);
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
  setTool('tent');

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
    const puzzle = generateTentsPuzzle(seedNum, diff);
    const empty = new Array<TentsCell>(puzzle.size * puzzle.size).fill(0);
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
  const empty = new Array<TentsCell>(state.puzzle.size * state.puzzle.size).fill(0);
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
      state.board = cp.board.slice() as TentsCell[];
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
  createHeader({ showBackButton: true, title: 'Tiendas y Árboles' });
  renderDiffMenu();
  loadCpBtnEl.disabled = getCheckpoints().length === 0;

  toolTentBtnEl.addEventListener('click', () => setTool('tent'));
  toolGrassBtnEl.addEventListener('click', () => setTool('grass'));
  startGameBtnEl.addEventListener('click', () => startNewGame(selectedDifficulty, menuSeedInputEl.value));
  menuSeedInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') startNewGame(selectedDifficulty, menuSeedInputEl.value);
  });
  menuHelpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpCloseBtnEl.addEventListener('click', () => helpModalEl.classList.remove('show'));

  boardEl.addEventListener('click', (e) => {
    const cell = (e.target as HTMLElement).closest('.tn-cell') as HTMLButtonElement | null;
    if (!cell || cell.dataset.idx === undefined) return;
    applyCellAction(Number(cell.dataset.idx), activeTool);
  });
  boardEl.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const cell = (e.target as HTMLElement).closest('.tn-cell') as HTMLButtonElement | null;
    if (!cell || cell.dataset.idx === undefined) return;
    applyCellAction(Number(cell.dataset.idx), 'grass');
  });

  undoBtnEl.addEventListener('click', undoMove);
  redoBtnEl.addEventListener('click', redoMove);
  hintBtnEl.addEventListener('click', triggerHint);
  restartBtnEl.addEventListener('click', () =>
    showConfirmModal('Reiniciar partida', 'Se borrarán todas las tiendas colocadas.', restartCurrentGame)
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
      let idx = state.cursor ?? 0;
      let r = Math.floor(idx / n);
      let c = idx % n;
      for (let s = 0; s < n; s++) {
        r = (r + dr + n) % n;
        c = (c + dc + n) % n;
        if (state.puzzle.trees[r * n + c] === 0) { state.cursor = r * n + c; syncBoard(); break; }
      }
      return;
    }

    if (state.cursor !== null) {
      if (e.key === ' ' || lower === 't') { e.preventDefault(); applyCellAction(state.cursor, 'tent'); }
      else if (lower === 'g') { e.preventDefault(); applyCellAction(state.cursor, 'grass'); }
    }
  });
}

document.addEventListener('DOMContentLoaded', init);
