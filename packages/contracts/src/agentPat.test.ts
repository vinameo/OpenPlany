import { describe, expect, it } from "vitest";
import { en } from "./catalog/en.js";
import { vi } from "./catalog/vi.js";
import {
  AGENT_PAT_ERROR_CODES,
  buildOpenPlanyMcpConfigSnippet,
  isValidAgentPatName,
  isValidPatAdminSearchPrefix,
  isValidPatExpiresInDays,
  normalizeAgentPatName,
  PAT_ADMIN_SEARCH_LIMIT,
  PAT_ADMIN_SEARCH_PREFIX_MIN,
  PAT_ADMIN_SEARCH_PREFIX_PATTERN,
  PAT_EXPIRING_SOON_DAYS,
  PAT_EXPIRES_DAYS_DEFAULT,
  PAT_EXPIRES_DAYS_MAX,
  PAT_EXPIRES_DAYS_MIN,
  PAT_EXPIRES_PRESETS,
  PAT_MAX_ACTIVE_PER_AGENT,
  PAT_NAME_MAX,
  PAT_NAME_MIN,
  PAT_PREFIX,
  PAT_RAW_LENGTH,
  PAT_RAW_PATTERN,
  PAT_TOKEN_PREFIX_LENGTH,
} from "./agentPat.js";

/** `{{placeholder}}` names inside a catalog message, sorted for comparison. */
function placeholdersOf(text: string): string[] {
  return (text.match(/\{\{([^}]+)\}\}/g) ?? [])
    .map((match) => match.slice(2, -2).trim())
    .sort();
}

/**
 * A raw `op_pat_` token: `PAT_PREFIX` + 43 base64url secret chars, exactly
 * `PAT_RAW_LENGTH` long with a `PAT_TOKEN_PREFIX_LENGTH`-char display prefix.
 */
function rawPatToken(secret: string): string {
  return PAT_PREFIX + secret;
}

describe("agentPat contracts (T01: TC01–TC05)", () => {
  it("exposes literal PAT constants, patterns, and error codes from the spec (L8)", () => {
    expect(PAT_PREFIX).toBe("op_pat_");
    expect(PAT_RAW_LENGTH).toBe(50);
    expect(PAT_TOKEN_PREFIX_LENGTH).toBe(15);
    expect(PAT_NAME_MIN).toBe(1);
    expect(PAT_NAME_MAX).toBe(100);
    expect(PAT_EXPIRES_DAYS_MIN).toBe(1);
    expect(PAT_EXPIRES_DAYS_MAX).toBe(365);
    expect(PAT_EXPIRES_DAYS_DEFAULT).toBe(90);
    expect(PAT_EXPIRES_PRESETS).toEqual([30, 60, 90, 180, 365]);
    expect(PAT_MAX_ACTIVE_PER_AGENT).toBe(2);
    expect(PAT_ADMIN_SEARCH_PREFIX_MIN).toBe(10);
    expect(PAT_ADMIN_SEARCH_LIMIT).toBe(25);
    expect(PAT_EXPIRING_SOON_DAYS).toBe(7);
    expect(AGENT_PAT_ERROR_CODES).toEqual({
      PAT_ACTIVE_LIMIT_REACHED: "PAT_ACTIVE_LIMIT_REACHED",
      AGENT_INACTIVE: "AGENT_INACTIVE",
      PAT_NOT_FOUND: "PAT_NOT_FOUND",
      PAT_PREFIX_QUERY_TOO_SHORT: "PAT_PREFIX_QUERY_TOO_SHORT",
    });

    // Raw token shape: `op_pat_` + exactly 43 base64url chars (L10 both sides).
    const valid43 = rawPatToken("a".repeat(43));
    expect(valid43).toHaveLength(PAT_RAW_LENGTH);
    expect(PAT_RAW_PATTERN.test(valid43)).toBe(true);
    expect(PAT_RAW_PATTERN.test(rawPatToken("a".repeat(42)))).toBe(false);
    expect(PAT_RAW_PATTERN.test(rawPatToken("a".repeat(44)))).toBe(false);
    expect(PAT_RAW_PATTERN.test(rawPatToken("a".repeat(43) + "!"))).toBe(false);

    // A display prefix is the first 15 chars of the raw token.
    expect(valid43.slice(0, PAT_TOKEN_PREFIX_LENGTH)).toBe("op_pat_aaaaaaaa");
  });

  it("TC01: accepts PAT name at 1 and 100 characters after trimming", () => {
    expect(normalizeAgentPatName("  M  ")).toBe("M");
    expect(isValidAgentPatName("M")).toBe(true);
    expect(isValidAgentPatName("  M  ")).toBe(true);

    const padded100 = `  ${"M".repeat(100)}  `;
    expect(normalizeAgentPatName(padded100)).toHaveLength(100);
    expect(isValidAgentPatName(padded100)).toBe(true);
    expect(isValidAgentPatName("MacBook M3")).toBe(true);
  });

  it("TC02: rejects whitespace-only, 101-character, and control-character PAT names", () => {
    expect(isValidAgentPatName("   ")).toBe(false);
    expect(isValidAgentPatName("")).toBe(false);
    expect(isValidAgentPatName("M".repeat(101))).toBe(false);
    expect(isValidAgentPatName("Mac\u0000Book")).toBe(false);
    expect(isValidAgentPatName("Mac\nBook")).toBe(false);
    expect(isValidAgentPatName("Mac\u200BBook")).toBe(false);
  });

  it("TC03: accepts expiresInDays 1, 90, and 365 while rejecting 0, -1, 1.5, null, and 366 (L10)", () => {
    expect(isValidPatExpiresInDays(1)).toBe(true);
    expect(isValidPatExpiresInDays(90)).toBe(true);
    expect(isValidPatExpiresInDays(PAT_EXPIRES_DAYS_DEFAULT)).toBe(true);
    expect(isValidPatExpiresInDays(365)).toBe(true);

    expect(isValidPatExpiresInDays(0)).toBe(false);
    expect(isValidPatExpiresInDays(-1)).toBe(false);
    expect(isValidPatExpiresInDays(1.5)).toBe(false);
    expect(isValidPatExpiresInDays(366)).toBe(false);
    expect(isValidPatExpiresInDays(null)).toBe(false);
    expect(isValidPatExpiresInDays(undefined)).toBe(false);
    expect(isValidPatExpiresInDays(NaN)).toBe(false);
    expect(isValidPatExpiresInDays("90")).toBe(false);

    // Every web-form preset stays inside the accepted range.
    for (const preset of PAT_EXPIRES_PRESETS) {
      expect(
        isValidPatExpiresInDays(preset),
        `preset ${preset} must be valid`,
      ).toBe(true);
    }
  });

  it("accepts 10..15-char admin search prefixes and rejects shorter, longer, or malformed ones (L10)", () => {
    expect(PAT_ADMIN_SEARCH_PREFIX_PATTERN.test("op_pat_7f_")).toBe(true);
    expect(isValidPatAdminSearchPrefix("op_pat_7f_")).toBe(true);
    expect(isValidPatAdminSearchPrefix("op_pat_" + "a".repeat(8))).toBe(true);

    expect(isValidPatAdminSearchPrefix("op_pat_7f")).toBe(false); // 9 chars
    expect(isValidPatAdminSearchPrefix("op_pat_" + "a".repeat(9))).toBe(false); // 16 chars
    expect(isValidPatAdminSearchPrefix("op_pat_7f!")).toBe(false);
    expect(isValidPatAdminSearchPrefix("xp_pat_7f_")).toBe(false);
    expect(isValidPatAdminSearchPrefix("")).toBe(false);
  });

  it("TC04: builds a valid Remote HTTP MCP JSON snippet targeting <origin>/api/mcp", () => {
    const rawToken = rawPatToken("a".repeat(43));
    const snippet = buildOpenPlanyMcpConfigSnippet(
      "https://plan.company.vn/",
      rawToken,
    );

    const parsed = JSON.parse(snippet) as {
      mcpServers: {
        openplany: {
          type: string;
          url: string;
          headers: { Authorization: string };
        };
      };
    };
    expect(parsed.mcpServers.openplany.type).toBe("http");
    expect(parsed.mcpServers.openplany.url).toBe(
      "https://plan.company.vn/api/mcp",
    );
    expect(parsed.mcpServers.openplany.headers.Authorization).toBe(
      `Bearer ${rawToken}`,
    );

    // Origins without a trailing slash produce the same URL.
    expect(
      buildOpenPlanyMcpConfigSnippet("https://plan.company.vn", rawToken),
    ).toBe(snippet);

    // Deterministic output for identical inputs.
    expect(
      buildOpenPlanyMcpConfigSnippet("https://plan.company.vn/", rawToken),
    ).toBe(snippet);
  });

  it("TC04: JSON.stringify escapes hostile origins and tokens without breaking the snippet (L6)", () => {
    const hostileOrigin = `https://plan.example.com/"</script>&\\`;
    const hostileToken = 'op_pat_"\\</script>&'; // hostile data, never a real op_pat_ shape
    const hostile = buildOpenPlanyMcpConfigSnippet(hostileOrigin, hostileToken);

    // The emitted text is still valid JSON that round-trips the hostile values.
    const parsed = JSON.parse(hostile) as {
      mcpServers: {
        openplany: { url: string; headers: { Authorization: string } };
      };
    };
    expect(parsed.mcpServers.openplany.url).toBe(`${hostileOrigin}/api/mcp`);
    expect(parsed.mcpServers.openplany.headers.Authorization).toBe(
      `Bearer ${hostileToken}`,
    );

    // Quotes and backslashes from the data never appear raw in the JSON text.
    expect(hostile).toContain('\\"');
    expect(hostile).toContain("\\\\");
  });

  it("TC05: bilingual PAT catalog parity — every en key exists in vi with matching placeholders", () => {
    const enAgentPat = en.agentPat;
    const viAgentPat = vi.agentPat as Record<string, string>;
    const enKeys = Object.keys(enAgentPat);
    expect(enKeys.length).toBeGreaterThan(0);

    for (const key of enKeys) {
      // English plural `_one` keys are covered by the required vi `_other` form.
      const viKey = /_(one|other)$/.test(key)
        ? key.replace(/_(one|other)$/, "_other")
        : key;
      const viText = viAgentPat[viKey];
      expect(viText, `vi catalog must define agentPat:${viKey}`).toBeTypeOf(
        "string",
      );
      expect(placeholdersOf(viText)).toEqual(
        placeholdersOf(enAgentPat[key as keyof typeof enAgentPat]),
      );
    }
  });

  it('TC05: vi PAT copy addresses the user as "bạn" and preserves CONTEXT.md glossary terms', () => {
    const viAgentPat = vi.agentPat;

    // Vietnamese politely addresses the reader as "bạn".
    for (const key of [
      "panel.createDisabledMax",
      "modal.reauthDescription",
      "errors.activeLimitReached",
      "errors.currentPasswordRequired",
      "errors.tooManyPasswordAttempts_other",
    ] as const) {
      expect(
        viAgentPat[key].toLowerCase(),
        `vi agentPat:${key} must address the user as "bạn"`,
      ).toContain("bạn");
    }

    // CONTEXT.md English terms stay verbatim in vi (Re-authentication,
    // Instance admin, OpenPlany).
    expect(viAgentPat["modal.reauthTitle"]).toBe("Re-authentication");
    expect(viAgentPat["panel.revokedByAdmin"]).toContain("Instance admin");
    expect(viAgentPat["panel.emptyDescription"]).toContain("OpenPlany");
    expect(viAgentPat["modal.oneTimeWarning"]).toContain("OpenPlany");

    // CONTEXT.md maps "Account menu" to "Menu tài khoản" in vi; the AI Agents
    // surface the PAT panels mount into keeps that glossary treatment.
    expect(en.aiAgent["project.emptyDescription"]).toContain("Account menu");
    expect(vi.aiAgent["project.emptyDescription"]).toContain("Menu tài khoản");
  });

  it("TC05: en PAT copy keeps the design-fixed literal labels (L8)", () => {
    expect(en.agentPat["panel.title"]).toBe("Computer Connection Keys");
    expect(en.agentPat["modal.copyMcpButton"]).toBe(
      "Copy MCP configuration (JSON)",
    );
    expect(en.agentPat["modal.rawToggle"]).toBe("Or view raw op_pat_ key");
    expect(en.agentPat["modal.copyRawButton"]).toBe("Copy raw key");
    expect(en.agentPat["panel.archivedToggle_other"]).toBe(
      "View {{count}} archived keys",
    );
    expect(en.agentPat["revoke.title"]).toBe('Revoke key "{{name}}"?');
    expect(en.agentPat["revoke.keep"]).toBe("Keep");
    expect(en.agentPat["revoke.confirm"]).toBe("Revoke key");
    expect(en.agentPat["admin.leakedTitle"]).toBe("Leaked key match");
    expect(en.agentPat["admin.emergencyRevokeButton"]).toBe("Emergency Revoke");
    expect(en.agentPat["modal.reauthTitle"]).toBe("Re-authentication");
  });
});
