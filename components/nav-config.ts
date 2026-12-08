import {
  LayoutDashboard,
  FileText,
  ShoppingCart,
  ArrowDownToLine,
  ArrowUpFromLine,
  Users,
  Package,
  Receipt,
  Settings,
  Upload,
  ClipboardList,
  PackageCheck,
  ClipboardCheck,
  Truck,
  FileMinus,
  FilePlus,
  Landmark,
  BadgeCheck,
  Banknote,
  BarChart2,
  MonitorSmartphone,
  History,
  UserCog,
  Printer,
  DatabaseBackup,
  Wallet,
  BookOpen,
  Boxes,
  Scale,
  Building2,
  NotebookPen,
  UserCheck,
  UserMinus,
  CalendarDays,
} from 'lucide-react'

export type NavIcon = React.ComponentType<{ className?: string }>

export type NavItem = {
  label: string
  href: string
  icon: NavIcon
  /** Hidden from staff accounts. */
  ownerOnly?: boolean
}

export type NavGroup = {
  /** Stable key for remembering collapsed state. */
  key: string
  /** Groups without a label are always open (Home). */
  label?: string
  items: NavItem[]
}

export const NAV_GROUPS: NavGroup[] = [
  {
    key: 'home',
    items: [
      { label: 'Home', href: '/dashboard', icon: LayoutDashboard },
      { label: 'Sell (POS)', href: '/pos', icon: MonitorSmartphone },
    ],
  },
  {
    key: 'sales',
    label: 'Sales',
    items: [
      { label: 'Invoices', href: '/invoices', icon: FileText },
      { label: 'Estimates', href: '/estimates', icon: ClipboardList },
      { label: 'Delivery challans', href: '/delivery-challans', icon: PackageCheck },
      { label: 'Sale orders', href: '/sale-orders', icon: ClipboardCheck },
      { label: 'Sales returns', href: '/credit-notes', icon: FileMinus },
      { label: 'Money in', href: '/payments', icon: ArrowDownToLine },
    ],
  },
  {
    key: 'purchases',
    label: 'Purchases',
    items: [
      { label: 'Bills', href: '/purchases', icon: ShoppingCart },
      { label: 'Purchase orders', href: '/purchase-orders', icon: Truck },
      { label: 'Purchase returns', href: '/debit-notes', icon: FilePlus },
      { label: 'Money out', href: '/payment-outs', icon: ArrowUpFromLine },
      { label: 'Expenses', href: '/expenses', icon: Receipt, ownerOnly: true },
    ],
  },
  {
    key: 'inventory',
    label: 'Inventory',
    items: [
      { label: 'Items', href: '/items', icon: Package },
      { label: 'Stock summary', href: '/reports/stock', icon: Boxes, ownerOnly: true },
    ],
  },
  {
    key: 'parties',
    label: 'Parties',
    items: [
      { label: 'Customers & suppliers', href: '/parties', icon: Users },
      { label: 'Customer dues', href: '/receivables', icon: UserCheck },
      { label: 'Supplier dues', href: '/payables', icon: UserMinus },
    ],
  },
  {
    key: 'money',
    label: 'Money',
    items: [
      { label: 'Accounts', href: '/accounts', icon: Wallet, ownerOnly: true },
      { label: 'Cheques', href: '/cheques', icon: BadgeCheck, ownerOnly: true },
      { label: 'Loans', href: '/loans', icon: Landmark, ownerOnly: true },
    ],
  },
  {
    key: 'accounting',
    label: 'Accounting',
    items: [
      { label: 'Other entries', href: '/vouchers', icon: NotebookPen, ownerOnly: true },
      { label: 'Fixed assets', href: '/assets', icon: Building2, ownerOnly: true },
      { label: 'Ledger', href: '/reports/ledger', icon: BookOpen, ownerOnly: true },
      { label: 'Trial balance', href: '/reports/trial-balance', icon: Scale, ownerOnly: true },
      { label: 'Day book', href: '/reports/daybook', icon: CalendarDays, ownerOnly: true },
      { label: 'Cash book', href: '/reports/cashbook', icon: Banknote, ownerOnly: true },
    ],
  },
  {
    key: 'reports',
    items: [{ label: 'Reports', href: '/reports', icon: BarChart2, ownerOnly: true }],
  },
  {
    key: 'settings',
    label: 'Settings',
    items: [
      { label: 'Settings', href: '/settings/business', icon: Settings, ownerOnly: true },
      { label: 'Invoice print', href: '/settings/invoice-print', icon: Printer, ownerOnly: true },
      { label: 'Team', href: '/settings/team', icon: UserCog, ownerOnly: true },
      { label: 'Import from Vyapar', href: '/settings/vyapar-import', icon: Upload, ownerOnly: true },
      { label: 'Backups', href: '/settings/backups', icon: DatabaseBackup, ownerOnly: true },
      { label: 'Activity', href: '/activity', icon: History, ownerOnly: true },
    ],
  },
]

/** Every report page (all owner-only). The /reports hub and the palette read this. */
export const REPORT_GROUPS: { label: string; items: { label: string; href: string; description: string }[] }[] = [
  {
    label: 'Business overview',
    items: [
      { label: 'Profit & loss', href: '/reports/pl', description: 'Income, cost of goods, expenses and net profit.' },
      { label: 'Balance sheet', href: '/reports/balance-sheet', description: 'What the business owns and owes on a date.' },
      { label: 'Cash flow', href: '/reports/cash-flow', description: 'Where money came from and went.' },
    ],
  },
  {
    label: 'Sales',
    items: [
      { label: 'Sales & profit', href: '/reports/margins', description: 'Profit by item or customer.' },
      { label: 'Dues by age', href: '/reports/ageing', description: 'Who owes you, by how long.' },
      { label: 'Customer dues', href: '/receivables', description: 'Outstanding balance per customer.' },
    ],
  },
  {
    label: 'Purchases',
    items: [
      { label: 'Supplier dues', href: '/payables', description: 'Outstanding balance per supplier.' },
    ],
  },
  {
    label: 'Inventory',
    items: [
      { label: 'Stock summary', href: '/reports/stock', description: 'Quantity and value of stock on hand.' },
    ],
  },
  {
    label: 'GST',
    items: [
      { label: 'GSTR-1', href: '/reports/gstr1', description: 'Outward supplies return, as Excel or CSV.' },
      { label: 'GSTR-3B', href: '/reports/gstr3b', description: 'Monthly summary return with input credit.' },
    ],
  },
  {
    label: 'Accounting',
    items: [
      { label: 'Ledger', href: '/reports/ledger', description: 'Every entry in one account.' },
      { label: 'Trial balance', href: '/reports/trial-balance', description: 'All account balances, debits against credits.' },
      { label: 'Day book', href: '/reports/daybook', description: 'Everything entered on a day.' },
      { label: 'Cash book', href: '/reports/cashbook', description: 'Cash and bank movements.' },
    ],
  },
]

/** The quick-create links, shared by the header "+ Create" menu and the phone "New" sheet. */
export const CREATE_ITEMS: { label: string; href: string; ownerOnly?: boolean }[] = [
  { label: 'New invoice', href: '/invoices/new' },
  { label: 'New purchase', href: '/purchases/new' },
  { label: 'Money in (customer paid)', href: '/payments/new' },
  { label: 'Money out (paid supplier)', href: '/payment-outs/new' },
  { label: 'New party', href: '/parties/new' },
  { label: 'New item', href: '/items/new' },
  { label: 'New estimate', href: '/estimates/new' },
  { label: 'New proforma invoice', href: '/estimates/new?kind=proforma' },
  { label: 'New delivery challan', href: '/delivery-challans/new' },
  { label: 'New expense', href: '/expenses/new', ownerOnly: true },
]
