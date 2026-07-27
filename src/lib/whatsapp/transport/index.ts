export type {
  TransportId,
  OutboundKind,
  KindSupport,
  TransportCapabilities,
  TransportPacingHints,
  TransportSendResult,
  TransportSendTextArgs,
  TransportSendMediaArgs,
  TransportSendTemplateArgs,
  TransportSendInteractiveArgs,
  WhatsAppTransport,
} from './types';

export { capabilitiesFor, supportFor, transportLabel } from './capabilities';
export { createMetaTransport, type CreateMetaTransportArgs } from './meta';
export {
  createEvolutionTransport,
  type CreateEvolutionTransportArgs,
} from './evolution';
export { transportFromConfig, type WhatsAppConfigRow } from './resolve';
