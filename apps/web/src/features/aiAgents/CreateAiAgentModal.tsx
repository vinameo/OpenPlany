import { useEffect, useRef, useState, type FormEvent } from "react";
import { Alert, Button, Group, Modal, Stack, TextInput } from "@mantine/core";
import { useTranslation } from "react-i18next";
import {
  normalizeAiAgentDisplayName,
  suggestAiAgentHandleFromDisplayName,
  suggestAiAgentHandlePrefix,
  validateAiAgentHandle,
  type MyAiAgentResponse,
} from "@repo/contracts";
import {
  aiAgentDisplayNameError,
  mapAiAgentMutationError,
} from "./aiAgentErrors";
import { useCreateMyAiAgentMutation } from "./api/aiAgentQueries";

export interface CreateAiAgentModalProps {
  opened: boolean;
  userEmail: string;
  onClose: () => void;
  onCreated?: (agent: MyAiAgentResponse) => void;
}

export function CreateAiAgentModal({
  opened,
  userEmail,
  onClose,
  onCreated,
}: CreateAiAgentModalProps) {
  const { t } = useTranslation();
  const createMutation = useCreateMyAiAgentMutation();
  const displayNameRef = useRef<HTMLInputElement>(null);

  const [displayName, setDisplayName] = useState("");
  const [handle, setHandle] = useState(() =>
    suggestAiAgentHandleFromDisplayName(userEmail, ""),
  );
  const [handleEdited, setHandleEdited] = useState(false);
  const [handleError, setHandleError] = useState<string | null>(null);
  const [displayNameError, setDisplayNameError] = useState<string | null>(null);
  const [formAlert, setFormAlert] = useState<string | null>(null);

  useEffect(() => {
    if (opened) {
      displayNameRef.current?.focus();
    }
  }, [opened]);

  const exampleHandle = suggestAiAgentHandlePrefix(userEmail)
    ? `${suggestAiAgentHandlePrefix(userEmail)}coder-1`
    : t("aiAgent:personal.handlePlaceholder");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setHandleError(null);
    setDisplayNameError(null);
    setFormAlert(null);

    const trimmedHandle = handle.trim();
    const handleCheck = validateAiAgentHandle(trimmedHandle);
    let hasClientError = false;

    if (trimmedHandle.length === 0) {
      setHandleError(t("aiAgent:errors.handleRequired"));
      hasClientError = true;
    } else if (!handleCheck.ok) {
      setHandleError(t("aiAgent:errors.handleInvalid"));
      hasClientError = true;
    }

    const displayNameProblem = aiAgentDisplayNameError(t, displayName);
    if (displayNameProblem !== null) {
      setDisplayNameError(displayNameProblem);
      hasClientError = true;
    }

    if (hasClientError || !handleCheck.ok) {
      return;
    }

    try {
      const created = await createMutation.mutateAsync({
        handle: handleCheck.handle,
        displayName: normalizeAiAgentDisplayName(displayName),
      });
      onCreated?.(created);
      onClose();
    } catch (err: unknown) {
      const mapped = mapAiAgentMutationError(err, t);
      if (mapped.field === "handle") {
        setHandleError(mapped.message);
      } else if (mapped.field === "displayName") {
        setDisplayNameError(mapped.message);
      } else {
        setFormAlert(mapped.message);
      }
    }
  }

  const isPending = createMutation.isPending;

  return (
    <Modal
      opened={opened}
      onClose={() => {
        if (!isPending) onClose();
      }}
      title={t("aiAgent:personal.createTitle")}
      size="md"
      centered
      closeOnClickOutside={!isPending}
      closeOnEscape={!isPending}
      closeButtonProps={{
        disabled: isPending,
        "aria-label": t("common:actions.close"),
      }}
    >
      <form onSubmit={(event) => void handleSubmit(event)} noValidate>
        <Stack gap="sm">
          {formAlert && (
            <Alert color="red" role="alert">
              {formAlert}
            </Alert>
          )}

          <TextInput
            ref={displayNameRef}
            label={t("aiAgent:personal.displayNameLabel")}
            placeholder={t("aiAgent:personal.displayNamePlaceholder")}
            value={displayName}
            onChange={(event) => {
              const next = event.currentTarget.value;
              setDisplayName(next);
              if (!handleEdited) {
                setHandle(suggestAiAgentHandleFromDisplayName(userEmail, next));
              }
              if (displayNameError) setDisplayNameError(null);
              if (formAlert) setFormAlert(null);
            }}
            error={displayNameError}
            disabled={isPending}
          />

          <TextInput
            label={t("aiAgent:personal.handleLabel")}
            description={t("aiAgent:personal.handleDescription", {
              example: exampleHandle,
            })}
            placeholder={t("aiAgent:personal.handlePlaceholder")}
            leftSection="@"
            value={handle}
            onChange={(event) => {
              setHandle(event.currentTarget.value);
              setHandleEdited(true);
              if (handleError) setHandleError(null);
              if (formAlert) setFormAlert(null);
            }}
            error={handleError}
            disabled={isPending}
          />

          <Group justify="flex-end" mt="xs">
            <Button type="submit" disabled={isPending} loading={isPending}>
              {t("aiAgent:personal.submitCreate")}
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
