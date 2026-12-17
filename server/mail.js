// E-mail for the daily summary, with yesterday's trips attached as a spreadsheet file (CSV opens in Excel).
// Needs SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS and MAIL_FROM in .env. Without them nothing is sent.
import { env } from './env.js';

export const mailReady = () => !!(env('SMTP_HOST') && env('MAIL_FROM'));

let transport = null;
async function getTransport() {
  if (transport) return transport;
  const nodemailer = (await import('nodemailer')).default;
  const port = Number(env('SMTP_PORT', '587'));
  transport = nodemailer.createTransport({
    host: env('SMTP_HOST'), port, secure: port === 465,
    auth: env('SMTP_USER') ? { user: env('SMTP_USER'), pass: env('SMTP_PASS') } : undefined,
  });
  return transport;
}

/** Sends one e-mail. Returns true when the mail server accepted it. */
export async function sendMail({ to, subject, text, attachments = [] }) {
  if (!mailReady()) return false;
  const list = String(to || '').split(/[,;\s]+/).filter((x) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x));
  if (!list.length) return false;
  try {
    const t = await getTransport();
    await t.sendMail({ from: env('MAIL_FROM'), to: list.join(', '), subject, text, attachments });
    return true;
  } catch (e) {
    console.error('[mail]', e.message);
    return false;
  }
}
