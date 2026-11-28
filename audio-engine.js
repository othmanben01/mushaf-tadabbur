/* ============================================================================
 * مصحف التدبر — Audio Engine (v7 — Fluid Single-Element Lock-Screen Engine)
 * ----------------------------------------------------------------------------
 * Designed for mobile PWAs (iOS Safari, Android Chrome, Desktop):
 *
 *  1. Zero skipped letters at the start of any verse:
 *     - Plays every reciter's original MP3 strictly from 0.000s (zero lead
 *       trimming, zero WAV re-encoding, zero MP3 start seeking).
 *
 *  2. Fluid verse-to-verse transitions (no awkward dead pause):
 *     - Lightweight, non-destructive trailing-silence detection measures ONLY
 *       the dead silence at the END of each prefetched MP3 (using a very
 *       conservative -36 dB threshold + 90 ms safety tail) so the next verse
 *       starts smoothly right after the reciter finishes, without cutting
 *       either the end of the current verse or the start of the next.
 *
 *  3. Continuous playback when the phone screen turns off:
 *     - Uses ONE single DOM-attached <audio> element for the entire session.
 *       Never swaps elements, never calls pause() or load() between verses.
 *     - Prefetches 10 verses ahead into pre-built RAM `blob:` URLs so
 *       transitions happen synchronously in < 5 ms with zero network wait.
 *     - Plays inter-verse gaps as a real silent PCM WAV on the SAME element.
 *
 *  4. Native player UI feedback & resilience:
 *     - Reports live progress (`onProgress`) and buffering (`onBuffering`).
 *     - Fallback chain: RAM blob -> /audio/ proxy -> direct EveryAyah URL,
 *       with backoff retries and stall recovery watchdog.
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
    KEEP_OUT: 0.09,          // 90 ms safety margin kept after last audible voice
    MIN_TAIL_TRIM: 0.08,     // Ignore tiny trailing silences under 80 ms
    TAIL_POLL_MS: 55,        // Foreground poll interval near verse end for tight handoff
    PREFETCH_AHEAD: 10,      // Verses prefetched into RAM blob URLs ahead of playback
    MAX_BLOB_CACHE: 16,      // Max MP3 blobs kept in memory
    FETCH_TIMEOUT_MS: 12000, // Per-request network timeout
    STALL_TIMEOUT_MS: 12000, // Reload current verse if stalled this long while playing
    MAX_PLAY_RETRIES: 2      // Retries before reporting an error
  };

  /* --------------------------------------------------------------------------
   * Helpers: Silent WAV Generator & Conservative Trailing-Silence Detector
   * ------------------------------------------------------------------------ */

  function pad3(x) {
    return String(x).padStart(3, "0");
  }

  function createSilentWavBlob(seconds) {
    const sampleRate = 8000;
    const count = Math.max(800, Math.round(sampleRate * seconds));
    const buf = new ArrayBuffer(44 + count * 2);
    const view = new DataView(buf);
    const writeStr = (off, str) => {
      for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
    };
    writeStr(0, "RIFF");
    view.setUint32(4, 36 + count * 2, true);
    writeStr(8, "WAVEfmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, "data");
    view.setUint32(40, count * 2, true);
    return new Blob([buf], { type: "audio/wav" });
  }

  const silenceGapUrls = new Map();
  function getSilenceGapUrl(seconds) {
    const key = Number(seconds).toFixed(2);
    if (silenceGapUrls.has(key)) return silenceGapUrls.get(key);
    const url = URL.createObjectURL(createSilentWavBlob(seconds));
    silenceGapUrls.set(key, url);
    return url;
  }

  /**
   * Measures ONLY dead trailing silence at the END of a recording.
   * Uses a very conservative threshold (-36 dB below peak) and keeps KEEP_OUT
   * (90 ms) after the last audible sound so endings are never clipped.
   * NEVER touches or trims the beginning of a verse.
   */
  function detectTrailingSilence(samples, sampleRate) {
    const win = Math.max(1, Math.round(sampleRate * 0.01)); // 10 ms windows
    const count = Math.floor(samples.length / win);
    if (count < 20) return 0;

    const rms = new Float32Array(count);
    let peak = 0;
    for (let i = 0; i < count; i++) {
      let sumSq = 0;
      for (let j = i * win, end = j + win; j < end; j++) {
        sumSq += samples[j] * samples[j];
      }
      const v = Math.sqrt(sumSq / win);
      rms[i] = v;
      if (v > peak) peak = v;
    }
    if (peak < 0.005) return 0;

    // Estimate noise floor from quietest 10% of windows
    const sorted = Array.from(rms).sort((a, b) => a - b);
    const noise = sorted[Math.floor(count * 0.1)];
    const threshold = Math.max(0.004, peak * 0.015, noise * 2.2);

    // Scan backwards from the end to find the last audible window
    let endWin = count - 1;
    while (endWin > 10 && rms[endWin] < threshold) {
      endWin--;
    }

    const totalSec = samples.length / sampleRate;
    const voiceEndSec = ((endWin + 1) * win) / sampleRate;
    const trimmable = totalSec - voiceEndSec - CONFIG.KEEP_OUT;
    // Cap trim so corrupted/unusual files can never skip actual audio
    if (trimmable < CONFIG.MIN_TAIL_TRIM) return 0;
    return Math.min(trimmable, Math.max(0, totalSec - 0.6));
  }

  /* --------------------------------------------------------------------------
   * Eager Verse Prefetch, RAM Blob Cache & Sequential Tail Analyzer
   * ------------------------------------------------------------------------ */

  function createVerseCache(opts) {
    const isActiveSrc = opts.isActiveSrc;
    const blobMap = new Map();     // remoteUrl -> ObjectURL (audio/mpeg)
    const pendingMap = new Map();  // remoteUrl -> Promise<string|null>
    const tailMap = Object.create(null); // remoteUrl -> trailing silence seconds to skip
    const analyzeQueue = [];       // Array<{ url, ab }>
    let analyzing = false;

    let proxyUnavailable = !opts.standalone || /github\.io$/i.test(location.hostname);
    let directCorsBlocked = false;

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

    function decodeBuffer(ab) {
      return new Promise((resolve) => {
        const OfflineCtx = global.OfflineAudioContext || global.webkitOfflineAudioContext;
        if (!OfflineCtx) { resolve(null); return; }
        let ctx;
        try {
          // 1-sample dummy OfflineAudioContext is only used for decodeAudioData
          ctx = new OfflineCtx(1, 1, 22050);
        } catch (_) {
          try { ctx = new OfflineCtx(1, 44100, 44100); } catch (__) { resolve(null); return; }
        }
        let settled = false;
        const done = (buf) => { if (!settled) { settled = true; resolve(buf || null); } };
        try {
          const p = ctx.decodeAudioData(ab.slice(0), done, () => done(null));
          if (p && typeof p.then === "function") p.then(done, () => done(null));
        } catch (_) {
          done(null);
        }
      });
    }

    function enqueueTailAnalysis(url, ab) {
      if (tailMap[url] !== undefined || document.hidden) return;
      if (analyzeQueue.length > 8) return;
      if (analyzeQueue.some((x) => x.url === url)) return;
      analyzeQueue.push({ url, ab });
      if (!analyzing) drainAnalyzeQueue();
    }

    async function drainAnalyzeQueue() {
      if (analyzing) return;
      analyzing = true;
      try {
        while (analyzeQueue.length && !document.hidden) {
          const item = analyzeQueue.shift();
          if (!item || tailMap[item.url] !== undefined) continue;
          const audioBuf = await decodeBuffer(item.ab);
          // Drop ArrayBuffer reference immediately so GC frees memory
          item.ab = null;
          if (!audioBuf) continue;
          const samples = audioBuf.getChannelData(0);
          tailMap[item.url] = detectTrailingSilence(samples, audioBuf.sampleRate);
        }
      } finally {
        analyzing = false;
      }
    }

    function evictIfNeeded() {
      let guard = blobMap.size + 2;
      while (blobMap.size > CONFIG.MAX_BLOB_CACHE && guard-- > 0) {
        const oldest = blobMap.keys().next().value;
        if (!oldest) break;
        const blobUrl = blobMap.get(oldest);
        if (blobUrl && isActiveSrc(blobUrl)) {
          blobMap.delete(oldest);
          blobMap.set(oldest, blobUrl);
          continue;
        }
        if (blobUrl) URL.revokeObjectURL(blobUrl);
        blobMap.delete(oldest);
        pendingMap.delete(oldest);
      }
    }

    function fetchVerse(url) {
      if (blobMap.has(url)) return Promise.resolve(blobMap.get(url));
      if (pendingMap.has(url)) return pendingMap.get(url);

      const p = (async () => {
        let res = null;

        // 1. Try same-origin Vercel proxy (/audio/...) — also populates sw.js offline cache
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

        // 2. Fallback to direct EveryAyah CORS fetch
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

        if (!res) {
          pendingMap.delete(url);
          return null;
        }

        const ab = await res.arrayBuffer();
        if (!ab || ab.byteLength < 128) {
          pendingMap.delete(url);
          return null;
        }

        // Pre-build the ObjectURL immediately so `ended` -> `getSource` is O(1) synchronous
        const blobUrl = URL.createObjectURL(new Blob([ab], { type: "audio/mpeg" }));
        blobMap.set(url, blobUrl);
        evictIfNeeded();
        enqueueTailAnalysis(url, ab);
        return blobUrl;
      })().catch(() => {
        pendingMap.delete(url);
        return null;
      });

      pendingMap.set(url, p);
      return p;
    }

    function getSource(url, preferNetwork) {
      if (!preferNetwork) {
        const blobUrl = blobMap.get(url);
        if (blobUrl) return { src: blobUrl, kind: "blob" };
      }
      return {
        src: proxyUnavailable ? url : toProxiedUrl(url),
        kind: proxyUnavailable ? "direct" : "proxy"
      };
    }

    function invalidate(url) {
      pendingMap.delete(url);
      delete tailMap[url];
      const b = blobMap.get(url);
      if (b && !isActiveSrc(b)) URL.revokeObjectURL(b);
      blobMap.delete(url);
    }

    function clearAll() {
      pendingMap.clear();
      analyzeQueue.length = 0;
      for (const [k, u] of blobMap) {
        if (!isActiveSrc(u)) {
          URL.revokeObjectURL(u);
          blobMap.delete(k);
        }
      }
    }

    return {
      hasBlob: (url) => blobMap.has(url),
      getTail: (url) => tailMap[url] || 0,
      fetchVerse,
      getSource,
      invalidate,
      clearAll,
      resumeAnalysis: () => { if (!document.hidden && analyzeQueue.length) drainAnalyzeQueue(); }
    };
  }

  /* --------------------------------------------------------------------------
   * Main Audio Engine (Single Persistent DOM-Attached <audio> Element)
   * ------------------------------------------------------------------------ */

  function createAudioEngine(hooks) {
    let reciter = hooks.getReciter();
    let playId = 0;
    let handedPlayId = 0;
    let stallTimer = null;
    let tailTimer = null;
    let retryTimer = null;
    let lastProgressTime = -1;
    let lastProgressAt = 0;
    let retryCount = 0;
    let userPaused = false;
    let isBuffering = false;
    let pendingViewSync = null;

    // Single persistent <audio> element attached to DOM
    let audioEl = null;

    // Live public state (kept compatible with existing UI code)
    const state = {
      a: null,          // the single active <audio> element
      s: 0,             // current surah (1..114), 0 when stopped
      v: 0,             // current verse (1..N)
      bas: false,       // true if currently playing the opening basmala
      inGap: false,     // true if playing inter-verse silent WAV gap
      gapNext: null,    // callback to run when silent WAV gap ends
      queue: null,      // Hifz repetition queue: Array<[s, v, rep]>
      onStep: null,
      onDone: null
    };

    const audioUrl = (s, v) =>
      "https://everyayah.com/data/" + reciter.dir + "/" + pad3(s) + pad3(v) + ".mp3";

    const cache = createVerseCache({
      standalone: hooks.standalone,
      isActiveSrc: (blobUrl) => !!(audioEl && audioEl.src === blobUrl)
    });

    function setBuffering(on) {
      if (isBuffering === on) return;
      isBuffering = on;
      if (hooks.onBuffering) hooks.onBuffering(on);
    }

    function reportProgress(cur, dur) {
      if (hooks.onProgress) hooks.onProgress(cur, dur);
    }

    function ensureElement() {
      if (audioEl) return audioEl;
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
      bindElementEvents(el);
      audioEl = el;
      state.a = el;
      return el;
    }

    function isPaused() {
      if (!state.s) return true;
      return userPaused;
    }

    /* ---- Smooth trailing-silence handoff check ---- */

    function checkTailEnd(el) {
      if (!el || !state.s || state.inGap || userPaused || el.paused || el.ended) return;
      const dur = el.duration;
      if (!dur || !isFinite(dur) || dur <= 0.6) return;
      const url = el.dataset.url;
      if (!url) return;
      const tail = cache.getTail(url);
      if (tail <= 0) return;
      // When gap is 0 ("no gap"), skip measured dead trailing silence so the
      // next verse flows naturally without an awkward pause between verses.
      // When gap > 0, still trim excessive dead silence (> 0.15s) so the
      // user's chosen gap duration feels accurate rather than doubled.
      const gap = hooks.getGapSec();
      const effectiveTrim = gap > 0 ? Math.max(0, tail - 0.1) : tail;
      if (effectiveTrim <= 0) return;
      const remaining = dur - el.currentTime;
      if (remaining <= effectiveTrim) {
        triggerVerseEndOnce();
      }
    }

    /* ---- Event bindings on the single <audio> element ---- */

    function bindElementEvents(el) {
      el.addEventListener("loadstart", () => {
        if (!state.s || state.inGap) return;
        if (el.dataset.kind !== "blob") setBuffering(true);
      });

      el.addEventListener("waiting", () => {
        if (!state.s || state.inGap || userPaused) return;
        setBuffering(true);
      });

      el.addEventListener("canplay", () => {
        if (!state.s || state.inGap) return;
        setBuffering(false);
      });

      el.addEventListener("playing", () => {
        if (!state.s) return;
        setBuffering(false);
        lastProgressTime = el.currentTime;
        lastProgressAt = Date.now();
      });

      el.addEventListener("loadedmetadata", () => {
        if (!state.s || state.inGap) return;
        updatePositionState(el);
        reportProgress(el.currentTime || 0, el.duration || 0);
      });

      el.addEventListener("timeupdate", () => {
        if (!state.s || state.inGap) return;
        if (el.currentTime !== lastProgressTime) {
          lastProgressTime = el.currentTime;
          lastProgressAt = Date.now();
          if (isBuffering) setBuffering(false);
        }
        if (!document.hidden) reportProgress(el.currentTime || 0, el.duration || 0);
        checkTailEnd(el);
      });

      el.addEventListener("ended", () => {
        if (!state.s) return;
        if (state.inGap) {
          const nextFn = state.gapNext;
          state.inGap = false;
          state.gapNext = null;
          if (nextFn) nextFn();
          return;
        }
        triggerVerseEndOnce();
      });

      el.addEventListener("play", () => {
        if (!state.s) return;
        userPaused = false;
        retryCount = 0;
        lastProgressTime = el.currentTime;
        lastProgressAt = Date.now();
        if (!state.inGap) updatePositionState(el);
        updateMediaSessionState();
        hooks.onUIUpdate();
      });

      el.addEventListener("pause", () => {
        // Ignore the transient `pause` event fired automatically right before `ended`
        if (!state.s || state.inGap || el.ended) return;
        userPaused = true;
        setBuffering(false);
        updateMediaSessionState();
        hooks.onUIUpdate();
      });

      el.addEventListener("error", () => {
        if (!state.s || !el.getAttribute("src")) return;
        setBuffering(false);
        if (state.inGap) {
          const nextFn = state.gapNext;
          state.inGap = false;
          state.gapNext = null;
          if (nextFn) nextFn();
          return;
        }
        handlePlaybackFailure(el, playId);
      });
    }

    function triggerVerseEndOnce() {
      if (!state.s || handedPlayId === playId) return;
      handedPlayId = playId;
      onVerseEnded();
    }

    function startWatchers() {
      stopTimers();
      if (!document.hidden) {
        tailTimer = setInterval(() => {
          if (audioEl && state.s && !state.inGap && !userPaused) {
            checkTailEnd(audioEl);
          }
        }, CONFIG.TAIL_POLL_MS);
      }
      stallTimer = setInterval(() => {
        if (!audioEl || !state.s || userPaused || state.inGap || audioEl.paused || audioEl.ended) return;
        const now = Date.now();
        if (audioEl.currentTime !== lastProgressTime) {
          lastProgressTime = audioEl.currentTime;
          lastProgressAt = now;
          return;
        }
        if (lastProgressAt && now - lastProgressAt >= CONFIG.STALL_TIMEOUT_MS) {
          const url = audioEl.dataset.url;
          if (!url) return;
          const resumeAt = audioEl.currentTime || 0;
          lastProgressAt = now;
          if (retryCount < CONFIG.MAX_PLAY_RETRIES) {
            retryCount++;
            reloadAndResume(audioEl, url, playId, resumeAt);
          }
        }
      }, 2500);
    }

    function stopTimers() {
      if (tailTimer) { clearInterval(tailTimer); tailTimer = null; }
      if (stallTimer) { clearInterval(stallTimer); stallTimer = null; }
      if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
    }

    /* ---- Playback, Error Recovery & Stall Reload ---- */

    function assignSource(el, url, preferNetwork) {
      const resolved = cache.getSource(url, preferNetwork);
      el.dataset.url = url;
      el.dataset.kind = resolved.kind;
      el.src = resolved.src;
      if (resolved.kind === "blob") setBuffering(false);
    }

    function safePlay(el, url, myPlayId) {
      let p;
      try {
        p = el.play();
      } catch (err) {
        p = Promise.reject(err);
      }
      if (!p || typeof p.then !== "function") return;

      p.catch((err) => {
        if (myPlayId !== playId || !state.s) return;
        const name = err && err.name ? err.name : "";

        // AbortError happens if src changed mid-play — retry briefly
        if (name === "AbortError" && retryCount < CONFIG.MAX_PLAY_RETRIES) {
          retryCount++;
          clearTimeout(retryTimer);
          retryTimer = setTimeout(() => {
            if (myPlayId !== playId || !state.s) return;
            safePlay(el, url, myPlayId);
          }, 180);
          return;
        }

        if (name !== "NotAllowedError") {
          handlePlaybackFailure(el, myPlayId);
        } else {
          userPaused = true;
          setBuffering(false);
          updateMediaSessionState();
          hooks.onUIUpdate();
        }
      });
    }

    function reloadAndResume(el, url, myPlayId, resumeAt) {
      if (myPlayId !== playId || !state.s) return;
      el.dataset.url = url;
      el.dataset.kind = "direct";
      el.src = url;
      if (resumeAt > 0.5) {
        const seekOnce = () => {
          el.removeEventListener("loadedmetadata", seekOnce);
          if (myPlayId === playId && state.s && isFinite(el.duration) && resumeAt < el.duration - 0.5) {
            try { el.currentTime = resumeAt; } catch (_) {}
          }
        };
        el.addEventListener("loadedmetadata", seekOnce);
      }
      safePlay(el, url, myPlayId);
    }

    function handlePlaybackFailure(el, myPlayId) {
      if (myPlayId !== playId || !state.s) return;
      const url = el.dataset.url;
      const kind = el.dataset.kind;

      // Step 1: If a RAM blob failed, drop it and try proxy/network immediately
      if (url && (kind === "blob" || (el.src && el.src.startsWith("blob:")))) {
        cache.invalidate(url);
        assignSource(el, url, true);
        safePlay(el, url, myPlayId);
        return;
      }

      // Step 2: If /audio/ proxy failed, fall back directly to EveryAyah URL
      if (url && (kind === "proxy" || (el.src && el.src.indexOf("/audio/") > -1))) {
        el.dataset.kind = "direct";
        el.src = url;
        safePlay(el, url, myPlayId);
        return;
      }

      // Step 3: Transient network retry with backoff
      if (url && retryCount < CONFIG.MAX_PLAY_RETRIES) {
        retryCount++;
        const delay = retryCount === 1 ? 500 : 1500;
        clearTimeout(retryTimer);
        retryTimer = setTimeout(() => {
          if (myPlayId !== playId || !state.s) return;
          el.dataset.kind = "direct";
          el.src = url;
          safePlay(el, url, myPlayId);
        }, delay);
        return;
      }

      hooks.onError("تعذّر تشغيل تلاوة " + reciter.name + ". جرّب قارئًا آخر أو تحقّق من الاتصال.");
      stop();
    }

    /* ---- Eager Prefetching (keeps upcoming verses ready in RAM even while locked) ---- */

    function targetToUrl(t) {
      if (!t) return "";
      return t.bas && t.s !== 1 && t.s !== 9 ? audioUrl(1, 1) : audioUrl(t.s, t.v);
    }

    async function prefetchAhead(s, v, bas) {
      const urls = [];
      // Also prefetch the current verse if it wasn't in RAM yet (so tail analysis runs)
      const curUrl = targetToUrl({ s, v, bas });
      if (curUrl) urls.push(curUrl);

      if (state.queue && state.queue.length) {
        for (const item of state.queue.slice(0, CONFIG.PREFETCH_AHEAD)) {
          urls.push(audioUrl(item[0], item[1]));
        }
      } else {
        let cur = { s, v, bas };
        for (let i = 0; i < CONFIG.PREFETCH_AHEAD; i++) {
          cur = hooks.getNextPlay(cur.s, cur.v, cur.bas);
          if (!cur) break;
          urls.push(targetToUrl(cur));
        }
      }
      const unique = [...new Set(urls)].filter((u) => u && !cache.hasBlob(u));
      for (let i = 0; i < unique.length; i += 2) {
        await Promise.all(unique.slice(i, i + 2).map((u) => cache.fetchVerse(u)));
      }
    }

    /* ---- Gap Playback (plays real silent WAV on the SAME <audio> element) ---- */

    function playGapThen(gapSec, fn) {
      if (!gapSec || gapSec <= 0) {
        fn();
        return;
      }
      const myPlayId = playId;
      const el = ensureElement();
      state.inGap = true;
      state.gapNext = () => {
        if (myPlayId !== playId || !state.s) return;
        fn();
      };
      el.dataset.url = "";
      el.dataset.kind = "gap";
      el.src = getSilenceGapUrl(gapSec);
      const p = el.play();
      if (p && typeof p.catch === "function") {
        p.catch(() => {
          setTimeout(() => {
            if (myPlayId === playId && state.s && state.inGap) {
              const nextFn = state.gapNext;
              state.inGap = false;
              state.gapNext = null;
              if (nextFn) nextFn();
            }
          }, gapSec * 1000);
        });
      }
    }

    /* ---- Verse Transitions ---- */

    function onVerseEnded() {
      const s = state.s;
      const v = state.v;
      const bas = state.bas;

      // 1. Hifz / Review queue mode
      if (state.queue) {
        if (state.queue.length) {
          const [qs, qv, rep] = state.queue.shift();
          playGapThen(hooks.getGapSec(), () => {
            playVerse(qs, qv, { keep: true, rep, autoAdvance: true });
          });
          if (s && !bas) hooks.onVerseListened(s, v);
        } else {
          if (s && !bas) hooks.onVerseListened(s, v);
          const done = state.onDone;
          stop();
          if (done) done();
        }
        return;
      }

      if (!s) {
        stop();
        return;
      }

      // 2. Normal continuous recitation
      const nx = hooks.getNextPlay(s, v, bas);
      if (!nx) {
        if (s && !bas) hooks.onVerseListened(s, v);
        stop();
        hooks.onComplete();
        return;
      }

      const advance = () => {
        // Start audio SYNCHRONOUSLY FIRST before any DOM/storage work so iOS/Android
        // never drop the background audio session between verses!
        playVerse(nx.s, nx.v, { keep: true, bas: !!nx.bas, autoAdvance: true });
        if (document.hidden) {
          pendingViewSync = { s: nx.s, v: nx.v };
        } else {
          pendingViewSync = null;
          hooks.onSyncView(nx.s, nx.v);
        }
      };

      playGapThen(hooks.getGapSec(), advance);
      if (s && !bas) hooks.onVerseListened(s, v);
    }

    /* ---- Core Public Controls ---- */

    function playVerse(s, v, opt) {
      opt = opt || {};
      const el = ensureElement();
      clearTimeout(retryTimer);

      const myPlayId = ++playId;
      handedPlayId = 0;
      retryCount = 0;
      userPaused = false;
      state.inGap = false;
      state.gapNext = null;

      if (!opt.keep) {
        state.queue = null;
        state.onStep = null;
        state.onDone = null;
      }

      const bas = !!opt.bas && s !== 1 && s !== 9;
      const url = bas ? audioUrl(1, 1) : audioUrl(s, v);

      state.s = s;
      state.v = v;
      state.bas = bas;
      lastProgressTime = -1;
      lastProgressAt = Date.now();
      reportProgress(0, 1);

      // Assign source & start playback IMMEDIATELY on the single <audio> element
      // (strictly 0.000s start — zero lead trimming, zero start seeking)
      assignSource(el, url, false);
      safePlay(el, url, myPlayId);

      // Everything else runs after el.play() is already kicked off
      startWatchers();
      prefetchAhead(s, v, bas);

      if (!bas) hooks.onSaveListenPos(s, v, reciter.id);
      updateMediaSession(s, v);
      updateMediaSessionState();
      if (state.onStep) state.onStep(s, v, opt.rep || 1);
      if (!document.hidden) hooks.onMarkPlaying();
    }

    function playFrom(s, v) {
      playVerse(s, v, { bas: v === 1 });
    }

    function playQueue(items, onStep, onDone) {
      if (!items || !items.length) return;
      state.queue = items.slice(1);
      state.onStep = onStep;
      state.onDone = onDone;
      const [s, v, rep] = items[0];
      playVerse(s, v, { keep: true, rep });
    }

    function togglePause() {
      if (!state.s || !audioEl) return;
      if (userPaused || audioEl.paused) {
        userPaused = false;
        lastProgressAt = Date.now();
        safePlay(audioEl, audioEl.dataset.url || "", playId);
        updateMediaSessionState();
        hooks.onUIUpdate();
      } else {
        userPaused = true;
        setBuffering(false);
        audioEl.pause();
        updateMediaSessionState();
        hooks.onUIUpdate();
      }
    }

    function stop() {
      stopTimers();
      playId++;
      handedPlayId = 0;
      retryCount = 0;
      userPaused = false;
      setBuffering(false);
      reportProgress(0, 0);
      pendingViewSync = null;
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
        audioEl.dataset.kind = "";
        try { audioEl.load(); } catch (_) {}
      }
      updateMediaSessionState();
      hooks.onClearUI();
    }

    function setReciter(nextReciter) {
      reciter = nextReciter;
      cache.clearAll();
      if (state.s) {
        playVerse(state.s, state.v, { keep: !!state.queue, bas: state.bas });
      }
    }

    /* ---- MediaSession (iOS Lock Screen & Android Notification) ---- */

    let mediaHandlersBound = false;

    function msJump(target) {
      if (!target) return;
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
      if (state.queue) {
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
      if (state.s) playVerse(state.s, state.v, { keep: !!state.queue, bas: state.bas });
    }

    function updateMediaSession(s, v) {
      if (!("mediaSession" in navigator)) return;
      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: `سورة ${hooks.getSurahName(s)}، الآية ${v}`,
          artist: reciter.name,
          album: "مصحف التدبر",
          artwork: [
            { src: new URL("apple-touch-icon.png", location.href).href, sizes: "180x180", type: "image/png" },
            { src: new URL("icon-512.png", location.href).href, sizes: "512x512", type: "image/png" }
          ]
        });
        if (!mediaHandlersBound) {
          mediaHandlersBound = true;
          const ms = navigator.mediaSession;
          const on = (k, fn) => { try { ms.setActionHandler(k, fn); } catch (_) {} };
          on("play", () => { if (isPaused()) togglePause(); });
          on("pause", () => { if (!isPaused()) togglePause(); });
          on("nexttrack", msNext);
          on("previoustrack", msPrev);
          on("seekbackward", msRestart);
          on("stop", stop);
        }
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

    function updatePositionState(el) {
      if (!("mediaSession" in navigator) || !navigator.mediaSession.setPositionState) return;
      if (!el || !isFinite(el.duration) || el.duration <= 0) return;
      try {
        navigator.mediaSession.setPositionState({
          duration: el.duration,
          playbackRate: el.playbackRate || 1,
          position: Math.min(el.duration, Math.max(0, el.currentTime || 0))
        });
      } catch (_) {}
    }

    /* ---- Visibility / Wake Synchronization ---- */

    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        if (tailTimer) { clearInterval(tailTimer); tailTimer = null; }
        return;
      }
      if (state.s) {
        if (!tailTimer) {
          tailTimer = setInterval(() => {
            if (audioEl && state.s && !state.inGap && !userPaused) {
              checkTailEnd(audioEl);
            }
          }, CONFIG.TAIL_POLL_MS);
        }
        cache.resumeAnalysis();
        if (pendingViewSync) {
          const target = pendingViewSync;
          pendingViewSync = null;
          hooks.onSyncView(target.s, target.v);
        }
        hooks.onMarkPlaying();
        if (audioEl && !state.inGap) reportProgress(audioEl.currentTime || 0, audioEl.duration || 0);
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
