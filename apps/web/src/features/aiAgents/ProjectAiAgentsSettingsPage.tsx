import { useState } from "react";
import {
  Alert,
  Badge,
  Button,
  Group,
  Paper,
  Stack,
  Table,
  Text,
} from "@mantine/core";
import { useTranslation } from "react-i18next";
import {
  PROJECT_ROLE_LABELS,
  type ProjectAiAgentItemResponse,
} from "@repo/contracts";
import { useCurrentProject } from "../projects/detail/currentProjectContext";
import { ProjectSettingsTitle } from "../projects/settings/ProjectSettingsTitle";
import { SettingsSectionFrame } from "../settings/SettingsSectionFrame";
import { useCurrentWorkspace } from "../workspaces/currentWorkspace/useCurrentWorkspace";
import { BotIcon } from "../workspaces/icons";
import { AiAgentActivityBadge, AiAgentLoopPill } from "./AiAgentActivityBadge";
import { AiAgentIdentityCell, AiAgentSponsorCell } from "./AiAgentCells";
import { mapAiAgentMutationError } from "./aiAgentErrors";
import { showAiAgentUndoNotification } from "./aiAgentNotifications";
import {
  useProjectAiAgentsQuery,
  useSetProjectAiAgentBlockMutation,
} from "./api/aiAgentQueries";
import classes from "./PersonalAiAgentsPage.module.css";

function renderProjectAgentStatusBadge(
  item: ProjectAiAgentItemResponse,
  labels: {
    blocked: string;
    inactive: string;
    disabledByOwner: string;
    active: string;
  },
) {
  if (item.blockedAt !== null) {
    return (
      <Badge
        color="red"
        variant="light"
        size="sm"
        className={classes.statusBadge}
      >
        {labels.blocked}
      </Badge>
    );
  }
  if (!item.isAgentActive) {
    return (
      <Badge
        color="gray"
        variant="light"
        size="sm"
        className={classes.statusBadge}
      >
        {labels.inactive}
      </Badge>
    );
  }
  if (!item.isEnabled) {
    return (
      <Badge
        color="gray"
        variant="light"
        size="sm"
        className={classes.statusBadge}
      >
        {labels.disabledByOwner}
      </Badge>
    );
  }
  return (
    <Badge
      color="teal"
      variant="light"
      size="sm"
      className={classes.statusBadge}
    >
      {labels.active}
    </Badge>
  );
}

export function ProjectAiAgentsSettingsPage() {
  const { t } = useTranslation();
  const { workspace } = useCurrentWorkspace();
  const { project } = useCurrentProject();

  const canView =
    project?.permissions.includes("project.members.view") ?? false;
  const canManage =
    project?.permissions.includes("project.members.manage") ?? false;

  const projectIdentifier = project?.identifier ?? "";
  const agentsQuery = useProjectAiAgentsQuery(
    workspace.slug,
    projectIdentifier,
    canView && Boolean(project),
  );
  const blockMutation = useSetProjectAiAgentBlockMutation(
    workspace.slug,
    projectIdentifier,
  );

  const [pendingAgentId, setPendingAgentId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const sectionLabel = t("project:settings.sections.aiAgents");
  const frameStatus = !canView
    ? "ready"
    : agentsQuery.status === "pending"
      ? "loading"
      : agentsQuery.status === "error"
        ? "error"
        : "ready";

  async function handleToggleBlock(
    item: ProjectAiAgentItemResponse,
    blocked: boolean,
  ) {
    setActionError(null);
    setPendingAgentId(item.agentId);
    try {
      await blockMutation.mutateAsync({
        agentId: item.agentId,
        blocked,
      });
      showAiAgentUndoNotification({
        message: t(
          blocked
            ? "aiAgent:project.blockedNotification"
            : "aiAgent:project.unblockedNotification",
          { handle: item.handle },
        ),
        undoLabel: t("aiAgent:undo.action"),
        onUndo: async () => {
          try {
            await blockMutation.mutateAsync({
              agentId: item.agentId,
              blocked: !blocked,
            });
          } catch (err: unknown) {
            setActionError(mapAiAgentMutationError(err, t).message);
            throw err;
          }
        },
      });
    } catch (err: unknown) {
      setActionError(mapAiAgentMutationError(err, t).message);
    } finally {
      setPendingAgentId(null);
    }
  }

  const items = agentsQuery.data?.items ?? [];
  const statusLabels = {
    blocked: t("aiAgent:badge.blocked"),
    inactive: t("aiAgent:badge.inactive"),
    disabledByOwner: t("aiAgent:project.statusDisabledByOwner"),
    active: t("aiAgent:badge.active"),
  };

  return (
    <>
      <ProjectSettingsTitle title={sectionLabel} />
      <SettingsSectionFrame
        icon={BotIcon}
        label={sectionLabel}
        allowed={canView}
        status={frameStatus}
        errorMessage={t("aiAgent:project.loadError")}
        retryLabel={t("common:actions.tryAgain")}
        onRetry={() => void agentsQuery.refetch()}
      >
        <div className={classes.canvas}>
          <Stack gap="md">
            <Text size="sm" c="dimmed">
              {t("aiAgent:project.description")}
            </Text>

            {actionError && (
              <Alert color="red" role="alert">
                {actionError}
              </Alert>
            )}

            {items.length === 0 ? (
              <Paper withBorder p="xl" radius="md">
                <Stack gap={4} align="center">
                  <Text fw={600}>{t("aiAgent:project.emptyTitle")}</Text>
                  <Text size="sm" c="dimmed" ta="center">
                    {t("aiAgent:project.emptyDescription")}
                  </Text>
                </Stack>
              </Paper>
            ) : (
              <Paper withBorder radius="md" className={classes.tableWrapper}>
                <Table
                  verticalSpacing="sm"
                  horizontalSpacing="md"
                  aria-label={t("aiAgent:project.tableAriaLabel")}
                >
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>{t("aiAgent:project.colAgent")}</Table.Th>
                      <Table.Th>{t("aiAgent:project.colSponsor")}</Table.Th>
                      <Table.Th>{t("aiAgent:project.colRole")}</Table.Th>
                      <Table.Th>{t("aiAgent:project.colActions")}</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {items.map((item) => {
                      const isBlocked = item.blockedAt !== null;
                      const isPending = pendingAgentId === item.agentId;

                      return (
                        <Table.Tr key={item.agentId}>
                          <Table.Td>
                            <Stack gap={4}>
                              <AiAgentIdentityCell
                                handle={item.handle}
                                displayName={item.displayName}
                              />
                              <Group gap="xs" wrap="wrap">
                                <AiAgentActivityBadge
                                  lastSeenAt={item.lastSeenAt}
                                />
                                {item.loopAlert !== null && <AiAgentLoopPill />}
                              </Group>
                              {renderProjectAgentStatusBadge(
                                item,
                                statusLabels,
                              )}
                            </Stack>
                          </Table.Td>
                          <Table.Td>
                            <AiAgentSponsorCell owner={item.owner} />
                          </Table.Td>
                          <Table.Td>
                            <Text size="sm">
                              {item.effectiveRole
                                ? PROJECT_ROLE_LABELS[item.effectiveRole]
                                : "—"}
                            </Text>
                          </Table.Td>
                          <Table.Td>
                            {canManage &&
                              (isBlocked ? (
                                <Button
                                  variant="default"
                                  size="xs"
                                  disabled={isPending}
                                  aria-label={t(
                                    "aiAgent:project.unblockAriaLabel",
                                    { handle: item.handle },
                                  )}
                                  onClick={() =>
                                    void handleToggleBlock(item, false)
                                  }
                                >
                                  {t("aiAgent:project.unblockButton")}
                                </Button>
                              ) : (
                                <Button
                                  color="red"
                                  variant="light"
                                  size="xs"
                                  disabled={isPending}
                                  aria-label={t(
                                    "aiAgent:project.blockAriaLabel",
                                    { handle: item.handle },
                                  )}
                                  onClick={() =>
                                    void handleToggleBlock(item, true)
                                  }
                                >
                                  {t("aiAgent:project.blockButton")}
                                </Button>
                              ))}
                          </Table.Td>
                        </Table.Tr>
                      );
                    })}
                  </Table.Tbody>
                </Table>
              </Paper>
            )}
          </Stack>
        </div>
      </SettingsSectionFrame>
    </>
  );
}
