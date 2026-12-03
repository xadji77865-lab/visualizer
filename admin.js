/* Admin screen: add tracks from inside the Mini App.
 * Opens with t.me/<bot>/<app>?startapp=admin (or ?admin in a browser).
 * Files are committed straight to the GitHub repo that hosts the site
 * (one commit per track), GitHub Pages republishes them in ~1–2 min.
 * The GitHub token is stored only in this device's localStorage.
 */
(() => {
  'use strict';

  const VIZ = window.VIZ;
  const cfg = VIZ.config || { tracks: {} };
  const REPO = cfg.repo || guessRepo();
  const APP_LINK = cfg.appLink || '';
  const TOKEN_KEY = 'viz.ghToken';
  const GH = 'https://api.github.com';
  const MAX_MB = 40;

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
        <h2>Треки</h2>
        <button class="a-x" type="button" data-act="close" aria-label="Закрыть">✕</button>
      </header>

      <div class="a-card" data-box="token">
        <div data-state="out">
          <h3>Подключить GitHub</h3>
          <p class="a-muted">Один раз на этом устройстве. Токен хранится только здесь.</p>
          <input class="a-in" type="password" name="token" placeholder="github_pat_…" autocomplete="off" spellcheck="false">
          <button class="a-btn" type="button" data-act="save-token">Подключить</button>
          <details class="a-help">
            <summary>Где взять токен?</summary>
            <ol>
              <li>github.com → аватар → <b>Settings</b> → <b>Developer settings</b> → <b>Personal access tokens</b> → <b>Fine-grained tokens</b> → <b>Generate new token</b>.</li>
              <li><b>Repository access</b>: Only select repositories → <b data-repo></b>.</li>
              <li><b>Permissions → Contents</b>: Read and write.</li>
              <li>Generate token → скопируйте и вставьте сюда.</li>
            </ol>
          </details>
        </div>
        <div data-state="in" hidden>
          <p><span class="a-ok">●</span> GitHub подключён: <b data-repo></b></p>
          <button class="a-link" type="button" data-act="logout">Отключить</button>
        </div>
        <p class="a-err" data-msg="token"></p>
      </div>

      <div class="a-card" data-box="upload" hidden>
        <h3>Новый трек</h3>
        <label class="a-file">
          <input type="file" name="audio" accept="audio/mpeg,audio/mp3,audio/mp4,audio/x-m4a,audio/aac,audio/ogg,audio/wav,.mp3,.m4a,.ogg,.wav">
          <span data-label="audio">🎵 Выбрать трек (mp3)</span>
        </label>
        <input class="a-in" type="text" name="title" placeholder="Название" maxlength="80">
        <input class="a-in" type="text" name="artist" placeholder="Исполнитель (необязательно)" maxlength="80">
        <label class="a-file a-file-cover">
          <input type="file" name="cover" accept="image/*">
          <img data-cover alt="" hidden>
          <span data-label="cover">🖼 Обложка (необязательно)</span>
        </label>
        <p class="a-label">Цвета</p>
        <div class="a-pal" data-pal></div>
        <button class="a-btn a-big" type="button" data-act="upload">Загрузить и получить ссылку</button>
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

      <div class="a-card" data-box="list">
        <h3>Все треки</h3>
        <ul class="a-list" data-list><li class="a-muted">Загружаю…</li></ul>
      </div>
    </div>`;
  document.body.appendChild(el);
  document.body.classList.add('admin-open');

  const q = (s) => el.querySelector(s);
  const qa = (s) => el.querySelectorAll(s);
  qa('[data-repo]').forEach((n) => { n.textContent = REPO || '(репозиторий не определён)'; });

  let token = localStorage.getItem(TOKEN_KEY) || '';
  let palette = PALETTES[0].colors;
  let lastResult = null;

  // palette chips
  const pal = q('[data-pal]');
  PALETTES.forEach((p, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'a-chip' + (i === 0 ? ' on' : '');
    b.style.background = `linear-gradient(135deg, ${p.colors[0]}, ${p.colors[2]} 60%, ${p.colors[1]})`;
    b.title = p.name;
    b.textContent = p.name;
    b.addEventListener('click', () => {
      palette = p.colors;
      pal.querySelectorAll('.a-chip').forEach((c) => c.classList.remove('on'));
      b.classList.add('on');
    });
    pal.appendChild(b);
  });

  // Telegram back button closes the admin screen
  const tg = VIZ.tg;
  const close = () => {
    el.hidden = true;
    document.body.classList.remove('admin-open');
    try { tg && tg.BackButton.hide(); } catch (e) {}
  };
  const reopen = () => {
    el.hidden = false;
    document.body.classList.add('admin-open');
    try { tg && tg.BackButton.show(); } catch (e) {}
  };
  try { if (tg && tg.BackButton) { tg.BackButton.show(); tg.BackButton.onClick(() => (el.hidden ? null : close())); } } catch (e) {}
  window.VIZ.openAdmin = reopen;

  /* ------------------------------------------------------------ GitHub */
  async function gh(path, { method = 'GET', body, allow404 = false, auth = true } = {}) {
    const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
    if (auth && token) headers.Authorization = `Bearer ${token}`;
    if (body) headers['Content-Type'] = 'application/json';
    const res = await fetch(GH + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    if (res.status === 404 && allow404) return null;
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const m = json.message || '';
      if (res.status === 401) throw new Error('Токен неверный или истёк.');
      if (res.status === 403) throw new Error('У токена нет права записи: нужен Contents → Read and write. ' + m);
      if (res.status === 404) throw new Error(`Репозиторий ${REPO} не найден или токен не даёт к нему доступа.`);
      throw new Error(`GitHub ${res.status}: ${m}`);
    }
    return json;
  }

  function showTokenState() {
    const on = !!token;
    q('[data-state="out"]').hidden = on;
    q('[data-state="in"]').hidden = !on;
    q('[data-box="upload"]').hidden = !on;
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
  function fileToB64(file) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).split(',')[1]);
      r.onerror = () => reject(new Error('Не удалось прочитать файл'));
      r.readAsDataURL(file);
    });
  }
  async function coverToB64(file) {
    const img = await createImageBitmap(file);
    const size = 600;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const s = Math.min(img.width, img.height);
    c.getContext('2d').drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, size, size);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.88));
    return fileToB64(blob);
  }
  const mb = (n) => (n / 1048576).toFixed(1) + ' МБ';
  const linkFor = (id) => `${APP_LINK}?startapp=${id}`;
  const postFor = (title, id) => `🎧 ${title}\n\nСлушай с визуализатором 👇\n▶ ${linkFor(id)}`;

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
  function share(title, id) {
    const url = `https://t.me/share/url?url=${encodeURIComponent(linkFor(id))}&text=${encodeURIComponent('🎧 ' + title)}`;
    if (tg && tg.openTelegramLink) tg.openTelegramLink(url);
    else window.open(url, '_blank');
  }
  function flash(btn, text) {
    const old = btn.textContent;
    btn.textContent = text;
    setTimeout(() => { btn.textContent = old; }, 1500);
  }

  /* ------------------------------------------------------------ upload */
  const audioIn = q('input[name="audio"]');
  const coverIn = q('input[name="cover"]');
  audioIn.addEventListener('change', () => {
    const f = audioIn.files[0];
    if (!f) return;
    q('[data-label="audio"]').textContent = `🎵 ${f.name} · ${mb(f.size)}`;
    const title = q('input[name="title"]');
    if (!title.value) title.value = f.name.replace(/\.[^.]+$/, '');
  });
  coverIn.addEventListener('change', () => {
    const f = coverIn.files[0];
    const img = q('[data-cover]');
    if (!f) { img.hidden = true; return; }
    img.src = URL.createObjectURL(f);
    img.hidden = false;
    q('[data-label="cover"]').textContent = '🖼 Обложка выбрана';
  });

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
      const repo = await gh(`/repos/${REPO}`);
      const branch = repo.default_branch;

      // unique id from the title
      const base = slugify(title);
      let id = base;
      for (let n = 2; cfg.tracks[id] || (await gh(`/repos/${REPO}/contents/tracks/${id}.json?ref=${branch}`, { allow404: true })); n++) {
        id = `${base}-${n}`;
      }

      const ext = (audioFile.name.match(/\.(mp3|m4a|aac|ogg|wav)$/i) || [, 'mp3'])[1].toLowerCase();
      step(`Загружаю трек (${mb(audioFile.size)})… не закрывайте приложение`);
      const audioBlob = await gh(`/repos/${REPO}/git/blobs`, {
        method: 'POST', body: { content: await fileToB64(audioFile), encoding: 'base64' },
      });

      const files = [{ path: `music/${id}.${ext}`, sha: audioBlob.sha }];
      let cover = '';
      if (coverIn.files[0]) {
        step('Загружаю обложку…');
        const coverBlob = await gh(`/repos/${REPO}/git/blobs`, {
          method: 'POST', body: { content: await coverToB64(coverIn.files[0]), encoding: 'base64' },
        });
        cover = `music/${id}.jpg`;
        files.push({ path: cover, sha: coverBlob.sha });
      }

      const meta = { title, artist, src: `music/${id}.${ext}`, cover, colors: palette, loop: false, added: new Date().toISOString() };
      const metaBlob = await gh(`/repos/${REPO}/git/blobs`, {
        method: 'POST', body: { content: JSON.stringify(meta, null, 2) + '\n', encoding: 'utf-8' },
      });
      files.push({ path: `tracks/${id}.json`, sha: metaBlob.sha });

      step('Сохраняю…');
      const ref = await gh(`/repos/${REPO}/git/ref/heads/${branch}`);
      const head = await gh(`/repos/${REPO}/git/commits/${ref.object.sha}`);
      const tree = await gh(`/repos/${REPO}/git/trees`, {
        method: 'POST',
        body: { base_tree: head.tree.sha, tree: files.map((f) => ({ path: f.path, mode: '100644', type: 'blob', sha: f.sha })) },
      });
      const commit = await gh(`/repos/${REPO}/git/commits`, {
        method: 'POST', body: { message: `Add track: ${title}`, tree: tree.sha, parents: [ref.object.sha] },
      });
      await gh(`/repos/${REPO}/git/refs/heads/${branch}`, { method: 'PATCH', body: { sha: commit.sha } });

      VIZ.haptic('heavy');
      step('');
      audioIn.value = '';
      coverIn.value = '';
      q('input[name="title"]').value = '';
      q('input[name="artist"]').value = '';
      q('[data-label="audio"]').textContent = '🎵 Выбрать трек (mp3)';
      q('[data-label="cover"]').textContent = '🖼 Обложка (необязательно)';
      q('[data-cover]').hidden = true;

      showResult(id, title);
      waitLive(id);
    } catch (e) {
      msg.textContent = '❌ ' + e.message;
      msg.classList.add('bad');
    } finally {
      busy = false;
      btn.disabled = false;
    }
  }

  function showResult(id, title) {
    lastResult = { id, title };
    const box = q('[data-box="result"]');
    box.hidden = false;
    q('[data-res-title]').textContent = `✅ «${title}» загружен`;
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
          loadList();
          return;
        }
      } catch (e) {}
    }
    if (lastResult && lastResult.id === id) status.textContent = 'GitHub публикует дольше обычного — проверьте через пару минут.';
  }

  /* ------------------------------------------------------------ list */
  async function loadList() {
    const ul = q('[data-list]');
    const items = Object.entries(cfg.tracks).map(([id, t]) => ({ id, title: t.title || id }));
    try {
      const dir = await gh(`/repos/${REPO}/contents/tracks`, { allow404: true, auth: !!token });
      if (Array.isArray(dir)) {
        const metas = await Promise.all(dir.filter((f) => f.name.endsWith('.json')).map(async (f) => {
          const id = f.name.replace(/\.json$/, '');
          try {
            const r = await fetch(f.download_url, { cache: 'no-store' });
            const t = await r.json();
            return { id, title: t.title || id, added: t.added || '' };
          } catch (e) { return { id, title: id, added: '' }; }
        }));
        metas.sort((a, b) => (b.added > a.added ? 1 : -1));
        items.unshift(...metas.filter((m) => !cfg.tracks[m.id]));
      }
    } catch (e) { /* list from tracks.json only */ }

    ul.textContent = '';
    if (!items.length) {
      const li = document.createElement('li');
      li.className = 'a-muted';
      li.textContent = 'Пока пусто';
      ul.appendChild(li);
      return;
    }
    items.forEach(({ id, title }) => {
      const li = document.createElement('li');
      const name = document.createElement('div');
      name.className = 'a-li-name';
      const b = document.createElement('b');
      b.textContent = title;
      const small = document.createElement('small');
      small.textContent = id;
      name.append(b, small);
      const acts = document.createElement('div');
      acts.className = 'a-li-acts';
      const mk = (label, fn) => {
        const x = document.createElement('button');
        x.type = 'button';
        x.className = 'a-mini';
        x.textContent = label;
        x.addEventListener('click', () => fn(x));
        acts.appendChild(x);
      };
      mk('▶', async () => { close(); await VIZ.openTrack(id); });
      mk('Пост', async (x) => flash(x, (await copy(postFor(title, id))) ? '✓' : '✕'));
      mk('↗', () => share(title, id));
      li.append(name, acts);
      ul.appendChild(li);
    });
  }

  /* ------------------------------------------------------------ wiring */
  el.addEventListener('click', async (e) => {
    const act = e.target.closest('[data-act]');
    if (!act) return;
    const a = act.dataset.act;
    if (a === 'close') close();
    if (a === 'save-token') saveToken();
    if (a === 'logout') { localStorage.removeItem(TOKEN_KEY); token = ''; showTokenState(); }
    if (a === 'upload') upload();
    if (lastResult && a === 'copy-post') flash(act, (await copy(postFor(lastResult.title, lastResult.id))) ? 'Скопировано ✓' : 'Не вышло');
    if (lastResult && a === 'copy-link') flash(act, (await copy(linkFor(lastResult.id))) ? '✓' : '✕');
    if (lastResult && a === 'share') share(lastResult.title, lastResult.id);
  });

  showTokenState();
  loadList();
})();
