import { notifications } from "@mantine/notifications";
import { AiAgentUndoToast } from "./AiAgentUndoToast";

export const AI_AGENT_UNDO_NOTIFICATION_ID = "ai-agent-undo";

let undoNotificationSeq = 0;

export interface AiAgentUndoNotificationOptions {
  message: string;
  undoLabel: string;
  onUndo: () => Promise<void>;
}

export function hideAiAgentUndoNotification(): void {
  notifications.hide(AI_AGENT_UNDO_NOTIFICATION_ID);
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
  // Mantine ignores show() when an item with the same id is still visible,
  // so hide the previous toast first to replace it and reset its timer.
  notifications.hide(AI_AGENT_UNDO_NOTIFICATION_ID);
  notifications.show({
    id: AI_AGENT_UNDO_NOTIFICATION_ID,
    autoClose: 4500,
    message: (
      <AiAgentUndoToast
        key={++undoNotificationSeq}
        message={message}
        undoLabel={undoLabel}
        onUndo={onUndo}
      />
    ),
  });
}
