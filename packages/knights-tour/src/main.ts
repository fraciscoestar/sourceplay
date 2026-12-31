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
  KnightsTourHint,
  KnightsTourPuzzle,
  checkMove,
  evaluateKnightsTour,
  generateKnightsTourPuzzle,
  getKnightsTourHint,
  verifyPath,
} from './core';
import { parseSeed, randomSeed } from './rng';

const CHECKPOINTS_KEY = 'sourceplay-knights-tour-checkpoints-v1';
const MAX_HISTORY = 200;
const SVG_NS = 'http://www.w3.org/2000/svg';

interface Checkpoint {
  id: number;
  name: string;
  dateStr: string;
  seedNum: number;
  seedLabel: string;
  difficulty: DifficultyKey;
  closedTour: boolean;
  path: number[];
  elapsedTime: number;
}

interface GameState {
  seedNum: number;
  seedLabel: string;
  difficulty: DifficultyKey;
  closedTour: boolean;
  puzzle: KnightsTourPuzzle;
  path: number[];
  cursor: number | null;
  solved: boolean;
  startTime: number;
  elapsedBeforeLoad: number;
  history: number[][];
  historyIndex: number;
}

let selectedDifficulty: DifficultyKey = 'medio';
let selectedClosed = false;
let showLegalMoves = true;
let state: GameState | null = null;
let activeHint: KnightsTourHint | null = null;
let rejectedCell: number | null = null;
let rejectTimeout: number | null = null;
let timerInterval: number | null = null;
let pendingGenTimeout: number | null = null;
let confirmAction: (() => void) | null = null;
let bgCellEls: HTMLDivElement[] = [];
let cellEls: HTMLButtonElement[] = [];

function getEl<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

const startMenuEl = getEl<HTMLDivElement>('startMenu');
const gameAreaEl = getEl<HTMLDivElement>('gameArea');
const menuDiffGridEl = getEl<HTMLDivElement>('menuDiffGrid');
const menuClosedWrapEl = getEl<HTMLDivElement>('menuClosedWrap');
const menuClosedToggleEl = getEl<HTMLInputElement>('menuClosedToggle');
const menuSeedInputEl = getEl<HTMLInputElement>('menuSeedInput');
const startGameBtnEl = getEl<HTMLButtonElement>('startGameBtn');
const menuHelpBtnEl = getEl<HTMLButtonElement>('menuHelpBtn');
const seedLabelEl = getEl<HTMLElement>('seedLabel');
const visitedBadgeEl = getEl<HTMLElement>('visitedBadge');
const diffTagEl = getEl<HTMLElement>('diffTag');
const toggleMovesBtnEl = getEl<HTMLButtonElement>('toggleMovesBtn');
const boardBgEl = getEl<HTMLDivElement>('boardBg');
const trailSvgEl = document.getElementById('trailSvg') as unknown as SVGSVGElement;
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
const milestoneLabelEl = getEl<HTMLElement>('milestoneLabel');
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
const winSubEl = getEl<HTMLElement>('winSub');
const winRestartBtnEl = getEl<HTMLButtonElement>('winRestartBtn');
const winReplayBtnEl = getEl<HTMLButtonElement>('winReplayBtn');
const winHomeBtnEl = getEl<HTMLButtonElement>('winHomeBtn');

const showToast = createToast(toastEl, 2600);

function makeKnightElement(stepNum: number): HTMLSpanElement {
  const wrap = document.createElement('span');
  wrap.className = 'kt-knight-wrap';

  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 45 45');
  svg.setAttribute('class', 'kt-knight-svg');
  svg.setAttribute('aria-hidden', 'true');

  // Classic chess knight silhouette (based on standard Staunton proportions)
  const body = document.createElementNS(SVG_NS, 'path');
  body.setAttribute(
    'd',
    'M 22,10 C 32.5,11 38.5,18 38,39 L 15,39 C 15,30 25,32.5 23,18'
  );
  body.setAttribute('fill', 'var(--kt-knight-fill)');
  body.setAttribute('stroke', 'var(--kt-knight-fill)');
  body.setAttribute('stroke-width', '1.5');
  body.setAttribute('stroke-linejoin', 'round');
  svg.appendChild(body);

  const head = document.createElementNS(SVG_NS, 'path');
  head.setAttribute(
    'd',
    'M 24,18 C 24.38,20.91 18.45,25.37 16,27 C 13,29 13.18,31.34 11,31 C 9.96,30.06 12.41,27.96 11,28 C 10,28 11.19,29.23 10,30 C 9,30 5.997,31 6,26 C 6,24 12,14 12,14 C 12,14 13.89,12.1 14,10.5 C 13.27,9.506 13.5,8.5 13.5,7.5 C 14.5,6.5 16.5,10 16.5,10 L 18.5,10 C 18.5,10 19.28,8.008 21,7 C 22,7 22,10 22,10'
  );
  head.setAttribute('fill', 'var(--kt-knight-fill)');
  head.setAttribute('stroke', 'var(--kt-knight-fill)');
  head.setAttribute('stroke-width', '1.5');
  head.setAttribute('stroke-linecap', 'round');
  head.setAttribute('stroke-linejoin', 'round');
  svg.appendChild(head);

  const base = document.createElementNS(SVG_NS, 'rect');
  base.setAttribute('x', '13');
  base.setAttribute('y', '37');
  base.setAttribute('width', '27');
  base.setAttribute('height', '4');
  base.setAttribute('rx', '1.6');
  base.setAttribute('fill', 'var(--kt-knight-fill)');
  svg.appendChild(base);

  // Nostril detail
  const nostril = document.createElementNS(SVG_NS, 'path');
  nostril.setAttribute('d', 'M 9.2,25.4 C 8.7,26.1 8.6,26.7 9,27.1');
  nostril.setAttribute('fill', 'none');
  nostril.setAttribute('stroke', 'var(--kt-knight-detail)');
  nostril.setAttribute('stroke-width', '1.6');
  nostril.setAttribute('stroke-linecap', 'round');
  svg.appendChild(nostril);

  // Eye detail
  const eye = document.createElementNS(SVG_NS, 'circle');
  eye.setAttribute('cx', '15.2');
  eye.setAttribute('cy', '15.5');
  eye.setAttribute('r', '1.35');
  eye.setAttribute('fill', 'var(--kt-knight-detail)');
  svg.appendChild(eye);

  // Subtle mane highlight arc
  const mane = document.createElementNS(SVG_NS, 'path');
  mane.setAttribute('d', 'M 24.5,11.8 C 31.8,14 35.4,21.4 35.5,33.5');
  mane.setAttribute('fill', 'none');
  mane.setAttribute('stroke', 'var(--kt-knight-detail)');
  mane.setAttribute('stroke-width', '1.3');
  mane.setAttribute('stroke-linecap', 'round');
  mane.setAttribute('opacity', '0.55');
  svg.appendChild(mane);

  wrap.appendChild(svg);

  const badge = document.createElement('span');
  badge.className = 'kt-knight-step';
  badge.textContent = String(stepNum);
  wrap.appendChild(badge);

  return wrap;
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
      typeof (item as Checkpoint).difficulty === 'string' &&
      (item as Checkpoint).difficulty in DIFFICULTIES &&
      typeof (item as Checkpoint).closedTour === 'boolean' &&
      typeof (item as Checkpoint).elapsedTime === 'number' &&
      Array.isArray((item as Checkpoint).path) &&
      (item as Checkpoint).path.every((n) => typeof n === 'number' && Number.isInteger(n)),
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

function setShowLegalMoves(on: boolean): void {
  showLegalMoves = on;
  toggleMovesBtnEl.classList.toggle('active', on);
  toggleMovesBtnEl.setAttribute('aria-pressed', String(on));
  if (state) syncBoard();
}

function pushHistory(): void {
  if (!state) return;
  if (state.historyIndex < state.history.length - 1) {
    state.history = state.history.slice(0, state.historyIndex + 1);
  }
  state.history.push(state.path.slice());
  if (state.history.length > MAX_HISTORY) {
    state.history.shift();
  } else {
    state.historyIndex++;
  }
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
  state.cursor = state.path[state.path.length - 1];
  activeHint = null;
  syncBoard();
  updateHistoryButtons();
}

function redoMove(): void {
  if (!state || state.solved || state.historyIndex >= state.history.length - 1) return;
  state.historyIndex++;
  state.path = state.history[state.historyIndex].slice();
  state.cursor = state.path[state.path.length - 1];
  activeHint = null;
  syncBoard();
  updateHistoryButtons();
}

function flashReject(idx: number): void {
  if (rejectTimeout !== null) {
    clearTimeout(rejectTimeout);
    rejectTimeout = null;
  }
  rejectedCell = idx;
  if (bgCellEls[idx]) {
    bgCellEls[idx].classList.remove('rejected');
    // Force reflow so rapid repeated taps re-trigger the animation
    void bgCellEls[idx].offsetWidth;
    bgCellEls[idx].classList.add('rejected');
  }
  rejectTimeout = window.setTimeout(() => {
    rejectTimeout = null;
    if (rejectedCell !== null && bgCellEls[rejectedCell]) {
      bgCellEls[rejectedCell].classList.remove('rejected');
    }
    rejectedCell = null;
  }, 300);
}

function buildBoardDom(): void {
  if (!state) return;
  const { size: n, blocked } = state.puzzle;
  boardBgEl.style.setProperty('--kt-size', String(n));
  boardEl.style.setProperty('--kt-size', String(n));
  trailSvgEl.setAttribute('viewBox', `0 0 ${n} ${n}`);
  boardBgEl.innerHTML = '';
  boardEl.innerHTML = '';
  bgCellEls = [];
  cellEls = [];

  for (let i = 0; i < n * n; i++) {
    const r = Math.floor(i / n);
    const c = i % n;

    const bg = document.createElement('div');
    bg.className = `kt-bg-cell ${(r + c) % 2 === 0 ? 'sq-light' : 'sq-dark'}`;
    if (blocked[i]) bg.classList.add('blocked');
    boardBgEl.appendChild(bg);
    bgCellEls.push(bg);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'kt-cell';
    btn.dataset.idx = String(i);
    btn.setAttribute('role', 'gridcell');
    if (blocked[i]) {
      btn.classList.add('blocked');
      btn.tabIndex = -1;
      const x = document.createElement('span');
      x.className = 'kt-blocked-x';
      x.textContent = '×';
      btn.appendChild(x);
      btn.setAttribute('aria-label', `Fila ${r + 1}, columna ${c + 1}, bloqueada`);
    } else {
      btn.setAttribute('aria-label', `Fila ${r + 1}, columna ${c + 1}`);
    }
    boardEl.appendChild(btn);
    cellEls.push(btn);
  }
  syncBoard();
}

function renderTrailSvg(puzzle: KnightsTourPuzzle, path: number[], solved: boolean): void {
  const n = puzzle.size;
  trailSvgEl.innerHTML = '';
  if (path.length >= 2) {
    const pts = path
      .map((cell) => `${(cell % n) + 0.5},${Math.floor(cell / n) + 0.5}`)
      .join(' ');
    const poly = document.createElementNS(SVG_NS, 'polyline');
    poly.setAttribute('class', 'kt-trail-line');
    poly.setAttribute('points', pts);
    trailSvgEl.appendChild(poly);
  }
  if (solved && puzzle.closedTour && path.length === puzzle.targetLength) {
    const last = path[path.length - 1];
    const first = path[0];
    const line = document.createElementNS(SVG_NS, 'line');
    line.setAttribute('class', 'kt-trail-close');
    line.setAttribute('x1', String((last % n) + 0.5));
    line.setAttribute('y1', String(Math.floor(last / n) + 0.5));
    line.setAttribute('x2', String((first % n) + 0.5));
    line.setAttribute('y2', String(Math.floor(first / n) + 0.5));
    trailSvgEl.appendChild(line);
  }
}

function syncBoard(): void {
  if (!state) return;
  const { puzzle, path } = state;
  const n = puzzle.size;
  const total = n * n;
  const ev = evaluateKnightsTour(puzzle, path);

  const stepByCell = new Int32Array(total);
  for (let i = 0; i < path.length; i++) {
    stepByCell[path[i]] = i + 1;
  }
  const currentCell = path.length > 0 ? path[path.length - 1] : -1;
  const legalSet = new Set(ev.legalMoves);
  const reservedSet = new Set(ev.reservedMoves);
  const closingSet = new Set(ev.closingMoves);
  const highlightClosing = puzzle.closedTour && path.length >= puzzle.targetLength - 6;

  renderTrailSvg(puzzle, path, ev.solved);

  for (let i = 0; i < total; i++) {
    const bg = bgCellEls[i];
    const btn = cellEls[i];
    if (puzzle.blocked[i]) continue;

    const r = Math.floor(i / n);
    const c = i % n;
    const step = stepByCell[i];
    const isCurrent = i === currentCell;
    const isVisited = step > 0;
    const mStep = puzzle.milestoneStepByCell[i];
    const isLegal = showLegalMoves && !ev.solved && legalSet.has(i);
    const isReserved = showLegalMoves && !ev.solved && reservedSet.has(i);
    const isNextMs = ev.nextMilestoneStep !== null && mStep === ev.nextMilestoneStep;
    const isClosingHint = highlightClosing && !isVisited && closingSet.has(i);
    const isHintMove = activeHint !== null && activeHint.kind === 'move' && activeHint.targetCell === i;
    const isHintRewind = activeHint !== null && activeHint.kind === 'backtrack' && activeHint.targetCell === i;

    bg.classList.toggle('visited', isVisited && !isCurrent);
    bg.classList.toggle('current', isCurrent);
    bg.classList.toggle('cursor', state.cursor === i);
    bg.classList.toggle('closing-target', isClosingHint && !isHintMove);
    bg.classList.toggle('hinted', isHintMove);
    bg.classList.toggle('hinted-rewind', isHintRewind);

    btn.classList.toggle('visited', isVisited);
    btn.classList.toggle('current', isCurrent);
    btn.classList.toggle('legal', isLegal);

    const renderKey = `${isCurrent ? 'K' : isVisited ? 'V' : 'E'}|${step}|${mStep}|${isNextMs ? 1 : 0}|${isLegal ? 1 : 0}|${isReserved ? 1 : 0}|${puzzle.closedTour && step === 1 ? 1 : 0}`;
    if (btn.dataset.rk !== renderKey) {
      btn.dataset.rk = renderKey;
      btn.innerHTML = '';
      if (isCurrent) {
        btn.appendChild(makeKnightElement(step));
      } else if (isVisited) {
        const stamp = document.createElement('span');
        stamp.className = 'kt-stamp';
        if (step === 1) {
          stamp.classList.add('is-start');
          if (puzzle.closedTour) stamp.classList.add('is-closed-anchor');
        } else if (mStep === step) {
          stamp.classList.add('is-milestone-done');
        }
        stamp.textContent = String(step);
        btn.appendChild(stamp);
      } else if (mStep > 0) {
        const ring = document.createElement('span');
        ring.className = 'kt-milestone-ring';
        if (isNextMs) ring.classList.add('is-next');
        if (isLegal) ring.classList.add('is-legal-dot');
        ring.textContent = String(mStep);
        btn.appendChild(ring);
      } else if (isLegal) {
        const dot = document.createElement('span');
        dot.className = 'kt-legal-dot';
        btn.appendChild(dot);
      } else if (isReserved) {
        const dot = document.createElement('span');
        dot.className = 'kt-reserved-dot';
        btn.appendChild(dot);
      }
    }

    // Accessible label
    if (isCurrent) {
      btn.setAttribute('aria-label', `Fila ${r + 1}, columna ${c + 1}, caballo en paso ${step}`);
    } else if (isVisited) {
      btn.setAttribute('aria-label', `Fila ${r + 1}, columna ${c + 1}, paso ${step} (tocar para retroceder)`);
    } else if (mStep > 0) {
      btn.setAttribute('aria-label', `Fila ${r + 1}, columna ${c + 1}, hito paso ${mStep}`);
    } else if (isLegal) {
      btn.setAttribute('aria-label', `Fila ${r + 1}, columna ${c + 1}, salto legal`);
    } else {
      btn.setAttribute('aria-label', `Fila ${r + 1}, columna ${c + 1}`);
    }
  }

  visitedBadgeEl.textContent = `${ev.visitedCount} / ${ev.targetLength}`;

  const intermediateCount = puzzle.milestoneList.length - 1;
  if (intermediateCount <= 0) {
    milestoneLabelEl.textContent = puzzle.closedTour ? 'Modo cerrado' : 'Sin hitos intermedios';
  } else if (ev.nextMilestoneStep !== null) {
    milestoneLabelEl.textContent = `Siguiente hito: paso ${ev.nextMilestoneStep}`;
  } else if (puzzle.closedTour && !ev.solved) {
    milestoneLabelEl.textContent = 'Cierra volviendo junto al 1';
  } else {
    milestoneLabelEl.textContent = 'Todos los hitos alcanzados';
  }

  if (ev.solved && !state.solved) {
    state.solved = true;
    stopTimer();
    const secs = getElapsedSeconds();
    timerEl.textContent = formatTime(secs);
    winModalTitleEl.textContent = puzzle.closedTour ? '¡Recorrido Cerrado!' : '¡Recorrido Completo!';
    winStatsEl.textContent = `${DIFFICULTIES[state.difficulty].label} · ${formatTime(secs)} · ${ev.targetLength} casillas${puzzle.closedTour ? ' (cerrado)' : ''}`;
    winSubEl.textContent = puzzle.closedTour
      ? 'Has visitado todo el tablero y regresado a un salto de la casilla 1.'
      : 'Todas las casillas visitadas en un único salto continuo.';
    updateHistoryButtons();
    window.setTimeout(() => {
      if (state && state.solved) winOverlayEl.classList.add('show');
    }, 260);
  }
}

function handleCellActivate(idx: number): void {
  if (!state || state.solved) return;
  if (state.puzzle.blocked[idx]) {
    flashReject(idx);
    showToast('Casilla bloqueada');
    return;
  }

  const existingIdx = state.path.indexOf(idx);
  if (existingIdx !== -1) {
    if (existingIdx === state.path.length - 1) return;
    const rewindStep = existingIdx + 1;
    state.path = state.path.slice(0, rewindStep);
    state.cursor = idx;
    activeHint = null;
    pushHistory();
    syncBoard();
    showToast(`Retroceso al paso ${rewindStep}`);
    return;
  }

  const res = checkMove(state.puzzle, state.path, idx);
  if (!res.allowed) {
    flashReject(idx);
    if (res.reason) showToast(res.reason);
    return;
  }

  state.path.push(idx);
  state.cursor = idx;
  activeHint = null;
  pushHistory();
  syncBoard();
}

function triggerHint(): void {
  if (!state || state.solved) return;
  const hint = getKnightsTourHint(state.puzzle, state.path);
  if (!hint) {
    showToast('No hay pistas pendientes.');
    return;
  }
  activeHint = hint;
  state.cursor = hint.targetCell;
  syncBoard();
  showToast(hint.reason);
}

function syncClosedToggleVisibility(): void {
  const allows = DIFFICULTIES[selectedDifficulty].allowsClosed;
  menuClosedWrapEl.classList.toggle('hidden', !allows);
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
    sub.textContent =
      key === 'facil'
        ? `${cfg.sub} · Abierto`
        : key === 'medio'
          ? `${cfg.sub} · 2 hitos`
          : key === 'dificil'
            ? `${cfg.sub} · Obstáculos`
            : `${cfg.sub} · 5–6 hitos`;
    btn.append(title, sub);
    btn.addEventListener('click', () => {
      selectedDifficulty = key;
      menuDiffGridEl.querySelectorAll('.diff-vertical-btn').forEach((b) => {
        b.classList.toggle('active', (b as HTMLButtonElement).dataset.diff === key);
      });
      syncClosedToggleVisibility();
    });
    menuDiffGridEl.appendChild(btn);
  }
  syncClosedToggleVisibility();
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

function startNewGame(diff: DifficultyKey, rawSeed: string, closedOpt?: boolean): void {
  if (pendingGenTimeout !== null) {
    clearTimeout(pendingGenTimeout);
    pendingGenTimeout = null;
  }
  stopTimer();
  clearCheckpoints();
  closeAllModals();
  activeHint = null;
  rejectedCell = null;

  const trimmed = rawSeed.trim();
  const seedNum = trimmed ? parseSeed(trimmed) : randomSeed();
  const seedLabel = trimmed || String(seedNum);
  const closedTour = DIFFICULTIES[diff].allowsClosed && Boolean(closedOpt);
  const cfg = DIFFICULTIES[diff];

  startMenuEl.classList.add('hidden');
  gameAreaEl.classList.remove('hidden');
  seedLabelEl.textContent = seedLabel;
  diffTagEl.textContent = `${cfg.label.toUpperCase()} · ${cfg.sub}${closedTour ? ' CERRADO' : ''}`;
  loadingVeilEl.classList.add('show');

  pendingGenTimeout = window.setTimeout(() => {
    pendingGenTimeout = null;
    const puzzle = generateKnightsTourPuzzle(seedNum, diff, { closedTour });
    const startPath = [puzzle.startCell];
    state = {
      seedNum,
      seedLabel,
      difficulty: diff,
      closedTour: puzzle.closedTour,
      puzzle,
      path: startPath,
      cursor: puzzle.startCell,
      solved: false,
      startTime: Date.now(),
      elapsedBeforeLoad: 0,
      history: [startPath.slice()],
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
  rejectedCell = null;
  const startPath = [state.puzzle.startCell];
  state.path = startPath;
  state.cursor = state.puzzle.startCell;
  state.solved = false;
  state.elapsedBeforeLoad = 0;
  state.history = [startPath.slice()];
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
  rejectedCell = null;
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
    metaEl.textContent = `${DIFFICULTIES[cp.difficulty].label}${cp.closedTour ? ' cerrado' : ''} · ${cp.path.length} pasos · ${formatTime(cp.elapsedTime)}`;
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
      if (!verifyPath(state.puzzle, cp.path)) {
        showToast('Checkpoint incompatible con la partida actual.');
        return;
      }
      state.path = cp.path.slice();
      state.cursor = state.path[state.path.length - 1];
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
  createHeader({ showBackButton: true, title: 'Recorrido del Caballo' });
  renderDiffMenu();
  updateCheckpointButtons();

  menuClosedToggleEl.checked = selectedClosed;
  menuClosedToggleEl.addEventListener('change', () => {
    selectedClosed = menuClosedToggleEl.checked;
  });

  toggleMovesBtnEl.addEventListener('click', () => setShowLegalMoves(!showLegalMoves));

  startGameBtnEl.addEventListener('click', () =>
    startNewGame(selectedDifficulty, menuSeedInputEl.value, selectedClosed),
  );
  menuSeedInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') startNewGame(selectedDifficulty, menuSeedInputEl.value, selectedClosed);
  });
  menuHelpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpCloseBtnEl.addEventListener('click', () => helpModalEl.classList.remove('show'));

  boardEl.addEventListener('click', (e) => {
    const cell = (e.target as HTMLElement).closest('.kt-cell') as HTMLButtonElement | null;
    if (!cell || cell.dataset.idx === undefined) return;
    handleCellActivate(Number(cell.dataset.idx));
  });

  undoBtnEl.addEventListener('click', undoMove);
  redoBtnEl.addEventListener('click', redoMove);
  hintBtnEl.addEventListener('click', triggerHint);
  restartBtnEl.addEventListener('click', () =>
    showConfirmModal('Reiniciar partida', 'Volverás a la casilla inicial.', restartCurrentGame),
  );
  exitBtnEl.addEventListener('click', () => {
    if (state && !state.solved && state.path.length > 1) {
      showConfirmModal('Salir al menú', 'Se perderá el progreso actual.', exitToMenu);
    } else {
      exitToMenu();
    }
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
      closedTour: state.closedTour,
      path: state.path.slice(),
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
    startNewGame(state ? state.difficulty : selectedDifficulty, '', state ? state.closedTour : selectedClosed),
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
    if (lower === 's') {
      e.preventDefault();
      setShowLegalMoves(!showLegalMoves);
      return;
    }

    const n = state.puzzle.size;
    let dr = 0;
    let dc = 0;
    if (e.key === 'ArrowUp') dr = -1;
    else if (e.key === 'ArrowDown') dr = 1;
    else if (e.key === 'ArrowLeft') dc = -1;
    else if (e.key === 'ArrowRight') dc = 1;
    if (dr !== 0 || dc !== 0) {
      e.preventDefault();
      const idx = state.cursor ?? state.path[state.path.length - 1];
      let r = Math.floor(idx / n);
      let c = idx % n;
      for (let step = 0; step < n; step++) {
        r = (r + dr + n) % n;
        c = (c + dc + n) % n;
        if (!state.puzzle.blocked[r * n + c]) {
          state.cursor = r * n + c;
          syncBoard();
          break;
        }
      }
      return;
    }

    if ((e.key === 'Enter' || e.key === ' ') && state.cursor !== null) {
      // Allow native button activation if focus is on a control button outside the board
      if (t && t.tagName === 'BUTTON' && !boardEl.contains(t)) return;
      e.preventDefault();
      handleCellActivate(state.cursor);
    }
  });
}

document.addEventListener('DOMContentLoaded', init);
