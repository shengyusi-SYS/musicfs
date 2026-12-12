import { createContext, useContext, useState, type ReactNode } from 'react';
import { Badge, Button, Drawer, Grid, Splitter, Tooltip } from 'antd';
import { AppstoreOutlined, CustomerServiceOutlined, LinkOutlined, MenuFoldOutlined, MenuOutlined, MenuUnfoldOutlined, SettingOutlined } from '@ant-design/icons';
import { t } from '../i18n';
import type { WorkspacePage } from './workspace-navigation';
import { LanguageSwitch } from './language-switch';
import './app-frame.css';

export function Brand() {
  return <><svg aria-hidden="true" viewBox="0 0 36 36" width="34" height="34"><rect width="36" height="36" rx="10" fill="currentColor" />
    <path d="M8 16v5m5-10v14m5-18v22m5-17v12m5-9v5" stroke="white" strokeWidth="2.6" strokeLinecap="round" /></svg>MusicFS</>;
}

export const titles = {
  get library() { return t("音乐库"); }, get connection() { return t("连接与挂载"); },
  get plugins() { return t("插件"); }, get settings() { return t("设置"); }
};
const icons = { library: <CustomerServiceOutlined />, connection: <LinkOutlined />, plugins: <AppstoreOutlined />, settings: <SettingOutlined /> };
const widthKey = 'musicfs.sidebar.width';
const collapsedKey = 'musicfs.sidebar.collapsed';

const Sidebar = createContext<{ slot: HTMLElement | null; close(): void; expand(): void }>({ slot: null, close() {}, expand() {} });
export const useSidebar = () => useContext(Sidebar);

type FrameProps = {
  page: WorkspacePage; navigate(next: WorkspacePage): void; dirty: boolean;
  service: ReactNode; status: string; state: 'success' | 'processing' | 'error'; children: ReactNode;
};

export function AppFrame({ page, navigate, dirty, status, state, service, children }: FrameProps) {
  const screens = Grid.useBreakpoint();
  const desktop = !!screens.md;
  const [drawer, setDrawer] = useState(false);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [compact, setCompact] = useState(() => localStorage.getItem(collapsedKey) === 'true');
  const [width, setWidth] = useState(() => Number(localStorage.getItem(widthKey)) || 268);
  const collapsed = desktop && compact;
  function collapse(next: boolean) {
    localStorage.setItem(collapsedKey, String(next));
    setCompact(next);
  }
  function go(next: WorkspacePage) {
    setDrawer(false);
    if (next === 'library' && collapsed && page === next) collapse(false);
    navigate(next);
  }
  function link(key: WorkspacePage) {
    const button = <button className="app-link" aria-label={titles[key]} aria-current={page === key ? 'page' : undefined} onClick={() => go(key)}>
      {icons[key]}<span className="app-label">{titles[key]}</span>{key === 'library' && dirty && <span className="unsaved-dot" aria-label={t("有未保存的目录修改")} />}
    </button>;
    return collapsed ? <Tooltip title={titles[key]} placement="right">{button}</Tooltip> : button;
  }
  const brand = <a href="?page=library" className="wordmark" onClick={event => { event.preventDefault(); go('library'); }}><Brand /></a>;
  const label = collapsed ? t("展开侧栏") : t("收起侧栏");
  const sidebar = <aside className={'app-sidebar' + (collapsed ? ' is-compact' : '')}>
    {desktop && <header className="sidebar-header">{!collapsed && brand}
      <Tooltip title={label}><Button type="text" aria-label={label} onClick={() => collapse(!collapsed)} icon={collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />} /></Tooltip>
    </header>}
    <nav aria-label={t("主导航")}>
      {link('library')}
      <div className="library-sidebar-slot" ref={setSlot} hidden={page !== 'library' || collapsed} />
      <div className="app-destinations">{link('connection')}{link('plugins')}{link('settings')}</div>
    </nav>
    <footer className="sidebar-footer">
      {!collapsed && <Badge status={state} text={status} />}
      {desktop && <div className="app-tools"><LanguageSwitch />{service}</div>}
    </footer>
  </aside>;
  return <Sidebar.Provider value={{ slot: collapsed ? null : slot, close: () => setDrawer(false), expand: () => desktop ? collapse(false) : setDrawer(true) }}>
    <div className={'workspace workspace-' + page + (collapsed ? ' compact' : '')}>
      {!desktop && <header className="mobile-header"><Button type="text" aria-label={t("打开导航")} icon={<MenuOutlined />} onClick={() => setDrawer(true)} />
        {brand}<div className="app-tools"><LanguageSwitch />{service}</div>
      </header>}
      <Splitter className="app-splitter" lazy onResizeEnd={sizes => {
        if (!desktop || collapsed || !sizes[0]) return;
        setWidth(sizes[0]); localStorage.setItem(widthKey, String(sizes[0]));
      }} onDraggerDoubleClick={() => collapse(true)}>
        <Splitter.Panel className="app-sidebar-panel" min={desktop ? collapsed ? 68 : 230 : 0} max={desktop ? collapsed ? 68 : '40%' : 0}
          size={desktop ? collapsed ? 68 : Math.min(width, 410) : 0} resizable={desktop && !collapsed}>{desktop && sidebar}</Splitter.Panel>
        <Splitter.Panel className="app-content-panel">{children}</Splitter.Panel>
      </Splitter>
      {!desktop && <Drawer className="app-navigation-drawer" title={t("主导航")} placement="left" open={drawer} size={320} onClose={() => setDrawer(false)} destroyOnHidden>{sidebar}</Drawer>}
    </div>
  </Sidebar.Provider>;
}
