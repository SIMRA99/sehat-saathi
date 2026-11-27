import express from 'express';
import path from 'node:path';

const app = express();
const port = Number(process.env.PORT) || 3000;
const clientDir = path.resolve(process.cwd(), 'client/dist');

app.disable('x-powered-by');
app.use(express.json({ limit: '32kb' }));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, llm: process.env.LLM_API_KEY ? 'key_set' : 'key_not_set' });
});

app.use('/api', (_req, res) => res.status(404).json({ status: 'not_found' }));
app.use(express.static(clientDir));
app.get('*', (_req, res) => res.sendFile(path.join(clientDir, 'index.html')));

app.listen(port, '0.0.0.0', () => console.log(`Sehat Saathi running on http://localhost:${port}`));
