# Git Review for Herdr

Git Review opens a diff viewer over your current Herdr terminal. You can inspect uncommitted changes, compare file revisions in a commit, and collect line-specific review comments to paste into a coding agent.

![Git Review showing the old and new versions of a file side by side](preview.png)

## Installation

1. Copy the [git-review folder](mods/git-review) into `~/.config/herdr-app/mods/` so that the manifest is at `~/.config/herdr-app/mods/git-review/mod.json`.
2. In `~/.config/herdr-app/keys.json`, add `"ctrl-shift-g": "mod.open:git-review"` to the existing `global` object. If the file does not exist, copy the [supplied keys.json](keys.json). Choose another shortcut if you already use Ctrl+Shift+G.
3. Open a Herdr terminal in a Git repository and press **Ctrl+Shift+G** to open Git Review. Press the shortcut again to close it.

To check the mod from the root of this package, run `herdr-app check mods/git-review`.

## Reviewing changes

- **Changes** lists files with uncommitted changes. Click a file to read its diff. Use the checkboxes to choose which files to commit, enter a summary, and click **Commit**. You can also discard a file's changes or push outgoing commits to the configured remote.
- **History** lets you inspect a past commit. Select the commit, then select one of its changed files to compare the versions before and after that commit.
- **Unified** shows additions and deletions together. **Split** places the old and new versions side by side. Choose **Changes only** to focus on edits or **Full file** to read the surrounding code. In **Full file**, click a marker on the minimap to jump to a change.
- To leave feedback, select a line or range in the diff, enter a comment, and click **Add Comment**. Open **Review** and choose **Copy for Agent** to copy the comments with their file paths, line ranges, and diff excerpts.

## Credits

Git Review is adapted from the original **2code** diff panel by **AkaraChen**, based on revision `32260e7`. [Original 2code project](https://github.com/AkaraChen/2code)

The changes panel includes code from the Herdr project's built-in mods, and the icons are from Lucide. See the [upstream notices](mods/git-review/NOTICE), [Herdr license](mods/git-review/LICENSE-Herdr.txt), and [Lucide license](mods/git-review/icons/LICENSE-Lucide.txt).
