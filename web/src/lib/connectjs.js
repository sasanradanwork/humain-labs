/**
 * Loading Stripe's Connect script, once, only when somebody is setting up payouts.
 *
 * Why Stripe's form and not ours: a participant being paid has to be identified before
 * Stripe will send money — name, address, date of birth, bank details, their agreement
 * to Stripe's terms. Those are not questions this site may ask on its own form and
 * pass on; collecting them here would make this platform responsible for identity
 * checks it is not registered to carry out. So Stripe asks them, in a frame Stripe
 * owns, and none of it passes through this site.
 *
 * What this changes is only where the asking happens. Before this, a participant part
 * way through withdrawing £20 was sent to a Stripe address to fill the form in, which
 * reads like the money has left the building. Now the same form appears in the page.
 *
 * Loaded on demand, like the card script: somebody browsing studies never fetches it
 * and never appears in Stripe's logs.
 *
 * On the global name: Stripe documents this through its npm package, whose own loader
 * fetches the script below and then calls into a global. The name of that global is not
 * part of the documented surface, so it is looked for rather than assumed — and if it
 * is not found, this rejects and the page keeps the button that sends them to Stripe's
 * hosted form, which is what worked before any of this. A wrong guess here costs a
 * fallback, not a broken page.
 */

const SRC = "https://connect-js.stripe.com/v1.0/connect.js";

let loading = null;

/**
 * Resolves with a Connect instance, or rejects with something a person can act on.
 *
 * `fetchSecret` is called by Stripe whenever it needs a session, which is more than
 * once — sessions are single-use and short-lived — so it must ask the server each time
 * rather than hand back a remembered value.
 */
export function loadConnect({ publishableKey, fetchSecret }) {
  if (!publishableKey) return Promise.reject(new Error("No Stripe publishable key is configured for this site."));
  if (typeof fetchSecret !== "function") return Promise.reject(new Error("No way to fetch a payout session."));

  if (!loading) {
    loading = new Promise((resolve, reject) => {
      if (initializer()) return resolve();
      const el = document.createElement("script");
      el.src = SRC;
      el.async = true;
      el.onload = () => (initializer() ? resolve() : reject(new Error("Stripe's payout form loaded but didn't start.")));
      // A blocked script, an offline moment or an extension all land here. The message
      // is about what the person can do next, not about the script.
      el.onerror = () => {
        loading = null;
        reject(new Error("Couldn't reach Stripe to load the payout form."));
      };
      document.head.appendChild(el);
      return undefined;
    });
  }

  return loading.then(() => {
    const init = initializer();
    if (!init) throw new Error("Stripe's payout form isn't available.");
    return init({
      publishableKey,
      fetchClientSecret: fetchSecret,
      // Enough that it does not look like a form bolted onto someone else's site.
      // Read from the stylesheet so it follows the theme, dark mode included, rather
      // than being a second place where the brand colours are written down.
      appearance: { variables: themeVariables() },
    });
  });
}

/** Whichever entry point the loaded script exposes, bound to it, or null. */
function initializer() {
  const sc = typeof window === "undefined" ? null : window.StripeConnect;
  if (!sc) return null;
  for (const name of ["initialize", "init", "loadConnectAndInitialize"]) {
    if (typeof sc[name] === "function") return sc[name].bind(sc);
  }
  return typeof sc === "function" ? sc : null;
}

/** The site's own colours, as Stripe's appearance options name them. */
function themeVariables() {
  const css = getComputedStyle(document.documentElement);
  const pick = (name, fallback) => (css.getPropertyValue(name) || "").trim() || fallback;
  return {
    colorPrimary: pick("--purple", "#6A2FB5"),
    colorBackground: pick("--card", "#ffffff"),
    colorText: pick("--text", "#1a1a1a"),
    borderRadius: "10px",
  };
}
