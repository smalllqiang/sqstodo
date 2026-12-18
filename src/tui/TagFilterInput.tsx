import { useState } from 'react';
import { Box, Text, useInput } from 'ink';
import {
  TagFilterSyntaxError,
  parseTagExpression,
  type TagExpression,
} from '../domain/tag-filter.js';
import { getErrorMessage, truncateToWidth } from './format.js';
import { LineInput } from './LineInput.js';

interface TagFilterInputProps {
  width: number;
  onSubmit(expression: TagExpression | null, text: string): void;
  onCancel(): void;
}

export function TagFilterInput({ width, onSubmit, onCancel }: TagFilterInputProps) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);

  useInput((_input, key) => {
    if (key.ctrl || key.meta) {
      return;
    }
    if (key.escape) {
      onCancel();
    }
  });

  const submit = (value: string): void => {
    const trimmed = value.trim();
    if (trimmed.length === 0) {
      onSubmit(null, '');
      return;
    }

    try {
      const expression = parseTagExpression(trimmed);
      setError(null);
      onSubmit(expression, trimmed);
    } catch (parseError) {
      setError(
        parseError instanceof TagFilterSyntaxError
          ? `筛选表达式错误：${parseError.message}`
          : `筛选表达式错误：${getErrorMessage(parseError)}`,
      );
    }
  };

  return (
    <Box
      flexDirection="column"
      borderStyle="round"
      borderColor="cyan"
      paddingX={1}
      width={width}
    >
      <Text bold color="cyan">
        标签筛选
      </Text>

      <Box marginTop={1}>
        <Box width={8}>
          <Text>表达式</Text>
        </Box>
        <LineInput
          value={text}
          onChange={(value) => {
            setText(value);
            if (error !== null) {
              setError(null);
            }
          }}
          onSubmit={submit}
          focus
          placeholder="例如 (1 AND 2) OR (NOT 3)"
        />
      </Box>

      <Box marginTop={1}>
        {error !== null ? (
          <Text color="red">{truncateToWidth(error, Math.max(10, width - 4))}</Text>
        ) : (
          <Text dimColor>支持 ( ) AND OR NOT，AND 优先于 OR；留空清除筛选</Text>
        )}
      </Box>

      <Box marginTop={1}>
        <Text dimColor>Enter 应用 · Esc 取消</Text>
      </Box>
    </Box>
  );
}
