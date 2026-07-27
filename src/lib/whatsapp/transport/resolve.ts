// ============================================================
// transportFromConfig — the single choke point that turns a
// whatsapp_config row into a working WhatsAppTransport.
//
// Replaces the unguarded `config.api_url as string` /
// `config.instance_name as string` casts that used to live inline in
// send-message.ts: a malformed Evolution row (missing api_url or
// instance_name — representable until migration 038's CHECK constraint
// is VALIDATEd across existing rows) would otherwise build a garbage
// fetch URL instead of failing with a clear, actionable error.
// ============================================================

import { SendMessageError } from '@/lib/whatsapp/send-message-error';
import { createMetaTransport } from './meta';
import { createEvolutionTransport } from './evolution';
import type { WhatsAppTransport } from './types';

export interface WhatsAppConfigRow {
  api_type: string;
  phone_number_id: string | null;
  api_url: string | null;
  instance_name: string | null;
}

export function transportFromConfig(
  config: WhatsAppConfigRow,
  accessToken: string
): WhatsAppTransport {
  if (config.api_type === 'evolution') {
    if (!config.api_url || !config.instance_name) {
      throw new SendMessageError(
        'whatsapp_config_invalid',
        'This account is configured for the Evolution (unofficial) transport but has no server URL or instance name saved. Re-save the WhatsApp settings.',
        500
      );
    }
    return createEvolutionTransport({
      apiUrl: config.api_url,
      instanceName: config.instance_name,
      apiKey: accessToken,
    });
  }

  if (config.api_type === 'meta') {
    if (!config.phone_number_id) {
      throw new SendMessageError(
        'whatsapp_config_invalid',
        'This account is configured for the Meta Cloud API but has no phone number id saved. Re-save the WhatsApp settings.',
        500
      );
    }
    return createMetaTransport({
      phoneNumberId: config.phone_number_id,
      accessToken,
    });
  }

  throw new SendMessageError(
    'whatsapp_config_invalid',
    `Unknown WhatsApp transport "${config.api_type}".`,
    500
  );
}
