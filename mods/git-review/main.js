import { div, View } from "gpui-kit";
import { checking, focused, nextCommand, props } from "herdr";
import { Diff } from "./parts/diff.js";
import { registerReview, toggleReview } from "./lib/review-tabs.js";

export default class GitReview extends View {
  init(_props, cx) {
    const p = props() ?? {};
    if (p.overlay && !checking()) {
      cx.spawn(async () => { await toggleReview(p); });
      return;
    }
    this.review = p;
    this.panel = new Diff();
    this.panel.init(p, cx);
    // Hidden tabs don't render or receive a focus command, but their timers run.
    if (p.root) cx.timer.every(1000, cx => this.checkFocus(cx));
    cx.spawn(async cx => {
      for (;;) {
        const command = await nextCommand();
        if (command === "refresh") {
          this.away = false;
          await this.panel.reload(cx, true);
        }
      }
    });
  }

  checkFocus(cx) {
    if (!this.pane) return;
    if (focused()?.pane !== this.pane) {
      this.away = true;
    } else if (this.away && !this.panel.busy) {
      this.away = false;
      cx.spawn(cx => this.panel.reload(cx, true));
    }
  }

  render(cx) {
    if (!this.panel) return div();
    if (this.review.root && !this.pane) this.pane = registerReview(this.review);
    return this.panel.render(cx);
  }
  close(cx) { this.panel?.close(cx); }
}
