// Startbestand voor hosting met Phusion Passenger (bijv. "Setup Node.js App" in DirectAdmin bij mijn.host).
// Passenger laadt een CommonJS-bestand; dit laadt de eigenlijke app (ES-module).
import('./src/server.js').catch((e) => { console.error(e); process.exit(1); });
