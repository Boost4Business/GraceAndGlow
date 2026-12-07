import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS instellingen (
  sleutel TEXT PRIMARY KEY,
  waarde  TEXT
);
CREATE TABLE IF NOT EXISTS klanten (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  voornaam TEXT NOT NULL,
  achternaam TEXT NOT NULL DEFAULT '',
  straat TEXT DEFAULT '', huisnummer TEXT DEFAULT '', postcode TEXT DEFAULT '', plaats TEXT DEFAULT '',
  email TEXT DEFAULT '', telefoon TEXT DEFAULT '', geboortedatum TEXT, opmerking TEXT DEFAULT '',
  toestemming INTEGER NOT NULL DEFAULT 0,
  gearchiveerd INTEGER NOT NULL DEFAULT 0,
  aangemaakt TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS diensten (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  naam TEXT NOT NULL,
  onderdeel TEXT NOT NULL,
  duur REAL NOT NULL DEFAULT 1,
  actief INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS prijzen (
  dienst_id INTEGER NOT NULL REFERENCES diensten(id) ON DELETE CASCADE,
  van TEXT NOT NULL,
  prijs REAL NOT NULL,
  PRIMARY KEY (dienst_id, van)
);
CREATE TABLE IF NOT EXISTS facturen (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nummer TEXT UNIQUE,
  datum TEXT NOT NULL,
  klant_id INTEGER NOT NULL REFERENCES klanten(id),
  onderdeel TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'concept',
  verzonden_op TEXT,
  betaald_op TEXT,
  betaalwijze TEXT,
  aangemaakt TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS behandelingen (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  datum TEXT NOT NULL,
  klant_id INTEGER NOT NULL REFERENCES klanten(id),
  dienst_id INTEGER REFERENCES diensten(id),
  omschrijving TEXT NOT NULL,
  onderdeel TEXT NOT NULL,
  duur REAL NOT NULL DEFAULT 0,
  prijs REAL NOT NULL,
  btw_tarief REAL NOT NULL DEFAULT 0,
  btw REAL NOT NULL DEFAULT 0,
  factuur_id INTEGER REFERENCES facturen(id) ON DELETE SET NULL,
  aangemaakt TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS uitgaven (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  datum TEXT NOT NULL,
  leverancier TEXT NOT NULL DEFAULT '',
  onderdeel TEXT NOT NULL,
  categorie TEXT NOT NULL,
  omschrijving TEXT DEFAULT '',
  bedrag REAL NOT NULL,
  btw_tarief REAL NOT NULL DEFAULT 0,
  btw REAL NOT NULL DEFAULT 0,
  betaalwijze TEXT,
  bon_bestand TEXT,
  bon_naam TEXT,
  aangemaakt TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sessies (
  token TEXT PRIMARY KEY,
  verloopt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS gebruikers (
  id INTEGER PRIMARY KEY,
  gebruikersnaam TEXT NOT NULL UNIQUE COLLATE NOCASE,
  naam TEXT NOT NULL,
  rol TEXT NOT NULL DEFAULT 'gebruiker' CHECK (rol IN ('beheerder', 'gebruiker')),
  wachtwoord TEXT NOT NULL,
  moet_wijzigen INTEGER NOT NULL DEFAULT 0,
  actief INTEGER NOT NULL DEFAULT 1,
  aangemaakt TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS afspraken (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  klant_id INTEGER NOT NULL REFERENCES klanten(id),
  datum TEXT NOT NULL,
  begin TEXT NOT NULL,
  eind TEXT NOT NULL,
  diensten TEXT NOT NULL DEFAULT '[]',
  opmerking TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'gepland' CHECK (status IN ('gepland', 'afgerond', 'geannuleerd')),
  bevestigd_op TEXT,
  geannuleerd_op TEXT,
  volgnummer INTEGER NOT NULL DEFAULT 0,
  aangemaakt TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_afs_datum ON afspraken(datum);
CREATE INDEX IF NOT EXISTS idx_beh_datum ON behandelingen(datum);
CREATE INDEX IF NOT EXISTS idx_beh_klant ON behandelingen(klant_id);
CREATE INDEX IF NOT EXISTS idx_uit_datum ON uitgaven(datum);
`;

// Uitgangspunten uit het spreadsheet "Grace and Glow 2026 v4" (tabblad Instellingen)
export const STANDAARD_INSTELLINGEN = {
  naam_nagelstyling: 'Mooi Gedaan Nagelstyling',
  naam_kleuradvies: 'de kleurencoach',
  naam_coaching: 'de kleurencoach',
  ondertitel_kleuradvies: 'praktijk voor kleuradviezen en coaching',
  ondertitel_coaching: 'praktijk voor kleuradviezen en coaching',
  ondertitel_nagelstyling: '',
  eigenaar: 'Almiralda Bijker',
  adres: 'Hoornblad 12',
  postcode_plaats: '',
  email: '',
  telefoon: '',
  iban: '',
  kvk: '65380789',
  btw_nummer: '',
  btw_regeling: 'KOR',
  btw_tarief: '0.21',
  reserve_pct: '0.30',
  betaaltermijn_dagen: '14',
  smtp_provider: '',
  smtp_host: '',
  smtp_port: '587',
  smtp_secure: 'false',
  smtp_user: '',
  smtp_pass: '',
  smtp_from: '',
  smtp_bcc: 'true',
};

// Assortiment uit het spreadsheet (tabblad Assortiment). Duur is een aanname.
const STANDAARD_DIENSTEN = [
  ['BiaB Naturel', 'Nagelstyling', 2, 42.5],
  ['BiaB met kleur', 'Nagelstyling', 2, 47.5],
  ['Biab zonder kleur en nagelbehandeling', 'Nagelstyling', 1.5, 45],
  ['Verwijderen oud product', 'Nagelstyling', 1, 50],
  ['Nailart 2 nagels', 'Nagelstyling', 0.25, 2],
  ['Nailart 4 nagels', 'Nagelstyling', 0.25, 4],
  ['Nailart 6 nagels', 'Nagelstyling', 0.5, 6],
  ['Nailart 8 nagels', 'Nagelstyling', 0.5, 8],
  ['Nailart 10 nagels', 'Nagelstyling', 0.5, 10],
];

export function openDatabase(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, 'grace-and-glow.db'));
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  // Migratie: sessies horen voortaan bij een gebruiker
  if (!db.prepare('PRAGMA table_info(sessies)').all().some((c) => c.name === 'gebruiker_id')) {
    db.exec('DELETE FROM sessies; ALTER TABLE sessies ADD COLUMN gebruiker_id INTEGER REFERENCES gebruikers(id) ON DELETE CASCADE');
  }

  const ins = db.prepare('INSERT OR IGNORE INTO instellingen (sleutel, waarde) VALUES (?, ?)');
  for (const [k, v] of Object.entries(STANDAARD_INSTELLINGEN)) ins.run(k, v);

  const aantal = db.prepare('SELECT COUNT(*) AS n FROM diensten').get().n;
  if (aantal === 0) {
    const d = db.prepare('INSERT INTO diensten (naam, onderdeel, duur) VALUES (?, ?, ?)');
    const p = db.prepare('INSERT INTO prijzen (dienst_id, van, prijs) VALUES (?, ?, ?)');
    for (const [naam, ond, duur, prijs] of STANDAARD_DIENSTEN) {
      const r = d.run(naam, ond, duur);
      p.run(r.lastInsertRowid, '2026-01-01', prijs);
    }
  }
  return db;
}

export function leesInstellingen(db) {
  const rows = db.prepare('SELECT sleutel, waarde FROM instellingen').all();
  return Object.fromEntries(rows.map((r) => [r.sleutel, r.waarde]));
}

/** Voert fn uit binnen een transactie. */
export function transactie(db, fn) {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
