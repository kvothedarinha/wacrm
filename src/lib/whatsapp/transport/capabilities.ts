// ============================================================
// Transport capability descriptors — pure, no secrets.
//
// `capabilitiesFor()` derives a `TransportCapabilities` from just the
// `api_type` string. Because it needs no credentials, it's safe to
// call from flow/automation activation-time validation (before any
// send happens) and, later, from client-side UI — not just inside the
// send core.
// ============================================================

import type {
  KindSupport,
  OutboundKind,
  TransportCapabilities,
  TransportId,
} from './types';

const META_CAPABILITIES: TransportCapabilities = {
  id: 'meta',
  label: 'Meta Cloud API',
  native: new Set<OutboundKind>([
    'text',
    'image',
    'video',
    'document',
    'audio',
    'template',
    'interactive',
  ]),
  degraded: new Set<OutboundKind>(),
  quotedReply: true,
  deliveryStatusWebhooks: true,
  nativeInteractiveReplyIds: true,
  pacing: { minIntervalMs: 0, jitterMs: 0, dailyCap: null, warmupDays: 0 },
};

// Phase 1: 'template' and 'interactive' are simply unsupported on
// Evolution — evolution-api.ts has no sender for either (see its file
// header) and the WhatsApp Web protocol has no template concept.
// Phase 2 moves them into `degraded` once createEvolutionTransport
// grows `sendTemplate`/`sendInteractive` renderers that degrade to
// plain text; nothing else in this file needs to change for that.
const EVOLUTION_CAPABILITIES: TransportCapabilities = {
  id: 'evolution',
  label: 'Evolution (unofficial)',
  native: new Set<OutboundKind>(['text', 'image', 'video', 'document', 'audio']),
  degraded: new Set<OutboundKind>(),
  quotedReply: false,
  deliveryStatusWebhooks: false,
  nativeInteractiveReplyIds: false,
  // Conservative placeholders for the Phase-3 durable broadcast queue.
  // Unused until that queue exists.
  pacing: { minIntervalMs: 20_000, jitterMs: 15_000, dailyCap: 200, warmupDays: 7 },
};

/**
 * Derive the capability descriptor for a stored `api_type`. Unknown
 * values fall back to Meta's descriptor rather than throwing — this
 * function has no error channel by design (it's meant to be safe to
 * call anywhere, including render paths); the unknown-`api_type` case
 * is instead rejected with a real error by `transportFromConfig()` in
 * resolve.ts, which is the function actually responsible for building
 * a working transport.
 */
export function capabilitiesFor(apiType: string): TransportCapabilities {
  return apiType === 'evolution' ? EVOLUTION_CAPABILITIES : META_CAPABILITIES;
}

export function supportFor(
  caps: TransportCapabilities,
  kind: OutboundKind
): KindSupport {
  if (caps.native.has(kind)) return 'native';
  if (caps.degraded.has(kind)) return 'degraded';
  return 'unsupported';
}

export function transportLabel(id: TransportId): string {
  return capabilitiesFor(id).label;
}
