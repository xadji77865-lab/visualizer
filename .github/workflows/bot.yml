// Telegram bot for editors, run by GitHub Actions every ~5 minutes (.github/workflows/bot.yml).
//
// It reads new messages sent to the bot (getUpdates), and:
//  • /start join_<code> — accepts an invite made on the admin screen and makes the sender an editor;
//  • an audio file from an editor — publishes it as a new track (music/<id>.mp3 + tracks/<id>.json)
//    and replies with the track's Mini App link;
//  • /start, /help, /id — short answers.
// Everything is committed to this repository in one commit through the GitHub API.
//
// Secrets: BOT_TOKEN (repo secret, set by the owner), GITHUB_TOKEN (provided by Actions).
// Editors are stored in editors.json as an HMAC of their Telegram id keyed with the bot token,
// so the public repo never shows raw ids. Invites are stored in invites.json as SHA-256 of the code.

import crypto from 'node:crypto';

const BOT_TOKEN = process.env.BOT_TOKEN;
const GH_TOKEN = process.env.GITHUB_TOKEN;
const REPO = process.env.GITHUB_REPOSITORY;
const DRY = process.argv.includes('--dry'); // print what would happen, change nothing
const TG = `https://api.telegram.org/bot${BOT_TOKEN}`;
const GH = 'https://api.github.com';
const MAX_TG_FILE = 20 * 1024 * 1024; // Bot API download limit

if (!BOT_TOKEN) fail('BOT_TOKEN secret is not set (Settings → Secrets and variables → Actions).');
if (!GH_TOKEN || !REPO) fail('GITHUB_TOKEN / GITHUB_REPOSITORY missing — run inside GitHub Actions.');

const PALETTES = {
  неон: ['#ff2bd6', '#22e1ff', '#8b5cf6'],
  закат: ['#ff6a00', '#ffd000', '#ff2b6a'],
  токсик: ['#39ff14', '#00ffd5', '#b4ff00'],
  лёд: ['#7dd3fc', '#e0f2fe', '#6366f1'],
  кровь: ['#ff1f3d', '#ff8a00', '#7a0019'],
  золото: ['#ffcc33', '#fff1b8', '#ff7a00'],
};
PALETTES.лед = PALETTES.лёд;

function fail(msg) { console.error('✖ ' + msg); process.exit(1); }
const log = (...a) => console.log(...a);

/* ------------------------------------------------------------ Telegram */
async function tg(method, params = {}) {
  const res = await fetch(`${TG}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const json = await res.json().catch(() => ({}));
  if (!json.ok) {
    const e = new Error(`Telegram ${method}: ${json.error_code} ${json.description}`);
    e.code = json.error_code;
    throw e;
  }
  return json.result;
}
async function tgDownload(fileId) {
  const f = await tg('getFile', { file_id: fileId });
  const res = await fetch(`https://api.telegram.org/file/bot${BOT_TOKEN}/${f.file_path}`);
  if (!res.ok) throw new Error(`download ${res.status}`);
  return { buf: Buffer.from(await res.arrayBuffer()), path: f.file_path };
}

/* ------------------------------------------------------------ GitHub */
async function gh(path, { method = 'GET', body, allow404 = false } = {}) {
  const res = await fetch(GH + path, {
    method,
    headers: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      Authorization: `Bearer ${GH_TOKEN}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 404 && allow404) return null;
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = new Error(`GitHub ${method} ${path}: ${res.status} ${json.message || ''}`);
    e.status = res.status;
    throw e;
  }
  return json;
}
async function readJson(path, ref, fallback) {
  const f = await gh(`/repos/${REPO}/contents/${encodeURI(path)}?ref=${ref}`, { allow404: true });
  if (!f) return fallback;
  try { return JSON.parse(Buffer.from(f.content, 'base64').toString('utf8')); } catch { return fallback; }
}

/**
 * One commit with binary files plus read-modify-write edits of JSON files.
 * JSON edits are re-applied on the latest version if someone committed in between.
 */
async function commit(branch, files, jsonEdits, message) {
  const entries = [];
  for (const f of files) {
    const blob = await gh(`/repos/${REPO}/git/blobs`, {
      method: 'POST', body: { content: f.buf.toString('base64'), encoding: 'base64' },
    });
    entries.push({ path: f.path, mode: '100644', type: 'blob', sha: blob.sha });
  }
  for (let attempt = 1; attempt <= 5; attempt++) {
    const ref = await gh(`/repos/${REPO}/git/ref/heads/${branch}`);
    const headSha = ref.object.sha;
    const head = await gh(`/repos/${REPO}/git/commits/${headSha}`);
    const tree = [...entries];
    for (const [path, edit] of Object.entries(jsonEdits)) {
      const next = edit(await readJson(path, headSha, null));
      tree.push({ path, mode: '100644', type: 'blob', content: JSON.stringify(next, null, 2) + '\n' });
    }
    const t = await gh(`/repos/${REPO}/git/trees`, { method: 'POST', body: { base_tree: head.tree.sha, tree } });
    const c = await gh(`/repos/${REPO}/git/commits`, { method: 'POST', body: { message, tree: t.sha, parents: [headSha] } });
    try {
      await gh(`/repos/${REPO}/git/refs/heads/${branch}`, { method: 'PATCH', body: { sha: c.sha, force: false } });
      return c.sha;
    } catch (e) {
      if (e.status !== 422 || attempt === 5) throw e;
      log(`  branch moved, retrying commit (${attempt})`);
      await new Promise((r) => setTimeout(r, 1500 * attempt));
    }
  }
}

/* ------------------------------------------------------------ helpers */
const editorHash = (id) => crypto.createHmac('sha256', BOT_TOKEN).update(`editor:${id}`).digest('hex').slice(0, 32);
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const nameOf = (u) => [u.first_name, u.last_name].filter(Boolean).join(' ').slice(0, 60) || 'Без имени';

const TR = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya' };
function slugify(s) {
  const t = s.toLowerCase().split('').map((c) => (TR[c] !== undefined ? TR[c] : c)).join('');
  return t.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'track';
}

// "Артист — Название #закат" → { artist, title, palette }
function parseCaption(text) {
  let palette = null;
  const clean = (text || '').replace(/#([\p{L}\d_]+)/gu, (m, tag) => {
    const p = PALETTES[tag.toLowerCase()];
    if (p) palette = p;
    return '';
  }).replace(/\s+/g, ' ').trim();
  const m = clean.match(/^(.+?)\s+[—–-]\s+(.+)$/);
  if (m) return { artist: m[1].trim(), title: m[2].trim(), palette };
  return { artist: '', title: clean, palette };
}

function audioOf(msg) {
  if (msg.audio) return msg.audio;
  const d = msg.document;
  if (d && ((d.mime_type || '').startsWith('audio/') || /\.(mp3|m4a|aac|ogg|wav)$/i.test(d.file_name || ''))) return d;
  return null;
}
function extOf(file, path) {
  const m = (file.file_name || path || '').match(/\.(mp3|m4a|aac|ogg|wav)$/i);
  if (m) return m[1].toLowerCase();
  const mime = file.mime_type || '';
  if (mime.includes('mp4') || mime.includes('m4a')) return 'm4a';
  if (mime.includes('ogg')) return 'ogg';
  if (mime.includes('wav')) return 'wav';
  return 'mp3';
}

/* ------------------------------------------------------------ main */
const me = await tg('getMe');
let updates;
try {
  updates = await tg('getUpdates', { timeout: 0, limit: 100, allowed_updates: ['message'] });
} catch (e) {
  if (e.code === 409) fail('У бота включён webhook — getUpdates не работает. Отключите webhook (deleteWebhook) или уберите другой сервер бота.');
  throw e;
}
if (!updates.length) { log('No new messages.'); process.exit(0); }
log(`@${me.username}: ${updates.length} update(s)`);

const repo = await gh(`/repos/${REPO}`);
const branch = repo.default_branch;
const headSha = (await gh(`/repos/${REPO}/git/ref/heads/${branch}`)).object.sha;
const cfg = await readJson('tracks.json', headSha, { tracks: {} });
const APP_LINK = cfg.appLink || '';
const editors = (await readJson('editors.json', headSha, { editors: [] })).editors || [];
const invites = (await readJson('invites.json', headSha, { invites: [] })).invites || [];
const editorSet = new Set(editors.map((e) => e.h));

const tree = await gh(`/repos/${REPO}/git/trees/${headSha}?recursive=1`);
const takenIds = new Set(Object.keys(cfg.tracks || {}));
for (const n of tree.tree) {
  const m = n.path.match(/^tracks\/([^/]+)\.json$/);
  if (m) takenIds.add(m[1]);
}

const files = [];
const newEditors = []; // { h, name, inviteHash }
const newTracks = [];  // { id, meta }
const replies = [];    // sendMessage params
const say = (chat, text, extra = {}) => replies.push({ chat_id: chat, text, disable_web_page_preview: true, ...extra });
const linkFor = (id) => `${APP_LINK}?startapp=${id}`;

// The Studio button: the chat's menu button (left of the message field) and an inline button,
// shown only to editors. The site is the GitHub Pages address of this repo.
const [owner, repoName] = REPO.split('/');
const SITE = cfg.site || `https://${owner.toLowerCase()}.github.io/${repoName}/`;
const STUDIO_URL = `${SITE}?admin`;
const studioKb = { reply_markup: { inline_keyboard: [[{ text: '🎛 Открыть студию', web_app: { url: STUDIO_URL } }]] } };
const menus = new Map(); // chat id → 'studio' | 'default'

const HELP_EDITOR =
  'Чтобы добавить трек, пришли сюда аудиофайл (mp3, до 20 МБ).\n\n' +
  'Подпись к файлу (необязательно):\n' +
  '  Артист — Название\n' +
  'Цвета — хэштегом: #неон #закат #токсик #лёд #кровь #золото\n\n' +
  'Без подписи возьму название и артиста из тегов файла.\n' +
  '⏳ Бот отвечает не сразу: проверяет сообщения раз в 5–10 минут.';

for (const u of updates) {
  const msg = u.message;
  if (!msg || !msg.from || msg.chat.type !== 'private') continue;
  const chat = msg.chat.id;
  const h = editorHash(msg.from.id);
  const isEditor = editorSet.has(h);
  const text = (msg.text || '').trim();
  // editors get the Studio menu button; removed editors lose it on their next message
  menus.set(chat, isEditor ? 'studio' : 'default');

  try {
    // invite
    const join = text.match(/^\/start\s+join_([A-Za-z0-9_-]{8,60})$/);
    if (join) {
      if (isEditor) { say(chat, '✅ Ты уже редактор.\n\n' + HELP_EDITOR, studioKb); continue; }
      const ih = sha256(join[1]);
      const inv = invites.find((i) => i.h === ih && !newEditors.some((e) => e.inviteHash === ih));
      if (!inv || (inv.expires && Date.parse(inv.expires) < Date.now())) {
        say(chat, '⛔ Приглашение недействительно или устарело. Попроси у админа новую ссылку.');
        continue;
      }
      newEditors.push({ h, name: nameOf(msg.from), inviteHash: ih });
      editorSet.add(h);
      menus.set(chat, 'studio');
      say(chat, `🎉 Готово, ${msg.from.first_name || ''}! Теперь ты редактор визуализатора.\n\n` + HELP_EDITOR +
        '\n\n🎛 Студия (все треки, посты, ссылки) — кнопка «Студия» слева от поля ввода.', studioKb);
      log(`  + editor ${nameOf(msg.from)}`);
      continue;
    }

    if (/^\/id\b/.test(text)) { say(chat, `Твой Telegram ID: ${msg.from.id}`); continue; }

    const audio = audioOf(msg);
    if (audio) {
      if (!isEditor) { say(chat, '🔒 Загружать треки могут только редакторы. Попроси у админа ссылку-приглашение.'); continue; }
      if (audio.file_size && audio.file_size > MAX_TG_FILE) {
        say(chat, '⚠️ Файл больше 20 МБ — бот такой не скачает. Сожми до 192 kbps или загрузи через админку в мини-приложении.');
        continue;
      }
      const cap = parseCaption(msg.caption);
      let { title, artist } = cap;
      if (!title) {
        title = audio.title || '';
        artist = artist || audio.performer || '';
      }
      if (!title && audio.file_name) {
        const fromName = parseCaption(audio.file_name.replace(/\.[^.]+$/, '').replace(/_/g, ' '));
        title = fromName.title;
        artist = artist || fromName.artist;
      }
      title = (title || 'Без названия').slice(0, 80);
      artist = (artist || '').slice(0, 80);

      const base = slugify(title);
      let id = base;
      for (let n = 2; takenIds.has(id); n++) id = `${base}-${n}`;
      takenIds.add(id);

      const dl = await tgDownload(audio.file_id);
      const ext = extOf(audio, dl.path);
      files.push({ path: `music/${id}.${ext}`, buf: dl.buf });

      let cover = '';
      const thumb = audio.thumbnail || audio.thumb;
      if (thumb) {
        try {
          const t = await tgDownload(thumb.file_id);
          cover = `music/${id}.jpg`;
          files.push({ path: cover, buf: t.buf });
        } catch (e) { log('  cover skipped: ' + e.message); }
      }

      const palettes = Object.values(PALETTES);
      const meta = {
        title, artist, src: `music/${id}.${ext}`, cover,
        colors: cap.palette || palettes[Math.floor(Math.random() * 6)],
        loop: false, added: new Date().toISOString(), by: nameOf(msg.from),
      };
      files.push({ path: `tracks/${id}.json`, buf: Buffer.from(JSON.stringify(meta, null, 2) + '\n') });
      newTracks.push({ id, meta });
      log(`  + track ${id} (${(dl.buf.length / 1048576).toFixed(1)} MB) by ${meta.by}`);

      const label = [artist, title].filter(Boolean).join(' — ');
      const link = linkFor(id);
      say(chat,
        `✅ «${label}» добавлен. Ссылка заработает через 1–2 минуты:\n${link}\n\n` +
        `Пост для канала:\n\n🎧 ${label}\n\nСлушай с визуализатором 👇\n▶ ${link}`,
        {
          reply_to_message_id: msg.message_id,
          reply_markup: { inline_keyboard: [[
            { text: '▶ Открыть', url: link },
            { text: '↗ Поделиться', url: `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent('🎧 ' + label)}` },
          ]] },
        });
      continue;
    }

    if (isEditor) { say(chat, HELP_EDITOR, studioKb); continue; }
    if (text.startsWith('/start') || text.startsWith('/help')) {
      say(chat, '🎧 Это бот музыкального визуализатора.' + (APP_LINK ? `\n\nОткрыть: ${APP_LINK}` : ''),
        APP_LINK ? { reply_markup: { inline_keyboard: [[{ text: '▶ Открыть визуализатор', url: APP_LINK }]] } } : {});
    }
  } catch (e) {
    console.error(`  ✖ message ${msg.message_id}: ${e.message}`);
    say(chat, '❌ Не получилось обработать сообщение. Попробуй ещё раз чуть позже.');
  }
}

/* ------------------------------------------------------------ publish */
const lastId = updates[updates.length - 1].update_id;
if (DRY) {
  log('DRY RUN — nothing committed, updates not acknowledged.');
  log(JSON.stringify({ newEditors: newEditors.map((e) => e.name), newTracks: newTracks.map((t) => t.id), replies: replies.length }, null, 2));
  process.exit(0);
}

if (files.length || newEditors.length) {
  const jsonEdits = {};
  if (newEditors.length) {
    jsonEdits['editors.json'] = (cur) => {
      const list = (cur && cur.editors) || [];
      for (const e of newEditors) {
        if (!list.some((x) => x.h === e.h)) list.push({ h: e.h, name: e.name, added: new Date().toISOString() });
      }
      return { editors: list };
    };
    jsonEdits['invites.json'] = (cur) => {
      const used = new Set(newEditors.map((e) => e.inviteHash));
      const live = (i) => !i.expires || Date.parse(i.expires) > Date.now();
      return { invites: ((cur && cur.invites) || []).filter((i) => !used.has(i.h) && live(i)) };
    };
  }
  const what = [
    newTracks.length && `add ${newTracks.map((t) => t.meta.title).join(', ')}`,
    newEditors.length && `${newEditors.length} new editor(s)`,
  ].filter(Boolean).join('; ');
  const sha = await commit(branch, files, jsonEdits, `Bot: ${what}`);
  log(`Committed ${sha.slice(0, 7)}: ${what}`);
  // Commits made with GITHUB_TOKEN may not start a Pages build on their own.
  try { await gh(`/repos/${REPO}/pages/builds`, { method: 'POST' }); log('Pages build requested.'); }
  catch (e) { log('Pages build request skipped: ' + e.message); }
}

// Acknowledge only after the commit went through, so nothing is lost on failure.
await tg('getUpdates', { offset: lastId + 1, limit: 1, timeout: 0 });
for (const [chat_id, kind] of menus) {
  const menu_button = kind === 'studio'
    ? { type: 'web_app', text: 'Студия', web_app: { url: STUDIO_URL } }
    : { type: 'default' };
  try { await tg('setChatMenuButton', { chat_id, menu_button }); } catch (e) { console.error('  menu failed: ' + e.message); }
}
for (const r of replies) {
  try { await tg('sendMessage', r); } catch (e) { console.error('  reply failed: ' + e.message); }
}
log(`Done: ${replies.length} repl(ies).`);
