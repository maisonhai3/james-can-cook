import { app } from './app.js';

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log(`james-mai-can-cook listening on http://localhost:${PORT}`);
  if (!process.env.BLOG_USERNAME || !process.env.BLOG_PASSWORD) {
    console.warn('warning: BLOG_USERNAME/BLOG_PASSWORD not set — POST /api/posts is disabled');
  }
  if (!process.env.GITHUB_TOKEN || !process.env.GITHUB_REPO) {
    console.warn('info: GITHUB_TOKEN/GITHUB_REPO not set — POST writes to local posts/ instead of committing to GitHub');
  }
});
