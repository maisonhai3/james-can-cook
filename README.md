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
cp .env.example .env   # then edit BLOG_API_TOKEN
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

## Write a post via cURL (no git push)

Set `BLOG_API_TOKEN` in `.env`, then:

**Raw markdown** (frontmatter parsed for title/slug):

```bash
curl -X POST http://localhost:3000/api/posts \
  -H "Authorization: Bearer $BLOG_API_TOKEN" \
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
  -H "Authorization: Bearer $BLOG_API_TOKEN" \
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
   - `BLOG_API_TOKEN` — long random string. Required to enable `POST /api/posts`.
   - `GITHUB_TOKEN` — fine-grained PAT with **Contents: Read and write** on this repo.
   - `GITHUB_REPO` — `haims-3607/james-mai-can-cook`.
   - `GITHUB_BRANCH` — `main` (or whichever branch Vercel deploys from).
3. Deploy. cURL against the deployment URL:

```bash
curl -X POST https://<your-vercel-domain>/api/posts \
  -H "Authorization: Bearer $BLOG_API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"slug":"from-the-road","title":"From the road","content":"Posting from a plane."}'
```

The response includes the commit SHA. Wait ~30s for Vercel to rebuild, then visit `/posts/from-the-road`.

### Notes

- Images go in `public/images/`. Vercel serves `public/` as static assets automatically — no extra config.
- The function's filesystem is read-only on Vercel, so the GitHub commit path is required for posting. Local dev still uses the filesystem when `GITHUB_TOKEN`/`GITHUB_REPO` aren't set.
- New posts only appear after Vercel's rebuild lands. There's no in-memory store.
