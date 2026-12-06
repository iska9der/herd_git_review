# Git Review

Review uncommitted changes and browse commit history in a dedicated Herdr tab, with unified or side-by-side diffs. Switch back to your terminal and resume the review where you left off.

![Git Review showing a side-by-side diff](preview.png)

## Installation

1. Copy `mods/git-review/` into `~/.config/herdr-app/mods/`.
2. Merge the shortcut from `keys.json` into the `global` section of `~/.config/herdr-app/keys.json`.
3. Press **Ctrl+Shift+G** in a Herdr terminal inside a Git repository.

To check the mod, run `herdr-app check mods/git-review` from the package root.

Adapted from AkaraChen’s [original 2code diff panel](https://github.com/AkaraChen/2code/blob/32260e7496f162ff20a9f230de8de721b35a2853/mods/2code/parts/diff.js).
