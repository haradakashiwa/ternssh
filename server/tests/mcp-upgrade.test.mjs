import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { unstable_splitSqlQuery as statements } from "wrangler";
import { digestToken, issueMcpToken, replaceMcpAuthorization } from "../src/db/mcp-access.ts";
import { claimTransfer, prepareTransfer, resolveTarget } from "../src/db/mcp-operations.ts";
import { invalidateMcpIdentity } from "../src/db/mcp-host-keys.ts";
import { localWorker } from "./helpers/local-worker.mjs";

const seed = [
  "INSERT INTO credentials(id,user_id,value) VALUES('cred','default','fixture')",
  `INSERT INTO servers(id,user_id,name,host,username,auth_type,credential_ref,host_fingerprint)
    VALUES('s','default','Sample','sample.invalid','fixture','password','cred','SHA256:${"a".repeat(43)}')`,
  "INSERT INTO dashboards(id,user_id,name,layout_json) VALUES('d','default','Sample','{}')",
  "INSERT INTO dashboard_widgets(id,dashboard_id,type,grid_x) VALUES('w','d','mcp_access',3)",
  `INSERT INTO mcp_authorizations SELECT 'default',7,json_array(json_object('id',server_id,'identityVersion',version))
    FROM mcp_target_identities WHERE server_id='s'`,
  "INSERT INTO mcp_recent_calls(user_id,result) VALUES('default','listed')",
];
const preserved = ["users", "servers", "credentials", "dashboards", "dashboard_widgets",
  "mcp_target_identities", "mcp_authorizations"];
const migrations = new URL("../migrations/", import.meta.url);

test("SQLite rolls back an interrupted migration, preserves inventory and accepts old Worker writes", t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec("PRAGMA foreign_keys = ON");
  const files = readdirSync(migrations).filter(f => f.endsWith(".sql")).sort();
  const read = name => readFileSync(new URL(name, migrations), "utf8");
  for (const f of files.filter(f => f < "0013")) db.exec(read(f));
  for (const sql of seed) db.exec(sql);
  db.exec("INSERT INTO mcp_tokens(id,user_id,digest) VALUES('old','default','old-digest')");
  const rows = sql => db.prepare(sql).all();
  const snapshot = () => preserved.map(name => rows("SELECT * FROM " + name));
  const before = snapshot();
  const audit = () => rows("SELECT id,user_id,at,result FROM mcp_recent_calls");
  const history = audit();
  for (const f of files.filter(f => f >= "0013")) {
    if (f.startsWith("0014")) {
      db.exec("BEGIN");
      assert.throws(() => db.exec(read(f) + "\n SELECT * FROM simulated_failure"), /simulated_failure/);
      db.exec("ROLLBACK");
      assert.deepEqual(audit(), history);
      assert.equal(rows("PRAGMA table_info(mcp_tokens)").some(r => r.name === "operations"), false);
    }
    db.exec("BEGIN;\n" + read(f) + "\nCOMMIT;");
  }
  assert.deepEqual(snapshot(), before);
  assert.deepEqual(audit(), history);
  db.exec("INSERT INTO mcp_tokens(id,user_id,digest) VALUES('rollback','default','other-digest')");
  db.exec("INSERT INTO mcp_recent_calls(user_id,result) VALUES('default','listed')");
  assert.equal(rows("SELECT * FROM mcp_tokens WHERE operations=0").length, 2);
  assert.deepEqual(rows("SELECT * FROM mcp_active_targets"), []);
  assert.deepEqual(rows("PRAGMA foreign_key_check"), []);
  assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
});

test("Miniflare upgrades 0012 without giving a read-only bearer any of the 13 new tools", async t => {
  const token = "tmcp_" + randomBytes(32).toString("base64url");
  const digest = await digestToken(token);
  const snapshot = async d => Promise.all(preserved.map(async name => (await d.prepare("SELECT * FROM " + name).all()).results));
  let before;
  const { db, request } = await localWorker(t, {}, [], async d => {
    await d.batch(seed.map(sql => d.prepare(sql)));
    await d.prepare("INSERT INTO mcp_tokens(id,user_id,digest) VALUES('legacy','default',?)").bind(digest).run();
    before = await snapshot(d);
    const sql = readFileSync(new URL("0014_mcp_operations.sql", migrations), "utf8");
    // A late constraint failure must also roll back the table rebuild and
    // leave the old token shape and historical audit available for retry.
    await assert.rejects(d.batch([...statements(sql).map(s => d.prepare(s)),
      d.prepare("INSERT INTO mcp_tokens(id) VALUES ('failed')")]), /NOT NULL/);
    assert.deepEqual(await snapshot(d), before);
    assert.equal((await d.prepare("PRAGMA table_info(mcp_tokens)").all()).results.some(r => r.name === "operations"), false);
    assert.equal(await d.prepare("SELECT result FROM mcp_recent_calls WHERE id=1").first("result"), "listed");
  });
  assert.deepEqual(await snapshot(db), before);
  assert.deepEqual((await db.prepare("PRAGMA foreign_key_check").all()).results, []);
  assert.deepEqual((await db.prepare("SELECT id,result,target FROM mcp_recent_calls").all()).results,
    [{ id: 1, result: "listed", target: null }]);
  const password = randomUUID();
  const web = { Origin: "https://ternssh.example", "Content-Type": "application/json" };
  assert.equal((await request("/api/v1/onboarding/setup", "POST", web,
    { username: "owner", password, confirmPassword: password })).status, 201);
  const rpc = async (method, params) => (await (await request("/mcp", "POST", {
    Authorization: "Bearer " + token, "Content-Type": "application/json", Accept: "application/json, text/event-stream",
  }, { jsonrpc: "2.0", id: 1, method, params })).json()).result;
  const listed = async () => JSON.parse((await rpc("tools/call", { name: "list_authorized_servers" })).content[0].text);
  assert.deepEqual(await listed(), { servers: [{ id: "s", name: "Sample" }] });
  assert.deepEqual((await rpc("tools/list", {})).tools.map(x => x.name), ["list_authorized_servers"]);
  const client = await issueMcpToken(db, "default", true);
  const activeDigest = await digestToken(client.token);
  const denied = e => e.status === 403;
  await assert.rejects(resolveTarget(db, digest, "s"), denied);
  await assert.rejects(resolveTarget(db, activeDigest, "s"), denied);
  const identityVersion = before[preserved.indexOf("mcp_target_identities")][0].version;
  assert.ok(await replaceMcpAuthorization(db, "default", 7, [{ id: "s", identityVersion, operations: true, workspaceShell: true }]));
  assert.deepEqual(await listed(), { servers: [{ id: "s", name: "Sample" }] });
  const jobId = randomUUID(), batchId = randomUUID(), hash = "0".repeat(64);
  const batch = { batchId, digest: hash };
  const calls = {
    run_diagnostic: { requestId: jobId, diagnostic: "utc" },
    run_workspace_command: { requestId: jobId, command: "pwd" },
    prepare_command_batch: { batchId, commands: ["pwd"] },
    get_command_batch: { batchId }, approve_command_batch: { ...batch, signature: "A".repeat(88) },
    get_command_batch_status: batch, cancel_command_batch: batch,
    read_job_output: { jobId, cursor: 0 }, read_job_tail: { jobId, stream: "stderr" },
    get_job_status: { jobId }, cancel_job: { jobId },
    prepare_upload: { bytes: 0, sha256: hash }, prepare_download: { fileId: randomUUID() },
  };
  for (const [name, args] of Object.entries(calls)) {
    const result = await rpc("tools/call", { name, arguments: { serverId: "s", ...args } });
    assert.equal(result.isError, true, name);
    assert.equal(JSON.parse(result.content[0].text).code, 403, name);
  }
  const target = await resolveTarget(db, activeDigest, "s");
  const ticket = await prepareTransfer(db, target, { direction: "upload", bytes: 0, sha256: hash });
  const pin = "SHA256:" + "a".repeat(43);
  await invalidateMcpIdentity(db, target, "SHA256:" + "x".repeat(43));
  assert.deepEqual(await resolveTarget(db, activeDigest, "s"), target);
  await invalidateMcpIdentity(db, target, pin);
  await assert.rejects(resolveTarget(db, activeDigest, "s"), denied);
  assert.equal(await db.prepare("SELECT host_fingerprint FROM servers WHERE id='s'").first("host_fingerprint"), pin);
  const version = await db.prepare("SELECT version FROM mcp_target_identities WHERE server_id='s'").first("version");
  assert.ok(await replaceMcpAuthorization(db, "default", 8, [{ id: "s", identityVersion: version, operations: true }]));
  await invalidateMcpIdentity(db, target, pin);
  assert.equal((await resolveTarget(db, activeDigest, "s")).identityVersion, version);
  for (const fingerprint of ["b", "a"]) {
    await db.prepare("UPDATE servers SET host_fingerprint=? WHERE id='s'").bind("SHA256:" + fingerprint.repeat(43)).run();
    await assert.rejects(resolveTarget(db, activeDigest, "s"), denied);
    assert.deepEqual(await listed(), { servers: [] });
  }
  await assert.rejects(claimTransfer(db, activeDigest, ticket.operationId, "upload"), e => e.status === 409);
  assert.deepEqual((await db.prepare("PRAGMA foreign_key_check").all()).results, []);
});
