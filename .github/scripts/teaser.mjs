// Renders a 15-second vertical teaser (720×1280) for every track that has none yet:
// stories/<id>.mp4 — the loudest 15 s of the track, spinning cover/disc, glowing waveform,
// title and artist. The Mini App's "В сторис" button posts it to Telegram Stories.
//
// In GitHub Actions (after the bot step): node .github/scripts/teaser.mjs
// Local test:  node teaser.mjs --local <site dir> --out <dir> [--only <id>]

import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const argv = process.argv.slice(2);
const opt = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
const LOCAL = opt('--local');
const OUT = opt('--out');
const ONLY = opt('--only');
const MAX_PER_RUN = 3;
const LEN = 15;

const GH_TOKEN = process.env.GITHUB_TOKEN;
const REPO = process.env.GITHUB_REPOSITORY;
const GH = 'https://api.github.com';
const log = (...a) => console.log(...a);
const parse = (s) => JSON.parse(String(s).replace(/^\uFEFF/, ''));

/* ------------------------------------------------------------ GitHub */
async function gh(p, { method = 'GET', body } = {}) {
  const res = await fetch(GH + p, {
    method,
    headers: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      Authorization: `Bearer ${GH_TOKEN}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(`GitHub ${method} ${p}: ${res.status} ${json.message || ''}`); e.status = res.status; throw e; }
  return json;
}
async function rawFile(sha, p) {
  const res = await fetch(`https://raw.githubusercontent.com/${REPO}/${sha}/${p.split('/').map(encodeURIComponent).join('/')}`);
  if (!res.ok) throw new Error(`download ${p}: ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}
async function commit(branch, files, message) {
  const entries = [];
  for (const f of files) {
    const blob = await gh(`/repos/${REPO}/git/blobs`, { method: 'POST', body: { content: f.buf.toString('base64'), encoding: 'base64' } });
    entries.push({ path: f.path, mode: '100644', type: 'blob', sha: blob.sha });
  }
  for (let attempt = 1; attempt <= 5; attempt++) {
    const ref = await gh(`/repos/${REPO}/git/ref/heads/${branch}`);
    const head = await gh(`/repos/${REPO}/git/commits/${ref.object.sha}`);
    const t = await gh(`/repos/${REPO}/git/trees`, { method: 'POST', body: { base_tree: head.tree.sha, tree: entries } });
    const c = await gh(`/repos/${REPO}/git/commits`, { method: 'POST', body: { message, tree: t.sha, parents: [ref.object.sha] } });
    try {
      await gh(`/repos/${REPO}/git/refs/heads/${branch}`, { method: 'PATCH', body: { sha: c.sha, force: false } });
      return c.sha;
    } catch (e) {
      if (e.status !== 422 || attempt === 5) throw e;
      await new Promise((r) => setTimeout(r, 1500 * attempt));
    }
  }
}

/* ------------------------------------------------------------ ffmpeg */
function haveFfmpeg() {
  return spawnSync('ffmpeg', ['-hide_banner', '-version'], { stdio: 'ignore' }).status === 0;
}
function ensureFfmpeg() {
  if (haveFfmpeg()) return;
  log('Installing ffmpeg…');
  execFileSync('sudo', ['apt-get', 'update', '-qq'], { stdio: 'inherit' });
  execFileSync('sudo', ['apt-get', 'install', '-y', '-qq', 'ffmpeg', 'fonts-dejavu-core'], { stdio: 'inherit' });
}
function findFont() {
  const list = [
    process.env.FONT,
    '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
    'C:/Windows/Fonts/arialbd.ttf',
    '/System/Library/Fonts/Supplemental/Arial Bold.ttf',
  ].filter(Boolean);
  return list.find((f) => fs.existsSync(f)) || null;
}
const ff = (args, cwd) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { cwd, stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 512 * 1024 * 1024 });

// the loudest LEN-second window (RMS over 0.5 s blocks), skipping the very start
function pickStart(audioPath, cwd) {
  const pcm = ff(['-i', audioPath, '-ac', '1', '-ar', '4000', '-f', 's16le', 'pipe:1'], cwd);
  const samples = new Int16Array(pcm.buffer, pcm.byteOffset, Math.floor(pcm.length / 2));
  const block = 2000;
  const blocks = [];
  for (let i = 0; i + block <= samples.length; i += block) {
    let s = 0;
    for (let j = i; j < i + block; j++) s += samples[j] * samples[j];
    blocks.push(Math.sqrt(s / block));
  }
  const dur = samples.length / 4000;
  const win = LEN * 2;
  if (blocks.length <= win) return { start: 0, dur };
  let best = 0;
  let bestSum = -1;
  let sum = 0;
  for (let i = 0; i < blocks.length; i++) {
    sum += blocks[i];
    if (i >= win) sum -= blocks[i - win];
    const startBlock = i - win + 1;
    if (startBlock < 0) continue;
    const bias = startBlock / 2 < dur * 0.08 ? 0.9 : 1; // intros rarely sell a track
    if (sum * bias > bestSum) { bestSum = sum * bias; best = startBlock; }
  }
  return { start: Math.max(0, best / 2 - 0.5), dur };
}

const hex = (c) => '0x' + String(c || '#ffffff').replace('#', '');
function fit(text, max, minSize, width = 640) {
  const len = Math.max(1, [...text].length);
  return Math.max(minSize, Math.min(max, Math.floor(width / (0.6 * len))));
}

function render({ id, t, audioPath, coverPath, dir, font }) {
  const colors = t.colors && t.colors.length === 3 ? t.colors : ['#ff2bd6', '#22e1ff', '#8b5cf6'];
  const [c1, c2, c3] = colors.map(hex);
  const { start, dur } = pickStart(audioPath, dir);
  const len = Math.min(LEN, Math.max(5, dur - start));

  // disc: the cover (or a gradient) cut to a circle with a centre hole
  const D = 460;
  const mask = `format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(between(hypot(X-${D / 2},Y-${D / 2}),${D * 0.05},${D / 2}),255,0)'`;
  if (coverPath) {
    ff(['-i', coverPath, '-vf', `scale=${D}:${D}:force_original_aspect_ratio=increase,crop=${D}:${D},${mask}`, '-frames:v', '1', 'disc.png'], dir);
  } else {
    ff(['-f', 'lavfi', '-i', `gradients=s=${D}x${D}:c0=${c1}:c1=${c2}:c2=${c3}:nb_colors=3:x0=0:y0=0:x1=${D}:y1=${D}`,
      '-vf', mask, '-frames:v', '1', 'disc.png'], dir);
  }

  // soft coloured glow ring behind the disc
  const H = 660;
  const [hr, hg, hb] = [1, 3, 5].map((i) => parseInt(c2.slice(1 + i, 3 + i), 16));
  ff(['-f', 'lavfi', '-i', `color=c=black@0:s=${H}x${H},format=rgba`, '-frames:v', '1', '-vf',
    `geq=r=${hr}:g=${hg}:b=${hb}:a='clip(230*exp(-pow((hypot(X-${H / 2},Y-${H / 2})-${D / 2})/38,2))+90*max(0,1-hypot(X-${H / 2},Y-${H / 2})/${H / 2}),0,255)'`,
    'halo.png'], dir);

  const title = (t.title || 'Без названия').trim();
  const artist = (t.artist || '').trim();
  fs.writeFileSync(path.join(dir, 'title.txt'), title);
  fs.writeFileSync(path.join(dir, 'artist.txt'), artist || ' ');
  fs.writeFileSync(path.join(dir, 'top.txt'), 'NOW PLAYING');
  fs.writeFileSync(path.join(dir, 'foot.txt'), 'слушай с визуализатором в Telegram');
  fs.copyFileSync(font, path.join(dir, 'font.ttf'));
  const txt = (file, size, y, color, extra = '') =>
    `drawtext=fontfile=font.ttf:textfile=${file}:fontsize=${size}:fontcolor=${color}:x=(w-text_w)/2:y=${y}${extra}`;

  const fc = [
    `[0:a]asplit=2[a1][a2]`,
    `[a1]afade=t=in:d=0.4,afade=t=out:st=${(len - 1.2).toFixed(2)}:d=1.2[aout]`,
    `[a2]showwaves=s=720x220:mode=p2p:rate=30:colors=${c2}:scale=sqrt:draw=full,format=rgba,split[w][wb]`,
    `[wb]gblur=sigma=10,colorchannelmixer=aa=1.6[wg]`,
    `[2:v]format=rgba,colorchannelmixer=rr=0.45:gg=0.45:bb=0.45[bg]`,
    `[1:v]format=rgba,rotate=a=t*0.7:c=0x00000000:ow=${D}:oh=${D}[disc]`,
    `[3:v]format=rgba[halo]`,
    `[bg][halo]overlay=(W-w)/2:${330 - (H - D) / 2}[b0]`,
    `[b0][disc]overlay=(W-w)/2:330[b1]`,
    `[b1][wg]overlay=0:990[b2]`,
    `[b2][w]overlay=0:990[b3]`,
    `[b3]` + [
      txt('top.txt', 26, 200, c2, ':alpha=0.9'),
      txt('title.txt', fit(title, 64, 30), 850, 'white', `:shadowcolor=${c1}:shadowx=0:shadowy=3`),
      txt('artist.txt', fit(artist, 38, 24), 935, 'white@0.75'),
      txt('foot.txt', 30, 1195, 'white@0.85'),
    ].join(',') + `,format=yuv420p[v]`,
  ].join(';');

  ff([
    '-ss', start.toFixed(2), '-t', len.toFixed(2), '-i', audioPath,
    '-loop', '1', '-framerate', '30', '-i', 'disc.png',
    '-f', 'lavfi', '-i', `gradients=s=720x1280:c0=${c1}:c1=0x05030a:c2=${c3}:c3=0x05030a:nb_colors=4:speed=0.012:rate=30:duration=${len.toFixed(2)}`,
    '-loop', '1', '-framerate', '30', '-i', 'halo.png',
    '-filter_complex', fc,
    '-map', '[v]', '-map', '[aout]',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-r', '30',
    '-c:a', 'aac', '-b:a', '128k', '-t', len.toFixed(2), '-shortest', '-movflags', '+faststart',
    'out.mp4',
  ], dir);
  log(`  ${id}: ${len.toFixed(1)} s from ${start.toFixed(1)} s`);
  return fs.readFileSync(path.join(dir, 'out.mp4'));
}

/* ------------------------------------------------------------ main */
const font = findFont();

if (LOCAL) {
  const site = path.resolve(LOCAL);
  const cfg = parse(fs.readFileSync(path.join(site, 'tracks.json'), 'utf8'));
  const tracks = { ...(cfg.tracks || {}) };
  const tdir = path.join(site, 'tracks');
  if (fs.existsSync(tdir)) for (const f of fs.readdirSync(tdir)) if (f.endsWith('.json')) tracks[f.slice(0, -5)] = parse(fs.readFileSync(path.join(tdir, f), 'utf8'));
  fs.mkdirSync(OUT, { recursive: true });
  for (const [id, t] of Object.entries(tracks)) {
    if (ONLY && id !== ONLY) continue;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'teaser-'));
    const buf = render({ id, t, audioPath: path.join(site, t.src), coverPath: t.cover ? path.join(site, t.cover) : null, dir, font });
    fs.writeFileSync(path.join(OUT, `${id}.mp4`), buf);
  }
  process.exit(0);
}

if (!GH_TOKEN || !REPO) { console.error('GITHUB_TOKEN / GITHUB_REPOSITORY missing'); process.exit(1); }
const repo = await gh(`/repos/${REPO}`);
const branch = repo.default_branch;
const sha = (await gh(`/repos/${REPO}/git/ref/heads/${branch}`)).object.sha;
const tree = await gh(`/repos/${REPO}/git/trees/${sha}?recursive=1`);
const paths = new Set(tree.tree.map((n) => n.path));

const tracks = {};
try { Object.assign(tracks, parse((await rawFile(sha, 'tracks.json')).toString('utf8')).tracks || {}); } catch (e) {}
for (const p of paths) {
  const m = p.match(/^tracks\/([^/]+)\.json$/);
  if (m) { try { tracks[m[1]] = parse((await rawFile(sha, p)).toString('utf8')); } catch (e) {} }
}
const todo = Object.entries(tracks).filter(([id, t]) => t && t.src && paths.has(t.src) && !paths.has(`stories/${id}.mp4`)).slice(0, MAX_PER_RUN);
if (!todo.length) { log('All tracks have story teasers.'); process.exit(0); }

ensureFfmpeg();
const fontPath = findFont();
if (!fontPath) { console.error('No font found for titles'); process.exit(1); }

const files = [];
for (const [id, t] of todo) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'teaser-'));
  try {
    const audioPath = path.join(dir, 'audio' + path.extname(t.src));
    fs.writeFileSync(audioPath, await rawFile(sha, t.src));
    let coverPath = null;
    if (t.cover && paths.has(t.cover)) {
      coverPath = path.join(dir, 'cover' + path.extname(t.cover));
      fs.writeFileSync(coverPath, await rawFile(sha, t.cover));
    }
    files.push({ path: `stories/${id}.mp4`, buf: render({ id, t, audioPath: path.basename(audioPath), coverPath: coverPath && path.basename(coverPath), dir, font: fontPath }) });
  } catch (e) {
    console.error(`  ✖ ${id}: ${e.message}`);
  }
}
if (!files.length) process.exit(1);
const c = await commit(branch, files, `Story teasers: ${files.map((f) => path.basename(f.path, '.mp4')).join(', ')}`);
log(`Committed ${c.slice(0, 7)} (${files.length} teaser(s))`);
try { await gh(`/repos/${REPO}/pages/builds`, { method: 'POST' }); } catch (e) { log('Pages build request skipped: ' + e.message); }
