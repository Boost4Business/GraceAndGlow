# B4B Praktijk

Praktijkadministratie van Boost4Business, hier ingericht voor Almiralda Bijker (Mooi Gedaan Nagelstyling en de kleurencoach): klanten, behandelingen, facturen, uitgaven, assortiment met prijshistorie en een dashboard met winst, belastingreserve en netto uurloon per onderdeel.

Projectnaam (intern): Grace and Glow. In de app zelf staan alleen de handelsnamen van de klant, uit Instellingen. De app vervangt het spreadsheet *Grace and Glow 2026 v4*. Alle functionaliteit staat beschreven in de [functionele omschrijving](https://claude.ai/artifact/23CeRnojb4J2sxTxrZzWr7). Werkwijze: bij elke wijziging eerst de functionele omschrijving bijwerken, daarna de app.

## Installeren op je eigen computer

De app draait gratis op je eigen Windows-pc of Mac. Je gebruikt hem daarna in de browser, op die computer en op je telefoon of tablet.

1. **Installeer Docker Desktop** via https://www.docker.com/products/docker-desktop/ (gratis voor kleine bedrijven) en start het één keer. Zet in Docker Desktop bij *Settings → General* de optie **Start Docker Desktop when you sign in** aan, dan start de app vanzelf mee met de computer.
2. **Download de app**: op GitHub *Code → Download ZIP*, en pak de map uit, bijvoorbeeld in *Documenten*.
3. **Start de app** met een dubbelklik op
   - Windows: `start-windows.bat`
   - Mac: `start-mac.command` (de eerste keer: rechtermuisknop → *Open*)

   Windows toont misschien *Windows heeft uw pc beschermd*: kies *Meer info → Toch uitvoeren*. Start het script op de Mac niet? Open dan Terminal, typ `chmod +x ` en sleep het bestand erin, druk op Enter en probeer opnieuw.

   De eerste keer kies je een wachtwoord en duurt het opstarten een paar minuten. Daarna gaat de browser open en log je in met gebruikersnaam **beheerder** en dat wachtwoord.

   Andere gebruikers maak je aan in *Instellingen → Gebruikers*, met een initieel wachtwoord. Zij kiezen bij de eerste keer inloggen een eigen wachtwoord.
4. Ga in de app naar **Instellingen** en vul je bedrijfsgegevens in, en bij **E-mail versturen** de gegevens van je eigen mailprovider. Stuur jezelf een testmail.

De computer moet aan staan om de app te gebruiken. Je gegevens staan in Docker op deze computer en verdwijnen niet bij een update of herstart.

### Op je telefoon of tablet

- **Thuis (zelfde wifi):** open het adres dat het startscript toont, bijvoorbeeld `http://192.168.1.20:3000`. Je vindt het ook in de app onder *Instellingen → Op andere apparaten gebruiken*. Windows vraagt de eerste keer of Docker het netwerk mag gebruiken: kies *Toestaan* voor privénetwerken.
- **Onderweg:** installeer de gratis app [Tailscale](https://tailscale.com/download) op deze computer én op je telefoon, en log op beide in met hetzelfde account. Open dan `http://<naam-van-de-computer>:3000` (de naam zie je in de Tailscale-app). Alleen jouw eigen apparaten kunnen erbij; de app is niet zichtbaar op het open internet.
- **Als app-icoon:** iPhone: Safari → deelknop → *Zet op beginscherm*. Android: Chrome → menu → *Toevoegen aan startscherm*.

### Back-up

Dubbelklik op `backup-windows.bat` of `backup-mac.command`. Er komt een bestand in de map `backups`. Kopieer die map regelmatig naar een USB-stick of een cloudmap (OneDrive, iCloud, Google Drive). Facturen moet je 7 jaar bewaren.

Terugzetten van een back-up:

```bash
docker compose exec -T app sh -c 'rm -rf /data/* && tar xzf - -C /data' < backups/BESTANDSNAAM.tgz
docker compose restart
```

### Bijwerken naar een nieuwe versie

Download de nieuwe versie (ZIP), pak uit over de bestaande map (je `.env` blijft staan) en dubbelklik weer op het startscript.

### Stoppen

```bash
docker compose down
```

### Facturen mailen

Stel je mailprovider in via *Instellingen → E-mail versturen* (KPN, Ziggo, Gmail, iCloud, Microsoft 365 zakelijk of handmatig). Voor Gmail en iCloud heb je een app-wachtwoord nodig. Persoonlijke Outlook.com/Hotmail-adressen worden niet ondersteund, omdat Microsoft daarvoor geen gewoon wachtwoord meer toestaat.

## Online zetten bij mijn.host (altijd bereikbaar)

De app kan ook draaien op een webhostingpakket bij mijn.host (DirectAdmin met *Setup Node.js App*), bijvoorbeeld op `https://app.boost4business.nl`. Dan werkt hij ook als de eigen computer uit staat. Dit kost niets extra: Node.js, subdomeinen, SSL en dagelijkse back-ups zitten in elk pakket.

1. **Subdomein**: DirectAdmin → *Subdomeinbeheer* → `app`. Daarna *SSL-certificaten* → Let's Encrypt voor `app.boost4business.nl`, en zet *Force SSL with https redirect* aan.
2. **Bestanden**: maak in de hoofdmap (dus niet in `public_html`) de mappen `gg-app` en `gg-data`. Upload `app-online.zip` naar `gg-app` en pak hem daar uit.
3. **Node.js-app**: *Extra Kenmerken → Setup Node.js App → Create Application*
   - Node.js version: **22 of hoger** (de app gebruikt de ingebouwde `node:sqlite`)
   - Application mode: Production
   - Application root: `gg-app`
   - Application URL: `app.boost4business.nl`
   - Application startup file: `app.cjs`
   - Environment variables: `ADMIN_PASSWORD` (minstens 12 tekens), `DATA_DIR` = `/home/<gebruikersnaam>/gg-data`, `COOKIE_SECURE` = `true`, `TRUST_PROXY` = `true`, `NODE_ENV` = `production`

   Klik *Create*, dan *Run NPM Install*, dan *Restart*.
4. Open `https://app.boost4business.nl`, log in en vul *Instellingen* in.

**Gegevens overzetten van de computer:** maak op de computer een back-up (`backup-mac.command`), stop de app in *Setup Node.js App*, maak `gg-data` leeg, upload het `.tgz`-bestand naar `gg-data`, pak het uit en start de app weer. Gebruik daarna alleen nog de online versie, anders raken de gegevens verdeeld over twee plekken.

**Automatisch bijwerken:** zet in GitHub bij *Settings → Secrets and variables → Actions* een geheim `DEPLOY_WEBHOOK_URL` met de *Webhook URL* uit DirectAdmin (*Git* → repository → *Webhook URL*). Na elke wijziging op `main` en geslaagde tests roept GitHub die aan; DirectAdmin haalt de code op en zet hem in de app-map. `app.cjs` ziet binnen een minuut dat de bestanden zijn vernieuwd, voert zo nodig `npm install` uit en herstart de app. Uitzetten kan met de omgevingsvariabele `ZELF_BIJWERKEN=false`.

**Bijwerken:** upload de nieuwe `app-online.zip` naar `gg-app`, pak uit (overschrijven), en klik *Run NPM Install* en *Restart*. Aan `gg-data` kom je niet.

## Automatische back-up

De app maakt elke dag bij het eerste gebruik een kopie van de database in `backups` naast de gegevens (of in `BACKUP_DIR`), en kopieert nieuwe bonnen mee. De laatste 30 dagen blijven staan, plus de eerste kopie van elke maand. Download de map `backups` eens per maand naar je eigen computer: facturen moet je 7 jaar bewaren.

## Ontwikkelen

Vereist Node.js 22.13 of nieuwer (gebruikt de ingebouwde `node:sqlite`).

```bash
npm install
ADMIN_PASSWORD=test npm start   # http://localhost:3000
npm test
```

| Map | Inhoud |
|---|---|
| `src/rules.js` | Rekenregels (btw, prijs op datum, factuurnummers, dashboard), los getest |
| `src/db.js` | Databaseschema en standaardgegevens uit het spreadsheet |
| `src/app.js` | REST-API en login |
| `src/pdf.js`, `src/mail.js` | Factuur-PDF en e-mail |
| `src/backup.js` | Dagelijkse automatische back-up |
| `app.cjs` | Startbestand voor Passenger-hosting (mijn.host) |
| `public/` | Frontend (HTML, CSS, JavaScript zonder build-stap) |
| `test/` | Tests voor rekenregels en API |

## Belangrijke regels

- Prijs, btw-tarief en btw worden vastgelegd bij het opslaan van een behandeling of uitgave. Latere prijs- of btw-wijzigingen veranderen oude regels niet.
- Een nieuwe prijs heeft een ingangsdatum; de vorige prijs eindigt automatisch de dag ervoor.
- Factuurnummers lopen per jaar door (2026-0001, 2026-0002, …). Eén factuur bevat behandelingen van één klant en één onderdeel.
- Behandelingen op een verzonden of betaalde factuur zijn niet meer te wijzigen. Alleen de laatste conceptfactuur kan worden verwijderd.
- Een klant met historie wordt bij verwijderen geanonimiseerd, zodat facturen bewaard blijven.
