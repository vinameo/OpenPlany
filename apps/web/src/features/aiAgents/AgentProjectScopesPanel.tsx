import { useState } from "react";
import {
  Alert,
  Badge,
  Button,
  Group,
  Loader,
  NativeSelect,
  Paper,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useTranslation } from "react-i18next";
import {
  lowerProjectRole,
  PROJECT_ROLE_LABELS,
  PROJECT_ROLE_RANK,
  PROJECT_ROLES,
  type AgentProjectScopeItemResponse,
  type MyAiAgentResponse,
  type ProjectRole,
} from "@repo/contracts";
import { PlusIcon } from "../workspaces/icons";
import { mapAiAgentMutationError } from "./aiAgentErrors";
import { showAiAgentUndoNotification } from "./aiAgentNotifications";
import { aiAgentRoleOptionLabel } from "./aiAgentRoleCopy";
import {
  useDisableMyAiAgentProjectScopeMutation,
  useMyAiAgentProjectScopesQuery,
  useUpsertMyAiAgentProjectScopeMutation,
} from "./api/aiAgentQueries";
import classes from "./PersonalAiAgentsPage.module.css";

export interface AgentProjectScopesPanelProps {
  agent: MyAiAgentResponse;
}

export function AgentProjectScopesPanel({
  agent,
}: AgentProjectScopesPanelProps) {
  const { t } = useTranslation();
  const scopesQuery = useMyAiAgentProjectScopesQuery(agent.id);
  const upsertMutation = useUpsertMyAiAgentProjectScopeMutation();
  const disableMutation = useDisableMyAiAgentProjectScopeMutation();

  const [draftRoles, setDraftRoles] = useState<Record<string, ProjectRole>>({});
  const [addRoles, setAddRoles] = useState<Record<string, ProjectRole>>({});
  const [pendingProjectId, setPendingProjectId] = useState<string | null>(null);
  const [scopeError, setScopeError] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);

  function clearDraftRole(projectId: string) {
    setDraftRoles((prev) => {
      if (!(projectId in prev)) return prev;
      const next = { ...prev };
      delete next[projectId];
      return next;
    });
  }

  function resolveRoleForItem(
    item: AgentProjectScopeItemResponse,
  ): ProjectRole {
    const fallback = lowerProjectRole(item.ownerEffectiveRole, "contributor");
    const draft = draftRoles[item.projectId];
    const candidate = draft ?? item.scopedRole ?? fallback;
    return lowerProjectRole(item.ownerEffectiveRole, candidate);
  }

  function roleOptions(ownerRole: ProjectRole) {
    return PROJECT_ROLES.map((role) => ({
      value: role,
      label: aiAgentRoleOptionLabel(t, role),
      disabled: PROJECT_ROLE_RANK[role] > PROJECT_ROLE_RANK[ownerRole],
    }));
  }

  async function handleRemove(item: AgentProjectScopeItemResponse) {
    const previousRole = resolveRoleForItem(item);
    setScopeError(null);
    setPendingProjectId(item.projectId);
    try {
      await disableMutation.mutateAsync({
        agentId: agent.id,
        projectId: item.projectId,
      });
      showAiAgentUndoNotification({
        message: t("aiAgent:toast.scopeRemoved", {
          handle: agent.handle,
          project: item.projectIdentifier,
        }),
        undoLabel: t("aiAgent:undo.action"),
        onUndo: async () => {
          try {
            await upsertMutation.mutateAsync({
              agentId: agent.id,
              projectId: item.projectId,
              scopedRole: previousRole,
            });
          } catch (err: unknown) {
            setScopeError(mapAiAgentMutationError(err, t).message);
            throw err;
          }
        },
      });
    } catch (err: unknown) {
      setScopeError(mapAiAgentMutationError(err, t).message);
    } finally {
      setPendingProjectId(null);
    }
  }

  async function handleRoleChange(
    item: AgentProjectScopeItemResponse,
    nextRole: ProjectRole,
  ) {
    const previousRole = resolveRoleForItem(item);
    setDraftRoles((prev) => ({ ...prev, [item.projectId]: nextRole }));
    if (!item.isEnabled || item.blockedAt !== null) {
      return;
    }
    setScopeError(null);
    setPendingProjectId(item.projectId);
    try {
      await upsertMutation.mutateAsync({
        agentId: agent.id,
        projectId: item.projectId,
        scopedRole: nextRole,
      });
      clearDraftRole(item.projectId);
      showAiAgentUndoNotification({
        message: t("aiAgent:toast.scopeRoleUpdated", {
          handle: agent.handle,
          project: item.projectIdentifier,
        }),
        undoLabel: t("aiAgent:undo.action"),
        onUndo: async () => {
          try {
            await upsertMutation.mutateAsync({
              agentId: agent.id,
              projectId: item.projectId,
              scopedRole: previousRole,
            });
          } catch (err: unknown) {
            setScopeError(mapAiAgentMutationError(err, t).message);
            throw err;
          }
        },
      });
    } catch (err: unknown) {
      clearDraftRole(item.projectId);
      setScopeError(mapAiAgentMutationError(err, t).message);
    } finally {
      setPendingProjectId(null);
    }
  }

  async function handleAdd(item: AgentProjectScopeItemResponse) {
    const scopedRole =
      addRoles[item.projectId] ??
      lowerProjectRole(item.ownerEffectiveRole, "contributor");
    setScopeError(null);
    setPendingProjectId(item.projectId);
    try {
      await upsertMutation.mutateAsync({
        agentId: agent.id,
        projectId: item.projectId,
        scopedRole,
      });
      notifications.show({
        message: t("aiAgent:toast.scopeAdded", {
          handle: agent.handle,
          project: item.projectIdentifier,
        }),
      });
    } catch (err: unknown) {
      setScopeError(mapAiAgentMutationError(err, t).message);
    } finally {
      setPendingProjectId(null);
    }
  }

  const items = scopesQuery.data?.items ?? [];
  const activeItems = items.filter(
    (item) => item.isEnabled || item.blockedAt !== null,
  );
  const addableItems = items.filter(
    (item) => !item.isEnabled && item.blockedAt === null,
  );

  return (
    <Paper withBorder p="lg" radius="md">
      <Stack gap="sm">
        <Group justify="space-between" align="center" wrap="wrap" gap="xs">
          <Title order={3} size="h4">
            {t("aiAgent:personal.projectsTitle")}
          </Title>
          <Button
            variant="default"
            size="xs"
            leftSection={<PlusIcon width={14} height={14} />}
            aria-expanded={addOpen}
            disabled={addableItems.length === 0}
            onClick={() => setAddOpen((prev) => !prev)}
          >
            {t("aiAgent:personal.projectsAddButton")}
          </Button>
        </Group>

        {scopeError && (
          <Alert color="red" role="alert">
            {scopeError}
          </Alert>
        )}

        {scopesQuery.isLoading ? (
          <Group
            gap="sm"
            py="md"
            role="status"
            aria-label={t("aiAgent:personal.scopesLoading")}
          >
            <Loader size="sm" />
            <Text size="sm" c="dimmed">
              {t("aiAgent:personal.scopesLoading")}
            </Text>
          </Group>
        ) : scopesQuery.isError ? (
          <Alert color="red" role="alert">
            <Stack gap="xs" align="flex-start">
              <Text size="sm">{t("aiAgent:personal.scopesLoadError")}</Text>
              <Button
                variant="default"
                size="xs"
                onClick={() => void scopesQuery.refetch()}
              >
                {t("common:actions.tryAgain")}
              </Button>
            </Stack>
          </Alert>
        ) : (
          <>
            {items.length === 0 && (
              <Text size="sm" c="dimmed" py="sm">
                {t("aiAgent:personal.scopesEmpty")}
              </Text>
            )}

            {addOpen && addableItems.length > 0 && (
              <Stack gap="xs" className={classes.addProjectPanel}>
                {addableItems.map((item) => {
                  const isPending = pendingProjectId === item.projectId;
                  const role =
                    addRoles[item.projectId] ??
                    lowerProjectRole(item.ownerEffectiveRole, "contributor");

                  return (
                    <Group
                      key={item.projectId}
                      justify="space-between"
                      align="center"
                      wrap="wrap"
                      gap="xs"
                      className={classes.addProjectRow}
                    >
                      <div className={classes.scopeMeta}>
                        <Text fw={600} size="sm">
                          {item.projectName}
                        </Text>
                        <Text size="xs" c="dimmed">
                          {item.projectIdentifier} · {item.workspaceName}
                        </Text>
                      </div>
                      <NativeSelect
                        size="xs"
                        className={classes.roleSelect}
                        aria-label={t("aiAgent:personal.scopeRoleLabel", {
                          project: item.projectIdentifier,
                        })}
                        value={role}
                        disabled={isPending}
                        data={roleOptions(item.ownerEffectiveRole)}
                        onChange={(event) => {
                          const nextRole = event.currentTarget
                            .value as ProjectRole;
                          setAddRoles((prev) => ({
                            ...prev,
                            [item.projectId]: nextRole,
                          }));
                        }}
                      />
                      <Button
                        size="xs"
                        disabled={isPending}
                        aria-label={t("aiAgent:personal.projectsAddAriaLabel", {
                          handle: agent.handle,
                          project: item.projectIdentifier,
                        })}
                        onClick={() => void handleAdd(item)}
                      >
                        {t("aiAgent:personal.projectsAddButton")}
                      </Button>
                    </Group>
                  );
                })}
              </Stack>
            )}

            {activeItems.map((item) => {
              const isBlocked = item.blockedAt !== null;
              const isPending = pendingProjectId === item.projectId;
              const selectedRole = resolveRoleForItem(item);
              const isClamped =
                !isBlocked &&
                item.effectiveRole !== null &&
                item.scopedRole !== null &&
                item.effectiveRole !== item.scopedRole;

              return (
                <div key={item.projectId} className={classes.scopeRow}>
                  <div className={classes.scopeMeta}>
                    <Group gap="xs" wrap="wrap">
                      <Text fw={600} size="sm">
                        {item.projectName}
                      </Text>
                      <Badge variant="default" size="xs">
                        {item.projectIdentifier}
                      </Badge>
                      <Text size="xs" c="dimmed">
                        {item.workspaceName}
                      </Text>
                    </Group>
                    <Text size="xs" c="dimmed" mt={4}>
                      {t("aiAgent:personal.yourRole", {
                        role: PROJECT_ROLE_LABELS[item.ownerEffectiveRole],
                      })}
                    </Text>
                  </div>

                  <div className={classes.scopeControls}>
                    <NativeSelect
                      size="xs"
                      className={classes.roleSelect}
                      aria-label={t("aiAgent:personal.scopeRoleLabel", {
                        project: item.projectIdentifier,
                      })}
                      value={selectedRole}
                      disabled={isBlocked || isPending}
                      data={roleOptions(item.ownerEffectiveRole)}
                      onChange={(event) => {
                        const nextRole = event.currentTarget
                          .value as ProjectRole;
                        void handleRoleChange(item, nextRole);
                      }}
                    />
                    <Button
                      variant="subtle"
                      color="red"
                      size="xs"
                      disabled={isBlocked || isPending}
                      aria-label={t(
                        "aiAgent:personal.projectsRemoveAriaLabel",
                        {
                          handle: agent.handle,
                          project: item.projectIdentifier,
                        },
                      )}
                      onClick={() => void handleRemove(item)}
                    >
                      {t("aiAgent:personal.projectsRemoveButton")}
                    </Button>
                  </div>

                  {isBlocked && (
                    <Alert
                      color="red"
                      variant="light"
                      p="xs"
                      className={classes.scopeNote}
                    >
                      <Stack gap={4}>
                        <Badge color="red" variant="light" size="xs">
                          {t("aiAgent:badge.blocked")}
                        </Badge>
                        <Text size="xs">
                          {t("aiAgent:personal.blockedNote")}
                        </Text>
                      </Stack>
                    </Alert>
                  )}

                  {isClamped && item.effectiveRole !== null && (
                    <Alert
                      color="yellow"
                      variant="light"
                      p="xs"
                      className={classes.scopeNote}
                    >
                      <Text size="xs">
                        {t("aiAgent:personal.minClampedNote", {
                          role: PROJECT_ROLE_LABELS[item.effectiveRole],
                        })}
                      </Text>
                    </Alert>
                  )}
                </div>
              );
            })}
          </>
        )}
      </Stack>
    </Paper>
  );
}
