// ============================================================
// Automation-side outbound sender — thin adapter over
// `@/lib/whatsapp/send-core`'s `sendOutboundMessage`.
//
// Used to be a full standalone implementation that always sent
// through Meta directly (`config.phone_number_id`), so any
// `send_template` / `send_message` step ran straight into a Meta API
// error on an Evolution-configured account instead of the clear
// "unsupported on this transport" the send core now gives. See
// flows/send.ts's header for the fuller history — this file used to
// duplicate the same resolve/decrypt/retry/persist spine.
// ============================================================

import { sendOutboundMessage } from '@/lib/whatsapp/send-core';
import type { InteractiveMessagePayload } from '@/lib/whatsapp/interactive';

export interface EngineSendResult {
  whatsapp_message_id: string | null;
}

interface SendTextArgs {
  accountId: string;
  userId: string;
  conversationId: string;
  contactId: string;
  text: string;
}

interface SendTemplateArgs {
  accountId: string;
  userId: string;
  conversationId: string;
  contactId: string;
  templateName: string;
  language?: string;
  params?: string[];
}

export async function engineSendText(args: SendTextArgs): Promise<EngineSendResult> {
  const result = await sendOutboundMessage({
    accountId: args.accountId,
    conversationId: args.conversationId,
    message: { kind: 'text', text: args.text },
    senderType: 'bot',
    pauseActiveFlowRun: false,
  });
  return { whatsapp_message_id: result.providerMessageId };
}

export async function engineSendTemplate(args: SendTemplateArgs): Promise<EngineSendResult> {
  const result = await sendOutboundMessage({
    accountId: args.accountId,
    conversationId: args.conversationId,
    message: {
      kind: 'template',
      templateName: args.templateName,
      templateLanguage: args.language,
      templateParams: args.params,
    },
    senderType: 'bot',
    pauseActiveFlowRun: false,
  });
  return { whatsapp_message_id: result.providerMessageId };
}

interface SendInteractiveArgs {
  accountId: string;
  userId: string;
  conversationId: string;
  contactId: string;
  payload: InteractiveMessagePayload;
}

/**
 * Send an interactive (reply-buttons or list) message from the
 * automation engine. Used to delegate cross-module into
 * flows/send.ts's interactive senders — now calls the shared core
 * directly like every other sender in this file, since the core is
 * the single implementation both engines want.
 */
export async function engineSendInteractive(
  args: SendInteractiveArgs
): Promise<EngineSendResult> {
  const result = await sendOutboundMessage({
    accountId: args.accountId,
    conversationId: args.conversationId,
    message: { kind: 'interactive', interactivePayload: args.payload },
    senderType: 'bot',
    pauseActiveFlowRun: false,
  });
  return { whatsapp_message_id: result.providerMessageId };
}
