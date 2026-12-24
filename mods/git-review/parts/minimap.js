import { div } from "gpui-kit";
import { settings } from "herdr";
import { t } from "../lib/i18n.js";

const HEIGHT = 144;
const WIDTH = 25;

// The minimap uses displayed row indices, the same coordinates as the virtual list.
export class DiffMinimap {
  constructor(id, scroll, rowHeight, cx) {
    this.id = id;
    this.scroll = scroll;
    this.rowHeight = rowHeight;
    this.setRows([]);
    cx.timer.every(100, cx => this.updateViewport(cx));
  }

  setRows(rows, { revealFirst = false } = {}) {
    const marks = new Map();
    rows.forEach((row, index) => {
      const removed = row.kind === "-" || row.left?.kind === "-";
      const added = row.kind === "+" || row.right?.kind === "+";
      if (!added && !removed) return;
      const y = Math.floor(index * HEIGHT / rows.length);
      const mark = marks.get(y) ?? { y, row: index };
      mark.added ||= added;
      mark.removed ||= removed;
      marks.set(y, mark);
    });
    this.marks = [...marks.values()];
    this.rowCount = rows.length;
    this.dragY = null;
    this.viewport = { top: 0, height: 0 };
    this.revealPending = revealFirst && this.marks.length > 0;
    if (this.revealPending) this.revealFirstChange();
  }

  get railWidth() { return this.marks.length ? WIDTH + 3 : 0; }

  revealFirstChange() {
    // The handle reports zero until the list has been laid out once.
    const height = this.scroll.viewport_size().height;
    if (!height) return;
    this.revealPending = false;
    const index = this.marks[0].row;
    const top = index * this.rowHeight;
    const offset = this.scroll.offset().y;
    if (top < offset || top + this.rowHeight > offset + height) {
      this.scroll.scroll_to_item(index, "center");
    }
  }

  updateViewport(cx) {
    if (!this.marks.length) return;
    const content = this.scroll.content_size().height, visible = this.scroll.viewport_size().height;
    if (!content || !visible) return;
    if (this.revealPending) this.revealFirstChange();
    const height = Math.min(HEIGHT, Math.max(4, Math.round(HEIGHT * visible / content)));
    const fraction = Math.max(0, Math.min(1, this.scroll.offset().y / Math.max(1, content - visible)));
    const top = Math.round((HEIGHT - height) * fraction);
    if (top === this.viewport.top && height === this.viewport.height) return;
    this.viewport = { top, height };
    cx.notify();
  }

  render(th) {
    return div().id(this.id).w(WIDTH).h(HEIGHT).rounded(3).bg(th.raised).cursor_pointer().tooltip(t("minimapHint"))
      .children(this.marks.flatMap(mark => {
        const bars = [];
        if (mark.removed) bars.push(div().absolute().top(mark.y).left(2).w(10).h(2).bg(th.ansi1));
        if (mark.added) bars.push(div().absolute().top(mark.y).right(2).w(10).h(2).bg(th.ansi2));
        return bars;
      }))
      .when(this.viewport.height > 0, el => el.child(div().absolute().left(0).right(0).top(this.viewport.top).h(this.viewport.height)
        .rounded(2).bg(th.accent.slice(0, 7) + "35").border_1().border_color(th.accent)))
      .on_mouse_down("left", (e, cx) => {
        if (!e.local_position || !this.marks.length) return;
        const y = e.local_position.y / settings().zoom;
        const near = this.marks.reduce((a, b) => Math.abs(a.y - y) <= Math.abs(b.y - y) ? a : b);
        this.dragY = y;
        this.scroll.scroll_to_item(near.row, "center"); cx.notify();
      })
      .on_window_mouse_move((e, cx) => {
        if (this.dragY == null) return;
        if (e.pressed_button !== "left") { this.dragY = null; return; }
        if (!e.local_position) return;
        const y = Math.max(0, Math.min(HEIGHT, e.local_position.y / settings().zoom));
        if (y === this.dragY) return;
        this.dragY = y;
        this.scroll.scroll_to_item(Math.min(this.rowCount - 1, Math.floor(y / HEIGHT * this.rowCount)), "center");
        cx.notify();
      })
      .on_window_mouse_up("left", () => { this.dragY = null; });
  }
}
