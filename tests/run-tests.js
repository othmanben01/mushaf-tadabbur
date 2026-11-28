#!/usr/bin/env node
"use strict";

/**
 * Automated verification suite for مصحف التدبر (zero external dependencies).
 * Run with: npm test
 */

const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("assert");

const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log("  ✓", name);
  } catch (err) {
    console.error("  ✗", name);
    console.error("   ", err && err.stack ? err.stack : err);
    process.exitCode = 1;
  }
}

async function run() {
  console.log("\nمصحف التدبر — Running test suite\n");

  await test("JSON config files are valid (manifest, vercel, package)", () => {
    const manifest = JSON.parse(read("manifest.webmanifest"));
    assert.strictEqual(manifest.display, "standalone");
    assert.strictEqual(manifest.dir, "rtl");
    assert.ok(manifest.start_url, "manifest.start_url required");
    assert.ok(manifest.scope, "manifest.scope required");
    assert.ok(manifest.id, "manifest.id required");

    const vercel = JSON.parse(read("vercel.json"));
    assert.ok(Array.isArray(vercel.rewrites) && vercel.rewrites.length > 0);
    assert.ok(vercel.headers.some((h) => h.source === "/styles.css"));
    assert.ok(vercel.headers.some((h) => h.source === "/audio-engine.js"));

    JSON.parse(read("package.json"));
  });

  await test("JS syntax is valid across audio-engine.js, sw.js, and inline index.html", () => {
    new vm.Script(read("audio-engine.js"), { filename: "audio-engine.js" });
    new vm.Script(read("sw.js"), { filename: "sw.js" });
    const html = read("index.html");
    const scripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)]
      .map((m) => m[1])
      .filter((s) => s.trim());
    assert.ok(scripts.length >= 1, "Expected inline script in index.html");
    scripts.forEach((code, i) => new vm.Script(code, { filename: `index.html#script-${i}` }));
  });

  await test("External stylesheet styles.css exists, is linked, and cached in sw.js", () => {
    const css = read("styles.css");
    assert.ok(css.length > 10000, "styles.css should contain extracted styles");
    assert.ok(css.includes(".tabbar"), "styles.css should style .tabbar");
    const html = read("index.html");
    assert.ok(html.includes('<link rel="stylesheet" href="styles.css">'));
    const sw = read("sw.js");
    assert.ok(sw.includes("styles.css"), "sw.js must cache styles.css");
    assert.ok(sw.includes("audio-engine.js"), "sw.js must cache audio-engine.js");
  });

  await test("DOM structure: compact mini-player (no #plGap), bottom #tabbar, offline #dlAll", () => {
    const html = read("index.html");
    assert.strictEqual(html.includes('id="plGap"'), false, "#plGap should stay removed from mini-player");
    assert.ok(html.includes('id="plPrev"'));
    assert.ok(html.includes('id="plToggle"'));
    assert.ok(html.includes('id="plNext"'));
    assert.ok(html.includes('id="plLoop"'));
    assert.ok(html.includes('id="plProg"'));
    assert.ok(html.includes('id="tabbar"'));
    assert.ok(html.includes('id="tbMushaf"'));
    assert.ok(html.includes('id="dlAll"'));
  });

  await test("Audio Engine v8: gapless Web Audio, 0.000s start, zero echo, lock-screen continuity", async () => {
    const sources = [];
    const audioEls = [];
    let ctxTime = 1.0;

    class MockGain {
      constructor() {
        this.gain = { setValueAtTime() {}, linearRampToValueAtTime() {} };
      }
      connect() {}
      disconnect() {}
    }
    class MockSource {
      constructor() {
        this.buffer = null;
        this.started = null;
        this.stopped = false;
        this.onended = null;
        sources.push(this);
      }
      connect() {}
      disconnect() {}
      start(when, offset, duration) { this.started = { when, offset, duration }; }
      stop() { this.stopped = true; }
    }
    class MockAudioContext {
      constructor() { this.state = "running"; }
      get currentTime() { return ctxTime; }
      resume() { this.state = "running"; return Promise.resolve(); }
      createBufferSource() { return new MockSource(); }
      createGain() { return new MockGain(); }
      decodeAudioData(ab, ok) {
        const sr = 8000, total = Math.round(sr * 3.8), voiceEnd = Math.round(sr * 3.0);
        const ch = new Float32Array(total);
        for (let i = 0; i < voiceEnd; i++) ch[i] = Math.sin(i * 0.2) * 0.4;
        for (let i = voiceEnd; i < total; i++) ch[i] = 0.0001;
        ok({ sampleRate: sr, duration: 3.8, getChannelData: () => ch });
      }
    }

    const makeEl = () => {
      const listeners = {};
      const el = {
        id: "", loop: false, preload: "", volume: 1, src: "", style: {}, dataset: {},
        paused: true, currentTime: 0, duration: 10, parentNode: null,
        setAttribute() {}, getAttribute(k) { return k === "src" ? this.src : ""; }, removeAttribute() { this.src = ""; },
        addEventListener(ev, fn) { (listeners[ev] ||= []).push(fn); },
        play() { this.paused = false; (listeners.play || []).forEach((f) => f()); return Promise.resolve(); },
        pause() { this.paused = true; (listeners.pause || []).forEach((f) => f()); },
        load() {}
      };
      audioEls.push(el);
      return el;
    };

    const mockDoc = {
      hidden: false,
      body: { appendChild(el) { el.parentNode = this; } },
      createElement() { return makeEl(); },
      addEventListener() {}
    };
    const handlers = {};
    const nav = {
      onLine: true,
      audioSession: { type: "ambient" },
      mediaSession: {
        metadata: null,
        playbackState: "none",
        setActionHandler(k, fn) { handlers[k] = fn; },
        setPositionState() {}
      }
    };

    const sandbox = {
      window: {},
      document: mockDoc,
      location: { hostname: "mushaf-tadabbur.vercel.app", href: "https://mushaf-tadabbur.vercel.app/" },
      navigator: nav,
      AudioContext: MockAudioContext,
      MediaMetadata: function (m) { Object.assign(this, m); },
      URL: Object.assign(function (u, b) { return new URL(u, b); }, {
        createObjectURL: () => "blob:anchor-10s",
        revokeObjectURL: () => {}
      }),
      Blob, ArrayBuffer, DataView, Float32Array, Map, Set, Promise, Math, Date, Number, String, Object,
      setTimeout, clearTimeout, setInterval, clearInterval,
      fetch: async () => ({
        ok: true, status: 200,
        headers: { get: () => "audio/mpeg" },
        arrayBuffer: async () => new ArrayBuffer(512)
      }),
      console
    };
    sandbox.window = sandbox;
    vm.runInNewContext(read("audio-engine.js"), sandbox);

    assert.strictEqual(sandbox.MushafAudio.RECITERS.length, 20, "Should expose all 20 reciters");

    const engine = sandbox.MushafAudio.createAudioEngine({
      standalone: true,
      getReciter: () => sandbox.MushafAudio.RECITERS[0],
      getGapSec: () => 0,
      getNextPlay: (s, v, bas) => (bas ? { s, v: 1 } : (v < 5 ? { s, v: v + 1 } : null)),
      getSurahName: () => "البقرة",
      getSurahVerseCount: () => 286,
      onVerseListened: () => {},
      onSaveListenPos: () => {},
      onSyncView: () => {},
      onMarkPlaying: () => {},
      onUIUpdate: () => {},
      onClearUI: () => {},
      onProgress: () => {},
      onBuffering: () => {},
      onComplete: () => {},
      onError: (m) => { throw new Error("Unexpected audio error: " + m); }
    });

    engine.playFrom(2, 1);
    assert.strictEqual(nav.audioSession.type, "playback");
    assert.strictEqual(audioEls.length, 1);
    assert.strictEqual(audioEls[0].loop, true);
    assert.strictEqual(audioEls[0].paused, false);
    assert.strictEqual(handlers.seekbackward, null);
    assert.strictEqual(handlers.seekforward, null);

    await new Promise((r) => setTimeout(r, 60));
    assert.ok(sources.length >= 2);
    assert.strictEqual(sources[0].started.offset, 0);
    assert.strictEqual(sources[1].started.offset, 0);
    assert.ok(Math.abs(sources[1].started.when - (sources[0].started.when + sources[0].started.duration)) < 0.001);

    // Screen locked transition
    mockDoc.hidden = true;
    ctxTime = sources[1].started.when + 0.01;
    sources[0].onended();
    assert.strictEqual(engine.state.bas, false);
    assert.strictEqual(engine.state.v, 1);
    assert.strictEqual(audioEls[0].paused, false);

    // Pause / resume preserves offset
    ctxTime += 1.2;
    const beforeResume = sources.length;
    engine.togglePause();
    assert.strictEqual(engine.isPaused(), true);
    assert.strictEqual(audioEls[0].paused, true);
    engine.togglePause();
    assert.strictEqual(engine.isPaused(), false);
    assert.strictEqual(audioEls[0].paused, false);
    assert.ok(sources[beforeResume].started.offset > 1.0 && sources[beforeResume].started.offset < 1.4);

    engine.stop();
    assert.strictEqual(engine.state.s, 0);
    assert.strictEqual(audioEls[0].paused, true);
  });

  await test("Quran data integrity: 114 surahs, 6236 verses, 604 pages", () => {
    const html = read("index.html");
    const metaMatch = html.match(/const META=(\[\[[\s\S]*?\]\]);/);
    const pgMatch = html.match(/const PG=(\[[\s\S]*?\]);/);
    assert.ok(metaMatch && pgMatch, "META and PG tables must exist");
    const META = JSON.parse(metaMatch[1]);
    const PG = JSON.parse(pgMatch[1]);
    assert.strictEqual(META.length, 114, "Must have 114 surahs");
    const totalVerses = META.reduce((acc, m) => acc + m[4], 0);
    assert.strictEqual(totalVerses, 6236, "Must have 6236 total verses");
    assert.strictEqual(PG.length, 605, "PG array must cover 604 pages (1-indexed)");
  });

  if (process.exitCode) {
    console.error("\nSome tests failed.");
  } else {
    console.log(`\nAll ${passed} tests passed!\n`);
  }
}

run();
