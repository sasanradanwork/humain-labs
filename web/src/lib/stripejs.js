/**
 * Loading Stripe's own script, once, only when a card is actually being added.
 *
 * Card details must never touch this site — not the page, not the network, not a log.
 * Stripe's script puts the fields in an iframe it owns and sends the card straight to
 * them, so what comes back here is a token and nothing else. That is the whole reason
 * for pulling in a third-party script at all, which is otherwise something this site
 * deliberately avoids: the fonts and the map were brought in-house precisely so that
 * nothing leaves the page uninvited.
 *
 * So it loads on demand rather than on every visit. Someone browsing studies never
 * fetches it, and never appears in Stripe's logs; only a researcher who has clicked
 * "Add a card" does.
 */

let loading = null;

export function loadStripe(publishableKey) {
  if (!publishableKey) return Promise.reject(new Error("No Stripe publishable key is configured for this site."));
  if (window.Stripe) return Promise.resolve(window.Stripe(publishableKey));
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      const el = document.createElement("script");
      el.src = "https://js.stripe.com/v3/";
      el.async = true;
      el.onload = () => (window.Stripe ? resolve() : reject(new Error("Stripe's script loaded but didn't start.")));
      // A blocked script, an offline moment or a content blocker all land here. The
      // message has to be about what the person can do, not about the script.
      el.onerror = () => {
        loading = null;
        reject(new Error("Couldn't reach Stripe to load the card form. Check your connection, or any extension that blocks scripts, and try again."));
      };
      document.head.appendChild(el);
    });
  }
  return loading.then(() => window.Stripe(publishableKey));
}
