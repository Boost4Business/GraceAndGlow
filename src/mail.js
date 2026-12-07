import nodemailer from 'nodemailer';

// Voorinstellingen voor veelgebruikte mailproviders (uitgaande post, STARTTLS op 587 of SSL op 465).
export const MAILPROVIDERS = {
  kpn: { naam: 'KPN Mail', host: 'smtp.kpnmail.nl', port: 587, secure: false, tip: 'Gebruik je volledige e-mailadres en wachtwoord van KPN Mail.' },
  ziggo: { naam: 'Ziggo', host: 'smtp.ziggo.nl', port: 587, secure: false, tip: 'Gebruik je volledige Ziggo-mailadres en wachtwoord.' },
  gmail: { naam: 'Gmail', host: 'smtp.gmail.com', port: 465, secure: true, tip: 'Gmail vraagt een app-wachtwoord (Google-account → Beveiliging → App-wachtwoorden; tweestapsverificatie moet aan staan).' },
  icloud: { naam: 'iCloud Mail', host: 'smtp.mail.me.com', port: 587, secure: false, tip: 'iCloud vraagt een app-specifiek wachtwoord (appleid.apple.com → Inloggen en beveiliging).' },
  microsoft365: { naam: 'Microsoft 365 (zakelijk)', host: 'smtp.office365.com', port: 587, secure: false, tip: 'Werkt alleen als SMTP-verificatie voor je mailbox aan staat. Persoonlijke Outlook.com/Hotmail-adressen worden niet ondersteund.' },
  anders: { naam: 'Andere provider', host: '', port: 587, secure: false, tip: 'Vul de gegevens voor uitgaande mail (SMTP) van je provider in.' },
};

/** Mailinstellingen: eerst uit de app (Instellingen), anders uit de omgeving (SMTP_*). */
export function mailConfig(inst = {}, env = process.env) {
  if (inst.smtp_host) {
    return {
      host: inst.smtp_host, port: Number(inst.smtp_port || 587), secure: inst.smtp_secure === 'true',
      user: inst.smtp_user, pass: inst.smtp_pass, from: inst.smtp_from || inst.smtp_user || inst.email,
      naam: inst.eigenaar, bcc: inst.smtp_bcc === 'true',
    };
  }
  if (env.SMTP_HOST) {
    return {
      host: env.SMTP_HOST, port: Number(env.SMTP_PORT || 587), secure: String(env.SMTP_SECURE || 'false') === 'true',
      user: env.SMTP_USER, pass: env.SMTP_PASS, from: env.SMTP_FROM || env.SMTP_USER || inst.email, naam: inst.eigenaar, bcc: false,
    };
  }
  return null;
}

export function mailIngesteld(cfg) {
  return Boolean(cfg && cfg.host && cfg.from);
}

function transport(cfg) {
  return nodemailer.createTransport({
    host: cfg.host, port: cfg.port, secure: cfg.secure,
    auth: cfg.user ? { user: cfg.user, pass: cfg.pass } : undefined,
    connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 30000,
  });
}

/** Vertaalt veelvoorkomende SMTP-fouten naar begrijpelijke tekst. */
export function mailFoutTekst(e) {
  const m = String(e?.message || e);
  if (e?.code === 'EAUTH' || /535|auth/i.test(m)) return 'Inloggen bij de mailserver mislukt. Controleer gebruikersnaam en wachtwoord (bij Gmail en iCloud een app-wachtwoord).';
  if (['ENOTFOUND', 'EDNS'].includes(e?.code)) return 'Mailserver niet gevonden. Controleer de servernaam.';
  if (['ETIMEDOUT', 'ECONNECTION', 'ECONNREFUSED', 'ESOCKET'].includes(e?.code)) return 'Geen verbinding met de mailserver. Controleer servernaam, poort en beveiliging (587 zonder SSL of 465 met SSL).';
  return 'Versturen mislukt: ' + m.slice(0, 200);
}

export async function verstuurMail(cfg, { aan, onderwerp, tekst, html, bijlagen = [] }) {
  return transport(cfg).sendMail({
    from: cfg.naam ? { name: cfg.naam, address: cfg.from } : cfg.from,
    to: aan,
    bcc: cfg.bcc ? cfg.from : undefined,
    subject: onderwerp,
    text: tekst,
    html,
    attachments: bijlagen,
  });
}
