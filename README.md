# HF7

**Write HTML. Render video. A composition is a text file you can diff,
review and re-render — deterministically, with zero dependencies.**

Video edits usually live inside a timeline GUI: hard to review, hard to
version, hard to hand to a coding agent. HF7 takes the other route. A
video is one small HTML file where scenes and elements carry
`data-start` / `data-duration` timing. The same file renders the same
frame at the same second on every machine — in the CLI, in the browser
studio, and over MCP — because one dependency-free core does all three.

Inspired by [heygen-com/hyperframes](https://github.com/heygen-com/hyperframes).

## Quick start

```bash
git clone https://github.com/tunnabri-ops/HF7.git
cd HF7
node src/cli.js demo                     # sample composition + exports
node src/cli.js init product intro.html  # or explainer | social | blank
node src/cli.js check intro.html         # timing / contrast / overflow gate
node src/cli.js serve                    # studio at http://127.0.0.1:4177/
```

Render outputs:

```bash
node src/cli.js animated intro.html --out intro.svg   # plays in any browser
node src/cli.js frame intro.html --at 1.5 --out frame.svg
node src/cli.js sheet intro.html --out sheet.svg      # contact sheet
node src/cli.js captions intro.html --format srt --out intro.srt
node src/cli.js frames intro.html --out-dir frames/   # SVG sequence + manifest
```

For MP4, feed the frame sequence to ffmpeg (needs an SVG rasteriser such
as librsvg), or record WebM from the studio in a Chromium browser:

```bash
ffmpeg -framerate 30 -i frames/frame-%04d.svg -c:v libx264 -pix_fmt yuv420p intro.mp4
```

## A composition

```html
<main data-title="Product intro" data-width="1280" data-height="720"
      data-duration="6" data-fps="30" data-background="#0b1020">
  <section data-start="0" data-duration="3">
    <h1 data-x="90" data-y="300" data-size="84" data-color="#ffffff"
        data-anim="rise">Ship it faster</h1>
    <p data-x="92" data-y="372" data-size="34" data-color="#9fb3d9"
       data-anim="fade" data-delay="0.25">One HTML file becomes a video.</p>
    <div data-kind="bar" data-x="92" data-y="430" data-w="420" data-h="12"
         data-bg="#38bdf8" data-anim="grow"></div>
  </section>
  <section data-start="3" data-duration="3" data-bg="#101a33">
    <h2 data-x="90" data-y="300" data-size="64" data-color="#ffffff"
        data-anim="slide-left">Deterministic frames</h2>
    <p data-kind="caption" data-x="640" data-y="660" data-w="900"
       data-size="30" data-align="center" data-color="#ffffff">
      Captions export to SRT and VTT.</p>
  </section>
</main>
```

- Root (`<main>`): `data-width`, `data-height`, `data-duration` (seconds),
  `data-fps`, `data-background`, `data-title`.
- Scenes (`<section data-start data-duration data-bg>`) give children
  default timing and can paint a full-canvas background.
- Elements: `h1`/`h2`/`h3`/`p` text, `div` with
  `data-kind="box|bar|circle"`, `img` (https only), and
  `data-kind="caption"` for subtitles.
- Per element: `data-start`, `data-duration`, `data-delay`, `data-x`,
  `data-y`, `data-w`, `data-h`, `data-size`, `data-color`, `data-bg`,
  `data-align`, `data-weight`, `data-radius`, `data-opacity`, `data-font`.
  For text, `data-x` is the anchor point — left edge, centre or right
  edge depending on `data-align`; `data-y` is the text baseline.
- Animations: `fade`, `rise`, `slide-left`, `slide-right`, `zoom`, `pop`,
  `grow`, `type`, `none`, with `data-ease` of `linear`, `ease-out`,
  `ease-in`, `ease-in-out` or `ease-out-back`. Entrances play over the
  first 0.6s; elements fade out over the last 0.25s unless they run to
  the end of the composition.
- A JSON composition with the same fields is accepted everywhere HTML is.

Composition markup is parsed as data. Scripts and styles are ignored and
never executed, in the CLI, the studio and the MCP server alike.

## The check gate

`hf7 check` refuses broken motion before you render. Errors: elements
ending after the composition, unknown animations, non-https images,
impossible canvas/fps/duration. Warnings: off-canvas or overflowing
elements, text wider than its box, WCAG contrast under 3:1 against its
background, overlapping or over-long captions, duplicate ids. Exit code
is non-zero on errors, so it drops straight into CI; `--json` for tools.

## Studio

`node src/cli.js serve` opens a local studio (127.0.0.1 only): edit the
composition, scrub and play the timeline, run the check, read the
storyboard, and download the animated SVG, a frame, or captions. It can
also record a WebM in real time where the browser supports
`MediaRecorder` on a canvas (Chromium-based browsers).

## For coding agents (MCP)

```bash
node src/mcp.js   # stdio MCP server
```

Tools: `hf7_template`, `hf7_check`, `hf7_frame`, `hf7_animated`,
`hf7_captions`. An agent can scaffold a composition, check it, inspect a
frame at any second, and export — the whole loop as files. See
[`SKILL.md`](SKILL.md) for the authoring contract.

## Honest limits

- This is a deliberately small, safe HTML subset — not a browser. There
  is no CSS layout engine, no web fonts beyond what the viewer has, no
  embedded video/audio tracks, and no JavaScript animation. Positions
  are explicit coordinates.
- Output is SVG frames / animated SVG / WebM-from-the-studio. MP4 needs
  ffmpeg with an SVG rasteriser, as shown above; HF7 does not bundle an
  encoder.
- Text width checks are estimates (0.55 × font size per character), so
  treat overflow warnings as "look at this frame", not gospel.
- Images must be https URLs and are referenced, not embedded; a frame
  rendered offline shows them only if the viewer can fetch them.

## Development

```bash
node --test        # 22 tests, zero dependencies, Node 18+
```

Layout: `src/hf7.js` (core, shared Node + browser), `src/cli.js`,
`src/server.js`, `src/mcp.js`, `public/index.html` (studio),
`examples/`, `test/`.

## License

MIT. See [LICENSE](LICENSE).
