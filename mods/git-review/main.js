import { View } from "gpui-kit";
import { props } from "herdr";
import { Diff } from "./parts/diff.js";

export default class GitReview extends View {
  init(_props, cx) {
    this.panel = new Diff();
    this.panel.init(props() ?? {}, cx);
  }

  render(cx) { return this.panel.render(cx); }
  close(cx) { this.panel.close(cx); }
}
