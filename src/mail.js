import nodemailer from 'nodemailer';

/** Mailen werkt alleen als SMTP_HOST is ingesteld. */
export function mailIngesteld(env = process.env) {
  return Boolean(env.SMTP_HOST);
}

let transport;
function getTransport(env) {
  if (!transport) {
    transport = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: Number(env.SMTP_PORT || 587),
      secure: String(env.SMTP_SECURE || 'false') === 'true',
      auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
    });
  }
  return transport;
}

export async function verstuurFactuur({ aan, onderwerp, tekst, pdf, bestandsnaam, afzender }, env = process.env) {
  return getTransport(env).sendMail({
    from: env.SMTP_FROM || afzender,
    to: aan,
    subject: onderwerp,
    text: tekst,
    attachments: [{ filename: bestandsnaam, content: pdf, contentType: 'application/pdf' }],
  });
}
