# james-mai-can-cook

James is exploring his mind. Markdown in, HTML out.

## Layout

```
posts/            *.md files, one per post (frontmatter optional)
public/images/    images referenced from posts as /images/<file>
app.js            Express app (routes, rendering, POST handler)
server.js         local dev entry: app.listen()
api/index.js      Vercel serverless entry: exports the Express app
vercel.json       Vercel routing + posts/ bundling
```

## Run

```bash
npm install
cp .env.example .env   # fill in BLOG_USERNAME / BLOG_PASSWORD
npm start              # or: npm run dev (auto-reload)
```

Open <http://localhost:3000>.

## Write a post (via repo)

Drop a markdown file in `posts/`. Filename becomes the slug (`posts/my-thoughts.md` → `/posts/my-thoughts`). Frontmatter is optional but useful:

```markdown
---
title: My thoughts
date: 2026-05-23
excerpt: Short summary for the index page.
---

Content goes here.
```

Images go in `public/images/` and are referenced as `/images/foo.png`.

## Import posts from Spiderum

`scripts/import-spiderum.js` pulls a Spiderum user's posts into `posts/*.md` and downloads referenced images into `public/images/spiderum/`. One-time tool; not wired into runtime.

```bash
SPIDERUM_TOKEN='<jwt>' node scripts/import-spiderum.js [--profile=<name>] [--dry-run] [--overwrite]
```

Flags:
- `--profile=<name>` — Spiderum username (defaults to `maisonhai3`).
- `--dry-run` — show what would be written, touch nothing.
- `--overwrite` — replace existing `posts/<slug>.md` files instead of skipping.

How to get a token: log into Spiderum, open DevTools → **Network**, click any request to `spiderum.com/api/...`, copy the `Authorization: Bearer ...` header value.

What it does:
- Lists posts via `/api/v2/user/getUserCreatedPosts` (paginated).
- For each, fetches `/api/v1/post/<slug>` and converts the body to markdown — handles both formats Spiderum uses (EditorJS block JSON for recent posts, raw HTML strings for older ones).
- Downloads referenced images to `public/images/spiderum/` and rewrites links to be local. Broken/expired image URLs (e.g. old Google user-content links) are dropped rather than left as 404s.
- Writes frontmatter: `title`, `date`, `excerpt`, `category`, and `spiderum_url` pointing back to the original.

Slugs are the lowercased Spiderum slugs — the trailing hash on Spiderum URLs is kept for uniqueness. Commit the new files and they're live on the next Vercel deploy.

## Themes

The active theme is one CSS file under `public/themes/`. The layout embeds it as:

```html
<link rel="stylesheet" href="/themes/<BLOG_THEME>.css">
```

**Switching themes** (monthly rotation, no code changes):

1. Drop a new CSS file at `public/themes/<name>.css`. Ask Claude to design it, or hand-write it — anything that's valid CSS works.
2. Set `BLOG_THEME=<name>` in `.env` (local) or Vercel **Settings → Environment Variables** (production).
3. Redeploy on Vercel (or restart `npm start` locally).

That's the whole flow. The HTML structure is fixed; the theme owns the visual language. Selectors you can rely on:

| Selector                | What it styles                          |
|-------------------------|------------------------------------------|
| `body`                  | Page wrapper, max-width, base font/color |
| `header`, `header a`    | Site name banner at the top              |
| `main`                  | Content container                        |
| `main > ul > li`        | Each entry on the index page             |
| `main > ul > li small`  | Date next to a post title                |
| `main > ul > li p`      | Post excerpt on the index                |
| `article h1`            | Post title                               |
| `article time`          | Post date below the title                |
| `article img`           | Inline post images                       |
| `pre`, `code`, `blockquote`, `h1`–`h3`, `a` | Markdown output |

The provided `default.css` includes a `prefers-color-scheme: dark` block so it adapts to the visitor's OS setting. A custom theme can ignore that and ship a single look.

If `BLOG_THEME` points to a file that doesn't exist, the page still renders — just unstyled. Useful for fallback debugging.

## SEO

Every page ships with the metadata search engines and social cards actually look at — wired into the same layout, no per-post boilerplate:

- `<title>`, `<meta name="description">`, `<meta name="author">`, `<link rel="canonical">`.
- Open Graph (`og:title`, `og:description`, `og:type`, `og:url`, `og:site_name`) and Twitter Card (`twitter:card`, etc.) — link previews work everywhere.
- Per-post `article:published_time` + `article:author`.
- JSON-LD: `WebSite` schema on the index, `BlogPosting` schema on each post. Eligible for Google rich results.
- `<link rel="alternate" type="application/rss+xml">` so feed readers find the feed.

Routes:

| Route          | What it does                                                   |
|----------------|----------------------------------------------------------------|
| `/sitemap.xml` | Generated from `posts/`. Every post + the index, with `lastmod`. |
| `/robots.txt`  | Allows `/`, disallows `/api/`, points to the sitemap.         |
| `/feed.xml`    | RSS 2.0 with the 20 most recent posts and full HTML content.   |

**Descriptions** come from frontmatter `excerpt` when present, otherwise the first paragraph is auto-extracted (markdown stripped, truncated to ~160 chars).

**Canonical URLs**: set `BLOG_SITE_URL=https://blog.example.com` in env once you have a custom domain — that's the URL embedded in canonical/OG/sitemap/RSS. Without it, the site falls back to `https://${VERCEL_URL}` on Vercel, or the request host locally — usable but not ideal for production (preview deployments would otherwise compete with production in search results).

Other SEO env vars: `BLOG_TITLE`, `BLOG_DESCRIPTION`, `BLOG_AUTHOR` (defaults shown in `.env.example`).

## Write a post via cURL (no git push)

The endpoint uses HTTP Basic Auth (`BLOG_USERNAME` / `BLOG_PASSWORD` from `.env`) and is rate-limited to 30 requests per 15 minutes per IP.

**Raw markdown** (frontmatter parsed for title/slug):

```bash
curl -X POST http://localhost:3000/api/posts \
  -u "$BLOG_USERNAME:$BLOG_PASSWORD" \
  -H "Content-Type: text/markdown" \
  -H "X-Slug: late-night-thought" \
  --data-binary @- <<'EOF'
---
title: Late night thought
date: 2026-05-23
---

The room is quiet. The keys aren't.
EOF
```

**JSON**:

```bash
curl -X POST http://localhost:3000/api/posts \
  -u "$BLOG_USERNAME:$BLOG_PASSWORD" \
  -H "Content-Type: application/json" \
  -d '{"slug":"quick-note","title":"Quick note","content":"Just a line."}'
```

Slug resolution order: `X-Slug` header → frontmatter `slug` → JSON `slug` → slugified `title`. Slugs must match `^[a-z0-9][a-z0-9-]*$`.

Existing slugs return `409`. Add `?overwrite=1` to replace.

Posts created via cURL are written as `posts/<slug>.md` — same as posts you commit. Behavior depends on environment:

- **Local dev**: writes to the local `posts/` directory immediately.
- **Vercel (when `GITHUB_TOKEN` + `GITHUB_REPO` are set)**: commits `posts/<slug>.md` to the repo via the GitHub Contents API. Vercel auto-rebuilds and the post is live in ~30s. The commit is permanent in git history.

## Deploy to Vercel

1. Import this repo in Vercel. It auto-detects the function under `api/`; no build command needed.
2. Set environment variables in **Settings → Environment Variables**:
   - `BLOG_USERNAME` — pick a username (any string).
   - `BLOG_PASSWORD` — long random string. Required to enable `POST /api/posts`.
   - `BLOG_THEME` — name of a file under `public/themes/` (without the `.css`). Defaults to `default`.
   - `BLOG_SITE_URL` — canonical site URL, e.g. `https://blog.example.com`. Needed for correct SEO/canonical/sitemap URLs once you have a custom domain.
   - `BLOG_TITLE`, `BLOG_DESCRIPTION`, `BLOG_AUTHOR` — site-level metadata (optional; sensible defaults).
   - `GITHUB_TOKEN` — fine-grained PAT with **Contents: Read and write** on this repo.
   - `GITHUB_REPO` — `haims-3607/james-mai-can-cook`.
   - `GITHUB_BRANCH` — `main` (or whichever branch Vercel deploys from).
3. Deploy. cURL against the deployment URL:

```bash
curl -X POST https://<your-vercel-domain>/api/posts \
  -u "$BLOG_USERNAME:$BLOG_PASSWORD" \
  -H "Content-Type: application/json" \
  -d '{"slug":"from-the-road","title":"From the road","content":"Posting from a plane."}'
```

The response includes the commit SHA. Wait ~30s for Vercel to rebuild, then visit `/posts/from-the-road`.

### Notes

- Images go in `public/images/`. Vercel serves `public/` as static assets automatically — no extra config.
- The function's filesystem is read-only on Vercel, so the GitHub commit path is required for posting. Local dev still uses the filesystem when `GITHUB_TOKEN`/`GITHUB_REPO` aren't set.
- New posts only appear after Vercel's rebuild lands. There's no in-memory store.
- Rate limiter uses in-memory state — on Vercel each function instance keeps its own counter, so the effective limit per IP may be slightly higher than 30/15min. Fine for personal use; if abuse becomes a problem, swap to a Vercel KV / Redis store.
- Storing username/password directly in env is intentional for now — simple, works on any host. Future options: switch to a hashed password, add a second authn factor, or move to a third-party identity provider.

## Manual operations

Things you may want to do by hand, without scripts.

### Generate a strong password

```bash
# 32-char URL-safe random string
openssl rand -base64 32 | tr -d '/+=' | cut -c1-32
# or
python3 -c "import secrets; print(secrets.token_urlsafe(32))"
```

Put it in `.env` as `BLOG_PASSWORD=...` locally, and in Vercel's env panel for the deployment.

### Create the GitHub PAT (fine-grained)

1. <https://github.com/settings/personal-access-tokens/new>
2. **Resource owner**: your user (`haims-3607`).
3. **Repository access**: Only select repositories → `james-mai-can-cook`.
4. **Repository permissions** → **Contents**: **Read and write**.
5. Set an expiration you'll remember to rotate.
6. Generate, copy the `github_pat_…` value, paste it into Vercel as `GITHUB_TOKEN`.

To rotate: create a new PAT, update `GITHUB_TOKEN` in Vercel, redeploy (or just save — Vercel injects env at runtime), then revoke the old PAT.

### Configure Vercel env vars (UI walkthrough)

1. Project → **Settings** → **Environment Variables**.
2. For each variable above, click **Add**, enter key/value, select environments (Production / Preview / Development), save.
3. Trigger a redeploy from the **Deployments** tab (`···` → **Redeploy**) so the function picks up new vars. Updating env alone does *not* update an existing running deployment.

### Add a post by hand (the slow way)

1. Create `posts/<slug>.md` locally (must match `^[a-z0-9][a-z0-9-]*$`).
2. Add optional frontmatter (`title`, `date`, `excerpt`).
3. Drop any images into `public/images/`, reference them as `/images/foo.png`.
4. `git add posts/<slug>.md public/images/... && git commit -m 'post: <slug>' && git push`.
5. Vercel auto-deploys on push; post is live in ~30s.

### Test the deployed endpoint

```bash
# Sanity check: hit the index — should return 200.
curl -sI https://<your-domain>/ | head -1

# Auth required (expect 401 without creds):
curl -s -o /dev/null -w "%{http_code}\n" -X POST https://<your-domain>/api/posts

# With creds (expect 201):
curl -X POST https://<your-domain>/api/posts \
  -u "$BLOG_USERNAME:$BLOG_PASSWORD" \
  -H "Content-Type: application/json" \
  -d '{"slug":"smoke-test","title":"Smoke test","content":"hi"}'

# Then delete it (or overwrite). There's no DELETE endpoint —
# delete via git:
#   git pull && git rm posts/smoke-test.md && git commit -m 'rm smoke-test' && git push
```

### If you're rate-limited

Response will be `429 Too Many Requests` with `Retry-After` and `RateLimit-*` headers. Wait the window out (15 min), or — if you locked yourself out and need access now — change `BLOG_PASSWORD` in Vercel and redeploy (new instance, fresh counter).

### Submit the sitemap to search engines

Once `BLOG_SITE_URL` is set and a deploy is live:

- **Google**: <https://search.google.com/search-console>. Add your domain as a property (DNS or HTML-file verification), then **Sitemaps** → submit `https://<your-domain>/sitemap.xml`.
- **Bing**: <https://www.bing.com/webmasters>. Same pattern. (Can also import directly from Google Search Console.)
- Verify a page renders correctly with the social/SEO meta:
  - OG/Twitter preview: <https://www.opengraph.xyz/> or paste a URL into Slack/Twitter directly.
  - JSON-LD validity: <https://search.google.com/test/rich-results>.
  - General SEO health: open Chrome DevTools → **Lighthouse** → run an SEO audit.

Crawling lag: after the first sitemap submit, Google usually indexes within a few days. New posts: the sitemap updates automatically (next deploy after the GitHub commit), so Google will pick them up on its next crawl — no resubmission needed.

### Switch themes (monthly cadence)

1. Add a CSS file at `public/themes/<new-name>.css` — write it yourself, or paste in what Claude generates.
2. Commit and push (Vercel auto-deploys, so the file lands first).
3. In Vercel **Settings → Environment Variables**, edit `BLOG_THEME` to `<new-name>` and save.
4. Redeploy from the **Deployments** tab so the function picks up the new env var.

Locally: `git pull && BLOG_THEME=<new-name> npm start`.

To preview a theme without changing the active one, set `BLOG_THEME=<new-name>` for a single `npm start` session — production stays untouched until you flip the env var on Vercel.

### Rotate the blog password

1. Generate a new password (see above).
2. Update `BLOG_PASSWORD` in Vercel **Settings → Environment Variables**.
3. Redeploy from the **Deployments** tab so the function reloads env.
4. Update `.env` locally to match.

### Tail logs

Vercel project → **Deployments** → pick the deployment → **Functions** → click the function for live logs. Or `vercel logs <deployment-url>` from the CLI.

### Run locally against the production posts

The repo *is* the source of truth (when `GITHUB_TOKEN` is configured on Vercel, every cURL post lands in git). So:

```bash
git pull
npm start
```

is enough to see everything that's deployed.
