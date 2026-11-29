/**
 * Email over SMTP (nodemailer). Configured by SMTP_* in .env; SMTP_HOST empty = email off.
 *
 * sendMail() never throws: a mail failure is logged and must not break the request that caused it.
 * In tests nothing is sent; messages go to `outbox`.
 */
import nodemailer from 'nodemailer';
import { env } from '../config/env.js';

const isTest = env.NODE_ENV === 'test';

/** Test-only: every "sent" email. */
export const outbox = [];

export const mailConfigured = () => isTest || Boolean(env.SMTP_HOST);

let transport = null;

function getTransport() {
  transport ??= nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_SECURE,
    // Production never sends passwords / codes in clear text; local test servers (Mailpit) have no TLS.
    requireTLS: !env.SMTP_SECURE && env.NODE_ENV === 'production',
    auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
    // Only text / html we build ourselves: no files or URLs pulled into a message.
    disableFileAccess: true,
    disableUrlAccess: true,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
  return transport;
}

/** Sends one email. Resolves true when it was handed to the SMTP server, false otherwise. */
export async function sendMail({ to, subject, text, html }) {
  if (!mailConfigured() || !to) return false;
  if (isTest) {
    outbox.push({ to, subject, text, html });
    return true;
  }
  try {
    await getTransport().sendMail({ from: env.SMTP_FROM, to, subject, text, html });
    return true;
  } catch (err) {
    console.error(`Email "${subject}" failed: ${err.message}`);
    return false;
  }
}
