// The log behind the status page. Add a line here when something ships or is planned,
// newest first. Dates are ISO so they sort and format on their own.

export const SHIPPED = [
  {
    date: "2026-12-08",
    title: "Pick a picture for your study",
    body:
      "A study card can now carry a photograph instead of its generated pattern. Search the library by what the study is about " +
      "\u2014 \u201Cai\u201D, \u201Conline\u201D, \u201Crobot\u201D \u2014 rather than by filename, and the card shows it in the " +
      "list. Leaving it out keeps the pattern. The questions have moved off the home page onto the help page, where they are now " +
      "grouped under the three headings, and that page opens flush against the header.",
  },
  {
    date: "2026-12-08",
    title: "A help page of its own",
    body:
      "Contact has moved off the foot of the About page onto a page of its own, linked from the footer, with every question we're " +
      "asked in one searchable list and the addresses to write to underneath. The short version stays on the home page. The money " +
      "questions have been rewritten so they answer what \"How the money moves\" leaves out \u2014 the fee, cancelled studies, tax, " +
      "and what to do when a researcher goes quiet \u2014 rather than saying the same thing twice.",
  },
  {
    date: "2026-12-08",
    title: "A fuller home page, and three fixes",
    body:
      "The home page now names the services the platform runs on \u2014 point at any of them to see what it actually does here \u2014 and " +
      "carries a set of answers to the questions people arrive with, grouped by whether you're taking part, running a study, or wondering " +
      "about the money. " +
      "Alongside those: a passport said \"0 research groups\" for somebody plainly in one, because a visitor's copy of a group carries no " +
      "member list to count — the number now comes from the server. Every form had lost the spacing between its fields, which is why the " +
      "sign-in button sat flush on the password box. And a study can now be attached to a research group by typing its name rather than " +
      "hunting through a list.",
  },
  {
    date: "2026-12-05",
    title: "Fixed: a deleted profile left its email address taken",
    body:
      "Deleting a profile removed the profile but not the sign-in behind it, so the address stayed claimed by an account with nothing " +
      "on it — and registering again with your own address was refused. Deleting a profile now closes the login with it, which is " +
      "what the warning always said would happen. There's also a Close account button on the account card, reachable by clicking " +
      "your name in the header, for a sign-in with nothing on it: one that never got as far as a profile, or one left behind by this. " +
      "An account that still has another profile on it is left alone.",
  },
  {
    date: "2026-12-05",
    title: "Sessions hold their ground, and a profile can only be your own",
    body:
      "Signing out now clears the page completely rather than tidying it up, so nothing of the account you just left can be left on " +
      "screen for the next one. A session that is being used renews itself a week before it would run out, instead of ending mid-task, " +
      "and a session the server no longer honours is cleared rather than carried about for a month. Saving a profile is now refused " +
      "outright if the record it would land on belongs to another account, so a profile can only ever be your own.",
  },
  {
    date: "2026-12-05",
    title: "A new profile now says why it isn't listed",
    body:
      "Being listed on the Researchers page has always needed a verified institution email \u2014 setting a profile to public was never " +
      "enough on its own, and nothing said so. Your own profile now tells you what is holding it back and what verifying unlocks, and " +
      "the directory says that your own card isn't in it because it lives under Profile.",
  },
  {
    date: "2026-12-05",
    title: "Fixed: the institution search failed on the deployed site",
    body:
      "Looking an institution up asked for a helper that was never written. The preview supplies its own stand-in for the registry, " +
      "so the gap was invisible there and a server error everywhere else. The helper exists now, with a timeout so a slow registry " +
      "can't hold a request open, and a registry that is down reads as that rather than as a fault here.",
  },
  {
    date: "2026-12-05",
    title: "Sign-in hardened, and the database sets itself up",
    body:
      "An account stops answering after five wrong passwords in a row, and waits longer after each further run \u2014 a minute, then " +
      "five, then fifteen, then an hour. Getting it right clears the history, and resetting your password clears the wait, so proving " +
      "you can read your email beats sitting it out. The API also creates the containers it needs now, rather than assuming the " +
      "deployment template has run since they were added.",
  },
  {
    date: "2026-12-05",
    title: "Fixed: password sign-in said it wasn't available",
    body:
      "Signing in with a password needs a key to sign the session with, and a deployment that didn't have that setting refused " +
      "everyone rather than working. It now derives one from the database key, which every deployment has, so there is nothing to " +
      "remember to set. Setting it explicitly still wins, and still keeps sessions independent of database key rotation.",
  },
  {
    date: "2026-12-05",
    title: "Fixed: registering with a password was turned away",
    body:
      "The host was set to require a Microsoft or GitHub session on every API call, so a request to register with an email address " +
      "was refused before it reached us \u2014 and the page, having no answer of ours to show, said \"sign in to do this\". The API " +
      "checks each request itself, on both kinds of session, so that gate is gone. A test now holds every endpoint to that.",
  },
  {
    date: "2026-12-05",
    title: "Changing your password, and knowing when we can't email you",
    body:
      "There's a Change password section on your details or profile page, and on the account card, reachable by clicking your name " +
      "in the header. The status page now checks email as its own line, so a deployment that can't send codes says so instead of " +
      "letting people find out by filling a form in. Where it can't, the page says so before you type and points you to us.",
  },
  {
    date: "2026-12-05",
    title: "Resetting a forgotten password",
    body:
      "Ask for a code from the sign-in page, and it arrives by email. It lasts thirty minutes, allows five guesses and is spent the " +
      "moment it works. Asking says nothing about whether an address has an account — the answer is the same either way. Setting a new " +
      "password signs you in here and signs out anywhere else still using the old one, which is the point of resetting it.",
  },
  {
    date: "2026-12-05",
    title: "Email and password sign-in",
    body:
      "You can register and sign in with an email address and a password. Microsoft and GitHub still work, as the quicker route " +
      "for anyone who has one, but neither is needed any more — taking part in a study no longer asks you to hold a developer account. " +
      "Passwords are stored as scrypt hashes and the session is a signed, HttpOnly cookie.",
  },
  {
    date: "2026-12-05",
    title: "Supervision is asked for, not announced",
    body:
      "Adding someone you supervise now sends them a request instead of listing them. It appears under a notifications bell in the " +
      "header, and the entry shows on both profiles only once they agree. Researchers are found by typing a name, institution or " +
      "handle rather than scrolling a list of everyone registered.",
  },
  {
    date: "2026-12-05",
    title: "Publications have to be your own",
    body:
      "A paper added by DOI has to list you among its authors, checked against Crossref on the server as well as in the form. If you " +
      "publish under another name — before a change of name, or in another spelling — you can add it to your profile and your earlier " +
      "work is matched too.",
  },
  {
    date: "2026-12-05",
    title: "An interactive globe on the home page",
    body:
      "The opening of the site is now a globe you can take hold of and spin, with land drawn as a field of points and the horizon lit " +
      "along the rim. It opens facing Britain. The page below it was rebuilt around it: how the site works, and what a study pays, in " +
      "place of the old blocks of text.",
  },
  {
    date: "2026-11-07",
    title: "Status page, and social links in the footer",
    body: "This page. It checks the API live each time you open it, and lists what has shipped and what is coming. LinkedIn and X links added to the footer, along with cookie settings.",
  },
  {
    date: "2026-11-06",
    title: "Study budgets and a cost breakdown",
    body: "Researchers now set a budget when posting a study. The platform fee comes off, and what is left is split between the places they want to fill. The breakdown updates as they type, and the manage page tracks what has been committed and what would be refunded.",
  },
  {
    date: "2026-11-06",
    title: "Studies managed from the Studies page",
    body: "Posting, editing and removing a study all happen on the Studies page now, and each study has its own page showing its applicants. The end date and the money are fixed once a study is live, so participants are not left waiting.",
  },
  {
    date: "2026-11-04",
    title: "Applicant stages",
    body: "Researchers approve applicants through the study: applied, eligibility confirmed, experiment, validation, completed. Participants follow their own progress, and anyone turned down at eligibility is withdrawn rather than left waiting.",
  },
  {
    date: "2026-11-04",
    title: "Study timelines",
    body: "Every study now carries its eligibility, experiment, validation and end dates, shown as a timeline on the study card.",
  },
  {
    date: "2026-11-02",
    title: "Identity checks",
    body: "Participants verify their identity before applying, and researchers before posting a study or creating a group. Text posted to the site is screened for anything inappropriate.",
  },
  {
    date: "2026-11-02",
    title: "Public research groups",
    body: "Group leads can make a group public, so it shows to visitors who are not signed in. Members stay hidden until you sign in as a researcher.",
  },
];

export const UPCOMING = [
  {
    id: "payments",
    title: "Payments",
    body: "Taking the study budget up front, holding it, and paying each participant once they complete. Nothing is charged today: budgets are recorded but no money moves.",
  },
  {
    id: "sessions",
    title: "Seeing where you're signed in",
    body: "A list of the devices holding a session, and a way to end any of them without changing your password.",
  },
  {
    id: "messaging",
    title: "Messaging between researchers and participants",
    body: "Confirming eligibility without leaving the platform.",
  },
];
