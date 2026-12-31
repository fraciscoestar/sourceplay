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
  DIR_DC,
  DIR_DR,
  DIR_LABELS,
  DifficultyKey,
  Dir,
  PushSideOption,
  SokobanHint,
  SokobanLevel,
  computeDeadlockedCrates,
  findReachablePushSides,
  findWalkPath,
  generateSokobanLevel,
  getSokobanHint,
  isSolved,
  tryStep,
} from './core';
import { parseSeed, randomSeed } from './rng';

const CHECKPOINTS_KEY = 'sourceplay-sokoban-checkpoints-v1';
const MAX_HISTORY = 250;
const WALK_STEP_MS = 65;
const SWIPE_THRESHOLD_PX = 22;
const SVG_NS = 'http://www.w3.org/2000/svg';

interface CratePiece {
  id: number;
  cell: number;
}

interface PushSnapshot {
  worker: number;
  crates: CratePiece[];
  steps: number;
  pushes: number;
  facing: Dir;
}

interface Checkpoint {
  id: number;
  name: string;
  dateStr: string;
  seedNum: number;
  seedLabel: string;
  difficulty: DifficultyKey;
  worker: number;
  crates: number[];
  steps: number;
  pushes: number;
  facing: Dir;
  elapsedTime: number;
}

interface GameState {
  seedNum: number;
  seedLabel: string;
  difficulty: DifficultyKey;
  level: SokobanLevel;
  worker: number;
  crates: CratePiece[];
  facing: Dir;
  steps: number;
  pushes: number;
  solved: boolean;
  startTime: number;
  elapsedBeforeLoad: number;
  history: PushSnapshot[];
  historyIndex: number;
}

let selectedDifficulty: DifficultyKey = 'medio';
let state: GameState | null = null;
let selectedCrateId: number | null = null;
let activePushOptions: PushSideOption[] = [];
let activeHint: SokobanHint | null = null;
let timerInterval: number | null = null;
let pendingGenTimeout: number | null = null;
let walkTimeout: number | null = null;
let confirmAction: (() => void) | null = null;

// Persistent movable DOM elements for smooth CSS transform transitions.
let workerEl: HTMLDivElement | null = null;
let workerSvgEl: SVGSVGElement | null = null;
let crateEls = new Map<number, HTMLDivElement>();
let pushTargetsLayerEl: HTMLDivElement | null = null;
let hintSvgEl: SVGSVGElement | null = null;

// Pointer swipe tracking.
let swipeStart: { id: number; x: number; y: number } | null = null;
let suppressClickUntil = 0;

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
const pushesBadgeEl = getEl<HTMLElement>('pushesBadge');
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
const stepsLabelEl = getEl<HTMLElement>('stepsLabel');
const parkedLabelEl = getEl<HTMLElement>('parkedLabel');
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
const winParNoteEl = getEl<HTMLElement>('winParNote');
const winRestartBtnEl = getEl<HTMLButtonElement>('winRestartBtn');
const winReplayBtnEl = getEl<HTMLButtonElement>('winReplayBtn');
const winHomeBtnEl = getEl<HTMLButtonElement>('winHomeBtn');

const showToast = createToast(toastEl, 2400);

function cloneCrates(crates: CratePiece[]): CratePiece[] {
  return crates.map((c) => ({ id: c.id, cell: c.cell }));
}

function getCrateCells(crates: CratePiece[]): number[] {
  return crates.map((c) => c.cell).sort((a, b) => a - b);
}

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string>
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const k of Object.keys(attrs)) el.setAttribute(k, attrs[k]);
  return el;
}

function makeGoalPadSvg(): SVGSVGElement {
  const svg = svgEl('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' });
  svg.appendChild(
    svgEl('polygon', {
      points: '12,2.5 21.5,12 12,21.5 2.5,12',
      fill: 'none',
      stroke: 'var(--soko-goal-stroke)',
      'stroke-width': '2.4',
      'stroke-linejoin': 'round',
    })
  );
  svg.appendChild(
    svgEl('polygon', {
      points: '12,7 17,12 12,17 7,12',
      fill: 'var(--soko-goal-stroke)',
      opacity: '0.28',
    })
  );
  svg.appendChild(
    svgEl('circle', {
      cx: '12',
      cy: '12',
      r: '2',
      fill: 'var(--soko-goal-stroke)',
    })
  );
  return svg;
}

function makeCrateSvg(parked: boolean): SVGSVGElement {
  const svg = svgEl('svg', { viewBox: '0 0 32 32', 'aria-hidden': 'true' });
  if (parked) {
    svg.appendChild(
      svgEl('rect', {
        x: '2',
        y: '2',
        width: '28',
        height: '28',
        rx: '4',
        fill: 'var(--soko-parked-fill)',
        stroke: 'var(--soko-crate-ink)',
        'stroke-width': '2.2',
      })
    );
    svg.appendChild(
      svgEl('rect', {
        x: '5.5',
        y: '5.5',
        width: '21',
        height: '21',
        rx: '2',
        fill: 'var(--soko-parked-inner)',
        stroke: 'var(--soko-parked-rim)',
        'stroke-width': '1.4',
      })
    );
    svg.appendChild(
      svgEl('path', {
        d: 'M9.5 16.5l4.4 4.4 8.6-9.4',
        fill: 'none',
        stroke: 'var(--soko-parked-ink)',
        'stroke-width': '3.4',
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
      })
    );
  } else {
    svg.appendChild(
      svgEl('rect', {
        x: '2',
        y: '2',
        width: '28',
        height: '28',
        rx: '4',
        fill: 'var(--soko-crate-fill)',
        stroke: 'var(--soko-crate-ink)',
        'stroke-width': '2.2',
      })
    );
    svg.appendChild(
      svgEl('rect', {
        x: '6',
        y: '6',
        width: '20',
        height: '20',
        rx: '1.5',
        fill: 'var(--soko-crate-inner)',
        stroke: 'var(--soko-crate-brace)',
        'stroke-width': '1.8',
      })
    );
    svg.appendChild(
      svgEl('path', {
        d: 'M6 6l20 20M26 6L6 26',
        stroke: 'var(--soko-crate-brace)',
        'stroke-width': '2',
        'stroke-linecap': 'round',
      })
    );
    svg.appendChild(
      svgEl('rect', {
        x: '6',
        y: '6',
        width: '20',
        height: '20',
        rx: '1.5',
        fill: 'none',
        stroke: 'var(--soko-crate-ink)',
        'stroke-width': '1.2',
      })
    );
    // Corner woodblock rivets
    for (const [cx, cy] of [
      ['4.4', '4.4'],
      ['27.6', '4.4'],
      ['4.4', '27.6'],
      ['27.6', '27.6'],
    ]) {
      svg.appendChild(svgEl('circle', { cx, cy, r: '1.1', fill: 'var(--soko-crate-ink)' }));
    }
  }
  return svg;
}

function makeWorkerSvg(): SVGSVGElement {
  // Drawn facing UP (0 deg); rotate via CSS transform for D/L/R.
  const svg = svgEl('svg', { viewBox: '0 0 32 32', 'aria-hidden': 'true' });
  // Shoulders / foreman coat
  svg.appendChild(
    svgEl('ellipse', {
      cx: '16',
      cy: '18.5',
      rx: '10.5',
      ry: '7.5',
      fill: 'var(--soko-worker-coat)',
      stroke: 'var(--soko-worker-ink)',
      'stroke-width': '2.1',
    })
  );
  // Small hands peeking forward when pushing
  svg.appendChild(
    svgEl('circle', {
      cx: '8.5',
      cy: '11.5',
      r: '2.7',
      fill: '#E8C39E',
      stroke: 'var(--soko-worker-ink)',
      'stroke-width': '1.6',
    })
  );
  svg.appendChild(
    svgEl('circle', {
      cx: '23.5',
      cy: '11.5',
      r: '2.7',
      fill: '#E8C39E',
      stroke: 'var(--soko-worker-ink)',
      'stroke-width': '1.6',
    })
  );
  // Cap brim facing UP
  svg.appendChild(
    svgEl('path', {
      d: 'M10.2 12.2C10.2 6.8 21.8 6.8 21.8 12.2Z',
      fill: 'var(--soko-worker-brim)',
      stroke: 'var(--soko-worker-ink)',
      'stroke-width': '1.8',
      'stroke-linejoin': 'round',
    })
  );
  // Hard-hat crown
  svg.appendChild(
    svgEl('circle', {
      cx: '16',
      cy: '16',
      r: '6.8',
      fill: 'var(--soko-worker-hat)',
      stroke: 'var(--soko-worker-ink)',
      'stroke-width': '2',
    })
  );
  // Crown stripe pointing forward
  svg.appendChild(
    svgEl('path', {
      d: 'M16 10.2v7.2',
      stroke: 'var(--soko-worker-coat)',
      'stroke-width': '2.2',
      'stroke-linecap': 'round',
    })
  );
  return svg;
}

function makeArrowIconSvg(dir: Dir): SVGSVGElement {
  const svg = svgEl('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' });
  const paths = [
    'M12 19V5M5 12l7-7 7 7', // U
    'M12 5v14M19 12l-7 7-7-7', // D
    'M19 12H5M12 19l-7-7 7-7', // L
    'M5 12h14M12 5l7 7-7 7', // R
  ];
  svg.appendChild(svgEl('path', { d: paths[dir] }));
  return svg;
}

function facingAngle(dir: Dir): number {
  return dir === 0 ? 0 : dir === 1 ? 180 : dir === 2 ? -90 : 90;
}

function isCheckpointList(v: unknown): v is Checkpoint[] {
  if (!Array.isArray(v)) return false;
  return v.every((item) => {
    if (typeof item !== 'object' || item === null) return false;
    const cp = item as Checkpoint;
    return (
      typeof cp.id === 'number' &&
      typeof cp.name === 'string' &&
      typeof cp.dateStr === 'string' &&
      typeof cp.seedNum === 'number' &&
      typeof cp.seedLabel === 'string' &&
      typeof cp.difficulty === 'string' &&
      cp.difficulty in DIFFICULTIES &&
      typeof cp.worker === 'number' &&
      Number.isInteger(cp.worker) &&
      Array.isArray(cp.crates) &&
      cp.crates.every((c) => typeof c === 'number' && Number.isInteger(c)) &&
      typeof cp.steps === 'number' &&
      typeof cp.pushes === 'number' &&
      typeof cp.elapsedTime === 'number'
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

function cancelWalk(): void {
  if (walkTimeout !== null) {
    clearTimeout(walkTimeout);
    walkTimeout = null;
  }
}

function clearSelection(): void {
  selectedCrateId = null;
  activePushOptions = [];
}

function updateHistoryButtons(): void {
  undoBtnEl.disabled = !state || state.solved || state.historyIndex <= 0;
  redoBtnEl.disabled = !state || state.solved || state.historyIndex >= state.history.length - 1;
}

function pushSnapshot(): void {
  if (!state) return;
  if (state.historyIndex < state.history.length - 1) {
    state.history = state.history.slice(0, state.historyIndex + 1);
  }
  state.history.push({
    worker: state.worker,
    crates: cloneCrates(state.crates),
    steps: state.steps,
    pushes: state.pushes,
    facing: state.facing,
  });
  if (state.history.length > MAX_HISTORY) {
    state.history.shift();
  } else {
    state.historyIndex++;
  }
  updateHistoryButtons();
}

function applySnapshot(snap: PushSnapshot): void {
  if (!state) return;
  state.worker = snap.worker;
  state.crates = cloneCrates(snap.crates);
  state.steps = snap.steps;
  state.pushes = snap.pushes;
  state.facing = snap.facing;
  clearSelection();
  activeHint = null;
  syncBoard();
  updateHistoryButtons();
}

function undoMove(): void {
  cancelWalk();
  if (!state || state.solved || state.historyIndex <= 0) return;
  state.historyIndex--;
  applySnapshot(state.history[state.historyIndex]);
}

function redoMove(): void {
  cancelWalk();
  if (!state || state.solved || state.historyIndex >= state.history.length - 1) return;
  state.historyIndex++;
  applySnapshot(state.history[state.historyIndex]);
}

function setEntityTransform(el: HTMLElement, cell: number, width: number): void {
  const r = Math.floor(cell / width);
  const c = cell % width;
  el.style.transform = `translate3d(${c * 100}%, ${r * 100}%, 0)`;
}

function buildBoardDom(): void {
  if (!state) return;
  const { width, height, walls, goalMask } = state.level;
  boardEl.style.setProperty('--soko-w', String(width));
  boardEl.style.setProperty('--soko-h', String(height));
  boardEl.innerHTML = '';
  crateEls.clear();

  const gridEl = document.createElement('div');
  gridEl.className = 'soko-grid';
  for (let i = 0; i < width * height; i++) {
    const r = Math.floor(i / width);
    const c = i % width;
    const tile = document.createElement('div');
    tile.className = 'soko-tile';
    tile.dataset.cell = String(i);
    if (walls[i] === 1) {
      tile.classList.add('wall');
    } else {
      tile.classList.add('floor');
      if ((r + c) % 2 === 1) tile.classList.add('alt');
      if (goalMask[i] === 1) {
        tile.classList.add('goal');
        const pad = document.createElement('div');
        pad.className = 'soko-goal-pad';
        pad.appendChild(makeGoalPadSvg());
        tile.appendChild(pad);
      }
    }
    gridEl.appendChild(tile);
  }
  boardEl.appendChild(gridEl);

  const entitiesEl = document.createElement('div');
  entitiesEl.className = 'soko-entities';

  for (const cp of state.crates) {
    const cEl = document.createElement('div');
    cEl.className = 'soko-entity soko-crate';
    cEl.dataset.crateId = String(cp.id);
    const inner = document.createElement('div');
    inner.className = 'soko-entity-inner';
    inner.appendChild(makeCrateSvg(false));
    cEl.appendChild(inner);
    cEl.dataset.parked = '0';
    entitiesEl.appendChild(cEl);
    crateEls.set(cp.id, cEl);
  }

  workerEl = document.createElement('div');
  workerEl.className = 'soko-entity soko-worker';
  workerSvgEl = makeWorkerSvg();
  workerEl.appendChild(workerSvgEl);
  entitiesEl.appendChild(workerEl);

  boardEl.appendChild(entitiesEl);

  hintSvgEl = svgEl('svg', {
    class: 'soko-hint-svg',
    viewBox: `0 0 ${width * 100} ${height * 100}`,
    preserveAspectRatio: 'none',
    'aria-hidden': 'true',
  });
  boardEl.appendChild(hintSvgEl);

  pushTargetsLayerEl = document.createElement('div');
  pushTargetsLayerEl.className = 'soko-push-targets';
  boardEl.appendChild(pushTargetsLayerEl);

  syncBoard();
}

function renderHintOverlay(): void {
  if (!hintSvgEl || !state) return;
  hintSvgEl.innerHTML = '';
  if (!activeHint || activeHint.status !== 'move') return;

  const { width } = state.level;
  const fr = Math.floor(activeHint.from / width);
  const fc = activeHint.from % width;
  const tr = Math.floor(activeHint.to / width);
  const tc = activeHint.to % width;
  const x1 = fc * 100 + 50;
  const y1 = fr * 100 + 50;
  const x2 = tc * 100 + 50;
  const y2 = tr * 100 + 50;

  const g = svgEl('g', { class: 'soko-hint-anim' });
  g.appendChild(
    svgEl('rect', {
      x: String(fc * 100 + 5),
      y: String(fr * 100 + 5),
      width: '90',
      height: '90',
      rx: '14',
      fill: 'none',
      stroke: 'var(--soko-hint-color)',
      'stroke-width': '9',
    })
  );

  // Shaft with crisp contrast halo
  g.appendChild(
    svgEl('line', {
      x1: String(x1),
      y1: String(y1),
      x2: String(x2 - DIR_DC[activeHint.dir] * 14),
      y2: String(y2 - DIR_DR[activeHint.dir] * 14),
      stroke: 'var(--paper)',
      'stroke-width': '22',
      'stroke-linecap': 'round',
    })
  );
  g.appendChild(
    svgEl('line', {
      x1: String(x1),
      y1: String(y1),
      x2: String(x2 - DIR_DC[activeHint.dir] * 14),
      y2: String(y2 - DIR_DR[activeHint.dir] * 14),
      stroke: 'var(--soko-hint-color)',
      'stroke-width': '12',
      'stroke-linecap': 'round',
    })
  );

  // Arrowhead
  const dx = DIR_DC[activeHint.dir];
  const dy = DIR_DR[activeHint.dir];
  const tipX = x2 + dx * 6;
  const tipY = y2 + dy * 6;
  const baseX = x2 - dx * 24;
  const baseY = y2 - dy * 24;
  const px = -dy * 22;
  const py = dx * 22;
  const pts = `${tipX},${tipY} ${baseX + px},${baseY + py} ${baseX - px},${baseY - py}`;
  g.appendChild(
    svgEl('polygon', {
      points: pts,
      fill: 'var(--soko-hint-color)',
      stroke: 'var(--paper)',
      'stroke-width': '5',
      'stroke-linejoin': 'round',
    })
  );

  hintSvgEl.appendChild(g);
}

function renderPushTargets(): void {
  if (!pushTargetsLayerEl || !state) return;
  pushTargetsLayerEl.innerHTML = '';
  if (selectedCrateId === null || activePushOptions.length === 0) return;

  const { width, height } = state.level;
  for (const opt of activePushOptions) {
    const r = Math.floor(opt.toCell / width);
    const c = opt.toCell % width;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'soko-push-btn';
    btn.style.left = `${(c / width) * 100}%`;
    btn.style.top = `${(r / height) * 100}%`;
    btn.style.width = `${100 / width}%`;
    btn.style.height = `${100 / height}%`;
    btn.setAttribute('aria-label', `Empujar hacia ${DIR_LABELS[opt.dir]}`);
    const chip = document.createElement('span');
    chip.className = 'soko-push-chip';
    chip.appendChild(makeArrowIconSvg(opt.dir));
    btn.appendChild(chip);
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      executeAutoPush(opt);
    });
    pushTargetsLayerEl.appendChild(btn);
  }
}

function syncBoard(): void {
  if (!state) return;
  const { width, goalMask, par, crateCount } = state.level;
  const cells = getCrateCells(state.crates);
  const deadlocked = computeDeadlockedCrates(state.level, cells);

  let parkedCount = 0;
  for (const cp of state.crates) {
    const isParked = goalMask[cp.cell] === 1;
    if (isParked) parkedCount++;
    const isDead = deadlocked.has(cp.cell);
    const cEl = crateEls.get(cp.id);
    if (!cEl) continue;

    setEntityTransform(cEl, cp.cell, width);
    cEl.classList.toggle('parked', isParked);
    cEl.classList.toggle('selected', selectedCrateId === cp.id);
    cEl.classList.toggle('deadlocked', isDead);

    const inner = cEl.firstElementChild as HTMLDivElement;
    if (cEl.dataset.parked !== (isParked ? '1' : '0')) {
      cEl.dataset.parked = isParked ? '1' : '0';
      const oldSvg = inner.querySelector('svg');
      if (oldSvg) inner.replaceChild(makeCrateSvg(isParked), oldSvg);
      else inner.prepend(makeCrateSvg(isParked));
    }

    const pip = inner.querySelector('.soko-dead-pip');
    if (isDead && !pip) {
      const badge = document.createElement('span');
      badge.className = 'soko-dead-pip';
      badge.textContent = '!';
      badge.setAttribute('aria-hidden', 'true');
      inner.appendChild(badge);
    } else if (!isDead && pip) {
      pip.remove();
    }
  }

  if (workerEl && workerSvgEl) {
    setEntityTransform(workerEl, state.worker, width);
    workerSvgEl.style.transform = `rotate(${facingAngle(state.facing)}deg)`;
  }

  pushesBadgeEl.textContent = `Empujes: ${state.pushes} / Par: ${par}`;
  pushesBadgeEl.classList.toggle('over-par', state.pushes > par);
  pushesBadgeEl.classList.toggle('at-par', state.solved && state.pushes <= par);
  stepsLabelEl.textContent = `Pasos: ${state.steps}`;
  parkedLabelEl.textContent = `Cajas: ${parkedCount}/${crateCount}`;

  renderHintOverlay();
  renderPushTargets();

  if (isSolved(state.level, cells) && !state.solved) {
    state.solved = true;
    cancelWalk();
    stopTimer();
    clearSelection();
    activeHint = null;
    const secs = getElapsedSeconds();
    timerEl.textContent = formatTime(secs);
    const diffPushes = state.pushes - par;
    winStatsEl.textContent = `${DIFFICULTIES[state.difficulty].label} · ${formatTime(secs)} · ${state.pushes} empujes (Par ${par}) · ${state.steps} pasos`;
    winParNoteEl.textContent =
      diffPushes <= 0
        ? '¡Óptimo perfecto! Igualaste el mínimo de empujes.'
        : `A solo ${diffPushes} ${diffPushes === 1 ? 'empuje' : 'empujes'} del par óptimo.`;
    updateHistoryButtons();
    renderHintOverlay();
    renderPushTargets();
    window.setTimeout(() => {
      if (state && state.solved) winOverlayEl.classList.add('show');
    }, 260);
  }
}

function stepDirection(dir: Dir, cancelCurrentWalk = true): boolean {
  if (!state || state.solved) return false;
  if (cancelCurrentWalk) cancelWalk();

  state.facing = dir;
  const cellsBefore = getCrateCells(state.crates);
  const res = tryStep(state.level, state.worker, cellsBefore, dir);
  if (!res.moved) {
    syncBoard();
    return false;
  }

  state.worker = res.worker;
  state.steps++;
  clearSelection();
  activeHint = null;

  if (res.pushed && res.pushedFrom !== undefined && res.pushedTo !== undefined) {
    // Move the matching crate piece ID so CSS transform slides the exact DOM element.
    const piece = state.crates.find((c) => c.cell === res.pushedFrom);
    if (piece) piece.cell = res.pushedTo;
    state.pushes++;
    pushSnapshot();
  }

  syncBoard();
  return true;
}

function walkAlongPath(path: number[], onDone?: () => void): void {
  cancelWalk();
  if (!state || state.solved) return;
  let i = 0;

  const tick = (): void => {
    walkTimeout = null;
    if (!state || state.solved) return;
    if (i >= path.length) {
      if (onDone) onDone();
      return;
    }
    const nextCell = path[i++];
    const diff = nextCell - state.worker;
    const w = state.level.width;
    const dir: Dir | null =
      diff === -w ? 0 : diff === w ? 1 : diff === -1 ? 2 : diff === 1 ? 3 : null;
    if (dir === null) return;
    if (!stepDirection(dir, false)) return;
    if (i < path.length) {
      walkTimeout = window.setTimeout(tick, WALK_STEP_MS);
    } else if (onDone) {
      onDone();
    }
  };
  tick();
}

function executeAutoPush(opt: PushSideOption): void {
  if (!state || state.solved) return;
  clearSelection();
  if (opt.walkPath.length === 0) {
    stepDirection(opt.dir, true);
    return;
  }
  walkAlongPath(opt.walkPath, () => {
    stepDirection(opt.dir, true);
  });
}

function handleCellTap(cell: number): void {
  if (!state || state.solved || state.level.walls[cell] === 1) return;
  cancelWalk();

  // If a crate is selected and user tapped one of its push target cells, execute push!
  if (selectedCrateId !== null) {
    const opt = activePushOptions.find((o) => o.toCell === cell);
    if (opt) {
      executeAutoPush(opt);
      return;
    }
  }

  // Tapped a crate?
  const tappedCrate = state.crates.find((c) => c.cell === cell);
  if (tappedCrate) {
    const w = state.level.width;
    const delta = cell - state.worker;
    const adjDir: Dir | null =
      delta === -w ? 0 : delta === w ? 1 : delta === -1 ? 2 : delta === 1 ? 3 : null;
    // Immediately push if worker stands orthogonally adjacent and push is legal.
    if (adjDir !== null) {
      const cells = getCrateCells(state.crates);
      const check = tryStep(state.level, state.worker, cells, adjDir);
      if (check.pushed) {
        stepDirection(adjDir, true);
        return;
      }
    }

    // Otherwise toggle selection to display reachable push-side arrow badges.
    if (selectedCrateId === tappedCrate.id) {
      clearSelection();
      syncBoard();
      return;
    }
    const cells = getCrateCells(state.crates);
    const deadlocked = computeDeadlockedCrates(state.level, cells);
    if (deadlocked.has(cell)) {
      clearSelection();
      syncBoard();
      showToast('Caja bloqueada — usa Deshacer.');
      return;
    }
    const options = findReachablePushSides(state.level, cells, state.worker, cell);
    if (options.length === 0) {
      clearSelection();
      syncBoard();
      showToast('No puedes empujar esta caja desde aquí.');
      return;
    }
    selectedCrateId = tappedCrate.id;
    activePushOptions = options;
    syncBoard();
    return;
  }

  // Tapped an empty floor cell: smart walk!
  clearSelection();
  if (cell === state.worker) {
    syncBoard();
    return;
  }
  const path = findWalkPath(state.level, getCrateCells(state.crates), state.worker, cell);
  if (!path) {
    syncBoard();
    showToast('Camino bloqueado por cajas.');
    return;
  }
  walkAlongPath(path);
}

function triggerHint(): void {
  if (!state || state.solved) return;
  cancelWalk();
  clearSelection();
  const hint = getSokobanHint(state.level, state.worker, getCrateCells(state.crates), 50_000);
  if (!hint) {
    showToast('No hay pistas pendientes.');
    return;
  }
  activeHint = hint;
  syncBoard();
  showToast(hint.message);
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

function makeInitialCrates(level: SokobanLevel): CratePiece[] {
  return level.initialCrates.map((cell, idx) => ({ id: idx, cell }));
}

function startNewGame(diff: DifficultyKey, rawSeed: string): void {
  if (pendingGenTimeout !== null) {
    clearTimeout(pendingGenTimeout);
    pendingGenTimeout = null;
  }
  cancelWalk();
  stopTimer();
  clearCheckpoints();
  closeAllModals();
  clearSelection();
  activeHint = null;

  const trimmed = rawSeed.trim();
  const seedNum = trimmed ? parseSeed(trimmed) : randomSeed();
  const seedLabel = trimmed || String(seedNum);
  const cfg = DIFFICULTIES[diff];

  startMenuEl.classList.add('hidden');
  gameAreaEl.classList.remove('hidden');
  seedLabelEl.textContent = seedLabel;
  diffTagEl.textContent = `${cfg.label.toUpperCase()} · ${cfg.sub}`;
  pushesBadgeEl.textContent = 'Empujes: 0 / Par: —';
  loadingVeilEl.classList.add('show');

  pendingGenTimeout = window.setTimeout(() => {
    pendingGenTimeout = null;
    const level = generateSokobanLevel(seedNum, diff);
    const crates = makeInitialCrates(level);
    const snap: PushSnapshot = {
      worker: level.initialWorker,
      crates: cloneCrates(crates),
      steps: 0,
      pushes: 0,
      facing: 1,
    };
    state = {
      seedNum,
      seedLabel,
      difficulty: diff,
      level,
      worker: level.initialWorker,
      crates,
      facing: 1,
      steps: 0,
      pushes: 0,
      solved: false,
      startTime: Date.now(),
      elapsedBeforeLoad: 0,
      history: [snap],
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
  cancelWalk();
  clearSelection();
  activeHint = null;
  const crates = makeInitialCrates(state.level);
  const snap: PushSnapshot = {
    worker: state.level.initialWorker,
    crates: cloneCrates(crates),
    steps: 0,
    pushes: 0,
    facing: 1,
  };
  state.worker = state.level.initialWorker;
  state.crates = crates;
  state.facing = 1;
  state.steps = 0;
  state.pushes = 0;
  state.solved = false;
  state.elapsedBeforeLoad = 0;
  state.history = [snap];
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
  cancelWalk();
  stopTimer();
  clearCheckpoints();
  clearSelection();
  activeHint = null;
  state = null;
  closeAllModals();
  gameAreaEl.classList.add('hidden');
  startMenuEl.classList.remove('hidden');
}

function isValidCheckpointForCurrentLevel(cp: Checkpoint, level: SokobanLevel): boolean {
  const total = level.width * level.height;
  if (cp.worker < 0 || cp.worker >= total || level.walls[cp.worker] === 1) return false;
  if (cp.crates.length !== level.crateCount) return false;
  const seen = new Set<number>();
  for (const c of cp.crates) {
    if (c < 0 || c >= total || level.walls[c] === 1 || c === cp.worker || seen.has(c)) {
      return false;
    }
    seen.add(c);
  }
  return true;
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
    metaEl.textContent = `${DIFFICULTIES[cp.difficulty].label} · ${cp.pushes} empujes · ${formatTime(cp.elapsedTime)}`;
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
      if (!isValidCheckpointForCurrentLevel(cp, state.level)) {
        showToast('Checkpoint incompatible con este tablero.');
        return;
      }
      cancelWalk();
      clearSelection();
      activeHint = null;
      const crates = cp.crates.map((cell, idx) => ({ id: idx, cell }));
      const facing: Dir = cp.facing === 0 || cp.facing === 1 || cp.facing === 2 || cp.facing === 3 ? cp.facing : 1;
      const snap: PushSnapshot = {
        worker: cp.worker,
        crates: cloneCrates(crates),
        steps: Math.max(0, Math.floor(cp.steps)),
        pushes: Math.max(0, Math.floor(cp.pushes)),
        facing,
      };
      state.worker = snap.worker;
      state.crates = crates;
      state.steps = snap.steps;
      state.pushes = snap.pushes;
      state.facing = facing;
      state.elapsedBeforeLoad = Math.max(0, cp.elapsedTime);
      state.solved = false;
      state.history = [snap];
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
  createHeader({ showBackButton: true, title: 'Almacén' });
  renderDiffMenu();
  updateCheckpointButtons();

  startGameBtnEl.addEventListener('click', () => startNewGame(selectedDifficulty, menuSeedInputEl.value));
  menuSeedInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') startNewGame(selectedDifficulty, menuSeedInputEl.value);
  });
  menuHelpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpCloseBtnEl.addEventListener('click', () => helpModalEl.classList.remove('show'));

  // Swipe gestures on board (touch-action: none).
  boardEl.addEventListener('pointerdown', (e) => {
    if (!state || state.solved || (e.pointerType === 'mouse' && e.button !== 0)) return;
    if ((e.target as HTMLElement).closest('.soko-push-btn')) return;
    swipeStart = { id: e.pointerId, x: e.clientX, y: e.clientY };
  });
  window.addEventListener('pointerup', (e) => {
    if (!swipeStart || swipeStart.id !== e.pointerId) return;
    const dx = e.clientX - swipeStart.x;
    const dy = e.clientY - swipeStart.y;
    swipeStart = null;
    if (Math.max(Math.abs(dx), Math.abs(dy)) >= SWIPE_THRESHOLD_PX) {
      suppressClickUntil = Date.now() + 260;
      if (Math.abs(dx) > Math.abs(dy)) stepDirection(dx < 0 ? 2 : 3);
      else stepDirection(dy < 0 ? 0 : 1);
    }
  });
  window.addEventListener('pointercancel', (e) => {
    if (swipeStart && swipeStart.id === e.pointerId) swipeStart = null;
  });

  // Tap-to-walk / tap-crate-to-push / tap-crate-to-select.
  boardEl.addEventListener('click', (e) => {
    if (Date.now() < suppressClickUntil) return;
    if ((e.target as HTMLElement).closest('.soko-push-btn')) return;
    const tile = (e.target as HTMLElement).closest('.soko-tile') as HTMLDivElement | null;
    if (!tile || tile.dataset.cell === undefined) return;
    handleCellTap(Number(tile.dataset.cell));
  });

  // Compact on-screen D-pad fallback.
  document.querySelectorAll<HTMLButtonElement>('.soko-dpad-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const dir = Number(btn.dataset.dir) as Dir;
      if (dir === 0 || dir === 1 || dir === 2 || dir === 3) stepDirection(dir);
    });
  });

  undoBtnEl.addEventListener('click', undoMove);
  redoBtnEl.addEventListener('click', redoMove);
  hintBtnEl.addEventListener('click', triggerHint);
  restartBtnEl.addEventListener('click', () =>
    showConfirmModal('Reiniciar partida', 'Todas las cajas volverán a su posición inicial.', restartCurrentGame)
  );
  exitBtnEl.addEventListener('click', () => {
    if (state && !state.solved && (state.pushes > 0 || state.steps > 0)) {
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
      worker: state.worker,
      crates: getCrateCells(state.crates),
      steps: state.steps,
      pushes: state.pushes,
      facing: state.facing,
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
      } else if (selectedCrateId !== null) {
        clearSelection();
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

    if (e.key === 'ArrowUp' || lower === 'w') {
      e.preventDefault();
      stepDirection(0);
    } else if (e.key === 'ArrowDown' || lower === 's') {
      e.preventDefault();
      stepDirection(1);
    } else if (e.key === 'ArrowLeft' || lower === 'a') {
      e.preventDefault();
      stepDirection(2);
    } else if (e.key === 'ArrowRight' || lower === 'd') {
      e.preventDefault();
      stepDirection(3);
    }
  });
}

document.addEventListener('DOMContentLoaded', init);
