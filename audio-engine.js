/* ============================================================================
 * مصحف التدبر — Audio Engine (v8 — Gapless Web Audio + Lock-Screen Anchor)
 * ----------------------------------------------------------------------------
 * Studio-grade verse-by-verse recitation engine built for mobile PWAs
 * (iOS Safari, Android Chrome, Desktop):
 *
 *  1. Zero echo, zero stutter, zero skipped opening letters:
 *     - Decodes each MP3 into a clean PCM AudioBuffer and plays it via
 *       AudioBufferSourceNode strictly from 0.000s (never clips opening
 *       letters, never hot-swaps HTMLAudioElement.src mid-stream which
 *       causes WebKit/Blink hardware decoder echo/stutter).
 *     - Applies a smooth 12 ms gain fade-out only when trimming dead trailing
 *       silence (-36 dB threshold + 90 ms voice tail safety margin).
 *
 *  2. True sample-accurate gapless transitions (no awkward pause):
 *     - Prefetches and decodes upcoming verses ahead of playback and
 *       pre-schedules Verse N+1 directly onto the native C++ AudioContext
 *       timeline (`startTime = prevEndTime + gapSec`) so transitions have
 *       zero JavaScript timer jitter.
 *
 *  3. Uninterrupted playback with screen locked (even across pages):
 *     - Sets `navigator.audioSession.type = "playback"` (iOS 16.4+/17+) so
 *       iOS treats the PWA as a true background media player.
 *     - Runs ONE persistent DOM-attached looping silent <audio> anchor
 *       (10 s WAV, loop = true, volume = 0.001) so neither iOS WebKit nor
 *       Android Chrome ever closes the audio session or revokes focus
 *       between verses or across Mushaf page boundaries.
 *     - Re-registers MediaSession handlers on every verse start (explicitly
 *       clearing seekbackward/seekforward so iOS shows Prev/Next verse).
 *
 *  4. Automatic HTML5 fallback:
 *     - If raw CORS fetch/decode is unavailable on a host, transparently
 *       falls back to a single clean HTML5 <audio> element with pause/flush.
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
    KEEP_OUT: 0.09,          // 90 ms safety margin after last audible voice
    MIN_TAIL_TRIM: 0.08,     // Ignore tiny trailing silences under 80 ms
    FADE_OUT_SEC: 0.012,     // 12 ms smooth fade-out when trimming tail (zero click)
    PREFETCH_RAW: 14,        // Compressed MP3s prefetched ahead into RAM (~1.5 MB)
    PREFETCH_DECODE: 3,      // Upcoming verses pre-decoded as PCM AudioBuffers
    MAX_RAW_CACHE: 24,       // Max raw compressed MP3 ArrayBuffers in RAM
    MAX_DECODED_CACHE: 6,    // Max decoded PCM AudioBuffers kept in RAM
    FETCH_TIMEOUT_MS: 12000, // Per-request network timeout
    STALL_TIMEOUT_MS: 12000, // Fallback stall watchdog timeout
    MAX_PLAY_RETRIES: 2      // Retries before reporting an error
  };

  /* --------------------------------------------------------------------------
   * Helpers: Silent 10 s WAV Anchor & Conservative Trailing-Silence Detector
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

  let anchorWavUrl = null;
  function getAnchorWavUrl() {
    if (!anchorWavUrl) {
      // 10 s silent WAV (> 5 s satisfies Android Chrome persistent audio focus)
      anchorWavUrl = URL.createObjectURL(createSilentWavBlob(10));
    }
    return anchorWavUrl;
  }

  /**
   * Measures ONLY dead trailing silence at the END of a decoded AudioBuffer.
   * Conservative -36 dB threshold + KEEP_OUT (90 ms) safety tail.
   * NEVER touches or trims the beginning of a verse.
   */
  function detectTrailingSilence(audioBuf) {
    const samples = audioBuf.getChannelData(0);
    const sampleRate = audioBuf.sampleRate;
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

    const sorted = Array.from(rms).sort((a, b) => a - b);
    const noise = sorted[Math.floor(count * 0.1)];
    const threshold = Math.max(0.004, peak * 0.015, noise * 2.2);

    let endWin = count - 1;
    while (endWin > 10 && rms[endWin] < threshold) {
      endWin--;
    }

    const totalSec = samples.length / sampleRate;
    const voiceEndSec = ((endWin + 1) * win) / sampleRate;
    const trimmable = totalSec - voiceEndSec - CONFIG.KEEP_OUT;
    if (trimmable < CONFIG.MIN_TAIL_TRIM) return 0;
    return Math.min(trimmable, Math.max(0, totalSec - 0.5));
  }

  function configureAudioSession() {
    try {
      if (navigator.audioSession && navigator.audioSession.type !== "playback") {
        navigator.audioSession.type = "playback";
      }
    } catch (_) {}
  }

  /* --------------------------------------------------------------------------
   * Verse Fetcher, Raw MP3 Cache & Bounded Decoded AudioBuffer Cache
   * ------------------------------------------------------------------------ */

  function createVerseStore(opts) {
    const getAudioCtx = opts.getAudioCtx;
    const rawMap = new Map();         // url -> ArrayBuffer
    const fetchPending = new Map();   // url -> Promise<ArrayBuffer|null>
    const decodedMap = new Map();     // url -> { buffer: AudioBuffer, tail: number }
    const decodePending = new Map();  // url -> Promise<{ buffer, tail }|null>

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

    function evictMap(map, max, keepSet) {
      let guard = map.size + 2;
      while (map.size > max && guard-- > 0) {
        const oldest = map.keys().next().value;
        if (!oldest) break;
        if (keepSet && keepSet.has(oldest)) {
          const v = map.get(oldest);
          map.delete(oldest);
          map.set(oldest, v);
          continue;
        }
        map.delete(oldest);
      }
    }

    function fetchRaw(url) {
      if (rawMap.has(url)) return Promise.resolve(rawMap.get(url));
      if (fetchPending.has(url)) return fetchPending.get(url);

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
          fetchPending.delete(url);
          return null;
        }

        const ab = await res.arrayBuffer();
        if (!ab || ab.byteLength < 128) {
          fetchPending.delete(url);
          return null;
        }

        rawMap.set(url, ab);
        evictMap(rawMap, CONFIG.MAX_RAW_CACHE, opts.getProtectedUrls());
        fetchPending.delete(url);
        return ab;
      })().catch(() => {
        fetchPending.delete(url);
        return null;
      });

      fetchPending.set(url, p);
      return p;
    }

    function decodeArrayBuffer(ctx, ab) {
      return new Promise((resolve) => {
        if (!ctx || !ab) { resolve(null); return; }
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

    async function getDecoded(url) {
      if (decodedMap.has(url)) {
        // Refresh LRU position
        const hit = decodedMap.get(url);
        decodedMap.delete(url);
        decodedMap.set(url, hit);
        return hit;
      }
      if (decodePending.has(url)) return decodePending.get(url);

      const p = (async () => {
        const ab = await fetchRaw(url);
        if (!ab) { decodePending.delete(url); return null; }
        const ctx = getAudioCtx();
        const audioBuf = await decodeArrayBuffer(ctx, ab);
        decodePending.delete(url);
        if (!audioBuf) return null;
        const entry = {
          buffer: audioBuf,
          tail: detectTrailingSilence(audioBuf)
        };
        decodedMap.set(url, entry);
        evictMap(decodedMap, CONFIG.MAX_DECODED_CACHE, opts.getProtectedUrls());
        return entry;
      })().catch(() => {
        decodePending.delete(url);
        return null;
      });

      decodePending.set(url, p);
      return p;
    }

    function getFallbackNetworkUrl(url) {
      return proxyUnavailable ? url : toProxiedUrl(url);
    }

    function invalidate(url) {
      rawMap.delete(url);
      fetchPending.delete(url);
      decodedMap.delete(url);
      decodePending.delete(url);
    }

    function clearAll() {
      rawMap.clear();
      fetchPending.clear();
      decodedMap.clear();
      decodePending.clear();
    }

    return {
      hasRaw: (url) => rawMap.has(url),
      hasDecoded: (url) => decodedMap.has(url),
      peekDecoded: (url) => decodedMap.get(url) || null,
      fetchRaw,
      getDecoded,
      getFallbackNetworkUrl,
      invalidate,
      clearAll
    };
  }

  /* --------------------------------------------------------------------------
   * Main Audio Engine (Gapless Web Audio API + Looping Lock-Screen Anchor)
   * ------------------------------------------------------------------------ */

  function createNativeAudioEngine(AudioPlayer, hooks) {
    const AUDIO_ID = "mushaf";
    let reciter = hooks.getReciter();
    let playId = 0;
    let created = false;
    let ready = false;
    let userPaused = false;
    let gapTimer = null;
    let pendingViewSync = null;

    const state = {
      a: null,
      s: 0,
      v: 0,
      bas: false,
      inGap: false,
      gapNext: null,
      queue: null,
      onStep: null,
      onDone: null
    };

    const audioUrl = (s, v) =>
      "https://everyayah.com/data/" + reciter.dir + "/" + pad3(s) + pad3(v) + ".mp3";

    const verseTitle = (s, v) => `سورة ${hooks.getSurahName(s)}، الآية ${v}`;

    function isPaused() {
      if (!state.s) return true;
      return userPaused;
    }

    function onNativeEnded() {
      if (!state.s || userPaused) return;
      const prevS = state.s;
      const prevV = state.v;
      const prevBas = state.bas;
      if (prevS && !prevBas) hooks.onVerseListened(prevS, prevV);

      const gapSec = hooks.getGapSec() || 0;

      if (state.queue) {
        if (state.queue.length) {
          const [qs, qv, rep] = state.queue.shift();
          const goNext = () => playVerse(qs, qv, { keep: true, rep, autoAdvance: true });
          if (gapSec > 0) {
            clearTimeout(gapTimer);
            gapTimer = setTimeout(goNext, gapSec * 1000);
          } else {
            goNext();
          }
        } else {
          const done = state.onDone;
          stop();
          if (done) done();
        }
        return;
      }

      const nx = hooks.getNextPlay(prevS, prevV, prevBas);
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

      if (gapSec > 0) {
        clearTimeout(gapTimer);
        gapTimer = setTimeout(advance, gapSec * 1000);
      } else {
        advance();
      }
    }

    async function ensureCreated(url, s, v, myPlayId) {
      if (created) return true;
      await AudioPlayer.create({
        audioId: AUDIO_ID,
        audioSource: url,
        friendlyTitle: verseTitle(s, v),
        artistName: reciter.name,
        albumTitle: "مصحف التدبر",
        artworkSource: "icon-512.png",
        useForNotification: true,
        isBackgroundMusic: false,
        loop: false,
        showSeekBackward: false,
        showSeekForward: false
      });
      created = true;

      await AudioPlayer.onAudioReady({ audioId: AUDIO_ID }, () => {
        ready = true;
        if (state.s && !userPaused) {
          AudioPlayer.play({ audioId: AUDIO_ID }).catch(() => {});
        }
      });

      await AudioPlayer.onAudioEnd({ audioId: AUDIO_ID }, () => {
        onNativeEnded();
      });

      await AudioPlayer.onPlaybackStatusChange({ audioId: AUDIO_ID }, (ev) => {
        if (!state.s || !ev) return;
        if (ev.status === "paused" && !userPaused) {
          userPaused = true;
          hooks.onUIUpdate();
        } else if (ev.status === "playing" && userPaused) {
          userPaused = false;
          hooks.onUIUpdate();
        }
      });

      await AudioPlayer.initialize({ audioId: AUDIO_ID });
      return myPlayId === playId && !!state.s;
    }

    async function playVerse(s, v, opt) {
      opt = opt || {};
      clearTimeout(gapTimer);

      const myPlayId = ++playId;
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

      if (!bas) hooks.onSaveListenPos(s, v, reciter.id);
      if (state.onStep) state.onStep(s, v, opt.rep || 1);
      if (!document.hidden) hooks.onMarkPlaying();
      hooks.onUIUpdate();

      try {
        if (!created) {
          const ok = await ensureCreated(url, s, v, myPlayId);
          if (!ok || userPaused) return;
          if (ready) await AudioPlayer.play({ audioId: AUDIO_ID });
        } else {
          await AudioPlayer.changeMetadata({
            audioId: AUDIO_ID,
            friendlyTitle: verseTitle(s, v),
            artistName: reciter.name,
            albumTitle: "مصحف التدبر",
            artworkSource: "icon-512.png"
          });
          await AudioPlayer.changeAudioSource({ audioId: AUDIO_ID, source: url });
          if (myPlayId !== playId || !state.s || userPaused) return;
          await AudioPlayer.play({ audioId: AUDIO_ID });
        }
      } catch (_) {
        if (myPlayId === playId && state.s) {
          hooks.onError("تعذّر تشغيل تلاوة " + reciter.name + ". تحقّق من الاتصال بالإنترنت.");
          stop();
        }
      }
    }

    function playFrom(s, v) {
      return playVerse(s, v, { bas: v === 1 });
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
      if (!state.s || !created) return;
      if (userPaused) {
        userPaused = false;
        AudioPlayer.play({ audioId: AUDIO_ID }).catch(() => {});
      } else {
        userPaused = true;
        clearTimeout(gapTimer);
        AudioPlayer.pause({ audioId: AUDIO_ID }).catch(() => {});
      }
      hooks.onUIUpdate();
    }

    function stop() {
      clearTimeout(gapTimer);
      playId++;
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
      if (created) {
        created = false;
        ready = false;
        AudioPlayer.destroy({ audioId: AUDIO_ID }).catch(() => {});
      }
      hooks.onClearUI();
    }

    function setReciter(nextReciter) {
      reciter = nextReciter;
      if (state.s) {
        playVerse(state.s, state.v, { keep: !!state.queue, bas: state.bas });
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
      const nx = hooks.getNextPlay(state.s, state.v, state.bas);
      if (nx) {
        playVerse(nx.s, nx.v, { keep: !!state.queue, bas: !!nx.bas });
        if (!document.hidden) hooks.onSyncView(nx.s, nx.v);
        else pendingViewSync = { s: nx.s, v: nx.v };
      }
    }

    function msPrev() {
      if (!state.s) return;
      const s = state.s;
      const v = state.v;
      if (state.queue || state.bas) {
        playVerse(s, v, { keep: !!state.queue });
        return;
      }
      const target = v > 1 ? { s, v: v - 1 } : (s > 1 ? { s: s - 1, v: hooks.getSurahVerseCount(s - 1) } : { s, v });
      playVerse(target.s, target.v, { keep: !!state.queue });
      if (!document.hidden) hooks.onSyncView(target.s, target.v);
      else pendingViewSync = { s: target.s, v: target.v };
    }

    function msRestart() {
      if (state.s) playVerse(state.s, state.v, { keep: !!state.queue, bas: state.bas });
    }

    document.addEventListener("visibilitychange", () => {
      if (document.hidden || !state.s) return;
      if (pendingViewSync) {
        const target = pendingViewSync;
        pendingViewSync = null;
        hooks.onSyncView(target.s, target.v);
      }
      hooks.onMarkPlaying();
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
      updateMediaSessionState: () => {},
      msNext,
      msPrev,
      msRestart
    };
  }

  function createAudioEngine(hooks) {
    // Automatically use native AVPlayer (iOS) / ExoPlayer Media3 (Android) when running in Capacitor
    const cap = global.Capacitor;
    const nativeAudio =
      cap && typeof cap.isNativePlatform === "function" && cap.isNativePlatform() &&
      cap.Plugins && cap.Plugins.AudioPlayer
        ? cap.Plugins.AudioPlayer
        : null;
    if (nativeAudio) {
      return createNativeAudioEngine(nativeAudio, hooks);
    }
    let reciter = hooks.getReciter();
    let playId = 0;
    let userPaused = false;
    let isBuffering = false;
    let pendingViewSync = null;
    let progressTimer = null;
    let retryTimer = null;
    let retryCount = 0;

    // Web Audio core
    let audioCtx = null;
    let anchorEl = null;
    let suppressAnchorEvents = false;

    // Currently active Web Audio verse playback
    let activeEntry = null;    // { url, buffer, tail, playDur, startTime, source, gain }
    let pausedOffset = 0;

    // Pre-scheduled next verse on the native AudioContext clock (true gapless!)
    let scheduledNext = null;  // { target, url, entry, playDur, startTime, source, gain, forPlayId }

    // Fallback HTML5 <audio> element (used ONLY if CORS fetch/decode is unavailable)
    let fallbackEl = null;
    let usingFallback = false;

    // Live public state (kept compatible with existing UI code)
    const state = {
      a: null,          // anchor/fallback element reference
      s: 0,             // current surah (1..114), 0 when stopped
      v: 0,             // current verse (1..N)
      bas: false,       // true if currently playing opening basmala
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

    const store = createVerseStore({
      standalone: hooks.standalone,
      getAudioCtx: () => ensureAudioContext(),
      getProtectedUrls: () => {
        const set = new Set();
        if (activeEntry && activeEntry.url) set.add(activeEntry.url);
        if (scheduledNext && scheduledNext.url) set.add(scheduledNext.url);
        return set;
      }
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
      return userPaused;
    }

    /* ---- AudioContext & Persistent Lock-Screen Anchor ---- */

    function ensureAudioContext() {
      configureAudioSession();
      if (!audioCtx) {
        const Ctx = global.AudioContext || global.webkitAudioContext;
        if (!Ctx) return null;
        audioCtx = new Ctx();
        audioCtx.onstatechange = () => {
          // If iOS resumes after a brief interruption (call/Siri) while still active
          if (audioCtx && audioCtx.state === "running" && state.s && !userPaused && !usingFallback) {
            startAnchor();
          }
        };
      }
      if (audioCtx.state === "suspended" || audioCtx.state === "interrupted") {
        try { audioCtx.resume(); } catch (_) {}
      }
      return audioCtx;
    }

    function ensureAnchor() {
      if (anchorEl) return anchorEl;
      const el = document.createElement("audio");
      el.id = "mushaf-anchor";
      el.loop = true;
      el.preload = "auto";
      el.setAttribute("playsinline", "");
      el.setAttribute("webkit-playsinline", "");
      el.style.display = "none";
      // Nominal non-zero volume prevents iOS from garbage-collecting silent streams
      el.volume = 0.001;
      el.src = getAnchorWavUrl();
      if (document.body) {
        document.body.appendChild(el);
      } else {
        document.addEventListener("DOMContentLoaded", () => {
          if (anchorEl && !anchorEl.parentNode && document.body) {
            document.body.appendChild(anchorEl);
          }
        }, { once: true });
      }

      // Sync hardware / lock-screen / headphone pause & play events with our engine
      el.addEventListener("pause", () => {
        if (suppressAnchorEvents || !state.s || usingFallback || userPaused) return;
        pauseInternal();
      });
      el.addEventListener("play", () => {
        if (suppressAnchorEvents || !state.s || usingFallback || !userPaused) return;
        resumeInternal();
      });

      anchorEl = el;
      state.a = el;
      return el;
    }

    function startAnchor() {
      const el = ensureAnchor();
      if (!el.paused) return;
      suppressAnchorEvents = true;
      const p = el.play();
      if (p && typeof p.then === "function") {
        p.then(() => { suppressAnchorEvents = false; }, () => { suppressAnchorEvents = false; });
      } else {
        suppressAnchorEvents = false;
      }
    }

    function pauseAnchor() {
      if (!anchorEl || anchorEl.paused) return;
      suppressAnchorEvents = true;
      try { anchorEl.pause(); } catch (_) {}
      suppressAnchorEvents = false;
    }

    /* ---- Web Audio Node Cleanup Helpers (Zero Echo / Zero Overlap) ---- */

    function stopNodePair(obj) {
      if (!obj) return;
      if (obj.source) {
        obj.source.onended = null;
        try { obj.source.stop(0); } catch (_) {}
        try { obj.source.disconnect(); } catch (_) {}
      }
      if (obj.gain) {
        try { obj.gain.disconnect(); } catch (_) {}
      }
    }

    function cancelScheduledNext() {
      if (scheduledNext) {
        stopNodePair(scheduledNext);
        scheduledNext = null;
      }
    }

    function stopActiveWebAudio() {
      cancelScheduledNext();
      if (activeEntry) {
        stopNodePair(activeEntry);
        activeEntry = null;
      }
    }

    function stopFallbackEl() {
      if (fallbackEl) {
        try { fallbackEl.pause(); } catch (_) {}
        try { fallbackEl.currentTime = 0; } catch (_) {}
        fallbackEl.removeAttribute("src");
        try { fallbackEl.load(); } catch (_) {}
      }
      usingFallback = false;
    }

    function startProgressLoop() {
      if (progressTimer) clearInterval(progressTimer);
      progressTimer = setInterval(() => {
        if (document.hidden || !state.s || userPaused) return;
        if (usingFallback && fallbackEl) {
          reportProgress(fallbackEl.currentTime || 0, fallbackEl.duration || 0);
          return;
        }
        if (activeEntry && audioCtx) {
          const elapsed = Math.max(0, audioCtx.currentTime - activeEntry.startTime);
          reportProgress(Math.min(activeEntry.playDur, elapsed), activeEntry.playDur);
        }
      }, 200);
    }

    function stopTimers() {
      if (progressTimer) { clearInterval(progressTimer); progressTimer = null; }
      if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
    }

    /* ---- Next Target Computation ---- */

    function peekNextTarget() {
      if (!state.s) return null;
      if (state.queue) {
        if (!state.queue.length) return null;
        const [s, v, rep] = state.queue[0];
        return { s, v, bas: false, rep, fromQueue: true };
      }
      const nx = hooks.getNextPlay(state.s, state.v, state.bas);
      return nx ? { s: nx.s, v: nx.v, bas: !!nx.bas, fromQueue: false } : null;
    }

    function effectivePlayDur(entry) {
      // Play 100% of the decoded verse (0.000s -> full duration) so no opening
      // or closing letters/echoes are ever cut off on any reciter.
      return Math.max(0.25, entry.buffer.duration);
    }

    /* ---- Node Builder (Clean 0.000s Start + Silky 12 ms Fade-Out When Trimmed) ---- */

    function buildPlayableNode(ctx, entry, offset, startTime) {
      const fullDur = effectivePlayDur(entry);
      const safeOffset = Math.max(0, Math.min(offset, fullDur - 0.05));
      const remaining = Math.max(0.05, fullDur - safeOffset);
      const trimmed = fullDur < entry.buffer.duration - 0.02;

      const source = ctx.createBufferSource();
      source.buffer = entry.buffer;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(1, startTime);

      if (trimmed && remaining > CONFIG.FADE_OUT_SEC * 2) {
        const fadeStart = startTime + remaining - CONFIG.FADE_OUT_SEC;
        gain.gain.setValueAtTime(1, fadeStart);
        gain.gain.linearRampToValueAtTime(0.0001, startTime + remaining);
      }

      source.connect(gain);
      gain.connect(ctx.destination);
      // Strictly starts at `safeOffset` (0.000s for new verses) for exact `remaining` duration
      source.start(startTime, safeOffset, remaining);

      return { source, gain, playDur: fullDur, remaining, startTime: startTime - safeOffset };
    }

    /* ---- Pre-schedule Verse N+1 onto Native AudioContext Timeline ---- */

    function tryScheduleNext(myPlayId) {
      if (myPlayId !== playId || !state.s || userPaused || usingFallback || !activeEntry || !audioCtx) return;
      if (scheduledNext && scheduledNext.forPlayId === myPlayId) return;

      const nextTarget = peekNextTarget();
      if (!nextTarget) return;
      const nextUrl = targetToUrl(nextTarget);
      if (!nextUrl) return;

      const nextEntry = store.peekDecoded(nextUrl);
      if (!nextEntry) return;

      const currentEndTime = activeEntry.startTime + activeEntry.playDur;
      const now = audioCtx.currentTime;
      // Only pre-schedule if there is still enough time before current verse ends
      if (currentEndTime <= now + 0.03) return;

      const gapSec = hooks.getGapSec() || 0;
      const nextStartTime = currentEndTime + gapSec;
      const built = buildPlayableNode(audioCtx, nextEntry, 0, nextStartTime);

      scheduledNext = {
        target: nextTarget,
        url: nextUrl,
        entry: nextEntry,
        playDur: built.playDur,
        startTime: built.startTime,
        source: built.source,
        gain: built.gain,
        forPlayId: myPlayId
      };
    }

    /* ---- Prefetch Raw MP3s & Pre-Decode Upcoming Verses ---- */

    async function prefetchAhead(s, v, bas, myPlayId) {
      const urls = [];
      if (state.queue && state.queue.length) {
        for (const item of state.queue.slice(0, CONFIG.PREFETCH_RAW)) {
          urls.push(audioUrl(item[0], item[1]));
        }
      } else {
        let cur = { s, v, bas };
        for (let i = 0; i < CONFIG.PREFETCH_RAW; i++) {
          cur = hooks.getNextPlay(cur.s, cur.v, cur.bas);
          if (!cur) break;
          urls.push(targetToUrl(cur));
        }
      }

      const unique = [...new Set(urls)].filter(Boolean);

      // 1. Immediately decode the very next verses so pre-scheduling is ready ASAP
      const toDecode = unique.slice(0, CONFIG.PREFETCH_DECODE);
      for (const u of toDecode) {
        if (myPlayId !== playId || !state.s) return;
        await store.getDecoded(u);
        if (myPlayId === playId && state.s && !userPaused) {
          tryScheduleNext(myPlayId);
        }
      }

      // 2. Prefetch remaining raw compressed MP3s into RAM (2 at a time)
      const remainingRaw = unique.slice(CONFIG.PREFETCH_DECODE).filter((u) => !store.hasRaw(u));
      for (let i = 0; i < remainingRaw.length; i += 2) {
        if (myPlayId !== playId || !state.s) return;
        await Promise.all(remainingRaw.slice(i, i + 2).map((u) => store.fetchRaw(u)));
      }
    }

    /* ---- Activate a Decoded Verse (Either Fresh or Promoted From Pre-Scheduled) ---- */

    function bindActiveEnded(source, myPlayId) {
      source.onended = () => {
        if (myPlayId !== playId || !state.s || userPaused) return;
        onCurrentVerseEnded(myPlayId);
      };
    }

    async function activateDecodedVerse(entry, url, offset, myPlayId) {
      if (myPlayId !== playId || !state.s || userPaused) return;
      const ctx = ensureAudioContext();
      if (!ctx) {
        playViaFallback(url, myPlayId);
        return;
      }

      stopFallbackEl();
      stopActiveWebAudio();
      startAnchor();
      if (ctx.state !== "running") {
        try { await ctx.resume(); } catch (_) {}
        if (myPlayId !== playId || !state.s || userPaused) return;
      }
      setBuffering(false);

      // 50 ms hardware cushion on fresh start prevents speaker/Bluetooth wake-up from clipping the first letters
      const startAt = ctx.currentTime + (offset === 0 ? 0.05 : 0.01);
      const built = buildPlayableNode(ctx, entry, offset, startAt);
      activeEntry = {
        url,
        buffer: entry.buffer,
        tail: entry.tail,
        playDur: built.playDur,
        startTime: built.startTime,
        source: built.source,
        gain: built.gain
      };
      pausedOffset = 0;
      retryCount = 0;

      bindActiveEnded(built.source, myPlayId);
      updateMediaSession(state.s, state.v, built.playDur, offset);
      updateMediaSessionState();
      hooks.onUIUpdate();
      reportProgress(offset, built.playDur);
      startProgressLoop();

      // Pre-schedule Verse N+1 if already decoded, and prefetch further ahead
      tryScheduleNext(myPlayId);
      prefetchAhead(state.s, state.v, state.bas, myPlayId);
    }

    function promotePreScheduled(pre, prevS, prevV, prevBas) {
      if (prevS && !prevBas) hooks.onVerseListened(prevS, prevV);

      const t = pre.target;
      if (t.fromQueue && state.queue && state.queue.length) {
        state.queue.shift();
      }

      const myPlayId = ++playId;
      state.s = t.s;
      state.v = t.v;
      state.bas = !!t.bas && t.s !== 1 && t.s !== 9;

      // Cleanly disconnect finished previous node without touching the promoted node
      if (activeEntry) {
        stopNodePair(activeEntry);
      }

      activeEntry = {
        url: pre.url,
        buffer: pre.entry.buffer,
        tail: pre.entry.tail,
        playDur: pre.playDur,
        startTime: pre.startTime,
        source: pre.source,
        gain: pre.gain
      };
      scheduledNext = null;
      pausedOffset = 0;
      retryCount = 0;
      setBuffering(false);

      bindActiveEnded(pre.source, myPlayId);

      if (!state.bas) hooks.onSaveListenPos(state.s, state.v, reciter.id);
      updateMediaSession(state.s, state.v, pre.playDur, 0);
      updateMediaSessionState();
      if (state.onStep) state.onStep(state.s, state.v, t.rep || 1);

      if (document.hidden) {
        pendingViewSync = { s: state.s, v: state.v };
      } else {
        pendingViewSync = null;
        hooks.onSyncView(state.s, state.v);
        hooks.onMarkPlaying();
      }
      hooks.onUIUpdate();
      reportProgress(0, pre.playDur);

      // Immediately pre-schedule the NEXT verse after this one!
      tryScheduleNext(myPlayId);
      prefetchAhead(state.s, state.v, state.bas, myPlayId);
    }

    function onCurrentVerseEnded(myPlayId) {
      if (myPlayId !== playId || !state.s) return;

      // Fast path: Verse N+1 was ALREADY pre-scheduled on the native AudioContext clock!
      if (scheduledNext && scheduledNext.forPlayId === myPlayId) {
        const pre = scheduledNext;
        scheduledNext = null;
        promotePreScheduled(pre, state.s, state.v, state.bas);
        return;
      }

      // Standard advance (when next verse wasn't pre-decoded yet or gap/queue ended)
      const prevS = state.s;
      const prevV = state.v;
      const prevBas = state.bas;
      if (prevS && !prevBas) hooks.onVerseListened(prevS, prevV);

      if (state.queue) {
        if (state.queue.length) {
          const [qs, qv, rep] = state.queue.shift();
          playVerse(qs, qv, { keep: true, rep, autoAdvance: true });
        } else {
          const done = state.onDone;
          stop();
          if (done) done();
        }
        return;
      }

      const nx = hooks.getNextPlay(prevS, prevV, prevBas);
      if (!nx) {
        stop();
        hooks.onComplete();
        return;
      }

      playVerse(nx.s, nx.v, { keep: true, bas: !!nx.bas, autoAdvance: true });
      if (document.hidden) {
        pendingViewSync = { s: nx.s, v: nx.v };
      } else {
        pendingViewSync = null;
        hooks.onSyncView(nx.s, nx.v);
      }
    }

    /* ---- Fallback Single HTML5 <audio> (Clean Reset Sequence — Zero Echo) ---- */

    function ensureFallbackEl() {
      if (fallbackEl) return fallbackEl;
      const el = document.createElement("audio");
      el.id = "mushaf-fallback";
      el.preload = "auto";
      el.setAttribute("playsinline", "");
      el.setAttribute("webkit-playsinline", "");
      el.style.display = "none";
      if (document.body) document.body.appendChild(el);

      el.addEventListener("playing", () => {
        if (!usingFallback || !state.s) return;
        setBuffering(false);
        updateMediaSession(state.s, state.v, el.duration || 0, el.currentTime || 0);
        updateMediaSessionState();
        hooks.onUIUpdate();
      });
      el.addEventListener("waiting", () => {
        if (usingFallback && state.s && !userPaused) setBuffering(true);
      });
      el.addEventListener("ended", () => {
        if (!usingFallback || !state.s) return;
        onCurrentVerseEnded(playId);
      });
      el.addEventListener("error", () => {
        if (!usingFallback || !state.s || !el.getAttribute("src")) return;
        const url = el.dataset.url;
        if (url && el.src && el.src.indexOf("/audio/") > -1) {
          el.pause();
          el.currentTime = 0;
          el.src = url;
          el.load();
          el.play().catch(() => {});
          return;
        }
        hooks.onError("تعذّر تشغيل تلاوة " + reciter.name + ". جرّب قارئًا آخر أو تحقّق من الاتصال.");
        stop();
      });

      fallbackEl = el;
      return el;
    }

    function playViaFallback(url, myPlayId) {
      if (myPlayId !== playId || !state.s) return;
      stopActiveWebAudio();
      // Pause silent anchor on iOS so the fallback <audio> element isn't paused by iOS
      pauseAnchor();
      usingFallback = true;
      const el = ensureFallbackEl();
      state.a = el;
      setBuffering(true);

      // Strict clean reset prevents WebKit/Blink MP3 buffer echo
      el.pause();
      try { el.currentTime = 0; } catch (_) {}
      el.dataset.url = url;
      el.src = store.getFallbackNetworkUrl(url);
      el.load();
      el.play().catch(() => {
        if (myPlayId !== playId || !state.s) return;
        userPaused = true;
        setBuffering(false);
        updateMediaSessionState();
        hooks.onUIUpdate();
      });
      startProgressLoop();
    }

    /* ---- Core Public Controls ---- */

    function playVerse(s, v, opt) {
      opt = opt || {};
      clearTimeout(retryTimer);

      const myPlayId = ++playId;
      retryCount = 0;
      userPaused = false;
      pausedOffset = 0;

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
      reportProgress(0, 1);

      // Unlock AudioContext + looping silent anchor synchronously inside user gesture
      const ctx = ensureAudioContext();
      if (ctx) {
        startAnchor();
      }

      stopFallbackEl();
      stopActiveWebAudio();

      if (!bas) hooks.onSaveListenPos(s, v, reciter.id);
      updateMediaSession(s, v, 0, 0);
      updateMediaSessionState();
      if (state.onStep) state.onStep(s, v, opt.rep || 1);
      if (!document.hidden) hooks.onMarkPlaying();
      hooks.onUIUpdate();

      // Fast synchronous path if already decoded in RAM!
      const cached = store.peekDecoded(url);
      if (cached && ctx) {
        activateDecodedVerse(cached, url, 0, myPlayId);
        return;
      }

      // Async fetch + decode path
      setBuffering(true);
      if (!ctx) {
        playViaFallback(url, myPlayId);
        return;
      }

      const attemptDecodeAndPlay = async () => {
        const entry = await store.getDecoded(url);
        if (myPlayId !== playId || !state.s || userPaused) return;

        if (entry) {
          // If auto-advancing with a configured gap > 0, honor the gap cleanly
          const gapSec = opt.autoAdvance ? (hooks.getGapSec() || 0) : 0;
          if (gapSec > 0) {
            retryTimer = setTimeout(() => {
              if (myPlayId === playId && state.s && !userPaused) {
                activateDecodedVerse(entry, url, 0, myPlayId);
              }
            }, gapSec * 1000);
          } else {
            activateDecodedVerse(entry, url, 0, myPlayId);
          }
          return;
        }

        // Retry fetch/decode once or fall back to direct HTML5 streaming
        if (retryCount < CONFIG.MAX_PLAY_RETRIES) {
          retryCount++;
          store.invalidate(url);
          const delay = retryCount === 1 ? 450 : 1200;
          retryTimer = setTimeout(() => {
            if (myPlayId === playId && state.s && !userPaused) {
              attemptDecodeAndPlay();
            }
          }, delay);
          return;
        }

        // Final fallback: stream directly via clean HTML5 <audio>
        playViaFallback(url, myPlayId);
      };

      attemptDecodeAndPlay();
    }

    function playFrom(s, v) {
      return playVerse(s, v, { bas: v === 1 });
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
      if (!state.s || userPaused) return;
      userPaused = true;
      setBuffering(false);
      clearTimeout(retryTimer);

      if (usingFallback && fallbackEl) {
        try { fallbackEl.pause(); } catch (_) {}
      } else {
        if (activeEntry && audioCtx) {
          pausedOffset = Math.max(0, Math.min(activeEntry.playDur - 0.05, audioCtx.currentTime - activeEntry.startTime));
        }
        stopActiveWebAudio();
        pauseAnchor();
      }
      updateMediaSessionState();
      hooks.onUIUpdate();
    }

    function resumeInternal() {
      if (!state.s || !userPaused) return;
      userPaused = false;

      if (usingFallback && fallbackEl) {
        fallbackEl.play().catch(() => {});
        updateMediaSessionState();
        hooks.onUIUpdate();
        return;
      }

      const url = state.bas ? audioUrl(1, 1) : audioUrl(state.s, state.v);
      const myPlayId = ++playId;
      ensureAudioContext();
      startAnchor();

      const cached = store.peekDecoded(url);
      if (cached) {
        activateDecodedVerse(cached, url, pausedOffset, myPlayId);
      } else {
        playVerse(state.s, state.v, { keep: !!state.queue, bas: state.bas });
      }
    }

    function togglePause() {
      if (!state.s) return;
      if (userPaused) resumeInternal();
      else pauseInternal();
    }

    function stop() {
      stopTimers();
      playId++;
      retryCount = 0;
      userPaused = false;
      pausedOffset = 0;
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
      stopActiveWebAudio();
      stopFallbackEl();
      pauseAnchor();
      updateMediaSessionState();
      hooks.onClearUI();
    }

    function setReciter(nextReciter) {
      reciter = nextReciter;
      store.clearAll();
      if (state.s) {
        playVerse(state.s, state.v, { keep: !!state.queue, bas: state.bas });
      }
    }

    /* ---- MediaSession (iOS Lock Screen / Dynamic Island & Android Notification) ---- */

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

    function bindMediaHandlers() {
      if (!("mediaSession" in navigator)) return;
      const ms = navigator.mediaSession;
      const on = (k, fn) => { try { ms.setActionHandler(k, fn); } catch (_) {} };
      on("play", () => { if (isPaused()) resumeInternal(); });
      on("pause", () => { if (!isPaused()) pauseInternal(); });
      on("nexttrack", msNext);
      on("previoustrack", msPrev);
      // Clear ±10s seek handlers so iOS shows clean Previous/Next verse buttons
      on("seekbackward", null);
      on("seekforward", null);
      on("stop", stop);
    }

    function updateMediaSession(s, v, duration, position) {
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
      } catch (_) {}
      // Always re-bind handlers on every verse start so iOS never drops Next/Prev controls
      bindMediaHandlers();
      try {
        if (navigator.mediaSession.setPositionState && isFinite(duration) && duration > 0) {
          navigator.mediaSession.setPositionState({
            duration,
            playbackRate: 1,
            position: Math.min(duration, Math.max(0, position || 0))
          });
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

    /* ---- Visibility / Wake Synchronization ---- */

    document.addEventListener("visibilitychange", () => {
      if (document.hidden) return;
      if (state.s) {
        if (!userPaused && !usingFallback) {
          ensureAudioContext();
          startAnchor();
        }
        if (pendingViewSync) {
          const target = pendingViewSync;
          pendingViewSync = null;
          hooks.onSyncView(target.s, target.v);
        }
        hooks.onMarkPlaying();
        if (activeEntry && audioCtx && !userPaused) {
          const elapsed = Math.max(0, audioCtx.currentTime - activeEntry.startTime);
          reportProgress(Math.min(activeEntry.playDur, elapsed), activeEntry.playDur);
        }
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
