// Sending email through your own mail server (SMTP).
import { sendMail } from './smtp.js';

const enc = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);
const b64 = (s) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
const wrap = (s) => b64(s).replace(/.{76}/g, '$&\r\n');

export function compose({ from, to, replyTo, subject, text, id, unsubscribe, date = new Date() }) {
  return [
    `From: ${from}`, `To: ${to}`, replyTo ? `Reply-To: ${replyTo}` : null, `Subject: ${enc(subject)}`, `Date: ${date.toUTCString()}`,
    `Message-ID: <${id}@sparring.localhost>`, 'MIME-Version: 1.0',
    unsubscribe ? `List-Unsubscribe: <${unsubscribe}>` : null, unsubscribe ? 'List-Unsubscribe-Post: List-Unsubscribe=One-Click' : null,
    'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', wrap(text), '',
  ].filter((l) => l !== null).join('\r\n');
}

export async function email(server, msg) {
  const addr = (s) => (/<([^>]+)>/.exec(s)?.[1] ?? s).trim();
  return sendMail(server, { from: addr(msg.from), recipients: [addr(msg.to)], raw: compose(msg) });
}


