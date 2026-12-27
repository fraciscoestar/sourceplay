import { createHeader } from '@sourceplay/shared';
import { mulberry32, parseSeed, randomSeed } from './rng';
import {
  computeKeyboardStatuses,
  evaluateGuess,
  evaluateLetrosoGuess,
  filterInputChar,
  type TileEvaluation,
} from './wordle-core';
import {
  ensureDictionaryLoaded,
  getSeededWord,
  isDictionaryReady,
  isTooShort,
  isValidWord,
  preloadDictionary,
} from './words';

// State
let hasCustomSeed: boolean = false;
let baseSeedText: string = '';
let customSeed: number = 0;
let gameCount: number = 0;
let seedNum: number = 0;
let prng: () => number = () => 0;
let secretWord: string = '';
let currentGuess: string = '';
let guesses: string[] = [];
let evaluatedGuesses: TileEvaluation[][] = [];
let guessedWords = new Set<string>();
let usedWordsInSession = new Set<string>();
let isGameOver: boolean = true;
let isSubmitting: boolean = false;
let isComposing: boolean = false;
let selectedIndex: number = 0;
let lastPoppedIndex: number | null = null;

// Options
let tildesMode: boolean = false;
let hiddenLengthMode: boolean = false;
let timeTrialMode: boolean = false;

// Timer & Scores
let timerId: number | null = null;
let transitionTimeoutId: number | null = null;
let shakeTimeoutId: number | null = null;
let startTime: number = 0;
let elapsedTime: number = 0;
let timeTrialEndAt: number = 0;
let timeTrialRemaining: number = 300;
let score: number = 0;
let wordStartTime: number = 0;

// DOM Elements
const startMenu = document.getElementById('startMenu') as HTMLDivElement;
const gameArea = document.getElementById('gameArea') as HTMLDivElement;
const menuTildesCheck = document.getElementById('menuTildesCheck') as HTMLInputElement;
const menuHiddenLengthCheck = document.getElementById('menuHiddenLengthCheck') as HTMLInputElement;
const menuTimeTrialCheck = document.getElementById('menuTimeTrialCheck') as HTMLInputElement;
const menuSeedInput = document.getElementById('menuSeedInput') as HTMLInputElement;
const startGameBtn = document.getElementById('startGameBtn') as HTMLButtonElement;
const menuHelpBtn = document.getElementById('menuHelpBtn') as HTMLButtonElement;

const seedLabel = document.getElementById('seedLabel') as HTMLElement;
const scoreLabel = document.getElementById('scoreLabel') as HTMLDivElement;
const scoreCount = document.getElementById('scoreCount') as HTMLElement;
const gameModeTags = document.getElementById('gameModeTags') as HTMLDivElement;
const board = document.getElementById('board') as HTMLDivElement;
const attemptsContainer = document.getElementById('attemptsContainer') as HTMLDivElement;
const hiddenInput = document.getElementById('hiddenInput') as HTMLInputElement;
const keyboardEl = document.getElementById('keyboard') as HTMLDivElement;

const submitGuessBtn = document.getElementById('submitGuessBtn') as HTMLButtonElement;
const skipWordBtn = document.getElementById('skipWordBtn') as HTMLButtonElement;
const helpBtn = document.getElementById('helpBtn') as HTMLButtonElement;
const revealWordBtn = document.getElementById('revealWordBtn') as HTMLButtonElement;
const restartGameBtn = document.getElementById('restartGameBtn') as HTMLButtonElement;
const exitToMenuBtn = document.getElementById('exitToMenuBtn') as HTMLButtonElement;

const timerEl = document.getElementById('timer') as HTMLElement;
const wordStatusLabel = document.getElementById('wordStatusLabel') as HTMLElement;
const toast = document.getElementById('toast') as HTMLDivElement;

// Modals
const helpModal = document.getElementById('helpModal') as HTMLDivElement;
const helpCloseBtn = document.getElementById('helpCloseBtn') as HTMLButtonElement;
const helpLetrosoExamples = document.getElementById('helpLetrosoExamples') as HTMLDivElement;

const endGameOverlay = document.getElementById('endGameOverlay') as HTMLDivElement;
const modalTitle = document.getElementById('modalTitle') as HTMLElement;
const modalDesc = document.getElementById('modalDesc') as HTMLElement;
const modalReplayBtn = document.getElementById('modalReplayBtn') as HTMLButtonElement;
const modalHomeBtn = document.getElementById('modalHomeBtn') as HTMLButtonElement;

const surrenderModal = document.getElementById('surrenderModal') as HTMLDivElement;
const surrenderCancelBtn = document.getElementById('surrenderCancelBtn') as HTMLButtonElement;
const surrenderConfirmBtn = document.getElementById('surrenderConfirmBtn') as HTMLButtonElement;

const keyButtons = new Map<string, HTMLButtonElement>();

let toastTimeout: number | null = null;
function showToast(msg: string): void {
  if (toastTimeout !== null) clearTimeout(toastTimeout);
  toast.textContent = msg;
  toast.classList.add('show');
  toastTimeout = window.setTimeout(() => {
    toast.classList.remove('show');
    toastTimeout = null;
  }, 2200);
}

function isTouchDevice(): boolean {
  return window.matchMedia('(pointer: coarse)').matches;
}

function focusInputIfDesktop(): void {
  if (!isGameOver && !isAnyModalOpen() && !isTouchDevice()) {
    hiddenInput.focus();
  }
}

function isAnyModalOpen(): boolean {
  return (
    surrenderModal.classList.contains('show') ||
    helpModal.classList.contains('show') ||
    endGameOverlay.classList.contains('show')
  );
}

function triggerActiveRowShake(): void {
  const activeRow = board.querySelector('.active-row') as HTMLDivElement | null;
  if (!activeRow) return;
  if (shakeTimeoutId !== null) {
    clearTimeout(shakeTimeoutId);
    shakeTimeoutId = null;
  }
  activeRow.classList.remove('shake');
  void activeRow.offsetWidth;
  activeRow.classList.add('shake');
  shakeTimeoutId = window.setTimeout(() => {
    activeRow.classList.remove('shake');
    shakeTimeoutId = null;
  }, 340);
}

function insertCharacter(char: string): void {
  if (isGameOver || isAnyModalOpen()) return;

  if (hiddenLengthMode) {
    const chars = currentGuess.split('');
    if (selectedIndex < chars.length) {
      chars[selectedIndex] = char;
      lastPoppedIndex = selectedIndex;
      selectedIndex = Math.min(chars.length, selectedIndex + 1);
    } else if (chars.length < 10) {
      chars.push(char);
      lastPoppedIndex = chars.length - 1;
      selectedIndex = chars.length;
    } else {
      return;
    }
    currentGuess = chars.join('');
  } else {
    const maxLen = secretWord.length;
    const chars = currentGuess.split('');
    while (chars.length < maxLen) chars.push(' ');
    chars[selectedIndex] = char;
    lastPoppedIndex = selectedIndex;

    // Advance to next empty tile after selectedIndex, wrapping around to earlier empty tiles
    let nextEmpty = chars.findIndex((c, i) => i > selectedIndex && c === ' ');
    if (nextEmpty === -1) {
      nextEmpty = chars.findIndex((c) => c === ' ');
    }
    if (nextEmpty !== -1) {
      selectedIndex = nextEmpty;
    } else {
      selectedIndex = Math.min(maxLen - 1, selectedIndex + 1);
    }
    currentGuess = chars.join('').trimEnd();
  }

  renderBoard();
}

function handleBackspace(): void {
  if (isGameOver || isAnyModalOpen()) return;
  lastPoppedIndex = null;

  if (hiddenLengthMode) {
    if (currentGuess.length === 0) return;
    const chars = currentGuess.split('');
    if (selectedIndex >= chars.length) {
      chars.pop();
      selectedIndex = chars.length;
    } else {
      chars.splice(selectedIndex, 1);
      selectedIndex = Math.max(0, selectedIndex - 1);
    }
    currentGuess = chars.join('');
  } else {
    const chars = currentGuess.split('');
    const maxLen = secretWord.length;
    while (chars.length < maxLen) chars.push(' ');

    if (chars[selectedIndex] && chars[selectedIndex] !== ' ') {
      chars[selectedIndex] = ' ';
    } else if (selectedIndex > 0) {
      selectedIndex--;
      chars[selectedIndex] = ' ';
    }
    currentGuess = chars.join('').trimEnd();
  }

  renderBoard();
}

function handleDelete(): void {
  if (isGameOver || isAnyModalOpen()) return;
  lastPoppedIndex = null;

  if (hiddenLengthMode) {
    if (selectedIndex >= currentGuess.length) return;
    const chars = currentGuess.split('');
    chars.splice(selectedIndex, 1);
    selectedIndex = Math.min(selectedIndex, chars.length);
    currentGuess = chars.join('');
  } else {
    const chars = currentGuess.split('');
    const maxLen = secretWord.length;
    while (chars.length < maxLen) chars.push(' ');
    chars[selectedIndex] = ' ';
    currentGuess = chars.join('').trimEnd();
  }

  renderBoard();
}

function consumeInputText(text: string): void {
  if (!text || isGameOver || isAnyModalOpen()) return;
  for (const ch of text) {
    const filtered = filterInputChar(ch, tildesMode);
    if (filtered) {
      insertCharacter(filtered);
    }
  }
}

function setupInputHandlers(): void {
  board.addEventListener('click', () => {
    focusInputIfDesktop();
  });

  menuSeedInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !startMenu.classList.contains('hidden') && !isAnyModalOpen()) {
      e.preventDefault();
      startGame();
    }
  });

  hiddenInput.addEventListener('compositionstart', () => {
    isComposing = true;
  });

  hiddenInput.addEventListener('compositionend', () => {
    isComposing = false;
    const val = hiddenInput.value;
    hiddenInput.value = '';
    consumeInputText(val);
  });

  hiddenInput.addEventListener('input', (e) => {
    if (isGameOver || isAnyModalOpen()) {
      hiddenInput.value = '';
      return;
    }
    const inputEv = e as InputEvent;
    if (inputEv.isComposing || isComposing) {
      return;
    }
    const val = hiddenInput.value;
    hiddenInput.value = '';
    consumeInputText(val);
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (helpModal.classList.contains('show')) {
        closeHelpModal();
        e.preventDefault();
      } else if (surrenderModal.classList.contains('show')) {
        surrenderModal.classList.remove('show');
        focusInputIfDesktop();
        e.preventDefault();
      }
      return;
    }

    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (isAnyModalOpen()) return;
    if (isGameOver || document.activeElement === menuSeedInput) return;

    if (e.key === 'Backspace') {
      handleBackspace();
      e.preventDefault();
    } else if (e.key === 'Delete') {
      handleDelete();
      e.preventDefault();
    } else if (e.key === 'Enter') {
      void submitGuess();
      e.preventDefault();
    } else if (e.key === 'ArrowLeft') {
      if (selectedIndex > 0) {
        selectedIndex--;
        lastPoppedIndex = null;
        renderBoard();
      }
      e.preventDefault();
    } else if (e.key === 'ArrowRight') {
      const maxIdx = hiddenLengthMode
        ? Math.min(currentGuess.length, 9)
        : Math.max(0, secretWord.length - 1);
      if (selectedIndex < maxIdx) {
        selectedIndex++;
        lastPoppedIndex = null;
        renderBoard();
      }
      e.preventDefault();
    } else if (e.key === 'Dead' || e.isComposing || isComposing) {
      // Allow dead-key Spanish accent composition to proceed natively
      return;
    } else if (e.key.length === 1) {
      if (document.activeElement === hiddenInput) return;
      const filtered = filterInputChar(e.key, tildesMode);
      if (filtered) {
        insertCharacter(filtered);
      }
      e.preventDefault();
    }
  }, true);
}

// Game Lifecycle & Timers
function startNewGame(fromMenu: boolean = false): void {
  tildesMode = menuTildesCheck.checked;
  hiddenLengthMode = menuHiddenLengthCheck.checked;
  timeTrialMode = menuTimeTrialCheck.checked;

  if (fromMenu) {
    const typed = menuSeedInput.value.trim();
    hasCustomSeed = typed.length > 0;
    baseSeedText = hasCustomSeed ? typed : String(randomSeed());
    customSeed = parseSeed(baseSeedText);
    gameCount = 0;
    seedLabel.textContent = '#' + baseSeedText;
  } else if (hasCustomSeed) {
    gameCount++;
    seedLabel.textContent = `#${baseSeedText} (${gameCount + 1})`;
  } else {
    baseSeedText = String(randomSeed());
    customSeed = parseSeed(baseSeedText);
    gameCount = 0;
    seedLabel.textContent = '#' + baseSeedText;
  }

  seedNum = (customSeed + gameCount) >>> 0;
  prng = mulberry32(seedNum);

  guesses = [];
  evaluatedGuesses = [];
  guessedWords.clear();
  usedWordsInSession.clear();
  currentGuess = '';
  selectedIndex = 0;
  lastPoppedIndex = null;
  isGameOver = false;
  isSubmitting = false;
  score = 0;
  elapsedTime = 0;
  timeTrialRemaining = 300;
  timeTrialEndAt = Date.now() + 300_000;

  scoreCount.textContent = '0';
  if (timeTrialMode) {
    scoreLabel.classList.remove('hidden');
    skipWordBtn.classList.remove('hidden');
    revealWordBtn.classList.add('hidden');
  } else {
    scoreLabel.classList.add('hidden');
    skipWordBtn.classList.add('hidden');
    revealWordBtn.classList.remove('hidden');
  }

  // Render tags
  gameModeTags.innerHTML = '';
  const tags: string[] = [];
  if (tildesMode) tags.push('Tildes');
  if (hiddenLengthMode) tags.push('Letroso');
  if (timeTrialMode) tags.push('Contrarreloj');
  if (tags.length === 0) tags.push('Normal');
  for (const label of tags) {
    const span = document.createElement('span');
    span.className = 'tag';
    span.textContent = label;
    gameModeTags.appendChild(span);
  }

  startMenu.classList.add('hidden');
  gameArea.classList.remove('hidden');
  endGameOverlay.classList.remove('show');
  surrenderModal.classList.remove('show');
  helpModal.classList.remove('show');

  loadNextWord();
  startTimer();
  void preloadDictionary();

  window.setTimeout(() => focusInputIfDesktop(), 50);
}

function startGame(): void {
  startNewGame(true);
}

function handleVirtualKeyPress(k: string): void {
  if (isGameOver || isAnyModalOpen()) return;
  if (k === 'ENTER') {
    void submitGuess();
  } else if (k === '⌫') {
    handleBackspace();
  } else {
    const filtered = filterInputChar(k, tildesMode);
    if (filtered) {
      insertCharacter(filtered);
    }
  }
}

function renderKeyboard(): void {
  keyboardEl.innerHTML = '';
  keyButtons.clear();

  const rows: string[][] = [
    ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'],
    ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L', 'Ñ'],
    ['Z', 'X', 'C', 'V', 'B', 'N', 'M', '⌫'],
  ];
  if (tildesMode) {
    rows.push(['Á', 'É', 'Í', 'Ó', 'Ú', 'Ü']);
  }

  for (const row of rows) {
    const rowDiv = document.createElement('div');
    rowDiv.className = 'keyboard-row';
    for (const k of row) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'key';
      if (k === '⌫') {
        btn.classList.add('key-wide');
        btn.setAttribute('aria-label', 'Borrar');
      }
      btn.textContent = k;
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
      });
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        btn.blur();
        handleVirtualKeyPress(k);
      });
      rowDiv.appendChild(btn);
      if (k !== '⌫') {
        keyButtons.set(k, btn);
      }
    }
    keyboardEl.appendChild(rowDiv);
  }

  updateKeyboardColors();
}

function updateKeyboardColors(): void {
  const statuses = computeKeyboardStatuses(evaluatedGuesses);
  for (const [char, btn] of keyButtons) {
    btn.classList.remove('correct', 'present', 'absent');
    const st = statuses.get(char);
    if (st) {
      btn.classList.add(st);
    }
  }
}

function loadNextWord(): void {
  if (isGameOver) return;
  secretWord = getSeededWord(prng, tildesMode, timeTrialMode ? usedWordsInSession : undefined);
  usedWordsInSession.add(secretWord);
  guesses = [];
  evaluatedGuesses = [];
  guessedWords.clear();
  currentGuess = '';
  selectedIndex = 0;
  lastPoppedIndex = null;
  wordStartTime = Date.now();
  renderBoard();
  renderKeyboard();
}

function syncTimerDisplay(): void {
  if (timeTrialMode) {
    timeTrialRemaining = Math.max(0, Math.ceil((timeTrialEndAt - Date.now()) / 1000));
    timerEl.textContent = formatTime(timeTrialRemaining);
    if (timeTrialRemaining <= 0) {
      handleTimeTrialEnd();
    }
  } else {
    elapsedTime = Math.floor((Date.now() - startTime) / 1000);
    timerEl.textContent = formatTime(elapsedTime);
  }
}

function startTimer(): void {
  stopTimer();
  startTime = Date.now();
  timeTrialEndAt = Date.now() + 300_000;
  timerId = window.setInterval(syncTimerDisplay, 250);
  syncTimerDisplay();
}

function stopTimer(): void {
  if (timerId !== null) {
    clearInterval(timerId);
    timerId = null;
  }
  if (transitionTimeoutId !== null) {
    clearTimeout(transitionTimeoutId);
    transitionTimeoutId = null;
  }
}

function formatTime(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

function handleSkipWord(): void {
  if (isGameOver || isAnyModalOpen()) return;
  const skippedWord = secretWord;
  const elapsedOnWord = Math.floor((Date.now() - wordStartTime) / 1000);

  if (elapsedOnWord < 30) {
    const penalty = 30 - elapsedOnWord;
    timeTrialEndAt -= penalty * 1000;
    timeTrialRemaining = Math.max(0, Math.ceil((timeTrialEndAt - Date.now()) / 1000));
    timerEl.textContent = formatTime(timeTrialRemaining);
    showToast(`¡Saltado! Era "${skippedWord}" (-${penalty}s)`);
    if (timeTrialRemaining <= 0) {
      handleTimeTrialEnd();
      return;
    }
  } else {
    showToast(`¡Saltado! Era "${skippedWord}"`);
  }

  loadNextWord();
}

function handleRevealWord(): void {
  if (isGameOver) return;
  isGameOver = true;
  stopTimer();
  modalTitle.textContent = 'Partida Terminada';
  modalDesc.textContent = `La palabra secreta era "${secretWord}".`;
  modalReplayBtn.classList.remove('hidden');
  endGameOverlay.classList.add('show');
}

function handleTimeTrialEnd(): void {
  if (isGameOver) return;
  isGameOver = true;
  stopTimer();
  const wordNoun = score === 1 ? 'palabra' : 'palabras';
  modalTitle.textContent = '¡Tiempo Agotado!';
  modalDesc.textContent = `Acertaste ${score} ${wordNoun} (semilla ${seedLabel.textContent}). La última palabra era "${secretWord}".`;
  modalReplayBtn.classList.remove('hidden');
  endGameOverlay.classList.add('show');
}

function createEvaluatedRowElement(
  rowEval: TileEvaluation[],
  letrosoMode: boolean,
  extraClass?: string
): HTMLDivElement {
  const row = document.createElement('div');
  row.className = 'row-guess';
  if (letrosoMode) row.classList.add('letroso-row');
  if (rowEval.length >= 8) row.classList.add('long-word');
  if (extraClass) row.classList.add(extraClass);

  for (let i = 0; i < rowEval.length; i++) {
    const info = rowEval[i];
    const tile = document.createElement('div');
    tile.className = `tile ${info.status}`;
    tile.textContent = info.char;

    if (letrosoMode) {
      tile.classList.add('letroso');
      if (info.isStart) tile.classList.add('is-start');
      if (info.isEnd) tile.classList.add('is-end');
      if (info.connectedLeft) tile.classList.add('connected-left');
      if (info.connectedRight) tile.classList.add('connected-right');

      // Explicitly widen the gap when two adjacent-in-guess greens are NOT neighbors in secret
      if (
        info.status === 'correct' &&
        i + 1 < rowEval.length &&
        rowEval[i + 1].status === 'correct' &&
        !info.connectedRight
      ) {
        tile.classList.add('gap-after');
      }
      if (
        info.status === 'correct' &&
        i > 0 &&
        rowEval[i - 1].status === 'correct' &&
        !info.connectedLeft
      ) {
        tile.classList.add('gap-before');
      }
    }

    row.appendChild(tile);
  }

  return row;
}

function renderBoard(): void {
  board.innerHTML = '';

  // 1. Historical evaluated guesses
  for (let r = 0; r < evaluatedGuesses.length; r++) {
    board.appendChild(createEvaluatedRowElement(evaluatedGuesses[r], hiddenLengthMode));
  }

  // 2. Active guess row
  if (!isGameOver) {
    const activeRow = document.createElement('div');
    activeRow.className = 'row-guess active-row';

    if (hiddenLengthMode) {
      if (selectedIndex > currentGuess.length) {
        selectedIndex = currentGuess.length;
      }
      const chars = currentGuess.split('');
      const hasCursorSlot = chars.length < 10;
      const totalDisplayed = chars.length + (hasCursorSlot ? 1 : 0);
      if (totalDisplayed >= 8) {
        activeRow.classList.add('long-word');
      }

      if (guesses.length === 0 && chars.length === 0) {
        const hint = document.createElement('p');
        hint.className = 'empty-hint';
        hint.textContent = 'Escribe una palabra (4–10 letras)';
        board.appendChild(hint);
      }

      chars.forEach((ch, idx) => {
        const tile = document.createElement('div');
        tile.className = 'tile';
        tile.textContent = ch;
        if (idx === lastPoppedIndex) {
          tile.classList.add('pop');
        }
        if (idx === selectedIndex) {
          tile.classList.add('selected');
        }
        tile.addEventListener('click', (e) => {
          e.stopPropagation();
          if (isGameOver || isAnyModalOpen()) return;
          selectedIndex = idx;
          lastPoppedIndex = null;
          renderBoard();
          window.setTimeout(() => focusInputIfDesktop(), 10);
        });
        activeRow.appendChild(tile);
      });

      if (hasCursorSlot) {
        const cursorTile = document.createElement('div');
        cursorTile.className = 'tile cursor-slot';
        if (selectedIndex === chars.length) {
          cursorTile.classList.add('selected');
        }
        cursorTile.setAttribute('aria-label', 'Añadir letra al final');
        cursorTile.addEventListener('click', (e) => {
          e.stopPropagation();
          if (isGameOver || isAnyModalOpen()) return;
          selectedIndex = chars.length;
          lastPoppedIndex = null;
          renderBoard();
          window.setTimeout(() => focusInputIfDesktop(), 10);
        });
        activeRow.appendChild(cursorTile);
      }
    } else {
      const targetLen = secretWord.length;
      if (selectedIndex >= targetLen) {
        selectedIndex = Math.max(0, targetLen - 1);
      }
      if (targetLen >= 8) {
        activeRow.classList.add('long-word');
      }

      const chars = currentGuess.split('');
      while (chars.length < targetLen) {
        chars.push('');
      }

      chars.forEach((ch, idx) => {
        const tile = document.createElement('div');
        tile.className = 'tile';
        if (ch && ch !== ' ') {
          tile.textContent = ch;
          if (idx === lastPoppedIndex) {
            tile.classList.add('pop');
          }
        }
        if (idx === selectedIndex) {
          tile.classList.add('selected');
        }
        tile.addEventListener('click', (e) => {
          e.stopPropagation();
          if (isGameOver || isAnyModalOpen()) return;
          selectedIndex = idx;
          lastPoppedIndex = null;
          renderBoard();
          window.setTimeout(() => focusInputIfDesktop(), 10);
        });
        activeRow.appendChild(tile);
      });
    }

    board.appendChild(activeRow);
  }

  attemptsContainer.scrollTop = attemptsContainer.scrollHeight;
  wordStatusLabel.textContent = `Intentos: ${guesses.length}`;
}

async function submitGuess(): Promise<void> {
  if (isGameOver || isAnyModalOpen() || isSubmitting) return;

  const cleanGuess = currentGuess.replace(/ /g, '');

  if (isTooShort(cleanGuess)) {
    showToast('Palabra demasiado corta (mínimo 4 letras)');
    triggerActiveRowShake();
    return;
  }

  if (!hiddenLengthMode && (currentGuess.includes(' ') || cleanGuess.length !== secretWord.length)) {
    showToast(`La palabra debe tener ${secretWord.length} letras`);
    triggerActiveRowShake();
    return;
  }

  if (hiddenLengthMode && cleanGuess.length > 10) {
    showToast('Máximo 10 letras');
    triggerActiveRowShake();
    return;
  }

  if (guessedWords.has(cleanGuess)) {
    showToast('Ya has probado esa palabra');
    triggerActiveRowShake();
    return;
  }

  if (!isDictionaryReady()) {
    isSubmitting = true;
    submitGuessBtn.disabled = true;
    showToast('Cargando diccionario…');
    try {
      await ensureDictionaryLoaded();
    } catch {
      showToast('Error al cargar el diccionario');
      return;
    } finally {
      isSubmitting = false;
      submitGuessBtn.disabled = false;
    }
    if (isGameOver) return;
  }

  if (!isValidWord(cleanGuess, tildesMode)) {
    if (tildesMode && isValidWord(cleanGuess, false)) {
      showToast('Revisa las tildes de esta palabra');
    } else {
      showToast('Palabra no encontrada en el diccionario');
    }
    triggerActiveRowShake();
    return;
  }

  const rowEval = evaluateGuess(cleanGuess, secretWord, hiddenLengthMode);
  guesses.push(cleanGuess);
  evaluatedGuesses.push(rowEval);
  guessedWords.add(cleanGuess);

  currentGuess = '';
  selectedIndex = 0;
  lastPoppedIndex = null;

  renderBoard();
  updateKeyboardColors();

  if (cleanGuess === secretWord) {
    handleWin();
  }
}

function handleWin(): void {
  isGameOver = true;
  if (timeTrialMode) {
    score++;
    scoreCount.textContent = String(score);
    showToast('¡Correcto! Siguiente palabra...');
    transitionTimeoutId = window.setTimeout(() => {
      transitionTimeoutId = null;
      isGameOver = false;
      loadNextWord();
    }, 900);
  } else {
    stopTimer();
    const triesNoun = guesses.length === 1 ? 'intento' : 'intentos';
    modalTitle.textContent = '¡Victoria!';
    modalDesc.textContent = `Adivinaste la palabra secreta "${secretWord}" en ${guesses.length} ${triesNoun} y ${formatTime(elapsedTime)}.`;
    modalReplayBtn.classList.remove('hidden');
    endGameOverlay.classList.add('show');
  }
}

function renderHelpExamples(): void {
  const examples: Array<{ guess: string; caption: string }> = [
    {
      guess: 'POBRE',
      caption: 'P y O están en ese orden, pero con letras en medio. E está en la palabra, pero fuera de orden.',
    },
    {
      guess: 'AMPLIA',
      caption: 'M, P y L van juntas y consecutivas en la palabra.',
    },
    {
      guess: 'EJERCITO',
      caption: 'La palabra empieza por EJE (borde izquierdo redondeado) y termina en O (borde derecho redondeado).',
    },
    {
      guess: 'EJEMPLO',
      caption: '¡Palabra exacta! Toda la fila forma una cápsula continua.',
    },
  ];

  helpLetrosoExamples.innerHTML = '';
  for (const ex of examples) {
    const item = document.createElement('div');
    item.className = 'help-example-item';
    const evalRow = evaluateLetrosoGuess(ex.guess, 'EJEMPLO');
    item.appendChild(createEvaluatedRowElement(evalRow, true, 'help-example-row'));

    const caption = document.createElement('p');
    caption.className = 'help-example-caption';
    caption.textContent = ex.caption;
    item.appendChild(caption);

    helpLetrosoExamples.appendChild(item);
  }
}

function openHelpModal(): void {
  helpModal.classList.add('show');
}

function closeHelpModal(): void {
  helpModal.classList.remove('show');
  focusInputIfDesktop();
}

function setupModalBackdropClose(overlay: HTMLDivElement, onClose: () => void): void {
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) {
      onClose();
    }
  });
}

// Button listeners
startGameBtn.addEventListener('click', startGame);
menuHelpBtn.addEventListener('click', openHelpModal);
helpBtn.addEventListener('click', openHelpModal);
helpCloseBtn.addEventListener('click', closeHelpModal);
submitGuessBtn.addEventListener('click', () => {
  void submitGuess();
});
skipWordBtn.addEventListener('click', handleSkipWord);

revealWordBtn.addEventListener('click', () => {
  if (!isGameOver && !isAnyModalOpen()) {
    surrenderModal.classList.add('show');
  }
});
surrenderCancelBtn.addEventListener('click', () => {
  surrenderModal.classList.remove('show');
  focusInputIfDesktop();
});
surrenderConfirmBtn.addEventListener('click', () => {
  surrenderModal.classList.remove('show');
  handleRevealWord();
});

restartGameBtn.addEventListener('click', () => startNewGame(false));

exitToMenuBtn.addEventListener('click', () => {
  stopTimer();
  isGameOver = true;
  surrenderModal.classList.remove('show');
  helpModal.classList.remove('show');
  endGameOverlay.classList.remove('show');
  gameArea.classList.add('hidden');
  startMenu.classList.remove('hidden');
});

modalHomeBtn.addEventListener('click', () => {
  endGameOverlay.classList.remove('show');
  surrenderModal.classList.remove('show');
  helpModal.classList.remove('show');
  isGameOver = true;
  gameArea.classList.add('hidden');
  startMenu.classList.remove('hidden');
});

modalReplayBtn.addEventListener('click', () => {
  endGameOverlay.classList.remove('show');
  startNewGame(false);
});

setupModalBackdropClose(helpModal, closeHelpModal);
setupModalBackdropClose(surrenderModal, () => {
  surrenderModal.classList.remove('show');
  focusInputIfDesktop();
});

// Initialize
createHeader({ showBackButton: true, title: 'Palabra del Día' });
const themeToggleBtn = document.querySelector('.sp-theme-toggle') as HTMLButtonElement | null;
if (themeToggleBtn) {
  themeToggleBtn.addEventListener('click', (e) => {
    if (e.detail > 0) {
      themeToggleBtn.blur();
    }
  });
}
renderHelpExamples();
setupInputHandlers();
window.setTimeout(() => {
  void preloadDictionary();
}, 0);
