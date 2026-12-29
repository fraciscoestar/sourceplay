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
  LadderPuzzle,
  diffIndex,
  generateLadderPuzzle,
  getLadderHint,
  validateLadderStep,
} from './core';
import { ensureFullDictionary, isFullDictReady, removeAccents } from './dict';
import { parseSeed, randomSeed } from './rng';

const KEYBOARD_ROWS: ReadonlyArray<ReadonlyArray<string>> = [
  ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'],
  ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L', 'Ñ'],
  ['ENTER', 'Z', 'X', 'C', 'V', 'B', 'N', 'M', 'BACK'],
];

interface Rung {
  norm: string;
  display: string;
  changedIdx: number; // -1 for start rung
}

interface GameState {
  seedNum: number;
  seedLabel: string;
  difficulty: DifficultyKey;
  puzzle: LadderPuzzle;
  rungs: Rung[];
  draft: string[];
  selectedPos: number;
  solved: boolean;
  startTime: number;
  elapsedBeforeLoad: number;
}

let selectedDifficulty: DifficultyKey = 'medio';
let state: GameState | null = null;
let timerInterval: number | null = null;
let confirmAction: (() => void) | null = null;
let loadGenId = 0;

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
const parBadgeEl = getEl<HTMLElement>('parBadge');
const diffTagEl = getEl<HTMLElement>('diffTag');
const ladderEl = getEl<HTMLDivElement>('ladder');
const loadingVeilEl = getEl<HTMLDivElement>('loadingVeil');
const keyboardEl = getEl<HTMLDivElement>('keyboard');
const undoBtnEl = getEl<HTMLButtonElement>('undoBtn');
const hintBtnEl = getEl<HTMLButtonElement>('hintBtn');
const helpBtnEl = getEl<HTMLButtonElement>('helpBtn');
const restartBtnEl = getEl<HTMLButtonElement>('restartGameBtn');
const exitBtnEl = getEl<HTMLButtonElement>('exitToMenuBtn');
const stepsLabelEl = getEl<HTMLElement>('stepsLabel');
const timerEl = getEl<HTMLElement>('timer');
const toastEl = getEl<HTMLDivElement>('toast');
const helpModalEl = getEl<HTMLDivElement>('helpModal');
const helpCloseBtnEl = getEl<HTMLButtonElement>('helpCloseBtn');
const confirmOverlayEl = getEl<HTMLDivElement>('confirmOverlay');
const confirmTitleEl = getEl<HTMLElement>('confirmTitle');
const confirmDescEl = getEl<HTMLElement>('confirmDesc');
const confirmCancelBtnEl = getEl<HTMLButtonElement>('confirmCancelBtn');
const confirmOkBtnEl = getEl<HTMLButtonElement>('confirmOkBtn');
const winOverlayEl = getEl<HTMLDivElement>('winOverlay');
const winStatsEl = getEl<HTMLElement>('winStats');
const winOptimalBoxEl = getEl<HTMLDivElement>('winOptimalBox');
const winRestartBtnEl = getEl<HTMLButtonElement>('winRestartBtn');
const winReplayBtnEl = getEl<HTMLButtonElement>('winReplayBtn');
const winHomeBtnEl = getEl<HTMLButtonElement>('winHomeBtn');

const showToast = createToast(toastEl, 2500);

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
    if (!state || state.solved) { stopTimer(); return; }
    timerEl.textContent = formatTime(getElapsedSeconds());
  }, 250);
}

function stopTimer(): void {
  if (timerInterval !== null) { clearInterval(timerInterval); timerInterval = null; }
}

function buildKeyboard(): void {
  keyboardEl.innerHTML = '';
  for (const row of KEYBOARD_ROWS) {
    const rEl = document.createElement('div');
    rEl.className = 'keyboard-row';
    for (const k of row) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'key';
      if (k === 'ENTER') {
        btn.classList.add('key-wide');
        btn.textContent = '⏎';
        btn.setAttribute('aria-label', 'Enviar palabra');
      } else if (k === 'BACK') {
        btn.classList.add('key-wide');
        btn.textContent = '⌫';
        btn.setAttribute('aria-label', 'Borrar letra');
      } else {
        btn.textContent = k;
        btn.setAttribute('aria-label', k);
      }
      btn.addEventListener('click', () => handleKeyInput(k));
      rEl.appendChild(btn);
    }
    keyboardEl.appendChild(rEl);
  }
}

function makeWordRow(letters: string, kind: 'start' | 'done' | 'target', changedIdx: number): HTMLDivElement {
  const row = document.createElement('div');
  row.className = 'wl-row';
  for (let i = 0; i < letters.length; i++) {
    const tile = document.createElement('div');
    tile.className = `wl-tile ${kind}${i === changedIdx ? ' changed' : ''}`;
    tile.textContent = letters[i];
    row.appendChild(tile);
  }
  return row;
}

function renderLadder(): void {
  if (!state) return;
  ladderEl.innerHTML = '';

  for (let ri = 0; ri < state.rungs.length; ri++) {
    const rung = state.rungs[ri];
    const wrap = document.createElement('div');
    wrap.className = `wl-row-wrap${ri === 0 ? ' locked' : ' done'}`;
    const num = document.createElement('span');
    num.className = 'wl-step-num';
    num.textContent = ri === 0 ? '●' : String(ri);
    const kind = ri === 0 ? 'start' : 'done';
    wrap.append(num, makeWordRow(rung.display, kind, rung.changedIdx));

    if (ri > 0 && !state.solved) {
      wrap.title = 'Toca para volver a este peldaño';
      wrap.addEventListener('click', () => rewindTo(ri));
    }
    ladderEl.appendChild(wrap);

    if (ri < state.rungs.length - 1 || !state.solved) {
      const conn = document.createElement('div');
      conn.className = 'wl-connector';
      ladderEl.appendChild(conn);
    }
  }

  if (!state.solved) {
    // Active editable row (starts prefilled with previous rung letters so changing 1 letter is 1 tap!)
    const wrap = document.createElement('div');
    wrap.className = 'wl-row-wrap';
    const num = document.createElement('span');
    num.className = 'wl-step-num';
    num.textContent = String(state.rungs.length);

    const activeRow = document.createElement('div');
    activeRow.className = 'wl-row';
    activeRow.id = 'activeRungRow';
    for (let i = 0; i < state.puzzle.length; i++) {
      const tile = document.createElement('button');
      tile.type = 'button';
      tile.className = `wl-tile active${i === state.selectedPos ? ' selected' : ''}`;
      tile.textContent = state.draft[i] || '';
      tile.setAttribute('aria-label', `Letra ${i + 1}: ${state.draft[i] || 'vacía'}`);
      tile.addEventListener('click', () => {
        if (!state || state.solved) return;
        state.selectedPos = i;
        renderLadder();
      });
      activeRow.appendChild(tile);
    }
    wrap.append(num, activeRow);
    ladderEl.appendChild(wrap);

    const dash = document.createElement('div');
    dash.className = 'wl-connector dashed';
    ladderEl.appendChild(dash);

    // Target word anchored below
    const tWrap = document.createElement('div');
    tWrap.className = 'wl-row-wrap locked';
    const tNum = document.createElement('span');
    tNum.className = 'wl-step-num';
    tNum.textContent = '★';
    tWrap.append(tNum, makeWordRow(state.puzzle.targetDisplay, 'target', -1));
    ladderEl.appendChild(tWrap);
  }

  const steps = state.rungs.length - 1;
  stepsLabelEl.textContent = `Pasos: ${steps}`;
  parBadgeEl.textContent = `Par: ${state.puzzle.par}`;
  undoBtnEl.disabled = state.solved || state.rungs.length <= 1;

  // Keep active row visible when ladder grows
  const activeEl = document.getElementById('activeRungRow');
  if (activeEl) activeEl.scrollIntoView({ block: 'nearest' });
}

function rewindTo(rungIdx: number): void {
  if (!state || state.solved || rungIdx < 0 || rungIdx >= state.rungs.length) return;
  state.rungs = state.rungs.slice(0, rungIdx + 1);
  const last = state.rungs[state.rungs.length - 1];
  state.draft = last.norm.split('');
  state.selectedPos = 0;
  renderLadder();
}

function shakeActive(): void {
  const row = document.getElementById('activeRungRow');
  if (!row) return;
  row.classList.remove('shake');
  void row.offsetWidth;
  row.classList.add('shake');
}

function handleKeyInput(rawKey: string): void {
  if (!state || state.solved || loadingVeilEl.classList.contains('show')) return;

  if (rawKey === 'BACK') {
    const pos = state.selectedPos;
    const prevNorm = state.rungs[state.rungs.length - 1].norm;
    // Restore previous rung's letter on active slot or step left
    if (state.draft[pos] !== prevNorm[pos]) {
      state.draft[pos] = prevNorm[pos];
    } else if (pos > 0) {
      state.selectedPos = pos - 1;
    }
    renderLadder();
    return;
  }

  if (rawKey === 'ENTER') {
    submitDraft();
    return;
  }

  const clean = removeAccents(rawKey.toUpperCase());
  if (!/^[A-ZÑ]$/.test(clean)) return;

  const prevNorm = state.rungs[state.rungs.length - 1].norm;
  state.draft[state.selectedPos] = clean;

  // If the draft now differs from previous rung by exactly 1 letter and matches target, wait for Enter; else keep cursor handy
  if (clean === prevNorm[state.selectedPos] && state.selectedPos < state.puzzle.length - 1) {
    state.selectedPos++;
  }
  renderLadder();
}

function submitDraft(): void {
  if (!state || state.solved) return;
  const prevRung = state.rungs[state.rungs.length - 1];
  const candidate = state.draft.join('');
  const used = new Set(state.rungs.map((r) => r.norm));
  const check = validateLadderStep(prevRung.norm, candidate, used, state.puzzle.length);

  if (!check.ok || !check.norm || !check.display) {
    shakeActive();
    showToast(check.error ?? 'Paso no válido.');
    return;
  }

  state.rungs.push({
    norm: check.norm,
    display: check.display,
    changedIdx: check.changedIndex ?? diffIndex(prevRung.norm, check.norm),
  });
  state.draft = check.norm.split('');

  if (check.norm === state.puzzle.targetNorm) {
    state.solved = true;
    stopTimer();
    const steps = state.rungs.length - 1;
    const secs = getElapsedSeconds();
    timerEl.textContent = formatTime(secs);
    const parMsg = steps <= state.puzzle.par ? '¡Óptimo perfecto!' : `Par: ${state.puzzle.par}`;
    winStatsEl.textContent = `${DIFFICULTIES[state.difficulty].label} · ${steps} pasos (${parMsg}) · ${formatTime(secs)}`;
    winOptimalBoxEl.textContent = `Ruta óptima (${state.puzzle.par}): ${state.puzzle.optimalPath.join(' → ')}`;
    renderLadder();
    window.setTimeout(() => {
      if (state && state.solved) winOverlayEl.classList.add('show');
    }, 220);
    return;
  }

  renderLadder();
}

function triggerHint(): void {
  if (!state || state.solved || loadingVeilEl.classList.contains('show')) return;
  const current = state.rungs[state.rungs.length - 1].norm;
  const hint = getLadderHint(state.puzzle, current, state.rungs.length);
  if (hint.type === 'step' && hint.pos !== undefined && hint.pos >= 0) {
    state.selectedPos = hint.pos;
    state.draft = current.split('');
    renderLadder();
  }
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
  confirmOverlayEl.classList.remove('show');
  winOverlayEl.classList.remove('show');
}

function showConfirmModal(title: string, desc: string, onOk: () => void): void {
  confirmTitleEl.textContent = title;
  confirmDescEl.textContent = desc;
  confirmAction = onOk;
  confirmOverlayEl.classList.add('show');
}

function hideConfirmModal(): void { confirmOverlayEl.classList.remove('show'); confirmAction = null; }

function startNewGame(diff: DifficultyKey, rawSeed: string): void {
  stopTimer();
  closeAllModals();
  const myGen = ++loadGenId;

  const trimmed = rawSeed.trim();
  const seedNum = trimmed ? parseSeed(trimmed) : randomSeed();
  const seedLabel = trimmed || String(seedNum);
  const cfg = DIFFICULTIES[diff];

  startMenuEl.classList.add('hidden');
  gameAreaEl.classList.remove('hidden');
  seedLabelEl.textContent = seedLabel;
  diffTagEl.textContent = `${cfg.label.toUpperCase()} · ${cfg.length} LETRAS`;
  loadingVeilEl.classList.add('show');

  const ready = isFullDictReady() ? Promise.resolve() : ensureFullDictionary();
  ready
    .then(() => {
      if (myGen !== loadGenId) return;
      const puzzle = generateLadderPuzzle(seedNum, diff);
      state = {
        seedNum,
        seedLabel,
        difficulty: diff,
        puzzle,
        rungs: [{ norm: puzzle.startNorm, display: puzzle.startDisplay, changedIdx: -1 }],
        draft: puzzle.startNorm.split(''),
        selectedPos: 0,
        solved: false,
        startTime: Date.now(),
        elapsedBeforeLoad: 0,
      };
      loadingVeilEl.classList.remove('show');
      renderLadder();
      startTimer();
    })
    .catch(() => {
      if (myGen !== loadGenId) return;
      loadingVeilEl.classList.remove('show');
      showToast('Error al cargar el diccionario español.');
    });
}

function restartCurrentGame(): void {
  if (!state) return;
  state.rungs = [{ norm: state.puzzle.startNorm, display: state.puzzle.startDisplay, changedIdx: -1 }];
  state.draft = state.puzzle.startNorm.split('');
  state.selectedPos = 0;
  state.solved = false;
  state.elapsedBeforeLoad = 0;
  closeAllModals();
  renderLadder();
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
}

function init(): void {
  createHeader({ showBackButton: true, title: 'Escalera de Palabras' });
  renderDiffMenu();
  buildKeyboard();

  startGameBtnEl.addEventListener('click', () => startNewGame(selectedDifficulty, menuSeedInputEl.value));
  menuSeedInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') startNewGame(selectedDifficulty, menuSeedInputEl.value);
  });
  menuHelpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpCloseBtnEl.addEventListener('click', () => helpModalEl.classList.remove('show'));

  undoBtnEl.addEventListener('click', () => {
    if (state && !state.solved && state.rungs.length > 1) rewindTo(state.rungs.length - 2);
  });
  hintBtnEl.addEventListener('click', triggerHint);
  restartBtnEl.addEventListener('click', () =>
    showConfirmModal('Reiniciar escalera', 'Volverás a la palabra inicial.', restartCurrentGame)
  );
  exitBtnEl.addEventListener('click', () => {
    if (state && !state.solved && state.rungs.length > 1) {
      showConfirmModal('Salir al menú', 'Se perderá el progreso actual.', exitToMenu);
    } else exitToMenu();
  });

  confirmCancelBtnEl.addEventListener('click', hideConfirmModal);
  confirmOkBtnEl.addEventListener('click', () => { const fn = confirmAction; hideConfirmModal(); if (fn) fn(); });
  winRestartBtnEl.addEventListener('click', restartCurrentGame);
  winReplayBtnEl.addEventListener('click', () => startNewGame(state ? state.difficulty : selectedDifficulty, ''));
  winHomeBtnEl.addEventListener('click', exitToMenu);

  bindModalDismiss(helpModalEl, () => helpModalEl.classList.remove('show'));
  bindModalDismiss(confirmOverlayEl, hideConfirmModal);

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { closeAllModals(); return; }
    if (isAnyOverlayOpen()) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
    if (!state || gameAreaEl.classList.contains('hidden') || loadingVeilEl.classList.contains('show')) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    if (e.key === 'Enter') { e.preventDefault(); handleKeyInput('ENTER'); return; }
    if (e.key === 'Backspace') { e.preventDefault(); handleKeyInput('BACK'); return; }
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      state.selectedPos = (state.selectedPos - 1 + state.puzzle.length) % state.puzzle.length;
      renderLadder();
      return;
    }
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      state.selectedPos = (state.selectedPos + 1) % state.puzzle.length;
      renderLadder();
      return;
    }
    if (e.key.length === 1 && /^[A-Za-zÑñÁÉÍÓÚáéíóúÜü]$/.test(e.key)) {
      e.preventDefault();
      handleKeyInput(e.key);
    }
  });
}

document.addEventListener('DOMContentLoaded', init);
