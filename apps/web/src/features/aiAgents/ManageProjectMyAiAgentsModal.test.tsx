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
  ProjectAiAgentItemResponse,
  ProjectListItem,
  ProjectRole,
} from "@repo/contracts";
import { createMemoryRouter } from "react-router";
import { RouterProvider } from "react-router/dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setLanguage } from "../../i18n";
import { appRoutes } from "../../routes";
import { makeSession } from "../../test/authFixtures";
import { jsonResponse, mockFetch } from "../../test/fetchMock";
import { AuthProvider } from "../auth/AuthProvider";
import { makeWorkspace } from "../workspaces/test/workspaceFixtures";

const acmeWorkspace = makeWorkspace({
  id: "ws-1",
  slug: "acme",
  name: "Acme Workspace",
  role: "member",
  permissions: [],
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
  role: "commenter",
  permissions: ["project.members.view"],
};

const owner = {
  id: "u-binh",
  displayName: "Binh Tran",
  email: "binh@openplany.dev",
  avatarUrl: null,
  isActive: true,
};

function makeAgent(
  overrides: Partial<MyAiAgentResponse> = {},
): MyAiAgentResponse {
  return {
    id: "agent-1",
    handle: "binh.unscoped",
    displayName: "Unscoped Agent",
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

function makeProjectItem(
  agent: MyAiAgentResponse,
  overrides: Partial<ProjectAiAgentItemResponse> = {},
): ProjectAiAgentItemResponse {
  return {
    agentId: agent.id,
    handle: agent.handle,
    displayName: agent.displayName,
    isAgentActive: agent.isActive,
    isEnabled: true,
    scopedRole: "viewer",
    effectiveRole: "viewer",
    blockedAt: null,
    blockedById: null,
    lastSeenAt: null,
    loopAlert: null,
    owner,
    createdAt: "2026-12-10T00:00:00.000Z",
    updatedAt: "2026-12-10T00:00:00.000Z",
    ...overrides,
  };
}

function makeScopeItem(
  scopedRole: ProjectRole,
  overrides: Partial<AgentProjectScopeItemResponse> = {},
): AgentProjectScopeItemResponse {
  return {
    projectId: "p-ops",
    projectIdentifier: "OPS",
    projectName: "Operations Hub",
    workspaceId: "ws-1",
    workspaceSlug: "acme",
    workspaceName: "Acme Workspace",
    ownerEffectiveRole: "commenter",
    isEnabled: true,
    scopedRole,
    effectiveRole: scopedRole === "viewer" ? "viewer" : "commenter",
    blockedAt: null,
    ...overrides,
  };
}

function renderProjectApp() {
  const router = createMemoryRouter(appRoutes, {
    initialEntries: ["/acme/projects/OPS"],
  });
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

function baseRoutes(project: ProjectListItem) {
  return {
    "GET /api/auth/session": () =>
      jsonResponse(
        200,
        makeSession({
          user: {
            ...makeSession().user,
            id: "u-binh",
            email: "binh@openplany.dev",
            displayName: "Binh Tran",
          },
        }),
      ),
    "GET /api/workspaces": () =>
      jsonResponse(200, {
        workspaces: [acmeWorkspace],
        lastWorkspaceSlug: acmeWorkspace.slug,
      }),
    "GET /api/workspaces/acme": () => jsonResponse(200, acmeWorkspace),
    "GET /api/workspaces/acme/projects": () =>
      jsonResponse(200, {
        projects: [project],
        total: 1,
        truncated: false,
      }),
    "GET /api/workspaces/acme/projects/OPS": () =>
      jsonResponse(200, { project }),
  };
}

afterEach(() => {
  cleanup();
  setLanguage("en");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  notifications.clean();
});

describe("ManageProjectMyAiAgentsModal — TC11/TC12", () => {
  it("TC11/TC16: opens from ProjectPageHeader with an lg mobile ActionIcon, adds an unscoped agent, changes a role, removes with Undo, and locks a blocked row", async () => {
    const unscoped = makeAgent({
      id: "agent-1",
      handle: "binh.unscoped",
      displayName: "Unscoped Agent",
    });
    const clamped = makeAgent({
      id: "agent-2",
      handle: "binh.clamped",
      displayName: "Clamped Agent",
    });
    const blocked = makeAgent({
      id: "agent-3",
      handle: "binh.blocked",
      displayName: "Blocked Agent",
    });
    const scoped = makeAgent({
      id: "agent-4",
      handle: "binh.scoped",
      displayName: "Scoped Agent",
    });
    const agents = [unscoped, clamped, blocked, scoped];
    const agentById = new Map(agents.map((agent) => [agent.id, agent]));

    let projectItems: ProjectAiAgentItemResponse[] = [
      makeProjectItem(clamped, {
        scopedRole: "contributor",
        effectiveRole: "commenter",
      }),
      makeProjectItem(blocked, {
        scopedRole: "commenter",
        effectiveRole: null,
        blockedAt: "2026-12-10T01:00:00.000Z",
        blockedById: "u-admin",
      }),
      makeProjectItem(scoped, {
        scopedRole: "viewer",
        effectiveRole: "viewer",
      }),
    ];

    const putBodies: { agentId: string; scopedRole: ProjectRole }[] = [];
    const deleteCalls: string[] = [];

    mockFetch({
      ...baseRoutes(baseProject),
      "GET /api/users/me/ai-agents": () =>
        jsonResponse(200, { items: agents, maxQuota: 20 }),
      "GET /api/workspaces/acme/projects/OPS/ai-agents": () =>
        jsonResponse(200, { items: projectItems, total: projectItems.length }),
      "PUT /api/users/me/ai-agents/agent-1/project-scopes/p-ops": (init) => {
        const body = JSON.parse(String(init?.body)) as {
          scopedRole: ProjectRole;
        };
        putBodies.push({ agentId: "agent-1", scopedRole: body.scopedRole });
        const item = makeProjectItem(unscoped, {
          scopedRole: body.scopedRole,
          effectiveRole: body.scopedRole === "viewer" ? "viewer" : "commenter",
        });
        projectItems = [...projectItems, item];
        return jsonResponse(200, makeScopeItem(body.scopedRole));
      },
      "PUT /api/users/me/ai-agents/agent-2/project-scopes/p-ops": (init) => {
        const body = JSON.parse(String(init?.body)) as {
          scopedRole: ProjectRole;
        };
        putBodies.push({ agentId: "agent-2", scopedRole: body.scopedRole });
        projectItems = projectItems.map((item) =>
          item.agentId === "agent-2"
            ? {
                ...item,
                scopedRole: body.scopedRole,
                effectiveRole:
                  body.scopedRole === "viewer" ? "viewer" : "commenter",
              }
            : item,
        );
        return jsonResponse(200, makeScopeItem(body.scopedRole));
      },
      "PUT /api/users/me/ai-agents/agent-4/project-scopes/p-ops": (init) => {
        const body = JSON.parse(String(init?.body)) as {
          scopedRole: ProjectRole;
        };
        putBodies.push({ agentId: "agent-4", scopedRole: body.scopedRole });
        projectItems = projectItems.map((item) =>
          item.agentId === "agent-4"
            ? {
                ...item,
                isEnabled: true,
                scopedRole: body.scopedRole,
                effectiveRole:
                  body.scopedRole === "viewer" ? "viewer" : "commenter",
              }
            : item,
        );
        return jsonResponse(200, makeScopeItem(body.scopedRole));
      },
      "DELETE /api/users/me/ai-agents/agent-4/project-scopes/p-ops": () => {
        deleteCalls.push(agentById.get("agent-4")!.id);
        projectItems = projectItems.map((item) =>
          item.agentId === "agent-4"
            ? { ...item, isEnabled: false, effectiveRole: null }
            : item,
        );
        return jsonResponse(
          200,
          makeScopeItem("viewer", {
            isEnabled: false,
            effectiveRole: null,
          }),
        );
      },
    });

    const { user } = renderProjectApp();

    const manageButton = await screen.findByRole("button", {
      name: "Manage AI Agents",
    });
    // TC16: jsdom matchMedia defaults to mobile mode; the header trigger uses ActionIcon size="lg".
    expect(manageButton.style.getPropertyValue("--ai-size")).toBe(
      "var(--ai-size-lg)",
    );
    await user.click(manageButton);

    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByRole("heading", { name: "Manage AI Agents" }),
    ).toBeInTheDocument();
    expect(
      await within(dialog).findByText("@binh.unscoped"),
    ).toBeInTheDocument();

    // Unscoped agent: role capped at the employee's project role (commenter)
    const unscopedSelect = within(dialog).getByRole("combobox", {
      name: "Role for @binh.unscoped",
    });
    expect(unscopedSelect).toHaveValue("commenter");
    expect(
      within(unscopedSelect).getByRole("option", {
        name: "Contributor — Work & update items",
      }),
    ).toBeDisabled();
    expect(
      within(unscopedSelect).getByRole("option", {
        name: "Project Admin — Manage project",
      }),
    ).toBeDisabled();
    expect(
      within(unscopedSelect).getByRole("option", {
        name: "Commenter — View & comment",
      }),
    ).toBeEnabled();

    await user.click(
      within(dialog).getByRole("button", {
        name: "Add @binh.unscoped to this project",
      }),
    );
    expect(putBodies).toEqual([
      { agentId: "agent-1", scopedRole: "commenter" },
    ]);
    expect(
      await screen.findByText("Added @binh.unscoped to OPS"),
    ).toBeInTheDocument();
    expect(
      await within(dialog).findByRole("button", {
        name: "Remove @binh.unscoped from this project",
      }),
    ).toBeInTheDocument();

    // Clamped scoped agent: amber MIN note + inline role change
    expect(
      within(dialog).getByText(
        "Your project role is lower, so this agent is limited to Commenter.",
      ),
    ).toBeInTheDocument();
    const clampedSelect = within(dialog).getByRole("combobox", {
      name: "Role for @binh.clamped",
    });
    expect(clampedSelect).toHaveValue("commenter");
    await user.selectOptions(clampedSelect, "viewer");
    await waitFor(() =>
      expect(putBodies).toContainEqual({
        agentId: "agent-2",
        scopedRole: "viewer",
      }),
    );
    expect(
      await screen.findByText("Changed @binh.clamped's role in OPS"),
    ).toBeInTheDocument();

    // Blocked agent is locked
    expect(
      within(dialog).getByRole("combobox", {
        name: "Role for @binh.blocked",
      }),
    ).toBeDisabled();
    expect(
      within(dialog).getByRole("button", {
        name: "Remove @binh.blocked from this project",
      }),
    ).toBeDisabled();
    expect(
      within(dialog).getByText("Blocked by Project Admin"),
    ).toBeInTheDocument();

    // Scoped agent removal emits an Undo Toast restoring the previous role
    await user.click(
      within(dialog).getByRole("button", {
        name: "Remove @binh.scoped from this project",
      }),
    );
    expect(deleteCalls).toEqual(["agent-4"]);
    expect(
      await screen.findByText("Removed @binh.scoped from OPS"),
    ).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() =>
      expect(putBodies).toContainEqual({
        agentId: "agent-4",
        scopedRole: "viewer",
      }),
    );
  });

  it("TC11: shows a friendly empty state linking to /ai-agents when the employee owns 0 personal agents", async () => {
    mockFetch({
      ...baseRoutes(baseProject),
      "GET /api/users/me/ai-agents": () =>
        jsonResponse(200, { items: [], maxQuota: 20 }),
    });

    const { user } = renderProjectApp();

    await user.click(
      await screen.findByRole("button", { name: "Manage AI Agents" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(
      await within(dialog).findByText(
        "You don't have any personal AI agents yet.",
      ),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByRole("link", { name: "Go to AI Agents" }),
    ).toHaveAttribute("href", "/ai-agents");
  });

  it("TC15: keeps row controls disabled until scope invalidation settles and dispatches the immediate post-add role change", async () => {
    const unscoped = makeAgent({
      id: "agent-1",
      handle: "binh.unscoped",
      displayName: "Unscoped Agent",
    });
    let projectItems: ProjectAiAgentItemResponse[] = [];
    let holdNextGet = false;
    let resolveHeldGet: ((response: Response) => void) | null = null;
    const putBodies: { agentId: string; scopedRole: ProjectRole }[] = [];

    mockFetch({
      ...baseRoutes(baseProject),
      "GET /api/users/me/ai-agents": () =>
        jsonResponse(200, { items: [unscoped], maxQuota: 20 }),
      "GET /api/workspaces/acme/projects/OPS/ai-agents": () => {
        if (holdNextGet) {
          holdNextGet = false;
          return new Promise<Response>((resolve) => {
            resolveHeldGet = resolve;
          });
        }
        return jsonResponse(200, {
          items: projectItems,
          total: projectItems.length,
        });
      },
      "PUT /api/users/me/ai-agents/agent-1/project-scopes/p-ops": (init) => {
        const body = JSON.parse(String(init?.body)) as {
          scopedRole: ProjectRole;
        };
        putBodies.push({ agentId: "agent-1", scopedRole: body.scopedRole });
        const item = makeProjectItem(unscoped, {
          scopedRole: body.scopedRole,
          effectiveRole: body.scopedRole === "viewer" ? "viewer" : "commenter",
        });
        projectItems = [item];
        if (putBodies.length === 1) holdNextGet = true;
        return jsonResponse(200, makeScopeItem(body.scopedRole));
      },
    });

    const { user } = renderProjectApp();
    await user.click(
      await screen.findByRole("button", { name: "Manage AI Agents" }),
    );
    const dialog = await screen.findByRole("dialog");
    const select = await within(dialog).findByRole("combobox", {
      name: "Role for @binh.unscoped",
    });

    // Pre-add draft role (viewer) without any server dispatch.
    await user.selectOptions(select, "viewer");
    expect(putBodies).toEqual([]);

    await user.click(
      within(dialog).getByRole("button", {
        name: "Add @binh.unscoped to this project",
      }),
    );
    expect(putBodies).toEqual([{ agentId: "agent-1", scopedRole: "viewer" }]);

    // While the project scope refetch is still pending, the row stays busy.
    await waitFor(() => expect(resolveHeldGet).not.toBeNull());
    expect(select).toBeDisabled();
    expect(putBodies).toEqual([{ agentId: "agent-1", scopedRole: "viewer" }]);

    resolveHeldGet!(
      jsonResponse(200, { items: projectItems, total: projectItems.length }),
    );
    await waitFor(() => expect(select).toBeEnabled());
    expect(select).toHaveValue("viewer");

    // Selecting the next role immediately dispatches PUT without stale draft drift.
    await user.selectOptions(select, "commenter");
    await waitFor(() =>
      expect(putBodies).toEqual([
        { agentId: "agent-1", scopedRole: "viewer" },
        { agentId: "agent-1", scopedRole: "commenter" },
      ]),
    );
  });

  it("TC12: without project.members.view it skips the project-wide query and falls back to owner-scoped project scopes", async () => {
    const projectWithoutView: ProjectListItem = {
      ...baseProject,
      role: "viewer",
      permissions: [],
    };
    const fallbackAgent = makeAgent({
      id: "agent-1",
      handle: "binh.fallback",
      displayName: "Fallback Agent",
    });

    const fetchMock = mockFetch({
      ...baseRoutes(projectWithoutView),
      "GET /api/users/me/ai-agents": () =>
        jsonResponse(200, { items: [fallbackAgent], maxQuota: 20 }),
      "GET /api/users/me/ai-agents/agent-1/project-scopes": () =>
        jsonResponse(200, {
          items: [
            makeScopeItem("viewer", {
              ownerEffectiveRole: "viewer",
            }),
          ],
        }),
    });

    const { user } = renderProjectApp();

    await user.click(
      await screen.findByRole("button", { name: "Manage AI Agents" }),
    );
    const dialog = await screen.findByRole("dialog");
    const select = await within(dialog).findByRole("combobox", {
      name: "Role for @binh.fallback",
    });
    expect(select).toHaveValue("viewer");
    expect(
      within(dialog).getByRole("button", {
        name: "Remove @binh.fallback from this project",
      }),
    ).toBeInTheDocument();

    const requestedUrls = fetchMock.mock.calls.map(([input]) => String(input));
    expect(requestedUrls).not.toContain(
      "/api/workspaces/acme/projects/OPS/ai-agents",
    );
    expect(requestedUrls).toContain(
      "/api/users/me/ai-agents/agent-1/project-scopes",
    );
  });
});
