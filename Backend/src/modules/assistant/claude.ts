/**
 * The one place that talks to the Claude API. It calls the documented HTTP API directly: the official package is 23 MB
 * and adding it is a decision for the owner. Nothing is sent unless the company turned the feature on.
 */
import { z } from "zod";
import { env } from "../../config/env";
import { HttpError } from "../../lib/http";
import { inTransaction, lockForTransaction, prisma } from "../../lib/prisma";

const TIMEOUT_MS = 180_000;
const BUSY = new Set([408, 429, 500, 502, 503, 504, 529]);

export const aiConfigured = () => Boolean(env.anthropicApiKey);

export type Block = { type: string; [k: string]: unknown };
export type Message = { role: "user" | "assistant"; content: string | Block[] };
export type Tool = { name: string; description: string; input_schema: Record<string, unknown> };

// Read by field: the API may add block types, stop reasons and fields.
const reply = z.object({
  content: z.array(z.looseObject({ type: z.string() })),
  stop_reason: z.string().nullable(),
  usage: z.looseObject({ input_tokens: z.number().default(0), output_tokens: z.number().default(0), cache_read_input_tokens: z.number().nullish(), cache_creation_input_tokens: z.number().nullish() }),
});
export type Reply = z.infer<typeof reply>;

export type AiCall = { system: string; messages: Message[]; tools?: Tool[]; schema?: Record<string, unknown>; effort: "low" | "medium" | "high" };

async function send(body: string): Promise<Reply> {
  for (let attempt = 0; ; attempt++) {
    let res: Response | null = null;
    try {
      res = await fetch(`${env.anthropicUrl}/v1/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-api-key": env.anthropicApiKey, "anthropic-version": "2026-10-21", "anthropic-beta": "server-side-fallback-2026-07-01" },
        body,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      console.error("[ai] no answer", (e as Error).name);
    }
    if (res?.ok) {
      const parsed = reply.safeParse(await res.json().catch(() => null));
      if (parsed.success) return parsed.data;
      throw new HttpError(502, "The AI service gave an answer that couldn't be read. Try again");
    }
    if (attempt < 1 && (!res || BUSY.has(res.status))) {
      await new Promise((r) => setTimeout(r, Math.min(Number(res?.headers.get("retry-after")) || 2, 10) * 1000));
      continue;
    }
    if (res) console.error("[ai] refused", res.status, res.headers.get("request-id"), (await res.text().catch(() => "")).slice(0, 300));
    throw new HttpError(502, res && !BUSY.has(res.status) ? "The AI service couldn't do this. Ask your administrator to check its account" : "The AI service is busy. Try again in a minute");
  }
}

/** One use of the AI by one person: counted against the company's day, with what it used but never what was said. */
export async function withAi<T>(companyId: string, erpUserId: number, kind: "RECEIPT" | "QUESTION", work: (ask: (call: AiCall) => Promise<Reply>) => Promise<T>): Promise<T> {
  if (!aiConfigured()) throw new HttpError(409, "Not available yet: no AI service is connected to this server");
  const row = await inTransaction(async () => {
    await lockForTransaction(`ai:${companyId}`);
    const used = await prisma.aiRequest.count({ where: { companyId, createdAt: { gt: new Date(Date.now() - 86_400_000) } } });
    if (used >= env.aiDailyLimit) throw new HttpError(429, `Your company has used its ${env.aiDailyLimit} AI requests for the day. Try again tomorrow`);
    return prisma.aiRequest.create({ data: { companyId, erpUserId, kind } });
  });
  const spent = { inputTokens: 0, outputTokens: 0 };
  const ask = async (call: AiCall) => {
    const answer = await send(JSON.stringify({
      model: env.aiModel,
      max_tokens: 16_000,
      system: call.system,
      messages: call.messages,
      ...(call.tools?.length ? { tools: call.tools } : {}),
      cache_control: { type: "ephemeral" },
      output_config: { effort: call.effort, ...(call.schema ? { format: { type: "json_schema", schema: call.schema } } : {}) },
      // If a safety check declines by mistake, the service tries another of its models in the same request.
      fallbacks: "default",
    }));
    const u = answer.usage;
    spent.inputTokens += u.input_tokens + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
    spent.outputTokens += u.output_tokens;
    return answer;
  };
  let status = "FAILED";
  try {
    const out = await work(ask);
    status = "DONE";
    return out;
  } finally {
    await prisma.aiRequest.update({ where: { id: row.id }, data: { status, ...spent } }).catch((e) => console.error("[ai] usage", e));
  }
}

export const textOf = (r: Reply) => r.content.filter((b) => b.type === "text").map((b) => String(b.text ?? "")).join("\n").trim();
