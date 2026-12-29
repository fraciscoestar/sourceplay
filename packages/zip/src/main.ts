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
  ZipHint,
  ZipPuzzle,
  areOrthoNeighbors,
  generateZipPuzzle,
  getZipHint,
  isWallBetween,
  isZipSolved,
  nextExpectedCheckpoint,
} from './core';
import { parseSeed, randomSeed } from './rng';

const CHECKPOINTS_KEY = 'sourceplay-zip-checkpoints-v1';
const MAX_HISTORY = 150;
const SVG_NS = 'http://www.w3.org/2000/svg';

interface Checkpoint {
  id: number;
  name: string;
  dateStr: string;
  seedNum: number;
  seedLabel: string;
  difficulty: DifficultyKey;
  path: number[];
  elapsedTime: number;
}

interface GameState {
  seedNum: number;
  seedLabel: string;
  difficulty: DifficultyKey;
  puzzle: ZipPuzzle;
  path: number[];
  solved: boolean;
  startTime: number;
  elapsedBeforeLoad: number;
  history: number[][];
  historyIndex: number;
}

let selectedDifficulty: DifficultyKey = 'medio';
let state: GameState | null = null;
let activeHint: ZipHint | null = null;
let timerInterval: number | null = null;
let pendingGenTimeout: number | null = null;
let confirmAction: (() => void) | null = null;
let dragging = false;
let cellEls: HTMLDivElement[] = [];
let cpSlots: HTMLDivElement[] = [];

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
const zipWrapEl = getEl<HTMLDivElement>('zipWrap');
const boardEl = getEl<HTMLDivElement>('board');
const ribbonSvgEl = document.getElementById('ribbonSvg') as unknown as SVGSVGElement;
const cpLayerEl = getEl<HTMLDivElement>('cpLayer');
const loadingVeilEl = getEl<HTMLDivElement>('loadingVeil');
const undoBtnEl = getEl<HTMLButtonElement>('undoBtn');
const redoBtnEl = getEl<HTMLButtonElement>('redoBtn');
const createCpBtnEl = getEl<HTMLButtonElement>('createCheckpointBtn');
const loadCpBtnEl = getEl<HTMLButtonElement>('gameLoadCheckpointBtn');
const hintBtnEl = getEl<HTMLButtonElement>('hintBtn');
const helpBtnEl = getEl<HTMLButtonElement>('helpBtn');
const restartBtnEl = getEl<HTMLButtonElement>('restartGameBtn');
const exitBtnEl = getEl<HTMLButtonElement>('exitToMenuBtn');
const nextCpLabelEl = getEl<HTMLElement>('nextCpLabel');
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
      Array.isArray((item as Checkpoint).path)
  );
}

function getCheckpoints(): Checkpoint[] { return safeGetStorage<Checkpoint[]>(CHECKPOINTS_KEY, isCheckpointList, []); }
function saveCheckpoints(list: Checkpoint[]): void { safeSetStorage(CHECKPOINTS_KEY, list); loadCpBtnEl.disabled = list.length === 0; }
function clearCheckpoints(): void { safeRemoveStorage(CHECKPOINTS_KEY); loadCpBtnEl.disabled = true; }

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

function pushHistory(): void {
  if (!state) return;
  if (state.historyIndex < state.history.length - 1) {
    state.history = state.history.slice(0, state.historyIndex + 1);
  }
  state.history.push(state.path.slice());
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
  state.path = state.history[state.historyIndex].slice();
  activeHint = null;
  syncBoard();
  updateHistoryButtons();
}

function redoMove(): void {
  if (!state || state.solved || state.historyIndex >= state.history.length - 1) return;
  state.historyIndex++;
  state.path = state.history[state.historyIndex].slice();
  activeHint = null;
  syncBoard();
  updateHistoryButtons();
}

function buildBoardDom(): void {
  if (!state) return;
  const { size: n, walls } = state.puzzle;
  boardEl.style.setProperty('--zip-size', String(n));
  cpLayerEl.style.setProperty('--zip-size', String(n));
  boardEl.innerHTML = '';
  cpLayerEl.innerHTML = '';
  cellEls = [];
  cpSlots = [];

  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const idx = r * n + c;
      const cell = document.createElement('div');
      cell.className = 'zip-cell';
      if (r === 0) cell.classList.add('first-row');
      else if (isWallBetween(walls, idx, (r - 1) * n + c)) cell.classList.add('wt');
      if (c === 0) cell.classList.add('first-col');
      else if (isWallBetween(walls, idx, r * n + (c - 1))) cell.classList.add('wl');
      cell.dataset.idx = String(idx);
      boardEl.appendChild(cell);
      cellEls.push(cell);

      const slot = document.createElement('div');
      slot.className = 'zip-cp-slot';
      cpLayerEl.appendChild(slot);
      cpSlots.push(slot);
    }
  }
  syncBoard();
}

function syncBoard(): void {
  if (!state) return;
  const { size: n, checkpoints, checkpointCells } = state.puzzle;
  const path = state.path;
  const total = n * n;
  const inPath = new Set(path);
  const headCell = path[path.length - 1];
  const nextCp = nextExpectedCheckpoint(state.puzzle, path);

  // Render SVG ribbon
  ribbonSvgEl.innerHTML = '';
  if (path.length >= 2) {
    const pts = path.map((cell) => {
      const r = Math.floor(cell / n);
      const c = cell % n;
      return `${(((c + 0.5) / n) * 100).toFixed(2)},${(((r + 0.5) / n) * 100).toFixed(2)}`;
    });
    const line = document.createElementNS(SVG_NS, 'polyline');
    line.setAttribute('points', pts.join(' '));
    line.setAttribute('fill', 'none');
    line.setAttribute('stroke', 'var(--zip-ribbon)');
    line.setAttribute('stroke-width', String(Math.max(4.5, (54 / n))));
    line.setAttribute('stroke-linecap', 'round');
    line.setAttribute('stroke-linejoin', 'round');
    ribbonSvgEl.appendChild(line);
  }

  // Hint highlight & checkpoint badges / head marker
  for (let i = 0; i < total; i++) {
    cellEls[i].classList.toggle('hinted', activeHint !== null && activeHint.cellIdx === i);
    const slot = cpSlots[i];
    slot.innerHTML = '';
    const cp = checkpoints[i];
    if (cp !== -1) {
      const badge = document.createElement('span');
      badge.className = 'zip-cp-badge';
      if (inPath.has(i)) badge.classList.add('reached');
      else if (cp === nextCp) badge.classList.add('next');
      badge.textContent = String(cp);
      slot.appendChild(badge);
    } else if (i === headCell) {
      const dot = document.createElement('span');
      dot.className = 'zip-head-dot';
      slot.appendChild(dot);
    }
  }

  progressBadgeEl.textContent = `Celdas: ${path.length}/${total}`;
  nextCpLabelEl.textContent =
    nextCp <= checkpointCells.length ? `Siguiente: ${nextCp}` : '¡Meta alcanzada!';

  if (isZipSolved(state.puzzle, path) && !state.solved) {
    state.solved = true;
    dragging = false;
    stopTimer();
    const secs = getElapsedSeconds();
    timerEl.textContent = formatTime(secs);
    winStatsEl.textContent = `${DIFFICULTIES[state.difficulty].label} · ${formatTime(secs)} · ${total} casillas`;
    updateHistoryButtons();
    window.setTimeout(() => {
      if (state && state.solved) winOverlayEl.classList.add('show');
    }, 240);
  }
}

function tryEnterCell(cellIdx: number, allowRewind: boolean): void {
  if (!state || state.solved) return;
  const path = state.path;
  const head = path[path.length - 1];
  if (cellIdx === head) return;

  const existingPos = path.indexOf(cellIdx);
  if (existingPos !== -1) {
    if (allowRewind) {
      state.path = path.slice(0, existingPos + 1);
      activeHint = null;
      syncBoard();
    }
    return;
  }

  const n = state.puzzle.size;
  if (!areOrthoNeighbors(n, head, cellIdx)) return;
  if (isWallBetween(state.puzzle.walls, head, cellIdx)) return;

  const cp = state.puzzle.checkpoints[cellIdx];
  if (cp !== -1) {
    const need = nextExpectedCheckpoint(state.puzzle, path);
    if (cp !== need) {
      showToast(`Primero pasa por el número ${need}.`);
      return;
    }
  }

  state.path = path.concat(cellIdx);
  activeHint = null;
  syncBoard();
}

function cellFromPointerEvent(e: PointerEvent): number | null {
  const rect = zipWrapEl.getBoundingClientRect();
  const x = e.clientX - rect.left;
  const y = e.clientY - rect.top;
  if (x < 0 || y < 0 || x >= rect.width || y >= rect.height) return null;
  const n = state ? state.puzzle.size : 0;
  if (n === 0) return null;
  const c = Math.min(n - 1, Math.max(0, Math.floor((x / rect.width) * n)));
  const r = Math.min(n - 1, Math.max(0, Math.floor((y / rect.height) * n)));
  return r * n + c;
}

function triggerHint(): void {
  if (!state || state.solved) return;
  const hint = getZipHint(state.puzzle, state.path);
  if (!hint) return;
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

function hideConfirmModal(): void { confirmOverlayEl.classList.remove('show'); confirmAction = null; }

function startNewGame(diff: DifficultyKey, rawSeed: string): void {
  if (pendingGenTimeout !== null) { clearTimeout(pendingGenTimeout); pendingGenTimeout = null; }
  stopTimer();
  clearCheckpoints();
  closeAllModals();
  activeHint = null;
  dragging = false;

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
    const puzzle = generateZipPuzzle(seedNum, diff);
    const initial = [puzzle.checkpointCells[0]];
    state = {
      seedNum,
      seedLabel,
      difficulty: diff,
      puzzle,
      path: initial,
      solved: false,
      startTime: Date.now(),
      elapsedBeforeLoad: 0,
      history: [initial.slice()],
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
  const initial = [state.puzzle.checkpointCells[0]];
  state.path = initial;
  state.solved = false;
  state.elapsedBeforeLoad = 0;
  state.history = [initial.slice()];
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
  dragging = false;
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
    metaEl.textContent = `${DIFFICULTIES[cp.difficulty].label} · ${cp.path.length} celdas · ${formatTime(cp.elapsedTime)}`;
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
      state.path = cp.path.slice();
      state.elapsedBeforeLoad = cp.elapsedTime;
      state.solved = false;
      activeHint = null;
      state.history = [state.path.slice()];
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
  createHeader({ showBackButton: true, title: 'Camino Numérico' });
  renderDiffMenu();
  loadCpBtnEl.disabled = getCheckpoints().length === 0;

  startGameBtnEl.addEventListener('click', () => startNewGame(selectedDifficulty, menuSeedInputEl.value));
  menuSeedInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') startNewGame(selectedDifficulty, menuSeedInputEl.value);
  });
  menuHelpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpCloseBtnEl.addEventListener('click', () => helpModalEl.classList.remove('show'));

  let prevPathKey = '';
  zipWrapEl.addEventListener('pointerdown', (e) => {
    if (!state || state.solved || e.button !== 0) return;
    const cell = cellFromPointerEvent(e);
    if (cell === null) return;
    prevPathKey = state.path.join(',');
    dragging = true;
    zipWrapEl.setPointerCapture(e.pointerId);
    tryEnterCell(cell, true);
  });
  zipWrapEl.addEventListener('pointermove', (e) => {
    if (!dragging || !state || state.solved) return;
    const cell = cellFromPointerEvent(e);
    if (cell === null) return;
    const len = state.path.length;
    const backCell = len >= 2 ? state.path[len - 2] : -1;
    tryEnterCell(cell, cell === backCell);
  });
  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    if (state && state.path.join(',') !== prevPathKey) {
      pushHistory();
    }
  };
  zipWrapEl.addEventListener('pointerup', endDrag);
  zipWrapEl.addEventListener('pointercancel', endDrag);

  undoBtnEl.addEventListener('click', undoMove);
  redoBtnEl.addEventListener('click', redoMove);
  hintBtnEl.addEventListener('click', triggerHint);
  restartBtnEl.addEventListener('click', () =>
    showConfirmModal('Reiniciar camino', 'Volverás a la casilla 1.', restartCurrentGame)
  );
  exitBtnEl.addEventListener('click', () => {
    if (state && !state.solved && state.path.length > 1) {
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
      path: state.path.slice(),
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

    let dr = 0; let dc = 0;
    if (e.key === 'ArrowUp' || lower === 'w') dr = -1;
    else if (e.key === 'ArrowDown' || lower === 's') dr = 1;
    else if (e.key === 'ArrowLeft' || lower === 'a') dc = -1;
    else if (e.key === 'ArrowRight' || lower === 'd') dc = 1;
    if (dr !== 0 || dc !== 0) {
      e.preventDefault();
      const n = state.puzzle.size;
      const head = state.path[state.path.length - 1];
      const nr = Math.floor(head / n) + dr;
      const nc = (head % n) + dc;
      if (nr < 0 || nr >= n || nc < 0 || nc >= n) return;
      const next = nr * n + nc;
      const before = state.path.length;
      tryEnterCell(next, state.path.length >= 2 && next === state.path[state.path.length - 2]);
      if (state.path.length !== before) pushHistory();
    }
  });
}

document.addEventListener('DOMContentLoaded', init);
