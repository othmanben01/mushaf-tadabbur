#!/usr/bin/env node
"use strict";

/**
 * Copies the static web app assets into ./www for Capacitor (iOS & Android),
 * leaving the repository root untouched for Vercel web deployment.
 */

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const OUT = path.join(ROOT, "www");

const FILES = [
  "index.html",
  "audio-engine.js",
  "manifest.webmanifest",
  "quran.json",
  "m1all.json",
  "sw.js",
  "apple-touch-icon.png",
  "icon-192.png",
  "icon-512.png"
];

const DIRS = ["fonts", "m1", "qf", "s", "tk", "tm", "ts"];

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

for (const file of FILES) {
  const src = path.join(ROOT, file);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, path.join(OUT, file));
  }
}

for (const dir of DIRS) {
  const src = path.join(ROOT, dir);
  if (fs.existsSync(src)) {
    fs.cpSync(src, path.join(OUT, dir), { recursive: true });
  }
}

console.log("Prepared Capacitor web bundle in ./www");
