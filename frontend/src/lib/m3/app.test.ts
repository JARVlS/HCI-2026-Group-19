import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryStorage } from '../../test/storage';
import { biologyProvider, fakeServer, serverMessages, testSession } from '../../test/server';
import { createApp } from '../app';
import { remoteBackend } from '../live';

/**
 * The M3 trees in live mode, end to end without React (ADR-18): placed prompts are saved with
 * their node, a reload shows the same tree, and a prompt left waiting by an earlier visit is
 * placed when its chat opens.
 */

let ids = 0;
const app = (storage = memoryStorage()) => {
  const a = createApp({ params: new URLSearchParams('?provider=arbor'), storage, backend: remoteBackend(testSession()), provider: biologyProvider(), page: null, newId: () => `m3-${++ids}` });
  return Object.assign(a, { state: () => a.store.getState() });
};
const settle = () => vi.advanceTimersByTimeAsync(2000);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-03T09:00:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('M3 trees in live mode', () => {
  it('a placed prompt is saved with its node and comes back after a reload', async () => {
    const server = fakeServer();
    const a = app();
    a.start();
    await settle();
    a.send('What is backpropagation and why do we need it to train a neural network?');
    await settle();
    const conv = a.state().session.activeConversationId;
    const [saved] = serverMessages(server, conv).filter((m) => m.role === 'user');
    expect(saved.tree).toMatchObject({ status: 'placed', slot: 'S1', title: 'Backpropagation', template: 'implementation' });

    const b = app();
    b.start();
    await settle();
    const [loaded] = b.state().domain.messagesByConv[conv].filter((m) => m.role === 'user');
    expect(loaded.tree).toEqual(saved.tree);
  });

  it('a prompt left "placing" by an earlier visit is placed when its chat opens', async () => {
    const server = fakeServer();
    server.db.conversations.set('c1', { id: 'c1', title: 'Old visit', subjectId: null, studyMode: false, createdAt: '2026-12-03T08:00:00.000Z', updatedAt: '2026-12-03T08:00:00.000Z' });
    server.db.messages.set('u1', {
      id: 'u1',
      conversationId: 'c1',
      role: 'user',
      text: 'How does the chain rule apply in backprop?',
      conceptIds: [],
      createdAt: '2026-12-03T08:00:00.000Z',
      tree: { status: 'placing', template: 'implementation' },
    });
    const a = app();
    a.start();
    await settle();
    expect(a.state().session.activeConversationId).toBe('c1');
    const [u1] = a.state().domain.messagesByConv.c1;
    expect(u1.tree).toMatchObject({ status: 'placed', slot: 'S1', title: 'Chain rule in backprop' });
    expect(serverMessages(server, 'c1')[0].tree).toMatchObject({ status: 'placed', slot: 'S1' });
  });
});
