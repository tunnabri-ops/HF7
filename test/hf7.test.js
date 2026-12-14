'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const hf7 = require('../src/hf7');

const SAMPLE = `<main data-title="Demo" data-width="1280" data-height="720" data-duration="6" data-fps="30" data-background="#0b1020">
  <section data-start="0" data-duration="3">
    <h1 data-x="90" data-y="300" data-size="84" data-anim="rise">Hello &amp; welcome</h1>
    <div data-kind="bar" data-x="90" data-y="430" data-w="420" data-bg="#38bdf8" data-anim="grow"></div>
  </section>
  <section data-start="3" data-duration="3" data-bg="#101a33">
    <p data-x="90" data-y="300" data-size="40" data-anim="type">Second scene types itself out.</p>
    <p data-kind="caption" data-x="640" data-y="660" data-w="900" data-size="30" data-align="center">A caption line.</p>
  </section>
</main>`;

test('parses root attributes and elements', () => {
  const comp = hf7.parseHTML(SAMPLE);
  assert.strictEqual(comp.title, 'Demo');
  assert.strictEqual(comp.width, 1280);
  assert.strictEqual(comp.duration, 6);
  assert.strictEqual(comp.fps, 30);
  assert.strictEqual(comp.elements.length, 5); // scene bg + 4
});

test('scene timing is inherited by children', () => {
  const comp = hf7.parseHTML(SAMPLE);
  const caption = comp.elements.find((e) => e.kind === 'caption');
  assert.strictEqual(caption.start, 3);
  assert.strictEqual(caption.duration, 3);
  const heading = comp.elements.find((e) => e.tag === 'h1');
  assert.strictEqual(heading.start, 0);
  assert.strictEqual(heading.text, 'Hello & welcome');
});

test('script and style content is ignored, never kept', () => {
  const comp = hf7.parseHTML(SAMPLE.replace('</main>', '<script>alert(1)</script><style>p{}</style></main>'));
  assert.ok(!JSON.stringify(comp).includes('alert'));
});

test('duration is inferred from elements when omitted', () => {
  const comp = hf7.parseHTML('<main data-width="640" data-height="360"><p data-start="2" data-duration="3">x</p></main>');
  assert.strictEqual(comp.duration, 5);
});

test('JSON compositions parse to the same shape', () => {
  const comp = hf7.parseComposition(JSON.stringify({
    title: 'J', width: 800, height: 450, duration: 2, fps: 24, background: '#000000',
    elements: [{ kind: 'text', text: 'Hi', start: 0, duration: 2, x: 10, y: 50, size: 40, anim: 'fade' }],
  }));
  assert.strictEqual(comp.elements[0].text, 'Hi');
  assert.strictEqual(comp.fps, 24);
  assert.ok(hf7.isValid(comp));
});

test('valid sample passes check with no errors', () => {
  const issues = hf7.validate(hf7.parseHTML(SAMPLE));
  assert.deepStrictEqual(issues.filter((i) => i.level === 'error'), []);
});

test('check catches bad timing, unknown animation and http images', () => {
  const comp = hf7.parseHTML(`<main data-duration="2">
    <p data-start="1" data-duration="5" data-anim="spin">late</p>
    <img src="http://example.com/a.png" data-start="0" data-duration="2">
  </main>`);
  const codes = hf7.validate(comp).map((i) => i.code);
  assert.ok(codes.includes('timing'));
  assert.ok(codes.includes('anim'));
  assert.ok(codes.includes('image-src'));
  assert.ok(!hf7.isValid(comp));
});

test('check warns on low contrast and caption overlap', () => {
  const comp = hf7.parseHTML(`<main data-duration="4" data-background="#777777">
    <p data-start="0" data-duration="4" data-color="#888888">hard to read</p>
    <p data-kind="caption" data-start="0" data-duration="3">one</p>
    <p data-kind="caption" data-start="2" data-duration="2">two</p>
  </main>`);
  const codes = hf7.validate(comp).map((i) => i.code);
  assert.ok(codes.includes('contrast'));
  assert.ok(codes.includes('caption-overlap'));
});

test('contrast ratio matches WCAG reference values', () => {
  assert.strictEqual(hf7.contrastRatio('#000000', '#ffffff'), 21);
  assert.strictEqual(hf7.contrastRatio('#ffffff', '#ffffff'), 1);
  assert.strictEqual(hf7.contrastRatio('red', '#ffffff'), null);
});

test('element state: hidden outside its window, settled inside', () => {
  const comp = hf7.parseHTML(SAMPLE);
  const heading = comp.elements.find((e) => e.tag === 'h1');
  assert.strictEqual(hf7.elementState(comp, heading, 4).visible, false);
  const mid = hf7.elementState(comp, heading, 0.1);
  assert.ok(mid.opacity > 0 && mid.opacity < 1 && mid.dy > 0);
  const settled = hf7.elementState(comp, heading, 1.5);
  assert.strictEqual(settled.opacity, 1);
  assert.strictEqual(settled.dy, 0);
});

test('type animation reveals characters over time', () => {
  const comp = hf7.parseHTML(SAMPLE);
  const typed = comp.elements.find((e) => e.anim === 'type');
  const early = hf7.elementState(comp, typed, 3.2).chars;
  const late = hf7.elementState(comp, typed, 5.8).chars;
  assert.ok(early < late);
  assert.strictEqual(late, typed.text.length);
});

test('frame SVG is deterministic and escapes text', () => {
  const comp = hf7.parseHTML(SAMPLE);
  assert.strictEqual(hf7.frameSVG(comp, 1), hf7.frameSVG(comp, 1));
  assert.ok(hf7.frameSVG(comp, 1).includes('Hello &amp; welcome'));
  assert.ok(!hf7.frameSVG(comp, 1).includes('Second scene'));
  assert.ok(hf7.frameSVG(comp, 4).includes('A caption line.'));
  // Centred caption: data-x is the centre anchor, pill spans x-w/2..x+w/2.
  assert.ok(hf7.frameSVG(comp, 4).includes('translate(640 660)'));
  assert.ok(hf7.frameSVG(comp, 4).includes('x="-450"'));
  assert.deepStrictEqual(hf7.validate(comp).filter((i) => i.code === 'overflow-x'), []);
});

test('renderFrames produces duration*fps frames and refuses runaway counts', () => {
  const comp = hf7.parseHTML(SAMPLE);
  const { count, frames } = hf7.renderFrames(comp, { fps: 10 });
  assert.strictEqual(count, 60);
  assert.strictEqual(frames[59].time, 5.9);
  const long = hf7.parseHTML('<main data-duration="600" data-fps="60"><p data-duration="600">x</p></main>');
  assert.throws(() => hf7.renderFrames(long), /allowMany/);
});

test('animated SVG carries keyframes for every element', () => {
  const comp = hf7.parseHTML(SAMPLE);
  const svg = hf7.animatedSVG(comp);
  assert.ok(svg.includes('@keyframes hf7-0'));
  assert.ok(svg.includes('Hello &amp; welcome'));
  assert.ok(svg.startsWith('<svg'));
});

test('contact sheet has one labelled cell per sample', () => {
  const svg = hf7.contactSheet(hf7.parseHTML(SAMPLE), { cols: 3, count: 6 });
  assert.strictEqual((svg.match(/>\d+(\.\d+)?s<\/text>/g) || []).length, 6);
});

test('captions export to SRT and VTT with correct stamps', () => {
  const comp = hf7.parseHTML(SAMPLE);
  assert.ok(hf7.captionsSRT(comp).includes('00:00:03,000 --> 00:00:06,000'));
  assert.ok(hf7.captionsVTT(comp).startsWith('WEBVTT'));
  assert.ok(hf7.captionsVTT(comp).includes('00:00:03.000 --> 00:00:06.000'));
});

test('storyboard groups elements by scene window', () => {
  const board = hf7.storyboard(hf7.parseHTML(SAMPLE));
  assert.strictEqual(board.frames, 180);
  assert.strictEqual(board.captions, 1);
  assert.strictEqual(board.scenes.length, 2);
});

test('every bundled template is valid', () => {
  for (const name of Object.keys(hf7.TEMPLATES)) {
    const comp = hf7.parseHTML(hf7.template(name));
    const errors = hf7.validate(comp).filter((i) => i.level === 'error');
    assert.deepStrictEqual(errors, [], name);
  }
  assert.throws(() => hf7.template('nope'), /unknown template/);
});

test('CLI init, check, frame and captions work end to end', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hf7-test-'));
  const cli = path.join(__dirname, '..', 'src', 'cli.js');
  const file = path.join(dir, 'intro.html');
  execFileSync('node', [cli, 'init', 'product', file]);
  const check = execFileSync('node', [cli, 'check', file], { encoding: 'utf8' });
  assert.ok(check.includes('check passed'));
  const frame = execFileSync('node', [cli, 'frame', file, '--at', '1'], { encoding: 'utf8' });
  assert.ok(frame.includes('<svg'));
  const srt = execFileSync('node', [cli, 'captions', file], { encoding: 'utf8' });
  assert.ok(srt.includes('-->'));
  const framesDir = path.join(dir, 'frames');
  execFileSync('node', [cli, 'frames', file, '--out-dir', framesDir, '--fps', '5']);
  assert.strictEqual(fs.readdirSync(framesDir).filter((f) => f.endsWith('.svg')).length, 30);
  assert.ok(fs.existsSync(path.join(framesDir, 'manifest.json')));
});

test('CLI check exits non-zero on an invalid composition', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hf7-test-'));
  const file = path.join(dir, 'bad.html');
  fs.writeFileSync(file, '<main data-duration="1"><p data-start="0" data-duration="9">x</p></main>');
  assert.throws(() => execFileSync('node', [path.join(__dirname, '..', 'src', 'cli.js'), 'check', file]));
});

test('MCP tools list and call work', () => {
  const mcp = require('../src/mcp');
  const list = mcp.handle({ method: 'tools/list' });
  assert.strictEqual(list.tools.length, 5);
  const result = mcp.handle({
    method: 'tools/call',
    params: { name: 'hf7_check', arguments: { source: hf7.template('social') } },
  });
  assert.ok(JSON.parse(result.content[0].text).ok);
});

test('studio server serves the page and the check API', async () => {
  const { startServer } = require('../src/server');
  const server = await startServer(0);
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const page = await (await fetch(base + '/')).text();
    assert.ok(page.includes('HF7 Studio'));
    const res = await fetch(base + '/api/check', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: hf7.template('product') }),
    });
    const data = await res.json();
    assert.strictEqual(data.ok, true);
    assert.strictEqual(data.storyboard.frames, 180);
  } finally {
    server.close();
  }
});
