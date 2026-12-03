import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Results } from './Dtw';
import type { Chat, People } from './selfThinking';

const chat = (label: string, values: number[], prototype: Chat['prototype']): Chat => ({
  key: label,
  label,
  userId: label,
  conversationId: 'c',
  prototype,
  mixed: false,
  sent: values.length,
  values,
  gaps: 0,
  squirrel: 0,
});
const render = (chats: Chat[], people: People = new Map()) => renderToStaticMarkup(createElement(Results, { chats, unplaced: 0, people }));

describe('the self-thinking panel', () => {
  it('shows participant ids as text, never as markup', () => {
    const html = render([chat('A1', [10, 20, 30], 'live')], new Map([['A1', { participantId: '<img src=x onerror=alert(1)>', username: null }]]));
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).not.toContain('<img');
  });

  it('renders with no chats, none long enough, one prototype only and single messages', () => {
    expect(render([])).toContain('no sent messages in the log yet');
    expect(render([chat('A1', [10], 'live')])).toContain('lower the minimum');
    const one = render([chat('B1', [10, 20, 30], 'nolive')]);
    expect(one).toContain('n = 0 chats');
    expect(one).toContain('n = 1 chat ');
    expect(one).not.toContain('NaN');
    expect(render([chat('U1', [1, 2, 3], 'unknown')])).toContain('no chat of a known prototype');
  });
});
