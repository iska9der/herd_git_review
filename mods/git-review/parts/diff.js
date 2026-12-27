import { div, image } from "gpui-kit";
import { v_flex, h_flex, Checkbox, InputState, Input, TextareaState, Textarea, Popover, Scrollbar, ScrollHandle, TextView, VirtualListScrollHandle, v_virtual_list, set_theme } from "gpui-base";
import { theme, settings, shared, setShared, appHome, window } from "herdr";
import { t } from "../lib/i18n.js";
import { childRepositories, git, here, repoOf } from "../lib/git.js";
import { readChanges, readBranchChanges, fileDiff, commitFileDiff, unifiedRows, splitRows, stage, unstage, commit, discard, ahead, push, listBranches, history, commitFiles, isImage, imageVersions, imageSize, fit } from "../lib/changes.js";
import { icon } from "../lib/ui.js";
import { caretColumn, codePosition, FileSearch } from "../lib/find.js";
import { sortFiles } from "../lib/file-sort.js";
import { CodeSelection } from "../lib/code-selection.js";
import { columnAt, textCells, WrapLayout } from "../lib/wrap.js";
import { badge, stageButton } from "./changes.js";
import { DiffMinimap } from "./minimap.js";

const ROW = 20;
const SCROLLBAR_WIDTH = 12;
const UNIFIED_GUTTER = 36 + 36 + 10 + 3 * 8;
const SPLIT_GUTTER = 36 + 8;
const FONT_SAMPLE = "0".repeat(100);
const SORT_SETTING = "git-review.fileSort";
const SORT_LABELS = { path: "sortPath", name: "sortName", status: "sortStatus", changes: "sortChanges" };
const FILE_SORT_KEYS = Object.keys(SORT_LABELS);

function literal(text) {
  // Markdown character references preserve spaces as literal text, including
  // leading indentation, without turning code into Markdown or HTML markup.
  return text.replace(/[^\p{L}\p{N}]/gu, ch => "&#" + ch.codePointAt(0) + ";");
}

function sameRows(rows, previous) {
  return rows.length === previous.length && rows.every((row, i) => {
    const old = previous[i];
    return row.kind === old.kind && row.old === old.old && row.new === old.new && row.text === old.text;
  });
}

const sameFile = (a, b) => a?.path === b?.path && a?.staged === b?.staged;

function needsDiff(file, selected, pathChanged) {
  // An edit can replace text without changing either line count.
  return file.staged !== selected.staged || pathChanged(file.path) || (file.from && pathChanged(file.from)) ||
    file.status !== selected.status || file.from !== selected.from || file.fresh !== selected.fresh ||
    file.add !== selected.add || file.del !== selected.del || file.binary !== selected.binary;
}

function codeText(row, side, range, color, selectable) {
  const id = "diff-code-" + side + "-" + row.idx + (row.start ? "-" + row.start : "");
  // Keep empty lines selectable without adding a column to the file text.
  const code = TextView.markdown(id, literal(row.text || " ")).raw_html(false).scrollable(false).selectable(selectable).cursor_text();
  if (range && range.end > range.start) {
    // TextView expects UTF-16 offsets in the encoded Markdown source.
    const start = literal(row.text.slice(0, range.start)).length;
    const end = start + literal((row.text || " ").slice(range.start, range.end)).length;
    code.highlight_range(start, end, color);
  }
  return code;
}

function codeCaret(x, th) {
  const zoom = settings().zoom;
  // Clip the center of the blinking block to one window pixel at any zoom.
  return div().absolute().left(Math.round(x * zoom) / zoom).top(2).w(1 / zoom).h(ROW - 4).overflow_hidden()
    .child(div().absolute().left(-4).top(-2).w(ROW).text_size(16).line_height(`${ROW}px`)
      .text_color(th.foreground).frames(["█", " "], 500));
}

function setSelectionColor(base, selection) {
  set_theme({ appearance: base.appearance, tokens: {
    colors: { ...base.colors, selection }, spacing: base.spacing, radius: base.radius
  } });
}

export class Diff {
  init(p, cx) {
    this.scroll = VirtualListScrollHandle.new();
    this.unifiedX = ScrollHandle.new();
    this.minimap = new DiffMinimap("diff-minimap", this.scroll, ROW, cx);
    const base = cx.theme();
    this.originalSelection = base.colors.selection;
    this.selectionColor = theme().accent.slice(0, 7) + "88";
    setSelectionColor(base, this.selectionColor);
    this.splitColumnWidth = 0;
    this.activeSide = "right";
    this.offsetX = 0;
    const { cwd, on } = p.root ? { cwd: p.root, on: p.on } : here();
    this.on = on;
    this.tab = p.tab === "history" ? "history" : "changes";
    this.repositories = [];
    this.repoMenuOpen = false;
    this.drafts = new Map();
    this.selectedBranch = null;
    this.branchMenuOpen = false;
    this.sortMenuOpen = false;
    this.settingsMenuOpen = false;
    const savedSort = shared(SORT_SETTING);
    this.fileSort = FILE_SORT_KEYS.includes(savedSort) ? savedSort : "path";
    this.view = (shared("git-review.view") ?? localStorage.getItem("view")) === "split" ? "split" : "unified";
    this.wrap = shared("git-review.wrap") ?? true;
    this.full = (shared("git-review.context") ?? localStorage.getItem("context")) === "full";
    this.files = []; this.commits = []; this.commit = null; this.commitFiles = [];
    this.collapsed = new Set();
    this.file = null; this.rows = []; this.split = []; this.note = null; this.images = null;
    this.ahead = { count: 0, upstream: null };
    this.summary = InputState.new({ placeholder: t("summaryPlaceholder") });
    this.summary.on("change", (_e, cx) => { this.confirmAll = false; cx.notify(); });
    this.summary.on("submit", (_e, cx) => this.doCommit(cx));
    this.body = TextareaState.new({ placeholder: t("descriptionPlaceholder"), rows: 3 });
    this.findOpen = false;
    this.findInput = InputState.new({ placeholder: t("findInFile") });
    this.findInput.on("change", (_e, cx) => { this.resetFind(); cx.notify(); });
    this.findInput.on("submit", (e, cx) => this.find(cx, e.shift ? -1 : 1));
    this.handle = cx.focus_handle();
    this.handle.focus();
    cx.spawn(async (cx) => {
      this.root = p.root;
      if (!this.root) {
        const top = await git(cwd, ["rev-parse", "--show-toplevel"], on);
        if (!top.ok) { this.error = t("notGit"); cx.notify(); return; }
        this.root = top.out;
      }
      this.reviewRoot = this.root;
      await this.reload(cx, true);
    });
  }

  scanRepositories(cx) {
    const request = this.scanRequest = {};
    cx.spawn(async cx => {
      try {
        const children = await childRepositories(this.reviewRoot, this.on);
        if (this.scanRequest !== request) return;
        this.repositories = [this.reviewRoot, ...children];
        cx.notify();
      } catch {
        // An unavailable directory listing must not block the review.
      }
    });
  }

  async checkRepository() {
    // A removed child .git must never redirect commands to the parent.
    const root = this.root;
    if ((await repoOf(root, this.on))?.top !== root) throw new Error(t("notGit"));
  }

  async reload(cx, refresh = false, pathChanged = null) {
    if (!this.root) return;
    if (refresh && !pathChanged) this.scanRepositories(cx);
    const request = this.reloadRequest = {};
    try {
      if (this.root !== this.reviewRoot) {
        await this.checkRepository();
        if (this.reloadRequest !== request) return;
      }
      if (refresh || !this.branch) {
        const branch = await git(this.root, ["branch", "--show-current"], this.on);
        if (this.reloadRequest !== request) return;
        if (!branch.ok) throw new Error(branch.err);
        this.branch = branch.out || "HEAD";
        this.error = null;
      }
      if (this.tab === "history") {
        const commits = await history(this.root, this.on, this.selectedBranch?.ref);
        if (this.reloadRequest !== request) return;
        this.commits = commits;
        if (commits.length && !commits.some(c => c.hash === this.commit?.hash)) this.pickCommit(commits[0], cx);
        if (!commits.length && this.commit) {
          this.commit = null; this.commitFiles = []; this.loadingFiles = false; this.showFile(null);
        }
      } else {
        const branch = this.selectedBranch;
        const [changes, outgoing] = await Promise.all([
          branch ? readBranchChanges(this.root, this.on, branch.ref) : readChanges(this.root, this.on),
          branch ? null : ahead(this.root, this.on)
        ]);
        if (this.reloadRequest !== request) return;
        const { comparison, stagedCount, changeCount, conflicts, fileCount } = changes;
        const files = sortFiles(changes.files, this.fileSort);
        const previousRoot = this.changesRoot;
        this.changesRoot = changes.root ?? this.root;
        this.comparison = comparison; this.files = files; this.ahead = outgoing;
        this.fileCount = fileCount ?? files.length;
        this.stagedCount = stagedCount; this.changeCount = changeCount; this.conflicts = conflicts;
        this.confirm = null; this.confirmAll = false;
        // Keep the exact side when both exist. Follow the path if it moved between groups.
        const selected = this.file && (files.find(f => sameFile(f, this.file)) ?? files.find(f => f.path === this.file.path));
        if (!selected) await this.openFile(files.find(f => f.staged) ?? files[0] ?? null, cx);
        else if (refresh) {
          if (!pathChanged || previousRoot !== this.changesRoot || needsDiff(this.file, selected, pathChanged)) {
            await this.openFile(selected, cx, "refresh");
          } else this.file = selected;
        }
      }
    } catch (e) {
      if (this.reloadRequest !== request) return;
      this.error = String(e?.message ?? e);
      if (this.tab === "changes" && !pathChanged) {
        this.changesRoot = null; this.comparison = null; this.files = []; this.showFile(null);
      }
    }
    if (this.reloadRequest === request) this.reloadRequest = null;
    cx.notify();
  }

  showFile(f) {
    this.resetFind();
    this.clearSelection();
    if (!sameFile(f, this.file)) {
      this.activeSide = f?.status === "D" ? "left" : "right";
      this.findOrigin = null;
    }
    this.minimap.setRows([]);
    this.layout = null;
    this.revealAfterMeasure = false;
    this.splitDrag = null;
    this.contentWidth = 0;
    this.offsetX = 0;
    this.loadToken = null;
    this.file = f; this.rows = []; this.split = []; this.note = null; this.images = null;
  }

  async openFile(f, cx, reason = "open") {
    if (reason !== "refresh") this.showFile(f);
    cx.notify();
    if (!f) return;
    const token = this.loadToken = {};
    try {
      const root = this.commit ? this.root : this.changesRoot;
      const tip = this.commit?.hash ?? this.comparison?.tip;
      const base = this.commit ? null : this.comparison?.base;
      let images = null;
      if (isImage(f.path) && !this.on) {
        const cacheRel = "mods/git-review/.cache/diff", cacheDir = `${appHome()}/${cacheRel}`;
        images = await imageVersions(root, cacheDir, cacheRel, f, base ?? (tip ? tip + "^" : "HEAD"), tip);
        for (const k of ["before", "after"]) if (images[k]) images[k] = { rel: images[k], ...fit(await imageSize(images[k]), 360, 220) };
        if (this.loadToken !== token) return;
      }
      const d = tip ? await commitFileDiff(root, this.on, tip, f, this.fullFile, base) : await fileDiff(root, this.on, f, this.fullFile);
      if (this.loadToken !== token) return;
      this.file = f; this.images = images; this.note = null;
      this.setDiff(d, reason);
    } catch (e) {
      if (this.loadToken !== token) return;
      this.note = `${t("diffUnreadable")}: ${e?.message ?? e}`;
      this.search = null;
    }
    this.loadToken = null;
    if (this.findPending) this.find(cx, this.findPending);
    cx.notify();
  }

  setDiff(d, reason) {
    const rows = d.lines && unifiedRows(d.lines);
    // Search hits and selections reference the original rows.
    if (reason === "refresh" && rows && sameRows(rows, this.rows)) return;
    this.search = null;
    this.clearSelection();
    if (rows) {
      this.rows = rows.map((r, idx) => ({ ...r, idx }));
      this.split = splitRows(this.rows);
      this.contentWidth = this.rows.reduce((width, row) => Math.max(width, row.text.length * 8 + 8), 0);
      this.offsetX = Math.min(this.offsetX, this.maxOffset());
      const origin = this.findOrigin;
      if (reason === "refresh" && origin?.old != null && origin.new != null) {
        // An insertion above a context line can change its working-tree number.
        const before = rows.find(r => r.old === origin.old);
        const row = before?.new != null || (this.view === "split" && this.activeSide === "left")
          ? before : rows.find(r => r.new === origin.new);
        if (row) this.findOrigin = { old: row.old, new: row.new, column: origin.column };
      }
    } else {
      this.rows = []; this.split = [];
      this.note = t(d.note === "binary" ? "binaryChanged" : d.note === "unreadable" ? "fileUnreadable" : "noTextDiff");
    }
    this.reflow(reason === "open" && !this.findPending);
  }

  setTab(tab, cx, branch = this.selectedBranch) {
    if (this.tab === tab && this.selectedBranch?.ref === branch?.ref) return;
    this.tab = tab;
    this.selectedBranch = branch;
    this.resetReview(cx);
  }

  setRepository(root, cx) {
    this.repoMenuOpen = false;
    if (this.busy || root === this.root) { cx.notify(); return; }
    this.drafts.set(this.root, {
      summary: this.summary.value(), body: this.body.value()
    });
    const draft = this.drafts.get(root);
    this.summary.set_value(draft?.summary ?? "");
    this.body.set_value(draft?.body ?? "");
    this.root = root;
    this.branch = null;
    this.selectedBranch = null;
    this.branchMenuOpen = false;
    this.branchRequest = null;
    this.resetReview(cx);
  }

  resetReview(cx) {
    this.sortMenuOpen = false;
    this.confirmAll = false; this.actionError = null; this.hoverRow = null;
    this.changesRoot = null; this.comparison = null; this.files = []; this.ahead = null; this.confirm = null;
    this.reloadRequest = null; this.commitRequest = null; this.commits = []; this.loadingFiles = false;
    if (this.root) this.error = null;
    this.commit = null; this.commitFiles = []; this.showFile(null);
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
        this.commitFiles = sortFiles(files, this.fileSort);
        this.loadingFiles = false;
        if (this.commitFiles.length) await this.openFile(this.commitFiles[0], cx);
      } catch (e) {
        if (this.commitRequest !== request || this.commit !== c) return;
        this.loadingFiles = false; this.error = String(e?.message ?? e);
      }
      cx.notify();
    });
    cx.notify();
  }

  get displayRows() { return this.view === "split" ? this.split : this.rows; }
  get screenRows() { return this.layout?.rows ?? this.displayRows; }

  reflow(revealFirst = false, keepPosition = false) {
    const top = keepPosition ? Math.floor(this.scroll.offset().y / ROW) : 0;
    const index = this.layout?.indices[top] ?? top;
    const split = this.view === "split";
    const item = this.layout?.rows[top];
    const side = !split ? null : item?.hunk ? "hunk" : item?.left ? "left" : "right";
    const column = (side ? item?.[side] : item)?.start ?? 0;
    const measured = this.viewportWidth > 0 && this.cellWidth > 0;
    this.revealAfterMeasure = revealFirst && this.wrap && !measured;
    this.layout = null;
    if (this.wrap && measured) {
      const width = split ? this.splitColumnWidth - SPLIT_GUTTER : this.viewportWidth - SCROLLBAR_WIDTH - UNIFIED_GUTTER;
      const columns = px => Math.max(1, Math.floor((px - 4) / this.cellWidth));
      this.layout = new WrapLayout(this.displayRows, split, columns(width), columns(this.viewportWidth - SCROLLBAR_WIDTH - 20));
    }
    this.minimap.setRows(this.screenRows, { revealFirst: revealFirst && !this.revealAfterMeasure });
    if (keepPosition && !revealFirst) {
      const next = this.layout?.screenIndex(index, side, column) ?? index;
      if (top !== next) this.scroll.scroll_to_item(next, "top");
    }
  }

  measureViewport(width, cellWidth, cx) {
    if (this.viewportWidth === width && this.cellWidth === cellWidth) return;
    this.viewportWidth = width;
    this.cellWidth = cellWidth;
    this.splitColumnWidth = Math.max(0, ((width || 0) - 1) / 2 - SCROLLBAR_WIDTH);
    this.offsetX = Math.min(this.offsetX, this.maxOffset());
    this.splitDrag = null;
    if (this.wrap) this.reflow(this.revealAfterMeasure || this.minimap.revealPending, true);
    cx.notify();
  }

  setWrap(wrap, cx) {
    if (this.wrap === wrap) return;
    this.wrap = wrap;
    setShared("git-review.wrap", wrap);
    this.splitDrag = null;
    this.offsetX = 0;
    this.clearSelection();
    this.reflow(false, true);
    if (this.search?.current) this.revealMatch(this.search.current);
    cx.notify();
  }

  clearSelection() {
    this.selection = null;
    this.dragStart = null;
  }

  dismissCaret(cx) {
    if (!this.showCaret && !this.selection) return;
    this.clearSelection();
    this.showCaret = false;
    cx.notify();
  }

  copySelection(cx) {
    if (!this.selection || this.selection.empty || !this.handle.is_focused()) return false;
    const text = this.selection.text();
    if (!text) return false;
    cx.write_to_clipboard(text);
    return true;
  }

  // Translate a viewport click into the original line and UTF-16 column.
  codePoint(e, side = this.view === "unified" ? "unified" : e.local_position.x < e.bounds.width / 2 ? "left" : "right") {
    const zoom = settings().zoom;
    const p = e.local_position;
    const x = p.x / zoom - (side === "right" ? this.splitColumnWidth + SCROLLBAR_WIDTH + 1 : 0);
    const y = Math.floor((this.scroll.offset().y + p.y / zoom) / ROW);
    const screen = Math.max(0, Math.min(this.screenRows.length - 1, y));
    const index = this.layout?.indices[screen] ?? screen;
    const item = this.screenRows[screen];
    const unified = side === "unified";
    const part = unified ? item : item?.[side];
    const row = part?.source ?? part;
    const gutter = unified ? UNIFIED_GUTTER : SPLIT_GUTTER;
    const offset = x < gutter ? 0 : x - gutter + (this.wrap ? 0 : this.offsetX);
    // A click in a gap still anchors search at the opposite line.
    const hit = part ?? item?.left ?? item?.right;
    const origin = y === screen ? codePosition(hit, offset, this.cellWidth) : null;
    if (origin && this.wrap) origin.column = (hit.start ?? 0) + columnAt(hit.text, offset / this.cellWidth);
    const line = unified ? row : this.split[index]?.[side];
    const column = y > screen || !part ? line?.text.length : origin?.column;
    return { side, index, column: column ?? 0, x, row, origin, gutter };
  }

  startSelection(e, cx) {
    if (!e.local_position || !e.bounds || !this.cellWidth) return;
    const point = this.codePoint(e);
    const width = this.view === "split" ? this.splitColumnWidth : this.viewportWidth - SCROLLBAR_WIDTH;
    if (point.x < 0 || point.x >= width) return;
    this.clearSelection();
    if (this.view === "split") this.activeSide = point.side;
    this.findOrigin = point.origin;
    this.showCaret = false;
    this.resetFind();
    if (point.row && point.origin && point.x >= point.gutter) {
      this.selection = new CodeSelection(this.displayRows, point.side, point, e.click_count ?? 1);
      this.dragStart = e.position;
      this.handle.focus();
    }
    cx.notify();
  }

  extendSelection(e, cx) {
    if (!this.selection || !this.dragStart || !e.local_position) return;
    if (!this.selection.dragging && !this.isCodeDrag(e)) return;
    this.selection.dragging = true;
    const point = this.codePoint(e, this.selection.side);
    const head = this.selection.head;
    if (point.index === head.index && point.column === head.column) return;
    this.selection.head = point;
    cx.notify();
  }

  // Herdr forbids event handlers in virtual rows. Observe drags on the viewport.
  trackCodeDrag(e, cx) {
    if (e.pressed_button !== "left") { this.dragStart = null; return; }
    if (this.view === "split" || this.wrap) { this.extendSelection(e, cx); return; }
    this.dragStart ??= e.position;
    if (this.showCaret && this.isCodeDrag(e)) {
      this.showCaret = false;
      cx.notify();
    }
  }

  isCodeDrag(e) {
    return this.dragStart && Math.hypot(e.position.x - this.dragStart.x, e.position.y - this.dragStart.y) >= 3 * settings().zoom;
  }

  positionCaret(e, cx) {
    const dragged = this.isCodeDrag(e);
    this.extendSelection(e, cx);
    this.dragStart = null;
    if (this.selection && !this.selection.empty) return;
    this.selection = null;
    const p = e.local_position, box = e.bounds;
    if (!p || !box || p.x < 0 || p.y < 0 || p.x >= box.width || p.y >= box.height) return;
    const zoom = settings().zoom;
    if (this.view === "split" || this.wrap) {
      const point = this.codePoint(e);
      if (point.x < 0 || point.x >= (this.view === "split" ? this.splitColumnWidth : this.viewportWidth - SCROLLBAR_WIDTH)) return;
      if (this.view === "split") this.activeSide = point.side;
      this.findOrigin = point.origin;
    } else {
      if (p.x / zoom >= box.width / zoom - SCROLLBAR_WIDTH) return;
      const index = Math.floor((this.scroll.offset().y + p.y / zoom) / ROW);
      const x = p.x / zoom + this.unifiedX.offset().x - UNIFIED_GUTTER;
      this.findOrigin = codePosition(this.rows[index], x, this.cellWidth);
    }
    this.showCaret = Boolean(this.findOrigin) && !dragged && (e.click_count ?? 1) < 2;
    this.resetFind();
    cx.notify();
  }

  setView(view) {
    if (view === this.view) return;
    this.clearSelection();
    this.splitDrag = null;
    this.view = view; setShared("git-review.view", view);
    this.search = null;
    this.reflow();
  }

  // Find temporarily reveals unchanged lines without overwriting the user's preference.
  get fullFile() { return this.full || this.findOpen; }

  setContext(full, cx) {
    if (this.fullFile === full) return;
    this.full = full;
    setShared("git-review.context", full ? "full" : "changes");
    if (this.findOpen) this.setFind(false, cx);
    else this.reloadContext(cx);
  }

  reloadContext(cx) {
    const file = this.file;
    if (file) cx.spawn(cx => this.openFile(file, cx, "context"));
    cx.notify();
  }

  resetFind() {
    this.search = null;
    this.findPending = null;
  }

  setFind(open, cx) {
    if (open) {
      this.clearSelection();
      this.showCaret = false;
      this.findInput.focus();
      this.findInput.set_selected_range({ start: 0, end: this.findInput.value().length });
    } else this.handle.focus();
    if (open === this.findOpen) return;
    this.findOpen = open;
    this.resetFind();
    if (!this.full) this.reloadContext(cx);
    else cx.notify();
  }

  find(cx, direction) {
    const query = this.findInput.value();
    if (!this.findOpen || !query || !this.file || this.note) return;
    // Enter may arrive before Git has returned the full file.
    this.findPending = this.loadToken ? direction : null;
    if (this.findPending) return;
    if (this.search?.query !== query) {
      this.search = new FileSearch(this.displayRows, query, this.view === "split" ? this.activeSide : null, this.findOrigin);
    }
    const match = this.search.move(direction);
    if (match) this.revealMatch(match);
    cx.notify();
  }

  revealMatch(match) {
    this.search.bounds = this.wrap ? null : {};
    const index = this.layout?.screenIndex(match.index, this.view === "split" ? this.activeSide : null, match.start);
    this.scroll.scroll_to_item(index ?? match.index, "center");
  }

  // Measure just the active hit and its prefix in the diff font. The width
  // estimate used to size the scrollbar can be off by many columns on long lines.
  measureMatch({ row, start, end }, bounds) {
    const measure = (key, text) => div().id("diff-find-" + key).flex_none().whitespace_nowrap().child(text)
      .on_size_change((size, cx) => {
        if (this.search?.bounds !== bounds) return;
        bounds[key] = size.width / settings().zoom;
        const { x, width } = bounds;
        if (x == null || width == null) return;
        if (this.view === "split") {
          const visible = this.splitColumnWidth - SPLIT_GUTTER;
          if (x < this.offsetX || x + width > this.offsetX + visible) {
            this.panSplit(x - Math.max(0, (visible - width) / 2), cx);
          }
        } else this.unifiedX.scroll_to_item(1);
        cx.notify();
      });
    return h_flex().absolute().left(0).top(0).w_full().h(1).opacity(0).overflow_hidden()
      .child(measure("x", row.text.slice(0, start)))
      .child(measure("width", row.text.slice(start, end)));
  }

  get canEditChanges() {
    return this.tab === "changes" && !this.selectedBranch && Boolean(this.changesRoot);
  }

  // Keep the selected repository fixed until the write finishes.
  act(cx, work, action) {
    if (this.busy || !this.canEditChanges) return;
    this.busy = action; this.actionError = null; this.confirmAll = false; this.confirm = null;
    cx.spawn(async (cx) => {
      try {
        if (this.root !== this.reviewRoot) await this.checkRepository();
        await work();
      }
      catch (e) { this.actionError = t(action + "Failed", { error: String(e?.message ?? e) }); }
      finally {
        await this.reload(cx, true, () => true);
        this.busy = false;
        cx.notify();
      }
    });
    cx.notify();
  }

  changeStage(cx, staged, file = null) {
    if (!file && this.conflicts) return;
    const change = staged ? unstage : stage;
    this.act(cx, () => change(this.root, this.on, file), staged ? "unstage" : "stage");
  }

  doCommit(cx, includeAll = false) {
    const summary = this.summary.value().trim(), body = this.body.value().trim();
    if (!this.canEditChanges || this.busy || !summary || !this.files.length || this.conflicts) return;
    if (includeAll && (!this.confirmAll || this.stagedCount)) return;
    if (!this.stagedCount && !includeAll) {
      this.confirmAll = true;
      cx.notify();
      return;
    }
    this.act(cx, async () => {
      if (includeAll) await stage(this.root, this.on);
      await commit(this.root, this.on, summary, body);
      this.summary.set_value(""); this.body.set_value("");
    }, "commit");
  }

  doDiscard(f, cx) {
    if (!this.canEditChanges || f.staged || f.conflict) return;
    if (this.confirm !== f) { this.confirm = f; cx.notify(); return; }
    this.act(cx, () => discard(this.root, this.on, f), "discard");
  }

  doPush(cx) {
    const upstream = this.ahead?.upstream;
    this.act(cx, () => push(this.root, this.on, upstream), "push");
  }

  codeLine(row, side, th, index) {
    // Both cells refer to the same row for unchanged lines.
    const active = side === "unified" || side === this.activeSide;
    const match = active ? this.search?.current : null;
    const source = row.source ?? row;
    const start = row.start ?? 0, end = start + row.text.length;
    const column = active && this.showCaret && !match ? caretColumn(source, this.findOrigin) : null;
    const caret = column != null && column >= start && (column < end || end === source.text.length);
    const selected = this.selection?.side === side && !this.selection.empty ? this.selection.range(index) : null;
    const range = selected ?? (match?.row === source ? match : null);
    const local = range && { start: Math.max(0, range.start - start), end: Math.min(row.text.length || 1, range.end - start) };
    const color = selected ? this.selectionColor : match && th.ansi3.slice(0, 7) + "88";
    return div().relative().whitespace_nowrap().child(codeText(row, side, local, color, side === "unified" && !this.wrap))
      .when(caret && window()?.active !== false, el => el.child(codeCaret(textCells(row.text.slice(0, column - start)) * this.cellWidth, th)));
  }

  lineRow(r, th) {
    if (r.kind === "@" || r.kind === "") return div().w_full().px(10).h(ROW).flex_none().truncate().bg(th.raised).text_color(th.dim).child(r.text);
    return h_flex().w_full().h(ROW).flex_none().gap(8).cursor_text()
      .when(r.kind === "+", (e) => e.bg(th.ansi2 + "18")).when(r.kind === "-", (e) => e.bg(th.ansi1 + "18"))
      .child(div().w(36).flex_none().text_right().text_color(th.dim).child(r.start || r.old === undefined ? "" : String(r.old)))
      .child(div().w(36).flex_none().text_right().text_color(th.dim).child(r.start || r.new === undefined ? "" : String(r.new)))
      .child(div().w(10).flex_none().text_color(th.dim).child(r.start || r.kind === " " ? "" : r.kind))
      .child(this.codeLine(r, "unified", th, r.idx).flex_1().min_w(0));
  }

  splitCell(r, side, th, index) {
    if (!r) return div().flex_1().min_w(0).h_full().bg(th.raised + "80");
    const num = side === "left" ? r.old : r.new;
    const mark = side === "left" ? r.kind === "-" : r.kind === "+";
    return h_flex().flex_1().min_w(0).h_full().gap(8).overflow_hidden().cursor_text()
      .when(mark, (e) => e.bg((side === "left" ? th.ansi1 : th.ansi2) + "18"))
      .child(div().w(36).flex_none().text_right().text_color(th.dim).child(r.start || num === undefined ? "" : String(num)))
      .child(div().relative().flex_1().min_w(0).h_full().overflow_hidden()
        .child(this.codeLine(r, side, th, index).absolute().left(-this.offsetX).top(0)
          .w(this.wrap ? Math.max(0, this.splitColumnWidth - SPLIT_GUTTER) : this.contentWidth)));
  }

  maxOffset() {
    if (this.wrap) return 0;
    return Math.max(0, this.contentWidth - this.splitColumnWidth + SPLIT_GUTTER);
  }

  panSplit(x, cx) {
    const next = Math.max(0, Math.min(this.maxOffset(), x));
    if (this.offsetX !== next) { this.offsetX = next; cx.notify(); }
  }

  splitBar(side, th) {
    const width = Math.max(1, this.splitColumnWidth);
    const max = this.maxOffset();
    const thumb = Math.min(width, Math.max(18, width * width / (width + max)));
    const travel = width - thumb;
    const left = max ? this.offsetX / max * travel : 0;
    const move = (e, cx) => {
      if (travel && e.local_position) this.panSplit((e.local_position.x / settings().zoom - this.splitDrag.grip) * max / travel, cx);
    };
    return div().id("split-horizontal-" + side).relative().flex_1().min_w(0).h_full()
      .when(max > 0, el => el.bg(th.background)
        .child(div().absolute().top(2).left(left).w(thumb).h(6).rounded(3).bg(th.muted))
        .on_mouse_down("left", (e, cx) => {
          if (!e.local_position) return;
          const x = e.local_position.x / settings().zoom;
          this.splitDrag = { side, grip: x >= left && x <= left + thumb ? x - left : thumb / 2 };
          move(e, cx);
        }).on_window_mouse_move((e, cx) => {
          if (this.splitDrag?.side !== side) return;
          if (e.pressed_button === "left") move(e, cx);
          else this.splitDrag = null;
        }).on_window_mouse_up("left", () => { this.splitDrag = null; }));
  }

  close(cx) {
    const base = cx.theme();
    if (base.colors.selection.toLowerCase() === this.selectionColor.toLowerCase()) {
      setSelectionColor(base, this.originalSelection);
    }
  }

  findBar(th) {
    const enabled = Boolean(this.file && !this.note && this.findInput.value());
    const count = this.search?.matches.length;
    const button = (key, direction) => h_flex().id("diff-find-" + key).h(28).px(10).flex_none().items_center().rounded(6).text_size(12)
      .bg(enabled && direction === 1 ? th.solid : th.raised)
      .text_color(!enabled ? th.dim : direction === 1 ? th.solid_foreground : th.foreground)
      .when(enabled, el => el.cursor_pointer().hover(s => s.opacity(0.88)).on_click((_e, cx) => this.find(cx, direction)))
      .child(t(key));
    return h_flex().h(40).flex_none().px(12).gap(6).items_center().justify_end().border_b(1).border_color(th.border)
      .child(h_flex().flex_1().min_w(0).max_w(360).h(28).px(8).gap(6).items_center().rounded(6).border_1().border_color(th.input).bg(th.background)
        .child(Input.new(this.findInput).flex_1().min_w(0).h_full().text_size(12).text_color(th.foreground))
        .when(Boolean(this.search), el => el.child(div().flex_none().text_size(11).text_color(count ? th.muted : th.ansi1)
          .child(count ? `${this.search.index + 1} / ${count}` : t("findNoMatches")))))
      .child(button("prev", -1))
      .child(button("next", 1))
      .child(h_flex().id("diff-find-close").size(26).items_center().justify_center().rounded(5).cursor_pointer()
        .tooltip(t("closeFind")).hover(s => s.bg(th.hover)).on_click((_e, cx) => this.setFind(false, cx))
        .child(icon("x").text_color(th.muted)));
  }

  diffBody(th) {
    if (this.tab === "changes" && !this.files.length) return div();
    if (!this.file) return div().p(16).text_color(th.dim).child(this.tab === "history" && !this.commit ? t("pickCommit") : t("selectFile"));
    const font = settings().font_family ?? "JetBrains Mono";
    const rail = this.minimap.railWidth;
    const splitView = this.view === "split";
    const screenRows = this.screenRows;
    const bottom = this.wrap ? 0 : 10;
    const resize = (size, cx) => this.measureViewport(size.width / settings().zoom, this.cellWidth, cx);
    const paneWidth = this.splitColumnWidth + SCROLLBAR_WIDTH;
    const match = this.search?.current;
    const bounds = this.search?.bounds;
    const measured = bounds?.x != null && bounds.width != null;
    const verticalBar = () => Scrollbar.vertical(splitView ? "diff-split" : "diff-unified")
      .mode("always").viewport_from_layout().size_full();
    return v_flex().flex_1().min_h(0)
      .when(Boolean(this.images), (el) => el.child(h_flex().p(12).gap(12).items_start().border_b(1).border_color(th.border)
        .children([["before", t("before")], ["after", t("after")]].map(([k, label]) => v_flex().flex_1().min_w(0).gap(6)
          .child(div().text_size(11).text_color(th.dim).child(label))
          .child(this.images[k] ? image(this.images[k].rel).w(this.images[k].w).h(this.images[k].h).flex_none() : div().h(60).text_color(th.dim).child("—"))))))
      .when(Boolean(this.note) && !this.images, (el) => el.child(div().p(16).text_color(th.dim).child(this.note)))
      .when(!this.note, (el) => el.child(div().id("diff-code-area").flex_1().min_h(0).relative().font_family(font).text_size(12)
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .child(h_flex().absolute().top(0).left(0).w_full().h(1).opacity(0).overflow_hidden()
          .child(div().id("diff-cell-width").flex_none().whitespace_nowrap().child(FONT_SAMPLE)
            .on_size_change((s, cx) => this.measureViewport(this.viewportWidth, s.width / settings().zoom / FONT_SAMPLE.length, cx))))
        .when(splitView && !this.wrap, el => el.on_scroll_wheel((e, cx) => {
          if (Math.abs(e.delta.x) > Math.abs(e.delta.y)) this.panSplit(this.offsetX - e.delta.x, cx);
        }))
        .child(splitView
          ? div().id("split-viewport").absolute().inset_0().right(rail).bottom(bottom).overflow_hidden()
            .on_mouse_down("left", (e, cx) => this.startSelection(e, cx))
            .on_window_mouse_move((e, cx) => this.trackCodeDrag(e, cx))
            .on_window_mouse_up("left", (e, cx) => this.positionCaret(e, cx))
            .on_size_change(resize)
            .child(v_virtual_list("diff-split", screenRows.length, ROW, (i) => `s:${i}`, (range) => screenRows.slice(range.start, range.end).map((x, i) =>
            x.hunk ? div().w_full().px(10).h(ROW).flex_none().truncate().bg(th.raised).text_color(th.dim).child(x.hunk.text)
              : h_flex().w_full().h(ROW).flex_none()
                .child(this.splitCell(x.left, "left", th, this.layout?.indices[range.start + i] ?? range.start + i)).child(div().w(SCROLLBAR_WIDTH).flex_none())
                .child(div().w(1).flex_none().h_full().bg(th.border))
                .child(this.splitCell(x.right, "right", th, this.layout?.indices[range.start + i] ?? range.start + i)).child(div().w(SCROLLBAR_WIDTH).flex_none()))).track_scroll(this.scroll).absolute().inset_0())
          // Nested flex leaves size_full() with no height here; pin to the box instead.
          : div().id(this.wrap ? "unified-wrap" : "diff-x").absolute().inset_0().right(rail).bottom(bottom).on_size_change(resize)
            .when(this.wrap, el => el.overflow_hidden().on_mouse_down("left", (e, cx) => this.startSelection(e, cx)))
            .when(!this.wrap, el => el.overflow_x_scroll().track_scroll(this.unifiedX))
            .on_window_mouse_move((e, cx) => this.trackCodeDrag(e, cx))
            .on_window_mouse_up("left", (e, cx) => this.positionCaret(e, cx))
            .child(div().w_full().min_w(this.wrap ? 0 : Math.max(400, this.contentWidth + 120)).h_full()
            // The outer horizontal scroller also responds to an ordinary vertical wheel.
            .on_scroll_wheel((e, cx) => {
              if (!e.modifiers.shift && Math.abs(e.delta.y) >= Math.abs(e.delta.x)) cx.stop_propagation();
            })
            .child(v_virtual_list("diff-unified", screenRows.length, ROW, (i) => `u:${i}`, (range) => screenRows.slice(range.start, range.end).map((r) => this.lineRow(r, th))).track_scroll(this.scroll).size_full()))
            // ScrollHandle reveals direct children. The second child marks the matched columns.
            .when(measured, el => el.child(div().absolute().top(0).left(UNIFIED_GUTTER + bounds.x).w(bounds.width + SCROLLBAR_WIDTH).h(1))))
        .when(!this.wrap && Boolean(match) && !measured, el => el.child(this.measureMatch(match, bounds)))
        .when(!this.wrap, el => el.child(div().absolute().left(0).right(rail + (splitView ? 0 : SCROLLBAR_WIDTH)).bottom(0).h(10).child(splitView
          ? h_flex().size_full()
            .child(this.splitBar("left", th)).child(div().w(SCROLLBAR_WIDTH).flex_none())
            .child(div().w(1).flex_none().h_full().bg(th.border))
            .child(this.splitBar("right", th)).child(div().w(SCROLLBAR_WIDTH).flex_none())
          : Scrollbar.horizontal("diff-x").mode("always").viewport_from_layout().size_full())))
        .when(splitView, el => el.child(div().id("split-left-scrollbar").absolute().left(this.splitColumnWidth)
          .top(0).bottom(bottom).w(SCROLLBAR_WIDTH).child(verticalBar())))
        .child(div().id("diff-right-scrollbar").absolute().right(rail).top(0).bottom(bottom).w(SCROLLBAR_WIDTH).child(verticalBar()))
        .when(splitView, el => el.child(div().absolute().top(0).bottom(0).left(this.activeSide === "left" ? 0 : paneWidth + 1)
          .w(paneWidth).border_2().border_color(th.accent.slice(0, 7) + "88")))
        .when(rail > 0, el => el.child(this.minimap.render(th).absolute().top(3).right(1)))));
  }

  filePath(f, th) {
    const copied = this.copiedPath === f.path;
    return h_flex().id("copy-file-path").min_w(0).h(26).gap(6).items_center().rounded(4).cursor_pointer()
      .hover(s => s.bg(th.hover)).tooltip(t("copyRelativePath"))
      .on_click((_e, cx) => { cx.write_to_clipboard(f.path); this.copiedPath = f.path; cx.notify(); })
      .on_hover((over, cx) => { if (!over && this.copiedPath) { this.copiedPath = null; cx.notify(); } })
      .child(div().min_w(0).truncate().text_size(12.5).child(f.from ? `${f.from} → ${f.path}` : f.path))
      .child(icon(copied ? "check" : "copy", 14).text_color(copied ? th.ansi2 : th.muted));
  }

  fileRow(f, th) {
    const parts = f.path.split("/"), name = parts.pop(), active = sameFile(this.file, f), arming = this.confirm === f;
    const id = (f.staged ? "index-" : "file-") + f.path;
    const actions = this.canEditChanges && !this.busy && (this.hoverRow === id || arming);
    return h_flex().id(id).h(30).flex_none().mx(4).pl(f.staged == null ? 6 : 24).pr(6).gap(6).items_center().rounded(4).cursor_pointer()
      .bg(active ? th.selected : th.background).hover((s) => s.bg(th.hover))
      .on_click((_e, cx) => cx.spawn(async (cx) => { await this.openFile(f, cx); }))
      .on_hover((h, cx) => { this.hoverRow = h ? id : (this.hoverRow === id ? null : this.hoverRow); if (!h && arming) this.confirm = null; cx.notify(); })
      .child(div().min_w(0).max_w(170).truncate().text_color(th.foreground).child(name))
      .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(th.dim).child(f.from ? `← ${f.from}` : parts.join("/")))
      .child(div().flex_none().text_size(11).text_color(th.ansi2).child(f.add ? `+${f.add}` : ""))
      .child(div().flex_none().text_size(11).text_color(th.ansi1).child(f.del ? `-${f.del}` : ""))
      .when(actions && !f.staged && !f.conflict, (el) => el.child(div().id("discard-" + id).h(22).flex_none().px(arming ? 6 : 4).flex().items_center().rounded(4)
        .text_size(11).text_color(arming ? th.ansi1 : th.muted).when(arming, (e) => e.bg(th.ansi1 + "14")).hover((s) => s.text_color(th.ansi1)).tooltip(t(f.fresh ? "deleteUntracked" : "discardChanges"))
        .on_click((_e, cx) => { cx.stop_propagation(); this.doDiscard(f, cx); })
        .child(arming ? t(f.fresh ? "deleteConfirm" : "discardConfirm") : icon("undo", 14))))
      .when(actions && !arming, el => el.child(stageButton("stage-" + id, f.staged, false, th, cx => this.changeStage(cx, f.staged, f))))
      .child(badge(f.status, th));
  }

  fileGroup(staged, th) {
    const key = staged ? "stagedChanges" : "changes";
    const files = this.files.filter(f => f.staged === staged);
    const count = staged ? this.stagedCount : this.changeCount;
    const closed = this.collapsed.has(key);
    const header = h_flex().id("group-" + key).h(30).flex_none().mx(4).px(6).gap(6).rounded(4)
      .items_center().cursor_pointer().hover(s => s.bg(th.hover))
      .on_click((_e, cx) => {
        if (closed) this.collapsed.delete(key);
        else this.collapsed.add(key);
        cx.notify();
      })
      .child(icon(closed ? "chevron-right" : "chevron-down", 14).text_color(th.muted))
      .child(div().text_size(12).font_semibold().text_color(count ? th.foreground : th.dim).child(t(key)))
      .child(div().rounded(8).px(6).bg(th.raised).text_size(11).text_color(th.muted).child(String(count)))
      .child(div().flex_1())
      .when(this.canEditChanges && count > 0 && !this.busy && !this.conflicts, el =>
        el.child(stageButton("all-" + key, staged, true, th, cx => this.changeStage(cx, staged))));
    const rows = [header];
    if (!closed) {
      if (files.length < count) rows.push(div().px(28).py(4).text_size(11).text_color(th.dim).child(t("changesLimited")));
      rows.push(...files.map(f => this.fileRow(f, th)));
    }
    return rows;
  }

  setFileSort(key, cx) {
    this.sortMenuOpen = false;
    if (key !== this.fileSort) {
      this.fileSort = key;
      this.files = sortFiles(this.files, key);
      this.commitFiles = sortFiles(this.commitFiles, key);
      setShared(SORT_SETTING, key);
    }
    cx.notify();
  }

  fileSortMenu(th) {
    const trigger = h_flex().id("file-sort-trigger").h(24).flex_none().px(5).gap(5).items_center().rounded(4)
      .text_size(12).text_color(th.muted).cursor_pointer().hover(s => s.bg(th.hover).text_color(th.foreground))
      .tooltip(t("sortFiles")).child(icon("arrow-down-wide-narrow", 14))
      .child(t(SORT_LABELS[this.fileSort])).child(icon("chevron-down", 12));
    const option = key => {
      const active = this.fileSort === key;
      return h_flex().id("sort-" + key).h(28).px(7).items_center().rounded(4).cursor_pointer()
        .when(active, row => row.bg(th.selected)).hover(s => s.bg(th.hover))
        .when(key === "changes", row => row.tooltip(t("sortChangesHint")))
        .on_click((_e, cx) => this.setFileSort(key, cx))
        .child(div().flex_1().child(t(SORT_LABELS[key])))
        .when(active, row => row.child(icon("check", 13).text_color(th.accent)));
    };
    return Popover.new("file-sort").anchor("top_right").open(this.sortMenuOpen)
      .on_open_change((open, cx) => { this.sortMenuOpen = open; cx.notify(); }).trigger(trigger)
      .when(this.sortMenuOpen, el => el.content(v_flex().w(156).p(4).rounded(6).border_1().border_color(th.border)
        .bg(th.popover).shadow_sm().children(FILE_SORT_KEYS.map(option))));
  }

  changesList(th) {
    const editable = this.canEditChanges;
    const noCommonCommit = this.comparison && !this.comparison.base;
    const hasFileList = Boolean(this.changesRoot && !noCommonCommit);
    const count = hasFileList ? this.fileCount : 0;
    const ok = Boolean(this.summary.value().trim() && count && !this.busy && !this.conflicts);
    const rows = !count || this.comparison ? this.files.map(f => this.fileRow(f, th))
      : [...this.fileGroup(true, th), ...this.fileGroup(false, th)];
    const field = (child) => div().w_full().px(10).rounded(6).border_1().border_color(th.input).bg(th.background)
      .on_mouse_down("left", (_e, cx) => { this.dismissCaret(cx); cx.stop_propagation(); }).child(child);
    return v_flex().size_full()
      .child(h_flex().h(36).flex_none().px(10).gap(8).items_center().border_b(1).border_color(th.border)
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(th.muted)
          .child(hasFileList ? t("changedFiles", { count }) : t("files")))
        .child(this.fileSortMenu(th)))
      .when(this.selectedBranch && hasFileList, el => el.child(div().px(10).py(5).text_size(12).text_color(th.muted)
        .child(this.comparison ? t("branchComparison", { branch: this.branch }) : t("worktreeChanges"))))
      .child(v_flex().id("dlg-files").flex_1().min_h(0).py(4).overflow_y_scrollbar().children(rows)
        .when(!this.files.length && !this.error, el => el.child(div().p(10).text_size(12).text_color(th.dim)
          .child(t(!this.changesRoot ? "loadingChanges" : noCommonCommit ? "noCommonCommit" : "noChanges")))))
      .when(editable, el => el.child(v_flex().flex_none().p(10).gap(6).border_t(1).border_color(th.border)
        .child(div().text_size(11).font_semibold().text_color(th.dim).child(t("commitSection").toUpperCase()))
        .child(field(Input.new(this.summary).h(30).text_size(12).text_color(th.foreground)))
        .child(field(Textarea.new(this.body).py(6).text_size(12).text_color(th.foreground)))
        .when(this.conflicts, el => el.child(div().text_size(11).text_color(th.ansi1).child(t("resolveConflicts"))))
        .child(h_flex().gap(8).items_center()
          .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(th.dim).child(count && !this.confirmAll ? t("stagedCount", { count: this.stagedCount }) : ""))
          .when(this.confirmAll, el => el.child(div().id("cancel-all").px(8).py(5).rounded(4).text_size(12).cursor_pointer().hover(s => s.bg(th.hover))
            .on_click((_e, cx) => { this.confirmAll = false; cx.notify(); }).child(t("cancel"))))
          .when(!this.confirmAll && this.ahead.count > 0, (el) => el.child(div().id("dlg-push").h(30).px(12).flex().items_center().gap(5).rounded(6).border_1().border_color(th.input).cursor_pointer()
            .text_size(12).hover((s) => s.bg(th.hover)).on_click((_e, cx) => this.doPush(cx)).child(icon("arrow-up", 13)).child(t("pushCount", { count: this.ahead.count }))))
          .child(div().id(this.confirmAll ? "dlg-commit-all" : "dlg-commit").h(30).px(14).flex().items_center().rounded(6).bg(ok ? th.solid : th.raised).text_color(ok ? th.solid_foreground : th.dim).text_size(12)
            .when(ok, (e) => e.cursor_pointer()).on_click((_e, cx) => this.doCommit(cx, this.confirmAll))
            .child(t(this.busy === "commit" ? "committing" : this.confirmAll ? "commitAll" : "commit"))))));
  }

  historyList(th) {
    const commits = v_flex().id("dlg-commits-" + (this.selectedBranch?.ref ?? "HEAD")).flex_1().min_h(0).py(4).overflow_y_scrollbar()
      .children(this.commits.map((c) => v_flex().id(`c-${c.hash}`).flex_none().mx(4).px(8).py(6).gap(2).rounded(4).cursor_pointer()
        .when(this.commit?.hash === c.hash, el => el.bg(th.selected)).hover(s => s.bg(th.hover)).tooltip(c.subject)
        .on_click((_e, cx) => this.pickCommit(c, cx))
        .child(div().truncate().text_color(th.foreground).child(c.subject))
        .child(h_flex().gap(6).text_size(11).text_color(th.dim).child(div().font_family("JetBrains Mono").child(c.short)).child(div().truncate().child(`${c.author} · ${c.when}`)))))
      .when(!this.commits.length && !this.error, el => el.child(div().p(10).text_size(12).text_color(th.dim)
        .child(t(this.reloadRequest || !this.root ? "loadingCommits" : "noCommits"))));
    const files = v_flex().id("dlg-history-files-" + (this.commit?.hash ?? "empty")).flex_1().min_h(0).py(4).overflow_y_scrollbar()
      .children(this.commitFiles.map(f => this.fileRow(f, th)))
      .when(this.commit && !this.loadingFiles && !this.commitFiles.length && !this.error,
        el => el.child(div().p(10).text_size(12).text_color(th.dim).child(t("noFileChanges"))));
    return v_flex().size_full().min_h(0).child(commits)
      .child(h_flex().h(30).flex_none().px(10).gap(8).items_center().border_t(1).border_b(1).border_color(th.border)
        .child(div().flex_none().font_semibold().child(t("files")))
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(th.muted)
          .child(this.commit ? `${this.commit.short} · ${this.commit.subject}` : ""))
        .child(this.fileSortMenu(th)))
      .child(files);
  }

  setBranchMenu(open, cx) {
    this.branchMenuOpen = open;
    const request = this.branchRequest = open ? {} : null;
    if (open) {
      this.branches = null;
      this.branchError = null;
      cx.spawn(async cx => {
        try {
          const [current, branches] = await Promise.all([
            git(this.root, ["branch", "--show-current"], this.on), listBranches(this.root, this.on)
          ]);
          if (this.branchRequest !== request) return;
          if (!current.ok) throw new Error(current.err);
          this.branch = current.out || "HEAD";
          this.branches = branches.filter(b => b.ref !== "refs/heads/" + current.out);
        } catch (e) {
          if (this.branchRequest !== request) return;
          this.branchError = String(e?.message ?? e);
        }
        cx.notify();
      });
    }
    cx.notify();
  }

  repositoryPicker(th) {
    const name = path => path.split("/").pop() || path;
    const trigger = h_flex().id("browse-repository").h(28).max_w(180).px(6).gap(6).items_center().rounded(5)
      .tooltip(t("browseRepository", { path: this.root }))
      .when(!this.busy, el => el.cursor_pointer().hover(s => s.bg(th.hover)))
      .when(this.busy, el => el.opacity(0.5))
      .child(div().min_w(0).truncate().font_semibold().child(name(this.root)))
      .child(icon("chevron-down", 12).text_color(th.muted));
    const row = root => {
      const active = root === this.root;
      return h_flex().id("repo-" + root).h(28).flex_none().px(7).gap(6).items_center().rounded(4)
        .cursor_pointer().when(active, el => el.bg(th.selected)).hover(s => s.bg(th.hover)).tooltip(root)
        .on_click((_e, cx) => this.setRepository(root, cx))
        .child(div().flex_1().min_w(0).truncate().child(name(root)))
        .when(root === this.reviewRoot, el => el.child(div().text_size(11).text_color(th.dim).child(t("repositoryRoot"))))
        .when(active, el => el.child(icon("check", 13).text_color(th.accent)));
    };
    return Popover.new("repositories").open(this.repoMenuOpen)
      .on_open_change((open, cx) => { this.repoMenuOpen = open && !this.busy; cx.notify(); }).trigger(trigger)
      .when(this.repoMenuOpen, el => el.content(v_flex().id("repo-options").w(240).max_h(300).p(4)
        .overflow_y_scrollbar().rounded(6).border_1().border_color(th.border).bg(th.popover).shadow_sm()
        .children(this.repositories.map(row))));
  }

  branchPicker(th) {
    if (!this.branch) return icon("git-branch", 14).text_color(th.muted);
    const selected = this.selectedBranch;
    const trigger = h_flex().id("browse-branch").h(28).max_w(220).px(6).gap(6).items_center().rounded(5)
      .cursor_pointer().hover(s => s.bg(th.hover)).tooltip(t("browseBranch"))
      .child(icon("git-branch", 14).text_color(th.muted))
      .child(div().min_w(0).truncate().font_semibold().child(selected?.name ?? this.branch))
      .child(icon("chevron-down", 12).text_color(th.muted));
    const row = branch => {
      const active = branch?.ref === selected?.ref, name = branch?.name ?? this.branch;
      return h_flex().id("browse-" + (branch?.ref ?? "HEAD")).h(28).flex_none().px(7).gap(6).items_center().rounded(4)
        .cursor_pointer().when(active, el => el.bg(th.selected)).hover(s => s.bg(th.hover)).tooltip(name)
        .on_click((_e, cx) => { this.setBranchMenu(false, cx); this.setTab(this.tab, cx, branch); })
        .child(div().flex_1().min_w(0).truncate().child(name))
        .when(!branch, el => el.child(div().text_size(11).text_color(th.dim).child(t("branchCurrent"))))
        .when(active, el => el.child(icon("check", 13).text_color(th.accent)));
    };
    return Popover.new("history-branches").open(this.branchMenuOpen)
      .on_open_change((open, cx) => this.setBranchMenu(open, cx)).trigger(trigger)
      .when(this.branchMenuOpen, el => el.content(v_flex().id("branch-options").w(280).max_h(300).p(4)
        .overflow_y_scrollbar().rounded(6).border_1().border_color(th.border).bg(th.popover).shadow_sm()
        .when(Boolean(this.branches), list => list.child(row(null)).children(this.branches.map(row)))
        .when(!this.branches, list => list.child(div().p(6).text_color(this.branchError ? th.ansi1 : th.dim)
          .child(this.branchError ?? t("loadingBranches"))))));
  }

  settingsMenu(th) {
    const trigger = h_flex().id("diff-settings-trigger").size(28).flex_none().items_center().justify_center().rounded(5)
      .cursor_pointer().tooltip(t("settings")).text_color(th.muted)
      .when(this.settingsMenuOpen, el => el.bg(th.selected).text_color(th.foreground))
      .hover(s => s.bg(th.hover).text_color(th.foreground)).child(icon("settings", 16));
    return Popover.new("diff-settings").anchor("top_right").open(this.settingsMenuOpen)
      .on_open_change((open, cx) => { this.settingsMenuOpen = open; cx.notify(); }).trigger(trigger)
      .when(this.settingsMenuOpen, el => el.content(v_flex().w(156).p(4).rounded(6).border_1().border_color(th.border)
        .bg(th.popover).shadow_sm()
        .child(Checkbox.new("wrap-lines").checked(this.wrap).on_change((value, cx) => this.setWrap(value, cx))
          .flex().items_center().gap(8).h(28).px(7).rounded(4).cursor_pointer().text_color(th.foreground)
          .hover(s => s.bg(th.hover))
          .child(div().size(14).flex_none().flex().items_center().justify_center().rounded(3)
            .border_1().border_color(this.wrap ? th.solid : th.input).bg(this.wrap ? th.solid : th.background)
            .when(this.wrap, el => el.child(icon("check", 11).text_color(th.solid_foreground))))
          .child(t("wrapLines")))));
  }

  render() {
    const th = theme();
    shared("2code.locale");
    const seg = (id, label, on, click, glyph) => h_flex().id(id).h(26).px(9).gap(5).items_center().rounded(5).cursor_pointer().text_size(12)
      .bg(on ? th.background : th.raised).text_color(on ? th.foreground : th.dim).when(on, (e) => e.shadow_sm())
      .on_click(click).when(Boolean(glyph), (e) => e.child(icon(glyph, 13))).child(label);
    const f = this.file;
    return v_flex().id("diff-dialog").size_full().bg(th.popover).text_color(th.foreground).text_size(13)
      .track_focus(this.handle)
      // Only clicks within the review should dismiss the caret. The tab bar is outside it.
      .on_mouse_down("left", (_e, cx) => this.dismissCaret(cx))
      .on_key_down((e, cx) => {
        if (["ctrl-c", "cmd-c", "ctrl-insert"].includes(e.keystroke)) {
          if (!this.copySelection(cx)) return;
        } else if (e.keystroke === "ctrl-f" && (this.findOpen || this.file)) {
          if (!e.is_held) this.setFind(!this.findOpen, cx);
        } else if (e.keystroke === "escape" && this.findOpen) this.setFind(false, cx);
        else return;
        cx.stop_propagation();
      })
      .child(h_flex().h(46).flex_none().px(14).gap(10).items_center().border_b(1).border_color(th.border)
        .when(this.repositories.length > 1 || this.root !== this.reviewRoot, el => el.child(this.repositoryPicker(th)))
        .child(this.branchPicker(th))
        .child(h_flex().ml(8).p(3).gap(2).rounded(7).bg(th.raised)
          .child(seg("tab-changes", t("changes"), this.tab === "changes", (_e, cx) => this.setTab("changes", cx), "git-compare"))
          .child(seg("tab-history", t("history"), this.tab === "history", (_e, cx) => this.setTab("history", cx), "clock")))
        .child(div().flex_1())
        .child(h_flex().p(3).gap(2).rounded(7).bg(th.raised)
          .child(seg("context-changes", t("changesOnly"), !this.fullFile, (_e, cx) => this.setContext(false, cx)))
          .child(seg("context-full", t("fullFile"), this.fullFile, (_e, cx) => this.setContext(true, cx))))
        .child(h_flex().p(3).gap(2).rounded(7).bg(th.raised)
          .child(seg("v-unified", t("unified"), this.view === "unified", (_e, cx) => { this.setView("unified"); cx.notify(); }, "rows"))
          .child(seg("v-split", t("split"), this.view === "split", (_e, cx) => { this.setView("split"); cx.notify(); }, "columns")))
        .child(this.settingsMenu(th)))
      .child(h_flex().flex_1().min_h(0)
        .child(v_flex().w(360).flex_none().h_full().border_r(1).border_color(th.border)
          .child(this.tab === "changes" ? this.changesList(th) : this.historyList(th)))
        .child(v_flex().flex_1().min_w(0).h_full()
          .when(Boolean(f), (el) => el.child(h_flex().h(36).flex_none().px(12).gap(8).items_center().border_b(1).border_color(th.border)
            .child(badge(f.status, th)).child(this.filePath(f, th)).child(div().flex_1())
            .when(f.staged != null, el => el.child(div().flex_none().text_size(11).text_color(th.muted).child(t(f.staged ? "stagedChanges" : "changes"))))
            .child(div().text_size(11).text_color(th.ansi2).child(`+${f.add}`)).child(div().text_size(11).text_color(th.ansi1).child(`-${f.del}`))))
          .when(this.findOpen, el => el.child(this.findBar(th)))
          .child(this.diffBody(th))))
      .when(Boolean(this.error || this.actionError), (el) => el.child(div().px(14).py(8).border_t(1).border_color(th.border).text_size(12).text_color(th.ansi1).child(this.error || this.actionError)));
  }
}
