import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { exec } from "./fixtures/herdr.mjs";

const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === "herdr") return { url: new URL("./fixtures/herdr.mjs", import.meta.url).href, shortCircuit: true };
    return next(name, context);
  }
});
const { readChanges, fileDiff, stage, unstage, discard, commit } = await import("../mods/git-review/lib/changes.js");
hooks.deregister();

async function repository(t) {
  const root = await mkdtemp(join(tmpdir(), "review-staging-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const run = (command, args, { cwd }) => {
    assert.equal(cwd, root);
    const { status, stdout, stderr } = spawnSync(command, [
      "-c", "user.name=Review", "-c", "user.email=review@example.invalid", "-c", "commit.gpgSign=false",
      "-c", "core.autocrlf=false", ...args
    ], { cwd, encoding: "utf8" });
    return { code: status, stdout, stderr };
  };
  exec.mock.mockImplementation(run);
  t.after(() => { exec.mock.restore(); exec.mock.resetCalls(); });
  const git = (...args) => {
    const result = run("git", args, { cwd: root });
    assert.equal(result.code, 0, result.stderr);
    return result.stdout;
  };
  git("init", "-q");
  return { root, git, write: (path, text) => writeFile(join(root, path), text) };
}

test("A partially staged file has two diffs and commit uses the index only", async t => {
  const { root, git, write } = await repository(t);
  await write("file", "base\n");
  await stage(root);
  await commit(root, null, "base");
  await write("file", "staged\n");
  await stage(root, null, { path: "file" });
  await write("file", "staged\nextra\n");
  const { files, stagedCount, changeCount } = await readChanges(root);
  assert.deepEqual([stagedCount, changeCount], [1, 1]);
  assert.deepEqual(files.map(f => [f.path, f.staged, f.add, f.del]), [["file", true, 1, 1], ["file", false, 1, 0]]);
  const diff = async file => (await fileDiff(root, null, file)).lines.slice(1);
  assert.deepEqual(await diff(files[0]), ["-base", "+staged"]);
  assert.deepEqual(await diff(files[1]), ["+extra"]);
  await commit(root, null, "only staged", "details");
  assert.equal(git("show", "HEAD:file"), "staged\n");
  assert.deepEqual(await diff(files[1]), ["+extra"]);
});

test("Discard restores the index, and unstage preserves edits before the first commit", async t => {
  const { root, git, write } = await repository(t);
  await write("file", "in index\n");
  await stage(root);
  await write("file", "on disk\n");
  const { files } = await readChanges(root);
  assert.deepEqual((await fileDiff(root, null, files[0])).lines.slice(1), ["+in index"]);
  assert.throws(() => discard(root, null, files[0]));
  await discard(root, null, files[1]);
  assert.equal(await readFile(join(root, "file"), "utf8"), "in index\n");
  assert.equal(git("show", ":file"), "in index\n");
  await write("file", "another edit\n");
  await unstage(root, null, files[0]);
  const { files: [fresh] } = await readChanges(root);
  assert.equal(fresh.status, "U");
  assert.equal(fresh.fresh, true);
  assert.deepEqual((await fileDiff(root, null, fresh)).lines.slice(1), ["+another edit"]);
});

test("Unstaging a rename resets both names without discarding later edits", async t => {
  const { root, git, write } = await repository(t);
  await write("old", "original\n");
  await stage(root);
  await commit(root, null, "base");
  git("mv", "old", "new");
  await write("new", "edited\n");
  const { files: [index, work] } = await readChanges(root);
  assert.deepEqual([index.status, index.from, index.path], ["R", "old", "new"]);
  assert.deepEqual([work.status, work.from, work.path], ["M", undefined, "new"]);
  assert.deepEqual((await fileDiff(root, null, index, true)).lines.slice(1), [" original"]);
  assert.deepEqual((await fileDiff(root, null, work)).lines.slice(1), ["-original", "+edited"]);
  await unstage(root, null, index);
  assert.equal(git("diff", "--cached"), "");
  assert.equal(await readFile(join(root, "new"), "utf8"), "edited\n");
});

test("Per-file operations treat brackets literally and bulk operations cover the whole tree", async t => {
  const { root, git, write } = await repository(t);
  await write("a.txt", "a\n");
  await write("[a].txt", "literal\n");
  const file = { path: "[a].txt", fresh: true };
  await stage(root, null, file);
  assert.equal(git("ls-files"), "[a].txt\n");
  await stage(root);
  assert.equal((await readChanges(root)).stagedCount, 2);
  await unstage(root);
  assert.equal(git("ls-files"), "");
  await discard(root, null, file);
  assert.equal(await readFile(join(root, "a.txt"), "utf8"), "a\n");
  await assert.rejects(readFile(join(root, file.path)), { code: "ENOENT" });
});
