# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm install
npm start         # node server.js — local dev on PORT (default 3000)
npm run dev       # node --watch server.js — auto-reload on file changes
```

No build step, no lint config, no test suite. The project is ESM (`"type": "module"`); use `import` not `require`.

One-off importer (not wired into runtime):

```bash
SPIDERUM_TOKEN='<jwt>' node scripts/import-spiderum.js [--profile=<name>] [--dry-run] [--overwrite]
```

## Architecture

Single Express app, two entry points:

- `server.js` — local dev: `app.listen(PORT)`.
- `api/index.js` — Vercel serverless: `export default app`.

`vercel.json` rewrites **every** route to `/api/index`, so all rendering (including `/sitemap.xml`, `/robots.txt`, `/feed.xml`, static `/themes/*.css`, `/images/*`) goes through the same Express app. Vercel serves `public/` as static assets before requests reach the function; `express.static(PUBLIC_DIR)` only fires in local dev. `posts/**` is bundled into the serverless function via `functions.api/index.js.includeFiles`.

### Render pipeline

Markdown → HTML happens per-request, no caching:

1. `listPosts()` reads every `*.md` in `posts/` and sorts by date desc.
2. `readPost(slug)` parses frontmatter with `gray-matter`, body with `marked` (GFM on, line breaks off).
3. `layout({...})` wraps the body in a single HTML shell that owns all SEO/OG/JSON-LD/Twitter/canonical/RSS-discovery meta. There are no templates — HTML is composed inline in `app.js`.

If a post has no frontmatter `excerpt`, `autoExcerpt()` derives one from the first real paragraph (160 chars, markdown stripped). The same excerpt is used in the index, OG/Twitter description, JSON-LD `BlogPosting.description`, and RSS `<description>`.

### Write pipeline (`POST /api/posts`)

The endpoint has two storage backends, chosen at runtime by env presence:

- `GITHUB_TOKEN` + `GITHUB_REPO` set → `commitToGitHub()` PUTs `posts/<slug>.md` via the Contents API (this is the **only** option on Vercel — the function filesystem is read-only).
- Neither set → `fs.writeFile()` to local `posts/`.

Both paths share the same body parsing (markdown text *or* JSON `{slug,title,content}`), the same slug resolution order (`X-Slug` header → frontmatter `slug` → JSON `slug` → slugified `title`), the same slug regex `^[a-z0-9][a-z0-9-]*$`, and the same overwrite semantics (`?overwrite=1` or `X-Overwrite: 1`).

Order of middleware on `POST /api/posts` matters: `rateLimit` runs **before** `requireBasicAuth` so failed credentials still count toward the 30/15min limit. The rate-limit store is in-memory — on Vercel each function instance has its own counter, so the effective limit per IP is "slightly higher than 30/15min". `app.set('trust proxy', 1)` makes `req.ip` reflect the real client behind Vercel's edge.

Password comparison uses `crypto.timingSafeEqual` on equal-length buffers; mismatched lengths still run a dummy compare so failure timing is flat.

### Canonical URL resolution

`siteUrl(req)` in `app.js` returns, in order:
1. `BLOG_SITE_URL` (strip trailing slash) — preferred for production.
2. `https://${VERCEL_URL}` — Vercel auto-injected; usable but preview deploys would compete with production in search results.
3. `${req.protocol}://${req.get('host')}` — local dev fallback.

This URL flows into every canonical/OG/sitemap/RSS link, so setting `BLOG_SITE_URL` is the lever that points search engines and social cards at the right origin.

## Environment-driven behavior

Several behaviors flip based on env vars rather than code:

| Variable                          | Effect                                                                                       |
|-----------------------------------|----------------------------------------------------------------------------------------------|
| `BLOG_USERNAME` / `BLOG_PASSWORD` | When unset, `POST /api/posts` returns 503. Required to enable writes.                        |
| `GITHUB_TOKEN` + `GITHUB_REPO`    | When set, writes commit to GitHub. When unset, writes go to local filesystem.                |
| `BLOG_THEME`                      | Picks `public/themes/<value>.css`. Sanitised to `[a-z0-9-]`. Missing file → unstyled, no error. |
| `BLOG_SITE_URL`                   | See canonical URL resolution above.                                                          |
| `VERCEL`                          | Auto-set on Vercel — gates the Speed Insights `<script>` tags in `layout()`.                |

## Adding posts

- Filename → slug. `posts/<slug>.md` becomes `/posts/<slug>`. Slugs must match `^[a-z0-9][a-z0-9-]*$`.
- Frontmatter is optional: `title`, `date`, `excerpt`, plus arbitrary keys (the Spiderum importer adds `category` and `spiderum_url`).
- Date sort uses frontmatter `date` if present, otherwise the file's `mtime`.
- Images go in `public/images/`, referenced as `/images/<file>`.

## Themes

`public/themes/<BLOG_THEME>.css` is the entire styling surface — there is no shared/base stylesheet. The HTML structure in `layout()` is fixed; selectors a theme can rely on are documented in the README under "Themes". A new theme is one CSS file plus a Vercel env-var change; no code edits.
