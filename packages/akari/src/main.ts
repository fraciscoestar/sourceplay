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
  AkariCell,
  AkariHint,
  AkariPuzzle,
  DIFFICULTIES,
  DIFF_ORDER,
  DifficultyKey,
  evaluateAkari,
  generateAkariPuzzle,
  getAkariHint,
} from './core';
import { parseSeed, randomSeed } from './rng';

const CHECKPOINTS_KEY = 'sourceplay-akari-checkpoints-v1';
const MAX_HISTORY = 150;

interface Checkpoint {
  id: number;
  name: string;
  dateStr: string;
  seedNum: number;
  seedLabel: string;
  difficulty: DifficultyKey;
  board: AkariCell[];
  elapsedTime: number;
}

interface GameState {
  seedNum: number;
  seedLabel: string;
  difficulty: DifficultyKey;
  puzzle: AkariPuzzle;
  board: AkariCell[];
  cursor: number | null;
  solved: boolean;
  startTime: number;
  elapsedBeforeLoad: number;
  history: AkariCell[][];
  historyIndex: number;
}

let selectedDifficulty: DifficultyKey = 'medio';
let activeTool: 'bulb' | 'mark' = 'bulb';
let state: GameState | null = null;
let activeHint: AkariHint | null = null;
let timerInterval: number | null = null;
let pendingGenTimeout: number | null = null;
let confirmAction: (() => void) | null = null;
let cellEls: HTMLButtonElement[] = [];

const SVG_NS = 'http://www.w3.org/2000/svg';

function makeBulbSvg(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'ak-bulb-svg');
  svg.setAttribute('aria-hidden', 'true');
  const glass = document.createElementNS(SVG_NS, 'circle');
  glass.setAttribute('cx', '12');
  glass.setAttribute('cy', '10');
  glass.setAttribute('r', '6');
  glass.setAttribute('fill', '#E7B23A');
  glass.setAttribute('stroke', '#211F1A');
  glass.setAttribute('stroke-width', '2');
  svg.appendChild(glass);
  const base = document.createElementNS(SVG_NS, 'path');
  base.setAttribute('d', 'M9 17h6M10 20h4');
  base.setAttribute('stroke', 'var(--ink)');
  base.setAttribute('stroke-width', '2.2');
  base.setAttribute('stroke-linecap', 'round');
  svg.appendChild(base);
  const shine = document.createElementNS(SVG_NS, 'circle');
  shine.setAttribute('cx', '10');
  shine.setAttribute('cy', '8');
  shine.setAttribute('r', '1.6');
  shine.setAttribute('fill', '#FFF6D6');
  svg.appendChild(shine);
  return svg;
}

function makeDotEl(): HTMLSpanElement {
  const s = document.createElement('span');
  s.className = 'ak-dot';
  return s;
}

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
const unlitBadgeEl = getEl<HTMLElement>('unlitBadge');
const diffTagEl = getEl<HTMLElement>('diffTag');
const toolBulbBtnEl = getEl<HTMLButtonElement>('toolBulbBtn');
const toolMarkBtnEl = getEl<HTMLButtonElement>('toolMarkBtn');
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
const bulbsLabelEl = getEl<HTMLElement>('bulbsLabel');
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
      Array.isArray((item as Checkpoint).board)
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

function setTool(tool: 'bulb' | 'mark'): void {
  activeTool = tool;
  toolBulbBtnEl.classList.toggle('active', tool === 'bulb');
  toolBulbBtnEl.setAttribute('aria-pressed', String(tool === 'bulb'));
  toolMarkBtnEl.classList.toggle('active', tool === 'mark');
  toolMarkBtnEl.setAttribute('aria-pressed', String(tool === 'mark'));
}

function pushHistory(): void {
  if (!state) return;
  if (state.historyIndex < state.history.length - 1) {
    state.history = state.history.slice(0, state.historyIndex + 1);
  }
  state.history.push(state.board.slice());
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
  state.board = state.history[state.historyIndex].slice();
  activeHint = null;
  syncBoard();
  updateHistoryButtons();
}

function redoMove(): void {
  if (!state || state.solved || state.historyIndex >= state.history.length - 1) return;
  state.historyIndex++;
  state.board = state.history[state.historyIndex].slice();
  activeHint = null;
  syncBoard();
  updateHistoryButtons();
}

function buildBoardDom(): void {
  if (!state) return;
  const { size: n, walls } = state.puzzle;
  boardEl.style.setProperty('--ak-size', String(n));
  boardEl.innerHTML = '';
  cellEls = [];
  for (let i = 0; i < n * n; i++) {
    const r = Math.floor(i / n);
    const c = i % n;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ak-cell';
    btn.dataset.idx = String(i);
    btn.setAttribute('role', 'gridcell');
    if (walls[i] !== -2) {
      btn.classList.add('wall');
      btn.tabIndex = -1;
      if (walls[i] >= 0) {
        const span = document.createElement('span');
        span.className = 'ak-wall-num';
        span.textContent = String(walls[i]);
        btn.appendChild(span);
        btn.setAttribute('aria-label', `Pared ${walls[i]}`);
      } else {
        btn.setAttribute('aria-label', 'Pared');
      }
    } else {
      btn.setAttribute('aria-label', `Fila ${r + 1}, columna ${c + 1}`);
    }
    boardEl.appendChild(btn);
    cellEls.push(btn);
  }
  syncBoard();
}

function syncBoard(): void {
  if (!state) return;
  const ev = evaluateAkari(state.puzzle, state.board);
  for (let i = 0; i < cellEls.length; i++) {
    const el = cellEls[i];
    const w = state.puzzle.walls[i];
    if (w !== -2) {
      el.classList.toggle('exact', ev.wallStatus[i] === 1);
      el.classList.toggle('exceeded', ev.wallStatus[i] === 2);
      continue;
    }
    const val = state.board[i];
    if (el.dataset.val !== String(val)) {
      el.innerHTML = '';
      if (val === 1) el.appendChild(makeBulbSvg());
      else if (val === 2) el.appendChild(makeDotEl());
      el.dataset.val = String(val);
    }
    el.classList.toggle('bulb', val === 1);
    el.classList.toggle('lit', val === 0 && ev.lit[i] === 1 || val === 2 && ev.lit[i] === 1);
    el.classList.toggle('conflict', ev.bulbConflicts[i] === 1);
    el.classList.toggle('cursor', state.cursor === i);
    el.classList.toggle('hinted', activeHint !== null && activeHint.index === i);
    el.classList.toggle('remove', activeHint !== null && activeHint.index === i && activeHint.type === 'remove');
  }
  unlitBadgeEl.textContent = `Sin luz: ${ev.unlitCount}`;
  bulbsLabelEl.textContent = `Bombillas: ${ev.bulbCount}`;

  if (ev.solved && !state.solved) {
    state.solved = true;
    stopTimer();
    const secs = getElapsedSeconds();
    timerEl.textContent = formatTime(secs);
    winStatsEl.textContent = `${DIFFICULTIES[state.difficulty].label} · ${formatTime(secs)} · ${ev.bulbCount} bombillas`;
    updateHistoryButtons();
    window.setTimeout(() => {
      if (state && state.solved) winOverlayEl.classList.add('show');
    }, 240);
  }
}

function applyCellAction(idx: number, mode: 'bulb' | 'mark'): void {
  if (!state || state.solved || state.puzzle.walls[idx] !== -2) return;
  const cur = state.board[idx];
  const next: AkariCell =
    mode === 'bulb' ? (cur === 1 ? 0 : 1) : cur === 2 ? 0 : 2;
  if (next === cur) return;
  state.board[idx] = next;
  state.cursor = idx;
  activeHint = null;
  pushHistory();
  syncBoard();
}

function triggerHint(): void {
  if (!state || state.solved) return;
  const hint = getAkariHint(state.puzzle, state.board);
  if (!hint) {
    showToast('No hay pistas pendientes.');
    return;
  }
  activeHint = hint;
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
  stopTimer();
  clearCheckpoints();
  closeAllModals();
  activeHint = null;
  setTool('bulb');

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
    const puzzle = generateAkariPuzzle(seedNum, diff);
    const empty = new Array<AkariCell>(puzzle.size * puzzle.size).fill(0);
    state = {
      seedNum,
      seedLabel,
      difficulty: diff,
      puzzle,
      board: empty,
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
  const empty = new Array<AkariCell>(state.puzzle.size * state.puzzle.size).fill(0);
  state.board = empty;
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
      state.board = cp.board.slice() as AkariCell[];
      state.elapsedBeforeLoad = cp.elapsedTime;
      state.solved = false;
      activeHint = null;
      state.history = [state.board.slice()];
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
  createHeader({ showBackButton: true, title: 'Ilumina' });
  renderDiffMenu();
  updateCheckpointButtons();

  toolBulbBtnEl.addEventListener('click', () => setTool('bulb'));
  toolMarkBtnEl.addEventListener('click', () => setTool('mark'));

  startGameBtnEl.addEventListener('click', () => startNewGame(selectedDifficulty, menuSeedInputEl.value));
  menuSeedInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') startNewGame(selectedDifficulty, menuSeedInputEl.value);
  });
  menuHelpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpCloseBtnEl.addEventListener('click', () => helpModalEl.classList.remove('show'));

  boardEl.addEventListener('click', (e) => {
    const cell = (e.target as HTMLElement).closest('.ak-cell') as HTMLButtonElement | null;
    if (!cell || cell.dataset.idx === undefined) return;
    applyCellAction(Number(cell.dataset.idx), activeTool);
  });
  boardEl.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const cell = (e.target as HTMLElement).closest('.ak-cell') as HTMLButtonElement | null;
    if (!cell || cell.dataset.idx === undefined) return;
    applyCellAction(Number(cell.dataset.idx), 'mark');
  });

  undoBtnEl.addEventListener('click', undoMove);
  redoBtnEl.addEventListener('click', redoMove);
  hintBtnEl.addEventListener('click', triggerHint);
  restartBtnEl.addEventListener('click', () =>
    showConfirmModal('Reiniciar partida', 'Se borrarán todas las bombillas colocadas.', restartCurrentGame)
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
      board: state.board.slice(),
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
    if (e.key === 'Escape') { closeAllModals(); return; }
    if (isAnyOverlayOpen()) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
    if (!state || gameAreaEl.classList.contains('hidden')) return;

    const lower = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && lower === 'z') { e.preventDefault(); if (e.shiftKey) redoMove(); else undoMove(); return; }
    if ((e.ctrlKey || e.metaKey) && lower === 'y') { e.preventDefault(); redoMove(); return; }
    if (lower === 'h') { e.preventDefault(); triggerHint(); return; }

    const n = state.puzzle.size;
    let dr = 0; let dc = 0;
    if (e.key === 'ArrowUp') dr = -1;
    else if (e.key === 'ArrowDown') dr = 1;
    else if (e.key === 'ArrowLeft') dc = -1;
    else if (e.key === 'ArrowRight') dc = 1;
    if (dr !== 0 || dc !== 0) {
      e.preventDefault();
      let idx = state.cursor ?? 0;
      let r = Math.floor(idx / n);
      let c = idx % n;
      for (let step = 0; step < n; step++) {
        r = (r + dr + n) % n;
        c = (c + dc + n) % n;
        if (state.puzzle.walls[r * n + c] === -2) {
          state.cursor = r * n + c;
          syncBoard();
          break;
        }
      }
      return;
    }

    if (state.cursor !== null) {
      if (e.key === ' ' || lower === 'b') { e.preventDefault(); applyCellAction(state.cursor, 'bulb'); }
      else if (lower === 'x') { e.preventDefault(); applyCellAction(state.cursor, 'mark'); }
    }
  });
}

document.addEventListener('DOMContentLoaded', init);
