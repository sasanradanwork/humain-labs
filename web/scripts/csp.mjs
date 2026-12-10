/**
 * Write the Content-Security-Policy after the build, with the hashes the build produced.
 *
 * The bundle is inlined into one file, so its script and style blocks have no URL to
 * allow — they can only be named by their hash. Those hashes change with every build,
 * which is exactly why this is a build step and not a line in a config file somebody
 * has to remember to update: a stale hash is a blank page, and the way to never ship
 * one is to never write one by hand.
 *
 * The alternative is 'unsafe-inline', which allows any injected script and so gives up
 * most of what a policy is for. Hashing costs this file and nothing else.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const DIST = new URL("../dist/", import.meta.url);
const html = readFileSync(new URL("index.html", DIST), "utf8");

const hashesOf = (tag) =>
  [...html.matchAll(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, "g"))]
    .map((m) => m[1])
    .filter((body) => body.length)
    .map((body) => `'sha256-${createHash("sha256").update(body, "utf8").digest("base64")}'`);

const scripts = [...new Set(hashesOf("script"))];
const styles = [...new Set(hashesOf("style"))];

const policy = [
  "default-src 'self'",
  // 'self' covers the two vendored map files; the hashes cover what is inlined.
  // js.stripe.com is the one script fetched from anywhere else, and only when a
  // researcher is adding a card: it puts the card fields in a frame Stripe owns so
  // the number never reaches this site.
  `script-src 'self' https://js.stripe.com ${scripts.join(" ")}`,
  `style-src 'self' ${styles.join(" ")}`,
  "font-src 'self'",
  // data: is how the favicon and generated images are carried; blob: is for downloads.
  "img-src 'self' data: blob:",
  // The card is sent straight from that frame to Stripe.
  "connect-src 'self' https://api.stripe.com",
  // Stripe collects card details in its own frame, and nothing else may frame us.
  "frame-src https://js.stripe.com https://hooks.stripe.com",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "object-src 'none'",
  "upgrade-insecure-requests",
].join("; ");

const configPath = new URL("staticwebapp.config.json", DIST);
const config = JSON.parse(readFileSync(configPath, "utf8"));
config.globalHeaders = {
  ...config.globalHeaders,
  "Content-Security-Policy": policy,
  // Two years, so the browser refuses plain HTTP for this host from now on.
  "Strict-Transport-Security": "max-age=63072000; includeSubDomains",
  // Nothing here uses a camera, a microphone or a location.
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), interest-cohort=()",
};
writeFileSync(configPath, JSON.stringify(config, null, 2) + "\n");

console.log(`csp: ${scripts.length} script hash(es), ${styles.length} style hash(es)`);
