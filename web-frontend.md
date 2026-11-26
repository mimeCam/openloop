The web frontend (`Sources/api/Public/`) has no build step. After editing it, run the quality gates in `scripts/agent/` (they work from any cwd):
- `scripts/agent/_check_js.sh` — JS syntax, typed seam contracts, the button-preview inline script, and a pin that no page loads an absolute asset path.
- `scripts/agent/_check_css.sh` — stylelint over the shared-kit sheets (the script's own `kit=` list is the count).
- `scripts/agent/_check_live.sh` — the in-browser gate (headless Chromium): the button wall + graph + workflow-log + home + ideas, each at a desktop and a phone width, in both color rooms. Proves the look computed, which no string pin can; skips itself where no Chromium exists.
Their self-hosted node tooling lives in `scripts/agent/_node_tools/`; keep it next to the scripts (stylelint must run from inside it - the script does that itself).

`button.css` is the one push button; the graph page wears it, and `_check_live.sh` proves the computed face in both rooms.

`cell.css` is the one card cell (fill · hairline · corner · rest shadow · lift): the home project cell and the idea card both wear `.cell` and declare geometry + state ink only — the `.btn` contract for cards, so a future chrome change lands in one sheet.

Every page with a self-check suite owns a `?sanity=1` door (graph, workflow-log, home and ideas; harness: `Public/sanity.js`, never a second copy in a page) that `scripts/agent/_check_live.sh` runs in a real browser at a desktop and a phone width. The door sits in front of boot: wire the seats the suite reads, run it hermetic (no fetch, no poll), paint the verdict with the placeholder kit's own poses — the mirror is the only source of truth (`sanityKit.verdictOf`). `sanityKit.mode()` is a closed union (`'phone' | 'desktop'`), so a page branches on it with an exhaustive `switch` — no `default:`.

Reusable controls live as kit sheets plus one module each: a page passes data to a kit control and declares layout only, never a face property. Card chrome is a kit concern the same way: a page that draws its own card chrome is a review reject — wear `.cell`, keep geometry and state ink.
