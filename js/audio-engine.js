/* ============================================================================
 * مصحف التدبر — Audio Engine (v9 — Native Hardware Single-<audio> + RAM Prefetch)
 * ----------------------------------------------------------------------------
 * Designed for crystal-clear playback on Car Bluetooth (A2DP), Wireless
 * CarPlay / Android Auto (Wi-Fi), headphones, and locked phone screens:
 *
 *  1. Zero Bluetooth / CarPlay / Wi-Fi stuttering ("chopping every 2 letters"):
 *     - Uses ONE single DOM-attached HTML5 <audio> element driven purely by
 *       the OS hardware media decoder (AVPlayer on iOS, MediaPlayer on Android)
 *       with its native deep wireless jitter buffer (500–2000 ms).
 *     - NO real-time Web Audio AudioContext playback (whose 2.6 ms interactive
 *       buffer causes rapid underruns over Car Bluetooth / CarPlay Wi-Fi).
 *     - NO simultaneous 8 kHz looping silent <audio> anchor (which caused
 *       sample-rate clock conflicts with Bluetooth / CarPlay resamplers).
 *     - NO background OfflineAudioContext MP3 decoding competing with audio.
 *
 *  2. Instant start + smooth verse-to-verse playback (even in weak 4G):
 *     - Starts the tapped verse immediately while prefetching the next 14 MP3s
 *       into RAM as ready-to-play Blob URLs (~1.5 MB bounded cache).
 *     - Every verse plays completely from 0.000s to its native `ended` event
 *       (zero clipped opening letters, zero mid-stream decoder echo).
 *     - Transitions directly on `ended` without calling pause() in between,
 *       keeping Bluetooth/CarPlay AVRCP state uninterrupted.
 *
 *  3. Screen-off continuity + clean CarPlay / Lock-Screen MediaSession:
 *     - Sets `navigator.audioSession.type = "playback"` (iOS 16.4+/17+).
 *     - Inter-verse gaps (0.3s–2s) play a 44.1 kHz silent WAV on the SAME
 *       <audio> element so the OS never suspends the session during a gap.
 *     - MediaSession handlers and artwork are bound once (no AVRCP spam).
 *     - Defers heavy DOM/page re-renders while screen is locked and syncs on
 *       wake (`visibilitychange`).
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
    PREFETCH_AHEAD: 14,      // Upcoming MP3s prefetched into RAM (~1.5 MB)
    MAX_BLOB_CACHE: 24,      // Max ready MP3 Blob URLs kept in RAM
    FETCH_TIMEOUT_MS: 12000, // Per-request network timeout
    STALL_TIMEOUT_MS: 12000, // Auto-recover if stream stalls this long while playing
    MAX_PLAY_RETRIES: 2      // Transient retries before surfacing an error
  };

  /* --------------------------------------------------------------------------
   * Helpers: 44.1 kHz Silent Gap WAV & AudioSession Setup
   * ------------------------------------------------------------------------ */

  function pad3(x) {
    return String(x).padStart(3, "0");
  }

  function createSilentWavBlob(seconds) {
    // 44.1 kHz matches standard Bluetooth/CarPlay audio rate (no 8 kHz rate switch)
    const sampleRate = 44100;
    const count = Math.max(4410, Math.round(sampleRate * seconds));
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

  const gapWavCache = new Map();
  function getGapWavUrl(seconds) {
    const key = Number(seconds).toFixed(2);
    if (!gapWavCache.has(key)) {
      gapWavCache.set(key, URL.createObjectURL(createSilentWavBlob(seconds)));
    }
    return gapWavCache.get(key);
  }

  function configureAudioSession() {
    try {
      if (navigator.audioSession && navigator.audioSession.type !== "playback") {
        navigator.audioSession.type = "playback";
      }
    } catch (_) {}
  }

  /* --------------------------------------------------------------------------
   * Verse MP3 Prefetcher & Bounded Blob URL Cache
   * ------------------------------------------------------------------------ */

  function createVerseStore(opts) {
    const isProtectedSrc = opts.isProtectedSrc;
    const blobMap = new Map();       // remoteUrl -> blobUrl (ready MP3 in RAM)
    const pendingMap = new Map();    // remoteUrl -> Promise<blobUrl|null>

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

    function evictIfNeeded() {
      let guard = blobMap.size + 2;
      while (blobMap.size > CONFIG.MAX_BLOB_CACHE && guard-- > 0) {
        const oldestKey = blobMap.keys().next().value;
        if (!oldestKey) break;
        const oldestBlob = blobMap.get(oldestKey);
        if (oldestBlob && isProtectedSrc(oldestBlob)) {
          blobMap.delete(oldestKey);
          blobMap.set(oldestKey, oldestBlob);
          continue;
        }
        if (oldestBlob) {
          try { URL.revokeObjectURL(oldestBlob); } catch (_) {}
        }
        blobMap.delete(oldestKey);
      }
    }

    function fetchBlob(url) {
      if (blobMap.has(url)) {
        // Refresh LRU position
        const hit = blobMap.get(url);
        blobMap.delete(url);
        blobMap.set(url, hit);
        return Promise.resolve(hit);
      }
      if (pendingMap.has(url)) return pendingMap.get(url);

      const p = (async () => {
        let res = null;

        // 1. Same-origin Vercel proxy (/audio/...) — also populates sw.js offline cache
        if (!proxyUnavailable) {
          try {
            res = await fetchWithTimeout(toProxiedUrl(url));
            const ct = (res.headers.get("content-type") || "").toLowerCase();
            if (res.status === 404 || (res.ok && !/audio|octet-stream/.test(ct))) {
              proxyUnavailable = true;
              res = null;
            } else if (!res.ok) {
              // Transient 5xx — keep proxy enabled for future requests
              res = null;
            }
          } catch (_) {
            res = null;
          }
        }

        // 2. Direct EveryAyah CORS fetch fallback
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

        const blobUrl = URL.createObjectURL(new Blob([ab], { type: "audio/mpeg" }));
        blobMap.set(url, blobUrl);
        evictIfNeeded();
        pendingMap.delete(url);
        return blobUrl;
      })().catch(() => {
        pendingMap.delete(url);
        return null;
      });

      pendingMap.set(url, p);
      return p;
    }

    function getBestSource(url, preferNetwork) {
      if (!preferNetwork && blobMap.has(url)) {
        return blobMap.get(url);
      }
      return proxyUnavailable ? url : toProxiedUrl(url);
    }

    function invalidate(url) {
      pendingMap.delete(url);
      const b = blobMap.get(url);
      if (b && !isProtectedSrc(b)) {
        try { URL.revokeObjectURL(b); } catch (_) {}
      }
      blobMap.delete(url);
    }

    function clearAll() {
      pendingMap.clear();
      for (const [k, b] of blobMap) {
        if (!isProtectedSrc(b)) {
          try { URL.revokeObjectURL(b); } catch (_) {}
          blobMap.delete(k);
        }
      }
    }

    return {
      hasBlob: (url) => blobMap.has(url),
      fetchBlob,
      getBestSource,
      invalidate,
      clearAll
    };
  }

  /* --------------------------------------------------------------------------
   * Main Audio Engine (Single Native Hardware <audio> Element)
   * ------------------------------------------------------------------------ */

  function createAudioEngine(hooks) {
    let reciter = hooks.getReciter();
    let playId = 0;
    let handedPlayId = 0;
    let userPaused = false;
    let isBuffering = false;
    let pendingViewSync = null;
    let stallTimer = null;
    let retryTimer = null;
    let retryCount = 0;
    let lastProgressTime = -1;
    let lastProgressAt = 0;
    let audioEl = null;

    // MediaSession state (bound once to avoid Bluetooth AVRCP spam)
    let mediaHandlersBound = false;
    let lastMetaKey = "";
    let cachedArtwork = null;

    // Public state object (backwards-compatible with js/app.js)
    const state = {
      a: null,          // single native <audio> element
      s: 0,             // current surah (1..114), 0 when stopped
      v: 0,             // current verse (1..N)
      bas: false,       // true while reciting opening basmala
      inGap: false,     // true while playing 44.1 kHz silent gap WAV
      gapNext: null,
      queue: null,      // Hifz repetition queue: Array<[s, v, rep]>
      onStep: null,
      onDone: null
    };

    const audioUrl = (s, v) =>
      "https://everyayah.com/data/" + reciter.dir + "/" + pad3(s) + pad3(v) + ".mp3";

    const targetToUrl = (t) =>
      !t ? "" : (t.bas && t.s !== 1 && t.s !== 9 ? audioUrl(1, 1) : audioUrl(t.s, t.v));

    const store = createVerseStore({
      standalone: hooks.standalone,
      isProtectedSrc: (blobUrl) => Boolean(audioEl && audioEl.src === blobUrl)
    });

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
      return userPaused || (audioEl ? audioEl.paused : true);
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

      el.addEventListener("loadedmetadata", () => {
        if (!state.s || state.inGap) return;
        updatePositionState(el.duration || 0, el.currentTime || 0);
      });

      el.addEventListener("playing", () => {
        if (!state.s) return;
        userPaused = false;
        retryCount = 0;
        lastProgressTime = el.currentTime || 0;
        lastProgressAt = Date.now();
        setBuffering(false);
        if (!state.inGap) {
          updatePositionState(el.duration || 0, el.currentTime || 0);
        }
        updateMediaSessionState();
        hooks.onUIUpdate();
      });

      el.addEventListener("waiting", () => {
        if (state.s && !userPaused && !state.inGap) {
          setBuffering(true);
        }
      });

      el.addEventListener("timeupdate", () => {
        if (!state.s || state.inGap) return;
        const cur = el.currentTime || 0;
        if (cur !== lastProgressTime) {
          lastProgressTime = cur;
          lastProgressAt = Date.now();
        }
        if (!document.hidden && isFinite(el.duration) && el.duration > 0) {
          reportProgress(cur, el.duration);
        }
      });

      el.addEventListener("pause", () => {
        if (!state.s) return;
        // Ignore internal ended-transition pauses
        if (el.ended) return;
        userPaused = true;
        setBuffering(false);
        updateMediaSessionState();
        hooks.onUIUpdate();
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
        if (handedPlayId === playId) return;
        handedPlayId = playId;
        onCurrentVerseEnded(playId);
      });

      el.addEventListener("error", () => {
        if (!state.s || !el.getAttribute("src")) return;
        if (state.inGap) {
          const nextFn = state.gapNext;
          state.inGap = false;
          state.gapNext = null;
          if (nextFn) nextFn();
          return;
        }
        handlePlaybackFailure(el, playId);
      });

      audioEl = el;
      state.a = el;
      return el;
    }

    /* ---- Watchdog & Failure Recovery ---- */

    function startWatchdog() {
      stopWatchdog();
      stallTimer = setInterval(() => {
        const el = audioEl;
        if (!el || !state.s || userPaused || state.inGap || el.paused || el.ended) return;
        const now = Date.now();
        const cur = el.currentTime || 0;
        if (cur !== lastProgressTime) {
          lastProgressTime = cur;
          lastProgressAt = now;
          return;
        }
        if (lastProgressAt && now - lastProgressAt >= CONFIG.STALL_TIMEOUT_MS) {
          const url = el.dataset.url;
          if (!url) return;
          lastProgressAt = now;
          if (retryCount < CONFIG.MAX_PLAY_RETRIES) {
            retryCount++;
            reloadAndResume(el, url, playId, cur);
          }
        }
      }, 3000);
    }

    function stopWatchdog() {
      if (stallTimer) { clearInterval(stallTimer); stallTimer = null; }
      if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
    }

    function reloadAndResume(el, url, myPlayId, resumeAt) {
      if (myPlayId !== playId || !state.s || userPaused) return;
      el.dataset.url = url;
      el.src = url; // Direct EveryAyah URL bypasses any hung blob/proxy
      if (resumeAt > 0.2) {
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

      // 1. If RAM blob failed, drop it and stream from proxy/network
      if (url && el.src && el.src.startsWith("blob:")) {
        store.invalidate(url);
        el.src = store.getBestSource(url, true);
        safePlay(el, url, myPlayId);
        return;
      }

      // 2. If /audio/ proxy failed, fall back directly to EveryAyah URL
      if (url && el.src && el.src.indexOf("/audio/") > -1) {
        el.src = url;
        safePlay(el, url, myPlayId);
        return;
      }

      // 3. Transient mobile network retry with backoff
      if (url && retryCount < CONFIG.MAX_PLAY_RETRIES) {
        retryCount++;
        const delay = retryCount === 1 ? 500 : 1500;
        clearTimeout(retryTimer);
        retryTimer = setTimeout(() => {
          if (myPlayId !== playId || !state.s || userPaused) return;
          el.src = url;
          safePlay(el, url, myPlayId);
        }, delay);
        return;
      }

      setBuffering(false);
      hooks.onError("تعذّر تشغيل تلاوة " + reciter.name + ". جرّب قارئًا آخر أو تحقّق من الاتصال.");
      stop();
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

        // AbortError occurs when src changes rapidly — retry once shortly
        if (name === "AbortError" && retryCount < CONFIG.MAX_PLAY_RETRIES) {
          retryCount++;
          clearTimeout(retryTimer);
          retryTimer = setTimeout(() => {
            if (myPlayId === playId && state.s && !userPaused) {
              safePlay(el, url, myPlayId);
            }
          }, 180);
          return;
        }

        if (name === "NotAllowedError") {
          userPaused = true;
          setBuffering(false);
          updateMediaSessionState();
          hooks.onUIUpdate();
          return;
        }

        handlePlaybackFailure(el, myPlayId);
      });
    }

    /* ---- RAM Prefetching (keeps upcoming 14 MP3s ready as local Blob URLs) ---- */

    async function prefetchAhead(s, v, bas, myPlayId) {
      const urls = [];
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

      const todo = [...new Set(urls)].filter((u) => u && !store.hasBlob(u));
      for (let i = 0; i < todo.length; i += 2) {
        if (myPlayId !== playId || !state.s) return;
        await Promise.all(todo.slice(i, i + 2).map((u) => store.fetchBlob(u)));
      }
    }

    /* ---- Inter-Verse Gap (44.1 kHz silent WAV on the SAME <audio> element) ---- */

    function playGapThen(gapSec, myPlayId, fn) {
      if (!gapSec || gapSec <= 0) {
        fn();
        return;
      }
      const el = ensureAudioEl();
      state.inGap = true;
      state.gapNext = () => {
        if (myPlayId !== playId || !state.s || userPaused) return;
        fn();
      };
      el.dataset.url = "";
      el.src = getGapWavUrl(gapSec);
      const p = el.play();
      if (p && typeof p.catch === "function") {
        p.catch(() => {
          retryTimer = setTimeout(() => {
            if (myPlayId === playId && state.s && state.inGap && !userPaused) {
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

    function onCurrentVerseEnded(myPlayId) {
      if (myPlayId !== playId || !state.s) return;

      const prevS = state.s;
      const prevV = state.v;
      const prevBas = state.bas;
      if (prevS && !prevBas) hooks.onVerseListened(prevS, prevV);

      // 1. Hifz / Review repetition queue
      if (state.queue) {
        if (state.queue.length) {
          const [qs, qv, rep] = state.queue.shift();
          playGapThen(hooks.getGapSec(), myPlayId, () => {
            playVerse(qs, qv, { keep: true, rep, autoAdvance: true });
          });
        } else {
          const done = state.onDone;
          stop();
          if (done) done();
        }
        return;
      }

      // 2. Continuous surah/mushaf recitation
      const nx = hooks.getNextPlay(prevS, prevV, prevBas);
      if (!nx) {
        stop();
        hooks.onComplete();
        return;
      }

      playGapThen(hooks.getGapSec(), myPlayId, () => {
        playVerse(nx.s, nx.v, { keep: true, bas: !!nx.bas, autoAdvance: true });
        if (document.hidden) {
          pendingViewSync = { s: nx.s, v: nx.v };
        } else {
          pendingViewSync = null;
          hooks.onSyncView(nx.s, nx.v);
        }
      });
    }

    /* ---- Core Public Controls ---- */

    function playVerse(s, v, opt) {
      opt = opt || {};
      clearTimeout(retryTimer);
      configureAudioSession();

      const el = ensureAudioEl();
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

      // Only pause before swapping when manually interrupting a mid-verse playback;
      // on natural autoAdvance after `ended`, avoid pause() so CarPlay/Bluetooth stays seamless.
      if (!opt.autoAdvance && !el.paused && !el.ended) {
        try { el.pause(); } catch (_) {}
      }

      const hasInRam = store.hasBlob(url);
      if (!hasInRam) setBuffering(true);

      el.dataset.url = url;
      el.src = store.getBestSource(url, false);

      startWatchdog();
      safePlay(el, url, myPlayId);

      // Populate RAM cache for upcoming verses (and current verse if streamed cold)
      if (!hasInRam) store.fetchBlob(url);
      prefetchAhead(s, v, bas, myPlayId);

      if (!bas) hooks.onSaveListenPos(s, v, reciter.id);
      updateMediaSession(s, v);
      updateMediaSessionState();
      if (state.onStep) state.onStep(s, v, opt.rep || 1);
      if (!document.hidden) hooks.onMarkPlaying();
      hooks.onUIUpdate();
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

    function pauseInternal() {
      if (!state.s || !audioEl) return;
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
      safePlay(audioEl, audioEl.dataset.url || "", playId);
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
      playId++;
      handedPlayId = 0;
      retryCount = 0;
      userPaused = false;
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

    /* ---- MediaSession (iOS Lock Screen, CarPlay & Android Bluetooth AVRCP) ---- */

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

    function bindMediaHandlersOnce() {
      if (mediaHandlersBound || !("mediaSession" in navigator)) return;
      mediaHandlersBound = true;
      const ms = navigator.mediaSession;
      const on = (k, fn) => { try { ms.setActionHandler(k, fn); } catch (_) {} };
      on("play", () => { if (isPaused()) resumeInternal(); });
      on("pause", () => { if (!isPaused()) pauseInternal(); });
      on("nexttrack", msNext);
      on("previoustrack", msPrev);
      // Clear ±10s seek handlers so iOS / CarPlay shows clean Previous/Next verse buttons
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
      if (audioEl && !state.inGap && isFinite(audioEl.duration) && audioEl.duration > 0) {
        reportProgress(audioEl.currentTime || 0, audioEl.duration);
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
