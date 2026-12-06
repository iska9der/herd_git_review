import { div, svg } from "gpui-kit";
import { ICON } from "../lib/ui.js";

export const badgeColor = (status, th) => (status === "A" ? th.ansi2 : status === "M" || status === "R" ? th.ansi4 : th.ansi1);

export function badge(status, th) {
  const color = badgeColor(status, th);
  return div().size(16).flex_none().flex().items_center().justify_center().rounded(3).border_1().border_color(color + "66").bg(color + "14")
    .text_size(10).font_semibold().text_color(color).child(status);
}

export function checkbox(id, state, th, onClick) {
  // state: true, false or "some"
  return div().id(id).size(14).flex_none().flex().items_center().justify_center().rounded(3).cursor_pointer()
    .border_1().border_color(state ? th.solid : th.input).bg(state ? th.solid : th.background).text_color(th.solid_foreground)
    .on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); })
    .when(state === true, (el) => el.child(svg(`${ICON}/check.svg`).size(11)))
    .when(state === "some", (el) => el.child(div().w(7).h(2).rounded(1).bg(th.solid_foreground)));
}

