import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AppUiProvider } from "@repo/ui";
import { Notifications } from "@mantine/notifications";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AgentPatItemResponse, MyAiAgentResponse } from "@repo/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setLanguage } from "../../i18n";
import { apiError, jsonResponse, mockFetch } from "../../test/fetchMock";
import { AgentConnectionKeysPanel } from "./AgentConnectionKeysPanel";

const DAY_MS = 24 * 60 * 60 * 1000;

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

function makePat(
  overrides: Partial<AgentPatItemResponse> = {},
): AgentPatItemResponse {
  return {
    id: "pat-1",
    name: "MacBook Pro M3",
    tokenPrefix: "op_pat_7f3a9c1e",
    expiresAt: new Date(Date.now() + 89 * DAY_MS).toISOString(),
    lastUsedAt: null,
    lastUsedIp: null,
    revokedAt: null,
    revokeReason: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    ...overrides,
  };
}

interface PanelHarness {
  user: ReturnType<typeof userEvent.setup>;
  setItems: (items: AgentPatItemResponse[]) => void;
}

function renderPanel(
  agent: MyAiAgentResponse,
  initialItems: AgentPatItemResponse[],
): PanelHarness {
  let items = initialItems;
  mockFetch({
    "GET /api/users/me/ai-agents/agent-1/tokens": () =>
      jsonResponse(200, { items }),
    "POST /api/users/me/ai-agents/agent-1/tokens/pat-1/revoke": () => {
      items = items.map((item) =>
        item.id === "pat-1"
          ? {
              ...item,
              revokedAt: new Date().toISOString(),
              revokeReason: "owner_revoked" as const,
            }
          : item,
      );
      return jsonResponse(
        200,
        items.find((item) => item.id === "pat-1"),
      );
    },
  });

  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <AppUiProvider>
      <Notifications />
      <QueryClientProvider client={queryClient}>
        <AgentConnectionKeysPanel agent={agent} />
      </QueryClientProvider>
    </AppUiProvider>,
  );
  return {
    user: userEvent.setup(),
    setItems: (next) => {
      items = next;
    },
  };
}

afterEach(() => {
  cleanup();
  setLanguage("en");
  vi.unstubAllGlobals();
});

describe("AgentConnectionKeysPanel — TC18", () => {
  it("TC18 (en): shows active and expiring keys upfront, collapses archived history with attribution, and revokes through the passwordless alertdialog", async () => {
    const active = makePat();
    const expiring = makePat({
      id: "pat-2",
      name: "Máy bàn văn phòng",
      tokenPrefix: "op_pat_4d9e2b8a",
      expiresAt: new Date(Date.now() + 4 * DAY_MS).toISOString(),
      lastUsedAt: new Date().toISOString(),
    });
    const expired = makePat({
      id: "pat-3",
      name: "Laptop cũ",
      tokenPrefix: "op_pat_00000000",
      expiresAt: new Date(Date.now() - DAY_MS).toISOString(),
    });
    const adminRevoked = makePat({
      id: "pat-4",
      name: "Leaked key",
      tokenPrefix: "op_pat_11111111",
      revokedAt: new Date().toISOString(),
      revokeReason: "admin_emergency",
    });

    const { user } = renderPanel(makeAgent(), [
      active,
      expiring,
      expired,
      adminRevoked,
    ]);

    // Active and expiring keys stay upfront with the 2/2 counter.
    expect(await screen.findByText("MacBook Pro M3")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Computer Connection Keys" }),
    ).toBeInTheDocument();
    expect(screen.getByText("2 / 2")).toBeInTheDocument();
    expect(screen.getByText("MacBook Pro M3")).toBeInTheDocument();
    expect(screen.getByText("op_pat_7f3a9c1e")).toBeInTheDocument();
    expect(screen.getByText("Active", { exact: true })).toBeInTheDocument();
    expect(
      screen.getByText("Never used · Expires in 89 days"),
    ).toBeInTheDocument();
    expect(screen.getByText("Expiring soon")).toBeInTheDocument();
    expect(screen.getByText(/Expires in 4 days/)).toBeInTheDocument();

    // At 2/2 the create button is disabled with its helper note.
    const createButton = screen.getByRole("button", {
      name: "+ Create connection key",
    });
    expect(createButton).toBeDisabled();
    expect(
      screen.getByText(
        "Revoke an active key first — an AI agent can hold at most 2 active keys.",
      ),
    ).toBeInTheDocument();

    // Expired and revoked history is collapsed behind the disclosure.
    expect(screen.queryByText("Laptop cũ")).not.toBeInTheDocument();
    expect(screen.queryByText("Leaked key")).not.toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "View 2 archived keys" }),
    );
    expect(screen.getByText("Laptop cũ")).toBeInTheDocument();
    expect(screen.getByText("Expired", { exact: true })).toBeInTheDocument();
    expect(screen.getByText("Leaked key")).toBeInTheDocument();
    expect(
      screen.getByText("Emergency revoked by Instance admin"),
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Hide archived keys" }),
    );
    expect(screen.queryByText("Laptop cũ")).not.toBeInTheDocument();

    // Owner revoke: specific passwordless alertdialog naming device & prefix.
    await user.click(
      screen.getByRole("button", {
        name: "Revoke key MacBook Pro M3 (op_pat_7f3a9c1e)",
      }),
    );
    const dialog = screen.getByRole("alertdialog");
    expect(dialog).toHaveTextContent('Revoke key "MacBook Pro M3"?');
    expect(dialog).toHaveTextContent(
      "The key op_pat_7f3a9c1e stops working immediately.",
    );
    expect(screen.queryByLabelText("Current password")).not.toBeInTheDocument();

    // Escape keeps the key (explicit choice only).
    screen.getByRole("button", { name: "Revoke key" }).focus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByText("2 / 2")).toBeInTheDocument();

    // Keep dismisses without revoking.
    await user.click(
      screen.getByRole("button", {
        name: "Revoke key MacBook Pro M3 (op_pat_7f3a9c1e)",
      }),
    );
    await user.click(screen.getByRole("button", { name: "Keep" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByText("2 / 2")).toBeInTheDocument();

    // Confirm: passwordless 1-click revoke moves the key to archived history.
    await user.click(
      screen.getByRole("button", {
        name: "Revoke key MacBook Pro M3 (op_pat_7f3a9c1e)",
      }),
    );
    await user.click(screen.getByRole("button", { name: "Revoke key" }));
    await waitFor(() => expect(screen.getByText("1 / 2")).toBeInTheDocument());
    expect(
      await screen.findByText('Revoked key "MacBook Pro M3"'),
    ).toBeInTheDocument();
    expect(createButton).toBeEnabled();

    // The revoked key collapses into the archived disclosure with attribution.
    expect(screen.queryByText("MacBook Pro M3")).not.toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "View 3 archived keys" }),
    );
    expect(screen.getByText("MacBook Pro M3")).toBeInTheDocument();
    expect(screen.getByText("Revoked by you")).toBeInTheDocument();
  });

  it("TC18 (vi): giữ nguyên tiếng Việt cho panel, nhãn trạng thái và hộp xác nhận thu hồi", async () => {
    setLanguage("vi");
    const { user } = renderPanel(makeAgent(), [
      makePat(),
      makePat({
        id: "pat-4",
        name: "Khoá bị lộ",
        tokenPrefix: "op_pat_11111111",
        revokedAt: new Date().toISOString(),
        revokeReason: "admin_emergency",
      }),
    ]);

    expect(await screen.findByText("MacBook Pro M3")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Khoá kết nối máy tính" }),
    ).toBeInTheDocument();
    expect(screen.getByText("1 / 2")).toBeInTheDocument();
    expect(screen.getByText("Đang hoạt động")).toBeInTheDocument();
    expect(screen.getByText("Thu hồi", { exact: true })).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Xem 1 khoá đã lưu trữ" }),
    );
    expect(
      screen.getByText("Đã bị Instance admin thu hồi khẩn cấp"),
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", {
        name: "Thu hồi khoá MacBook Pro M3 (op_pat_7f3a9c1e)",
      }),
    );
    const dialog = screen.getByRole("alertdialog");
    expect(dialog).toHaveTextContent('Thu hồi khoá "MacBook Pro M3"?');
    await user.click(screen.getByRole("button", { name: "Thu hồi khoá" }));
    await waitFor(() => expect(screen.getByText("0 / 2")).toBeInTheDocument());
    expect(
      await screen.findByText('Đã thu hồi khoá "MacBook Pro M3"'),
    ).toBeInTheDocument();
  });

  it("renders the empty state for an agent without keys", async () => {
    renderPanel(makeAgent(), []);

    expect(
      await screen.findByText("No connection keys yet"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Create a key so an AI tool on this computer can connect to OpenPlany as @binh.coder-1.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("0 / 2")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "+ Create connection key" }),
    ).toBeEnabled();
  });

  it("disables minting for an inactive (held) agent but keeps listing and revoking available", async () => {
    const { user } = renderPanel(
      makeAgent({ isActive: false, deactivatedByAdmin: true }),
      [makePat()],
    );

    expect(await screen.findByText("MacBook Pro M3")).toBeInTheDocument();
    expect(
      await screen.findByText(
        "Activate this AI agent to create connection keys.",
      ),
    ).toBeInTheDocument();
    const createButton = screen.getByRole("button", {
      name: "+ Create connection key",
    });
    expect(createButton).toBeDisabled();

    // A held agent may still list and revoke (design.md Clarifications).
    await user.click(
      screen.getByRole("button", {
        name: "Revoke key MacBook Pro M3 (op_pat_7f3a9c1e)",
      }),
    );
    await user.click(screen.getByRole("button", { name: "Revoke key" }));
    await waitFor(() => expect(screen.getByText("0 / 2")).toBeInTheDocument());
  });

  it("renders the load error with retry and recovers", async () => {
    let shouldFail = true;
    mockFetch({
      "GET /api/users/me/ai-agents/agent-1/tokens": () => {
        if (shouldFail) return apiError(500, "INTERNAL_ERROR", "boom");
        return jsonResponse(200, { items: [makePat()] });
      },
    });
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <AppUiProvider>
        <QueryClientProvider client={queryClient}>
          <AgentConnectionKeysPanel agent={makeAgent()} />
        </QueryClientProvider>
      </AppUiProvider>,
    );
    const user = userEvent.setup();

    expect(
      await screen.findByText("Couldn't load connection keys."),
    ).toBeInTheDocument();
    shouldFail = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("MacBook Pro M3")).toBeInTheDocument();
  });
});
