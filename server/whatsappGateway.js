function normalizeUltraMsgInstance(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const hit = s.match(/(?:https?:\/\/api\.ultramsg\.com\/)?([a-zA-Z0-9_-]+)/i);
  return hit ? hit[1] : s;
}

function getEffectiveWaProvider(settings = {}) {
  const explicit = String(settings.wa_provider || '').trim().toLowerCase();
  if (explicit === 'meta_cloud' || explicit === 'ultramsg' || explicit === 'webhook' || explicit === 'none') {
    return explicit;
  }
  if ((settings.wa_meta_phone_number_id || '').trim() && (settings.wa_meta_access_token || '').trim()) {
    return 'meta_cloud';
  }
  if ((settings.wa_ultramsg_instance_id || '').trim() && (settings.wa_ultramsg_token || '').trim()) {
    return 'ultramsg';
  }
  if ((settings.whatsapp_webhook_url || '').trim()) {
    return 'webhook';
  }
  return 'none';
}

function isWaAutoConfigured(settings = {}) {
  const p = getEffectiveWaProvider(settings);
  if (p === 'meta_cloud') {
    return Boolean((settings.wa_meta_phone_number_id || '').trim() && (settings.wa_meta_access_token || '').trim());
  }
  if (p === 'ultramsg') {
    return Boolean((settings.wa_ultramsg_instance_id || '').trim() && (settings.wa_ultramsg_token || '').trim());
  }
  if (p === 'webhook') {
    return Boolean((settings.whatsapp_webhook_url || '').trim());
  }
  return false;
}

/**
 * Send a WhatsApp message automatically via Meta Cloud API, UltraMsg, or Custom Webhook.
 * Never returns credentials; returns structured { status, provider, detail }.
 */
async function dispatchWhatsAppAutoMessage({
  toDigits = '',
  messageBody = '',
  settings = {},
  metadata = {},
}) {
  const provider = getEffectiveWaProvider(settings);
  const cleanDigits = String(toDigits || '').replace(/[^\d]/g, '');

  if (!isWaAutoConfigured(settings) || provider === 'none') {
    return {
      status: 'api_not_configured',
      provider: 'none',
      detail: 'Configure Meta WhatsApp Cloud API, UltraMsg, or Webhook in Owner Settings for zero-click sending.',
    };
  }

  if (provider === 'webhook') {
    const webhookUrl = String(settings.whatsapp_webhook_url || '').trim();
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 8000);
      const resp = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: cleanDigits ? `+${cleanDigits}` : '',
          toDigits: cleanDigits,
          messageBody,
          ownerPhone: settings.owner_whatsapp || '',
          ...metadata,
          timestamp: new Date().toISOString(),
        }),
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (resp.ok) {
        return {
          status: 'auto_sent',
          provider: 'webhook',
          detail: 'Sent automatically via configured WhatsApp Webhook.',
        };
      }
      return {
        status: 'api_error',
        provider: 'webhook',
        detail: `Webhook responded HTTP ${resp.status}.`,
      };
    } catch (err) {
      return {
        status: 'api_error',
        provider: 'webhook',
        detail: err?.message || 'Could not reach Webhook URL.',
      };
    }
  }

  if (!cleanDigits) {
    return {
      status: 'api_error',
      provider,
      detail: 'Target recipient WhatsApp number is missing.',
    };
  }

  if (provider === 'meta_cloud') {
    const phoneNumberId = String(settings.wa_meta_phone_number_id || '').trim();
    const accessToken = String(settings.wa_meta_access_token || '').trim();
    const templateName = String(settings.wa_meta_template_name || '').trim();
    const templateLang = String(settings.wa_meta_template_lang || 'en').trim() || 'en';

    const url = `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneNumberId)}/messages`;
    const payload = templateName
      ? {
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: cleanDigits,
          type: 'template',
          template: {
            name: templateName,
            language: { code: templateLang },
            components: [
              {
                type: 'body',
                parameters: [
                  {
                    type: 'text',
                    text: String(metadata.customerName || 'Guest').replace(/\s+/g, ' ').slice(0, 60),
                  },
                  {
                    type: 'text',
                    text: String(metadata.tableCode || 'Table').replace(/\s+/g, ' ').slice(0, 30),
                  },
                  {
                    type: 'text',
                    text: String(metadata.amountText || 'Paid').replace(/\s+/g, ' ').slice(0, 40),
                  },
                ],
              },
            ],
          },
        }
      : {
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: cleanDigits,
          type: 'text',
          text: {
            preview_url: false,
            body: messageBody,
          },
        };

    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 9000);
      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      const data = await resp.json().catch(() => ({}));
      if (resp.ok && !data?.error) {
        return {
          status: 'auto_sent',
          provider: 'meta_cloud',
          messageId: data?.messages?.[0]?.id || '',
          detail: 'Sent automatically via Meta WhatsApp Cloud API.',
        };
      }
      return {
        status: 'api_error',
        provider: 'meta_cloud',
        detail: data?.error?.message || `Meta Cloud API HTTP ${resp.status}.`,
      };
    } catch (err) {
      return {
        status: 'api_error',
        provider: 'meta_cloud',
        detail: err?.message || 'Meta Cloud API request failed.',
      };
    }
  }

  if (provider === 'ultramsg') {
    const instanceId = normalizeUltraMsgInstance(settings.wa_ultramsg_instance_id);
    const token = String(settings.wa_ultramsg_token || '').trim();
    const url = `https://api.ultramsg.com/${encodeURIComponent(instanceId)}/messages/chat`;
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 9000);
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token,
          to: `+${cleanDigits}`,
          body: messageBody,
        }),
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      const data = await resp.json().catch(() => ({}));
      if (resp.ok && (data?.sent === 'true' || data?.sent === true || data?.id)) {
        return {
          status: 'auto_sent',
          provider: 'ultramsg',
          messageId: String(data?.id || ''),
          detail: 'Sent automatically via UltraMsg API.',
        };
      }
      return {
        status: 'api_error',
        provider: 'ultramsg',
        detail: data?.error || data?.message || `UltraMsg API HTTP ${resp.status}.`,
      };
    } catch (err) {
      return {
        status: 'api_error',
        provider: 'ultramsg',
        detail: err?.message || 'UltraMsg API request failed.',
      };
    }
  }

  return {
    status: 'api_not_configured',
    provider: 'none',
    detail: 'No WhatsApp Auto-Send provider configured.',
  };
}

module.exports = {
  getEffectiveWaProvider,
  isWaAutoConfigured,
  dispatchWhatsAppAutoMessage,
};
