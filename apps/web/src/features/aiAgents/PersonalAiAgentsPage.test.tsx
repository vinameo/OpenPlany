import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AppUiProvider } from "@repo/ui";
import type {
  AgentProjectScopeItemResponse,
  MyAiAgentResponse,
  ProjectRole,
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
          deactivatedByAdmin: false,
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
          deactivatedByAdmin: false,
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
      deactivatedByAdmin: false,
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

  it("R1.3, R1.4, R1.6: resets transient scope error & draft role when switching agents (with aria-pressed) and surfaces server VALIDATION_ERROR field messages", async () => {
    const binhSession = makeSession({
      user: {
        ...makeSession().user,
        id: "u-binh",
        email: "binh@openplany.dev",
        displayName: "Binh",
      },
    });

    const agentOne: MyAiAgentResponse = {
      id: "agent-1",
      handle: "binh.coder-1",
      displayName: "Binh Coder 1",
      isActive: true,
      deactivatedByAdmin: false,
      enabledProjectCount: 0,
      createdAt: "2026-12-10T00:00:00.000Z",
      updatedAt: "2026-12-10T00:00:00.000Z",
    };
    const agentTwo: MyAiAgentResponse = {
      id: "agent-2",
      handle: "binh.reviewer-2",
      displayName: "Binh Reviewer 2",
      isActive: true,
      deactivatedByAdmin: false,
      enabledProjectCount: 0,
      createdAt: "2026-12-10T00:01:00.000Z",
      updatedAt: "2026-12-10T00:01:00.000Z",
    };

    const unenabledScope: AgentProjectScopeItemResponse = {
      projectId: "proj-ops",
      projectIdentifier: "OPS",
      projectName: "Operations Hub",
      workspaceId: "ws-1",
      workspaceSlug: "acme",
      workspaceName: "Acme Workspace",
      ownerEffectiveRole: "contributor",
      isEnabled: false,
      scopedRole: null,
      effectiveRole: null,
      blockedAt: null,
    };

    mockFetch({
      "GET /api/auth/session": () => jsonResponse(200, binhSession),
      "GET /api/workspaces": () =>
        jsonResponse(200, {
          workspaces: [workspaceMock],
          lastWorkspaceSlug: workspaceMock.slug,
        }),
      "GET /api/users/me/ai-agents": () =>
        jsonResponse(200, { items: [agentOne, agentTwo], maxQuota: 20 }),
      "GET /api/users/me/ai-agents/agent-1/project-scopes": () =>
        jsonResponse(200, { items: [unenabledScope] }),
      "GET /api/users/me/ai-agents/agent-2/project-scopes": () =>
        jsonResponse(200, { items: [unenabledScope] }),
      "PUT /api/users/me/ai-agents/agent-1/project-scopes/proj-ops": () =>
        apiError(
          422,
          "AGENT_SCOPE_EXCEEDS_OWNER_ROLE",
          "ignored raw backend string",
        ),
      "POST /api/users/me/ai-agents": () =>
        apiError(400, "VALIDATION_ERROR", "Validation failed", {
          fields: {
            displayName: "Server-localized displayName length error",
          },
        }),
    });

    const { user } = renderAppAt("/ai-agents");

    const agentOneBtn = await screen.findByRole("button", {
      name: /@binh\.coder-1/i,
    });
    const agentTwoBtn = screen.getByRole("button", {
      name: /@binh\.reviewer-2/i,
    });

    // R1.6: aria-pressed reflects active selection
    expect(agentOneBtn).toHaveAttribute("aria-pressed", "true");
    expect(agentTwoBtn).toHaveAttribute("aria-pressed", "false");

    // Pick draft role "viewer" and trigger a scope error on agent-1
    const roleSelect = await screen.findByLabelText("Agent role in OPS");
    expect(roleSelect).toHaveValue("contributor");
    await user.selectOptions(roleSelect, "viewer");
    expect(roleSelect).toHaveValue("viewer");

    const toggleOne = screen.getByRole("switch", {
      name: "Allow @binh.coder-1 in OPS",
    });
    await user.click(toggleOne);

    expect(
      await screen.findByText(
        "You can't grant an AI agent a higher role than your own project role.",
      ),
    ).toBeInTheDocument();

    // R1.3: Switching to agent-2 remounts AgentProjectScopesPanel via key={selectedAgent.id}, clearing draftRole and scopeError
    await user.click(agentTwoBtn);
    expect(agentOneBtn).toHaveAttribute("aria-pressed", "false");
    expect(agentTwoBtn).toHaveAttribute("aria-pressed", "true");

    expect(
      await screen.findByRole("heading", {
        name: "Project access for @binh.reviewer-2",
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(
        "You can't grant an AI agent a higher role than your own project role.",
      ),
    ).not.toBeInTheDocument();
    expect(screen.getByLabelText("Agent role in OPS")).toHaveValue(
      "contributor",
    );

    // R1.4: VALIDATION_ERROR surfaces server-localized err.fields.displayName message
    await user.type(screen.getByLabelText("Handle"), "triage-3");
    await user.type(screen.getByLabelText("Display name"), "Valid Local Name");
    await user.click(screen.getByRole("button", { name: "Create AI agent" }));

    expect(
      await screen.findByText("Server-localized displayName length error"),
    ).toBeInTheDocument();
  });

  it("R2.1 (TC29): enabling a disabled scope with a stale persisted role applies the drafted role without an intermediate stale-role write", async () => {
    const binhSession = makeSession({
      user: {
        ...makeSession().user,
        id: "u-binh",
        email: "binh@openplany.dev",
        displayName: "Binh",
      },
    });

    const existingAgent: MyAiAgentResponse = {
      id: "agent-1",
      handle: "binh.coder-1",
      displayName: "Binh Coder 1",
      isActive: true,
      deactivatedByAdmin: false,
      enabledProjectCount: 0,
      createdAt: "2026-12-10T00:00:00.000Z",
      updatedAt: "2026-12-10T00:00:00.000Z",
    };

    // The scope was previously enabled at "contributor", then disabled:
    // the persisted row still carries that stale role.
    let scope: AgentProjectScopeItemResponse = {
      projectId: "proj-ops",
      projectIdentifier: "OPS",
      projectName: "Operations Hub",
      workspaceId: "ws-1",
      workspaceSlug: "acme",
      workspaceName: "Acme Workspace",
      ownerEffectiveRole: "contributor",
      isEnabled: false,
      scopedRole: "contributor",
      effectiveRole: null,
      blockedAt: null,
    };

    const upsertBodies: { scopedRole: ProjectRole }[] = [];

    mockFetch({
      "GET /api/auth/session": () => jsonResponse(200, binhSession),
      "GET /api/workspaces": () =>
        jsonResponse(200, {
          workspaces: [workspaceMock],
          lastWorkspaceSlug: workspaceMock.slug,
        }),
      "GET /api/users/me/ai-agents": () =>
        jsonResponse(200, { items: [existingAgent], maxQuota: 20 }),
      "GET /api/users/me/ai-agents/agent-1/project-scopes": () =>
        jsonResponse(200, { items: [scope] }),
      "PUT /api/users/me/ai-agents/agent-1/project-scopes/proj-ops": (init) => {
        const body = JSON.parse(String(init?.body)) as {
          scopedRole: ProjectRole;
        };
        upsertBodies.push(body);
        scope = {
          ...scope,
          isEnabled: true,
          scopedRole: body.scopedRole,
          effectiveRole: body.scopedRole,
        };
        return jsonResponse(200, scope);
      },
    });

    const { user } = renderAppAt("/ai-agents");

    // The disabled scope shows the stale persisted role.
    const roleSelect = await screen.findByLabelText("Agent role in OPS");
    expect(roleSelect).toHaveValue("contributor");

    // Drafting a lower role keeps it visible — no revert to the stale role —
    // and persists nothing while the scope stays disabled.
    await user.selectOptions(roleSelect, "viewer");
    expect(roleSelect).toHaveValue("viewer");
    expect(upsertBodies).toEqual([]);

    // Enabling sends exactly one upsert carrying the drafted role — never the
    // stale "contributor" write in between.
    await user.click(
      screen.getByRole("switch", { name: "Allow @binh.coder-1 in OPS" }),
    );

    expect(await screen.findByText("Effective: Viewer")).toBeInTheDocument();
    expect(upsertBodies).toEqual([{ scopedRole: "viewer" }]);
  });

  it("TC11: owner sees a held agent — reactivation control disabled with the admin-hold badge", async () => {
    const binhSession = makeSession({
      user: {
        ...makeSession().user,
        id: "u-binh",
        email: "binh@openplany.dev",
        displayName: "Binh",
      },
    });

    const heldAgent: MyAiAgentResponse = {
      id: "agent-held",
      handle: "binh.coder-1",
      displayName: "Binh Coder 1",
      isActive: false,
      deactivatedByAdmin: true,
      enabledProjectCount: 0,
      createdAt: "2026-12-10T00:00:00.000Z",
      updatedAt: "2026-12-14T09:30:00.000Z",
    };

    mockFetch({
      "GET /api/auth/session": () => jsonResponse(200, binhSession),
      "GET /api/users/me/ai-agents": () =>
        jsonResponse(200, { items: [heldAgent], maxQuota: 20 }),
      "GET /api/users/me/ai-agents/agent-held/project-scopes": () =>
        jsonResponse(200, { items: [] }),
    });

    renderAppAt("/ai-agents");

    expect(await screen.findByText("@binh.coder-1")).toBeInTheDocument();

    // The badge explains why reactivation is unavailable
    expect(
      await screen.findByText("Deactivated by Instance admin"),
    ).toBeInTheDocument();

    // The control that would reactivate the agent is disabled
    const activeSwitch = screen.getByRole("switch", {
      name: "Enable binh.coder-1",
    });
    expect(activeSwitch).toBeDisabled();
    expect(activeSwitch).not.toBeChecked();
  });

  it("TC11: stale view — reactivation returns 403 AGENT_DEACTIVATED_BY_ADMIN, page maps err.code and refreshes the agent", async () => {
    const binhSession = makeSession({
      user: {
        ...makeSession().user,
        id: "u-binh",
        email: "binh@openplany.dev",
        displayName: "Binh",
      },
    });

    // Stale view: the owner paused the agent before the admin hold landed,
    // so the loaded row doesn't know about the hold yet.
    let held = false;
    const agent: MyAiAgentResponse = {
      id: "agent-stale",
      handle: "binh.coder-1",
      displayName: "Binh Coder 1",
      isActive: false,
      deactivatedByAdmin: false,
      enabledProjectCount: 0,
      createdAt: "2026-12-10T00:00:00.000Z",
      updatedAt: "2026-12-10T00:00:00.000Z",
    };

    mockFetch({
      "GET /api/auth/session": () => jsonResponse(200, binhSession),
      "GET /api/users/me/ai-agents": () =>
        jsonResponse(200, {
          items: [{ ...agent, deactivatedByAdmin: held }],
          maxQuota: 20,
        }),
      "GET /api/users/me/ai-agents/agent-stale/project-scopes": () =>
        jsonResponse(200, { items: [] }),
      "PATCH /api/users/me/ai-agents/agent-stale": () => {
        // The server knows about the hold even though the view was stale
        held = true;
        return apiError(
          403,
          "AGENT_DEACTIVATED_BY_ADMIN",
          "raw backend string ignored",
        );
      },
    });

    const { user } = renderAppAt("/ai-agents");

    // The stale view still offers reactivation
    const activeSwitch = await screen.findByRole("switch", {
      name: "Enable binh.coder-1",
    });
    expect(activeSwitch).toBeEnabled();
    await user.click(activeSwitch);

    // The specific message is chosen by err.code, never err.message
    expect(
      await screen.findByText(
        "This AI agent was deactivated by an Instance admin. Only an Instance admin can reactivate it.",
      ),
    ).toBeInTheDocument();

    // The agent is refreshed: the hold badge appears and the control disables
    expect(
      await screen.findByText("Deactivated by Instance admin"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("switch", { name: "Enable binh.coder-1" }),
    ).toBeDisabled();
  });
});
