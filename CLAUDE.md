# CLAUDE.md

Guidance for Claude Code (claude.ai/code) working on this repository.

## What this is

`james-mai-can-cook` is a personal blog. Markdown files in `posts/` → rendered HTML at request time. Deploys to Vercel as one Express function. Designed for monthly theme rotation.

The owner writes in Vietnamese. Site `<html lang="vi">`, copy is Vietnamese.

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

```
posts/                       *.md, one per post (frontmatter optional)
public/images/               referenced from posts as /images/<file>
public/images/spiderum/      archive imported from Spiderum
public/themes/               CSS files, BLOG_THEME picks which one is active
data/world-low.svg           inlined into /stats; bundled with the function via vercel.json includeFiles
app.js                       Express app — routes, rendering, POST handler
server.js                    local dev entry: app.listen()
api/index.js                 Vercel serverless entry: exports the Express app
vercel.json                  routing + posts/ + data/ bundling
scripts/import-spiderum.js   one-time Spiderum crawler
```

Single Express app, two entry points:

- `server.js` — local dev: `app.listen(PORT)`.
- `api/index.js` — Vercel serverless: `export default app`.

`vercel.json` rewrites **every** route to `/api/index`, so all rendering (including `/sitemap.xml`, `/robots.txt`, `/feed.xml`) goes through the same Express app. Vercel serves `public/` as static assets before requests reach the function; `express.static(PUBLIC_DIR)` only fires in local dev. `posts/**` is bundled into the serverless function via `functions.api/index.js.includeFiles`.

### Render pipeline

Markdown → HTML happens per-request, no caching:

1. `listPosts()` reads every `*.md` in `posts/` and sorts by date desc.
2. `readPost(slug)` parses frontmatter with `gray-matter`, body with `marked` (GFM on, line breaks off).
3. `layout({...})` wraps the body in a single HTML shell that owns all SEO/OG/JSON-LD/Twitter/canonical/RSS-discovery meta. There are no templates — HTML is composed inline in `app.js`.

If a post has no frontmatter `excerpt`, `autoExcerpt()` derives one from the first real paragraph (160 chars, markdown stripped). The same excerpt is used in the index, OG/Twitter description, JSON-LD `BlogPosting.description`, and RSS `<description>`.

### Canonical URL resolution

`siteUrl(req)` returns, in order:
1. `BLOG_SITE_URL` (trailing slash stripped) — preferred for production.
2. `https://${VERCEL_URL}` — auto-injected by Vercel; usable but preview deploys compete with production in search results.
3. `${req.protocol}://${req.get('host')}` — local dev fallback.

This URL flows into every canonical/OG/sitemap/RSS link, so setting `BLOG_SITE_URL` is the lever that points search engines and social cards at the right origin.

## Conventions

- **Posts are markdown.** Frontmatter: `title`, `date`, `excerpt`, optional `category`, optional `spiderum_url` backlink for imported posts.
- **Slugs match `^[a-z0-9][a-z0-9-]*$`.** Lowercase, hyphens, no diacritics. Imported posts keep the trailing hash from Spiderum URLs for uniqueness.
- **Excerpt fallback:** if `excerpt` is missing from frontmatter, the first paragraph is auto-extracted (~160 chars, markdown stripped).
- **Date sort:** posts ordered newest-first across index, ToC, sitemap, RSS. Sort key is frontmatter `date` if present, else file mtime.
- **No build step.** Everything renders at request time. Don't introduce one.

## Environment-driven behavior

Several behaviors flip based on env vars rather than code:

| Variable                          | Effect                                                                                          |
|-----------------------------------|-------------------------------------------------------------------------------------------------|
| `BLOG_THEME`                      | Picks `public/themes/<value>.css`. Sanitised to `[a-z0-9-]`. Missing file → unstyled, no error. |
| `BLOG_SITE_URL`                   | See canonical URL resolution above.                                                             |
| `BLOG_TITLE` / `BLOG_DESCRIPTION` / `BLOG_AUTHOR` | Site-level metadata used in `<head>`, RSS, OG, JSON-LD, footer.                  |
| `VERCEL`                          | Auto-set on Vercel — gates the Speed Insights `<script>` tags in `layout()`.                    |
| `GOATCOUNTER_CODE`                | When set, GoatCounter tracking `<script>` is injected in `layout()` and `/stats` shows total visits. |
| `GOATCOUNTER_TOKEN`               | When set, `/stats` additionally fetches per-country stats and renders the world map filled by visit intensity. |

## Themes

A theme is **one CSS file** under `public/themes/<name>.css`. Active theme = `BLOG_THEME` env var. Add a new theme by dropping a CSS file, setting the env var, redeploying — no code change. The HTML structure in `layout()` is fixed; selectors a theme can rely on are documented in the README under "Themes".

Current themes:
- `default.css` — minimal, system fonts, has `prefers-color-scheme: dark`.
- `gemini-glow.css` — the active production theme. Soft multi-hue radial glow, Newsreader serif body + Geist sans UI, supports both `data-theme` attribute (manual toggle) and `prefers-color-scheme` (auto). Comes from a claude.ai/design handoff (May 2026).

Theme files use CSS variables (`--paper`, `--ink`, `--accent`, `--font-display`, etc.). Layout-level chrome CSS in `app.js` references these with fallbacks so non-gemini-glow themes still render.

## Layout chrome (lives across all themes)

`layout()` in `app.js` injects:
- A floating chrome (top-right): segmented nav `Trang chủ ↔ Bài viết` + dark-mode toggle button. `Bài viết` always routes to the most recent post (server computes `latestSlug`).
- A floating auto-hide ToC (`#toc`) on post pages only. Lists every post; hover edge or item to peek; Esc closes. Active item is highlighted.
- A back link "← Về trang chủ" at the bottom of every post.
- A footer with author + entry count.
- A theme-init `<script>` in `<head>` that reads `localStorage['jmcc-theme']` before render — avoids FOUC when the user has a manual preference.
- Inline `<style>` block (~3KB) with the chrome/ToC CSS so it works across themes.

The chrome is **structural**, not theme-specific. Its CSS lives inline in `app.js` (`CHROME_CSS` constant) and uses theme CSS variables with fallbacks. Themes own the visual language (typography, colors, glow); chrome works regardless of which theme is active. If a new theme needs to restyle the chrome, override the relevant selectors at the bottom of the theme CSS — don't touch `CHROME_CSS`.

## Adding posts

Two paths:
1. **Git**: write `posts/<slug>.md`, commit, push. Live after Vercel build.
2. **Import**: `scripts/import-spiderum.js` for Spiderum archives. One-time tool; reads `SPIDERUM_TOKEN` from env.

Filename → slug. `posts/<slug>.md` becomes `/posts/<slug>`. Frontmatter is optional but useful (`title`, `date`, `excerpt`, plus arbitrary keys — the Spiderum importer adds `category` and `spiderum_url`). Images go in `public/images/`, referenced as `/images/<file>`.

## Things not to do

- Don't add a build step.
- Don't introduce a framework (Next.js / Astro / etc.) — the current setup is intentionally minimal. The user weighed Astro and stayed with this.
- Don't commit `SPIDERUM_TOKEN` or any other secrets. They live in env only.
- Don't delete `public/themes/default.css` — it's the safety fallback.
