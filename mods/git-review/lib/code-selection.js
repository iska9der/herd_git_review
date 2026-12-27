// Selection uses source lines so a soft wrap never adds a clipboard newline.
export class CodeSelection {
  row(index) {
    const item = this.rows[index];
    if (this.side !== "unified") return item[this.side];
    return item.kind === "@" || item.kind === "" ? null : item;
  }

  constructor(rows, side, point, clicks) {
    this.rows = rows;
    this.side = side;
    this.anchor = this.head = point;
    this.dragging = false;
    if (clicks < 2) return;
    const text = this.row(point.index).text;
    let start = 0, end = text.length;
    if (clicks === 2) {
      const at = Math.min(point.column, end - 1);
      for (const token of text.matchAll(/[\p{L}\p{N}\p{M}_]+|\s+|[^\s]/gu)) {
        if (token.index + token[0].length <= at) continue;
        start = token.index;
        end = start + token[0].length;
        break;
      }
    }
    this.anchor = { index: point.index, column: start };
    this.head = { index: point.index, column: end };
  }

  get empty() {
    return this.anchor.index === this.head.index && this.anchor.column === this.head.column;
  }

  range(index) {
    let { anchor: first, head: last } = this;
    if (first.index > last.index || (first.index === last.index && first.column > last.column)) {
      [first, last] = [last, first];
    }
    if (index < first.index || index > last.index) return null;
    const row = this.row(index);
    if (!row) return null;
    return {
      start: index === first.index ? first.column : 0,
      // The view renders an empty line with a single space. Slicing the
      // original text below keeps that placeholder out of the clipboard.
      end: index === last.index ? last.column : Math.max(1, row.text.length)
    };
  }

  text() {
    const lines = [];
    const first = Math.min(this.anchor.index, this.head.index);
    const last = Math.max(this.anchor.index, this.head.index);
    for (let i = first; i <= last; i++) {
      const range = this.range(i);
      if (range) lines.push(this.row(i).text.slice(range.start, range.end));
    }
    return lines.join("\n");
  }
}
