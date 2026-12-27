import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { exec, focused, watchFolder, text, highlights, selectable, shared } from "./fixtures/herdr.mjs";

const hooks = registerHooks({
  resolve(name, context, next) {
    if (["gpui-kit", "gpui-base", "herdr"].includes(name)) {
      return { url: new URL("./fixtures/herdr.mjs", import.meta.url).href, shortCircuit: true };
    }
    return next(name, context);
  }
});
const { Diff } = await import("../mods/git-review/parts/diff.js");
const { default: GitReview } = await import("../mods/git-review/main.js");
const { childRepositories } = await import("../mods/git-review/lib/git.js");
const { DiffMinimap } = await import("../mods/git-review/parts/minimap.js");
const { unifiedRows, splitRows } = await import("../mods/git-review/lib/changes.js");
hooks.deregister();

test("Only direct Git roots appear, including ignored folders and .git files", async t => {
  const dir = await mkdtemp(join(tmpdir(), "git-review-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const run = (command, args, { cwd }) => {
    const { status, stdout, stderr } = spawnSync(command, args, { cwd, encoding: "utf8" });
    return { code: status, stdout, stderr };
  };
  const init = (...args) => {
    const result = run("git", ["init", "-q", ...args], { cwd: dir });
    assert.equal(result.code, 0, result.stderr);
  };
  init();
  const root = run("git", ["rev-parse", "--show-toplevel"], { cwd: dir }).stdout.trim();
  t.after(() => { exec.mock.resetCalls(); exec.mock.restore(); });
  exec.mock.mockImplementation(run);
  init("ordinary/deeper");
  await mkdir(join(dir, "invalid/.git"), { recursive: true });
  assert.deepEqual(await childRepositories(root), []);
  await writeFile(join(dir, ".gitignore"), "src/\n");
  init("src");
  init("--separate-git-dir=.git/catalog-data", "my catalog");
  assert.deepEqual(await childRepositories(root), [root + "/my catalog", root + "/src"]);
});

function scrollFixture(view, height = 100, offset = 0) {
  const jumps = [];
  const scroll = {
    viewport_size: () => ({ height }),
    content_size: () => ({ height: 800 }),
    offset: () => ({ y: offset }),
    scroll_to_item: (...args) => jumps.push(args)
  };
  const cx = { notify() {}, timer: { every() {} } };
  const minimap = new DiffMinimap("test", scroll, 20, cx);
  const diff = Object.assign(new Diff(), { view, scroll, minimap, full: true });
  return { diff, scroll, cx, jumps };
}

test("Only returning to this review refreshes it, once, after any write finishes", t => {
  let pane = "review";
  focused.mock.mockImplementation(() => ({ pane }));
  t.after(() => { focused.mock.resetCalls(); focused.mock.restore(); });
  const calls = [];
  const panel = { reload: (_cx, refresh) => calls.push(refresh) };
  const review = Object.assign(new GitReview(), { pane, panel });
  const cx = { spawn: fn => fn(cx) };
  const tick = () => review.checkFocus(cx);
  tick();
  pane = "terminal";
  tick();
  pane = "another-review";
  tick();
  pane = "review";
  panel.busy = true;
  tick();
  assert.deepEqual(calls, []);
  panel.busy = false;
  tick();
  tick();
  assert.deepEqual(calls, [true]);
  pane = "terminal";
  tick();
  pane = "review";
  tick();
  assert.deepEqual(calls, [true, true]);
});

function liveReview(t, on = null) {
  let pane = "review", pending;
  const calls = [];
  const panel = {
    tab: "changes", root: "C:/Project", on,
    reload: (_cx, refresh, changed) => calls.push({ refresh, changed })
  };
  const review = Object.assign(new GitReview(), { pane, panel });
  const cx = {
    spawn: fn => fn(cx),
    timer: { after(ms, fn) {
      const id = setTimeout(() => fn(cx), ms);
      return { cancel: () => clearTimeout(id) };
    } }
  };
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  focused.mock.mockImplementation(() => ({ pane }));
  watchFolder.mock.mockImplementation(root => {
    pending = { root, ...Promise.withResolvers() };
    const request = pending;
    request.promise.cancel = () => { request.cancelled = true; request.resolve([]); };
    return request.promise;
  });
  t.after(() => {
    review.watch?.close();
    for (const fn of [focused, watchFolder]) { fn.mock.resetCalls(); fn.mock.restore(); }
  });
  const tick = (ms = 0) => { t.mock.timers.tick(ms); review.checkFocus(cx); };
  tick();
  return { panel, calls, tick, pending: () => pending, focus: value => { pane = value; tick(); } };
}

test("Changes batches Windows paths, ignores Git lock noise and queues events during a reload", async t => {
  const { calls, tick, pending, panel } = liveReview(t);
  pending().resolve(["\\\\?\\C:\\Project\\.git\\index.lock"]);
  await Promise.resolve();
  tick(12000);
  assert.equal(calls.length, 0);
  pending().resolve(["\\\\?\\c:\\project\\src\\one.txt"]);
  await Promise.resolve();
  tick(800);
  pending().resolve(["C:/Project/two.txt"]);
  await Promise.resolve();
  tick(999);
  assert.equal(calls.length, 0);
  tick(1);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].changed("src/one.txt"));
  assert.ok(calls[0].changed("two.txt"));
  assert.equal(calls[0].changed("other.txt"), false);
  panel.reloadRequest = {};
  pending().resolve(["C:/Project/.git/index"]);
  await Promise.resolve();
  tick(1000);
  assert.equal(calls.length, 1);
  panel.reloadRequest = null;
  tick();
  assert.equal(calls.length, 2);
  assert.ok(calls[1].changed("other.txt"));
});

test("Only the visible working tree is watched, including a branch checked out elsewhere", async t => {
  const { calls, tick, pending, panel, focus } = liveReview(t);
  const initial = pending();
  initial.resolve(["C:/Project/one.txt"]);
  await Promise.resolve();
  const current = pending();
  focus("terminal");
  assert.ok(current.cancelled);
  tick(15000);
  assert.equal(calls.length, 0);
  focus("review");
  assert.equal(calls.length, 1);
  const resumed = pending();
  panel.selectedBranch = { ref: "refs/heads/other" };
  panel.changesRoot = "C:/Other";
  tick();
  assert.ok(resumed.cancelled);
  assert.equal(pending().root, "C:/Other");
  panel.tab = "history";
  tick();
  assert.ok(pending().cancelled);
  panel.tab = "changes";
  panel.comparison = { base: "a", tip: "b" };
  tick(15000);
  assert.equal(watchFolder.mock.calls.length, 4);
  assert.equal(calls.length, 1);
});

for (const on of [null, "remote"]) {
  test(`Changes polls every ten seconds for ${on ? "remote" : "unwatchable"} folders`, async t => {
    const { tick, calls, pending } = liveReview(t, on);
    if (on) assert.equal(watchFolder.mock.calls.length, 0);
    else {
      pending().reject(new Error("unsupported"));
      await Promise.resolve();
    }
    tick(9999);
    assert.equal(calls.length, 0);
    tick(1);
    assert.ok(calls[0].changed("sample.txt"));
    tick(9999);
    assert.equal(calls.length, 1);
    tick(1);
    assert.equal(calls.length, 2);
  });
}

test("Switching repositories keeps History open, isolates drafts and ignores late Git results", async t => {
  const { diff, cx } = scrollFixture("split");
  const input = text => ({ value: () => text, set_value: value => { text = value; } });
  Object.assign(diff, {
    root: "/project", reviewRoot: "/project", branch: "main", tab: "history",
    selectedBranch: { ref: "refs/heads/old" }, file: { path: "README.md" }, commit: { hash: "old" },
    drafts: new Map(), summary: input("root draft"), body: input("details")
  });
  const tasks = [];
  cx.spawn = fn => tasks.push(fn(cx));
  const pending = Promise.withResolvers();
  t.after(() => { exec.mock.resetCalls(); exec.mock.restore(); });
  exec.mock.mockImplementation(async (_command, args, { cwd }) => {
    if (args[0] === "rev-parse") return { code: 0, stdout: cwd + "/.git\n" + cwd };
    if (args[0] === "branch") return { code: 0, stdout: cwd === "/project" ? "main" : "dev" };
    if (cwd === "/project" && args.includes("refs/heads/old")) return pending.promise;
    return { code: 0, stdout: "" };
  });
  const old = diff.reload(cx);
  diff.setRepository("/project/src", cx);
  await Promise.all(tasks);
  pending.resolve({ code: 0, stdout: "old" });
  await old;
  assert.equal(diff.tab, "history");
  assert.equal(diff.branch, "dev");
  assert.equal(diff.selectedBranch, null);
  assert.equal(diff.commit, null);
  assert.equal(diff.file, null);
  assert.deepEqual(diff.commits, []);
  assert.equal(diff.summary.value(), "");
  assert.equal(diff.body.value(), "");
  assert.equal(diff.body.value(), "");
  assert.ok(exec.mock.calls.some(({ arguments: [, args, options] }) =>
    args[0] === "log" && args.includes("HEAD") && options.cwd === "/project/src"));
  diff.busy = true;
  diff.setRepository("/project", cx);
  assert.equal(diff.root, "/project/src");
  diff.busy = false;
  diff.setRepository("/project", cx);
  await Promise.all(tasks);
  assert.equal(diff.summary.value(), "root draft");
  assert.equal(diff.body.value(), "details");
});

for (const view of ["split", "unified"]) {
  test(`Refreshing ${view} updates the list and diff in place and keeps the caret on its context line`, async t => {
    const { diff, cx, jumps } = scrollFixture(view, 100, 240);
    Object.assign(diff, {
      root: "/repo", reviewRoot: "/repo", tab: "changes", fileSort: "path",
      offsetX: 16, splitColumnWidth: 100, activeSide: "right"
    });
    cx.spawn = fn => fn(cx);
    let status = " M sample.txt\0";
    let patch = "@@ -1,20 +1,20 @@\n-old\n+new\n" + " unchanged context line\n".repeat(19);
    t.after(() => { exec.mock.resetCalls(); exec.mock.restore(); });
    exec.mock.mockImplementation(async (_command, args) => {
      if (args.includes("status")) return { code: 0, stdout: status };
      if (args.includes("--no-color")) return { code: 0, stdout: patch };
      return { code: 0, stdout: "" };
    });
    await diff.reload(cx, true);
    jumps.length = 0;
    diff.showCaret = true;
    diff.findOrigin = { old: 14, new: 14, column: 3 };
    diff.offsetX = 16;
    const originalRows = diff.rows;
    status = " M another.txt\0 M sample.txt\0";
    exec.mock.resetCalls();
    await diff.reload(cx, true, path => path === "another.txt");
    assert.ok(!exec.mock.calls.some(({ arguments: [, args] }) => args.includes("--no-color")));
    assert.deepEqual(diff.files.map(f => f.path), ["another.txt", "sample.txt"]);
    assert.equal(diff.rows, originalRows);
    patch = patch.replace("+new", "+edited\n+extra");
    await diff.reload(cx, true, path => path === "sample.txt");
    assert.equal(diff.file.path, "sample.txt");
    assert.equal(diff.rows[2].text, "edited");
    assert.equal(diff.showCaret, true);
    assert.deepEqual(diff.findOrigin, { old: 14, new: 15, column: 3 });
    assert.equal(diff.offsetX, 16);
    assert.deepEqual(jumps, []);
    status = " M another.txt\0";
    await diff.reload(cx, true);
    assert.equal(diff.file.path, "another.txt");
    assert.equal(diff.findOrigin, null);
  });

  test(`Opening a file in ${view} reveals the first offscreen edit only once`, async t => {
    const { diff, cx, jumps } = scrollFixture(view);
    if (view === "unified") diff.commit = { hash: "abc" };
    const file = { path: "example.txt", status: "M" };
    const stdout = "@@ -1,40 +1,40 @@\n" + " same\n".repeat(12) + "-old\n+new\n" + " same\n".repeat(26) + "-last\n+end\n";
    t.after(() => exec.mock.resetCalls());
    t.after(() => exec.mock.restore());
    exec.mock.mockImplementation(async () => ({ code: 0, stdout }));
    await diff.openFile(file, cx);
    diff.minimap.updateViewport(cx);
    await diff.openFile(file, cx, "refresh");
    await diff.openFile(file, cx, "context");
    assert.deepEqual(jumps, [[13, "center"]]);
  });
}

test("A refresh keeps the unstaged side selected and follows a file into the index", async t => {
  const { diff, cx } = scrollFixture("split");
  Object.assign(diff, { root: "/repo", reviewRoot: "/repo", branch: "main", tab: "changes" });
  let status = "MM both.txt\0";
  t.after(() => { exec.mock.resetCalls(); exec.mock.restore(); });
  exec.mock.mockImplementation(async (_command, args) => {
    if (args.includes("status")) return { code: 0, stdout: status };
    if (args.includes("--no-color")) {
      const after = args.includes("--cached") ? "index" : "working";
      return { code: 0, stdout: "@@ -1 +1 @@\n-old\n+" + after + "\n" };
    }
    return { code: 0, stdout: "" };
  });
  await diff.reload(cx);
  assert.equal(diff.fileCount, 1);
  assert.equal(diff.file.staged, true);
  await diff.openFile(diff.files.find(f => !f.staged), cx);
  await diff.reload(cx, true, () => true);
  assert.equal(diff.file.staged, false);
  assert.equal(diff.rows.at(-1).text, "working");
  status = "M  both.txt\0";
  await diff.reload(cx, true, () => false);
  assert.equal(diff.file.staged, true);
  assert.equal(diff.rows.at(-1).text, "index");
});

test("An empty index needs explicit confirmation and a branch review stays read-only", async t => {
  const input = { value: () => "message", set_value() {} };
  const diff = Object.assign(new Diff(), {
    root: "/repo", reviewRoot: "/repo", changesRoot: "/repo", tab: "changes", stagedCount: 0,
    summary: input, body: input, files: [{ path: "new", staged: false }], reload() {}
  });
  const tasks = [];
  const cx = { notify() {}, spawn: fn => tasks.push(fn(cx)) };
  const commands = [];
  t.after(() => { exec.mock.resetCalls(); exec.mock.restore(); });
  exec.mock.mockImplementation(async (_cmd, args) => {
    commands.push(args[1]);
    return { code: 0 };
  });
  diff.doCommit(cx);
  diff.doCommit(cx);
  assert.equal(diff.confirmAll, true);
  assert.deepEqual(commands, []);
  diff.doCommit(cx, true);
  await Promise.all(tasks);
  assert.deepEqual(commands, ["add", "commit"]);
  diff.stagedCount = 1;
  diff.doCommit(cx);
  await Promise.all(tasks);
  assert.deepEqual(commands, ["add", "commit", "commit"]);
  diff.selectedBranch = { ref: "refs/heads/another" };
  diff.changeStage(cx, true);
  diff.changeStage(cx, false);
  diff.doCommit(cx);
  assert.equal(tasks.length, 2);
});

test("A visible first change stays in place even when later changes are offscreen", () => {
  const { diff, jumps } = scrollFixture("split", 100, 20);
  const rows = unifiedRows(["@@ -1 +1 @@", " a", " b", " c", " d", "+visible", " e", "-later"]);
  diff.minimap.setRows(splitRows(rows), { revealFirst: true });
  diff.minimap.setRows([{ kind: " " }], { revealFirst: true });
  assert.deepEqual(jumps, []);
});

test("The first layout reveals a pending change unless a different file replaces it", () => {
  const { diff, cx, scroll, jumps } = scrollFixture("unified", 0);
  const rows = unifiedRows([...Array(20).fill(" same"), "+added"]);
  diff.minimap.setRows(rows, { revealFirst: true });
  assert.deepEqual(jumps, []);
  scroll.viewport_size = () => ({ height: 100 });
  diff.minimap.updateViewport(cx);
  assert.deepEqual(jumps, [[20, "center"]]);
  scroll.viewport_size = () => ({ height: 0 });
  diff.minimap.setRows(rows, { revealFirst: true });
  diff.showFile(null);
  scroll.viewport_size = () => ({ height: 100 });
  diff.minimap.updateViewport(cx);
  assert.equal(jumps.length, 1);
});

test("Diff rows expand tabs to four-column stops without changing spaces or long lines", () => {
  const longLine = " ".repeat(128) + "x".repeat(4096);
  const rows = unifiedRows(["@@ -1,2 +1,2 @@", " " + longLine, "-\ta\t\tb", "+abcd\txy\tz"]);
  const split = splitRows(rows);
  assert.equal(split[1].left.text, longLine);
  assert.equal(split[1].right.text, longLine);
  assert.equal(split[2].left.text, "    a       b");
  assert.equal(split[2].right.text, "abcd    xy  z");
});

test("Changing file order keeps the selected side of a partially staged file and the commit", () => {
  const file = { path: "z.js", staged: false }, staged = { path: file.path, staged: true }, other = { path: "src/a.js" };
  const commit = { hash: "abc" };
  const diff = Object.assign(new Diff(), {
    file, commit, fileSort: "path", sortMenuOpen: true,
    files: [staged, file, other], commitFiles: [file, other]
  });
  diff.setFileSort("name", { notify() {} });
  assert.equal(shared("git-review.fileSort"), "name");
  assert.equal(diff.sortMenuOpen, false);
  assert.deepEqual(diff.files, [other, staged, file]);
  assert.deepEqual(diff.commitFiles, [other, file]);
  assert.equal(diff.file, file);
  assert.equal(diff.commit, commit);
});

for (const view of ["split", "unified"]) {
  test(`History renders an added file in ${view} without registering handlers in virtual rows`, () => {
    const rows = unifiedRows(["@@ -0,0 +1,2 @@", "+Release", "+Notes"]);
    const diff = Object.assign(new Diff(), {
      tab: "history", view, file: { status: "A" }, rows, split: splitRows(rows),
      minimap: { railWidth: 0 }, splitColumnWidth: 400, contentWidth: 200,
      showCaret: true, activeSide: "right", findOrigin: { new: 1, column: 2 }, cellWidth: 8
    });
    text.length = 0;
    selectable.length = 0;
    diff.diffBody({ accent: "#abcdef" });
    assert.deepEqual(text, ["Release", "Notes"]);
    assert.equal(selectable.length, view === "split" ? 0 : 2);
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

function splitFixture() {
  const rows = unifiedRows(["@@ -1,5 +1,4 @@", " shared", "-old", "-leftOnly", "+new", " ", " end"])
    .map((row, idx) => ({ ...row, idx }));
  const diff = Object.assign(new Diff(), {
    tab: "history", view: "split", file: { status: "M" }, rows, split: splitRows(rows),
    minimap: { railWidth: 0 }, splitColumnWidth: 300, contentWidth: 200, offsetX: 0,
    selectionColor: "#123456", cellWidth: 8, scroll: { offset: () => ({ y: 20 }) },
    handle: { focus() {}, is_focused: () => true }
  });
  const clipboard = [];
  const cx = { notify() {}, write_to_clipboard: value => clipboard.push(value) };
  const event = (side, line, column, click_count = 1) => {
    const position = { x: (side === "left" ? 0 : 313) + 44 + column * 8, y: line * 20 + 10 };
    return { position, local_position: position, bounds: { width: 625, height: 200 }, pressed_button: "left", click_count };
  };
  return { diff, cx, clipboard, event };
}

for (const view of ["unified", "split"]) {
  test(`${view} uses source columns for selection, caret and search across soft wraps`, () => {
    const { diff, cx, jumps } = scrollFixture(view);
    const split = view === "split";
    const width = split ? 201 : 162; // Five code columns at eight pixels each.
    Object.assign(diff, {
      wrap: true, rows: [], split: [], offsetX: 0, activeSide: "right",
      file: { status: "M" }, handle: { focus() {}, is_focused: () => true }
    });
    diff.measureViewport(width, 8, cx);
    diff.setDiff({ lines: ["-old", "+abcdefghijkl", " next"] }, "open");
    const first = split ? 0 : 1;
    const event = (line, column) => {
      const position = { x: (split ? 101 + 44 : 106) + column * 8, y: (first + line) * 20 + 10 };
      return { position, local_position: position, bounds: { width, height: 100 }, pressed_button: "left" };
    };
    diff.startSelection(event(0, 3), cx);
    diff.positionCaret(event(2, 1), cx);
    const clipboard = [];
    diff.copySelection({ write_to_clipboard: value => clipboard.push(value) });
    assert.deepEqual(clipboard, ["defghijk"]);
    diff.startSelection(event(1, 1), cx);
    diff.positionCaret(event(1, 1), cx);
    assert.equal(diff.findOrigin.column, 6);
    diff.findOpen = true;
    diff.findInput = { value: () => "ijkl" };
    diff.find(cx, 1);
    assert.deepEqual(jumps.at(-1), [first + 1, "center"]);
    highlights.length = 0;
    diff.diffBody({ accent: "#abcdef", ansi3: "#ffaa11" });
    assert.deepEqual(highlights.map(h => h.slice(1, 3)), [[3, 5], [0, 2]]);
    diff.setWrap(false, cx);
    assert.equal(shared("git-review.wrap"), false);
    assert.equal(diff.screenRows, diff.displayRows);
    assert.deepEqual(jumps.at(-1), [first, "center"]);
    diff.setWrap(true, cx);
    assert.equal(diff.minimap.rowCount, first + 4);
    diff.measureViewport(500, 8, cx);
    assert.equal(diff.minimap.rowCount, first + 2);
  });
}

for (const side of ["left", "right"]) {
  test(`Split highlights and copies only the ${side} column across shared and changed rows`, () => {
    const { diff, cx, clipboard, event } = splitFixture();
    const start = event(side, 0, 2), end = event(side, 4, 2);
    const reverse = side === "right";
    diff.startSelection(reverse ? end : start, cx);
    diff.trackCodeDrag(reverse ? start : end, cx);
    diff.positionCaret(reverse ? start : end, cx);
    highlights.length = 0;
    diff.diffBody({ accent: "#abcdef" });
    const indices = reverse ? [1, 4, 5, 6] : [1, 2, 3, 5, 6];
    assert.deepEqual(highlights.map(h => h[0]), indices.map(i => `diff-code-${side}-${i}`));
    assert.equal(diff.copySelection(cx), true);
    assert.deepEqual(clipboard, [reverse ? "ared\nnew\n\nen" : "ared\nold\nleftOnly\n\nen"]);
    diff.handle.is_focused = () => false;
    assert.equal(diff.copySelection(cx), false);
  });
}

test("Crossing the divider keeps the starting column, then a new click clears selection", () => {
  const { diff, cx, clipboard, event } = splitFixture();
  diff.startSelection(event("left", 0, 2), cx);
  diff.positionCaret(event("right", 1, 1), cx);
  assert.equal(diff.activeSide, "left");
  diff.copySelection(cx);
  const click = event("right", 0, 3);
  diff.startSelection(click, cx);
  diff.positionCaret(click, cx);
  assert.equal(diff.activeSide, "right");
  assert.equal(diff.copySelection(cx), false);
  assert.equal(diff.showCaret, true);
  assert.deepEqual(clipboard, ["ared\nold"]);
});

test("A double click selects a word on the right, and switching files clears it", () => {
  const { diff, cx, clipboard, event } = splitFixture();
  const click = event("right", 1, 1, 2);
  diff.startSelection(click, cx);
  diff.positionCaret(click, cx);
  diff.copySelection(cx);
  assert.deepEqual(clipboard, ["new"]);
  diff.minimap.setRows = () => {};
  diff.showFile({ path: "other" });
  assert.equal(diff.copySelection(cx), false);
});

test("Split copies literal code across hunks with horizontal scrolling", () => {
  const { diff, cx, clipboard, event } = splitFixture();
  diff.split = splitRows(unifiedRows(["@@ -1 +1 @@", "   <Project>", "@@ -8 +8 @@", "   </Project>"]));
  diff.offsetX = 16;
  diff.startSelection(event("left", 0, 0), cx);
  diff.positionCaret(event("left", 2, 10), cx);
  diff.copySelection(cx);
  assert.deepEqual(clipboard, ["<Project>\n  </Project>"]);
});
