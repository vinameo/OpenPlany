import type { ReactNode } from "react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AppUiProvider } from "@repo/ui";
import { Notifications, notifications } from "@mantine/notifications";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type {
  AdminAiAgentResponse,
  AgentProjectScopeItemResponse,
  MyAiAgentResponse,
  PatLoopAlert,
  ProjectAiAgentItemResponse,
  ProjectListItem,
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
import { AiAgentActivityBadge } from "./AiAgentActivityBadge";
import { AiAgentLoopAlertBanner } from "./AiAgentLoopAlertBanner";

const acmeWorkspace = makeWorkspace({
  id: "ws-1",
  slug: "acme",
  name: "Acme Workspace",
  role: "admin",
  permissions: ["workspace.members.view", "workspace.settings.view"],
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
  role: "admin",
  permissions: [
    "project.settings.view",
    "project.members.view",
    "project.members.manage",
  ],
};

function recentIso(secondsAgo = 30): string {
  return new Date(Date.now() - secondsAgo * 1000).toISOString();
}

function minutesAgoIso(minutes = 20): string {
  return new Date(Date.now() - minutes * 60 * 1000).toISOString();
}

function makeLoopAlert(overrides: Partial<PatLoopAlert> = {}): PatLoopAlert {
  return {
    patId: "pat-loop-1",
    tokenPrefix: "op_pat_7f3a9c1e",
    errorCode: "VALIDATION_ERROR",
    route: "/workspaces/:slug/projects/:identifier/work-items",
    trippedAt: "2026-12-15T10:00:00.000Z",
    ...overrides,
  };
}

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

function renderAppAt(initialPath: string) {
  const router = createMemoryRouter(appRoutes, {
    initialEntries: [initialPath],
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

function renderWithQueryClient(node: ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <AppUiProvider>
      <Notifications />
      <QueryClientProvider client={queryClient}>{node}</QueryClientProvider>
    </AppUiProvider>,
  );
  return { user: userEvent.setup() };
}

afterEach(() => {
  cleanup();
  setLanguage("en");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  notifications.clean();
});

describe("TC14: AiAgentActivityBadge heartbeat states in en and vi", () => {
  it.each([
    {
      lang: "en" as const,
      connected: "Connected",
      relative: "Active 20m ago",
      never: "Never connected",
    },
    {
      lang: "vi" as const,
      connected: "Đang kết nối",
      relative: "Hoạt động 20 phút trước",
      never: "Chưa từng kết nối",
    },
  ])(
    "TC14 ($lang): renders Connected (< 120s), relative past activity, and Never connected",
    ({ lang, connected, relative, never }) => {
      setLanguage(lang);
      render(
        <AppUiProvider>
          <AiAgentActivityBadge lastSeenAt={recentIso(30)} />
          <AiAgentActivityBadge lastSeenAt={minutesAgoIso(20)} />
          <AiAgentActivityBadge lastSeenAt={null} />
        </AppUiProvider>,
      );

      expect(screen.getByText(connected)).toBeInTheDocument();
      expect(screen.getByText(relative)).toBeInTheDocument();
      expect(screen.getByText(never)).toBeInTheDocument();
    },
  );
});

describe("TC15/TC14: AiAgentLoopAlertBanner plain-language alert and safe technical details", () => {
  it("TC15: keeps raw technical fields collapsed, escapes script payloads, and revokes the failing key", async () => {
    const loopAlert = makeLoopAlert({
      route: "<script>alert(1)</script>",
    });
    const revokeCalls: string[] = [];
    mockFetch({
      "POST /api/users/me/ai-agents/agent-loop/tokens/pat-loop-1/revoke":
        () => {
          revokeCalls.push("revoked");
          return jsonResponse(200, {
            id: "pat-loop-1",
            name: "Looping key",
            tokenPrefix: loopAlert.tokenPrefix,
            expiresAt: "2027-01-01T00:00:00.000Z",
            lastUsedAt: null,
            lastUsedIp: null,
            revokedAt: "2026-12-15T10:01:00.000Z",
            revokeReason: "owner_revoked",
            createdAt: "2026-12-01T00:00:00.000Z",
          });
        },
    });

    const { user } = renderWithQueryClient(
      <AiAgentLoopAlertBanner agentId="agent-loop" loopAlert={loopAlert} />,
    );

    expect(
      screen.getByText("AI Agent is stuck in a failing request loop"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/OpenPlany paused it for 60 seconds/),
    ).toBeInTheDocument();
    // Collapsed until Technical details is clicked.
    expect(screen.queryByText(loopAlert.tokenPrefix)).not.toBeInTheDocument();
    expect(screen.queryByText(loopAlert.errorCode)).not.toBeInTheDocument();
    expect(
      screen.queryByText("<script>alert(1)</script>"),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Technical details" }));
    expect(screen.getByText(loopAlert.tokenPrefix)).toBeInTheDocument();
    expect(screen.getByText(loopAlert.errorCode)).toBeInTheDocument();
    expect(screen.getByText("<script>alert(1)</script>")).toBeInTheDocument();
    expect(document.querySelector("script")).toBeNull();

    await user.click(
      screen.getByRole("button", { name: "Revoke failing key" }),
    );
    const dialog = screen.getByRole("alertdialog");
    expect(dialog).toHaveTextContent(loopAlert.tokenPrefix);
    await user.click(screen.getByRole("button", { name: "Revoke key" }));
    await waitFor(() => expect(revokeCalls).toEqual(["revoked"]));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });
});

describe("TC14: three AI Agent screens render live heartbeats and loop alerts", () => {
  const screenCopy = {
    en: {
      connected: "Connected",
      relative: "Active 20m ago",
      never: "Never connected",
      attention: "1 agent needs a loop check",
      checkPill: "Loop check needed",
      rowPill: "Looping",
      loopChipText: "Looping (1)",
      loopChipName: "Show only looping AI agents (1)",
    },
    vi: {
      connected: "Đang kết nối",
      relative: "Hoạt động 20 phút trước",
      never: "Chưa từng kết nối",
      attention: "1 AI Agent cần kiểm tra vòng lặp",
      checkPill: "Cần kiểm tra vòng lặp",
      rowPill: "Đang lặp lỗi",
      loopChipText: "Đang lặp lỗi (1)",
      loopChipName: "Chỉ hiện AI Agent đang lặp lỗi (1)",
    },
  };

  it.each(["en", "vi"] as const)(
    "TC14 (%s): /ai-agents List & Detail update Operational Status, render pills and banner disclosure",
    async (lang) => {
      setLanguage(lang);
      const copy = screenCopy[lang];
      const session = makeSession({
        user: { ...makeSession().user, id: "u-binh" },
      });
      let agents: MyAiAgentResponse[] = [
        makeAgent({
          id: "agent-live",
          handle: "binh.live",
          displayName: "Live Agent",
          lastSeenAt: recentIso(30),
        }),
        makeAgent({
          id: "agent-idle",
          handle: "binh.idle",
          displayName: "Idle Agent",
          lastSeenAt: minutesAgoIso(20),
        }),
        makeAgent({
          id: "agent-never",
          handle: "binh.never",
          displayName: "Never Agent",
          lastSeenAt: null,
        }),
        makeAgent({
          id: "agent-loop",
          handle: "binh.loop",
          displayName: "Loop Agent",
          lastSeenAt: recentIso(30),
          loopAlert: makeLoopAlert({ tokenPrefix: "op_pat_loop001" }),
        }),
      ];
      const scopes = [makeScope()];

      mockFetch({
        "GET /api/auth/session": () => jsonResponse(200, session),
        "GET /api/workspaces": () =>
          jsonResponse(200, {
            workspaces: [acmeWorkspace],
            lastWorkspaceSlug: "acme",
          }),
        "GET /api/users/me/ai-agents": () =>
          jsonResponse(200, { items: agents, maxQuota: 20 }),
        "GET /api/users/me/ai-agents/agent-loop/tokens": () =>
          jsonResponse(200, {
            items: [
              {
                id: "pat-loop-1",
                name: "Looping key",
                tokenPrefix: "op_pat_7f3a9c1e",
                expiresAt: "2027-01-01T00:00:00.000Z",
                lastUsedAt: null,
                lastUsedIp: null,
                revokedAt: null,
                revokeReason: null,
                createdAt: "2026-12-01T00:00:00.000Z",
              },
            ],
          }),
        "GET /api/users/me/ai-agents/agent-loop/project-scopes": () =>
          jsonResponse(200, { items: scopes }),
        "POST /api/users/me/ai-agents/agent-loop/tokens/pat-loop-1/revoke":
          () => {
            agents = agents.map((agent) =>
              agent.id === "agent-loop"
                ? { ...agent, loopAlert: null, activeTokenCount: 0 }
                : agent,
            );
            return jsonResponse(200, {
              id: "pat-loop-1",
              name: "Looping key",
              tokenPrefix: "op_pat_7f3a9c1e",
              expiresAt: "2027-01-01T00:00:00.000Z",
              lastUsedAt: null,
              lastUsedIp: null,
              revokedAt: "2026-12-15T10:01:00.000Z",
              revokeReason: "owner_revoked",
              createdAt: "2026-12-01T00:00:00.000Z",
            });
          },
      });

      const { user } = renderAppAt("/ai-agents");
      expect(await screen.findByText("Live Agent")).toBeInTheDocument();
      expect(screen.getAllByText(copy.connected).length).toBeGreaterThan(0);
      expect(screen.getByText(copy.relative)).toBeInTheDocument();
      expect(screen.getByText(copy.never)).toBeInTheDocument();
      expect(screen.getByText(copy.attention)).toBeInTheDocument();
      expect(screen.getByText(copy.checkPill)).toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: /@binh\.loop/ }));
      expect(
        await screen.findByText(
          lang === "en"
            ? "AI Agent is stuck in a failing request loop"
            : "AI Agent đang bị kẹt vòng lặp gọi lỗi",
        ),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", {
          name: lang === "en" ? "Technical details" : "Chi tiết kỹ thuật",
        }),
      ).toBeInTheDocument();
      expect(screen.queryByText("op_pat_loop001")).not.toBeInTheDocument();

      await user.click(
        screen.getByRole("button", {
          name: lang === "en" ? "Technical details" : "Chi tiết kỹ thuật",
        }),
      );
      expect(screen.getByText("op_pat_loop001")).toBeInTheDocument();
      expect(screen.getByText("VALIDATION_ERROR")).toBeInTheDocument();
      expect(
        screen.getByText("/workspaces/:slug/projects/:identifier/work-items"),
      ).toBeInTheDocument();

      await user.click(
        screen.getByRole("button", {
          name: lang === "en" ? "Revoke failing key" : "Thu hồi khoá đang lỗi",
        }),
      );
      await user.click(
        screen.getByRole("button", {
          name: lang === "en" ? "Revoke key" : "Thu hồi khoá",
        }),
      );
      await waitFor(() =>
        expect(screen.queryByText("op_pat_loop001")).not.toBeInTheDocument(),
      );
      expect(
        screen.queryByRole("button", {
          name: lang === "en" ? "Technical details" : "Chi tiết kỹ thuật",
        }),
      ).not.toBeInTheDocument();
    },
  );

  it.each(["en", "vi"] as const)(
    "TC14 (%s): Project Settings AI Agents renders heartbeat states and loop pill",
    async (lang) => {
      setLanguage(lang);
      const copy = screenCopy[lang];
      const items: ProjectAiAgentItemResponse[] = [
        {
          agentId: "agent-live",
          handle: "binh.live",
          displayName: "Live Agent",
          isAgentActive: true,
          isEnabled: true,
          scopedRole: "contributor",
          effectiveRole: "contributor",
          blockedAt: null,
          blockedById: null,
          lastSeenAt: recentIso(30),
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
        },
        {
          agentId: "agent-idle",
          handle: "binh.idle",
          displayName: "Idle Agent",
          isAgentActive: true,
          isEnabled: true,
          scopedRole: "viewer",
          effectiveRole: "viewer",
          blockedAt: null,
          blockedById: null,
          lastSeenAt: minutesAgoIso(20),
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
        },
        {
          agentId: "agent-never",
          handle: "binh.never",
          displayName: "Never Agent",
          isAgentActive: true,
          isEnabled: true,
          scopedRole: "viewer",
          effectiveRole: "viewer",
          blockedAt: null,
          blockedById: null,
          lastSeenAt: null,
          loopAlert: makeLoopAlert(),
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
      ];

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
          jsonResponse(200, { items, total: items.length }),
      });

      renderAppAt("/acme/projects/OPS/settings/ai-agents");

      expect(await screen.findByText("@binh.live")).toBeInTheDocument();
      expect(screen.getByText(copy.connected)).toBeInTheDocument();
      expect(screen.getByText(copy.relative)).toBeInTheDocument();
      expect(screen.getByText(copy.never)).toBeInTheDocument();
      expect(screen.getByText(copy.rowPill)).toBeInTheDocument();
    },
  );

  it.each(["en", "vi"] as const)(
    "TC14 (%s): /admin/ai-agents renders heartbeat states, row loop pills, and Looping chip filter",
    async (lang) => {
      setLanguage(lang);
      const copy = screenCopy[lang];
      const session = makeSession({
        user: { ...makeSession().user, isInstanceAdmin: true },
      });
      const agents: AdminAiAgentResponse[] = [
        {
          id: "agent-live",
          handle: "binh.live",
          displayName: "Live Agent",
          isActive: true,
          adminDeactivatedAt: null,
          lastSeenAt: recentIso(30),
          loopAlert: null,
          enabledProjectCount: 1,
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
          id: "agent-idle",
          handle: "binh.idle",
          displayName: "Idle Agent",
          isActive: true,
          adminDeactivatedAt: null,
          lastSeenAt: minutesAgoIso(20),
          loopAlert: null,
          enabledProjectCount: 1,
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
          id: "agent-never",
          handle: "binh.never",
          displayName: "Never Agent",
          isActive: true,
          adminDeactivatedAt: null,
          lastSeenAt: null,
          loopAlert: makeLoopAlert(),
          enabledProjectCount: 1,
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
      ];

      const fetchSpy = mockFetch({
        "GET /api/auth/session": () => jsonResponse(200, session),
        "GET /api/workspaces": () =>
          jsonResponse(200, {
            workspaces: [acmeWorkspace],
            lastWorkspaceSlug: acmeWorkspace.slug,
          }),
        "GET /api/admin/ai-agents": () => {
          const lastInput = String(fetchSpy.mock.calls.at(-1)?.[0] ?? "");
          const looping =
            new URL(lastInput, "http://localhost").searchParams.get(
              "looping",
            ) === "true";
          const loopingCount = agents.filter(
            (agent) => agent.loopAlert !== null,
          ).length;
          const items = looping
            ? agents.filter((agent) => agent.loopAlert !== null)
            : agents;
          return jsonResponse(200, {
            items,
            total: items.length,
            page: 1,
            pageSize: 25,
            loopingCount,
          });
        },
      });

      const { router, user } = renderAppAt("/admin/ai-agents");

      expect(await screen.findByText("@binh.live")).toBeInTheDocument();
      expect(screen.getByText(copy.connected)).toBeInTheDocument();
      expect(screen.getByText(copy.relative)).toBeInTheDocument();
      expect(screen.getByText(copy.never)).toBeInTheDocument();
      expect(screen.getByText(copy.rowPill)).toBeInTheDocument();
      const chip = screen.getByRole("button", { name: copy.loopChipName });
      expect(chip).toHaveTextContent(copy.loopChipText);

      await user.click(chip);
      expect(router.state.location.search).toContain("looping=1");
      await waitFor(() =>
        expect(screen.queryByText("@binh.live")).not.toBeInTheDocument(),
      );
      expect(screen.getByText("@binh.never")).toBeInTheDocument();
    },
  );
});
