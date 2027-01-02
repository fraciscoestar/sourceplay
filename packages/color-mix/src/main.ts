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
  ColorHint,
  ColorMixPuzzle,
  DIFF_ORDER,
  DIFFICULTIES,
  DifficultyKey,
  PIGMENT_MAP,
  TrialEvaluation,
  evaluateMix,
  formatFormulaText,
  generateColorMixPuzzle,
  getColorMixHint,
  mixByPaletteDrops,
} from './core';
import { parseSeed, randomSeed } from './rng';

function randomSeedString(): string {
  return String((randomSeed() % 900000) + 100000);
}

const CHECKPOINTS_KEY = 'sourceplay-color-mix-checkpoints-v1';
const BEST_SCORES_KEY = 'sourceplay-color-mix-best-v1';
const MAX_CHECKPOINTS = 3;
const MAX_DROPS_PER_TUBE = 12;

interface TrialRecord {
  drops: number[];
  evalResult: TrialEvaluation;
}

interface SavedCheckpoint {
  id: string;
  name: string;
  difficulty: DifficultyKey;
  seedStr: string;
  drops: number[];
  trialsDrops: number[][];
  undoStack: number[][];
  redoStack: number[][];
  elapsedMs: number;
  hintsUsed: number;
  spectrumOn: boolean;
  savedAt: number;
}

type BestScoresMap = Partial<Record<DifficultyKey, { score: number; attempts: number; timeSec: number }>>;

const DIFF_SET = new Set<string>(DIFF_ORDER);

function isDifficultyKey(v: unknown): v is DifficultyKey {
  return typeof v === 'string' && DIFF_SET.has(v);
}

function isNumberArray(v: unknown): v is number[] {
  return Array.isArray(v) && v.every((x) => typeof x === 'number' && Number.isFinite(x) && x >= 0);
}

function isCheckpointArray(v: unknown): v is SavedCheckpoint[] {
  if (!Array.isArray(v)) return false;
  return v.every(
    (item) =>
      typeof item === 'object' &&
      item !== null &&
      typeof (item as SavedCheckpoint).id === 'string' &&
      typeof (item as SavedCheckpoint).name === 'string' &&
      isDifficultyKey((item as SavedCheckpoint).difficulty) &&
      typeof (item as SavedCheckpoint).seedStr === 'string' &&
      isNumberArray((item as SavedCheckpoint).drops) &&
      Array.isArray((item as SavedCheckpoint).trialsDrops) &&
      (item as SavedCheckpoint).trialsDrops.every(isNumberArray) &&
      typeof (item as SavedCheckpoint).elapsedMs === 'number'
  );
}

function isBestScoresMap(v: unknown): v is BestScoresMap {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  for (const [k, val] of Object.entries(v)) {
    if (!isDifficultyKey(k)) return false;
    if (typeof val !== 'object' || val === null) return false;
    const entry = val as { score?: unknown; attempts?: unknown; timeSec?: unknown };
    if (typeof entry.score !== 'number' || typeof entry.attempts !== 'number' || typeof entry.timeSec !== 'number') {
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

function dropsEqual(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function formatLabTick(lab: { L: number; C: number; h: number }): string {
  return `L*${Math.round(lab.L)} · C*${Math.round(lab.C)} · h${Math.round(lab.h)}°`;
}

function formatPercent(score: number): string {
  return `${score.toFixed(1)}%`;
}

function main(): void {
  initTheme();
  createHeader({ showBackButton: true, title: 'Taller de Color' });

  const startMenu = byId('startMenu');
  const gameArea = byId('gameArea');
  const menuDiffGrid = byId('menuDiffGrid');
  const menuSeedInput = byId<HTMLInputElement>('menuSeedInput');
  const startGameBtn = byId<HTMLButtonElement>('startGameBtn');
  const menuHelpBtn = byId<HTMLButtonElement>('menuHelpBtn');

  const seedLabel = byId('seedLabel');
  const attemptsBadge = byId('attemptsBadge');
  const diffTag = byId('diffTag');
  const goalPill = byId('goalPill');
  const targetSwatch = byId('targetSwatch');
  const targetMeta = byId('targetMeta');
  const bowlDropsLabel = byId('bowlDropsLabel');
  const bowlSwatch = byId('bowlSwatch');
  const bowlDabs = byId('bowlDabs');
  const trialsList = byId('trialsList');
  const loadingVeil = byId('loadingVeil');

  const testMixBtn = byId<HTMLButtonElement>('testMixBtn');
  const clearBowlBtn = byId<HTMLButtonElement>('clearBowlBtn');
  const spectrumToggleBtn = byId<HTMLButtonElement>('spectrumToggleBtn');
  const paletteGrid = byId('paletteGrid');

  const undoBtn = byId<HTMLButtonElement>('undoBtn');
  const redoBtn = byId<HTMLButtonElement>('redoBtn');
  const createCheckpointBtn = byId<HTMLButtonElement>('createCheckpointBtn');
  const gameLoadCheckpointBtn = byId<HTMLButtonElement>('gameLoadCheckpointBtn');
  const hintBtn = byId<HTMLButtonElement>('hintBtn');
  const helpBtn = byId<HTMLButtonElement>('helpBtn');
  const newGameBtn = byId<HTMLButtonElement>('newGameBtn');
  const restartGameBtn = byId<HTMLButtonElement>('restartGameBtn');
  const exitToMenuBtn = byId<HTMLButtonElement>('exitToMenuBtn');
  const bestScoreLabel = byId('bestScoreLabel');
  const timerEl = byId('timer');

  const toastEl = byId('toast');
  const showToast = createToast(toastEl, 2400);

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
  const winStats = byId('winStats');
  const winCompare = byId('winCompare');
  const winMasterRecipe = byId('winMasterRecipe');
  const winRestartBtn = byId<HTMLButtonElement>('winRestartBtn');
  const winReplayBtn = byId<HTMLButtonElement>('winReplayBtn');
  const winHomeBtn = byId<HTMLButtonElement>('winHomeBtn');

  const loseOverlay = byId('loseOverlay');
  const loseStats = byId('loseStats');
  const loseCompare = byId('loseCompare');
  const loseMasterRecipe = byId('loseMasterRecipe');
  const loseRestartBtn = byId<HTMLButtonElement>('loseRestartBtn');
  const loseReplayBtn = byId<HTMLButtonElement>('loseReplayBtn');
  const loseHomeBtn = byId<HTMLButtonElement>('loseHomeBtn');

  // Game state
  let selectedDiff: DifficultyKey = 'medio';
  let currentDiff: DifficultyKey = 'medio';
  let currentSeedStr = '42';
  let puzzle: ColorMixPuzzle | null = null;
  let drops: number[] = [];
  let trials: TrialRecord[] = [];
  let undoStack: number[][] = [];
  let redoStack: number[][] = [];
  let activeHint: ColorHint | null = null;
  let hintsUsed = 0;
  let spectrumOn = false;
  let gameEnded = false;
  let elapsedBeforeMs = 0;
  let timerStartedAt: number | null = null;
  let timerInterval: number | null = null;
  let pendingConfirmAction: (() => void) | null = null;
  let tubeEls: HTMLElement[] = [];

  // Build menu difficulty cards
  const diffButtons = new Map<DifficultyKey, HTMLButtonElement>();
  for (const key of DIFF_ORDER) {
    const cfg = DIFFICULTIES[key];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'diff-card';
    btn.dataset.diff = key;
    const title = document.createElement('span');
    title.className = 'diff-title';
    title.textContent = cfg.label;
    const sub = document.createElement('span');
    sub.className = 'diff-sub';
    sub.textContent = cfg.sub;
    btn.append(title, sub);
    btn.addEventListener('click', () => {
      selectedDiff = key;
      syncMenuSelection();
    });
    menuDiffGrid.appendChild(btn);
    diffButtons.set(key, btn);
  }

  function syncMenuSelection(): void {
    for (const [k, btn] of diffButtons.entries()) {
      btn.classList.toggle('selected', k === selectedDiff);
    }
  }
  syncMenuSelection();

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

  function updateBestLabel(): void {
    const map = safeGetStorage<BestScoresMap>(BEST_SCORES_KEY, isBestScoresMap, {});
    const best = map[currentDiff];
    if (!best) {
      bestScoreLabel.textContent = 'Mejor: —';
      return;
    }
    bestScoreLabel.textContent = `Mejor: ${formatPercent(best.score)} (${best.attempts}p)`;
  }

  function recordBestScore(score: number, attempts: number, timeSec: number): void {
    const map = safeGetStorage<BestScoresMap>(BEST_SCORES_KEY, isBestScoresMap, {});
    const prev = map[currentDiff];
    if (
      !prev ||
      score > prev.score + 0.05 ||
      (Math.abs(score - prev.score) <= 0.05 && attempts < prev.attempts) ||
      (Math.abs(score - prev.score) <= 0.05 && attempts === prev.attempts && timeSec < prev.timeSec)
    ) {
      map[currentDiff] = { score, attempts, timeSec: Math.round(timeSec) };
      safeSetStorage(BEST_SCORES_KEY, map);
    }
    updateBestLabel();
  }

  function showConfirm(title: string, desc: string, onConfirm: () => void): void {
    confirmTitle.textContent = title;
    confirmDesc.textContent = desc;
    pendingConfirmAction = onConfirm;
    confirmOverlay.classList.add('show');
  }

  function closeConfirm(): void {
    confirmOverlay.classList.remove('show');
    pendingConfirmAction = null;
  }

  function closeAllModals(): void {
    helpModal.classList.remove('show');
    createCpOverlay.classList.remove('show');
    loadCpOverlay.classList.remove('show');
    closeConfirm();
    winOverlay.classList.remove('show');
    loseOverlay.classList.remove('show');
  }

  function pushUndoSnapshot(): void {
    undoStack.push(drops.slice());
    if (undoStack.length > 60) undoStack.shift();
    redoStack = [];
  }

  function setDrops(nextDrops: number[], recordHistory: boolean): void {
    if (!puzzle || gameEnded) return;
    if (dropsEqual(drops, nextDrops)) return;
    if (recordHistory) pushUndoSnapshot();
    drops = nextDrops.slice();
    activeHint = null;
    renderLiveState();
  }

  function adjustTube(index: number, delta: number): void {
    if (!puzzle || gameEnded) return;
    const cur = drops[index] ?? 0;
    const nextVal = Math.max(0, Math.min(MAX_DROPS_PER_TUBE, cur + delta));
    if (nextVal === cur) return;
    const next = drops.slice();
    next[index] = nextVal;
    setDrops(next, true);
  }

  function totalDrops(): number {
    let s = 0;
    for (let i = 0; i < drops.length; i++) s += drops[i];
    return s;
  }

  function renderPalette(): void {
    paletteGrid.innerHTML = '';
    tubeEls = [];
    if (!puzzle) return;

    puzzle.paletteIds.forEach((id, idx) => {
      const p = PIGMENT_MAP.get(id)!;
      const tube = document.createElement('div');
      tube.className = 'cm-tube';
      tube.dataset.pigmentId = id;
      tube.dataset.idx = String(idx);

      const topBtn = document.createElement('button');
      topBtn.type = 'button';
      topBtn.className = 'cm-tube-top';
      topBtn.setAttribute('aria-label', `Añadir gota de ${p.name}`);
      topBtn.addEventListener('click', () => adjustTube(idx, 1));

      const swatch = document.createElement('span');
      swatch.className = 'cm-tube-swatch';
      swatch.style.backgroundColor = p.hex;

      const info = document.createElement('span');
      info.className = 'cm-tube-info';
      const nameEl = document.createElement('span');
      nameEl.className = 'cm-tube-name';
      nameEl.textContent = p.shortName;
      nameEl.title = p.name;
      const keyEl = document.createElement('span');
      keyEl.className = 'cm-tube-key';
      keyEl.textContent = `[${idx + 1}]`;
      info.append(nameEl, keyEl);

      topBtn.append(swatch, info);

      const steppers = document.createElement('div');
      steppers.className = 'cm-tube-steppers';

      const minusBtn = document.createElement('button');
      minusBtn.type = 'button';
      minusBtn.className = 'cm-step-btn minus';
      minusBtn.textContent = '−';
      minusBtn.setAttribute('aria-label', `Quitar gota de ${p.name}`);
      minusBtn.addEventListener('click', () => adjustTube(idx, -1));

      const countEl = document.createElement('span');
      countEl.className = 'cm-drop-count';
      countEl.textContent = '0';

      const plusBtn = document.createElement('button');
      plusBtn.type = 'button';
      plusBtn.className = 'cm-step-btn plus';
      plusBtn.textContent = '+';
      plusBtn.setAttribute('aria-label', `Añadir gota de ${p.name}`);
      plusBtn.addEventListener('click', () => adjustTube(idx, 1));

      steppers.append(minusBtn, countEl, plusBtn);
      tube.append(topBtn, steppers);
      paletteGrid.appendChild(tube);
      tubeEls.push(tube);
    });
  }

  function renderTrials(): void {
    trialsList.innerHTML = '';
    if (!puzzle) return;

    for (let i = 0; i < puzzle.attempts; i++) {
      const rec = trials[i];
      if (!rec) {
        const slot = document.createElement('div');
        slot.className = 'cm-trial-slot';
        slot.setAttribute('role', 'listitem');
        slot.textContent = `${i + 1}. —`;
        trialsList.appendChild(slot);
        continue;
      }

      const ev = rec.evalResult;
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'cm-trial-row';
      row.setAttribute('role', 'listitem');
      if (ev.passed) row.classList.add('is-pass');

      const idxSpan = document.createElement('span');
      idxSpan.className = 'cm-trial-idx';
      idxSpan.textContent = String(i + 1);

      const strokeWrap = document.createElement('span');
      strokeWrap.className = 'cm-brushstroke';
      const strokeFill = document.createElement('span');
      strokeFill.className = 'cm-brushstroke-fill';
      strokeFill.style.backgroundColor = ev.mix.hex;
      strokeWrap.appendChild(strokeFill);

      const body = document.createElement('span');
      body.className = 'cm-trial-body';

      const top = document.createElement('span');
      top.className = 'cm-trial-top';

      const scoreBadge = document.createElement('span');
      scoreBadge.className = 'cm-trial-score';
      if (ev.passed) scoreBadge.classList.add('pass');
      else if (ev.score >= 82) scoreBadge.classList.add('close');
      else scoreBadge.classList.add('far');
      scoreBadge.textContent = formatPercent(ev.score);
      top.appendChild(scoreBadge);

      if (spectrumOn) {
        const labTick = document.createElement('span');
        labTick.className = 'cm-lab-tick';
        labTick.textContent = formatLabTick(ev.mix.lab);
        top.appendChild(labTick);
      }

      const notesEl = document.createElement('span');
      notesEl.className = 'cm-trial-notes';
      notesEl.textContent = ev.notes.join(' · ');

      const formulaEl = document.createElement('span');
      formulaEl.className = 'cm-trial-formula';
      formulaEl.textContent = formatFormulaText(puzzle.paletteIds, rec.drops, true);

      body.append(top, notesEl, formulaEl);
      row.append(idxSpan, strokeWrap, body);
      row.addEventListener('click', () => {
        if (gameEnded) return;
        setDrops(rec.drops, true);
        showToast(`Muestra #${i + 1} cargada en el cuenco.`);
      });

      trialsList.appendChild(row);
    }
  }

  function renderLiveState(): void {
    if (!puzzle) return;
    const cfg = DIFFICULTIES[currentDiff];
    const sum = totalDrops();
    const remaining = Math.max(0, puzzle.attempts - trials.length);

    seedLabel.textContent = currentSeedStr;
    diffTag.textContent = cfg.tagShort;
    goalPill.textContent = `≥ ${formatPercent(puzzle.threshold)}`;
    attemptsBadge.textContent = `Pruebas: ${trials.length}/${puzzle.attempts}`;
    targetSwatch.style.backgroundColor = puzzle.target.hex;

    targetMeta.innerHTML = '';
    if (spectrumOn) {
      const tick = document.createElement('span');
      tick.className = 'cm-lab-tick';
      tick.textContent = formatLabTick(puzzle.target.lab);
      targetMeta.appendChild(tick);
    } else {
      const note = document.createElement('span');
      note.className = 'cm-meta-note';
      note.textContent = cfg.excludeBlack ? 'Sin Negro Marfil' : 'Muestra de taller';
      targetMeta.appendChild(note);
    }

    bowlDropsLabel.textContent = sum === 1 ? '1 gota' : `${sum} gotas`;

    const currentMix = mixByPaletteDrops(puzzle.paletteIds, drops);
    bowlDabs.innerHTML = '';
    if (!currentMix) {
      bowlSwatch.classList.add('is-empty');
      bowlSwatch.style.backgroundColor = '';
      bowlSwatch.innerHTML = '';
      const hint = document.createElement('span');
      hint.className = 'cm-bowl-empty-hint';
      hint.textContent = 'Añade pigmento';
      bowlSwatch.appendChild(hint);
    } else {
      bowlSwatch.classList.remove('is-empty');
      bowlSwatch.style.backgroundColor = currentMix.hex;
      bowlSwatch.innerHTML = '';
      puzzle.paletteIds.forEach((id, idx) => {
        const count = drops[idx] ?? 0;
        if (count <= 0) return;
        const p = PIGMENT_MAP.get(id)!;
        const chip = document.createElement('span');
        chip.className = 'cm-dab-chip';
        const dot = document.createElement('span');
        dot.className = 'cm-dab-dot';
        dot.style.backgroundColor = p.hex;
        const txt = document.createElement('span');
        txt.textContent = `${count}`;
        chip.append(dot, txt);
        bowlDabs.appendChild(chip);
      });
    }

    // Update palette tube counts & hint pulse
    tubeEls.forEach((tube, idx) => {
      const count = drops[idx] ?? 0;
      const pid = puzzle!.paletteIds[idx];
      tube.classList.toggle('has-drops', count > 0);
      tube.classList.toggle('hint-add', activeHint?.pigmentId === pid && activeHint.action === 'add');
      tube.classList.toggle('hint-reduce', activeHint?.pigmentId === pid && activeHint.action === 'reduce');
      tube.classList.toggle('hint-remove', activeHint?.pigmentId === pid && activeHint.action === 'remove');

      const countEl = tube.querySelector('.cm-drop-count');
      if (countEl) countEl.textContent = String(count);
      const minusBtn = tube.querySelector<HTMLButtonElement>('.cm-step-btn.minus');
      const plusBtn = tube.querySelector<HTMLButtonElement>('.cm-step-btn.plus');
      if (minusBtn) minusBtn.disabled = gameEnded || count <= 0;
      if (plusBtn) plusBtn.disabled = gameEnded || count >= MAX_DROPS_PER_TUBE;
    });

    spectrumToggleBtn.classList.toggle('active', spectrumOn);
    spectrumToggleBtn.setAttribute('aria-pressed', spectrumOn ? 'true' : 'false');
    clearBowlBtn.disabled = gameEnded || sum === 0;
    testMixBtn.disabled = gameEnded || sum === 0 || remaining <= 0;
    testMixBtn.textContent = remaining > 0 ? `Probar muestra (${remaining})` : 'Sin pruebas';
    undoBtn.disabled = gameEnded || undoStack.length === 0;
    redoBtn.disabled = gameEnded || redoStack.length === 0;
    hintBtn.disabled = gameEnded;

    renderTrials();
    updateBestLabel();
  }

  function populateEndComparison(
    compareContainer: HTMLElement,
    recipeContainer: HTMLElement,
    playerEval: TrialEvaluation | null
  ): void {
    if (!puzzle) return;
    compareContainer.innerHTML = '';

    const makeSwatch = (hex: string, label: string) => {
      const card = document.createElement('div');
      card.className = 'cm-modal-swatch';
      const fill = document.createElement('div');
      fill.className = 'cm-modal-swatch-fill';
      fill.style.backgroundColor = hex;
      const cap = document.createElement('div');
      cap.className = 'cm-modal-swatch-label';
      cap.textContent = label;
      card.append(fill, cap);
      return card;
    };

    compareContainer.appendChild(makeSwatch(puzzle.target.hex, `Objetivo · ${formatLabTick(puzzle.target.lab)}`));
    if (playerEval) {
      compareContainer.appendChild(
        makeSwatch(playerEval.mix.hex, `Tu mejor · ${formatPercent(playerEval.score)}`)
      );
    }

    recipeContainer.innerHTML = '';
    const title = document.createElement('div');
    title.className = 'cm-master-title';
    title.textContent = 'Fórmula maestra (100.0%)';
    const chips = document.createElement('div');
    chips.className = 'cm-master-chips';
    puzzle.paletteIds.forEach((id, idx) => {
      const count = puzzle!.recipe[idx];
      if (count <= 0) return;
      const p = PIGMENT_MAP.get(id)!;
      const chip = document.createElement('span');
      chip.className = 'cm-master-chip';
      const dot = document.createElement('span');
      dot.className = 'cm-dab-dot';
      dot.style.backgroundColor = p.hex;
      const lbl = document.createElement('span');
      lbl.textContent = `${count} × ${p.name}`;
      chip.append(dot, lbl);
      chips.appendChild(chip);
    });
    recipeContainer.append(title, chips);
  }

  function submitTrial(): void {
    if (!puzzle || gameEnded) return;
    if (totalDrops() === 0) {
      showToast('Añade al menos una gota antes de probar.');
      return;
    }
    if (trials.length >= puzzle.attempts) return;

    const ev = evaluateMix(puzzle, drops);
    if (!ev) return;

    trials.push({ drops: drops.slice(), evalResult: ev });
    activeHint = null;
    renderLiveState();

    if (ev.passed) {
      gameEnded = true;
      pauseTimer();
      const timeSec = Math.floor(getElapsedMs() / 1000);
      recordBestScore(ev.score, trials.length, timeSec);
      const exactTxt = ev.exactRatio ? ' ¡Proporción exacta!' : '';
      winStats.textContent = `${formatPercent(ev.score)} en ${trials.length}/${puzzle.attempts} ${
        trials.length === 1 ? 'prueba' : 'pruebas'
      } · ${formatTime(timeSec)}${exactTxt}`;
      populateEndComparison(winCompare, winMasterRecipe, ev);
      renderLiveState();
      winOverlay.classList.add('show');
      return;
    }

    if (trials.length >= puzzle.attempts) {
      gameEnded = true;
      pauseTimer();
      const bestTrial = trials.reduce((best, cur) =>
        cur.evalResult.score > best.evalResult.score ? cur : best
      );
      const timeSec = Math.floor(getElapsedMs() / 1000);
      loseStats.textContent = `Mejor intento: ${formatPercent(bestTrial.evalResult.score)} (meta ≥ ${formatPercent(
        puzzle.threshold
      )}) · ${formatTime(timeSec)}`;
      populateEndComparison(loseCompare, loseMasterRecipe, bestTrial.evalResult);
      renderLiveState();
      loseOverlay.classList.add('show');
      return;
    }

    showToast(`${formatPercent(ev.score)} — ${ev.notes[0]}`);
  }

  function handleUndo(): void {
    if (!puzzle || gameEnded || undoStack.length === 0) return;
    redoStack.push(drops.slice());
    drops = undoStack.pop()!;
    activeHint = null;
    renderLiveState();
  }

  function handleRedo(): void {
    if (!puzzle || gameEnded || redoStack.length === 0) return;
    undoStack.push(drops.slice());
    drops = redoStack.pop()!;
    activeHint = null;
    renderLiveState();
  }

  function handleHint(): void {
    if (!puzzle || gameEnded) return;
    hintsUsed++;
    activeHint = getColorMixHint(puzzle, drops);
    renderLiveState();
    showToast(activeHint.message);
  }

  function startPuzzle(diff: DifficultyKey, seedInput: string, fromCheckpoint?: SavedCheckpoint): void {
    closeAllModals();
    currentDiff = diff;
    selectedDiff = diff;
    syncMenuSelection();

    const cleaned = seedInput.trim();
    currentSeedStr = cleaned.length > 0 ? cleaned.slice(0, 24) : randomSeedString();

    startMenu.classList.add('hidden');
    gameArea.classList.remove('hidden');
    loadingVeil.classList.add('show');

    try {
      const seedNum = parseSeed(currentSeedStr);
      puzzle = generateColorMixPuzzle(seedNum, currentDiff);
      const n = puzzle.paletteIds.length;

      if (fromCheckpoint && fromCheckpoint.drops.length === n) {
        drops = fromCheckpoint.drops.map((d) => Math.max(0, Math.min(MAX_DROPS_PER_TUBE, Math.round(d))));
        trials = [];
        for (const tDrops of fromCheckpoint.trialsDrops) {
          if (tDrops.length === n) {
            const ev = evaluateMix(puzzle, tDrops);
            if (ev) trials.push({ drops: tDrops.slice(), evalResult: ev });
          }
        }
        undoStack = Array.isArray(fromCheckpoint.undoStack)
          ? fromCheckpoint.undoStack.filter((u) => u.length === n).map((u) => u.slice())
          : [];
        redoStack = Array.isArray(fromCheckpoint.redoStack)
          ? fromCheckpoint.redoStack.filter((r) => r.length === n).map((r) => r.slice())
          : [];
        elapsedBeforeMs = Math.max(0, fromCheckpoint.elapsedMs || 0);
        hintsUsed = Math.max(0, fromCheckpoint.hintsUsed || 0);
        spectrumOn = Boolean(fromCheckpoint.spectrumOn);
      } else {
        drops = new Array(n).fill(0);
        trials = [];
        undoStack = [];
        redoStack = [];
        elapsedBeforeMs = 0;
        hintsUsed = 0;
      }

      activeHint = null;
      gameEnded = false;
      renderPalette();
      renderLiveState();
      startTimer();
    } finally {
      loadingVeil.classList.remove('show');
    }
  }

  function hasProgress(): boolean {
    return !gameEnded && (trials.length > 0 || totalDrops() > 0);
  }

  function confirmIfProgress(title: string, desc: string, action: () => void): void {
    if (hasProgress()) {
      showConfirm(title, desc, action);
    } else {
      action();
    }
  }

  function getCheckpoints(): SavedCheckpoint[] {
    return safeGetStorage<SavedCheckpoint[]>(CHECKPOINTS_KEY, isCheckpointArray, []);
  }

  function renderCheckpointList(): void {
    const cps = getCheckpoints();
    checkpointListEl.innerHTML = '';
    if (cps.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'checkpoint-empty';
      empty.textContent = 'No hay checkpoints guardados todavía.';
      checkpointListEl.appendChild(empty);
      return;
    }

    cps.forEach((cp) => {
      const item = document.createElement('div');
      item.className = 'checkpoint-item';

      const info = document.createElement('div');
      info.className = 'checkpoint-info';
      const nameEl = document.createElement('div');
      nameEl.className = 'checkpoint-name';
      nameEl.textContent = cp.name;
      const metaEl = document.createElement('div');
      metaEl.className = 'checkpoint-meta';
      metaEl.textContent = `${DIFFICULTIES[cp.difficulty].label} · Semilla ${cp.seedStr} · ${cp.trialsDrops.length} pruebas · ${formatTime(cp.elapsedMs / 1000)}`;
      info.append(nameEl, metaEl);

      const actions = document.createElement('div');
      actions.className = 'checkpoint-actions';

      const loadBtn = document.createElement('button');
      loadBtn.type = 'button';
      loadBtn.className = 'btn primary';
      loadBtn.textContent = 'Cargar';
      loadBtn.addEventListener('click', () => {
        loadCpOverlay.classList.remove('show');
        startPuzzle(cp.difficulty, cp.seedStr, cp);
        showToast(`Checkpoint "${cp.name}" cargado.`);
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn ghost';
      delBtn.textContent = 'Borrar';
      delBtn.addEventListener('click', () => {
        const next = getCheckpoints().filter((c) => c.id !== cp.id);
        safeSetStorage(CHECKPOINTS_KEY, next);
        renderCheckpointList();
      });

      actions.append(loadBtn, delBtn);
      item.append(info, actions);
      checkpointListEl.appendChild(item);
    });
  }

  // Event listeners
  startGameBtn.addEventListener('click', () => startPuzzle(selectedDiff, menuSeedInput.value));
  menuSeedInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') startPuzzle(selectedDiff, menuSeedInput.value);
  });
  menuHelpBtn.addEventListener('click', () => helpModal.classList.add('show'));
  helpBtn.addEventListener('click', () => helpModal.classList.add('show'));
  helpCloseBtn.addEventListener('click', () => helpModal.classList.remove('show'));

  testMixBtn.addEventListener('click', submitTrial);
  clearBowlBtn.addEventListener('click', () => {
    if (!puzzle || gameEnded || totalDrops() === 0) return;
    setDrops(new Array(puzzle.paletteIds.length).fill(0), true);
  });
  spectrumToggleBtn.addEventListener('click', () => {
    spectrumOn = !spectrumOn;
    renderLiveState();
  });

  undoBtn.addEventListener('click', handleUndo);
  redoBtn.addEventListener('click', handleRedo);
  hintBtn.addEventListener('click', handleHint);

  newGameBtn.addEventListener('click', () =>
    confirmIfProgress('¿Nueva partida?', 'Se generará una nueva muestra objetivo.', () => {
      startPuzzle(currentDiff, randomSeedString());
    })
  );
  restartGameBtn.addEventListener('click', () =>
    confirmIfProgress('¿Reiniciar muestra?', 'Se limpiará el cuenco y las pruebas de esta semilla.', () => {
      startPuzzle(currentDiff, currentSeedStr);
    })
  );
  exitToMenuBtn.addEventListener('click', () =>
    confirmIfProgress('¿Volver al menú?', 'Se perderán los cambios no guardados.', () => {
      stopTimer();
      closeAllModals();
      gameArea.classList.add('hidden');
      startMenu.classList.remove('hidden');
    })
  );

  winRestartBtn.addEventListener('click', () => startPuzzle(currentDiff, currentSeedStr));
  winReplayBtn.addEventListener('click', () => startPuzzle(currentDiff, randomSeedString()));
  winHomeBtn.addEventListener('click', () => {
    stopTimer();
    closeAllModals();
    gameArea.classList.add('hidden');
    startMenu.classList.remove('hidden');
  });

  loseRestartBtn.addEventListener('click', () => startPuzzle(currentDiff, currentSeedStr));
  loseReplayBtn.addEventListener('click', () => startPuzzle(currentDiff, randomSeedString()));
  loseHomeBtn.addEventListener('click', () => {
    stopTimer();
    closeAllModals();
    gameArea.classList.add('hidden');
    startMenu.classList.remove('hidden');
  });

  createCheckpointBtn.addEventListener('click', () => {
    if (!puzzle) return;
    checkpointNameInput.value = `${DIFFICULTIES[currentDiff].label} #${currentSeedStr}`;
    createCpOverlay.classList.add('show');
    checkpointNameInput.focus();
  });
  cancelCreateCpBtn.addEventListener('click', () => createCpOverlay.classList.remove('show'));
  saveCpBtn.addEventListener('click', () => {
    if (!puzzle) return;
    const rawName = checkpointNameInput.value.trim();
    const name = (rawName || `Mezcla #${currentSeedStr}`).slice(0, 20);
    const list = getCheckpoints();
    const entry: SavedCheckpoint = {
      id: `${Date.now()}-${Math.floor(Math.random() * 10000)}`,
      name,
      difficulty: currentDiff,
      seedStr: currentSeedStr,
      drops: drops.slice(),
      trialsDrops: trials.map((t) => t.drops.slice()),
      undoStack: undoStack.slice(-20).map((u) => u.slice()),
      redoStack: redoStack.slice(-20).map((r) => r.slice()),
      elapsedMs: getElapsedMs(),
      hintsUsed,
      spectrumOn,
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

  confirmCancelBtn.addEventListener('click', closeConfirm);
  confirmOkBtn.addEventListener('click', () => {
    const fn = pendingConfirmAction;
    closeConfirm();
    if (fn) fn();
  });

  bindModalDismiss(helpModal, () => helpModal.classList.remove('show'));
  bindModalDismiss(createCpOverlay, () => createCpOverlay.classList.remove('show'));
  bindModalDismiss(loadCpOverlay, () => loadCpOverlay.classList.remove('show'));
  bindModalDismiss(confirmOverlay, closeConfirm);

  // Keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (isAnyOverlayOpen()) {
        closeAllModals();
        e.preventDefault();
      }
      return;
    }
    if (gameArea.classList.contains('hidden') || !puzzle) return;
    if (isAnyOverlayOpen()) return;
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) handleRedo();
      else handleUndo();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      handleRedo();
      return;
    }

    if (e.key >= '1' && e.key <= '7') {
      const idx = Number(e.key) - 1;
      if (idx < puzzle.paletteIds.length) {
        e.preventDefault();
        adjustTube(idx, e.shiftKey ? -1 : 1);
      }
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      submitTrial();
      return;
    }
    if (e.key === 'Backspace') {
      e.preventDefault();
      if (totalDrops() > 0 && !gameEnded) {
        setDrops(new Array(puzzle.paletteIds.length).fill(0), true);
      }
      return;
    }
    if (e.key.toLowerCase() === 'h') {
      e.preventDefault();
      handleHint();
    }
  });

  // URL parameter auto-launch (?diff=...&seed=...)
  const params = new URLSearchParams(window.location.search);
  const diffParam = params.get('diff');
  const seedParam = params.get('seed');
  if (diffParam && isDifficultyKey(diffParam)) {
    selectedDiff = diffParam;
    syncMenuSelection();
  }
  if (seedParam) {
    menuSeedInput.value = seedParam;
    startPuzzle(selectedDiff, seedParam);
  }
}

main();
