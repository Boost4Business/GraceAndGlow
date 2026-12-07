import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../src/db.js';
import { dagelijkseBackup } from '../src/backup.js';

test('dagelijkse back-up: één per dag, bonnen mee, oude opgeruimd behalve eerste van de maand', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gg-bk-'));
  const bk = path.join(dir, 'backups');
  try {
    const db = openDatabase(dir);
    fs.mkdirSync(path.join(dir, 'bonnen'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'bonnen', 'a.jpg'), 'x');
    db.prepare("INSERT INTO klanten (voornaam) VALUES ('Test')").run();

    const f = dagelijkseBackup(db, dir, bk, new Date(2026, 0, 1));
    assert.ok(f.endsWith('grace-and-glow-2026-01-01.db'));
    assert.equal(dagelijkseBackup(db, dir, bk, new Date(2026, 0, 1, 18)), null);
    assert.ok(fs.existsSync(path.join(bk, 'bonnen', 'a.jpg')));
    const kopie = new DatabaseSync(f);
    assert.equal(kopie.prepare('SELECT COUNT(*) AS n FROM klanten').get().n, 1);
    kopie.close();

    for (let d = 2; d <= 31; d++) dagelijkseBackup(db, dir, bk, new Date(2026, 0, d));
    dagelijkseBackup(db, dir, bk, new Date(2026, 2, 10));
    const over = fs.readdirSync(bk).filter((x) => x.endsWith('.db')).sort();
    assert.deepEqual(over, ['grace-and-glow-2026-01-01.db', 'grace-and-glow-2026-03-10.db']);
    db.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
