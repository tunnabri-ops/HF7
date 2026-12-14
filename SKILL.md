# HF7 — authoring skill for coding agents

Use HF7 when a user asks for a short video, motion graphic, animated
title card, social short, or captions that should live as a reviewable
text file. A composition is one HTML file; you write it, check it, and
render it. No build step, no dependencies, Node 18+.

## The loop

1. Scaffold: `node src/cli.js init product intro.html`
   (templates: `product`, `explainer`, `social` 1080x1920, `blank`).
2. Edit the HTML. Keep every element inside the composition duration.
3. Gate: `node src/cli.js check intro.html` — fix every error, read the
   warnings (contrast, overflow, caption overlap) before rendering.
4. Inspect: `node src/cli.js frame intro.html --at 1.5 --out frame.svg`
   and `node src/cli.js sheet intro.html --out sheet.svg`.
5. Export: `animated` (one SVG that plays in a browser), `frames`
   (SVG sequence + manifest for ffmpeg), `captions --format srt|vtt`.
6. Preview with a human: `node src/cli.js serve` (studio, 127.0.0.1).

Over MCP (`node src/mcp.js`): `hf7_template`, `hf7_check`, `hf7_frame`,
`hf7_animated`, `hf7_captions` do the same without shelling out.

## Authoring contract

- Root: `<main data-width data-height data-duration data-fps
  data-background data-title>`. Duration is seconds.
- Scenes: `<section data-start data-duration data-bg>` — children inherit
  the scene timing unless they set their own.
- Elements: `h1/h2/h3/p` text; `div data-kind="box|bar|circle"`;
  `img` with an https `src`; `p data-kind="caption"` for subtitles.
- Attributes: `data-start`, `data-duration`, `data-delay`, `data-x`,
  `data-y`, `data-w`, `data-h`, `data-size`, `data-color`, `data-bg`,
  `data-align` (left/center/right), `data-weight`, `data-radius`,
  `data-opacity`, `data-font`.
- For text, `data-x` is the anchor (left edge / centre / right edge per
  `data-align`) and `data-y` is the baseline. A centred caption at
  `data-x="640"` on a 1280 canvas is centred — do not offset by width.
- Animations: `fade`, `rise`, `slide-left`, `slide-right`, `zoom`, `pop`,
  `grow`, `type`, `none`. Eases: `linear`, `ease-out`, `ease-in`,
  `ease-in-out`, `ease-out-back`.
- JSON compositions with the same field names are accepted too.

## Rules

- Never put `<script>` or `<style>` in a composition expecting them to
  run — they are stripped. There is no CSS layout; use coordinates.
- Keep captions under ~84 characters and non-overlapping; export them
  with `captions` instead of burning text into frames when asked.
- Check contrast: light text needs a dark background (the checker warns
  below 3:1). Do not ship a composition that fails `check`.
- For MP4, render `frames` and hand the user the ffmpeg command from the
  README; do not claim an MP4 exists until ffmpeg has run. The studio
  can record WebM in Chromium browsers.
- Same input renders the same frame everywhere — if a frame looks wrong,
  change the composition, not the renderer.
