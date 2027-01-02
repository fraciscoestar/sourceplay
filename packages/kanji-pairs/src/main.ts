import {
  bindModalDismiss,
  createHeader,
  createToast,
  formatTime,
  initTheme,
  isAnyOverlayOpen,
  safeGetStorage,
  safeSetStorage,
} from '@sourceplay/shared';
import {
  BOARD_SIZE_ORDER,
  BOARD_SIZES,
  BoardSizeKey,
  CardSpec,
  KanjiBoardDeal,
  PAIR_MODE_META,
  PAIR_MODES,
  PairMode,
  dealKanjiBoard,
  formatStudyBanner,
  getKanjiHint,
  isAvoidableMismatch,
} from './core';
import { NOKEN_META, NOKEN_ORDER, NokenLevel, loadNokenDict } from './dictionaries';
import { parseSeed, randomSeed } from './rng';

const CHECKPOINTS_KEY = 'sourceplay-kanji-pairs-checkpoints-v1';
const BEST_KEY = 'sourceplay-kanji-pairs-best-v1';
const MAX_CHECKPOINTS = 3;
const MISMATCH_DELAY_MS = 720;
const HINT_PEEK_MS = 950;

function randomSeedString(): string {
  return String((randomSeed() % 900000) + 100000);
}

interface SavedCheckpoint {
  id: string;
  name: string;
  noken: NokenLevel;
  pairMode: PairMode;
  sizeKey: BoardSizeKey;
  seedStr: string;
  matchedPairIds: number[];
  seenIndices: number[];
  attempts: number;
  streak: number;
  bestStreak: number;
  avoidableErrors: number;
  elapsedMs: number;
  savedAt: number;
}

type BestMap = Record<string, { attempts: number; timeSec: number; perfect: boolean }>;

const NOKEN_SET = new Set<string>(NOKEN_ORDER);
const MODE_SET = new Set<string>(PAIR_MODES);
const SIZE_SET = new Set<string>(BOARD_SIZE_ORDER);

function isNoken(v: unknown): v is NokenLevel {
  return typeof v === 'string' && NOKEN_SET.has(v);
}
function isMode(v: unknown): v is PairMode {
  return typeof v === 'string' && MODE_SET.has(v);
}
function isSize(v: unknown): v is BoardSizeKey {
  return typeof v === 'string' && SIZE_SET.has(v);
}
function isNumArray(v: unknown): v is number[] {
  return Array.isArray(v) && v.every((x) => typeof x === 'number' && Number.isInteger(x) && x >= 0);
}
function isCheckpointArray(v: unknown): v is SavedCheckpoint[] {
  if (!Array.isArray(v)) return false;
  return v.every(
    (item) =>
      typeof item === 'object' &&
      item !== null &&
      typeof (item as SavedCheckpoint).id === 'string' &&
      typeof (item as SavedCheckpoint).name === 'string' &&
      isNoken((item as SavedCheckpoint).noken) &&
      isMode((item as SavedCheckpoint).pairMode) &&
      isSize((item as SavedCheckpoint).sizeKey) &&
      typeof (item as SavedCheckpoint).seedStr === 'string' &&
      isNumArray((item as SavedCheckpoint).matchedPairIds) &&
      typeof (item as SavedCheckpoint).elapsedMs === 'number'
  );
}
function isBestMap(v: unknown): v is BestMap {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  for (const val of Object.values(v)) {
    if (typeof val !== 'object' || val === null) return false;
    const e = val as { attempts?: unknown; timeSec?: unknown; perfect?: unknown };
    if (typeof e.attempts !== 'number' || typeof e.timeSec !== 'number' || typeof e.perfect !== 'boolean') {
      return false;
    }
  }
  return true;
}

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
}

function main(): void {
  initTheme();
  createHeader({ showBackButton: true, title: 'Memoria Kanji' });

  const startMenu = byId('startMenu');
  const gameArea = byId('gameArea');
  const menuNokenGrid = byId('menuNokenGrid');
  const menuModeGrid = byId('menuModeGrid');
  const menuDiffGrid = byId('menuDiffGrid');
  const menuSeedInput = byId<HTMLInputElement>('menuSeedInput');
  const startGameBtn = byId<HTMLButtonElement>('startGameBtn');
  const menuHelpBtn = byId<HTMLButtonElement>('menuHelpBtn');

  const seedLabel = byId('seedLabel');
  const pairsBadge = byId('pairsBadge');
  const diffTag = byId('diffTag');
  const boardEl = byId('board');
  const loadingVeil = byId('loadingVeil');
  const studyBanner = byId('studyBanner');
  const glossaryBtn = byId<HTMLButtonElement>('glossaryBtn');

  const createCheckpointBtn = byId<HTMLButtonElement>('createCheckpointBtn');
  const gameLoadCheckpointBtn = byId<HTMLButtonElement>('gameLoadCheckpointBtn');
  const hintBtn = byId<HTMLButtonElement>('hintBtn');
  const helpBtn = byId<HTMLButtonElement>('helpBtn');
  const newGameBtn = byId<HTMLButtonElement>('newGameBtn');
  const restartGameBtn = byId<HTMLButtonElement>('restartGameBtn');
  const exitToMenuBtn = byId<HTMLButtonElement>('exitToMenuBtn');
  const attemptsLabel = byId('attemptsLabel');
  const bestLabel = byId('bestLabel');
  const timerEl = byId('timer');

  const toastEl = byId('toast');
  const showToast = createToast(toastEl, 2400);

  const glossaryModal = byId('glossaryModal');
  const glossarySub = byId('glossarySub');
  const glossaryList = byId('glossaryList');
  const glossaryCloseBtn = byId<HTMLButtonElement>('glossaryCloseBtn');

  const helpModal = byId('helpModal');
  const helpCloseBtn = byId<HTMLButtonElement>('helpCloseBtn');

  const createCpOverlay = byId('createCheckpointOverlay');
  const checkpointNameInput = byId<HTMLInputElement>('checkpointNameInput');
  const cancelCreateCpBtn = byId<HTMLButtonElement>('cancelCreateCheckpointBtn');
  const saveCpBtn = byId<HTMLButtonElement>('saveCheckpointBtn');

  const loadCpOverlay = byId('loadCheckpointOverlay');
  const checkpointListEl = byId('checkpointList');
  const closeLoadCpBtn = byId<HTMLButtonElement>('closeLoadCheckpointBtn');

  const confirmOverlay = byId('confirmOverlay');
  const confirmTitle = byId('confirmTitle');
  const confirmDesc = byId('confirmDesc');
  const confirmCancelBtn = byId<HTMLButtonElement>('confirmCancelBtn');
  const confirmOkBtn = byId<HTMLButtonElement>('confirmOkBtn');

  const winOverlay = byId('winOverlay');
  const winPerfectBadge = byId('winPerfectBadge');
  const winStats = byId('winStats');
  const winGlossary = byId('winGlossary');
  const winRestartBtn = byId<HTMLButtonElement>('winRestartBtn');
  const winReplayBtn = byId<HTMLButtonElement>('winReplayBtn');
  const winHomeBtn = byId<HTMLButtonElement>('winHomeBtn');

  // Menu selections
  let selectedNoken: NokenLevel = 'n5';
  let selectedMode: PairMode = 'kanji-kanji';
  let selectedSize: BoardSizeKey = 'medio';

  // Active game state
  let currentNoken: NokenLevel = 'n5';
  let currentMode: PairMode = 'kanji-kanji';
  let currentSize: BoardSizeKey = 'medio';
  let currentSeedStr = '42';
  let deal: KanjiBoardDeal | null = null;
  let cardEls: HTMLButtonElement[] = [];

  let flippedIndices: number[] = [];
  let mismatchPair: number[] | null = null;
  let mismatchTimeout: number | null = null;
  let peekIndices: number[] = [];
  let peekTimeout: number | null = null;
  let hintIndices: number[] = [];

  let matchedPairIds = new Set<number>();
  let seenIndices = new Set<number>();
  let discoveredPairIds = new Set<number>();
  let seenBeforeTurn = new Set<number>();

  let attempts = 0;
  let streak = 0;
  let bestStreak = 0;
  let avoidableErrors = 0;
  let cursorIndex = -1;
  let gameEnded = false;
  let elapsedBeforeMs = 0;
  let timerStartedAt: number | null = null;
  let timerInterval: number | null = null;
  let pendingConfirmAction: (() => void) | null = null;
  let loadRequestId = 0;

  // Build orthogonal menu selectors
  const nokenBtns = new Map<NokenLevel, HTMLButtonElement>();
  for (const level of NOKEN_ORDER) {
    const meta = NOKEN_META[level];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'kp-noken-btn';
    btn.setAttribute('role', 'radio');
    const title = document.createElement('span');
    title.className = 'kp-noken-title';
    title.textContent = meta.label;
    const cnt = document.createElement('span');
    cnt.className = 'kp-noken-count';
    cnt.textContent = `${meta.count}`;
    btn.append(title, cnt);
    btn.addEventListener('click', () => {
      selectedNoken = level;
      syncMenuSelections();
    });
    menuNokenGrid.appendChild(btn);
    nokenBtns.set(level, btn);
  }

  const modeBtns = new Map<PairMode, HTMLButtonElement>();
  for (const mode of PAIR_MODES) {
    const meta = PAIR_MODE_META[mode];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'kp-mode-btn';
    btn.setAttribute('role', 'radio');
    const title = document.createElement('span');
    title.className = 'kp-mode-title';
    title.textContent = meta.label;
    const sub = document.createElement('span');
    sub.className = 'kp-mode-sub';
    sub.textContent = meta.sub;
    btn.append(title, sub);
    btn.addEventListener('click', () => {
      selectedMode = mode;
      syncMenuSelections();
    });
    menuModeGrid.appendChild(btn);
    modeBtns.set(mode, btn);
  }

  const sizeBtns = new Map<BoardSizeKey, HTMLButtonElement>();
  for (const key of BOARD_SIZE_ORDER) {
    const cfg = BOARD_SIZES[key];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'diff-card';
    btn.setAttribute('role', 'radio');
    const title = document.createElement('span');
    title.className = 'diff-title';
    title.textContent = cfg.label;
    const sub = document.createElement('span');
    sub.className = 'diff-sub';
    sub.textContent = cfg.sub;
    btn.append(title, sub);
    btn.addEventListener('click', () => {
      selectedSize = key;
      syncMenuSelections();
    });
    menuDiffGrid.appendChild(btn);
    sizeBtns.set(key, btn);
  }

  function syncMenuSelections(): void {
    for (const [k, btn] of nokenBtns.entries()) {
      const sel = k === selectedNoken;
      btn.classList.toggle('selected', sel);
      btn.setAttribute('aria-checked', sel ? 'true' : 'false');
    }
    for (const [k, btn] of modeBtns.entries()) {
      const sel = k === selectedMode;
      btn.classList.toggle('selected', sel);
      btn.setAttribute('aria-checked', sel ? 'true' : 'false');
    }
    for (const [k, btn] of sizeBtns.entries()) {
      const sel = k === selectedSize;
      btn.classList.toggle('selected', sel);
      btn.setAttribute('aria-checked', sel ? 'true' : 'false');
    }
  }
  syncMenuSelections();

  function bestKey(): string {
    return `${currentNoken}:${currentMode}:${currentSize}`;
  }

  function updateBestLabel(): void {
    const map = safeGetStorage<BestMap>(BEST_KEY, isBestMap, {});
    const b = map[bestKey()];
    bestLabel.textContent = b ? `Mejor: ${b.attempts} int · ${formatTime(b.timeSec)}` : 'Mejor: —';
  }

  function recordBest(finalAttempts: number, timeSec: number, perfect: boolean): void {
    const map = safeGetStorage<BestMap>(BEST_KEY, isBestMap, {});
    const k = bestKey();
    const prev = map[k];
    if (
      !prev ||
      finalAttempts < prev.attempts ||
      (finalAttempts === prev.attempts && timeSec < prev.timeSec)
    ) {
      map[k] = { attempts: finalAttempts, timeSec, perfect: perfect || prev?.perfect || false };
      safeSetStorage(BEST_KEY, map);
    } else if (perfect && !prev.perfect) {
      map[k] = { ...prev, perfect: true };
      safeSetStorage(BEST_KEY, map);
    }
    updateBestLabel();
  }

  function getElapsedMs(): number {
    if (timerStartedAt === null) return elapsedBeforeMs;
    return elapsedBeforeMs + (Date.now() - timerStartedAt);
  }

  function updateTimerDisplay(): void {
    timerEl.textContent = formatTime(getElapsedMs() / 1000);
  }

  function startTimer(): void {
    stopTimer();
    timerStartedAt = Date.now();
    updateTimerDisplay();
    timerInterval = window.setInterval(updateTimerDisplay, 250);
  }

  function pauseTimer(): void {
    if (timerStartedAt !== null) {
      elapsedBeforeMs += Date.now() - timerStartedAt;
      timerStartedAt = null;
    }
    if (timerInterval !== null) {
      clearInterval(timerInterval);
      timerInterval = null;
    }
    updateTimerDisplay();
  }

  function stopTimer(): void {
    if (timerInterval !== null) {
      clearInterval(timerInterval);
      timerInterval = null;
    }
    timerStartedAt = null;
  }

  function clearMismatchTimer(): void {
    if (mismatchTimeout !== null) {
      clearTimeout(mismatchTimeout);
      mismatchTimeout = null;
    }
    mismatchPair = null;
  }

  function clearPeekTimer(): void {
    if (peekTimeout !== null) {
      clearTimeout(peekTimeout);
      peekTimeout = null;
    }
    peekIndices = [];
  }

  function isMobileLayout(): boolean {
    return window.innerWidth <= 520;
  }

  function currentCols(): number {
    const cfg = BOARD_SIZES[currentSize];
    return isMobileLayout() ? cfg.colsMobile : cfg.colsDesktop;
  }

  function applyBoardGridCols(): void {
    const cols = currentCols();
    boardEl.style.setProperty('--kp-cols', String(cols));
    const aspect = currentSize === 'experto' && isMobileLayout() ? '4 / 4.65' : '4 / 4.15';
    boardEl.style.setProperty('--kp-aspect', aspect);
    boardEl.className = `kp-board size-${currentSize}`;
  }

  window.addEventListener('resize', () => {
    if (deal && !gameArea.classList.contains('hidden')) {
      applyBoardGridCols();
    }
  });

  function closeAllModals(): void {
    glossaryModal.classList.remove('show');
    helpModal.classList.remove('show');
    createCpOverlay.classList.remove('show');
    loadCpOverlay.classList.remove('show');
    confirmOverlay.classList.remove('show');
    pendingConfirmAction = null;
    winOverlay.classList.remove('show');
  }

  function showConfirm(title: string, desc: string, onOk: () => void): void {
    confirmTitle.textContent = title;
    confirmDesc.textContent = desc;
    pendingConfirmAction = onOk;
    confirmOverlay.classList.add('show');
  }

  function buildCardElement(card: CardSpec): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `kp-card kind-${card.kind}`;
    btn.dataset.index = String(card.index);
    btn.dataset.pairId = String(card.pairId);
    btn.setAttribute('role', 'gridcell');
    btn.setAttribute('aria-label', 'Carta oculta');

    const inner = document.createElement('span');
    inner.className = 'kp-card-inner';

    const back = document.createElement('span');
    back.className = 'kp-face kp-back';
    const mark = document.createElement('span');
    mark.className = 'kp-back-mark';
    mark.textContent = NOKEN_META[currentNoken].label;
    back.appendChild(mark);

    const front = document.createElement('span');
    front.className = 'kp-face kp-front';

    if (card.kind === 'kanji') {
      const kEl = document.createElement('span');
      const lenCls = `len-${Math.min(4, Math.max(1, card.kanji.length))}`;
      kEl.className = `kp-kanji ${lenCls}`;
      kEl.textContent = card.kanji;
      front.appendChild(kEl);

      // Stamp appears once matched in Kanji <-> Kanji mode
      const stamp = document.createElement('span');
      stamp.className = 'kp-stamp hidden';
      const esEl = document.createElement('span');
      esEl.className = 'kp-stamp-es';
      esEl.textContent = card.es;
      const roEl = document.createElement('span');
      roEl.className = 'kp-stamp-ro';
      roEl.textContent = card.romaji;
      stamp.append(esEl, roEl);
      front.appendChild(stamp);
    } else {
      const esEl = document.createElement('span');
      esEl.className = `kp-es-word${card.es.length >= 13 ? ' is-long' : ''}`;
      esEl.textContent = card.es;
      const roEl = document.createElement('span');
      roEl.className = 'kp-es-romaji';
      roEl.textContent = card.romaji;
      const kTag = document.createElement('span');
      kTag.className = 'kp-es-kanji-tag hidden';
      kTag.textContent = card.kanji;
      front.append(esEl, roEl, kTag);
    }

    inner.append(back, front);
    btn.appendChild(inner);
    btn.addEventListener('click', () => handleCardTap(card.index));
    return btn;
  }

  function renderBoard(): void {
    boardEl.innerHTML = '';
    cardEls = [];
    if (!deal) return;
    applyBoardGridCols();
    for (const card of deal.cards) {
      const el = buildCardElement(card);
      boardEl.appendChild(el);
      cardEls.push(el);
    }
    syncUI();
  }

  function syncUI(): void {
    if (!deal) return;
    const cfg = BOARD_SIZES[currentSize];
    seedLabel.textContent = currentSeedStr;
    pairsBadge.textContent = `Parejas: ${matchedPairIds.size}/${cfg.pairs}`;
    diffTag.textContent = `${NOKEN_META[currentNoken].label} · ${cfg.label.toUpperCase()}`;
    attemptsLabel.textContent = `Intentos: ${attempts} · Racha: ${streak}`;
    glossaryBtn.textContent = `Glosario (${discoveredPairIds.size})`;
    hintBtn.disabled = gameEnded;
    updateBestLabel();

    const mismatchSet = new Set(mismatchPair ?? []);
    const flipSet = new Set(flippedIndices);
    const peekSet = new Set(peekIndices);
    const hintSet = new Set(hintIndices);

    for (let i = 0; i < deal.cards.length; i++) {
      const card = deal.cards[i];
      const el = cardEls[i];
      if (!el) continue;
      const isMatched = matchedPairIds.has(card.pairId);
      const isFlipped = flipSet.has(i) || mismatchSet.has(i);
      const isPeeking = peekSet.has(i);

      el.classList.toggle('is-matched', isMatched);
      el.classList.toggle('is-flipped', isFlipped);
      el.classList.toggle('is-peeking', isPeeking);
      el.classList.toggle('is-mismatch', mismatchSet.has(i));
      el.classList.toggle('is-hint', hintSet.has(i));
      el.classList.toggle('is-cursor', i === cursorIndex);

      if (isMatched) {
        el.setAttribute('aria-label', `${card.kanji} ${card.es} ${card.romaji} emparejada`);
      } else if (isFlipped || isPeeking) {
        el.setAttribute(
          'aria-label',
          card.kind === 'kanji' ? card.kanji : `${card.es} (${card.romaji})`
        );
      } else {
        el.setAttribute('aria-label', 'Carta oculta');
      }

      if (card.kind === 'kanji') {
        const stamp = el.querySelector('.kp-stamp');
        if (stamp) {
          stamp.classList.toggle('hidden', !(isMatched && currentMode === 'kanji-kanji'));
        }
      } else {
        const kTag = el.querySelector('.kp-es-kanji-tag');
        if (kTag) {
          kTag.classList.toggle('hidden', !isMatched);
        }
      }
    }
  }

  function renderGlossaryEntries(container: HTMLElement, entries: { kanji: string; romaji: string; es: string }[]): void {
    container.innerHTML = '';
    if (entries.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'checkpoint-empty';
      empty.textContent = 'Aún no has descubierto ningún kanji en este tablero.';
      container.appendChild(empty);
      return;
    }
    for (const e of entries) {
      const row = document.createElement('div');
      row.className = 'kp-glossary-item';
      const kEl = document.createElement('span');
      kEl.className = 'kp-gl-k';
      kEl.textContent = e.kanji;
      const meta = document.createElement('span');
      meta.className = 'kp-gl-meta';
      const esEl = document.createElement('span');
      esEl.className = 'kp-gl-es';
      esEl.textContent = e.es;
      const roEl = document.createElement('span');
      roEl.className = 'kp-gl-ro';
      roEl.textContent = e.romaji;
      meta.append(esEl, roEl);
      row.append(kEl, meta);
      container.appendChild(row);
    }
  }

  function openGlossary(): void {
    if (!deal) return;
    const list = deal.pairs.filter((_, idx) => discoveredPairIds.has(idx) || gameEnded);
    glossarySub.textContent = gameEnded
      ? `Todos los ${deal.pairs.length} kanjis de este tablero (${NOKEN_META[currentNoken].label}).`
      : `${list.length} de ${deal.pairs.length} kanjis descubiertos (${NOKEN_META[currentNoken].label}).`;
    renderGlossaryEntries(glossaryList, list);
    glossaryModal.classList.add('show');
  }

  function handleCardTap(index: number): void {
    if (!deal || gameEnded) return;
    const card = deal.cards[index];
    if (!card || matchedPairIds.has(card.pairId)) return;

    // Immediately dismiss any pending mismatch pair if user taps a new card
    if (mismatchPair !== null) {
      clearMismatchTimer();
    }
    clearPeekTimer();
    hintIndices = [];

    // Ignore tapping the exact same currently open card
    if (flippedIndices.length === 1 && flippedIndices[0] === index) {
      return;
    }

    if (flippedIndices.length === 0) {
      seenBeforeTurn = new Set(seenIndices);
      flippedIndices = [index];
      seenIndices.add(index);
      discoveredPairIds.add(card.pairId);
      studyBanner.textContent = formatStudyBanner(card);
      syncUI();
      return;
    }

    // Second card flipped!
    const firstIdx = flippedIndices[0];
    const firstCard = deal.cards[firstIdx];
    seenIndices.add(index);
    discoveredPairIds.add(card.pairId);
    attempts++;

    if (firstCard.pairId === card.pairId) {
      // MATCH!
      matchedPairIds.add(card.pairId);
      flippedIndices = [];
      streak++;
      if (streak > bestStreak) bestStreak = streak;
      studyBanner.textContent = `✓ ${formatStudyBanner(card)}`;
      syncUI();

      if (matchedPairIds.size >= deal.pairs.length) {
        gameEnded = true;
        pauseTimer();
        const timeSec = Math.floor(getElapsedMs() / 1000);
        const perfect = avoidableErrors === 0;
        recordBest(attempts, timeSec, perfect);
        winPerfectBadge.classList.toggle('hidden', !perfect);
        winStats.textContent = `${deal.pairs.length} parejas en ${attempts} intentos · ${formatTime(timeSec)} · Errores evitables: ${avoidableErrors}`;
        renderGlossaryEntries(winGlossary, deal.pairs);
        winOverlay.classList.add('show');
      }
    } else {
      // MISMATCH
      if (isAvoidableMismatch(deal.cards, firstIdx, index, seenBeforeTurn)) {
        avoidableErrors++;
      }
      streak = 0;
      mismatchPair = [firstIdx, index];
      flippedIndices = [];
      studyBanner.textContent =
        currentMode === 'kanji-kanji'
          ? `${firstCard.kanji}: ${firstCard.es} · ${card.kanji}: ${card.es}`
          : 'No coinciden — toca otra carta para seguir';
      syncUI();

      mismatchTimeout = window.setTimeout(() => {
        mismatchPair = null;
        mismatchTimeout = null;
        syncUI();
      }, MISMATCH_DELAY_MS);
    }
  }

  function handleHint(): void {
    if (!deal || gameEnded) return;
    if (mismatchPair !== null) {
      clearMismatchTimer();
    }
    const hint = getKanjiHint(deal.cards, matchedPairIds, seenIndices, flippedIndices);
    if (!hint) return;

    clearPeekTimer();
    hintIndices = hint.indices.slice();

    if (hint.type === 'known') {
      const target = deal.cards[hint.indices[1]];
      showToast(`Pareja ya vista resaltada (${target.kanji}).`);
      syncUI();
      return;
    }

    // Brief peek of an unseen pair + study banner preview
    peekIndices = hint.indices.slice();
    for (const idx of hint.indices) {
      seenIndices.add(idx);
      discoveredPairIds.add(deal.cards[idx].pairId);
    }
    const c = deal.cards[hint.indices[0]];
    studyBanner.textContent = `Pista: ${formatStudyBanner(c)}`;
    syncUI();

    peekTimeout = window.setTimeout(() => {
      peekIndices = [];
      peekTimeout = null;
      syncUI();
    }, HINT_PEEK_MS);
  }

  async function startGame(
    noken: NokenLevel,
    mode: PairMode,
    size: BoardSizeKey,
    seedStrInput: string,
    checkpoint?: SavedCheckpoint
  ): Promise<void> {
    const reqId = ++loadRequestId;
    closeAllModals();
    clearMismatchTimer();
    clearPeekTimer();

    currentNoken = noken;
    currentMode = mode;
    currentSize = size;
    selectedNoken = noken;
    selectedMode = mode;
    selectedSize = size;
    syncMenuSelections();

    const cleaned = seedStrInput.trim();
    currentSeedStr = cleaned.length > 0 ? cleaned.slice(0, 24) : randomSeedString();

    startMenu.classList.add('hidden');
    gameArea.classList.remove('hidden');
    loadingVeil.classList.add('show');

    try {
      const entries = await loadNokenDict(currentNoken);
      if (reqId !== loadRequestId) return;

      const seedNum = parseSeed(currentSeedStr);
      deal = dealKanjiBoard(entries, seedNum, currentNoken, currentMode, currentSize);

      flippedIndices = [];
      hintIndices = [];
      cursorIndex = -1;
      gameEnded = false;

      if (checkpoint) {
        matchedPairIds = new Set(checkpoint.matchedPairIds.filter((id) => id >= 0 && id < deal!.pairs.length));
        seenIndices = new Set(checkpoint.seenIndices.filter((i) => i >= 0 && i < deal!.cards.length));
        discoveredPairIds = new Set(matchedPairIds);
        for (const i of seenIndices) discoveredPairIds.add(deal.cards[i].pairId);
        attempts = Math.max(0, checkpoint.attempts || 0);
        streak = Math.max(0, checkpoint.streak || 0);
        bestStreak = Math.max(0, checkpoint.bestStreak || 0);
        avoidableErrors = Math.max(0, checkpoint.avoidableErrors || 0);
        elapsedBeforeMs = Math.max(0, checkpoint.elapsedMs || 0);
      } else {
        matchedPairIds = new Set();
        seenIndices = new Set();
        discoveredPairIds = new Set();
        attempts = 0;
        streak = 0;
        bestStreak = 0;
        avoidableErrors = 0;
        elapsedBeforeMs = 0;
      }

      studyBanner.textContent =
        currentMode === 'kanji-kanji'
          ? 'Voltea dos cartas para ver kanji, significado y romaji'
          : 'Une cada kanji con su traducción española y romaji';

      renderBoard();
      startTimer();
    } catch (err) {
      showToast('Error al cargar el diccionario Nōken.');
      console.error(err);
    } finally {
      if (reqId === loadRequestId) {
        loadingVeil.classList.remove('show');
      }
    }
  }

  function hasProgress(): boolean {
    return !gameEnded && (attempts > 0 || matchedPairIds.size > 0 || flippedIndices.length > 0);
  }

  function confirmIfProgress(title: string, desc: string, action: () => void): void {
    if (hasProgress()) showConfirm(title, desc, action);
    else action();
  }

  function getCheckpoints(): SavedCheckpoint[] {
    return safeGetStorage<SavedCheckpoint[]>(CHECKPOINTS_KEY, isCheckpointArray, []);
  }

  function renderCheckpointList(): void {
    const list = getCheckpoints();
    checkpointListEl.innerHTML = '';
    if (list.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'checkpoint-empty';
      empty.textContent = 'No hay checkpoints guardados todavía.';
      checkpointListEl.appendChild(empty);
      return;
    }
    for (const cp of list) {
      const item = document.createElement('div');
      item.className = 'checkpoint-item';
      const info = document.createElement('div');
      info.className = 'checkpoint-info';
      const nameEl = document.createElement('div');
      nameEl.className = 'checkpoint-name';
      nameEl.textContent = cp.name;
      const meta = document.createElement('div');
      meta.className = 'checkpoint-meta';
      meta.textContent = `${NOKEN_META[cp.noken].label} · ${PAIR_MODE_META[cp.pairMode].shortTag} · ${BOARD_SIZES[cp.sizeKey].label} · #${cp.seedStr} · ${cp.matchedPairIds.length}/${BOARD_SIZES[cp.sizeKey].pairs}`;
      info.append(nameEl, meta);

      const actions = document.createElement('div');
      actions.className = 'checkpoint-actions';
      const loadBtn = document.createElement('button');
      loadBtn.type = 'button';
      loadBtn.className = 'btn primary';
      loadBtn.textContent = 'Cargar';
      loadBtn.addEventListener('click', () => {
        loadCpOverlay.classList.remove('show');
        void startGame(cp.noken, cp.pairMode, cp.sizeKey, cp.seedStr, cp);
        showToast(`Checkpoint "${cp.name}" cargado.`);
      });
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn ghost';
      delBtn.textContent = 'Borrar';
      delBtn.addEventListener('click', () => {
        safeSetStorage(
          CHECKPOINTS_KEY,
          getCheckpoints().filter((c) => c.id !== cp.id)
        );
        renderCheckpointList();
      });
      actions.append(loadBtn, delBtn);
      item.append(info, actions);
      checkpointListEl.appendChild(item);
    }
  }

  // Event wiring
  startGameBtn.addEventListener('click', () => {
    void startGame(selectedNoken, selectedMode, selectedSize, menuSeedInput.value);
  });
  menuSeedInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      void startGame(selectedNoken, selectedMode, selectedSize, menuSeedInput.value);
    }
  });
  menuHelpBtn.addEventListener('click', () => helpModal.classList.add('show'));
  helpBtn.addEventListener('click', () => helpModal.classList.add('show'));
  helpCloseBtn.addEventListener('click', () => helpModal.classList.remove('show'));

  glossaryBtn.addEventListener('click', openGlossary);
  glossaryCloseBtn.addEventListener('click', () => glossaryModal.classList.remove('show'));
  hintBtn.addEventListener('click', handleHint);

  newGameBtn.addEventListener('click', () =>
    confirmIfProgress('¿Nueva partida?', `Se repartirá un nuevo tablero ${NOKEN_META[currentNoken].label}.`, () => {
      void startGame(currentNoken, currentMode, currentSize, randomSeedString());
    })
  );
  restartGameBtn.addEventListener('click', () =>
    confirmIfProgress('¿Reiniciar tablero?', 'Se reiniciará esta misma semilla desde cero.', () => {
      void startGame(currentNoken, currentMode, currentSize, currentSeedStr);
    })
  );
  exitToMenuBtn.addEventListener('click', () =>
    confirmIfProgress('¿Volver al menú?', 'Se perderán los cambios no guardados.', () => {
      stopTimer();
      clearMismatchTimer();
      clearPeekTimer();
      closeAllModals();
      gameArea.classList.add('hidden');
      startMenu.classList.remove('hidden');
    })
  );

  winRestartBtn.addEventListener('click', () => {
    void startGame(currentNoken, currentMode, currentSize, currentSeedStr);
  });
  winReplayBtn.addEventListener('click', () => {
    void startGame(currentNoken, currentMode, currentSize, randomSeedString());
  });
  winHomeBtn.addEventListener('click', () => {
    stopTimer();
    closeAllModals();
    gameArea.classList.add('hidden');
    startMenu.classList.remove('hidden');
  });

  createCheckpointBtn.addEventListener('click', () => {
    if (!deal) return;
    checkpointNameInput.value = `${NOKEN_META[currentNoken].label} #${currentSeedStr}`;
    createCpOverlay.classList.add('show');
    checkpointNameInput.focus();
  });
  cancelCreateCpBtn.addEventListener('click', () => createCpOverlay.classList.remove('show'));
  saveCpBtn.addEventListener('click', () => {
    if (!deal) return;
    const rawName = checkpointNameInput.value.trim();
    const name = (rawName || `${NOKEN_META[currentNoken].label} #${currentSeedStr}`).slice(0, 20);
    const list = getCheckpoints();
    const entry: SavedCheckpoint = {
      id: `${Date.now()}-${Math.floor(Math.random() * 10000)}`,
      name,
      noken: currentNoken,
      pairMode: currentMode,
      sizeKey: currentSize,
      seedStr: currentSeedStr,
      matchedPairIds: Array.from(matchedPairIds),
      seenIndices: Array.from(seenIndices),
      attempts,
      streak,
      bestStreak,
      avoidableErrors,
      elapsedMs: getElapsedMs(),
      savedAt: Date.now(),
    };
    list.unshift(entry);
    while (list.length > MAX_CHECKPOINTS) list.pop();
    safeSetStorage(CHECKPOINTS_KEY, list);
    createCpOverlay.classList.remove('show');
    showToast(`Checkpoint "${name}" guardado.`);
  });

  gameLoadCheckpointBtn.addEventListener('click', () => {
    renderCheckpointList();
    loadCpOverlay.classList.add('show');
  });
  closeLoadCpBtn.addEventListener('click', () => loadCpOverlay.classList.remove('show'));

  confirmCancelBtn.addEventListener('click', () => {
    confirmOverlay.classList.remove('show');
    pendingConfirmAction = null;
  });
  confirmOkBtn.addEventListener('click', () => {
    const fn = pendingConfirmAction;
    confirmOverlay.classList.remove('show');
    pendingConfirmAction = null;
    if (fn) fn();
  });

  bindModalDismiss(glossaryModal, () => glossaryModal.classList.remove('show'));
  bindModalDismiss(helpModal, () => helpModal.classList.remove('show'));
  bindModalDismiss(createCpOverlay, () => createCpOverlay.classList.remove('show'));
  bindModalDismiss(loadCpOverlay, () => loadCpOverlay.classList.remove('show'));
  bindModalDismiss(confirmOverlay, () => {
    confirmOverlay.classList.remove('show');
    pendingConfirmAction = null;
  });

  // Keyboard navigation
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (isAnyOverlayOpen()) {
        closeAllModals();
        e.preventDefault();
      }
      return;
    }
    if (gameArea.classList.contains('hidden') || !deal) return;
    if (isAnyOverlayOpen()) return;
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;

    const total = deal.cards.length;
    const cols = currentCols();

    if (e.key === 'ArrowRight') {
      e.preventDefault();
      cursorIndex = cursorIndex < 0 ? 0 : (cursorIndex + 1) % total;
      syncUI();
      return;
    }
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      cursorIndex = cursorIndex < 0 ? total - 1 : (cursorIndex - 1 + total) % total;
      syncUI();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      cursorIndex = cursorIndex < 0 ? 0 : Math.min(total - 1, cursorIndex + cols);
      syncUI();
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      cursorIndex = cursorIndex < 0 ? 0 : Math.max(0, cursorIndex - cols);
      syncUI();
      return;
    }
    if (e.key === 'Enter' || e.key === ' ') {
      if (cursorIndex >= 0 && cursorIndex < total) {
        e.preventDefault();
        handleCardTap(cursorIndex);
      }
      return;
    }
    if (e.key.toLowerCase() === 'g') {
      e.preventDefault();
      openGlossary();
      return;
    }
    if (e.key.toLowerCase() === 'h') {
      e.preventDefault();
      handleHint();
    }
  });

  // URL parameter auto-launch (?noken=...&mode=...&diff=...&seed=...)
  const params = new URLSearchParams(window.location.search);
  const nokenP = params.get('noken');
  const modeP = params.get('mode');
  const diffP = params.get('diff');
  const seedP = params.get('seed');

  if (nokenP && isNoken(nokenP)) selectedNoken = nokenP;
  if (modeP && isMode(modeP)) selectedMode = modeP;
  if (diffP && isSize(diffP)) selectedSize = diffP;
  syncMenuSelections();

  if (seedP) {
    menuSeedInput.value = seedP;
    void startGame(selectedNoken, selectedMode, selectedSize, seedP);
  }
}

main();
