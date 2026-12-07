import crypto from 'node:crypto';

/** Wachtwoord hashen met scrypt en een willekeurige salt: "scrypt$<salt>$<hash>". */
export function hashWachtwoord(w) {
  const salt = crypto.randomBytes(16);
  const h = crypto.scryptSync(String(w), salt, 32);
  return `scrypt$${salt.toString('hex')}$${h.toString('hex')}`;
}

/** Controleert een wachtwoord tegen een opgeslagen hash (tijdsconstant). */
export function controleerWachtwoord(w, opgeslagen) {
  const [soort, salt, h] = String(opgeslagen || '').split('$');
  if (soort !== 'scrypt' || !salt || !h) return false;
  const a = crypto.scryptSync(String(w), Buffer.from(salt, 'hex'), 32);
  const b = Buffer.from(h, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export const MIN_LENGTE = 8;
