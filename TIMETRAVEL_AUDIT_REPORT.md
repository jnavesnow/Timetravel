# Timetravel YouTube Convergence Audit

- Generated: 2026-11-29T06:06:40.693Z
- Root: D:\Projects\Timetravel
- Checks: 76
- Genuine JS console errors (informational): 0

## Summary

| Category | Pass | Fail |
| --- | ---: | ---: |
| assets | 28 | 0 |
| data | 38 | 0 |
| player | 10 | 0 |

## Checks

- PASS **[assets]** convergence manifest covers 2005/2008/2011/2013 — 2005, 2008, 2011, 2013
- PASS **[assets]** every bundled era asset exists with non-zero bytes — 189/189 verified, 0 missing/empty
- PASS **[assets]** zero dead external asset links in converged CSS — 0 dead links
- PASS **[assets]** era asset folders exposed via web_accessible_resources — all exposed
- PASS **[assets]** 2005 home: zero broken visible images — 43 visible, 0 broken
- PASS **[assets]** 2005 home: CSS sprites resolve to bundled files — 0 sprite(s) OK
- PASS **[data]** 2005 home: live home feed populated — 13 cards
- PASS **[data]** 2005 home: broken-link recovery recorded — 1 local recovery(s), year=2005
- PASS **[assets]** 2005 search: zero broken visible images — 25 visible, 0 broken
- PASS **[assets]** 2005 search: CSS sprites resolve to bundled files — 0 sprite(s) OK
- PASS **[data]** 2005 search: results page renders era layout — 25 images
- PASS **[data]** 2005 search: broken-link recovery recorded — 1 local recovery(s), year=2005
- PASS **[assets]** 2005 watch: zero broken visible images — 15 visible, 0 broken
- PASS **[assets]** 2005 watch: CSS sprites resolve to bundled files — 1 sprite(s) OK
- PASS **[data]** 2005 watch: live title + channel populated — Me at the zoo / jawed
- PASS **[data]** 2005 watch: live title reflected in historical layout — Me at the zoo
- PASS **[data]** 2005 watch: related videos populated — 12 related
- PASS **[data]** 2005 watch: comments populated — 12 comments
- PASS **[data]** 2005 watch: broken-link recovery recorded — 2 local recovery(s), year=2005
- PASS **[assets]** 2008 home: zero broken visible images — 58 visible, 0 broken
- PASS **[assets]** 2008 home: CSS sprites resolve to bundled files — 0 sprite(s) OK
- PASS **[data]** 2008 home: live home feed populated — 12 cards
- PASS **[data]** 2008 home: broken-link recovery recorded — 1 local recovery(s), year=2008
- PASS **[assets]** 2008 search: zero broken visible images — 43 visible, 0 broken
- PASS **[assets]** 2008 search: CSS sprites resolve to bundled files — 0 sprite(s) OK
- PASS **[data]** 2008 search: results page renders era layout — 43 images
- PASS **[data]** 2008 search: broken-link recovery recorded — 1 local recovery(s), year=2008
- PASS **[assets]** 2008 watch: zero broken visible images — 43 visible, 0 broken
- PASS **[assets]** 2008 watch: CSS sprites resolve to bundled files — 1 sprite(s) OK
- PASS **[data]** 2008 watch: live title + channel populated — Me at the zoo / jawed
- PASS **[data]** 2008 watch: live title reflected in historical layout — Me at the zoo
- PASS **[data]** 2008 watch: related videos populated — 12 related
- PASS **[data]** 2008 watch: comments populated — 12 comments
- PASS **[data]** 2008 watch: broken-link recovery recorded — 2 local recovery(s), year=2008
- PASS **[assets]** 2011 home: zero broken visible images — 12 visible, 0 broken
- PASS **[assets]** 2011 home: CSS sprites resolve to bundled files — 0 sprite(s) OK
- PASS **[data]** 2011 home: live home feed populated — 11 cards
- PASS **[data]** 2011 home: broken-link recovery recorded — 1 local recovery(s), year=2011
- PASS **[assets]** 2011 search: zero broken visible images — 10 visible, 0 broken
- PASS **[assets]** 2011 search: CSS sprites resolve to bundled files — 0 sprite(s) OK
- PASS **[data]** 2011 search: results page renders era layout — 10 images
- PASS **[data]** 2011 search: broken-link recovery recorded — 1 local recovery(s), year=2011
- PASS **[assets]** 2011 watch: zero broken visible images — 9 visible, 0 broken
- PASS **[assets]** 2011 watch: CSS sprites resolve to bundled files — 1 sprite(s) OK
- PASS **[data]** 2011 watch: live title + channel populated — Me at the zoo / jawed
- PASS **[data]** 2011 watch: live title reflected in historical layout — Me at the zoo
- PASS **[data]** 2011 watch: related videos populated — 12 related
- PASS **[data]** 2011 watch: comments populated — 12 comments
- PASS **[data]** 2011 watch: broken-link recovery recorded — 2 local recovery(s), year=2011
- PASS **[assets]** 2013 home: zero broken visible images — 17 visible, 0 broken
- PASS **[assets]** 2013 home: CSS sprites resolve to bundled files — 0 sprite(s) OK
- PASS **[data]** 2013 home: live home feed populated — 11 cards
- PASS **[data]** 2013 home: broken-link recovery recorded — 1 local recovery(s), year=2013
- PASS **[assets]** 2013 search: zero broken visible images — 15 visible, 0 broken
- PASS **[assets]** 2013 search: CSS sprites resolve to bundled files — 0 sprite(s) OK
- PASS **[data]** 2013 search: results page renders era layout — 15 images
- PASS **[data]** 2013 search: broken-link recovery recorded — 1 local recovery(s), year=2013
- PASS **[assets]** 2013 watch: zero broken visible images — 9 visible, 0 broken
- PASS **[assets]** 2013 watch: CSS sprites resolve to bundled files — 1 sprite(s) OK
- PASS **[data]** 2013 watch: live title + channel populated — Me at the zoo / jawed
- PASS **[data]** 2013 watch: live title reflected in historical layout — Me at the zoo
- PASS **[data]** 2013 watch: related videos populated — 12 related
- PASS **[data]** 2013 watch: comments populated — 12 comments
- PASS **[data]** 2013 watch: broken-link recovery recorded — 2 local recovery(s), year=2013
- PASS **[data]** dead archived thumbnail recovered from local bundle — local-bundle assets/yt_2005/fallback_thumb.svg
- PASS **[data]** metadata fallback records multi-source waterfall attempts — wayback:200 mementoweb:0 youtube-live:200
- PASS **[player]** era player bar mounted over native <video> — bar=true video=true
- PASS **[player]** player exposes required era controls — 8 controls: play, scrubber, time, mute, volume, wide, settings, fullscreen
- PASS **[player]** buffered-progress node present — true
- PASS **[player]** timecode rendered as m:ss / m:ss — 0:02 / 0:19
- PASS **[player]** play/pause control bound to <video> — false -> true
- PASS **[player]** volume slider bound to <video.volume> — volume=0.3
- PASS **[player]** mute control bound to <video.muted> — muted=true
- PASS **[player]** scrubber seeks native <video> — 2.27 -> 9.51
- PASS **[player]** fullscreen control bound to player — calls before=0
- PASS **[player]** zero uncaught console errors — 0 uncaught

## Supervisor iteration log

| Iteration | Builder | Static gates | Inspector | Outcome |
| ---: | --- | --- | --- | --- |
| 1 | PASS | PASS | PASS | PASS |

STATUS: ALL_PASS
