"use strict";
/**
 * Sends email through Azure Communication Services. Returns null when the
 * ACS_CONNECTION_STRING / EMAIL_SENDER settings aren't present.
 */
function acsMailer() {
  const conn = process.env.ACS_CONNECTION_STRING, sender = process.env.EMAIL_SENDER;
  if (!conn || !sender) return null;
  const { EmailClient } = require("@azure/communication-email");
  const client = new EmailClient(conn);
  return {
    /**
     * `replyTo` is for mail we send on somebody else's behalf, like the help page
     * form. Their address cannot go in the From line — that is spoofing them, and
     * providers increasingly reject it — but it can go here, so hitting Reply goes
     * to the person who wrote rather than to our own sending address.
     */
    async send({ to, subject, text, replyTo, replyToName }) {
      const poller = await client.beginSend({
        senderAddress: sender,
        recipients: { to: [{ address: to }] },
        ...(replyTo ? { replyTo: [{ address: replyTo, displayName: replyToName || replyTo }] } : {}),
        content: { subject, plainText: text },
      });
      const result = await poller.pollUntilDone();
      if (result.status !== "Succeeded") throw new Error(`Email send failed: ${result.status}`);
    },
  };
}
module.exports = { acsMailer };
