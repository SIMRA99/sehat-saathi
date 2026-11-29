import { createApp } from './app';
import { loadDotEnv } from './env';

loadDotEnv();

const port = Number(process.env.PORT) || 3000;
const host = process.env.HOST?.trim() || '127.0.0.1';
const app = createApp();

app.listen(port, host, () => console.log(`Sehat Saathi running on http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`));
