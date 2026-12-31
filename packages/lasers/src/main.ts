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
  BeamColor,
  DC,
  DIFFICULTIES,
  DIFF_ORDER,
  DifficultyKey,
  DR,
  LaserHint,
  LasersPuzzle,
  MirrorType,
  countMirrors,
  generateLasersPuzzle,
  getLaserHint,
  traceBeams,
} from './core';
import { parseSeed, randomSeed } from './rng';

const CHECKPOINTS_KEY = 'sourceplay-lasers-checkpoints-v1';
const MAX_HISTORY = 150;
const SVG_NS = 'http://www.w3.org/2000/svg';

type ToolMode = 'cycle' | 'slash' | 'backslash' | 'erase';

interface Checkpoint {
  id: number;
  name: string;
  dateStr: string;
  seedNum: number;
  seedLabel: string;
  difficulty: DifficultyKey;
  board: MirrorType[];
  elapsedTime: number;
}

interface GameState {
  seedNum: number;
  seedLabel: string;
  difficulty: DifficultyKey;
  puzzle: LasersPuzzle;
  board: MirrorType[];
  cursor: number | null;
  solved: boolean;
  startTime: number;
  elapsedBeforeLoad: number;
  history: MirrorType[][];
  historyIndex: number;
}

let selectedDifficulty: DifficultyKey = 'medio';
let activeTool: ToolMode = 'cycle';
let state: GameState | null = null;
let activeHint: LaserHint | null = null;
let timerInterval: number | null = null;
let pendingGenTimeout: number | null = null;
let confirmAction: (() => void) | null = null;
let cellEls: HTMLButtonElement[] = [];

function getEl<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

function getSvgEl(id: string): SVGSVGElement {
  return document.getElementById(id) as unknown as SVGSVGElement;
}

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

const startMenuEl = getEl<HTMLDivElement>('startMenu');
const gameAreaEl = getEl<HTMLDivElement>('gameArea');
const menuDiffGridEl = getEl<HTMLDivElement>('menuDiffGrid');
const menuSeedInputEl = getEl<HTMLInputElement>('menuSeedInput');
const startGameBtnEl = getEl<HTMLButtonElement>('startGameBtn');
const menuHelpBtnEl = getEl<HTMLButtonElement>('menuHelpBtn');
const seedLabelEl = getEl<HTMLElement>('seedLabel');
const mirrorsBadgeEl = getEl<HTMLElement>('mirrorsBadge');
const diffTagEl = getEl<HTMLElement>('diffTag');
const toolCycleBtnEl = getEl<HTMLButtonElement>('toolCycleBtn');
const toolSlashBtnEl = getEl<HTMLButtonElement>('toolSlashBtn');
const toolBackslashBtnEl = getEl<HTMLButtonElement>('toolBackslashBtn');
const toolEraseBtnEl = getEl<HTMLButtonElement>('toolEraseBtn');
const boardEl = getEl<HTMLDivElement>('board');
const beamSvgEl = getSvgEl('beamSvg');
const loadingVeilEl = getEl<HTMLDivElement>('loadingVeil');
const undoBtnEl = getEl<HTMLButtonElement>('undoBtn');
const redoBtnEl = getEl<HTMLButtonElement>('redoBtn');
const createCpBtnEl = getEl<HTMLButtonElement>('createCheckpointBtn');
const loadCpBtnEl = getEl<HTMLButtonElement>('gameLoadCheckpointBtn');
const hintBtnEl = getEl<HTMLButtonElement>('hintBtn');
const helpBtnEl = getEl<HTMLButtonElement>('helpBtn');
const restartBtnEl = getEl<HTMLButtonElement>('restartGameBtn');
const exitBtnEl = getEl<HTMLButtonElement>('exitToMenuBtn');
const targetsLabelEl = getEl<HTMLElement>('targetsLabel');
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
const winParNoteEl = getEl<HTMLElement>('winParNote');
const winStatsEl = getEl<HTMLElement>('winStats');
const winRestartBtnEl = getEl<HTMLButtonElement>('winRestartBtn');
const winReplayBtnEl = getEl<HTMLButtonElement>('winReplayBtn');
const winHomeBtnEl = getEl<HTMLButtonElement>('winHomeBtn');

const showToast = createToast(toastEl, 2400);

function isValidBoardArray(arr: unknown): arr is MirrorType[] {
  return (
    Array.isArray(arr) &&
    arr.every((v) => v === 0 || v === 1 || v === 2)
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
      typeof (item as Checkpoint).seedNum === 'number' &&
      typeof (item as Checkpoint).difficulty === 'string' &&
      (item as Checkpoint).difficulty in DIFFICULTIES &&
      isValidBoardArray((item as Checkpoint).board)
  );
}

function getCheckpoints(): Checkpoint[] {
  return safeGetStorage<Checkpoint[]>(CHECKPOINTS_KEY, isCheckpointList, []);
}

function saveCheckpoints(list: Checkpoint[]): void {
  safeSetStorage(CHECKPOINTS_KEY, list);
  updateCheckpointButtons();
}

function clearCheckpoints(): void {
  safeRemoveStorage(CHECKPOINTS_KEY);
  updateCheckpointButtons();
}

function updateCheckpointButtons(): void {
  loadCpBtnEl.disabled = getCheckpoints().length === 0;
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

function setTool(tool: ToolMode): void {
  activeTool = tool;
  const entries: Array<[HTMLButtonElement, ToolMode]> = [
    [toolCycleBtnEl, 'cycle'],
    [toolSlashBtnEl, 'slash'],
    [toolBackslashBtnEl, 'backslash'],
    [toolEraseBtnEl, 'erase'],
  ];
  for (const [btn, mode] of entries) {
    const active = tool === mode;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  }
}

function pushHistory(): void {
  if (!state) return;
  if (state.historyIndex < state.history.length - 1) {
    state.history = state.history.slice(0, state.historyIndex + 1);
  }
  state.history.push(state.board.slice());
  if (state.history.length > MAX_HISTORY) state.history.shift();
  else state.historyIndex++;
  updateHistoryButtons();
}

function updateHistoryButtons(): void {
  undoBtnEl.disabled = !state || state.solved || state.historyIndex <= 0;
  redoBtnEl.disabled = !state || state.solved || state.historyIndex >= state.history.length - 1;
}

function undoMove(): void {
  if (!state || state.solved || state.historyIndex <= 0) return;
  state.historyIndex--;
  state.board = state.history[state.historyIndex].slice();
  activeHint = null;
  syncBoard();
  updateHistoryButtons();
}

function redoMove(): void {
  if (!state || state.solved || state.historyIndex >= state.history.length - 1) return;
  state.historyIndex++;
  state.board = state.history[state.historyIndex].slice();
  activeHint = null;
  syncBoard();
  updateHistoryButtons();
}

function diamondPoints(cx: number, cy: number, r: number): string {
  return `${cx},${cy - r} ${cx + r},${cy} ${cx},${cy + r} ${cx - r},${cy}`;
}

function renderBeamSvg(
  puzzle: LasersPuzzle,
  board: MirrorType[],
  trace: ReturnType<typeof traceBeams>
): void {
  const n = puzzle.size;
  beamSvgEl.setAttribute('viewBox', `0 0 ${n} ${n}`);
  while (beamSvgEl.firstChild) beamSvgEl.removeChild(beamSvgEl.firstChild);

  const glowLayer = svgEl('g', { id: 'beamsGlowLayer' });
  const coreLayer = svgEl('g', { id: 'beamsCoreLayer' });
  const fixturesLayer = svgEl('g', { id: 'fixturesLayer' });
  const mirrorsLayer = svgEl('g', { id: 'mirrorsLayer' });
  const hintLayer = svgEl('g', { id: 'hintLayer' });

  // 1. Beams (amber = solid, teal = dashed for colorblind safety)
  for (const seg of trace.segments) {
    const r0 = (seg.fromCell / n) | 0;
    const c0 = seg.fromCell % n;
    const r1 = (seg.toCell / n) | 0;
    const c1 = seg.toCell % n;
    const x1 = c0 + 0.5;
    const y1 = r0 + 0.5;
    const x2 = seg.exitEdge ? c1 + 0.5 + DC[seg.dir] * 0.5 : c1 + 0.5;
    const y2 = seg.exitEdge ? r1 + 0.5 + DR[seg.dir] * 0.5 : r1 + 0.5;

    const isTeal = seg.color === 1;
    const glowAttrs: Record<string, string | number> = {
      x1,
      y1,
      x2,
      y2,
      stroke: isTeal ? 'var(--ls-teal-glow)' : 'var(--ls-amber-glow)',
      'stroke-width': isTeal ? 0.22 : 0.24,
      'stroke-linecap': seg.exitEdge ? 'butt' : 'round',
    };
    const coreAttrs: Record<string, string | number> = {
      x1,
      y1,
      x2,
      y2,
      stroke: isTeal ? 'var(--ls-teal-beam)' : 'var(--ls-amber-beam)',
      'stroke-width': isTeal ? 0.08 : 0.09,
      'stroke-linecap': seg.exitEdge ? 'butt' : 'round',
    };
    if (isTeal) {
      glowAttrs['stroke-dasharray'] = '0.26 0.14';
      coreAttrs['stroke-dasharray'] = '0.26 0.14';
    }
    glowLayer.appendChild(svgEl('line', glowAttrs));
    coreLayer.appendChild(svgEl('line', coreAttrs));
  }

  // 2. Checkpoints (hollow pass-through rings)
  for (let i = 0; i < puzzle.checkpoints.length; i++) {
    const cp = puzzle.checkpoints[i];
    const r = (cp.cell / n) | 0;
    const c = cp.cell % n;
    const cx = c + 0.5;
    const cy = r + 0.5;
    const lit = (trace.checkpointsLitMask & (1 << i)) !== 0;
    const mask = trace.checkpointColorMask[i];

    const ringStroke =
      cp.color === 0
        ? 'var(--ls-amber-beam)'
        : cp.color === 1
          ? 'var(--ls-teal-beam)'
          : lit
            ? (mask & 1)
              ? 'var(--ls-amber-beam)'
              : 'var(--ls-teal-beam)'
            : 'var(--ls-cp-neutral)';

    const ringFill = lit
      ? (cp.color === 1 || (cp.color === null && (mask & 1) === 0 && (mask & 2) !== 0))
        ? 'var(--ls-teal-glow)'
        : 'var(--ls-amber-glow)'
      : 'none';

    if (cp.color === 1) {
      // Teal color-matched ring uses diamond shape
      fixturesLayer.appendChild(
        svgEl('polygon', {
          points: diamondPoints(cx, cy, 0.31),
          fill: ringFill,
          stroke: ringStroke,
          'stroke-width': lit ? 0.075 : 0.06,
          'stroke-dasharray': lit ? 'none' : '0.11 0.07',
          'stroke-linejoin': 'round',
        })
      );
      if (!lit) {
        fixturesLayer.appendChild(
          svgEl('circle', {
            cx,
            cy: cy - 0.31,
            r: 0.045,
            fill: ringStroke,
          })
        );
      }
    } else {
      fixturesLayer.appendChild(
        svgEl('circle', {
          cx,
          cy,
          r: 0.28,
          fill: ringFill,
          stroke: ringStroke,
          'stroke-width': lit ? 0.075 : 0.06,
          'stroke-dasharray': lit ? 'none' : '0.12 0.075',
        })
      );
      if (cp.color === null) {
        // Neutral dual-notch crosshairs
        for (const [dx, dy] of [
          [0, -0.35],
          [0.35, 0],
          [0, 0.35],
          [-0.35, 0],
        ]) {
          fixturesLayer.appendChild(
            svgEl('line', {
              x1: cx + dx * 0.68,
              y1: cy + dy * 0.68,
              x2: cx + dx,
              y2: cy + dy,
              stroke: ringStroke,
              'stroke-width': 0.045,
              'stroke-linecap': 'round',
            })
          );
        }
      } else {
        // Amber color-matched ring notch dot
        fixturesLayer.appendChild(
          svgEl('circle', {
            cx,
            cy: cy - 0.28,
            r: 0.05,
            fill: ringStroke,
          })
        );
      }
    }

    if (lit) {
      fixturesLayer.appendChild(
        svgEl('circle', {
          cx,
          cy,
          r: 0.08,
          fill:
            cp.color === 1 || (cp.color === null && (mask & 1) === 0 && (mask & 2) !== 0)
              ? 'var(--ls-teal-core)'
              : 'var(--ls-amber-core)',
          stroke: ringStroke,
          'stroke-width': 0.03,
        })
      );
    }
  }

  // 3. Fixed Glass Splitter Prisms
  for (let cell = 0; cell < n * n; cell++) {
    const kind = puzzle.cells[cell];
    if (kind !== 'splitter_slash' && kind !== 'splitter_backslash') continue;
    const r = (cell / n) | 0;
    const c = cell % n;
    const cx = c + 0.5;
    const cy = r + 0.5;
    const isSlash = kind === 'splitter_slash';
    const dx = 0.29;
    const dy = isSlash ? -0.29 : 0.29;

    fixturesLayer.appendChild(
      svgEl('polygon', {
        points: diamondPoints(cx, cy, 0.39),
        fill: 'var(--ls-splitter-glass)',
        stroke: 'var(--ls-splitter-stroke)',
        'stroke-width': 0.045,
        'stroke-linejoin': 'round',
      })
    );
    fixturesLayer.appendChild(
      svgEl('line', {
        x1: cx - dx,
        y1: cy - dy,
        x2: cx + dx,
        y2: cy + dy,
        stroke: 'var(--ls-splitter-stroke)',
        'stroke-width': 0.08,
        'stroke-dasharray': '0.11 0.065',
        'stroke-linecap': 'round',
      })
    );
    // Corner mounting pins to clearly mark it as fixed
    for (const [px, py] of [
      [cx, cy - 0.39],
      [cx + 0.39, cy],
      [cx, cy + 0.39],
      [cx - 0.39, cy],
    ]) {
      fixturesLayer.appendChild(
        svgEl('circle', {
          cx: px,
          cy: py,
          r: 0.042,
          fill: 'var(--ls-splitter-stroke)',
        })
      );
    }
  }

  // 4. Emitters (amber = circle turret, teal = diamond turret)
  for (const em of puzzle.emitters) {
    const r = (em.cell / n) | 0;
    const c = em.cell % n;
    const cx = c + 0.5;
    const cy = r + 0.5;
    const isTeal = em.color === 1;
    const bx = cx + DC[em.dir] * 0.44;
    const by = cy + DR[em.dir] * 0.44;
    const fill = isTeal ? 'var(--ls-teal-fill)' : 'var(--ls-amber-fill)';
    const core = isTeal ? 'var(--ls-teal-core)' : 'var(--ls-amber-core)';

    // Barrel muzzle
    fixturesLayer.appendChild(
      svgEl('line', {
        x1: cx,
        y1: cy,
        x2: bx,
        y2: by,
        stroke: 'var(--ls-mirror-outline)',
        'stroke-width': 0.24,
        'stroke-linecap': 'butt',
      })
    );
    fixturesLayer.appendChild(
      svgEl('line', {
        x1: cx,
        y1: cy,
        x2: bx,
        y2: by,
        stroke: fill,
        'stroke-width': 0.13,
        'stroke-linecap': 'butt',
      })
    );

    if (isTeal) {
      fixturesLayer.appendChild(
        svgEl('polygon', {
          points: diamondPoints(cx, cy, 0.35),
          fill,
          stroke: 'var(--ls-mirror-outline)',
          'stroke-width': 0.055,
          'stroke-linejoin': 'round',
        })
      );
      fixturesLayer.appendChild(
        svgEl('polygon', {
          points: diamondPoints(cx, cy, 0.14),
          fill: core,
          stroke: 'var(--ls-teal-beam)',
          'stroke-width': 0.03,
        })
      );
    } else {
      fixturesLayer.appendChild(
        svgEl('circle', {
          cx,
          cy,
          r: 0.31,
          fill,
          stroke: 'var(--ls-mirror-outline)',
          'stroke-width': 0.055,
        })
      );
      fixturesLayer.appendChild(
        svgEl('circle', {
          cx,
          cy,
          r: 0.12,
          fill: core,
          stroke: 'var(--ls-amber-beam)',
          'stroke-width': 0.03,
        })
      );
    }
  }

  // 5. Targets (amber = circle bullseye, teal = diamond bullseye)
  for (let i = 0; i < puzzle.targets.length; i++) {
    const t = puzzle.targets[i];
    const r = (t.cell / n) | 0;
    const c = t.cell % n;
    const cx = c + 0.5;
    const cy = r + 0.5;
    const isTeal = t.color === 1;
    const lit = (trace.targetsLitMask & (1 << i)) !== 0;
    const beamColor = isTeal ? 'var(--ls-teal-beam)' : 'var(--ls-amber-beam)';
    const glow = isTeal ? 'var(--ls-teal-glow)' : 'var(--ls-amber-glow)';
    const fill = isTeal ? 'var(--ls-teal-fill)' : 'var(--ls-amber-fill)';
    const core = isTeal ? 'var(--ls-teal-core)' : 'var(--ls-amber-core)';

    if (lit) {
      fixturesLayer.appendChild(
        svgEl('circle', {
          cx,
          cy,
          r: 0.44,
          fill: glow,
        })
      );
    }

    if (isTeal) {
      fixturesLayer.appendChild(
        svgEl('polygon', {
          points: diamondPoints(cx, cy, 0.36),
          fill: lit ? fill : 'var(--ls-cell-bg)',
          stroke: beamColor,
          'stroke-width': 0.065,
          'stroke-linejoin': 'round',
        })
      );
      fixturesLayer.appendChild(
        svgEl('polygon', {
          points: diamondPoints(cx, cy, 0.2),
          fill: lit ? core : 'none',
          stroke: beamColor,
          'stroke-width': 0.045,
          'stroke-linejoin': 'round',
        })
      );
      fixturesLayer.appendChild(
        svgEl('polygon', {
          points: diamondPoints(cx, cy, 0.08),
          fill: lit ? beamColor : beamColor,
        })
      );
    } else {
      fixturesLayer.appendChild(
        svgEl('circle', {
          cx,
          cy,
          r: 0.32,
          fill: lit ? fill : 'var(--ls-cell-bg)',
          stroke: beamColor,
          'stroke-width': 0.065,
        })
      );
      fixturesLayer.appendChild(
        svgEl('circle', {
          cx,
          cy,
          r: 0.18,
          fill: lit ? core : 'none',
          stroke: beamColor,
          'stroke-width': 0.045,
        })
      );
      fixturesLayer.appendChild(
        svgEl('circle', {
          cx,
          cy,
          r: 0.08,
          fill: beamColor,
        })
      );
    }
  }

  // 6. Player Mirrors ('/' and '\')
  for (let cell = 0; cell < n * n; cell++) {
    const m = board[cell];
    if (m !== 1 && m !== 2) continue;
    const r = (cell / n) | 0;
    const c = cell % n;
    const cx = c + 0.5;
    const cy = r + 0.5;
    const isSlash = m === 1;
    const dx = 0.33;
    const dy = isSlash ? -0.33 : 0.33;
    const nx = isSlash ? -0.024 : 0.024;
    const ny = -0.024;

    mirrorsLayer.appendChild(
      svgEl('line', {
        x1: cx - dx,
        y1: cy - dy,
        x2: cx + dx,
        y2: cy + dy,
        stroke: 'var(--ls-mirror-outline)',
        'stroke-width': 0.17,
        'stroke-linecap': 'round',
      })
    );
    mirrorsLayer.appendChild(
      svgEl('line', {
        x1: cx - dx,
        y1: cy - dy,
        x2: cx + dx,
        y2: cy + dy,
        stroke: 'var(--ls-mirror-body)',
        'stroke-width': 0.105,
        'stroke-linecap': 'round',
      })
    );
    mirrorsLayer.appendChild(
      svgEl('line', {
        x1: cx - dx * 0.72 + nx,
        y1: cy - dy * 0.72 + ny,
        x2: cx + dx * 0.72 + nx,
        y2: cy + dy * 0.72 + ny,
        stroke: 'var(--ls-mirror-shine)',
        'stroke-width': 0.032,
        'stroke-linecap': 'round',
      })
    );
    for (const sign of [-1, 1]) {
      mirrorsLayer.appendChild(
        svgEl('circle', {
          cx: cx + sign * dx,
          cy: cy + sign * dy,
          r: 0.055,
          fill: 'var(--ls-mirror-cap)',
          stroke: 'var(--ls-mirror-outline)',
          'stroke-width': 0.024,
        })
      );
    }
  }

  // 7. Ghost Hint Mirror
  if (activeHint && activeHint.type === 'place') {
    const r = (activeHint.cell / n) | 0;
    const c = activeHint.cell % n;
    const cx = c + 0.5;
    const cy = r + 0.5;
    const isSlash = activeHint.mirror === 1;
    const dx = 0.32;
    const dy = isSlash ? -0.32 : 0.32;
    const g = svgEl('g', { class: 'ls-ghost-group' });
    g.appendChild(
      svgEl('line', {
        x1: cx - dx,
        y1: cy - dy,
        x2: cx + dx,
        y2: cy + dy,
        stroke: 'var(--ls-ghost)',
        'stroke-width': 0.11,
        'stroke-dasharray': '0.13 0.08',
        'stroke-linecap': 'round',
      })
    );
    for (const sign of [-1, 1]) {
      g.appendChild(
        svgEl('circle', {
          cx: cx + sign * dx,
          cy: cy + sign * dy,
          r: 0.05,
          fill: 'none',
          stroke: 'var(--ls-ghost)',
          'stroke-width': 0.035,
        })
      );
    }
    hintLayer.appendChild(g);
  }

  beamSvgEl.append(glowLayer, coreLayer, fixturesLayer, mirrorsLayer, hintLayer);
}

function describeColor(color: BeamColor | null): string {
  if (color === 0) return 'ámbar';
  if (color === 1) return 'turquesa';
  return 'neutro';
}

function cellAriaLabel(puzzle: LasersPuzzle, idx: number, mirror: MirrorType): string {
  const n = puzzle.size;
  const r = ((idx / n) | 0) + 1;
  const c = (idx % n) + 1;
  const kind = puzzle.cells[idx];
  if (kind === 'blocker') return `Fila ${r}, columna ${c}, bloque`;
  if (kind === 'emitter') {
    const em = puzzle.emitters.find((e) => e.cell === idx);
    return `Fila ${r}, columna ${c}, emisor láser ${em ? describeColor(em.color) : ''}`;
  }
  if (kind === 'target') {
    const tIdx = puzzle.targetAt[idx];
    const t = tIdx >= 0 ? puzzle.targets[tIdx] : null;
    return `Fila ${r}, columna ${c}, objetivo ${t ? describeColor(t.color) : ''}`;
  }
  if (kind === 'checkpoint') {
    const cpIdx = puzzle.checkpointAt[idx];
    const cp = cpIdx >= 0 ? puzzle.checkpoints[cpIdx] : null;
    return `Fila ${r}, columna ${c}, anillo de control ${cp ? describeColor(cp.color) : ''}`;
  }
  if (kind === 'splitter_slash') return `Fila ${r}, columna ${c}, prisma divisor barra`;
  if (kind === 'splitter_backslash') return `Fila ${r}, columna ${c}, prisma divisor barra invertida`;
  const mText = mirror === 1 ? 'espejo /' : mirror === 2 ? 'espejo \\' : 'vacía';
  return `Fila ${r}, columna ${c}, ${mText}`;
}

function buildBoardDom(): void {
  if (!state) return;
  const { size: n, cells } = state.puzzle;
  boardEl.style.setProperty('--ls-size', String(n));
  boardEl.innerHTML = '';
  cellEls = [];

  for (let i = 0; i < n * n; i++) {
    const r = (i / n) | 0;
    const c = i % n;
    const kind = cells[i];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ls-cell';
    if ((r + c) % 2 === 1) btn.classList.add('alt');
    if (kind !== 'empty') {
      btn.classList.add('fixed');
      if (kind === 'blocker') btn.classList.add('blocker');
      btn.tabIndex = -1;
    }
    btn.dataset.idx = String(i);
    btn.setAttribute('role', 'gridcell');
    boardEl.appendChild(btn);
    cellEls.push(btn);
  }
  syncBoard();
}

function syncBoard(): void {
  if (!state) return;
  const { puzzle, board } = state;
  const trace = traceBeams(puzzle, board);
  const used = countMirrors(board);
  const par = puzzle.optimalPar;

  for (let i = 0; i < cellEls.length; i++) {
    const el = cellEls[i];
    const isCursor = state.cursor === i;
    const isHintPlace = activeHint !== null && activeHint.type === 'place' && activeHint.cell === i;
    const isHintRemove = activeHint !== null && activeHint.type === 'remove' && activeHint.cell === i;
    el.classList.toggle('cursor', isCursor);
    el.classList.toggle('hint-place', isHintPlace);
    el.classList.toggle('hint-remove', isHintRemove);
    el.setAttribute('aria-label', cellAriaLabel(puzzle, i, board[i]));
  }

  renderBeamSvg(puzzle, board, trace);

  mirrorsBadgeEl.textContent = `Espejos: ${used} / Ópt: ${par}`;
  mirrorsBadgeEl.classList.toggle('par-ok', trace.solved && used <= par);
  mirrorsBadgeEl.classList.toggle('par-over', used > par);

  if (puzzle.checkpoints.length > 0) {
    targetsLabelEl.textContent = `Objetivos: ${trace.targetsLitCount}/${puzzle.targets.length} · Anillos: ${trace.checkpointsLitCount}/${puzzle.checkpoints.length}`;
  } else {
    targetsLabelEl.textContent = `Objetivos: ${trace.targetsLitCount}/${puzzle.targets.length}`;
  }

  if (trace.solved && !state.solved) {
    state.solved = true;
    stopTimer();
    const secs = getElapsedSeconds();
    timerEl.textContent = formatTime(secs);
    const isOptimal = used <= par;
    winParNoteEl.textContent = isOptimal
      ? `¡Óptimo! (${used} / ${par} espejos)`
      : `Completado con ${used} espejos (óptimo: ${par})`;
    winParNoteEl.classList.toggle('over-par', !isOptimal);
    winStatsEl.textContent = `${DIFFICULTIES[state.difficulty].label} · ${formatTime(secs)} · Semilla ${state.seedLabel}`;
    updateHistoryButtons();
    window.setTimeout(() => {
      if (state && state.solved) winOverlayEl.classList.add('show');
    }, 260);
  }
}

function nextMirrorValue(cur: MirrorType, mode: ToolMode | 'flipRight'): MirrorType {
  if (mode === 'cycle') return cur === 0 ? 1 : cur === 1 ? 2 : 0;
  if (mode === 'slash') return cur === 1 ? 0 : 1;
  if (mode === 'backslash') return cur === 2 ? 0 : 2;
  if (mode === 'erase') return 0;
  // Right-click desktop shortcut: empty -> '\', '/' -> '\', '\' -> '/'
  return cur === 2 ? 1 : 2;
}

function applyCellAction(idx: number, mode: ToolMode | 'flipRight'): void {
  if (!state || state.solved || state.puzzle.cells[idx] !== 'empty') return;
  const cur = state.board[idx];
  const next = nextMirrorValue(cur, mode);
  state.cursor = idx;
  if (next === cur) {
    syncBoard();
    return;
  }
  state.board[idx] = next;
  activeHint = null;
  pushHistory();
  syncBoard();
}

function triggerHint(): void {
  if (!state || state.solved) return;
  const hint = getLaserHint(state.puzzle, state.board);
  if (!hint) {
    showToast('No hay pistas pendientes.');
    return;
  }
  activeHint = hint;
  state.cursor = hint.cell;
  syncBoard();
  showToast(hint.reason);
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

function startNewGame(diff: DifficultyKey, rawSeed: string): void {
  if (pendingGenTimeout !== null) {
    clearTimeout(pendingGenTimeout);
    pendingGenTimeout = null;
  }
  stopTimer();
  clearCheckpoints();
  closeAllModals();
  activeHint = null;
  setTool('cycle');

  const trimmed = rawSeed.trim();
  const seedNum = trimmed ? parseSeed(trimmed) : randomSeed();
  const seedLabel = trimmed || String(seedNum);
  const cfg = DIFFICULTIES[diff];

  startMenuEl.classList.add('hidden');
  gameAreaEl.classList.remove('hidden');
  seedLabelEl.textContent = seedLabel;
  diffTagEl.textContent = `${cfg.label.toUpperCase()} · ${cfg.sub}`;
  mirrorsBadgeEl.textContent = 'Espejos: 0 / Ópt: —';
  loadingVeilEl.classList.add('show');

  pendingGenTimeout = window.setTimeout(() => {
    pendingGenTimeout = null;
    const puzzle = generateLasersPuzzle(seedNum, diff);
    const empty = new Array<MirrorType>(puzzle.size * puzzle.size).fill(0);
    state = {
      seedNum,
      seedLabel,
      difficulty: diff,
      puzzle,
      board: empty,
      cursor: null,
      solved: false,
      startTime: Date.now(),
      elapsedBeforeLoad: 0,
      history: [empty.slice()],
      historyIndex: 0,
    };
    loadingVeilEl.classList.remove('show');
    buildBoardDom();
    updateHistoryButtons();
    startTimer();
  }, 20);
}

function restartCurrentGame(): void {
  if (!state) return;
  activeHint = null;
  const empty = new Array<MirrorType>(state.puzzle.size * state.puzzle.size).fill(0);
  state.board = empty;
  state.solved = false;
  state.elapsedBeforeLoad = 0;
  state.history = [empty.slice()];
  state.historyIndex = 0;
  closeAllModals();
  syncBoard();
  updateHistoryButtons();
  startTimer();
}

function exitToMenu(): void {
  if (pendingGenTimeout !== null) {
    clearTimeout(pendingGenTimeout);
    pendingGenTimeout = null;
  }
  stopTimer();
  clearCheckpoints();
  activeHint = null;
  state = null;
  closeAllModals();
  gameAreaEl.classList.add('hidden');
  startMenuEl.classList.remove('hidden');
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
    metaEl.textContent = `${DIFFICULTIES[cp.difficulty].label} · ${formatTime(cp.elapsedTime)}`;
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
      if (!state) return;
      if (cp.board.length !== state.puzzle.size * state.puzzle.size) {
        showToast('El checkpoint no coincide con el tablero actual.');
        return;
      }
      state.board = cp.board.slice();
      state.elapsedBeforeLoad = cp.elapsedTime;
      state.solved = false;
      activeHint = null;
      state.history = [state.board.slice()];
      state.historyIndex = 0;
      loadCpOverlayEl.classList.remove('show');
      syncBoard();
      updateHistoryButtons();
      startTimer();
      showToast(`Checkpoint "${cp.name}" cargado.`);
    });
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
  createHeader({ showBackButton: true, title: 'Láseres y Espejos' });
  renderDiffMenu();
  updateCheckpointButtons();

  toolCycleBtnEl.addEventListener('click', () => setTool('cycle'));
  toolSlashBtnEl.addEventListener('click', () => setTool('slash'));
  toolBackslashBtnEl.addEventListener('click', () => setTool('backslash'));
  toolEraseBtnEl.addEventListener('click', () => setTool('erase'));

  startGameBtnEl.addEventListener('click', () =>
    startNewGame(selectedDifficulty, menuSeedInputEl.value)
  );
  menuSeedInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') startNewGame(selectedDifficulty, menuSeedInputEl.value);
  });
  menuHelpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpBtnEl.addEventListener('click', () => helpModalEl.classList.add('show'));
  helpCloseBtnEl.addEventListener('click', () => helpModalEl.classList.remove('show'));

  boardEl.addEventListener('click', (e) => {
    const cell = (e.target as HTMLElement).closest('.ls-cell') as HTMLButtonElement | null;
    if (!cell || cell.dataset.idx === undefined) return;
    applyCellAction(Number(cell.dataset.idx), activeTool);
  });
  boardEl.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const cell = (e.target as HTMLElement).closest('.ls-cell') as HTMLButtonElement | null;
    if (!cell || cell.dataset.idx === undefined) return;
    applyCellAction(Number(cell.dataset.idx), 'flipRight');
  });

  undoBtnEl.addEventListener('click', undoMove);
  redoBtnEl.addEventListener('click', redoMove);
  hintBtnEl.addEventListener('click', triggerHint);
  restartBtnEl.addEventListener('click', () =>
    showConfirmModal('Reiniciar partida', 'Se quitarán todos los espejos colocados.', restartCurrentGame)
  );
  exitBtnEl.addEventListener('click', () => {
    if (state && !state.solved && state.historyIndex > 0) {
      showConfirmModal('Salir al menú', 'Se perderá el progreso actual.', exitToMenu);
    } else exitToMenu();
  });

  createCpBtnEl.addEventListener('click', () => {
    if (!state || state.solved) return;
    const list = getCheckpoints();
    if (list.length >= 3) {
      showToast('Límite de checkpoints alcanzado (máx. 3).');
      return;
    }
    cpNameInputEl.value = `Checkpoint ${list.length + 1}`;
    createCpOverlayEl.classList.add('show');
    cpNameInputEl.focus();
  });
  cancelCreateCpBtnEl.addEventListener('click', () => createCpOverlayEl.classList.remove('show'));
  saveCpBtnEl.addEventListener('click', () => {
    if (!state || state.solved) return;
    const list = getCheckpoints();
    if (list.length >= 3) return;
    const now = new Date();
    list.push({
      id: Date.now() * 1000 + Math.floor(Math.random() * 1000),
      name:
        cpNameInputEl.value.trim() ||
        `Partida ${now.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}`,
      dateStr: now.toLocaleDateString('es-ES', {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      }),
      seedNum: state.seedNum,
      seedLabel: state.seedLabel,
      difficulty: state.difficulty,
      board: state.board.slice(),
      elapsedTime: getElapsedSeconds(),
    });
    saveCheckpoints(list);
    createCpOverlayEl.classList.remove('show');
    showToast('Checkpoint guardado.');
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
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
    if (!state || gameAreaEl.classList.contains('hidden')) return;

    const lower = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && lower === 'z') {
      e.preventDefault();
      if (e.shiftKey) redoMove();
      else undoMove();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && lower === 'y') {
      e.preventDefault();
      redoMove();
      return;
    }
    if (lower === 'h') {
      e.preventDefault();
      triggerHint();
      return;
    }

    const n = state.puzzle.size;
    let dr = 0;
    let dc = 0;
    if (e.key === 'ArrowUp') dr = -1;
    else if (e.key === 'ArrowDown') dr = 1;
    else if (e.key === 'ArrowLeft') dc = -1;
    else if (e.key === 'ArrowRight') dc = 1;
    if (dr !== 0 || dc !== 0) {
      e.preventDefault();
      const idx = state.cursor ?? 0;
      let r = (idx / n) | 0;
      let c = idx % n;
      for (let step = 0; step < n; step++) {
        r = (r + dr + n) % n;
        c = (c + dc + n) % n;
        if (state.puzzle.cells[r * n + c] === 'empty') {
          state.cursor = r * n + c;
          syncBoard();
          break;
        }
      }
      return;
    }

    if (state.cursor !== null) {
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        applyCellAction(state.cursor, 'cycle');
      } else if (e.key === '/') {
        e.preventDefault();
        applyCellAction(state.cursor, 'slash');
      } else if (e.key === '\\') {
        e.preventDefault();
        applyCellAction(state.cursor, 'backslash');
      } else if (e.key === 'Backspace' || e.key === 'Delete') {
        e.preventDefault();
        applyCellAction(state.cursor, 'erase');
      }
    }
  });
}

document.addEventListener('DOMContentLoaded', init);
