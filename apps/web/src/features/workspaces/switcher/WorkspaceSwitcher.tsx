import { Menu, ScrollArea, Text, UnstyledButton } from "@mantine/core";
import { Link, useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import { WORKSPACE_ROLE_LABELS, type WorkspaceResponse } from "@repo/contracts";
import { ADMIN_AI_AGENTS_PATH } from "../../aiAgents/aiAgentPaths";
import { useAuth } from "../../auth/useAuth";
import { ROLES_AND_PERMISSIONS_PATH } from "../../admin/roles/rolesOverview";
import { USERS_PATH } from "../../admin/users/usersPaths";
import {
  BotIcon,
  CheckIcon,
  ChevronDownIcon,
  PlusIcon,
  SettingsIcon,
  ShieldIcon,
  UsersIcon,
} from "../icons";
import { useWorkspaces } from "../useWorkspaces";
import { WorkspaceAvatar } from "../WorkspaceAvatar";
import classes from "./WorkspaceSwitcher.module.css";
import { workspacePath, workspaceSettingsPath } from "../workspacePaths";

interface WorkspaceSwitcherProps {
  currentWorkspace?: WorkspaceResponse;
}

export function WorkspaceSwitcher({
  currentWorkspace,
}: WorkspaceSwitcherProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { state: authState } = useAuth();
  const { state: wsState } = useWorkspaces();

  const userEmail =
    authState.status === "authenticated" ? authState.session.user.email : "";

  const workspaces = wsState.status === "ready" ? wsState.workspaces : [];

  const isInstanceAdmin =
    authState.status === "authenticated" &&
    authState.session.user.isInstanceAdmin;

  const activeWs =
    currentWorkspace ??
    (wsState.status === "ready" ? workspaces[0] : undefined);

  if (!activeWs) return null;

  const origin =
    typeof window !== "undefined" && window.location?.origin
      ? window.location.origin
      : "";

  return (
    <Menu
      width="min(300px, calc(100vw - 32px))"
      position="bottom-start"
      shadow="md"
      loop
    >
      <Menu.Target>
        <UnstyledButton
          className={classes.trigger}
          aria-label={t("workspace:switcher.switchWorkspace", {
            name: activeWs.name,
          })}
        >
          <WorkspaceAvatar
            name={activeWs.name}
            backgroundColor={activeWs.backgroundColor}
            size={28}
          />
          <span className={classes.name}>{activeWs.name}</span>
          <ChevronDownIcon className={classes.chevron} />
        </UnstyledButton>
      </Menu.Target>

      <Menu.Dropdown className={classes.dropdown}>
        {userEmail && (
          <Menu.Label className={classes.userEmail}>{userEmail}</Menu.Label>
        )}

        <ScrollArea.Autosize mah={320} className={classes.scrollArea}>
          {workspaces.map((ws) => {
            const isCurrent = ws.slug === activeWs.slug;
            const memberText = t("workspace:switcher.memberCount", {
              count: ws.memberCount,
            });
            const roleText = WORKSPACE_ROLE_LABELS[ws.role];

            const workspaceItem = (
              <Menu.Item
                key={ws.id}
                className={`${classes.menuItem} ${isCurrent ? classes.activeItem : ""}`}
                aria-current={isCurrent ? "true" : undefined}
                title={`${origin}/${ws.slug}`}
                onClick={() => {
                  if (!isCurrent) {
                    navigate(workspacePath(ws.slug));
                  }
                }}
              >
                <div className={classes.itemContent}>
                  <div className={classes.itemLeft}>
                    <WorkspaceAvatar
                      name={ws.name}
                      backgroundColor={ws.backgroundColor}
                      size={24}
                    />
                    <div className={classes.itemDetails}>
                      <span className={classes.itemName}>{ws.name}</span>
                      <span className={classes.itemMeta}>
                        {roleText} · {memberText}
                      </span>
                    </div>
                  </div>
                  {isCurrent && <CheckIcon className={classes.checkIcon} />}
                </div>
              </Menu.Item>
            );

            if (isCurrent) {
              return (
                <div key={ws.id} className={classes.activeGroup}>
                  {workspaceItem}
                  <Menu.Item
                    component={Link}
                    role="menuitem"
                    to={workspaceSettingsPath(ws.slug)}
                    leftSection={<SettingsIcon width={14} height={14} />}
                    className={classes.settingsChip}
                  >
                    {t("workspace:shell.settings")}
                  </Menu.Item>
                </div>
              );
            }

            return workspaceItem;
          })}
        </ScrollArea.Autosize>

        <Menu.Divider />

        {isInstanceAdmin && (
          <Menu.Item
            leftSection={<PlusIcon />}
            onClick={() => navigate("/create-workspace")}
          >
            <Text size="sm">{t("workspace:switcher.createWorkspace")}</Text>
          </Menu.Item>
        )}

        {isInstanceAdmin && (
          <>
            <Menu.Item
              leftSection={<UsersIcon />}
              onClick={() => navigate(USERS_PATH)}
            >
              <Text size="sm">{t("workspace:switcher.users")}</Text>
            </Menu.Item>
            <Menu.Item
              leftSection={<ShieldIcon />}
              onClick={() => navigate(ROLES_AND_PERMISSIONS_PATH)}
            >
              <Text size="sm">
                {t("workspace:switcher.rolesAndPermissions")}
              </Text>
            </Menu.Item>
            <Menu.Item
              leftSection={<BotIcon />}
              onClick={() => navigate(ADMIN_AI_AGENTS_PATH)}
            >
              <Text size="sm">{t("workspace:switcher.aiAgents")}</Text>
            </Menu.Item>
          </>
        )}
      </Menu.Dropdown>
    </Menu>
  );
}
