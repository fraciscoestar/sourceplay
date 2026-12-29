# SourcePlay Repository Guidelines

## Selector Cover Icon Convention

Every game listed in `apps/selector/src/main.ts` **MUST** use a real live screenshot capture of the game itself in **light theme**, saved at:

```
apps/selector/public/assets/covers/<game-id>.jpg
```

Do **not** use hand-drawn SVGs, generated mockups, or dark-theme screenshots for selector cover icons.

### Capture Specifications
- **Theme**: Light theme (`?theme=light`, cream `#ECE7D6` paper and graph grid).
- **State**: Active mid-game board showing representative gameplay (no modals, toasts, hint overlays, hover highlights, keyboard, header, ticket, or bottom controls).
- **Framing**: Crop `.board-wrap` with ~`36px` of `#ECE7D6` cream graph-paper margin on all four sides. Keep the key focal elements centered in the middle ~60% vertically so the selector card container (`aspect-ratio: 16/10; object-fit: cover`) frames them cleanly without awkward clipping.
- **Format**: RGB JPEG (`quality=92`, `optimize=True`), `~520px` width (supersampled at `device_scale_factor=2` and downsampled with Lanczos).

### Workflow for Adding a Future Game
1. Build all workspaces (`npm run build:all`).
2. Add a deterministic mid-game staging function to `scripts/capture-covers.py` (or run `python3 scripts/capture-covers.py --generic <game-id> --diff medio --seed 42` for a quick default capture).
3. Run `npm run capture-covers` (or `python3 scripts/capture-covers.py <game-id>`).
4. Point `imageUrl` in `apps/selector/src/main.ts` to `./assets/covers/<game-id>.jpg` (with no dark-theme CSS overrides in `apps/selector/src/style.css`).
5. Rebuild (`npm run build:all`) and visually inspect both the generated `.jpg` and its rendered card in the selector grid.
6. If the game was listed in `docs/game-ideas.md`, remove its entry from the catalog (§2), comparison matrix (§3), and implementation waves (§4) so `docs/game-ideas.md` remains an up-to-date roadmap of unimplemented games.

## Game Roadmap Maintenance

`docs/game-ideas.md` is a living roadmap of **unimplemented** candidate games only. Shipped games live in `apps/selector/src/main.ts`. Whenever a candidate game is implemented, remove it from `docs/game-ideas.md` (catalog section, comparison matrix, and implementation waves) in the same change so the roadmap never accumulates stale entries.

## Mobile & Touch Compatibility

Every game and the selector **MUST** work cleanly on mobile phones (`375×667`, zero horizontal overflow):

- **Full touch parity**: Never rely exclusively on right-click, hover, or physical keyboard shortcuts — every action must have an explicit tap/touch control, on-screen tool toggle, or on-screen keyboard.
- **Touch ergonomics**: Apply `touch-action: manipulation` on tap grids/buttons or `touch-action: none` on drag/swipe boards, paired with `user-select: none` / `-webkit-user-select: none`, and guard hover-only tooltips with `@media (hover: none)` so they never stick after taps.
- **Responsive sizing**: Boards (including `Experto` sizes) must fit cleanly inside `375×667` using `min-width: 0` / viewport-bounded sizing with comfortable, legible tap targets.
