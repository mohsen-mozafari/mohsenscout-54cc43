import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { TextInput, type TextInputProps } from 'react-native';

export type FlushInputRegistry = { readonly current: Set<() => void> };

export function flushRegisteredInputs(registry?: FlushInputRegistry | null): void {
  if (!registry) return;
  for (const flushFn of registry.current) {
    flushFn();
  }
}

export function useBufferedDraftValue(params: {
  externalValue: string;
  onCommit: (next: string) => void;
  delayMs?: number;
  flushRegistryRef?: FlushInputRegistry;
}) {
  const { externalValue, onCommit, delayMs = 180, flushRegistryRef } = params;
  const [localValue, setLocalValue] = useState(externalValue);
  const localValueRef = useRef(externalValue);
  const lastCommittedRef = useRef(externalValue);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onCommitRef = useRef(onCommit);
  useEffect(() => {
    onCommitRef.current = onCommit;
  }, [onCommit]);

  useEffect(() => {
    if (externalValue !== lastCommittedRef.current) {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      lastCommittedRef.current = externalValue;
      localValueRef.current = externalValue;
      setLocalValue(externalValue);
    }
  }, [externalValue]);

  const flushNow = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const latest = localValueRef.current;
    if (latest !== lastCommittedRef.current) {
      lastCommittedRef.current = latest;
      onCommitRef.current(latest);
    }
  }, []);

  useEffect(() => {
    const registrySet = flushRegistryRef?.current;
    if (!registrySet) return undefined;
    registrySet.add(flushNow);
    return () => {
      registrySet.delete(flushNow);
    };
  }, [flushRegistryRef, flushNow]);

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      const latest = localValueRef.current;
      if (latest !== lastCommittedRef.current) {
        lastCommittedRef.current = latest;
        onCommitRef.current(latest);
      }
    };
  }, []);

  const handleChangeText = useCallback(
    (next: string) => {
      localValueRef.current = next;
      setLocalValue(next);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        const latest = localValueRef.current;
        if (latest !== lastCommittedRef.current) {
          lastCommittedRef.current = latest;
          onCommitRef.current(latest);
        }
      }, delayMs);
    },
    [delayMs],
  );

  return {
    value: localValue,
    handleChangeText,
    flushNow,
  };
}

export interface BufferedTextInputProps extends Omit<TextInputProps, 'value' | 'onChangeText'> {
  value: string;
  onChangeText: (text: string) => void;
  delayMs?: number;
  flushRegistryRef?: FlushInputRegistry;
}

/**
 * Leaf TextInput that buffers keystrokes locally so large screens and Zustand
 * stores only commit after typing settles (~180ms), on blur, or via registry flush.
 */
export const BufferedTextInput = memo(function BufferedTextInput({
  value,
  onChangeText,
  delayMs = 180,
  flushRegistryRef,
  onBlur,
  ...rest
}: BufferedTextInputProps) {
  const {
    value: localValue,
    handleChangeText,
    flushNow,
  } = useBufferedDraftValue({
    externalValue: value,
    onCommit: onChangeText,
    delayMs,
    flushRegistryRef,
  });

  return (
    <TextInput
      {...rest}
      value={localValue}
      onChangeText={handleChangeText}
      onBlur={(e) => {
        flushNow();
        onBlur?.(e);
      }}
    />
  );
});
