import { config as loadEnv } from "dotenv";
import path from "path";

// Load monorepo root .env when running from apps/api
loadEnv({ path: path.resolve(process.cwd(), "../../.env") });
loadEnv({ path: path.resolve(process.cwd(), ".env") });

const nodeEnv = process.env.NODE_ENV ?? "development";

/** Dev defaults would let anyone forge tokens or post events, so production refuses to start with them. */
if (nodeEnv === "production") {
  const problems: string[] = [];
  const secret = process.env.JWT_SECRET ?? "";
  // No length rule: the secret is shared with the ERP, so it is whatever the ERP uses. Only the dev defaults are refused.
  if (!secret || secret.startsWith("change-me") || secret === "dev-secret") problems.push("JWT_SECRET must be set to the ERP's JWT secret");
  if (!process.env.INTEGRATION_API_KEY || process.env.INTEGRATION_API_KEY === "dev-integration-key") problems.push("INTEGRATION_API_KEY must be set");
  if (!process.env.DATABASE_URL) problems.push("DATABASE_URL must be set");
  if (!process.env.CORS_ORIGIN || process.env.CORS_ORIGIN === "*") problems.push("CORS_ORIGIN must name the web app's origin");
  if (problems.length) throw new Error(`Refusing to start in production:\n- ${problems.join("\n- ")}`);
}

export const env = {
  port: Number(process.env.PORT ?? 4600),
  databaseUrl: process.env.DATABASE_URL ?? "",
  jwtSecret: process.env.JWT_SECRET ?? "dev-secret",
  corsOrigin: process.env.CORS_ORIGIN ?? "*",
  integrationApiKey: process.env.INTEGRATION_API_KEY ?? "dev-integration-key",
  erpApiUrl: (process.env.ERP_API_URL ?? "http://localhost:4500/api").replace(/\/$/, ""),
  nodeEnv,
  /** Requests a minute allowed to one caller; 0 for no limit. Events from the ERP arrive in bursts. */
  rateLimitPerMinute: Number(process.env.RATE_LIMIT_PER_MINUTE ?? (nodeEnv === "test" ? 0 : 900)),
  integrationRateLimitPerMinute: Number(process.env.INTEGRATION_RATE_LIMIT_PER_MINUTE ?? (nodeEnv === "test" ? 0 : 6000)),
  /** Proxies in front of the API, so `req.ip` in the audit trail is the real client. */
  trustProxy: Number(process.env.TRUST_PROXY ?? 0),
  /** Base URL of the accounting web app, for links in emailed notifications */
  webAppUrl: (process.env.ACCOUNTING_WEB_URL ?? "http://localhost:5173").replace(/\/$/, ""),
  documentStorageDir: path.resolve(process.env.DOCUMENT_STORAGE_DIR ?? path.resolve(__dirname, "../../storage/documents")),
  documentMaxBytes: Number(process.env.DOCUMENT_MAX_BYTES ?? 10 * 1024 * 1024),
  /** `local` (default) or `s3` for S3-compatible object storage */
  documentStorageDriver: (process.env.DOCUMENT_STORAGE ?? "local").toLowerCase() === "s3" ? ("s3" as const) : ("local" as const),
  /** 32 random bytes in base64; employees' pay, bank and identity details are encrypted with it. Losing it loses them. */
  fieldEncryptionKey: process.env.FIELD_ENCRYPTION_KEY ?? "",
  /** Paypack (mobile money). Each company connects its own merchant account; only the address is set here. */
  paypackUrl: (process.env.PAYPACK_API_URL || "https://payments.paypack.rw/api").replace(/\/$/, ""),
  /** Turns on receipt reading and the assistant for companies that choose them. */
  anthropicApiKey: process.env.ANTHROPIC_API_KEY ?? "",
  anthropicUrl: (process.env.ANTHROPIC_BASE_URL || "https://api.anthropic.com").replace(/\/$/, ""),
  aiModel: process.env.AI_MODEL || "claude-opus-5-6",
  /** AI requests a company can make in a day, since each one is paid for. */
  aiDailyLimit: Number(process.env.AI_DAILY_LIMIT || 100),
  /** Where `npm run backup` writes; the API also takes a daily backup when it is set. */
  backupDir: process.env.BACKUP_DIR ?? "",
  backupKeep: Number(process.env.BACKUP_KEEP ?? 14),
  s3Bucket: process.env.DOCUMENT_S3_BUCKET ?? "",
  s3Region: process.env.DOCUMENT_S3_REGION ?? process.env.AWS_REGION ?? "us-east-1",
  s3Endpoint: process.env.DOCUMENT_S3_ENDPOINT || undefined,
  s3AccessKeyId: process.env.DOCUMENT_S3_ACCESS_KEY_ID ?? process.env.AWS_ACCESS_KEY_ID ?? "",
  s3SecretAccessKey: process.env.DOCUMENT_S3_SECRET_ACCESS_KEY ?? process.env.AWS_SECRET_ACCESS_KEY ?? "",
  /** Outgoing email (invoices, statements, reminders). `MAIL_TRANSPORT=json` logs instead of sending (tests, local dev). */
  mailTransport: (process.env.MAIL_TRANSPORT ?? "smtp").toLowerCase() === "json" ? ("json" as const) : ("smtp" as const),
  // SMTP_* and EMAIL_* names are both accepted.
  smtpHost: process.env.SMTP_HOST ?? process.env.EMAIL_HOST ?? "",
  smtpPort: Number(process.env.SMTP_PORT ?? process.env.EMAIL_PORT ?? 587),
  /** true for port 465 (implicit TLS); 587 upgrades with STARTTLS. */
  smtpSecure: (process.env.SMTP_SECURE ?? ((process.env.SMTP_PORT ?? process.env.EMAIL_PORT) === "465" ? "true" : "false")).toLowerCase() === "true",
  smtpUser: process.env.SMTP_USER ?? process.env.EMAIL_USER ?? "",
  smtpPass: process.env.SMTP_PASS ?? process.env.EMAIL_PASSWORD ?? "",
  /** Sender shown to customers, e.g. "Demo Trading <accounts@demotrading.rw>". */
  mailFrom: process.env.MAIL_FROM ?? process.env.EMAIL_FROM ?? process.env.SMTP_USER ?? process.env.EMAIL_USER ?? "",
  s3ForcePathStyle: (process.env.DOCUMENT_S3_FORCE_PATH_STYLE ?? "true").toLowerCase() !== "false",
};
