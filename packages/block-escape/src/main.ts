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
  ShapeId,
  SlideBounds,
  applySlide,
  buildPuzzleDefinition,
  generatePuzzle,
  getOptimalHint,
  getPieceSlideBounds,
  isSolved,
  posToRowCol,
  solvePuzzle,
} from './core';
import { parseSeed, randomSeed } from './rng';

interface GameState {
  seedNum: number;
  seedLabel: string;
  difficulty: DifficultyKey;
  puzzle: BlockEscapePuzzle;
  positions: number[];
  selectedPiece: number;
  solved: boolean;
  moveCount: number;
  startTime: number;
  elapsedBeforeLoad: number;
  history: number[][];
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
  startClientX: number;
  startClientY: number;
  unitPx: number;
  bounds: SlideBounds;
  baseX: number;
  baseY: number;
  axis: 'x' | 'y' | null;
  curDx: number;
  curDy: number;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const STORAGE_KEY = 'sourceplay-block-escape-checkpoints';
const MAX_HISTORY = 150;
const BOARD_PAD = 0.25;
const PIECE_INSET = 0.07;
const PIECE_RADIUS = 0.1;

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

function buildBoardSvg(): void {
  if (!state) return;
  const { puzzle } = state;
  const { innerCols, rows, pocketRow, walls } = puzzle;
  const totalW = innerCols + 2;

  boardSvgEl.innerHTML = '';
  boardSvgEl.setAttribute(
    'viewBox',
    `${-BOARD_PAD} ${-BOARD_PAD} ${totalW + BOARD_PAD * 2} ${rows + BOARD_PAD * 2}`
  );

  // Diagonal hatch pattern for immovable wall tiles
  const defs = svgEl('defs');
  const pattern = svgEl('pattern', {
    id: 'beWallHatch',
    width: 0.28,
    height: 0.28,
    patternUnits: 'userSpaceOnUse',
    patternTransform: 'rotate(45)',
  });
  pattern.appendChild(svgEl('rect', { width: 0.28, height: 0.28, fill: 'var(--be-wall-bg)' }));
  pattern.appendChild(svgEl('line', { x1: 0, y1: 0, x2: 0, y2: 0.28, stroke: 'var(--ink)', 'stroke-width': 0.06, opacity: 0.4 }));
  defs.appendChild(pattern);
  boardSvgEl.appendChild(defs);

  // Background layer (chamber + pockets + grid + exit marker + outer frame)
  const bgLayer = svgEl('g');

  bgLayer.appendChild(svgEl('rect', {
    x: 1,
    y: 0,
    width: innerCols,
    height: rows,
    class: 'be-chamber-bg',
  }));
  bgLayer.appendChild(svgEl('rect', {
    x: 0,
    y: pocketRow,
    width: 1,
    height: 1,
    class: 'be-pocket-bg',
  }));
  bgLayer.appendChild(svgEl('rect', {
    x: 1 + innerCols,
    y: pocketRow,
    width: 1,
    height: 1,
    class: 'be-pocket-exit',
  }));

  // Subtle exit target ring and arrow inside right pocket
  const exitCx = 1 + innerCols + 0.5;
  const exitCy = pocketRow + 0.5;
  bgLayer.appendChild(svgEl('circle', {
    cx: exitCx,
    cy: exitCy,
    r: 0.34,
    class: 'be-exit-ring',
  }));
  bgLayer.appendChild(svgEl('polygon', {
    points: `${exitCx - 0.1},${exitCy - 0.14} ${exitCx + 0.14},${exitCy} ${exitCx - 0.1},${exitCy + 0.14}`,
    class: 'be-exit-arrow',
  }));

  // Interior grid lines
  for (let c = 1; c < innerCols; c++) {
    bgLayer.appendChild(svgEl('line', { x1: 1 + c, y1: 0, x2: 1 + c, y2: rows, class: 'be-grid-line' }));
  }
  for (let r = 1; r < rows; r++) {
    bgLayer.appendChild(svgEl('line', { x1: 1, y1: r, x2: 1 + innerCols, y2: r, class: 'be-grid-line' }));
  }

  // Fixed walls
  for (const wIdx of walls) {
    const wr = Math.floor(wIdx / innerCols);
    const wc = wIdx % innerCols;
    bgLayer.appendChild(svgEl('rect', {
      x: 1 + wc + PIECE_INSET,
      y: wr + PIECE_INSET,
      width: 1 - PIECE_INSET * 2,
      height: 1 - PIECE_INSET * 2,
      rx: PIECE_RADIUS,
      class: 'be-wall-tile',
    }));
  }

  // Outer frame with open doorways into left & right pockets
  const pr = pocketRow;
  const rx = 1 + innerCols;
  const wallPath = [
    // Top edge + upper right wall down to right pocket top
    `M 1 0 L ${rx} 0 L ${rx} ${pr}`,
    // Right pocket top, right, bottom
    `L ${rx + 1} ${pr} L ${rx + 1} ${pr + 1} L ${rx} ${pr + 1}`,
    // Lower right wall, bottom edge, lower left wall up to left pocket bottom
    `L ${rx} ${rows} L 1 ${rows} L 1 ${pr + 1}`,
    // Left pocket bottom, left, top
    `L 0 ${pr + 1} L 0 ${pr} L 1 ${pr}`,
    // Upper left wall back to top-left
    `L 1 0`,
  ].join(' ');
  bgLayer.appendChild(svgEl('path', { d: wallPath, class: 'be-outer-wall' }));
  boardSvgEl.appendChild(bgLayer);

  // Pieces layer
  piecesLayerEl = svgEl('g');
  for (const piece of puzzle.pieces) {
    const g = svgEl('g', {
      class: `be-piece ${piece.id === 0 ? 'shape-ball' : shapeClass(piece.shape)}`,
      'data-piece-id': String(piece.id),
    });

    if (piece.id === 0) {
      g.appendChild(svgEl('circle', {
        cx: 0.5,
        cy: 0.5,
        r: 0.36,
        class: 'be-ball-body',
      }));
      g.appendChild(svgEl('circle', {
        cx: 0.38,
        cy: 0.37,
        r: 0.1,
        class: 'be-ball-shine',
      }));
    } else {
      const verts = getPolyVertices(piece.shape, PIECE_INSET);
      const d = roundedPolygonPath(verts, PIECE_RADIUS);
      g.appendChild(svgEl('path', { d, class: 'be-block-shape' }));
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

  const { puzzle, positions } = state;
  const piece = puzzle.pieces[activeHint.pieceIndex];
  const from = pieceCoords(puzzle, positions[activeHint.pieceIndex]);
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

  // Draw directional arrow from piece center toward target center
  const cells = piece.cells;
  let offX = 0;
  let offY = 0;
  for (const [dr, dc] of cells) {
    offX += dc + 0.5;
    offY += dr + 0.5;
  }
  offX /= cells.length;
  offY /= cells.length;

  const x1 = from.x + offX;
  const y1 = from.y + offY;
  const x2 = to.x + offX;
  const y2 = to.y + offY;
  const len = Math.hypot(x2 - x1, y2 - y1);
  if (len > 0.25) {
    const ux = (x2 - x1) / len;
    const uy = (y2 - y1) / len;
    const endX = x2 - ux * 0.14;
    const endY = y2 - uy * 0.14;
    hintLayerEl.appendChild(svgEl('line', {
      x1,
      y1,
      x2: endX,
      y2: endY,
      class: 'be-hint-arrow',
    }));
    const px = -uy;
    const py = ux;
    const tip = `${x2.toFixed(3)},${y2.toFixed(3)}`;
    const left = `${(x2 - ux * 0.24 + px * 0.14).toFixed(3)},${(y2 - uy * 0.24 + py * 0.14).toFixed(3)}`;
    const right = `${(x2 - ux * 0.24 - px * 0.14).toFixed(3)},${(y2 - uy * 0.24 - py * 0.14).toFixed(3)}`;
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

function commitMove(pieceIndex: number, dx: number, dy: number): boolean {
  if (!state || state.solved) return false;
  const next = applySlide(state.puzzle, state.positions, pieceIndex, dx, dy);
  if (!next) return false;

  activeHint = null;
  state.positions = next;
  state.selectedPiece = pieceIndex;
  state.moveCount++;
  state.history = state.history.slice(0, state.historyIndex + 1);
  state.history.push(next.slice());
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

function undoMove(): void {
  if (!state || state.solved || state.historyIndex <= 0) return;
  activeHint = null;
  state.historyIndex--;
  state.positions = state.history[state.historyIndex].slice();
  state.moveCount = Math.max(0, state.moveCount - 1);
  updateMovesLabel();
  updateHistoryButtons();
  syncPiecesDom();
}

function redoMove(): void {
  if (!state || state.solved || state.historyIndex >= state.history.length - 1) return;
  activeHint = null;
  state.historyIndex++;
  state.positions = state.history[state.historyIndex].slice();
  state.moveCount++;
  updateMovesLabel();
  updateHistoryButtons();
  syncPiecesDom();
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
  const dirText =
    move.dx > 0 ? 'derecha' : move.dx < 0 ? 'izquierda' : move.dy > 0 ? 'abajo' : 'arriba';
  const dist = Math.abs(move.dx) + Math.abs(move.dy);
  const stepWord = dist === 1 ? '1 casilla' : `${dist} casillas`;
  showToast(`Pista: desliza ${who} ${stepWord} hacia ${dirText}.`);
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
    state = {
      seedNum,
      seedLabel: seedLabel.replace(/^#/, ''),
      difficulty: diff,
      puzzle,
      positions: puzzle.initialPositions.slice(),
      selectedPiece: 0,
      solved: false,
      moveCount: 0,
      startTime: Date.now(),
      elapsedBeforeLoad: 0,
      history: [puzzle.initialPositions.slice()],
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
  state.positions = state.puzzle.initialPositions.slice();
  state.selectedPiece = 0;
  state.solved = false;
  state.moveCount = 0;
  state.elapsedBeforeLoad = 0;
  state.history = [state.puzzle.initialPositions.slice()];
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
  // Sanity-verify loaded positions stay valid
  if (solvePuzzle(puzzle, cp.positions, 1000) === null && !isSolved(puzzle, cp.positions)) {
    // Allow deep positions that exceed small check cap, just verify non-overlap via getPieceSlideBounds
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
  }

  cancelPendingGen();
  stopTimer();
  activeHint = null;
  dragCtx = null;

  state = {
    seedNum: cp.seedNum,
    seedLabel: cp.seedLabel.replace(/^#/, ''),
    difficulty: cp.difficulty,
    puzzle,
    positions: cp.positions.slice(),
    selectedPiece: 0,
    solved: false,
    moveCount: cp.moveCount,
    startTime: Date.now(),
    elapsedBeforeLoad: cp.elapsedTime,
    history: [cp.positions.slice()],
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

function onPointerDown(e: PointerEvent): void {
  if (!state || state.solved || isAnyOverlayOpen() || loadingVeilEl.classList.contains('show')) return;
  if (e.pointerType === 'mouse' && e.button !== 0) return;

  const pieceEl = (e.target as Element | null)?.closest('.be-piece') as SVGGElement | null;
  if (!pieceEl || pieceEl.dataset.pieceId === undefined) return;
  const pieceIndex = parseInt(pieceEl.dataset.pieceId, 10);
  if (Number.isNaN(pieceIndex)) return;

  e.preventDefault();
  const rect = boardSvgEl.getBoundingClientRect();
  const vb = boardSvgEl.viewBox.baseVal;
  const unitPx = Math.min(rect.width / vb.width, rect.height / vb.height);
  if (unitPx <= 0) return;

  state.selectedPiece = pieceIndex;
  syncPiecesDom();

  const bounds = getPieceSlideBounds(state.puzzle, state.positions, pieceIndex);
  const { x, y } = pieceCoords(state.puzzle, state.positions[pieceIndex]);
  dragCtx = {
    pointerId: e.pointerId,
    pieceIndex,
    startClientX: e.clientX,
    startClientY: e.clientY,
    unitPx,
    bounds,
    baseX: x,
    baseY: y,
    axis: null,
    curDx: 0,
    curDy: 0,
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

  const rawDx = (e.clientX - dragCtx.startClientX) / dragCtx.unitPx;
  const rawDy = (e.clientY - dragCtx.startClientY) / dragCtx.unitPx;

  // Choose dominant axis cleanly; allow switching when back near origin
  if (Math.hypot(rawDx, rawDy) < 0.25) {
    dragCtx.axis = null;
  } else if (dragCtx.axis === null) {
    dragCtx.axis = Math.abs(rawDx) >= Math.abs(rawDy) ? 'x' : 'y';
  }

  let tx = 0;
  let ty = 0;
  if (dragCtx.axis === 'x') {
    tx = Math.max(dragCtx.bounds.minDx, Math.min(dragCtx.bounds.maxDx, rawDx));
  } else if (dragCtx.axis === 'y') {
    ty = Math.max(dragCtx.bounds.minDy, Math.min(dragCtx.bounds.maxDy, rawDy));
  }

  dragCtx.curDx = tx;
  dragCtx.curDy = ty;

  const g = piecesLayerEl.children[dragCtx.pieceIndex] as SVGGElement | undefined;
  if (g) {
    g.setAttribute('transform', `translate(${dragCtx.baseX + tx}, ${dragCtx.baseY + ty})`);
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

  const snapToward = (val: number): number => {
    if (Math.abs(val) < 0.35) return 0;
    return val > 0 ? Math.max(1, Math.round(val)) : Math.min(-1, Math.round(val));
  };

  let dx = 0;
  let dy = 0;
  if (ctx.axis === 'x') {
    dx = Math.max(ctx.bounds.minDx, Math.min(ctx.bounds.maxDx, snapToward(ctx.curDx)));
  } else if (ctx.axis === 'y') {
    dy = Math.max(ctx.bounds.minDy, Math.min(ctx.bounds.maxDy, snapToward(ctx.curDy)));
  }

  if ((dx !== 0 || dy !== 0) && commitMove(ctx.pieceIndex, dx, dy)) {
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
  const bounds = getPieceSlideBounds(state.puzzle, state.positions, state.selectedPiece);
  let dx = 0;
  let dy = 0;
  if (dirX > 0) dx = e.shiftKey ? bounds.maxDx : Math.min(1, bounds.maxDx);
  else if (dirX < 0) dx = e.shiftKey ? bounds.minDx : Math.max(-1, bounds.minDx);
  else if (dirY > 0) dy = e.shiftKey ? bounds.maxDy : Math.min(1, bounds.maxDy);
  else if (dirY < 0) dy = e.shiftKey ? bounds.minDy : Math.max(-1, bounds.minDy);

  if (dx !== 0 || dy !== 0) {
    commitMove(state.selectedPiece, dx, dy);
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
