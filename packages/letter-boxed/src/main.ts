import {
  bindModalDismiss,
  createHeader,
  createToast,
  formatTime,
  isAnyOverlayOpen,
  safeGetStorage,
  safeSetStorage,
} from '@sourceplay/shared';
import {
  DIFFICULTIES,
  DIFF_ORDER,
  DifficultyKey,
  LetterBoxedPuzzle,
  NodePosition,
  buildNodePositions,
  generateLetterBoxedPuzzle,
  getLetterBoxedHint,
  validateLetterBoxedWord,
} from './core';
import {
  BoxWordIndex,
  ensureFullDictionary,
  extractBoxWords,
  isFullDictReady,
  letterBit,
  popcount,
  removeAccents,
} from './dict';
import { parseSeed, randomSeed } from './rng';

const CHECKPOINTS_KEY = 'sourceplay-letter-boxed-checkpoints-v1';
const MAX_CHECKPOINTS = 3;
const MAX_HISTORY = 120;
const SVG_NS = 'http://www.w3.org/2000/svg';

interface CommittedWord {
  norm: string;
  display: string;
  mask: number;
}

interface SavedWord {
  norm: string;
  display: string;
}

interface Checkpoint {
  id: number;
  name: string;
  dateStr: string;
  seedNum: number;
  seedLabel: string;
  difficulty: DifficultyKey;
  committed: SavedWord[];
  elapsedTime: number;
}

interface GameState {
  seedNum: number;
  seedLabel: string;
  difficulty: DifficultyKey;
  puzzle: LetterBoxedPuzzle;
  nodes: NodePosition[];
  letterPos: Map<string, NodePosition>;
  wordIndex: BoxWordIndex;
  committed: CommittedWord[];
  currentDraft: string[];
  solved: boolean;
  hintLetter: string | null;
  startTime: number;
  elapsedBeforeLoad: number;
  history: CommittedWord[][];
  historyIndex: number;
}

let selectedDifficulty: DifficultyKey = 'medio';
let state: GameState | null = null;
let timerInterval: number | null = null;
let confirmAction: (() => void) | null = null;
let loadGenId = 0;
let nodeBtns: Map<string, HTMLButtonElement> = new Map();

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
const progressBadgeEl = getEl<HTMLElement>('progressBadge');
const diffTagEl = getEl<HTMLElement>('diffTag');
const lbCommittedLinesEl = document.getElementById('lbCommittedLines') as unknown as SVGGElement;
const lbDraftLinesEl = document.getElementById('lbDraftLines') as unknown as SVGGElement;
const lbNodesEl = getEl<HTMLDivElement>('lbNodes');
const loadingVeilEl = getEl<HTMLDivElement>('loadingVeil');
const lbChainWrapEl = getEl<HTMLDivElement>('lbChainWrap');
const lbDraftDisplayEl = getEl<HTMLDivElement>('lbDraftDisplay');
const lbBackspaceBtnEl = getEl<HTMLButtonElement>('lbBackspaceBtn');
const lbSubmitBtnEl = getEl<HTMLButtonElement>('lbSubmitBtn');
const lbUndoWordBtnEl = getEl<HTMLButtonElement>('lbUndoWordBtn');
const undoBtnEl = getEl<HTMLButtonElement>('undoBtn');
const redoBtnEl = getEl<HTMLButtonElement>('redoBtn');
const createCpBtnEl = getEl<HTMLButtonElement>('createCheckpointBtn');
const loadCpBtnEl = getEl<HTMLButtonElement>('gameLoadCheckpointBtn');
const hintBtnEl = getEl<HTMLButtonElement>('hintBtn');
const helpBtnEl = getEl<HTMLButtonElement>('helpBtn');
const restartBtnEl = getEl<HTMLButtonElement>('restartGameBtn');
const exitBtnEl = getEl<HTMLButtonElement>('exitToMenuBtn');
const wordsLabelEl = getEl<HTMLElement>('wordsLabel');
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
const winChainBoxEl = getEl<HTMLDivElement>('winChainBox');
const winSolutionBoxEl = getEl<HTMLDivElement>('winSolutionBox');
const winRestartBtnEl = getEl<HTMLButtonElement>('winRestartBtn');
const winReplayBtnEl = getEl<HTMLButtonElement>('winReplayBtn');
const winHomeBtnEl = getEl<HTMLButtonElement>('winHomeBtn');

const showToast = createToast(toastEl, 2600);

function isSavedWord(v: unknown): v is SavedWord {
  return (
    typeof v === 'object' &&
    v !== null &&
    typeof (v as SavedWord).norm === 'string' &&
    typeof (v as SavedWord).display === 'string'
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
      Array.isArray((item as Checkpoint).committed) &&
      (item as Checkpoint).committed.every(isSavedWord)
  );
}

function getCheckpoints(): Checkpoint[] {
  return safeGetStorage<Checkpoint[]>(CHECKPOINTS_KEY, isCheckpointList, []);
}

function saveCheckpoints(list: Checkpoint[]): void {
  safeSetStorage(CHECKPOINTS_KEY, list);
  updateCheckpointButtons();
}

function updateCheckpointButtons(): void {
  loadCpBtnEl.disabled = getCheckpoints().length === 0;
  createCpBtnEl.disabled = !state || state.solved;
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

function getAnchor(committed: CommittedWord[]): string | null {
  if (committed.length === 0) return null;
  const last = committed[committed.length - 1].norm;
  return last[last.length - 1];
}

function resetDraftToAnchor(s: GameState): void {
  const anchor = getAnchor(s.committed);
  s.currentDraft = anchor !== null ? [anchor] : [];
}

function getCoveredMask(committed: CommittedWord[]): number {
  let m = 0;
  for (let i = 0; i < committed.length; i++) m |= committed[i].mask;
  return m;
}

function getUsedNorms(committed: CommittedWord[]): Set<string> {
  return new Set(committed.map((w) => w.norm));
}

function shakeDraft(): void {
  lbDraftDisplayEl.classList.remove('shake');
  void lbDraftDisplayEl.offsetWidth;
  lbDraftDisplayEl.classList.add('shake');
}

function pushHistory(s: GameState): void {
  if (s.historyIndex < s.history.length - 1) {
    s.history = s.history.slice(0, s.historyIndex + 1);
  }
  s.history.push(s.committed.slice());
  if (s.history.length > MAX_HISTORY) {
    s.history.shift();
  } else {
    s.historyIndex++;
  }
}

function buildBoardDom(s: GameState): void {
  lbNodesEl.innerHTML = '';
  nodeBtns = new Map();

  for (const pos of s.nodes) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'lb-node-btn';
    btn.dataset.letter = pos.letter;
    btn.dataset.side = String(pos.side);
    btn.style.left = `${pos.x}%`;
    btn.style.top = `${pos.y}%`;
    btn.setAttribute('aria-label', `Letra ${pos.letter}`);

    const dot = document.createElement('span');
    dot.className = 'lb-node-dot';
    dot.setAttribute('aria-hidden', 'true');

    const label = document.createElement('span');
    label.className = 'lb-node-letter';
    label.textContent = pos.letter;
    label.setAttribute('aria-hidden', 'true');

    btn.append(dot, label);
    btn.addEventListener('click', () => handleLetterInput(pos.letter));
    lbNodesEl.appendChild(btn);
    nodeBtns.set(pos.letter, btn);
  }
}

function appendPolyline(
  parent: SVGGElement,
  letters: string | string[],
  letterPos: Map<string, NodePosition>,
  className: string
): void {
  if (letters.length < 2) return;
  const pts: string[] = [];
  for (let i = 0; i < letters.length; i++) {
    const pos = letterPos.get(letters[i]);
    if (pos) pts.push(`${pos.x},${pos.y}`);
  }
  if (pts.length < 2) return;
  const poly = document.createElementNS(SVG_NS, 'polyline');
  poly.setAttribute('points', pts.join(' '));
  poly.setAttribute('class', className);
  parent.appendChild(poly);
}

function renderChain(s: GameState): void {
  lbChainWrapEl.innerHTML = '';
  if (s.committed.length === 0) {
    const empty = document.createElement('span');
    empty.className = 'lb-chain-empty';
    empty.textContent = 'Toca las letras o escribe para empezar';
    lbChainWrapEl.appendChild(empty);
    return;
  }

  for (let i = 0; i < s.committed.length; i++) {
    if (i > 0) {
      const arrow = document.createElement('span');
      arrow.className = 'lb-chain-arrow';
      arrow.textContent = '→';
      arrow.setAttribute('aria-hidden', 'true');
      lbChainWrapEl.appendChild(arrow);
    }
    const chip = document.createElement('span');
    chip.className = 'lb-chain-chip';
    if (i === s.committed.length - 1) chip.classList.add('is-latest');
    chip.textContent = s.committed[i].display;
    lbChainWrapEl.appendChild(chip);
  }
}

function renderDraftDisplay(s: GameState): void {
  lbDraftDisplayEl.innerHTML = '';
  lbDraftDisplayEl.classList.toggle('is-ready', !s.solved && s.currentDraft.length >= 4);

  if (s.solved) {
    const span = document.createElement('span');
    span.className = 'lb-draft-placeholder';
    span.textContent = '¡Todas las letras cubiertas!';
    lbDraftDisplayEl.appendChild(span);
    return;
  }

  if (s.currentDraft.length === 0) {
    const span = document.createElement('span');
    span.className = 'lb-draft-placeholder';
    span.textContent = '4+ letras…';
    lbDraftDisplayEl.appendChild(span);
    return;
  }

  const hasAnchor = s.committed.length > 0;
  for (let i = 0; i < s.currentDraft.length; i++) {
    const ch = document.createElement('span');
    ch.className = 'lb-draft-ch';
    if (i === 0 && hasAnchor) ch.classList.add('is-anchor');
    ch.textContent = s.currentDraft[i];
    lbDraftDisplayEl.appendChild(ch);
  }
}

function syncBoard(): void {
  if (!state) return;
  const s = state;
  const coveredMask = getCoveredMask(s.committed);
  const coveredCount = popcount(coveredMask & s.puzzle.boxMask);
  const anchor = getAnchor(s.committed);

  // Active tail letter determines which side is disallowed next
  const tailLetter =
    !s.solved && s.currentDraft.length > 0
      ? s.currentDraft[s.currentDraft.length - 1]
      : null;
  const tailSide =
    tailLetter !== null ? s.puzzle.letterSide[letterBit(tailLetter.charCodeAt(0))] : -1;
  const draftSet = new Set(s.solved ? [] : s.currentDraft);

  // Render SVG zig-zag threads
  lbCommittedLinesEl.innerHTML = '';
  for (let i = 0; i < s.committed.length; i++) {
    const cls =
      i === s.committed.length - 1
        ? 'lb-thread-committed is-latest'
        : 'lb-thread-committed';
    appendPolyline(lbCommittedLinesEl, s.committed[i].norm, s.letterPos, cls);
  }

  lbDraftLinesEl.innerHTML = '';
  if (!s.solved && s.currentDraft.length >= 2) {
    appendPolyline(lbDraftLinesEl, s.currentDraft, s.letterPos, 'lb-thread-draft');
  }

  // Update node visual states
  for (const pos of s.nodes) {
    const btn = nodeBtns.get(pos.letter);
    if (!btn) continue;
    const isCovered = (coveredMask & (1 << pos.bit)) !== 0;
    const isInDraft = draftSet.has(pos.letter);
    const isActive = !s.solved && tailLetter === pos.letter;
    const isAnchor = !s.solved && anchor === pos.letter && s.currentDraft.length === 1;
    const isBlocked = !s.solved && tailSide >= 0 && pos.side === tailSide;
    const isHint = !s.solved && s.hintLetter === pos.letter;

    btn.classList.toggle('is-covered', isCovered);
    btn.classList.toggle('is-in-draft', isInDraft);
    btn.classList.toggle('is-active', isActive);
    btn.classList.toggle('is-anchor', isAnchor);
    btn.classList.toggle('is-blocked', isBlocked);
    btn.classList.toggle('is-hint', isHint);
    btn.setAttribute('aria-disabled', String(isBlocked || s.solved));

    const stateDesc = isActive
      ? 'seleccionada'
      : isBlocked
        ? 'mismo lado, bloqueada'
        : isCovered
          ? 'ya usada'
          : 'disponible';
    btn.setAttribute('aria-label', `Letra ${pos.letter}, ${stateDesc}`);
  }

  renderChain(s);
  renderDraftDisplay(s);

  const minDraftLen = s.committed.length > 0 ? 1 : 0;
  lbBackspaceBtnEl.disabled = s.solved || s.currentDraft.length <= minDraftLen;
  lbSubmitBtnEl.disabled = s.solved || s.currentDraft.length < 4;
  lbUndoWordBtnEl.disabled = s.solved || s.committed.length === 0;

  undoBtnEl.disabled = s.solved || s.historyIndex <= 0;
  redoBtnEl.disabled = s.solved || s.historyIndex >= s.history.length - 1;
  hintBtnEl.disabled = s.solved;

  progressBadgeEl.textContent = `Letras: ${coveredCount}/12 · ${s.committed.length}/${s.puzzle.par}`;
  wordsLabelEl.textContent = `Palabras: ${s.committed.length}`;
  updateCheckpointButtons();
}

function handleLetterInput(rawChar: string): void {
  if (!state || state.solved || loadingVeilEl.classList.contains('show')) return;
  const ch = removeAccents(rawChar.toUpperCase());
  if (!/^[A-ZÑ]$/.test(ch)) return;

  const bit = letterBit(ch.charCodeAt(0));
  const side = state.puzzle.letterSide[bit];
  if (side < 0) {
    shakeDraft();
    showToast(`La letra «${ch}» no está en el cuadro.`);
    return;
  }

  if (state.currentDraft.length > 0) {
    const tail = state.currentDraft[state.currentDraft.length - 1];
    const tailSide = state.puzzle.letterSide[letterBit(tail.charCodeAt(0))];
    if (side === tailSide) {
      shakeDraft();
      showToast('Dos letras seguidas no pueden estar en el mismo lado.');
      return;
    }
  }

  state.hintLetter = null;
  state.currentDraft.push(ch);
  syncBoard();
}

function handleBackspace(allowUndoWord: boolean): void {
  if (!state || state.solved || loadingVeilEl.classList.contains('show')) return;
  const minDraftLen = state.committed.length > 0 ? 1 : 0;
  if (state.currentDraft.length > minDraftLen) {
    state.hintLetter = null;
    state.currentDraft.pop();
    syncBoard();
  } else if (allowUndoWord && state.committed.length > 0) {
    undoWord();
  }
}

function submitDraft(): void {
  if (!state || state.solved || loadingVeilEl.classList.contains('show')) return;
  const s = state;
  const candidate = s.currentDraft.join('');
  const anchor = getAnchor(s.committed);
  const used = getUsedNorms(s.committed);

  const check = validateLetterBoxedWord(
    candidate,
    s.puzzle,
    anchor,
    used,
    s.wordIndex.allWords
  );

  if (!check.ok || !check.norm || !check.display || !check.mask) {
    shakeDraft();
    showToast(check.error ?? 'Palabra no válida.');
    return;
  }

  s.hintLetter = null;
  s.committed.push({ norm: check.norm, display: check.display, mask: check.mask });
  pushHistory(s);

  const coveredMask = getCoveredMask(s.committed);
  if ((coveredMask & s.puzzle.boxMask) === s.puzzle.boxMask) {
    s.solved = true;
    s.currentDraft = [];
    stopTimer();
    const secs = getElapsedSeconds();
    timerEl.textContent = formatTime(secs);
    const wordsCount = s.committed.length;
    const par = s.puzzle.par;

    if (s.difficulty === 'experto' && wordsCount === 2) {
      winModalTitleEl.textContent = '¡Reto de 2 palabras completado!';
    } else if (wordsCount <= par) {
      winModalTitleEl.textContent = '¡Reto Superado!';
    } else {
      winModalTitleEl.textContent = '¡Cuadro Completado!';
    }

    const parStatus =
      wordsCount <= par
        ? `¡Óptimo! (par: ${par})`
        : `Par: ${par} · prueba a hacerlo en menos palabras`;
    winStatsEl.textContent = `${DIFFICULTIES[s.difficulty].label} · ${wordsCount} ${wordsCount === 1 ? 'palabra' : 'palabras'} · ${parStatus} · ${formatTime(secs)}`;
    winChainBoxEl.textContent = `Tu cadena: ${s.committed.map((w) => w.display).join(' → ')}`;
    winSolutionBoxEl.textContent = `Solución de 2 palabras: ${s.puzzle.sampleSolution.join(' → ')}`;

    syncBoard();
    window.setTimeout(() => {
      if (state && state.solved) winOverlayEl.classList.add('show');
    }, 280);
    return;
  }

  resetDraftToAnchor(s);
  syncBoard();
}

function undoWord(): void {
  if (!state || state.solved || state.historyIndex <= 0) return;
  state.historyIndex--;
  state.committed = state.history[state.historyIndex].slice();
  state.hintLetter = null;
  resetDraftToAnchor(state);
  syncBoard();
}

function redoWord(): void {
  if (!state || state.solved || state.historyIndex >= state.history.length - 1) return;
  state.historyIndex++;
  state.committed = state.history[state.historyIndex].slice();
  state.hintLetter = null;
  resetDraftToAnchor(state);
  syncBoard();
}

function triggerHint(): void {
  if (!state || state.solved || loadingVeilEl.classList.contains('show')) return;
  const anchor = getAnchor(state.committed);
  const coveredMask = getCoveredMask(state.committed);
  const used = getUsedNorms(state.committed);
  const hint = getLetterBoxedHint(
    state.puzzle,
    anchor,
    coveredMask,
    used,
    state.wordIndex.allWords,
    state.wordIndex.commonWords
  );
  state.hintLetter = hint.ok && hint.startLetter ? hint.startLetter : null;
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

function initGameState(
  seedNum: number,
  seedLabel: string,
  diff: DifficultyKey,
  committed: CommittedWord[],
  elapsedBeforeLoad: number
): GameState {
  const puzzle = generateLetterBoxedPuzzle(seedNum, diff);
  const nodes = buildNodePositions(puzzle.sides);
  const letterPos = new Map<string, NodePosition>();
  for (const pos of nodes) letterPos.set(pos.letter, pos);
  const wordIndex = extractBoxWords(puzzle.boxMask, puzzle.letterSide);

  const s: GameState = {
    seedNum,
    seedLabel,
    difficulty: diff,
    puzzle,
    nodes,
    letterPos,
    wordIndex,
    committed,
    currentDraft: [],
    solved: false,
    hintLetter: null,
    startTime: Date.now(),
    elapsedBeforeLoad,
    history: [committed.slice()],
    historyIndex: 0,
  };
  resetDraftToAnchor(s);
  return s;
}

function applyGameHeader(seedLabel: string, diff: DifficultyKey): void {
  const cfg = DIFFICULTIES[diff];
  seedLabelEl.textContent = seedLabel;
  diffTagEl.textContent = cfg.label.toUpperCase();
}

function startNewGame(diff: DifficultyKey, rawSeed: string): void {
  stopTimer();
  closeAllModals();
  const myGen = ++loadGenId;

  const trimmed = rawSeed.trim();
  const seedNum = trimmed ? parseSeed(trimmed) : randomSeed();
  const seedLabel = trimmed || String(seedNum);

  startMenuEl.classList.add('hidden');
  gameAreaEl.classList.remove('hidden');
  applyGameHeader(seedLabel, diff);

  // Immediately render puzzle board from curated pool so layout is crisp underneath loading veil
  state = initGameState(seedNum, seedLabel, diff, [], 0);
  buildBoardDom(state);
  syncBoard();

  if (isFullDictReady()) {
    loadingVeilEl.classList.remove('show');
    startTimer();
    return;
  }

  loadingVeilEl.classList.add('show');
  ensureFullDictionary()
    .then(() => {
      if (myGen !== loadGenId || !state) return;
      state.wordIndex = extractBoxWords(state.puzzle.boxMask, state.puzzle.letterSide);
      loadingVeilEl.classList.remove('show');
      syncBoard();
      startTimer();
    })
    .catch(() => {
      if (myGen !== loadGenId || !state) return;
      loadingVeilEl.classList.remove('show');
      showToast('Diccionario ampliado no disponible; usando vocabulario base.');
      startTimer();
    });
}

function restartCurrentGame(): void {
  if (!state) return;
  state.committed = [];
  state.currentDraft = [];
  state.solved = false;
  state.hintLetter = null;
  state.elapsedBeforeLoad = 0;
  state.history = [[]];
  state.historyIndex = 0;
  closeAllModals();
  syncBoard();
  startTimer();
}

function exitToMenu(): void {
  loadGenId++;
  stopTimer();
  state = null;
  closeAllModals();
  loadingVeilEl.classList.remove('show');
  gameAreaEl.classList.add('hidden');
  startMenuEl.classList.remove('hidden');
  updateCheckpointButtons();
}

function loadCheckpoint(cp: Checkpoint): void {
  stopTimer();
  closeAllModals();
  const myGen = ++loadGenId;

  startMenuEl.classList.add('hidden');
  gameAreaEl.classList.remove('hidden');
  applyGameHeader(cp.seedLabel, cp.difficulty);

  const applySaved = () => {
    const baseState = initGameState(cp.seedNum, cp.seedLabel, cp.difficulty, [], cp.elapsedTime);
    // Rebuild and validate saved chain against this box & active dictionary
    const validated: CommittedWord[] = [];
    const used = new Set<string>();
    for (const saved of cp.committed) {
      const anchor = getAnchor(validated);
      const check = validateLetterBoxedWord(
        saved.norm,
        baseState.puzzle,
        anchor,
        used,
        baseState.wordIndex.allWords
      );
      if (check.ok && check.norm && check.display && check.mask) {
        validated.push({ norm: check.norm, display: check.display, mask: check.mask });
        used.add(check.norm);
      } else {
        break;
      }
    }
    baseState.committed = validated;
    baseState.history = [validated.slice()];
    baseState.historyIndex = 0;
    resetDraftToAnchor(baseState);
    state = baseState;
    buildBoardDom(state);
    loadingVeilEl.classList.remove('show');
    syncBoard();
    startTimer();
    showToast(`Checkpoint «${cp.name}» cargado.`);
  };

  if (isFullDictReady()) {
    applySaved();
    return;
  }

  loadingVeilEl.classList.add('show');
  ensureFullDictionary()
    .then(() => {
      if (myGen !== loadGenId) return;
      applySaved();
    })
    .catch(() => {
      if (myGen !== loadGenId) return;
      applySaved();
    });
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
    metaEl.textContent = `${DIFFICULTIES[cp.difficulty].label} · ${cp.committed.length} pal. · ${formatTime(cp.elapsedTime)}`;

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
    loadBtn.addEventListener('click', () => loadCheckpoint(cp));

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
  createHeader({ showBackButton: true, title: 'Cuadro de Letras' });
  renderDiffMenu();
  updateCheckpointButtons();

  startGameBtnEl.addEventListener('click', () =>
    startNewGame(selectedDifficulty, menuSeedInputEl.value)
  );
  menuSeedInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') startNewGame(selectedDifficulty, menuSeedInputEl.value);
  });
  menuHelpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpCloseBtnEl.addEventListener('click', () => helpModalEl.classList.remove('show'));

  lbBackspaceBtnEl.addEventListener('click', () => handleBackspace(false));
  lbSubmitBtnEl.addEventListener('click', submitDraft);
  lbUndoWordBtnEl.addEventListener('click', undoWord);

  undoBtnEl.addEventListener('click', undoWord);
  redoBtnEl.addEventListener('click', redoWord);
  hintBtnEl.addEventListener('click', triggerHint);
  restartBtnEl.addEventListener('click', () =>
    showConfirmModal(
      'Reiniciar cuadro',
      'Se borrarán todas las palabras introducidas.',
      restartCurrentGame
    )
  );
  exitBtnEl.addEventListener('click', () => {
    if (state && !state.solved && state.committed.length > 0) {
      showConfirmModal('Salir al menú', 'Se perderá el progreso actual.', exitToMenu);
    } else {
      exitToMenu();
    }
  });

  createCpBtnEl.addEventListener('click', () => {
    if (!state || state.solved) return;
    const list = getCheckpoints();
    if (list.length >= MAX_CHECKPOINTS) {
      showToast('Límite de checkpoints alcanzado (máx. 3).');
      return;
    }
    cpNameInputEl.value = `Checkpoint ${list.length + 1}`;
    createCpOverlayEl.classList.add('show');
    cpNameInputEl.focus();
  });
  cancelCreateCpBtnEl.addEventListener('click', () =>
    createCpOverlayEl.classList.remove('show')
  );
  saveCpBtnEl.addEventListener('click', () => {
    if (!state || state.solved) return;
    const list = getCheckpoints();
    if (list.length >= MAX_CHECKPOINTS) return;
    const now = new Date();
    const rawName = cpNameInputEl.value.trim();
    const name =
      rawName ||
      `Partida ${now.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}`;
    list.push({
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
      committed: state.committed.map((w) => ({ norm: w.norm, display: w.display })),
      elapsedTime: getElapsedSeconds(),
    });
    saveCheckpoints(list);
    createCpOverlayEl.classList.remove('show');
    showToast('Checkpoint guardado.');
  });
  cpNameInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') saveCpBtnEl.click();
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
      closeAllModals();
      return;
    }
    if (isAnyOverlayOpen()) return;
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
    if (!state || gameAreaEl.classList.contains('hidden') || loadingVeilEl.classList.contains('show')) {
      return;
    }

    const lower = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && lower === 'z') {
      e.preventDefault();
      if (e.shiftKey) redoWord();
      else undoWord();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && lower === 'y') {
      e.preventDefault();
      redoWord();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    if (e.key === 'Enter') {
      e.preventDefault();
      submitDraft();
      return;
    }
    if (e.key === 'Backspace') {
      e.preventDefault();
      handleBackspace(true);
      return;
    }
    // Only treat H as hint shortcut when H is not one of the 12 board letters
    if (lower === 'h' && state.puzzle.letterSide[letterBit('H'.charCodeAt(0))] < 0) {
      e.preventDefault();
      triggerHint();
      return;
    }
    if (e.key.length === 1 && /^[A-Za-zÑñÁÉÍÓÚáéíóúÜü]$/.test(e.key)) {
      e.preventDefault();
      handleLetterInput(e.key);
    }
  });
}

document.addEventListener('DOMContentLoaded', init);
