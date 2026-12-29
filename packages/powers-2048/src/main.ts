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
  DIR_LABELS,
  DifficultyKey,
  Direction,
  createInitialBoard,
  get2048Hint,
  hasAnyMove,
  maxTileValue,
  slide2048,
  spawnDeterministicTile,
} from './core';
import { parseSeed, randomSeed } from './rng';

const CHECKPOINTS_KEY = 'sourceplay-powers-2048-checkpoints-v1';
const BEST_KEY = 'sourceplay-powers-2048-best-v1';
const MAX_HISTORY = 120;
const SVG_NS = 'http://www.w3.org/2000/svg';

interface Snapshot {
  grid: number[];
  score: number;
  moves: number;
  spawnStep: number;
}

interface Checkpoint extends Snapshot {
  id: number;
  name: string;
  dateStr: string;
  difficulty: DifficultyKey;
  elapsedTime: number;
}

interface GameState {
  seedNum: number;
  seedLabel: string;
  difficulty: DifficultyKey;
  grid: number[];
  score: number;
  moves: number;
  spawnStep: number;
  winModalShown: boolean;
  gameOver: boolean;
  startTime: number;
  elapsedBeforeLoad: number;
  history: Snapshot[];
  historyIndex: number;
  lastSpawned: number;
  lastMerged: number[];
}

let selectedDifficulty: DifficultyKey = 'medio';
let state: GameState | null = null;
let timerInterval: number | null = null;
let confirmAction: (() => void) | null = null;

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
const diffTagEl = getEl<HTMLElement>('diffTag');
const scoreValEl = getEl<HTMLElement>('scoreVal');
const bestValEl = getEl<HTMLElement>('bestVal');
const swipeZoneEl = getEl<HTMLDivElement>('swipeZone');
const boardEl = getEl<HTMLDivElement>('board');
const undoBtnEl = getEl<HTMLButtonElement>('undoBtn');
const redoBtnEl = getEl<HTMLButtonElement>('redoBtn');
const createCpBtnEl = getEl<HTMLButtonElement>('createCheckpointBtn');
const loadCpBtnEl = getEl<HTMLButtonElement>('gameLoadCheckpointBtn');
const hintBtnEl = getEl<HTMLButtonElement>('hintBtn');
const helpBtnEl = getEl<HTMLButtonElement>('helpBtn');
const restartBtnEl = getEl<HTMLButtonElement>('restartGameBtn');
const exitBtnEl = getEl<HTMLButtonElement>('exitToMenuBtn');
const movesLabelEl = getEl<HTMLElement>('movesLabel');
const targetLabelEl = getEl<HTMLElement>('targetLabel');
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
const winContinueBtnEl = getEl<HTMLButtonElement>('winContinueBtn');
const winReplayBtnEl = getEl<HTMLButtonElement>('winReplayBtn');
const winHomeBtnEl = getEl<HTMLButtonElement>('winHomeBtn');
const loseOverlayEl = getEl<HTMLDivElement>('loseOverlay');
const loseStatsEl = getEl<HTMLElement>('loseStats');
const loseRestartBtnEl = getEl<HTMLButtonElement>('loseRestartBtn');
const loseReplayBtnEl = getEl<HTMLButtonElement>('loseReplayBtn');
const loseHomeBtnEl = getEl<HTMLButtonElement>('loseHomeBtn');

const showToast = createToast(toastEl, 2200);

function isBestMap(v: unknown): v is Record<string, number> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  return Object.values(v).every((n) => typeof n === 'number' && Number.isFinite(n));
}

function getBestScore(diff: DifficultyKey): number {
  const map = safeGetStorage<Record<string, number>>(BEST_KEY, isBestMap, {});
  return map[diff] ?? 0;
}

function updateBestScore(diff: DifficultyKey, score: number): number {
  const map = safeGetStorage<Record<string, number>>(BEST_KEY, isBestMap, {});
  if (score > (map[diff] ?? 0)) {
    map[diff] = score;
    safeSetStorage(BEST_KEY, map);
  }
  return map[diff] ?? 0;
}

function isCheckpointList(v: unknown): v is Checkpoint[] {
  if (!Array.isArray(v)) return false;
  return v.every(
    (item) =>
      typeof item === 'object' &&
      item !== null &&
      typeof (item as Checkpoint).id === 'number' &&
      typeof (item as Checkpoint).difficulty === 'string' &&
      (item as Checkpoint).difficulty in DIFFICULTIES &&
      Array.isArray((item as Checkpoint).grid)
  );
}

function getCheckpoints(): Checkpoint[] { return safeGetStorage<Checkpoint[]>(CHECKPOINTS_KEY, isCheckpointList, []); }
function saveCheckpoints(list: Checkpoint[]): void { safeSetStorage(CHECKPOINTS_KEY, list); updateActionButtons(); }
function clearCheckpoints(): void { safeRemoveStorage(CHECKPOINTS_KEY); updateActionButtons(); }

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
    if (!state || state.gameOver) { stopTimer(); return; }
    timerEl.textContent = formatTime(getElapsedSeconds());
  }, 250);
}

function stopTimer(): void {
  if (timerInterval !== null) { clearInterval(timerInterval); timerInterval = null; }
}

function makeStoneSvg(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('class', 'p2-stone-svg');
  svg.setAttribute('stroke-width', '2.5');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const l1 = document.createElementNS(SVG_NS, 'line');
  l1.setAttribute('x1', '7'); l1.setAttribute('y1', '7'); l1.setAttribute('x2', '17'); l1.setAttribute('y2', '17');
  const l2 = document.createElementNS(SVG_NS, 'line');
  l2.setAttribute('x1', '17'); l2.setAttribute('y1', '7'); l2.setAttribute('x2', '7'); l2.setAttribute('y2', '17');
  svg.append(l1, l2);
  return svg;
}

function updateActionButtons(): void {
  const allowUndo = state ? DIFFICULTIES[state.difficulty].allowUndo : true;
  undoBtnEl.disabled = !allowUndo || !state || state.historyIndex <= 0;
  redoBtnEl.disabled = !allowUndo || !state || state.historyIndex >= state.history.length - 1;
  createCpBtnEl.disabled = !allowUndo || !state || state.gameOver;
  loadCpBtnEl.disabled = !allowUndo || getCheckpoints().length === 0;
}

function renderBoard(): void {
  if (!state) return;
  const cfg = DIFFICULTIES[state.difficulty];
  boardEl.style.setProperty('--p2-size', String(cfg.size));
  boardEl.innerHTML = '';

  const mergedSet = new Set(state.lastMerged);
  for (let i = 0; i < state.grid.length; i++) {
    const val = state.grid[i];
    const cell = document.createElement('div');
    cell.className = 'p2-cell';
    cell.setAttribute('role', 'gridcell');

    if (val === -1) {
      const tile = document.createElement('div');
      tile.className = 'p2-tile stone';
      tile.appendChild(makeStoneSvg());
      cell.setAttribute('aria-label', 'Piedra fija');
      cell.appendChild(tile);
    } else if (val > 0) {
      const tile = document.createElement('div');
      const vClass = val <= 2048 ? `v-${val}` : 'v-big';
      const digits = String(val).length;
      tile.className = `p2-tile ${vClass}${digits === 3 ? ' len-3' : digits >= 4 ? ' len-4' : ''}`;
      if (i === state.lastSpawned) tile.classList.add('spawned');
      if (mergedSet.has(i)) tile.classList.add('merged');
      tile.textContent = String(val);
      cell.setAttribute('aria-label', `Ficha ${val}`);
      cell.appendChild(tile);
    } else {
      cell.setAttribute('aria-label', 'Casilla vacía');
    }
    boardEl.appendChild(cell);
  }

  scoreValEl.textContent = String(state.score);
  bestValEl.textContent = String(updateBestScore(state.difficulty, state.score));
  movesLabelEl.textContent = `Movs: ${state.moves}`;
  targetLabelEl.textContent = `Meta: ${cfg.target}`;
  updateActionButtons();
}

function performMove(dir: Direction): void {
  if (!state || state.gameOver) return;
  const cfg = DIFFICULTIES[state.difficulty];
  const res = slide2048(state.grid, cfg.size, dir);
  if (!res.moved) return;

  const sp = spawnDeterministicTile(res.nextGrid, state.seedNum, state.difficulty, state.spawnStep);
  state.grid = sp.nextGrid;
  state.score += res.scoreGain;
  state.moves++;
  state.spawnStep++;
  state.lastSpawned = sp.spawnedIndex;
  state.lastMerged = res.mergedIndices;

  if (cfg.allowUndo) {
    if (state.historyIndex < state.history.length - 1) {
      state.history = state.history.slice(0, state.historyIndex + 1);
    }
    state.history.push({ grid: state.grid.slice(), score: state.score, moves: state.moves, spawnStep: state.spawnStep });
    if (state.history.length > MAX_HISTORY) state.history.shift();
    else state.historyIndex++;
  }

  renderBoard();

  if (!state.winModalShown && maxTileValue(state.grid) >= cfg.target) {
    state.winModalShown = true;
    winStatsEl.textContent = `${cfg.label} · ${state.score} pts · ${state.moves} movs · ${formatTime(getElapsedSeconds())}`;
    winOverlayEl.classList.add('show');
    return;
  }

  if (!hasAnyMove(state.grid, cfg.size)) {
    state.gameOver = true;
    stopTimer();
    loseStatsEl.textContent = `${cfg.label} · ${state.score} pts · Máx: ${maxTileValue(state.grid)}`;
    updateActionButtons();
    loseOverlayEl.classList.add('show');
  }
}

function undoMove(): void {
  if (!state || !DIFFICULTIES[state.difficulty].allowUndo || state.historyIndex <= 0) return;
  state.historyIndex--;
  const snap = state.history[state.historyIndex];
  state.grid = snap.grid.slice();
  state.score = snap.score;
  state.moves = snap.moves;
  state.spawnStep = snap.spawnStep;
  state.gameOver = false;
  state.lastSpawned = -1;
  state.lastMerged = [];
  renderBoard();
}

function redoMove(): void {
  if (!state || !DIFFICULTIES[state.difficulty].allowUndo || state.historyIndex >= state.history.length - 1) return;
  state.historyIndex++;
  const snap = state.history[state.historyIndex];
  state.grid = snap.grid.slice();
  state.score = snap.score;
  state.moves = snap.moves;
  state.spawnStep = snap.spawnStep;
  state.lastSpawned = -1;
  state.lastMerged = [];
  renderBoard();
}

function triggerHint(): void {
  if (!state || state.gameOver) return;
  const cfg = DIFFICULTIES[state.difficulty];
  const dir = get2048Hint(state.grid, cfg.size, cfg.fourProb);
  if (!dir) { showToast('No hay movimientos disponibles.'); return; }
  showToast(`Sugerencia: ${DIR_LABELS[dir]}`);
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
  loseOverlayEl.classList.remove('show');
}

function showConfirmModal(title: string, desc: string, onOk: () => void): void {
  confirmTitleEl.textContent = title;
  confirmDescEl.textContent = desc;
  confirmAction = onOk;
  confirmOverlayEl.classList.add('show');
}

function hideConfirmModal(): void { confirmOverlayEl.classList.remove('show'); confirmAction = null; }

function startNewGame(diff: DifficultyKey, rawSeed: string): void {
  stopTimer();
  clearCheckpoints();
  closeAllModals();

  const trimmed = rawSeed.trim();
  const seedNum = trimmed ? parseSeed(trimmed) : randomSeed();
  const seedLabel = trimmed || String(seedNum);
  const cfg = DIFFICULTIES[diff];
  const initBoard = createInitialBoard(seedNum, diff);

  state = {
    seedNum,
    seedLabel,
    difficulty: diff,
    grid: initBoard.grid,
    score: 0,
    moves: 0,
    spawnStep: initBoard.spawnStep,
    winModalShown: false,
    gameOver: false,
    startTime: Date.now(),
    elapsedBeforeLoad: 0,
    history: [{ grid: initBoard.grid.slice(), score: 0, moves: 0, spawnStep: initBoard.spawnStep }],
    historyIndex: 0,
    lastSpawned: initBoard.lastSpawned,
    lastMerged: [],
  };

  startMenuEl.classList.add('hidden');
  gameAreaEl.classList.remove('hidden');
  seedLabelEl.textContent = seedLabel;
  diffTagEl.textContent = `${cfg.label.toUpperCase()} · ${cfg.sub}`;
  bestValEl.textContent = String(getBestScore(diff));
  renderBoard();
  startTimer();
}

function restartSameSeed(): void {
  if (!state) return;
  startNewGame(state.difficulty, state.seedLabel);
}

function exitToMenu(): void {
  stopTimer();
  clearCheckpoints();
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
    metaEl.textContent = `${cp.score} pts · ${cp.moves} movs · ${formatTime(cp.elapsedTime)}`;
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
      state.grid = cp.grid.slice();
      state.score = cp.score;
      state.moves = cp.moves;
      state.spawnStep = cp.spawnStep;
      state.elapsedBeforeLoad = cp.elapsedTime;
      state.gameOver = false;
      state.history = [{ grid: state.grid.slice(), score: state.score, moves: state.moves, spawnStep: state.spawnStep }];
      state.historyIndex = 0;
      state.lastSpawned = -1;
      state.lastMerged = [];
      loadCpOverlayEl.classList.remove('show');
      renderBoard();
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
  createHeader({ showBackButton: true, title: '2048 de Papel' });
  renderDiffMenu();
  updateActionButtons();

  startGameBtnEl.addEventListener('click', () => startNewGame(selectedDifficulty, menuSeedInputEl.value));
  menuSeedInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') startNewGame(selectedDifficulty, menuSeedInputEl.value);
  });
  menuHelpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpCloseBtnEl.addEventListener('click', () => helpModalEl.classList.remove('show'));

  // Pointer swipe (works seamlessly for touchscreens & mouse drag)
  let swipeStartX = 0;
  let swipeStartY = 0;
  let swiping = false;
  swipeZoneEl.addEventListener('pointerdown', (e) => {
    if (!state || state.gameOver || e.button !== 0) return;
    swiping = true;
    swipeStartX = e.clientX;
    swipeStartY = e.clientY;
    swipeZoneEl.setPointerCapture(e.pointerId);
  });
  swipeZoneEl.addEventListener('pointerup', (e) => {
    if (!swiping) return;
    swiping = false;
    const dx = e.clientX - swipeStartX;
    const dy = e.clientY - swipeStartY;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) return;
    if (Math.abs(dx) > Math.abs(dy)) performMove(dx > 0 ? 'right' : 'left');
    else performMove(dy > 0 ? 'down' : 'up');
  });
  swipeZoneEl.addEventListener('pointercancel', () => { swiping = false; });

  undoBtnEl.addEventListener('click', undoMove);
  redoBtnEl.addEventListener('click', redoMove);
  hintBtnEl.addEventListener('click', triggerHint);
  restartBtnEl.addEventListener('click', () =>
    showConfirmModal('Reiniciar semilla', 'Se reiniciará la partida con la misma semilla.', restartSameSeed)
  );
  exitBtnEl.addEventListener('click', () => {
    if (state && !state.gameOver && state.moves > 0) {
      showConfirmModal('Salir al menú', 'Se perderá el progreso actual.', exitToMenu);
    } else exitToMenu();
  });

  createCpBtnEl.addEventListener('click', () => {
    if (!state || !DIFFICULTIES[state.difficulty].allowUndo || state.gameOver) return;
    const list = getCheckpoints();
    if (list.length >= 3) { showToast('Límite de checkpoints alcanzado (máx. 3).'); return; }
    cpNameInputEl.value = `Checkpoint ${list.length + 1}`;
    createCpOverlayEl.classList.add('show');
    cpNameInputEl.focus();
  });
  cancelCreateCpBtnEl.addEventListener('click', () => createCpOverlayEl.classList.remove('show'));
  saveCpBtnEl.addEventListener('click', () => {
    if (!state || !DIFFICULTIES[state.difficulty].allowUndo) return;
    const list = getCheckpoints();
    if (list.length >= 3) return;
    const now = new Date();
    list.push({
      id: Date.now() * 1000 + Math.floor(Math.random() * 1000),
      name: cpNameInputEl.value.trim() || `Partida ${now.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}`,
      dateStr: now.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }),
      difficulty: state.difficulty,
      grid: state.grid.slice(),
      score: state.score,
      moves: state.moves,
      spawnStep: state.spawnStep,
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

  winContinueBtnEl.addEventListener('click', () => winOverlayEl.classList.remove('show'));
  winReplayBtnEl.addEventListener('click', () => startNewGame(state ? state.difficulty : selectedDifficulty, ''));
  winHomeBtnEl.addEventListener('click', exitToMenu);

  loseRestartBtnEl.addEventListener('click', restartSameSeed);
  loseReplayBtnEl.addEventListener('click', () => startNewGame(state ? state.difficulty : selectedDifficulty, ''));
  loseHomeBtnEl.addEventListener('click', exitToMenu);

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

    if (e.key === 'ArrowUp' || lower === 'w') { e.preventDefault(); performMove('up'); }
    else if (e.key === 'ArrowDown' || lower === 's') { e.preventDefault(); performMove('down'); }
    else if (e.key === 'ArrowLeft' || lower === 'a') { e.preventDefault(); performMove('left'); }
    else if (e.key === 'ArrowRight' || lower === 'd') { e.preventDefault(); performMove('right'); }
  });
}

document.addEventListener('DOMContentLoaded', init);
