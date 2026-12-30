import { SendEmailCommand, SESv2Client } from '@aws-sdk/client-sesv2';
import { NodeHttpHandler } from '@smithy/node-http-handler';
import { z } from 'zod';
import { Problem } from './db';
import { accountEmail, type EmailBrand } from './email-content';

export function mailEnabled() {
  return Boolean(process.env.NEANDER_EMAIL_FROM || process.env.AWS_SES_CONFIGURATION_SET);
}

export function mailConfig() {
  const unavailable = () => new Problem(503, 'Email is unavailable. Try again later.');
  const sender = z.email().safeParse(process.env.NEANDER_EMAIL_FROM);
  const configurationSet = process.env.AWS_SES_CONFIGURATION_SET;
  let origin: URL;
  try { origin = new URL(process.env.ECHO_APP_ORIGIN ?? ''); }
  catch { throw unavailable(); }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname);
  if (!sender.success || !configurationSet || !process.env.AWS_REGION ||
      origin.href !== origin.origin + '/' || !['http:', 'https:'].includes(origin.protocol) ||
      (origin.protocol !== 'https:' && !loopback)) throw unavailable();
  return { origin: origin.origin, from: sender.data, configurationSet };
}

const ses = new SESv2Client({
  maxAttempts:1,
  requestHandler:new NodeHttpHandler({connectionTimeout:2000,requestTimeout:5500}),
});

export async function sendEmail(to: string, subject: string, {text, html}: {text:string;html:string}, feedbackKey?: string) {
  const options = mailConfig();
  const receipt = await ses.send(new SendEmailCommand({
    FromEmailAddress: options.from,
    ConfigurationSetName: options.configurationSet,
    Destination: { ToAddresses: [to] },
    Content: { Simple: {
      Subject: { Data: subject, Charset: 'UTF-8' },
      Body: {
        Text: { Data: text, Charset: 'UTF-8' },
        Html: { Data: html, Charset: 'UTF-8' },
      },
    } },
    EmailTags: feedbackKey ? [{ Name: 'echo_feedback_email', Value: feedbackKey }] : undefined,
  }), { abortSignal: AbortSignal.timeout(6000) });
  if (!receipt.MessageId) throw new Error('SES did not report acceptance.');
  return receipt.MessageId;
}

export async function deliverLink(to: string, subject: string, introduction: string, label: string, token: string,
  {path = '/join', brand}: {path?:string;brand?:EmailBrand} = {}) {
  const url = new URL(path, mailConfig().origin);
  url.hash = 'token=' + token;
  await deliver(to, subject, accountEmail(subject, introduction, {label,url:url.href}, brand));
}
export const deliverCode = (to: string, subject: string, introduction: string, code: string, brand?: EmailBrand) =>
  deliver(to, subject, accountEmail('Your code', introduction, {code}, brand));
async function deliver(to: string, subject: string, content: ReturnType<typeof accountEmail>) {
  try {
    await sendEmail(to, subject, content);
  } catch {
    console.error('Echo could not confirm acceptance of an account email.');
    throw new Problem(503, 'The email could not be sent. Try again.');
  }
}
