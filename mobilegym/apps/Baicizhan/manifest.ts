import type { AppManifest } from '@/os/types/manifest';
import launcherLogo from './assets/launcher-logo.png';

export const manifest: AppManifest = {
  id: 'baicizhan',
  packageName: 'com.baicizhan.vocab',
  displayName: '百词斩',
  displayNameEn: 'Baicizhan',
  version: '1.0.0',
  versionCode: 1,
  type: 'plugin',
  icon: launcherLogo,
  iconBackground: 'transparent',
  iconForeground: '#ffffff',
  iconImageFit: 'contain',
  iconImageScale: 1,
  designViewportWidth: 412,
  theme: {
    colors: {
      primary: '#4F46E5',
      primaryDark: '#3730A3',
      background: '#F9FAFB',
      surface: '#ffffff',
      textPrimary: '#111827',
      textSecondary: '#6B7280',
      border: '#E5E7EB',
      statusBarForeground: 'dark',
      navigationBarForeground: 'dark',
    },
  },
  aliases: ['baicizhan', '背单词', '英语学习'],
};
