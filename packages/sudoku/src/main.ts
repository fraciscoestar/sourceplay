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
  boxOf,
  buildPuzzle,
  DIFFICULTIES,
  DIFFICULTY_ORDER,
  type DifficultyKey,
} from './sudoku-core';
import { parseSeed, randomSeed } from './rng';

interface HistoryState {
  values: number[];
  notes: number[];
}

interface GameState {
  seedNum: number;
  seedLabel: string;
  difficulty: DifficultyKey;
  solution: number[];
  given: boolean[];
  values: number[];
  notes: number[];
  selected: number;
  notesMode: boolean;
  solved: boolean;
  startTime: number;
  history: HistoryState[];
  historyIndex: number;
  elapsedBeforeLoad: number;
}

interface CellDOM {
  el: HTMLDivElement;
  valueSpan: HTMLSpanElement;
  notesDiv: HTMLDivElement;
  noteSpans: HTMLSpanElement[];
}

interface Checkpoint {
  id: string;
  name: string;
  dateStr: string;
  difficulty: DifficultyKey;
  seedNum: number;
  seedLabel: string;
  values: number[];
  notes: number[];
  given: boolean[];
  solution: number[];
  elapsedTime: number;
  progress: string;
}

const STORAGE_KEY = 'sourceplay-sudoku-checkpoints';

let state: GameState | null = null;
const cells: CellDOM[] = [];
const keyButtons: HTMLButtonElement[] = [];
let timerId: number | null = null;
let pendingGenTimeout: number | null = null;
let selectedMenuDifficulty: DifficultyKey = 'medio';
let conflicts = new Set<number>();
let confirmCallback: (() => void) | null = null;

// DOM Elements
const boardEl = document.getElementById('board') as HTMLDivElement;
const keypadEl = document.getElementById('keypad') as HTMLDivElement;
const notesToggleBtn = document.getElementById('notesToggle') as HTMLButtonElement;
const eraseBtn = document.getElementById('eraseBtn') as HTMLButtonElement;
const seedLabelEl = document.getElementById('seedLabel') as HTMLElement;
const diffTagEl = document.getElementById('diffTag') as HTMLElement;
const timerEl = document.getElementById('timer') as HTMLElement;
const progressLabelEl = document.getElementById('progressLabel') as HTMLElement;
const toastEl = document.getElementById('toast') as HTMLDivElement;
const loadingVeil = document.getElementById('loadingVeil') as HTMLDivElement;

const undoBtn = document.getElementById('undoBtn') as HTMLButtonElement;
const redoBtn = document.getElementById('redoBtn') as HTMLButtonElement;
const createCheckpointBtn = document.getElementById('createCheckpointBtn') as HTMLButtonElement;
const gameLoadCheckpointBtn = document.getElementById('gameLoadCheckpointBtn') as HTMLButtonElement;
const helpBtn = document.getElementById('helpBtn') as HTMLButtonElement;
const restartGameBtn = document.getElementById('restartGameBtn') as HTMLButtonElement;
const exitToMenuBtn = document.getElementById('exitToMenuBtn') as HTMLButtonElement;

const startMenu = document.getElementById('startMenu') as HTMLDivElement;
const gameArea = document.getElementById('gameArea') as HTMLDivElement;
const menuDiffGrid = document.getElementById('menuDiffGrid') as HTMLDivElement;
const menuSeedInput = document.getElementById('menuSeedInput') as HTMLInputElement;
const startGameBtn = document.getElementById('startGameBtn') as HTMLButtonElement;
const menuHelpBtn = document.getElementById('menuHelpBtn') as HTMLButtonElement;

const helpModal = document.getElementById('helpModal') as HTMLDivElement;
const helpCloseBtn = document.getElementById('helpCloseBtn') as HTMLButtonElement;

const createCheckpointOverlay = document.getElementById('createCheckpointOverlay') as HTMLDivElement;
const checkpointNameInput = document.getElementById('checkpointNameInput') as HTMLInputElement;
const saveCheckpointBtn = document.getElementById('saveCheckpointBtn') as HTMLButtonElement;
const cancelCreateCheckpointBtn = document.getElementById('cancelCreateCheckpointBtn') as HTMLButtonElement;

const loadCheckpointOverlay = document.getElementById('loadCheckpointOverlay') as HTMLDivElement;
const checkpointListEl = document.getElementById('checkpointList') as HTMLDivElement;
const closeLoadCheckpointBtn = document.getElementById('closeLoadCheckpointBtn') as HTMLButtonElement;

const confirmOverlay = document.getElementById('confirmOverlay') as HTMLDivElement;
const confirmTitleEl = document.getElementById('confirmTitle') as HTMLElement;
const confirmDescEl = document.getElementById('confirmDesc') as HTMLElement;
const confirmOkBtn = document.getElementById('confirmOkBtn') as HTMLButtonElement;
const confirmCancelBtn = document.getElementById('confirmCancelBtn') as HTMLButtonElement;

const winOverlay = document.getElementById('winOverlay') as HTMLDivElement;
const winStatsEl = document.getElementById('winStats') as HTMLElement;
const winNewBtn = document.getElementById('winNewBtn') as HTMLButtonElement;
const winMenuBtn = document.getElementById('winMenuBtn') as HTMLButtonElement;

const showToast = createToast(toastEl, 2400);

function isValidCheckpoint(item: unknown): item is Checkpoint {
  if (!item || typeof item !== 'object') return false;
  const cp = item as Record<string, unknown>;
  return (
    typeof cp.id === 'string' &&
    typeof cp.name === 'string' &&
    typeof cp.dateStr === 'string' &&
    typeof cp.difficulty === 'string' &&
    cp.difficulty in DIFFICULTIES &&
    typeof cp.seedNum === 'number' &&
    typeof cp.seedLabel === 'string' &&
    Array.isArray(cp.values) && cp.values.length === 81 &&
    Array.isArray(cp.notes) && cp.notes.length === 81 &&
    Array.isArray(cp.given) && cp.given.length === 81 &&
    Array.isArray(cp.solution) && cp.solution.length === 81 &&
    typeof cp.elapsedTime === 'number' &&
    typeof cp.progress === 'string'
  );
}

function isCheckpointArray(v: unknown): v is Checkpoint[] {
  return Array.isArray(v) && v.every(isValidCheckpoint);
}

function getCheckpoints(): Checkpoint[] {
  return safeGetStorage(STORAGE_KEY, isCheckpointArray, []);
}

function saveCheckpoints(list: Checkpoint[]): void {
  if (!safeSetStorage(STORAGE_KEY, list)) {
    showToast('No se pudo guardar en el almacenamiento local.');
  }
  updateCheckpointButtons();
}

function clearCheckpoints(): void {
  safeRemoveStorage(STORAGE_KEY);
  updateCheckpointButtons();
}

function updateCheckpointButtons(): void {
  const list = getCheckpoints();
  const solved = !state || state.solved;
  createCheckpointBtn.disabled = solved || list.length >= 3;
  gameLoadCheckpointBtn.disabled = list.length === 0;
}

function getInitialPuzzleValues(s: GameState): number[] {
  return s.given.map((g, idx) => (g ? s.solution[idx] : 0));
}

// ============ History ============
function pushHistoryState(): void {
  if (!state) return;
  state.history = state.history.slice(0, state.historyIndex + 1);
  state.history.push({
    values: state.values.slice(),
    notes: state.notes.slice(),
  });
  state.historyIndex = state.history.length - 1;
  updateHistoryButtons();
}

function undoMove(): void {
  if (!state || state.historyIndex <= 0 || state.solved) return;
  state.historyIndex--;
  const prev = state.history[state.historyIndex];
  state.values = prev.values.slice();
  state.notes = prev.notes.slice();
  renderAll();
  updateHistoryButtons();
}

function redoMove(): void {
  if (!state || state.historyIndex >= state.history.length - 1 || state.solved) return;
  state.historyIndex++;
  const next = state.history[state.historyIndex];
  state.values = next.values.slice();
  state.notes = next.notes.slice();
  renderAll();
  updateHistoryButtons();
}

function updateHistoryButtons(): void {
  if (!state || state.solved) {
    undoBtn.disabled = true;
    redoBtn.disabled = true;
    return;
  }
  undoBtn.disabled = state.historyIndex <= 0;
  redoBtn.disabled = state.historyIndex >= state.history.length - 1;
}

// ============ Timer ============
function getElapsedSeconds(): number {
  if (!state) return 0;
  return state.elapsedBeforeLoad + (Date.now() - state.startTime) / 1000;
}

function updateTimerDisplay(): void {
  timerEl.textContent = formatTime(getElapsedSeconds());
}

function startTimer(): void {
  stopTimer();
  updateTimerDisplay();
  timerId = window.setInterval(updateTimerDisplay, 250);
}

function stopTimer(): void {
  if (timerId !== null) {
    clearInterval(timerId);
    timerId = null;
  }
}

// ============ Modals ============
function showConfirmModal(title: string, desc: string, onConfirm: () => void): void {
  confirmTitleEl.textContent = title;
  confirmDescEl.textContent = desc;
  confirmCallback = onConfirm;
  confirmOverlay.classList.add('show');
  confirmCancelBtn.focus();
}

function hideConfirmModal(): void {
  confirmOverlay.classList.remove('show');
  confirmCallback = null;
}

function closeCreateCheckpointModal(): void {
  createCheckpointOverlay.classList.remove('show');
}

function closeLoadCheckpointModal(): void {
  loadCheckpointOverlay.classList.remove('show');
}

function openHelpModal(): void {
  helpModal.classList.add('show');
  helpCloseBtn.focus();
}

function closeHelpModal(): void {
  helpModal.classList.remove('show');
}

function closeAllModals(): void {
  winOverlay.classList.remove('show');
  confirmOverlay.classList.remove('show');
  createCheckpointOverlay.classList.remove('show');
  loadCheckpointOverlay.classList.remove('show');
  helpModal.classList.remove('show');
  confirmCallback = null;
}

// ============ Start Menu ============
function buildMenuDiffDOM(): void {
  menuDiffGrid.innerHTML = '';
  DIFFICULTY_ORDER.forEach((key) => {
    const cfg = DIFFICULTIES[key];
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'diff-vertical-btn';
    b.dataset.key = key;

    const nameSpan = document.createElement('span');
    nameSpan.className = 'diff-name';
    nameSpan.textContent = cfg.label;

    const hintSpan = document.createElement('span');
    hintSpan.className = 'diff-hint';
    hintSpan.textContent = `${cfg.clues} pistas`;

    b.append(nameSpan, hintSpan);
    b.addEventListener('click', () => {
      selectedMenuDifficulty = key;
      updateMenuDiffHighlight();
    });
    menuDiffGrid.appendChild(b);
  });
  updateMenuDiffHighlight();
}

function updateMenuDiffHighlight(): void {
  menuDiffGrid.querySelectorAll('.diff-vertical-btn').forEach((btn) => {
    const b = btn as HTMLButtonElement;
    const active = b.dataset.key === selectedMenuDifficulty;
    b.classList.toggle('active', active);
    b.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
}

function goToMainMenu(): void {
  if (pendingGenTimeout !== null) {
    clearTimeout(pendingGenTimeout);
    pendingGenTimeout = null;
  }
  stopTimer();
  loadingVeil.classList.remove('show');
  clearCheckpoints();
  state = null;
  closeAllModals();
  gameArea.classList.add('hidden');
  startMenu.classList.remove('hidden');
  updateCheckpointButtons();
}

// ============ Board & Keypad ============
function buildBoardDOM(): void {
  boardEl.innerHTML = '';
  cells.length = 0;
  for (let i = 0; i < 81; i++) {
    const r = Math.floor(i / 9);
    const c = i % 9;
    const cell = document.createElement('div');
    cell.className = 'cell';
    cell.dataset.index = String(i);
    cell.dataset.row = String(r);
    cell.dataset.col = String(c);
    cell.setAttribute('role', 'gridcell');
    cell.setAttribute('tabindex', '-1');
    cell.setAttribute('aria-selected', 'false');

    const valueSpan = document.createElement('span');
    valueSpan.className = 'value';

    const notesDiv = document.createElement('div');
    notesDiv.className = 'notes';
    notesDiv.setAttribute('aria-hidden', 'true');
    const noteSpans: HTMLSpanElement[] = [];
    for (let d = 1; d <= 9; d++) {
      const s = document.createElement('span');
      s.textContent = String(d);
      notesDiv.appendChild(s);
      noteSpans.push(s);
    }

    cell.append(valueSpan, notesDiv);
    cell.addEventListener('click', () => selectCell(i));
    boardEl.appendChild(cell);
    cells.push({ el: cell, valueSpan, notesDiv, noteSpans });
  }
}

function buildKeypadDOM(): void {
  keypadEl.innerHTML = '';
  keyButtons.length = 0;
  for (let d = 1; d <= 9; d++) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'key';
    btn.textContent = String(d);
    btn.setAttribute('aria-label', `Dígito ${d}`);
    btn.addEventListener('click', () => {
      placeDigit(d);
      btn.blur();
    });
    keypadEl.appendChild(btn);
    keyButtons.push(btn);
  }
}

function computeConflicts(): Set<number> {
  const next = new Set<number>();
  if (!state) return next;
  const vals = state.values;

  for (let i = 0; i < 81; i++) {
    const v = vals[i];
    if (!v) continue;
    const r = Math.floor(i / 9);
    const c = i % 9;
    const b = boxOf(r, c);
    for (let j = i + 1; j < 81; j++) {
      if (vals[j] !== v) continue;
      const r2 = Math.floor(j / 9);
      const c2 = j % 9;
      if (r2 === r || c2 === c || boxOf(r2, c2) === b) {
        next.add(i);
        next.add(j);
      }
    }
  }
  return next;
}

function renderCell(i: number): void {
  if (!state) return;
  const cd = cells[i];
  const v = state.values[i];
  const isGiven = state.given[i];
  const r = Math.floor(i / 9);
  const c = i % 9;

  cd.el.classList.toggle('given', isGiven);
  cd.el.classList.toggle('user', !isGiven && v !== 0);

  if (v !== 0) {
    cd.valueSpan.textContent = String(v);
    cd.valueSpan.style.display = '';
    cd.notesDiv.style.display = 'none';
  } else {
    cd.valueSpan.textContent = '';
    cd.valueSpan.style.display = 'none';
    cd.notesDiv.style.display = 'grid';
    const mask = state.notes[i];
    for (let d = 1; d <= 9; d++) {
      cd.noteSpans[d - 1].classList.toggle('on', Boolean(mask & (1 << (d - 1))));
    }
  }

  const label = v !== 0
    ? `Fila ${r + 1}, col ${c + 1}: ${v}${isGiven ? ' (fijo)' : ''}`
    : `Fila ${r + 1}, col ${c + 1}: vacía`;
  cd.el.setAttribute('aria-label', label);
}

function updateHighlights(): void {
  if (!state) return;
  const sel = state.selected;
  const selR = sel >= 0 ? Math.floor(sel / 9) : -1;
  const selC = sel >= 0 ? sel % 9 : -1;
  const selB = sel >= 0 ? boxOf(selR, selC) : -1;
  const selV = sel >= 0 ? state.values[sel] : 0;

  for (let i = 0; i < 81; i++) {
    const r = Math.floor(i / 9);
    const c = i % 9;
    const cd = cells[i];
    const isSel = i === sel;
    const isPeer = !isSel && sel >= 0 && (r === selR || c === selC || boxOf(r, c) === selB);
    const isSame = !isSel && selV !== 0 && state.values[i] === selV;

    cd.el.classList.toggle('selected', isSel);
    cd.el.classList.toggle('peer', isPeer);
    cd.el.classList.toggle('same', isSame);
    cd.el.classList.toggle('conflict', conflicts.has(i));
    cd.el.setAttribute('aria-selected', isSel ? 'true' : 'false');
    cd.el.setAttribute('tabindex', isSel || (sel === -1 && i === 0) ? '0' : '-1');
  }
}

function updateProgress(): void {
  if (!state) return;
  let filled = 0;
  for (let i = 0; i < 81; i++) {
    if (state.values[i] !== 0) filled++;
  }
  progressLabelEl.textContent = `${filled} / 81`;
}

function updateKeypadCounts(): void {
  if (!state) return;
  const counts = new Array<number>(10).fill(0);
  for (let i = 0; i < 81; i++) {
    const v = state.values[i];
    if (v !== 0 && !conflicts.has(i)) {
      counts[v]++;
    }
  }
  for (let d = 1; d <= 9; d++) {
    const btn = keyButtons[d - 1];
    const lockOut = state.solved || (!state.notesMode && counts[d] >= 9);
    btn.classList.toggle('used', lockOut && !state.solved);
    btn.disabled = lockOut;
  }
}

function updateNotesButtonUI(): void {
  const on = Boolean(state?.notesMode);
  notesToggleBtn.classList.toggle('active', on);
  notesToggleBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
  notesToggleBtn.textContent = on ? 'Notas: Sí' : 'Notas: No';
  notesToggleBtn.disabled = !state || state.solved;
  eraseBtn.disabled = !state || state.solved;
  restartGameBtn.disabled = !state || state.solved;
}

function renderAll(): void {
  if (!state) return;
  conflicts = computeConflicts();
  for (let i = 0; i < 81; i++) {
    renderCell(i);
  }
  updateHighlights();
  updateProgress();
  updateKeypadCounts();
  updateNotesButtonUI();
}

function selectCell(i: number): void {
  if (!state || state.solved || isAnyOverlayOpen()) return;
  state.selected = i;
  updateHighlights();
}

function clearPeerNotes(pos: number, digit: number): void {
  if (!state) return;
  const r = Math.floor(pos / 9);
  const c = pos % 9;
  const b = boxOf(r, c);
  const bit = 1 << (digit - 1);
  for (let j = 0; j < 81; j++) {
    if (state.values[j] !== 0) continue;
    const r2 = Math.floor(j / 9);
    const c2 = j % 9;
    if (r2 === r || c2 === c || boxOf(r2, c2) === b) {
      state.notes[j] &= ~bit;
    }
  }
}

function placeDigit(d: number): void {
  if (!state || state.solved || state.selected < 0 || isAnyOverlayOpen()) return;
  const i = state.selected;
  if (state.given[i]) return;

  if (state.notesMode) {
    if (state.values[i] !== 0) {
      showToast('Borra el número para añadir notas.');
      return;
    }
    state.notes[i] ^= (1 << (d - 1));
    renderCell(i);
    updateHighlights();
    pushHistoryState();
    return;
  }

  if (state.values[i] === d) {
    state.values[i] = 0;
  } else {
    state.values[i] = d;
    state.notes[i] = 0;
    clearPeerNotes(i, d);
  }

  renderAll();
  pushHistoryState();
  checkWin();
}

function eraseCell(): void {
  if (!state || state.solved || state.selected < 0 || isAnyOverlayOpen()) return;
  const i = state.selected;
  if (state.given[i]) return;
  if (state.values[i] === 0 && state.notes[i] === 0) return;
  state.values[i] = 0;
  state.notes[i] = 0;
  renderAll();
  pushHistoryState();
}

function toggleNotesMode(): void {
  if (!state || state.solved) return;
  state.notesMode = !state.notesMode;
  updateNotesButtonUI();
  updateKeypadCounts();
}

function checkWin(): void {
  if (!state || state.solved) return;
  for (let i = 0; i < 81; i++) {
    if (state.values[i] === 0 || conflicts.has(i)) return;
  }
  state.solved = true;
  stopTimer();
  updateTimerDisplay();
  updateHistoryButtons();
  updateCheckpointButtons();
  updateNotesButtonUI();
  updateKeypadCounts();

  const elapsed = formatTime(getElapsedSeconds());
  winStatsEl.textContent = `Completado en ${elapsed} (${DIFFICULTIES[state.difficulty].label}, semilla #${state.seedLabel}).`;
  winOverlay.classList.add('show');
}

// ============ Game Lifecycle ============
function newGame(diffKey: DifficultyKey, seedNum: number, seedLabel: string): void {
  if (pendingGenTimeout !== null) {
    clearTimeout(pendingGenTimeout);
    pendingGenTimeout = null;
  }
  stopTimer();
  closeAllModals();
  clearCheckpoints();

  startMenu.classList.add('hidden');
  gameArea.classList.remove('hidden');
  loadingVeil.classList.add('show');
  seedLabelEl.textContent = `#${seedLabel}`;
  diffTagEl.textContent = DIFFICULTIES[diffKey].label;
  timerEl.textContent = '00:00';
  progressLabelEl.textContent = '0 / 81';

  pendingGenTimeout = window.setTimeout(() => {
    pendingGenTimeout = null;
    const { solved, puzzle } = buildPuzzle(seedNum, diffKey);
    const given = puzzle.map((v) => v !== 0);
    state = {
      seedNum,
      seedLabel,
      difficulty: diffKey,
      solution: solved,
      given,
      values: puzzle.slice(),
      notes: new Array<number>(81).fill(0),
      selected: puzzle.findIndex((v) => v === 0),
      notesMode: false,
      solved: false,
      startTime: Date.now(),
      elapsedBeforeLoad: 0,
      history: [{ values: puzzle.slice(), notes: new Array<number>(81).fill(0) }],
      historyIndex: 0,
    };

    loadingVeil.classList.remove('show');
    renderAll();
    updateHistoryButtons();
    updateCheckpointButtons();
    startTimer();
  }, 20);
}

function restartCurrentPuzzle(): void {
  if (!state || state.solved) return;
  const fresh = getInitialPuzzleValues(state);
  state.values = fresh.slice();
  state.notes = new Array<number>(81).fill(0);
  state.selected = fresh.findIndex((v) => v === 0);
  state.notesMode = false;
  state.startTime = Date.now();
  state.elapsedBeforeLoad = 0;
  state.history = [{ values: fresh.slice(), notes: new Array<number>(81).fill(0) }];
  state.historyIndex = 0;
  renderAll();
  updateHistoryButtons();
  updateCheckpointButtons();
  startTimer();
  showToast('Tablero reiniciado.');
}

// ============ Checkpoints UI ============
function openSaveCheckpointModal(): void {
  if (!state || state.solved) return;
  const list = getCheckpoints();
  if (list.length >= 3) {
    showToast('Ya tienes 3 checkpoints. Elimina uno antes de guardar.');
    return;
  }
  checkpointNameInput.value = `Checkpoint ${list.length + 1}`;
  createCheckpointOverlay.classList.add('show');
  checkpointNameInput.focus();
  checkpointNameInput.select();
}

function saveCurrentCheckpoint(): void {
  if (!state || state.solved) return;
  const name = checkpointNameInput.value.trim();
  if (!name) {
    showToast('Escribe un nombre para el checkpoint.');
    return;
  }
  const list = getCheckpoints();
  if (list.length >= 3) {
    showToast('Límite de 3 checkpoints alcanzado.');
    return;
  }
  const filled = state.values.filter((v) => v !== 0).length;
  const cp: Checkpoint = {
    id: `${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    name,
    dateStr: new Date().toLocaleString('es-ES', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }),
    difficulty: state.difficulty,
    seedNum: state.seedNum,
    seedLabel: state.seedLabel,
    values: state.values.slice(),
    notes: state.notes.slice(),
    given: state.given.slice(),
    solution: state.solution.slice(),
    elapsedTime: getElapsedSeconds(),
    progress: `${filled} / 81`,
  };
  list.push(cp);
  saveCheckpoints(list);
  closeCreateCheckpointModal();
  showToast(`Checkpoint "${name}" guardado.`);
}

function renderCheckpointList(): void {
  const list = getCheckpoints();
  checkpointListEl.innerHTML = '';
  if (list.length === 0) {
    closeLoadCheckpointModal();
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
    metaEl.textContent = `${DIFFICULTIES[cp.difficulty].label} · ${cp.progress} · ${formatTime(cp.elapsedTime)}`;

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
      showConfirmModal(
        '¿Cargar checkpoint?',
        `Se restaurará "${cp.name}" (${cp.progress}).`,
        () => performLoadCheckpoint(cp)
      );
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn ghost';
    delBtn.textContent = 'Borrar';
    delBtn.addEventListener('click', () => {
      showConfirmModal(
        '¿Borrar checkpoint?',
        `Se eliminará permanentemente "${cp.name}".`,
        () => performDeleteCheckpoint(cp.id)
      );
    });

    actions.append(loadBtn, delBtn);
    card.append(info, actions);
    checkpointListEl.appendChild(card);
  }
}

function openLoadCheckpointModal(): void {
  const list = getCheckpoints();
  if (list.length === 0) {
    showToast('No hay checkpoints guardados.');
    return;
  }
  renderCheckpointList();
  loadCheckpointOverlay.classList.add('show');
  closeLoadCheckpointBtn.focus();
}

function performLoadCheckpoint(cp: Checkpoint): void {
  closeLoadCheckpointModal();
  state = {
    seedNum: cp.seedNum,
    seedLabel: cp.seedLabel,
    difficulty: cp.difficulty,
    solution: cp.solution.slice(),
    given: cp.given.slice(),
    values: cp.values.slice(),
    notes: cp.notes.slice(),
    selected: cp.values.findIndex((v) => v === 0),
    notesMode: false,
    solved: false,
    startTime: Date.now(),
    elapsedBeforeLoad: cp.elapsedTime,
    history: [{ values: cp.values.slice(), notes: cp.notes.slice() }],
    historyIndex: 0,
  };
  seedLabelEl.textContent = `#${cp.seedLabel}`;
  diffTagEl.textContent = DIFFICULTIES[cp.difficulty].label;
  renderAll();
  updateHistoryButtons();
  updateCheckpointButtons();
  startTimer();
  showToast(`Checkpoint "${cp.name}" cargado.`);
}

function performDeleteCheckpoint(id: string): void {
  const next = getCheckpoints().filter((cp) => cp.id !== id);
  saveCheckpoints(next);
  if (next.length === 0) {
    checkpointListEl.innerHTML = '';
    closeLoadCheckpointModal();
  } else {
    renderCheckpointList();
  }
  showToast('Checkpoint eliminado.');
}

// ============ Keyboard ============
function handleKeyDown(e: KeyboardEvent): void {
  if (e.key === 'Escape') {
    if (helpModal.classList.contains('show')) {
      closeHelpModal();
      e.preventDefault();
    } else if (confirmOverlay.classList.contains('show')) {
      hideConfirmModal();
      e.preventDefault();
    } else if (createCheckpointOverlay.classList.contains('show')) {
      closeCreateCheckpointModal();
      e.preventDefault();
    } else if (loadCheckpointOverlay.classList.contains('show')) {
      closeLoadCheckpointModal();
      e.preventDefault();
    }
    return;
  }

  const active = document.activeElement;
  if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) return;
  if (isAnyOverlayOpen() || !state || state.solved) return;

  if (e.ctrlKey || e.metaKey) {
    const low = e.key.toLowerCase();
    if (low === 'z' && !e.shiftKey) {
      e.preventDefault();
      undoMove();
    } else if (low === 'y' || (low === 'z' && e.shiftKey)) {
      e.preventDefault();
      redoMove();
    }
    return;
  }
  if (e.altKey) return;

  if (e.key >= '1' && e.key <= '9') {
    placeDigit(parseInt(e.key, 10));
    e.preventDefault();
  } else if (e.key === 'Backspace' || e.key === 'Delete' || e.key === '0') {
    eraseCell();
    e.preventDefault();
  } else if (e.key === 'n' || e.key === 'N') {
    toggleNotesMode();
    e.preventDefault();
  } else if (
    e.key === 'ArrowUp' ||
    e.key === 'ArrowDown' ||
    e.key === 'ArrowLeft' ||
    e.key === 'ArrowRight'
  ) {
    e.preventDefault();
    let idx = state.selected >= 0 ? state.selected : 0;
    const r = Math.floor(idx / 9);
    const c = idx % 9;
    if (e.key === 'ArrowUp' && r > 0) idx -= 9;
    if (e.key === 'ArrowDown' && r < 8) idx += 9;
    if (e.key === 'ArrowLeft' && c > 0) idx -= 1;
    if (e.key === 'ArrowRight' && c < 8) idx += 1;
    selectCell(idx);
    cells[idx]?.el.focus();
  }
}

// ============ Event Binding ============
function startFromMenu(): void {
  const raw = menuSeedInput.value.trim();
  const label = raw || String(randomSeed());
  newGame(selectedMenuDifficulty, parseSeed(label), label);
}

startGameBtn.addEventListener('click', startFromMenu);
menuSeedInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !startMenu.classList.contains('hidden') && !isAnyOverlayOpen()) {
    e.preventDefault();
    startFromMenu();
  }
});

checkpointNameInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    saveCurrentCheckpoint();
  }
});

notesToggleBtn.addEventListener('click', toggleNotesMode);
eraseBtn.addEventListener('click', eraseCell);
undoBtn.addEventListener('click', undoMove);
redoBtn.addEventListener('click', redoMove);
createCheckpointBtn.addEventListener('click', openSaveCheckpointModal);
gameLoadCheckpointBtn.addEventListener('click', openLoadCheckpointModal);
saveCheckpointBtn.addEventListener('click', saveCurrentCheckpoint);
cancelCreateCheckpointBtn.addEventListener('click', closeCreateCheckpointModal);
closeLoadCheckpointBtn.addEventListener('click', closeLoadCheckpointModal);

confirmOkBtn.addEventListener('click', () => {
  const cb = confirmCallback;
  hideConfirmModal();
  if (cb) cb();
});
confirmCancelBtn.addEventListener('click', hideConfirmModal);

menuHelpBtn.addEventListener('click', openHelpModal);
helpBtn.addEventListener('click', openHelpModal);
helpCloseBtn.addEventListener('click', closeHelpModal);

restartGameBtn.addEventListener('click', () => {
  if (!state || state.solved) return;
  showConfirmModal(
    '¿Reiniciar tablero?',
    'Se volverá al inicio del sudoku actual.',
    restartCurrentPuzzle
  );
});

exitToMenuBtn.addEventListener('click', () => {
  if (!state || state.solved) {
    goToMainMenu();
    return;
  }
  showConfirmModal(
    '¿Salir al menú?',
    'Se perderá el progreso de la partida actual.',
    goToMainMenu
  );
});

winNewBtn.addEventListener('click', () => {
  const nextSeed = String(randomSeed());
  newGame(selectedMenuDifficulty, parseSeed(nextSeed), nextSeed);
});
winMenuBtn.addEventListener('click', goToMainMenu);

bindModalDismiss(helpModal, closeHelpModal);
bindModalDismiss(confirmOverlay, hideConfirmModal);
bindModalDismiss(createCheckpointOverlay, closeCreateCheckpointModal);
bindModalDismiss(loadCheckpointOverlay, closeLoadCheckpointModal);

window.addEventListener('keydown', handleKeyDown);

// Deselect cell only when clicking empty space outside board/controls/overlays
document.addEventListener('click', (e) => {
  if (!state || state.solved || isAnyOverlayOpen()) return;
  const target = e.target as HTMLElement;
  if (target.closest('#board') || target.closest('.controls') || target.closest('.overlay')) {
    return;
  }
  state.selected = -1;
  updateHighlights();
});

// Init
createHeader({ showBackButton: true, title: 'Sudoku' });
buildMenuDiffDOM();
buildBoardDOM();
buildKeypadDOM();
updateCheckpointButtons();
