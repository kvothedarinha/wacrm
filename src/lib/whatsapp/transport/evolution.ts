// ============================================================
// Evolution API transport — wraps evolution-api.ts. No new network
// code. `sendTemplate` / `sendInteractive` are intentionally absent:
// evolution-api.ts has no sender for either (see its file header —
// templates are a Meta-only concept, and interactive buttons/lists
// have no reliable equivalent on the WhatsApp Web protocol). Phase 2
// adds degrade-to-text renderers for both; until then `capabilities`
// (native: text/image/video/document/audio only) is what keeps the
// send core from ever reaching this transport for those two kinds.
// ============================================================

import {
  sendEvolutionText,
  sendEvolutionMedia,
  type EvolutionMediaKind,
} from '@/lib/whatsapp/evolution-api';
import { capabilitiesFor } from './capabilities';
import type {
  TransportSendMediaArgs,
  TransportSendResult,
  TransportSendTextArgs,
  WhatsAppTransport,
} from './types';

export interface CreateEvolutionTransportArgs {
  apiUrl: string;
  instanceName: string;
  apiKey: string;
}

export function createEvolutionTransport(
  args: CreateEvolutionTransportArgs
): WhatsAppTransport {
  const { apiUrl, instanceName, apiKey } = args;

  return {
    capabilities: capabilitiesFor('evolution'),

    async sendText(a: TransportSendTextArgs): Promise<TransportSendResult> {
      const result = await sendEvolutionText({
        apiUrl,
        instanceName,
        apiKey,
        to: a.to,
        text: a.text,
      });
      return { messageId: result.messageId, mode: 'native' };
    },

    async sendMedia(a: TransportSendMediaArgs): Promise<TransportSendResult> {
      const result = await sendEvolutionMedia({
        apiUrl,
        instanceName,
        apiKey,
        to: a.to,
        kind: a.kind as EvolutionMediaKind,
        link: a.link,
        caption: a.caption,
        filename: a.filename,
      });
      return { messageId: result.messageId, mode: 'native' };
    },

    // sendTemplate / sendInteractive: not defined. See file header.
  };
}
