import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import { setDocRecord } from '../db/firestoreStore.ts';
import { NotificationLogDoc } from '../types/ats.ts';

export function escapeHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function isEmailTransportConfigured(): boolean {
  const smtpUser = process.env.SMTP_USER?.trim() || process.env.GMAIL_SMTP_USER?.trim();
  const smtpPass = process.env.SMTP_PASS?.trim() || process.env.GMAIL_APP_PASSWORD?.trim();
  return Boolean(smtpUser && smtpPass);
}

function extractFirstEmail(raw?: string): string {
  if (!raw) return '';
  const match = raw.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  return match ? match[0].trim() : '';
}

function extractEmailList(raw?: string): string[] {
  if (!raw) return [];
  const matches = raw.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [];
  return Array.from(new Set(matches.map((e) => e.trim().toLowerCase()).filter(Boolean)));
}

export async function dispatchTransactionalEmail(params: {
  to: string;
  template: string;
  subject: string;
  html: string;
  text?: string;
  relatedCollection?: string;
  relatedId?: string;
}): Promise<NotificationLogDoc & { deliveredExternally: boolean; deliveryProvider: string; deliveryError?: string }> {
  const logId = `notif-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const rawRecipient = (params.to || 'spana@phalabo.co.za, f.masingi@gmail.com').trim();
  const recipientList = extractEmailList(rawRecipient);
  const recipient = recipientList.length > 0 ? recipientList.join(', ') : 'spana@phalabo.co.za, f.masingi@gmail.com';

  const rawSmtpUser = process.env.SMTP_USER?.trim() || process.env.GMAIL_SMTP_USER?.trim() || '';
  const smtpUser = extractFirstEmail(rawSmtpUser) || rawSmtpUser;
  const smtpPass = process.env.SMTP_PASS?.trim() || process.env.GMAIL_APP_PASSWORD?.trim() || '';
  const smtpHost = process.env.SMTP_HOST?.trim() || (smtpUser && smtpPass ? 'mail.phalabo.co.za' : '');
  const smtpPort = Number(process.env.SMTP_PORT || 465);
  const rawFrom = process.env.SMTP_FROM?.trim();
  const fromEmailAddress = extractFirstEmail(rawFrom) || extractFirstEmail(smtpUser) || 'spana@phalabo.co.za';

  let status: NotificationLogDoc['status'] = 'queued';
  let deliveredExternally = false;
  let deliveryProvider = 'queued_no_smtp';
  let deliveryError: string | undefined;

  if (smtpHost && smtpUser && smtpPass) {
    try {
      const transporter = nodemailer.createTransport({
        host: smtpHost,
        port: Number.isFinite(smtpPort) ? smtpPort : 465,
        secure: smtpPort === 465,
        auth: {
          user: smtpUser,
          pass: smtpPass,
        },
      });

      const toAddresses = recipientList.length > 0 ? recipientList : ['spana@phalabo.co.za', 'f.masingi@gmail.com'];
      await transporter.sendMail({
        from: {
          name: 'Spana by Phalabo',
          address: fromEmailAddress,
        },
        to: toAddresses,
        envelope: {
          from: fromEmailAddress,
          to: toAddresses,
        },
        subject: params.subject,
        html: params.html,
        text: params.text,
      });

      status = 'sent';
      deliveredExternally = true;
      deliveryProvider = `smtp:${smtpHost}`;
    } catch (err: any) {
      status = 'failed';
      deliveryProvider = `smtp:${smtpHost}`;
      deliveryError = err?.message || 'SMTP send failed';
      console.warn('[EmailService] SMTP delivery error:', deliveryError);
    }
  }

  const record: NotificationLogDoc = {
    logId,
    recipientEmail: recipient,
    template: params.template.slice(0, 80),
    subject: params.subject,
    relatedCollection: params.relatedCollection,
    relatedId: params.relatedId,
    status,
    createdAt: new Date().toISOString(),
  };

  await setDocRecord('notification_logs', logId, record);
  return {
    ...record,
    deliveredExternally,
    deliveryProvider,
    deliveryError,
  };
}
