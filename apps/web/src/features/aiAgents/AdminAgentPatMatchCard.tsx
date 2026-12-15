import { useState } from "react";
import {
  Alert,
  Badge,
  Button,
  Group,
  Paper,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useTranslation } from "react-i18next";
import type { AdminAgentPatItemResponse } from "@repo/contracts";
import { mapAgentPatError } from "./agentPatErrors";
import { useRevokeAdminAgentPatMutation } from "./api/aiAgentQueries";
import { AiAgentSponsorCell } from "./AiAgentCells";
import { AgentPatRevokeDialog } from "./AgentPatRevokeDialog";
import classes from "./AdminAgentPatMatchCard.module.css";

export interface AdminAgentPatMatchCardProps {
  item: AdminAgentPatItemResponse;
}

/**
 * Leaked Key Match incident card on `/admin/ai-agents` (design §4): shown above
 * the directory table when the Smart Search input carries a `op_pat_` prefix.
 * Emergency Revoke is passwordless — admins revoke leaked keys, they never
 * mint PATs.
 */
export function AdminAgentPatMatchCard({ item }: AdminAgentPatMatchCardProps) {
  const { t } = useTranslation();
  const revokeMutation = useRevokeAdminAgentPatMutation();

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [revokeError, setRevokeError] = useState<string | null>(null);

  const isRevoked = item.revokedAt !== null;

  async function handleConfirmRevoke() {
    setRevokeError(null);
    try {
      const updated = await revokeMutation.mutateAsync(item.id);
      notifications.show({
        message: t("agentPat:admin.emergencyRevokedToast", {
          name: updated.name,
        }),
      });
      setConfirmOpen(false);
    } catch (err: unknown) {
      setConfirmOpen(false);
      setRevokeError(mapAgentPatError(err, t).message);
    }
  }

  return (
    <Paper
      withBorder
      radius="md"
      p="md"
      className={classes.card}
      data-slot="leaked-key-match"
    >
      <Stack gap="xs">
        <Group justify="space-between" align="center" wrap="wrap" gap="xs">
          <Title order={4} size="h5">
            {t("agentPat:admin.leakedTitle")}
          </Title>
          <Badge size="xs" variant="light" color={isRevoked ? "gray" : "red"}>
            {isRevoked
              ? t("agentPat:status.revoked")
              : t("agentPat:status.active")}
          </Badge>
        </Group>

        {!isRevoked && (
          <Text size="sm" c="dimmed">
            {t("agentPat:admin.leakedDescription")}
          </Text>
        )}

        {revokeError && (
          <Alert color="red" role="alert">
            {revokeError}
          </Alert>
        )}

        <div className={classes.matchRow}>
          <div>
            <Text size="xs" c="dimmed">
              {t("agentPat:admin.deviceLabel")}
            </Text>
            <Group gap="xs" wrap="wrap" mt={2}>
              <Text fw={600} size="sm">
                {item.name}
              </Text>
              <Text size="xs" className={classes.tokenPrefix}>
                {item.tokenPrefix}
              </Text>
            </Group>
          </div>
          <div>
            <Text size="xs" c="dimmed">
              {t("agentPat:admin.agentLabel")}
            </Text>
            <Text size="sm" mt={2} className={classes.tokenPrefix}>
              {`@${item.handle}`}
            </Text>
          </div>
        </div>

        <div className={classes.matchRow}>
          <div>
            <Text size="xs" c="dimmed">
              {t("agentPat:admin.sponsorLabel")}
            </Text>
            <div className={classes.sponsorCell}>
              <AiAgentSponsorCell owner={item.owner} />
            </div>
          </div>
          <div>
            <Text size="xs" c="dimmed">
              {t("agentPat:admin.lastUsedIpLabel")}
            </Text>
            <Text size="sm" mt={2} className={classes.tokenPrefix}>
              {item.lastUsedIp ?? t("agentPat:panel.lastUsedNever")}
            </Text>
          </div>
        </div>

        {!isRevoked && (
          <Group justify="flex-end">
            <Button
              color="red"
              onClick={() => setConfirmOpen(true)}
              loading={revokeMutation.isPending}
            >
              {t("agentPat:admin.emergencyRevokeButton")}
            </Button>
          </Group>
        )}
      </Stack>

      {confirmOpen && (
        <AgentPatRevokeDialog
          opened
          title={t("agentPat:admin.emergencyRevokeTitle", { name: item.name })}
          body={t("agentPat:admin.emergencyRevokeBody", {
            prefix: item.tokenPrefix,
          })}
          keepLabel={t("agentPat:revoke.keep")}
          confirmLabel={t("agentPat:admin.emergencyRevokeConfirm")}
          pending={revokeMutation.isPending}
          onKeep={() => setConfirmOpen(false)}
          onConfirm={() => void handleConfirmRevoke()}
        />
      )}
    </Paper>
  );
}
