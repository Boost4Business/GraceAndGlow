// Frontend (vanilla JS, geen build-stap nodig)

const $ = (s, el = document) => el.querySelector(s);
const root = $('#root');
const dlg = $('#dlg');

const NAV = [['dashboard', 'Dashboard'], ['agenda', 'Agenda'], ['behandelingen', 'Behandelingen'], ['klanten', 'Klanten'], ['facturen', 'Facturen'],
  ['uitgaven', 'Uitgaven'], ['assortiment', 'Assortiment'], ['instellingen', 'Instellingen']];
const TABS = [['dashboard', 'Overzicht'], ['agenda', 'Agenda'], ['behandelingen', 'Behandelingen'], ['klanten', 'Klanten']];
const MEER = ['facturen', 'uitgaven', 'assortiment', 'instellingen'];
const PRODUCT = 'B4B Praktijk';
let MERK = [{ naam: PRODUCT, ondertitel: '' }];
const merkNamen = () => MERK.map((m) => m.naam);
const MAANDEN = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];

let META = null;
const filt = { onderdeel: 'Totaal', q: '', per: 'jaar', status: '', jaar: '' };

// ---------- helpers ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const eur = (n) => '€ ' + Number(n || 0).toLocaleString('nl-NL', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const eur0 = (n) => '€ ' + Math.round(n || 0).toLocaleString('nl-NL');
const pd = (s) => { const [a, b, c] = s.split('-').map(Number); return new Date(a, b - 1, c); };
const dnl = (s) => (s ? pd(s).toLocaleDateString('nl-NL', { day: 'numeric', month: 'short', year: 'numeric' }) : '–');
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const vandaag = () => iso(new Date());
const num = (s) => { const n = parseFloat(String(s).replace(',', '.')); return Number.isFinite(n) ? n : 0; };
const nl = (n) => Number(n || 0).toLocaleString('nl-NL');
const dec = (n) => String(n ?? '').replace('.', ',');
const tag = (o) => `<span class="tag t-${esc(o)}">${esc(o)}</span>`;
const stTag = (s) => `<span class="tag st-${esc(s)}">${s === 'verzonden' ? 'openstaand' : esc(s)}</span>`;
const behSt = (b) => (b.factuur_id ? stTag(b.factuur_status) : '<span class="tag st-open">open</span>');
const dot = (o) => `<i class="dot t-${esc(o)}" title="${esc(o)}"></i>`;
const opts = (list, sel, labels = {}) => list.map((o) => `<option value="${esc(o)}" ${o === sel ? 'selected' : ''}>${esc(labels[o] ?? o)}</option>`).join('');

function toast(t) {
  const e = $('#toast');
  e.textContent = t;
  e.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => e.classList.remove('show'), 2600);
}

async function api(method, url, body) {
  const isForm = body instanceof FormData;
  const r = await fetch('/api' + url, {
    method, credentials: 'same-origin',
    headers: body && !isForm ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
  });
  if (r.status === 401 && url !== '/login') { showLogin(); throw new Error('Niet ingelogd'); }
  if (r.status === 403 && url !== '/wachtwoord' && META?.ik?.moet_wijzigen) { showWijzig(); throw new Error('Niet ingelogd'); }
  const data = r.headers.get('content-type')?.includes('json') ? await r.json() : null;
  if (!r.ok) throw new Error(data?.fout || 'Er ging iets mis');
  return data;
}
const run = (fn) => async (...a) => { try { await fn(...a); } catch (e) { if (e.message !== 'Niet ingelogd') toast(e.message); } };

function periode() {
  const t = new Date(), j = filt.jaar || String(t.getFullYear());
  if (filt.per === 'maand') return { van: iso(new Date(t.getFullYear(), t.getMonth(), 1)), tot: iso(new Date(t.getFullYear(), t.getMonth() + 1, 0)) };
  if (filt.per === 'kwartaal') { const q = Math.floor(t.getMonth() / 3) * 3; return { van: iso(new Date(t.getFullYear(), q, 1)), tot: iso(new Date(t.getFullYear(), q + 3, 0)) }; }
  if (filt.per === 'alles') return {};
  return { van: `${j}-01-01`, tot: `${j}-12-31` };
}
const qs = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== '' && v !== 'Totaal')).toString();
const ondSel = (alle = META.onderdelen) => `<select id="fOnd" aria-label="Onderdeel">${opts(['Totaal', ...alle], filt.onderdeel, { Totaal: 'Alle onderdelen' })}</select>`;
const perSel = () => `<select id="fPer" aria-label="Periode">${opts(['jaar', 'kwartaal', 'maand', 'alles'], filt.per, { jaar: 'Dit jaar', kwartaal: 'Dit kwartaal', maand: 'Deze maand', alles: 'Alles' })}</select>`;

// ---------- login ----------
function showLogin() {
  if (dlg.open) dlg.close();
  root.innerHTML = `<div class="login"><form id="loginForm"><div class="merk">${MERK.find((m) => m.logo) ? `<img class="logo" src="${MERK.find((m) => m.logo).logo}.png" alt="">` : ''}${MERK.map((m) => `<h1>${esc(m.naam)}</h1>${m.ondertitel ? `<p>${esc(m.ondertitel)}</p>` : ''}`).join('')}</div>
    <div><label for="gn">Gebruikersnaam</label><input id="gn" autocomplete="username" autocapitalize="none" spellcheck="false" required autofocus></div>
    <div><label for="pw">Wachtwoord</label><input id="pw" type="password" autocomplete="current-password" required></div>
    <button class="btn" type="submit">Inloggen</button><div class="err" id="loginErr"></div><p class="product">${PRODUCT}</p></form></div>`;
  $('#loginForm').onsubmit = async (e) => {
    e.preventDefault();
    try { await api('POST', '/login', { gebruikersnaam: $('#gn').value.trim(), wachtwoord: $('#pw').value }); await start(); }
    catch (err) { $('#loginErr').textContent = err.message; }
  };
}

// Eerste keer inloggen met een initieel wachtwoord: eerst een eigen wachtwoord kiezen
function showWijzig() {
  if (dlg.open) dlg.close();
  root.innerHTML = `<div class="login"><form id="wwForm"><div class="merk"><h1>Welkom${META?.gebruiker ? ' ' + esc(META.gebruiker) : ''}</h1><p>Kies een eigen wachtwoord voordat je verdergaat.</p></div>
    ${wwVelden()}<button class="btn" type="submit">Wachtwoord opslaan</button><div class="err" id="wwErr"></div>
    <p class="product"><a href="#" data-act="logout" style="color:inherit">Uitloggen</a></p></form></div>`;
  $('#wwForm').onsubmit = async (e) => {
    e.preventDefault();
    try { await wachtwoordOpslaan(); META = await api('GET', '/me'); toast('Je wachtwoord is opgeslagen'); render(); }
    catch (err) { $('#wwErr').textContent = err.message; }
  };
}
const wwVelden = () => `<div><label for="wwH">Huidig wachtwoord</label><input id="wwH" type="password" autocomplete="current-password" required></div>
  <div><label for="wwN">Nieuw wachtwoord (minstens 8 tekens)</label><input id="wwN" type="password" autocomplete="new-password" minlength="8" required></div>
  <div><label for="wwN2">Nieuw wachtwoord nog een keer</label><input id="wwN2" type="password" autocomplete="new-password" required></div>`;
async function wachtwoordOpslaan() {
  if ($('#wwN').value !== $('#wwN2').value) throw new Error('De nieuwe wachtwoorden zijn niet gelijk');
  await api('POST', '/wachtwoord', { huidig: $('#wwH').value, nieuw: $('#wwN').value });
}
function mijnWachtwoord() {
  openDlg('Mijn wachtwoord wijzigen', `<div class="form" style="grid-template-columns:minmax(0,1fr)">${wwVelden()}</div><div class="err" id="wwErr"></div>`,
    '<button class="btn ghost" data-close>Annuleren</button><button class="btn" data-act="wwOpslaan">Opslaan</button>');
}

// ---------- shell ----------
function shell(cur, inner) {
  const nav = NAV.map(([h, t]) => `<a href="#${h}" class="${h === cur ? 'on' : ''}">${t}</a>`).join('');
  const tabs = TABS.map(([h, t]) => `<a href="#${h}" class="${h === cur ? 'on' : ''}">${t}</a>`).join('')
    + `<a href="#" data-act="meer" class="${MEER.includes(cur) ? 'on' : ''}">Meer</a>`;
  root.innerHTML = `<div class="app"><nav class="rail" aria-label="Hoofdmenu">
    <div class="brand">${MERK.find((m) => m.logo) ? `<img class="logo" src="${MERK.find((m) => m.logo).logo}-wit.png" alt="">` : '<img src="icon.svg" width="30" height="30" alt="">'}<span>${merkNamen().map(esc).join('<br>')}</span></div>${nav}
    <div class="foot"><a href="#" class="wie" data-act="mijnWw" title="Mijn wachtwoord wijzigen">${esc(META.ik?.naam || META.gebruiker || '')}</a><a href="#" data-act="logout" style="padding:0;color:inherit">Uitloggen</a><div class="product">${PRODUCT}</div></div></nav>
    <main id="main">${inner}</main></div><nav class="tabs" aria-label="Menu">${tabs}</nav>`;
}
function meer() {
  openDlg('Meer', `<div class="meer">${MEER.map((h) => `<a href="#${h}" data-go="${h}">${NAV.find((n) => n[0] === h)[1]}</a>`).join('')}<a href="#" data-act="mijnWw">Mijn wachtwoord wijzigen</a><a href="#" data-act="logout">Uitloggen</a></div>`);
}

// ---------- tabellen ----------
function behTable(list, { klant = true, actie = true } = {}) {
  if (!list.length) return '<div class="empty">Geen behandelingen gevonden.</div>';
  return `<div class="scroll"><table class="list"><thead><tr><th>Datum</th>${klant ? '<th>Klant</th>' : ''}<th>Dienst</th><th class="num">Uren</th><th class="num">Bedrag</th><th>Status</th>${actie ? '<th></th>' : ''}</tr></thead><tbody>
  ${list.map((b) => `<tr class="click" data-beh="${b.id}" tabindex="0"><td class="xh nw">${dnl(b.datum)}</td>
    ${klant ? `<td class="a nw">${esc(b.klant_naam)}</td>` : ''}
    <td class="${klant ? 'c' : 'a'}">${dot(b.onderdeel)}${esc(b.omschrijving)}<span class="m"> · ${dnl(b.datum)}</span></td>
    <td class="num xh">${nl(b.duur)}</td><td class="num b">${eur(b.prijs)}</td><td class="d">${behSt(b)}</td>
    ${actie ? `<td class="e">${b.factuur_id ? '' : `<button class="btn sm ghost" data-mkfac="${b.id}">Factureren</button>`}</td>` : ''}</tr>`).join('')}
  </tbody></table></div>`;
}
let behCache = [];

// ---------- schermen ----------
const VIEWS = {
  async dashboard() {
    const d = await api('GET', '/dashboard?' + qs({ jaar: filt.jaar, onderdeel: filt.onderdeel }));
    const recent = await api('GET', '/behandelingen?limit=6');
    behCache = recent;
    const t = d.totaal, mx = Math.max(1, ...d.maanden.map((m) => Math.max(m.omzet, m.kosten)));
    const uur = new Date().getHours(), groet = uur < 12 ? 'Goedemorgen' : uur < 18 ? 'Goedemiddag' : 'Goedenavond';
    return `<div class="head"><div><h1>${groet}${META.gebruiker ? ' ' + esc(META.gebruiker) : ''}</h1><p>Zo staat ${d.jaar} ervoor.${d.nietGefactureerd ? ` ${d.nietGefactureerd} behandeling(en) nog niet gefactureerd.` : ''}</p></div>
      <select id="fJaar" aria-label="Jaar" style="width:auto">${opts(d.jaren, d.jaar)}</select></div>
    <div class="kpis">
      <div class="kpi"><span>Omzet excl. btw</span><b>${eur0(t.omzet)}</b></div>
      <div class="kpi"><span>Uitgaven excl. btw</span><b>${eur0(t.kosten)}</b></div>
      <div class="kpi"><span>Winst vóór belasting</span><b>${eur0(t.winst)}</b></div>
      <div class="kpi"><span>Reserve belasting (${Math.round(d.reserve_pct * 100)}%)</span><b>${eur0(t.reserve)}</b></div>
      <div class="kpi"><span>Netto per uur</span><b>${eur(t.netto_per_uur)}</b></div>
      <div class="kpi"><span>Openstaande facturen</span><b>${eur0(d.open.bedrag)}</b></div>
    </div>
    <div class="grid2">
      <div class="card"><div class="head" style="margin:0 0 12px"><h2>Per maand</h2><div class="seg" role="group" aria-label="Onderdeel">${['Totaal', ...META.onderdelen].map((o) => `<button data-ond="${o}" class="${filt.onderdeel === o ? 'on' : ''}">${o}</button>`).join('')}</div></div>
        <div class="bars">${d.maanden.map((m, i) => `<div class="bar" title="${MAANDEN[i]}: omzet ${eur0(m.omzet)}, uitgaven ${eur0(m.kosten)}"><i style="height:${(m.omzet / mx) * 100}%"></i><i class="u" style="height:${(m.kosten / mx) * 100}%"></i></div>`).join('')}</div>
        <div class="months">${MAANDEN.map((m) => `<span>${m}</span>`).join('')}</div>
        <div class="legend"><span><i style="background:var(--berry)"></i>Omzet excl. btw</span><span><i style="background:var(--gold)"></i>Uitgaven${filt.onderdeel !== 'Totaal' ? ' (incl. deel algemeen)' : ''}</span></div></div>
      <div class="card"><h2>Per onderdeel</h2><div class="scroll"><table class="stack"><thead><tr><th>Onderdeel</th><th class="num">Omzet</th><th class="num">Winst</th><th class="num">Uren</th><th class="num">Netto/uur</th></tr></thead><tbody>
        ${d.perOnderdeel.map((r) => `<tr><td data-l="Onderdeel">${tag(r.onderdeel)}</td><td class="num" data-l="Omzet">${eur0(r.omzet)}</td><td class="num" data-l="Winst">${eur0(r.winst)}</td><td class="num" data-l="Uren">${nl(r.uren)}</td><td class="num" data-l="Netto/uur">${eur(r.netto_per_uur)}</td></tr>`).join('')}
        <tr><td data-l=""><b>Totaal</b></td><td class="num" data-l="Omzet"><b>${eur0(t.omzet)}</b></td><td class="num" data-l="Winst"><b>${eur0(t.winst)}</b></td><td class="num" data-l="Uren"><b>${nl(t.uren)}</b></td><td class="num" data-l="Netto/uur"><b>${eur(t.netto_per_uur)}</b></td></tr></tbody></table></div>
        <p class="note">Algemene kosten (${eur0(t.algemeen)}) zijn naar rato van omzet over de onderdelen verdeeld.</p></div>
    </div>
    <div class="card" style="margin-top:16px"><div class="head" style="margin:0 0 8px"><h2>Recente behandelingen</h2><a href="#behandelingen" class="more">Alle behandelingen</a></div>${behTable(recent, { actie: false })}</div>`;
  },

  async agenda() {
    const ma = pd(agWeek), zo = pd(agWeek); zo.setDate(zo.getDate() + 6);
    const L = await api('GET', '/afspraken?' + qs({ van: agWeek, tot: iso(zo) }));
    afsCache = L;
    const dagen = [...Array(7)].map((_, i) => { const d = pd(agWeek); d.setDate(d.getDate() + i); return iso(d); });
    const actief = L.filter((a) => a.status !== 'geannuleerd');
    const uren = actief.reduce((s, a) => s + (tMin(a.eind) - tMin(a.begin)) / 60, 0);
    const vanU = Math.min(AG_VAN, ...L.map((a) => Math.floor(tMin(a.begin) / 60)));
    const totU = Math.max(AG_TOT, ...L.map((a) => Math.ceil(tMin(a.eind) / 60)));
    const titel = `${ma.getDate()} ${ma.getMonth() !== zo.getMonth() ? MAANDEN[ma.getMonth()] + ' ' : ''}– ${zo.getDate()} ${MAANDEN[zo.getMonth()]} ${zo.getFullYear()}`;
    const blok = (a, lane) => `<button class="afs t-${esc(a.diensten[0]?.onderdeel || '')} st-${a.status}" data-afs="${a.id}" style="top:${(tMin(a.begin) - vanU * 60) * AG_PX / 60}px;height:${Math.max(18, (tMin(a.eind) - tMin(a.begin)) * AG_PX / 60 - 2)}px;left:calc(${lane.i} * 100% / ${lane.n});width:calc(100% / ${lane.n} - 3px)" title="${esc(`${a.begin}–${a.eind} ${a.klant_naam}: ${a.diensten.map((x) => x.naam).join(', ')}`)}">
      <b>${a.begin} ${esc(a.klant_naam)}</b><span>${esc(a.diensten.map((x) => x.naam).join(', '))}</span>${afsIcoon(a)}</button>`;
    const grid = `<div class="wk" style="--uren:${totU - vanU};--px:${AG_PX}px"><div class="wk-k"></div>${dagen.map((d) => `<div class="wk-k${d === vandaag() ? ' nu' : ''}"><span>${DAGKORT[pd(d).getDay()]}</span> <b>${pd(d).getDate()}</b></div>`).join('')}
      <div class="wk-t">${[...Array(totU - vanU)].map((_, i) => `<span>${String(vanU + i).padStart(2, '0')}:00</span>`).join('')}</div>
      ${dagen.map((d) => { const A = L.filter((a) => a.datum === d); const lanes = banen(A); return `<div class="wk-dag${d === vandaag() ? ' nu' : ''}" data-slot="${d}" data-van="${vanU}">${A.map((a) => blok(a, lanes.get(a.id))).join('')}</div>`; }).join('')}</div>`;
    const lijst = `<div class="wl">${dagen.map((d) => { const A = L.filter((a) => a.datum === d); return `<div class="wl-dag${d === vandaag() ? ' nu' : ''}"><div class="wl-k"><b>${DAGLANG[pd(d).getDay()]} ${pd(d).getDate()} ${MAANDEN[pd(d).getMonth()]}</b><button class="btn sm ghost" data-newafs="${d}" aria-label="Afspraak op ${DAGLANG[pd(d).getDay()]} plannen">+</button></div>
      ${A.length ? A.map((a) => `<button class="wl-a t-${esc(a.diensten[0]?.onderdeel || '')} st-${a.status}" data-afs="${a.id}"><span class="tijd">${a.begin}<br>${a.eind}</span><span><b>${esc(a.klant_naam)}</b><br>${esc(a.diensten.map((x) => x.naam).join(', '))}</span>${afsIcoon(a)}</button>`).join('') : '<p class="leeg">Geen afspraken</p>'}</div>`; }).join('')}</div>`;
    return `<div class="head"><div><h1>Agenda</h1><p>Week ${weekNr(ma)} · ${titel} · ${actief.length} afspraken${actief.length ? `, ${nl(Math.round(uren * 4) / 4)} uur` : ''}</p></div>
      <div class="row-actions nowrap"><div class="seg" role="group" aria-label="Week"><button data-wk="-1" aria-label="Vorige week">‹<span class="lg"> Vorige</span></button><button data-wk="0" class="${agWeek === maandag(new Date()) ? 'on' : ''}">Deze week</button><button data-wk="1" aria-label="Volgende week"><span class="lg">Volgende </span>›</button></div>
      <button class="btn" data-act="newAfs">+ Nieuwe afspraak</button></div></div>
      <div class="card ag">${grid}${lijst}</div>
      <p class="note"><span class="lg">Klik in de agenda op een tijd om daar een afspraak te plannen.</span><span class="sm">Tik op + bij een dag om daar een afspraak te plannen.</span> ${META.mail ? 'Na het opslaan kun je de klant een bevestiging mailen met een agenda-uitnodiging.' : 'Stel bij Instellingen → E-mail je mail in om klanten een bevestiging te mailen.'}</p>`;
  },

  async behandelingen() {
    const L = await api('GET', '/behandelingen?' + qs({ ...periode(), onderdeel: filt.onderdeel, q: filt.q }));
    behCache = L;
    return `<div class="head"><div><h1>Behandelingen</h1><p>${L.length} behandelingen · ${L.filter((b) => !b.factuur_id).length} nog niet gefactureerd</p></div><button class="btn" data-act="newBeh">+ Nieuwe behandeling</button></div>
      <div class="filters"><input id="fQ" placeholder="Zoek klant of dienst" value="${esc(filt.q)}" aria-label="Zoeken">${ondSel()}${perSel()}</div>
      <div class="card">${behTable(L)}</div>`;
  },

  async klanten() {
    const L = await api('GET', '/klanten');
    const q = filt.q.toLowerCase();
    const F = L.filter((k) => !q || `${k.voornaam} ${k.achternaam} ${k.plaats} ${k.email} ${k.telefoon}`.toLowerCase().includes(q));
    const m = new Date().getMonth() + 1;
    const jarig = L.filter((k) => k.geboortedatum && Number(k.geboortedatum.slice(5, 7)) === m);
    return `<div class="head"><div><h1>Klanten</h1><p>${L.length} klanten${jarig.length ? ` · jarig deze maand: ${jarig.map((k) => esc(k.voornaam)).join(', ')}` : ''}</p></div><button class="btn" data-act="newKlant">+ Nieuwe klant</button></div>
      <div class="filters"><input id="fQ" placeholder="Zoek op naam, plaats, e-mail of telefoon" value="${esc(filt.q)}" aria-label="Zoeken"></div>
      <div class="cards">${F.map((k) => `<div class="ccard" data-klant="${k.id}" tabindex="0"><b>${esc(k.voornaam + ' ' + k.achternaam)}</b>
        <div>${k.nummer}${k.plaats ? ' · ' + esc(k.plaats) : ''}</div><div>${k.aantal} behandelingen · ${eur0(k.besteed)}${k.laatste ? ' · laatst ' + dnl(k.laatste) : ''}</div></div>`).join('') || '<div class="empty">Geen klanten gevonden.</div>'}</div>`;
  },

  async facturen() {
    const L = await api('GET', '/facturen?' + qs({ status: filt.status, onderdeel: filt.onderdeel }));
    const open = L.filter((f) => f.status === 'verzonden');
    return `<div class="head"><div><h1>Facturen</h1><p>${L.length} facturen${open.length ? ` · ${open.length} openstaand (${eur(open.reduce((s, f) => s + f.totaal, 0))})` : ''}</p></div></div>
      <div class="filters"><select id="fSt" aria-label="Status">${opts(['', 'concept', 'verzonden', 'betaald'], filt.status, { '': 'Alle statussen', verzonden: 'Openstaand', concept: 'Concept', betaald: 'Betaald' })}</select>${ondSel()}</div>
      <div class="card">${L.length ? `<div class="scroll"><table class="list"><thead><tr><th>Nummer</th><th>Datum</th><th>Klant</th><th>Onderdeel</th><th class="num">Bedrag</th><th>Status</th></tr></thead><tbody>
      ${L.map((f) => `<tr class="click" data-fac="${f.id}" tabindex="0"><td class="c nw">${esc(f.nummer)}<span class="m"> · ${dnl(f.datum)}</span></td><td class="xh nw">${dnl(f.datum)}</td><td class="a nw">${esc(f.klant_naam)}</td><td class="xh">${tag(f.onderdeel)}</td><td class="num b">${eur(f.totaal)}</td><td class="d">${stTag(f.status)}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">Nog geen facturen. Maak er een vanuit een behandeling.</div>'}</div>`;
  },

  async uitgaven() {
    const L = await api('GET', '/uitgaven?' + qs({ ...periode(), onderdeel: filt.onderdeel }));
    uitCache = L;
    return `<div class="head"><div><h1>Uitgaven</h1><p>${L.length} uitgaven · ${eur(L.reduce((s, u) => s + u.bedrag, 0))} incl. btw</p></div><button class="btn" data-act="newUit">+ Nieuwe uitgave</button></div>
      <div class="filters">${ondSel(META.uitgaveOnderdelen)}${perSel()}</div>
      <div class="card">${L.length ? `<div class="scroll"><table class="list"><thead><tr><th>Datum</th><th>Leverancier</th><th>Omschrijving</th><th>Onderdeel</th><th>Categorie</th><th class="num">Bedrag</th><th>Bon</th></tr></thead><tbody>
      ${L.map((u) => `<tr class="click" data-edituit="${u.id}" tabindex="0"><td class="xh nw">${dnl(u.datum)}</td><td class="a">${esc(u.leverancier) || '–'}</td><td class="c">${esc(u.omschrijving)}<span class="m">${u.omschrijving ? ' · ' : ''}${dnl(u.datum)}</span></td><td class="d">${tag(u.onderdeel)}</td><td class="xh">${esc(u.categorie)}</td><td class="num b">${eur(u.bedrag)}</td><td class="xh">${u.bon_bestand ? `<a href="/api/uitgaven/${u.id}/bon" target="_blank" rel="noopener" style="color:var(--berry)">Bon</a>` : ''}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">Geen uitgaven in deze periode.</div>'}</div>`;
  },

  async assortiment() {
    dienstCache = await api('GET', '/diensten');
    return `<div class="head"><div><h1>Assortiment</h1><p>Klik op een dienst om naam, duur of actief te wijzigen. Inactieve diensten zie je wel, maar ze zijn niet te kiezen bij een nieuwe behandeling. Een nieuwe behandeling krijgt de prijs die op de behandeldatum geldt.</p></div><div class="row-actions nowrap"><button class="btn ghost" data-act="procent">Prijzen aanpassen met %</button><button class="btn" data-act="newDienst">+ Nieuwe dienst</button></div></div>
      ${META.onderdelen.map((o) => {
        const L = dienstCache.filter((d) => d.onderdeel === o);
        return `<div class="card" style="margin-bottom:14px"><h2>${tag(o)}</h2>${L.length ? `<div class="scroll"><table class="list"><thead><tr><th>Dienst</th><th class="num">Duur</th><th class="num">Prijs nu</th><th>Gepland</th><th>Actief</th><th></th></tr></thead><tbody>
        ${L.map((d) => `<tr class="click${d.actief ? '' : ' off'}" data-editdienst="${d.id}" tabindex="0"><td class="a">${esc(d.naam)}</td><td class="num c">${nl(d.duur)} uur</td><td class="num b">${d.huidige_prijs == null ? '–' : eur(d.huidige_prijs)}</td>
          <td class="xh">${d.gepland ? `<span class="tag" style="color:var(--gold)">${eur(d.gepland.prijs)} per ${dnl(d.gepland.van)}</span>` : ''}</td>
          <td class="d"><label class="chk"><input type="checkbox" data-actief="${d.id}" ${d.actief ? 'checked' : ''}> <span class="m">Actief</span></label></td>
          <td class="e"><button class="btn sm ghost" data-prijs="${d.id}">Prijs wijzigen</button></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">Nog geen diensten.</div>'}</div>`;
      }).join('')}`;
  },

  async instellingen() {
    const s = await api('GET', '/instellingen');
    const f = (k, l, extra = '') => `<div><label for="s_${k}">${l}</label><input id="s_${k}" data-inst="${k}" value="${esc(s[k])}" ${extra}></div>`;
    const T = [['bedrijf', 'Bedrijf'], ['belasting', 'Belasting en facturen'], ['mail', 'E-mail'], ['apparaten', 'Apparaten en export'], ...(META.ik?.rol === 'beheerder' ? [['gebruikers', 'Gebruikers']] : [])];
    const opslaan = '<div class="row-actions" style="margin-top:16px"><button class="btn" data-act="saveInst">Opslaan</button></div>';
    let body = '';
    if (instTab === 'bedrijf') body = `<div class="card"><h2>Handelsnamen</h2><p class="note" style="margin-top:0">Deze namen staan op facturen, in mails en in de app.</p><div class="form">
      ${META.onderdelen.map((o) => f('naam_' + o.toLowerCase(), 'Handelsnaam ' + o) + f('ondertitel_' + o.toLowerCase(), 'Ondertitel ' + o)).join('')}</div>
      <h2 style="margin-top:22px">Gegevens</h2><div class="form">
      ${f('eigenaar', 'Naam eigenaar')}${f('adres', 'Straat en huisnummer')}${f('postcode_plaats', 'Postcode en plaats')}${f('email', 'E-mail', 'type="email"')}
      ${f('telefoon', 'Telefoon')}${f('iban', 'Bankrekening (IBAN)')}${f('kvk', 'KvK-nummer')}${f('btw_nummer', 'Btw-nummer')}</div>${opslaan}</div>`;
    else if (instTab === 'belasting') body = `<div class="card narrow"><div class="form">
      <div class="full"><label for="s_btw_regeling">Btw-regeling</label><select id="s_btw_regeling" data-inst="btw_regeling">${opts(['KOR', 'BTW-plichtig'], s.btw_regeling)}</select></div>
      <div><label for="s_btw_tarief">Btw-tarief</label><select id="s_btw_tarief" data-inst="btw_tarief">${opts(['0.21', '0.09'], String(Number(s.btw_tarief)), { 0.21: '21%', 0.09: '9%' })}</select></div>
      <div><label for="s_reserve_pct">Belastingreserve</label><select id="s_reserve_pct" data-inst="reserve_pct">${opts(['0.2', '0.25', '0.3', '0.35', '0.4', '0.45'], String(Number(s.reserve_pct)), { 0.2: '20% van winst', 0.25: '25% van winst', 0.3: '30% van winst', 0.35: '35% van winst', 0.4: '40% van winst', 0.45: '45% van winst' })}</select></div>
      ${f('betaaltermijn_dagen', 'Betaaltermijn (dagen)', 'inputmode="numeric"')}
    </div><p class="note">Een wijziging van de btw-regeling geldt voor nieuwe behandelingen en uitgaven. Wat al is vastgelegd verandert niet.</p>${opslaan}</div>`;
    else if (instTab === 'mail') body = `<div class="narrow">${mailKaart(s)}</div>`;
    else if (instTab === 'gebruikers') body = await gebruikersKaart();
    else body = `${META.ik?.rol === 'beheerder' ? importKaart() : ''}<div class="grid2">${toegangKaart()}<div class="card"><h2>Exporteren</h2><p class="note" style="margin-top:0">CSV-bestanden openen in Excel.</p><div class="row-actions">
      ${['klanten', 'behandelingen', 'facturen', 'uitgaven'].map((x) => `<a class="btn sm ghost" style="display:inline-flex;align-items:center;text-decoration:none" href="/api/export/${x}.csv">${x[0].toUpperCase() + x.slice(1)}</a>`).join('')}</div></div></div>`;
    return `<div class="head"><div><h1>Instellingen</h1></div></div>
      <div class="seg itabs" role="tablist">${T.map(([k, l]) => `<button role="tab" data-itab="${k}" aria-selected="${k === instTab}" class="${k === instTab ? 'on' : ''}">${l}</button>`).join('')}</div>
      ${body}`;
  },
};
let instTab = 'bedrijf', gebrCache = [];
const importKaart = () => `<div class="card" style="margin-bottom:16px"><h2>Importeren uit Excel</h2>
  <p class="note" style="margin-top:0">Lees het spreadsheet in (tabbladen Klanten, Behandelingen, Uitgaven, Assortiment en Instellingen). Je ziet eerst wat er wordt ingelezen. Bij bevestigen worden klanten, behandelingen, facturen, uitgaven, het assortiment en de agenda <b>overschreven</b>; vlak daarvoor maakt de app een back-up. Gebruikers en mailinstellingen blijven staan.</p>
  <div class="row-actions"><input type="file" id="impBestand" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" style="max-width:380px"><button class="btn ghost" data-act="impVoorbeeld">Bekijk wat er wordt ingelezen</button></div></div>`;
async function importStuur(bevestig) {
  const f = $('#impBestand')?.files?.[0] || importStuur.bestand;
  if (!f) throw new Error('Kies eerst een Excel-bestand');
  importStuur.bestand = f;
  const fd = new FormData(); fd.append('bestand', f);
  return api('POST', '/import/excel' + (bevestig ? '?bevestig=1' : ''), fd);
}
async function importVoorbeeld() {
  const r = await importStuur(false);
  const I = r.instellingen, L = { naam_nagelstyling: 'Handelsnaam Nagelstyling', naam_kleuradvies: 'Handelsnaam Kleuradvies', naam_coaching: 'Handelsnaam Coaching', eigenaar: 'Eigenaar', adres: 'Adres', postcode_plaats: 'Postcode en plaats', email: 'E-mail', telefoon: 'Telefoon', iban: 'IBAN', kvk: 'KvK', btw_nummer: 'Btw-nummer', btw_regeling: 'Btw-regeling' };
  openDlg('Importeren uit Excel', `<div class="kpis"><div class="kpi"><span>Klanten</span><b>${r.klanten}</b></div><div class="kpi"><span>Behandelingen</span><b>${r.behandelingen}</b></div><div class="kpi"><span>Uitgaven</span><b>${r.uitgaven}</b></div><div class="kpi"><span>Diensten</span><b>${r.diensten}</b></div></div>
    <p>Omzet ${eur(r.omzet)} incl. btw · uitgaven ${eur(r.kosten)} incl. btw. Prijzen in het assortiment gelden vanaf ${dnl(r.prijzen_vanaf)}. Ingelezen behandelingen hebben nog geen factuur.</p>
    <h3 class="sec">Bedrijfsgegevens</h3><dl class="info">${Object.entries(L).filter(([k]) => I[k] != null).map(([k, l]) => `<dt>${l}</dt><dd>${esc(I[k])}${I[k.replace('naam_', 'ondertitel_')] && k.startsWith('naam_') ? ' – ' + esc(I[k.replace('naam_', 'ondertitel_')]) : ''}</dd>`).join('')}</dl>
    ${r.waarschuwingen.length ? `<h3 class="sec">Let op</h3><ul class="note" style="margin:0;padding-left:18px">${r.waarschuwingen.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}
    <p class="err" style="margin-top:14px">Dit vervangt wat nu in de app staat: ${r.nu.klanten} klanten, ${r.nu.behandelingen} behandelingen, ${r.nu.facturen} facturen en ${r.nu.uitgaven} uitgaven. Er wordt eerst een back-up gemaakt.</p>`,
  '<button class="btn ghost" data-close>Annuleren</button><button class="btn ghost danger" data-act="impBevestig">Overschrijven</button>');
}
async function gebruikersKaart() {
  gebrCache = await api('GET', '/gebruikers');
  return `<div class="card"><div class="head" style="margin:0 0 8px"><div><h2>Gebruikers</h2><p class="note" style="margin:4px 0 0">Iedere gebruiker logt in met een eigen gebruikersnaam en wachtwoord. Een nieuwe gebruiker kiest bij de eerste keer inloggen een eigen wachtwoord.</p></div><button class="btn" data-act="newGebr">+ Nieuwe gebruiker</button></div>
    <div class="scroll"><table class="list"><thead><tr><th>Naam</th><th>Gebruikersnaam</th><th>Rol</th><th>Status</th></tr></thead><tbody>
    ${gebrCache.map((g) => `<tr class="click${g.actief ? '' : ' off'}" data-gebr="${g.id}" tabindex="0"><td class="a">${esc(g.naam)}${g.id === META.ik.id ? ' <span class="note">(jij)</span>' : ''}</td><td class="c">${esc(g.gebruikersnaam)}</td><td class="b">${g.rol}</td>
      <td class="d"><span class="tag ${g.actief ? (g.moet_wijzigen ? 'st-verzonden' : 'st-betaald') : 'st-concept'}">${!g.actief ? 'inactief' : g.moet_wijzigen ? 'nog niet ingelogd' : 'actief'}</span></td></tr>`).join('')}</tbody></table></div></div>`;
}
function gebrForm(id) {
  const g = id ? gebrCache.find((x) => x.id === id) : { naam: '', gebruikersnaam: '', rol: 'gebruiker', actief: 1 };
  openDlg(id ? 'Gebruiker wijzigen' : 'Nieuwe gebruiker', `<div class="form">
    <div><label for="gN">Naam</label><input id="gN" value="${esc(g.naam)}" placeholder="bijv. Almiralda Bijker"></div>
    <div><label for="gG">Gebruikersnaam</label><input id="gG" value="${esc(g.gebruikersnaam)}" autocapitalize="none" spellcheck="false" placeholder="bijv. almiralda"></div>
    <div><label for="gR">Rol</label><select id="gR">${opts(['gebruiker', 'beheerder'], g.rol, { gebruiker: 'Gebruiker', beheerder: 'Beheerder (ook gebruikers beheren)' })}</select></div>
    <div><label for="gW">${id ? 'Nieuw initieel wachtwoord' : 'Initieel wachtwoord'}</label><input id="gW" autocomplete="off" placeholder="${id ? 'leeg laten = niet wijzigen' : 'minstens 8 tekens'}"></div>
    ${id ? `<div class="full"><label class="chk"><input type="checkbox" id="gA" ${g.actief ? 'checked' : ''}> Actief (kan inloggen)</label></div>` : ''}</div>
    <p class="note">Geef het initiële wachtwoord door aan de gebruiker. Bij de eerste keer inloggen kiest zij of hij een eigen wachtwoord.</p>`,
  `<button class="btn ghost" data-close>Annuleren</button><button class="btn" data-savegebr="${id || ''}">Opslaan</button>`);
}
async function saveGebr(id) {
  const body = { naam: v('gN'), gebruikersnaam: v('gG'), rol: v('gR') };
  const w = $('#gW').value;
  if (id) {
    await api('PUT', '/gebruikers/' + id, { ...body, actief: $('#gA').checked });
    if (w) await api('POST', `/gebruikers/${id}/wachtwoord`, { wachtwoord: w });
  } else await api('POST', '/gebruikers', { ...body, wachtwoord: w });
  closeDlg(); toast(w ? 'Opgeslagen. Geef het initiële wachtwoord door.' : 'Gebruiker opgeslagen');
  if (id === META.ik.id) META = await api('GET', '/me');
  render();
}
let dienstCache = [], uitCache = [];

// ---------- mail en toegang ----------
function mailKaart(s) {
  const P = META.mailproviders, prov = s.smtp_provider || (s.smtp_host ? 'anders' : '');
  const f = (k, l, extra = '') => `<div><label for="m_${k}">${l}</label><input id="m_${k}" data-mail="smtp_${k}" value="${esc(s['smtp_' + k] ?? '')}" ${extra}></div>`;
  return `<div class="card"><h2>E-mail versturen</h2>
    <p class="note" style="margin-top:0">Facturen gaan vanaf je eigen mailadres, via je eigen mailprovider. Status: <b>${META.mail ? 'ingesteld' : 'nog niet ingesteld'}</b>.</p>
    <div class="form">
      <div class="full"><label for="m_provider">Mailprovider</label><select id="m_provider" data-mail="smtp_provider"><option value="">Kies je provider…</option>${Object.entries(P).map(([k, p]) => `<option value="${k}" ${k === prov ? 'selected' : ''}>${esc(p.naam)}</option>`).join('')}</select></div>
      <p class="note full" id="m_tip" style="margin:0">${esc(P[prov]?.tip || '')}</p>
      ${f('from', 'Je e-mailadres (afzender)', 'type="email" autocomplete="email"')}
      ${f('user', 'Gebruikersnaam', 'autocomplete="username" placeholder="meestal je e-mailadres"')}
      <div><label for="m_pass">Wachtwoord${s.smtp_pass_ingesteld ? ' (opgeslagen)' : ''}</label><input id="m_pass" data-mail="smtp_pass" type="password" autocomplete="new-password" placeholder="${s.smtp_pass_ingesteld ? 'leeg laten = niet wijzigen' : ''}"></div>
      ${f('host', 'Server uitgaande mail (SMTP)')}
      ${f('port', 'Poort', 'inputmode="numeric"')}
      <div><label>&nbsp;</label><label class="chk"><input type="checkbox" id="m_secure" data-mail="smtp_secure" ${s.smtp_secure === 'true' ? 'checked' : ''}> SSL (poort 465)</label></div>
      <div class="full"><label class="chk"><input type="checkbox" id="m_bcc" data-mail="smtp_bcc" ${s.smtp_bcc !== 'false' ? 'checked' : ''}> Stuur mij een kopie van elke factuurmail</label></div>
    </div>
    <div class="row-actions" style="margin-top:14px"><button class="btn" data-act="saveMail">Mailgegevens opslaan</button><button class="btn ghost" data-act="testMail">Testmail naar mezelf</button></div></div>`;
}
function toegangKaart() {
  const adressen = [...new Set([location.origin, ...(META.adressen || [])])];
  return `<div class="card"><h2>Op andere apparaten gebruiken</h2>
    <p class="note" style="margin-top:0">De app draait op deze computer. Die moet aan staan om de app te gebruiken.</p>
    <h3 style="font-size:16px;margin:14px 0 6px">Thuis (zelfde wifi)</h3>
    <p style="margin:0">Open op je telefoon of tablet:</p>
    ${adressen.map((a) => `<p style="font:700 20px Outfit,Inter,sans-serif;margin:6px 0;overflow-wrap:anywhere">${esc(a)}</p>`).join('')}
    <p class="note">Werkt <i>localhost</i> niet op je telefoon, gebruik dan het adres met cijfers dat het startscript toont.</p>
    <h3 style="font-size:16px;margin:14px 0 6px">Onderweg</h3>
    <p style="margin:0">Installeer de gratis app <b>Tailscale</b> op deze computer en op je telefoon en log op beide in met hetzelfde account. Open dan <b>http://&lt;naam-van-deze-computer&gt;:3000</b>. Alleen jouw eigen apparaten kunnen erbij.</p>
    <h3 style="font-size:16px;margin:14px 0 6px">Als app op je telefoon</h3>
    <p style="margin:0">iPhone: Safari → deelknop → <i>Zet op beginscherm</i>. Android: Chrome → menu → <i>Toevoegen aan startscherm</i>.</p></div>`;
}
async function saveMail() {
  const body = {};
  document.querySelectorAll('[data-mail]').forEach((el) => { body[el.dataset.mail] = el.type === 'checkbox' ? String(el.checked) : el.value; });
  if (!body.smtp_host) return toast('Vul de server voor uitgaande mail in');
  if (!body.smtp_from) return toast('Vul je e-mailadres in');
  if (!body.smtp_user) body.smtp_user = body.smtp_from;
  await api('PUT', '/instellingen', body);
  META = await api('GET', '/me');
  toast('Mailgegevens opgeslagen');
  render();
}

let cur = 'dashboard';
async function render() {
  const h = location.hash.slice(1);
  cur = VIEWS[h] ? h : 'dashboard';
  try {
    const html = await VIEWS[cur]();
    shell(cur, html);
  } catch (e) {
    if (e.message !== 'Niet ingelogd') shell(cur, `<div class="empty">${esc(e.message)}</div>`);
  }
}

// ---------- dialogen ----------
function openDlg(title, body, foot) {
  dlg.innerHTML = `<div class="dlg-h"><h2>${title}</h2><button class="x" data-close aria-label="Sluiten">×</button></div><div class="dlg-b">${body}</div>${foot ? `<div class="dlg-f">${foot}</div>` : ''}`;
  if (!dlg.open) dlg.showModal();
}
const closeDlg = () => dlg.open && dlg.close();
const v = (id) => ($('#' + id)?.value ?? '').trim();

// Nieuwe behandeling
let draft = [], dprijzen = {}, dKlanten = [], dDiensten = [];
async function newBeh(klantId) {
  [dKlanten, dDiensten] = await Promise.all([api('GET', '/klanten'), api('GET', '/diensten')]);
  dDiensten = dDiensten.filter((d) => d.actief);
  if (!dDiensten.length) return toast('Voeg eerst een dienst toe in het assortiment');
  dprijzen = await api('GET', '/diensten/prijzen-op/' + vandaag());
  draft = [line(dDiensten[0].id)];
  openDlg('Nieuwe behandeling', `<div class="form"><div><label for="nbDat">Datum</label><input type="date" id="nbDat" value="${vandaag()}"></div>
    <div><label for="nbKl">Klant</label><select id="nbKl"><option value="">Kies een klant…</option>${dKlanten.map((k) => `<option value="${k.id}" ${k.id == klantId ? 'selected' : ''}>${esc(k.voornaam + ' ' + k.achternaam)} (${k.nummer})</option>`).join('')}</select>
    <a href="#" data-act="quickKlant" style="color:var(--berry);font-size:14px">+ nieuwe klant</a></div></div>
    <h3 style="margin:18px 0 8px;font-size:16px">Diensten</h3><div id="lines"></div><button class="btn sm ghost" data-act="addLine" style="margin-top:8px">+ Dienst toevoegen</button><p class="note" id="nbTot"></p>`,
  `<button class="btn ghost" data-close>Annuleren</button><button class="btn ghost" data-act="saveBeh">Opslaan</button><button class="btn" data-act="saveBehFac">Opslaan en factureren</button>`);
  drawLines();
}
function line(id) { const d = dDiensten.find((x) => x.id === id); return { dienst_id: id, duur: d.duur, prijs: dprijzen[id] ?? 0 }; }
function drawLines() {
  $('#lines').innerHTML = draft.map((l, i) => `<div class="lrow"><div class="ld"><label for="ld${i}">Dienst</label><select id="ld${i}" data-ld="${i}">${META.onderdelen.map((o) => `<optgroup label="${o}">${dDiensten.filter((a) => a.onderdeel === o).map((a) => `<option value="${a.id}" ${a.id === l.dienst_id ? 'selected' : ''}>${esc(a.naam)}</option>`).join('')}</optgroup>`).join('')}</select></div>
    <div><label for="lu${i}">Uren</label><input id="lu${i}" data-lu="${i}" value="${dec(l.duur)}" inputmode="decimal"></div><div><label for="lp${i}">Prijs incl. btw</label><input id="lp${i}" data-lp="${i}" value="${Number(l.prijs).toFixed(2).replace('.', ',')}" inputmode="decimal"></div>
    <button class="x" data-rm="${i}" aria-label="Dienst verwijderen">×</button></div>`).join('');
  $('#nbTot').innerHTML = `Totaal <b>${eur(draft.reduce((s, l) => s + l.prijs, 0))}</b> · ${nl(draft.reduce((s, l) => s + l.duur, 0))} uur. De prijs is die van de behandeldatum; prijs en uren zijn aan te passen.`;
}
async function saveBeh(factureren) {
  const klant_id = Number(v('nbKl'));
  if (!klant_id) return toast('Kies een klant');
  const r = await api('POST', '/behandelingen', { datum: v('nbDat'), klant_id, regels: draft, factureren });
  closeDlg();
  if (factureren && r.facturen.length) { await render(); return showFac(r.facturen[0].id); }
  toast(`${r.behandelingen.length} behandeling(en) opgeslagen`);
  render();
}

// Behandeling bekijken of wijzigen
function showBeh(id) {
  const b = behCache.find((x) => x.id === id);
  const vast = b.factuur_id && b.factuur_status !== 'concept';
  const kop = `<p class="sub">${tag(b.onderdeel)} <a href="#" data-klant="${b.klant_id}">${esc(b.klant_naam)}</a> · ${behSt(b)}${b.factuur_nummer ? ` · factuur <a href="#" data-fac="${b.factuur_id}">${esc(b.factuur_nummer)}</a>` : ''}</p>`;
  if (vast) {
    return openDlg(`Behandeling ${b.nummer}`, `${kop}<dl class="info"><dt>Dienst</dt><dd>${esc(b.omschrijving)}</dd><dt>Datum</dt><dd>${dnl(b.datum)}</dd><dt>Uren</dt><dd>${nl(b.duur)}</dd><dt>Prijs incl. btw</dt><dd>${eur(b.prijs)}</dd></dl>
      <p class="note">Deze behandeling staat op een verzonden of betaalde factuur en kan niet meer worden gewijzigd.</p>`,
    `<button class="btn ghost" data-close>Sluiten</button><button class="btn" data-fac="${b.factuur_id}">Factuur bekijken</button>`);
  }
  openDlg(`Behandeling ${b.nummer}`, `${kop}<div class="form">
    <div class="full"><label for="ebO">Dienst (omschrijving)</label><input id="ebO" value="${esc(b.omschrijving)}"></div>
    <div><label for="ebD">Datum</label><input id="ebD" type="date" value="${b.datum}"></div>
    <div><label for="ebU">Uren</label><input id="ebU" value="${dec(b.duur)}" inputmode="decimal"></div>
    <div><label for="ebP">Prijs incl. btw</label><input id="ebP" value="${Number(b.prijs).toFixed(2).replace('.', ',')}" inputmode="decimal"></div></div>
    <p class="note">Het btw-tarief blijft zoals het was bij het vastleggen.</p>`,
  `<button class="btn ghost danger" data-delbeh="${id}">Verwijderen</button>${b.factuur_id ? '' : `<button class="btn ghost" data-mkfac="${b.id}">Factureren</button>`}<button class="btn" data-savebeh="${id}">Opslaan</button>`);
}

// ---------- agenda ----------
const AG_VAN = 8, AG_TOT = 21, AG_PX = 48;
const DAGKORT = ['zo', 'ma', 'di', 'wo', 'do', 'vr', 'za'];
const DAGLANG = ['zondag', 'maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag'];
const tMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const mTijd = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const maandag = (d) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return iso(x); };
const weekNr = (d) => { const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7)); return Math.ceil(((t - Date.UTC(t.getUTCFullYear(), 0, 1)) / 864e5 + 1) / 7); };
const datumLang = (s) => `${DAGLANG[pd(s).getDay()]} ${pd(s).getDate()} ${MAANDEN[pd(s).getMonth()]} ${pd(s).getFullYear()}`;
const TIJDEN = [...Array(4 * 18)].map((_, i) => mTijd(6 * 60 + i * 15)); // 06:00 – 23:45
const afsIcoon = (a) => (a.status === 'afgerond' ? '<i class="ic" title="Afgerond">✓</i>' : a.status === 'geannuleerd' ? '<i class="ic" title="Geannuleerd">×</i>' : a.bevestigd_op ? '<i class="ic" title="Bevestiging gemaild">✉</i>' : '');
let agWeek = maandag(new Date()), afsCache = [];
// Overlappende afspraken naast elkaar zetten
function banen(A) {
  const uit = new Map(), groepen = [];
  [...A].sort((a, b) => a.begin.localeCompare(b.begin)).forEach((a) => {
    let g = groepen.find((x) => x.eind > a.begin);
    if (!g) { g = { eind: a.eind, banen: [] }; groepen.push(g); }
    let i = g.banen.findIndex((e) => e <= a.begin);
    if (i < 0) { i = g.banen.length; g.banen.push(a.eind); } else g.banen[i] = a.eind;
    if (a.eind > g.eind) g.eind = a.eind;
    uit.set(a.id, { i, g });
  });
  uit.forEach((v, k) => uit.set(k, { i: v.i, n: v.g.banen.length }));
  return uit;
}

// Afspraak plannen of wijzigen
let afs = null; // concept: {id?, datum, begin, eind, eindHand, klant_id, diensten: [id], opmerking, mailen}
async function afsForm(start = {}) {
  [dKlanten, dDiensten] = await Promise.all([api('GET', '/klanten'), api('GET', '/diensten')]);
  if (!dDiensten.some((d) => d.actief)) return toast('Voeg eerst een dienst toe in het assortiment');
  afs = { datum: vandaag(), begin: '10:00', klant_id: '', diensten: [dDiensten.find((d) => d.actief).id], opmerking: '', eindHand: false, ...start };
  if (afs.id && afs.eind) afs.eindHand = afs.eind !== afsEind();
  if (!afs.eind) afs.eind = afsEind();
  if (afs.mailen === undefined) afs.mailen = !afs.id && afsKanMailen();
  tekenAfsForm();
}
const afsKanMailen = () => !!(META.mail && dKlanten.find((k) => k.id === +afs.klant_id)?.email);
function afsEind() {
  const uren = afs.diensten.reduce((s, id) => s + (dDiensten.find((d) => d.id === +id)?.duur || 0), 0);
  return mTijd(Math.min(tMin(afs.begin) + Math.max(15, Math.ceil(uren * 4 - 1e-9) * 15), 23 * 60 + 45));
}
function tekenAfsForm() {
  const kies = (d) => dDiensten.filter((x) => x.actief || +d === x.id);
  const kl = dKlanten.find((k) => k.id === +afs.klant_id);
  openDlg(afs.id ? 'Afspraak wijzigen' : 'Nieuwe afspraak', `<div class="form">
    <div class="full"><label for="afD">Datum</label><input type="date" id="afD" value="${afs.datum}"></div>
    <div><label for="afB">Begintijd</label><select id="afB">${opts(TIJDEN, afs.begin)}</select></div>
    <div><label for="afE">Eindtijd</label><select id="afE">${opts(TIJDEN.filter((t) => t > afs.begin), afs.eind)}</select></div>
    <div class="full"><label for="afK">Klant</label><select id="afK"><option value="">Kies een klant…</option>${dKlanten.map((k) => `<option value="${k.id}" ${k.id === +afs.klant_id ? 'selected' : ''}>${esc(k.voornaam + ' ' + k.achternaam)} (${k.nummer})</option>`).join('')}</select>
      <a href="#" data-act="afsKlant" style="color:var(--berry);font-size:14px">+ nieuwe klant</a></div></div>
    <h3 style="margin:18px 0 8px;font-size:16px">Diensten</h3>
    <div id="afL">${afs.diensten.map((id, i) => `<div class="arow"><select id="afS${i}" data-afd="${i}" aria-label="Dienst ${i + 1}">${META.onderdelen.map((o) => `<optgroup label="${o}">${kies(id).filter((a) => a.onderdeel === o).map((a) => `<option value="${a.id}" ${a.id === +id ? 'selected' : ''}>${esc(a.naam)} (${nl(a.duur)} uur)</option>`).join('')}</optgroup>`).join('')}</select>
      <button class="x" data-afrm="${i}" aria-label="Dienst verwijderen">×</button></div>`).join('')}</div>
    <button class="btn sm ghost" data-act="afsAdd" style="margin-top:4px">+ Dienst toevoegen</button>
    <div class="form" style="margin-top:14px"><div class="full"><label for="afO">Opmerking (alleen voor jezelf)</label><textarea id="afO" rows="2">${esc(afs.opmerking)}</textarea></div>
    ${afs.id ? '' : `<div class="full"><label class="chk"><input type="checkbox" id="afM" ${afs.mailen ? 'checked' : ''} ${afsKanMailen() ? '' : 'disabled'}> Bevestiging mailen naar de klant</label>
      <p class="note" style="margin:4px 0 0">${!META.mail ? 'Mailen is nog niet ingesteld (Instellingen → E-mail).' : kl && !kl.email ? 'Van deze klant is geen e-mailadres bekend.' : 'Je ziet de mail eerst, zodat je de tekst nog kunt aanpassen.'}</p></div>`}</div>`,
  `<button class="btn ghost" data-close>Annuleren</button><button class="btn" data-act="afsOpslaan">Opslaan</button>`);
}
function afsLees() {
  if (!$('#afD')) return;
  afs.datum = v('afD'); afs.begin = v('afB'); afs.eind = v('afE') || afs.eind; afs.klant_id = v('afK'); afs.opmerking = $('#afO').value;
  afs.diensten = [...document.querySelectorAll('[data-afd]')].map((s) => +s.value);
  if ($('#afM')) afs.mailen = $('#afM').checked;
}
async function afsOpslaan() {
  afsLees();
  if (!afs.klant_id) return toast('Kies een klant');
  const body = { datum: afs.datum, begin: afs.begin, eind: afs.eind, klant_id: +afs.klant_id, diensten: afs.diensten, opmerking: afs.opmerking };
  const r = afs.id ? await api('PUT', '/afspraken/' + afs.id, body) : await api('POST', '/afspraken', body);
  const mailen = !afs.id && afs.mailen;
  agWeek = maandag(pd(r.datum));
  if (location.hash !== '#agenda') location.hash = 'agenda'; else await render();
  if (r.overlap.length) toast(`Let op: overlapt met ${r.overlap.map((o) => `${o.begin} ${o.klant_naam}`).join(', ')}`);
  else toast('Afspraak opgeslagen');
  if (mailen) return afsMail(r.id, 'bevestiging');
  if (r.verzet && META.mail && r.klant_email) return afsMail(r.id, 'bevestiging', 'De afspraak is verzet. Wil je de klant een nieuwe bevestiging sturen?');
  closeDlg(); return showAfs(r.id);
}
async function showAfs(id) {
  const a = await api('GET', '/afspraken/' + id);
  const ond = [...new Set(a.diensten.map((d) => d.onderdeel))];
  const st = { gepland: a.bevestigd_op ? `<span class="tag st-betaald">bevestigd ${dnl(a.bevestigd_op.slice(0, 10))}</span>` : '<span class="tag st-open">nog niet bevestigd</span>', afgerond: '<span class="tag st-betaald">afgerond</span>', geannuleerd: '<span class="tag st-verzonden">geannuleerd</span>' }[a.status];
  const kanMail = META.mail && a.klant_email;
  const foot = {
    gepland: `<button class="btn ghost danger" data-afsdel="${a.id}">Verwijderen</button><button class="btn ghost" data-afsann="${a.id}">Afspraak annuleren</button><button class="btn ghost" data-afsedit="${a.id}">Wijzigen</button>
      ${kanMail ? `<button class="btn ghost" data-afsmail="${a.id}">${a.bevestigd_op ? 'Opnieuw bevestigen' : 'Bevestiging mailen'}</button>` : ''}<button class="btn" data-afsrond="${a.id}">Afronden</button>`,
    geannuleerd: `<button class="btn ghost danger" data-afsdel="${a.id}">Verwijderen</button><button class="btn ghost" data-afsterug="${a.id}">Toch laten doorgaan</button>${kanMail ? `<button class="btn" data-afsannmail="${a.id}">Annulering mailen</button>` : ''}`,
    afgerond: `<button class="btn ghost danger" data-afsdel="${a.id}">Uit agenda verwijderen</button><button class="btn" data-go="behandelingen">Naar behandelingen</button>`,
  }[a.status];
  openDlg(`Afspraak ${esc(a.klant_naam)}`, `<p class="sub">${ond.map(tag).join(' ')} <a href="#" data-klant="${a.klant_id}">${esc(a.klant_naam)}</a> · ${st}</p>
    <dl class="info"><dt>Datum</dt><dd>${datumLang(a.datum)}</dd><dt>Tijd</dt><dd>${a.begin} – ${a.eind} uur</dd><dt>Diensten</dt><dd>${a.diensten.map((d) => esc(d.naam)).join('<br>')}</dd>
    <dt>Contact</dt><dd>${esc(a.klant_email) || 'geen e-mailadres'}${a.klant_telefoon ? '<br>' + esc(a.klant_telefoon) : ''}</dd>${a.opmerking ? `<dt>Opmerking</dt><dd>${esc(a.opmerking)}</dd>` : ''}</dl>
    ${a.overlap.length && a.status === 'gepland' ? `<p class="note warn">Let op: overlapt met ${a.overlap.map((o) => `${o.begin}–${o.eind} ${esc(o.klant_naam)}`).join(', ')}.</p>` : ''}
    ${a.status === 'gepland' ? '<p class="note">Na de behandeling: <b>Afronden</b> zet de afspraak om in behandelingen tegen de prijs van die dag, eventueel meteen met factuur.</p>' : ''}
    ${a.status === 'gepland' && !META.mail ? '<p class="note">Stel bij Instellingen → E-mail je mail in om een bevestiging te kunnen sturen.</p>' : ''}`, foot);
}
async function afsMail(id, soort, intro = '') {
  const m = await api('GET', `/afspraken/${id}/mailtekst?soort=${soort}`);
  openDlg(soort === 'annulering' ? 'Annulering mailen' : 'Bevestiging mailen', `${intro ? `<p>${esc(intro)}</p>` : ''}<div class="form"><div class="full"><label for="amA">Aan</label><input id="amA" type="email" value="${esc(m.aan)}"></div>
    <div class="full"><label for="amO">Onderwerp</label><input id="amO" value="${esc(m.onderwerp)}"></div>
    <div class="full"><label for="amT">Bericht</label><textarea id="amT" rows="13">${esc(m.tekst)}</textarea></div></div>
    <p class="note">${soort === 'annulering' ? 'Met bijlage die de afspraak uit de agenda van de klant haalt.' : 'Met een agenda-uitnodiging als bijlage, zodat de klant de afspraak met één tik in de eigen agenda zet.'} De mail gaat vanaf je eigen mailadres.</p>`,
  `<button class="btn ghost" data-afsview="${id}">Niet versturen</button><button class="btn" data-afsstuur="${id}" data-soort="${soort}">Versturen</button>`);
}
async function afsRond(id) {
  const a = await api('GET', '/afspraken/' + id);
  const alle = await api('GET', '/diensten');
  dDiensten = alle.filter((d) => d.actief || a.diensten.some((x) => x.dienst_id === d.id));
  dprijzen = await api('GET', '/diensten/prijzen-op/' + a.datum);
  draft = a.diensten.filter((x) => dDiensten.some((d) => d.id === x.dienst_id)).map((x) => line(x.dienst_id));
  if (!draft.length) draft = [line(dDiensten[0].id)];
  openDlg('Afspraak afronden', `<p class="sub"><b>${esc(a.klant_naam)}</b> · ${datumLang(a.datum)} · ${a.begin} uur</p>
    <p class="note" style="margin-top:0">Dit wordt vastgelegd als behandeling(en) tegen de prijs van ${dnl(a.datum)}. Pas aan wat anders ging dan gepland.</p>
    <div id="lines"></div><button class="btn sm ghost" data-act="addLine" style="margin-top:8px">+ Dienst toevoegen</button><p class="note" id="nbTot"></p>`,
  `<button class="btn ghost" data-afsview="${a.id}">Terug</button><button class="btn ghost" data-afsklaar="${a.id}">Afronden</button><button class="btn" data-afsklaar="${a.id}" data-metfac="1">Afronden en factureren</button>`);
  drawLines();
}

// Factuur
async function showFac(id) {
  const f = await api('GET', '/facturen/' + id);
  const pdfUrl = `/api/facturen/${f.id}/pdf`;
  openDlg(`Factuur ${esc(f.nummer)}`, `<p>${tag(f.onderdeel)} ${esc(f.klant_naam)} · ${dnl(f.datum)} · ${eur(f.totaal)} · ${stTag(f.status)}${f.betaald_op ? ` op ${dnl(f.betaald_op)} (${esc(f.betaalwijze)})` : ''}</p>
    <iframe class="pdf" src="${pdfUrl}#view=FitH" title="Factuur ${esc(f.nummer)}"></iframe>
    ${f.status !== 'betaald' ? `<div class="form" style="margin-top:12px"><div><label for="fwz">Betaalwijze</label><select id="fwz">${opts(META.betaalwijzen, 'Pin')}</select></div><div><label for="fbo">Betaaldatum</label><input id="fbo" type="date" value="${vandaag()}"></div></div>` : ''}`,
  `<a class="btn ghost" style="display:inline-flex;align-items:center;text-decoration:none" href="${pdfUrl}?download=1">PDF downloaden</a>
    ${f.status === 'concept' ? `<button class="btn ghost danger" data-delfac="${f.id}">Verwijderen</button>` : ''}
    ${f.status !== 'betaald' ? `<button class="btn ghost" data-pay="${f.id}">Markeer als betaald</button>` : `<button class="btn ghost" data-unpay="${f.id}">Toch openstaand</button>`}
    ${f.status === 'concept' ? (META.mail ? `<button class="btn" data-mail="${f.id}">Mailen naar klant</button>` : `<button class="btn" data-sent="${f.id}">Markeer als verzonden</button>`) : ''}
    ${f.status === 'verzonden' && META.mail ? `<button class="btn" data-mail="${f.id}">Opnieuw mailen</button>` : ''}`);
}
async function mailFac(id) {
  const f = await api('GET', '/facturen/' + id);
  openDlg(`Factuur ${esc(f.nummer)} mailen`, `<div class="form"><div class="full"><label for="mAan">Aan</label><input id="mAan" type="email" value="${esc(f.klant_email || '')}"></div>
    <div class="full"><label for="mTekst">Bericht</label><textarea id="mTekst" rows="6">Beste ${esc(f.klant.voornaam)},\n\nBijgaand de factuur ${esc(f.nummer)} voor je behandeling.\n\nHartelijke groet,</textarea></div></div>`,
  `<button class="btn ghost" data-close>Annuleren</button><button class="btn" data-sendmail="${f.id}">Versturen</button>`);
}

// Klant
async function showKlant(id) {
  const [k, B, F, A] = await Promise.all([api('GET', '/klanten/' + id), api('GET', '/behandelingen?klant=' + id), api('GET', '/facturen?klant=' + id),
    api('GET', `/afspraken?klant=${id}&van=${vandaag()}&tot=2999-12-31`)]);
  const komend = A.filter((a) => a.status === 'gepland');
  behCache = B;
  const open = B.filter((b) => !b.factuur_id);
  openDlg(esc(k.voornaam + ' ' + k.achternaam), `<div class="form"><div><label>Klantnummer</label>${k.nummer}</div><div><label>Geboortedatum</label>${dnl(k.geboortedatum)}</div>
    <div><label>Adres</label>${esc(`${k.straat} ${k.huisnummer}`.trim()) || '–'}<br>${esc(`${k.postcode} ${k.plaats}`.trim())}</div><div><label>Contact</label>${esc(k.email) || '–'}<br>${esc(k.telefoon)}</div>
    <div class="full"><label>Opmerking</label>${esc(k.opmerking) || '–'}</div></div>
    <div class="kpis" style="margin-top:16px"><div class="kpi"><span>Behandelingen</span><b>${B.length}</b></div><div class="kpi"><span>Totaal besteed</span><b>${eur0(k.besteed)}</b></div><div class="kpi"><span>Facturen</span><b>${F.length}</b></div></div>
    ${open.length > 1 ? `<p><button class="btn sm ghost" data-facall="${k.id}">Alle ${open.length} open behandelingen factureren</button></p>` : ''}
    ${komend.length ? `<h3 class="sec">Komende afspraken</h3><div class="wl-klant">${komend.map((a) => `<a href="#" data-afs="${a.id}">${datumLang(a.datum)}, ${a.begin} uur · ${esc(a.diensten.map((x) => x.naam).join(', '))}</a>`).join('')}</div>` : ''}
    <h3 class="sec">Behandelingen</h3>${behTable(B, { klant: false })}`,
  `<button class="btn ghost danger" data-delklant="${k.id}">Verwijderen</button><button class="btn ghost" data-editklant="${k.id}">Gegevens wijzigen</button><button class="btn ghost" data-newafsklant="${k.id}">Afspraak plannen</button><button class="btn" data-newbehklant="${k.id}">Nieuwe behandeling</button>`);
}
async function klantForm(id, terug) {
  const k = id ? await api('GET', '/klanten/' + id) : {};
  const f = (key, l, type = 'text', full = false) => `<div class="${full ? 'full' : ''}"><label for="k_${key}">${l}</label><input id="k_${key}" type="${type}" value="${esc(k[key] ?? '')}"></div>`;
  openDlg(id ? 'Klant wijzigen' : 'Nieuwe klant', `<div class="form">${f('voornaam', 'Voornaam *')}${f('achternaam', 'Achternaam')}${f('straat', 'Straat')}${f('huisnummer', 'Huisnummer')}
    ${f('postcode', 'Postcode')}${f('plaats', 'Plaats')}${f('email', 'E-mail', 'email')}${f('telefoon', 'Telefoon', 'tel')}${f('geboortedatum', 'Geboortedatum', 'date')}
    <div class="full"><label for="k_opmerking">Opmerking</label><textarea id="k_opmerking" rows="3">${esc(k.opmerking ?? '')}</textarea></div>
    <div class="full"><label class="chk"><input type="checkbox" id="k_toestemming" ${k.toestemming ? 'checked' : ''}> Klant geeft toestemming om gegevens te bewaren</label></div></div>`,
  `<button class="btn ghost" data-close>Annuleren</button><button class="btn" data-saveklant="${id || ''}" data-terug="${terug || ''}">Opslaan</button>`);
}
async function saveKlant(id, terug) {
  const body = Object.fromEntries(['voornaam', 'achternaam', 'straat', 'huisnummer', 'postcode', 'plaats', 'email', 'telefoon', 'geboortedatum', 'opmerking'].map((x) => [x, v('k_' + x)]));
  body.toestemming = $('#k_toestemming').checked;
  const k = id ? await api('PUT', '/klanten/' + id, body) : await api('POST', '/klanten', body);
  toast('Klant opgeslagen');
  if (terug === 'beh') { closeDlg(); return newBeh(k.id); }
  if (terug === 'afs' && afs) { closeDlg(); return afsForm({ ...afs, klant_id: k.id, mailen: undefined }); }
  await render();
  showKlant(k.id);
}

// Uitgave
function uitForm(id) {
  const u = id ? uitCache.find((x) => x.id === id) : { datum: vandaag(), onderdeel: 'Algemeen', categorie: 'Producten', betaalwijze: 'Pin' };
  openDlg(id ? 'Uitgave wijzigen' : 'Nieuwe uitgave', `<form id="uitForm" class="form">
    <div><label for="u_datum">Datum</label><input id="u_datum" name="datum" type="date" value="${u.datum}"></div>
    <div><label for="u_lev">Leverancier</label><input id="u_lev" name="leverancier" value="${esc(u.leverancier ?? '')}"></div>
    <div><label for="u_ond">Onderdeel</label><select id="u_ond" name="onderdeel">${opts(META.uitgaveOnderdelen, u.onderdeel)}</select></div>
    <div><label for="u_cat">Categorie</label><select id="u_cat" name="categorie">${opts(META.categorieen, u.categorie)}</select></div>
    <div class="full"><label for="u_oms">Omschrijving</label><input id="u_oms" name="omschrijving" value="${esc(u.omschrijving ?? '')}"></div>
    <div><label for="u_bed">Bedrag incl. btw</label><input id="u_bed" name="bedrag" inputmode="decimal" value="${u.bedrag != null ? Number(u.bedrag).toFixed(2).replace('.', ',') : ''}" placeholder="0,00"></div>
    <div><label for="u_wz">Betaalwijze</label><select id="u_wz" name="betaalwijze">${opts(META.betaalwijzen, u.betaalwijze)}</select></div>
    <div class="full"><label for="u_bon">Bon (foto of PDF)${u.bon_naam ? ` – huidige: ${esc(u.bon_naam)}` : ''}</label><input id="u_bon" name="bon" type="file" accept="image/*,application/pdf"></div></form>`,
  `${id ? `<button class="btn ghost danger" data-deluit="${id}">Verwijderen</button>` : ''}<button class="btn ghost" data-close>Annuleren</button><button class="btn" data-saveuit="${id || ''}">Opslaan</button>`);
}
async function saveUit(id) {
  const fd = new FormData($('#uitForm'));
  fd.set('bedrag', String(num(fd.get('bedrag'))));
  if (!fd.get('bon')?.size) fd.delete('bon');
  await (id ? api('PUT', '/uitgaven/' + id, fd) : api('POST', '/uitgaven', fd));
  closeDlg(); toast('Uitgave opgeslagen'); render();
}

// Diensten en prijzen
const AFR = [['0.01', 'Niet afronden'], ['0.1', 'Naar boven op € 0,10'], ['0.5', 'Naar boven op € 0,50'], ['1', 'Naar boven op hele euro\'s']];
const afrSel = (id) => `<select id="${id}">${AFR.map(([k, l]) => `<option value="${k}" ${k === '0.5' ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
const metProcent = (prijs, pct, stap) => { const st = Math.round(stap * 100); const c = Math.round(prijs * 100 * (1 + pct / 100) * 1e6) / 1e6; return Math.max(0, (Math.ceil(c / st - 1e-9) * st) / 100); };
function procentDlg() {
  openDlg('Prijzen aanpassen met %', `<div class="form">
    <div><label for="pcP">Percentage</label><input id="pcP" inputmode="decimal" value="5" placeholder="bijv. 5 of -3"></div>
    <div><label for="pcA">Afronden</label>${afrSel('pcA')}</div>
    <div><label for="pcV">Ingangsdatum</label><input id="pcV" type="date" value="${iso(new Date(new Date().getFullYear() + 1, 0, 1))}"></div>
    <div><label for="pcO">Diensten</label><select id="pcO">${opts(['Totaal', ...META.onderdelen], 'Totaal', { Totaal: 'Alle actieve diensten' })}</select></div></div>
    <div id="pcLijst" style="margin-top:14px"></div>
    <p class="note">De basis is de prijs die op de dag vóór de ingangsdatum geldt. Bestaande behandelingen en facturen veranderen niet.</p>`,
  `<button class="btn ghost" data-close>Annuleren</button><button class="btn" data-act="procentOpslaan">Prijzen opslaan</button>`);
  procentVoorbeeld();
}
const procentBody = () => ({ pct: num(v('pcP')), afronding: Number(v('pcA')), van: v('pcV'), onderdeel: v('pcO') });
async function procentVoorbeeld() {
  const el = $('#pcLijst'); if (!el) return;
  try {
    const r = await api('POST', '/diensten/prijzen-procent', { ...procentBody(), voorbeeld: true });
    el.innerHTML = r.diensten.length ? `<div class="scroll" style="max-height:40vh"><table class="list"><thead><tr><th>Dienst</th><th class="num">Nu</th><th class="num">Nieuw</th></tr></thead><tbody>
      ${r.diensten.map((d) => `<tr><td class="a">${dot(d.onderdeel)}${esc(d.naam)}</td><td class="num c">${eur(d.oud)}</td><td class="num b">${eur(d.nieuw)}</td></tr>`).join('')}</tbody></table></div>`
      : '<div class="empty">Geen actieve diensten met een prijs.</div>';
  } catch (e) { el.innerHTML = `<p class="err">${esc(e.message)}</p>`; }
}
function dienstForm(id) {
  const d = id ? dienstCache.find((x) => x.id === id) : null;
  openDlg(d ? 'Dienst wijzigen' : 'Nieuwe dienst', `<div class="form"><div class="full"><label for="dN">Naam</label><input id="dN" value="${esc(d?.naam ?? '')}"></div>
    <div><label for="dO">Onderdeel</label><select id="dO">${opts(META.onderdelen, d?.onderdeel)}</select></div>
    <div><label for="dD">Standaardduur (uur)</label><input id="dD" inputmode="decimal" value="${dec(d?.duur ?? '')}"></div>
    <div class="full"><label class="chk"><input type="checkbox" id="dA" ${!d || d.actief ? 'checked' : ''}> Actief (te kiezen bij een nieuwe behandeling)</label></div>
    ${d ? '' : `<div><label for="dP">Prijs incl. btw</label><input id="dP" inputmode="decimal"></div><div><label for="dV">Prijs geldig vanaf</label><input id="dV" type="date" value="${vandaag()}"></div>`}</div>
    ${d ? '<p class="note">De prijs wijzig je via Prijs wijzigen, met een ingangsdatum.</p>' : ''}`,
  `<button class="btn ghost" data-close>Annuleren</button><button class="btn" data-savedienst="${id || ''}">Opslaan</button>`);
}
async function saveDienst(id) {
  const body = { naam: v('dN'), onderdeel: v('dO'), duur: num(v('dD')), actief: $('#dA').checked };
  if (id) await api('PUT', '/diensten/' + id, body);
  else { const n = await api('POST', '/diensten', { ...body, prijs: num(v('dP')), van: v('dV') }); if (!body.actief) await api('PUT', '/diensten/' + n.id, { actief: false }); }
  closeDlg(); toast('Dienst opgeslagen'); render();
}
function showPrijs(id) {
  const d = dienstCache.find((x) => x.id === id);
  const kleur = { huidig: 'var(--ok)', gepland: 'var(--gold)', verlopen: 'var(--mute)' };
  openDlg('Prijzen · ' + esc(d.naam), `<div class="scroll"><table class="stack"><thead><tr><th>Ingangsdatum</th><th>Einddatum</th><th class="num">Prijs incl. btw</th><th>Status</th><th></th></tr></thead><tbody>
    ${d.prijzen.map((p) => `<tr><td data-l="Ingangsdatum" style="white-space:nowrap">${dnl(p.van)}</td><td data-l="Einddatum" style="white-space:nowrap">${p.tot ? dnl(p.tot) : 't/m heden'}</td><td class="num" data-l="Prijs">${eur(p.prijs)}</td>
    <td data-l="Status"><span class="tag" style="color:${kleur[p.status]}">${p.status}</span></td><td data-l="">${p.status === 'gepland' ? `<button class="btn sm ghost" data-delprijs="${id}|${p.van}">Verwijderen</button>` : ''}</td></tr>`).join('')}</tbody></table></div>
    <h3 style="margin:20px 0 10px;font-size:16px">Nieuwe prijs</h3><div class="form"><div><label for="npP">Prijs incl. btw</label><input id="npP" inputmode="decimal" value="${Number(d.huidige_prijs ?? 0).toFixed(2).replace('.', ',')}"></div>
    <div><label for="npV">Ingangsdatum</label><input id="npV" type="date" value="${iso(new Date(new Date().getFullYear() + 1, 0, 1))}"></div>
    <div><label for="npPct">Of wijzig met %</label><input id="npPct" inputmode="decimal" placeholder="bijv. 5 of -3" data-basis="${d.huidige_prijs ?? 0}"></div><div><label for="npA">Afronden</label>${afrSel('npA')}</div></div><p class="note" id="npHint"></p>`,
  `<button class="btn ghost" data-close>Sluiten</button><button class="btn" data-addprijs="${id}">Prijs opslaan</button>`);
  prijsHint(id);
}
function prijsHint(id) {
  const d = dienstCache.find((x) => x.id === id), van = v('npV'), h = $('#npHint');
  if (!h) return;
  if (!van) { h.textContent = 'Kies een ingangsdatum.'; return; }
  const prev = [...d.prijzen].reverse().find((p) => p.van < van), same = d.prijzen.find((p) => p.van === van), next = d.prijzen.find((p) => p.van > van);
  const dag = pd(van); dag.setDate(dag.getDate() - 1);
  h.textContent = (same ? `Vervangt de prijs van ${eur(same.prijs)} met deze ingangsdatum. ` : '')
    + (prev ? `De prijs van ${eur(prev.prijs)} (vanaf ${dnl(prev.van)}) eindigt dan op ${dnl(iso(dag))}. ` : 'Dit wordt de eerste prijs. ')
    + (next ? `De nieuwe prijs loopt tot de volgende prijs per ${dnl(next.van)}.` : 'De nieuwe prijs loopt door zonder einddatum.')
    + ' Bestaande behandelingen en facturen veranderen niet.';
}
async function reloadDienst(id) { dienstCache = await api('GET', '/diensten'); render(); showPrijs(id); }

// ---------- events ----------
document.addEventListener('click', run(async (e) => {
  const t = e.target.closest('[data-act],[data-close],[data-ond],[data-klant],[data-fac],[data-mkfac],[data-beh],[data-itab],[data-go],[data-gebr],[data-savegebr],[data-pay],[data-unpay],[data-sent],[data-mail],[data-sendmail],[data-delfac],[data-rm],[data-savebeh],[data-delbeh],[data-editklant],[data-saveklant],[data-delklant],[data-newbehklant],[data-facall],[data-edituit],[data-saveuit],[data-deluit],[data-prijs],[data-addprijs],[data-delprijs],[data-editdienst],[data-savedienst],[data-wk],[data-afs],[data-newafs],[data-afsdel],[data-afsann],[data-afsedit],[data-afsmail],[data-afsrond],[data-afsterug],[data-afsannmail],[data-afsview],[data-afsstuur],[data-afsklaar],[data-afrm],[data-newafsklant]');
  if (!t) return;
  if (e.target.closest('input,select,textarea,label')) return;
  const d = t.dataset;
  if (t.tagName === 'A' && !t.getAttribute('href')?.startsWith('/')) e.preventDefault();
  if ('close' in d) return closeDlg();
  if (d.wk !== undefined) { const x = pd(agWeek); x.setDate(x.getDate() + 7 * +d.wk); agWeek = +d.wk ? iso(x) : maandag(new Date()); return render(); }
  if (d.afsklaar) {
    if (draft.some((l) => !l.prijs && l.prijs !== 0)) return toast('Vul de prijzen in');
    t.disabled = true;
    try {
      const r = await api('POST', `/afspraken/${d.afsklaar}/afronden`, { regels: draft, factureren: !!d.metfac });
      closeDlg(); await render();
      if (r.facturen.length) return showFac(r.facturen[0].id);
      return toast(`Afgerond: ${r.behandelingen.length} behandeling(en) vastgelegd`);
    } finally { t.disabled = false; }
  }
  if (d.afs) return showAfs(+d.afs);
  if (d.newafs) return afsForm({ datum: d.newafs });
  if (d.newafsklant) { closeDlg(); return afsForm({ klant_id: +d.newafsklant }); }
  if (d.afsview) return showAfs(+d.afsview);
  if (d.afsedit) { const a = await api('GET', '/afspraken/' + d.afsedit); return afsForm({ id: a.id, datum: a.datum, begin: a.begin, eind: a.eind, klant_id: a.klant_id, diensten: a.diensten.map((x) => x.dienst_id), opmerking: a.opmerking }); }
  if (d.afsmail) return afsMail(+d.afsmail, 'bevestiging');
  if (d.afsannmail) return afsMail(+d.afsannmail, 'annulering');
  if (d.afsrond) return afsRond(+d.afsrond);
  if (d.afsterug) { await api('POST', `/afspraken/${d.afsterug}/terugzetten`); toast('Afspraak gaat toch door'); await render(); return showAfs(+d.afsterug); }
  if (d.afsann) {
    if (t.dataset.zeker !== '1') { t.dataset.zeker = '1'; t.textContent = 'Zeker annuleren?'; return; }
    const a = await api('POST', `/afspraken/${d.afsann}/annuleren`); await render();
    if (META.mail && a.klant_email) return afsMail(a.id, 'annulering', 'De afspraak is geannuleerd. Wil je de klant dat laten weten?');
    toast('Afspraak geannuleerd'); return showAfs(a.id);
  }
  if (d.afsdel) { if (t.dataset.zeker !== '1') { t.dataset.zeker = '1'; t.textContent = 'Zeker weten?'; return; } await api('DELETE', '/afspraken/' + d.afsdel); closeDlg(); toast('Afspraak verwijderd'); return render(); }
  if (d.afsstuur) {
    t.disabled = true;
    try { await api('POST', `/afspraken/${d.afsstuur}/mail`, { soort: d.soort, aan: v('amA'), onderwerp: v('amO'), tekst: $('#amT').value }); }
    finally { t.disabled = false; }
    toast(d.soort === 'annulering' ? 'Annulering verstuurd' : 'Bevestiging verstuurd naar ' + v('amA')); await render(); return showAfs(+d.afsstuur);
  }
  if (d.afrm) { afsLees(); afs.diensten.splice(+d.afrm, 1); if (!afs.diensten.length) afs.diensten = [dDiensten.find((x) => x.actief).id]; if (!afs.eindHand) afs.eind = afsEind(); return tekenAfsForm(); }
  if (d.ond) { filt.onderdeel = d.ond; return render(); }
  if (d.klant) return showKlant(+d.klant);
  if (d.fac) return showFac(+d.fac);
  if (d.mkfac) {
    const b = behCache.find((x) => x.id === +d.mkfac);
    const groep = behCache.filter((x) => !x.factuur_id && x.klant_id === b.klant_id && x.datum === b.datum && x.onderdeel === b.onderdeel).map((x) => x.id);
    const r = await api('POST', '/facturen', { behandeling_ids: groep, datum: b.datum });
    await render(); return showFac(r[0].id);
  }
  if (d.facall) {
    const open = behCache.filter((x) => !x.factuur_id).map((x) => x.id);
    const r = await api('POST', '/facturen', { behandeling_ids: open });
    toast(`${r.length} factuur/facturen aangemaakt`); await render(); return showFac(r[0].id);
  }
  if (d.pay) { await api('POST', `/facturen/${d.pay}/status`, { status: 'betaald', betaalwijze: v('fwz'), betaald_op: v('fbo') }); toast('Factuur betaald'); render(); return showFac(+d.pay); }
  if (d.unpay) { await api('POST', `/facturen/${d.unpay}/status`, { status: 'openstaand' }); render(); return showFac(+d.unpay); }
  if (d.sent) { await api('POST', `/facturen/${d.sent}/status`, { status: 'verzonden' }); toast('Gemarkeerd als verzonden'); render(); return showFac(+d.sent); }
  if (d.mail) return mailFac(+d.mail);
  if (d.sendmail) { t.disabled = true; try { await api('POST', `/facturen/${d.sendmail}/mail`, { aan: v('mAan'), tekst: v('mTekst') }); } finally { t.disabled = false; } toast('Factuur verstuurd'); render(); return showFac(+d.sendmail); }
  if (d.delfac) { await api('DELETE', '/facturen/' + d.delfac); closeDlg(); toast('Conceptfactuur verwijderd'); return render(); }
  if (d.rm) { draft.splice(+d.rm, 1); if (!draft.length) draft = [line(dDiensten[0].id)]; return drawLines(); }
  if (d.beh) return showBeh(+d.beh);
  if (d.go) { closeDlg(); location.hash = d.go; return; }
  if (d.gebr) return gebrForm(+d.gebr);
  if ('savegebr' in d) return saveGebr(d.savegebr ? +d.savegebr : null);
  if (d.itab) { instTab = d.itab; return render(); }
  if (d.savebeh) { await api('PUT', '/behandelingen/' + d.savebeh, { omschrijving: v('ebO'), datum: v('ebD'), duur: num(v('ebU')), prijs: num(v('ebP')) }); closeDlg(); toast('Behandeling opgeslagen'); return render(); }
  if (d.delbeh) { if (t.dataset.zeker !== '1') { t.dataset.zeker = '1'; t.textContent = 'Zeker weten?'; return; } await api('DELETE', '/behandelingen/' + d.delbeh); closeDlg(); toast('Behandeling verwijderd'); return render(); }
  if (d.editklant) return klantForm(+d.editklant);
  if ('saveklant' in d) return saveKlant(d.saveklant ? +d.saveklant : null, d.terug);
  if (d.delklant) {
    if (t.dataset.zeker !== '1') { t.dataset.zeker = '1'; t.textContent = 'Zeker weten?'; return; }
    const r = await api('DELETE', '/klanten/' + d.delklant); closeDlg();
    toast(r.geanonimiseerd ? 'Klant geanonimiseerd (facturen blijven bewaard)' : 'Klant verwijderd'); return render();
  }
  if (d.newbehklant) { closeDlg(); return newBeh(+d.newbehklant); }
  if (d.edituit) return uitForm(+d.edituit);
  if ('saveuit' in d) return saveUit(d.saveuit ? +d.saveuit : null);
  if (d.deluit) { if (t.dataset.zeker !== '1') { t.dataset.zeker = '1'; t.textContent = 'Zeker weten?'; return; } await api('DELETE', '/uitgaven/' + d.deluit); closeDlg(); toast('Uitgave verwijderd'); return render(); }
  if (d.prijs) return showPrijs(+d.prijs);
  if (d.addprijs) {
    const van = v('npV'), prijs = num(v('npP'));
    if (!van || prijs <= 0) return toast('Vul een prijs en ingangsdatum in');
    await api('POST', `/diensten/${d.addprijs}/prijzen`, { van, prijs }); toast(`Prijs ${eur(prijs)} geldt vanaf ${dnl(van)}`); return reloadDienst(+d.addprijs);
  }
  if (d.delprijs) { const [id, van] = d.delprijs.split('|'); await api('DELETE', `/diensten/${id}/prijzen/${van}`); toast('Geplande prijs verwijderd'); return reloadDienst(+id); }
  if (d.editdienst) return dienstForm(+d.editdienst);
  if ('savedienst' in d) return saveDienst(d.savedienst ? +d.savedienst : null);
  switch (d.act) {
    case 'newBeh': return newBeh();
    case 'newAfs': return afsForm({ datum: agWeek > vandaag() ? agWeek : vandaag() });
    case 'afsOpslaan': return afsOpslaan();
    case 'afsAdd': afsLees(); afs.diensten.push(dDiensten.find((x) => x.actief).id); if (!afs.eindHand) afs.eind = afsEind(); return tekenAfsForm();
    case 'afsKlant': afsLees(); return klantForm(null, 'afs');
    case 'meer': return meer();
    case 'newGebr': return gebrForm(null);
    case 'impVoorbeeld': return importVoorbeeld();
    case 'impBevestig': {
      if (t.dataset.zeker !== '1') { t.dataset.zeker = '1'; t.textContent = 'Zeker weten? Klik nog een keer'; return; }
      t.disabled = true;
      try { const r = await importStuur(true); closeDlg(); META = await api('GET', '/me'); MERK = (await api('GET', '/merk')).namen; toast(`Ingelezen: ${r.klanten} klanten, ${r.behandelingen} behandelingen, ${r.uitgaven} uitgaven`); location.hash = 'dashboard'; return render(); }
      finally { t.disabled = false; }
    }
    case 'mijnWw': return mijnWachtwoord();
    case 'wwOpslaan': try { await wachtwoordOpslaan(); closeDlg(); return toast('Je wachtwoord is gewijzigd'); } catch (err) { $('#wwErr').textContent = err.message; return; }
    case 'addLine': draft.push(line(dDiensten[0].id)); return drawLines();
    case 'saveBeh': return saveBeh(false);
    case 'saveBehFac': return saveBeh(true);
    case 'quickKlant': return klantForm(null, 'beh');
    case 'newKlant': return klantForm(null);
    case 'newUit': return uitForm(null);
    case 'newDienst': return dienstForm(null);
    case 'procent': return procentDlg();
    case 'procentOpslaan': {
      const b = procentBody();
      if (!b.pct) return toast('Vul een percentage in');
      const r = await api('POST', '/diensten/prijzen-procent', b);
      closeDlg(); toast(`${r.diensten.length} prijzen aangepast per ${dnl(r.van)}`); return render();
    }
    case 'saveInst': {
      const body = {};
      document.querySelectorAll('[data-inst]').forEach((el) => { body[el.dataset.inst] = el.value; });
      await api('PUT', '/instellingen', body); META = await api('GET', '/me'); MERK = (await api('GET', '/merk')).namen; toast('Instellingen opgeslagen'); return render();
    }
    case 'saveMail': return saveMail();
    case 'testMail': { t.disabled = true; try { const r = await api('POST', '/mail/test', {}); toast('Testmail verstuurd naar ' + r.aan); } finally { t.disabled = false; } return; }
    case 'logout': await api('POST', '/logout'); closeDlg(); return showLogin();
  }
}));

// Klik op een lege plek in de weekagenda: nieuwe afspraak op die dag en tijd (per kwartier)
document.addEventListener('click', run(async (e) => {
  const kol = e.target.closest('[data-slot]');
  if (!kol || e.target.closest('[data-afs]')) return;
  const y = e.clientY - kol.getBoundingClientRect().top;
  const m = Number(kol.dataset.van) * 60 + Math.floor(y / (AG_PX / 4)) * 15;
  return afsForm({ datum: kol.dataset.slot, begin: mTijd(Math.max(6 * 60, Math.min(m, 23 * 60))) });
}));

document.addEventListener('change', run(async (e) => {
  const t = e.target;
  if (t.id === 'fOnd') { filt.onderdeel = t.value; return render(); }
  if (t.id === 'fPer') { filt.per = t.value; return render(); }
  if (t.id === 'fSt') { filt.status = t.value; return render(); }
  if (t.id === 'm_provider') {
    const p = META.mailproviders[t.value];
    if (p) { if (p.host) $('#m_host').value = p.host; $('#m_port').value = p.port; $('#m_secure').checked = p.secure; $('#m_tip').textContent = p.tip; }
    return;
  }
  if (t.id === 'm_from' && !$('#m_user').value) { $('#m_user').value = t.value; return; }
  if (['pcA', 'pcO'].includes(t.id)) return procentVoorbeeld();
  if (t.id === 'npA' && v('npPct')) { $('#npP').value = metProcent(Number($('#npPct').dataset.basis), num(v('npPct')), Number(t.value)).toFixed(2).replace('.', ','); return; }
  if (['afB', 'afE', 'afD', 'afK'].includes(t.id) || t.dataset.afd !== undefined) {
    const oudKl = afs.klant_id, oudB = afs.begin;
    afsLees();
    if (t.id === 'afE') afs.eindHand = true;
    if (t.id === 'afK' && $('#afM') && oudKl !== afs.klant_id) afs.mailen = afsKanMailen();
    if (t.id === 'afB' && afs.eindHand) { const duur = tMin(afs.eind) - tMin(oudB); afs.eind = mTijd(Math.min(tMin(afs.begin) + Math.max(15, duur), 23 * 60 + 45)); }
    else if (!afs.eindHand) afs.eind = afsEind();
    if (t.id !== 'afD') tekenAfsForm();
    return;
  }
  if (t.id === 'fJaar') { filt.jaar = t.value; return render(); }
  if (t.id === 'nbDat' && t.value) {
    dprijzen = await api('GET', '/diensten/prijzen-op/' + t.value);
    draft = draft.map((l) => ({ ...line(l.dienst_id), duur: l.duur }));
    drawLines(); return toast('Prijzen van ' + dnl(t.value) + ' opgehaald');
  }
  if (t.dataset.actief) { await api('PUT', '/diensten/' + t.dataset.actief, { actief: t.checked }); return toast(t.checked ? 'Dienst actief' : 'Dienst inactief'); }
  if (t.dataset.ld) { draft[+t.dataset.ld] = line(+t.value); return drawLines(); }
  if (t.dataset.lu) { draft[+t.dataset.lu].duur = num(t.value); return drawLines(); }
  if (t.dataset.lp) { draft[+t.dataset.lp].prijs = num(t.value); return drawLines(); }
}));

let zoekTimer;
document.addEventListener('input', (e) => {
  if (['pcP', 'pcV'].includes(e.target.id)) { clearTimeout(procentVoorbeeld.t); procentVoorbeeld.t = setTimeout(procentVoorbeeld, 250); return; }
  if (e.target.id === 'npPct') { const p = num(e.target.value); if (e.target.value.trim()) $('#npP').value = metProcent(Number(e.target.dataset.basis), p, Number(v('npA'))).toFixed(2).replace('.', ','); return; }
  if (e.target.id === 'npV') { const b = $('[data-addprijs]'); if (b) prijsHint(+b.dataset.addprijs); return; }
  if (e.target.id !== 'fQ') return;
  filt.q = e.target.value;
  clearTimeout(zoekTimer);
  zoekTimer = setTimeout(async () => {
    const pos = e.target.selectionStart;
    await render();
    const q = $('#fQ');
    if (q) { q.focus(); q.setSelectionRange(pos, pos); }
  }, 250);
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.target.tagName === 'BUTTON' || e.target.tagName === 'A') return;
  if (e.target.classList?.contains('ccard') || e.target.matches?.('tr.click')) { e.preventDefault(); e.target.click(); }
});
window.addEventListener('hashchange', () => { filt.q = ''; render(); window.scrollTo(0, 0); });

// Oogje bij elk wachtwoordveld: tik om het ingetypte wachtwoord te tonen of te verbergen
const OOG = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const OOG_DICHT = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l18 18"/><path d="M10.6 5.1A10.8 10.8 0 0 1 12 5c6.4 0 10 7 10 7a17.6 17.6 0 0 1-3.2 4.2M6.6 6.6C3.8 8.4 2 12 2 12s3.6 7 10 7a10 10 0 0 0 5.4-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';
function oogjes() {
  document.querySelectorAll('input[type=password]:not([data-oog])').forEach((i) => {
    i.dataset.oog = '1';
    const w = document.createElement('span'); w.className = 'pw';
    i.parentNode.insertBefore(w, i); w.appendChild(i);
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'oog'; b.innerHTML = OOG; b.setAttribute('aria-label', 'Wachtwoord tonen'); b.setAttribute('aria-pressed', 'false');
    b.onclick = () => {
      const tonen = i.type === 'password';
      i.type = tonen ? 'text' : 'password';
      b.innerHTML = tonen ? OOG_DICHT : OOG;
      b.setAttribute('aria-label', tonen ? 'Wachtwoord verbergen' : 'Wachtwoord tonen'); b.setAttribute('aria-pressed', String(tonen));
      i.focus();
    };
    w.appendChild(b);
  });
}
new MutationObserver(oogjes).observe(document.body, { childList: true, subtree: true });

async function start() {
  try { MERK = (await api('GET', '/merk')).namen; document.title = `${merkNamen().join(' · ')} · ${PRODUCT}`; } catch { /* standaardnaam */ }
  try { META = await api('GET', '/me'); } catch { return; }
  if (META.ik?.moet_wijzigen) return showWijzig();
  render();
}
start();
