import {
  bindModalDismiss,
  createHeader,
  createToast,
  formatTime,
  isAnyOverlayOpen,
} from '@sourceplay/shared';
import {
  BeePuzzle,
  DIFFICULTIES,
  DIFF_ORDER,
  DifficultyKey,
  generateBeePuzzle,
  getBeeHint,
  getRankInfo,
  scoreWord,
  submitBeeWord,
} from './core';
import { ensureFullDictionary, removeAccents } from './dict';
import { parseSeed, randomSeed } from './rng';

interface GameState {
  seedNum: number;
  seedLabel: string;
  difficulty: DifficultyKey;
  puzzle: BeePuzzle;
  outerOrder: string[];
  currentInput: string;
  foundSet: Set<string>;
  foundDisplay: Array<{ norm: string; display: string; isPangram: boolean; isBonus: boolean }>;
  coreFoundCount: number;
  bonusFoundCount: number;
  score: number;
  winModalShown: boolean;
  masterModalShown: boolean;
  startTime: number;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const HEX_R = 31;
const HEX_GAP = 4;
const HEX_DIST = HEX_R * Math.sqrt(3) + HEX_GAP;
const HEX_POSITIONS: ReadonlyArray<readonly [number, number]> = [
  [0, -HEX_DIST],
  [HEX_DIST * Math.cos(Math.PI / 6), -HEX_DIST * Math.sin(Math.PI / 6)],
  [HEX_DIST * Math.cos(Math.PI / 6), HEX_DIST * Math.sin(Math.PI / 6)],
  [0, HEX_DIST],
  [-HEX_DIST * Math.cos(Math.PI / 6), HEX_DIST * Math.sin(Math.PI / 6)],
  [-HEX_DIST * Math.cos(Math.PI / 6), -HEX_DIST * Math.sin(Math.PI / 6)],
];

let state: GameState | null = null;
let selectedDifficulty: DifficultyKey = 'medio';
let timerInterval: number | null = null;
let pendingGenTimeout: number | null = null;
let confirmCallback: (() => void) | null = null;
let genToken = 0;

// DOM refs
const startMenuEl = document.getElementById('startMenu') as HTMLDivElement;
const gameAreaEl = document.getElementById('gameArea') as HTMLDivElement;
const menuDiffGridEl = document.getElementById('menuDiffGrid') as HTMLDivElement;
const menuSeedInputEl = document.getElementById('menuSeedInput') as HTMLInputElement;
const startGameBtnEl = document.getElementById('startGameBtn') as HTMLButtonElement;
const menuHelpBtnEl = document.getElementById('menuHelpBtn') as HTMLButtonElement;

const seedLabelEl = document.getElementById('seedLabel') as HTMLElement;
const diffTagEl = document.getElementById('diffTag') as HTMLElement;
const rankLabelEl = document.getElementById('rankLabel') as HTMLElement;
const scoreLabelEl = document.getElementById('scoreLabel') as HTMLElement;
const progressFillEl = document.getElementById('progressFill') as HTMLDivElement;
const targetMarkEl = document.getElementById('targetMark') as HTMLDivElement;
const inputDisplayEl = document.getElementById('inputDisplay') as HTMLDivElement;
const hiveSvgEl = document.getElementById('hiveSvg') as unknown as SVGSVGElement;
const foundChipsEl = document.getElementById('foundChips') as HTMLDivElement;
const showAllWordsBtnEl = document.getElementById('showAllWordsBtn') as HTMLButtonElement;
const loadingVeilEl = document.getElementById('loadingVeil') as HTMLDivElement;

const deleteBtnEl = document.getElementById('deleteBtn') as HTMLButtonElement;
const shuffleBtnEl = document.getElementById('shuffleBtn') as HTMLButtonElement;
const submitBtnEl = document.getElementById('submitBtn') as HTMLButtonElement;
const hintBtnEl = document.getElementById('hintBtn') as HTMLButtonElement;
const helpBtnEl = document.getElementById('helpBtn') as HTMLButtonElement;
const restartBtnEl = document.getElementById('restartGameBtn') as HTMLButtonElement;
const exitBtnEl = document.getElementById('exitToMenuBtn') as HTMLButtonElement;

const wordsLabelEl = document.getElementById('wordsLabel') as HTMLElement;
const targetLabelEl = document.getElementById('targetLabel') as HTMLElement;
const timerEl = document.getElementById('timer') as HTMLElement;

const toastEl = document.getElementById('toast') as HTMLDivElement;
const showToast = createToast(toastEl, 2400);

const wordsModalEl = document.getElementById('wordsModal') as HTMLDivElement;
const wordsModalSubEl = document.getElementById('wordsModalSub') as HTMLElement;
const wordsModalGridEl = document.getElementById('wordsModalGrid') as HTMLDivElement;
const wordsCloseBtnEl = document.getElementById('wordsCloseBtn') as HTMLButtonElement;

const helpModalEl = document.getElementById('helpModal') as HTMLDivElement;
const helpCloseBtnEl = document.getElementById('helpCloseBtn') as HTMLButtonElement;

const confirmOverlayEl = document.getElementById('confirmOverlay') as HTMLDivElement;
const confirmTitleEl = document.getElementById('confirmTitle') as HTMLElement;
const confirmDescEl = document.getElementById('confirmDesc') as HTMLElement;
const confirmCancelBtnEl = document.getElementById('confirmCancelBtn') as HTMLButtonElement;
const confirmOkBtnEl = document.getElementById('confirmOkBtn') as HTMLButtonElement;

const winOverlayEl = document.getElementById('winOverlay') as HTMLDivElement;
const winModalTitleEl = document.getElementById('winModalTitle') as HTMLElement;
const winStatsEl = document.getElementById('winStats') as HTMLElement;
const winSubEl = document.getElementById('winSub') as HTMLElement;
const winContinueBtnEl = document.getElementById('winContinueBtn') as HTMLButtonElement;
const winReplayBtnEl = document.getElementById('winReplayBtn') as HTMLButtonElement;
const winHomeBtnEl = document.getElementById('winHomeBtn') as HTMLButtonElement;

function hexPoints(cx: number, cy: number, r: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 3) * i;
    pts.push(`${(cx + r * Math.cos(angle)).toFixed(2)},${(cy + r * Math.sin(angle)).toFixed(2)}`);
  }
  return pts.join(' ');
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
    if (!state || state.masterModalShown) return;
    updateTimerDisplay();
  }, 250);
}

function stopTimer(): void {
  if (timerInterval !== null) {
    clearInterval(timerInterval);
    timerInterval = null;
  }
}

function cancelPending(): void {
  genToken++;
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

function closeAllModals(): void {
  hideConfirmModal();
  helpModalEl.classList.remove('show');
  wordsModalEl.classList.remove('show');
  winOverlayEl.classList.remove('show');
}

function renderHive(): void {
  if (!state) return;
  hiveSvgEl.innerHTML = '';

  const buildHex = (cx: number, cy: number, letter: string, isCenter: boolean) => {
    const g = document.createElementNS(SVG_NS, 'g');
    g.setAttribute('class', `sb-hex${isCenter ? ' center' : ''}`);
    g.setAttribute('role', 'button');
    g.setAttribute('tabindex', '0');
    g.setAttribute('aria-label', isCenter ? `Letra central ${letter}` : `Letra ${letter}`);
    const poly = document.createElementNS(SVG_NS, 'polygon');
    poly.setAttribute('points', hexPoints(cx, cy, HEX_R));
    poly.setAttribute('class', 'sb-hex-shape');
    const text = document.createElementNS(SVG_NS, 'text');
    text.setAttribute('x', String(cx));
    text.setAttribute('y', String(cy + 1));
    text.setAttribute('class', 'sb-hex-letter');
    text.textContent = letter;
    g.append(poly, text);
    g.addEventListener('click', () => appendLetter(letter));
    hiveSvgEl.appendChild(g);
  };

  buildHex(0, 0, state.puzzle.center, true);
  for (let i = 0; i < 6; i++) {
    const [hx, hy] = HEX_POSITIONS[i];
    buildHex(hx, hy, state.outerOrder[i], false);
  }
}

function renderInput(): void {
  if (!state) return;
  inputDisplayEl.innerHTML = '';
  if (!state.currentInput) {
    const ph = document.createElement('span');
    ph.className = 'sb-placeholder';
    ph.textContent = 'Pulsa las letras o escribe…';
    inputDisplayEl.appendChild(ph);
    return;
  }
  for (let i = 0; i < state.currentInput.length; i++) {
    const ch = state.currentInput[i];
    const span = document.createElement('span');
    span.textContent = ch;
    if (ch === state.puzzle.center) span.className = 'is-center';
    inputDisplayEl.appendChild(span);
  }
  const caret = document.createElement('span');
  caret.className = 'sb-caret';
  caret.setAttribute('aria-hidden', 'true');
  inputDisplayEl.appendChild(caret);
}

function triggerShake(): void {
  inputDisplayEl.classList.remove('shake');
  void inputDisplayEl.offsetWidth;
  inputDisplayEl.classList.add('shake');
}

function renderProgressAndFound(): void {
  if (!state) return;
  const { puzzle, score, foundDisplay } = state;
  const rank = getRankInfo(score, puzzle.totalScore);
  rankLabelEl.textContent = rank.label;
  scoreLabelEl.textContent = `${score} / ${puzzle.totalScore} pts`;
  progressFillEl.style.width = `${rank.pct}%`;
  const targetPct = puzzle.totalScore > 0 ? Math.min(100, (puzzle.winTarget / puzzle.totalScore) * 100) : 50;
  targetMarkEl.style.left = `${targetPct}%`;

  wordsLabelEl.textContent =
    state.bonusFoundCount > 0
      ? `Palabras: ${state.coreFoundCount}/${puzzle.validWords.size} (+${state.bonusFoundCount})`
      : `Palabras: ${state.coreFoundCount}/${puzzle.validWords.size}`;
  targetLabelEl.textContent = `Meta: ${puzzle.winTarget} pts`;

  foundChipsEl.innerHTML = '';
  if (foundDisplay.length === 0) {
    const empty = document.createElement('span');
    empty.className = 'sb-found-empty';
    empty.textContent = 'Aún sin palabras';
    foundChipsEl.appendChild(empty);
  } else {
    // Most recent first for quick glance feedback
    for (let i = foundDisplay.length - 1; i >= 0; i--) {
      const item = foundDisplay[i];
      const chip = document.createElement('span');
      chip.className = `sb-chip${item.isPangram ? ' pangram' : ''}${item.isBonus ? ' bonus' : ''}`;
      if (item.isBonus) chip.title = 'Palabra extra';
      chip.textContent = item.display;
      foundChipsEl.appendChild(chip);
    }
  }
}

function openWordsModal(): void {
  if (!state) return;
  const sorted = state.foundDisplay.slice().sort((a, b) => a.display.localeCompare(b.display, 'es'));
  wordsModalSubEl.textContent =
    state.bonusFoundCount > 0
      ? `${state.coreFoundCount} de ${state.puzzle.validWords.size} base + ${state.bonusFoundCount} extra · ${state.score} / ${state.puzzle.totalScore} pts`
      : `${state.coreFoundCount} de ${state.puzzle.validWords.size} palabras · ${state.score} / ${state.puzzle.totalScore} pts`;
  wordsModalGridEl.innerHTML = '';
  if (sorted.length === 0) {
    const empty = document.createElement('p');
    empty.textContent = 'Todavía no has encontrado ninguna palabra.';
    wordsModalGridEl.appendChild(empty);
  } else {
    for (const item of sorted) {
      const chip = document.createElement('span');
      chip.className = `sb-chip${item.isPangram ? ' pangram' : ''}${item.isBonus ? ' bonus' : ''}`;
      if (item.isBonus) chip.title = 'Palabra extra';
      chip.textContent = `${item.display} (+${scoreWord(item.norm, item.isPangram)})`;
      if (item.isBonus) {
        const tag = document.createElement('span');
        tag.className = 'sb-chip-tag';
        tag.textContent = 'extra';
        chip.appendChild(tag);
      }
      wordsModalGridEl.appendChild(chip);
    }
  }
  wordsModalEl.classList.add('show');
}

function appendLetter(ch: string): void {
  if (!state || isAnyOverlayOpen()) return;
  if (state.currentInput.length >= 14) return;
  const norm = removeAccents(ch.toUpperCase());
  if (!/^[A-ZÑ]$/.test(norm)) return;
  state.currentInput += norm;
  renderInput();
}

function backspace(): void {
  if (!state || state.currentInput.length === 0) return;
  state.currentInput = state.currentInput.slice(0, -1);
  renderInput();
}

function shuffleOuter(): void {
  if (!state) return;
  const arr = state.outerOrder.slice();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  state.outerOrder = arr;
  renderHive();
}

function submitWord(): void {
  if (!state) return;
  if (!state.currentInput) return;

  const res = submitBeeWord(state.puzzle, state.foundSet, state.currentInput);
  state.currentInput = '';
  renderInput();

  if (
    res.status !== 'ok' &&
    res.status !== 'pangram' &&
    res.status !== 'bonus' &&
    res.status !== 'bonus-pangram'
  ) {
    triggerShake();
    showToast(res.message);
    return;
  }

  const norm = res.norm!;
  const display = res.display!;
  const isPangram = res.status === 'pangram' || res.status === 'bonus-pangram';
  const isBonus = res.status === 'bonus' || res.status === 'bonus-pangram';
  state.foundSet.add(norm);
  state.foundDisplay.push({ norm, display, isPangram, isBonus });
  if (isBonus) state.bonusFoundCount++;
  else state.coreFoundCount++;
  state.score += res.points!;
  renderProgressAndFound();
  showToast(res.message);

  if (state.coreFoundCount === state.puzzle.validWords.size && !state.masterModalShown) {
    state.masterModalShown = true;
    state.winModalShown = true;
    stopTimer();
    winModalTitleEl.textContent = '¡Maestro del Panal!';
    winStatsEl.textContent =
      state.bonusFoundCount > 0
        ? `Completaste las ${state.coreFoundCount} palabras base y ${state.bonusFoundCount} extra (${state.score} pts) en ${formatTime(getElapsedSeconds())}.`
        : `Completaste el 100% (${state.coreFoundCount} palabras, ${state.score} pts) en ${formatTime(getElapsedSeconds())}.`;
    winSubEl.textContent = 'Has encontrado todas las palabras base de este panal.';
    winContinueBtnEl.classList.add('hidden');
    winOverlayEl.classList.add('show');
  } else if (state.score >= state.puzzle.winTarget && !state.winModalShown) {
    state.winModalShown = true;
    winModalTitleEl.textContent = '¡Meta Alcanzada!';
    const wordsDetail =
      state.bonusFoundCount > 0
        ? `${state.coreFoundCount} base + ${state.bonusFoundCount} extra`
        : `${state.coreFoundCount} palabras`;
    winStatsEl.textContent = `Llegaste a ${state.score} pts (${wordsDetail}) en ${formatTime(getElapsedSeconds())}.`;
    winSubEl.textContent = `Puedes seguir buscando hasta completar las ${state.puzzle.validWords.size} palabras base (${state.puzzle.totalScore} pts).`;
    winContinueBtnEl.classList.remove('hidden');
    winOverlayEl.classList.add('show');
  }
}

function showHint(): void {
  if (!state) return;
  const hint = getBeeHint(state.puzzle, state.foundSet);
  if (!hint) {
    showToast('¡Ya encontraste todas las palabras base!');
    return;
  }
  const kind = hint.isPangram ? 'Pangrama' : 'Palabra';
  showToast(`Pista: ${kind} de ${hint.length} letras que empieza por «${hint.prefix}…».`);
}

function startNewGame(diff: DifficultyKey, seedInput: string): void {
  cancelPending();
  stopTimer();
  closeAllModals();

  const clean = seedInput.trim();
  const seedNum = clean.length > 0 ? parseSeed(clean) : randomSeed();
  const seedLabel = clean.length > 0 ? clean : `#${seedNum}`;
  const cfg = DIFFICULTIES[diff];
  const myToken = ++genToken;

  startMenuEl.classList.add('hidden');
  gameAreaEl.classList.remove('hidden');
  seedLabelEl.textContent = seedLabel;
  diffTagEl.textContent = cfg.label.toUpperCase();
  loadingVeilEl.classList.add('show');

  const finalize = () => {
    if (myToken !== genToken) return;
    const puzzle = generateBeePuzzle(seedNum, diff);
    state = {
      seedNum,
      seedLabel,
      difficulty: diff,
      puzzle,
      outerOrder: puzzle.outer.slice(),
      currentInput: '',
      foundSet: new Set(),
      foundDisplay: [],
      coreFoundCount: 0,
      bonusFoundCount: 0,
      score: 0,
      winModalShown: false,
      masterModalShown: false,
      startTime: Date.now(),
    };
    loadingVeilEl.classList.remove('show');
    renderHive();
    renderInput();
    renderProgressAndFound();
    startTimer();
  };

  void ensureFullDictionary()
    .then(() => {
      pendingGenTimeout = window.setTimeout(() => {
        pendingGenTimeout = null;
        finalize();
      }, 10);
    })
    .catch(() => {
      if (myToken !== genToken) return;
      if (cfg.mode === 'common') {
        finalize();
        return;
      }
      loadingVeilEl.classList.remove('show');
      showToast('No se pudo cargar el diccionario ampliado.');
      exitToMenu();
    });
}

function restartCurrentGame(): void {
  if (!state) return;
  state.currentInput = '';
  state.foundSet.clear();
  state.foundDisplay = [];
  state.coreFoundCount = 0;
  state.bonusFoundCount = 0;
  state.score = 0;
  state.winModalShown = false;
  state.masterModalShown = false;
  closeAllModals();
  renderInput();
  renderProgressAndFound();
  startTimer();
}

function exitToMenu(): void {
  cancelPending();
  stopTimer();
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
    const name = document.createElement('span'); name.className = 'diff-name'; name.textContent = cfg.label;
    const hint = document.createElement('span'); hint.className = 'diff-hint'; hint.textContent = cfg.sub;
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
  createHeader({ showBackButton: true, title: 'Panal de Letras' });
  buildDifficultyButtons();

  startGameBtnEl.addEventListener('click', () => startNewGame(selectedDifficulty, menuSeedInputEl.value));
  menuSeedInputEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') startNewGame(selectedDifficulty, menuSeedInputEl.value); });
  menuHelpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpCloseBtnEl.addEventListener('click', () => helpModalEl.classList.remove('show'));

  showAllWordsBtnEl.addEventListener('click', openWordsModal);
  wordsCloseBtnEl.addEventListener('click', () => wordsModalEl.classList.remove('show'));

  deleteBtnEl.addEventListener('click', backspace);
  shuffleBtnEl.addEventListener('click', shuffleOuter);
  submitBtnEl.addEventListener('click', submitWord);
  hintBtnEl.addEventListener('click', showHint);

  confirmCancelBtnEl.addEventListener('click', hideConfirmModal);
  confirmOkBtnEl.addEventListener('click', () => { const cb = confirmCallback; hideConfirmModal(); if (cb) cb(); });

  restartBtnEl.addEventListener('click', () => {
    if (!state) return;
    showConfirmModal('Reiniciar panal', 'Se borrarán las palabras encontradas en esta semilla.', restartCurrentGame);
  });
  exitBtnEl.addEventListener('click', () => {
    if (state && state.foundDisplay.length > 0 && !state.masterModalShown) {
      showConfirmModal('Salir al menú', 'Se perderá el progreso actual del panal.', exitToMenu);
    } else exitToMenu();
  });

  winContinueBtnEl.addEventListener('click', () => winOverlayEl.classList.remove('show'));
  winReplayBtnEl.addEventListener('click', () => startNewGame(state ? state.difficulty : selectedDifficulty, ''));
  winHomeBtnEl.addEventListener('click', exitToMenu);

  bindModalDismiss(helpModalEl, () => helpModalEl.classList.remove('show'));
  bindModalDismiss(wordsModalEl, () => wordsModalEl.classList.remove('show'));
  bindModalDismiss(confirmOverlayEl, hideConfirmModal);

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (confirmOverlayEl.classList.contains('show')) hideConfirmModal();
      else if (wordsModalEl.classList.contains('show')) wordsModalEl.classList.remove('show');
      else if (helpModalEl.classList.contains('show')) helpModalEl.classList.remove('show');
      return;
    }
    if (isAnyOverlayOpen()) return;
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
    if (!state || gameAreaEl.classList.contains('hidden') || loadingVeilEl.classList.contains('show')) return;

    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Enter') { e.preventDefault(); submitWord(); return; }
    if (e.key === 'Backspace') { e.preventDefault(); backspace(); return; }
    if (e.key === ' ') { e.preventDefault(); shuffleOuter(); return; }
    if (e.key.length === 1) {
      const upper = e.key.toUpperCase();
      if (/^[A-ZÑÁÉÍÓÚÜ]$/.test(upper)) {
        e.preventDefault();
        appendLetter(upper);
      }
    }
  });
}

document.addEventListener('DOMContentLoaded', init);
