/* ============================================================================
 * مصحف التدبر — Audio Engine (v10 — Progressive Glued Continuous WAV + Single <audio>)
 * ----------------------------------------------------------------------------
 * Combines ALL four proven requirements simultaneously:
 *
 *  1. Zero Car Bluetooth / CarPlay / Wi-Fi chopping:
 *     - Plays 100% through ONE single DOM-attached HTML5 <audio> element
 *       (OS hardware pipeline: AVPlayer / MediaPlayer with deep wireless buffer).
 *     - ZERO live Web Audio AudioContext playback, ZERO 8 kHz looping anchor.
 *
 *  2. Zero delay between verses:
 *     - Decodes verses offline (OfflineAudioContext — never touches hardware),
 *       trims leading & trailing dead silence (voiceBounds + 40ms/25ms guard +
 *       8ms smooth edge fade), and glues consecutive verses sample-to-sample
 *       into ONE continuous 24 kHz mono WAV Blob (inserting exact gapSec()
 *       silence only when requested).
 *
 *  3. Instant start (~0.3–0.5s) even on long surahs:
 *     - Block 0 (Quick-Start): glues just enough verses to reach >= 12 s
 *       (1–4 verses) and starts playing right away.
 *     - Block 1 (Bridge): builds in ~2 s (up to 60 s / 15 verses), guaranteed
 *       ready in RAM long before Block 0 ends.
 *     - Block 2+ (Long Continuous): builds in background up to 4 minutes (240 s)
 *       of continuous trimmed verses into a single unbroken WAV Blob (and seals
 *       early if < 5 s remain so it is always ready synchronously).
 *
 *  4. Uninterrupted playback with phone screen locked:
 *     - For minutes at a time there is NO `el.src` switch at all.
 *     - At block boundaries, the pre-built next block is swapped and played
 *       SYNCHRONOUSLY inside `ended` (no await/setTimeout), with a `switching`
 *       guard so synthetic `pause` events fired by iOS/Android during `src`
 *       reassignment NEVER falsely set `userPaused = true`.
 *     - Next/Prev verse inside the active block seeks `el.currentTime` in 0 ms.
 * ============================================================================ */

(function (global) {
  "use strict";

  const RECITERS = [
    { id: "ghamdi",     name: "سعد الغامدي",             dir: "Ghamadi_40kbps" },
    { id: "muaiqly",    name: "ماهر المعيقلي",           dir: "MaherAlMuaiqly128kbps" },
    { id: "abdulbasit", name: "عبد الباسط عبد الصمد",    dir: "Abdul_Basit_Murattal_192kbps" },
    { id: "husary",     name: "محمود خليل الحصري",       dir: "Husary_128kbps" },
    { id: "dossari",    name: "ياسر الدوسري",            dir: "Yasser_Ad-Dussary_128kbps" },
    { id: "minshawi",   name: "محمد صديق المنشاوي",      dir: "Minshawy_Murattal_128kbps" },
    { id: "shuraim",    name: "سعود الشريم",             dir: "Saood_ash-Shuraym_128kbps" },
    { id: "shatri",     name: "أبو بكر الشاطري",         dir: "Abu_Bakr_Ash-Shaatree_128kbps" },
    { id: "rifai",      name: "هاني الرفاعي",            dir: "Hani_Rifai_192kbps" },
    { id: "tablawi",    name: "محمد محمود الطبلاوي",     dir: "Mohammad_al_Tablaway_128kbps" },
    { id: "qatami",     name: "ناصر القطامي",            dir: "Nasser_Alqatami_128kbps" },
    { id: "fares",      name: "فارس عباد",               dir: "Fares_Abbad_64kbps" },
    { id: "ajamy",      name: "أحمد العجمي",             dir: "ahmed_ibn_ali_al_ajamy_128kbps" },
    { id: "matroud",    name: "عبد الله المطرود",        dir: "Abdullah_Matroud_128kbps" },
    { id: "juhany",     name: "عبد الله عواد الجهني",    dir: "Abdullaah_3awwaad_Al-Juhaynee_128kbps" },
    { id: "salamah",    name: "ياسر سلامة",              dir: "Yaser_Salamah_128kbps" },
    { id: "alijaber",   name: "علي جابر",                dir: "Ali_Jaber_64kbps" },
    { id: "hudhaify",   name: "علي الحذيفي",             dir: "Hudhaify_128kbps" },
    { id: "ayyoub",     name: "محمد أيوب",               dir: "Muhammad_Ayyoub_128kbps" },
    { id: "bukhatir",   name: "صلاح بوخاطر",             dir: "Salaah_AbdulRahman_Bukhatir_128kbps" }
  ];

  const GAPS = [0, 0.3, 0.6, 1, 2];

  const CONFIG = {
    SR: 24000,               // 24 kHz mono 16-bit WAV (~2.8 MB/min, full vocal fidelity)
    KEEP_IN: 0.04,           // 40 ms kept before voice starts (never clips first letter)
    KEEP_OUT: 0.025,         // 25 ms kept after voice ends
    START_LEAD_SEC: 0.14,    // 140 ms gentle lead-in on fresh start (Bluetooth wake cushion)
    EDGE_FADE_SEC: 0.008,    // 8 ms fade at cut edges (zero clicks/pops)
    FIRST_BLOCK_MIN_SEC: 8,  // Tier 0 (Quick-Start): starts in ~0.3–0.5s (1–2 verses)
    FIRST_BLOCK_MAX_VERSES: 3,
    BRIDGE_BLOCK_MAX_SEC: 60,// Tier 1 (Bridge): builds in ~2s, always ready before Tier 0 ends
    BRIDGE_BLOCK_MAX_VERSES: 15,
    LONG_BLOCK_MAX_SEC: 240, // Tier 2+ (Long Continuous): 4 min unbroken WAV (~11.5 MB)
    LONG_BLOCK_MAX_VERSES: 40,
    EARLY_SEAL_MARGIN_SEC: 5,// Seal background block early if <5s left in active block
    MAX_PCM_CACHE: 40,       // Trimmed Int16 verses cached in RAM (~4 MB)
    FETCH_TIMEOUT_MS: 12000,
    STALL_TIMEOUT_MS: 12000,
    MAX_PLAY_RETRIES: 2
  };

  /* --------------------------------------------------------------------------
   * PCM Trimming & Continuous WAV Gluing Helpers
   * ------------------------------------------------------------------------ */

  function pad3(x) {
    return String(x).padStart(3, "0");
  }

  function configureAudioSession() {
    try {
      if (navigator.audioSession && navigator.audioSession.type !== "playback") {
        navigator.audioSession.type = "playback";
      }
    } catch (_) {}
  }

  /**
   * Detects voice start/end on mono Float32 PCM at CONFIG.SR and returns a
   * trimmed Int16Array with smooth 8 ms edge fades (zero clicks, zero dead air).
   */
  function trimToInt16(samples, sr) {
    const W = Math.max(1, Math.round(sr * 0.01));
    const n = Math.floor(samples.length / W);
    const rms = new Float32Array(n);
    let peak = 0;
    for (let i = 0; i < n; i++) {
      let q = 0;
      for (let j = i * W, e = j + W; j < e; j++) q += samples[j] * samples[j];
      rms[i] = Math.sqrt(q / W);
      if (rms[i] > peak) peak = rms[i];
    }

    let from = 0;
    let to = samples.length;
    if (n >= 4 && peak >= 0.003) {
      const sorted = Array.from(rms).sort((a, b) => a - b);
      // Cap noise floor so verses with continuous elongation (e.g. الم، كهيعص)
      // and little dead air never push `thr` above the actual voice peak!
      const rawNoise = sorted[Math.floor(n * 0.05)] || 0;
      const noise = Math.min(rawNoise, peak * 0.06, 0.012);
      const thr = Math.max(0.005, Math.min(peak * 0.15, Math.max(peak * 0.08, noise * 2.5)));
      const soft = Math.max(thr * 0.35, noise * 1.5);
      let i = 0;
      while (i < n - 1 && !(rms[i] > thr && rms[i + 1] > thr)) i++;
      if (i < n - 1) {
        for (let g = 0; g < 8 && i > 0 && rms[i - 1] > soft; g++) i--;
        const endThr = Math.min(0.02, Math.max(0.004, peak * 0.08));
        let b = samples.length - 1;
        const step = Math.max(1, Math.floor(sr / 1000));
        while (b > i * W && Math.abs(samples[b]) < endThr) b -= step;
        const candFrom = Math.max(0, i * W - Math.round(CONFIG.KEEP_IN * sr));
        const candTo = Math.min(samples.length, b + Math.round(CONFIG.KEEP_OUT * sr));
        // Hard safety guard: never collapse a verse to near-zero length
        const minKeep = Math.min(samples.length, Math.max(Math.round(sr * 0.35), Math.round(samples.length * 0.25)));
        if (candTo - candFrom >= minKeep) {
          from = candFrom;
          to = candTo;
        }
      }
    }

    const len = Math.max(1, to - from);
    const out = new Int16Array(len);
    const fadeLen = Math.min(Math.round(CONFIG.EDGE_FADE_SEC * sr), Math.floor(len / 4));
    for (let i = 0; i < len; i++) {
      let s = samples[from + i] || 0;
      if (from > 0 && i < fadeLen) s *= i / fadeLen;
      else if (to < samples.length && i >= len - fadeLen) s *= (len - 1 - i) / fadeLen;
      s = Math.max(-1, Math.min(1, s));
      out[i] = s < 0 ? Math.round(s * 32768) : Math.round(s * 32767);
    }
    return out;
  }

  /**
   * Glues an array of trimmed Int16Array chunks into ONE 16-bit mono WAV Blob
   * and returns `{ blob, url, starts, ends, duration }`.
   */
  function glueChunksToWav(chunks, gapSec, leadSec) {
    const sr = CONFIG.SR;
    const gapSamples = Math.max(0, Math.round((gapSec || 0) * sr));
    const leadSamples = Math.max(0, Math.round((leadSec || 0) * sr));

    let totalSamples = leadSamples;
    const starts = [];
    const ends = [];
    for (let i = 0; i < chunks.length; i++) {
      if (i > 0) totalSamples += gapSamples;
      starts.push(totalSamples / sr);
      totalSamples += chunks[i].length;
      ends.push(totalSamples / sr);
    }
    // Small 20 ms clean tail prevents hardware decoder truncation at block end
    const tailSamples = Math.round(0.02 * sr);
    totalSamples += tailSamples;

    const buf = new ArrayBuffer(44 + totalSamples * 2);
    const view = new DataView(buf);
    const w = (off, str) => {
      for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
    };
    w(0, "RIFF");
    view.setUint32(4, 36 + totalSamples * 2, true);
    w(8, "WAVEfmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sr, true);
    view.setUint32(28, sr * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    w(36, "data");
    view.setUint32(40, totalSamples * 2, true);

    const pcm = new Int16Array(buf, 44);
    let offset = leadSamples;
    for (let i = 0; i < chunks.length; i++) {
      if (i > 0) offset += gapSamples;
      pcm.set(chunks[i], offset);
      offset += chunks[i].length;
    }

    const blob = new Blob([buf], { type: "audio/wav" });
    return {
      blob,
      url: URL.createObjectURL(blob),
      starts,
      ends,
      duration: totalSamples / sr
    };
  }

  function resampleFloat32(samples, fromSr, toSr) {
    if (!fromSr || fromSr === toSr) return samples;
    const ratio = fromSr / toSr;
    const outLen = Math.max(1, Math.round(samples.length / ratio));
    const out = new Float32Array(outLen);
    const last = samples.length - 1;
    for (let i = 0; i < outLen; i++) {
      const pos = i * ratio;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const a = samples[Math.min(idx, last)];
      const b = samples[Math.min(idx + 1, last)];
      out[i] = a + (b - a) * frac;
    }
    return out;
  }

  function decodeOfflineToInt16(ab) {
    return new Promise((resolve) => {
      const OfflineCtx = global.OfflineAudioContext || global.webkitOfflineAudioContext;
      if (!OfflineCtx || !ab) { resolve(null); return; }
      let ctx;
      try {
        ctx = new OfflineCtx(1, 128, CONFIG.SR);
      } catch (_) {
        resolve(null);
        return;
      }
      let settled = false;
      const done = (audioBuf) => {
        if (settled) return;
        settled = true;
        if (!audioBuf) { resolve(null); return; }
        try {
          const ch0 = audioBuf.getChannelData(0);
          const norm = resampleFloat32(ch0, audioBuf.sampleRate, CONFIG.SR);
          resolve(trimToInt16(norm, CONFIG.SR));
        } catch (_) {
          resolve(null);
        }
      };
      try {
        const p = ctx.decodeAudioData(ab.slice(0), done, () => done(null));
        if (p && typeof p.then === "function") p.then(done, () => done(null));
      } catch (_) {
        done(null);
      }
    });
  }

  /* --------------------------------------------------------------------------
   * Trimmed Verse PCM Store (Network Fetch + Offline Decode + Bounded LRU)
   * ------------------------------------------------------------------------ */

  function createVerseStore(opts) {
    const pcmMap = new Map();        // url -> Int16Array (trimmed at CONFIG.SR)
    const pendingMap = new Map();    // url -> Promise<Int16Array|null>

    let proxyUnavailable = !opts.standalone || /github\.io$/i.test(location.hostname);
    let directCorsBlocked = false;
    let offlineDecodeSupported = Boolean(global.OfflineAudioContext || global.webkitOfflineAudioContext);

    const toProxiedUrl = (url) => "/audio/" + url.split("/data/")[1];

    async function fetchWithTimeout(reqUrl, init) {
      const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), CONFIG.FETCH_TIMEOUT_MS) : null;
      try {
        return await fetch(reqUrl, ctrl ? Object.assign({}, init, { signal: ctrl.signal }) : init);
      } finally {
        if (timer) clearTimeout(timer);
      }
    }

    function evictIfNeeded() {
      while (pcmMap.size > CONFIG.MAX_PCM_CACHE) {
        const oldest = pcmMap.keys().next().value;
        if (!oldest) break;
        pcmMap.delete(oldest);
      }
    }

    async function fetchArrayBuffer(url) {
      let res = null;
      if (!proxyUnavailable) {
        try {
          res = await fetchWithTimeout(toProxiedUrl(url));
          const ct = (res.headers.get("content-type") || "").toLowerCase();
          if (res.status === 404 || (res.ok && !/audio|octet-stream/.test(ct))) {
            proxyUnavailable = true;
            res = null;
          } else if (!res.ok) {
            res = null;
          }
        } catch (_) {
          res = null;
        }
      }

      if (!res && !directCorsBlocked) {
        try {
          res = await fetchWithTimeout(url, { mode: "cors" });
          if (!res.ok) res = null;
        } catch (err) {
          if (navigator.onLine && err && err.name === "TypeError") {
            directCorsBlocked = true;
          }
          res = null;
        }
      }

      if (!res) return null;
      const ab = await res.arrayBuffer();
      return ab && ab.byteLength >= 128 ? ab : null;
    }

    function getTrimmedPcm(url) {
      if (!offlineDecodeSupported) return Promise.resolve(null);
      if (pcmMap.has(url)) {
        const hit = pcmMap.get(url);
        pcmMap.delete(url);
        pcmMap.set(url, hit);
        return Promise.resolve(hit);
      }
      if (pendingMap.has(url)) return pendingMap.get(url);

      const p = (async () => {
        const ab = await fetchArrayBuffer(url);
        if (!ab) { pendingMap.delete(url); return null; }
        const pcm = await decodeOfflineToInt16(ab);
        pendingMap.delete(url);
        if (!pcm) return null;
        pcmMap.set(url, pcm);
        evictIfNeeded();
        return pcm;
      })().catch(() => {
        pendingMap.delete(url);
        return null;
      });

      pendingMap.set(url, p);
      return p;
    }

    function getDirectOrProxyUrl(url) {
      return proxyUnavailable ? url : toProxiedUrl(url);
    }

    function clearAll() {
      pcmMap.clear();
      pendingMap.clear();
    }

    return {
      canGlue: () => offlineDecodeSupported && !(proxyUnavailable && directCorsBlocked),
      getTrimmedPcm,
      getDirectOrProxyUrl,
      clearAll
    };
  }

  /* --------------------------------------------------------------------------
   * Main Audio Engine (Progressive Glued Continuous WAV on ONE <audio>)
   * ------------------------------------------------------------------------ */

  function createAudioEngine(hooks) {
    let reciter = hooks.getReciter();
    let sessionId = 0;         // Incremented on every user play / stop / reciter change
    let userPaused = false;
    let isBuffering = false;
    let switching = false;     // Suppresses synthetic browser `pause` during `el.src` swap
    let switchTimer = null;
    let unlockingUrl = "";     // Blob URL of the 40ms silent gesture-unlock WAV (ignored by listeners)
    let pendingViewSync = null;
    let stallTimer = null;
    let retryTimer = null;
    let retryCount = 0;
    let lastProgressTime = -1;
    let lastProgressAt = 0;
    let audioEl = null;

    // Continuous glued block state
    // block = { url, duration, gapSec, tier, segments: [{ s, v, bas, rep, url, start, end }], nextCursor, queueAfter }
    let activeBlock = null;
    let activeSegIdx = -1;
    let nextBlock = null;
    let buildingNextFor = 0;
    let usingFallback = false;

    // MediaSession state (bound once — zero AVRCP spam on car stereo)
    let mediaHandlersBound = false;
    let lastMetaKey = "";
    let cachedArtwork = null;

    // Public state object (backwards-compatible with js/app.js)
    const state = {
      a: null,          // single native <audio> element
      s: 0,             // current surah (1..114), 0 when stopped
      v: 0,             // current verse (1..N)
      bas: false,       // true while reciting opening basmala
      inGap: false,     // kept for backwards compatibility
      gapNext: null,
      queue: null,      // Hifz repetition queue: Array<[s, v, rep]>
      onStep: null,
      onDone: null
    };

    const audioUrl = (s, v) =>
      "https://everyayah.com/data/" + reciter.dir + "/" + pad3(s) + pad3(v) + ".mp3";

    const targetToUrl = (t) =>
      !t ? "" : (t.bas && t.s !== 1 && t.s !== 9 ? audioUrl(1, 1) : audioUrl(t.s, t.v));

    const store = createVerseStore({ standalone: hooks.standalone });

    function setBuffering(on) {
      if (isBuffering === on) return;
      isBuffering = on;
      if (hooks.onBuffering) hooks.onBuffering(on);
    }

    function reportProgress(cur, dur) {
      if (hooks.onProgress) hooks.onProgress(cur, dur);
    }

    function isPaused() {
      if (!state.s) return true;
      if (switching) return userPaused;
      return userPaused || (audioEl ? audioEl.paused : true);
    }

    function revokeBlock(blk) {
      if (blk && blk.url && blk.url.startsWith("blob:")) {
        if (!audioEl || audioEl.src !== blk.url) {
          try { URL.revokeObjectURL(blk.url); } catch (_) {}
        }
      }
    }

    function markSwitching() {
      switching = true;
      if (switchTimer) clearTimeout(switchTimer);
      switchTimer = setTimeout(() => { switching = false; }, 500);
    }

    function clearSwitching() {
      switching = false;
      if (switchTimer) { clearTimeout(switchTimer); switchTimer = null; }
    }

    /* ---- Single DOM-attached Hardware <audio> Element ---- */

    function ensureAudioEl() {
      if (audioEl) return audioEl;
      configureAudioSession();
      const el = document.createElement("audio");
      el.id = "mushaf-audio";
      el.preload = "auto";
      el.setAttribute("playsinline", "");
      el.setAttribute("webkit-playsinline", "");
      el.style.display = "none";

      if (document.body) {
        document.body.appendChild(el);
      } else {
        document.addEventListener("DOMContentLoaded", () => {
          if (audioEl && !audioEl.parentNode && document.body) {
            document.body.appendChild(audioEl);
          }
        }, { once: true });
      }

      const isUnlockEvent = () => Boolean(unlockingUrl && el.src === unlockingUrl);

      el.addEventListener("loadedmetadata", () => {
        if (!state.s || isUnlockEvent()) return;
        if (usingFallback) {
          updatePositionState(el.duration || 0, el.currentTime || 0);
        } else if (activeBlock && activeSegIdx >= 0) {
          const seg = activeBlock.segments[activeSegIdx];
          if (seg) updatePositionState(seg.end - seg.start, 0);
        }
      });

      el.addEventListener("playing", () => {
        if (!state.s || isUnlockEvent()) return;
        clearSwitching();
        userPaused = false;
        retryCount = 0;
        lastProgressTime = el.currentTime || 0;
        lastProgressAt = Date.now();
        setBuffering(false);
        updateMediaSessionState();
        hooks.onUIUpdate();
      });

      el.addEventListener("waiting", () => {
        if (isUnlockEvent()) return;
        if (state.s && !userPaused && !switching) {
          setBuffering(true);
        }
      });

      el.addEventListener("timeupdate", () => {
        if (!state.s || isUnlockEvent()) return;
        const cur = el.currentTime || 0;
        if (cur !== lastProgressTime) {
          lastProgressTime = cur;
          lastProgressAt = Date.now();
        }
        if (usingFallback) {
          if (!document.hidden && isFinite(el.duration) && el.duration > 0) {
            reportProgress(cur, el.duration);
          }
          return;
        }
        if (activeBlock) {
          syncActiveSegment(cur);
        }
      });

      el.addEventListener("pause", () => {
        if (!state.s || isUnlockEvent()) return;
        // CRITICAL: Never treat synthetic pause during src switch or ended as user pause!
        if (switching || el.ended) return;
        userPaused = true;
        setBuffering(false);
        updateMediaSessionState();
        hooks.onUIUpdate();
      });

      el.addEventListener("ended", () => {
        if (!state.s || isUnlockEvent()) return;
        if (usingFallback) {
          onFallbackVerseEnded(sessionId);
        } else {
          onBlockEnded(sessionId);
        }
      });

      el.addEventListener("error", () => {
        if (!state.s || isUnlockEvent() || !el.getAttribute("src")) return;
        handlePlaybackError(el, sessionId);
      });

      audioEl = el;
      state.a = el;
      return el;
    }

    /* ---- Segment Tracking Inside the Continuous Glued WAV ---- */

    function findSegmentIndex(block, timeSec) {
      const segs = block.segments;
      let idx = 0;
      for (let i = 0; i < segs.length; i++) {
        if (segs[i].start <= timeSec + 0.03) idx = i;
        else break;
      }
      return idx;
    }

    function applySegmentUI(seg, prevSeg, block) {
      if (prevSeg && prevSeg.s && !prevSeg.bas) {
        hooks.onVerseListened(prevSeg.s, prevSeg.v);
      }
      state.s = seg.s;
      state.v = seg.v;
      state.bas = !!seg.bas;
      if (!seg.bas) hooks.onSaveListenPos(seg.s, seg.v, reciter.id);
      updateMediaSession(seg.s, seg.v);
      updatePositionState(seg.end - seg.start, 0);
      if (state.onStep) state.onStep(seg.s, seg.v, seg.rep || 1);

      if (document.hidden) {
        pendingViewSync = { s: seg.s, v: seg.v };
      } else {
        pendingViewSync = null;
        hooks.onSyncView(seg.s, seg.v);
        hooks.onMarkPlaying();
      }
      hooks.onUIUpdate();

      // If gap or surah-loop setting changed mid-block, refresh pre-built nextBlock
      if (nextBlock) {
        const lastSeg = block.segments[block.segments.length - 1];
        const expectedNext = block.queueAfter === null && lastSeg
          ? hooks.getNextPlay(lastSeg.s, lastSeg.v, lastSeg.bas)
          : null;
        const firstNext = nextBlock.segments[0];
        const loopChanged = block.queueAfter === null && (
          (!expectedNext && !!firstNext) ||
          (expectedNext && firstNext && (
            expectedNext.s !== firstNext.s ||
            expectedNext.v !== firstNext.v ||
            Boolean(expectedNext.bas) !== Boolean(firstNext.bas)
          ))
        );
        if (nextBlock.gapSec !== (hooks.getGapSec() || 0) || loopChanged) {
          revokeBlock(nextBlock);
          nextBlock = null;
          ensureNextBlockBuilt(sessionId);
        }
      }
    }

    function syncActiveSegment(curTime) {
      if (!activeBlock || !activeBlock.segments.length) return;
      const idx = findSegmentIndex(activeBlock, curTime);
      const seg = activeBlock.segments[idx];
      if (!seg) return;

      if (idx !== activeSegIdx) {
        const prevIdx = activeSegIdx;
        const prevSeg = prevIdx >= 0 ? activeBlock.segments[prevIdx] : null;
        // Credit any short verses skipped when timeupdate was throttled (screen off)
        if (prevIdx >= 0 && idx > prevIdx + 1) {
          for (let k = prevIdx; k < idx - 1; k++) {
            const skipped = activeBlock.segments[k];
            if (skipped && skipped.s && !skipped.bas) {
              hooks.onVerseListened(skipped.s, skipped.v);
            }
          }
        }
        // If user toggled Surah Loop mid-block and we just crossed a surah boundary, respect it
        if (activeBlock.queueAfter === null && prevSeg && idx === prevIdx + 1 && prevSeg.s !== seg.s) {
          const expected = hooks.getNextPlay(prevSeg.s, prevSeg.v, prevSeg.bas);
          if (expected && (expected.s !== seg.s || expected.v !== seg.v || Boolean(expected.bas) !== Boolean(seg.bas))) {
            if (!prevSeg.bas) hooks.onVerseListened(prevSeg.s, prevSeg.v);
            playVerse(expected.s, expected.v, { bas: !!expected.bas, autoAdvance: true });
            return;
          }
        }
        const creditedPrev = prevIdx >= 0 ? activeBlock.segments[idx > prevIdx ? idx - 1 : prevIdx] : null;
        activeSegIdx = idx;
        applySegmentUI(seg, creditedPrev, activeBlock);
      }

      if (!document.hidden) {
        const segDur = Math.max(0.1, seg.end - seg.start);
        const segPos = Math.max(0, Math.min(segDur, curTime - seg.start));
        reportProgress(segPos, segDur);
      }
    }

    /* ---- Progressive Continuous Block Builder ---- */

    /**
     * Builds a continuous glued WAV block starting from `firstTarget` (or queue items).
     * - Tier 0 (Quick-Start): stops once duration >= 12 s or 4 verses -> starts in ~0.4s.
     * - Tier 1 (Bridge): up to 60 s / 15 verses -> builds in ~2s, guaranteed ready before Tier 0 ends.
     * - Tier 2+ (Long): up to 4 minutes (240 s) / 40 verses -> unbroken background audio.
     * Also seals early if the active block has <= 5 s remaining so `nextBlock` is always ready in RAM.
     */
    async function buildContinuousBlock(startTarget, queueItems, tier, mySessionId) {
      const isFirst = tier === 0;
      const gapSec = hooks.getGapSec() || 0;
      const minDur = isFirst ? CONFIG.FIRST_BLOCK_MIN_SEC : 0;
      const maxDur = tier === 0
        ? CONFIG.FIRST_BLOCK_MIN_SEC * 2
        : (tier === 1 ? CONFIG.BRIDGE_BLOCK_MAX_SEC : CONFIG.LONG_BLOCK_MAX_SEC);
      const maxCount = tier === 0
        ? CONFIG.FIRST_BLOCK_MAX_VERSES
        : (tier === 1 ? CONFIG.BRIDGE_BLOCK_MAX_VERSES : CONFIG.LONG_BLOCK_MAX_VERSES);

      // 1. Collect candidate targets for this block
      const planned = [];
      let nextCursor = null;
      let queueAfter = null;

      if (queueItems) {
        const slice = queueItems.slice(0, maxCount);
        for (const [qs, qv, rep] of slice) {
          planned.push({ s: qs, v: qv, bas: false, rep: rep || 1, url: audioUrl(qs, qv) });
        }
        queueAfter = queueItems.slice(slice.length);
      } else {
        let cur = startTarget;
        for (let i = 0; i < maxCount && cur; i++) {
          const bas = !!cur.bas && cur.s !== 1 && cur.s !== 9;
          planned.push({ s: cur.s, v: cur.v, bas, rep: 1, url: targetToUrl({ s: cur.s, v: cur.v, bas }) });
          cur = hooks.getNextPlay(cur.s, cur.v, bas);
        }
        nextCursor = cur || null;
      }

      if (!planned.length) return null;

      // 2. Download & decode offline in small parallel batches, stopping as soon as target duration is reached
      const chunks = [];
      const chosen = [];
      let totalDur = 0;
      const batchSize = isFirst ? 2 : 4;

      for (let i = 0; i < planned.length; i += batchSize) {
        if (mySessionId !== sessionId) return null;

        // Deadline guard: if active block is about to finish, seal what we already have
        // so `nextBlock` is 100% ready synchronously when `ended` fires!
        if (!isFirst && chosen.length > 0 && audioEl && isFinite(audioEl.duration) && audioEl.duration > 0) {
          const rem = audioEl.duration - (audioEl.currentTime || 0);
          if (rem <= CONFIG.EARLY_SEAL_MARGIN_SEC) {
            if (queueItems) queueAfter = queueItems.slice(chosen.length);
            else nextCursor = { s: planned[i].s, v: planned[i].v, bas: planned[i].bas };
            break;
          }
        }

        const batch = planned.slice(i, i + batchSize);
        const pcms = await Promise.all(batch.map((t) => store.getTrimmedPcm(t.url)));
        if (mySessionId !== sessionId) return null;

        let failed = false;
        for (let j = 0; j < batch.length; j++) {
          const pcm = pcms[j];
          if (!pcm) { failed = true; break; }
          const dur = pcm.length / CONFIG.SR;
          // If we already have at least 1 verse and adding this exceeds maxDur, stop before it
          if (chosen.length > 0 && totalDur + dur + gapSec > maxDur) {
            if (queueItems) {
              queueAfter = queueItems.slice(chosen.length);
            } else {
              nextCursor = { s: batch[j].s, v: batch[j].v, bas: batch[j].bas };
            }
            i = planned.length; // break outer loop
            break;
          }
          chunks.push(pcm);
          chosen.push(batch[j]);
          totalDur += dur + (chosen.length > 1 ? gapSec : 0);

          // For Quick-Start Block 0: start immediately once we have >= 12s!
          if (isFirst && totalDur >= minDur) {
            const nextIdx = i + j + 1;
            if (queueItems) {
              queueAfter = queueItems.slice(chosen.length);
            } else if (nextIdx < planned.length) {
              nextCursor = { s: planned[nextIdx].s, v: planned[nextIdx].v, bas: planned[nextIdx].bas };
            }
            i = planned.length; // break outer loop
            break;
          }
        }
        if (failed) {
          // If first verse itself failed, return null so caller can retry or fallback
          if (!chosen.length) return null;
          // Otherwise glue what succeeded so far and set cursor to the failed verse
          const failIdx = chosen.length;
          if (queueItems) {
            queueAfter = queueItems.slice(failIdx);
          } else if (failIdx < planned.length) {
            nextCursor = { s: planned[failIdx].s, v: planned[failIdx].v, bas: planned[failIdx].bas };
          }
          break;
        }
      }

      if (!chunks.length) return null;

      // 3. Glue into ONE continuous WAV Blob
      const leadSec = isFirst ? CONFIG.START_LEAD_SEC : (gapSec > 0 ? gapSec : 0);
      const wav = glueChunksToWav(chunks, gapSec, leadSec);
      const segments = chosen.map((t, idx) => ({
        s: t.s,
        v: t.v,
        bas: t.bas,
        rep: t.rep,
        url: t.url,
        start: wav.starts[idx],
        end: wav.ends[idx]
      }));

      return {
        url: wav.url,
        duration: wav.duration,
        gapSec,
        tier,
        segments,
        nextCursor,
        queueAfter
      };
    }

    function ensureNextBlockBuilt(mySessionId) {
      if (mySessionId !== sessionId || !activeBlock || nextBlock || buildingNextFor === mySessionId) return;
      const isQueue = activeBlock.queueAfter !== null;
      const hasQueueMore = isQueue && activeBlock.queueAfter.length > 0;
      if (isQueue && !hasQueueMore) return;
      const lastSeg = activeBlock.segments[activeBlock.segments.length - 1];
      const nextTarget = hasQueueMore
        ? null
        : (activeBlock.nextCursor || (lastSeg ? hooks.getNextPlay(lastSeg.s, lastSeg.v, lastSeg.bas) : null));
      if (!hasQueueMore && !nextTarget) return;

      const nextTier = Math.min(2, (activeBlock.tier || 0) + 1);
      buildingNextFor = mySessionId;
      buildContinuousBlock(nextTarget, hasQueueMore ? activeBlock.queueAfter : null, nextTier, mySessionId)
        .then((blk) => {
          if (buildingNextFor === mySessionId) buildingNextFor = 0;
          if (mySessionId !== sessionId || !state.s) {
            revokeBlock(blk);
            return;
          }
          if (blk) {
            revokeBlock(nextBlock);
            nextBlock = blk;
          }
        })
        .catch(() => {
          if (buildingNextFor === mySessionId) buildingNextFor = 0;
        });
    }

    function startPlayingBlock(block, mySessionId, isAutoTransition) {
      if (mySessionId !== sessionId || !state.s || userPaused) {
        revokeBlock(block);
        return;
      }
      const el = ensureAudioEl();
      const prevBlock = activeBlock;
      const prevUnlock = unlockingUrl;
      activeBlock = block;
      activeSegIdx = 0;
      usingFallback = false;
      unlockingUrl = "";

      const firstSeg = block.segments[0];
      state.s = firstSeg.s;
      state.v = firstSeg.v;
      state.bas = !!firstSeg.bas;

      markSwitching();
      if (!isAutoTransition && !el.paused && !el.ended) {
        try { el.pause(); } catch (_) {}
      }
      el.dataset.url = firstSeg.url;
      el.src = block.url;
      // SYNCHRONOUS play() right after src assignment — critical for iOS screen-off continuity!
      safePlay(el, mySessionId);

      // Revoke old block / unlock Blob URL now that el.src has moved on
      if (prevBlock && prevBlock !== block) revokeBlock(prevBlock);
      if (prevUnlock) { try { URL.revokeObjectURL(prevUnlock); } catch (_) {} }

      startWatchdog();
      applySegmentUI(firstSeg, null, block);
      // Immediately start building the next continuous block in the background!
      ensureNextBlockBuilt(mySessionId);
    }

    function onBlockEnded(mySessionId) {
      if (mySessionId !== sessionId || !state.s || !activeBlock) return;
      // Credit any remaining uncredited verses in this block (including the last one)
      const startCredit = Math.max(0, activeSegIdx);
      for (let k = startCredit; k < activeBlock.segments.length; k++) {
        const seg = activeBlock.segments[k];
        if (seg && seg.s && !seg.bas) {
          hooks.onVerseListened(seg.s, seg.v);
        }
      }
      const lastSeg = activeBlock.segments[activeBlock.segments.length - 1];

      // Fast SYNCHRONOUS path: next block is already glued in RAM!
      if (nextBlock) {
        const ready = nextBlock;
        nextBlock = null;
        startPlayingBlock(ready, mySessionId, true);
        return;
      }

      // Check if queue or recitation finished
      if (activeBlock.queueAfter !== null) {
        if (!activeBlock.queueAfter.length) {
          const done = state.onDone;
          stop();
          if (done) done();
          return;
        }
        // Build next queue block (rare fallback if user jumped near end before prebuild completed)
        const remainingQueue = activeBlock.queueAfter.slice();
        setBuffering(true);
        buildContinuousBlock(null, remainingQueue, 1, mySessionId).then((blk) => {
          if (mySessionId !== sessionId || !state.s || userPaused) { revokeBlock(blk); return; }
          if (blk) startPlayingBlock(blk, mySessionId, true);
          else {
            state.queue = remainingQueue.slice(1);
            playFallbackSingle(remainingQueue[0][0], remainingQueue[0][1], false, mySessionId, true);
          }
        });
        return;
      }

      const nextTarget = lastSeg ? hooks.getNextPlay(lastSeg.s, lastSeg.v, lastSeg.bas) : null;
      if (!nextTarget) {
        stop();
        hooks.onComplete();
        return;
      }

      // Rare path (block ended before background prebuild finished): build & play
      setBuffering(true);
      buildContinuousBlock(nextTarget, null, 0, mySessionId).then((blk) => {
        if (mySessionId !== sessionId || !state.s || userPaused) { revokeBlock(blk); return; }
        if (blk) startPlayingBlock(blk, mySessionId, true);
        else playFallbackSingle(nextTarget.s, nextTarget.v, !!nextTarget.bas, mySessionId, true);
      });
    }

    /* ---- Direct Single-MP3 Fallback (only if offline decode/CORS unavailable) ---- */

    function playFallbackSingle(s, v, bas, mySessionId, isAutoTransition) {
      if (mySessionId !== sessionId || !state.s || userPaused) return;
      const el = ensureAudioEl();
      const prevUnlock = unlockingUrl;
      usingFallback = true;
      unlockingUrl = "";
      revokeBlock(activeBlock); activeBlock = null; activeSegIdx = -1;
      revokeBlock(nextBlock); nextBlock = null;

      const url = bas && s !== 1 && s !== 9 ? audioUrl(1, 1) : audioUrl(s, v);
      state.s = s;
      state.v = v;
      state.bas = !!bas && s !== 1 && s !== 9;

      markSwitching();
      if (!isAutoTransition && !el.paused && !el.ended) {
        try { el.pause(); } catch (_) {}
      }
      el.dataset.url = url;
      el.src = store.getDirectOrProxyUrl(url);
      if (prevUnlock) { try { URL.revokeObjectURL(prevUnlock); } catch (_) {} }
      setBuffering(true);
      startWatchdog();
      safePlay(el, mySessionId);

      if (!state.bas) hooks.onSaveListenPos(s, v, reciter.id);
      updateMediaSession(s, v);
      updateMediaSessionState();
      if (!document.hidden) {
        hooks.onSyncView(s, v);
        hooks.onMarkPlaying();
      } else {
        pendingViewSync = { s, v };
      }
      hooks.onUIUpdate();
    }

    function onFallbackVerseEnded(mySessionId) {
      if (mySessionId !== sessionId || !state.s) return;
      if (state.s && !state.bas) hooks.onVerseListened(state.s, state.v);
      if (state.queue) {
        if (state.queue.length) {
          const [qs, qv, rep] = state.queue.shift();
          if (state.onStep) state.onStep(qs, qv, rep || 1);
          playFallbackSingle(qs, qv, false, mySessionId, true);
        } else {
          const done = state.onDone;
          stop();
          if (done) done();
        }
        return;
      }
      const nx = hooks.getNextPlay(state.s, state.v, state.bas);
      if (!nx) { stop(); hooks.onComplete(); return; }
      playFallbackSingle(nx.s, nx.v, !!nx.bas, mySessionId, true);
    }

    /* ---- Safe Play, Watchdog & Error Recovery ---- */

    function safePlay(el, mySessionId) {
      let p;
      try { p = el.play(); } catch (err) { p = Promise.reject(err); }
      if (!p || typeof p.then !== "function") return;
      p.catch((err) => {
        if (mySessionId !== sessionId || !state.s) return;
        const name = err && err.name ? err.name : "";
        if (name === "AbortError" && retryCount < CONFIG.MAX_PLAY_RETRIES) {
          retryCount++;
          clearTimeout(retryTimer);
          retryTimer = setTimeout(() => {
            if (mySessionId === sessionId && state.s && !userPaused) {
              safePlay(el, mySessionId);
            }
          }, 180);
          return;
        }
        if (name === "NotAllowedError") {
          clearSwitching();
          userPaused = true;
          setBuffering(false);
          updateMediaSessionState();
          hooks.onUIUpdate();
          return;
        }
        handlePlaybackError(el, mySessionId);
      });
    }

    function handlePlaybackError(el, mySessionId) {
      if (mySessionId !== sessionId || !state.s) return;
      const url = el.dataset.url;

      // If a glued blob failed, fall back to direct network streaming of the current verse
      if (!usingFallback && state.s) {
        playFallbackSingle(state.s, state.v, state.bas, mySessionId, false);
        return;
      }

      if (url && el.src && el.src.indexOf("/audio/") > -1) {
        markSwitching();
        el.src = url;
        safePlay(el, mySessionId);
        return;
      }

      if (url && retryCount < CONFIG.MAX_PLAY_RETRIES) {
        retryCount++;
        const delay = retryCount === 1 ? 500 : 1500;
        clearTimeout(retryTimer);
        retryTimer = setTimeout(() => {
          if (mySessionId !== sessionId || !state.s || userPaused) return;
          markSwitching();
          el.src = url;
          safePlay(el, mySessionId);
        }, delay);
        return;
      }

      clearSwitching();
      setBuffering(false);
      hooks.onError("تعذّر تشغيل تلاوة " + reciter.name + ". جرّب قارئًا آخر أو تحقّق من الاتصال.");
      stop();
    }

    function startWatchdog() {
      stopWatchdog();
      stallTimer = setInterval(() => {
        const el = audioEl;
        if (!el || !state.s || userPaused || switching || el.paused || el.ended) return;
        const now = Date.now();
        const cur = el.currentTime || 0;
        if (cur !== lastProgressTime) {
          lastProgressTime = cur;
          lastProgressAt = now;
          return;
        }
        if (lastProgressAt && now - lastProgressAt >= CONFIG.STALL_TIMEOUT_MS) {
          lastProgressAt = now;
          if (retryCount < CONFIG.MAX_PLAY_RETRIES) {
            retryCount++;
            if (usingFallback && el.dataset.url) {
              markSwitching();
              el.src = el.dataset.url;
              safePlay(el, sessionId);
            } else {
              safePlay(el, sessionId);
            }
          }
        }
      }, 3000);
    }

    function stopWatchdog() {
      if (stallTimer) { clearInterval(stallTimer); stallTimer = null; }
      if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
    }

    /* ---- Core Public Controls ---- */

    function startSession(startTarget, queueItems, opt) {
      opt = opt || {};
      clearTimeout(retryTimer);
      configureAudioSession();
      const el = ensureAudioEl();

      const mySessionId = ++sessionId;
      retryCount = 0;
      userPaused = false;
      usingFallback = false;
      buildingNextFor = 0;
      revokeBlock(nextBlock); nextBlock = null;
      revokeBlock(activeBlock); activeBlock = null; activeSegIdx = -1;

      if (!opt.keep) {
        state.queue = null;
        state.onStep = null;
        state.onDone = null;
      }

      const s = startTarget ? startTarget.s : queueItems[0][0];
      const v = startTarget ? startTarget.v : queueItems[0][1];
      const bas = startTarget ? (!!startTarget.bas && s !== 1 && s !== 9) : false;

      state.s = s;
      state.v = v;
      state.bas = bas;
      lastProgressTime = -1;
      lastProgressAt = Date.now();
      reportProgress(0, 1);

      // Unlock <audio> synchronously inside the user's tap gesture (silent 40ms WAV)
      // so iOS/Android allows playing the glued WAV Blob ~300ms later once decoded!
      if (!opt.autoAdvance) {
        markSwitching();
        const prevUnlock = unlockingUrl;
        const unlockBlob = glueChunksToWav([new Int16Array(Math.round(CONFIG.SR * 0.04))], 0, 0);
        unlockingUrl = unlockBlob.url;
        el.src = unlockBlob.url;
        if (prevUnlock) { try { URL.revokeObjectURL(prevUnlock); } catch (_) {} }
        const up = el.play();
        if (up && typeof up.then === "function") {
          up.then(() => {
            if (mySessionId === sessionId && !activeBlock && !usingFallback && el.src === unlockBlob.url) {
              markSwitching();
              try { el.pause(); } catch (_) {}
            }
          }, () => {});
        }
      }

      if (!bas) hooks.onSaveListenPos(s, v, reciter.id);
      updateMediaSession(s, v);
      updateMediaSessionState();
      if (state.onStep) state.onStep(s, v, opt.rep || 1);
      if (!document.hidden) hooks.onMarkPlaying();
      hooks.onUIUpdate();

      if (!store.canGlue()) {
        if (queueItems) state.queue = queueItems.slice(1);
        playFallbackSingle(s, v, bas, mySessionId, !!opt.autoAdvance);
        return;
      }

      setBuffering(true);
      buildContinuousBlock(startTarget, queueItems, 0, mySessionId).then((blk) => {
        if (mySessionId !== sessionId || !state.s || userPaused) {
          revokeBlock(blk);
          return;
        }
        if (blk) {
          startPlayingBlock(blk, mySessionId, false);
        } else {
          // Fallback to direct streaming if fetch/decode failed
          if (queueItems) state.queue = queueItems.slice(1);
          playFallbackSingle(s, v, bas, mySessionId, false);
        }
      });
    }

    function playVerse(s, v, opt) {
      opt = opt || {};
      const bas = !!opt.bas && s !== 1 && s !== 9;
      startSession({ s, v, bas }, null, opt);
    }

    function playFrom(s, v) {
      playVerse(s, v, { bas: v === 1 });
    }

    function playQueue(items, onStep, onDone) {
      if (!items || !items.length) return;
      state.queue = items.slice();
      state.onStep = onStep;
      state.onDone = onDone;
      startSession(null, items.slice(), { keep: true, rep: items[0][2] || 1 });
    }

    function pauseInternal() {
      if (!state.s || !audioEl) return;
      clearSwitching();
      userPaused = true;
      setBuffering(false);
      clearTimeout(retryTimer);
      try { audioEl.pause(); } catch (_) {}
      updateMediaSessionState();
      hooks.onUIUpdate();
    }

    function resumeInternal() {
      if (!state.s || !audioEl) return;
      userPaused = false;
      lastProgressAt = Date.now();
      safePlay(audioEl, sessionId);
      updateMediaSessionState();
      hooks.onUIUpdate();
    }

    function togglePause() {
      if (!state.s) return;
      if (isPaused()) resumeInternal();
      else pauseInternal();
    }

    function stop() {
      stopWatchdog();
      clearSwitching();
      const prevUnlock = unlockingUrl;
      unlockingUrl = "";
      sessionId++;
      buildingNextFor = 0;
      retryCount = 0;
      userPaused = false;
      usingFallback = false;
      setBuffering(false);
      reportProgress(0, 0);
      pendingViewSync = null;
      lastMetaKey = "";
      state.s = 0;
      state.v = 0;
      state.bas = false;
      state.inGap = false;
      state.gapNext = null;
      state.queue = null;
      state.onStep = null;
      state.onDone = null;

      if (audioEl) {
        try { audioEl.pause(); } catch (_) {}
        audioEl.removeAttribute("src");
        audioEl.dataset.url = "";
        try { audioEl.load(); } catch (_) {}
      }
      revokeBlock(activeBlock); activeBlock = null; activeSegIdx = -1;
      revokeBlock(nextBlock); nextBlock = null;
      if (prevUnlock) { try { URL.revokeObjectURL(prevUnlock); } catch (_) {} }
      updateMediaSessionState();
      hooks.onClearUI();
    }

    function setReciter(nextReciter) {
      reciter = nextReciter;
      lastMetaKey = "";
      store.clearAll();
      if (state.s) {
        playVerse(state.s, state.v, { keep: !!state.queue, bas: state.bas });
      }
    }

    /* ---- Instant Seeking & Lock-Screen / CarPlay Controls ---- */

    function seekToSegmentIndex(idx) {
      if (!activeBlock || !audioEl || idx < 0 || idx >= activeBlock.segments.length) return false;
      const seg = activeBlock.segments[idx];
      const prevSeg = activeSegIdx >= 0 ? activeBlock.segments[activeSegIdx] : null;
      activeSegIdx = idx;
      try { audioEl.currentTime = seg.start + 0.002; } catch (_) {}
      if (userPaused) {
        userPaused = false;
        safePlay(audioEl, sessionId);
      }
      applySegmentUI(seg, prevSeg, activeBlock);
      return true;
    }

    function msJump(target) {
      if (!target) return;
      // Fast 0 ms seek if target verse is already inside the active continuous block!
      if (!usingFallback && activeBlock) {
        const idx = activeBlock.segments.findIndex(
          (seg) => seg.s === target.s && seg.v === target.v && Boolean(seg.bas) === Boolean(target.bas)
        );
        if (idx >= 0 && seekToSegmentIndex(idx)) return;
      }
      playVerse(target.s, target.v, { keep: !!state.queue, bas: !!target.bas });
      if (document.hidden) {
        pendingViewSync = { s: target.s, v: target.v };
      } else {
        pendingViewSync = null;
        hooks.onSyncView(target.s, target.v);
      }
    }

    function msNext() {
      if (!state.s) return;
      if (!usingFallback && activeBlock && activeSegIdx >= 0 && activeSegIdx + 1 < activeBlock.segments.length) {
        seekToSegmentIndex(activeSegIdx + 1);
        return;
      }
      if (!usingFallback && nextBlock) {
        const ready = nextBlock;
        nextBlock = null;
        startPlayingBlock(ready, sessionId, true);
        return;
      }
      if (state.queue) {
        if (!usingFallback && activeBlock && activeBlock.queueAfter !== null) {
          if (!activeBlock.queueAfter.length) {
            const done = state.onDone;
            stop();
            if (done) done();
            return;
          }
          startSession(null, activeBlock.queueAfter.slice(), { keep: true, rep: activeBlock.queueAfter[0][2] || 1 });
          return;
        }
        if (!state.queue.length) {
          const done = state.onDone;
          stop();
          if (done) done();
          return;
        }
        const [s, v, rep] = state.queue.shift();
        playVerse(s, v, { keep: true, rep });
        return;
      }
      msJump(hooks.getNextPlay(state.s, state.v, state.bas));
    }

    function msPrev() {
      if (!state.s) return;
      if (!usingFallback && activeBlock && activeSegIdx > 0) {
        seekToSegmentIndex(activeSegIdx - 1);
        return;
      }
      const s = state.s;
      const v = state.v;
      if (state.queue || state.bas) {
        playVerse(s, v, { keep: !!state.queue });
        return;
      }
      if (v > 1) msJump({ s, v: v - 1 });
      else if (s > 1) msJump({ s: s - 1, v: hooks.getSurahVerseCount(s - 1) });
      else playVerse(s, v);
    }

    function msRestart() {
      if (!state.s) return;
      if (!usingFallback && activeBlock && activeSegIdx >= 0) {
        seekToSegmentIndex(activeSegIdx);
        return;
      }
      playVerse(state.s, state.v, { keep: !!state.queue, bas: state.bas });
    }

    function bindMediaHandlersOnce() {
      if (mediaHandlersBound || !("mediaSession" in navigator)) return;
      mediaHandlersBound = true;
      const ms = navigator.mediaSession;
      const on = (k, fn) => { try { ms.setActionHandler(k, fn); } catch (_) {} };
      on("play", () => { if (isPaused()) resumeInternal(); });
      on("pause", () => { if (!isPaused()) pauseInternal(); });
      on("nexttrack", msNext);
      on("previoustrack", msPrev);
      on("seekbackward", null);
      on("seekforward", null);
      on("stop", stop);
    }

    function getArtwork() {
      if (!cachedArtwork) {
        cachedArtwork = [
          { src: new URL("apple-touch-icon.png", location.href).href, sizes: "180x180", type: "image/png" },
          { src: new URL("icon-512.png", location.href).href, sizes: "512x512", type: "image/png" }
        ];
      }
      return cachedArtwork;
    }

    function updateMediaSession(s, v) {
      if (!("mediaSession" in navigator)) return;
      bindMediaHandlersOnce();
      const key = `${reciter.id}|${s}|${v}`;
      if (key === lastMetaKey) return;
      lastMetaKey = key;
      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: `سورة ${hooks.getSurahName(s)}، الآية ${v}`,
          artist: reciter.name,
          album: "مصحف التدبر",
          artwork: getArtwork()
        });
      } catch (_) {}
    }

    function updateMediaSessionState() {
      if (!("mediaSession" in navigator)) return;
      try {
        navigator.mediaSession.playbackState = state.s
          ? (isPaused() ? "paused" : "playing")
          : "none";
        if (!state.s) navigator.mediaSession.metadata = null;
      } catch (_) {}
    }

    function updatePositionState(duration, position) {
      if (!("mediaSession" in navigator) || !navigator.mediaSession.setPositionState) return;
      if (!isFinite(duration) || duration <= 0) return;
      try {
        navigator.mediaSession.setPositionState({
          duration,
          playbackRate: 1,
          position: Math.min(duration, Math.max(0, position || 0))
        });
      } catch (_) {}
    }

    /* ---- Visibility / Screen Wake Sync ---- */

    document.addEventListener("visibilitychange", () => {
      if (document.hidden || !state.s) return;
      if (pendingViewSync) {
        const target = pendingViewSync;
        pendingViewSync = null;
        hooks.onSyncView(target.s, target.v);
      }
      hooks.onMarkPlaying();
      if (audioEl && !usingFallback && activeBlock) {
        syncActiveSegment(audioEl.currentTime || 0);
      }
    });

    return {
      state,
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
      msRestart
    };
  }

  global.MushafAudio = {
    RECITERS,
    GAPS,
    createAudioEngine
  };
})(window);
