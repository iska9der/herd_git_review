import { mock } from "node:test";
import { readFile } from "node:fs/promises";

export let InputState, Input, TextareaState, Textarea, Popover, Checkbox, ScrollHandle, VirtualListScrollHandle, set_theme;
export let image, svg, theme, appHome, spaces, panes;
export const readTextFile = path => readFile(path, "utf8");
export class View {}
export let checking, nextCommand, props, closeOverlay, notify, run;
export const focused = mock.fn();
export const watchFolder = mock.fn();
export const exec = mock.fn();
const preferences = new Map();
export const shared = key => preferences.get(key);
export const setShared = (key, value) => preferences.set(key, value);
export const settings = () => ({ zoom: 1 });
export const window = () => ({ active: true });

// Simulate the layout rule that "herdr-app check" skips for deferred rows.
let renderingRows = false;
export function div(id) {
  const element = new Proxy({}, {
    get: (_, method) => (...args) => {
      if (renderingRows && method.startsWith("on_")) throw new Error(`${method} in virtual row`);
      if (method === "highlight_range") highlights.push([id, ...args]);
      if (method === "selectable" && args[0]) selectable.push(id);
      if (method === "when" && args[0]) args[1](element);
      return element;
    }
  });
  return element;
}
export const h_flex = div, v_flex = div;
export const Scrollbar = { horizontal: div, vertical: div };
export const text = [], highlights = [], selectable = [];
export const TextView = { markdown(id, source) { text.push(source); return div(id); } };

export function v_virtual_list(_id, count, _height, _key, render) {
  renderingRows = true;
  try { render({ start: 0, end: count }); }
  finally { renderingRows = false; }
  return div();
}
