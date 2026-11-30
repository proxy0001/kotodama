// docs/01 §7.6 — failed AI turns must say why
import { APICallError, RetryError } from "ai";
import { describe, expect, it } from "vitest";
import { CHAT_ERRORS, isRetryableChatError } from "../src/shared/types";
import { chatErrorText, classifyChatError } from "../src/worker/ai/errors";

const apiErr = (statusCode: number, type: string, message: string) =>
  new APICallError({
    message,
    url: "https://api.anthropic.com/v1/messages",
    requestBodyValues: {},
    statusCode,
    responseBody: JSON.stringify({ type: "error", error: { type, message } }),
  });

describe("chat error classification", () => {
  it("credit balance too low → credit (the real message Anthropic sends)", () => {
    const e = apiErr(400, "invalid_request_error", "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.");
    expect(classifyChatError(e)).toBe("credit");
    expect(chatErrorText(e)).toContain("儲值");
  });
  it("bad key → auth", () => expect(classifyChatError(apiErr(401, "authentication_error", "invalid x-api-key"))).toBe("auth"));
  it("429 → rate_limit, even wrapped in a RetryError", () => {
    const inner = apiErr(429, "rate_limit_error", "Number of request tokens has exceeded your per-minute rate limit");
    const wrapped = new RetryError({ message: "Failed after 3 attempts", reason: "maxRetriesExceeded", errors: [inner, inner, inner] });
    expect(classifyChatError(wrapped)).toBe("rate_limit");
  });
  it("529 overloaded → overloaded", () => expect(classifyChatError(apiErr(529, "overloaded_error", "Overloaded"))).toBe("overloaded"));
  it("anything else → unknown", () => {
    expect(classifyChatError(new Error("socket hang up"))).toBe("unknown");
    expect(classifyChatError(undefined)).toBe("unknown");
  });
  it("only transient errors offer a retry", () => {
    expect(isRetryableChatError(CHAT_ERRORS.credit.text)).toBe(false);
    expect(isRetryableChatError(CHAT_ERRORS.daily_limit.text)).toBe(false);
    expect(isRetryableChatError(CHAT_ERRORS.overloaded.text)).toBe(true);
  });
});
