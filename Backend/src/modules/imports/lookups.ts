import { prisma } from "../../lib/prisma";

type Named = { id: string; names: Array<string | null | undefined> };
const key = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

/** Finds one record by any of its names. Two matches are an error: guessing would put money on the wrong one. */
function finder<R extends Named>(what: string, rows: R[]) {
  const index = new Map<string, Map<string, R>>();
  for (const r of rows) for (const n of r.names) if (n) (index.get(key(n)) ?? index.set(key(n), new Map()).get(key(n))!).set(r.id, r);
  return (name: string) => {
    const hit = index.get(key(name));
    if (!hit) throw new Error(`${name} isn't in the list of ${what}`);
    if (hit.size > 1) throw new Error(`More than one match for ${name} in the list of ${what}; use its code`);
    return [...hit.values()][0];
  };
}

/** Names as a file writes them, matched to this company's records. Each list is read once, when first needed. */
export function lookups(companyId: string) {
  const cache = new Map<string, Promise<unknown>>();
  const once = <T>(name: string, load: () => Promise<T>) => (cache.get(name) ?? cache.set(name, load()).get(name)!) as Promise<T>;
  const using = <R extends Named>(what: string, load: () => Promise<R[]>) => async (name: string) => (await once(what, async () => finder(what, await load())))(name);
  return {
    customer: using("customers", async () => (await prisma.customer.findMany({ where: { companyId }, select: { id: true, code: true, name: true } })).map((c) => ({ id: c.id, names: [c.code, c.name] }))),
    supplier: using("suppliers", async () => (await prisma.supplier.findMany({ where: { companyId }, select: { id: true, code: true, name: true } })).map((c) => ({ id: c.id, names: [c.code, c.name] }))),
    employee: using("employees", async () => (await prisma.employee.findMany({ where: { companyId }, select: { id: true, employeeNumber: true, firstName: true, lastName: true, email: true } })).map((e) => ({ id: e.id, names: [e.employeeNumber, `${e.firstName} ${e.lastName}`, `${e.lastName}, ${e.firstName}`, e.email] }))),
    account: using("accounts", async () => {
      const rows = await prisma.account.findMany({ where: { companyId, isActive: true }, select: { id: true, code: true, name: true, parentId: true } });
      const by = new Map(rows.map((a) => [a.id, a]));
      // QuickBooks writes a sub-account as "Parent:Child".
      const path = (a: (typeof rows)[number]) => {
        const parts = [a.name];
        for (let p = a.parentId ? by.get(a.parentId) : undefined, i = 0; p && i < 20; p = p.parentId ? by.get(p.parentId) : undefined, i++) parts.unshift(p.name);
        return parts.join(":");
      };
      return rows.map((a) => ({ id: a.id, names: [a.code, a.name, path(a), `${a.code} ${a.name}`, `${a.code} · ${a.name}`] }));
    }),
    bank: using("bank and cash accounts", async () => (await prisma.financialAccount.findMany({ where: { companyId, isActive: true }, select: { id: true, name: true, accountNumber: true } })).map((b) => ({ id: b.id, names: [b.name, b.accountNumber] }))),
    item: using("products and services", async () => (await prisma.inventoryItem.findMany({ where: { companyId }, select: { id: true, name: true, sku: true } })).map((i) => ({ id: i.id, names: [i.name, i.sku] }))),
    tax: using("tax codes", async () => (await prisma.taxCode.findMany({ where: { companyId, isActive: true }, select: { id: true, code: true, name: true } })).map((t) => ({ id: t.id, code: t.code, names: [t.code, t.name] }))),
    class: using("classes", async () => (await prisma.dimension.findMany({ where: { companyId, kind: "COST_CENTRE", isActive: true } })).map((d) => ({ id: d.id, code: d.code, names: [d.code, d.name] }))),
    project: using("projects", async () => (await prisma.project.findMany({ where: { companyId }, select: { id: true, code: true, name: true } })).map((d) => ({ id: d.id, code: d.code, names: [d.code, d.name] }))),
    location: using("locations", async () => (await prisma.companyBranch.findMany({ where: { companyId, isActive: true }, select: { id: true, code: true, name: true } })).map((d) => ({ id: d.id, names: [d.code, d.name] }))),
  };
}
export type Lookups = ReturnType<typeof lookups>;
