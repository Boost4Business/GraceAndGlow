import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prijsOp, metEinddata, volgendFactuurnummer, btwUitInclusief, dashboard, dagErvoor, isGeldigeDatum, prijsMetProcent } from '../src/rules.js';

test('prijs op datum gebruikt laatste ingangsdatum <= datum', () => {
  const p = [{ van: '2026-07-01', prijs: 42.5 }, { van: '2026-01-01', prijs: 40 }, { van: '2027-01-01', prijs: 45 }];
  assert.equal(prijsOp(p, '2025-12-31'), null);
  assert.equal(prijsOp(p, '2026-01-01'), 40);
  assert.equal(prijsOp(p, '2026-06-30'), 40);
  assert.equal(prijsOp(p, '2026-07-01'), 42.5);
  assert.equal(prijsOp(p, '2027-03-01'), 45);
});

test('einddatum vorige prijs is dag voor nieuwe ingangsdatum', () => {
  const r = metEinddata([{ van: '2026-01-01', prijs: 40 }, { van: '2026-07-01', prijs: 42.5 }, { van: '2027-01-01', prijs: 45 }], '2026-12-06');
  assert.deepEqual(r.map((x) => [x.tot, x.status]), [['2026-06-30', 'verlopen'], ['2026-12-31', 'huidig'], [null, 'gepland']]);
  assert.equal(dagErvoor('2024-03-01'), '2024-02-29');
});

test('factuurnummers lopen door per jaar', () => {
  assert.equal(volgendFactuurnummer([], '2026'), '2026-0001');
  assert.equal(volgendFactuurnummer(['2026-0001', '2026-0009', '2025-0040'], '2026'), '2026-0010');
  assert.equal(volgendFactuurnummer(['2026-0010'], '2027'), '2027-0001');
});

test('btw uit bedrag incl. btw, 0 bij KOR', () => {
  assert.equal(btwUitInclusief(121, 0.21), 21);
  assert.equal(btwUitInclusief(42.5, 0), 0);
});

test('datumcontrole', () => {
  assert.ok(isGeldigeDatum('2026-02-28'));
  assert.ok(!isGeldigeDatum('2026-02-30'));
  assert.ok(!isGeldigeDatum('30-01-2026'));
});

test('dashboard: algemene kosten naar rato, netto per uur gewogen', () => {
  const B = [
    { datum: '2026-01-10', onderdeel: 'Nagelstyling', duur: 10, prijs_excl: 300 },
    { datum: '2026-02-10', onderdeel: 'Coaching', duur: 5, prijs_excl: 100 },
  ];
  const U = [{ datum: '2026-01-05', onderdeel: 'Algemeen', bedrag_excl: 40 }, { datum: '2026-01-05', onderdeel: 'Nagelstyling', bedrag_excl: 60 }];
  const d = dashboard(B, U, 0.3);
  assert.equal(d.totaal.omzet, 400);
  assert.equal(d.totaal.kosten, 100);
  assert.equal(d.totaal.winst, 300);
  assert.equal(d.totaal.reserve, 90);
  assert.equal(d.totaal.netto_per_uur, 14); // 210 / 15
  const nagel = d.perOnderdeel.find((x) => x.onderdeel === 'Nagelstyling');
  assert.equal(nagel.kosten, 90); // 60 + 40 * 0.75
  const coach = d.perOnderdeel.find((x) => x.onderdeel === 'Coaching');
  assert.equal(coach.kosten, 10);
  assert.equal(d.perOnderdeel.reduce((s, x) => s + x.kosten, 0), 100);
  assert.equal(d.maanden[0].omzet, 300);
  const gefilterd = dashboard(B, U, 0.3, 'Coaching');
  assert.equal(gefilterd.maanden[0].kosten, 0); // geen coaching-omzet in januari, dus geen algemene kosten
});

test('prijswijziging met percentage en afronding', () => {
  // altijd naar boven afronden
  assert.equal(prijsMetProcent(42.5, 5), 44.63);
  assert.equal(prijsMetProcent(42.5, 5, 0.1), 44.7);
  assert.equal(prijsMetProcent(42.5, 5, 0.5), 45);
  assert.equal(prijsMetProcent(42.5, 5, 1), 45);
  assert.equal(prijsMetProcent(10, -3, 0.5), 10);
  assert.equal(prijsMetProcent(40, 10, 0.5), 44);
  assert.equal(prijsMetProcent(19.99, 10, 0.1), 22);
});

test('agenda: eindtijd, tijdzone en agenda-uitnodiging', async () => {
  const { eindTijd, naarUtc, maakIcs, overlapt } = await import('../src/agenda.js');
  assert.equal(eindTijd('10:00', 1.5), '11:30');
  assert.equal(eindTijd('10:00', 0.2), '10:15');
  assert.equal(eindTijd('23:30', 2), '23:45');
  assert.equal(naarUtc('2026-12-09', '10:00').toISOString(), '2026-12-09T09:00:00.000Z');
  assert.equal(naarUtc('2026-07-01', '10:00').toISOString(), '2026-07-01T08:00:00.000Z');
  assert.ok(overlapt({ begin: '10:00', eind: '11:00' }, { begin: '10:30', eind: '12:00' }));
  assert.ok(!overlapt({ begin: '10:00', eind: '11:00' }, { begin: '11:00', eind: '12:00' }));
  const ics = maakIcs({ id: 7, datum: '2026-12-09', begin: '10:00', eind: '12:00', titel: 'BiaB, kleur', locatie: 'Hoornblad 12' });
  assert.match(ics, /DTSTART:20261209T090000Z/);
  assert.match(ics, /UID:afspraak-7@b4b-praktijk/);
  assert.match(ics, /SUMMARY:BiaB\\, kleur/);
  assert.ok(ics.split('\r\n').every((r) => Buffer.byteLength(r) <= 75));
  assert.match(maakIcs({ id: 7, datum: '2026-12-09', begin: '10:00', eind: '12:00', titel: 'x', annuleren: true }), /METHOD:CANCEL/);
});

test('bankafschriften: CSV van ING, Rabobank en MT940', async () => {
  const { leesAfschrift } = await import('../src/bank.js');
  const ing = leesAfschrift(Buffer.from('"Datum";"Naam / Omschrijving";"Rekening";"Tegenrekening";"Code";"Af Bij";"Bedrag (EUR)";"Mutatiesoort";"Mededelingen"\n"20261203";"Albert Heijn";"NL11INGB0001234567";"";"BA";"Af";"12,35";"Betaalautomaat";"Pas 001"\n'));
  assert.deepEqual([ing.formaat, ing.transacties[0].datum, ing.transacties[0].bedrag, ing.transacties[0].tegenpartij], ['CSV', '2026-12-03', -12.35, 'Albert Heijn']);
  const rabo = leesAfschrift(Buffer.from('"IBAN/BBAN","Munt","BIC","Volgnr","Datum","Rentedatum","Bedrag","Saldo na trn","Tegenrekening IBAN/BBAN","Naam tegenpartij","Omschrijving-1"\n"NL11RABO0001234567","EUR","RABONL2U","000000000000001","2026-12-05","2026-12-05","+47,50","+100,00","NL33ABNA0987654321","S. de Vries","Factuur 2026-0003"\n'));
  assert.deepEqual([rabo.transacties[0].bedrag, rabo.transacties[0].tegenpartij, rabo.transacties[0].omschrijving], [47.5, 'S. de Vries', 'Factuur 2026-0003']);
  const mt = leesAfschrift(Buffer.from(':20:940S\n:25:NL11INGB0001234567 EUR\n:61:2612050512D12,35NTRFNONREF//1\n:86:/CNTP/NL22RABO0123456789/RABONL2U/Drogist///REMI/USTD//bon 12/\n-\n'));
  assert.deepEqual([mt.formaat, mt.transacties[0].bedrag, mt.transacties[0].tegenpartij, mt.transacties[0].omschrijving], ['MT940', -12.35, 'Drogist', 'bon 12']);
});
