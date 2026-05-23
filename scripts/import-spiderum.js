#!/usr/bin/env node
// One-time importer: pull all of maisonhai3's Spiderum posts into posts/*.md
// and download referenced images into public/images/spiderum/.
//
// Usage:
//   SPIDERUM_TOKEN='<jwt>' node scripts/import-spiderum.js [--profile=<name>] [--dry-run]
//
// The JWT is read from env so it never lands in git. Re-running is safe:
// existing posts/<slug>.md files are overwritten only with --overwrite.

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import TurndownService from 'turndown';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const POSTS_DIR = path.join(ROOT, 'posts');
const IMAGES_DIR = path.join(ROOT, 'public', 'images', 'spiderum');

const argv = new Set(process.argv.slice(2));
const flag = (name) => [...argv].some((a) => a === `--${name}` || a.startsWith(`--${name}=`));
const flagValue = (name, def) => {
  for (const a of argv) {
    if (a.startsWith(`--${name}=`)) return a.slice(name.length + 3);
  }
  return def;
};

const PROFILE = flagValue('profile', 'maisonhai3');
const DRY_RUN = flag('dry-run');
const OVERWRITE = flag('overwrite');
const TOKEN = process.env.SPIDERUM_TOKEN;
if (!TOKEN) {
  console.error('SPIDERUM_TOKEN env var is required');
  process.exit(1);
}

const headers = {
  'authorization': `Bearer ${TOKEN}`,
  'accept': 'application/json',
  'origin': 'https://spiderum.com',
  'referer': `https://spiderum.com/nguoi-dung/${PROFILE}`,
  'user-agent': 'Mozilla/5.0',
};

const turndown = new TurndownService({
  headingStyle: 'atx',
  bulletListMarker: '-',
  codeBlockStyle: 'fenced',
  emDelimiter: '_',
});
turndown.addRule('keepLineBreaks', {
  filter: ['br'],
  replacement: () => '  \n',
});

async function fetchJson(url) {
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}

async function listAllPosts() {
  const all = [];
  for (let page = 1; ; page++) {
    const data = await fetchJson(
      `https://spiderum.com/api/v2/user/getUserCreatedPosts?profile_name=${encodeURIComponent(PROFILE)}&page=${page}`,
    );
    const items = data.createdPosts || [];
    all.push(...items);
    const total = data.totalPosts ?? items.length;
    if (all.length >= total || items.length === 0) break;
  }
  return all;
}

function slugFromSpiderum(s) {
  return s.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
}

function frontmatterValue(v) {
  // YAML-safe string: prefer quoting to avoid colon/dash gotchas.
  return JSON.stringify(String(v ?? ''));
}

function buildFrontmatter({ title, date, excerpt, category, spiderumUrl }) {
  const lines = ['---'];
  lines.push(`title: ${frontmatterValue(title)}`);
  lines.push(`date: ${date}`);
  if (excerpt) lines.push(`excerpt: ${frontmatterValue(excerpt)}`);
  if (category) lines.push(`category: ${frontmatterValue(category)}`);
  if (spiderumUrl) lines.push(`spiderum_url: ${frontmatterValue(spiderumUrl)}`);
  lines.push('---', '');
  return lines.join('\n');
}

async function downloadImage(url) {
  // Returns the local path under /images/spiderum/<basename>.
  const u = new URL(url);
  const basename = path.basename(u.pathname);
  const localPath = path.join(IMAGES_DIR, basename);
  const publicPath = `/images/spiderum/${basename}`;
  try {
    await fs.access(localPath);
    return publicPath;
  } catch {}
  if (DRY_RUN) return publicPath;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`image ${res.status} ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  await fs.mkdir(IMAGES_DIR, { recursive: true });
  await fs.writeFile(localPath, buf);
  return publicPath;
}

function escapeInline(html) {
  // Turn small inline HTML (<b>, <i>, <a>, <br>) into markdown.
  return turndown.turndown(String(html ?? ''));
}

async function blocksToMarkdown(blocks) {
  const out = [];
  for (const b of blocks) {
    if (!b || !b.type) continue;
    switch (b.type) {
      case 'paragraph': {
        const text = escapeInline(b.data?.text || '');
        if (text.trim()) out.push(text);
        break;
      }
      case 'biggerHeader':
      case 'smallerHeader':
      case 'header': {
        const lvl = b.type === 'biggerHeader' ? 2 : b.type === 'smallerHeader' ? 3 : Math.min(6, Math.max(1, b.data?.level || 2));
        const text = escapeInline(b.data?.text || '').replace(/\n/g, ' ').trim();
        out.push(`${'#'.repeat(lvl)} ${text}`);
        break;
      }
      case 'quote': {
        const text = escapeInline(b.data?.text || '').replace(/\n/g, '\n> ');
        const caption = b.data?.caption ? `\n> — ${escapeInline(b.data.caption)}` : '';
        out.push(`> ${text}${caption}`);
        break;
      }
      case 'image': {
        const url = b.data?.file?.url;
        if (!url) break;
        const local = await downloadImage(url);
        const caption = b.data?.caption ? escapeInline(b.data.caption).replace(/\n/g, ' ').trim() : '';
        out.push(`![${caption}](${local})`);
        if (caption) out.push(`*${caption}*`);
        break;
      }
      case 'list': {
        const items = b.data?.items || [];
        const marker = b.data?.style === 'ordered' ? (i) => `${i + 1}.` : () => '-';
        items.forEach((item, i) => out.push(`${marker(i)} ${escapeInline(item).replace(/\n/g, ' ')}`));
        break;
      }
      case 'code': {
        const code = b.data?.code || '';
        out.push('```');
        out.push(code);
        out.push('```');
        break;
      }
      case 'linkTool': {
        const link = b.data?.link;
        const title = b.data?.meta?.title || link;
        if (link) out.push(`[${title}](${link})`);
        break;
      }
      case 'delimiter':
        out.push('---');
        break;
      default:
        // Best-effort fallback: stringify so we at least preserve something.
        if (b.data?.text) out.push(escapeInline(b.data.text));
        else console.warn(`  unknown block type: ${b.type}`);
    }
    out.push('');
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

async function htmlToMarkdown(html) {
  // Strip outer html/body wrappers if present so turndown sees the content directly.
  const cleaned = html.replace(/<\/?html[^>]*>|<\/?body[^>]*>|<\/?head[^>]*>/gi, '');
  // Download and rewrite images. If an image can't be fetched (e.g. expired
  // Google user-content links from 2019 posts), drop the <img> entirely
  // instead of leaving a broken reference in the markdown.
  const imgRe = /<img\s+[^>]*src=["']([^"']+)["'][^>]*>/gi;
  const matches = [...cleaned.matchAll(imgRe)];
  let rewritten = cleaned;
  for (const m of matches) {
    const src = m[1];
    if (!src.startsWith('http')) continue;
    try {
      const local = await downloadImage(src);
      rewritten = rewritten.split(m[0]).join(`<img src="${local}">`);
    } catch (err) {
      console.warn(`  image fetch failed (dropped): ${src} — ${err.message}`);
      rewritten = rewritten.split(m[0]).join('');
    }
  }
  return turndown.turndown(rewritten);
}

async function convertPost(post) {
  const body = post.body;
  if (body && typeof body === 'object' && Array.isArray(body.blocks)) {
    return blocksToMarkdown(body.blocks);
  }
  if (typeof body === 'string' && body.trim()) {
    return htmlToMarkdown(body);
  }
  if (typeof post.content === 'string' && post.content.trim()) {
    return htmlToMarkdown(post.content);
  }
  return '';
}

async function main() {
  console.log(`fetching post list for ${PROFILE}...`);
  const list = await listAllPosts();
  console.log(`  → ${list.length} posts`);

  await fs.mkdir(POSTS_DIR, { recursive: true });
  await fs.mkdir(IMAGES_DIR, { recursive: true });

  let wrote = 0, skipped = 0, failed = 0;
  for (const summary of list) {
    const detailUrl = `https://spiderum.com/api/v1/post/${summary.slug}`;
    let detail;
    try {
      detail = (await fetchJson(detailUrl)).post;
    } catch (err) {
      console.error(`✗ ${summary.slug}: fetch failed — ${err.message}`);
      failed++;
      continue;
    }
    const slug = slugFromSpiderum(summary.slug);
    const file = path.join(POSTS_DIR, `${slug}.md`);
    try {
      await fs.access(file);
      if (!OVERWRITE) { console.log(`· ${slug}: exists, skipped (use --overwrite to replace)`); skipped++; continue; }
    } catch {}

    let md;
    try {
      md = await convertPost(detail);
    } catch (err) {
      console.error(`✗ ${slug}: convert failed — ${err.message}`);
      failed++;
      continue;
    }

    const date = (detail.created_at || summary.created_at || new Date().toISOString()).slice(0, 10);
    const excerpt = (detail.description || summary.description || '').trim();
    const category = detail.cat_id?.name || summary.cat_id?.name || '';
    const spiderumUrl = `https://spiderum.com/bai-dang/${summary.slug}`;

    const content = buildFrontmatter({
      title: detail.title || summary.title,
      date,
      excerpt,
      category,
      spiderumUrl,
    }) + md + '\n';

    if (DRY_RUN) {
      console.log(`◌ ${slug}: would write ${Buffer.byteLength(content)} bytes`);
    } else {
      await fs.writeFile(file, content, 'utf8');
      console.log(`✓ ${slug}: ${Buffer.byteLength(content)} bytes`);
    }
    wrote++;
  }
  console.log(`\nDone: wrote ${wrote}, skipped ${skipped}, failed ${failed}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
