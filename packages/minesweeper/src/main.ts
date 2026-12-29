import {
  bindModalDismiss,
  createHeader,
  createToast,
  formatTime,
  isAnyOverlayOpen,
} from '@sourceplay/shared';
import {
  DIFFICULTIES,
  DIFF_ORDER,
  DifficultyKey,
  MinesHint,
  MinesPuzzle,
  chordCell,
  floodReveal,
  generateMinesPuzzle,
  getMinesHint,
} from './core';
import { parseSeed, randomSeed } from './rng';

interface GameState {
  seedNum: number;
  seedLabel: string;
  difficulty: DifficultyKey;
  puzzle: MinesPuzzle;
  revealed: Uint8Array;
  flagged: Uint8Array;
  gameOver: boolean;
  won: boolean;
  boomIdx: number | null;
  startTime: number;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

let state: GameState | null = null;
let selectedDifficulty: DifficultyKey = 'medio';
let activeTool: 'dig' | 'flag' = 'dig';
let timerInterval: number | null = null;
let pendingGenTimeout: number | null = null;
let confirmCallback: (() => void) | null = null;
let activeHint: MinesHint | null = null;
let longPressTimer: number | null = null;
let longPressFired = false;
let cellEls: HTMLButtonElement[] = [];

// DOM refs
const startMenuEl = document.getElementById('startMenu') as HTMLDivElement;
const gameAreaEl = document.getElementById('gameArea') as HTMLDivElement;
const menuDiffGridEl = document.getElementById('menuDiffGrid') as HTMLDivElement;
const menuSeedInputEl = document.getElementById('menuSeedInput') as HTMLInputElement;
const startGameBtnEl = document.getElementById('startGameBtn') as HTMLButtonElement;
const menuHelpBtnEl = document.getElementById('menuHelpBtn') as HTMLButtonElement;

const seedLabelEl = document.getElementById('seedLabel') as HTMLElement;
const minesLeftBadgeEl = document.getElementById('minesLeftBadge') as HTMLElement;
const diffTagEl = document.getElementById('diffTag') as HTMLElement;
const toolDigBtnEl = document.getElementById('toolDigBtn') as HTMLButtonElement;
const toolFlagBtnEl = document.getElementById('toolFlagBtn') as HTMLButtonElement;
const boardEl = document.getElementById('board') as HTMLDivElement;
const loadingVeilEl = document.getElementById('loadingVeil') as HTMLDivElement;
const safeLabelEl = document.getElementById('safeLabel') as HTMLElement;
const flagsLabelEl = document.getElementById('flagsLabel') as HTMLElement;
const timerEl = document.getElementById('timer') as HTMLElement;

const hintBtnEl = document.getElementById('hintBtn') as HTMLButtonElement;
const helpBtnEl = document.getElementById('helpBtn') as HTMLButtonElement;
const restartBtnEl = document.getElementById('restartGameBtn') as HTMLButtonElement;
const exitBtnEl = document.getElementById('exitToMenuBtn') as HTMLButtonElement;

const toastEl = document.getElementById('toast') as HTMLDivElement;
const showToast = createToast(toastEl, 2400);

const helpModalEl = document.getElementById('helpModal') as HTMLDivElement;
const helpCloseBtnEl = document.getElementById('helpCloseBtn') as HTMLButtonElement;

const confirmOverlayEl = document.getElementById('confirmOverlay') as HTMLDivElement;
const confirmTitleEl = document.getElementById('confirmTitle') as HTMLElement;
const confirmDescEl = document.getElementById('confirmDesc') as HTMLElement;
const confirmCancelBtnEl = document.getElementById('confirmCancelBtn') as HTMLButtonElement;
const confirmOkBtnEl = document.getElementById('confirmOkBtn') as HTMLButtonElement;

const winOverlayEl = document.getElementById('winOverlay') as HTMLDivElement;
const winStatsEl = document.getElementById('winStats') as HTMLElement;
const winRestartBtnEl = document.getElementById('winRestartBtn') as HTMLButtonElement;
const winReplayBtnEl = document.getElementById('winReplayBtn') as HTMLButtonElement;
const winHomeBtnEl = document.getElementById('winHomeBtn') as HTMLButtonElement;

const loseOverlayEl = document.getElementById('loseOverlay') as HTMLDivElement;
const loseStatsEl = document.getElementById('loseStats') as HTMLElement;
const loseRestartBtnEl = document.getElementById('loseRestartBtn') as HTMLButtonElement;
const loseReplayBtnEl = document.getElementById('loseReplayBtn') as HTMLButtonElement;
const loseHomeBtnEl = document.getElementById('loseHomeBtn') as HTMLButtonElement;

function makeFlagSvg(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'ms-icon');
  svg.setAttribute('aria-hidden', 'true');
  const pole = document.createElementNS(SVG_NS, 'line');
  pole.setAttribute('x1', '7'); pole.setAttribute('y1', '4'); pole.setAttribute('x2', '7'); pole.setAttribute('y2', '20');
  pole.setAttribute('class', 'ms-flag-pole');
  const cloth = document.createElementNS(SVG_NS, 'polygon');
  cloth.setAttribute('points', '7,4 19,9 7,14');
  cloth.setAttribute('class', 'ms-flag-cloth');
  svg.append(pole, cloth);
  return svg;
}

function makeMineSvg(wrongFlag: boolean = false): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'ms-icon');
  svg.setAttribute('aria-hidden', 'true');
  const lines: Array<[number, number, number, number]> = [
    [12, 3, 12, 21],
    [3, 12, 21, 12],
    [5.8, 5.8, 18.2, 18.2],
    [18.2, 5.8, 5.8, 18.2],
  ];
  for (const [x1, y1, x2, y2] of lines) {
    const l = document.createElementNS(SVG_NS, 'line');
    l.setAttribute('x1', String(x1)); l.setAttribute('y1', String(y1));
    l.setAttribute('x2', String(x2)); l.setAttribute('y2', String(y2));
    l.setAttribute('class', 'ms-mine-spike');
    svg.appendChild(l);
  }
  const c = document.createElementNS(SVG_NS, 'circle');
  c.setAttribute('cx', '12'); c.setAttribute('cy', '12'); c.setAttribute('r', '5.5');
  c.setAttribute('class', 'ms-mine-body');
  svg.appendChild(c);
  if (wrongFlag) {
    const x1 = document.createElementNS(SVG_NS, 'line');
    x1.setAttribute('x1', '4'); x1.setAttribute('y1', '4'); x1.setAttribute('x2', '20'); x1.setAttribute('y2', '20');
    x1.setAttribute('class', 'ms-wrong-x');
    const x2 = document.createElementNS(SVG_NS, 'line');
    x2.setAttribute('x1', '20'); x2.setAttribute('y1', '4'); x2.setAttribute('x2', '4'); x2.setAttribute('y2', '20');
    x2.setAttribute('class', 'ms-wrong-x');
    svg.append(x1, x2);
  }
  return svg;
}

function getElapsedSeconds(): number {
  if (!state) return 0;
  return Math.floor((Date.now() - state.startTime) / 1000);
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
    if (!state || state.gameOver || state.won) return;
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
  if (longPressTimer !== null) {
    clearTimeout(longPressTimer);
    longPressTimer = null;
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
  winOverlayEl.classList.remove('show');
  loseOverlayEl.classList.remove('show');
}

function setTool(tool: 'dig' | 'flag'): void {
  activeTool = tool;
  toolDigBtnEl.classList.toggle('active', tool === 'dig');
  toolDigBtnEl.setAttribute('aria-pressed', String(tool === 'dig'));
  toolFlagBtnEl.classList.toggle('active', tool === 'flag');
  toolFlagBtnEl.setAttribute('aria-pressed', String(tool === 'flag'));
}

function buildBoardDom(): void {
  if (!state) return;
  const { rows, cols } = state.puzzle;
  boardEl.style.setProperty('--ms-rows', String(rows));
  boardEl.style.setProperty('--ms-cols', String(cols));
  boardEl.style.setProperty('--ms-aspect', String(cols / rows));
  boardEl.innerHTML = '';
  cellEls = [];

  for (let i = 0; i < rows * cols; i++) {
    const r = (i / cols) | 0;
    const c = i - r * cols;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ms-cell';
    btn.dataset.idx = String(i);
    btn.setAttribute('role', 'gridcell');
    btn.setAttribute('aria-label', `Fila ${r + 1}, columna ${c + 1}`);
    boardEl.appendChild(btn);
    cellEls.push(btn);
  }
  syncBoard();
}

function syncBoard(): void {
  if (!state) return;
  const { rows, cols, totalMines, mines, adj, startIdx } = state.puzzle;
  const n = rows * cols;
  const safeTotal = n - totalMines;
  let revCount = 0;
  let flagCount = 0;
  const startUnopened = !state.revealed[startIdx] && !state.gameOver;

  for (let i = 0; i < n; i++) {
    const el = cellEls[i];
    const isRev = state.revealed[i] === 1;
    const isFlag = state.flagged[i] === 1;
    if (isRev) revCount++;
    if (isFlag) flagCount++;

    el.className = 'ms-cell';
    el.innerHTML = '';

    if (state.gameOver && mines[i]) {
      el.classList.add('revealed');
      if (state.boomIdx === i) el.classList.add('boom');
      if (isFlag && state.boomIdx !== i) el.appendChild(makeFlagSvg());
      else el.appendChild(makeMineSvg(false));
    } else if (state.gameOver && isFlag && !mines[i]) {
      el.classList.add('revealed', 'wrong-flag');
      el.appendChild(makeMineSvg(true));
    } else if (isRev) {
      el.classList.add('revealed');
      const count = adj[i];
      if (count > 0) {
        el.classList.add('num', `n-${count}`);
        const span = document.createElement('span');
        span.className = 'ms-cell-num';
        span.textContent = String(count);
        el.appendChild(span);
      }
    } else if (isFlag) {
      el.appendChild(makeFlagSvg());
    } else if (startUnopened && i === startIdx) {
      el.classList.add('ms-start-cell');
      const dot = document.createElement('span');
      dot.className = 'ms-start-dot';
      el.appendChild(dot);
    }

    if (activeHint && activeHint.index === i && !state.gameOver && !state.won) {
      el.classList.add('hinted');
    }
  }

  const remaining = totalMines - flagCount;
  minesLeftBadgeEl.textContent = `Minas: ${remaining}`;
  safeLabelEl.textContent = `Seguras: ${revCount}/${safeTotal}`;
  flagsLabelEl.textContent = `Banderas: ${flagCount}`;
  hintBtnEl.disabled = state.gameOver || state.won;
  restartBtnEl.disabled = false;
}

function triggerLoss(boomIdx: number): void {
  if (!state) return;
  state.gameOver = true;
  state.boomIdx = boomIdx;
  activeHint = null;
  stopTimer();
  updateTimerDisplay();
  syncBoard();
  const safeTotal = state.puzzle.rows * state.puzzle.cols - state.puzzle.totalMines;
  let rev = 0;
  for (let i = 0; i < state.revealed.length; i++) rev += state.revealed[i];
  loseStatsEl.textContent = `Despejaste ${rev} de ${safeTotal} casillas seguras en ${formatTime(getElapsedSeconds())}.`;
  loseOverlayEl.classList.add('show');
}

function checkWin(): void {
  if (!state || state.gameOver || state.won) return;
  const safeTotal = state.puzzle.rows * state.puzzle.cols - state.puzzle.totalMines;
  let rev = 0;
  for (let i = 0; i < state.revealed.length; i++) rev += state.revealed[i];
  if (rev !== safeTotal) return;

  state.won = true;
  activeHint = null;
  // Auto-flag remaining mines cleanly on victory
  for (let i = 0; i < state.puzzle.mines.length; i++) {
    if (state.puzzle.mines[i]) state.flagged[i] = 1;
  }
  stopTimer();
  updateTimerDisplay();
  syncBoard();
  winStatsEl.textContent = `Completado en ${formatTime(getElapsedSeconds())} (${state.puzzle.totalMines} minas detectadas).`;
  winOverlayEl.classList.add('show');
}

function revealAt(idx: number): void {
  if (!state || state.gameOver || state.won) return;
  if (state.flagged[idx]) return;

  if (state.revealed[idx]) {
    const res = chordCell(state.puzzle, state.revealed, state.flagged, idx);
    if (res.hitMine !== null) {
      triggerLoss(res.hitMine);
      return;
    }
    if (res.opened.length > 0) {
      activeHint = null;
      syncBoard();
      checkWin();
    }
    return;
  }

  if (state.puzzle.mines[idx]) {
    triggerLoss(idx);
    return;
  }

  floodReveal(state.puzzle.rows, state.puzzle.cols, state.puzzle.adj, state.revealed, state.flagged, idx);
  activeHint = null;
  syncBoard();
  checkWin();
}

function toggleFlagAt(idx: number): void {
  if (!state || state.gameOver || state.won || state.revealed[idx]) return;
  state.flagged[idx] = state.flagged[idx] ? 0 : 1;
  activeHint = null;
  syncBoard();
}

function showHint(): void {
  if (!state || state.gameOver || state.won) return;
  const hint = getMinesHint(state.puzzle, state.revealed, state.flagged);
  if (!hint) {
    showToast('No hay pistas disponibles.');
    return;
  }
  activeHint = hint;
  syncBoard();
  const prefix =
    hint.type === 'unflag' ? 'Quita bandera: ' : hint.type === 'flag' ? 'Marca mina: ' : 'Abre casilla: ';
  showToast(`Pista — ${prefix}${hint.reason}`);
}

function startNewGame(diff: DifficultyKey, seedInput: string): void {
  cancelTimers();
  stopTimer();
  closeAllModals();
  activeHint = null;
  setTool('dig');

  const clean = seedInput.trim();
  const seedNum = clean.length > 0 ? parseSeed(clean) : randomSeed();
  const seedLabel = clean.length > 0 ? clean : `#${seedNum}`;
  const cfg = DIFFICULTIES[diff];

  startMenuEl.classList.add('hidden');
  gameAreaEl.classList.remove('hidden');
  seedLabelEl.textContent = seedLabel;
  diffTagEl.textContent = cfg.label.toUpperCase();
  loadingVeilEl.classList.add('show');

  pendingGenTimeout = window.setTimeout(() => {
    pendingGenTimeout = null;
    const puzzle = generateMinesPuzzle(seedNum, diff);
    const total = puzzle.rows * puzzle.cols;
    state = {
      seedNum,
      seedLabel,
      difficulty: diff,
      puzzle,
      revealed: new Uint8Array(total),
      flagged: new Uint8Array(total),
      gameOver: false,
      won: false,
      boomIdx: null,
      startTime: Date.now(),
    };
    loadingVeilEl.classList.remove('show');
    buildBoardDom();
    startTimer();
  }, 20);
}

function restartCurrentGame(): void {
  if (!state) return;
  activeHint = null;
  const total = state.puzzle.rows * state.puzzle.cols;
  state.revealed = new Uint8Array(total);
  state.flagged = new Uint8Array(total);
  state.gameOver = false;
  state.won = false;
  state.boomIdx = null;
  closeAllModals();
  syncBoard();
  startTimer();
}

function exitToMenu(): void {
  cancelTimers();
  stopTimer();
  activeHint = null;
  state = null;
  closeAllModals();
  gameAreaEl.classList.add('hidden');
  startMenuEl.classList.remove('hidden');
}

function buildDifficultyButtons(): void {
  menuDiffGridEl.innerHTML = '';
  for (const key of DIFF_ORDER) {
    const cfg = DIFFICULTIES[key];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `diff-vertical-btn${selectedDifficulty === key ? ' active' : ''}`;
    btn.dataset.diff = key;
    const name = document.createElement('span');
    name.className = 'diff-name';
    name.textContent = cfg.label;
    const hint = document.createElement('span');
    hint.className = 'diff-hint';
    hint.textContent = cfg.sub;
    btn.append(name, hint);
    btn.addEventListener('click', () => {
      selectedDifficulty = key;
      menuDiffGridEl.querySelectorAll('.diff-vertical-btn').forEach((b) => {
        const active = (b as HTMLButtonElement).dataset.diff === key;
        b.classList.toggle('active', active);
        b.setAttribute('aria-pressed', String(active));
      });
    });
    menuDiffGridEl.appendChild(btn);
  }
}

function init(): void {
  createHeader({ showBackButton: true, title: 'Buscaminas Sin Suerte' });
  buildDifficultyButtons();

  startGameBtnEl.addEventListener('click', () => startNewGame(selectedDifficulty, menuSeedInputEl.value));
  menuSeedInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') startNewGame(selectedDifficulty, menuSeedInputEl.value);
  });
  menuHelpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpCloseBtnEl.addEventListener('click', () => helpModalEl.classList.remove('show'));

  toolDigBtnEl.addEventListener('click', () => setTool('dig'));
  toolFlagBtnEl.addEventListener('click', () => setTool('flag'));
  hintBtnEl.addEventListener('click', showHint);

  confirmCancelBtnEl.addEventListener('click', hideConfirmModal);
  confirmOkBtnEl.addEventListener('click', () => {
    const cb = confirmCallback;
    hideConfirmModal();
    if (cb) cb();
  });

  restartBtnEl.addEventListener('click', () => {
    if (!state) return;
    if (!state.gameOver && !state.won) {
      showConfirmModal('Reiniciar partida', 'Se ocultará todo el tablero con la misma semilla.', restartCurrentGame);
    } else restartCurrentGame();
  });
  exitBtnEl.addEventListener('click', () => {
    if (state && !state.gameOver && !state.won) {
      showConfirmModal('Salir al menú', 'Se perderá la partida actual.', exitToMenu);
    } else exitToMenu();
  });

  winRestartBtnEl.addEventListener('click', restartCurrentGame);
  winReplayBtnEl.addEventListener('click', () => startNewGame(state ? state.difficulty : selectedDifficulty, ''));
  winHomeBtnEl.addEventListener('click', exitToMenu);
  loseRestartBtnEl.addEventListener('click', restartCurrentGame);
  loseReplayBtnEl.addEventListener('click', () => startNewGame(state ? state.difficulty : selectedDifficulty, ''));
  loseHomeBtnEl.addEventListener('click', exitToMenu);

  bindModalDismiss(helpModalEl, () => helpModalEl.classList.remove('show'));
  bindModalDismiss(confirmOverlayEl, hideConfirmModal);

  boardEl.addEventListener('pointerdown', (e) => {
    if (!state || state.gameOver || state.won || isAnyOverlayOpen()) return;
    const cell = (e.target as Element | null)?.closest('.ms-cell') as HTMLButtonElement | null;
    if (!cell || cell.dataset.idx === undefined) return;
    const idx = parseInt(cell.dataset.idx, 10);
    if (Number.isNaN(idx)) return;
    longPressFired = false;
    if (e.pointerType === 'touch' && !state.revealed[idx]) {
      if (longPressTimer !== null) clearTimeout(longPressTimer);
      longPressTimer = window.setTimeout(() => {
        longPressTimer = null;
        longPressFired = true;
        toggleFlagAt(idx);
      }, 350);
    }
  });

  boardEl.addEventListener('pointerup', () => {
    if (longPressTimer !== null) {
      clearTimeout(longPressTimer);
      longPressTimer = null;
    }
  });
  boardEl.addEventListener('pointercancel', () => {
    if (longPressTimer !== null) {
      clearTimeout(longPressTimer);
      longPressTimer = null;
    }
  });

  boardEl.addEventListener('click', (e) => {
    if (longPressFired) {
      longPressFired = false;
      return;
    }
    if (!state || state.gameOver || state.won || isAnyOverlayOpen()) return;
    const cell = (e.target as Element | null)?.closest('.ms-cell') as HTMLButtonElement | null;
    if (!cell || cell.dataset.idx === undefined) return;
    const idx = parseInt(cell.dataset.idx, 10);
    if (Number.isNaN(idx)) return;
    if (activeTool === 'flag' && !state.revealed[idx]) toggleFlagAt(idx);
    else revealAt(idx);
  });

  boardEl.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (!state || state.gameOver || state.won || isAnyOverlayOpen()) return;
    const cell = (e.target as Element | null)?.closest('.ms-cell') as HTMLButtonElement | null;
    if (!cell || cell.dataset.idx === undefined) return;
    const idx = parseInt(cell.dataset.idx, 10);
    if (!Number.isNaN(idx)) toggleFlagAt(idx);
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (confirmOverlayEl.classList.contains('show')) hideConfirmModal();
      else if (helpModalEl.classList.contains('show')) helpModalEl.classList.remove('show');
      return;
    }
    if (isAnyOverlayOpen()) return;
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
    if (!state || state.gameOver || state.won || gameAreaEl.classList.contains('hidden')) return;
    const lower = e.key.toLowerCase();
    if (lower === 'h') { e.preventDefault(); showHint(); }
    else if (lower === 'f') { e.preventDefault(); setTool(activeTool === 'flag' ? 'dig' : 'flag'); }
  });
}

document.addEventListener('DOMContentLoaded', init);
