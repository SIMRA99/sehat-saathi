import { useState, type ReactNode } from 'react';

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}</label>;
}
export function Text({ label, value, onChange, type = 'text', invalid }: { label: string; value: string | number; onChange(v: string): void; type?: string; invalid?: boolean }) {
  return <Field label={label}><input type={type} value={value} aria-invalid={invalid || undefined} onChange={(e) => onChange(e.target.value)} /></Field>;
}
export function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange(v: boolean): void }) {
  return <label className="check"><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /> {label}</label>;
}
const split = (s: string, by: RegExp) => s.split(by).map((x) => x.trim()).filter(Boolean);
const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((v, i) => v === b[i]);

/** A list edited as text. Keeps what is typed, and reports the cleaned list. */
export function ListField({ label, value, onChange, lines = false }: { label: string; value: string[]; onChange(v: string[]): void; lines?: boolean }) {
  const sep = lines ? '\n' : ', ';
  const by = lines ? /\n/ : /,/;
  const [text, setText] = useState(() => value.join(sep));
  const [prevJoined, setPrevJoined] = useState(() => value.join('\0'));
  const joined = value.join('\0');
  if (prevJoined !== joined) {
    setPrevJoined(joined);
    if (!sameList(split(text, by), value)) setText(value.join(sep));
  }
  const change = (s: string) => { setText(s); onChange(split(s, by)); };
  return (
    <Field label={label}>
      {lines ? <textarea rows={3} value={text} onChange={(e) => change(e.target.value)} /> : <input value={text} onChange={(e) => change(e.target.value)} />}
    </Field>
  );
}
