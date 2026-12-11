import { useState, useEffect, useCallback } from 'react';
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

  // Load initial value from storage
  useEffect(() => {
    let cancelled = false;
    const loadStoredValue = async () => {
      try {
        const item = await AsyncStorage.getItem(key);
        if (cancelled) return;
        const nextValue = item !== null ? (JSON.parse(item) as T) : (initialValue ?? null);
        setState({ key, value: nextValue, isLoading: false });
      } catch (error) {
        if (cancelled) return;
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
      try {
        setState({ key, value, isLoading: false });
        if (value === null) {
          await AsyncStorage.removeItem(key);
        } else {
          await AsyncStorage.setItem(key, JSON.stringify(value));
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
    try {
      setState({ key, value: null, isLoading: false });
      await AsyncStorage.removeItem(key);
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
