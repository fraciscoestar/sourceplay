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
  DifficultyConfig,
  DifficultyKey,
  GuessRecord,
  checkHardModeConsistency,
  evaluateGuess,
  generateSecretCode,
  getCodebreakerHint,
} from './core';
import { parseSeed, randomSeed } from './rng';

interface GameState {
  seedNum: number;
  seedLabel: string;
  difficulty: DifficultyKey;
  cfg: DifficultyConfig;
  secret: number[];
  history: GuessRecord[];
  draft: number[]; // -1 = empty
  cursor: number;
  ended: boolean;
  won: boolean;
  startTime: number;
}

let state: GameState | null = null;
let selectedDifficulty: DifficultyKey = 'medio';
let timerInterval: number | null = null;
let confirmCallback: (() => void) | null = null;

// DOM refs
const startMenuEl = document.getElementById('startMenu') as HTMLDivElement;
const gameAreaEl = document.getElementById('gameArea') as HTMLDivElement;
const menuDiffGridEl = document.getElementById('menuDiffGrid') as HTMLDivElement;
const menuSeedInputEl = document.getElementById('menuSeedInput') as HTMLInputElement;
const startGameBtnEl = document.getElementById('startGameBtn') as HTMLButtonElement;
const menuHelpBtnEl = document.getElementById('menuHelpBtn') as HTMLButtonElement;

const seedLabelEl = document.getElementById('seedLabel') as HTMLElement;
const diffTagEl = document.getElementById('diffTag') as HTMLElement;
const boardEl = document.getElementById('board') as HTMLDivElement;
const paletteEl = document.getElementById('palette') as HTMLDivElement;

const deleteBtnEl = document.getElementById('deleteBtn') as HTMLButtonElement;
const submitBtnEl = document.getElementById('submitBtn') as HTMLButtonElement;
const hintBtnEl = document.getElementById('hintBtn') as HTMLButtonElement;
const helpBtnEl = document.getElementById('helpBtn') as HTMLButtonElement;
const restartBtnEl = document.getElementById('restartGameBtn') as HTMLButtonElement;
const exitBtnEl = document.getElementById('exitToMenuBtn') as HTMLButtonElement;

const attemptsLabelEl = document.getElementById('attemptsLabel') as HTMLElement;
const timerEl = document.getElementById('timer') as HTMLElement;

const toastEl = document.getElementById('toast') as HTMLDivElement;
const showToast = createToast(toastEl, 2600);

const helpModalEl = document.getElementById('helpModal') as HTMLDivElement;
const helpCloseBtnEl = document.getElementById('helpCloseBtn') as HTMLButtonElement;

const confirmOverlayEl = document.getElementById('confirmOverlay') as HTMLDivElement;
const confirmTitleEl = document.getElementById('confirmTitle') as HTMLElement;
const confirmDescEl = document.getElementById('confirmDesc') as HTMLElement;
const confirmCancelBtnEl = document.getElementById('confirmCancelBtn') as HTMLButtonElement;
const confirmOkBtnEl = document.getElementById('confirmOkBtn') as HTMLButtonElement;

const endOverlayEl = document.getElementById('endOverlay') as HTMLDivElement;
const endModalTitleEl = document.getElementById('endModalTitle') as HTMLElement;
const endStatsEl = document.getElementById('endStats') as HTMLElement;
const endSecretRevealEl = document.getElementById('endSecretReveal') as HTMLDivElement;
const endRestartBtnEl = document.getElementById('endRestartBtn') as HTMLButtonElement;
const endReplayBtnEl = document.getElementById('endReplayBtn') as HTMLButtonElement;
const endHomeBtnEl = document.getElementById('endHomeBtn') as HTMLButtonElement;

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
    if (!state || state.ended) return;
    updateTimerDisplay();
  }, 250);
}

function stopTimer(): void {
  if (timerInterval !== null) {
    clearInterval(timerInterval);
    timerInterval = null;
  }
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
  endOverlayEl.classList.remove('show');
}

function renderPalette(): void {
  if (!state) return;
  paletteEl.innerHTML = '';
  for (let c = 0; c < state.cfg.numColors; c++) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `cb-key c-${c}`;
    btn.textContent = String(c + 1);
    btn.disabled = state.ended;
    btn.setAttribute('aria-label', `Símbolo ${c + 1}`);
    btn.addEventListener('click', () => enterColor(c));
    paletteEl.appendChild(btn);
  }
}

function renderBoard(): void {
  if (!state) return;
  const { cfg, history, draft, cursor, ended } = state;
  const activeIdx = history.length;
  const pegCols = cfg.codeLen <= 4 ? 2 : 3;
  boardEl.style.setProperty('--cb-peg-cols', String(pegCols));
  boardEl.innerHTML = '';

  for (let r = 0; r < cfg.maxAttempts; r++) {
    const row = document.createElement('div');
    const isActive = !ended && r === activeIdx;
    row.className = `cb-row${isActive ? ' active' : ''}`;
    row.dataset.row = String(r);

    const num = document.createElement('span');
    num.className = 'cb-row-num';
    num.textContent = String(r + 1);

    const slots = document.createElement('div');
    slots.className = 'cb-slots';

    const rec = history[r];
    for (let s = 0; s < cfg.codeLen; s++) {
      const slot = document.createElement('button');
      slot.type = 'button';
      slot.className = 'cb-slot';
      const val = rec ? rec.guess[s] : isActive ? draft[s] : -1;
      if (val >= 0) {
        slot.classList.add('filled', `c-${val}`);
        slot.textContent = String(val + 1);
      }
      if (isActive) {
        if (s === cursor) slot.classList.add('cursor');
        slot.addEventListener('click', () => {
          if (!state || state.ended) return;
          state.cursor = s;
          renderBoard();
        });
      } else {
        slot.tabIndex = -1;
      }
      slots.appendChild(slot);
    }

    const pegs = document.createElement('div');
    pegs.className = 'cb-pegs';
    const exact = rec ? rec.exact : 0;
    const misplaced = rec ? rec.misplaced : 0;
    for (let p = 0; p < cfg.codeLen; p++) {
      const peg = document.createElement('span');
      peg.className = 'cb-peg';
      if (p < exact) peg.classList.add('exact');
      else if (p < exact + misplaced) peg.classList.add('misplaced');
      pegs.appendChild(peg);
    }

    row.append(num, slots, pegs);
    boardEl.appendChild(row);
  }

  const shownAttempt = ended ? Math.min(history.length, cfg.maxAttempts) : Math.min(activeIdx + 1, cfg.maxAttempts);
  attemptsLabelEl.textContent = `Intento: ${shownAttempt}/${cfg.maxAttempts}`;
  submitBtnEl.disabled = ended;
  deleteBtnEl.disabled = ended;
  hintBtnEl.disabled = ended;
  renderPalette();
}

function shakeActiveRow(): void {
  const active = boardEl.querySelector('.cb-row.active') as HTMLDivElement | null;
  if (!active) return;
  active.classList.remove('shake');
  void active.offsetWidth;
  active.classList.add('shake');
}

function enterColor(color: number): void {
  if (!state || state.ended) return;
  if (color < 0 || color >= state.cfg.numColors) return;

  if (!state.cfg.allowRepeats) {
    const existingIdx = state.draft.indexOf(color);
    if (existingIdx !== -1 && existingIdx !== state.cursor) {
      showToast(`En Fácil no se repiten símbolos (el ${color + 1} ya está puesto).`);
      return;
    }
  }

  state.draft[state.cursor] = color;
  // Advance cursor to next empty slot if available
  const nextEmpty = state.draft.findIndex((v, i) => i > state!.cursor && v === -1);
  if (nextEmpty !== -1) state.cursor = nextEmpty;
  else {
    const anyEmpty = state.draft.indexOf(-1);
    if (anyEmpty !== -1) state.cursor = anyEmpty;
    else if (state.cursor < state.cfg.codeLen - 1) state.cursor++;
  }
  renderBoard();
}

function clearSlot(): void {
  if (!state || state.ended) return;
  if (state.draft[state.cursor] !== -1) {
    state.draft[state.cursor] = -1;
  } else if (state.cursor > 0) {
    state.cursor--;
    state.draft[state.cursor] = -1;
  }
  renderBoard();
}

function showEndModal(won: boolean): void {
  if (!state) return;
  endModalTitleEl.textContent = won ? '¡Código Descifrado!' : 'Sin intentos';
  endStatsEl.textContent = won
    ? `Resuelto en ${state.history.length} ${state.history.length === 1 ? 'intento' : 'intentos'} (${formatTime(getElapsedSeconds())}).`
    : `No lograste descifrarlo en ${state.cfg.maxAttempts} intentos. El código secreto era:`;
  endSecretRevealEl.innerHTML = '';
  for (const c of state.secret) {
    const tok = document.createElement('div');
    tok.className = `cb-slot filled c-${c}`;
    tok.textContent = String(c + 1);
    endSecretRevealEl.appendChild(tok);
  }
  endOverlayEl.classList.add('show');
}

function submitGuess(): void {
  if (!state || state.ended) return;
  if (state.draft.some((v) => v === -1)) {
    shakeActiveRow();
    showToast(`Completa los ${state.cfg.codeLen} huecos antes de enviar.`);
    return;
  }
  if (!state.cfg.allowRepeats && new Set(state.draft).size !== state.cfg.codeLen) {
    shakeActiveRow();
    showToast('En este modo los símbolos no pueden repetirse.');
    return;
  }

  if (state.cfg.hardMode && state.history.length > 0) {
    const check = checkHardModeConsistency(state.draft, state.history);
    if (!check.valid) {
      shakeActiveRow();
      showToast(
        `Modo estricto: con la fila ${check.rowIndex + 1} daría ${check.actualExact}✓/${check.actualMisplaced}• en vez de ${check.expectedExact}✓/${check.expectedMisplaced}•.`
      );
      return;
    }
  }

  const guess = state.draft.slice();
  const res = evaluateGuess(state.secret, guess);
  state.history.push({ guess, exact: res.exact, misplaced: res.misplaced });
  state.draft = new Array<number>(state.cfg.codeLen).fill(-1);
  state.cursor = 0;

  if (res.exact === state.cfg.codeLen) {
    state.ended = true;
    state.won = true;
    stopTimer();
    updateTimerDisplay();
    renderBoard();
    showEndModal(true);
    return;
  }

  if (state.history.length >= state.cfg.maxAttempts) {
    state.ended = true;
    state.won = false;
    stopTimer();
    updateTimerDisplay();
    renderBoard();
    showEndModal(false);
    return;
  }

  renderBoard();
  const active = boardEl.querySelector('.cb-row.active') as HTMLDivElement | null;
  active?.scrollIntoView({ block: 'nearest' });
}

function applyHint(): void {
  if (!state || state.ended) return;
  const hint = getCodebreakerHint(state.cfg, state.history);
  state.draft = hint.suggestion.slice();
  state.cursor = state.cfg.codeLen - 1;
  renderBoard();
  showToast(
    hint.remaining === 1
      ? '¡Solo queda 1 combinación posible!'
      : `Pista óptima cargada (${hint.remaining} combinaciones posibles).`
  );
}

function startNewGame(diff: DifficultyKey, seedInput: string): void {
  stopTimer();
  closeAllModals();

  const clean = seedInput.trim();
  const seedNum = clean.length > 0 ? parseSeed(clean) : randomSeed();
  const seedLabel = clean.length > 0 ? clean : `#${seedNum}`;
  const cfg = DIFFICULTIES[diff];

  state = {
    seedNum,
    seedLabel,
    difficulty: diff,
    cfg,
    secret: generateSecretCode(seedNum, diff),
    history: [],
    draft: new Array<number>(cfg.codeLen).fill(-1),
    cursor: 0,
    ended: false,
    won: false,
    startTime: Date.now(),
  };

  startMenuEl.classList.add('hidden');
  gameAreaEl.classList.remove('hidden');
  seedLabelEl.textContent = seedLabel;
  diffTagEl.textContent = cfg.tag;
  renderBoard();
  startTimer();
}

function restartCurrentGame(): void {
  if (!state) return;
  state.history = [];
  state.draft = new Array<number>(state.cfg.codeLen).fill(-1);
  state.cursor = 0;
  state.ended = false;
  state.won = false;
  closeAllModals();
  renderBoard();
  startTimer();
}

function exitToMenu(): void {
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
  createHeader({ showBackButton: true, title: 'Código Secreto' });
  buildDifficultyButtons();

  startGameBtnEl.addEventListener('click', () => startNewGame(selectedDifficulty, menuSeedInputEl.value));
  menuSeedInputEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') startNewGame(selectedDifficulty, menuSeedInputEl.value); });
  menuHelpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpCloseBtnEl.addEventListener('click', () => helpModalEl.classList.remove('show'));

  deleteBtnEl.addEventListener('click', clearSlot);
  submitBtnEl.addEventListener('click', submitGuess);
  hintBtnEl.addEventListener('click', applyHint);

  confirmCancelBtnEl.addEventListener('click', hideConfirmModal);
  confirmOkBtnEl.addEventListener('click', () => { const cb = confirmCallback; hideConfirmModal(); if (cb) cb(); });

  restartBtnEl.addEventListener('click', () => {
    if (!state) return;
    if (!state.ended) {
      showConfirmModal('Reiniciar partida', 'Se borrarán los intentos de la misma semilla.', restartCurrentGame);
    } else restartCurrentGame();
  });
  exitBtnEl.addEventListener('click', () => {
    if (state && !state.ended && state.history.length > 0) {
      showConfirmModal('Salir al menú', 'Se perderá la partida actual.', exitToMenu);
    } else exitToMenu();
  });

  endRestartBtnEl.addEventListener('click', restartCurrentGame);
  endReplayBtnEl.addEventListener('click', () => startNewGame(state ? state.difficulty : selectedDifficulty, ''));
  endHomeBtnEl.addEventListener('click', exitToMenu);

  bindModalDismiss(helpModalEl, () => helpModalEl.classList.remove('show'));
  bindModalDismiss(confirmOverlayEl, hideConfirmModal);

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (confirmOverlayEl.classList.contains('show')) hideConfirmModal();
      else if (helpModalEl.classList.contains('show')) helpModalEl.classList.remove('show');
      return;
    }
    if (isAnyOverlayOpen()) return;
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
    if (!state || state.ended || gameAreaEl.classList.contains('hidden')) return;

    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key >= '1' && e.key <= '8') {
      e.preventDefault();
      enterColor(parseInt(e.key, 10) - 1);
      return;
    }
    if (e.key === 'Backspace' || e.key === 'Delete') { e.preventDefault(); clearSlot(); return; }
    if (e.key === 'Enter') { e.preventDefault(); submitGuess(); return; }
    if (e.key === 'ArrowLeft') { e.preventDefault(); state.cursor = Math.max(0, state.cursor - 1); renderBoard(); return; }
    if (e.key === 'ArrowRight') { e.preventDefault(); state.cursor = Math.min(state.cfg.codeLen - 1, state.cursor + 1); renderBoard(); return; }
    if (e.key.toLowerCase() === 'h') { e.preventDefault(); applyHint(); }
  });
}

document.addEventListener('DOMContentLoaded', init);
