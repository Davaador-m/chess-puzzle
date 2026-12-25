# Tabiya

A chess room that runs on your own computer: play, solve puzzles, test your openings, analyse with Stockfish and get a coach that learns from your games. After you have the folder, it needs no internet and no account.

## Start

1. Install [Node.js](https://nodejs.org) 22.15 or newer, if you don't have it.
2. Double-click **`start.bat`** (on Mac or Linux: run `npm start` in this folder).
3. The app opens at <http://localhost:8064>. Keep the small black window open while you play; close it to stop.

Tested in Chrome and Edge. There is nothing to install or build with npm. Opening `public/index.html` directly does not work, because browsers only let the engine run on pages that come from a server.

## What is in it

**Play.** Against the computer (10 levels) or with two people at one board. With or without a clock, with takebacks and hints. Finished games are kept and can be reviewed.

**Puzzles.** 399,971 puzzles from the open Lichess database, rated from about 400 to 3100. Training adapts to your puzzle rating. You can pick one theme (forks, pins, mate in 2, rook endgames…) or puzzles from one opening. There is also a streak, a three-minute rush, and a retry for the ones you missed.

**Openings.** 3,865 named variations with engine evaluations, and how often strong players chose each move in 186,220 games. Search by name, code (`B90`) or moves (`1. e4 c6`).
- *Start a test*: the app plays the other side and you have to find the moves. If you play something else, it tells you whether that is a known move or a mistake, and what the engine thinks.
- Lines you know come back later, lines you missed come back soon. Each star on the mosaic is one variation; it fills with colour as you learn it.
- *Play it out*: continue any variation as a real game against the computer.

**Analysis.** Stockfish 19 with up to 5 lines, arrows and an evaluation bar. Open a PGN or a position (FEN), add side lines, and let it review a whole game: accuracy, mistakes and a graph.

**Coach.** Studies every game you play against the computer, and games you played online if you add them as a PGN file.
- *What you miss*: where your points go compared with other players of your level, and the kinds of moves you tend to overlook, with positions from your own games.
- *What you do well*: where you are better than usual for your level.
- *Your plan*: positions from your games to solve again, puzzles, opening lines and slow games, chosen for your weak spots.

It also looks at how long you think, what you take back and when you ask for a hint. All of this stays in your browser.

**Settings.** Light and dark, 6 boards, 8 piece sets, sounds, arrows, engine size and speed.

Keys: `←` `→` step through moves, `↑` `↓` jump to the start or end, `F` flips the board. In puzzles, `Space` is the next puzzle and `H` a hint.

## Your progress

Games, ratings and progress are saved in the browser you use, on this computer. Another browser starts empty. *Settings → Save a backup* writes everything to a file that you can load again later.

## Put it on the web

The app is a set of plain files, so any static host works. For [Vercel](https://vercel.com): *Add New → Project*, import this repository and press *Deploy*. `vercel.json` already has the settings, there is nothing to fill in.

The website uses the small Stockfish. The full one is a 99 MB file that every visitor would have to download, so `.vercelignore` leaves it out. Every visitor's progress stays in their own browser.

## How strong is the computer?

The levels were measured by letting them play about 1,500 games against each other and against Stockfish set to fixed ratings (`tools/calibrate-bots.mjs`). These are ratings on Stockfish's scale; ratings on chess sites can differ by a few hundred points.

| Level | Name | Rating, roughly |
|---|---|---|
| 1 | First steps | 400 |
| 2 | Beginner | 650 |
| 3 | Casual | 950 |
| 4 | Improver | 1200 |
| 5 | Club player | 1450 |
| 6 | Strong club player | 1700 |
| 7 | Tournament player | 2050 |
| 8 | Expert | 2300 |
| 9 | Master | 2650 |
| 10 | Full Stockfish | full strength |

## How does the coach know what is normal?

It compares your games with 1,453 rapid games from Lichess, played by people rated 600 to 2400. They were studied with the same small engine and the same settings as your own games (`tools/build-coach-data.mjs`).

The level is an estimate. Tested on players it had not seen, it was off by about 250 points after three games and 220 after six, when the strength of the opponents was known; without that, by about 310 after six. Games against the computer are compared with games between people, so there the numbers are rougher. Games from Lichess bring your rating with them, so there the level is closer. Chess.com uses another scale, so ratings from there only count as a loose hint.

## For developers

No build step: plain JavaScript modules, the same files run in the browser and in Node.

| Folder | Contents |
|---|---|
| `server.mjs` | small file server, only reachable from this computer |
| `public/js/core` | rules, game tree, engine, puzzles, openings, rating (no user interface) |
| `public/js/state` | what is going on in each section |
| `public/js/ui`, `public/js/views` | board, move list, panels and pages |
| `public/data` | puzzles, openings and the coach's comparison data |
| `public/vendor` | libraries, unchanged except for their import paths |
| `tools` | scripts that made the data |
| `tests` | `npm test` |

`npm run serve` starts the server without opening a browser; `node server.mjs --port 9000` uses another port.

### Making the data again

```
node tools/build-puzzles.mjs  lichess_db_puzzle.csv.zst
node tools/build-openings.mjs <folder with a.tsv … e.tsv>  <folder with broadcast *.pgn.zst>
node tools/eval-openings.mjs
node tools/calibrate-bots.mjs
node tools/build-coach-data.mjs pick  <lichess_db_standard_rated_….pgn.zst> <work folder>
node tools/build-coach-data.mjs study <work folder>
node tools/build-coach-data.mjs fit   <work folder>
```

The first file, the broadcast games and the rated games are at [database.lichess.org](https://database.lichess.org/), the opening names at [lichess-org/chess-openings](https://github.com/lichess-org/chess-openings).

## Sources and licences

| What | From | Licence |
|---|---|---|
| Puzzles | [Lichess puzzle database](https://database.lichess.org/#puzzles) | CC0 |
| Opening names | [lichess-org/chess-openings](https://github.com/lichess-org/chess-openings) | CC0 |
| Opening statistics | counted from [Lichess broadcast games](https://database.lichess.org/#broadcasts), December 2024 to November 2026, average rating 2200 or higher | CC BY-SA 4.0; so are the statistics in `public/data/openings` |
| The coach's comparison data | counted from [Lichess rated games](https://database.lichess.org/#standard_games), November 2026 | CC0 |
| Engine | [Stockfish](https://stockfishchess.org) 19 as [Stockfish.js](https://github.com/nmrugg/stockfish.js) 19.0.2 | GPL-3.0 |
| Board and rules | [chessground](https://github.com/lichess-org/chessground) 9.2.1, [chessops](https://github.com/niklasf/chessops) 0.15.2 | GPL-3.0 or later |
| Interface | [Preact](https://preactjs.com) 11.3.0 and signals 2.12.0 (MIT), [htm](https://github.com/developit/htm) 3.1.1 (Apache-2.0), @badrap/result 0.3.1 (MIT) | |
| Fonts | Kufam, Instrument Sans | OFL 1.1 |
| Pieces | Celtic, Fantasy, Spatial by Maurizio Monge | MIT |
| | Cburnett by Colin M. L. Burnett, Merida by Armando Hernandez Marroquin | GPL-2.0 or later |
| | Chessnut by Alexis Luengas | Apache-2.0 |
| | MPChess by Maxime Chupin | GPL-3.0 or later |
| | Rhosgfx by RhosGFX | CC0 |

Because the board, the rules and the engine are GPL, this app is GPL-3.0-or-later as a whole (see `LICENSE`).
