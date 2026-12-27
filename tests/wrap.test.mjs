import assert from "node:assert/strict";
import test from "node:test";
import { columnAt, textCells, WrapLayout } from "../mods/git-review/lib/wrap.js";

test("Split wraps each cell independently and starts the next pair below the taller cell", () => {
  const shared = { kind: " ", text: "" };
  const layout = new WrapLayout([
    { hunk: { text: "@@ -1 +1 @@" } },
    { left: { text: "abc def ghi" }, right: { text: "xyz" } },
    { left: null, right: { text: "0123456789" } },
    { left: shared, right: shared }
  ], true, 5, 15);
  assert.deepEqual(layout.rows.map(row => [row.left?.text, row.right?.text]), [
    [undefined, undefined], ["abc ", "xyz"], ["def ", undefined], ["ghi", undefined],
    [undefined, "01234"], [undefined, "56789"], ["", ""]
  ]);
  assert.deepEqual(layout.indices, [0, 1, 1, 1, 2, 2, 3]);
  assert.equal(layout.screenIndex(1, "left", 4), 2);
  assert.equal(layout.screenIndex(1, "right", 3), 1);
  assert.equal(layout.screenIndex(2, "right", 9), 5);
});

test("Screen columns respect wide glyphs and retain source offsets and whitespace", () => {
  const row = { kind: "+", text: "  你好😀e\u0301x  " };
  const layout = new WrapLayout([row], false, 4, 10);
  const parts = layout.rows.map(part => part.text);
  assert.equal(parts.join(""), row.text);
  assert.ok(parts.every(part => textCells(part) <= 4));
  assert.ok(parts.some(part => part.includes("e\u0301")));
  assert.ok(parts.some(part => part.includes("😀")));
  assert.equal(columnAt("好😀e\u0301x", 5), 5);
  assert.equal(columnAt("好😀e\u0301x", 2), 1);
});
