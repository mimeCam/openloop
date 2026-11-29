The web frontend (`Sources/api/Public/`) has no build step. After editing it, run the quality gates in `scripts/agent/` (they work from any cwd):
- `scripts/agent/_check_js.sh` — JS syntax, typed seam contracts, the button-preview inline script, a pin that no page loads an absolute asset path, and the one-face / one-switch markup pins.
- `scripts/agent/_check_css.sh` — stylelint over the shared sheets: the kits plus the two view faces (the script's own `kit=` list is the count).
- `scripts/agent/_check_live.sh` — the in-browser gate (headless Chromium): the button wall + every page that owns a `?sanity=1` door (the script's own `PAGES` list is the count), each at a desktop and a phone width, in both color rooms. Proves the look computed, which no string pin can; skips itself where no Chromium exists.
- `scripts/agent/_check_staged.sh` — the landing gate: it reads the **index**, never the worktree, so it is the one check that catches a half-staged landing — a commit carrying the view switch without its count is green on its own tree (`_check_js.sh` pins whichever form it is handed) and red only here. Run it before the landing commit and again on the clean tree after it.
Their self-hosted node tooling lives in `scripts/agent/_node_tools/`; keep it next to the scripts (stylelint must run from inside it - the script does that itself).

`button.css` is the one push button; the graph page wears it, and `_check_live.sh` proves the computed face in both rooms.

`cell.css` is the one card cell (fill · hairline · corner · rest shadow · lift): the home project cell and the idea card both wear `.cell` and declare geometry + state ink only — the `.btn` contract for cards, so a future chrome change lands in one sheet.

`header.css` + `header.js` are the one header rail (the sheet and its height publisher); home, notifications, ideas and the all-in-one `new.html` wear it, and `_check_live.sh` proves each page's rail.

`viewswitch.css` + `viewswitch.js` are the one view switch (the sheet and its nav-seat contract); home, ideas and notifications mount it bare and navigate, the all-in-one `new.html` mounts it with an `onChange` and swaps in place. `_check_js.sh` pins the four hand-written `nav.view-switch` markups to one string, `runningbadge.js` loading before `viewswitch.js` (the mount reads the count kit), and the notifications seat last (the badge overhangs it). The kit's JSDoc face is hand-copied into each wearer (`app.js`, `ideas.js`, `notifications.js`, `new.js`) — a signature change is a four-file edit.

`ideas.css` is the ideas view's one face (rail seats, queue tag, card lanes, rotation track); `ideas.html` and `new.html` both link it, and `_check_js.sh` pins the standalone page to that link.

`notifications.css` is the notifications view's one face (rail seats, filter deck, rows, quiet moments); its tokens ride `.ntf-room`, a subtree scope worn by `notifications.html`'s `<body>` and by the all-in-one page's pane — never `:root`, which is the light room the other two panes wear.

`new.html` is the all-in-one page: three views (ideas · projects · notifications) under one rail, swapped in place by `show(view)` in `new.js`, whose door proves the three-way swap and the third view's dark room. A fourth view is a row in `new.js`'s tables, never a constant to bump. Its memory is `state.js`'s one record — `view` and `open` — and its door proves both.

The fleet's unread count has one home: the badge on the switch's Notifications seat (`viewswitch.css` `.vs-count`, painted by `viewswitch.js` `countUnread` from `runningbadge.js` `unread()` — the one summation site), never recounted by a page. `_check_js.sh` pins the badge into the one nav markup, keeps the retired bell (`#notif-badge`) and pill (`#unread-pill`) gone, and pins the `/api/instances` poller inventory: a poller feeds the count (`app.js`, `ideas.js`, `notifications.js`) or is allow-listed as switch-less (`graph.js`, `workflow-log.js`). A feeder swallows the fetch's own rejection as status, never a count-contract throw.

`?sanity=1` opens a page's self-check door — one face in `Public/sanity.js` (`sanityKit.door`; the slots a page hands over are `DoorSpec`), never a second copy in a page; `scripts/agent/_check_live.sh` runs every door in a real browser at a desktop and a phone width. `sanityKit.mode()` is a closed union (`'phone' | 'desktop'`) — branch on it with an exhaustive `switch`, no `default:`. A page that embeds another page's script wears the door alone: it strips `?sanity` before a guest parses, or two doors open.

Reusable controls live as kit sheets plus one module each: a page passes data to a kit control and declares layout only, never a face property. Card chrome is a kit concern the same way: a page that draws its own card chrome is a review reject — wear `.cell`, keep geometry and state ink.
