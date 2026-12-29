import {
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowRight,
  Banknote,
  BookOpen,
  Boxes,
  Building,
  Calculator,
  Check,
  ChevronDown,
  ClipboardList,
  Clock,
  Coins,
  CreditCard,
  Database,
  FileCheck,
  FileSpreadsheet,
  FileText,
  GitFork,
  HelpCircle,
  Landmark,
  type LucideIcon,
  MapPin,
  Package,
  Receipt,
  RotateCcw,
  ShoppingCart,
  Store,
  Undo2,
  Upload,
  User,
  Users,
  X,
} from "lucide-react";
import type { AccountingCapability } from "@exceledge/accounting-domain-web";
import { Loadable } from "../components/ui";
import { useT } from "../lib/i18n";
import { Link, navigate } from "../lib/router";
import { useResource, useSession } from "../lib/session";
import { IMPORT_CATALOG_ITEMS } from "../lib/import-catalog";

const SW = 1.5;

function getImportIcon(iconName: string): LucideIcon {
  switch (iconName) {
    case "landmark":
      return Landmark;
    case "users":
      return Users;
    case "store":
      return Store;
    case "file-text":
      return FileText;
    case "package":
      return Package;
    case "file-check":
      return FileCheck;
    case "file-percent":
      return FileSpreadsheet;
    case "receipt":
      return Receipt;
    case "clipboard-list":
      return ClipboardList;
    case "database-arrow-right":
      return Database;
    case "banknote":
      return Banknote;
    case "user":
      return User;
    case "git-fork":
      return GitFork;
    case "credit-card":
      return CreditCard;
    case "credit-card-arrow-left":
      return CreditCard;
    case "database-arrow-down":
      return Database;
    case "calculator":
      return Calculator;
    case "book-open":
      return BookOpen;
    case "map-pin":
      return MapPin;
    case "file-plus":
      return FileCheck;
    case "shopping-cart":
      return ShoppingCart;
    case "hand-coins":
      return Coins;
    case "receipt-refund":
      return RotateCcw;
    case "clock":
      return Clock;
    case "arrow-left-right":
      return ArrowLeftRight;
    case "undo-2":
      return Undo2;
    case "boxes":
      return Boxes;
    default:
      return FileText;
  }
}

/** Imports with a page of their own; the server lists the others this person may use. */
const IMPORTERS: Record<string, { to: string; needs: AccountingCapability }> = {
  "bank-data": { to: "/banking", needs: "bank:view" },
  customers: { to: "/customers/import", needs: "ar:manage" },
  suppliers: { to: "/suppliers/import", needs: "ap:manage" },
  "chart-of-accounts": { to: "/import-data/chart-of-accounts", needs: "coa:import" },
  "products-services": { to: "/products-services/import", needs: "inventory:manage" },
  "journal-entries": { to: "/journal-import", needs: "journal:create" },
  invoices: { to: "/import-data/open-invoices", needs: "setup:prepare" },
  bills: { to: "/import-data/open-bills", needs: "setup:prepare" },
};

export function ImportData() {
  const t = useT();
  const { can } = useSession();
  const allowed = useResource<Array<{ id: string }>>("/api/v1/imports");
  const address = (id: string) => {
    if (IMPORTERS[id]) return can(IMPORTERS[id].needs) ? IMPORTERS[id].to : null;
    return allowed.data?.some((x) => x.id === id) ? `/import-data/${id}` : null;
  };
  return (
    <div className="ee-tools-page">
      <header className="ee-import-header">
        <div>
          <h1 className="ee-import-title">{t("Import data")}</h1>
          <p className="ee-import-subtitle">{t("Bring your data in from Excel or CSV files. Every file is checked before anything is saved.")}</p>
        </div>
        <Link to="/import-data/quickbooks" className="btn btn-primary">{t("Move from QuickBooks")}</Link>
      </header>
      <Loadable resource={allowed}>
        {() => (
          <div className="ee-import-grid">
            {IMPORT_CATALOG_ITEMS.map((item) => {
              const to = address(item.id);
              const Icon = getImportIcon(item.iconName);
              return to ? (
                <button key={item.id} type="button" className="ee-import-tile" onClick={() => navigate(to)}>
                  <span className="ee-import-icon-circle"><Icon size={28} strokeWidth={SW} aria-hidden="true" /></span>
                  <span className="ee-import-tile-title">{t(item.title)}</span>
                </button>
              ) : null;
            })}
          </div>
        )}
      </Loadable>
    </div>
  );
}
