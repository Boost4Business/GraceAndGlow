import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../src/db.js';

test('bestaande installatie van vóór v1.17 houdt onderdelen, handelsnamen en logo', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gg-mig-'));
  const oud = new DatabaseSync(path.join(dir, 'grace-and-glow.db'));
  oud.exec("CREATE TABLE instellingen (sleutel TEXT PRIMARY KEY, waarde TEXT); INSERT INTO instellingen VALUES ('naam_nagelstyling','Mooi Gedaan Nagelstyling'),('naam_kleuradvies','de kleurencoach'),('ondertitel_kleuradvies','praktijk voor kleuradviezen'),('naam_coaching','Mooi Gedaan Nagelstyling'),('eigenaar','Almiralda')");
  oud.close();
  const db = openDatabase(dir);
  const o = db.prepare('SELECT naam, handelsnaam, ondertitel, logo FROM onderdelen ORDER BY volgorde').all();
  assert.deepEqual(o.map((x) => [x.naam, x.handelsnaam]), [['Nagelstyling', 'Mooi Gedaan Nagelstyling'], ['Kleuradvies', 'de kleurencoach'], ['Coaching', 'Mooi Gedaan Nagelstyling']]);
  assert.equal(o[1].ondertitel, 'praktijk voor kleuradviezen');
  assert.ok(fs.existsSync(path.join(dir, 'logos', o[0].logo)));
  assert.equal(db.prepare("SELECT waarde FROM instellingen WHERE sleutel = 'eigenaar'").get().waarde, 'Almiralda');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM diensten').get().n, 0, 'geen voorbeelddiensten in een bestaande installatie');
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('nieuwe installatie begint leeg met één onderdeel', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gg-nieuw-'));
  const db = openDatabase(dir);
  assert.deepEqual(db.prepare('SELECT naam FROM onderdelen').all().map((x) => x.naam), ['Praktijk']);
  assert.equal(db.prepare("SELECT waarde FROM instellingen WHERE sleutel = 'eigenaar'").get().waarde, '');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM diensten').get().n, 0);
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
