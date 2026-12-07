import fs from 'node:fs';
import PDFDocument from 'pdfkit';


const eur = (n) => '€ ' + Number(n).toLocaleString('nl-NL', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dnl = (s) => {
  if (!s) return '';
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' });
};
const STANDAARD_KLEUR = '#8c1d4f';
const MUTE = '#76606b';

/** Maakt de factuur als PDF-buffer. f = factuur met klant en regels; ond = {handelsnaam, ondertitel, logo (pad), kleur} van het onderdeel;
 *  betaal = {matrix, naam, iban, bedrag, omschrijving} voor de betaal-QR-code (of null). */
export function factuurPdf(f, inst, ond = {}, betaal = null) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 50, info: { Title: `Factuur ${f.nummer}` } });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const handelsnaam = ond.handelsnaam || f.onderdeel;
    const ondertitel = ond.ondertitel || '';
    const BERRY = /^#[0-9a-f]{6}$/i.test(ond.kleur || '') ? ond.kleur : STANDAARD_KLEUR;
    const L = 50, W = 495;

    let logo = ond.logo && fs.existsSync(ond.logo) ? ond.logo : null;
    if (logo) { try { doc.image(logo, L + W - 90, 36, { fit: [90, 90] }); } catch { logo = null; } } // kapot logo: factuur zonder logo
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

    if (betaal?.matrix) {
      let qy = doc.y + 18;
      if (qy + 112 > 750) { doc.addPage(); qy = 60; }
      const Q = 104;
      doc.roundedRect(L, qy, W, Q + 16, 6).strokeColor('#eddde3').stroke();
      const m = betaal.matrix, cel = (Q - 8) / m.grootte;
      doc.save().fillColor('#000000');
      for (let yy = 0; yy < m.grootte; yy++) for (let xx = 0; xx < m.grootte; xx++) if (m.donker(xx, yy)) doc.rect(L + 12 + xx * cel, qy + 12 + yy * cel, cel + 0.02, cel + 0.02);
      doc.fill().restore();
      const tx = L + Q + 24;
      doc.fillColor(BERRY).font('Helvetica-Bold').fontSize(11).text('Betalen met je bank-app', tx, qy + 14);
      doc.fillColor('#2a1620').font('Helvetica').fontSize(9.5)
        .text('Scan de QR-code met de app van je bank. Bedrag, rekening en omschrijving staan dan al klaar.', tx, qy + 32, { width: W - Q - 36 });
      doc.fillColor(MUTE).fontSize(9).text(`${eur(betaal.bedrag)}  ·  ${betaal.iban.replace(/(.{4})/g, '$1 ').trim()}  ·  t.n.v. ${betaal.naam}  ·  ${betaal.omschrijving}`, tx, qy + 72, { width: W - Q - 36 });
    }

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
