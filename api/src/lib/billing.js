"use strict";
/**
 * Charging researchers, one place at a time.
 *
 * A researcher saves a card once, when they publish. From then on each place costs
 * money at the moment it is taken — when a participant starts the experiment — and
 * that is the moment the card is charged. Nothing is taken up front, which is the
 * whole point of the model: a study that recruits two people out of twenty pays for
 * two, not twenty.
 *
 * The card is saved through a SetupIntent rather than a charge. Stripe checks the
 * card while saving it, so a card that will never work is found before anybody
 * applies, and the researcher is not out of pocket for a study that may not fill.
 * We never see or store the card itself; Stripe keeps it against a customer and
 * hands back an id and the last four digits, which is all the site ever shows.
 *
 * Later charges run `off_session`, because the researcher is not at the keyboard
 * when a participant starts. That is also why a decline here matters: there is
 * nobody to ask for another card in the moment. What happens then is decided in
 * handlers.js, and the short version is that the place is not taken at all.
 *
 * Same shape as payouts.js and idcheck.js: the REST API over fetch, with http
 * injectable so every path can be tested without a network or a key.
 */

const API = "https://api.stripe.com/v1";

async function call(key, path, { form, idempotencyKey, http = fetch, method = "POST" } = {}) {
  const headers = { Authorization: `Bearer ${key}` };
  if (form) headers["Content-Type"] = "application/x-www-form-urlencoded";
  // Charging twice because a reply went missing is the worst bug this file could
  // have, so every write carries a key Stripe uses to collapse retries.
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
  const res = await http(`${API}${path}`, { method, headers, ...(form ? { body: form.toString() } : {}) });
  const data = await res.json();
  if (!res.ok) {
    const err = new Error(data?.error?.message || `Stripe returned ${res.status}`);
    err.status = res.status;
    err.code = data?.error?.code;
    err.declineCode = data?.error?.decline_code;
    throw err;
  }
  return data;
}

/** The researcher's customer record, made once and kept on their profile. */
async function createPayer({ key, email, name, userId, http }) {
  // Only what we actually have. Stripe rejects an empty email outright rather than
  // treating it as absent, so sending "" because a field happened to be blank fails
  // the whole call.
  const form = new URLSearchParams({ "metadata[userId]": String(userId || "") });
  if (email) form.set("email", String(email));
  if (name) form.set("name", String(name));
  const c = await call(key, "/customers", { form, idempotencyKey: `cus:${userId}`, http });
  return { id: c.id };
}

/**
 * Start saving a card. The client secret goes to the browser, where Stripe's own
 * form collects the card and confirms it; the details never reach us.
 */
async function startCard({ key, customerId, http }) {
  const form = new URLSearchParams({
    customer: customerId,
    usage: "off_session", // it will be charged later, with nobody watching
    // Which payment methods are offered is a Dashboard setting now; naming them here
    // is refused outright. allow_redirects=never does two jobs: it drops the
    // return_url that confirming would otherwise demand — this form confirms in
    // place, with no page to come back to — and it filters out methods that send the
    // person off to a bank to approve each payment, which is the wrong shape entirely
    // for something charged later with nobody watching.
    "automatic_payment_methods[enabled]": "true",
    "automatic_payment_methods[allow_redirects]": "never",
  });
  const si = await call(key, "/setup_intents", { form, http });
  return { clientSecret: si.client_secret, id: si.id };
}

/** Which card is on file, if any. Last four digits and expiry only. */
async function cardState({ key, customerId, http }) {
  if (!customerId) return { saved: false };
  // No type filter: the Dashboard decides what can be saved, so asking only for cards
  // would report "no card" to somebody who had just successfully saved something else.
  const list = await call(key, `/payment_methods?customer=${encodeURIComponent(customerId)}&limit=1`, {
    method: "GET",
    http,
  });
  const pm = (list.data || [])[0];
  if (!pm) return { saved: false };
  const detail = pm[pm.type] || {};
  return {
    saved: true,
    paymentMethodId: pm.id,
    brand: detail.brand || pm.type || "card",
    last4: detail.last4 || "",
    expires: detail.exp_month ? `${String(detail.exp_month).padStart(2, "0")}/${String(detail.exp_year).slice(-2)}` : "",
  };
}

/** Forget the card. Used when a researcher replaces it or closes their account. */
async function forgetCard({ key, paymentMethodId, http }) {
  if (!paymentMethodId) return { detached: false };
  await call(key, `/payment_methods/${encodeURIComponent(paymentMethodId)}/detach`, { http });
  return { detached: true };
}

/**
 * Charge for one place.
 *
 * `ref` is the application, so a retry after a dropped reply settles onto the same
 * payment rather than taking the money twice. A decline comes back as a thrown
 * error carrying Stripe's own decline code, which is what the caller needs to tell
 * the researcher something more useful than "payment failed".
 */
async function chargePlace({ key, customerId, paymentMethodId, pence, ref, note, researcherId, studyId, http }) {
  const form = new URLSearchParams({
    amount: String(Math.round(pence)),
    currency: "gbp",
    customer: customerId,
    payment_method: paymentMethodId,
    off_session: "true",
    confirm: "true",
    description: note || "HumAIn Labs study place",
    "metadata[applicationId]": String(ref || ""),
    // Who and what this charge was for, so an event arriving later — a dispute, a
    // refund made in the Stripe dashboard — can be matched back to a record here.
    // A webhook carries the charge and nothing of ours, so without this there is no
    // way to tell whose card was disputed.
    "metadata[researcherId]": String(researcherId || ""),
    "metadata[studyId]": String(studyId || ""),
  });
  const pi = await call(key, "/payment_intents", { form, idempotencyKey: `charge:${ref}`, http });
  // The charge is a different object from the payment intent, and it is the charge a
  // transfer has to name as its source. Unexpanded, latest_charge is the id itself.
  return { id: pi.id, charge: chargeIdOf(pi), pence: pi.amount, status: pi.status, at: new Date().toISOString() };
}

/** The charge id on a payment intent, whichever shape the API version returns. */
function chargeIdOf(pi) {
  const latest = pi && pi.latest_charge;
  if (typeof latest === "string") return latest;
  if (latest && latest.id) return latest.id;
  const first = pi && pi.charges && pi.charges.data && pi.charges.data[0];
  return (first && first.id) || "";
}

/**
 * The charge behind a payment we already made, for ledger lines written before the
 * charge id was kept. Without it those places can only be paid once the money has
 * settled, which is the very wait this is meant to remove.
 */
async function chargeFor({ key, paymentIntentId, http }) {
  const pi = await call(key, `/payment_intents/${encodeURIComponent(paymentIntentId)}`, { method: "GET", http });
  return chargeIdOf(pi);
}

/** Give the money back, when a place is released without being used. */
async function refundPlace({ key, paymentIntentId, pence, ref, http }) {
  const form = new URLSearchParams({ payment_intent: paymentIntentId });
  if (pence != null) form.set("amount", String(Math.round(pence)));
  const r = await call(key, "/refunds", { form, idempotencyKey: `refund:${ref}`, http });
  return { id: r.id, pence: r.amount, at: new Date().toISOString() };
}

/**
 * A stand-in for local work, matching the shape of the real thing.
 *
 * It behaves like Stripe without a key or a network, so the whole flow — saving a
 * card, charging a place, a card being declined — can be walked through and tested.
 * A card number ending 0341 declines, so the unhappy path can be exercised too.
 *
 * Only ever reachable when DEV_STRIPE_STUB is set, which is never true in Azure,
 * and it says plainly in every result that nothing real happened.
 */
function stubBilling() {
  const payers = new Map();
  let n = 0;
  return {
    stub: true,
    async createPayer({ email, name }) {
      const id = `cus_stub_${++n}`;
      payers.set(id, { id, email, name, card: null });
      return { id, stub: true };
    },
    async startCard({ customerId }) {
      // Confirming in the browser is what this stands in for, so the card lands now.
      const p = payers.get(customerId);
      if (p) p.card = { paymentMethodId: `pm_stub_${customerId}`, brand: "visa", last4: "4242", expires: "12/30" };
      return { clientSecret: `seti_stub_${customerId}_secret`, id: `seti_stub_${customerId}`, stub: true };
    },
    async cardState({ customerId }) {
      const p = payers.get(customerId);
      return p && p.card ? { saved: true, ...p.card, stub: true } : { saved: false, stub: true };
    },
    async forgetCard({ customerId }) {
      const p = payers.get(customerId);
      if (p) p.card = null;
      return { detached: true, stub: true };
    },
    async chargePlace({ paymentMethodId, pence, ref }) {
      if (String(paymentMethodId || "").endsWith("0341")) {
        const e = new Error("Your card was declined.");
        e.status = 402;
        e.code = "card_declined";
        e.declineCode = "generic_decline";
        throw e;
      }
      return { id: `pi_stub_${ref}`, charge: `ch_stub_${ref}`, pence: Math.round(pence), status: "succeeded", at: new Date().toISOString(), stub: true };
    },
    async chargeFor({ paymentIntentId }) {
      return String(paymentIntentId || "").replace(/^pi_/, "ch_");
    },
    async refundPlace({ pence, ref }) {
      return { id: `re_stub_${ref}`, pence: Math.round(pence ?? 0), at: new Date().toISOString(), stub: true };
    },
  };
}

/** The real thing, with the key bound in, or the stand-in when there is no key. */
function billing({ key, http } = {}) {
  if (!key) return process.env.DEV_STRIPE_STUB === "1" ? stubBilling() : null;
  return {
    stub: false,
    createPayer: (a) => createPayer({ ...a, key, http }),
    startCard: (a) => startCard({ ...a, key, http }),
    cardState: (a) => cardState({ ...a, key, http }),
    forgetCard: (a) => forgetCard({ ...a, key, http }),
    chargePlace: (a) => chargePlace({ ...a, key, http }),
    refundPlace: (a) => refundPlace({ ...a, key, http }),
    chargeFor: (a) => chargeFor({ ...a, key, http }),
  };
}

module.exports = { billing, stubBilling, createPayer, startCard, cardState, forgetCard, chargePlace, refundPlace, chargeFor, chargeIdOf };
