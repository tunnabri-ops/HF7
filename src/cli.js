#!/usr/bin/env node
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const hf7 = require('./hf7');

const HELP = `HF7 — write HTML, render deterministic video frames. Zero dependencies.

Usage:
  hf7 init [product|explainer|social|blank] [file.html]
  hf7 check <file.html|file.json> [--json]
  hf7 info <file>
  hf7 frame <file> --at 1.5 [--out frame.svg]
  hf7 frames <file> --out-dir frames/ [--fps 30] [--allow-many]
  hf7 animated <file> [--out video.svg]
  hf7 sheet <file> [--out sheet.svg] [--cols 4] [--count 12]
  hf7 captions <file> [--format srt|vtt] [--out captions.srt]
  hf7 storyboard <file>
  hf7 serve [--port 4177]
  hf7 demo

Frames are SVG. For MP4, feed a frame sequence to ffmpeg, e.g.
  hf7 frames intro.html --out-dir frames
  ffmpeg -framerate 30 -i frames/frame-%04d.svg out.mp4   (needs librsvg)
or record WebM from the studio (hf7 serve) in a Chromium browser.
`;

function args(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) out[key] = argv[++i];
      else out[key] = true;
    } else out._.push(a);
  }
  return out;
}

function load(file) {
  if (!file) throw new Error('missing composition file');
  return hf7.parseComposition(fs.readFileSync(file, 'utf8'));
}

function writeOut(opts, content, fallbackName) {
  if (opts.out) {
    fs.writeFileSync(opts.out, content);
    console.log(`wrote ${opts.out}`);
  } else if (fallbackName) {
    process.stdout.write(content);
  } else process.stdout.write(content);
}

function reportIssues(comp) {
  const issues = hf7.validate(comp);
  for (const issue of issues) {
    console.log(`${issue.level === 'error' ? 'ERROR' : 'warn '} [${issue.code}]${issue.id ? ' ' + issue.id + ':' : ''} ${issue.message}`);
  }
  return issues;
}

function main(argv) {
  const opts = args(argv);
  const cmd = opts._[0] || 'help';
  switch (cmd) {
    case 'help': case '--help': case '-h':
      console.log(HELP); return 0;
    case 'init': {
      const name = opts._[1] || 'product';
      const file = opts._[2] || 'composition.html';
      if (fs.existsSync(file) && !opts.force) throw new Error(`${file} already exists (use --force to overwrite)`);
      fs.writeFileSync(file, hf7.template(name));
      console.log(`wrote ${file} from the "${name}" template`);
      console.log(`next: hf7 check ${file} && hf7 serve`);
      return 0;
    }
    case 'check': {
      const comp = load(opts._[1]);
      if (opts.json) {
        const issues = hf7.validate(comp);
        console.log(JSON.stringify({ ok: !issues.some((i) => i.level === 'error'), issues }, null, 2));
        return issues.some((i) => i.level === 'error') ? 1 : 0;
      }
      const issues = reportIssues(comp);
      const errors = issues.filter((i) => i.level === 'error').length;
      console.log(errors ? `check failed: ${errors} error(s), ${issues.length - errors} warning(s)`
        : `check passed: ${comp.elements.length} elements, ${comp.duration}s @ ${comp.fps}fps, ${issues.length} warning(s)`);
      return errors ? 1 : 0;
    }
    case 'info': {
      console.log(JSON.stringify(hf7.storyboard(load(opts._[1])), null, 2));
      return 0;
    }
    case 'storyboard': {
      const board = hf7.storyboard(load(opts._[1]));
      console.log(`${board.title} — ${board.width}x${board.height}, ${board.duration}s @ ${board.fps}fps (${board.frames} frames)`);
      for (const scene of board.scenes) {
        console.log(`\n${scene.start}s–${scene.end}s`);
        for (const el of scene.elements) {
          console.log(`  ${el.id} [${el.kind}/${el.anim}]${el.text ? ' ' + JSON.stringify(el.text) : ''}`);
        }
      }
      return 0;
    }
    case 'frame': {
      const comp = load(opts._[1]);
      writeOut(opts, hf7.frameSVG(comp, Number(opts.at || 0)));
      return 0;
    }
    case 'frames': {
      const comp = load(opts._[1]);
      const dir = opts['out-dir'] || 'frames';
      const { fps, count, frames } = hf7.renderFrames(comp, {
        fps: opts.fps ? Number(opts.fps) : undefined,
        allowMany: Boolean(opts['allow-many']),
      });
      fs.mkdirSync(dir, { recursive: true });
      for (const frame of frames) {
        fs.writeFileSync(path.join(dir, `frame-${String(frame.index).padStart(4, '0')}.svg`), frame.svg);
      }
      fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({
        title: comp.title, width: comp.width, height: comp.height,
        duration: comp.duration, fps, count,
        pattern: 'frame-%04d.svg',
      }, null, 2) + '\n');
      console.log(`wrote ${count} frames @ ${fps}fps to ${dir}/ (manifest.json included)`);
      return 0;
    }
    case 'animated': {
      writeOut(opts, hf7.animatedSVG(load(opts._[1])));
      return 0;
    }
    case 'sheet': {
      writeOut(opts, hf7.contactSheet(load(opts._[1]), {
        cols: opts.cols ? Number(opts.cols) : undefined,
        count: opts.count ? Number(opts.count) : undefined,
      }));
      return 0;
    }
    case 'captions': {
      const comp = load(opts._[1]);
      const format = String(opts.format || 'srt').toLowerCase();
      if (!['srt', 'vtt'].includes(format)) throw new Error('--format must be srt or vtt');
      if (!hf7.captionList(comp).length) console.error('note: composition has no caption elements');
      writeOut(opts, format === 'vtt' ? hf7.captionsVTT(comp) : hf7.captionsSRT(comp));
      return 0;
    }
    case 'serve': {
      const { startServer } = require('./server');
      const port = Number(opts.port || 4177);
      startServer(port).then((server) => {
        console.log(`HF7 studio: http://127.0.0.1:${server.address().port}/`);
      });
      return 0;
    }
    case 'demo': {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hf7-demo-'));
      const file = path.join(dir, 'product.html');
      fs.writeFileSync(file, hf7.template('product'));
      const comp = load(file);
      const issues = reportIssues(comp);
      fs.writeFileSync(path.join(dir, 'animated.svg'), hf7.animatedSVG(comp));
      fs.writeFileSync(path.join(dir, 'sheet.svg'), hf7.contactSheet(comp));
      fs.writeFileSync(path.join(dir, 'captions.srt'), hf7.captionsSRT(comp));
      const { count } = hf7.renderFrames(comp);
      console.log(`demo composition: ${comp.width}x${comp.height}, ${comp.duration}s, ${count} frames @ ${comp.fps}fps, ${issues.length} issue(s)`);
      console.log(`files in ${dir}: product.html, animated.svg, sheet.svg, captions.srt`);
      console.log('open animated.svg in a browser to watch it play');
      return 0;
    }
    default:
      console.error(`unknown command "${cmd}"\n\n${HELP}`);
      return 2;
  }
}

if (require.main === module) {
  try {
    const code = main(process.argv.slice(2));
    if (typeof code === 'number' && code !== 0) process.exitCode = code;
  } catch (err) {
    console.error('error: ' + err.message);
    process.exitCode = 1;
  }
}

module.exports = { main };
