"""Keep the installed Windows copy of Git Review in sync with this checkout."""

import argparse
import errno
import msvcrt
import os
from pathlib import Path
import stat
import sys
import tempfile
import time


SOURCE = Path(__file__).resolve().parents[1] / "mods" / "git-review"
TARGET = Path.home() / ".config" / "herdr-app" / "mods" / "git-review"
LOCK_PATH = Path(tempfile.gettempdir()) / "herdr-git-review-sync.lock"
STOP_REQUEST = LOCK_PATH.with_suffix(".stop")


def inventory(root):
    if root.resolve(strict=True) != root:
        raise ValueError(f"Expected a regular directory at {root}")
    files = {}
    directories = set()
    pending = [root]
    while pending:
        for path in pending.pop().iterdir():
            relative = path.relative_to(root)
            if path.name == "gpui-kit.d.ts" or relative.parts[0] in {".cache", "jsconfig.json"}:
                continue
            info = path.lstat()
            if info.st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT:
                raise ValueError(f"Cannot mirror a linked file or directory: {path}")
            if stat.S_ISDIR(info.st_mode):
                directories.add(relative)
                pending.append(path)
            else:
                files[relative] = path.read_bytes()
    return files, directories


def sync():
    files, directories = inventory(SOURCE)
    if not {Path("main.js"), Path("mod.json")} <= files.keys():
        raise ValueError("Waiting for the source mod and manifest")
    installed, folders = inventory(TARGET)
    changed = False
    for relative in installed.keys() - files.keys():
        (TARGET / relative).unlink()
        changed = True
    for relative in sorted(folders - directories, key=lambda p: len(p.parts), reverse=True):
        try:
            (TARGET / relative).rmdir()
            changed = True
        except OSError as error:
            if error.errno != errno.ENOTEMPTY:
                raise
    for relative in sorted(directories - folders, key=lambda p: len(p.parts)):
        (TARGET / relative).mkdir()
        changed = True
    for relative, content in files.items():
        if installed.get(relative) == content:
            continue
        dest = TARGET / relative
        staged = tempfile.NamedTemporaryFile(dir=dest.parent, delete=False)
        try:
            with staged:
                staged.write(content)
            os.replace(staged.name, dest)
        finally:
            Path(staged.name).unlink(missing_ok=True)
        changed = True
    if changed:
        # Herdr 0.1.20 checks modification times at the top level of the mod.
        (TARGET / "main.js").touch(exist_ok=True)


def claim_watcher(lock):
    lock.seek(0)
    try:
        msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
    except PermissionError:
        return False
    return True


def stop(lock):
    if claim_watcher(lock):
        print("Git Review sync is already stopped.")
        return
    deadline = time.monotonic() + 15
    while time.monotonic() < deadline:
        STOP_REQUEST.touch()
        time.sleep(0.1)
        if claim_watcher(lock):
            STOP_REQUEST.unlink(missing_ok=True)
            print("Git Review sync stopped.")
            return
    sys.exit("Timed out waiting for Git Review sync to stop.")


def watch():
    STOP_REQUEST.unlink(missing_ok=True)
    previous_error = None
    while not STOP_REQUEST.exists():
        try:
            sync()
            previous_error = None
        except (OSError, ValueError) as error:
            if str(error) != previous_error:
                print(error, file=sys.stderr, flush=True)
                previous_error = str(error)
        time.sleep(0.75)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--once", action="store_true", help="sync the installed mod once and exit")
    modes.add_argument("--stop", action="store_true", help="stop the running Git Review watcher")
    args = parser.parse_args()
    try:
        with LOCK_PATH.open("a+b") as lock:
            if args.stop:
                stop(lock)
            elif not claim_watcher(lock):
                sys.exit("Another Git Review sync is already running")
            elif args.once:
                sync()
                print("Installed Git Review matches the project copy.")
            else:
                watch()
    except (OSError, ValueError) as error:
        sys.exit(str(error))
    except KeyboardInterrupt:
        sys.exit(130)
