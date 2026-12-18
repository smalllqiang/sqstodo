import { useRef, useState } from 'react';
import { Box, Text, useInput } from 'ink';
import type { Todo } from '../domain/todo.js';
import { getErrorMessage, truncateToWidth } from './format.js';

interface ConfirmDeleteProps {
  todo: Todo;
  width: number;
  onConfirm(): Promise<void>;
  onCancel(): void;
}

export function ConfirmDelete({ todo, width, onConfirm, onCancel }: ConfirmDeleteProps) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const savingRef = useRef(false);

  const confirm = async (): Promise<void> => {
    if (savingRef.current) {
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setError(null);

    try {
      await onConfirm();
    } catch (deleteError) {
      savingRef.current = false;
      setSaving(false);
      setError(getErrorMessage(deleteError));
    }
  };

  useInput((input, key) => {
    if (savingRef.current) {
      return;
    }
    if (key.ctrl || key.meta) {
      return;
    }
    if (key.escape || input === 'n' || input === 'N') {
      onCancel();
      return;
    }
    if (key.return || input === 'y' || input === 'Y') {
      void confirm();
    }
  });

  const title = truncateToWidth(todo.title, Math.max(12, width - 14));

  return (
    <Box
      flexDirection="column"
      borderStyle="round"
      borderColor="red"
      paddingX={1}
      width={width}
    >
      <Text bold color="red">
        删除 Todo
      </Text>
      <Box marginTop={1}>
        <Text>确定删除“{title}”吗？</Text>
      </Box>
      <Box>
        <Text dimColor>此操作无法撤销。</Text>
      </Box>
      <Box marginTop={1}>
        {error !== null ? (
          <Text color="red">{error}</Text>
        ) : saving ? (
          <Text color="yellow">删除中…</Text>
        ) : (
          <Text dimColor>y / Enter 确认 · n / Esc 取消</Text>
        )}
      </Box>
    </Box>
  );
}
