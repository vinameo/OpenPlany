import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AppUiProvider } from "@repo/ui";
import { Notifications, notifications } from "@mantine/notifications";
import type {
  ProjectAiAgentItemResponse,
  ProjectListItem,
} from "@repo/contracts";
import { createMemoryRouter } from "react-router";
import { RouterProvider } from "react-router/dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setLanguage } from "../../i18n";
import { appRoutes } from "../../routes";
import { makeSession } from "../../test/authFixtures";
import { apiError, jsonResponse, mockFetch } from "../../test/fetchMock";
import { AuthProvider } from "../auth/AuthProvider";
import { makeWorkspace } from "../workspaces/test/workspaceFixtures";

const acmeWorkspace = makeWorkspace({
  id: "ws-1",
  slug: "acme",
  name: "Acme Workspace",
  role: "member",
  permissions: ["workspace.members.view"],
});

const baseProject: ProjectListItem = {
  id: "p-ops",
  name: "Operations Hub",
  identifier: "OPS",
  description: "Operations project",
  icon: { name: "rocket", color: "#15AABF" },
  coverKey: "cover-01",
  createdAt: "2026-10-12T10:00:00.000Z",
  updatedAt: "2026-10-12T10:00:00.000Z",
  timezone: null,
  effectiveTimezone: "UTC",
  members: [],
  memberCount: 2,
  role: "viewer",
  permissions: ["project.members.view"],
};

const sampleScopedAgent: ProjectAiAgentItemResponse = {
  agentId: "agent-1",
  handle: "binh.coder-1",
  displayName: "Binh Coder 1",
  isAgentActive: true,
  isEnabled: true,
  scopedRole: "contributor",
  effectiveRole: "contributor",
  blockedAt: null,
  blockedById: null,
  lastSeenAt: null,
  loopAlert: null,
  owner: {
    id: "u-binh",
    displayName: "Binh Tran",
    email: "binh@openplany.dev",
    avatarUrl: null,
    isActive: true,
  },
  createdAt: "2026-12-10T00:00:00.000Z",
  updatedAt: "2026-12-10T00:00:00.000Z",
};

function renderProjectAiAgents(path = "/acme/projects/OPS/settings/ai-agents") {
  const router = createMemoryRouter(appRoutes, { initialEntries: [path] });
  render(
    <AppUiProvider>
      <Notifications />
      <AuthProvider>
        <RouterProvider router={router} />
      </AuthProvider>
    </AppUiProvider>,
  );
  return { router, user: userEvent.setup() };
}

afterEach(() => {
  cleanup();
  setLanguage("en");
  vi.unstubAllGlobals();
  notifications.clean();
});

describe("ProjectAiAgentsSettingsPage — TC31", () => {
  it("TC31 (Viewer): lists scoped AI agents, sponsor, and effective role with no Block/Unblock buttons when viewer lacks project.members.manage", async () => {
    mockFetch({
      "GET /api/auth/session": () => jsonResponse(200, makeSession()),
      "GET /api/workspaces": () =>
        jsonResponse(200, {
          workspaces: [acmeWorkspace],
          lastWorkspaceSlug: acmeWorkspace.slug,
        }),
      "GET /api/workspaces/acme": () => jsonResponse(200, acmeWorkspace),
      "GET /api/workspaces/acme/projects/OPS": () =>
        jsonResponse(200, { project: baseProject }),
      "GET /api/workspaces/acme/projects/OPS/ai-agents": () =>
        jsonResponse(200, { items: [sampleScopedAgent], total: 1 }),
    });

    renderProjectAiAgents();

    expect(await screen.findByText("@binh.coder-1")).toBeInTheDocument();
    expect(screen.getByText("BOT")).toBeInTheDocument();
    expect(screen.getByText("Binh Tran")).toBeInTheDocument();
    expect(screen.getByText("Contributor")).toBeInTheDocument();

    // Viewer lacks project.members.manage -> no Block or Unblock button rendered
    expect(
      screen.queryByRole("button", { name: /block/i }),
    ).not.toBeInTheDocument();
  });

  it("TC24/TC31: renders the Disabled by sponsor badge for a scope its owner turned off (isEnabled: false, unblocked)", async () => {
    const disabledByOwner: ProjectAiAgentItemResponse = {
      ...sampleScopedAgent,
      isEnabled: false,
      effectiveRole: null,
    };

    mockFetch({
      "GET /api/auth/session": () => jsonResponse(200, makeSession()),
      "GET /api/workspaces": () =>
        jsonResponse(200, {
          workspaces: [acmeWorkspace],
          lastWorkspaceSlug: acmeWorkspace.slug,
        }),
      "GET /api/workspaces/acme": () => jsonResponse(200, acmeWorkspace),
      "GET /api/workspaces/acme/projects/OPS": () =>
        jsonResponse(200, { project: baseProject }),
      "GET /api/workspaces/acme/projects/OPS/ai-agents": () =>
        jsonResponse(200, { items: [disabledByOwner], total: 1 }),
    });

    renderProjectAiAgents();

    expect(await screen.findByText("@binh.coder-1")).toBeInTheDocument();
    expect(await screen.findByText("Disabled by sponsor")).toBeInTheDocument();
    // A disabled scope cannot execute, so the role column shows the em dash
    expect(screen.getByText("—")).toBeInTheDocument();
  });

  it("TC31 (Project Admin): renders AI Agents sidebar link below Members and toggles Block / Unblock in 1 click", async () => {
    const adminProject: ProjectListItem = {
      ...baseProject,
      role: "admin",
      permissions: [
        "project.settings.view",
        "project.members.view",
        "project.members.manage",
      ],
    };

    let currentItem: ProjectAiAgentItemResponse = { ...sampleScopedAgent };

    mockFetch({
      "GET /api/auth/session": () => jsonResponse(200, makeSession()),
      "GET /api/workspaces": () =>
        jsonResponse(200, {
          workspaces: [acmeWorkspace],
          lastWorkspaceSlug: acmeWorkspace.slug,
        }),
      "GET /api/workspaces/acme": () => jsonResponse(200, acmeWorkspace),
      "GET /api/workspaces/acme/projects/OPS": () =>
        jsonResponse(200, { project: adminProject }),
      "GET /api/workspaces/acme/projects/OPS/ai-agents": () =>
        jsonResponse(200, { items: [currentItem], total: 1 }),
      "POST /api/workspaces/acme/projects/OPS/ai-agents/agent-1/block": () => {
        currentItem = {
          ...currentItem,
          effectiveRole: null,
          blockedAt: "2026-12-10T02:00:00.000Z",
          blockedById: "u-admin",
        };
        return jsonResponse(200, currentItem);
      },
      "DELETE /api/workspaces/acme/projects/OPS/ai-agents/agent-1/block":
        () => {
          currentItem = {
            ...currentItem,
            effectiveRole: "contributor",
            blockedAt: null,
            blockedById: null,
          };
          return jsonResponse(200, currentItem);
        },
    });

    const { user } = renderProjectAiAgents();

    // Sidebar has AI Agents link
    const aiAgentsLink = await screen.findByRole("link", { name: "AI Agents" });
    expect(aiAgentsLink).toHaveAttribute(
      "href",
      "/acme/projects/OPS/settings/ai-agents",
    );

    expect(await screen.findByText("@binh.coder-1")).toBeInTheDocument();

    // Block in 1 click
    const blockBtn = screen.getByRole("button", {
      name: "Block @binh.coder-1",
    });
    await user.click(blockBtn);

    expect(
      await screen.findByText("Blocked by Project Admin"),
    ).toBeInTheDocument();

    // Unblock in 1 click
    const unblockBtn = await screen.findByRole("button", {
      name: "Unblock @binh.coder-1",
    });
    await user.click(unblockBtn);

    expect(await screen.findByText("Active")).toBeInTheDocument();
    expect(
      await screen.findByRole("button", { name: "Block @binh.coder-1" }),
    ).toBeInTheDocument();
  });

  it("TC12/TC13 (Viewer): renders a 4-column list, omits hidden sponsor email with zero placeholder text, and hides Block/Unblock without project.members.manage", async () => {
    const hiddenEmailAgent: ProjectAiAgentItemResponse = {
      ...sampleScopedAgent,
      owner: { ...sampleScopedAgent.owner, email: null },
    };

    mockFetch({
      "GET /api/auth/session": () => jsonResponse(200, makeSession()),
      "GET /api/workspaces": () =>
        jsonResponse(200, {
          workspaces: [acmeWorkspace],
          lastWorkspaceSlug: acmeWorkspace.slug,
        }),
      "GET /api/workspaces/acme": () => jsonResponse(200, acmeWorkspace),
      "GET /api/workspaces/acme/projects/OPS": () =>
        jsonResponse(200, { project: baseProject }),
      "GET /api/workspaces/acme/projects/OPS/ai-agents": () =>
        jsonResponse(200, { items: [hiddenEmailAgent], total: 1 }),
    });

    renderProjectAiAgents();

    expect(await screen.findByText("@binh.coder-1")).toBeInTheDocument();
    const headers = screen
      .getAllByRole("columnheader")
      .map((th) => th.textContent?.trim());
    expect(headers).toEqual([
      "AI Agent",
      "Sponsoring Employee",
      "Effective Role",
      "Action",
    ]);
    expect(screen.getByText("Binh Tran")).toBeInTheDocument();
    expect(screen.queryByText("binh@openplany.dev")).not.toBeInTheDocument();
    expect(
      screen.queryByText(/hidden|private|restricted|unavailable/i),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /block/i }),
    ).not.toBeInTheDocument();
  });

  it("TC13 (Project Admin): shows sponsor email, blocks immediately, and Undo calls DELETE block", async () => {
    const adminProject: ProjectListItem = {
      ...baseProject,
      role: "admin",
      permissions: [
        "project.settings.view",
        "project.members.view",
        "project.members.manage",
      ],
    };
    let currentItem: ProjectAiAgentItemResponse = { ...sampleScopedAgent };
    const blockCalls: string[] = [];

    mockFetch({
      "GET /api/auth/session": () => jsonResponse(200, makeSession()),
      "GET /api/workspaces": () =>
        jsonResponse(200, {
          workspaces: [acmeWorkspace],
          lastWorkspaceSlug: acmeWorkspace.slug,
        }),
      "GET /api/workspaces/acme": () => jsonResponse(200, acmeWorkspace),
      "GET /api/workspaces/acme/projects/OPS": () =>
        jsonResponse(200, { project: adminProject }),
      "GET /api/workspaces/acme/projects/OPS/ai-agents": () =>
        jsonResponse(200, { items: [currentItem], total: 1 }),
      "POST /api/workspaces/acme/projects/OPS/ai-agents/agent-1/block": () => {
        blockCalls.push("POST");
        currentItem = {
          ...currentItem,
          effectiveRole: null,
          blockedAt: "2026-12-10T02:00:00.000Z",
          blockedById: "u-admin",
        };
        return jsonResponse(200, currentItem);
      },
      "DELETE /api/workspaces/acme/projects/OPS/ai-agents/agent-1/block":
        () => {
          blockCalls.push("DELETE");
          currentItem = {
            ...currentItem,
            effectiveRole: "contributor",
            blockedAt: null,
            blockedById: null,
          };
          return jsonResponse(200, currentItem);
        },
    });

    const { user } = renderProjectAiAgents();

    expect(await screen.findByText("binh@openplany.dev")).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Block @binh.coder-1" }),
    );
    expect(blockCalls).toEqual(["POST"]);
    expect(
      await screen.findByText("Blocked @binh.coder-1 in this project"),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("Blocked by Project Admin"),
    ).toBeInTheDocument();

    await user.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(blockCalls).toEqual(["POST", "DELETE"]));
    expect(
      await screen.findByRole("button", { name: "Block @binh.coder-1" }),
    ).toBeInTheDocument();
  });

  it("handles error + retry and empty states cleanly", async () => {
    let shouldFail = true;

    mockFetch({
      "GET /api/auth/session": () => jsonResponse(200, makeSession()),
      "GET /api/workspaces": () =>
        jsonResponse(200, {
          workspaces: [acmeWorkspace],
          lastWorkspaceSlug: acmeWorkspace.slug,
        }),
      "GET /api/workspaces/acme": () => jsonResponse(200, acmeWorkspace),
      "GET /api/workspaces/acme/projects/OPS": () =>
        jsonResponse(200, { project: baseProject }),
      "GET /api/workspaces/acme/projects/OPS/ai-agents": () => {
        if (shouldFail) {
          return apiError(500, "INTERNAL_ERROR", "db offline");
        }
        return jsonResponse(200, { items: [], total: 0 });
      },
    });

    const { user } = renderProjectAiAgents();

    expect(
      await screen.findByText("Couldn't load project AI agents."),
    ).toBeInTheDocument();

    shouldFail = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(
      await screen.findByText("No AI agents in this project"),
    ).toBeInTheDocument();
  });
});
