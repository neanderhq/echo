// A mailbox for local previews. It accepts the app's email requests, keeps them in memory and shows them.
// It never sends anything and only listens on this computer.
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';

const port = Number(process.env.MAILBOX_PORT ?? 3799);
const messages = [];
const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const page = () => `<!doctype html><html lang="en"><meta charset="utf-8"><title>Local mailbox</title><meta http-equiv="refresh" content="10">
<body style="max-width:720px;margin:32px auto;padding:0 16px;font:14px/20px system-ui">
<h1 style="font-size:20px">Local mailbox</h1><p>Nothing here leaves this computer. Newest first.</p>
${messages.map(mail => `<section style="margin:24px 0"><strong>${escape(mail.subject)}</strong><br>To ${escape(mail.to)} · ${escape(mail.at)}
<iframe sandbox="allow-popups allow-popups-to-escape-sandbox" style="width:100%;height:380px;margin-top:8px;border:1px solid #ddd;border-radius:8px"
 srcdoc="${escape(mail.html.replace('<head>', '<head><base target="_blank">'))}"></iframe></section>`).join('') || '<p>No email yet.</p>'}</body></html>`;

createServer(async (req, res) => {
  const reply = (status, type, body) => { res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' }); res.end(body); };
  if (req.method === 'GET' && req.url === '/messages') return reply(200, 'application/json', JSON.stringify(messages));
  if (req.method === 'GET' && req.url === '/') return reply(200, 'text/html; charset=utf-8', page());
  if (req.method !== 'POST' || req.url !== '/v2/email/outbound-emails') return reply(404, 'application/json', '{}');
  try {
    let incoming = '';
    for await (const chunk of req) incoming += chunk;
    const { Destination, Content: { Simple } } = JSON.parse(incoming);
    messages.unshift({ to: Destination.ToAddresses[0], subject: Simple.Subject.Data, text: Simple.Body.Text.Data, html: Simple.Body.Html.Data, at: new Date().toISOString() });
    messages.length = Math.min(messages.length, 200);
    reply(200, 'application/json', JSON.stringify({ MessageId: randomUUID() }));
  } catch { reply(400, 'application/json', '{}'); }
}).listen(port, '127.0.0.1', () => console.log('Local mailbox: http://127.0.0.1:' + port));
