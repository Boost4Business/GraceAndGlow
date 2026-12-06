# Grace and Glow

Administratie-app voor Almiralda Bijker (Mooi Gedaan Nagelstyling en de kleurencoach): klanten, behandelingen, facturen, uitgaven, assortiment met prijshistorie en een dashboard met winst, belastingreserve en netto uurloon per onderdeel.

De app vervangt het spreadsheet *Grace and Glow 2026 v4*. Alle functionaliteit staat beschreven in de [functionele omschrijving](https://claude.ai/artifact/23CeRnojb4J2sxTxrZzWr7). Werkwijze: bij elke wijziging eerst de functionele omschrijving bijwerken, daarna de app.

## Starten met Docker

```bash
cp .env.example .env        # vul minimaal ADMIN_PASSWORD in
docker compose up -d --build
```

De app draait dan op http://localhost:3000. Log in met het wachtwoord uit `.env`.

Database (SQLite) en bonnen staan in het Docker-volume `gg-data`, zodat een update geen gegevens wist:

```bash
git pull && docker compose up -d --build
```

### Back-up

```bash
docker compose exec app sh -c 'cd /data && tar czf - .' > backup-$(date +%F).tgz
```

### Draaien op internet

Zet een reverse proxy met https voor de app (bijv. Caddy, Traefik of Nginx) en zet in `.env`:

```
COOKIE_SECURE=true
TRUST_PROXY=true
```

### Facturen mailen

Vul de `SMTP_*`-variabelen in `.env` in (gegevens van de eigen mailprovider). Zonder SMTP kun je facturen downloaden als PDF en markeren als verzonden.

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
| `public/` | Frontend (HTML, CSS, JavaScript zonder build-stap) |
| `test/` | Tests voor rekenregels en API |

## Belangrijke regels

- Prijs, btw-tarief en btw worden vastgelegd bij het opslaan van een behandeling of uitgave. Latere prijs- of btw-wijzigingen veranderen oude regels niet.
- Een nieuwe prijs heeft een ingangsdatum; de vorige prijs eindigt automatisch de dag ervoor.
- Factuurnummers lopen per jaar door (2026-0001, 2026-0002, …). Eén factuur bevat behandelingen van één klant en één onderdeel.
- Behandelingen op een verzonden of betaalde factuur zijn niet meer te wijzigen. Alleen de laatste conceptfactuur kan worden verwijderd.
- Een klant met historie wordt bij verwijderen geanonimiseerd, zodat facturen bewaard blijven.
