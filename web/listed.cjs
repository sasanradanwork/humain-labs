const { chromium } = require("/opt/npm-tools/node_modules/playwright");
const BASE = "http://localhost:4281";
const stamp = Date.now();
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1280, height: 1000 } });
  const errs = [];
  p.on("pageerror", (e) => errs.push(String(e)));
  await p.goto(BASE + "/#/auth?mode=register&as=researcher", { waitUntil: "load" });
  await p.waitForTimeout(600);
  await p.fill('input[name="name"]', "New Researcher");
  await p.fill('input[name="email"]', `new${stamp}@uni.ac.uk`);
  await p.fill('input[name="password"]', "correct horse battery");
  await p.click('#auth-form button[type="submit"]');
  await p.waitForTimeout(1400);
  // publish a public profile, unverified
  await p.click('button:has-text("Choose")');
  await p.waitForTimeout(300);
  await p.fill('input[name="q"]', "Coventry");
  await p.click('button:has-text("Search ROR")');
  await p.waitForTimeout(700);
  await p.click(".ror-hit");
  await p.fill('input[name="handle"]', "new-" + stamp);
  await p.selectOption('select[name="position"]', { index: 1 });
  await p.selectOption('select[name="country"]', "United Kingdom");
  await p.selectOption('select[name="field"]', { index: 1 });
  await p.fill('textarea[name="bio"]', "A brand new researcher.");
  const vis = await p.$('select[name="visibility"], input[name="visibility"]');
  if (vis) await p.selectOption('select[name="visibility"]', "public").catch(() => {});
  await p.click('button:has-text("Publish profile")');
  await p.waitForTimeout(1600);
  console.log("after publish:", await p.evaluate(() => location.hash));
  const notice = await p.$eval(".notlisted", (e) => e.innerText.replace(/\n+/g, " | ")).catch(() => "(no notice)");
  console.log("notice on own page:", notice);
  await p.screenshot({ path: "n1-notlisted.png" });

  // the directory, as this researcher sees it
  await p.goto(BASE + "/#/researchers", { waitUntil: "load" });
  await p.waitForTimeout(1000);
  console.log("directory note:", await p.$eval(".intro .small.soft", (e) => e.innerText.replace(/\n+/g, " ")).catch(() => "(none)"));

  // and as a signed-out visitor sees it
  const v = await b.newPage({ viewport: { width: 1280, height: 950 } });
  await v.goto(BASE + "/#/researchers", { waitUntil: "load" });
  await v.waitForTimeout(1200);
  const body = await v.evaluate(() => document.body.innerText);
  console.log("visitor sees the new researcher:", body.includes("New Researcher"));
  console.log("errors:", errs.length ? errs : "none");
  await b.close();
})();
