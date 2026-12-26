# Git Review for Herdr

Git Review opens the current terminal's working tree in its own Herdr tab. You can inspect uncommitted changes and compare file revisions in a commit.

![Git Review showing the old and new versions of a file side by side](preview.png)

## Installation

1. Copy the [git-review folder](mods/git-review) into `~/.config/herdr-app/mods/` so that the manifest is at `~/.config/herdr-app/mods/git-review/mod.json`.
2. In `~/.config/herdr-app/keys.json`, add `"ctrl-shift-g": "mod.open:git-review"` to the existing `global` object. If the file does not exist, copy the [supplied keys.json](keys.json). Choose another shortcut if you already use Ctrl+Shift+G.
3. Open a Herdr terminal in a Git repository and press **Ctrl+Shift+G** to open Git Review. Press the shortcut again to return to the terminal that opened it.

To check the mod from the root of this package, run `herdr-app check mods/git-review`.

## Reviewing changes

- Press **Ctrl+Shift+G** in the terminal to resume the same review, including the selected file, commit and scroll position. The **Changes** button in the main-explorer layout opens the same tab. Each working tree has its own review in the current space. Close the tab to end that review.
- While **Changes** is active, Git Review refreshes the working tree one second after the last file change. Remote working trees and folders that Herdr cannot watch are checked every 10 seconds. Returning to the Git Review tab also refreshes the review.
- Refreshing keeps your selected file, scroll position and caret. If the file moves between groups, the viewer follows it. If it disappears from both, the first remaining file opens.
- If the terminal's repository contains other repositories directly inside it, use the dropdown beside the branch picker to switch between the root and those repositories. Git Review keeps **Changes** or **History** open and starts on the selected repository's current branch. Each repository keeps its own commit draft while the tab is open.
- **Staged Changes** shows what will go into the next commit (HEAD to index). **Changes** shows edits since staging (index to working tree), including untracked files marked **U**. A partially staged file appears in both groups. Click either entry to inspect that version. Click a group heading to collapse or expand it.
- Hover over a file and click **+** to stage all its edits or **−** to unstage it while keeping your work on disk. The same buttons in the group headings apply to the entire repository. Each group displays up to 1,000 files. Resolve conflicts marked **!** and stage them individually before committing.
- The undo arrow in **Changes** asks for confirmation before discarding unstaged edits. It restores the staged version of a tracked file. For an untracked file, confirming **Delete?** permanently removes it.
- Enter a summary and click **Commit** to commit the staged changes. If nothing is staged, choose **Stage All & Commit** to include all changes and new files, or **Cancel**. Use **Push** to send outgoing commits to the configured remote.
- Use the sort menu above the file list in **Changes** or **History**. **Path** (default) lists files in each directory before its subdirectories. **Name** compares filenames across directories. **Status** groups files by Git status code. **Changes** puts the largest total of added and deleted lines first. Git Review remembers the same choice for both tabs. Sorting applies within each group and keeps the selected file open.
- Pick a local or fetched remote branch in the upper left. Both **Changes** and **History** follow your selection, and the active tab stays open. For a branch checked out in another working tree, **Changes** shows that tree's uncommitted files. For other branches it shows the cumulative committed diff since the common ancestor with your current branch. **History** lets you inspect individual commits.
- Browsing another branch is read-only. Select the branch marked **current** to commit, discard or push in the selected repository.
- In **Changes** or **History**, click the file path or the copy icon above the diff to copy the path relative to the repository root. For renamed files, this copies the new path.
- **Unified** shows additions and deletions together. Vertical scrolling keeps your horizontal position. Use a horizontal gesture or drag the bottom scrollbar to read across a long line. **Split** places the old and new versions side by side. Drag either column's vertical scrollbar to scroll both versions and keep corresponding lines aligned. Choose **Changes only** to focus on edits or **Full file** to read the surrounding code.
- Press **Ctrl+F** in **Changes** or **History** to search the selected file from your last click in the code. **Next** (**Enter**) searches forward and **Prev** (**Shift+Enter**) searches backward. Both wrap around. Search ignores case and temporarily shows **Full file**. Press **Ctrl+F** again, press **Esc** or click **×** to close search and restore the previous mode.
- **Unified** searches both versions. In **Split**, click a column to search only that version. A muted border marks the active column. The right column starts active unless the file was deleted. Click anywhere in the code to change the starting position without clearing the query.
- In **Changes** and **History**, opening a file scrolls to the first addition or deletion if it is outside the visible area.
- The minimap marks additions and deletions in the displayed diff. Click it to jump to the nearest change, or hold the left mouse button and drag to scroll. **Changes only** maps the displayed hunks. **Full file** maps their positions across the whole file.
- Click the code in **Unified** or **Split** to place a blinking caret at the starting point for search. Selecting text or clicking elsewhere in the review hides the caret. The diff stays read-only.
- Drag to select code and press **Ctrl+C** (**Cmd+C** on macOS) to copy it. In **Split**, selection stays in the column where you started, even if you drag across the divider. Copying skips gaps and hunk headers.

## Differences from the original 2code panel

| Feature | Original 2code panel at `32260e7` | Git Review |
| --- | --- | --- |
| Opening the panel | Ctrl+Shift+G opens the diff in the 2code layout. | The shortcut switches between the terminal and its working tree's review tab. |
| Diff context | Git shows its usual context around each change. The viewer caps a diff at 3,000 lines. | Switch between **Changes only** and **Full file** in both the working tree and commit history. The viewer remembers your choice and removes the 3,000-line cap. |
| Navigating a file | Scroll through the diff to find an edit. | A minimap marks additions, deletions, and the visible area in both context modes. Click it to jump to the nearest change. |
| Long lines in Split | Each column clips text at its edge. | Each column has a horizontal scrollbar. Drag either one to scroll both versions together. The divider and line numbers stay in place. |
| Commit history | Selecting a commit replaces the commit list with its files. | Commits and files stay visible in two independently scrollable lists. Opening **History** selects the latest commit and its first changed file, if available. |
| Selecting code | Click lines to attach review comments, then copy the queue for a coding agent. | Drag to select and copy code. Each Split column selects independently. The comment editor, review queue, and agent export have been removed. |

## Credits

Git Review is adapted from the original **2code** diff panel by **AkaraChen**, based on revision `32260e7`. [Original 2code project](https://github.com/AkaraChen/2code)

The changes panel includes code from the Herdr project's built-in mods, and the icons are from Lucide. See the [upstream notices](mods/git-review/NOTICE), [Herdr license](mods/git-review/LICENSE-Herdr.txt), and [Lucide license](mods/git-review/icons/LICENSE-Lucide.txt).
