"use strict";
const { app } = require("@azure/functions");
const { deadSession, getPrincipal } = require("./lib/auth");
const { sessionCookie, sessionIsLive } = require("./lib/accounts");
const { cosmosRepo } = require("./lib/repo");
const { acsMailer } = require("./lib/mailer");
const { payouts } = require("./lib/payouts");
const { billing } = require("./lib/billing");
const { HttpError } = require("./lib/validate");
const H = require("./lib/handlers");
const { verifyWebhook } = require("./lib/idcheck");

const MAX_BODY = 1024 * 1024; // a megabyte, which only a profile photo approaches
let repo, mailer, pay, bill;
const getRepo = () => (repo ||= cosmosRepo());
const getMailer = () => (mailer === undefined ? (mailer = acsMailer()) : mailer);
// Null when no key is set, which every handler that moves money checks for.
const getPay = () => (pay === undefined ? (pay = payouts({ key: process.env.STRIPE_SECRET_KEY })) : pay);
// Charging researchers runs on the same key as paying participants.
const getBill = () => (bill === undefined ? (bill = billing({ key: process.env.STRIPE_SECRET_KEY })) : bill);

function route(name, methods, path, handler) {
  app.http(name, {
    methods, route: path, authLevel: "anonymous",
    handler: async (request, context) => {
      try {
        // Some actions (such as withdrawing) send no body at all, which is fine.
        let body = null;
        if (["POST", "PUT"].includes(request.method)) {
          // Nothing this API accepts is large. A profile photo is the biggest thing
          // by far and it arrives base64-encoded, which is where the megabyte comes
          // from; everything else is a few hundred bytes. Without a cap the server
          // reads and parses whatever is sent, which makes a slow request free to
          // produce and expensive to serve.
          const declared = Number(request.headers.get?.("content-length") || 0);
          if (declared > MAX_BODY) throw new HttpError(413, "That request is too large.");
          const text = await request.text();
          if (text.length > MAX_BODY) throw new HttpError(413, "That request is too large.");
          if (text.trim()) {
            try { body = JSON.parse(text); } catch { throw new HttpError(400, "The request body must be JSON."); }
          }
        }
        const repo = getRepo();
        // Who is calling, for the few places that count attempts. Static Web Apps
        // puts the caller first in x-forwarded-for; anything after it was added by
        // hops we trust, and anything the caller sent themselves sits behind it.
        const fwd = String(request.headers.get?.("x-forwarded-for") || "").split(",")[0].trim();
        const ip = fwd || String(request.headers.get?.("x-azure-clientip") || "");
        let principal = getPrincipal(request.headers);
        // A token says who someone was; the account says whether that still holds. A
        // password change or a reset raises the account's session generation, and a
        // cookie from before it stops counting here.
        // A cookie that signs nobody in counts as spent too, so it is cleared rather
        // than sent back up on every call until it finally runs out.
        let spent = deadSession(request.headers, principal);
        if (principal && !(await sessionIsLive(repo, principal))) {
          principal = null;
          spent = true;
        }
        const res = await handler({ repo, principal, params: request.params, query: request.query.get("q"), body, mailer: getMailer(), pay: getPay(), bill: getBill(), ip, userAgent: request.headers.get("user-agent") || "" });
        // One cookie at most: the one a handler set, or the clearing of a session this
        // server has stopped honouring. Leaving a dead cookie in place would have the
        // browser send it on every request for a month, each time to be ignored.
        const cookie = res.cookie || (spent ? sessionCookie("") : null);
        return { status: res.status, jsonBody: res.json, headers: { "Cache-Control": "no-store", ...(cookie ? { "Set-Cookie": cookie } : {}) } };
      } catch (e) {
        if (e instanceof HttpError) return { status: e.status, jsonBody: { error: e.message } };
        context.error(e);
        return { status: 500, jsonBody: { error: "Something went wrong on our side. Try again in a moment." } };
      }
    },
  });
}

route("health", ["GET"], "health", H.health);
route("status", ["GET"], "status", H.statusData);
route("roadmap", ["GET"], "roadmap", H.roadmap);
route("roadmapVote", ["POST"], "roadmap/{id}/vote", H.roadmapVote);
route("public", ["GET"], "public", H.publicData);
route("network", ["GET"], "network", H.network);
route("ror", ["GET"], "ror", async (ctx) => H.rorSearch({ ...ctx, query: ctx.query }));
route("scholar", ["POST"], "profile/scholar", H.fetchScholar);
route("verifyStart", ["POST"], "verification/start", H.verifyStart);
route("verifyConfirm", ["POST"], "verification/confirm", H.verifyConfirm);
route("authRegister", ["POST"], "auth/register", H.registerAccount);
route("authSignIn", ["POST"], "auth/signin", H.signInAccount);
route("authSignOut", ["POST"], "auth/signout", H.signOutAccount);
route("authPassword", ["POST"], "auth/password", H.changePassword);
route("authAccount", ["DELETE"], "account", H.deleteAccount);
route("exportMyData", ["GET"], "account/export", H.exportMyData);
route("authResetStart", ["POST"], "auth/reset", H.resetStart);
route("authResetConfirm", ["POST"], "auth/reset/confirm", H.resetConfirm);
route("contact", ["POST"], "contact", H.contactSend);
route("studyForecast", ["POST"], "studies/forecast", H.studyForecast);
route("studyMoney", ["GET"], "studies/{id}/money", H.studyMoneyView);
route("payouts", ["GET"], "payouts", H.payoutState);
route("payoutsSetup", ["POST"], "payouts/setup", H.payoutSetup);
route("payoutsSession", ["POST"], "payouts/session", H.payoutSession);
route("payoutsDetails", ["POST"], "payouts/details", H.payoutDetails);
route("payoutsSweep", ["POST"], "payouts/sweep", H.payoutSweep);
route("payoutsReset", ["DELETE"], "payouts/account", H.payoutReset);
route("dismissNotification", ["POST"], "notifications/{id}/seen", H.dismissNotification);
route("billingState", ["GET"], "billing", H.billingState);
route("billingSetup", ["POST"], "billing/card", H.billingSetup);
route("billingConfirm", ["POST"], "billing/card/confirm", H.billingConfirm);
route("billingForget", ["DELETE"], "billing/card", H.billingForget);
route("me", ["GET"], "me", H.me);
route("profile", ["PUT"], "profile", H.putProfile);
route("groupsCreate", ["POST"], "groups", H.createGroup);
route("groupsUpdate", ["PUT"], "groups/{id}", H.updateGroup);
route("groupsDelete", ["DELETE"], "groups/{id}", H.deleteGroup);
route("studiesCreate", ["POST"], "studies", H.createStudy);
route("studiesUpdate", ["PUT"], "studies/{id}", H.updateStudy);
route("studiesDelete", ["DELETE"], "studies/{id}", H.deleteStudy);
route("studyApplicants", ["GET"], "studies/{id}/applications", H.studyApplicants);
route("applicationsCreate", ["POST"], "applications", H.apply);
route("applicationsMine", ["GET"], "applications/mine", H.myApplications);
route("participant", ["PUT"], "participant", H.putParticipant);
route("participantDelete", ["DELETE"], "participant", H.deleteParticipant);
route("participantEmailStart", ["POST"], "participant/email/start", H.participantEmailStart);
route("participantEmailConfirm", ["POST"], "participant/email/confirm", H.participantEmailConfirm);
route("profileDelete", ["DELETE"], "profile", H.deleteResearcherProfile);
route("photoPut", ["PUT"], "profile/photo", H.putPhoto);
route("photoDelete", ["DELETE"], "profile/photo", H.deletePhoto);
route("photoGet", ["GET"], "photos/{id}", H.getPhoto);
route("researcherEndorse", ["POST"], "researchers/{id}/endorse", H.endorseResearcher);
route("supervisionRespond", ["POST"], "researchers/{id}/supervision", H.respondSupervision);
route("doiResolve", ["GET"], "doi", H.resolveDoi);
route("applicationsWithdraw", ["POST"], "applications/{id}/withdraw", H.withdrawApplication);
route("applicationsRate", ["PUT"], "applications/{id}/rating", H.rateApplication);
route("applicationsAdvance", ["POST"], "applications/{id}/advance", H.advanceApplication);
route("applicationsReject", ["POST"], "applications/{id}/reject", H.rejectApplication);
route("identityStart", ["POST"], "identity/start", H.idStart);

// Stripe calls this when money or a connected account changes: disputes, refunds made
// in the dashboard, a participant finishing payout onboarding. Raw body again, for the
// signature.
//
// Its own secret, because this is a second endpoint in Stripe with its own events and
// Stripe gives each endpoint a different signing secret. Falling back to the identity
// one means a site that has only ever configured one secret keeps working rather than
// silently rejecting every event.
app.http("stripeWebhook", {
  methods: ["POST"], route: "stripe/webhook", authLevel: "anonymous",
  handler: async (request, context) => {
    try {
      const raw = await request.text();
      const secret = process.env.STRIPE_EVENTS_SECRET || process.env.STRIPE_WEBHOOK_SECRET;
      const event = verifyWebhook(raw, request.headers.get("stripe-signature"), secret);
      if (!event) return { status: 400, jsonBody: { error: "Signature check failed." } };
      // Answer 200 even for an event nothing here handles. Stripe retries anything else,
      // and it sends more kinds than this endpoint subscribes to.
      const out = await H.stripeEvent({ repo: getRepo(), event });
      return { status: 200, jsonBody: { ok: true, ...out } };
    } catch (e) {
      context.error(e);
      return { status: 500, jsonBody: { error: "Webhook failed." } };
    }
  },
});

// Stripe calls this when an ID check finishes. It must read the raw body to check the signature, so it skips route().
app.http("identityWebhook", {
  methods: ["POST"], route: "identity/webhook", authLevel: "anonymous",
  handler: async (request, context) => {
    try {
      const raw = await request.text();
      const event = verifyWebhook(raw, request.headers.get("stripe-signature"), process.env.STRIPE_WEBHOOK_SECRET);
      if (!event) return { status: 400, jsonBody: { error: "Signature check failed." } };
      await H.identityEvent({ repo: getRepo(), event });
      return { status: 200, jsonBody: { ok: true } };
    } catch (e) {
      context.error(e);
      return { status: 500, jsonBody: { error: "Webhook failed." } };
    }
  },
});
