import { describe, expect, it } from 'vitest';
import { outcome, stages } from '../family/AgentBrain';
import type { Decision } from '../store/types';

const base: Decision = {
  id: 'd1', ts: 0, heard: 'kya main ek aur goli le loon', route: 'deliberate', intent: 'AI_REPLY', guardrails: [],
  options_considered: [], chosen: '', contacted: [], record_versions_used: {},
  risk: { route: 'ai', level: 'medium', score: 40, reasons: ['asks about a dose'] },
};

describe('Agent brain view', () => {
  it('shows an AI reply that was said as spoken', () => {
    const d = { ...base, draft: 'Haan Amma, aapki agli goli raat 9 baje hai.', said: 'Haan Amma, aapki agli goli raat 9 baje hai.', police: { verdict: 'approve' as const, reason: '' } };
    expect(outcome(d).cls).toBe('spoken');
    expect(stages(d).find((s) => s.key === 'police')?.state).toBe('used');
  });

  it('shows an AI reply held back by the second AI as blocked', () => {
    const d = { ...base, draft: 'Ek aur goli le lijiye.', said: 'Yeh baat main Rahul se poochti hoon.', police: { verdict: 'block' as const, reason: 'changes a dose' } };
    expect(outcome(d).cls).toBe('blocked');
    expect(stages(d).find((s) => s.key === 'police')?.state).toBe('blocked');
  });

  it('shows a reply stopped by the code safety rules as blocked', () => {
    const d = { ...base, draft: 'Take 10 mg more.', said: 'Main Rahul se poochti hoon.', guardrails: [{ rule: 'No dose changes', passed: false, detail: '10 mg' }] };
    expect(outcome(d).cls).toBe('blocked');
    expect(stages(d).find((s) => s.key === 'safety')?.state).toBe('blocked');
  });

  it('marks an emergency reflex with no AI', () => {
    const d = { ...base, route: 'reflex' as const, intent: 'EMERGENCY', said: 'Amma, main abhi Rahul ko phone laga rahi hoon.', risk: { ...base.risk!, level: 'emergency' as const } };
    expect(outcome(d).cls).toBe('reflex');
    const s = stages(d);
    expect(s.find((x) => x.key === 'reflex')?.state).toBe('used');
    expect(s.find((x) => x.key === 'ai')?.state).toBe('skipped');
  });

  it('shows an AI failure', () => {
    const d = { ...base, route: 'habit' as const, aiError: 'timeout', said: 'Achha Amma.' };
    expect(outcome(d).cls).toBe('failed');
    expect(stages(d).find((s) => s.key === 'ai')?.state).toBe('failed');
  });
});
