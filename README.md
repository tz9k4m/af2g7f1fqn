# Schackreview (mobil)

Privat hobbyapp för att granska schackpartier. Allt räknas i webbläsaren; inga uppgifter skickas hit.
Appen fungerar utan nät när den väl är installerad (service workern `sw.js` sparar alla filer).

## Tredjepartsfiler

- **Stockfish 18** (`js/stockfish-18-lite-single.*`) via [stockfish.js](https://github.com/nmrugg/stockfish.js), GPL-3.0. Licenstext: `js/STOCKFISH-COPYING.txt`. Källkod: https://github.com/official-stockfish/Stockfish
- **chess.js 1.4.0** (`js/chess.js`), BSD-2-Clause. Licenstext: `js/CHESSJS-LICENSE.txt`.
- **Pjäser** (`pieces/sets/`), oförändrade SVG-filer från Lichess (github.com/lichess-org/lila, `public/piece`). Licenserna är kontrollerade mot Lichess `COPYING.md`:

  | Mapp | Upphovsperson | Licens | Licenstext |
  |---|---|---|---|
  | `cburnett/` (standard) | Colin M.L. Burnett | GPLv2 eller senare | `pieces/LICENSES/GPL-2.0.txt` |
  | `merida/` | Armando Hernandez Marroquin | GPLv2 eller senare | `pieces/LICENSES/GPL-2.0.txt` |
  | `chessnut/` | Alexis Luengas (github.com/LexLuengas/chessnut-pieces) | Apache 2.0 | `pieces/LICENSES/Apache-2.0-chessnut.txt` |
  | `rhosgfx/` | RhosGFX (rhosgfx.itch.io) | CC0 1.0 | `pieces/LICENSES/CC0-1.0.txt` |

  De tidigare "maestro"-pjäserna (CC BY-NC-SA 4.0) är borttagna.
- **Ljud**: appens egna dragljud räknas fram i webbläsaren med Web Audio (`js/sound.js`), inga filer.
  Ljudpaketen i `sounds/lichess/` (SFX, Piano, NES, Futuristic) är gjorda av **Enigmahack** och kommer från Lichess (lila),
  AGPLv3 eller senare. Licenstext och källa: `sounds/lichess/LICENSE-AGPL-3.0.txt`, `sounds/lichess/lila-COPYING.md` och `sounds/lichess/README.md`.
- **Brädteman** (`boards/`): egna bilder, räknade med brus av datorversionens `board_textures.py`.
- **Pussel och öppningsnamn** (`data/puzzles.json`, `data/themes.json`, `data/book.json`): Lichess databas och lichess-org/chess-openings, CC0.
- **Coachens nivåer** (`data/coach_calibration.json`): samma kalibreringstabell som datorversionen.
