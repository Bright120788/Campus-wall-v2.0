import { config } from './config.js';

export async function sendVerificationCode({ to, code, purpose, expiresMinutes = 10 }) {
  if (!config.mail.available) throw new Error('Mail delivery is unavailable');

  if (!config.isProduction && config.mail.mode === 'console') {
    console.info(`[mail:console] to=${to} purpose=${purpose} code=${code}`);
    return { delivered: false, console: true };
  }

  const subject =
    purpose === 'register' ? '十一校园墙 · 注册邮箱验证' : '十一校园墙 · 登录验证码';
  const text = `你的验证码是 ${code}，${expiresMinutes} 分钟内有效。如非本人操作，请忽略本邮件。`;
  const headers = { 'content-type': 'application/json' };
  if (config.mail.webhookToken) headers.authorization = `Bearer ${config.mail.webhookToken}`;

  try {
    const response = await fetch(config.mail.webhookUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({ to, subject, text, code, purpose }),
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    // Never log response content, which may contain the verification code or personal data.
    await response.body?.cancel();
    if (!response.ok) throw new Error('Mail webhook did not accept the request');
    return { delivered: true };
  } catch {
    throw new Error('Mail webhook delivery failed');
  }
}
