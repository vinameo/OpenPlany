import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AppUiProvider } from "@repo/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  buildOpenPlanyMcpConfigSnippet,
  type AgentPatCreatedResponse,
  type AgentPatItemResponse,
  type CreateAgentPatRequest,
  type MyAiAgentResponse,
} from "@repo/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setLanguage } from "../../i18n";
import { apiError, jsonResponse, mockFetch } from "../../test/fetchMock";
import { useMyAgentPatsQuery } from "./api/aiAgentQueries";
import { IssueAgentPatModal } from "./IssueAgentPatModal";

const rawToken = `op_pat_${"a".repeat(43)}`;
const tokenPrefix = rawToken.slice(0, 15);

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

function makeCreated(): AgentPatCreatedResponse {
  return {
    id: "pat-new",
    name: "MacBook M3",
    tokenPrefix,
    rawToken,
    expiresAt: new Date(Date.now() + 90 * 86400000).toISOString(),
    createdAt: new Date().toISOString(),
  };
}

function renderModal() {
  const created = makeCreated();
  const issued: CreateAgentPatRequest[] = [];
  let items: AgentPatItemResponse[] = [];

  mockFetch({
    "GET /api/users/me/ai-agents/agent-1/tokens": () =>
      jsonResponse(200, { items }),
    "POST /api/users/me/ai-agents/agent-1/tokens": (init) => {
      const body = JSON.parse(String(init?.body)) as CreateAgentPatRequest;
      issued.push(body);
      if (body.currentPassword === "correct-pass") {
        items = [
          {
            id: created.id,
            name: created.name,
            tokenPrefix: created.tokenPrefix,
            expiresAt: created.expiresAt,
            lastUsedAt: null,
            lastUsedIp: null,
            revokedAt: null,
            revokeReason: null,
            createdAt: created.createdAt,
          },
          ...items,
        ];
        return jsonResponse(201, created);
      }
      return apiError(400, "CURRENT_PASSWORD_INCORRECT", "wrong password", {
        fields: { currentPassword: "wrong password" },
      });
    },
  });

  const onClose = vi.fn();
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  // Mirrors the panel: a subscribed token-list query lives beside the modal,
  // so the post-mint cache update is observable.
  function PatListProbe() {
    useMyAgentPatsQuery("agent-1");
    return null;
  }
  render(
    <AppUiProvider>
      <QueryClientProvider client={queryClient}>
        <PatListProbe />
        <IssueAgentPatModal opened agent={makeAgent()} onClose={onClose} />
      </QueryClientProvider>
    </AppUiProvider>,
  );
  return { onClose, issued, queryClient, user: userEvent.setup() };
}

/**
 * jsdom has no `navigator.clipboard`; the modal's copy buttons write through
 * `useClipboard`, so the tests stub `writeText` and assert its payload.
 */
function stubClipboard(): ReturnType<typeof vi.fn> {
  const writeTextMock = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText: writeTextMock },
    configurable: true,
    writable: true,
  });
  return writeTextMock;
}

afterEach(() => {
  cleanup();
  setLanguage("en");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("IssueAgentPatModal — TC17", () => {
  it("TC17 (en): wrong password preserves inputs and clears the inline error on edit; success transitions in-modal to the one-time MCP copy step, which never caches rawToken and wipes it on close", async () => {
    const { user, onClose, issued, queryClient } = renderModal();
    // The clipboard stub is installed after `userEvent.setup()`, which
    // attaches its own clipboard stub to the view (WorkspaceUrlField tests
    // follow the same order).
    const writeTextMock = stubClipboard();

    // Step 1 fields: device name, 90-day default preset, Re-authentication.
    // The password field is a plain controlled PasswordInput (never readOnly,
    // no paste interception), so typing and clipboard paste share this path.
    const nameInput = screen.getByRole("textbox", { name: "Device name" });
    const expiresSelect = screen.getByRole("combobox", { name: "Expires in" });
    // Password inputs are queried by label: RTL's role map does not give
    // `<input type="password">` the textbox role (ChangeMyPasswordModal tests
    // follow the same convention).
    const passwordInput = screen.getByLabelText("Current password");

    expect(expiresSelect).toHaveValue("90");
    expect(
      Array.from(
        within(expiresSelect).getAllByRole("option"),
        (option) => option.textContent ?? "",
      ),
    ).toEqual([
      "30 days",
      "60 days",
      "90 days — Recommended",
      "180 days",
      "365 days",
    ]);

    await user.type(nameInput, "  MacBook M3  ");
    await user.type(passwordInput, "wrong-pass");

    // Wrong password: inline error under the field, name and preset preserved.
    await user.click(screen.getByRole("button", { name: "Create key" }));
    expect(
      await screen.findByText("Your current password is incorrect."),
    ).toBeInTheDocument();
    expect(nameInput).toHaveValue("  MacBook M3  ");
    expect(expiresSelect).toHaveValue("90");
    expect(issued.at(-1)?.currentPassword).toBe("wrong-pass");

    // error-clears-on-fix: editing the password removes the inline error.
    await user.type(passwordInput, "!");
    expect(
      screen.queryByText("Your current password is incorrect."),
    ).not.toBeInTheDocument();

    // Show/hide eye toggle flips the input type and its own aria-label.
    await user.click(screen.getByRole("button", { name: "Show password" }));
    expect(passwordInput).toHaveAttribute("type", "text");
    await user.click(screen.getByRole("button", { name: "Hide password" }));
    expect(passwordInput).toHaveAttribute("type", "password");

    // Correct password: the SAME dialog transitions to the connection step.
    await user.clear(passwordInput);
    await user.type(passwordInput, "correct-pass");
    await user.click(screen.getByRole("button", { name: "Create key" }));

    expect(await screen.findByText("Connect your AI tool")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Copy the configuration now — OpenPlany will never show this key again.",
      ),
    ).toBeInTheDocument();

    // The submitted DTO is trimmed and carries the chosen preset (L9).
    expect(issued.at(-1)).toEqual({
      name: "MacBook M3",
      expiresInDays: 90,
      currentPassword: "correct-pass",
    });

    // Primary CTA copies the Remote HTTP MCP JSON for <origin>/api/mcp.
    await user.click(
      screen.getByRole("button", { name: "Copy MCP configuration (JSON)" }),
    );
    await waitFor(() =>
      expect(writeTextMock).toHaveBeenCalledWith(
        buildOpenPlanyMcpConfigSnippet(window.location.origin, rawToken),
      ),
    );
    expect(await screen.findByText("Copied MCP configuration")).toBeVisible();

    // Collapsible raw op_pat_ disclosure + Copy raw key.
    await user.click(
      screen.getByRole("button", { name: "Or view raw op_pat_ key" }),
    );
    expect(screen.getByText(rawToken)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Copy raw key" }));
    await waitFor(() => expect(writeTextMock).toHaveBeenCalledWith(rawToken));
    expect(await screen.findByText("Copied raw key")).toBeVisible();

    // closeOnClickOutside={false}: clicking the overlay keeps the dialog open.
    const overlay = document.querySelector('[data-fixed="true"]');
    expect(overlay).not.toBeNull();
    await user.click(overlay as HTMLElement);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText(rawToken)).toBeInTheDocument();

    // Memory hygiene: the raw token never entered the TanStack caches —
    // only the 15-char prefix metadata did, and no mutation was cached.
    const cacheDump = JSON.stringify({
      queries: queryClient
        .getQueryCache()
        .getAll()
        .map((q) => q.state.data),
      mutations: queryClient
        .getMutationCache()
        .getAll()
        .map((m) => m.state.data),
    });
    expect(cacheDump).not.toContain(rawToken);
    expect(cacheDump).toContain(tokenPrefix);
    expect(queryClient.getMutationCache().getAll()).toHaveLength(0);

    // Closing zeroes the one-time secret out of React state.
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(screen.queryByText(rawToken)).not.toBeInTheDocument(),
    );
    expect(screen.queryByText("Connect your AI tool")).not.toBeInTheDocument();
  });

  it("TC17 (vi): the minting modal keeps Vietnamese copy through the same one-time flow", async () => {
    setLanguage("vi");
    const { user } = renderModal();
    stubClipboard();

    expect(screen.getByText("Tạo khoá kết nối")).toBeVisible();
    const nameInput = screen.getByRole("textbox", { name: "Tên thiết bị" });
    const passwordInput = screen.getByLabelText("Mật khẩu hiện tại");

    await user.type(nameInput, "MacBook M3");
    await user.type(passwordInput, "wrong-pass");
    await user.click(screen.getByRole("button", { name: "Tạo khoá" }));
    expect(
      await screen.findByText("Mật khẩu hiện tại của bạn không đúng."),
    ).toBeInTheDocument();
    expect(nameInput).toHaveValue("MacBook M3");

    await user.clear(passwordInput);
    await user.type(passwordInput, "correct-pass");
    await user.click(screen.getByRole("button", { name: "Tạo khoá" }));

    expect(
      await screen.findByText("Kết nối công cụ AI của bạn"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Sao chép cấu hình MCP (JSON)" }),
    ).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Hoặc xem khoá op_pat_ thô" }),
    );
    expect(screen.getByText(rawToken)).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Sao chép khoá thô" }),
    ).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Xong" }));
    await waitFor(() =>
      expect(screen.queryByText(rawToken)).not.toBeInTheDocument(),
    );
  });
});
