import { createApp } from './app';
import { connectDatabase } from './database';
import { loadDotEnv } from './env';
import { startKeepAwake } from './keepAwake';

loadDotEnv();

const port = Number(process.env.PORT) || 3000;
const host = process.env.HOST?.trim() || '127.0.0.1';
const db = connectDatabase(process.env);
if (db) console.log('Database: on (DATABASE_URL). Family copies and photos are kept in Postgres.');
const app = createApp({ db });

app.listen(port, host, () => {
  console.log(`Sehat Saathi running on http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`);
  if (startKeepAwake(process.env)) console.log('Keep-awake is on: the server visits its own health page every 10 minutes.');
});
