import { Chess, DEFAULT_POSITION } from 'chess.js';

export function parseHeaders(pgn = '') {
  const headers = {};
  const re = /^\s*\[([A-Za-z0-9_]+)\s+"((?:\\.|[^"])*)"\]\s*$/gm;
  let match;
  while ((match = re.exec(pgn))) headers[match[1]] = match[2].replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  return headers;
}

function stripVariationsAndNags(text) {
  let out = '';
  let depth = 0;
  let inBrace = false;
  let inSemicolon = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inBrace) {
      if (ch === '}') inBrace = false;
      continue;
    }
    if (inSemicolon) {
      if (ch === '\n') { inSemicolon = false; out += ' '; }
      continue;
    }
    if (ch === '{') { inBrace = true; continue; }
    if (ch === ';') { inSemicolon = true; continue; }
    if (ch === '(') { depth += 1; continue; }
    if (ch === ')') { depth = Math.max(0, depth - 1); continue; }
    if (depth === 0) out += ch;
  }
  return out;
}

export function mainlineTokens(pgn = '') {
  const body = pgn.replace(/^\s*\[[^\]]*\]\s*$/gm, ' ');
  const cleaned = stripVariationsAndNags(body).replace(/\$\d+/g, ' ');
  return cleaned.split(/\s+/).map((raw) => raw.trim()).filter(Boolean).flatMap((raw) => {
    if (/^(1-0|0-1|1\/2-1\/2|\*)$/.test(raw)) return [];
    if (/^\d+\.(\.\.)?$/.test(raw)) return [];
    const token = raw.replace(/^\d+\.(\.\.)?/, '').replace(/[!?]+$/g, '');
    return token ? [token] : [];
  });
}

export function parseLine(pgn = '', startFen = DEFAULT_POSITION) {
  const game = new Chess(startFen);
  const moves = [];
  for (const token of mainlineTokens(pgn)) {
    const before = game.fen();
    let move;
    try {
      move = game.move(token);
    } catch (error) {
      throw new Error(`Illegal or unreadable PGN move “${token}” after ${moves.length ? moves[moves.length - 1].san : 'the starting position'}. ${error.message}`);
    }
    if (!move) throw new Error(`Could not read PGN move “${token}”.`);
    moves.push({
      san: move.san,
      from: move.from,
      to: move.to,
      promotion: move.promotion || null,
      color: move.color,
      before,
      after: game.fen(),
      uci: `${move.from}${move.to}${move.promotion || ''}`,
    });
  }
  if (!moves.length) throw new Error('PGN must contain at least one move.');
  return moves;
}

export function positionForPgn(pgn = '') {
  const headers = parseHeaders(pgn);
  if (headers.FEN && headers.SetUp === '1') return headers.FEN;
  return DEFAULT_POSITION;
}

export function commentsFromPgn(pgn = '') {
  const comments = [];
  let moveIndex = -1;
  let inHeader = false;
  for (const line of pgn.split(/\r?\n/)) {
    if (/^\s*\[/.test(line)) { inHeader = true; continue; }
    if (inHeader && /^\s*\]/.test(line)) { inHeader = false; continue; }
  }
  const body = pgn.replace(/^\s*\[[^\]]*\]\s*$/gm, ' ');
  const tokens = body.match(/\{[^}]*\}|;[^\n]*|\([^)]*\)|[^\s]+/g) || [];
  for (const token of tokens) {
    if (token.startsWith('{') || token.startsWith(';')) {
      const comment = token.startsWith('{') ? token.slice(1, -1).trim() : token.slice(1).trim();
      if (comment) comments.push({ moveIndex, text: comment });
    } else if (!token.startsWith('(') && !/^\d+\.(\.\.)?$/.test(token) && !/^(1-0|0-1|1\/2-1\/2|\*)$/.test(token)) {
      const maybeMove = token.replace(/^\d+\.(\.\.)?/, '').replace(/[!?]+$/g, '');
      if (maybeMove) moveIndex += 1;
    }
  }
  return comments;
}

export function validateFen(fen) {
  try {
    const game = new Chess(fen);
    return { ok: true, fen: game.fen(), turn: game.turn() === 'w' ? 'white' : 'black' };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

export function validatePgnFromFen(pgn, fen) {
  try {
    const line = parseLine(pgn, fen);
    return { ok: true, moves: line };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}
