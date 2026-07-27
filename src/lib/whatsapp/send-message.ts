// ============================================================
// Outbound message send — the core that both the dashboard's
// `/api/whatsapp/send` route and the public `/api/v1/messages`
// endpoint call.
//
// This is now a thin adapter over `send-core.ts`'s
// `sendOutboundMessage`, which also backs the Flows engine
// (flows/send.ts) and the Automations engine (automations/send.ts).
// Everything below this comment exists to keep this file's PUBLIC
// CONTRACT byte-identical to what it was before that extraction —
// same exports, same param shape, same result shape, same error
// codes — so `/api/whatsapp/send` and `/api/v1/messages` needed zero
// changes. `send-message.test.ts` is the regression guard for that.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';

import {
  sendOutboundMessage,
  validateSendMessageParams,
  MEDIA_KINDS,
  VALID_MESSAGE_TYPES,
  type OutboundMessage,
} from '@/lib/whatsapp/send-core';
import { SendMessageError } from '@/lib/whatsapp/send-message-error';
import type { InteractiveMessagePayload } from '@/lib/whatsapp/interactive';

export { SendMessageError, validateSendMessageParams, MEDIA_KINDS, VALID_MESSAGE_TYPES };

export interface SendMessageParams {
  conversationId: string;
  messageType: string;
  contentText?: string | null;
  mediaUrl?: string | null;
  filename?: string | null;
  templateName?: string | null;
  templateLanguage?: string | null;
  /** Legacy positional body params (only used if messageParams.body unset). */
  templateParams?: string[];
  /** Structured template params (header/body/buttons). */
  templateMessageParams?: unknown;
  /** Structured payload for `messageType === 'interactive'`. */
  interactivePayload?: InteractiveMessagePayload | null;
  replyToMessageId?: string | null;
}

export interface SendMessageResult {
  /** Our `messages.id` (the persisted row). */
  messageId: string;
  /** The provider's message id for the delivered message. */
  whatsappMessageId: string;
}

/**
 * Send a message in an existing conversation and persist it.
 *
 * `db` may be an RLS-scoped user client (dashboard) or the service-
 * role client (public API) — every query is filtered by `accountId`
 * either way, so tenancy holds regardless of which client is passed.
 */
export async function sendMessageToConversation(
  db: SupabaseClient,
  accountId: string,
  params: SendMessageParams
): Promise<SendMessageResult> {
  const result = await sendOutboundMessage({
    db,
    accountId,
    conversationId: params.conversationId,
    message: {
      kind: params.messageType as OutboundMessage['kind'],
      text: params.contentText,
      mediaUrl: params.mediaUrl,
      filename: params.filename,
      templateName: params.templateName,
      templateLanguage: params.templateLanguage,
      templateParams: params.templateParams,
      templateMessageParams: params.templateMessageParams,
      interactivePayload: params.interactivePayload,
    },
    senderType: 'agent',
    replyToMessageId: params.replyToMessageId,
    // The dashboard/public-API send path has always unconditionally
    // paused an active flow run on any agent send — an agent typing in
    // the inbox is the strongest "human took over" signal there is.
    pauseActiveFlowRun: true,
  });

  return {
    messageId: result.messageRowId,
    // Public contract is `whatsappMessageId: string` — coerce the rare
    // "provider omitted the id" case to '' rather than widening every
    // caller of this API to handle null.
    whatsappMessageId: result.providerMessageId ?? '',
  };
}
