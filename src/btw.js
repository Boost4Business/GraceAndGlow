// Btw-aangifte: dezelfde rubrieken als de aangifte omzetbelasting bij de Belastingdienst.
import { round2 } from './rules.js';

export const RUBRIEKEN = [
  ['1a', 'Leveringen/diensten belast met hoog tarief', true],
  ['1b', 'Leveringen/diensten belast met laag tarief', true],
  ['1c', 'Leveringen/diensten belast met overige tarieven, behalve 0%', true],
  ['1d', 'Privégebruik', true],
  ['1e', 'Leveringen/diensten belast met 0% of niet bij u belast', false],
  ['2a', 'Leveringen/diensten waarbij de omzetbelasting naar u is verlegd', true],
  ['3a', 'Leveringen naar landen buiten de EU (uitvoer)', false],
  ['3b', 'Leveringen naar of diensten in landen binnen de EU', false],
  ['3c', 'Installatie/afstandsverkopen binnen de EU', false],
  ['4a', 'Leveringen/diensten uit landen buiten de EU', true],
  ['4b', 'Leveringen/diensten uit landen binnen de EU', true],
];

/** Rubriek voor een btw-tarief van een behandeling. */
export function rubriekVoor(tarief) {
  const t = Math.round(Number(tarief) * 100);
  if (t === 21) return '1a';
  if (t === 9) return '1b';
  if (t > 0) return '1c';
  return '1e';
}

/**
 * Berekent de aangifte.
 * omzet: [{prijs (incl. btw), btw, btw_tarief}], uitgaven: [{btw}]
 * Hele euro's, afgerond in het voordeel van de ondernemer: omzet en verschuldigde btw naar beneden, voorbelasting naar boven.
 */
export function btwAangifte(omzet, uitgaven) {
  const exact = Object.fromEntries(RUBRIEKEN.map(([r]) => [r, { omzet: 0, btw: 0 }]));
  for (const b of omzet) {
    const r = exact[rubriekVoor(b.btw_tarief)];
    r.omzet += b.prijs - b.btw;
    r.btw += b.btw;
  }
  const rubrieken = RUBRIEKEN.map(([code, naam, metBtw]) => ({
    code, naam, metBtw,
    omzet: Math.floor(round2(exact[code].omzet) + 1e-9),
    btw: metBtw ? Math.floor(round2(exact[code].btw) + 1e-9) : 0,
    exact: { omzet: round2(exact[code].omzet), btw: round2(exact[code].btw) },
  }));
  const voorbelastingExact = round2(uitgaven.reduce((s, u) => s + (Number(u.btw) || 0), 0));
  const v5a = rubrieken.reduce((s, r) => s + r.btw, 0);
  const v5b = Math.ceil(voorbelastingExact - 1e-9);
  return {
    rubrieken,
    '5a': v5a, '5b': v5b, '5g': v5a - v5b,
    exact: { '5b': voorbelastingExact },
    specificatie: { omzet, uitgaven },
  };
}
