# Git Review for Herdr

Reply to the user in the language they use to address you, including progress updates and questions. Use English for project files, code comments and commit messages.

Git Review opens the active terminal's working tree diff and commit history in a dedicated Herdr tab. Edit the source in `mods/git-review/`. Herdr loads the JavaScript directly, so you can test changes without a build step.

## Where to make changes

- `mods/git-review/main.js` connects the tab lifecycle to the `Diff` class. Within the mod directory, `lib/review-tabs.js` opens or resumes a review and returns to the originating terminal. `parts/diff.js` handles the Changes and History tabs, file selection, Unified and Split views, and scrolling. `parts/minimap.js` draws the change markers and scrolls the active diff view.
- `lib/changes.js` reads Git data, builds the rows for both diff views, and implements commit, discard, and push. `lib/git.js` runs Git commands and locates the active terminal's repository. When changing asynchronous loads, keep the checks that prevent a late response from replacing the currently selected file or commit.
- Use Herdr components and the active theme's colors. Shared icons live in `icons/` and are loaded through `lib/ui.js`. Stage and unstage buttons and status badges live in `parts/changes.js`. For new labels, use `t()` and add entries to both the `en` and `zh` dictionaries in `lib/i18n.js`.
- The directory name `git-review` is part of the command `mod.open:git-review`. The global Ctrl+Shift+G shortcut invokes this command. The Changes button in the user's `main-explorer` layout opens the same mod. The layout lives in the user's Herdr installation. [Shortcut configuration](keys.json)

## Local development on Windows

Run commands from the repository root. When RTK is configured, use `rtk proxy` for Herdr and Python commands.

After completing and testing changes to `mods/git-review/`, offer to sync the installed mod once. Explain that this copies the current working tree, including uncommitted edits, and removes files that exist only in the installed copy. Skip the offer for changes limited to documentation or development tools.

With the developer's explicit approval, run `python scripts/watch-mod.py --once` and check its exit code. The command syncs to `~/.config/herdr-app/mods/git-review/` and exits. It preserves the preview cache (`.cache/`), generated `gpui-kit.d.ts` files, and the mod's root `jsconfig.json`. If the developer declines or does not respond, finish the task without syncing.

Continuous sync is available for live UI debugging. Get explicit approval before starting, checking, or stopping a background watcher. If `--once` reports that another process holds the lock, tell the developer and leave that process under their control.

The script works with regular directories. Use paths relative to the repository or the user's home directory in scripts and documentation.

## Verifying changes

After editing the mod, run `herdr-app check mods/git-review` to verify loading and initial rendering. For behavior changes, also exercise the affected workflow in a Herdr window.

- For diff changes, select a modified text file in Changes or History and check the affected Unified and Split views. To test the minimap, open a long file in Full file mode. Click to jump to the nearest change, drag with the left mouse button held to scroll through the file, and release to end the drag.
- When changing how the review opens, test Ctrl+Shift+G and the Changes button if the `main-explorer` layout is available. Use a test repository when exercising commit, discard, or push.
- Before finishing, run `git diff --check`. Report which checks passed and which UI interactions you could not verify.

Keep the [README](README.md) focused on installation, everyday tasks and essential controls. Update it when those instructions change. Record notable user-facing changes in the [changelog](CHANGELOG.md), grouped by date with the newest first. Combine related changes and skip internal refactors and routine maintenance.

The [recipe](RECIPE.md) is the catalog entry for people deciding whether to install Git Review. Keep it to a brief overview, a preview, basic setup, and credit to the original author. Update it only when one of those details changes.

When describing the mod's origins, credit AkaraChen and retain the reference to the original 2code diff panel at revision `32260e7`. Third-party notices are included with the mod. [NOTICE](mods/git-review/NOTICE)
