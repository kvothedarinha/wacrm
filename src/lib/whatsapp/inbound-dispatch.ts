// ============================================================
// Shared inbound side-effect dispatch — flows → automations → AI →
// public webhook fan-out, in that order, for a message that has
// already been persisted.
//
// Extracted from the Meta webhook (src/app/api/whatsapp/webhook/route.ts,
// the block that used to run inline in `processMessage` right after the
// `messages` insert + `conversations` bump) so the Evolution webhook can
// call the exact same logic instead of being a pure message-logger that
// never starts a flow, never fires an automation, and never lets the AI
// reply. Behaviour here is byte-identical to what the Meta webhook did —
// this file is a pure extraction, not a rewrite.
//
// What stays OUT of this file, and why:
//   - `conversation.created` — each webhook emits it itself, right after
//     find-or-create and BEFORE any reaction/media-only short-circuit,
//     so a thread opened by (say) a reaction still fires the event. That
//     ordering is transport-specific enough (Evolution has no reactions
//     today) that folding it in here would risk silently changing it.
//   - The `messages` insert itself — the Meta path does media-proxy URL
//     verification, reaction handling, and swipe-reply context
//     resolution; the Evolution path does JID filtering and key.id
//     dedupe. Sharing that now would be a much bigger, riskier diff than
//     this extraction. A `persistInboundMessage()` unification is a
//     natural follow-up once Evolution grows media download.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';

import { runAutomationsForTrigger } from '@/lib/automations/engine';
import { dispatchInboundToFlows } from '@/lib/flows/engine';
import { dispatchInboundToAiReply } from '@/lib/ai/auto-reply';
import { dispatchWebhookEvent } from '@/lib/webhooks/deliver';

type AutomationTriggerType =
  | 'new_contact_created'
  | 'first_inbound_message'
  | 'new_message_received'
  | 'keyword_match'
  | 'interactive_reply';

export interface InboundDispatchInput {
  /** Service-role client — every downstream call needs to bypass RLS
   *  (the engines run with no user session). */
  db: SupabaseClient;
  accountId: string;
  /** whatsapp_config.user_id — sender-of-record for the bot's outbound
   *  prompts on engine sends. */
  configOwnerUserId: string;
  contactId: string;
  conversationId: string;
  /** True iff THIS delivery created the contacts row. Drives the
   *  new_contact_created automation trigger. */
  contactWasCreated: boolean;
  /** True iff this is the contact's first-ever sender_type='customer'
   *  row. MUST be computed by the caller BEFORE the messages insert —
   *  drives first_inbound_message (automations) and the Flows engine's
   *  first_inbound_message trigger. */
  isFirstInboundMessage: boolean;
  message: {
    /** The just-inserted messages.id. Used as the idempotency-key
     *  fallback when the transport gave no provider message id. */
    rowId: string;
    /** Provider message id, or null when the transport omitted one
     *  (observed on some Evolution builds). */
    providerMessageId: string | null;
    /** The persisted content_type (post-CHECK-constraint mapping). */
    contentType: string;
    contentText: string | null;
    /** Non-null only for a button/list tap — native on Meta today;
     *  Phase 2 adds ordinal-reply resolution for Evolution. */
    interactiveReplyId: string | null;
  };
}

export interface InboundDispatchResult {
  flowConsumed: boolean;
  automationTriggersFired: AutomationTriggerType[];
  aiReplyAttempted: boolean;
}

/**
 * If an inbound message's sender is on a still-unreplied
 * broadcast_recipients row, flip it to `replied` so the reply count
 * advances on the parent broadcast.
 *
 * Best-effort — failures here must not break the main inbound-message
 * flow, so errors are swallowed with a log.
 */
async function flagBroadcastReplyIfAny(
  db: SupabaseClient,
  accountId: string,
  contactId: string
): Promise<void> {
  try {
    // Most recent outbound broadcast in this account that hasn't been
    // replied to yet. Account-scoped so a shared inbox reply marks the
    // broadcast as replied regardless of which teammate sent it.
    const { data: recs, error } = await db
      .from('broadcast_recipients')
      .select('id, status, broadcast_id, broadcasts!inner(account_id)')
      .eq('contact_id', contactId)
      .eq('broadcasts.account_id', accountId)
      .in('status', ['sent', 'delivered', 'read'])
      .order('created_at', { ascending: false })
      .limit(1);

    if (error || !recs || recs.length === 0) return;

    const row = recs[0];
    const { error: updErr } = await db
      .from('broadcast_recipients')
      .update({ status: 'replied', replied_at: new Date().toISOString() })
      .eq('id', row.id);

    if (updErr) {
      console.error('[inbound-dispatch] Error marking broadcast recipient replied:', updErr);
    }
  } catch (err) {
    console.error('[inbound-dispatch] flagBroadcastReplyIfAny failed:', err);
  }
}

export async function dispatchInboundSideEffects(
  input: InboundDispatchInput
): Promise<InboundDispatchResult> {
  const { db, accountId, configOwnerUserId, contactId, conversationId } = input;
  const { providerMessageId, contentType, contentText, interactiveReplyId } = input.message;

  await flagBroadcastReplyIfAny(db, accountId, contactId);

  // Idempotency key for the flow engine's dedupe check. A missing
  // provider id (Evolution can omit key.id) falls back to the local
  // row id — best-effort, since a transport that omits the id also
  // defeats that webhook's own inbound dedupe, so a genuine redelivery
  // would already have double-inserted before we ever get here.
  const idempotencyKey = providerMessageId ?? `row:${input.message.rowId}`;

  // ============================================================
  // Flow runner dispatch.
  //
  // If the runner consumes the message (it either advanced an active
  // run or started a new one), we suppress the `new_message_received`
  // + `keyword_match` automation triggers for this inbound. Customer
  // is navigating the bot menu, not sending a fresh trigger word that
  // should fork into automations.
  //
  // The relationship-level triggers (`new_contact_created`,
  // `first_inbound_message`) still fire even when consumed — those are
  // about WHO is messaging, not what they said.
  //
  // Awaited (not fire-and-forget) because we need the `consumed`
  // result before deciding whether to dispatch automations. The runner
  // has its own try/catch and never throws.
  // ============================================================
  const flowResult = await dispatchInboundToFlows({
    accountId,
    userId: configOwnerUserId,
    contactId,
    conversationId,
    message: interactiveReplyId
      ? {
          kind: 'interactive_reply',
          reply_id: interactiveReplyId,
          reply_title: contentText ?? '',
          meta_message_id: idempotencyKey,
        }
      : {
          kind: 'text',
          text: contentText ?? '',
          meta_message_id: idempotencyKey,
        },
    isFirstInboundMessage: input.isFirstInboundMessage,
  });
  const flowConsumed = flowResult.consumed;

  // Fire any automations that react to this webhook event. Fire-and-
  // forget: a slow or failing automation must not block the caller's
  // ack to the provider.
  const inboundText = contentText ?? '';
  const automationTriggers: AutomationTriggerType[] = [];
  // Content-level triggers are suppressed when a flow consumed the
  // message — see the comment block above.
  if (!flowConsumed) {
    automationTriggers.push('new_message_received', 'keyword_match');
    // Interactive tap → fire the interactive_reply trigger too (only
    // meaningful when a button/list reply actually arrived). Enables
    // automation-only chained menus; when a Flow owns the menu it will
    // have consumed the reply and this is skipped.
    if (interactiveReplyId) {
      automationTriggers.push('interactive_reply');
    }
  }
  // new_contact_created fires only when this delivery just auto-created
  // the contact row. first_inbound_message fires whenever this is the
  // contact's first-ever customer-sent message — a superset that also
  // catches manually-imported contacts sending for the first time. We
  // dispatch both so users can pick whichever semantic they want.
  if (input.contactWasCreated) automationTriggers.unshift('new_contact_created');
  if (input.isFirstInboundMessage) automationTriggers.unshift('first_inbound_message');
  for (const triggerType of automationTriggers) {
    runAutomationsForTrigger({
      accountId,
      triggerType,
      contactId,
      context: {
        message_text: inboundText,
        conversation_id: conversationId,
        // Only set on interactive taps; drives the interactive_reply
        // trigger's exact-id match.
        interactive_reply_id: interactiveReplyId ?? undefined,
      },
    }).catch((err) => console.error('[inbound-dispatch] automations dispatch failed:', err));
  }

  // AI auto-reply. Runs only for plain-text inbound the deterministic
  // flow runner did NOT consume (flows win over the LLM), and only
  // when the account has enabled it. `dispatchInboundToAiReply` owns
  // its eligibility gates + try/catch and never throws.
  const aiReplyAttempted = !flowConsumed && !interactiveReplyId && inboundText.trim().length > 0;
  if (aiReplyAttempted) {
    await dispatchInboundToAiReply({
      accountId,
      conversationId,
      contactId,
      configOwnerUserId,
    });
  }

  // message.received webhook (public API). Awaited so a caller running
  // inside a serverless `after()` block keeps it alive.
  // (conversation.created is emitted by the caller, right after the
  // thread opens — see the file header.)
  await dispatchWebhookEvent(db, accountId, 'message.received', {
    conversation_id: conversationId,
    contact_id: contactId,
    whatsapp_message_id: providerMessageId,
    content_type: contentType,
    text: contentText,
  });

  return { flowConsumed, automationTriggersFired: automationTriggers, aiReplyAttempted };
}
