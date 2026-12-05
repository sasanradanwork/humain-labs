const { chromium } = require("/opt/npm-tools/node_modules/playwright");
const BASE = "http://localhost:4281";
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1280, height: 950 } });
  const errs = [];
  p.on("pageerror", (e) => errs.push(String(e)));
  await p.goto(BASE + "/#/auth?mode=register&as=researcher", { waitUntil: "load" });
  await p.waitForTimeout(600);
  await p.fill('input[name="name"]', "Ror Tester");
  await p.fill('input[name="email"]', `ror${Date.now()}@uni.ac.uk`);
  await p.fill('input[name="password"]', "correct horse battery");
  await p.click('#auth-form button[type="submit"]');
  await p.waitForTimeout(1300);
  // the raw call first, so the status code is visible
  console.log("GET /api/ror ->", await p.evaluate(() => fetch("/api/ror?q=Coventry").then(async (r) => r.status + " " + JSON.stringify(await r.json()))));
  await p.click('button:has-text("Choose")');
  await p.waitForTimeout(300);
  await p.fill('input[name="q"]', "Coventry");
  await p.click('button:has-text("Search ROR")');
  await p.waitForTimeout(1500);
  const msg = await p.evaluate(() => document.body.innerText.match(/(Couldn't reach[^\n]*|Something went wrong[^\n]*)/)?.[0] || "(no message)");
  console.log("shown to the person:", msg);
  console.log("errors:", errs.length ? errs : "none");
  await b.close();
})();
