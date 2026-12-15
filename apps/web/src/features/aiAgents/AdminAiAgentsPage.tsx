import { useCallback, useMemo, useState } from "react";
import {
  Alert,
  Badge,
  Button,
  Group,
  Loader,
  Pagination,
  Paper,
  Skeleton,
  Stack,
  Table,
  Text,
  TextInput,
} from "@mantine/core";
import { Navigate, useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import {
  ADMIN_AI_AGENT_STATUSES,
  ADMIN_USERS_PAGE_SIZE,
  PAT_PREFIX,
  PAT_TOKEN_PREFIX_LENGTH,
  isValidPatAdminSearchPrefix,
  type AdminAiAgentListQuery,
  type AdminAiAgentResponse,
  type AdminAiAgentStatusFilter,
} from "@repo/contracts";
import { useDocumentTitle } from "../../hooks/useDocumentTitle";
import { languageLocale } from "../../i18n";
import { AdminPageLayout } from "../admin/AdminPageLayout";
import { useAuth } from "../auth/useAuth";
import { SearchIcon } from "../workspaces/icons";
import { AdminAgentPatMatchCard } from "./AdminAgentPatMatchCard";
import { AiAgentActivityBadge, AiAgentLoopPill } from "./AiAgentActivityBadge";
import { AiAgentIdentityCell, AiAgentSponsorCell } from "./AiAgentCells";
import { mapAiAgentMutationError } from "./aiAgentErrors";
import {
  useAdminAgentPatSearchQuery,
  useAdminAiAgentsQuery,
  useUpdateAdminAiAgentStatusMutation,
} from "./api/aiAgentQueries";
import classes from "./AdminAiAgentsPage.module.css";

interface AdminAiAgentPageParams extends Required<AdminAiAgentListQuery> {
  looping: boolean;
}

function parseAdminAiAgentParams(
  searchParams: URLSearchParams,
): AdminAiAgentPageParams {
  const search = searchParams.get("search") ?? "";
  const rawStatus = searchParams.get("status");
  const status: AdminAiAgentStatusFilter =
    rawStatus &&
    (ADMIN_AI_AGENT_STATUSES as readonly string[]).includes(rawStatus)
      ? (rawStatus as AdminAiAgentStatusFilter)
      : "all";
  const rawPage = Number.parseInt(searchParams.get("page") ?? "1", 10);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? rawPage : 1;
  const looping = searchParams.get("looping") === "1";
  return { search, status, page, looping };
}

/**
 * A pasted leaked key never leaves the browser whole: values starting with
 * `op_pat_` are sliced to the 15-char display prefix (design §4), so the
 * input, the URL and every outgoing request stop at `PAT_TOKEN_PREFIX_LENGTH`
 * — trailing secret bytes never reach the wire or the logs.
 */
function normalizeAdminSearchValue(raw: string): string {
  const trimmed = raw.trim();
  if (
    trimmed.startsWith(PAT_PREFIX) &&
    trimmed.length > PAT_TOKEN_PREFIX_LENGTH
  ) {
    return trimmed.slice(0, PAT_TOKEN_PREFIX_LENGTH);
  }
  return raw;
}

function toAdminAiAgentSearchParams(
  params: AdminAiAgentPageParams,
): URLSearchParams {
  const next = new URLSearchParams();
  if (params.search.trim().length > 0) {
    next.set("search", params.search);
  }
  if (params.status !== "all") {
    next.set("status", params.status);
  }
  if (params.looping) {
    next.set("looping", "1");
  }
  if (params.page > 1) {
    next.set("page", String(params.page));
  }
  return next;
}

export function AdminAiAgentsPage() {
  const { t } = useTranslation();
  useDocumentTitle(t("aiAgent:admin.documentTitle"));

  const { state: authState } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const [pendingAgentId, setPendingAgentId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const params = useMemo(
    () => parseAdminAiAgentParams(searchParams),
    [searchParams],
  );

  const updateParams = useCallback(
    (next: AdminAiAgentPageParams) => {
      setSearchParams(toAdminAiAgentSearchParams(next), { replace: true });
    },
    [setSearchParams],
  );

  const isInstanceAdmin =
    authState.status === "authenticated" &&
    authState.session.user.isInstanceAdmin;

  // A well-formed `op_pat_` prefix (10..15 chars) switches the Smart Search
  // into leaked-key lookup mode: the directory table stays unfiltered and the
  // Leaked Key Match card renders above it.
  const trimmedSearch = params.search.trim();
  const patPrefix = isValidPatAdminSearchPrefix(trimmedSearch)
    ? trimmedSearch
    : null;

  const listQuery = useAdminAiAgentsQuery(
    {
      search: patPrefix === null ? params.search : "",
      status: params.status,
      page: params.page,
    },
    isInstanceAdmin,
  );
  const patSearchQuery = useAdminAgentPatSearchQuery(
    patPrefix,
    isInstanceAdmin,
  );
  const statusMutation = useUpdateAdminAiAgentStatusMutation();

  if (authState.status === "authenticated" && !isInstanceAdmin) {
    return <Navigate to="/" replace />;
  }

  if (authState.status === "loading") {
    return (
      <AdminPageLayout maxWidth={1240}>
        <Stack gap="md">
          <Skeleton height={36} width={220} />
          <Skeleton height={320} />
        </Stack>
      </AdminPageLayout>
    );
  }

  const pageSize = listQuery.data?.pageSize ?? ADMIN_USERS_PAGE_SIZE;
  const loadedItems = listQuery.data?.items ?? [];
  const loopingItems = loadedItems.filter((agent) => agent.loopAlert !== null);
  const loopingCount = loopingItems.length;
  const items = params.looping ? loopingItems : loadedItems;
  const total = params.looping ? loopingCount : (listQuery.data?.total ?? 0);
  const totalPages = Math.ceil(total / pageSize);
  const hasActiveFilters =
    params.search.trim().length > 0 ||
    params.status !== "all" ||
    params.looping;

  const countBadge = (
    <Badge
      variant="light"
      color="gray"
      size="sm"
      aria-label={t("aiAgent:admin.count", { count: total })}
    >
      {total}
    </Badge>
  );

  const holdFormatter = new Intl.DateTimeFormat(languageLocale(), {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  async function handleToggleStatus(
    agent: AdminAiAgentResponse,
    nextActive: boolean,
  ) {
    setActionError(null);
    setPendingAgentId(agent.id);
    try {
      await statusMutation.mutateAsync({
        agentId: agent.id,
        isActive: nextActive,
      });
    } catch (err: unknown) {
      setActionError(mapAiAgentMutationError(err, t).message);
    } finally {
      setPendingAgentId(null);
    }
  }

  const from = total === 0 ? 0 : (params.page - 1) * pageSize + 1;
  const to = Math.min(params.page * pageSize, total);

  return (
    <AdminPageLayout
      title={t("aiAgent:admin.title")}
      subtitle={t("aiAgent:admin.subtitle")}
      badge={countBadge}
      maxWidth={1240}
    >
      <div className={classes.container}>
        <div className={classes.toolbar}>
          <TextInput
            className={classes.searchInput}
            leftSection={<SearchIcon width={16} height={16} />}
            placeholder={t("aiAgent:admin.smartSearchPlaceholder")}
            aria-label={t("aiAgent:admin.searchAriaLabel")}
            value={params.search}
            onChange={(event) =>
              updateParams({
                ...params,
                search: normalizeAdminSearchValue(event.currentTarget.value),
                page: 1,
              })
            }
          />

          <Group
            gap="xs"
            role="group"
            aria-label={t("aiAgent:admin.statusFilterLabel")}
          >
            <Button
              size="md"
              radius="xl"
              variant={params.status === "all" ? "light" : "default"}
              aria-pressed={params.status === "all"}
              onClick={() =>
                updateParams({ ...params, status: "all", page: 1 })
              }
            >
              {t("aiAgent:admin.statusAll")}
            </Button>
            <Button
              size="md"
              radius="xl"
              variant={params.status === "inactive" ? "light" : "default"}
              aria-pressed={params.status === "inactive"}
              onClick={() =>
                updateParams({ ...params, status: "inactive", page: 1 })
              }
            >
              {t("aiAgent:admin.statusPaused")}
            </Button>
            <Button
              size="md"
              radius="xl"
              variant={params.looping ? "light" : "default"}
              color="red"
              aria-pressed={params.looping}
              aria-label={t("agentPat:admin.loopingFilterAriaLabel", {
                count: loopingCount,
              })}
              onClick={() =>
                updateParams({
                  ...params,
                  looping: !params.looping,
                  page: 1,
                })
              }
            >
              {t("agentPat:admin.loopingFilter", { count: loopingCount })}
            </Button>
          </Group>
        </div>

        {actionError && (
          <Alert color="red" role="alert">
            {actionError}
          </Alert>
        )}

        {patPrefix !== null &&
          patSearchQuery.data?.items.map((item) => (
            <AdminAgentPatMatchCard key={item.id} item={item} />
          ))}

        {listQuery.isLoading ? (
          <Paper
            withBorder
            p="lg"
            radius="md"
            role="status"
            aria-label={t("aiAgent:admin.loading")}
          >
            <Group gap="sm">
              <Loader size="sm" />
              <Text size="sm" c="dimmed">
                {t("aiAgent:admin.loading")}
              </Text>
            </Group>
          </Paper>
        ) : listQuery.isError ? (
          <Alert color="red" role="alert">
            <Stack gap="xs" align="flex-start">
              <Text size="sm">{t("aiAgent:admin.loadError")}</Text>
              <Button
                variant="default"
                size="xs"
                onClick={() => void listQuery.refetch()}
              >
                {t("common:actions.tryAgain")}
              </Button>
            </Stack>
          </Alert>
        ) : items.length === 0 ? (
          <Paper withBorder p="xl" radius="md">
            <Stack gap="xs" align="center">
              <Text fw={600}>{t("aiAgent:admin.emptyTitle")}</Text>
              <Text size="sm" c="dimmed" ta="center">
                {t("aiAgent:admin.emptyDescription")}
              </Text>
              {hasActiveFilters && (
                <Button
                  variant="default"
                  size="xs"
                  mt="xs"
                  onClick={() =>
                    updateParams({
                      search: "",
                      status: "all",
                      looping: false,
                      page: 1,
                    })
                  }
                >
                  {t("aiAgent:admin.clearFilters")}
                </Button>
              )}
            </Stack>
          </Paper>
        ) : (
          <>
            <Paper withBorder radius="md" className={classes.tableWrapper}>
              <Table
                verticalSpacing="sm"
                horizontalSpacing="md"
                aria-label={t("aiAgent:admin.tableAriaLabel")}
              >
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>{t("aiAgent:admin.colAgent")}</Table.Th>
                    <Table.Th>{t("aiAgent:admin.colSponsor")}</Table.Th>
                    <Table.Th>{t("aiAgent:admin.colStatus")}</Table.Th>
                    <Table.Th>{t("aiAgent:admin.colActions")}</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {items.map((agent) => {
                    const isPending = pendingAgentId === agent.id;
                    return (
                      <Table.Tr key={agent.id}>
                        <Table.Td>
                          <AiAgentIdentityCell
                            handle={agent.handle}
                            displayName={agent.displayName}
                          />
                        </Table.Td>
                        <Table.Td>
                          <AiAgentSponsorCell owner={agent.owner} />
                        </Table.Td>
                        <Table.Td>
                          <Stack gap={4}>
                            <Group gap="xs" wrap="wrap">
                              <Badge
                                size="sm"
                                variant="light"
                                color={agent.isActive ? "teal" : "gray"}
                              >
                                {agent.isActive
                                  ? t("aiAgent:badge.active")
                                  : t("aiAgent:badge.inactive")}
                              </Badge>
                              {agent.loopAlert !== null && <AiAgentLoopPill />}
                            </Group>
                            <AiAgentActivityBadge
                              lastSeenAt={agent.lastSeenAt}
                            />
                          </Stack>
                        </Table.Td>
                        <Table.Td>
                          <Group gap="xs" wrap="nowrap" align="center">
                            {agent.adminDeactivatedAt !== null && (
                              <Text
                                size="xs"
                                c="red"
                                className={classes.holdLabel}
                              >
                                {`${t("aiAgent:admin.adminHold")} · ${holdFormatter.format(
                                  new Date(agent.adminDeactivatedAt),
                                )}`}
                              </Text>
                            )}
                            {agent.isActive ? (
                              <Button
                                color="red"
                                variant="light"
                                size="xs"
                                disabled={isPending}
                                aria-label={t(
                                  "aiAgent:admin.deactivateAriaLabel",
                                  { handle: agent.handle },
                                )}
                                onClick={() =>
                                  void handleToggleStatus(agent, false)
                                }
                              >
                                {t("aiAgent:admin.deactivateButton")}
                              </Button>
                            ) : (
                              <Button
                                variant="default"
                                size="xs"
                                disabled={isPending}
                                aria-label={t(
                                  "aiAgent:admin.activateAriaLabel",
                                  {
                                    handle: agent.handle,
                                  },
                                )}
                                onClick={() =>
                                  void handleToggleStatus(agent, true)
                                }
                              >
                                {t("aiAgent:admin.activateButton")}
                              </Button>
                            )}
                          </Group>
                        </Table.Td>
                      </Table.Tr>
                    );
                  })}
                </Table.Tbody>
              </Table>
            </Paper>

            {totalPages > 1 && (
              <Group justify="space-between" align="center" wrap="wrap">
                <Text size="sm" c="dimmed">
                  {t("aiAgent:admin.showing", { from, to, total })}
                </Text>
                <Pagination
                  value={params.page}
                  total={totalPages}
                  size="sm"
                  onChange={(page) => updateParams({ ...params, page })}
                />
              </Group>
            )}
          </>
        )}
      </div>
    </AdminPageLayout>
  );
}
