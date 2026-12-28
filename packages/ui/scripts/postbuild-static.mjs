// After `next build` (static export), two fixes so the plain files work on any static server (Caddy):
//
// 1. Client-side navigation asks for segment files by a dotted name in the page's folder
//    ("/orders/__next.orders.__PAGE__.txt"), but the export writes them nested
//    ("/orders/__next.orders/__PAGE__.txt"). Each nested file gets a dotted copy next to its folder.
//
// 2. Give every HTML page a strict Content-Security-Policy.
// Static files cannot carry a per-request nonce, so each inline <script>/<style> of each page is
// hashed (SHA-256) and allowed by its hash; nothing else inline can run ('unsafe-inline' is never
// used for scripts). Header-only rules (frame-ancestors, HSTS ...) are set by Caddy.
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';

// run from the app folder: `node ../../packages/ui/scripts/postbuild-static.mjs`
const OUT = join(process.cwd(), 'out');
const API = (process.env.API_URL ?? 'http://localhost:4000').replace(/\/$/, '');
// lawyers upload their work straight to private S3 with a pre-signed form
const UPLOADS = process.env.S3_UPLOAD_ORIGIN ?? 'https://naamsaathi-documents.s3.ap-south-1.amazonaws.com';

const files = [];
const segmentDirs = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name.startsWith('__next.')) segmentDirs.push(p);
      walk(p);
    } else if (name.endsWith('.html')) files.push(p);
  }
})(OUT);

// 1. dotted copies of nested segment files
let copies = 0;
for (const segDir of segmentDirs.filter((d) => !segmentDirs.some((o) => o !== d && d.startsWith(o + sep)))) {
  (function each(dir) {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) each(p);
      else {
        const flat = join(dirname(segDir), `${relative(dirname(segDir), p).split(sep).join('.')}`);
        if (!existsSync(flat)) {
          copyFileSync(p, flat);
          copies++;
        }
      }
    }
  })(segDir);
}
console.log(`Segment files: ${copies} dotted copies for client navigation`);

const sha = (text) => `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`;
let pages = 0;
let inline = 0;
for (const file of files) {
  let html = readFileSync(file, 'utf8');
  if (html.includes('http-equiv="Content-Security-Policy"')) continue; // already done
  const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).filter((s) => s.length);
  const styles = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]);
  inline += scripts.length + styles.length;
  const policy = [
    "default-src 'self'",
    `script-src 'self' ${[...new Set(scripts.map(sha))].join(' ')}`,
    `style-src 'self' ${[...new Set(styles.map(sha))].join(' ')}`,
    "style-src-attr 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    `connect-src 'self' ${API} ${UPLOADS}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
  // first thing in <head>, before any script
  const withCsp = html.replace(/<head(\s[^>]*)?>/, (tag) => `${tag}<meta http-equiv="Content-Security-Policy" content="${policy}"/>`);
  if (withCsp === html) {
    // never ship a page without its script policy
    console.error(`CSP: no <head> found in ${file}`);
    process.exit(1);
  }
  html = withCsp;
  writeFileSync(file, html);
  pages++;
}
console.log(`CSP: ${pages} pages, ${inline} inline blocks hashed, API ${API}`);
