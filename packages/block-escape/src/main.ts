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
  BlockEscapePuzzle,
  DIFFICULTIES,
  DIFF_ORDER,
  DifficultyKey,
  PuzzleMove,
  ReachNode,
  ShapeId,
  applyMove,
  applyStep,
  buildPuzzleDefinition,
  generatePuzzle,
  getOptimalHint,
  getPieceReachableMap,
  getPieceReachablePath,
  isSolved,
  posToRowCol,
  rowColToPos,
} from './core';
import { parseSeed, randomSeed } from './rng';

interface HistoryEntry {
  positions: number[];
  moveCount: number;
  turnPiece: number | null;
  turnStartPos: number | null;
}

interface GameState {
  seedNum: number;
  seedLabel: string;
  difficulty: DifficultyKey;
  puzzle: BlockEscapePuzzle;
  positions: number[];
  selectedPiece: number;
  turnPiece: number | null;
  turnStartPos: number | null;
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
  walls: number[];
  shapes: ShapeId[];
  initialPositions: number[];
  positions: number[];
  optimalMoves: number;
  moveCount: number;
  elapsedTime: number;
}

interface DragContext {
  pointerId: number;
  pieceIndex: number;
  unitPx: number;
  originX: number;
  originY: number;
  vbX: number;
  vbY: number;
  grabOffX: number;
  grabOffY: number;
  startPos: number;
  dragGridPos: number;
  reachable: Map<number, ReachNode>;
  movedDuringDrag: boolean;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const STORAGE_KEY = 'sourceplay-block-escape-checkpoints';
const MAX_HISTORY = 150;
const BOARD_PAD = 0.28;
const PIECE_INSET = 0.065;
const PIECE_RADIUS = 0.11;
const INNER_INSET = 0.15;
const INNER_RADIUS = 0.06;
const TRAY_RIM = 0.14;

const VALID_SHAPES = new Set<ShapeId>([
  'ball',
  'sq1',
  'h2',
  'v2',
  'sq2',
  'L0',
  'L1',
  'L2',
  'L3',
  'h3',
  'v3',
]);

let state: GameState | null = null;
let selectedDifficulty: DifficultyKey = 'medio';
let timerInterval: number | null = null;
let pendingGenTimeout: number | null = null;
let confirmCallback: (() => void) | null = null;
let activeHint: PuzzleMove | null = null;
let dragCtx: DragContext | null = null;

// DOM refs
const startMenuEl = document.getElementById('startMenu') as HTMLDivElement;
const gameAreaEl = document.getElementById('gameArea') as HTMLDivElement;
const menuDiffGridEl = document.getElementById('menuDiffGrid') as HTMLDivElement;
const menuSeedInputEl = document.getElementById('menuSeedInput') as HTMLInputElement;
const startGameBtnEl = document.getElementById('startGameBtn') as HTMLButtonElement;
const menuHelpBtnEl = document.getElementById('menuHelpBtn') as HTMLButtonElement;

const seedLabelEl = document.getElementById('seedLabel') as HTMLElement;
const diffTagEl = document.getElementById('diffTag') as HTMLElement;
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

let piecesLayerEl: SVGGElement | null = null;
let hintLayerEl: SVGGElement | null = null;

function formatMoves(count: number): string {
  return count === 1 ? '1 movimiento' : `${count} movimientos`;
}

// ─────────────────────────────────────────────
// Merged polyomino SVG silhouette paths
// ─────────────────────────────────────────────

function getPolyVertices(shape: ShapeId, d: number): Array<[number, number]> {
  switch (shape) {
    case 'sq1':
    case 'ball':
      return [[d, d], [1 - d, d], [1 - d, 1 - d], [d, 1 - d]];
    case 'h2':
      return [[d, d], [2 - d, d], [2 - d, 1 - d], [d, 1 - d]];
    case 'v2':
      return [[d, d], [1 - d, d], [1 - d, 2 - d], [d, 2 - d]];
    case 'h3':
      return [[d, d], [3 - d, d], [3 - d, 1 - d], [d, 1 - d]];
    case 'v3':
      return [[d, d], [1 - d, d], [1 - d, 3 - d], [d, 3 - d]];
    case 'sq2':
      return [[d, d], [2 - d, d], [2 - d, 2 - d], [d, 2 - d]];
    case 'L0':
      return [[d, d], [1 - d, d], [1 - d, 1 + d], [2 - d, 1 + d], [2 - d, 2 - d], [d, 2 - d]];
    case 'L1':
      return [[1 + d, d], [2 - d, d], [2 - d, 2 - d], [d, 2 - d], [d, 1 + d], [1 + d, 1 + d]];
    case 'L2':
      return [[d, d], [2 - d, d], [2 - d, 1 - d], [1 - d, 1 - d], [1 - d, 2 - d], [d, 2 - d]];
    case 'L3':
      return [[d, d], [2 - d, d], [2 - d, 2 - d], [1 + d, 2 - d], [1 + d, 1 - d], [d, 1 - d]];
  }
}

function roundedPolygonPath(verts: Array<[number, number]>, radius: number): string {
  const n = verts.length;
  const parts: string[] = [];
  for (let i = 0; i < n; i++) {
    const prev = verts[(i - 1 + n) % n];
    const cur = verts[i];
    const next = verts[(i + 1) % n];

    const v1x = prev[0] - cur[0];
    const v1y = prev[1] - cur[1];
    const len1 = Math.hypot(v1x, v1y);
    const v2x = next[0] - cur[0];
    const v2y = next[1] - cur[1];
    const len2 = Math.hypot(v2x, v2y);

    const r = Math.min(radius, len1 * 0.4, len2 * 0.4);
    const ax = cur[0] + (v1x / len1) * r;
    const ay = cur[1] + (v1y / len1) * r;
    const bx = cur[0] + (v2x / len2) * r;
    const by = cur[1] + (v2y / len2) * r;

    if (i === 0) parts.push(`M ${ax.toFixed(4)} ${ay.toFixed(4)}`);
    else parts.push(`L ${ax.toFixed(4)} ${ay.toFixed(4)}`);
    parts.push(`Q ${cur[0].toFixed(4)} ${cur[1].toFixed(4)} ${bx.toFixed(4)} ${by.toFixed(4)}`);
  }
  parts.push('Z');
  return parts.join(' ');
}

function shapeClass(shape: ShapeId): string {
  if (shape === 'sq2') return 'shape-sq2';
  if (shape === 'sq1') return 'shape-sq1';
  if (shape.startsWith('L')) return 'shape-L';
  return 'shape-bar';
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
  const maxPos = cfg.innerCols * cfg.rows + 2;
  if (!Array.isArray(c.walls) || !c.walls.every((x) => typeof x === 'number' && Number.isInteger(x) && x >= 0 && x < cfg.innerCols * cfg.rows)) return false;
  if (!Array.isArray(c.shapes) || c.shapes.length < 1 || c.shapes[0] !== 'ball' || !c.shapes.every((s) => typeof s === 'string' && VALID_SHAPES.has(s as ShapeId))) return false;
  if (!Array.isArray(c.initialPositions) || c.initialPositions.length !== c.shapes.length || !c.initialPositions.every((p) => typeof p === 'number' && Number.isInteger(p) && p >= 0 && p < maxPos)) return false;
  if (!Array.isArray(c.positions) || c.positions.length !== c.shapes.length || !c.positions.every((p) => typeof p === 'number' && Number.isInteger(p) && p >= 0 && p < maxPos)) return false;
  if (typeof c.optimalMoves !== 'number' || !Number.isInteger(c.optimalMoves) || c.optimalMoves < 0) return false;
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

function openHelpModal(): void {
  helpModalEl.classList.add('show');
}

function closeHelpModal(): void {
  helpModalEl.classList.remove('show');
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

function svgEl<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

function pieceCoords(puzzle: BlockEscapePuzzle, pos: number): { x: number; y: number } {
  const { r, c } = posToRowCol(puzzle, pos);
  // Shift chamber by +1 horizontally so LEFT_POCKET sits at x = 0..1
  return { x: c + 1, y: r };
}

function appendLinearGradient(
  defs: SVGDefsElement,
  id: string,
  topClass: string,
  botClass: string
): void {
  const grad = svgEl('linearGradient', { id, x1: 0, y1: 0, x2: 0, y2: 1 });
  grad.appendChild(svgEl('stop', { offset: '0%', class: topClass }));
  grad.appendChild(svgEl('stop', { offset: '100%', class: botClass }));
  defs.appendChild(grad);
}

function appendPieceGripMark(g: SVGGElement, shape: ShapeId): void {
  switch (shape) {
    case 'sq1':
      g.appendChild(svgEl('circle', { cx: 0.5, cy: 0.5, r: 0.065, class: 'be-block-mark' }));
      break;
    case 'sq2':
      g.appendChild(svgEl('circle', { cx: 1, cy: 1, r: 0.14, class: 'be-block-mark-stroke' }));
      break;
    case 'h2':
      g.appendChild(svgEl('line', { x1: 0.76, y1: 0.5, x2: 1.24, y2: 0.5, class: 'be-block-mark-stroke' }));
      break;
    case 'h3':
      g.appendChild(svgEl('line', { x1: 1.18, y1: 0.5, x2: 1.82, y2: 0.5, class: 'be-block-mark-stroke' }));
      break;
    case 'v2':
      g.appendChild(svgEl('line', { x1: 0.5, y1: 0.76, x2: 0.5, y2: 1.24, class: 'be-block-mark-stroke' }));
      break;
    case 'v3':
      g.appendChild(svgEl('line', { x1: 0.5, y1: 1.18, x2: 0.5, y2: 1.82, class: 'be-block-mark-stroke' }));
      break;
    case 'L0':
      g.appendChild(svgEl('circle', { cx: 0.5, cy: 1.5, r: 0.065, class: 'be-block-mark' }));
      break;
    case 'L1':
      g.appendChild(svgEl('circle', { cx: 1.5, cy: 1.5, r: 0.065, class: 'be-block-mark' }));
      break;
    case 'L2':
      g.appendChild(svgEl('circle', { cx: 0.5, cy: 0.5, r: 0.065, class: 'be-block-mark' }));
      break;
    case 'L3':
      g.appendChild(svgEl('circle', { cx: 1.5, cy: 0.5, r: 0.065, class: 'be-block-mark' }));
      break;
    case 'ball':
      break;
  }
}

function buildBoardSvg(): void {
  if (!state) return;
  const { puzzle } = state;
  const { innerCols, rows, pocketRow, walls } = puzzle;
  const totalW = innerCols + 2;
  const vbW = totalW + BOARD_PAD * 2;
  const vbH = rows + BOARD_PAD * 2;

  boardSvgEl.innerHTML = '';
  boardSvgEl.setAttribute('viewBox', `${-BOARD_PAD} ${-BOARD_PAD} ${vbW} ${vbH}`);
  boardSvgEl.parentElement?.style.setProperty('--be-aspect', String(vbW / vbH));

  // Reactive SVG defs (all colors driven by CSS custom properties for live theme switching)
  const defs = svgEl('defs');
  const pattern = svgEl('pattern', {
    id: 'beWallHatch',
    width: 0.24,
    height: 0.24,
    patternUnits: 'userSpaceOnUse',
    patternTransform: 'rotate(45)',
  });
  pattern.appendChild(svgEl('line', {
    x1: 0,
    y1: 0,
    x2: 0,
    y2: 0.24,
    stroke: 'var(--be-wall-hatch)',
    'stroke-width': 0.055,
  }));
  defs.appendChild(pattern);

  appendLinearGradient(defs, 'beGradWall', 'be-stop-wall-top', 'be-stop-wall-bot');
  appendLinearGradient(defs, 'beGradSq2', 'be-stop-sq2-top', 'be-stop-sq2-bot');
  appendLinearGradient(defs, 'beGradL', 'be-stop-l-top', 'be-stop-l-bot');
  appendLinearGradient(defs, 'beGradBar', 'be-stop-bar-top', 'be-stop-bar-bot');
  appendLinearGradient(defs, 'beGradSq1', 'be-stop-sq1-top', 'be-stop-sq1-bot');

  const ballGrad = svgEl('radialGradient', { id: 'beGradBall', cx: '36%', cy: '32%', r: '68%' });
  ballGrad.appendChild(svgEl('stop', { offset: '0%', class: 'be-stop-ball-hi' }));
  ballGrad.appendChild(svgEl('stop', { offset: '58%', class: 'be-stop-ball-mid' }));
  ballGrad.appendChild(svgEl('stop', { offset: '100%', class: 'be-stop-ball-lo' }));
  defs.appendChild(ballGrad);
  boardSvgEl.appendChild(defs);

  // Background layer (machined tray casing + recessed cavities + grid dots + labels + riveted walls)
  const bgLayer = svgEl('g');
  const pr = pocketRow;
  const rx = 1 + innerCols;
  const F = TRAY_RIM;

  const outerVerts: Array<[number, number]> = [
    [1 - F, -F],
    [rx + F, -F],
    [rx + F, pr - F],
    [rx + 1 + F, pr - F],
    [rx + 1 + F, pr + 1 + F],
    [rx + F, pr + 1 + F],
    [rx + F, rows + F],
    [1 - F, rows + F],
    [1 - F, pr + 1 + F],
    [-F, pr + 1 + F],
    [-F, pr - F],
    [1 - F, pr - F],
  ];
  const outerD = roundedPolygonPath(outerVerts, 0.12);
  bgLayer.appendChild(svgEl('path', {
    d: outerD,
    transform: 'translate(0.05, 0.07)',
    class: 'be-tray-shadow',
  }));
  bgLayer.appendChild(svgEl('path', { d: outerD, class: 'be-tray-casing' }));

  // Recessed floor fills
  bgLayer.appendChild(svgEl('rect', { x: 1, y: 0, width: innerCols, height: rows, class: 'be-chamber-bg' }));
  bgLayer.appendChild(svgEl('rect', { x: 0, y: pr, width: 1, height: 1, class: 'be-pocket-bg' }));
  bgLayer.appendChild(svgEl('rect', { x: rx, y: pr, width: 1, height: 1, class: 'be-pocket-exit' }));

  // Subtle inner recess shadows along top & left walls
  bgLayer.appendChild(svgEl('rect', { x: 1, y: 0, width: innerCols, height: 0.085, class: 'be-recess-shadow' }));
  bgLayer.appendChild(svgEl('rect', { x: 1, y: 0, width: 0.085, height: pr, class: 'be-recess-shadow' }));
  bgLayer.appendChild(svgEl('rect', { x: 1, y: pr + 1, width: 0.085, height: rows - (pr + 1), class: 'be-recess-shadow' }));
  bgLayer.appendChild(svgEl('rect', { x: 0, y: pr, width: 1, height: 0.085, class: 'be-recess-shadow' }));
  bgLayer.appendChild(svgEl('rect', { x: 0, y: pr, width: 0.085, height: 1, class: 'be-recess-shadow' }));
  bgLayer.appendChild(svgEl('rect', { x: rx, y: pr, width: 1, height: 0.085, class: 'be-recess-shadow' }));

  // Fine interior grid hairlines & intersection dots
  for (let c = 1; c < innerCols; c++) {
    bgLayer.appendChild(svgEl('line', { x1: 1 + c, y1: 0, x2: 1 + c, y2: rows, class: 'be-grid-line' }));
  }
  for (let r = 1; r < rows; r++) {
    bgLayer.appendChild(svgEl('line', { x1: 1, y1: r, x2: rx, y2: r, class: 'be-grid-line' }));
  }
  for (let r = 1; r < rows; r++) {
    for (let c = 1; c < innerCols; c++) {
      bgLayer.appendChild(svgEl('circle', { cx: 1 + c, cy: r, r: 0.028, class: 'be-grid-dot' }));
    }
  }

  // Subtle dashed vertical doorway thresholds
  bgLayer.appendChild(svgEl('line', { x1: 1, y1: pr + 0.08, x2: 1, y2: pr + 0.92, class: 'be-portal-line' }));
  bgLayer.appendChild(svgEl('line', { x1: rx, y1: pr + 0.08, x2: rx, y2: pr + 0.92, class: 'be-portal-line' }));

  // Left start dock ring
  bgLayer.appendChild(svgEl('circle', { cx: 0.5, cy: pr + 0.5, r: 0.28, class: 'be-start-ring' }));

  // Right exit emblem (outer dashed ring + fine inner ring + chevron)
  const exitCx = rx + 0.5;
  const exitCy = pr + 0.5;
  bgLayer.appendChild(svgEl('circle', { cx: exitCx, cy: exitCy, r: 0.34, class: 'be-exit-ring' }));
  bgLayer.appendChild(svgEl('circle', { cx: exitCx, cy: exitCy, r: 0.22, class: 'be-exit-ring-inner' }));
  bgLayer.appendChild(svgEl('path', {
    d: `M ${(exitCx - 0.06).toFixed(3)} ${(exitCy - 0.11).toFixed(3)} L ${(exitCx + 0.08).toFixed(3)} ${exitCy.toFixed(3)} L ${(exitCx - 0.06).toFixed(3)} ${(exitCy + 0.11).toFixed(3)}`,
    class: 'be-exit-chevron',
  }));

  // Inner chamber/pocket wall stroke
  const wallPath = [
    `M 1 0 L ${rx} 0 L ${rx} ${pr}`,
    `L ${rx + 1} ${pr} L ${rx + 1} ${pr + 1} L ${rx} ${pr + 1}`,
    `L ${rx} ${rows} L 1 ${rows} L 1 ${pr + 1}`,
    `L 0 ${pr + 1} L 0 ${pr} L 1 ${pr}`,
    `L 1 0`,
  ].join(' ');
  bgLayer.appendChild(svgEl('path', { d: wallPath, class: 'be-outer-wall' }));

  // Editorial wing labels
  const startLabel = svgEl('text', { x: 0.43, y: pr - 0.27, class: 'be-wing-label' });
  startLabel.textContent = 'INICIO';
  bgLayer.appendChild(startLabel);

  const exitLabel = svgEl('text', { x: rx + 0.57, y: pr - 0.27, class: 'be-wing-label exit' });
  exitLabel.textContent = 'SALIDA';
  bgLayer.appendChild(exitLabel);

  // Bolted architectural slate fixed walls
  for (const wIdx of walls) {
    const wr = Math.floor(wIdx / innerCols);
    const wc = wIdx % innerCols;
    const wg = svgEl('g', { class: 'be-wall-group' });
    const wx = 1 + wc + PIECE_INSET;
    const wy = wr + PIECE_INSET;
    const ww = 1 - PIECE_INSET * 2;
    const inlayPad = 0.08;

    wg.appendChild(svgEl('rect', {
      x: wx,
      y: wy,
      width: ww,
      height: ww,
      rx: PIECE_RADIUS,
      transform: 'translate(0.025, 0.04)',
      class: 'be-block-shadow',
    }));
    wg.appendChild(svgEl('rect', {
      x: wx,
      y: wy,
      width: ww,
      height: ww,
      rx: PIECE_RADIUS,
      class: 'be-wall-tile',
    }));
    wg.appendChild(svgEl('rect', {
      x: wx,
      y: wy,
      width: ww,
      height: ww,
      rx: PIECE_RADIUS,
      class: 'be-wall-hatch',
    }));
    wg.appendChild(svgEl('rect', {
      x: wx + inlayPad,
      y: wy + inlayPad,
      width: ww - inlayPad * 2,
      height: ww - inlayPad * 2,
      rx: 0.05,
      class: 'be-wall-inlay',
    }));
    const rivets: Array<[number, number]> = [
      [1 + wc + 0.2, wr + 0.2],
      [1 + wc + 0.8, wr + 0.2],
      [1 + wc + 0.2, wr + 0.8],
      [1 + wc + 0.8, wr + 0.8],
    ];
    for (const [rcx, rcy] of rivets) {
      wg.appendChild(svgEl('circle', { cx: rcx, cy: rcy, r: 0.036, class: 'be-wall-rivet' }));
    }
    bgLayer.appendChild(wg);
  }
  boardSvgEl.appendChild(bgLayer);

  // Pieces layer
  piecesLayerEl = svgEl('g');
  for (const piece of puzzle.pieces) {
    const g = svgEl('g', {
      class: `be-piece ${piece.id === 0 ? 'shape-ball' : shapeClass(piece.shape)}`,
      'data-piece-id': String(piece.id),
    });

    if (piece.id === 0) {
      g.appendChild(svgEl('circle', { cx: 0.53, cy: 0.55, r: 0.36, class: 'be-ball-shadow' }));
      g.appendChild(svgEl('circle', { cx: 0.5, cy: 0.5, r: 0.415, class: 'be-select-halo' }));
      g.appendChild(svgEl('circle', { cx: 0.5, cy: 0.5, r: 0.36, class: 'be-ball-body' }));
      g.appendChild(svgEl('circle', { cx: 0.5, cy: 0.5, r: 0.265, class: 'be-ball-ring' }));
      g.appendChild(svgEl('ellipse', {
        cx: 0.37,
        cy: 0.35,
        rx: 0.095,
        ry: 0.062,
        transform: 'rotate(-32 0.37 0.35)',
        class: 'be-ball-shine',
      }));
    } else {
      const outerD = roundedPolygonPath(getPolyVertices(piece.shape, PIECE_INSET), PIECE_RADIUS);
      const innerD = roundedPolygonPath(getPolyVertices(piece.shape, INNER_INSET), INNER_RADIUS);
      g.appendChild(svgEl('path', {
        d: outerD,
        transform: 'translate(0.03, 0.045)',
        class: 'be-block-shadow',
      }));
      g.appendChild(svgEl('path', { d: outerD, class: 'be-select-halo' }));
      g.appendChild(svgEl('path', { d: outerD, class: 'be-block-shape' }));
      g.appendChild(svgEl('path', { d: innerD, class: 'be-block-inlay' }));
      appendPieceGripMark(g, piece.shape);
    }

    piecesLayerEl.appendChild(g);
  }
  boardSvgEl.appendChild(piecesLayerEl);

  // Hint overlay layer (topmost)
  hintLayerEl = svgEl('g', { class: 'be-hint-layer' });
  boardSvgEl.appendChild(hintLayerEl);

  syncPiecesDom();
}

function syncPiecesDom(): void {
  if (!state || !piecesLayerEl) return;
  const { puzzle, positions, selectedPiece } = state;
  for (let i = 0; i < puzzle.pieces.length; i++) {
    const g = piecesLayerEl.children[i] as SVGGElement | undefined;
    if (!g) continue;
    const { x, y } = pieceCoords(puzzle, positions[i]);
    g.setAttribute('transform', `translate(${x}, ${y})`);
    g.classList.toggle('selected', i === selectedPiece && !state.solved);
  }
  renderHintLayer();
}

function renderHintLayer(): void {
  if (!hintLayerEl) return;
  hintLayerEl.innerHTML = '';
  if (!state || !activeHint || state.solved) return;

  const { puzzle } = state;
  const piece = puzzle.pieces[activeHint.pieceIndex];
  const to = pieceCoords(puzzle, activeHint.targetPos);

  if (piece.id === 0) {
    hintLayerEl.appendChild(svgEl('circle', {
      cx: to.x + 0.5,
      cy: to.y + 0.5,
      r: 0.37,
      class: 'be-hint-ghost',
    }));
  } else {
    const verts = getPolyVertices(piece.shape, PIECE_INSET);
    hintLayerEl.appendChild(svgEl('path', {
      d: roundedPolygonPath(verts, PIECE_RADIUS),
      transform: `translate(${to.x}, ${to.y})`,
      class: 'be-hint-ghost',
    }));
  }

  // Piece centroid offset relative to its anchor cell
  const cells = piece.cells;
  let offX = 0;
  let offY = 0;
  for (const [dr, dc] of cells) {
    offX += dc + 0.5;
    offY += dr + 0.5;
  }
  offX /= cells.length;
  offY /= cells.length;

  const pts = activeHint.pathPositions.map((pos) => {
    const coord = pieceCoords(puzzle, pos);
    return { x: coord.x + offX, y: coord.y + offY };
  });

  if (pts.length >= 2) {
    const last = pts[pts.length - 1];
    const prev = pts[pts.length - 2];
    const segLen = Math.hypot(last.x - prev.x, last.y - prev.y);
    const ux = segLen > 0 ? (last.x - prev.x) / segLen : 1;
    const uy = segLen > 0 ? (last.y - prev.y) / segLen : 0;

    // Trim final point slightly so line stops cleanly behind arrowhead tip
    const linePts = pts.slice(0, -1).map((p) => `${p.x.toFixed(3)},${p.y.toFixed(3)}`);
    linePts.push(`${(last.x - ux * 0.14).toFixed(3)},${(last.y - uy * 0.14).toFixed(3)}`);
    hintLayerEl.appendChild(svgEl('polyline', {
      points: linePts.join(' '),
      class: 'be-hint-arrow',
    }));

    const px = -uy;
    const py = ux;
    const tip = `${last.x.toFixed(3)},${last.y.toFixed(3)}`;
    const left = `${(last.x - ux * 0.24 + px * 0.14).toFixed(3)},${(last.y - uy * 0.24 + py * 0.14).toFixed(3)}`;
    const right = `${(last.x - ux * 0.24 - px * 0.14).toFixed(3)},${(last.y - uy * 0.24 - py * 0.14).toFixed(3)}`;
    hintLayerEl.appendChild(svgEl('polygon', {
      points: `${tip} ${left} ${right}`,
      class: 'be-hint-head',
    }));
  }
}

// ─────────────────────────────────────────────
// UI Updates & Gameplay Actions
// ─────────────────────────────────────────────

function buildDifficultySelector(): void {
  menuDiffGridEl.innerHTML = '';
  DIFF_ORDER.forEach((key) => {
    const cfg = DIFFICULTIES[key];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'diff-vertical-btn';
    btn.dataset.key = key;

    const name = document.createElement('span');
    name.className = 'diff-name';
    name.textContent = cfg.label;

    const hint = document.createElement('span');
    hint.className = 'diff-hint';
    hint.textContent = cfg.hint;

    btn.append(name, hint);
    btn.addEventListener('click', () => {
      selectedDifficulty = key;
      updateDifficultyHighlight();
    });
    menuDiffGridEl.appendChild(btn);
  });
  updateDifficultyHighlight();
}

function updateDifficultyHighlight(): void {
  menuDiffGridEl.querySelectorAll<HTMLButtonElement>('.diff-vertical-btn').forEach((btn) => {
    const active = btn.dataset.key === selectedDifficulty;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
}

function updateTicket(): void {
  if (!state) return;
  seedLabelEl.textContent = '#' + state.seedLabel;
  diffTagEl.textContent = DIFFICULTIES[state.difficulty].label;
  parLabelEl.textContent = `Óptimo: ${state.puzzle.optimalMoves}`;
}

function updateMovesLabel(): void {
  movesLabelEl.textContent = `Movimientos: ${state ? state.moveCount : 0}`;
}

function updateHistoryButtons(): void {
  const locked = !state || state.solved;
  undoBtnEl.disabled = locked || state!.historyIndex <= 0;
  redoBtnEl.disabled = locked || state!.historyIndex >= state!.history.length - 1;
}

function setControlsLocked(locked: boolean): void {
  hintBtnEl.disabled = locked;
  restartBtnEl.disabled = locked;
}

function commitMove(pieceIndex: number, targetPos: number): boolean {
  if (!state || state.solved) return false;
  const next = applyMove(state.puzzle, state.positions, pieceIndex, targetPos);
  if (!next) return false;

  activeHint = null;
  let nextMoveCount = state.moveCount;
  let nextTurnPiece: number | null;
  let nextTurnStartPos: number | null;

  if (state.turnPiece === pieceIndex && state.turnStartPos !== null) {
    if (targetPos === state.turnStartPos) {
      // Piece returned to its turn origin -> cancel the turn move count
      nextMoveCount = Math.max(0, state.moveCount - 1);
      nextTurnPiece = null;
      nextTurnStartPos = null;
    } else {
      // Continuing the same piece's continuous turn -> still 1 move
      nextTurnPiece = pieceIndex;
      nextTurnStartPos = state.turnStartPos;
    }
  } else {
    nextMoveCount = state.moveCount + 1;
    nextTurnPiece = pieceIndex;
    nextTurnStartPos = state.positions[pieceIndex];
  }

  state.positions = next;
  state.selectedPiece = pieceIndex;
  state.moveCount = nextMoveCount;
  state.turnPiece = nextTurnPiece;
  state.turnStartPos = nextTurnStartPos;

  state.history = state.history.slice(0, state.historyIndex + 1);
  state.history.push({
    positions: next.slice(),
    moveCount: nextMoveCount,
    turnPiece: nextTurnPiece,
    turnStartPos: nextTurnStartPos,
  });
  if (state.history.length > MAX_HISTORY) {
    state.history.shift();
  } else {
    state.historyIndex++;
  }

  updateMovesLabel();
  updateHistoryButtons();
  syncPiecesDom();
  checkWin();
  return true;
}

function checkWin(): void {
  if (!state || !isSolved(state.puzzle, state.positions)) return;
  state.solved = true;
  activeHint = null;
  stopTimer();
  updateTimerDisplay();
  setControlsLocked(true);
  updateHistoryButtons();
  updateCheckpointButtons();
  syncPiecesDom();

  const elapsed = getElapsedSeconds();
  const opt = state.puzzle.optimalMoves;
  winStatsEl.textContent = `Completado en ${formatTime(elapsed)} con ${formatMoves(state.moveCount)}.`;
  winOptimalStatsEl.textContent =
    state.moveCount === opt
      ? `¡Solución perfecta! El mínimo exacto era ${formatMoves(opt)}.`
      : `La solución óptima exacta requería ${formatMoves(opt)}.`;
  winOverlayEl.classList.add('show');
}

function restoreHistoryEntry(entry: HistoryEntry): void {
  if (!state) return;
  state.positions = entry.positions.slice();
  state.moveCount = entry.moveCount;
  state.turnPiece = entry.turnPiece;
  state.turnStartPos = entry.turnStartPos;
  updateMovesLabel();
  updateHistoryButtons();
  syncPiecesDom();
}

function undoMove(): void {
  if (!state || state.solved || state.historyIndex <= 0) return;
  activeHint = null;
  state.historyIndex--;
  restoreHistoryEntry(state.history[state.historyIndex]);
}

function redoMove(): void {
  if (!state || state.solved || state.historyIndex >= state.history.length - 1) return;
  activeHint = null;
  state.historyIndex++;
  restoreHistoryEntry(state.history[state.historyIndex]);
}

function formatHintPath(puzzle: BlockEscapePuzzle, pathPositions: number[]): string {
  const runs: Array<{ dir: string; count: number }> = [];
  for (let i = 1; i < pathPositions.length; i++) {
    const a = posToRowCol(puzzle, pathPositions[i - 1]);
    const b = posToRowCol(puzzle, pathPositions[i]);
    const dx = b.c - a.c;
    const dy = b.r - a.r;
    const dir = dx > 0 ? 'derecha' : dx < 0 ? 'izquierda' : dy > 0 ? 'abajo' : 'arriba';
    if (runs.length > 0 && runs[runs.length - 1].dir === dir) {
      runs[runs.length - 1].count++;
    } else {
      runs.push({ dir, count: 1 });
    }
  }
  if (runs.length === 1) {
    const r = runs[0];
    const stepWord = r.count === 1 ? '1 casilla' : `${r.count} casillas`;
    return `${stepWord} hacia ${r.dir}`;
  }
  return `(${runs.map((r) => `${r.dir} ${r.count}`).join(', ')})`;
}

function triggerHint(): void {
  if (!state || state.solved) return;
  const move = getOptimalHint(state.puzzle, state.positions, 120000);
  if (!move) {
    showToast('No se encontró pista desde esta posición.');
    return;
  }

  activeHint = move;
  state.selectedPiece = move.pieceIndex;
  syncPiecesDom();

  const who = move.pieceIndex === 0 ? 'la bola roja' : 'el bloque marcado';
  showToast(`Pista: mueve ${who} ${formatHintPath(state.puzzle, move.pathPositions)}.`);
}

function newGame(diff: DifficultyKey, seedNum: number, seedLabel: string): void {
  cancelPendingGen();
  stopTimer();
  activeHint = null;
  dragCtx = null;

  closeAllModals();
  startMenuEl.classList.add('hidden');
  gameAreaEl.classList.remove('hidden');
  loadingVeilEl.classList.add('show');

  pendingGenTimeout = window.setTimeout(() => {
    pendingGenTimeout = null;
    const puzzle = generatePuzzle(seedNum, diff);
    const startPos = puzzle.initialPositions.slice();
    state = {
      seedNum,
      seedLabel: seedLabel.replace(/^#/, ''),
      difficulty: diff,
      puzzle,
      positions: startPos,
      selectedPiece: 0,
      turnPiece: null,
      turnStartPos: null,
      solved: false,
      moveCount: 0,
      startTime: Date.now(),
      elapsedBeforeLoad: 0,
      history: [{ positions: startPos.slice(), moveCount: 0, turnPiece: null, turnStartPos: null }],
      historyIndex: 0,
    };

    loadingVeilEl.classList.remove('show');
    setControlsLocked(false);
    updateTicket();
    buildBoardSvg();
    updateMovesLabel();
    updateHistoryButtons();
    updateCheckpointButtons();
    startTimer();
  }, 20);
}

function resetCurrentPuzzle(): void {
  if (!state) return;
  activeHint = null;
  dragCtx = null;
  const startPos = state.puzzle.initialPositions.slice();
  state.positions = startPos;
  state.selectedPiece = 0;
  state.turnPiece = null;
  state.turnStartPos = null;
  state.solved = false;
  state.moveCount = 0;
  state.elapsedBeforeLoad = 0;
  state.history = [{ positions: startPos.slice(), moveCount: 0, turnPiece: null, turnStartPos: null }];
  state.historyIndex = 0;

  closeAllModals();
  setControlsLocked(false);
  updateMovesLabel();
  updateHistoryButtons();
  updateCheckpointButtons();
  syncPiecesDom();
  startTimer();
}

function goToMainMenu(): void {
  cancelPendingGen();
  stopTimer();
  clearCheckpoints();
  activeHint = null;
  dragCtx = null;
  state = null;
  closeAllModals();
  gameAreaEl.classList.add('hidden');
  startMenuEl.classList.remove('hidden');
  updateCheckpointButtons();
}

// ─────────────────────────────────────────────
// Checkpoints UI (DOM-built, XSS-safe)
// ─────────────────────────────────────────────

function openCreateCheckpointModal(): void {
  if (!state || state.solved) return;
  const list = getCheckpoints();
  if (list.length >= 3) {
    showToast('Límite de checkpoints alcanzado (máx. 3).');
    return;
  }
  cpNameInputEl.value = `Checkpoint ${list.length + 1}`;
  createCpOverlayEl.classList.add('show');
  cpNameInputEl.focus();
}

function handleSaveCheckpoint(): void {
  if (!state || state.solved) return;
  const list = getCheckpoints();
  if (list.length >= 3) {
    showToast('Límite de checkpoints alcanzado.');
    createCpOverlayEl.classList.remove('show');
    return;
  }
  const now = new Date();
  const name =
    cpNameInputEl.value.trim() ||
    `Partida ${now.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}`;

  const cp: Checkpoint = {
    id: Date.now() * 1000 + Math.floor(Math.random() * 1000),
    name,
    dateStr: now.toLocaleDateString('es-ES', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }),
    seedNum: state.seedNum,
    seedLabel: state.seedLabel,
    difficulty: state.difficulty,
    walls: state.puzzle.walls.slice(),
    shapes: state.puzzle.pieces.map((p) => p.shape),
    initialPositions: state.puzzle.initialPositions.slice(),
    positions: state.positions.slice(),
    optimalMoves: state.puzzle.optimalMoves,
    moveCount: state.moveCount,
    elapsedTime: getElapsedSeconds(),
  };

  list.push(cp);
  saveCheckpoints(list);
  createCpOverlayEl.classList.remove('show');
  showToast('Checkpoint guardado.');
}

function renderCheckpointList(): void {
  const list = getCheckpoints();
  cpListEl.innerHTML = '';
  if (list.length === 0) {
    const empty = document.createElement('p');
    empty.textContent = 'No hay checkpoints guardados.';
    cpListEl.appendChild(empty);
    return;
  }

  list.forEach((cp) => {
    const card = document.createElement('div');
    card.className = 'checkpoint-card';

    const info = document.createElement('div');
    info.className = 'checkpoint-card-info';

    const nameEl = document.createElement('div');
    nameEl.className = 'checkpoint-card-name';
    nameEl.textContent = cp.name;

    const metaEl = document.createElement('div');
    metaEl.className = 'checkpoint-card-meta';
    metaEl.textContent = `${DIFFICULTIES[cp.difficulty].label} · ${formatMoves(cp.moveCount)} · ${formatTime(cp.elapsedTime)} · ${cp.dateStr}`;

    info.append(nameEl, metaEl);

    const actions = document.createElement('div');
    actions.className = 'checkpoint-card-actions';

    const loadBtn = document.createElement('button');
    loadBtn.type = 'button';
    loadBtn.className = 'btn primary';
    loadBtn.textContent = 'Cargar';
    loadBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      loadCpOverlayEl.classList.remove('show');
      if (state && !state.solved) {
        showConfirmModal(
          'Cargar checkpoint',
          'Se perderá el progreso de la partida actual no guardada.',
          () => performLoad(cp.id)
        );
      } else {
        performLoad(cp.id);
      }
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn ghost';
    delBtn.style.borderColor = 'var(--danger)';
    delBtn.style.color = 'var(--danger)';
    delBtn.textContent = 'Borrar';
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      showConfirmModal(
        'Borrar checkpoint',
        'Esta acción no se puede deshacer.',
        () => performDelete(cp.id)
      );
    });

    actions.append(loadBtn, delBtn);
    card.append(info, actions);
    cpListEl.appendChild(card);
  });
}

function performLoad(id: number): void {
  const cp = getCheckpoints().find((item) => item.id === id);
  if (!cp) return;
  const cfg = DIFFICULTIES[cp.difficulty];
  const puzzle = buildPuzzleDefinition(
    cp.difficulty,
    cfg.innerCols,
    cfg.rows,
    cfg.pocketRow,
    cp.walls,
    cp.shapes,
    cp.initialPositions,
    cp.optimalMoves
  );
  // Verify loaded positions are legal and non-overlapping
  let valid = true;
  let occ = puzzle.wallMask;
  for (let p = 0; p < puzzle.pieces.length; p++) {
    const m = puzzle.pieceMasks[p][cp.positions[p]];
    if (m === -1 || (occ & m) !== 0) {
      valid = false;
      break;
    }
    occ |= m;
  }
  if (!valid) {
    showToast('No se pudo cargar el checkpoint.');
    return;
  }

  cancelPendingGen();
  stopTimer();
  activeHint = null;
  dragCtx = null;

  const loadedPos = cp.positions.slice();
  state = {
    seedNum: cp.seedNum,
    seedLabel: cp.seedLabel.replace(/^#/, ''),
    difficulty: cp.difficulty,
    puzzle,
    positions: loadedPos,
    selectedPiece: 0,
    turnPiece: null,
    turnStartPos: null,
    solved: false,
    moveCount: cp.moveCount,
    startTime: Date.now(),
    elapsedBeforeLoad: cp.elapsedTime,
    history: [{ positions: loadedPos.slice(), moveCount: cp.moveCount, turnPiece: null, turnStartPos: null }],
    historyIndex: 0,
  };

  closeAllModals();
  startMenuEl.classList.add('hidden');
  gameAreaEl.classList.remove('hidden');
  setControlsLocked(false);
  updateTicket();
  buildBoardSvg();
  updateMovesLabel();
  updateHistoryButtons();
  updateCheckpointButtons();
  startTimer();
  showToast('Checkpoint cargado.');
}

function performDelete(id: number): void {
  const list = getCheckpoints().filter((item) => item.id !== id);
  saveCheckpoints(list);
  if (list.length === 0) {
    cpListEl.innerHTML = '';
    loadCpOverlayEl.classList.remove('show');
  } else {
    renderCheckpointList();
  }
  showToast('Checkpoint eliminado.');
}

// ─────────────────────────────────────────────
// Pointer Drag & Keyboard Interaction
// ─────────────────────────────────────────────

function pickTargetForCell(
  puzzle: BlockEscapePuzzle,
  positions: number[],
  pieceIndex: number,
  clickedR: number,
  clickedC: number
): number | null {
  const curPos = positions[pieceIndex];
  const reachable = getPieceReachableMap(puzzle, positions, pieceIndex);
  const piece = puzzle.pieces[pieceIndex];

  if (piece.cells.length === 1) {
    const exact = rowColToPos(puzzle.innerCols, puzzle.rows, puzzle.pocketRow, clickedR, clickedC);
    if (exact !== null && exact !== curPos && reachable.has(exact)) {
      return exact;
    }
    return null;
  }

  let bestPos: number | null = null;
  let bestDist = Infinity;
  let anchorMatch: number | null = null;
  for (const [pos, node] of reachable.entries()) {
    if (pos === curPos) continue;
    const rc = posToRowCol(puzzle, pos);
    if (rc.r === clickedR && rc.c === clickedC) {
      anchorMatch = pos;
      break;
    }
    for (const [dr, dc] of piece.cells) {
      if (rc.r + dr === clickedR && rc.c + dc === clickedC) {
        if (node.dist < bestDist) {
          bestDist = node.dist;
          bestPos = pos;
        }
        break;
      }
    }
  }
  return anchorMatch ?? bestPos;
}

function neighborInReach(
  puzzle: BlockEscapePuzzle,
  pieceIndex: number,
  pos: number,
  dx: number,
  dy: number,
  reachable: Map<number, ReachNode>
): number | null {
  const rc = posToRowCol(puzzle, pos);
  const next = rowColToPos(puzzle.innerCols, puzzle.rows, puzzle.pocketRow, rc.r + dy, rc.c + dx);
  if (next === null) return null;
  if (!puzzle.pieceAdj[pieceIndex][pos].includes(next)) return null;
  return reachable.has(next) ? next : null;
}

function clientToSvg(clientX: number, clientY: number): {
  unitPx: number;
  originX: number;
  originY: number;
  vbX: number;
  vbY: number;
  svgX: number;
  svgY: number;
} | null {
  const rect = boardSvgEl.getBoundingClientRect();
  const vb = boardSvgEl.viewBox.baseVal;
  const unitPx = Math.min(rect.width / vb.width, rect.height / vb.height);
  if (unitPx <= 0) return null;

  const originX = rect.left + (rect.width - vb.width * unitPx) / 2;
  const originY = rect.top + (rect.height - vb.height * unitPx) / 2;
  return {
    unitPx,
    originX,
    originY,
    vbX: vb.x,
    vbY: vb.y,
    svgX: (clientX - originX) / unitPx + vb.x,
    svgY: (clientY - originY) / unitPx + vb.y,
  };
}

function onPointerDown(e: PointerEvent): void {
  if (!state || state.solved || isAnyOverlayOpen() || loadingVeilEl.classList.contains('show')) return;
  if (e.pointerType === 'mouse' && e.button !== 0) return;

  const targetEl = e.target as Element | null;
  const pieceEl = targetEl?.closest('.be-piece') as SVGGElement | null;
  if (!pieceEl || pieceEl.dataset.pieceId === undefined) {
    // Silent click-to-move onto an empty reachable cell for the currently selected piece
    const coords = clientToSvg(e.clientX, e.clientY);
    if (!coords) return;
    const { puzzle } = state;
    const cr = Math.floor(coords.svgY);
    const cc = Math.floor(coords.svgX) - 1;
    const inChamber = cr >= 0 && cr < puzzle.rows && cc >= 0 && cc < puzzle.innerCols;
    const inPocket = cr === puzzle.pocketRow && (cc === -1 || cc === puzzle.innerCols);
    if (!inChamber && !inPocket) return;

    const targetPos = pickTargetForCell(puzzle, state.positions, state.selectedPiece, cr, cc);
    if (targetPos !== null) {
      e.preventDefault();
      commitMove(state.selectedPiece, targetPos);
    }
    return;
  }

  const pieceIndex = parseInt(pieceEl.dataset.pieceId, 10);
  if (Number.isNaN(pieceIndex)) return;

  const coords = clientToSvg(e.clientX, e.clientY);
  if (!coords) return;

  e.preventDefault();
  state.selectedPiece = pieceIndex;
  syncPiecesDom();

  const startPos = state.positions[pieceIndex];
  const base = pieceCoords(state.puzzle, startPos);
  const reachable = getPieceReachableMap(state.puzzle, state.positions, pieceIndex);

  dragCtx = {
    pointerId: e.pointerId,
    pieceIndex,
    unitPx: coords.unitPx,
    originX: coords.originX,
    originY: coords.originY,
    vbX: coords.vbX,
    vbY: coords.vbY,
    grabOffX: coords.svgX - base.x,
    grabOffY: coords.svgY - base.y,
    startPos,
    dragGridPos: startPos,
    reachable,
    movedDuringDrag: false,
  };

  pieceEl.classList.add('dragging');
  try {
    boardSvgEl.setPointerCapture(e.pointerId);
  } catch {
    // Ignore synthetic pointer capture rejection
  }
}

function onPointerMove(e: PointerEvent): void {
  if (!dragCtx || e.pointerId !== dragCtx.pointerId || !state || !piecesLayerEl) return;

  const ptrSvgX = (e.clientX - dragCtx.originX) / dragCtx.unitPx + dragCtx.vbX;
  const ptrSvgY = (e.clientY - dragCtx.originY) / dragCtx.unitPx + dragCtx.vbY;
  const wantX = ptrSvgX - dragCtx.grabOffX;
  const wantY = ptrSvgY - dragCtx.grabOffY;

  const { puzzle } = state;
  const p = dragCtx.pieceIndex;

  // Iteratively step dragGridPos along reachable 1-cell neighbors (including around corners)
  for (let iter = 0; iter < 32; iter++) {
    const curXY = pieceCoords(puzzle, dragCtx.dragGridPos);
    const errX = wantX - curXY.x;
    const errY = wantY - curXY.y;

    const absX = Math.abs(errX);
    const absY = Math.abs(errY);
    const primary: Array<[number, number]> =
      absX >= absY
        ? [
            ...(absX >= 0.42 ? ([[Math.sign(errX), 0]] as Array<[number, number]>) : []),
            ...(absY >= 0.32 ? ([[0, Math.sign(errY)]] as Array<[number, number]>) : []),
          ]
        : [
            ...(absY >= 0.42 ? ([[0, Math.sign(errY)]] as Array<[number, number]>) : []),
            ...(absX >= 0.32 ? ([[Math.sign(errX), 0]] as Array<[number, number]>) : []),
          ];

    let advanced = false;
    for (const [dx, dy] of primary) {
      const next = neighborInReach(puzzle, p, dragCtx.dragGridPos, dx, dy, dragCtx.reachable);
      if (next !== null) {
        dragCtx.dragGridPos = next;
        dragCtx.movedDuringDrag = true;
        advanced = true;
        break;
      }
    }
    if (advanced) continue;

    // Corner-assist: if cursor sits over a valid reachable anchor cell, glide cleanly around the corner
    const targetR = Math.round(wantY);
    const targetC = Math.round(wantX) - 1;
    const targetPos = rowColToPos(puzzle.innerCols, puzzle.rows, puzzle.pocketRow, targetR, targetC);
    if (targetPos !== null && targetPos !== dragCtx.dragGridPos && dragCtx.reachable.has(targetPos)) {
      const simPos = state.positions.slice();
      simPos[p] = dragCtx.dragGridPos;
      if (getPieceReachablePath(puzzle, simPos, p, targetPos) !== null) {
        dragCtx.dragGridPos = targetPos;
        dragCtx.movedDuringDrag = true;
      }
    }
    break;
  }

  // Clamp visual sub-cell offset strictly toward reachable neighbors so piece never clips walls/blocks
  const finalXY = pieceCoords(puzzle, dragCtx.dragGridPos);
  const rawSubX = wantX - finalXY.x;
  const rawSubY = wantY - finalXY.y;
  const canR = neighborInReach(puzzle, p, dragCtx.dragGridPos, 1, 0, dragCtx.reachable) !== null;
  const canL = neighborInReach(puzzle, p, dragCtx.dragGridPos, -1, 0, dragCtx.reachable) !== null;
  const canD = neighborInReach(puzzle, p, dragCtx.dragGridPos, 0, 1, dragCtx.reachable) !== null;
  const canU = neighborInReach(puzzle, p, dragCtx.dragGridPos, 0, -1, dragCtx.reachable) !== null;

  const subX = Math.max(canL ? -0.48 : 0, Math.min(canR ? 0.48 : 0, rawSubX));
  const subY = Math.max(canU ? -0.48 : 0, Math.min(canD ? 0.48 : 0, rawSubY));

  const g = piecesLayerEl.children[p] as SVGGElement | undefined;
  if (g) {
    g.setAttribute('transform', `translate(${finalXY.x + subX}, ${finalXY.y + subY})`);
  }
}

function finishPointerDrag(e: PointerEvent): void {
  if (!dragCtx || e.pointerId !== dragCtx.pointerId) return;
  const ctx = dragCtx;
  dragCtx = null;

  if (boardSvgEl.hasPointerCapture && boardSvgEl.hasPointerCapture(e.pointerId)) {
    try {
      boardSvgEl.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
  }

  if (piecesLayerEl) {
    const g = piecesLayerEl.children[ctx.pieceIndex] as SVGGElement | undefined;
    if (g) g.classList.remove('dragging');
  }

  if (!state || state.solved) return;

  if (ctx.dragGridPos !== ctx.startPos && commitMove(ctx.pieceIndex, ctx.dragGridPos)) {
    return;
  }
  syncPiecesDom();
}

function handleKeyDown(e: KeyboardEvent): void {
  if (e.key === 'Escape') {
    if (confirmOverlayEl.classList.contains('show')) {
      e.preventDefault();
      hideConfirmModal();
    } else if (createCpOverlayEl.classList.contains('show')) {
      e.preventDefault();
      createCpOverlayEl.classList.remove('show');
    } else if (loadCpOverlayEl.classList.contains('show')) {
      e.preventDefault();
      loadCpOverlayEl.classList.remove('show');
    } else if (helpModalEl.classList.contains('show')) {
      e.preventDefault();
      closeHelpModal();
    }
    return;
  }

  if (isAnyOverlayOpen()) return;
  const target = e.target as HTMLElement | null;
  if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
    return;
  }
  if (!state || state.solved || gameAreaEl.classList.contains('hidden') || loadingVeilEl.classList.contains('show')) {
    return;
  }

  const lower = e.key.toLowerCase();
  if (e.ctrlKey || e.metaKey) {
    if (lower === 'z' && !e.shiftKey) {
      e.preventDefault();
      undoMove();
    } else if ((lower === 'z' && e.shiftKey) || lower === 'y') {
      e.preventDefault();
      redoMove();
    }
    return;
  }
  if (e.altKey) return;

  if (e.key === 'Tab') {
    e.preventDefault();
    const n = state.puzzle.pieces.length;
    state.selectedPiece = (state.selectedPiece + (e.shiftKey ? -1 : 1) + n) % n;
    syncPiecesDom();
    return;
  }

  if (lower === 'b') {
    e.preventDefault();
    state.selectedPiece = 0;
    syncPiecesDom();
    return;
  }

  if (lower === 'h') {
    e.preventDefault();
    triggerHint();
    return;
  }

  let dirX = 0;
  let dirY = 0;
  if (e.key === 'ArrowRight' || lower === 'd') dirX = 1;
  else if (e.key === 'ArrowLeft' || lower === 'a') dirX = -1;
  else if (e.key === 'ArrowDown' || lower === 's') dirY = 1;
  else if (e.key === 'ArrowUp' || lower === 'w') dirY = -1;
  else return;

  e.preventDefault();
  let targetPos = state.positions[state.selectedPiece];
  if (e.shiftKey) {
    let sim = state.positions.slice();
    while (true) {
      const next = applyStep(state.puzzle, sim, state.selectedPiece, dirX, dirY);
      if (!next) break;
      sim = next;
      targetPos = sim[state.selectedPiece];
    }
  } else {
    const next = applyStep(state.puzzle, state.positions, state.selectedPiece, dirX, dirY);
    if (next) targetPos = next[state.selectedPiece];
  }

  if (targetPos !== state.positions[state.selectedPiece]) {
    commitMove(state.selectedPiece, targetPos);
  }
}

// ─────────────────────────────────────────────
// Init
// ─────────────────────────────────────────────

function initGame(): void {
  createHeader({ showBackButton: true, title: 'Desbloqueo' });
  buildDifficultySelector();

  const startFromMenu = () => {
    const raw = menuSeedInputEl.value.trim();
    const seedNum = raw ? parseSeed(raw) : randomSeed();
    const seedLabel = raw || String(seedNum);
    clearCheckpoints();
    newGame(selectedDifficulty, seedNum, seedLabel);
    menuSeedInputEl.value = '';
  };

  startGameBtnEl.addEventListener('click', startFromMenu);
  menuSeedInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      startFromMenu();
    }
  });

  menuHelpBtnEl.addEventListener('click', openHelpModal);
  helpBtnEl.addEventListener('click', openHelpModal);
  helpCloseBtnEl.addEventListener('click', closeHelpModal);

  undoBtnEl.addEventListener('click', undoMove);
  redoBtnEl.addEventListener('click', redoMove);
  hintBtnEl.addEventListener('click', triggerHint);
  createCpBtnEl.addEventListener('click', openCreateCheckpointModal);
  loadCpBtnEl.addEventListener('click', () => {
    if (getCheckpoints().length === 0) return;
    renderCheckpointList();
    loadCpOverlayEl.classList.add('show');
  });
  closeCpBtnEl.addEventListener('click', () => loadCpOverlayEl.classList.remove('show'));

  cancelCpBtnEl.addEventListener('click', () => createCpOverlayEl.classList.remove('show'));
  saveCpBtnEl.addEventListener('click', handleSaveCheckpoint);
  cpNameInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleSaveCheckpoint();
    }
  });

  confirmCancelBtnEl.addEventListener('click', hideConfirmModal);
  confirmOkBtnEl.addEventListener('click', () => {
    const cb = confirmCallback;
    hideConfirmModal();
    if (cb) cb();
  });

  restartBtnEl.addEventListener('click', () => {
    if (!state || state.solved) return;
    showConfirmModal(
      'Reiniciar partida',
      'Se restablecerá el tablero al estado inicial y se perderá el historial de movimientos.',
      () => {
        resetCurrentPuzzle();
        showToast('Partida reiniciada.');
      }
    );
  });

  exitBtnEl.addEventListener('click', () => {
    if (state && !state.solved) {
      showConfirmModal(
        'Salir al menú',
        'Se perderá la partida actual y todos sus checkpoints.',
        goToMainMenu
      );
    } else {
      goToMainMenu();
    }
  });

  winRestartBtnEl.addEventListener('click', () => {
    if (!state) return;
    resetCurrentPuzzle();
  });
  winReplayBtnEl.addEventListener('click', () => {
    const diff = state ? state.difficulty : selectedDifficulty;
    const seed = randomSeed();
    clearCheckpoints();
    newGame(diff, seed, String(seed));
  });
  winHomeBtnEl.addEventListener('click', goToMainMenu);

  bindModalDismiss(helpModalEl, closeHelpModal);
  bindModalDismiss(createCpOverlayEl, () => createCpOverlayEl.classList.remove('show'));
  bindModalDismiss(loadCpOverlayEl, () => loadCpOverlayEl.classList.remove('show'));
  bindModalDismiss(confirmOverlayEl, hideConfirmModal);

  boardSvgEl.addEventListener('pointerdown', onPointerDown);
  boardSvgEl.addEventListener('pointermove', onPointerMove);
  boardSvgEl.addEventListener('pointerup', finishPointerDrag);
  boardSvgEl.addEventListener('pointercancel', finishPointerDrag);

  document.addEventListener('keydown', handleKeyDown);
  updateCheckpointButtons();
}

document.addEventListener('DOMContentLoaded', initGame);
