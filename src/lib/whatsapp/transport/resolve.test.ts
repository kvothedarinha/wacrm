import { describe, expect, it } from 'vitest';

import { transportFromConfig } from './resolve';
import { SendMessageError } from '@/lib/whatsapp/send-message';

describe('transportFromConfig', () => {
  it('builds a Meta transport when the row is well-formed', () => {
    const transport = transportFromConfig(
      {
        api_type: 'meta',
        phone_number_id: 'pn-123',
        api_url: null,
        instance_name: null,
      },
      'plain-access-token'
    );
    expect(transport.capabilities.id).toBe('meta');
  });

  it('throws whatsapp_config_invalid when a Meta row has no phone_number_id', () => {
    try {
      transportFromConfig(
        { api_type: 'meta', phone_number_id: null, api_url: null, instance_name: null },
        'token'
      );
      expect.unreachable('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(SendMessageError);
      const sme = err as SendMessageError;
      expect(sme.code).toBe('whatsapp_config_invalid');
      expect(sme.status).toBe(500);
      expect(sme.message).toMatch(/Meta Cloud API/);
    }
  });

  it('builds an Evolution transport when the row is well-formed', () => {
    const transport = transportFromConfig(
      {
        api_type: 'evolution',
        phone_number_id: null,
        api_url: 'http://localhost:8080',
        instance_name: 'pablo_crm',
      },
      'evolution-apikey'
    );
    expect(transport.capabilities.id).toBe('evolution');
  });

  it('throws whatsapp_config_invalid when an Evolution row has no api_url', () => {
    try {
      transportFromConfig(
        { api_type: 'evolution', phone_number_id: null, api_url: null, instance_name: 'inst' },
        'key'
      );
      expect.unreachable('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(SendMessageError);
      expect((err as SendMessageError).code).toBe('whatsapp_config_invalid');
      expect((err as SendMessageError).message).toMatch(/Evolution/);
    }
  });

  it('throws whatsapp_config_invalid when an Evolution row has no instance_name', () => {
    try {
      transportFromConfig(
        {
          api_type: 'evolution',
          phone_number_id: null,
          api_url: 'http://localhost:8080',
          instance_name: null,
        },
        'key'
      );
      expect.unreachable('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(SendMessageError);
      expect((err as SendMessageError).code).toBe('whatsapp_config_invalid');
    }
  });

  it('throws whatsapp_config_invalid for an unknown api_type', () => {
    try {
      transportFromConfig(
        { api_type: 'carrier-pigeon', phone_number_id: null, api_url: null, instance_name: null },
        'key'
      );
      expect.unreachable('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(SendMessageError);
      expect((err as SendMessageError).message).toMatch(/Unknown WhatsApp transport/);
    }
  });
});
