/**
 * What other systems can hear about. Every create and change already writes an audit row in the same transaction as the
 * document, so webhooks and the change feed are read from there and can't miss one or report one that was rolled back.
 */
import type { AccountingCapability } from "@exceledge/accounting-domain";

type RecordType = { name: string; needs: AccountingCapability; path?: string };

/** Audit entity → the public record name, who may hear of it, and where to read it. */
export const RECORDS: Record<string, RecordType> = {
  Customer: { name: "customer", needs: "ar:view", path: "/api/v1/ar/customers/" },
  ArInvoice: { name: "invoice", needs: "ar:view", path: "/api/v1/ar/invoices/" },
  ArReceipt: { name: "payment", needs: "ar:view" },
  ArCreditNote: { name: "credit_note", needs: "ar:view" },
  ArDeposit: { name: "customer_deposit", needs: "ar:view" },
  ArRefund: { name: "customer_refund", needs: "ar:view" },
  Supplier: { name: "supplier", needs: "ap:view", path: "/api/v1/ap/suppliers/" },
  ApBill: { name: "bill", needs: "ap:view", path: "/api/v1/ap/bills/" },
  ApPayment: { name: "bill_payment", needs: "ap:view" },
  ApCreditNote: { name: "supplier_credit", needs: "ap:view" },
  ApDebitNote: { name: "supplier_debit_note", needs: "ap:view" },
  ApAdvance: { name: "supplier_advance", needs: "ap:view" },
  Expense: { name: "expense", needs: "expense:view", path: "/api/v1/expenses/" },
  Journal: { name: "journal", needs: "gl:view" },
};

export const DOCUMENT_EVENTS = {
  "customer.created": ["Customer", "CREATE"],
  "supplier.created": ["Supplier", "CREATE"],
  "invoice.created": ["ArInvoice", "POST"],
  "invoice.updated": ["ArInvoice", "UPDATE"],
  "invoice.voided": ["ArInvoice", "VOID"],
  "payment.received": ["ArReceipt", "POST"],
  "payment.reversed": ["ArReceipt", "REVERSE"],
  "credit_note.created": ["ArCreditNote", "POST"],
  "bill.created": ["ApBill", "POST"],
  "bill.voided": ["ApBill", "VOID"],
  "bill_payment.created": ["ApPayment", "POST"],
  "bill_payment.reversed": ["ApPayment", "REVERSE"],
  "expense.posted": ["Expense", "POST"],
  "expense.reversed": ["Expense", "REVERSE"],
} as const;
export type DocumentEvent = keyof typeof DOCUMENT_EVENTS;

const byAudit = new Map(Object.entries(DOCUMENT_EVENTS).map(([event, [entity, action]]) => [`${entity}:${action}`, event as DocumentEvent]));
export const eventFor = (entityType: string, action: string) => byAudit.get(`${entityType}:${action}`);

/** What a webhook says about a record: enough to go and read it, never its contents. */
export const recordRef = (entityType: string, id: string) => ({ record: RECORDS[entityType].name, id, url: RECORDS[entityType].path ? `${RECORDS[entityType].path}${id}` : null });
