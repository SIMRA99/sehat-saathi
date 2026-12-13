import type { App } from '../useSaathi';

/** The Hindi / English switch. The Hindi button is the one place Devanagari stays on screen in English. */
export default function LangSwitch({ app }: { app: App }) {
  const { saathi } = app;
  const lang = saathi.p.elder.language;
  const en = lang === 'en-IN';
  const kn = lang === 'kn-IN';
  return (
    <div className="lang-switch" role="group" aria-label="App language">
      <button type="button" lang="hi" aria-pressed={!en && !kn} onClick={() => saathi.setLanguage('hi-IN')}>हिंदी</button>
      <button type="button" aria-pressed={en} onClick={() => saathi.setLanguage('en-IN')}>English</button>
    </div>
  );
}
