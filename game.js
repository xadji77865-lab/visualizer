/* «Лови бит» — a rhythm game on top of the visualizer.
 * The track is analysed once in the browser (kicks + snares → a beat map),
 * targets appear on an orbit around the cover and must be tapped on the beat.
 * Loaded on demand by app.js; talks to the player through window.VIZ.
 */
(() => {
  'use strict';
  const VIZ = window.VIZ;
  const audio = VIZ.audio;
  const body = document.body;

  const APPROACH = 1.0; // seconds a target is visible before its beat
  const PERFECT = 0.075;
  const GOOD = 0.16;
  const MIN_GAP = 0.32; // seconds between notes — keeps it playable on a phone
  const maps = {}; // audio src → beat times

  /* ------------------------------------------------------------ beat map */
  async function beatMap(src) {
    if (maps[src]) return maps[src];
    const data = await (await fetch(src)).arrayBuffer();
    const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const SR = 22050;
    const decoded = await new Promise((resolve, reject) => {
      const c = new OAC(1, SR, SR);
      const p = c.decodeAudioData(data, resolve, reject);
      if (p && p.then) p.then(resolve, reject);
    });
    // two bands in one pass: lows (kick) and mids (snare/clap)
    const off = new OAC(2, decoded.length, decoded.sampleRate);
    const s = off.createBufferSource();
    s.buffer = decoded;
    const lp = off.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 150;
    const bp = off.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1800;
    bp.Q.value = 0.8;
    const merge = off.createChannelMerger(2);
    s.connect(lp).connect(merge, 0, 0);
    s.connect(bp).connect(merge, 0, 1);
    merge.connect(off.destination);
    s.start();
    const out = await off.startRendering();
    const sr = out.sampleRate;
    const kicks = onsets(out.getChannelData(0), sr, 1);
    const snares = onsets(out.getChannelData(1), sr, 0.8);

    // merge, strongest first, then keep notes at least MIN_GAP apart
    const all = kicks.concat(snares).sort((a, b) => b.s - a.s);
    const picked = [];
    for (const o of all) {
      if (o.t < 0.9 || o.t > decoded.duration - 0.4) continue;
      if (picked.some((p) => Math.abs(p.t - o.t) < MIN_GAP)) continue;
      picked.push(o);
    }
    const times = picked.map((p) => p.t).sort((a, b) => a - b);
    maps[src] = times;
    return times;
  }

  function onsets(x, sr, weight) {
    const hop = 256;
    const n = Math.floor(x.length / hop);
    const rms = new Float32Array(n);
    let maxR = 0;
    for (let i = 0; i < n; i++) {
      let sum = 0;
      for (let j = i * hop, e = j + hop; j < e; j++) sum += x[j] * x[j];
      rms[i] = Math.sqrt(sum / hop);
      if (rms[i] > maxR) maxR = rms[i];
    }
    const f = new Float32Array(n);
    for (let i = 2; i < n; i++) f[i] = Math.max(0, rms[i] - Math.max(rms[i - 1], rms[i - 2] * 0.9));
    const win = Math.round((0.6 * sr) / hop);
    const res = [];
    let acc = 0;
    let cnt = 0;
    let globalMean = 0;
    for (let i = 0; i < n; i++) globalMean += f[i];
    globalMean /= n || 1;
    for (let i = 0; i < Math.min(n, win); i++) { acc += f[i]; cnt++; }
    for (let i = 0; i < n; i++) {
      const add = i + win;
      const rem = i - win - 1;
      if (add < n) { acc += f[add]; cnt++; }
      if (rem >= 0) { acc -= f[rem]; cnt--; }
      const local = acc / cnt;
      if (f[i] <= local * 1.7 + globalMean * 0.6) continue;
      if (rms[i] < maxR * 0.12) continue;
      let peak = true;
      for (let k = Math.max(0, i - 4); k <= Math.min(n - 1, i + 4); k++) if (f[k] > f[i]) { peak = false; break; }
      if (peak) res.push({ t: (i * hop) / sr, s: (f[i] / (maxR || 1)) * weight });
    }
    return res;
  }

  /* ------------------------------------------------------------ layer */
  const layer = document.createElement('div');
  layer.id = 'game-layer';
  layer.hidden = true;
  layer.innerHTML = `
    <canvas></canvas>
    <div class="g-hud">
      <div><div class="g-score">0</div><div class="g-acc"></div></div>
      <button class="g-x" type="button" aria-label="Выйти из игры">✕</button>
    </div>
    <div class="g-combo"></div>
    <div class="g-center"></div>`;
  document.body.appendChild(layer);
  const cv = layer.querySelector('canvas');
  const ctx = cv.getContext('2d');
  const $ = (s) => layer.querySelector(s);

  let notes = [];
  let st = null; // game state
  let raf = 0;
  let target = null; // challenge score to beat
  let c1 = '#ff2bd6';
  let c2 = '#22e1ff';
  const fx = []; // particles + floating labels

  function sizeCanvas() {
    const d = Math.min(window.devicePixelRatio || 1, 2);
    cv.width = Math.round(innerWidth * d);
    cv.height = Math.round(innerHeight * d);
    ctx.setTransform(d, 0, 0, d, 0, 0);
  }
  window.addEventListener('resize', () => { if (!layer.hidden) sizeCanvas(); });

  function geometry() {
    const L = VIZ.layout;
    const coverR = 0.232 * L.S;
    const R = Math.min(coverR * 1.62, innerWidth / 2 - 42);
    const r = Math.max(26, Math.min(40, L.S * 0.07));
    return { cx: L.cx, cy: L.cy, R, r, hit: Math.max(58, r * 2.1) };
  }
  function place(i, prevAngle, gap) {
    // walk around the orbit; a long pause jumps to the other side, direction flips every 8
    const dir = Math.floor(i / 8) % 2 ? -1 : 1;
    if (gap > 1.2) return prevAngle + Math.PI * 0.85;
    return prevAngle + dir * (0.55 + Math.min(gap, 0.8) * 0.6);
  }

  /* ------------------------------------------------------------ clock */
  // audio.currentTime moves in coarse steps on some phones: interpolate between them.
  let clkBase = 0;
  let clkPerf = 0;
  let clkLast = -1;
  function songTime() {
    const now = performance.now();
    const ct = audio.currentTime;
    if (ct !== clkLast || audio.paused) { clkLast = ct; clkBase = ct; clkPerf = now; }
    const t = audio.paused ? ct : Math.min(clkBase + (now - clkPerf) / 1000, ct + 0.25);
    return t - VIZ.latency();
  }

  /* ------------------------------------------------------------ flow */
  async function start(challenge) {
    const cur = VIZ.current;
    if (!cur) return;
    target = typeof challenge === 'number' ? challenge : target;
    stop(false);
    const cs = getComputedStyle(document.documentElement);
    c1 = cs.getPropertyValue('--c1').trim() || c1;
    c2 = cs.getPropertyValue('--c2').trim() || c2;
    layer.hidden = false;
    body.classList.add('game');
    sizeCanvas();
    $('.g-score').textContent = '0';
    $('.g-acc').textContent = '';
    $('.g-combo').textContent = '';
    center('<div class="g-tip">🎧 Готовлю карту битов…</div>');
    audio.pause();
    let times;
    try {
      times = await beatMap(audio.currentSrc || audio.src);
    } catch (e) {
      VIZ.toast('Не получилось разобрать трек');
      return exit();
    }
    if (layer.hidden) return; // closed while loading
    if (times.length < 8) { VIZ.toast('В этом треке не нашёл битов'); return exit(); }

    let a = -Math.PI / 2;
    notes = times.map((t, i) => {
      a = i ? place(i, a, t - times[i - 1]) : a;
      return { t, a, done: false, res: '' };
    });
    st = { score: 0, combo: 0, maxCombo: 0, p: 0, g: 0, m: 0, judged: 0, total: notes.length, running: false, loopWas: audio.loop };
    audio.loop = false;

    for (const n of ['3', '2', '1']) {
      center(`<div class="g-count">${n}</div><div class="g-tip">Тапай по кругам в такт, когда кольцо сжимается</div>`);
      VIZ.haptic('light');
      await wait(700);
      if (layer.hidden) return;
    }
    center('');
    audio.currentTime = 0;
    clkLast = -1;
    st.running = true;
    VIZ.play();
    VIZ.haptic('heavy');
    raf = requestAnimationFrame(loop);
  }
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  function center(html) { $('.g-center').innerHTML = html; }

  function stop(resetAudioLoop = true) {
    cancelAnimationFrame(raf);
    raf = 0;
    if (st && resetAudioLoop) audio.loop = st.loopWas;
    if (st) st.running = false;
    fx.length = 0;
  }
  function exit() {
    stop();
    layer.hidden = true;
    body.classList.remove('game');
    center('');
  }
  $('.g-x').addEventListener('click', exit);

  audio.addEventListener('ended', () => { if (st && st.running) finish(); });

  /* ------------------------------------------------------------ input */
  layer.addEventListener('pointerdown', (e) => {
    if (!st || !st.running) return;
    if (e.target.closest('button')) return;
    if (audio.paused) { VIZ.play(); center(''); return; }
    const t = songTime();
    const g = geometry();
    let best = null;
    let bestDt = 1;
    for (const n of notes) {
      if (n.done) continue;
      const dt = Math.abs(t - n.t);
      if (n.t - t > GOOD + 0.05) break;
      if (dt > GOOD + 0.02) continue;
      const x = g.cx + Math.cos(n.a) * g.R;
      const y = g.cy + Math.sin(n.a) * g.R;
      if (Math.hypot(e.clientX - x, e.clientY - y) > g.hit) continue;
      if (dt < bestDt) { best = n; bestDt = dt; }
    }
    if (!best) {
      VIZ.ripple(e.clientX, e.clientY, 0.25);
      return;
    }
    judge(best, bestDt <= PERFECT ? 'perfect' : 'good');
  });

  function judge(n, res) {
    n.done = true;
    n.res = res;
    st.judged++;
    const g = geometry();
    const x = g.cx + Math.cos(n.a) * g.R;
    const y = g.cy + Math.sin(n.a) * g.R;
    if (res === 'miss') {
      st.m++;
      st.combo = 0;
      label(x, y, 'мимо', 'rgba(255,255,255,.55)', 14);
    } else {
      const perfect = res === 'perfect';
      st[perfect ? 'p' : 'g']++;
      st.combo++;
      st.maxCombo = Math.max(st.maxCombo, st.combo);
      const mult = 1 + Math.min(4, Math.floor(st.combo / 10)) * 0.5;
      st.score += Math.round((perfect ? 300 : 100) * mult);
      label(x, y - 6, perfect ? 'PERFECT' : 'GOOD', perfect ? '#fff' : c2, perfect ? 18 : 15);
      burst(x, y, perfect ? 22 : 12);
      VIZ.ripple(x, y, perfect ? 1 : 0.6);
      VIZ.punch(perfect ? 1 : 0.6);
      VIZ.haptic(perfect ? 'heavy' : 'light');
      if (st.combo % 25 === 0) {
        VIZ.flash(0.8);
        label(innerWidth / 2, g.cy - g.R - 40, `COMBO ${st.combo}!`, c1, 26);
        VIZ.notify('success');
      }
      const cb = $('.g-combo');
      cb.classList.remove('bump');
      void cb.offsetWidth;
      cb.classList.add('bump');
    }
    renderHud();
  }

  function renderHud() {
    $('.g-score').textContent = st.score.toLocaleString('ru-RU');
    const acc = st.judged ? Math.round(((st.p + st.g * 0.5) / st.judged) * 100) : 100;
    $('.g-acc').textContent = `точность ${acc}%` + (target ? ` · вызов ${target}%` : '');
    $('.g-combo').innerHTML = st.combo >= 3 ? `${st.combo}<small>КОМБО</small>` : '';
  }

  /* ------------------------------------------------------------ draw */
  function burst(x, y, k) {
    for (let i = 0; i < k; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = 80 + Math.random() * 260;
      fx.push({ kind: 'p', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 1, col: Math.random() < 0.5 ? c1 : c2 });
    }
  }
  function label(x, y, text, col, size) {
    fx.push({ kind: 't', x, y, vx: 0, vy: -50, life: 1, col, text, size });
  }

  let lastT = 0;
  function loop(now) {
    raf = requestAnimationFrame(loop);
    const dt = Math.min(0.05, (now - (lastT || now)) / 1000);
    lastT = now;
    const t = songTime();
    const g = geometry();

    // misses
    for (const n of notes) {
      if (n.done) continue;
      if (t - n.t > GOOD) judge(n, 'miss');
      else break;
    }

    ctx.clearRect(0, 0, innerWidth, innerHeight);
    // orbit guide
    ctx.beginPath();
    ctx.arc(g.cx, g.cy, g.R, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255,255,255,0.07)';
    ctx.lineWidth = 2;
    ctx.stroke();

    if (audio.paused && st.running) {
      $('.g-center').innerHTML || center('<div class="g-tip">⏸ Пауза — коснись, чтобы продолжить</div>');
    }

    ctx.save();
    for (const n of notes) {
      const ahead = n.t - t;
      if (ahead > APPROACH) break;
      if (n.done) continue;
      const p = 1 - Math.max(0, ahead) / APPROACH; // 0 → 1 as the beat comes
      const x = g.cx + Math.cos(n.a) * g.R;
      const y = g.cy + Math.sin(n.a) * g.R;
      const alpha = Math.min(1, p * 2.2);
      // approach ring
      ctx.globalAlpha = alpha * 0.9;
      ctx.beginPath();
      ctx.arc(x, y, g.r * (1 + 2.3 * (1 - p)), 0, Math.PI * 2);
      ctx.strokeStyle = c2;
      ctx.lineWidth = 3;
      ctx.stroke();
      // target
      ctx.globalAlpha = alpha;
      const grad = ctx.createRadialGradient(x, y, 0, x, y, g.r);
      grad.addColorStop(0, 'rgba(255,255,255,0.95)');
      grad.addColorStop(0.35, c1);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.shadowColor = c1;
      ctx.shadowBlur = 18 + 18 * p;
      ctx.beginPath();
      ctx.arc(x, y, g.r * (0.8 + 0.2 * p), 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.stroke();
    }
    ctx.restore();

    // particles and labels
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = fx.length - 1; i >= 0; i--) {
      const f = fx[i];
      f.life -= dt * (f.kind === 'p' ? 1.6 : 1.1);
      if (f.life <= 0) { fx.splice(i, 1); continue; }
      f.x += f.vx * dt;
      f.y += f.vy * dt;
      f.vx *= 0.92;
      f.vy *= 0.92;
      ctx.globalAlpha = Math.max(0, f.life);
      if (f.kind === 'p') {
        ctx.beginPath();
        ctx.arc(f.x, f.y, 2.5 + 2 * f.life, 0, Math.PI * 2);
        ctx.fillStyle = f.col;
        ctx.fill();
      } else {
        ctx.globalCompositeOperation = 'source-over';
        ctx.font = `900 ${f.size}px system-ui, -apple-system, Segoe UI, sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillStyle = f.col;
        ctx.shadowColor = f.col;
        ctx.shadowBlur = 12;
        ctx.fillText(f.text, f.x, f.y);
        ctx.shadowBlur = 0;
        ctx.globalCompositeOperation = 'lighter';
      }
    }
    ctx.restore();

    if (st.running && st.judged >= st.total) finish();
  }

  /* ------------------------------------------------------------ results */
  function rankOf(acc) {
    return acc >= 95 ? 'S' : acc >= 85 ? 'A' : acc >= 70 ? 'B' : acc >= 50 ? 'C' : 'D';
  }

  function finish() {
    if (!st || !st.running) return;
    // count whatever is left as missed (track ended early / last notes)
    for (const n of notes) if (!n.done) { n.done = true; st.m++; st.judged++; }
    st.running = false;
    cancelAnimationFrame(raf);
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    audio.loop = st.loopWas;
    $('.g-combo').textContent = '';

    const cur = VIZ.current;
    const acc = Math.round(((st.p + st.g * 0.5) / st.total) * 100);
    const rank = rankOf(acc);
    const key = `viz.best.${cur.id}`;
    let best = null;
    try { best = JSON.parse(localStorage.getItem(key)); } catch (e) {}
    const record = !best || st.score > best.score;
    if (record) { try { localStorage.setItem(key, JSON.stringify({ score: st.score, acc })); } catch (e) {} }
    VIZ.notify(rank === 'S' || rank === 'A' ? 'success' : 'warning');
    if (rank === 'S') VIZ.flash(1);

    let vs = '';
    if (target) vs = acc > target ? `🏆 Вызов принят и побит: ${acc}% против ${target}%` : `Не хватило ${target - acc + 1}% до победы над ${target}%`;

    center(`
      <div class="g-res">
        <div class="g-rank">${rank}</div>
        <div class="g-big">${acc}%</div>
        <div class="g-rec"${record ? '' : ' hidden'}>★ Новый рекорд</div>
        <div class="g-vs">${vs}</div>
        <div class="g-stats">
          <div><b>${st.score.toLocaleString('ru-RU')}</b>очки</div>
          <div><b>${st.maxCombo}</b>макс. комбо</div>
          <div><b>${st.p}/${st.g}/${st.m}</b>идеал/норм/мимо</div>
        </div>
        <div class="g-btns">
          <button class="pill hot" type="button" data-g="dare">⚔️ Вызвать друга</button>
          <button class="pill" type="button" data-g="again">🔁 Ещё раз</button>
          <button class="pill" type="button" data-g="close">Закрыть</button>
        </div>
      </div>`);
    const res = $('.g-res');
    res.querySelector('[data-g="dare"]').onclick = () => {
      VIZ.share(VIZ.linkFor(cur.id, `__c${acc}`), `🎯 Я выбил ${acc}% (${rank}) в «${VIZ.labelOf(cur.t)}». Побьёшь?`);
    };
    res.querySelector('[data-g="again"]').onclick = () => start();
    res.querySelector('[data-g="close"]').onclick = () => exit();
  }

  VIZ.game = { start, exit };
  if (window.__viz) window.__viz.game = { get notes() { return notes; }, get st() { return st; }, geometry, songTime }; // ?dev
})();
