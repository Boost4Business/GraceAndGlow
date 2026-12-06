import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
/** Logo van een onderdeel (public/logo-<onderdeel>.png), of null als er geen is. */
const logoVan = (key) => { const f = path.join(PUBLIC, `logo-${key}.png`); return fs.existsSync(f) ? f : null; };

const eur = (n) => '€ ' + Number(n).toLocaleString('nl-NL', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dnl = (s) => {
  if (!s) return '';
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' });
};
const BERRY = '#8c1d4f';
const MUTE = '#76606b';

/** Maakt de factuur als PDF-buffer. f = factuur met klant, regels en instellingen. */
export function factuurPdf(f, inst) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 50, info: { Title: `Factuur ${f.nummer}` } });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const key = f.onderdeel.toLowerCase();
    const handelsnaam = inst[`naam_${key}`] || f.onderdeel;
    const ondertitel = inst[`ondertitel_${key}`] || '';
    const L = 50, W = 495;

    const logo = logoVan(key);
    if (logo) doc.image(logo, L + W - 90, 36, { fit: [90, 90] });
    doc.fillColor(BERRY).font('Helvetica-Bold').fontSize(22).text(handelsnaam, L, 50, { width: logo ? W - 110 : W });
    if (ondertitel) doc.fillColor(MUTE).font('Helvetica').fontSize(10).text(ondertitel);
    doc.fillColor('#2a1620').font('Helvetica-Bold').fontSize(16).text('FACTUUR', L, 120);

    const blok = (x, y, kop, regels) => {
      doc.fillColor(MUTE).font('Helvetica').fontSize(9).text(kop, x, y);
      doc.fillColor('#2a1620').fontSize(10.5);
      regels.filter(Boolean).forEach((r) => doc.text(r, x));
    };
    const k = f.klant;
    blok(L, 155, 'Van', [inst.eigenaar, inst.adres, inst.postcode_plaats]);
    blok(L + 260, 155, 'Aan', [
      `${k.voornaam} ${k.achternaam}`.trim(),
      `${k.straat || ''} ${k.huisnummer || ''}`.trim(),
      `${k.postcode || ''}  ${k.plaats || ''}`.trim(),
    ]);
    blok(L, 235, 'Factuurnummer', [f.nummer]);
    blok(L + 260, 235, 'Factuurdatum', [dnl(f.datum)]);

    // Tabel
    let y = 290;
    const cols = [L, L + 85, L + 300, L + 370, L + 430];
    doc.fillColor(MUTE).fontSize(9);
    ['Datum', 'Omschrijving', 'Excl. btw', 'Btw', 'Totaal'].forEach((h, i) =>
      doc.text(h, cols[i], y, i >= 2 ? { width: 60, align: 'right' } : undefined));
    y += 16;
    doc.moveTo(L, y).lineTo(L + W, y).strokeColor('#eddde3').stroke();
    y += 8;
    doc.fillColor('#2a1620').fontSize(10);
    let excl = 0, btw = 0, incl = 0;
    for (const r of f.regels) {
      const ex = r.prijs - r.btw;
      excl += ex; btw += r.btw; incl += r.prijs;
      doc.text(dnl(r.datum), cols[0], y, { width: 80 });
      doc.text(r.omschrijving, cols[1], y, { width: 205 });
      const h = Math.max(doc.heightOfString(r.omschrijving, { width: 205 }), 12);
      doc.text(eur(ex), cols[2], y, { width: 60, align: 'right' });
      doc.text(eur(r.btw), cols[3], y, { width: 60, align: 'right' });
      doc.text(eur(r.prijs), cols[4], y, { width: 60, align: 'right' });
      y += h + 8;
    }
    doc.moveTo(L, y).lineTo(L + W, y).strokeColor('#eddde3').stroke();
    y += 10;
    const tot = (label, val, bold) => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').text(label, L + 250, y, { width: 175, align: 'right' });
      doc.text(eur(val), cols[4], y, { width: 60, align: 'right' });
      y += 16;
    };
    tot('Subtotaal excl. btw', excl);
    tot('Btw', btw);
    tot('Totaal', incl, true);

    y += 20;
    doc.font('Helvetica').fillColor(MUTE).fontSize(9.5);
    const termijn = Number(inst.betaaltermijn_dagen || 14);
    if (f.status === 'betaald') doc.text(`Voldaan op ${dnl(f.betaald_op)}${f.betaalwijze ? ' (' + f.betaalwijze.toLowerCase() + ')' : ''}.`, L, y);
    else doc.text(`Graag binnen ${termijn} dagen overmaken onder vermelding van factuurnummer ${f.nummer}.`, L, y);
    doc.text(f.regels.some((r) => r.btw_tarief > 0) ? 'Btw volgens het algemene tarief.' : 'Factuur vrijgesteld van btw wegens toepassing KOR.', L);

    const voet = [
      inst.iban && `Bankrekening: ${inst.iban}`,
      inst.email && `E-mail: ${inst.email}`,
      inst.telefoon && `Telefoon: ${inst.telefoon}`,
      inst.kvk && `KvK-nummer: ${inst.kvk}`,
      inst.btw_nummer && `Btw-nummer: ${inst.btw_nummer}`,
    ].filter(Boolean).join('   ·   ');
    doc.fontSize(8.5).text(voet, L, 770, { width: W, align: 'center' });
    doc.end();
  });
}
