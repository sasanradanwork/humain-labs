// Participant details: set up once after registering, then used for every application.
import { useEffect, useState } from "react";
import { ChoiceField, CountryField, MultiPick } from "../components/fields.jsx";
import { EDUCATION, EMPLOYMENT, LANGUAGES, SEX } from "../lib/eligibility.js";
import { ChangePassword } from "../components/account.jsx";
import { AUTH } from "../lib/store.js";
import { plural } from "../lib/util.js";
import { gbp } from "../lib/money.js";
import { Field, Form, SubmitButton, navigate, useUI } from "../lib/ui.jsx";
import { IdCheckPanel } from "../components/idcheck.jsx";
import { loadStripe } from "../lib/stripejs.js";

// Applying is locked until the email on the details has been confirmed with a code.
const emailConfirmed = (p) => !!p && p.emailVerified?.email === p.email;

// A participant's own record. Researchers write a comment with each rating, but that stays with them.
function ParticipantStats({ stats }) {
  const r = stats.rating || { count: 0, average: null };
  return (
    <section className="pstats" aria-label="Your record">
      <div className="pstat">
        <b>{stats.applied}</b>
        <span className="small soft">{stats.applied === 1 ? "Study applied to" : "Studies applied to"}</span>
      </div>
      <div className="pstat">
        <b>{stats.active}</b>
        <span className="small soft">In progress</span>
      </div>
      <div className="pstat">
        <b>{stats.completed}</b>
        <span className="small soft">Completed</span>
      </div>
      <div className="pstat">
        <b>{r.average != null ? <>&#9733; {r.average.toFixed(1)}</> : <span className="soft">&ndash;</span>}</b>
        <span className="small soft">
          {r.count ? `Rating from ${plural(r.count, "study", "studies")}` : "No ratings yet"}
        </span>
      </div>
    </section>
  );
}

export function ParticipantProfile({ onDelete }) {
  const { backend, toast } = useUI();
  const [sent, setSent] = useState(null);
  const p = AUTH.participant;
  if (!AUTH.user)
    return (
      <div className="wrap">
        <div className="intro">
          <div>
            <h1>Your details</h1>
          </div>
        </div>
        <div className="empty">
          <div>Sign in to set up your details.</div>
          <a className="btn btn-blue" href="#/auth?mode=signin&as=participant">
            Sign in
          </a>
        </div>
      </div>
    );
  if (AUTH.researcher)
    return (
      <div className="wrap">
        <div className="intro">
          <div>
            <h1>Your details</h1>
            <p className="soft">Researcher accounts don't apply to studies, so there are no participant details to set up.</p>
          </div>
        </div>
        <a className="btn" href="#/profile">
          Go to your researcher area
        </a>
      </div>
    );
  const fromAccount = AUTH.user.name && !/@/.test(AUTH.user.name) ? AUTH.user.name : "";
  const confirmed = emailConfirmed(p);
  const after = () => {
    const next = sessionStorage.getItem("after-profile");
    sessionStorage.removeItem("after-profile");
    navigate(next || "#/studies");
  };
  const stats = AUTH.stats;
  return (
    <div className="wrap">
      <div className="editor">
        <h1 style={{ marginTop: 14 }}>{p ? "Your details" : "Set up your details"}</h1>
        {p && stats && <ParticipantStats stats={stats} />}
        <p className="soft lead">
          Set these up once. Every study you apply to uses them, so you won't need to type them in again. Only the researcher running a study you apply
          to sees them.
        </p>
        <Form
          onSubmit={async (d) => {
            const sameEmail = !!p && p.email.toLowerCase() === d.email.trim().toLowerCase();
            await backend.saveParticipant({
              name: d.name, email: d.email, age: Number(d.age), country: d.country,
              // What studies screen on. Sent as given: a blank answer is a real
              // answer, and clearing one has to clear it on the record too.
              languages: d.languages ?? [], employment: d.employment ?? "",
              education: d.education ?? "", sex: d.sex ?? "",
            });
            if (sameEmail && confirmed) {
              toast("Details saved.");
              after();
              return;
            }
            toast(
              !p
                ? "Details saved. Confirm your email below to unlock studies."
                : sameEmail
                  ? "Details saved."
                  : "Details saved. Your email has changed, so confirm the new address below."
            );
          }}
        >
          <div className="fsec">
            <div className="stack">
              <Field label="Full name" required>
                <input name="name" required maxLength="120" defaultValue={p?.name || fromAccount} autoComplete="name" autoFocus />
              </Field>
              <div className="row2">
                <Field label="Email" required>
                  <input name="email" type="email" required defaultValue={p?.email || AUTH.user.email || ""} autoComplete="email" />
                </Field>
                <Field label="Age" required hint={<div className="counter" style={{ textAlign: "left" }}>You need to be 16 or over.</div>}>
                  <input name="age" type="number" min="16" max="120" required defaultValue={p?.age || ""} />
                </Field>
              </div>
              <CountryField required defaultValue={p?.country} />
            </div>
          </div>

          {/* What studies screen on. All optional — but a study that screens on
              something you have left blank can't tell whether you qualify, so it has
              to leave you out. Saying so here is kinder than refusing you later. */}
          <div className="fsec">
            <h2>What studies can match you on</h2>
            <p className="hint">
              All optional. Studies often look for particular people — a language, an age range, a
              kind of work. Anything you leave blank means we can't tell whether a study that asks
              for it is a fit, so you won't be offered it.
            </p>
            <div className="stack">
              <MultiPick
                label="Languages you're fluent in"
                name="languages"
                options={LANGUAGES}
                search
                placeholder="Type to search, e.g. English"
                defaultValue={p?.languages || []}
              />
              <div className="row2">
                <Field label="Employment">
                  <select name="employment" defaultValue={p?.employment || ""}>
                    <option value="">Rather not say</option>
                    {EMPLOYMENT.map((o) => (
                      <option key={o}>{o}</option>
                    ))}
                  </select>
                </Field>
                <Field label="Highest qualification">
                  <select name="education" defaultValue={p?.education || ""}>
                    <option value="">Rather not say</option>
                    {EDUCATION.map((o) => (
                      <option key={o}>{o}</option>
                    ))}
                  </select>
                </Field>
              </div>
              <Field
                label="Sex"
                hint={
                  <div className="counter" style={{ textAlign: "left" }}>
                    Some studies need a balanced sample, which is the only thing this is used for. It
                    is never shown in the directory, and you can change or clear it whenever you like.
                  </div>
                }
              >
                <select name="sex" defaultValue={p?.sex || ""}>
                  <option value="">Rather not say</option>
                  {SEX.filter((o) => o !== "Prefer not to say").map((o) => (
                    <option key={o}>{o}</option>
                  ))}
                </select>
              </Field>
            </div>
          </div>
          <div className="actions">
            <SubmitButton className="btn btn-solid">{p ? "Save changes" : "Save my details"}</SubmitButton>
            <a className="btn" href="#/studies">
              Not now
            </a>
          </div>
        </Form>

        {p && !confirmed && (
          <div className="fsec" id="confirm-email" style={{ marginTop: 22 }}>
            <h2>Confirm your email</h2>
            <p className="hint">
              Confirm <strong>{p.email}</strong> to unlock studies. We'll send a 6-digit code to that address.
            </p>
            {!sent ? (
              <Form onSubmit={async () => setSent(await backend.sendParticipantCode())}>
                <SubmitButton className="btn btn-solid">Send me a code</SubmitButton>
              </Form>
            ) : (
              <Form
                onSubmit={async (c) => {
                  await backend.confirmParticipantCode(c.code);
                  setSent(null);
                  toast("Email confirmed. You can now apply to studies.");
                  if (sessionStorage.getItem("after-profile")) after();
                }}
              >
                {sent.devCode && (
                  <div className="demo-hint" style={{ marginTop: 0 }}>
                    Preview mode: no email is sent here, so your code is <strong>{sent.devCode}</strong>.
                  </div>
                )}
                <div className="stack" style={{ marginTop: 12 }}>
                  <Field label="6-digit code" required>
                    <input
                      name="code"
                      required
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      pattern="\d{6}"
                      maxLength="6"
                      placeholder="123456"
                      style={{ letterSpacing: ".3em", fontSize: "1.1rem" }}
                      autoFocus
                    />
                  </Field>
                </div>
                <div className="actions" style={{ marginTop: 14 }}>
                  <SubmitButton className="btn btn-solid">Confirm email</SubmitButton>
                  <button type="button" className="btn" onClick={async () => setSent(await backend.sendParticipantCode())}>
                    Send a new code
                  </button>
                </div>
              </Form>
            )}
          </div>
        )}

        {p && confirmed && (
          <p className="small soft" style={{ marginTop: 18 }}>
            ✓ Your email {p.email} is confirmed. You can apply to studies.
          </p>
        )}

        {p && <IdCheckPanel returnTo="#/participant" />}

        <ChangePassword />

        {p && <Payouts />}
        {p && <ParticipantExport />}

        {p && (
          <div className="fsec" style={{ marginTop: 26 }}>
            <h2>Delete your profile</h2>
            <p className="hint">
              This removes everything we hold for you — your details, every application you've made, and your votes on what gets built next — and signs
              you out. You can register again at any time, but you'll start from scratch and confirm your email again.
            </p>
            <button type="button" className="btn btn-danger" onClick={onDelete}>
              Delete my profile
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Where a participant sets up being paid, and sees what is waiting for them.
 *
 * Earning and being paid are two different things here, deliberately. A reward is
 * yours the moment the study is marked complete, whether or not we have your bank
 * details yet — so this never says "you have not been paid", it says how much is
 * waiting and what is needed to release it.
 *
 * Bank details and identity go to Stripe, not to us. There is nothing to type here.
 */
/** The same right to a copy, for people taking part. */
function ParticipantExport() {
  const { backend, toast } = useUI();
  const [busy, setBusy] = useState(false);
  const download = async () => {
    setBusy(true);
    try {
      const data = await backend.exportMyData();
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `humain-labs-my-data-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      toast("Your data has been downloaded.");
    } catch (e) {
      toast(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="acct-panel">
      <h2>Your data</h2>
      <p className="small soft">A copy of everything we hold about you — your details and the studies you've applied to — as a JSON file.</p>
      <button type="button" className="btn" disabled={busy} onClick={download}>
        {busy ? "Preparing…" : "Download my data"}
      </button>
    </div>
  );
}

/**
 * What Stripe needs to know before it can pay somebody, asked on this page.
 *
 * Every field here is one Stripe's own requirements list named for the account, and
 * nothing more: an address, a date of birth, a bank account, and agreement to its
 * recipient terms. Fewer questions is not an option — this is the floor for sending a
 * person money — but asking them here rather than on somebody else's site is.
 *
 * The bank fields are the sensitive ones and they never reach this site: on submit the
 * browser sends them to Stripe and keeps only the token it gets back.
 */
function PayoutForm({ onSave, onDone, country, name }) {
  const { toast } = useUI();
  const [busy, setBusy] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [err, setErr] = useState("");

  const submit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const fields = Object.fromEntries([...f.entries()].map(([k, v]) => [k, String(v).trim()]));
    if (!agreed) return void setErr("Tick the box to accept Stripe's terms for being paid.");
    setErr("");
    setBusy(true);
    try {
      const out = await onSave({ ...fields, agreed: true, country, holder: fields.holder || name });
      if (out && out.ready) {
        toast("Payout details saved. You can withdraw whenever you like.");
      } else {
        // Stripe sometimes wants one more thing, and saying so beats a page that looks
        // finished and then refuses to pay.
        toast("Details saved. Stripe is still checking them — try withdrawing shortly.");
      }
      onDone();
    } catch (e2) {
      setErr(e2.message || "Those details weren't accepted.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="pay-embed" onSubmit={submit}>
      <p className="hint">
        Stripe pays you, so it has to know who it is paying. Your bank details go straight to Stripe and are never
        stored here.
      </p>

      <div className="pay-row">
        <Field label="Name on the account">
          <input name="holder" defaultValue={name || ""} autoComplete="name" required maxLength={120} />
        </Field>
        <Field label="Sort code">
          <input name="sortCode" inputMode="numeric" placeholder="00-00-00" required maxLength={8} />
        </Field>
        <Field label="Account number">
          <input name="accountNumber" inputMode="numeric" placeholder="12345678" required maxLength={10} />
        </Field>
      </div>

      <div className="pay-row">
        <Field label="Address">
          <input name="line1" autoComplete="address-line1" required maxLength={200} />
        </Field>
        <Field label="Address line 2 (optional)">
          <input name="line2" autoComplete="address-line2" maxLength={200} />
        </Field>
        <Field label="Town or city">
          <input name="city" autoComplete="address-level2" required maxLength={120} />
        </Field>
        <Field label="Postcode">
          <input name="postcode" autoComplete="postal-code" required maxLength={20} />
        </Field>
      </div>

      <div className="pay-row pay-short">
        <Field label="Day of birth">
          <input name="day" inputMode="numeric" placeholder="4" required maxLength={2} />
        </Field>
        <Field label="Month of birth">
          <input name="month" inputMode="numeric" placeholder="7" required maxLength={2} />
        </Field>
        <Field label="Year of birth">
          <input name="year" inputMode="numeric" placeholder="1996" required maxLength={4} />
        </Field>
      </div>

      <label className="pay-agree">
        <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
        <span>
          I agree to the{" "}
          <a href="https://stripe.com/legal/connect-account" target="_blank" rel="noreferrer noopener">
            Stripe recipient agreement
          </a>
          .
        </span>
      </label>

      {err && <p className="err">{err}</p>}

      <div className="pay-do">
        <button type="submit" className="btn btn-solid" disabled={busy}>
          {busy ? "Saving…" : "Save payout details"}
        </button>
        <button type="button" className="btn-link small" disabled={busy} onClick={onDone}>
          Finish this later
        </button>
      </div>
    </form>
  );
}

function Payouts() {
  const { backend, toast } = useUI();
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(false);
  // Whether the details form is open on the page.
  const [form, setForm] = useState(false);

  // Where payouts stand, read from the server. Without this the component has no state
  // and renders nothing at all — which is not a visible error but a missing section,
  // so it is worth a test of its own rather than trusting the next edit near it.
  const look = async () => {
    try {
      setState(await backend.payouts());
    } catch {
      setState({ unavailable: true });
    }
  };
  useEffect(() => {
    look();
  }, []);

  /**
   * Hand the details to Stripe.
   *
   * The sort code and account number go from this browser straight to Stripe, which
   * returns a token; the page sends the token. So the form can live here without this
   * site ever holding anybody's bank details — the same arrangement as the researcher's
   * card, and the reason Stripe allows it at all.
   */
  const save = async (fields) => {
    const key = state.publishableKey || "";
    if (!key) throw new Error("Card payments aren't switched on for this site yet.");
    const stripe = await loadStripe(key);
    const token = await stripe.createToken("bank_account", {
      country: fields.country || "GB",
      currency: "gbp",
      account_holder_name: fields.holder,
      account_holder_type: "individual",
      // Stripe calls a sort code a routing number: one field, named per country.
      routing_number: fields.sortCode,
      account_number: fields.accountNumber,
    });
    if (token.error) throw new Error(token.error.message || "Those bank details weren't accepted.");
    return backend.savePayoutDetails({
      line1: fields.line1,
      line2: fields.line2,
      city: fields.city,
      postcode: fields.postcode,
      day: Number(fields.day),
      month: Number(fields.month),
      year: Number(fields.year),
      agreed: fields.agreed === true,
      bankToken: token.token.id,
    });
  };

  if (!state) return null;
  if (state.unavailable)
    return (
      <div className="fsec" style={{ marginTop: 26 }}>
        <h2>Getting paid</h2>
        <p className="hint">We can't reach payouts at the moment. Nothing you've earned is affected — try again shortly.</p>
      </div>
    );

  const go = async (what) => {
    setBusy(true);
    try {
      if (what === "sweep") {
        const out = await backend.sweepPayouts();
        // No "nothing to send" branch here any more. It used to fire whenever the
        // server returned zero, which it did for several quite different reasons —
        // details not finished, no account, Stripe unreachable — and it reported all
        // of them as an empty balance while the page showed money waiting. The server
        // now refuses with the actual reason, and the catch below shows it.
        toast(`Withdrew ${gbp(out.paid)} — on its way to your account.`);
      } else if (what === "reset") {
        // Only the link to Stripe is forgotten. Anything earned lives in the ledger
        // and is still there to withdraw once the new account works.
        await backend.resetPayouts();
        toast("Payout setup cleared. Anything you've earned is still yours — set up again to withdraw it.");
      } else {
        // The account has to exist before details can be attached to it, so this runs
        // first and then the form opens here. Nobody is sent to Stripe: the account is
        // created with no Stripe dashboard, which is what lets this site ask the
        // questions and submit the answers itself.
        await backend.setupPayouts(location.href);
        setForm(true);
      }
      await look();
    } catch (err) {
      toast(err.message || "That didn't work.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fsec" style={{ marginTop: 26 }}>
      <h2>Getting paid</h2>
      <p className="hint">
        Your bank details go to Stripe, who handle the payment, and never to us. A reward is yours as soon as the
        researcher marks your part complete. It stays here until you withdraw it, so you can let a few studies add up
        rather than taking each one separately.
      </p>

      {form && <PayoutForm onSave={save} onDone={() => { setForm(false); look(); }} country={state.country} name={state.name} />}

      <div className="pay-state" hidden={form}>
        <div className="pay-owed">
          <span className="pay-owed-n">{gbp(state.owed)}</span>
          <span className="pay-owed-l">{state.owed > 0 ? "yours to withdraw" : "nothing waiting"}</span>
        </div>
        <p className="pay-says">
          {!state.hasAccount
            ? "You haven't set up payouts yet. It takes a couple of minutes and only has to be done once."
            : state.ready
              ? "Your details are set up. Money builds up here as studies finish — withdraw it whenever you like."
              : "Stripe still needs something from you before money can be sent."}
        </p>
        <div className="pay-do">
          {!state.ready && (
            <button type="button" className="btn btn-solid" disabled={busy} onClick={() => go("setup")}>
              {state.hasAccount ? "Finish setting up payouts" : "Set up payouts"}
            </button>
          )}
          {state.ready && state.owed > 0 && (
            <button type="button" className="btn btn-solid" disabled={busy} onClick={() => go("sweep")}>
              Withdraw {gbp(state.owed)}
            </button>
          )}
          {state.ready && state.owed <= 0 && <span className="small soft">Nothing waiting.</span>}
          {state.hasAccount && (
            <button type="button" className="btn-link small" disabled={busy} onClick={() => go("reset")}>
              Start payout setup again
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
