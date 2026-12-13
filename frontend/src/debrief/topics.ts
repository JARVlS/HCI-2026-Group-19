/**
 * The debrief's two topics (IMPLEMENTATION_PLAN.md M15), asked in this order. Each has the child's
 * first question (the same for everyone), example questions that show the model the kind of thing a
 * five-year-old asks (Leon's list, 13 Dec 2026), and the facts the grader checks the answers against.
 */

export type TopicId = 'tree' | 'birds';

export interface Topic {
  id: TopicId;
  /** What the participant studied, in a few words (prompts and the log). */
  title: string;
  /** The child's first question: question 1 of at most MAX_QUESTIONS. */
  opening: string;
  examples: string[];
  facts: string[];
}

/** Questions per topic, the opening one included. */
export const MAX_QUESTIONS = 5;

export const TOPICS: readonly Topic[] = [
  {
    id: 'tree',
    title: 'where the mass of a tree comes from',
    opening: 'hi! my teacher says trees get super super big. so how does a tree grow? does it eat the ground?',
    examples: [
      'so how does the tree now grow? does it eat the ground?',
      'why doesn’t it die at night?',
      'what is sugar made of?',
      'how can a tree make oxygen if it needs oxygen to make sugar?',
      'how can seeds grow without light?',
      'why do some trees have big seeds and others have small ones?',
    ],
    facts: [
      'Almost all of a tree’s dry mass comes from carbon dioxide taken from the air through the leaves (stomata); the rest of the mass is mostly water.',
      'Photosynthesis: with light energy, chlorophyll in the leaves turns carbon dioxide and water into glucose (sugar) and releases oxygen.',
      'The released oxygen comes from splitting water, not from the carbon dioxide.',
      'Glucose is made of carbon, hydrogen and oxygen (C6H12O6); the tree builds cellulose and wood (lignin) from it.',
      'Minerals and nutrients from the soil (nitrogen, phosphorus, potassium …) are needed but are only a tiny share of the mass; the tree does not "eat" soil (van Helmont’s willow experiment).',
      'At night there is no photosynthesis; the tree lives on stored sugar and starch through cellular respiration, which uses oxygen and releases carbon dioxide, as it does by day too.',
      'Over a day a growing plant makes more oxygen than it uses.',
      'A seed germinates on the energy stored in it (endosperm or cotyledons) until its first leaves can do photosynthesis.',
      'Seed size is a trade-off: many small seeds spread widely (wind), few big seeds give a seedling more stored energy to start in shade.',
    ],
  },
  {
    id: 'birds',
    title: 'how migratory birds find their way to their winter home',
    opening: 'and birds! when it gets cold some birds fly sooo far away to their winter home. so how do they know which way to go?',
    examples: [
      'so how do they know which way to go?',
      'what is a magnetic field?',
      'where does the magnet come from?',
      'do they have little magnets?',
      'does the sun help them too?',
      'how do they fly through the night?',
    ],
    facts: [
      'Migratory birds use several compasses: the Earth’s magnetic field, the sun and the stars, plus landmarks (coasts, rivers, mountains) and possibly smell.',
      'The Earth’s magnetic field comes from moving molten iron in the Earth’s outer core (the geodynamo); it runs between the magnetic poles and its inclination changes with latitude.',
      'Birds sense the field’s inclination, not north vs. south polarity (an inclination compass).',
      'A leading explanation: light-dependent proteins (cryptochromes) in the eyes form radical pairs that react to the field; iron-mineral (magnetite) receptors in the beak region are a debated second sense.',
      'The sun compass needs the internal clock to correct for the sun’s movement; polarised light at sunset helps calibrate.',
      'Night migrants use a star compass learned from the rotation of the night sky around the celestial pole.',
      'Young birds inherit a direction and distance program (first migrations are often done alone); experience and learning refine a true map later.',
      'Many songbirds fly at night: cooler air, calmer winds, fewer predators, and they can feed by day; they fuel the flight with fat stored before migration.',
    ],
  },
];
