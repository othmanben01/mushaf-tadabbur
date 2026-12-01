/* ============================================================================
 * مصحف التدبر — Continuous Audio Engine (one player, verses glued together)
 * ----------------------------------------------------------------------------
 * Validated first in labo-audio.html (phone speaker AND car Bluetooth):
 *  - every verse is downloaded, decoded OFFLINE (OfflineAudioContext: nothing
 *    plays through it) and its silence at the start and the end is cut off;
 *  - consecutive verses are glued into ONE continuous WAV file played by ONE
 *    <audio> element: no gap between verses, no live Web Audio, no looping
 *    silent anchor -> nothing that makes Bluetooth stutter;
 *  - the verse being recited is found from the player's position (highlight,
 *    page follow, lock-screen title);
 *  - a surah heard once is kept on the phone (IndexedDB) and starts at once
 *    the next time, even offline.
 * Same public API as MushafAudio.createAudioEngine, so app.js is unchanged
 * apart from choosing this engine. The previous engine stays in the code as a
 * fallback (localStorage mt_engine = "ancien").
 * ============================================================================ */

(function (global) {
  "use strict";

  const SR = 24000;            // rate of the glued file (voice, mono, 16-bit)
  const KEEP_IN = 0.04;        // seconds kept before the voice
  const KEEP_OUT = 0.025;      // seconds kept after the voice
  const PART_MAX = 8 * 60;     // a glued part lasts at most 8 minutes
  const AHEAD = 25;            // verses prepared ahead of the one being recited
  const MAX_PCM = 70;          // trimmed verses kept in memory
  const SAVE_MAX_BYTES = 60 * 1024 * 1024;   // a surah larger than this is not kept on the phone
  const SAVE_BUDGET = 300 * 1024 * 1024;     // total kept on the phone (oldest removed first)
  const FETCH_TIMEOUT_MS = 15000;
  const LEAD_IN = 0.3;         // silence put before each glued part: a player that starts (or a Bluetooth
                               // link that wakes up) swallows its first moment, never the first letter

  const pad3 = (x) => String(x).padStart(3, "0");

  /* ---- small silent WAV (an <audio> that stays in the page with a source lets iOS move on with the screen locked) ---- */
  function silentWavUrl() {
    const n = 800, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
    const w = (o, t) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
    w(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); w(8, "WAVEfmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, 8000, true); v.setUint32(28, 16000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, "data"); v.setUint32(40, n * 2, true);
    return URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
  }

  /* ---- glue trimmed verses (Int16) into one WAV, with an optional pause between them ---- */
  function buildWav(chunks, gapSamples, leadSamples) {
    leadSamples = leadSamples || 0;
    let n = leadSamples;
    chunks.forEach((c, i) => { n += c.length + (i ? gapSamples : 0); });
    const buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
    const w = (o, t) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
    w(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); w(8, "WAVEfmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, SR, true); v.setUint32(28, SR * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, "data"); v.setUint32(40, n * 2, true);
    const out = new Int16Array(buf, 44);
    let o = leadSamples;
    chunks.forEach((c, i) => { if (i) o += gapSamples; out.set(c, o); o += c.length; });
    return new Blob([buf], { type: "audio/wav" });
  }

  /* ---- where the voice starts (loudness in 10 ms pieces vs this recording's peak) and ends ---- */
  function trimToInt16(d) {
    const W = Math.round(SR * 0.01), n = Math.floor(d.length / W), rms = new Float32Array(n);
    let peak = 0;
    for (let i = 0; i < n; i++) { let q = 0; for (let j = i * W, e = j + W; j < e; j++) q += d[j] * d[j]; rms[i] = Math.sqrt(q / W); if (rms[i] > peak) peak = rms[i]; }
    let from = 0, to = d.length;
    if (n && peak >= 0.003) {
      const noise = Array.from(rms).sort((a, b) => a - b)[Math.floor(n * 0.1)];
      const thr = Math.max(0.006, peak * 0.1, noise * 3), soft = Math.max(thr * 0.35, noise * 1.6);
      let i = 0; while (i < n - 1 && !(rms[i] > thr && rms[i + 1] > thr)) i++;
      for (let g = 0; g < 8 && i > 0 && rms[i - 1] > soft; g++) i--;
      let b = d.length - 1; while (b > i * W && Math.abs(d[b]) < 0.02) b -= Math.max(1, Math.floor(SR / 1000));
      from = Math.max(0, i * W - Math.round(KEEP_IN * SR));
      to = Math.min(d.length, b + Math.round(KEEP_OUT * SR));
    }
    const out = new Int16Array(Math.max(1, to - from));
    for (let i = 0; i < out.length; i++) { const s = Math.max(-1, Math.min(1, d[from + i] || 0)); out[i] = s < 0 ? s * 32768 : s * 32767; }
    return out;
  }

  /* ---- surahs kept on the phone (IndexedDB "mushaf-audio", separate from everything else) ---- */
  const DB_NAME = "mushaf-audio", STORE = "surahs";
  function openDb() {
    return new Promise((ok, ko) => {
      if (!global.indexedDB) return ko(new Error("no idb"));
      const r = indexedDB.open(DB_NAME, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => ok(r.result);
      r.onerror = () => ko(r.error);
    });
  }
  async function idb(mode, fn) {
    const d = await openDb();
    return new Promise((ok, ko) => {
      const t = d.transaction(STORE, mode), st = t.objectStore(STORE);
      let out; const r = fn(st);
      if (r) r.onsuccess = () => { out = r.result; };
      t.oncomplete = () => ok(out);
      t.onerror = () => ko(t.error);
    });
  }
  const savedGet = (k) => idb("readonly", (st) => st.get(k)).catch(() => null);
  async function savedPut(k, rec) {
    try {
      const keys = await idb("readonly", (st) => st.getAllKeys());
      const vals = await idb("readonly", (st) => st.getAll());
      const list = keys.map((key, i) => ({ key, size: vals[i].size || 0, at: vals[i].at || 0 })).filter((x) => x.key !== k).sort((a, b) => a.at - b.at);
      let used = list.reduce((t, x) => t + x.size, 0);
      while (used + rec.size > SAVE_BUDGET && list.length) { const x = list.shift(); used -= x.size; await idb("readwrite", (st) => st.delete(x.key)); }
      await idb("readwrite", (st) => st.put(rec, k));
    } catch (_) {}
  }

  function createContinuousEngine(hooks) {
    let reciter = hooks.getReciter();

    const state = { a: null, loading: null, s: 0, v: 0, bas: false, inGap: false, gapNext: null, queue: null, onStep: null, onDone: null };

    /* the one player */
    const el = document.createElement("audio");
    el.id = "mushaf-continuous";
    el.preload = "auto";
    el.setAttribute("playsinline", "");
    el.setAttribute("webkit-playsinline", "");
    el.style.display = "none";
    /* silent element: stays in the page with a source, never played */
    const holder = document.createElement("audio");
    holder.preload = "auto";
    holder.style.display = "none";
    const SILENT = silentWavUrl();
    holder.src = SILENT;
    const attach = () => { if (document.body) { document.body.appendChild(el); document.body.appendChild(holder); } };
    if (document.body) attach(); else document.addEventListener("DOMContentLoaded", attach, { once: true });
    state.a = el;

    const audioUrl = (s, v) => "https://everyayah.com/data/" + reciter.dir + "/" + pad3(s) + pad3(v) + ".mp3";
    const targetUrl = (t) => (t.bas && t.s !== 1 && t.s !== 9 ? audioUrl(1, 1) : audioUrl(t.s, t.v));
    const mk = (t, rep) => { const bas = !!t.bas && t.s !== 1 && t.s !== 9; return { s: t.s, v: t.v, bas, rep: rep || t.rep || 1, url: targetUrl({ s: t.s, v: t.v, bas }) }; };

    /* ---- download + offline decode + trim ---- */
    let proxyOff = !hooks.standalone || /github\.io$/i.test(location.hostname);
    const pcm = new Map();        // url -> Int16Array (trimmed)
    const pcmPending = new Map(); // url -> Promise
    async function fetchMp3(url) {
      const name = url.split("/data/")[1];
      const tries = proxyOff ? [url] : ["/audio/" + name, url];
      for (const u of tries) {
        try {
          const ctrl = global.AbortController ? new AbortController() : null;
          const timer = ctrl ? setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS) : null;
          const r = await fetch(u, ctrl ? { signal: ctrl.signal } : undefined);
          if (timer) clearTimeout(timer);
          const ct = (r.headers.get("content-type") || "").toLowerCase();
          if (u.startsWith("/audio/") && (r.status === 404 || (r.ok && !/audio|octet-stream/.test(ct)))) { proxyOff = true; continue; }
          if (!r.ok) continue;
          const ab = await r.arrayBuffer();
          if (ab && ab.byteLength > 128) return ab;
        } catch (_) {}
      }
      return null;
    }
    function decode(ab) {
      return new Promise((ok) => {
        const C = global.OfflineAudioContext || global.webkitOfflineAudioContext;
        if (!C) return ok(null);
        let ctx; try { ctx = new C(1, SR, SR); } catch (_) { return ok(null); }
        let done = false; const fin = (b) => { if (!done) { done = true; ok(b ? b.getChannelData(0) : null); } };
        try { const p = ctx.decodeAudioData(ab, fin, () => fin(null)); if (p && p.then) p.then(fin, () => fin(null)); } catch (_) { fin(null); }
      });
    }
    function getPcm(url) {
      if (pcm.has(url)) { const d = pcm.get(url); pcm.delete(url); pcm.set(url, d); return Promise.resolve(d); }
      if (pcmPending.has(url)) return pcmPending.get(url);
      const p = (async () => {
        let ab = await fetchMp3(url);
        if (!ab) ab = await fetchMp3(url); // one retry
        if (!ab) return null;
        const f = await decode(ab);
        if (!f) return null;
        const d = trimToInt16(f);
        pcm.set(url, d);
        while (pcm.size > MAX_PCM) pcm.delete(pcm.keys().next().value);
        return d;
      })().finally(() => pcmPending.delete(url));
      pcmPending.set(url, p);
      return p;
    }

    /* ---- what will be recited: the plan (built as we go) ---- */
    let session = 0;
    let plan = [];          // targets {s,v,bas,rep,url}
    let planEnded = false;  // nothing comes after the last target
    let qRest = null;       // memorization queue not yet in the plan
    let ci = -1;            // plan index being recited
    let part = null;        // {first,last,starts[],url,own}
    let userPaused = false;
    let pendingViewSync = null;
    let lastListened = null;

    function extendPlan(n) {
      while (plan.length < n && !planEnded) {
        const last = plan[plan.length - 1];
        let nx = null;
        if (qRest) { if (qRest.length) { const [s, v, rep] = qRest.shift(); nx = mk({ s, v }, rep); } }
        else { const t = hooks.getNextPlay(last.s, last.v, last.bas); if (t) nx = mk(t); }
        if (!nx) { planEnded = true; break; }
        plan.push(nx);
      }
    }

    /* prepare the coming verses in order, 3 at a time */
    let prepRunning = false;
    async function prepareAhead(mySession) {
      if (prepRunning) return;
      prepRunning = true;
      try {
        while (mySession === session && state.s) {
          extendPlan(Math.max(ci, 0) + AHEAD);
          const todo = [];
          for (let j = Math.max(ci, 0); j < plan.length && todo.length < 3; j++) if (!pcm.has(plan[j].url)) todo.push(plan[j].url);
          if (!todo.length) break;
          await Promise.all([...new Set(todo)].map(getPcm));
          maybeSaveSurah(mySession);
        }
        /* meanwhile download the whole next surah quietly, so it can start right after this one */
        if (mySession === session && state.s && !qRest && !state.queue) {
          const cur = plan[Math.max(ci, 0)];
          let k = Math.max(ci, 0);
          while (k < plan.length && plan[k].s === cur.s) { k++; extendPlan(k + 1); }
          if (k < plan.length) {
            const end = rangeEnd(k);
            const urls = [...new Set(plan.slice(k, end + 1).map((x) => x.url))].filter((u) => !pcm.has(u) && !fetched.has(u));
            for (let n = 0; n < urls.length && mySession === session; n += 3) {
              await Promise.all(urls.slice(n, n + 3).map(async (u) => { if (await fetchMp3(u)) fetched.add(u); }));
            }
          }
        }
      } finally { prepRunning = false; }
    }

    /* keep a fully prepared surah on the phone (normal reading only, no pause between verses) */
    const savingNow = new Set();
    function surahItems(s) {
      const count = hooks.getSurahVerseCount(s), list = [];
      if (s !== 1 && s !== 9) list.push({ s, v: 1, bas: true, url: audioUrl(1, 1) });
      for (let v = 1; v <= count; v++) list.push({ s, v, bas: false, url: audioUrl(s, v) });
      return list;
    }
    async function maybeSaveSurah(mySession) {
      if (qRest || state.queue || (hooks.getGapSec() || 0) > 0 || !state.s) return;
      const s = state.s, key = reciter.id + "|" + s;
      if (savingNow.has(key)) return;
      const list = surahItems(s);
      if (!list.every((x) => pcm.has(x.url))) return;
      savingNow.add(key);
      try {
        if (await savedGet(key)) return;
        const chunks = list.map((x) => pcm.get(x.url));
        const bytes = chunks.reduce((t, c) => t + c.length * 2, 0);
        if (bytes > SAVE_MAX_BYTES) return;
        const starts = []; let t = LEAD_IN; chunks.forEach((c) => { starts.push(t); t += c.length / SR; });
        const blob = buildWav(chunks, 0, Math.round(LEAD_IN * SR));
        await savedPut(key, { at: Date.now(), lead: LEAD_IN, size: blob.size, items: list.map((x) => ({ v: x.v, bas: x.bas })), starts, blob });
      } finally { savingNow.delete(key); }
    }

    /* ---- build and play a part starting at plan index i ---- */
    function setPart(p, seek) {
      if (part && part.own) { const old = part.url; setTimeout(() => { try { URL.revokeObjectURL(old); } catch (_) {} }, 3000); }
      part = p;
      el.src = p.url;
      const go = () => { try { el.currentTime = seek; } catch (_) {} if (!userPaused) el.play().catch(() => {}); };
      if (seek > 0) el.addEventListener("loadedmetadata", go, { once: true });
      el.load();
      if (!(seek > 0) && !userPaused) el.play().catch(() => {});
    }

    async function startAt(i, mySession) {
      extendPlan(i + 1);
      const first = plan[i];
      if (!first) return finish(mySession);
      setBuffering(true);

      /* a surah already kept on the phone: one file, seek to the verse */
      const gap = hooks.getGapSec() || 0;
      if (!qRest && gap === 0) {
        const saved = await savedGet(reciter.id + "|" + first.s);
        if (mySession !== session) return;
        if (saved && saved.blob && saved.lead === LEAD_IN) {
          const idx = saved.items.findIndex((x) => x.v === first.v && !!x.bas === !!first.bas);
          if (idx >= 0) {
            /* plan items covered by the saved file: the rest of this surah, in order */
            extendPlan(i + (saved.items.length - idx));
            const starts = [];
            let j = i, k = idx;
            while (j < plan.length && k < saved.items.length && plan[j].s === first.s && plan[j].v === saved.items[k].v && !!plan[j].bas === !!saved.items[k].bas) { starts.push(saved.starts[k]); j++; k++; }
            if (starts.length) {
              saved.at = Date.now(); savedPut(reciter.id + "|" + first.s, saved);
              setPart({ first: i, last: i + starts.length - 1, starts, url: URL.createObjectURL(saved.blob), own: true, end: null },
                /* start just inside the silence that separates two verses, so the player's start never eats the first letter */
                idx > 0 ? Math.max(0, saved.starts[idx] - 0.055) : 0);
              enter(i);
              prepareAhead(mySession);
              return;
            }
          }
        }
      }

      /* otherwise, as in the lab: download first, then play one glued file.
         Short surahs are downloaded whole; for a long one (البقرة...) the first 8 minutes are downloaded, then
         playback starts and the rest keeps downloading while listening (each 8-minute part is ready before it plays). */
      const end = rangeEnd(i);
      const ok = await downloadFirstPart(i, end, mySession);
      if (mySession !== session) return;
      if (!ok) {
        if (hooks.onError) hooks.onError("تعذّر تحميل تلاوة " + reciter.name + ". تحقّق من الاتصال.");
        stop();
        return;
      }

      /* glue verses from i on, up to 8 minutes (long surahs are played in 8-minute parts, all already downloaded) */
      const gapS = Math.round(gap * SR), lead = Math.round(LEAD_IN * SR);
      plan.slice(i, Math.min(end + 1, i + 8)).forEach((x) => { getPcm(x.url); });
      const chunks = [], starts = [];
      let t = LEAD_IN, j = i;
      while (j <= end) {
        const d = await getPcm(plan[j].url);
        if (mySession !== session) return;
        if (!d) {
          if (j === i) { if (hooks.onError) hooks.onError("تعذّر تشغيل تلاوة " + reciter.name + "."); stop(); return; }
          break;
        }
        const add = (j > i ? gapS / SR : 0) + d.length / SR;
        if (j > i && t + add > PART_MAX) break;
        starts.push(t + (j > i ? gapS / SR : 0)); chunks.push(d); t += add; j++;
        if (j <= end && j + 6 <= end) getPcm(plan[j + 6].url);
      }
      setLoading(null);
      setPart({ first: i, last: j - 1, starts, url: URL.createObjectURL(buildWav(chunks, gapS, lead)), own: true }, 0);
      enter(i);
      prepareAhead(mySession);
    }

    /* last plan index of what is downloaded before playing: the rest of this surah, or the whole memorization list */
    function rangeEnd(i) {
      if (qRest || state.queue) { extendPlan(i + 2000); return plan.length - 1; }
      const first = plan[i];
      const n = (first.bas ? 1 : 0) + (hooks.getSurahVerseCount(first.s) - first.v + 1);
      extendPlan(i + n);
      let k = i;
      while (k + 1 < plan.length && k + 1 < i + n && plan[k + 1].s === first.s) k++;
      return k;
    }

    /* download (and prepare) in order, 4 at a time, until 8 minutes of recitation from i are ready, or the range end;
       the progress shown is the larger of "files of this range" and "minutes of the first part" */
    const fetched = new Set();
    async function downloadFirstPart(i, end, mySession) {
      const total = end - i + 1;
      let next = i, failed = false;
      const readyDur = () => {
        let t = 0, k = i;
        while (k <= end && pcm.has(plan[k].url)) { t += pcm.get(plan[k].url).length / SR; k++; }
        return { t, k };
      };
      const enough = () => { const r = readyDur(); return r.k > end || r.t >= PART_MAX; };
      const progress = () => {
        const r = readyDur();
        setLoading(Math.min(99, Math.max(Math.round(((r.k - i) / total) * 100), Math.round((r.t / PART_MAX) * 100))));
      };
      if (enough()) return true;
      setLoading(0);
      const worker = async () => {
        while (mySession === session && !failed && next <= end && !enough()) {
          const k = next++;
          if (!(await getPcm(plan[k].url))) failed = true;
          fetched.add(plan[k].url);
          if (mySession === session) progress();
        }
      };
      await Promise.all([worker(), worker(), worker(), worker()]);
      if (mySession !== session) return false;
      return !failed || pcm.has(plan[i].url);
    }
    function setLoading(p) {
      if (state.loading === p) return;
      state.loading = p;
      hooks.onUIUpdate();
    }

    el.addEventListener("playing", () => { setBuffering(false); updateMediaSessionState(); hooks.onUIUpdate(); });
    el.addEventListener("waiting", () => { if (state.s && !userPaused) setBuffering(true); });
    el.addEventListener("ended", () => {
      if (!state.s || !part) return;
      const my = session;
      const next = part.last + 1;
      extendPlan(next + 1);
      if (next >= plan.length) return finish(my);
      /* the chosen pause between verses also applies where one glued part hands over to the next */
      const gap = hooks.getGapSec() || 0;
      if (gap > 0) setTimeout(() => { if (my === session) startAt(next, my); }, gap * 1000);
      else startAt(next, my);
    });
    el.addEventListener("error", () => {
      if (!state.s || !el.getAttribute("src") || el.src === SILENT) return;
      if (hooks.onError) hooks.onError("تعذّر تشغيل التلاوة. تحقّق من الاتصال.");
      stop();
    });

    /* ---- follow the position: which verse is being recited ---- */
    function follow() {
      if (!part || !state.s) return;
      const t = el.currentTime;
      let j = part.first;
      for (let k = part.first; k <= part.last; k++) { if (part.starts[k - part.first] <= t + 0.02) j = k; else break; }
      if (j !== ci) enter(j);
    }
    el.addEventListener("timeupdate", follow);
    setInterval(() => { if (!el.paused) follow(); }, 100);

    function enter(j) {
      const prev = plan[ci];
      if (prev && ci !== j && !prev.bas) hooks.onVerseListened(prev.s, prev.v);
      ci = j;
      const t = plan[j];
      state.s = t.s; state.v = t.v; state.bas = t.bas;
      if (state.queue || qRest) {
        state.queue = plan.slice(j + 1).map((x) => [x.s, x.v, x.rep]).concat(qRest || []);
      }
      if (!t.bas) hooks.onSaveListenPos(t.s, t.v, reciter.id);
      updateMediaSession(t.s, t.v);
      if (state.onStep) state.onStep(t.s, t.v, t.rep || 1);
      if (document.hidden) pendingViewSync = { s: t.s, v: t.v };
      else { pendingViewSync = null; hooks.onSyncView(t.s, t.v); hooks.onMarkPlaying(); }
      hooks.onUIUpdate();
      prepareAhead(session);
    }

    function finish(mySession) {
      if (mySession !== session) return;
      const prev = plan[ci];
      if (prev && !prev.bas) hooks.onVerseListened(prev.s, prev.v);
      const done = state.onDone, wasQueue = !!(state.queue || qRest);
      ci = -1;
      stop();
      if (wasQueue) { if (done) done(); }
      else hooks.onComplete();
    }

    function setBuffering(on) { if (hooks.onBuffering) hooks.onBuffering(on); }

    /* ---- public controls ---- */
    function playVerse(s, v, opt) {
      opt = opt || {};
      session++;
      const my = session;
      if (!opt.keep) { state.queue = null; state.onStep = null; state.onDone = null; }
      qRest = state.queue ? state.queue.map((x) => x.slice()) : null;
      plan = [mk({ s, v, bas: !!opt.bas }, opt.rep)];
      planEnded = false;
      ci = -1;
      userPaused = false;
      const bas = plan[0].bas;
      state.s = s; state.v = v; state.bas = bas;
      /* unlock the player inside the tap (iOS), the real file follows */
      try { el.pause(); el.src = SILENT; const p = el.play(); if (p && p.catch) p.catch(() => {}); } catch (_) {}
      if (!bas) hooks.onSaveListenPos(s, v, reciter.id);
      updateMediaSession(s, v);
      if (!document.hidden) hooks.onMarkPlaying();
      hooks.onUIUpdate();
      part = null;
      startAt(0, my);
    }
    function playFrom(s, v) { playVerse(s, v, { bas: v === 1 }); }
    function playQueue(items, onStep, onDone) {
      if (!items || !items.length) return;
      state.queue = items.slice(1);
      state.onStep = onStep;
      state.onDone = onDone;
      const [s, v, rep] = items[0];
      playVerse(s, v, { keep: true, rep });
    }

    function jumpTo(j) {
      if (!state.s) return;
      extendPlan(j + 1);
      if (j < 0 || j >= plan.length) return;
      if (part && j >= part.first && j <= part.last) {
        try { el.currentTime = part.starts[j - part.first] + 0.001; } catch (_) {}
        if (userPaused) { userPaused = false; el.play().catch(() => {}); }
        enter(j);
        return;
      }
      session++;
      startAt(j, session);
    }
    function msNext() {
      if (!state.s) return;
      extendPlan(ci + 2);
      if (ci + 1 >= plan.length) { finish(session); return; }
      jumpTo(ci + 1);
    }
    function msPrev() {
      if (!state.s) return;
      const t = plan[ci];
      if (!t) return;
      if (state.queue || qRest || t.bas) { jumpTo(ci); return; }
      const p = plan[ci - 1];
      if (p && !p.bas && p.s === t.s && p.v === t.v - 1) { jumpTo(ci - 1); return; }
      let target = null;
      if (t.v > 1) target = { s: t.s, v: t.v - 1 };
      else if (t.s > 1) target = { s: t.s - 1, v: hooks.getSurahVerseCount(t.s - 1) };
      if (!target) { jumpTo(ci); return; }
      playVerse(target.s, target.v, { keep: false });
      if (!document.hidden) hooks.onSyncView(target.s, target.v);
    }
    function msRestart() { jumpTo(ci); }

    function isPaused() { return !state.s || userPaused; }
    function togglePause() {
      if (!state.s) return;
      if (userPaused) { userPaused = false; el.play().catch(() => {}); }
      else { userPaused = true; el.pause(); }
      updateMediaSessionState();
      hooks.onUIUpdate();
    }
    function stop() {
      session++;
      userPaused = false;
      pendingViewSync = null;
      state.s = 0; state.v = 0; state.bas = false; state.inGap = false; state.gapNext = null;
      state.queue = null; state.onStep = null; state.onDone = null;
      state.loading = null;
      qRest = null; plan = []; ci = -1;
      try { el.pause(); } catch (_) {}
      if (part && part.own) { const u = part.url; setTimeout(() => { try { URL.revokeObjectURL(u); } catch (_) {} }, 1000); }
      part = null;
      el.removeAttribute("src");
      try { el.load(); } catch (_) {}
      setBuffering(false);
      updateMediaSessionState();
      hooks.onClearUI();
    }
    function setReciter(next) {
      reciter = next;
      pcm.clear(); pcmPending.clear(); fetched.clear();
      if (state.s) playVerse(state.s, state.v, { keep: !!state.queue, bas: state.bas });
    }

    /* ---- lock screen ---- */
    function bindMediaHandlers() {
      if (!("mediaSession" in navigator)) return;
      const ms = navigator.mediaSession, on = (k, f) => { try { ms.setActionHandler(k, f); } catch (_) {} };
      on("play", () => { if (isPaused()) togglePause(); });
      on("pause", () => { if (!isPaused()) togglePause(); });
      on("nexttrack", msNext);
      on("previoustrack", msPrev);
      on("seekbackward", null);
      on("seekforward", null);
      on("stop", stop);
    }
    let handlersBound = false;
    function updateMediaSession(s, v) {
      if (!("mediaSession" in navigator)) return;
      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: `سورة ${hooks.getSurahName(s)}، الآية ${v}`,
          artist: reciter.name,
          album: "مصحف التدبر"
        });
      } catch (_) {}
      if (!handlersBound) { handlersBound = true; bindMediaHandlers(); }
    }
    function updateMediaSessionState() {
      if (!("mediaSession" in navigator)) return;
      try {
        const ps = state.s ? (userPaused ? "paused" : "playing") : "none";
        /* only when it really changes: setting it again at every verse is not needed by iOS */
        if (navigator.mediaSession.playbackState !== ps) navigator.mediaSession.playbackState = ps;
        if (!state.s) navigator.mediaSession.metadata = null;
      } catch (_) {}
    }

    document.addEventListener("visibilitychange", () => {
      if (document.hidden || !state.s) return;
      follow();
      if (pendingViewSync) { const t = pendingViewSync; pendingViewSync = null; hooks.onSyncView(t.s, t.v); }
      hooks.onMarkPlaying();
    });

    /* car mode is not needed with this engine (one plain player everywhere) */
    const noop = () => false;

    return {
      state,
      engine: "continu",
      playVerse,
      playFrom,
      playQueue,
      togglePause,
      stop,
      setReciter,
      isPaused,
      updateMediaSessionState,
      msNext,
      msPrev,
      msRestart,
      setCarMode: noop,
      toggleCarMode: noop,
      isCarMode: noop
    };
  }

  global.MushafAudio2 = { createContinuousEngine };
})(window);
