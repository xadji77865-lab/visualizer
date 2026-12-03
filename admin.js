/* Studio (admin screen): add, edit and delete tracks, invite editors.
 * Opens with t.me/<bot>/<app>?startapp=admin (or ?admin in a browser).
 * Changes are committed straight to the GitHub repo that hosts the site;
 * GitHub Pages republishes them in ~1–2 min.
 * The GitHub token is stored only in this device's localStorage.
 * Editors don't need a token: they send tracks to the bot, and the GitHub
 * Action in .github/workflows/bot.yml publishes them (see .github/scripts/bot.mjs).
 */
(() => {
  'use strict';

  const VIZ = window.VIZ;
  const cfg = VIZ.config || { tracks: {} };
  const REPO = cfg.repo || guessRepo();
  const APP_LINK = cfg.appLink || '';
  const BOT = (APP_LINK.match(/t\.me\/([A-Za-z0-9_]+)/) || [])[1] || '';
  const TOKEN_KEY = 'viz.ghToken';
  const GH = 'https://api.github.com';
  const MAX_MB = 40;
  const INVITE_DAYS = 7;

  const PALETTES = [
    { name: 'Неон', colors: ['#ff2bd6', '#22e1ff', '#8b5cf6'] },
    { name: 'Закат', colors: ['#ff6a00', '#ffd000', '#ff2b6a'] },
    { name: 'Токсик', colors: ['#39ff14', '#00ffd5', '#b4ff00'] },
    { name: 'Лёд', colors: ['#7dd3fc', '#e0f2fe', '#6366f1'] },
    { name: 'Кровь', colors: ['#ff1f3d', '#ff8a00', '#7a0019'] },
    { name: 'Золото', colors: ['#ffcc33', '#fff1b8', '#ff7a00'] },
  ];

  function guessRepo() {
    const owner = location.hostname.endsWith('.github.io') ? location.hostname.split('.')[0] : '';
    const name = location.pathname.split('/').filter(Boolean)[0] || '';
    return owner && name ? `${owner}/${name}` : '';
  }

  /* ---------------------------------------------------------------- UI */
  const el = document.createElement('section');
  el.id = 'admin';
  el.innerHTML = `
    <div class="a-wrap">
      <header class="a-head">
        <h2>Студия</h2>
        <button class="a-x" type="button" data-act="close" aria-label="Закрыть">✕</button>
      </header>

      <div class="a-card" data-box="token">
        <div data-state="out">
          <h3>📤 Добавить трек</h3>
          <p class="a-muted">Отправь mp3 боту <b data-bot></b> — он опубликует трек и пришлёт ссылку с готовым постом.
            Подпись к файлу: <code>Артист — Название #неон</code></p>
          <button class="a-btn" type="button" data-act="to-bot">Открыть чат с ботом</button>
          <details class="a-help a-owner">
            <summary>Я владелец — подключить GitHub</summary>
            <p class="a-muted">Один раз на этом устройстве. Токен хранится только здесь.
              Даёт загрузку из студии, правку и удаление треков, приглашения редакторов.</p>
            <input class="a-in" type="password" name="token" placeholder="github_pat_…" autocomplete="off" spellcheck="false">
            <button class="a-btn a-ghost" type="button" data-act="save-token">Подключить</button>
            <ol>
              <li>github.com → аватар → <b>Settings</b> → <b>Developer settings</b> → <b>Personal access tokens</b> → <b>Fine-grained tokens</b> → <b>Generate new token</b>.</li>
              <li><b>Repository access</b>: Only select repositories → <b data-repo></b>.</li>
              <li><b>Permissions → Contents</b>: Read and write.</li>
              <li>Generate token → скопируйте и вставьте сюда.</li>
            </ol>
          </details>
        </div>
        <p class="a-err" data-msg="token"></p>
      </div>

      <nav class="a-tabs" data-tabs hidden>
        <button type="button" data-tab-btn="upload" class="on">Загрузить</button>
        <button type="button" data-tab-btn="tracks">Треки <i data-count></i></button>
        <button type="button" data-tab-btn="team">Редакторы</button>
      </nav>

      <!-- upload -->
      <div data-tab="upload" class="a-tab">
        <div class="a-card" data-box="upload">
          <label class="a-file a-drop" data-drop>
            <input type="file" name="audio" accept="audio/mpeg,audio/mp3,audio/mp4,audio/x-m4a,audio/aac,audio/ogg,audio/wav,.mp3,.m4a,.ogg,.wav">
            <span data-label="audio">🎵 Выбрать трек (mp3)</span>
          </label>
          <p class="a-muted" data-tags hidden></p>
          <input class="a-in" type="text" name="title" placeholder="Название" maxlength="80">
          <input class="a-in" type="text" name="artist" placeholder="Исполнитель (необязательно)" maxlength="80">
          <label class="a-file a-file-cover">
            <input type="file" name="cover" accept="image/*">
            <img data-cover alt="" hidden>
            <span data-label="cover">🖼 Обложка (необязательно)</span>
          </label>
          <p class="a-label">Цвета</p>
          <div class="a-pal" data-pal="upload"></div>
          <div class="a-row">
            <button class="a-btn a-ghost" type="button" data-act="preview" disabled>▶ Послушать</button>
            <button class="a-btn a-big" type="button" data-act="upload">Опубликовать</button>
          </div>
          <div class="a-prog" data-prog hidden><i></i></div>
          <p class="a-status" data-msg="upload"></p>
        </div>

        <div class="a-card a-result" data-box="result" hidden>
          <h3 data-res-title></h3>
          <p class="a-status" data-res-status></p>
          <code class="a-code" data-res-link></code>
          <div class="a-row">
            <button class="a-btn" type="button" data-act="copy-post">Скопировать пост</button>
            <button class="a-btn a-ghost" type="button" data-act="copy-link">Ссылка</button>
            <button class="a-btn a-ghost" type="button" data-act="share">Отправить</button>
          </div>
        </div>
      </div>

      <!-- tracks -->
      <div data-tab="tracks" class="a-tab" hidden>
        <div class="a-card">
          <input class="a-in a-search" type="search" name="q" placeholder="Поиск по трекам" data-search>
          <ul class="a-list a-tracks" data-list><li class="a-muted">Загружаю…</li></ul>
        </div>
      </div>

      <!-- editors -->
      <div data-tab="team" class="a-tab" hidden>
        <div class="a-card">
          <h3>Бот для редакторов</h3>
          <p class="a-muted">Редактор просто отправляет mp3 боту <b data-bot></b> — трек публикуется сам,
            а бот присылает готовую ссылку и пост. Бот проверяет сообщения раз в 5–10 минут.</p>
          <p class="a-status" data-bot-status>Проверяю…</p>
          <details class="a-help" data-setup>
            <summary>Как включить бота (один раз)</summary>
            <ol>
              <li>Загрузите в репозиторий папку <b>.github</b> (она лежит рядом с app.js).</li>
              <li>GitHub → репозиторий → <b>Settings</b> → <b>Secrets and variables</b> → <b>Actions</b> →
                <b>New repository secret</b>. Name: <code>BOT_TOKEN</code>, Secret: токен бота от @BotFather.</li>
              <li>Вкладка <b>Actions</b> → если просит — включите workflows → <b>telegram-bot</b> → <b>Run workflow</b>.</li>
              <li>Пригласите себя кнопкой ниже — и тоже сможете кидать треки боту.</li>
            </ol>
          </details>
        </div>

        <div class="a-card">
          <h3>Пригласить редактора</h3>
          <input class="a-in" type="text" name="invite-label" placeholder="Для кого (заметка для себя)" maxlength="40">
          <button class="a-btn" type="button" data-act="invite">Создать ссылку-приглашение</button>
          <p class="a-status" data-msg="invite"></p>
          <div data-invite-res hidden>
            <code class="a-code" data-invite-link></code>
            <p class="a-muted">Одноразовая, действует ${INVITE_DAYS} дней. Человек открывает ссылку → «Запустить» →
              бот подтвердит в течение ~10 минут.</p>
            <div class="a-row">
              <button class="a-btn" type="button" data-act="invite-share">Отправить</button>
              <button class="a-btn a-ghost" type="button" data-act="invite-copy">Копировать</button>
            </div>
          </div>
        </div>

        <div class="a-card">
          <h3>Редакторы</h3>
          <ul class="a-list" data-editors><li class="a-muted">Загружаю…</li></ul>
          <p class="a-label" data-inv-title hidden>Ждут подтверждения</p>
          <ul class="a-list" data-invites></ul>
        </div>
      </div>

      <!-- edit sheet -->
      <div class="a-sheet" data-sheet hidden>
        <div class="a-card a-sheet-card">
          <header class="a-head"><h3>Редактировать</h3>
            <button class="a-x" type="button" data-act="edit-close" aria-label="Закрыть">✕</button></header>
          <input class="a-in" type="text" name="e-title" placeholder="Название" maxlength="80">
          <input class="a-in" type="text" name="e-artist" placeholder="Исполнитель" maxlength="80">
          <label class="a-file a-file-cover">
            <input type="file" name="e-cover" accept="image/*">
            <img data-e-cover alt="" hidden>
            <span data-label="e-cover">🖼 Сменить обложку</span>
          </label>
          <button class="a-link" type="button" data-act="e-cover-remove" hidden>Убрать обложку</button>
          <p class="a-label">Цвета</p>
          <div class="a-pal" data-pal="edit"></div>
          <label class="a-check"><input type="checkbox" name="e-default"> Основной трек (играет по ссылке без номера трека)</label>
          <button class="a-btn" type="button" data-act="edit-save">Сохранить</button>
          <p class="a-status" data-msg="edit"></p>
          <button class="a-link a-danger" type="button" data-act="delete">Удалить трек</button>
        </div>
      </div>
    </div>`;
  document.body.appendChild(el);
  document.body.classList.add('admin-open', 'admin-session');

  const q = (s) => el.querySelector(s);
  const qa = (s) => el.querySelectorAll(s);
  qa('[data-repo]').forEach((n) => { n.textContent = REPO || '(репозиторий не определён)'; });
  qa('[data-bot]').forEach((n) => { n.textContent = BOT ? '@' + BOT : 'бота'; });

  let token = localStorage.getItem(TOKEN_KEY) || '';
  let lastResult = null;
  let tracks = [];      // [{ id, title, artist, by, added, colors, cover, src, legacy }]
  let repoState = null; // { branch, head, paths:Set, defaultId }

  /* ---------------------------------------------------------- palettes */
  function makePalette(box, onPick) {
    box.textContent = '';
    PALETTES.forEach((p) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'a-chip';
      b.dataset.colors = p.colors.join();
      b.style.background = `linear-gradient(135deg, ${p.colors[0]}, ${p.colors[2]} 60%, ${p.colors[1]})`;
      b.textContent = p.name;
      b.addEventListener('click', () => { select(p.colors); onPick(p.colors); });
      box.appendChild(b);
    });
    const select = (colors) => {
      box.querySelectorAll('.a-chip').forEach((c) => c.classList.toggle('on', c.dataset.colors === (colors || []).join()));
    };
    return select;
  }
  let palette = PALETTES[0].colors;
  const selectUploadPal = makePalette(q('[data-pal="upload"]'), (c) => { palette = c; });
  selectUploadPal(palette);
  let editPalette = null;
  const selectEditPal = makePalette(q('[data-pal="edit"]'), (c) => { editPalette = c; });

  /* ------------------------------------------------- open / close / tabs */
  const tg = VIZ.tg;
  const fab = document.createElement('button');
  fab.id = 'studio-fab';
  fab.type = 'button';
  fab.textContent = '⚙ Студия';
  fab.hidden = true;
  fab.addEventListener('click', () => reopen());
  document.getElementById('top').prepend(fab);

  const close = () => {
    el.hidden = true;
    fab.hidden = false;
    document.body.classList.remove('admin-open');
    try { tg && tg.BackButton.show(); } catch (e) {} // back from the player returns to the studio
  };
  const reopen = () => {
    el.hidden = false;
    fab.hidden = true;
    document.body.classList.add('admin-open');
    try { tg && tg.BackButton.hide(); } catch (e) {}
  };
  try { if (tg && tg.BackButton) tg.BackButton.onClick(() => { if (el.hidden) reopen(); }); } catch (e) {}
  window.VIZ.openAdmin = reopen;

  function showTab(name) {
    qa('[data-tab]').forEach((t) => { t.hidden = t.dataset.tab !== name; });
    qa('[data-tab-btn]').forEach((b) => b.classList.toggle('on', b.dataset.tabBtn === name));
    if (name === 'team') loadTeam();
    el.scrollTop = 0;
  }

  /* ------------------------------------------------------------ GitHub */
  async function gh(path, { method = 'GET', body, allow404 = false, auth = true } = {}) {
    const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
    if (auth && token) headers.Authorization = `Bearer ${token}`;
    if (body) headers['Content-Type'] = 'application/json';
    const res = await fetch(GH + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    if (res.status === 404 && allow404) return null;
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw ghError(res.status, json.message);
    return json;
  }
  function ghError(status, m = '') {
    let e;
    if (status === 401) e = new Error('Токен неверный или истёк.');
    else if (status === 403) e = new Error('У токена нет права записи: нужен Contents → Read and write. ' + m);
    else if (status === 404) e = new Error(`Репозиторий ${REPO} не найден или токен не даёт к нему доступа.`);
    else e = new Error(`GitHub ${status}: ${m}`);
    e.status = status;
    return e;
  }

  // POST a blob with upload progress (fetch can't report it).
  function uploadBlob(b64, onProgress) {
    return new Promise((resolve, reject) => {
      const x = new XMLHttpRequest();
      x.open('POST', `${GH}/repos/${REPO}/git/blobs`);
      x.setRequestHeader('Accept', 'application/vnd.github+json');
      x.setRequestHeader('Authorization', `Bearer ${token}`);
      x.setRequestHeader('Content-Type', 'application/json');
      x.upload.onprogress = (e) => { if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total); };
      x.onload = () => {
        let json = {};
        try { json = JSON.parse(x.responseText); } catch (e) {}
        if (x.status >= 200 && x.status < 300) resolve(json);
        else reject(ghError(x.status, json.message));
      };
      x.onerror = () => reject(new Error('Сеть оборвалась — попробуйте ещё раз.'));
      x.send(JSON.stringify({ content: b64, encoding: 'base64' }));
    });
  }

  async function readJson(path, ref, fallback) {
    const f = await gh(`/repos/${REPO}/contents/${encodeURI(path)}?ref=${ref}`, { allow404: true });
    if (!f) return fallback;
    try { return JSON.parse(b64ToUtf8(f.content)); } catch (e) { return fallback; }
  }
  const b64ToUtf8 = (b64) => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\s/g, '')), (c) => c.charCodeAt(0)));

  /**
   * One commit: blobs already uploaded ({path, sha}), deletions ({path, del:true}),
   * and JSON files edited from their latest version (re-applied if the branch moved).
   */
  async function commit({ files = [], jsonEdits = {}, message }) {
    const repo = await gh(`/repos/${REPO}`);
    const branch = repo.default_branch;
    for (let attempt = 1; attempt <= 4; attempt++) {
      const ref = await gh(`/repos/${REPO}/git/ref/heads/${branch}`);
      const headSha = ref.object.sha;
      const head = await gh(`/repos/${REPO}/git/commits/${headSha}`);
      const tree = files.map((f) => (f.del
        ? { path: f.path, mode: '100644', type: 'blob', sha: null }
        : { path: f.path, mode: '100644', type: 'blob', sha: f.sha }));
      for (const [path, edit] of Object.entries(jsonEdits)) {
        const next = edit(await readJson(path, headSha, null));
        if (!next || typeof next !== 'object') throw new Error(`Не удалось обновить ${path}`);
        tree.push({ path, mode: '100644', type: 'blob', content: JSON.stringify(next, null, 2) + '\n' });
      }
      const t = await gh(`/repos/${REPO}/git/trees`, { method: 'POST', body: { base_tree: head.tree.sha, tree } });
      const c = await gh(`/repos/${REPO}/git/commits`, { method: 'POST', body: { message, tree: t.sha, parents: [headSha] } });
      try {
        await gh(`/repos/${REPO}/git/refs/heads/${branch}`, { method: 'PATCH', body: { sha: c.sha, force: false } });
        return c.sha;
      } catch (e) {
        if (e.status !== 422 || attempt === 4) throw e;
        await new Promise((r) => setTimeout(r, 800 * attempt)); // someone (the bot?) committed meanwhile
      }
    }
  }

  async function loadRepoState() {
    const repo = await gh(`/repos/${REPO}`, { auth: !!token });
    const branch = repo.default_branch;
    const ref = await gh(`/repos/${REPO}/git/ref/heads/${branch}`, { auth: !!token });
    const head = ref.object.sha;
    const tree = await gh(`/repos/${REPO}/git/trees/${head}?recursive=1`, { auth: !!token });
    const paths = new Set(tree.tree.filter((n) => n.type === 'blob').map((n) => n.path));
    repoState = { branch, head, paths };
    return repoState;
  }
  const raw = (path) => fetch(`https://raw.githubusercontent.com/${REPO}/${repoState.head}/${encodeURI(path)}`)
    .then((r) => (r.ok ? r.json() : null)).catch(() => null);

  /* ------------------------------------------------------------ token */
  function showTokenState() {
    const on = !!token;
    q('[data-state="out"]').hidden = on;
    q('[data-box="token"]').hidden = on;
    q('[data-tabs]').hidden = !on;
    if (!on) {
      qa('[data-tab]').forEach((t) => { t.hidden = t.dataset.tab !== 'tracks'; });
    } else {
      showTab('upload');
    }
  }

  async function saveToken() {
    const v = q('input[name="token"]').value.trim();
    const msg = q('[data-msg="token"]');
    msg.textContent = '';
    if (!v) return;
    if (!REPO) { msg.textContent = 'Не понимаю, какой репозиторий: впишите "repo" в tracks.json.'; return; }
    token = v;
    try {
      const repo = await gh(`/repos/${REPO}`);
      if (repo.permissions && repo.permissions.push === false) throw new Error('Нет права записи в репозиторий.');
      localStorage.setItem(TOKEN_KEY, token);
      q('input[name="token"]').value = '';
      showTokenState();
      VIZ.haptic('medium');
      loadList();
    } catch (e) {
      token = '';
      msg.textContent = e.message;
    }
  }

  /* ------------------------------------------------------------ helpers */
  const TR = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya' };
  function slugify(s) {
    const t = s.toLowerCase().split('').map((c) => (TR[c] !== undefined ? TR[c] : c)).join('');
    return t.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'track';
  }
  function blobToB64(blob) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).split(',')[1]);
      r.onerror = () => reject(new Error('Не удалось прочитать файл'));
      r.readAsDataURL(blob);
    });
  }
  async function coverToB64(blob) {
    const img = await createImageBitmap(blob);
    const size = 600;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const s = Math.min(img.width, img.height);
    c.getContext('2d').drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, size, size);
    const out = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.88));
    return blobToB64(out);
  }
  const mb = (n) => (n / 1048576).toFixed(1) + ' МБ';
  const linkFor = (id) => `${APP_LINK}?startapp=${id}`;
  const labelOf = (t) => [t.artist, t.title].filter(Boolean).join(' — ');
  const postFor = (t, id) => `🎧 ${labelOf(t)}\n\nСлушай с визуализатором 👇\n▶ ${linkFor(id)}`;
  const fmtDate = (iso) => {
    if (!iso) return '';
    const d = new Date(iso);
    return isNaN(d) ? '' : d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
  };

  async function copy(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch (e) {}
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (e) {}
    ta.remove();
    return ok;
  }
  function openShare(url, text) {
    const u = `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`;
    if (tg && tg.openTelegramLink) tg.openTelegramLink(u);
    else window.open(u, '_blank');
  }
  const share = (t, id) => openShare(linkFor(id), '🎧 ' + labelOf(t));
  function flash(btn, text) {
    const old = btn.textContent;
    btn.textContent = text;
    setTimeout(() => { btn.textContent = old; }, 1500);
  }
  function confirmAsk(text) {
    return new Promise((resolve) => {
      if (tg && tg.showConfirm && tg.isVersionAtLeast && tg.isVersionAtLeast('6.2')) {
        try { tg.showConfirm(text, (ok) => resolve(!!ok)); return; } catch (e) {}
      }
      resolve(window.confirm(text));
    });
  }

  /* ---------------------------------------------- ID3 tags (title, artist, cover) */
  async function readTags(file) {
    try {
      const h = new Uint8Array(await file.slice(0, 10).arrayBuffer());
      if (h[0] !== 0x49 || h[1] !== 0x44 || h[2] !== 0x33) return {};
      const ver = h[3];
      if (ver < 3) return {};
      const size = ss(h, 6);
      const b = new Uint8Array(await file.slice(10, 10 + size).arrayBuffer());
      let p = 0;
      if (h[5] & 0x40) p = ver === 4 ? ss(b, 0) : be32(b, 0) + 4; // extended header
      const out = {};
      while (p + 10 <= b.length) {
        const id = String.fromCharCode(b[p], b[p + 1], b[p + 2], b[p + 3]);
        if (!/^[A-Z0-9]{4}$/.test(id)) break;
        const n = ver === 4 ? ss(b, p + 4) : be32(b, p + 4);
        const d = b.subarray(p + 10, p + 10 + n);
        p += 10 + n;
        if (id === 'TIT2') out.title = text(d);
        else if (id === 'TPE1') out.artist = text(d);
        else if (id === 'APIC' && !out.cover) out.cover = pic(d);
      }
      return out;
    } catch (e) { return {}; }
  }
  const ss = (b, i) => (b[i] << 21) | (b[i + 1] << 14) | (b[i + 2] << 7) | b[i + 3];
  const be32 = (b, i) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
  function decode(enc, bytes) {
    // enc 0 is "Latin-1" by the spec, but Russian files almost always put cp1251 there
    const name = ['windows-1251', 'utf-16', 'utf-16be', 'utf-8'][enc] || 'utf-8';
    return new TextDecoder(name).decode(bytes);
  }
  const text = (d) => decode(d[0], d.subarray(1)).split('\u0000')[0].trim();
  function pic(d) {
    const enc = d[0];
    let i = 1;
    while (i < d.length && d[i] !== 0) i++;
    const mime = new TextDecoder().decode(d.subarray(1, i)) || 'image/jpeg';
    i += 2; // null + picture type
    if (enc === 1 || enc === 2) { while (i + 1 < d.length && !(d[i] === 0 && d[i + 1] === 0)) i += 2; i += 2; }
    else { while (i < d.length && d[i] !== 0) i++; i += 1; }
    const img = d.subarray(i);
    return img.length > 100 ? new Blob([img], { type: mime.includes('/') ? mime : 'image/' + mime.toLowerCase() }) : null;
  }
  // "Артист - Название.mp3" → { artist, title }
  function fromFileName(name) {
    const base = name.replace(/\.[^.]+$/, '').replace(/_/g, ' ').trim();
    const m = base.match(/^(.+?)\s+[—–-]\s+(.+)$/);
    return m ? { artist: m[1].trim(), title: m[2].trim() } : { artist: '', title: base };
  }

  /* ------------------------------------------------------------ upload */
  const audioIn = q('input[name="audio"]');
  const coverIn = q('input[name="cover"]');
  let tagCover = null;   // cover found inside the mp3
  let pickedCover = null; // cover chosen by hand

  function setCoverPreview(blob, label) {
    const img = q('[data-cover]');
    if (!blob) { img.hidden = true; q('[data-label="cover"]').textContent = '🖼 Обложка (необязательно)'; return; }
    img.src = URL.createObjectURL(blob);
    img.hidden = false;
    q('[data-label="cover"]').textContent = label;
  }

  async function onAudio(f) {
    if (!f) return;
    q('[data-label="audio"]').textContent = `🎵 ${f.name} · ${mb(f.size)}`;
    q('[data-act="preview"]').disabled = false;
    const tags = await readTags(f);
    const byName = fromFileName(f.name);
    const title = q('input[name="title"]');
    const artist = q('input[name="artist"]');
    title.value = tags.title || byName.title;
    artist.value = tags.artist || byName.artist;
    tagCover = tags.cover || null;
    if (!pickedCover) setCoverPreview(tagCover, '🖼 Обложка из файла');
    const found = [tags.title && 'название', tags.artist && 'артист', tags.cover && 'обложка'].filter(Boolean);
    const note = q('[data-tags]');
    note.hidden = !found.length;
    note.textContent = found.length ? `✨ Из тегов файла: ${found.join(', ')}. Можно поправить.` : '';
  }
  audioIn.addEventListener('change', () => onAudio(audioIn.files[0]));
  coverIn.addEventListener('change', () => {
    pickedCover = coverIn.files[0] || null;
    setCoverPreview(pickedCover || tagCover, pickedCover ? '🖼 Обложка выбрана' : '🖼 Обложка из файла');
  });

  // drag & drop on desktop
  const drop = q('[data-drop]');
  ['dragenter', 'dragover'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, () => drop.classList.remove('over')));
  drop.addEventListener('drop', (e) => {
    e.preventDefault();
    const f = e.dataTransfer.files[0];
    if (!f) return;
    const dt = new DataTransfer();
    dt.items.add(f);
    audioIn.files = dt.files;
    onAudio(f);
  });

  function preview() {
    const f = audioIn.files[0];
    if (!f || !VIZ.previewFile) return;
    VIZ.previewFile(f, {
      title: q('input[name="title"]').value.trim() || f.name,
      artist: q('input[name="artist"]').value.trim(),
      colors: palette,
    });
    close();
  }

  function progress(frac) {
    const bar = q('[data-prog]');
    bar.hidden = frac === null;
    if (frac !== null) bar.firstElementChild.style.width = `${Math.round(frac * 100)}%`;
  }

  let busy = false;
  async function upload() {
    if (busy) return;
    const msg = q('[data-msg="upload"]');
    const audioFile = audioIn.files[0];
    const title = q('input[name="title"]').value.trim();
    const artist = q('input[name="artist"]').value.trim();
    msg.classList.remove('bad');
    if (!audioFile) { msg.textContent = 'Выберите файл трека.'; msg.classList.add('bad'); return; }
    if (!title) { msg.textContent = 'Впишите название.'; msg.classList.add('bad'); return; }
    if (audioFile.size > MAX_MB * 1048576) { msg.textContent = `Файл больше ${MAX_MB} МБ — сожмите до 192 kbps.`; msg.classList.add('bad'); return; }

    busy = true;
    const btn = q('[data-act="upload"]');
    btn.disabled = true;
    const step = (t) => { msg.textContent = t; };
    try {
      step('Проверяю репозиторий…');
      const st = await loadRepoState();
      const taken = new Set([...st.paths].map((p) => (p.match(/^tracks\/(.+)\.json$/) || [])[1]).filter(Boolean));
      const legacy = (await raw('tracks.json')) || cfg;
      Object.keys(legacy.tracks || {}).forEach((k) => taken.add(k));
      const base = slugify(title);
      let id = base;
      for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;

      const ext = (audioFile.name.match(/\.(mp3|m4a|aac|ogg|wav)$/i) || [, 'mp3'])[1].toLowerCase();
      step(`Загружаю трек (${mb(audioFile.size)})… не закрывайте приложение`);
      progress(0);
      const audioBlob = await uploadBlob(await blobToB64(audioFile), (f) => {
        progress(f * 0.95);
        step(`Загружаю трек… ${Math.round(f * 100)}%`);
      });

      const files = [{ path: `music/${id}.${ext}`, sha: audioBlob.sha }];
      let cover = '';
      const coverSrc = pickedCover || tagCover;
      if (coverSrc) {
        step('Загружаю обложку…');
        const coverBlob = await uploadBlob(await coverToB64(coverSrc));
        cover = `music/${id}.jpg`;
        files.push({ path: cover, sha: coverBlob.sha });
      }

      const meta = { title, artist, src: `music/${id}.${ext}`, cover, colors: palette, loop: false, added: new Date().toISOString(), by: 'Студия' };
      step('Сохраняю…');
      await commit({ files, jsonEdits: { [`tracks/${id}.json`]: () => meta }, message: `Add track: ${labelOf(meta)}` });
      progress(1);

      VIZ.haptic('heavy');
      step('');
      audioIn.value = '';
      coverIn.value = '';
      pickedCover = null;
      tagCover = null;
      q('input[name="title"]').value = '';
      q('input[name="artist"]').value = '';
      q('[data-label="audio"]').textContent = '🎵 Выбрать трек (mp3)';
      q('[data-tags]').hidden = true;
      q('[data-act="preview"]').disabled = true;
      setCoverPreview(null);

      showResult(id, meta);
      waitLive(id);
      tracks.unshift({ id, ...meta });
      renderList();
    } catch (e) {
      msg.textContent = '❌ ' + e.message;
      msg.classList.add('bad');
    } finally {
      busy = false;
      btn.disabled = false;
      setTimeout(() => progress(null), 600);
    }
  }

  function showResult(id, meta) {
    lastResult = { id, meta };
    const box = q('[data-box="result"]');
    box.hidden = false;
    q('[data-res-title]').textContent = `✅ «${labelOf(meta)}» загружен`;
    q('[data-res-link]').textContent = linkFor(id);
    q('[data-res-status]').textContent = '⏳ Публикуется на сайте, обычно 1–2 минуты. Ссылкой уже можно делиться.';
    box.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  async function waitLive(id) {
    const status = q('[data-res-status]');
    const started = Date.now();
    while (Date.now() - started < 6 * 60 * 1000) {
      await new Promise((r) => setTimeout(r, 6000));
      try {
        const r = await fetch(`tracks/${id}.json?v=${Date.now()}`, { cache: 'no-store' });
        if (r.ok) {
          if (lastResult && lastResult.id === id) status.textContent = '🟢 Готово: ссылка работает.';
          return;
        }
      } catch (e) {}
    }
    if (lastResult && lastResult.id === id) status.textContent = 'GitHub публикует дольше обычного — проверьте через пару минут.';
  }

  /* ------------------------------------------------------------ tracks */
  async function loadList() {
    const ul = q('[data-list]');
    try {
      await loadRepoState();
      const legacy = (await raw('tracks.json')) || cfg;
      repoState.defaultId = legacy.default || cfg.default;
      const ids = [...repoState.paths].map((p) => (p.match(/^tracks\/([^/]+)\.json$/) || [])[1]).filter(Boolean);
      const metas = await Promise.all(ids.map(async (id) => ({ id, ...((await raw(`tracks/${id}.json`)) || { title: id }) })));
      metas.sort((a, b) => ((b.added || '') > (a.added || '') ? 1 : -1));
      const old = Object.entries(legacy.tracks || {})
        .filter(([id]) => !ids.includes(id))
        .map(([id, t]) => ({ id, ...t, legacy: true }));
      tracks = [...metas, ...old];
    } catch (e) {
      tracks = Object.entries(cfg.tracks).map(([id, t]) => ({ id, ...t, legacy: true }));
      ul.dataset.err = e.message;
    }
    renderList();
  }

  function renderList() {
    const ul = q('[data-list]');
    const needle = (q('[data-search]').value || '').trim().toLowerCase();
    const list = tracks.filter((t) => !needle || `${t.title} ${t.artist} ${t.id}`.toLowerCase().includes(needle));
    q('[data-count]').textContent = tracks.length ? String(tracks.length) : '';
    q('[data-search]').hidden = tracks.length < 6;
    ul.textContent = '';
    if (!list.length) {
      const li = document.createElement('li');
      li.className = 'a-muted';
      li.textContent = tracks.length ? 'Ничего не нашлось' : 'Пока пусто';
      ul.appendChild(li);
      return;
    }
    list.forEach((t) => {
      const li = document.createElement('li');
      const dot = document.createElement('span');
      dot.className = 'a-dot';
      const cs = t.colors && t.colors.length === 3 ? t.colors : PALETTES[0].colors;
      dot.style.background = `linear-gradient(135deg, ${cs[0]}, ${cs[2]} 60%, ${cs[1]})`;
      if (t.cover && repoState) {
        dot.style.backgroundImage = `url("https://raw.githubusercontent.com/${REPO}/${repoState.head}/${t.cover}")`;
        dot.style.backgroundSize = 'cover';
      }
      const name = document.createElement('div');
      name.className = 'a-li-name';
      const b = document.createElement('b');
      b.textContent = (repoState && repoState.defaultId === t.id ? '★ ' : '') + (t.title || t.id);
      const small = document.createElement('small');
      small.textContent = [t.artist, t.by && `от ${t.by}`, fmtDate(t.added)].filter(Boolean).join(' · ') || t.id;
      name.append(b, small);
      const acts = document.createElement('div');
      acts.className = 'a-li-acts';
      const mk = (label, title, fn) => {
        const x = document.createElement('button');
        x.type = 'button';
        x.className = 'a-mini';
        x.textContent = label;
        x.title = title;
        x.addEventListener('click', () => fn(x));
        acts.appendChild(x);
      };
      mk('▶', 'Слушать', async () => { close(); await VIZ.openTrack(t.id); });
      mk('Пост', 'Скопировать пост для канала', async (x) => flash(x, (await copy(postFor(t, t.id))) ? '✓' : '✕'));
      mk('↗', 'Отправить ссылку', () => share(t, t.id));
      if (token) mk('✎', 'Редактировать', () => openEdit(t));
      li.append(dot, name, acts);
      ul.appendChild(li);
    });
  }
  q('[data-search]').addEventListener('input', renderList);

  /* ------------------------------------------------------------ edit / delete */
  let editing = null;
  let editCover = undefined; // undefined = keep, null = remove, Blob = replace
  function openEdit(t) {
    editing = t;
    editCover = undefined;
    q('input[name="e-title"]').value = t.title || '';
    q('input[name="e-artist"]').value = t.artist || '';
    q('input[name="e-default"]').checked = repoState && repoState.defaultId === t.id;
    editPalette = t.colors && t.colors.length === 3 ? t.colors : PALETTES[0].colors;
    selectEditPal(editPalette);
    const img = q('[data-e-cover]');
    if (t.cover && repoState) { img.src = `https://raw.githubusercontent.com/${REPO}/${repoState.head}/${t.cover}`; img.hidden = false; }
    else img.hidden = true;
    q('[data-act="e-cover-remove"]').hidden = !t.cover;
    q('[data-label="e-cover"]').textContent = t.cover ? '🖼 Сменить обложку' : '🖼 Добавить обложку';
    q('[data-msg="edit"]').textContent = '';
    q('input[name="e-cover"]').value = '';
    q('[data-sheet]').hidden = false;
  }
  const closeEdit = () => { q('[data-sheet]').hidden = true; editing = null; };
  q('input[name="e-cover"]').addEventListener('change', (e) => {
    const f = e.target.files[0];
    if (!f) return;
    editCover = f;
    const img = q('[data-e-cover]');
    img.src = URL.createObjectURL(f);
    img.hidden = false;
    q('[data-label="e-cover"]').textContent = '🖼 Новая обложка';
    q('[data-act="e-cover-remove"]').hidden = false;
  });

  async function saveEdit() {
    if (!editing || busy) return;
    const t = editing;
    const msg = q('[data-msg="edit"]');
    const title = q('input[name="e-title"]').value.trim();
    const artist = q('input[name="e-artist"]').value.trim();
    const makeDefault = q('input[name="e-default"]').checked;
    msg.classList.remove('bad');
    if (!title) { msg.textContent = 'Название не может быть пустым.'; msg.classList.add('bad'); return; }
    busy = true;
    msg.textContent = 'Сохраняю…';
    try {
      const st = await loadRepoState();
      const files = [];
      let cover = t.cover || '';
      if (editCover === null) {
        if (cover && st.paths.has(cover) && cover.startsWith('music/')) files.push({ path: cover, del: true });
        cover = '';
      } else if (editCover) {
        const blob = await uploadBlob(await coverToB64(editCover));
        const next = `music/${t.id}-${Date.now().toString(36)}.jpg`; // new name, so nobody sees a cached old cover
        if (cover && st.paths.has(cover) && cover.startsWith('music/')) files.push({ path: cover, del: true });
        files.push({ path: next, sha: blob.sha });
        cover = next;
      }
      const patch = { title, artist, colors: editPalette, cover };
      const jsonEdits = {};
      if (t.legacy) {
        jsonEdits['tracks.json'] = (cur) => {
          cur = cur || { tracks: {} };
          cur.tracks[t.id] = { ...(cur.tracks[t.id] || {}), ...patch };
          if (makeDefault) cur.default = t.id;
          return cur;
        };
      } else {
        jsonEdits[`tracks/${t.id}.json`] = (cur) => ({ ...(cur || t), ...patch });
        if (makeDefault && st.defaultId !== t.id) {
          jsonEdits['tracks.json'] = (cur) => ({ ...(cur || {}), default: t.id });
        }
      }
      await commit({ files, jsonEdits, message: `Edit track: ${title}` });
      Object.assign(t, patch);
      if (makeDefault && repoState) repoState.defaultId = t.id;
      VIZ.haptic('medium');
      closeEdit();
      renderList();
      setTimeout(loadList, 1500);
    } catch (e) {
      msg.textContent = '❌ ' + e.message;
      msg.classList.add('bad');
    } finally { busy = false; }
  }

  async function deleteTrack() {
    if (!editing || busy) return;
    const t = editing;
    const msg = q('[data-msg="edit"]');
    if (repoState && repoState.defaultId === t.id) {
      msg.textContent = 'Это основной трек — сначала сделайте основным другой.';
      msg.classList.add('bad');
      return;
    }
    if (!(await confirmAsk(`Удалить «${t.title}»? Ссылки на него перестанут работать.`))) return;
    busy = true;
    msg.classList.remove('bad');
    msg.textContent = 'Удаляю…';
    try {
      const st = await loadRepoState();
      const files = [t.src, t.cover]
        .filter((p) => p && p.startsWith('music/') && st.paths.has(p))
        .map((path) => ({ path, del: true }));
      const jsonEdits = {};
      if (t.legacy) {
        jsonEdits['tracks.json'] = (cur) => { if (cur && cur.tracks) delete cur.tracks[t.id]; return cur; };
      } else if (st.paths.has(`tracks/${t.id}.json`)) {
        files.push({ path: `tracks/${t.id}.json`, del: true });
      }
      await commit({ files, jsonEdits, message: `Delete track: ${t.title}` });
      tracks = tracks.filter((x) => x !== t);
      VIZ.haptic('medium');
      closeEdit();
      renderList();
    } catch (e) {
      msg.textContent = '❌ ' + e.message;
      msg.classList.add('bad');
    } finally { busy = false; }
  }

  /* ------------------------------------------------------------ editors */
  let team = { editors: [], invites: [] };
  async function loadTeam() {
    const ul = q('[data-editors]');
    const status = q('[data-bot-status]');
    try {
      const st = await loadRepoState();
      const [ed, inv] = await Promise.all([raw('editors.json'), raw('invites.json')]);
      team = { editors: (ed && ed.editors) || [], invites: ((inv && inv.invites) || []).filter((i) => !i.expires || Date.parse(i.expires) > Date.now()) };
      renderTeam();

      const installed = st.paths.has('.github/workflows/bot.yml');
      q('[data-setup]').open = !installed;
      if (!installed) { status.textContent = '⚪ Бот ещё не включён — см. инструкцию ниже.'; return; }
      const runs = await gh(`/repos/${REPO}/actions/workflows/bot.yml/runs?per_page=1`, { auth: false, allow404: true }).catch(() => null);
      const run = runs && runs.workflow_runs && runs.workflow_runs[0];
      if (!run) { status.textContent = '🟡 Бот загружен, но ещё ни разу не запускался. Добавьте секрет BOT_TOKEN и нажмите Run workflow.'; return; }
      const mins = Math.max(0, Math.round((Date.now() - Date.parse(run.updated_at)) / 60000));
      const ago = mins < 1 ? 'только что' : `${mins} мин назад`;
      if (run.status !== 'completed') status.textContent = `🟢 Бот работает · проверяет сообщения прямо сейчас`;
      else if (run.conclusion === 'success') status.textContent = `🟢 Бот работает · последняя проверка ${ago}`;
      else {
        status.textContent = `🔴 Последний запуск бота с ошибкой (${ago}). Чаще всего — не добавлен секрет BOT_TOKEN. `;
        const a = document.createElement('a');
        a.href = run.html_url;
        a.textContent = 'Открыть лог';
        a.target = '_blank';
        a.addEventListener('click', (e) => { if (tg && tg.openLink) { e.preventDefault(); tg.openLink(run.html_url); } });
        status.appendChild(a);
      }
    } catch (e) {
      ul.textContent = '';
      status.textContent = '❌ ' + e.message;
    }
  }

  function renderTeam() {
    const ul = q('[data-editors]');
    ul.textContent = '';
    if (!team.editors.length) {
      const li = document.createElement('li');
      li.className = 'a-muted';
      li.textContent = 'Пока никого. Создайте приглашение — можно и для себя.';
      ul.appendChild(li);
    }
    team.editors.forEach((ed) => {
      const li = document.createElement('li');
      li.innerHTML = '<div class="a-li-name"><b></b><small></small></div>';
      li.querySelector('b').textContent = ed.name || 'Редактор';
      li.querySelector('small').textContent = ed.added ? `с ${fmtDate(ed.added)}` : '';
      const x = document.createElement('button');
      x.type = 'button';
      x.className = 'a-mini';
      x.textContent = 'Убрать';
      x.addEventListener('click', () => removeEditor(ed, x));
      li.appendChild(x);
      ul.appendChild(li);
    });

    const il = q('[data-invites]');
    il.textContent = '';
    q('[data-inv-title]').hidden = !team.invites.length;
    team.invites.forEach((inv) => {
      const li = document.createElement('li');
      li.innerHTML = '<div class="a-li-name"><b></b><small></small></div>';
      li.querySelector('b').textContent = inv.label || 'Приглашение';
      li.querySelector('small').textContent = `до ${fmtDate(inv.expires)}`;
      const x = document.createElement('button');
      x.type = 'button';
      x.className = 'a-mini';
      x.textContent = 'Отменить';
      x.addEventListener('click', () => cancelInvite(inv, x));
      li.appendChild(x);
      il.appendChild(li);
    });
  }

  async function sha256hex(s) {
    const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
    return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  function randomCode() {
    const b = crypto.getRandomValues(new Uint8Array(18));
    return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  let inviteLink = '';
  async function createInvite() {
    if (busy) return;
    const msg = q('[data-msg="invite"]');
    if (!BOT) { msg.textContent = 'Не знаю имя бота: проверьте "appLink" в tracks.json.'; return; }
    busy = true;
    msg.classList.remove('bad');
    msg.textContent = 'Создаю…';
    try {
      const code = randomCode();
      const label = q('input[name="invite-label"]').value.trim();
      const inv = { h: await sha256hex(code), label, created: new Date().toISOString(), expires: new Date(Date.now() + INVITE_DAYS * 864e5).toISOString() };
      await commit({
        jsonEdits: { 'invites.json': (cur) => ({ invites: [...(((cur && cur.invites) || []).filter((i) => !i.expires || Date.parse(i.expires) > Date.now())), inv] }) },
        message: `Invite editor${label ? ': ' + label : ''}`,
      });
      inviteLink = `https://t.me/${BOT}?start=join_${code}`;
      q('[data-invite-link]').textContent = inviteLink;
      q('[data-invite-res]').hidden = false;
      q('input[name="invite-label"]').value = '';
      msg.textContent = '';
      team.invites.push(inv);
      renderTeam();
      VIZ.haptic('medium');
    } catch (e) {
      msg.textContent = '❌ ' + e.message;
      msg.classList.add('bad');
    } finally { busy = false; }
  }

  async function removeEditor(ed, btn) {
    if (busy || !(await confirmAsk(`Убрать редактора «${ed.name}»? Он больше не сможет загружать треки через бота.`))) return;
    busy = true;
    btn.textContent = '…';
    try {
      await commit({
        jsonEdits: { 'editors.json': (cur) => ({ editors: ((cur && cur.editors) || []).filter((x) => x.h !== ed.h) }) },
        message: `Remove editor: ${ed.name}`,
      });
      team.editors = team.editors.filter((x) => x.h !== ed.h);
      renderTeam();
    } catch (e) { btn.textContent = '✕'; q('[data-msg="invite"]').textContent = '❌ ' + e.message; }
    finally { busy = false; }
  }

  async function cancelInvite(inv, btn) {
    if (busy) return;
    busy = true;
    btn.textContent = '…';
    try {
      await commit({
        jsonEdits: { 'invites.json': (cur) => ({ invites: ((cur && cur.invites) || []).filter((x) => x.h !== inv.h) }) },
        message: 'Cancel invite',
      });
      team.invites = team.invites.filter((x) => x.h !== inv.h);
      renderTeam();
    } catch (e) { btn.textContent = '✕'; q('[data-msg="invite"]').textContent = '❌ ' + e.message; }
    finally { busy = false; }
  }

  /* ------------------------------------------------------------ wiring */
  el.addEventListener('click', async (e) => {
    const tab = e.target.closest('[data-tab-btn]');
    if (tab) { showTab(tab.dataset.tabBtn); return; }
    if (e.target.matches('[data-sheet]')) { closeEdit(); return; }
    const act = e.target.closest('[data-act]');
    if (!act) return;
    const a = act.dataset.act;
    if (a === 'close') close();
    if (a === 'save-token') saveToken();
    if (a === 'to-bot' && BOT) {
      // back to the bot's chat: inside Telegram just close the app (it was opened from there)
      if (tg && tg.initData) { try { tg.close(); return; } catch (err) {} }
      window.open(`https://t.me/${BOT}`, '_blank');
    }
    if (a === 'upload') upload();
    if (a === 'preview') preview();
    if (a === 'edit-close') closeEdit();
    if (a === 'edit-save') saveEdit();
    if (a === 'delete') deleteTrack();
    if (a === 'e-cover-remove') {
      editCover = null;
      q('[data-e-cover]').hidden = true;
      act.hidden = true;
      q('[data-label="e-cover"]').textContent = '🖼 Добавить обложку';
    }
    if (a === 'invite') createInvite();
    if (a === 'invite-copy') flash(act, (await copy(inviteLink)) ? '✓' : '✕');
    if (a === 'invite-share') openShare(inviteLink, '🎧 Приглашение в редакторы визуализатора — открой ссылку и нажми «Запустить»');
    if (lastResult && a === 'copy-post') flash(act, (await copy(postFor(lastResult.meta, lastResult.id))) ? 'Скопировано ✓' : 'Не вышло');
    if (lastResult && a === 'copy-link') flash(act, (await copy(linkFor(lastResult.id))) ? '✓' : '✕');
    if (lastResult && a === 'share') share(lastResult.meta, lastResult.id);
  });

  // "Disconnect" lives at the bottom of the editors tab
  const out = document.createElement('button');
  out.className = 'a-link';
  out.type = 'button';
  out.textContent = 'Отключить GitHub на этом устройстве';
  out.addEventListener('click', () => { localStorage.removeItem(TOKEN_KEY); token = ''; showTokenState(); renderList(); });
  q('[data-tab="team"]').appendChild(out);

  showTokenState();
  loadList();
})();
