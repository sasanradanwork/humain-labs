"use strict";
/**
 * Paying participants, through Stripe Connect.
 *
 * A participant gets a connected account of their own. Stripe collects their bank
 * details and verifies who they are; we never see or store either. We only ever ask
 * two things of it: is this account ready to receive money, and please send this
 * much to it.
 *
 * The account is set up to match what the platform agreed to: Stripe collects the
 * requirements and hosts the onboarding, the participant gets the Express Dashboard
 * to see their own payouts, and HumAIn Labs carries the fees and the losses. Those
 * are controller properties rather than the old `type: express` shorthand, which
 * Stripe has deprecated for new platforms.
 *
 * Only `transfers` is requested. A participant is receiving money, not taking card
 * payments, and asking for a capability they will never use means asking them for
 * paperwork they should never have been asked for.
 *
 * Same shape as idcheck.js: the REST API over fetch, with http injectable so every
 * path here can be tested without a network or a key.
 */

const { COUNTRY_CODES } = require("./lists");

const API = "https://api.stripe.com/v1";

async function call(key, path, { form, idempotencyKey, http = fetch, method = "POST" } = {}) {
  const headers = { Authorization: `Bearer ${key}` };
  if (form) headers["Content-Type"] = "application/x-www-form-urlencoded";
  // Sending money twice because a reply went missing is the worst bug this file
  // could have, so every write carries a key Stripe uses to collapse retries.
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
  const res = await http(`${API}${path}`, { method, headers, ...(form ? { body: form.toString() } : {}) });
  const data = await res.json();
  if (!res.ok) {
    const err = new Error(data?.error?.message || `Stripe returned ${res.status}`);
    err.status = res.status;
    err.code = data?.error?.code;
    throw err;
  }
  return data;
}

/**
 * A participant's own account, able to receive money and nothing else.
 * @param country two-letter code; it cannot be changed afterwards, so it is asked for.
 */
/**
 * Stripe wants ISO 3166-1 alpha-2 ("GB"); the rest of the site stores the country the
 * way a person reads it ("United Kingdom"). Converting here rather than at the call
 * site means every caller can pass whichever it holds — the previous contract said
 * "two-letter code" and the one caller passed a name, which Stripe rejected as an
 * unknown country.
 */
function countryCode(value) {
  const given = String(value || "").trim();
  if (!given) return "";
  if (/^[A-Za-z]{2}$/.test(given)) return given.toUpperCase();
  const byName = COUNTRY_CODES[given];
  if (byName) return byName;
  // Try a case-insensitive match before giving up, so "united kingdom" works too.
  const hit = Object.keys(COUNTRY_CODES).find((n) => n.toLowerCase() === given.toLowerCase());
  return hit ? COUNTRY_CODES[hit] : "";
}

async function createRecipient({ key, email, country, userId, http }) {
  const iso = countryCode(country);
  if (!iso) {
    const e = new Error(
      `We don't have a country code for "${country}". Payouts need one to open an account with Stripe — tell us and we'll add it.`
    );
    e.status = 400;
    throw e;
  }
  const form = new URLSearchParams({
    country: iso,
    email: String(email || ""),
    "capabilities[transfers][requested]": "true",
    // Stripe hosts the onboarding and collects what it needs.
    "controller[requirement_collection]": "stripe",
    // The participant gets somewhere to see their payouts and change their bank.
    "controller[stripe_dashboard][type]": "express",
    // The platform pays Stripe's fees and carries the losses, as agreed.
    "controller[fees][payer]": "application",
    "controller[losses][payments]": "application",
    "business_type": "individual",
    "metadata[userId]": String(userId || ""),
  });
  const a = await call(key, "/accounts", { form, http, idempotencyKey: `acct:${userId}` });
  return { id: a.id, ready: !!a.payouts_enabled, needs: (a.requirements && a.requirements.currently_due) || [] };
}

/** The one-time link that takes a participant into Stripe's onboarding. */
async function onboardingLink({ key, accountId, refreshUrl, returnUrl, http }) {
  const form = new URLSearchParams({
    account: accountId,
    refresh_url: refreshUrl,
    return_url: returnUrl,
    type: "account_onboarding",
  });
  const link = await call(key, "/account_links", { form, http });
  return { url: link.url, expiresAt: link.expires_at };
}

/** Where an account has got to. Asked after onboarding, and on account.updated. */
async function accountState({ key, accountId, http }) {
  const a = await call(key, `/accounts/${encodeURIComponent(accountId)}`, { method: "GET", http });
  return {
    id: a.id,
    ready: !!a.payouts_enabled,
    submitted: !!a.details_submitted,
    needs: (a.requirements && a.requirements.currently_due) || [],
    disabled: (a.requirements && a.requirements.disabled_reason) || null,
  };
}

/**
 * Send a reward.
 *
 * `ref` must be stable for this one payment — it is the idempotency key, so a retry
 * after a timeout settles onto the same transfer instead of making a second one.
 */
async function sendReward({ key, accountId, pence, ref, note, http }) {
  const amount = Math.round(Number(pence) || 0);
  if (amount <= 0) throw new Error("A reward has to be worth something to send.");
  const form = new URLSearchParams({
    amount: String(amount),
    currency: "gbp",
    destination: accountId,
    "metadata[ref]": String(ref || ""),
  });
  if (note) form.set("description", String(note).slice(0, 200));
  const t = await call(key, "/transfers", { form, http, idempotencyKey: `xfer:${ref}` });
  return { id: t.id, pence: t.amount, at: new Date((t.created || 0) * 1000).toISOString() };
}

/**
 * A stand-in for local work, in the same spirit as the ROR and Crossref stubs: it
 * behaves like Stripe without a key or a network, so the whole flow — onboarding,
 * becoming ready, being paid — can be walked through and tested.
 *
 * It is only ever reachable when DEV_STRIPE_STUB is set, which is never true in
 * Azure, and it says plainly in every result that nothing real happened.
 */
function stubStripe() {
  const accounts = new Map();
  let n = 0;
  return {
    stub: true,
    async createRecipient({ email, country, userId }) {
      const id = `acct_stub_${++n}`;
      accounts.set(id, { id, email, country, ready: false, submitted: false });
      return { id, ready: false, needs: ["external_account"], stub: true };
    },
    async onboardingLink({ accountId }) {
      // Returning to this link is what stands in for finishing onboarding.
      const a = accounts.get(accountId);
      if (a) {
        a.submitted = true;
        a.ready = true;
      }
      return { url: `#/payouts?stub=${encodeURIComponent(accountId)}`, expiresAt: 0, stub: true };
    },
    async accountState({ accountId }) {
      const a = accounts.get(accountId) || { ready: false, submitted: false };
      return { id: accountId, ready: !!a.ready, submitted: !!a.submitted, needs: a.ready ? [] : ["external_account"], disabled: null, stub: true };
    },
    async sendReward({ accountId, pence, ref }) {
      return { id: `tr_stub_${ref}`, pence: Math.round(pence), at: new Date().toISOString(), stub: true };
    },
  };
}

/** The real thing, with the key bound in, or the stand-in when there is no key. */
function payouts({ key, http } = {}) {
  if (!key) return process.env.DEV_STRIPE_STUB === "1" ? stubStripe() : null;
  return {
    stub: false,
    createRecipient: (a) => createRecipient({ ...a, key, http }),
    onboardingLink: (a) => onboardingLink({ ...a, key, http }),
    accountState: (a) => accountState({ ...a, key, http }),
    sendReward: (a) => sendReward({ ...a, key, http }),
  };
}

module.exports = { payouts, stubStripe, countryCode, createRecipient, onboardingLink, accountState, sendReward };
