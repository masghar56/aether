/**
 * localStorage that never throws: private mode, a full quota, disabled storage or corrupt JSON
 * all degrade to "nothing stored" instead of breaking the page.
 */
export const safeStorage = {
  getItem(key: string): string | null {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  setItem(key: string, value: string): void {
    try {
      window.localStorage.setItem(key, value);
    } catch {
      // Quota exceeded or storage disabled: the app keeps working without persistence.
    }
  },
  removeItem(key: string): void {
    try {
      window.localStorage.removeItem(key);
    } catch {
      // ignore
    }
  },
};

export function readJson<T>(key: string, parse: (raw: unknown) => T | undefined): T | undefined {
  const raw = safeStorage.getItem(key);
  if (raw === null) return undefined;
  try {
    return parse(JSON.parse(raw));
  } catch {
    return undefined;
  }
}

export function writeJson(key: string, value: unknown): void {
  try {
    safeStorage.setItem(key, JSON.stringify(value));
  } catch {
    // unserialisable value: skip
  }
}
