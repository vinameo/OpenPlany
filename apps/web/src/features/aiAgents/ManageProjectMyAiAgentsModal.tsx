import { useMemo, useState } from "react";
import {
  Alert,
  Badge,
  Button,
  Group,
  Loader,
  Modal,
  NativeSelect,
  Stack,
  Text,
} from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import {
  lowerProjectRole,
  PROJECT_ROLE_LABELS,
  type AgentProjectScopeItemResponse,
  type MyAiAgentResponse,
  type ProjectAiAgentItemResponse,
  type ProjectListItem,
  type ProjectRole,
} from "@repo/contracts";
import { PlusIcon } from "../workspaces/icons";
import { mapAiAgentMutationError } from "./aiAgentErrors";
import { showAiAgentUndoNotification } from "./aiAgentNotifications";
import { aiAgentRoleOptions } from "./aiAgentRoleCopy";
import { AI_AGENTS_PATH } from "./aiAgentPaths";
import {
  useDisableMyAiAgentProjectScopeMutation,
  useMyAiAgentProjectScopesQuery,
  useMyAiAgentsQuery,
  useProjectAiAgentsQuery,
  useUpsertMyAiAgentProjectScopeMutation,
} from "./api/aiAgentQueries";
import classes from "./PersonalAiAgentsPage.module.css";

interface ResolvedProjectScope {
  scopedRole: ProjectRole | null;
  effectiveRole: ProjectRole | null;
  blockedAt: string | null;
}

function scopeFromProjectItem(
  item: ProjectAiAgentItemResponse | undefined,
): ResolvedProjectScope | null {
  if (!item) return null;
  if (!item.isEnabled && item.blockedAt === null) return null;
  return {
    scopedRole: item.scopedRole,
    effectiveRole: item.effectiveRole,
    blockedAt: item.blockedAt,
  };
}

function scopeFromPersonalItem(
  item: AgentProjectScopeItemResponse | undefined,
): ResolvedProjectScope | null {
  if (!item) return null;
  if (!item.isEnabled && item.blockedAt === null) return null;
  return {
    scopedRole: item.scopedRole,
    effectiveRole: item.effectiveRole,
    blockedAt: item.blockedAt,
  };
}

interface ManageAgentRowProps {
  agent: MyAiAgentResponse;
  project: ProjectListItem;
  scope: ResolvedProjectScope | null;
  fetchOwnerScopes: boolean;
}

function ManageAgentRow({
  agent,
  project,
  scope,
  fetchOwnerScopes,
}: ManageAgentRowProps) {
  const { t } = useTranslation();
  const upsertMutation = useUpsertMyAiAgentProjectScopeMutation();
  const disableMutation = useDisableMyAiAgentProjectScopeMutation();
  const ownerScopesQuery = useMyAiAgentProjectScopesQuery(
    agent.id,
    fetchOwnerScopes,
  );

  const [draftRole, setDraftRole] = useState<ProjectRole | null>(null);
  const [previousScopeKey, setPreviousScopeKey] = useState<string | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);

  const fallbackScopeItem = ownerScopesQuery.data?.items.find(
    (item) => item.projectId === project.id,
  );
  const effectiveScope = fetchOwnerScopes
    ? scopeFromPersonalItem(fallbackScopeItem)
    : scope;
  const scopeLoading = fetchOwnerScopes && ownerScopesQuery.isLoading;
  const scopeError = fetchOwnerScopes && ownerScopesQuery.isError;

  const defaultRole = lowerProjectRole(project.role, "contributor");
  const resolvedRole = effectiveScope
    ? lowerProjectRole(project.role, effectiveScope.scopedRole ?? defaultRole)
    : defaultRole;
  const selectedRole = draftRole ?? resolvedRole;

  const isScoped = effectiveScope !== null;
  const scopedRole = effectiveScope?.scopedRole ?? null;
  const scopeKey = `${isScoped}:${scopedRole ?? ""}`;
  if (previousScopeKey !== scopeKey) {
    setPreviousScopeKey(scopeKey);
    setDraftRole(null);
  }
  const isBlocked =
    effectiveScope !== null && effectiveScope.blockedAt !== null;
  const isClamped =
    effectiveScope !== null &&
    !isBlocked &&
    effectiveScope.effectiveRole !== null &&
    effectiveScope.scopedRole !== null &&
    effectiveScope.effectiveRole !== effectiveScope.scopedRole;
  const clampedRoleLabel =
    isClamped && effectiveScope?.effectiveRole
      ? PROJECT_ROLE_LABELS[effectiveScope.effectiveRole]
      : null;

  const isBusy = upsertMutation.isPending || disableMutation.isPending;
  const controlsDisabled = isBusy || isBlocked;

  async function handleAdd() {
    setRowError(null);
    try {
      await upsertMutation.mutateAsync({
        agentId: agent.id,
        projectId: project.id,
        scopedRole: selectedRole,
      });
      setDraftRole(null);
      notifications.show({
        message: t("aiAgent:toast.scopeAdded", {
          handle: agent.handle,
          project: project.identifier,
        }),
      });
    } catch (err: unknown) {
      setRowError(mapAiAgentMutationError(err, t).message);
    }
  }

  async function handleRoleChange(nextRole: ProjectRole) {
    if (isBlocked) return;
    const previousRole = selectedRole;
    setRowError(null);
    setDraftRole(nextRole);
    try {
      await upsertMutation.mutateAsync({
        agentId: agent.id,
        projectId: project.id,
        scopedRole: nextRole,
      });
      showAiAgentUndoNotification({
        message: t("aiAgent:toast.scopeRoleUpdated", {
          handle: agent.handle,
          project: project.identifier,
        }),
        undoLabel: t("aiAgent:undo.action"),
        onUndo: async () => {
          try {
            await upsertMutation.mutateAsync({
              agentId: agent.id,
              projectId: project.id,
              scopedRole: previousRole,
            });
            setDraftRole(previousRole);
          } catch (err: unknown) {
            setRowError(mapAiAgentMutationError(err, t).message);
            throw err;
          }
        },
      });
    } catch (err: unknown) {
      setDraftRole(null);
      setRowError(mapAiAgentMutationError(err, t).message);
    }
  }

  async function handleRemove() {
    const previousRole = selectedRole;
    setRowError(null);
    try {
      await disableMutation.mutateAsync({
        agentId: agent.id,
        projectId: project.id,
      });
      setDraftRole(null);
      showAiAgentUndoNotification({
        message: t("aiAgent:toast.scopeRemoved", {
          handle: agent.handle,
          project: project.identifier,
        }),
        undoLabel: t("aiAgent:undo.action"),
        onUndo: async () => {
          try {
            await upsertMutation.mutateAsync({
              agentId: agent.id,
              projectId: project.id,
              scopedRole: previousRole,
            });
            setDraftRole(previousRole);
          } catch (err: unknown) {
            setRowError(mapAiAgentMutationError(err, t).message);
            throw err;
          }
        },
      });
    } catch (err: unknown) {
      setRowError(mapAiAgentMutationError(err, t).message);
    }
  }

  return (
    <div className={classes.scopeRow}>
      <div className={classes.scopeMeta}>
        <Group gap="xs" wrap="wrap">
          <Text fw={600} size="sm">
            {agent.displayName}
          </Text>
          {agent.deactivatedByAdmin && (
            <Badge size="xs" color="red" variant="light">
              {t("aiAgent:badge.adminHold")}
            </Badge>
          )}
          {!agent.isActive && !agent.deactivatedByAdmin && (
            <Badge size="xs" color="gray" variant="light">
              {t("aiAgent:badge.inactive")}
            </Badge>
          )}
        </Group>
        <Text size="xs" className={classes.handleCode}>
          {`@${agent.handle}`}
        </Text>
      </div>

      {scopeLoading ? (
        <Group gap="xs" role="status" aria-label={t("aiAgent:manage.loading")}>
          <Loader size="sm" />
          <Text size="xs" c="dimmed">
            {t("aiAgent:manage.loading")}
          </Text>
        </Group>
      ) : scopeError ? (
        <Alert color="red" variant="light" p="xs">
          <Stack gap="xs" align="flex-start">
            <Text size="xs">{t("aiAgent:manage.loadError")}</Text>
            <Button
              variant="default"
              size="xs"
              onClick={() => void ownerScopesQuery.refetch()}
            >
              {t("common:actions.tryAgain")}
            </Button>
          </Stack>
        </Alert>
      ) : (
        <div className={classes.scopeControls}>
          <NativeSelect
            size="xs"
            className={classes.roleSelect}
            aria-label={t("aiAgent:manage.roleLabel", {
              handle: agent.handle,
            })}
            value={selectedRole}
            disabled={controlsDisabled}
            data={aiAgentRoleOptions(t, project.role)}
            onChange={(event) => {
              const nextRole = event.currentTarget.value as ProjectRole;
              if (nextRole === selectedRole) return;
              if (isScoped) {
                void handleRoleChange(nextRole);
              } else {
                setDraftRole(nextRole);
              }
            }}
          />
          {isScoped ? (
            <Button
              variant="subtle"
              color="red"
              size="xs"
              disabled={controlsDisabled}
              aria-label={t("aiAgent:manage.removeAriaLabel", {
                handle: agent.handle,
              })}
              onClick={() => void handleRemove()}
            >
              {t("aiAgent:manage.remove")}
            </Button>
          ) : (
            <Button
              size="xs"
              leftSection={<PlusIcon width={14} height={14} />}
              disabled={isBusy}
              aria-label={t("aiAgent:manage.addAriaLabel", {
                handle: agent.handle,
              })}
              onClick={() => void handleAdd()}
            >
              {t("aiAgent:manage.addToProject")}
            </Button>
          )}
        </div>
      )}

      {rowError && (
        <Alert color="red" variant="light" p="xs" className={classes.scopeNote}>
          <Text size="xs">{rowError}</Text>
        </Alert>
      )}

      {isBlocked && (
        <Alert color="red" variant="light" p="xs" className={classes.scopeNote}>
          <Stack gap={4}>
            <Badge color="red" variant="light" size="xs">
              {t("aiAgent:badge.blocked")}
            </Badge>
            <Text size="xs">{t("aiAgent:personal.blockedNote")}</Text>
          </Stack>
        </Alert>
      )}

      {clampedRoleLabel && (
        <Alert
          color="yellow"
          variant="light"
          p="xs"
          className={classes.scopeNote}
        >
          <Text size="xs">
            {t("aiAgent:personal.minClampedNote", {
              role: clampedRoleLabel,
            })}
          </Text>
        </Alert>
      )}
    </div>
  );
}

export interface ManageProjectMyAiAgentsModalProps {
  opened: boolean;
  project: ProjectListItem;
  workspaceSlug: string;
  onClose: () => void;
}

export function ManageProjectMyAiAgentsModal({
  opened,
  project,
  workspaceSlug,
  onClose,
}: ManageProjectMyAiAgentsModalProps) {
  const { t } = useTranslation();
  const canViewProject = project.permissions.includes("project.members.view");
  const agentsQuery = useMyAiAgentsQuery(opened);
  const agents = agentsQuery.data?.items ?? [];
  const showProjectQuery = canViewProject && agents.length > 0;
  const projectQuery = useProjectAiAgentsQuery(
    workspaceSlug,
    project.identifier,
    opened && showProjectQuery,
  );

  const projectItemByAgentId = useMemo(() => {
    const map = new Map<string, ProjectAiAgentItemResponse>();
    for (const item of projectQuery.data?.items ?? []) {
      map.set(item.agentId, item);
    }
    return map;
  }, [projectQuery.data]);

  const isLoading =
    agentsQuery.isLoading || (showProjectQuery && projectQuery.isLoading);
  const isError =
    agentsQuery.isError || (showProjectQuery && projectQuery.isError);

  function retry() {
    void agentsQuery.refetch();
    if (showProjectQuery) {
      void projectQuery.refetch();
    }
  }

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={t("aiAgent:manage.title")}
      size="lg"
      centered
    >
      <Stack gap="md">
        <Text size="sm" c="dimmed">
          {t("aiAgent:manage.description")}
        </Text>

        {isLoading ? (
          <Group
            gap="xs"
            role="status"
            aria-label={t("aiAgent:manage.loading")}
          >
            <Loader size="sm" />
            <Text size="sm" c="dimmed">
              {t("aiAgent:manage.loading")}
            </Text>
          </Group>
        ) : isError ? (
          <Alert color="red" role="alert">
            <Stack gap="xs" align="flex-start">
              <Text size="sm">{t("aiAgent:manage.loadError")}</Text>
              <Button variant="default" size="xs" onClick={retry}>
                {t("common:actions.tryAgain")}
              </Button>
            </Stack>
          </Alert>
        ) : agents.length === 0 ? (
          <Stack gap="sm" align="center" py="md">
            <Text size="sm" c="dimmed" ta="center">
              {t("aiAgent:manage.empty")}
            </Text>
            <Button
              component={Link}
              to={AI_AGENTS_PATH}
              variant="default"
              onClick={onClose}
            >
              {t("aiAgent:manage.emptyLink")}
            </Button>
          </Stack>
        ) : (
          <div>
            {agents.map((agent) => (
              <ManageAgentRow
                key={agent.id}
                agent={agent}
                project={project}
                scope={
                  canViewProject
                    ? scopeFromProjectItem(projectItemByAgentId.get(agent.id))
                    : null
                }
                fetchOwnerScopes={!canViewProject}
              />
            ))}
          </div>
        )}
      </Stack>
    </Modal>
  );
}
