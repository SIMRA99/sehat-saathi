import { describe, expect, it } from 'vitest';
import { matchIntent, parseYesNo } from '../logic/intents';
import { normalize, parseNumber, toDevanagari } from '../logic/normalize';

describe('normalize', () => {
  it('maps Devanagari and Roman variants to the same tokens', () => {
    expect(normalize('हाँ, ले ली।')).toBe('haan le li');
    expect(normalize('हां ले ली')).toBe('haan le li');
    expect(normalize('Han, le lee!')).toBe('haan le li');
    expect(normalize('सीने में दर्द')).toBe('seene mein dard');
    expect(normalize('Nahin')).toBe('nahi');
    expect(normalize('साथी, शुगर वाली गोली')).toBe('saathi sugar wali goli');
  });
  it('handles mixed script and Devanagari digits', () => {
    expect(normalize('haan मैंने goli ले ली')).toContain('goli le li');
    expect(parseNumber('१२ गोलियां')).toBe(12);
  });
  it('parses Hindi number words', () => {
    expect(parseNumber('bees goliyan bachi hain')).toBe(20);
    expect(parseNumber('तीन')).toBe(3);
    expect(parseNumber('koi nahi')).toBeNull();
  });
  it('writes known words in Devanagari for the Hindi voice', () => {
    expect(toDevanagari('Le li?')).toBe('ले ली?');
  });
});

describe('dose reply intents', () => {
  it.each([
    ['haan', 'TAKEN'], ['haanji', 'TAKEN'], ['haan le li', 'TAKEN'], ['kha liya', 'TAKEN'], ['yes taken', 'TAKEN'], ['ho gaya', 'TAKEN'],
    ['हाँ ले ली', 'TAKEN'], ['खा ली', 'TAKEN'], ['khaane ke baad le li', 'TAKEN'],
    ['abhi leti hoon', 'TAKING_NOW'], ['abhi le rahi', 'TAKING_NOW'], ['मैं ले रही हूँ', 'TAKING_NOW'],
    ['baad mein', 'LATER'], ['thodi der mein', 'LATER'], ['nahaane ke baad', 'LATER'], ['बाद में', 'LATER'], ['abhi nahi, baad mein lungi', 'LATER'],
    ['nahi', 'NOT_TAKEN'], ['nahi li', 'NOT_TAKEN'], ['abhi nahi', 'NOT_TAKEN'], ['नहीं ली', 'NOT_TAKEN'], ['haan nahi li', 'NOT_TAKEN'], ['li nahi abhi', 'NOT_TAKEN'],
    ['yaad nahi', 'UNSURE'], ['pata nahi', 'UNSURE'], ['shayad le li', 'UNSURE'], ['याद नहीं', 'UNSURE'],
    ['kaunsi goli', 'WHICH_PILL'], ['kaun si goli', 'WHICH_PILL'], ['which one', 'WHICH_PILL'],
    ['phir se bolo', 'REPEAT'], ['kya', 'REPEAT'], ['samajh nahi aaya', 'REPEAT'], ['dobara', 'REPEAT'],
    ['goli khatam ho gayi', 'STOCK_OUT'], ['nahi bachi', 'STOCK_OUT'], ['खत्म हो गई', 'STOCK_OUT'],
    ['aaj mausam accha lag raha', 'UNKNOWN'],
    ['khali pet li', 'UNKNOWN'], ['finished taking', 'TAKEN'], ['not done', 'NOT_TAKEN'], ['abhi nahi hui', 'NOT_TAKEN'],
    ['subah li thi', 'TAKEN'], ['maine li', 'TAKEN'], ['le li thi', 'TAKEN'], ['goli finished', 'STOCK_OUT'], ['dabba khali', 'STOCK_OUT'],
  ])('%s -> %s', (text, intent) => expect(matchIntent(text).intent).toBe(intent));

  it('extracts minutes and purpose', () => {
    expect(matchIntent('10 minute baad').extracted.minutes).toBe(10);
    expect(matchIntent('das minute mein').extracted.minutes).toBe(10);
    expect(matchIntent('aadhe ghante baad').extracted.minutes).toBe(30);
    expect(matchIntent('sugar wali kaunsi hai').extracted.purpose).toBe('sugar');
    expect(matchIntent('दिल वाली कौन सी है').extracted.purpose).toBe('heart');
  });
  it('lets "no" win in confirmations', () => {
    expect(parseYesNo('haan sahi')).toBe('yes');
    expect(parseYesNo('nahi, sahi nahi')).toBe('no');
    expect(parseYesNo('mausam')).toBeNull();
  });
});

describe('"na" as a tag word', () => {
  it('does not turn an affirmative reply into a no', () => {
    expect(matchIntent('haan na').intent).toBe('TAKEN');
    expect(matchIntent('le li na').intent).toBe('TAKEN');
    expect(matchIntent('ले ली ना').intent).toBe('TAKEN');
    expect(matchIntent('haan na, le li').intent).toBe('TAKEN');
    expect(parseYesNo('haan na')).toBe('yes');
    expect(parseYesNo('हाँ ना')).toBe('yes');
  });
  it('still treats real negatives as no', () => {
    expect(matchIntent('na, nahi li').intent).toBe('NOT_TAKEN');
    expect(matchIntent('nahi').intent).toBe('NOT_TAKEN');
    expect(matchIntent('na').intent).toBe('NOT_TAKEN');
    expect(parseYesNo('na')).toBe('no');
    expect(parseYesNo('nahi na')).toBe('no');
  });
});
