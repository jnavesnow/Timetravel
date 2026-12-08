# Deterministic Wayback raw fixtures

This directory is the offline cache used by `tests/verify_against_master.mjs` and by the Capture Lab replay path.

- `pages/youtube_2007_home.html` — a small but realistic raw `id_` capture with relative CSS, image, form, link and iframe references.
- `css/youtube_2007_base.css` — archived stylesheet with a relative `url()` asset.
- `frames/related_2007.html` — archived frame document with its own asset references.
- `images/logo.gif`, `images/spacer.png` — deterministic one-pixel image bytes.
- `responses/` — CDX and Memento TimeMap textual responses used by fallback-routing tests.
- `manifest.json` — maps original asset URLs and site-relative aliases to local fixture files.

The fixtures are bundled so verification never fetches `web.archive.org` and can never stall on `429 Too Many Requests`. They are deliberately tiny, stable and safe to commit.
