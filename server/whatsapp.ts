import type { WhatsAppConfirmation } from '../src/types/caredesk.ts';

export type WhatsAppDeliveryResult =
  | { status: 'sent'; messageId: string }
  | { status: 'not_configured' }
  | { status: 'failed' };

interface MetaWhatsAppEnvironment {
  WHATSAPP_ACCESS_TOKEN?: string;
  WHATSAPP_PHONE_NUMBER_ID?: string;
  WHATSAPP_TEMPLATE_NAME?: string;
  WHATSAPP_TEMPLATE_LANGUAGE?: string;
  WHATSAPP_GRAPH_API_VERSION?: string;
}

interface MetaSendResponse {
  messages?: Array<{ id?: unknown }>;
}

export function normalizeWhatsAppNumber(input: string): string | null {
  const trimmed = input.trim();
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return null;

  let internationalDigits: string;
  if (trimmed.startsWith('+')) {
    internationalDigits = digits;
  } else if (digits.length === 10) {
    // CareDesk is configured for Indian OPD callers; accept a local 10-digit number.
    internationalDigits = `91${digits}`;
  } else if (digits.length === 11 && digits.startsWith('0')) {
    internationalDigits = `91${digits.slice(1)}`;
  } else {
    internationalDigits = digits;
  }

  return /^[1-9]\d{7,14}$/.test(internationalDigits) ? `+${internationalDigits}` : null;
}

export function maskWhatsAppNumber(number: string): string {
  const digits = number.replace(/\D/g, '');
  return digits.length >= 4 ? `•••• ${digits.slice(-4)}` : 'WhatsApp number';
}

export async function sendWhatsAppAppointmentConfirmation(
  recipient: string,
  card: WhatsAppConfirmation,
  env: MetaWhatsAppEnvironment = process.env,
  request: typeof fetch = fetch
): Promise<WhatsAppDeliveryResult> {
  const accessToken = env.WHATSAPP_ACCESS_TOKEN?.trim();
  const phoneNumberId = env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  const templateName = env.WHATSAPP_TEMPLATE_NAME?.trim();
  const templateLanguage = env.WHATSAPP_TEMPLATE_LANGUAGE?.trim() || 'en_US';
  const apiVersion = env.WHATSAPP_GRAPH_API_VERSION?.trim() || 'v27.0';
  if (!accessToken || !phoneNumberId || !templateName) return { status: 'not_configured' };
  if (!/^v\d+\.\d+$/.test(apiVersion) || !/^\d+$/.test(phoneNumberId)) {
    return { status: 'not_configured' };
  }

  const firstName = card.patientName.trim().split(/\s+/)[0] || 'there';
  const bodyParameters = [
    firstName,
    card.department,
    card.doctor,
    card.dateTime,
    card.token,
    card.prepNote.replace(/^Prep note:\s*/i, ''),
  ].map((text) => ({ type: 'text', text }));

  try {
    const response = await request(
      `https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: recipient.replace(/^\+/, ''),
          type: 'template',
          template: {
            name: templateName,
            language: { code: templateLanguage },
            components: [{ type: 'body', parameters: bodyParameters }],
          },
        }),
        signal: AbortSignal.timeout(10_000),
      }
    );
    if (!response.ok) return { status: 'failed' };
    const result = (await response.json()) as MetaSendResponse;
    const messageId = result.messages?.[0]?.id;
    return typeof messageId === 'string' && messageId
      ? { status: 'sent', messageId }
      : { status: 'failed' };
  } catch {
    return { status: 'failed' };
  }
}
