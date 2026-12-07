// Agenda: tijden, overlap, bevestigingsmail en agenda-uitnodiging (.ics)

export const TZ = 'Europe/Amsterdam';
const DAGEN = ['zondag', 'maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag'];
const MAANDEN = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];

export const isTijd = (s) => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
export const naarMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
export const naarTijd = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** Eindtijd uit begintijd en duur in uren, naar boven afgerond op een kwartier (minstens 15 minuten, uiterlijk 23:45). */
export function eindTijd(begin, uren) {
  const duur = Math.max(15, Math.ceil((Number(uren) || 0) * 60 / 15 - 1e-9) * 15);
  return naarTijd(Math.min(naarMin(begin) + duur, 23 * 60 + 45));
}

/** Overlappen twee tijdvakken (HH:MM)? Aansluitend (11:00-12:00 en 12:00-13:00) telt niet. */
export const overlapt = (a, b) => a.begin < b.eind && b.begin < a.eind;

/** "woensdag 9 december 2026" */
export function datumLang(datum) {
  const [j, m, d] = datum.split('-').map(Number);
  const dag = new Date(Date.UTC(j, m - 1, d)).getUTCDay();
  return `${DAGEN[dag]} ${d} ${MAANDEN[m - 1]} ${j}`;
}

/** Lokale tijd in Nederland naar UTC (houdt rekening met zomer- en wintertijd). */
export function naarUtc(datum, tijd) {
  const [j, m, d] = datum.split('-').map(Number);
  const [u, mi] = tijd.split(':').map(Number);
  const gok = Date.UTC(j, m - 1, d, u, mi);
  const verschil = (ms) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
      .formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - ms;
  };
  let ms = gok - verschil(gok);
  ms = gok - verschil(ms);
  return new Date(ms);
}

const icsTijd = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const icsTekst = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
function vouw(regel) {
  const uit = [];
  let r = regel;
  while (Buffer.byteLength(r) > 74) {
    let n = 74;
    while (Buffer.byteLength(r.slice(0, n)) > 74) n--;
    uit.push(r.slice(0, n));
    r = ' ' + r.slice(n);
  }
  uit.push(r);
  return uit.join('\r\n');
}

/** Agenda-uitnodiging zodat de klant de afspraak met één tik in de eigen agenda zet. Bij annuleren: METHOD:CANCEL. */
export function maakIcs({ id, datum, begin, eind, titel, omschrijving, locatie, organisator, volgnummer = 0, annuleren = false }) {
  const regels = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Boost4Business//B4B Praktijk//NL', 'CALSCALE:GREGORIAN',
    `METHOD:${annuleren ? 'CANCEL' : 'PUBLISH'}`,
    'BEGIN:VEVENT',
    `UID:afspraak-${id}@b4b-praktijk`,
    `SEQUENCE:${volgnummer}`,
    `DTSTAMP:${icsTijd(new Date())}`,
    `DTSTART:${icsTijd(naarUtc(datum, begin))}`,
    `DTEND:${icsTijd(naarUtc(datum, eind))}`,
    `SUMMARY:${icsTekst(titel)}`,
    omschrijving ? `DESCRIPTION:${icsTekst(omschrijving)}` : null,
    locatie ? `LOCATION:${icsTekst(locatie)}` : null,
    organisator?.email ? `ORGANIZER;CN=${icsTekst(organisator.naam || organisator.email)}:mailto:${organisator.email}` : null,
    `STATUS:${annuleren ? 'CANCELLED' : 'CONFIRMED'}`,
    'END:VEVENT', 'END:VCALENDAR',
  ].filter(Boolean);
  return regels.map(vouw).join('\r\n') + '\r\n';
}

/** Standaardtekst van de bevestigings- of annuleringsmail. */
export function mailTekst(soort, { voornaam, handelsnaam, datum, begin, eind, diensten, adres, eigenaar, telefoon }) {
  const groet = `Hartelijke groet,\n${eigenaar || handelsnaam}${telefoon ? '\n' + telefoon : ''}`;
  if (soort === 'annulering') {
    return {
      onderwerp: `Afspraak geannuleerd: ${datumLang(datum)} om ${begin}`,
      tekst: `Beste ${voornaam},\n\nJe afspraak bij ${handelsnaam} op ${datumLang(datum)} om ${begin} uur is geannuleerd.\n\nWil je een nieuwe afspraak maken? Laat het me gerust weten.\n\n${groet}`,
    };
  }
  return {
    onderwerp: `Bevestiging van je afspraak op ${datumLang(datum)} om ${begin}`,
    tekst: `Beste ${voornaam},\n\nHierbij bevestig ik je afspraak bij ${handelsnaam}.\n\nDatum: ${datumLang(datum)}\nTijd: ${begin} - ${eind} uur\nBehandeling: ${diensten.join(', ')}${adres ? `\nAdres: ${adres}` : ''}\n\nIn de bijlage zit een agenda-uitnodiging, zodat je de afspraak eenvoudig in je eigen agenda zet.\nKun je onverhoopt niet? Laat het me dan zo snel mogelijk weten.\n\n${groet}`,
  };
}
