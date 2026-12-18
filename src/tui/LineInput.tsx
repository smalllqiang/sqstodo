import { useEffect, useState } from 'react';
import { Text, useInput } from 'ink';

interface LineInputProps {
  value: string;
  onChange(value: string): void;
  onSubmit(value: string): void;
  focus: boolean;
  placeholder?: string;
}

function toCharacters(value: string): string[] {
  return Array.from(value);
}

/**
 * Single-line text input for the TUI forms.
 *
 * ink-text-input v6 turns Ctrl+A/Ctrl+E into visible characters on Ink 8, so
 * this component handles editing itself and ignores all Ctrl/Meta shortcuts it
 * does not explicitly support.
 */
export function LineInput({
  value,
  onChange,
  onSubmit,
  focus,
  placeholder = '',
}: LineInputProps) {
  const [cursor, setCursor] = useState(() => toCharacters(value).length);

  useEffect(() => {
    setCursor((current) => Math.min(current, toCharacters(value).length));
  }, [value]);

  useInput(
    (input, key) => {
      if (key.ctrl || key.meta) {
        return;
      }
      if (key.upArrow || key.downArrow || key.tab || key.escape) {
        return;
      }

      const characters = toCharacters(value);
      const safeCursor = Math.min(cursor, characters.length);

      if (key.return) {
        onSubmit(value);
        return;
      }
      if (key.leftArrow) {
        setCursor(Math.max(0, safeCursor - 1));
        return;
      }
      if (key.rightArrow) {
        setCursor(Math.min(characters.length, safeCursor + 1));
        return;
      }
      if (key.home) {
        setCursor(0);
        return;
      }
      if (key.end) {
        setCursor(characters.length);
        return;
      }
      if (key.backspace) {
        if (safeCursor === 0) {
          return;
        }
        const next = [...characters];
        next.splice(safeCursor - 1, 1);
        onChange(next.join(''));
        setCursor(safeCursor - 1);
        return;
      }
      if (key.delete) {
        if (safeCursor >= characters.length) {
          return;
        }
        const next = [...characters];
        next.splice(safeCursor, 1);
        onChange(next.join(''));
        return;
      }

      const printable = input.replace(/[\u0000-\u001f\u007f]/gu, '');
      if (printable.length === 0) {
        return;
      }
      const inserted = toCharacters(printable);
      const next = [
        ...characters.slice(0, safeCursor),
        ...inserted,
        ...characters.slice(safeCursor),
      ];
      onChange(next.join(''));
      setCursor(safeCursor + inserted.length);
    },
    { isActive: focus },
  );

  if (value.length === 0) {
    if (!focus) {
      return placeholder.length > 0 ? <Text dimColor>{placeholder}</Text> : <Text> </Text>;
    }
    const placeholderCharacters = toCharacters(placeholder);
    const first = placeholderCharacters[0];
    if (first === undefined) {
      return <Text inverse> </Text>;
    }
    return (
      <Text>
        <Text inverse>{first}</Text>
        <Text dimColor>{placeholderCharacters.slice(1).join('')}</Text>
      </Text>
    );
  }

  if (!focus) {
    return <Text>{value}</Text>;
  }

  const characters = toCharacters(value);
  const safeCursor = Math.min(cursor, characters.length);
  const before = characters.slice(0, safeCursor).join('');
  const atCursor = characters[safeCursor];
  const after = characters.slice(safeCursor + 1).join('');

  return (
    <Text>
      {before}
      <Text inverse>{atCursor ?? ' '}</Text>
      {after}
    </Text>
  );
}
