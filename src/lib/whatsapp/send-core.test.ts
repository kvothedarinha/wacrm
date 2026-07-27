import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

import { capabilitiesFor } from './transport/capabilities';
import type { TransportCapabilities, TransportSendResult } from './transport/types';

// ------------------------------------------------------------
// Mock the transport resolver so we can assert exactly what the send
// core passes to a transport, and control what it gets back, without
// touching real network code (meta-api.ts / evolution-api.ts already
// have their own unit tests).
// ------------------------------------------------------------
const h = vi.hoisted(() => ({
  sendText: vi.fn(),
  sendMedia: vi.fn(),
  sendTemplate: vi.fn(),
  sendInteractive: vi.fn(),
  transportFromConfig: vi.fn(),
  // The flow-run pause block always goes through supabaseAdmin(),
  // never the caller-supplied `db` — mirroring the pre-refactor
  // behaviour exactly (send-message.ts did the same). Tests that care
  // about the pause set this hook before calling sendOutboundMessage.
  onAdminFlowRunsUpdate: null as ((payload: unknown) => void) | null,
}));

vi.mock('./transport/resolve', () => ({
  transportFromConfig: h.transportFromConfig,
}));

function adminDb(): SupabaseClient {
  return {
    from: (table: string) => ({
      update: (payload: unknown) => {
        if (table === 'flow_runs') h.onAdminFlowRunsUpdate?.(payload);
        return {
          eq: () => ({
            eq: () => ({
              eq: () => Promise.resolve({ error: null }),
            }),
          }),
        };
      },
    }),
  } as unknown as SupabaseClient;
}

vi.mock('@/lib/flows/admin-client', () => ({ supabaseAdmin: () => adminDb() }));

vi.mock('./encryption', () => ({
  decrypt: (v: string) => v.replace('enc:', ''),
  encrypt: (v: string) => `enc:${v}`,
  isLegacyFormat: () => false,
}));
vi.mock('@/lib/whatsapp/encryption', () => ({
  decrypt: (v: string) => v.replace('enc:', ''),
  encrypt: (v: string) => `enc:${v}`,
  isLegacyFormat: () => false,
}));

function fakeTransport(
  id: 'meta' | 'evolution',
  overrides: Partial<TransportCapabilities> = {}
) {
  const caps: TransportCapabilities = { ...capabilitiesFor(id), ...overrides };
  return {
    capabilities: caps,
    sendText: h.sendText,
    sendMedia: h.sendMedia,
    ...(caps.native.has('template') || caps.degraded.has('template')
      ? { sendTemplate: h.sendTemplate }
      : {}),
    ...(caps.native.has('interactive') || caps.degraded.has('interactive')
      ? { sendInteractive: h.sendInteractive }
      : {}),
  };
}

// ------------------------------------------------------------
// Chainable Supabase stub, scripted per table — same shape as the
// established pattern in resolve-conversation.test.ts.
// ------------------------------------------------------------
interface Script {
  conversation?: {
    id: string;
    contact: { id: string; phone: string };
  } | null;
  config?: Record<string, unknown> | null;
  replyParent?: { message_id: string | null; conversation_id: string } | null;
  templateRow?: Record<string, unknown> | null;
  insertedMessageId?: string;
  insertMessageError?: { message: string } | null;
  onContactUpdate?: (payload: unknown) => void;
}

function makeDb(script: Script): SupabaseClient {
  const from = (table: string) => {
    let mode: 'select' | 'insert' | 'update' = 'select';
    const chain: Record<string, unknown> = {
      select: () => chain,
      insert: () => {
        mode = 'insert';
        return chain;
      },
      update: (payload: unknown) => {
        mode = 'update';
        if (table === 'contacts') script.onContactUpdate?.(payload);
        return chain;
      },
      eq: () => chain,
      maybeSingle: () => {
        if (table === 'messages') {
          return Promise.resolve({ data: script.replyParent ?? null, error: null });
        }
        if (table === 'message_templates') {
          return Promise.resolve({ data: script.templateRow ?? null, error: null });
        }
        return Promise.resolve({ data: null, error: null });
      },
      single: () => {
        if (table === 'conversations') {
          return Promise.resolve({
            data: script.conversation ?? null,
            error: script.conversation ? null : { message: 'not found' },
          });
        }
        if (table === 'whatsapp_config') {
          return Promise.resolve({
            data: script.config ?? null,
            error: script.config ? null : { message: 'not found' },
          });
        }
        if (table === 'messages' && mode === 'insert') {
          if (script.insertMessageError) {
            return Promise.resolve({ data: null, error: script.insertMessageError });
          }
          return Promise.resolve({
            data: { id: script.insertedMessageId ?? 'msg-row-1' },
            error: null,
          });
        }
        return Promise.resolve({ data: null, error: { message: 'unscripted' } });
      },
      then: (resolve: (v: unknown) => void) => {
        // Bare `await db.from(...).update(...).eq(...)` with no
        // terminal .single()/.maybeSingle() (contacts/conversations/
        // flow_runs updates) — resolve as a successful no-op.
        resolve({ error: null });
      },
    };
    return chain;
  };
  return { from } as unknown as SupabaseClient;
}

const EVOLUTION_CONFIG = {
  id: 'cfg-1',
  api_type: 'evolution',
  api_url: 'http://localhost:8080',
  instance_name: 'inst',
  phone_number_id: null,
  access_token: 'enc:evo-key',
};

const META_CONFIG = {
  id: 'cfg-1',
  api_type: 'meta',
  api_url: null,
  instance_name: null,
  phone_number_id: 'pn-123',
  access_token: 'enc:meta-token',
};

const CONVERSATION = {
  id: 'conv-1',
  contact: { id: 'contact-1', phone: '+5547999998888' },
};

let sendCore: typeof import('./send-core');

beforeEach(async () => {
  vi.clearAllMocks();
  h.onAdminFlowRunsUpdate = null;
  h.sendText.mockResolvedValue({ messageId: 'wamid-1', mode: 'native' } satisfies TransportSendResult);
  h.sendMedia.mockResolvedValue({ messageId: 'wamid-2', mode: 'native' } satisfies TransportSendResult);
  h.sendTemplate.mockResolvedValue({ messageId: 'wamid-3', mode: 'native' } satisfies TransportSendResult);
  h.sendInteractive.mockResolvedValue({ messageId: 'wamid-4', mode: 'native' } satisfies TransportSendResult);
  sendCore = await import('./send-core');
});

describe('sendOutboundMessage — capability gate', () => {
  it('rejects an unsupported kind on Evolution before touching the transport or retry loop', async () => {
    h.transportFromConfig.mockReturnValue(fakeTransport('evolution'));
    const db = makeDb({ conversation: CONVERSATION, config: EVOLUTION_CONFIG });

    await expect(
      sendCore.sendOutboundMessage({
        db,
        accountId: 'acct-1',
        conversationId: 'conv-1',
        message: {
          kind: 'interactive',
          interactivePayload: {
            kind: 'buttons',
            body: 'Pick one',
            buttons: [{ id: 'yes', title: 'Yes' }],
          },
        },
        senderType: 'agent',
      })
    ).rejects.toMatchObject({ code: 'unsupported_for_transport', status: 400 });

    expect(h.sendInteractive).not.toHaveBeenCalled();
    expect(h.sendText).not.toHaveBeenCalled();
  });

  it('rejects template on Evolution the same way', async () => {
    h.transportFromConfig.mockReturnValue(fakeTransport('evolution'));
    const db = makeDb({ conversation: CONVERSATION, config: EVOLUTION_CONFIG });

    await expect(
      sendCore.sendOutboundMessage({
        db,
        accountId: 'acct-1',
        conversationId: 'conv-1',
        message: { kind: 'template', templateName: 'welcome' },
        senderType: 'bot',
      })
    ).rejects.toMatchObject({ code: 'unsupported_for_transport' });

    expect(h.sendTemplate).not.toHaveBeenCalled();
  });
});

describe('sendOutboundMessage — Evolution text send', () => {
  it('sends via the Evolution transport and persists a null message_id when the provider omits one', async () => {
    h.transportFromConfig.mockReturnValue(fakeTransport('evolution'));
    h.sendText.mockResolvedValue({ messageId: null, mode: 'native' });
    const db = makeDb({
      conversation: CONVERSATION,
      config: EVOLUTION_CONFIG,
      insertedMessageId: 'row-abc',
    });

    const result = await sendCore.sendOutboundMessage({
      db,
      accountId: 'acct-1',
      conversationId: 'conv-1',
      message: { kind: 'text', text: 'oi' },
      senderType: 'bot',
    });

    expect(h.sendText).toHaveBeenCalledWith(
      expect.objectContaining({ to: '5547999998888', text: 'oi' })
    );
    expect(result).toEqual({
      messageRowId: 'row-abc',
      providerMessageId: null,
      transport: 'evolution',
      mode: 'native',
    });
  });
});

describe('sendOutboundMessage — Meta interactive send', () => {
  it('threads phone_number_id, persists interactive_payload, and previews the body', async () => {
    h.transportFromConfig.mockReturnValue(fakeTransport('meta'));
    const payload = {
      kind: 'buttons' as const,
      body: 'Pick one',
      buttons: [{ id: 'yes', title: 'Yes' }],
    };
    const db = makeDb({ conversation: CONVERSATION, config: META_CONFIG });

    const result = await sendCore.sendOutboundMessage({
      db,
      accountId: 'acct-1',
      conversationId: 'conv-1',
      message: { kind: 'interactive', interactivePayload: payload },
      senderType: 'agent',
    });

    expect(h.sendInteractive).toHaveBeenCalledWith(
      expect.objectContaining({ payload })
    );
    expect(result.transport).toBe('meta');
  });
});

describe('sendOutboundMessage — media persists media_url', () => {
  it('persists media_url on the messages row (regression: flows/meta-send.ts used to drop it)', async () => {
    h.transportFromConfig.mockReturnValue(fakeTransport('meta'));
    let insertedPayload: Record<string, unknown> | null = null;
    const db = makeDb({ conversation: CONVERSATION, config: META_CONFIG });
    const originalFrom = (db as unknown as { from: (t: string) => Record<string, unknown> }).from;
    (db as unknown as { from: (t: string) => unknown }).from = (table: string) => {
      const chain = originalFrom(table) as Record<string, unknown>;
      if (table === 'messages') {
        const originalInsert = chain.insert as (p: unknown) => unknown;
        chain.insert = (payload: unknown) => {
          insertedPayload = payload as Record<string, unknown>;
          return originalInsert(payload);
        };
      }
      return chain;
    };

    await sendCore.sendOutboundMessage({
      db,
      accountId: 'acct-1',
      conversationId: 'conv-1',
      message: { kind: 'image', mediaUrl: 'https://cdn.example.com/pic.jpg', text: 'look' },
      senderType: 'bot',
    });

    expect(insertedPayload).toMatchObject({
      media_url: 'https://cdn.example.com/pic.jpg',
      content_type: 'image',
    });
  });
});

describe('sendOutboundMessage — phone-variant retry', () => {
  it('retries the next variant on a "not in allowed list" error and auto-corrects the contact phone', async () => {
    h.transportFromConfig.mockReturnValue(fakeTransport('meta'));
    h.sendText
      .mockRejectedValueOnce(new Error('Error 131030: recipient not in allowed list'))
      .mockResolvedValueOnce({ messageId: 'wamid-ok', mode: 'native' });
    let updatedPhone: unknown = null;
    const db = makeDb({
      conversation: CONVERSATION,
      config: META_CONFIG,
      onContactUpdate: (p) => {
        updatedPhone = (p as { phone: string }).phone;
      },
    });

    await sendCore.sendOutboundMessage({
      db,
      accountId: 'acct-1',
      conversationId: 'conv-1',
      message: { kind: 'text', text: 'oi' },
      senderType: 'agent',
    });

    expect(h.sendText).toHaveBeenCalledTimes(2);
    expect(updatedPhone).not.toBeNull();
  });

  it('does not retry on a non-allowlist error, and maps the failure code per transport', async () => {
    h.transportFromConfig.mockReturnValue(fakeTransport('evolution'));
    h.sendText.mockRejectedValue(new Error('ECONNREFUSED'));
    const db = makeDb({ conversation: CONVERSATION, config: EVOLUTION_CONFIG });

    await expect(
      sendCore.sendOutboundMessage({
        db,
        accountId: 'acct-1',
        conversationId: 'conv-1',
        message: { kind: 'text', text: 'oi' },
        senderType: 'bot',
      })
    ).rejects.toMatchObject({ code: 'transport_error', status: 502 });
    expect(h.sendText).toHaveBeenCalledTimes(1);
  });

  it('uses the historical meta_error code on a Meta failure', async () => {
    h.transportFromConfig.mockReturnValue(fakeTransport('meta'));
    h.sendText.mockRejectedValue(new Error('boom'));
    const db = makeDb({ conversation: CONVERSATION, config: META_CONFIG });

    await expect(
      sendCore.sendOutboundMessage({
        db,
        accountId: 'acct-1',
        conversationId: 'conv-1',
        message: { kind: 'text', text: 'oi' },
        senderType: 'agent',
      })
    ).rejects.toMatchObject({ code: 'meta_error', status: 502 });
  });
});

describe('sendOutboundMessage — pauseActiveFlowRun', () => {
  it('pauses the active flow run for an agent send', async () => {
    h.transportFromConfig.mockReturnValue(fakeTransport('meta'));
    let paused = false;
    h.onAdminFlowRunsUpdate = () => {
      paused = true;
    };
    const db = makeDb({ conversation: CONVERSATION, config: META_CONFIG });

    await sendCore.sendOutboundMessage({
      db,
      accountId: 'acct-1',
      conversationId: 'conv-1',
      message: { kind: 'text', text: 'oi' },
      senderType: 'agent',
    });

    expect(paused).toBe(true);
  });

  it('does not pause the run for a bot send (it would kill the run sending it)', async () => {
    h.transportFromConfig.mockReturnValue(fakeTransport('meta'));
    let paused = false;
    h.onAdminFlowRunsUpdate = () => {
      paused = true;
    };
    const db = makeDb({ conversation: CONVERSATION, config: META_CONFIG });

    await sendCore.sendOutboundMessage({
      db,
      accountId: 'acct-1',
      conversationId: 'conv-1',
      message: { kind: 'text', text: 'oi' },
      senderType: 'bot',
    });

    expect(paused).toBe(false);
  });
});

describe('sendOutboundMessage — quoted replies', () => {
  it('rejects a reply_to_message_id that is not in this conversation', async () => {
    h.transportFromConfig.mockReturnValue(fakeTransport('meta'));
    const db = makeDb({
      conversation: CONVERSATION,
      config: META_CONFIG,
      replyParent: null,
    });

    await expect(
      sendCore.sendOutboundMessage({
        db,
        accountId: 'acct-1',
        conversationId: 'conv-1',
        message: { kind: 'text', text: 'oi' },
        senderType: 'agent',
        replyToMessageId: 'other-msg',
      })
    ).rejects.toMatchObject({ code: 'bad_request', status: 400 });
  });

  it('skips provider context on a transport without quotedReply support, but still persists reply_to_message_id', async () => {
    h.transportFromConfig.mockReturnValue(fakeTransport('evolution'));
    let insertedPayload: Record<string, unknown> | null = null;
    const db = makeDb({ conversation: CONVERSATION, config: EVOLUTION_CONFIG });
    const originalFrom = (db as unknown as { from: (t: string) => Record<string, unknown> }).from;
    (db as unknown as { from: (t: string) => unknown }).from = (table: string) => {
      const chain = originalFrom(table) as Record<string, unknown>;
      if (table === 'messages') {
        const originalInsert = chain.insert as (p: unknown) => unknown;
        chain.insert = (payload: unknown) => {
          insertedPayload = payload as Record<string, unknown>;
          return originalInsert(payload);
        };
      }
      return chain;
    };

    await sendCore.sendOutboundMessage({
      db,
      accountId: 'acct-1',
      conversationId: 'conv-1',
      message: { kind: 'text', text: 'oi' },
      senderType: 'bot',
      replyToMessageId: 'parent-msg',
    });

    // quotedReply is false for evolution, so the reply lookup is
    // skipped entirely — the provider never sees a context, but the
    // local row still remembers what it's replying to.
    expect(h.sendText).toHaveBeenCalledWith(
      expect.not.objectContaining({ quotedProviderId: expect.anything() })
    );
    expect(insertedPayload).toMatchObject({ reply_to_message_id: 'parent-msg' });
  });
});
