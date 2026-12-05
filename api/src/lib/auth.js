"use strict";
/**
 * Who is calling.
 *
 * There are two ways to be signed in. Azure Static Web Apps signs people in through
 * Microsoft or GitHub and passes their identity to the API in the x-ms-client-principal
 * header (base64 JSON); managed functions are only reachable through the Static Web App,
 * so that header cannot be forged by a caller. Everyone else signs in with an email
 * address and a password and carries a signed session cookie instead, which is checked
 * here against the server's own secret.
 *
 * The provider's header wins where both are present: it is the stronger claim of the two.
 */
const { readSession, tokenFromCookies } = require("./accounts");

const head = (headers, name) =>
  typeof headers.get === "function" ? headers.get(name) : headers[name] || headers[name.toLowerCase()];

function getPrincipal(headers) {
  const h = headers || {};
  const raw = head(h, "x-ms-client-principal");
  if (raw) {
    try {
      const p = JSON.parse(Buffer.from(raw, "base64").toString("utf8"));
      if (p && p.userId)
        return { userId: String(p.userId), provider: p.identityProvider || "", details: p.userDetails || "", roles: p.userRoles || [] };
    } catch {
      // fall through to the cookie
    }
  }
  return readSession(tokenFromCookies(head(h, "cookie")));
}

/**
 * Was a session cookie sent that is signing nobody in?
 *
 * A cookie the server will not honour — run out, signed with a secret that has since
 * changed, or simply wrong — otherwise goes back up with every call for the rest of the
 * month it was given. Nothing breaks, but the browser is carrying a dead ticket, and the
 * next odd symptom is hard to read because it looks like a session that comes and goes.
 * Saying so here lets whichever server is answering clear it once and be done.
 */
function deadSession(headers, principal) {
  if (principal) return false;
  return !!tokenFromCookies(head(headers || {}, "cookie"));
}

module.exports = { deadSession, getPrincipal };
