import { describe, expect, it } from 'vitest';
import { CORRECT_SCALE, CORRECT_SYSTEM, GUESS_SYSTEM, MAX_PREVIOUS_CHARS, scaleScore, scorePrompt, statedDistribution, statedScoreCall, THINKING_SCALE, THINKING_SYSTEM } from './score';

describe('score prompts: rating scales', () => {
  it('thinking: 5 steps from none (0) to all (1); a wrong claim still counts as own thinking', () => {
    expect(THINKING_SCALE).toEqual({ '1': 0, '2': 0.25, '3': 0.5, '4': 0.75, '5': 1 });
    for (const step of ['1 = none', '2 = little', '3 = some', '4 = much', '5 = all']) {
      expect(THINKING_SYSTEM).toContain(step);
      expect(GUESS_SYSTEM).toContain(step);
    }
    expect(THINKING_SYSTEM).toContain('a wrong claim or a misconception is still the student');
    expect(THINKING_SYSTEM).toMatch(/single digit from 1 to 5 and nothing else\.$/);
    expect(GUESS_SYSTEM).toContain('An empty guess, "no idea", "idk" or "just tell me" is 1. A vague guess, even one with a question mark, is 3.');
  });

  it('correct: right (1), partly right (0.5), wrong or no answer (0)', () => {
    expect(CORRECT_SCALE).toEqual({ '1': 1, '2': 0.5, '3': 0 });
    expect(CORRECT_SYSTEM).toContain('2 = partly right');
    expect(CORRECT_SYSTEM).toContain('or it is no answer at all ("idk", "no idea", a question back)');
    expect(CORRECT_SYSTEM).toMatch(/single digit from 1 to 3 and nothing else\.$/);
  });

  it('thinking: reads the message after the tutor’s previous one: answers, follow-ups, quoted questions', () => {
    for (const rule of ["the tutor's previous message", "the answer is the student's own thinking, however short", '"idk"', '"just tell me"', 'follow-up that builds on', "rate only the student's answer, never the quoted question"]) {
      expect(THINKING_SYSTEM).toContain(rule);
    }
  });

  it('thinking: the previous message as the only context, then the message to rate', () => {
    expect(scorePrompt({ question: 'thinking', text: 'Write me a summary', previous: null })).toEqual({
      system: THINKING_SYSTEM,
      messages: [{ role: 'user', content: 'Student message:\nWrite me a summary\n\nRating (1 to 5):' }],
      scale: THINKING_SCALE,
    });
    expect(scorePrompt({ question: 'thinking', text: 'the second one', previous: 'Is it the distance or the tilt?' }).messages[0].content).toBe(
      "Tutor's previous message (context only):\nIs it the distance or the tilt?\n\nStudent message:\nthe second one\n\nRating (1 to 5):",
    );
  });

  it('thinking: a long previous message keeps its end, where the tutor’s question is; a long answer keeps its end too', () => {
    const previous = `The moon pulls on the sea. ${'x'.repeat(3000)} So why are there two tides a day?`;
    const text = `"why are there two tides?" ${'y'.repeat(3000)} because the far side bulges too`;
    const { content } = scorePrompt({ question: 'thinking', text, previous }).messages[0];
    expect(content).toContain('The moon pulls on the sea.');
    expect(content).toContain('So why are there two tides a day?');
    expect(content).toContain('because the far side bulges too');
    expect(content.length).toBeLessThan(MAX_PREVIOUS_CHARS + 1700);
  });

  it('guess: the question as context, the guess as the thing rated', () => {
    expect(scorePrompt({ question: 'guess', prompt: 'Write me a summary of backprop', guess: 'chain rule backwards' })).toEqual({
      system: GUESS_SYSTEM,
      messages: [
        { role: 'user', content: "The student's question:\nWrite me a summary of backprop\n\nThe student's guess, before reading the answer:\nchain rule backwards\n\nRating (1 to 5):" },
      ],
      scale: THINKING_SCALE,
    });
  });

  it('correct: the tutor answer, then the statement and the question right before the cue', () => {
    // The tutor's answer often ends with a question to the student: it must not be the last thing the model reads.
    expect(scorePrompt({ question: 'correct', statement: 'idk', reference: 'Memory cells react faster. What is boosted?' })).toEqual({
      system: CORRECT_SYSTEM,
      messages: [
        { role: 'user', content: "Tutor's answer:\nMemory cells react faster. What is boosted?\n\nStudent's statement:\nidk\n\nIs the student's statement right? Rating (1 to 3):" },
      ],
      scale: CORRECT_SCALE,
    });
  });

  it('the score is the probability-weighted sum over the scale; a missing option is no score', () => {
    expect(scaleScore({ '1': 0, '2': 0, '3': 0, '4': 1, '5': 0 }, THINKING_SCALE)).toBe(0.75);
    expect(scaleScore({ '1': 0.1, '2': 0.1, '3': 0.2, '4': 0.4, '5': 0.2 }, THINKING_SCALE)).toBeCloseTo(0.025 + 0.1 + 0.3 + 0.2);
    expect(scaleScore({ '1': 0.2, '2': 0.6, '3': 0.2 }, CORRECT_SCALE)).toBeCloseTo(0.5);
    expect(scaleScore({ '1': 0.5, '2': 0.5 }, CORRECT_SCALE)).toBeNull();
    expect(scaleScore({ '1': 1, '2': 0, '3': 'x' }, CORRECT_SCALE)).toBeNull();
  });
});

describe('score prompts: stated likelihoods (Claude, no token probabilities)', () => {
  it('same prompt, the single-digit line swapped for one likelihood per option', () => {
    const p = scorePrompt({ question: 'thinking', text: 'I think so.', previous: 'What do you think?' });
    const c = statedScoreCall(p);
    expect(c.system.startsWith(THINKING_SYSTEM.replace(/ Answer with a single digit[^.]*\.$/, ''))).toBe(true);
    expect(c.system).not.toContain('Answer with a single digit');
    expect(c.user).toBe(p.messages[0].content);
    expect(c.schema).toMatchObject({ required: ['1', '2', '3', '4', '5'], additionalProperties: false });
    expect(statedScoreCall(scorePrompt({ question: 'correct', statement: 'a', reference: 'a' })).system).toContain('from 1 to 3');
  });

  it('normalised to sum 1; negatives count as 0; a missing option or nothing left is null', () => {
    expect(statedDistribution({ '1': 2, '2': 2, '3': -1 }, CORRECT_SCALE)).toEqual({ '1': 0.5, '2': 0.5, '3': 0 });
    expect(statedDistribution({ '1': 1, '2': 0 }, CORRECT_SCALE)).toBeNull();
    expect(statedDistribution({ '1': 0, '2': 0, '3': 0 }, CORRECT_SCALE)).toBeNull();
    expect(statedDistribution('1', CORRECT_SCALE)).toBeNull();
  });
});
