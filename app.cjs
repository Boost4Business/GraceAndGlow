// Startbestand voor hosting met Phusion Passenger (bijv. "Setup Node.js App" in DirectAdmin bij mijn.host).
// Passenger laadt een CommonJS-bestand; dit laadt de eigenlijke app (ES-module).
//
// Zelf bijwerken (zet uit met ZELF_BIJWERKEN=false):
// - Bij het starten: als package-lock.json anders is dan bij de laatste installatie, eerst `npm install`.
// - Tijdens het draaien: elke 30 seconden kijken of de app-bestanden zijn vernieuwd (bijv. door een
//   deploy vanuit GitHub). Zodra ze twee keer achter elkaar hetzelfde zijn: zo nodig `npm install`,
//   daarna netjes stoppen. Passenger start bij het volgende verzoek de nieuwe versie.
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');

const ROOT = __dirname;
const MERK = path.join(ROOT, '.b4b-lock-hash');
const SLOT = path.join(ROOT, '.b4b-update.lock');
const BEWAAKT = ['package.json', 'package-lock.json', 'app.cjs', 'src', 'public'];
const AAN = process.env.ZELF_BIJWERKEN !== 'false';

const log = (...a) => console.log('[zelf bijwerken]', ...a);

function lockHash() {
  try { return crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, 'package-lock.json'))).digest('hex'); }
  catch { return ''; }
}
const pakkettenNodig = () => { try { return fs.readFileSync(MERK, 'utf8').trim() !== lockHash(); } catch { return true; } };

/** Handtekening van de app-bestanden: aantal bestanden + laatste wijzigingstijd. */
function handtekening() {
  let n = 0, max = 0;
  const loop = (p) => {
    let st; try { st = fs.statSync(p); } catch { return; }
    if (st.isDirectory()) { for (const f of fs.readdirSync(p)) loop(path.join(p, f)); return; }
    n++; if (st.mtimeMs > max) max = st.mtimeMs;
  };
  for (const b of BEWAAKT) loop(path.join(ROOT, b));
  return `${n}:${Math.round(max)}`;
}

/** npm van de CloudLinux-omgeving (~/nodevenv/<app>/<versie>/bin/npm), anders naast node, anders uit PATH. */
function npmCommando() {
  const major = process.versions.node.split('.')[0];
  const kandidaten = [
    path.join(os.homedir(), 'nodevenv', path.basename(ROOT), major, 'bin', 'npm'),
    path.join(path.dirname(process.execPath), 'npm'),
  ];
  return kandidaten.find((k) => fs.existsSync(k)) || 'npm';
}
const NPM_ARGS = ['install', '--omit=dev', '--no-audit', '--no-fund'];

function pakSlot() {
  try {
    const st = fs.statSync(SLOT);
    if (Date.now() - st.mtimeMs > 10 * 60 * 1000) fs.rmSync(SLOT, { force: true }); // oud slot
  } catch { /* geen slot */ }
  try { fs.closeSync(fs.openSync(SLOT, 'wx')); return true; } catch { return false; }
}
const laatSlotLos = () => fs.rmSync(SLOT, { force: true });

function installeerNuSync() {
  if (!pakSlot()) return;
  try {
    log('nieuwe pakketten installeren...');
    const r = spawnSync(npmCommando(), NPM_ARGS, { cwd: ROOT, stdio: 'inherit', timeout: 5 * 60 * 1000 });
    if (r.status === 0) { fs.writeFileSync(MERK, lockHash()); log('pakketten geïnstalleerd'); }
    else log('npm install mislukt', r.status, r.error?.message || '');
  } finally { laatSlotLos(); }
}

function installeerAsync() {
  return new Promise((klaar) => {
    if (!pakSlot()) return klaar(false);
    log('nieuwe pakketten installeren...');
    const p = spawn(npmCommando(), NPM_ARGS, { cwd: ROOT, stdio: 'inherit' });
    p.on('error', (e) => { log('npm install mislukt', e.message); laatSlotLos(); klaar(false); });
    p.on('exit', (code) => {
      if (code === 0) { fs.writeFileSync(MERK, lockHash()); log('pakketten geïnstalleerd'); }
      else log('npm install mislukt', code);
      laatSlotLos(); klaar(code === 0);
    });
  });
}

if (AAN && pakkettenNodig()) installeerNuSync();

import('./src/server.js').then(() => {
  if (!AAN) return;
  const start = handtekening();
  let vorige = start, bezig = false;
  const t = setInterval(async () => {
    if (bezig) return;
    const nu = handtekening();
    const stabiel = nu === vorige;
    vorige = nu;
    if (nu === start || !stabiel) return;
    bezig = true;
    clearInterval(t);
    log('nieuwe versie gevonden');
    if (pakkettenNodig()) await installeerAsync();
    log('herstarten met de nieuwe versie');
    process.kill(process.pid, 'SIGTERM');
    setTimeout(() => process.exit(0), 10000).unref();
  }, Number(process.env.ZELF_BIJWERKEN_INTERVAL_MS || 30000));
  t.unref();
}).catch((e) => { console.error(e); process.exit(1); });
