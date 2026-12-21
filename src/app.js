import express from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase, leesInstellingen, transactie, STANDAARD_INSTELLINGEN, KLEUREN } from './db.js';
import { pdfRegels, herkenFactuur } from './herken.js';
import { btwAangifte } from './btw.js';
import { leesAfschrift } from './bank.js';
import {
  CATEGORIEEN, BETAALWIJZEN, actiefTarief, btwUitInclusief, isGeldigeDatum,
  prijsOp, metEinddata, volgendFactuurnummer, dashboard, vandaag, round2,
  AFRONDINGEN, prijsMetProcent, dagErvoor,
} from './rules.js';
import { factuurPdf } from './pdf.js';
import { hashWachtwoord, controleerWachtwoord, MIN_LENGTE } from './wachtwoord.js';
import { leesExcel, overschrijf } from './import.js';
import { backupMiddleware } from './backup.js';
import { isTijd, eindTijd, maakIcs, mailTekst } from './agenda.js';
import { betaalgegevens, qrPng, qrMatrix, ibanOpgemaakt } from './betaalqr.js';
import { mailConfig, mailIngesteld, verstuurMail, mailFoutTekst, MAILPROVIDERS } from './mail.js';

/** Productnaam van de app; de handelsnamen van de klant komen uit Instellingen. */
export const PRODUCT = 'B4B Praktijk';
/** Modules die de beheerder per medewerker (en voor de hele praktijk) aan of uit kan zetten. */
export const MODULES = [['dashboard', 'Dashboard'], ['agenda', 'Agenda'], ['behandelingen', 'Behandelingen'], ['klanten', 'Klanten'], ['facturen', 'Facturen'],
  ['uitgaven', 'Uitgaven'], ['bank', 'Bank'], ['btw', 'Btw-aangifte'], ['assortiment', 'Assortiment'], ['instellingen', 'Instellingen']];
const MODULE_IDS = MODULES.map((m) => m[0]);
const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');

class Fout extends Error {
  constructor(status, bericht) { super(bericht); this.status = status; }
}
const fout = (status, bericht) => { throw new Fout(status, bericht); };

const DUMMY_HASH = hashWachtwoord(crypto.randomBytes(16).toString('hex'));

export function createApp({ dataDir, wachtwoord, cookieSecure = false, backupDir, env = process.env, profiel = env.PROFIEL }) {
  const db = openDatabase(dataDir, { profiel });
  // Eerste start (of overgang van de oude login met één wachtwoord): maak de gebruiker 'beheerder' aan
  // met ADMIN_PASSWORD. Daarna is ADMIN_PASSWORD niet meer nodig.
  if (db.prepare('SELECT COUNT(*) AS n FROM gebruikers').get().n === 0) {
    if (!wachtwoord) throw new Error('ADMIN_PASSWORD is verplicht bij de eerste start');
    db.prepare("INSERT INTO gebruikers (gebruikersnaam, naam, rol, wachtwoord) VALUES ('beheerder', 'Beheerder', 'beheerder', ?)").run(hashWachtwoord(wachtwoord));
  }
  const bonDir = path.join(dataDir, 'bonnen');
  fs.mkdirSync(bonDir, { recursive: true });
  const upload = multer({
    storage: multer.diskStorage({
      destination: bonDir,
      filename: (_req, file, cb) => cb(null, crypto.randomUUID() + path.extname(file.originalname).toLowerCase().replace(/[^.a-z0-9]/g, '')),
    }),
    limits: { fileSize: 10 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => cb(null, /^(image\/|application\/pdf)/.test(file.mimetype)),
  });

  const app = express();
  app.disable('x-powered-by');
  if (backupDir !== false) app.use(backupMiddleware(db, dataDir, backupDir || path.join(dataDir, 'backups')));
  app.use(express.json({ limit: '1mb' }));
  app.use((_req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('X-Frame-Options', 'SAMEORIGIN');
    res.set('Referrer-Policy', 'same-origin');
    next();
  });

  // ---------- Inloggen ----------
  const COOKIE = 'gg_sessie';
  const leesCookie = (req) => {
    const c = req.headers.cookie || '';
    const m = c.split(/;\s*/).find((x) => x.startsWith(COOKIE + '='));
    return m ? decodeURIComponent(m.slice(COOKIE.length + 1)) : null;
  };
  const pogingen = new Map();
  app.post('/api/login', (req, res) => {
    const ip = req.ip;
    const p = pogingen.get(ip) || { n: 0, t: Date.now() };
    if (Date.now() - p.t > 15 * 60 * 1000) { p.n = 0; p.t = Date.now(); }
    if (p.n >= 10) return res.status(429).json({ fout: 'Te veel pogingen. Probeer het over een kwartier opnieuw.' });
    const g = db.prepare('SELECT * FROM gebruikers WHERE gebruikersnaam = ? AND actief = 1').get(String(req.body?.gebruikersnaam ?? '').trim());
    // Altijd een hash uitrekenen, ook bij een onbekende naam, zodat de reactietijd niets verraadt
    const ok = controleerWachtwoord(req.body?.wachtwoord ?? '', g?.wachtwoord || DUMMY_HASH) && g;
    if (!ok) {
      p.n++; pogingen.set(ip, p);
      return res.status(401).json({ fout: 'Gebruikersnaam of wachtwoord klopt niet' });
    }
    pogingen.delete(ip);
    const token = crypto.randomBytes(32).toString('hex');
    const verloopt = new Date(Date.now() + 30 * 864e5).toISOString();
    db.prepare('DELETE FROM sessies WHERE verloopt < ?').run(new Date().toISOString());
    db.prepare('INSERT INTO sessies (token, verloopt, gebruiker_id) VALUES (?, ?, ?)').run(token, verloopt, g.id);
    res.set('Set-Cookie', `${COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${30 * 86400}${cookieSecure ? '; Secure' : ''}`);
    res.json({ ok: true });
  });
  app.post('/api/logout', (req, res) => {
    const t = leesCookie(req);
    if (t) db.prepare('DELETE FROM sessies WHERE token = ?').run(t);
    res.set('Set-Cookie', `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
    res.json({ ok: true });
  });
  // 'gestart' laat zien wanneer deze versie is opgestart (handig om te controleren of een update online staat)
  const gestart = new Date().toISOString();
  app.get('/api/health', (_req, res) => res.json({ ok: true, gestart }));
  // Handelsnamen voor inlogscherm, titel en app-icoon (openbaar: dit zijn de namen op de gevel)
  const logoDir = path.join(dataDir, 'logos');
  const onderdelen = () => db.prepare('SELECT * FROM onderdelen ORDER BY volgorde, id').all();
  const ondNamen = () => onderdelen().map((o) => o.naam);
  const isOnd = (n) => typeof n === 'string' && ondNamen().includes(n);
  const uitgOnd = () => [...ondNamen(), 'Algemeen'];
  const ondInfo = (naam) => onderdelen().find((o) => o.naam === naam) || { naam, handelsnaam: '', ondertitel: '' };
  const handelsnaamVan = (naam) => ondInfo(naam).handelsnaam || naam;
  const logoUrl = (f) => (f ? `/logo/${f}` : null);
  const merk = () => {
    const namen = [];
    for (const o of onderdelen().filter((x) => x.actief)) {
      const naam = o.handelsnaam.trim();
      if (naam && !namen.some((n) => n.naam === naam)) namen.push({ naam, ondertitel: o.ondertitel.trim(), logo: logoUrl(o.logo), logo_wit: logoUrl(o.logo_wit) });
    }
    return namen.length ? namen : [{ naam: PRODUCT, ondertitel: '' }];
  };
  // Logo's staan bij de gegevens (DATA_DIR/logos); openbaar omdat het inlogscherm ze toont
  app.get('/logo/:bestand', (req, res) => {
    const f = req.params.bestand;
    if (!/^[\w.-]+\.(png|jpe?g)$/i.test(f) || !fs.existsSync(path.join(logoDir, f))) return res.status(404).end();
    res.set('Cache-Control', 'no-cache');
    res.sendFile(path.join(logoDir, f));
  });
  app.get('/api/merk', (_req, res) => res.json({ namen: merk(), huiskleur: leesInstellingen(db).huiskleur || '#8c1d4f' }));
  app.get('/manifest.webmanifest', (_req, res) => {
    const n = merk().map((x) => x.naam);
    res.type('application/manifest+json').send(JSON.stringify({
      name: PRODUCT, short_name: PRODUCT, description: n.join(' · '), start_url: '/', display: 'standalone',
      background_color: '#ffffff', theme_color: '#6e1540', icons: [{ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml' }],
    }));
  });
  // ---------- Modules ----------
  const modulesUit = () => String(leesInstellingen(db).modules_uit || '').split(',').filter((m) => MODULE_IDS.includes(m) && m !== 'instellingen');
  const modulesVan = (g) => {
    const aan = MODULE_IDS.filter((m) => !modulesUit().includes(m));
    if (g.rol === 'beheerder' || g.modules == null) return aan;
    let eigen = [];
    try { eigen = JSON.parse(g.modules); } catch { /* leeg */ }
    return aan.filter((m) => eigen.includes(m));
  };
  // Welke modules een verzoek mag doen (één van de lijst is genoeg); null = iedereen die is ingelogd
  const moduleNodig = (method, p) => {
    const lezen = method === 'GET';
    if (/^\/dashboard/.test(p)) return ['dashboard'];
    if (/^\/afspraken/.test(p)) return ['agenda'];
    if (/^\/behandelingen/.test(p)) return lezen ? ['behandelingen', 'klanten'] : ['behandelingen'];
    if (/^\/klanten/.test(p)) return lezen ? ['klanten', 'agenda', 'behandelingen', 'facturen'] : method === 'POST' ? ['klanten', 'agenda', 'behandelingen'] : ['klanten'];
    if (/^\/diensten/.test(p)) return lezen ? ['assortiment', 'agenda', 'behandelingen'] : ['assortiment'];
    if (/^\/facturen/.test(p)) return ['facturen'];
    if (/^\/uitgaven/.test(p)) return ['uitgaven'];
    if (/^\/btw/.test(p)) return ['btw'];
    if (/^\/bank/.test(p)) return ['bank'];
    if (/^\/(instellingen|mail\/test)/.test(p)) return ['instellingen'];
    if (/^\/onderdelen/.test(p)) return lezen ? null : ['instellingen'];
    const ex = p.match(/^\/export\/(\w+)/);
    if (ex) return [ex[1] === 'klanten' ? 'klanten' : ex[1]];
    return null;
  };
  const magModule = (req, m) => req.modules.includes(m);

  app.use('/api', (req, res, next) => {
    const t = leesCookie(req);
    const s = t && db.prepare(`SELECT s.verloopt, g.id, g.naam, g.gebruikersnaam, g.rol, g.moet_wijzigen, g.modules FROM sessies s
      JOIN gebruikers g ON g.id = s.gebruiker_id AND g.actief = 1 WHERE s.token = ?`).get(t);
    if (!s || s.verloopt < new Date().toISOString()) return res.status(401).json({ fout: 'Niet ingelogd' });
    req.gebruiker = s;
    // Met een initieel wachtwoord mag je alleen je eigen wachtwoord wijzigen
    if (s.moet_wijzigen && !['/me', '/wachtwoord', '/logout'].includes(req.path)) return res.status(403).json({ fout: 'Kies eerst een eigen wachtwoord' });
    req.modules = modulesVan(s);
    const nodig = moduleNodig(req.method, req.path);
    if (nodig && !nodig.some((m) => req.modules.includes(m))) return res.status(403).json({ fout: 'Dit onderdeel van de app staat voor jou niet aan' });
    next();
  });

  const inst = () => leesInstellingen(db);
  const h = (fn) => (req, res, next) => {
    try {
      const r = fn(req, res);
      if (r instanceof Promise) r.catch(next);
    } catch (e) { next(e); }
  };
  const tekst = (v, max = 500) => String(v ?? '').trim().slice(0, max);
  const datumVeld = (v, naam) => (isGeldigeDatum(v) ? v : fout(400, `${naam} is geen geldige datum`));
  const bedragVeld = (v, naam) => {
    const n = typeof v === 'string' ? Number(v.replace(',', '.')) : Number(v);
    return Number.isFinite(n) && n >= 0 ? round2(n) : fout(400, `${naam} is geen geldig bedrag`);
  };

  app.get('/api/me', h((req, res) => res.json({
    ok: true, mail: mailIngesteld(mailConfig(inst(), env)), mailproviders: MAILPROVIDERS,
    adressen: String(env.APP_ADRESSEN || '').split(/[\s,]+/).filter((a) => /^https?:\/\/[\w.:\-\[\]]+$/.test(a)), onderdelen: ondNamen(), onderdelenActief: onderdelen().filter((o) => o.actief).map((o) => o.naam),
    onderdeelInfo: onderdelen().map((o) => ({ naam: o.naam, kleur: o.kleur, actief: !!o.actief })), uitgaveOnderdelen: uitgOnd(),
    huiskleur: inst().huiskleur || '#8c1d4f', btwTarief: actiefTarief(inst()), aangifteperiode: inst().aangifte_periode || 'kwartaal', modules: req.modules, alleModules: MODULES, modulesUit: modulesUit(),
    categorieen: CATEGORIEEN, betaalwijzen: BETAALWIJZEN, vandaag: vandaag(),
    gebruiker: req.gebruiker.naam.split(/\s+/)[0],
    ik: { id: req.gebruiker.id, naam: req.gebruiker.naam, gebruikersnaam: req.gebruiker.gebruikersnaam, rol: req.gebruiker.rol, moet_wijzigen: !!req.gebruiker.moet_wijzigen },
  })));

  // ---------- Gebruikers ----------
  const nieuwWachtwoord = (w) => (String(w ?? '').length >= MIN_LENGTE ? String(w) : fout(400, `Het wachtwoord moet minstens ${MIN_LENGTE} tekens hebben`));
  app.post('/api/wachtwoord', h((req, res) => {
    const g = db.prepare('SELECT * FROM gebruikers WHERE id = ?').get(req.gebruiker.id);
    if (!controleerWachtwoord(req.body?.huidig ?? '', g.wachtwoord)) fout(400, 'Je huidige wachtwoord klopt niet');
    const w = nieuwWachtwoord(req.body?.nieuw);
    if (controleerWachtwoord(w, g.wachtwoord)) fout(400, 'Kies een ander wachtwoord dan het huidige');
    db.prepare('UPDATE gebruikers SET wachtwoord = ?, moet_wijzigen = 0 WHERE id = ?').run(hashWachtwoord(w), g.id);
    // Andere sessies van deze gebruiker vervallen
    db.prepare('DELETE FROM sessies WHERE gebruiker_id = ? AND token <> ?').run(g.id, leesCookie(req));
    res.json({ ok: true });
  }));
  const alleenBeheerder = (req, _res, next) => (req.gebruiker.rol === 'beheerder' ? next() : next(Object.assign(new Error('Alleen de beheerder kan dit'), { status: 403 })));
  const gebruikerVelden = 'id, gebruikersnaam, naam, rol, moet_wijzigen, actief, aangemaakt, modules';
  const modulesVeld = (v) => (v === null ? null : Array.isArray(v) ? JSON.stringify(MODULE_IDS.filter((m) => v.includes(m))) : fout(400, 'Ongeldige modules'));
  const actieveBeheerders = () => db.prepare("SELECT COUNT(*) AS n FROM gebruikers WHERE rol = 'beheerder' AND actief = 1").get().n;
  const gebruikersnaamVeld = (v) => { const n = tekst(v, 60).toLowerCase(); return /^[a-z0-9._@-]{2,60}$/.test(n) ? n : fout(400, 'Gebruikersnaam: minstens 2 tekens, alleen letters, cijfers, punt, streepje of @'); };
  const rolVeld = (v) => (['beheerder', 'gebruiker'].includes(v) ? v : fout(400, 'Onbekende rol'));
  app.get('/api/gebruikers', alleenBeheerder, h((_req, res) => res.json(db.prepare(`SELECT ${gebruikerVelden} FROM gebruikers ORDER BY actief DESC, naam`).all())));
  app.post('/api/gebruikers', alleenBeheerder, h((req, res) => {
    const b = req.body || {};
    const naam = tekst(b.naam, 100) || fout(400, 'Naam is verplicht');
    const gn = gebruikersnaamVeld(b.gebruikersnaam);
    if (db.prepare('SELECT 1 FROM gebruikers WHERE gebruikersnaam = ?').get(gn)) fout(400, 'Deze gebruikersnaam bestaat al');
    const r = db.prepare('INSERT INTO gebruikers (gebruikersnaam, naam, rol, wachtwoord, moet_wijzigen, modules) VALUES (?, ?, ?, ?, 1, ?)')
      .run(gn, naam, rolVeld(b.rol || 'gebruiker'), hashWachtwoord(nieuwWachtwoord(b.wachtwoord)), b.modules === undefined ? null : modulesVeld(b.modules));
    res.status(201).json(db.prepare(`SELECT ${gebruikerVelden} FROM gebruikers WHERE id = ?`).get(r.lastInsertRowid));
  }));
  app.put('/api/gebruikers/:id', alleenBeheerder, h((req, res) => {
    const g = db.prepare('SELECT * FROM gebruikers WHERE id = ?').get(req.params.id) || fout(404, 'Gebruiker niet gevonden');
    const b = req.body || {};
    const naam = b.naam !== undefined ? tekst(b.naam, 100) || fout(400, 'Naam is verplicht') : g.naam;
    const gn = b.gebruikersnaam !== undefined ? gebruikersnaamVeld(b.gebruikersnaam) : g.gebruikersnaam;
    if (gn !== g.gebruikersnaam && db.prepare('SELECT 1 FROM gebruikers WHERE gebruikersnaam = ? AND id <> ?').get(gn, g.id)) fout(400, 'Deze gebruikersnaam bestaat al');
    const rol = b.rol !== undefined ? rolVeld(b.rol) : g.rol;
    const actief = b.actief !== undefined ? (b.actief ? 1 : 0) : g.actief;
    if (g.rol === 'beheerder' && g.actief && (rol !== 'beheerder' || !actief) && actieveBeheerders() <= 1) fout(400, 'Er moet minstens één actieve beheerder blijven');
    const modules = b.modules !== undefined ? modulesVeld(b.modules) : g.modules;
    db.prepare('UPDATE gebruikers SET naam = ?, gebruikersnaam = ?, rol = ?, actief = ?, modules = ? WHERE id = ?').run(naam, gn, rol, actief, modules, g.id);
    if (!actief) db.prepare('DELETE FROM sessies WHERE gebruiker_id = ?').run(g.id);
    res.json(db.prepare(`SELECT ${gebruikerVelden} FROM gebruikers WHERE id = ?`).get(g.id));
  }));
  // ---------- Importeren uit Excel (beheerder) ----------
  // Zonder bevestig=1 alleen een voorbeeld; met bevestig=1 eerst een back-up en dan overschrijven.
  const excelUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });
  app.post('/api/import/excel', alleenBeheerder, excelUpload.single('bestand'), h(async (req, res) => {
    if (!req.file) fout(400, 'Kies een Excel-bestand');
    const data = await leesExcel(req.file.buffer, db.prepare('SELECT naam, duur FROM diensten').all(), ondNamen());
    const jaren = data.behandelingen.map((b) => b.datum.slice(0, 4)).sort();
    const vanaf = `${jaren[0] || new Date().getFullYear()}-01-01`;
    const samenvatting = {
      klanten: data.klanten.length, behandelingen: data.behandelingen.length, uitgaven: data.uitgaven.length, diensten: data.diensten.length,
      omzet: round2(data.behandelingen.reduce((s, b) => s + b.prijs, 0)), kosten: round2(data.uitgaven.reduce((s, u) => s + u.bedrag, 0)),
      instellingen: data.instellingen, handelsnamen: data.handelsnamen, waarschuwingen: data.waarschuwingen, prijzen_vanaf: vanaf,
      nu: {
        klanten: db.prepare('SELECT COUNT(*) n FROM klanten WHERE gearchiveerd = 0').get().n, behandelingen: db.prepare('SELECT COUNT(*) n FROM behandelingen').get().n,
        facturen: db.prepare('SELECT COUNT(*) n FROM facturen').get().n, uitgaven: db.prepare('SELECT COUNT(*) n FROM uitgaven').get().n,
      },
    };
    if (req.query.bevestig !== '1') return res.json({ voorbeeld: true, ...samenvatting });
    const bdir = backupDir === false ? path.join(dataDir, 'backups') : (backupDir || path.join(dataDir, 'backups'));
    fs.mkdirSync(bdir, { recursive: true });
    const kopie = path.join(bdir, `voor-import-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
    db.prepare('VACUUM INTO ?').run(kopie);
    overschrijf(db, data, vanaf);
    res.json({ voorbeeld: false, backup: path.basename(kopie), ...samenvatting });
  }));

  // Beheerder geeft een nieuw initieel wachtwoord; de gebruiker moet het bij de volgende keer inloggen wijzigen
  app.post('/api/gebruikers/:id/wachtwoord', alleenBeheerder, h((req, res) => {
    const g = db.prepare('SELECT * FROM gebruikers WHERE id = ?').get(req.params.id) || fout(404, 'Gebruiker niet gevonden');
    db.prepare('UPDATE gebruikers SET wachtwoord = ?, moet_wijzigen = 1 WHERE id = ?').run(hashWachtwoord(nieuwWachtwoord(req.body?.wachtwoord)), g.id);
    db.prepare('DELETE FROM sessies WHERE gebruiker_id = ?').run(g.id);
    res.json({ ok: true });
  }));

  // ---------- Instellingen ----------
  // Het SMTP-wachtwoord gaat nooit terug naar de browser
  const instPubliek = () => { const i = inst(); const { smtp_pass, ...rest } = i; return { ...rest, smtp_pass_ingesteld: Boolean(smtp_pass) }; };
  app.get('/api/instellingen', h((_req, res) => res.json(instPubliek())));
  app.put('/api/instellingen', h((req, res) => {
    const upd = db.prepare('UPDATE instellingen SET waarde = ? WHERE sleutel = ?');
    for (const k of Object.keys(STANDAARD_INSTELLINGEN)) {
      if (!(k in (req.body || {}))) continue;
      let v = tekst(req.body[k]);
      if (k === 'smtp_pass' && !v) continue; // leeg = bestaand wachtwoord houden
      if (k === 'smtp_port' && v && !(Number(v) > 0 && Number(v) < 65536)) fout(400, 'Ongeldige poort');
      if (['smtp_secure', 'smtp_bcc', 'betaal_qr'].includes(k)) v = v === 'true' ? 'true' : 'false';
      if (k === 'btw_regeling' && !['KOR', 'BTW-plichtig'].includes(v)) fout(400, 'Onbekende btw-regeling');
      if (k === 'btw_stelsel' && !['factuur', 'kas'].includes(v)) fout(400, 'Kies factuurstelsel of kasstelsel');
      if (k === 'aangifte_periode' && !['maand', 'kwartaal', 'jaar'].includes(v)) fout(400, 'Kies maand, kwartaal of jaar');
      if (k === 'huiskleur' && !/^#[0-9a-f]{6}$/i.test(v)) fout(400, 'Kies een kleur');
      if (k === 'modules_uit') {
        if (req.gebruiker.rol !== 'beheerder') continue;
        v = v.split(',').filter((m) => MODULE_IDS.includes(m) && m !== 'instellingen').join(',');
      }
      if (['btw_tarief', 'reserve_pct'].includes(k)) {
        const n = Number(v.replace(',', '.'));
        if (!(n >= 0 && n < 1)) fout(400, 'Percentage moet tussen 0 en 1 liggen');
        v = String(n);
      }
      upd.run(v, k);
    }
    if (req.body?.smtp_wissen) db.prepare("UPDATE instellingen SET waarde = '' WHERE sleutel LIKE 'smtp_%' AND sleutel NOT IN ('smtp_secure','smtp_bcc')").run();
    res.json(instPubliek());
  }));

  // ---------- Onderdelen (Instellingen → Praktijk) ----------
  const ondVelden = (b, oud = {}) => {
    const naam = b.naam !== undefined ? tekst(b.naam, 60) : oud.naam;
    if (!naam) fout(400, 'Geef het onderdeel een naam');
    if (naam.toLowerCase() === 'algemeen' || naam.toLowerCase() === 'totaal') fout(400, `"${naam}" is gereserveerd; kies een andere naam`);
    const kleur = b.kleur !== undefined ? (/^#[0-9a-f]{6}$/i.test(b.kleur) ? b.kleur : fout(400, 'Kies een kleur')) : oud.kleur;
    return {
      naam, kleur,
      handelsnaam: b.handelsnaam !== undefined ? tekst(b.handelsnaam, 120) : oud.handelsnaam ?? '',
      ondertitel: b.ondertitel !== undefined ? tekst(b.ondertitel, 200) : oud.ondertitel ?? '',
      volgorde: b.volgorde !== undefined ? Number(b.volgorde) || 0 : oud.volgorde ?? 0,
      actief: b.actief !== undefined ? (b.actief ? 1 : 0) : oud.actief ?? 1,
    };
  };
  const ondGebruik = (naam) => ['behandelingen', 'facturen', 'diensten', 'uitgaven'].reduce((n, t) => n + db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE onderdeel = ?`).get(naam).n, 0);
  const ondUit = (o) => ({ ...o, actief: !!o.actief, logo: logoUrl(o.logo), logo_wit: logoUrl(o.logo_wit), gebruikt: ondGebruik(o.naam) });
  app.get('/api/onderdelen', h((_req, res) => res.json(onderdelen().map(ondUit))));
  app.post('/api/onderdelen', alleenBeheerder, h((req, res) => {
    const b = req.body || {};
    const o = ondVelden({ kleur: KLEUREN[onderdelen().length % KLEUREN.length], volgorde: onderdelen().length, ...b });
    if (isOnd(o.naam) || db.prepare('SELECT 1 FROM onderdelen WHERE naam = ?').get(o.naam)) fout(400, 'Dit onderdeel bestaat al');
    const r = db.prepare('INSERT INTO onderdelen (naam, handelsnaam, ondertitel, kleur, volgorde, actief) VALUES (?, ?, ?, ?, ?, ?)')
      .run(o.naam, o.handelsnaam, o.ondertitel, o.kleur, o.volgorde, o.actief);
    res.status(201).json(ondUit(db.prepare('SELECT * FROM onderdelen WHERE id = ?').get(r.lastInsertRowid)));
  }));
  app.put('/api/onderdelen/:id', alleenBeheerder, h((req, res) => {
    const oud = db.prepare('SELECT * FROM onderdelen WHERE id = ?').get(req.params.id) || fout(404, 'Onderdeel niet gevonden');
    const o = ondVelden(req.body || {}, oud);
    if (o.naam !== oud.naam && db.prepare('SELECT 1 FROM onderdelen WHERE naam = ? AND id <> ?').get(o.naam, oud.id)) fout(400, 'Dit onderdeel bestaat al');
    if (!o.actief && oud.actief && onderdelen().filter((x) => x.actief).length <= 1) fout(400, 'Er moet minstens één actief onderdeel blijven');
    transactie(db, () => {
      db.prepare('UPDATE onderdelen SET naam = ?, handelsnaam = ?, ondertitel = ?, kleur = ?, volgorde = ?, actief = ? WHERE id = ?')
        .run(o.naam, o.handelsnaam, o.ondertitel, o.kleur, o.volgorde, o.actief, oud.id);
      // Hernoemen: wat al is vastgelegd gaat mee
      if (o.naam !== oud.naam) for (const t of ['behandelingen', 'facturen', 'diensten', 'uitgaven']) db.prepare(`UPDATE ${t} SET onderdeel = ? WHERE onderdeel = ?`).run(o.naam, oud.naam);
    });
    res.json(ondUit(db.prepare('SELECT * FROM onderdelen WHERE id = ?').get(oud.id)));
  }));
  app.delete('/api/onderdelen/:id', alleenBeheerder, h((req, res) => {
    const o = db.prepare('SELECT * FROM onderdelen WHERE id = ?').get(req.params.id) || fout(404, 'Onderdeel niet gevonden');
    if (ondGebruik(o.naam)) fout(409, 'Dit onderdeel is al gebruikt en kan niet weg. Zet het uit als je het niet meer gebruikt.');
    if (onderdelen().length <= 1) fout(400, 'Er moet minstens één onderdeel blijven');
    db.prepare('DELETE FROM onderdelen WHERE id = ?').run(o.id);
    for (const f of [o.logo, o.logo_wit]) if (f) fs.rm(path.join(logoDir, f), { force: true }, () => {});
    res.json({ verwijderd: true });
  }));
  const logoUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 3 * 1024 * 1024 } });
  app.post('/api/onderdelen/:id/logo', alleenBeheerder, logoUpload.single('logo'), h((req, res) => {
    const o = db.prepare('SELECT * FROM onderdelen WHERE id = ?').get(req.params.id) || fout(404, 'Onderdeel niet gevonden');
    const veld = req.query.wit === '1' ? 'logo_wit' : 'logo';
    if (!req.file) fout(400, 'Kies een afbeelding');
    const b = req.file.buffer;
    const ext = b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? 'png' : b[0] === 0xff && b[1] === 0xd8 ? 'jpg' : fout(400, 'Het logo moet een PNG- of JPG-bestand zijn');
    fs.mkdirSync(logoDir, { recursive: true });
    const naam = `logo-${o.id}${veld === 'logo_wit' ? '-wit' : ''}-${crypto.randomBytes(4).toString('hex')}.${ext}`;
    fs.writeFileSync(path.join(logoDir, naam), b);
    if (o[veld]) fs.rm(path.join(logoDir, o[veld]), { force: true }, () => {});
    db.prepare(`UPDATE onderdelen SET ${veld} = ? WHERE id = ?`).run(naam, o.id);
    res.json(ondUit(db.prepare('SELECT * FROM onderdelen WHERE id = ?').get(o.id)));
  }));
  app.delete('/api/onderdelen/:id/logo', alleenBeheerder, h((req, res) => {
    const o = db.prepare('SELECT * FROM onderdelen WHERE id = ?').get(req.params.id) || fout(404, 'Onderdeel niet gevonden');
    const veld = req.query.wit === '1' ? 'logo_wit' : 'logo';
    if (o[veld]) fs.rm(path.join(logoDir, o[veld]), { force: true }, () => {});
    db.prepare(`UPDATE onderdelen SET ${veld} = NULL WHERE id = ?`).run(o.id);
    res.json(ondUit(db.prepare('SELECT * FROM onderdelen WHERE id = ?').get(o.id)));
  }));

  // ---------- Klanten ----------
  const KLANT_VELDEN = ['voornaam', 'achternaam', 'straat', 'huisnummer', 'postcode', 'plaats', 'email', 'telefoon', 'opmerking'];
  const klantUit = (b) => {
    const k = Object.fromEntries(KLANT_VELDEN.map((v) => [v, tekst(b[v], v === 'opmerking' ? 2000 : 200)]));
    if (!k.voornaam) fout(400, 'Voornaam is verplicht');
    k.geboortedatum = b.geboortedatum ? datumVeld(b.geboortedatum, 'Geboortedatum') : null;
    k.toestemming = b.toestemming ? 1 : 0;
    return k;
  };
  const klantSql = `SELECT k.*, printf('K%03d', k.id) AS nummer,
      (SELECT COUNT(*) FROM behandelingen b WHERE b.klant_id = k.id) AS aantal,
      (SELECT COALESCE(SUM(prijs),0) FROM behandelingen b WHERE b.klant_id = k.id) AS besteed,
      (SELECT MAX(datum) FROM behandelingen b WHERE b.klant_id = k.id) AS laatste
    FROM klanten k`;
  app.get('/api/klanten', h((req, res) => {
    const archief = req.query.archief === '1' ? 1 : 0;
    res.json(db.prepare(`${klantSql} WHERE k.gearchiveerd = ? ORDER BY k.voornaam, k.achternaam`).all(archief));
  }));
  app.get('/api/klanten/:id', h((req, res) => {
    const k = db.prepare(`${klantSql} WHERE k.id = ?`).get(req.params.id) || fout(404, 'Klant niet gevonden');
    res.json(k);
  }));
  app.post('/api/klanten', h((req, res) => {
    const k = klantUit(req.body || {});
    const r = db.prepare(`INSERT INTO klanten (${Object.keys(k).join(',')}) VALUES (${Object.keys(k).map(() => '?').join(',')})`).run(...Object.values(k));
    res.status(201).json(db.prepare(`${klantSql} WHERE k.id = ?`).get(r.lastInsertRowid));
  }));
  app.put('/api/klanten/:id', h((req, res) => {
    const k = klantUit(req.body || {});
    const r = db.prepare(`UPDATE klanten SET ${Object.keys(k).map((c) => c + ' = ?').join(',')} WHERE id = ?`).run(...Object.values(k), req.params.id);
    if (!r.changes) fout(404, 'Klant niet gevonden');
    res.json(db.prepare(`${klantSql} WHERE k.id = ?`).get(req.params.id));
  }));
  // Verwijderen: zonder historie echt weg, met historie geanonimiseerd (facturen moeten 7 jaar bewaard blijven)
  app.delete('/api/klanten/:id', h((req, res) => {
    const k = db.prepare('SELECT id FROM klanten WHERE id = ?').get(req.params.id) || fout(404, 'Klant niet gevonden');
    const heeft = db.prepare('SELECT COUNT(*) AS n FROM behandelingen WHERE klant_id = ?').get(k.id).n;
    if (heeft) {
      db.prepare(`UPDATE klanten SET voornaam = 'Verwijderde', achternaam = 'klant', straat = '', huisnummer = '', postcode = '',
        plaats = '', email = '', telefoon = '', geboortedatum = NULL, opmerking = '', gearchiveerd = 1 WHERE id = ?`).run(k.id);
      db.prepare("DELETE FROM afspraken WHERE klant_id = ? AND status <> 'afgerond'").run(k.id);
      db.prepare("UPDATE afspraken SET opmerking = '' WHERE klant_id = ?").run(k.id);
      return res.json({ geanonimiseerd: true });
    }
    transactie(db, () => {
      db.prepare('DELETE FROM afspraken WHERE klant_id = ?').run(k.id);
      db.prepare('DELETE FROM klanten WHERE id = ?').run(k.id);
    });
    res.json({ verwijderd: true });
  }));

  // ---------- Diensten en prijzen ----------
  const dienstMetPrijzen = (d, peil = vandaag()) => {
    const prijzen = db.prepare('SELECT van, prijs FROM prijzen WHERE dienst_id = ? ORDER BY van').all(d.id);
    const hist = metEinddata(prijzen, peil);
    return { ...d, actief: !!d.actief, prijzen: hist, huidige_prijs: prijsOp(prijzen, peil), gepland: hist.find((p) => p.status === 'gepland') || null };
  };
  app.get('/api/diensten', h((req, res) => {
    const rows = db.prepare('SELECT * FROM diensten ORDER BY onderdeel, naam').all();
    res.json(rows.map((d) => dienstMetPrijzen(d)));
  }));
  // Prijs van alle diensten op een bepaalde datum (voor een nieuwe behandeling)
  app.get('/api/diensten/prijzen-op/:datum', h((req, res) => {
    const datum = datumVeld(req.params.datum, 'Datum');
    const rows = db.prepare('SELECT * FROM diensten').all();
    res.json(Object.fromEntries(rows.map((d) => [d.id, prijsOp(db.prepare('SELECT van, prijs FROM prijzen WHERE dienst_id = ?').all(d.id), datum)])));
  }));
  app.post('/api/diensten', h((req, res) => {
    const b = req.body || {};
    const naam = tekst(b.naam, 200) || fout(400, 'Naam is verplicht');
    const ond = isOnd(b.onderdeel) ? b.onderdeel : fout(400, 'Onbekend onderdeel');
    const duur = bedragVeld(b.duur ?? 0, 'Duur');
    const prijs = bedragVeld(b.prijs, 'Prijs');
    const van = b.van ? datumVeld(b.van, 'Ingangsdatum') : vandaag();
    const id = transactie(db, () => {
      const r = db.prepare('INSERT INTO diensten (naam, onderdeel, duur) VALUES (?, ?, ?)').run(naam, ond, duur);
      db.prepare('INSERT INTO prijzen (dienst_id, van, prijs) VALUES (?, ?, ?)').run(r.lastInsertRowid, van, prijs);
      return r.lastInsertRowid;
    });
    res.status(201).json(dienstMetPrijzen(db.prepare('SELECT * FROM diensten WHERE id = ?').get(id)));
  }));
  app.put('/api/diensten/:id', h((req, res) => {
    const d = db.prepare('SELECT * FROM diensten WHERE id = ?').get(req.params.id) || fout(404, 'Dienst niet gevonden');
    const b = req.body || {};
    const naam = b.naam !== undefined ? tekst(b.naam, 200) || fout(400, 'Naam is verplicht') : d.naam;
    const ond = b.onderdeel !== undefined ? (isOnd(b.onderdeel) ? b.onderdeel : fout(400, 'Onbekend onderdeel')) : d.onderdeel;
    const duur = b.duur !== undefined ? bedragVeld(b.duur, 'Duur') : d.duur;
    const actief = b.actief !== undefined ? (b.actief ? 1 : 0) : d.actief;
    db.prepare('UPDATE diensten SET naam = ?, onderdeel = ?, duur = ?, actief = ? WHERE id = ?').run(naam, ond, duur, actief, d.id);
    res.json(dienstMetPrijzen(db.prepare('SELECT * FROM diensten WHERE id = ?').get(d.id)));
  }));
  // Nieuwe prijs met ingangsdatum. Dezelfde ingangsdatum vervangt de bestaande prijs.
  app.post('/api/diensten/:id/prijzen', h((req, res) => {
    const d = db.prepare('SELECT * FROM diensten WHERE id = ?').get(req.params.id) || fout(404, 'Dienst niet gevonden');
    const van = datumVeld(req.body?.van, 'Ingangsdatum');
    const prijs = bedragVeld(req.body?.prijs, 'Prijs');
    db.prepare('INSERT INTO prijzen (dienst_id, van, prijs) VALUES (?, ?, ?) ON CONFLICT(dienst_id, van) DO UPDATE SET prijs = excluded.prijs').run(d.id, van, prijs);
    res.json(dienstMetPrijzen(d));
  }));
  // Prijswijziging met percentage voor meerdere diensten tegelijk. Basis = prijs op de dag vóór de ingangsdatum.
  // Met voorbeeld: true wordt niets opgeslagen en krijg je alleen oud en nieuw per dienst terug.
  app.post('/api/diensten/prijzen-procent', h((req, res) => {
    const b = req.body || {};
    const van = datumVeld(b.van, 'Ingangsdatum');
    const pct = Number(b.pct);
    if (!Number.isFinite(pct) || pct <= -100 || pct > 100) fout(400, 'Vul een percentage tussen -99 en 100 in');
    const stap = Number(b.afronding ?? 0.01);
    if (!AFRONDINGEN.includes(stap)) fout(400, 'Onbekende afronding');
    let rows = db.prepare('SELECT * FROM diensten WHERE actief = 1 ORDER BY onderdeel, naam').all();
    if (b.onderdeel && b.onderdeel !== 'Totaal') rows = rows.filter((d) => d.onderdeel === b.onderdeel);
    if (Array.isArray(b.ids)) { const ids = b.ids.map(Number); rows = rows.filter((d) => ids.includes(d.id)); }
    const lijst = [];
    for (const d of rows) {
      const prijzen = db.prepare('SELECT van, prijs FROM prijzen WHERE dienst_id = ? ORDER BY van').all(d.id);
      const oud = prijsOp(prijzen, dagErvoor(van));
      if (oud == null) continue;
      lijst.push({ id: d.id, naam: d.naam, onderdeel: d.onderdeel, oud, nieuw: prijsMetProcent(oud, pct, stap) });
    }
    if (!b.voorbeeld) {
      if (!lijst.length) fout(400, 'Geen diensten met een prijs gevonden');
      const ins = db.prepare('INSERT INTO prijzen (dienst_id, van, prijs) VALUES (?, ?, ?) ON CONFLICT(dienst_id, van) DO UPDATE SET prijs = excluded.prijs');
      db.exec('BEGIN');
      try { for (const r of lijst) ins.run(r.id, van, r.nieuw); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
    }
    res.json({ van, pct, afronding: stap, diensten: lijst });
  }));
  // Alleen geplande (toekomstige) prijzen kunnen worden verwijderd.
  app.delete('/api/diensten/:id/prijzen/:van', h((req, res) => {
    const d = db.prepare('SELECT * FROM diensten WHERE id = ?').get(req.params.id) || fout(404, 'Dienst niet gevonden');
    const van = datumVeld(req.params.van, 'Ingangsdatum');
    if (van <= vandaag()) fout(400, 'Alleen geplande prijzen kunnen worden verwijderd');
    db.prepare('DELETE FROM prijzen WHERE dienst_id = ? AND van = ?').run(d.id, van);
    res.json(dienstMetPrijzen(d));
  }));

  // ---------- Behandelingen ----------
  const behSql = `SELECT b.*, printf('B%04d', b.id) AS nummer, k.voornaam || ' ' || k.achternaam AS klant_naam, f.nummer AS factuur_nummer, f.status AS factuur_status
    FROM behandelingen b JOIN klanten k ON k.id = b.klant_id LEFT JOIN facturen f ON f.id = b.factuur_id`;
  app.get('/api/behandelingen', h((req, res) => {
    const w = [], p = [];
    if (req.query.van) { w.push('b.datum >= ?'); p.push(datumVeld(req.query.van, 'Van')); }
    if (req.query.tot) { w.push('b.datum <= ?'); p.push(datumVeld(req.query.tot, 'Tot')); }
    if (isOnd(req.query.onderdeel)) { w.push('b.onderdeel = ?'); p.push(req.query.onderdeel); }
    if (req.query.klant) { w.push('b.klant_id = ?'); p.push(Number(req.query.klant)); }
    if (req.query.open === '1') w.push('b.factuur_id IS NULL');
    if (req.query.betaald === '0') w.push('b.factuur_id IS NULL AND b.betaald_op IS NULL');
    if (req.query.q) { w.push("(k.voornaam || ' ' || k.achternaam LIKE ? OR b.omschrijving LIKE ? OR b.opmerking LIKE ?)"); p.push(`%${req.query.q}%`, `%${req.query.q}%`, `%${req.query.q}%`); }
    const lim = Math.min(Number(req.query.limit) || 1000, 5000);
    res.json(db.prepare(`${behSql} ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY b.datum DESC, b.id DESC LIMIT ${lim}`).all(...p));
  }));
  // regels: [{dienst_id, duur?, prijs?, omschrijving?, opmerking?}]; prijs standaard die van de behandeldatum.
  // opmerking: opmerking van de behandelaar voor alle regels (een regel kan een eigen opmerking hebben).
  function maakBehandelingen(datum, klantId, regels, opmerking = '') {
    const klant = db.prepare('SELECT id FROM klanten WHERE id = ? AND gearchiveerd = 0').get(klantId) || fout(400, 'Kies een klant');
    if (!Array.isArray(regels) || !regels.length) fout(400, 'Voeg minstens één dienst toe');
    const tarief = actiefTarief(inst());
    return transactie(db, () => regels.map((r) => {
      const d = db.prepare('SELECT * FROM diensten WHERE id = ?').get(r.dienst_id) || fout(400, 'Onbekende dienst');
      const standaard = prijsOp(db.prepare('SELECT van, prijs FROM prijzen WHERE dienst_id = ?').all(d.id), datum);
      const prijs = r.prijs !== undefined && r.prijs !== null && r.prijs !== '' ? bedragVeld(r.prijs, 'Prijs')
        : standaard ?? fout(400, `Geen prijs voor ${d.naam} op ${datum}`);
      const duur = r.duur !== undefined && r.duur !== null && r.duur !== '' ? bedragVeld(r.duur, 'Duur') : d.duur;
      const oms = tekst(r.omschrijving, 300) || d.naam;
      const opm = tekst(r.opmerking ?? opmerking, 2000);
      return db.prepare(`INSERT INTO behandelingen (datum, klant_id, dienst_id, omschrijving, onderdeel, duur, prijs, btw_tarief, btw, opmerking)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(datum, klant.id, d.id, oms, d.onderdeel, duur, prijs, tarief, btwUitInclusief(prijs, tarief), opm).lastInsertRowid;
    }));
  }
  // Body: {datum, klant_id, regels: [{dienst_id, duur?, prijs?, omschrijving?}], opmerking?, factureren?: bool}
  app.post('/api/behandelingen', h((req, res) => {
    const b = req.body || {};
    const datum = datumVeld(b.datum, 'Datum');
    if (b.factureren && !magModule(req, 'facturen')) fout(403, 'Factureren staat voor jou niet aan');
    const ids = maakBehandelingen(datum, b.klant_id, b.regels, b.opmerking);
    let facturen = [];
    if (b.factureren && !b.betaald) facturen = maakFacturenVoor(ids, datum);
    else if (b.betaald) ids.forEach((id) => zetBetaald(id, { betaald: true, ...b.betaald }, datum));
    res.status(201).json({ behandelingen: ids.map((id) => db.prepare(`${behSql} WHERE b.id = ?`).get(id)), facturen });
  }));
  // Betaald-vinkje bij een behandeling zonder factuur (bijvoorbeeld via Tikkie)
  function zetBetaald(id, b, standaardDatum = vandaag()) {
    const r = db.prepare('SELECT * FROM behandelingen WHERE id = ?').get(id) || fout(404, 'Behandeling niet gevonden');
    if (r.factuur_id) fout(409, 'Deze behandeling staat op een factuur: zet de factuur op betaald');
    if (!b.betaald) return db.prepare('UPDATE behandelingen SET betaald_op = NULL, betaalwijze = NULL WHERE id = ?').run(r.id);
    const op = b.betaald_op ? datumVeld(b.betaald_op, 'Betaaldatum') : r.betaald_op || standaardDatum;
    const wijze = BETAALWIJZEN.includes(b.betaalwijze) ? b.betaalwijze : r.betaalwijze || 'Tikkie';
    db.prepare('UPDATE behandelingen SET betaald_op = ?, betaalwijze = ? WHERE id = ?').run(op, wijze, r.id);
  }
  const behBewerkbaar = (id) => {
    const r = db.prepare('SELECT b.*, f.status AS fstatus FROM behandelingen b LEFT JOIN facturen f ON f.id = b.factuur_id WHERE b.id = ?').get(id)
      || fout(404, 'Behandeling niet gevonden');
    if (r.factuur_id && r.fstatus !== 'concept') fout(409, 'Deze behandeling staat op een verzonden of betaalde factuur en kan niet meer worden gewijzigd');
    return r;
  };
  app.put('/api/behandelingen/:id', h((req, res) => {
    const r = behBewerkbaar(req.params.id);
    const b = req.body || {};
    const datum = b.datum !== undefined ? datumVeld(b.datum, 'Datum') : r.datum;
    const prijs = b.prijs !== undefined ? bedragVeld(b.prijs, 'Prijs') : r.prijs;
    const duur = b.duur !== undefined ? bedragVeld(b.duur, 'Duur') : r.duur;
    const oms = b.omschrijving !== undefined ? tekst(b.omschrijving, 300) || r.omschrijving : r.omschrijving;
    db.prepare('UPDATE behandelingen SET datum = ?, prijs = ?, duur = ?, omschrijving = ?, btw = ? WHERE id = ?')
      .run(datum, prijs, duur, oms, btwUitInclusief(prijs, r.btw_tarief), r.id);
    if ('betaald' in b && !r.factuur_id) zetBetaald(r.id, b, datum);
    if (b.opmerking !== undefined) db.prepare('UPDATE behandelingen SET opmerking = ? WHERE id = ?').run(tekst(b.opmerking, 2000), r.id);
    res.json(db.prepare(`${behSql} WHERE b.id = ?`).get(r.id));
  }));
  // Opmerking van de behandelaar: altijd te wijzigen, ook als de behandeling op een verzonden factuur staat (komt niet op de factuur)
  app.put('/api/behandelingen/:id/opmerking', h((req, res) => {
    const r = db.prepare('SELECT id FROM behandelingen WHERE id = ?').get(req.params.id) || fout(404, 'Behandeling niet gevonden');
    db.prepare('UPDATE behandelingen SET opmerking = ? WHERE id = ?').run(tekst(req.body?.opmerking, 2000), r.id);
    res.json(db.prepare(`${behSql} WHERE b.id = ?`).get(r.id));
  }));
  app.delete('/api/behandelingen/:id', h((req, res) => {
    const r = behBewerkbaar(req.params.id);
    db.prepare('DELETE FROM behandelingen WHERE id = ?').run(r.id);
    res.json({ verwijderd: true });
  }));

  // ---------- Agenda ----------
  const afsSql = `SELECT a.*, k.voornaam, k.achternaam, k.voornaam || ' ' || k.achternaam AS klant_naam, k.email AS klant_email, k.telefoon AS klant_telefoon
    FROM afspraken a JOIN klanten k ON k.id = a.klant_id`;
  const afsUit = (a) => a && ({ ...a, diensten: JSON.parse(a.diensten || '[]') });
  const afspraak = (id) => afsUit(db.prepare(`${afsSql} WHERE a.id = ?`).get(id)) || fout(404, 'Afspraak niet gevonden');
  const overlapVoor = (a) => db.prepare(`${afsSql} WHERE a.datum = ? AND a.id <> ? AND a.status <> 'geannuleerd' AND a.begin < ? AND a.eind > ? ORDER BY a.begin`)
    .all(a.datum, a.id || 0, a.eind, a.begin).map(afsUit);
  // Body: {datum, begin, eind?, klant_id, diensten: [dienst_id], opmerking}
  const afsVelden = (b) => {
    const datum = datumVeld(b.datum, 'Datum');
    const begin = isTijd(b.begin) ? b.begin : fout(400, 'Kies een begintijd');
    const klant = db.prepare('SELECT id FROM klanten WHERE id = ? AND gearchiveerd = 0').get(b.klant_id) || fout(400, 'Kies een klant');
    if (!Array.isArray(b.diensten) || !b.diensten.length) fout(400, 'Kies minstens één dienst');
    const diensten = b.diensten.map((id) => {
      const d = db.prepare('SELECT id, naam, onderdeel, duur FROM diensten WHERE id = ?').get(typeof id === 'object' ? id?.dienst_id : id) || fout(400, 'Onbekende dienst');
      return { dienst_id: d.id, naam: d.naam, onderdeel: d.onderdeel, duur: d.duur };
    });
    const eind = b.eind ? (isTijd(b.eind) ? b.eind : fout(400, 'Ongeldige eindtijd')) : eindTijd(begin, diensten.reduce((s, d) => s + d.duur, 0));
    if (eind <= begin) fout(400, 'De eindtijd moet na de begintijd liggen');
    return { klant_id: klant.id, datum, begin, eind, diensten: JSON.stringify(diensten), opmerking: tekst(b.opmerking, 1000) };
  };
  app.get('/api/afspraken', h((req, res) => {
    const van = datumVeld(req.query.van || vandaag(), 'Van');
    const tot = req.query.tot ? datumVeld(req.query.tot, 'Tot') : van;
    const w = ['a.datum >= ?', 'a.datum <= ?'], p = [van, tot];
    if (req.query.klant) { w.push('a.klant_id = ?'); p.push(Number(req.query.klant)); }
    res.json(db.prepare(`${afsSql} WHERE ${w.join(' AND ')} ORDER BY a.datum, a.begin, a.id`).all(...p).map(afsUit));
  }));
  app.get('/api/afspraken/:id', h((req, res) => res.json({ ...afspraak(req.params.id), overlap: overlapVoor(afspraak(req.params.id)) })));
  app.post('/api/afspraken', h((req, res) => {
    const a = afsVelden(req.body || {});
    const r = db.prepare(`INSERT INTO afspraken (${Object.keys(a).join(',')}) VALUES (${Object.keys(a).map(() => '?').join(',')})`).run(...Object.values(a));
    const n = afspraak(r.lastInsertRowid);
    res.status(201).json({ ...n, overlap: overlapVoor(n) });
  }));
  app.put('/api/afspraken/:id', h((req, res) => {
    const oud = afspraak(req.params.id);
    if (oud.status !== 'gepland') fout(409, oud.status === 'afgerond' ? 'Deze afspraak is al afgerond' : 'Deze afspraak is geannuleerd');
    const a = afsVelden(req.body || {});
    const verzet = a.datum !== oud.datum || a.begin !== oud.begin || a.eind !== oud.eind;
    db.prepare(`UPDATE afspraken SET ${Object.keys(a).map((c) => c + ' = ?').join(',')}, volgnummer = volgnummer + ? WHERE id = ?`)
      .run(...Object.values(a), verzet ? 1 : 0, oud.id);
    const n = afspraak(oud.id);
    res.json({ ...n, overlap: overlapVoor(n), verzet: verzet && !!oud.bevestigd_op });
  }));
  app.post('/api/afspraken/:id/annuleren', h((req, res) => {
    const a = afspraak(req.params.id);
    if (a.status !== 'gepland') fout(409, 'Alleen een geplande afspraak kan worden geannuleerd');
    db.prepare("UPDATE afspraken SET status = 'geannuleerd', geannuleerd_op = ?, volgnummer = volgnummer + 1 WHERE id = ?").run(vandaag(), a.id);
    res.json(afspraak(a.id));
  }));
  app.post('/api/afspraken/:id/terugzetten', h((req, res) => {
    const a = afspraak(req.params.id);
    if (a.status !== 'geannuleerd') fout(409, 'Deze afspraak is niet geannuleerd');
    db.prepare("UPDATE afspraken SET status = 'gepland', geannuleerd_op = NULL, volgnummer = volgnummer + 1 WHERE id = ?").run(a.id);
    res.json(afspraak(a.id));
  }));
  app.delete('/api/afspraken/:id', h((req, res) => {
    const a = afspraak(req.params.id);
    db.prepare('DELETE FROM afspraken WHERE id = ?').run(a.id);
    res.json({ verwijderd: true });
  }));
  const afsMail = (a, soort) => {
    const i = inst();
    const ondLijst = [...new Set(a.diensten.map((d) => d.onderdeel))];
    const handelsnaam = ondLijst.map(handelsnaamVan).filter((x, n, l) => l.indexOf(x) === n).join(' / ');
    const adres = [i.adres, i.postcode_plaats].filter(Boolean).join(', ');
    const t = mailTekst(soort, { voornaam: a.voornaam, handelsnaam, datum: a.datum, begin: a.begin, eind: a.eind,
      diensten: a.diensten.map((d) => d.naam), adres, eigenaar: i.eigenaar, telefoon: i.telefoon });
    return { ...t, handelsnaam, adres, aan: a.klant_email || '' };
  };
  app.get('/api/afspraken/:id/mailtekst', h((req, res) => {
    const soort = req.query.soort === 'annulering' ? 'annulering' : 'bevestiging';
    res.json({ soort, ...afsMail(afspraak(req.params.id), soort), mail: mailIngesteld(mailConfig(inst(), env)) });
  }));
  // Body: {soort: 'bevestiging'|'annulering', aan?, onderwerp?, tekst?}
  app.post('/api/afspraken/:id/mail', h(async (req, res) => {
    const cfg = mailConfig(inst(), env);
    if (!mailIngesteld(cfg)) fout(400, 'Mailen is nog niet ingesteld. Vul bij Instellingen de gegevens van je mailprovider in.');
    const a = afspraak(req.params.id);
    const soort = req.body?.soort === 'annulering' ? 'annulering' : 'bevestiging';
    if (soort === 'bevestiging' && a.status !== 'gepland') fout(409, 'Alleen een geplande afspraak kan worden bevestigd');
    if (soort === 'annulering' && a.status !== 'geannuleerd') fout(409, 'Annuleer de afspraak eerst');
    const std = afsMail(a, soort);
    const aan = tekst(req.body?.aan || std.aan, 200);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(aan)) fout(400, 'Geen geldig e-mailadres');
    const ics = maakIcs({
      id: a.id, datum: a.datum, begin: a.begin, eind: a.eind, volgnummer: a.volgnummer, annuleren: soort === 'annulering',
      titel: `${a.diensten.map((d) => d.naam).join(', ')} bij ${std.handelsnaam}`, locatie: std.adres,
      omschrijving: a.diensten.map((d) => d.naam).join(', '), organisator: { naam: std.handelsnaam, email: cfg.from },
    });
    try {
      await verstuurMail(cfg, {
        aan, onderwerp: tekst(req.body?.onderwerp, 200) || std.onderwerp, tekst: tekst(req.body?.tekst, 5000) || std.tekst,
        bijlagen: [{ filename: soort === 'annulering' ? 'afspraak-geannuleerd.ics' : 'afspraak.ics', content: ics,
          contentType: `text/calendar; charset=utf-8; method=${soort === 'annulering' ? 'CANCEL' : 'PUBLISH'}` }],
      });
    } catch (e) { fout(502, mailFoutTekst(e)); }
    if (soort === 'bevestiging') db.prepare('UPDATE afspraken SET bevestigd_op = ? WHERE id = ?').run(new Date().toISOString(), a.id);
    res.json(afspraak(a.id));
  }));
  // Afronden: de afspraak wordt behandeling(en) tegen de prijs van die dag (aan te passen), eventueel meteen gefactureerd.
  // Body: {regels?: [{dienst_id, duur?, prijs?}], opmerking?, factureren?: bool}
  app.post('/api/afspraken/:id/afronden', h((req, res) => {
    const a = afspraak(req.params.id);
    if (a.status !== 'gepland') fout(409, a.status === 'afgerond' ? 'Deze afspraak is al afgerond' : 'Deze afspraak is geannuleerd');
    if (req.body?.factureren && !magModule(req, 'facturen')) fout(403, 'Factureren staat voor jou niet aan');
    const regels = Array.isArray(req.body?.regels) && req.body.regels.length ? req.body.regels : a.diensten.map((d) => ({ dienst_id: d.dienst_id }));
    const ids = maakBehandelingen(a.datum, a.klant_id, regels, req.body?.opmerking);
    db.prepare("UPDATE afspraken SET status = 'afgerond' WHERE id = ?").run(a.id);
    const facturen = req.body?.factureren ? maakFacturenVoor(ids, a.datum) : [];
    res.json({ afspraak: afspraak(a.id), behandelingen: ids.map((id) => db.prepare(`${behSql} WHERE b.id = ?`).get(id)), facturen });
  }));

  // ---------- Facturen ----------
  function maakFacturenVoor(behIds, datum) {
    return transactie(db, () => {
      const rows = behIds.map((id) => db.prepare('SELECT * FROM behandelingen WHERE id = ?').get(id) || fout(400, 'Onbekende behandeling'));
      if (rows.some((r) => r.factuur_id)) fout(409, 'Een of meer behandelingen zijn al gefactureerd');
      if (rows.some((r) => r.betaald_op)) fout(409, 'Een of meer behandelingen zijn al betaald en worden niet meer gefactureerd');
      if (new Set(rows.map((r) => r.klant_id)).size > 1) fout(400, 'Behandelingen moeten van dezelfde klant zijn');
      // Eén factuur per onderdeel (handelsnaam)
      const perOnd = {};
      rows.forEach((r) => (perOnd[r.onderdeel] = perOnd[r.onderdeel] || []).push(r));
      return Object.entries(perOnd).map(([ond, lijst]) => {
        const fd = datum || vandaag();
        const nummers = db.prepare('SELECT nummer FROM facturen WHERE nummer IS NOT NULL').all().map((x) => x.nummer);
        const nummer = volgendFactuurnummer(nummers, fd.slice(0, 4));
        const f = db.prepare('INSERT INTO facturen (nummer, datum, klant_id, onderdeel) VALUES (?, ?, ?, ?)').run(nummer, fd, lijst[0].klant_id, ond);
        const upd = db.prepare('UPDATE behandelingen SET factuur_id = ? WHERE id = ?');
        lijst.forEach((r) => upd.run(f.lastInsertRowid, r.id));
        return { id: Number(f.lastInsertRowid), nummer };
      });
    });
  }
  const ondPdf = (naam) => { const o = ondInfo(naam); return { handelsnaam: o.handelsnaam || naam, ondertitel: o.ondertitel || '', logo: o.logo ? path.join(logoDir, o.logo) : null, kleur: o.kleur }; };
  const factuurSql = `SELECT f.*, k.voornaam || ' ' || k.achternaam AS klant_naam, k.email AS klant_email,
      (SELECT COALESCE(SUM(prijs),0) FROM behandelingen b WHERE b.factuur_id = f.id) AS totaal,
      (SELECT COALESCE(SUM(btw),0) FROM behandelingen b WHERE b.factuur_id = f.id) AS btw,
      (SELECT COUNT(*) FROM behandelingen b WHERE b.factuur_id = f.id) AS aantal
    FROM facturen f JOIN klanten k ON k.id = f.klant_id`;
  const betaalVoor = async (f, i) => { const g = betaalgegevens(f, i); return g ? { ...g, matrix: qrMatrix(g) } : null; };
  const maakPdf = async (f, i = inst()) => factuurPdf(f, i, ondPdf(f.onderdeel), await betaalVoor(f, i));
  const factuurVolledig = (id) => {
    const f = db.prepare(`${factuurSql} WHERE f.id = ?`).get(id) || fout(404, 'Factuur niet gevonden');
    f.klant = db.prepare('SELECT * FROM klanten WHERE id = ?').get(f.klant_id);
    f.regels = db.prepare(`${behSql} WHERE b.factuur_id = ? ORDER BY b.datum, b.id`).all(f.id);
    return f;
  };
  app.get('/api/facturen', h((req, res) => {
    const w = [], p = [];
    if (['concept', 'verzonden', 'betaald'].includes(req.query.status)) { w.push('f.status = ?'); p.push(req.query.status); }
    if (isOnd(req.query.onderdeel)) { w.push('f.onderdeel = ?'); p.push(req.query.onderdeel); }
    if (req.query.klant) { w.push('f.klant_id = ?'); p.push(Number(req.query.klant)); }
    res.json(db.prepare(`${factuurSql} ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY f.datum DESC, f.id DESC`).all(...p));
  }));
  app.get('/api/facturen/:id', h((req, res) => res.json(factuurVolledig(req.params.id))));
  app.post('/api/facturen', h((req, res) => {
    const ids = req.body?.behandeling_ids;
    if (!Array.isArray(ids) || !ids.length) fout(400, 'Kies minstens één behandeling');
    const datum = req.body.datum ? datumVeld(req.body.datum, 'Factuurdatum') : vandaag();
    res.status(201).json(maakFacturenVoor(ids, datum));
  }));
  app.post('/api/facturen/:id/status', h((req, res) => {
    const f = db.prepare('SELECT * FROM facturen WHERE id = ?').get(req.params.id) || fout(404, 'Factuur niet gevonden');
    const s = req.body?.status;
    if (s === 'verzonden') db.prepare("UPDATE facturen SET status = 'verzonden', verzonden_op = COALESCE(verzonden_op, ?) WHERE id = ?").run(vandaag(), f.id);
    else if (s === 'betaald') {
      const wijze = BETAALWIJZEN.includes(req.body.betaalwijze) ? req.body.betaalwijze : 'Pin';
      const op = req.body.betaald_op ? datumVeld(req.body.betaald_op, 'Betaaldatum') : vandaag();
      db.prepare("UPDATE facturen SET status = 'betaald', betaald_op = ?, betaalwijze = ? WHERE id = ?").run(op, wijze, f.id);
    } else if (s === 'openstaand' && f.status === 'betaald') {
      db.prepare("UPDATE facturen SET status = 'verzonden', betaald_op = NULL, betaalwijze = NULL WHERE id = ?").run(f.id);
    } else fout(400, 'Onbekende status');
    res.json(factuurVolledig(f.id));
  }));
  app.delete('/api/facturen/:id', h((req, res) => {
    const f = db.prepare('SELECT * FROM facturen WHERE id = ?').get(req.params.id) || fout(404, 'Factuur niet gevonden');
    if (f.status !== 'concept') fout(409, 'Alleen een conceptfactuur kan worden verwijderd');
    const laatste = db.prepare("SELECT MAX(nummer) AS n FROM facturen WHERE nummer LIKE ?").get(f.nummer.slice(0, 5) + '%').n;
    transactie(db, () => {
      db.prepare('UPDATE behandelingen SET factuur_id = NULL WHERE factuur_id = ?').run(f.id);
      // Geen gat in de nummering: alleen het laatste nummer verdwijnt echt, anders blijft het nummer leeg gereserveerd.
      if (f.nummer === laatste) db.prepare('DELETE FROM facturen WHERE id = ?').run(f.id);
      else fout(409, 'Alleen de laatste conceptfactuur kan worden verwijderd (doorlopende nummering)');
    });
    res.json({ verwijderd: true });
  }));
  app.get('/api/facturen/:id/pdf', h(async (req, res) => {
    const f = factuurVolledig(req.params.id);
    const pdf = await maakPdf(f);
    res.set('Content-Type', 'application/pdf');
    res.set('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename="Factuur-${f.nummer}.pdf"`);
    res.send(pdf);
  }));
  const eurTekst = (n) => '€ ' + Number(n).toLocaleString('nl-NL', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const factuurMailTekst = (f, i, naam) => `Beste ${f.klant.voornaam},\n\nBijgaand de factuur ${f.nummer} voor je behandeling bij ${naam}.\n\nHartelijke groet,\n${i.eigenaar}`;
  app.get('/api/facturen/:id/mailtekst', h((req, res) => {
    const f = factuurVolledig(req.params.id);
    res.json({ tekst: factuurMailTekst(f, inst(), handelsnaamVan(f.onderdeel)), betaalqr: Boolean(betaalgegevens(f, inst())) });
  }));
  app.post('/api/facturen/:id/mail', h(async (req, res) => {
    const cfg = mailConfig(inst(), env);
    if (!mailIngesteld(cfg)) fout(400, 'Mailen is nog niet ingesteld. Vul bij Instellingen de gegevens van je mailprovider in.');
    const f = factuurVolledig(req.params.id);
    const aan = tekst(req.body?.aan || f.klant.email, 200);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(aan)) fout(400, 'Geen geldig e-mailadres');
    const i = inst();
    const naam = handelsnaamVan(f.onderdeel);
    const betaal = await betaalVoor(f, i);
    const pdf = await factuurPdf(f, i, ondPdf(f.onderdeel), betaal);
    const brief = tekst(req.body?.tekst, 5000) || factuurMailTekst(f, i, naam);
    const betaalTekst = betaal ? `\n\nBetaalgegevens\nBedrag: ${eurTekst(betaal.bedrag)}\nRekening: ${ibanOpgemaakt(betaal.iban)}\nTen name van: ${betaal.naam}\nOmschrijving: ${betaal.omschrijving}\n\nOf scan de QR-code met de app van je bank (in deze mail en op de factuur).` : '';
    const bijlagen = [{ filename: `Factuur-${f.nummer}.pdf`, content: pdf, contentType: 'application/pdf' }];
    let html;
    if (betaal) {
      bijlagen.push({ filename: 'betaal-qr.png', content: await qrPng(betaal, 480), contentType: 'image/png', cid: 'betaalqr@b4b' });
      const e = (x) => String(x).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
      html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#2a1620">${e(brief).replace(/\n/g, '<br>')}
        <table cellpadding="0" cellspacing="0" style="margin-top:22px;border:1px solid #eddde3;border-radius:8px"><tr>
        <td style="padding:12px"><img src="cid:betaalqr@b4b" width="160" height="160" alt="Betaal-QR-code"></td>
        <td style="padding:12px 16px 12px 4px;font-size:14px;vertical-align:top"><b>Betalen met je bank-app</b><br>Scan de QR-code met de app van je bank.<br><br>
        Bedrag: <b>${e(eurTekst(betaal.bedrag))}</b><br>Rekening: ${e(ibanOpgemaakt(betaal.iban))}<br>Ten name van: ${e(betaal.naam)}<br>Omschrijving: ${e(betaal.omschrijving)}</td></tr></table></div>`;
    }
    try {
      await verstuurMail(cfg, { aan, onderwerp: `Factuur ${f.nummer} van ${naam}`, tekst: brief + betaalTekst, html, bijlagen });
    } catch (e) { fout(502, mailFoutTekst(e)); }
    if (f.status === 'concept') db.prepare("UPDATE facturen SET status = 'verzonden', verzonden_op = ? WHERE id = ?").run(vandaag(), f.id);
    res.json(factuurVolledig(f.id));
  }));

  app.post('/api/mail/test', h(async (req, res) => {
    const cfg = mailConfig(inst(), env);
    if (!mailIngesteld(cfg)) fout(400, 'Vul eerst de mailgegevens in en sla ze op');
    const aan = tekst(req.body?.aan || cfg.from, 200);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(aan)) fout(400, 'Geen geldig e-mailadres');
    try {
      await verstuurMail({ ...cfg, bcc: false }, { aan, onderwerp: `Testmail van ${merk().map((x) => x.naam).join(' / ')}`, tekst: 'Het versturen van facturen per e-mail werkt.' });
    } catch (e) { fout(502, mailFoutTekst(e)); }
    res.json({ ok: true, aan });
  }));

  // ---------- Uitgaven ----------
  const uitgaveUit = (b, tarief = actiefTarief(inst())) => {
    const bedrag = bedragVeld(b.bedrag, 'Bedrag');
    const btw = b.btw !== undefined && b.btw !== null && b.btw !== '' ? bedragVeld(b.btw, 'Btw') : btwUitInclusief(bedrag, tarief);
    if (btw > bedrag) fout(400, 'Het btw-bedrag kan niet hoger zijn dan het totaalbedrag');
    return {
      datum: datumVeld(b.datum, 'Datum'),
      leverancier: tekst(b.leverancier, 200),
      factuurnummer: tekst(b.factuurnummer, 60),
      onderdeel: uitgOnd().includes(b.onderdeel) ? b.onderdeel : fout(400, 'Onbekend onderdeel'),
      categorie: CATEGORIEEN.includes(b.categorie) ? b.categorie : fout(400, 'Onbekende categorie'),
      omschrijving: tekst(b.omschrijving, 500),
      bedrag, btw_tarief: tarief, btw,
      betaalwijze: BETAALWIJZEN.includes(b.betaalwijze) ? b.betaalwijze : null,
    };
  };
  // Bon die al is geüpload bij "Inkoopfactuur uploaden": alleen een eigen, nog niet gekoppeld bestand
  const losseBon = (b) => {
    const f = String(b.bon_bestand || '');
    if (!/^[0-9a-f-]{36}\.[a-z0-9]{1,5}$/.test(f) || !fs.existsSync(path.join(bonDir, f))) return null;
    if (db.prepare('SELECT 1 FROM uitgaven WHERE bon_bestand = ?').get(f)) return null;
    return { bon_bestand: f, bon_naam: tekst(b.bon_naam, 200) || f };
  };
  const dubbel = (u, id = 0) => !!(u.factuurnummer && db.prepare('SELECT 1 FROM uitgaven WHERE lower(leverancier) = lower(?) AND factuurnummer = ? AND id <> ?').get(u.leverancier, u.factuurnummer, id));
  app.post('/api/uitgaven/herken', upload.single('bon'), h(async (req, res) => {
    if (!req.file) fout(400, 'Kies een PDF of foto van de factuur (PDF of afbeelding, tot 10 MB)');
    const bon = { bon_bestand: req.file.filename, bon_naam: tekst(req.file.originalname, 200) };
    if (req.file.mimetype !== 'application/pdf') return res.json({ ...bon, tekst: false, voorstel: {} });
    let regels = [];
    try { regels = await pdfRegels(fs.readFileSync(path.join(bonDir, req.file.filename))); } catch { /* onleesbare PDF: dan handmatig */ }
    if (!regels.length) return res.json({ ...bon, tekst: false, voorstel: {} });
    const eerdere = db.prepare("SELECT leverancier, onderdeel, categorie FROM uitgaven WHERE leverancier <> '' ORDER BY datum DESC, id DESC LIMIT 500").all();
    const voorstel = herkenFactuur(regels, eerdere);
    if (voorstel.onderdeel && !uitgOnd().includes(voorstel.onderdeel)) delete voorstel.onderdeel;
    res.json({ ...bon, tekst: true, voorstel, dubbel: dubbel({ leverancier: voorstel.leverancier || '', factuurnummer: voorstel.factuurnummer || '' }) });
  }));
  app.get('/api/uitgaven', h((req, res) => {
    const w = [], p = [];
    if (req.query.van) { w.push('datum >= ?'); p.push(datumVeld(req.query.van, 'Van')); }
    if (req.query.tot) { w.push('datum <= ?'); p.push(datumVeld(req.query.tot, 'Tot')); }
    if (uitgOnd().includes(req.query.onderdeel)) { w.push('onderdeel = ?'); p.push(req.query.onderdeel); }
    if (CATEGORIEEN.includes(req.query.categorie)) { w.push('categorie = ?'); p.push(req.query.categorie); }
    res.json(db.prepare(`SELECT * FROM uitgaven ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY datum DESC, id DESC`).all(...p));
  }));
  app.post('/api/uitgaven', upload.single('bon'), h((req, res) => {
    const u = uitgaveUit(req.body || {});
    if (req.file) { u.bon_bestand = req.file.filename; u.bon_naam = tekst(req.file.originalname, 200); } else Object.assign(u, losseBon(req.body || {}) || {});
    const isDubbel = dubbel(u);
    const r = db.prepare(`INSERT INTO uitgaven (${Object.keys(u).join(',')}) VALUES (${Object.keys(u).map(() => '?').join(',')})`).run(...Object.values(u));
    res.status(201).json({ ...db.prepare('SELECT * FROM uitgaven WHERE id = ?').get(r.lastInsertRowid), dubbel: isDubbel });
  }));
  app.put('/api/uitgaven/:id', upload.single('bon'), h((req, res) => {
    const oud = db.prepare('SELECT * FROM uitgaven WHERE id = ?').get(req.params.id) || fout(404, 'Uitgave niet gevonden');
    // btw-tarief van het moment van vastleggen blijven gebruiken
    const u = uitgaveUit(req.body || {}, oud.btw_tarief);
    if (req.file) { u.bon_bestand = req.file.filename; u.bon_naam = tekst(req.file.originalname, 200); }
    db.prepare(`UPDATE uitgaven SET ${Object.keys(u).map((c) => c + ' = ?').join(',')} WHERE id = ?`).run(...Object.values(u), oud.id);
    if (req.file && oud.bon_bestand) fs.rm(path.join(bonDir, oud.bon_bestand), { force: true }, () => {});
    res.json({ ...db.prepare('SELECT * FROM uitgaven WHERE id = ?').get(oud.id), dubbel: dubbel(u, oud.id) });
  }));
  app.delete('/api/uitgaven/:id', h((req, res) => {
    const u = db.prepare('SELECT * FROM uitgaven WHERE id = ?').get(req.params.id) || fout(404, 'Uitgave niet gevonden');
    db.prepare("UPDATE banktransacties SET status = 'open', uitgave_id = NULL WHERE uitgave_id = ?").run(u.id);
    db.prepare('DELETE FROM uitgaven WHERE id = ?').run(u.id);
    if (u.bon_bestand) fs.rm(path.join(bonDir, u.bon_bestand), { force: true }, () => {});
    res.json({ verwijderd: true });
  }));
  // Bon die net is geüpload maar nog niet bij een uitgave hoort (bekijken tijdens controleren)
  app.get('/api/uitgaven/los/:bestand', h((req, res) => {
    const f = req.params.bestand;
    if (!/^[0-9a-f-]{36}\.[a-z0-9]{1,5}$/.test(f) || !fs.existsSync(path.join(bonDir, f))) fout(404, 'Geen bon');
    res.sendFile(path.join(bonDir, f));
  }));
  app.get('/api/uitgaven/:id/bon', h((req, res) => {
    const u = db.prepare('SELECT * FROM uitgaven WHERE id = ?').get(req.params.id);
    if (!u?.bon_bestand) fout(404, 'Geen bon');
    res.sendFile(path.join(bonDir, path.basename(u.bon_bestand)));
  }));

  // ---------- Dashboard ----------
  app.get('/api/dashboard', h((req, res) => {
    const jaar = /^\d{4}$/.test(req.query.jaar || '') ? req.query.jaar : vandaag().slice(0, 4);
    const filter = isOnd(req.query.onderdeel) ? req.query.onderdeel : 'Totaal';
    const B = db.prepare(`SELECT datum, onderdeel, duur, prijs - btw AS prijs_excl FROM behandelingen WHERE substr(datum,1,4) = ?
      UNION ALL SELECT datum, onderdeel, 0, bedrag - btw FROM opbrengsten WHERE substr(datum,1,4) = ?`).all(jaar, jaar);
    const U = db.prepare("SELECT datum, onderdeel, bedrag - btw AS bedrag_excl FROM uitgaven WHERE substr(datum,1,4) = ?").all(jaar);
    const i = inst();
    const open = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM((SELECT SUM(prijs) FROM behandelingen b WHERE b.factuur_id = f.id)),0) AS bedrag
      FROM facturen f WHERE status = 'verzonden'`).get();
    const nietGefactureerd = db.prepare('SELECT COUNT(*) AS n FROM behandelingen WHERE factuur_id IS NULL').get().n;
    const jaren = db.prepare("SELECT DISTINCT substr(datum,1,4) AS j FROM behandelingen UNION SELECT DISTINCT substr(datum,1,4) FROM uitgaven ORDER BY 1").all().map((r) => r.j);
    if (!jaren.includes(jaar)) jaren.push(jaar);
    res.json({ jaar, filter, jaren, reserve_pct: Number(i.reserve_pct), open, nietGefactureerd, ...dashboard(B, U, Number(i.reserve_pct), filter, ondNamen()) });
  }));


  // ---------- Bank ----------
  const bankUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });
  app.post('/api/bank/import', bankUpload.single('bestand'), h((req, res) => {
    if (!req.file) fout(400, 'Kies een bankafschrift (CAMT.053, MT940 of CSV)');
    let r;
    try { r = leesAfschrift(req.file.buffer); } catch (e) { fout(400, e.message || 'Dit bestand kan ik niet lezen'); }
    if (!r.transacties.length) fout(400, 'In dit bestand staan geen transacties die ik kan lezen. Download het afschrift als CAMT.053, MT940 of CSV.');
    const ins = db.prepare(`INSERT OR IGNORE INTO banktransacties (rekening, datum, bedrag, tegenpartij, tegenrekening, omschrijving, referentie, sleutel)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    const nieuw = transactie(db, () => r.transacties.reduce((n, t) => n + Number(ins.run(t.rekening, t.datum, t.bedrag, t.tegenpartij, t.tegenrekening, t.omschrijving, t.referentie, t.sleutel).changes), 0));
    const auto = req.query.auto === '1' ? koppelZeker() : 0;
    res.json({ formaat: r.formaat, gelezen: r.transacties.length, nieuw, al: r.transacties.length - nieuw, auto });
  }));
  const bankSql = `SELECT t.*, f.nummer AS factuur_nummer, u.leverancier AS uitgave_leverancier, u.factuurnummer AS uitgave_factuurnummer, o.omschrijving AS opbrengst_omschrijving
    FROM banktransacties t LEFT JOIN facturen f ON f.id = t.factuur_id LEFT JOIN uitgaven u ON u.id = t.uitgave_id LEFT JOIN opbrengsten o ON o.id = t.opbrengst_id`;
  const openFacturen = () => db.prepare(`${factuurSql} WHERE f.status <> 'betaald' AND f.id NOT IN (SELECT factuur_id FROM banktransacties WHERE factuur_id IS NOT NULL) ORDER BY f.datum`).all();
  const losseUitgaven = () => db.prepare('SELECT * FROM uitgaven WHERE id NOT IN (SELECT uitgave_id FROM banktransacties WHERE uitgave_id IS NOT NULL) ORDER BY datum DESC').all();
  const dagen = (a, b) => Math.abs((new Date(a) - new Date(b)) / 864e5);
  const bevat = (tekstA, woord) => woord && woord.length > 2 && tekstA.toLowerCase().replace(/[^a-z0-9]/g, '').includes(woord.toLowerCase().replace(/[^a-z0-9]/g, ''));
  // Voorstel voor één transactie: {soort, id, label, zeker} of een kostenboeking zoals eerder bij deze tegenpartij
  const voorstelVoor = (t, cache) => {
    const tekstT = `${t.omschrijving} ${t.tegenpartij}`;
    if (t.bedrag > 0) {
      const zelfde = cache.facturen.filter((f) => Math.abs(f.totaal - t.bedrag) < 0.005);
      const metNr = zelfde.find((f) => f.nummer && tekstT.includes(f.nummer));
      if (metNr) return { soort: 'factuur', id: metNr.id, label: `Factuur ${metNr.nummer} (${metNr.klant_naam})`, zeker: true };
      const naam = zelfde.filter((f) => bevat(tekstT, f.klant_naam.split(' ').pop()));
      if (naam.length === 1) return { soort: 'factuur', id: naam[0].id, label: `Factuur ${naam[0].nummer} (${naam[0].klant_naam})`, zeker: dagen(naam[0].datum, t.datum) <= 60 };
      if (zelfde.length === 1) return { soort: 'factuur', id: zelfde[0].id, label: `Factuur ${zelfde[0].nummer} (${zelfde[0].klant_naam})`, zeker: false };
      return null;
    }
    const zelfde = cache.uitgaven.filter((u) => Math.abs(u.bedrag + t.bedrag) < 0.005 && dagen(u.datum, t.datum) <= 90);
    const metNr = zelfde.find((u) => u.factuurnummer && tekstT.includes(u.factuurnummer));
    const lev = zelfde.filter((u) => bevat(tekstT, u.leverancier.split(/\s+/)[0]));
    const kies = metNr || (lev.length === 1 ? lev[0] : null);
    if (kies) return { soort: 'uitgave', id: kies.id, label: `Uitgave ${kies.leverancier}${kies.factuurnummer ? ' ' + kies.factuurnummer : ''} (${kies.datum})`, zeker: true };
    if (zelfde.length === 1) return { soort: 'uitgave', id: zelfde[0].id, label: `Uitgave ${zelfde[0].leverancier} (${zelfde[0].datum})`, zeker: false };
    const eerder = cache.geboekt.find((g) => g.tegenpartij && g.tegenpartij.toLowerCase() === t.tegenpartij.toLowerCase());
    if (eerder) return { soort: 'kosten', onderdeel: eerder.onderdeel, categorie: eerder.categorie, label: `Kosten: ${eerder.categorie} (${eerder.onderdeel}), zoals eerder`, zeker: false };
    return null;
  };
  const bankCache = () => ({
    facturen: openFacturen(), uitgaven: losseUitgaven(),
    geboekt: db.prepare(`SELECT t.tegenpartij, u.onderdeel, u.categorie FROM banktransacties t JOIN uitgaven u ON u.id = t.uitgave_id WHERE t.status = 'geboekt' ORDER BY t.datum DESC`).all(),
  });
  app.get('/api/bank', h((req, res) => {
    const w = [], p = [];
    if (['open', 'gekoppeld', 'geboekt', 'genegeerd'].includes(req.query.status)) { w.push('t.status = ?'); p.push(req.query.status); }
    if (req.query.van) { w.push('t.datum >= ?'); p.push(datumVeld(req.query.van, 'Van')); }
    if (req.query.tot) { w.push('t.datum <= ?'); p.push(datumVeld(req.query.tot, 'Tot')); }
    const L = db.prepare(`${bankSql} ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY t.datum DESC, t.id DESC LIMIT 2000`).all(...p);
    const cache = bankCache();
    const tellen = Object.fromEntries(db.prepare('SELECT status, COUNT(*) AS n FROM banktransacties GROUP BY status').all().map((r) => [r.status, r.n]));
    res.json({ tellen, transacties: L.map((t) => ({ ...t, behandeling_ids: t.behandeling_ids ? JSON.parse(t.behandeling_ids) : null, voorstel: t.status === 'open' ? voorstelVoor(t, cache) : null })) });
  }));
  // Mogelijke koppelingen voor één transactie (om zelf te kiezen)
  app.get('/api/bank/:id/kandidaten', h((req, res) => {
    const t = db.prepare('SELECT * FROM banktransacties WHERE id = ?').get(req.params.id) || fout(404, 'Transactie niet gevonden');
    const dicht = (a, b) => Math.abs(Math.abs(a.bedrag ?? a.totaal) - Math.abs(t.bedrag)) - (dagen(a.datum, t.datum) < 45 ? 0.001 : 0);
    if (t.bedrag > 0) {
      const gekoppeld = new Set(db.prepare('SELECT behandeling_ids FROM banktransacties WHERE behandeling_ids IS NOT NULL').all().flatMap((r) => JSON.parse(r.behandeling_ids)));
      const beh = db.prepare(`${behSql} WHERE b.factuur_id IS NULL AND b.datum BETWEEN date(?, '-90 days') AND date(?, '+7 days') ORDER BY b.datum DESC`).all(t.datum, t.datum).filter((b) => !gekoppeld.has(b.id))
        .sort((a, b) => (a.betaald_op ? 1 : 0) - (b.betaald_op ? 1 : 0));
      return res.json({ facturen: openFacturen().sort((a, b) => dicht(a) - dicht(b)).slice(0, 30), behandelingen: beh.slice(0, 60) });
    }
    res.json({ uitgaven: losseUitgaven().sort((a, b) => dicht(a) - dicht(b)).slice(0, 30) });
  }));
  // Body: {soort: factuur|uitgave|behandelingen|kosten|opbrengst|negeren, ...}
  function koppel(t, b) {
    if (t.status !== 'open') fout(409, 'Deze transactie is al verwerkt. Maak dat eerst ongedaan.');
    const zet = (status, velden = {}) => db.prepare(`UPDATE banktransacties SET status = ?, factuur_id = ?, uitgave_id = ?, opbrengst_id = ?, behandeling_ids = ? WHERE id = ?`)
      .run(status, velden.factuur_id ?? null, velden.uitgave_id ?? null, velden.opbrengst_id ?? null, velden.behandeling_ids ?? null, t.id);
    return transactie(db, () => {
      if (b.soort === 'negeren') return zet('genegeerd');
      if (b.soort === 'factuur') {
        if (t.bedrag <= 0) fout(400, 'Een betaling kan niet aan een verkoopfactuur worden gekoppeld');
        const f = db.prepare(`${factuurSql} WHERE f.id = ?`).get(b.factuur_id) || fout(400, 'Kies een factuur');
        if (db.prepare('SELECT 1 FROM banktransacties WHERE factuur_id = ?').get(f.id)) fout(409, 'Deze factuur is al aan een andere bankontvangst gekoppeld');
        db.prepare("UPDATE facturen SET status = 'betaald', betaald_op = ?, betaalwijze = 'Bank', verzonden_op = COALESCE(verzonden_op, ?) WHERE id = ?").run(t.datum, t.datum, f.id);
        return zet('gekoppeld', { factuur_id: f.id });
      }
      if (b.soort === 'behandelingen') {
        if (t.bedrag <= 0) fout(400, 'Een betaling kan niet aan een behandeling worden gekoppeld');
        const ids = (Array.isArray(b.ids) ? b.ids : []).map(Number).filter((id) => db.prepare('SELECT 1 FROM behandelingen WHERE id = ? AND factuur_id IS NULL').get(id));
        if (!ids.length) fout(400, 'Kies een of meer behandelingen zonder factuur');
        const upd = db.prepare("UPDATE behandelingen SET betaald_op = COALESCE(betaald_op, ?), betaalwijze = COALESCE(betaalwijze, 'Bank') WHERE id = ?");
        ids.forEach((id) => upd.run(t.datum, id));
        return zet('gekoppeld', { behandeling_ids: JSON.stringify(ids) });
      }
      if (b.soort === 'uitgave') {
        if (t.bedrag >= 0) fout(400, 'Een ontvangst kan niet aan een inkoopfactuur worden gekoppeld');
        const u = db.prepare('SELECT * FROM uitgaven WHERE id = ?').get(b.uitgave_id) || fout(400, 'Kies een inkoopfactuur');
        if (db.prepare('SELECT 1 FROM banktransacties WHERE uitgave_id = ?').get(u.id)) fout(409, 'Deze uitgave is al aan een andere betaling gekoppeld');
        db.prepare("UPDATE uitgaven SET betaalwijze = 'Bank' WHERE id = ? AND betaalwijze IS NULL").run(u.id);
        return zet('gekoppeld', { uitgave_id: u.id });
      }
      if (b.soort === 'kosten') {
        if (t.bedrag >= 0) fout(400, 'Van een ontvangst maak je een opbrengstboeking');
        const u = uitgaveUit({
          datum: t.datum, leverancier: b.leverancier ?? t.tegenpartij, factuurnummer: b.factuurnummer || '', onderdeel: b.onderdeel || 'Algemeen',
          categorie: b.categorie || 'Overig', omschrijving: b.omschrijving ?? t.omschrijving, bedrag: -t.bedrag, btw: b.btw, betaalwijze: 'Bank',
        });
        const r = db.prepare(`INSERT INTO uitgaven (${Object.keys(u).join(',')}) VALUES (${Object.keys(u).map(() => '?').join(',')})`).run(...Object.values(u));
        return zet('geboekt', { uitgave_id: Number(r.lastInsertRowid) });
      }
      if (b.soort === 'opbrengst') {
        if (t.bedrag <= 0) fout(400, 'Van een betaling maak je een kostenboeking');
        const onderdeel = isOnd(b.onderdeel) ? b.onderdeel : fout(400, 'Kies een onderdeel');
        const tarief = b.btw_tarief !== undefined && b.btw_tarief !== '' ? Number(b.btw_tarief) : actiefTarief(inst());
        if (!(tarief >= 0 && tarief < 1)) fout(400, 'Ongeldig btw-tarief');
        const r = db.prepare('INSERT INTO opbrengsten (datum, omschrijving, onderdeel, bedrag, btw_tarief, btw) VALUES (?, ?, ?, ?, ?, ?)')
          .run(t.datum, tekst(b.omschrijving ?? `${t.tegenpartij} ${t.omschrijving}`, 300), onderdeel, t.bedrag, tarief, btwUitInclusief(t.bedrag, tarief));
        return zet('geboekt', { opbrengst_id: Number(r.lastInsertRowid) });
      }
      fout(400, 'Onbekende koppeling');
    });
  }
  function koppelZeker() {
    const cache = bankCache();
    let n = 0;
    for (const t of db.prepare("SELECT * FROM banktransacties WHERE status = 'open' ORDER BY datum").all()) {
      const v = voorstelVoor(t, cache);
      if (!v?.zeker || !['factuur', 'uitgave'].includes(v.soort)) continue;
      try { koppel(t, v.soort === 'factuur' ? { soort: 'factuur', factuur_id: v.id } : { soort: 'uitgave', uitgave_id: v.id }); n++; } catch { continue; }
      if (v.soort === 'factuur') cache.facturen = cache.facturen.filter((f) => f.id !== v.id); else cache.uitgaven = cache.uitgaven.filter((u) => u.id !== v.id);
    }
    return n;
  }
  app.post('/api/bank/auto', h((_req, res) => res.json({ gekoppeld: koppelZeker() })));
  app.post('/api/bank/:id/koppel', h((req, res) => {
    const t = db.prepare('SELECT * FROM banktransacties WHERE id = ?').get(req.params.id) || fout(404, 'Transactie niet gevonden');
    koppel(t, req.body || {});
    res.json(db.prepare(`${bankSql} WHERE t.id = ?`).get(t.id));
  }));
  app.post('/api/bank/:id/ontkoppel', h((req, res) => {
    const t = db.prepare('SELECT * FROM banktransacties WHERE id = ?').get(req.params.id) || fout(404, 'Transactie niet gevonden');
    transactie(db, () => {
      if (t.factuur_id) db.prepare("UPDATE facturen SET status = 'verzonden', betaald_op = NULL, betaalwijze = NULL WHERE id = ?").run(t.factuur_id);
      if (t.behandeling_ids) {
        const upd = db.prepare("UPDATE behandelingen SET betaald_op = NULL, betaalwijze = NULL WHERE id = ? AND betaalwijze = 'Bank'");
        JSON.parse(t.behandeling_ids).forEach((id) => upd.run(id));
      }
      db.prepare("UPDATE banktransacties SET status = 'open', factuur_id = NULL, uitgave_id = NULL, opbrengst_id = NULL, behandeling_ids = NULL WHERE id = ?").run(t.id);
      if (t.status === 'geboekt' && t.uitgave_id) db.prepare('DELETE FROM uitgaven WHERE id = ?').run(t.uitgave_id);
      if (t.status === 'geboekt' && t.opbrengst_id) db.prepare('DELETE FROM opbrengsten WHERE id = ?').run(t.opbrengst_id);
    });
    res.json(db.prepare(`${bankSql} WHERE t.id = ?`).get(t.id));
  }));

  // ---------- Btw-aangifte ----------
  app.get('/api/btw', h((req, res) => {
    const van = datumVeld(req.query.van, 'Van'), tot = datumVeld(req.query.tot, 'Tot');
    const i = inst();
    const stelsel = ['factuur', 'kas'].includes(req.query.stelsel) ? req.query.stelsel : i.btw_stelsel || 'factuur';
    const regels = `SELECT b.id, b.datum, b.omschrijving, b.onderdeel, b.prijs, b.btw, b.btw_tarief, b.factuur_id, f.nummer AS factuur_nummer, f.datum AS factuur_datum,
        f.betaald_op, f.status, k.voornaam || ' ' || k.achternaam AS klant
      FROM behandelingen b JOIN klanten k ON k.id = b.klant_id LEFT JOIN facturen f ON f.id = b.factuur_id`;
    // Zonder factuur: direct afgerekend, telt op de behandeldatum
    // Kasstelsel: op de betaaldatum als het betaald-vinkje is gezet
    const los = db.prepare(`${regels} WHERE b.factuur_id IS NULL AND ${stelsel === 'kas' ? 'COALESCE(b.betaald_op, b.datum)' : 'b.datum'} BETWEEN ? AND ?`).all(van, tot);
    const opFactuur = stelsel === 'kas'
      ? db.prepare(`${regels} WHERE f.status = 'betaald' AND f.betaald_op BETWEEN ? AND ?`).all(van, tot)
      : db.prepare(`${regels} WHERE b.factuur_id IS NOT NULL AND f.datum BETWEEN ? AND ?`).all(van, tot);
    const uitgaven = db.prepare('SELECT id, datum, leverancier, factuurnummer, omschrijving, bedrag, btw FROM uitgaven WHERE datum BETWEEN ? AND ? ORDER BY datum').all(van, tot);
    const overig = db.prepare("SELECT id, datum, omschrijving, onderdeel, bedrag AS prijs, btw, btw_tarief, 'overige opbrengst' AS factuur_nummer, '' AS klant FROM opbrengsten WHERE datum BETWEEN ? AND ?").all(van, tot);
    const jaar = van.slice(0, 4);
    const jaaromzet = db.prepare('SELECT COALESCE(SUM(prijs - btw), 0) AS n FROM behandelingen WHERE substr(datum,1,4) = ?').get(jaar).n
      + db.prepare('SELECT COALESCE(SUM(bedrag - btw), 0) AS n FROM opbrengsten WHERE substr(datum,1,4) = ?').get(jaar).n;
    res.json({ van, tot, stelsel, regeling: i.btw_regeling, kor: i.btw_regeling !== 'BTW-plichtig', jaar, jaaromzet: round2(jaaromzet),
      ...btwAangifte([...opFactuur, ...los, ...overig], uitgaven) });
  }));

  // ---------- Export (CSV, opent in Excel) ----------
  const csv = (rows) => {
    if (!rows.length) return '';
    const kols = Object.keys(rows[0]);
    const cel = (v) => {
      if (v === null || v === undefined) return '';
      if (typeof v === 'number') return String(v).replace('.', ',');
      let s = String(v);
      if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // geen formules in Excel
      return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    return '﻿' + [kols.join(';'), ...rows.map((r) => kols.map((k) => cel(r[k])).join(';'))].join('\r\n');
  };
  const EXPORTS = {
    // per soort: zie moduleNodig
    klanten: () => db.prepare("SELECT printf('K%03d', id) AS nummer, voornaam, achternaam, straat, huisnummer, postcode, plaats, email, telefoon, geboortedatum, opmerking FROM klanten WHERE gearchiveerd = 0").all(),
    behandelingen: () => db.prepare(`SELECT printf('B%04d', b.id) AS nummer, b.datum, k.voornaam || ' ' || k.achternaam AS klant, b.onderdeel, b.omschrijving, b.duur AS uren,
      b.prijs AS prijs_incl_btw, b.btw, round(b.prijs - b.btw, 2) AS omzet_excl_btw, f.nummer AS factuur, b.opmerking FROM behandelingen b JOIN klanten k ON k.id = b.klant_id LEFT JOIN facturen f ON f.id = b.factuur_id ORDER BY b.datum`).all(),
    facturen: () => db.prepare(`SELECT f.nummer, f.datum, k.voornaam || ' ' || k.achternaam AS klant, f.onderdeel, f.status, f.betaald_op, f.betaalwijze,
      (SELECT SUM(prijs) FROM behandelingen b WHERE b.factuur_id = f.id) AS totaal_incl_btw, (SELECT SUM(btw) FROM behandelingen b WHERE b.factuur_id = f.id) AS btw
      FROM facturen f JOIN klanten k ON k.id = f.klant_id ORDER BY f.nummer`).all(),
    uitgaven: () => db.prepare('SELECT datum, leverancier, factuurnummer, onderdeel, categorie, omschrijving, bedrag AS bedrag_incl_btw, btw, round(bedrag - btw, 2) AS bedrag_excl_btw, betaalwijze FROM uitgaven ORDER BY datum').all(),
  };
  app.get('/api/export/:soort.csv', h((req, res) => {
    const f = EXPORTS[req.params.soort] || fout(404, 'Onbekende export');
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="${req.params.soort}-${vandaag()}.csv"`);
    res.send(csv(f()));
  }));

  // ---------- Frontend ----------
  // Altijd bij de server controleren of er een nieuwere versie is (ETag), zodat updates meteen zichtbaar zijn.
  app.use(express.static(PUBLIC, { index: 'index.html', maxAge: 0, setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache') }));

  app.use('/api', (_req, res) => res.status(404).json({ fout: 'Niet gevonden' }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    const status = err.status || (err.code === 'LIMIT_FILE_SIZE' ? 413 : 500);
    if (status === 500) console.error(err);
    res.status(status).json({ fout: status === 500 ? 'Er ging iets mis op de server' : err.message });
  });

  app.locals.db = db;
  return app;
}
