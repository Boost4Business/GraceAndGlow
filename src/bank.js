// Bankafschriften inlezen: CAMT.053 (XML), MT940 en CSV-exports van Nederlandse banken.
// Uitkomst per transactie: {datum, bedrag (+ ontvangst, - betaling), tegenpartij, tegenrekening, omschrijving, referentie, rekening}
import crypto from 'node:crypto';

const schoon = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const xmlTekst = (s) => schoon(String(s ?? '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'"));
const blok = (xml, tag) => { const m = xml.match(new RegExp(`<(?:\\w+:)?${tag}\\b[^>]*>([\\s\\S]*?)</(?:\\w+:)?${tag}>`)); return m ? m[1] : null; };
const blokken = (xml, tag) => [...xml.matchAll(new RegExp(`<(?:\\w+:)?${tag}\\b[^>]*>([\\s\\S]*?)</(?:\\w+:)?${tag}>`, 'g'))].map((m) => m[1]);
const waarde = (xml, ...pad) => { let x = xml; for (const t of pad) { x = x && blok(x, t); } return x == null ? '' : xmlTekst(x); };

/** Datum in allerlei vormen → YYYY-MM-DD */
export function bankDatum(s) {
  const t = String(s ?? '').trim();
  let m = t.match(/^(\d{4})-?(\d{2})-?(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}
/** Bedrag "1.234,56", "-12,50", "12.50", "+12,50" → getal */
export function bankBedrag(s) {
  let t = String(s ?? '').replace(/[€\s]|EUR/gi, '');
  if (!t) return null;
  const neg = t.startsWith('-') || t.endsWith('-');
  t = t.replace(/^[+-]|-$/g, '');
  const k = t.lastIndexOf(','), p = t.lastIndexOf('.');
  t = k > p ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
  const n = Number(t);
  return Number.isFinite(n) ? Math.round((neg ? -n : n) * 100) / 100 : null;
}

function camt(xml) {
  const uit = [];
  for (const stmt of blokken(xml, 'Stmt').length ? blokken(xml, 'Stmt') : [xml]) {
    const rekening = waarde(stmt, 'Acct', 'Id', 'IBAN');
    for (const n of blokken(stmt, 'Ntry')) {
      const bij = waarde(n, 'CdtDbtInd') === 'CRDT';
      const bedrag = Number(waarde(n, 'Amt'));
      const datum = bankDatum(waarde(n, 'BookgDt', 'Dt') || waarde(n, 'BookgDt', 'DtTm') || waarde(n, 'ValDt', 'Dt'));
      if (!datum || !Number.isFinite(bedrag)) continue;
      const rp = blok(n, 'RltdPties') || '';
      const partij = bij ? 'Dbtr' : 'Cdtr';
      const naam = waarde(rp, partij, 'Nm') || waarde(rp, partij, 'Pty', 'Nm') || waarde(rp, bij ? 'UltmtDbtr' : 'UltmtCdtr', 'Nm');
      const iban = waarde(rp, `${partij}Acct`, 'Id', 'IBAN');
      const ustrd = blokken(n, 'Ustrd').map(xmlTekst).join(' ');
      const ref = waarde(n, 'Strd', 'CdtrRefInf', 'Ref');
      uit.push({
        rekening, datum, bedrag: Math.round((bij ? bedrag : -bedrag) * 100) / 100, tegenpartij: naam, tegenrekening: iban,
        omschrijving: schoon(`${ustrd} ${ref}`) || waarde(n, 'AddtlNtryInf'), referentie: waarde(n, 'AcctSvcrRef') || waarde(n, 'EndToEndId'),
      });
    }
  }
  return uit;
}

function mt940(tekst) {
  const uit = [];
  let rekening = '';
  // Velden kunnen over meerdere regels doorlopen
  const velden = [];
  for (const r of tekst.split(/\r?\n/)) {
    const m = r.match(/^:(\d{2}[A-Z]?):(.*)$/);
    if (m) velden.push([m[1], m[2]]);
    else if (velden.length && r.trim() && !/^-}?$/.test(r.trim())) velden[velden.length - 1][1] += '\n' + r;
  }
  let huidig = null;
  for (const [tag, w] of velden) {
    if (tag === '25') rekening = schoon(w).replace(/\/.*$/, '').replace(/^.*?(NL\d{2}[A-Z]{4}\d{10}).*$/, '$1');
    if (tag === '61') {
      const m = w.match(/^(\d{2})(\d{2})(\d{2})(\d{4})?(R?[CD])[A-Z]?(\d+,\d{0,2})/);
      if (!m) { huidig = null; continue; }
      const bedrag = bankBedrag(m[6].replace(/,$/, ',00'));
      huidig = { rekening, datum: `20${m[1]}-${m[2]}-${m[3]}`, bedrag: m[5].endsWith('C') ? bedrag : -bedrag, tegenpartij: '', tegenrekening: '', omschrijving: '', referentie: schoon(w.split('//')[1] || '') };
      uit.push(huidig);
    }
    if (tag === '86' && huidig) {
      const t = w.replace(/\n/g, '');
      const gestructureerd = /\/(NAME|REMI|IBAN|CNTP)\//.test(t);
      if (gestructureerd) {
        const veld = (n) => (t.match(new RegExp(`/${n}/([^/]*)`)) || [])[1] || '';
        const cntp = t.match(/\/CNTP\/([^/]*)\/([^/]*)\/([^/]*)/);
        huidig.tegenpartij = schoon(veld('NAME') || (cntp && cntp[3]));
        huidig.tegenrekening = schoon(veld('IBAN') || (cntp && cntp[1]));
        huidig.omschrijving = schoon(t.match(/\/REMI\/(?:USTD\/\/)?(.*?)(?:\/[A-Z]{4}\/|$)/)?.[1] || '').replace(/\/+$/, '');
      } else {
        const iban = t.match(/\b([A-Z]{2}\d{2}[A-Z]{4}\d{6,10})\b/);
        if (iban) huidig.tegenrekening = iban[1];
        huidig.omschrijving = schoon(t);
      }
      huidig = null;
    }
  }
  return uit;
}

// CSV: kolommen herkennen op naam (ING, Rabobank, Knab, bunq, ASN/SNS, Triodos...) of het vaste formaat van ABN AMRO (TAB, geen kop)
function splitsCsv(regel, sep) {
  const uit = []; let cel = '', q = false;
  for (let i = 0; i < regel.length; i++) {
    const c = regel[i];
    if (q) { if (c === '"' && regel[i + 1] === '"') { cel += '"'; i++; } else if (c === '"') q = false; else cel += c; }
    else if (c === '"') q = true; else if (c === sep) { uit.push(cel); cel = ''; } else cel += c;
  }
  uit.push(cel);
  return uit.map((x) => x.trim());
}
const KOP = {
  datum: /^(datum|boekdatum|transactiedatum|date|boekingsdatum|rentedatum)$/,
  bedrag: /^(bedrag|bedrag \(eur\)|bedrag eur|amount|amount \(eur\)|transactiebedrag)$/,
  afbij: /^(af bij|af\/bij|debet\/credit|credit\/debet|d\/c)$/,
  naam: /^(naam \/ omschrijving|naam tegenpartij|tegenpartij|naam|name|naam tegenrekening|omschrijving tegenpartij|counterparty|beneficiary|naam begunstigde)$/,
  rekening: /^(rekening|iban\/bban|eigen rekening|rekeningnummer|account)$/,
  tegen: /^(tegenrekening|tegenrekening iban\/bban|tegenrekening iban|iban tegenpartij|counterparty iban|counterparty account)$/,
  oms: /^(mededelingen|omschrijving|omschrijving-1|description|omschrijving1|betalingskenmerk|notitie)$/,
  oms2: /^(omschrijving-2|omschrijving-3|omschrijving2|omschrijving3|mededeling)$/,
  ref: /^(volgnr|transactiereferentie|referentie|betalingskenmerk)$/,
};
function csv(tekst) {
  const regels = tekst.replace(/^﻿/, '').split(/\r?\n/).filter((r) => r.trim());
  if (!regels.length) return [];
  const sep = [';', ',', '\t'].sort((a, b) => regels[0].split(b).length - regels[0].split(a).length)[0];
  const eerste = splitsCsv(regels[0], sep);
  // ABN AMRO: rekening, munt, datum, beginsaldo, eindsaldo, rentedatum, bedrag, omschrijving
  if (sep === '\t' && /^\d{8,10}$/.test(eerste[0]) && /^\d{8}$/.test(eerste[2] || '')) {
    return regels.map((r) => splitsCsv(r, '\t')).filter((c) => c.length >= 8).map((c) => {
      const o = c.slice(7).join(' ');
      const iban = o.match(/IBAN: ?([A-Z]{2}\d{2}[A-Z0-9]{10,30})/);
      const naam = o.match(/Naam: ?(.*?)(?:\s{2,}|Omschrijving:|Kenmerk:|$)/);
      const om = o.match(/Omschrijving: ?(.*?)(?:\s{2,}|Kenmerk:|$)/);
      return { rekening: c[0], datum: bankDatum(c[2]), bedrag: bankBedrag(c[6]), tegenpartij: schoon(naam?.[1] || ''), tegenrekening: iban?.[1] || '', omschrijving: schoon(om?.[1] || o), referentie: '' };
    });
  }
  const kop = eerste.map((k) => k.toLowerCase().trim());
  const kol = Object.fromEntries(Object.entries(KOP).map(([n, re]) => [n, kop.findIndex((k) => re.test(k))]));
  if (kol.datum < 0 || kol.bedrag < 0) throw new Error('In dit CSV-bestand vind ik geen kolommen voor datum en bedrag');
  return regels.slice(1).map((r) => splitsCsv(r, sep)).map((c) => {
    let bedrag = bankBedrag(c[kol.bedrag]);
    if (kol.afbij >= 0 && bedrag != null) bedrag = /^(af|d|debet|debit)/i.test(c[kol.afbij]) ? -Math.abs(bedrag) : Math.abs(bedrag);
    return {
      rekening: kol.rekening >= 0 ? c[kol.rekening] : '', datum: bankDatum(c[kol.datum]), bedrag,
      tegenpartij: kol.naam >= 0 ? schoon(c[kol.naam]) : '', tegenrekening: kol.tegen >= 0 ? c[kol.tegen] : '',
      omschrijving: schoon([kol.oms, kol.oms2].filter((i) => i >= 0).map((i) => c[i]).join(' ')), referentie: kol.ref >= 0 ? c[kol.ref] : '',
    };
  });
}

/** Leest een afschrift en geeft {formaat, transacties}. Elke transactie krijgt een sleutel om dubbel inlezen te herkennen. */
export function leesAfschrift(buffer) {
  let tekst = buffer.toString('utf8');
  if (tekst.includes('�')) tekst = buffer.toString('latin1');
  let formaat, rijen;
  if (/<Document[\s>]/.test(tekst) && /camt\.05[23]/.test(tekst)) { formaat = 'CAMT.053'; rijen = camt(tekst); }
  else if (/^:20:/m.test(tekst) && /^:61:/m.test(tekst)) { formaat = 'MT940'; rijen = mt940(tekst); }
  else { formaat = 'CSV'; rijen = csv(tekst); }
  const geteld = new Map();
  const transacties = rijen.filter((t) => t.datum && t.bedrag != null && t.bedrag !== 0).map((t) => {
    const basis = [t.rekening, t.datum, t.bedrag.toFixed(2), t.tegenrekening, t.omschrijving, t.referentie].join('|');
    const n = (geteld.get(basis) || 0) + 1; geteld.set(basis, n);
    return { ...t, tegenpartij: t.tegenpartij.slice(0, 200), omschrijving: t.omschrijving.slice(0, 500), sleutel: crypto.createHash('sha1').update(`${basis}|${n}`).digest('hex') };
  });
  return { formaat, transacties };
}
