import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { text } from "./fixtures/herdr.mjs";

const hooks = registerHooks({
  resolve(name, context, next) {
    if (["gpui-kit", "gpui-base", "herdr"].includes(name)) {
      return { url: new URL("./fixtures/herdr.mjs", import.meta.url).href, shortCircuit: true };
    }
    return next(name, context);
  }
});
const { Diff } = await import("../mods/git-review/parts/diff.js");
const { unifiedRows, splitRows } = await import("../mods/git-review/lib/changes.js");
hooks.deregister();

for (const view of ["split", "unified"]) {
  test(`History renders an added file in ${view} without registering handlers in virtual rows`, () => {
    const rows = unifiedRows(["@@ -0,0 +1,2 @@", "+Release", "+Notes"]);
    const diff = Object.assign(new Diff(), {
      tab: "history", view, file: { status: "A" }, rows, split: splitRows(rows),
      minimap: { railWidth: 0 }, splitColumnWidth: 400, contentWidth: 200,
      showCaret: true, activeSide: "right", findOrigin: { new: 1, column: 2 }, cellWidth: 8
    });
    text.length = 0;
    diff.diffBody({ accent: "#abcdef" });
    assert.deepEqual(text, ["Release", "Notes"]);
  });
}

test("Dragging hides the caret and the next click restores it", () => {
  const diff = Object.assign(new Diff(), {
    view: "unified", rows: [{ new: 1, text: "hello" }], cellWidth: 8,
    scroll: { offset: () => ({ y: 0 }) }, unifiedX: { offset: () => ({ x: 0 }) }
  });
  const cx = { notify() {} };
  const position = { x: 130, y: 10 };
  const release = { position, local_position: position, bounds: { width: 400, height: 100 } };
  diff.trackCodeDrag({ pressed_button: "left", position: { x: 106, y: 10 } }, cx);
  diff.positionCaret(release, cx);
  assert.equal(diff.showCaret, false);
  diff.positionCaret(release, cx);
  assert.equal(diff.showCaret, true);
});
