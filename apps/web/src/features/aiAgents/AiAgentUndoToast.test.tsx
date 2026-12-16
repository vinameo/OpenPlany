import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AppUiProvider } from "@repo/ui";
import { Notifications, notifications } from "@mantine/notifications";
import { afterEach, describe, expect, it, vi } from "vitest";
import { showAiAgentUndoNotification } from "./aiAgentNotifications";

afterEach(() => {
  cleanup();
  notifications.clean();
  vi.restoreAllMocks();
});

describe("AiAgentUndoToast — TC14", () => {
  it("TC14: rapid consecutive actions mount a fresh enabled Undo toast and failed Undo emits zero console.error", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const user = userEvent.setup();
    render(
      <AppUiProvider>
        <Notifications />
      </AppUiProvider>,
    );

    let resolveFirst!: () => void;
    showAiAgentUndoNotification({
      message: "First reversible action",
      undoLabel: "Undo",
      onUndo: () =>
        new Promise<void>((resolve) => {
          resolveFirst = resolve;
        }),
    });
    const firstUndo = await screen.findByRole("button", { name: "Undo" });
    await user.click(firstUndo);
    await waitFor(() => expect(firstUndo).toBeDisabled());

    // A second reversible action within < 250ms replaces the closing toast.
    showAiAgentUndoNotification({
      message: "Second reversible action",
      undoLabel: "Undo",
      onUndo: async () => {},
    });
    expect(
      await screen.findByText("Second reversible action"),
    ).toBeInTheDocument();
    const secondUndo = await screen.findByRole("button", { name: "Undo" });
    expect(secondUndo).toBeEnabled();
    expect(secondUndo).not.toHaveAttribute("data-loading");

    // A failing inverse mutation re-enables Undo without console.error.
    showAiAgentUndoNotification({
      message: "Failing reversible action",
      undoLabel: "Undo",
      onUndo: async () => {
        throw new Error("undo failed");
      },
    });
    const failingUndo = await screen.findByRole("button", { name: "Undo" });
    await user.click(failingUndo);
    await waitFor(() => expect(failingUndo).toBeEnabled());
    expect(errorSpy).not.toHaveBeenCalled();
    resolveFirst();
  });
});
