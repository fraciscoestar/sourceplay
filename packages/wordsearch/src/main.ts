import {
  bindModalDismiss,
  createHeader,
  createToast,
  formatTime,
  isAnyOverlayOpen,
} from '@sourceplay/shared';
import {
  computeHintZone,
  DIFFICULTIES,
  generateWordSearch,
  getHintZoneSize,
  getSnappedPath,
  LANGUAGE_ORDER,
  LANGUAGES,
  matchExtraPath,
  matchSelectionPath,
  pickJaScript,
  type DifficultyKey,
  type ExtraWordEntry,
  type HintZone,
  type LanguageCode,
  type WordEntry,
  type WordSearchBoard,
} from './core';
import { getCachedLanguageDict, loadLanguageDict } from './dictionaries';
import { randomSeed } from './rng';

// State
let currentDifficulty: DifficultyKey = 'medio';
let currentLang: LanguageCode = 'es';
let activeBoard: WordSearchBoard | null = null;
let foundWords = new Map<string, { path: [number, number][]; color: string }>();
let foundExtras = new Map<string, ExtraWordEntry>();
let activeHintZone: HintZone | null = null;
let hintTimeoutId: number | null = null;
let isGameOver = true;
let startTime = 0;
let timerInterval: number | null = null;
let onConfirmCallback: (() => void) | null = null;
let gameToken = 0;

// Tooltip state
let pinnedTooltipWord: string | null = null;
let tooltipAnchorEl: HTMLElement | null = null;

// Selection state
let activePointerId: number | null = null;
let isDragging = false;
let hasMovedDuringDrag = false;
let startCell: [number, number] | null = null;
let currentCell: [number, number] | null = null;

const CAPSULE_COLORS = [
  '#0F6E64', // teal
  '#233A5E', // navy
  '#C97A18', // warm amber
  '#A3452E', // terracotta
  '#5E4B8B', // plum
  '#2E7D32', // forest
  '#007791', // cerulean
  '#8C4A32', // sienna
  '#6B5B95', // slate violet
  '#3A6B35', // olive
];

// DOM Elements
const startMenuEl = document.getElementById('startMenu') as HTMLDivElement;
const menuSubtitleEl = document.getElementById('menuSubtitle') as HTMLParagraphElement;
const menuLangGrid = document.getElementById('menuLangGrid') as HTMLDivElement;
const menuDiffGrid = document.getElementById('menuDiffGrid') as HTMLDivElement;
const menuSeedInput = document.getElementById('menuSeedInput') as HTMLInputElement;
const startGameBtn = document.getElementById('startGameBtn') as HTMLButtonElement;
const menuHelpBtn = document.getElementById('menuHelpBtn') as HTMLButtonElement;

const gameAreaEl = document.getElementById('gameArea') as HTMLDivElement;
const boardEl = document.getElementById('board') as HTMLDivElement;
const loadingVeilEl = document.getElementById('loadingVeil') as HTMLDivElement;
const svgOverlay = document.getElementById('overlays-svg') as unknown as SVGSVGElement;
const SVG_NS = 'http://www.w3.org/2000/svg';
let foundLayer: SVGGElement | null = null;
let hintLayer: SVGGElement | null = null;
let selectionLayer: SVGGElement | null = null;

const wordListWrapEl = document.getElementById('wordListWrap') as HTMLDivElement;
const wordListEl = document.getElementById('wordList') as HTMLDivElement;
const wordTooltipEl = document.getElementById('wordTooltip') as HTMLDivElement;
const seedLabelEl = document.getElementById('seedLabel') as HTMLElement;
const diffTagEl = document.getElementById('diffTag') as HTMLElement;
const progressLabelEl = document.getElementById('progressLabel') as HTMLElement;
const extrasBtn = document.getElementById('extrasBtn') as HTMLButtonElement;
const timerEl = document.getElementById('timer') as HTMLElement;

const newGameBtn = document.getElementById('newGameBtn') as HTMLButtonElement;
const restartGameBtn = document.getElementById('restartGameBtn') as HTMLButtonElement;
const exitToMenuBtn = document.getElementById('exitToMenuBtn') as HTMLButtonElement;
const hintBtn = document.getElementById('hintBtn') as HTMLButtonElement;
const helpBtn = document.getElementById('helpBtn') as HTMLButtonElement;
const toastEl = document.getElementById('toast') as HTMLDivElement;

const extrasModal = document.getElementById('extrasModal') as HTMLDivElement;
const extrasModalSub = document.getElementById('extrasModalSub') as HTMLElement;
const extrasModalGrid = document.getElementById('extrasModalGrid') as HTMLDivElement;
const extrasCloseBtn = document.getElementById('extrasCloseBtn') as HTMLButtonElement;

const helpModal = document.getElementById('helpModal') as HTMLDivElement;
const helpCloseBtn = document.getElementById('helpCloseBtn') as HTMLButtonElement;

const confirmOverlay = document.getElementById('confirmOverlay') as HTMLDivElement;
const confirmTitle = document.getElementById('confirmTitle') as HTMLElement;
const confirmDesc = document.getElementById('confirmDesc') as HTMLElement;
const confirmCancelBtn = document.getElementById('confirmCancelBtn') as HTMLButtonElement;
const confirmOkBtn = document.getElementById('confirmOkBtn') as HTMLButtonElement;

const winOverlay = document.getElementById('winOverlay') as HTMLDivElement;
const winStatsEl = document.getElementById('winStats') as HTMLElement;
const winNewBtn = document.getElementById('winNewBtn') as HTMLButtonElement;
const winMenuBtn = document.getElementById('winMenuBtn') as HTMLButtonElement;

const showToast = createToast(toastEl, 2400);

function updateMenuSubtitle(): void {
  if (currentLang === 'es') {
    menuSubtitleEl.textContent = 'Encuentra las palabras ocultas en la cuadrícula';
  } else {
    const label = LANGUAGES[currentLang].label.toLowerCase();
    menuSubtitleEl.textContent = `Traduce del español y busca las palabras en ${label}`;
  }
}

function renderMenuLangs(): void {
  menuLangGrid.innerHTML = '';
  for (const code of LANGUAGE_ORDER) {
    const meta = LANGUAGES[code];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'lang-btn';
    btn.dataset.lang = code;
    btn.setAttribute('aria-pressed', code === currentLang ? 'true' : 'false');
    if (code === currentLang) btn.classList.add('active');

    const nameSpan = document.createElement('span');
    nameSpan.className = 'lang-name';
    nameSpan.textContent = meta.label;

    const hintSpan = document.createElement('span');
    hintSpan.className = 'lang-hint';
    hintSpan.textContent = meta.sub;

    btn.append(nameSpan, hintSpan);
    btn.addEventListener('click', () => {
      currentLang = code;
      updateMenuSubtitle();
      Array.from(menuLangGrid.children).forEach((el) => {
        const active = el === btn;
        el.classList.toggle('active', active);
        el.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
    });
    menuLangGrid.appendChild(btn);
  }
  updateMenuSubtitle();
}

function renderMenuDiffs(): void {
  menuDiffGrid.innerHTML = '';
  (Object.keys(DIFFICULTIES) as DifficultyKey[]).forEach((key) => {
    const d = DIFFICULTIES[key];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'diff-vertical-btn';
    btn.dataset.diff = key;
    btn.setAttribute('aria-pressed', key === currentDifficulty ? 'true' : 'false');
    if (key === currentDifficulty) btn.classList.add('active');

    const nameSpan = document.createElement('span');
    nameSpan.className = 'diff-name';
    nameSpan.textContent = d.label;

    const hintSpan = document.createElement('span');
    hintSpan.className = 'diff-hint';
    hintSpan.textContent = d.hint;

    btn.append(nameSpan, hintSpan);
    btn.addEventListener('click', () => {
      currentDifficulty = key;
      Array.from(menuDiffGrid.children).forEach((el) => {
        const active = el === btn;
        el.classList.toggle('active', active);
        el.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
    });
    menuDiffGrid.appendChild(btn);
  });
}

function updateTimerDisplay(): void {
  const sec = Math.floor((Date.now() - startTime) / 1000);
  timerEl.textContent = formatTime(sec);
}

function startTimer(): void {
  stopTimer();
  startTime = Date.now();
  updateTimerDisplay();
  timerInterval = window.setInterval(updateTimerDisplay, 250);
}

function stopTimer(): void {
  if (timerInterval !== null) {
    clearInterval(timerInterval);
    timerInterval = null;
  }
}

function hideTooltip(): void {
  if (tooltipAnchorEl) {
    tooltipAnchorEl.setAttribute('aria-expanded', 'false');
    tooltipAnchorEl = null;
  }
  pinnedTooltipWord = null;
  wordTooltipEl.classList.remove('show');
  wordTooltipEl.setAttribute('aria-hidden', 'true');
}

function showTooltipFor(el: HTMLElement, entry: WordEntry, pin: boolean): void {
  if (tooltipAnchorEl && tooltipAnchorEl !== el) {
    tooltipAnchorEl.setAttribute('aria-expanded', 'false');
  }
  tooltipAnchorEl = el;
  el.setAttribute('aria-expanded', 'true');
  pinnedTooltipWord = pin ? entry.gridWord : null;

  wordTooltipEl.innerHTML = '';
  const main = document.createElement('div');
  main.className = 'ws-tip-main';
  main.textContent = entry.display;
  wordTooltipEl.appendChild(main);

  const subParts: string[] = [];
  if (entry.kanji) subParts.push(entry.kanji);
  if (entry.reading) subParts.push(entry.reading);
  if (subParts.length > 0) {
    const sub = document.createElement('div');
    sub.className = 'ws-tip-sub';
    sub.textContent = subParts.join(' · ');
    wordTooltipEl.appendChild(sub);
  }

  wordTooltipEl.classList.add('show');
  wordTooltipEl.setAttribute('aria-hidden', 'false');

  // Position clamped inside viewport, preferring above the button
  const anchorRect = el.getBoundingClientRect();
  const tipRect = wordTooltipEl.getBoundingClientRect();
  const margin = 8;
  let left = anchorRect.left + anchorRect.width / 2 - tipRect.width / 2;
  left = Math.max(margin, Math.min(window.innerWidth - tipRect.width - margin, left));

  let top = anchorRect.top - tipRect.height - 8;
  if (top < margin) {
    top = Math.min(window.innerHeight - tipRect.height - margin, anchorRect.bottom + 8);
  }
  wordTooltipEl.style.left = `${Math.round(left)}px`;
  wordTooltipEl.style.top = `${Math.round(top)}px`;
}

function clearHintHighlight(): void {
  if (hintTimeoutId !== null) {
    clearTimeout(hintTimeoutId);
    hintTimeoutId = null;
  }
  activeHintZone = null;
  renderHintOverlay();
}

function clearSelection(): void {
  activePointerId = null;
  isDragging = false;
  hasMovedDuringDrag = false;
  startCell = null;
  currentCell = null;
  clearHighlights();
}

function clearHighlights(): void {
  boardEl.querySelectorAll('.cell.selecting, .cell.start-cell').forEach((c) => {
    c.classList.remove('selecting', 'start-cell');
  });
  renderSelectionOverlay([]);
}

function closeExtrasModal(): void {
  extrasModal.classList.remove('show');
}

function openExtrasModal(): void {
  if (!activeBoard) return;
  const foundCount = foundExtras.size;
  const totalCount = activeBoard.extraWords.size;
  extrasModalSub.textContent = `${foundCount} de ${totalCount} ${totalCount === 1 ? 'palabra extra encontrada' : 'palabras extra encontradas'}.`;

  extrasModalGrid.innerHTML = '';
  if (totalCount === 0) {
    const empty = document.createElement('p');
    empty.className = 'extras-empty';
    empty.textContent = 'No hay palabras extra en este tablero.';
    extrasModalGrid.appendChild(empty);
  } else {
    const byLen = new Map<number, ExtraWordEntry[]>();
    for (const item of activeBoard.extraWords.values()) {
      const len = Array.from(item.gridWord).length;
      let bucket = byLen.get(len);
      if (!bucket) {
        bucket = [];
        byLen.set(len, bucket);
      }
      bucket.push(item);
    }

    const locale = activeBoard.lang === 'es' ? 'es' : undefined;
    const unitLabel = activeBoard.lang === 'ja' ? 'kana' : 'letras';
    const lengths = Array.from(byLen.keys()).sort((a, b) => a - b);
    const frag = document.createDocumentFragment();

    for (const len of lengths) {
      const items = byLen.get(len)!;
      items.sort((a, b) => a.display.localeCompare(b.display, locale));

      let groupFound = 0;
      for (const it of items) {
        if (foundExtras.has(it.gridWord)) groupFound++;
      }

      const group = document.createElement('section');
      group.className = 'extras-group';

      const head = document.createElement('div');
      head.className = 'extras-group-head';
      const title = document.createElement('span');
      title.textContent = `${len} ${unitLabel}`;
      const count = document.createElement('span');
      count.className = 'extras-group-count';
      count.textContent = `${groupFound} / ${items.length}`;
      head.append(title, count);

      const chipsWrap = document.createElement('div');
      chipsWrap.className = 'extras-group-chips';
      for (const item of items) {
        const chip = document.createElement('span');
        chip.className = foundExtras.has(item.gridWord) ? 'extra-chip found' : 'extra-chip unfound';
        chip.textContent = item.display;
        chipsWrap.appendChild(chip);
      }

      group.append(head, chipsWrap);
      frag.appendChild(group);
    }

    extrasModalGrid.appendChild(frag);
  }

  hideTooltip();
  extrasModal.classList.add('show');
  extrasCloseBtn.focus();
}

async function setupGame(difficulty: DifficultyKey, seed: string, lang: LanguageCode): Promise<void> {
  const myToken = ++gameToken;
  winOverlay.classList.remove('show');
  confirmOverlay.classList.remove('show');
  helpModal.classList.remove('show');
  closeExtrasModal();
  hideTooltip();
  clearHintHighlight();
  clearSelection();
  stopTimer();

  const jaScript = lang === 'ja' ? pickJaScript(seed) : undefined;
  const langMeta = LANGUAGES[lang];
  seedLabelEl.textContent = `#${seed}`;
  if (lang === 'ja') {
    diffTagEl.textContent = `${DIFFICULTIES[difficulty].label} · ${jaScript === 'katakana' ? 'KATAKANA' : 'HIRAGANA'}`;
  } else if (langMeta.shortTag) {
    diffTagEl.textContent = `${DIFFICULTIES[difficulty].label} · ${langMeta.shortTag}`;
  } else {
    diffTagEl.textContent = DIFFICULTIES[difficulty].label;
  }

  let dict = getCachedLanguageDict(lang, jaScript);
  if (!dict) {
    startMenuEl.classList.add('hidden');
    gameAreaEl.classList.remove('hidden');
    loadingVeilEl.classList.add('show');
    try {
      dict = await loadLanguageDict(lang, jaScript);
    } catch {
      if (myToken !== gameToken) return;
      loadingVeilEl.classList.remove('show');
      showToast('No se pudo cargar el diccionario.');
      goToMenu();
      return;
    }
  }
  if (myToken !== gameToken) return;

  loadingVeilEl.classList.remove('show');
  activeBoard = generateWordSearch(difficulty, seed, { lang, dict, jaScript });
  foundWords.clear();
  foundExtras.clear();
  isGameOver = false;
  hintBtn.disabled = false;

  renderBoard();
  renderWordList();
  updateProgress();
  startTimer();

  startMenuEl.classList.add('hidden');
  gameAreaEl.classList.remove('hidden');
}

function getCellElement(r: number, c: number): HTMLDivElement | null {
  if (!activeBoard) return null;
  return boardEl.children[r * activeBoard.size + c] as HTMLDivElement | null;
}

function getFontSizeForBoard(size: number, lang: LanguageCode): string {
  if (lang === 'ja') {
    if (size >= 14) return 'clamp(9.5px, 2.75vw, 14.5px)';
    if (size >= 12) return 'clamp(10.5px, 3vw, 16px)';
    return 'clamp(12px, 3.6vw, 19px)';
  }
  if (lang === 'ru') {
    if (size >= 14) return 'clamp(9.5px, 2.55vw, 14.5px)';
    if (size >= 12) return 'clamp(10.5px, 2.9vw, 15.5px)';
    return 'clamp(12.5px, 3.5vw, 18.5px)';
  }
  if (size >= 14) return 'clamp(10px, 2.7vw, 15px)';
  if (size >= 12) return 'clamp(11px, 3vw, 16px)';
  return 'clamp(13px, 3.6vw, 19px)';
}

function renderBoard(): void {
  if (!activeBoard) return;
  const size = activeBoard.size;
  boardEl.innerHTML = '';
  boardEl.dataset.lang = activeBoard.lang;
  boardEl.style.gridTemplateColumns = `repeat(${size}, 1fr)`;
  boardEl.style.gridTemplateRows = `repeat(${size}, 1fr)`;
  boardEl.style.setProperty('--cell-font', getFontSizeForBoard(size, activeBoard.lang));

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const cell = document.createElement('div');
      cell.className = 'cell';
      cell.setAttribute('role', 'gridcell');
      cell.setAttribute('aria-label', `Fila ${r + 1}, columna ${c + 1}: ${activeBoard.grid[r][c]}`);

      const span = document.createElement('span');
      span.className = 'letter';
      span.textContent = activeBoard.grid[r][c];
      cell.appendChild(span);

      boardEl.appendChild(cell);
    }
  }

  renderSvgOverlays();
}

function renderWordList(): void {
  if (!activeBoard) return;
  hideTooltip();
  wordListEl.innerHTML = '';
  const isLearn = activeBoard.lang !== 'es';

  for (const w of activeBoard.words) {
    const found = foundWords.get(w.gridWord);

    if (!isLearn) {
      const el = document.createElement('div');
      el.className = 'word-item';
      el.textContent = w.display;
      if (found) {
        el.classList.add('found');
        el.style.setProperty('--word-color', found.color);
      }
      wordListEl.appendChild(el);
      continue;
    }

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'word-item learn-word';
    btn.setAttribute('aria-expanded', 'false');
    btn.setAttribute('aria-describedby', 'wordTooltip');
    btn.dataset.word = w.gridWord;

    const clueSpan = document.createElement('span');
    clueSpan.textContent = w.clue;
    btn.appendChild(clueSpan);

    if (found) {
      btn.classList.add('found');
      btn.style.setProperty('--word-color', found.color);
      const rev = document.createElement('span');
      rev.className = 'word-reveal';
      rev.textContent = `· ${w.display}`;
      btn.appendChild(rev);
    }

    btn.addEventListener('pointerenter', (e) => {
      if (e.pointerType !== 'mouse') return;
      if (pinnedTooltipWord && pinnedTooltipWord !== w.gridWord) return;
      showTooltipFor(btn, w, false);
    });
    btn.addEventListener('pointerleave', (e) => {
      if (e.pointerType !== 'mouse') return;
      if (pinnedTooltipWord === w.gridWord) return;
      hideTooltip();
    });
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (pinnedTooltipWord === w.gridWord) {
        hideTooltip();
      } else {
        showTooltipFor(btn, w, true);
      }
    });
    btn.addEventListener('focus', () => {
      if (!pinnedTooltipWord) showTooltipFor(btn, w, false);
    });
    btn.addEventListener('blur', () => {
      if (pinnedTooltipWord !== w.gridWord) hideTooltip();
    });

    wordListEl.appendChild(btn);
  }
}

function updateProgress(): void {
  if (!activeBoard) return;
  progressLabelEl.textContent = `Palabras: ${foundWords.size} / ${activeBoard.words.length}`;
  extrasBtn.textContent = `Extras: ${foundExtras.size} / ${activeBoard.extraWords.size}`;
  extrasBtn.classList.toggle('has-found', foundExtras.size > 0);
}

function ensureSvgLayers(): {
  found: SVGGElement;
  hint: SVGGElement;
  selection: SVGGElement;
} {
  if (
    !foundLayer ||
    !hintLayer ||
    !selectionLayer ||
    !svgOverlay.contains(foundLayer) ||
    !svgOverlay.contains(hintLayer) ||
    !svgOverlay.contains(selectionLayer)
  ) {
    svgOverlay.innerHTML = '';
    foundLayer = document.createElementNS(SVG_NS, 'g');
    hintLayer = document.createElementNS(SVG_NS, 'g');
    selectionLayer = document.createElementNS(SVG_NS, 'g');
    svgOverlay.append(foundLayer, hintLayer, selectionLayer);
  }
  return {
    found: foundLayer,
    hint: hintLayer,
    selection: selectionLayer,
  };
}

function renderHintOverlay(): void {
  if (!activeBoard) {
    if (hintLayer) hintLayer.innerHTML = '';
    return;
  }
  const size = activeBoard.size;
  svgOverlay.setAttribute('viewBox', `0 0 ${size} ${size}`);
  const { hint } = ensureSvgLayers();
  hint.innerHTML = '';
  if (!activeHintZone) return;

  const rect = document.createElementNS(SVG_NS, 'rect');
  rect.setAttribute('x', String(activeHintZone.left + 0.05));
  rect.setAttribute('y', String(activeHintZone.top + 0.05));
  rect.setAttribute('width', String(activeHintZone.size - 0.1));
  rect.setAttribute('height', String(activeHintZone.size - 0.1));
  rect.setAttribute('rx', '0.24');
  rect.setAttribute('ry', '0.24');
  rect.setAttribute('class', 'hint-zone-rect');
  hint.appendChild(rect);
}

function renderSelectionOverlay(path: [number, number][]): void {
  if (!activeBoard) {
    if (selectionLayer) selectionLayer.innerHTML = '';
    return;
  }
  const size = activeBoard.size;
  svgOverlay.setAttribute('viewBox', `0 0 ${size} ${size}`);
  const { selection } = ensureSvgLayers();
  selection.innerHTML = '';
  if (path.length === 0) return;

  const [r0, c0] = path[0];
  if (path.length >= 2) {
    const [r1, c1] = path[path.length - 1];
    const line = document.createElementNS(SVG_NS, 'line');
    line.setAttribute('x1', String(c0 + 0.5));
    line.setAttribute('y1', String(r0 + 0.5));
    line.setAttribute('x2', String(c1 + 0.5));
    line.setAttribute('y2', String(r1 + 0.5));
    line.setAttribute('stroke-width', '0.82');
    line.setAttribute('class', 'selection-capsule');
    selection.appendChild(line);
  }

  const startCap = document.createElementNS(SVG_NS, 'circle');
  startCap.setAttribute('cx', String(c0 + 0.5));
  startCap.setAttribute('cy', String(r0 + 0.5));
  startCap.setAttribute('r', '0.41');
  startCap.setAttribute('class', 'selection-start-cap');
  selection.appendChild(startCap);
}

function renderSvgOverlays(): void {
  if (!activeBoard) return;
  const size = activeBoard.size;
  svgOverlay.setAttribute('viewBox', `0 0 ${size} ${size}`);
  const { found } = ensureSvgLayers();
  found.innerHTML = '';

  renderHintOverlay();

  for (const data of foundWords.values()) {
    const { path, color } = data;
    if (path.length === 0) continue;
    const [r0, c0] = path[0];
    const [r1, c1] = path[path.length - 1];

    const line = document.createElementNS(SVG_NS, 'line');
    line.setAttribute('x1', String(c0 + 0.5));
    line.setAttribute('y1', String(r0 + 0.5));
    line.setAttribute('x2', String(c1 + 0.5));
    line.setAttribute('y2', String(r1 + 0.5));
    line.setAttribute('stroke', color);
    line.setAttribute('stroke-width', '0.82');
    line.setAttribute('class', 'overlay-capsule');
    found.appendChild(line);
  }
}

function getCoordFromPointer(e: PointerEvent): [number, number] | null {
  if (!activeBoard) return null;
  const rect = boardEl.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return null;
  const relX = e.clientX - rect.left;
  const relY = e.clientY - rect.top;
  const c = Math.floor((relX / rect.width) * activeBoard.size);
  const r = Math.floor((relY / rect.height) * activeBoard.size);
  if (r < 0 || r >= activeBoard.size || c < 0 || c >= activeBoard.size) return null;
  return [r, c];
}

function applyPathHighlight(path: [number, number][]): void {
  clearHighlights();
  if (path.length === 0) return;
  renderSelectionOverlay(path);
  const [sr, sc] = path[0];
  const startEl = getCellElement(sr, sc);
  if (startEl) startEl.classList.add('start-cell');
  for (let i = 1; i < path.length; i++) {
    const el = getCellElement(path[i][0], path[i][1]);
    if (el) el.classList.add('selecting');
  }
}

function pulseExtrasButton(): void {
  extrasBtn.classList.remove('pulse');
  void extrasBtn.offsetWidth;
  extrasBtn.classList.add('pulse');
}

function validateAndConsumePath(path: [number, number][]): boolean {
  if (!activeBoard || path.length < 2) return false;
  const unfound = activeBoard.words.filter((w) => !foundWords.has(w.gridWord));
  const matched: WordEntry | null = matchSelectionPath(activeBoard.grid, path, unfound);
  if (matched) {
    const color = CAPSULE_COLORS[foundWords.size % CAPSULE_COLORS.length];
    foundWords.set(matched.gridWord, { path, color });
    if (activeBoard.lang === 'es') {
      showToast(`¡Encontrada: ${matched.display}!`);
    } else {
      const kanjiPart = matched.kanji ? ` (${matched.kanji})` : '';
      showToast(`¡Encontrada: ${matched.clue} → ${matched.display}${kanjiPart}!`);
    }
    renderWordList();
    renderSvgOverlays();
    updateProgress();
    if (foundWords.size === activeBoard.words.length) {
      handleWin();
    }
    return true;
  }

  // Check if user re-selected an already found target word
  const foundList = activeBoard.words.filter((w) => foundWords.has(w.gridWord));
  const alreadyFound = matchSelectionPath(activeBoard.grid, path, foundList);
  if (alreadyFound) {
    const label = activeBoard.lang === 'es' ? alreadyFound.display : `${alreadyFound.clue} · ${alreadyFound.display}`;
    showToast(`Ya encontraste «${label}».`);
    return false;
  }

  // Check Extra words (curated 3-char + full dict 4–14 chars)
  const extra = matchExtraPath(activeBoard.grid, path, activeBoard.extraWords, foundExtras);
  if (extra) {
    if (foundExtras.has(extra.gridWord)) {
      showToast(`Ya encontraste la palabra extra «${extra.display}».`);
      return false;
    }
    foundExtras.set(extra.gridWord, extra);
    updateProgress();
    pulseExtrasButton();
    showToast(`¡Extra: ${extra.display}!`);
    return true;
  }

  return false;
}

function handleWin(): void {
  if (!activeBoard) return;
  isGameOver = true;
  stopTimer();
  updateTimerDisplay();
  hintBtn.disabled = true;
  clearHintHighlight();
  clearSelection();

  const total = activeBoard.words.length;
  const wordNoun = total === 1 ? 'palabra' : 'palabras';
  const elapsed = formatTime(Math.floor((Date.now() - startTime) / 1000));
  const extrasNote =
    foundExtras.size > 0
      ? ` Extras: ${foundExtras.size}/${activeBoard.extraWords.size}.`
      : '';
  winStatsEl.textContent = `Encontraste ${total} ${wordNoun} en ${elapsed} (semilla #${activeBoard.seed}).${extrasNote}`;
  winOverlay.classList.add('show');
}

function handleHint(): void {
  if (!activeBoard || isGameOver || isAnyOverlayOpen()) return;
  const target = activeBoard.words.find((w) => !foundWords.has(w.gridWord));
  if (!target) return;
  clearHintHighlight();
  const seedKey = `${activeBoard.seed}:${activeBoard.lang}:${target.gridWord}`;
  const zoneSize = getHintZoneSize(activeBoard.size);
  activeHintZone = computeHintZone(target.start, activeBoard.size, seedKey, zoneSize);
  renderHintOverlay();
  // Always name the Spanish clue so Learn mode never spoils the translation
  showToast(`Pista (${zoneSize}×${zoneSize}): busca el inicio de «${target.clue}» en la zona resaltada`);
  hintTimeoutId = window.setTimeout(() => {
    clearHintHighlight();
  }, 3500);
}

// Delegated pointer events on #board (clean drag + tap-tap fallback)
boardEl.addEventListener('pointerdown', (e: PointerEvent) => {
  hideTooltip();
  if (isGameOver || isAnyOverlayOpen() || !activeBoard) return;
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  const coord = getCoordFromPointer(e);
  if (!coord) return;

  e.preventDefault();
  activePointerId = e.pointerId;
  try {
    boardEl.setPointerCapture(e.pointerId);
  } catch {
    // Ignore engines that reject capture on synthetic events
  }

  // Tap-tap completion when a prior startCell was armed and not dragging
  if (startCell && !isDragging) {
    if (startCell[0] === coord[0] && startCell[1] === coord[1]) {
      clearSelection();
      return;
    }
    const path = getSnappedPath(startCell, coord, activeBoard.size);
    if (validateAndConsumePath(path)) {
      clearSelection();
      return;
    }
  }

  isDragging = true;
  hasMovedDuringDrag = false;
  startCell = coord;
  currentCell = coord;
  applyPathHighlight([coord]);
});

boardEl.addEventListener('pointermove', (e: PointerEvent) => {
  if (!isDragging || !startCell || !activeBoard || e.pointerId !== activePointerId) return;
  const coord = getCoordFromPointer(e);
  if (!coord) return;
  if (coord[0] !== startCell[0] || coord[1] !== startCell[1]) {
    hasMovedDuringDrag = true;
  }
  currentCell = coord;
  const path = getSnappedPath(startCell, coord, activeBoard.size);
  applyPathHighlight(path);
});

function finishPointer(e: PointerEvent): void {
  if (e.pointerId !== activePointerId) return;
  if (boardEl.hasPointerCapture && boardEl.hasPointerCapture(e.pointerId)) {
    try {
      boardEl.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
  }
  activePointerId = null;

  if (!isDragging || !startCell || !activeBoard) {
    isDragging = false;
    return;
  }

  const end = currentCell ?? startCell;
  const path = getSnappedPath(startCell, end, activeBoard.size);
  isDragging = false;

  if (hasMovedDuringDrag && path.length >= 2) {
    validateAndConsumePath(path);
    clearSelection();
  } else {
    applyPathHighlight([startCell]);
  }
}

boardEl.addEventListener('pointerup', finishPointer);
boardEl.addEventListener('pointercancel', (e) => {
  if (e.pointerId === activePointerId) {
    clearSelection();
  }
});

// Dismiss pinned tooltip on outside click or word-list scroll
document.addEventListener('click', (e) => {
  if (!pinnedTooltipWord) return;
  const target = e.target as HTMLElement | null;
  if (!target || !target.closest('.learn-word')) {
    hideTooltip();
  }
});
wordListWrapEl.addEventListener('scroll', hideTooltip, { passive: true });
window.addEventListener('resize', hideTooltip, { passive: true });

// Confirmation & modals
function askConfirmation(title: string, desc: string, onConfirm: () => void): void {
  hideTooltip();
  confirmTitle.textContent = title;
  confirmDesc.textContent = desc;
  onConfirmCallback = onConfirm;
  confirmOverlay.classList.add('show');
  confirmCancelBtn.focus();
}

function closeConfirm(): void {
  confirmOverlay.classList.remove('show');
  onConfirmCallback = null;
}

confirmCancelBtn.addEventListener('click', closeConfirm);
confirmOkBtn.addEventListener('click', () => {
  const cb = onConfirmCallback;
  closeConfirm();
  if (cb) cb();
});

function openHelp(): void {
  hideTooltip();
  helpModal.classList.add('show');
  helpCloseBtn.focus();
}

function closeHelp(): void {
  helpModal.classList.remove('show');
}

bindModalDismiss(confirmOverlay, closeConfirm);
bindModalDismiss(helpModal, closeHelp);
bindModalDismiss(extrasModal, closeExtrasModal);

menuHelpBtn.addEventListener('click', openHelp);
helpBtn.addEventListener('click', openHelp);
helpCloseBtn.addEventListener('click', closeHelp);
hintBtn.addEventListener('click', handleHint);
extrasBtn.addEventListener('click', openExtrasModal);
extrasCloseBtn.addEventListener('click', closeExtrasModal);

function goToMenu(): void {
  gameToken++;
  stopTimer();
  clearHintHighlight();
  clearSelection();
  hideTooltip();
  loadingVeilEl.classList.remove('show');
  isGameOver = true;
  winOverlay.classList.remove('show');
  confirmOverlay.classList.remove('show');
  helpModal.classList.remove('show');
  closeExtrasModal();
  gameAreaEl.classList.add('hidden');
  startMenuEl.classList.remove('hidden');
}

function startFromMenu(): void {
  const seed = menuSeedInput.value.trim() || String(randomSeed());
  void setupGame(currentDifficulty, seed, currentLang);
}

startGameBtn.addEventListener('click', startFromMenu);
menuSeedInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !startMenuEl.classList.contains('hidden') && !isAnyOverlayOpen()) {
    e.preventDefault();
    startFromMenu();
  }
});

newGameBtn.addEventListener('click', () => {
  if (!activeBoard) return;
  const doNew = () => void setupGame(activeBoard!.difficulty, String(randomSeed()), activeBoard!.lang);
  if ((foundWords.size === 0 && foundExtras.size === 0) || isGameOver) {
    doNew();
  } else {
    askConfirmation(
      '¿Nueva partida?',
      'Se generará un tablero nuevo y se perderá el progreso actual.',
      doNew
    );
  }
});

restartGameBtn.addEventListener('click', () => {
  if (!activeBoard) return;
  const doRestart = () => void setupGame(activeBoard!.difficulty, activeBoard!.seed, activeBoard!.lang);
  if ((foundWords.size === 0 && foundExtras.size === 0) || isGameOver) {
    doRestart();
  } else {
    askConfirmation(
      '¿Reiniciar partida?',
      'Se borrarán todas las palabras encontradas y se reiniciará el cronómetro.',
      doRestart
    );
  }
});

exitToMenuBtn.addEventListener('click', () => {
  if ((foundWords.size === 0 && foundExtras.size === 0) || isGameOver) {
    goToMenu();
  } else {
    askConfirmation(
      '¿Salir al menú?',
      'Se perderá el progreso de la partida actual.',
      goToMenu
    );
  }
});

winNewBtn.addEventListener('click', () => {
  const nextSeed = String(randomSeed());
  void setupGame(currentDifficulty, nextSeed, currentLang);
});

winMenuBtn.addEventListener('click', goToMenu);

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (extrasModal.classList.contains('show')) {
      closeExtrasModal();
      e.preventDefault();
    } else if (helpModal.classList.contains('show')) {
      closeHelp();
      e.preventDefault();
    } else if (confirmOverlay.classList.contains('show')) {
      closeConfirm();
      e.preventDefault();
    } else if (pinnedTooltipWord) {
      hideTooltip();
      e.preventDefault();
    } else if (!isGameOver && startCell) {
      clearSelection();
      e.preventDefault();
    }
  }
});

// Init
createHeader({ showBackButton: true, title: 'Sopa de Letras' });
renderMenuLangs();
renderMenuDiffs();
