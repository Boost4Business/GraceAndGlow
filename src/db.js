import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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
  opmerking TEXT NOT NULL DEFAULT '',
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
CREATE TABLE IF NOT EXISTS onderdelen (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  naam TEXT NOT NULL UNIQUE COLLATE NOCASE,
  handelsnaam TEXT NOT NULL DEFAULT '',
  ondertitel TEXT NOT NULL DEFAULT '',
  kleur TEXT NOT NULL DEFAULT '#8c1d4f',
  logo TEXT,
  logo_wit TEXT,
  volgorde INTEGER NOT NULL DEFAULT 0,
  actief INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS opbrengsten (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  datum TEXT NOT NULL,
  omschrijving TEXT NOT NULL DEFAULT '',
  onderdeel TEXT NOT NULL,
  bedrag REAL NOT NULL,
  btw_tarief REAL NOT NULL DEFAULT 0,
  btw REAL NOT NULL DEFAULT 0,
  aangemaakt TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS banktransacties (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  rekening TEXT NOT NULL DEFAULT '',
  datum TEXT NOT NULL,
  bedrag REAL NOT NULL,
  tegenpartij TEXT NOT NULL DEFAULT '',
  tegenrekening TEXT NOT NULL DEFAULT '',
  omschrijving TEXT NOT NULL DEFAULT '',
  referentie TEXT NOT NULL DEFAULT '',
  sleutel TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'gekoppeld', 'geboekt', 'genegeerd')),
  factuur_id INTEGER REFERENCES facturen(id) ON DELETE SET NULL,
  uitgave_id INTEGER REFERENCES uitgaven(id) ON DELETE SET NULL,
  opbrengst_id INTEGER REFERENCES opbrengsten(id) ON DELETE SET NULL,
  behandeling_ids TEXT,
  ingelezen TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_bank_datum ON banktransacties(datum);
CREATE INDEX IF NOT EXISTS idx_afs_datum ON afspraken(datum);
CREATE INDEX IF NOT EXISTS idx_beh_datum ON behandelingen(datum);
CREATE INDEX IF NOT EXISTS idx_beh_klant ON behandelingen(klant_id);
CREATE INDEX IF NOT EXISTS idx_uit_datum ON uitgaven(datum);
`;

// Algemene uitgangspunten; wat per klant verschilt staat in Instellingen (of in een profiel voor een nieuwe installatie).
export const STANDAARD_INSTELLINGEN = {
  eigenaar: '',
  adres: '',
  postcode_plaats: '',
  email: '',
  telefoon: '',
  iban: '',
  iban_naam: '',
  betaal_qr: 'true',
  kvk: '',
  btw_nummer: '',
  btw_regeling: 'KOR',
  btw_tarief: '0.21',
  btw_stelsel: 'factuur',
  aangifte_periode: 'kwartaal',
  reserve_pct: '0.30',
  betaaltermijn_dagen: '14',
  huiskleur: '#8c1d4f',
  modules_uit: '',
  smtp_provider: '',
  smtp_host: '',
  smtp_port: '587',
  smtp_secure: 'false',
  smtp_user: '',
  smtp_pass: '',
  smtp_from: '',
  smtp_bcc: 'true',
};

const PROFIELEN_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'profielen');
// Profiel "grace-and-glow": de praktijk waarvoor de app oorspronkelijk is gemaakt (gebruikt voor tests en een verse installatie met PROFIEL=grace-and-glow).
export const PROFIELEN = {
  'grace-and-glow': {
    instellingen: { eigenaar: 'Almiralda Bijker', adres: 'Hoornblad 12', kvk: '65380789' },
    onderdelen: [
      { naam: 'Nagelstyling', handelsnaam: 'Mooi Gedaan Nagelstyling', ondertitel: '', kleur: '#8c1d4f', logo: 'logo-nagelstyling.png', logo_wit: 'logo-nagelstyling-wit.png' },
      { naam: 'Kleuradvies', handelsnaam: 'de kleurencoach', ondertitel: 'praktijk voor kleuradviezen en coaching', kleur: '#1f7a72' },
      { naam: 'Coaching', handelsnaam: 'de kleurencoach', ondertitel: 'praktijk voor kleuradviezen en coaching', kleur: '#9a6c17' },
    ],
    // Duur is een aanname
    diensten: [
      ['BiaB Naturel', 'Nagelstyling', 2, 42.5],
      ['BiaB met kleur', 'Nagelstyling', 2, 47.5],
      ['Biab zonder kleur en nagelbehandeling', 'Nagelstyling', 1.5, 45],
      ['Verwijderen oud product', 'Nagelstyling', 1, 50],
      ['Nailart 2 nagels', 'Nagelstyling', 0.25, 2],
      ['Nailart 4 nagels', 'Nagelstyling', 0.25, 4],
      ['Nailart 6 nagels', 'Nagelstyling', 0.5, 6],
      ['Nailart 8 nagels', 'Nagelstyling', 0.5, 8],
      ['Nailart 10 nagels', 'Nagelstyling', 0.5, 10],
    ],
  },
};
const KLEUREN = ['#8c1d4f', '#1f7a72', '#9a6c17', '#3b5ba5', '#7a4fb0', '#b5541c'];

/** Zet een logo uit src/profielen in de map met gegevens (DATA_DIR/logos). */
function kopieerLogo(dataDir, bestand) {
  const bron = bestand && path.join(PROFIELEN_DIR, bestand);
  if (!bron || !fs.existsSync(bron)) return null;
  const dir = path.join(dataDir, 'logos');
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(bron, path.join(dir, bestand));
  return bestand;
}

export function openDatabase(dataDir, { profiel } = {}) {
  fs.mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, 'grace-and-glow.db'));
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  const bestaand = db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'instellingen'").get().n > 0
    && db.prepare('SELECT COUNT(*) AS n FROM instellingen').get().n > 0;
  db.exec(SCHEMA);
  // Migratie: sessies horen voortaan bij een gebruiker
  if (!db.prepare('PRAGMA table_info(sessies)').all().some((c) => c.name === 'gebruiker_id')) {
    db.exec('DELETE FROM sessies; ALTER TABLE sessies ADD COLUMN gebruiker_id INTEGER REFERENCES gebruikers(id) ON DELETE CASCADE');
  }
  // Migratie v1.17: modules per gebruiker, factuurnummer bij uitgaven
  if (!db.prepare('PRAGMA table_info(gebruikers)').all().some((c) => c.name === 'modules')) db.exec('ALTER TABLE gebruikers ADD COLUMN modules TEXT');
  const behKol = db.prepare('PRAGMA table_info(behandelingen)').all().map((c) => c.name);
  if (!behKol.includes('betaald_op')) db.exec('ALTER TABLE behandelingen ADD COLUMN betaald_op TEXT; ALTER TABLE behandelingen ADD COLUMN betaalwijze TEXT');
  // Migratie v1.22: opmerking van de behandelaar bij een behandeling (bijv. gebruikte producten)
  if (!behKol.includes('opmerking')) db.exec("ALTER TABLE behandelingen ADD COLUMN opmerking TEXT NOT NULL DEFAULT ''");
  if (!db.prepare('PRAGMA table_info(uitgaven)').all().some((c) => c.name === 'factuurnummer')) db.exec("ALTER TABLE uitgaven ADD COLUMN factuurnummer TEXT NOT NULL DEFAULT ''");

  const P = !bestaand && PROFIELEN[profiel];
  const ins = db.prepare('INSERT OR IGNORE INTO instellingen (sleutel, waarde) VALUES (?, ?)');
  for (const [k, v] of Object.entries({ ...STANDAARD_INSTELLINGEN, ...(P?.instellingen || {}) })) ins.run(k, v);

  // Onderdelen: bestaande installatie (van vóór v1.17) neemt de drie oorspronkelijke onderdelen over, met handelsnamen uit de instellingen
  if (db.prepare('SELECT COUNT(*) AS n FROM onderdelen').get().n === 0) {
    const io = db.prepare('INSERT INTO onderdelen (naam, handelsnaam, ondertitel, kleur, logo, logo_wit, volgorde) VALUES (?, ?, ?, ?, ?, ?, ?)');
    if (bestaand) {
      const i = leesInstellingen(db);
      PROFIELEN['grace-and-glow'].onderdelen.forEach((o, n) => {
        const k = o.naam.toLowerCase();
        const logo = i[`naam_${k}`] === o.handelsnaam ? o.logo : null; // logo alleen als de handelsnaam nog klopt
        io.run(o.naam, i[`naam_${k}`] ?? o.handelsnaam, i[`ondertitel_${k}`] ?? o.ondertitel, o.kleur, kopieerLogo(dataDir, logo), kopieerLogo(dataDir, logo && o.logo_wit), n);
      });
    } else if (P) {
      P.onderdelen.forEach((o, n) => io.run(o.naam, o.handelsnaam, o.ondertitel, o.kleur, kopieerLogo(dataDir, o.logo), kopieerLogo(dataDir, o.logo_wit), n));
    } else {
      io.run('Praktijk', '', '', KLEUREN[0], null, null, 0);
    }
  }

  if (P && db.prepare('SELECT COUNT(*) AS n FROM diensten').get().n === 0) {
    const d = db.prepare('INSERT INTO diensten (naam, onderdeel, duur) VALUES (?, ?, ?)');
    const p = db.prepare('INSERT INTO prijzen (dienst_id, van, prijs) VALUES (?, ?, ?)');
    for (const [naam, ond, duur, prijs] of P.diensten) {
      const r = d.run(naam, ond, duur);
      p.run(r.lastInsertRowid, '2026-01-01', prijs);
    }
  }
  return db;
}

export { KLEUREN };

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
