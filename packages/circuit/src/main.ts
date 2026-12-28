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
  CircuitHint,
  CircuitPuzzle,
  DIFFICULTIES,
  DIFF_ORDER,
  DIR_E,
  DIR_N,
  DIR_S,
  DIR_W,
  DifficultyKey,
  analyzeCircuit,
  generateCircuitPuzzle,
  getCircuitHint,
  popcount4,
  rotateMaskCW,
} from './core';
import { parseSeed, randomSeed } from './rng';

interface HistoryEntry {
  masks: number[];
  moveCount: number;
}

interface GameState {
  seedNum: number;
  seedLabel: string;
  difficulty: DifficultyKey;
  puzzle: CircuitPuzzle;
  masks: number[];
  visualAngles: number[];
  locked: boolean[];
  cursor: number;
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
  masks: number[];
  locked: boolean[];
  moveCount: number;
  elapsedTime: number;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const STORAGE_KEY = 'sourceplay-circuit-checkpoints';
const MAX_HISTORY = 200;
const BOARD_PAD = 0.28;

let state: GameState | null = null;
let selectedDifficulty: DifficultyKey = 'medio';
let lockMode = false;
let timerInterval: number | null = null;
let pendingGenTimeout: number | null = null;
let confirmCallback: (() => void) | null = null;
let activeHint: CircuitHint | null = null;
let longPressTimer: number | null = null;
let longPressFired = false;

let tileGroups: SVGGElement[] = [];
let rotatorGroups: SVGGElement[] = [];

// DOM refs
const startMenuEl = document.getElementById('startMenu') as HTMLDivElement;
const gameAreaEl = document.getElementById('gameArea') as HTMLDivElement;
const menuDiffGridEl = document.getElementById('menuDiffGrid') as HTMLDivElement;
const menuSeedInputEl = document.getElementById('menuSeedInput') as HTMLInputElement;
const startGameBtnEl = document.getElementById('startGameBtn') as HTMLButtonElement;
const menuHelpBtnEl = document.getElementById('menuHelpBtn') as HTMLButtonElement;

const seedLabelEl = document.getElementById('seedLabel') as HTMLElement;
const nodesLabelEl = document.getElementById('nodesLabel') as HTMLElement;
const diffTagEl = document.getElementById('diffTag') as HTMLElement;
const boardSvgEl = document.getElementById('boardSvg') as unknown as SVGSVGElement;
const loadingVeilEl = document.getElementById('loadingVeil') as HTMLDivElement;
const movesLabelEl = document.getElementById('movesLabel') as HTMLElement;
const parLabelEl = document.getElementById('parLabel') as HTMLElement;
const timerEl = document.getElementById('timer') as HTMLElement;

const undoBtnEl = document.getElementById('undoBtn') as HTMLButtonElement;
const redoBtnEl = document.getElementById('redoBtn') as HTMLButtonElement;
const lockModeBtnEl = document.getElementById('lockModeBtn') as HTMLButtonElement;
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
  return count === 1 ? '1 giro' : `${count} giros`;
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
  if (!Array.isArray(c.masks) || c.masks.length !== total) return false;
  if (!c.masks.every((m) => typeof m === 'number' && Number.isInteger(m) && m >= 0 && m <= 15)) return false;
  if (!Array.isArray(c.locked) || c.locked.length !== total || !c.locked.every((b) => typeof b === 'boolean')) return false;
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

function cancelPendingGen(): void {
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

function setLockMode(enabled: boolean): void {
  lockMode = enabled;
  lockModeBtnEl.classList.toggle('active', lockMode);
  lockModeBtnEl.setAttribute('aria-pressed', String(lockMode));
}

// ─────────────────────────────────────────────
// SVG Rendering
// ─────────────────────────────────────────────

function buildWirePathD(mask: number): string {
  const parts: string[] = [];
  if (mask & DIR_N) parts.push('M 0 0 L 0 -0.5');
  if (mask & DIR_E) parts.push('M 0 0 L 0.5 0');
  if (mask & DIR_S) parts.push('M 0 0 L 0 0.5');
  if (mask & DIR_W) parts.push('M 0 0 L -0.5 0');
  return parts.join(' ');
}

function buildBoardSvg(): void {
  if (!state) return;
  const { puzzle } = state;
  const { size, wrap, sourceIndex, initialMasks } = puzzle;

  boardSvgEl.innerHTML = '';
  boardSvgEl.setAttribute(
    'viewBox',
    `${-BOARD_PAD} ${-BOARD_PAD} ${size + BOARD_PAD * 2} ${size + BOARD_PAD * 2}`
  );

  // Blueprint background + grid lines
  const bgLayer = svgEl('g');
  bgLayer.appendChild(svgEl('rect', { x: 0, y: 0, width: size, height: size, class: 'cc-board-bg' }));

  for (let i = 1; i < size; i++) {
    bgLayer.appendChild(svgEl('line', { x1: i, y1: 0, x2: i, y2: size, class: 'cc-grid-line' }));
    bgLayer.appendChild(svgEl('line', { x1: 0, y1: i, x2: size, y2: i, class: 'cc-grid-line' }));
  }

  bgLayer.appendChild(svgEl('rect', {
    x: 0,
    y: 0,
    width: size,
    height: size,
    class: wrap ? 'cc-outer-frame wrap' : 'cc-outer-frame',
  }));

  if (wrap) {
    // Subtle connector ticks outside the border to emphasize wrap-around edges
    for (let i = 0; i < size; i++) {
      const mid = i + 0.5;
      bgLayer.appendChild(svgEl('line', { x1: mid, y1: -0.14, x2: mid, y2: -0.02, class: 'cc-wrap-notch' }));
      bgLayer.appendChild(svgEl('line', { x1: mid, y1: size + 0.02, x2: mid, y2: size + 0.14, class: 'cc-wrap-notch' }));
      bgLayer.appendChild(svgEl('line', { x1: -0.14, y1: mid, x2: -0.02, y2: mid, class: 'cc-wrap-notch' }));
      bgLayer.appendChild(svgEl('line', { x1: size + 0.02, y1: mid, x2: size + 0.14, y2: mid, class: 'cc-wrap-notch' }));
    }
  }
  boardSvgEl.appendChild(bgLayer);

  // Tiles layer
  const tilesLayer = svgEl('g');
  tileGroups = [];
  rotatorGroups = [];

  for (let idx = 0; idx < size * size; idx++) {
    const r = Math.floor(idx / size);
    const c = idx % size;
    const baseMask = initialMasks[idx];
    const deg = popcount4(baseMask);

    const g = svgEl('g', {
      class: 'cc-tile',
      'data-idx': String(idx),
      transform: `translate(${c + 0.5}, ${r + 0.5})`,
    });

    g.appendChild(svgEl('rect', {
      x: -0.5,
      y: -0.5,
      width: 1,
      height: 1,
      class: 'cc-tile-hit',
    }));

    g.appendChild(svgEl('rect', {
      x: -0.45,
      y: -0.45,
      width: 0.9,
      height: 0.9,
      rx: 0.08,
      class: 'cc-hint-ring',
    }));

    const rot = svgEl('g', { class: 'cc-rotator' });
    // Symmetric invisible bounding rect keeps fill-box center locked at (0,0)
    rot.appendChild(svgEl('rect', {
      x: -0.5,
      y: -0.5,
      width: 1,
      height: 1,
      fill: 'rgba(0,0,0,0)',
      'pointer-events': 'none',
    }));

    const d = buildWirePathD(baseMask);
    if (d) {
      rot.appendChild(svgEl('path', { d, class: 'cc-wire-casing' }));
      rot.appendChild(svgEl('path', { d, class: 'cc-wire-core' }));
    }

    if (idx === sourceIndex) {
      rot.appendChild(svgEl('polygon', {
        points: '0,-0.28 0.28,0 0,0.28 -0.28,0',
        class: 'cc-source-ring',
      }));
      rot.appendChild(svgEl('circle', { cx: 0, cy: 0, r: 0.085, class: 'cc-source-core' }));
    } else if (deg === 1) {
      rot.appendChild(svgEl('circle', { cx: 0, cy: 0, r: 0.19, class: 'cc-cap-node' }));
    } else if (deg >= 2) {
      rot.appendChild(svgEl('circle', { cx: 0, cy: 0, r: 0.09, class: 'cc-wire-casing', 'stroke-width': 0.05 }));
    }

    g.appendChild(rot);

    // Subtle corner lock pins
    const pinOff = 0.37;
    g.appendChild(svgEl('circle', { cx: -pinOff, cy: -pinOff, r: 0.045, class: 'cc-lock-pin' }));
    g.appendChild(svgEl('circle', { cx: pinOff, cy: -pinOff, r: 0.045, class: 'cc-lock-pin' }));
    g.appendChild(svgEl('circle', { cx: -pinOff, cy: pinOff, r: 0.045, class: 'cc-lock-pin' }));
    g.appendChild(svgEl('circle', { cx: pinOff, cy: pinOff, r: 0.045, class: 'cc-lock-pin' }));

    g.appendChild(svgEl('rect', {
      x: -0.47,
      y: -0.47,
      width: 0.94,
      height: 0.94,
      rx: 0.06,
      class: 'cc-tile-cursor',
    }));

    tilesLayer.appendChild(g);
    tileGroups.push(g);
    rotatorGroups.push(rot);
  }

  boardSvgEl.appendChild(tilesLayer);
  syncBoardState();
}

function alignVisualAnglesToMasks(): void {
  if (!state) return;
  const { puzzle, masks, visualAngles } = state;
  for (let i = 0; i < masks.length; i++) {
    const base = puzzle.initialMasks[i];
    const target = masks[i];
    const curAngle = visualAngles[i];
    const curSteps = ((Math.round(curAngle / 90) % 4) + 4) % 4;
    if (rotateMaskCW(base, curSteps) === target) continue;

    // Pick shortest delta (-1, +1, +2) that aligns baseMask -> targetMask
    const candidates = [1, -1, 2];
    for (const delta of candidates) {
      const nextSteps = ((curSteps + delta) % 4 + 4) % 4;
      if (rotateMaskCW(base, nextSteps) === target) {
        visualAngles[i] = curAngle + delta * 90;
        break;
      }
    }
  }
}

function syncBoardState(): void {
  if (!state) return;
  const { puzzle, masks, locked, visualAngles, cursor } = state;
  const analysis = analyzeCircuit(masks, puzzle.size, puzzle.sourceIndex, puzzle.wrap);

  for (let i = 0; i < tileGroups.length; i++) {
    const g = tileGroups[i];
    g.classList.toggle('energized', analysis.energized[i]);
    g.classList.toggle('in-loop', analysis.inLoop[i]);
    g.classList.toggle('locked', locked[i]);
    g.classList.toggle('cursor', i === cursor);
    g.classList.toggle('hinted', activeHint !== null && activeHint.index === i);
    rotatorGroups[i].style.transform = `rotate(${visualAngles[i]}deg)`;
  }

  nodesLabelEl.textContent = `Nodos: ${analysis.energizedCount}/${puzzle.size * puzzle.size}`;
  movesLabelEl.textContent = `Giros: ${state.moveCount}`;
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
  state.history.push({ masks: state.masks.slice(), moveCount: state.moveCount });
  if (state.history.length > MAX_HISTORY) {
    state.history.shift();
  } else {
    state.historyIndex++;
  }
}

function rotateTile(idx: number, deltaSteps: 1 | -1 | 2): void {
  if (!state || state.solved) return;
  if (idx < 0 || idx >= state.masks.length) return;
  if (state.locked[idx]) {
    showToast('Casilla bloqueada. Desbloquéala primero.');
    return;
  }

  const nextMask = rotateMaskCW(state.masks[idx], deltaSteps);
  state.masks[idx] = nextMask;
  state.visualAngles[idx] += deltaSteps * 90;
  state.moveCount += Math.abs(deltaSteps);
  state.cursor = idx;
  activeHint = null;
  pushHistory();

  const analysis = analyzeCircuit(state.masks, state.puzzle.size, state.puzzle.sourceIndex, state.puzzle.wrap);
  if (analysis.isSolved) {
    state.solved = true;
    stopTimer();
    syncBoardState();
    showWinModal();
    return;
  }

  syncBoardState();
}

function toggleLock(idx: number): void {
  if (!state || state.solved) return;
  if (idx < 0 || idx >= state.locked.length) return;
  state.locked[idx] = !state.locked[idx];
  state.cursor = idx;
  if (activeHint && activeHint.index === idx) {
    activeHint.wasLocked = state.locked[idx];
  }
  syncBoardState();
}

function undoMove(): void {
  if (!state || state.solved || state.historyIndex <= 0) return;
  state.historyIndex--;
  const entry = state.history[state.historyIndex];
  state.masks = entry.masks.slice();
  state.moveCount = entry.moveCount;
  activeHint = null;
  alignVisualAnglesToMasks();
  syncBoardState();
}

function redoMove(): void {
  if (!state || state.solved || state.historyIndex >= state.history.length - 1) return;
  state.historyIndex++;
  const entry = state.history[state.historyIndex];
  state.masks = entry.masks.slice();
  state.moveCount = entry.moveCount;
  activeHint = null;
  alignVisualAnglesToMasks();
  syncBoardState();
}

function showHint(): void {
  if (!state || state.solved) return;
  const hint = getCircuitHint(state.puzzle, state.masks, state.locked);
  if (!hint) {
    showToast('El circuito ya está resuelto.');
    return;
  }
  activeHint = hint;
  state.cursor = hint.index;
  syncBoardState();

  const dirMsg =
    hint.deltaSteps === 1
      ? 'gira 1 vez en sentido horario'
      : hint.deltaSteps === -1
      ? 'gira 1 vez en sentido antihorario'
      : 'gira 180° (2 giros)';
  const lockMsg = hint.wasLocked ? ' (está bloqueada)' : '';
  showToast(`Pista: ${dirMsg} en la casilla marcada${lockMsg}.`);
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
  cancelPendingGen();
  stopTimer();
  closeAllModals();
  activeHint = null;
  setLockMode(false);
  clearCheckpoints();

  const clean = seedInput.trim();
  const seedNum = clean.length > 0 ? parseSeed(clean) : randomSeed();
  const seedLabel = clean.length > 0 ? clean : `#${seedNum}`;
  const cfg = DIFFICULTIES[diff];

  startMenuEl.classList.add('hidden');
  gameAreaEl.classList.remove('hidden');
  seedLabelEl.textContent = seedLabel;
  diffTagEl.textContent = cfg.wrap ? `${cfg.label.toUpperCase()} · UNIDOS` : cfg.label.toUpperCase();
  loadingVeilEl.classList.add('show');

  pendingGenTimeout = window.setTimeout(() => {
    pendingGenTimeout = null;
    const puzzle = generateCircuitPuzzle(seedNum, diff);
    state = {
      seedNum,
      seedLabel,
      difficulty: diff,
      puzzle,
      masks: puzzle.initialMasks.slice(),
      visualAngles: new Array<number>(puzzle.size * puzzle.size).fill(0),
      locked: new Array<boolean>(puzzle.size * puzzle.size).fill(false),
      cursor: puzzle.sourceIndex,
      solved: false,
      moveCount: 0,
      startTime: Date.now(),
      elapsedBeforeLoad: 0,
      history: [{ masks: puzzle.initialMasks.slice(), moveCount: 0 }],
      historyIndex: 0,
    };
    loadingVeilEl.classList.remove('show');
    buildBoardSvg();
    startTimer();
  }, 20);
}

function restartCurrentGame(): void {
  if (!state) return;
  activeHint = null;
  state.masks = state.puzzle.initialMasks.slice();
  state.locked.fill(false);
  state.solved = false;
  state.moveCount = 0;
  state.elapsedBeforeLoad = 0;
  state.history = [{ masks: state.puzzle.initialMasks.slice(), moveCount: 0 }];
  state.historyIndex = 0;
  state.cursor = state.puzzle.sourceIndex;
  winOverlayEl.classList.remove('show');
  alignVisualAnglesToMasks();
  syncBoardState();
  startTimer();
}

function exitToMenu(): void {
  cancelPendingGen();
  stopTimer();
  closeAllModals();
  activeHint = null;
  setLockMode(false);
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
    masks: state.masks.slice(),
    locked: state.locked.slice(),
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
  state.masks = cp.masks.slice();
  state.locked = cp.locked.slice();
  state.moveCount = cp.moveCount;
  state.elapsedBeforeLoad = cp.elapsedTime;
  state.solved = false;
  state.history = [{ masks: cp.masks.slice(), moveCount: cp.moveCount }];
  state.historyIndex = 0;
  activeHint = null;
  loadCpOverlayEl.classList.remove('show');
  alignVisualAnglesToMasks();
  syncBoardState();
  startTimer();
  showToast(`Checkpoint «${cp.name}» cargado.`);
}

// ─────────────────────────────────────────────
// Pointer & Keyboard Handlers
// ─────────────────────────────────────────────

function getTileIdxFromTarget(target: EventTarget | null): number {
  if (!(target instanceof Element)) return -1;
  const g = target.closest('.cc-tile');
  if (!g) return -1;
  const raw = g.getAttribute('data-idx');
  return raw !== null ? Number(raw) : -1;
}

function clearLongPress(): void {
  if (longPressTimer !== null) {
    clearTimeout(longPressTimer);
    longPressTimer = null;
  }
}

boardSvgEl.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  const idx = getTileIdxFromTarget(e.target);
  if (idx !== -1) rotateTile(idx, -1);
});

boardSvgEl.addEventListener('pointerdown', (e) => {
  if (e.button === 2) return;
  const idx = getTileIdxFromTarget(e.target);
  if (idx === -1) return;
  longPressFired = false;
  clearLongPress();
  if (e.pointerType === 'touch') {
    longPressTimer = window.setTimeout(() => {
      longPressFired = true;
      toggleLock(idx);
    }, 420);
  }
});

boardSvgEl.addEventListener('pointerup', clearLongPress);
boardSvgEl.addEventListener('pointercancel', clearLongPress);
boardSvgEl.addEventListener('pointerleave', clearLongPress);

boardSvgEl.addEventListener('click', (e) => {
  if (longPressFired) {
    longPressFired = false;
    return;
  }
  const idx = getTileIdxFromTarget(e.target);
  if (idx === -1) return;
  if (lockMode || e.shiftKey) {
    toggleLock(idx);
  } else {
    rotateTile(idx, 1);
  }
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

  const size = state.puzzle.size;
  let r = Math.floor(state.cursor / size);
  let c = state.cursor % size;
  let moved = false;

  if (key === 'arrowup' || key === 'w') {
    r = state.puzzle.wrap ? (r - 1 + size) % size : Math.max(0, r - 1);
    moved = true;
  } else if (key === 'arrowdown' || key === 's') {
    r = state.puzzle.wrap ? (r + 1) % size : Math.min(size - 1, r + 1);
    moved = true;
  } else if (key === 'arrowleft' || key === 'a') {
    c = state.puzzle.wrap ? (c - 1 + size) % size : Math.max(0, c - 1);
    moved = true;
  } else if (key === 'arrowright' || key === 'd') {
    c = state.puzzle.wrap ? (c + 1) % size : Math.min(size - 1, c + 1);
    moved = true;
  }

  if (moved) {
    e.preventDefault();
    state.cursor = r * size + c;
    syncBoardState();
    return;
  }

  if (key === ' ' || key === 'enter' || key === 'e') {
    e.preventDefault();
    if (lockMode) toggleLock(state.cursor);
    else rotateTile(state.cursor, 1);
  } else if (key === 'q') {
    e.preventDefault();
    rotateTile(state.cursor, -1);
  } else if (key === 'l') {
    e.preventDefault();
    toggleLock(state.cursor);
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
  createHeader({ showBackButton: true, title: 'Circuito' });
  renderMenuDiffs();

  startGameBtnEl.addEventListener('click', () => startNewGame(selectedDifficulty, menuSeedInputEl.value));
  menuSeedInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') startNewGame(selectedDifficulty, menuSeedInputEl.value);
  });
  menuHelpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpCloseBtnEl.addEventListener('click', () => helpModalEl.classList.remove('show'));
  bindModalDismiss(helpModalEl, () => helpModalEl.classList.remove('show'));

  undoBtnEl.addEventListener('click', undoMove);
  redoBtnEl.addEventListener('click', redoMove);
  lockModeBtnEl.addEventListener('click', () => {
    setLockMode(!lockMode);
    showToast(lockMode ? 'Modo bloqueo activado.' : 'Modo giro activado.');
  });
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
      showConfirmModal('¿Reiniciar circuito?', 'Se perderán los giros actuales.', restartCurrentGame);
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
