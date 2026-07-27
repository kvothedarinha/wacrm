// ============================================================
// Meta Cloud API transport — wraps meta-api.ts. No new network code;
// this file only adapts the existing senders to the WhatsAppTransport
// shape so the send core can treat both transports uniformly.
// ============================================================

import {
  sendTextMessage,
  sendMediaMessage,
  sendTemplateMessage,
  sendInteractiveButtons,
  sendInteractiveList,
  type MediaKind,
} from '@/lib/whatsapp/meta-api';
import { capabilitiesFor } from './capabilities';
import type {
  TransportSendInteractiveArgs,
  TransportSendMediaArgs,
  TransportSendResult,
  TransportSendTemplateArgs,
  TransportSendTextArgs,
  WhatsAppTransport,
} from './types';

export interface CreateMetaTransportArgs {
  phoneNumberId: string;
  accessToken: string;
}

export function createMetaTransport(args: CreateMetaTransportArgs): WhatsAppTransport {
  const { phoneNumberId, accessToken } = args;

  return {
    capabilities: capabilitiesFor('meta'),

    async sendText(a: TransportSendTextArgs): Promise<TransportSendResult> {
      const result = await sendTextMessage({
        phoneNumberId,
        accessToken,
        to: a.to,
        text: a.text,
        contextMessageId: a.quotedProviderId,
      });
      return { messageId: result.messageId, mode: 'native' };
    },

    async sendMedia(a: TransportSendMediaArgs): Promise<TransportSendResult> {
      const result = await sendMediaMessage({
        phoneNumberId,
        accessToken,
        to: a.to,
        kind: a.kind as MediaKind,
        link: a.link,
        caption: a.caption,
        filename: a.filename,
        contextMessageId: a.quotedProviderId,
      });
      return { messageId: result.messageId, mode: 'native' };
    },

    async sendTemplate(a: TransportSendTemplateArgs): Promise<TransportSendResult> {
      const result = await sendTemplateMessage({
        phoneNumberId,
        accessToken,
        to: a.to,
        templateName: a.templateName,
        language: a.language,
        template: a.template,
        messageParams: a.messageParams,
        params: a.params,
        contextMessageId: a.quotedProviderId,
      });
      return { messageId: result.messageId, mode: 'native' };
    },

    async sendInteractive(a: TransportSendInteractiveArgs): Promise<TransportSendResult> {
      const p = a.payload;
      if (p.kind === 'buttons') {
        const result = await sendInteractiveButtons({
          phoneNumberId,
          accessToken,
          to: a.to,
          bodyText: p.body,
          headerText: p.header || undefined,
          footerText: p.footer || undefined,
          buttons: p.buttons,
          contextMessageId: a.quotedProviderId,
        });
        return { messageId: result.messageId, mode: 'native' };
      }
      const result = await sendInteractiveList({
        phoneNumberId,
        accessToken,
        to: a.to,
        bodyText: p.body,
        buttonLabel: p.button_label,
        headerText: p.header || undefined,
        footerText: p.footer || undefined,
        sections: p.sections,
        contextMessageId: a.quotedProviderId,
      });
      return { messageId: result.messageId, mode: 'native' };
    },
  };
}
