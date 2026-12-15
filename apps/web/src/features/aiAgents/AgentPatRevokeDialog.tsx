import { useId, type KeyboardEvent } from "react";
import {
  Button,
  FocusTrap,
  Group,
  Overlay,
  Paper,
  Portal,
  RemoveScroll,
  Text,
  Title,
} from "@mantine/core";
import classes from "./AgentPatRevokeDialog.module.css";

export interface AgentPatRevokeDialogProps {
  opened: boolean;
  /** Already-translated title, e.g. *Revoke key "MacBook Pro M3"?* */
  title: string;
  /** Already-translated consequence text naming the 15-char `tokenPrefix`. */
  body: string;
  keepLabel: string;
  confirmLabel: string;
  pending: boolean;
  onKeep: () => void;
  onConfirm: () => void;
}

/**
 * Passwordless destructive-confirmation `alertdialog` (design §4): names the
 * target device and its 15-char `tokenPrefix` and offers an explicit
 * `[Keep]` / confirm choice, so a stray click can never disconnect a running
 * workstation agent. Mantine's `Modal` hardcodes `role="dialog"`, so this is
 * composed from Mantine primitives to control the ARIA role, `aria-modal`,
 * focus trapping, and the Escape-to-Keep key handling.
 */
export function AgentPatRevokeDialog({
  opened,
  title,
  body,
  keepLabel,
  confirmLabel,
  pending,
  onKeep,
  onConfirm,
}: AgentPatRevokeDialogProps) {
  const titleId = useId();
  const bodyId = useId();

  if (!opened) {
    return null;
  }

  function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key === "Escape" && !pending) {
      event.preventDefault();
      onKeep();
    }
  }

  return (
    <Portal>
      <RemoveScroll enabled>
        <div className={classes.root}>
          <Overlay backgroundOpacity={0.55} blur={2} zIndex={1} />
          <div className={classes.inner}>
            <FocusTrap active>
              <Paper
                role="alertdialog"
                aria-modal="true"
                aria-labelledby={titleId}
                aria-describedby={bodyId}
                tabIndex={-1}
                withBorder
                shadow="xl"
                radius="md"
                p="lg"
                className={classes.dialog}
                onKeyDown={handleKeyDown}
              >
                <FocusTrap.InitialFocus />
                <Title order={4} id={titleId} className={classes.title}>
                  {title}
                </Title>
                <Text id={bodyId} size="sm" c="dimmed" className={classes.body}>
                  {body}
                </Text>
                <Group justify="flex-end" gap="sm" mt="md">
                  <Button variant="default" onClick={onKeep} disabled={pending}>
                    {keepLabel}
                  </Button>
                  <Button color="red" onClick={onConfirm} loading={pending}>
                    {confirmLabel}
                  </Button>
                </Group>
              </Paper>
            </FocusTrap>
          </div>
        </div>
      </RemoveScroll>
    </Portal>
  );
}
