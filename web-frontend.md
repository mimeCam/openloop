The web frontend (`Sources/api/Public/`) has no build step. After editing it, run the quality gates in `scripts/agent/` (they work from any cwd):
- `scripts/agent/_check_js.sh` — JS syntax, typed seam contracts, the button-preview inline script, and a pin that no page loads an absolute asset path.
- `scripts/agent/_check_css.sh` — stylelint over the 9 shared-kit sheets.
- `scripts/agent/_check_live.sh` — the in-browser gate (headless Chromium): the button wall + graph + workflow-log, each at a desktop and a phone width. Proves the look computed, which no string pin can; skips itself where no Chromium exists.
Their self-hosted node tooling lives in `scripts/agent/_node_tools/`; keep it next to the scripts (stylelint must run from inside it - the script does that itself).

`button.css` is the one push button; the graph page wears it, and `_check_live.sh` proves the computed face in both rooms.

Every page with a self-check suite owns a `?sanity=1` door (graph and workflow-log today; harness: `Public/sanity.js`, never a second copy in a page) that `scripts/agent/_check_live.sh` runs in a real browser at a desktop and a phone width.

Reusable controls live as kit sheets plus one module each: a page passes data to a kit control and declares layout only, never a face property.