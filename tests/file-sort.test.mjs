import assert from "node:assert/strict";
import test from "node:test";
import { sortFiles } from "../mods/git-review/lib/file-sort.js";

const paths = (files, key) => sortFiles(files, key).map(file => file.path);

test("Path lists files before nested directories and compares filename numbers naturally", () => {
  const files = [
    "src/File10.cs", "src/api/A.cs", "Z.md", "src/file2.cs",
    "docs/Z.md", "src/File.cs", "src/Z.cs", "src/api/handlers/A.cs"
  ].map(path => ({ path }));
  const expected = [
    "Z.md", "docs/Z.md", "src/File.cs", "src/file2.cs", "src/File10.cs",
    "src/Z.cs", "src/api/A.cs", "src/api/handlers/A.cs"
  ];
  assert.deepEqual(paths(files), expected);
  assert.deepEqual(paths(files, "unknown"), expected);
});

test("Name uses the current filename across folders and resolves ties by path", () => {
  const files = [
    { path: "src/part10.cs" }, { path: "test/Part2.cs" },
    { path: "src/Part2.cs" }, { path: "z/A.cs", from: "z/Z.cs" }
  ];
  assert.deepEqual(paths(files, "name"), ["z/A.cs", "src/Part2.cs", "test/Part2.cs", "src/part10.cs"]);
});

test("Status groups by badge and orders files within a group by path", () => {
  const files = [
    { path: "x", status: "R" }, { path: "y", status: "M" }, { path: "b", status: "M" },
    { path: "i", status: "D" }, { path: "a", status: "U" }, { path: "z", status: "A", fresh: true }
  ];
  assert.deepEqual(paths(files, "status"), ["z", "i", "b", "y", "x", "a"]);
});

test("Changes uses additions plus deletions, then path, without mutating Git results", () => {
  const files = Object.freeze([
    { path: "logo.png", binary: true, add: 0, del: 0 },
    { path: "b", add: 10, del: 0 },
    { path: "c", add: 0, del: 12 },
    { path: "a", add: 5, del: 5 }
  ]);
  const sorted = sortFiles(files, "changes");
  assert.deepEqual(sorted.map(f => f.path), ["c", "a", "b", "logo.png"]);
  assert.equal(sorted[0], files[2]);
});
