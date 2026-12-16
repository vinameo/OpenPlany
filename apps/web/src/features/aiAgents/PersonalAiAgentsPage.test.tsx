import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AppUiProvider } from "@repo/ui";
import { Notifications, notifications } from "@mantine/notifications";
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

const acmeWorkspace = makeWorkspace({
  id: "ws-1",
  slug: "acme",
  name: "Acme Workspace",
  role: "member",
  permissions: ["workspace.members.view"],
});

function makeAgent(
  overrides: Partial<MyAiAgentResponse> = {},
): MyAiAgentResponse {
  return {
    id: "agent-1",
    handle: "binh.coder-1",
    displayName: "Binh Coder 1",
    isActive: true,
    deactivatedByAdmin: false,
    enabledProjectCount: 0,
    activeTokenCount: 0,
    lastSeenAt: null,
    loopAlert: null,
    createdAt: "2026-12-10T00:00:00.000Z",
    updatedAt: "2026-12-10T00:00:00.000Z",
    ...overrides,
  };
}

function makeScope(
  overrides: Partial<AgentProjectScopeItemResponse> = {},
): AgentProjectScopeItemResponse {
  return {
    projectId: "proj-web",
    projectIdentifier: "WEB",
    projectName: "Web App",
    workspaceId: "ws-1",
    workspaceSlug: "acme",
    workspaceName: "Acme Workspace",
    ownerEffectiveRole: "admin",
    isEnabled: true,
    scopedRole: "contributor",
    effectiveRole: "contributor",
    blockedAt: null,
    ...overrides,
  };
}

function renderAppAt(initialPath: string, withNotifications = false) {
  const router = createMemoryRouter(appRoutes, {
    initialEntries: [initialPath],
  });
  render(
    <AppUiProvider>
      {withNotifications && <Notifications />}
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
  vi.restoreAllMocks();
  notifications.clean();
});

describe("PersonalAiAgentsPage (/ai-agents) — refined UI", () => {
  it("TC05 (en): renders App Shell, 3-stat strip, calm 2-column grid, loading, empty, error retry, and populated states", async () => {
    const binhSession = makeSession({
      user: {
        ...makeSession().user,
        id: "u-binh",
        email: "binh.tran@openplany.dev",
        displayName: "Binh Tran",
      },
    });
    const studioWorkspace = makeWorkspace({
      id: "ws-2",
      slug: "studio",
      name: "Studio",
      role: "member",
      permissions: [],
    });

    const agents: MyAiAgentResponse[] = [
      makeAgent({
        id: "agent-1",
        handle: "binh.coder-1",
        displayName: "Coder One",
        activeTokenCount: 1,
      }),
      makeAgent({
        id: "agent-2",
        handle: "binh.coder-2",
        displayName: "Coder Two",
        isActive: true,
        activeTokenCount: 2,
      }),
      makeAgent({
        id: "agent-3",
        handle: "binh.reviewer",
        displayName: "Reviewer",
        isActive: false,
      }),
    ];
    let failList = true;

    mockFetch({
      "GET /api/auth/session": () => jsonResponse(200, binhSession),
      "GET /api/workspaces": () =>
        jsonResponse(200, {
          workspaces: [acmeWorkspace, studioWorkspace],
          lastWorkspaceSlug: "acme",
        }),
      "GET /api/users/me/ai-agents": () => {
        if (failList) return apiError(500, "INTERNAL_ERROR", "boom");
        return jsonResponse(200, { items: agents, maxQuota: 20 });
      },
    });

    const { user } = renderAppAt("/ai-agents");

    // Error state + App Shell + back link to last active workspace
    expect(
      await screen.findByRole("button", {
        name: "Switch workspace – Acme Workspace",
      }),
    ).toBeInTheDocument();
    const backLinks = screen.getAllByRole("link", {
      name: "Back to workspace",
    });
    expect(backLinks.length).toBeGreaterThan(0);
    for (const link of backLinks) {
      expect(link).toHaveAttribute("href", "/acme");
    }
    expect(
      await screen.findByText("Couldn't load your AI agents."),
    ).toBeInTheDocument();
    expect(screen.getByText("Active AI Agents")).toBeInTheDocument();
    expect(screen.getByText("Computer Connection Keys")).toBeInTheDocument();
    expect(screen.getByText("Operational Status")).toBeInTheDocument();

    failList = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByText("2 / 3 · Max 20")).toBeInTheDocument();
    expect(screen.getByText("Coder One")).toBeInTheDocument();
    expect(screen.getByText("Coder Two")).toBeInTheDocument();
    expect(screen.getByText("Reviewer")).toBeInTheDocument();
    // List View wiring: activeTokenCount feeds the 3-stat strip and the
    // per-agent summary cards (1 + 2 + 0 = 3 active keys).
    expect(screen.getByText("3 active keys")).toBeInTheDocument();
    expect(
      screen.getByText("0 active projects · 1 connection key"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("0 active projects · 2 connection keys"),
    ).toBeInTheDocument();
    // Calm cards: no repeated BOT or green Active badges on active cards
    expect(screen.queryByText("BOT")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Active", { exact: true }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("Inactive")).toBeInTheDocument();
    // Quick-add dashed card while below quota
    expect(
      screen.getByRole("button", { name: "Add new AI Agent" }),
    ).toBeInTheDocument();
  });

  it("TC05 (en): renders loading state and centered empty welcome card", async () => {
    const binhSession = makeSession({
      user: {
        ...makeSession().user,
        id: "u-binh",
        email: "binh@openplany.dev",
        displayName: "Binh",
      },
    });
    let resolveAgents!: (response: Response) => void;

    mockFetch({
      "GET /api/auth/session": () => jsonResponse(200, binhSession),
      "GET /api/workspaces": () =>
        jsonResponse(200, {
          workspaces: [acmeWorkspace],
          lastWorkspaceSlug: "acme",
        }),
      "GET /api/users/me/ai-agents": () =>
        new Promise<Response>((resolve) => {
          resolveAgents = resolve;
        }),
    });

    renderAppAt("/ai-agents");

    expect(
      await screen.findByRole("status", { name: "Loading your AI agents…" }),
    ).toBeInTheDocument();

    resolveAgents(jsonResponse(200, { items: [], maxQuota: 20 }));
    expect(await screen.findByText("No AI agents yet")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Add AI Agent" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Create AI agent" }),
    ).toBeInTheDocument();
  });

  it("TC05 (vi): renders Personal AI Agents page in Vietnamese", async () => {
    setLanguage("vi");
    const binhSession = makeSession({
      user: {
        ...makeSession().user,
        id: "u-binh",
        email: "binh.tran@openplany.dev",
        displayName: "Bình Trần",
      },
    });

    mockFetch({
      "GET /api/auth/session": () => jsonResponse(200, binhSession),
      "GET /api/workspaces": () =>
        jsonResponse(200, {
          workspaces: [acmeWorkspace],
          lastWorkspaceSlug: "acme",
        }),
      "GET /api/users/me/ai-agents": () =>
        jsonResponse(200, { items: [], maxQuota: 20 }),
    });

    renderAppAt("/ai-agents");

    expect(
      await screen.findByRole("heading", { name: "AI Agents của bạn" }),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("Bạn chưa có AI Agent nào"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Thêm AI Agent" }),
    ).toBeInTheDocument();
  });

  it("TC06: with 0 workspaces and 20 agents, back link goes to / and header Add is disabled with no quick-add card", async () => {
    const binhSession = makeSession({
      user: {
        ...makeSession().user,
        id: "u-binh",
        email: "binh@openplany.dev",
        displayName: "Binh",
      },
    });
    const agents = Array.from({ length: 20 }, (_, index) =>
      makeAgent({
        id: `agent-${index}`,
        handle: `binh.agent-${index}`,
        displayName: `Agent ${index}`,
      }),
    );

    mockFetch({
      "GET /api/auth/session": () => jsonResponse(200, binhSession),
      "GET /api/workspaces": () =>
        jsonResponse(200, { workspaces: [], lastWorkspaceSlug: null }),
      "GET /api/users/me/ai-agents": () =>
        jsonResponse(200, { items: agents, maxQuota: 20 }),
    });

    renderAppAt("/ai-agents");

    expect(await screen.findByText("20 / 20")).toBeInTheDocument();
    const backLinks = screen.getAllByRole("link", {
      name: "Back to workspace",
    });
    expect(backLinks.length).toBeGreaterThan(0);
    for (const link of backLinks) {
      expect(link).toHaveAttribute("href", "/");
    }
    expect(screen.getByRole("img", { name: "OpenPlany" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Switch workspace/ }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add AI Agent" })).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: "Add new AI Agent" }),
    ).not.toBeInTheDocument();
  });

  it("TC07: Detail View renders back link, identity card, left keys slot, role descriptions, disabled roles, clamped and blocked notes", async () => {
    const binhSession = makeSession({
      user: {
        ...makeSession().user,
        id: "u-binh",
        email: "binh@openplany.dev",
        displayName: "Binh",
      },
    });
    const agent = makeAgent({ id: "agent-1" });
    const scopes: AgentProjectScopeItemResponse[] = [
      makeScope({
        projectId: "proj-web",
        projectIdentifier: "WEB",
        projectName: "Web App",
        ownerEffectiveRole: "admin",
        scopedRole: "contributor",
        effectiveRole: "contributor",
      }),
      makeScope({
        projectId: "proj-ops",
        projectIdentifier: "OPS",
        projectName: "Ops Hub",
        ownerEffectiveRole: "viewer",
        scopedRole: "contributor",
        effectiveRole: "viewer",
      }),
      makeScope({
        projectId: "proj-sec",
        projectIdentifier: "SEC",
        projectName: "Security",
        ownerEffectiveRole: "admin",
        scopedRole: "contributor",
        effectiveRole: null,
        blockedAt: "2026-12-10T01:00:00.000Z",
      }),
    ];

    mockFetch({
      "GET /api/auth/session": () => jsonResponse(200, binhSession),
      "GET /api/workspaces": () =>
        jsonResponse(200, {
          workspaces: [acmeWorkspace],
          lastWorkspaceSlug: "acme",
        }),
      "GET /api/users/me/ai-agents": () =>
        jsonResponse(200, { items: [agent], maxQuota: 20 }),
      "GET /api/users/me/ai-agents/agent-1/tokens": () =>
        jsonResponse(200, { items: [] }),
      "GET /api/users/me/ai-agents/agent-1/project-scopes": () =>
        jsonResponse(200, { items: scopes }),
    });

    const { user } = renderAppAt("/ai-agents");

    await user.click(
      await screen.findByRole("button", { name: /@binh\.coder-1/ }),
    );

    expect(
      await screen.findByRole("link", { name: "Back to AI Agents" }),
    ).toHaveAttribute("href", "/ai-agents");
    expect(
      screen.getByRole("heading", { name: "Binh Coder 1" }),
    ).toBeInTheDocument();
    expect(screen.getByText("@binh.coder-1")).toBeInTheDocument();
    expect(
      document.querySelector('[data-slot="agent-connection-keys"]'),
    ).toBeInTheDocument();
    // T04: the connection-keys panel mounts into the Change 0004 slot.
    expect(
      screen.getByRole("heading", { name: "Computer Connection Keys" }),
    ).toBeInTheDocument();
    expect(screen.getByText("0 / 2")).toBeInTheDocument();
    expect(screen.getByText("No connection keys yet")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "+ Create connection key" }),
    ).toBeEnabled();
    expect(
      screen.getByRole("heading", { name: "Authorized Projects" }),
    ).toBeInTheDocument();

    const roleSelect = screen.getByRole("combobox", {
      name: "Agent role in WEB",
    });
    const adminOption = within(roleSelect).getByRole("option", {
      name: "Project Admin — Manage project",
    });
    const contributorOption = within(roleSelect).getByRole("option", {
      name: "Contributor — Work & update items",
    });
    const commenterOption = within(roleSelect).getByRole("option", {
      name: "Commenter — View & comment",
    });
    const viewerOption = within(roleSelect).getByRole("option", {
      name: "Viewer — Read only",
    });
    expect(adminOption).toBeEnabled();
    expect(contributorOption).toBeEnabled();
    expect(commenterOption).toBeEnabled();
    expect(viewerOption).toBeEnabled();

    const opsSelect = screen.getByRole("combobox", {
      name: "Agent role in OPS",
    });
    expect(
      within(opsSelect).getByRole("option", {
        name: "Contributor — Work & update items",
      }),
    ).toBeDisabled();
    expect(
      within(opsSelect).getByRole("option", {
        name: "Project Admin — Manage project",
      }),
    ).toBeDisabled();
    expect(
      within(opsSelect).getByRole("option", {
        name: "Viewer — Read only",
      }),
    ).toBeEnabled();

    expect(
      screen.getByText(
        "Your project role is lower, so this agent is limited to Viewer.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Blocked by Project Admin")).toBeInTheDocument();
    expect(
      screen.getByText(
        "This agent is blocked by a Project Admin in this project.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("combobox", { name: "Agent role in SEC" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Remove @binh.coder-1 from SEC" }),
    ).toBeDisabled();
  });

  it("TC08: CreateAiAgentModal has only displayName and @handle, auto-suggests, preserves manual edits, disables submit in flight, and updates the cache", async () => {
    const binhSession = makeSession({
      user: {
        ...makeSession().user,
        id: "u-binh",
        email: "binh.tran@openplany.dev",
        displayName: "Binh Tran",
      },
    });
    let agents: MyAiAgentResponse[] = [];
    let resolveCreate!: (response: Response) => void;

    mockFetch({
      "GET /api/auth/session": () => jsonResponse(200, binhSession),
      "GET /api/workspaces": () =>
        jsonResponse(200, {
          workspaces: [acmeWorkspace],
          lastWorkspaceSlug: "acme",
        }),
      "GET /api/users/me/ai-agents": () =>
        jsonResponse(200, { items: agents, maxQuota: 20 }),
      "POST /api/users/me/ai-agents": (init) => {
        const body = JSON.parse(String(init?.body)) as {
          handle: string;
          displayName: string;
        };
        const created = makeAgent({
          id: "agent-new",
          handle: body.handle,
          displayName: body.displayName,
        });
        agents = [created];
        return new Promise<Response>((resolve) => {
          resolveCreate = () => resolve(jsonResponse(201, created));
        });
      },
    });

    const { user } = renderAppAt("/ai-agents");
    await screen.findByText("No AI agents yet");

    await user.click(screen.getByRole("button", { name: "Add AI Agent" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("Display name")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Handle")).toBeInTheDocument();
    expect(within(dialog).queryByLabelText(/project/i)).not.toBeInTheDocument();

    await user.type(
      within(dialog).getByLabelText("Display name"),
      "Claude Code trên MacBook",
    );
    expect(within(dialog).getByLabelText("Handle")).toHaveValue(
      "binh-tran.claude-code-tren-macbook",
    );

    // Manual handle edit is kept on subsequent displayName typing
    const handleInput = within(dialog).getByLabelText("Handle");
    await user.clear(handleInput);
    await user.type(handleInput, "binh-tran.custom");
    await user.type(within(dialog).getByLabelText("Display name"), " 2");
    expect(handleInput).toHaveValue("binh-tran.custom");

    const submit = within(dialog).getByRole("button", {
      name: "Create AI agent",
    });
    await user.click(submit);
    await waitFor(() => expect(submit).toBeDisabled());

    resolveCreate(new Response());
    expect(await screen.findByText("@binh-tran.custom")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("TC09: create error branches strictly on err.code, keeps inputs, and clears inline handle error on edit", async () => {
    const binhSession = makeSession({
      user: {
        ...makeSession().user,
        id: "u-binh",
        email: "binh@openplany.dev",
        displayName: "Binh",
      },
    });
    let nextCode: "AGENT_HANDLE_TAKEN" | "AGENT_QUOTA_EXCEEDED" =
      "AGENT_HANDLE_TAKEN";

    mockFetch({
      "GET /api/auth/session": () => jsonResponse(200, binhSession),
      "GET /api/workspaces": () =>
        jsonResponse(200, {
          workspaces: [acmeWorkspace],
          lastWorkspaceSlug: "acme",
        }),
      "GET /api/users/me/ai-agents": () =>
        jsonResponse(200, { items: [], maxQuota: 20 }),
      "POST /api/users/me/ai-agents": () =>
        apiError(409, nextCode, "raw backend string ignored"),
    });

    const { user } = renderAppAt("/ai-agents");
    await screen.findByText("No AI agents yet");

    await user.click(screen.getByRole("button", { name: "Add AI Agent" }));
    const dialog = await screen.findByRole("dialog");
    const displayNameInput = within(dialog).getByLabelText("Display name");
    const handleInput = within(dialog).getByLabelText("Handle");

    await user.type(displayNameInput, "Binh Coder");
    await user.clear(handleInput);
    await user.type(handleInput, "binh.coder-x1");
    await user.click(
      within(dialog).getByRole("button", { name: "Create AI agent" }),
    );

    expect(
      await within(dialog).findByText(
        "This @handle is already taken. Choose another one.",
      ),
    ).toBeInTheDocument();
    // keep-input-on-error
    expect(displayNameInput).toHaveValue("Binh Coder");
    expect(handleInput).toHaveValue("binh.coder-x1");

    // error-clears-on-fix
    await user.type(handleInput, "2");
    expect(
      within(dialog).queryByText(
        "This @handle is already taken. Choose another one.",
      ),
    ).not.toBeInTheDocument();

    nextCode = "AGENT_QUOTA_EXCEEDED";
    await user.click(
      within(dialog).getByRole("button", { name: "Create AI agent" }),
    );
    expect(
      await within(dialog).findByText(
        "You've reached the limit of 20 AI agents.",
      ),
    ).toBeInTheDocument();
    expect(displayNameInput).toHaveValue("Binh Coder");
  });

  it("TC10: Pause Agent emits an immediate undoable Toast and Undo sends inverse PATCH restoring UI state", async () => {
    const binhSession = makeSession({
      user: {
        ...makeSession().user,
        id: "u-binh",
        email: "binh@openplany.dev",
        displayName: "Binh",
      },
    });
    let agent = makeAgent({ id: "agent-1", isActive: true });
    const patchBodies: { isActive?: boolean; displayName?: string }[] = [];

    mockFetch({
      "GET /api/auth/session": () => jsonResponse(200, binhSession),
      "GET /api/workspaces": () =>
        jsonResponse(200, {
          workspaces: [acmeWorkspace],
          lastWorkspaceSlug: "acme",
        }),
      "GET /api/users/me/ai-agents": () =>
        jsonResponse(200, { items: [agent], maxQuota: 20 }),
      "GET /api/users/me/ai-agents/agent-1/project-scopes": () =>
        jsonResponse(200, { items: [] }),
      "PATCH /api/users/me/ai-agents/agent-1": (init) => {
        const body = JSON.parse(String(init?.body)) as {
          isActive?: boolean;
          displayName?: string;
        };
        patchBodies.push(body);
        agent = { ...agent, ...body };
        return jsonResponse(200, agent);
      },
    });

    const showSpy = vi.spyOn(notifications, "show");
    const { user } = renderAppAt("/ai-agents", true);
    await user.click(
      await screen.findByRole("button", { name: /@binh\.coder-1/ }),
    );

    const pauseButton = await screen.findByRole("button", {
      name: "Pause Agent",
    });
    await user.click(pauseButton);

    expect(patchBodies).toEqual([{ isActive: false }]);
    expect(showSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "ai-agent-undo",
        autoClose: 4500,
      }),
    );
    showSpy.mockRestore();
    const undoButton = await screen.findByRole("button", { name: "Undo" });
    expect(screen.getByText("Paused @binh.coder-1")).toBeInTheDocument();

    await user.click(undoButton);
    await waitFor(() =>
      expect(patchBodies).toEqual([{ isActive: false }, { isActive: true }]),
    );
    expect(
      await screen.findByRole("button", { name: "Pause Agent" }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Undo" }),
      ).not.toBeInTheDocument(),
    );
  });

  it("TC10: Remove project emits immediate undoable Toast and Undo sends inverse PUT restoring the scope", async () => {
    const binhSession = makeSession({
      user: {
        ...makeSession().user,
        id: "u-binh",
        email: "binh@openplany.dev",
        displayName: "Binh",
      },
    });
    const agent = makeAgent({ id: "agent-1" });
    let scope = makeScope({
      projectId: "proj-web",
      projectIdentifier: "WEB",
      ownerEffectiveRole: "admin",
      scopedRole: "contributor",
      effectiveRole: "contributor",
      isEnabled: true,
    });
    const putBodies: { scopedRole: ProjectRole }[] = [];
    let deleteCalls = 0;

    mockFetch({
      "GET /api/auth/session": () => jsonResponse(200, binhSession),
      "GET /api/workspaces": () =>
        jsonResponse(200, {
          workspaces: [acmeWorkspace],
          lastWorkspaceSlug: "acme",
        }),
      "GET /api/users/me/ai-agents": () =>
        jsonResponse(200, { items: [agent], maxQuota: 20 }),
      "GET /api/users/me/ai-agents/agent-1/project-scopes": () =>
        jsonResponse(200, { items: [scope] }),
      "DELETE /api/users/me/ai-agents/agent-1/project-scopes/proj-web": () => {
        deleteCalls += 1;
        scope = {
          ...scope,
          isEnabled: false,
          effectiveRole: null,
        };
        return jsonResponse(200, scope);
      },
      "PUT /api/users/me/ai-agents/agent-1/project-scopes/proj-web": (init) => {
        const body = JSON.parse(String(init?.body)) as {
          scopedRole: ProjectRole;
        };
        putBodies.push(body);
        scope = {
          ...scope,
          isEnabled: true,
          scopedRole: body.scopedRole,
          effectiveRole: body.scopedRole,
        };
        return jsonResponse(200, scope);
      },
    });

    const { user } = renderAppAt("/ai-agents", true);
    await user.click(
      await screen.findByRole("button", { name: /@binh\.coder-1/ }),
    );

    await screen.findByRole("combobox", { name: "Agent role in WEB" });
    await user.click(
      screen.getByRole("button", {
        name: "Remove @binh.coder-1 from WEB",
      }),
    );

    expect(deleteCalls).toBe(1);
    expect(
      await screen.findByText("Removed @binh.coder-1 from WEB"),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() =>
      expect(putBodies).toEqual([{ scopedRole: "contributor" }]),
    );
    expect(
      await screen.findByRole("combobox", { name: "Agent role in WEB" }),
    ).toBeInTheDocument();
  });

  it("TC10: changing a project role emits an undoable Toast and Undo restores the previous role", async () => {
    const binhSession = makeSession({
      user: {
        ...makeSession().user,
        id: "u-binh",
        email: "binh@openplany.dev",
        displayName: "Binh",
      },
    });
    const agent = makeAgent({ id: "agent-1" });
    let scope = makeScope({
      projectId: "proj-web",
      projectIdentifier: "WEB",
      ownerEffectiveRole: "admin",
      scopedRole: "contributor",
      effectiveRole: "contributor",
      isEnabled: true,
    });
    const putBodies: { scopedRole: ProjectRole }[] = [];

    mockFetch({
      "GET /api/auth/session": () => jsonResponse(200, binhSession),
      "GET /api/workspaces": () =>
        jsonResponse(200, {
          workspaces: [acmeWorkspace],
          lastWorkspaceSlug: "acme",
        }),
      "GET /api/users/me/ai-agents": () =>
        jsonResponse(200, { items: [agent], maxQuota: 20 }),
      "GET /api/users/me/ai-agents/agent-1/project-scopes": () =>
        jsonResponse(200, { items: [scope] }),
      "PUT /api/users/me/ai-agents/agent-1/project-scopes/proj-web": (init) => {
        const body = JSON.parse(String(init?.body)) as {
          scopedRole: ProjectRole;
        };
        putBodies.push(body);
        scope = {
          ...scope,
          scopedRole: body.scopedRole,
          effectiveRole: body.scopedRole,
        };
        return jsonResponse(200, scope);
      },
    });

    const { user } = renderAppAt("/ai-agents", true);
    await user.click(
      await screen.findByRole("button", { name: /@binh\.coder-1/ }),
    );

    const roleSelect = await screen.findByRole("combobox", {
      name: "Agent role in WEB",
    });
    await user.selectOptions(roleSelect, "viewer");

    await waitFor(() => expect(putBodies).toEqual([{ scopedRole: "viewer" }]));
    expect(
      await screen.findByText("Changed @binh.coder-1's role in WEB"),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() =>
      expect(putBodies).toEqual([
        { scopedRole: "viewer" },
        { scopedRole: "contributor" },
      ]),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("combobox", { name: "Agent role in WEB" }),
      ).toHaveValue("contributor"),
    );
  });

  it("TC14: failed Undo in Authorized Projects surfaces the mapped inline error, re-enables Undo, and emits no console.error", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const binhSession = makeSession({
      user: {
        ...makeSession().user,
        id: "u-binh",
        email: "binh@openplany.dev",
        displayName: "Binh",
      },
    });
    const agent = makeAgent({ id: "agent-1" });
    let scope = makeScope({
      projectId: "proj-web",
      projectIdentifier: "WEB",
      ownerEffectiveRole: "admin",
      scopedRole: "contributor",
      effectiveRole: "contributor",
      isEnabled: true,
    });

    mockFetch({
      "GET /api/auth/session": () => jsonResponse(200, binhSession),
      "GET /api/workspaces": () =>
        jsonResponse(200, {
          workspaces: [acmeWorkspace],
          lastWorkspaceSlug: "acme",
        }),
      "GET /api/users/me/ai-agents": () =>
        jsonResponse(200, { items: [agent], maxQuota: 20 }),
      "GET /api/users/me/ai-agents/agent-1/project-scopes": () =>
        jsonResponse(200, { items: [scope] }),
      "DELETE /api/users/me/ai-agents/agent-1/project-scopes/proj-web": () => {
        scope = { ...scope, isEnabled: false, effectiveRole: null };
        return jsonResponse(200, scope);
      },
      "PUT /api/users/me/ai-agents/agent-1/project-scopes/proj-web": () =>
        apiError(
          403,
          "AGENT_BLOCKED_BY_PROJECT_ADMIN",
          "raw backend string ignored",
        ),
    });

    const { user } = renderAppAt("/ai-agents", true);
    await user.click(
      await screen.findByRole("button", { name: /@binh\.coder-1/ }),
    );
    await screen.findByRole("combobox", { name: "Agent role in WEB" });
    await user.click(
      screen.getByRole("button", { name: "Remove @binh.coder-1 from WEB" }),
    );
    await screen.findByText("Removed @binh.coder-1 from WEB");

    const undoButton = screen.getByRole("button", { name: "Undo" });
    await user.click(undoButton);
    const scopeError = await screen.findByText(
      "This AI agent is blocked in this project by a Project Admin.",
    );
    expect(scopeError.closest('[role="alert"]')).not.toBeNull();
    await waitFor(() => expect(undoButton).toBeEnabled());
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it("TC16: addable project row exposes the localized project-specific aria-label", async () => {
    const binhSession = makeSession({
      user: {
        ...makeSession().user,
        id: "u-binh",
        email: "binh@openplany.dev",
        displayName: "Binh",
      },
    });
    const agent = makeAgent({ id: "agent-1" });
    const scopes: AgentProjectScopeItemResponse[] = [
      makeScope({
        projectId: "proj-opt",
        projectIdentifier: "OPT",
        projectName: "Ops Tools",
        ownerEffectiveRole: "commenter",
        isEnabled: false,
        scopedRole: null,
        effectiveRole: null,
      }),
    ];

    mockFetch({
      "GET /api/auth/session": () => jsonResponse(200, binhSession),
      "GET /api/workspaces": () =>
        jsonResponse(200, {
          workspaces: [acmeWorkspace],
          lastWorkspaceSlug: "acme",
        }),
      "GET /api/users/me/ai-agents": () =>
        jsonResponse(200, { items: [agent], maxQuota: 20 }),
      "GET /api/users/me/ai-agents/agent-1/project-scopes": () =>
        jsonResponse(200, { items: scopes }),
    });

    const { user } = renderAppAt("/ai-agents");
    await user.click(
      await screen.findByRole("button", { name: /@binh\.coder-1/ }),
    );
    await screen.findByRole("heading", { name: "Authorized Projects" });
    await user.click(screen.getByRole("button", { name: "Add project" }));
    expect(
      await screen.findByRole("button", {
        name: "Add @binh.coder-1 to OPT",
      }),
    ).toBeInTheDocument();
  });

  it("TC30/TC11: renders load error with retry and blocks reactivation for admin-held agents with badge", async () => {
    const binhSession = makeSession({
      user: {
        ...makeSession().user,
        id: "u-binh",
        email: "binh@openplany.dev",
        displayName: "Binh",
      },
    });
    const heldAgent = makeAgent({
      id: "agent-held",
      isActive: false,
      deactivatedByAdmin: true,
    });

    mockFetch({
      "GET /api/auth/session": () => jsonResponse(200, binhSession),
      "GET /api/workspaces": () =>
        jsonResponse(200, {
          workspaces: [acmeWorkspace],
          lastWorkspaceSlug: "acme",
        }),
      "GET /api/users/me/ai-agents": () =>
        jsonResponse(200, { items: [heldAgent], maxQuota: 20 }),
      "GET /api/users/me/ai-agents/agent-held/tokens": () =>
        jsonResponse(200, { items: [] }),
      "GET /api/users/me/ai-agents/agent-held/project-scopes": () =>
        jsonResponse(200, { items: [] }),
    });

    const { user } = renderAppAt("/ai-agents");
    await user.click(
      await screen.findByRole("button", { name: /@binh\.coder-1/ }),
    );

    expect(
      await screen.findByText("Deactivated by Instance admin"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Resume Agent" })).toBeDisabled();
  });

  it("TC11 stale view: 403 AGENT_DEACTIVATED_BY_ADMIN maps err.code and refreshes the agent hold state", async () => {
    const binhSession = makeSession({
      user: {
        ...makeSession().user,
        id: "u-binh",
        email: "binh@openplany.dev",
        displayName: "Binh",
      },
    });
    let agent = makeAgent({
      id: "agent-stale",
      isActive: false,
      deactivatedByAdmin: false,
    });

    mockFetch({
      "GET /api/auth/session": () => jsonResponse(200, binhSession),
      "GET /api/workspaces": () =>
        jsonResponse(200, {
          workspaces: [acmeWorkspace],
          lastWorkspaceSlug: "acme",
        }),
      "GET /api/users/me/ai-agents": () =>
        jsonResponse(200, { items: [agent], maxQuota: 20 }),
      "GET /api/users/me/ai-agents/agent-stale/tokens": () =>
        jsonResponse(200, { items: [] }),
      "GET /api/users/me/ai-agents/agent-stale/project-scopes": () =>
        jsonResponse(200, { items: [] }),
      "PATCH /api/users/me/ai-agents/agent-stale": () => {
        agent = { ...agent, deactivatedByAdmin: true };
        return apiError(
          403,
          "AGENT_DEACTIVATED_BY_ADMIN",
          "raw backend string ignored",
        );
      },
    });

    const { user } = renderAppAt("/ai-agents");
    await user.click(
      await screen.findByRole("button", { name: /@binh\.coder-1/ }),
    );

    const resumeButton = await screen.findByRole("button", {
      name: "Resume Agent",
    });
    expect(resumeButton).toBeEnabled();
    await user.click(resumeButton);

    expect(
      await screen.findByText(
        "This AI agent was deactivated by an Instance admin. Only an Instance admin can reactivate it.",
      ),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("Deactivated by Instance admin"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Resume Agent" })).toBeDisabled();
  });

  it("TC10/TC11 regression: admin hold arriving while the Pause Undo toast is visible dismisses Undo and blocks reactivation", async () => {
    const binhSession = makeSession({
      user: {
        ...makeSession().user,
        id: "u-binh",
        email: "binh@openplany.dev",
        displayName: "Binh",
      },
    });
    const agent = makeAgent({
      id: "agent-hold-late",
      handle: "binh.hold-late",
      isActive: true,
    });
    const patchBodies: { isActive?: boolean }[] = [];
    let pauseApplied = false;
    let resolveHeldList: ((response: Response) => void) | null = null;

    mockFetch({
      "GET /api/auth/session": () => jsonResponse(200, binhSession),
      "GET /api/workspaces": () =>
        jsonResponse(200, {
          workspaces: [acmeWorkspace],
          lastWorkspaceSlug: "acme",
        }),
      "GET /api/users/me/ai-agents": () => {
        if (!pauseApplied) {
          return jsonResponse(200, { items: [agent], maxQuota: 20 });
        }
        return new Promise<Response>((resolve) => {
          resolveHeldList = resolve;
        });
      },
      "GET /api/users/me/ai-agents/agent-hold-late/tokens": () =>
        jsonResponse(200, { items: [] }),
      "GET /api/users/me/ai-agents/agent-hold-late/project-scopes": () =>
        jsonResponse(200, { items: [] }),
      "PATCH /api/users/me/ai-agents/agent-hold-late": (init) => {
        const body = JSON.parse(String(init?.body)) as {
          isActive?: boolean;
        };
        patchBodies.push(body);
        pauseApplied = true;
        return jsonResponse(200, { ...agent, ...body });
      },
    });

    const { user } = renderAppAt("/ai-agents", true);
    await user.click(
      await screen.findByRole("button", { name: /@binh\.hold-late/ }),
    );
    await user.click(
      await screen.findByRole("button", { name: "Pause Agent" }),
    );

    expect(
      await screen.findByRole("button", { name: "Undo" }),
    ).toBeInTheDocument();
    await waitFor(() => expect(resolveHeldList).not.toBeNull());

    // Instance admin hold arrives through a list refetch while the toast is visible.
    resolveHeldList!(
      jsonResponse(200, {
        items: [{ ...agent, isActive: false, deactivatedByAdmin: true }],
        maxQuota: 20,
      }),
    );

    expect(
      await screen.findByText("Deactivated by Instance admin"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Resume Agent" })).toBeDisabled();
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Undo" }),
      ).not.toBeInTheDocument(),
    );
    expect(patchBodies).toEqual([{ isActive: false }]);
  });

  it("TC11 stale Undo: 403 AGENT_DEACTIVATED_BY_ADMIN maps err.code and dismisses the toast", async () => {
    const binhSession = makeSession({
      user: {
        ...makeSession().user,
        id: "u-binh",
        email: "binh@openplany.dev",
        displayName: "Binh",
      },
    });
    let agent = makeAgent({
      id: "agent-stale-undo",
      handle: "binh.stale-undo",
      isActive: true,
    });
    let patchCalls = 0;

    mockFetch({
      "GET /api/auth/session": () => jsonResponse(200, binhSession),
      "GET /api/workspaces": () =>
        jsonResponse(200, {
          workspaces: [acmeWorkspace],
          lastWorkspaceSlug: "acme",
        }),
      "GET /api/users/me/ai-agents": () =>
        jsonResponse(200, { items: [agent], maxQuota: 20 }),
      "GET /api/users/me/ai-agents/agent-stale-undo/tokens": () =>
        jsonResponse(200, { items: [] }),
      "GET /api/users/me/ai-agents/agent-stale-undo/project-scopes": () =>
        jsonResponse(200, { items: [] }),
      "PATCH /api/users/me/ai-agents/agent-stale-undo": (init) => {
        patchCalls += 1;
        const body = JSON.parse(String(init?.body)) as {
          isActive?: boolean;
        };
        if (patchCalls === 1) {
          agent = { ...agent, ...body };
          return jsonResponse(200, agent);
        }
        agent = { ...agent, isActive: false, deactivatedByAdmin: true };
        return apiError(
          403,
          "AGENT_DEACTIVATED_BY_ADMIN",
          "raw backend string ignored",
        );
      },
    });

    const { user } = renderAppAt("/ai-agents", true);
    await user.click(
      await screen.findByRole("button", { name: /@binh\.stale-undo/ }),
    );
    await user.click(
      await screen.findByRole("button", { name: "Pause Agent" }),
    );
    await user.click(await screen.findByRole("button", { name: "Undo" }));

    expect(
      await screen.findByText(
        "This AI agent was deactivated by an Instance admin. Only an Instance admin can reactivate it.",
      ),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("Deactivated by Instance admin"),
    ).toBeInTheDocument();
    expect(patchCalls).toBe(2);
    expect(screen.getByRole("button", { name: "Resume Agent" })).toBeDisabled();
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Undo" }),
      ).not.toBeInTheDocument(),
    );
  });

  it("surfaces server VALIDATION_ERROR field messages and keeps inputs on error", async () => {
    const binhSession = makeSession({
      user: {
        ...makeSession().user,
        id: "u-binh",
        email: "binh@openplany.dev",
        displayName: "Binh",
      },
    });

    mockFetch({
      "GET /api/auth/session": () => jsonResponse(200, binhSession),
      "GET /api/workspaces": () =>
        jsonResponse(200, {
          workspaces: [acmeWorkspace],
          lastWorkspaceSlug: "acme",
        }),
      "GET /api/users/me/ai-agents": () =>
        jsonResponse(200, { items: [], maxQuota: 20 }),
      "POST /api/users/me/ai-agents": () =>
        apiError(400, "VALIDATION_ERROR", "Validation failed", {
          fields: {
            displayName: "Server-localized displayName length error",
          },
        }),
    });

    const { user } = renderAppAt("/ai-agents");
    await screen.findByText("No AI agents yet");
    await user.click(screen.getByRole("button", { name: "Add AI Agent" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(
      within(dialog).getByLabelText("Display name"),
      "Valid Local Name",
    );
    await user.click(
      within(dialog).getByRole("button", { name: "Create AI agent" }),
    );

    expect(
      await within(dialog).findByText(
        "Server-localized displayName length error",
      ),
    ).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Display name")).toHaveValue(
      "Valid Local Name",
    );
  });
});
