# Git Review changelog

Git Review started as a standalone adaptation of [AkaraChen’s 2code diff panel](https://github.com/AkaraChen/2code/blob/32260e7496f162ff20a9f230de8de721b35a2853/mods/2code/parts/diff.js). The baseline was [`32260e7`](https://github.com/AkaraChen/2code/commit/32260e7496f162ff20a9f230de8de721b35a2853) from December 2, 2026. This repository’s history begins with [`66e8dc3`](https://github.com/iska9der/herd_git_review/commit/66e8dc334f8a97ad9594315967f4443094874da8) on December 6.

## 2026-12-27

- Added **Settings** → **Wrap lines** for **Unified** and **Split**. Each column wraps to its own width, and Git Review remembers your preference.
- Replaced commit checkboxes with collapsible **Staged Changes** and **Changes** groups. Partially staged files show separate diffs and line counts in each group. You can stage or unstage a single file or the whole group.
- **Commit** now uses the Git index. When the index is empty, **Stage All & Commit** requires confirmation. Discarding unstaged edits preserves the staged version.
- **Changes** now refreshes one second after the last file change. Editing another file leaves the open diff in place. Remote repositories and folders that Herdr cannot watch refresh every 10 seconds.

## 2026-12-26

- Added a repository picker for Git repositories directly inside the terminal’s repository. Each repository keeps its own commit draft while the review tab is open.
- Returning to a review tab now refreshes the file list and diff while preserving the selected file, caret and scroll position.

## 2026-12-24

- Added sorting by path, filename, Git status or number of changed lines. **Changes** and **History** share the saved preference.
- Opening a file now brings the first edit into view. A caret marks where the next search starts.
- Added one-click copying of repository-relative paths. In **Split**, dragging across the divider now copies code only from the column where the selection started.
- Improved loading times for large diffs with many tab characters.

## 2026-12-20

- Added **Ctrl+F** search from the last click in the diff. Search temporarily shows the full file and can target either column in **Split**.
- Hovering over a truncated commit title in **History** now reveals the full title.

## 2026-12-08

- Fixed horizontal drift when scrolling vertically in **Unified**.

## 2026-12-07

- Extended the branch picker to **Changes**. A branch checked out in another working tree shows its uncommitted changes. Other branches show committed changes since their common ancestor with the current branch.
- Made the minimap available in **Changes only** as well as **Full file**.

## 2026-12-06

- The first standalone version added **Changes only** and **Full file**, removed the original panel’s 3,000-line diff limit and introduced a minimap for navigating long files.
- **History** gained separate, independently scrollable lists for commits and files, plus a picker for local and fetched remote branches.
- Added drag scrolling on the minimap and synchronized scrollbars in **Split**. Line numbers and the divider stay fixed when scrolling horizontally.
- Replaced line comments, the review queue and agent export with text selection and copying.
- Moved the review from an overlay to a reusable Herdr tab for each working tree. **Ctrl+Shift+G** switches back to the originating terminal and resumes the review.
