import express from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import matter from 'gray-matter';
import { marked } from 'marked';
import rateLimit from 'express-rate-limit';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const POSTS_DIR = path.join(__dirname, 'posts');
const PUBLIC_DIR = path.join(__dirname, 'public');
const BLOG_USERNAME = process.env.BLOG_USERNAME || '';
const BLOG_PASSWORD = process.env.BLOG_PASSWORD || '';
const BLOG_THEME = (process.env.BLOG_THEME || 'default').replace(/[^a-z0-9-]/gi, '');
const BLOG_TITLE = process.env.BLOG_TITLE || 'james-mai-can-cook';
const BLOG_DESCRIPTION = process.env.BLOG_DESCRIPTION || 'James is exploring his mind.';
const BLOG_AUTHOR = process.env.BLOG_AUTHOR || 'James Mai';
const BLOG_SITE_URL = (process.env.BLOG_SITE_URL || '').replace(/\/$/, '');
const ON_VERCEL = !!process.env.VERCEL;
const GITHUB_TOKEN = process.env.GITHUB_TOKEN || '';
const GITHUB_REPO = process.env.GITHUB_REPO || '';
const GITHUB_BRANCH = process.env.GITHUB_BRANCH || 'main';

marked.setOptions({ gfm: true, breaks: false });

const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;

function slugify(text) {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

function autoExcerpt(markdown, max = 160) {
  // Take the first non-empty paragraph that isn't a heading, list marker,
  // code fence, or HTML comment. Strip common markdown syntax, then truncate.
  const lines = markdown.split('\n');
  let para = '';
  for (const line of lines) {
    const t = line.trim();
    if (!t) { if (para) break; continue; }
    if (/^(#{1,6}\s|```|<!--|---|\* |- |\d+\.\s|>)/.test(t)) {
      if (para) break;
      continue;
    }
    para += (para ? ' ' : '') + t;
    if (para.length >= max * 1.5) break;
  }
  const stripped = para
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*_`~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (stripped.length <= max) return stripped;
  return stripped.slice(0, max - 1).replace(/\s+\S*$/, '') + '…';
}

async function readPost(slug) {
  const file = path.join(POSTS_DIR, `${slug}.md`);
  const raw = await fs.readFile(file, 'utf8');
  const { data, content } = matter(raw);
  const excerpt = data.excerpt || autoExcerpt(content);
  return {
    slug,
    title: data.title || slug,
    date: data.date ? new Date(data.date) : (await fs.stat(file)).mtime,
    excerpt,
    html: marked.parse(content),
    raw: content,
  };
}

async function listPosts() {
  try {
    await fs.mkdir(POSTS_DIR, { recursive: true });
  } catch {}
  const files = await fs.readdir(POSTS_DIR).catch(() => []);
  const posts = await Promise.all(
    files
      .filter((f) => f.endsWith('.md'))
      .map((f) => readPost(f.replace(/\.md$/, '')).catch(() => null)),
  );
  return posts
    .filter(Boolean)
    .sort((a, b) => b.date.getTime() - a.date.getTime());
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function escapeXml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;',
  }[c]));
}

function siteUrl(req) {
  if (BLOG_SITE_URL) return BLOG_SITE_URL;
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  return `${req.protocol}://${req.get('host')}`;
}

function layout({ title, description, canonical, ogType = 'website', publishedTime, jsonLd, body }) {
  const fullTitle = title === BLOG_TITLE ? title : `${title} — ${BLOG_TITLE}`;
  const desc = description || BLOG_DESCRIPTION;
  const parts = [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    `<title>${escapeHtml(fullTitle)}</title>`,
    `<meta name="description" content="${escapeHtml(desc)}">`,
    `<meta name="author" content="${escapeHtml(BLOG_AUTHOR)}">`,
    canonical ? `<link rel="canonical" href="${escapeHtml(canonical)}">` : '',
    `<link rel="stylesheet" href="/themes/${BLOG_THEME}.css">`,
    `<link rel="alternate" type="application/rss+xml" title="${escapeHtml(BLOG_TITLE)}" href="/feed.xml">`,
    `<meta property="og:site_name" content="${escapeHtml(BLOG_TITLE)}">`,
    `<meta property="og:title" content="${escapeHtml(title)}">`,
    `<meta property="og:description" content="${escapeHtml(desc)}">`,
    `<meta property="og:type" content="${ogType}">`,
    canonical ? `<meta property="og:url" content="${escapeHtml(canonical)}">` : '',
    publishedTime ? `<meta property="article:published_time" content="${escapeHtml(publishedTime)}">` : '',
    publishedTime ? `<meta property="article:author" content="${escapeHtml(BLOG_AUTHOR)}">` : '',
    '<meta name="twitter:card" content="summary">',
    `<meta name="twitter:title" content="${escapeHtml(title)}">`,
    `<meta name="twitter:description" content="${escapeHtml(desc)}">`,
    jsonLd ? `<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>` : '',
    ON_VERCEL ? '<script>window.si=window.si||function(){(window.siq=window.siq||[]).push(arguments)};</script>' : '',
    ON_VERCEL ? '<script defer src="/_vercel/speed-insights/script.js"></script>' : '',
    '</head>',
    '<body>',
    `<header><a href="/">${escapeHtml(BLOG_TITLE)}</a></header>`,
    `<main>${body}</main>`,
    '</body>',
    '</html>',
  ];
  return parts.filter(Boolean).join('\n');
}

async function commitToGitHub({ slug, body, overwrite }) {
  const filePath = `posts/${slug}.md`;
  const apiBase = `https://api.github.com/repos/${GITHUB_REPO}/contents/${filePath}`;
  const headers = {
    Authorization: `Bearer ${GITHUB_TOKEN}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'james-mai-can-cook',
  };

  let existingSha;
  const headRes = await fetch(`${apiBase}?ref=${encodeURIComponent(GITHUB_BRANCH)}`, { headers });
  if (headRes.ok) {
    if (!overwrite) return { conflict: true };
    existingSha = (await headRes.json()).sha;
  } else if (headRes.status !== 404) {
    throw new Error(`GitHub GET failed: ${headRes.status} ${await headRes.text()}`);
  }

  const putRes = await fetch(apiBase, {
    method: 'PUT',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: `blog: ${existingSha ? 'update' : 'add'} ${slug}`,
      content: Buffer.from(body, 'utf8').toString('base64'),
      branch: GITHUB_BRANCH,
      ...(existingSha && { sha: existingSha }),
    }),
  });
  if (!putRes.ok) {
    throw new Error(`GitHub PUT failed: ${putRes.status} ${await putRes.text()}`);
  }
  const data = await putRes.json();
  return { commit: data.commit?.sha, htmlUrl: data.content?.html_url };
}

export const app = express();

// Trust Vercel's edge proxy so req.ip reflects the real client IP for rate limiting.
app.set('trust proxy', 1);

// Serves /images/*, /themes/*, and anything else under public/ in local dev.
// On Vercel, public/ is served by the platform before requests reach the function.
app.use(express.static(PUBLIC_DIR, { fallthrough: true }));

app.get('/', async (req, res, next) => {
  try {
    const posts = await listPosts();
    const items = posts
      .map(
        (p) => `<li>
  <a href="/posts/${encodeURIComponent(p.slug)}">${escapeHtml(p.title)}</a>
  <small>${p.date.toISOString().slice(0, 10)}</small>
  ${p.excerpt ? `<p>${escapeHtml(p.excerpt)}</p>` : ''}
</li>`,
      )
      .join('\n');
    const canonical = `${siteUrl(req)}/`;
    const jsonLd = {
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: BLOG_TITLE,
      url: canonical,
      description: BLOG_DESCRIPTION,
      author: { '@type': 'Person', name: BLOG_AUTHOR },
    };
    res.type('html').send(
      layout({
        title: BLOG_TITLE,
        description: BLOG_DESCRIPTION,
        canonical,
        ogType: 'website',
        jsonLd,
        body: `<h1>Posts</h1>${posts.length ? `<ul>${items}</ul>` : '<p>No posts yet.</p>'}`,
      }),
    );
  } catch (err) {
    next(err);
  }
});

app.get('/posts/:slug', async (req, res, next) => {
  const { slug } = req.params;
  if (!SLUG_RE.test(slug)) return res.status(400).send('Bad slug');
  try {
    const post = await readPost(slug);
    const canonical = `${siteUrl(req)}/posts/${slug}`;
    const jsonLd = {
      '@context': 'https://schema.org',
      '@type': 'BlogPosting',
      headline: post.title,
      description: post.excerpt,
      datePublished: post.date.toISOString(),
      dateModified: post.date.toISOString(),
      url: canonical,
      author: { '@type': 'Person', name: BLOG_AUTHOR },
      mainEntityOfPage: { '@type': 'WebPage', '@id': canonical },
    };
    res.type('html').send(
      layout({
        title: post.title,
        description: post.excerpt,
        canonical,
        ogType: 'article',
        publishedTime: post.date.toISOString(),
        jsonLd,
        body: `<article>
<h1>${escapeHtml(post.title)}</h1>
<time datetime="${post.date.toISOString()}">${post.date.toISOString().slice(0, 10)}</time>
${post.html}
</article>`,
      }),
    );
  } catch (err) {
    if (err.code === 'ENOENT') return res.status(404).send('Not found');
    next(err);
  }
});

app.get('/sitemap.xml', async (req, res, next) => {
  try {
    const base = siteUrl(req);
    const posts = await listPosts();
    const urls = [
      `<url><loc>${escapeXml(base + '/')}</loc><changefreq>weekly</changefreq></url>`,
      ...posts.map(
        (p) => `<url><loc>${escapeXml(`${base}/posts/${p.slug}`)}</loc><lastmod>${p.date.toISOString().slice(0, 10)}</lastmod></url>`,
      ),
    ];
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join('\n')}
</urlset>`;
    res.type('application/xml').send(xml);
  } catch (err) {
    next(err);
  }
});

app.get('/robots.txt', (req, res) => {
  const base = siteUrl(req);
  res.type('text/plain').send(
    `User-agent: *
Allow: /
Disallow: /api/

Sitemap: ${base}/sitemap.xml
`,
  );
});

app.get('/feed.xml', async (req, res, next) => {
  try {
    const base = siteUrl(req);
    const posts = (await listPosts()).slice(0, 20);
    const lastBuild = (posts[0]?.date || new Date()).toUTCString();
    const items = posts
      .map(
        (p) => `  <item>
    <title>${escapeXml(p.title)}</title>
    <link>${escapeXml(`${base}/posts/${p.slug}`)}</link>
    <guid isPermaLink="true">${escapeXml(`${base}/posts/${p.slug}`)}</guid>
    <pubDate>${p.date.toUTCString()}</pubDate>
    <description>${escapeXml(p.excerpt || '')}</description>
    <content:encoded><![CDATA[${p.html}]]></content:encoded>
  </item>`,
      )
      .join('\n');
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:content="http://purl.org/rss/1.0/modules/content/">
<channel>
  <title>${escapeXml(BLOG_TITLE)}</title>
  <link>${escapeXml(base)}</link>
  <description>${escapeXml(BLOG_DESCRIPTION)}</description>
  <language>en</language>
  <lastBuildDate>${lastBuild}</lastBuildDate>
  <atom:link href="${escapeXml(`${base}/feed.xml`)}" rel="self" type="application/rss+xml"/>
${items}
</channel>
</rss>`;
    res.type('application/rss+xml').send(xml);
  } catch (err) {
    next(err);
  }
});

function timingSafeEqualStr(a, b) {
  const A = Buffer.from(a, 'utf8');
  const B = Buffer.from(b, 'utf8');
  if (A.length !== B.length) {
    // Still run a comparison against a same-length buffer to keep timing flat.
    crypto.timingSafeEqual(A, A);
    return false;
  }
  return crypto.timingSafeEqual(A, B);
}

function requireBasicAuth(req, res, next) {
  if (!BLOG_USERNAME || !BLOG_PASSWORD) {
    return res.status(503).json({ error: 'Basic auth not configured (BLOG_USERNAME/BLOG_PASSWORD)' });
  }
  const header = req.get('authorization') || '';
  const match = /^Basic\s+(\S+)$/i.exec(header);
  const unauthorized = () => {
    res.set('WWW-Authenticate', 'Basic realm="james-mai-can-cook", charset="UTF-8"');
    return res.status(401).json({ error: 'Unauthorized' });
  };
  if (!match) return unauthorized();
  let decoded;
  try {
    decoded = Buffer.from(match[1], 'base64').toString('utf8');
  } catch {
    return unauthorized();
  }
  const idx = decoded.indexOf(':');
  if (idx === -1) return unauthorized();
  const user = decoded.slice(0, idx);
  const pass = decoded.slice(idx + 1);
  const userOk = timingSafeEqualStr(user, BLOG_USERNAME);
  const passOk = timingSafeEqualStr(pass, BLOG_PASSWORD);
  if (!(userOk && passOk)) return unauthorized();
  next();
}

// Rate limit POST /api/posts. Runs before auth so failed credential attempts
// count toward the limit. In-memory store: on Vercel, each function instance
// keeps its own counter — acceptable for a personal blog, not for high-volume APIs.
const postLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many requests. Try again later.' },
});

app.post(
  '/api/posts',
  postLimiter,
  requireBasicAuth,
  express.text({ type: ['text/*', 'application/octet-stream'], limit: '5mb' }),
  express.json({ limit: '5mb' }),
  async (req, res, next) => {
    let slug, title, body;

    if (typeof req.body === 'string') {
      body = req.body;
      const parsed = matter(body);
      title = parsed.data.title;
      slug = req.get('x-slug') || parsed.data.slug;
    } else if (req.body && typeof req.body === 'object') {
      title = req.body.title;
      slug = req.body.slug;
      const content = req.body.content ?? '';
      const fm = ['---', `title: ${JSON.stringify(title || slug || 'untitled')}`, `date: ${new Date().toISOString()}`];
      if (req.body.excerpt) fm.push(`excerpt: ${JSON.stringify(req.body.excerpt)}`);
      fm.push('---', '', content);
      body = fm.join('\n');
    } else {
      return res.status(400).json({ error: 'Empty body. Send markdown text or JSON {slug,title,content}.' });
    }

    if (!slug && title) slug = slugify(title);
    if (!slug) return res.status(400).json({ error: 'Missing slug. Provide ?slug=, X-Slug header, frontmatter slug, or title.' });
    if (!SLUG_RE.test(slug)) return res.status(400).json({ error: 'Slug must match /^[a-z0-9][a-z0-9-]*$/' });

    const overwrite = req.query.overwrite === '1' || req.get('x-overwrite') === '1';

    try {
      if (GITHUB_TOKEN && GITHUB_REPO) {
        const result = await commitToGitHub({ slug, body, overwrite });
        if (result.conflict) {
          return res.status(409).json({ error: `Post '${slug}' already exists. Use ?overwrite=1 to replace.` });
        }
        return res.status(201).json({
          slug,
          url: `/posts/${slug}`,
          commit: result.commit,
          githubUrl: result.htmlUrl,
          note: 'Committed to GitHub. Live after Vercel rebuild (~30s).',
        });
      }

      await fs.mkdir(POSTS_DIR, { recursive: true });
      const file = path.join(POSTS_DIR, `${slug}.md`);
      const flag = overwrite ? 'w' : 'wx';
      try {
        await fs.writeFile(file, body, { flag });
      } catch (err) {
        if (err.code === 'EEXIST') {
          return res.status(409).json({ error: `Post '${slug}' already exists. Use ?overwrite=1 to replace.` });
        }
        throw err;
      }
      return res.status(201).json({ slug, url: `/posts/${slug}`, bytes: Buffer.byteLength(body) });
    } catch (err) {
      next(err);
    }
  },
);

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: err.message || 'Server error' });
});
