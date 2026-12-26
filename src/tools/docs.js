// Documents: reads PDF, Word, Excel and PowerPoint files, and makes Word, Excel and PDF files.
// Office files are zips of XML, so they are read and written here directly. PDFs are read with pdftotext (it comes with
// Git for Windows; Python's pypdf is the fallback), scanned ones are looked at by the vision model page by page, and new
// ones are printed by Microsoft Edge without a window. Nothing leaves the PC except what goes to the models.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';

export const DOC = /\.(pdf|docx|docm|xlsx|xlsm|pptx|pptm)$/i;
export const OLD_DOC = /\.(doc|xls|ppt|rtf|odt|ods|pages|numbers)$/i;
const MAX_FILE = 60 * 1024 * 1024, MAX_PART = 80 * 1024 * 1024;

// ---------- zip ----------
/** Opens a zip: get(name) gives a part as text, or null. */
function unzip(buf) {
  let end = buf.length - 22; while (end >= 0 && end > buf.length - 66000 && buf.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0 || buf.readUInt32LE(end) !== 0x06054b50) throw new Error('This file is damaged or locked with a password, so it cannot be opened.');
  const parts = new Map(); let at = buf.readUInt32LE(end + 16), used = 0;
  for (let i = buf.readUInt16LE(end + 10); i > 0 && at + 46 <= buf.length && buf.readUInt32LE(at) === 0x02014b50; i--) {
    const n = buf.readUInt16LE(at + 28);
    parts.set(buf.toString('utf8', at + 46, at + 46 + n), { how: buf.readUInt16LE(at + 10), size: buf.readUInt32LE(at + 20), at: buf.readUInt32LE(at + 42) });
    at += 46 + n + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  }
  return {
    names: [...parts.keys()],
    get(name) {
      const p = parts.get(name); if (!p) return null;
      const from = p.at + 30 + buf.readUInt16LE(p.at + 26) + buf.readUInt16LE(p.at + 28), raw = buf.subarray(from, from + p.size);
      const out = p.how === 0 ? raw : zlib.inflateRawSync(raw, { maxOutputLength: MAX_PART });
      if ((used += out.length) > 2 * MAX_PART) throw new Error('This file is too big to open here.');
      return out.toString('utf8');
    },
  };
}
function zip(parts) {
  const out = [], dir = []; let at = 0;
  for (const [name, text] of parts) {
    const n = Buffer.from(name), data = Buffer.from(text), z = zlib.deflateRawSync(data), h = Buffer.alloc(30), d = Buffer.alloc(46), crc = zlib.crc32(data);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x800, 6); h.writeUInt16LE(8, 8); h.writeUInt16LE(0x21, 12); h.writeUInt32LE(crc, 14); h.writeUInt32LE(z.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(n.length, 26);
    d.writeUInt32LE(0x02014b50, 0); d.writeUInt16LE(20, 4); h.copy(d, 6, 4, 28); d.writeUInt32LE(at, 42);
    out.push(h, n, z); dir.push(d, n); at += 30 + n.length + z.length;
  }
  const c = Buffer.concat(dir), e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(parts.length, 8); e.writeUInt16LE(parts.length, 10); e.writeUInt32LE(c.length, 12); e.writeUInt32LE(at, 16);
  return Buffer.concat([...out, c, e]);
}

// ---------- reading Office files ----------
const plain = (s) => s.replace(/&(lt|gt|quot|apos|amp|#x[0-9a-f]+|#\d+);/gi, (m, k) => ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' })[k.toLowerCase()] ?? String.fromCodePoint(Math.min(0x10ffff, /^#x/i.test(k) ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10))));
const attr = (tag, name) => { const m = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(tag); return m ? plain(m[1]) : ''; };
const rels = (z, name) => Object.fromEntries([...(z.get(name) || '').matchAll(/<Relationship\s[^>]*>/g)].map((m) => [attr(m[0], 'Id'), attr(m[0], 'Target')]));

function readDocx(z) {
  const xml = z.get('word/document.xml'); if (!xml) throw new Error('This does not look like a Word document.');
  const text = (x) => { let t = ''; for (const m of x.replace(/<w:pPr>[\s\S]*?<\/w:pPr>|<w:(del|moveFrom)\s[\s\S]*?<\/w:\1>/g, '').matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:(tab|br|cr)\b[^>]*\/>/g)) t += m[1] !== undefined ? plain(m[1]) : m[2] === 'tab' ? '\t' : '\n'; return t; };
  const para = (x) => { const s = text(x).trimEnd(); if (!s.trim()) return ''; const h = /<w:pStyle w:val="(?:Heading|berschrift|Titre)(\d)"/i.exec(x); return h ? `${'#'.repeat(+h[1])} ${s}` : /<w:pStyle w:val="Title"/.test(x) ? `# ${s}` : /<w:numPr>/.test(x) ? `- ${s}` : s; };
  const body = xml.replace(/<w:tbl>(?:(?!<w:tbl>)[\s\S])*?<\/w:tbl>/g, (t) => `<w:p><w:t>${[...t.matchAll(/<w:tr\b[\s\S]*?<\/w:tr>/g)].map((r) => `| ${[...r[0].matchAll(/<w:tc>[\s\S]*?<\/w:tc>/g)].map((c) => text(c[0].replace(/<\/w:p>(?!<\/w:tc>)/g, '</w:p><w:t> </w:t>')).replace(/\s+/g, ' ').trim()).join(' | ')} |`).join('\n').replace(/&/g, '&amp;').replace(/</g, '&lt;')}</w:t></w:p>`);
  const out = [...body.matchAll(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g)].map((m) => para(m[0])).filter(Boolean);
  const notes = z.get('word/footnotes.xml'); if (notes) { const n = [...notes.matchAll(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g)].map((m) => text(m[0]).trim()).filter(Boolean); if (n.length) out.push(`Footnotes:\n${n.join('\n')}`); }
  return out.join('\n');
}

const colNo = (ref) => { let n = 0; for (const c of /^[A-Z]+/.exec(ref)?.[0] || 'A') n = n * 26 + c.charCodeAt(0) - 64; return n; };
const DATE_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);
function readXlsx(z) {
  const book = z.get('xl/workbook.xml'); if (!book) throw new Error('This does not look like an Excel workbook.');
  const shared = [...(z.get('xl/sharedStrings.xml') || '').matchAll(/<si>([\s\S]*?)<\/si>|<si\/>/g)].map((m) => [...(m[1] || '').replace(/<rPh[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((t) => plain(t[1])).join(''));
  const st = z.get('xl/styles.xml') || '', custom = Object.fromEntries([...st.matchAll(/<numFmt\s[^>]*>/g)].map((m) => [attr(m[0], 'numFmtId'), attr(m[0], 'formatCode')]));
  const isDate = [...(/<cellXfs[\s\S]*?<\/cellXfs>/.exec(st)?.[0] || '').matchAll(/<xf\s[^>]*>/g)].map((m) => { const id = attr(m[0], 'numFmtId'); return DATE_IDS.has(+id) || /[ymdh]/i.test((custom[id] || '').replace(/"[^"]*"|\[[^\]]*\]|\\./g, '')); });
  const from1904 = /date1904="(1|true)"/.test(book), where = rels(z, 'xl/_rels/workbook.xml.rels'), out = [];
  for (const s of book.matchAll(/<sheet\s[^>]*>/g)) {
    const target = where[attr(s[0], 'r:id')] || '', xml = z.get(target.startsWith('/') ? target.slice(1) : `xl/${target}`); if (!xml) continue;
    const lines = [];
    for (const r of xml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
      const cells = [];
      for (const c of r[2].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const v = /<v>([\s\S]*?)<\/v>/.exec(c[2] || '')?.[1], f = /<f\b[^>]*>([\s\S]*?)<\/f>/.exec(c[2] || '')?.[1]; let t = attr(c[1], 't'), x = ''; if (t === 'n') t = '';
        if (t === 's') x = shared[+v] ?? ''; else if (t === 'inlineStr') x = [...(c[2] || '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => plain(m[1])).join(''); else if (t === 'b') x = v === '1' ? 'TRUE' : 'FALSE';
        else if (v !== undefined) { x = plain(v); if (!t && isDate[+attr(c[1], 's') || 0] && x !== '' && !isNaN(x)) { const d = new Date(Math.round((+x - 25569 + (from1904 ? 1462 : 0)) * 864e5)); if (!isNaN(d)) x = +x < 1 ? d.toISOString().slice(11, 16) : d.toISOString().slice(0, +x % 1 ? 16 : 10).replace('T', ' '); } else if (!t && /\.\d{10,}$/.test(x)) x = String(+(+x).toPrecision(12)); } else if (f) x = `=${plain(f)} (not calculated yet)`;
        cells[(attr(c[1], 'r') ? colNo(attr(c[1], 'r')) : cells.length + 1) - 1] = x.replace(/\s+/g, ' ').trim();
      }
      if (cells.some(Boolean)) lines.push(`${attr(r[1], 'r') || lines.length + 1}: ${Array.from(cells, (x) => x || '').join(' | ')}`);
    }
    out.push(`## Sheet "${attr(s[0], 'name')}"${/state="(hidden|veryHidden)"/.test(s[0]) ? ' (hidden)' : ''} (row number: cells from column A)\n${lines.join('\n') || '(empty)'}`);
  }
  return out.join('\n\n');
}

function readPptx(z) {
  const n = (s) => +/(\d+)\.xml$/.exec(s)[1], slides = z.names.filter((x) => /^ppt\/slides\/slide\d+\.xml$/.test(x)).sort((a, b) => n(a) - n(b));
  return slides.map((s, i) => `## Slide ${i + 1}\n${[...z.get(s).matchAll(/<a:p>[\s\S]*?<\/a:p>/g)].map((p) => [...p[0].matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)].map((t) => plain(t[1])).join('')).filter((t) => t.trim()).join('\n')}`).join('\n\n');
}

// ---------- PDFs ----------
function run(exe, args, { ms = 40000, input } = {}) {
  return new Promise((yes, no) => {
    const p = spawn(exe, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }), out = []; let err = '', size = 0;
    const timer = setTimeout(() => { p.kill(); no(new Error('It took too long.')); }, ms);
    p.stdout.on('data', (d) => { if ((size += d.length) < 60e6) out.push(d); }); p.stderr.on('data', (d) => { err = (err + d).slice(-500); });
    p.on('error', (e) => { clearTimeout(timer); no(e); }); p.on('close', (c) => { clearTimeout(timer); c === 0 ? yes(Buffer.concat(out).toString('utf8')) : no(new Error(err.trim() || `code ${c}`)); }); p.stdin.on('error', () => {}); p.stdin.end(input);
  });
}
const PDFTOTEXT = () => [process.env.PDFTOTEXT_PATH, 'C:\\Program Files\\Git\\mingw64\\bin\\pdftotext.exe', path.join(os.homedir(), 'AppData\\Local\\Programs\\Git\\mingw64\\bin\\pdftotext.exe')].find((p) => p && fs.existsSync(p));
/** The text of each page, or null when no PDF reader is there. */
async function pdfPages(full) {
  let t = null, why = '';
  const exe = PDFTOTEXT();
  if (exe) try { t = await run(exe, ['-table', '-enc', 'UTF-8', full, '-']); } catch (e) { why = e.message; }
  if (t === null && !/password/i.test(why)) try { t = await run('python', ['-I', '-c', 'import sys,pypdf\nsys.stdout.reconfigure(encoding="utf-8")\nfor p in pypdf.PdfReader(sys.argv[1]).pages: sys.stdout.write((p.extract_text() or "")+"\\f")', full]); } catch (e) { why ||= e.message; }
  if (/password/i.test(why)) throw new Error('This PDF is locked with a password. Chris can open it, print it to a new PDF without the password, and give you that one.');
  if (t === null) return null;
  const pages = t.split('\f'); if (!pages.at(-1).trim()) pages.pop();
  return pages.map((p) => p.replace(/[ \t]{3,}/g, '   ').replace(/[ \t]+$/gm, '').replace(/\n\s*\n(?=.*\S)/g, '\n').trim());
}
/** Pictures of PDF pages, drawn by Windows itself, with the text Windows' own reader finds on them (Greek and English, offline). */
async function pdfPictures(full, pages) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marcus-pdf-'));
  const code = `$ProgressPreference='SilentlyContinue';$ErrorActionPreference='Stop';$j=[Console]::In.ReadToEnd()|ConvertFrom-Json
Add-Type -AssemblyName System.Runtime.WindowsRuntime
[void][Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime];[void][Windows.Data.Pdf.PdfDocument,Windows.Data.Pdf,ContentType=WindowsRuntime];[void][Windows.Storage.Streams.InMemoryRandomAccessStream,Windows.Storage.Streams,ContentType=WindowsRuntime]
$m=[System.WindowsRuntimeSystemExtensions].GetMethods()|?{$_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1};$op=($m|?{$_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1'})[0];$ac=($m|?{$_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction'})[0]
function W($o,$t){$k=$op.MakeGenericMethod($t).Invoke($null,@($o));[void]$k.Wait(20000);$k.Result}
$f=W ([Windows.Storage.StorageFile]::GetFileFromPathAsync($j.file)) ([Windows.Storage.StorageFile]);$d=W ([Windows.Data.Pdf.PdfDocument]::LoadFromFileAsync($f)) ([Windows.Data.Pdf.PdfDocument])
[Console]::Out.Write($d.PageCount);$langs=@()
try{[void][Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime];[void][Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime];[void][Windows.Graphics.Imaging.SoftwareBitmap,Windows.Graphics.Imaging,ContentType=WindowsRuntime];$all=@([Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages);$langs=@(foreach($q in 'el','en'){$all|?{$_.LanguageTag -like "$q*"}|select -First 1})}catch{}
foreach($n in $j.pages){if($n -gt $d.PageCount){continue};$p=$d.GetPage($n-1);$s=New-Object Windows.Storage.Streams.InMemoryRandomAccessStream;$o=New-Object Windows.Data.Pdf.PdfPageRenderOptions;$o.DestinationWidth=[uint32]1500
[void]$ac.Invoke($null,@($p.RenderToStreamAsync($s,$o))).Wait(20000);$r=[System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($s.GetInputStreamAt(0));$w=[IO.File]::Create((Join-Path $j.dir "$n.png"));$r.CopyTo($w);$w.Close();$p.Dispose()
try{$b=W ((W ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($s)) ([Windows.Graphics.Imaging.BitmapDecoder])).GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap]);foreach($l in $langs){$t=W ([Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($l).RecognizeAsync($b)) ([Windows.Media.Ocr.OcrResult])
$x=@($t.Lines|%{$_.Words}|%{"$([int]$_.BoundingRect.X)\`t$([int]$_.BoundingRect.Y)\`t$([int]$_.BoundingRect.Width)\`t$([int]$_.BoundingRect.Height)\`t$($_.Text)"});[IO.File]::WriteAllLines((Join-Path $j.dir "$n.$($l.LanguageTag.Substring(0,2)).txt"),[string[]]$x)}}catch{}}`;
  try {
    const count = +(await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(code, 'utf16le').toString('base64')], { input: JSON.stringify({ file: path.resolve(full), dir: path.resolve(dir), pages }).replace(/[\u0080-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`), ms: 60000 }));
    return { count, pictures: pages.filter((n) => fs.existsSync(path.join(dir, `${n}.png`))).map((n) => ({ n, text: rows(dir, n), url: `data:image/png;base64,${fs.readFileSync(path.join(dir, `${n}.png`)).toString('base64')}` })) };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

/** The words Windows read on a page, put back into rows: words at the same height belong together, a wide gap is a new column. */
function rows(dir, n) {
  const read = (l) => { try { return fs.readFileSync(path.join(dir, `${n}.${l}.txt`), 'utf8').split(/\r?\n/).filter(Boolean).map((s) => { const [x, y, w, h, t] = s.split('\t'); return { x: +x, y: +y + h / 2, r: +x + +w, h: +h, t }; }); } catch { return []; } };
  const el = read('el'), en = read('en'), letters = el.map((w) => w.t).join(''), greek = (letters.match(/\p{Script=Greek}/gu) || []).length > letters.length * 0.2, words = (greek || !en.length ? el : en).sort((a, b) => a.y - b.y), out = [];
  for (const w of words) { const row = out.at(-1); if (row && Math.abs(w.y - row.y) < Math.max(row.h, w.h) * 0.5) { row.w.push(w); row.y += (w.y - row.y) / row.w.length; } else out.push({ y: w.y, h: w.h, w: [w] }); }
  return out.map((r) => r.w.sort((a, b) => a.x - b.x).map((w, i, l) => `${i ? w.x - l[i - 1].r > r.h * 1.6 ? '   ' : ' ' : ''}${w.t}`).join('')).join('\n').trim();
}
/** Windows' own reader is quick, offline and good at print. Only a page it finds next to nothing on (handwriting, a poor photo) goes to the vision model. */
async function readPicture(p, see) {
  if (p.text.replace(/[^\p{L}\p{N}]/gu, '').length >= 30) return { text: p.text };
  let slow; const late = new Promise((_, no) => { slow = setTimeout(() => no(new Error('too slow')), 35_000); });
  try { if (!see) throw new Error('no picture model'); return { text: await Promise.race([see(p.url, 'This is a scanned page of a document. Write out all the text on it exactly as it stands, in its own language, in reading order, with every number, date and amount. Put table rows on their own lines with | between the cells. Mark anything you cannot read as [unclear]. Write only the text of the page.'), late]) }; }
  catch (e) { if (p.text) return { text: p.text }; throw new Error('This is a scan, and the picture reader is not answering right now. The file is fine: try again in a minute.'); } finally { clearTimeout(slow); }
}

const PART = 45_000, SCAN_PAGES = 5;
/** Splits long text at line ends, so nothing is cut in the middle. */
function partOf(text, part) {
  const cuts = [0]; while (text.length - cuts.at(-1) > PART) { const to = text.lastIndexOf('\n', cuts.at(-1) + PART); cuts.push(to > cuts.at(-1) + PART / 2 ? to + 1 : cuts.at(-1) + PART); }
  const n = Math.max(1, Math.min(cuts.length, Number(part) || 1)); return { text: text.slice(cuts[n - 1], cuts[n]), part: n, parts: cuts.length };
}
/** Reads a document. see(picture, question) is the vision model, for scans. Returns { text, part, parts, about }. */
export async function readDocument(full, { part = 1, see } = {}) {
  if (OLD_DOC.test(full)) throw new Error('This is an older kind of file that cannot be read here. Chris can open it and save it as .docx, .xlsx or .pdf.');
  if (!fs.existsSync(full)) throw new Error('No such file.');
  if (fs.statSync(full).size > MAX_FILE) throw new Error('This file is over 60 MB, which is too big to read here.');
  if (/\.pdf$/i.test(full)) {
    const pages = await pdfPages(full), empty = !pages || pages.join('').replace(/\s/g, '').length < 25 * Math.max(1, Math.min(pages.length, 4));
    if (!empty) { const r = partOf(pages.map((p, i) => `--- Page ${i + 1} ---\n${p || '(a picture, or an empty page)'}`).join('\n\n'), part); return { ...r, about: `PDF, ${pages.length} page${pages.length === 1 ? '' : 's'}` }; }
    const from = (Math.max(1, Number(part) || 1) - 1) * SCAN_PAGES, want = Array.from({ length: SCAN_PAGES }, (_, i) => from + i + 1), { count, pictures } = await pdfPictures(full, want);
    if (!pictures.length) throw new Error('There is no such part of this document.');
    const got = await Promise.all(pictures.map((p) => readPicture(p, see))), texts = got.map((g, i) => `--- Page ${pictures[i].n} ---\n${g.text}`);
    return { text: texts.join('\n\n'), part: from / SCAN_PAGES + 1, parts: Math.ceil(count / SCAN_PAGES), about: `scanned PDF, ${count} page${count === 1 ? '' : 's'}, read from pictures, so some letters and numbers can be wrong: tell Chris to check important numbers` };
  }
  const z = unzip(fs.readFileSync(full)), kind = /\.doc/i.test(full) ? 'Word document' : /\.xls/i.test(full) ? 'Excel workbook' : 'PowerPoint presentation';
  return { ...partOf(kind[0] === 'W' ? readDocx(z) : kind[0] === 'E' ? readXlsx(z) : readPptx(z), part), about: kind };
}

// ---------- making documents ----------
const esc = (s) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** Simple Markdown -> blocks: headings, lists, tables, rules, paragraphs. */
function blocks(md) {
  const out = [], lines = String(md || '').replace(/\r/g, '').split('\n'); let m;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i], t = l.trim(); if (!t) { out.push(null); continue; }
    if ((m = /^(#{1,6})\s+(.*)$/.exec(t))) out.push({ k: 'h', n: Math.min(3, m[1].length), t: m[2].replace(/\s#+$/, '') });
    else if (/^([-*_])(\s*\1){2,}$/.test(t)) out.push({ k: 'hr' });
    else if (/^\|.*\|$/.test(t)) { const rows = []; for (; i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i]); i++) { const c = lines[i].trim().slice(1, -1).split(/(?<!\\)\|/).map((x) => x.trim().replace(/\\\|/g, '|')); if (!c.every((x) => /^:?-{2,}:?$/.test(x))) rows.push(c); } i--; if (rows.length) out.push({ k: 'table', rows }); }
    else if ((m = /^(\s*)[-*•]\s+(.*)$/.exec(l))) out.push({ k: 'li', deep: Math.min(3, Math.floor(m[1].replace(/\t/g, '  ').length / 2)), t: m[2] });
    else if ((m = /^(\s*)(\d+)[.)]\s+(.*)$/.exec(l))) out.push({ k: 'li', num: +m[2], deep: Math.min(3, Math.floor(m[1].replace(/\t/g, '  ').length / 2)), t: m[3] });
    else if (out.at(-1)?.k === 'p') out.at(-1).t += `\n${t}`; else out.push({ k: 'p', t });
  }
  return out.filter(Boolean);
}
/** **bold**, *italic* and [words](link) in a line -> pieces. */
function pieces(t) {
  const out = []; let at = 0; const re = /\*\*(.+?)\*\*|__(.+?)__|(?<![\w*])\*(?!\s)([^*]+?)\*(?!\w)|\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)|`([^`]+)`/g;
  for (const m of t.matchAll(re)) { if (m.index > at) out.push({ t: t.slice(at, m.index) }); out.push(m[1] || m[2] ? { t: m[1] || m[2], b: 1 } : m[3] ? { t: m[3], i: 1 } : m[4] ? { t: m[4] === m[5] ? m[4] : `${m[4]} (${m[5]})` } : { t: m[6] }); at = m.index + m[0].length; }
  if (at < t.length) out.push({ t: t.slice(at) }); return out;
}

function makeDocx(md) {
  const runs = (t, bold) => pieces(t).map((p) => `<w:r>${p.b || p.i || bold ? `<w:rPr>${p.b || bold ? '<w:b/>' : ''}${p.i ? '<w:i/>' : ''}</w:rPr>` : ''}${p.t.split('\n').map((x) => `<w:t xml:space="preserve">${esc(x)}</w:t>`).join('<w:br/>')}</w:r>`).join('');
  const line = '<w:top w:val="single" w:sz="4" w:color="BFC7D1"/><w:left w:val="single" w:sz="4" w:color="BFC7D1"/><w:bottom w:val="single" w:sz="4" w:color="BFC7D1"/><w:right w:val="single" w:sz="4" w:color="BFC7D1"/>';
  const body = blocks(md).map((b) => {
    if (b.k === 'h') return `<w:p><w:pPr><w:pStyle w:val="Heading${b.n}"/></w:pPr>${runs(b.t)}</w:p>`;
    if (b.k === 'hr') return '<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="BFC7D1"/></w:pBdr></w:pPr></w:p>';
    if (b.k === 'li') { const left = 425 * (b.deep + 1); return `<w:p><w:pPr><w:tabs><w:tab w:val="left" w:pos="${left}"/></w:tabs><w:spacing w:after="60"/><w:ind w:left="${left}" w:hanging="360"/></w:pPr><w:r><w:t>${b.num !== undefined ? `${b.num}.` : '•'}</w:t><w:tab/></w:r>${runs(b.t)}</w:p>`; }
    if (b.k === 'table') { const n = Math.max(...b.rows.map((r) => r.length)), w = Math.floor(9638 / n); return `<w:tbl><w:tblPr><w:tblW w:w="${w * n}" w:type="dxa"/><w:tblBorders>${line}<w:insideH w:val="single" w:sz="4" w:color="BFC7D1"/><w:insideV w:val="single" w:sz="4" w:color="BFC7D1"/></w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${`<w:gridCol w:w="${w}"/>`.repeat(n)}</w:tblGrid>${b.rows.map((r, i) => `<w:tr>${Array.from({ length: n }, (_, c) => `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${i ? '' : '<w:shd w:val="clear" w:color="auto" w:fill="EAF1F6"/>'}</w:tcPr><w:p><w:pPr><w:spacing w:before="40" w:after="40"/></w:pPr>${runs(r[c] || '', !i)}</w:p></w:tc>`).join('')}</w:tr>`).join('')}</w:tbl><w:p/>`; }
    return `<w:p>${runs(b.t)}</w:p>`;
  }).join('');
  const head = (n, size, before) => `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="${before}" w:after="100"/><w:outlineLvl w:val="${n - 1}"/></w:pPr><w:rPr><w:b/><w:color w:val="1F3B57"/><w:sz w:val="${size}"/></w:rPr></w:style>`;
  const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  return zip([
    ['[Content_Types].xml', `${X}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`],
    ['_rels/.rels', `${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`],
    ['word/_rels/document.xml.rels', `${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['word/styles.xml', `${X}<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="140" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>${head(1, 34, 240)}${head(2, 27, 260)}${head(3, 23, 200)}</w:styles>`],
    ['word/document.xml', `${X}<w:document ${W}><w:body>${body || '<w:p/>'}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr></w:body></w:document>`],
  ]);
}

const colName = (n) => { let s = ''; for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; };
// formulas that fetch, open or run something have no place in a sheet an agent makes
const BAD_FORMULA = /WEBSERVICE|FILTERXML|HYPERLINK|IMPORT|DDE|CALL|REGISTER|EXEC|RTD|INDIRECT|\||\[|!?'?\\\\|https?:/i;
function makeXlsx(sheets) {
  const list = (Array.isArray(sheets) ? sheets : []).filter((s) => Array.isArray(s?.rows)).slice(0, 20); if (!list.length) throw new Error('An Excel file needs sheets: [{"name": "Sheet 1", "rows": [["Item","Price"],["Milk",1.5]]}].');
  const taken = new Set(), names = list.map((s, i) => { let n = String(s.name || `Sheet ${i + 1}`).replace(/[\\/?*[\]:]/g, ' ').trim().slice(0, 28) || `Sheet ${i + 1}`; while (taken.has(n.toLowerCase())) n = `${n.slice(0, 25)} ${i + 1}`; taken.add(n.toLowerCase()); return n; });
  const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', M = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"', R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const sheet = (s) => {
    const rows = s.rows.slice(0, 20000).map((r) => (Array.isArray(r) ? r : [r]).slice(0, 200)), wide = []; rows.forEach((r) => r.forEach((v, c) => { wide[c] = Math.max(wide[c] || 8, Math.min(60, String(v ?? '').length + 2)); }));
    const cell = (v, r, c) => {
      const at = `${colName(c + 1)}${r + 1}`, st = r ? '' : ' s="1"'; if (v === null || v === undefined || v === '') return '';
      if (typeof v === 'number' && isFinite(v)) return `<c r="${at}"${st}><v>${v}</v></c>`; if (typeof v === 'boolean') return `<c r="${at}"${st} t="b"><v>${v ? 1 : 0}</v></c>`;
      const t = String(v); if (r && /^=/.test(t) && t.length < 1000 && !BAD_FORMULA.test(t)) return `<c r="${at}"><f>${esc(t.slice(1))}</f></c>`;
      if (r && /^-?(0|[1-9]\d{0,14})(\.\d+)?$/.test(t)) return `<c r="${at}"><v>${t}</v></c>`; // (0123… stays text: a phone number)
      return `<c r="${at}"${st} t="inlineStr"><is><t xml:space="preserve">${esc(t)}</t></is></c>`;
    };
    return `${X}<worksheet ${M}><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>${wide.length ? `<cols>${Array.from(wide, (w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w || 9}" customWidth="1"/>`).join('')}</cols>` : ''}<sheetData>${rows.map((r, i) => `<row r="${i + 1}">${r.map((v, c) => cell(v, i, c)).join('')}</row>`).join('')}</sheetData></worksheet>`;
  };
  return zip([
    ['[Content_Types].xml', `${X}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${list.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels', `${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${X}<workbook ${M} xmlns:r="${R}"><sheets>${names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets><calcPr fullCalcOnLoad="1"/></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${R}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${list.length + 1}" Type="${R}/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', `${X}<styleSheet ${M}><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEAF1F6"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf xfId="0"/><xf xfId="0" fontId="1" fillId="2" applyFont="1" applyFill="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`],
    ...list.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheet(s)]),
  ]);
}

const EDGE = () => [process.env.BROWSER_PATH, 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find((p) => p && fs.existsSync(p));
async function makePdf(md) {
  const exe = EDGE(); if (!exe) throw new Error('Microsoft Edge was not found, and it is needed to make a PDF. Make a Word document instead.');
  const runs = (t) => pieces(t).map((p) => `${p.b ? '<b>' : p.i ? '<i>' : ''}${esc(p.t).replace(/\n/g, '<br>')}${p.b ? '</b>' : p.i ? '</i>' : ''}`).join('');
  const body = blocks(md).map((b) => b.k === 'h' ? `<h${b.n}>${runs(b.t)}</h${b.n}>` : b.k === 'hr' ? '<hr>' : b.k === 'li' ? `<div class="li" style="margin-left:${b.deep * 7 + 2}mm"><span>${b.num !== undefined ? `${b.num}.` : '•'}</span><div>${runs(b.t)}</div></div>`
    : b.k === 'table' ? `<table>${b.rows.map((r, i) => `<tr>${r.map((c) => `<${i ? 'td' : 'th'}>${runs(c)}</${i ? 'td' : 'th'}>`).join('')}</tr>`).join('')}</table>` : `<p>${runs(b.t)}</p>`).join('\n');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marcus-doc-')), page = path.join(dir, 'page.html'), out = path.join(dir, 'out.pdf');
  fs.writeFileSync(page, `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title></title><style>@page{size:A4;margin:20mm}body{font:11pt/1.5 "Segoe UI",sans-serif;color:#1b2430;margin:0;overflow-wrap:anywhere}h1,h2,h3{color:#1f3b57;line-height:1.25;margin:1.1em 0 .4em;break-after:avoid}h1{font-size:19pt;margin-top:0}h2{font-size:14pt}h3{font-size:12pt}p{margin:0 0 .7em}.li{display:flex;gap:2.5mm;margin-bottom:.3em}.li>span{min-width:4mm}table{border-collapse:collapse;width:100%;margin:.6em 0 1em}th,td{border:1px solid #bfc7d1;padding:1.6mm 2.4mm;text-align:left;vertical-align:top}th{background:#eaf1f6}tr{break-inside:avoid}hr{border:0;border-top:1px solid #bfc7d1;margin:1em 0}</style><body>${body}`);
  try {
    await run(exe, ['--headless', '--disable-gpu', '--no-first-run', '--disable-extensions', '--edge-skip-compat-layer-relaunch', `--user-data-dir=${path.join(dir, 'profile')}`, '--no-pdf-header-footer', `--print-to-pdf=${out}`, `file:///${page.replaceAll('\\', '/')}`], { ms: 45000 });
    if (!fs.existsSync(out)) throw new Error('Edge did not make the PDF.'); return fs.readFileSync(out);
  } finally { for (let i = 0; i < 5; i++) { try { fs.rmSync(dir, { recursive: true, force: true }); break; } catch { await new Promise((r) => setTimeout(r, 400)); } } }
}

/** Makes the bytes of a new document. kind comes from the file name; content is Markdown, sheets are for Excel. */
export async function makeDocument(name, { content, sheets } = {}) {
  if (/\.xlsx$/i.test(name)) {
    if (!sheets?.length) { const t = blocks(content).filter((b) => b.k === 'table'); if (t.length) sheets = t.map((b, i) => ({ name: `Sheet ${i + 1}`, rows: b.rows })); }
    return makeXlsx(sheets);
  }
  if (!String(content || '').trim()) throw new Error('The document needs its content (Markdown text).'); if (String(content).length > 400_000) throw new Error('That is too much text for one document.');
  if (/\.docx$/i.test(name)) return makeDocx(content); if (/\.pdf$/i.test(name)) return makePdf(content); throw new Error('The name must end in .docx, .pdf or .xlsx.');
}
