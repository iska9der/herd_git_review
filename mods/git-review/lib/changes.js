// Git work shared by the Changes panel and the diff dialog: what changed,
// a file's diff, commits, discard, push, history. Parts of the status and diff
// reading come from Herdr's shipped `changes` mod (Apache-2.0, see ../NOTICE).
import { exec, readTextFile, appHome } from "herdr";
import * as fs from "fs/promises";
import { git, READ } from "./git.js";

export const countLines = (text) => (text ? text.split("\n").length - Number(text.endsWith("\n")) : 0);

// Match only tabs. Scanning for a prefix before each tab made long lines quadratic.
function untab(text) {
  if (!text.includes("\t")) return text;
  let extra = 0;
  return text.replace(/\t/g, (_, offset) => {
    const spaces = 4 - (offset + extra) % 4;
    extra += spaces - 1;
    return " ".repeat(spaces);
  });
}

const IMAGE = /\.(png|jpe?g|gif|webp|svg|bmp|ico)$/i;
export const isImage = (path) => IMAGE.test(path);

function numstat(output) {
  const stats = new Map(), parts = output.split("\0");
  for (let i = 0; i < parts.length; i++) {
    const match = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(parts[i]);
    if (!match) continue;
    const [, a, d, path] = match;
    // With -z a rename has an empty path followed by the old and new names.
    const name = path || parts[(i += 2)];
    if (name) stats.set(name, { add: Number(a) || 0, del: Number(d) || 0, binary: a === "-" });
  }
  return stats;
}

// Porcelain XY describes two independent diffs. The same path can occur in both.
export async function readChanges(root, on, limit = 1000) {
  const run = (args) => exec("git", [...READ, ...args], { cwd: root, on });
  const flags = ["--numstat", "-z", "--find-renames"];
  const [status, cached, working] = await Promise.all([
    run(["status", "--porcelain=v1", "-z", "--find-renames", "--untracked-files=all"]),
    run(["diff", "--cached", ...flags]), run(["diff", ...flags])
  ]);
  for (const result of [status, cached, working]) if (result.code !== 0) throw new Error(result.stderr);
  const indexStats = numstat(cached.stdout), workStats = numstat(working.stdout);
  const entries = status.stdout.split("\0");
  const staged = [], changes = [], paths = new Set();
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (!entry) continue;
    const xy = entry.slice(0, 2), path = entry.slice(3);
    paths.add(path);
    if (xy === "??") {
      const add = changes.length < Math.min(limit, 200)
        ? countLines(await readTextFile(`${root}/${path}`, { on }).catch(() => "")) : 0;
      changes.push({ path, staged: false, status: "U", fresh: true, add, del: 0 });
      continue;
    }
    if (xy.includes("U") || xy === "AA" || xy === "DD") {
      changes.push({ path, staged: false, status: "!", conflict: true, add: 0, del: 0 });
      continue;
    }
    const from = /[RC]/.test(xy) ? entries[++i] : undefined;
    for (const [side, code] of [xy[0], xy[1]].entries()) {
      if (code === " ") continue;
      const target = side === 0 ? staged : changes;
      const stats = side === 0 ? indexStats : workStats;
      target.push({ path, staged: side === 0, status: code, from: code === "R" ? from : undefined,
        ...(stats.get(path) ?? { add: 0, del: 0 }) });
    }
  }
  return { files: [...staged.slice(0, limit), ...changes.slice(0, limit)], fileCount: paths.size,
    stagedCount: staged.length, changeCount: changes.length, conflicts: changes.some(f => f.conflict) };
}

// A changed file's unified diff lines (from the first hunk), or a note.
const contextFlag = full => full ? "--unified=1000000000" : "--unified=0";

function contextRows(text) {
  if (text == null) return { note: "unreadable" };
  if (text.includes("\0")) return { note: "binary" };
  return { lines: text ? ["@@ -1 +1 @@", ...text.replace(/\n$/, "").split("\n").map(line => " " + line)] : [] };
}

const filePaths = file => file.from ? [file.from, file.path] : [file.path];

export async function fileDiff(root, on, file, full = false) {
  if (file.fresh) {
    const text = await readTextFile(`${root}/${file.path}`, { on }).catch(() => null);
    if (text === null) return { note: "unreadable" };
    if (text.includes("\0")) return { note: "binary" };
    const lines = text ? text.replace(/\n$/, "").split("\n") : [];
    return { lines: [`@@ -0,0 +1,${lines.length} @@`, ...lines.map(line => "+" + line)] };
  }
  const side = file.staged ? ["--cached"] : file.conflict ? ["--ours"] : [];
  const r = await exec("git", [...READ, "--literal-pathspecs", "diff", ...side, contextFlag(full), "--find-renames", "--no-ext-diff", "--no-textconv", "--no-color", "--", ...filePaths(file)], { cwd: root, on });
  if (r.code !== 0) throw new Error(r.stderr);
  const diff = hunks(r.stdout, file.binary);
  if (full && diff.note === "empty" && file.status !== "D") {
    if (!file.staged) return contextRows(await readTextFile(`${root}/${file.path}`, { on }));
    const blob = await exec("git", ["cat-file", "blob", ":" + file.path], { cwd: root, on });
    return contextRows(blob.code === 0 ? blob.stdout : null);
  }
  return diff;
}

// Compare a commit to its parent, or two explicit revisions for a branch review.
export async function commitFileDiff(root, on, hash, file, full = false, base = null) {
  const paths = file.from ? [file.from, file.path] : [file.path];
  const revisions = base ? ["diff", base, hash] : ["show", hash, "--format="];
  const r = await exec("git", [...READ, ...revisions, contextFlag(full), "--find-renames", "--no-ext-diff", "--no-textconv", "--no-color", "--", ...paths], { cwd: root, on });
  if (r.code !== 0) throw new Error(r.stderr);
  const diff = hunks(r.stdout, file.binary);
  if (full && diff.note === "empty" && file.status !== "D") {
    const blob = await exec("git", ["cat-file", "blob", hash + ":" + file.path], { cwd: root, on });
    return contextRows(blob.code === 0 ? blob.stdout : null);
  }
  return diff;
}

function hunks(text, binary) {
  const all = text.replace(/\n$/, "").split("\n"), first = all.findIndex((l) => l.startsWith("@@"));
  if (first < 0) return { note: binary || /^Binary files /m.test(text) ? "binary" : "empty" };
  return { lines: all.slice(first) };
}

// Unified rows: { kind: "@" | "+" | "-" | " ", old?, new?, text }.
export function unifiedRows(lines) {
  let o = 0, n = 0;
  return lines.map((line) => {
    const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line);
    if (m) { o = +m[1]; n = +m[2]; return { kind: "@", text: line }; }
    const kind = line[0], text = untab(line.slice(1));
    if (kind === "-") return { kind, old: o++, text };
    if (kind === "+") return { kind, new: n++, text };
    if (kind === " ") return { kind, old: o++, new: n++, text };
    return { kind: "", text: line };
  });
}

// Side-by-side rows: removed lines pair with the added lines after them.
export function splitRows(rows) {
  const out = [];
  let minus = [], plus = [];
  const flush = () => {
    for (let i = 0; i < Math.max(minus.length, plus.length); i++) out.push({ left: minus[i] ?? null, right: plus[i] ?? null });
    minus = []; plus = [];
  };
  for (const r of rows) {
    if (r.kind === "-") minus.push(r);
    else if (r.kind === "+") plus.push(r);
    else { flush(); out.push(r.kind === "@" || r.kind === "" ? { hunk: r } : { left: r, right: r }); }
  }
  flush();
  return out;
}

async function writeGit(root, on, args) {
  const r = await exec("git", ["--literal-pathspecs", ...args], { cwd: root, on });
  if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim());
}

export function stage(root, on, file) {
  return writeGit(root, on, ["add", "-A", "--", ...(file ? filePaths(file) : ["."])]);
}

export function unstage(root, on, file) {
  // Path-limited reset leaves the working tree alone, including before the first commit.
  return writeGit(root, on, ["reset", "-q", "--", ...(file ? filePaths(file) : ["."])]);
}

export function commit(root, on, summary, body) {
  return writeGit(root, on, ["commit", "-m", summary, ...(body ? ["-m", body] : [])]);
}

export function discard(root, on, file) {
  if (file.staged || file.conflict) throw new Error("Cannot discard an index entry");
  return writeGit(root, on, file.fresh
    ? ["clean", "-f", "--", file.path]
    : ["restore", "--worktree", "--", file.path]);
}

// How far the branch is ahead of its upstream (or of every remote when it has none).
export async function ahead(root, on) {
  const up = await git(root, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"], on);
  const r = await git(root, ["rev-list", "--count", ...(up.ok ? ["@{u}..HEAD"] : ["HEAD", "--not", "--remotes"])], on);
  return { count: r.ok ? Number(r.out) || 0 : 0, upstream: up.ok ? up.out : null };
}

export async function push(root, on, upstream) {
  const r = await exec("git", upstream ? ["push"] : ["push", "-u", "origin", "HEAD"], { cwd: root, on, timeout: 300_000 });
  if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim());
}

export async function listBranches(root, on) {
  const r = await git(root, ["for-each-ref", "--format=%(refname)%09%(refname:short)%09%(symref)", "refs/heads/", "refs/remotes/"], on);
  if (!r.ok) throw new Error(r.err);
  return r.out.split(/\r?\n/).filter(Boolean).map(line => line.split("\t"))
    .filter(([ref, , symref]) => !(symref && ref.startsWith("refs/remotes/")))
    .map(([ref, name]) => ({ ref, name }));
}

// A checked-out local branch owns its index and files. Other refs have only commits.
export async function readBranchChanges(root, on, ref) {
  if (ref.startsWith("refs/heads/")) {
    const list = await git(root, ["worktree", "list", "--porcelain", "-z"], on);
    if (!list.ok) throw new Error(list.err);
    for (const record of list.out.split("\0\0")) {
      const fields = record.split("\0");
      if (!fields.includes("branch " + ref) || fields.some(field => field.startsWith("prunable"))) continue;
      const path = fields[0].slice("worktree ".length);
      return { root: path, ...await readChanges(path, on) };
    }
  }
  const [tip, head] = await Promise.all([
    git(root, ["rev-parse", "--verify", ref + "^{commit}"], on),
    git(root, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], on)
  ]);
  if (!tip.ok) throw new Error(tip.err);
  if (!head.ok && head.err) throw new Error(head.err);
  let base = null;
  if (head.ok) {
    const ancestor = await exec("git", ["merge-base", head.out, tip.out], { cwd: root, on });
    if (ancestor.code === 0) base = ancestor.stdout.trim();
    else if (ancestor.code !== 1) throw new Error(ancestor.stderr || ancestor.stdout);
  }
  const files = base ? await commitFiles(root, on, tip.out, base) : [];
  return { root, files, comparison: { base, tip: tip.out } };
}

// The last commits: [{ hash, short, subject, author, when }].
export async function history(root, on, ref = "HEAD", count = 200) {
  const r = await git(root, ["log", `-${count}`, "--format=%H%x1f%h%x1f%s%x1f%an%x1f%cr", ref, "--"], on);
  if (!r.ok) {
    if (ref === "HEAD") return []; // The current branch may have no commits yet.
    throw new Error(r.err);
  }
  return r.out.split("\n").filter(Boolean).map((l) => { const [hash, short, subject, author, when] = l.split("\x1f"); return { hash, short, subject, author, when }; });
}

// A commit's files: [{ path, from?, status, add, del, binary }].
export async function commitFiles(root, on, hash, base = null) {
  const revisions = base ? ["diff", base, hash] : ["show", hash, "--format="];
  const [names, nums] = await Promise.all(["--name-status", "--numstat"].map(format =>
    git(root, [...revisions, format, "--find-renames", "-z", "--"], on)));
  if (!names.ok || !nums.ok) throw new Error(names.err || nums.err);
  const stats = numstat(nums.out);
  const out = [], parts = names.out.split("\0").filter((x) => x !== "");
  for (let i = 0; i < parts.length; i++) {
    const code = parts[i];
    if (!/^[A-Z]/.test(code)) continue;
    const status = code[0];
    if (status === "R" || status === "C") {
      const from = parts[++i], path = parts[++i];
      out.push({ path, from, status: "R", ...(stats.get(path) ?? { add: 0, del: 0 }) });
    } else {
      const path = parts[++i];
      out.push({ path, status: status === "A" || status === "D" ? status : "M", ...(stats.get(path) ?? { add: 0, del: 0 }) });
    }
  }
  return out;
}

// For image diffs: writes the old (HEAD or a commit's parent) and new versions
// into the mod's hidden cache and returns paths for image(). This computer only.
export async function imageVersions(root, cacheDir, cacheRel, file, rev = "HEAD", next = null) {
  if (file.staged) next = "";
  else if (file.staged === false) rev = "";
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const ext = file.path.split(".").pop();
  const before = `${cacheDir}/${id}-a.${ext}`, after = `${cacheDir}/${id}-b.${ext}`;
  await exec("mkdir", ["-p", cacheDir]);
  const out = {};
  if (file.status !== "A" && !file.fresh) {
    const r = await exec("sh", ["-c", 'git show "$1:$2" > "$3"', "x", rev, file.from ?? file.path, before], { cwd: root });
    if (r.code === 0) out.before = `${cacheRel}/${id}-a.${ext}`;
  }
  if (file.status !== "D") {
    const r = next != null
      ? await exec("sh", ["-c", 'git show "$1:$2" > "$3"', "x", next, file.path, after], { cwd: root })
      : await exec("cp", [`${root}/${file.path}`, after]);
    if (r.code === 0) out.after = `${cacheRel}/${id}-b.${ext}`;
  }
  return out;
}

// An image's pixel size from its header (PNG, GIF, JPEG), or null.
export async function imageSize(rel) {
  let b;
  try { b = await fs.readFile(`${appHome()}/${rel}`); } catch { return null; }
  if (b.length > 24 && b[0] === 0x89 && b[1] === 0x50) return { w: (b[16] << 24 | b[17] << 16 | b[18] << 8 | b[19]) >>> 0, h: (b[20] << 24 | b[21] << 16 | b[22] << 8 | b[23]) >>> 0 };
  if (b.length > 10 && b[0] === 0x47 && b[1] === 0x49) return { w: b[6] | b[7] << 8, h: b[8] | b[9] << 8 };
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i + 9 < b.length;) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1], len = b[i + 2] << 8 | b[i + 3];
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { w: b[i + 7] << 8 | b[i + 8], h: b[i + 5] << 8 | b[i + 6] };
      i += 2 + len;
    }
  }
  return null;
}

// Scales a size into a box, keeping its shape; unknown sizes get the box.
export function fit(size, maxW, maxH) {
  if (!size?.w || !size?.h) return { w: maxW, h: maxH };
  const k = Math.min(1, maxW / size.w, maxH / size.h);
  return { w: Math.max(1, Math.round(size.w * k)), h: Math.max(1, Math.round(size.h * k)) };
}
