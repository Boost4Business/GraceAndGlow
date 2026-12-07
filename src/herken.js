// Inkoopfactuur herkennen uit een PDF: tekst uitlezen en daaruit een voorstel maken.
// Alles gebeurt lokaal (geen externe dienst). Werkt voor PDF's met tekst; een scan of foto bevat geen tekst.
import { getDocumentProxy } from 'unpdf';

const MAANDEN = {
  jan: 1, januari: 1, january: 1, feb: 2, februari: 2, february: 2, mrt: 3, maart: 3, mar: 3, march: 3, apr: 4, april: 4,
  mei: 5, may: 5, jun: 6, juni: 6, june: 6, jul: 7, juli: 7, july: 7, aug: 8, augustus: 8, august: 8, sep: 9, sept: 9, september: 9,
  okt: 10, oktober: 10, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};

/** Tekst uit de PDF, als regels (tekstdelen met dezelfde hoogte op de pagina vormen één regel). */
export async function pdfRegels(buffer) {
  const pdf = await getDocumentProxy(new Uint8Array(buffer));
  const regels = [];
  for (let p = 1; p <= Math.min(pdf.numPages, 5); p++) {
    const inhoud = await (await pdf.getPage(p)).getTextContent();
    const rijen = [];
    for (const it of inhoud.items) {
      if (!it.str || !it.str.trim()) continue;
      const y = it.transform[5], x = it.transform[4];
      let r = rijen.find((q) => Math.abs(q.y - y) < 3);
      if (!r) { r = { y, delen: [] }; rijen.push(r); }
      r.delen.push({ x, t: it.str });
    }
    rijen.sort((a, b) => b.y - a.y);
    for (const r of rijen) regels.push(r.delen.sort((a, b) => a.x - b.x).map((d) => d.t.trim()).join('  ').replace(/\s{3,}/g, '  ').trim());
  }
  return regels.filter(Boolean);
}

/** "1.234,56", "1,234.56", "€ 12,50", "12.5" → getal */
export function leesBedrag(s) {
  let t = String(s).replace(/[€\s]|EUR/gi, '');
  const neg = /^-|-$/.test(t);
  t = t.replace(/-/g, '');
  const k = t.lastIndexOf(','), p = t.lastIndexOf('.');
  if (k > p) t = t.replace(/\./g, '').replace(',', '.');
  else t = t.replace(/,/g, '');
  const n = Number(t);
  return Number.isFinite(n) ? (neg ? -n : n) : null;
}
const BEDRAG = /(?:€|EUR)?\s?-?\d{1,3}(?:[.,\s]\d{3})*[.,]\d{2}(?!\d)|(?:€|EUR)\s?-?\d+(?![.,\d])/gi;
const bedragenIn = (regel) => (regel.replace(/\b\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}\b/g, ' ').replace(/\d+(?:[.,]\d+)?\s?%/g, ' ').match(BEDRAG) || [])
  .map(leesBedrag).filter((n) => n !== null);

/** Eerste datum in een stuk tekst, als YYYY-MM-DD. */
export function leesDatum(s) {
  const geldig = (j, m, d) => {
    if (j < 100) j += 2000;
    const x = new Date(Date.UTC(j, m - 1, d));
    return x.getUTCFullYear() === j && x.getUTCMonth() === m - 1 && x.getUTCDate() === d && j > 2000 && j < 2100
      ? `${j}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` : null;
  };
  let m = s.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/);
  if (m) return geldig(+m[1], +m[2], +m[3]);
  m = s.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})\b/);
  if (m) return geldig(+m[3], +m[2], +m[1]);
  m = s.match(/\b(\d{1,2})\.?\s+([a-z]{3,9})\.?\s+(\d{4})\b/i);
  if (m && MAANDEN[m[2].toLowerCase()]) return geldig(+m[3], MAANDEN[m[2].toLowerCase()], +m[1]);
  m = s.match(/\b([a-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})\b/i);
  if (m && MAANDEN[m[1].toLowerCase()]) return geldig(+m[3], MAANDEN[m[1].toLowerCase()], +m[2]);
  return null;
}

const CATEGORIE_WOORDEN = [
  ['Opleiding', /opleiding|cursus|training|workshop|congres|vakbeurs/i],
  ['Marketing', /advertent|google ads|drukwerk|flyer|visitekaart|reclame/i],
  ['Huisvesting', /\bhuur\b|energie|elektra|schoonmaak/i],
  ['Administratie', /boekhoud|software|abonnement|hosting|domeinnaam|licentie|accountant|verzekering/i],
  ['Reiskosten', /brandstof|benzine|diesel|parkeren|parkeerkosten|treinkaart|ov-chip|taxi/i],
  ['Apparatuur', /lamp|apparaat|machine|frees|stoel|tafel|computer|laptop|printer/i],
];

/**
 * Maakt een voorstel voor een uitgave uit de regels van een factuur.
 * eerdere: [{leverancier, onderdeel, categorie}] (nieuwste eerst) om leverancier en indeling te herkennen.
 */
export function herkenFactuur(regels, eerdere = []) {
  const tekst = regels.join('\n');
  const voorstel = {};
  const zoek = (re, uitsluiten) => regels.map((r, i) => ({ r, i })).filter(({ r }) => re.test(r) && !(uitsluiten && uitsluiten.test(r)));

  // Leverancier: een bekende leverancier die in de tekst staat, anders de eerste regel met een naam
  const laag = tekst.toLowerCase();
  const bekend = [...new Set(eerdere.map((e) => e.leverancier).filter((l) => l && l.length > 2))]
    .filter((l) => laag.includes(l.toLowerCase())).sort((a, b) => b.length - a.length)[0];
  if (bekend) voorstel.leverancier = bekend;
  else {
    const kop = regels.slice(0, 8).find((r) => /[a-z]{3}/i.test(r) && !/factuur|invoice|rekening|pagina|page|datum|date|^aan\b|^to\b|^tel|@|www\.|https?:/i.test(r) && r.length <= 60);
    const domein = (tekst.match(/(?:www\.|@)([a-z0-9-]+)\.(?:nl|com|be|de|eu|shop|net|org)\b/i) || [])[1];
    voorstel.leverancier = kop ? kop.split('  ')[0] : domein ? domein[0].toUpperCase() + domein.slice(1) : '';
  }

  // Factuurdatum: regel met "factuurdatum"/"datum", niet vervaldatum of leverdatum
  const datumRegels = [...zoek(/factuurdatum|invoice date|datum factuur/i), ...zoek(/datum|date/i, /verval|due|lever|deliver|bestel|order|betaal/i)];
  for (const { r, i } of datumRegels) {
    const d = leesDatum(r) || leesDatum(regels[i + 1] || '');
    if (d) { voorstel.datum = d; break; }
  }
  if (!voorstel.datum) for (const r of regels) { const d = leesDatum(r); if (d) { voorstel.datum = d; break; } }

  // Factuurnummer
  for (const { r, i } of zoek(/factuur\s*(?:nummer|nr\.?|no\.?)|invoice\s*(?:number|no\.?|#)|factuur\s*:/i)) {
    const na = r.replace(/^.*?(factuur\s*(?:nummer|nr\.?|no\.?)?|invoice\s*(?:number|no\.?|#)?)\s*[:#.]?\s*/i, '');
    const m = (na.match(/[A-Z0-9][A-Z0-9\-/.]{2,24}/i) || (regels[i + 1] || '').match(/^[A-Z0-9][A-Z0-9\-/.]{2,24}/i) || [])[0];
    if (m && /\d/.test(m) && !leesDatum(m)) { voorstel.factuurnummer = m.replace(/[.]$/, ''); break; }
  }

  // Totaalbedrag incl. btw: bedrag op een totaalregel (niet subtotaal of excl.), anders het grootste bedrag
  const totaalRegels = zoek(/totaal|total|te betalen|amount due|bedrag/i, /sub|excl|exclusief|zonder btw|netto|korting|discount/i);
  const kandidaten = totaalRegels.flatMap(({ r, i }) => { const b = bedragenIn(r); return b.length ? [b[b.length - 1]] : bedragenIn(regels[i + 1] || '').slice(-1); });
  const alle = regels.flatMap(bedragenIn);
  const totaal = kandidaten.length ? Math.max(...kandidaten) : alle.length ? Math.max(...alle) : null;
  if (totaal !== null && totaal > 0) voorstel.bedrag = Math.round(totaal * 100) / 100;

  // Btw-bedrag: regels met btw/vat (geen btw-nummer); "totaal btw" gaat voor, anders de som van de tarieven
  const btwRegels = zoek(/\bbtw\b|\bvat\b|omzetbelasting|b\.t\.w/i, /nummer|nr\b|nr\.|number|id\b|NL\d{9}B\d{2}|incl|excl|subtota|grondslag|verlegd/i);
  const btwVan = ({ r, i }) => { const b = bedragenIn(r); return b.length ? b[b.length - 1] : bedragenIn(regels[i + 1] || '').slice(-1)[0]; };
  const totaalBtw = btwRegels.filter(({ r }) => /totaal|total/i.test(r)).map(btwVan).filter((n) => n != null);
  let btw = totaalBtw.length ? totaalBtw[0] : btwRegels.map(btwVan).filter((n) => n != null).reduce((s, n) => s + n, 0);
  if (voorstel.bedrag && btw > 0 && btw < voorstel.bedrag * 0.3) voorstel.btw = Math.round(btw * 100) / 100;
  else if (/btw verlegd|vat reverse|0\s?%\s*btw|vrijgesteld/i.test(tekst)) voorstel.btw = 0;

  // Indeling: zoals de vorige factuur van deze leverancier, anders op trefwoorden
  const vorige = eerdere.find((e) => e.leverancier && voorstel.leverancier && e.leverancier.toLowerCase() === voorstel.leverancier.toLowerCase());
  if (vorige) { voorstel.onderdeel = vorige.onderdeel; voorstel.categorie = vorige.categorie; }
  else voorstel.categorie = (CATEGORIE_WOORDEN.find(([, re]) => re.test(tekst)) || ['Producten'])[0];

  // Omschrijving: eerste productregel tussen kop en totalen is te onzeker; laat de gebruiker die invullen
  return voorstel;
}
