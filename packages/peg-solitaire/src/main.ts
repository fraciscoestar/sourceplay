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
  BitBoard,
  DIFFICULTIES,
  DIFF_ORDER,
  DifficultyKey,
  PegHint,
  PegMove,
  PegPuzzle,
  applyMove,
  cloneState,
  evaluatePegBoard,
  generatePegPuzzle,
  getLegalMovesFrom,
  getPegHint,
  hasPeg,
  isMoveLegal,
} from './core';
import { parseSeed, randomSeed } from './rng';

const CHECKPOINTS_KEY = 'sourceplay-peg-solitaire-checkpoints-v1';
const MAX_HISTORY = 120;

interface Checkpoint {
  id: number;
  name: string;
  dateStr: string;
  seedNum: number;
  seedLabel: string;
  difficulty: DifficultyKey;
  board: BitBoard;
  jumps: number;
  elapsedTime: number;
}

interface HistoryEntry {
  board: BitBoard;
  jumps: number;
}

interface GameState {
  seedNum: number;
  seedLabel: string;
  difficulty: DifficultyKey;
  puzzle: PegPuzzle;
  board: BitBoard;
  jumps: number;
  selectedHole: number | null;
  cursorHole: number | null;
  solved: boolean;
  startTime: number;
  elapsedBeforeLoad: number;
  history: HistoryEntry[];
  historyIndex: number;
}

interface DragContext {
  pointerId: number;
  fromHole: number;
  startX: number;
  startY: number;
  moved: boolean;
  pegSize: number;
  cloneEl: HTMLDivElement | null;
  hoverDestHole: number | null;
  wasAlreadySelected: boolean;
}

let selectedDifficulty: DifficultyKey = 'medio';
let state: GameState | null = null;
let activeHint: PegHint | null = null;
let dragCtx: DragContext | null = null;
let timerInterval: number | null = null;
let pendingGenTimeout: number | null = null;
let winTimeout: number | null = null;
let confirmAction: (() => void) | null = null;
let holeEls: HTMLButtonElement[] = [];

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
const pegsBadgeEl = getEl<HTMLElement>('pegsBadge');
const diffTagEl = getEl<HTMLElement>('diffTag');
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
const statusLabelEl = getEl<HTMLElement>('statusLabel');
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
const winModalTitleEl = getEl<HTMLElement>('winModalTitle');
const winStatsEl = getEl<HTMLElement>('winStats');
const winDetailEl = getEl<HTMLElement>('winDetail');
const winRestartBtnEl = getEl<HTMLButtonElement>('winRestartBtn');
const winReplayBtnEl = getEl<HTMLButtonElement>('winReplayBtn');
const winHomeBtnEl = getEl<HTMLButtonElement>('winHomeBtn');

const showToast = createToast(toastEl, 2500);

function isBitBoard(v: unknown): v is BitBoard {
  return (
    typeof v === 'object' &&
    v !== null &&
    typeof (v as BitBoard).lo === 'number' &&
    typeof (v as BitBoard).hi === 'number'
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
      typeof (item as Checkpoint).seedNum === 'number' &&
      typeof (item as Checkpoint).difficulty === 'string' &&
      (item as Checkpoint).difficulty in DIFFICULTIES &&
      typeof (item as Checkpoint).jumps === 'number' &&
      isBitBoard((item as Checkpoint).board),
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

function clearWinTimeout(): void {
  if (winTimeout !== null) {
    clearTimeout(winTimeout);
    winTimeout = null;
  }
}

function pushHistory(): void {
  if (!state) return;
  if (state.historyIndex < state.history.length - 1) {
    state.history = state.history.slice(0, state.historyIndex + 1);
  }
  state.history.push({ board: cloneState(state.board), jumps: state.jumps });
  if (state.history.length > MAX_HISTORY) state.history.shift();
  else state.historyIndex++;
  updateHistoryButtons();
}

function updateHistoryButtons(): void {
  undoBtnEl.disabled = !state || state.solved || state.historyIndex <= 0;
  redoBtnEl.disabled = !state || state.solved || state.historyIndex >= state.history.length - 1;
}

function undoMove(): void {
  if (!state || state.historyIndex <= 0) return;
  clearWinTimeout();
  const wasSolved = state.solved;
  state.historyIndex--;
  const entry = state.history[state.historyIndex];
  state.board = cloneState(entry.board);
  state.jumps = entry.jumps;
  state.solved = false;
  state.selectedHole = null;
  activeHint = null;
  if (wasSolved) {
    winOverlayEl.classList.remove('show');
    startTimer();
  }
  syncBoard();
  updateHistoryButtons();
}

function redoMove(): void {
  if (!state || state.solved || state.historyIndex >= state.history.length - 1) return;
  state.historyIndex++;
  const entry = state.history[state.historyIndex];
  state.board = cloneState(entry.board);
  state.jumps = entry.jumps;
  state.selectedHole = null;
  activeHint = null;
  syncBoard();
  updateHistoryButtons();
}

function buildBoardDom(): void {
  if (!state) return;
  const geom = state.puzzle.geometry;
  const n = geom.gridSize;
  boardEl.style.setProperty('--ps-size', String(n));
  boardEl.innerHTML = '';
  holeEls = new Array<HTMLButtonElement>(geom.holeCount);

  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const holeId = geom.rcToId[r * n + c];
      if (holeId === -1) {
        const spacer = document.createElement('div');
        spacer.className = 'ps-spacer';
        spacer.setAttribute('aria-hidden', 'true');
        boardEl.appendChild(spacer);
        continue;
      }

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ps-hole';
      btn.dataset.hole = String(holeId);
      btn.setAttribute('role', 'gridcell');
      btn.setAttribute('aria-label', `Fila ${r + 1}, columna ${c + 1}`);

      const peg = document.createElement('span');
      peg.className = 'ps-peg';
      peg.setAttribute('aria-hidden', 'true');
      btn.appendChild(peg);

      boardEl.appendChild(btn);
      holeEls[holeId] = btn;
    }
  }
  syncBoard();
}

function syncBoard(): void {
  if (!state) return;
  const { puzzle, board, selectedHole, cursorHole } = state;
  const geom = puzzle.geometry;
  const ev = evaluatePegBoard(puzzle, board);

  const validDestSet = new Set<number>();
  if (!state.solved && selectedHole !== null && hasPeg(board, selectedHole)) {
    const fromMoves = getLegalMovesFrom(geom, board, selectedHole);
    for (const mv of fromMoves) validDestSet.add(mv.to);
  }

  const hintMove = activeHint && activeHint.kind === 'move' ? activeHint.move ?? null : null;

  for (let i = 0; i < geom.holeCount; i++) {
    const el = holeEls[i];
    if (!el) continue;
    const occupied = hasPeg(board, i);
    const isTarget = i === puzzle.targetHole;
    const isSelected = selectedHole === i && occupied;
    const isDest = validDestSet.has(i);
    const isDragOrigin = dragCtx !== null && dragCtx.moved && dragCtx.fromHole === i;
    const isDragOver = dragCtx !== null && dragCtx.hoverDestHole === i && isDest;

    el.classList.toggle('occupied', occupied);
    el.classList.toggle('empty', !occupied);
    el.classList.toggle('target', isTarget);
    el.classList.toggle('selected', isSelected);
    el.classList.toggle('dest', isDest);
    el.classList.toggle('drag-over', isDragOver);
    el.classList.toggle('cursor', cursorHole === i);
    el.classList.toggle('hint-from', hintMove !== null && hintMove.from === i);
    el.classList.toggle('hint-mid', hintMove !== null && hintMove.mid === i);
    el.classList.toggle('hint-to', hintMove !== null && hintMove.to === i);

    const pegEl = el.firstElementChild as HTMLElement | null;
    if (pegEl) {
      pegEl.style.display = occupied ? 'block' : 'none';
      pegEl.classList.toggle('dragging-origin', isDragOrigin);
    }

    const coord = geom.holes[i];
    const parts = [`Fila ${coord.r + 1}, columna ${coord.c + 1}`];
    if (isTarget) parts.push('meta');
    if (occupied) parts.push('con ficha');
    else parts.push('vacío');
    if (isDest) parts.push('destino válido');
    el.setAttribute('aria-label', parts.join(', '));
  }

  pegsBadgeEl.textContent = `Fichas: ${ev.pegCount}`;
  pegsBadgeEl.classList.toggle('dead-end', ev.deadEnd);

  if (ev.deadEnd) {
    statusLabelEl.textContent = 'Sin saltos — deshaz';
    statusLabelEl.classList.add('dead-end');
  } else {
    statusLabelEl.textContent = `Saltos: ${state.jumps}`;
    statusLabelEl.classList.remove('dead-end');
  }

  if (ev.solved && !state.solved) {
    state.solved = true;
    state.selectedHole = null;
    stopTimer();
    const secs = getElapsedSeconds();
    timerEl.textContent = formatTime(secs);
    updateHistoryButtons();

    if (ev.inTarget) {
      winModalTitleEl.textContent = '¡Victoria Perfecta!';
      winDetailEl.textContent = 'La última ficha cayó justo en el agujero meta.';
    } else {
      winModalTitleEl.textContent = '¡Una sola ficha!';
      winDetailEl.textContent = '¡Completado! Intenta terminar en el agujero meta con el anillo verde azulado.';
    }
    winStatsEl.textContent = `${DIFFICULTIES[state.difficulty].label} · ${puzzle.variantLabel} · ${formatTime(secs)} · ${state.jumps} saltos`;

    clearWinTimeout();
    winTimeout = window.setTimeout(() => {
      winTimeout = null;
      if (state && state.solved) winOverlayEl.classList.add('show');
    }, 260);
  }
}

function animateJump(move: PegMove): void {
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const fromEl = holeEls[move.from];
  const midEl = holeEls[move.mid];
  const toEl = holeEls[move.to];
  if (!fromEl || !midEl || !toEl) return;

  const rFrom = fromEl.getBoundingClientRect();
  const rMid = midEl.getBoundingClientRect();
  const rTo = toEl.getBoundingClientRect();
  const size = Math.max(18, rFrom.width * 0.78);
  const offset = (rFrom.width - size) / 2;

  // Captured peg pop-fade
  const cap = document.createElement('div');
  cap.className = 'ps-anim-capture';
  cap.style.width = `${size}px`;
  cap.style.height = `${size}px`;
  cap.style.left = `${rMid.left + offset}px`;
  cap.style.top = `${rMid.top + offset}px`;
  document.body.appendChild(cap);
  cap.animate(
    [
      { transform: 'scale(1)', opacity: 0.9 },
      { transform: 'scale(0.25)', opacity: 0 },
    ],
    { duration: 170, easing: 'ease-out', fill: 'forwards' },
  ).onfinish = () => cap.remove();

  // Jumping peg arc
  const ghost = document.createElement('div');
  ghost.className = 'ps-anim-peg';
  ghost.style.width = `${size}px`;
  ghost.style.height = `${size}px`;
  ghost.style.left = `${rFrom.left + offset}px`;
  ghost.style.top = `${rFrom.top + offset}px`;
  document.body.appendChild(ghost);

  const dx = rTo.left - rFrom.left;
  const dy = rTo.top - rFrom.top;
  const anim = ghost.animate(
    [
      { transform: 'translate3d(0, 0, 0) scale(1)' },
      { transform: `translate3d(${dx * 0.5}px, ${dy * 0.5 - 12}px, 0) scale(1.16)` },
      { transform: `translate3d(${dx}px, ${dy}px, 0) scale(1)` },
    ],
    { duration: 175, easing: 'cubic-bezier(0.22, 0.8, 0.3, 1)', fill: 'forwards' },
  );
  anim.onfinish = () => ghost.remove();
}

function executeJump(move: PegMove, withAnimation: boolean): boolean {
  if (!state || state.solved) return false;
  if (!isMoveLegal(state.puzzle.geometry, state.board, move)) return false;

  if (withAnimation) animateJump(move);
  state.board = applyMove(state.board, move);
  state.jumps += 1;
  state.selectedHole = null;
  state.cursorHole = move.to;
  activeHint = null;
  pushHistory();
  syncBoard();

  const ev = evaluatePegBoard(state.puzzle, state.board);
  if (ev.deadEnd) {
    showToast('Sin saltos legales — usa Deshacer para retroceder.');
  }
  return true;
}

function findLegalMove(fromHole: number, toHole: number): PegMove | null {
  if (!state) return null;
  const list = getLegalMovesFrom(state.puzzle.geometry, state.board, fromHole);
  return list.find((m) => m.to === toHole) ?? null;
}

function findClosestLegalDest(fromHole: number, clientX: number, clientY: number): number | null {
  if (!state) return null;
  const moves = getLegalMovesFrom(state.puzzle.geometry, state.board, fromHole);
  let bestHole: number | null = null;
  let bestDist = Infinity;
  for (const mv of moves) {
    const el = holeEls[mv.to];
    if (!el) continue;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dist = Math.hypot(clientX - cx, clientY - cy);
    const threshold = rect.width * 0.72;
    if (dist <= threshold && dist < bestDist) {
      bestDist = dist;
      bestHole = mv.to;
    }
  }
  return bestHole;
}

function cleanupDrag(): void {
  if (dragCtx && dragCtx.cloneEl) {
    dragCtx.cloneEl.remove();
  }
  dragCtx = null;
}

function handleBoardPointerDown(e: PointerEvent): void {
  if (!state || state.solved) return;
  if (e.pointerType === 'mouse' && e.button !== 0) return;

  const holeEl = (e.target as HTMLElement).closest('.ps-hole') as HTMLButtonElement | null;
  if (!holeEl || holeEl.dataset.hole === undefined) {
    if (state.selectedHole !== null) {
      state.selectedHole = null;
      syncBoard();
    }
    return;
  }

  const holeId = Number(holeEl.dataset.hole);
  state.cursorHole = holeId;

  // Clicking/tapping a legal destination jumps the currently selected peg immediately
  if (state.selectedHole !== null && !hasPeg(state.board, holeId)) {
    const mv = findLegalMove(state.selectedHole, holeId);
    if (mv) {
      e.preventDefault();
      executeJump(mv, true);
      return;
    }
    state.selectedHole = null;
    syncBoard();
    return;
  }

  if (!hasPeg(state.board, holeId)) {
    if (state.selectedHole !== null) {
      state.selectedHole = null;
      syncBoard();
    }
    return;
  }

  e.preventDefault();
  const rect = holeEl.getBoundingClientRect();
  const wasAlreadySelected = state.selectedHole === holeId;
  state.selectedHole = holeId;
  cleanupDrag();
  dragCtx = {
    pointerId: e.pointerId,
    fromHole: holeId,
    startX: e.clientX,
    startY: e.clientY,
    moved: false,
    pegSize: Math.max(20, rect.width * 0.8),
    cloneEl: null,
    hoverDestHole: null,
    wasAlreadySelected,
  };
  try {
    boardEl.setPointerCapture(e.pointerId);
  } catch {
    // Some headless/synthetic events ignore capture
  }
  syncBoard();
}

function handleBoardPointerMove(e: PointerEvent): void {
  if (!dragCtx || e.pointerId !== dragCtx.pointerId || !state || state.solved) return;

  const dist = Math.hypot(e.clientX - dragCtx.startX, e.clientY - dragCtx.startY);
  if (!dragCtx.moved && dist > 6) {
    dragCtx.moved = true;
    const clone = document.createElement('div');
    clone.className = 'ps-drag-peg';
    clone.style.width = `${dragCtx.pegSize}px`;
    clone.style.height = `${dragCtx.pegSize}px`;
    document.body.appendChild(clone);
    dragCtx.cloneEl = clone;
  }

  if (dragCtx.moved && dragCtx.cloneEl) {
    const half = dragCtx.pegSize / 2;
    dragCtx.cloneEl.style.transform = `translate3d(${e.clientX - half}px, ${e.clientY - half}px, 0)`;
    const dest = findClosestLegalDest(dragCtx.fromHole, e.clientX, e.clientY);
    if (dest !== dragCtx.hoverDestHole) {
      dragCtx.hoverDestHole = dest;
      syncBoard();
    } else {
      const originPeg = holeEls[dragCtx.fromHole]?.firstElementChild as HTMLElement | null;
      if (originPeg && !originPeg.classList.contains('dragging-origin')) {
        originPeg.classList.add('dragging-origin');
      }
    }
  }
}

function handleBoardPointerUp(e: PointerEvent): void {
  if (!dragCtx || e.pointerId !== dragCtx.pointerId) return;
  const ctx = dragCtx;
  cleanupDrag();
  try {
    if (boardEl.hasPointerCapture(e.pointerId)) boardEl.releasePointerCapture(e.pointerId);
  } catch {
    // Ignore release errors
  }

  if (!state || state.solved) return;

  if (ctx.moved) {
    const dest = findClosestLegalDest(ctx.fromHole, e.clientX, e.clientY);
    if (dest !== null) {
      const mv = findLegalMove(ctx.fromHole, dest);
      if (mv) {
        executeJump(mv, false);
        return;
      }
    }
    syncBoard();
    return;
  }

  // Short tap on an already-selected peg toggles selection off
  if (ctx.wasAlreadySelected) {
    state.selectedHole = null;
    syncBoard();
  }
}

function handleBoardPointerCancel(e: PointerEvent): void {
  if (!dragCtx || e.pointerId !== dragCtx.pointerId) return;
  cleanupDrag();
  syncBoard();
}

function triggerHint(): void {
  if (!state || state.solved) return;
  const hint = getPegHint(state.puzzle, state.board);
  activeHint = hint.kind === 'move' ? hint : null;
  if (hint.kind === 'move' && hint.move) {
    state.selectedHole = null;
  }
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
  if (pendingGenTimeout !== null) {
    clearTimeout(pendingGenTimeout);
    pendingGenTimeout = null;
  }
  clearWinTimeout();
  cleanupDrag();
  stopTimer();
  clearCheckpoints();
  closeAllModals();
  activeHint = null;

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
    const puzzle = generatePegPuzzle(seedNum, diff);
    const startBoard = cloneState(puzzle.initialState);
    state = {
      seedNum,
      seedLabel,
      difficulty: diff,
      puzzle,
      board: startBoard,
      jumps: 0,
      selectedHole: null,
      cursorHole: null,
      solved: false,
      startTime: Date.now(),
      elapsedBeforeLoad: 0,
      history: [{ board: cloneState(startBoard), jumps: 0 }],
      historyIndex: 0,
    };
    diffTagEl.textContent = `${cfg.label.toUpperCase()} · ${puzzle.variantLabel}`;
    loadingVeilEl.classList.remove('show');
    buildBoardDom();
    updateHistoryButtons();
    startTimer();
  }, 20);
}

function restartCurrentGame(): void {
  if (!state) return;
  clearWinTimeout();
  cleanupDrag();
  activeHint = null;
  const startBoard = cloneState(state.puzzle.initialState);
  state.board = startBoard;
  state.jumps = 0;
  state.selectedHole = null;
  state.solved = false;
  state.elapsedBeforeLoad = 0;
  state.history = [{ board: cloneState(startBoard), jumps: 0 }];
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
  clearWinTimeout();
  cleanupDrag();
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
    metaEl.textContent = `${DIFFICULTIES[cp.difficulty].label} · ${cp.jumps} saltos · ${formatTime(cp.elapsedTime)}`;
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
      clearWinTimeout();
      cleanupDrag();
      state.board = cloneState(cp.board);
      state.jumps = cp.jumps;
      state.selectedHole = null;
      state.elapsedBeforeLoad = cp.elapsedTime;
      state.solved = false;
      activeHint = null;
      state.history = [{ board: cloneState(state.board), jumps: state.jumps }];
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

function handleKeyboardMove(dr: number, dc: number): void {
  if (!state) return;
  const geom = state.puzzle.geometry;
  const n = geom.gridSize;
  const curId = state.cursorHole ?? state.selectedHole ?? state.puzzle.targetHole;
  let { r, c } = geom.holes[curId];
  for (let step = 0; step < n; step++) {
    r = (r + dr + n) % n;
    c = (c + dc + n) % n;
    const nextId = geom.rcToId[r * n + c];
    if (nextId !== -1) {
      state.cursorHole = nextId;
      syncBoard();
      return;
    }
  }
}

function handleKeyboardActivate(): void {
  if (!state || state.solved) return;
  if (state.cursorHole === null) {
    state.cursorHole = state.puzzle.targetHole;
    syncBoard();
    return;
  }
  const holeId = state.cursorHole;
  if (state.selectedHole !== null && !hasPeg(state.board, holeId)) {
    const mv = findLegalMove(state.selectedHole, holeId);
    if (mv) {
      executeJump(mv, true);
      return;
    }
  }
  if (hasPeg(state.board, holeId)) {
    state.selectedHole = state.selectedHole === holeId ? null : holeId;
    syncBoard();
  } else {
    state.selectedHole = null;
    syncBoard();
  }
}

function init(): void {
  createHeader({ showBackButton: true, title: 'Solitario de Fichas' });
  renderDiffMenu();
  updateCheckpointButtons();

  startGameBtnEl.addEventListener('click', () =>
    startNewGame(selectedDifficulty, menuSeedInputEl.value),
  );
  menuSeedInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') startNewGame(selectedDifficulty, menuSeedInputEl.value);
  });
  menuHelpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpCloseBtnEl.addEventListener('click', () => helpModalEl.classList.remove('show'));

  boardEl.addEventListener('pointerdown', handleBoardPointerDown);
  boardEl.addEventListener('pointermove', handleBoardPointerMove);
  boardEl.addEventListener('pointerup', handleBoardPointerUp);
  boardEl.addEventListener('pointercancel', handleBoardPointerCancel);

  undoBtnEl.addEventListener('click', undoMove);
  redoBtnEl.addEventListener('click', redoMove);
  hintBtnEl.addEventListener('click', triggerHint);
  restartBtnEl.addEventListener('click', () =>
    showConfirmModal(
      'Reiniciar partida',
      'Se volverán a colocar todas las fichas iniciales.',
      restartCurrentGame,
    ),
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
      board: cloneState(state.board),
      jumps: state.jumps,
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
    startNewGame(state ? state.difficulty : selectedDifficulty, ''),
  );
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

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      handleKeyboardMove(-1, 0);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      handleKeyboardMove(1, 0);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      handleKeyboardMove(0, -1);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      handleKeyboardMove(0, 1);
    } else if (e.key === 'Enter' || e.key === ' ') {
      // Allow focused toolbar buttons to receive Enter/Space naturally
      if (t && t.tagName === 'BUTTON' && !t.classList.contains('ps-hole')) return;
      e.preventDefault();
      handleKeyboardActivate();
    }
  });
}

document.addEventListener('DOMContentLoaded', init);
