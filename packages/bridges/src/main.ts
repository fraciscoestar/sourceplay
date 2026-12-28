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
  BridgesHint,
  BridgesPuzzle,
  DIFFICULTIES,
  DIFF_ORDER,
  DifficultyKey,
  analyzeBridges,
  canIncrementEdge,
  generateBridgesPuzzle,
  getBridgesHint,
} from './core';
import { parseSeed, randomSeed } from './rng';

interface HistoryEntry {
  counts: number[];
}

interface GameState {
  seedNum: number;
  seedLabel: string;
  difficulty: DifficultyKey;
  puzzle: BridgesPuzzle;
  counts: number[];
  selectedIsland: number | null;
  solved: boolean;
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
  counts: number[];
  elapsedTime: number;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const STORAGE_KEY = 'sourceplay-bridges-checkpoints';
const MAX_HISTORY = 200;
const ISLAND_RADIUS = 0.36;
const DOUBLE_OFFSET = 0.088;

let state: GameState | null = null;
let selectedDifficulty: DifficultyKey = 'medio';
let timerInterval: number | null = null;
let pendingGenTimeout: number | null = null;
let confirmCallback: (() => void) | null = null;
let activeHint: BridgesHint | null = null;
let conflictEdgeId: number | null = null;
let conflictTimer: number | null = null;
let disconnectedWarned = false;

let dragFromIsland: number | null = null;
let dragMoved = false;
let dragPointerId: number | null = null;
let dragStartPt: { x: number; y: number } | null = null;

let edgeGroups: SVGGElement[] = [];
let bridgeLinesLayers: SVGGElement[] = [];
let islandGroups: SVGGElement[] = [];
let hintLayerEl: SVGGElement | null = null;
let dragLineEl: SVGLineElement | null = null;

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
const islandsLabelEl = document.getElementById('islandsLabel') as HTMLElement;
const bridgesLabelEl = document.getElementById('bridgesLabel') as HTMLElement;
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
const showToast = createToast(toastEl, 2600);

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

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {}
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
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
  if (!Array.isArray(c.counts) || !c.counts.every((n) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 2)) return false;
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

function cancelTimers(): void {
  if (pendingGenTimeout !== null) {
    clearTimeout(pendingGenTimeout);
    pendingGenTimeout = null;
  }
  if (conflictTimer !== null) {
    clearTimeout(conflictTimer);
    conflictTimer = null;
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
  createCpOverlayEl.classList.remove('show');
  loadCpOverlayEl.classList.remove('show');
  winOverlayEl.classList.remove('show');
}

// ─────────────────────────────────────────────
// SVG Rendering
// ─────────────────────────────────────────────

function buildBoardSvg(): void {
  if (!state) return;
  const { puzzle } = state;
  const { size, islands, edges } = puzzle;

  boardSvgEl.innerHTML = '';
  boardSvgEl.setAttribute('viewBox', `-0.6 -0.6 ${size + 0.2} ${size + 0.2}`);

  // Subtle paper grid dots
  const bgLayer = svgEl('g');
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      bgLayer.appendChild(svgEl('circle', { cx: c, cy: r, r: 0.045, class: 'br-grid-dot' }));
    }
  }
  boardSvgEl.appendChild(bgLayer);

  // Edges layer
  const edgesLayer = svgEl('g');
  edgeGroups = [];
  bridgeLinesLayers = [];

  for (const e of edges) {
    const ia = islands[e.a];
    const ib = islands[e.b];
    const g = svgEl('g', { class: 'br-edge-group', 'data-edge-id': String(e.id) });

    g.appendChild(svgEl('line', {
      x1: ia.c,
      y1: ia.r,
      x2: ib.c,
      y2: ib.r,
      class: 'br-edge-hit',
      'data-edge-id': String(e.id),
    }));

    const linesGroup = svgEl('g');
    g.appendChild(linesGroup);
    edgesLayer.appendChild(g);
    edgeGroups.push(g);
    bridgeLinesLayers.push(linesGroup);
  }
  boardSvgEl.appendChild(edgesLayer);

  // Drag preview & Hint layers
  dragLineEl = svgEl('line', { class: 'br-drag-line hidden' });
  boardSvgEl.appendChild(dragLineEl);

  hintLayerEl = svgEl('g');
  boardSvgEl.appendChild(hintLayerEl);

  // Islands layer
  const islandsLayer = svgEl('g');
  islandGroups = [];

  for (const isl of islands) {
    const g = svgEl('g', {
      class: 'br-island',
      'data-island-id': String(isl.id),
      transform: `translate(${isl.c}, ${isl.r})`,
    });

    g.appendChild(svgEl('circle', { cx: 0, cy: 0, r: ISLAND_RADIUS + 0.09, class: 'br-island-halo' }));
    g.appendChild(svgEl('circle', { cx: 0, cy: 0, r: ISLAND_RADIUS, class: 'br-island-body' }));
    const txt = svgEl('text', { x: 0, y: 0, class: 'br-island-text' });
    txt.textContent = String(isl.target);
    g.appendChild(txt);

    islandsLayer.appendChild(g);
    islandGroups.push(g);
  }
  boardSvgEl.appendChild(islandsLayer);

  syncBoard();
}

function renderBridgeLines(edgeId: number, count: number): void {
  if (!state) return;
  const layer = bridgeLinesLayers[edgeId];
  layer.innerHTML = '';
  if (count === 0) return;

  const ed = state.puzzle.edges[edgeId];
  const ia = state.puzzle.islands[ed.a];
  const ib = state.puzzle.islands[ed.b];

  if (count === 1) {
    layer.appendChild(svgEl('line', { x1: ia.c, y1: ia.r, x2: ib.c, y2: ib.r, class: 'br-bridge-line' }));
  } else {
    const ox = ed.orientation === 'v' ? DOUBLE_OFFSET : 0;
    const oy = ed.orientation === 'h' ? DOUBLE_OFFSET : 0;
    layer.appendChild(svgEl('line', { x1: ia.c - ox, y1: ia.r - oy, x2: ib.c - ox, y2: ib.r - oy, class: 'br-bridge-line' }));
    layer.appendChild(svgEl('line', { x1: ia.c + ox, y1: ia.r + oy, x2: ib.c + ox, y2: ib.r + oy, class: 'br-bridge-line' }));
  }
}

function syncBoard(): void {
  if (!state) return;
  const { puzzle, counts, selectedIsland } = state;
  const analysis = analyzeBridges(puzzle, counts);

  // Determine valid neighbor islands of selected island
  const neighbors = new Set<number>();
  if (selectedIsland !== null) {
    for (const eid of puzzle.islandEdges[selectedIsland]) {
      const ed = puzzle.edges[eid];
      neighbors.add(ed.a === selectedIsland ? ed.b : ed.a);
    }
  }

  for (let i = 0; i < puzzle.islands.length; i++) {
    const g = islandGroups[i];
    g.classList.toggle('satisfied', analysis.satisfied[i]);
    g.classList.toggle('overloaded', analysis.overloaded[i]);
    g.classList.toggle('selected', i === selectedIsland);
    g.classList.toggle('neighbor', neighbors.has(i));
  }

  for (let e = 0; e < puzzle.edges.length; e++) {
    const ed = puzzle.edges[e];
    const g = edgeGroups[e];
    renderBridgeLines(e, counts[e]);
    const settled = counts[e] > 0 && analysis.satisfied[ed.a] && analysis.satisfied[ed.b];
    g.classList.toggle('settled', settled);
    g.classList.toggle('conflict', conflictEdgeId === e);
  }

  if (hintLayerEl) {
    hintLayerEl.innerHTML = '';
    if (activeHint) {
      const ed = puzzle.edges[activeHint.edgeId];
      const ia = puzzle.islands[ed.a];
      const ib = puzzle.islands[ed.b];
      hintLayerEl.appendChild(svgEl('line', {
        x1: ia.c,
        y1: ia.r,
        x2: ib.c,
        y2: ib.r,
        class: activeHint.action === 'remove' ? 'br-hint-line remove' : 'br-hint-line',
      }));
    }
  }

  islandsLabelEl.textContent = `Islas: ${analysis.satisfiedCount}/${puzzle.islands.length}`;
  bridgesLabelEl.textContent = `Puentes: ${analysis.totalBridges}`;
  undoBtnEl.disabled = state.solved || state.historyIndex <= 0;
  redoBtnEl.disabled = state.solved || state.historyIndex >= state.history.length - 1;
  hintBtnEl.disabled = state.solved;
  updateCheckpointButtons();

  if (analysis.satisfiedCount === puzzle.islands.length && !analysis.isConnected && !analysis.hasCrossing) {
    if (!disconnectedWarned) {
      disconnectedWarned = true;
      showToast('Todas las islas están completas, pero deben formar un único grupo conectado.');
    }
  } else {
    disconnectedWarned = false;
  }
}

// ─────────────────────────────────────────────
// Game Logic
// ─────────────────────────────────────────────

function pushHistory(): void {
  if (!state) return;
  if (state.historyIndex < state.history.length - 1) {
    state.history = state.history.slice(0, state.historyIndex + 1);
  }
  state.history.push({ counts: state.counts.slice() });
  if (state.history.length > MAX_HISTORY) {
    state.history.shift();
  } else {
    state.historyIndex++;
  }
}

function flashConflict(crossingEdgeId: number): void {
  conflictEdgeId = crossingEdgeId;
  if (conflictTimer !== null) clearTimeout(conflictTimer);
  syncBoard();
  conflictTimer = window.setTimeout(() => {
    conflictTimer = null;
    conflictEdgeId = null;
    syncBoard();
  }, 650);
}

function cycleEdge(edgeId: number, reverse: boolean = false): void {
  if (!state || state.solved) return;
  if (edgeId < 0 || edgeId >= state.counts.length) return;

  const check = canIncrementEdge(state.puzzle, state.counts, edgeId, reverse);
  if (!check.ok) {
    flashConflict(check.crossingEdgeId);
    showToast('No se pueden cruzar puentes.');
    return;
  }

  state.counts[edgeId] = check.nextCount;
  activeHint = null;
  pushHistory();

  const analysis = analyzeBridges(state.puzzle, state.counts);
  if (analysis.isSolved) {
    state.solved = true;
    state.selectedIsland = null;
    stopTimer();
    syncBoard();
    showWinModal(analysis.totalBridges);
    return;
  }

  syncBoard();
}

function findEdgeBetween(a: number, b: number): number {
  if (!state) return -1;
  for (const eid of state.puzzle.islandEdges[a]) {
    const ed = state.puzzle.edges[eid];
    if ((ed.a === a && ed.b === b) || (ed.a === b && ed.b === a)) return eid;
  }
  return -1;
}

function findNeighborInDir(islandId: number, dr: number, dc: number): number {
  if (!state) return -1;
  const cur = state.puzzle.islands[islandId];
  let best = -1;
  let bestDist = Infinity;
  for (const eid of state.puzzle.islandEdges[islandId]) {
    const ed = state.puzzle.edges[eid];
    const otherId = ed.a === islandId ? ed.b : ed.a;
    const other = state.puzzle.islands[otherId];
    const vr = other.r - cur.r;
    const vc = other.c - cur.c;
    if (dr < 0 && vr < 0 && vc === 0 && -vr < bestDist) { bestDist = -vr; best = otherId; }
    else if (dr > 0 && vr > 0 && vc === 0 && vr < bestDist) { bestDist = vr; best = otherId; }
    else if (dc < 0 && vc < 0 && vr === 0 && -vc < bestDist) { bestDist = -vc; best = otherId; }
    else if (dc > 0 && vc > 0 && vr === 0 && vc < bestDist) { bestDist = vc; best = otherId; }
  }
  return best;
}

function findNearestIslandInDir(islandId: number, dr: number, dc: number): number {
  const direct = findNeighborInDir(islandId, dr, dc);
  if (direct !== -1) return direct;
  if (!state) return -1;
  const cur = state.puzzle.islands[islandId];
  let best = -1;
  let bestScore = Infinity;
  for (const other of state.puzzle.islands) {
    if (other.id === islandId) continue;
    const vr = other.r - cur.r;
    const vc = other.c - cur.c;
    const proj = vr * dr + vc * dc;
    if (proj <= 0) continue;
    const perp = Math.abs(vr * dc - vc * dr);
    const score = proj + perp * 1.4;
    if (score < bestScore) {
      bestScore = score;
      best = other.id;
    }
  }
  return best;
}

function undoMove(): void {
  if (!state || state.solved || state.historyIndex <= 0) return;
  state.historyIndex--;
  state.counts = state.history[state.historyIndex].counts.slice();
  activeHint = null;
  syncBoard();
}

function redoMove(): void {
  if (!state || state.solved || state.historyIndex >= state.history.length - 1) return;
  state.historyIndex++;
  state.counts = state.history[state.historyIndex].counts.slice();
  activeHint = null;
  syncBoard();
}

function showHint(): void {
  if (!state || state.solved) return;
  const hint = getBridgesHint(state.puzzle, state.counts);
  if (!hint) {
    showToast('No hay más pistas disponibles.');
    return;
  }
  activeHint = hint;
  syncBoard();
  if (hint.action === 'remove') {
    showToast('Pista: retira el puente marcado en rojo.');
  } else if (hint.action === 'add2') {
    showToast('Pista: añade un puente doble en la línea marcada.');
  } else {
    showToast('Pista: añade un puente en la línea marcada.');
  }
}

function showWinModal(totalBridges: number): void {
  if (!state) return;
  const elapsed = formatTime(getElapsedSeconds());
  winStatsEl.textContent = `Completado en ${elapsed} conectando ${state.puzzle.islands.length} islas con ${totalBridges} puentes.`;
  winOptimalStatsEl.textContent = 'Solución única verificada matemáticamente.';
  winOverlayEl.classList.add('show');
}

function startNewGame(diff: DifficultyKey, seedInput: string): void {
  cancelTimers();
  stopTimer();
  closeAllModals();
  activeHint = null;
  conflictEdgeId = null;
  disconnectedWarned = false;
  clearCheckpoints();

  const clean = seedInput.trim();
  const seedNum = clean.length > 0 ? parseSeed(clean) : randomSeed();
  const seedLabel = clean.length > 0 ? clean : `#${seedNum}`;
  const cfg = DIFFICULTIES[diff];

  startMenuEl.classList.add('hidden');
  gameAreaEl.classList.remove('hidden');
  seedLabelEl.textContent = seedLabel;
  diffTagEl.textContent = `${cfg.label.toUpperCase()} · ${cfg.sub}`;
  loadingVeilEl.classList.add('show');

  pendingGenTimeout = window.setTimeout(() => {
    pendingGenTimeout = null;
    const puzzle = generateBridgesPuzzle(seedNum, diff);
    const emptyCounts = new Array<number>(puzzle.edges.length).fill(0);
    state = {
      seedNum,
      seedLabel,
      difficulty: diff,
      puzzle,
      counts: emptyCounts,
      selectedIsland: null,
      solved: false,
      startTime: Date.now(),
      elapsedBeforeLoad: 0,
      history: [{ counts: emptyCounts.slice() }],
      historyIndex: 0,
    };
    loadingVeilEl.classList.remove('show');
    buildBoardSvg();
    startTimer();
  }, 20);
}

function restartCurrentGame(): void {
  if (!state) return;
  cancelTimers();
  activeHint = null;
  conflictEdgeId = null;
  disconnectedWarned = false;
  state.counts = new Array<number>(state.puzzle.edges.length).fill(0);
  state.selectedIsland = null;
  state.solved = false;
  state.elapsedBeforeLoad = 0;
  state.history = [{ counts: state.counts.slice() }];
  state.historyIndex = 0;
  winOverlayEl.classList.remove('show');
  syncBoard();
  startTimer();
}

function exitToMenu(): void {
  cancelTimers();
  stopTimer();
  closeAllModals();
  activeHint = null;
  conflictEdgeId = null;
  state = null;
  gameAreaEl.classList.add('hidden');
  startMenuEl.classList.remove('hidden');
}

// ─────────────────────────────────────────────
// Checkpoints
// ─────────────────────────────────────────────

function openCreateCheckpointModal(): void {
  if (!state || state.solved) return;
  const list = getCheckpoints();
  if (list.length >= 3) {
    showToast('Ya tienes 3 checkpoints guardados.');
    return;
  }
  cpNameInputEl.value = `Punto ${list.length + 1}`;
  createCpOverlayEl.classList.add('show');
  cpNameInputEl.focus();
  cpNameInputEl.select();
}

function handleSaveCheckpoint(): void {
  if (!state || state.solved) return;
  const list = getCheckpoints();
  if (list.length >= 3) return;
  const name = cpNameInputEl.value.trim().slice(0, 20) || `Punto ${list.length + 1}`;
  list.push({
    id: Date.now(),
    name,
    dateStr: new Date().toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }),
    seedNum: state.seedNum,
    seedLabel: state.seedLabel,
    difficulty: state.difficulty,
    counts: state.counts.slice(),
    elapsedTime: getElapsedSeconds(),
  });
  saveCheckpoints(list);
  createCpOverlayEl.classList.remove('show');
  showToast(`Checkpoint «${name}» guardado.`);
}

function renderCheckpointList(): void {
  const list = getCheckpoints();
  cpListEl.innerHTML = '';
  if (list.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'checkpoint-empty';
    empty.textContent = 'No hay checkpoints guardados.';
    cpListEl.appendChild(empty);
    return;
  }

  for (const cp of list) {
    const item = document.createElement('div');
    item.className = 'checkpoint-item';

    const info = document.createElement('div');
    info.className = 'checkpoint-info';
    const title = document.createElement('div');
    title.className = 'checkpoint-name';
    title.textContent = cp.name;
    const totalB = cp.counts.reduce((a, b) => a + b, 0);
    const meta = document.createElement('div');
    meta.className = 'checkpoint-meta';
    meta.textContent = `${DIFFICULTIES[cp.difficulty].label} · ${totalB} puentes · ${formatTime(cp.elapsedTime)} · ${cp.dateStr}`;
    info.appendChild(title);
    info.appendChild(meta);

    const actions = document.createElement('div');
    actions.className = 'checkpoint-actions';

    const loadBtn = document.createElement('button');
    loadBtn.type = 'button';
    loadBtn.className = 'btn primary';
    loadBtn.textContent = 'Cargar';
    loadBtn.addEventListener('click', () => loadCheckpoint(cp));

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn ghost';
    delBtn.textContent = 'Borrar';
    delBtn.addEventListener('click', () => {
      const next = getCheckpoints().filter((x) => x.id !== cp.id);
      saveCheckpoints(next);
      renderCheckpointList();
    });

    actions.appendChild(loadBtn);
    actions.appendChild(delBtn);
    item.appendChild(info);
    item.appendChild(actions);
    cpListEl.appendChild(item);
  }
}

function loadCheckpoint(cp: Checkpoint): void {
  if (!state) return;
  if (cp.seedNum !== state.seedNum || cp.difficulty !== state.difficulty || cp.counts.length !== state.puzzle.edges.length) {
    showToast('Este checkpoint pertenece a otra partida.');
    return;
  }
  state.counts = cp.counts.slice();
  state.elapsedBeforeLoad = cp.elapsedTime;
  state.solved = false;
  state.selectedIsland = null;
  state.history = [{ counts: cp.counts.slice() }];
  state.historyIndex = 0;
  activeHint = null;
  loadCpOverlayEl.classList.remove('show');
  syncBoard();
  startTimer();
  showToast(`Checkpoint «${cp.name}» cargado.`);
}

// ─────────────────────────────────────────────
// Pointer Drag, Click & Keyboard
// ─────────────────────────────────────────────

function clientToSvg(clientX: number, clientY: number): { x: number; y: number } {
  const rect = boardSvgEl.getBoundingClientRect();
  const vb = boardSvgEl.viewBox.baseVal;
  const x = vb.x + ((clientX - rect.left) / Math.max(1, rect.width)) * vb.width;
  const y = vb.y + ((clientY - rect.top) / Math.max(1, rect.height)) * vb.height;
  return { x, y };
}

function getIslandIdFromTarget(target: EventTarget | null): number {
  if (!(target instanceof Element)) return -1;
  const g = target.closest('.br-island');
  if (!g) return -1;
  const raw = g.getAttribute('data-island-id');
  return raw !== null ? Number(raw) : -1;
}

function getEdgeIdFromTarget(target: EventTarget | null): number {
  if (!(target instanceof Element)) return -1;
  const g = target.closest('.br-edge-group');
  if (!g) return -1;
  const raw = g.getAttribute('data-edge-id');
  return raw !== null ? Number(raw) : -1;
}

boardSvgEl.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  if (!state || state.solved) return;
  const eid = getEdgeIdFromTarget(e.target);
  if (eid !== -1) cycleEdge(eid, true);
});

boardSvgEl.addEventListener('pointerdown', (e) => {
  if (!state || state.solved || e.button === 2) return;
  const islId = getIslandIdFromTarget(e.target);
  if (islId !== -1) {
    dragFromIsland = islId;
    dragMoved = false;
    dragPointerId = e.pointerId;
    dragStartPt = clientToSvg(e.clientX, e.clientY);
    boardSvgEl.setPointerCapture(e.pointerId);
    return;
  }

  const eid = getEdgeIdFromTarget(e.target);
  if (eid !== -1) {
    state.selectedIsland = null;
    cycleEdge(eid, false);
  } else {
    state.selectedIsland = null;
    syncBoard();
  }
});

boardSvgEl.addEventListener('pointermove', (e) => {
  if (!state || dragFromIsland === null || e.pointerId !== dragPointerId || !dragStartPt) return;
  const pt = clientToSvg(e.clientX, e.clientY);
  const dx = pt.x - dragStartPt.x;
  const dy = pt.y - dragStartPt.y;
  if (Math.hypot(dx, dy) > 0.25) dragMoved = true;

  if (dragMoved && dragLineEl) {
    const ia = state.puzzle.islands[dragFromIsland];
    dragLineEl.setAttribute('x1', String(ia.c));
    dragLineEl.setAttribute('y1', String(ia.r));
    dragLineEl.setAttribute('x2', String(pt.x));
    dragLineEl.setAttribute('y2', String(pt.y));
    dragLineEl.classList.remove('hidden');
  }
});

boardSvgEl.addEventListener('pointerup', (e) => {
  if (!state || dragFromIsland === null || e.pointerId !== dragPointerId) return;
  const from = dragFromIsland;
  const wasDrag = dragMoved;
  const start = dragStartPt;
  dragFromIsland = null;
  dragPointerId = null;
  dragStartPt = null;
  if (dragLineEl) dragLineEl.classList.add('hidden');

  if (wasDrag && start) {
    // Check if dropped on another island or dragged clearly in a cardinal direction
    const dropEl = document.elementFromPoint(e.clientX, e.clientY);
    const targetIsl = getIslandIdFromTarget(dropEl);
    if (targetIsl !== -1 && targetIsl !== from) {
      const eid = findEdgeBetween(from, targetIsl);
      if (eid !== -1) {
        state.selectedIsland = null;
        cycleEdge(eid, false);
        return;
      }
    }

    const pt = clientToSvg(e.clientX, e.clientY);
    const dx = pt.x - start.x;
    const dy = pt.y - start.y;
    if (Math.hypot(dx, dy) >= 0.45) {
      const dr = Math.abs(dy) > Math.abs(dx) ? (dy > 0 ? 1 : -1) : 0;
      const dc = Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 1 : -1) : 0;
      const nb = findNeighborInDir(from, dr, dc);
      if (nb !== -1) {
        const eid = findEdgeBetween(from, nb);
        if (eid !== -1) {
          state.selectedIsland = null;
          cycleEdge(eid, false);
          return;
        }
      }
    }
    return;
  }

  // Short click on island: connect with selected island if aligned, else select it
  if (state.selectedIsland !== null && state.selectedIsland !== from) {
    const eid = findEdgeBetween(state.selectedIsland, from);
    if (eid !== -1) {
      state.selectedIsland = null;
      cycleEdge(eid, false);
      return;
    }
  }
  state.selectedIsland = state.selectedIsland === from ? null : from;
  syncBoard();
});

boardSvgEl.addEventListener('pointercancel', () => {
  dragFromIsland = null;
  dragPointerId = null;
  dragStartPt = null;
  if (dragLineEl) dragLineEl.classList.add('hidden');
});

function handleKeyDown(e: KeyboardEvent): void {
  if (!state || gameAreaEl.classList.contains('hidden') || isAnyOverlayOpen()) return;
  const key = e.key.toLowerCase();

  if ((e.ctrlKey || e.metaKey) && key === 'z') {
    e.preventDefault();
    if (e.shiftKey) redoMove();
    else undoMove();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && key === 'y') {
    e.preventDefault();
    redoMove();
    return;
  }

  if (key === 'h') {
    e.preventDefault();
    showHint();
    return;
  }

  let dr = 0;
  let dc = 0;
  if (key === 'arrowup' || key === 'w') dr = -1;
  else if (key === 'arrowdown' || key === 's') dr = 1;
  else if (key === 'arrowleft' || key === 'a') dc = -1;
  else if (key === 'arrowright' || key === 'd') dc = 1;
  else return;

  e.preventDefault();
  if (state.selectedIsland === null) {
    state.selectedIsland = 0;
    syncBoard();
    return;
  }

  if (e.shiftKey) {
    const nb = findNeighborInDir(state.selectedIsland, dr, dc);
    if (nb !== -1) {
      const eid = findEdgeBetween(state.selectedIsland, nb);
      if (eid !== -1) cycleEdge(eid, false);
    }
  } else {
    const next = findNearestIslandInDir(state.selectedIsland, dr, dc);
    if (next !== -1) {
      state.selectedIsland = next;
      syncBoard();
    }
  }
}

// ─────────────────────────────────────────────
// Menu & Event Wiring
// ─────────────────────────────────────────────

function renderMenuDiffs(): void {
  menuDiffGridEl.innerHTML = '';
  for (const key of DIFF_ORDER) {
    const cfg = DIFFICULTIES[key];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `diff-vertical-btn${selectedDifficulty === key ? ' active' : ''}`;
    btn.dataset.diff = key;
    const label = document.createElement('span');
    label.className = 'diff-name';
    label.textContent = cfg.label;
    const sub = document.createElement('span');
    sub.className = 'diff-hint';
    sub.textContent = cfg.sub;
    btn.appendChild(label);
    btn.appendChild(sub);
    btn.addEventListener('click', () => {
      selectedDifficulty = key;
      renderMenuDiffs();
    });
    menuDiffGridEl.appendChild(btn);
  }
}

function init(): void {
  createHeader({ showBackButton: true, title: 'Puentes' });
  renderMenuDiffs();

  startGameBtnEl.addEventListener('click', () => startNewGame(selectedDifficulty, menuSeedInputEl.value));
  menuSeedInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') startNewGame(selectedDifficulty, menuSeedInputEl.value);
  });
  menuHelpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpCloseBtnEl.addEventListener('click', () => helpModalEl.classList.remove('show'));
  bindModalDismiss(helpModalEl, () => helpModalEl.classList.remove('show'));

  undoBtnEl.addEventListener('click', undoMove);
  redoBtnEl.addEventListener('click', redoMove);
  hintBtnEl.addEventListener('click', showHint);

  createCpBtnEl.addEventListener('click', openCreateCheckpointModal);
  cancelCpBtnEl.addEventListener('click', () => createCpOverlayEl.classList.remove('show'));
  saveCpBtnEl.addEventListener('click', handleSaveCheckpoint);
  cpNameInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') handleSaveCheckpoint();
  });
  bindModalDismiss(createCpOverlayEl, () => createCpOverlayEl.classList.remove('show'));

  loadCpBtnEl.addEventListener('click', () => {
    renderCheckpointList();
    loadCpOverlayEl.classList.add('show');
  });
  closeCpBtnEl.addEventListener('click', () => loadCpOverlayEl.classList.remove('show'));
  bindModalDismiss(loadCpOverlayEl, () => loadCpOverlayEl.classList.remove('show'));

  confirmCancelBtnEl.addEventListener('click', hideConfirmModal);
  confirmOkBtnEl.addEventListener('click', () => {
    const cb = confirmCallback;
    hideConfirmModal();
    if (cb) cb();
  });
  bindModalDismiss(confirmOverlayEl, hideConfirmModal);

  restartBtnEl.addEventListener('click', () => {
    if (!state) return;
    const hasProgress = state.counts.some((x) => x > 0);
    if (hasProgress && !state.solved) {
      showConfirmModal('¿Reiniciar tablero?', 'Se perderán los puentes colocados.', restartCurrentGame);
    } else {
      restartCurrentGame();
    }
  });
  exitBtnEl.addEventListener('click', () => {
    if (!state) return;
    const hasProgress = state.counts.some((x) => x > 0);
    if (hasProgress && !state.solved) {
      showConfirmModal('¿Salir al menú?', 'Se perderá el progreso de la partida actual.', exitToMenu);
    } else {
      exitToMenu();
    }
  });

  winRestartBtnEl.addEventListener('click', restartCurrentGame);
  winReplayBtnEl.addEventListener('click', () => startNewGame(state?.difficulty ?? selectedDifficulty, ''));
  winHomeBtnEl.addEventListener('click', exitToMenu);

  window.addEventListener('keydown', handleKeyDown);
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isAnyOverlayOpen()) {
      closeAllModals();
    }
  });
}

init();
