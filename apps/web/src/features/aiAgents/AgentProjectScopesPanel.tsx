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
  Switch,
  Text,
  Title,
} from "@mantine/core";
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
import { mapAiAgentMutationError } from "./aiAgentErrors";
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
  const [pendingProjectId, setPendingProjectId] = useState<string | null>(null);
  const [scopeError, setScopeError] = useState<string | null>(null);

  function resolveRoleForItem(
    item: AgentProjectScopeItemResponse,
  ): ProjectRole {
    const fallback = lowerProjectRole(item.ownerEffectiveRole, "contributor");
    const draft = draftRoles[item.projectId];
    // A disabled, unblocked scope keeps its last persisted (stale) role; once the
    // user drafts a new role, prefer the draft so re-enabling applies the newly
    // selected role instead of the stale, possibly more privileged one.
    const preferDraft =
      !item.isEnabled && item.blockedAt === null && draft !== undefined;
    const candidate = preferDraft
      ? draft
      : (item.scopedRole ?? draft ?? fallback);
    return lowerProjectRole(item.ownerEffectiveRole, candidate);
  }

  async function handleToggleProject(
    item: AgentProjectScopeItemResponse,
    nextEnabled: boolean,
  ) {
    setScopeError(null);
    setPendingProjectId(item.projectId);
    try {
      if (nextEnabled) {
        const scopedRole = resolveRoleForItem(item);
        await upsertMutation.mutateAsync({
          agentId: agent.id,
          projectId: item.projectId,
          scopedRole,
        });
      } else {
        await disableMutation.mutateAsync({
          agentId: agent.id,
          projectId: item.projectId,
        });
      }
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
    } catch (err: unknown) {
      setScopeError(mapAiAgentMutationError(err, t).message);
    } finally {
      setPendingProjectId(null);
    }
  }

  return (
    <Paper withBorder p="lg" radius="md">
      <Stack gap="sm">
        <div>
          <Title order={3} size="h4">
            {t("aiAgent:personal.scopesHeading", { handle: agent.handle })}
          </Title>
          <Text size="sm" c="dimmed">
            {t("aiAgent:personal.scopesDescription")}
          </Text>
        </div>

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
        ) : !scopesQuery.data || scopesQuery.data.items.length === 0 ? (
          <Text size="sm" c="dimmed" py="sm">
            {t("aiAgent:personal.scopesEmpty")}
          </Text>
        ) : (
          <div>
            {scopesQuery.data.items.map((item) => {
              const isBlocked = item.blockedAt !== null;
              const isPending = pendingProjectId === item.projectId;
              const selectedRole = resolveRoleForItem(item);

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
                      {isBlocked && (
                        <Badge color="red" variant="light" size="xs">
                          {t("aiAgent:badge.blocked")}
                        </Badge>
                      )}
                    </Group>
                    <Group gap="md" mt={4} wrap="wrap">
                      <Text size="xs" c="dimmed">
                        {t("aiAgent:personal.yourRole", {
                          role: PROJECT_ROLE_LABELS[item.ownerEffectiveRole],
                        })}
                      </Text>
                      {item.effectiveRole && !isBlocked && (
                        <Text size="xs" fw={500}>
                          {t("aiAgent:personal.effectiveRole", {
                            role: PROJECT_ROLE_LABELS[item.effectiveRole],
                          })}
                        </Text>
                      )}
                    </Group>
                    {isBlocked && (
                      <Text size="xs" c="dimmed" mt={2}>
                        {t("aiAgent:personal.blockedHint")}
                      </Text>
                    )}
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
                      data={PROJECT_ROLES.map((role) => ({
                        value: role,
                        label: PROJECT_ROLE_LABELS[role],
                        disabled:
                          PROJECT_ROLE_RANK[role] >
                          PROJECT_ROLE_RANK[item.ownerEffectiveRole],
                      }))}
                      onChange={(event) => {
                        const nextRole = event.currentTarget
                          .value as ProjectRole;
                        void handleRoleChange(item, nextRole);
                      }}
                    />

                    <Switch
                      checked={!isBlocked && item.isEnabled}
                      disabled={isBlocked || isPending}
                      aria-label={t("aiAgent:personal.scopeToggleAriaLabel", {
                        handle: agent.handle,
                        project: item.projectIdentifier,
                      })}
                      onChange={(event) => {
                        void handleToggleProject(
                          item,
                          event.currentTarget.checked,
                        );
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Stack>
    </Paper>
  );
}
