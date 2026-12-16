import { describe, expect, it } from "vitest";
import { en } from "./catalog/en.js";
import { vi } from "./catalog/vi.js";
import {
  AI_AGENT_DISPLAY_NAME_MAX,
  AI_AGENT_DISPLAY_NAME_MIN,
  AI_AGENT_ERROR_CODES,
  AI_AGENT_HANDLE_MAX,
  AI_AGENT_HANDLE_MIN,
  AI_AGENT_HANDLE_ROLE_MAX,
  AI_AGENTS_PAGE_MAX,
  isValidAiAgentDisplayName,
  isValidAiAgentHandle,
  MAX_AI_AGENTS_PER_OWNER,
  normalizeAiAgentDisplayName,
  normalizeAiAgentHandle,
  resolveEffectiveAgentProjectAccess,
  suggestAiAgentHandleFromDisplayName,
  suggestAiAgentHandlePrefix,
  validateAiAgentHandle,
  type AdminAiAgentListQuery,
  type AdminAiAgentListResponse,
} from "./aiAgent.js";
import type { ProjectRolePermissions } from "./projectPermissions.js";
import { DEFAULT_PROJECT_ACCESS_POLICIES } from "./testing.js";

describe("aiAgent contracts (TC01–TC08)", () => {
  it("exposes literal boundary constants from spec (L8)", () => {
    expect(AI_AGENT_HANDLE_MIN).toBe(4);
    expect(AI_AGENT_HANDLE_MAX).toBe(64);
    expect(AI_AGENT_DISPLAY_NAME_MIN).toBe(1);
    expect(AI_AGENT_DISPLAY_NAME_MAX).toBe(80);
    expect(MAX_AI_AGENTS_PER_OWNER).toBe(20);
    expect(AI_AGENTS_PAGE_MAX).toBe(100);
    expect(AI_AGENT_ERROR_CODES).toEqual({
      AGENT_HANDLE_INVALID: "AGENT_HANDLE_INVALID",
      AGENT_HANDLE_TAKEN: "AGENT_HANDLE_TAKEN",
      AGENT_QUOTA_EXCEEDED: "AGENT_QUOTA_EXCEEDED",
      AGENT_NOT_FOUND: "AGENT_NOT_FOUND",
      AGENT_SCOPE_EXCEEDS_OWNER_ROLE: "AGENT_SCOPE_EXCEEDS_OWNER_ROLE",
      AGENT_BLOCKED_BY_PROJECT_ADMIN: "AGENT_BLOCKED_BY_PROJECT_ADMIN",
      AGENT_DEACTIVATED_BY_ADMIN: "AGENT_DEACTIVATED_BY_ADMIN",
    });
  });

  it("admin hold copy (change 0005 contracts spec): error, owner badge and admin hold label exist in en and vi with matching placeholders", () => {
    const keys = [
      "errors.deactivatedByAdmin",
      "badge.adminHold",
      "admin.adminHold",
    ] as const;

    for (const key of keys) {
      const enText = en.aiAgent[key];
      expect(enText, `en catalog must define aiAgent:${key}`).toBeTypeOf(
        "string",
      );
      const viText = vi.aiAgent[key];
      expect(viText, `vi catalog must define aiAgent:${key}`).toBeTypeOf(
        "string",
      );
      const extract = (text: string) =>
        (text.match(/\{\{([^}]+)\}\}/g) ?? [])
          .map((m) => m.slice(2, -2).trim())
          .sort();
      expect(extract(viText)).toEqual(extract(enText));
    }

    expect(en.aiAgent["errors.deactivatedByAdmin"]).toBe(
      "This AI agent was deactivated by an Instance admin. Only an Instance admin can reactivate it.",
    );
  });

  it("TC02/TC03: defines cross-page admin looping query/response fields and bilingual looping error copy", () => {
    const query: AdminAiAgentListQuery = {
      looping: true,
    };
    const response: AdminAiAgentListResponse = {
      items: [],
      total: 0,
      page: 1,
      pageSize: 50,
      loopingCount: 0,
    };
    expect(query.looping).toBe(true);
    expect(response.loopingCount).toBe(0);
    expect(en.aiAgent["errors.loopingFilterInvalid"]).toBeTypeOf("string");
    expect(vi.aiAgent["errors.loopingFilterInvalid"]).toBeTypeOf("string");
  });

  it("TC12/TC13: en/vi AI agent copy parity for roles, Undo Toast, and projectsAddAriaLabel", () => {
    const keys = [
      "roleOption.viewer",
      "roleOption.commenter",
      "roleOption.contributor",
      "roleOption.admin",
      "undo.action",
      "toast.paused",
      "toast.resumed",
      "toast.scopeAdded",
      "toast.scopeRoleUpdated",
      "toast.scopeRemoved",
      "personal.projectsAddAriaLabel",
    ] as const;
    const placeholdersOf = (text: string) =>
      (text.match(/\{\{([^}]+)\}\}/g) ?? [])
        .map((match) => match.slice(2, -2).trim())
        .sort();

    for (const key of keys) {
      const enText = en.aiAgent[key];
      const viText = vi.aiAgent[key];
      expect(enText, `en catalog must define aiAgent:${key}`).toBeTypeOf(
        "string",
      );
      expect(viText, `vi catalog must define aiAgent:${key}`).toBeTypeOf(
        "string",
      );
      expect(
        placeholdersOf(viText),
        `placeholder parity for aiAgent:${key}`,
      ).toEqual(placeholdersOf(enText));
    }

    expect(en.aiAgent["personal.projectsAddAriaLabel"]).toBe(
      "Add @{{handle}} to {{project}}",
    );
    expect(vi.aiAgent["personal.projectsAddAriaLabel"]).toBe(
      "Thêm @{{handle}} vào {{project}}",
    );
  });

  it("TC01: normalizes and accepts minimum valid 4-character dot-separated handle", () => {
    const normalized = normalizeAiAgentHandle("  A.B1  ");
    expect(normalized).toBe("a.b1");
    expect(normalized.length).toBe(4);
    expect(isValidAiAgentHandle(normalized)).toBe(true);
    expect(validateAiAgentHandle("  A.B1  ")).toEqual({
      ok: true,
      handle: "a.b1",
    });
  });

  it("TC02: rejects 3-character handle below minimum length with AGENT_HANDLE_INVALID", () => {
    expect(isValidAiAgentHandle("a.b")).toBe(false);
    expect(validateAiAgentHandle("a.b")).toEqual({
      ok: false,
      code: "AGENT_HANDLE_INVALID",
    });
  });

  it("TC03: accepts maximum valid 64-character handle (31-char prefix + '.' + 32-char role)", () => {
    const prefix = `a${"b".repeat(30)}`; // 31 chars
    const role = `${"c".repeat(31)}1`; // 32 chars
    const handle64 = `${prefix}.${role}`;
    expect(handle64.length).toBe(64);
    expect(isValidAiAgentHandle(handle64)).toBe(true);
    expect(validateAiAgentHandle(handle64)).toEqual({
      ok: true,
      handle: handle64,
    });
  });

  it("TC04: rejects 65-character, dotless, consecutive-dot, and trailing-separator handles", () => {
    const handle65 = `a${"b".repeat(30)}.${"c".repeat(32)}1`;
    expect(handle65.length).toBe(65);

    const malformed = [
      handle65,
      "binhcoder",
      "binh..coder",
      "binh.co..der",
      "binh.coder-",
      "binh.coder_",
      "binh.coder.",
      "-binh.coder",
      "_binh.coder",
      ".binh.coder",
      "binh.-coder",
      "binh._coder",
      "Binh.Coder", // unnormalized uppercase must fail raw isValidAiAgentHandle
    ];

    for (const bad of malformed) {
      expect(isValidAiAgentHandle(bad), `Expected "${bad}" invalid`).toBe(
        false,
      );
    }

    for (const bad of [
      handle65,
      "binhcoder",
      "binh..coder",
      "binh.coder-",
      "binh.coder_",
      "binh.coder.",
    ]) {
      expect(validateAiAgentHandle(bad)).toEqual({
        ok: false,
        code: "AGENT_HANDLE_INVALID",
      });
    }
  });

  it("derives clean handle prefix suggestions from employee emails", () => {
    expect(suggestAiAgentHandlePrefix("binh@openplany.dev")).toBe("binh.");
    expect(suggestAiAgentHandlePrefix("binh.tran@openplany.dev")).toBe(
      "binh-tran.",
    );
    expect(suggestAiAgentHandlePrefix("  Bình.Trần+dev@co.com ")).toBe(
      "binh-tran-dev.",
    );
    expect(suggestAiAgentHandlePrefix("")).toBe("");
    expect(suggestAiAgentHandlePrefix(null)).toBe("");
  });

  it("TC05: accepts displayName at 1 and 80 characters after trimming", () => {
    expect(normalizeAiAgentDisplayName("  A  ")).toBe("A");
    expect(isValidAiAgentDisplayName("  A  ")).toBe(true);

    const eighty = `  ${"A".repeat(80)}  `;
    expect(normalizeAiAgentDisplayName(eighty).length).toBe(80);
    expect(isValidAiAgentDisplayName(eighty)).toBe(true);
  });

  it("TC06: rejects empty, 81-character, and control-character displayName values", () => {
    expect(isValidAiAgentDisplayName("   ")).toBe(false);
    expect(isValidAiAgentDisplayName("A".repeat(81))).toBe(false);
    expect(isValidAiAgentDisplayName("Binh\u0000Bot")).toBe(false);
    expect(isValidAiAgentDisplayName("Binh\nBot")).toBe(false);
    expect(isValidAiAgentDisplayName("Binh\u200BBot")).toBe(false);
  });

  it("TC07: clamps agent effective role to lower scopedRole using DB ProjectRolePermissions", () => {
    const customMatrix: ProjectRolePermissions = {
      admin: ["project.settings.update", "project.members.manage"],
      contributor: ["project.workitems.create", "project.comments.create"],
      commenter: ["project.comments.create", "project.reactions.create"],
      viewer: ["project.workitems.view"],
    };

    const access = resolveEffectiveAgentProjectAccess(
      {
        ownerWorkspaceRole: "admin",
        ownerAssignedRole: null,
        agentScopedRole: "commenter",
      },
      DEFAULT_PROJECT_ACCESS_POLICIES,
      customMatrix,
    );

    expect(access).toEqual({
      role: "commenter",
      permissions: customMatrix.commenter,
    });
  });

  it("TC08: dynamically clamps agent effective role when owner is demoted to viewer or removed", () => {
    const customMatrix: ProjectRolePermissions = {
      admin: ["project.settings.update"],
      contributor: ["project.workitems.create"],
      commenter: ["project.comments.create"],
      viewer: ["project.workitems.view"],
    };

    const clampedToViewer = resolveEffectiveAgentProjectAccess(
      {
        ownerWorkspaceRole: "member",
        ownerAssignedRole: "viewer",
        agentScopedRole: "contributor",
      },
      DEFAULT_PROJECT_ACCESS_POLICIES,
      customMatrix,
    );
    expect(clampedToViewer).toEqual({
      role: "viewer",
      permissions: customMatrix.viewer,
    });

    const ownerRemovedFromProject = resolveEffectiveAgentProjectAccess(
      {
        ownerWorkspaceRole: "member",
        ownerAssignedRole: null,
        agentScopedRole: "contributor",
      },
      DEFAULT_PROJECT_ACCESS_POLICIES,
      customMatrix,
    );
    expect(ownerRemovedFromProject).toBeNull();

    const ownerRemovedFromWorkspace = resolveEffectiveAgentProjectAccess(
      {
        ownerWorkspaceRole: null,
        ownerAssignedRole: "contributor",
        agentScopedRole: "contributor",
      },
      DEFAULT_PROJECT_ACCESS_POLICIES,
      customMatrix,
    );
    expect(ownerRemovedFromWorkspace).toBeNull();

    const scopeDisabled = resolveEffectiveAgentProjectAccess(
      {
        ownerWorkspaceRole: "admin",
        ownerAssignedRole: null,
        agentScopedRole: null,
      },
      DEFAULT_PROJECT_ACCESS_POLICIES,
      customMatrix,
    );
    expect(scopeDisabled).toBeNull();
  });
});

describe("suggestAiAgentHandleFromDisplayName (TC01–TC03)", () => {
  it("exposes literal AI_AGENT_HANDLE_ROLE_MAX = 32 (L8)", () => {
    expect(AI_AGENT_HANDLE_ROLE_MAX).toBe(32);
  });

  it("TC01: strips Vietnamese diacritics and symbols into a valid ASCII handle", () => {
    const handle = suggestAiAgentHandleFromDisplayName(
      "binh.tran@openplany.dev",
      "Đức — Kiểm thử & Review!",
    );
    expect(handle).toBe("binh-tran.duc-kiem-thu-review");
    expect(isValidAiAgentHandle(handle)).toBe(true);
  });

  it("TC02: keeps an exact 32-char slug and clamps a 41-char slug without trailing separators", () => {
    const exact = suggestAiAgentHandleFromDisplayName(
      "an@openplany.dev",
      "a".repeat(32),
    );
    expect(exact).toBe(`an.${"a".repeat(32)}`);
    expect(exact.split(".")[1]).toHaveLength(32);
    expect(isValidAiAgentHandle(exact)).toBe(true);

    const clamped = suggestAiAgentHandleFromDisplayName(
      "an@openplany.dev",
      "Claude Code trên MacBook Pro M3 Văn Phòng",
    );
    expect(clamped).toBe("an.claude-code-tren-macbook-pro-m3");
    const slug = clamped.split(".")[1]!;
    expect(slug.length).toBeLessThanOrEqual(32);
    expect(/[._-]$/.test(slug)).toBe(false);
    expect(isValidAiAgentHandle(clamped)).toBe(true);

    const maxPrefix = `${"a".repeat(31)}@openplany.dev`;
    const maxHandle = suggestAiAgentHandleFromDisplayName(
      maxPrefix,
      "b".repeat(40),
    );
    expect(maxHandle).toBe(`${"a".repeat(31)}.${"b".repeat(32)}`);
    expect(maxHandle.length).toBe(64);
    expect(isValidAiAgentHandle(maxHandle)).toBe(true);
  });

  it("TC03: falls back to the email handle prefix for empty, blank, and symbol-only names", () => {
    for (const input of ["", "   ", "---!@#---"]) {
      const handle = suggestAiAgentHandleFromDisplayName(
        "binh.tran@openplany.dev",
        input,
      );
      expect(handle, `input ${JSON.stringify(input)}`).toBe("binh-tran.");
      expect(handle.includes("..")).toBe(false);
      expect(/[._-]$/.test(handle.slice(0, -1))).toBe(false);
    }

    const shortPrefix = suggestAiAgentHandleFromDisplayName(
      "a@openplany.dev",
      "Bot",
    );
    expect(shortPrefix).toBe("a.bot");
    expect(isValidAiAgentHandle(shortPrefix)).toBe(true);
    expect(suggestAiAgentHandleFromDisplayName("a@openplany.dev", "---")).toBe(
      "a.",
    );
  });
});
