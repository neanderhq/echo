import nodemailer from 'nodemailer';
import { z } from 'zod';
import { Problem } from './db';

export function mailEnabled() {
  return Boolean(process.env.ECHO_SMTP_URL || process.env.ECHO_MAIL_FROM);
}

export function mailConfig() {
  const unavailable = () => new Problem(503, 'Email is unavailable. Try again later.');
  if (!mailEnabled()) throw unavailable();
  let transport: URL, origin: URL;
  try {
    transport = new URL(process.env.ECHO_SMTP_URL ?? '');
    origin = new URL(process.env.ECHO_APP_ORIGIN ?? '');
  } catch {
    throw unavailable();
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname);
  const secure = transport.protocol === 'smtps:';
  const from = z.email().safeParse(process.env.ECHO_MAIL_FROM);
  if (!from.success || !['smtp:', 'smtps:'].includes(transport.protocol) || !transport.hostname ||
      transport.search || transport.hash || !['', '/'].includes(transport.pathname) ||
      origin.href !== origin.origin + '/' || !['http:', 'https:'].includes(origin.protocol) ||
      (origin.protocol !== 'https:' && !loopback)) throw unavailable();
  return {
    origin: origin.origin,
    from: from.data,
    transport: {
      host: transport.hostname.replace(/^\[|\]$/g, ''),
      port: transport.port ? Number(transport.port) : secure ? 465 : 587,
      secure,
      requireTLS: !secure && origin.protocol === 'https:',
      connectionTimeout: 5000,
      greetingTimeout: 5000,
      socketTimeout: 8000,
      dnsTimeout: 5000,
      auth: transport.username ? {
        user: decodeURIComponent(transport.username),
        pass: decodeURIComponent(transport.password),
      } : undefined,
    },
  };
}

export async function deliverLink(to: string, subject: string, introduction: string, token: string) {
  const options = mailConfig();
  const url = new URL('/join', options.origin);
  url.hash = 'token=' + token;
  try {
    const sender = nodemailer.createTransport(options.transport);
    await sender.sendMail({
      from: options.from, to, subject,
      text: introduction + '\n\n' + url.href + '\n\nIf you did not request this, you can ignore this email.',
    });
  } catch {
    console.error('Echo could not deliver an onboarding email.');
    throw new Problem(503, 'The email could not be sent. Try again.');
  }
}
