/**
 * Minimal, dependency-free SWF reader for pulling archived YouTube player
 * artwork out of Wayback copies of the Flash players. It never runs Flash:
 * it decompresses the file, walks the tags and converts stored vector shapes
 * (DefineShape 1–4), lossless bitmaps and first-frame sprites to SVG.
 *
 *   readSwf(buffer)            -> { version, rect, tags }
 *   swfSymbolsToSvg(buffer)    -> Map<exportName, { svg, width, height }>
 *   as2Constants(buffer, re)   -> per-class colour / number constants pushed by
 *                                 AS2 DoInitAction code (used to recover colours
 *                                 of controls the player drew in code).
 */
import zlib from 'node:zlib';

export class BitReader {
  constructor(buf, pos = 0) { this.buf = buf; this.pos = pos; this.bit = 0; }
  align() { if (this.bit) { this.bit = 0; this.pos += 1; } }
  u8() { this.align(); return this.buf[this.pos++]; }
  u16() { this.align(); const v = this.buf.readUInt16LE(this.pos); this.pos += 2; return v; }
  s16() { this.align(); const v = this.buf.readInt16LE(this.pos); this.pos += 2; return v; }
  u32() { this.align(); const v = this.buf.readUInt32LE(this.pos); this.pos += 4; return v; }
  ub(n) {
    let v = 0;
    for (let i = 0; i < n; i += 1) {
      v = (v << 1) | ((this.buf[this.pos] >> (7 - this.bit)) & 1);
      if (++this.bit === 8) { this.bit = 0; this.pos += 1; }
    }
    return v >>> 0;
  }
  sb(n) { if (!n) return 0; const v = this.ub(n); return v & (1 << (n - 1)) ? v - 2 ** n : v; }
  fb(n) { return this.sb(n) / 65536; }
  rect() { const n = this.ub(5); return { xmin: this.sb(n), xmax: this.sb(n), ymin: this.sb(n), ymax: this.sb(n) }; }
  str() { this.align(); let e = this.pos; while (this.buf[e]) e += 1; const s = this.buf.toString('utf8', this.pos, e); this.pos = e + 1; return s; }
  rgb() { return [this.u8(), this.u8(), this.u8(), 255]; }
  rgba() { return [this.u8(), this.u8(), this.u8(), this.u8()]; }
  matrix() {
    this.align();
    const m = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
    if (this.ub(1)) { const n = this.ub(5); m.a = this.fb(n); m.d = this.fb(n); }
    if (this.ub(1)) { const n = this.ub(5); m.b = this.fb(n); m.c = this.fb(n); }
    const n = this.ub(5); m.tx = this.sb(n); m.ty = this.sb(n);
    this.align();
    return m;
  }
}

export function readSwf(buf) {
  const sig = buf.toString('ascii', 0, 3);
  let body;
  if (sig === 'FWS') body = buf.subarray(8);
  else if (sig === 'CWS') body = zlib.inflateSync(buf.subarray(8));
  else throw new Error(`unsupported SWF signature ${sig}`);
  const r = new BitReader(body);
  const rect = r.rect();
  r.align();
  r.u16(); r.u16(); // frame rate, frame count
  return { version: buf[3], rect, tags: walkTags(body, r.pos) };
}

function walkTags(data, start) {
  const tags = [];
  let pos = start;
  while (pos < data.length) {
    const code = data.readUInt16LE(pos); pos += 2;
    const type = code >> 6;
    let len = code & 0x3f;
    if (len === 0x3f) { len = data.readUInt32LE(pos); pos += 4; }
    tags.push({ type, data: data.subarray(pos, pos + len) });
    pos += len;
    if (type === 0) break;
  }
  return tags;
}

const hex = (c) => `#${c.slice(0, 3).map((v) => v.toString(16).padStart(2, '0')).join('')}`;
const opacity = (c) => (c[3] / 255).toFixed(3);

function encodePng(w, h, rgba) {
  const table = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = table[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const rows = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y += 1) rgba.copy(rows, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

/**
 * Convert every exported symbol of a SWF to a standalone SVG. With
 * { all: true } unexported characters are included too, keyed "char<id>"
 * (early players placed their artwork on the timeline without exporting it).
 */
export function swfSymbolsToSvg(buf, { all = false } = {}) {
  const swf = readSwf(buf);
  const chars = new Map();
  const exportsList = [];
  let uid = 0;

  const readFill = (r, ver) => {
    const type = r.u8();
    if (type === 0) return { type: 'solid', color: ver >= 3 ? r.rgba() : r.rgb() };
    if (type === 0x10 || type === 0x12 || type === 0x13) {
      const m = r.matrix();
      r.ub(2); r.ub(2);
      const num = r.ub(4);
      const stops = [];
      for (let i = 0; i < num; i += 1) stops.push({ ratio: r.u8(), color: ver >= 3 ? r.rgba() : r.rgb() });
      if (type === 0x13) r.s16();
      return { type: type === 0x10 ? 'linear' : 'radial', m, stops };
    }
    if (type >= 0x40 && type <= 0x43) { const id = r.u16(); return { type: 'bitmap', id, m: r.matrix() }; }
    throw new Error(`fill type ${type}`);
  };
  const readFills = (r, ver) => {
    let n = r.u8(); if (n === 0xff && ver >= 2) n = r.u16();
    return Array.from({ length: n }, () => readFill(r, ver));
  };
  const readLines = (r, ver) => {
    let n = r.u8(); if (n === 0xff) n = r.u16();
    const list = [];
    for (let i = 0; i < n; i += 1) {
      if (ver === 4) {
        const width = r.u16(); r.ub(2); const join = r.ub(2); const hasFill = r.ub(1);
        r.ub(1); r.ub(1); r.ub(1); r.ub(5); r.ub(1); r.ub(2);
        if (join === 2) r.u16();
        list.push(hasFill ? { width, color: readFill(r, ver).color || [0, 0, 0, 255] } : { width, color: r.rgba() });
      } else list.push({ width: r.u16(), color: ver >= 3 ? r.rgba() : r.rgb() });
    }
    return list;
  };
  const paint = (fill, defs) => {
    if (!fill) return 'none';
    if (fill.type === 'solid') return `${hex(fill.color)}" fill-opacity="${opacity(fill.color)}`;
    if (fill.type === 'bitmap') {
      const bm = chars.get(fill.id);
      if (!bm || bm.kind !== 'bitmap') return '#808080';
      const id = `p${uid++}`; const { a, b, c, d, tx, ty } = fill.m;
      let maskAttr = '';
      if (bm.maskHref) {
        const mid = `m${uid++}`;
        defs.push(`<mask id="${mid}" maskUnits="userSpaceOnUse" x="0" y="0" width="${bm.w}" height="${bm.h}" style="mask-type:alpha"><image href="${bm.maskHref}" width="${bm.w}" height="${bm.h}"/></mask>`);
        maskAttr = ` mask="url(#${mid})"`;
      }
      defs.push(`<pattern id="${id}" patternUnits="userSpaceOnUse" width="${bm.w}" height="${bm.h}" patternTransform="matrix(${a} ${b} ${c} ${d} ${tx} ${ty})"><image href="${bm.href}" width="${bm.w}" height="${bm.h}"${maskAttr}/></pattern>`);
      return `url(#${id})`;
    }
    const id = `g${uid++}`; const { a, b, c, d, tx, ty } = fill.m;
    const stops = fill.stops.map((s) => `<stop offset="${(s.ratio / 255).toFixed(3)}" stop-color="${hex(s.color)}" stop-opacity="${opacity(s.color)}"/>`).join('');
    const tf = `gradientTransform="matrix(${a} ${b} ${c} ${d} ${tx} ${ty})"`;
    defs.push(fill.type === 'linear'
      ? `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="-16384" x2="16384" y1="0" y2="0" ${tf}>${stops}</linearGradient>`
      : `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="16384" ${tf}>${stops}</radialGradient>`);
    return `url(#${id})`;
  };

  const defineShape = (data, ver) => {
    const r = new BitReader(data);
    const id = r.u16();
    const bounds = r.rect(); r.align();
    if (ver === 4) { r.rect(); r.align(); r.u8(); }
    let fills = readFills(r, ver); let lines = readLines(r, ver);
    r.align();
    let nf = r.ub(4); let nl = r.ub(4);
    const groups = [];
    let group = { fills, lines, fillEdges: new Map(), lineEdges: new Map() }; groups.push(group);
    let x = 0; let y = 0; let f0 = 0; let f1 = 0; let ls = 0;
    const push = (map, key, edge) => { if (!map.has(key)) map.set(key, []); map.get(key).push(edge); };
    const add = (e) => {
      if (f1) push(group.fillEdges, f1, e);
      if (f0) push(group.fillEdges, f0, { x0: e.x1, y0: e.y1, x1: e.x0, y1: e.y0, cx: e.cx, cy: e.cy });
      if (ls) push(group.lineEdges, ls, e);
    };
    for (;;) {
      if (!r.ub(1)) {
        const flags = r.ub(5);
        if (!flags) break;
        if (flags & 1) { const n = r.ub(5); x = r.sb(n); y = r.sb(n); }
        if (flags & 2) f0 = r.ub(nf);
        if (flags & 4) f1 = r.ub(nf);
        if (flags & 8) ls = r.ub(nl);
        if (flags & 16) {
          r.align(); fills = readFills(r, ver); lines = readLines(r, ver); r.align();
          nf = r.ub(4); nl = r.ub(4);
          group = { fills, lines, fillEdges: new Map(), lineEdges: new Map() }; groups.push(group);
          f0 = 0; f1 = 0; ls = 0;
        }
      } else if (r.ub(1)) {
        const n = r.ub(4) + 2; let dx = 0; let dy = 0;
        if (r.ub(1)) { dx = r.sb(n); dy = r.sb(n); } else if (r.ub(1)) dy = r.sb(n); else dx = r.sb(n);
        add({ x0: x, y0: y, x1: x + dx, y1: y + dy }); x += dx; y += dy;
      } else {
        const n = r.ub(4) + 2;
        const cx = x + r.sb(n); const cy = y + r.sb(n);
        const ax = cx + r.sb(n); const ay = cy + r.sb(n);
        add({ x0: x, y0: y, x1: ax, y1: ay, cx, cy }); x = ax; y = ay;
      }
    }
    const seg = (e) => (e.cx !== undefined ? `Q${e.cx} ${e.cy} ${e.x1} ${e.y1}` : `L${e.x1} ${e.y1}`);
    const chain = (edges) => {
      const pending = edges.slice(); let d = '';
      while (pending.length) {
        let cur = pending.shift(); d += `M${cur.x0} ${cur.y0}${seg(cur)}`;
        const sx = cur.x0; const sy = cur.y0;
        for (;;) {
          if (cur.x1 === sx && cur.y1 === sy) { d += 'Z'; break; }
          const i = pending.findIndex((e) => e.x0 === cur.x1 && e.y0 === cur.y1);
          if (i < 0) break;
          [cur] = pending.splice(i, 1); d += seg(cur);
        }
      }
      return d;
    };
    const defs = []; const out = [];
    for (const g of groups) {
      for (const [idx, edges] of g.fillEdges) out.push(`<path fill-rule="evenodd" d="${chain(edges)}" fill="${paint(g.fills[idx - 1], defs)}"/>`);
      for (const [idx, edges] of g.lineEdges) {
        const l = g.lines[idx - 1];
        out.push(`<path fill="none" stroke-linecap="round" stroke-linejoin="round" d="${edges.map((e) => `M${e.x0} ${e.y0}${seg(e)}`).join('')}" stroke="${hex(l.color)}" stroke-opacity="${opacity(l.color)}" stroke-width="${Math.max(l.width, 20)}"/>`);
      }
    }
    chars.set(id, { kind: 'shape', inner: `<defs>${defs.join('')}</defs>${out.join('')}`, bounds });
  };

  const defineBitmap = (data, alpha) => {
    const r = new BitReader(data);
    const id = r.u16(); const fmt = r.u8(); const w = r.u16(); const h = r.u16();
    const tableSize = fmt === 3 ? r.u8() + 1 : 0;
    const raw = zlib.inflateSync(data.subarray(r.pos));
    const rgba = Buffer.alloc(w * h * 4);
    if (fmt === 5) {
      for (let i = 0; i < w * h; i += 1) {
        const A = alpha ? raw[i * 4] : 255;
        let R = raw[i * 4 + 1]; let G = raw[i * 4 + 2]; let B = raw[i * 4 + 3];
        if (alpha && A > 0 && A < 255) { R = Math.min(255, Math.round(R * 255 / A)); G = Math.min(255, Math.round(G * 255 / A)); B = Math.min(255, Math.round(B * 255 / A)); }
        rgba.set([R, G, B, A], i * 4);
      }
    } else if (fmt === 3) {
      const cs = alpha ? 4 : 3; const stride = (w + 3) & ~3;
      for (let yy = 0; yy < h; yy += 1) {
        for (let xx = 0; xx < w; xx += 1) {
          const ci = raw[tableSize * cs + yy * stride + xx];
          rgba.set([raw[ci * cs], raw[ci * cs + 1], raw[ci * cs + 2], alpha ? raw[ci * cs + 3] : 255], (yy * w + xx) * 4);
        }
      }
    } else return;
    const png = encodePng(w, h, rgba);
    chars.set(id, { kind: 'bitmap', w: w * 20, h: h * 20, href: `data:image/png;base64,${png.toString('base64')}`,
      bounds: { xmin: 0, ymin: 0, xmax: w * 20, ymax: h * 20 } });
  };

  /* DefineBitsJPEG2 / JPEG3: JPEG data (JPEG3 adds a zlib alpha plane, kept
   * as a separate alpha-only PNG used as an SVG mask). */
  const defineJpeg = (data, withAlpha) => {
    const id = data.readUInt16LE(0);
    let jpeg; let alphaRaw = null;
    if (withAlpha) {
      const len = data.readUInt32LE(2);
      jpeg = data.subarray(6, 6 + len);
      try { alphaRaw = zlib.inflateSync(data.subarray(6 + len)); } catch (_) { alphaRaw = null; }
    } else jpeg = data.subarray(2);
    // Old encoders prefix an empty SOI/EOI pair (FFD9 FFD8); drop it.
    if (jpeg[0] === 0xff && jpeg[1] === 0xd9 && jpeg[2] === 0xff && jpeg[3] === 0xd8) jpeg = jpeg.subarray(4);
    else if (jpeg[0] === 0xff && jpeg[1] === 0xd8 && jpeg[2] === 0xff && jpeg[3] === 0xd9) jpeg = jpeg.subarray(4);
    let w = 0; let h = 0;
    if (jpeg[0] === 0x89 && jpeg.toString('ascii', 1, 4) === 'PNG') { w = jpeg.readUInt32BE(16); h = jpeg.readUInt32BE(20); }
    else {
      for (let p = 2; p < jpeg.length - 8;) {
        if (jpeg[p] !== 0xff) { p += 1; continue; }
        const mk = jpeg[p + 1];
        if (mk === 0xd8 || mk === 0xd9 || mk === 0x01 || (mk >= 0xd0 && mk <= 0xd7) || mk === 0xff) { p += 2; continue; }
        if (mk >= 0xc0 && mk <= 0xcf && mk !== 0xc4 && mk !== 0xc8 && mk !== 0xcc) { h = jpeg.readUInt16BE(p + 5); w = jpeg.readUInt16BE(p + 7); break; }
        p += 2 + jpeg.readUInt16BE(p + 2);
      }
    }
    if (!w || !h) return;
    const mime = jpeg[0] === 0x89 ? 'image/png' : jpeg.toString('ascii', 0, 3) === 'GIF' ? 'image/gif' : 'image/jpeg';
    let maskHref = null;
    if (alphaRaw && alphaRaw.length >= w * h) {
      const rgba = Buffer.alloc(w * h * 4, 255);
      for (let i = 0; i < w * h; i += 1) rgba[i * 4 + 3] = alphaRaw[i];
      maskHref = `data:image/png;base64,${encodePng(w, h, rgba).toString('base64')}`;
    }
    chars.set(id, { kind: 'bitmap', w: w * 20, h: h * 20, href: `data:${mime};base64,${jpeg.toString('base64')}`, maskHref,
      bounds: { xmin: 0, ymin: 0, xmax: w * 20, ymax: h * 20 } });
  };

  const defineSprite = (data) => {
    const id = data.readUInt16LE(0);
    const display = new Map();
    for (const t of walkTags(data, 4)) {
      if (t.type === 1) break; // first frame only
      if (t.type === 26 || t.type === 70) {
        const r = new BitReader(t.data);
        const fl = r.u8(); const fl2 = t.type === 70 ? r.u8() : 0;
        const depth = r.u16();
        if (t.type === 70 && (fl2 & 0x08)) r.str();
        const entry = display.get(depth) || {};
        if (fl & 0x02) entry.char = r.u16();
        if (fl & 0x04) entry.m = r.matrix();
        if (fl & 0x08) {
          r.align(); const hasAdd = r.ub(1); const hasMult = r.ub(1); const n = r.ub(4);
          const m = [1, 1, 1, 1]; const a = [0, 0, 0, 0];
          if (hasMult) for (let i = 0; i < 4; i += 1) m[i] = r.sb(n) / 256;
          if (hasAdd) for (let i = 0; i < 4; i += 1) a[i] = r.sb(n);
          entry.alpha = Math.max(0, Math.min(1, m[3] + a[3] / 255));
        }
        if (fl & 0x40) entry.clip = true;
        display.set(depth, entry);
      } else if (t.type === 28) display.delete(new BitReader(t.data).u16());
    }
    chars.set(id, { kind: 'sprite', items: [...display.entries()].sort((p, q) => p[0] - q[0]).map(([, v]) => v) });
  };

  let jpegTables = null;
  for (const t of swf.tags) {
    try {
      if (t.type === 2) defineShape(t.data, 1);
      else if (t.type === 22) defineShape(t.data, 2);
      else if (t.type === 32) defineShape(t.data, 3);
      else if (t.type === 83) defineShape(t.data, 4);
      else if (t.type === 20) defineBitmap(t.data, false);
      else if (t.type === 36) defineBitmap(t.data, true);
      else if (t.type === 8) jpegTables = t.data;
      else if (t.type === 6 && jpegTables) {
        // DefineBits: image data shares the file-wide JPEGTables; splice them in.
        let tables = jpegTables; let img = t.data.subarray(2);
        if (tables[0] === 0xff && tables[1] === 0xd9) tables = tables.subarray(4);
        if (tables[tables.length - 2] === 0xff && tables[tables.length - 1] === 0xd9) tables = tables.subarray(0, -2);
        if (img[0] === 0xff && img[1] === 0xd9) img = img.subarray(4);
        if (img[0] === 0xff && img[1] === 0xd8) img = img.subarray(2);
        defineJpeg(Buffer.concat([t.data.subarray(0, 2), tables, img]), false);
      }
      else if (t.type === 21) defineJpeg(t.data, false);
      else if (t.type === 35) defineJpeg(t.data, true);
      else if (t.type === 39) defineSprite(t.data);
      else if (t.type === 56 || t.type === 76) {
        const r = new BitReader(t.data); const n = r.u16();
        for (let i = 0; i < n; i += 1) { const id = r.u16(); const name = r.str(); if (!name.startsWith('__Packages')) exportsList.push({ id, name }); }
      }
    } catch (_) { /* skip a tag this reader does not understand */ }
  }

  const render = (id, depth = 0) => {
    const c = chars.get(id);
    if (!c || depth > 12) return { svg: '', b: null };
    if (c.kind === 'shape') return { svg: c.inner, b: c.bounds };
    if (c.kind === 'bitmap') return { svg: `<image href="${c.href}" width="${c.w}" height="${c.h}"/>`, b: c.bounds };
    let svg = ''; let b = null;
    for (const it of c.items) {
      if (it.clip || it.char === undefined) continue;
      const child = render(it.char, depth + 1);
      if (!child.svg) continue;
      const m = it.m || { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
      svg += `<g transform="matrix(${m.a} ${m.b} ${m.c} ${m.d} ${m.tx} ${m.ty})"${it.alpha !== undefined ? ` opacity="${it.alpha.toFixed(3)}"` : ''}>${child.svg}</g>`;
      if (child.b) {
        for (const [px, py] of [[child.b.xmin, child.b.ymin], [child.b.xmax, child.b.ymin], [child.b.xmin, child.b.ymax], [child.b.xmax, child.b.ymax]]) {
          const X = m.a * px + m.c * py + m.tx; const Y = m.b * px + m.d * py + m.ty;
          b = b || { xmin: X, xmax: X, ymin: Y, ymax: Y };
          b.xmin = Math.min(b.xmin, X); b.xmax = Math.max(b.xmax, X); b.ymin = Math.min(b.ymin, Y); b.ymax = Math.max(b.ymax, Y);
        }
      }
    }
    return { svg, b };
  };

  const result = new Map();
  if (all) {
    const named = new Set(exportsList.map((e) => e.id));
    for (const [id, c] of chars) if (!named.has(id) && c.kind !== 'bitmap') exportsList.push({ id, name: `char${id}` });
  }
  for (const { id, name } of exportsList) {
    const { svg, b } = render(id);
    if (!svg || !b) continue;
    const width = (b.xmax - b.xmin) / 20; const height = (b.ymax - b.ymin) / 20;
    result.set(name, {
      width, height,
      svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${b.xmin} ${b.ymin} ${b.xmax - b.xmin} ${b.ymax - b.ymin}">${svg}</svg>`,
    });
  }
  return result;
}

/** Colours (0xRRGGBB integers) pushed by each AS2 class whose export name matches `re`. */
export function as2Constants(buf, re) {
  const swf = readSwf(buf);
  const names = new Map();
  for (const t of swf.tags) {
    if (t.type !== 56) continue;
    const r = new BitReader(t.data); const n = r.u16();
    for (let i = 0; i < n; i += 1) { const id = r.u16(); names.set(id, r.str()); }
  }
  const out = {};
  for (const t of swf.tags) {
    if (t.type !== 59) continue;
    const name = names.get(t.data.readUInt16LE(0)) || '';
    if (!re.test(name)) continue;
    const d = t.data.subarray(2); let pos = 0; const colors = [];
    while (pos < d.length) {
      const code = d[pos++];
      if (code === 0) continue;
      let len = 0;
      if (code >= 0x80) { len = d.readUInt16LE(pos); pos += 2; }
      const body = d.subarray(pos, pos + len); pos += len;
      if (code !== 0x96) continue;
      let p = 0;
      while (p < body.length) {
        const ty = body[p++];
        if (ty === 0) { while (body[p]) p += 1; p += 1; } else if (ty === 1) p += 4;
        else if (ty === 4 || ty === 5 || ty === 8) p += 1;
        else if (ty === 6) p += 8;
        else if (ty === 7) { const v = body.readInt32LE(p); p += 4; if (v > 0xff && v <= 0xffffff) colors.push(`#${v.toString(16).padStart(6, '0')}`); }
        else if (ty === 9) p += 2;
        else if (ty !== 2 && ty !== 3) break;
      }
    }
    out[name.replace(/^__Packages\./, '')] = [...new Set(colors)];
  }
  return out;
}
