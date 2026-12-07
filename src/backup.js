import fs from 'node:fs';
import path from 'node:path';

const BEWAAR_DAGEN = 30;
const PATROON = /^grace-and-glow-(\d{4})-(\d{2})-(\d{2})\.db$/;

const lokaleDatum = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/**
 * Maakt hooguit één keer per dag een kopie van de database (VACUUM INTO) en kopieert nieuwe bonnen en logo's.
 * Bewaart de kopieën van de laatste 30 dagen en de eerste kopie van elke maand.
 * Geeft het pad van de nieuwe kopie terug, of null als er vandaag al een was.
 */
export function dagelijkseBackup(db, dataDir, backupDir, nu = new Date()) {
  fs.mkdirSync(backupDir, { recursive: true });
  const dag = lokaleDatum(nu);
  const doel = path.join(backupDir, `grace-and-glow-${dag}.db`);
  if (fs.existsSync(doel)) return null;

  const tijdelijk = doel + '.tmp';
  fs.rmSync(tijdelijk, { force: true });
  db.prepare('VACUUM INTO ?').run(tijdelijk);
  fs.renameSync(tijdelijk, doel);

  // Bonnen en logo's veranderen nooit (een nieuw logo krijgt een nieuwe naam); alleen nieuwe bestanden kopiëren.
  for (const map of ['bonnen', 'logos']) {
    const bron = path.join(dataDir, map);
    if (!fs.existsSync(bron)) continue;
    const kopie = path.join(backupDir, map);
    fs.mkdirSync(kopie, { recursive: true });
    for (const f of fs.readdirSync(bron)) {
      const naar = path.join(kopie, f);
      if (!fs.existsSync(naar)) fs.copyFileSync(path.join(bron, f), naar);
    }
  }

  // Opruimen: ouder dan 30 dagen weg, behalve de eerste kopie van elke maand.
  const grens = new Date(nu.getFullYear(), nu.getMonth(), nu.getDate() - BEWAAR_DAGEN);
  const eersteVanMaand = new Map();
  const kopieen = fs.readdirSync(backupDir).map((f) => [f, f.match(PATROON)]).filter(([, m]) => m).sort();
  for (const [f, m] of kopieen) {
    const maand = `${m[1]}-${m[2]}`;
    if (!eersteVanMaand.has(maand)) { eersteVanMaand.set(maand, f); continue; }
    if (new Date(+m[1], +m[2] - 1, +m[3]) < grens) fs.rmSync(path.join(backupDir, f), { force: true });
  }
  return doel;
}

/** Express-middleware: maakt bij het eerste verzoek van de dag een back-up. Fouten stoppen de app niet. */
export function backupMiddleware(db, dataDir, backupDir) {
  let laatsteDag = null;
  const probeer = () => {
    const dag = lokaleDatum();
    if (dag === laatsteDag) return;
    laatsteDag = dag;
    try {
      const f = dagelijkseBackup(db, dataDir, backupDir);
      if (f) console.log(`Back-up gemaakt: ${f}`);
    } catch (e) {
      laatsteDag = null;
      console.error('Back-up mislukt:', e.message);
    }
  };
  probeer();
  return (_req, _res, next) => { probeer(); next(); };
}
