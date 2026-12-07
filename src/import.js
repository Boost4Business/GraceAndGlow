// Inlezen van het spreadsheet (opzet "Grace and Glow 2026 v4") en de app-inhoud ermee overschrijven.
// Zie functionele omschrijving, "Importeren uit Excel".
import ExcelJS from 'exceljs';
import { ONDERDELEN, CATEGORIEEN, BETAALWIJZEN, round2 } from './rules.js';

const schoon = (v) => {
  if (v == null) return '';
  if (typeof v === 'object') {
    if (v.richText) return v.richText.map((t) => t.text).join('').trim();
    if ('result' in v) return schoon(v.result);
    if (v.text) return String(v.text).trim();
    if (v instanceof Date) return v;
  }
  return String(v).replace(/\s+/g, ' ').trim();
};
const ruw = (v) => (v && typeof v === 'object' && !(v instanceof Date) && 'result' in v ? v.result : v);
const sleutel = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
// Voor dienstnamen: alleen hoofdletters en spaties gelijktrekken ("per 4nagels" en "per 4 nagels" blijven verschillend)
const naamSleutel = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
const datumIso = (v) => {
  v = ruw(v);
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'number') return new Date(Math.round((v - 25569) * 864e5)).toISOString().slice(0, 10);
  const m = String(v || '').trim().match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return /^\d{4}-\d{2}-\d{2}/.test(String(v || '')) ? String(v).slice(0, 10) : null;
};
const getal = (v) => {
  v = ruw(v);
  if (typeof v === 'number') return v;
  const t = String(v ?? '').replace(/[€\s]/g, '').replace(',', '.');
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};
const nummer = (code) => { const m = String(code || '').match(/(\d+)/); return m ? Number(m[1]) : null; };
const kiesUit = (lijst, v, standaard) => lijst.find((x) => sleutel(x) === sleutel(v)) || standaard;

/** Zoekt in een werkblad de kopregel (met de gegeven kolomnamen) en geeft de rijen als objecten terug. */
function tabel(ws, verplicht) {
  if (!ws) return null;
  let kop = null, kopRij = 0;
  ws.eachRow((row, i) => {
    if (kop) return;
    const namen = row.values.map((c) => sleutel(schoon(c)));
    if (verplicht.every((k) => namen.includes(sleutel(k)))) { kop = namen; kopRij = i; }
  });
  if (!kop) return null;
  const rijen = [];
  ws.eachRow((row, i) => {
    if (i <= kopRij) return;
    const o = {};
    kop.forEach((k, c) => { if (k) o[k] = row.values[c]; });
    if (Object.values(o).some((x) => { const s = schoon(x); return s !== '' && s !== 0 && s !== '0'; })) rijen.push(o);
  });
  return rijen;
}

/** Leest het Excel-bestand en geeft een voorstel terug: wat er geïmporteerd wordt, plus waarschuwingen. */
export async function leesExcel(buffer, bestaandeDiensten = [], onderdelen = ONDERDELEN) {
  const ONDS = onderdelen.length ? onderdelen : ONDERDELEN, EERSTE = ONDS[0], UITG = [...ONDS, 'Algemeen'];
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buffer); } catch { throw Object.assign(new Error('Dit is geen leesbaar Excel-bestand (.xlsx)'), { status: 400 }); }
  const blad = (naam) => wb.worksheets.find((w) => sleutel(w.name) === sleutel(naam));
  const waarschuwingen = [];

  // Klanten
  const K = tabel(blad('Klanten'), ['Klant#', 'Voornaam']);
  if (!K) throw Object.assign(new Error('Tabblad Klanten met kolommen Klant# en Voornaam niet gevonden'), { status: 400 });
  const klanten = [];
  for (const r of K) {
    const id = nummer(schoon(r.klant));
    const voornaam = schoon(r.voornaam) || schoon(r.klantnaam);
    if (!id || !voornaam) continue;
    klanten.push({
      id, voornaam, achternaam: schoon(r.achternaam), straat: schoon(r.straat), huisnummer: schoon(r.huisnummer),
      postcode: schoon(r.postcode).toUpperCase(), plaats: schoon(r.plaats), email: schoon(r.email), telefoon: schoon(r.telefoon),
      geboortedatum: datumIso(r.geboortedatum), opmerking: schoon(r.opmerking),
    });
  }

  // Assortiment → diensten met prijs
  const A = tabel(blad('Assortiment'), ['Omschrijving', 'Bedrag']) || [];
  const duurVan = new Map(bestaandeDiensten.map((d) => [naamSleutel(d.naam), d.duur]));
  const diensten = [];
  for (const r of A) {
    const naam = schoon(r.omschrijving), prijs = getal(r.bedrag);
    if (!naam || prijs == null) continue;
    if (diensten.some((d) => naamSleutel(d.naam) === naamSleutel(naam))) { waarschuwingen.push(`Dienst "${naam}" staat dubbel in het assortiment; alleen de eerste is overgenomen.`); continue; }
    const duur = duurVan.get(naamSleutel(naam));
    diensten.push({ naam, onderdeel: kiesUit(ONDS, schoon(r.onderdeel), EERSTE), prijs: round2(prijs), duur: duur ?? 0 });
  }
  const zonderDuur = diensten.filter((d) => !d.duur).map((d) => d.naam);
  if (zonderDuur.length) waarschuwingen.push(`${zonderDuur.length} dienst(en) zonder standaardduur (vul die in bij Assortiment): ${zonderDuur.join(', ')}.`);

  // Behandelingen
  const B = tabel(blad('Behandelingen'), ['Nr.', 'Klantnummer', 'Datum']) || [];
  const behandelingen = [];
  for (const r of B) {
    const datum = datumIso(r.datum), klant_id = nummer(schoon(r.klantnummer)), prijs = getal(r.prijsinclbtw);
    if (!datum || !klant_id || prijs == null) continue;
    if (!klanten.some((k) => k.id === klant_id)) { waarschuwingen.push(`Behandeling ${schoon(r.nr)}: klant ${schoon(r.klantnummer)} bestaat niet en is overgeslagen.`); continue; }
    const oms = schoon(r.dienstbehandeling);
    const d = diensten.find((x) => naamSleutel(x.naam) === naamSleutel(oms));
    const tijd = getal(r.tijduren);
    behandelingen.push({
      id: nummer(schoon(r.nr)), datum, klant_id, omschrijving: oms || 'Behandeling', dienst: d?.naam ?? null,
      onderdeel: kiesUit(ONDS, schoon(r.onderdeel), d?.onderdeel || EERSTE),
      duur: tijd ?? d?.duur ?? 0, prijs: round2(prijs), btw: round2(getal(r.btwbedragomzet) ?? 0),
    });
  }

  // Uitgaven
  const U = tabel(blad('Uitgaven'), ['Datum', 'Leverancier', 'Bedrag incl. btw']) || [];
  const uitgaven = [];
  for (const r of U) {
    const datum = datumIso(r.datum), bedrag = getal(r.bedraginclbtw);
    if (!datum || bedrag == null) continue;
    const bw = schoon(r.betaalwijze);
    uitgaven.push({
      datum, leverancier: schoon(r.leverancier), onderdeel: kiesUit(UITG, schoon(r.onderdeel), 'Algemeen'),
      categorie: kiesUit(CATEGORIEEN, schoon(r.categorie), 'Overig'), omschrijving: schoon(r.omschrijving),
      bedrag: round2(bedrag), btw: round2(getal(r.btwbedrag) ?? 0), betaalwijze: bw ? kiesUit(BETAALWIJZEN, bw, bw) : null,
    });
  }

  // Instellingen (tabblad met labels in kolom B en waarden in kolom C)
  const instellingen = {};
  const handelsnamen = {}; // onderdeel → {handelsnaam, ondertitel}
  const I = blad('Instellingen');
  if (I) {
    I.eachRow((row) => {
      const v = row.values, label = sleutel(schoon(v[2])), waarde = ruw(v[3]), extra = schoon(v[4]);
      const tekst = schoon(waarde);
      if (label.startsWith('handelsnaam') && extra) {
        const ond = kiesUit(ONDS, extra, null);
        if (!ond) return;
        const [naam, ...rest] = String(waarde ?? '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
        handelsnamen[ond] = { handelsnaam: naam || '', ondertitel: rest.join(' ') };
      }
      const map = { naameigenaar: 'eigenaar', straatenhuisnummer: 'adres', postcodeenplaats: 'postcode_plaats', email: 'email', telefoon: 'telefoon', bankrekening: 'iban', kvknummer: 'kvk', btwnummer: 'btw_nummer', btwregeling: 'btw_regeling' };
      if (map[label] && tekst !== '') instellingen[map[label]] = String(tekst);
      if (label === 'btwtarief' && getal(waarde) != null) instellingen.btw_tarief = String(getal(waarde));
      if (label.startsWith('belastingreserve') && getal(waarde) != null) instellingen.reserve_pct = String(getal(waarde));
    });
    // Excel haalt voorloopnullen weg bij getallen
    if (/^\d{9}$/.test(instellingen.telefoon || '')) instellingen.telefoon = '0' + instellingen.telefoon;
    if (/^\d{7}$/.test(instellingen.kvk || '')) instellingen.kvk = '0' + instellingen.kvk;
    if (instellingen.btw_regeling && !['KOR', 'BTW-plichtig'].includes(instellingen.btw_regeling)) delete instellingen.btw_regeling;
  }

  return { klanten, diensten, behandelingen, uitgaven, instellingen, handelsnamen, waarschuwingen };
}

/** Overschrijft de inhoud van de database met het voorstel uit leesExcel. Gebruikers en mailinstellingen blijven staan. */
export function overschrijf(db, data, vanaf) {
  db.exec('BEGIN');
  try {
    db.exec('DELETE FROM afspraken; UPDATE banktransacties SET status = \'open\', factuur_id = NULL, uitgave_id = NULL, opbrengst_id = NULL, behandeling_ids = NULL WHERE status IN (\'gekoppeld\', \'geboekt\'); DELETE FROM opbrengsten; DELETE FROM behandelingen; DELETE FROM facturen; DELETE FROM uitgaven; DELETE FROM prijzen; DELETE FROM diensten; DELETE FROM klanten;');
    db.exec("DELETE FROM sqlite_sequence WHERE name IN ('afspraken','behandelingen','facturen','uitgaven','diensten','klanten')");
    const k = db.prepare(`INSERT INTO klanten (id, voornaam, achternaam, straat, huisnummer, postcode, plaats, email, telefoon, geboortedatum, opmerking)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const x of data.klanten) k.run(x.id, x.voornaam, x.achternaam, x.straat, x.huisnummer, x.postcode, x.plaats, x.email, x.telefoon, x.geboortedatum, x.opmerking);
    const d = db.prepare('INSERT INTO diensten (naam, onderdeel, duur) VALUES (?, ?, ?)');
    const p = db.prepare('INSERT INTO prijzen (dienst_id, van, prijs) VALUES (?, ?, ?)');
    const ids = new Map();
    for (const x of data.diensten) { const r = d.run(x.naam, x.onderdeel, x.duur); ids.set(x.naam, r.lastInsertRowid); p.run(r.lastInsertRowid, vanaf, x.prijs); }
    const btwTarief = Number(data.instellingen.btw_tarief ?? 0.21);
    const b = db.prepare('INSERT INTO behandelingen (id, datum, klant_id, dienst_id, omschrijving, onderdeel, duur, prijs, btw_tarief, btw) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    for (const x of data.behandelingen) b.run(x.id, x.datum, x.klant_id, x.dienst ? ids.get(x.dienst) : null, x.omschrijving, x.onderdeel, x.duur, x.prijs, x.btw ? btwTarief : 0, x.btw);
    const u = db.prepare('INSERT INTO uitgaven (datum, leverancier, onderdeel, categorie, omschrijving, bedrag, btw_tarief, btw, betaalwijze) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
    for (const x of data.uitgaven) u.run(x.datum, x.leverancier, x.onderdeel, x.categorie, x.omschrijving, x.bedrag, x.btw ? btwTarief : 0, x.btw, x.betaalwijze);
    const i = db.prepare('INSERT INTO instellingen (sleutel, waarde) VALUES (?, ?) ON CONFLICT(sleutel) DO UPDATE SET waarde = excluded.waarde');
    for (const [s, w] of Object.entries(data.instellingen)) i.run(s, w);
    const o = db.prepare('UPDATE onderdelen SET handelsnaam = ?, ondertitel = ? WHERE naam = ?');
    for (const [naam, h] of Object.entries(data.handelsnamen || {})) o.run(h.handelsnaam, h.ondertitel, naam);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

