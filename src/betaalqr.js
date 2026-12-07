import QRCode from 'qrcode';

/** Controleert een IBAN met de mod-97-check. */
export function geldigIban(iban) {
  const s = String(iban || '').replace(/\s+/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(s)) return false;
  const r = (s.slice(4) + s.slice(0, 4)).replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let rest = 0;
  for (const ch of r) rest = (rest * 10 + Number(ch)) % 97;
  return rest === 1;
}

const schoon = (s, max) => String(s || '').replace(/[\r\n]+/g, ' ').trim().slice(0, max);

/** Tekst voor een EPC-QR-code (SEPA-overboeking, versie 002: BIC niet nodig binnen de EER). */
export function epcTekst({ naam, iban, bedrag, omschrijving }) {
  const b = Math.round(Number(bedrag) * 100) / 100;
  return ['BCD', '002', '1', 'SCT', '', schoon(naam, 70), String(iban).replace(/\s+/g, '').toUpperCase(),
    `EUR${b.toFixed(2)}`, '', '', schoon(omschrijving, 140)].join('\n');
}

/** Betaalgegevens voor een factuur, of null als er geen QR-code op hoort. */
export function betaalgegevens(f, inst) {
  if (inst.betaal_qr === 'false' || f.status === 'betaald') return null;
  const bedrag = Math.round(f.regels.reduce((s, r) => s + r.prijs, 0) * 100) / 100;
  if (!(bedrag > 0) || bedrag > 999999999.99 || !geldigIban(inst.iban)) return null;
  const naam = schoon(inst.iban_naam || inst.eigenaar, 70);
  if (!naam) return null;
  const iban = inst.iban.replace(/\s+/g, '').toUpperCase();
  return { naam, iban, bedrag, omschrijving: `Factuur ${f.nummer}` };
}

/** QR-matrix (voor tekenen als vectoren in de PDF): {grootte, donker(x, y)}. */
export function qrMatrix(gegevens) {
  const q = QRCode.create(epcTekst(gegevens), { errorCorrectionLevel: 'M' });
  return { grootte: q.modules.size, donker: (x, y) => Boolean(q.modules.get(y, x)) };
}

/** PNG-buffer van de betaal-QR-code (voor in de mail). */
export function qrPng(gegevens, breedte = 360) {
  return QRCode.toBuffer(epcTekst(gegevens), { errorCorrectionLevel: 'M', margin: 1, width: breedte });
}

export const ibanOpgemaakt = (iban) => String(iban).replace(/(.{4})/g, '$1 ').trim();
