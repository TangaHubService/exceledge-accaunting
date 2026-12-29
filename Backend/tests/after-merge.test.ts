import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import request from "supertest";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import { prisma } from "../src/lib/prisma";
import { runReportSchedules } from "../src/modules/books/report-schedules.service";
import { runBackup } from "../src/modules/platform/backup.service";
import { clearAccessCache } from "../src/modules/users/access.service";
import { activateCompany, authHeaders, resetCompany } from "./helpers";

const app = createApp();
const orgId = 96973;
const today = new Date().toISOString().slice(0, 10);
let h: Record<string, string>;
let companyId: string;

beforeAll(async () => {
  await resetCompany(orgId);
  h = await activateCompany(app, orgId, { name: "After Merge", tin: "555444973" });
  companyId = (await prisma.company.findUniqueOrThrow({ where: { externalErpOrganizationId: String(orgId) } })).id;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Backup with newer PostgreSQL tools than the server", () => {
  const PATH = process.env.PATH!;
  /** Stands in for a newer pg_restore: it sets a parameter the server doesn't know, which stops it when told to exit on errors. */
  const newerTools = (error: string) => {
    const real = execFileSync("which", ["pg_restore"]).toString().trim();
    const dir = mkdtempSync(path.join(tmpdir(), "pg-"));
    writeFileSync(path.join(dir, "pg_restore"), `#!/bin/sh\necho 'pg_restore: error: could not execute query: ${error}' >&2\ncase "$*" in *--exit-on-error*) exit 1;; esac\n"${real}" "$@" || exit 1\necho 'pg_restore: warning: errors ignored on restore: 1' >&2\nexit 1\n`);
    chmodSync(path.join(dir, "pg_restore"), 0o755);
    process.env.PATH = `${dir}:${PATH}`;
  };
  const dir = () => mkdtempSync(path.join(tmpdir(), "bk-"));
  afterEach(() => void (process.env.PATH = PATH));

  it("still proves the backup", async () => {
    newerTools('ERROR:  unrecognized configuration parameter "transaction_timeout"');
    expect((await runBackup(dir())).verified).toBe(true);
  });

  it("still fails on any other restore error", async () => {
    newerTools('ERROR:  relation "journals" does not exist');
    await expect(runBackup(dir())).rejects.toThrow(/journals/);
  });
});

describe("Scheduled reports of someone who loses access", () => {
  const erpUser = (id: number, role = "ACCOUNTANT") => ({ id, email: `u${id}@example.com`, role, isActive: true });
  const erp = (...users: object[]) => vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ users }), { status: 200 })));
  async function schedule(userId: number, report = "profit-and-loss") {
    const res = await request(app).post("/api/v1/report-schedules").set(authHeaders(orgId, "ACCOUNTANT", userId))
      .send({ report, period: "YESTERDAY", format: "pdf", recipients: "owner@example.com", interval: "DAILY", startDate: today });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body.data.id as string;
  }
  const active = async (id: string) => (await prisma.reportSchedule.findUniqueOrThrow({ where: { id } })).isActive;

  it("stops when the person is removed, with what was waiting, and says so", async () => {
    const [gone, stays] = [await schedule(501), await schedule(502)];
    await runReportSchedules(companyId);
    erp();
    expect((await request(app).delete("/api/v1/users/501").set(h)).status).toBe(200);
    expect([await active(gone), await active(stays)]).toEqual([false, true]);
    expect((await prisma.outboundEmail.findMany({ where: { entityId: gone } })).map((e) => e.status)).toEqual(["CANCELLED"]);
    expect(await prisma.notification.count({ where: { companyId, entityType: "ReportSchedule", entityId: gone } })).toBe(1);
  });

  it("stops when the person is switched off", async () => {
    const id = await schedule(503);
    erp();
    expect((await request(app).patch("/api/v1/users/503").set(h).send({ isActive: false })).status).toBe(200);
    expect(await active(id)).toBe(false);
  });

  it("stops only the reports a new role can't open", async () => {
    const [books, ageing] = [await schedule(504), await schedule(504, "receivables-ageing")];
    const role = (await request(app).post("/api/v1/users/roles").set(h).send({ name: "Debt clerk", capabilities: ["ar:view", "report:view"], erpRole: "ACCOUNTANT" })).body.data.id;
    erp(erpUser(504));
    expect((await request(app).patch("/api/v1/users/504").set(h).send({ customRoleId: role })).status).toBe(200);
    expect([await active(books), await active(ageing)]).toEqual([true, true]);
    const edit = await request(app).put(`/api/v1/users/roles/${role}`).set(h).send({ name: "Debt clerk", capabilities: ["ar:view"], erpRole: "ACCOUNTANT" });
    expect(edit.status).toBe(200);
    expect([await active(books), await active(ageing)]).toEqual([false, true]);
  });

  it("goes on when someone else has taken it over", async () => {
    clearAccessCache();
    const id = await schedule(505);
    const body = { report: "profit-and-loss", period: "YESTERDAY", format: "pdf", recipients: "owner@example.com", interval: "DAILY", startDate: today };
    expect((await request(app).put(`/api/v1/report-schedules/${id}`).set(h).send(body)).status).toBe(200);
    erp();
    await request(app).delete("/api/v1/users/505").set(h);
    expect(await active(id)).toBe(true);
  });
});

describe("The first hours of a day in Rwanda", () => {
  it("accepts today's date after midnight, when it is still yesterday in UTC", async () => {
    await prisma.accountingPeriod.updateMany({ where: { financialYear: { companyId }, startDate: new Date("2026-08-01T00:00:00Z") }, data: { status: "FUTURE" } });
    const customer = (name: string, day: string) => request(app).post("/api/v1/ar/customers").set(h).send({ name, customerType: "CREDIT", creditLimit: 1e9, openingBalance: 100, openingBalanceDate: day });
    // 1 August, 00:30 in Kigali.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-07-31T22:30:00Z") });
    const early = authHeaders(orgId);
    const send = (day: string, name: string) => customer(name, day).set(early);
    const ok = await send("2026-08-01", "Night Shop");
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    const tomorrow = await send("2026-08-02", "Tomorrow Shop");
    expect(tomorrow.status).toBe(400);
  });
});
