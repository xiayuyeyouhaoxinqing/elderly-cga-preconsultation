import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useQuestionnaireReadingStore as store } from '@/lib/stores/useQuestionnaireReadingStore';

const getItem = vi.fn();
const setItem = vi.fn();

beforeEach(() => {
  getItem.mockReset().mockReturnValue(null);
  setItem.mockReset();
  vi.stubGlobal('localStorage', { getItem, setItem });
  store.setState({ largeText: false, highContrast: false });
});

afterEach(() => vi.unstubAllGlobals());

describe('questionnaire reading preferences', () => {
  it('uses standard display when there is no saved preference', () => {
    store.getState().restorePreferences();
    expect(store.getState()).toMatchObject({ largeText: false, highContrast: false });
  });

  it('toggles each setting independently and restores the saved settings', () => {
    const { restorePreferences, togglePreference } = store.getState();

    togglePreference('largeText');
    togglePreference('highContrast');
    togglePreference('largeText');
    expect(store.getState()).toMatchObject({ largeText: false, highContrast: true });

    const [key, savedValue] = setItem.mock.lastCall!;
    expect(JSON.parse(savedValue)).toEqual({ largeText: false, highContrast: true });

    store.setState({ largeText: false, highContrast: false });
    getItem.mockReturnValue(savedValue);
    restorePreferences();

    expect(getItem).toHaveBeenCalledWith(key);
    expect(store.getState()).toMatchObject({ largeText: false, highContrast: true });
  });

  it('handles malformed storage and validates each preference', () => {
    getItem.mockReturnValueOnce('{invalid').mockReturnValueOnce('{"highContrast":true,"largeText":"true"}');
    store.getState().restorePreferences();
    expect(store.getState()).toMatchObject({ largeText: false, highContrast: false });

    store.getState().restorePreferences();
    expect(store.getState()).toMatchObject({ largeText: false, highContrast: true });
  });

  it('keeps the controls usable when browser storage is blocked', () => {
    const blocked = () => { throw new Error('Storage is blocked'); };
    getItem.mockImplementation(blocked);
    setItem.mockImplementation(blocked);

    store.getState().restorePreferences();
    store.getState().togglePreference('largeText');
    store.getState().restorePreferences();

    expect(store.getState()).toMatchObject({ largeText: true, highContrast: false });
  });
});
