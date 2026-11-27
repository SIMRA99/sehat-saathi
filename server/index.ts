import express from 'express';
import path from 'node:path';
import { callLlm, readConfig, sanitizeContext } from './llm';

const app = express();
const port = Number(process.env.PORT) || 3000;
const llm = readConfig(process.env);
const clientDir = path.resolve(process.cwd(), 'client/dist');

app.disable('x-powered-by');
app.use(express.json({ limit: '32kb' }));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, llm: llm ? 'key_set' : 'key_not_set' });
});

app.post('/api/chat', async (req, res) => {
  if (!llm) return void res.json({ status: 'key_not_set' });
  const context = sanitizeContext(req.body);
  if (!context) return void res.status(400).json({ status: 'error' });
  const reply = await callLlm(llm, context);
  res.json(reply ? { status: 'ok', ...reply } : { status: 'error' });
});

app.use('/api', (_req, res) => res.status(404).json({ status: 'not_found' }));
app.use(express.static(clientDir));
app.get('*', (_req, res) => res.sendFile(path.join(clientDir, 'index.html')));

app.listen(port, '0.0.0.0', () => console.log(`Sehat Saathi running on http://localhost:${port}`));
