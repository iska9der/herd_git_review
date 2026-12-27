# Git Review for Herdr

Review diffs, stage files and browse commit history in a dedicated Herdr tab. Press **Ctrl+Shift+G** to switch between the review and your terminal. Each working tree keeps its own tab and reading position.

![Commit history and a side-by-side diff in Git Review](preview.png)

## Installation

1. Copy [`mods/git-review/`](mods/git-review) into `~/.config/herdr-app/mods/`. Keep the folder name `git-review`.
2. Add `"ctrl-shift-g": "mod.open:git-review"` to the `global` object in `~/.config/herdr-app/keys.json`. If the file doesn't exist, copy [keys.json](keys.json).
3. Open a Herdr terminal inside a Git repository and press **Ctrl+Shift+G**.

## Review and commit

**Changes** refreshes automatically. A file can appear twice if you edit it after staging. Open it under **Staged Changes** to see what the next commit will include, or under **Changes** to see your remaining edits.

- Hover over a file and click **+** to stage it or **−** to unstage it. Group buttons apply to the entire repository, including files beyond the 1,000 shown per group.
- Resolve conflicts marked **!** and stage each resolved file individually.
- Enter a summary and click **Commit**. If nothing is staged, Git Review asks before staging everything. Use **Push** to publish your commits.
- The undo arrow discards unstaged edits after confirmation. **For an untracked file (U), confirming deletion permanently removes the file.**

## Explore the repository

In **History**, choose a commit and then a file. Use the branch picker to inspect another branch without checking it out. Other branches are read-only.

| Task | Controls |
| --- | --- |
| Compare versions | **Unified** for inline changes or **Split** for side-by-side views |
| Wrap long lines | Open **Settings** (gear) → **Wrap lines**. Both **Split** columns wrap to their own width by default. Uncheck it to scroll horizontally |
| Read surrounding code | **Full file**. Switch back with **Changes only** |
| Jump to an edit | Click the minimap or drag to scroll |
| Search a file | **Ctrl+F**, then **Enter** or **Shift+Enter**. In Split, click the column to search |
| Copy a relative path | Click the path above the diff |

## Project

Git Review grew out of [AkaraChen’s 2code diff panel at `32260e7`](https://github.com/AkaraChen/2code/blob/32260e7496f162ff20a9f230de8de721b35a2853/mods/2code/parts/diff.js).

[Changelog](CHANGELOG.md) · [Third-party notices](mods/git-review/NOTICE) · [Herdr license](mods/git-review/LICENSE-Herdr.txt) · [Lucide license](mods/git-review/icons/LICENSE-Lucide.txt)
