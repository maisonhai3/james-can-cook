import express from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import matter from 'gray-matter';
import { marked } from 'marked';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const POSTS_DIR = path.join(__dirname, 'posts');
const IMAGES_DIR = path.join(__dirname, 'public', 'images');
const API_TOKEN = process.env.BLOG_API_TOKEN || '';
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

async function readPost(slug) {
  const file = path.join(POSTS_DIR, `${slug}.md`);
  const raw = await fs.readFile(file, 'utf8');
  const { data, content } = matter(raw);
  return {
    slug,
    title: data.title || slug,
    date: data.date ? new Date(data.date) : (await fs.stat(file)).mtime,
    excerpt: data.excerpt || '',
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

function layout(title, body) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title>
</head>
<body>
<header><a href="/">james-mai-can-cook</a></header>
<main>${body}</main>
</body>
</html>`;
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

app.use('/images', express.static(IMAGES_DIR, { fallthrough: true }));

app.get('/', async (_req, res, next) => {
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
    res.type('html').send(
      layout(
        'james-mai-can-cook',
        `<h1>Posts</h1>${posts.length ? `<ul>${items}</ul>` : '<p>No posts yet.</p>'}`,
      ),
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
    res.type('html').send(
      layout(
        post.title,
        `<article>
<h1>${escapeHtml(post.title)}</h1>
<time datetime="${post.date.toISOString()}">${post.date.toISOString().slice(0, 10)}</time>
${post.html}
</article>`,
      ),
    );
  } catch (err) {
    if (err.code === 'ENOENT') return res.status(404).send('Not found');
    next(err);
  }
});

function requireToken(req, res, next) {
  if (!API_TOKEN) {
    return res.status(503).json({ error: 'BLOG_API_TOKEN not configured on server' });
  }
  const header = req.get('authorization') || '';
  const token = header.replace(/^Bearer\s+/i, '');
  if (token !== API_TOKEN) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  next();
}

app.post(
  '/api/posts',
  requireToken,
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
