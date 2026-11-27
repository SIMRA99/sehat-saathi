export const MINUTE = 60_000;
export const DAY = 24 * 60 * MINUTE;
const pad = (n: number) => String(n).padStart(2, '0');

export const dateKey = (ms: number): string => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
export const hhmm = (ms: number): string => `${pad(new Date(ms).getHours())}:${pad(new Date(ms).getMinutes())}`;
export const minutesOf = (time: string): number => {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
};
export const atTime = (date: string, time: string): number => {
  const [y, mo, d] = date.split('-').map(Number);
  const [h, m] = time.split(':').map(Number);
  return new Date(y, mo - 1, d, h, m).getTime();
};
export const addDays = (date: string, n: number): string => dateKey(atTime(date, '12:00') + n * DAY);
export const daysBetween = (from: string, to: string): number => Math.round((atTime(to, '12:00') - atTime(from, '12:00')) / DAY);
/** "2:05 pm" */
export const clockText = (ms: number): string => {
  const d = new Date(ms);
  return `${d.getHours() % 12 || 12}:${pad(d.getMinutes())} ${d.getHours() < 12 ? 'am' : 'pm'}`;
};
export const partOfDay = (time: string): 'subah' | 'dopahar' | 'shaam' | 'raat' => {
  const h = Number(time.split(':')[0]);
  return h < 12 ? 'subah' : h < 16 ? 'dopahar' : h < 19 ? 'shaam' : 'raat';
};
