/* Sending email with Resend. Without RESEND_API_KEY everything else keeps working and what needs it says "unavailable". */

const key = (): string => (process.env.RESEND_API_KEY || '').trim();
export const emailAvailable = (): boolean => Boolean(key());

/** Where links in emails lead. APP_URL lets the dev backend point to a local app. */
export const appUrl = (): string => (process.env.APP_URL || 'https://app.getberuang.com').trim().replace(/\/+$/, '');
const sender = (): string => (process.env.RESEND_FROM || 'beRuang <hello@getberuang.com>').trim();

export const escapeHtml = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** The look all emails share. `body` and `note` are HTML, the rest is plain text. */
export const emailPage = (lang: string, title: string, body: string, button: string, link: string, note: string): string =>
  `<!doctype html><html lang="${lang}"><body style="margin:0;background:#FAF7F0;font-family:Arial,sans-serif;color:#16161A">
<div style="max-width:480px;margin:0 auto;padding:40px 24px">
<p style="margin:0 0 28px;font-size:20px;font-weight:bold">beRuang</p>
<h1 style="margin:0 0 12px;font-size:24px;line-height:1.3">${escapeHtml(title)}</h1>
${body}
<a href="${escapeHtml(link)}" style="display:inline-block;padding:14px 22px;background:#16161A;color:#FAF7F0;border-radius:12px;font-size:16px;font-weight:bold;text-decoration:none">${button}</a>
<p style="margin:28px 0 0;font-size:14px;line-height:1.5;color:#5A5A62">${note}</p>
</div></body></html>`;

/** Null when it was sent. Otherwise what went wrong, without any address, and whether trying again can help. */
export async function sendMail(to: string, mail: { subject: string; html: string; text: string }): Promise<{ problem: string; retry: boolean } | null> {
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: sender(), to: [to], ...mail }),
    });
    return res.ok ? null : { problem: `HTTP ${res.status}`, retry: res.status === 429 || res.status >= 500 };
  } catch {
    return { problem: 'network error', retry: true };
  }
}
