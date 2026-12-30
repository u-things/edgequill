#!/usr/bin/env tsx
/**
 * Mint or revoke API tokens. The raw token is printed once and never stored.
 *
 *   CMS_ENV=dev npx tsx scripts/tokens.ts mint --name bot --role publisher --site timeofmeeting.com
 *   CMS_ENV=dev npx tsx scripts/tokens.ts mint --name admin --role publisher --all-sites
 *   CMS_ENV=dev npx tsx scripts/tokens.ts revoke --id tok_...
 */
import { createHash, randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";

const PRODUCT_NAME = "edgequill";

type EnvName = "dev" | "prod";

function arg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx === -1) {
    return undefined;
  }
  return process.argv[idx + 1];
}

function has(flag: string): boolean {
  return process.argv.includes(flag);
}

function usage(): never {
  console.error(`Usage:
  ${PRODUCT_NAME} tokens mint --name <name> --role editor|publisher (--site <domain> | --all-sites) [--remote]
  ${PRODUCT_NAME} tokens revoke --id <token-id> [--remote]

Environment:
  CMS_ENV=dev|prod   required; selects wrangler --env and token prefix
`);
  process.exit(1);
}

function requireEnv(): EnvName {
  const value = process.env.CMS_ENV;
  if (value !== "dev" && value !== "prod") {
    console.error("Set CMS_ENV=dev or CMS_ENV=prod");
    process.exit(1);
  }
  return value;
}

function d1(env: EnvName, sql: string, remote: boolean) {
  const database = `${PRODUCT_NAME}-${env}`;
  const args = ["wrangler", "d1", "execute", database, "--env", env, "--command", sql, "--json"];
  args.push(remote ? "--remote" : "--local");
  const result = spawnSync("npx", args, { encoding: "utf8" });
  if (result.status !== 0) {
    console.error(result.stderr || result.stdout);
    process.exit(result.status ?? 1);
  }
  return result.stdout;
}

function sqlString(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

async function mint() {
  const env = requireEnv();
  const name = arg("--name");
  const role = arg("--role");
  const site = arg("--site");
  const allSites = has("--all-sites");
  const remote = has("--remote");
  if (!name || (role !== "editor" && role !== "publisher") || (!site && !allSites) || (site && allSites)) {
    usage();
  }

  const raw = `cms_${env}_${randomBytes(32).toString("hex")}`;
  const hash = createHash("sha256").update(raw).digest("hex");
  const id = `tok_${randomBytes(8).toString("hex")}`;
  const hint = raw.slice(0, 16);
  const now = new Date().toISOString();
  const siteSql = allSites ? "NULL" : `(SELECT id FROM sites WHERE domain = ${sqlString(site!)})`;

  d1(
    env,
    `INSERT INTO api_tokens (id, name, token_hash, token_hint, site_id, role, environment, created_at)
     VALUES (${sqlString(id)}, ${sqlString(name)}, ${sqlString(hash)}, ${sqlString(hint)}, ${siteSql}, ${sqlString(role)}, ${sqlString(env)}, ${sqlString(now)})`,
    remote,
  );

  console.log("Token minted. Copy it now; it will not be shown again.");
  console.log(`id:          ${id}`);
  console.log(`environment: ${env}`);
  console.log(`role:        ${role}`);
  console.log(`site:        ${allSites ? "*" : site}`);
  console.log(`token:       ${raw}`);
}

function revoke() {
  const env = requireEnv();
  const id = arg("--id");
  const remote = has("--remote");
  if (!id) {
    usage();
  }
  const now = new Date().toISOString();
  d1(
    env,
    `UPDATE api_tokens SET revoked_at = ${sqlString(now)} WHERE id = ${sqlString(id)} AND revoked_at IS NULL`,
    remote,
  );
  console.log(`Revoked token ${id} on ${env} (if it existed and was active).`);
}

const cmd = process.argv[2];
if (cmd === "mint") {
  await mint();
} else if (cmd === "revoke") {
  revoke();
} else {
  usage();
}
