// ============================================================
// Flows-side outbound sender — thin adapter over
// `@/lib/whatsapp/send-core`'s `sendOutboundMessage`.
//
// Used to be a full standalone implementation (resolve contact →
// load whatsapp_config → decrypt → phone-variant retry → persist →
// bump conversation), duplicated three more times across
// automations/send.ts, send-message.ts, and ai/auto-reply.ts's own
// call into this file. None of those three besides send-message.ts
// knew about the Evolution transport, so a Flow node running on an
// Evolution-configured account sent straight to graph.facebook.com
// with a null phone_number_id. The send core now owns all of that;
// this file only maps these four call shapes onto it.
//
// `senderType: 'bot'` and `pauseActiveFlowRun: false` are the two
// things that make a Flow send different from a dashboard agent send —
// a bot reply must never pause the very run that's sending it.
// ============================================================

import { sendOutboundMessage } from '@/lib/whatsapp/send-core';
import type {
  InteractiveButton,
  InteractiveListSection,
} from '@/lib/whatsapp/meta-api';
import type { InteractiveMessagePayload } from '@/lib/whatsapp/interactive';

export interface EngineSendResult {
  whatsapp_message_id: string | null;
  /** Our `messages.id` for the persisted row — lets callers stash it
   *  directly (e.g. flow_runs.last_prompt_message_id) instead of a
   *  follow-up SELECT keyed on the provider id, which could match an
   *  unrelated row when the provider id is null. */
  message_row_id: string;
}

interface SendTextEngineArgs {
  accountId: string;
  userId: string;
  conversationId: string;
  contactId: string;
  text: string;
  /** Marks the persisted message row `ai_generated = true` so the inbox
   *  badges it as an AI reply. Only the auto-reply bot sets this;
   *  deterministic Flow/automation sends leave it false. */
  aiGenerated?: boolean;
}

export async function engineSendText(args: SendTextEngineArgs): Promise<EngineSendResult> {
  const result = await sendOutboundMessage({
    accountId: args.accountId,
    conversationId: args.conversationId,
    message: { kind: 'text', text: args.text },
    senderType: 'bot',
    aiGenerated: args.aiGenerated ?? false,
    pauseActiveFlowRun: false,
  });
  return { whatsapp_message_id: result.providerMessageId, message_row_id: result.messageRowId };
}

interface SendMediaEngineArgs {
  accountId: string;
  userId: string;
  conversationId: string;
  contactId: string;
  kind: 'image' | 'video' | 'document' | 'audio';
  /** Public URL the transport fetches at send time. */
  link: string;
  caption?: string;
  /** Document-only; ignored for image/video/audio. */
  filename?: string;
}

export async function engineSendMedia(args: SendMediaEngineArgs): Promise<EngineSendResult> {
  const result = await sendOutboundMessage({
    accountId: args.accountId,
    conversationId: args.conversationId,
    message: {
      kind: args.kind,
      text: args.caption,
      mediaUrl: args.link,
      filename: args.filename,
    },
    senderType: 'bot',
    pauseActiveFlowRun: false,
  });
  return { whatsapp_message_id: result.providerMessageId, message_row_id: result.messageRowId };
}

interface SendInteractiveButtonsEngineArgs {
  accountId: string;
  userId: string;
  conversationId: string;
  contactId: string;
  bodyText: string;
  buttons: InteractiveButton[];
  headerText?: string;
  footerText?: string;
}

interface SendInteractiveListEngineArgs {
  accountId: string;
  userId: string;
  conversationId: string;
  contactId: string;
  bodyText: string;
  buttonLabel: string;
  sections: InteractiveListSection[];
  headerText?: string;
  footerText?: string;
}

export async function engineSendInteractiveButtons(
  args: SendInteractiveButtonsEngineArgs
): Promise<EngineSendResult> {
  const payload: InteractiveMessagePayload = {
    kind: 'buttons',
    body: args.bodyText,
    header: args.headerText,
    footer: args.footerText,
    buttons: args.buttons,
  };
  return sendInteractive(args.accountId, args.conversationId, payload);
}

export async function engineSendInteractiveList(
  args: SendInteractiveListEngineArgs
): Promise<EngineSendResult> {
  const payload: InteractiveMessagePayload = {
    kind: 'list',
    body: args.bodyText,
    header: args.headerText,
    footer: args.footerText,
    button_label: args.buttonLabel,
    sections: args.sections,
  };
  return sendInteractive(args.accountId, args.conversationId, payload);
}

async function sendInteractive(
  accountId: string,
  conversationId: string,
  payload: InteractiveMessagePayload
): Promise<EngineSendResult> {
  const result = await sendOutboundMessage({
    accountId,
    conversationId,
    message: { kind: 'interactive', interactivePayload: payload },
    senderType: 'bot',
    pauseActiveFlowRun: false,
  });
  return { whatsapp_message_id: result.providerMessageId, message_row_id: result.messageRowId };
}
