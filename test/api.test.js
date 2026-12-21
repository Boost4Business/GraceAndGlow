import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';

let server, base, cookie = '', dir;
const api = async (method, url, body) => {
  const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
  const ct = r.headers.get('content-type') || '';
  return { status: r.status, body: ct.includes('json') ? await r.json() : await r.arrayBuffer(), headers: r.headers };
};

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gg-'));
  const app = createApp({ dataDir: dir, wachtwoord: 'geheim', profiel: 'grace-and-glow' });
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('zonder login geen toegang, met fout wachtwoord ook niet', async () => {
  assert.equal((await api('GET', '/api/klanten')).status, 401);
  assert.equal((await api('POST', '/api/login', { gebruikersnaam: 'beheerder', wachtwoord: 'fout' })).status, 401);
  const r = await api('POST', '/api/login', { gebruikersnaam: 'beheerder', wachtwoord: 'geheim' });
  assert.equal(r.status, 200);
  cookie = r.headers.get('set-cookie').split(';')[0];
  assert.equal((await api('GET', '/api/klanten')).status, 200);
});

test('volledige flow: klant, prijswijziging, behandeling, factuur, betaling', async () => {
  const k = (await api('POST', '/api/klanten', { voornaam: 'Donald', achternaam: 'Duck', email: 'klant@voorbeeld.nl' })).body;
  assert.equal(k.nummer, 'K001');
  const diensten = (await api('GET', '/api/diensten')).body;
  assert.equal(diensten.length, 9);
  const biab = diensten.find((d) => d.naam === 'BiaB Naturel');
  // prijswijziging per 1 juli
  const na = (await api('POST', `/api/diensten/${biab.id}/prijzen`, { van: '2026-07-01', prijs: 45 })).body;
  assert.equal(na.prijzen[0].tot, '2026-06-30');
  // behandeling in mei krijgt oude prijs, in augustus nieuwe
  const mei = (await api('POST', '/api/behandelingen', { datum: '2026-05-10', klant_id: k.id, regels: [{ dienst_id: biab.id }] })).body;
  assert.equal(mei.behandelingen[0].prijs, 42.5);
  const nailart = diensten.find((d) => d.naam === 'Nailart 4 nagels');
  const aug = (await api('POST', '/api/behandelingen', { datum: '2026-08-03', klant_id: k.id, factureren: true, regels: [{ dienst_id: biab.id }, { dienst_id: nailart.id }] })).body;
  assert.equal(aug.behandelingen[0].prijs, 45);
  assert.equal(aug.facturen.length, 1, 'twee behandelingen op één factuur');
  const f = (await api('GET', `/api/facturen/${aug.facturen[0].id}`)).body;
  assert.equal(f.nummer, '2026-0001');
  assert.equal(f.totaal, 49);
  assert.equal(f.regels.length, 2);
  // prijswijziging met terugwerkende kracht verandert vastgelegde behandeling niet
  await api('POST', `/api/diensten/${biab.id}/prijzen`, { van: '2026-08-01', prijs: 99 });
  assert.equal((await api('GET', `/api/facturen/${f.id}`)).body.totaal, 49);
  // pdf
  const pdf = await api('GET', `/api/facturen/${f.id}/pdf`);
  assert.equal(pdf.status, 200);
  assert.equal(Buffer.from(pdf.body).subarray(0, 4).toString(), '%PDF');
  // betalen, daarna niet meer wijzigbaar
  await api('POST', `/api/facturen/${f.id}/status`, { status: 'betaald', betaalwijze: 'Pin' });
  assert.equal((await api('PUT', `/api/behandelingen/${aug.behandelingen[0].id}`, { prijs: 1 })).status, 409);
  assert.equal((await api('DELETE', `/api/facturen/${f.id}`)).status, 409);
  // opmerking van de behandelaar blijft te wijzigen, ook op een betaalde factuur, en komt niet op de factuur
  const opm = await api('PUT', `/api/behandelingen/${aug.behandelingen[0].id}/opmerking`, { opmerking: 'OPI Bubble Bath, topcoat' });
  assert.equal(opm.status, 200);
  assert.equal(opm.body.opmerking, 'OPI Bubble Bath, topcoat');
  assert.equal(opm.body.prijs, aug.behandelingen[0].prijs);
  assert.equal((await api('GET', '/api/behandelingen?q=Bubble')).body.length, 1);
  // tweede factuur krijgt volgend nummer
  const f2 = (await api('POST', '/api/facturen', { behandeling_ids: [mei.behandelingen[0].id], datum: '2026-05-10' })).body;
  assert.equal(f2[0].nummer, '2026-0002');
  // conceptfactuur verwijderen maakt behandeling weer vrij
  assert.equal((await api('DELETE', `/api/facturen/${f2[0].id}`)).status, 200);
  const open = (await api('GET', '/api/behandelingen?open=1')).body;
  assert.equal(open.length, 1);
});

test('geplande prijs kan worden verwijderd, oude niet', async () => {
  const d = (await api('GET', '/api/diensten')).body[0];
  await api('POST', `/api/diensten/${d.id}/prijzen`, { van: '2099-01-01', prijs: 60 });
  assert.equal((await api('DELETE', `/api/diensten/${d.id}/prijzen/2099-01-01`)).status, 200);
  assert.equal((await api('DELETE', `/api/diensten/${d.id}/prijzen/2026-01-01`)).status, 400);
});

test('btw-plichtig: btw wordt vastgelegd en blijft bij wisselen naar KOR', async () => {
  await api('PUT', '/api/instellingen', { btw_regeling: 'BTW-plichtig' });
  const k = (await api('GET', '/api/klanten')).body[0];
  const d = (await api('GET', '/api/diensten')).body.find((x) => x.naam === 'Verwijderen oud product');
  const b = (await api('POST', '/api/behandelingen', { datum: '2026-09-01', klant_id: k.id, regels: [{ dienst_id: d.id, prijs: 121 }] })).body.behandelingen[0];
  assert.equal(b.btw, 21);
  await api('PUT', '/api/instellingen', { btw_regeling: 'KOR' });
  const lijst = (await api('GET', '/api/behandelingen')).body;
  assert.equal(lijst.find((x) => x.id === b.id).btw, 21);
});

test('dashboard en export', async () => {
  const u = await api('POST', '/api/uitgaven', { datum: '2026-09-03', leverancier: 'MooieSpullen.nl', onderdeel: 'Nagelstyling', categorie: 'Producten', bedrag: '10', betaalwijze: 'Bank' });
  assert.equal(u.status, 201);
  const d = (await api('GET', '/api/dashboard?jaar=2026')).body;
  assert.ok(d.totaal.omzet > 0);
  assert.equal(d.maanden.length, 12);
  const e = await api('GET', '/api/export/behandelingen.csv');
  assert.equal(e.status, 200);
  assert.match(Buffer.from(e.body).toString(), /nummer;datum;klant/);
});

test('validatie geeft nette fouten', async () => {
  assert.equal((await api('POST', '/api/klanten', { achternaam: 'x' })).status, 400);
  assert.equal((await api('POST', '/api/behandelingen', { datum: '2026-13-01', klant_id: 1, regels: [] })).status, 400);
});

test('mailinstellingen: wachtwoord nooit terug, nette fout bij onbereikbare server', async () => {
  assert.equal((await api('POST', '/api/mail/test', {})).status, 400);
  const s = (await api('PUT', '/api/instellingen', { smtp_provider: 'anders', smtp_host: '127.0.0.1', smtp_port: '1', smtp_from: 'a@voorbeeld.nl', smtp_user: 'a@voorbeeld.nl', smtp_pass: 'geheim123' })).body;
  assert.equal(s.smtp_pass, undefined);
  assert.equal(s.smtp_pass_ingesteld, true);
  // leeg wachtwoord laat bestaand wachtwoord staan
  assert.equal((await api('PUT', '/api/instellingen', { smtp_pass: '' })).body.smtp_pass_ingesteld, true);
  assert.equal((await api('GET', '/api/me')).body.mail, true);
  assert.equal((await api('GET', '/api/me')).body.gebruiker, 'Beheerder');
  const r = await api('POST', '/api/mail/test', {});
  assert.equal(r.status, 502);
  assert.match(r.body.fout, /Geen verbinding met de mailserver/);
  assert.equal((await api('PUT', '/api/instellingen', { smtp_port: 'abc' })).status, 400);
});

test('prijzen aanpassen met percentage: voorbeeld slaat niets op, daarna wel', async () => {
  const voor = (await api('GET', '/api/diensten')).body;
  const v = (await api('POST', '/api/diensten/prijzen-procent', { pct: 5, afronding: 0.5, van: '2028-01-01', onderdeel: 'Nagelstyling', voorbeeld: true })).body;
  assert.ok(v.diensten.length > 0);
  for (const r of v.diensten) assert.equal(Math.round(r.nieuw * 2), r.nieuw * 2);
  assert.deepEqual((await api('GET', '/api/diensten')).body, voor);
  const r = await api('POST', '/api/diensten/prijzen-procent', { pct: 5, afronding: 0.5, van: '2028-01-01', onderdeel: 'Nagelstyling' });
  assert.equal(r.status, 200);
  const na = (await api('GET', '/api/diensten')).body;
  const d = na.find((x) => x.id === v.diensten[0].id);
  assert.equal(d.prijzen.at(-1).van, '2028-01-01');
  assert.equal(d.prijzen.at(-1).prijs, v.diensten[0].nieuw);
  assert.equal((await api('POST', '/api/diensten/prijzen-procent', { pct: 5, afronding: 0.3, van: '2028-01-01' })).status, 400);
});

test('gebruikers: aanmaken met initieel wachtwoord, verplicht wijzigen, rollen', async () => {
  const beheer = cookie;
  const login = async (gebruikersnaam, wachtwoord) => {
    const r = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ gebruikersnaam, wachtwoord }) });
    return { status: r.status, cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
  };
  assert.equal((await api('POST', '/api/gebruikers', { naam: 'Almiralda Bijker', gebruikersnaam: 'almiralda', wachtwoord: 'kort' })).status, 400);
  const g = (await api('POST', '/api/gebruikers', { naam: 'Almiralda Bijker', gebruikersnaam: 'Almiralda', wachtwoord: 'welkom123' })).body;
  assert.equal(g.gebruikersnaam, 'almiralda'); assert.equal(g.moet_wijzigen, 1); assert.equal(g.wachtwoord, undefined);
  assert.equal((await api('POST', '/api/gebruikers', { naam: 'X', gebruikersnaam: 'almiralda', wachtwoord: 'welkom123' })).status, 400);
  // inloggen met initieel wachtwoord: alleen /me en wachtwoord wijzigen
  const a = await login('almiralda', 'welkom123');
  assert.equal(a.status, 200);
  cookie = a.cookie;
  const me = (await api('GET', '/api/me')).body;
  assert.equal(me.gebruiker, 'Almiralda'); assert.equal(me.ik.moet_wijzigen, true); assert.equal(me.ik.rol, 'gebruiker');
  assert.equal((await api('GET', '/api/klanten')).status, 403);
  assert.equal((await api('POST', '/api/wachtwoord', { huidig: 'fout', nieuw: 'nieuwgeheim1' })).status, 400);
  assert.equal((await api('POST', '/api/wachtwoord', { huidig: 'welkom123', nieuw: 'nieuwgeheim1' })).status, 200);
  assert.equal((await api('GET', '/api/klanten')).status, 200);
  assert.equal((await api('GET', '/api/gebruikers')).status, 403);
  assert.equal((await login('almiralda', 'welkom123')).status, 401);
  assert.equal((await login('almiralda', 'nieuwgeheim1')).status, 200);
  // beheerder: reset, inactief, laatste beheerder blijft
  cookie = beheer;
  const lijst = (await api('GET', '/api/gebruikers')).body;
  const bh = lijst.find((x) => x.gebruikersnaam === 'beheerder');
  assert.equal((await api('PUT', '/api/gebruikers/' + bh.id, { rol: 'gebruiker' })).status, 400);
  assert.equal((await api('POST', `/api/gebruikers/${g.id}/wachtwoord`, { wachtwoord: 'opnieuw123' })).status, 200);
  assert.equal((await login('almiralda', 'nieuwgeheim1')).status, 401);
  assert.equal((await api('PUT', '/api/gebruikers/' + g.id, { actief: false })).status, 200);
  assert.equal((await login('almiralda', 'opnieuw123')).status, 401);
});

test('importeren uit Excel: eerst voorbeeld, dan back-up en overschrijven', async () => {
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  const k = wb.addWorksheet('Klanten');
  k.addRow(['Klantenbestand']); k.addRow([]);
  k.addRow(['Klant#', 'Klantnaam', 'Voornaam', 'Achternaam', 'Straat', 'Huisnummer', 'Postcode', 'Plaats', 'E-mail', 'Telefoon', 'Geboorte-datum', 'Opmerking']);
  k.addRow(['K001', 'Test Klant', 'Test', 'Klant', 'Straat', '1', '1234ab', 'Plaats', ' ', ' ', new Date(Date.UTC(1980, 0, 2)), 'biab']);
  k.addRow(['K007', 'Twee Klant', 'Twee', 'Klant']);
  const b = wb.addWorksheet('Behandelingen');
  b.addRow(['Nr.', 'Klantnummer', 'Datum', 'Klantnaam', 'Onderdeel', 'Dienst / behandeling', 'Tijd (uren)', 'Prijs incl. btw', 'Btw bedrag omzet', 'Omzet excl. btw']);
  b.addRow(['B001', 'K001', new Date(Date.UTC(2026, 8, 24)), 'Test Klant', 'Nagelstyling', 'BiaB met kleur  ', ' ', 52.5, 0, 52.5]);
  b.addRow(['B002', 'K007', new Date(Date.UTC(2026, 9, 1)), 'Twee Klant', 'Nagelstyling', 'Nieuw ding', 1.5, 10, 0, 10]);
  b.addRow([null, null, null, ' ', null, null, null, 0, 0, 0]);
  const u = wb.addWorksheet('Uitgaven');
  u.addRow(['Datum', 'Leverancier', 'Onderdeel', 'Categorie', 'Omschrijving', 'Bedrag incl. btw', 'Betaalwijze', 'Btw-bedrag', 'Bedrag excl. btw']);
  u.addRow([new Date(Date.UTC(2026, 1, 16)), 'Lev', 'Coaching', 'Opleiding', 'cursus', 665.5, 'Bank', 0, 665.5]);
  const a = wb.addWorksheet('Assortiment');
  a.addRow(['Omschrijving', 'Bedrag']); a.addRow(['BiaB met kleur  ', 52.5]); a.addRow(['Nieuw ding', 10]);
  const i = wb.addWorksheet('Instellingen');
  i.addRow([null, 'Handelsnaam 2', 'de kleurencoach \npraktijk voor kleuradviezen', 'Kleuradvies']);
  i.addRow([null, 'KvK-nummer', 8172734]); i.addRow([null, 'Telefoon', 612345678]);
  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  const stuur = async (q) => {
    const fd = new FormData(); fd.append('bestand', new Blob([buf]), 'test.xlsx');
    const r = await fetch(base + '/api/import/excel' + q, { method: 'POST', headers: { cookie }, body: fd });
    return { status: r.status, body: await r.json() };
  };
  const v = await stuur('');
  assert.equal(v.status, 200, JSON.stringify(v.body));
  assert.equal(v.body.voorbeeld, true);
  assert.deepEqual([v.body.klanten, v.body.behandelingen, v.body.uitgaven, v.body.diensten], [2, 2, 1, 2]);
  assert.ok(v.body.nu.klanten > 0);
  const r = await stuur('?bevestig=1');
  assert.equal(r.status, 200);
  assert.ok(fs.existsSync(path.join(dir, 'backups', r.body.backup)));
  const kl = (await api('GET', '/api/klanten')).body;
  assert.deepEqual(kl.map((x) => x.nummer).sort(), ['K001', 'K007']);
  const beh = (await api('GET', '/api/behandelingen')).body;
  assert.equal(beh.length, 2);
  assert.equal(beh.find((x) => x.id === 1).duur, 2); // duur van bestaande dienst met dezelfde naam
  assert.equal((await api('GET', '/api/facturen')).body.length, 0);
  const inst = (await api('GET', '/api/instellingen')).body;
  const ka = (await api('GET', '/api/onderdelen')).body.find((o) => o.naam === 'Kleuradvies');
  assert.equal(ka.handelsnaam, 'de kleurencoach'); assert.equal(ka.ondertitel, 'praktijk voor kleuradviezen');
  assert.equal(inst.kvk, '08172734'); assert.equal(inst.telefoon, '0612345678');
  assert.equal((await api('GET', '/api/gebruikers')).status, 200); // gebruikers blijven
});

test('agenda: plannen, overlap, verzetten, annuleren en afronden tot behandeling', async () => {
  const k = (await api('POST', '/api/klanten', { voornaam: 'Katrien', achternaam: 'Duck', email: 'katrien@voorbeeld.nl' })).body;
  const d = (await api('GET', '/api/diensten')).body.filter((x) => x.actief);
  const a = await api('POST', '/api/afspraken', { datum: '2026-12-09', begin: '10:00', klant_id: k.id, diensten: [d[0].id] });
  assert.equal(a.status, 201, JSON.stringify(a.body));
  assert.equal(a.body.status, 'gepland');
  assert.ok(a.body.eind > '10:00');
  assert.deepEqual(a.body.overlap, []);
  const b = (await api('POST', '/api/afspraken', { datum: '2026-12-09', begin: '10:15', eind: '11:00', klant_id: k.id, diensten: [d[0].id] })).body;
  assert.equal(b.overlap.length, 1, 'overlap wordt gemeld maar opslaan mag');
  assert.equal((await api('POST', '/api/afspraken', { datum: '2026-12-09', begin: '25:00', klant_id: k.id, diensten: [d[0].id] })).status, 400);
  assert.equal((await api('POST', '/api/afspraken', { datum: '2026-12-09', begin: '12:00', eind: '11:00', klant_id: k.id, diensten: [d[0].id] })).status, 400);
  const week = (await api('GET', '/api/afspraken?van=2026-12-07&tot=2026-12-13')).body;
  assert.equal(week.length, 2);
  // mailtekst met datum en handelsnaam
  const m = (await api('GET', `/api/afspraken/${a.body.id}/mailtekst`)).body;
  assert.equal(m.aan, 'katrien@voorbeeld.nl');
  assert.match(m.tekst, /woensdag 9 december 2026/);
  // verzetten verhoogt het volgnummer
  const v = (await api('PUT', `/api/afspraken/${a.body.id}`, { datum: '2026-12-10', begin: '13:00', klant_id: k.id, diensten: [d[0].id] })).body;
  assert.equal(v.volgnummer, 1);
  // annuleren en verwijderen
  assert.equal((await api('POST', `/api/afspraken/${b.id}/annuleren`)).body.status, 'geannuleerd');
  assert.equal((await api('DELETE', `/api/afspraken/${b.id}`)).status, 200);
  // afronden: behandeling tegen de prijs van die dag, met factuur
  const r = await api('POST', `/api/afspraken/${a.body.id}/afronden`, { factureren: true, opmerking: 'Gellak rood 12' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.afspraak.status, 'afgerond');
  assert.equal(r.body.behandelingen[0].opmerking, 'Gellak rood 12');
  assert.equal(r.body.behandelingen[0].datum, '2026-12-10');
  assert.equal(r.body.behandelingen[0].prijs, d[0].huidige_prijs);
  assert.equal(r.body.facturen.length, 1);
  assert.equal((await api('POST', `/api/afspraken/${a.body.id}/afronden`)).status, 409);
  // klant zonder behandelingen maar met afspraak kan gewoon weg
  const k2 = (await api('POST', '/api/klanten', { voornaam: 'Guus' })).body;
  await api('POST', '/api/afspraken', { datum: '2026-12-11', begin: '09:00', klant_id: k2.id, diensten: [d[0].id] });
  assert.equal((await api('DELETE', `/api/klanten/${k2.id}`)).body.verwijderd, true);
});

test('modules per medewerker: menu en server volgen wat aan staat', async () => {
  const beheer = cookie;
  const login = async (gebruikersnaam, wachtwoord) => {
    const r = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ gebruikersnaam, wachtwoord }) });
    return (r.headers.get('set-cookie') || '').split(';')[0];
  };
  const g = (await api('POST', '/api/gebruikers', { naam: 'Mia', gebruikersnaam: 'mia', wachtwoord: 'welkom123', modules: ['agenda', 'onzin'] })).body;
  assert.equal(g.modules, '["agenda"]');
  cookie = await login('mia', 'welkom123');
  await api('POST', '/api/wachtwoord', { huidig: 'welkom123', nieuw: 'eigengeheim1' });
  assert.deepEqual((await api('GET', '/api/me')).body.modules, ['agenda']);
  assert.equal((await api('GET', '/api/afspraken')).status, 200);
  assert.equal((await api('GET', '/api/klanten')).status, 200, 'klanten kiezen mag vanuit de agenda');
  assert.equal((await api('GET', '/api/diensten')).status, 200);
  assert.equal((await api('PUT', '/api/klanten/1', { voornaam: 'X' })).status, 403);
  assert.equal((await api('GET', '/api/dashboard')).status, 403);
  assert.equal((await api('GET', '/api/facturen')).status, 403);
  assert.equal((await api('GET', '/api/uitgaven')).status, 403);
  assert.equal((await api('GET', '/api/export/uitgaven.csv')).status, 403);
  assert.equal((await api('PUT', '/api/instellingen', { eigenaar: 'X' })).status, 403);
  // module voor de hele praktijk uit: ook de beheerder ziet hem niet meer
  cookie = beheer;
  await api('PUT', '/api/instellingen', { modules_uit: 'agenda,instellingen' });
  assert.equal((await api('GET', '/api/afspraken')).status, 403);
  assert.ok((await api('GET', '/api/me')).body.modules.includes('instellingen'), 'instellingen kan niet uit');
  await api('PUT', '/api/instellingen', { modules_uit: '' });
  await api('PUT', '/api/gebruikers/' + g.id, { modules: null });
  assert.equal((await api('GET', '/api/gebruikers')).body.find((x) => x.id === g.id).modules, null);
});

test('onderdelen: toevoegen, hernoemen met historie, logo, niet weg als gebruikt', async () => {
  const L = (await api('GET', '/api/onderdelen')).body;
  assert.deepEqual(L.map((o) => o.naam), ['Nagelstyling', 'Kleuradvies', 'Coaching']);
  const n = (await api('POST', '/api/onderdelen', { naam: 'Massage', handelsnaam: 'Rust & Zo' })).body;
  assert.equal(n.gebruikt, 0);
  assert.equal((await api('POST', '/api/onderdelen', { naam: 'algemeen' })).status, 400);
  const d = (await api('POST', '/api/diensten', { naam: 'Ontspanningsmassage', onderdeel: 'Massage', duur: 1, prijs: 60, van: '2026-01-01' }));
  assert.equal(d.status, 201, JSON.stringify(d.body));
  assert.equal((await api('PUT', `/api/onderdelen/${n.id}`, { naam: 'Massages' })).status, 200);
  assert.equal((await api('GET', '/api/diensten')).body.find((x) => x.naam === 'Ontspanningsmassage').onderdeel, 'Massages');
  assert.equal((await api('DELETE', `/api/onderdelen/${n.id}`)).status, 409);
  // logo: alleen PNG of JPG
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000100ffff03000006000557bfabd40000000049454e44ae426082', 'hex');
  const stuur = async (buf, naam) => { const fd = new FormData(); fd.append('logo', new Blob([buf]), naam); const r = await fetch(`${base}/api/onderdelen/${n.id}/logo`, { method: 'POST', headers: { cookie }, body: fd }); return { status: r.status, body: await r.json() }; };
  assert.equal((await stuur(Buffer.from('<svg/>'), 'x.svg')).status, 400);
  const met = await stuur(png, 'logo.png');
  assert.equal(met.status, 200);
  assert.match(met.body.logo, /^\/logo\/logo-\d+-[0-9a-f]+\.png$/);
  assert.equal((await fetch(base + met.body.logo)).status, 200, 'logo is openbaar voor het inlogscherm');
  assert.ok((await api('GET', '/api/merk')).body.namen.some((m) => m.naam === 'Rust & Zo' && m.logo));
});

test('btw-aangifte: rubrieken, afronding en factuur- of kasstelsel', async () => {
  await api('PUT', '/api/instellingen', { btw_regeling: 'BTW-plichtig', btw_tarief: '0.21' });
  const k = (await api('POST', '/api/klanten', { voornaam: 'Btw', achternaam: 'Klant' })).body;
  const d = (await api('GET', '/api/diensten')).body.find((x) => x.actief);
  // los afgerekend (zonder factuur) en een factuur die pas in een volgend kwartaal wordt betaald
  await api('POST', '/api/behandelingen', { datum: '2027-02-10', klant_id: k.id, regels: [{ dienst_id: d.id, prijs: 121 }] });
  const f = (await api('POST', '/api/behandelingen', { datum: '2027-03-20', klant_id: k.id, factureren: true, regels: [{ dienst_id: d.id, prijs: 60.5 }] })).body.facturen[0];
  await api('POST', `/api/facturen/${f.id}/status`, { status: 'betaald', betaalwijze: 'Bank', betaald_op: '2027-04-02' });
  await api('POST', '/api/uitgaven', { datum: '2027-01-15', leverancier: 'Groothandel', onderdeel: 'Algemeen', categorie: 'Producten', bedrag: 24.2, btw: 4.2 });
  const fac = (await api('GET', '/api/btw?van=2027-01-01&tot=2027-03-31&stelsel=factuur')).body;
  const r1a = fac.rubrieken.find((r) => r.code === '1a');
  assert.deepEqual([r1a.exact.omzet, r1a.exact.btw], [150, 31.5]);
  assert.deepEqual([r1a.omzet, r1a.btw], [150, 31], 'btw naar beneden afgerond');
  assert.equal(fac['5b'], 5, 'voorbelasting naar boven afgerond');
  assert.equal(fac['5g'], 26);
  const kas = (await api('GET', '/api/btw?van=2027-01-01&tot=2027-03-31&stelsel=kas')).body;
  assert.equal(kas.rubrieken.find((r) => r.code === '1a').exact.omzet, 100, 'onbetaalde factuur telt bij kasstelsel nog niet');
  const q2 = (await api('GET', '/api/btw?van=2027-04-01&tot=2027-06-30&stelsel=kas')).body;
  assert.equal(q2.rubrieken.find((r) => r.code === '1a').exact.omzet, 50);
  assert.equal(fac.kor, false);
  await api('PUT', '/api/instellingen', { btw_regeling: 'KOR' });
});

test('inkoopfactuur uit PDF: voorstel, bon blijft bewaard, dubbel gemeld', async () => {
  const { maakVoorbeeldfactuur } = await import('./voorbeeldfactuur.js');
  const pdf = await maakVoorbeeldfactuur();
  const fd = new FormData(); fd.append('bon', new Blob([pdf], { type: 'application/pdf' }), 'factuur.pdf');
  const r = await (await fetch(base + '/api/uitgaven/herken', { method: 'POST', headers: { cookie }, body: fd })).json();
  assert.equal(r.tekst, true);
  assert.deepEqual(
    [r.voorstel.leverancier, r.voorstel.datum, r.voorstel.factuurnummer, r.voorstel.bedrag, r.voorstel.btw],
    ['NailSupplies Nederland B.V.', '2026-12-03', 'NS-2026-04817', 91.36, 15.86]);
  const u = (await api('POST', '/api/uitgaven', { ...r.voorstel, onderdeel: 'Nagelstyling', bon_bestand: r.bon_bestand, bon_naam: r.bon_naam })).body;
  assert.equal(u.bon_bestand, r.bon_bestand); assert.equal(u.btw, 15.86); assert.equal(u.dubbel, false);
  assert.equal((await api('GET', `/api/uitgaven/${u.id}/bon`)).status, 200);
  // tweede keer dezelfde factuur: herkend als dubbel, leverancier en indeling als de vorige
  const fd2 = new FormData(); fd2.append('bon', new Blob([pdf], { type: 'application/pdf' }), 'factuur.pdf');
  const r2 = await (await fetch(base + '/api/uitgaven/herken', { method: 'POST', headers: { cookie }, body: fd2 })).json();
  assert.equal(r2.dubbel, true); assert.equal(r2.voorstel.onderdeel, 'Nagelstyling');
  // een bon die al bij een uitgave hoort kan niet nog eens gekoppeld worden
  const u2 = (await api('POST', '/api/uitgaven', { ...r.voorstel, onderdeel: 'Algemeen', bon_bestand: r.bon_bestand })).body;
  assert.equal(u2.bon_bestand, null);
});

test('bank: afschrift inlezen, dubbel overslaan, voorstellen koppelen, boeken en ongedaan maken', async () => {
  const k = (await api('POST', '/api/klanten', { voornaam: 'Bank', achternaam: 'Klantje' })).body;
  const d = (await api('GET', '/api/diensten')).body.find((x) => x.actief);
  const f = (await api('POST', '/api/behandelingen', { datum: '2027-05-02', klant_id: k.id, factureren: true, regels: [{ dienst_id: d.id, prijs: 47.5 }] })).body.facturen[0];
  const u = (await api('POST', '/api/uitgaven', { datum: '2027-05-01', leverancier: 'Nagelgroothandel', factuurnummer: 'NG-778', onderdeel: 'Algemeen', categorie: 'Producten', bedrag: 91.36 })).body;
  const camt = `<?xml version="1.0"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt><Stmt><Acct><Id><IBAN>NL11INGB0001234567</IBAN></Id></Acct>
    <Ntry><Amt Ccy="EUR">91.36</Amt><CdtDbtInd>DBIT</CdtDbtInd><BookgDt><Dt>2027-05-04</Dt></BookgDt><NtryDtls><TxDtls><RltdPties><Cdtr><Nm>Nagelgroothandel BV</Nm></Cdtr></RltdPties><RmtInf><Ustrd>NG-778</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry>
    <Ntry><Amt Ccy="EUR">47.50</Amt><CdtDbtInd>CRDT</CdtDbtInd><BookgDt><Dt>2027-05-06</Dt></BookgDt><NtryDtls><TxDtls><RltdPties><Dbtr><Nm>B. Klantje</Nm></Dbtr></RltdPties><RmtInf><Ustrd>Factuur ${f.nummer}</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry>
    <Ntry><Amt Ccy="EUR">12.35</Amt><CdtDbtInd>DBIT</CdtDbtInd><BookgDt><Dt>2027-05-07</Dt></BookgDt><NtryDtls><TxDtls><RltdPties><Cdtr><Nm>Drogist</Nm></Cdtr></RltdPties></TxDtls></NtryDtls></Ntry>
    <Ntry><Amt Ccy="EUR">250.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><BookgDt><Dt>2027-05-08</Dt></BookgDt><NtryDtls><TxDtls><RltdPties><Dbtr><Nm>Gemeente</Nm></Dbtr></RltdPties><RmtInf><Ustrd>Workshop</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry>
    </Stmt></BkToCstmrStmt></Document>`;
  const stuur = async (q = '') => { const fd = new FormData(); fd.append('bestand', new Blob([camt]), 'afschrift.xml'); return (await fetch(`${base}/api/bank/import${q}`, { method: 'POST', headers: { cookie }, body: fd })).json(); };
  const r1 = await stuur();
  assert.deepEqual([r1.formaat, r1.nieuw], ['CAMT.053', 4]);
  assert.equal((await stuur()).nieuw, 0, 'tweede keer inlezen: niets dubbel');
  const L = (await api('GET', '/api/bank?status=open')).body.transacties;
  const ontv = L.find((t) => t.bedrag === 47.5), bet = L.find((t) => t.bedrag === -91.36);
  assert.deepEqual([ontv.voorstel.soort, ontv.voorstel.id, ontv.voorstel.zeker], ['factuur', f.id, true]);
  assert.deepEqual([bet.voorstel.soort, bet.voorstel.id, bet.voorstel.zeker], ['uitgave', u.id, true]);
  assert.equal((await api('POST', '/api/bank/auto')).body.gekoppeld, 2);
  const fac = (await api('GET', `/api/facturen/${f.id}`)).body;
  assert.deepEqual([fac.status, fac.betaald_op, fac.betaalwijze], ['betaald', '2027-05-06', 'Bank']);
  // kostenboeking en opbrengstboeking
  const kosten = L.find((t) => t.bedrag === -12.35), opbr = L.find((t) => t.bedrag === 250);
  const kb = (await api('POST', `/api/bank/${kosten.id}/koppel`, { soort: 'kosten', onderdeel: 'Algemeen', categorie: 'Producten' })).body;
  assert.equal(kb.status, 'geboekt');
  assert.equal((await api('GET', '/api/uitgaven')).body.find((x) => x.id === kb.uitgave_id).bedrag, 12.35);
  assert.equal((await api('POST', `/api/bank/${opbr.id}/koppel`, { soort: 'kosten' })).status, 400);
  const ob = (await api('POST', `/api/bank/${opbr.id}/koppel`, { soort: 'opbrengst', onderdeel: 'Coaching', omschrijving: 'Workshop gemeente', btw_tarief: 0.21 })).body;
  assert.equal(ob.status, 'geboekt');
  const btw = (await api('GET', '/api/btw?van=2027-05-01&tot=2027-05-31&stelsel=kas')).body;
  assert.equal(btw.specificatie.omzet.some((o) => o.factuur_nummer === 'overige opbrengst'), true);
  // ongedaan maken: factuur weer openstaand, geboekte uitgave weg
  await api('POST', `/api/bank/${ontv.id}/ontkoppel`);
  assert.equal((await api('GET', `/api/facturen/${f.id}`)).body.status, 'verzonden');
  await api('POST', `/api/bank/${kosten.id}/ontkoppel`);
  assert.equal((await api('GET', '/api/uitgaven')).body.some((x) => x.id === kb.uitgave_id), false);
  // ontvangst koppelen aan behandeling zonder factuur
  const los = (await api('POST', '/api/behandelingen', { datum: '2027-05-06', klant_id: k.id, regels: [{ dienst_id: d.id, prijs: 47.5 }] })).body.behandelingen[0];
  const kand = (await api('GET', `/api/bank/${ontv.id}/kandidaten`)).body;
  assert.ok(kand.behandelingen.some((b) => b.id === los.id));
  assert.equal((await api('POST', `/api/bank/${ontv.id}/koppel`, { soort: 'behandelingen', ids: [los.id] })).body.status, 'gekoppeld');
  const zoek = async () => (await api('GET', `/api/behandelingen?klant=${k.id}`)).body.find((b) => b.id === los.id);
  assert.deepEqual([(await zoek()).betaald_op, (await zoek()).betaalwijze], ['2027-05-06', 'Bank'], 'bankkoppeling zet het betaald-vinkje');
  await api('POST', `/api/bank/${ontv.id}/ontkoppel`);
  assert.equal((await zoek()).betaald_op, null, 'ontkoppelen haalt het vinkje van de bank weer weg');
});

test('betaald-vinkje bij behandeling zonder factuur (Tikkie), filter en kasstelsel', async () => {
  await api('PUT', '/api/instellingen', { btw_regeling: 'BTW-plichtig', btw_tarief: '0.21' });
  const k = (await api('POST', '/api/klanten', { voornaam: 'Tik', achternaam: 'Kie' })).body;
  const d = (await api('GET', '/api/diensten')).body.find((x) => x.actief);
  const b1 = (await api('POST', '/api/behandelingen', { datum: '2028-03-30', klant_id: k.id, regels: [{ dienst_id: d.id, prijs: 121 }], betaald: { betaalwijze: 'Tikkie', betaald_op: '2028-04-01' } })).body.behandelingen[0];
  assert.deepEqual([b1.betaald_op, b1.betaalwijze], ['2028-04-01', 'Tikkie']);
  const b2 = (await api('POST', '/api/behandelingen', { datum: '2028-03-30', klant_id: k.id, regels: [{ dienst_id: d.id, prijs: 60.5 }] })).body.behandelingen[0];
  assert.equal(b2.betaald_op, null);
  const onb = (await api('GET', `/api/behandelingen?klant=${k.id}&betaald=0`)).body;
  assert.deepEqual(onb.map((b) => b.id), [b2.id]);
  // later aanvinken, standaard Tikkie op de behandeldatum; uitvinken kan ook
  let r = (await api('PUT', `/api/behandelingen/${b2.id}`, { betaald: true })).body;
  assert.deepEqual([r.betaald_op, r.betaalwijze], ['2028-03-30', 'Tikkie']);
  r = (await api('PUT', `/api/behandelingen/${b2.id}`, { betaald: false })).body;
  assert.equal(r.betaald_op, null);
  // kasstelsel: b1 telt op de betaaldatum (Q2), b2 zonder vinkje op de behandeldatum (Q1)
  const q1 = (await api('GET', '/api/btw?van=2028-01-01&tot=2028-03-31&stelsel=kas')).body;
  assert.equal(q1.rubrieken.find((x) => x.code === '1a').exact.omzet, 50);
  const q2 = (await api('GET', '/api/btw?van=2028-04-01&tot=2028-06-30&stelsel=kas')).body;
  assert.equal(q2.rubrieken.find((x) => x.code === '1a').exact.omzet, 100);
  const fq1 = (await api('GET', '/api/btw?van=2028-01-01&tot=2028-03-31&stelsel=factuur')).body;
  assert.equal(fq1.rubrieken.find((x) => x.code === '1a').exact.omzet, 150, 'factuurstelsel: behandeldatum');
  // op een factuur volgt de betaalstatus de factuur
  const f = (await api('POST', '/api/facturen', { behandeling_ids: [b2.id], datum: '2028-03-30' })).body[0];
  assert.ok(f.id);
  assert.equal((await api('PUT', `/api/behandelingen/${b2.id}`, { betaald: true })).body.betaald_op, null);
  assert.equal((await api('POST', '/api/facturen', { behandeling_ids: [b1.id] })).status, 409, 'betaald = niet meer factureren');
  await api('PUT', '/api/instellingen', { btw_regeling: 'KOR' });
});

test('betaal-QR-code: EPC-tekst, IBAN-controle, op de PDF en in de mail', async () => {
  const { epcTekst, geldigIban, betaalgegevens } = await import('../src/betaalqr.js');
  assert.equal(geldigIban('NL91 ABNA 0417 1643 00'), true);
  assert.equal(geldigIban('NL91ABNA0417164301'), false);
  assert.equal(epcTekst({ naam: 'A. Bijker', iban: 'NL91 ABNA 0417 1643 00', bedrag: 47.5, omschrijving: 'Factuur 2026-001' }),
    'BCD\n002\n1\nSCT\n\nA. Bijker\nNL91ABNA0417164300\nEUR47.50\n\n\nFactuur 2026-001');
  const f = { nummer: '2026-001', status: 'verzonden', regels: [{ prijs: 40 }, { prijs: 7.5 }] };
  assert.equal(betaalgegevens(f, { iban: 'NL91ABNA0417164300', eigenaar: 'A. Bijker' }).bedrag, 47.5);
  assert.equal(betaalgegevens(f, { iban: 'NL91ABNA0417164300', iban_naam: 'Praktijk Bijker', eigenaar: 'A' }).naam, 'Praktijk Bijker');
  assert.equal(betaalgegevens({ ...f, status: 'betaald' }, { iban: 'NL91ABNA0417164300', eigenaar: 'A' }), null, 'niet op betaalde factuur');
  assert.equal(betaalgegevens(f, { iban: 'NL00FOUT', eigenaar: 'A' }), null, 'niet zonder geldig IBAN');
  assert.equal(betaalgegevens(f, { iban: 'NL91ABNA0417164300', eigenaar: 'A', betaal_qr: 'false' }), null, 'uit te zetten');
  // PDF met QR is groter dan zonder
  await api('PUT', '/api/instellingen', { iban: 'NL91 ABNA 0417 1643 00', eigenaar: 'A. Bijker', betaal_qr: 'true' });
  const k = (await api('POST', '/api/klanten', { voornaam: 'Qr', achternaam: 'Code' })).body;
  const d = (await api('GET', '/api/diensten')).body.find((x) => x.actief);
  const fa = (await api('POST', '/api/behandelingen', { datum: '2026-12-07', klant_id: k.id, factureren: true, regels: [{ dienst_id: d.id, prijs: 47.5 }] })).body.facturen[0];
  const met = (await api('GET', `/api/facturen/${fa.id}/pdf`)).body.byteLength;
  await api('PUT', '/api/instellingen', { betaal_qr: 'false' });
  const zonder = (await api('GET', `/api/facturen/${fa.id}/pdf`)).body.byteLength;
  assert.ok(met > zonder + 500, `PDF met QR (${met}) groter dan zonder (${zonder})`);
  assert.equal((await api('GET', `/api/facturen/${fa.id}/mailtekst`)).body.betaalqr, false);
  await api('PUT', '/api/instellingen', { betaal_qr: 'true' });
  assert.equal((await api('GET', `/api/facturen/${fa.id}/mailtekst`)).body.betaalqr, true);
});
