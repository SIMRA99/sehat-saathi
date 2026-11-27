import { useState, type ReactNode } from 'react';

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}</label>;
}
export function Text({ label, value, onChange, type = 'text' }: { label: string; value: string | number; onChange(v: string): void; type?: string }) {
  return <Field label={label}><input type={type} value={value} onChange={(e) => onChange(e.target.value)} /></Field>;
}
export function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange(v: boolean): void }) {
  return <label className="check"><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /> {label}</label>;
}
const split = (s: string, by: RegExp) => s.split(by).map((x) => x.trim()).filter(Boolean);

/** A list edited as text. Keeps what is typed, and reports the cleaned list. */
export function ListField({ label, value, onChange, lines = false }: { label: string; value: string[]; onChange(v: string[]): void; lines?: boolean }) {
  const [text, setText] = useState(value.join(lines ? '\n' : ', '));
  const change = (s: string) => { setText(s); onChange(split(s, lines ? /\n/ : /,/)); };
  return (
    <Field label={label}>
      {lines ? <textarea rows={3} value={text} onChange={(e) => change(e.target.value)} /> : <input value={text} onChange={(e) => change(e.target.value)} />}
    </Field>
  );
}
