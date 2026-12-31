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
  EdgeState,
  SlitherlinkHint,
  SlitherlinkPuzzle,
  evaluateSlitherlink,
  generateSlitherlinkPuzzle,
  getSlitherlinkHint,
  getTopo,
  hEdgeIndex,
  vEdgeIndex,
} from './core';
import { parseSeed, randomSeed } from './rng';

type ToolMode = 'cycle' | 'line' | 'x';

const CHECKPOINTS_KEY = 'sourceplay-slitherlink-checkpoints-v1';
const MAX_HISTORY = 200;
const SVG_NS = 'http://www.w3.org/2000/svg';
const CELL = 44;
const PAD = 22;

interface Checkpoint {
  id: number;
  name: string;
  dateStr: string;
  seedNum: number;
  seedLabel: string;
  difficulty: DifficultyKey;
  edges: EdgeState[];
  elapsedTime: number;
}

interface GameState {
  seedNum: number;
  seedLabel: string;
  difficulty: DifficultyKey;
  puzzle: SlitherlinkPuzzle;
  edges: EdgeState[];
  cursor: number | null;
  solved: boolean;
  startTime: number;
  elapsedBeforeLoad: number;
  history: EdgeState[][];
  historyIndex: number;
}

interface DragState {
  pointerId: number;
  downX: number;
  downY: number;
  downEdge: number | null;
  dragging: boolean;
  anchorVr: number;
  anchorVc: number;
  dragValue: EdgeState | null;
  changed: boolean;
}

let selectedDifficulty: DifficultyKey = 'medio';
let activeTool: ToolMode = 'cycle';
let state: GameState | null = null;
let activeHint: SlitherlinkHint | null = null;
let timerInterval: number | null = null;
let pendingGenTimeout: number | null = null;
let confirmAction: (() => void) | null = null;
let drag: DragState | null = null;

// Cached SVG node refs for flicker-free updates
let cellBgEls: SVGRectElement[] = [];
let clueEls: (SVGTextElement | null)[] = [];
let edgeOnEls: SVGLineElement[] = [];
let edgeXEls: SVGPathElement[] = [];
let edgeHintEls: SVGLineElement[] = [];
let edgeCursorEls: SVGLineElement[] = [];
let dotEls: SVGCircleElement[] = [];

function getEl<T extends HTMLElement | SVGElement>(id: string): T {
  return document.getElementById(id) as unknown as T;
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
const toolCycleBtnEl = getEl<HTMLButtonElement>('toolCycleBtn');
const toolLineBtnEl = getEl<HTMLButtonElement>('toolLineBtn');
const toolXBtnEl = getEl<HTMLButtonElement>('toolXBtn');
const boardSvgEl = getEl<SVGSVGElement>('boardSvg');
const loadingVeilEl = getEl<HTMLDivElement>('loadingVeil');
const undoBtnEl = getEl<HTMLButtonElement>('undoBtn');
const redoBtnEl = getEl<HTMLButtonElement>('redoBtn');
const createCpBtnEl = getEl<HTMLButtonElement>('createCheckpointBtn');
const loadCpBtnEl = getEl<HTMLButtonElement>('gameLoadCheckpointBtn');
const hintBtnEl = getEl<HTMLButtonElement>('hintBtn');
const helpBtnEl = getEl<HTMLButtonElement>('helpBtn');
const restartBtnEl = getEl<HTMLButtonElement>('restartGameBtn');
const exitBtnEl = getEl<HTMLButtonElement>('exitToMenuBtn');
const edgesLabelEl = getEl<HTMLElement>('edgesLabel');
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

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

function isCheckpointList(v: unknown): v is Checkpoint[] {
  if (!Array.isArray(v)) return false;
  return v.every((item) => {
    if (typeof item !== 'object' || item === null) return false;
    const cp = item as Checkpoint;
    if (
      typeof cp.id !== 'number' ||
      typeof cp.name !== 'string' ||
      typeof cp.dateStr !== 'string' ||
      typeof cp.seedNum !== 'number' ||
      typeof cp.seedLabel !== 'string' ||
      typeof cp.elapsedTime !== 'number' ||
      typeof cp.difficulty !== 'string' ||
      !(cp.difficulty in DIFFICULTIES) ||
      !Array.isArray(cp.edges)
    ) {
      return false;
    }
    const n = DIFFICULTIES[cp.difficulty].size;
    const expectedEdges = 2 * n * (n + 1);
    return (
      cp.edges.length === expectedEdges &&
      cp.edges.every((val) => val === 0 || val === 1 || val === 2)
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

function setTool(tool: ToolMode): void {
  activeTool = tool;
  const mapping: Array<[HTMLButtonElement, ToolMode]> = [
    [toolCycleBtnEl, 'cycle'],
    [toolLineBtnEl, 'line'],
    [toolXBtnEl, 'x'],
  ];
  for (const [btn, mode] of mapping) {
    btn.classList.toggle('active', tool === mode);
    btn.setAttribute('aria-pressed', String(tool === mode));
  }
}

function pushHistory(): void {
  if (!state) return;
  if (state.historyIndex < state.history.length - 1) {
    state.history = state.history.slice(0, state.historyIndex + 1);
  }
  state.history.push(state.edges.slice());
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
  state.edges = state.history[state.historyIndex].slice();
  activeHint = null;
  syncBoard();
  updateHistoryButtons();
}

function redoMove(): void {
  if (!state || state.solved || state.historyIndex >= state.history.length - 1) return;
  state.historyIndex++;
  state.edges = state.history[state.historyIndex].slice();
  activeHint = null;
  syncBoard();
  updateHistoryButtons();
}

function edgeCoords(n: number, e: number): { x1: number; y1: number; x2: number; y2: number; mx: number; my: number } {
  const topo = getTopo(n);
  const isH = topo.edgeIsH[e] === 1;
  const r = topo.edgeR[e];
  const c = topo.edgeC[e];
  if (isH) {
    const x1 = PAD + c * CELL;
    const y1 = PAD + r * CELL;
    return { x1, y1, x2: x1 + CELL, y2: y1, mx: x1 + CELL / 2, my: y1 };
  }
  const x1 = PAD + c * CELL;
  const y1 = PAD + r * CELL;
  return { x1, y1, x2: x1, y2: y1 + CELL, mx: x1, my: y1 + CELL / 2 };
}

function buildBoardDom(): void {
  if (!state) return;
  const n = state.puzzle.size;
  const topo = getTopo(n);
  const total = n * CELL + PAD * 2;
  boardSvgEl.setAttribute('viewBox', `0 0 ${total} ${total}`);
  boardSvgEl.innerHTML = '';

  cellBgEls = [];
  clueEls = [];
  edgeOnEls = [];
  edgeXEls = [];
  edgeHintEls = [];
  edgeCursorEls = [];
  dotEls = [];

  const cellBgLayer = svgEl('g', { class: 'sl-layer-cell-bg' });
  const guideLayer = svgEl('g', { class: 'sl-layer-guides' });
  const cursorLayer = svgEl('g', { class: 'sl-layer-cursor' });
  const hintLayer = svgEl('g', { class: 'sl-layer-hints' });
  const xLayer = svgEl('g', { class: 'sl-layer-x' });
  const edgeOnLayer = svgEl('g', { class: 'sl-layer-on' });
  const clueLayer = svgEl('g', { class: 'sl-layer-clues' });
  const dotLayer = svgEl('g', { class: 'sl-layer-dots' });
  const hitLayer = svgEl('g', { class: 'sl-layer-hits' });

  // Cells & clue numerals
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const ci = r * n + c;
      const rect = svgEl('rect', {
        class: 'sl-cell-bg',
        x: PAD + c * CELL + 1.5,
        y: PAD + r * CELL + 1.5,
        width: CELL - 3,
        height: CELL - 3,
        rx: 4,
      });
      cellBgLayer.appendChild(rect);
      cellBgEls.push(rect);

      const clue = state.puzzle.clues[ci];
      if (clue >= 0) {
        const text = svgEl('text', {
          class: 'sl-clue',
          x: PAD + c * CELL + CELL / 2,
          y: PAD + r * CELL + CELL / 2 + 1,
          'font-size': 22,
        });
        text.textContent = String(clue);
        clueLayer.appendChild(text);
        clueEls.push(text);
      } else {
        clueEls.push(null);
      }
    }
  }

  // Edges (guide, cursor, hint, X, ON, hit corridor)
  for (let e = 0; e < topo.numEdges; e++) {
    const { x1, y1, x2, y2, mx, my } = edgeCoords(n, e);

    guideLayer.appendChild(svgEl('line', { class: 'sl-guide-edge', x1, y1, x2, y2 }));

    const cursorLine = svgEl('line', { class: 'sl-cursor-halo', x1, y1, x2, y2 });
    cursorLayer.appendChild(cursorLine);
    edgeCursorEls.push(cursorLine);

    const hintLine = svgEl('line', { class: 'sl-hint-halo', x1, y1, x2, y2 });
    hintLayer.appendChild(hintLine);
    edgeHintEls.push(hintLine);

    const xs = 5;
    const xPath = svgEl('path', {
      class: 'sl-edge-x',
      d: `M${mx - xs},${my - xs}L${mx + xs},${my + xs}M${mx + xs},${my - xs}L${mx - xs},${my + xs}`,
    });
    xLayer.appendChild(xPath);
    edgeXEls.push(xPath);

    const onLine = svgEl('line', { class: 'sl-edge-on', x1, y1, x2, y2 });
    edgeOnLayer.appendChild(onLine);
    edgeOnEls.push(onLine);

    const hitLine = svgEl('line', {
      class: 'sl-hit-edge',
      x1,
      y1,
      x2,
      y2,
      'data-edge': e,
    });
    hitLayer.appendChild(hitLine);
  }

  // Lattice dot nodes
  for (let vr = 0; vr <= n; vr++) {
    for (let vc = 0; vc <= n; vc++) {
      const dot = svgEl('circle', {
        class: 'sl-dot',
        cx: PAD + vc * CELL,
        cy: PAD + vr * CELL,
        r: 3.6,
      });
      dotLayer.appendChild(dot);
      dotEls.push(dot);
    }
  }

  boardSvgEl.append(
    cellBgLayer,
    guideLayer,
    cursorLayer,
    hintLayer,
    xLayer,
    edgeOnLayer,
    clueLayer,
    dotLayer,
    hitLayer
  );
  syncBoard();
}

function syncBoard(): void {
  if (!state) return;
  const ev = evaluateSlitherlink(state.puzzle, state.edges);
  const n = state.puzzle.size;
  const topo = getTopo(n);

  for (let c = 0; c < topo.numCells; c++) {
    const status = ev.cellStatus[c];
    cellBgEls[c].classList.toggle('violated', status === 2);
    const clueEl = clueEls[c];
    if (clueEl) {
      clueEl.classList.toggle('satisfied', status === 1);
      clueEl.classList.toggle('violated', status === 2);
    }
  }

  for (let e = 0; e < topo.numEdges; e++) {
    const val = state.edges[e];
    edgeOnEls[e].classList.toggle('visible', val === 1);
    edgeOnEls[e].classList.toggle('subloop', val === 1 && ev.edgeSubloop[e] === 1);
    edgeXEls[e].classList.toggle('visible', val === 2);
    edgeCursorEls[e].classList.toggle('visible', state.cursor === e);

    const isHinted = activeHint !== null && activeHint.edge === e;
    edgeHintEls[e].classList.toggle('hint-on', isHinted && activeHint!.action === 'on');
    edgeHintEls[e].classList.toggle('hint-off', isHinted && activeHint!.action === 'off');
  }

  for (let v = 0; v < topo.numVerts; v++) {
    const conflict = ev.vertConflict[v] === 1;
    dotEls[v].classList.toggle('conflict', conflict);
    dotEls[v].setAttribute('r', conflict ? '5.2' : '3.6');
  }

  cluesBadgeEl.textContent = `Pistas: ${ev.cluesSatisfied}/${ev.cluesTotal}`;
  edgesLabelEl.textContent = `Trazos: ${ev.onCount}`;

  if (ev.solved && !state.solved) {
    state.solved = true;
    stopTimer();
    const secs = getElapsedSeconds();
    timerEl.textContent = formatTime(secs);
    winStatsEl.textContent = `${DIFFICULTIES[state.difficulty].label} · ${formatTime(secs)} · ${ev.onCount} trazos`;
    updateHistoryButtons();
    window.setTimeout(() => {
      if (state && state.solved) winOverlayEl.classList.add('show');
    }, 240);
  }
}

function clientToSvgPoint(clientX: number, clientY: number): { x: number; y: number } {
  const rect = boardSvgEl.getBoundingClientRect();
  const vb = boardSvgEl.viewBox.baseVal;
  if (rect.width <= 0 || rect.height <= 0) return { x: -100, y: -100 };
  return {
    x: ((clientX - rect.left) / rect.width) * vb.width,
    y: ((clientY - rect.top) / rect.height) * vb.height,
  };
}

function distToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function findNearestEdge(sx: number, sy: number): number | null {
  if (!state) return null;
  const n = state.puzzle.size;
  const topo = getTopo(n);
  let bestE = -1;
  let bestDist = CELL * 0.46;
  for (let e = 0; e < topo.numEdges; e++) {
    const { x1, y1, x2, y2 } = edgeCoords(n, e);
    const d = distToSegment(sx, sy, x1, y1, x2, y2);
    if (d < bestDist) {
      bestDist = d;
      bestE = e;
    }
  }
  return bestE >= 0 ? bestE : null;
}

function findNearestDot(sx: number, sy: number): { vr: number; vc: number } {
  const n = state!.puzzle.size;
  const vr = Math.max(0, Math.min(n, Math.round((sy - PAD) / CELL)));
  const vc = Math.max(0, Math.min(n, Math.round((sx - PAD) / CELL)));
  return { vr, vc };
}

function applyEdgeTap(edgeIdx: number, mode: ToolMode): void {
  if (!state || state.solved) return;
  const cur = state.edges[edgeIdx];
  let next: EdgeState;
  if (mode === 'cycle') {
    next = cur === 0 ? 1 : cur === 1 ? 2 : 0;
  } else if (mode === 'line') {
    next = cur === 1 ? 0 : 1;
  } else {
    next = cur === 2 ? 0 : 2;
  }
  if (next === cur) return;
  state.edges[edgeIdx] = next;
  state.cursor = edgeIdx;
  activeHint = null;
  pushHistory();
  syncBoard();
}

function onBoardPointerDown(e: PointerEvent): void {
  if (!state || state.solved) return;
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  e.preventDefault();
  boardSvgEl.focus({ preventScroll: true });

  const pt = clientToSvgPoint(e.clientX, e.clientY);
  const dot = findNearestDot(pt.x, pt.y);
  const hitEdge = findNearestEdge(pt.x, pt.y);

  drag = {
    pointerId: e.pointerId,
    downX: pt.x,
    downY: pt.y,
    downEdge: hitEdge,
    dragging: false,
    anchorVr: dot.vr,
    anchorVc: dot.vc,
    dragValue: null,
    changed: false,
  };
  try {
    boardSvgEl.setPointerCapture(e.pointerId);
  } catch {
    // Some synthetic events cannot capture pointers
  }
}

function applyDragSegment(edgeIdx: number): void {
  if (!state || !drag) return;
  if (drag.dragValue === null) {
    if (activeTool === 'x') {
      drag.dragValue = state.edges[edgeIdx] === 2 ? 0 : 2;
    } else {
      drag.dragValue = state.edges[edgeIdx] === 1 ? 0 : 1;
    }
  }
  if (state.edges[edgeIdx] !== drag.dragValue) {
    state.edges[edgeIdx] = drag.dragValue;
    drag.changed = true;
    activeHint = null;
  }
  state.cursor = edgeIdx;
}

function onBoardPointerMove(e: PointerEvent): void {
  if (!state || state.solved || !drag || e.pointerId !== drag.pointerId) return;
  const pt = clientToSvgPoint(e.clientX, e.clientY);
  if (!drag.dragging) {
    if (Math.hypot(pt.x - drag.downX, pt.y - drag.downY) < CELL * 0.26) return;
    drag.dragging = true;
  }

  const n = state.puzzle.size;
  let stepped = false;
  for (let guard = 0; guard < n * 2; guard++) {
    const ax = PAD + drag.anchorVc * CELL;
    const ay = PAD + drag.anchorVr * CELL;
    const dx = pt.x - ax;
    const dy = pt.y - ay;
    const absX = Math.abs(dx);
    const absY = Math.abs(dy);
    const thresh = CELL * 0.56;
    if (absX < thresh && absY < thresh) break;

    if (absX >= absY) {
      const nc = drag.anchorVc + (dx > 0 ? 1 : -1);
      if (nc < 0 || nc > n) break;
      const edgeIdx = hEdgeIndex(n, drag.anchorVr, Math.min(drag.anchorVc, nc));
      drag.anchorVc = nc;
      applyDragSegment(edgeIdx);
      stepped = true;
    } else {
      const nr = drag.anchorVr + (dy > 0 ? 1 : -1);
      if (nr < 0 || nr > n) break;
      const edgeIdx = vEdgeIndex(n, Math.min(drag.anchorVr, nr), drag.anchorVc);
      drag.anchorVr = nr;
      applyDragSegment(edgeIdx);
      stepped = true;
    }
  }
  if (stepped) syncBoard();
}

function onBoardPointerUp(e: PointerEvent): void {
  if (!drag || e.pointerId !== drag.pointerId) return;
  const finished = drag;
  drag = null;
  try {
    if (boardSvgEl.hasPointerCapture(e.pointerId)) {
      boardSvgEl.releasePointerCapture(e.pointerId);
    }
  } catch {
    // Ignore release errors
  }
  if (!state || state.solved) return;

  if (finished.dragging) {
    if (finished.changed) {
      pushHistory();
      syncBoard();
    }
  } else if (e.type === 'pointerup' && finished.downEdge !== null) {
    applyEdgeTap(finished.downEdge, activeTool);
  }
}

function moveCursor(dx: number, dy: number): void {
  if (!state) return;
  const n = state.puzzle.size;
  const topo = getTopo(n);
  if (state.cursor === null) {
    state.cursor = 0;
    syncBoard();
    return;
  }

  const cur = edgeCoords(n, state.cursor);
  let bestE = -1;
  let bestScore = Infinity;

  for (let pass = 0; pass < 2 && bestE < 0; pass++) {
    for (let e = 0; e < topo.numEdges; e++) {
      if (e === state.cursor) continue;
      const cand = edgeCoords(n, e);
      const rx = (cand.mx - cur.mx) / CELL;
      const ry = (cand.my - cur.my) / CELL;
      const fwd = rx * dx + ry * dy;
      const perp = Math.abs(rx * dy - ry * dx);
      if (pass === 0) {
        if (fwd < 0.05 || perp > fwd + 0.05) continue;
      } else {
        if (fwd < 0.05) continue;
      }
      const distSq = fwd * fwd + perp * perp + (perp > 0 ? 0.001 : 0);
      if (distSq < bestScore) {
        bestScore = distSq;
        bestE = e;
      }
    }
  }

  if (bestE >= 0) {
    state.cursor = bestE;
    syncBoard();
  }
}

function triggerHint(): void {
  if (!state || state.solved) return;
  const hint = getSlitherlinkHint(state.puzzle, state.edges);
  if (!hint) {
    showToast('No hay pistas pendientes.');
    return;
  }
  activeHint = hint;
  state.cursor = hint.edge;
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
  drag = null;
  setTool('cycle');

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
    const puzzle = generateSlitherlinkPuzzle(seedNum, diff);
    const empty = new Array<EdgeState>(puzzle.numEdges).fill(0);
    state = {
      seedNum,
      seedLabel,
      difficulty: diff,
      puzzle,
      edges: empty,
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
  drag = null;
  const empty = new Array<EdgeState>(state.puzzle.numEdges).fill(0);
  state.edges = empty;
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
  stopTimer();
  clearCheckpoints();
  activeHint = null;
  drag = null;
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
      state.edges = cp.edges.slice();
      state.elapsedBeforeLoad = cp.elapsedTime;
      state.solved = false;
      activeHint = null;
      state.history = [state.edges.slice()];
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
  createHeader({ showBackButton: true, title: 'Bucle' });
  renderDiffMenu();
  updateCheckpointButtons();

  toolCycleBtnEl.addEventListener('click', () => setTool('cycle'));
  toolLineBtnEl.addEventListener('click', () => setTool('line'));
  toolXBtnEl.addEventListener('click', () => setTool('x'));

  startGameBtnEl.addEventListener('click', () => startNewGame(selectedDifficulty, menuSeedInputEl.value));
  menuSeedInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') startNewGame(selectedDifficulty, menuSeedInputEl.value);
  });
  menuHelpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpCloseBtnEl.addEventListener('click', () => helpModalEl.classList.remove('show'));

  boardSvgEl.addEventListener('pointerdown', onBoardPointerDown);
  boardSvgEl.addEventListener('pointermove', onBoardPointerMove);
  boardSvgEl.addEventListener('pointerup', onBoardPointerUp);
  boardSvgEl.addEventListener('pointercancel', onBoardPointerUp);
  boardSvgEl.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (!state || state.solved) return;
    const pt = clientToSvgPoint(e.clientX, e.clientY);
    const edgeIdx = findNearestEdge(pt.x, pt.y);
    if (edgeIdx !== null) applyEdgeTap(edgeIdx, 'x');
  });

  undoBtnEl.addEventListener('click', undoMove);
  redoBtnEl.addEventListener('click', redoMove);
  hintBtnEl.addEventListener('click', triggerHint);
  restartBtnEl.addEventListener('click', () =>
    showConfirmModal('Reiniciar partida', 'Se borrarán todos los trazos y marcas.', restartCurrentGame)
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
      edges: state.edges.slice(),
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
    if (lower === 'h') {
      e.preventDefault();
      triggerHint();
      return;
    }

    if (e.key === 'ArrowUp') { e.preventDefault(); moveCursor(0, -1); return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); moveCursor(0, 1); return; }
    if (e.key === 'ArrowLeft') { e.preventDefault(); moveCursor(-1, 0); return; }
    if (e.key === 'ArrowRight') { e.preventDefault(); moveCursor(1, 0); return; }

    if (e.key === ' ' || e.key === 'Enter') {
      if (t && (t.tagName === 'BUTTON' || t.tagName === 'A')) return;
      e.preventDefault();
      if (state.cursor === null) { state.cursor = 0; syncBoard(); }
      applyEdgeTap(state.cursor, 'line');
      return;
    }
    if (lower === 'x') {
      e.preventDefault();
      if (state.cursor === null) { state.cursor = 0; syncBoard(); }
      applyEdgeTap(state.cursor, 'x');
    }
  });
}

document.addEventListener('DOMContentLoaded', init);
