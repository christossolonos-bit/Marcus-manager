// Gmail over IMAP, with a Gmail app password (GMAIL_USER, GMAIL_APP_PASSWORD in .env).
// Reading: the mailbox is always opened read-only, so nothing is deleted, moved, or even marked as read.
// Writing: the only thing ever added is a draft in the Drafts folder (when Chris asks). Nothing is ever sent.
import { ImapFlow } from 'imapflow';

export const emailEnabled = () => !!(process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD);

let queue = Promise.resolve(); // one mailbox session at a time

/** Opens a read-only session on a folder, runs job(client), and always logs out. */
function withMailbox(folder, job, { open = true } = {}) {
  const run = async () => {
    const client = new ImapFlow({
      host: process.env.IMAP_HOST || 'imap.gmail.com', port: Number(process.env.IMAP_PORT || 993), secure: true,
      auth: { user: process.env.GMAIL_USER, pass: String(process.env.GMAIL_APP_PASSWORD).replace(/\s+/g, '') },
      logger: false, socketTimeout: 30000,
    });
    client.on('error', () => {}); // a dropped connection is reported by the job itself
    try {
      await client.connect();
    } catch (e) {
      throw new Error(/auth|credential|Invalid/i.test(e.responseText || e.message)
        ? 'Gmail refused the sign-in. Check GMAIL_USER and GMAIL_APP_PASSWORD in .env (it must be an app password, not the normal one).'
        : `Could not reach Gmail: ${e.message}`);
    }
    try {
      if (open) await client.mailboxOpen(folder, { readOnly: true });
      return await job(client);
    } finally {
      await client.logout().catch(() => client.close());
    }
  };
  const p = queue.then(run, run);
  queue = p.catch(() => {});
  return p;
}

const FOLDERS = { inbox: 'INBOX', sent: '[Gmail]/Sent Mail', all: '[Gmail]/All Mail', spam: '[Gmail]/Spam', starred: '[Gmail]/Starred', important: '[Gmail]/Important' };
const folderOf = (f) => FOLDERS[String(f || 'inbox').toLowerCase()] || 'INBOX';
const who = (list) => (list || []).map((a) => a.name ? `${a.name} <${a.address}>` : a.address).join(', ');
const when = (d) => d ? new Date(d).toLocaleString('en-GB', { timeZone: process.env.TIMEZONE || 'Europe/Nicosia', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';

/** Short list entries for messages with these UIDs (newest first). */
async function summaries(client, uids, limit) {
  const pick = uids.slice(-limit).reverse();
  if (!pick.length) return [];
  const out = [];
  for await (const m of client.fetch(pick, { uid: true, envelope: true, flags: true, internalDate: true }, { uid: true })) {
    out.push({ id: m.uid, from: who(m.envelope.from), subject: m.envelope.subject || '(no subject)', date: m.internalDate, unread: !m.flags.has('\\Seen') });
  }
  return out.sort((a, b) => b.date - a.date);
}

/**
 * Lists or searches emails.
 * opts: { folder, unread, query (Gmail search words, e.g. "from:bank invoice"), days, limit }
 */
export async function findEmails({ folder, unread, query, days, limit = 10 } = {}) {
  limit = Math.max(1, Math.min(25, Number(limit) || 10));
  return withMailbox(folderOf(folder), async (client) => {
    const criteria = {};
    if (unread) criteria.seen = false;
    if (days) criteria.since = new Date(Date.now() - Number(days) * 86400000);
    if (query) criteria.gmraw = String(query).slice(0, 200); // Gmail's own search syntax
    const uids = await client.search(Object.keys(criteria).length ? criteria : { all: true }, { uid: true });
    return { total: uids.length, items: await summaries(client, uids, limit) };
  });
}

/** Inbox emails newer than afterUid (for the watcher). Returns { lastUid, items }. afterUid 0: just the current last id. */
export async function newEmails(afterUid) {
  return withMailbox('INBOX', async (client) => {
    const lastUid = (client.mailbox.uidNext || 1) - 1;
    if (!afterUid || lastUid <= afterUid) return { lastUid, items: [] };
    const uids = (await client.search({ uid: `${afterUid + 1}:*` }, { uid: true })).filter((u) => u > afterUid);
    return { lastUid, items: await summaries(client, uids, 10) };
  });
}

/** HTML -> readable text. */
function htmlToText(html) {
  return html.replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, '\n').replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n\n').trim();
}

/** Finds the text/plain (or else text/html) part and the attachment names in a body structure. */
function parts(node, found = { text: null, html: null, files: [] }) {
  if (node.childNodes) for (const c of node.childNodes) parts(c, found);
  else if (node.disposition === 'attachment' || node.dispositionParameters?.filename) found.files.push(node.dispositionParameters?.filename || node.parameters?.name || 'attachment');
  else if (node.type === 'text/plain' && !found.text) found.text = node.part || '1';
  else if (node.type === 'text/html' && !found.html) found.html = node.part || '1';
  return found;
}

/** Reads one email in full (by its id from a list or search). Doesn't mark it as read. */
export async function readEmail(id, folder) {
  return withMailbox(folderOf(folder), async (client) => {
    const m = await client.fetchOne(String(id), { uid: true, envelope: true, bodyStructure: true, internalDate: true }, { uid: true });
    if (!m) throw new Error(`No email with id ${id} in that folder.`);
    const p = parts(m.bodyStructure);
    let body = '';
    const part = p.text || p.html;
    if (part) {
      const { content } = await client.download(String(id), part, { uid: true });
      const chunks = []; let size = 0;
      for await (const c of content) { chunks.push(c); size += c.length; if (size > 400000) break; }
      body = Buffer.concat(chunks).toString('utf8');
      if (!p.text) body = htmlToText(body);
    }
    return {
      id: m.uid, from: who(m.envelope.from), to: who(m.envelope.to), cc: who(m.envelope.cc),
      subject: m.envelope.subject || '(no subject)', date: m.internalDate,
      body: body.replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim().slice(0, 6000), attachments: p.files,
    };
  });
}

export const emailWhen = when;

/** MIME "encoded-word" for non-English subjects and names. */
const enc = (t) => /^[\x20-\x7e]*$/.test(t) ? t : `=?UTF-8?B?${Buffer.from(t, 'utf8').toString('base64')}?=`;

/**
 * Saves a draft in Gmail's Drafts folder (never sends). reply: the id of an inbox email being answered,
 * so the draft joins that conversation. Returns { to, subject }.
 */
export async function saveDraft({ to, cc, subject, body, replyTo, replyFolder }) {
  let inReplyTo = '', references = '';
  if (replyTo) {
    const orig = await withMailbox(folderOf(replyFolder), (client) => client.fetchOne(String(replyTo), { uid: true, envelope: true, headers: ['references'] }, { uid: true }));
    if (!orig) throw new Error(`No email with id ${replyTo} to reply to.`);
    to ||= orig.envelope.replyTo?.[0]?.address || orig.envelope.from?.[0]?.address;
    subject ||= /^re:/i.test(orig.envelope.subject || '') ? orig.envelope.subject : `Re: ${orig.envelope.subject || ''}`;
    inReplyTo = orig.envelope.messageId || '';
    const refs = String(orig.headers || '').replace(/^references:\s*/i, '').replace(/\s+/g, ' ').trim();
    references = [refs, inReplyTo].filter(Boolean).join(' ');
  }
  const clean = (x) => String(x || '').replace(/[\r\n]+/g, ' ').trim();
  if (!clean(to)) throw new Error('A draft needs a recipient (to).');
  const lines = [
    `From: ${process.env.GMAIL_USER}`, `To: ${clean(to)}`, cc ? `Cc: ${clean(cc)}` : '', `Subject: ${enc(clean(subject) || '(no subject)')}`,
    `Date: ${new Date().toUTCString()}`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64',
    inReplyTo ? `In-Reply-To: ${inReplyTo}` : '', references ? `References: ${references}` : '',
  ].filter(Boolean);
  const raw = `${lines.join('\r\n')}\r\n\r\n${Buffer.from(String(body || '').replace(/\r?\n/g, '\r\n'), 'utf8').toString('base64').replace(/.{76}/g, '$&\r\n')}\r\n`;
  await withMailbox(null, (client) => client.append('[Gmail]/Drafts', raw, ['\\Draft', '\\Seen']), { open: false });
  return { to: clean(to), subject: clean(subject) || '(no subject)' };
}
