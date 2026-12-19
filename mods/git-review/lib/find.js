// Line numbers survive the change from a few hunks to the full file on Ctrl+F.
function sameLine(row, origin) {
  return row && ((origin.old != null && row.old === origin.old) ||
    (origin.new != null && row.new === origin.new));
}

export class FileSearch {
  constructor(rows, query, side = null, origin = null) {
    this.query = query;
    this.matches = [];
    this.index = -1;
    this.start = 0;
    if (!query) return;
    const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu");
    rows.forEach((item, index) => {
      const row = side ? item[side] : item;
      const atOrigin = origin && (side
        ? sameLine(item.left, origin) || sameLine(item.right, origin)
        : sameLine(row, origin));
      if (atOrigin) this.start = this.matches.length;
      if (!row || row.kind === "@" || row.kind === "") return;
      for (const match of row.text.matchAll(pattern)) {
        if (atOrigin && match.index < origin.column) this.start++;
        this.matches.push({ row, index, start: match.index, end: match.index + match[0].length });
      }
    });
  }

  get current() { return this.matches[this.index]; }

  move(direction = 1) {
    const count = this.matches.length;
    if (!count) return;
    const target = this.index < 0 ? this.start + (direction < 0 ? -1 : 0) : this.index + direction;
    this.index = (target + count) % count;
    return this.current;
  }
}
