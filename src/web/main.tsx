import { StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { App as AntApp, ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import enUS from 'antd/locale/en_US';
import dayjs from 'dayjs';
import 'dayjs/locale/zh-cn';
import { useTranslation } from 'react-i18next';
import { currentLanguage, t } from './i18n';
import { App } from './shell';
import 'antd/dist/reset.css';
import './theme.css';

function LocalizedApp() {
  useTranslation();
  const language = currentLanguage();
  useEffect(() => {
    document.documentElement.lang = language;
    document.title = t('MusicFS · 音乐文件服务');
    dayjs.locale(language === 'en' ? 'en' : 'zh-cn');
  }, [language]);
  return <ConfigProvider locale={language === 'en' ? enUS : zhCN} button={{ autoInsertSpace: false }} theme={{ token: {
    colorPrimary: '#08796c', colorInfo: '#08796c', colorBgLayout: '#f6f8f8',
    colorText: '#182c30', colorTextSecondary: '#5d7077', colorBorder: '#d9e2e4',
    borderRadius: 8, controlHeight: 36, fontSize: 14,
    fontFamily: 'Inter, system-ui, "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif'
  } }}><AntApp><App /></AntApp></ConfigProvider>;
}
// Initialization uses bundled resources, so changing languages needs no network request.
createRoot(document.getElementById('root')!).render(<StrictMode><LocalizedApp /></StrictMode>);
