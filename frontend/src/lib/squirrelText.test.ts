import { describe, expect, it } from 'vitest';
import { scorePrompt, THINKING_SYSTEM } from '../ai/prompts/score';
import { inputFor, mergeDraft, originOf } from './squirrelText';

const question = { kind: 'question' as const, prompt: 'Why does a neuron need a bias?' };
const explore = { kind: 'explore' as const, prompt: 'How does dropout behave when the network is used on new data?' };
const offered = [question, explore];

describe('what a click puts into the prompt', () => {
  it('a question is quoted and leaves room for the answer; a direction is the message itself', () => {
    expect(inputFor(question)).toBe('Squirrel asked: “Why does a neuron need a bias?”\nMy answer: ');
    expect(inputFor(explore)).toBe(explore.prompt);
  });

  it('the judge is told to rate only the answer after a quoted question, and gets both', () => {
    expect(THINKING_SYSTEM).toContain("If the message quotes a question and then answers it, rate only the student's answer");
    const sent = `${inputFor(question)}so it can fire with all inputs zero`.trim();
    expect(scorePrompt({ question: 'thinking', text: sent, previous: null }).messages[0].content).toContain('“Why does a neuron need a bias?”\nMy answer: so it can fire');
  });

  it('never destroys a draft', () => {
    expect(mergeDraft('', 'idea', null)).toBe('idea');
    expect(mergeDraft('  \n', 'idea', null)).toBe('idea');
    expect(mergeDraft('I wonder about biases \n', 'idea', null)).toBe('I wonder about biases\n\nidea');
    // The last idea, untouched, is replaced; once edited it is the student's and stays.
    expect(mergeDraft(inputFor(question), 'another', inputFor(question))).toBe('another');
    expect(mergeDraft(`${inputFor(question)}because`, 'another', inputFor(question))).toBe(`${inputFor(question)}because\n\nanother`);
    expect(mergeDraft('mine\n\nidea', 'idea', null)).toBe('mine\n\nidea');
  });
});

describe('is a sent message the squirrel’s own words?', () => {
  const of = (text: string) => originOf(text, offered);

  it('a question sent with no answer is unchanged, however it is framed', () => {
    expect(of(inputFor(question))).toBe('unchanged');
    expect(of('Squirrel asked: “Why does a neuron need a bias?” My answer:')).toBe('unchanged');
    expect(of('why does a neuron need a bias')).toBe('unchanged');
    expect(of('Squirrel asked: “Why does a neuron need a bias?”\nMy answer: ?')).toBe('unchanged');
  });

  it('any answer, however short, makes it edited', () => {
    expect(of(`${inputFor(question)}no idea`)).toBe('edited');
    expect(of(`${inputFor(question)}to shift the threshold`)).toBe('edited');
    expect(of(`${inputFor(question)}42`)).toBe('edited');
  });

  it('a direction with only trivial changes is unchanged; with more it is edited', () => {
    expect(of(explore.prompt)).toBe('unchanged');
    expect(of(`  ${explore.prompt.toUpperCase().replace('?', '')} `)).toBe('unchanged');
    expect(of(`${explore.prompt} Please!`)).toBe('unchanged');
    expect(of('How does dropuot behave when the network is used on new data?')).toBe('unchanged');
    expect(of(`${explore.prompt} I guess it is switched off then.`)).toBe('edited');
    expect(of(`I think about it like this.\n\n${explore.prompt}`)).toBe('edited');
  });

  it('a message of the student’s own is neither', () => {
    expect(of('I think the bias shifts the threshold of the neuron')).toBeNull();
    expect(of('What is dropout?')).toBeNull();
    expect(of('')).toBeNull();
    expect(originOf(explore.prompt, [])).toBeNull();
  });

  it('a very short prompt is only unchanged when it is the same, and its common words alone mark nothing', () => {
    const short = [{ kind: 'explore' as const, prompt: 'What about GELU?' }];
    expect(originOf('What about GELU', short)).toBe('unchanged');
    expect(originOf('What about GELU, and why is it smoother?', short)).toBe('edited');
    expect(originOf('What about the weights?', short)).toBeNull();
    expect(originOf('What is a good way to learn about weights?', [{ kind: 'question', prompt: 'What is a weight?' }])).toBeNull();
  });
});
