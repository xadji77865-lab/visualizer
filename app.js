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
      play();
      return true;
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
    img.onload = () => cover.classList.add('has-img');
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

    const wanted = !admin && TRACK_ID.test(startParam) ? startParam : list.default;
    let t = await findTrack(wanted, list);
    if (!t && wanted !== list.default) t = await findTrack(list.default, list);
    if (!t) { fail('Трек не найден'); return; }
    applyTrack(t);
    if (!admin) autoplay();
  }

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
    s.src = 'admin.js?v=1';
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
    analyser.connect(actx.destination);
    freq = new Uint8Array(analyser.frequencyBinCount);
    buildBins(actx.sampleRate, analyser.frequencyBinCount);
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
  float r = length(uv);
  vec2 ruv = rot(uRot) * uv;
  float ang = atan(ruv.x, ruv.y);
  float t = abs(ang) / PI; // 0 at top -> 1 at bottom, mirrored left/right

  vec3 col = vec3(0.012, 0.006, 0.03);

  // --- nebula -------------------------------------------------------
  vec2 q = uv * 1.3;
  float w = fbm(q * 1.2 - vec2(uTime * 0.02, uTime * 0.015));
  float n = fbm(q * 1.8 + vec2(uTime * 0.03, -uTime * 0.02) + w * 1.8);
  vec3 neb = mix(uC3, uC1, smoothstep(0.3, 0.8, n));
  neb = mix(neb, uC2, smoothstep(0.55, 0.95, w) * 0.6);
  col += neb * pow(n, 3.0) * (0.5 + uBass * 1.6) * smoothstep(2.0, 0.15, r);

  // --- warp stars ---------------------------------------------------
  float starMask = smoothstep(0.22, 0.55, r);
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float z = fract(uWarp + fi / 3.0);
    float sc = mix(16.0, 2.0, z);
    vec2 st = uv * sc + fi * 17.31;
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
  col += (hash(gl_FragCoord.xy + fract(uTime) * 91.7) - 0.5) * 0.022;
  gl_FragColor = vec4(col, 1.0);
}`;

  let gl = null;
  let prog3d = null;
  let U = {};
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
    const fs = sh(gl.FRAGMENT_SHADER, FRAG);
    if (!vs || !fs) { gl = null; return false; }
    prog3d = gl.createProgram();
    gl.attachShader(prog3d, vs);
    gl.attachShader(prog3d, fs);
    gl.linkProgram(prog3d);
    if (!gl.getProgramParameter(prog3d, gl.LINK_STATUS)) {
      console.error(gl.getProgramInfoLog(prog3d));
      gl = null;
      return false;
    }
    gl.useProgram(prog3d);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog3d, 'aPos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    ['uRes', 'uCenter', 'uScale', 'uTime', 'uWarp', 'uRot', 'uBass', 'uMid', 'uHigh', 'uBeat', 'uWave',
      'uC1', 'uC2', 'uC3', 'uSpec'].forEach((n) => { U[n] = gl.getUniformLocation(prog3d, n); });

    specTex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, specTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, N, 1, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, texData);
    gl.uniform1i(U.uSpec, 0);
    return true;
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
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    if (gl) gl.viewport(0, 0, canvas.width, canvas.height);
  }
  window.addEventListener('resize', layout);

  /* ------------------------------------------------------------------ */
  /* Analysis + render loop                                              */
  /* ------------------------------------------------------------------ */
  const spec = new Float32Array(N);
  const S = {
    bass: 0, mid: 0, high: 0, prevBass: 0, fluxAvg: 0.01, beat: 0, wave: 1, warp: 0, rot: 0, lastBeat: 0,
    prevSnare: 0, sfluxAvg: 0.01, lastSnare: 0, punch: 0, kicks: 0, snares: 0,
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
    S.warp += dt * (0.035 + energy * 0.45);
    S.rot += dt * (0.02 + S.mid * 0.12);
  }

  let last = performance.now();
  let frameAvg = 16;
  let slowFrames = 0;
  const t0 = performance.now();

  function frame(now) {
    requestAnimationFrame(frame);
    if (document.hidden) { last = now; return; }
    const rawMs = now - last;
    const dt = Math.min(0.05, rawMs / 1000);
    last = now;
    const t = (now - t0) / 1000;

    analyse(t, dt);
    if (!audio.paused || dragging) updateProgress();
    root.style.setProperty('--bass', S.bass.toFixed(3));
    root.style.setProperty('--punch', S.punch.toFixed(3));

    if (!gl) return;
    gl.bindTexture(gl.TEXTURE_2D, specTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, N, 1, gl.LUMINANCE, gl.UNSIGNED_BYTE, texData);
    gl.uniform2f(U.uRes, canvas.width, canvas.height);
    gl.uniform2f(U.uCenter, L.cx * dpr, canvas.height - L.cy * dpr);
    gl.uniform1f(U.uScale, L.S * dpr);
    gl.uniform1f(U.uTime, t);
    gl.uniform1f(U.uWarp, S.warp);
    gl.uniform1f(U.uRot, S.rot);
    gl.uniform1f(U.uBass, S.bass);
    gl.uniform1f(U.uMid, S.mid);
    gl.uniform1f(U.uHigh, S.high);
    gl.uniform1f(U.uBeat, S.beat);
    gl.uniform1f(U.uWave, S.wave);
    gl.uniform3fv(U.uC1, colors[0]);
    gl.uniform3fv(U.uC2, colors[1]);
    gl.uniform3fv(U.uC3, colors[2]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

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
  async function boot() {
    initGL();
    layout();
    if (window.ResizeObserver) new ResizeObserver(layout).observe($('#panel'));
    requestAnimationFrame(frame);
    tg = await waitTelegram();
    initTelegram();
    layout();
    loadTrack();
  }

  boot();
})();
