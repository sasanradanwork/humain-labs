"use strict";
/**
 * Signing in with an email address and a password.
 *
 * Until now the only way in was Microsoft or GitHub, which asks everyone who wants to take
 * part in a study to hold a developer account or a work one. Those two stay, as the quicker
 * route for people who have them; this is the way in for everyone else.
 *
 * Passwords are stored as scrypt hashes with a per-account salt. scrypt is deliberately
 * slow and memory-hungry, which is what makes a stolen table expensive to work through;
 * the cost parameters are written into each record, so they can be raised later without
 * stranding the accounts already stored.
 *
 * A signed-in session is a cookie holding the account id, the email and an expiry, signed
 * with a server secret. Nothing in it is secret and nothing is trusted: the signature is
 * what the server checks, and a cookie with the wrong one is simply ignored. The cookie is
 * HttpOnly, so no script on the page can read it, and SameSite=Lax, so another site cannot
 * ride on it.
 */
const crypto = require("node:crypto");

// scrypt's cost, as OWASP currently advises: N=2^17, r=8, p=1. Raising N raises the
// memory it needs with it — 128 * N * r bytes, so 128 MiB here — and the old fixed
// 64 MiB ceiling would have refused this outright. Deriving the ceiling from the cost
// means the next raise needs one number changed, not two. Each hash records the cost
// it was made with, so accounts stored under the old one keep working and are not
// stranded by the change.
const COST = { N: 131072, r: 8, p: 1 };
const maxmemFor = ({ N, r }) => Math.max(64 * 1024 * 1024, 256 * N * r);
const KEY_BYTES = 64;
const SESSION_DAYS = 30;
const COOKIE = "humain_session";

/**
 * The key sessions are signed with.
 *
 * AUTH_SECRET if one is set. Where it isn't, one is derived from the database key, which
 * every deployment already has because nothing works without it. That is a deliberate
 * choice: a sign-in that depends on an operator remembering to add a setting is a sign-in
 * that will be broken on somebody's deployment, and the failure lands on the person trying
 * to register rather than on whoever could fix it.
 *
 * Deriving it through HMAC with a fixed label is the ordinary way to split one secret into
 * several: the result is one-way, so a session cookie says nothing about the database key,
 * and the label keeps this key separate from anything else derived the same way. It is
 * stable across restarts and instances, which is what sessions need. Rotating the database
 * key changes it, and everyone signs in again — worth knowing, and no worse than the
 * alternative of nobody being able to sign in at all.
 */
let derived = null;
function secret() {
  const s = process.env.AUTH_SECRET;
  if (s && s.length >= 16) return s;
  const key = process.env.COSMOS_KEY;
  if (!key) return null;
  if (!derived) derived = crypto.createHmac("sha256", key).update("humain-labs/session-signing/v1").digest("hex");
  return derived;
}

const b64url = (buf) => Buffer.from(buf).toString("base64url");

/** "scrypt$16384$8$1$<salt>$<hash>" — the cost travels with the hash so it can be raised later. */
function hashPassword(password, salt = crypto.randomBytes(16).toString("hex"), cost = COST) {
  const key = crypto.scryptSync(String(password), salt, KEY_BYTES, { ...cost, maxmem: maxmemFor(cost) });
  return `scrypt$${cost.N}$${cost.r}$${cost.p}$${salt}$${key.toString("hex")}`;
}

/** Constant-time check, so the answer takes the same time whether or not the hash matches. */
function passwordMatches(password, stored) {
  const parts = String(stored || "").split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [, N, r, p, salt, expected] = parts;
  let got;
  try {
    got = hashPassword(password, salt, { N: Number(N), r: Number(r), p: Number(p) }).split("$")[5];
  } catch (e) {
    return false;
  }
  const a = Buffer.from(got, "hex");
  const b = Buffer.from(expected, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** The id an account is known by everywhere else, so it cannot collide with a provider's. */
const accountUserId = (id) => "pw:" + id;

/**
 * A signed session token: the payload is readable, the signature is what is checked.
 *
 * `v` is the account's session generation. Changing a password raises it, which is what
 * makes every session signed before then stop working — the point of resetting a password
 * after someone else has had it is that they are put out, not just slowed down.
 */
function signSession({ id, email, sessions = 0 }, now = Date.now(), days = SESSION_DAYS) {
  const key = secret();
  if (!key) return null;
  const payload = b64url(JSON.stringify({ u: id, e: email, v: sessions || 0, x: now + days * 86400000 }));
  const sig = crypto.createHmac("sha256", key).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

/** The account a token names, or null if it is unsigned, forged, expired or malformed. */
function readSession(token, now = Date.now()) {
  const key = secret();
  if (!key || !token) return null;
  const [payload, sig] = String(token).split(".");
  if (!payload || !sig) return null;
  const want = crypto.createHmac("sha256", key).update(payload).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(want);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  let body;
  try {
    body = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch (e) {
    return null;
  }
  if (!body || !body.u || !(body.x > now)) return null;
  return { userId: accountUserId(body.u), provider: "password", details: body.e || "", sessions: body.v || 0, expiresAt: body.x, roles: ["authenticated"] };
}

/**
 * One cookie line, for whichever server is answering. Secure is dropped only for the local
 * preview, which has no certificate; every deployment runs over HTTPS.
 */
const sessionCookie = (token, days = SESSION_DAYS) =>
  `${COOKIE}=${token || ""}; Path=/; HttpOnly; SameSite=Lax;${process.env.AUTH_INSECURE_COOKIE === "1" ? "" : " Secure;"} Max-Age=${token ? days * 86400 : 0}`;

/** Pull our cookie out of a Cookie header. */
function tokenFromCookies(header) {
  for (const part of String(header || "").split(/;\s*/)) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i) === COOKIE) return decodeURIComponent(part.slice(i + 1));
  }
  return "";
}

/** The id the account is stored under, from the id the session carries. */
const accountIdFrom = (userId) => String(userId || "").replace(/^pw:/, "");

/**
 * Is this session still the one the account recognises? Checked on every call, because a
 * token is only a claim: the account is where the answer lives.
 */
async function sessionIsLive(repo, principal) {
  if (!principal || principal.provider !== "password") return true;
  const doc = await repo.get("accounts", accountIdFrom(principal.userId));
  if (!doc) return false;
  return (doc.sessions || 0) === (principal.sessions || 0);
}

module.exports = { COOKIE, SESSION_DAYS, accountIdFrom, accountUserId, hashPassword, passwordMatches, readSession, secret, sessionCookie, sessionIsLive, signSession, tokenFromCookies };
