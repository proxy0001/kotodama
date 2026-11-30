// docs/02 §5.4 — per-model options must never send what a model rejects
import { describe, expect, it } from "vitest";
import { anthropicOptions, DEFAULT_MODEL, supportsWebSearch } from "../src/worker/ai/models";

describe("model options", () => {
  it("default model is Haiku 5.5", () => expect(DEFAULT_MODEL).toBe("claude-haiku-5-5"));
  it("Haiku: no fallbacks, no web search", () => {
    expect(anthropicOptions("claude-haiku-5-5", undefined)).toEqual({ effort: "low", thinking: { type: "adaptive" } });
    expect(supportsWebSearch("claude-haiku-5-5")).toBe(false);
  });
  it("Sonnet / Opus keep fallbacks and web search", () => {
    for (const m of ["claude-sonnet-5-5", "claude-opus-5-5"]) {
      expect(anthropicOptions(m, "medium")).toEqual({ effort: "medium", thinking: { type: "adaptive" }, fallbacks: "default" });
      expect(supportsWebSearch(m)).toBe(true);
    }
  });
});
