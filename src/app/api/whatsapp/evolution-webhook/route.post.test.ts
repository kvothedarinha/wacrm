import { describe, expect, it, vi, beforeEach } from 'vitest';

// ------------------------------------------------------------
// Mock next/server's after() to capture the callback instead of
// scheduling it, so a test can await it directly and assert on what
// ran — same technique the plan calls for ("mocking after to run
// inline").
// ------------------------------------------------------------
const h = vi.hoisted(() => ({
  afterCallback: null as (() => Promise<void>) | null,
  decrypt: vi.fn(),
  resolveConversationByPhone: vi.fn(),
  dispatchInboundSideEffects: vi.fn(),
  dispatchWebhookEvent: vi.fn(),
  configRow: null as Record<string, unknown> | null,
  dedupeExisting: null as { id: string } | null,
  priorCustomerMsgCount: 0,
  insertedMessageId: 'row-1',
  unreadCount: 0,
}));

vi.mock('next/server', () => ({
  after: (cb: () => Promise<void>) => {
    h.afterCallback = cb;
  },
}));

vi.mock('@/lib/whatsapp/encryption', () => ({ decrypt: h.decrypt }));
vi.mock('@/lib/whatsapp/resolve-conversation', () => ({
  resolveConversationByPhone: h.resolveConversationByPhone,
}));
vi.mock('@/lib/whatsapp/inbound-dispatch', () => ({
  dispatchInboundSideEffects: h.dispatchInboundSideEffects,
}));
vi.mock('@/lib/webhooks/deliver', () => ({ dispatchWebhookEvent: h.dispatchWebhookEvent }));

vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      const chain: Record<string, unknown> = {
        select: (_cols?: string, _opts?: { count?: string; head?: boolean }) => chain,
        eq: () => chain,
        insert: () => chain,
        update: () => chain,
        maybeSingle: () => {
          if (table === 'whatsapp_config') {
            return Promise.resolve({ data: h.configRow, error: null });
          }
          if (table === 'messages') {
            return Promise.resolve({ data: h.dedupeExisting, error: null });
          }
          if (table === 'conversations') {
            return Promise.resolve({ data: { unread_count: h.unreadCount }, error: null });
          }
          return Promise.resolve({ data: null, error: null });
        },
        single: () => {
          if (table === 'messages') {
            return Promise.resolve({ data: { id: h.insertedMessageId }, error: null });
          }
          return Promise.resolve({ data: null, error: null });
        },
        // The first-inbound count query resolves directly off the
        // last .eq() with no .maybeSingle()/.single() — make the
        // chain itself thenable for that shape.
        then: (resolve: (v: unknown) => void) => {
          resolve({ count: h.priorCustomerMsgCount, error: null });
        },
      };
      return chain;
    },
  }),
}));

import { POST } from './route';

const VALID_CONFIG = {
  id: 'cfg-1',
  account_id: 'acct-1',
  user_id: 'user-1',
  access_token: 'enc:secret',
  api_type: 'evolution',
  instance_name: 'inst',
};

function upsertBody(overrides: Record<string, unknown> = {}) {
  return {
    event: 'messages.upsert',
    instance: 'inst',
    apikey: 'secret',
    data: {
      key: { remoteJid: '5547999998888@s.whatsapp.net', fromMe: false, id: 'EVO1' },
      pushName: 'Teste',
      messageTimestamp: 1770000000,
      message: { conversation: 'oi' },
    },
    ...overrides,
  };
}

function req(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request('http://localhost/api/whatsapp/evolution-webhook', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  h.afterCallback = null;
  h.decrypt.mockReset().mockImplementation((v: string) => v.replace('enc:', ''));
  h.resolveConversationByPhone.mockReset().mockResolvedValue({
    conversationId: 'conv-1',
    contactId: 'contact-1',
    contactCreated: false,
    conversationCreated: false,
  });
  h.dispatchInboundSideEffects.mockReset().mockResolvedValue({
    flowConsumed: false,
    automationTriggersFired: [],
    aiReplyAttempted: false,
  });
  h.dispatchWebhookEvent.mockReset().mockResolvedValue(undefined);
  h.configRow = VALID_CONFIG;
  h.dedupeExisting = null;
  h.priorCustomerMsgCount = 0;
  h.insertedMessageId = 'row-1';
  h.unreadCount = 0;
});

describe('POST /api/whatsapp/evolution-webhook — auth', () => {
  it('rejects a wrong apikey with 401 before scheduling any processing', async () => {
    const res = await POST(req(upsertBody({ apikey: 'wrong' })));
    expect(res.status).toBe(401);
    expect(h.afterCallback).toBeNull();
    expect(h.dispatchInboundSideEffects).not.toHaveBeenCalled();
  });

  it('rejects an unknown instance with 404', async () => {
    h.configRow = null;
    const res = await POST(req(upsertBody()));
    expect(res.status).toBe(404);
    expect(h.afterCallback).toBeNull();
  });

  it('ignores non-upsert events with a 200 ack and no scheduled processing', async () => {
    const res = await POST(req({ event: 'connection.update', instance: 'inst' }));
    expect(res.status).toBe(200);
    expect(h.afterCallback).toBeNull();
  });
});

describe('POST /api/whatsapp/evolution-webhook — event filtering', () => {
  it('accepts, then skips fromMe echoes during processing', async () => {
    const res = await POST(req(upsertBody({ data: { ...upsertBody().data, key: { ...upsertBody().data.key, fromMe: true } } })));
    expect(res.status).toBe(200);
    await h.afterCallback?.();
    expect(h.resolveConversationByPhone).not.toHaveBeenCalled();
  });

  it('skips group JIDs', async () => {
    const body = upsertBody();
    (body.data as { key: { remoteJid: string } }).key.remoteJid = '123@g.us';
    await POST(req(body));
    await h.afterCallback?.();
    expect(h.resolveConversationByPhone).not.toHaveBeenCalled();
  });

  it('skips a redelivered message (dedupe by key.id)', async () => {
    h.dedupeExisting = { id: 'already-there' };
    await POST(req(upsertBody()));
    await h.afterCallback?.();
    expect(h.dispatchInboundSideEffects).not.toHaveBeenCalled();
  });
});

describe('POST /api/whatsapp/evolution-webhook — happy path', () => {
  it('resolves the conversation, persists the message, and calls dispatchInboundSideEffects with the right flags', async () => {
    h.priorCustomerMsgCount = 0;
    const res = await POST(req(upsertBody()));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toEqual({ ok: true, accepted: 1 });

    await h.afterCallback?.();

    expect(h.dispatchInboundSideEffects).toHaveBeenCalledTimes(1);
    expect(h.dispatchInboundSideEffects).toHaveBeenCalledWith(
      expect.objectContaining({
        accountId: 'acct-1',
        configOwnerUserId: 'user-1',
        contactId: 'contact-1',
        conversationId: 'conv-1',
        contactWasCreated: false,
        isFirstInboundMessage: true,
        message: expect.objectContaining({
          rowId: 'row-1',
          providerMessageId: 'EVO1',
          interactiveReplyId: null,
        }),
      })
    );
  });

  it('emits conversation.created only when resolveConversationByPhone reports a fresh thread', async () => {
    h.resolveConversationByPhone.mockResolvedValue({
      conversationId: 'conv-1',
      contactId: 'contact-1',
      contactCreated: true,
      conversationCreated: true,
    });
    await POST(req(upsertBody()));
    await h.afterCallback?.();
    expect(h.dispatchWebhookEvent).toHaveBeenCalledWith(
      expect.anything(),
      'acct-1',
      'conversation.created',
      expect.objectContaining({ conversation_id: 'conv-1', contact_id: 'contact-1' })
    );
  });

  it('does not emit conversation.created for an existing thread', async () => {
    await POST(req(upsertBody()));
    await h.afterCallback?.();
    expect(h.dispatchWebhookEvent).not.toHaveBeenCalled();
  });
});
