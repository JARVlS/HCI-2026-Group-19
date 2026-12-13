/**
 * The debrief's rating items (Leon, 13 Dec 2026): a 1–5 scale each, low on the left, high on the
 * right, and an optional comment. Item 4 compares the prototypes: A on the left, B on the right.
 */

export interface Item {
  /** 1-based, as in the questionnaire. */
  n: number;
  text: string;
  low: string;
  high: string;
  /** The label under 3, where it means something ("equal"). */
  mid?: string;
}

const AGREE = { low: 'strongly disagree', high: 'strongly agree' };

export const ITEMS: readonly Item[] = [
  { n: 1, text: 'this is how i felt while studying', low: 'very bad', high: 'very good' },
  { n: 2, text: 'arbor made me change my behaviour compared to studying with another chatbot', ...AGREE },
  { n: 3, text: 'i felt like the assessment of my level of thinking was correct', ...AGREE },
  { n: 4, text: 'which prototype was more intuitive?', low: 'prototype a', high: 'prototype b', mid: 'equal' },
  { n: 5, text: 'i felt judged or stressed by prototype a', ...AGREE },
];

export interface ItemAnswer {
  value: number | null;
  comment: string;
}

export const emptyAnswers = (): ItemAnswer[] => ITEMS.map(() => ({ value: null, comment: '' }));

/** Every item has a value (comments are optional). */
export const answersComplete = (answers: readonly ItemAnswer[]) =>
  answers.length === ITEMS.length && answers.every((a) => a.value !== null && a.value >= 1 && a.value <= 5);
