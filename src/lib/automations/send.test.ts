import { describe, expect, it, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({ sendOutboundMessage: vi.fn() }));
vi.mock('@/lib/whatsapp/send-core', () => ({ sendOutboundMessage: h.sendOutboundMessage }));

import { engineSendText, engineSendTemplate, engineSendInteractive } from './send';

beforeEach(() => {
  h.sendOutboundMessage.mockReset();
  h.sendOutboundMessage.mockResolvedValue({
    messageRowId: 'row-1',
    providerMessageId: 'wamid-1',
    transport: 'meta',
    mode: 'native',
  });
});

const COMMON = {
  accountId: 'acct-1',
  userId: 'user-1',
  conversationId: 'conv-1',
  contactId: 'contact-1',
};

describe('automations/send.ts adapters', () => {
  it('engineSendText sends as bot and never pauses the run', async () => {
    const result = await engineSendText({ ...COMMON, text: 'oi' });

    expect(h.sendOutboundMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: 'conv-1',
        senderType: 'bot',
        pauseActiveFlowRun: false,
        message: expect.objectContaining({ kind: 'text', text: 'oi' }),
      })
    );
    expect(result).toEqual({ whatsapp_message_id: 'wamid-1' });
  });

  it('engineSendTemplate maps templateName/language/params onto the core message shape', async () => {
    await engineSendTemplate({
      ...COMMON,
      templateName: 'welcome',
      language: 'pt_BR',
      params: ['Pablo'],
    });

    expect(h.sendOutboundMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        senderType: 'bot',
        message: expect.objectContaining({
          kind: 'template',
          templateName: 'welcome',
          templateLanguage: 'pt_BR',
          templateParams: ['Pablo'],
        }),
      })
    );
  });

  it('engineSendInteractive calls the core directly (no more cross-module delegation into flows/send.ts)', async () => {
    const payload = {
      kind: 'buttons' as const,
      body: 'Pick one',
      buttons: [{ id: 'yes', title: 'Yes' }],
    };
    await engineSendInteractive({ ...COMMON, payload });

    expect(h.sendOutboundMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        senderType: 'bot',
        message: { kind: 'interactive', interactivePayload: payload },
      })
    );
  });
});
