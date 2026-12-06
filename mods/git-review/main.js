import { View } from "gpui-kit";
import { props } from "herdr";
import { Diff } from "./parts/diff.js";
import { Review } from "./parts/review.js";

export default class GitReview extends View {
  init(_props, cx) {
    const options = props() ?? {};
    this.panel = options.part === "review" ? new Review() : new Diff();
    this.panel.init(options, cx);
  }

  render(cx) { return this.panel.render(cx); }
  close(cx) { this.panel.close?.(cx); }
}
