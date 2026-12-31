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
  FLOW_PALETTE,
  FlowHint,
  FlowPuzzle,
  applyPipeStep,
  areOrthAdjacent,
  evaluateFlow,
  generateFlowPuzzle,
  getFlowHint,
} from './core';
import { parseSeed, randomSeed } from './rng';

const CHECKPOINTS_KEY = 'sourceplay-flow-checkpoints-v1';
const MAX_HISTORY = 150;
const SVG_NS = 'http://www.w3.org/2000/svg';

interface Checkpoint {
  id: number;
  name: string;
  dateStr: string;
  seedNum: number;
  seedLabel: string;
  difficulty: DifficultyKey;
  paths: number[][];
  elapsedTime: number;
}

interface GameState {
  seedNum: number;
  seedLabel: string;
  difficulty: DifficultyKey;
  puzzle: FlowPuzzle;
  paths: number[][];
  activeColor: number | null;
  cursor: number | null;
  solved: boolean;
  startTime: number;
  elapsedBeforeLoad: number;
  history: number[][][];
  historyIndex: number;
}

let selectedDifficulty: DifficultyKey = 'medio';
let state: GameState | null = null;
let activeHint: FlowHint | null = null;
let hintClearTimer: number | null = null;
let timerInterval: number | null = null;
let pendingGenTimeout: number | null = null;
let confirmAction: (() => void) | null = null;
let lastWarnKey = '';

let cellEls: HTMLDivElement[] = [];
let nodeEls: HTMLDivElement[][] = [];
let swatchEls: HTMLButtonElement[] = [];

// Pointer drag tracking
let activePointerId: number | null = null;
let draggingColor: number | null = null;
let dragStartCell: number | null = null;
let lastDragCell: number | null = null;
let dragMoved = false;
let dragPrevPath: number[] = [];
let dragPreSnapshot = '';
let dragIsEndpoint = false;

function getEl<T extends Element>(id: string): T {
  return document.getElementById(id) as unknown as T;
}

const startMenuEl = getEl<HTMLDivElement>('startMenu');
const gameAreaEl = getEl<HTMLDivElement>('gameArea');
const menuDiffGridEl = getEl<HTMLDivElement>('menuDiffGrid');
const menuSeedInputEl = getEl<HTMLInputElement>('menuSeedInput');
const startGameBtnEl = getEl<HTMLButtonElement>('startGameBtn');
const menuHelpBtnEl = getEl<HTMLButtonElement>('menuHelpBtn');
const seedLabelEl = getEl<HTMLElement>('seedLabel');
const flowsBadgeEl = getEl<HTMLElement>('flowsBadge');
const diffTagEl = getEl<HTMLElement>('diffTag');
const colorBarEl = getEl<HTMLDivElement>('colorBar');
const boardEl = getEl<HTMLDivElement>('board');
const gridLayerEl = getEl<HTMLDivElement>('gridLayer');
const pipeSvgEl = getEl<SVGSVGElement>('pipeSvg');
const nodeLayerEl = getEl<HTMLDivElement>('nodeLayer');
const loadingVeilEl = getEl<HTMLDivElement>('loadingVeil');
const undoBtnEl = getEl<HTMLButtonElement>('undoBtn');
const redoBtnEl = getEl<HTMLButtonElement>('redoBtn');
const createCpBtnEl = getEl<HTMLButtonElement>('createCheckpointBtn');
const loadCpBtnEl = getEl<HTMLButtonElement>('gameLoadCheckpointBtn');
const hintBtnEl = getEl<HTMLButtonElement>('hintBtn');
const helpBtnEl = getEl<HTMLButtonElement>('helpBtn');
const restartBtnEl = getEl<HTMLButtonElement>('restartGameBtn');
const exitBtnEl = getEl<HTMLButtonElement>('exitToMenuBtn');
const coverageLabelEl = getEl<HTMLElement>('coverageLabel');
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

function clonePaths(paths: readonly (readonly number[])[]): number[][] {
  return paths.map((p) => p.slice());
}

function emptyPaths(k: number): number[][] {
  return Array.from({ length: k }, () => []);
}

function findEndpointColor(puzzle: FlowPuzzle, cell: number): number {
  for (const p of puzzle.pairs) {
    if (p.start === cell || p.end === cell) return p.id;
  }
  return -1;
}

function isFlowConnected(puzzle: FlowPuzzle, colorId: number, path: readonly number[]): boolean {
  if (path.length < 2) return false;
  const pair = puzzle.pairs[colorId];
  const first = path[0];
  const last = path[path.length - 1];
  return (first === pair.start && last === pair.end) || (first === pair.end && last === pair.start);
}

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
      Array.isArray((item as Checkpoint).paths) &&
      (item as Checkpoint).paths.every(
        (p) => Array.isArray(p) && p.every((n) => typeof n === 'number' && Number.isInteger(n))
      )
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

function clearHintVisual(): void {
  if (hintClearTimer !== null) {
    clearTimeout(hintClearTimer);
    hintClearTimer = null;
  }
  activeHint = null;
}

function pushHistory(): void {
  if (!state) return;
  if (state.historyIndex < state.history.length - 1) {
    state.history = state.history.slice(0, state.historyIndex + 1);
  }
  state.history.push(clonePaths(state.paths));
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
  state.paths = clonePaths(state.history[state.historyIndex]);
  clearHintVisual();
  lastWarnKey = '';
  syncBoard();
  updateHistoryButtons();
}

function redoMove(): void {
  if (!state || state.solved || state.historyIndex >= state.history.length - 1) return;
  state.historyIndex++;
  state.paths = clonePaths(state.history[state.historyIndex]);
  clearHintVisual();
  lastWarnKey = '';
  syncBoard();
  updateHistoryButtons();
}

function buildBoardDom(): void {
  if (!state) return;
  const { size: n, pairs } = state.puzzle;
  boardEl.style.setProperty('--fl-size', String(n));
  pipeSvgEl.setAttribute('viewBox', `0 0 ${n * 100} ${n * 100}`);
  pipeSvgEl.setAttribute('preserveAspectRatio', 'xMidYMid meet');

  gridLayerEl.innerHTML = '';
  nodeLayerEl.innerHTML = '';
  colorBarEl.innerHTML = '';
  cellEls = [];
  nodeEls = [];
  swatchEls = [];

  for (let i = 0; i < n * n; i++) {
    const cell = document.createElement('div');
    cell.className = 'fl-cell';
    cell.dataset.idx = String(i);
    cell.setAttribute('role', 'gridcell');
    const r = Math.floor(i / n);
    const c = i % n;
    cell.setAttribute('aria-label', `Fila ${r + 1}, columna ${c + 1}`);
    gridLayerEl.appendChild(cell);
    cellEls.push(cell);
  }

  for (let c = 0; c < pairs.length; c++) {
    const pair = pairs[c];
    const palette = FLOW_PALETTE[c % FLOW_PALETTE.length];
    const pairNodes: HTMLDivElement[] = [];

    for (const epCell of [pair.start, pair.end]) {
      const r = Math.floor(epCell / n);
      const col = epCell % n;
      const slot = document.createElement('div');
      slot.className = 'fl-node-slot';
      slot.style.gridRow = String(r + 1);
      slot.style.gridColumn = String(col + 1);

      const disc = document.createElement('div');
      disc.className = 'fl-node';
      disc.style.setProperty('--fl-node-bg', `var(--fl-c${c})`);
      disc.style.setProperty('--fl-node-ink', `var(--fl-c${c}-ink)`);
      disc.textContent = String(c + 1);
      disc.setAttribute('aria-hidden', 'true');
      slot.appendChild(disc);
      nodeLayerEl.appendChild(slot);
      pairNodes.push(disc);

      cellEls[epCell].setAttribute('aria-label', `Extremo flujo ${c + 1} (${palette.name}), fila ${r + 1}, columna ${col + 1}`);
    }
    nodeEls.push(pairNodes);

    const swatch = document.createElement('button');
    swatch.type = 'button';
    swatch.className = 'fl-swatch';
    swatch.dataset.color = String(c);
    swatch.style.setProperty('--fl-swatch-bg', `var(--fl-c${c})`);
    swatch.style.setProperty('--fl-swatch-ink', `var(--fl-c${c}-ink)`);
    swatch.textContent = String(c + 1);
    swatch.setAttribute('aria-label', `Flujo ${c + 1} (${palette.name})`);
    swatch.setAttribute('aria-pressed', 'false');
    swatch.addEventListener('click', () => {
      if (!state || state.solved) return;
      state.activeColor = c;
      const p = state.paths[c];
      state.cursor = p.length > 0 ? p[p.length - 1] : state.puzzle.pairs[c].start;
      syncBoard();
    });
    colorBarEl.appendChild(swatch);
    swatchEls.push(swatch);
  }

  syncBoard();
}

function buildPipePathD(size: number, cells: readonly number[]): string {
  if (cells.length < 2) return '';
  let d = '';
  for (let i = 0; i < cells.length; i++) {
    const r = Math.floor(cells[i] / size);
    const c = cells[i] % size;
    const x = c * 100 + 50;
    const y = r * 100 + 50;
    d += i === 0 ? `M ${x} ${y}` : ` L ${x} ${y}`;
  }
  return d;
}

function renderPipes(size: number, paths: readonly (readonly number[])[], connected: readonly boolean[], selfTouchEdges: [number, number][]): void {
  pipeSvgEl.innerHTML = '';

  const strokeWidth = size <= 5 ? 36 : size === 6 ? 38 : size === 7 ? 40 : 42;

  for (let c = 0; c < paths.length; c++) {
    const path = paths[c];
    if (path.length < 2) continue;
    const d = buildPipePathD(size, path);

    if (connected[c]) {
      const halo = document.createElementNS(SVG_NS, 'path');
      halo.setAttribute('d', d);
      halo.setAttribute('class', 'fl-pipe-halo');
      halo.setAttribute('stroke-width', String(strokeWidth + 10));
      pipeSvgEl.appendChild(halo);
    }

    const line = document.createElementNS(SVG_NS, 'path');
    line.setAttribute('d', d);
    line.setAttribute('class', 'fl-pipe-path');
    line.setAttribute('stroke', `var(--fl-c${c})`);
    line.setAttribute('stroke-width', String(strokeWidth));
    pipeSvgEl.appendChild(line);

    // Draw subtle nib dot on active unfinished pipe tip
    if (!connected[c]) {
      const tip = path[path.length - 1];
      const cx = (tip % size) * 100 + 50;
      const cy = Math.floor(tip / size) * 100 + 50;
      const nib = document.createElementNS(SVG_NS, 'circle');
      nib.setAttribute('cx', String(cx));
      nib.setAttribute('cy', String(cy));
      nib.setAttribute('r', String(Math.round(strokeWidth * 0.24)));
      nib.setAttribute('fill', `var(--fl-c${c}-ink)`);
      nib.setAttribute('opacity', '0.88');
      pipeSvgEl.appendChild(nib);
    }
  }

  // Animated hint overlay on hinted segment
  if (activeHint && activeHint.cells.length >= 2) {
    const hd = buildPipePathD(size, activeHint.cells);
    const hintLine = document.createElementNS(SVG_NS, 'path');
    hintLine.setAttribute('d', hd);
    hintLine.setAttribute('class', 'fl-hint-stroke');
    hintLine.setAttribute('stroke-width', String(Math.max(8, Math.round(strokeWidth * 0.26))));
    pipeSvgEl.appendChild(hintLine);
  }

  // Self-touch conflict dots at midpoint between touching non-consecutive cells
  for (const [a, b] of selfTouchEdges) {
    const ax = (a % size) * 100 + 50;
    const ay = Math.floor(a / size) * 100 + 50;
    const bx = (b % size) * 100 + 50;
    const by = Math.floor(b / size) * 100 + 50;
    const warn = document.createElementNS(SVG_NS, 'circle');
    warn.setAttribute('cx', String((ax + bx) / 2));
    warn.setAttribute('cy', String((ay + by) / 2));
    warn.setAttribute('r', '14');
    warn.setAttribute('class', 'fl-touch-warn');
    pipeSvgEl.appendChild(warn);
  }
}

function syncBoard(): void {
  if (!state) return;
  const { puzzle, paths, activeColor, cursor } = state;
  const ev = evaluateFlow(puzzle, paths);

  const hintSet = activeHint ? new Set(activeHint.highlightCells) : null;
  for (let i = 0; i < cellEls.length; i++) {
    const el = cellEls[i];
    const owner = ev.pipeGrid[i];
    if (owner !== -1) {
      el.classList.add('filled');
      el.style.setProperty('--fl-cell-color', `var(--fl-c${owner})`);
    } else {
      el.classList.remove('filled');
      el.style.removeProperty('--fl-cell-color');
    }
    el.classList.toggle('cursor', cursor === i);
    const isHinted = hintSet !== null && hintSet.has(i);
    el.classList.toggle('hinted', isHinted);
    if (isHinted && activeHint) {
      el.style.setProperty('--fl-hint-color', `var(--fl-c${activeHint.colorId})`);
    } else {
      el.style.removeProperty('--fl-hint-color');
    }
  }

  for (let c = 0; c < puzzle.pairs.length; c++) {
    const isDone = ev.connected[c];
    const isAct = activeColor === c;
    for (const disc of nodeEls[c]) {
      disc.classList.toggle('connected', isDone);
      disc.classList.toggle('active', isAct);
    }
    const sw = swatchEls[c];
    if (sw) {
      sw.classList.toggle('active', isAct);
      sw.classList.toggle('done', isDone);
      sw.setAttribute('aria-pressed', String(isAct));
    }
  }

  renderPipes(puzzle.size, paths, ev.connected, ev.selfTouchEdges);

  flowsBadgeEl.textContent = `Flujos: ${ev.connectedCount}/${ev.totalPairs}`;
  coverageLabelEl.textContent = `Cobertura: ${ev.coveragePct}%`;

  if (ev.solved && !state.solved) {
    state.solved = true;
    clearHintVisual();
    stopTimer();
    const secs = getElapsedSeconds();
    timerEl.textContent = formatTime(secs);
    winStatsEl.textContent = `${DIFFICULTIES[state.difficulty].label} · ${formatTime(secs)} · ${ev.totalPairs} flujos`;
    updateHistoryButtons();
    window.setTimeout(() => {
      if (state && state.solved) winOverlayEl.classList.add('show');
    }, 240);
  } else if (!state.solved && ev.connectedCount === ev.totalPairs && activePointerId === null) {
    if (ev.selfTouchEdges.length > 0) {
      const key = `touch-${ev.selfTouchEdges.length}`;
      if (lastWarnKey !== key) {
        lastWarnKey = key;
        showToast('Un flujo se toca a sí mismo: corrígelo.');
      }
    } else if (ev.filledCells < ev.totalCells) {
      const key = `cov-${ev.filledCells}`;
      if (lastWarnKey !== key) {
        lastWarnKey = key;
        showToast('Cubre el 100 % del tablero para completar.');
      }
    }
  } else {
    lastWarnKey = '';
  }
}

function cellFromPoint(clientX: number, clientY: number): number | null {
  if (!state) return null;
  const rect = boardEl.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  const relX = clientX - rect.left;
  const relY = clientY - rect.top;
  if (relX < 0 || relY < 0 || relX >= rect.width || relY >= rect.height) return null;
  const n = state.puzzle.size;
  const c = Math.min(n - 1, Math.max(0, Math.floor((relX / rect.width) * n)));
  const r = Math.min(n - 1, Math.max(0, Math.floor((relY / rect.height) * n)));
  return r * n + c;
}

function tryAutoStartAndStep(colorId: number, cell: number): boolean {
  if (!state) return false;
  const { puzzle, paths } = state;
  const cur = paths[colorId];
  if (cur.length === 0) {
    const pair = puzzle.pairs[colorId];
    const ep = findEndpointColor(puzzle, cell);
    if (ep !== -1 && ep !== colorId) return false;
    if (areOrthAdjacent(puzzle.size, pair.start, cell)) {
      paths[colorId] = [pair.start];
      return applyPipeStep(puzzle, paths, colorId, cell);
    }
    if (areOrthAdjacent(puzzle.size, pair.end, cell)) {
      paths[colorId] = [pair.end];
      return applyPipeStep(puzzle, paths, colorId, cell);
    }
    return false;
  }
  return applyPipeStep(puzzle, paths, colorId, cell);
}

function handleBoardPointerDown(e: PointerEvent): void {
  if (!state || state.solved) return;
  if (e.button !== 0 && e.pointerType === 'mouse') return;
  if (activePointerId !== null) return;

  const cell = cellFromPoint(e.clientX, e.clientY);
  if (cell === null) return;

  e.preventDefault();
  clearHintVisual();

  activePointerId = e.pointerId;
  try {
    boardEl.setPointerCapture(e.pointerId);
  } catch {
    // ignore if capture unsupported
  }

  dragPreSnapshot = JSON.stringify(state.paths);
  dragStartCell = cell;
  lastDragCell = cell;
  dragMoved = false;
  dragIsEndpoint = false;
  dragPrevPath = [];
  draggingColor = null;

  const epColor = findEndpointColor(state.puzzle, cell);
  if (epColor !== -1) {
    dragIsEndpoint = true;
    dragPrevPath = state.paths[epColor].slice();
    state.activeColor = epColor;
    state.cursor = cell;
    draggingColor = epColor;
    // Start fresh from this endpoint so dragging redraws smoothly from here
    state.paths[epColor] = [cell];
    syncBoard();
    return;
  }

  // Check if touching an existing non-endpoint pipe cell
  for (let c = 0; c < state.paths.length; c++) {
    const idxInPipe = state.paths[c].indexOf(cell);
    if (idxInPipe !== -1) {
      state.activeColor = c;
      state.cursor = cell;
      draggingColor = c;
      state.paths[c] = state.paths[c].slice(0, idxInPipe + 1);
      syncBoard();
      return;
    }
  }

  // Empty cell: if an active color is selected, try extending it step-by-step
  if (state.activeColor !== null) {
    const changed = tryAutoStartAndStep(state.activeColor, cell);
    if (changed) {
      draggingColor = state.activeColor;
      state.cursor = cell;
      syncBoard();
      return;
    }
  }

  state.cursor = cell;
  syncBoard();
}

function handleBoardPointerMove(e: PointerEvent): void {
  if (!state || state.solved) return;
  if (e.pointerId !== activePointerId || draggingColor === null) return;

  const cell = cellFromPoint(e.clientX, e.clientY);
  if (cell === null || cell === lastDragCell) return;

  e.preventDefault();
  dragMoved = true;

  const n = state.puzzle.size;
  let changed = false;

  // Interpolate a single straight skipped cell for fast swipes
  if (lastDragCell !== null) {
    const r0 = Math.floor(lastDragCell / n);
    const c0 = lastDragCell % n;
    const r1 = Math.floor(cell / n);
    const c1 = cell % n;
    if (Math.abs(r1 - r0) === 2 && c1 === c0) {
      const mid = ((r0 + r1) / 2) * n + c0;
      if (applyPipeStep(state.puzzle, state.paths, draggingColor, mid)) changed = true;
    } else if (Math.abs(c1 - c0) === 2 && r1 === r0) {
      const mid = r0 * n + (c0 + c1) / 2;
      if (applyPipeStep(state.puzzle, state.paths, draggingColor, mid)) changed = true;
    }
  }

  if (applyPipeStep(state.puzzle, state.paths, draggingColor, cell)) {
    changed = true;
  }

  lastDragCell = cell;
  state.cursor = cell;
  if (changed) syncBoard();
}

function finishPointerDrag(e: PointerEvent, cancelled: boolean): void {
  if (!state || e.pointerId !== activePointerId) return;

  try {
    boardEl.releasePointerCapture(e.pointerId);
  } catch {
    // ignore
  }

  // Handle pure tap on an endpoint (without dragging): toggle/clear existing pipe cleanly
  if (!cancelled && dragIsEndpoint && !dragMoved && draggingColor !== null && dragStartCell !== null) {
    if (dragPrevPath.length >= 2) {
      state.paths[draggingColor] = [];
    } else if (dragPrevPath.length === 1 && dragPrevPath[0] === dragStartCell) {
      state.paths[draggingColor] = [];
    }
  }

  const afterSnapshot = JSON.stringify(state.paths);
  activePointerId = null;
  draggingColor = null;
  dragStartCell = null;
  lastDragCell = null;
  dragMoved = false;
  dragIsEndpoint = false;
  dragPrevPath = [];

  if (afterSnapshot !== dragPreSnapshot) {
    pushHistory();
  }
  syncBoard();
}

function triggerHint(): void {
  if (!state || state.solved) return;
  const hint = getFlowHint(state.puzzle, state.paths);
  if (!hint) {
    showToast('No hay pistas pendientes.');
    return;
  }

  // Clear conflicting cells belonging to other colors before applying hint prefix
  const c = hint.colorId;
  for (const cell of hint.cells) {
    for (let o = 0; o < state.paths.length; o++) {
      if (o === c) continue;
      const hit = state.paths[o].indexOf(cell);
      if (hit !== -1) {
        state.paths[o] = hit >= 2 ? state.paths[o].slice(0, hit) : [];
      }
    }
  }

  state.paths[c] = hint.cells.slice();
  state.activeColor = c;
  state.cursor = hint.cells[hint.cells.length - 1];

  clearHintVisual();
  activeHint = hint;
  pushHistory();
  syncBoard();
  showToast(hint.reason);

  hintClearTimer = window.setTimeout(() => {
    hintClearTimer = null;
    activeHint = null;
    if (state) syncBoard();
  }, 2400);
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
  clearHintVisual();
  lastWarnKey = '';

  const trimmed = rawSeed.trim();
  const seedNum = trimmed ? parseSeed(trimmed) : randomSeed();
  const seedLabel = trimmed || String(seedNum);
  const cfg = DIFFICULTIES[diff];

  startMenuEl.classList.add('hidden');
  gameAreaEl.classList.remove('hidden');
  seedLabelEl.textContent = seedLabel;
  diffTagEl.textContent = `${cfg.label.toUpperCase()} · ${cfg.size}×${cfg.size}`;
  loadingVeilEl.classList.add('show');

  pendingGenTimeout = window.setTimeout(() => {
    pendingGenTimeout = null;
    const puzzle = generateFlowPuzzle(seedNum, diff);
    const initial = emptyPaths(puzzle.pairs.length);
    state = {
      seedNum,
      seedLabel,
      difficulty: diff,
      puzzle,
      paths: clonePaths(initial),
      activeColor: null,
      cursor: null,
      solved: false,
      startTime: Date.now(),
      elapsedBeforeLoad: 0,
      history: [clonePaths(initial)],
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
  clearHintVisual();
  lastWarnKey = '';
  const initial = emptyPaths(state.puzzle.pairs.length);
  state.paths = clonePaths(initial);
  state.activeColor = null;
  state.cursor = null;
  state.solved = false;
  state.elapsedBeforeLoad = 0;
  state.history = [clonePaths(initial)];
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
  clearHintVisual();
  lastWarnKey = '';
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
      state.paths = clonePaths(cp.paths);
      state.elapsedBeforeLoad = cp.elapsedTime;
      state.solved = false;
      clearHintVisual();
      lastWarnKey = '';
      state.history = [clonePaths(state.paths)];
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

function handleKeyboardMove(dr: number, dc: number, shiftOnly: boolean): void {
  if (!state || state.solved) return;
  const n = state.puzzle.size;
  const curIdx = state.cursor ?? 0;
  const nr = Math.floor(curIdx / n) + dr;
  const nc = (curIdx % n) + dc;
  if (nr < 0 || nr >= n || nc < 0 || nc >= n) return;
  const nextCell = nr * n + nc;

  if (shiftOnly || state.activeColor === null) {
    state.cursor = nextCell;
    syncBoard();
    return;
  }

  const c = state.activeColor;
  const curPath = state.paths[c];
  const canStepFromCursor =
    (curPath.length > 0 && curPath[curPath.length - 1] === curIdx) ||
    (curPath.length === 0 && (state.puzzle.pairs[c].start === curIdx || state.puzzle.pairs[c].end === curIdx));

  if (canStepFromCursor) {
    clearHintVisual();
    const before = JSON.stringify(state.paths);
    if (curPath.length === 0) {
      state.paths[c] = [curIdx];
    }
    const stepped = applyPipeStep(state.puzzle, state.paths, c, nextCell);
    if (stepped) {
      state.cursor = nextCell;
      if (JSON.stringify(state.paths) !== before) pushHistory();
      syncBoard();
      return;
    }
    // Restore empty if step was blocked (e.g. hit another color's endpoint)
    if (curPath.length === 0) state.paths[c] = [];
  }

  state.cursor = nextCell;
  syncBoard();
}

function init(): void {
  createHeader({ showBackButton: true, title: 'Flujo' });
  renderDiffMenu();
  updateCheckpointButtons();

  startGameBtnEl.addEventListener('click', () => startNewGame(selectedDifficulty, menuSeedInputEl.value));
  menuSeedInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') startNewGame(selectedDifficulty, menuSeedInputEl.value);
  });
  menuHelpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpCloseBtnEl.addEventListener('click', () => helpModalEl.classList.remove('show'));

  boardEl.addEventListener('pointerdown', handleBoardPointerDown);
  boardEl.addEventListener('pointermove', handleBoardPointerMove);
  boardEl.addEventListener('pointerup', (e) => finishPointerDrag(e, false));
  boardEl.addEventListener('pointercancel', (e) => finishPointerDrag(e, true));

  undoBtnEl.addEventListener('click', undoMove);
  redoBtnEl.addEventListener('click', redoMove);
  hintBtnEl.addEventListener('click', triggerHint);
  restartBtnEl.addEventListener('click', () =>
    showConfirmModal('Reiniciar partida', 'Se borrarán todos los flujos trazados.', restartCurrentGame)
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
      paths: clonePaths(state.paths),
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
      if (isAnyOverlayOpen()) {
        closeAllModals();
        return;
      }
      if (state && state.activeColor !== null) {
        state.activeColor = null;
        syncBoard();
      }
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

    // Number keys 1..9 select flow color
    if (/^[1-9]$/.test(e.key)) {
      const idx = Number(e.key) - 1;
      if (idx < state.puzzle.pairs.length) {
        e.preventDefault();
        state.activeColor = idx;
        const p = state.paths[idx];
        state.cursor = p.length > 0 ? p[p.length - 1] : state.puzzle.pairs[idx].start;
        syncBoard();
      }
      return;
    }

    if (e.key === 'Backspace') {
      if (!state.solved && state.activeColor !== null) {
        e.preventDefault();
        const cur = state.paths[state.activeColor];
        if (cur.length > 0) {
          clearHintVisual();
          cur.pop();
          state.cursor = cur.length > 0 ? cur[cur.length - 1] : state.puzzle.pairs[state.activeColor].start;
          pushHistory();
          syncBoard();
        }
      }
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      handleKeyboardMove(-1, 0, e.shiftKey);
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      handleKeyboardMove(1, 0, e.shiftKey);
      return;
    }
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      handleKeyboardMove(0, -1, e.shiftKey);
      return;
    }
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      handleKeyboardMove(0, 1, e.shiftKey);
      return;
    }

    if ((e.key === ' ' || e.key === 'Enter') && state.cursor !== null && !state.solved) {
      const epColor = findEndpointColor(state.puzzle, state.cursor);
      if (epColor !== -1) {
        e.preventDefault();
        state.activeColor = epColor;
        const p = state.paths[epColor];
        if (isFlowConnected(state.puzzle, epColor, p) || (p.length === 1 && p[0] === state.cursor)) {
          state.paths[epColor] = [];
          pushHistory();
        }
        syncBoard();
      } else if (state.activeColor !== null) {
        e.preventDefault();
        if (tryAutoStartAndStep(state.activeColor, state.cursor)) {
          clearHintVisual();
          pushHistory();
          syncBoard();
        }
      }
    }
  });
}

document.addEventListener('DOMContentLoaded', init);
