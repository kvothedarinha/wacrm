// ============================================================
// WhatsApp transport abstraction — types.
//
// Two transports exist today: the official Meta Cloud API and the
// unofficial Evolution API (WhatsApp Web bridge). Call sites should
// never branch on `api_type === 'evolution'` directly — that check
// duplicated across send-message.ts, flows/meta-send.ts, and
// automations/meta-send.ts is exactly what let those two engines send
// straight to graph.facebook.com with a null phone_number_id on an
// Evolution account. Instead, ask `supportFor(caps, kind)`.
//
// `TransportCapabilities` is deliberately derivable from `api_type`
// ALONE, with no secrets — see `capabilitiesFor()` in capabilities.ts.
// That's what makes it safe to use at flow/automation activation time
// (before any send happens) and in client-side UI, not just inside
// the send core.
// ============================================================

import type { MessageTemplate } from '@/types';
import type { InteractiveMessagePayload } from '@/lib/whatsapp/interactive';
import type { SendTimeParams } from '@/lib/whatsapp/template-send-builder';

export type TransportId = 'meta' | 'evolution';

export type OutboundKind =
  | 'text'
  | 'image'
  | 'video'
  | 'document'
  | 'audio'
  | 'template'
  | 'interactive';

/**
 * - 'native': the transport sends this kind as itself.
 * - 'degraded': the transport fulfils this kind by rendering it down
 *   to a native kind (e.g. a template rendered to plain text). Not
 *   used by either transport yet — Phase 2 moves 'template' and
 *   'interactive' into Evolution's `degraded` set.
 * - 'unsupported': the transport cannot send this kind at all.
 */
export type KindSupport = 'native' | 'degraded' | 'unsupported';

export interface TransportPacingHints {
  /** Minimum gap between sends to the same instance/number. */
  readonly minIntervalMs: number;
  readonly jitterMs: number;
  /** Soft daily send cap, or null when the transport has none. */
  readonly dailyCap: number | null;
  /** Days a brand-new number should ramp up volume before `dailyCap`. */
  readonly warmupDays: number;
}

export interface TransportCapabilities {
  readonly id: TransportId;
  /** User-facing name used verbatim in error/warning messages. */
  readonly label: string;

  readonly native: ReadonlySet<OutboundKind>;
  readonly degraded: ReadonlySet<OutboundKind>;

  /** Can a send carry a `context`/quoted-reply reference? */
  readonly quotedReply: boolean;
  /** Does the provider call back with sent/delivered/read status? */
  readonly deliveryStatusWebhooks: boolean;
  /** Do inbound interactive replies carry a stable, native reply id? */
  readonly nativeInteractiveReplyIds: boolean;

  /** Phase-3 durable-broadcast-queue pacing. Unused until that queue
   *  exists; declared now so it doesn't require an interface change. */
  readonly pacing: TransportPacingHints;
}

export interface TransportSendResult {
  /** Provider message id, or null when the provider omits it on a
   *  successful send (observed on some Evolution builds). */
  messageId: string | null;
  mode: 'native' | 'degraded';
  /** Set only when mode==='degraded' (Phase 2): what actually went on
   *  the wire, so the send core can persist an accurate row while
   *  keeping the logical content_type + interactive_payload intact. */
  rendered?: {
    kind: OutboundKind;
    text: string;
    /** ordinal → reply_id, mirrored into messages.interactive_payload
     *  so an inbound numbered reply can be resolved back to a reply_id. */
    ordinalMap?: Record<string, string>;
  };
}

export interface TransportSendTextArgs {
  to: string;
  text: string;
  quotedProviderId?: string;
}

export interface TransportSendMediaArgs {
  to: string;
  kind: 'image' | 'video' | 'document' | 'audio';
  link: string;
  caption?: string;
  filename?: string;
  quotedProviderId?: string;
}

export interface TransportSendTemplateArgs {
  to: string;
  templateName: string;
  language: string;
  template?: MessageTemplate;
  messageParams?: SendTimeParams;
  params?: string[];
  quotedProviderId?: string;
}

export interface TransportSendInteractiveArgs {
  to: string;
  payload: InteractiveMessagePayload;
  quotedProviderId?: string;
}

/**
 * A concrete transport. `sendTemplate` / `sendInteractive` are
 * optional — present on `meta` today, absent on `evolution` until
 * Phase 2 adds degrade-to-text renderers for them. Whether a method is
 * expected to exist is governed by `capabilities.native ∪ degraded`,
 * never by checking `typeof transport.sendTemplate === 'function'`
 * directly at a call site — always go through `supportFor()`.
 */
export interface WhatsAppTransport {
  readonly capabilities: TransportCapabilities;

  sendText(args: TransportSendTextArgs): Promise<TransportSendResult>;
  sendMedia(args: TransportSendMediaArgs): Promise<TransportSendResult>;
  sendTemplate?(args: TransportSendTemplateArgs): Promise<TransportSendResult>;
  sendInteractive?(args: TransportSendInteractiveArgs): Promise<TransportSendResult>;
}
