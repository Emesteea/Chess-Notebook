# Chess Notebook

A local-first chess study app for organizing a personal syllabus and practising collected chess material.

## Open it on Windows

1. Extract the ZIP file.
2. Install Node.js if it is not already installed.
3. Double-click `START_CHESS_NOTEBOOK.bat`.

The opener installs dependencies the first time, starts the local server, and opens the app at `http://localhost:5174/`. Keep the server window open while using Chess Notebook. Close that window to stop it.

Use the same browser and exact address each time. The app stores its working data in that browser's IndexedDB; changing `localhost` to `127.0.0.1` or changing the port creates a separate local database.

You can also run it manually from this folder with `npm install` once and `npm run dev`.

## Data safety

- Use **Backup & data → Download full backup** to save a portable JSON copy.
- Restore validates the file and downloads a copy of current data before replacing it.
- Where the browser supports folder access, connect a folder for automatic backups. The app keeps the five newest verified automatic copies there.
- Challenges, entries, analysis comments and board marks, practice sessions, and portable display preferences are included in backups. The folder permission itself stays with the current browser/device.
- Data stays on this device unless you explicitly export or move a backup.

## Project layout

- `src/core/db.js` — IndexedDB storage and atomic updates.
- `src/core/backup.js` — portable backup, restore, and optional automatic folder copies.
- `src/core/importer.js` — Excel templates (including a Parent Path guide), import validation, and bulk import.
- `src/chess/board.js` — interactive chessboard, legal moves, promotion, and marks.
- `src/chess/pgn.js` — FEN and PGN parsing and validation.
- `src/ui/forms.js` — add/edit forms.
- `src/ui/trainer.js` — solve, train, analyse, keyboard move navigation, per-move comments, and practice records.
- `src/ui/controller.js` — navigation, lists, challenge actions, and completion.
- `src/styles.css` — visual styling and responsive layout.

The modules are kept separate so a focused change can usually stay within the relevant feature. Run `npm run build` to create a production build in `dist/`.

## Current scope

The app supports Challenges, nested Items, Puzzles, Lines, Diagrams, Games, and Notes. Training follows the mainline of each PGN; store alternate opening branches as separate Line entries. There is no chess engine evaluation or cloud sync in this first version.
