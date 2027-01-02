import { createHeader } from '@sourceplay/shared';

type CategoryId = 'all' | 'logica' | 'numeros' | 'palabras' | 'caminos' | 'ingenio';

interface CategoryDef {
  id: CategoryId;
  label: string;
}

const CATEGORIES: CategoryDef[] = [
  { id: 'all', label: 'Todas' },
  { id: 'logica', label: 'Lógica' },
  { id: 'numeros', label: 'Números' },
  { id: 'palabras', label: 'Palabras' },
  { id: 'caminos', label: 'Caminos' },
  { id: 'ingenio', label: 'Ingenio' },
];

const CATEGORY_LABELS: Record<Exclude<CategoryId, 'all'>, string> = {
  logica: 'Lógica',
  numeros: 'Números',
  palabras: 'Palabras',
  caminos: 'Caminos',
  ingenio: 'Ingenio',
};

interface GameInfo {
  id: string;
  title: string;
  description: string;
  category: Exclude<CategoryId, 'all'>;
  keywords?: string;
  url: string;
  imageUrl: string;
}

const GAMES_REGISTRY: GameInfo[] = [
  {
    id: 'sudoku',
    title: 'Sudoku',
    description: 'Resuelve sudokus clásicos con semillas personalizadas y cuatro niveles de dificultad.',
    category: 'numeros',
    keywords: 'cuadrícula 9x9 clásico dígitos',
    url: import.meta.env.DEV ? 'http://localhost:5174/' : './games/sudoku/index.html',
    imageUrl: './assets/covers/sudoku.jpg'
  },
  {
    id: 'nonogram',
    title: 'Nonograma',
    description: 'Descubre el patrón oculto usando las pistas numéricas de filas y columnas. Cuatro tamaños disponibles.',
    category: 'logica',
    keywords: 'picross griddlers hanjie dibujo',
    url: import.meta.env.DEV ? 'http://localhost:5175/' : './games/nonogram/index.html',
    imageUrl: './assets/covers/nonogram.jpg'
  },
  {
    id: 'wordsearch',
    title: 'Sopa de letras',
    description: 'Encuentra las palabras ocultas en la cuadrícula en horizontal, vertical o diagonal.',
    category: 'palabras',
    keywords: 'idiomas inglés ruso japonés hiragana katakana learn word search',
    url: import.meta.env.DEV ? 'http://localhost:5176/' : './games/wordsearch/index.html',
    imageUrl: './assets/covers/wordsearch.jpg'
  },
  {
    id: 'sliding-puzzle',
    title: 'Rompecabezas',
    description: 'Desliza las fichas numéricas al espacio vacío para ordenarlas. Cuatro dificultades.',
    category: 'ingenio',
    keywords: '15 puzzle taquin fichas deslizar',
    url: import.meta.env.DEV ? 'http://localhost:5177/' : './games/sliding-puzzle/index.html',
    imageUrl: './assets/covers/sliding-puzzle.jpg'
  },
  {
    id: 'lights-out',
    title: 'Apaga las Luces',
    description: 'Conmuta las luces de la cuadrícula hasta apagarlas todas en el menor número de movimientos.',
    category: 'logica',
    keywords: 'lights out interruptor bombillas',
    url: import.meta.env.DEV ? 'http://localhost:5178/' : './games/lights-out/index.html',
    imageUrl: './assets/covers/lights-out.jpg'
  },
  {
    id: 'wordle',
    title: 'Palabra del Día',
    description: 'Adivina la palabra secreta. Modos con tildes, longitud oculta y contrarreloj.',
    category: 'palabras',
    keywords: 'letroso adivinar letras español',
    url: import.meta.env.DEV ? 'http://localhost:5179/' : './games/wordle/index.html',
    imageUrl: './assets/covers/wordle.jpg'
  },
  {
    id: 'block-escape',
    title: 'Desbloqueo',
    description: 'Desliza los bloques de distintas formas para abrir paso y llevar la bola hasta la salida en los mínimos movimientos.',
    category: 'ingenio',
    keywords: 'klotski rush hour polyomino sliding bola',
    url: import.meta.env.DEV ? 'http://localhost:5180/' : './games/block-escape/index.html',
    imageUrl: './assets/covers/block-escape.jpg'
  },
  {
    id: 'circuit',
    title: 'Circuito',
    description: 'Gira los cables del plano hasta energizar todos los nodos desde la fuente sin crear bucles. Bordes unidos en Experto.',
    category: 'caminos',
    keywords: 'netwrap pipes tuberías energía cables',
    url: import.meta.env.DEV ? 'http://localhost:5181/' : './games/circuit/index.html',
    imageUrl: './assets/covers/circuit.jpg'
  },
  {
    id: 'ice-slider',
    title: 'Deslizar sobre Hielo',
    description: 'Impulsa la ficha sobre el hielo hasta detenerla en la bandera en los mínimos deslizamientos. Dos fichas en Difícil y Experto.',
    category: 'ingenio',
    keywords: 'ricochet robots hielo deslizar bandera',
    url: import.meta.env.DEV ? 'http://localhost:5182/' : './games/ice-slider/index.html',
    imageUrl: './assets/covers/ice-slider.jpg'
  },
  {
    id: 'bridges',
    title: 'Puentes',
    description: 'Conecta todas las islas con puentes simples o dobles sin cruzarlos hasta igualar cada número en un único grupo.',
    category: 'caminos',
    keywords: 'hashi hashiwokakero islas conectar',
    url: import.meta.env.DEV ? 'http://localhost:5183/' : './games/bridges/index.html',
    imageUrl: './assets/covers/bridges.jpg'
  },
  {
    id: 'queens',
    title: 'Coronas',
    description: 'Coloca una corona en cada fila, columna y región de color sin que dos coronas se toquen, ni en diagonal.',
    category: 'logica',
    keywords: 'reinas star battle regiones ajedrez',
    url: import.meta.env.DEV ? 'http://localhost:5184/' : './games/queens/index.html',
    imageUrl: './assets/covers/queens.jpg'
  },
  {
    id: 'minesweeper',
    title: 'Buscaminas Sin Suerte',
    description: 'Despeja todas las casillas seguras usando pura lógica: cada tablero es 100% resoluble sin adivinar.',
    category: 'logica',
    keywords: 'minesweeper minas banderas deducción',
    url: import.meta.env.DEV ? 'http://localhost:5185/' : './games/minesweeper/index.html',
    imageUrl: './assets/covers/minesweeper.jpg'
  },
  {
    id: 'binary',
    title: 'Binario',
    description: 'Equilibra círculos ámbar y rombos verde azulado sin tres seguidos ni filas o columnas repetidas.',
    category: 'logica',
    keywords: 'takuzu binairo 0 1 binario',
    url: import.meta.env.DEV ? 'http://localhost:5186/' : './games/binary/index.html',
    imageUrl: './assets/covers/binary.jpg'
  },
  {
    id: 'spelling-bee',
    title: 'Panal de Letras',
    description: 'Forma palabras en español de 4 o más letras usando la letra central del panal y busca los pangramas.',
    category: 'palabras',
    keywords: 'spelling bee colmena hexágono pangrama',
    url: import.meta.env.DEV ? 'http://localhost:5187/' : './games/spelling-bee/index.html',
    imageUrl: './assets/covers/spelling-bee.jpg'
  },
  {
    id: 'codebreaker',
    title: 'Código Secreto',
    description: 'Descifra la combinación oculta con las pistas de color y posición en 10 intentos. Modo estricto en Experto.',
    category: 'ingenio',
    keywords: 'mastermind combinación colores deducción',
    url: import.meta.env.DEV ? 'http://localhost:5188/' : './games/codebreaker/index.html',
    imageUrl: './assets/covers/codebreaker.jpg'
  },
  {
    id: 'akari',
    title: 'Ilumina',
    description: 'Coloca bombillas para iluminar todo el tablero sin que dos se vean entre sí y cumpliendo los números de cada pared.',
    category: 'logica',
    keywords: 'akari light up luz bombillas nikoli',
    url: import.meta.env.DEV ? 'http://localhost:5189/' : './games/akari/index.html',
    imageUrl: './assets/covers/akari.jpg'
  },
  {
    id: 'tents',
    title: 'Tiendas y Árboles',
    description: 'Empareja cada árbol con una tienda adyacente sin que dos tiendas se toquen, cuadrando las cuentas de filas y columnas.',
    category: 'logica',
    keywords: 'tents and trees camping árboles tiendas',
    url: import.meta.env.DEV ? 'http://localhost:5190/' : './games/tents/index.html',
    imageUrl: './assets/covers/tents.jpg'
  },
  {
    id: 'number-sums',
    title: 'Sumas de Cuadrícula',
    description: 'Conserva o descarta números para cuadrar exactamente la suma de cada fila, columna y región de color.',
    category: 'numeros',
    keywords: 'number sums sumas regiones aritmética',
    url: import.meta.env.DEV ? 'http://localhost:5191/' : './games/number-sums/index.html',
    imageUrl: './assets/covers/number-sums.jpg'
  },
  {
    id: 'zip',
    title: 'Camino Numérico',
    description: 'Traza un único camino continuo que llene el tablero pasando por todos los números en orden y respetando los muros.',
    category: 'caminos',
    keywords: 'zip hidato numbrix camino hamiltoniano',
    url: import.meta.env.DEV ? 'http://localhost:5192/' : './games/zip/index.html',
    imageUrl: './assets/covers/zip.jpg'
  },
  {
    id: 'powers-2048',
    title: '2048 de Papel',
    description: 'Combina fichas con semillas deterministas para alcanzar 1024 o 2048. Piedra fija y sin deshacer en Experto.',
    category: 'numeros',
    keywords: '2048 1024 potencias fusionar tiles',
    url: import.meta.env.DEV ? 'http://localhost:5193/' : './games/powers-2048/index.html',
    imageUrl: './assets/covers/powers-2048.jpg'
  },
  {
    id: 'word-ladder',
    title: 'Escalera de Palabras',
    description: 'Transforma una palabra española en otra cambiando una sola letra por peldaño dentro del par exacto.',
    category: 'palabras',
    keywords: 'word ladder escalera letras español',
    url: import.meta.env.DEV ? 'http://localhost:5194/' : './games/word-ladder/index.html',
    imageUrl: './assets/covers/word-ladder.jpg'
  },
  {
    id: 'slitherlink',
    title: 'Bucle',
    description: 'Une puntos para trazar un único bucle cerrado sin cruces respetando las pistas numéricas de cada casilla.',
    category: 'logica',
    keywords: 'slitherlink cerca valla bucle nikoli',
    url: import.meta.env.DEV ? 'http://localhost:5195/' : './games/slitherlink/index.html',
    imageUrl: './assets/covers/slitherlink.jpg'
  },
  {
    id: 'hitori',
    title: 'Sin Repetir',
    description: 'Sombrea números repetidos sin juntar dos casillas oscuras y manteniendo el resto conectado.',
    category: 'logica',
    keywords: 'hitori nikoli sombrear repetidos',
    url: import.meta.env.DEV ? 'http://localhost:5196/' : './games/hitori/index.html',
    imageUrl: './assets/covers/hitori.jpg'
  },
  {
    id: 'nurikabe',
    title: 'Islas y Mar',
    description: 'Separa islas numeradas del tamaño exacto rodeándolas con un único océano continuo sin bloques 2×2.',
    category: 'logica',
    keywords: 'nurikabe nikoli islas océano mar',
    url: import.meta.env.DEV ? 'http://localhost:5197/' : './games/nurikabe/index.html',
    imageUrl: './assets/covers/nurikabe.jpg'
  },
  {
    id: 'calcudoku',
    title: 'Calcudoku',
    description: 'Completa el cuadrado latino satisfaciendo la operación y resultado exactos de cada jaula.',
    category: 'numeros',
    keywords: 'kenken mathdoku jaulas aritmética',
    url: import.meta.env.DEV ? 'http://localhost:5198/' : './games/calcudoku/index.html',
    imageUrl: './assets/covers/calcudoku.jpg'
  },
  {
    id: 'skyscrapers',
    title: 'Rascacielos',
    description: 'Coloca torres de distintas alturas para que desde cada borde se vea exactamente el número indicado.',
    category: 'numeros',
    keywords: 'skyscrapers torres edificios alturas',
    url: import.meta.env.DEV ? 'http://localhost:5199/' : './games/skyscrapers/index.html',
    imageUrl: './assets/covers/skyscrapers.jpg'
  },
  {
    id: 'kakuro',
    title: 'Kakuro',
    description: 'Rellena cada tramo con dígitos del 1 al 9 sin repetir hasta igualar su suma en horizontal y vertical.',
    category: 'numeros',
    keywords: 'kakuro sumas cruzadas crucigrama numérico',
    url: import.meta.env.DEV ? 'http://localhost:5200/' : './games/kakuro/index.html',
    imageUrl: './assets/covers/kakuro.jpg'
  },
  {
    id: 'flow',
    title: 'Flujo',
    description: 'Conecta cada pareja numerada con tuberías sin cruces hasta cubrir el 100% del tablero.',
    category: 'caminos',
    keywords: 'flow numberlink tuberías conectar parejas',
    url: import.meta.env.DEV ? 'http://localhost:5201/' : './games/flow/index.html',
    imageUrl: './assets/covers/flow.jpg'
  },
  {
    id: 'lasers',
    title: 'Láseres y Espejos',
    description: 'Coloca espejos inclinados para guiar los haces de luz hasta los sensores en el mínimo de piezas.',
    category: 'caminos',
    keywords: 'lasers ópticas espejos rayos luz',
    url: import.meta.env.DEV ? 'http://localhost:5202/' : './games/lasers/index.html',
    imageUrl: './assets/covers/lasers.jpg'
  },
  {
    id: 'sokoban',
    title: 'Almacén',
    description: 'Empuja todas las cajas hasta las marcas de destino en el mínimo número de empujes sin bloquearlas.',
    category: 'ingenio',
    keywords: 'sokoban cajas empujar almacén',
    url: import.meta.env.DEV ? 'http://localhost:5203/' : './games/sokoban/index.html',
    imageUrl: './assets/covers/sokoban.jpg'
  },
  {
    id: 'knights-tour',
    title: 'Recorrido del Caballo',
    description: 'Recorre todas las casillas con saltos en L respetando hitos ordenados y el cierre opcional en Experto.',
    category: 'caminos',
    keywords: 'knight tour caballo ajedrez salto',
    url: import.meta.env.DEV ? 'http://localhost:5204/' : './games/knights-tour/index.html',
    imageUrl: './assets/covers/knights-tour.jpg'
  },
  {
    id: 'peg-solitaire',
    title: 'Solitario de Fichas',
    description: 'Salta una ficha sobre otra para retirarlas hasta dejar una sola pieza en el centro objetivo.',
    category: 'ingenio',
    keywords: 'peg solitaire senku fichas saltar',
    url: import.meta.env.DEV ? 'http://localhost:5205/' : './games/peg-solitaire/index.html',
    imageUrl: './assets/covers/peg-solitaire.jpg'
  },
  {
    id: 'pentomino',
    title: 'Mosaico de Pentominós',
    description: 'Encaja todas las piezas girando y volteando hasta cubrir sin huecos ni solapamientos el tablero.',
    category: 'ingenio',
    keywords: 'pentomino tangram bloques piezas encajar',
    url: import.meta.env.DEV ? 'http://localhost:5206/' : './games/pentomino/index.html',
    imageUrl: './assets/covers/pentomino.jpg'
  },
  {
    id: 'letter-boxed',
    title: 'Cuadro de Letras',
    description: 'Encadena palabras españolas de 4 o más letras saltando de lado hasta utilizar las 12 del marco.',
    category: 'palabras',
    keywords: 'letter boxed cuadrado encadenar letras español',
    url: import.meta.env.DEV ? 'http://localhost:5207/' : './games/letter-boxed/index.html',
    imageUrl: './assets/covers/letter-boxed.jpg'
  },
  {
    id: 'color-mix',
    title: 'Taller de Color',
    description: 'Mezcla pigmentos reales por sustracción en tu cuenco hasta igualar la muestra objetivo con pinceladas de prueba.',
    category: 'ingenio',
    keywords: 'pintura mezclar colores pigmentos acuarela paleta atelier kubelka paint color mixing',
    url: import.meta.env.DEV ? 'http://localhost:5208/' : './games/color-mix/index.html',
    imageUrl: './assets/covers/color-mix.jpg'
  },
  {
    id: 'kanji-pairs',
    title: 'Memoria Kanji',
    description: 'Empareja kanjis japoneses por nivel Nōken (N5–N1) con traducción española y lectura Hepburn en romaji.',
    category: 'palabras',
    keywords: 'japones japonés kanji noken jlpt memoria parejas cartas idiomas n5 n4 n3 n2 n1 japanese memory',
    url: import.meta.env.DEV ? 'http://localhost:5209/' : './games/kanji-pairs/index.html',
    imageUrl: './assets/covers/kanji-pairs.jpg'
  }
];

function normalizeText(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function initSelector(): void {
  // Inyectar cabecera global compartida sin botón de retroceso
  createHeader({ showBackButton: false });

  const grid = document.getElementById('gamesGrid');
  const gridContainer = document.getElementById('gridContainer');
  const searchInput = document.getElementById('searchInput') as HTMLInputElement | null;
  const clearSearchBtn = document.getElementById('clearSearchBtn') as HTMLButtonElement | null;
  const resultsCount = document.getElementById('resultsCount');
  const categoryFilters = document.getElementById('categoryFilters');
  const emptyState = document.getElementById('emptyState');
  const resetFiltersBtn = document.getElementById('resetFiltersBtn') as HTMLButtonElement | null;
  if (!grid) return;

  let activeCategory: CategoryId = 'all';
  let searchQuery = '';

  const categoryCounts: Record<CategoryId, number> = {
    all: GAMES_REGISTRY.length,
    logica: 0,
    numeros: 0,
    palabras: 0,
    caminos: 0,
    ingenio: 0,
  };

  const cardEntries = GAMES_REGISTRY.map((game) => {
    categoryCounts[game.category] += 1;

    const openGame = () => {
      const currentTheme = document.documentElement.classList.contains('dark-theme') ? 'dark' : 'light';
      const url = new URL(game.url, window.location.href);
      url.searchParams.set('theme', currentTheme);
      window.location.href = url.toString();
    };

    const card = document.createElement('div');
    card.className = 'game-card';
    card.dataset.game = game.id;
    card.dataset.category = game.category;
    card.setAttribute('role', 'link');
    card.setAttribute('tabindex', '0');
    card.setAttribute('aria-label', `Jugar a ${game.title}`);
    card.addEventListener('click', openGame);
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openGame();
      }
    });

    card.innerHTML = `
      <div class="game-card-img-wrap">
        <img src="${game.imageUrl}" alt="${game.title}" class="game-card-img">
        <span class="game-card-badge">${CATEGORY_LABELS[game.category]}</span>
      </div>
      <div class="game-card-content">
        <h2 class="game-card-title">${game.title}</h2>
        <p class="game-card-desc">${game.description}</p>
        <span class="game-card-btn">Jugar</span>
      </div>
    `;

    grid.appendChild(card);

    const searchBlob = normalizeText(
      `${game.title} ${game.description} ${CATEGORY_LABELS[game.category]} ${game.id} ${game.keywords ?? ''}`
    );
    return { game, card, searchBlob };
  });

  const chipButtons = new Map<CategoryId, HTMLButtonElement>();
  if (categoryFilters) {
    CATEGORIES.forEach((cat) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = cat.id === activeCategory ? 'cat-chip active' : 'cat-chip';
      btn.dataset.category = cat.id;
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', String(cat.id === activeCategory));

      const labelSpan = document.createElement('span');
      labelSpan.textContent = cat.label;
      const countSpan = document.createElement('span');
      countSpan.className = 'cat-chip-count';
      countSpan.textContent = String(categoryCounts[cat.id]);

      btn.appendChild(labelSpan);
      btn.appendChild(countSpan);

      btn.addEventListener('click', () => {
        activeCategory = cat.id;
        syncChips();
        applyFilters(true);
      });

      categoryFilters.appendChild(btn);
      chipButtons.set(cat.id, btn);
    });
  }

  function syncChips(): void {
    chipButtons.forEach((btn, id) => {
      const isActive = id === activeCategory;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-selected', String(isActive));
    });
  }

  function applyFilters(resetScroll: boolean): void {
    const tokens = normalizeText(searchQuery).split(/\s+/).filter(Boolean);
    let visible = 0;

    cardEntries.forEach(({ game, card, searchBlob }) => {
      const matchesCat = activeCategory === 'all' || game.category === activeCategory;
      const matchesQuery = tokens.length === 0 || tokens.every((tok) => searchBlob.includes(tok));
      const show = matchesCat && matchesQuery;
      card.classList.toggle('hidden', !show);
      if (show) visible += 1;
    });

    if (clearSearchBtn) {
      clearSearchBtn.classList.toggle('hidden', searchQuery.trim().length === 0);
    }

    if (resultsCount) {
      const total = cardEntries.length;
      if (visible === total) {
        resultsCount.textContent = `${total} juegos`;
      } else if (visible === 1) {
        resultsCount.textContent = `1 de ${total}`;
      } else {
        resultsCount.textContent = `${visible} de ${total}`;
      }
    }

    if (emptyState) {
      emptyState.classList.toggle('hidden', visible > 0);
    }
    grid?.classList.toggle('hidden', visible === 0);

    if (resetScroll && gridContainer) {
      gridContainer.scrollTop = 0;
    }
  }

  if (searchInput) {
    searchInput.addEventListener('input', () => {
      searchQuery = searchInput.value;
      applyFilters(true);
    });
    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && searchInput.value) {
        e.preventDefault();
        searchInput.value = '';
        searchQuery = '';
        applyFilters(true);
      }
    });
  }

  clearSearchBtn?.addEventListener('click', () => {
    if (searchInput) {
      searchInput.value = '';
      searchInput.focus();
    }
    searchQuery = '';
    applyFilters(true);
  });

  resetFiltersBtn?.addEventListener('click', () => {
    activeCategory = 'all';
    searchQuery = '';
    if (searchInput) searchInput.value = '';
    syncChips();
    applyFilters(true);
  });

  applyFilters(false);
}

document.addEventListener('DOMContentLoaded', initSelector);
