// SPDX-License-Identifier: MIT
// GH #598, found in the field proof (#550): what a work unit's brief was missing.
//  - the declared types and enum members the slice's fields name (an implementer guessed three
//    of an enum's four values);
//  - which scenarios name an element the unit builds (every unit was told to trace every
//    scenario, and wrote stand-in tests for another repository's behaviour);
//  - one binding entry per ref (a view read twice in a slice was listed twice).
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { rmTemp } from "./helpers/rmTemp.js";
import { createMultiRepoProject, MultiRepoProject, readyDoc } from "./helpers/multiRepoProject.js";
import { buildUnitBindingsHandBack } from "../src/cli/engagementBrief.js";
import { startableUnits } from "../src/cli/engagement.js";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const em = (args: string[], cwd: string) => {
  const r = spawnSync(process.execPath, [join(ROOT, "node_modules", "tsx", "dist", "cli.mjs"), join(ROOT, "src", "cli.ts"), ...args], { cwd, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
};

const MODEL = `model "Shop"
enum Channel { web, phone, "in-store" }
enum Country { us, ca }
type Address {
  line: text
  country: Country
  note?: text
}
slice "Place Order" {
  ui Checkout @Customer
  command Place Order note "slices/place-order.md" { channel: Channel, shipTo: Address }
  event Order Placed @Orders public { channel: Channel, shipTo: Address }
}
slice "Open Orders" {
  view Open Orders from "Order Placed" note "slices/open-orders.md"
  ui Order List @Staff
}
`;
const SCENARIOS = `
## Scenarios
### Scenario: An order is placed
- **Given:** nothing
- **When:** Place Order
- **Then:** Order Placed

### Scenario: The form shows the channels
- **Given:** nothing
- **When:** the customer opens Checkout
- **Then:** every channel is offered
`;

describe("GH #598: a work unit's brief carries what the unit needs", () => {
  let p: MultiRepoProject;
  const unit = (repo: string) => {
    const r = em(["engagement", "brief", "shop.em", "all", "--slice", "place-order", "--unit", repo, "--json"], p.modelDir);
    expect(r.status, r.stderr).toBe(0);
    return JSON.parse(r.stdout).slices[0].unit;
  };

  beforeAll(() => {
    p = createMultiRepoProject(["web", "orders"]);
    writeFileSync(join(p.modelDir, "shop.em"), MODEL);
    writeFileSync(join(p.modelDir, "slices", "place-order.md"), readyDoc("place-order", "state-change") + SCENARIOS);
    expect(em(["engagement", "new", "shop.em", "all", "--slices", "place-order,open-orders"], p.modelDir).status).toBe(0);
  });
  afterAll(() => rmTemp(p.base));

  it("with no code map the brief has no unit, so nothing is added to it", () => {
    const r = em(["engagement", "brief", "shop.em", "all", "--slice", "place-order"], p.modelDir);
    expect(r.status).toBe(0);
    expect(r.stdout).not.toContain("## Declared types");
    expect(r.stdout).toContain(`- Tests traceable to this slice's scenarios: "An order is placed", "The form shows the channels"`);
    p.setCodeMap(`codeMapSchemaVersion: "1.0"\ndefault: {repo: orders}\npersonas:\n  Customer: {repo: web}\n`);
  });

  it("names the declared types and enum members the slice's fields use, in every unit's brief", () => {
    const types = [
      { kind: "enum", name: "Channel", members: ["web", "phone", "in-store"] },
      { kind: "type", name: "Address", fields: [{ name: "line", type: "text", optional: false }, { name: "country", type: "Country", optional: false }, { name: "note", type: "text", optional: true }] },
      { kind: "enum", name: "Country", members: ["us", "ca"] },
    ];
    // The ui has no fields of its own; it still gets the types of what it talks to.
    expect(unit("web").types).toEqual(types);
    expect(unit("orders").types).toEqual(types);
    const text = em(["engagement", "brief", "shop.em", "all", "--slice", "place-order", "--unit", "web"], p.modelDir).stdout;
    expect(text).toContain("## Declared types");
    expect(text).toContain("- enum `Channel`: `web`, `phone`, `in-store`");
    expect(text).toContain("- type `Address`: `line: text`, `country: Country`, `note?: text`");
  });

  it("splits the scenarios by whether they name an element the unit builds", () => {
    expect(unit("web").scenarios).toEqual({ mine: ["The form shows the channels"], others: ["An order is placed"] });
    expect(unit("orders").scenarios).toEqual({ mine: ["An order is placed"], others: ["The form shows the channels"] });
    const text = em(["engagement", "brief", "shop.em", "all", "--slice", "place-order", "--unit", "web"], p.modelDir).stdout;
    expect(text).toContain(`- Tests traceable to the scenarios that name an element you build: "The form shows the channels"`);
    expect(text).toContain(`- Scenarios that name none of your elements describe another unit's behaviour: "An order is placed". Read them; do not write a stand-in test under their titles.`);
    expect(text).not.toContain("Tests traceable to this slice's scenarios");
  });

  it("hands back one binding entry per ref", () => {
    const el = { ref: "view.connections", kind: "view", name: "Connections", public: false, fields: [] };
    expect(buildUnitBindingsHandBack("web", [el, { ...el }], [])).toBe("elements:\n  - ref: view.connections\n    repo: web\n    file: TODO\n    identifier: TODO");
  });
});

describe("GH #598: the plan says what is startable, and the foundation check takes one repository", () => {
  let p: MultiRepoProject;
  const MAP = `codeMapSchemaVersion: "1.0"\ndefault: {repo: orders}\npersonas:\n  Customer: {repo: web}\n`;

  beforeAll(() => {
    p = createMultiRepoProject(["web", "orders", "payments"]);
    expect(em(["engagement", "new", "shop.em", "all", "--slices", "place-order,cancel-order"], p.modelDir).status).toBe(0);
  });
  afterAll(() => rmTemp(p.base));

  it("with no code map the plan has no startable line", () => {
    expect(em(["engagement", "plan", "shop.em", "all"], p.modelDir).stdout).not.toContain("startable now");
    p.setCodeMap(MAP);
  });

  it("lists the nodes whose dependencies have merged, and moves as units merge", () => {
    const node = (id: string, partOf: string, state: string, dependsOn: string[] = []) => ({ id, partOf, state, dependsOn });
    // b has no public element: its web unit waits for its orders unit.
    const units = (aWeb: string, aOrders: string, bOrders: string) => [
      node("a@web", "a", aWeb),
      node("a@orders", "a", aOrders),
      node("close:a", "a", "planned", ["a@web", "a@orders"]),
      node("b@orders", "b", bOrders),
      node("b@web", "b", "planned", ["b@orders"]),
      node("close:b", "b", "planned", ["b@orders", "b@web"]),
    ];
    const ids = (us: ReturnType<typeof units>, held: string[] = []) => startableUnits(us, new Set(held)).map((u) => u.id);
    expect(ids(units("planned", "planned", "planned"))).toEqual(["a@web", "a@orders", "b@orders"]);
    expect(ids(units("merged", "building", "merged"))).toEqual(["b@web"]);
    expect(ids(units("merged", "merged", "merged"))).toEqual(["close:a", "b@web"]);
    expect(ids(units("planned", "planned", "planned"), ["a"])).toEqual(["b@orders"]);
    // Through the CLI: the line is there, and a held slice's units are not offered.
    const plan = em(["engagement", "plan", "shop.em", "all"], p.modelDir).stdout;
    expect(plan).toMatch(/^startable now: /m);
    expect(plan).toContain("Levels order the reading; they do not gate.");
  });

  it("foundation --repo checks only the events an element placed there emits or reads", () => {
    writeFileSync(join(p.repoDir("orders"), "Events.kt"), "class OrderPlaced\nclass OrderCancelled\n");
    const found = (...args: string[]) => em(["engagement", "foundation", "shop.em", "all", ...args], p.modelDir);
    // Unscoped, the web checkout is asked for events it does not hold.
    const all = found("--code", p.repoDir("web"));
    expect(all.status).toBe(1);
    expect(all.stdout).toContain("missing-event  Order Placed");
    // Scoped: no element placed in web emits or reads an event.
    const web = found("--code", p.repoDir("web"), "--repo", "web", "--json");
    expect(web.status).toBe(0);
    expect(JSON.parse(web.stdout)).toMatchObject({ events: [], ok: true });
    const orders = found("--code", p.repoDir("orders"), "--repo", "orders", "--json");
    expect(orders.status).toBe(0);
    expect(JSON.parse(orders.stdout).events.map((e: any) => [e.event, e.status])).toEqual([["Order Placed", "present"], ["Order Cancelled", "present"]]);
    const bad = found("--code", p.repoDir("web"), "--repo", "payments");
    expect(bad.status).toBe(1);
    expect(bad.stderr).toContain('no element is placed in repo "payments" — the code map places elements in: web, orders');
  });
});
