import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

const root = resolve(import.meta.dirname, "..");
const descriptor = JSON.parse(readFileSync(resolve(root, "operations/descriptor.json"), "utf8"));
const ontology = JSON.parse(readFileSync(resolve(root, "osdk/ontology.json"), "utf8"));

test("Shashin descriptor is generated from the app ontology catalog", () => {
  assert.equal(descriptor.appId, "network.awai.shashin");
  assert.equal(descriptor.screen.id, "app");
  assert.equal(descriptor.operationsModule, "operations/shashin.mts");
  assert.equal(descriptor.bridgeRegistration.appId, descriptor.appId);
  assert.equal(descriptor.bridgeRegistration.prefix, "shashin");
  assert.equal(descriptor.bridgeRegistration.operations, "../../apps/shashin/operations/shashin.mts");
  assert.deepEqual(descriptor.catalog.objects, ["Album", "AlbumItem", "Edit", "FaceGroup", "FaceTag", "Photo", "PhotoMetadata", "Share"]);
  assert.deepEqual(descriptor.catalog.actions, Object.keys(ontology.ontology.actionTypes).sort());
  assert.equal(descriptor.catalog.functions.length, 6);
  assert.equal(descriptor.catalog.toolCount, 39);
  assert.equal(descriptor.operations.length, 39);
  assert.equal(descriptor.operations.filter((operation: any) => operation.readOnly).length, 14);
  assert.equal(descriptor.operations.filter((operation: any) => !operation.readOnly).length, 25);
  assert.equal(descriptor.screenTools.length, 2);
  assert.deepEqual(descriptor.screenTools.map((operation: any) => operation.visibility), [["app"], ["app"]]);
  assert.equal(descriptor.screenTools.find((operation: any) => operation.name === "put_state").destructive, true);
});

test("every operation maps to MCP, AG-UI and A2UI with the foundation shapes", () => {
  for (const operation of descriptor.operations) {
    const tool = descriptor.mcpTools.find((entry: any) => entry.operationId === operation.name);
    assert.ok(tool, `missing MCP tool for ${operation.name}`);
    assert.equal(tool.consentRequired, !operation.readOnly);
    assert.equal(tool.resourceUri, "ui://network.awai.shashin/app");
    const agUi = descriptor.agUiMappings.find((entry: any) => entry.operationId === operation.name);
    assert.ok(agUi, `missing AG-UI mapping for ${operation.name}`);
    assert.equal(agUi.eventName, operation.readOnly ? "STATE_SNAPSHOT" : "ACTION_REQUEST");
    assert.equal(agUi.mappingStatus, "implemented");
    const a2ui = descriptor.a2UiMappings.find((entry: any) => entry.operationId === operation.name);
    assert.ok(a2ui, `missing A2UI mapping for ${operation.name}`);
    assert.equal(a2ui.componentType, operation.readOnly ? (/^list_/.test(operation.name) ? "List" : "Text") : "Button");
    assert.equal(a2ui.mappingStatus, "implemented");
  }
  assert.equal(descriptor.a2UiMappings.filter((entry: any) => entry.componentType === "List").length, 8);
  assert.equal(descriptor.a2UiMappings.filter((entry: any) => entry.componentType === "Button").length, 25);
  assert.equal(descriptor.a2UiMappings.filter((entry: any) => entry.componentType === "Text").length, 6);
});

test("the operations module loads, exposes the screen, and gates writes", async () => {
  process.env.SHASHIN_STATE = join(mkdtempSync(join(tmpdir(), "shashin-operations-")), "state.json");
  const mod = await import("./shashin.mts");
  try {
    assert.equal(mod.app.appId, "network.awai.shashin");
    assert.equal(mod.screens.length, 1);
    assert.equal(mod.screens[0].id, "app");
    assert.equal(mod.operations.length, 41);
    assert.equal(mod.operations.filter((operation: any) => operation.readOnly).length, 15);
    assert.equal(mod.operations.filter((operation: any) => !operation.readOnly).length, 26);
    for (const operation of mod.operations.filter((item: any) => !item.readOnly)) assert.equal(typeof operation.consent, "function", operation.name);
    for (const operation of mod.operations.filter((item: any) => item.visibility)) assert.deepEqual(operation.visibility, ["app"]);
    const created = mod.call("create_album", { albumId: "alb-mcp", title: "MCP album" });
    assert.equal(created.structured.action, "create-album");
    assert.equal(mod.call("list_album", { albumId: "alb-mcp" }).structured.title, "MCP album");
    assert.equal(mod.call("list_album", {}).structured.items.length, 1);
    assert.throws(() => mod.call("list_album", { albumId: "missing" }), /No Album/);
    assert.throws(() => mod.call("share_photo", { shareId: "s1", photoId: "missing", granteeKind: "person", sharedAt: "2026-12-20T00:00:00.000Z" }), /missing Photo/);
    const state = mod.call("get_state", {});
    assert.equal(state.structured.revision, 1);
    assert.equal(mod.call("put_state", { expectedRevision: 1, data: state.structured.data }).structured.revision, 2);
    assert.throws(() => mod.call("put_state", { expectedRevision: 1, data: {} }), /state-conflict/);
  } finally {
    if (process.env.SHASHIN_STATE) rmSync(resolve(process.env.SHASHIN_STATE, ".."), { recursive: true, force: true });
  }
});

test("the screen embeds the real app build and only substitutes its host storage", async () => {
  const dist = resolve(root, "dist");
  if (!existsSync(resolve(dist, "app.js"))) return;
  const mod = await import("./shashin.mts");
  const html = mod.screens[0].html();
  assert.match(html, /default-src 'none'/);
  assert.match(html, /shashin_get_state/);
  assert.match(html, /shashin_put_state/);
  assert.match(html, /id="root"/);
  assert.ok(html.includes(readFileSync(resolve(dist, "app.js"), "utf8").slice(0, 120)));
  assert.match(html, /ネットワーク|写真/);
});

test("the source contains no separate MCP-only screen body", () => {
  const screen = readFileSync(resolve(root, "operations/screen.mts"), "utf8");
  assert.match(screen, /const index = join\(dist, "index\.html"\)/);
  assert.match(screen, /readFileSync\(appPath, "utf8"\)/);
  assert.doesNotMatch(screen, /<div id="root"><\/div>.*<button/s);
});
