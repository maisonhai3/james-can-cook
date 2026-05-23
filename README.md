# james-mai-can-cook

James is exploring his mind. Markdown in, HTML out.

## Layout

```
posts/            *.md files, one per post (frontmatter optional)
public/images/    images referenced from posts as /images/<file>
server.js         Express app: list, render, accept new posts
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

Posts created via cURL are written as `posts/<slug>.md` — same as posts you commit. Pull them into git when you want to keep them.
