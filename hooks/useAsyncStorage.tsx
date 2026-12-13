import { useState, useEffect, useLayoutEffect, useCallback, useRef } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * Hook for managing AsyncStorage with state synchronization
 * @param key - The storage key
 * @param initialValue - Initial value if key doesn't exist
 * @returns [storedValue, setValue, removeValue, isLoading]
 */
export function useAsyncStorage<T>(
  key: string,
  initialValue?: T,
): [T | null, (value: T | null) => Promise<void>, () => Promise<void>, boolean] {
  const [state, setState] = useState<{ key: string; value: T | null; isLoading: boolean }>({
    key,
    value: initialValue ?? null,
    isLoading: true,
  });
  const writeRevRef = useRef(0);
  const activeKeyRef = useRef(key);
  useLayoutEffect(() => {
    activeKeyRef.current = key;
  }, [key]);

  // Load initial value from storage
  useEffect(() => {
    let cancelled = false;
    const startRev = writeRevRef.current;
    const loadStoredValue = async () => {
      try {
        const item = await AsyncStorage.getItem(key);
        if (cancelled || activeKeyRef.current !== key || writeRevRef.current !== startRev) return;
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- generic JSON storage hook returns caller's serialized T
        const nextValue = item !== null ? (JSON.parse(item) as T) : (initialValue ?? null);
        setState({ key, value: nextValue, isLoading: false });
      } catch (error) {
        if (cancelled || activeKeyRef.current !== key || writeRevRef.current !== startRev) return;
        console.error(`Error loading ${key} from AsyncStorage:`, error);
        setState({ key, value: initialValue ?? null, isLoading: false });
      }
    };

    void loadStoredValue();
    return () => {
      cancelled = true;
    };
  }, [key, initialValue]);

  // Set value in storage
  const setValue = useCallback(
    async (value: T | null) => {
      const opRev = ++writeRevRef.current;
      try {
        if (value === null) {
          await AsyncStorage.removeItem(key);
        } else {
          await AsyncStorage.setItem(key, JSON.stringify(value));
        }
        if (activeKeyRef.current === key && writeRevRef.current === opRev) {
          setState({ key, value, isLoading: false });
        }
      } catch (error) {
        console.error(`Error setting ${key} in AsyncStorage:`, error);
        throw error;
      }
    },
    [key],
  );

  // Remove value from storage
  const removeValue = useCallback(async () => {
    const opRev = ++writeRevRef.current;
    try {
      await AsyncStorage.removeItem(key);
      if (activeKeyRef.current === key && writeRevRef.current === opRev) {
        setState({ key, value: null, isLoading: false });
      }
    } catch (error) {
      console.error(`Error removing ${key} from AsyncStorage:`, error);
      throw error;
    }
  }, [key]);

  const isCurrentKey = state.key === key;
  const storedValue = isCurrentKey ? state.value : (initialValue ?? null);
  const isLoading = !isCurrentKey || state.isLoading;

  return [storedValue, setValue, removeValue, isLoading];
}
