'use strict';
/* =========================================================
   Bolo! Hindi — app logic
   ========================================================= */

/* ---------- helpers ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rand = n => Math.floor(Math.random() * n);
const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = rand(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const pick = a => a[rand(a.length)];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const DAY = 86400000;
const pad = n => String(n).padStart(2, '0');
const dateStr = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => dateStr(new Date());
const dayNum = s => { const [y, m, d] = s.split('-').map(Number); return Math.round(Date.UTC(y, m - 1, d) / DAY); };
const main = () => $('#main');

/* ---------- parse course data ---------- */
const LEVELS = [], UNITS = [], ITEMS = [], BYID = {};
// words Hindi borrows straight from English (e.g. "please", "bus") — shown in word lists, never quizzed
const LOANS = new Set(['baathroom', 'cycle', 'pant']);
(function parse() {
  let lv = null, un = null;
  for (const raw of RAW.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('//')) continue;
    if (line.startsWith('#L ')) { lv = { name: line.slice(3).trim(), units: [] }; LEVELS.push(lv); continue; }
    if (line.startsWith('#U ')) {
      const [em, title] = line.slice(3).split('|');
      un = { n: UNITS.length + 1, em: em.trim(), title: title.trim(), tips: [], items: [], level: LEVELS.length - 1 };
      UNITS.push(un); lv.units.push(un); continue;
    }
    if (line.startsWith('>')) { un.tips.push(line.slice(1).trim()); continue; }
    const [r, d, e, em, hook] = line.split('|').map(s => (s || '').trim());
    const it = { id: `${un.n}:${r}`, u: un.n, r, d, e, em: em || un.em, hook: hook || '' };
    const par = (e.match(/\(([^)]*)\)/g) || []).join(' ');
    it.g = /\bfemale\b/.test(par) ? 'f' : /\bmale\b/.test(par) ? 'm' : '';
    it.words = r.replace(/[?!.,]/g, '').split(/\s+/).filter(Boolean);
    const ew = new Set(e.toLowerCase().split(/[^a-z]+/).filter(Boolean));
    const lw = it.words.map(w => w.toLowerCase()).filter(w => w !== '...');
    it.loan = (lw.length > 0 && lw.every(w => ew.has(w))) || LOANS.has(r.toLowerCase());
    if (it.loan) continue; // English words Hindi borrows (please, sorry, bus…) — left out, you already know them
    un.items.push(it); ITEMS.push(it); BYID[it.id] = it;
  }
})();

/* ---------- progress / persistence ---------- */
const DEFAULT = () => ({
  v: 1, start: today(), items: {}, xp: 0, streak: 0, lastDay: '', daily: { date: '', n: 0 },
  hist: {}, best: {}, stars: [], stats: { right: 0, wrong: 0 },
  settings: { voice: 'auto', rate: 0.9, gender: 'both', goal: 20, autoplay: true, flashDir: 'h', scope: 'auto', music: true, musicStyle: 'ragaday', musicVol: 35, musicDuck: true }
});
let P = DEFAULT();

async function load() {
  let data = null;
  try { const r = await fetch('/api/progress'); if (r.ok) { const j = await r.json(); if (j && j.v) data = j; } } catch { }
  if (!data) try { data = JSON.parse(localStorage.getItem('bolo-progress') || 'null'); } catch { }
  if (data) P = Object.assign(DEFAULT(), data, { settings: Object.assign(DEFAULT().settings, data.settings || {}) });
  if (!P.settings.musicV2) { P.settings.musicV2 = true; P.settings.musicStyle = 'ragaday'; }
}
let saveT = null;
function save(now) {
  clearTimeout(saveT);
  const doit = () => {
    const s = JSON.stringify(P);
    try { localStorage.setItem('bolo-progress', s); } catch { }
    fetch('/api/progress', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: s }).catch(() => { });
  };
  if (now) doit(); else saveT = setTimeout(doit, 400);
}

/* ---------- spaced repetition ---------- */
const INTERVALS = [0, 1, 2, 4, 7, 14, 30, 60, 120, 240]; // days
const st = it => P.items[it.id];
const learned = it => { const s = st(it); return !!s && s.b >= 1; };
const mastered = it => { const s = st(it); return !!s && s.b >= 5; };
const isDue = it => { const s = st(it); return !!s && s.b >= 1 && s.due <= Date.now(); };

function grade(it, ok, strong = false) {
  const now = Date.now();
  const s = P.items[it.id] || (P.items[it.id] = { b: 0, due: 0, r: 0, w: 0 });
  if (ok) {
    s.r++;
    if (s.b === 0) { s.b = 1; s.due = now + DAY * INTERVALS[1]; }
    else if (s.due <= now) { s.b = Math.min(INTERVALS.length - 1, s.b + (strong ? 2 : 1)); s.due = now + DAY * INTERVALS[s.b]; }
  } else {
    s.w++;
    s.b = Math.max(1, s.b - 2);
    s.due = now; // bring it back soon — re-emphasis
  }
  save();
}

function filt(items) { const g = P.settings.gender; return items.filter(it => g === 'both' || !it.g || it.g === g); }
const unitItems = n => filt(UNITS[n - 1].items);
const quizzable = items => items.filter(it => !it.loan);
const dueItems = () => quizzable(filt(ITEMS.filter(isDue))).sort((a, b) => st(a).due - st(b).due);
function curWeek() { return Math.max(1, Math.min(52, Math.floor((dayNum(today()) - dayNum(P.start)) / 7) + 1)); }

function getPool(scope) { return quizzable(rawPool(scope)); }
function rawPool(scope) {
  if (scope === 'auto') scope = quizzable(filt(ITEMS.filter(learned))).length >= 12 ? 'learned' : 'week';
  if (scope === 'learned') return filt(ITEMS.filter(learned));
  if (scope === 'week') return filt(UNITS.slice(0, curWeek()).flatMap(u => u.items));
  if (scope === 'all') return filt(ITEMS);
  if (scope === 'stars') return filt(ITEMS.filter(i => P.stars.includes(i.id)));
  if (scope.startsWith('unit:')) return unitItems(+scope.slice(5));
  return filt(ITEMS);
}
function distractors(it, pool, n, key) {
  const seen = new Set([it[key].toLowerCase()]);
  const out = [];
  const tryAdd = list => { for (const x of shuffle(list)) { if (out.length >= n) return; const k = x[key].toLowerCase(); if (!seen.has(k)) { seen.add(k); out.push(x); } } };
  // prefer similar length phrases for fairness
  const sameShape = pool.filter(x => x !== it && Math.abs(x.words.length - it.words.length) <= 1);
  tryAdd(sameShape);
  tryAdd(pool.filter(x => x !== it));
  tryAdd(quizzable(UNITS[it.u - 1].items));
  tryAdd(quizzable(ITEMS));
  return out;
}

/* ---------- XP, streak, goal ---------- */
function award(xp, correct) {
  const t = today();
  if (P.daily.date !== t) P.daily = { date: t, n: 0 };
  if (correct === true) { P.daily.n++; P.stats.right++; }
  if (correct === false) P.stats.wrong++;
  P.xp += xp; P.hist[t] = (P.hist[t] || 0) + xp;
  if (correct && P.lastDay !== t) {
    P.streak = (P.lastDay && dayNum(t) - dayNum(P.lastDay) === 1) ? P.streak + 1 : 1;
    P.lastDay = t;
  }
  if (correct && P.daily.n === P.settings.goal) { burst(); toast('🎉 Daily goal reached — shaabaash!'); }
  updateTop(); save();
}
const level = () => Math.floor(Math.sqrt(P.xp / 60)) + 1;
function liveStreak() { if (!P.lastDay) return 0; return dayNum(today()) - dayNum(P.lastDay) <= 1 ? P.streak : 0; }
function updateTop() {
  const n = P.daily.date === today() ? P.daily.n : 0, g = P.settings.goal;
  $('#tStreak').textContent = `🔥 ${liveStreak()}`;
  $('#tXp').textContent = `⭐ ${P.xp} XP`;
  $('#tLevel').textContent = `🎖️ Lv ${level()}`;
  $('#tGoalTxt').textContent = `${Math.min(n, g)}/${g} today`;
  $('#tGoal').style.width = Math.min(100, n / g * 100) + '%';
  const d = dueItems().length; $('#dueBadge').textContent = d ? d : '';
  $('#sideFoot').textContent = `Week ${curWeek()} of 52 · ${filt(ITEMS.filter(learned)).length} words learned`;
}

/* ---------- UI bits ---------- */
let toastT;
function toast(msg, ms = 2600) { const t = $('#toast'); t.innerHTML = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), ms); }
function burst(emojis = ['🎉', '⭐', '✨', '🪔', '🌸']) {
  const b = $('#burst');
  for (let i = 0; i < 26; i++) {
    const s = document.createElement('span'); s.textContent = pick(emojis);
    s.style.left = '50%'; s.style.top = '45%';
    s.style.setProperty('--dx', (Math.random() * 800 - 400) + 'px'); s.style.setProperty('--dy', (Math.random() * 600 - 350) + 'px');
    b.appendChild(s); setTimeout(() => s.remove(), 1400);
  }
}
let keyHandler = null;
document.addEventListener('keydown', e => {
  if (e.target.matches('input,textarea,select') && !e.target.dataset.keys) return;
  if (keyHandler) keyHandler(e);
});
function setKeys(fn) { keyHandler = fn; }
let actionMap = {};
function actions(map) { actionMap = map; }
document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]');
  if (!b || !main().contains(b)) return;
  const f = actionMap[b.dataset.act];
  if (f) f(b.dataset.arg, b, e);
});
function openPhotos(it) { fetch('/api/open?q=' + encodeURIComponent(it.e.replace(/\(.*?\)/g, '').split('/')[0].trim())).catch(() => toast('Could not open the browser')); }
function toggleStar(it) {
  const i = P.stars.indexOf(it.id);
  if (i >= 0) P.stars.splice(i, 1); else P.stars.push(it.id);
  save(); return i < 0;
}
const isStar = it => P.stars.includes(it.id);

/* ---------- "how to use it" examples ---------- */
const usageOf = it => (typeof USAGE !== 'undefined' && USAGE[it.id]) || [];
const fmtEx = ex => esc(ex).replace(/\*([^*]+)\*/g, '<b class="hi">$1</b>');
// the whole example in ONE voice: Hindi parts converted to Hindi script, English left as it is
function exText(ex) {
  return ex.replace(/\([^)]*\)/g, ' ').replace(/[“”"]/g, '').replace(/\s*[—→]\s*/g, ', ')
    .replace(/\*([^*]+)\*/g, (m, h) => toHindiScript(h)).replace(/\s+/g, ' ').trim();
}
// the word three times, then the same voice uses it in a sentence
function wordThenSentence(it) {
  const w = it.d || it.r, ex = usageOf(it)[0];
  // three slow, clear repeats with a short breath between each
  const parts = [{ text: w, lang: 'hi', slow: true, gap: 500 }, { text: w, lang: 'hi', slow: true, gap: 500 }, { text: w, lang: 'hi', slow: true }];
  if (ex) parts.push({ pause: 450 }, { text: exText(ex), lang: 'hi' });
  return Speech.seq(parts);
}
function usageBlock(it, max = 2, attr = 'data-act') {
  const ex = usageOf(it).slice(0, max);
  if (!ex.length) return '';
  return `<div class="usage"><div class="ulabel">💬 How to use it</div>${ex.map((e, i) =>
    `<div class="ex"><button class="mini" ${attr}="exsay" data-arg="${esc(it.id)}|${i}" title="Hear this example">🔊</button><span>${fmtEx(e)}</span></div>`).join('')}</div>`;
}
function sayExample(arg) {
  const k = arg.lastIndexOf('|'), it = BYID[arg.slice(0, k)], e = it && usageOf(it)[+arg.slice(k + 1)];
  if (e) Speech.seq([{ text: exText(e), lang: 'hi' }]);
}

/* ---------- speech ---------- */
const Speech = {
  audio: new Audio(), voices: {}, last: '', tok: 0,
  init() {
    if ('speechSynthesis' in window) {
      const f = () => { const v = speechSynthesis.getVoices(); this.voices.hi = v.find(x => /^hi/i.test(x.lang)) || null; this.voices.en = v.find(x => /^en/i.test(x.lang)) || null; };
      f(); try { speechSynthesis.onvoiceschanged = f; } catch { }
    }
  },
  sysOut() { const o = P.settings.soundOut || 'auto'; return o === 'system' || (o === 'auto' && NATIVE); },
  stop() {
    this.tok++;
    try { this.audio.pause(); } catch { } try { speechSynthesis.cancel(); } catch { }
    if (this.sysOut()) fetch('/api/tts/stop').catch(() => { });
  },
  // say one piece of text. opts: {lang:'hi'|'en', wait:true (resolve when finished), keep:true (don't stop what's playing)}
  async say(text, slow = false, opts = {}) {
    text = String(text).replace(/\.\.\./g, ' , ');
    const lang = opts.lang || 'hi', wait = !!opts.wait;
    if (!opts.keep) this.stop();
    const rate = P.settings.rate * (slow ? 0.7 : 1);
    if (typeof Music !== 'undefined') Music.duck(1.2 + text.length * 0.09 / rate);
    const online = this.sysOut() ? 'serverOnline' : 'online';
    const order = { auto: [online, 'browser', 'system'], online: [online], browser: ['browser'], system: ['system'] }[P.settings.voice] || [online, 'browser', 'system'];
    for (const m of order) { if (await this['_' + m](text, rate, lang, wait)) { this.last = m; return true; } }
    if (!this.warned) { this.warned = true; toast('🔇 No voice found. Check your internet, or open Settings → Voice to test the options.', 4500); }
    return false;
  },
  // play several pieces one after another, e.g. Hindi word, then a sentence in Hindi + English
  async seq(parts) {
    this.stop();
    const tok = this.tok;
    for (const p of parts) {
      if (tok !== this.tok) return false;
      if (p.pause) { await sleep(p.pause); continue; }
      if (!p.text || !p.text.trim()) continue;
      await this.say(p.text, !!p.slow, { lang: p.lang || 'hi', wait: true, keep: true });
      if (tok !== this.tok) return false;
      await sleep(p.gap ?? 180);
    }
    return true;
  },
  async _serverOnline(text, rate, lang, wait) {
    try { const r = await fetch(`/api/tts?play=1&rate=${rate}&lang=${lang}${wait ? '&wait=1' : ''}&q=` + encodeURIComponent(text)); const j = await r.json(); return !!j.ok; } catch { return false; }
  },
  _online(text, rate, lang, wait) {
    return new Promise(res => {
      const a = this.audio; let done = false, playing = false;
      const fin = v => { if (done) return; done = true; a.onplaying = a.onerror = a.onended = a.onpause = null; if (!v) { try { a.pause(); } catch { } } res(v); };
      a.onerror = () => fin(playing);
      a.onplaying = () => { playing = true; if (!wait) fin(true); };
      a.onended = () => fin(true);
      a.onpause = () => { if (playing && wait) fin(true); };
      a.src = `/api/tts?lang=${lang}&q=` + encodeURIComponent(text);
      a.defaultPlaybackRate = a.playbackRate = Math.max(0.5, Math.min(2, rate));
      try { a.preservesPitch = true; } catch { }
      a.play().catch(() => fin(false));
      setTimeout(() => { if (!playing) fin(false); }, 7000);
      setTimeout(() => fin(playing), 30000);
    });
  },
  _browser(text, rate, lang, wait) {
    const voice = this.voices[lang];
    if (!voice) return Promise.resolve(false);
    return new Promise(res => {
      const u = new SpeechSynthesisUtterance(text); u.voice = voice; u.lang = voice.lang; u.rate = rate;
      let done = false; const fin = v => { if (!done) { done = true; res(v); } };
      if (wait) { u.onend = () => fin(true); setTimeout(() => fin(true), 4000 + text.length * 150); }
      else { u.onstart = () => fin(true); setTimeout(() => fin(true), 1500); }
      u.onerror = () => fin(false);
      speechSynthesis.speak(u);
    });
  },
  async _system(text, rate, lang, wait) {
    try { const r = await fetch(`/api/speak?rate=${rate}&lang=${lang}${wait ? '&wait=1' : ''}&q=` + encodeURIComponent(text)); const j = await r.json(); return !!j.ok; } catch { return false; }
  }
};
const say = (it, slow) => Speech.say(it.d || it.r, slow);

/* ---------- calming music (generated live — no files, works offline) ---------- */
const SA = 138.59; // tonic (C#3)
const SCALE = [1, 9 / 8, 5 / 4, 3 / 2, 5 / 3, 2, 9 / 4, 5 / 2, 3, 10 / 3, 4]; // Bhupali pentatonic
const MUSIC_STYLES = {
  ragaday: 'Blocky Ragas — day (calm game-style piano)',
  raganight: 'Blocky Ragas — night (slower, dreamier)',
  tanpura: 'Tanpura drone (meditative)',
  bansuri: 'Bansuri flute & drone',
  pads: 'Soft dreamy pads',
  rain: 'Rain & wind chimes'
};
const RAGAS = {
  bhupali: [1, 9 / 8, 5 / 4, 3 / 2, 5 / 3],
  yaman: [1, 9 / 8, 5 / 4, 45 / 32, 3 / 2, 5 / 3, 15 / 8],
  durga: [1, 9 / 8, 4 / 3, 3 / 2, 5 / 3],
  malkauns: [1, 6 / 5, 4 / 3, 8 / 5, 9 / 5],
  kafi: [1, 9 / 8, 6 / 5, 4 / 3, 3 / 2, 5 / 3, 9 / 5],
  bhimpalasi: [1, 6 / 5, 4 / 3, 3 / 2, 9 / 5]
};
const NATIVE = new URLSearchParams(location.search).has('native');
function wavEncode(buf) {
  const d = buf.getChannelData(0), n = d.length, sr = buf.sampleRate;
  const ab = new ArrayBuffer(44 + n * 2), v = new DataView(ab);
  const w = (o, str) => { for (let i = 0; i < str.length; i++) v.setUint8(o + i, str.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, sr, true);
  v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) { const x = Math.max(-1, Math.min(1, d[i])); v.setInt16(44 + i * 2, x * 32767, true); }
  return new Blob([ab], { type: 'audio/wav' });
}
const Music = {
  ctx: null, master: null, bus: null, session: null, timer: null, nodes: [], playing: false, nextT: 0, step: 0, mel: 5,
  ensure() {
    if (this.ctx) return true;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    const c = this.ctx = new AC();
    this.master = c.createGain(); this.master.gain.value = 0; this.master.connect(c.destination);
    this.master.gain.setTargetAtTime(this.vol(), c.currentTime + 0.05, 0.3);
    this.bus = c.createGain(); this.bus.connect(this.master);
    const conv = c.createConvolver(); conv.buffer = this.impulse(3.5);
    const wet = c.createGain(); wet.gain.value = 0.5;
    this.bus.connect(conv); conv.connect(wet); wet.connect(this.master);
    return true;
  },
  impulse(sec) {
    const r = this.ctx.sampleRate, len = Math.floor(r * sec), b = this.ctx.createBuffer(2, len, r);
    for (let ch = 0; ch < 2; ch++) { const d = b.getChannelData(ch); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.5); }
    return b;
  },
  vol() { return (P.settings.musicVol ?? 35) / 100 * 0.6; },
  setVol() { if (this.sys) { clearTimeout(this.volT); this.volT = setTimeout(() => this.start(), 700); return; } if (this.ctx) this.master.gain.setTargetAtTime(this.vol(), this.ctx.currentTime, 0.2); },
  useSystem() { const o = P.settings.soundOut || 'auto'; return o === 'system' || (o === 'auto' && NATIVE); },
  resetState() {
    this.step = 0; this.mel = 5; this.queue = []; this.phr = 0; this.motif = null; this.raga = null;
    this.style = P.settings.musicStyle in MUSIC_STYLES ? P.settings.musicStyle : 'ragaday';
  },
  // session = one run of a style: its own gain, echo and background drones
  initSession(c) {
    const st = this.style;
    this.session = c.createGain(); this.session.connect(this.bus);
    this.nodes = [];
    // soft echo, like sound bouncing around a big quiet cave
    this.echo = c.createDelay(2); this.echo.delayTime.value = st === 'raganight' ? 0.68 : 0.55;
    const efb = c.createGain(), elp = c.createBiquadFilter(), ewet = c.createGain();
    efb.gain.value = 0.32; elp.type = 'lowpass'; elp.frequency.value = 1800; ewet.gain.value = 0.55;
    this.echo.connect(elp); elp.connect(efb); efb.connect(this.echo); elp.connect(ewet); ewet.connect(this.session);
    if (st === 'ragaday' || st === 'raganight') this.drone(st === 'raganight' ? 0.014 : 0.012, true);
    if (st === 'tanpura') this.drone(0.05);
    if (st === 'bansuri') this.drone(0.07);
    if (st === 'pads') this.drone(0.03);
    if (st === 'rain') { this.rainNoise(); this.drone(0.025); }
  },
  start() {
    this.end(true);
    this.resetState();
    if (this.useSystem()) return this.startSystem();
    if (!this.ensure()) { toast('🔇 Music isn\'t supported here. Try Settings → Sound output → System audio player.', 6000); return; }
    const p = this.ctx.resume();
    if (p && p.then) p.then(() => setTimeout(() => {
      if (this.playing && !this.sys && this.ctx.state !== 'running') toast('🔇 Sound was blocked. Try Settings → Sound output → System audio player.', 6000);
    }, 1500));
    const c = this.ctx;
    this.initSession(c);
    this.session.gain.setValueAtTime(0, c.currentTime);
    this.session.gain.setTargetAtTime(1, c.currentTime, 1.2);
    this.nextT = c.currentTime + 0.15;
    this.timer = setInterval(() => this.tick(), 200);
    this.playing = true; this.sys = false; updateMusicBtn();
  },
  /* --- system-player mode: render music in pieces, play them with the computer's own audio player --- */
  startSystem() {
    const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (!OAC) { toast('🔇 Music can\'t be made in this window. Try Settings → Sound output → System audio player.', 6000); return; }
    this.sys = true; this.playing = true; this.sysGen = (this.sysGen || 0) + 1; this.rendering = false;
    updateMusicBtn();
    const gen = this.sysGen;
    fetch('/api/music/stop').catch(() => { }).then(() => this.sendChunk(gen));
    this.sysTimer = setInterval(async () => {
      if (gen !== this.sysGen || this.rendering) return;
      try { const j = await (await fetch('/api/music/status')).json(); if (j.queued < 1) this.sendChunk(gen); } catch { }
    }, 4000);
  },
  async sendChunk(gen) {
    if (this.rendering) return;
    this.rendering = true;
    try {
      const wav = await this.renderChunk(80);
      if (gen !== this.sysGen || !this.playing) return;
      const r = await fetch('/api/music/add', { method: 'POST', body: wav });
      const j = await r.json();
      if (!j.ok && !this.warnedSys) { this.warnedSys = true; toast('🔇 No audio player found on your system for music.', 6000); }
    } catch (e) {
      if (!this.warnedSys) { this.warnedSys = true; toast('🔇 Could not make the music: ' + esc(e.message || e), 6000); }
    } finally { this.rendering = false; }
  },
  async renderChunk(sec) {
    const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const sr = 32000, c = new OAC(1, sr * sec, sr);
    const keep = { ctx: this.ctx, master: this.master, bus: this.bus, session: this.session, echo: this.echo, nodes: this.nodes };
    try {
      this.ctx = c;
      this.master = c.createGain(); this.master.gain.value = this.vol() * 2.5; this.master.connect(c.destination);
      this.bus = c.createGain(); this.bus.connect(this.master);
      const conv = c.createConvolver(); conv.buffer = this.impulse(3.5);
      const wet = c.createGain(); wet.gain.value = 0.5; this.bus.connect(conv); conv.connect(wet); wet.connect(this.master);
      this.initSession(c);
      // fade in and out so pieces crossfade smoothly
      const g = this.session.gain; g.setValueAtTime(0, 0); g.linearRampToValueAtTime(1, 3); g.setValueAtTime(1, sec - 3.5); g.linearRampToValueAtTime(0, sec - 0.2);
      this.nextT = 0.3;
      const stopAt = sec - 9;
      while (this.nextT < stopAt) this.nextT += this[this.style](this.nextT, this.step++);
    } finally { Object.assign(this, keep); }
    const buf = await new Promise((res, rej) => {
      c.oncomplete = e => res(e.renderedBuffer);
      const p = c.startRendering(); if (p && p.then) p.then(res, rej);
    });
    return wavEncode(buf);
  },
  end(instant) {
    clearInterval(this.timer); this.timer = null;
    if (this.sys) { clearInterval(this.sysTimer); this.sysGen = (this.sysGen || 0) + 1; this.sys = false; fetch('/api/music/stop').catch(() => { }); }
    const s = this.session, nodes = this.nodes || [];
    this.session = null; this.nodes = []; this.playing = false;
    if (s && this.ctx && s.context === this.ctx) {
      s.gain.cancelScheduledValues(this.ctx.currentTime);
      s.gain.setTargetAtTime(0, this.ctx.currentTime, instant ? 0.05 : 0.5);
      setTimeout(() => { nodes.forEach(n => { try { n.stop(); } catch { } }); try { s.disconnect(); } catch { } }, instant ? 300 : 2500);
    }
    updateMusicBtn();
  },
  toggle() {
    document.removeEventListener('pointerdown', musicAutostart, true);
    document.removeEventListener('keydown', musicAutostart, true);
    P.settings.music = !this.playing;
    save();
    if (P.settings.music) { this.start(); toast('🎵 Calming music on'); } else { this.end(); toast('🔇 Music off'); }
  },
  duck(sec) {
    if (!this.playing || this.sys || !this.ctx || P.settings.musicDuck === false) return;
    const g = this.master.gain, t = this.ctx.currentTime, v = this.vol();
    g.cancelScheduledValues(t); g.setTargetAtTime(v * 0.2, t, 0.08); g.setTargetAtTime(v, t + sec, 0.7);
  },
  tick() {
    if (!this.ctx || !this.session) return;
    while (this.nextT < this.ctx.currentTime + 0.7) this.nextT += this[this.style](this.nextT, this.step++);
  },
  /* --- instruments --- */
  osc(type, f, t, dur, gain, attack, release, dest, opts = {}) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.value = f; if (opts.detune) o.detune.value = opts.detune;
    let out = o;
    if (opts.lp) { const fl = c.createBiquadFilter(); fl.type = 'lowpass'; fl.frequency.setValueAtTime(opts.lp, t); if (opts.lpEnd) fl.frequency.exponentialRampToValueAtTime(opts.lpEnd, t + dur); o.connect(fl); out = fl; }
    if (opts.vib) { const l = c.createOscillator(), lg = c.createGain(); l.frequency.value = 5; lg.gain.setValueAtTime(0, t); lg.gain.linearRampToValueAtTime(f * 0.006, t + Math.min(dur, 1)); l.connect(lg); lg.connect(o.frequency); l.start(t); l.stop(t + dur + release + 0.1); }
    out.connect(g); g.connect(dest || this.session);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + attack);
    if (opts.decay) g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    else { g.gain.setValueAtTime(gain, t + Math.max(attack, dur - release)); g.gain.linearRampToValueAtTime(0.0001, t + dur + release); }
    o.start(t); o.stop(t + dur + release + 0.1);
  },
  pluck(f, t, gain = 0.07) {
    this.osc('sawtooth', f, t, 4.5, gain, 0.01, 0, null, { lp: 2600, lpEnd: 380, decay: true });
    this.osc('sawtooth', f, t, 4.5, gain * 0.5, 0.01, 0, null, { lp: 1800, lpEnd: 300, decay: true, detune: 6 });
  },
  flute(f, t, dur, gain = 0.06) {
    this.osc('sine', f, t, dur, gain, 0.25, 0.6, null, { vib: true });
    this.osc('triangle', f * 2, t, dur, gain * 0.12, 0.3, 0.5);
  },
  chime(f, t, gain = 0.04) {
    this.osc('sine', f, t, 5, gain, 0.005, 0, null, { decay: true });
    this.osc('sine', f * 2.76, t, 2.5, gain * 0.35, 0.005, 0, null, { decay: true });
  },
  drone(gain, saOnly) {
    const c = this.ctx;
    (saOnly ? [[SA / 2, 0], [SA / 4, 0], [SA, 5]] : [[SA / 2, 0], [SA * 0.75, 0], [SA, 4]]).forEach(([f, det], i) => {
      const o = c.createOscillator(), g = c.createGain(), fl = c.createBiquadFilter(), l = c.createOscillator(), lg = c.createGain();
      o.type = 'triangle'; o.frequency.value = f; o.detune.value = det;
      fl.type = 'lowpass'; fl.frequency.value = 700;
      g.gain.value = gain * (i === 1 ? 0.6 : 1);
      l.frequency.value = 0.07 + i * 0.03; lg.gain.value = gain * 0.4; l.connect(lg); lg.connect(g.gain);
      o.connect(fl); fl.connect(g); g.connect(this.session);
      o.start(); l.start(); this.nodes.push(o, l);
    });
  },
  rainNoise() {
    const c = this.ctx, len = c.sampleRate * 3, b = c.createBuffer(1, len, c.sampleRate), d = b.getChannelData(0);
    let last = 0; for (let i = 0; i < len; i++) { last = (last + 0.04 * (Math.random() * 2 - 1)) / 1.04; d[i] = last * 3.5; }
    const src = c.createBufferSource(); src.buffer = b; src.loop = true;
    const fl = c.createBiquadFilter(); fl.type = 'lowpass'; fl.frequency.value = 1200;
    const g = c.createGain(); g.gain.value = 0.22;
    src.connect(fl); fl.connect(g); g.connect(this.session); src.start(); this.nodes.push(src);
  },
  piano(f, t, gain = 0.05, len = 4) {
    // soft felt piano: a few sine partials that fade at different speeds
    const c = this.ctx, out = c.createGain(), lp = c.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = Math.min(4000, 1400 + f * 2.5);
    out.gain.value = 1; out.connect(lp); lp.connect(this.session);
    const send = c.createGain(); send.gain.value = 0.45; lp.connect(send); send.connect(this.echo);
    [[1, 1, 1], [2, 0.32, 0.6], [3, 0.1, 0.35], [4, 0.04, 0.22]].forEach(([m, a, d], k) => {
      const o = c.createOscillator(), g = c.createGain();
      o.type = 'sine'; o.frequency.value = f * m; o.detune.value = (k ? 2 : 0) + (Math.random() * 3 - 1.5);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(gain * a, t + 0.012);
      g.gain.exponentialRampToValueAtTime(gain * a * 0.35, t + 0.4 * d * len / 4);
      g.gain.exponentialRampToValueAtTime(0.0001, t + len * d);
      o.connect(g); g.connect(out); o.start(t); o.stop(t + len * d + 0.05);
    });
  },
  santoor(f, t) {
    // quick shimmering repeated strikes, fading away
    for (let k = 0; k < 7; k++) {
      const tt = t + k * 0.085;
      this.osc('triangle', f, tt, 1.1, 0.022 * Math.pow(0.8, k), 0.004, 0, null, { decay: true, lp: 3500, lpEnd: 900 });
      this.osc('sine', f * 2, tt, 0.6, 0.008 * Math.pow(0.8, k), 0.004, 0, null, { decay: true });
    }
  },
  ragaFreq(d, base) { const R = this.raga, n = R.length; return base * R[((d % n) + n) % n] * Math.pow(2, Math.floor(d / n)); },
  newPiece(night) {
    this.raga = RAGAS[pick(night ? ['malkauns', 'kafi', 'bhimpalasi', 'yaman'] : ['bhupali', 'yaman', 'durga', 'bhupali'])];
    this.motif = null; this.piece = 0;
  },
  makePhrase(night) {
    if (!this.raga || this.piece > 14) this.newPiece(night);
    this.piece++; this.phr++;
    const n = this.raga.length, base = SA * 2, tempo = night ? 1.3 : 1;
    // a short motif, repeated and gently varied — keeps it musical, not random
    if (!this.motif || this.phr % 4 === 1) {
      const len = 3 + rand(4); let d = n + rand(n);
      this.motif = [];
      for (let k = 0; k < len; k++) {
        this.motif.push({ d, r: pick([0.6, 0.8, 0.8, 1.2, 1.6]) });
        d += pick([-2, -1, -1, 1, 1, 2, 0, 3, -3]);
        d = Math.max(0, Math.min(n * 2 + 2, d));
      }
    }
    const shift = this.phr % 4 === 1 ? 0 : pick([0, 0, 1, -1, 2, -2]);
    const notes = this.motif.map((x, k) => ({ d: x.d + shift + (k === this.motif.length - 1 && Math.random() < 0.5 ? pick([-1, 1, -2]) : 0), r: x.r }));
    const ev = [];
    const bassDeg = pick([0, 0, Math.floor(n * 0.6), n - 2]) - n;
    notes.forEach((x, k) => {
      ev.push({
        wait: x.r * tempo, play: t => {
          if (k === 0) { this.piano(this.ragaFreq(bassDeg, base / 2), t, 0.1, 7); if (Math.random() < 0.5) this.piano(this.ragaFreq(bassDeg + 2, base / 2), t + 0.02, 0.06, 6); }
          this.piano(this.ragaFreq(x.d, base), t, 0.09 + Math.random() * 0.03, night ? 5 : 4.2);
          if (Math.random() < 0.18) this.piano(this.ragaFreq(x.d - 2, base), t + 0.01, 0.055, 4);
        }
      });
    });
    // little Indian touches between phrases
    const roll = Math.random();
    if (roll < 0.16) ev.push({ wait: 2.2, play: t => this.santoor(this.ragaFreq(n + pick([0, 2, 4]), base), t) });
    else if (roll < 0.28) {
      const d0 = n + rand(n);
      ev.push({ wait: 3.6 * tempo, play: t => this.flute(this.ragaFreq(d0, base), t, 3.2 * tempo, 0.032) });
      ev.push({ wait: 3 * tempo, play: t => this.flute(this.ragaFreq(d0 - 1, base), t, 2.6 * tempo, 0.028) });
    }
    // and then space — the quiet gaps are what make it calming
    ev.push({ wait: (night ? 5 : 3.5) + Math.random() * (night ? 7 : 5), play: () => { } });
    if (this.piece === 15) ev.push({ wait: 10 + Math.random() * 8, play: () => { } }); // longer pause between "songs"
    return ev;
  },
  ragaStep(t, night) {
    if (!this.queue.length) this.queue = this.makePhrase(night);
    const e = this.queue.shift(); e.play(t); return e.wait;
  },
  ragaday(t) { return this.ragaStep(t, false); },
  raganight(t) { return this.ragaStep(t, true); },
  /* --- styles: return seconds until next step --- */
  tanpura(t, i) {
    const pat = [SA * 0.75, SA, SA, SA / 2];
    this.pluck(pat[i % 4], t, i % 4 === 3 ? 0.09 : 0.06);
    return i % 4 === 3 ? 1.9 : 1.15;
  },
  bansuri(t, i) {
    if (i % 6 === 0) this.pluck(SA / 2, t, 0.05);
    if (Math.random() < 0.22) return pick([1.5, 2.5]);
    this.mel = Math.max(2, Math.min(SCALE.length - 1, this.mel + pick([-2, -1, -1, 0, 1, 1, 2])));
    const dur = pick([1.2, 1.6, 2.4, 3.2]);
    this.flute(SA * 2 * SCALE[this.mel], t, dur * 0.9, 0.05);
    return dur;
  },
  pads(t, i) {
    const roots = [0, 3, 4, 2];
    const r = roots[i % roots.length];
    [r, r + 2, r + 4].forEach((k, j) => {
      const f = SA * SCALE[Math.min(SCALE.length - 1, k)];
      this.osc('triangle', f, t, 8.5, 0.022, 2.8, 3.5, null, { lp: 900 });
      this.osc('sine', f, t, 8.5, 0.02, 3, 3.5, null, { detune: 7 + j });
    });
    if (Math.random() < 0.6) this.chime(SA * 4 * pick(SCALE.slice(0, 6)), t + 2 + Math.random() * 4, 0.018);
    return 8;
  },
  rain(t, i) {
    const n = Math.random() < 0.4 ? 3 : 1;
    for (let k = 0; k < n; k++) this.chime(SA * 4 * pick(SCALE.slice(0, 7)), t + k * (0.15 + Math.random() * 0.3), 0.012 + Math.random() * 0.025);
    return 1.5 + Math.random() * 3.5;
  }
};
function updateMusicBtn() {
  const b = $('#tMusic'); if (!b) return;
  b.textContent = Music.playing ? '🎵 Music on' : '🔇 Music off';
  b.classList.toggle('on', Music.playing);
  b.title = Music.playing ? 'Turn music off' : 'Turn calming music on';
}
// Browsers only allow sound after you click something — start saved music on the first click.
function musicAutostart(e) {
  // a click on a music on/off button is handled by that button itself
  if (e && e.target && e.target.closest && e.target.closest('#tMusic, #mOnOff')) return;
  document.removeEventListener('pointerdown', musicAutostart, true);
  document.removeEventListener('keydown', musicAutostart, true);
  if (P.settings.music && !Music.playing) Music.start();
}
document.addEventListener('pointerdown', musicAutostart, true);
document.addEventListener('keydown', musicAutostart, true);

/* ---------- navigation ---------- */
let cleanup = null;
let current = 'home';
function go(view, arg) {
  if (cleanup) { try { cleanup(); } catch { } cleanup = null; }
  Speech.stop(); setKeys(null); actions({});
  current = view;
  const navV = ['learn', 'unit'].includes(view) ? 'course' : view.startsWith('g_') ? 'games' : view;
  $$('#nav button').forEach(b => b.classList.toggle('active', b.dataset.v === navV));
  (VIEWS[view] || VIEWS.home)(arg);
  main().scrollTop = 0;
  updateTop();
}
$$('#nav button').forEach(b => b.onclick = () => go(b.dataset.v));

/* =========================================================
   VIEWS
   ========================================================= */
const VIEWS = {};

/* ---------- HOME ---------- */
VIEWS.home = () => {
  const w = curWeek(), u = UNITS[w - 1];
  const ui = unitItems(w), lnU = ui.filter(learned).length, newLeft = ui.length - lnU;
  const due = dueItems().length;
  const all = filt(ITEMS), ln = all.filter(learned).length, ms = all.filter(mastered).length;
  const pool = all.filter(learned).length ? all.filter(learned) : ui;
  const wod = pool[dayNum(today()) % pool.length];
  const qg = ['quiz', 'match', 'rain', 'speed'];
  main().innerHTML = `
  <h1>Namaste! 🙏</h1>
  <p class="sub">Week ${w} of your 52-week Hindi year. Little and often wins.</p>
  <div class="grid4">
    <div class="card stat"><div class="n">🔥 ${liveStreak()}</div><div class="l">day streak</div></div>
    <div class="card stat"><div class="n">${ln}</div><div class="l">words & phrases learned (of ${all.length})</div></div>
    <div class="card stat"><div class="n">${ms}</div><div class="l">mastered (long-term memory)</div></div>
    <div class="card stat"><div class="n">${due}</div><div class="l">due for review</div></div>
  </div>
  <div class="card hero">
    <div class="big-em">${u.em}</div>
    <div>
      <div class="kicker">This week · Unit ${u.n} · ${esc(LEVELS[u.level].name)}</div>
      <h2>${esc(u.title)}</h2>
      <div class="bar"><i style="width:${ui.length ? lnU / ui.length * 100 : 0}%"></i></div>
      <div class="muted small">${lnU} of ${ui.length} learned</div>
      <div class="btns">
        ${newLeft ? `<button class="btn primary" data-act="learn">✨ Learn new words (${newLeft} left)</button>` : `<button class="btn primary" data-act="next">✅ Unit done — go to the next one</button>`}
        <button class="btn" data-act="unit">📖 Open unit</button>
        <button class="btn" data-act="practice">🎮 Practise this week</button>
      </div>
    </div>
  </div>
  <div class="cols2">
    <div class="card">
      <div class="kicker">Review</div>
      <h2>${due ? `${due} word${due > 1 ? 's' : ''} to refresh` : 'All caught up!'}</h2>
      <p class="muted">${due ? 'Reviewing at the right time moves words into long-term memory.' : 'Come back tomorrow — words return just before you forget them.'}</p>
      <div class="btns"><button class="btn ${due ? 'primary' : ''}" data-act="review" ${due ? '' : 'disabled'}>🔁 Start review</button></div>
    </div>
    <div class="card">
      <div class="kicker">Word of the day</div>
      <div style="display:flex;gap:14px;align-items:center;margin-top:6px">
        <div style="font-size:46px">${wod.em}</div>
        <div><div style="font-size:24px;font-weight:800;color:var(--accent2)">${esc(wod.r)}</div><div>${esc(wod.e)}</div></div>
        <button class="icon-btn" style="margin-left:auto" data-act="wod">🔊</button>
      </div>
      ${wod.hook ? `<div class="hook" style="margin-top:12px">💡 ${esc(wod.hook)}</div>` : ''}
    </div>
  </div>
  <h3>Quick games</h3>
  <div class="game-grid">${qg.map(gameTile).join('')}</div>`;
  actions({
    learn: () => go('learn', w), unit: () => go('unit', w), next: () => go('unit', Math.min(52, w + 1)),
    practice: () => { P.settings.scope = 'week'; save(); go('games'); },
    review: () => go('review'), wod: () => say(wod), game: id => startGame(id, P.settings.scope)
  });
  if (!ITEMS.some(learned)) setTimeout(() => toast('👋 Start with <b>Learn new words</b> — it introduces 8 words, then drills them.', 5000), 400);
};

/* ---------- COURSE ---------- */
VIEWS.course = () => {
  const w = curWeek();
  main().innerHTML = `<h1>Your Hindi year 🗺️</h1><p class="sub">52 units — one a week. Do them in order, or jump to anything you like.</p>` +
    LEVELS.map(lv => `<div class="level"><h3>${esc(lv.name)}</h3><div class="units">${lv.units.map(u => {
      const its = filt(u.items), l = its.filter(learned).length;
      return `<button class="unit ${u.n === w ? 'cur' : ''} ${l === its.length ? 'done' : ''}" data-act="u" data-arg="${u.n}">
        <span class="em">${u.em}</span><span class="wk">Week ${u.n}${u.n === w ? ' · this week' : ''}</span><span class="tt">${esc(u.title)}</span>
        <div class="bar" style="width:100%"><i style="width:${its.length ? l / its.length * 100 : 0}%"></i></div><span class="wk">${l}/${its.length} learned</span></button>`;
    }).join('')}</div></div>`).join('');
  actions({ u: n => go('unit', +n) });
};

/* ---------- UNIT ---------- */
function wordRow(it, extra = '') {
  const s = st(it), cls = !s || s.b < 1 ? '' : s.b >= 5 ? 'l2' : 'l1';
  return `<div class="wrow">
    <span class="dot ${cls}" title="${cls === 'l2' ? 'mastered' : cls ? 'learning' : 'new'}"></span>
    <span class="em">${it.em}</span><span class="r">${esc(it.r)}${it.loan ? ' <span class="loan" title="Hindi uses the English word — not quizzed">same in English</span>' : ''}</span><span class="e">${esc(it.e)}</span>
    <span class="tools">${extra}
      <button class="icon-btn" data-act="say" data-arg="${esc(it.id)}" title="Listen">🔊</button>
      <button class="icon-btn" data-act="slow" data-arg="${esc(it.id)}" title="Slowly">🐢</button>
      <button class="icon-btn" data-act="pic" data-arg="${esc(it.id)}" title="Photos">📷</button>
      <button class="icon-btn ${isStar(it) ? 'on' : ''}" data-act="star" data-arg="${esc(it.id)}" title="Save to phrasebook">⭐</button>
    </span>
    ${it.hook ? `<span class="hk">💡 ${esc(it.hook)}</span>` : ''}
    ${usageOf(it).length ? `<span class="hk" style="color:inherit">${usageBlock(it)}</span>` : ''}
  </div>`;
}
const rowActions = {
  exsay: a => sayExample(a),
  say: id => say(BYID[id]), slow: id => say(BYID[id], true), pic: id => openPhotos(BYID[id]),
  star: (id, b) => { const on = toggleStar(BYID[id]); b.classList.toggle('on', on); toast(on ? '⭐ Saved to phrasebook' : 'Removed from phrasebook', 1400); }
};
VIEWS.unit = n => {
  const u = UNITS[n - 1], its = unitItems(n), l = its.filter(learned).length;
  main().innerHTML = `
  <div class="kicker">Week ${u.n} · ${esc(LEVELS[u.level].name)}</div>
  <h1>${u.em} ${esc(u.title)}</h1>
  <div class="bar" style="max-width:420px"><i style="width:${its.length ? l / its.length * 100 : 0}%"></i></div>
  <p class="muted small">${l} of ${its.length} learned</p>
  ${u.tips.map(t => `<div class="tip">💡 ${esc(t)}</div>`).join('')}
  <div class="btns">
    <button class="btn primary" data-act="learn" ${l === its.length ? 'disabled' : ''}>✨ Learn new words</button>
    <button class="btn" data-act="flash">🃏 Flashcards</button>
    <button class="btn" data-act="quiz">❓ Quiz</button>
    <button class="btn" data-act="listen">🎧 Listening</button>
    <button class="btn" data-act="games">🎮 All games for this unit</button>
    <button class="btn" data-act="playall">▶️ Hear them all</button>
  </div>
  <div class="btns">
    ${n > 1 ? `<button class="btn small" data-act="go" data-arg="${n - 1}">← Week ${n - 1}</button>` : ''}
    ${n < 52 ? `<button class="btn small" data-act="go" data-arg="${n + 1}">Week ${n + 1} →</button>` : ''}
  </div>
  <div class="wlist">${its.map(it => wordRow(it)).join('')}</div>`;
  let playing = false;
  actions({
    ...rowActions,
    learn: () => go('learn', n), go: k => go('unit', +k),
    flash: () => startGame('flash', 'unit:' + n), quiz: () => startGame('quiz', 'unit:' + n), listen: () => startGame('listen', 'unit:' + n),
    games: () => { P.settings.scope = 'unit:' + n; save(); go('games'); },
    playall: async (a, b) => {
      if (playing) { playing = false; Speech.stop(); b.textContent = '▶️ Hear them all'; return; }
      playing = true; b.textContent = '⏹ Stop';
      for (const it of its) { if (!playing || current !== 'unit') break; if (!(await wordThenSentence(it))) break; await sleep(700); }
      playing = false; b.textContent = '▶️ Hear them all';
    }
  });
  cleanup = () => { playing = false; };
};

/* ---------- multiple-choice question (shared) ---------- */
function mcQuestion(box, it, mode, pool, done, opt = {}) {
  const key = mode === 'e2h' ? 'r' : 'e';
  const opts = shuffle([it, ...distractors(it, pool, 3, key)]);
  let prompt;
  if (mode === 'h2e') prompt = `<div class="q-label">What does this mean?</div><div class="q-em">${it.em}</div><div class="q-big">${esc(it.r)}</div>`;
  else if (mode === 'e2h') prompt = `<div class="q-label">How do you say this in Hindi?</div><div class="q-em">${it.em}</div><div class="q-big en">${esc(it.e)}</div>`;
  else prompt = `<div class="q-label">Listen — what did you hear?</div><button class="listen-btn" data-q="play">🔊</button>`;
  box.innerHTML = `<div class="q-prompt">${prompt}<div class="q-tools">
      ${mode !== 'listen' ? '<button class="icon-btn" data-q="play" title="Listen (R)">🔊</button>' : ''}
      <button class="icon-btn" data-q="slow" title="Slowly">🐢</button></div></div>
    <div class="opts">${opts.map((o, i) => `<button class="opt" data-i="${i}"><span class="k">${i + 1}</span>${esc(o[key])}</button>`).join('')}</div>
    <div class="feedback"></div>`;
  if (mode === 'listen' || (P.settings.autoplay && mode === 'h2e' && !opt.quiet)) say(it);
  let answered = false, finished = false;
  const finish = ok => { if (finished) return; finished = true; done(ok); };
  const answer = i => {
    if (answered) return; answered = true;
    const ok = opts[i] === it;
    const btns = $$('.opt', box);
    btns.forEach((b, j) => { if (opts[j] === it) b.classList.add('right'); else if (j === i) b.classList.add('wrong'); });
    if (opt.onAnswer) opt.onAnswer(ok);
    if (ok) {
      if (mode !== 'h2e' && !opt.fast) say(it);
      $('.feedback', box).innerHTML = opt.fast ? '' : `<div class="fb ok">✓ <b>${esc(it.r)}</b> = ${esc(it.e)}</div>`;
      setTimeout(() => finish(true), opt.fast ? 250 : 900);
    } else {
      if (opt.fast) { setTimeout(() => finish(false), 600); return; }
      say(it);
      $('.feedback', box).innerHTML = `<div class="fb no">✗ <b>${esc(it.r)}</b> = ${esc(it.e)}${it.hook ? `<br>💡 ${esc(it.hook)}` : ''}${usageBlock(it, 1, 'data-q')}</div>
        <div class="btns"><button class="btn primary" data-q="next">Continue ↵</button></div>`;
    }
  };
  box.onclick = e => {
    const o = e.target.closest('.opt'); if (o) return answer(+o.dataset.i);
    const q = e.target.closest('[data-q]'); if (!q) return;
    if (q.dataset.q === 'play') say(it); else if (q.dataset.q === 'slow') say(it, true); else if (q.dataset.q === 'next') finish(false);
    else if (q.dataset.q === 'exsay') sayExample(q.dataset.arg);
  };
  setKeys(e => {
    if (/^[1-4]$/.test(e.key) && !answered) answer(+e.key - 1);
    else if (e.key === 'Enter' && answered) finish(false);
    else if (e.key.toLowerCase() === 'r') say(it);
  });
}

/* ---------- session runner (learn drills, review, quiz, listening) ---------- */
function runSession({ title, queue, pool, onAnswer, onEnd, requeue = true }) {
  let i = 0, right = 0, wrong = 0;
  const total0 = queue.length;
  main().innerHTML = `<div class="session"><div class="sess-head"><button class="x" data-act="quit" title="Quit">✕</button>
    <div class="bar"><i id="sbar" style="width:0"></i></div><span class="muted small" id="scount"></span></div>
    <div class="kicker">${esc(title)}</div><div id="qbox"></div></div>`;
  actions({ quit: () => onEnd({ right, wrong, quit: true }) });
  const next = () => {
    if (i >= queue.length) { setKeys(null); return onEnd({ right, wrong }); }
    $('#sbar').style.width = (i / queue.length * 100) + '%';
    $('#scount').textContent = `${Math.min(i + 1, queue.length)} / ${queue.length}`;
    const q = queue[i];
    mcQuestion($('#qbox'), q.it, q.mode, pool, ok => {
      i++; next();
    }, {
      onAnswer: ok => {
        if (ok) right++; else wrong++;
        onAnswer(q.it, ok, q);
        if (!ok && requeue && queue.length < total0 * 2) {
          const modes = ['h2e', 'e2h', 'listen'].filter(m => m !== q.mode);
          queue.splice(Math.min(queue.length, i + 3), 0, { it: q.it, mode: pick(modes), again: true });
        }
      }
    });
  };
  next();
}
function endScreen({ emoji = '🎉', title, score, unit = '', lines = [], gameId, lowerBetter = false, again, back }) {
  let best = '';
  if (gameId && score != null) {
    const prev = P.best[gameId];
    const isBest = prev == null || (lowerBetter ? score < prev : score > prev);
    if (isBest) { P.best[gameId] = score; save(); if (prev != null) { burst(); best = '🏆 New best!'; } }
    else best = `Best: ${prev}${unit}`;
  }
  setKeys(e => { if (e.key === 'Enter' && again) again(); });
  main().innerHTML = `<div class="session"><div class="card endbox">
    <div class="big">${emoji}</div><h1>${esc(title)}</h1>
    ${score != null ? `<div class="score">${score}${unit}</div>` : ''}
    ${best ? `<p class="kicker">${best}</p>` : ''}
    ${lines.map(l => `<p class="muted">${l}</p>`).join('')}
    <div class="btns" style="justify-content:center">
      ${again ? '<button class="btn primary" data-act="again">🔁 Play again ↵</button>' : ''}
      <button class="btn" data-act="back">← Back</button>
    </div></div></div>`;
  actions({ again: () => again(), back: () => (back ? back() : go('games')) });
}

/* ---------- LEARN (new words) ---------- */
VIEWS.learn = n => {
  const u = UNITS[n - 1];
  const fresh = unitItems(n).filter(it => !learned(it)).slice(0, 8);
  if (!fresh.length) {
    main().innerHTML = `<div class="session"><div class="card endbox"><div class="big">✅</div><h1>You've learned every word in this unit!</h1>
      <p class="muted">Keep them fresh with games and reviews, or move on.</p>
      <div class="btns" style="justify-content:center"><button class="btn primary" data-act="next">Next unit →</button><button class="btn" data-act="games">🎮 Practise</button></div></div></div>`;
    actions({ next: () => go('unit', Math.min(52, n + 1)), games: () => { P.settings.scope = 'unit:' + n; save(); go('games'); } });
    return;
  }
  const c1 = fresh.slice(0, 4), c2 = fresh.slice(4);
  const drill = (items0, extra0 = []) => { const items = quizzable(items0), extra = quizzable(extra0); return shuffle([
    ...items.map(it => ({ it, mode: 'h2e' })), ...items.map(it => ({ it, mode: 'e2h' })),
    ...items.map(it => ({ it, mode: 'listen' })), ...extra.map(it => ({ it, mode: pick(['h2e', 'e2h', 'listen']) }))
  ]).sort((a, b) => ({ h2e: 0, listen: 1, e2h: 2 }[a.mode] - { h2e: 0, listen: 1, e2h: 2 }[b.mode])); };
  const phases = [{ t: 'intro', items: c1 }, { t: 'drill', items: c1 }];
  if (c2.length) phases.push({ t: 'intro', items: c2 }, { t: 'drill', items: c2, extra: c1 });
  let p = 0, totalRight = 0, totalWrong = 0;
  const pool = unitItems(n);

  const runPhase = () => {
    if (p >= phases.length) return finishLearn();
    const ph = phases[p];
    if (ph.t === 'intro') intro(ph.items, () => { p++; runPhase(); });
    else if (!drill(ph.items, ph.extra || []).length) { p++; runPhase(); }
    else runSession({
      title: `Practise · ${u.title}`, queue: drill(ph.items, ph.extra || []), pool: quizzable(pool),
      onAnswer: (it, ok) => { award(ok ? 2 : 0, ok); },
      onEnd: r => { totalRight += r.right; totalWrong += r.wrong; if (r.quit) return go('unit', n); p++; runPhase(); }
    });
  };
  const intro = (items, done) => {
    let i = 0;
    const show = () => {
      const it = items[i];
      main().innerHTML = `<div class="session"><div class="sess-head"><button class="x" data-act="quit">✕</button>
        <div class="bar"><i style="width:${(i + 1) / items.length * 100}%"></i></div><span class="muted small">New word ${i + 1} / ${items.length}</span></div>
        <div class="learn-card">
          <div class="lc-em">${it.em}</div><div class="lc-r">${esc(it.r)}</div><div class="lc-e">${esc(it.e)}</div>
          ${it.loan ? `<div class="hook">🎁 Free word! Hindi uses this word too — just say it with a Hindi accent. It won't be in quizzes.</div>` : it.hook ? `<div class="hook">💡 ${esc(it.hook)}</div>` : ''}
          ${usageBlock(it)}
          <div class="lc-tools">
            <button class="icon-btn" data-act="say" title="Listen (R)">🔊</button>
            <button class="icon-btn" data-act="slow" title="Slowly">🐢</button>
            <button class="icon-btn" data-act="pic" title="See photos">📷</button>
            <button class="icon-btn ${isStar(it) ? 'on' : ''}" data-act="star" title="Save">⭐</button>
          </div>
          <p class="muted small" style="margin-top:16px">Say it out loud 2–3 times. Copy the voice.</p>
        </div>
        <div class="nav-row"><button class="btn" data-act="prev" ${i ? '' : 'disabled'}>← Back</button>
        <button class="btn primary" data-act="nextw">${i < items.length - 1 ? 'Next word →' : 'Practise these! →'}</button></div></div>`;
      if (P.settings.autoplay) wordThenSentence(it);
    };
    actions({
      quit: () => go('unit', n), exsay: a => sayExample(a),
      say: () => wordThenSentence(items[i]), slow: () => say(items[i], true), pic: () => openPhotos(items[i]),
      star: (a, b) => b.classList.toggle('on', toggleStar(items[i])),
      prev: () => { if (i > 0) { i--; show(); } },
      nextw: () => { if (i < items.length - 1) { i++; show(); } else done(); }
    });
    setKeys(e => {
      if (e.key === 'Enter' || e.key === 'ArrowRight' || e.key === ' ') { e.preventDefault(); actionMap.nextw(); }
      else if (e.key === 'ArrowLeft') actionMap.prev();
      else if (e.key.toLowerCase() === 'r') say(items[i]);
    });
    show();
  };
  const finishLearn = () => {
    for (const it of fresh) { const s = P.items[it.id] || (P.items[it.id] = { b: 0, due: 0, r: 0, w: 0 }); if (s.b < 1) s.b = 1; s.due = Date.now() + DAY; }
    award(fresh.length * 5, null); burst();
    const left = unitItems(n).filter(it => !learned(it)).length;
    endScreen({
      emoji: '🌟', title: `${fresh.length} new words learned!`, lines: [`${totalRight} correct answers. These words will come back tomorrow in your review.`, left ? `${left} new words left in this unit.` : 'Unit complete — amazing work!'],
      again: left ? () => go('learn', n) : null, back: () => go('unit', n)
    });
    if (left) $('[data-act="again"]').textContent = '✨ Learn the next words ↵';
  };
  runPhase();
};

/* ---------- REVIEW ---------- */
VIEWS.review = () => {
  const due = dueItems().slice(0, 30);
  if (!due.length) {
    const nextDue = filt(ITEMS.filter(learned)).map(it => st(it).due).sort((a, b) => a - b)[0];
    main().innerHTML = `<div class="session"><div class="card endbox"><div class="big">😌</div><h1>Nothing to review right now</h1>
      <p class="muted">${nextDue ? `Next review: ${new Date(nextDue).toLocaleString([], { weekday: 'long', hour: '2-digit', minute: '2-digit' })}` : 'Learn some words first — they show up here when they need refreshing.'}</p>
      <div class="btns" style="justify-content:center"><button class="btn primary" data-act="learn">✨ Learn new words</button><button class="btn" data-act="games">🎮 Play a game</button></div></div></div>`;
    actions({ learn: () => go('learn', firstUnfinished()), games: () => go('games') });
    return;
  }
  const graded = new Set();
  runSession({
    title: 'Review', pool: filt(ITEMS.filter(learned)),
    queue: due.map(it => ({ it, mode: pick(['h2e', 'e2h', 'listen']) })),
    onAnswer: (it, ok) => { if (!graded.has(it.id) || !ok) grade(it, ok); graded.add(it.id); award(ok ? 3 : 0, ok); },
    onEnd: r => {
      if (r.quit) return go('home');
      endScreen({ emoji: '🧠', title: 'Review done!', lines: [`${r.right} right · ${r.wrong} to work on. Words you missed will come back soon.`], again: dueItems().length ? () => go('review') : null, back: () => go('home') });
    }
  });
};
function firstUnfinished() {
  const w = curWeek();
  if (unitItems(w).some(it => !learned(it))) return w;
  for (let n = 1; n <= 52; n++) if (unitItems(n).some(it => !learned(it))) return n;
  return w;
}

/* =========================================================
   GAMES
   ========================================================= */
const GAMES = {
  flash: { e: '🃏', n: 'Flashcards', d: 'Flip cards and rate yourself. Hard words come back sooner.', min: 1 },
  quiz: { e: '❓', n: 'Quick Quiz', d: '15 multiple-choice questions, both directions.', min: 4 },
  listen: { e: '🎧', n: 'Listening', d: 'Hear Hindi, pick the meaning. Trains your ear.', min: 4 },
  match: { e: '🔗', n: 'Match Pairs', d: 'Join Hindi to English as fast as you can.', min: 5 },
  memory: { e: '🧠', n: 'Memory Flip', d: 'Find matching pairs hidden under the cards.', min: 6 },
  builder: { e: '🧩', n: 'Sentence Builder', d: 'Put the scrambled words in the right order.', min: 3, need: 'sent' },
  gap: { e: '🕳️', n: 'Fill the Gap', d: 'One word is missing from a sentence. Which one?', min: 4, need: 'sent' },
  typeit: { e: '⌨️', n: 'Type It', d: 'See the English, type the Hindi. Spelling is forgiving.', min: 3 },
  speed: { e: '⚡', n: 'Speed Round', d: '60 seconds. How many can you get right?', min: 4 },
  rain: { e: '🌧️', n: 'Word Rain', d: 'Catch falling words before they hit the ground.', min: 4 },
  truefalse: { e: '⚖️', n: 'True or False', d: 'Is the translation right? Quick — 45 seconds!', min: 4 },
  hangman: { e: '🪔', n: 'Word Guess', d: 'Guess the Hindi word letter by letter before the lamps go out.', min: 2, need: 'single' }
};
const sentences = pool => pool.filter(it => it.words.length >= 3 && it.words.length <= 9 && !it.r.includes('...'));
const singles = pool => pool.filter(it => it.words.length === 1 && /^[a-z]{3,10}$/i.test(it.r));
function gameTile(id) {
  const g = GAMES[id], b = P.best[id];
  return `<button class="gtile" data-act="game" data-arg="${id}"><span class="ge">${g.e}</span><span class="gn">${g.n}</span><span class="gd">${g.d}</span>
    <span class="gb">${b != null ? `Best: ${b}${id === 'match' ? 's' : id === 'memory' ? ' moves' : ''}` : 'Not played yet'}</span></button>`;
}
VIEWS.games = () => {
  const sc = P.settings.scope;
  const nLearned = filt(ITEMS.filter(learned)).length;
  main().innerHTML = `<h1>Games 🎮</h1><p class="sub">Every game feeds your memory — wrong answers come back in your reviews.</p>
    <div class="scope card"><b>Words to use:</b>
      <select id="scope">
        <option value="auto">Smart pick (learned words, or this week's)</option>
        <option value="learned">Words I've learned (${nLearned})</option>
        <option value="week">Everything up to this week (units 1–${curWeek()})</option>
        <option value="stars">My phrasebook (${P.stars.length})</option>
        <option value="all">The whole course (${filt(ITEMS).length})</option>
        ${UNITS.map(u => `<option value="unit:${u.n}">Unit ${u.n}: ${esc(u.title)}</option>`).join('')}
      </select><span class="muted small" id="scN"></span></div>
    <div class="game-grid">${Object.keys(GAMES).map(gameTile).join('')}</div>`;
  const sel = $('#scope'); sel.value = sc; if (sel.value !== sc) sel.value = 'auto';
  const upd = () => { P.settings.scope = sel.value; save(); $('#scN').textContent = `${getPool(sel.value).length} words`; };
  sel.onchange = upd; upd();
  actions({ game: id => startGame(id, P.settings.scope) });
};
function startGame(id, scope) {
  const g = GAMES[id];
  let pool = getPool(scope || 'auto');
  if (g.need === 'sent' && sentences(pool).length < g.min) pool = getPool('week');
  if (g.need === 'sent' && sentences(pool).length < g.min) pool = quizzable(filt(ITEMS));
  if (g.need === 'single' && singles(pool).length < g.min) pool = getPool('week');
  if (pool.length < g.min) pool = getPool('week');
  if (pool.length < Math.max(g.min, 4)) pool = quizzable(filt(UNITS.slice(0, 3).flatMap(u => u.items)));
  go('g_' + id, pool);
}
const gameHead = (title, extra = '') => `<div class="session"><div class="sess-head"><button class="x" data-act="quit" title="Quit">✕</button><b>${title}</b><span style="flex:1"></span>${extra}</div>`;
const quitTo = () => actions({ quit: () => go('games') });

/* --- Flashcards --- */
VIEWS.g_flash = pool => {
  const deck = [...shuffle(pool.filter(isDue)), ...shuffle(pool.filter(i => !learned(i))), ...shuffle(pool.filter(i => learned(i) && !isDue(i)))].slice(0, 20);
  let i = 0, flipped = false, good = 0, again = 0; const total = deck.length;
  const dir = () => P.settings.flashDir;
  const show = () => {
    if (i >= deck.length) return endScreen({ emoji: '🃏', title: 'Deck finished!', lines: [`${good} known · ${again} to practise more`], again: () => go('g_flash', pool) });
    const it = deck[i]; flipped = false;
    const front = dir() === 'h' ? `<div class="lc-r">${esc(it.r)}</div>` : `<div class="lc-e" style="font-size:28px">${esc(it.e)}</div>`;
    main().innerHTML = gameHead('🃏 Flashcards', `<button class="btn small" data-act="dir">${dir() === 'h' ? 'Hindi first' : 'English first'} ⇄</button>`) + `
      <div class="bar"><i style="width:${i / deck.length * 100}%"></i></div><p class="muted small">${Math.min(i + 1, total)} / ${deck.length}</p>
      <div class="learn-card" data-act="flip" style="cursor:pointer;min-height:330px">
        <div class="lc-em">${it.em}</div>${front}
        <div id="back" style="display:none">${dir() === 'h' ? `<div class="lc-e">${esc(it.e)}</div>` : `<div class="lc-r">${esc(it.r)}</div>`}${it.hook ? `<div class="hook">💡 ${esc(it.hook)}</div>` : ''}${usageBlock(it)}</div>
        <p class="muted small" id="fliphint" style="margin-top:20px">Click or press Space to flip</p>
      </div>
      <div class="btns" id="rate" style="justify-content:center;visibility:hidden">
        <button class="btn" data-act="rate" data-arg="0">😵 Again (1)</button>
        <button class="btn" data-act="rate" data-arg="1">🙂 Good (2)</button>
        <button class="btn primary" data-act="rate" data-arg="2">😎 Easy (3)</button>
        <button class="icon-btn" data-act="say">🔊</button>
      </div></div>`;
    if (dir() === 'h' && P.settings.autoplay) say(it);
  };
  const flip = () => { if (flipped) return; flipped = true; $('#back').style.display = ''; $('#fliphint').style.display = 'none'; $('#rate').style.visibility = 'visible'; say(deck[i]); };
  const rate = v => {
    if (!flipped) return; const it = deck[i];
    if (v === 0) { again++; grade(it, false); award(0, false); deck.splice(Math.min(deck.length, i + 4), 0, it); }
    else { good++; grade(it, true, v === 2); award(v === 2 ? 3 : 2, true); }
    i++; show();
  };
  actions({ quit: () => go('games'), exsay: a => sayExample(a), flip, rate: v => rate(+v), say: () => say(deck[i]), dir: () => { P.settings.flashDir = dir() === 'h' ? 'e' : 'h'; save(); show(); } });
  setKeys(e => { if (e.key === ' ') { e.preventDefault(); flip(); } else if (/^[123]$/.test(e.key)) rate(+e.key - 1); else if (e.key.toLowerCase() === 'r') say(deck[i]); });
  show();
};

/* --- Quiz & Listening --- */
function mcGame(id, title, pool, modes, n = 15) {
  const items = shuffle(pool).slice(0, n);
  runSession({
    title, pool, requeue: false,
    queue: items.map(it => ({ it, mode: pick(modes) })),
    onAnswer: (it, ok) => { grade(it, ok); award(ok ? 2 : 0, ok); },
    onEnd: r => { if (r.quit) return go('games'); endScreen({ emoji: r.right >= items.length * 0.8 ? '🏆' : '💪', title: `${title} complete`, score: r.right, unit: `/${items.length}`, gameId: id, again: () => go('g_' + id, pool) }); }
  });
}
VIEWS.g_quiz = pool => mcGame('quiz', '❓ Quick Quiz', pool, ['h2e', 'e2h']);
VIEWS.g_listen = pool => mcGame('listen', '🎧 Listening', pool, ['listen']);

/* --- Match pairs --- */
VIEWS.g_match = pool => {
  let round = 0, mistakes = 0; const rounds = 3, t0 = Date.now();
  const play = () => {
    if (round >= rounds) {
      const secs = Math.round((Date.now() - t0) / 1000) + mistakes * 3;
      return endScreen({ emoji: '🔗', title: 'All matched!', score: secs, unit: 's', lowerBetter: true, gameId: 'match', lines: [`${mistakes} mistake${mistakes === 1 ? '' : 's'} (+3s each)`], again: () => go('g_match', pool) });
    }
    const set = []; const seenE = new Set(), seenR = new Set();
    for (const it of shuffle(pool)) { if (set.length >= 5) break; if (seenE.has(it.e) || seenR.has(it.r)) continue; seenE.add(it.e); seenR.add(it.r); set.push(it); }
    const L = shuffle(set), R = shuffle(set); let selL = null, left = set.length;
    main().innerHTML = gameHead(`🔗 Match Pairs · round ${round + 1}/${rounds}`, `<span class="muted" id="mt"></span>`) + `
      <div class="pairs"><div class="col">${L.map((it, i) => `<button class="pbtn" data-act="l" data-arg="${i}">${esc(it.r)}</button>`).join('')}</div>
      <div class="col">${R.map((it, i) => `<button class="pbtn" data-act="r" data-arg="${i}">${it.em} ${esc(it.e)}</button>`).join('')}</div></div></div>`;
    actions({
      quit: () => go('games'),
      l: (i, b) => { $$('.pbtn').forEach(x => x.classList.remove('sel')); selL = +i; b.classList.add('sel'); say(L[selL]); },
      r: (i, b) => {
        if (selL == null) return;
        const lb = $$('.pairs .col')[0].children[selL];
        if (L[selL] === R[+i]) { lb.classList.add('gone'); b.classList.add('gone'); award(2, true); grade(R[+i], true); selL = null; if (--left === 0) { round++; setTimeout(play, 400); } }
        else { mistakes++; b.classList.add('shake'); lb.classList.add('shake'); grade(L[selL], false); award(0, false); setTimeout(() => { b.classList.remove('shake'); lb.classList.remove('shake'); }, 400); }
      }
    });
  };
  const tick = setInterval(() => { const m = $('#mt'); if (m) m.textContent = `⏱ ${Math.round((Date.now() - t0) / 1000)}s`; }, 500);
  cleanup = () => clearInterval(tick);
  play();
};

/* --- Memory flip --- */
VIEWS.g_memory = pool => {
  const set = []; const seen = new Set();
  for (const it of shuffle(pool)) { if (set.length >= 6) break; if (seen.has(it.e) || seen.has(it.r)) continue; seen.add(it.e); seen.add(it.r); set.push(it); }
  const cards = shuffle([...set.map(it => ({ it, side: 'r' })), ...set.map(it => ({ it, side: 'e' }))]);
  let open = [], moves = 0, found = 0, lock = false;
  main().innerHTML = gameHead('🧠 Memory Flip', `<span class="muted" id="mv">Moves: 0</span>`) + `
    <div class="mem">${cards.map((c, i) => `<button class="mcard" data-act="c" data-arg="${i}"><span class="back">🪔</span></button>`).join('')}</div></div>`;
  const face = c => c.side === 'r' ? `<b style="font-size:19px;color:var(--accent2)">${esc(c.it.r)}</b>` : `<span>${c.it.em}<br>${esc(c.it.e)}</span>`;
  actions({
    quit: () => go('games'),
    c: (i, b) => {
      i = +i; const c = cards[i];
      if (lock || c.done || open.includes(i)) return;
      b.classList.add('open'); b.innerHTML = face(c); open.push(i);
      if (c.side === 'r') say(c.it);
      if (open.length === 2) {
        moves++; $('#mv').textContent = `Moves: ${moves}`;
        const [a, d] = open.map(k => cards[k]);
        if (a.it === d.it && a.side !== d.side) {
          a.done = d.done = true; open.forEach(k => { const el = $$('.mcard')[k]; el.classList.remove('open'); el.classList.add('done'); });
          open = []; found++; award(2, true); grade(a.it, true);
          if (found === set.length) setTimeout(() => endScreen({ emoji: '🧠', title: 'Memory master!', score: moves, unit: ' moves', lowerBetter: true, gameId: 'memory', again: () => go('g_memory', pool) }), 700);
        } else {
          lock = true;
          setTimeout(() => { open.forEach(k => { const el = $$('.mcard')[k]; if (el) { el.classList.remove('open'); el.innerHTML = '<span class="back">🪔</span>'; } }); open = []; lock = false; }, 1100);
        }
      }
    }
  });
};

/* --- Sentence builder --- */
VIEWS.g_builder = pool => {
  const items = shuffle(sentences(pool)).slice(0, 10); let i = 0, score = 0;
  const show = () => {
    if (i >= items.length) return endScreen({ emoji: '🧩', title: 'Sentences built!', score, unit: `/${items.length}`, gameId: 'builder', again: () => go('g_builder', pool) });
    const it = items[i]; let bank = shuffle(it.words.map((w, k) => ({ w, k })));
    if (bank.map(x => x.w).join(' ') === it.words.join(' ') && bank.length > 1) bank.reverse();
    let ans = [], checked = false;
    const render = () => {
      main().innerHTML = gameHead(`🧩 Sentence Builder · ${i + 1}/${items.length}`, `<span class="muted">Score ${score}</span>`) + `
        <div class="q-prompt"><div class="q-label">Build this in Hindi:</div><div class="q-em">${it.em}</div><div class="q-big en">${esc(it.e)}</div>
        <div class="q-tools"><button class="icon-btn" data-act="hint" title="Hear it">🔊</button></div></div>
        <div class="chips answer-line">${ans.map((x, k) => `<button class="chipw" data-act="un" data-arg="${k}">${esc(x.w)}</button>`).join('') || '<span class="muted">Tap the words below in order…</span>'}</div>
        <div class="chips">${bank.map((x, k) => `<button class="chipw" data-act="add" data-arg="${k}">${esc(x.w)}</button>`).join('')}</div>
        <div class="feedback" id="fb"></div>
        <div class="btns"><button class="btn primary" data-act="check" ${ans.length === it.words.length && !checked ? '' : 'disabled'}>Check ↵</button><button class="btn" data-act="clear">Clear</button></div></div>`;
    };
    actions({
      quit: () => go('games'), hint: () => say(it),
      add: k => { if (checked) return; ans.push(bank.splice(+k, 1)[0]); render(); },
      un: k => { if (checked) return; bank.push(ans.splice(+k, 1)[0]); render(); },
      clear: () => { if (checked) return; bank = shuffle([...bank, ...ans]); ans = []; render(); },
      check: () => {
        if (checked) { i++; return show(); }
        checked = true;
        const ok = ans.map(x => x.w).join(' ') === it.words.join(' ');
        if (ok) score++;
        grade(it, ok); award(ok ? 4 : 0, ok); say(it);
        render();
        $('#fb').innerHTML = `<div class="fb ${ok ? 'ok' : 'no'}">${ok ? '✓ Perfect!' : '✗ Correct order:'} <b>${esc(it.r)}</b>${!ok && it.hook ? `<br>💡 ${esc(it.hook)}` : ''}</div>`;
        const cb = $('[data-act="check"]'); cb.disabled = false; cb.textContent = 'Next →';
      }
    });
    setKeys(e => { if (e.key === 'Enter') { const b = $('[data-act="check"]'); if (b && !b.disabled) actionMap.check(); } });
    render();
  };
  show();
};

/* --- Fill the gap --- */
const SMALL = new Set(['hai', 'hain', 'hoon', 'ho', 'ka', 'ki', 'ke', 'se', 'mein', 'par', 'ko', 'toh', 'na', 'ek']);
VIEWS.g_gap = pool => {
  const items = shuffle(sentences(pool)).slice(0, 10); let i = 0, score = 0;
  const wordBank = [...new Set(sentences(pool.length > 30 ? pool : quizzable(filt(ITEMS))).flatMap(x => x.words))];
  const show = () => {
    if (i >= items.length) return endScreen({ emoji: '🕳️', title: 'Gaps filled!', score, unit: `/${items.length}`, gameId: 'gap', again: () => go('g_gap', pool) });
    const it = items[i];
    const cand = it.words.map((w, k) => k).filter(k => !SMALL.has(it.words[k].toLowerCase()) && it.words[k].length > 2);
    const k = cand.length ? pick(cand) : rand(it.words.length);
    const answer = it.words[k];
    const others = shuffle(wordBank.filter(w => w.toLowerCase() !== answer.toLowerCase() && !it.words.includes(w))).slice(0, 3);
    const opts = shuffle([answer, ...others]);
    const shown = it.words.map((w, j) => j === k ? '<span style="border-bottom:3px solid var(--accent);padding:0 26px"> </span>' : esc(w)).join(' ');
    main().innerHTML = gameHead(`🕳️ Fill the Gap · ${i + 1}/${items.length}`, `<span class="muted">Score ${score}</span>`) + `
      <div class="q-prompt"><div class="q-label">${it.em} ${esc(it.e)}</div><div class="q-big">${shown}</div></div>
      <div class="opts">${opts.map((o, j) => `<button class="opt" data-act="o" data-arg="${j}"><span class="k">${j + 1}</span>${esc(o)}</button>`).join('')}</div>
      <div class="feedback" id="fb"></div></div>`;
    let done = false;
    const choose = j => {
      if (done) return; done = true;
      const ok = opts[j] === answer; if (ok) score++;
      $$('.opt').forEach((b, x) => { if (opts[x] === answer) b.classList.add('right'); else if (x === j) b.classList.add('wrong'); });
      grade(it, ok); award(ok ? 3 : 0, ok); say(it);
      $('#fb').innerHTML = `<div class="fb ${ok ? 'ok' : 'no'}"><b>${esc(it.r)}</b> — ${esc(it.e)}</div><div class="btns"><button class="btn primary" data-act="next">Next ↵</button></div>`;
    };
    actions({ quit: () => go('games'), o: j => choose(+j), next: () => { i++; show(); } });
    setKeys(e => { if (/^[1-4]$/.test(e.key)) choose(+e.key - 1); else if (e.key === 'Enter' && done) { i++; show(); } });
  };
  show();
};

/* --- Type it --- */
function norm(s) {
  return s.toLowerCase().replace(/\.\.\./g, ' ').replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/w/g, 'v').replace(/z/g, 'j').replace(/q/g, 'k').replace(/ph/g, 'f')
    .replace(/ee/g, 'i').replace(/oo/g, 'u').replace(/aa/g, 'a')
    .replace(/([a-z])\1+/g, '$1').replace(/([aeiou])n\b/g, '$1').replace(/h\b/g, '');
}
function lev(a, b) {
  const m = a.length, n = b.length; const d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 1; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[m][n];
}
function checkTyped(typed, it) {
  const a = norm(typed), b = norm(it.r);
  if (!a) return 0;
  if (a === b) return 2;
  const dist = lev(a, b);
  return dist <= (b.length <= 5 ? 1 : b.length <= 12 ? 2 : 3) ? 1 : 0;
}
VIEWS.g_typeit = pool => {
  const items = shuffle(pool.filter(it => !it.r.includes('...') && it.words.length <= 5)).slice(0, 12); let i = 0, score = 0;
  const show = () => {
    if (i >= items.length) return endScreen({ emoji: '⌨️', title: 'Typing done!', score, unit: `/${items.length}`, gameId: 'typeit', again: () => go('g_typeit', pool) });
    const it = items[i]; let hint = 0, done = false;
    main().innerHTML = gameHead(`⌨️ Type It · ${i + 1}/${items.length}`, `<span class="muted">Score ${score}</span>`) + `
      <div class="q-prompt"><div class="q-label">Type this in Hindi (English letters):</div><div class="q-em">${it.em}</div><div class="q-big en">${esc(it.e)}</div>
      <div class="q-tools"><button class="btn small" data-act="say">🔊 Hear it</button><button class="btn small" data-act="hint">💡 Hint</button></div><div id="hintt" class="muted" style="margin-top:8px;font-size:20px;letter-spacing:.1em"></div></div>
      <div class="typebox"><input id="ti" autocomplete="off" spellcheck="false" placeholder="type here…" data-keys="1"><button class="btn primary" data-act="check">Check ↵</button></div>
      <div class="feedback" id="fb"></div></div>`;
    const inp = $('#ti'); inp.focus();
    const check = () => {
      if (done) { i++; return show(); }
      const res = checkTyped(inp.value, it); done = true; inp.disabled = true;
      const ok = res > 0; if (ok) score++;
      grade(it, ok); award(ok ? (hint ? 2 : 4) : 0, ok); say(it);
      $('#fb').innerHTML = `<div class="fb ${ok ? 'ok' : 'no'}">${res === 2 ? '✓ Perfect!' : res === 1 ? '✓ Close enough! Exact spelling:' : '✗ The answer is'} <b>${esc(it.r)}</b>${!ok && it.hook ? `<br>💡 ${esc(it.hook)}` : ''}</div>`;
      $('[data-act="check"]').textContent = 'Next →';
    };
    actions({
      quit: () => go('games'), say: () => say(it), check,
      hint: () => { hint++; const w = it.r; $('#hintt').textContent = w.split('').map((c, k) => /[a-z]/i.test(c) && k >= hint * 2 ? '_' : c).join(''); inp.focus(); }
    });
    setKeys(e => { if (e.key === 'Enter') check(); });
  };
  show();
};

/* --- Speed round --- */
VIEWS.g_speed = pool => {
  const LIMIT = 60; let score = 0, wrong = 0, end = Date.now() + LIMIT * 1000, over = false;
  main().innerHTML = gameHead('⚡ Speed Round', `<b id="sc">0</b>`) + `<div class="timer"><i id="tm" style="width:100%"></i></div><div id="qbox"></div></div>`;
  const finish = () => { if (over) return; over = true; clearInterval(tick); endScreen({ emoji: '⚡', title: "Time's up!", score, gameId: 'speed', lines: [`${wrong} wrong`], again: () => go('g_speed', pool) }); };
  const tick = setInterval(() => { const left = end - Date.now(); const t = $('#tm'); if (t) t.style.width = Math.max(0, left / (LIMIT * 10)) + '%'; if (left <= 0) finish(); }, 200);
  cleanup = () => { clearInterval(tick); over = true; };
  quitTo();
  const next = () => {
    if (over) return;
    const it = pick(pool);
    mcQuestion($('#qbox'), it, pick(['h2e', 'e2h']), pool, () => next(), {
      fast: true, quiet: true,
      onAnswer: ok => { if (ok) { score++; $('#sc').textContent = score; award(1, true); } else { wrong++; grade(it, false); award(0, false); } }
    });
  };
  next();
};

/* --- Word rain --- */
VIEWS.g_rain = pool => {
  let lives = 3, score = 0, speed = 38, y = 0, cur = null, opts = [], raf = 0, last = 0, over = false;
  main().innerHTML = gameHead('🌧️ Word Rain', `<span id="hud"></span>`) + `
    <div class="rain-field" id="field"><div class="drop" id="drop"></div><div class="ground"></div></div>
    <div class="opts" id="ro"></div><p class="muted small center">Click the Hindi word (or press 1–4) before the English word lands.</p></div>`;
  const hud = () => { if (over || !$('#hud')) return; $('#hud').innerHTML = `${'❤️'.repeat(lives)}${'🖤'.repeat(3 - lives)} &nbsp; <b>${score}</b>`; };
  const next = () => {
    cur = pick(pool); y = 0;
    opts = shuffle([cur, ...distractors(cur, pool, 3, 'r')]);
    $('#drop').innerHTML = `${cur.em} ${esc(cur.e)}`;
    $('#ro').innerHTML = opts.map((o, i) => `<button class="opt" data-act="o" data-arg="${i}"><span class="k">${i + 1}</span>${esc(o.r)}</button>`).join('');
  };
  const lose = () => {
    lives--; hud(); grade(cur, false); award(0, false);
    toast(`💧 ${esc(cur.e)} = <b>${esc(cur.r)}</b>`, 2200); say(cur);
    $('#field').classList.add('shake'); setTimeout(() => $('#field') && $('#field').classList.remove('shake'), 400);
    if (lives <= 0) return finish();
    next();
  };
  const finish = () => { over = true; cancelAnimationFrame(raf); endScreen({ emoji: '🌧️', title: 'Game over', score, gameId: 'rain', again: () => go('g_rain', pool) }); };
  const loop = t => {
    if (over) return;
    const dt = last ? Math.min(0.05, (t - last) / 1000) : 0; last = t;
    y += speed * dt;
    const f = $('#field'), d = $('#drop');
    if (!f || !d) return;
    d.style.top = y + 'px';
    if (y > f.clientHeight - d.offsetHeight - 10) lose();
    raf = requestAnimationFrame(loop);
  };
  const choose = i => {
    if (over) return;
    if (opts[i] === cur) { score++; speed += 3.5; award(2, true); grade(cur, true); say(cur); burst([cur.em]); next(); }
    else { lose(); }
    hud();
  };
  actions({ quit: () => go('games'), o: i => choose(+i) });
  setKeys(e => { if (/^[1-4]$/.test(e.key)) choose(+e.key - 1); });
  cleanup = () => { over = true; cancelAnimationFrame(raf); };
  hud(); next(); raf = requestAnimationFrame(loop);
};

/* --- True or false --- */
VIEWS.g_truefalse = pool => {
  const LIMIT = 45; let score = 0, streak = 0, end = Date.now() + LIMIT * 1000, over = false, cur, shownE, truth;
  main().innerHTML = gameHead('⚖️ True or False', `<b id="sc">0</b>`) + `<div class="timer"><i id="tm" style="width:100%"></i></div>
    <div class="q-prompt" id="tfq"></div>
    <div class="tf"><button class="btn" data-act="a" data-arg="0">✗ False (←)</button><button class="btn primary" data-act="a" data-arg="1">✓ True (→)</button></div>
    <div class="feedback center" id="fb"></div></div>`;
  const next = () => {
    cur = pick(pool); truth = Math.random() < 0.5;
    shownE = truth ? cur : distractors(cur, pool, 1, 'e')[0];
    $('#tfq').innerHTML = `<div class="q-big">${esc(cur.r)}</div><div style="font-size:22px;margin:6px 0">=</div><div class="q-big en">${esc(shownE.e)}</div>`;
  };
  const finish = () => { if (over) return; over = true; clearInterval(tick); endScreen({ emoji: '⚖️', title: "Time's up!", score, gameId: 'truefalse', again: () => go('g_truefalse', pool) }); };
  const tick = setInterval(() => { const left = end - Date.now(); const t = $('#tm'); if (t) t.style.width = Math.max(0, left / (LIMIT * 10)) + '%'; if (left <= 0) finish(); }, 200);
  cleanup = () => { clearInterval(tick); over = true; };
  const ans = v => {
    if (over) return;
    const ok = (v === 1) === truth;
    if (ok) { streak++; score += streak >= 5 ? 2 : 1; award(1, true); $('#fb').innerHTML = `<span style="color:var(--good)">✓ ${streak >= 5 ? `🔥 streak ×2` : ''}</span>`; }
    else { streak = 0; grade(cur, false); award(0, false); $('#fb').innerHTML = `<span style="color:var(--bad)">✗ ${esc(cur.r)} = ${esc(cur.e)}</span>`; }
    $('#sc').textContent = score; next();
  };
  actions({ quit: () => go('games'), a: v => ans(+v) });
  setKeys(e => { if (e.key === 'ArrowRight') ans(1); else if (e.key === 'ArrowLeft') ans(0); });
  next();
};

/* --- Word guess (hangman with lamps) --- */
VIEWS.g_hangman = pool => {
  const words = shuffle(singles(pool)).slice(0, 5); let i = 0, score = 0;
  const show = () => {
    if (i >= words.length) return endScreen({ emoji: '🪔', title: 'Lamps saved!', score, gameId: 'hangman', lines: ['Points = lamps still burning + 5 per word solved'], again: () => go('g_hangman', pool) });
    const it = words[i], w = it.r.toLowerCase(); let lives = 6; const guessed = new Set(); let done = false;
    const render = () => {
      const slots = w.split('').map(c => guessed.has(c) || done ? c : '_').join('');
      main().innerHTML = gameHead(`🪔 Word Guess · ${i + 1}/${words.length}`, `<span class="muted">Score ${score}</span>`) + `
        <div class="q-prompt"><div class="q-label">Guess the Hindi word for:</div><div class="q-em">${it.em}</div><div class="q-big en">${esc(it.e)}</div></div>
        <div class="lives">${'🪔'.repeat(lives)}${'⚫'.repeat(6 - lives)}</div>
        <div class="slots">${slots}</div>
        <div class="kb">${'abcdefghijklmnopqrstuvwxyz'.split('').map(c => `<button data-act="k" data-arg="${c}" ${guessed.has(c) || done ? 'disabled' : ''} class="${guessed.has(c) && w.includes(c) ? 'hit' : ''}">${c}</button>`).join('')}</div>
        <div class="feedback center" id="fb"></div></div>`;
      if (done) {
        const won = w.split('').every(c => guessed.has(c));
        $('#fb').innerHTML = `<div class="fb ${won ? 'ok' : 'no'}">${won ? '✓ Solved!' : '✗ It was'} <b>${esc(it.r)}</b>${it.hook ? ` — 💡 ${esc(it.hook)}` : ''}</div><div class="btns" style="justify-content:center"><button class="btn primary" data-act="next">Next ↵</button></div>`;
      }
    };
    const guess = c => {
      if (done || guessed.has(c)) return; guessed.add(c);
      if (!w.includes(c)) lives--;
      const won = w.split('').every(x => guessed.has(x));
      if (won || lives <= 0) { done = true; say(it); grade(it, won); award(won ? 5 : 0, won); if (won) score += 5 + lives; }
      render();
    };
    actions({ quit: () => go('games'), k: c => guess(c), next: () => { i++; show(); } });
    setKeys(e => { if (/^[a-z]$/i.test(e.key)) guess(e.key.toLowerCase()); else if (e.key === 'Enter' && done) { i++; show(); } });
    render();
  };
  show();
};

/* ---------- type-anything text-to-speech: English letters -> Hindi script (used only for the voice) ---------- */
const WORDMAP = (() => {
  const m = new Map();
  for (const it of ITEMS) {
    const rw = it.r.toLowerCase().replace(/[?!.,]/g, ' ').split(/\s+/).filter(Boolean);
    const dw = it.d.replace(/[?!.,।]/g, ' ').split(/\s+/).filter(Boolean);
    if (rw.length !== dw.length) continue;
    rw.forEach((w, i) => { if (w !== '...' && !m.has(w)) m.set(w, dw[i]); });
  }
  return m;
})();
const TR_CONS = [['chh', 'छ'], ['kh', 'ख'], ['gh', 'घ'], ['ch', 'च'], ['jh', 'झ'], ['th', 'थ'], ['dh', 'ध'], ['ph', 'फ'], ['bh', 'भ'], ['sh', 'श'],
  ['k', 'क'], ['g', 'ग'], ['j', 'ज'], ['t', 'त'], ['d', 'द'], ['n', 'न'], ['p', 'प'], ['b', 'ब'], ['m', 'म'], ['y', 'य'], ['r', 'र'], ['l', 'ल'],
  ['v', 'व'], ['w', 'व'], ['s', 'स'], ['h', 'ह'], ['f', 'फ़'], ['z', 'ज़'], ['q', 'क़'], ['x', 'क्स'], ['c', 'क']];
const TR_VOW = [['aa', 'आ', 'ा'], ['ai', 'ऐ', 'ै'], ['au', 'औ', 'ौ'], ['ee', 'ई', 'ी'], ['oo', 'ऊ', 'ू'], ['a', 'अ', ''], ['i', 'इ', 'ि'], ['u', 'उ', 'ु'], ['e', 'ए', 'े'], ['o', 'ओ', 'ो']];
function translitWord(w) {
  let out = '', i = 0, prevCons = false;
  const at = list => list.find(x => w.startsWith(x[0], i));
  while (i < w.length) {
    // nasal "n" at the end of a word after a vowel: main -> मैं, hain -> हैं
    if (w[i] === 'n' && i === w.length - 1 && i > 0 && /[aeiou]/.test(w[i - 1])) { out += 'ं'; i++; continue; }
    const v = at(TR_VOW);
    if (v) { out += prevCons ? v[2] : v[1]; i += v[0].length; prevCons = false; continue; }
    const c = at(TR_CONS);
    if (c) { if (prevCons) out += '्'; out += c[1]; i += c[0].length; prevCons = true; continue; }
    out += w[i]; i++; prevCons = false;
  }
  return out;
}
const REVMAP = new Map([...WORDMAP].map(([r, d]) => [d, r]));
const DV_CONS = { 'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'ङ': 'n', 'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh', 'ञ': 'n', 'ट': 't', 'ठ': 'th', 'ड': 'd', 'ढ': 'dh', 'ण': 'n',
  'त': 't', 'थ': 'th', 'द': 'd', 'ध': 'dh', 'न': 'n', 'प': 'p', 'फ': 'ph', 'ब': 'b', 'भ': 'bh', 'म': 'm', 'य': 'y', 'र': 'r', 'ल': 'l', 'व': 'v', 'श': 'sh', 'ष': 'sh', 'स': 's', 'ह': 'h',
  'क़': 'q', 'ख़': 'kh', 'ग़': 'gh', 'ज़': 'z', 'ड़': 'd', 'ढ़': 'dh', 'फ़': 'f', 'य़': 'y' };
const DV_NUKTA = { 'क': 'q', 'ख': 'kh', 'ग': 'gh', 'ज': 'z', 'ड': 'd', 'ढ': 'dh', 'फ': 'f' };
const DV_IND = { 'अ': 'a', 'आ': 'aa', 'इ': 'i', 'ई': 'ee', 'उ': 'u', 'ऊ': 'oo', 'ऋ': 'ri', 'ए': 'e', 'ऐ': 'ai', 'ओ': 'o', 'औ': 'au', 'ऑ': 'o' };
const DV_MATRA = { 'ा': 'aa', 'ि': 'i', 'ी': 'ee', 'ु': 'u', 'ू': 'oo', 'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॉ': 'o' };
function romanWord(w) {
  if (REVMAP.has(w)) return REVMAP.get(w);
  const t = []; // {c, v, inh}
  const ch = [...w];
  for (let i = 0; i < ch.length; i++) {
    const x = ch[i];
    if (DV_CONS[x]) {
      let c = DV_CONS[x];
      if (ch[i + 1] === '़') { c = DV_NUKTA[x] || c; i++; }
      t.push({ c, v: 'a', inh: true });
    } else if (DV_MATRA[x] && t.length) { const l = t[t.length - 1]; l.v = DV_MATRA[x]; l.inh = false; }
    else if (x === '्' && t.length) { const l = t[t.length - 1]; l.v = ''; l.inh = false; }
    else if (DV_IND[x]) t.push({ c: '', v: DV_IND[x], inh: false });
    else if ((x === 'ं' || x === 'ँ') && t.length) { const l = t[t.length - 1]; if (l.inh) l.inh = false; l.nas = true; }
    else if (x === 'ः' && t.length) t[t.length - 1].v += 'h';
    else if (/[0-9०-९]/.test(x)) t.push({ c: String('०१२३४५६७८९'.indexOf(x) >= 0 ? '०१२३४५६७८९'.indexOf(x) : x), v: '', inh: false });
  }
  if (!t.length) return w;
  // drop the silent "a": at the end of a word, and in the middle in patterns like sam(a)jhna
  const last = t[t.length - 1];
  if (last.inh && t.length > 1 && !last.nas) last.v = '';
  for (let i = 1; i < t.length - 1; i++) {
    if (t[i].inh && !t[i].nas && t[i - 1].v && t[i + 1].c && t[i + 1].v && !(t[i - 1].dropped)) { t[i].v = ''; t[i].dropped = true; i++; }
  }
  let out = t.map(k => k.c + k.v + (k.nas ? 'n' : '')).join('');
  out = out.replace(/aa$/, 'a').replace(/ee$/, 'i').replace(/oo$/, 'u');
  return out;
}
function toRoman(dev) {
  return dev.replace(/।/g, '.').split(/(\s+|[,.!?;:"'()]+)/).map(tok => /[ऀ-ॿ]/.test(tok) ? romanWord(tok) : tok).join('').replace(/^./, c => c.toLowerCase());
}
function toHindiScript(text) {
  return text.split(/(\s+|[,.!?;:]+)/).map(tok => {
    if (!/[a-z]/i.test(tok)) return tok;
    const k = tok.toLowerCase();
    return WORDMAP.get(k) || translitWord(k);
  }).join('');
}

/* ---------- DICTIONARY ---------- */
VIEWS.dict = () => {
  const hist = (P.ttsHist || []).slice(0, 6);
  main().innerHTML = `<h1>Dictionary 🔎</h1><p class="sub">Translate anything into spoken Hindi, or search all ${filt(ITEMS).length} words and phrases.</p>
    <div class="card" style="margin-bottom:18px">
      <div class="kicker">🗣️ Translate & speak</div>
      <p class="muted small" style="margin:4px 0 10px">Type in English and hear it in Hindi. Switch to "Hindi" to hear Hindi you type in English letters.</p>
      <div class="typebox" style="margin-top:0">
        <select id="ttsMode" title="What language are you typing?"><option value="en">English → Hindi</option><option value="hi">Hindi (English letters)</option></select>
        <input id="tts" maxlength="200" autocomplete="off" spellcheck="false" placeholder="Type in English… e.g. where is the train station?">
        <button class="btn primary" data-act="ttsSay">🔊 Say it</button></div>
      <div id="ttsOut"></div>
      <div class="btns" id="ttsHist">${hist.map((h, i) => `<button class="btn small" data-act="ttsH" data-arg="${i}">🔁 ${esc(h)}</button>`).join('')}</div>
    </div>
    <input class="search" id="q" placeholder="Search: water, paani, how are you…" data-keys="">
    <div id="res" class="wlist"></div>`;
  const ti = $('#tts'), mode = $('#ttsMode');
  mode.value = P.settings.ttsMode || 'en';
  const setPh = () => { ti.placeholder = mode.value === 'en' ? 'Type in English… e.g. where is the train station?' : 'Type Hindi in English letters… e.g. mujhe chai chahiye'; };
  setPh();
  mode.onchange = () => { P.settings.ttsMode = mode.value; save(); setPh(); $('#ttsOut').innerHTML = ''; ti.focus(); };
  let lastDev = '';
  const showOut = (roman, english, note) => {
    $('#ttsOut').innerHTML = `<div class="learn-card" style="padding:18px;margin-top:12px;text-align:left;display:flex;gap:16px;align-items:center">
      <div style="flex:1"><div class="lc-r" style="font-size:28px;margin:0">${esc(roman)}</div><div class="muted">${esc(english)}</div>${note ? `<div class="muted small" style="margin-top:6px">${note}</div>` : ''}</div>
      <button class="icon-btn" data-act="ttsAgain" title="Say again">🔊</button><button class="icon-btn" data-act="ttsSlowAgain" title="Slowly">🐢</button></div>`;
  };
  const sayTyped = async slow => {
    const t = ti.value.trim();
    if (!t) { ti.focus(); return toast('Type something first'); }
    P.ttsHist = [t, ...(P.ttsHist || []).filter(x => x !== t)].slice(0, 6); save();
    if (mode.value === 'hi') {
      lastDev = /[ऀ-ॿ]/.test(t) ? t : toHindiScript(t);
      $('#ttsOut').innerHTML = '';
      return Speech.say(lastDev, slow);
    }
    $('#ttsOut').innerHTML = '<p class="muted">Translating…</p>';
    try {
      const j = await (await fetch('/api/translate?q=' + encodeURIComponent(t))).json();
      if (!j.ok || !j.hi) throw 0;
      lastDev = j.hi;
      showOut(toRoman(j.hi), t, 'Translated by Google Translate — it can sound a bit formal.');
      Speech.say(lastDev, slow);
    } catch {
      // offline: closest phrase from the course
      const words = t.toLowerCase().split(/[^a-z]+/).filter(w => w.length > 2);
      let best = null, bs = 0;
      for (const it of ITEMS) { const e = it.e.toLowerCase(); const sc = words.filter(w => e.includes(w)).length / Math.max(words.length, e.split(' ').length); if (sc > bs) { bs = sc; best = it; } }
      if (best && bs > 0.2) { lastDev = best.d; showOut(best.r, best.e, `Couldn't reach the translator (no internet?) — here's the closest phrase from your course.`); Speech.say(best.d, slow); }
      else $('#ttsOut').innerHTML = '<p class="muted">Couldn\'t reach the translator — check your internet and try again.</p>';
    }
  };
  ti.onkeydown = e => { if (e.key === 'Enter') sayTyped(e.shiftKey); };
  const q = $('#q'), res = $('#res');
  const run = () => {
    const s = q.value.trim().toLowerCase();
    if (!s) { res.innerHTML = '<div class="empty">Type to search.</div>'; return; }
    const hits = filt(ITEMS).filter(it => it.r.toLowerCase().includes(s) || it.e.toLowerCase().includes(s))
      .sort((a, b) => (a.r.toLowerCase().startsWith(s) || a.e.toLowerCase().startsWith(s) ? 0 : 1) - (b.r.toLowerCase().startsWith(s) || b.e.toLowerCase().startsWith(s) ? 0 : 1) || a.r.length - b.r.length)
      .slice(0, 80);
    res.innerHTML = hits.length ? hits.map(it => wordRow(it, `<button class="btn small" data-act="unit" data-arg="${it.u}">Unit ${it.u}</button>`)).join('') : '<div class="empty">No matches.</div>';
  };
  q.oninput = run; ti.focus(); run();
  actions({
    ...rowActions, unit: n => go('unit', +n),
    ttsSay: () => sayTyped(false),
    ttsAgain: () => lastDev && Speech.say(lastDev), ttsSlowAgain: () => lastDev && Speech.say(lastDev, true),
    ttsH: i => { ti.value = (P.ttsHist || [])[+i] || ''; sayTyped(false); }
  });
};

/* ---------- PHRASEBOOK ---------- */
VIEWS.stars = () => {
  const its = filt(ITEMS.filter(isStar));
  main().innerHTML = `<h1>My phrasebook ⭐</h1><p class="sub">Your saved words and phrases. Tap ⭐ on any word to add it here.</p>
    ${its.length ? `<div class="btns"><button class="btn primary" data-act="flash">🃏 Flashcards</button><button class="btn" data-act="quiz">❓ Quiz</button><button class="btn" data-act="playall">▶️ Hear them all</button></div>
    <div class="wlist">${its.map(it => wordRow(it)).join('')}</div>` : '<div class="card empty">Nothing saved yet. Press ⭐ next to any word in a unit or the dictionary.</div>'}`;
  let playing = false;
  actions({
    ...rowActions,
    star: (id, b) => { toggleStar(BYID[id]); go('stars'); },
    flash: () => startGame('flash', 'stars'), quiz: () => startGame('quiz', 'stars'),
    playall: async (a, b) => {
      if (playing) { playing = false; Speech.stop(); b.textContent = '▶️ Hear them all'; return; }
      playing = true; b.textContent = '⏹ Stop';
      for (const it of its) { if (!playing || current !== 'stars') break; if (!(await wordThenSentence(it))) break; await sleep(700); }
      playing = false; b.textContent = '▶️ Hear them all';
    }
  });
  cleanup = () => { playing = false; };
};

/* ---------- SOUNDS GUIDE ---------- */
VIEWS.guide = () => {
  const rows = [
    ['a', 'short "u" in "but"', 'kal, ghar, kab', 'कल'],
    ['aa', '"a" in "father"', 'aap, paani, naam', 'आप'],
    ['i', '"i" in "sit"', 'dil, din', 'दिल'],
    ['ee', '"ee" in "see"', 'teen, peena', 'तीन'],
    ['u', '"u" in "put"', 'tum, sunna', 'तुम'],
    ['oo', '"oo" in "food"', 'doodh, phool', 'दूध'],
    ['e', '"ay" in "say" (no glide)', 'mera, ek, dekho', 'मेरा'],
    ['ai', '"a" in "bat" / "eh"', 'hai, main, baitho', 'है'],
    ['o', '"o" in "go" (no glide)', 'do, bolo, log', 'दो'],
    ['au', '"aw" in "saw"', 'aur, nau, kaun', 'और'],
    ['n (at the end)', 'nasal — hum through your nose', 'main, hain, nahin', 'नहीं'],
    ['kh', 'k with a puff of air', 'khaana, dekhna', 'खाना'],
    ['gh', 'g with a puff of air', 'ghar, ghoda', 'घर'],
    ['ch', '"ch" in "chair"', 'chai, chalo', 'चाय'],
    ['chh', 'ch with a puff of air', 'chhota, achha', 'छोटा'],
    ['th', 't with a puff — NOT English "th"', 'theek, haath', 'ठीक'],
    ['dh', 'd with a puff of air', 'doodh, dhoop', 'धूप'],
    ['ph', 'p with a puff (often said like "f")', 'phal, phir', 'फल'],
    ['bh', 'b with a puff of air', 'bhai, bhookh', 'भाई'],
    ['t / d', 'tongue touches the teeth, softer than English', 'tum, do, das', 'तुम'],
    ['d in ladka, r in ped', 'tongue curled back — a "flap"', 'ladka, ped, badhiya', 'लड़का'],
    ['z', '"z" in "zoo" (some say "j")', 'zaroor, mez', 'ज़रूर'],
    ['q', 'a k from deep in the throat (many say "k")', 'naqad, waqt', 'वक़्त'],
    ['r', 'a light tap of the tongue, like Spanish "r"', 'raat, mera', 'रात'],
  ];
  main().innerHTML = `<h1>Sounds guide 🔤</h1><p class="sub">How to read the Hindi spelling used in this app. Press 🔊 to hear an example.</p>
    <div class="card"><table class="guide"><tr><th>Spelling</th><th>Sounds like</th><th>Examples</th><th></th></tr>
    ${rows.map((r, i) => `<tr><td>${esc(r[0])}</td><td>${esc(r[1])}</td><td>${esc(r[2])}</td><td><button class="icon-btn" data-act="p" data-arg="${i}">🔊</button></td></tr>`).join('')}</table></div>
    <h3>Five big ideas</h3>
    <div class="tip">1️⃣ <b>Verb goes last.</b> "I water drink" — main paani peeta hoon.</div>
    <div class="tip">2️⃣ <b>Everything has a gender.</b> Masculine words often end in -a, feminine in -i. Adjectives and verbs change to match: achha ladka, achhi ladki.</div>
    <div class="tip">3️⃣ <b>Little words come after.</b> "in the house" = ghar mein (house in).</div>
    <div class="tip">4️⃣ <b>Three levels of "you".</b> aap (polite) · tum (friends) · tu (very close). Default to aap.</div>
    <div class="tip">5️⃣ <b>Questions are easy.</b> Add "kya" to the start, or just raise your voice at the end.</div>`;
  actions({ p: i => Speech.say(rows[+i][3]) });
};

/* ---------- PROGRESS ---------- */
VIEWS.stats = () => {
  const all = filt(ITEMS), ln = all.filter(learned).length, ms = all.filter(mastered).length;
  const acc = P.stats.right + P.stats.wrong ? Math.round(P.stats.right / (P.stats.right + P.stats.wrong) * 100) : 0;
  const days = [...Array(14)].map((_, k) => { const d = new Date(Date.now() - (13 - k) * DAY); const s = dateStr(d); return { s, v: P.hist[s] || 0, l: d.toLocaleDateString([], { weekday: 'narrow' }) }; });
  const mx = Math.max(10, ...days.map(d => d.v));
  main().innerHTML = `<h1>Your progress 📊</h1><p class="sub">Started ${new Date(P.start + 'T12:00').toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' })} · Week ${curWeek()} of 52</p>
    <div class="grid4">
      <div class="card stat"><div class="n">${ln}</div><div class="l">learned of ${all.length}</div></div>
      <div class="card stat"><div class="n">${ms}</div><div class="l">mastered</div></div>
      <div class="card stat"><div class="n">${acc}%</div><div class="l">accuracy (${P.stats.right} right)</div></div>
      <div class="card stat"><div class="n">${level()}</div><div class="l">level · ${P.xp} XP</div></div>
    </div>
    <div class="card"><b>XP — last 14 days</b><div class="bars">${days.map(d => `<div style="height:${d.v / mx * 100}%" title="${d.s}: ${d.v} XP"><span>${d.l}</span></div>`).join('')}</div><div style="height:20px"></div></div>
    <h3>By level</h3>
    <div class="cols2">${LEVELS.map(lv => { const its = filt(lv.units.flatMap(u => u.items)); const l = its.filter(learned).length; return `<div class="card"><b>${esc(lv.name)}</b><div class="bar"><i style="width:${l / its.length * 100}%"></i></div><span class="muted small">${l}/${its.length} learned · ${its.filter(mastered).length} mastered</span></div>`; }).join('')}</div>
    <h3>Game records</h3>
    <div class="card"><table>${Object.entries(GAMES).map(([id, g]) => `<tr><td>${g.e} ${g.n}</td><td>${P.best[id] != null ? P.best[id] + (id === 'match' ? 's' : id === 'memory' ? ' moves' : '') : '<span class="muted">—</span>'}</td></tr>`).join('')}</table></div>`;
};

/* ---------- SETTINGS ---------- */
VIEWS.settings = () => {
  const s = P.settings;
  main().innerHTML = `<h1>Settings ⚙️</h1>
    <div class="card">
      <div class="setrow"><div class="lbl"><b>Voice</b><span>Online voice is clearest and is saved for offline use after each word is played once.</span></div>
        <div style="display:flex;gap:8px"><select id="voice">
          <option value="auto">Automatic (best available)</option><option value="online">Online Hindi voice</option>
          <option value="browser">Built-in browser voice</option><option value="system">System voice (Linux only)</option></select>
          <button class="btn" data-act="test">🔊 Test</button></div></div>
      <div class="setrow"><div class="lbl"><b>Speaking speed</b><span id="rateV"></span></div><input type="range" id="rate" min="0.5" max="1.3" step="0.05" style="width:220px"></div>
      <div class="setrow"><div class="lbl"><b>Play audio automatically</b><span>Say each word when it appears.</span></div><select id="auto"><option value="1">On</option><option value="0">Off</option></select></div>
      <div class="setrow"><div class="lbl"><b>Grammar forms to show</b><span>Hindi verbs change for male and female speakers. Choose the forms you'll use.</span></div>
        <select id="gender"><option value="both">Both forms</option><option value="m">Male speaker forms</option><option value="f">Female speaker forms</option></select></div>
      <div class="setrow"><div class="lbl"><b>Daily goal</b><span>Correct answers per day.</span></div>
        <select id="goal">${[10, 20, 30, 50, 80].map(n => `<option value="${n}">${n} answers</option>`).join('')}</select></div>
      <div class="setrow"><div class="lbl"><b>Current week</b><span>Move your place in the 52-week plan.</span></div><input type="number" id="week" min="1" max="52" style="width:90px"></div>
    </div>
    <h3>Calming music 🎵</h3>
    <div class="card">
      <div class="setrow"><div class="lbl"><b>Background music</b><span>Relaxing Indian-style music made live by the app — no internet needed.</span></div>
        <button class="btn" id="mOnOff"></button></div>
      <div class="setrow"><div class="lbl"><b>Sound output</b><span>If you hear a pop and then silence, choose "System audio player".</span></div>
        <select id="mOut"><option value="auto">Automatic</option><option value="system">System audio player</option><option value="app">Inside the app window</option></select></div>
      <div class="setrow"><div class="lbl"><b>Music style</b><span>Changes straight away.</span></div>
        <select id="mStyle">${Object.entries(MUSIC_STYLES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></div>
      <div class="setrow"><div class="lbl"><b>Music volume</b><span id="mVolV"></span></div><input type="range" id="mVol" min="5" max="100" step="5" style="width:220px"></div>
      <div class="setrow"><div class="lbl"><b>Quieter when Hindi is spoken</b><span>Music dips so you can hear every word clearly.</span></div>
        <select id="mDuck"><option value="1">On</option><option value="0">Off</option></select></div>
    </div>
    <h3>Backup</h3>
    <div class="card">
      <p class="muted small">Progress is saved automatically on this computer. Copy this backup text to keep it safe, or paste a backup in to restore it.</p>
      <textarea id="bk" rows="4" style="width:100%" spellcheck="false"></textarea>
      <div class="btns"><button class="btn" data-act="exp">📤 Show backup</button><button class="btn" data-act="copy">📋 Copy</button><button class="btn" data-act="imp">📥 Restore from text</button>
      <button class="btn danger" data-act="reset" style="margin-left:auto">🗑️ Reset all progress</button></div>
    </div>`;
  const mOn = $('#mOnOff'), mSt = $('#mStyle'), mV = $('#mVol'), mD = $('#mDuck');
  const mBtn = () => { mOn.textContent = Music.playing ? '🔇 Turn music off' : '🎵 Turn music on'; mOn.className = Music.playing ? 'btn' : 'btn primary'; };
  mBtn(); mSt.value = s.musicStyle; mV.value = s.musicVol; mD.value = s.musicDuck === false ? '0' : '1';
  const mvv = () => $('#mVolV').textContent = `${mV.value}%`; mvv();
  mOn.onclick = () => { Music.toggle(); mBtn(); };
  mSt.onchange = () => { s.musicStyle = mSt.value; save(); if (!Music.playing) { s.music = true; } Music.start(); mBtn(); };
  mV.oninput = () => { s.musicVol = +mV.value; mvv(); Music.setVol(); save(); };
  mD.onchange = () => { s.musicDuck = mD.value === '1'; save(); };
  const mO = $('#mOut'); mO.value = s.soundOut || 'auto';
  mO.onchange = () => { s.soundOut = mO.value; save(); if (Music.playing) Music.start(); };
  const v = $('#voice'), r = $('#rate'), a = $('#auto'), g = $('#gender'), gl = $('#goal'), wk = $('#week');
  v.value = s.voice; r.value = s.rate; a.value = s.autoplay ? '1' : '0'; g.value = s.gender; gl.value = s.goal; wk.value = curWeek();
  const rv = () => $('#rateV').textContent = `${Math.round(r.value * 100)}% speed`; rv();
  v.onchange = () => { s.voice = v.value; save(); };
  r.oninput = () => { s.rate = +r.value; rv(); save(); };
  a.onchange = () => { s.autoplay = a.value === '1'; save(); };
  g.onchange = () => { s.gender = g.value; save(); updateTop(); };
  gl.onchange = () => { s.goal = +gl.value; save(); updateTop(); };
  wk.onchange = () => { const n = Math.max(1, Math.min(52, +wk.value || 1)); P.start = dateStr(new Date(Date.now() - (n - 1) * 7 * DAY)); save(); updateTop(); toast(`📅 You're now on week ${n}`); };
  let resetArm = false;
  actions({
    test: async () => { const ok = await Speech.say('नमस्ते, आप कैसे हैं?'); if (ok) toast(`🔊 Playing with: ${{ online: 'online Hindi voice', browser: 'browser voice', system: 'system voice' }[Speech.last]}`); },
    exp: () => { $('#bk').value = JSON.stringify(P); },
    copy: () => { const t = $('#bk'); if (!t.value) t.value = JSON.stringify(P); t.select(); try { navigator.clipboard.writeText(t.value).then(() => toast('📋 Copied'), () => { document.execCommand('copy'); toast('📋 Copied'); }); } catch { document.execCommand('copy'); toast('📋 Copied'); } },
    imp: () => { try { const d = JSON.parse($('#bk').value); if (!d || !d.v || !d.items) throw 0; P = Object.assign(DEFAULT(), d, { settings: Object.assign(DEFAULT().settings, d.settings || {}) }); save(true); toast('✅ Progress restored'); go('home'); } catch { toast('❌ That backup text is not valid'); } },
    reset: (x, b) => {
      if (!resetArm) { resetArm = true; b.textContent = '⚠️ Click again to erase everything'; setTimeout(() => { resetArm = false; if (b.isConnected) b.textContent = '🗑️ Reset all progress'; }, 4000); return; }
      P = DEFAULT(); save(true); toast('Progress reset'); go('home');
    }
  });
};

/* ---------- heartbeat (keeps the background server alive) ---------- */
function ping() { fetch('/api/ping').catch(() => { }); }
setInterval(ping, 15000);
document.addEventListener('visibilitychange', ping);
window.addEventListener('pagehide', () => { try { navigator.sendBeacon('/api/bye'); } catch { } });
window.addEventListener('error', e => toast('⚠️ ' + esc(e.message)));

/* ---------- start ---------- */
(async function start() {
  ping();
  Speech.init();
  $('#tMusic').onclick = () => Music.toggle();
  await load();
  updateTop(); updateMusicBtn();
  go('home');
})();
