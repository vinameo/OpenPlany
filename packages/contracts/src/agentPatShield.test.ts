import { describe, expect, it } from "vitest";
import { en } from "./catalog/en.js";
import { vi } from "./catalog/vi.js";
import {
  PAT_ACTIVE_RECENT_SECONDS,
  PAT_AUTH_CACHE_TTL_SECONDS,
  PAT_HEARTBEAT_FLUSH_SECONDS,
  PAT_LOOP_COOLDOWN_SECONDS,
  PAT_LOOP_ERROR_THRESHOLD,
  PAT_LOOP_WINDOW_SECONDS,
  PAT_RATE_LIMIT_PER_MINUTE,
  PAT_SHIELD_ERROR_CODES,
  type AgentActivityTelemetry,
  type PatLoopAlert,
} from "./agentPatShield.js";

function placeholdersOf(text: string): string[] {
  return (text.match(/\{\{([^}]+)\}\}/g) ?? [])
    .map((match) => match.slice(2, -2).trim())
    .sort();
}

describe("agentPatShield contracts (T01: TC01)", () => {
  it("TC01: exposes the exact PAT shield numeric literals from the spec (L8)", () => {
    expect(PAT_AUTH_CACHE_TTL_SECONDS).toBe(300);
    expect(PAT_RATE_LIMIT_PER_MINUTE).toBe(120);
    expect(PAT_HEARTBEAT_FLUSH_SECONDS).toBe(60);
    expect(PAT_ACTIVE_RECENT_SECONDS).toBe(120);
    expect(PAT_LOOP_ERROR_THRESHOLD).toBe(5);
    expect(PAT_LOOP_WINDOW_SECONDS).toBe(15);
    expect(PAT_LOOP_COOLDOWN_SECONDS).toBe(60);
  });

  it("TC01: exposes the literal shield error codes", () => {
    expect(PAT_SHIELD_ERROR_CODES).toEqual({
      AGENT_TOKEN_NOT_ALLOWED: "AGENT_TOKEN_NOT_ALLOWED",
      PAT_RATE_LIMITED: "PAT_RATE_LIMITED",
      AGENT_LOOP_DETECTED: "AGENT_LOOP_DETECTED",
    });
  });

  it("TC01: telemetry DTO types carry lastSeenAt and loopAlert", () => {
    const alert: PatLoopAlert = {
      patId: "pat-1",
      tokenPrefix: "op_pat_abc1234",
      errorCode: "VALIDATION_ERROR",
      route: "/workspaces/:slug/projects/:identifier/work-items",
      trippedAt: "2026-12-15T10:00:00.000Z",
    };
    const telemetry: AgentActivityTelemetry = {
      lastSeenAt: "2026-12-15T09:59:00.000Z",
      loopAlert: alert,
    };
    expect(telemetry.lastSeenAt).toBe("2026-12-15T09:59:00.000Z");
    expect(telemetry.loopAlert).toEqual(alert);
  });

  it("TC01: en/vi agentPat catalogs define shield errors, heartbeat states and loop-alert labels with matching placeholders", () => {
    const enEntries = en.agentPat as Record<string, string>;
    const viEntries = vi.agentPat as Record<string, string>;
    const shieldKeys = [
      "errors.agentTokenNotAllowed",
      "errors.patRateLimited",
      "errors.agentLoopDetected",
      "activity.connected",
      "activity.connectedTooltip",
      "activity.lastSeen",
      "activity.neverConnected",
      "loopAlert.title",
      "loopAlert.description",
      "loopAlert.revokeFailingKey",
      "loopAlert.technicalDetails",
      "loopAlert.rowPill",
      "loopAlert.loopCheckNeeded",
      "loopAlert.tokenPrefixLabel",
      "loopAlert.errorCodeLabel",
      "loopAlert.routeLabel",
      "loopAlert.trippedAtLabel",
      "loopAlert.tokenPrefixTooltip",
      "loopAlert.operationalAttentionTooltip",
      "admin.loopingFilter",
      "admin.loopingFilterAriaLabel",
    ];

    for (const key of shieldKeys) {
      expect(enEntries[key], `en.agentPat:${key}`).toBeTypeOf("string");
      expect(viEntries[key], `vi.agentPat:${key}`).toBeTypeOf("string");
      expect(
        placeholdersOf(viEntries[key]!),
        `placeholder parity for agentPat:${key}`,
      ).toEqual(placeholdersOf(enEntries[key]!));
    }

    // Design-fixed English labels (L8).
    expect(enEntries["activity.connected"]).toBe("Connected");
    expect(enEntries["activity.neverConnected"]).toBe("Never connected");
    expect(enEntries["loopAlert.title"]).toBe(
      "AI Agent is stuck in a failing request loop",
    );
    expect(enEntries["loopAlert.technicalDetails"]).toBe("Technical details");
    expect(enEntries["loopAlert.revokeFailingKey"]).toBe("Revoke failing key");
    expect(enEntries["loopAlert.rowPill"]).toBe("Looping");
    expect(enEntries["loopAlert.loopCheckNeeded"]).toBe("Loop check needed");
    expect(enEntries["admin.loopingFilter"]).toBe("Looping ({{count}})");

    // Vietnamese copy addresses the user as "bạn" and keeps design labels.
    for (const key of [
      "errors.agentTokenNotAllowed",
      "errors.patRateLimited",
      "errors.agentLoopDetected",
      "loopAlert.description",
    ] as const) {
      expect(
        viEntries[key]!.toLowerCase(),
        `vi.agentPat:${key} must address the user as "bạn"`,
      ).toContain("bạn");
    }
    expect(viEntries["activity.connected"]).toBe("Đang kết nối");
    expect(viEntries["loopAlert.title"]).toBe(
      "AI Agent đang bị kẹt vòng lặp gọi lỗi",
    );
  });

  it("TC13: operationalAttentionTooltip describes only loop-check attention in en and vi", () => {
    const enText = (en.agentPat as Record<string, string>)[
      "loopAlert.operationalAttentionTooltip"
    ];
    const viText = (vi.agentPat as Record<string, string>)[
      "loopAlert.operationalAttentionTooltip"
    ];
    expect(enText).toBe("AI agents that need a loop check");
    expect(viText).toBe("Số AI Agent cần kiểm tra vòng lặp");
    expect(enText?.toLowerCase()).not.toContain("paused");
    expect(viText?.toLowerCase()).not.toContain("tạm dừng");
  });
});
