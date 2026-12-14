import { notifications } from "@mantine/notifications";
import { AiAgentUndoToast } from "./AiAgentUndoToast";

export const AI_AGENT_UNDO_NOTIFICATION_ID = "ai-agent-undo";

export interface AiAgentUndoNotificationOptions {
  message: string;
  undoLabel: string;
  onUndo: () => Promise<void>;
}

/**
 * Shared reversible-action Toast: replaces the previous toast deterministically
 * via the fixed notification id and disables Undo while the inverse mutation runs.
 */
export function showAiAgentUndoNotification({
  message,
  undoLabel,
  onUndo,
}: AiAgentUndoNotificationOptions): void {
  notifications.show({
    id: AI_AGENT_UNDO_NOTIFICATION_ID,
    autoClose: 4500,
    message: (
      <AiAgentUndoToast
        message={message}
        undoLabel={undoLabel}
        onUndo={onUndo}
      />
    ),
  });
}
