import { closeOverlay, focused, notify, panes, run, setShared, shared } from "herdr";
import { here, repoOf } from "./git.js";
import { t } from "./i18n.js";

const MOD = "git-review";
const TABS = "git-review.tabs";

// Herdr exposes a pane's mod and ID, but only the pane itself can read its props.
// Register it on first display so renaming or reordering its tab is harmless.
export function registerReview(p) {
  const focus = focused();
  if (focus?.space !== p.space || !focus?.pane) return null;
  const reviews = panes().filter(item => item.mod === MOD);
  if (!reviews.some(item => item.pane === focus.pane)) return null;
  const tabs = shared(TABS) ?? {};
  if (tabs[focus.pane]?.root !== p.root || tabs[focus.pane]?.space !== p.space) {
    for (const [pane, entry] of Object.entries(tabs)) {
      if (entry.space === p.space && !reviews.some(item => item.pane === pane)) delete tabs[pane];
    }
    tabs[focus.pane] = { root: p.root, space: p.space, origin: p.origin };
    setShared(TABS, tabs);
  }
  return focus.pane;
}

export async function toggleReview(p) {
  const source = focused();
  const { space, cwd, on } = here();
  try {
    if (!space || !source) throw new Error(t("notGit"));
    const all = panes();
    const current = all.find(item => item.pane === source.pane);
    if (current?.mod === MOD) {
      const origin = shared(TABS)?.[current.pane]?.origin;
      const inSpace = item => space.tabs.some(tab => tab.id === item.tab);
      const previous = all.find(item => item.pane === origin?.pane && inSpace(item));
      if (previous) run("pane.focus", { pane: previous.pane });
      else if (space.tabs.some(tab => tab.id === origin?.tab)) run("tab.select", { id: origin.tab });
      else {
        const terminal = all.find(item => item.terminal && inSpace(item));
        if (terminal) run("pane.focus", { pane: terminal.pane });
      }
      return;
    }

    const repo = await repoOf(cwd, on);
    const now = focused();
    if (now?.space !== source.space || now.tab !== source.tab || now.pane !== source.pane) return;
    if (!repo) throw new Error(t("notGit"));
    const tabs = shared(TABS) ?? {};
    const review = panes().find(item => item.mod === MOD && tabs[item.pane]?.root === repo.top && tabs[item.pane].space === space.id);
    const origin = { tab: source.tab, pane: source.pane };
    if (review) {
      setShared(TABS, { ...tabs, [review.pane]: { ...tabs[review.pane], origin } });
      run("pane.focus", { pane: review.pane });
      run("git-review.refresh");
    } else {
      // Older versions saved display preferences in the mod.open overlay's storage.
      for (const key of ["view", "context"]) {
        const old = localStorage.getItem(key);
        if (old && shared("git-review." + key) == null) setShared("git-review." + key, old);
      }
      run("tab.new", { space: space.id, name: t("gitReview"), mod: MOD,
        props: { space: space.id, root: repo.top, on, origin, tab: p.tab } });
    }
  } catch (error) {
    notify({ title: t("gitReview"), body: String(error?.message ?? error), level: "error" });
  } finally {
    closeOverlay(p.overlay);
  }
}
