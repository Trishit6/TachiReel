import nodemailer, { type Transporter } from 'nodemailer';
import { fail } from '../http';
import { optionalEnv, requireEnv } from './env';

export type MailInput = {
  to: string;
  subject: string;
  text: string;
  html?: string;
};

let transporter: Transporter | null = null;

function getTransporter(): Transporter {
  if (transporter) return transporter;
  const host = requireEnv('SMTP_HOST');
  const port = Number(optionalEnv('SMTP_PORT', '587'));
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error('SMTP_PORT must be a valid TCP port.');
  }
  const secure = optionalEnv('SMTP_SECURE', 'false').toLowerCase() === 'true';
  const user = optionalEnv('SMTP_USER');
  const password = optionalEnv('SMTP_PASSWORD');
  transporter = nodemailer.createTransport({
    host,
    port,
    secure,
    ...(user && password ? { auth: { user, pass: password } } : {}),
  });
  return transporter;
}

export async function sendMail(input: MailInput): Promise<void> {
  const from = requireEnv('SMTP_FROM');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.to)) {
    throw fail('INVALID_EMAIL', 'A valid recipient email is required.', 400);
  }
  await getTransporter().sendMail({
    from,
    to: input.to,
    subject: input.subject,
    text: input.text,
    ...(input.html ? { html: input.html } : {}),
  });
}

export function verificationMail(url: string): MailInput {
  return {
    to: '',
    subject: 'Verify your TachiReel email',
    text: `Verify your TachiReel email by opening this link:\n\n${url}\n\nIf you did not create this account, ignore this email.`,
  };
}

export function passwordResetMail(url: string): MailInput {
  return {
    to: '',
    subject: 'Reset your TachiReel password',
    text: `Reset your TachiReel password by opening this link:\n\n${url}\n\nIf you did not request this, ignore this email.`,
  };
}
