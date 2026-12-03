/* Telegram Mini App — audio visualizer
 * Vanilla JS + WebGL1, no build step. Tracks are listed in tracks.json;
 * the channel post opens t.me/<bot>/<app>?startapp=<track id>.
 */
(() => {
  'use strict';

  const $ = (s) => document.querySelector(s);
  const audio = $('#audio');
  const canvas = $('#gl');
  const body = document.body;
  const root = document.documentElement;
  const params = new URLSearchParams(location.search);
  let tg = null;

  // Mode switches (TRIP visuals, 8D sound, vibration), remembered on this device.
  const prefs = Object.assign({ trip: true, d8: false, vibe: true }, (() => {
    try { return JSON.parse(localStorage.getItem('viz.prefs')) || {}; } catch (e) { return {}; }
  })());
  const savePrefs = () => { try { localStorage.setItem('viz.prefs', JSON.stringify(prefs)); } catch (e) {} };

  // Small API for admin.js (loaded only on the admin screen).
  const VIZ = (window.VIZ = {
    config: null,
    get tg() { return tg; },
    haptic: (k) => haptic(k),
    async openTrack(id) {
      const t = await findTrack(id, VIZ.config || { tracks: {} });
      if (!t) return false;
      audio.pause();
      body.classList.remove('error');
      applyTrack(t);
      setCurrent(id, t);
      play();
      return true;
    },
    // listen to a local file before publishing it
    previewFile(file, meta) {
      audio.pause();
      body.classList.remove('error');
      applyTrack({ ...meta, src: URL.createObjectURL(file) });
      setCurrent(null);
      play();
    },
  });

  /* ------------------------------------------------------------------ */
  /* Telegram integration                                                */
  /* ------------------------------------------------------------------ */
  // telegram-web-app.js is deferred and may be slow; wait for it, but never longer than 2 s.
  function waitTelegram() {
    return new Promise((resolve) => {
      const done = () => resolve(window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null);
      if (window.Telegram && window.Telegram.WebApp) return done();
      const s = document.querySelector('script[src*="telegram-web-app.js"]');
      if (s) {
        s.addEventListener('load', done, { once: true });
        s.addEventListener('error', done, { once: true });
      }
      setTimeout(done, 2000);
    });
  }

  function initTelegram() {
    if (!tg) return;
    try {
      tg.ready();
      tg.expand();
      if (tg.setHeaderColor) tg.setHeaderColor('#05030a');
      if (tg.setBackgroundColor) tg.setBackgroundColor('#05030a');
      if (tg.setBottomBarColor) tg.setBottomBarColor('#05030a');
      if (tg.disableVerticalSwipes) tg.disableVerticalSwipes();
      const mobile = ['ios', 'android', 'android_x'].includes(tg.platform);
      if (mobile && tg.isVersionAtLeast && tg.isVersionAtLeast('8.0') && tg.requestFullscreen) {
        tg.requestFullscreen();
      }
      tg.onEvent && tg.onEvent('viewportChanged', layout);
      tg.onEvent && tg.onEvent('fullscreenChanged', layout);
      tg.onEvent && tg.onEvent('safeAreaChanged', layout);
      tg.onEvent && tg.onEvent('contentSafeAreaChanged', layout);
    } catch (e) { /* older clients: ignore */ }
  }
  const haptic = (kind) => {
    try { tg && tg.HapticFeedback && tg.HapticFeedback.impactOccurred(kind || 'light'); } catch (e) {}
  };

  /* ------------------------------------------------------------------ */
  /* Track loading                                                       */
  /* ------------------------------------------------------------------ */
  const DEFAULT_COLORS = ['#ff2bd6', '#22e1ff', '#8b5cf6'];
  let colors = DEFAULT_COLORS.map(hexToRgb);

  function hexToRgb(hex) {
    const h = hex.replace('#', '');
    const v = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
    const n = parseInt(v, 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }

  function applyTrack(t) {
    $('#title').textContent = t.title || 'Без названия';
    $('#artist').textContent = t.artist || '';
    document.title = [t.title, t.artist].filter(Boolean).join(' — ') || 'Visualizer';
    const cs = (t.colors && t.colors.length === 3 ? t.colors : DEFAULT_COLORS);
    colors = cs.map(hexToRgb);
    root.style.setProperty('--c1', cs[0]);
    root.style.setProperty('--c2', cs[1]);
    root.style.setProperty('--c3', cs[2]);
    setCover(t.cover);
    audio.loop = !!t.loop;
    if (t.src) audio.src = t.src;
  }

  /* Cover = the listener's own Telegram avatar. If their privacy settings hide it,
     fall back to the track's cover, then to their initials on the vinyl. */
  function currentUser() {
    const u = tg && tg.initDataUnsafe && tg.initDataUnsafe.user;
    if (u) return u;
    if (params.has('fakeuser')) { // for testing outside Telegram
      return { first_name: params.get('fakeuser') || 'Тест', last_name: '', photo_url: params.get('fakephoto') || '' };
    }
    return null;
  }

  function setCover(trackCover) {
    const cover = $('#cover');
    const img = $('#cover-img');
    const user = currentUser();
    const initials = user
      ? ((user.first_name || '').trim().charAt(0) + (user.last_name || '').trim().charAt(0)).toUpperCase()
      : '';
    $('#cover-initials').textContent = initials;
    cover.classList.toggle('face', !!user);
    cover.classList.remove('has-img');
    const sources = [user && user.photo_url, trackCover].filter(Boolean);
    let i = 0;
    const next = () => {
      if (i >= sources.length) { img.removeAttribute('src'); cover.classList.remove('has-img'); return; }
      img.src = sources[i++];
    };
    img.referrerPolicy = 'no-referrer';
    img.onload = () => { cover.classList.add('has-img'); prepareShotCover(img.src); };
    prepareShotCover(null);
    img.onerror = next;
    next();
  }

  async function loadTrack() {
    if (params.has('demo')) {
      showPicker();
      applyTrack({ title: 'Demo Synth Loop', artist: 'сгенерировано в браузере', loop: true });
      setHint('Готовлю демо-трек…');
      const blob = await makeDemoTrack();
      audio.src = URL.createObjectURL(blob);
      setHint('Нажми ▶ и сделай погромче');
      return;
    }
    if (params.has('dev')) showPicker();
    let list = { default: '', tracks: {} };
    try {
      const r = await fetch('tracks.json', { cache: 'no-cache' });
      if (r.ok) list = await r.json();
    } catch (e) { /* tracks.json is optional once tracks/ exists */ }
    list.tracks = list.tracks || {};
    VIZ.config = list;

    const startParam = (tg && tg.initDataUnsafe && tg.initDataUnsafe.start_param) || params.get('t') || '';
    const admin = startParam === 'admin' || params.has('admin');
    if (admin) openAdmin();

    // old game-challenge links looked like "<id>__c87": keep opening the track
    const paramId = startParam.split('__c')[0];
    let wanted = !admin && TRACK_ID.test(paramId) ? paramId : list.default;
    let t = await findTrack(wanted, list);
    if (!t && wanted !== list.default) { wanted = list.default; t = await findTrack(wanted, list); }
    if (!t) { fail('Трек не найден'); return; }
    applyTrack(t);
    setCurrent(wanted, t);
    if (!admin) autoplay();
  }

  /* ------------------------------------------------------------------ */
  /* Current track: share link, story picture                            */
  /* ------------------------------------------------------------------ */
  let current = null; // { id, t }
  const linkFor = (id) => `${(VIZ.config && VIZ.config.appLink) || ''}?startapp=${id}`;
  const labelOf = (t) => [t.artist, t.title].filter(Boolean).join(' — ') || 'трек';

  function setCurrent(id, t) {
    current = id ? { id, t } : null;
    $('#actions').hidden = !current;
  }

  function openShare(url, text) {
    const u = `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`;
    if (tg && tg.openTelegramLink) tg.openTelegramLink(u);
    else window.open(u, '_blank');
  }
  $('#share-btn').addEventListener('click', () => {
    if (!current) return;
    haptic('light');
    openShare(linkFor(current.id), `🎧 ${labelOf(current.t)} — слушай с визуализатором`);
  });

  /* Story picture: the visualizer frame as it is right now, 1080×1920, with the
     cover and the title but no buttons — to post in Instagram, Telegram, anywhere. */
  let snapCb = null; // run right after the next WebGL frame, while its pixels are readable
  let avatarForShot = null; // CORS-clean copy of the cover image, or null
  function prepareShotCover(src) {
    avatarForShot = null;
    if (!src) return;
    const im = new Image();
    im.crossOrigin = 'anonymous';
    im.referrerPolicy = 'no-referrer';
    im.onload = () => { avatarForShot = im; };
    im.src = src;
  }

  function fitFont(x, text, weight, size, maxW) {
    let s = size;
    do { x.font = `${weight} ${s}px ${FONT}`; s -= 2; } while (x.measureText(text).width > maxW && s > 24);
  }
  const FONT = '-apple-system, "SF Pro Display", "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

  async function makeStoryPicture() {
    const W = 1080;
    const H = 1920;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const x = c.getContext('2d');
    const cs = (current.t.colors && current.t.colors.length === 3) ? current.t.colors : DEFAULT_COLORS;
    x.fillStyle = '#05030a';
    x.fillRect(0, 0, W, H);

    // 1) the visualizer frame, cropped to 9:16 around the ring
    const ring = await new Promise((resolve) => {
      const draw = () => {
        const cw = canvas.width;
        const ch = canvas.height;
        let sw = cw;
        let sh = (cw * 16) / 9;
        if (sh > ch) { sh = ch; sw = (ch * 9) / 16; }
        const rx = L.cx * dpr;
        const ry = L.cy * dpr;
        const sx = Math.max(0, Math.min(cw - sw, rx - sw / 2));
        const sy = Math.max(0, Math.min(ch - sh, ry - sh * 0.4));
        const k = W / sw;
        if (gl) x.drawImage(canvas, sx, sy, sw, sh, 0, 0, W, H);
        resolve({ x: (rx - sx) * k, y: (ry - sy) * k, r: 0.232 * L.S * dpr * k });
      };
      if (!gl) { draw(); return; }
      // draw one frame right now and copy it before the browser clears the buffer
      snapCb = draw;
      try { render(performance.now()); } catch (e) {}
      if (snapCb === draw) { snapCb = null; draw(); }
    });

    // soft vignette so the text reads on any frame
    const vg = x.createLinearGradient(0, H * 0.55, 0, H);
    vg.addColorStop(0, 'rgba(5,3,10,0)');
    vg.addColorStop(1, 'rgba(5,3,10,0.75)');
    x.fillStyle = vg;
    x.fillRect(0, 0, W, H);

    // 2) the cover: listener's avatar or the track cover on a vinyl disc
    const { x: cx, y: cy, r } = ring;
    x.save();
    x.shadowColor = cs[0];
    x.shadowBlur = 90;
    x.beginPath();
    x.arc(cx, cy, r, 0, Math.PI * 2);
    x.fillStyle = cs[1];
    x.fill();
    x.restore();
    x.save();
    x.beginPath();
    x.arc(cx, cy, r, 0, Math.PI * 2);
    x.clip();
    if (avatarForShot) {
      const im = avatarForShot;
      const s = Math.min(im.naturalWidth || im.width, im.naturalHeight || im.height);
      x.drawImage(im, ((im.naturalWidth || im.width) - s) / 2, ((im.naturalHeight || im.height) - s) / 2, s, s, cx - r, cy - r, r * 2, r * 2);
    } else {
      let g;
      if (x.createConicGradient) {
        g = x.createConicGradient(0, cx, cy);
        g.addColorStop(0, cs[0]); g.addColorStop(0.33, cs[1]); g.addColorStop(0.66, cs[2]); g.addColorStop(1, cs[0]);
      } else {
        g = x.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
        g.addColorStop(0, cs[0]); g.addColorStop(0.5, cs[2]); g.addColorStop(1, cs[1]);
      }
      x.fillStyle = g;
      x.fillRect(cx - r, cy - r, r * 2, r * 2);
      const initials = $('#cover-initials').textContent;
      if (initials) {
        x.font = `800 ${Math.round(r * 0.62)}px ${FONT}`;
        x.textAlign = 'center';
        x.textBaseline = 'middle';
        x.fillStyle = 'rgba(255,255,255,0.92)';
        x.fillText(initials, cx, cy + r * 0.04);
      }
    }
    // vinyl grooves + shine
    x.strokeStyle = 'rgba(0,0,0,0.16)';
    x.lineWidth = 1.5;
    for (let rr = r * 0.4; rr < r; rr += r * 0.07) { x.beginPath(); x.arc(cx, cy, rr, 0, Math.PI * 2); x.stroke(); }
    const sh = x.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
    sh.addColorStop(0, 'rgba(255,255,255,0.22)');
    sh.addColorStop(0.45, 'rgba(255,255,255,0)');
    sh.addColorStop(1, 'rgba(0,0,0,0.25)');
    x.fillStyle = sh;
    x.fillRect(cx - r, cy - r, r * 2, r * 2);
    x.restore();
    x.beginPath();
    x.arc(cx, cy, r, 0, Math.PI * 2);
    x.strokeStyle = 'rgba(255,255,255,0.35)';
    x.lineWidth = 3;
    x.stroke();

    // 3) text
    x.textAlign = 'center';
    x.textBaseline = 'alphabetic';
    x.font = `700 30px ${FONT}`;
    x.fillStyle = 'rgba(255,255,255,0.75)';
    if (x.letterSpacing !== undefined) x.letterSpacing = '8px';
    x.fillText('NOW PLAYING', W / 2, 190);
    if (x.letterSpacing !== undefined) x.letterSpacing = '0px';

    const title = current.t.title || 'Без названия';
    const artist = current.t.artist || '';
    const ty = Math.min(H - 360, cy + r * 2.25 + 40);
    fitFont(x, title, 800, 96, W - 140);
    const tg2 = x.createLinearGradient(W * 0.2, 0, W * 0.8, 0);
    tg2.addColorStop(0, cs[0]);
    tg2.addColorStop(0.5, '#ffffff');
    tg2.addColorStop(1, cs[1]);
    x.save();
    x.shadowColor = cs[0];
    x.shadowBlur = 40;
    x.fillStyle = tg2;
    x.fillText(title, W / 2, ty);
    x.restore();
    if (artist) {
      fitFont(x, artist, 600, 50, W - 160);
      x.fillStyle = 'rgba(255,255,255,0.8)';
      x.fillText(artist, W / 2, ty + 78);
    }
    const bot = ((VIZ.config && VIZ.config.appLink) || '').replace(/^https?:\/\//, '').split('/').slice(0, 2).join('/');
    x.font = `600 34px ${FONT}`;
    x.fillStyle = 'rgba(255,255,255,0.7)';
    x.fillText('слушай с визуализатором в Telegram', W / 2, H - 150);
    if (bot) {
      x.font = `800 38px ${FONT}`;
      x.fillStyle = '#ffffff';
      x.fillText(bot, W / 2, H - 96);
    }

    return new Promise((resolve, reject) => {
      try { c.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob'))), 'image/jpeg', 0.92); } catch (e) { reject(e); }
    });
  }

  let shotUrl = '';
  function showShot(blob, name) {
    const box = $('#shot');
    if (shotUrl) URL.revokeObjectURL(shotUrl);
    shotUrl = URL.createObjectURL(blob);
    box.querySelector('img').src = shotUrl;
    const a = box.querySelector('a');
    a.href = shotUrl;
    a.download = name;
    box.hidden = false;
  }
  $('#shot').addEventListener('click', (e) => {
    if (e.target.matches('#shot, [data-close]')) $('#shot').hidden = true;
  });

  $('#story-btn').addEventListener('click', async () => {
    if (!current) return;
    haptic('medium');
    const btn = $('#story-btn');
    btn.disabled = true;
    try {
      const blob = await makeStoryPicture();
      const name = `${current.id}-story.jpg`;
      const file = new File([blob], name, { type: 'image/jpeg' });
      // phones: the system share sheet (Instagram, Telegram, save to photos…)
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file] }); return; } catch (err) { if (err && err.name === 'AbortError') return; }
      }
      showShot(blob, name);
    } catch (e) {
      toast('Не получилось сделать картинку');
    } finally {
      btn.disabled = false;
    }
  });

  const TRACK_ID = /^[A-Za-z0-9_-]{1,64}$/;
  // A track lives either in tracks.json or in its own file tracks/<id>.json
  // (the admin screen writes the latter, one file per track).
  async function findTrack(id, list) {
    if (!id || !TRACK_ID.test(id)) return null;
    if (list.tracks[id]) return list.tracks[id];
    try {
      const r = await fetch(`tracks/${id}.json`, { cache: 'no-cache' });
      if (r.ok) return await r.json();
    } catch (e) {}
    return null;
  }

  function openAdmin() {
    if (document.getElementById('admin-js')) return;
    const s = document.createElement('script');
    s.id = 'admin-js';
    s.src = 'admin.js?v=2';
    document.body.appendChild(s);
  }

  /* Autoplay: Telegram/browsers may refuse sound without a tap. Then the whole
     screen becomes one big "tap to listen" button. */
  async function autoplay() {
    if (params.has('forcetap')) { showTap(); return; } // for testing the fallback
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!actx && AC) {
      const ctx = new AC();
      try { await Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, 400))]); } catch (e) {}
      if (ctx.state !== 'running') {
        try { ctx.close(); } catch (e) {}
        showTap();
        return;
      }
      ensureAudioGraph(ctx);
    }
    try {
      await audio.play();
      body.classList.add('playing', 'started');
      $('#play').setAttribute('aria-label', 'Пауза');
    } catch (e) {
      showTap();
    }
  }
  function showTap() {
    body.classList.add('needtap');
    const tap = $('#tap');
    const go = () => {
      tap.removeEventListener('click', go);
      body.classList.remove('needtap');
      play();
    };
    tap.addEventListener('click', go);
  }

  function setHint(text) { $('#hint').textContent = text; }
  function fail(text) {
    body.classList.add('error');
    setHint(text);
    showPicker();
  }
  function showPicker() { $('#pick').hidden = false; }

  $('#pick').addEventListener('click', () => $('#file').click());
  $('#file').addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    body.classList.remove('error');
    audio.loop = false;
    setCurrent(null);
    audio.src = URL.createObjectURL(f);
    $('#title').textContent = f.name.replace(/\.[^.]+$/, '');
    $('#artist').textContent = 'локальный файл';
    play();
  });

  audio.addEventListener('error', () => {
    if (!audio.getAttribute('src')) return;
    pauseUI();
    fail('Не удалось загрузить трек');
  });

  /* ------------------------------------------------------------------ */
  /* Audio graph                                                         */
  /* ------------------------------------------------------------------ */
  let actx = null;
  let analyser = null;
  let freq = null;
  const N = 256; // spectrum slots sent to the shader (log-spaced)
  let binPos = null; // fractional FFT bin for each slot
  let binLo = null;
  let binHi = null;

  function ensureAudioGraph(ctx) {
    if (actx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!ctx && !AC) return;
    actx = ctx || new AC();
    const src = actx.createMediaElementSource(audio);
    analyser = actx.createAnalyser();
    analyser.fftSize = 4096;
    analyser.smoothingTimeConstant = 0.72;
    analyser.minDecibels = -88;
    analyser.maxDecibels = -12;
    src.connect(analyser);
    // The analyser passes audio through unchanged; split it into a dry path and
    // an "8D" path where the sound circles around the listener's head (HRTF).
    dryGain = actx.createGain();
    wetGain = actx.createGain();
    analyser.connect(dryGain);
    dryGain.connect(actx.destination);
    try {
      panner = actx.createPanner();
      panner.panningModel = 'HRTF';
      panner.distanceModel = 'inverse';
      panner.refDistance = 1;
      panner.rolloffFactor = 0.5;
      analyser.connect(panner);
      panner.connect(wetGain);
      wetGain.connect(actx.destination);
    } catch (e) { panner = null; }
    dryGain.gain.value = prefs.d8 && panner ? 0 : 1;
    wetGain.gain.value = prefs.d8 && panner ? 1.2 : 0;
    freq = new Uint8Array(analyser.frequencyBinCount);
    buildBins(actx.sampleRate, analyser.frequencyBinCount);
  }

  let dryGain = null;
  let wetGain = null;
  let panner = null;
  function set8D(on) {
    if (!actx || !panner) return;
    const now = actx.currentTime;
    dryGain.gain.setTargetAtTime(on ? 0 : 1, now, 0.15);
    wetGain.gain.setTargetAtTime(on ? 1.2 : 0, now, 0.15);
  }
  function update8D(dt) {
    if (!panner || !prefs.d8) return;
    S.orbit += dt * (0.42 + S.bass * 0.35); // one lap ≈ 12 s, faster on the bass
    const x = Math.sin(S.orbit) * 1.3;
    const z = -Math.cos(S.orbit) * 1.3;
    const y = Math.sin(S.orbit * 0.5) * 0.35;
    if (panner.positionX) {
      panner.positionX.value = x;
      panner.positionY.value = y;
      panner.positionZ.value = z;
    } else {
      panner.setPosition(x, y, z);
    }
  }

  function buildBins(sampleRate, bins) {
    const nyq = sampleRate / 2;
    const fMin = 32;
    const fMax = 16000;
    binPos = new Float32Array(N);
    binLo = new Uint16Array(N);
    binHi = new Uint16Array(N);
    const ratio = fMax / fMin;
    for (let i = 0; i < N; i++) {
      const f0 = fMin * Math.pow(ratio, i / N);
      const f1 = fMin * Math.pow(ratio, (i + 1) / N);
      const fc = Math.sqrt(f0 * f1);
      binPos[i] = (fc / nyq) * bins;
      binLo[i] = Math.floor((f0 / nyq) * bins);
      binHi[i] = Math.max(binLo[i], Math.floor((f1 / nyq) * bins));
    }
  }

  async function play() {
    ensureAudioGraph();
    try { if (actx && actx.state !== 'running') await actx.resume(); } catch (e) {}
    try {
      await audio.play();
      body.classList.add('playing', 'started');
      $('#play').setAttribute('aria-label', 'Пауза');
      haptic('medium');
    } catch (e) {
      if (e && e.name !== 'AbortError') fail('Браузер не дал включить звук — нажми ещё раз');
    }
  }
  function pauseUI() {
    body.classList.remove('playing');
    $('#play').setAttribute('aria-label', 'Играть');
  }
  function pause() { audio.pause(); pauseUI(); haptic('light'); }

  $('#play').addEventListener('click', () => (audio.paused ? play() : pause()));
  $('#back').addEventListener('click', () => { audio.currentTime = Math.max(0, audio.currentTime - 10); haptic('light'); });
  $('#fwd').addEventListener('click', () => {
    if (isFinite(audio.duration)) audio.currentTime = Math.min(audio.duration - 0.1, audio.currentTime + 10);
    haptic('light');
  });
  audio.addEventListener('pause', pauseUI);
  audio.addEventListener('ended', pauseUI);
  audio.addEventListener('play', () => body.classList.add('playing', 'started'));

  /* ------------------------------------------------------------------ */
  /* Progress bar                                                        */
  /* ------------------------------------------------------------------ */
  const prog = $('#progress');
  const fill = $('#fill');
  const knob = $('#knob');
  let dragging = false;
  let dragRatio = 0;

  const fmt = (s) => {
    if (!isFinite(s) || s < 0) s = 0;
    const m = Math.floor(s / 60);
    const sec = Math.floor(s % 60);
    return m + ':' + String(sec).padStart(2, '0');
  };
  function setBar(ratio) {
    const p = Math.max(0, Math.min(1, ratio)) * 100 + '%';
    fill.style.width = p;
    knob.style.left = p;
  }
  function ratioFromEvent(e) {
    const r = $('#bar').getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
  }
  prog.addEventListener('pointerdown', (e) => {
    if (!isFinite(audio.duration)) return;
    dragging = true;
    prog.classList.add('drag');
    prog.setPointerCapture(e.pointerId);
    dragRatio = ratioFromEvent(e);
    setBar(dragRatio);
  });
  prog.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    dragRatio = ratioFromEvent(e);
    setBar(dragRatio);
    $('#cur').textContent = fmt(dragRatio * audio.duration);
  });
  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    prog.classList.remove('drag');
    audio.currentTime = dragRatio * audio.duration;
    haptic('light');
  };
  prog.addEventListener('pointerup', endDrag);
  prog.addEventListener('pointercancel', endDrag);
  prog.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight') audio.currentTime += 5;
    if (e.key === 'ArrowLeft') audio.currentTime -= 5;
  });
  function updateProgress() {
    if (dragging) return;
    const d = audio.duration;
    setBar(isFinite(d) && d > 0 ? audio.currentTime / d : 0);
    $('#cur').textContent = fmt(audio.currentTime);
    $('#dur').textContent = fmt(d);
  }
  audio.addEventListener('loadedmetadata', updateProgress);

  /* ------------------------------------------------------------------ */
  /* WebGL                                                               */
  /* ------------------------------------------------------------------ */
  const VERT = `
attribute vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`;

  const FRAG = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform vec2 uRes;
uniform vec2 uCenter;
uniform float uScale;
uniform float uTime;
uniform float uWarp;
uniform float uRot;
uniform float uBass;
uniform float uMid;
uniform float uHigh;
uniform float uBeat;
uniform float uWave;
uniform vec3 uC1;
uniform vec3 uC2;
uniform vec3 uC3;
uniform sampler2D uSpec;
uniform float uTrip;
uniform float uDrop;
uniform vec2 uTilt;

#define PI 3.14159265

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * noise(p);
    p = p * 2.03 + vec2(1.7, 9.2);
    a *= 0.5;
  }
  return v;
}
float spec(float t) {
  return texture2D(uSpec, vec2(clamp(t, 0.0, 1.0) * 0.99 + 0.005, 0.5)).r;
}
mat2 rot(float a) {
  float c = cos(a);
  float s = sin(a);
  return mat2(c, -s, s, c);
}

void main() {
  vec2 uv = (gl_FragCoord.xy - uCenter) / uScale;
  // trip: the whole picture breathes like liquid, harder on the bass and on a drop
  uv += uTrip * (0.008 + uBass * 0.028 + uDrop * 0.05)
      * vec2(sin(uv.y * 7.0 + uTime * 1.3), sin(uv.x * 7.0 - uTime * 1.1));
  float r = length(uv);
  vec2 ruv = rot(uRot) * uv;
  float ang = atan(ruv.x, ruv.y);
  float t = abs(ang) / PI; // 0 at top -> 1 at bottom, mirrored left/right

  vec3 col = vec3(0.012, 0.006, 0.03);

  // --- nebula (folded into a slowly turning kaleidoscope in trip mode) ----
  vec2 q = uv;
  if (uTrip > 0.001) {
    float seg = PI / 3.0;
    float ka = mod(atan(uv.y, uv.x) + uTime * 0.04, seg);
    ka = abs(ka - seg * 0.5);
    q = mix(uv, vec2(cos(ka), sin(ka)) * r, uTrip);
  }
  q = (q + uTilt * 0.25) * 1.3;
  float w = fbm(q * 1.2 - vec2(uTime * 0.02, uTime * 0.015));
  float n = fbm(q * 1.8 + vec2(uTime * 0.03, -uTime * 0.02) + w * 1.8);
  vec3 neb = mix(uC3, uC1, smoothstep(0.3, 0.8, n));
  neb = mix(neb, uC2, smoothstep(0.55, 0.95, w) * 0.6);
  col += neb * pow(n, 3.0) * (0.5 + uBass * 1.6) * (1.0 + uTrip * 0.6) * smoothstep(2.0, 0.15, r);

  // --- warp stars ---------------------------------------------------
  float starMask = smoothstep(0.22, 0.55, r);
  vec2 suv = uv + uTilt * 0.12;
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float z = fract(uWarp + fi / 3.0);
    float sc = mix(16.0, 2.0, z);
    vec2 st = suv * sc + fi * 17.31;
    vec2 id = floor(st);
    vec2 f = fract(st) - 0.5;
    float h = hash(id);
    vec2 o = vec2(hash(id + 3.1), hash(id + 7.7)) - 0.5;
    float d = length(f - o * 0.6);
    float fade = smoothstep(0.0, 0.35, z) * smoothstep(1.0, 0.75, z);
    float s = (exp(-d * d * 220.0) + 0.1 * exp(-d * d * 14.0)) * step(0.72, h) * fade;
    col += s * mix(uC2, vec3(1.0), 0.55) * (0.5 + uHigh * 1.8) * starMask;
  }

  // --- spectrum ring ------------------------------------------------
  float R0 = 0.26 + uBass * 0.025;
  float a = (spec(t - 0.012) + spec(t) * 2.0 + spec(t + 0.012)) * 0.25;
  float target = R0 + 0.015 + a * 0.24;
  vec3 ringCol = mix(uC1, uC2, smoothstep(0.0, 1.0, t));
  ringCol = mix(ringCol, uC3, (0.5 + 0.5 * sin(uTime * 0.6 + t * 6.0)) * 0.35);

  // bars
  float NB = 56.0;
  float tq = (floor(t * NB) + 0.5) / NB;
  float ab = spec(tq);
  float barTop = R0 + 0.015 + ab * 0.24;
  float seg = fract(t * NB);
  float barMask = smoothstep(0.1, 0.24, seg) * smoothstep(0.9, 0.76, seg);
  float inBar = smoothstep(R0 + 0.008, R0 + 0.018, r) * smoothstep(barTop + 0.003, barTop - 0.006, r);
  float barGrad = smoothstep(R0, barTop, r);
  col += ringCol * inBar * barMask * (0.4 + ab * 1.2) * (0.45 + barGrad * 1.0);

  // glowing outline with a touch of chromatic split
  vec3 glow;
  for (int k = 0; k < 3; k++) {
    float off = (float(k) - 1.0) * (0.003 + uBass * 0.012);
    float d = abs(r * (1.0 + off) - target);
    float g = 0.0024 / (d + 0.0024);
    float v = g * g * 0.95 + exp(-d * 16.0) * 0.16 * (0.35 + a * 1.4);
    if (k == 0) glow.r = v;
    else if (k == 1) glow.g = v;
    else glow.b = v;
  }
  col += glow * ringCol * 1.7;
  col += vec3(pow(min(glow.g, 1.0), 4.0)) * 0.55;

  // echo ring
  float target2 = R0 + 0.05 + a * 0.38;
  float d2 = abs(r - target2);
  float g2 = 0.0016 / (d2 + 0.0016);
  col += ringCol * g2 * g2 * (0.15 + uMid * 0.9);

  // inner ring around the cover
  float di = abs(r - R0);
  float gi = 0.0018 / (di + 0.0018);
  col += mix(uC3, vec3(1.0), 0.35) * gi * gi * (0.7 + uBeat * 1.6);
  col += uC3 * exp(-di * 28.0) * 0.12 * (0.4 + uBeat);

  // beat shockwave
  if (uWave < 1.0) {
    float wr = R0 + uWave * 1.1;
    float dw = abs(r - wr);
    float k = (1.0 - uWave);
    k *= k;
    col += mix(uC2, uC1, uWave) * (0.003 / (dw + 0.003)) * k * 0.55;
  }
  col += uC1 * uBeat * 0.06 * smoothstep(1.4, 0.0, r);

  // keep the centre dark — the cover sits there
  col *= smoothstep(R0 - 0.035, R0 - 0.008, r) * 0.85 + 0.15;

  // --- grade ----------------------------------------------------------
  col = 1.0 - exp(-col * 1.25);
  vec2 sv = (gl_FragCoord.xy - 0.5 * uRes) / min(uRes.x, uRes.y);
  col *= 1.0 - 0.4 * smoothstep(0.45, 1.5, length(sv));
  gl_FragColor = vec4(col, 1.0);
}`;

  const HUE = `
vec3 hueRot(vec3 c, float a) {
  const mat3 toYIQ = mat3(0.299, 0.596, 0.211, 0.587, -0.274, -0.523, 0.114, -0.322, 0.312);
  const mat3 toRGB = mat3(1.0, 1.0, 1.0, 0.956, -0.272, -1.106, 0.621, -0.647, 1.703);
  vec3 yiq = toYIQ * c;
  float h = atan(yiq.z, yiq.y) + a;
  float ch = length(yiq.yz);
  return toRGB * vec3(yiq.x, ch * cos(h), ch * sin(h));
}`;

  // Pass 2: feedback. The previous frame is zoomed, turned, melted and hue-shifted,
  // then merged with the new scene — infinite rainbow trails / tunnel.
  const PREC = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif`;

  const COMP = `${PREC}
uniform sampler2D uScene;
uniform sampler2D uPrev;
uniform vec2 uRes;
uniform vec2 uCenterN;
uniform float uZoom;
uniform float uTurn;
uniform float uDecay;
uniform float uHueStep;
uniform float uTime;
uniform float uTrip;
${HUE}
void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  float aspect = uRes.x / uRes.y;
  vec2 p = uv - uCenterN;
  p.x *= aspect;
  p += 0.0035 * uTrip * vec2(sin(p.y * 9.0 + uTime * 1.7), cos(p.x * 9.0 - uTime * 1.3));
  float c = cos(uTurn);
  float s = sin(uTurn);
  p = mat2(c, -s, s, c) * p * (1.0 - uZoom);
  p.x /= aspect;
  vec3 prev = texture2D(uPrev, p + uCenterN).rgb;
  prev = clamp(hueRot(prev, uHueStep), 0.0, 1.0);
  prev = max(prev * uDecay - 0.008, 0.0) * uTrip;
  vec3 scene = texture2D(uScene, uv).rgb;
  // trails never outshine what made them (no runaway to white); where a fresh
  // shape crosses an old trail it glows a little extra
  vec3 col = max(scene, prev) + scene * prev * 0.45;
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

  // Pass 3: to the screen — RGB split from the centre, global hue drift, drop flash, grain.
  const POST = `${PREC}
uniform sampler2D uTex;
uniform vec2 uRes;
uniform vec2 uCenterN;
uniform float uChroma;
uniform float uHue;
uniform float uFlash;
uniform float uTime;
uniform vec4 uRip[4]; // touch shockwaves: x, y (0..1), age (s), strength
uniform vec3 uRipCol;
${HUE}
float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  float aspect = uRes.x / uRes.y;
  // shockwaves from touches: a ring that bends the picture and glows
  vec2 disp = vec2(0.0);
  float ring = 0.0;
  for (int i = 0; i < 4; i++) {
    vec4 r = uRip[i];
    if (r.w <= 0.0) continue;
    vec2 q = uv - r.xy;
    q.x *= aspect;
    float dist = length(q);
    float rad = r.z * 0.85;
    float band = exp(-pow((dist - rad) * 16.0, 2.0));
    float fade = r.w * exp(-r.z * 1.8);
    vec2 dir = q / max(dist, 1e-4);
    dir.x /= aspect;
    disp += dir * band * fade * 0.035;
    ring += band * fade;
  }
  uv -= disp;
  vec2 d = uv - uCenterN;
  vec3 col;
  col.r = texture2D(uTex, uv + d * uChroma + disp * 0.6).r;
  col.g = texture2D(uTex, uv).g;
  col.b = texture2D(uTex, uv - d * uChroma - disp * 0.6).b;
  col += ring * 0.55 * uRipCol;
  col = hueRot(col, uHue);
  col += uFlash * (0.55 - 0.35 * length(d)) * vec3(1.0, 0.92, 1.0);
  col += (hash(gl_FragCoord.xy + fract(uTime) * 91.7) - 0.5) * 0.022;
  gl_FragColor = vec4(col, 1.0);
}`;

  let gl = null;
  const P = {}; // programs: scene, comp, post
  const U = {}; // uniform locations per program: U.scene.uTime …
  const T = {}; // render targets: scene, prev, next
  let specTex = null;
  const texData = new Uint8Array(N);

  function initGL() {
    gl = canvas.getContext('webgl', { antialias: false, alpha: false, powerPreference: 'high-performance' })
      || canvas.getContext('experimental-webgl');
    if (!gl) return false;
    const sh = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        console.error(gl.getShaderInfoLog(s));
        return null;
      }
      return s;
    };
    const vs = sh(gl.VERTEX_SHADER, VERT);
    const build = (name, fsrc, uniforms) => {
      const fs = sh(gl.FRAGMENT_SHADER, fsrc);
      if (!vs || !fs) return false;
      const p = gl.createProgram();
      gl.attachShader(p, vs);
      gl.attachShader(p, fs);
      gl.bindAttribLocation(p, 0, 'aPos');
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
        console.error(gl.getProgramInfoLog(p));
        return false;
      }
      P[name] = p;
      U[name] = {};
      uniforms.forEach((n) => { U[name][n] = gl.getUniformLocation(p, n); });
      return true;
    };
    const ok = build('scene', FRAG, ['uRes', 'uCenter', 'uScale', 'uTime', 'uWarp', 'uRot', 'uBass', 'uMid', 'uHigh',
      'uBeat', 'uWave', 'uC1', 'uC2', 'uC3', 'uSpec', 'uTrip', 'uDrop', 'uTilt'])
      && build('comp', COMP, ['uScene', 'uPrev', 'uRes', 'uCenterN', 'uZoom', 'uTurn', 'uDecay', 'uHueStep', 'uTime', 'uTrip'])
      && build('post', POST, ['uTex', 'uRes', 'uCenterN', 'uChroma', 'uHue', 'uFlash', 'uTime', 'uRip', 'uRipCol']);
    if (!ok) { gl = null; return false; }

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    specTex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, specTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, N, 1, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, texData);

    gl.useProgram(P.scene);
    gl.uniform1i(U.scene.uSpec, 0);
    gl.useProgram(P.comp);
    gl.uniform1i(U.comp.uScene, 1);
    gl.uniform1i(U.comp.uPrev, 2);
    gl.useProgram(P.post);
    gl.uniform1i(U.post.uTex, 1);
    return true;
  }

  // Off-screen colour buffers the size of the canvas (recreated on resize).
  function makeTarget(w, h) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { tex, fb };
  }
  function resizeTargets(w, h) {
    if (!gl) return;
    ['scene', 'prev', 'next'].forEach((k) => {
      if (T[k]) { gl.deleteTexture(T[k].tex); gl.deleteFramebuffer(T[k].fb); }
      T[k] = makeTarget(w, h);
    });
  }

  /* ------------------------------------------------------------------ */
  /* Layout: ring sits in the free space between header and panel       */
  /* ------------------------------------------------------------------ */
  let dprMax = Math.min(window.devicePixelRatio || 1, 1.5);
  let dpr = dprMax;
  const L = { cx: 0, cy: 0, S: 1 };

  function layout() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    body.classList.toggle('wide', w > h * 1.25 && w >= 560);
    const top = $('#top').getBoundingClientRect();
    const panel = $('#panel').getBoundingClientRect();
    if (body.classList.contains('wide')) {
      const regionW = Math.max(160, panel.left - 16);
      const regionH = h - top.bottom - 8;
      L.S = Math.min(Math.min(regionW, regionH) / 1.05, 560);
      L.cx = regionW / 2 + 8;
      L.cy = top.bottom + regionH / 2;
    } else {
      const y0 = top.bottom + 4;
      const y1 = panel.top - 4;
      const regionH = Math.max(140, y1 - y0);
      L.S = Math.min(Math.min(w, regionH) / 1.05, 560);
      L.cx = w / 2;
      L.cy = y0 + regionH / 2;
    }
    root.style.setProperty('--cx', L.cx + 'px');
    root.style.setProperty('--cy', L.cy + 'px');
    root.style.setProperty('--cd', (2 * 0.232 * L.S) + 'px');
    const cw = Math.round(w * dpr);
    const ch = Math.round(h * dpr);
    if (cw !== canvas.width || ch !== canvas.height || !T.scene) {
      canvas.width = cw;
      canvas.height = ch;
      resizeTargets(cw, ch);
    }
  }
  window.addEventListener('resize', layout);

  /* ------------------------------------------------------------------ */
  /* Analysis + render loop                                              */
  /* ------------------------------------------------------------------ */
  const spec = new Float32Array(N);
  const S = {
    bass: 0, mid: 0, high: 0, prevBass: 0, fluxAvg: 0.01, beat: 0, wave: 1, warp: 0, rot: 0, lastBeat: 0,
    prevSnare: 0, sfluxAvg: 0.01, lastSnare: 0, punch: 0, kicks: 0, snares: 0,
    trip: prefs.trip ? 1 : 0, drop: 0, flash: 0, eShort: 0, eLong: 0.15, lastDrop: -99, drops: 0,
    liveTime: 0, lastBuzz: 0, orbit: 0, tiltX: 0, tiltY: 0, turnDir: 1, swirl: 0,
  };
  const SNARE_LO = 141; // ~1 kHz
  const SNARE_HI = 193; // ~3.5 kHz
  if (params.has('dev')) window.__viz = { spec, S }; // for tuning in devtools
  const BASS_END = 66; // ~160 Hz
  const MID_END = 170; // ~2 kHz

  function analyse(t, dt) {
    const live = analyser && !audio.paused;
    if (live) analyser.getByteFrequencyData(freq);
    let bass = 0;
    let mid = 0;
    let high = 0;
    let rawBass = 0;
    let rawSnare = 0;
    for (let i = 0; i < N; i++) {
      let v;
      if (live) {
        const lo = binLo[i];
        const hi = binHi[i];
        if (hi <= lo + 1) {
          const b = binPos[i];
          const b0 = Math.floor(b);
          const fr = b - b0;
          v = (freq[b0] * (1 - fr) + freq[Math.min(b0 + 1, freq.length - 1)] * fr) / 255;
        } else {
          let m = 0;
          for (let j = lo; j <= hi; j++) if (freq[j] > m) m = freq[j];
          v = m / 255;
        }
        const x = i / N;
        v *= 0.65 + 1.1 * x; // treble tilt: highs are quieter in real mixes
        v = Math.max(0, (v - 0.08) / 0.92);
        v = Math.min(1, Math.pow(v, 1.45) * 1.2);
        if (i < BASS_END) rawBass += v;
        else if (i >= SNARE_LO && i < SNARE_HI) rawSnare += v;
      } else {
        const x = i / N;
        v = (0.05 + 0.05 * (0.5 + 0.5 * Math.sin(t * 1.4 + i * 0.11)) + 0.03 * Math.sin(t * 0.7 - i * 0.05)) * (1 - x * 0.4);
      }
      const k = v > spec[i] ? 0.6 : 0.14;
      spec[i] += (v - spec[i]) * Math.min(1, k * dt * 60);
      texData[i] = Math.round(Math.max(0, Math.min(1, spec[i])) * 255);
      if (i < BASS_END) bass += spec[i];
      else if (i < MID_END) mid += spec[i];
      else high += spec[i];
    }
    bass /= BASS_END;
    mid /= MID_END - BASS_END;
    high /= N - MID_END;
    const e = Math.min(1, dt * 60);
    S.bass += (bass - S.bass) * 0.35 * e;
    S.mid += (mid - S.mid) * 0.25 * e;
    S.high += (high - S.high) * 0.25 * e;
    // onset detection: a sudden rise of the low band (spectral flux), not just loudness
    rawBass /= BASS_END;
    const flux = live ? Math.max(0, rawBass - S.prevBass) : 0;
    S.prevBass = rawBass;
    S.fluxAvg += (flux - S.fluxAvg) * 0.05 * e;

    if (live && flux > S.fluxAvg * 2.4 + 0.012 && rawBass > 0.1 && t - S.lastBeat > 0.22) {
      S.lastBeat = t;
      S.beat = 1;
      S.wave = 0;
      S.punch = 1; // kick → full punch of the cover
      S.kicks++;
      // feel the kick in your hand (Telegram on phones)
      if (prefs.vibe && t - S.lastBuzz > 0.16) {
        S.lastBuzz = t;
        haptic(S.bass > 0.42 ? 'heavy' : 'medium');
      }
    }

    // snare / clap: sharp rise in the ~1–3.5 kHz band → a smaller punch
    rawSnare /= SNARE_HI - SNARE_LO;
    const sflux = live ? Math.max(0, rawSnare - S.prevSnare) : 0;
    S.prevSnare = rawSnare;
    S.sfluxAvg += (sflux - S.sfluxAvg) * 0.05 * e;
    if (live && sflux > S.sfluxAvg * 3 + 0.015 && rawSnare > 0.12 && t - S.lastSnare > 0.2 && t - S.lastBeat > 0.09) {
      S.lastSnare = t;
      S.punch = Math.max(S.punch, 0.6);
      S.snares++;
    }
    S.punch *= Math.exp(-dt * 7);
    S.beat *= Math.pow(0.02, dt * 2.2);
    S.wave = Math.min(1, S.wave + dt / 1.15);
    const energy = S.bass * 0.6 + S.mid * 0.3 + S.high * 0.3;

    // DROP: the track suddenly explodes after a calmer part
    if (live) S.liveTime += dt;
    S.eShort += (energy - S.eShort) * 0.2 * e;
    S.eLong += (energy - S.eLong) * 0.008 * e;
    if (live && S.liveTime > 2 && S.eShort > S.eLong * 1.6 + 0.04 && S.eShort > 0.22 && t - S.lastDrop > 8) {
      S.lastDrop = t;
      S.drop = 1;
      S.flash = 1;
      S.drops++;
      S.turnDir *= -1; // the tunnel changes its spin
      try { prefs.vibe && tg && tg.HapticFeedback && tg.HapticFeedback.notificationOccurred('success'); } catch (err) {}
    }
    S.drop *= Math.exp(-dt * 0.9);
    S.flash *= Math.exp(-dt * 5);

    S.trip += ((prefs.trip ? 1 : 0) - S.trip) * Math.min(1, dt * 2.5);
    S.warp += dt * (0.035 + energy * 0.45 + Math.abs(S.swirl) * 0.8) * (1 + S.trip * 0.8 + S.drop * 2);
    S.rot += dt * (0.02 + S.mid * 0.12 + S.swirl);
    S.swirl *= Math.exp(-dt * 1.6);
  }

  /* ------------------------------------------------------------------ */
  /* Touch: tap → shockwave, swipe → spin the tunnel, 2 fingers → flash  */
  /* ------------------------------------------------------------------ */
  const ripples = Array.from({ length: 4 }, () => ({ x: 0, y: 0, age: 0, s: 0 }));
  const ripData = new Float32Array(16);
  let ripNext = 0;
  function ripple(clientX, clientY, strength = 1) {
    const r = ripples[ripNext++ % 4];
    r.x = clientX / window.innerWidth;
    r.y = 1 - clientY / window.innerHeight;
    r.age = 0;
    r.s = strength;
  }
  const touches = new Map();
  canvas.addEventListener('pointerdown', (e) => {
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY, t: performance.now(), moved: 0 });
    if (touches.size >= 2) {
      S.flash = 1;
      S.punch = 1;
      haptic('heavy');
      return;
    }
    ripple(e.clientX, e.clientY, 1);
    S.punch = Math.max(S.punch, 0.7);
    haptic('light');
  });
  canvas.addEventListener('pointermove', (e) => {
    const p = touches.get(e.pointerId);
    if (!p) return;
    const now = performance.now();
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    // swirl around the ring centre: tangential motion turns it
    const rx = e.clientX - L.cx;
    const ry = e.clientY - L.cy;
    const cross = (rx * dy - ry * dx) / Math.max(60, Math.hypot(rx, ry));
    const vel = cross / Math.max(8, now - p.t);
    S.swirl = Math.max(-4, Math.min(4, S.swirl + vel * 0.9));
    p.moved += Math.hypot(dx, dy);
    if (p.moved > 140) { ripple(e.clientX, e.clientY, 0.45); p.moved = 0; }
    p.x = e.clientX;
    p.y = e.clientY;
    p.t = now;
  });
  const endTouch = (e) => touches.delete(e.pointerId);
  canvas.addEventListener('pointerup', endTouch);
  canvas.addEventListener('pointercancel', endTouch);
  canvas.addEventListener('pointerleave', endTouch);

  /* Tilt the phone → the tunnel and the nebula lean with it. */
  let tiltSource = '';
  let tiltBaseBeta = null;
  const winTilt = { x: 0, y: 0, ok: false };
  function startTilt() {
    if (tiltSource) return;
    try {
      if (tg && tg.DeviceOrientation && tg.isVersionAtLeast && tg.isVersionAtLeast('8.0')
        && ['ios', 'android', 'android_x'].includes(tg.platform)) {
        tg.DeviceOrientation.start({ refresh_rate: 50 });
        tiltSource = 'tg';
        return;
      }
    } catch (e) {}
    window.addEventListener('deviceorientation', (ev) => {
      if (ev.gamma == null) return;
      winTilt.x = ev.gamma / 35;
      winTilt.ok = true;
      if (tiltBaseBeta === null) tiltBaseBeta = ev.beta;
      winTilt.y = (ev.beta - tiltBaseBeta) / 35;
    });
    tiltSource = 'win';
  }
  function updateTilt(dt) {
    let x = 0;
    let y = 0;
    if (tiltSource === 'tg' && tg.DeviceOrientation.isStarted) {
      const o = tg.DeviceOrientation;
      if (o.beta != null && tiltBaseBeta === null) tiltBaseBeta = o.beta;
      x = (o.gamma || 0) / 0.6;
      y = ((o.beta || 0) - (tiltBaseBeta || 0)) / 0.6;
    } else if (winTilt.ok) {
      x = winTilt.x;
      y = winTilt.y;
    }
    x = Math.max(-1, Math.min(1, x));
    y = Math.max(-1, Math.min(1, y));
    const k = Math.min(1, dt * 4);
    S.tiltX += (x - S.tiltX) * k;
    S.tiltY += (y - S.tiltY) * k;
  }

  let last = performance.now();
  let frameAvg = 16;
  let slowFrames = 0;
  const t0 = performance.now();

  function frame(now) {
    requestAnimationFrame(frame);
    if (document.hidden) { last = now; return; }
    render(now);
  }

  function render(now) {
    const rawMs = now - last;
    const dt = Math.min(0.05, rawMs / 1000);
    last = now;
    const t = (now - t0) / 1000;

    analyse(t, dt);
    if (!audio.paused || dragging) updateProgress();
    root.style.setProperty('--bass', S.bass.toFixed(3));
    root.style.setProperty('--punch', S.punch.toFixed(3));

    root.style.setProperty('--trip', S.trip.toFixed(3));
    update8D(dt);
    if (S.trip > 0.01) updateTilt(dt);

    if (!gl || !T.scene) return;
    const W = canvas.width;
    const H = canvas.height;
    const tilt = [S.tiltX * S.trip, -S.tiltY * S.trip];
    const centerN = [L.cx / window.innerWidth + tilt[0] * 0.03, 1 - L.cy / window.innerHeight + tilt[1] * 0.03];
    gl.viewport(0, 0, W, H);

    // 1) scene → texture
    gl.bindFramebuffer(gl.FRAMEBUFFER, T.scene.fb);
    gl.useProgram(P.scene);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, specTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, N, 1, gl.LUMINANCE, gl.UNSIGNED_BYTE, texData);
    const u = U.scene;
    gl.uniform2f(u.uRes, W, H);
    gl.uniform2f(u.uCenter, L.cx * dpr, H - L.cy * dpr);
    gl.uniform1f(u.uScale, L.S * dpr);
    gl.uniform1f(u.uTime, t);
    gl.uniform1f(u.uWarp, S.warp);
    gl.uniform1f(u.uRot, S.rot);
    gl.uniform1f(u.uBass, S.bass);
    gl.uniform1f(u.uMid, S.mid);
    gl.uniform1f(u.uHigh, S.high);
    gl.uniform1f(u.uBeat, S.beat);
    gl.uniform1f(u.uWave, S.wave);
    gl.uniform3fv(u.uC1, colors[0]);
    gl.uniform3fv(u.uC2, colors[1]);
    gl.uniform3fv(u.uC3, colors[2]);
    gl.uniform1f(u.uTrip, S.trip);
    gl.uniform1f(u.uDrop, S.drop);
    gl.uniform2f(u.uTilt, tilt[0], tilt[1]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // 2) feedback: previous frame zoomed/turned/hue-shifted + scene → next
    gl.bindFramebuffer(gl.FRAMEBUFFER, T.next.fb);
    gl.useProgram(P.comp);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, T.scene.tex);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, T.prev.tex);
    const c = U.comp;
    gl.uniform2f(c.uRes, W, H);
    gl.uniform2f(c.uCenterN, centerN[0], centerN[1]);
    gl.uniform1f(c.uZoom, 0.006 + S.bass * 0.018 + S.drop * 0.04);
    gl.uniform1f(c.uTurn, (0.0025 + S.mid * 0.005 + S.drop * 0.01) * S.turnDir);
    gl.uniform1f(c.uDecay, 0.9 + S.drop * 0.045);
    gl.uniform1f(c.uHueStep, 0.012 + S.punch * 0.05);
    gl.uniform1f(c.uTime, t);
    gl.uniform1f(c.uTrip, S.trip);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // 3) to the screen: RGB split, hue drift, drop flash, grain
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.useProgram(P.post);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, T.next.tex);
    const p = U.post;
    gl.uniform2f(p.uRes, W, H);
    gl.uniform2f(p.uCenterN, centerN[0], centerN[1]);
    gl.uniform1f(p.uChroma, 0.002 + S.trip * (S.punch * 0.014 + S.drop * 0.03));
    gl.uniform1f(p.uHue, S.trip * 0.6 * Math.sin(t * 0.11 + S.kicks * 0.17));
    gl.uniform1f(p.uFlash, S.flash * (0.4 + 0.6 * S.trip));
    gl.uniform1f(p.uTime, t);
    for (let i = 0; i < 4; i++) {
      const r = ripples[i];
      if (r.s > 0) { r.age += dt; if (r.age > 2.2) r.s = 0; }
      ripData[i * 4] = r.x;
      ripData[i * 4 + 1] = r.y;
      ripData[i * 4 + 2] = r.age;
      ripData[i * 4 + 3] = r.s;
    }
    gl.uniform4fv(p.uRip, ripData);
    gl.uniform3fv(p.uRipCol, colors[1]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (snapCb) { const cb = snapCb; snapCb = null; try { cb(); } catch (e) {} }

    const tmp = T.prev;
    T.prev = T.next;
    T.next = tmp;

    // adaptive resolution for weak phones (ignore throttled / background frames)
    if (rawMs > 70) return;
    frameAvg += (rawMs - frameAvg) * 0.05;
    if (frameAvg > 28 && dpr > 0.75) {
      if (++slowFrames > 120) {
        dpr = Math.max(0.75, dpr - 0.25);
        slowFrames = 0;
        frameAvg = 16;
        layout();
      }
    } else {
      slowFrames = 0;
    }
  }

  /* ------------------------------------------------------------------ */
  /* Demo track: synthesised in the browser (?demo)                      */
  /* ------------------------------------------------------------------ */
  async function makeDemoTrack() {
    const sr = 44100;
    const bpm = 124;
    const beat = 60 / bpm;
    const bars = 8;
    const dur = bars * 4 * beat;
    const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const ctx = new OAC(2, Math.ceil(sr * dur), sr);
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    const master = ctx.createGain();
    master.gain.value = 0.9;
    master.connect(comp);
    comp.connect(ctx.destination);

    const noise = ctx.createBuffer(1, sr, sr);
    const nd = noise.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;

    const roots = [55, 43.65, 65.41, 49.0];
    const chords = [[220, 261.63, 329.63], [174.61, 220, 261.63], [261.63, 329.63, 392], [196, 246.94, 293.66]];

    const kick = (t) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.setValueAtTime(170, t);
      o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
      g.gain.setValueAtTime(1, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.45);
      o.connect(g).connect(master);
      o.start(t);
      o.stop(t + 0.5);
    };
    const noiseHit = (t, type, f, q, vol, len) => {
      const s = ctx.createBufferSource();
      s.buffer = noise;
      const fl = ctx.createBiquadFilter();
      fl.type = type;
      fl.frequency.value = f;
      fl.Q.value = q;
      const g = ctx.createGain();
      g.gain.setValueAtTime(vol, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + len);
      s.connect(fl).connect(g).connect(master);
      s.start(t, Math.random() * 0.5);
      s.stop(t + len + 0.02);
    };
    const bassNote = (t, f, len) => {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      const fl = ctx.createBiquadFilter();
      fl.type = 'lowpass';
      fl.Q.value = 6;
      fl.frequency.setValueAtTime(900, t);
      fl.frequency.exponentialRampToValueAtTime(180, t + len);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.42, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, t + len);
      o.connect(fl).connect(g).connect(master);
      o.start(t);
      o.stop(t + len + 0.05);
    };
    const pluck = (t, f) => {
      const o = ctx.createOscillator();
      o.type = 'square';
      o.frequency.value = f;
      const fl = ctx.createBiquadFilter();
      fl.type = 'lowpass';
      fl.frequency.setValueAtTime(4200, t);
      fl.frequency.exponentialRampToValueAtTime(600, t + 0.18);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.06, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
      o.connect(fl).connect(g).connect(master);
      o.start(t);
      o.stop(t + 0.22);
    };
    const pad = (t, len, notes) => {
      const g = ctx.createGain();
      const fl = ctx.createBiquadFilter();
      fl.type = 'lowpass';
      fl.frequency.value = 1400;
      g.connect(master);
      fl.connect(g);
      // sidechain-style pumping on every beat
      for (let q = 0; q < 4 * 2; q++) {
        const tb = t + q * beat;
        if (tb >= t + len) break;
        g.gain.setValueAtTime(0.01, tb);
        g.gain.linearRampToValueAtTime(0.09, tb + beat * 0.55);
      }
      notes.forEach((f) => {
        [-7, 7].forEach((cents) => {
          const o = ctx.createOscillator();
          o.type = 'sawtooth';
          o.frequency.value = f;
          o.detune.value = cents;
          o.connect(fl);
          o.start(t);
          o.stop(t + len);
        });
      });
    };

    for (let b = 0; b < bars; b++) {
      const ci = Math.floor(b / 2) % 4;
      pad(b * 4 * beat, 4 * beat, chords[ci]);
      for (let q = 0; q < 4; q++) {
        const tq = (b * 4 + q) * beat;
        kick(tq);
        if (q % 2 === 1) noiseHit(tq, 'bandpass', 1600, 0.8, 0.55, 0.18);
        noiseHit(tq + beat / 2, 'highpass', 8000, 0.7, 0.28, 0.06);
        noiseHit(tq + beat * 0.75, 'highpass', 9000, 0.7, 0.12, 0.04);
        bassNote(tq + beat / 2, roots[ci], beat * 0.45);
        if (b >= 2) {
          for (let s = 0; s < 4; s++) {
            const tone = chords[ci][(q * 4 + s) % 3] * (s % 2 ? 2 : 4);
            pluck(tq + s * beat / 4, tone);
          }
        }
      }
    }

    const buf = await ctx.startRendering();
    return encodeWav(buf);
  }

  function encodeWav(buf) {
    const ch = buf.numberOfChannels;
    const len = buf.length;
    const out = new DataView(new ArrayBuffer(44 + len * ch * 2));
    const str = (o, s) => { for (let i = 0; i < s.length; i++) out.setUint8(o + i, s.charCodeAt(i)); };
    str(0, 'RIFF');
    out.setUint32(4, 36 + len * ch * 2, true);
    str(8, 'WAVE');
    str(12, 'fmt ');
    out.setUint32(16, 16, true);
    out.setUint16(20, 1, true);
    out.setUint16(22, ch, true);
    out.setUint32(24, buf.sampleRate, true);
    out.setUint32(28, buf.sampleRate * ch * 2, true);
    out.setUint16(32, ch * 2, true);
    out.setUint16(34, 16, true);
    str(36, 'data');
    out.setUint32(40, len * ch * 2, true);
    const data = [];
    for (let c = 0; c < ch; c++) data.push(buf.getChannelData(c));
    let o = 44;
    for (let i = 0; i < len; i++) {
      for (let c = 0; c < ch; c++) {
        const s = Math.max(-1, Math.min(1, data[c][i]));
        out.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
        o += 2;
      }
    }
    return new Blob([out], { type: 'audio/wav' });
  }

  /* ------------------------------------------------------------------ */
  /* Boot                                                                */
  /* ------------------------------------------------------------------ */
  /* ------------------------------------------------------------------ */
  /* Mode switches                                                       */
  /* ------------------------------------------------------------------ */
  let toastTimer = 0;
  function toast(text) {
    const el = $('#toast');
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
  }
  function renderModes() {
    document.querySelectorAll('.mode').forEach((b) => {
      b.classList.toggle('on', !!prefs[b.dataset.mode]);
      b.setAttribute('aria-pressed', prefs[b.dataset.mode] ? 'true' : 'false');
    });
    body.classList.toggle('trip', !!prefs.trip);
  }
  function initModes() {
    const mobile = tg && ['ios', 'android', 'android_x'].includes(tg.platform);
    $('[data-mode="vibe"]').hidden = !mobile; // vibration exists only in Telegram on phones
    $('#modes').addEventListener('click', (e) => {
      const b = e.target.closest('.mode');
      if (!b) return;
      const m = b.dataset.mode;
      prefs[m] = !prefs[m];
      savePrefs();
      renderModes();
      haptic('light');
      if (m === 'trip') {
        toast(prefs.trip ? '✦ TRIP включён' : 'Обычный режим');
        if (prefs.trip) startTilt();
      }
      if (m === 'd8') {
        set8D(prefs.d8);
        toast(prefs.d8 ? '🎧 Надень наушники — звук кружит вокруг головы' : '8D выключен');
      }
      if (m === 'vibe') toast(prefs.vibe ? '📳 Вибрация в такт' : 'Вибрация выключена');
    });
    renderModes();
    if (prefs.trip) startTilt();
  }

  async function boot() {
    initGL();
    layout();
    if (window.ResizeObserver) new ResizeObserver(layout).observe($('#panel'));
    requestAnimationFrame(frame);
    tg = await waitTelegram();
    initTelegram();
    initModes();
    layout();
    loadTrack();
  }

  boot();
})();
