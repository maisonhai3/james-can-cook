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
const DATA_DIR = path.join(__dirname, 'data');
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
const GOATCOUNTER_CODE = (process.env.GOATCOUNTER_CODE || '').replace(/[^a-z0-9-]/gi, '');
const GOATCOUNTER_TOKEN = process.env.GOATCOUNTER_TOKEN || '';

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

function chromeHtml({ page, latestSlug }) {
  const indexOn = page === 'index' ? ' on' : '';
  const postOn = page === 'post' ? ' on' : '';
  const postHref = latestSlug ? `/posts/${encodeURIComponent(latestSlug)}` : '/';
  return `<div class="chrome">
  <nav class="seg" aria-label="Điều hướng">
    <a href="/" class="seg-link${indexOn}"${page === 'index' ? ' aria-current="page"' : ''}>Trang chủ</a>
    <a href="${postHref}" class="seg-link${postOn}"${page === 'post' ? ' aria-current="page"' : ''}>Bài viết</a>
  </nav>
  <button id="themeBtn" type="button" aria-label="Đổi giao diện sáng/tối">☀︎ Sáng</button>
</div>`;
}

function tocHtml(posts, activeSlug) {
  if (!posts || !posts.length) return '';
  const items = posts
    .map(
      (p) => `<li${p.slug === activeSlug ? ' class="active"' : ''}>
  <a href="/posts/${encodeURIComponent(p.slug)}">
    <span class="toc-item-title">${escapeHtml(p.title)}</span>
    <span class="toc-item-meta">${p.date.toISOString().slice(0, 10)}</span>
  </a>
</li>`,
    )
    .join('\n');
  const count = posts.length;
  return `<div id="toc" aria-label="Mục lục bài viết">
  <div class="toc-trigger" aria-hidden="true"></div>
  <aside class="toc-panel">
    <div class="toc-eyebrow">Mục lục</div>
    <div class="toc-sub">${count} bài đã viết</div>
    <ol class="toc-list">${items}</ol>
  </aside>
</div>`;
}

// Inline structural CSS for chrome + floating ToC. Theme-agnostic with
// fallbacks so it still looks reasonable on non-gemini-glow themes.
const CHROME_CSS = `
.chrome{position:fixed;top:18px;right:18px;z-index:100;display:flex;gap:8px;font-family:'Geist',system-ui,sans-serif;font-size:13px}
.chrome button,.chrome .seg{background:rgba(255,255,255,0.72);backdrop-filter:blur(12px) saturate(1.2);-webkit-backdrop-filter:blur(12px) saturate(1.2);border:1px solid rgba(0,0,0,0.08);border-radius:999px;padding:0;color:var(--ink,#15130F);font:inherit;font-weight:500;letter-spacing:0.01em;transition:background 160ms ease}
.chrome button{padding:7px 14px;cursor:pointer}
.chrome .seg{display:flex;overflow:hidden}
.chrome .seg-link{padding:7px 14px;color:inherit;text-decoration:none;border-radius:999px}
.chrome .seg-link.on{background:var(--accent-soft,rgba(42,87,201,0.12));color:var(--accent,#2A57C9)}
.chrome button:hover{background:rgba(255,255,255,0.9)}
:root[data-theme="dark"] .chrome button,:root[data-theme="dark"] .chrome .seg{background:rgba(20,22,26,0.72);border-color:rgba(255,255,255,0.10);color:var(--ink,#ECEAE3)}
:root[data-theme="dark"] .chrome button:hover{background:rgba(30,32,38,0.85)}
@media (prefers-color-scheme: dark){:root:not([data-theme="light"]) .chrome button,:root:not([data-theme="light"]) .chrome .seg{background:rgba(20,22,26,0.72);border-color:rgba(255,255,255,0.10);color:var(--ink,#ECEAE3)}}

.back-link{display:inline-flex;align-items:center;gap:8px;font-family:'Geist',system-ui,sans-serif;font-size:13px;color:var(--ink-3,#6a6358);text-decoration:none;margin:clamp(40px,8vw,80px) auto 0;padding:0 var(--gutter,24px);max-width:var(--content-max,42rem)}
.back-link::before{content:"←"}
.back-link:hover{color:var(--accent,#2A57C9)}

.site-footer{max-width:var(--col-max,72rem);margin:64px auto 0;padding:24px var(--gutter,24px);border-top:1px solid var(--line,rgba(21,19,15,0.10));font-family:var(--font-mono,ui-monospace,monospace);font-size:11px;letter-spacing:0.08em;text-transform:uppercase;color:var(--ink-4,#948c7e);display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap}
.site-footer .footer-link{color:inherit;text-decoration:none;border-bottom:1px solid var(--line-strong,rgba(21,19,15,0.22));padding-bottom:1px;transition:color 160ms ease,border-color 160ms ease}
.site-footer .footer-link:hover{color:var(--accent,#2A57C9);border-color:var(--accent,#2A57C9)}

#toc{position:fixed;inset:0 auto 0 0;width:320px;z-index:50;pointer-events:none}
#toc .toc-trigger{position:absolute;inset:0 auto 0 0;width:28px;pointer-events:auto}
#toc .toc-panel{position:absolute;left:16px;top:50%;transform:translate(calc(-100% - 20px),-50%);width:288px;max-height:min(72vh,560px);padding:22px 22px 18px;pointer-events:auto;background:rgba(255,255,255,0.78);backdrop-filter:blur(20px) saturate(1.4);-webkit-backdrop-filter:blur(20px) saturate(1.4);border:1px solid rgba(21,19,15,0.08);border-radius:14px;box-shadow:0 1px 0 rgba(255,255,255,0.6) inset,0 24px 60px -20px rgba(21,19,15,0.22),0 4px 12px -4px rgba(21,19,15,0.10);transition:transform 320ms cubic-bezier(0.22,1,0.36,1),opacity 200ms ease;opacity:0;overflow:hidden;display:flex;flex-direction:column;gap:12px}
:root[data-theme="dark"] #toc .toc-panel{background:rgba(18,20,25,0.72);border-color:rgba(255,255,255,0.10);box-shadow:0 1px 0 rgba(255,255,255,0.06) inset,0 24px 60px -16px rgba(0,0,0,0.55)}
@media (prefers-color-scheme: dark){:root:not([data-theme="light"]) #toc .toc-panel{background:rgba(18,20,25,0.72);border-color:rgba(255,255,255,0.10);box-shadow:0 1px 0 rgba(255,255,255,0.06) inset,0 24px 60px -16px rgba(0,0,0,0.55)}}
#toc::before{content:"";position:absolute;left:12px;top:50%;width:4px;height:64px;border-radius:4px;background:var(--ink-4,#948c7e);opacity:0.35;transform:translateY(-50%);transition:opacity 200ms ease,height 280ms cubic-bezier(0.22,1,0.36,1);pointer-events:none}
#toc:hover::before{opacity:0;height:24px}
#toc.open .toc-panel{transform:translate(0,-50%);opacity:1}
.toc-eyebrow{font-family:'Geist',system-ui,sans-serif;font-size:10px;font-weight:600;letter-spacing:0.14em;text-transform:uppercase;color:var(--ink-3,#6a6358);display:flex;align-items:center;gap:8px}
.toc-eyebrow::before{content:"";width:6px;height:6px;border-radius:50%;background:var(--vn-red,#DA251D)}
.toc-sub{font-family:var(--font-display,ui-serif,serif);font-style:italic;font-size:18px;line-height:1.2;color:var(--ink,inherit);margin:-4px 0 4px}
.toc-list{list-style:none;padding:0;margin:0;display:flex;flex-direction:column;overflow:hidden auto;scrollbar-width:thin;scrollbar-color:var(--line-strong,rgba(21,19,15,0.22)) transparent;border-top:1px solid var(--line,rgba(21,19,15,0.10))}
.toc-list li{counter-increment:tocnum;border-bottom:1px solid var(--line,rgba(21,19,15,0.10))}
.toc-list li:last-child{border-bottom:none}
.toc-list a{all:unset;cursor:pointer;display:grid;grid-template-columns:24px 1fr;gap:10px;width:100%;padding:12px 4px 12px 0;transition:background 160ms ease,color 160ms ease}
.toc-list a::before{content:counter(tocnum,decimal-leading-zero);font-family:'Geist Mono',ui-monospace,monospace;font-size:10px;color:var(--ink-4,#948c7e);letter-spacing:0.08em;padding-top:4px}
.toc-item-title{font-family:var(--font-body,ui-serif,serif);font-size:14.5px;line-height:1.35;color:var(--ink-2,inherit);display:block}
.toc-item-meta{font-family:'Geist Mono',ui-monospace,monospace;font-size:10px;color:var(--ink-4,#948c7e);letter-spacing:0.06em;margin-top:4px;text-transform:uppercase;display:block;white-space:nowrap}
.toc-list a:hover .toc-item-title{color:var(--accent,#2A57C9)}
.toc-list li.active a::before{color:var(--accent,#2A57C9)}
.toc-list li.active .toc-item-title{color:var(--ink,inherit);font-style:italic;font-family:var(--font-display,ui-serif,serif);font-size:16px}
.toc-list li.active{background:linear-gradient(90deg,var(--accent-soft,rgba(42,87,201,0.10)),transparent 80%);margin-inline:-22px;padding-inline:22px}
@media (max-width: 900px){#toc{width:auto;right:auto}#toc .toc-panel{left:12px;width:min(300px,calc(100vw - 24px))}}
`.trim();

// Reads localStorage theme preference *before* render to avoid FOUC.
// Inlined in <head> so it runs synchronously.
const THEME_INIT_SCRIPT = `(()=>{try{const t=localStorage.getItem('jmcc-theme');if(t)document.documentElement.dataset.theme=t}catch{}})();`;

// Behaviour: theme toggle + ToC open/close.
const CHROME_JS = `
(function(){
  const btn=document.getElementById('themeBtn');
  if(btn){
    const sync=()=>{const t=document.documentElement.dataset.theme||(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light');btn.textContent=t==='dark'?'☾ Tối':'☀︎ Sáng';};
    sync();
    btn.addEventListener('click',()=>{const cur=document.documentElement.dataset.theme||(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light');const next=cur==='dark'?'light':'dark';document.documentElement.dataset.theme=next;try{localStorage.setItem('jmcc-theme',next)}catch{}sync();});
  }
  const toc=document.getElementById('toc');
  if(toc){
    let t;
    const open=()=>{clearTimeout(t);toc.classList.add('open');};
    const close=()=>{clearTimeout(t);t=setTimeout(()=>toc.classList.remove('open'),360);};
    toc.addEventListener('mouseenter',open);
    toc.addEventListener('mouseleave',close);
    window.addEventListener('mousemove',e=>{if(e.clientX<40)open();});
    window.addEventListener('keydown',e=>{if(e.key==='Escape')toc.classList.remove('open');});
  }
})();`.trim();

function layout({ title, description, canonical, ogType = 'website', publishedTime, jsonLd, body, page = 'index', latestSlug, tocPosts, activeSlug, backLink = false, postCount }) {
  const fullTitle = title === BLOG_TITLE ? title : `${title} — ${BLOG_TITLE}`;
  const desc = description || BLOG_DESCRIPTION;
  const parts = [
    '<!doctype html>',
    '<html lang="vi">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    `<script>${THEME_INIT_SCRIPT}</script>`,
    `<title>${escapeHtml(fullTitle)}</title>`,
    `<meta name="description" content="${escapeHtml(desc)}">`,
    `<meta name="author" content="${escapeHtml(BLOG_AUTHOR)}">`,
    canonical ? `<link rel="canonical" href="${escapeHtml(canonical)}">` : '',
    `<link rel="stylesheet" href="/themes/${BLOG_THEME}.css">`,
    `<style>${CHROME_CSS}</style>`,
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
    GOATCOUNTER_CODE ? `<script data-goatcounter="https://${GOATCOUNTER_CODE}.goatcounter.com/count" async src="//gc.zgo.at/count.js"></script>` : '',
    '</head>',
    '<body>',
    chromeHtml({ page, latestSlug }),
    `<header><a href="/">${escapeHtml(BLOG_TITLE)}</a></header>`,
    tocHtml(tocPosts, activeSlug),
    `<main>${body}</main>`,
    backLink ? `<a href="/" class="back-link">Về trang chủ</a>` : '',
    `<footer class="site-footer"><span>${escapeHtml(BLOG_AUTHOR)} · Hà Nội</span>${postCount != null ? `<span>${postCount} entries</span>` : ''}<span><a href="/stats" class="footer-link">Thống kê</a></span></footer>`,
    `<script>${CHROME_JS}</script>`,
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
        page: 'index',
        latestSlug: posts[0]?.slug,
        postCount: posts.length,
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
    const [post, allPosts] = await Promise.all([readPost(slug), listPosts()]);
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
        page: 'post',
        latestSlug: allPosts[0]?.slug,
        tocPosts: allPosts,
        activeSlug: slug,
        postCount: allPosts.length,
        backLink: true,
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

// GoatCounter stats cache (per function instance, 10 min TTL).
const STATS_TTL_MS = 10 * 60 * 1000;
let statsCache = { at: 0, data: null };
let worldSvgCache = null;

async function fetchStats() {
  if (statsCache.data && Date.now() - statsCache.at < STATS_TTL_MS) return statsCache.data;
  if (!GOATCOUNTER_CODE) return null;
  const base = `https://${GOATCOUNTER_CODE}.goatcounter.com`;
  const out = { total: null, totalUnique: null, byCountry: [] };
  if (GOATCOUNTER_TOKEN) {
    try {
      // start=2020-01-01 gives all-time stats (GoatCounter defaults to a
      // narrow recent window otherwise).
      const r = await fetch(`${base}/api/v0/stats/locations?start=2020-01-01`, {
        headers: { Authorization: `Bearer ${GOATCOUNTER_TOKEN}` },
      });
      if (r.ok) {
        const j = await r.json();
        const rawStats = j.stats || [];
        out.byCountry = rawStats
          .map((s) => ({ code: String(s.id || '').toUpperCase(), name: s.name || s.id, count: s.count || 0, unique: s.count_unique || 0 }))
          .filter((c) => /^[A-Z]{2}$/.test(c.code));
        // Derive total from the same response — avoids relying on the public
        // /counter/TOTAL.json endpoint, which requires explicitly enabling
        // "public stats access" in GoatCounter settings.
        const sum = rawStats.reduce((acc, s) => acc + (s.count || 0), 0);
        const sumUnique = rawStats.reduce((acc, s) => acc + (s.count_unique || 0), 0);
        out.total = sum || null;
        out.totalUnique = sumUnique || null;
      }
    } catch {}
  }
  statsCache = { at: Date.now(), data: out };
  return out;
}

async function getWorldSvg() {
  if (worldSvgCache) return worldSvgCache;
  try {
    worldSvgCache = await fs.readFile(path.join(DATA_DIR, 'world-low.svg'), 'utf8');
  } catch {
    worldSvgCache = '';
  }
  return worldSvgCache;
}

app.get('/stats', async (req, res, next) => {
  try {
    const [posts, stats, svg] = await Promise.all([listPosts(), fetchStats(), getWorldSvg()]);
    const countries = (stats?.byCountry || []).slice().sort((a, b) => b.unique - a.unique || b.count - a.count);
    const maxUnique = countries.reduce((m, c) => Math.max(m, c.unique || c.count), 0);
    // Bucket per country, log scale, 5 levels (1..5).
    const perCountryCss = countries
      .map((c) => {
        const v = c.unique || c.count;
        const bucket = maxUnique > 0 ? Math.max(1, Math.ceil((5 * Math.log10(v + 1)) / Math.log10(maxUnique + 1))) : 0;
        return `.world-map path#${c.code}{fill:var(--m-${bucket});stroke:var(--m-stroke)}`;
      })
      .join('');
    const total = stats?.total != null ? stats.total.toLocaleString('vi-VN') : '—';
    const totalUnique = stats?.totalUnique != null ? stats.totalUnique.toLocaleString('vi-VN') : '—';
    const top = countries.slice(0, 12);
    const listHtml = top.length
      ? `<ol class="country-list">${top
          .map(
            (c, i) =>
              `<li><span class="rank">${String(i + 1).padStart(2, '0')}</span><span class="cn">${escapeHtml(c.name)}</span><span class="cv">${c.count.toLocaleString('vi-VN')}</span></li>`,
          )
          .join('')}</ol>`
      : '';
    const noteHtml = !GOATCOUNTER_CODE
      ? `<p class="stats-note">Chưa cấu hình GoatCounter. Set env <code>GOATCOUNTER_CODE</code> để bắt đầu đếm.</p>`
      : !GOATCOUNTER_TOKEN
      ? `<p class="stats-note">Đã đếm visit nhưng chưa hiển thị được — set <code>GOATCOUNTER_TOKEN</code> (API token từ GoatCounter, cần permission <em>Read statistics</em>) để hiện số liệu ở đây.</p>`
      : countries.length === 0
      ? `<p class="stats-note">Chưa có dữ liệu lượt truy cập theo quốc gia.</p>`
      : '';
    const body = `<style>
.stats-page{max-width:var(--col-max,72rem);margin:0 auto;padding:0 var(--gutter,24px)}
.stats-page h1{margin:0 0 8px}
.stats-headline{display:flex;gap:32px;flex-wrap:wrap;margin:24px 0 32px;font-family:var(--font-mono,ui-monospace,monospace);font-size:12px;letter-spacing:0.06em;text-transform:uppercase;color:var(--ink-3,#6a6358)}
.stats-headline .num{display:block;font-family:var(--font-display,ui-serif,serif);font-style:italic;font-size:clamp(36px,7vw,64px);line-height:1;color:var(--ink,#15130F);letter-spacing:-0.01em;text-transform:none;margin-bottom:4px}
.stats-note{font-family:'Geist Mono',ui-monospace,monospace;font-size:12px;color:var(--ink-3,#6a6358);background:var(--accent-soft,rgba(42,87,201,0.08));border-radius:8px;padding:12px 14px;margin:0 0 24px}
.stats-note code{font-size:11px;background:rgba(0,0,0,0.06);padding:1px 5px;border-radius:3px}
.world-map{margin:24px 0;border-radius:12px;overflow:hidden;background:var(--paper-soft,#f7f4ee);padding:8px}
.world-map svg{display:block;width:100%;height:auto;max-height:520px}
.world-map path{fill:var(--m-0);stroke:var(--m-stroke);stroke-width:0.5;transition:fill 200ms ease}
:root{--m-0:rgba(21,19,15,0.06);--m-1:rgba(42,87,201,0.18);--m-2:rgba(42,87,201,0.34);--m-3:rgba(42,87,201,0.50);--m-4:rgba(42,87,201,0.70);--m-5:rgba(42,87,201,0.90);--m-stroke:rgba(255,255,255,0.7)}
:root[data-theme="dark"]{--m-0:rgba(255,255,255,0.06);--m-stroke:rgba(0,0,0,0.4)}
@media (prefers-color-scheme: dark){:root:not([data-theme="light"]){--m-0:rgba(255,255,255,0.06);--m-stroke:rgba(0,0,0,0.4)}}
${perCountryCss}
.country-list{list-style:none;padding:0;margin:32px 0;display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:8px 24px}
.country-list li{display:grid;grid-template-columns:24px 1fr auto;gap:10px;align-items:baseline;padding:8px 0;border-bottom:1px solid var(--line,rgba(21,19,15,0.10));font-family:var(--font-body,ui-serif,serif);font-size:14.5px}
.country-list .rank{font-family:'Geist Mono',ui-monospace,monospace;font-size:10px;color:var(--ink-4,#948c7e);letter-spacing:0.08em}
.country-list .cv{font-family:'Geist Mono',ui-monospace,monospace;font-size:11px;color:var(--ink-3,#6a6358)}
.map-attr{font-family:'Geist Mono',ui-monospace,monospace;font-size:10px;letter-spacing:0.06em;color:var(--ink-4,#948c7e);text-align:right;margin:16px 0 0}
.map-attr a{color:inherit;text-decoration:underline;text-decoration-color:var(--line-strong,rgba(21,19,15,0.22))}
</style>
<section class="stats-page">
<h1>Thống kê</h1>
<div class="stats-headline">
  <div><span class="num">${total}</span>tổng lượt truy cập</div>
  <div><span class="num">${totalUnique}</span>khách duy nhất</div>
  <div><span class="num">${posts.length}</span>bài đã viết</div>
</div>
${noteHtml}
${svg ? `<div class="world-map" aria-label="Phân bố người truy cập theo quốc gia">${svg}</div>` : ''}
${listHtml}
${svg ? `<p class="map-attr">Bản đồ: <a href="https://www.amcharts.com/svg-maps/" rel="noopener">amCharts</a></p>` : ''}
</section>`;
    res.type('html').send(
      layout({
        title: 'Thống kê',
        description: `Lượt truy cập và phân bố quốc gia của ${BLOG_TITLE}.`,
        canonical: `${siteUrl(req)}/stats`,
        page: 'stats',
        latestSlug: posts[0]?.slug,
        postCount: posts.length,
        backLink: true,
        body,
      }),
    );
  } catch (err) {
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
