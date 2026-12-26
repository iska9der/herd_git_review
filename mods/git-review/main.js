import { div, View } from "gpui-kit";
import { checking, focused, nextCommand, props } from "herdr";
import { Diff } from "./parts/diff.js";
import { ChangesWatch } from "./lib/changes-watch.js";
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
      this.watch?.close();
      this.watch = null;
      return;
    }
    this.watchChanges(cx);
    if (this.panel.busy || this.panel.reloadRequest || this.panel.loadToken || this.panel.dragStart) return;
    if (this.away) {
      this.away = false;
      cx.spawn(cx => this.panel.reload(cx, true));
    } else {
      const changed = this.watch?.take();
      if (changed) cx.spawn(cx => this.panel.reload(cx, true, changed));
    }
  }

  watchChanges(cx) {
    const { tab, selectedBranch, comparison, changesRoot, root, on } = this.panel;
    const folder = tab === "changes" && !comparison && (selectedBranch ? changesRoot : root);
    if (this.watch?.root === folder) return;
    this.watch?.close();
    this.watch = folder ? new ChangesWatch(folder, on, cx, cx => this.checkFocus(cx)) : null;
  }

  render(cx) {
    if (!this.panel) return div();
    if (this.review.root && !this.pane) this.pane = registerReview(this.review);
    if (this.pane && !this.away) this.watchChanges(cx);
    return this.panel.render(cx);
  }
  close(cx) {
    this.watch?.close();
    this.panel?.close(cx);
  }
}
