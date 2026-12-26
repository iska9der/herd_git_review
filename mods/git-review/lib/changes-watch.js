import { watchFolder } from "herdr";

const POLL_INTERVAL = 10000;

// Herdr can report extended Windows paths (\\?\C:\... or \\?\UNC\server\share).
// Git uses drive letters or UNC paths with forward slashes.
function normalize(path) {
  if (!/^(?:[a-z]:[\\/]|\\\\|\/\/)/i.test(path)) return path;
  return path.replace(/\\/g, "/").toLowerCase().replace(/^\/\/\?\/unc\//, "//").replace(/^\/\/\?\//, "");
}

export class ChangesWatch {
  constructor(root, on, cx, refresh) {
    this.root = root;
    this.base = normalize(root).replace(/\/$/, "");
    this.paths = new Set();
    if (on) {
      this.pollAt = Date.now() + POLL_INTERVAL;
      return;
    }
    cx.spawn(async cx => {
      while (!this.closed) {
        let paths;
        try {
          this.pending = watchFolder(root);
          paths = await this.pending;
        } catch {
          // Use the focus timer for remote or unsupported filesystems.
          this.pollAt = Date.now() + POLL_INTERVAL;
          return;
        }
        if (this.closed) return;
        if (!this.record(paths)) continue;
        this.timer?.cancel();
        this.ready = false;
        this.timer = cx.timer.after(1000, cx => {
          this.ready = true;
          refresh(cx);
        });
      }
    });
  }

  record(paths) {
    let changed = false;
    for (const raw of paths) {
      const path = normalize(raw);
      const relative = path.startsWith(this.base + "/") ? path.slice(this.base.length + 1) : "";
      if (/^\.git\/(?:objects\/|logs\/|.*\.lock$)/.test(relative)) continue;
      changed = true;
      // A root event means Herdr coalesced a batch. Git metadata can affect every diff.
      if (!relative || /^\.git(\/|$)/.test(relative) || this.paths.size >= 512) {
        this.all = true;
      } else if (!this.all) this.paths.add(path);
    }
    return changed;
  }

  take() {
    if (this.pollAt && Date.now() >= this.pollAt) {
      this.pollAt = Date.now() + POLL_INTERVAL;
      return () => true;
    }
    if (!this.ready) return null;
    // Keep later events separate while Git processes this batch.
    const { paths, all } = this;
    this.paths = new Set();
    this.ready = this.all = false;
    return path => all || paths.has(normalize(this.base + "/" + path));
  }

  close() {
    this.closed = true;
    this.timer?.cancel();
    this.pending?.cancel();
  }
}
