// Per-model differences, so switching CLAUDE_MODEL never needs a code change (docs/02 §5.4, 03 §9).

export const DEFAULT_MODEL = "claude-haiku-5-5";

const isHaiku = (model: string) => model.startsWith("claude-haiku");

/** server-side refusal fallback (`fallbacks: "default"`) — not available on Haiku */
export const supportsFallbacks = (model: string) => !isHaiku(model);

/** Anthropic web_search_2026* server tool — not available on Haiku */
export const supportsWebSearch = (model: string) => !isHaiku(model);

export function anthropicOptions(model: string, effort: string | undefined) {
  return {
    effort: (effort || "low") as "low" | "medium" | "high" | "xhigh" | "max",
    thinking: { type: "adaptive" as const },
    ...(supportsFallbacks(model) ? { fallbacks: "default" as const } : {}),
  };
}
