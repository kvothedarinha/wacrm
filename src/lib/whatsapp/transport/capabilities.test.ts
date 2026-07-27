import { describe, expect, it } from 'vitest';

import { capabilitiesFor, supportFor } from './capabilities';
import { createMetaTransport } from './meta';
import { createEvolutionTransport } from './evolution';
import type { OutboundKind, WhatsAppTransport } from './types';

const ALL_KINDS: OutboundKind[] = [
  'text',
  'image',
  'video',
  'document',
  'audio',
  'template',
  'interactive',
];

describe('capabilitiesFor', () => {
  it('returns the Meta descriptor for api_type "meta"', () => {
    const caps = capabilitiesFor('meta');
    expect(caps.id).toBe('meta');
    expect(caps.quotedReply).toBe(true);
    expect(caps.deliveryStatusWebhooks).toBe(true);
  });

  it('returns the Evolution descriptor for api_type "evolution"', () => {
    const caps = capabilitiesFor('evolution');
    expect(caps.id).toBe('evolution');
    expect(caps.quotedReply).toBe(false);
    expect(caps.deliveryStatusWebhooks).toBe(false);
  });

  it('falls back to Meta for an unrecognised api_type (has no error channel by design)', () => {
    expect(capabilitiesFor('carrier-pigeon').id).toBe('meta');
  });
});

describe('supportFor — the full kind × transport matrix', () => {
  const metaCaps = capabilitiesFor('meta');
  const evolutionCaps = capabilitiesFor('evolution');

  it('Meta supports every kind natively (Phase 1)', () => {
    for (const kind of ALL_KINDS) {
      expect(supportFor(metaCaps, kind)).toBe('native');
    }
  });

  it('Evolution supports only text + media natively; template/interactive are unsupported (Phase 1 — Phase 2 moves them to degraded)', () => {
    const native: OutboundKind[] = ['text', 'image', 'video', 'document', 'audio'];
    const unsupported: OutboundKind[] = ['template', 'interactive'];
    for (const kind of native) {
      expect(supportFor(evolutionCaps, kind)).toBe('native');
    }
    for (const kind of unsupported) {
      expect(supportFor(evolutionCaps, kind)).toBe('unsupported');
    }
  });
});

// The parity invariant: a transport must define the method for every
// kind it claims to support (native ∪ degraded), and must NOT define
// the method for a kind it doesn't. This is the guard rail for Phase
// 2 — a capability can't be flipped to 'degraded' without shipping the
// renderer, and a renderer can't ship without also being reachable.
function methodFor(transport: WhatsAppTransport, kind: OutboundKind) {
  switch (kind) {
    case 'text':
      return transport.sendText;
    case 'image':
    case 'video':
    case 'document':
    case 'audio':
      return transport.sendMedia;
    case 'template':
      return transport.sendTemplate;
    case 'interactive':
      return transport.sendInteractive;
  }
}

describe('capability/method parity invariant', () => {
  const cases: Array<[string, WhatsAppTransport]> = [
    [
      'meta',
      createMetaTransport({ phoneNumberId: 'pn-1', accessToken: 'token' }),
    ],
    [
      'evolution',
      createEvolutionTransport({
        apiUrl: 'http://localhost:8080',
        instanceName: 'inst',
        apiKey: 'key',
      }),
    ],
  ];

  it.each(cases)('%s: every native/degraded kind has a defined method, every other kind does not', (_label, transport) => {
    for (const kind of ALL_KINDS) {
      const support = supportFor(transport.capabilities, kind);
      const method = methodFor(transport, kind);
      if (support === 'unsupported') {
        expect(method).toBeUndefined();
      } else {
        expect(typeof method).toBe('function');
      }
    }
  });
});
