import * as XLSX from 'xlsx';
import { Chess, DEFAULT_POSITION } from 'chess.js';
import { sanitizeRichText, uid } from './utils.js';
import { parseHeaders, parseLine, positionForPgn, validateFen } from '../chess/pgn.js';

const SHEETS = [
  { name: 'Items', headers: ['Parent Path', 'Item Title', 'Description'], sample: ['', 'EXAMPLE: Lesson 1', 'Delete this example row before importing.'] },
  { name: 'Puzzles', headers: ['Parent Path', 'Puzzle Name', 'Position FEN', 'Solution PGN', 'Side to Solve', 'Theme', 'Difficulty', 'Tags', 'Hints', 'Source'], sample: ['', 'EXAMPLE: Fork 1', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', '1. e4 e5', 'White', 'Fork', 'Easy', '', '', ''] },
  { name: 'Lines', headers: ['Parent Path', 'Line Name', 'PGN', 'Side to Train', 'Tags', 'Source', 'Notes'], sample: ['', 'EXAMPLE: Italian Game — Main Line', '1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5', 'White', '', '', ''] },
  { name: 'Diagrams', headers: ['Parent Path', 'Diagram Name', 'FEN', 'Caption / Notes', 'Tags', 'Source'], sample: ['', 'EXAMPLE: Central pawn structure', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', '', '', ''] },
  { name: 'Games', headers: ['Parent Path', 'PGN', 'Title', 'Side to Train'], sample: ['', '1. e4 e5 2. Nf3 Nc6 1/2-1/2', 'EXAMPLE: Sample Game', 'White'] },
  { name: 'Notes', headers: ['Parent Path', 'Note Title', 'Note Content', 'Tags', 'Source'], sample: ['', 'EXAMPLE: Key idea', 'Delete this example row before importing.', '', ''] },
];

const nameMap = {
  Items: 'item', Puzzles: 'puzzle', Lines: 'line', Diagrams: 'diagram', Games: 'game', Notes: 'note',
};

function makeWorkbook() {
  const workbook = XLSX.utils.book_new();
  const guide = XLSX.utils.aoa_to_sheet([
    ['Chess Notebook — Bulk Import Guide'],
    ['Import one type at a time', 'In the app, choose Import > Item, Puzzle, Line, Diagram, Game, or Note. Upload this workbook; only that type’s sheet is read.'],
    ['Parent Path: blank', 'Leave blank to place the row directly inside the challenge or Item where you opened Import.'],
    ['Parent Path: nested destination', 'Enter the Item titles from the current container down to the destination, separated by >.'],
    ['Example at challenge root', 'To place a Puzzle in Tactics > Forks, enter: Tactics > Forks'],
    ['Example inside Tactics', 'If you opened Import from inside Tactics, enter only: Forks'],
    ['Nested Items in one sheet', 'Items sheet example: blank path + Tactics; then Tactics + Forks. The second row creates Forks inside Tactics.'],
    ['Content inside a new Item', 'Import Items first. Then import Puzzles, Lines, Diagrams, Games, or Notes into the Item path you want.'],
    ['Example rows', 'Rows starting with EXAMPLE: are samples and are ignored. Delete or replace them before importing your own rows.'],
    ['PGN and FEN', 'Keep PGN moves in the PGN column and FEN positions in the FEN column. The app checks chess legality before import.'],
  ]);
  guide['!cols'] = [{ wch: 34 }, { wch: 112 }];
  guide['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 1 } }];
  guide['!rows'] = [{ hpt: 26 }];
  XLSX.utils.book_append_sheet(workbook, guide, 'Instructions');
  for (const sheet of SHEETS) {
    const ws = XLSX.utils.aoa_to_sheet([sheet.headers, sheet.sample]);
    ws['!cols'] = sheet.headers.map((header) => ({ wch: Math.min(34, Math.max(16, header.length + 4)) }));
    ws['!autofilter'] = { ref: `A1:${XLSX.utils.encode_col(sheet.headers.length - 1)}1` };
    ws['!freeze'] = { xSplit: 0, ySplit: 1, topLeftCell: 'A2', activePane: 'bottomLeft', state: 'frozen' };
    XLSX.utils.book_append_sheet(workbook, ws, sheet.name);
  }
  return workbook;
}

export function downloadImportTemplate() {
  XLSX.writeFile(makeWorkbook(), 'chess-notebook-import-template.xlsx');
}

function cell(row, names) {
  const keys = Object.keys(row || {});
  for (const name of names) {
    const key = keys.find((item) => item.trim().toLowerCase() === name.toLowerCase());
    if (key != null && row[key] != null) return String(row[key]).trim();
  }
  return '';
}

function splitPath(value) {
  return String(value || '').split('>').map((part) => part.trim()).filter(Boolean);
}

function isExampleRow(row) {
  return Object.values(row || {}).some((value) => String(value || '').trim().toLocaleLowerCase().startsWith('example:'));
}

function importSide(value, fallback, label) {
  const side = String(value || '').trim().toLowerCase();
  if (!side) return fallback;
  if (side !== 'white' && side !== 'black') throw new Error(`${label} must be White or Black.`);
  return side;
}

function keyPath(parts) {
  return parts.map((part) => part.trim().toLocaleLowerCase()).join(' > ');
}

function getPathMap(challengeId, existingEntries, currentParentId) {
  const active = existingEntries.filter((entry) => entry.challengeId === challengeId && !entry.deletedAt);
  const byId = new Map(active.map((entry) => [entry.id, entry]));
  const itemPath = (id) => {
    const parts = [];
    let entry = byId.get(id);
    while (entry) {
      parts.unshift(entry.title);
      entry = entry.parentId ? byId.get(entry.parentId) : null;
    }
    return parts;
  };
  const basePath = currentParentId ? itemPath(currentParentId) : [];
  const paths = new Map();
  for (const entry of active.filter((item) => item.type === 'item')) paths.set(keyPath(itemPath(entry.id)), entry.id);
  return { paths, basePath, byId };
}

function resolveParentPath(pathText, basePath, pathMap) {
  if (!pathText) return pathMap.rootParentId;
  const parts = splitPath(pathText);
  const full = [...basePath, ...parts];
  return pathMap.paths.get(keyPath(full)) || pathMap.paths.get(keyPath(parts)) || null;
}

function baseEntry({ challengeId, parentId, type, title, now, sortOrder = 0 }) {
  return {
    id: uid(), challengeId, parentId: parentId || null, type, title,
    completed: false, sortOrder, createdAt: now, updatedAt: now, version: 1,
  };
}

export async function previewWorkbook(file, { challenge, parentId = null, currentEntries = [], selectedType = null }) {
  const bytes = await file.arrayBuffer();
  const workbook = XLSX.read(bytes, { type: 'array', cellDates: false });
  const rowsBySheet = {};
  for (const sheet of SHEETS) {
    const actualName = workbook.SheetNames.find((name) => name.toLowerCase() === sheet.name.toLowerCase());
    rowsBySheet[sheet.name] = actualName ? XLSX.utils.sheet_to_json(workbook.Sheets[actualName], { defval: '' }) : [];
  }
  const initial = getPathMap(challenge.id, currentEntries, parentId);
  const pathMap = { paths: new Map(initial.paths), basePath: initial.basePath, rootParentId: parentId };
  const now = new Date().toISOString();
  const accepted = [];
  const issues = [];
  const summaries = [];

  const pendingItems = selectedType === 'item' ? rowsBySheet.Items.filter((row) => !isExampleRow(row) && cell(row, ['Item Title', 'Title', 'Name'])) : [];
  let remaining = [...pendingItems];
  let progress = true;
  while (remaining.length && progress) {
    progress = false;
    const next = [];
    for (const row of remaining) {
      const title = cell(row, ['Item Title', 'Title', 'Name']);
      const parentText = cell(row, ['Parent Path']);
      const parentParts = parentText ? [...pathMap.basePath, ...splitPath(parentText)] : pathMap.basePath;
      let resolvedParent = parentId;
      if (parentText) resolvedParent = pathMap.paths.get(keyPath(parentParts)) || pathMap.paths.get(keyPath(splitPath(parentText)));
      if (parentText && !resolvedParent) { next.push(row); continue; }
      const entry = { ...baseEntry({ challengeId: challenge.id, parentId: resolvedParent, type: 'item', title, now }), description: cell(row, ['Description']) };
      accepted.push(entry);
      pathMap.paths.set(keyPath([...parentParts, title]), entry.id);
      progress = true;
    }
    remaining = next;
  }
  remaining.forEach((row) => issues.push({ sheet: 'Items', title: cell(row, ['Item Title', 'Title', 'Name']), message: 'Parent path could not be resolved. Add the parent Item or correct the path.' }));

  for (const sheet of SHEETS.filter((item) => item.name !== 'Items' && (!selectedType || nameMap[item.name] === selectedType))) {
    for (const [index, row] of rowsBySheet[sheet.name].entries()) {
      if (isExampleRow(row)) continue;
      const type = nameMap[sheet.name];
      const title = cell(row, type === 'game' ? ['Title', 'Game Name', 'Name'] : type === 'note' ? ['Note Title', 'Title', 'Name'] : type === 'line' ? ['Line Name', 'Title', 'Name'] : type === 'diagram' ? ['Diagram Name', 'Title', 'Name'] : ['Puzzle Name', 'Title', 'Name']);
      const parentText = cell(row, ['Parent Path']);
      const parentParts = parentText ? [...pathMap.basePath, ...splitPath(parentText)] : pathMap.basePath;
      const parent = parentText ? (pathMap.paths.get(keyPath(parentParts)) || pathMap.paths.get(keyPath(splitPath(parentText)))) : parentId;
      const rowNo = index + 2;
      if (!title && type !== 'game') continue;
      try {
        if (parentText && !parent) throw new Error('Parent path could not be resolved.');
        let entry;
        if (type === 'puzzle') {
          const fen = cell(row, ['Position FEN', 'FEN']);
          const pgn = cell(row, ['Solution PGN', 'PGN']);
          const valid = validateFen(fen);
          if (!valid.ok) throw new Error(`Invalid FEN: ${valid.error}`);
          const moves = parseLine(pgn, fen);
          const solveSide = importSide(cell(row, ['Side to Solve']), valid.turn, 'Side to Solve');
          if (solveSide !== valid.turn) throw new Error(`The FEN says ${valid.turn} is to move, so Side to Solve must match.`);
          entry = { ...baseEntry({ challengeId: challenge.id, parentId: parent, type, title, now }), fen: valid.fen, solutionPgn: pgn, solveSide, theme: cell(row, ['Theme']), difficulty: cell(row, ['Difficulty']), tags: cell(row, ['Tags']).split(/[;,]/).map((x) => x.trim()).filter(Boolean), hints: cell(row, ['Hints']), source: cell(row, ['Source']), moveCount: moves.length };
        } else if (type === 'line') {
          const pgn = cell(row, ['PGN']);
          const moves = parseLine(pgn, DEFAULT_POSITION);
          entry = { ...baseEntry({ challengeId: challenge.id, parentId: parent, type, title, now }), pgn, trainSide: importSide(cell(row, ['Side to Train']), 'white', 'Side to Train'), tags: cell(row, ['Tags']).split(/[;,]/).map((x) => x.trim()).filter(Boolean), source: cell(row, ['Source']), notes: cell(row, ['Notes']), moveCount: moves.length };
        } else if (type === 'diagram') {
          const fen = cell(row, ['FEN']);
          const valid = validateFen(fen);
          if (!valid.ok) throw new Error(`Invalid FEN: ${valid.error}`);
          entry = { ...baseEntry({ challengeId: challenge.id, parentId: parent, type, title, now }), fen: valid.fen, caption: cell(row, ['Caption / Notes', 'Caption', 'Notes']), tags: cell(row, ['Tags']).split(/[;,]/).map((x) => x.trim()).filter(Boolean), source: cell(row, ['Source']) };
        } else if (type === 'game') {
          const pgn = cell(row, ['PGN', 'Game PGN']);
          const headers = parseHeaders(pgn);
          const fen = positionForPgn(pgn);
          const moves = parseLine(pgn, fen);
          entry = { ...baseEntry({ challengeId: challenge.id, parentId: parent, type, title: title || `${headers.White || 'White'} vs ${headers.Black || 'Black'}`, now }), pgn, startFen: fen, whiteName: headers.White || 'White', blackName: headers.Black || 'Black', event: headers.Event || '', date: headers.Date || '', result: headers.Result || '', trainSide: importSide(cell(row, ['Side to Train']), 'white', 'Side to Train'), showPlayerNames: true, moveCount: moves.length };
        } else if (type === 'note') {
          const content = cell(row, ['Note Content', 'Content', 'Description']);
          if (!content) throw new Error('Note content is required.');
          entry = { ...baseEntry({ challengeId: challenge.id, parentId: parent, type, title, now }), content: sanitizeRichText(`<p>${content.replace(/\r?\n/g, '<br>')}</p>`), tags: cell(row, ['Tags']).split(/[;,]/).map((x) => x.trim()).filter(Boolean), source: cell(row, ['Source']) };
        }
        accepted.push(entry);
      } catch (error) {
        issues.push({ sheet: sheet.name, row: rowNo, title: title || '(untitled)', message: error.message });
      }
    }
  }

  const duplicateKeys = new Set();
  for (const entry of [...currentEntries.filter((item) => item.challengeId === challenge.id && !item.deletedAt), ...accepted]) {
    const parentKey = entry.parentId || 'root';
    const key = `${parentKey}|${entry.title.toLocaleLowerCase()}`;
    if (duplicateKeys.has(key)) issues.push({ sheet: 'Review', title: entry.title, message: 'A sibling entry already has this title. It will be imported as a separate record.' });
    duplicateKeys.add(key);
  }
  for (const sheet of SHEETS) summaries.push({ name: sheet.name, count: rowsBySheet[sheet.name].length });
  return { accepted, issues, summaries, fileName: file.name, parsedAt: now };
}

export function templateSheets() {
  return SHEETS.map((sheet) => ({ name: sheet.name, headers: [...sheet.headers] }));
}
