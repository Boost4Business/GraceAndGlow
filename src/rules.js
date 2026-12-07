// Rekenregels van Grace and Glow (zie functionele omschrijving, sectie 7).
// Puur: geen database, zodat ze los te testen zijn.

// Oorspronkelijke onderdelen; in de app komen de onderdelen uit de tabel onderdelen (Instellingen → Praktijk)
export const ONDERDELEN = ['Nagelstyling', 'Kleuradvies', 'Coaching'];
export const UITGAVE_ONDERDELEN = [...ONDERDELEN, 'Algemeen'];
export const CATEGORIEEN = ['Producten', 'Apparatuur', 'Opleiding', 'Marketing', 'Reiskosten', 'Huisvesting', 'Administratie', 'Overig'];
export const BETAALWIJZEN = ['Pin', 'Contant', 'Bank', 'Tikkie', 'Privé voorgeschoten'];
export const FACTUUR_STATUS = ['concept', 'verzonden', 'betaald'];

export const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/** Btw-tarief dat op dit moment geldt volgens de instellingen (0 bij KOR). */
export function actiefTarief(inst) {
  return inst.btw_regeling === 'BTW-plichtig' ? Number(inst.btw_tarief) : 0;
}

/** Btw-bedrag dat in een bedrag incl. btw zit. */
export function btwUitInclusief(bedragIncl, tarief) {
  if (!tarief) return 0;
  return round2((bedragIncl * tarief) / (1 + tarief));
}

/** Datum als YYYY-MM-DD in lokale tijd. */
export function isoDatum(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function vandaag() {
  return isoDatum(new Date());
}

export function isGeldigeDatum(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const x = new Date(y, m - 1, d);
  return x.getFullYear() === y && x.getMonth() === m - 1 && x.getDate() === d;
}

export function dagErvoor(s) {
  const [y, m, d] = s.split('-').map(Number);
  return isoDatum(new Date(y, m - 1, d - 1));
}

/**
 * Prijshistorie: lijst {van, prijs} gesorteerd op ingangsdatum.
 * Geldige prijs op datum D = de regel met de laatste ingangsdatum <= D.
 */
export function prijsOp(prijzen, datum) {
  let r = null;
  for (const p of [...prijzen].sort((a, b) => (a.van < b.van ? -1 : 1))) if (p.van <= datum) r = p.prijs;
  return r;
}

/** Voegt einddatum toe: dag vóór de volgende ingangsdatum, null = t/m heden. */
export function metEinddata(prijzen, peildatum = vandaag()) {
  const s = [...prijzen].sort((a, b) => (a.van < b.van ? -1 : 1));
  return s.map((p, i) => {
    const tot = s[i + 1] ? dagErvoor(s[i + 1].van) : null;
    const status = p.van > peildatum ? 'gepland' : tot && tot < peildatum ? 'verlopen' : 'huidig';
    return { ...p, tot, status };
  });
}

/** Volgend factuurnummer: doorlopend per jaar, bijv. 2026-0007. */
export function volgendFactuurnummer(bestaande, jaar) {
  const prefix = `${jaar}-`;
  const max = bestaande
    .filter((n) => n.startsWith(prefix))
    .map((n) => parseInt(n.slice(prefix.length), 10) || 0)
    .reduce((a, b) => Math.max(a, b), 0);
  return `${prefix}${String(max + 1).padStart(4, '0')}`;
}

/**
 * Dashboardcijfers.
 * behandelingen: {datum, onderdeel, duur, prijs_excl}
 * uitgaven: {datum, onderdeel, bedrag_excl}
 * Algemene kosten worden per onderdeel naar rato van de omzet verdeeld.
 */
export function dashboard(behandelingen, uitgaven, reservePct, onderdeelFilter = 'Totaal', onderdelen = ONDERDELEN) {
  const som = (arr, f) => arr.reduce((s, x) => s + f(x), 0);
  const omzetTot = som(behandelingen, (b) => b.prijs_excl);
  const algemeen = som(uitgaven.filter((u) => u.onderdeel === 'Algemeen'), (u) => u.bedrag_excl);
  const reserve = (w) => Math.max(0, w * reservePct);

  const perOnderdeel = onderdelen.map((o) => {
    const B = behandelingen.filter((b) => b.onderdeel === o);
    const omzet = som(B, (b) => b.prijs_excl);
    const direct = som(uitgaven.filter((u) => u.onderdeel === o), (u) => u.bedrag_excl);
    const aandeel = omzetTot ? omzet / omzetTot : 0;
    const kosten = direct + algemeen * aandeel;
    const winst = omzet - kosten;
    const uren = som(B, (b) => b.duur);
    return {
      onderdeel: o, omzet: round2(omzet), kosten: round2(kosten), winst: round2(winst), uren,
      aantal: B.length, netto_per_uur: uren ? round2((winst - reserve(winst)) / uren) : 0,
    };
  });

  const kostenTot = som(uitgaven, (u) => u.bedrag_excl);
  const winstTot = omzetTot - kostenTot;
  const urenTot = som(behandelingen, (b) => b.duur);
  const totaal = {
    omzet: round2(omzetTot), kosten: round2(kostenTot), winst: round2(winstTot), reserve: round2(reserve(winstTot)),
    netto: round2(winstTot - reserve(winstTot)), uren: urenTot, aantal: behandelingen.length, algemeen: round2(algemeen),
    netto_per_uur: urenTot ? round2((winstTot - reserve(winstTot)) / urenTot) : 0,
  };

  const maanden = Array.from({ length: 12 }, (_, m) => {
    const inMaand = (d) => Number(d.slice(5, 7)) === m + 1;
    const B = behandelingen.filter((b) => inMaand(b.datum) && (onderdeelFilter === 'Totaal' || b.onderdeel === onderdeelFilter));
    const U = uitgaven.filter((u) => inMaand(u.datum) && (onderdeelFilter === 'Totaal' || u.onderdeel === onderdeelFilter));
    // Bij een filter op onderdeel: algemene kosten van die maand naar rato van omzet
    let kosten = som(U, (u) => u.bedrag_excl);
    if (onderdeelFilter !== 'Totaal') {
      const alleB = behandelingen.filter((b) => inMaand(b.datum));
      const omzM = som(alleB, (b) => b.prijs_excl);
      const algM = som(uitgaven.filter((u) => inMaand(u.datum) && u.onderdeel === 'Algemeen'), (u) => u.bedrag_excl);
      kosten += omzM ? algM * (som(B, (b) => b.prijs_excl) / omzM) : 0;
    }
    const omzet = som(B, (b) => b.prijs_excl);
    const winst = omzet - kosten;
    const uren = som(B, (b) => b.duur);
    return { maand: m + 1, omzet: round2(omzet), kosten: round2(kosten), winst: round2(winst), uren, aantal: B.length,
      netto_per_uur: uren ? round2((winst - reserve(winst)) / uren) : 0 };
  });

  return { totaal, perOnderdeel, maanden };
}

/** Afrondingsstappen voor een prijswijziging met percentage (in euro's). */
export const AFRONDINGEN = [0.01, 0.1, 0.5, 1];

/**
 * Nieuwe prijs na een procentuele wijziging, altijd naar boven afgerond op `stap` euro (0,01 / 0,10 / 0,50 / 1).
 * Rekent in centen om afrondingsfouten te voorkomen. Nooit lager dan 0.
 */
export function prijsMetProcent(prijs, pct, stap = 0.01) {
  const s = Math.round(stap * 100);
  const c = Math.round(prijs * 100 * (1 + pct / 100) * 1e6) / 1e6;
  return Math.max(0, (Math.ceil(c / s - 1e-9) * s) / 100);
}
