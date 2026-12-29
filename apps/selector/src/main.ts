import { createHeader } from '@sourceplay/shared';

interface GameInfo {
  id: string;
  title: string;
  description: string;
  url: string;
  imageUrl: string;
}

const GAMES_REGISTRY: GameInfo[] = [
  {
    id: 'sudoku',
    title: 'Sudoku',
    description: 'Resuelve sudokus clásicos con semillas personalizadas y cuatro niveles de dificultad.',
    url: import.meta.env.DEV ? 'http://localhost:5174/' : './games/sudoku/index.html',
    imageUrl: './assets/covers/sudoku.jpg'
  },
  {
    id: 'nonogram',
    title: 'Nonograma',
    description: 'Descubre el patrón oculto usando las pistas numéricas de filas y columnas. Cuatro tamaños disponibles.',
    url: import.meta.env.DEV ? 'http://localhost:5175/' : './games/nonogram/index.html',
    imageUrl: './assets/covers/nonogram.jpg'
  },
  {
    id: 'wordsearch',
    title: 'Sopa de letras',
    description: 'Encuentra las palabras ocultas en la cuadrícula en horizontal, vertical o diagonal.',
    url: import.meta.env.DEV ? 'http://localhost:5176/' : './games/wordsearch/index.html',
    imageUrl: './assets/covers/wordsearch.jpg'
  },
  {
    id: 'sliding-puzzle',
    title: 'Rompecabezas',
    description: 'Desliza las fichas numéricas al espacio vacío para ordenarlas. Cuatro dificultades.',
    url: import.meta.env.DEV ? 'http://localhost:5177/' : './games/sliding-puzzle/index.html',
    imageUrl: './assets/covers/sliding-puzzle.jpg'
  },
  {
    id: 'lights-out',
    title: 'Apaga las Luces',
    description: 'Conmuta las luces de la cuadrícula hasta apagarlas todas en el menor número de movimientos.',
    url: import.meta.env.DEV ? 'http://localhost:5178/' : './games/lights-out/index.html',
    imageUrl: './assets/covers/lights-out.jpg'
  },
  {
    id: 'wordle',
    title: 'Palabra del Día',
    description: 'Adivina la palabra secreta. Modos con tildes, longitud oculta y contrarreloj.',
    url: import.meta.env.DEV ? 'http://localhost:5179/' : './games/wordle/index.html',
    imageUrl: './assets/covers/wordle.jpg'
  },
  {
    id: 'block-escape',
    title: 'Desbloqueo',
    description: 'Desliza los bloques de distintas formas para abrir paso y llevar la bola hasta la salida en los mínimos movimientos.',
    url: import.meta.env.DEV ? 'http://localhost:5180/' : './games/block-escape/index.html',
    imageUrl: './assets/covers/block-escape.jpg'
  },
  {
    id: 'circuit',
    title: 'Circuito',
    description: 'Gira los cables del plano hasta energizar todos los nodos desde la fuente sin crear bucles. Bordes unidos en Experto.',
    url: import.meta.env.DEV ? 'http://localhost:5181/' : './games/circuit/index.html',
    imageUrl: './assets/covers/circuit.jpg'
  },
  {
    id: 'ice-slider',
    title: 'Deslizar sobre Hielo',
    description: 'Impulsa la ficha sobre el hielo hasta detenerla en la bandera en los mínimos deslizamientos. Dos fichas en Difícil y Experto.',
    url: import.meta.env.DEV ? 'http://localhost:5182/' : './games/ice-slider/index.html',
    imageUrl: './assets/covers/ice-slider.jpg'
  },
  {
    id: 'bridges',
    title: 'Puentes',
    description: 'Conecta todas las islas con puentes simples o dobles sin cruzarlos hasta igualar cada número en un único grupo.',
    url: import.meta.env.DEV ? 'http://localhost:5183/' : './games/bridges/index.html',
    imageUrl: './assets/covers/bridges.jpg'
  },
  {
    id: 'queens',
    title: 'Coronas',
    description: 'Coloca una corona en cada fila, columna y región de color sin que dos coronas se toquen, ni en diagonal.',
    url: import.meta.env.DEV ? 'http://localhost:5184/' : './games/queens/index.html',
    imageUrl: './assets/covers/queens.jpg'
  },
  {
    id: 'minesweeper',
    title: 'Buscaminas Sin Suerte',
    description: 'Despeja todas las casillas seguras usando pura lógica: cada tablero es 100% resoluble sin adivinar.',
    url: import.meta.env.DEV ? 'http://localhost:5185/' : './games/minesweeper/index.html',
    imageUrl: './assets/covers/minesweeper.jpg'
  },
  {
    id: 'binary',
    title: 'Binario',
    description: 'Equilibra círculos ámbar y rombos verde azulado sin tres seguidos ni filas o columnas repetidas.',
    url: import.meta.env.DEV ? 'http://localhost:5186/' : './games/binary/index.html',
    imageUrl: './assets/covers/binary.jpg'
  },
  {
    id: 'spelling-bee',
    title: 'Panal de Letras',
    description: 'Forma palabras en español de 4 o más letras usando la letra central del panal y busca los pangramas.',
    url: import.meta.env.DEV ? 'http://localhost:5187/' : './games/spelling-bee/index.html',
    imageUrl: './assets/covers/spelling-bee.jpg'
  },
  {
    id: 'codebreaker',
    title: 'Código Secreto',
    description: 'Descifra la combinación oculta con las pistas de color y posición en 10 intentos. Modo estricto en Experto.',
    url: import.meta.env.DEV ? 'http://localhost:5188/' : './games/codebreaker/index.html',
    imageUrl: './assets/covers/codebreaker.jpg'
  }
];

function initSelector(): void {
  // Inyectar cabecera global compartida sin botón de retroceso
  createHeader({ showBackButton: false });

  const grid = document.getElementById('gamesGrid');
  if (!grid) return;

  GAMES_REGISTRY.forEach((game) => {
    const openGame = () => {
      const currentTheme = document.documentElement.classList.contains('dark-theme') ? 'dark' : 'light';
      const url = new URL(game.url, window.location.href);
      url.searchParams.set('theme', currentTheme);
      window.location.href = url.toString();
    };

    const card = document.createElement('div');
    card.className = 'game-card';
    card.dataset.game = game.id;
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
      </div>
      <div class="game-card-content">
        <h2 class="game-card-title">${game.title}</h2>
        <p class="game-card-desc">${game.description}</p>
        <span class="game-card-btn">Jugar</span>
      </div>
    `;

    grid.appendChild(card);
  });
}

document.addEventListener('DOMContentLoaded', initSelector);
