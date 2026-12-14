'use strict';
/*
 * HF7 core: HTML composition -> deterministic video frames.
 *
 * A composition is a small, safe subset of HTML. The root element carries
 * data-width / data-height / data-duration / data-fps / data-background.
 * Timed children carry data-start / data-duration and a data-anim.
 * The same code runs in Node (CLI, MCP, tests) and in the browser studio,
 * so a frame at time t is identical everywhere. No DOM, no dependencies,
 * no eval: composition markup is parsed as data, never executed.
 */

const ANIMS = ['none', 'fade', 'rise', 'slide-left', 'slide-right', 'zoom', 'pop', 'grow', 'type'];
const EASES = {
  linear: (p) => p,
  'ease-out': (p) => 1 - Math.pow(1 - p, 3),
  'ease-in': (p) => p * p * p,
  'ease-in-out': (p) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2),
  'ease-out-back': (p) => { const c = 1.70158; return 1 + (c + 1) * Math.pow(p - 1, 3) + c * Math.pow(p - 1, 2); },
};
const KINDS = ['text', 'box', 'circle', 'bar', 'caption', 'image'];

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function num(v, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}
function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
function round2(v) { return Math.round(v * 100) / 100; }

/* ------------------------------------------------------------------ parse */

function parseAttrs(attrText) {
  const attrs = {};
  const re = /([a-zA-Z][\w-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(attrText)) !== null) attrs[m[1].toLowerCase()] = m[2] != null ? m[2] : m[3];
  return attrs;
}

function decodeEntities(s) {
  return String(s)
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&');
}

function stripTags(s) {
  return decodeEntities(String(s).replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function kindFor(tag, attrs) {
  if (attrs['data-kind'] && KINDS.includes(attrs['data-kind'])) return attrs['data-kind'];
  if (tag === 'img') return 'image';
  if (['h1', 'h2', 'h3', 'p', 'span', 'li', 'figcaption'].includes(tag)) return 'text';
  return 'box';
}

function elementFrom(tag, attrs, inner, scene, index) {
  const kind = kindFor(tag, attrs);
  const start = num(attrs['data-start'], scene ? scene.start : 0);
  const duration = num(attrs['data-duration'], scene ? scene.duration : NaN);
  return {
    id: attrs.id || attrs['data-id'] || 'el-' + (index + 1),
    kind,
    tag,
    text: kind === 'text' || kind === 'caption' ? stripTags(inner) : '',
    src: kind === 'image' ? (attrs.src || '') : '',
    alt: attrs.alt || '',
    start,
    duration,
    delay: num(attrs['data-delay'], 0),
    x: num(attrs['data-x'], 0),
    y: num(attrs['data-y'], 0),
    w: num(attrs['data-w'], kind === 'circle' ? 120 : 0),
    h: num(attrs['data-h'], kind === 'bar' ? 14 : kind === 'circle' ? 120 : 0),
    size: num(attrs['data-size'], tag === 'h1' ? 72 : tag === 'h2' ? 48 : 32),
    color: attrs['data-color'] || '#ffffff',
    bg: attrs['data-bg'] || (kind === 'box' || kind === 'bar' || kind === 'circle' ? '#3b82f6' : ''),
    anim: attrs['data-anim'] || 'fade',
    ease: attrs['data-ease'] || 'ease-out',
    align: attrs['data-align'] || 'left',
    weight: num(attrs['data-weight'], tag === 'h1' || tag === 'h2' ? 700 : 400),
    radius: num(attrs['data-radius'], kind === 'box' ? 16 : 0),
    opacity: clamp(num(attrs['data-opacity'], 1), 0, 1),
    font: attrs['data-font'] || 'Inter, system-ui, sans-serif',
  };
}

/**
 * Parse a composition HTML string. Scenes (<section data-start ...>) give
 * their children default timing and paint a full-canvas background when
 * they carry data-bg. Script/style content is ignored, never run.
 */
function parseHTML(html) {
  const source = String(html || '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '');
  const rootMatch = source.match(/<(main|body|div)\b([^>]*)>/i);
  const rootAttrs = rootMatch ? parseAttrs(rootMatch[2]) : {};
  const comp = {
    title: rootAttrs['data-title'] || 'Untitled composition',
    width: Math.round(num(rootAttrs['data-width'], 1280)),
    height: Math.round(num(rootAttrs['data-height'], 720)),
    duration: num(rootAttrs['data-duration'], NaN),
    fps: Math.round(num(rootAttrs['data-fps'], 30)),
    background: rootAttrs['data-background'] || rootAttrs['data-bg'] || '#0b1020',
    elements: [],
  };

  // Walk tags in order, tracking the open scene (one level is enough for
  // compositions; nested sections inherit the innermost scene timing).
  const tagRe = /<(\/?)(section|h1|h2|h3|p|span|li|figcaption|div|img)\b([^>]*?)(\/?)>/gi;
  let scene = null;
  let m;
  let index = 0;
  const openStack = [];
  while ((m = tagRe.exec(source)) !== null) {
    const closing = m[1] === '/';
    const tag = m[2].toLowerCase();
    const attrs = parseAttrs(m[3] || '');
    const selfClosing = m[4] === '/' || tag === 'img';
    if (closing) {
      const open = openStack.pop();
      if (open && open.tag === 'section') scene = open.prevScene;
      continue;
    }
    if (tag === 'section') {
      const start = num(attrs['data-start'], 0);
      const duration = num(attrs['data-duration'], NaN);
      if (attrs['data-bg']) {
        comp.elements.push(elementFrom('div', {
          'data-kind': 'box', 'data-x': '0', 'data-y': '0',
          'data-w': String(comp.width), 'data-h': String(comp.height),
          'data-bg': attrs['data-bg'], 'data-anim': attrs['data-anim'] || 'fade',
          'data-start': String(start), 'data-duration': String(duration),
          'data-radius': '0', id: (attrs.id || 'scene') + '-bg',
        }, '', null, index++));
      }
      if (!selfClosing) {
        openStack.push({ tag, prevScene: scene });
        scene = { start, duration };
      }
      continue;
    }
    // Root container itself is not an element.
    if (tag === 'div' && attrs['data-width'] && comp.elements.length === 0 && !attrs['data-kind']) {
      if (!selfClosing) openStack.push({ tag, prevScene: scene });
      continue;
    }
    let inner = '';
    if (!selfClosing) {
      const closeIdx = source.toLowerCase().indexOf('</' + tag + '>', tagRe.lastIndex);
      inner = closeIdx === -1 ? '' : source.slice(tagRe.lastIndex, closeIdx);
      // Skip past this element's content so nested inline tags are not
      // double-counted as their own elements.
      if (closeIdx !== -1) tagRe.lastIndex = closeIdx + tag.length + 3;
    }
    comp.elements.push(elementFrom(tag, attrs, inner, scene, index++));
  }

  if (!Number.isFinite(comp.duration)) {
    comp.duration = comp.elements.reduce(
      (max, el) => Math.max(max, (el.start || 0) + (Number.isFinite(el.duration) ? el.duration : 0)), 0);
  }
  for (const el of comp.elements) {
    if (!Number.isFinite(el.duration)) el.duration = Math.max(0, comp.duration - el.start);
  }
  return comp;
}

function parseJSON(text) {
  const data = typeof text === 'string' ? JSON.parse(text) : text;
  const comp = {
    title: data.title || 'Untitled composition',
    width: Math.round(num(data.width, 1280)),
    height: Math.round(num(data.height, 720)),
    duration: num(data.duration, NaN),
    fps: Math.round(num(data.fps, 30)),
    background: data.background || '#0b1020',
    elements: (Array.isArray(data.elements) ? data.elements : []).map((raw, i) =>
      elementFrom(raw.tag || 'div', {
        id: raw.id, 'data-kind': raw.kind, 'data-start': raw.start,
        'data-duration': raw.duration, 'data-delay': raw.delay,
        'data-x': raw.x, 'data-y': raw.y, 'data-w': raw.w, 'data-h': raw.h,
        'data-size': raw.size, 'data-color': raw.color, 'data-bg': raw.bg,
        'data-anim': raw.anim, 'data-ease': raw.ease, 'data-align': raw.align,
        'data-weight': raw.weight, 'data-radius': raw.radius,
        'data-opacity': raw.opacity, 'data-font': raw.font, src: raw.src, alt: raw.alt,
      }, raw.text || '', null, i)),
  };
  if (!Number.isFinite(comp.duration)) {
    comp.duration = comp.elements.reduce((max, el) => Math.max(max, el.start + el.duration), 0);
  }
  return comp;
}

function parseComposition(input) {
  const text = String(input || '').trim();
  return text.startsWith('{') ? parseJSON(text) : parseHTML(text);
}

function toJSON(comp) {
  return JSON.stringify(comp, null, 2) + '\n';
}

/* --------------------------------------------------------------- validate */

function hexToRgb(hex) {
  const m = String(hex || '').trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (!m) return null;
  let h = m[1];
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
}

function luminance(hex) {
  const rgb = hexToRgb(hex);
  if (!rgb) return null;
  const [r, g, b] = rgb.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two hex colours, or null if unparseable. */
function contrastRatio(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  if (la == null || lb == null) return null;
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la];
  return round2((hi + 0.05) / (lo + 0.05));
}

function validate(comp) {
  const issues = [];
  const add = (level, code, message, id) => issues.push({ level, code, message, ...(id ? { id } : {}) });
  if (!(comp.width >= 16 && comp.width <= 7680)) add('error', 'width', `width ${comp.width} is outside 16..7680`);
  if (!(comp.height >= 16 && comp.height <= 7680)) add('error', 'height', `height ${comp.height} is outside 16..7680`);
  if (!(comp.duration > 0)) add('error', 'duration', 'composition duration must be greater than 0 seconds');
  if (comp.duration > 3600) add('error', 'duration', 'composition duration over 1 hour is not supported');
  if (!(comp.fps >= 1 && comp.fps <= 60)) add('error', 'fps', `fps ${comp.fps} is outside 1..60`);
  if (!comp.elements.length) add('error', 'empty', 'composition has no elements');
  if (!hexToRgb(comp.background)) add('warning', 'background', `background "${comp.background}" is not a hex colour`);

  const seen = new Set();
  for (const el of comp.elements) {
    if (seen.has(el.id)) add('warning', 'duplicate-id', `duplicate element id "${el.id}"`, el.id);
    seen.add(el.id);
    if (!ANIMS.includes(el.anim)) add('error', 'anim', `unknown data-anim "${el.anim}" (use ${ANIMS.join(', ')})`, el.id);
    if (!EASES[el.ease]) add('warning', 'ease', `unknown data-ease "${el.ease}", ease-out will be used`, el.id);
    if (el.start < 0) add('error', 'timing', `starts before 0s (${el.start}s)`, el.id);
    if (!(el.duration > 0)) add('error', 'timing', 'duration must be greater than 0 seconds', el.id);
    if (comp.duration > 0 && el.start + el.duration > comp.duration + 0.001) {
      add('error', 'timing', `ends at ${round2(el.start + el.duration)}s, after the composition ends at ${round2(comp.duration)}s`, el.id);
    }
    if ((el.kind === 'text' || el.kind === 'caption') && !el.text) {
      add('warning', 'empty-text', 'text element has no text', el.id);
    }
    if (el.kind === 'image' && !/^https:\/\//.test(el.src)) {
      add('error', 'image-src', 'image src must be an https:// URL (local paths are not embedded)', el.id);
    }
    const estW = el.w || (el.kind === 'text' || el.kind === 'caption' ? el.text.length * el.size * 0.55 : 0);
    // For text, data-x is the anchor point: left edge, centre or right edge
    // depending on data-align. For shapes it is the left edge.
    let left = el.x;
    let right = el.x + estW;
    if (el.kind === 'text' || el.kind === 'caption') {
      if (el.align === 'center') { left = el.x - estW / 2; right = el.x + estW / 2; }
      if (el.align === 'right') { left = el.x - estW; right = el.x; }
    }
    if (el.x < -comp.width || el.x > comp.width || el.y < -comp.height || el.y > comp.height) {
      add('warning', 'off-canvas', `position (${el.x}, ${el.y}) is outside the ${comp.width}x${comp.height} canvas`, el.id);
    } else if (estW && right > comp.width + 1) {
      add('warning', 'overflow-x', `right edge at ${Math.round(right)}px passes the ${comp.width}px canvas`, el.id);
    } else if (estW && left < -1) {
      add('warning', 'overflow-x', `left edge at ${Math.round(left)}px passes the canvas edge`, el.id);
    }
    if (el.kind === 'text' && el.w && estW > el.w && el.text.length * el.size * 0.55 > el.w) {
      add('warning', 'text-overflow', `text is about ${Math.round(el.text.length * el.size * 0.55)}px wide at ${el.size}px, wider than its ${el.w}px box`, el.id);
    }
    if (el.kind === 'text' || el.kind === 'caption') {
      const ratio = contrastRatio(el.color, el.bg || comp.background);
      if (ratio != null && ratio < 3) {
        add('warning', 'contrast', `text contrast ${ratio}:1 against its background is below 3:1 and may be unreadable on video`, el.id);
      }
    }
    if (el.kind === 'caption' && el.text.length > 84) {
      add('warning', 'caption-length', `caption is ${el.text.length} characters; over ~84 is hard to read in time`, el.id);
    }
  }

  const captions = comp.elements.filter((e) => e.kind === 'caption')
    .sort((a, b) => a.start - b.start);
  for (let i = 1; i < captions.length; i++) {
    if (captions[i].start < captions[i - 1].start + captions[i - 1].duration) {
      add('warning', 'caption-overlap', `captions "${captions[i - 1].id}" and "${captions[i].id}" overlap in time`, captions[i].id);
    }
  }
  return issues;
}

function isValid(comp) {
  return !validate(comp).some((i) => i.level === 'error');
}

/* ------------------------------------------------------------------ state */

/**
 * Visual state of one element at time t (seconds).
 * Entrance plays over min(0.6s, duration/2) after start+delay; the last
 * 0.25s fades out unless the element runs to the end of the composition.
 */
function elementState(comp, el, t) {
  const local = t - el.start - el.delay;
  const visible = t >= el.start && t < el.start + el.duration;
  if (!visible) return { visible: false, opacity: 0, dx: 0, dy: 0, scale: 1, grow: 1, chars: el.text.length };
  const enterSpan = Math.min(0.6, el.duration / 2) || 0.001;
  const p = clamp(local / enterSpan, 0, 1);
  const e = (EASES[el.ease] || EASES['ease-out'])(p);
  const endsWithComp = el.start + el.duration >= comp.duration - 0.001;
  const exit = endsWithComp ? 1 : clamp((el.start + el.duration - t) / 0.25, 0, 1);
  const state = { visible: true, opacity: el.opacity * exit, dx: 0, dy: 0, scale: 1, grow: 1, chars: el.text.length, progress: round2(p) };
  switch (el.anim) {
    case 'fade': state.opacity *= e; break;
    case 'rise': state.opacity *= e; state.dy = (1 - e) * 48; break;
    case 'slide-left': state.opacity *= e; state.dx = (1 - e) * -80; break;
    case 'slide-right': state.opacity *= e; state.dx = (1 - e) * 80; break;
    case 'zoom': state.opacity *= e; state.scale = 0.6 + 0.4 * e; break;
    case 'pop': state.opacity *= clamp(e * 1.4, 0, 1); state.scale = Math.max(0.01, e); break;
    case 'grow': state.grow = Math.max(0.001, e); break;
    case 'type': {
      const typeSpan = Math.max(0.001, el.duration * 0.8);
      state.chars = Math.floor(clamp(local / typeSpan, 0, 1) * el.text.length);
      break;
    }
    default: break; // none
  }
  state.opacity = round2(clamp(state.opacity, 0, 1));
  state.dx = round2(state.dx); state.dy = round2(state.dy);
  state.scale = round2(state.scale); state.grow = round2(state.grow);
  return state;
}

/* ----------------------------------------------------------------- render */

function elementSVG(comp, el, t) {
  const s = elementState(comp, el, t);
  if (!s.visible || s.opacity <= 0) return '';
  const cx = el.x + (el.w || 0) / 2;
  const cy = el.y + (el.h || el.size || 0) / 2;
  const transform = `translate(${round2(el.x + s.dx)} ${round2(el.y + s.dy)})` +
    (s.scale !== 1 ? ` translate(${round2((el.w || 0) / 2)} ${round2(((el.h || el.size || 0)) / 2)}) scale(${s.scale}) translate(${round2(-(el.w || 0) / 2)} ${round2(-((el.h || el.size || 0)) / 2)})` : '');
  const common = `transform="${transform}" opacity="${s.opacity}" data-id="${esc(el.id)}"`;
  if (el.kind === 'box') {
    return `<rect ${common} x="0" y="0" width="${round2((el.w || 100) * s.grow)}" height="${el.h || 100}" rx="${el.radius}" fill="${esc(el.bg || '#3b82f6')}"/>`;
  }
  if (el.kind === 'circle') {
    const r = (el.w || 120) / 2;
    return `<circle ${common} cx="${round2(r)}" cy="${round2(r)}" r="${round2(r * s.grow)}" fill="${esc(el.bg || '#3b82f6')}"/>`;
  }
  if (el.kind === 'bar') {
    return `<g ${common}><rect x="0" y="0" width="${el.w || 200}" height="${el.h || 14}" rx="${(el.h || 14) / 2}" fill="#ffffff" opacity="0.18"/>` +
      `<rect x="0" y="0" width="${round2((el.w || 200) * s.grow)}" height="${el.h || 14}" rx="${(el.h || 14) / 2}" fill="${esc(el.bg || '#3b82f6')}"/></g>`;
  }
  if (el.kind === 'image') {
    return `<image ${common} x="0" y="0" width="${el.w || 320}" height="${el.h || 240}" href="${esc(el.src)}" preserveAspectRatio="xMidYMid slice"/>`;
  }
  // text / caption
  const shown = el.anim === 'type' ? el.text.slice(0, s.chars) : el.text;
  // data-x is the text anchor point (left / centre / right per data-align),
  // so the text itself always sits at local x=0.
  const anchor = el.align === 'center' ? 'middle' : el.align === 'right' ? 'end' : 'start';
  const textW = el.w || shown.length * el.size * 0.55;
  const pillX = el.align === 'center' ? -textW / 2 - 14 : el.align === 'right' ? -textW - 14 : -14;
  let pill = '';
  if (el.kind === 'caption') {
    const w = el.w || Math.min(comp.width - 80, shown.length * el.size * 0.55 + 48);
    const x = el.align === 'center' ? -w / 2 : el.align === 'right' ? -w : 0;
    pill = `<rect x="${round2(x)}" y="${round2(-el.size * 0.95)}" width="${round2(w)}" height="${round2(el.size * 1.5)}" rx="${round2(el.size * 0.35)}" fill="${esc(el.bg || '#000000')}" opacity="0.72"/>`;
  } else if (el.bg) {
    pill = `<rect x="${round2(pillX)}" y="${round2(-el.size * 0.95)}" width="${round2(textW + 28)}" height="${round2(el.size * 1.45)}" rx="${el.radius}" fill="${esc(el.bg)}"/>`;
  }
  return `<g ${common}>${pill}<text x="0" y="0" font-family="${esc(el.font)}" font-size="${el.size}" font-weight="${el.weight}" fill="${esc(el.color)}" text-anchor="${anchor}">${esc(shown)}</text></g>`;
}

function frameInner(comp, t) {
  return `<rect x="0" y="0" width="${comp.width}" height="${comp.height}" fill="${esc(comp.background)}"/>` +
    comp.elements.map((el) => elementSVG(comp, el, t)).filter(Boolean).join('');
}

/** One deterministic frame as a standalone SVG document. */
function frameSVG(comp, t) {
  const time = clamp(num(t, 0), 0, Math.max(0, comp.duration - 0.001));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${comp.width}" height="${comp.height}" viewBox="0 0 ${comp.width} ${comp.height}" data-time="${round2(time)}">` +
    `<title>${esc(comp.title)} @ ${round2(time)}s</title>${frameInner(comp, time)}</svg>\n`;
}

/** Frame sequence plan + SVGs. Capped so a typo cannot render for hours. */
function renderFrames(comp, opts = {}) {
  const fps = clamp(Math.round(num(opts.fps, comp.fps)), 1, 60);
  const count = Math.max(1, Math.round(comp.duration * fps));
  if (count > 3600 && !opts.allowMany) {
    throw new Error(`render would produce ${count} frames; pass allowMany/--allow-many if that is intended`);
  }
  const frames = [];
  for (let i = 0; i < count; i++) {
    const time = round2(i / fps);
    frames.push({ index: i, time, svg: frameSVG(comp, time) });
  }
  return { fps, count, frames };
}

/**
 * A single animated SVG that plays the whole composition in a browser:
 * every element gets CSS keyframes derived from its timing and animation.
 * This is the zero-tooling shareable output; for MP4, record the studio
 * canvas or feed `frames` output to ffmpeg (see README).
 */
function animatedSVG(comp) {
  const total = Math.max(0.001, comp.duration);
  const pct = (t) => round2(clamp(t / total, 0, 1) * 100);
  let css = '';
  const body = comp.elements.map((el, i) => {
    const cls = 'hf7-' + i;
    const enter = Math.min(0.6, el.duration / 2);
    const from = { fade: 'opacity:0', rise: 'opacity:0;transform:translateY(48px)',
      'slide-left': 'opacity:0;transform:translateX(-80px)', 'slide-right': 'opacity:0;transform:translateX(80px)',
      zoom: 'opacity:0;transform:scale(.6)', pop: 'opacity:0;transform:scale(.01)',
      grow: 'transform:scaleX(.001)', type: 'opacity:1', none: 'opacity:1' }[el.anim] || 'opacity:0';
    const origin = el.anim === 'grow' ? 'transform-origin:left center;' : 'transform-origin:center;';
    css += `.${cls}{${origin}animation:${cls} ${round2(total)}s linear both}` +
      `@keyframes ${cls}{0%{opacity:0} ${pct(el.start)}%{${from}} ` +
      `${pct(el.start + el.delay + enter)}%{opacity:${el.opacity};transform:none} ` +
      `${pct(el.start + el.duration - 0.25)}%{opacity:${el.opacity}} ` +
      `${pct(el.start + el.duration)}%{opacity:0} 100%{opacity:0}}`;
    // Render the element in its settled state, then let CSS drive it.
    const settled = { ...el, anim: 'none', delay: 0 };
    const svg = elementSVG(comp, settled, clamp(el.start + enter + 0.01, 0, total - 0.001));
    return svg ? `<g class="${cls}">${svg}</g>` : '';
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${comp.width}" height="${comp.height}" viewBox="0 0 ${comp.width} ${comp.height}">` +
    `<title>${esc(comp.title)}</title><style>${css}</style>` +
    `<rect x="0" y="0" width="${comp.width}" height="${comp.height}" fill="${esc(comp.background)}"/>${body}</svg>\n`;
}

/** Contact sheet: evenly spaced frames in one SVG grid. */
function contactSheet(comp, opts = {}) {
  const cols = clamp(Math.round(num(opts.cols, 4)), 1, 12);
  const count = clamp(Math.round(num(opts.count, 12)), 1, 60);
  const thumbW = 320;
  const thumbH = Math.round(thumbW * comp.height / comp.width);
  const rows = Math.ceil(count / cols);
  const scale = thumbW / comp.width;
  let cells = '';
  for (let i = 0; i < count; i++) {
    const t = count === 1 ? 0 : (i / (count - 1)) * Math.max(0, comp.duration - 0.05);
    const x = (i % cols) * (thumbW + 8) + 8;
    const y = Math.floor(i / cols) * (thumbH + 28) + 8;
    cells += `<g transform="translate(${x} ${y})"><g transform="scale(${round2(scale * 1000) / 1000})">${frameInner(comp, t)}</g>` +
      `<text x="2" y="${thumbH + 18}" font-family="monospace" font-size="13" fill="#888">${round2(t)}s</text></g>`;
  }
  const w = cols * (thumbW + 8) + 8;
  const h = rows * (thumbH + 28) + 8;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#111"/>${cells}</svg>\n`;
}

/* --------------------------------------------------------------- captions */

function captionList(comp) {
  return comp.elements.filter((e) => e.kind === 'caption' && e.text)
    .map((e) => ({ start: e.start, end: e.start + e.duration, text: e.text }))
    .sort((a, b) => a.start - b.start);
}

function stamp(seconds, sep) {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const milli = ms % 1000;
  const pad = (v, n) => String(v).padStart(n, '0');
  return `${pad(h, 2)}:${pad(m, 2)}:${pad(s, 2)}${sep}${pad(milli, 3)}`;
}

function captionsSRT(comp) {
  return captionList(comp).map((c, i) =>
    `${i + 1}\n${stamp(c.start, ',')} --> ${stamp(c.end, ',')}\n${c.text}\n`).join('\n');
}

function captionsVTT(comp) {
  return 'WEBVTT\n\n' + captionList(comp).map((c) =>
    `${stamp(c.start, '.')} --> ${stamp(c.end, '.')}\n${c.text}\n`).join('\n');
}

/* -------------------------------------------------------------- storyboard */

function storyboard(comp) {
  const scenes = [];
  const sorted = [...comp.elements].sort((a, b) => a.start - b.start);
  for (const el of sorted) {
    const key = `${el.start}-${el.start + el.duration}`;
    let scene = scenes.find((s) => s.key === key);
    if (!scene) {
      scene = { key, start: el.start, end: round2(el.start + el.duration), elements: [] };
      scenes.push(scene);
    }
    scene.elements.push({ id: el.id, kind: el.kind, anim: el.anim, text: el.text.slice(0, 80) });
  }
  return {
    title: comp.title, width: comp.width, height: comp.height,
    duration: comp.duration, fps: comp.fps,
    frames: Math.max(1, Math.round(comp.duration * comp.fps)),
    elements: comp.elements.length,
    captions: captionList(comp).length,
    scenes: scenes.map(({ key, ...rest }) => rest),
  };
}

/* --------------------------------------------------------------- templates */

const TEMPLATES = {
  product: `<main data-title="Product intro" data-width="1280" data-height="720" data-duration="6" data-fps="30" data-background="#0b1020">
  <section data-start="0" data-duration="3">
    <h1 data-x="90" data-y="300" data-size="84" data-color="#ffffff" data-anim="rise">Ship it faster</h1>
    <p data-x="92" data-y="372" data-size="34" data-color="#9fb3d9" data-anim="fade" data-delay="0.25">One HTML file becomes a video.</p>
    <div data-kind="bar" data-x="92" data-y="430" data-w="420" data-h="12" data-bg="#38bdf8" data-anim="grow" data-delay="0.4"></div>
  </section>
  <section data-start="3" data-duration="3" data-bg="#101a33">
    <h2 data-x="90" data-y="300" data-size="64" data-color="#ffffff" data-anim="slide-left">Deterministic frames</h2>
    <p data-x="92" data-y="372" data-size="32" data-color="#9fb3d9" data-anim="fade" data-delay="0.2">Same input, same frame, every machine.</p>
    <p data-kind="caption" data-x="640" data-y="660" data-w="900" data-size="30" data-align="center" data-color="#ffffff" data-anim="fade">Captions export to SRT and VTT.</p>
  </section>
</main>
`,
  explainer: `<main data-title="Explainer" data-width="1280" data-height="720" data-duration="9" data-fps="30" data-background="#fdfbf7">
  <section data-start="0" data-duration="3">
    <h1 data-x="90" data-y="260" data-size="76" data-color="#17202b" data-anim="rise">The problem</h1>
    <p data-x="92" data-y="340" data-size="34" data-color="#4b5a6a" data-anim="fade" data-delay="0.2">Video edits are hard to review in a pull request.</p>
  </section>
  <section data-start="3" data-duration="3">
    <h1 data-x="90" data-y="260" data-size="76" data-color="#17202b" data-anim="rise">The fix</h1>
    <p data-x="92" data-y="340" data-size="34" data-color="#4b5a6a" data-anim="type">Write the video as HTML. Diff it like code.</p>
  </section>
  <section data-start="6" data-duration="3">
    <h1 data-x="90" data-y="260" data-size="76" data-color="#17202b" data-anim="pop">Render anywhere</h1>
    <div data-kind="bar" data-x="92" data-y="330" data-w="520" data-h="14" data-bg="#f59e0b" data-anim="grow" data-delay="0.2"></div>
    <p data-x="92" data-y="410" data-size="32" data-color="#4b5a6a" data-anim="fade" data-delay="0.35">Frames, animated SVG, captions — no install.</p>
  </section>
</main>
`,
  social: `<main data-title="Social short" data-width="1080" data-height="1920" data-duration="5" data-fps="30" data-background="#12071f">
  <section data-start="0" data-duration="5">
    <div data-kind="circle" data-x="780" data-y="180" data-w="220" data-bg="#7c3aed" data-anim="zoom"></div>
    <h1 data-x="80" data-y="760" data-size="110" data-color="#ffffff" data-anim="rise">HTML in.</h1>
    <h1 data-x="80" data-y="900" data-size="110" data-color="#c4b5fd" data-anim="rise" data-delay="0.35">Video out.</h1>
    <p data-kind="caption" data-x="540" data-y="1760" data-w="920" data-size="44" data-align="center" data-color="#ffffff" data-anim="fade" data-delay="0.6">Made with a text editor.</p>
  </section>
</main>
`,
  blank: `<main data-title="Untitled" data-width="1280" data-height="720" data-duration="4" data-fps="30" data-background="#0b1020">
  <section data-start="0" data-duration="4">
    <h1 data-x="90" data-y="340" data-size="72" data-color="#ffffff" data-anim="rise">Your title</h1>
  </section>
</main>
`,
};

function template(name) {
  const key = String(name || 'product').toLowerCase();
  if (!TEMPLATES[key]) throw new Error(`unknown template "${name}" (use ${Object.keys(TEMPLATES).join(', ')})`);
  return TEMPLATES[key];
}

const api = {
  ANIMS, EASES, KINDS, TEMPLATES,
  parseHTML, parseJSON, parseComposition, toJSON,
  validate, isValid, contrastRatio,
  elementState, frameSVG, frameInner, renderFrames, animatedSVG, contactSheet,
  captionList, captionsSRT, captionsVTT, storyboard, template, esc,
};

if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof window !== 'undefined') window.HF7 = api;
