import { describe, expect, it } from 'vitest';
import { asksQuestion, stepOf, tipFor, TIPS } from './tips';

describe('tips (the linter suggestion)', () => {
  it('maps a score to the nearest step of the 5-step scale', () => {
    expect([0, 0.12, 0.13, 0.25, 0.5, 0.62, 0.63, 0.87, 0.88, 1].map(stepOf)).toEqual([1, 1, 2, 2, 3, 3, 4, 4, 5, 5]);
  });

  it('a hand-over ("what can you tell me about deep learning") is asked what the student already knows', () => {
    expect(tipFor(0.05, null)?.id).toBe('say_known');
  });

  it('one tip per step below the top, none at the top', () => {
    expect([0, 0.25, 0.5, 0.75, 1].map((p) => tipFor(p, null)?.id ?? null)).toEqual(['say_known', 'add_guess', 'spell_out', 'add_reason', null]);
  });

  it('after a tutor question, a low score means it was not answered: answer it first', () => {
    const q = 'So which way does the gradient point?';
    expect(tipFor(0, q)?.id).toBe('answer_tutor');
    expect(tipFor(0.25, q)?.id).toBe('answer_tutor');
    // Higher steps keep their own tip: the student is already thinking along.
    expect(tipFor(0.5, q)?.id).toBe('spell_out');
    expect(tipFor(0, 'The gradient points uphill.')?.id).toBe('say_known');
  });

  it('a question at the end of the tutor message counts with closing quotes, emphasis or spaces after it', () => {
    expect(asksQuestion('Can you guess *why*?** \n')).toBe(true);
    expect(asksQuestion('He asked “why?”')).toBe(true);
    expect(asksQuestion('Why? Because of the chain rule.')).toBe(false);
    expect(asksQuestion(null)).toBe(false);
  });

  it('every tip fits the one-row score line and is lowercase (ascii design)', () => {
    for (const tip of Object.values(TIPS)) {
      expect(tip.short.length).toBeLessThanOrEqual(52);
      expect(tip.short).toBe(tip.short.toLowerCase());
      expect(tip.why).toBe(tip.why.toLowerCase());
    }
  });
});
