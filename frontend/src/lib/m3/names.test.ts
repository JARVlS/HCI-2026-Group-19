import { describe, expect, it } from 'vitest';
import cases from './fixtures/m3cases.json';
import { cleanTitle, isGeneric, MAX_TITLE, titleFromText, uniqueTitle } from './names';

describe('node names', () => {
  it('generic names are recognised, specific ones are not', () => {
    for (const g of ['Side questions', 'Side question', 'side question 2', 'Other', 'Follow-up', 'Follow-up question', 'Question', 'Answer', '', '  ', 'More', 'Misc.', 'A question']) {
      expect(isGeneric(g), g).toBe(true);
    }
    for (const s of ['Vanishing gradients', 'Adam vs. SGD', 'Chain rule: 2-layer example', 'Dropout', 'Overfitting', 'Learning-rate schedules']) {
      expect(isGeneric(s), s).toBe(false);
    }
  });

  it('every hand-written M3 title passes the rule unchanged', () => {
    const all = Object.values(cases as unknown as Record<string, { prompts: { title: string; text: string }[] }>).flatMap((c) => c.prompts);
    for (const p of all) {
      expect(cleanTitle(p.title, p.text)).toBe(p.title);
      expect(p.title.length).toBeLessThanOrEqual(MAX_TITLE);
    }
  });

  it('a judge title is trimmed, cut to 5 words and MAX_TITLE characters, and put in sentence case', () => {
    expect(cleanTitle('  "Backpropagation."  ', 'x')).toBe('Backpropagation');
    expect(cleanTitle('the effect of batch size on the learning rate in deep networks', 'x').split(' ').length).toBeLessThanOrEqual(5);
    expect(cleanTitle('a'.repeat(80), 'x').length).toBeLessThanOrEqual(MAX_TITLE);
    expect(cleanTitle('vanishing gradients', 'x')).toBe('Vanishing gradients');
    expect(cleanTitle('ReLU and Adam', 'x')).toBe('ReLU and Adam');
  });

  it('a generic or empty judge title is replaced by one from the prompt', () => {
    expect(cleanTitle('Side questions', 'How does dropout reduce overfitting?')).toBe('Dropout reduce overfitting');
    expect(cleanTitle('', 'What is backpropagation?')).toBe('Backpropagation');
    expect(cleanTitle('Follow-up', 'Should I use Adam or plain SGD for the exercise network?')).toBe('Adam plain SGD exercise');
  });

  it('a bare follow-up is named after what the tutor just said', () => {
    expect(titleFromText('why?')).toBeNull();
    expect(cleanTitle('Question', 'why?', { before: 'Dropout switches neurons off at random. Do you see why that helps against overfitting?' })).toBe('Dropout switches neurons off');
    expect(cleanTitle(null, 'yes', { fallback: 'Learning rate' })).toBe('Learning rate');
    expect(cleanTitle(null, 'why?', { fallback: 'Learning rate' })).toBe('Why: learning rate');
  });

  it('titles are made unique within the chat', () => {
    expect(uniqueTitle('Learning rate', ['Learning rate'], 'How do I pick the learning rate for Adam?')).toBe('Learning rate pick');
    expect(uniqueTitle('Dropout', ['Dropout'], 'dropout')).toBe('Dropout (2)');
    expect(uniqueTitle('Dropout', ['Overfitting'], 'dropout')).toBe('Dropout');
  });
});
