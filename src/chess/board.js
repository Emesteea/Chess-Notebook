import { Chess } from 'chess.js';

const PIECES = {
  w: { k: '♔', q: '♕', r: '♖', b: '♗', n: '♘', p: '♙' },
  b: { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' },
};

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

export class ChessBoard {
  constructor(container, { game, orientation = 'white', canMove = false, marks = [], onMove, onMarksChange } = {}) {
    this.container = container;
    this.game = game || new Chess();
    this.orientation = orientation;
    this.canMove = canMove;
    this.marks = marks;
    this.onMove = onMove;
    this.onMarksChange = onMarksChange;
    this.selected = null;
    this.dragFrom = null;
    this.markFrom = null;
    this.lastMove = null;
    this.render();
  }

  update({ game, orientation, canMove, marks, lastMove } = {}) {
    if (game) this.game = game;
    if (orientation) this.orientation = orientation;
    if (canMove !== undefined) this.canMove = canMove;
    if (marks) this.marks = marks;
    if (lastMove !== undefined) this.lastMove = lastMove;
    this.selected = null;
    this.render();
  }

  flip() {
    this.orientation = this.orientation === 'white' ? 'black' : 'white';
    this.render();
  }

  clearMarks() {
    this.marks = [];
    this.onMarksChange?.(this.marks);
    this.render();
  }

  render() {
    const rows = this.game.board();
    const orderedRanks = this.orientation === 'white' ? [8, 7, 6, 5, 4, 3, 2, 1] : [1, 2, 3, 4, 5, 6, 7, 8];
    const orderedFiles = this.orientation === 'white' ? FILES : [...FILES].reverse();
    const squares = [];
    for (const rank of orderedRanks) {
      for (const file of orderedFiles) {
        const fileIndex = FILES.indexOf(file);
        const rowIndex = 8 - rank;
        const piece = rows[rowIndex]?.[fileIndex] || null;
        const square = `${file}${rank}`;
        const isDark = (fileIndex + rank) % 2 === 0;
        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = `board-square ${isDark ? 'dark' : 'light'}${this.selected === square ? ' selected' : ''}${this.lastMove?.includes(square) ? ' last-move' : ''}`;
        cell.dataset.square = square;
        cell.setAttribute('aria-label', `${square}${piece ? ` ${piece.color === 'w' ? 'White' : 'Black'} ${piece.type}` : ''}`);
        cell.addEventListener('click', (event) => this.handleSquareClick(square, event));
        cell.addEventListener('contextmenu', (event) => event.preventDefault());
        cell.addEventListener('pointerdown', (event) => this.handlePointerDown(square, event));
        cell.addEventListener('pointerup', (event) => this.handlePointerUp(square, event));
        cell.addEventListener('dragover', (event) => event.preventDefault());
        cell.addEventListener('drop', (event) => {
          event.preventDefault();
          if (this.dragFrom) this.tryMove(this.dragFrom, square);
          this.dragFrom = null;
        });
        if (piece) {
          const glyph = document.createElement('span');
          glyph.className = `piece ${piece.color === 'w' ? 'white-piece' : 'black-piece'}`;
          glyph.textContent = PIECES[piece.color][piece.type];
          glyph.draggable = this.canMove;
          glyph.addEventListener('dragstart', () => { this.dragFrom = square; });
          cell.append(glyph);
        }
        const legal = this.selected ? this.game.moves({ square: this.selected, verbose: true }).some((move) => move.to === square) : false;
        if (legal) {
          const dot = document.createElement('span');
          dot.className = piece ? 'legal-capture' : 'legal-dot';
          cell.append(dot);
        }
        if ((this.orientation === 'white' && file === 'a') || (this.orientation === 'black' && file === 'h')) {
          const coord = document.createElement('span');
          coord.className = `rank-coordinate ${isDark ? 'on-dark' : 'on-light'}`;
          coord.textContent = String(rank);
          cell.append(coord);
        }
        if ((this.orientation === 'white' && rank === 1) || (this.orientation === 'black' && rank === 8)) {
          const coord = document.createElement('span');
          coord.className = `file-coordinate ${isDark ? 'on-dark' : 'on-light'}`;
          coord.textContent = file;
          cell.append(coord);
        }
        squares.push(cell);
      }
    }
    this.container.innerHTML = '';
    const board = document.createElement('div');
    board.className = 'chess-board';
    board.setAttribute('role', 'grid');
    board.append(...squares);
    board.addEventListener('pointerleave', () => { this.markFrom = null; });
    const svg = this.drawMarks();
    board.append(svg);
    this.container.append(board);
    if (this.promotionPending) this.renderPromotionPicker();
  }

  handleSquareClick(square, event) {
    if (!this.canMove || event.button !== 0) return;
    if (this.selected) {
      if (this.selected === square) {
        this.selected = null;
        this.render();
        return;
      }
      const selectedPiece = this.game.get(this.selected);
      const targetPiece = this.game.get(square);
      if (selectedPiece && targetPiece?.color === selectedPiece.color) {
        this.selected = square;
        this.render();
        return;
      }
      const from = this.selected;
      this.tryMove(from, square);
      return;
    }
    const piece = this.game.get(square);
    if (piece) {
      this.selected = square;
      this.render();
    }
  }

  handlePointerDown(square, event) {
    if (event.button === 2) {
      event.preventDefault();
      this.markFrom = square;
      this.pointerIsMarking = true;
      return;
    }
    if (event.button === 0 && this.canMove && this.game.get(square)) this.dragFrom = square;
  }

  handlePointerUp(square, event) {
    if (event.button === 2 && this.pointerIsMarking) {
      event.preventDefault();
      const from = this.markFrom;
      this.pointerIsMarking = false;
      this.markFrom = null;
      if (from && from !== square) this.toggleMark({ type: 'arrow', from, to: square, color: 'blue' });
      else if (from) this.toggleMark({ type: 'circle', square: from, color: 'red' });
    }
  }

  tryMove(from, to) {
    if (!this.canMove) return;
    const candidates = this.game.moves({ square: from, verbose: true }).filter((move) => move.to === to);
    if (!candidates.length) {
      const target = this.game.get(to);
      if (target && target.color === this.game.get(from)?.color) {
        this.selected = to;
        this.render();
      }
      return;
    }
    if (candidates.some((move) => move.promotion)) {
      this.promotionPending = { from, to };
      this.render();
      return;
    }
    this.selected = null;
    this.onMove?.({ from, to });
  }

  renderPromotionPicker() {
    const bar = document.createElement('div');
    bar.className = 'promotion-picker';
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', 'Choose promotion piece');
    for (const type of ['q', 'r', 'b', 'n']) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = PIECES[this.game.turn()][type];
      button.title = ({ q: 'Queen', r: 'Rook', b: 'Bishop', n: 'Knight' })[type];
      button.addEventListener('click', () => {
        const move = { ...this.promotionPending, promotion: type };
        this.promotionPending = null;
        this.selected = null;
        this.onMove?.(move);
      });
      bar.append(button);
    }
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = 'Cancel';
    close.addEventListener('click', () => { this.promotionPending = null; this.render(); });
    bar.append(close);
    this.container.append(bar);
  }

  toggleMark(mark) {
    const key = mark.type === 'arrow' ? `${mark.type}:${mark.from}:${mark.to}` : `${mark.type}:${mark.square}`;
    const existing = this.marks.findIndex((item) => (item.type === 'arrow' ? `${item.type}:${item.from}:${item.to}` : `${item.type}:${item.square}`) === key);
    if (existing >= 0) this.marks.splice(existing, 1);
    else this.marks.push(mark);
    this.onMarksChange?.(this.marks);
    this.render();
  }

  drawMarks() {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 8 8');
    svg.classList.add('board-mark-layer');
    const orientSquare = (square) => {
      const file = FILES.indexOf(square[0]);
      const rank = Number(square[1]) - 1;
      return this.orientation === 'white' ? { x: file + 0.5, y: 7 - rank + 0.5 } : { x: 7 - file + 0.5, y: rank + 0.5 };
    };
    const defs = document.createElementNS(svg.namespaceURI, 'defs');
    const marker = document.createElementNS(svg.namespaceURI, 'marker');
    marker.setAttribute('id', 'arrow-head');
    marker.setAttribute('markerWidth', '4');
    marker.setAttribute('markerHeight', '4');
    marker.setAttribute('refX', '2.7');
    marker.setAttribute('refY', '2');
    marker.setAttribute('orient', 'auto');
    const head = document.createElementNS(svg.namespaceURI, 'path');
    head.setAttribute('d', 'M0,0 L4,2 L0,4 Z');
    head.setAttribute('fill', 'currentColor');
    marker.append(head);
    defs.append(marker);
    svg.append(defs);
    for (const mark of this.marks || []) {
      if (mark.type === 'arrow') {
        const from = orientSquare(mark.from);
        const to = orientSquare(mark.to);
        const line = document.createElementNS(svg.namespaceURI, 'line');
        line.setAttribute('x1', from.x);
        line.setAttribute('y1', from.y);
        line.setAttribute('x2', to.x);
        line.setAttribute('y2', to.y);
        line.setAttribute('stroke', mark.color === 'green' ? '#2e9d65' : mark.color === 'yellow' ? '#d3a82d' : '#d54848');
        line.setAttribute('stroke-width', '0.18');
        line.setAttribute('stroke-linecap', 'round');
        line.setAttribute('marker-end', 'url(#arrow-head)');
        line.style.color = mark.color === 'green' ? '#2e9d65' : mark.color === 'yellow' ? '#d3a82d' : '#d54848';
        svg.append(line);
      } else if (mark.type === 'circle') {
        const pos = orientSquare(mark.square);
        const circle = document.createElementNS(svg.namespaceURI, 'circle');
        circle.setAttribute('cx', pos.x);
        circle.setAttribute('cy', pos.y);
        circle.setAttribute('r', '0.42');
        circle.setAttribute('fill', 'none');
        circle.setAttribute('stroke', mark.color === 'green' ? '#2e9d65' : mark.color === 'yellow' ? '#d3a82d' : '#d54848');
        circle.setAttribute('stroke-width', '0.12');
        svg.append(circle);
      }
    }
    return svg;
  }
}
