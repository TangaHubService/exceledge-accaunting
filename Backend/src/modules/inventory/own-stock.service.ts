/**
 * Stock kept in this app (stockOwner ACCOUNTING), for companies that don't use the ERP for stock. Invoices take goods
 * out and post their cost; voids, corrections and credit notes bring them back at the cost they left at; bills and
 * goods received bring them in. Every function runs inside the caller's transaction, so the document, the stock and
 * the journals are saved together or not at all. For ERP-linked companies they do nothing.
 */
import { buildInventoryMovementLines, type JournalLineDraft, roundMoney } from "@exceledge/accounting-domain";
import type { InventoryMovement, Prisma } from "@prisma/client";
import { money } from "../../lib/documents";
import { prisma } from "../../lib/prisma";
import { createAndPostJournal } from "../journals/journal.service";
import { notify } from "../notifications/notification.service";
import { defaultLocationFor, inventoryConfig, movementLines, recordMovement } from "./inventory.service";

type Actor = { erpUserId?: number; erpRole?: string };
export type StockLine = { line: number; itemId: string | null | undefined; quantity: number; costCentre?: string | null; project?: string | null };
export type StockDoc = { type: string; id: string; number: string; date: Date; description: string; branchId?: string | null };

const cents = (n: number) => Math.round(n * 100) / 100;
const client = () => prisma as unknown as Prisma.TransactionClient;
const same = (a: number, b: number) => Math.abs(a - b) < 0.00005;

/** The stock items among these lines, or nothing when the ERP keeps this company's stock. */
async function stockLines<T extends { itemId?: string | null }>(companyId: string, lines: T[]) {
  const ids = [...new Set(lines.map((l) => l.itemId).filter(Boolean) as string[])];
  if (!ids.length) return [];
  if (!(await inventoryConfig(companyId)).ownsStock) return [];
  const items = await prisma.inventoryItem.findMany({ where: { companyId, id: { in: ids } }, select: { id: true, name: true, type: true, purchaseCost: true } });
  const bundle = items.find((i) => i.type === "BUNDLE");
  if (bundle) throw new Error(`${bundle.name} is a bundle; list its items on the lines instead`);
  return lines.flatMap((line) => {
    const item = items.find((i) => i.id === line.itemId);
    return item?.type === "INVENTORY" ? [{ ...line, itemId: item.id, item }] : [];
  });
}

/** Posts the value of these movements in one journal, keeping class, project and location, and links them to it. */
async function postMovements(companyId: string, doc: StockDoc, movements: InventoryMovement[], actor: Actor) {
  const { accounts } = await inventoryConfig(companyId);
  const byKey = new Map<string, JournalLineDraft & { net: number }>();
  for (const m of movements) {
    const tags = { ...(m.costCentre ? { costCentre: m.costCentre } : {}), ...(m.project ? { project: m.project } : {}) };
    for (const line of movementLines(accounts, m)) {
      const key = JSON.stringify([line.accountId, m.costCentre, m.project]);
      const row = byKey.get(key) ?? { ...line, ...tags, net: 0 };
      row.net = roundMoney(row.net + line.debit - line.credit);
      byKey.set(key, row);
    }
  }
  const lines = [...byKey.values()].filter((l) => l.net !== 0).map(({ net, ...l }) => ({ ...l, debit: net > 0 ? net : 0, credit: net < 0 ? -net : 0 }));
  if (!lines.length) return null;
  const journal = await createAndPostJournal(
    companyId,
    {
      journalDate: doc.date,
      journalType: "AUTOMATIC",
      description: doc.description,
      referenceNumber: doc.number,
      sourceModule: "INVENTORY",
      sourceDocumentType: `${doc.type}Cost`,
      sourceDocumentId: doc.id,
      sourceDocumentNumber: doc.number,
      branchId: doc.branchId ?? undefined,
      status: "APPROVED",
      lines,
    },
    actor,
  );
  await prisma.inventoryMovement.updateMany({ where: { id: { in: movements.map((m) => m.id) } }, data: { journalId: journal.id } });
  return journal;
}

/** Each document can move stock more than once (corrected, voided), so keys carry a count. */
async function nextKey(companyId: string, doc: Pick<StockDoc, "type" | "id">) {
  const used = await prisma.inventoryMovement.count({ where: { companyId, sourceDocumentType: doc.type, sourceDocumentId: doc.id } });
  return (index: number) => `${doc.type}:${doc.id}:${used + index}`;
}

/** Items are always locked in the same order, so two documents with the same items can't block each other. */
const inOrder = <T extends { itemId: string }>(lines: T[]) => [...lines].sort((a, b) => a.itemId.localeCompare(b.itemId));

/** Takes the goods on a sale out of stock and posts their cost. */
export async function recordSale(companyId: string, doc: StockDoc, lines: StockLine[], actor: Actor) {
  const stock = inOrder(await stockLines(companyId, lines));
  if (!stock.length) return;
  const { method, negativeStock } = await inventoryConfig(companyId);
  const key = await nextKey(companyId, doc);
  const movements: InventoryMovement[] = [];
  for (const [index, l] of stock.entries()) {
    const locationId = await defaultLocationFor(companyId, l.itemId);
    const movement = await recordMovement(client(), {
      companyId, sourceKey: key(index), itemId: l.itemId, locationId, kind: "SALE", movementDate: doc.date, quantity: l.quantity, method, reference: doc.number, referenceType: doc.type,
      own: { documentType: doc.type, documentId: doc.id, line: l.line, costCentre: l.costCentre, project: l.project },
    });
    const before = Number(movement.quantityAfter) + l.quantity;
    if (Number(movement.quantityAfter) < -0.0001 && negativeStock === "PREVENT") throw new Error(before > 0 ? `Only ${before} of ${l.item.name} in stock; this needs ${l.quantity}` : `${l.item.name} is out of stock`);
    if (Number(movement.quantityAfter) < -0.0001 && negativeStock === "WARN") {
      await notify({ companyId, title: "Stock below zero", body: `${l.item.name} is now ${Number(movement.quantityAfter)} after ${doc.number}. Its cost of sales is an estimate until the goods are received.`, severity: "WARNING", entityType: "InventoryItem", entityId: l.itemId });
    }
    movements.push(movement);
  }
  await postMovements(companyId, { ...doc, description: `Cost of goods sold on ${doc.number}` }, movements, actor);
}

type Live = InventoryMovement & { left: number; leftValue: number; untouched: boolean };

/** What a document's movements still stand for, after returns and voids already taken from them. */
async function standing(companyId: string, where: Prisma.InventoryMovementWhereInput): Promise<Live[]> {
  const rows = await prisma.inventoryMovement.findMany({
    where: { AND: [where, { companyId, undoesId: null, OR: [{ quantityIn: { gt: 0 } }, { quantityOut: { gt: 0 } }] }] },
    include: { undoneBy: true },
    orderBy: [{ movementDate: "desc" }, { createdAt: "desc" }],
  });
  return rows.flatMap(({ undoneBy, ...m }) => {
    const back = undoneBy.reduce((sum, u) => sum + Number(u.quantityIn) + Number(u.quantityOut), 0);
    const left = Number(m.quantityIn) + Number(m.quantityOut) - back;
    const leftValue = roundMoney(Math.abs(money(m.value)) - undoneBy.reduce((sum, u) => sum + Math.abs(money(u.value)), 0));
    return left > 0.00005 ? [{ ...m, left, leftValue, untouched: undoneBy.length === 0 }] : [];
  });
}

/** Brings sold goods back at the cost they left at. */
async function takeBack(companyId: string, sale: Live, quantity: number, doc: StockDoc, sourceKey: string, own: { line?: number; costCentre?: string | null; project?: string | null }) {
  const { method } = await inventoryConfig(companyId);
  const whole = same(quantity, sale.left);
  return recordMovement(client(), {
    companyId, sourceKey, itemId: sale.itemId, locationId: sale.locationId, kind: "CUSTOMER_RETURN", movementDate: doc.date, quantity, method, reference: doc.number, referenceType: doc.type,
    own: {
      documentType: doc.type, documentId: doc.id, undoesId: sale.id, ...own,
      value: whole ? sale.leftValue : cents((sale.leftValue * quantity) / sale.left),
      layerDate: sale.movementDate,
      ...(whole && sale.untouched ? { restoreDrawsOf: sale.id } : {}),
    },
  });
}

/** Undoes a sale's stock and cost, as if the goods had never left. */
export async function undoSale(companyId: string, document: { type: string; id: string }, doc: StockDoc, actor: Actor) {
  const movements: InventoryMovement[] = [];
  const key = await nextKey(companyId, doc);
  const sales = inOrder(await standing(companyId, { sourceDocumentType: document.type, sourceDocumentId: document.id, kind: "SALE" }));
  for (const [index, sale] of sales.entries()) movements.push(await takeBack(companyId, sale, sale.left, doc, key(index), { line: sale.sourceLine ?? undefined, costCentre: sale.costCentre, project: sale.project }));
  if (movements.length) await postMovements(companyId, doc, movements, actor);
}

/** True when a correction leaves items, quantities, class, project, date and location as they were, so stock stays put. */
export async function saleStockUnchanged(companyId: string, document: { type: string; id: string }, lines: StockLine[], sameHeader: boolean) {
  const now = await stockLines(companyId, lines);
  const before = await standing(companyId, { sourceDocumentType: document.type, sourceDocumentId: document.id, kind: "SALE" });
  const text = (rows: Array<{ itemId: string; quantity: number; costCentre?: string | null; project?: string | null }>) => rows.map((r) => JSON.stringify([r.itemId, r.quantity, r.costCentre || null, r.project || null])).sort().join();
  return sameHeader && text(now) === text(before.map((m) => ({ ...m, quantity: m.left })));
}

/**
 * Goods returned on a credit note go back in stock at the cost they were sold at: from the credited invoice, or
 * otherwise from the customer's latest sales of the item. With no sale found, the current cost is used.
 */
export async function recordCustomerReturn(companyId: string, doc: StockDoc, input: { customerId: string; invoice?: { id: string; invoiceNumber: string } | null; lines: StockLine[] }, actor: Actor) {
  const stock = inOrder(await stockLines(companyId, input.lines));
  if (!stock.length) return;
  const { method } = await inventoryConfig(companyId);
  const invoiceIds = input.invoice ? [input.invoice.id] : (await prisma.arInvoice.findMany({ where: { companyId, customerId: input.customerId, status: "POSTED" }, select: { id: true } })).map((i) => i.id);
  const key = await nextKey(companyId, doc);
  const movements: InventoryMovement[] = [];
  for (const l of stock) {
    let left = l.quantity;
    const tags = { line: l.line, costCentre: l.costCentre, project: l.project };
    for (const sale of await standing(companyId, { sourceDocumentType: "ArInvoice", sourceDocumentId: { in: invoiceIds }, itemId: l.itemId, kind: "SALE" })) {
      if (left <= 0.00005) break;
      const quantity = Math.min(left, sale.left);
      movements.push(await takeBack(companyId, sale, quantity, doc, key(movements.length), tags));
      left -= quantity;
    }
    if (left <= 0.00005) continue;
    if (input.invoice) throw new Error(`Invoice ${input.invoice.invoiceNumber} has only ${Math.round((l.quantity - left) * 10_000) / 10_000} of ${l.item.name} left to return`);
    const locationId = await defaultLocationFor(companyId, l.itemId);
    const last = await prisma.inventoryMovement.findFirst({ where: { companyId, itemId: l.itemId, unitCost: { gt: 0 } }, orderBy: { createdAt: "desc" } });
    const held = await prisma.inventoryBalance.findUnique({ where: { itemId_locationId: { itemId: l.itemId, locationId } } });
    const average = held && Number(held.quantity) > 0 ? Number(held.value) / Number(held.quantity) : 0;
    const cost = average || Number(last?.unitCost ?? 0) || Number(l.item.purchaseCost ?? 0);
    if (!cost) throw new Error(`${l.item.name} has no cost yet; add its cost under Products and services first`);
    movements.push(await recordMovement(client(), {
      companyId, sourceKey: key(movements.length), itemId: l.itemId, locationId, kind: "CUSTOMER_RETURN", movementDate: doc.date, quantity: left, method, reference: doc.number, referenceType: doc.type,
      own: { documentType: doc.type, documentId: doc.id, ...tags, value: cents(cost * left) },
    }));
  }
  await postMovements(companyId, { ...doc, description: `Goods returned on ${doc.number}` }, movements, actor);
}

/** Which bill lines go into stock, so their cost is charged to the stock account instead of an expense. */
export async function stockLineNumbers(companyId: string, lines: Array<{ lineNumber: number; itemId?: string | null }>) {
  return new Set((await stockLines(companyId, lines)).map((l) => l.lineNumber));
}

/** Brings the goods on a bill into stock at what they cost, in the company's currency. The bill's own journal carries the value. */
export async function recordBillStock(
  companyId: string,
  doc: StockDoc,
  input: { journalId: string; rate: number; lines: Array<{ lineNumber: number; itemId: string | null; quantity: number; net: number; costCentre: string | null; project: string | null }> },
  actor: Actor,
) {
  const stock = (await stockLines(companyId, input.lines)).filter((l) => l.quantity > 0);
  if (!stock.length) return;
  const { method, accounts } = await inventoryConfig(companyId);
  // What the journal put in the stock account is shared over the lines, so the two always agree to the cent.
  const posted = await prisma.journalLine.aggregate({ where: { journalId: input.journalId, accountId: accounts.inventoryAssetId! }, _sum: { debit: true, credit: true } });
  let rest = roundMoney(money(posted._sum.debit) - money(posted._sum.credit));
  const valued = stock.map((l, i) => {
    const value = i === stock.length - 1 ? rest : roundMoney(l.net * input.rate);
    rest = roundMoney(rest - value);
    return { ...l, value };
  });
  const key = await nextKey(companyId, doc);
  const corrections: InventoryMovement[] = [];
  for (const [index, l] of inOrder(valued).entries()) {
    const movement = await recordMovement(client(), {
      companyId, sourceKey: key(index), itemId: l.itemId, locationId: await defaultLocationFor(companyId, l.itemId), kind: "PURCHASE", movementDate: doc.date, quantity: l.quantity, method, reference: doc.number, referenceType: doc.type,
      own: { documentType: doc.type, documentId: doc.id, line: l.lineNumber, costCentre: l.costCentre, project: l.project, value: l.value },
    });
    await prisma.inventoryMovement.update({ where: { id: movement.id }, data: { journalId: input.journalId } });
    const correction = await settleShortage(movement, doc);
    if (correction) corrections.push(correction);
    if (l.value > 0) await prisma.inventoryItem.updateMany({ where: { id: l.itemId, purchaseCost: null }, data: { purchaseCost: l.value / l.quantity } });
  }
  if (corrections.length) await postMovements(companyId, { ...doc, description: `Cost of goods sold before ${doc.number} arrived` }, corrections, actor);
}

/**
 * Takes goods brought in by a document out again at the value they came in at, when that document is voided. Refused
 * once some of them have been sold, because their cost is already in those sales.
 */
export async function undoPurchase(companyId: string, document: { type: string; id: string; number: string }, doc: StockDoc, journalId: string | null, actor: Actor) {
  const received = inOrder(await standing(companyId, { sourceDocumentType: document.type, sourceDocumentId: document.id, kind: "PURCHASE" }));
  if (!received.length) return;
  const { method } = await inventoryConfig(companyId);
  const key = await nextKey(companyId, doc);
  const corrections: InventoryMovement[] = [];
  const out: InventoryMovement[] = [];
  for (const [index, m] of received.entries()) {
    const { name } = await prisma.inventoryItem.findUniqueOrThrow({ where: { id: m.itemId }, select: { name: true } });
    const used = () => new Error(`Some of the ${name} from ${document.number} was already sold or used, so it can't be voided. Enter a supplier credit for what you send back`);
    const layer = await prisma.inventoryCostLayer.findFirst({ where: { movementId: m.id } });
    if (method === "FIFO" && layer && Number(layer.remaining) < m.left - 0.00005) throw used();
    const movement = await recordMovement(client(), {
      companyId, sourceKey: key(index), itemId: m.itemId, locationId: m.locationId, kind: "SUPPLIER_RETURN", movementDate: doc.date, quantity: m.left, method, reference: doc.number, referenceType: doc.type,
      own: { documentType: doc.type, documentId: doc.id, line: m.sourceLine ?? undefined, undoesId: m.id, value: m.leftValue, preferLayersOf: [m.id], costCentre: m.costCentre, project: m.project },
    });
    const [quantity, value] = [Number(movement.quantityAfter), money(movement.valueAfter)];
    if (quantity < -0.00005 || (quantity > 0.00005 && value < 0)) throw used();
    out.push(movement);
    // With average cost, goods sold in between carried part of this cost; once nothing is left, neither may any value be.
    if (same(quantity, 0) && value !== 0) corrections.push(await correctCost(movement, value, doc, "Cost settled when a purchase was voided"));
  }
  if (journalId) await prisma.inventoryMovement.updateMany({ where: { id: { in: out.map((m) => m.id) } }, data: { journalId } });
  if (corrections.length) await postMovements(companyId, { ...doc, description: `Cost of goods sold after voiding ${document.number}` }, corrections, actor);
  return out;
}

/** Sends goods back to a supplier: out at cost, against purchase returns, where the supplier credit puts its amount. */
export async function recordSupplierCreditStock(companyId: string, doc: StockDoc, input: { billId?: string | null; lines: StockLine[] }, actor: Actor) {
  const stock = inOrder(await stockLines(companyId, input.lines));
  if (!stock.length) return;
  const { method } = await inventoryConfig(companyId);
  const fromBill = input.billId ? (await prisma.inventoryMovement.findMany({ where: { companyId, sourceDocumentType: "ApBill", sourceDocumentId: input.billId }, select: { id: true } })).map((m) => m.id) : [];
  const key = await nextKey(companyId, doc);
  const movements: InventoryMovement[] = [];
  for (const [index, l] of stock.entries()) {
    const movement = await recordMovement(client(), {
      companyId, sourceKey: key(index), itemId: l.itemId, locationId: await defaultLocationFor(companyId, l.itemId), kind: "SUPPLIER_RETURN", movementDate: doc.date, quantity: l.quantity, method, reference: doc.number, referenceType: doc.type,
      own: { documentType: doc.type, documentId: doc.id, line: l.line, costCentre: l.costCentre, project: l.project, preferLayersOf: fromBill },
    });
    const before = Number(movement.quantityAfter) + l.quantity;
    if (Number(movement.quantityAfter) < -0.0001) throw new Error(`Only ${Math.max(before, 0)} of ${l.item.name} in stock to send back`);
    movements.push(movement);
  }
  await postMovements(companyId, { ...doc, description: `Goods sent back on ${doc.number}` }, movements, actor);
}

/** The account a supplier credit's stock lines use: the same one the goods leave to, so only a price difference stays there. */
export async function supplierReturnAccount(companyId: string) {
  const { accounts } = await inventoryConfig(companyId);
  return buildInventoryMovementLines(accounts, { kind: "SUPPLIER_RETURN", value: 1 }).find((l) => l.debit > 0)!.accountId;
}

/** Moves value between stock and cost of sales without moving goods. A positive amount leaves stock. */
async function correctCost(movement: InventoryMovement, amount: number, doc: { type: string; id: string }, note: string) {
  const after = roundMoney(money(movement.valueAfter) - amount);
  const correction = await prisma.inventoryMovement.create({
    data: {
      companyId: movement.companyId, sourceKey: `${movement.sourceKey}:cost`, itemId: movement.itemId, locationId: movement.locationId, kind: amount > 0 ? "SALE" : "CUSTOMER_RETURN", movementDate: movement.movementDate,
      value: -amount, quantityAfter: movement.quantityAfter, valueAfter: after, costSource: "CORRECTION", reference: movement.reference, referenceType: movement.referenceType,
      sourceDocumentType: doc.type, sourceDocumentId: doc.id, note,
    },
  });
  await prisma.inventoryBalance.update({ where: { itemId_locationId: { itemId: movement.itemId, locationId: movement.locationId } }, data: { value: after } });
  return correction;
}

/**
 * Goods sold before they were bought (when selling below zero is allowed) left at an estimated cost. When the goods
 * arrive, cost of sales is put right to what they really cost, and the arrival's cost layer keeps only what is left.
 */
export async function settleShortage(movement: InventoryMovement, doc: { type: string; id: string }) {
  const arrived = Number(movement.quantityIn);
  const before = Number(movement.quantityAfter) - arrived;
  if (!(arrived > 0) || before >= -0.00005) return null;
  const covered = Math.min(-before, arrived);
  const estimate = -(money(movement.valueAfter) - money(movement.value)) * (covered / -before);
  const layer = await prisma.inventoryCostLayer.findFirst({ where: { movementId: movement.id } });
  if (layer) await prisma.inventoryCostLayer.update({ where: { id: layer.id }, data: { remaining: Math.max(0, arrived - covered) } });
  const difference = roundMoney((money(movement.value) / arrived) * covered - estimate);
  return difference === 0 ? null : correctCost(movement, difference, doc, "Cost of goods sold before they arrived");
}
