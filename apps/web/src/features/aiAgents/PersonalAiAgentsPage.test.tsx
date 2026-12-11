import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AppUiProvider } from "@repo/ui";
import type {
  AgentProjectScopeItemResponse,
  MyAiAgentResponse,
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

const workspaceMock = makeWorkspace({
  id: "ws-1",
  slug: "acme",
  name: "Acme Workspace",
  role: "member",
  permissions: ["workspace.members.view"],
});

function renderAppAt(initialPath: string) {
  const router = createMemoryRouter(appRoutes, {
    initialEntries: [initialPath],
  });
  render(
    <AppUiProvider>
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
});

describe("PersonalAiAgentsPage (/ai-agents) — TC29 & TC30", () => {
  it("TC29 (en): navigates via Account menu -> AI Agents, pre-fills handle prefix from email, disables submit while in flight, clamps ceiling roles <= owner's effective role, and updates caches", async () => {
    const binhSession = makeSession({
      user: {
        ...makeSession().user,
        id: "u-binh",
        email: "binh.tran@openplany.dev",
        displayName: "Binh Tran",
      },
    });

    let agents: MyAiAgentResponse[] = [];
    let scopes: AgentProjectScopeItemResponse[] = [
      {
        projectId: "proj-ops",
        projectIdentifier: "OPS",
        projectName: "Operations Hub",
        workspaceId: "ws-1",
        workspaceSlug: "acme",
        workspaceName: "Acme Workspace",
        ownerEffectiveRole: "commenter",
        isEnabled: false,
        scopedRole: null,
        effectiveRole: null,
        blockedAt: null,
      },
    ];

    let resolveCreate!: (res: Response) => void;

    mockFetch({
      "GET /api/auth/session": () => jsonResponse(200, binhSession),
      "GET /api/workspaces": () =>
        jsonResponse(200, {
          workspaces: [workspaceMock],
          lastWorkspaceSlug: workspaceMock.slug,
        }),
      "GET /api/workspaces/acme": () => jsonResponse(200, workspaceMock),
      "GET /api/workspaces/acme/projects": () =>
        jsonResponse(200, { projects: [], total: 0 }),
      "GET /api/users/me/ai-agents": () =>
        jsonResponse(200, { items: agents, maxQuota: 20 }),
      "POST /api/users/me/ai-agents": (init) => {
        const body = JSON.parse(String(init?.body)) as {
          handle: string;
          displayName: string;
        };
        const created: MyAiAgentResponse = {
          id: "agent-1",
          handle: body.handle,
          displayName: body.displayName,
          isActive: true,
          enabledProjectCount: 0,
          createdAt: "2026-12-10T00:00:00.000Z",
          updatedAt: "2026-12-10T00:00:00.000Z",
        };
        agents = [created];
        return new Promise<Response>((resolve) => {
          resolveCreate = () => resolve(jsonResponse(201, created));
        });
      },
      "GET /api/users/me/ai-agents/agent-1/project-scopes": () =>
        jsonResponse(200, { items: scopes }),
      "PUT /api/users/me/ai-agents/agent-1/project-scopes/proj-ops": (init) => {
        const body = JSON.parse(String(init?.body)) as {
          scopedRole: "commenter" | "viewer";
        };
        const updated: AgentProjectScopeItemResponse = {
          ...scopes[0]!,
          isEnabled: true,
          scopedRole: body.scopedRole,
          effectiveRole: body.scopedRole,
        };
        scopes = [updated];
        agents = [{ ...agents[0]!, enabledProjectCount: 1 }];
        return jsonResponse(200, updated);
      },
    });

    const { router, user } = renderAppAt("/acme");

    // Wait for WorkspaceChrome to finish mounting after WorkspaceLayout resolves
    await screen.findByRole("button", {
      name: "Switch workspace – Acme Workspace",
    });

    const accountButton = await screen.findByRole("button", {
      name: "Account menu – Binh Tran",
    });
    await user.click(accountButton);

    const aiAgentsMenuItem = await screen.findByRole("menuitem", {
      name: "AI Agents",
    });
    await user.click(aiAgentsMenuItem);

    expect(router.state.location.pathname).toBe("/ai-agents");
    expect(
      await screen.findByRole("heading", { level: 1, name: "AI Agents" }),
    ).toBeInTheDocument();

    // Empty state shown initially
    expect(await screen.findByText("No AI agents yet")).toBeInTheDocument();

    // Handle pre-populated with "binh-tran."
    const handleInput = screen.getByLabelText("Handle");
    expect(handleInput).toHaveValue("binh-tran.");

    const displayNameInput = screen.getByLabelText("Display name");
    await user.type(displayNameInput, "Binh Coder 1");
    await user.type(handleInput, "coder-1");
    expect(handleInput).toHaveValue("binh-tran.coder-1");

    const submitButton = screen.getByRole("button", {
      name: "Create AI agent",
    });
    await user.click(submitButton);

    // Submit button disables while request is in flight
    await waitFor(() => {
      expect(submitButton).toBeDisabled();
    });

    resolveCreate(new Response());

    // Created agent renders @binh-tran.coder-1 with BOT badge
    expect(await screen.findByText("@binh-tran.coder-1")).toBeInTheDocument();
    expect(screen.getByText("BOT")).toBeInTheDocument();

    // Ceiling role dropdown for OPS disables roles above Commenter (Project Admin & Contributor)
    const roleSelect = await screen.findByLabelText("Agent role in OPS");
    const adminOption = within(roleSelect).getByRole("option", {
      name: "Project Admin",
    });
    const contributorOption = within(roleSelect).getByRole("option", {
      name: "Contributor",
    });
    const commenterOption = within(roleSelect).getByRole("option", {
      name: "Commenter",
    });
    const viewerOption = within(roleSelect).getByRole("option", {
      name: "Viewer",
    });

    expect(adminOption).toBeDisabled();
    expect(contributorOption).toBeDisabled();
    expect(commenterOption).toBeEnabled();
    expect(viewerOption).toBeEnabled();

    // Enable project OPS
    const scopeSwitch = screen.getByRole("switch", {
      name: "Allow @binh-tran.coder-1 in OPS",
    });
    await user.click(scopeSwitch);

    expect(await screen.findByText("Effective: Commenter")).toBeInTheDocument();
    expect(await screen.findByText("1 active project")).toBeInTheDocument();
  });

  it("TC29 (vi): renders Personal AI Agents page and creates an agent in Vietnamese", async () => {
    setLanguage("vi");
    const binhSession = makeSession({
      user: {
        ...makeSession().user,
        id: "u-binh",
        email: "binh.tran@openplany.dev",
        displayName: "Bình Trần",
      },
    });

    let agents: MyAiAgentResponse[] = [];

    mockFetch({
      "GET /api/auth/session": () => jsonResponse(200, binhSession),
      "GET /api/workspaces": () =>
        jsonResponse(200, {
          workspaces: [workspaceMock],
          lastWorkspaceSlug: workspaceMock.slug,
        }),
      "GET /api/users/me/ai-agents": () =>
        jsonResponse(200, { items: agents, maxQuota: 20 }),
      "POST /api/users/me/ai-agents": (init) => {
        const body = JSON.parse(String(init?.body)) as {
          handle: string;
          displayName: string;
        };
        const created: MyAiAgentResponse = {
          id: "agent-vi",
          handle: body.handle,
          displayName: body.displayName,
          isActive: true,
          enabledProjectCount: 0,
          createdAt: "2026-12-10T00:00:00.000Z",
          updatedAt: "2026-12-10T00:00:00.000Z",
        };
        agents = [created];
        return jsonResponse(201, created);
      },
      "GET /api/users/me/ai-agents/agent-vi/project-scopes": () =>
        jsonResponse(200, { items: [] }),
    });

    const { user } = renderAppAt("/ai-agents");

    expect(
      await screen.findByText("Bạn chưa có AI Agent nào"),
    ).toBeInTheDocument();

    const handleInput = screen.getByLabelText("Handle");
    expect(handleInput).toHaveValue("binh-tran.");

    await user.type(screen.getByLabelText("Tên hiển thị"), "Bình Coder 1");
    await user.type(handleInput, "coder-1");
    await user.click(screen.getByRole("button", { name: "Tạo AI Agent" }));

    expect(await screen.findByText("@binh-tran.coder-1")).toBeInTheDocument();
    expect(screen.getByText("BOT")).toBeInTheDocument();
  });

  it("TC30: renders load error with retry, blocked project scope badge with disabled toggle, and branches form errors strictly on err.code", async () => {
    const binhSession = makeSession({
      user: {
        ...makeSession().user,
        id: "u-binh",
        email: "binh@openplany.dev",
        displayName: "Binh",
      },
    });

    let shouldFailList = true;
    let nextCreateCode: "AGENT_HANDLE_TAKEN" | "AGENT_QUOTA_EXCEEDED" =
      "AGENT_HANDLE_TAKEN";

    const existingAgent: MyAiAgentResponse = {
      id: "agent-existing",
      handle: "binh.reviewer",
      displayName: "Binh Reviewer",
      isActive: true,
      enabledProjectCount: 0,
      createdAt: "2026-12-10T00:00:00.000Z",
      updatedAt: "2026-12-10T00:00:00.000Z",
    };

    const blockedScope: AgentProjectScopeItemResponse = {
      projectId: "proj-ops",
      projectIdentifier: "OPS",
      projectName: "Operations Hub",
      workspaceId: "ws-1",
      workspaceSlug: "acme",
      workspaceName: "Acme Workspace",
      ownerEffectiveRole: "contributor",
      isEnabled: true,
      scopedRole: "contributor",
      effectiveRole: null,
      blockedAt: "2026-12-10T01:00:00.000Z",
    };

    mockFetch({
      "GET /api/auth/session": () => jsonResponse(200, binhSession),
      "GET /api/workspaces": () =>
        jsonResponse(200, {
          workspaces: [workspaceMock],
          lastWorkspaceSlug: workspaceMock.slug,
        }),
      "GET /api/users/me/ai-agents": () => {
        if (shouldFailList) {
          return apiError(500, "INTERNAL_ERROR", "server exploded");
        }
        return jsonResponse(200, { items: [existingAgent], maxQuota: 20 });
      },
      "GET /api/users/me/ai-agents/agent-existing/project-scopes": () =>
        jsonResponse(200, { items: [blockedScope] }),
      "POST /api/users/me/ai-agents": () =>
        // Even if err.message contains unrelated text, UI must branch on err.code (L18)
        apiError(409, nextCreateCode, "raw backend string ignored"),
    });

    const { user } = renderAppAt("/ai-agents");

    // 1. Query error state renders retry action (S1)
    expect(
      await screen.findByText("Couldn't load your AI agents."),
    ).toBeInTheDocument();

    shouldFailList = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));

    // 2. Populated state + blocked scope row renders disabled toggle and "Blocked by Project Admin" badge
    expect(await screen.findByText("@binh.reviewer")).toBeInTheDocument();
    expect(
      await screen.findByText("Blocked by Project Admin"),
    ).toBeInTheDocument();

    const blockedToggle = screen.getByRole("switch", {
      name: "Allow @binh.reviewer in OPS",
    });
    expect(blockedToggle).toBeDisabled();
    expect(screen.getByLabelText("Agent role in OPS")).toBeDisabled();

    // 3. AGENT_HANDLE_TAKEN maps strictly by err.code
    const handleInput = screen.getByLabelText("Handle");
    const displayNameInput = screen.getByLabelText("Display name");
    await user.type(displayNameInput, "Binh Coder");
    await user.type(handleInput, "coder-1");
    await user.click(screen.getByRole("button", { name: "Create AI agent" }));

    expect(
      await screen.findByText(
        "This @handle is already taken. Choose another one.",
      ),
    ).toBeInTheDocument();

    // 4. AGENT_QUOTA_EXCEEDED maps strictly by err.code
    nextCreateCode = "AGENT_QUOTA_EXCEEDED";
    await user.type(handleInput, "2");
    await user.click(screen.getByRole("button", { name: "Create AI agent" }));

    expect(
      await screen.findByText("You've reached the limit of 20 AI agents."),
    ).toBeInTheDocument();
  });
});
