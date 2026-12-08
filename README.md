# HumAIn Labs

A platform where people find and apply to research studies, and researchers set up profiles, build research groups and recruit participants.

## How it's built

The front end is a React 18 app built with Vite. The build produces one self-contained `index.html` in `web/dist`, so deployment is still a single static file with no server-side rendering.

| Part | Azure service | In this repo |
|---|---|---|
| Website | Azure Static Web Apps | `web/` — a React 18 app built with Vite |
| API | Managed Azure Functions (Node.js 20, v4 model) | `api/src` |
| Data | Azure Cosmos DB for NoSQL, serverless | created by `infra/main.bicep` |
| Sign-in | Static Web Apps built-in auth (Microsoft and GitHub) | `web/public/staticwebapp.config.json` |
| Verification emails | Azure Communication Services Email | created by `infra/main.bicep` |

Cosmos DB has one database, `humain`, with four containers:

- `researchers`, partitioned on `/id`: public profiles, each linked to a signed-in user.
- `groups`, partitioned on `/id`: group pages. Members are references to registered researchers.
- `studies`, partitioned on `/id`: open calls for participants.
- `applications`, partitioned on `/studyId`: participant applications. These are never sent to the browser except to the researcher who owns the study.

## Participants and researchers

The two groups use separate accounts and see different parts of the site.

- **Participants and signed-out visitors** see the homepage, open studies, Global reach and their own applications. The API only gives them studies and country counts (`/api/public`), with each study's researcher name, institution and verification status.
- **Researchers** are accounts with a researcher profile. They also see the researcher directory, research groups and the researcher area. That data comes from `/api/network`, which refuses anyone without a researcher profile.
- Researcher accounts can't apply to studies. Someone who is both uses two accounts.

## About page

`web/src/pages/public.jsx` has `FOUNDERS`, `PARTNERS` and `CONTACT_EMAIL` just above the `About` component, which fill the About page. Edit those to change who appears, where the partner enquiry email goes, and to add a founder's LinkedIn URL. Founder photos live in `web/src/data/` and are inlined at build time, so the built page is a single self-contained file. The partner entries are placeholders at the moment. The About page is in the menu for signed-out visitors; the link still works for anyone who has it.

## Sign in and register

The **Sign in** and **Register** buttons open one page. There you switch between *Participant* and *Researcher*, and between *Sign in* and *Register*. The side panel explains the three steps for whichever side you pick.

You register with an email address and a password, or with an existing Microsoft or GitHub account if you have one. The choice only decides where people land afterwards: researchers who register go straight to profile setup.

`staticwebapp.config.json` lets `/api/*` through anonymously. That is deliberate and load-bearing: the host's `authenticated` role means a Microsoft or GitHub session, which it cannot see for a password session, so gating on it would refuse every call those accounts make — starting with the request to register. Authorisation lives in the API instead, where both kinds of session are understood: `needUser`, `needResearcher`, `needParticipant` and `ownApplication` guard the handlers, and a test walks the route list to prove that no endpoint reaches the database without one of them.

Passwords are stored as scrypt hashes with a per-account salt (`api/src/lib/accounts.js`), and a session is a signed, HttpOnly, SameSite=Lax cookie rather than a token the page can read. The signing key is `AUTH_SECRET`, which the Bicep template sets from the deployment; `api/local.settings.example.json` shows where to put your own. If it is missing, the API derives one from `COSMOS_KEY` through HMAC with a fixed label rather than refusing to sign anyone in — a deployment that predates the setting still works, and the failure of an operator to add a setting does not land on the person trying to register. The derived key is stable across restarts and instances, is one-way, so a cookie gives nothing away about the database, and changes if the database key is rotated, which signs everyone out. Set `AUTH_SECRET` explicitly to pin it independently of that. With neither available the API answers 503 and the provider buttons still work. Registering does not by itself confirm the address — that is what the institution-email check for researchers and the email confirmation for participants are for.

Five wrong passwords in a row stop an account answering for a minute, then five, fifteen and an hour for each further run; a correct password clears the history and a reset clears the wait. An address with no account is never locked, because being locked out would say it exists.

The API creates its own Cosmos database and containers on first use (`createIfNotExists`, once per container per process), so a deployment whose template ran before a container was added still works — a read against a missing container comes back as "no such document", which would be a confusing way to find out.

A forgotten password is reset with a six-digit code sent to the registered address: thirty minutes to use it, five guesses, and spent the moment it works. Asking for one gives the same answer whether or not the address has an account, so the form cannot be used to find out who has registered. Both resetting and changing a password raise a session generation held on the account, which every session token carries; `sessionIsLive` compares the two on each call, so a cookie issued before the change stops working. Both are provisioned by the Bicep template, which creates an Azure Communication Services resource with an Azure-managed sender domain (`DoNotReply@<random>.azurecomm.net`), so a fresh deployment can send without any manual step. `GET /api/health` reports `features: { passwords, email, codesShown }` — booleans only, never the settings themselves — and the status page checks email as its own line, so a deployment that cannot send says so rather than letting people discover it by filling a form in. The reset page asks the same question before it takes an address, and where codes cannot be sent it says so and points to the contact page instead of returning a bare error. Under `DEV_SHOW_CODES=1` the local preview hands the code straight back so the flow can be tested end to end.

A session lasts thirty days, and one that is in use renews itself once it is within a week of the end, so a long stretch of work does not stop part-way through. The cookie is the only place the session lives, so a browser carrying one that the server will not honour — run out, forged, or signed with a key that has since changed — has it cleared on the next call (`deadSession` in `api/src/lib/auth.js`) rather than sending it back up for the rest of the month. Signing out of a password account reloads the page rather than resetting it in place, which is the only way to be sure nothing of the account just left is still mounted; the provider sign-out has always been a full page load, and the two now match.

Deleting a profile closes the login behind it (`forgetAccount` in `api/src/lib/handlers.js`), which is what makes the warning's promise that you can register again with the same address true — the profile going while the account record kept the address claimed was a dead end nobody could get out of, not even by deleting again. An account that still has the other kind of profile on it is left alone, because the person has not finished with it. `DELETE /api/account` closes an account outright, for the sign-in left with nothing on it: it runs the profile deletions first, so the care they take over groups, endorsements and applications is not skipped by going out through a different door, and it refuses a Microsoft or GitHub identity, which is the provider's to close rather than ours. It surfaces as **Close account** on the account card, under your name in the header.

Two invariants keep accounts apart, in the API rather than the page. `myResearcher` refuses a principal with no user id — seeded profiles carry an empty one, so a blank lookup could otherwise match a stranger's record — and checks that what came back really is the caller's. `putProfile` refuses outright, with a 409, if the record a save would land on belongs to another account. Neither has fired in testing; they are there because a profile quietly saved onto somebody else's record is not a bug you can find after the fact.

## The home page sections

Three sections sit in a row and each is shaped differently on purpose: "How it works" is a segmented switch over a numbered list with a panel alongside; "What the platform runs on" is a moving rail of logos with a line of explanation under it; "Questions, answered" is a standing left column beside plain rules that open in place. Only the switch is shared code (`.segs`, which takes `--segs-n` and `--segs-i` so the pill sizes and places itself from the number of options) and only "How it works" uses it.

The rail names what the product actually depends on — hosting, identity checks, the institution register, the DOI lookup — and says which job each does in a strip below the rail rather than a tooltip inside it, because the rail clips what overflows it. The marks are the companies' own artwork, supplied by the site owner, trimmed and re-encoded to a common height in `web/src/data/partners/`. Each is drawn in one flat colour through a CSS filter rather than in its own palette, so six brand palettes read as one row; the filter inverts for the dark theme, which is what lets the same files serve both. The artwork itself is untouched. To change the set, edit `TECH` in `web/src/pages/public.jsx`: `w` is the drawn width in CSS pixels, chosen per mark so they read at the same optical size rather than the same measured one.

The questions list has two pieces of behaviour worth knowing about. A bar slides down the left edge to the open question and sizes itself to that row; it is measured from `getBoundingClientRect`, not `offsetTop`, because the rows carry a transform while they are arriving and that alone is enough to make `offsetTop` report zero for every one of them. The answers open by letting a grid row grow from `0fr` to `1fr`, which animates the height without measuring anything, and a shut answer carries `inert` so it stays out of the tab order.

## Study card pictures

A researcher picks a picture for a study card from a fixed library rather than uploading one. An open upload field on a public card is a licensing problem, a moderation problem and a performance problem at once; a fixed set sidesteps all three, and the study stores only which picture, so a card cannot carry anything nobody has looked at. The picture appears on the card in the studies list and in the trending spotlight on the home page. The ranked list beside that spotlight deliberately carries none: five thumbnails down the side of a feature image is one picture too many, and the rows read faster as plain text.

The files live in `web/public/img/covers/` and are served as ordinary assets rather than inlined, so the browser fetches only the ones a page actually shows and the single-file bundle does not carry 450 KB of photographs it may never draw. `assetsInlineLimit` is high enough to inline anything imported from `src/`, which is why these sit in `public/` instead.

The catalogue is a mirrored pair, `api/src/lib/covers.js` and `web/src/lib/covers.js`, holding each picture's id, label and tags, with a test that runs both copies and compares their search results. The server validates the id with `isCover` and nothing else; `normalizeStudy` stores an id only if it is recognised, so an unknown value is dropped rather than stored and drawn later, and `coverSrc` returns null rather than a path for anything it does not know.

Tags carry two things: the disciplines a picture suits, spelled exactly as `FIELDS` spells them, and the words a researcher would actually type. The discipline tags are what let the picker suggest from the study's own field before anything is typed — it reads the form's `select[name="field"]` directly, because the discipline is a plain select rather than state shared with the picker. A test asserts every discipline except "Other" matches at least one picture, that every picture is reachable by typing, and that every file the catalogue names exists on disk.

To add a picture: crop to 16:9, save it as WebP at 800×450 in `web/public/img/covers/`, and add a row to both copies of the catalogue with its disciplines first and its everyday words after.

## Page heroes

`PageHero` in `web/src/pages/public.jsx` is the photographic band the help page and the studies page open on: one component rather than two hand-built copies that would drift the first time either was adjusted. A page that uses it needs `route.page` adding to the `on-hero` list in `App.jsx`, which drops the usual padding above `main` so the picture meets the header. The space *below* the hero belongs to the hero as a margin, rather than to whatever follows it, so every page that opens on one is spaced the same without each remembering to do it.

## Aligning the help page's group rail

The group names sit beside a heading set much larger, and matching the two boxes leaves the words visibly stepped — what has to match is the first baseline. The stylesheet cannot work that out, because the heading's size is a `clamp()` and it may wrap, so an effect measures both and sets a margin on the rail. It is a margin rather than padding because the offset is usually negative: the rail's first row starts below the heading, and clamping at zero leaves them about a line apart. The same pass sizes the bar beside the open group from that row's own box, so it still fits when a label wraps. It runs only while the rail is a column: narrow, the groups sit in a row above the heading, where there is no shared baseline to find and the offset would just push them down the page.

That measurement is why the panel fades in rather than sliding: a transform on the panel moves the heading too, and a moving target makes the alignment a guess. The rows carry the movement instead, staggered.

## Help and contact

`#/help` holds every question, read from the `FAQ` array in `web/src/pages/public.jsx`. The three groups stand in a column down the left with the questions beside them, and "Still stuck?" sits under the groups rather than under fourteen questions where nobody looked for it. Stacked as three sections the page ran past two screens, and nobody scrolls through the researcher questions to reach the money ones. The grid uses named areas so one column on a phone reads groups, then questions, then addresses — the order somebody wants them in — without reordering the markup. Searching replaces the tabs entirely and crosses all three groups, on the grounds that a person with a problem does not know which heading it lives under; each result is tagged with the group it came from.

The money answers deliberately do not restate the "How the money moves" rail on the home page. The rail says what happens to the money; these answer what it leaves out — the fee, a cancelled study, tax, a researcher who goes quiet. The fee answer interpolates `FEE_PERCENT` rather than spelling a number out, so it cannot drift from `PLATFORM_FEE_RATE`. The claim that a reward cannot be lowered after you apply rests on `LOCKED` in `api/src/lib/handlers.js`, which refuses a change to `rewardEach`, the budget, the participant count and the dates once a study is posted; if that list ever changes, that answer has to change with it.

Contact used to sit at the foot of About. `#/about?to=contact` still worked its way into bookmarks and emails, so About redirects it to the new page rather than quietly doing nothing.

## Group counts on a profile

A visitor's copy of a group carries a member count and no names, deliberately: who is in a lab is shown to signed-in researchers, not to anyone who finds the page. That left the passport counting an absent list and printing "0 research groups" for somebody plainly in one — wrong rather than merely unknown. `publicData` now sends `groupCounts`, a researcher id to public-group tally, and `groupCountOf` in `web/src/lib/store.js` prefers a count made from groups the viewer actually holds, falling back to that number. Private groups are left out of it, so the figure never says more than the page would.

## Form spacing

`Form` wraps its children in a `<fieldset>` so everything can be disabled while a submit is in flight. The layout class went on the `<form>`, which meant a grid gap spaced the form against its only child — the fieldset — while the fields inside sat flush against each other. The class goes on the fieldset now. It is worth knowing because the symptom shows up as one specific thing looking wrong (a button touching an input) when the cause covers every form on the site.

## Publication stats

A profile shows five publication figures: publications, citations, h-index, i10-index, and output in the last three years. Each one carries a bar scaled against the highest figure among researchers on the platform, so they can be compared.

The numbers are worked out from the papers a researcher has listed, not fetched from an author-level service. When they refresh, `fetchScholar` in `api/src/lib/handlers.js` asks **Crossref** how often each of their DOIs has been cited — in batches, through `citationCounts` in `api/src/lib/crossref.js` — and the totals, h-index and i10 follow from those counts. Crossref is free, needs no key and has no quota beyond its rate guidance, so there is nothing to configure.

This means the figures describe the papers on the profile rather than a whole career: list twelve of your thirty-eight papers and the figures cover the twelve. That is what the platform can actually see, and the profile says so next to them. It also means every researcher here is measured the same way, which is what the comparison bars rest on. Crossref's `is-referenced-by-count` only includes references deposited by Crossref members, so these counts run below what Google Scholar reports for the same paper.

An ORCID iD is stored and displayed as an identifier. Nothing is fetched from it.

A group page's citation total is the sum of its members' own figures, so nobody types it in. Members who haven't listed any publications simply don't contribute, and the page says how many of them are counted.

**Google Scholar has no public API and forbids automated access**, so a researcher's Scholar profile is stored and shown as a link only. Scraping it would risk your IP being blocked and would breach their terms — Google sued SerpApi over exactly that in December 2025. If you later want Scholar's own figures, the honest route is asking researchers to supply their own Scholar export.

## Group identifiers

Every research group gets a permanent public ID when it's created, in the spirit of an ORCID iD: `HLG-4K7P-2QA9-3F`. The last character is an ISO 7064 MOD 37,36 check character (`api/src/lib/ids.js`), so a mistyped ID is rejected rather than pointing at the wrong group. The ID is shown on the group page with a copy button, survives edits, and is searchable in the groups directory. It's also the group's web address: `#/groups/HLG-4K7P-2QA9-3F`, so the link is citable. Internal ids still resolve and are swapped for the canonical address on arrival, and IDs are matched whatever their case or punctuation.

Groups can also attach their institution's **ROR ID**, from the Research Organization Registry, the open registry of research institutions. The group editor searches ROR live (`/api/ror?q=…`, which proxies `api.ror.org/v2/organizations`) so the researcher picks their institution rather than typing an ID. The group page then links to the institution's ROR record.

## Researcher verification

Researchers verify by confirming an email address at their institution:

1. They enter the address.
2. The API emails a 6-digit code through Azure Communication Services.
3. They enter the code.

The rules around codes:

- Personal providers like Gmail and Outlook are refused.
- Codes expire after 15 minutes.
- Only a hash of each code is stored.
- A code can't be re-sent within a minute.
- Five wrong tries voids the code.

Verified profiles show a badge with the confirmed domain, such as "Verified @warwick.ac.uk".

**Only verified researchers can post studies, and participants only ever see studies from verified researchers.** If a researcher changes institution, they lose the badge. Their studies are then hidden from participants, who can't apply to them, until they verify again.

## Trending studies

The homepage ranks studies by recent interest (`api/src/lib/trending.js`). Each application adds to a study's score, and its weight halves every 10 days. Studies posted in the last 14 days get a small boost.

The page also shows an 8-week interest line and "Rising" and "New" labels. The line is scaled from 0 to 1, so exact applicant numbers are never shown.

Emails come from an Azure-managed sender address to start with (`DoNotReply@<random>.azurecomm.net`). To send from your own domain, add it to the Email Communication Service in the portal, verify its DNS records, and update the `EMAIL_SENDER` app setting.

## What the API enforces

- You have to be signed in to apply, create a profile, create a group or post a study.
- Researcher handles (@name) are unique. LinkedIn links must be `linkedin.com/in/…` profile URLs.
- Group members must be registered researchers.
- Only a group's creator, and members given "Can edit", can change a group page. Only the creator can delete it.
- Every study needs a closing date, which must be within a year. Closed studies disappear from the public list and stop taking applications.
- Only verified researchers can post studies. Only the researcher who posted a study can edit it, remove it or see its applicants.
- Each person can apply to a study once, and must agree to be contacted.
- Everyone only ever gets aggregate counts: applicants per country on Global reach, and, for researchers, applicants per study. Applicant details go to the researcher running that study and no one else.

## Deploy to Azure

You need the Azure CLI (`az login`) and a GitHub repository containing this folder.

1. **Create the resources.** This makes the Static Web App, the Cosmos DB account and the email service, and connects them:

   ```bash
   az group create -n humain-labs-rg -l uksouth
   az deployment group create -g humain-labs-rg -f infra/main.bicep
   ```

   Note the `staticWebAppName` and `siteUrl` outputs.

2. **Connect GitHub.** Get the deployment token and add it to your repo as the secret `AZURE_STATIC_WEB_APPS_API_TOKEN` (GitHub → Settings → Secrets and variables → Actions):

   ```bash
   az staticwebapp secrets list -n <staticWebAppName> -g humain-labs-rg --query properties.apiKey -o tsv
   ```

3. **Push to `main`.** `.github/workflows/deploy.yml` runs the API tests, builds the React app, then deploys the site and API.

4. **Load the starting content** (optional). This loads the example researchers, groups and studies:

   ```bash
   cd api && npm install
   export COSMOS_ENDPOINT=$(az cosmosdb show -n <cosmosAccountName> -g humain-labs-rg --query documentEndpoint -o tsv)
   export COSMOS_KEY=$(az cosmosdb keys list -n <cosmosAccountName> -g humain-labs-rg --query primaryMasterKey -o tsv)
   npm run seed
   ```

   The example profiles aren't linked to anyone's sign-in, and their "Verified" badges are illustrative. Delete them in the Azure portal's Data Explorer before launch if you don't want them.

5. **Open `siteUrl`**, sign in, and set up your researcher profile from **Researcher area**.

## Run it locally

- **Quick preview, no Azure needed:** build the site once with `cd web && npm install && npm run build`, then run `cd ../api && npm install && npm run dev` and open http://localhost:4280. This serves the built site and runs the real API code against an in-memory copy of the example data, with a stand-in sign-in page. Verification codes are shown on screen instead of emailed. Data resets when you stop it.
- **Working on the front end:** `cd web && npm run dev` starts Vite on http://localhost:5173 with hot reloading, passing `/api` through to the dev server above (start that too). `npm run build` writes the finished site to `web/dist`.
- **Against a real Cosmos DB:** install the [Static Web Apps CLI](https://learn.microsoft.com/azure/static-web-apps/static-web-apps-cli-overview) and Azure Functions Core Tools. Copy `api/local.settings.example.json` to `api/local.settings.json`, fill in your Cosmos details, build the site, then run `swa start web/dist --api-location api`.
- **API tests:** `cd api && npm test`

### Where the front-end code lives

| Path | What it is |
| --- | --- |
| `web/src/App.jsx` | The shell: header, menu, hash routing, modals, toasts |
| `web/src/pages/public.jsx` | Home, studies, global reach, my applications, about, sign-in and register |
| `web/src/pages/researcher.jsx` | Researcher directory, group pages, researcher area, profile and group editors |
| `web/src/components/` | Cards and the search toolbar, modals, logo, radar and sparkline charts, badges |
| `web/src/lib/backends.js` | The three data sources: Azure API, Claude artifact database, browser storage |
| `web/src/lib/store.js` | The shared state React subscribes to |
| `web/src/lib/util.js` | Dates, countries, group IDs, trending scores |
| `web/src/styles.css` | All the styling |

Opening `web/dist/index.html` straight from disk also works. With no API to talk to, it runs on demo data saved in your browser.

## Sign-in options

Microsoft and GitHub sign-in work out of the box on every Static Web Apps plan. To add **Sign in with LinkedIn** (or Google), register it as a custom OpenID Connect provider in `staticwebapp.config.json`. That needs the **Standard** plan: deploy with `swaSku=Standard`. Note that custom registration switches off the built-in providers, so you'd register Microsoft there too.

## Before real participants use it

- Add a privacy notice and a data-retention policy for applications, since they hold personal data (name, email, age, country).
- Consider an admin role, assigned through Static Web Apps role invitations, for removing inappropriate content.
- Turn on Application Insights for the Static Web App to see API errors.
