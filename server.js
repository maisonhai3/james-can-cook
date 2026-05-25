import { app } from './app.js';

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log(`james-mai-can-cook listening on http://localhost:${PORT}`);
});
