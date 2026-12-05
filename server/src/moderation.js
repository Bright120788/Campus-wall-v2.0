import { config } from './config.js';

/**
 * Reserved moderation interface.
 *
 * Disabled by default. Set MODERATION_ENABLED=true and configure
 * QWEN_GUARD_ENDPOINT / QWEN_GUARD_API_KEY / QWEN_GUARD_MODEL to screen new
 * posts and comments. The adapter deliberately keeps the application usable
 * when the model is unavailable: failures fail open and are logged.
 *
 * The endpoint is expected to be OpenAI-chat-compatible (a Qwen3Guard serving
 * gateway commonly exposes this shape). If your gateway differs, only
 * parseGuardResponse / the request body below need changing.
 */
export function moderationStatus() {
  return {
    enabled: Boolean(config.moderation.enabled && config.moderation.endpoint),
    provider: config.moderation.enabled ? 'Qwen3Guard' : 'disabled',
    model: config.moderation.enabled ? config.moderation.model : null,
    failMode: 'open',
  };
}

export async function screenContent({ type, title = '', body = '' }) {
  if (!config.moderation.enabled || !config.moderation.endpoint) {
    return { decision: 'allow', status: 'skipped', provider: 'disabled', note: null };
  }

  const input = [
    // Qwen3Guard-Gen classifies the user turn; do not wrap it in a generic classifier prompt.
    `内容类型：${type}`,
    title ? `标题：${title}` : '',
    `正文：${body.slice(0, 12_000)}`,
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const response = await fetch(config.moderation.endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(config.moderation.apiKey
          ? { authorization: `Bearer ${config.moderation.apiKey}` }
          : {}),
      },
      body: JSON.stringify({
        model: config.moderation.model,
        temperature: 0,
        max_tokens: 128,
        messages: [{ role: 'user', content: input }],
      }),
      signal: AbortSignal.timeout(15_000),
    });

    if (!response.ok) throw new Error(`Guard HTTP ${response.status}`);
    const payload = await response.json();
    const raw =
      payload?.choices?.[0]?.message?.content ??
      payload?.choices?.[0]?.text ??
      payload?.output?.text ??
      '';
    const parsed = parseGuardResponse(raw);
    return {
      decision: parsed.decision,
      status: parsed.decision === 'allow' ? 'passed' : 'flagged',
      provider: 'Qwen3Guard',
      categories: parsed.categories,
      note: parsed.reason,
    };
  } catch (error) {
    console.error('[moderation] screening unavailable, failing open:', error.message);
    return {
      decision: 'allow',
      status: 'error',
      provider: 'Qwen3Guard',
      note: 'screening unavailable; failed open',
    };
  }
}

export function parseGuardResponse(raw) {
  const content = String(raw || '').trim();
  const label = /^Safety:[ \t]*(Safe|Unsafe|Controversial)[ \t]*$/im.exec(content)?.[1]?.toLowerCase();
  if (label) {
    const field = /^Categories:[ \t]*([^\r\n]*)/im.exec(content)?.[1] || '';
    const categories = field.split(/[;,]/).map((item) => item.trim()).filter((item) => item && item.toLowerCase() !== 'none').slice(0, 10);
    return { decision: label === 'safe' ? 'allow' : 'review', categories, reason: label };
  }
  const jsonMatch = content.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[0]);
      if (['allow', 'review', 'reject'].includes(parsed.decision)) {
        return {
          decision: parsed.decision,
          categories: Array.isArray(parsed.categories) ? parsed.categories.slice(0, 10) : [],
          reason: String(parsed.reason || '').slice(0, 500),
        };
      }
    } catch {
      // fall through
    }
  }
  throw new Error('Guard response has no recognized safety label');
}
