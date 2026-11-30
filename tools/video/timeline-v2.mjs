/**
 * Extra footage for version 2 of the demo video. It films, in one take:
 *   1. the registration walk-through: home page -> step 1 -> step 2 -> (step 3, cut out later) -> step 4,
 *      where Saathi speaks its first line. The four captions appear in the side panel.
 *   2. two stills used to replace on-screen text: the emergency caption without "No AI.",
 *      and the end card without the "needs no keys" sentence.
 *
 * The details typed in are the app's own sample person (the Amma the demo shows next).
 * Like every other take, it films only the automated page and never opens the real microphone.
 *
 * Run:  node record.mjs timeline-v2.mjs --out out-v2
 * Each "MARK name" line in the log is a cut point that splice-v2.mjs reads from out-v2/events.json.
 * Set SHOTS=1 to also save still images of each step (for checking the take).
 */
const SHOTS = Boolean(process.env.SHOTS);

/**
 * Runs before filming. The speech service answers slowly when it has been idle (6 s in the first take,
 * so the app gave up on it), so ask the app's own /api/tts for one short line first. Nothing is recorded yet.
 */
export async function prepare(T) {
  for (let i = 0; i < 2; i++) {
    const r = await T.app.evaluate(async () => {
      const t0 = Date.now();
      const res = await fetch('/api/tts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'नमस्ते!', lang: 'hi-IN', slow: false }) });
      await res.arrayBuffer();
      return `${res.status} in ${Date.now() - t0} ms`;
    });
    T.log(`speech warm-up ${i + 1}: ${r}`);
  }
}

export default async function timeline(T) {
  const { stage } = T;
  const mark = (name) => T.log(`MARK ${name}`);
  const shot = (name) => (SHOTS ? T.shot(name) : undefined);
  const byLabel = (label, exact = false) => T.app.getByLabel(label, { exact }).first();
  /** Type into a field quickly but visibly. */
  const type = async (label, text, { exact = false, pause = 90 } = {}) => {
    const field = byLabel(label, exact);
    await field.click();
    await field.fill('');
    await field.pressSequentially(text, { delay: 5 });
    await T.sleep(pause);
  };
  const glideTo = async (locator) => {
    await locator.evaluate((el) => el.scrollIntoView({ behavior: 'smooth', block: 'center' }));
    await T.sleep(380);
  };

  // ---- The home page, looking exactly as it does in the original at 0:19 ----
  await stage.chapter('Sehat Saathi');
  await stage.note('A voice companion that asks the question for them, in Hindi.');
  await T.app.locator('.lp-logged.on').waitFor({ state: 'visible', timeout: 25000 });   // the sample call has played to its end
  await T.sleep(900);
  mark('home');
  await T.sleep(150);
  await stage.note('Register a new patient');
  await T.sleep(800);

  // ---- Step 1: details and medical history ----
  await T.click('Register a parent');
  mark('step1');
  await T.sleep(250);
  await stage.note('Details and medical history');
  await type('Full name', 'Kamala Devi', { exact: true });
  await byLabel('Age', true).fill('72');
  await T.sleep(150);
  await type('Saathi should call them', 'Amma');
  await byLabel('Home address').fill('14, Sample Colony, Indira Nagar, Lucknow 226016');
  await glideTo(byLabel('Diagnosis / conditions'));
  await type('Diagnosis / conditions', 'diabetes, high blood pressure');
  await type('Allergies', 'penicillin', { exact: true });
  await type('Foods to avoid', 'grapefruit, sweets');
  await T.sleep(350);
  await shot('v2-step1');

  // ---- Step 2: medicines ----
  await T.click('Save and continue →');
  mark('step2');
  await stage.note('Medicines');
  await T.sleep(300);
  await T.click('+ Add a medicine');
  await T.sleep(200);
  await type('Medicine name', 'BP');
  await byLabel('What is it for?').selectOption('bp');
  await T.sleep(150);
  await type('How it looks', 'chhoti safed gol goli');
  await type('Where is it usually kept?', 'rasoi ki almari');
  await glideTo(T.app.getByText('When is it taken?').first());
  await T.sleep(450);
  await shot('v2-step2');
  mark('step2-end');

  // ---- Step 3 (trusted people and the declaration): needed by the app, cut out of the video ----
  await T.click('Save and continue →');
  await byLabel('Name', true).fill('Rahul');
  await byLabel('Phone (with country code)').fill('+91 90000 00001');
  for (const box of await T.app.locator('fieldset', { hasText: 'Declaration' }).locator('input[type=checkbox]').all()) await box.check();
  await T.click('Save and continue →');
  await T.app.getByRole('button', { name: 'Start the conversation' }).waitFor({ state: 'visible', timeout: 8000 });
  await T.sleep(250);

  // ---- Step 4: Saathi checks the details with them by voice ----
  mark('step4');
  await stage.note('Confirmed by voice');
  await T.sleep(550);
  await T.click('Start the conversation');
  mark('start-click');
  for (let i = 0; i < 200 && !(await T.app.evaluate(() => window.__ttsPlaying > 0)); i++) await T.sleep(40);
  mark('saathi-speaks');
  await T.saathiIdle({ timeout: 20000, settleMs: 700 });
  mark('saathi-done');
  await shot('v2-step4');
  await T.sleep(300);

  // ---- Stills for replacing on-screen text ----
  await stage.clearLines();
  await stage.chapter('4 · An emergency');
  await stage.note('Chest pain: fixed scripts take over.');
  await T.sleep(1200);
  mark('still-emergency-caption');
  await shot('v2-emergency-caption');
  await T.sleep(500);

  await stage.card({
    theme: 'dark',
    kicker: 'Sehat Saathi · सेहत साथी',
    title: 'A patient voice for every elder.',
    sub: 'Speech by Sarvam AI, with the browser’s own voice as a free fallback.',
    foot: [
      '*github.com/SIMRA99/sehat-saathi  ·  Team Hack Like Houdini: Simra Nazim, Divya Baragi, Nithin G',
      'Narration and Amma’s lines use ElevenLabs voices. Amma’s lines are clips played into the app’s microphone input; speech recognition, decisions and Saathi’s replies are the live build.',
    ],
  });
  await T.sleep(1300);
  mark('still-end-card');
  await shot('v2-end-card');
  await T.sleep(600);
}
