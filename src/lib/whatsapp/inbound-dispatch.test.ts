import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

// Shared call-order log — each mock pushes its name so tests can
// assert ordering, not just "was called".
const h = vi.hoisted(() => ({
  order: [] as string[],
  dispatchInboundToFlows: vi.fn(),
  runAutomationsForTrigger: vi.fn(),
  dispatchInboundToAiReply: vi.fn(),
  dispatchWebhookEvent: vi.fn(),
}));

vi.mock('@/lib/flows/engine', () => ({
  dispatchInboundToFlows: (...args: unknown[]) => {
    h.order.push('flows');
    return h.dispatchInboundToFlows(...args);
  },
}));
vi.mock('@/lib/automations/engine', () => ({
  runAutomationsForTrigger: (input: { triggerType: string }) => {
    h.order.push(`automation:${input.triggerType}`);
    return h.runAutomationsForTrigger(input);
  },
}));
vi.mock('@/lib/ai/auto-reply', () => ({
  dispatchInboundToAiReply: (...args: unknown[]) => {
    h.order.push('ai');
    return h.dispatchInboundToAiReply(...args);
  },
}));
vi.mock('@/lib/webhooks/deliver', () => ({
  dispatchWebhookEvent: (...args: unknown[]) => {
    h.order.push('message.received');
    return h.dispatchWebhookEvent(...args);
  },
}));

import { dispatchInboundSideEffects } from './inbound-dispatch';

function fakeDb(): SupabaseClient {
  // broadcast_recipients lookup — no unreplied broadcast in these tests.
  return {
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            in: () => ({
              order: () => ({
                limit: () => Promise.resolve({ data: [], error: null }),
              }),
            }),
          }),
        }),
      }),
    }),
  } as unknown as SupabaseClient;
}

const BASE_INPUT = {
  db: fakeDb(),
  accountId: 'acct-1',
  configOwnerUserId: 'user-1',
  contactId: 'contact-1',
  conversationId: 'conv-1',
  contactWasCreated: false,
  isFirstInboundMessage: false,
  message: {
    rowId: 'row-1',
    providerMessageId: 'wamid-1',
    contentType: 'text',
    contentText: 'oi',
    interactiveReplyId: null,
  },
};

beforeEach(() => {
  h.order = [];
  h.dispatchInboundToFlows.mockReset().mockResolvedValue({ consumed: false });
  h.runAutomationsForTrigger.mockReset().mockResolvedValue(undefined);
  h.dispatchInboundToAiReply.mockReset().mockResolvedValue(undefined);
  h.dispatchWebhookEvent.mockReset().mockResolvedValue(undefined);
});

describe('dispatchInboundSideEffects — ordering', () => {
  it('resolves flows before automations, before AI, before message.received', async () => {
    h.dispatchInboundToFlows.mockResolvedValue({ consumed: false });
    await dispatchInboundSideEffects(BASE_INPUT);

    expect(h.order[0]).toBe('flows');
    expect(h.order.at(-1)).toBe('message.received');
    expect(h.order.indexOf('ai')).toBeGreaterThan(h.order.indexOf('flows'));
    expect(h.order.indexOf('message.received')).toBeGreaterThan(h.order.indexOf('ai'));
  });
});

describe('dispatchInboundSideEffects — consumed suppression', () => {
  it('suppresses content-level triggers when a flow consumes the message, but not relationship triggers', async () => {
    h.dispatchInboundToFlows.mockResolvedValue({ consumed: true });
    const result = await dispatchInboundSideEffects({
      ...BASE_INPUT,
      contactWasCreated: true,
      isFirstInboundMessage: true,
    });

    expect(result.flowConsumed).toBe(true);
    expect(result.automationTriggersFired).toEqual([
      'first_inbound_message',
      'new_contact_created',
    ]);
    // AI never runs when a flow consumed the message.
    expect(h.dispatchInboundToAiReply).not.toHaveBeenCalled();
  });

  it('fires every applicable trigger, in order, when nothing consumes the message', async () => {
    h.dispatchInboundToFlows.mockResolvedValue({ consumed: false });
    const result = await dispatchInboundSideEffects({
      ...BASE_INPUT,
      contactWasCreated: true,
      isFirstInboundMessage: true,
      message: { ...BASE_INPUT.message, interactiveReplyId: 'btn-yes' },
    });

    expect(result.automationTriggersFired).toEqual([
      'first_inbound_message',
      'new_contact_created',
      'new_message_received',
      'keyword_match',
      'interactive_reply',
    ]);
  });

  it('does not fire interactive_reply when nothing was tapped', async () => {
    const result = await dispatchInboundSideEffects(BASE_INPUT);
    expect(result.automationTriggersFired).not.toContain('interactive_reply');
  });
});

describe('dispatchInboundSideEffects — AI gate', () => {
  it('does not run AI when the flow consumed the message', async () => {
    h.dispatchInboundToFlows.mockResolvedValue({ consumed: true });
    const result = await dispatchInboundSideEffects(BASE_INPUT);
    expect(result.aiReplyAttempted).toBe(false);
    expect(h.dispatchInboundToAiReply).not.toHaveBeenCalled();
  });

  it('does not run AI on an interactive reply', async () => {
    const result = await dispatchInboundSideEffects({
      ...BASE_INPUT,
      message: { ...BASE_INPUT.message, interactiveReplyId: 'btn-yes' },
    });
    expect(result.aiReplyAttempted).toBe(false);
  });

  it('does not run AI on whitespace-only text', async () => {
    const result = await dispatchInboundSideEffects({
      ...BASE_INPUT,
      message: { ...BASE_INPUT.message, contentText: '   ' },
    });
    expect(result.aiReplyAttempted).toBe(false);
  });

  it('runs AI for plain, non-empty, non-consumed, non-interactive text', async () => {
    const result = await dispatchInboundSideEffects(BASE_INPUT);
    expect(result.aiReplyAttempted).toBe(true);
    expect(h.dispatchInboundToAiReply).toHaveBeenCalledTimes(1);
  });
});

describe('dispatchInboundSideEffects — provider id handling', () => {
  it('synthesizes a row-based idempotency key and passes a null provider id to message.received when the transport omitted one', async () => {
    await dispatchInboundSideEffects({
      ...BASE_INPUT,
      message: { ...BASE_INPUT.message, providerMessageId: null, rowId: 'row-xyz' },
    });

    expect(h.dispatchInboundToFlows).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.objectContaining({ meta_message_id: 'row:row-xyz' }),
      })
    );
    expect(h.dispatchWebhookEvent).toHaveBeenCalledWith(
      expect.anything(),
      'acct-1',
      'message.received',
      expect.objectContaining({ whatsapp_message_id: null })
    );
  });
});

describe('dispatchInboundSideEffects — resilience', () => {
  it('a throwing broadcast-reply lookup does not prevent flows/automations/AI', async () => {
    const throwingDb = {
      from: () => ({
        select: () => {
          throw new Error('db exploded');
        },
      }),
    } as unknown as SupabaseClient;

    const result = await dispatchInboundSideEffects({ ...BASE_INPUT, db: throwingDb });

    expect(h.dispatchInboundToFlows).toHaveBeenCalledTimes(1);
    expect(result.aiReplyAttempted).toBe(true);
  });
});
