// Builds the site into /dist on every Netlify publish.
// 1. Reads content.json (projects, On the boards, About photo).
// 2. Resizes every photo into web sizes (WebP), renames them for SEO, writes alt text.
// 3. Fills the markers in src/index.html and writes dist/index.html.
// Originals in /images are never changed.

import { readFile, writeFile, mkdir, rm, cp, access } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const DIST = path.join(ROOT, 'dist');
const OUT_IMG = path.join(DIST, 'images');
const WIDTHS = [800, 1400, 2000];   // web sizes made from each photo
const QUALITY = 78;                 // WebP quality

const content = JSON.parse(await readFile(path.join(ROOT, 'content.json'), 'utf8'));
const BRAND = content.brand || 'Max Warren Architect';

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const slug = s => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const pad = n => String(n).padStart(2, '0');
const brandSlug = slug(BRAND);
const exists = p => access(p).then(() => true, () => false);

let processed = 0, fallbacks = 0;

/** Load a photo from the images folder or a web address. Returns a Buffer or null. */
async function load(src) {
  if (/^https?:\/\//.test(src)) {
    try {
      const res = await fetch(src, { signal: AbortSignal.timeout(30000) });
      if (!res.ok) throw new Error(res.status);
      return Buffer.from(await res.arrayBuffer());
    } catch (e) { console.warn(`  ! could not download ${src} (${e.message}); using it as-is`); return null; }
  }
  const file = path.join(ROOT, src);
  if (!(await exists(file))) { console.warn(`  ! missing file ${src}`); return null; }
  return readFile(file);
}

/**
 * Make web sizes of one photo. Returns { html, wide } where html is an <img> tag.
 * name: SEO file name without extension, e.g. max-warren-architect-new-build-sandhill-house-01
 */
async function picture(src, name, alt, sizes, { lazy = true, share = false } = {}) {
  const lazyAttr = lazy ? ' loading="lazy" decoding="async"' : ' decoding="async"';
  const buf = src ? await load(src) : null;
  if (!buf) {   // could not process: still show the photo straight from its source
    fallbacks++;
    const url = /squarespace-cdn\.com/.test(src || '') && !/[?&]format=/.test(src) ? `${src}?format=1500w` : src;
    return { html: `<img src="${esc(url)}" alt="${esc(alt)}"${lazyAttr}>`, wide: false };
  }
  const base = sharp(buf, { failOn: 'none' }).rotate();          // respect camera orientation
  const meta = await base.metadata();
  const [w0, h0] = (meta.orientation || 1) >= 5 ? [meta.height, meta.width] : [meta.width, meta.height];
  let widths = WIDTHS.filter(w => w <= w0);
  if (!widths.length) widths = [w0];                              // small photo: keep its own size
  const files = [];
  for (const w of widths) {
    const file = `${name}-${w}.webp`;
    await base.clone().resize({ width: w, withoutEnlargement: true }).withIccProfile('srgb').webp({ quality: QUALITY }).toFile(path.join(OUT_IMG, file));
    files.push([file, w]);
  }
  processed++;
  if (share) await base.clone().resize({ width: 1200, height: 630, fit: 'cover' }).withIccProfile('srgb').jpeg({ quality: 82 }).toFile(path.join(OUT_IMG, `${name}-share.jpg`));
  const largest = files[files.length - 1];
  const mid = files.find(([, w]) => w >= 1400) || largest;
  const h = Math.round(largest[1] * h0 / w0);
  return {
    html: `<img src="images/${mid[0]}" srcset="${files.map(([f, w]) => `images/${f} ${w}w`).join(', ')}" sizes="${sizes}" width="${largest[1]}" height="${h}" alt="${esc(alt)}"${lazyAttr}>`,
    wide: w0 > h0 * 1.05,
    file: largest[0],
    share: share ? `${name}-share.jpg` : null,
  };
}

const article = w => (/^[aeiou]/i.test(w) ? 'an ' : 'a ') + w;
const where = p => [p.jobType && article(p.jobType.toLowerCase()), p.location && `in ${p.location}`].filter(Boolean).join(' ');
const autoAlt = (p, extra) => [extra || p.title, extra ? `at ${p.title}` : '', where(p) && `, ${where(p)}`, `, by ${BRAND}`].join(' ').replace(/\s+,/g, ',').replace(/\s+/g, ' ').trim();

// ---------- build ----------
await rm(DIST, { recursive: true, force: true });
await mkdir(OUT_IMG, { recursive: true });

const menu = [], cards = [], details = [];
let ogImage = '';

for (const [i, p] of content.projects.entries()) {
  const n = pad(i + 1);
  const name = [brandSlug, slug(p.jobType), p.slug || slug(p.title)].filter(Boolean).join('-');
  const id = p.slug || slug(p.title);
  console.log(`Project ${n}: ${p.title}`);

  // Homepage tile
  const cover = await picture(p.cover?.src, `${name}-cover`, p.cover?.alt || autoAlt(p),
    '(max-width:700px) 100vw, (max-width:900px) 50vw, 30vw', { lazy: i > 1, share: i === 0 });
  if (!ogImage && cover.share) ogImage = `images/${cover.share}`;
  menu.push(`      <a href="#${id}" data-project="${id}"><span>${n}</span>${esc(p.title)}</a>`);
  cards.push(`    <a class="card" href="#${id}" data-project="${id}" data-card="${id}">
      <figure class="frame" data-frame>${cover.html}</figure>
      <h2 class="reveal"><span>${esc(p.title)}</span></h2>
    </a>`);

  // Details list: Location, Completion, then Awards and Press when the project has any.
  // Every award/press item has a title and an optional link (empty url = plain text).
  const link = (text, url) => url
    ? `<a class="ln" href="${esc(url)}" target="_blank" rel="noopener">${esc(text)} ↗</a>` : esc(text);
  const rows = [];
  rows.push(['Location', esc(p.location || 'To confirm')]);
  if (p.completion) rows.push(['Completion', esc(p.completion)]);
  const awards = (p.awards || []).filter(a => a.title);
  const pressList = (p.press || []).filter(x => x.title || x.outlet);
  if (awards.length) rows.push(['Awards', awards.map(a => link(a.title, a.url)).join('<br>')]);
  if (pressList.length) rows.push(['Press', pressList.map(x => link(x.outlet || x.title, x.url)).join('<br>')]);

  // Gallery
  const gal = [];
  for (const [k, g] of (p.gallery || []).entries()) {
    const pic = await picture(g.src, `${name}-${pad(k + 1)}`, g.alt ? autoAlt(p, g.alt) : `${autoAlt(p)}, image ${k + 1}`,
      '(max-width:900px) 100vw, 37vw');
    gal.push(`      <figure class="reveal${pic.wide ? ' wide' : ''}">${pic.html.replace('(max-width:900px) 100vw, 37vw', pic.wide ? '(max-width:900px) 100vw, 75vw' : '(max-width:900px) 100vw, 37vw')}</figure>`);
  }

  // "In the media" list: linked items open the article; unlinked items are plain rows
  const pressItem = x => {
    const inner = `<span>${esc(x.title || x.outlet)}</span><span>${esc(x.title ? x.outlet : '')}</span><span>${x.url ? '↗' : ''}</span>`;
    return x.url ? `        <li><a class="item" href="${esc(x.url)}" target="_blank" rel="noopener">${inner}</a></li>`
                 : `        <li><div class="item">${inner}</div></li>`;
  };
  const press = pressList.length ? `
    <div class="press">
      <span class="label">In the media</span>
      <ul>
${pressList.map(pressItem).join('\n')}
      </ul>
    </div>` : '';

  details.push(`<template id="d-${id}" data-title="${n} — ${esc(p.title)}">
  <div class="p-inner">
    <div class="p-head">
      <h2 id="p-title" class="reveal">${esc(p.title)}</h2>
    </div>
    <div class="p-info">
      <div class="text reveal">
${(p.text || []).map(t => `        <p>${esc(t)}</p>`).join('\n')}
      </div>
      <dl class="reveal">
${rows.map(([l, v]) => `        <div><dt>${l}</dt><dd>${v}</dd></div>`).join('\n')}
      </dl>
    </div>
    <div class="p-gallery">
${gal.join('\n')}
    </div>${press}
    <div class="p-end">
      <button class="copy" data-share="${id}">Copy link to project</button>
      <button class="btn" data-close-panel>Close project <i>×</i></button>
    </div>
  </div>
</template>`);
}

// On the boards
console.log('On the boards');
const boards = [], counters = {};
for (const [k, b] of (content.onTheBoards || []).entries()) {
  const ps = slug(b.project);
  counters[ps] = (counters[ps] || 0) + 1;
  const file = ps ? `${brandSlug}-on-the-boards-${ps}-${pad(counters[ps])}` : `${brandSlug}-on-the-boards-${pad(k + 1)}`;
  const alt = b.alt || (b.project
    ? [b.project, b.caption].filter(Boolean).join(', ') + `, on the boards at ${BRAND}`
    : `Project in progress on the boards at ${BRAND}, image ${k + 1}`);
  const pic = await picture(b.src, file, alt, '(max-width:900px) 50vw, 25vw', { lazy: true });
  boards.push(`      <figure class="reveal">${pic.html}</figure>`);
}

// About photo
const ap = content.about?.photo;
const about = ap?.src ? (await picture(ap.src, `${brandSlug}-about`, ap.alt || `${BRAND}`, '(max-width:700px) 100vw, 37vw')).html : '';

// Fill the template
let html = await readFile(path.join(ROOT, 'src/index.html'), 'utf8');
const fill = (marker, value) => {
  if (!html.includes(marker)) throw new Error(`Template marker missing: ${marker}`);
  html = html.replace(marker, () => value);
};
fill('<!--@MENU_PROJECTS-->', menu.join('\n'));
fill('<!--@PROJECT_CARDS-->', cards.join('\n'));
fill('<!--@ON_THE_BOARDS-->', boards.join('\n'));
fill('<!--@PROJECT_DETAILS-->', details.join('\n\n'));
fill('<!--@ABOUT_PHOTO-->', about);
fill('{{OG_IMAGE}}', ogImage ? `${(process.env.URL || '').replace(/\/$/, '')}/${ogImage}` : '');   // link previews need a full address
// Only the live site (Netlify's "production" context) may appear on Google; previews ask search engines to ignore them.
if (process.env.CONTEXT !== 'production') {
  html = html.replace('<head>', '<head>\n<meta name="robots" content="noindex, nofollow">');
  console.log(`Preview build (${process.env.CONTEXT || 'local'}): search engines told not to index it.`);
}
await writeFile(path.join(DIST, 'index.html'), html);

// Anything in /media (e.g. hero.mp4) and /images/site (logos etc.) is published as-is
for (const dir of ['media', 'images/site']) {
  if (await exists(path.join(ROOT, dir))) await cp(path.join(ROOT, dir), path.join(DIST, dir), { recursive: true });
}

console.log(`Done: ${processed} photos optimised${fallbacks ? `, ${fallbacks} used straight from their source` : ''}.`);
