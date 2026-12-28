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
  DIR_NAMES,
  DifficultyKey,
  IceDir,
  IceMove,
  IcePuzzle,
  computeSlideTarget,
  generateIcePuzzle,
  getIceHint,
} from './core';
import { parseSeed, randomSeed } from './rng';

interface HistoryEntry {
  redCell: number;
  helperCell: number | null;
  moveCount: number;
}

interface GameState {
  seedNum: number;
  seedLabel: string;
  difficulty: DifficultyKey;
  puzzle: IcePuzzle;
  redCell: number;
  helperCell: number | null;
  activePuck: 0 | 1;
  solved: boolean;
  moveCount: number;
  startTime: number;
  elapsedBeforeLoad: number;
  history: HistoryEntry[];
  historyIndex: number;
}

interface Checkpoint {
  id: number;
  name: string;
  dateStr: string;
  seedNum: number;
  seedLabel: string;
  difficulty: DifficultyKey;
  redCell: number;
  helperCell: number | null;
  moveCount: number;
  elapsedTime: number;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const STORAGE_KEY = 'sourceplay-ice-slider-checkpoints';
const MAX_HISTORY = 200;
const BOARD_PAD = 0.2;
const SWIPE_THRESHOLD_PX = 18;

let state: GameState | null = null;
let selectedDifficulty: DifficultyKey = 'medio';
let timerInterval: number | null = null;
let pendingGenTimeout: number | null = null;
let confirmCallback: (() => void) | null = null;
let activeHint: IceMove | null = null;
let winDelayTimeout: number | null = null;

let swipeStart: { x: number; y: number; pointerId: number; puck: 0 | 1 | null } | null = null;
let trailLayerEl: SVGGElement | null = null;
let targetsLayerEl: SVGGElement | null = null;
let hintLayerEl: SVGGElement | null = null;
let redPuckEl: SVGGElement | null = null;
let helperPuckEl: SVGGElement | null = null;

// DOM refs
const startMenuEl = document.getElementById('startMenu') as HTMLDivElement;
const gameAreaEl = document.getElementById('gameArea') as HTMLDivElement;
const menuDiffGridEl = document.getElementById('menuDiffGrid') as HTMLDivElement;
const menuSeedInputEl = document.getElementById('menuSeedInput') as HTMLInputElement;
const startGameBtnEl = document.getElementById('startGameBtn') as HTMLButtonElement;
const menuHelpBtnEl = document.getElementById('menuHelpBtn') as HTMLButtonElement;

const seedLabelEl = document.getElementById('seedLabel') as HTMLElement;
const diffTagEl = document.getElementById('diffTag') as HTMLElement;
const puckSwitchEl = document.getElementById('puckSwitch') as HTMLDivElement;
const pickRedBtnEl = document.getElementById('pickRedBtn') as HTMLButtonElement;
const pickHelperBtnEl = document.getElementById('pickHelperBtn') as HTMLButtonElement;

const boardSvgEl = document.getElementById('boardSvg') as unknown as SVGSVGElement;
const loadingVeilEl = document.getElementById('loadingVeil') as HTMLDivElement;
const movesLabelEl = document.getElementById('movesLabel') as HTMLElement;
const parLabelEl = document.getElementById('parLabel') as HTMLElement;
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
const winOptimalStatsEl = document.getElementById('winOptimalStats') as HTMLElement;
const winRestartBtnEl = document.getElementById('winRestartBtn') as HTMLButtonElement;
const winReplayBtnEl = document.getElementById('winReplayBtn') as HTMLButtonElement;
const winHomeBtnEl = document.getElementById('winHomeBtn') as HTMLButtonElement;

function formatMoves(count: number): string {
  return count === 1 ? '1 deslizamiento' : `${count} deslizamientos`;
}

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {}
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

// ─────────────────────────────────────────────
// Storage validation
// ─────────────────────────────────────────────

function isValidCheckpoint(v: unknown): v is Checkpoint {
  if (!v || typeof v !== 'object') return false;
  const c = v as Record<string, unknown>;
  if (typeof c.id !== 'number' || typeof c.name !== 'string' || typeof c.dateStr !== 'string') return false;
  if (typeof c.seedNum !== 'number' || typeof c.seedLabel !== 'string') return false;
  if (typeof c.difficulty !== 'string' || !DIFF_ORDER.includes(c.difficulty as DifficultyKey)) return false;
  const cfg = DIFFICULTIES[c.difficulty as DifficultyKey];
  const total = cfg.size * cfg.size;
  if (typeof c.redCell !== 'number' || !Number.isInteger(c.redCell) || c.redCell < 0 || c.redCell >= total) return false;
  if (cfg.numPucks === 2) {
    if (typeof c.helperCell !== 'number' || !Number.isInteger(c.helperCell) || c.helperCell < 0 || c.helperCell >= total || c.helperCell === c.redCell) return false;
  } else if (c.helperCell !== null) {
    return false;
  }
  if (typeof c.moveCount !== 'number' || !Number.isInteger(c.moveCount) || c.moveCount < 0) return false;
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

// ─────────────────────────────────────────────
// Timer & Modals
// ─────────────────────────────────────────────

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
  if (winDelayTimeout !== null) {
    clearTimeout(winDelayTimeout);
    winDelayTimeout = null;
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

// ─────────────────────────────────────────────
// SVG Rendering
// ─────────────────────────────────────────────

function cellCenter(size: number, cell: number): { x: number; y: number } {
  return {
    x: (cell % size) + 0.5,
    y: Math.floor(cell / size) + 0.5,
  };
}

function buildBoardSvg(): void {
  if (!state) return;
  const { puzzle } = state;
  const { size, walls, goalCell, numPucks } = puzzle;

  boardSvgEl.innerHTML = '';
  boardSvgEl.setAttribute(
    'viewBox',
    `${-BOARD_PAD} ${-BOARD_PAD} ${size + BOARD_PAD * 2} ${size + BOARD_PAD * 2}`
  );

  // Ice floor
  const bgLayer = svgEl('g');
  bgLayer.appendChild(svgEl('rect', { x: 0, y: 0, width: size, height: size, class: 'ice-bg' }));

  // Subtle ice sheen streaks
  for (let i = 0; i < size; i += 2) {
    const x1 = i + 0.15;
    const y1 = (i * 1.7) % (size - 0.8) + 0.25;
    bgLayer.appendChild(svgEl('line', {
      x1,
      y1,
      x2: Math.min(size - 0.15, x1 + 0.55),
      y2: Math.min(size - 0.15, y1 + 0.28),
      class: 'ice-sheen-line',
    }));
  }

  for (let i = 1; i < size; i++) {
    bgLayer.appendChild(svgEl('line', { x1: i, y1: 0, x2: i, y2: size, class: 'ice-grid-line' }));
    bgLayer.appendChild(svgEl('line', { x1: 0, y1: i, x2: size, y2: i, class: 'ice-grid-line' }));
  }

  // Goal cell
  const gr = Math.floor(goalCell / size);
  const gc = goalCell % size;
  bgLayer.appendChild(svgEl('rect', { x: gc, y: gr, width: 1, height: 1, class: 'ice-goal-bg' }));
  bgLayer.appendChild(svgEl('circle', { cx: gc + 0.5, cy: gr + 0.5, r: 0.38, class: 'ice-goal-ring' }));
  bgLayer.appendChild(svgEl('line', { x1: gc + 0.36, y1: gr + 0.23, x2: gc + 0.36, y2: gr + 0.78, class: 'ice-flag-pole' }));
  bgLayer.appendChild(svgEl('polygon', {
    points: `${gc + 0.36},${gr + 0.24} ${gc + 0.76},${gr + 0.4} ${gc + 0.36},${gr + 0.56}`,
    class: 'ice-flag-pennant',
  }));

  // Faceted boulders
  for (let i = 0; i < walls.length; i++) {
    if (!walls[i]) continue;
    const r = Math.floor(i / size);
    const c = i % size;
    const pad = 0.08;
    const w = 1 - pad * 2;
    bgLayer.appendChild(svgEl('rect', {
      x: c + pad,
      y: r + pad,
      width: w,
      height: w,
      rx: 0.14,
      class: 'ice-boulder-base',
    }));
    bgLayer.appendChild(svgEl('polygon', {
      points: `${c + 0.14},${r + 0.14} ${c + 0.86},${r + 0.14} ${c + 0.74},${r + 0.32} ${c + 0.26},${r + 0.32}`,
      class: 'ice-boulder-top',
    }));
    bgLayer.appendChild(svgEl('polygon', {
      points: `${c + 0.14},${r + 0.86} ${c + 0.86},${r + 0.86} ${c + 0.74},${r + 0.68} ${c + 0.26},${r + 0.68}`,
      class: 'ice-boulder-shade',
    }));
  }

  bgLayer.appendChild(svgEl('rect', { x: 0, y: 0, width: size, height: size, class: 'ice-outer-frame' }));
  boardSvgEl.appendChild(bgLayer);

  trailLayerEl = svgEl('g');
  boardSvgEl.appendChild(trailLayerEl);

  targetsLayerEl = svgEl('g');
  boardSvgEl.appendChild(targetsLayerEl);

  // Pucks layer
  const pucksLayer = svgEl('g');

  helperPuckEl = null;
  if (numPucks === 2) {
    const h = svgEl('g', { class: 'ice-puck helper', 'data-puck': '1' });
    h.appendChild(svgEl('circle', { cx: 0, cy: 0, r: 0.44, class: 'ice-puck-select' }));
    h.appendChild(svgEl('circle', { cx: 0, cy: 0, r: 0.35, class: 'ice-puck-body' }));
    h.appendChild(svgEl('polygon', {
      points: '0,-0.16 0.16,0 0,0.16 -0.16,0',
      class: 'ice-puck-diamond',
    }));
    h.appendChild(svgEl('circle', { cx: -0.12, cy: -0.13, r: 0.08, class: 'ice-puck-shine' }));
    pucksLayer.appendChild(h);
    helperPuckEl = h;
  }

  const red = svgEl('g', { class: 'ice-puck red', 'data-puck': '0' });
  red.appendChild(svgEl('circle', { cx: 0, cy: 0, r: 0.44, class: 'ice-puck-select' }));
  red.appendChild(svgEl('circle', { cx: 0, cy: 0, r: 0.36, class: 'ice-puck-body' }));
  red.appendChild(svgEl('circle', { cx: 0, cy: 0, r: 0.22, class: 'ice-puck-inner' }));
  red.appendChild(svgEl('circle', { cx: -0.12, cy: -0.13, r: 0.085, class: 'ice-puck-shine' }));
  pucksLayer.appendChild(red);
  redPuckEl = red;

  boardSvgEl.appendChild(pucksLayer);

  hintLayerEl = svgEl('g', { class: 'ice-hint-layer' });
  boardSvgEl.appendChild(hintLayerEl);

  puckSwitchEl.classList.toggle('hidden', numPucks !== 2);
  syncBoard(0);
}

function renderTargets(): void {
  if (!state || !targetsLayerEl) return;
  targetsLayerEl.innerHTML = '';
  if (state.solved) return;

  const { puzzle, redCell, helperCell, activePuck } = state;
  const from = activePuck === 0 ? redCell : helperCell;
  const blocker = activePuck === 0 ? helperCell : redCell;
  if (from === null) return;

  const fc = cellCenter(puzzle.size, from);

  for (let dir = 0; dir < 4; dir++) {
    const to = computeSlideTarget(puzzle, from, blocker, dir as IceDir);
    if (to === from) continue;
    const tc = cellCenter(puzzle.size, to);

    targetsLayerEl.appendChild(svgEl('line', {
      x1: fc.x,
      y1: fc.y,
      x2: tc.x,
      y2: tc.y,
      class: 'ice-lane-line',
    }));

    const hit = svgEl('rect', {
      x: Math.min(fc.x, tc.x) - 0.5,
      y: Math.min(fc.y, tc.y) - 0.5,
      width: Math.abs(tc.x - fc.x) + 1,
      height: Math.abs(tc.y - fc.y) + 1,
      class: 'ice-target-hit',
      'data-dir': String(dir),
    });
    targetsLayerEl.appendChild(hit);

    targetsLayerEl.appendChild(svgEl('circle', {
      cx: tc.x,
      cy: tc.y,
      r: 0.22,
      class: 'ice-target-dot',
      'data-dir': String(dir),
    }));
  }
}

function renderHint(): void {
  if (!state || !hintLayerEl) return;
  hintLayerEl.innerHTML = '';
  if (!activeHint) return;

  const fc = cellCenter(state.puzzle.size, activeHint.from);
  const tc = cellCenter(state.puzzle.size, activeHint.to);
  const dx = tc.x - fc.x;
  const dy = tc.y - fc.y;
  const len = Math.hypot(dx, dy);
  if (len < 0.01) return;

  const ux = dx / len;
  const uy = dy / len;
  const ex = tc.x - ux * 0.22;
  const ey = tc.y - uy * 0.22;

  hintLayerEl.appendChild(svgEl('circle', { cx: tc.x, cy: tc.y, r: 0.36, class: 'ice-hint-ring' }));
  hintLayerEl.appendChild(svgEl('line', { x1: fc.x, y1: fc.y, x2: ex, y2: ey, class: 'ice-hint-line' }));

  const px = -uy;
  const py = ux;
  const tip = `${tc.x.toFixed(3)},${tc.y.toFixed(3)}`;
  const left = `${(ex + px * 0.16).toFixed(3)},${(ey + py * 0.16).toFixed(3)}`;
  const right = `${(ex - px * 0.16).toFixed(3)},${(ey - py * 0.16).toFixed(3)}`;
  hintLayerEl.appendChild(svgEl('polygon', { points: `${tip} ${left} ${right}`, class: 'ice-hint-head' }));
}

function spawnSkidTrail(from: number, to: number): void {
  if (!state || !trailLayerEl) return;
  const fc = cellCenter(state.puzzle.size, from);
  const tc = cellCenter(state.puzzle.size, to);
  const line = svgEl('line', { x1: fc.x, y1: fc.y, x2: tc.x, y2: tc.y, class: 'ice-trail' });
  trailLayerEl.appendChild(line);
  window.requestAnimationFrame(() => {
    line.classList.add('fade');
  });
  window.setTimeout(() => {
    line.remove();
  }, 420);
}

function syncBoard(durationMs: number): void {
  if (!state) return;
  const { puzzle, redCell, helperCell, activePuck } = state;

  if (redPuckEl) {
    const rc = cellCenter(puzzle.size, redCell);
    redPuckEl.style.transitionDuration = `${durationMs}ms`;
    redPuckEl.style.transform = `translate(${rc.x}px, ${rc.y}px)`;
    redPuckEl.classList.toggle('active', puzzle.numPucks === 2 && activePuck === 0);
  }
  if (helperPuckEl && helperCell !== null) {
    const hc = cellCenter(puzzle.size, helperCell);
    helperPuckEl.style.transitionDuration = `${durationMs}ms`;
    helperPuckEl.style.transform = `translate(${hc.x}px, ${hc.y}px)`;
    helperPuckEl.classList.toggle('active', activePuck === 1);
  }

  pickRedBtnEl.classList.toggle('active', activePuck === 0);
  pickHelperBtnEl.classList.toggle('active', activePuck === 1);

  renderTargets();
  renderHint();

  movesLabelEl.textContent = `Deslizamientos: ${state.moveCount}`;
  parLabelEl.textContent = `Óptimo: ${puzzle.optimalMoves}`;
  undoBtnEl.disabled = state.solved || state.historyIndex <= 0;
  redoBtnEl.disabled = state.solved || state.historyIndex >= state.history.length - 1;
  hintBtnEl.disabled = state.solved;
  updateCheckpointButtons();
}

// ─────────────────────────────────────────────
// Game Logic
// ─────────────────────────────────────────────

function pushHistory(): void {
  if (!state) return;
  if (state.historyIndex < state.history.length - 1) {
    state.history = state.history.slice(0, state.historyIndex + 1);
  }
  state.history.push({
    redCell: state.redCell,
    helperCell: state.helperCell,
    moveCount: state.moveCount,
  });
  if (state.history.length > MAX_HISTORY) {
    state.history.shift();
  } else {
    state.historyIndex++;
  }
}

function slideActivePuck(dir: IceDir): void {
  if (!state || state.solved) return;
  const { puzzle, activePuck } = state;
  const from = activePuck === 0 ? state.redCell : state.helperCell;
  const blocker = activePuck === 0 ? state.helperCell : state.redCell;
  if (from === null) return;

  const to = computeSlideTarget(puzzle, from, blocker, dir);
  if (to === from) return;

  const dist = Math.abs(Math.floor(to / puzzle.size) - Math.floor(from / puzzle.size)) +
    Math.abs((to % puzzle.size) - (from % puzzle.size));
  const dur = Math.min(240, 95 + dist * 16);

  if (activePuck === 0) state.redCell = to;
  else state.helperCell = to;
  state.moveCount++;
  activeHint = null;
  pushHistory();
  spawnSkidTrail(from, to);

  if (state.redCell === puzzle.goalCell) {
    state.solved = true;
    stopTimer();
    syncBoard(dur);
    winDelayTimeout = window.setTimeout(() => {
      winDelayTimeout = null;
      showWinModal();
    }, dur + 60);
    return;
  }

  syncBoard(dur);
}

function selectPuck(puck: 0 | 1): void {
  if (!state || state.puzzle.numPucks !== 2 || state.activePuck === puck) return;
  state.activePuck = puck;
  syncBoard(0);
}

function undoMove(): void {
  if (!state || state.solved || state.historyIndex <= 0) return;
  state.historyIndex--;
  const e = state.history[state.historyIndex];
  state.redCell = e.redCell;
  state.helperCell = e.helperCell;
  state.moveCount = e.moveCount;
  activeHint = null;
  syncBoard(140);
}

function redoMove(): void {
  if (!state || state.solved || state.historyIndex >= state.history.length - 1) return;
  state.historyIndex++;
  const e = state.history[state.historyIndex];
  state.redCell = e.redCell;
  state.helperCell = e.helperCell;
  state.moveCount = e.moveCount;
  activeHint = null;
  syncBoard(140);
}

function showHint(): void {
  if (!state || state.solved) return;
  const hint = getIceHint(state.puzzle, state.redCell, state.helperCell);
  if (!hint) {
    showToast('No hay más movimientos sugeridos.');
    return;
  }
  activeHint = hint;
  if (state.puzzle.numPucks === 2) {
    state.activePuck = hint.puck;
  }
  syncBoard(0);
  const name = hint.puck === 0 ? 'la ficha roja' : 'la ficha azul';
  showToast(`Pista: desliza ${name} hacia ${DIR_NAMES[hint.dir]}.`);
}

function showWinModal(): void {
  if (!state) return;
  const elapsed = formatTime(getElapsedSeconds());
  winStatsEl.textContent = `Completado en ${elapsed} con ${formatMoves(state.moveCount)}.`;
  if (state.moveCount <= state.puzzle.optimalMoves) {
    winOptimalStatsEl.textContent = `¡Solución perfecta! El mínimo exacto era ${formatMoves(state.puzzle.optimalMoves)}.`;
  } else {
    winOptimalStatsEl.textContent = `El mínimo exacto para esta semilla era ${formatMoves(state.puzzle.optimalMoves)}.`;
  }
  winOverlayEl.classList.add('show');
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
  diffTagEl.textContent = cfg.numPucks === 2 ? `${cfg.label.toUpperCase()} · 2 FICHAS` : cfg.label.toUpperCase();
  loadingVeilEl.classList.add('show');

  pendingGenTimeout = window.setTimeout(() => {
    pendingGenTimeout = null;
    const puzzle = generateIcePuzzle(seedNum, diff);
    state = {
      seedNum,
      seedLabel,
      difficulty: diff,
      puzzle,
      redCell: puzzle.startRed,
      helperCell: puzzle.startHelper,
      activePuck: 0,
      solved: false,
      moveCount: 0,
      startTime: Date.now(),
      elapsedBeforeLoad: 0,
      history: [{ redCell: puzzle.startRed, helperCell: puzzle.startHelper, moveCount: 0 }],
      historyIndex: 0,
    };
    loadingVeilEl.classList.remove('show');
    buildBoardSvg();
    startTimer();
  }, 20);
}

function restartCurrentGame(): void {
  if (!state) return;
  cancelTimers();
  activeHint = null;
  state.redCell = state.puzzle.startRed;
  state.helperCell = state.puzzle.startHelper;
  state.activePuck = 0;
  state.solved = false;
  state.moveCount = 0;
  state.elapsedBeforeLoad = 0;
  state.history = [{ redCell: state.puzzle.startRed, helperCell: state.puzzle.startHelper, moveCount: 0 }];
  state.historyIndex = 0;
  winOverlayEl.classList.remove('show');
  syncBoard(0);
  startTimer();
}

function exitToMenu(): void {
  cancelTimers();
  stopTimer();
  closeAllModals();
  activeHint = null;
  state = null;
  gameAreaEl.classList.add('hidden');
  startMenuEl.classList.remove('hidden');
}

// ─────────────────────────────────────────────
// Checkpoints
// ─────────────────────────────────────────────

function openCreateCheckpointModal(): void {
  if (!state || state.solved) return;
  const list = getCheckpoints();
  if (list.length >= 3) {
    showToast('Ya tienes 3 checkpoints guardados.');
    return;
  }
  cpNameInputEl.value = `Punto ${list.length + 1}`;
  createCpOverlayEl.classList.add('show');
  cpNameInputEl.focus();
  cpNameInputEl.select();
}

function handleSaveCheckpoint(): void {
  if (!state || state.solved) return;
  const list = getCheckpoints();
  if (list.length >= 3) return;
  const name = cpNameInputEl.value.trim().slice(0, 20) || `Punto ${list.length + 1}`;
  list.push({
    id: Date.now(),
    name,
    dateStr: new Date().toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }),
    seedNum: state.seedNum,
    seedLabel: state.seedLabel,
    difficulty: state.difficulty,
    redCell: state.redCell,
    helperCell: state.helperCell,
    moveCount: state.moveCount,
    elapsedTime: getElapsedSeconds(),
  });
  saveCheckpoints(list);
  createCpOverlayEl.classList.remove('show');
  showToast(`Checkpoint «${name}» guardado.`);
}

function renderCheckpointList(): void {
  const list = getCheckpoints();
  cpListEl.innerHTML = '';
  if (list.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'checkpoint-empty';
    empty.textContent = 'No hay checkpoints guardados.';
    cpListEl.appendChild(empty);
    return;
  }

  for (const cp of list) {
    const item = document.createElement('div');
    item.className = 'checkpoint-item';

    const info = document.createElement('div');
    info.className = 'checkpoint-info';
    const title = document.createElement('div');
    title.className = 'checkpoint-name';
    title.textContent = cp.name;
    const meta = document.createElement('div');
    meta.className = 'checkpoint-meta';
    meta.textContent = `${DIFFICULTIES[cp.difficulty].label} · ${formatMoves(cp.moveCount)} · ${formatTime(cp.elapsedTime)} · ${cp.dateStr}`;
    info.appendChild(title);
    info.appendChild(meta);

    const actions = document.createElement('div');
    actions.className = 'checkpoint-actions';

    const loadBtn = document.createElement('button');
    loadBtn.type = 'button';
    loadBtn.className = 'btn primary';
    loadBtn.textContent = 'Cargar';
    loadBtn.addEventListener('click', () => loadCheckpoint(cp));

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn ghost';
    delBtn.textContent = 'Borrar';
    delBtn.addEventListener('click', () => {
      const next = getCheckpoints().filter((x) => x.id !== cp.id);
      saveCheckpoints(next);
      renderCheckpointList();
    });

    actions.appendChild(loadBtn);
    actions.appendChild(delBtn);
    item.appendChild(info);
    item.appendChild(actions);
    cpListEl.appendChild(item);
  }
}

function loadCheckpoint(cp: Checkpoint): void {
  if (!state) return;
  if (cp.seedNum !== state.seedNum || cp.difficulty !== state.difficulty) {
    showToast('Este checkpoint pertenece a otra partida.');
    return;
  }
  state.redCell = cp.redCell;
  state.helperCell = cp.helperCell;
  state.moveCount = cp.moveCount;
  state.elapsedBeforeLoad = cp.elapsedTime;
  state.solved = false;
  state.history = [{ redCell: cp.redCell, helperCell: cp.helperCell, moveCount: cp.moveCount }];
  state.historyIndex = 0;
  activeHint = null;
  loadCpOverlayEl.classList.remove('show');
  syncBoard(0);
  startTimer();
  showToast(`Checkpoint «${cp.name}» cargado.`);
}

// ─────────────────────────────────────────────
// Pointer Swipe, Tap & Keyboard
// ─────────────────────────────────────────────

boardSvgEl.addEventListener('pointerdown', (e) => {
  if (!state || state.solved) return;
  const target = e.target instanceof Element ? e.target : null;
  const puckEl = target?.closest('.ice-puck');
  const puckAttr = puckEl?.getAttribute('data-puck');
  const puck = puckAttr === '0' ? 0 : puckAttr === '1' ? 1 : null;
  if (puck !== null) {
    selectPuck(puck);
  }
  swipeStart = { x: e.clientX, y: e.clientY, pointerId: e.pointerId, puck };
  boardSvgEl.setPointerCapture(e.pointerId);
});

boardSvgEl.addEventListener('pointerup', (e) => {
  if (!state || !swipeStart || e.pointerId !== swipeStart.pointerId) return;
  const dx = e.clientX - swipeStart.x;
  const dy = e.clientY - swipeStart.y;
  const dist = Math.hypot(dx, dy);
  swipeStart = null;

  if (dist >= SWIPE_THRESHOLD_PX) {
    let dir: IceDir;
    if (Math.abs(dx) >= Math.abs(dy)) dir = dx > 0 ? 1 : 3;
    else dir = dy > 0 ? 2 : 0;
    slideActivePuck(dir);
    return;
  }

  // Short tap: check if user tapped a legal ray / landing dot
  const el = document.elementFromPoint(e.clientX, e.clientY);
  const dirStr = el?.getAttribute('data-dir');
  if (dirStr !== null && dirStr !== undefined) {
    const dir = Number(dirStr);
    if (dir >= 0 && dir <= 3) slideActivePuck(dir as IceDir);
  }
});

boardSvgEl.addEventListener('pointercancel', () => {
  swipeStart = null;
});

function handleKeyDown(e: KeyboardEvent): void {
  if (!state || gameAreaEl.classList.contains('hidden') || isAnyOverlayOpen()) return;
  const key = e.key.toLowerCase();

  if ((e.ctrlKey || e.metaKey) && key === 'z') {
    e.preventDefault();
    if (e.shiftKey) redoMove();
    else undoMove();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && key === 'y') {
    e.preventDefault();
    redoMove();
    return;
  }

  if (key === 'arrowup' || key === 'w') {
    e.preventDefault();
    slideActivePuck(0);
  } else if (key === 'arrowright' || key === 'd') {
    e.preventDefault();
    slideActivePuck(1);
  } else if (key === 'arrowdown' || key === 's') {
    e.preventDefault();
    slideActivePuck(2);
  } else if (key === 'arrowleft' || key === 'a') {
    e.preventDefault();
    slideActivePuck(3);
  } else if ((key === 'tab' || key === ' ') && state.puzzle.numPucks === 2) {
    e.preventDefault();
    selectPuck(state.activePuck === 0 ? 1 : 0);
  } else if (key === 'h') {
    e.preventDefault();
    showHint();
  }
}

// ─────────────────────────────────────────────
// Menu & Event Wiring
// ─────────────────────────────────────────────

function renderMenuDiffs(): void {
  menuDiffGridEl.innerHTML = '';
  for (const key of DIFF_ORDER) {
    const cfg = DIFFICULTIES[key];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `diff-vertical-btn${selectedDifficulty === key ? ' active' : ''}`;
    btn.dataset.diff = key;
    const label = document.createElement('span');
    label.className = 'diff-name';
    label.textContent = cfg.label;
    const sub = document.createElement('span');
    sub.className = 'diff-hint';
    sub.textContent = cfg.sub;
    btn.appendChild(label);
    btn.appendChild(sub);
    btn.addEventListener('click', () => {
      selectedDifficulty = key;
      renderMenuDiffs();
    });
    menuDiffGridEl.appendChild(btn);
  }
}

function init(): void {
  createHeader({ showBackButton: true, title: 'Deslizar sobre Hielo' });
  renderMenuDiffs();

  startGameBtnEl.addEventListener('click', () => startNewGame(selectedDifficulty, menuSeedInputEl.value));
  menuSeedInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') startNewGame(selectedDifficulty, menuSeedInputEl.value);
  });
  menuHelpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpCloseBtnEl.addEventListener('click', () => helpModalEl.classList.remove('show'));
  bindModalDismiss(helpModalEl, () => helpModalEl.classList.remove('show'));

  pickRedBtnEl.addEventListener('click', () => selectPuck(0));
  pickHelperBtnEl.addEventListener('click', () => selectPuck(1));

  undoBtnEl.addEventListener('click', undoMove);
  redoBtnEl.addEventListener('click', redoMove);
  hintBtnEl.addEventListener('click', showHint);

  createCpBtnEl.addEventListener('click', openCreateCheckpointModal);
  cancelCpBtnEl.addEventListener('click', () => createCpOverlayEl.classList.remove('show'));
  saveCpBtnEl.addEventListener('click', handleSaveCheckpoint);
  cpNameInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') handleSaveCheckpoint();
  });
  bindModalDismiss(createCpOverlayEl, () => createCpOverlayEl.classList.remove('show'));

  loadCpBtnEl.addEventListener('click', () => {
    renderCheckpointList();
    loadCpOverlayEl.classList.add('show');
  });
  closeCpBtnEl.addEventListener('click', () => loadCpOverlayEl.classList.remove('show'));
  bindModalDismiss(loadCpOverlayEl, () => loadCpOverlayEl.classList.remove('show'));

  confirmCancelBtnEl.addEventListener('click', hideConfirmModal);
  confirmOkBtnEl.addEventListener('click', () => {
    const cb = confirmCallback;
    hideConfirmModal();
    if (cb) cb();
  });
  bindModalDismiss(confirmOverlayEl, hideConfirmModal);

  restartBtnEl.addEventListener('click', () => {
    if (!state) return;
    if (state.moveCount > 0 && !state.solved) {
      showConfirmModal('¿Reiniciar pista?', 'Se perderán los deslizamientos actuales.', restartCurrentGame);
    } else {
      restartCurrentGame();
    }
  });
  exitBtnEl.addEventListener('click', () => {
    if (!state) return;
    if (state.moveCount > 0 && !state.solved) {
      showConfirmModal('¿Salir al menú?', 'Se perderá el progreso de la partida actual.', exitToMenu);
    } else {
      exitToMenu();
    }
  });

  winRestartBtnEl.addEventListener('click', restartCurrentGame);
  winReplayBtnEl.addEventListener('click', () => startNewGame(state?.difficulty ?? selectedDifficulty, ''));
  winHomeBtnEl.addEventListener('click', exitToMenu);

  window.addEventListener('keydown', handleKeyDown);
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isAnyOverlayOpen()) {
      closeAllModals();
    }
  });
}

init();
