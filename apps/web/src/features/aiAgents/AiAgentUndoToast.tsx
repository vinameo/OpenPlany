import { useState } from "react";
import { Button, Group, Text } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { AI_AGENT_UNDO_NOTIFICATION_ID } from "./aiAgentNotifications";

export interface AiAgentUndoToastProps {
  message: string;
  undoLabel: string;
  onUndo: () => Promise<void>;
}

export function AiAgentUndoToast({
  message,
  undoLabel,
  onUndo,
}: AiAgentUndoToastProps) {
  const [isUndoing, setIsUndoing] = useState(false);

  async function handleUndo(): Promise<void> {
    if (isUndoing) return;
    setIsUndoing(true);
    try {
      await onUndo();
      notifications.hide(AI_AGENT_UNDO_NOTIFICATION_ID);
    } catch (err: unknown) {
      console.error("AI Agent undo failed", err);
      setIsUndoing(false);
    }
  }

  return (
    <Group justify="space-between" gap="sm" wrap="nowrap">
      <Text size="sm">{message}</Text>
      <Button
        size="compact-xs"
        variant="subtle"
        disabled={isUndoing}
        loading={isUndoing}
        onClick={() => void handleUndo()}
      >
        {undoLabel}
      </Button>
    </Group>
  );
}
