import { spaces, panes, focused, exec } from "herdr";

// Reads write nothing under .git, so a folder watch never feeds itself.
export const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false"];

export async function git(cwd, args, on, timeout) {
  const r = await exec("git", args, { cwd, on, ...(timeout ? { timeout } : {}) });
  return { ok: r.code === 0, out: (r.stdout ?? "").trim(), err: (r.stderr || r.stdout || "").trim() };
}

// Where a space is now: its first terminal's live folder, else where it was made.
export function place(space, all = panes()) {
  if (!space) return null;
  const tabs = new Set((space.tabs ?? []).map((t) => t.id));
  return all.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || space.folder || null;
}

// The repo a folder belongs to: its main checkout, this checkout's root and name.
export async function repoOf(folder, on) {
  if (!folder) return null;
  const r = await git(folder, ["rev-parse", "--path-format=absolute", "--git-common-dir", "--show-toplevel"], on);
  if (!r.ok) return null;
  const [common, top] = r.out.split("\n");
  const main = common.endsWith("/.git") ? common.slice(0, -5) : common;
  return { main, top, name: main.split("/").pop(), linked: main !== top };
}

// List just one level on the same machine as Git, including ignored folders
// and worktrees with a .git file. Keep paths out of the shell source.
export async function childRepositories(root, on) {
  const windows = /^(?:[a-z]:\/|\/\/)/i.test(root);
  const result = windows
    ? await exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `
        [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
        Get-ChildItem -LiteralPath . -Directory -Force | Where-Object {
          $_.Name -ne '.git' -and (Test-Path -LiteralPath (Join-Path $_.FullName '.git'))
        } | ForEach-Object { [Console]::Write($_.Name + [char]0) }
      `], { cwd: root, on })
    : await exec("sh", ["-c", `
        for dir in * .[!.]* ..?*; do
          [ "$dir" != .git ] && [ -e "$dir/.git" ] || continue
          printf '%s\\0' "$dir"
        done
      `], { cwd: root, on });
  if (result.code !== 0) throw new Error(result.stderr);
  const names = result.stdout.split("\0").filter(Boolean);
  const children = await Promise.all(names.map(async name => {
    const path = root.replace(/\/$/, "") + "/" + name;
    // Git can walk up to the parent if the marker is invalid or disappears.
    const repo = await repoOf(path, on).catch(() => null);
    return repo?.top === path ? path : null;
  }));
  return children.filter(Boolean).sort();
}

// The shown space, the focused folder there and its branch.
export function here() {
  const space = spaces().find((s) => s.active), f = focused();
  const pane = f?.pane ? panes().find((p) => p.pane === f.pane) : null;
  const cwd = pane?.cwd || f?.cwd || place(space) || null;
  // A file tab's pane has no branch: take the one its space's terminals report.
  const tabs = new Set((space?.tabs ?? []).map((t) => t.id));
  const branch = pane?.branch ?? panes().find((p) => tabs.has(p.tab) && p.branch)?.branch ?? space?.branch ?? null;
  return { space, cwd, on: space?.machine ?? null, branch };
}
