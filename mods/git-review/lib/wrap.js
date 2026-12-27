// Most code occupies one monospace cell per UTF-16 unit. Keep offsets in the
// original string for search and copying, even when a glyph spans two cells.
function cells(ch) {
  if (ch < "\x80") return 1;
  if (/^[\p{M}\u200d]$/u.test(ch)) return 0;
  return /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe10-\ufe6f\uff01-\uff60\uffe0-\uffe6\u{1f300}-\u{1faff}\u{20000}-\u{3ffff}]/u.test(ch) ? 2 : 1;
}

export function textCells(text) {
  if (/^[\x00-\x7f]*$/.test(text)) return text.length;
  let width = 0;
  for (const ch of text) width += cells(ch);
  return width;
}

export function columnAt(text, position) {
  if (position <= 0) return 0;
  let width = 0, offset = 0;
  for (const ch of text) {
    const size = cells(ch);
    if (width + size / 2 > position) break;
    width += size;
    offset += ch.length;
  }
  return offset;
}

function fragments(row, columns) {
  if (!row) return [];
  const { text } = row;
  if (text.length <= columns && textCells(text) <= columns) return [row];
  const parts = [];
  let start = 0;
  while (start < text.length) {
    let end = start, width = 0, space = start;
    while (end < text.length) {
      const ch = String.fromCodePoint(text.codePointAt(end));
      const size = cells(ch);
      if (size && width && width + size > columns) break;
      width += size;
      end += ch.length;
      if (ch === " ") space = end;
    }
    // Prefer a nearby word boundary, but also wrap indentation and long tokens.
    if (end < text.length && space - start >= columns / 2) end = space;
    parts.push({ ...row, source: row, start, text: text.slice(start, end) });
    start = end;
  }
  return parts;
}

// Each list item is still one fixed-height screen row. Split pads only the
// shorter side so the next pair of source lines always begins together.
export class WrapLayout {
  constructor(source, split, columns, headerColumns) {
    this.rows = [];
    this.first = [];
    this.indices = [];
    source.forEach((row, index) => {
      this.first.push(this.rows.length);
      if (!split) {
        const header = row.kind === "@" || row.kind === "";
        for (const part of fragments(row, header ? headerColumns : columns)) this.rows.push(part);
      } else if (row.hunk) {
        for (const hunk of fragments(row.hunk, headerColumns)) this.rows.push({ hunk });
      } else {
        const left = fragments(row.left, columns);
        const right = row.left === row.right ? left : fragments(row.right, columns);
        for (let i = 0; i < Math.max(left.length, right.length); i++) {
          this.rows.push({ left: left[i], right: right[i] });
        }
      }
      while (this.indices.length < this.rows.length) this.indices.push(index);
    });
  }

  screenIndex(index, side, column) {
    let i = this.first[index];
    if (i == null) return index;
    while (this.indices[i + 1] === index) {
      const next = side ? this.rows[i + 1][side] : this.rows[i + 1];
      if (!next || next.start > column) break;
      i++;
    }
    return i;
  }
}
