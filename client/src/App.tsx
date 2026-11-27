import { useState } from 'react';

type Tab = 'elder' | 'family';

export default function App() {
  const [tab, setTab] = useState<Tab>('elder');
  return (
    <>
      <header className="topbar">
        <h1>Sehat Saathi</h1>
        <nav className="tabs">
          <button className={tab === 'elder' ? 'active' : ''} onClick={() => setTab('elder')}>Elder</button>
          <button className={tab === 'family' ? 'active' : ''} onClick={() => setTab('family')}>Family</button>
        </nav>
      </header>
      <main>
        {tab === 'elder' ? <section className="card">Elder screen</section> : <section className="card">Family dashboard</section>}
      </main>
    </>
  );
}
