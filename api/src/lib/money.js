// What a study costs, and every movement of money it makes.
// The web app mirrors this file in web/src/lib/money.js, so a change here must be made there too.
//
// A study is not paid for up front. The researcher commits to a number of places and
// a reward, and each place is charged as it is taken — because a study that recruits
// twelve of its hundred has not used the other eighty-eight, and holding a
// researcher's money against places nobody took is how you lose the researcher.
//
// What a participant is promised stays fixed all the same. The moment somebody passes
// eligibility and starts the experiment, the money for their reward is taken and held,
// and from then on it is theirs: the researcher cannot reject them and cannot take it
// back. That rule lives in the stages, and this file makes the money follow it.
//
// Nothing here moves money on its own. It works out what is owed and records what
// happened; the payment service is handed those answers.

// HumAIn Labs keeps this share on top of what participants are paid.
const PLATFORM_FEE_RATE = 0.2;
// The same number, as it is written for people.
const FEE_PERCENT = `${Math.round(PLATFORM_FEE_RATE * 100)}%`;

// Money is worked out in pence, so adding rewards never drifts the way decimals do.
const pence = (n) => Math.round(Number(n || 0) * 100);
const pounds = (p) => Math.round(p) / 100;
const gbp = (n) => "£" + Number(n || 0).toFixed(2);

/**
 * What a study would cost if every place were taken.
 *
 * The fee goes on top of the rewards rather than coming out of them. A researcher who
 * wants a hundred people at £8 is told it comes to £960, not that their £1,000 only
 * reaches eighty of them — same arithmetic, but one of them is the question they
 * actually asked.
 */
function feeBreakdown(participantsWanted, rewardEach) {
  const places = Math.max(0, Math.floor(Number(participantsWanted) || 0));
  const each = pence(rewardEach);
  const rewards = each * places;
  const fee = Math.round(rewards * PLATFORM_FEE_RATE);
  return {
    places,
    rewardEach: pounds(each),
    rewards: pounds(rewards),
    fee: pounds(fee),
    total: pounds(rewards + fee),
    // What one place costs, which is what is charged when one is taken.
    perPlace: pounds(each + Math.round(each * PLATFORM_FEE_RATE)),
  };
}

/* ================= the ledger =================
 * Money is kept as the things that happened to it, not as a number that gets
 * overwritten. Every entry says what moved, for whom, and why.
 *
 * This is the part that is easy to skip and expensive to add later. A single "paid"
 * flag on an application cannot answer why somebody was paid £8, what happened to the
 * money for a place that was given up, or whether our books agree with the payment
 * service's. A list of what happened answers all three, and the flag can always be
 * worked out from it.
 */

// held:     a place was taken — the reward and its fee are charged and set aside
// released: the participant finished and the reward is theirs
// returned: the place was given up before the experiment, so nothing is owed
// paid:     the money has actually left for the participant's account
const ENTRY_KINDS = ["held", "released", "returned", "paid"];

/** One entry. Amounts are in pence, because that is what they are added in. */
function entry({ kind, studyId, applicationId, reward, fee = 0, at, note = "", paymentId = "", chargeId = "", tries = 0 }) {
  if (!ENTRY_KINDS.includes(kind)) throw new Error(`Unknown ledger entry: ${kind}`);
  return {
    kind,
    studyId: String(studyId || ""),
    applicationId: String(applicationId || ""),
    reward: Math.round(Number(reward) || 0),
    fee: Math.round(Number(fee) || 0),
    at: at || new Date().toISOString(),
    note: String(note || ""),
    // What this line was charged against or paid by at Stripe, so a figure in the
    // books can be traced to the money that actually moved.
    paymentId: String(paymentId || ""),
    // The charge behind that payment, which is a different id from the payment itself.
    //
    // A transfer tied to its charge succeeds even while the charge is still settling;
    // an untied one draws on the available balance and fails, and Stripe does not retry
    // it. Card money sits pending for about two days, so without this a participant who
    // finishes on Monday cannot be paid until Wednesday — in production as much as in
    // testing. Keeping the id here is what lets the payout name its source later.
    chargeId: String(chargeId || ""),
    // How many times sending this reward has definitely failed.
    //
    // Stripe stores the response to an idempotency key for a day and replays it, errors
    // included. So a withdrawal that failed once because the balance was short replayed
    // that same failure on every later attempt, even after the balance was topped up —
    // the request was never really made again. Counting definite failures gives the
    // next attempt a key of its own. Only definite ones: a reply that never arrived
    // might mean the money moved, and that retry has to collapse onto the original.
    tries: Math.max(0, Math.trunc(Number(tries) || 0)),
  };
}

/**
 * Where a study's money stands, worked out from what happened to it.
 *
 * committed is what is currently set aside for places that have been taken and not
 * given up; released is what participants have earned and cannot lose; paid is what
 * has actually reached them. The three are different on purpose — money can be earned
 * on a Friday and leave on a Monday, and a study's books have to show both.
 */
function studyMoney(entries, { participantsWanted, rewardEach } = {}) {
  const plan = feeBreakdown(participantsWanted, rewardEach);
  const sum = { held: 0, released: 0, returned: 0, paid: 0, feeHeld: 0, feeReturned: 0 };
  const places = new Set();
  for (const e of entries || []) {
    if (e.kind === "held") {
      sum.held += e.reward;
      sum.feeHeld += e.fee;
      places.add(e.applicationId);
    } else if (e.kind === "returned") {
      sum.returned += e.reward;
      sum.feeReturned += e.fee;
      places.delete(e.applicationId);
    } else if (e.kind === "released") sum.released += e.reward;
    else if (e.kind === "paid") sum.paid += e.reward;
  }
  const committed = sum.held - sum.returned;
  const fee = sum.feeHeld - sum.feeReturned;
  return {
    plan,
    taken: places.size,
    placesLeft: Math.max(0, plan.places - places.size),
    committed: pounds(committed),
    fee: pounds(fee),
    spent: pounds(committed + fee),
    released: pounds(sum.released),
    owing: pounds(sum.released - sum.paid),
    paid: pounds(sum.paid),
    // What this study would still cost if every remaining place were taken.
    remaining: pounds(Math.max(0, pence(plan.total) - committed - fee)),
  };
}

/**
 * Whether a study can still take somebody on, which is a money question as much as a
 * recruitment one: a place that would not be paid for is not a place.
 */
function hasPlace(entries, study) {
  return studyMoney(entries, study).placesLeft > 0;
}

module.exports = {
  PLATFORM_FEE_RATE, FEE_PERCENT, ENTRY_KINDS,
  feeBreakdown, entry, studyMoney, hasPlace,
  pence, pounds, gbp,
};
