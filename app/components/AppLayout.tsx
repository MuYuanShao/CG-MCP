import SupplyTraceLookup from './drugremote/SupplyTraceLookup';
import { useEffect, useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  LayoutDashboard,
  ShoppingCart,
  Package,
  FileCheck,
  Tag,
  Building2,
  ClipboardList,
  TrendingUp,
  AlertTriangle,
  Menu,
  Bell,
  Search,
  ChevronDown,
  ChevronRight,
  Users,
  Shield,
  RotateCcw,
  Truck,
  FileText,
} from 'lucide-react';
import ProductManagement from './ProductManagement';
import UnifiedDrugCatalog from './UnifiedDrugCatalog';
import DrugSyncSettingsPage from './drugremote/HunanSyncSettings';
import OperationLogManagement from './OperationLogManagement';
import DrugAccessSettings from './drugremote/DrugAccessSettings';
import IntegrationManagement from './IntegrationManagement';
import LicenseManagement from './LicenseManagement';
import PurchaseManagement from './PurchaseManagement';
import ProcurementWorkspace, { type ProcurementSection } from './ProcurementWorkspace';
import SupplierFulfillmentWorkspace from './SupplierFulfillmentWorkspace';
import InventoryManagement from './InventoryManagement';
import SettlementManagement from './SettlementManagement';
import DrugFinance from './DrugFinance';
import UserManagement from './UserManagement';
import RoleManagement from './RoleManagement';
import SupplierManagement from './SupplierManagement';
import CategoryManagement from './CategoryManagement';
import RefundManagement from './RefundManagement';
import Dashboard from './Dashboard';
import HospitalManagement from './HospitalManagement';
import AiSearchDialog from './AiSearchDialog';
import { Button } from './ui/button';
import { useIsMobile } from './ui/use-mobile';
import { logout, type StoredUser } from '../services/auth';
import { listLicenseSubmissions } from '../services/licenses';

interface AppLayoutProps {
  authUser: StoredUser;
  onLogout: () => void;
}

const navItems = [
  { id: 'dashboard', label: '工作台', icon: LayoutDashboard },
  { id: 'hospitals', label: '医院管理', icon: Building2 },
  { id: 'suppliers', label: '供应商管理', icon: Truck },
  { id: 'products', label: '商品目录', icon: ClipboardList },
  { id: 'drugs', label: '药品目录', icon: ClipboardList },
  { id: 'drug-settings', label: '药品接入管理', icon: Shield },
  { id: 'drug-sync', label: '药品同步管理', icon: RotateCcw },
  { id: 'operation-logs', label: '日志记录', icon: FileText },
  { id: 'orders', label: '采购管理', icon: ShoppingCart },
  { id: 'integration', label: '采购对接', icon: RotateCcw },
  { id: 'licenses', label: '证照管理', icon: FileCheck },
  { id: 'categories', label: '分类管理', icon: Tag },
  { id: 'supply-trace', label: '追溯码查验', icon: Search },
  { id: 'refunds', label: '退货管理', icon: RotateCcw },
  { id: 'inventory', label: '库存管理', icon: Package },
  { id: 'settlement', label: '结算管理', icon: TrendingUp },
  { id: 'invoice', label: '发票管理', icon: FileText },
  { id: 'users', label: '用户管理', icon: Users },
  { id: 'roles', label: '角色管理', icon: Shield },
  { id: 'settings', label: '系统设置', icon: Shield },
];

const navDescriptions: Record<string, string> = {
  dashboard: '今日概览与待办事项',
  hospitals: '医院医保身份与合作供应商管理',
  suppliers: '企业身份、多医院合作申请与院方审批',
  products: '商品目录维护与价格管理',
  drugs: '湖南招采与医院维护药品统一目录',
  'drug-settings': '医院接入与供应商身份配置',
  'drug-sync': '招采目录同步、定时申报任务与审批结果回查',
  'operation-logs': '查看本租户的前端操作记录',
  integration: 'SPD-PR 商品下发、采购数据上传与订购报表',
  licenses: '证照效期管理与合规审核',
  categories: '商品分类管理与配置',
  refunds: '查询院方药品退货进度与出库明细',
  inventory: '查询本供应商供入医院的药品库存及批次',
  settlement: '结算单生成与对账确认',
  invoice: '发票登记与签收审核',
  users: '用户信息与所属供应商管理',
  roles: '角色权限管理与菜单分配',
  settings: 'SPD-PR服务器IP地址、端口及对接实例配置',
};

const navGroups = [
  { title: '总览', items: navItems.filter((item) => ['dashboard'].includes(item.id)) },
  { title: '主数据', items: navItems.filter((item) => ['hospitals', 'suppliers', 'products', 'drugs', 'licenses', 'categories'].includes(item.id)) },
  { title: '业务流转', items: navItems.filter((item) => ['orders', 'integration', 'supply-trace', 'refunds', 'inventory', 'settlement', 'invoice'].includes(item.id)) },
  { title: '系统', items: navItems.filter((item) => ['drug-settings', 'drug-sync', 'operation-logs', 'users', 'roles', 'settings'].includes(item.id)) },
];

const procurementItems: ReadonlyArray<{ id: ProcurementSection; label: string }> = [
  { id: 'plans', label: '采购计划' },
  { id: 'orders', label: '供货单' },
  { id: 'acceptance', label: '验收结果' },
];

export default function AppLayout({ authUser, onLogout }: AppLayoutProps) {
  const isMobile = useIsMobile();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [activeNav, setActiveNav] = useState('dashboard');
  const [purchaseSection, setPurchaseSection] = useState<ProcurementSection>('plans');
  const [purchaseExpanded, setPurchaseExpanded] = useState(true);
  const procurementMenuId = useId();
  const [showAiSearchDialog, setShowAiSearchDialog] = useState(false);

  useEffect(() => {
    if (!isMobile) setMobileNavOpen(false);
  }, [isMobile]);

  const canReadDrugs = authUser.permissions.includes('drugs:read');
  const canUseGoodsProcurement = authUser.permissions.some(value =>
    value.startsWith('purchasePlans:') || value.startsWith('purchaseOrders:'));
  const canManageLicenses = canReadDrugs && authUser.permissions.includes('drugs:submit');
  const licenseSubmissions = useQuery({
    queryKey: ['license-submissions', authUser.username],
    queryFn: ({ signal }) => listLicenseSubmissions(signal),
    enabled: canManageLicenses && activeNav !== 'licenses',
    retry: false,
    refetchInterval: 15_000,
  });
  const pendingLicenseRollbacks = canManageLicenses
    ? licenseSubmissions.data?.filter(job => job.state === 'REJECTED').length ?? 0 : 0;

  const activeNavItem = navItems.find((item) => item.id === activeNav) ?? navItems[0];
  const currentSection = purchaseSection === 'acceptance' && !canReadDrugs ? 'plans' : purchaseSection;
  const procurementActive = activeNav === 'orders';
  const expandedSidebar = !sidebarCollapsed || isMobile;
  const normalizedRole = authUser.role.toUpperCase();
  const hasAdministratorRole = ['ADMIN', 'ROLE_ADMIN', 'SPD_ADMIN', 'SYSTEM_ADMIN'].includes(normalizedRole);
  const isAdministrator = authUser.username.toLowerCase() === 'admin' || hasAdministratorRole;
  const canReviewLegacyLicenses = hasAdministratorRole && authUser.permissions.includes('licenses:view');

  const renderPage = () => {
    switch (activeNav) {
      case 'dashboard': return <Dashboard />;
      case 'hospitals': return <HospitalManagement permissions={authUser.permissions} ownerKey={authUser.username} />;
      case 'suppliers': return <SupplierManagement permissions={authUser.permissions} ownerKey={authUser.username} />;
      case 'products': return <ProductManagement canDispatch={authUser.permissions.includes('integration:manage')} />;
      case 'drugs': return <UnifiedDrugCatalog key={authUser.username} permissions={authUser.permissions} ownerKey={authUser.username} />;
      case 'drug-sync': return authUser.permissions.includes('drugs:read') && <DrugSyncSettingsPage key={authUser.username} ownerKey={authUser.username} canManage={authUser.permissions.includes('integration:manage')} canSubmit={authUser.permissions.includes('drugs:submit')} />;
      case 'operation-logs': return authUser.permissions.includes('integration:manage') && <OperationLogManagement key={authUser.username} ownerKey={authUser.username} />;
      case 'drug-settings': return authUser.permissions.includes('integration:manage') ? <section className="space-y-5 p-6"><h1 className="text-2xl font-semibold">药品接入管理</h1><DrugAccessSettings /></section> : <p>无药品接入管理权限。</p>;
      case 'integration': return <IntegrationManagement permissions={authUser.permissions} />;
      case 'settings': return <IntegrationManagement permissions={authUser.permissions} settingsOnly />;
      case 'orders': return <ProcurementWorkspace key={authUser.username} permissions={authUser.permissions}
        ownerKey={authUser.username} section={currentSection} onSectionChange={setPurchaseSection}
        legacy={<PurchaseManagement isAdministrator={isAdministrator} tab={currentSection === 'orders' ? 'order' : 'plan'}
          onTabChange={tab => setPurchaseSection(tab === 'order' ? 'orders' : 'plans')} />} />;
      case 'licenses': return <LicenseManagement key={authUser.username} ownerKey={authUser.username}
        canSync={canReadDrugs} canManage={canManageLicenses} canReviewLegacy={canReviewLegacyLicenses} />;
      case 'categories': return <CategoryManagement canManage={authUser.permissions.includes('categories:manage')} />;
      case 'supply-trace': return <SupplyTraceLookup key={authUser.username} ownerKey={authUser.username} />;
      case 'refunds': return <SupplierFulfillmentWorkspace key={`returns:${authUser.username}`} kind="returns" permissions={authUser.permissions} ownerKey={authUser.username} legacy={<RefundManagement />} />;
      case 'inventory': return <SupplierFulfillmentWorkspace key={`inventory:${authUser.username}`} kind="inventory" permissions={authUser.permissions} ownerKey={authUser.username} legacy={<InventoryManagement />} />;
      case 'settlement': return authUser.permissions.includes('drugs:finance:read') ? <DrugFinance key={authUser.username} invoice={false} permissions={authUser.permissions} /> : <SettlementManagement />;
      case 'invoice': return authUser.permissions.includes('drugs:finance:read') ? <DrugFinance key={authUser.username} invoice permissions={authUser.permissions} /> : <p>未授权药品发票查询</p>;
      case 'users': return <UserManagement key={authUser.username} ownerKey={authUser.username} permissions={authUser.permissions} />;
      case 'roles': return <RoleManagement key={authUser.username} ownerKey={authUser.username} canManage={authUser.permissions.includes('users:assignRole')} />;
      default: return <Dashboard />;
    }
  };

  const visibleNavItem = (id: string) => {
    switch (id) {
      case 'integration':
      case 'settings': return authUser.permissions.includes('integration:read');
      case 'drug-settings':
      case 'operation-logs': return authUser.permissions.includes('integration:manage');
      case 'roles': return authUser.permissions.includes('users:assignRole');
      case 'supply-trace':
      case 'drug-sync': return canReadDrugs;
      case 'orders': return canReadDrugs || canUseGoodsProcurement;
      default: return true;
    }
  };

  const navigate = (id: string) => {
    setActiveNav(id);
    if (isMobile) setMobileNavOpen(false);
  };

  return (
    <div className="min-h-screen bg-[#eef3f8] text-[#172033] md:flex">
      {isMobile && mobileNavOpen && (
        <button type="button" aria-label="关闭导航" className="fixed inset-0 z-30 bg-slate-950/45 backdrop-blur-sm md:hidden" onClick={() => setMobileNavOpen(false)} />
      )}
      <div className={`${isMobile ? `fixed inset-y-0 left-0 z-40 w-72 ${mobileNavOpen ? 'translate-x-0' : '-translate-x-full'}` : sidebarCollapsed ? 'w-20' : 'w-72'} flex flex-col border-r border-slate-900 bg-[#0b1628] text-slate-100 shadow-2xl shadow-slate-950/20 transition-all duration-300`}>
        <div className="border-b border-white/10 px-4 py-4">
          <div className="flex items-center gap-3">
            <div className="size-10 rounded-lg bg-cyan-400 text-slate-950 flex items-center justify-center shrink-0 shadow-lg shadow-cyan-500/20">
              <Package className="size-5" />
            </div>
            {(!sidebarCollapsed || isMobile) && (
              <div className="min-w-0">
                <div className="truncate font-semibold tracking-wide text-white">SPD供应商平台</div>
                <div className="text-xs text-slate-400">医疗器械采购协同</div>
              </div>
            )}
          </div>
          {(!sidebarCollapsed || isMobile) && (
            <div className="mt-4 rounded-lg border border-white/10 bg-white/[0.04] p-3">
              <div className="flex items-center justify-between text-xs text-slate-300">
                <span>当前工作流</span>
                <span className="rounded bg-emerald-400/15 px-2 py-0.5 text-emerald-200">运行中</span>
              </div>
              <div className="mt-2 text-sm font-medium text-white">计划转订单并配送</div>
            </div>
          )}
        </div>
        <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
          {navGroups.map((group) => (
            <div key={group.title} className="space-y-1">
              {(!sidebarCollapsed || isMobile) && (
                <div className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-slate-500">{group.title}</div>
              )}
              {group.items.filter(item => visibleNavItem(item.id)).map((item) => item.id === 'orders' ? (
                <div key={item.id}>
                  <button type="button" aria-label={item.label} aria-expanded={expandedSidebar && purchaseExpanded}
                    aria-controls={procurementMenuId}
                    onClick={() => {
                      if (expandedSidebar) setPurchaseExpanded(open => !open);
                      else { setSidebarCollapsed(false); setPurchaseExpanded(true); }
                    }}
                    className={`group flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition-colors ${procurementActive ? 'bg-white/10 text-white' : 'text-slate-300 hover:bg-white/[0.07] hover:text-white'}`}>
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-white/[0.06] text-cyan-200">
                      <item.icon aria-hidden="true" className="size-4" />
                    </span>
                    {expandedSidebar && <>
                      <span className="flex-1 truncate text-sm font-medium">{item.label}</span>
                      <ChevronDown aria-hidden="true" className={`size-4 shrink-0 transition-transform ${purchaseExpanded ? '' : '-rotate-90'}`} />
                    </>}
                  </button>
                  <ul id={procurementMenuId} hidden={!expandedSidebar || !purchaseExpanded} className="mt-1 space-y-1 pl-6">
                    {procurementItems.filter(child => child.id !== 'acceptance' || canReadDrugs).map(child => {
                      const current = procurementActive && currentSection === child.id;
                      return <li key={child.id}>
                        <button type="button" aria-current={current ? 'page' : undefined}
                          onClick={() => { setPurchaseSection(child.id); navigate('orders'); }}
                          className={`w-full rounded-md px-3 py-2 text-left text-sm transition-colors ${current ? 'bg-white font-medium text-slate-950' : 'text-slate-300 hover:bg-white/[0.07] hover:text-white'}`}>
                          {child.label}
                        </button>
                      </li>;
                    })}
                  </ul>
                </div>
              ) : (
                <button key={item.id} type="button" aria-label={item.label} aria-current={activeNav === item.id ? 'page' : undefined}
                  onClick={() => navigate(item.id)}
                  className={`group relative flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition-all ${activeNav === item.id ? 'bg-white text-slate-950 shadow-lg shadow-slate-950/20' : 'text-slate-300 hover:bg-white/[0.07] hover:text-white'}`}>
                  <span className={`flex size-8 shrink-0 items-center justify-center rounded-lg ${activeNav === item.id ? 'bg-cyan-100 text-cyan-700' : 'bg-white/[0.06] text-slate-400 group-hover:text-cyan-200'}`}>
                    <item.icon className="size-4" />
                  </span>
                  {expandedSidebar && (
                    <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{item.label}</span></span>
                  )}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className="hidden border-t border-white/10 p-3 md:block">
          <button onClick={() => setSidebarCollapsed(!sidebarCollapsed)} className="w-full flex items-center justify-center px-3 py-2.5 rounded-lg text-slate-300 hover:bg-white/[0.07] hover:text-white transition-colors">
            <Menu className="size-5" />
          </button>
        </div>
      </div>
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="sticky top-0 z-20 flex min-h-20 flex-wrap items-start justify-between gap-3 border-b border-white/70 bg-white/90 px-4 py-3 shadow-sm shadow-slate-200/70 backdrop-blur md:h-20 md:flex-nowrap md:items-center md:px-6 md:py-0">
          <div className="flex min-w-0 items-start gap-3">
            <button type="button" aria-label="打开导航" className="rounded-lg p-2 transition-colors hover:bg-slate-100 md:hidden" onClick={() => setMobileNavOpen(true)}>
              <Menu className="size-5 text-slate-600" />
            </button>
            <div className="min-w-0">
              <div className="mb-1 flex items-center gap-2 text-xs text-slate-500">
                <span>SPD</span>
                <ChevronRight className="size-3" />
                <span>{activeNavItem!.label}</span>
              </div>
              {procurementActive ? (
                <h1 className="text-xl font-semibold leading-tight text-slate-950">
                  {procurementItems.find(item => item.id === currentSection)?.label}
                </h1>
              ) : <>
                <h1 className="text-xl font-semibold leading-tight text-slate-950">{activeNavItem!.label}</h1>
                <p className="hidden text-sm text-slate-500 md:block">{navDescriptions[activeNav]}</p>
              </>}
            </div>
          </div>
          <div className="ml-auto flex items-center gap-2 md:gap-4">
            {activeNav !== 'licenses' && pendingLicenseRollbacks > 0 && <Button
              type="button" variant="outline" size="sm" className="border-destructive/40 text-destructive"
              onClick={() => { setActiveNav('licenses'); setMobileNavOpen(false); }}>
              <AlertTriangle aria-hidden="true" />
              {pendingLicenseRollbacks} 项证照待回滚
            </Button>}
            <button type="button" onClick={() => setShowAiSearchDialog(true)} className="relative hidden items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-500 shadow-sm transition-colors hover:bg-slate-50 md:flex">
              <Search className="size-4" />
              <span>AI搜索</span>
            </button>
            <button className="relative rounded-lg border border-slate-200 bg-white p-2 shadow-sm transition-colors hover:bg-slate-50">
              <Bell className="size-5 text-slate-500" />
              <span className="absolute right-1.5 top-1.5 size-2 rounded-full bg-rose-500 ring-2 ring-white"></span>
            </button>
            <div className="flex items-center gap-3 rounded-lg border border-slate-200 bg-white px-2 py-1.5 shadow-sm">
              <div className="hidden text-right sm:block">
                <div className="text-sm font-semibold text-slate-900">{authUser.username}</div>
                <div className="text-xs text-slate-500">{authUser.role}</div>
              </div>
              <div className="size-9 rounded-lg bg-slate-900 text-white flex items-center justify-center text-sm font-semibold">
                {authUser.username.slice(0, 2).toUpperCase()}
              </div>
              <Button type="button" variant="outline" size="sm" className="border-slate-200" onClick={() => { logout(); onLogout(); }}>
                退出
              </Button>
            </div>
          </div>
        </header>
        <main className="flex-1 overflow-auto bg-[radial-gradient(circle_at_top_left,rgba(34,211,238,0.10),transparent_32%),linear-gradient(180deg,#f7fafc_0%,#eef3f8_100%)] p-4 md:p-6">
          {renderPage()}
        </main>
      </div>
      <AiSearchDialog open={showAiSearchDialog} onClose={() => setShowAiSearchDialog(false)} />
    </div>
  );
}
