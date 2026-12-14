import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AppUiProvider } from "@repo/ui";
import type { AdminAiAgentResponse } from "@repo/contracts";
import { createMemoryRouter } from "react-router";
import { RouterProvider } from "react-router/dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { languageLocale, setLanguage } from "../../i18n";
import { appRoutes } from "../../routes";
import { makeSession } from "../../test/authFixtures";
import { apiError, jsonResponse, mockFetch } from "../../test/fetchMock";
import { AuthProvider } from "../auth/AuthProvider";
import { makeWorkspace } from "../workspaces/test/workspaceFixtures";

const acmeWorkspace = makeWorkspace({
  id: "ws-1",
  slug: "acme",
  name: "Acme Workspace",
  role: "admin",
  permissions: ["workspace.settings.update"],
});

function renderAdminApp(initialPath: string) {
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

describe("AdminAiAgentsPage (/admin/ai-agents) — TC32", () => {
  it("TC32: Instance admin opens WorkspaceSwitcher -> AI Agents, filters by search, emergency-deactivates in 1 click without password prompt, and sees no create-agent button", async () => {
    const adminSession = makeSession({
      user: {
        ...makeSession().user,
        isInstanceAdmin: true,
      },
    });

    let agents: AdminAiAgentResponse[] = [
      {
        id: "agent-binh",
        handle: "binh.coder-1",
        displayName: "Binh Coder 1",
        isActive: true,
        adminDeactivatedAt: null,
        enabledProjectCount: 2,
        owner: {
          id: "u-binh",
          displayName: "Binh Tran",
          email: "binh@openplany.dev",
          avatarUrl: null,
          isActive: true,
        },
        createdAt: "2026-12-10T00:00:00.000Z",
        updatedAt: "2026-12-10T00:00:00.000Z",
      },
      {
        id: "agent-linh",
        handle: "linh.triage",
        displayName: "Linh Triage",
        isActive: true,
        adminDeactivatedAt: null,
        enabledProjectCount: 1,
        owner: {
          id: "u-linh",
          displayName: "Linh Nguyen",
          email: "linh@openplany.dev",
          avatarUrl: null,
          isActive: true,
        },
        createdAt: "2026-12-10T00:00:00.000Z",
        updatedAt: "2026-12-10T00:00:00.000Z",
      },
    ];

    const fetchSpy = mockFetch({
      "GET /api/auth/session": () => jsonResponse(200, adminSession),
      "GET /api/workspaces": () =>
        jsonResponse(200, {
          workspaces: [acmeWorkspace],
          lastWorkspaceSlug: acmeWorkspace.slug,
        }),
      "GET /api/workspaces/acme": () => jsonResponse(200, acmeWorkspace),
      "GET /api/workspaces/acme/projects": () =>
        jsonResponse(200, { projects: [], total: 0 }),
      "GET /api/admin/ai-agents": () => {
        const lastInput = String(fetchSpy.mock.calls.at(-1)?.[0] ?? "");
        const qs = lastInput.includes("?") ? lastInput.split("?")[1] : "";
        const search = (new URLSearchParams(qs).get("search") ?? "")
          .trim()
          .toLowerCase();
        const filtered = search
          ? agents.filter(
              (a) =>
                a.handle.toLowerCase().includes(search) ||
                a.displayName.toLowerCase().includes(search) ||
                (a.owner.email ?? "").toLowerCase().includes(search),
            )
          : agents;
        return jsonResponse(200, {
          items: filtered,
          total: filtered.length,
          page: 1,
          pageSize: 25,
        });
      },
      "PATCH /api/admin/ai-agents/agent-binh/status": (init) => {
        const body = JSON.parse(String(init?.body)) as { isActive: boolean };
        agents = agents.map((a) =>
          a.id === "agent-binh" ? { ...a, isActive: body.isActive } : a,
        );
        return jsonResponse(
          200,
          agents.find((a) => a.id === "agent-binh")!,
        );
      },
    });

    const { router, user } = renderAdminApp("/acme");

    const switcherTrigger = await screen.findByRole("button", {
      name: "Switch workspace – Acme Workspace",
    });
    await user.click(switcherTrigger);

    const adminAiAgentsItem = await screen.findByRole("menuitem", {
      name: "AI Agents",
    });
    await user.click(adminAiAgentsItem);

    expect(router.state.location.pathname).toBe("/admin/ai-agents");
    expect(
      await screen.findByRole("heading", { level: 1, name: "AI Agents" }),
    ).toBeInTheDocument();

    // No create-agent button or form exists on /admin/ai-agents
    expect(
      screen.queryByRole("button", { name: /create ai agent/i }),
    ).not.toBeInTheDocument();

    expect(await screen.findByText("@binh.coder-1")).toBeInTheDocument();
    expect(screen.getByText("@linh.triage")).toBeInTheDocument();

    // Search filter narrows to @binh.coder-1
    const searchInput = screen.getByRole("textbox", {
      name: "Search AI agents",
    });
    await user.type(searchInput, "binh");

    expect(await screen.findByText("@binh.coder-1")).toBeInTheDocument();
    expect(screen.queryByText("@linh.triage")).not.toBeInTheDocument();

    // 1-click emergency Deactivate without password prompt
    const deactivateBtn = screen.getByRole("button", {
      name: "Deactivate @binh.coder-1",
    });
    await user.click(deactivateBtn);

    expect(
      await screen.findByRole("button", { name: "Activate @binh.coder-1" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("handles error + retry, empty state, and redirects non-instance-admin away from /admin/ai-agents", async () => {
    const adminSession = makeSession({
      user: { ...makeSession().user, isInstanceAdmin: true },
    });

    let shouldFail = true;

    mockFetch({
      "GET /api/auth/session": () => jsonResponse(200, adminSession),
      "GET /api/workspaces": () =>
        jsonResponse(200, {
          workspaces: [],
          lastWorkspaceSlug: null,
        }),
      "GET /api/admin/ai-agents": () => {
        if (shouldFail) {
          return apiError(500, "INTERNAL_ERROR", "timeout");
        }
        return jsonResponse(200, {
          items: [],
          total: 0,
          page: 1,
          pageSize: 25,
        });
      },
    });

    const { user } = renderAdminApp("/admin/ai-agents");

    expect(
      await screen.findByText("Couldn't load AI agents."),
    ).toBeInTheDocument();

    shouldFail = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByText("No AI agents found")).toBeInTheDocument();

    cleanup();

    // Non-instance-admin redirects to "/"
    mockFetch({
      "GET /api/auth/session": () =>
        jsonResponse(
          200,
          makeSession({
            user: { ...makeSession().user, isInstanceAdmin: false },
          }),
        ),
      "GET /api/workspaces": () =>
        jsonResponse(200, { workspaces: [], lastWorkspaceSlug: null }),
    });

    const { router: nonAdminRouter } = renderAdminApp("/admin/ai-agents");
    expect(
      await screen.findByRole("heading", {
        name: "You're not in a workspace yet",
      }),
    ).toBeInTheDocument();
    expect(nonAdminRouter.state.location.pathname).toBe("/");
  });
});

describe("AdminAiAgentsPage admin hold — TC12", () => {
  it("TC12: held agent shows 'Admin hold' with its time next to Activate, and Activate lifts the hold", async () => {
    const adminSession = makeSession({
      user: { ...makeSession().user, isInstanceAdmin: true },
    });

    const heldAt = "2026-12-14T09:30:00.000Z";
    let agents: AdminAiAgentResponse[] = [
      {
        id: "agent-linh",
        handle: "linh.triage",
        displayName: "Linh Triage",
        isActive: false,
        adminDeactivatedAt: heldAt,
        enabledProjectCount: 1,
        owner: {
          id: "u-linh",
          displayName: "Linh Nguyen",
          email: "linh@openplany.dev",
          avatarUrl: null,
          isActive: true,
        },
        createdAt: "2026-12-10T00:00:00.000Z",
        updatedAt: heldAt,
      },
    ];

    // The exact same formatter the page uses, so the expected string is
    // deterministic regardless of locale or host timezone.
    const holdFormatter = new Intl.DateTimeFormat(languageLocale(), {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
    const expectedHold = `Admin hold · ${holdFormatter.format(new Date(heldAt))}`;

    mockFetch({
      "GET /api/auth/session": () => jsonResponse(200, adminSession),
      "GET /api/admin/ai-agents": () =>
        jsonResponse(200, {
          items: agents,
          total: agents.length,
          page: 1,
          pageSize: 25,
        }),
      "PATCH /api/admin/ai-agents/agent-linh/status": (init) => {
        const body = JSON.parse(String(init?.body)) as { isActive: boolean };
        agents = agents.map((a) =>
          a.id === "agent-linh"
            ? {
                ...a,
                isActive: body.isActive,
                adminDeactivatedAt: body.isActive ? null : heldAt,
              }
            : a,
        );
        return jsonResponse(
          200,
          agents.find((a) => a.id === "agent-linh")!,
        );
      },
    });

    const { user } = renderAdminApp("/admin/ai-agents");

    expect(await screen.findByText("@linh.triage")).toBeInTheDocument();

    // The hold label with its time sits next to the Activate button
    expect(await screen.findByText(expectedHold)).toBeInTheDocument();

    // Activate lifts the hold: the label disappears and the agent is active
    await user.click(
      screen.getByRole("button", { name: "Activate @linh.triage" }),
    );

    expect(
      await screen.findByRole("button", { name: "Deactivate @linh.triage" }),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByText(expectedHold)).not.toBeInTheDocument();
    });
  });
});
