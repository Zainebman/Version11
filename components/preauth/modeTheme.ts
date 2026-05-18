import type { AppMode } from '@/stores/settingsStore';

export type PreAuthModeTheme = {
  accent: string;
  background: string;
  panel: string;
  border: string;
  text: string;
  mutedText: string;
  inputBackground: string;
  inputTextSize: number;
  labelTextSize: number;
  titleTextSize: number;
  buttonHeight: number;
};

export function getPreAuthModeTheme(mode: AppMode): PreAuthModeTheme {
  switch (mode) {
    case 'assistant':
      return {
        accent: '#FF7A1A',
        background: '#071119',
        panel: '#101C25',
        border: '#2E3C49',
        text: '#FFFFFF',
        mutedText: '#B5C2CC',
        inputBackground: '#0B1620',
        inputTextSize: 17,
        labelTextSize: 14,
        titleTextSize: 34,
        buttonHeight: 58,
      };
    case 'low_vision':
      return {
        accent: '#00D26A',
        background: '#02030A',
        panel: '#0B1020',
        border: '#5FE08F',
        text: '#FFFFFF',
        mutedText: '#D8E6DE',
        inputBackground: '#050816',
        inputTextSize: 22,
        labelTextSize: 17,
        titleTextSize: 40,
        buttonHeight: 70,
      };
    case 'blind':
    default:
      return {
        accent: '#4D9FFF',
        background: '#050714',
        panel: '#0E1526',
        border: '#2D5F9A',
        text: '#FFFFFF',
        mutedText: '#D7E4EA',
        inputBackground: '#0A1020',
        inputTextSize: 20,
        labelTextSize: 16,
        titleTextSize: 38,
        buttonHeight: 72,
      };
  }
}
