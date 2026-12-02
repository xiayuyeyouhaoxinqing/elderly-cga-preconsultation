import { create } from 'zustand';

interface ReadingPreferences {
  largeText: boolean;
  highContrast: boolean;
}

interface QuestionnaireReadingStore extends ReadingPreferences {
  restorePreferences: () => void;
  togglePreference: (preference: keyof ReadingPreferences) => void;
}

const storageKey = 'questionnaire-reading-preferences';
const defaults: ReadingPreferences = { largeText: false, highContrast: false };

export const useQuestionnaireReadingStore = create<QuestionnaireReadingStore>()((set, get) => ({
  ...defaults,

  restorePreferences: () => {
    try {
      const stored: Partial<ReadingPreferences> | null = JSON.parse(
        localStorage.getItem(storageKey) ?? 'null'
      );
      set({
        largeText: stored?.largeText === true,
        highContrast: stored?.highContrast === true,
      });
    } catch {
      // 已在本页使用的设置在浏览器禁用存储时仍然有效。
    }
  },

  togglePreference: (preference) => {
    set({ [preference]: !get()[preference] });
    const { largeText, highContrast } = get();

    try {
      localStorage.setItem(storageKey, JSON.stringify({ largeText, highContrast }));
    } catch {
      // 存储失败时，继续应用内存中的设置。
    }
  },
}));
