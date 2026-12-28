import { config } from '../config.ts';
import { logger } from './logger.ts';

export async function sendEmail(to: string, subject: string, text: string): Promise<void> {
  if (!config.email.resendApiKey) {
    logger.info('email (no provider configured)', { to, subject, text });
    return;
  }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.email.resendApiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: config.email.from, to, subject, text }),
  });
  if (!res.ok) logger.warn('email send failed', { to, status: res.status });
}
