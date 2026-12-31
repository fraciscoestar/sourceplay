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
  Orientation,
  PIECE_DEFS,
  PentominoHint,
  PentominoPuzzle,
  PieceId,
  Placement,
  canPlace,
  evaluateBoard,
  flipOrientationIndex,
  generatePentominoPuzzle,
  getAllowedOrientations,
  getLabelCellOffset,
  getPentominoHint,
  rotateOrientationIndex,
} from './core';
import { parseSeed, randomSeed } from './rng';

const CHECKPOINTS_KEY = 'sourceplay-pentomino-checkpoints-v1';
const MAX_HISTORY = 150;
const SVG_NS = 'http://www.w3.org/2000/svg';
const TOUCH_DRAG_OFFSET_Y = -48;
const DRAG_THRESHOLD_PX = 6;

interface Checkpoint {
  id: number;
  name: string;
  dateStr: string;
  seedNum: number;
  seedLabel: string;
  difficulty: DifficultyKey;
  placements: Placement[];
  elapsedTime: number;
}

interface GameState {
  seedNum: number;
  seedLabel: string;
  difficulty: DifficultyKey;
  puzzle: PentominoPuzzle;
  placements: Placement[];
  lockedIds: Set<PieceId>;
  orientations: Map<PieceId, number>;
  selectedPiece: PieceId | null;
  cursor: { r: number; c: number } | null;
  solved: boolean;
  startTime: number;
  elapsedBeforeLoad: number;
  history: Placement[][];
  historyIndex: number;
}

interface DragState {
  pieceId: PieceId;
  orientationIndex: number;
  fromBoard: boolean;
  originalPlacement: Placement | null;
  pointerId: number;
  pointerType: string;
  startX: number;
  startY: number;
  moved: boolean;
  ghostEl: HTMLDivElement | null;
  snapAnchor: { r: number; c: number; valid: boolean } | null;
}

let selectedDifficulty: DifficultyKey = 'medio';
let showLabels = true;
let state: GameState | null = null;
let activeHint: PentominoHint | null = null;
let timerInterval: number | null = null;
let pendingGenTimeout: number | null = null;
let confirmAction: (() => void) | null = null;
let cellEls: HTMLButtonElement[] = [];
let hoverAnchor: { r: number; c: number; valid: boolean } | null = null;
let dragState: DragState | null = null;
let lastTransposed = false;
let suppressBoardClickUntil = 0;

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
const placedBadgeEl = getEl<HTMLElement>('placedBadge');
const diffTagEl = getEl<HTMLElement>('diffTag');
const rotateBtnEl = getEl<HTMLButtonElement>('rotateBtn');
const flipBtnEl = getEl<HTMLButtonElement>('flipBtn');
const labelsBtnEl = getEl<HTMLButtonElement>('labelsBtn');
const boardEl = getEl<HTMLDivElement>('board');
const loadingVeilEl = getEl<HTMLDivElement>('loadingVeil');
const pieceTrayEl = getEl<HTMLDivElement>('pieceTray');
const undoBtnEl = getEl<HTMLButtonElement>('undoBtn');
const redoBtnEl = getEl<HTMLButtonElement>('redoBtn');
const createCpBtnEl = getEl<HTMLButtonElement>('createCheckpointBtn');
const loadCpBtnEl = getEl<HTMLButtonElement>('gameLoadCheckpointBtn');
const hintBtnEl = getEl<HTMLButtonElement>('hintBtn');
const helpBtnEl = getEl<HTMLButtonElement>('helpBtn');
const restartBtnEl = getEl<HTMLButtonElement>('restartGameBtn');
const exitBtnEl = getEl<HTMLButtonElement>('exitToMenuBtn');
const cellsLabelEl = getEl<HTMLElement>('cellsLabel');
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

function clonePlacements(list: ReadonlyArray<Placement>): Placement[] {
  return list.map((p) => ({
    pieceId: p.pieceId,
    orientationIndex: p.orientationIndex,
    r: p.r,
    c: p.c,
  }));
}

function isPlacementValid(v: unknown): v is Placement {
  if (typeof v !== 'object' || v === null) return false;
  const p = v as Placement;
  return (
    typeof p.pieceId === 'string' &&
    p.pieceId in PIECE_DEFS &&
    typeof p.orientationIndex === 'number' &&
    typeof p.r === 'number' &&
    typeof p.c === 'number'
  );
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
      typeof (item as Checkpoint).seedLabel === 'string' &&
      typeof (item as Checkpoint).difficulty === 'string' &&
      (item as Checkpoint).difficulty in DIFFICULTIES &&
      typeof (item as Checkpoint).elapsedTime === 'number' &&
      Array.isArray((item as Checkpoint).placements) &&
      (item as Checkpoint).placements.every(isPlacementValid)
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

function isTransposed(): boolean {
  return !!state && state.puzzle.rows === 6 && state.puzzle.cols === 10 && window.innerWidth < 520;
}

function getDispDims(puzzle: PentominoPuzzle, transposed: boolean): { rows: number; cols: number } {
  return transposed ? { rows: puzzle.cols, cols: puzzle.rows } : { rows: puzzle.rows, cols: puzzle.cols };
}

function toDisplayOri(ori: Orientation, transposed: boolean): { cells: Array<[number, number]>; height: number; width: number } {
  if (!transposed) {
    return {
      cells: ori.cells.map(([r, c]) => [r, c]),
      height: ori.height,
      width: ori.width,
    };
  }
  return {
    cells: ori.cells.map(([r, c]) => [c, r]),
    height: ori.width,
    width: ori.height,
  };
}

function toDisplayCoord(r: number, c: number, transposed: boolean): [number, number] {
  return transposed ? [c, r] : [r, c];
}

function toLogicalCoord(dr: number, dc: number, transposed: boolean): [number, number] {
  return transposed ? [dc, dr] : [dr, dc];
}

function getPlacedSet(excludePiece?: PieceId): Set<PieceId> {
  const s = new Set<PieceId>();
  if (!state) return s;
  for (const p of state.placements) {
    if (p.pieceId !== excludePiece) s.add(p.pieceId);
  }
  return s;
}

function getGridWithout(excludePiece?: PieceId): Array<PieceId | null> {
  if (!state) return [];
  const filtered = excludePiece
    ? state.placements.filter((p) => p.pieceId !== excludePiece)
    : state.placements;
  return evaluateBoard(state.puzzle, filtered).grid;
}

function firstUnplacedPiece(): PieceId | null {
  if (!state) return null;
  const placed = getPlacedSet();
  for (const pid of state.puzzle.pieces) {
    if (!placed.has(pid)) return pid;
  }
  return null;
}

function pushHistory(): void {
  if (!state) return;
  if (state.historyIndex < state.history.length - 1) {
    state.history = state.history.slice(0, state.historyIndex + 1);
  }
  state.history.push(clonePlacements(state.placements));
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
  state.placements = clonePlacements(state.history[state.historyIndex]);
  activeHint = null;
  hoverAnchor = null;
  if (state.selectedPiece && getPlacedSet().has(state.selectedPiece)) {
    state.selectedPiece = firstUnplacedPiece();
  }
  syncAll();
  updateHistoryButtons();
}

function redoMove(): void {
  if (!state || state.solved || state.historyIndex >= state.history.length - 1) return;
  state.historyIndex++;
  state.placements = clonePlacements(state.history[state.historyIndex]);
  activeHint = null;
  hoverAnchor = null;
  if (state.selectedPiece && getPlacedSet().has(state.selectedPiece)) {
    state.selectedPiece = firstUnplacedPiece();
  }
  syncAll();
  updateHistoryButtons();
}

function makePieceSvg(
  pieceId: PieceId,
  orientationIndex: number,
  allowFlip: boolean,
  transposed: boolean,
  cellPx?: number
): SVGSVGElement {
  const ori = getAllowedOrientations(pieceId, allowFlip)[orientationIndex] ?? getAllowedOrientations(pieceId, allowFlip)[0];
  const dOri = toDisplayOri(ori, transposed);
  const svg = document.createElementNS(SVG_NS, 'svg');
  const pad = 0.2;
  const vbW = dOri.width + pad * 2;
  const vbH = dOri.height + pad * 2;
  svg.setAttribute('viewBox', `0 0 ${vbW} ${vbH}`);
  svg.setAttribute('data-piece', pieceId);
  svg.setAttribute('aria-hidden', 'true');
  if (cellPx !== undefined) {
    svg.setAttribute('width', String(Math.round(vbW * cellPx)));
    svg.setAttribute('height', String(Math.round(vbH * cellPx)));
  }

  const occupied = new Set<string>();
  for (const [r, c] of dOri.cells) occupied.add(`${r},${c}`);

  // Draw merged base tiles first.
  for (const [r, c] of dOri.cells) {
    const rect = document.createElementNS(SVG_NS, 'rect');
    rect.setAttribute('x', String(c + pad - 0.015));
    rect.setAttribute('y', String(r + pad - 0.015));
    rect.setAttribute('width', '1.03');
    rect.setAttribute('height', '1.03');
    rect.setAttribute('fill', 'var(--pc-bg)');
    svg.appendChild(rect);
  }

  // Draw crisp outer perimeter strokes only (no heavy internal lines).
  const sw = cellPx !== undefined ? Math.max(0.06, 2.2 / cellPx) : 0.14;
  for (const [r, c] of dOri.cells) {
    const x0 = c + pad;
    const y0 = r + pad;
    const x1 = x0 + 1;
    const y1 = y0 + 1;
    const edges: Array<[number, number, number, number]> = [];
    if (!occupied.has(`${r - 1},${c}`)) edges.push([x0, y0, x1, y0]);
    if (!occupied.has(`${r + 1},${c}`)) edges.push([x0, y1, x1, y1]);
    if (!occupied.has(`${r},${c - 1}`)) edges.push([x0, y0, x0, y1]);
    if (!occupied.has(`${r},${c + 1}`)) edges.push([x1, y0, x1, y1]);
    for (const [ax, ay, bx, by] of edges) {
      const line = document.createElementNS(SVG_NS, 'line');
      line.setAttribute('x1', String(ax));
      line.setAttribute('y1', String(ay));
      line.setAttribute('x2', String(bx));
      line.setAttribute('y2', String(by));
      line.setAttribute('stroke', 'var(--pm-seam)');
      line.setAttribute('stroke-width', String(sw));
      line.setAttribute('stroke-linecap', 'square');
      svg.appendChild(line);
    }
  }
  return svg;
}

function updateToolbar(): void {
  if (!state) return;
  const hasFlip = state.puzzle.allowFlip;
  flipBtnEl.classList.toggle('hidden', !hasFlip);
  const canTransform = !state.solved && state.selectedPiece !== null && !getPlacedSet().has(state.selectedPiece);
  rotateBtnEl.disabled = !canTransform;
  flipBtnEl.disabled = !canTransform || !hasFlip;
  labelsBtnEl.classList.toggle('active', showLabels);
  labelsBtnEl.setAttribute('aria-pressed', String(showLabels));
  boardEl.classList.toggle('no-labels', !showLabels);
}

function buildBoardDom(): void {
  if (!state) return;
  const transposed = isTransposed();
  lastTransposed = transposed;
  const { rows: dRows, cols: dCols } = getDispDims(state.puzzle, transposed);

  boardEl.style.setProperty('--pm-cols', String(dCols));
  boardEl.style.setProperty('--pm-rows', String(dRows));
  boardEl.classList.toggle('tall', dRows > dCols);
  boardEl.classList.toggle('no-labels', !showLabels);
  boardEl.innerHTML = '';
  cellEls = [];

  for (let dr = 0; dr < dRows; dr++) {
    for (let dc = 0; dc < dCols; dc++) {
      const [lr, lc] = toLogicalCoord(dr, dc, transposed);
      const lIdx = lr * state.puzzle.cols + lc;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pm-cell';
      btn.dataset.dr = String(dr);
      btn.dataset.dc = String(dc);
      btn.dataset.lr = String(lr);
      btn.dataset.lc = String(lc);
      btn.setAttribute('role', 'gridcell');
      if (state.puzzle.blockers[lIdx] === 1) {
        btn.classList.add('blocker');
        btn.tabIndex = -1;
        btn.setAttribute('aria-label', 'Hueco bloqueado');
      } else {
        btn.setAttribute('aria-label', `Fila ${dr + 1}, columna ${dc + 1}`);
      }
      boardEl.appendChild(btn);
      cellEls.push(btn);
    }
  }
  syncAll();
}

function computeSnapAnchor(
  pieceId: PieceId,
  orientationIndex: number,
  clientX: number,
  clientY: number,
  excludePiece?: PieceId
): { r: number; c: number; valid: boolean } | null {
  if (!state) return null;
  const rect = boardEl.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return null;
  const transposed = lastTransposed;
  const { rows: dRows, cols: dCols } = getDispDims(state.puzzle, transposed);

  const cellW = rect.width / dCols;
  const cellH = rect.height / dRows;
  const floatDC = (clientX - rect.left) / cellW;
  const floatDR = (clientY - rect.top) / cellH;

  // Reject clearly outside the board (allow slight generous margin around rim).
  if (floatDC < -0.75 || floatDC > dCols + 0.75 || floatDR < -0.75 || floatDR > dRows + 0.75) {
    return null;
  }

  const ori = getAllowedOrientations(pieceId, state.puzzle.allowFlip)[orientationIndex];
  if (!ori) return null;
  const dOri = toDisplayOri(ori, transposed);

  let anchorDR = Math.round(floatDR - dOri.height / 2);
  let anchorDC = Math.round(floatDC - dOri.width / 2);
  anchorDR = Math.max(0, Math.min(dRows - dOri.height, anchorDR));
  anchorDC = Math.max(0, Math.min(dCols - dOri.width, anchorDC));

  const [lr, lc] = toLogicalCoord(anchorDR, anchorDC, transposed);
  const grid = getGridWithout(excludePiece);
  const valid = canPlace(state.puzzle, grid, { pieceId, orientationIndex, r: lr, c: lc });
  return { r: lr, c: lc, valid };
}

function computeCenteredAnchorAtCell(
  pieceId: PieceId,
  orientationIndex: number,
  dr: number,
  dc: number
): { r: number; c: number; valid: boolean } | null {
  if (!state) return null;
  const transposed = lastTransposed;
  const { rows: dRows, cols: dCols } = getDispDims(state.puzzle, transposed);
  const ori = getAllowedOrientations(pieceId, state.puzzle.allowFlip)[orientationIndex];
  if (!ori) return null;
  const dOri = toDisplayOri(ori, transposed);
  let anchorDR = Math.round(dr - (dOri.height - 1) / 2);
  let anchorDC = Math.round(dc - (dOri.width - 1) / 2);
  anchorDR = Math.max(0, Math.min(dRows - dOri.height, anchorDR));
  anchorDC = Math.max(0, Math.min(dCols - dOri.width, anchorDC));
  const [lr, lc] = toLogicalCoord(anchorDR, anchorDC, transposed);
  const grid = getGridWithout();
  const valid = canPlace(state.puzzle, grid, { pieceId, orientationIndex, r: lr, c: lc });
  return { r: lr, c: lc, valid };
}

function syncBoard(): void {
  if (!state) return;
  const transposed = lastTransposed;
  const { rows: dRows, cols: dCols } = getDispDims(state.puzzle, transposed);
  const p = state.puzzle;
  const ev = evaluateBoard(p, state.placements);

  // Map each placed piece to its centroid-closest label cell (logical index).
  const labelCells = new Map<number, PieceId>();
  for (const pl of state.placements) {
    const ori = getAllowedOrientations(pl.pieceId, p.allowFlip)[pl.orientationIndex];
    if (!ori) continue;
    const [offR, offC] = getLabelCellOffset(ori.cells);
    const lIdx = (pl.r + offR) * p.cols + (pl.c + offC);
    labelCells.set(lIdx, pl.pieceId);
  }

  // Active ghost overlay (from drag, desktop hover, or hint).
  const ghostMap = new Map<number, 'ok' | 'bad' | 'hint'>();
  let ghostPieceId: PieceId | null = null;

  if (dragState && dragState.moved && dragState.snapAnchor) {
    ghostPieceId = dragState.pieceId;
    const ori = getAllowedOrientations(dragState.pieceId, p.allowFlip)[dragState.orientationIndex];
    if (ori) {
      const kind = dragState.snapAnchor.valid ? 'ok' : 'bad';
      for (const [or, oc] of ori.cells) {
        const rr = dragState.snapAnchor.r + or;
        const cc = dragState.snapAnchor.c + oc;
        if (rr >= 0 && rr < p.rows && cc >= 0 && cc < p.cols) {
          ghostMap.set(rr * p.cols + cc, kind);
        }
      }
    }
  } else if (!dragState && hoverAnchor && state.selectedPiece && !getPlacedSet().has(state.selectedPiece)) {
    ghostPieceId = state.selectedPiece;
    const oi = state.orientations.get(state.selectedPiece) ?? 0;
    const ori = getAllowedOrientations(state.selectedPiece, p.allowFlip)[oi];
    if (ori) {
      const kind = hoverAnchor.valid ? 'ok' : 'bad';
      for (const [or, oc] of ori.cells) {
        const rr = hoverAnchor.r + or;
        const cc = hoverAnchor.c + oc;
        if (rr >= 0 && rr < p.rows && cc >= 0 && cc < p.cols) {
          ghostMap.set(rr * p.cols + cc, kind);
        }
      }
    }
  }

  let hintPieceId: PieceId | null = null;
  const hintSet = new Set<number>();
  if (activeHint && activeHint.type === 'place') {
    const hpl = activeHint.placement;
    hintPieceId = hpl.pieceId;
    const ori = getAllowedOrientations(hpl.pieceId, p.allowFlip)[hpl.orientationIndex];
    if (ori) {
      for (const [or, oc] of ori.cells) {
        const rr = hpl.r + or;
        const cc = hpl.c + oc;
        if (rr >= 0 && rr < p.rows && cc >= 0 && cc < p.cols) {
          hintSet.add(rr * p.cols + cc);
        }
      }
    }
  }

  // Helper to get piece ID occupying display coordinates (for seamless outer seams).
  const dispPieceAt = (dr: number, dc: number): PieceId | null => {
    if (dr < 0 || dr >= dRows || dc < 0 || dc >= dCols) return null;
    const [lr, lc] = toLogicalCoord(dr, dc, transposed);
    return ev.grid[lr * p.cols + lc];
  };

  for (let i = 0; i < cellEls.length; i++) {
    const el = cellEls[i];
    const dr = Number(el.dataset.dr);
    const dc = Number(el.dataset.dc);
    const lr = Number(el.dataset.lr);
    const lc = Number(el.dataset.lc);
    const lIdx = lr * p.cols + lc;

    if (p.blockers[lIdx] === 1) continue;

    const pid = ev.grid[lIdx];
    const isLocked = pid !== null && state.lockedIds.has(pid);

    el.classList.toggle('filled', pid !== null);
    el.classList.toggle('locked', isLocked);
    if (pid !== null) {
      el.setAttribute('data-piece', pid);
      const seamW = '1.5px';
      el.style.setProperty('--bt', dispPieceAt(dr - 1, dc) !== pid ? seamW : '0px');
      el.style.setProperty('--br', dispPieceAt(dr, dc + 1) !== pid ? seamW : '0px');
      el.style.setProperty('--bb', dispPieceAt(dr + 1, dc) !== pid ? seamW : '0px');
      el.style.setProperty('--bl', dispPieceAt(dr, dc - 1) !== pid ? seamW : '0px');
    } else {
      el.removeAttribute('data-piece');
      el.style.removeProperty('--bt');
      el.style.removeProperty('--br');
      el.style.removeProperty('--bb');
      el.style.removeProperty('--bl');
    }

    // Update label + lock pin only when changed.
    const wantLabel = labelCells.get(lIdx) ?? null;
    const wantKey = wantLabel ? `${wantLabel}:${isLocked ? 1 : 0}` : '';
    if (el.dataset.labelKey !== wantKey) {
      el.innerHTML = '';
      if (wantLabel) {
        const span = document.createElement('span');
        span.className = 'pm-piece-label';
        span.textContent = PIECE_DEFS[wantLabel].label;
        el.appendChild(span);
        if (isLocked) {
          const pin = document.createElement('span');
          pin.className = 'pm-lock-pin';
          pin.setAttribute('aria-hidden', 'true');
          el.appendChild(pin);
        }
      }
      el.dataset.labelKey = wantKey;
    }

    // Cursor
    const isCursor = state.cursor !== null && state.cursor.r === lr && state.cursor.c === lc;
    el.classList.toggle('cursor', isCursor);

    // Ghosts & hints
    const g = ghostMap.get(lIdx);
    el.classList.toggle('ghost-ok', g === 'ok');
    el.classList.toggle('ghost-bad', g === 'bad');
    if (g === 'ok' && ghostPieceId) {
      el.style.setProperty('--ghost-bg', `var(--pm-p-${ghostPieceId}-bg)`);
    } else {
      el.style.removeProperty('--ghost-bg');
    }

    const isHint = hintSet.has(lIdx) && g === undefined;
    el.classList.toggle('hint-ghost', isHint);
    if (isHint && hintPieceId) {
      el.style.setProperty('--hint-bg', `var(--pm-p-${hintPieceId}-bg)`);
    } else {
      el.style.removeProperty('--hint-bg');
    }
  }

  placedBadgeEl.textContent = `Piezas: ${ev.placedCount}/${ev.totalPieces}`;
  cellsLabelEl.textContent = `Celdas: ${ev.coveredCount}/${ev.playableCount}`;

  if (ev.solved && !state.solved) {
    state.solved = true;
    stopTimer();
    hoverAnchor = null;
    const secs = getElapsedSeconds();
    timerEl.textContent = formatTime(secs);
    winStatsEl.textContent = `${DIFFICULTIES[state.difficulty].label} · ${state.puzzle.variantLabel} · ${formatTime(secs)}`;
    updateHistoryButtons();
    updateToolbar();
    window.setTimeout(() => {
      if (state && state.solved) winOverlayEl.classList.add('show');
    }, 240);
  }
}

function syncTray(): void {
  if (!state) return;
  const p = state.puzzle;
  const placed = getPlacedSet();
  const transposed = lastTransposed;
  const trayCols = p.pieces.length <= 5 ? 5 : p.pieces.length === 8 ? 4 : 6;
  pieceTrayEl.style.setProperty('--pm-tray-cols', String(trayCols));
  pieceTrayEl.innerHTML = '';

  for (const pid of p.pieces) {
    const isPlaced = placed.has(pid);
    const isLocked = state.lockedIds.has(pid);
    const isSelected = state.selectedPiece === pid && !isPlaced;
    const oi = state.orientations.get(pid) ?? 0;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pm-tray-item';
    btn.dataset.piece = pid;
    btn.setAttribute('role', 'option');
    btn.setAttribute('aria-selected', String(isSelected));
    btn.setAttribute(
      'aria-label',
      `Pieza ${PIECE_DEFS[pid].label}${isLocked ? ' (fijada)' : isPlaced ? ' (colocada)' : isSelected ? ' (seleccionada)' : ''}`
    );
    if (isSelected) btn.classList.add('selected');
    if (isPlaced) btn.classList.add('placed');
    if (isLocked) btn.classList.add('locked');

    const badge = document.createElement('span');
    badge.className = 'pm-tray-badge';
    badge.textContent = PIECE_DEFS[pid].label;
    btn.appendChild(badge);

    btn.appendChild(makePieceSvg(pid, oi, p.allowFlip, transposed));

    if (isLocked) {
      const lock = document.createElement('span');
      lock.className = 'pm-tray-lock';
      lock.setAttribute('aria-hidden', 'true');
      btn.appendChild(lock);
    }

    pieceTrayEl.appendChild(btn);
  }
}

function syncAll(): void {
  updateToolbar();
  syncBoard();
  syncTray();
}

function rotateSelected(clockwise: boolean = true): void {
  if (!state || state.solved || !state.selectedPiece) return;
  if (getPlacedSet().has(state.selectedPiece)) return;
  const pid = state.selectedPiece;
  const cur = state.orientations.get(pid) ?? 0;
  // In transposed portrait mode, visual clockwise = logical counter-clockwise.
  const logicalCW = lastTransposed ? !clockwise : clockwise;
  const next = rotateOrientationIndex(pid, cur, state.puzzle.allowFlip, logicalCW);
  state.orientations.set(pid, next);
  if (hoverAnchor && state.cursor) {
    hoverAnchor = computeCenteredAnchorAtCell(pid, next, ...toDisplayCoord(state.cursor.r, state.cursor.c, lastTransposed));
  }
  syncAll();
}

function flipSelected(): void {
  if (!state || state.solved || !state.puzzle.allowFlip || !state.selectedPiece) return;
  if (getPlacedSet().has(state.selectedPiece)) return;
  const pid = state.selectedPiece;
  const cur = state.orientations.get(pid) ?? 0;
  const axis = lastTransposed ? 'vertical' : 'horizontal';
  const next = flipOrientationIndex(pid, cur, state.puzzle.allowFlip, axis);
  state.orientations.set(pid, next);
  if (hoverAnchor && state.cursor) {
    hoverAnchor = computeCenteredAnchorAtCell(pid, next, ...toDisplayCoord(state.cursor.r, state.cursor.c, lastTransposed));
  }
  syncAll();
}

function toggleLabels(): void {
  showLabels = !showLabels;
  updateToolbar();
}

function placePiece(pieceId: PieceId, orientationIndex: number, r: number, c: number): boolean {
  if (!state || state.solved) return false;
  if (state.lockedIds.has(pieceId)) return false;
  const grid = getGridWithout(pieceId);
  const pl: Placement = { pieceId, orientationIndex, r, c };
  if (!canPlace(state.puzzle, grid, pl)) return false;

  state.placements = state.placements.filter((x) => x.pieceId !== pieceId);
  state.placements.push(pl);
  state.orientations.set(pieceId, orientationIndex);
  activeHint = null;
  hoverAnchor = null;
  state.selectedPiece = firstUnplacedPiece();
  pushHistory();
  syncAll();
  return true;
}

function removePieceToTray(pieceId: PieceId, selectIt: boolean = true): boolean {
  if (!state || state.solved || state.lockedIds.has(pieceId)) return false;
  const existing = state.placements.find((x) => x.pieceId === pieceId);
  if (!existing) return false;
  state.placements = state.placements.filter((x) => x.pieceId !== pieceId);
  state.orientations.set(pieceId, existing.orientationIndex);
  if (selectIt) state.selectedPiece = pieceId;
  activeHint = null;
  hoverAnchor = null;
  pushHistory();
  syncAll();
  return true;
}

function triggerHint(): void {
  if (!state || state.solved) return;
  const hint = getPentominoHint(state.puzzle, state.placements);
  if (!hint) {
    showToast('No hay pistas pendientes.');
    return;
  }
  if (hint.type === 'dead-end') {
    activeHint = null;
    syncBoard();
    showToast(hint.message);
    return;
  }
  activeHint = hint;
  state.selectedPiece = hint.placement.pieceId;
  state.orientations.set(hint.placement.pieceId, hint.placement.orientationIndex);
  syncAll();
  showToast(hint.message);
}

// --- Drag & Pointer Handling ---

function cleanupDrag(): void {
  if (dragState && dragState.ghostEl) {
    dragState.ghostEl.remove();
  }
  dragState = null;
}

function updateDragGhostPosition(clientX: number, clientY: number): void {
  if (!dragState || !dragState.ghostEl) return;
  const yOffset = dragState.pointerType === 'touch' ? TOUCH_DRAG_OFFSET_Y : 0;
  dragState.ghostEl.style.left = `${clientX}px`;
  dragState.ghostEl.style.top = `${clientY + yOffset}px`;
}

function beginPointerDrag(
  e: PointerEvent,
  pieceId: PieceId,
  orientationIndex: number,
  fromBoard: boolean,
  originalPlacement: Placement | null
): void {
  if (!state || state.solved || state.lockedIds.has(pieceId)) return;
  if (e.button !== 0 && e.pointerType === 'mouse') return;
  cleanupDrag();

  dragState = {
    pieceId,
    orientationIndex,
    fromBoard,
    originalPlacement,
    pointerId: e.pointerId,
    pointerType: e.pointerType,
    startX: e.clientX,
    startY: e.clientY,
    moved: false,
    ghostEl: null,
    snapAnchor: null,
  };
  hoverAnchor = null;

  const onMove = (ev: PointerEvent): void => {
    if (!dragState || ev.pointerId !== dragState.pointerId || !state) return;
    const dx = ev.clientX - dragState.startX;
    const dy = ev.clientY - dragState.startY;
    if (!dragState.moved) {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
      dragState.moved = true;
      // Lift piece visually from board while dragging.
      if (dragState.fromBoard) {
        state.placements = state.placements.filter((x) => x.pieceId !== dragState!.pieceId);
      }
      state.selectedPiece = dragState.pieceId;
      state.orientations.set(dragState.pieceId, dragState.orientationIndex);

      const rect = boardEl.getBoundingClientRect();
      const { cols: dCols } = getDispDims(state.puzzle, lastTransposed);
      const cellPx = Math.max(24, Math.min(48, rect.width > 0 ? rect.width / dCols : 36));
      const ghost = document.createElement('div');
      ghost.className = 'pm-drag-ghost';
      ghost.appendChild(makePieceSvg(dragState.pieceId, dragState.orientationIndex, state.puzzle.allowFlip, lastTransposed, cellPx));
      document.body.appendChild(ghost);
      dragState.ghostEl = ghost;
      syncTray();
      updateToolbar();
    }

    ev.preventDefault();
    const yOffset = dragState.pointerType === 'touch' ? TOUCH_DRAG_OFFSET_Y : 0;
    updateDragGhostPosition(ev.clientX, ev.clientY);
    dragState.snapAnchor = computeSnapAnchor(
      dragState.pieceId,
      dragState.orientationIndex,
      ev.clientX,
      ev.clientY + yOffset,
      dragState.pieceId
    );
    syncBoard();
  };

  const finishDrag = (ev: PointerEvent, cancelled: boolean): void => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);

    if (!dragState || ev.pointerId !== dragState.pointerId || !state) {
      cleanupDrag();
      return;
    }

    const d = dragState;
    cleanupDrag();

    if (cancelled) {
      if (d.moved && d.fromBoard && d.originalPlacement) {
        state.placements.push(d.originalPlacement);
      }
      syncAll();
      return;
    }

    if (!d.moved) {
      // Short tap handling.
      if (d.fromBoard) {
        suppressBoardClickUntil = performance.now() + 80;
        removePieceToTray(d.pieceId, true);
      } else {
        const placed = getPlacedSet();
        if (placed.has(d.pieceId)) {
          removePieceToTray(d.pieceId, true);
        } else if (state.selectedPiece === d.pieceId) {
          // Tapping / double-tapping an already-selected tray piece rotates it 90° CW.
          rotateSelected(true);
        } else {
          state.selectedPiece = d.pieceId;
          syncAll();
        }
      }
      return;
    }

    // Completed drag.
    if (d.fromBoard && ev.target instanceof Node && boardEl.contains(ev.target)) {
      suppressBoardClickUntil = performance.now() + 80;
    }
    const snap = d.snapAnchor;
    if (snap && snap.valid) {
      const changed =
        !d.originalPlacement ||
        d.originalPlacement.r !== snap.r ||
        d.originalPlacement.c !== snap.c ||
        d.originalPlacement.orientationIndex !== d.orientationIndex;
      state.placements = state.placements.filter((x) => x.pieceId !== d.pieceId);
      state.placements.push({
        pieceId: d.pieceId,
        orientationIndex: d.orientationIndex,
        r: snap.r,
        c: snap.c,
      });
      state.orientations.set(d.pieceId, d.orientationIndex);
      activeHint = null;
      state.selectedPiece = firstUnplacedPiece();
      if (changed) pushHistory();
      syncAll();
    } else if (snap === null) {
      // Released outside the board -> return piece to tray.
      if (d.fromBoard) {
        state.selectedPiece = d.pieceId;
        activeHint = null;
        pushHistory();
      }
      syncAll();
    } else {
      // Released over blocked/occupied board cells.
      if (d.fromBoard && d.originalPlacement) {
        state.placements.push(d.originalPlacement);
      }
      showToast('No cabe ahí.');
      syncAll();
    }
  };

  const onUp = (ev: PointerEvent): void => finishDrag(ev, false);
  const onCancel = (ev: PointerEvent): void => finishDrag(ev, true);

  window.addEventListener('pointermove', onMove, { passive: false });
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onCancel);
}

// --- Menus, Modals & Checkpoints ---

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
  cleanupDrag();
  stopTimer();
  clearCheckpoints();
  closeAllModals();
  activeHint = null;
  hoverAnchor = null;

  const trimmed = rawSeed.trim();
  const seedNum = trimmed ? parseSeed(trimmed) : randomSeed();
  const seedLabel = trimmed || String(seedNum);
  const cfg = DIFFICULTIES[diff];

  startMenuEl.classList.add('hidden');
  gameAreaEl.classList.remove('hidden');
  seedLabelEl.textContent = seedLabel;
  diffTagEl.textContent = cfg.label.toUpperCase();
  loadingVeilEl.classList.add('show');

  pendingGenTimeout = window.setTimeout(() => {
    pendingGenTimeout = null;
    const puzzle = generatePentominoPuzzle(seedNum, diff);
    const lockedIds = new Set<PieceId>(puzzle.lockedPieces.map((lp) => lp.pieceId));
    const initialPlacements = clonePlacements(puzzle.lockedPieces);
    const orientations = new Map<PieceId, number>();
    for (const pid of puzzle.pieces) {
      orientations.set(pid, 0);
    }
    for (const lp of puzzle.lockedPieces) {
      orientations.set(lp.pieceId, lp.orientationIndex);
    }

    state = {
      seedNum,
      seedLabel,
      difficulty: diff,
      puzzle,
      placements: initialPlacements,
      lockedIds,
      orientations,
      selectedPiece: puzzle.pieces.find((pid) => !lockedIds.has(pid)) ?? null,
      cursor: null,
      solved: false,
      startTime: Date.now(),
      elapsedBeforeLoad: 0,
      history: [clonePlacements(initialPlacements)],
      historyIndex: 0,
    };
    diffTagEl.textContent = `${cfg.label.toUpperCase()} · ${puzzle.rows}×${puzzle.cols}`;
    loadingVeilEl.classList.remove('show');
    buildBoardDom();
    updateHistoryButtons();
    startTimer();
  }, 20);
}

function restartCurrentGame(): void {
  if (!state) return;
  cleanupDrag();
  activeHint = null;
  hoverAnchor = null;
  const initial = clonePlacements(state.puzzle.lockedPieces);
  state.placements = initial;
  state.solved = false;
  state.cursor = null;
  state.elapsedBeforeLoad = 0;
  for (const pid of state.puzzle.pieces) {
    if (!state.lockedIds.has(pid)) state.orientations.set(pid, 0);
  }
  state.selectedPiece = state.puzzle.pieces.find((pid) => !state!.lockedIds.has(pid)) ?? null;
  state.history = [clonePlacements(initial)];
  state.historyIndex = 0;
  closeAllModals();
  syncAll();
  updateHistoryButtons();
  startTimer();
}

function exitToMenu(): void {
  if (pendingGenTimeout !== null) {
    clearTimeout(pendingGenTimeout);
    pendingGenTimeout = null;
  }
  cleanupDrag();
  stopTimer();
  clearCheckpoints();
  activeHint = null;
  hoverAnchor = null;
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
    metaEl.textContent = `${DIFFICULTIES[cp.difficulty].label} · ${cp.placements.length} piezas · ${formatTime(cp.elapsedTime)}`;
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
      state.placements = clonePlacements(cp.placements);
      for (const pl of state.placements) {
        state.orientations.set(pl.pieceId, pl.orientationIndex);
      }
      state.selectedPiece = firstUnplacedPiece();
      state.elapsedBeforeLoad = cp.elapsedTime;
      state.solved = false;
      activeHint = null;
      hoverAnchor = null;
      state.history = [clonePlacements(state.placements)];
      state.historyIndex = 0;
      loadCpOverlayEl.classList.remove('show');
      syncAll();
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
  createHeader({ showBackButton: true, title: 'Mosaico de Pentominós' });
  renderDiffMenu();
  updateCheckpointButtons();

  rotateBtnEl.addEventListener('click', () => rotateSelected(true));
  flipBtnEl.addEventListener('click', flipSelected);
  labelsBtnEl.addEventListener('click', toggleLabels);

  startGameBtnEl.addEventListener('click', () => startNewGame(selectedDifficulty, menuSeedInputEl.value));
  menuSeedInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') startNewGame(selectedDifficulty, menuSeedInputEl.value);
  });
  menuHelpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpCloseBtnEl.addEventListener('click', () => helpModalEl.classList.remove('show'));

  // Piece tray pointer events (tap-select / tap-rotate / drag-to-board).
  pieceTrayEl.addEventListener('pointerdown', (e) => {
    if (!state || state.solved) return;
    const item = (e.target as HTMLElement).closest('.pm-tray-item') as HTMLButtonElement | null;
    if (!item || !item.dataset.piece) return;
    const pid = item.dataset.piece as PieceId;
    if (state.lockedIds.has(pid)) {
      showToast('Esta pieza está fijada como inicio.');
      return;
    }
    const existing = state.placements.find((x) => x.pieceId === pid) ?? null;
    const oi = existing ? existing.orientationIndex : (state.orientations.get(pid) ?? 0);
    beginPointerDrag(e, pid, oi, false, existing ? { ...existing } : null);
  });

  // Board pointerdown on placed non-locked pieces for drag/pickup.
  boardEl.addEventListener('pointerdown', (e) => {
    if (!state || state.solved) return;
    const cell = (e.target as HTMLElement).closest('.pm-cell') as HTMLButtonElement | null;
    if (!cell || cell.dataset.lr === undefined || cell.dataset.lc === undefined) return;
    const lr = Number(cell.dataset.lr);
    const lc = Number(cell.dataset.lc);
    const ev = evaluateBoard(state.puzzle, state.placements);
    const pid = ev.grid[lr * state.puzzle.cols + lc];
    if (pid && !state.lockedIds.has(pid)) {
      const existing = state.placements.find((x) => x.pieceId === pid);
      if (existing) {
        beginPointerDrag(e, pid, existing.orientationIndex, true, { ...existing });
      }
    }
  });

  // Desktop hover snap preview.
  boardEl.addEventListener('pointermove', (e) => {
    if (dragState || e.pointerType !== 'mouse' || !state || state.solved) return;
    if (!state.selectedPiece || getPlacedSet().has(state.selectedPiece)) {
      if (hoverAnchor) {
        hoverAnchor = null;
        syncBoard();
      }
      return;
    }
    const oi = state.orientations.get(state.selectedPiece) ?? 0;
    const next = computeSnapAnchor(state.selectedPiece, oi, e.clientX, e.clientY);
    if (
      next?.r !== hoverAnchor?.r ||
      next?.c !== hoverAnchor?.c ||
      next?.valid !== hoverAnchor?.valid
    ) {
      hoverAnchor = next;
      syncBoard();
    }
  });

  boardEl.addEventListener('pointerleave', () => {
    if (hoverAnchor) {
      hoverAnchor = null;
      syncBoard();
    }
  });

  // Tap empty board cell to place selected piece.
  boardEl.addEventListener('click', (e) => {
    if (performance.now() < suppressBoardClickUntil) {
      suppressBoardClickUntil = 0;
      return;
    }
    if (!state || state.solved) return;
    const cell = (e.target as HTMLElement).closest('.pm-cell') as HTMLButtonElement | null;
    if (!cell || cell.dataset.dr === undefined || cell.dataset.dc === undefined) return;
    if (cell.classList.contains('blocker')) return;
    const dr = Number(cell.dataset.dr);
    const dc = Number(cell.dataset.dc);
    const lr = Number(cell.dataset.lr);
    const lc = Number(cell.dataset.lc);

    const ev = evaluateBoard(state.puzzle, state.placements);
    const occupying = ev.grid[lr * state.puzzle.cols + lc];
    if (occupying !== null) {
      if (state.lockedIds.has(occupying)) showToast('Esta pieza está fijada como inicio.');
      return;
    }

    if (!state.selectedPiece || getPlacedSet().has(state.selectedPiece)) {
      showToast('Selecciona una pieza de la bandeja.');
      return;
    }
    const pid = state.selectedPiece;
    const oi = state.orientations.get(pid) ?? 0;
    const snap = computeCenteredAnchorAtCell(pid, oi, dr, dc);
    if (snap && snap.valid) {
      placePiece(pid, oi, snap.r, snap.c);
    } else {
      showToast('No cabe ahí. Prueba a rotarla o voltearla.');
    }
  });

  window.addEventListener('resize', () => {
    if (state && lastTransposed !== isTransposed()) {
      cleanupDrag();
      hoverAnchor = null;
      buildBoardDom();
    }
  });

  undoBtnEl.addEventListener('click', undoMove);
  redoBtnEl.addEventListener('click', redoMove);
  hintBtnEl.addEventListener('click', triggerHint);
  restartBtnEl.addEventListener('click', () =>
    showConfirmModal('Reiniciar partida', 'Se retirarán todas las piezas colocadas.', restartCurrentGame)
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
      placements: clonePlacements(state.placements),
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
    if (e.key === 'Escape') {
      cleanupDrag();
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
    if (lower === 'r') {
      e.preventDefault();
      rotateSelected(true);
      return;
    }
    if (lower === 'f') {
      e.preventDefault();
      flipSelected();
      return;
    }

    const transposed = lastTransposed;
    const { rows: dRows, cols: dCols } = getDispDims(state.puzzle, transposed);
    let ddr = 0;
    let ddc = 0;
    if (e.key === 'ArrowUp') ddr = -1;
    else if (e.key === 'ArrowDown') ddr = 1;
    else if (e.key === 'ArrowLeft') ddc = -1;
    else if (e.key === 'ArrowRight') ddc = 1;
    if (ddr !== 0 || ddc !== 0) {
      e.preventDefault();
      let [curDR, curDC] = state.cursor
        ? toDisplayCoord(state.cursor.r, state.cursor.c, transposed)
        : [0, 0];
      if (!state.cursor) {
        curDR = 0;
        curDC = 0;
      } else {
        curDR = (curDR + ddr + dRows) % dRows;
        curDC = (curDC + ddc + dCols) % dCols;
      }
      const [lr, lc] = toLogicalCoord(curDR, curDC, transposed);
      state.cursor = { r: lr, c: lc };
      if (state.selectedPiece && !getPlacedSet().has(state.selectedPiece)) {
        const oi = state.orientations.get(state.selectedPiece) ?? 0;
        hoverAnchor = computeCenteredAnchorAtCell(state.selectedPiece, oi, curDR, curDC);
      }
      syncBoard();
      return;
    }

    if ((e.key === ' ' || e.key === 'Enter') && state.cursor !== null) {
      e.preventDefault();
      if (state.selectedPiece && !getPlacedSet().has(state.selectedPiece)) {
        const [dr, dc] = toDisplayCoord(state.cursor.r, state.cursor.c, transposed);
        const oi = state.orientations.get(state.selectedPiece) ?? 0;
        const snap = computeCenteredAnchorAtCell(state.selectedPiece, oi, dr, dc);
        if (snap && snap.valid) {
          placePiece(state.selectedPiece, oi, snap.r, snap.c);
        } else {
          showToast('No cabe ahí.');
        }
      } else {
        const ev = evaluateBoard(state.puzzle, state.placements);
        const pid = ev.grid[state.cursor.r * state.puzzle.cols + state.cursor.c];
        if (pid && !state.lockedIds.has(pid)) {
          removePieceToTray(pid, true);
        }
      }
      return;
    }

    if ((e.key === 'Backspace' || e.key === 'Delete') && state.cursor !== null) {
      e.preventDefault();
      const ev = evaluateBoard(state.puzzle, state.placements);
      const pid = ev.grid[state.cursor.r * state.puzzle.cols + state.cursor.c];
      if (pid && !state.lockedIds.has(pid)) {
        removePieceToTray(pid, true);
      }
    }
  });
}

document.addEventListener('DOMContentLoaded', init);
