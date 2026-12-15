import { useMemo, useState } from "react";
import {
  Alert,
  Badge,
  Button,
  Group,
  Loader,
  Stack,
  Text,
  Title,
  UnstyledButton,
} from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useTranslation } from "react-i18next";
import {
  PAT_EXPIRING_SOON_DAYS,
  PAT_MAX_ACTIVE_PER_AGENT,
  type AgentPatItemResponse,
  type MyAiAgentResponse,
} from "@repo/contracts";
import { languageLocale } from "../../i18n";
import { mapAgentPatError } from "./agentPatErrors";
import {
  useMyAgentPatsQuery,
  useRevokeMyAgentPatMutation,
} from "./api/aiAgentQueries";
import { AgentPatRevokeDialog } from "./AgentPatRevokeDialog";
import { IssueAgentPatModal } from "./IssueAgentPatModal";
import classes from "./AgentConnectionKeysPanel.module.css";

const DAY_MS = 24 * 60 * 60 * 1000;

interface AgentPatGrouping {
  /** Live keys (revoked_at IS NULL, not expired), including expiring-soon ones. */
  active: AgentPatItemResponse[];
  /** Historical keys: revoked or expired, collapsed by default. */
  archived: AgentPatItemResponse[];
}

function groupAgentPats(items: AgentPatItemResponse[]): AgentPatGrouping {
  const now = Date.now();
  const active: AgentPatItemResponse[] = [];
  const archived: AgentPatItemResponse[] = [];
  for (const item of items) {
    const expired =
      item.revokedAt === null && new Date(item.expiresAt).getTime() <= now;
    if (item.revokedAt !== null || expired) {
      archived.push(item);
    } else {
      active.push(item);
    }
  }
  return { active, archived };
}

/** Whole days left before expiry, at least 1 for keys expiring later today. */
function daysUntilExpiry(expiresAt: string): number {
  const msLeft = new Date(expiresAt).getTime() - Date.now();
  return Math.max(1, Math.ceil(msLeft / DAY_MS));
}

export interface AgentConnectionKeysPanelProps {
  agent: MyAiAgentResponse;
}

/**
 * Left-column **Computer Connection Keys (`0..2/2`)** panel of the `/ai-agents`
 * Detail View (design §4): active and expiring-soon (`<= 7d` amber) keys stay
 * upfront while expired and revoked history collapses behind an expandable
 * disclosure; revocation is a passwordless `alertdialog` away.
 */
export function AgentConnectionKeysPanel({
  agent,
}: AgentConnectionKeysPanelProps) {
  const { t } = useTranslation();
  const patsQuery = useMyAgentPatsQuery(agent.id);
  const revokeMutation = useRevokeMyAgentPatMutation();

  const [issueOpen, setIssueOpen] = useState(false);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<AgentPatItemResponse | null>(
    null,
  );
  const [panelError, setPanelError] = useState<string | null>(null);

  const items = useMemo(() => patsQuery.data?.items ?? [], [patsQuery.data]);
  const grouping = useMemo(() => groupAgentPats(items), [items]);
  const activeCount = patsQuery.data
    ? grouping.active.length
    : agent.activeTokenCount;

  const createDisabled =
    activeCount >= PAT_MAX_ACTIVE_PER_AGENT || !agent.isActive;
  const lastUsedFormatter = useMemo(
    () =>
      new Intl.DateTimeFormat(languageLocale(), {
        year: "numeric",
        month: "short",
        day: "numeric",
      }),
    [],
  );

  async function handleConfirmRevoke() {
    if (revokeTarget === null) return;
    const target = revokeTarget;
    setPanelError(null);
    try {
      await revokeMutation.mutateAsync({
        agentId: agent.id,
        tokenId: target.id,
      });
      notifications.show({
        message: t("agentPat:revoke.successToast", { name: target.name }),
      });
      setRevokeTarget(null);
    } catch (err: unknown) {
      setRevokeTarget(null);
      setPanelError(mapAgentPatError(err, t).message);
    }
  }

  function renderActiveRow(item: AgentPatItemResponse) {
    const daysLeft = daysUntilExpiry(item.expiresAt);
    const expiringSoon = daysLeft <= PAT_EXPIRING_SOON_DAYS;
    return (
      <div key={item.id} className={classes.keyRow}>
        <div className={classes.keyMeta}>
          <Group gap="xs" wrap="wrap">
            <Text fw={600} size="sm">
              {item.name}
            </Text>
            <Badge
              size="xs"
              variant="light"
              color={expiringSoon ? "yellow" : "teal"}
            >
              {expiringSoon
                ? t("agentPat:status.expiringSoon")
                : t("agentPat:status.active")}
            </Badge>
          </Group>
          <Text size="xs" c="dimmed" className={classes.tokenPrefix}>
            {item.tokenPrefix}
          </Text>
          <Text size="xs" c="dimmed">
            {item.lastUsedAt !== null
              ? t("agentPat:panel.lastUsed", {
                  date: lastUsedFormatter.format(new Date(item.lastUsedAt)),
                })
              : t("agentPat:panel.lastUsedNever")}
            {" · "}
            {t("agentPat:panel.expiresIn", { count: daysLeft })}
          </Text>
        </div>
        <Button
          variant="light"
          color="red"
          size="xs"
          disabled={revokeMutation.isPending}
          aria-label={t("agentPat:panel.revokeAriaLabel", {
            name: item.name,
            prefix: item.tokenPrefix,
          })}
          onClick={() => setRevokeTarget(item)}
        >
          {t("agentPat:panel.revokeButton")}
        </Button>
      </div>
    );
  }

  function renderArchivedRow(item: AgentPatItemResponse) {
    const isRevoked = item.revokedAt !== null;
    return (
      <div key={item.id} className={classes.archivedRow}>
        <Group gap="xs" wrap="wrap">
          <Text size="sm" c="dimmed">
            {item.name}
          </Text>
          <Badge size="xs" variant="light" color={isRevoked ? "red" : "gray"}>
            {isRevoked
              ? t("agentPat:status.revoked")
              : t("agentPat:status.expired")}
          </Badge>
        </Group>
        <Text size="xs" c="dimmed" className={classes.tokenPrefix}>
          {item.tokenPrefix}
        </Text>
        {item.revokeReason === "owner_revoked" && (
          <Text size="xs" c="dimmed">
            {t("agentPat:panel.revokedByYou")}
          </Text>
        )}
        {item.revokeReason === "admin_emergency" && (
          <Text size="xs" c="dimmed">
            {t("agentPat:panel.revokedByAdmin")}
          </Text>
        )}
      </div>
    );
  }

  return (
    <Stack gap="sm">
      <Group justify="space-between" align="center" wrap="wrap" gap="xs">
        <Group gap="xs" wrap="wrap">
          <Title order={3} size="h4">
            {t("agentPat:panel.title")}
          </Title>
          <Badge variant="light" color="gray" size="sm">
            <span className={classes.tabularNums}>
              {t("agentPat:panel.count", {
                count: activeCount,
                max: PAT_MAX_ACTIVE_PER_AGENT,
              })}
            </span>
          </Badge>
        </Group>
        <Button
          size="xs"
          disabled={createDisabled}
          onClick={() => setIssueOpen(true)}
        >
          {t("agentPat:panel.createButton")}
        </Button>
      </Group>

      {createDisabled && (
        <Text size="xs" c="dimmed">
          {agent.isActive
            ? t("agentPat:panel.createDisabledMax", {
                max: PAT_MAX_ACTIVE_PER_AGENT,
              })
            : t("agentPat:panel.createDisabledInactive")}
        </Text>
      )}

      {panelError && (
        <Alert color="red" role="alert">
          {panelError}
        </Alert>
      )}

      {patsQuery.isLoading ? (
        <Group
          gap="sm"
          py="sm"
          role="status"
          aria-label={t("agentPat:panel.loading")}
        >
          <Loader size="sm" />
          <Text size="sm" c="dimmed">
            {t("agentPat:panel.loading")}
          </Text>
        </Group>
      ) : patsQuery.isError ? (
        <Alert color="red" role="alert">
          <Stack gap="xs" align="flex-start">
            <Text size="sm">{t("agentPat:panel.loadError")}</Text>
            <Button
              variant="default"
              size="xs"
              onClick={() => void patsQuery.refetch()}
            >
              {t("common:actions.tryAgain")}
            </Button>
          </Stack>
        </Alert>
      ) : (
        <>
          {items.length === 0 && (
            <Stack gap={4} py="sm">
              <Text fw={600} size="sm">
                {t("agentPat:panel.emptyTitle")}
              </Text>
              <Text size="sm" c="dimmed">
                {t("agentPat:panel.emptyDescription", {
                  handle: agent.handle,
                })}
              </Text>
            </Stack>
          )}

          {grouping.active.map(renderActiveRow)}

          {grouping.archived.length > 0 && (
            <Stack gap="xs" mt="xs">
              <UnstyledButton
                className={classes.archivedToggle}
                aria-expanded={archivedOpen}
                onClick={() => setArchivedOpen((prev) => !prev)}
              >
                {archivedOpen
                  ? t("agentPat:panel.archivedHide")
                  : t("agentPat:panel.archivedToggle", {
                      count: grouping.archived.length,
                    })}
              </UnstyledButton>
              {archivedOpen && (
                <Stack gap="sm" className={classes.archivedList}>
                  {grouping.archived.map(renderArchivedRow)}
                </Stack>
              )}
            </Stack>
          )}
        </>
      )}

      {revokeTarget !== null && (
        <AgentPatRevokeDialog
          opened
          title={t("agentPat:revoke.title", { name: revokeTarget.name })}
          body={t("agentPat:revoke.body", {
            prefix: revokeTarget.tokenPrefix,
          })}
          keepLabel={t("agentPat:revoke.keep")}
          confirmLabel={t("agentPat:revoke.confirm")}
          pending={revokeMutation.isPending}
          onKeep={() => setRevokeTarget(null)}
          onConfirm={() => void handleConfirmRevoke()}
        />
      )}

      {issueOpen && (
        <IssueAgentPatModal
          opened={issueOpen}
          agent={agent}
          onClose={() => setIssueOpen(false)}
        />
      )}
    </Stack>
  );
}
