import nodemailer, { type Transporter } from 'nodemailer';
import { config } from './config.js';
import { logger } from './logger.js';

const log = logger.child({ module: 'platform' });

export interface OutgoingEmail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/**
 * Sends transactional email. With SMTP_URL configured it goes through nodemailer. Without it (local
 * development, tests) nothing is sent: the message is kept in a small in-memory outbox and a notice
 * is logged, so the sign-up flow can still be completed locally.
 */
let transporter: Transporter | undefined;
function smtp(): Transporter | undefined {
  if (config.smtpUrl === undefined) return undefined;
  transporter ??= nodemailer.createTransport(config.smtpUrl);
  return transporter;
}

/** True when emails really leave the process (an SMTP server is configured). */
export const mailerDelivers = (): boolean => config.smtpUrl !== undefined;

const outbox: OutgoingEmail[] = [];
const OUTBOX_MAX = 50;

export const mailer = {
  async send(email: OutgoingEmail): Promise<void> {
    const transport = smtp();
    if (transport !== undefined) {
      await transport.sendMail({ from: config.emailFrom, to: email.to, subject: email.subject, text: email.text, html: email.html });
      return;
    }
    outbox.push(email);
    if (outbox.length > OUTBOX_MAX) outbox.shift();
    if (!config.isTest) {
      // DECISION: with no SMTP server configured (a local demo, including the docker "app" mode) the
      // message is written to the log so a sign-up can still be completed. Configure SMTP_URL for
      // any real deployment: then nothing but the subject line is ever logged.
      log.warn(
        { event: 'EMAIL_NOT_SENT', to: email.to, subject: email.subject, text: email.text },
        'SMTP_URL is not set: email written to the log instead of being sent'
      );
    }
  }
};

/** Test support: the most recent unsent email to `to`, if any. */
export function lastOutboxEmail(to: string): OutgoingEmail | undefined {
  for (let i = outbox.length - 1; i >= 0; i -= 1) if (outbox[i]?.to === to) return outbox[i];
  return undefined;
}

export function clearOutbox(): void {
  outbox.length = 0;
}
