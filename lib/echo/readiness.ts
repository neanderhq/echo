import { one, transaction } from "./db";
import { mailConfig, mailEnabled } from "./mail";

export async function dependenciesReady() {
  try {
    if (mailEnabled()) mailConfig();
    const configured = await transaction(false, db =>
      one(db, `
        SELECT 1 WHERE EXISTS (
            SELECT 1 FROM pg_attribute
            WHERE attrelid=to_regclass('feedback_emails') AND attname='customer_reply' AND NOT attisdropped
          ) AND EXISTS (
            SELECT 1 FROM pg_attribute
            WHERE attrelid=to_regclass('memberships') AND attname='onboarding_replaced_at' AND NOT attisdropped
          ) AND EXISTS (
            SELECT 1 FROM pg_attribute
            WHERE attrelid=to_regclass('memberships') AND attname='pending_signin' AND NOT attisdropped
          ) AND to_regclass('prioritization_settings') IS NOT NULL
            AND to_regclass('candidate_scores') IS NOT NULL
            AND to_regclass('support_observations') IS NOT NULL
            AND to_regclass('candidate_evidence') IS NOT NULL
            AND to_regclass('onboarding_sign_in_key') IS NOT NULL
            AND EXISTS (
              SELECT 1 FROM pg_constraint
              WHERE conrelid=to_regclass('onboarding_links') AND conname='onboarding_links_kind_with_sign_in'
            )
            AND (
              SELECT count(*)=4 FROM pg_attribute WHERE NOT attisdropped AND (attrelid,attname) IN (
                (to_regclass('onboarding_links'),'visitor_action'),(to_regclass('sessions'),'email_only'),
                (to_regclass('comments'),'removed_at'),(to_regclass('workspaces'),'logo'))
            )
      `));
    return Boolean(configured);
  } catch {
    return false;
  }
}

// Next bundles instrumentation and route handlers separately.
const runtime = globalThis as typeof globalThis & { echoStartup?: { started: boolean; ready: boolean } };
const startup = runtime.echoStartup ??= { started: false, ready: false };

export function startReadiness() {
  if (startup.started || !process.env.DATABASE_URL) return;
  startup.started = true;
  void checkStartup();
}

async function checkStartup() {
  if (await dependenciesReady()) {
    startup.ready = true;
    return;
  }
  setTimeout(() => void checkStartup(), 1_000).unref();
}

export function startupReady() {
  return startup.ready;
}
