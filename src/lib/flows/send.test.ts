import { describe, expect, it, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({ sendOutboundMessage: vi.fn() }));
vi.mock('@/lib/whatsapp/send-core', () => ({ sendOutboundMessage: h.sendOutboundMessage }));

import {
  engineSendText,
  engineSendMedia,
  engineSendInteractiveButtons,
  engineSendInteractiveList,
} from './send';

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

describe('flows/send.ts adapters', () => {
  it('engineSendText sends as bot, never pauses the run, and maps the result', async () => {
    const result = await engineSendText({ ...COMMON, text: 'oi', aiGenerated: true });

    expect(h.sendOutboundMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        accountId: 'acct-1',
        conversationId: 'conv-1',
        senderType: 'bot',
        pauseActiveFlowRun: false,
        aiGenerated: true,
        message: expect.objectContaining({ kind: 'text', text: 'oi' }),
      })
    );
    expect(result).toEqual({ whatsapp_message_id: 'wamid-1', message_row_id: 'row-1' });
  });

  it('engineSendText defaults aiGenerated to false', async () => {
    await engineSendText({ ...COMMON, text: 'oi' });
    expect(h.sendOutboundMessage).toHaveBeenCalledWith(
      expect.objectContaining({ aiGenerated: false })
    );
  });

  it('engineSendMedia maps kind/link/caption/filename onto the core message shape', async () => {
    await engineSendMedia({
      ...COMMON,
      kind: 'document',
      link: 'https://cdn.example.com/f.pdf',
      caption: 'invoice',
      filename: 'invoice.pdf',
    });

    expect(h.sendOutboundMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        senderType: 'bot',
        message: expect.objectContaining({
          kind: 'document',
          mediaUrl: 'https://cdn.example.com/f.pdf',
          text: 'invoice',
          filename: 'invoice.pdf',
        }),
      })
    );
  });

  it('engineSendInteractiveButtons builds a buttons InteractiveMessagePayload', async () => {
    await engineSendInteractiveButtons({
      ...COMMON,
      bodyText: 'Pick one',
      buttons: [{ id: 'yes', title: 'Yes' }],
      headerText: 'Header',
    });

    expect(h.sendOutboundMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        message: {
          kind: 'interactive',
          interactivePayload: {
            kind: 'buttons',
            body: 'Pick one',
            header: 'Header',
            footer: undefined,
            buttons: [{ id: 'yes', title: 'Yes' }],
          },
        },
      })
    );
  });

  it('engineSendInteractiveList builds a list InteractiveMessagePayload', async () => {
    await engineSendInteractiveList({
      ...COMMON,
      bodyText: 'Pick one',
      buttonLabel: 'View',
      sections: [{ rows: [{ id: 'a', title: 'A' }] }],
    });

    expect(h.sendOutboundMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.objectContaining({
          kind: 'interactive',
          interactivePayload: expect.objectContaining({ kind: 'list', button_label: 'View' }),
        }),
      })
    );
  });
});
