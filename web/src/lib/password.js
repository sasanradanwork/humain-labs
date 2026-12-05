// Passwords in the preview build, which has no server to hold them.
//
// The deployed site hashes with scrypt on the server (api/src/lib/accounts.js). The
// preview has only the browser, so it uses PBKDF2 through the Web Crypto API — the one
// password hash every browser implements natively. The work factor is high enough to be
// slow by hand and low enough not to freeze the tab.
//
// This is still a preview: the hashes sit in this browser's own storage beside the rest of
// the demo data, and nothing here is sent anywhere. It exists so the way in matches the
// deployed site rather than waving everyone through.

const ITERATIONS = 150000;
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

async function derive(password, salt) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(String(password)), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: enc.encode(salt), iterations: ITERATIONS, hash: "SHA-256" },
    key,
    256
  );
  return hex(bits);
}

/** "pbkdf2$150000$<salt>$<hash>" — the work factor travels with the hash. */
export async function hashPassword(password) {
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
  return `pbkdf2$${ITERATIONS}$${salt}$${await derive(password, salt)}`;
}

export async function passwordMatches(password, stored) {
  const parts = String(stored || "").split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2") return false;
  const [, iterations, salt, expected] = parts;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(String(password)), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: enc.encode(salt), iterations: Number(iterations) || ITERATIONS, hash: "SHA-256" },
    key,
    256
  );
  const got = hex(bits);
  // Constant time, so the comparison says nothing about how much of the hash matched.
  if (got.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

// Mirrors passwordRules on the server, so the preview refuses what the deployed site would.
export const MIN_PASSWORD = 10;
export function checkPassword(v) {
  const p = String(v == null ? "" : v);
  if (p.length < MIN_PASSWORD) return `Your password needs at least ${MIN_PASSWORD} characters. A short phrase you'll remember works well.`;
  if (p.length > 200) return "That password is too long.";
  if (/^(password|12345|qwerty|letmein|humain)/i.test(p)) return "That password is too easy to guess. Try a phrase of a few words instead.";
  return "";
}
