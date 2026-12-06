// The diff dialog (Cmd/Ctrl+G or the panel's expand button), like 2code's:
// Changes (checkboxes, discard, commit, push) and History (commits → files),
// a unified or split diff, image before/after, and review comments: select
// lines, comment, collect them, copy them for an agent.
import { div, image } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, TextareaState, Textarea, Scrollbar, TextView, VirtualListScrollHandle, v_virtual_list, set_theme } from "gpui-base";
import { props, theme, settings, shared, setShared, appHome, openOverlay, closeOverlay } from "herdr";
import { t } from "../lib/i18n.js";
import { git, here } from "../lib/git.js";
import { readChanges, fileDiff, commitFileDiff, unifiedRows, splitRows, commit, discard, ahead, push, history, commitFiles, isImage, imageVersions, imageSize, fit } from "../lib/changes.js";
import { icon } from "../lib/ui.js";
import { badge, checkbox } from "./changes.js";

const ROW = 20;
const MAP_HEIGHT = 144;

function changeMap(rows, split) {
  const marks = new Map();
  rows.forEach((row, i) => {
    const removed = split ? row.left?.kind === "-" : row.kind === "-";
    const added = split ? row.right?.kind === "+" : row.kind === "+";
    if (!added && !removed) return;
    const y = Math.floor(i * MAP_HEIGHT / rows.length);
    const mark = marks.get(y) ?? { y, row: i };
    mark.added ||= added;
    mark.removed ||= removed;
    marks.set(y, mark);
  });
  return [...marks.values()];
}

function codeText(row, side) {
  // Markdown character references preserve spaces as literal text, including
  // leading indentation, without turning code into Markdown or HTML markup.
  const literal = row.text.replace(/[^\p{L}\p{N}]/gu, ch => "&#" + ch.codePointAt(0) + ";");
  const id = "diff-code-" + side + "-" + row.idx;
  return TextView.markdown(id, literal).raw_html(false).scrollable(false).selectable(true).cursor_text();
}

function setSelectionColor(base, selection) {
  set_theme({ appearance: base.appearance, tokens: {
    colors: { ...base.colors, selection }, spacing: base.spacing, radius: base.radius
  } });
}

export function reviewList(root) {
  const all = shared("2code.review");
  return (all && typeof all === "object" && Array.isArray(all[root])) ? all[root] : [];
}
export function setReviewList(root, list) {
  const all = { ...(shared("2code.review") ?? {}) };
  if (list.length) all[root] = list; else delete all[root];
  setShared("2code.review", all);
}

export class Diff {
  init(p, cx) {
    this.scroll = VirtualListScrollHandle.new();
    this.mapWindow = { top: 0, height: 0 };
    const base = cx.theme();
    this.originalSelection = base.colors.selection;
    this.selectionColor = theme().accent.slice(0, 7) + "88";
    setSelectionColor(base, this.selectionColor);
    cx.timer.every(100, cx => {
      if (!this.maps?.[this.view]?.length) return;
      const content = this.scroll.content_size().height, viewport = this.scroll.viewport_size().height;
      if (!content || !viewport) return;
      const height = Math.min(MAP_HEIGHT, Math.max(4, Math.round(MAP_HEIGHT * viewport / content)));
      const top = Math.round((MAP_HEIGHT - height) * Math.min(1, this.scroll.offset().y / Math.max(1, content - viewport)));
      if (this.mapWindow.top === top && this.mapWindow.height === height) return;
      this.mapWindow = { top, height }; cx.notify();
    });
    this.splitWidth = 0;
    this.offsetX = 0;
    const { cwd, on } = here();
    this.cwd = cwd; this.on = on;
    this.tab = p.tab === "history" ? "history" : "changes";
    this.view = localStorage.getItem("view") === "split" ? "split" : "unified";
    this.full = localStorage.getItem("context") === "full";
    this.files = []; this.excluded = new Set(); this.commits = []; this.commit = null; this.commitFiles = [];
    this.file = null; this.rows = []; this.split = []; this.note = null; this.images = null; this.sel = null;
    this.ahead = { count: 0, upstream: null };
    this.summary = InputState.new({ placeholder: t("summaryPlaceholder") });
    this.summary.on("change", (_e, cx) => cx.notify());
    this.summary.on("submit", (_e, cx) => this.doCommit(cx));
    this.body = TextareaState.new({ placeholder: t("descriptionPlaceholder"), rows: 3 });
    this.comment = InputState.new({ placeholder: t("commentPlaceholder") });
    this.comment.on("submit", (_e, cx) => this.addComment(cx));
    // Shift-click extends a selection; virtual list clicks carry no modifiers,
    // so the dialog keeps the keyboard and follows Shift itself.
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.shift = false;
    cx.spawn(async (cx) => {
      const top = await git(cwd, ["rev-parse", "--show-toplevel"], on);
      if (!top.ok) { this.error = t("notGit"); cx.notify(); return; }
      this.root = top.out;
      this.branch = (await git(this.root, ["branch", "--show-current"], on)).out || "HEAD";
      await this.reload(cx);
    });
  }

  async reload(cx) {
    try {
      const { files, hasHead } = await readChanges(this.root, this.on);
      this.files = files; this.hasHead = hasHead;
      for (const path of [...this.excluded]) if (!files.some((f) => f.path === path)) this.excluded.delete(path);
      this.ahead = await ahead(this.root, this.on);
      if (this.tab === "history" && !this.commits.length) this.commits = await history(this.root, this.on);
      if (this.tab === "history" && !this.commit && this.commits.length) this.pickCommit(this.commits[0], cx);
      if (this.tab === "changes" && this.file && !this.commit && !files.some((f) => f.path === this.file.path)) this.showFile(null);
      if (this.tab === "changes" && !this.file && files.length) await this.openFile(files[0], cx);
    } catch (e) { this.error = String(e?.message ?? e); }
    cx.notify();
  }

  showFile(f) {
    this.maps = null;
    this.contentWidth = 0;
    this.offsetX = 0;
    this.loadToken = {};
    this.file = f; this.rows = []; this.split = []; this.note = null; this.images = null; this.sel = null;
  }

  async openFile(f, cx) {
    this.showFile(f);
    const token = this.loadToken;
    cx.notify();
    if (!f) return;
    try {
      if (isImage(f.path) && !this.on) {
        const cacheRel = "mods/git-review/.cache/diff", cacheDir = `${appHome()}/${cacheRel}`;
        const images = this.commit
          ? await imageVersions(this.root, cacheDir, cacheRel, f, `${this.commit.hash}^`, this.commit.hash)
          : await imageVersions(this.root, cacheDir, cacheRel, f, "HEAD");
        for (const k of ["before", "after"]) if (images[k]) images[k] = { rel: images[k], ...fit(await imageSize(images[k]), 360, 220) };
        if (this.loadToken !== token) return;
        this.images = images;
      }
      const d = this.commit ? await commitFileDiff(this.root, this.on, this.commit.hash, f, this.full) : await fileDiff(this.root, this.on, f, this.hasHead, this.full);
      if (this.loadToken !== token) return;
      if (d.lines) {
        this.rows = unifiedRows(d.lines).map((r, idx) => ({ ...r, idx }));
        this.split = splitRows(this.rows);
        this.contentWidth = this.rows.reduce((width, row) => Math.max(width, row.text.length * 8 + 8), 0);
        this.maps = this.full ? { unified: changeMap(this.rows, false), split: changeMap(this.split, true) } : null;
      } else this.note = t(d.note === "binary" ? "binaryChanged" : d.note === "unreadable" ? "fileUnreadable" : "noTextDiff");
    } catch (e) { if (this.loadToken === token) this.note = `${t("diffUnreadable")}: ${e?.message ?? e}`; }
    cx.notify();
  }

  setTab(tab, cx) {
    if (this.tab === tab) return;
    this.tab = tab; this.commit = null; this.commitFiles = []; this.showFile(null);
    cx.spawn(async (cx) => { await this.reload(cx); });
    cx.notify();
  }

  pickCommit(c, cx) {
    if (this.commit === c) return;
    this.commit = c; this.commitFiles = []; this.showFile(null);
    this.loadingFiles = true;
    this.error = null;
    const request = this.commitRequest = {};
    cx.spawn(async (cx) => {
      try {
        const files = await commitFiles(this.root, this.on, c.hash);
        if (this.commitRequest !== request || this.commit !== c) return;
        this.commitFiles = files;
        this.loadingFiles = false;
        if (files.length) await this.openFile(files[0], cx);
      } catch (e) {
        if (this.commitRequest !== request || this.commit !== c) return;
        this.loadingFiles = false; this.error = String(e?.message ?? e);
      }
      cx.notify();
    });
    cx.notify();
  }

  setView(view) {
    this.view = view; localStorage.setItem("view", view); this.sel = null;
  }

  setContext(full, cx) {
    if (this.full === full) return;
    this.full = full;
    localStorage.setItem("context", full ? "full" : "changes");
    const file = this.file;
    if (file) cx.spawn(cx => this.openFile(file, cx));
    cx.notify();
  }

  // Git changes from the dialog, then a reload; errors show in the footer.
  act(cx, work, failKey) {
    if (this.busy || !this.root) return;
    this.busy = true; this.error = null;
    cx.spawn(async (cx) => {
      try { await work(); }
      catch (e) { this.error = t(failKey, { error: String(e?.message ?? e) }); }
      finally { this.busy = false; await this.reload(cx); }
    });
    cx.notify();
  }

  doCommit(cx) {
    const summary = this.summary.value().trim(), picked = this.files.filter((f) => !this.excluded.has(f.path));
    if (!summary || !picked.length) return;
    const body = this.body.value().trim(), all = picked.length === this.files.length;
    this.act(cx, async () => {
      await commit(this.root, this.on, picked.flatMap((f) => (f.from ? [f.from, f.path] : [f.path])), all, summary, body);
      this.summary.set_value(""); this.body.set_value(""); this.excluded = new Set(); this.showFile(null);
    }, "commitFailed");
  }

  doDiscard(f, cx) {
    if (this.confirm !== f.path) { this.confirm = f.path; cx.notify(); return; }
    this.confirm = null;
    this.act(cx, async () => { await discard(this.root, this.on, f, this.hasHead); if (this.file?.path === f.path) this.showFile(null); }, "discardFailed");
  }

  doPush(cx) {
    this.act(cx, () => push(this.root, this.on, this.ahead.upstream), "pushFailed");
  }

  // Line selection: click a line, shift-click to extend.
  selectKey(key, cx) {
    const [kind, n] = key.split(":"), i = Number(n);
    const row = kind === "u" ? this.rows[i] : (this.split[i]?.right ?? this.split[i]?.left);
    if (row) this.select(row, cx);
  }

  select(row, cx) {
    if (!row || row.kind === "@" || row.kind === "") return;
    // Click a line, then another to make it a range (or shift-click); a third
    // click starts over.
    const single = this.sel && this.sel.a === this.sel.b;
    this.sel = this.sel && (this.shift || (single && row.idx !== this.sel.a)) ? { a: this.sel.a, b: row.idx } : { a: row.idx, b: row.idx };
    cx.notify();
    cx.spawn(async () => { this.comment.focus(); });
  }

  selected() {
    if (!this.sel) return [];
    const lo = Math.min(this.sel.a, this.sel.b), hi = Math.max(this.sel.a, this.sel.b);
    return this.rows.slice(lo, hi + 1).filter((r) => r.kind !== "@" && r.kind !== "");
  }

  rangeLabel(rows) {
    const nums = rows.map((r) => r.new ?? r.old).filter((n) => n !== undefined);
    if (!nums.length) return "";
    const a = Math.min(...nums), b = Math.max(...nums);
    return a === b ? `${a}` : `${a}-${b}`;
  }

  addComment(cx) {
    const text = this.comment.value().trim(), rows = this.selected();
    if (!text || !rows.length || !this.file) return;
    const list = reviewList(this.root);
    setReviewList(this.root, [...list, { file: this.file.path, range: this.rangeLabel(rows), code: rows.map((r) => `${r.kind === " " ? " " : r.kind}${r.text}`).join("\n"), body: text }]);
    this.comment.set_value(""); this.sel = null;
    cx.notify();
  }

  // ---- drawing ----

  lineRow(r, th, selected) {
    if (r.kind === "@" || r.kind === "") return div().w_full().px(10).h(ROW).flex_none().truncate().bg(th.raised).text_color(th.dim).child(r.text);
    return h_flex().w_full().h(ROW).flex_none().gap(8).cursor_text()
      .when(r.kind === "+", (e) => e.bg(th.ansi2 + "18")).when(r.kind === "-", (e) => e.bg(th.ansi1 + "18"))
      .when(selected, (e) => e.bg(th.selection))
      .child(div().w(36).flex_none().text_right().text_color(th.dim).child(r.old === undefined ? "" : String(r.old)))
      .child(div().w(36).flex_none().text_right().text_color(th.dim).child(r.new === undefined ? "" : String(r.new)))
      .child(div().w(10).flex_none().text_color(th.dim).child(r.kind === " " ? "" : r.kind))
      .child(div().flex_1().min_w(0).whitespace_nowrap().child(codeText(r, "unified")));
  }

  splitCell(r, side, th, selected) {
    if (!r) return div().flex_1().min_w(0).h_full().bg(th.raised + "80");
    const num = side === "left" ? r.old : r.new;
    const mark = side === "left" ? r.kind === "-" : r.kind === "+";
    return h_flex().flex_1().min_w(0).h_full().gap(8).overflow_hidden().cursor_text()
      .when(mark, (e) => e.bg((side === "left" ? th.ansi1 : th.ansi2) + "18"))
      .when(selected, (e) => e.bg(th.selection))
      .child(div().w(36).flex_none().text_right().text_color(th.dim).child(num === undefined ? "" : String(num)))
      .child(div().relative().flex_1().min_w(0).h_full().overflow_hidden()
        .child(div().absolute().left(-this.offsetX).top(0).w(this.contentWidth).whitespace_nowrap().child(codeText(r, side))));
  }

  maxOffset() {
    return Math.max(0, this.contentWidth - (this.splitWidth - 1) / 2 + 44);
  }

  panSplit(x, cx) {
    const next = Math.max(0, Math.min(this.maxOffset(), x));
    if (this.offsetX !== next) { this.offsetX = next; cx.notify(); }
  }

  splitBar(th) {
    const width = Math.max(1, this.splitWidth);
    const max = this.maxOffset();
    const thumb = Math.min(width, Math.max(18, width * width / (width + 2 * max)));
    const travel = width - thumb;
    const left = max ? this.offsetX / max * travel : 0;
    const move = (e, cx) => {
      if (travel && e.local_position) this.panSplit((e.local_position.x / settings().zoom - this.grip) * max / travel, cx);
    };
    return div().id("split-horizontal").relative().size_full()
      .when(max > 0, el => el.bg(th.background)
        .child(div().absolute().top(2).left(left).w(thumb).h(6).rounded(3).bg(th.muted))
        .on_mouse_down("left", (e, cx) => {
          const x = e.local_position.x / settings().zoom;
          this.grip = x >= left && x <= left + thumb ? x - left : thumb / 2;
          move(e, cx);
        }).on_window_mouse_move((e, cx) => {
          if (e.pressed_button !== "left") this.grip = null;
          if (this.grip != null) move(e, cx);
        }).on_window_mouse_up("left", () => { this.grip = null; }));
  }

  close(cx) {
    const base = cx.theme();
    if (base.colors.selection.toLowerCase() === this.selectionColor.toLowerCase()) {
      setSelectionColor(base, this.originalSelection);
    }
  }

  minimap(th, marks) {
    return div().id("diff-minimap").absolute().top(3).right(1).w(25).h(MAP_HEIGHT)
      .rounded(3).bg(th.raised).cursor_pointer().tooltip("Jump to a change")
      .child(div().absolute().left(0).right(0).top(this.mapWindow.top).h(this.mapWindow.height)
        .rounded(2).bg(th.accent.slice(0, 7) + "35").border_1().border_color(th.accent))
      .children(marks.flatMap(mark => {
        const bars = [];
        if (mark.removed) bars.push(div().absolute().top(mark.y).left(2).w(10).h(2).bg(th.ansi1));
        if (mark.added) bars.push(div().absolute().top(mark.y).right(2).w(10).h(2).bg(th.ansi2));
        return bars;
      }))
      .on_mouse_down("left", (e, cx) => {
        const y = e.local_position.y / settings().zoom;
        const near = marks.reduce((a, b) => Math.abs(a.y - y) <= Math.abs(b.y - y) ? a : b);
        this.scroll.scroll_to_item(near.row, "center"); cx.notify();
      });
  }

  diffBody(th) {
    if (!this.file) return div().p(16).text_color(th.dim).child(this.tab === "history" && !this.commit ? t("pickCommit") : t("selectFile"));
    const lo = this.sel ? Math.min(this.sel.a, this.sel.b) : -1, hi = this.sel ? Math.max(this.sel.a, this.sel.b) : -2;
    const inSel = (r) => r && r.idx >= lo && r.idx <= hi;
    const font = settings().font_family ?? "JetBrains Mono";
    const marks = this.maps?.[this.view];
    const rail = marks?.length ? 28 : 0;
    return v_flex().flex_1().min_h(0)
      .when(Boolean(this.images), (el) => el.child(h_flex().p(12).gap(12).items_start().border_b(1).border_color(th.border)
        .children([["before", t("before")], ["after", t("after")]].map(([k, label]) => v_flex().flex_1().min_w(0).gap(6)
          .child(div().text_size(11).text_color(th.dim).child(label))
          .child(this.images[k] ? image(this.images[k].rel).w(this.images[k].w).h(this.images[k].h).flex_none() : div().h(60).text_color(th.dim).child("—"))))))
      .when(Boolean(this.note) && !this.images, (el) => el.child(div().p(16).text_color(th.dim).child(this.note)))
      .when(!this.note, (el) => el.child(div().flex_1().min_h(0).relative().font_family(font).text_size(12)
        .child(this.view === "split"
          ? div().id("split-viewport").absolute().inset_0().right(rail + 12).bottom(10).overflow_hidden()
            .on_size_change((s, cx) => {
              const width = s.width / settings().zoom;
              if (this.splitWidth !== width) { this.splitWidth = width; this.offsetX = Math.min(this.offsetX, this.maxOffset()); cx.notify(); }
            }).on_scroll_wheel((e, cx) => {
              if (Math.abs(e.delta.x) > Math.abs(e.delta.y)) this.panSplit(this.offsetX - e.delta.x, cx);
            })
            .child(v_virtual_list("diff-split", this.split.length, ROW, (i) => `s:${i}`, (range) => this.split.slice(range.start, range.end).map((x) =>
            x.hunk ? div().w_full().px(10).h(ROW).flex_none().truncate().bg(th.raised).text_color(th.dim).child(x.hunk.text)
              : h_flex().w_full().h(ROW).flex_none().child(this.splitCell(x.left, "left", th, inSel(x.left))).child(div().w(1).flex_none().h_full().bg(th.border)).child(this.splitCell(x.right, "right", th, inSel(x.right))))).track_scroll(this.scroll).absolute().inset_0())
          // Nested flex leaves size_full() with no height here; pin to the box instead.
          : div().id("diff-x").absolute().inset_0().right(rail).bottom(10).overflow_x_scroll().child(div().w_full().min_w(Math.max(400, this.contentWidth + 120)).h_full()
            .child(v_virtual_list("diff-unified", this.rows.length, ROW, (i) => `u:${i}`, (range) => this.rows.slice(range.start, range.end).map((r) => this.lineRow(r, th, inSel(r)))).track_scroll(this.scroll).size_full())))
        .child(div().absolute().left(0).right(rail + 12).bottom(0).h(10).child(this.view === "split" ? this.splitBar(th) :
          Scrollbar.horizontal("diff-x").mode("always").viewport_from_layout().size_full()))
        .child(Scrollbar.vertical(this.view === "split" ? "diff-split" : "diff-unified").mode("always").viewport_from_layout().absolute().right(rail).top(0).bottom(10).w(12))
        .when(rail > 0, el => el.child(this.minimap(th, marks)))))
      .when(this.selected().length > 0, (el) => el.child(h_flex().p(10).gap(8).items_center().border_t(1).border_color(th.border).bg(th.raised)
        .child(icon("message", 14).text_color(th.muted))
        .child(v_flex().flex_none().max_w(260)
          .child(div().truncate().text_size(12).text_color(th.muted).child(`${this.file.path.split("/").pop()}:${this.rangeLabel(this.selected())}`))
          .when(this.sel && this.sel.a === this.sel.b, (e) => e.child(div().text_size(10.5).text_color(th.dim).child(t("extendHint")))))
        .child(div().flex_1().px(10).rounded(6).border_1().border_color(th.accent).bg(th.background).on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .child(Input.new(this.comment).h(30).text_size(12.5).text_color(th.foreground)))
        .child(div().id("add-comment").h(30).px(12).flex().items_center().rounded(6).bg(th.solid).text_color(th.solid_foreground).text_size(12).cursor_pointer()
          .on_click((_e, cx) => this.addComment(cx)).child(t("addComment")))
        .child(div().id("clear-sel").size(24).flex().items_center().justify_center().rounded(5).cursor_pointer().text_color(th.dim)
          .on_click((_e, cx) => { this.sel = null; cx.notify(); }).child(icon("x", 12)))));
  }

  fileRow(f, th, { selectable }) {
    const parts = f.path.split("/"), name = parts.pop(), active = this.file?.path === f.path, arming = this.confirm === f.path;
    return h_flex().id(`f-${f.path}`).h(30).flex_none().mx(4).px(6).gap(8).items_center().rounded(4).cursor_pointer()
      .bg(active ? th.selected : th.background).hover((s) => s.bg(th.hover))
      .on_click((_e, cx) => cx.spawn(async (cx) => { await this.openFile(f, cx); }))
      .on_hover((h, cx) => { this.hoverRow = h ? f.path : (this.hoverRow === f.path ? null : this.hoverRow); if (!h && arming) this.confirm = null; cx.notify(); })
      .when(selectable, (el) => el.child(checkbox(`inc-${f.path}`, !this.excluded.has(f.path), th, (cx) => { if (this.excluded.has(f.path)) this.excluded.delete(f.path); else this.excluded.add(f.path); cx.notify(); })))
      .child(div().flex_none().max_w(170).truncate().text_color(th.foreground).child(name))
      .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(th.dim).child(f.from ? `← ${f.from}` : parts.join("/")))
      .child(div().flex_none().text_size(11).text_color(th.ansi2).child(f.add ? `+${f.add}` : ""))
      .child(div().flex_none().text_size(11).text_color(th.ansi1).child(f.del ? `-${f.del}` : ""))
      .when(selectable && (this.hoverRow === f.path || arming), (el) => el.child(div().id(`d-${f.path}`).h(18).px(arming ? 6 : 3).flex().items_center().rounded(4)
        .text_size(11).text_color(arming ? th.ansi1 : th.dim).when(arming, (e) => e.bg(th.ansi1 + "14")).hover((s) => s.text_color(th.ansi1)).tooltip(t("discardChanges"))
        .on_click((_e, cx) => { cx.stop_propagation(); this.doDiscard(f, cx); })
        .child(arming ? t("discardConfirm") : icon("undo", 12))))
      .child(badge(f.status, th));
  }

  changesList(th) {
    const picked = this.files.filter((f) => !this.excluded.has(f.path)).length;
    const all = picked === this.files.length ? true : picked === 0 ? false : "some";
    const ok = Boolean(this.summary.value().trim() && picked && !this.busy);
    const field = (child) => div().w_full().px(10).rounded(6).border_1().border_color(th.input).bg(th.background).on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(child);
    return v_flex().size_full()
      .child(h_flex().h(36).flex_none().px(10).gap(8).items_center().border_b(1).border_color(th.border)
        .when(this.files.length > 0, (el) => el.child(checkbox("inc-all", all, th, (cx) => { this.excluded = this.excluded.size ? new Set() : new Set(this.files.map((f) => f.path)); cx.notify(); })))
        .child(div().text_size(12).text_color(th.muted).child(t("changedFiles", { count: this.files.length }))))
      .child(v_flex().id("dlg-files").flex_1().min_h(0).py(4).overflow_y_scrollbar().children(this.files.map((f) => this.fileRow(f, th, { selectable: true })))
        .when(!this.files.length, (el) => el.child(div().p(10).text_size(12).text_color(th.dim).child(t("noChanges")))))
      .child(v_flex().flex_none().p(10).gap(6).border_t(1).border_color(th.border)
        .child(div().text_size(11).font_semibold().text_color(th.dim).child(t("commitSection").toUpperCase()))
        .child(field(Input.new(this.summary).h(30).text_size(12).text_color(th.foreground)))
        .child(field(Textarea.new(this.body).py(6).text_size(12).text_color(th.foreground)))
        .child(h_flex().gap(8).items_center()
          .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(th.dim).child(this.files.length ? t("includedCount", { included: picked, total: this.files.length }) : ""))
          .when(this.ahead.count > 0, (el) => el.child(div().id("dlg-push").h(30).px(12).flex().items_center().gap(5).rounded(6).border_1().border_color(th.input).cursor_pointer()
            .text_size(12).hover((s) => s.bg(th.hover)).on_click((_e, cx) => this.doPush(cx)).child(icon("arrow-up", 13)).child(t("pushCount", { count: this.ahead.count }))))
          .child(div().id("dlg-commit").h(30).px(14).flex().items_center().rounded(6).bg(ok ? th.solid : th.raised).text_color(ok ? th.solid_foreground : th.dim).text_size(12)
            .when(ok, (e) => e.cursor_pointer()).on_click((_e, cx) => this.doCommit(cx)).child(this.busy ? t("committing") : t("commit")))));
  }

  historyList(th) {
    const commits = v_flex().id("dlg-commits").flex_1().min_h(0).py(4).overflow_y_scrollbar()
      .children(this.commits.map((c) => v_flex().id(`c-${c.hash}`).flex_none().mx(4).px(8).py(6).gap(2).rounded(4).cursor_pointer()
        .when(this.commit?.hash === c.hash, el => el.bg(th.selected)).hover(s => s.bg(th.hover))
        .on_click((_e, cx) => this.pickCommit(c, cx))
        .child(div().truncate().text_color(th.foreground).child(c.subject))
        .child(h_flex().gap(6).text_size(11).text_color(th.dim).child(div().font_family("JetBrains Mono").child(c.short)).child(div().truncate().child(`${c.author} · ${c.when}`)))))
      .when(!this.commits.length, (el) => el.child(div().p(10).text_size(12).text_color(th.dim).child(t("noCommits"))));
    const files = v_flex().id("dlg-history-files-" + (this.commit?.hash ?? "empty")).flex_1().min_h(0).py(4).overflow_y_scrollbar()
      .children(this.commitFiles.map(f => this.fileRow(f, th, { selectable: false })))
      .when(this.commit && !this.loadingFiles && !this.commitFiles.length && !this.error,
        el => el.child(div().p(10).text_size(12).text_color(th.dim).child(t("noFileChanges"))));
    return v_flex().size_full().min_h(0).child(commits)
      .child(h_flex().h(30).flex_none().px(10).gap(8).items_center().border_t(1).border_b(1).border_color(th.border)
        .child(div().font_semibold().child(t("files")))
        .when(Boolean(this.commit), el => el.child(div().truncate().text_size(11).text_color(th.muted)
          .child(`${this.commit.short} · ${this.commit.subject}`))))
      .child(files);
  }

  render() {
    const th = theme();
    shared("2code.locale"); shared("2code.review");
    const queued = this.root ? reviewList(this.root).length : 0;
    const seg = (id, label, on, click, glyph) => h_flex().id(id).h(26).px(9).gap(5).items_center().rounded(5).cursor_pointer().text_size(12)
      .bg(on ? th.background : th.raised).text_color(on ? th.foreground : th.dim).when(on, (e) => e.shadow_sm())
      .on_click(click).when(Boolean(glyph), (e) => e.child(icon(glyph, 13))).child(label);
    const f = this.file;
    return v_flex().id("diff-dialog").size_full().bg(th.popover).text_color(th.foreground).text_size(13)
      .track_focus(this.handle).on_modifiers_changed((e) => { this.shift = Boolean(e.modifiers?.shift); })
      .child(h_flex().h(46).flex_none().px(14).gap(10).items_center().border_b(1).border_color(th.border)
        .child(icon("git-branch", 14).text_color(th.muted)).child(div().font_semibold().child(this.branch ?? ""))
        .child(h_flex().ml(8).p(3).gap(2).rounded(7).bg(th.raised)
          .child(seg("tab-changes", t("changes"), this.tab === "changes", (_e, cx) => this.setTab("changes", cx), "git-compare"))
          .child(seg("tab-history", t("history"), this.tab === "history", (_e, cx) => this.setTab("history", cx), "clock")))
        .child(div().flex_1())
        .when(queued > 0, (el) => el.child(h_flex().id("review").h(28).px(10).gap(6).items_center().rounded(6).border_1().border_color(th.input).cursor_pointer().text_size(12)
          .hover((s) => s.bg(th.hover))
          .on_click(() => openOverlay({ mod: "git-review", kind: "dialog", width: 620, height: 0.7, props: { part: "review", root: this.root } }))
          .child(icon("message", 13)).child(t("reviewCount", { count: queued }))))
        .child(h_flex().p(3).gap(2).rounded(7).bg(th.raised)
          .child(seg("context-changes", t("changesOnly"), !this.full, (_e, cx) => this.setContext(false, cx)))
          .child(seg("context-full", t("fullFile"), this.full, (_e, cx) => this.setContext(true, cx))))
        .child(h_flex().p(3).gap(2).rounded(7).bg(th.raised)
          .child(seg("v-unified", t("unified"), this.view === "unified", (_e, cx) => { this.setView("unified"); cx.notify(); }, "rows"))
          .child(seg("v-split", t("split"), this.view === "split", (_e, cx) => { this.setView("split"); cx.notify(); }, "columns")))
        .child(div().id("close").size(26).flex().items_center().justify_center().rounded(6).cursor_pointer().text_color(th.dim).hover((s) => s.bg(th.hover))
          .on_click(() => closeOverlay(props().overlay)).child(icon("x", 14))))
      .child(h_flex().flex_1().min_h(0)
        .child(v_flex().w(360).flex_none().h_full().border_r(1).border_color(th.border)
          .child(this.tab === "changes" ? this.changesList(th) : this.historyList(th)))
        .child(v_flex().flex_1().min_w(0).h_full()
          .when(Boolean(f), (el) => el.child(h_flex().h(36).flex_none().px(12).gap(8).items_center().border_b(1).border_color(th.border)
            .child(badge(f.status, th)).child(div().flex_1().min_w(0).truncate().text_size(12.5).child(f.from ? `${f.from} → ${f.path}` : f.path))
            .child(div().text_size(11).text_color(th.ansi2).child(`+${f.add}`)).child(div().text_size(11).text_color(th.ansi1).child(`-${f.del}`))))
          .child(this.diffBody(th))))
      .when(Boolean(this.error), (el) => el.child(div().px(14).py(8).border_t(1).border_color(th.border).text_size(12).text_color(th.ansi1).child(this.error)));
  }
}
