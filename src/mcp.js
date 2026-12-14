#!/usr/bin/env node
'use strict';
/* Minimal MCP stdio server (JSON-RPC 2.0, newline-delimited). Zero dependencies. */
const readline = require('readline');
const hf7 = require('./hf7');

const TOOLS = [
  {
    name: 'hf7_template',
    description: 'Get a starter HF7 composition (HTML with data-start/data-duration timing). Templates: product, explainer, social, blank.',
    inputSchema: { type: 'object', properties: { name: { type: 'string' } } },
  },
  {
    name: 'hf7_check',
    description: 'Validate a composition: timing, unknown animations, off-canvas, text overflow, caption overlap, WCAG contrast. Returns issues plus a storyboard.',
    inputSchema: { type: 'object', properties: { source: { type: 'string' } }, required: ['source'] },
  },
  {
    name: 'hf7_frame',
    description: 'Render one deterministic frame of a composition at a time in seconds, as SVG.',
    inputSchema: {
      type: 'object',
      properties: { source: { type: 'string' }, at: { type: 'number' } },
      required: ['source'],
    },
  },
  {
    name: 'hf7_animated',
    description: 'Render the whole composition as one animated SVG that plays in a browser.',
    inputSchema: { type: 'object', properties: { source: { type: 'string' } }, required: ['source'] },
  },
  {
    name: 'hf7_captions',
    description: 'Export caption elements as SRT or WebVTT subtitles.',
    inputSchema: {
      type: 'object',
      properties: { source: { type: 'string' }, format: { type: 'string', enum: ['srt', 'vtt'] } },
      required: ['source'],
    },
  },
];

function callTool(name, args = {}) {
  switch (name) {
    case 'hf7_template': return hf7.template(args.name || 'product');
    case 'hf7_check': {
      const comp = hf7.parseComposition(args.source || '');
      const issues = hf7.validate(comp);
      return JSON.stringify({
        ok: !issues.some((i) => i.level === 'error'), issues, storyboard: hf7.storyboard(comp),
      }, null, 2);
    }
    case 'hf7_frame': return hf7.frameSVG(hf7.parseComposition(args.source || ''), Number(args.at || 0));
    case 'hf7_animated': return hf7.animatedSVG(hf7.parseComposition(args.source || ''));
    case 'hf7_captions': {
      const comp = hf7.parseComposition(args.source || '');
      return args.format === 'vtt' ? hf7.captionsVTT(comp) : hf7.captionsSRT(comp);
    }
    default: throw new Error(`unknown tool "${name}"`);
  }
}

function handle(msg) {
  if (msg.method === 'initialize') {
    return {
      protocolVersion: msg.params && msg.params.protocolVersion || '2024-11-05',
      capabilities: { tools: {} },
      serverInfo: { name: 'hf7', version: '1.0.0' },
    };
  }
  if (msg.method === 'tools/list') return { tools: TOOLS };
  if (msg.method === 'tools/call') {
    try {
      const text = callTool(msg.params.name, msg.params.arguments || {});
      return { content: [{ type: 'text', text }] };
    } catch (err) {
      return { content: [{ type: 'text', text: 'error: ' + err.message }], isError: true };
    }
  }
  if (msg.method === 'ping') return {};
  throw new Error(`unknown method "${msg.method}"`);
}

if (require.main === module) {
  const rl = readline.createInterface({ input: process.stdin });
  rl.on('line', (line) => {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    if (msg.id === undefined) return; // notification
    try {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: handle(msg) }) + '\n');
    } catch (err) {
      process.stdout.write(JSON.stringify({
        jsonrpc: '2.0', id: msg.id,
        error: { code: -32601, message: err.message },
      }) + '\n');
    }
  });
}

module.exports = { TOOLS, callTool, handle };
