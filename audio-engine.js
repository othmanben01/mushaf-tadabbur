/* ============================================================================
 * مصحف التدبر — Audio Engine (v5, powered by Howler.js)
 * ----------------------------------------------------------------------------
 * Resilient verse-by-verse recitation engine designed for mobile PWAs
 * (iOS Safari, Android Chrome, Desktop):
 *
 *  1. Clean, unclipped verse starts:
 *     - Plays every reciter's MP3 directly from 0.000s via Howler.js (HTML5
 *       audio mode) with zero destructive silence trimming and zero MP3
 *       mid-stream seeking, so the opening letters are never skipped or cut.
 *
 *  2. Smooth transitions & fast prefetching:
 *     - Prefetches upcoming MP3s into an in-memory Blob cache (via /audio/
 *       proxy -> direct EveryAyah fallback) and preloads the next verse in
 *       foreground for near-instant transitions.
 *
 *  3. Screen-off / Lock-screen reliability:
 *     - Reuses the active unlocked HTML5 audio element from Howler's LIFO
 *       pool when document.hidden is true.
 *     - Implements inter-verse gaps using a real silent PCM WAV played via
 *       Howler so the OS never suspends the audio session between verses.
 *     - Full MediaSession integration (play/pause/next/prev/seekbackward/stop).
 *
 *  4. Resilient recovery:
 *     - Automatic fallback: cached blob -> /audio/ proxy -> direct EveryAyah
 *       URL, with backoff retries and a stall watchdog for flaky networks.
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
    PREFETCH_AHEAD: 6,       // Verses prefetched ahead into RAM
    MAX_RAW_CACHE: 12,       // Max raw MP3 blobs kept in memory
    FETCH_TIMEOUT_MS: 12000, // Per-request network timeout
    STALL_TIMEOUT_MS: 12000, // Reload current verse if stalled this long while playing
    MAX_PLAY_RETRIES: 2      // Retries before reporting an error
  };

  if (global.Howler) {
    global.Howler.autoUnlock = true;
    global.Howler.html5PoolSize = 10;
  }

  /* --------------------------------------------------------------------------
   * Silent WAV Generator (keeps OS audio session alive during inter-verse gaps)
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
    // Remaining PCM bytes are already zero-initialized (digital silence)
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

  /* --------------------------------------------------------------------------
   * Verse Prefetch & Memory Blob Cache
   * ------------------------------------------------------------------------ */

  function createVerseCache(opts) {
    const isActiveSrc = opts.isActiveSrc;
    const rawMap = new Map();       // url -> ArrayBuffer
    const pendingMap = new Map();   // url -> Promise<ArrayBuffer|null>
    const mp3BlobMap = new Map();   // url -> ObjectURL (raw MP3)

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
      let guard = rawMap.size + 2;
      while (rawMap.size > CONFIG.MAX_RAW_CACHE && guard-- > 0) {
        const oldest = rawMap.keys().next().value;
        if (!oldest) break;
        const mp3Url = mp3BlobMap.get(oldest);
        if (mp3Url && isActiveSrc(mp3Url)) {
          // Keep currently playing / preloaded blob alive
          const buf = rawMap.get(oldest);
          rawMap.delete(oldest);
          rawMap.set(oldest, buf);
          continue;
        }
        rawMap.delete(oldest);
        pendingMap.delete(oldest);
        if (mp3Url) {
          URL.revokeObjectURL(mp3Url);
          mp3BlobMap.delete(oldest);
        }
      }
    }

    function fetchVerse(url) {
      if (rawMap.has(url)) return Promise.resolve(rawMap.get(url));
      if (pendingMap.has(url)) return pendingMap.get(url);

      const p = (async () => {
        let res = null;

        // 1. Try same-origin Vercel proxy (/audio/...)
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
        rawMap.set(url, ab);
        evictIfNeeded();
        return ab;
      })().catch(() => {
        pendingMap.delete(url);
        return null;
      });

      pendingMap.set(url, p);
      return p;
    }

    function getSource(url, preferNetwork) {
      if (!preferNetwork) {
        let mp3 = mp3BlobMap.get(url);
        const raw = rawMap.get(url);
        if (!mp3 && raw) {
          mp3 = URL.createObjectURL(new Blob([raw], { type: "audio/mpeg" }));
          mp3BlobMap.set(url, mp3);
        }
        if (mp3) return { src: mp3, kind: "blob" };
      }
      return {
        src: proxyUnavailable ? url : toProxiedUrl(url),
        kind: proxyUnavailable ? "direct" : "proxy"
      };
    }

    function invalidate(url) {
      pendingMap.delete(url);
      rawMap.delete(url);
      const m = mp3BlobMap.get(url);
      if (m && !isActiveSrc(m)) URL.revokeObjectURL(m);
      mp3BlobMap.delete(url);
    }

    function clearAll() {
      pendingMap.clear();
      rawMap.clear();
      for (const [k, u] of mp3BlobMap) {
        if (!isActiveSrc(u)) {
          URL.revokeObjectURL(u);
          mp3BlobMap.delete(k);
        }
      }
    }

    return {
      hasRaw: (url) => rawMap.has(url),
      toProxiedUrl,
      fetchVerse,
      getSource,
      invalidate,
      clearAll
    };
  }

  /* --------------------------------------------------------------------------
   * Main Audio Engine (Howler.js)
   * ------------------------------------------------------------------------ */

  function createAudioEngine(hooks) {
    let reciter = hooks.getReciter();
    let playId = 0;
    let handedPlayId = 0;
    let stallTimer = null;
    let retryTimer = null;
    let preloadTimer = null;
    let lastProgressTime = -1;
    let lastProgressAt = 0;
    let retryCount = 0;
    let userPaused = false;
    let pendingViewSync = null;

    // Active and preloaded Howler instances
    let currentHowl = null;
    let currentSoundId = null;
    let currentUrl = "";
    let currentSrc = "";
    let currentKind = "";

    let nextHowl = null;
    let nextUrl = "";
    let nextSrc = "";
    let nextKind = "";

    // Live public state (kept compatible with existing UI code)
    const state = {
      a: null,          // kept for backwards compatibility (unused by UI)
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
      isActiveSrc: (blobUrl) => blobUrl === currentSrc || blobUrl === nextSrc
    });

    function isPaused() {
      if (!state.s) return true;
      return userPaused;
    }

    /* ---- Howl lifecycle helpers ---- */

    function unloadNext() {
      if (nextHowl) {
        try { nextHowl.unload(); } catch (_) {}
      }
      nextHowl = null;
      nextUrl = "";
      nextSrc = "";
      nextKind = "";
    }

    function unloadCurrent() {
      if (currentHowl) {
        try { currentHowl.unload(); } catch (_) {}
      }
      currentHowl = null;
      currentSoundId = null;
      currentUrl = "";
      currentSrc = "";
      currentKind = "";
    }

    function stopTimers() {
      if (stallTimer) { clearInterval(stallTimer); stallTimer = null; }
      if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
      if (preloadTimer) { clearTimeout(preloadTimer); preloadTimer = null; }
    }

    function startStallWatchdog() {
      if (stallTimer) clearInterval(stallTimer);
      stallTimer = setInterval(() => {
        if (!state.s || userPaused || state.inGap || !currentHowl) return;
        const now = Date.now();
        const pos = currentHowl.seek();
        if (typeof pos === "number" && isFinite(pos) && pos !== lastProgressTime) {
          lastProgressTime = pos;
          lastProgressAt = now;
          return;
        }
        if (lastProgressAt && now - lastProgressAt >= CONFIG.STALL_TIMEOUT_MS) {
          const url = currentUrl;
          if (!url) return;
          const resumeAt = typeof pos === "number" && isFinite(pos) ? pos : 0;
          lastProgressAt = now;
          if (retryCount < CONFIG.MAX_PLAY_RETRIES) {
            retryCount++;
            reloadAndResume(url, playId, resumeAt);
          }
        }
      }, 2500);
    }

    /* ---- Prefetching & Preloading next verse ---- */

    function upcomingTarget() {
      if (!state.s) return null;
      if (state.queue) {
        if (!state.queue.length) return null;
        const [s, v] = state.queue[0];
        return { s, v, bas: false };
      }
      return hooks.getNextPlay(state.s, state.v, state.bas);
    }

    function targetToUrl(t) {
      if (!t) return "";
      return t.bas && t.s !== 1 && t.s !== 9 ? audioUrl(1, 1) : audioUrl(t.s, t.v);
    }

    function upcomingUrl() {
      return targetToUrl(upcomingTarget());
    }

    function prepareNext() {
      if (document.hidden || !state.s || hooks.getGapSec() > 0) return;
      const url = upcomingUrl();
      if (!url) return;
      if (nextHowl && nextUrl === url) return;
      if (!cache.hasRaw(url)) return;

      unloadNext();
      const resolved = cache.getSource(url, false);
      nextUrl = url;
      nextSrc = resolved.src;
      nextKind = resolved.kind;
      nextHowl = new global.Howl({
        src: [resolved.src],
        format: ["mp3"],
        html5: true,
        preload: true,
        onloaderror: () => {
          // Drop failed preload quietly; active verse is unaffected
          if (nextUrl === url) unloadNext();
        }
      });
    }

    async function prefetchAhead(s, v, bas) {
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
      const unique = [...new Set(urls)].filter((u) => u && !cache.hasRaw(u));
      for (let i = 0; i < unique.length; i += 2) {
        await Promise.all(unique.slice(i, i + 2).map((u) => cache.fetchVerse(u)));
      }
      if (state.s && !document.hidden) prepareNext();
    }

    /* ---- Playback, Error Recovery & Stall Reload ---- */

    function triggerVerseEndOnce(myPlayId) {
      if (myPlayId !== playId || !state.s || handedPlayId === playId) return;
      handedPlayId = playId;
      onVerseEnded();
    }

    function attachAndPlay(howl, url, src, kind, myPlayId, opts) {
      opts = opts || {};
      currentHowl = howl;
      currentUrl = url;
      currentSrc = src;
      currentKind = kind;

      howl.off("play");
      howl.off("pause");
      howl.off("end");
      howl.off("loaderror");
      howl.off("playerror");
      howl.off("load");

      howl.on("load", () => {
        if (myPlayId !== playId || howl !== currentHowl) return;
        updatePositionState(howl);
      });

      howl.on("play", () => {
        if (myPlayId !== playId || howl !== currentHowl) return;
        userPaused = false;
        retryCount = 0;
        const pos = howl.seek();
        lastProgressTime = typeof pos === "number" ? pos : 0;
        lastProgressAt = Date.now();
        updatePositionState(howl);
        hooks.onUIUpdate();
      });

      howl.on("pause", () => {
        if (myPlayId !== playId || howl !== currentHowl || !state.s || state.inGap) return;
        userPaused = true;
        hooks.onUIUpdate();
      });

      howl.on("end", () => {
        if (myPlayId !== playId || howl !== currentHowl || !state.s) return;
        triggerVerseEndOnce(myPlayId);
      });

      howl.on("loaderror", () => {
        if (myPlayId !== playId || howl !== currentHowl || !state.s) return;
        handlePlaybackFailure(url, src, kind, myPlayId, false);
      });

      howl.on("playerror", () => {
        if (myPlayId !== playId || howl !== currentHowl || !state.s) return;
        // If a preloaded second <audio> element was blocked by mobile autoplay policy,
        // immediately unload and fall back to the primary unlocked pool element.
        if (opts.fromPreload) {
          unloadCurrent();
          playFresh(url, myPlayId, { preferNetwork: false, directOnly: false });
          return;
        }
        // Otherwise wait once for Howler unlock or treat as playback failure
        howl.once("unlock", () => {
          if (myPlayId === playId && howl === currentHowl && state.s && !userPaused) {
            currentSoundId = howl.play();
          }
        });
        userPaused = true;
        hooks.onUIUpdate();
      });

      if (opts.resumeAt && opts.resumeAt > 0.5) {
        const applySeek = () => {
          if (myPlayId !== playId || howl !== currentHowl || !state.s) return;
          const dur = howl.duration();
          if (isFinite(dur) && opts.resumeAt < dur - 0.5) {
            try { howl.seek(opts.resumeAt, currentSoundId); } catch (_) {}
          }
        };
        if (howl.state() === "loaded") {
          currentSoundId = howl.play();
          applySeek();
        } else {
          howl.once("load", applySeek);
          currentSoundId = howl.play();
        }
      } else {
        currentSoundId = howl.play();
      }
    }

    function playFresh(url, myPlayId, opts) {
      opts = opts || {};
      if (myPlayId !== playId || !state.s) return;

      let resolved;
      if (opts.directOnly) {
        resolved = { src: url, kind: "direct" };
      } else {
        resolved = cache.getSource(url, !!opts.preferNetwork);
      }

      const howl = new global.Howl({
        src: [resolved.src],
        format: ["mp3"],
        html5: true,
        preload: true
      });

      attachAndPlay(howl, url, resolved.src, resolved.kind, myPlayId, {
        fromPreload: false,
        resumeAt: opts.resumeAt || 0
      });
    }

    function reloadAndResume(url, myPlayId, resumeAt) {
      if (myPlayId !== playId || !state.s) return;
      unloadNext();
      unloadCurrent();
      playFresh(url, myPlayId, { directOnly: true, resumeAt });
    }

    function handlePlaybackFailure(url, src, kind, myPlayId) {
      if (myPlayId !== playId || !state.s) return;

      // Step 1: If a memory blob failed, drop it and try proxy/network immediately
      if (kind === "blob" || (src && src.startsWith("blob:"))) {
        unloadCurrent();
        cache.invalidate(url);
        playFresh(url, myPlayId, { preferNetwork: true });
        return;
      }

      // Step 2: If /audio/ proxy failed, fall back directly to EveryAyah URL
      if (kind === "proxy" || (src && src.indexOf("/audio/") > -1)) {
        unloadCurrent();
        playFresh(url, myPlayId, { directOnly: true });
        return;
      }

      // Step 3: Transient network retry with backoff
      if (url && retryCount < CONFIG.MAX_PLAY_RETRIES) {
        retryCount++;
        const delay = retryCount === 1 ? 500 : 1500;
        clearTimeout(retryTimer);
        retryTimer = setTimeout(() => {
          if (myPlayId !== playId || !state.s) return;
          unloadCurrent();
          playFresh(url, myPlayId, { directOnly: true });
        }, delay);
        return;
      }

      hooks.onError("تعذّر تشغيل تلاوة " + reciter.name + ". جرّب قارئًا آخر أو تحقّق من الاتصال.");
      stop();
    }

    /* ---- Gap Playback (keeps background audio session unbroken) ---- */

    function playGapThen(gapSec, fn) {
      if (!gapSec || gapSec <= 0) {
        fn();
        return;
      }
      const myPlayId = playId;
      state.inGap = true;
      state.gapNext = () => {
        if (myPlayId !== playId || !state.s) return;
        fn();
      };

      // Unload nextHowl first, then currentHowl so the active unlocked <audio>
      // element is on top of Howler's LIFO pool and reused for the silent gap.
      unloadNext();
      unloadCurrent();

      const gapUrl = getSilenceGapUrl(gapSec);
      const finishGap = () => {
        if (myPlayId !== playId || !state.s || !state.inGap) return;
        const nextFn = state.gapNext;
        state.inGap = false;
        state.gapNext = null;
        if (nextFn) nextFn();
      };

      const gapHowl = new global.Howl({
        src: [gapUrl],
        format: ["wav"],
        html5: true,
        preload: true,
        onend: finishGap,
        onloaderror: finishGap,
        onplayerror: () => {
          // Fallback timer if silent WAV couldn't start
          setTimeout(finishGap, gapSec * 1000);
        }
      });

      currentHowl = gapHowl;
      currentUrl = "";
      currentSrc = gapUrl;
      currentKind = "gap";
      currentSoundId = gapHowl.play();
    }

    /* ---- Verse Transitions ---- */

    function onVerseEnded() {
      const s = state.s;
      const v = state.v;
      const bas = state.bas;
      if (s && !bas) hooks.onVerseListened(s, v);

      // 1. Hifz / Review queue mode
      if (state.queue) {
        if (state.queue.length) {
          const [qs, qv, rep] = state.queue.shift();
          playGapThen(hooks.getGapSec(), () => {
            playVerse(qs, qv, { keep: true, rep, autoAdvance: true });
          });
        } else {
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
        stop();
        hooks.onComplete();
        return;
      }

      const advance = () => {
        playVerse(nx.s, nx.v, { keep: true, bas: !!nx.bas, autoAdvance: true });
        if (document.hidden) {
          pendingViewSync = { s: nx.s, v: nx.v };
        } else {
          pendingViewSync = null;
          hooks.onSyncView(nx.s, nx.v);
        }
      };

      playGapThen(hooks.getGapSec(), advance);
    }

    /* ---- Core Public Controls ---- */

    function playVerse(s, v, opt) {
      opt = opt || {};
      clearTimeout(retryTimer);
      clearTimeout(preloadTimer);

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

      const canUsePreloaded =
        !document.hidden &&
        opt.autoAdvance &&
        hooks.getGapSec() === 0 &&
        nextHowl &&
        nextUrl === url &&
        nextHowl.state() === "loaded";

      if (canUsePreloaded) {
        // Instant foreground handoff to the already-buffered Howl
        const readyHowl = nextHowl;
        const readySrc = nextSrc;
        const readyKind = nextKind;
        nextHowl = null;
        nextUrl = "";
        nextSrc = "";
        nextKind = "";

        unloadCurrent();
        attachAndPlay(readyHowl, url, readySrc, readyKind, myPlayId, { fromPreload: true });
      } else {
        // Single-element LIFO pool path: unload nextHowl first, then currentHowl
        // so the active unlocked <audio> node is popped back immediately.
        unloadNext();
        unloadCurrent();
        playFresh(url, myPlayId, { preferNetwork: false, directOnly: false });
      }

      startStallWatchdog();
      prefetchAhead(s, v, bas);

      if (!document.hidden) {
        preloadTimer = setTimeout(() => {
          if (myPlayId === playId && state.s) prepareNext();
        }, 600);
      }

      if (!bas) hooks.onSaveListenPos(s, v, reciter.id);
      updateMediaSession(s, v);
      if (state.onStep) state.onStep(s, v, opt.rep || 1);
      hooks.onMarkPlaying();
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
      if (!state.s || !currentHowl) return;
      if (userPaused) {
        userPaused = false;
        lastProgressAt = Date.now();
        currentSoundId = currentHowl.play(currentSoundId || undefined);
        hooks.onUIUpdate();
      } else {
        userPaused = true;
        currentHowl.pause();
        hooks.onUIUpdate();
      }
    }

    function stop() {
      stopTimers();
      playId++;
      handedPlayId = 0;
      retryCount = 0;
      userPaused = false;
      pendingViewSync = null;
      state.s = 0;
      state.v = 0;
      state.bas = false;
      state.inGap = false;
      state.gapNext = null;
      state.queue = null;
      state.onStep = null;
      state.onDone = null;
      unloadNext();
      unloadCurrent();
      updateMediaSessionState();
      hooks.onClearUI();
    }

    function setReciter(nextReciter) {
      reciter = nextReciter;
      unloadNext();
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

    function updatePositionState(howl) {
      if (!("mediaSession" in navigator) || !navigator.mediaSession.setPositionState) return;
      if (!howl || state.inGap) return;
      const dur = howl.duration();
      if (!isFinite(dur) || dur <= 0) return;
      const pos = howl.seek();
      const safePos = typeof pos === "number" && isFinite(pos) ? pos : 0;
      try {
        navigator.mediaSession.setPositionState({
          duration: dur,
          playbackRate: 1,
          position: Math.min(dur, Math.max(0, safePos))
        });
      } catch (_) {}
    }

    /* ---- Visibility / Wake Synchronization ---- */

    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        // Release any preloaded spare Howl so the active <audio> node stays on top
        unloadNext();
        return;
      }
      if (state.s) {
        if (pendingViewSync) {
          const target = pendingViewSync;
          pendingViewSync = null;
          hooks.onSyncView(target.s, target.v);
        }
        hooks.onMarkPlaying();
        setTimeout(prepareNext, 250);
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
