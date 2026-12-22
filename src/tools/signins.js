// Chris's sign-ins for his websites (user name and password), so the agents can sign in for him.
// They are kept in data/signins.json, encrypted by Windows for his own user account (DPAPI): copied to another PC or
// read by another user, the file is useless. A password leaves this file in one way only: straight into the password box
// of the very site it was saved for. It is never sent to a model, a page of this app, a chat, a log or memory.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';

let file = '', list = null;
export function initSignins(dataDir) { file = path.join(dataDir, 'signins.json'); list = null; }
const all = () => { if (!list) { try { list = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw new Error('The saved sign-ins could not be read'); list = []; } } return list; };
function save(next) { fs.writeFileSync(`${file}.new`, JSON.stringify(next, null, 2)); fs.renameSync(`${file}.new`, file); list = next; }

/** Encrypts or decrypts with the Windows account. The secret goes through the pipe, never on the command line. */
function dpapi(way, bytes) {
  return new Promise((yes, no) => {
    const code = `$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Security;$b=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim());$r=[Security.Cryptography.ProtectedData]::${way}($b,[Text.Encoding]::UTF8.GetBytes('marcus-signins'),'CurrentUser');[Console]::Out.Write([Convert]::ToBase64String($r))`;
    const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', code], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] }); let out = '';
    const timer = setTimeout(() => p.kill(), 20_000); p.stdout.on('data', (d) => { out += d; }); p.on('error', () => no(new Error('Windows could not protect the password')));
    p.on('exit', (c) => { clearTimeout(timer); c === 0 && out ? yes(Buffer.from(out, 'base64')) : no(new Error(way === 'Protect' ? 'Windows could not protect the password' : 'Windows could not open this password (it only works for the Windows user who saved it)')); });
    p.stdin.on('error', () => {}); p.stdin.end(Buffer.from(bytes).toString('base64'));
  });
}

// sites that sign in with another site's page
const SAME = { 'youtube.com': 'google.com', 'gmail.com': 'google.com', 'mail.google.com': 'google.com', 'twitter.com': 'x.com' };
// where the sign-in page is, for the usual ones
const PAGES = { 'google.com': 'https://accounts.google.com/', 'instagram.com': 'https://www.instagram.com/accounts/login/', 'facebook.com': 'https://www.facebook.com/login/', 'x.com': 'https://x.com/i/flow/login', 'tiktok.com': 'https://www.tiktok.com/login/phone-or-email/email', 'reddit.com': 'https://www.reddit.com/login/', 'linkedin.com': 'https://www.linkedin.com/login', 'twitch.tv': 'https://www.twitch.tv/login', 'discord.com': 'https://discord.com/login', 'pinterest.com': 'https://www.pinterest.com/login/', 'github.com': 'https://github.com/login' };
export const signinPage = (s) => s.page || PAGES[s.site] || `https://${s.site}/`;

/** "https://www.instagram.com/x" or "Instagram.com" -> "instagram.com" */
export function siteOf(raw) {
  let u; try { u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${String(raw).trim()}`); } catch { throw new Error('That is not a web address'); }
  const h = u.hostname.toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
  if (!/^([a-z0-9-]+\.)+[a-z][a-z0-9-]+$/.test(h)) throw new Error('Write the site as an address, for example instagram.com');
  // an address that many people share would let somebody else's page have the password
  if (/^(co|com|org|net|gov|ac|edu)\.[a-z]{2}$|^(github\.io|pages\.dev|vercel\.app|netlify\.app|web\.app|herokuapp\.com|blogspot\.com|wordpress\.com|workers\.dev|myshopify\.com|weebly\.com|wixsite\.com)$/.test(h)) throw new Error('Write the full address of the site');
  return SAME[h] || h;
}
/** Is this page part of the saved site? The site itself or something under it, over a safe connection only. */
export function fits(site, pageUrl) { try { const u = new URL(pageUrl), h = u.hostname.toLowerCase(); return u.protocol === 'https:' && (h === site || h.endsWith(`.${site}`)); } catch { return false; } }

/** What the pages and the agents may know: never a password. */
export const listSignins = () => all().map(({ id, name, site, page, user, on, used }) => ({ id, name, site, page, user, on: on !== false, used }));
export async function saveSignin({ id, name, site, page, user, password, on }) {
  const old = id ? all().find((s) => s.id === id) : null; if (id && !old) throw new Error('That sign-in is not there any more');
  const next = { ...(old || { id: randomUUID(), added: new Date().toISOString() }) };
  if (site !== undefined || !old) { const s = siteOf(site); if (old && s !== old.site && !password) throw new Error('Type the password again when you change the site'); next.site = s; }
  if (name !== undefined || !old) next.name = String(name || '').trim().slice(0, 60) || next.site; if (user !== undefined || !old) { next.user = String(user || '').trim().slice(0, 200); if (!next.user) throw new Error('The user name or e-mail is missing'); }
  if (page !== undefined) { next.page = String(page || '').trim(); if (next.page && !fits(next.site, next.page)) throw new Error(`The sign-in page must be on ${next.site} and begin with https://`); } if (next.page && !fits(next.site, next.page)) next.page = '';
  if (on !== undefined) next.on = !!on; if (password) next.secret = (await dpapi('Protect', String(password).slice(0, 500))).toString('base64'); if (!next.secret) throw new Error('The password is missing');
  save(old ? all().map((s) => s.id === id ? next : s) : [...all(), next]); return listSignins().find((s) => s.id === next.id);
}
export function deleteSignin(id) { save(all().filter((s) => s.id !== id)); }
/** The saved sign-ins that go with some words or a page. */
export function findSignins(words) {
  const q = String(words || '').toLowerCase().trim(), on = listSignins().filter((s) => s.on); if (!q) return on;
  const exact = on.filter((s) => s.name.toLowerCase() === q || s.site === q || fits(s.site, /^https?:/.test(q) ? q : `https://${q}`)); if (!exact.length && SAME[q]) return on.filter((s) => s.site === SAME[q]); return exact.length ? exact : on.filter((s) => s.name.toLowerCase().includes(q) || s.site.split('.').some((p) => p.length > 1 && p === q) || s.user.toLowerCase() === q);
}
/** For the browser only. Checks the page once more before the password is opened. */
export async function secretFor(id, pageUrl) {
  const s = all().find((x) => x.id === id); if (!s || s.on === false) throw new Error('That sign-in is not there or is switched off'); if (!fits(s.site, pageUrl)) throw new Error(`This page is not ${s.site}`);
  const text = (await dpapi('Unprotect', Buffer.from(s.secret, 'base64'))).toString('utf8'); return text;
}
export function markUsed(id) { save(all().map((s) => s.id === id ? { ...s, used: new Date().toISOString() } : s)); }
