'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const hf7 = require('./hf7');

const ROOT = path.join(__dirname, '..');

function send(res, status, type, body) {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 2 * 1024 * 1024) reject(new Error('body over 2 MB'));
    });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

/** Local studio server. Binds 127.0.0.1 only; compositions are data, never executed. */
function createServer() {
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (req.method === 'GET' && url.pathname === '/') {
        return send(res, 200, 'text/html; charset=utf-8',
          fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8'));
      }
      if (req.method === 'GET' && url.pathname === '/hf7.js') {
        return send(res, 200, 'text/javascript; charset=utf-8',
          fs.readFileSync(path.join(ROOT, 'src', 'hf7.js'), 'utf8'));
      }
      if (req.method === 'GET' && url.pathname === '/api/templates') {
        return send(res, 200, 'application/json', JSON.stringify({ templates: hf7.TEMPLATES }));
      }
      if (req.method === 'POST' && url.pathname.startsWith('/api/')) {
        const payload = JSON.parse(await readBody(req) || '{}');
        const comp = hf7.parseComposition(payload.source || '');
        if (url.pathname === '/api/check') {
          const issues = hf7.validate(comp);
          return send(res, 200, 'application/json', JSON.stringify({
            ok: !issues.some((i) => i.level === 'error'),
            issues, storyboard: hf7.storyboard(comp),
          }));
        }
        if (url.pathname === '/api/frame') {
          return send(res, 200, 'image/svg+xml', hf7.frameSVG(comp, Number(payload.at || 0)));
        }
        if (url.pathname === '/api/animated') {
          return send(res, 200, 'image/svg+xml', hf7.animatedSVG(comp));
        }
        if (url.pathname === '/api/captions') {
          const format = payload.format === 'vtt' ? 'vtt' : 'srt';
          return send(res, 200, 'text/plain; charset=utf-8',
            format === 'vtt' ? hf7.captionsVTT(comp) : hf7.captionsSRT(comp));
        }
      }
      return send(res, 404, 'text/plain', 'not found');
    } catch (err) {
      return send(res, 400, 'application/json', JSON.stringify({ error: err.message }));
    }
  });
}

function startServer(port = 4177) {
  const server = createServer();
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}

if (require.main === module) {
  startServer(Number(process.env.PORT || 4177)).then((server) => {
    console.log(`HF7 studio: http://127.0.0.1:${server.address().port}/`);
  });
}

module.exports = { createServer, startServer };
