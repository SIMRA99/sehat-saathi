/**
 * The saved lines, read back as conversations: who spoke, about what, how urgent it was and what was
 * promised. Worked out by rules from the record itself, so nothing is invented.
 */
import type { Alert, Consult, Severity, Task, TranscriptLine } from '../store/types';
import { detectLanguage, type SpokenLanguage } from './language';

const GAP_MS = 3 * 60_000;
/** An alert raised just after the last word still belongs to that conversation. */
const TAIL_MS = 60_000;
const ORDER: Severity[] = ['emergency', 'urgent', 'watch', 'info'];

export interface Conversation {
  id: string;
  start: number;
  end: number;
  lines: TranscriptLine[];
  language: SpokenLanguage | null;
  /** her first words, or that she did not speak */
  why: string;
  urgency: Severity | 'none';
  flags: string[];
  promised: string[];
}

export function conversations(
  transcript: TranscriptLine[],
  record: { alerts: Alert[]; consults: Consult[]; tasks: Task[] },
  family: string,
): Conversation[] {
  const groups: TranscriptLine[][] = [];
  for (const line of [...transcript].sort((a, b) => a.ts - b.ts)) {
    const group = groups.at(-1);
    if (group && line.ts - group.at(-1)!.ts <= GAP_MS) group.push(line);
    else groups.push([line]);
  }
  return groups.map((lines, i) => {
    const start = lines[0].ts;
    const end = lines.at(-1)!.ts;
    const until = Math.min(end + TAIL_MS, groups[i + 1]?.[0].ts ?? Infinity);
    const during = (ts: number) => ts >= start && ts <= until;
    const alerts = record.alerts.filter((a) => during(a.ts));
    const hers = lines.filter((l) => l.who === 'amma');
    const spoken = hers.map((l) => detectLanguage(l.text)).filter((l): l is SpokenLanguage => !!l);
    return {
      id: lines[0].id,
      start,
      end,
      lines,
      language: spoken.at(-1) ?? null,
      why: hers[0]?.text ?? 'No reply from them',
      urgency: ORDER.find((s) => alerts.some((a) => a.severity === s)) ?? 'none',
      flags: [...new Set(alerts.map((a) => a.title))],
      promised: [
        ...record.consults.filter((c) => during(c.ts)).map((c) => `Ask ${family}: ${c.summary}`),
        ...record.tasks.filter((t) => t.promisedMin && t.promisedAt && during(t.promisedAt)).map((t) => `Ring back in ${t.promisedMin} minutes`),
      ],
    };
  });
}
