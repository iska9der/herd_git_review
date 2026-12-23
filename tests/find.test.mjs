import assert from "node:assert/strict";
import test from "node:test";
import { caretColumn, codePosition, FileSearch } from "../mods/git-review/lib/find.js";

test("The caret snaps to the nearest column and stays inside the line", () => {
  const row = { old: 4, new: 6, text: "  hit" };
  const click = x => codePosition(row, x, 7.25);
  assert.equal(click(-12).column, 0);
  assert.equal(click(10).column, 1);
  assert.deepEqual(click(11), { old: 4, new: 6, column: 2 });
  assert.equal(click(400).column, 5);
  assert.equal(codePosition({ new: 1, text: "" }, 100, 8).column, 0);
  assert.equal(codePosition({ kind: "@", text: "@@" }, 20, 8), null);
  assert.equal(codePosition(undefined, 20, 8), null);
  assert.equal(codePosition(row, 10, 0), null);
});

test("The caret follows the clicked version across context reloads and shorter lines", () => {
  const row = { old: 7, text: "hit hit" };
  const origin = codePosition(row, 32, 8);
  assert.equal(caretColumn({ ...row }, origin), 4);
  assert.equal(caretColumn({ new: 7, text: "hit hit" }, origin), null);
  assert.equal(caretColumn({ ...row, text: "ab" }, origin), 2);
  assert.equal(caretColumn(row, null), null);
  assert.equal(new FileSearch([row], "hit", null, origin).move().start, 4);
});

test("Unified finds literal text in both versions, advances within a line and wraps", () => {
  const removed = { kind: "-", text: "🔎 A.b a.b" };
  const added = { kind: "+", text: "axb a.b" };
  const search = new FileSearch([
    { kind: "@", text: "@@ -1 +1 @@ a.b" }, removed, added, { kind: "", text: "a.b" }
  ], "a.b");
  assert.equal(search.matches.length, 3);
  const first = search.move();
  assert.deepEqual(first, { row: removed, index: 1, start: 3, end: 6 });
  assert.deepEqual(search.move(), { row: removed, index: 1, start: 7, end: 10 });
  assert.deepEqual(search.move(), { row: added, index: 2, start: 4, end: 7 });
  assert.equal(search.move(), first);
  assert.equal(search.move(-1).row, added);
});

test("Split searches only the active version and keeps the display indices across gaps", () => {
  const left = { kind: "-", text: "old [x]" };
  const right = { kind: "+", text: "new [x]" };
  const context = { kind: " ", text: "[x]" };
  const extra = { kind: "+", text: "[x]" };
  const rows = [
    { hunk: { text: "[x]" } }, { left, right }, { left: null, right: extra }, { left: context, right: context }
  ];
  const before = new FileSearch(rows, "[x]", "left");
  const after = new FileSearch(rows, "[x]", "right");
  assert.deepEqual(before.matches.map(m => [m.index, m.row]), [[1, left], [3, context]]);
  assert.deepEqual(after.matches.map(m => [m.index, m.row]), [[1, right], [2, extra], [3, context]]);
  assert.equal(new FileSearch(rows, "new", "left").move(), undefined);
  assert.equal(new FileSearch(rows, "old", "right").move(), undefined);
  assert.equal(before.move().row, left);
  assert.equal(before.move().row, context);
  assert.equal(before.move().row, left);
});

test("A click between hits on the same line anchors either direction after full context loads", () => {
  const rows = [
    { kind: " ", old: 1, new: 1, text: "hit" },
    { kind: "-", old: 2, text: "hit hit" },
    { kind: "+", new: 2, text: "hit" }
  ];
  const from = column => new FileSearch(rows, "hit", null, { old: 2, column });
  const search = from(4);
  assert.equal(search.move(1).start, 4);
  assert.equal(search.move(-1).start, 0);
  assert.equal(from(4).move(-1).index, 1);
  assert.equal(from(7).move().index, 2);
  assert.equal(from(0).move(-1).index, 0);
  assert.equal(new FileSearch(rows, "hit").move(-1).index, 2);
});

test("Split uses the clicked version's line number, even when the other cell is empty", () => {
  const rows = [
    { left: { old: 4, text: "hit" }, right: { new: 5, text: "hit" } },
    { left: null, right: { new: 6, text: "hit hit" } },
    { left: { old: 5, text: "hit" }, right: { new: 7, text: "hit" } }
  ];
  const origin = { new: 6, column: 3 };
  assert.equal(new FileSearch(rows, "hit", "right", origin).move().start, 4);
  assert.equal(new FileSearch(rows, "hit", "left", origin).move().index, 2);
  assert.equal(new FileSearch(rows, "hit", "left", origin).move(-1).index, 0);
});

test("Empty and missing queries have no current match, and a single hit wraps to itself", () => {
  const rows = [{ kind: " ", text: "Привет" }];
  for (const query of ["", "absent"]) {
    const search = new FileSearch(rows, query);
    assert.equal(search.move(), undefined);
    assert.equal(search.current, undefined);
  }
  const search = new FileSearch(rows, "ПРИВЕТ");
  assert.equal(search.move().row, rows[0]);
  assert.equal(search.move(-1).row, rows[0]);
});
