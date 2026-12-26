import { div } from "gpui-kit";
import { icon } from "../lib/ui.js";
import { t } from "../lib/i18n.js";

export const badgeColor = (status, th) => (status === "A" || status === "U" ? th.ansi2 : status === "D" || status === "!" ? th.ansi1 : th.ansi4);

export function badge(status, th) {
  const color = badgeColor(status, th);
  return div().size(16).flex_none().flex().items_center().justify_center().rounded(3).border_1().border_color(color + "66").bg(color + "14")
    .text_size(10).font_semibold().text_color(color).child(status);
}

export function stageButton(id, staged, all, th, onClick) {
  const label = staged ? (all ? "unstageAll" : "unstage") : (all ? "stageAll" : "stage");
  return div().id(id).size(22).flex_none().flex().items_center().justify_center().rounded(4).cursor_pointer()
    .text_color(th.muted).hover(s => s.bg(th.selected).text_color(th.foreground)).tooltip(t(label))
    .on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); })
    .child(icon(staged ? "minus" : "plus", 16));
}

