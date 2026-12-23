function compare(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

// Herdr's JS runtime has no Intl.Collator. Compare digit runs by magnitude
// without converting potentially long numbers to floating point.
function compareNames(a, b) {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    let left = a[i], right = b[i];
    if (left === right) continue;
    if (/^\d/.test(left) && /^\d/.test(right)) {
      left = left.replace(/^0+/, "");
      right = right.replace(/^0+/, "");
      if (left.length !== right.length) return left.length - right.length;
    }
    if (left !== right) return compare(left, right);
  }
  return a.length - b.length;
}

function comparePaths(a, b) {
  for (let i = 0; i < Math.min(a.dirs.length, b.dirs.length); i++) {
    const order = compare(a.dirs[i], b.dirs[i]);
    if (order) return order;
  }
  // Within a directory, list its own files before descending into subdirectories.
  return a.dirs.length - b.dirs.length || compareNames(a.name, b.name) || compare(a.file.path, b.file.path);
}

const changedLines = file => file.add + file.del;

// Keep the Git results intact and compute the sort keys only once per file.
export function sortFiles(files, key = "path") {
  const entries = files.map(file => {
    const dirs = file.path.toLowerCase().split("/");
    const name = dirs.pop().match(/\d+|./gsu);
    return { file, dirs, name };
  });
  entries.sort((a, b) => {
    if (key === "name") return compareNames(a.name, b.name) || comparePaths(a, b);
    if (key === "status") return compare(a.file.status, b.file.status) || comparePaths(a, b);
    if (key === "changes") return changedLines(b.file) - changedLines(a.file) || comparePaths(a, b);
    return comparePaths(a, b);
  });
  return entries.map(entry => entry.file);
}
