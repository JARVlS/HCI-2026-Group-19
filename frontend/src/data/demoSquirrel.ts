/**
 * DEMO DATA, not a model. The scripted demo (`?demo=1`) has no model, so the squirrel's ideas and
 * quiz questions are written down here, like the demo's replies. Questions about the demo's own
 * concepts are the scenario's (`scenario.ts`); anything else gets a fixed, generic one. The UI
 * says so wherever it shows them.
 */
import type { Idea, QuizCard, Suggestions } from '../ai/schemas/squirrel';
import { matchConcepts } from '../ai/scripted/engine';
import { DEMO_MODEL } from './demoRatings';
import { CONCEPTS, CONCEPT_BY_ID, type ConceptDef } from './scenario';

/** Per demo concept: a direction to explore. */
const EXPLORE: Record<string, [label: string, prompt: string]> = {
  neuron: ['neurons vs. real ones', 'How is an artificial neuron different from a real one in the brain?'],
  layers: ['what each layer sees', 'What does each layer of an image network pick up, from the first to the last?'],
  weights: ['where weights start', 'What values do the weights have before training starts, and does it matter?'],
  activation: ['why relu won', 'Why did ReLU replace sigmoid as the usual activation function?'],
  loss: ['choosing a loss', 'How would the choice of loss function change what a network learns?'],
  gradient: ['getting stuck', 'Can gradient descent get stuck in a bad spot, and what helps then?'],
  backprop: ['gradients that vanish', 'What are vanishing gradients, and where do they come from in backpropagation?'],
  lr: ['schedules', 'How does a learning-rate schedule work, and when would I use one?'],
  overfitting: ['spotting it early', 'How can I notice overfitting early while a model is still training?'],
  regularization: ['dropout at test time', 'What happens to dropout when the trained network is used on new data?'],
};

const QUESTION_LABEL: Record<string, string> = {
  neuron: 'what does a neuron do?',
  layers: 'why hidden layers?',
  weights: 'what changes in training?',
  activation: 'no activations: then what?',
  loss: 'what does the loss tell?',
  gradient: 'why against the gradient?',
  backprop: 'backprop vs. descent?',
  lr: 'learning rate too high?',
  overfitting: 'how to spot overfitting?',
  regularization: 'name one regularizer',
};

const ideasFor = (c: ConceptDef): Idea[] => [
  { kind: 'question', label: QUESTION_LABEL[c.id], prompt: c.quiz.q },
  { kind: 'explore', label: EXPLORE[c.id][0], prompt: EXPLORE[c.id][1] },
];

const GENERIC: Idea[] = [
  { kind: 'question', label: 'say it in your words', prompt: 'What was the main idea of the last answer, in your own words?' },
  { kind: 'explore', label: 'a real-world example', prompt: 'Can you give me a real-world example of what we just talked about?' },
];

/** About the concept the last exchange was about (the student's words first), plus one on another one before it. */
export function demoSuggestions(recent: { role: 'user' | 'assistant'; text: string }[]): Suggestions {
  const found: ConceptDef[] = [];
  for (const m of [...recent].reverse()) {
    // A reply names many concepts; its first matches are the ones it is about.
    for (const c of matchConcepts(m.text).slice(0, 1)) if (!found.some((f) => f.id === c.id)) found.push(c);
  }
  const [first, second] = found;
  const items = first ? [...ideasFor(first), ...(second ? ideasFor(second).slice(0, 1) : [])] : GENERIC;
  return { items, model: DEMO_MODEL };
}

/** `leafId`: the leaf quizzed, null for a topic typed after `/quiz`. */
export function demoQuizCard(leafId: string | null, label: string, topic: string | null): QuizCard {
  const l = label.toLowerCase();
  // A leaf must be the scenario's own (by id or name): "confirmation bias" is not "weights & biases".
  const concept = leafId ? (CONCEPT_BY_ID[leafId] ?? CONCEPTS.find((c) => c.label.toLowerCase() === l)) : matchConcepts(label)[0];
  if (concept) return { question: concept.quiz.q, answer: concept.quiz.answer, model: DEMO_MODEL };
  return {
    question: `In one sentence: what is “${l}”${topic ? `, in ${topic.toLowerCase()}` : ''}?`,
    answer: 'The demo has no model, so there is no answer written down for this one. Compare with what you remember, or look it up in the chat.',
    model: DEMO_MODEL,
  };
}
