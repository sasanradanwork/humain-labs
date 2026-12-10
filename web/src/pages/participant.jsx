// Participant details: set up once after registering, then used for every application.
import { useEffect, useRef, useState } from "react";
import { ChoiceField, CountryField, MultiPick } from "../components/fields.jsx";
import { EDUCATION, EMPLOYMENT, LANGUAGES, SEX } from "../lib/eligibility.js";
import { ChangePassword } from "../components/account.jsx";
import { AUTH } from "../lib/store.js";
import { plural } from "../lib/util.js";
import { gbp } from "../lib/money.js";
import { Field, Form, SubmitButton, navigate, useUI } from "../lib/ui.jsx";
import { IdCheckPanel } from "../components/idcheck.jsx";
import { loadConnect } from "../lib/connectjs.js";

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

function Payouts() {
  const { backend, toast } = useUI();
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(false);
  // The hosted form's address, kept only so there is somewhere to go if the form
  // cannot be shown here.
  const [hosted, setHosted] = useState("");
  const [inPage, setInPage] = useState(false);
  const mount = useRef(null);

  /**
   * Show Stripe's own onboarding form inside this page.
   *
   * True if it is up. False means it could not be — no key, an older deployment, a
   * blocked script — and the caller falls back to the hosted form rather than leaving
   * somebody looking at an empty box. The questions are the same either way; this only
   * decides whether answering them happens here or on a Stripe address.
   */
  const openInPage = async () => {
    if (typeof backend.payoutSession !== "function") return false;
    let first;
    try {
      first = await backend.payoutSession();
    } catch {
      return false;
    }
    if (!first || !first.embedded || !first.clientSecret || !first.publishableKey) return false;
    try {
      const connect = await loadConnect({
        publishableKey: first.publishableKey,
        // Stripe asks again when a session expires, so each call fetches a new one.
        // The first is already in hand, so it is spent before asking for another.
        fetchSecret: (() => {
          let used = false;
          return async () => {
            if (!used) {
              used = true;
              return first.clientSecret;
            }
            return (await backend.payoutSession()).clientSecret;
          };
        })(),
      });
      const form = connect.create("account-onboarding");
      // Stripe tells us when they close the form; that is the moment to re-read where
      // the account stands, so the panel shows Withdraw rather than Set up.
      if (typeof form.setOnExit === "function") form.setOnExit(() => { setInPage(false); look(); });
      setInPage(true);
      // After the state change, so the container exists to mount into.
      requestAnimationFrame(() => {
        if (mount.current) {
          mount.current.replaceChildren(form);
        }
      });
      return true;
    } catch {
      return false;
    }
  };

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
        const out = await backend.setupPayouts(location.href);
        // The account has to exist before Stripe will render a form for it, so this
        // runs first either way. Then try to ask the questions here rather than send
        // them away: `setHosted` keeps the link in hand for when that is not possible.
        if (out.url && !out.preview) setHosted(out.url);
        if (await openInPage()) return;
        if (out.url && !out.preview) return void (location.href = out.url);
        toast("Payouts set up.");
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

      {inPage && (
        <div className="pay-embed">
          <p className="hint">
            Stripe needs to know who it is paying before it can send money, so these questions are theirs and the
            answers go straight to them. Nothing here is stored by us.
          </p>
          {/* Stripe's form lives in this element, in a frame it owns. */}
          <div ref={mount} />
          <div className="pay-do">
            <button type="button" className="btn-link small" onClick={() => { setInPage(false); look(); }}>
              Finish this later
            </button>
            {hosted && (
              <a className="btn-link small" href={hosted}>
                Open it on Stripe instead
              </a>
            )}
          </div>
        </div>
      )}

      <div className="pay-state" hidden={inPage}>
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
