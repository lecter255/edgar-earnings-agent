import Anthropic from "@anthropic-ai/sdk";
import { expect, test } from "vitest";
import { isOutOfCredit } from "../src/agent/anthropic.ts";
import { allowanceAt } from "../src/worker/allowance.ts";

test("one amount lasts until testing ends, and then each day has its own", () => {
  const testing = allowanceAt(new Date("2026-12-27T10:00:00Z"), "10");
  expect(testing).toMatchObject({ usd: 20, visitorShare: 1 });
  // Midnight UTC doesn't refill it.
  expect(allowanceAt(new Date("2026-12-29T03:59:59Z"), "10").period).toBe(testing.period);
  expect(allowanceAt(new Date("2026-12-29T04:00:00Z"), "10")).toMatchObject({
    period: "2026-12-29",
    usd: 10,
    ends: "2026-12-30T00:00:00.000Z",
    visitorShare: 0.5,
  });
  expect(allowanceAt(new Date("2026-12-30T04:00:00Z"), "3")).toMatchObject({ period: "2026-12-30", usd: 3 });
});

test("a setting of 0 turns live runs off, also while testing", () => {
  expect(allowanceAt(new Date("2026-12-27T10:00:00Z"), "0").usd).toBe(0);
  expect(allowanceAt(new Date("2027-01-02T10:00:00Z"), "0").usd).toBe(0);
});

test("tells an empty balance from a passing problem", () => {
  const refused = (status: number, type: string, message: string) =>
    isOutOfCredit(
      Anthropic.APIError.generate(status, { type: "error", error: { type, message } }, undefined, new Headers()),
    );
  // As written in Anthropic's docs on spending limits.
  expect(refused(400, "invalid_request_error", "You have reached your specified workspace API usage limits.")).toBe(
    true,
  );
  expect(refused(400, "invalid_request_error", "Your credit balance is too low to access the API.")).toBe(true);
  expect(refused(429, "rate_limit_error", "You have reached your API usage limits: your organization")).toBe(true);
  expect(refused(402, "billing_error", "Payment problem")).toBe(true);
  expect(refused(429, "rate_limit_error", "This request would exceed your rate limit")).toBe(false);
  expect(refused(400, "invalid_request_error", "messages: at least one message is required")).toBe(false);
  expect(refused(529, "overloaded_error", "Overloaded")).toBe(false);
  expect(isOutOfCredit(new Error("usage limits"))).toBe(false);
});
