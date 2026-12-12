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

const API = "https://api.stripe.com";

// Connect accounts live under the v2 API now, which speaks JSON rather than form
// encoding and wants the API version named on every request. Pinning it here means
// Stripe's shape cannot change under this code without someone changing this line.
const V2_VERSION = "2026-11-18.endive";

/**
 * The profile answers the platform gives on a participant's behalf.
 *
 * Only `business_url`. Stripe asks a recipient for a business website before it will
 * enable transfers — a question somebody who took part in a study cannot sensibly
 * answer — so the platform answers it with its own address.
 *
 * `product_description` is deliberately not sent. Stripe accepted it without complaint
 * but stored null: it applies to accounts that take payments, not to recipient-only
 * ones, and nothing in the requirements asks for it. Sending a field that is silently
 * discarded reads like something load-bearing to the next person, so it is gone.
 *
 * Shared by the create and the repair path so the two cannot drift apart.
 */
function profileFor(siteUrl) {
  return siteUrl ? { business_url: siteUrl } : {};
}

// Every field path this file is allowed to send to POST /v2/core/accounts, taken from
// Stripe's parameter list for that version.
//
// Accounts v2 rejects a field it does not recognise instead of ignoring it, so a single
// stale or mistyped name fails the whole call — and that failure only appears once the
// code is live, because this sandbox cannot reach api.stripe.com to find out sooner.
// Checking the body against this list in the tests moves the discovery back to here.
// Adding a path means reading the docs for it; it is deliberately tedious.
const V2_ACCOUNT_FIELDS = [
  "contact_email",
  "display_name",
  "dashboard",
  "metadata.*",
  "identity.country",
  "identity.entity_type",
  "identity.individual.given_name",
  "identity.individual.surname",
  "identity.individual.email",
  "defaults.profile.business_url",
  "defaults.profile.doing_business_as",
  "defaults.profile.product_description",
  "identity.individual.address.line1",
  "identity.individual.address.line2",
  "identity.individual.address.city",
  "identity.individual.address.state",
  "identity.individual.address.postal_code",
  "identity.individual.address.country",
  "identity.individual.date_of_birth.day",
  "identity.individual.date_of_birth.month",
  "identity.individual.date_of_birth.year",
  "identity.attestations.terms_of_service.account.date",
  "identity.attestations.terms_of_service.account.ip",
  "identity.attestations.terms_of_service.account.user_agent",
  "defaults.responsibilities.fees_collector",
  "defaults.responsibilities.losses_collector",
  "configuration.recipient.capabilities.stripe_balance.stripe_transfers.requested",
  "include",
];

// The field paths in a request body, as dotted strings. Arrays stop the walk: their
// contents are values, not named fields.
function fieldPaths(value, prefix = "") {
  if (!value || typeof value !== "object" || Array.isArray(value)) return prefix ? [prefix] : [];
  const out = [];
  for (const key of Object.keys(value)) {
    out.push(...fieldPaths(value[key], prefix ? `${prefix}.${key}` : key));
  }
  return out;
}

// Which of `paths` this file is not allowed to send. `metadata.*` covers any key under
// metadata, since those are ours to name.
function unknownFields(paths) {
  return paths.filter((path) => {
    if (V2_ACCOUNT_FIELDS.includes(path)) return false;
    return !V2_ACCOUNT_FIELDS.some((ok) => ok.endsWith(".*") && path.startsWith(ok.slice(0, -1)));
  });
}

async function call(key, path, { form, json, idempotencyKey, http = fetch, method = "POST" } = {}) {
  const headers = { Authorization: `Bearer ${key}` };
  if (form) headers["Content-Type"] = "application/x-www-form-urlencoded";
  if (json) headers["Content-Type"] = "application/json";
  if (path.startsWith("/v2/")) headers["Stripe-Version"] = V2_VERSION;
  // Sending money twice because a reply went missing is the worst bug this file
  // could have, so every write carries a key Stripe uses to collapse retries.
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
  const body = json ? JSON.stringify(json) : form ? form.toString() : undefined;
  const res = await http(`${API}${path}`, { method, headers, ...(body !== undefined ? { body } : {}) });
  const data = await res.json();
  if (!res.ok) {
    // v1 puts the reason in error.message; v2 can also use a top-level message.
    const err = new Error(data?.error?.message || data?.message || `Stripe returned ${res.status}`);
    err.status = res.status;
    err.code = data?.error?.code || data?.code;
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

/**
 * Split a name for Stripe, or decline to.
 *
 * Only when it divides cleanly: anything else is left for Stripe to ask, because a
 * wrong legal name prefilled into an identity check is worse than an empty field.
 * Everything after the first word is the surname, which handles the common double
 * surname better than taking only the last word would.
 */
function splitName(name) {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return null;
  return { given_name: parts[0], surname: parts.slice(1).join(" ") };
}

async function createRecipient({ key, email, name, country, userId, siteUrl, attempt = 0, http }) {
  const iso = countryCode(country);
  if (!iso) {
    const e = new Error(
      `We don't have a country code for "${country}". Payouts need one to open an account with Stripe — tell us and we'll add it.`
    );
    e.status = 400;
    throw e;
  }
  // Accounts v2. Stripe refuses v1 account creation for new integrations now, and the
  // shape is not a renaming of the old one: capabilities are nested under the
  // configuration that grants them, and who carries fees and losses is stated outright
  // rather than implied by the account type.
  //
  // `recipient` is the only configuration asked for, because that is all this platform
  // does with these accounts: send money to people who took part. It does not let them
  // take payments, which would be a different business and a different set of duties.
  const person = splitName(name);
  const body = {
    contact_email: String(email || ""),
    // Shown to them on Stripe's own screens, so it should be their name rather than
    // an id they would not recognise.
    display_name: String(name || email || "Participant"),
    identity: {
      country: iso,
      // The field that decides what Stripe asks for.
      //
      // Left unset, Stripe assumes a business and the person is walked through company
      // structure, registered name and a company number — for someone who took part in
      // a study and wants their £20. Saying "individual" outright reduces onboarding to
      // what it should be: who you are, and where to send the money.
      entity_type: "individual",
      ...(person ? { individual: person } : {}),
    },
    // No Stripe dashboard, which is what decides who collects the requirements.
    //
    // `requirements_collector` is derived, not set: asking for it directly is rejected
    // as an unknown field. With a dashboard of "express" it comes back as "stripe",
    // and while it says that, Stripe insists on collecting the details on its own form
    // — hosted or embedded — and refuses both a bank-account token and accepting its
    // terms on somebody's behalf. With no dashboard it comes back "application", and
    // the platform may submit all of it by API. Confirmed against a real account
    // before this was written.
    //
    // The cost is real and is the reason this is not the default: HumAIn Labs now owns
    // the duty to collect that information properly and to show people the Stripe
    // recipient agreement. In exchange a participant never leaves the site.
    dashboard: "none",
    defaults: {
      // Who the account trades as, answered on the participant's behalf.
      //
      // Stripe requires a web presence before it will enable transfers, and left empty
      // it asks the person for their "business website" — which is the business
      // question a participant kept being shown, and one they cannot sensibly answer.
      // The honest answer is this platform: taking part in studies here is the whole
      // of what the account does, so saying so removes the question rather than
      // passing it to someone who has no website to give.
      profile: profileFor(siteUrl),
      responsibilities: {
        // The platform's, both of them. Participants are being paid for their time;
        // they should not be carrying this platform's fees or absorbing its losses.
        fees_collector: "application",
        losses_collector: "application",
      },
    },
    configuration: {
      recipient: { capabilities: { stripe_balance: { stripe_transfers: { requested: true } } } },
    },
    metadata: { userId: String(userId || "") },
  };
  // The attempt number is part of the key on purpose. Stripe serves a repeated key the
  // original response, so without it a second attempt would hand back the very account
  // we were trying to replace.
  const a = await call(key, "/v2/core/accounts", { json: body, http, idempotencyKey: `acct:${userId}:${attempt}` });
  return { id: a.id };
}

async function onboardingLink({ key, accountId, refreshUrl, returnUrl, http }) {
  // Note for later: `configurations` used to belong inside account_onboarding and was
  // removed — Stripe's own guidance is to take it out before moving to this version,
  // so examples that still show it will fail.
  const body = {
    account: accountId,
    use_case: {
      type: "account_onboarding",
      account_onboarding: { refresh_url: refreshUrl, return_url: returnUrl },
    },
  };
  const link = await call(key, "/v2/core/account_links", { json: body, http });
  return { url: link.url, expiresAt: link.expires_at };
}

/**
 * Put the platform's own profile answers onto an account that already exists.
 *
 * Needed because a fix to what gets sent at creation reaches nobody who already has an
 * account. Everyone who tried to set up payouts before that fix has one, Stripe is
 * still asking them for a business website, and no amount of correcting createRecipient
 * changes an account that was already made. Sending the same answers as an update
 * repairs those accounts in place, so nobody has to start again.
 *
 * Only for an account that is not yet ready: one that is live may have had money move
 * through it, and the platform should not be quietly rewriting its details.
 */
async function updateProfile({ key, accountId, siteUrl, http }) {
  const profile = profileFor(siteUrl);
  await call(key, `/v2/core/accounts/${encodeURIComponent(accountId)}`, {
    json: { defaults: { profile } },
    http,
  });
  return { profile };
}

/**
 * A short-lived key letting the participant's browser render Stripe's own onboarding
 * form inside this site, instead of being sent to Stripe to fill it in.
 *
 * The questions do not change — name, address, date of birth, bank details, accepting
 * Stripe's terms are the legal floor for paying a person, and no amount of UI removes
 * them. What changes is where they are asked. Being bounced to a Stripe URL in the
 * middle of withdrawing £20 reads like the money has left the building.
 *
 * Account sessions are on v1 and form-encoded; only the accounts API moved to v2.
 *
 * A session is single-use and expires in minutes, so it is never stored and never
 * reused: the browser asks for a fresh one each time Connect.js wants one.
 */
async function accountSession({ key, accountId, http }) {
  const form = new URLSearchParams({
    account: String(accountId || ""),
    "components[account_onboarding][enabled]": "true",
  });
  const s = await call(key, "/v1/account_sessions", { form, http });
  return { clientSecret: s.client_secret, expiresAt: s.expires_at || 0 };
}

/**
 * Everything Stripe asks of a person, sent from here instead of asked on a Stripe page.
 *
 * Exactly the fields the account's own requirements list named, and no others: given
 * name, surname, address, date of birth, and their acceptance of Stripe's recipient
 * agreement. The guard above checks the body against the documented field list, because
 * v2 rejects an unknown field outright and that failure cannot be seen from here.
 *
 * The agreement is the part that is easy to treat as a formality and is not. Stripe has
 * to have a contract with the person it pays, so the date and the IP address recorded
 * here are evidence that a specific human agreed at a specific moment. They are passed
 * through from the request rather than invented.
 */
async function submitDetails({ key, accountId, given, surname, address, dob, tos, http }) {
  const individual = {};
  if (given) individual.given_name = String(given);
  if (surname) individual.surname = String(surname);
  if (address) {
    individual.address = {
      line1: String(address.line1 || ""),
      ...(address.line2 ? { line2: String(address.line2) } : {}),
      city: String(address.city || ""),
      postal_code: String(address.postalCode || ""),
      ...(address.state ? { state: String(address.state) } : {}),
      ...(address.country ? { country: String(address.country) } : {}),
    };
  }
  if (dob) {
    individual.date_of_birth = {
      day: Number(dob.day),
      month: Number(dob.month),
      year: Number(dob.year),
    };
  }

  const identity = { entity_type: "individual" };
  if (Object.keys(individual).length) identity.individual = individual;
  if (tos && tos.at) {
    identity.attestations = {
      terms_of_service: {
        account: {
          date: String(tos.at),
          ...(tos.ip ? { ip: String(tos.ip) } : {}),
          ...(tos.userAgent ? { user_agent: String(tos.userAgent) } : {}),
        },
      },
    };
  }

  const body = { identity, include: ["identity", "requirements", "configuration.recipient"] };
  const bad = unknownFields(fieldPaths(body).filter((p) => p !== "include"));
  if (bad.length) throw new Error(`Not sending fields Stripe has not been checked against: ${bad.join(", ")}`);

  const a = await call(key, `/v2/core/accounts/${encodeURIComponent(accountId)}`, { json: body, http });
  return { id: a.id, needs: needsFrom(a), ready: readyFrom(a) };
}

/**
 * Point the account at a bank account, using a token the browser made.
 *
 * The sort code and account number go from the person's browser straight to Stripe,
 * which hands back a token; this site only ever sees the token. That is the same
 * arrangement as the researcher's card, and the reason the form can live on our page
 * without this platform holding anybody's bank details.
 *
 * External accounts stayed on v1: the v2 accounts API does not carry them, and Stripe's
 * guidance is to use the v1 endpoint for accounts of either version.
 */
async function attachBankAccount({ key, accountId, token, http }) {
  const form = new URLSearchParams({ external_account: String(token || "") });
  const b = await call(key, `/v1/accounts/${encodeURIComponent(accountId)}/external_accounts`, {
    form,
    http,
    idempotencyKey: `ext:${accountId}:${token}`,
  });
  return { id: b.id, bank: b.bank_name || "", last4: b.last4 || "" };
}

/** Where an account has got to. Asked after onboarding, and on account.updated. */
async function accountState({ key, accountId, http }) {
  // Indexed array parameters, not a comma-separated list. Getting this wrong does not
  // fail: Stripe simply returns null for everything that was not asked for, so the
  // account comes back looking like it has no identity and no capabilities. That reads
  // as "nothing to see" rather than "you asked wrongly", which is the worst kind of
  // mistake — the caller believes the answer.
  const include = ["identity", "configuration.recipient", "requirements"]
    .map((v, i) => `include[${i}]=${encodeURIComponent(v)}`)
    .join("&");
  const a = await call(key, `/v2/core/accounts/${encodeURIComponent(accountId)}?${include}`, {
    method: "GET",
    http,
  });
  const cap = a?.configuration?.recipient?.capabilities?.stripe_balance?.stripe_transfers;
  const needs = needsFrom(a);
  return {
    id: a.id,
    entityType: a?.identity?.entity_type || "",
    ready: readyFrom(a),
    submitted: needs.length === 0,
    needs,
    disabled: cap && cap.status === "restricted" ? "restricted" : null,
  };
}

/**
 * What Stripe is still waiting for, as field paths.
 *
 * The filter used to accept only `awaiting_action_from: "account"`, and real accounts
 * say `"user"`. So every outstanding requirement was dropped and the account read as
 * having nothing left to do while Stripe was waiting on ten fields — a wrong answer
 * that looked like a confident one. Anything the platform itself has to answer is left
 * out, because it is not something to put in front of a participant.
 */
function needsFrom(account) {
  const entries = (account?.requirements && account.requirements.entries) || [];
  return entries
    .filter((e) => e.awaiting_action_from !== "stripe")
    .map((e) => String(e.description || e.field || ""))
    .filter(Boolean);
}

/**
 * Whether money can actually be sent. v2 states this as the status of the one
 * capability that matters here, rather than a payouts_enabled flag on the account.
 */
function readyFrom(account) {
  const cap = account?.configuration?.recipient?.capabilities?.stripe_balance?.stripe_transfers;
  return cap ? cap.status === "active" : false;
}

/**
 * Send a reward.
 *
 * `ref` must be stable for this one payment — it is the idempotency key, so a retry
 * after a timeout settles onto the same transfer instead of making a second one.
 */
async function sendReward({ key, accountId, pence, ref, note, attempt, tries, sourceTransaction, http }) {
  const amount = Math.round(Number(pence) || 0);
  if (amount <= 0) throw new Error("A reward has to be worth something to send.");
  const form = new URLSearchParams({
    amount: String(amount),
    currency: "gbp",
    destination: accountId,
    "metadata[ref]": String(ref || ""),
  });
  if (note) form.set("description", String(note).slice(0, 200));
  // Name the charge this money came from.
  //
  // A transfer defaults to drawing on the platform's available balance, and card money
  // sits pending for about two days first — so a participant who finished today could
  // not be paid today, and Stripe does not retry a transfer that failed. Tied to its
  // charge, the request succeeds straight away and Stripe releases it when that charge
  // settles. The person sees their withdrawal go through; the money moves on Stripe's
  // clock either way.
  if (sourceTransaction) form.set("source_transaction", String(sourceTransaction));
  // The key carries which payout account this is going to, not just which application
  // it is for.
  //
  // A key is a promise that the same key means the same request, and Stripe refuses it
  // outright when the parameters differ — which is what happens the moment somebody
  // starts payout setup again: the application is the same, the destination is a
  // brand-new account, and the withdrawal fails with an idempotency error instead of
  // paying. The attempt number changes only when they open a new account, so an
  // ordinary retry after a dropped reply still lands on the original transfer and
  // cannot pay twice.
  // Three parts, each earning its place: the application, so two rewards never share a
  // key; the payout account, so opening a new one is a new request rather than a
  // conflict; and the count of definite failures, so a retry after Stripe refused is
  // actually sent instead of being answered from its cache of that refusal.
  const idempotencyKey = `xfer:${ref}:${Number(attempt) || 0}:${Number(tries) || 0}`;
  const t = await call(key, "/v1/transfers", { form, http, idempotencyKey });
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
      accounts.set(id, { id, email, country, entityType: "individual", ready: false, submitted: false });
      return { id, ready: false, needs: ["external_account"], stub: true };
    },
    async onboardingLink({ accountId }) {
      // Returning to this link is what stands in for finishing onboarding. Kept for
      // the fallback path; the form on the page goes through submitDetails instead.
      const a = accounts.get(accountId);
      if (a) {
        a.submitted = true;
        a.ready = true;
      }
      return { url: `#/payouts?stub=${encodeURIComponent(accountId)}`, expiresAt: 0, stub: true };
    },
    async accountState({ accountId }) {
      const a = accounts.get(accountId) || { ready: false, submitted: false };
      return { id: accountId, entityType: a.entityType || "individual", ready: !!a.ready, submitted: !!a.submitted, needs: a.ready ? [] : ["external_account"], disabled: null, stub: true };
    },
    // Records what was set so a test can assert the repair happened, rather than only
    // that it was attempted.
    // No Stripe to talk to, so the page falls back to its own simple panel.
    async accountSession() {
      return { clientSecret: "", expiresAt: 0, stub: true };
    },
    // The stand-in records what it was given, so a test can assert what was submitted
    // rather than only that something was.
    async submitDetails({ accountId, given, surname, address, dob, tos }) {
      const a = accounts.get(accountId);
      if (a) {
        a.details = { given, surname, address, dob, tos };
        a.submitted = true;
        if (a.bank) a.ready = true;
      }
      return { id: accountId, needs: a && a.bank ? [] : ["external_account"], ready: !!(a && a.bank) };
    },
    async attachBankAccount({ accountId, token }) {
      const a = accounts.get(accountId);
      if (!String(token || "").startsWith("btok_")) {
        const err = new Error("That doesn't look like a bank account.");
        err.status = 400;
        throw err;
      }
      if (a) {
        a.bank = { id: "ba_stub", last4: String(token).slice(-4) };
        if (a.details) a.ready = true;
      }
      return { id: "ba_stub", bank: "Stub Bank", last4: String(token).slice(-4) };
    },
    detailsOf(accountId) {
      return (accounts.get(accountId) || {}).details || null;
    },
    bankOf(accountId) {
      return (accounts.get(accountId) || {}).bank || null;
    },
    async updateProfile({ accountId, siteUrl }) {
      const a = accounts.get(accountId);
      const profile = profileFor(siteUrl);
      if (a) a.profile = profile;
      return { profile };
    },
    // Puts an account back to onboarding-not-finished, which is where a real one sits
    // while Stripe still has outstanding requirements on it.
    markUnfinished(accountId) {
      const a = accounts.get(accountId);
      if (a) {
        a.ready = false;
        a.submitted = false;
      }
    },
    profileOf(accountId) {
      return (accounts.get(accountId) || {}).profile || null;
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
    updateProfile: (a) => updateProfile({ ...a, key, http }),
    accountSession: (a) => accountSession({ ...a, key, http }),
    submitDetails: (a) => submitDetails({ ...a, key, http }),
    attachBankAccount: (a) => attachBankAccount({ ...a, key, http }),
  };
}

module.exports = { payouts, stubStripe, countryCode, createRecipient, onboardingLink, accountState, sendReward, updateProfile, accountSession, submitDetails, attachBankAccount, needsFrom, readyFrom, profileFor, V2_ACCOUNT_FIELDS, fieldPaths, unknownFields };
