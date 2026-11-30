/**
 * The submission video, about 2 minutes 45 seconds. Every step in the app is driven by speech:
 * Amma's lines are voice clips played into the app's microphone input, and what Saathi hears,
 * decides and says back is the live build.
 *
 * Run:  node record.mjs timeline-final.mjs --out out-final   then   node mix.mjs final --out out-final
 * Set SHOTS=1 to also save still images of the stage at each step (for checking a take).
 */
const N = (n) => `audio/narration/n${n}.mp3`;
const A = {
  pickUp: 'audio/amma/a1-haan-beta.mp3',
  took: 'audio/amma/a2-le-li.mp3',
  yes: 'audio/amma/a3-haan-ji.mp3',
  mango: 'audio/amma/a4-aam.mp3',
  dizzy: 'audio/amma/a5-chakkar.mp3',
  sugar: 'audio/amma/a6-sugar.mp3',
  chest: 'audio/amma/a7-seene.mp3',
};
const SHOTS = Boolean(process.env.SHOTS);

export default async function timeline(T) {
  const { stage } = T;
  const shot = (name) => (SHOTS ? T.shot(name) : undefined);

  /** Amma speaks; her line and its translation appear as she starts. */
  const amma = async (file, hindi, english) => {
    await T.micReady();
    await stage.line('amma', hindi, english);
    await T.amma(file);
  };
  /** Runs an action, shows Saathi's reply in the transcript as soon as she starts, and waits until she has finished. */
  const saathi = async (action, english, opts = {}) => {
    const snap = await T.snapshot();
    await action();
    const began = await T.waitCaptionChange(snap.caption, opts.timeout ?? 20000);
    if (began) await stage.line('saathi', began, english);
    const said = await T.reply(snap, opts);
    if (said && said !== began) await stage.amend(said);   // she may add sentences after the first one appears
    return said;
  };

  // ---- Opening: the problem, in the family's own words ----
  await stage.card({
    theme: 'light', big: true,
    kicker: '149 million Indians are over sixty',
    title: 'दवाई ', mark: 'ली?',
    sub: '“Did you take your medicine?” Their children ask it on every phone call.',
    foot: 'Population figure: UNFPA and IIPS, India Ageing Report 2023 (1 July 2022).',
  });
  await T.sleep(700);
  await shot('01-opening');
  await T.narrate(N(1));
  await T.sleep(250);

  // ---- The product's first page ----
  await stage.chapter('Sehat Saathi');
  await stage.note('A voice companion that asks the question for them, in Hindi.');
  await stage.card(null);
  await T.sleep(500);
  const n2 = await T.narrate(N(2), { wait: false });
  await T.sleep(n2 - 2400);
  await shot('02-landing');
  await T.click('Try the demo');
  await T.sleep(2400 + 250);

  // ---- 1. The dose call ----
  await stage.chapter('1 · The dose call');
  await stage.note('From here on, everything is spoken. Nothing is typed.');
  await saathi(() => T.click('Start Saathi'), 'Hello Amma. I am Saathi. Just say “Saathi” whenever you need me.');

  await T.click('Open demo panel');
  await T.sleep(450);
  await T.click('+15 min');                       // the simulated clock reaches 9:00 and the dose rings
  await T.sleep(450);
  await T.click('Close demo panel');
  await stage.note('9:00 am. Saathi rings, like a phone call.');
  await T.sleep(300);
  await shot('03-ringing');
  await T.narrate(N(3));

  await saathi(() => amma(A.pickUp, 'हाँ बेटा, बोलो।', 'Yes dear, tell me.'), 'Amma, it is time for the small round white tablet after breakfast. Have you taken it?');
  await saathi(() => amma(A.took, 'हाँ, ले ली।', 'Yes, I took it.'), 'So you have taken the tablet, right?');
  await stage.note('Saathi repeats it back. Nothing is logged yet.');
  await shot('04-repeat-back');
  await T.narrate(N(4));
  await saathi(() => amma(A.yes, 'हाँ जी।', 'Yes.'), 'Very good, Amma.');
  await stage.note('Logged as taken, only after she confirmed.');
  await T.sleep(700);
  await shot('05-logged');

  // ---- 2. A health question goes to the family ----
  await stage.clearLines();
  await stage.chapter('2 · A health question');
  await stage.note('Saathi never answers health questions itself.');
  await T.narrate(N(5));
  await saathi(() => amma(A.mango, 'अच्छा साथी, क्या मैं आम खा सकती हूँ?', 'Saathi, can I eat a mango?'), 'I will ask Rahul. He will let you know.', { timeout: 25000 });
  await stage.note('The question now waits for her son on the family dashboard.');
  await T.sleep(600);
  await shot('06-mango');

  // ---- 3. She feels unwell ----
  await stage.clearLines();
  await stage.chapter('3 · She feels unwell');
  await stage.note('Distress needs no wake word.');
  await T.narrate(N(6));
  await saathi(() => amma(A.dizzy, 'मुझे चक्कर आ रहा है।', 'I am feeling dizzy.'), 'Do not worry, Amma. Sit down. Check your sugar. What is the reading?', { timeout: 25000 });
  await saathi(() => amma(A.sugar, 'एक सौ दस आई है।', 'It is one hundred and ten.'), 'All right, Amma. I will check on you again in a little while.', { timeout: 25000 });
  await T.sleep(700);
  await shot('07-dizzy');

  // ---- 4. An emergency ----
  await stage.clearLines();
  await stage.chapter('4 · An emergency');
  await stage.note('Chest pain: fixed scripts take over.');
  await saathi(() => amma(A.chest, 'मेरे सीने में दर्द हो रहा है।', 'I have pain in my chest.'), 'Help is coming, Amma. I am right here. I have told Rahul and Mrs. Sharma.');
  // In an emergency the orb reads "Help is coming", not "Speaking": wait for her fixed lines to start and to finish.
  await T.sleep(1800);
  await T.saathiIdle({ settleMs: 1300 });
  await stage.amend(await T.caption());
  await stage.note('Her son, a neighbour and 112 are alerted. In this prototype the calls are simulated on screen.');
  await shot('08-emergency');
  const n7 = await T.narrate(N(7), { wait: false });
  await T.sleep(n7 - 1300);

  // ---- 5. What the family sees ----
  await T.click('Family dashboard');
  await T.sleep(1300 + 200);
  await stage.clearLines();
  await stage.chapter('5 · What the family sees');
  await stage.note('Today’s doses, the question waiting for an answer, and every decision in plain English.');
  const n8 = await T.narrate(N(8), { wait: false });
  await T.sleep(1300);
  await shot('09-dashboard-emergency');
  await T.click('Mark resolved');
  await T.sleep(3300);
  await shot('10-dashboard-today');
  await T.click('Decision log');
  await T.sleep(Math.max(600, n8 - 1300 - 3300 + 500));
  await shot('11-decision-log');

  // ---- Close ----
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
  await T.sleep(600);
  await shot('12-close');
  await T.narrate(N(9));
  await T.sleep(900);
}
