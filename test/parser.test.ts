// SPDX-License-Identifier: MIT
import { describe, it, expect } from "vitest";
import { parse, ParseError } from "../src/parser/parser.js";

describe("parser", () => {
  it("parses model, personas, contexts, slices and elements", () => {
    const ast = parse(`
model "Demo"
persona Customer
context Order

slice "Place Order" {
  ui Product Catalog @Customer
  command Place Order
  event Order Placed @Order
}
`);
    expect(ast.name).toBe("Demo");
    expect(ast.personas).toEqual(["Customer"]);
    expect(ast.contexts).toEqual(["Order"]);
    expect(ast.slices).toHaveLength(1);
    const els = ast.slices[0].elements;
    expect(els.map((e) => e.kind)).toEqual(["ui", "command", "event"]);
    expect(els[0]).toMatchObject({ name: "Product Catalog", persona: "Customer" });
    expect(els[2]).toMatchObject({ name: "Order Placed", context: "Order" });
  });

  it("parses a view `from` clause with multiple quoted events", () => {
    const ast = parse(`
slice "S" {
  view Open Orders from "Order Placed", "Order Updated"
}
`);
    expect(ast.slices[0].elements[0].from).toEqual([
      "Order Placed",
      "Order Updated",
    ]);
    expect(ast.slices[0].elements[0].name).toBe("Open Orders");
  });

  it("parses a `note` clause and keeps it out of the name", () => {
    const ast = parse(`
slice "S" {
  command Place Order note "notes/place-order.md"
  event Order Placed @Order note "notes/order-placed.md"
  ui Catalog note "notes/catalog.md" @Customer
}
`);
    const [cmd, evt, ui] = ast.slices[0].elements;
    expect(cmd).toMatchObject({ name: "Place Order", note: "notes/place-order.md" });
    expect(evt).toMatchObject({ name: "Order Placed", context: "Order", note: "notes/order-placed.md" });
    expect(ui).toMatchObject({ name: "Catalog", persona: "Customer", note: "notes/catalog.md" });
  });

  it("parses an `issue` clause and keeps it out of the name", () => {
    const ast = parse(`
slice "S" {
  command Place Order issue "who validates the discount code?"
  event Order Placed @Order issue "does this fire before or after payment?"
  ui Catalog issue "which persona sees pending items?" @Customer
}
`);
    const [cmd, evt, ui] = ast.slices[0].elements;
    expect(cmd).toMatchObject({
      name: "Place Order",
      issue: "who validates the discount code?",
    });
    expect(evt).toMatchObject({
      name: "Order Placed",
      context: "Order",
      issue: "does this fire before or after payment?",
    });
    expect(ui).toMatchObject({
      name: "Catalog",
      persona: "Customer",
      issue: "which persona sees pending items?",
    });
  });

  it("coexists `issue` with `note`, `from`, and a field block on the same element", () => {
    const ast = parse(`
slice "S" {
  view Open Orders note "notes/open.md" issue "should cancelled orders show here?" from "Order Placed" {
    orderId
    status
  }
}
`);
    expect(ast.slices[0].elements[0]).toMatchObject({
      name: "Open Orders",
      note: "notes/open.md",
      issue: "should cancelled orders show here?",
      from: ["Order Placed"],
      fields: [{ name: "orderId" }, { name: "status" }],
    });
  });

  it("strips `issue` before the `from` clause without swallowing it", () => {
    const ast = parse(`
slice "S" {
  view Open Orders issue "TBD: refunds?" from "Order Placed", "Order Updated"
}
`);
    expect(ast.slices[0].elements[0]).toMatchObject({
      name: "Open Orders",
      issue: "TBD: refunds?",
      from: ["Order Placed", "Order Updated"],
    });
  });

  it("leaves `issue` undefined when absent", () => {
    const ast = parse(`slice "S" {\n  command Do Thing\n}`);
    expect(ast.slices[0].elements[0].issue).toBeUndefined();
  });

  it("parses a `divergence` clause and keeps it out of the name", () => {
    const ast = parse(`
slice "S" {
  view Retired Things from "Thing Done" divergence "tracking token covers idempotency"
}
`);
    expect(ast.slices[0].elements[0]).toMatchObject({
      name: "Retired Things",
      divergence: "tracking token covers idempotency",
    });
  });

  it("coexists `divergence` with `note`, `issue`, `from`, and a field block on the same element", () => {
    const ast = parse(`
slice "S" {
  view Retired Things note "notes/retired.md" issue "still true post-migration?" divergence "known idiom" from "Thing Done" {
    productId
  }
}
`);
    expect(ast.slices[0].elements[0]).toMatchObject({
      name: "Retired Things",
      note: "notes/retired.md",
      issue: "still true post-migration?",
      divergence: "known idiom",
      from: ["Thing Done"],
      fields: [{ name: "productId" }],
    });
  });

  it("strips `divergence` before the `from` clause without swallowing it", () => {
    const ast = parse(`
slice "S" {
  view Retired Things divergence "known idiom" from "Thing Done", "Other Thing Done"
}
`);
    expect(ast.slices[0].elements[0]).toMatchObject({
      name: "Retired Things",
      divergence: "known idiom",
      from: ["Thing Done", "Other Thing Done"],
    });
  });

  it("leaves `divergence` undefined when absent", () => {
    const ast = parse(`slice "S" {\n  command Do Thing\n}`);
    expect(ast.slices[0].elements[0].divergence).toBeUndefined();
  });

  it("parses a `public` clause on an event and keeps it out of the name", () => {
    const ast = parse(`
slice "S" {
  event Order Placed @Order public
}
`);
    expect(ast.slices[0].elements[0]).toMatchObject({
      name: "Order Placed",
      context: "Order",
      public: true,
    });
  });

  it("accepts `public` on a command (MIL-237 — the write API) and rejects it on a ui", () => {
    const ast = parse(`slice "S" {\n  command Do Thing public\n}`);
    expect(ast.slices[0].elements[0]).toMatchObject({ kind: "command", name: "Do Thing", public: true });
    expect(() => parse(`slice "S" {\n  ui Catalog public @Customer\n}`)).toThrow(
      "line 2: `public` is only valid on command, event or view — only the write API, recorded facts " +
        "and read models are promoted to the integration surface",
    );
  });

  it("parses `public` on a command before its field block", () => {
    const ast = parse(`slice "S" {\n  command Do Thing public { a: string }\n}`);
    expect(ast.slices[0].elements[0]).toMatchObject({ name: "Do Thing", public: true, fields: [{ name: "a", type: "string" }] });
  });

  it("parses `name?: Type` and `name?` as optional fields — the `?` never survives in the name (MIL-237)", () => {
    const ast = parse(`slice "S" {\n  event E @C { a: string, b?: text, c?, "d e"?: int, f: string renamed from "g" }\n}`);
    expect(ast.slices[0].elements[0].fields).toEqual([
      { name: "a", type: "string" },
      { name: "b", type: "text", optional: true },
      { name: "c", optional: true },
      { name: "d e", type: "int", optional: true },
      { name: "f", type: "string", renamedFrom: ["g"] },
    ]);
  });

  it("parses `?` on a declared type's field", () => {
    const ast = parse(`type Money { amount: decimal, note?: text }\nslice "S" {\n  command C\n}`);
    expect(ast.types[0].fields).toEqual([{ name: "amount", type: "decimal" }, { name: "note", type: "text", optional: true }]);
  });

  it("parses a `public` clause on a view — a published read API/webhook with no local consumer", () => {
    const ast = parse(`slice "S" {\n  view Open Orders public\n}`);
    expect(ast.slices[0].elements[0]).toMatchObject({
      name: "Open Orders",
      public: true,
    });
  });

  it("accepts `public` before a trailing `again` on a view, in either order", () => {
    const beforeAgain = parse(`slice "S" {\n  view Open Orders public again\n}`);
    expect(beforeAgain.slices[0].elements[0]).toMatchObject({ name: "Open Orders", public: true, again: true });

    const afterAgain = parse(`slice "S" {\n  view Open Orders again public\n}`);
    expect(afterAgain.slices[0].elements[0]).toMatchObject({ name: "Open Orders", public: true, again: true });
  });

  it("coexists `public` with `note`, `issue`, and `@Context` on the same element", () => {
    const ast = parse(`
slice "S" {
  event Order Placed note "notes/order.md" issue "still open?" @Order public
}
`);
    expect(ast.slices[0].elements[0]).toMatchObject({
      name: "Order Placed",
      note: "notes/order.md",
      issue: "still open?",
      context: "Order",
      public: true,
    });
  });

  it("also accepts `public` written before `@Context` instead of after", () => {
    const ast = parse(`
slice "S" {
  event Order Placed public @Order
}
`);
    expect(ast.slices[0].elements[0]).toMatchObject({
      name: "Order Placed",
      context: "Order",
      public: true,
    });
  });

  it("leaves a bare `public` that isn't trailing (or right before `@Tag`) as part of the name", () => {
    const ast = parse(`slice "S" {\n  event Made Public Somehow\n}`);
    expect(ast.slices[0].elements[0].name).toBe("Made Public Somehow");
    expect(ast.slices[0].elements[0].public).toBeUndefined();
  });

  it("parses `public` trailing an inline `{ … }` field block", () => {
    const ast = parse(`slice "S" {\n  event Order Placed { orderId: UUID } public\n}`);
    expect(ast.slices[0].elements[0]).toMatchObject({
      name: "Order Placed",
      public: true,
      fields: [{ name: "orderId", type: "UUID" }],
    });
  });

  it("parses `public` trailing a multi-line `{ … }` field block's closing line", () => {
    const ast = parse(`
slice "S" {
  event Order Placed {
    orderId
  } public
}
`);
    expect(ast.slices[0].elements[0]).toMatchObject({
      name: "Order Placed",
      public: true,
      fields: [{ name: "orderId" }],
    });
  });

  it("leaves `public` undefined when absent", () => {
    const ast = parse(`slice "S" {\n  event Order Placed\n}`);
    expect(ast.slices[0].elements[0].public).toBeUndefined();
  });

  describe("clause keywords inside element names (MIL-82)", () => {
    it("keeps a title-cased `From` in an event name and its @Context tag", () => {
      const ast = parse(`
slice "S" {
  event Widget Removed From Cabinet @Thing
}
`);
      const evt = ast.slices[0].elements[0];
      expect(evt.name).toBe("Widget Removed From Cabinet");
      expect(evt.context).toBe("Thing");
      expect(evt.from).toBeUndefined();
    });

    it("keeps a title-cased `From` in command and ui names", () => {
      const ast = parse(`
slice "S" {
  ui Notes From Support @Agent
  command Remove From Cart
}
`);
      const [ui, cmd] = ast.slices[0].elements;
      expect(ui).toMatchObject({ name: "Notes From Support", persona: "Agent" });
      expect(cmd.name).toBe("Remove From Cart");
    });

    it("keeps `From` in a view name while still parsing its real `from` clause", () => {
      const ast = parse(`
slice "S" {
  view Orders From Yesterday from "Order Placed"
}
`);
      expect(ast.slices[0].elements[0]).toMatchObject({
        name: "Orders From Yesterday",
        from: ["Order Placed"],
      });
    });

    it("skips a lowercase unquoted `from` in a name in favor of the quoted clause", () => {
      const ast = parse(`
slice "S" {
  view Requests from partners from "Request Submitted"
}
`);
      expect(ast.slices[0].elements[0]).toMatchObject({
        name: "Requests from partners",
        from: ["Request Submitted"],
      });
    });

    it("rejects a quoted `from` clause on kinds that don't take one", () => {
      expect(() =>
        parse(`
slice "S" {
  event Order Placed from "Somewhere"
}
`),
      ).toThrow(ParseError);
      expect(() =>
        parse(`
slice "S" {
  command Place Order from "Somewhere"
}
`),
      ).toThrow(/only valid on view or a reaction/);
    });

    it("keeps a title-cased `Public` in an event name (marker stays lowercase-only)", () => {
      const ast = parse(`
slice "S" {
  event Account Made Public @Account
}
`);
      const evt = ast.slices[0].elements[0];
      expect(evt.name).toBe("Account Made Public");
      expect(evt.public).toBeUndefined();
      expect(evt.context).toBe("Account");
    });

    it("keeps a title-cased `Again` in a view name (marker stays lowercase-only)", () => {
      const ast = parse(`
slice "S" {
  view Backlog Again
}
`);
      const view = ast.slices[0].elements[0];
      expect(view.name).toBe("Backlog Again");
      expect(view.again).toBeUndefined();
    });
  });

  it("strips `note` before the `from` clause without swallowing it", () => {
    const ast = parse(`
slice "S" {
  view Open Orders note "notes/open.md" from "Order Placed", "Order Updated"
}
`);
    expect(ast.slices[0].elements[0]).toMatchObject({
      name: "Open Orders",
      note: "notes/open.md",
      from: ["Order Placed", "Order Updated"],
    });
  });

  it("parses a multi-line `{ … }` field block with optional types", () => {
    const ast = parse(`
slice "S" {
  event Order Placed @Order {
    orderId
    total: Money
    items : List<LineItem>
  }
}
`);
    const el = ast.slices[0].elements[0];
    expect(el).toMatchObject({ name: "Order Placed", context: "Order" });
    expect(el.fields).toEqual([
      { name: "orderId" },
      { name: "total", type: "Money" },
      { name: "items", type: "List<LineItem>" },
    ]);
  });

  it("parses an inline `{ a, b: T }` field list", () => {
    const ast = parse(`slice "S" {\n  command Place Order { customerId, total: Money }\n}`);
    expect(ast.slices[0].elements[0]).toMatchObject({
      name: "Place Order",
      fields: [{ name: "customerId" }, { name: "total", type: "Money" }],
    });
  });

  it("allows a field block alongside note/from clauses", () => {
    const ast = parse(`
slice "S" {
  view Open Orders note "notes/o.md" from "Order Placed" {
    orderId
    status
  }
}
`);
    expect(ast.slices[0].elements[0]).toMatchObject({
      name: "Open Orders",
      note: "notes/o.md",
      from: ["Order Placed"],
      fields: [{ name: "orderId" }, { name: "status" }],
    });
  });

  it("parses clauses trailing an inline `{ … }` field block (MIL-65, MIL-74)", () => {
    const ast = parse(`
slice "S" {
  event Order Placed { orderId: UUID } issue "tax handling?"
  command Place Order { customerId } note "notes/place-order.md"
  view Open Orders { orderId } from "Order Placed"
  ui Catalog { itemCount } @Customer
}
`);
    const [evt, cmd, view, ui] = ast.slices[0].elements;
    expect(evt).toMatchObject({
      name: "Order Placed",
      issue: "tax handling?",
      fields: [{ name: "orderId", type: "UUID" }],
    });
    expect(cmd).toMatchObject({
      name: "Place Order",
      note: "notes/place-order.md",
      fields: [{ name: "customerId" }],
    });
    expect(view).toMatchObject({
      name: "Open Orders",
      from: ["Order Placed"],
      fields: [{ name: "orderId" }],
    });
    expect(ui).toMatchObject({
      name: "Catalog",
      persona: "Customer",
      fields: [{ name: "itemCount" }],
    });
  });

  it("parses clauses trailing a multi-line `{ … }` field block's closing line", () => {
    const ast = parse(`
slice "S" {
  event Order Placed {
    orderId
  } issue "tax handling?"
}
`);
    expect(ast.slices[0].elements[0]).toMatchObject({
      name: "Order Placed",
      issue: "tax handling?",
      fields: [{ name: "orderId" }],
    });
  });

  it("parses `divergence` trailing a `{ … }` field block, inline or multi-line", () => {
    const inline = parse(`
slice "S" {
  view Retired Things { productId } divergence "known idiom"
}
`);
    expect(inline.slices[0].elements[0]).toMatchObject({
      name: "Retired Things",
      divergence: "known idiom",
      fields: [{ name: "productId" }],
    });

    const multiLine = parse(`
slice "S" {
  view Retired Things {
    productId
  } divergence "known idiom"
}
`);
    expect(multiLine.slices[0].elements[0]).toMatchObject({
      name: "Retired Things",
      divergence: "known idiom",
      fields: [{ name: "productId" }],
    });
  });

  it("rejects unrecognized trailing text after a `{ … }` field block instead of silently dropping it", () => {
    expect(() =>
      parse(`slice "S" {\n  command Place Order { customerId } bogus clause\n}`),
    ).toThrow(/unrecognized trailing text/);
  });

  it("rejects an unclosed field block", () => {
    expect(() => parse(`slice "S" {\n  event E {\n    a`)).toThrow(
      /field block .* missing a closing/,
    );
  });

  it("ignores comments and blank lines", () => {
    const ast = parse(`
# a comment
model "C"   # trailing comment

slice "X" { # open
  command Do Thing
}
`);
    expect(ast.name).toBe("C");
    expect(ast.slices[0].elements[0].name).toBe("Do Thing");
  });

  it("parses explicit arrows", () => {
    const ast = parse(`arrow Open Orders -> Product Catalog`);
    expect(ast.arrows[0]).toMatchObject({
      from: "Open Orders",
      to: "Product Catalog",
    });
  });

  it("rejects an unclosed slice", () => {
    expect(() => parse(`slice "X" {\n  command A`)).toThrow(ParseError);
  });

  it("rejects an @tag on a command", () => {
    expect(() => parse(`slice "X" {\n  command Do @Nope\n}`)).toThrow(ParseError);
  });

  describe("multi-word `@Tag` (persona/context)", () => {
    it("parses a multi-word persona tag on a ui", () => {
      const ast = parse(`slice "S" {\n  ui Order Approval @Support Admin\n}`);
      expect(ast.slices[0].elements[0]).toMatchObject({
        name: "Order Approval",
        persona: "Support Admin",
      });
    });

    it("parses a multi-word context tag on an event", () => {
      const ast = parse(`slice "S" {\n  event Shadow Created @Company Aggregate\n}`);
      expect(ast.slices[0].elements[0]).toMatchObject({
        name: "Shadow Created",
        context: "Company Aggregate",
      });
    });

    it("parses a multi-word tag before a trailing `public` on an event", () => {
      const ast = parse(`slice "S" {\n  event Order Placed @Billing Team public\n}`);
      expect(ast.slices[0].elements[0]).toMatchObject({
        name: "Order Placed",
        context: "Billing Team",
        public: true,
      });
    });

    it("parses a `public` clause before a multi-word tag on an event", () => {
      const ast = parse(`slice "S" {\n  event Order Placed public @Billing Team\n}`);
      expect(ast.slices[0].elements[0]).toMatchObject({
        name: "Order Placed",
        context: "Billing Team",
        public: true,
      });
    });

    it("still parses a single-word tag exactly as before", () => {
      const ast = parse(`slice "S" {\n  ui Catalog @Customer\n}`);
      expect(ast.slices[0].elements[0]).toMatchObject({ name: "Catalog", persona: "Customer" });
    });
  });

  describe("slice `source` clause (MIL-69)", () => {
    it("parses a `source` clause on the slice header and keeps it out of the name", () => {
      const ast = parse(`
slice "Checkout" source "https://linear.app/team/issue/MIL-60" {
  command Submit Order
}
`);
      expect(ast.slices[0]).toMatchObject({
        name: "Checkout",
        source: "https://linear.app/team/issue/MIL-60",
      });
    });

    it("leaves `source` undefined when absent", () => {
      const ast = parse(`slice "S" {\n  command Do Thing\n}`);
      expect(ast.slices[0].source).toBeUndefined();
    });

    it("does not false-match `source` appearing inside the slice name itself", () => {
      const ast = parse(`slice "Data Source" {\n  command Do Thing\n}`);
      expect(ast.slices[0].name).toBe("Data Source");
      expect(ast.slices[0].source).toBeUndefined();
    });

    it("parses `source` when it precedes the slice name", () => {
      const ast = parse(`slice source "https://linear.app/team/issue/MIL-61" "Checkout" {\n  command Submit Order\n}`);
      expect(ast.slices[0]).toMatchObject({
        name: "Checkout",
        source: "https://linear.app/team/issue/MIL-61",
      });
    });

    it("rejects a slice left with no name after `source` is stripped out", () => {
      expect(() => parse(`slice source "https://x" {\n  command Do Thing\n}`)).toThrow(
        /slice requires a name/,
      );
    });
  });

  describe("`type` declarations (MIL-64)", () => {
    it("parses a multi-line `type Name { … }` block", () => {
      const ast = parse(`
type QuoteAcceptedLine {
  lineId: UUID
  quantity: int
  discountIds: UUID[]
}
`);
      expect(ast.types).toHaveLength(1);
      expect(ast.types[0]).toMatchObject({
        name: "QuoteAcceptedLine",
        fields: [
          { name: "lineId", type: "UUID" },
          { name: "quantity", type: "int" },
          { name: "discountIds", type: "UUID[]" },
        ],
      });
    });

    it("parses an inline `type Name { a: T, b: U }` block", () => {
      const ast = parse(`type Money { amount: int, currency: String }`);
      expect(ast.types[0]).toMatchObject({
        name: "Money",
        fields: [
          { name: "amount", type: "int" },
          { name: "currency", type: "String" },
        ],
      });
    });

    it("parses a `type` block with no fields", () => {
      const ast = parse(`type Empty {}`);
      expect(ast.types[0]).toMatchObject({ name: "Empty", fields: [] });
    });

    it("rejects a `type` with no name", () => {
      expect(() => parse(`type { a: UUID }`)).toThrow(/type requires a name/);
    });

    it("rejects a `type` with no opening brace", () => {
      expect(() => parse(`type QuoteAcceptedLine`)).toThrow(
        /type must open a block with '\{'/,
      );
    });

    it("rejects an unclosed `type` block", () => {
      expect(() => parse(`type QuoteAcceptedLine {\n  lineId: UUID`)).toThrow(
        /type "QuoteAcceptedLine" is missing a closing/,
      );
    });

    it("rejects trailing text after an inline `type` block's closing brace", () => {
      expect(() => parse(`type Money { amount: int } bogus`)).toThrow(
        /unrecognized trailing text.*type declarations support no clauses/,
      );
    });

    it("rejects trailing text after a multi-line `type` block's closing brace", () => {
      expect(() =>
        parse(`type Money {\n  amount: int\n} bogus`),
      ).toThrow(/unrecognized trailing text.*type declarations support no clauses/);
    });

    it("rejects `type` used inside a slice", () => {
      expect(() =>
        parse(`slice "S" {\n  type Money { amount: int }\n}`),
      ).toThrow(/not valid inside a slice/);
    });

    it("preserves document order across multiple `type` declarations", () => {
      const ast = parse(`
type Money { amount: int }
type Address { line1: String }
`);
      expect(ast.types.map((t) => t.name)).toEqual(["Money", "Address"]);
    });

    it("lets a field elsewhere reference a declared type by name, bare or as an array", () => {
      const ast = parse(`
type QuoteAcceptedLine { lineId: UUID }
slice "S" {
  event Quote Accepted {
    lines: QuoteAcceptedLine[]
    winner: QuoteAcceptedLine
  }
}
`);
      expect(ast.slices[0].elements[0].fields).toEqual([
        { name: "lines", type: "QuoteAcceptedLine[]" },
        { name: "winner", type: "QuoteAcceptedLine" },
      ]);
    });
  });

  describe("`scalar Name: base` declarations (GH #477)", () => {
    it("parses a bare `scalar Name: base` line", () => {
      const ast = parse(`scalar OrderId: uuid`);
      expect(ast.scalars).toHaveLength(1);
      expect(ast.scalars[0]).toMatchObject({ name: "OrderId", base: "uuid" });
    });

    it("preserves document order across multiple `scalar` declarations", () => {
      const ast = parse(`
scalar OrderId: uuid
scalar Sku: string
`);
      expect(ast.scalars.map((s) => s.name)).toEqual(["OrderId", "Sku"]);
      expect(ast.scalars.map((s) => s.base)).toEqual(["uuid", "string"]);
    });

    it("trims whitespace around the name and base", () => {
      const ast = parse(`scalar   OrderId  :   uuid  `);
      expect(ast.scalars[0]).toMatchObject({ name: "OrderId", base: "uuid" });
    });

    it("rejects a `scalar` with no ':'", () => {
      expect(() => parse(`scalar OrderId uuid`)).toThrow(/scalar must name a base type after ':'/);
    });

    it("rejects a `scalar` with no name before ':'", () => {
      expect(() => parse(`scalar : uuid`)).toThrow(/scalar requires a name/);
    });

    it("rejects a `scalar` with no base after ':'", () => {
      expect(() => parse(`scalar OrderId:`)).toThrow(/scalar "OrderId" requires a base type after ':'/);
    });

    it("rejects `scalar` used inside a slice", () => {
      expect(() => parse(`slice "S" {\n  scalar OrderId: uuid\n}`)).toThrow(/not valid inside a slice/);
    });

    it("lets a field elsewhere reference a declared scalar by name, bare or as an array", () => {
      const ast = parse(`
scalar OrderId: uuid
slice "S" {
  event Order Placed {
    orderId: OrderId
    relatedIds: OrderId[]
  }
}
`);
      expect(ast.slices[0].elements[0].fields).toEqual([
        { name: "orderId", type: "OrderId" },
        { name: "relatedIds", type: "OrderId[]" },
      ]);
    });
  });

  describe("`enum Name { member, ... }` declarations (GH #478)", () => {
    it("parses the one-line inline form, bare identifiers, declaration order preserved", () => {
      const ast = parse(`enum OrderStatus { placed, shipped }`);
      expect(ast.enums).toHaveLength(1);
      expect(ast.enums[0]).toMatchObject({ name: "OrderStatus", members: ["placed", "shipped"] });
    });

    it("parses quoted string members alongside bare ones, unquoted in the AST", () => {
      const ast = parse(`enum OrderStatus { "out-of-stock", "in stock", shipped }`);
      expect(ast.enums[0].members).toEqual(["out-of-stock", "in stock", "shipped"]);
    });

    it("parses a multi-line block, one member per line, no comma required between lines", () => {
      const ast = parse(`
enum OrderStatus {
  placed
  shipped
  "out-of-stock"
}
`);
      expect(ast.enums[0].members).toEqual(["placed", "shipped", "out-of-stock"]);
    });

    it("parses a multi-line block with comma-separated members on one line too", () => {
      const ast = parse(`
enum OrderStatus {
  placed, shipped
  "out-of-stock"
}
`);
      expect(ast.enums[0].members).toEqual(["placed", "shipped", "out-of-stock"]);
    });

    it("preserves document order across multiple `enum` declarations", () => {
      const ast = parse(`
enum OrderStatus { placed, shipped }
enum PaymentStatus { pending, paid }
`);
      expect(ast.enums.map((e) => e.name)).toEqual(["OrderStatus", "PaymentStatus"]);
    });

    it("parses a declared-but-empty enum permissively (house-style error lives in em validate, not the parser)", () => {
      const ast = parse(`enum Empty {}`);
      expect(ast.enums[0]).toMatchObject({ name: "Empty", members: [] });
    });

    it("rejects an `enum` with no '{'", () => {
      expect(() => parse(`enum OrderStatus placed, shipped`)).toThrow(/enum must open a block with '\{'/);
    });

    it("rejects an `enum` with no name before '{'", () => {
      expect(() => parse(`enum { placed }`)).toThrow(/enum requires a name/);
    });

    it("rejects trailing text after the one-line block's closing '}'", () => {
      expect(() => parse(`enum OrderStatus { placed } public`)).toThrow(
        /enum declarations support no clauses/,
      );
    });

    it("rejects trailing text after a multi-line block's closing '}'", () => {
      expect(() =>
        parse(`enum OrderStatus {\n  placed\n} public`),
      ).toThrow(/enum declarations support no clauses/);
    });

    it("rejects an unterminated `enum` block", () => {
      expect(() => parse(`enum OrderStatus {\n  placed`)).toThrow(/enum "OrderStatus" is missing a closing '\}'/);
    });

    it("rejects `enum` used inside a slice", () => {
      expect(() => parse(`slice "S" {\n  enum OrderStatus { placed }\n}`)).toThrow(/not valid inside a slice/);
    });

    it("lets a field elsewhere reference a declared enum by name, bare or as an array", () => {
      const ast = parse(`
enum OrderStatus { placed, shipped }
slice "S" {
  event Order Placed {
    status: OrderStatus
    history: OrderStatus[]
  }
}
`);
      expect(ast.slices[0].elements[0].fields).toEqual([
        { name: "status", type: "OrderStatus" },
        { name: "history", type: "OrderStatus[]" },
      ]);
    });
  });

  describe("quoted string literals: braces and escapes (MIL-122)", () => {
    it("treats a REST path-template `{param}` inside `issue` as literal text, not a field block", () => {
      const ast = parse(`
slice "S" {
  command DoIt issue "PUT v3/widgets/{widgetId}/suspend"
  event Done @Foo
}
`);
      expect(ast.slices[0].elements[0]).toMatchObject({
        name: "DoIt",
        issue: "PUT v3/widgets/{widgetId}/suspend",
      });
    });

    it("treats `{param}` as literal inside `note`, `divergence`, `from`, and `source` too", () => {
      const ast = parse(`
slice "S" source "https://api.example.com/{tenant}/checkout" {
  view Widget note "notes/{id}.md" divergence "was {legacy}, now stable" from "PUT /widgets/{id}"
}
`);
      expect(ast.slices[0].source).toBe("https://api.example.com/{tenant}/checkout");
      expect(ast.slices[0].elements[0]).toMatchObject({
        name: "Widget",
        note: "notes/{id}.md",
        divergence: "was {legacy}, now stable",
        from: ["PUT /widgets/{id}"],
      });
    });

    it("still opens a real field block right after a quoted clause containing `{`", () => {
      const ast = parse(`
slice "S" {
  command DoIt issue "PUT /{id}" { widgetId: UUID }
}
`);
      expect(ast.slices[0].elements[0]).toMatchObject({
        name: "DoIt",
        issue: "PUT /{id}",
        fields: [{ name: "widgetId", type: "UUID" }],
      });
    });

    it("treats `{name}` in a slice header and a `type` header as literal, not a block opener", () => {
      const ast = parse(`
slice "Suspend {widget}" {
  command Do Thing
}
type "Weird {Name}" { amount: int }
`);
      expect(ast.slices[0].name).toBe("Suspend {widget}");
      expect(ast.types[0].name).toBe("Weird {Name}");
    });

    it("decodes an escaped `\\\"` inside a quoted clause as a literal quote", () => {
      const ast = parse(`slice "S" {\n  command DoIt issue "size is 5\\" or larger"\n}`);
      expect(ast.slices[0].elements[0].issue).toBe('size is 5" or larger');
    });

    it("decodes an escaped `\\\\` inside a quoted clause as a literal backslash", () => {
      const ast = parse(`slice "S" {\n  command DoIt note "C:\\\\paths\\\\work"\n}`);
      expect(ast.slices[0].elements[0].note).toBe("C:\\paths\\work");
    });

    it("decodes escaped quotes in a `from` list and in a slice/type name", () => {
      const ast = parse(`
slice "The \\"Big\\" Slice" {
  view V from "Event \\"A\\"", "Event B"
}
`);
      expect(ast.slices[0].name).toBe('The "Big" Slice');
      expect(ast.slices[0].elements[0].from).toEqual(['Event "A"', "Event B"]);
    });

    it("leaves a stray, unescaped `\"` inside plain free-text names working as before", () => {
      const ast = parse(`slice "S" {\n  ui 5" Tablet Screen\n}`);
      expect(ast.slices[0].elements[0].name).toBe('5" Tablet Screen');
    });

    it("reports an unterminated string literal in an `issue` clause with the real cause", () => {
      expect(() =>
        parse(`slice "S" {\n  command DoIt issue "PUT /widgets/{id}/suspend\n}`),
      ).toThrow(/unterminated string literal in 'issue' clause/);
    });

    it("reports an unterminated string literal in a `from` clause with the real cause", () => {
      expect(() =>
        parse(`slice "S" {\n  view V from "Order Placed\n}`),
      ).toThrow(/unterminated string literal in 'from' clause/);
    });

    it("reports an unterminated string literal in a slice's `source` clause with the real cause", () => {
      expect(() =>
        parse(`slice "S" source "https://x {\n  command Do Thing\n}`),
      ).toThrow(/unterminated string literal in 'source' clause/);
    });

    it("does not let a stray, unpaired quote in free text swallow real syntax after it (regression)", () => {
      // A bare `"` with no partner (an inch mark, a scare quote) isn't a string
      // opener — it must not hide a real field block, clause, or comment that
      // follows it later on the same line.
      const ast = parse(`
slice "S" {
  command Fix 24" Monitor { orderId }
}
`);
      expect(ast.slices[0].elements[0]).toMatchObject({
        name: 'Fix 24" Monitor',
        fields: [{ name: "orderId" }],
      });
    });

    it("does not let a stray, unpaired quote hide a trailing comment (regression)", () => {
      const ast = parse(`slice "S" {\n  command Fix 24" Monitor # trailing comment\n}`);
      expect(ast.slices[0].elements[0].name).toBe('Fix 24" Monitor');
    });

    it("never hangs on a quoted string whose content ends in a trailing lone backslash (regression)", () => {
      // `\` as the very last character before end-of-line has nothing left to
      // escape — must still be treated as unterminated, not spin forever.
      expect(() => parse('slice "Foo\\')).toThrow(ParseError);
      expect(() =>
        parse('slice "S" {\n  view V from "Order Placed\\\n}'),
      ).toThrow(/unterminated string literal in 'from' clause/);
    });

    it("does not let two independently-stray quotes pair with each other and hide real syntax between them (regression)", () => {
      // Two individually-unpaired `"` (inch marks, here) used to be treated as a
      // matching pair, silently hiding a real `{ … }` field block between them.
      // A quote only opens a span when it's grammar-anchored (start of a
      // name/clause value, or a `from`-list item) — an inch mark is neither, so
      // this is a real, visible parse error instead of silent data loss.
      expect(() =>
        parse(`slice "S" {\n  ui Compare 24" { should this open? } vs 32" Monitor\n}`),
      ).toThrow(/unrecognized trailing text after '\{ … \}' block/);
    });

    it("still treats a `{` inside a second (or later) quoted `from` list item as literal", () => {
      // The comma before a from-list item's opening quote is itself a valid
      // anchor, so `{Updated}` in the second item stays literal even though it
      // isn't immediately after the `from` keyword.
      const ast = parse(`
slice "S" {
  view Widget from "Order Placed", "Order {Updated}"
}
`);
      expect(ast.slices[0].elements[0].from).toEqual(["Order Placed", "Order {Updated}"]);
    });
  });

  describe("`tag` clause (MIL-66)", () => {
    it("parses an inline identity tag on a typed field", () => {
      const ast = parse(`
slice "S" {
  event Price Designated {
    priceId: UUID tag
    productId: UUID
  }
}
`);
      const fields = ast.slices[0].elements[0].fields;
      expect(fields).toEqual([
        { name: "priceId", type: "UUID", tag: true },
        { name: "productId", type: "UUID" },
      ]);
    });

    it("parses an inline identity tag on a typeless field", () => {
      const ast = parse(`slice "S" {\n  event Price Designated {\n    priceId tag\n  }\n}`);
      expect(ast.slices[0].elements[0].fields).toEqual([{ name: "priceId", tag: true }]);
    });

    it("parses an inline identity tag on an inline (single-line) field block", () => {
      const ast = parse(`slice "S" {\n  event Price Designated { priceId: UUID tag, productId: UUID }\n}`);
      expect(ast.slices[0].elements[0].fields).toEqual([
        { name: "priceId", type: "UUID", tag: true },
        { name: "productId", type: "UUID" },
      ]);
    });

    it("treats a field whose entire text is just `tag` as a field NAMED tag, not a clause", () => {
      const ast = parse(`slice "S" {\n  event E {\n    tag\n  }\n}`);
      expect(ast.slices[0].elements[0].fields).toEqual([{ name: "tag" }]);
    });

    it("leaves `field.tag` undefined when no inline tag clause is present", () => {
      const ast = parse(`slice "S" {\n  event E {\n    priceId: UUID\n  }\n}`);
      expect(ast.slices[0].elements[0].fields![0].tag).toBeUndefined();
    });

    it("rejects an inline field `tag` clause on a command, view, ui, and `type` block", () => {
      expect(() => parse(`slice "S" {\n  command Do Thing {\n    orderId: UUID tag\n  }\n}`)).toThrow(
        /`tag` is only valid on an event field/,
      );
      expect(() => parse(`slice "S" {\n  view Open Orders from "Order Placed" {\n    orderId: UUID tag\n  }\n}`)).toThrow(
        /`tag` is only valid on an event field/,
      );
      expect(() => parse(`slice "S" {\n  ui Catalog @Customer {\n    itemId: UUID tag\n  }\n}`)).toThrow(
        /`tag` is only valid on an event field/,
      );
      expect(() => parse(`type Money {\n  amount: int tag\n}`)).toThrow(
        /`tag` is only valid on an event field/,
      );
    });

    it("parses a composite tag as a trailing clause on the event's header line (no field block)", () => {
      const ast = parse(`slice "S" {\n  event Price Designated tag productCurrency from productId, currency\n}`);
      expect(ast.slices[0].elements[0]).toMatchObject({
        name: "Price Designated",
        tags: [{ key: "productCurrency", kind: "composite", fields: ["productId", "currency"] }],
      });
    });

    it("parses a composite tag trailing an inline `{ … }` field block", () => {
      const ast = parse(
        `slice "S" {\n  event Price Designated { productId: UUID, currency: string } tag productCurrency from productId, currency\n}`,
      );
      const evt = ast.slices[0].elements[0];
      expect(evt.tags).toEqual([{ key: "productCurrency", kind: "composite", fields: ["productId", "currency"], line: evt.line }]);
    });

    it("parses a composite tag trailing a multi-line `{ … }` block's closing `}` line", () => {
      const ast = parse(`
slice "S" {
  event Price Designated {
    productId: UUID
    currency: string
  } tag productCurrency from productId, currency
}
`);
      expect(ast.slices[0].elements[0].tags).toMatchObject([
        { key: "productCurrency", kind: "composite", fields: ["productId", "currency"] },
      ]);
    });

    it("parses the canonical standalone `tag ... from ...` line following a closed event block", () => {
      const ast = parse(`
slice "S" {
  event StandaloneSellingPriceDesignated {
    priceId: UUID tag
    productId: UUID
    currency: string
  }
  tag productCurrency from productId, currency
}
`);
      const evt = ast.slices[0].elements[0];
      expect(evt.fields).toEqual([
        { name: "priceId", type: "UUID", tag: true },
        { name: "productId", type: "UUID" },
        { name: "currency", type: "string" },
      ]);
      expect(evt.tags).toEqual([
        { key: "productCurrency", kind: "composite", fields: ["productId", "currency"], line: evt.tags![0].line },
      ]);
    });

    it("parses an `external` tag clause, trailing and standalone, with its description never parsed", () => {
      const trailing = parse(
        `slice "S" {\n  event Rule Triple Recorded tag productRuleTriple external "hash of kind+source+target, order-independent — dedup check"\n}`,
      );
      expect(trailing.slices[0].elements[0].tags).toMatchObject([
        {
          key: "productRuleTriple",
          kind: "external",
          description: "hash of kind+source+target, order-independent — dedup check",
        },
      ]);

      const standalone = parse(`
slice "S" {
  event Rule Triple Recorded
  tag productRuleTriple external "hash of kind+source+target"
}
`);
      expect(standalone.slices[0].elements[0].tags).toMatchObject([
        { key: "productRuleTriple", kind: "external", description: "hash of kind+source+target" },
      ]);
    });

    it("lets an `external` description safely contain `#`, `{`, `}` (lexer QUOTE_OPENER_KEYWORDS gotcha)", () => {
      const ast = parse(
        `slice "S" {\n  event E { a: UUID } tag t external "PUT /widgets/{id} #not-a-comment"\n}`,
      );
      expect(ast.slices[0].elements[0].tags).toMatchObject([
        { key: "t", kind: "external", description: "PUT /widgets/{id} #not-a-comment" },
      ]);
      // the field block itself is unaffected — proves the trailing `{`/`}`/`#` were consumed
      // as part of the quoted description, not mistaken for a second field block or a comment.
      expect(ast.slices[0].elements[0].fields).toEqual([{ name: "a", type: "UUID" }]);
    });

    it("accumulates multiple element-level tag clauses, in declaration order", () => {
      const ast = parse(`
slice "S" {
  event Price Designated {
    productId: UUID
    currency: string
  }
  tag productCurrency from productId, currency
  tag productRuleTriple external "dedup hash"
}
`);
      expect(ast.slices[0].elements[0].tags).toMatchObject([
        { key: "productCurrency", kind: "composite", fields: ["productId", "currency"] },
        { key: "productRuleTriple", kind: "external", description: "dedup hash" },
      ]);
    });

    it("combines an inline identity field tag with an element-level composite tag on one event", () => {
      const ast = parse(`
slice "S" {
  event Price Designated {
    priceId: UUID tag
    productId: UUID
    currency: string
  }
  tag productCurrency from productId, currency
}
`);
      const evt = ast.slices[0].elements[0];
      expect(evt.fields!.find((f) => f.name === "priceId")!.tag).toBe(true);
      expect(evt.tags).toMatchObject([{ key: "productCurrency", kind: "composite", fields: ["productId", "currency"] }]);
    });

    it("rejects an element-level `tag` clause on a non-event kind, trailing form", () => {
      expect(() => parse(`slice "S" {\n  command Do Thing tag t from a, b\n}`)).toThrow(
        /`tag` is only valid on event/,
      );
      expect(() =>
        parse(`slice "S" {\n  view Open Orders from "Order Placed" tag t external "x"\n}`),
      ).toThrow(/`tag` is only valid on event/);
    });

    it("rejects a standalone `tag` line following a non-event element", () => {
      expect(() =>
        parse(`slice "S" {\n  command Do Thing\n  tag t from a, b\n}`),
      ).toThrow(/standalone `tag` line must follow an event/);
    });

    it("rejects a standalone `tag` line with no preceding element in the slice", () => {
      expect(() => parse(`slice "S" {\n  tag t from a, b\n}`)).toThrow(
        /standalone `tag` line must follow an event/,
      );
    });

    it("requires a composite tag to name at least 2 fields", () => {
      expect(() => parse(`slice "S" {\n  event E tag t from onlyOne\n}`)).toThrow(
        /composite tag needs at least 2 fields/,
      );
    });

    it("does not let the unquoted composite `from` list collide with the quoted view/reaction `from` clause", () => {
      // The general `from "..."` regex requires a quote right after `from`; the composite tag's
      // field list never has one, so it must never be mistaken for that clause (which would
      // otherwise throw "`from` is only valid on view or a reaction").
      const ast = parse(`slice "S" {\n  event E tag productCurrency from productId, currency\n}`);
      expect(ast.slices[0].elements[0].tags).toMatchObject([
        { key: "productCurrency", kind: "composite", fields: ["productId", "currency"] },
      ]);
    });

    it("lets a composite tag's field list stop before a trailing `public`/`@Context`, leaving those to their own clauses", () => {
      const ast = parse(`slice "S" {\n  event E tag productCurrency from productId, currency public @Pricing\n}`);
      const evt = ast.slices[0].elements[0];
      expect(evt.tags).toMatchObject([
        { key: "productCurrency", kind: "composite", fields: ["productId", "currency"] },
      ]);
      expect(evt.public).toBe(true);
      expect(evt.context).toBe("Pricing");
    });

    it("keeps a title-cased `Tag` in a free-text event name out of clause parsing (MIL-82-style)", () => {
      const ast = parse(`slice "S" {\n  event Tag Removed\n}`);
      expect(ast.slices[0].elements[0].name).toBe("Tag Removed");
      expect(ast.slices[0].elements[0].tags).toBeUndefined();
    });

    it("does not mistake the words `tag`/`external` inside a quoted `note`/`issue` string for clause syntax", () => {
      const ast = parse(
        `slice "S" {\n  event E note "see tag external docs" issue "is tag external here?"\n}`,
      );
      const evt = ast.slices[0].elements[0];
      expect(evt.note).toBe("see tag external docs");
      expect(evt.issue).toBe("is tag external here?");
      expect(evt.tags).toBeUndefined();
    });

    it("leaves `tags` undefined on an event with no tag clauses at all", () => {
      const ast = parse(`slice "S" {\n  event Order Placed\n}`);
      expect(ast.slices[0].elements[0].tags).toBeUndefined();
    });

    describe("standalone element-level tag line written INSIDE an open field block", () => {
      it("rejects a composite `tag ... from ...` line inside an event's own open field block", () => {
        expect(() =>
          parse(`
slice "S" {
  event Designated {
    priceId: UUID tag
    tag productCurrency from productId, currency
  }
}
`),
        ).toThrow(/belongs after the event's closing '}'/);
      });

      it("rejects an external `tag ... external \"...\"` line inside an event's own open field block", () => {
        expect(() =>
          parse(`
slice "S" {
  event Designated {
    priceId: UUID
    tag productRuleTriple external "dedup hash"
  }
}
`),
        ).toThrow(/belongs after the event's closing '}'/);
      });

      it("rejects a `tag ... from ...` line inside an open COMMAND field block (events-only)", () => {
        expect(() =>
          parse(`
slice "S" {
  command Do Thing {
    orderId: UUID
    tag orderKey from orderId, customerId
  }
}
`),
        ).toThrow(/`tag` is only valid on event/);
      });

      it("rejects a `tag ... from ...` line inside an open `type` block (events-only)", () => {
        expect(() =>
          parse(`
type Money {
  amount: int
  tag moneyKey from amount, currency
}
`),
        ).toThrow(/`tag` is only valid on event/);
      });

      it("still parses a field literally named `tag` inside an open block, undisturbed", () => {
        const ast = parse(`
slice "S" {
  event E {
    productId: UUID
    tag
  }
}
`);
        expect(ast.slices[0].elements[0].fields).toEqual([
          { name: "productId", type: "UUID" },
          { name: "tag" },
        ]);
      });

      it("still parses a field named `tag` with a type inside an open block, undisturbed", () => {
        const ast = parse(`
slice "S" {
  event E {
    productId: UUID
    tag: UUID
  }
}
`);
        expect(ast.slices[0].elements[0].fields).toEqual([
          { name: "productId", type: "UUID" },
          { name: "tag", type: "UUID" },
        ]);
      });
    });

    describe("composite/external tag key must be a bare identifier (MIL-66 hardening)", () => {
      it("rejects a quoted composite tag key", () => {
        expect(() => parse(`slice "S" {\n  event E tag "quoted" from a, b\n}`)).toThrow(
          /tag.*clause's key must be a bare identifier/,
        );
      });

      it("rejects a punctuated composite tag key", () => {
        expect(() => parse(`slice "S" {\n  event E tag pro-duct from a, b\n}`)).toThrow(
          /tag.*clause's key must be a bare identifier/,
        );
      });

      it("still parses a valid underscored composite tag key", () => {
        const ast = parse(`slice "S" {\n  event E tag product_currency from a, b\n}`);
        expect(ast.slices[0].elements[0].tags).toMatchObject([
          { key: "product_currency", kind: "composite", fields: ["a", "b"] },
        ]);
      });
    });
  });

  describe("`renamed from` clause (MIL-68)", () => {
    describe("element-level", () => {
      it("parses the canonical example: renamed-from list, then @Context, then a field block, all on the header line", () => {
        const ast = parse(`
slice "S" {
  event PaymentRecorded renamed from "PaymentRegistered" @Payment {
    paymentId: UUID
  }
}
`);
        const evt = ast.slices[0].elements[0];
        expect(evt).toMatchObject({
          name: "PaymentRecorded",
          renamedFrom: ["PaymentRegistered"],
          context: "Payment",
        });
        expect(evt.fields).toEqual([{ name: "paymentId", type: "UUID" }]);
      });

      it("parses a two-item renamed-from list followed by @Context (non-greedy, hazard 2)", () => {
        const ast = parse(
          `slice "S" {\n  event PaymentRecorded renamed from "PaymentRegistered", "PaymentCreated" @Payment\n}`,
        );
        expect(ast.slices[0].elements[0]).toMatchObject({
          name: "PaymentRecorded",
          renamedFrom: ["PaymentRegistered", "PaymentCreated"],
          context: "Payment",
        });
      });

      it("parses renamed-from combined with `public` (either as trailing text after the list)", () => {
        const ast = parse(
          `slice "S" {\n  event PaymentRecorded renamed from "PaymentRegistered" public @Payment\n}`,
        );
        const evt = ast.slices[0].elements[0];
        expect(evt.renamedFrom).toEqual(["PaymentRegistered"]);
        expect(evt.public).toBe(true);
        expect(evt.context).toBe("Payment");
      });

      it("parses an element-level renamed-from clause on a command", () => {
        const ast = parse(
          `slice "S" {\n  command PlaceOrder renamed from "SubmitOrder"\n}`,
        );
        expect(ast.slices[0].elements[0]).toMatchObject({
          name: "PlaceOrder",
          renamedFrom: ["SubmitOrder"],
        });
      });

      it("rejects an element-level renamed-from clause on view, ui, and an automation kind", () => {
        expect(() =>
          parse(`slice "S" {\n  view V renamed from "Old" from "Some Event"\n}`),
        ).toThrow(/`renamed from` is only valid on event or command/);
        expect(() =>
          parse(`slice "S" {\n  ui Screen renamed from "Old" @Customer\n}`),
        ).toThrow(/`renamed from` is only valid on event or command/);
        expect(() =>
          parse(`slice "S" {\n  automation A renamed from "Old" from "Some View"\n}`),
        ).toThrow(/`renamed from` is only valid on event or command/);
      });

      it("still parses a view's normal `from` clause when the word \"renamed\" appears inside its quoted items", () => {
        const ast = parse(`
slice "S" {
  view V from "Order Renamed", "Something Renamed Again"
}
`);
        expect(ast.slices[0].elements[0].from).toEqual([
          "Order Renamed",
          "Something Renamed Again",
        ]);
        expect((ast.slices[0].elements[0] as any).renamedFrom).toBeUndefined();
      });

      it("treats a `{`/`}`/`#` inside a renamed-from item's quotes as literal, including in a second list item (comma-anchor)", () => {
        const ast = parse(
          `slice "S" {\n  event E renamed from "Old {legacy} #1", "Older {v0} #0" @Ctx\n}`,
        );
        expect(ast.slices[0].elements[0].renamedFrom).toEqual([
          "Old {legacy} #1",
          "Older {v0} #0",
        ]);
      });

      it("keeps a title-cased `Renamed` in a free-text event name out of clause parsing (MIL-82-style)", () => {
        const ast = parse(`slice "S" {\n  event Payment Renamed\n}`);
        expect(ast.slices[0].elements[0].name).toBe("Payment Renamed");
        expect(ast.slices[0].elements[0].renamedFrom).toBeUndefined();
      });

      it("does not mistake the word \"renamed\" inside a quoted `note`/`issue` string for clause syntax", () => {
        const ast = parse(
          `slice "S" {\n  event E note "renamed from the old system" issue "was this renamed from something?"\n}`,
        );
        const evt = ast.slices[0].elements[0];
        expect(evt.note).toBe("renamed from the old system");
        expect(evt.issue).toBe("was this renamed from something?");
        expect(evt.renamedFrom).toBeUndefined();
      });

      it("leaves `renamedFrom` undefined on an event/command with no renamed-from clause", () => {
        const ast = parse(`slice "S" {\n  event Order Placed\n  command Place Order\n}`);
        expect(ast.slices[0].elements[0].renamedFrom).toBeUndefined();
        expect(ast.slices[0].elements[1].renamedFrom).toBeUndefined();
      });

      it("reports an unterminated string literal in a `renamed from` clause with the real cause", () => {
        expect(() =>
          parse(`slice "S" {\n  event E renamed from "Old\n}`),
        ).toThrow(/unterminated string literal in 'renamed from' clause/);
      });
    });

    describe("field-level", () => {
      it("parses a renamed-from clause trailing a typed field", () => {
        const ast = parse(`
slice "S" {
  event PaymentRecorded {
    paymentId: UUID
    amountCents: long renamed from "amount"
  }
}
`);
        expect(ast.slices[0].elements[0].fields).toEqual([
          { name: "paymentId", type: "UUID" },
          { name: "amountCents", type: "long", renamedFrom: ["amount"] },
        ]);
      });

      it("parses a renamed-from clause trailing a typeless field", () => {
        const ast = parse(`slice "S" {\n  event E {\n    total renamed from "amount"\n  }\n}`);
        expect(ast.slices[0].elements[0].fields).toEqual([
          { name: "total", renamedFrom: ["amount"] },
        ]);
      });

      it("parses a field-level renamed-from clause on a command field", () => {
        const ast = parse(
          `slice "S" {\n  command Do Thing {\n    orderId: UUID renamed from "id"\n  }\n}`,
        );
        expect(ast.slices[0].elements[0].fields).toEqual([
          { name: "orderId", type: "UUID", renamedFrom: ["id"] },
        ]);
      });

      it("rejects a field-level renamed-from clause on view, ui, an automation kind, and a `type` block", () => {
        expect(() =>
          parse(`slice "S" {\n  view Open Orders from "Order Placed" {\n    orderId: UUID renamed from "id"\n  }\n}`),
        ).toThrow(/`renamed from` is only valid on an event or command field/);
        expect(() =>
          parse(`slice "S" {\n  ui Catalog @Customer {\n    itemId: UUID renamed from "id"\n  }\n}`),
        ).toThrow(/`renamed from` is only valid on an event or command field/);
        expect(() =>
          parse(`slice "S" {\n  automation A {\n    itemId: UUID renamed from "id"\n  }\n}`),
        ).toThrow(/`renamed from` is only valid on an event or command field/);
        expect(() => parse(`type Money {\n  amount: int renamed from "cents"\n}`)).toThrow(
          /`renamed from` is only valid on an event or command field/,
        );
      });

      it("treats a field whose entire text is just \"renamed\" as a field NAMED renamed, not a clause", () => {
        const ast = parse(`slice "S" {\n  event E {\n    renamed\n  }\n}`);
        expect(ast.slices[0].elements[0].fields).toEqual([{ name: "renamed" }]);
      });

      it("combines `tag` and `renamed from` on one field, in either order", () => {
        const first = parse(
          `slice "S" {\n  event E {\n    paymentId: UUID renamed from "id" tag\n  }\n}`,
        );
        expect(first.slices[0].elements[0].fields).toEqual([
          { name: "paymentId", type: "UUID", tag: true, renamedFrom: ["id"] },
        ]);

        const second = parse(
          `slice "S" {\n  event E {\n    paymentId: UUID tag renamed from "id"\n  }\n}`,
        );
        expect(second.slices[0].elements[0].fields).toEqual([
          { name: "paymentId", type: "UUID", tag: true, renamedFrom: ["id"] },
        ]);
      });

      it("combines `tag` and a MULTI-ITEM `renamed from` list on one field, in either order (the gap that let the phantom-field blocker through)", () => {
        const first = parse(
          `slice "S" {\n  event E {\n    paymentId: UUID renamed from "id", "pid" tag\n  }\n}`,
        );
        expect(first.slices[0].elements[0].fields).toEqual([
          { name: "paymentId", type: "UUID", tag: true, renamedFrom: ["id", "pid"] },
        ]);

        const second = parse(
          `slice "S" {\n  event E {\n    paymentId: UUID tag renamed from "id", "pid"\n  }\n}`,
        );
        expect(second.slices[0].elements[0].fields).toEqual([
          { name: "paymentId", type: "UUID", tag: true, renamedFrom: ["id", "pid"] },
        ]);
      });

      it("BLOCKER: a multi-item `renamed from` list followed by trailing `tag` text is one field, not a phantom second field", () => {
        // `{ paymentId: UUID renamed from "id", "pid" tag }` used to silently parse as field
        // `paymentId` with `renamedFrom: ["id"]` PLUS a fabricated field `pid` with `tag: true` —
        // a phantom identity tag with no diagnostic. The continuation fragment (`"pid" tag`)
        // must fold in WHOLE, not just the bare quoted string.
        const ast = parse(
          `slice "S" {\n  event PaymentRecorded { paymentId: UUID renamed from "id", "pid" tag }\n}`,
        );
        expect(ast.slices[0].elements[0].fields).toEqual([
          { name: "paymentId", type: "UUID", renamedFrom: ["id", "pid"], tag: true },
        ]);
      });

      it("BLOCKER (multi-line block line): the same trailing-`tag`-after-list fragment is one field on a single line inside an open block", () => {
        const ast = parse(`
slice "S" {
  event PaymentRecorded {
    paymentId: UUID renamed from "id", "pid" tag
  }
}
`);
        expect(ast.slices[0].elements[0].fields).toEqual([
          { name: "paymentId", type: "UUID", renamedFrom: ["id", "pid"], tag: true },
        ]);
      });

      it("still parses a quoted-name field WITH a type after a renamed-from field as two separate fields (colon escape hatch), field list variant", () => {
        const ast = parse(
          `slice "S" {\n  event E { a renamed from "A", "B": UUID }\n}`,
        );
        expect(ast.slices[0].elements[0].fields).toEqual([
          { name: "a", renamedFrom: ["A"] },
          { name: "B", type: "UUID" },
        ]);
      });

      it("errors when `tag` trails a renamed-from continuation fragment on a COMMAND field (tag is events-only)", () => {
        expect(() =>
          parse(`slice "S" {\n  command Do Thing {\n    x renamed from "a", "b" tag\n  }\n}`),
        ).toThrow(/`tag` is only valid on an event field/);
      });

      it("resolves the ambiguous inline case (a bare quoted field name right after a renamed-from field) as a list continuation", () => {
        const ast = parse(
          `slice "S" {\n  event E { a: X renamed from "A", "B", c: Y }\n}`,
        );
        expect(ast.slices[0].elements[0].fields).toEqual([
          { name: "a", type: "X", renamedFrom: ["A", "B"] },
          { name: "c", type: "Y" },
        ]);
      });

      it("parses a quoted-name field WITH a type after a renamed-from field as two separate fields (escape hatch)", () => {
        const ast = parse(
          `slice "S" {\n  event E { a: X renamed from "A", "B": Type, c: Y }\n}`,
        );
        expect(ast.slices[0].elements[0].fields).toEqual([
          { name: "a", type: "X", renamedFrom: ["A"] },
          { name: "B", type: "Type" },
          { name: "c", type: "Y" },
        ]);
      });

      it("leaves a multi-line field block unaffected: a renamed-from field and a following quoted-name field on their own lines both parse independently", () => {
        const ast = parse(`
slice "S" {
  event E {
    a: X renamed from "A"
    "B"
  }
}
`);
        expect(ast.slices[0].elements[0].fields).toEqual([
          { name: "a", type: "X", renamedFrom: ["A"] },
          { name: "B" },
        ]);
      });

      it("parses a three-item renamed-from list across two top-level commas", () => {
        const ast = parse(
          `slice "S" {\n  event E { a: X renamed from "A", "B", "C" }\n}`,
        );
        expect(ast.slices[0].elements[0].fields).toEqual([
          { name: "a", type: "X", renamedFrom: ["A", "B", "C"] },
        ]);
      });

      it("does not let two independently-stray quotes in a field list pair with each other and swallow the comma between them (MIL-122-style, hazard 5)", () => {
        // Two individually-unpaired `"` (inch marks) used to be treated as a matching pair by
        // `splitTopLevel`, silently swallowing the comma between them and merging what should
        // be two fields into one. Neither quote is grammar-anchored (not after a keyword, not
        // after a comma), so each stays a literal character and the comma between them splits
        // normally.
        const ast = parse(`slice "S" {\n  event E { size24: 24", size32: 32" }\n}`);
        expect(ast.slices[0].elements[0].fields).toEqual([
          { name: "size24", type: '24"' },
          { name: "size32", type: '32"' },
        ]);
      });
    });
  });

  describe("`assigned` clause (MIL-148)", () => {
    it("parses a trailing `assigned` clause on a typed event field", () => {
      const ast = parse(`
slice "S" {
  event Order Placed {
    orderId
    placedAt: Instant assigned
  }
}
`);
      expect(ast.slices[0].elements[0].fields).toEqual([
        { name: "orderId" },
        { name: "placedAt", type: "Instant", assigned: true },
      ]);
    });

    it("parses a trailing `assigned` clause on a typeless event field", () => {
      const ast = parse(`slice "S" {\n  event Order Placed {\n    orderId assigned\n  }\n}`);
      expect(ast.slices[0].elements[0].fields).toEqual([{ name: "orderId", assigned: true }]);
    });

    it("treats a field whose entire text is just `assigned` as a field NAMED assigned, not a clause", () => {
      const ast = parse(`slice "S" {\n  event E {\n    assigned\n  }\n}`);
      expect(ast.slices[0].elements[0].fields).toEqual([{ name: "assigned" }]);
    });

    it("leaves `field.assigned` undefined when no trailing assigned clause is present", () => {
      const ast = parse(`slice "S" {\n  event E {\n    orderId: UUID\n  }\n}`);
      expect(ast.slices[0].elements[0].fields![0].assigned).toBeUndefined();
    });

    it("rejects an `assigned` clause on a command, view, ui, and `type` block", () => {
      expect(() => parse(`slice "S" {\n  command Do Thing {\n    orderId: UUID assigned\n  }\n}`)).toThrow(
        /`assigned` is only valid on an event field/,
      );
      expect(() => parse(`slice "S" {\n  view Open Orders from "Order Placed" {\n    orderId: UUID assigned\n  }\n}`)).toThrow(
        /`assigned` is only valid on an event field/,
      );
      expect(() => parse(`slice "S" {\n  ui Catalog @Customer {\n    itemId: UUID assigned\n  }\n}`)).toThrow(
        /`assigned` is only valid on an event field/,
      );
      expect(() => parse(`type Money {\n  amount: int assigned\n}`)).toThrow(
        /`assigned` is only valid on an event field/,
      );
    });

    it("composes with `tag` and `renamed from` in any order", () => {
      const orderA = parse(
        `slice "S" {\n  event PaymentRecorded { paymentId: UUID renamed from "id" tag assigned }\n}`,
      );
      const orderB = parse(
        `slice "S" {\n  event PaymentRecorded { paymentId: UUID assigned tag renamed from "id" }\n}`,
      );
      const expected = [{ name: "paymentId", type: "UUID", renamedFrom: ["id"], tag: true, assigned: true }];
      expect(orderA.slices[0].elements[0].fields).toEqual(expected);
      expect(orderB.slices[0].elements[0].fields).toEqual(expected);
    });
  });

  describe("`derived` clause (MIL-200)", () => {
    it("parses a bare trailing `derived` clause on a typed view field", () => {
      const ast = parse(`
slice "S" {
  view Room Catalog from "Room Booked" {
    roomId: UUID
    position: Integer derived
  }
}
`);
      expect(ast.slices[0].elements[0].fields).toEqual([
        { name: "roomId", type: "UUID" },
        { name: "position", type: "Integer", derived: true },
      ]);
    });

    it("parses a bare trailing `derived` clause on a typeless view field", () => {
      const ast = parse(`slice "S" {\n  view V {\n    position derived\n  }\n}`);
      expect(ast.slices[0].elements[0].fields).toEqual([{ name: "position", derived: true }]);
    });

    it("parses a traced `derived from \"Event A\", \"Event B\"` clause, single and multi-item", () => {
      const one = parse(
        `slice "S" {\n  view V from "Room Booked" {\n    status: String derived from "Room Booked"\n  }\n}`,
      );
      expect(one.slices[0].elements[0].fields).toEqual([
        { name: "status", type: "String", derived: true, derivedFrom: ["Room Booked"] },
      ]);

      const two = parse(
        `slice "S" {\n  view V from "Room Booked" {\n    status: String derived from "Room Booked", "Room Delisted"\n  }\n}`,
      );
      expect(two.slices[0].elements[0].fields).toEqual([
        { name: "status", type: "String", derived: true, derivedFrom: ["Room Booked", "Room Delisted"] },
      ]);
    });

    it("extracts the two-word `derived from` form before the bare `derived` check, same discipline as `renamed from` vs. `from`", () => {
      // If the bare-form regex ran first and somehow matched inside the traced clause's own
      // text, `derivedFrom` would be lost. It isn't: both forms coexist correctly across many
      // fields on one line, quote-continuation commas included.
      const ast = parse(
        `slice "S" {\n  view V from "A", "B" {\n    x: String derived from "A", "B"\n    y: String derived\n  }\n}`,
      );
      expect(ast.slices[0].elements[0].fields).toEqual([
        { name: "x", type: "String", derived: true, derivedFrom: ["A", "B"] },
        { name: "y", type: "String", derived: true },
      ]);
    });

    it("treats a field whose entire text is just `derived` as a field NAMED derived, not a clause", () => {
      const ast = parse(`slice "S" {\n  view V {\n    derived\n  }\n}`);
      expect(ast.slices[0].elements[0].fields).toEqual([{ name: "derived" }]);
    });

    it("leaves `field.derived`/`field.derivedFrom` undefined when no trailing derived clause is present", () => {
      const ast = parse(`slice "S" {\n  view V {\n    roomId: UUID\n  }\n}`);
      expect(ast.slices[0].elements[0].fields![0].derived).toBeUndefined();
      expect(ast.slices[0].elements[0].fields![0].derivedFrom).toBeUndefined();
    });

    it("rejects a `derived` clause on a command, event, and ui", () => {
      expect(() => parse(`slice "S" {\n  command Do Thing {\n    total: Money derived\n  }\n}`)).toThrow(
        /`derived` is only valid on a view field/,
      );
      expect(() => parse(`slice "S" {\n  event E {\n    total: Money derived\n  }\n}`)).toThrow(
        /`derived` is only valid on a view field/,
      );
      expect(() => parse(`slice "S" {\n  ui Catalog @Customer {\n    total: Money derived\n  }\n}`)).toThrow(
        /`derived` is only valid on a view field/,
      );
    });

    it("rejects a traced `derived from` clause on a command, event, and ui", () => {
      expect(() =>
        parse(`slice "S" {\n  command Do Thing {\n    total: Money derived from "Order Placed"\n  }\n}`),
      ).toThrow(/`derived from` is only valid on a view field/);
      expect(() =>
        parse(`slice "S" {\n  event E {\n    total: Money derived from "Order Placed"\n  }\n}`),
      ).toThrow(/`derived from` is only valid on a view field/);
    });

    it("accepts bare `derived` and traced `derived from` on a `type` field (GH #382)", () => {
      const ast = parse(
        `type Loan {\n  id: string\n  created: string derived\n  updated: string derived from "Loan Renewed", "Loan Returned"\n}`,
      );
      const fields = ast.types[0].fields;
      expect(fields[0].derived).toBeUndefined();
      expect(fields[1]).toMatchObject({ name: "created", type: "string", derived: true });
      expect(fields[1].derivedFrom).toBeUndefined();
      expect(fields[2]).toMatchObject({ name: "updated", derived: true, derivedFrom: ["Loan Renewed", "Loan Returned"] });
    });

    it("accepts `derived` on an inline `type { ... }` field list (GH #382)", () => {
      const ast = parse(`type Loan { id: string, created: string derived from "Loan Opened" }`);
      expect(ast.types[0].fields[1]).toMatchObject({ name: "created", derived: true, derivedFrom: ["Loan Opened"] });
    });
  });
});
// MIL-235: `consumes <modelKey>:<kind>.<slug>[, …]` on translation; `owner "…"` on the header.
describe("consumes clause (MIL-235)", () => {
  const el = (line: string) => parse(`slice "S" {\n  ${line}\n}`).slices[0].elements[0];
  const KIND_ERROR =
    "line 2: `consumes` is only valid on translation — only a boundary-crossing reaction binds to another model's public surface";

  it("parses one ref and a comma list on a translation, leaving the name clean", () => {
    expect(el("translation Order Intake consumes checkout:event.order-submitted")).toMatchObject({
      kind: "translation",
      name: "Order Intake",
      consumes: ["checkout:event.order-submitted"],
    });
    expect(el("translation Intake consumes checkout:event.order-submitted, billing:view.open-invoices").consumes).toEqual([
      "checkout:event.order-submitted",
      "billing:view.open-invoices",
    ]);
    expect(el("translation Intake").consumes).toBeUndefined();
  });

  it("is extracted before `from` (greedy to EOL) and works on either side of it, and before a field block", () => {
    expect(el('translation Intake from "Feed" consumes checkout:event.order-submitted')).toMatchObject({
      name: "Intake",
      from: ["Feed"],
      consumes: ["checkout:event.order-submitted"],
    });
    expect(el('translation Intake consumes checkout:event.order-submitted from "Feed"')).toMatchObject({
      name: "Intake",
      from: ["Feed"],
      consumes: ["checkout:event.order-submitted"],
    });
    expect(el("translation Intake consumes checkout:event.order-submitted { orderId: uuid }")).toMatchObject({
      name: "Intake",
      consumes: ["checkout:event.order-submitted"],
      fields: [{ name: "orderId", type: "uuid" }],
    });
    // Also legal trailing the closing brace, like every other element clause.
    expect(el("translation Intake { orderId: uuid } consumes checkout:event.order-submitted").consumes).toEqual([
      "checkout:event.order-submitted",
    ]);
  });

  it("admits a `~n` collision-suffixed model key and accumulates repeated clauses", () => {
    expect(el("translation Intake consumes checkout~2:event.order-submitted").consumes).toEqual(["checkout~2:event.order-submitted"]);
    expect(el("translation Intake consumes a:event.x consumes b:view.y").consumes).toEqual(["a:event.x", "b:view.y"]);
  });

  it.each([
    ["automation", "automation Sweep consumes checkout:event.order-submitted"],
    ["processor", "processor Charge consumes checkout:event.order-submitted"],
    ["saga", "saga Flow consumes checkout:event.order-submitted"],
    ["view", "view Orders consumes checkout:event.order-submitted"],
    ["event", "event Thing Done consumes checkout:event.order-submitted"],
    ["command", "command Do consumes checkout:event.order-submitted"],
    ["ui", "ui Screen consumes checkout:event.order-submitted"],
  ])("refuses `consumes` on %s with the exact ParseError", (_kind, line) => {
    expect(() => el(line)).toThrow(KIND_ERROR);
  });

  it("refuses a malformed ref (command kind, slice segment, missing kind) with an exact message", () => {
    const malformed = (ref: string) =>
      `line 2: malformed \`consumes\` ref '${ref}' — expected <modelKey>:<kind>.<slug> with kind event or view, ` +
      "comma-separated (e.g. `consumes checkout:event.order-submitted`)";
    expect(() => el("translation Intake consumes checkout:command.submit-order")).toThrow(malformed("checkout:command.submit-order"));
    expect(() => el("translation Intake consumes checkout:checkout/event.order-submitted")).toThrow(
      malformed("checkout:checkout/event.order-submitted"),
    );
    expect(() => el("translation Intake consumes checkout:order-submitted")).toThrow(malformed("checkout:order-submitted"));
    // A malformed ref on another kind still reports the kind error first.
    expect(() => el("automation Sweep consumes checkout:command.x")).toThrow(KIND_ERROR);
  });

  it("leaves a plain word `consumes` in a free-text name alone (no colon = not a clause) — additive", () => {
    expect(el("automation Billing consumes credits")).toMatchObject({ name: "Billing consumes credits" });
    expect(el("automation Billing consumes credits").consumes).toBeUndefined();
  });
});

describe("model header owner (MIL-235)", () => {
  it("parses one or more quoted owners after a quoted name, as written", () => {
    const ast = parse(`model "Checkout" owner "Storefront team", "@org/payments"\n`);
    expect(ast.name).toBe("Checkout");
    expect(ast.owner).toEqual(["Storefront team", "@org/payments"]);
    expect(parse(`model Checkout owner "Storefront team"\n`)).toMatchObject({ name: "Checkout", owner: ["Storefront team"] });
  });

  it("is [] with no clause, and a quoted name containing the word is never split", () => {
    expect(parse(`model "Checkout"\n`).owner).toEqual([]);
    expect(parse(`slice "S" {\n  command Do\n}\n`).owner).toEqual([]);
    expect(parse(`model "Owner Portal"\n`)).toMatchObject({ name: "Owner Portal", owner: [] });
    expect(parse(`model "Big owner "\n`)).toMatchObject({ name: "Big owner ", owner: [] });
  });

  it("refuses an empty owner and trailing junk with exact messages", () => {
    expect(() => parse(`model "X" owner ""\n`)).toThrow("line 1: `owner` needs a non-empty team name in every quoted entry");
    expect(() => parse(`model "X" owner "A" extra\n`)).toThrow("line 1: unrecognized text after the `owner` clause: 'extra'");
  });
});

// GH #611: `namespace "Name"` on the header sets the contract's TypeSpec namespace.
describe("model header namespace (GH #611)", () => {
  it("parses one quoted namespace after a quoted or an unquoted name, as written", () => {
    expect(parse(`model "Operations" namespace "OperationsApi"\n`)).toMatchObject({ name: "Operations", namespace: "OperationsApi", owner: [] });
    expect(parse(`model Operations namespace "OperationsApi"\n`)).toMatchObject({ name: "Operations", namespace: "OperationsApi" });
    expect(parse(`model "Operations" namespace "Acme.Operations"\n`).namespace).toBe("Acme.Operations");
    expect(parse(`model "Operations" namespace "_ops_2"\n`).namespace).toBe("_ops_2");
    // Kept as written, never re-cased; TypeSpec is case-sensitive, so `Model` is not the keyword.
    expect(parse(`model "Operations" namespace "operationsApi.Model"\n`).namespace).toBe("operationsApi.Model");
  });

  it("works with `owner` in either order, for a quoted and an unquoted name", () => {
    const want = { name: "Operations", owner: ["@acme/ops", "@acme/sre"], namespace: "OperationsApi" };
    expect(parse(`model "Operations" owner "@acme/ops", "@acme/sre" namespace "OperationsApi"\n`)).toMatchObject(want);
    expect(parse(`model "Operations" namespace "OperationsApi" owner "@acme/ops", "@acme/sre"\n`)).toMatchObject(want);
    expect(parse(`model Operations owner "@acme/ops", "@acme/sre" namespace "OperationsApi"\n`)).toMatchObject(want);
    expect(parse(`model Operations namespace "OperationsApi" owner "@acme/ops", "@acme/sre"\n`)).toMatchObject(want);
    // An owner whose own text ends in the clause word is still one owner, not a namespace clause.
    expect(parse(`model "Operations" owner "the namespace " namespace "OperationsApi"\n`)).toMatchObject({
      owner: ["the namespace"],
      namespace: "OperationsApi",
    });
  });

  it("is null with no clause, and a quoted name containing the word is never split", () => {
    expect(parse(`model "Operations"\n`).namespace).toBeNull();
    expect(parse(`slice "S" {\n  command Do\n}\n`).namespace).toBeNull();
    expect(parse(`model "Operations" owner "@acme/ops"\n`).namespace).toBeNull();
    expect(parse(`model "Namespace Tools"\n`)).toMatchObject({ name: "Namespace Tools", namespace: null });
    expect(parse(`model "Big namespace "\n`)).toMatchObject({ name: "Big namespace ", namespace: null });
    expect(parse(`model "A namespace "B" thing"\n`).namespace).toBeNull();
    // The bare word with no quoted value after it is part of an unquoted name.
    expect(parse(`model Shared namespace\n`)).toMatchObject({ name: "Shared namespace", namespace: null });
    // Case-sensitive, like `owner`.
    expect(parse(`model Shared Namespace "X"\n`).namespace).toBeNull();
  });

  it("refuses a value that is not a TypeSpec namespace name, with exact messages", () => {
    const shape =
      "a TypeSpec namespace name: identifiers of letters, digits and `_` (not starting with a digit), " +
      'joined by dots, e.g. `namespace "OperationsApi"` or `namespace "Acme.Operations"`';
    const notAName = (v: string) => `line 1: \`namespace "${v}"\` is not ${shape}`;
    expect(() => parse(`model "X" namespace ""\n`)).toThrow(`line 1: \`namespace\` needs ${shape}`);
    expect(() => parse(`model "X" namespace "  "\n`)).toThrow(`line 1: \`namespace\` needs ${shape}`);
    for (const bad of ["Operations Api", "operations-api", "2Fast", "Acme..Operations", ".Acme", "Acme.", "Acme.2x", "Opérations", "A$B"]) {
      expect(() => parse(`model "X" namespace "${bad}"\n`), bad).toThrow(notAName(bad));
    }
    expect(() => parse(`model "X" namespace "model"\n`)).toThrow(
      'line 1: `namespace "model"` uses `model`, a word TypeSpec reserves — pick another name (TypeSpec is case-sensitive, so `Model` is fine)',
    );
    expect(() => parse(`model "X" namespace "Acme.interface"\n`)).toThrow("uses `interface`, a word TypeSpec reserves");
  });

  it("refuses two names, a repeated clause and trailing junk", () => {
    expect(() => parse(`model "X" namespace "A", "B"\n`)).toThrow("line 1: `namespace` takes one name — a model's contract has one namespace");
    expect(() => parse(`model "X" namespace "A" namespace "B"\n`)).toThrow(
      `line 1: unrecognized text after the \`namespace\` clause: 'namespace "B"'`,
    );
    expect(() => parse(`model "X" namespace "A" extra\n`)).toThrow("line 1: unrecognized text after the `namespace` clause: 'extra'");
    expect(() => parse(`model "X" namespace "A" owner "B" extra\n`)).toThrow("line 1: unrecognized text after the `owner` clause: 'extra'");
    expect(() => parse(`model "X" namespace "A\n`)).toThrow("line 1: unterminated string literal in 'namespace' clause");
  });
});

// GH #612: `api per-resource` on the header, and `resource <Context>` on a view.
describe("model header `api` clause and view `resource` clause (GH #612)", () => {
  const view = (line: string) => parse(`slice "S" {\n  ${line}\n}\n`).slices[0].elements[0];

  it("parses `api per-resource` after a quoted or an unquoted name, in any order with the other clauses", () => {
    expect(parse(`model "Shop" api per-resource\n`)).toMatchObject({ name: "Shop", api: "per-resource", owner: [], namespace: null });
    expect(parse(`model Shop api per-resource\n`)).toMatchObject({ name: "Shop", api: "per-resource" });
    const want = { name: "Shop", owner: ["@acme/shop"], namespace: "ShopApi", api: "per-resource" };
    for (const clauses of [
      `owner "@acme/shop" namespace "ShopApi" api per-resource`,
      `owner "@acme/shop" api per-resource namespace "ShopApi"`,
      `api per-resource owner "@acme/shop" namespace "ShopApi"`,
      `namespace "ShopApi" api per-resource owner "@acme/shop"`,
    ]) {
      expect(parse(`model "Shop" ${clauses}\n`), clauses).toMatchObject(want);
      expect(parse(`model Shop ${clauses}\n`), clauses).toMatchObject(want);
    }
  });

  it("leaves `api` null without the clause, and never splits a name that only contains the word", () => {
    expect(parse(`model "Shop"\n`).api).toBeNull();
    expect(parse(`slice "S" {\n  command Do\n}\n`).api).toBeNull();
    expect(parse(`model "Public api"\n`)).toMatchObject({ name: "Public api", api: null });
    expect(parse(`model "Shop api per-resource"\n`)).toMatchObject({ name: "Shop api per-resource", api: null });
    // After an unquoted name, only `api per-…` is a clause.
    expect(parse(`model Payments api gateway\n`)).toMatchObject({ name: "Payments api gateway", api: null });
    expect(parse(`model Public api\n`)).toMatchObject({ name: "Public api", api: null });
    expect(parse(`model Payments api gateway owner "@acme/pay"\n`)).toMatchObject({ name: "Payments api gateway", owner: ["@acme/pay"], api: null });
    // Case-sensitive, like `owner` and `namespace`.
    expect(parse(`model Shop Api per-resource\n`)).toMatchObject({ name: "Shop Api per-resource", api: null });
  });

  it("refuses an unknown value, a missing value and a repeat, with exact messages", () => {
    const unknown = (v: string) => `line 1: unknown \`api\` value '${v}' — the only one is \`per-resource\` (\`model "Name" api per-resource\`)`;
    expect(() => parse(`model "Shop" api per-context\n`)).toThrow(unknown("per-context"));
    expect(() => parse(`model "Shop" api flat\n`)).toThrow(unknown("flat"));
    expect(() => parse(`model "Shop" owner "@acme/shop" api Per-Resource\n`)).toThrow(unknown("Per-Resource"));
    expect(() => parse(`model Shop api per-resourse\n`)).toThrow(unknown("per-resourse"));
    expect(() => parse(`model "Shop" api\n`)).toThrow('line 1: `api` needs a value — the only one is `per-resource` (`model "Name" api per-resource`)');
    expect(() => parse(`model "Shop" api per-resource api per-resource\n`)).toThrow(
      "line 1: unrecognized text after the `api` clause: 'api per-resource'",
    );
    expect(() => parse(`model "Shop" api per-resource extra\n`)).toThrow("line 1: unrecognized text after the `api` clause: 'extra'");
  });

  it("reads a view's `resource` clause, bare or quoted, wherever a clause may stand", () => {
    expect(view(`view Ledger resource Billing`)).toMatchObject({ name: "Ledger", resource: "Billing" });
    expect(view(`view Ledger resource "Order Management"`)).toMatchObject({ name: "Ledger", resource: "Order Management" });
    expect(view(`view Ledger from "Invoice Raised" resource Billing`)).toMatchObject({ name: "Ledger", from: ["Invoice Raised"], resource: "Billing" });
    expect(view(`view Ledger resource Billing from "Invoice Raised", "Order Submitted"`)).toMatchObject({
      name: "Ledger",
      from: ["Invoice Raised", "Order Submitted"],
      resource: "Billing",
    });
    expect(view(`view Ledger resource Billing public from "Invoice Raised" updates from "Invoice Voided"`)).toMatchObject({
      name: "Ledger",
      public: true,
      from: ["Invoice Raised", "Invoice Voided"],
      updatesFrom: ["Invoice Voided"],
      resource: "Billing",
    });
    expect(view(`view Ledger public resource "Order Management" from "Invoice Raised" { total: decimal }`)).toMatchObject({
      name: "Ledger",
      public: true,
      resource: "Order Management",
    });
    expect(view(`view Ledger from "Invoice Raised" { total: decimal } resource Billing`)).toMatchObject({ name: "Ledger", resource: "Billing" });
    expect(view(`view Ledger resource Billing again`)).toMatchObject({ name: "Ledger", again: true, resource: "Billing" });
    expect(view(`view Ledger`).resource).toBeUndefined();
  });

  it("keeps the word in a name where it is not a clause, and refuses the quoted form off a view", () => {
    // Title case is a name; so is the bare word with nothing after it, or mid-name.
    expect(view(`view Resource Usage`)).toMatchObject({ name: "Resource Usage" });
    expect(view(`view Resource Usage`).resource).toBeUndefined();
    expect(view(`view Shared resource`)).toMatchObject({ name: "Shared resource" });
    expect(view(`view Shared resource pool usage`)).toMatchObject({ name: "Shared resource pool usage" });
    // On another kind the bare words are always the name.
    expect(view(`event Released resource lock`)).toMatchObject({ kind: "event", name: "Released resource lock" });
    expect(view(`command Free resource pool`)).toMatchObject({ kind: "command", name: "Free resource pool" });
    expect(() => view(`command Submit Order resource "Orders"`)).toThrow(
      "line 2: `resource` is only valid on view — a command's resource is always its own context",
    );
    expect(() => view(`view Ledger resource ""`)).toThrow("line 2: `resource` needs a context name");
    expect(() => view(`view Ledger resource "Billing`)).toThrow("line 2: unterminated string literal in 'resource' clause");
  });
});

// MIL-265: first-class invariants — a standalone `invariant` line after a command or event.
describe("standalone `invariant` line (MIL-265)", () => {
  const PLACEMENT = "`invariant` is only valid after a command or event — a rule guards the decision that records a fact";
  const SHAPE = "`invariant` expects an ID like INV-ORD-1, optionally followed by a quoted rule";

  it("attaches to the preceding command or event, in declaration order, with an optional rule", () => {
    const ast = parse(
      `slice "S" {\n  command Place Order { total: Money }\n  invariant INV-ORD-1 "Order total must be positive"\n` +
        `  invariant INV-ORD-2\n  event Order Placed\n  tag order external "x"\n  invariant INV-ORD-3 "Placed \\"once\\""\n}`,
    );
    const [command, event] = ast.slices[0].elements;
    expect(command.invariants).toEqual([
      { id: "INV-ORD-1", rule: "Order total must be positive", line: 3 },
      { id: "INV-ORD-2", rule: null, line: 4 },
    ]);
    expect(event.invariants).toEqual([{ id: "INV-ORD-3", rule: 'Placed "once"', line: 7 }]);
  });

  it("keeps the ID verbatim — its shape is a validate check, not a parse error", () => {
    const ast = parse(`slice "S" {\n  command Do\n  invariant inv-1 ""\n}`);
    expect(ast.slices[0].elements[0].invariants).toEqual([{ id: "inv-1", rule: null, line: 3 }]);
  });

  it("leaves elements without an invariant line untouched", () => {
    const ast = parse(`slice "S" {\n  command Do\n  event Done\n}`);
    expect(ast.slices[0].elements.every((e) => e.invariants === undefined)).toBe(true);
  });

  it("refuses an invariant after a view, a ui, a reaction, or before any element", () => {
    expect(() => parse(`slice "S" {\n  view Orders\n  invariant INV-ORD-1\n}`)).toThrow(new ParseError(PLACEMENT, 3));
    expect(() => parse(`slice "S" {\n  ui Screen\n  invariant INV-ORD-1\n}`)).toThrow(new ParseError(PLACEMENT, 3));
    expect(() => parse(`slice "S" {\n  automation Policy\n  invariant INV-ORD-1\n}`)).toThrow(new ParseError(PLACEMENT, 3));
    expect(() => parse(`slice "S" {\n  invariant INV-ORD-1\n}`)).toThrow(new ParseError(PLACEMENT, 2));
  });

  it("refuses a malformed line", () => {
    for (const bad of ["invariant", `invariant "rule only"`, `invariant INV-ORD-1 rule`, `invariant INV-ORD-1 "a" "b"`]) {
      expect(() => parse(`slice "S" {\n  command Do\n  ${bad}\n}`)).toThrow(new ParseError(SHAPE, 3));
    }
    expect(() => parse(`slice "S" {\n  command Do\n  invariant INV-ORD-1 "open\n}`)).toThrow(
      new ParseError("unterminated string literal in 'invariant' rule", 3),
    );
  });

  it("refuses an invariant line inside a field block, but a field named `invariant …` still parses", () => {
    expect(() => parse(`slice "S" {\n  command Do {\n    a: int\n    invariant INV-ORD-1 "x"\n  }\n}`)).toThrow(
      new ParseError(
        "an `invariant` line belongs after the element's closing '}', not inside its field block — move this line below the '}'",
        4,
      ),
    );
    const ast = parse(`slice "S" {\n  command Do {\n    invariant check: Boolean\n  }\n}`);
    expect(ast.slices[0].elements[0].fields).toEqual([{ name: "invariant check", type: "Boolean" }]);
  });
});

describe("whitespace-separated inline fields (GH #245)", () => {
  const model = (body: string) => `slice "S" {\n  event E @C ${body}\n}`;

  it("rejects an inline block without commas, on the element's line, with the comma-fixed form", () => {
    try {
      parse(model("{ orderId: string  total: number }"));
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ParseError);
      expect((e as ParseError).line).toBe(2);
      expect((e as ParseError).message).toBe(
        'line 2: field "orderId" type `string  total: number` looks like two fields — inline fields are comma-separated: `{ orderId: string, total: number }`',
      );
    }
  });

  it("rejects the same slip on one line of a multi-line block, on that line", () => {
    try {
      parse(model("{\n    ok: string\n    orderId: string  total?: number\n  }"));
      expect.unreachable();
    } catch (e) {
      expect((e as ParseError).line).toBe(4);
      expect((e as ParseError).message).toMatch(/field "orderId" type `string {2}total\?: number` looks like two fields/);
    }
  });

  it("accepts the comma form", () => {
    const ast = parse(model("{ orderId: string, total: number }"));
    expect(ast.slices[0].elements[0].fields).toEqual([
      { name: "orderId", type: "string" },
      { name: "total", type: "number" },
    ]);
  });

  it("keeps space-bearing types and clauses working", () => {
    const ast = parse(
      `slice "S" {\n  event E @C { a: "refund" | "cancel", b: Name[], c: Map<string>, d: List<List<a>>, e: UUID tag, f?: text renamed from "g", h: x assigned }\n  view V from "E" { s: text derived from "E", t: int derived }\n}`,
    );
    const [e, v] = ast.slices[0].elements;
    expect(e.fields!.map((f) => [f.name, f.type])).toEqual([
      ["a", '"refund" | "cancel"'],
      ["b", "Name[]"],
      ["c", "Map<string>"],
      ["d", "List<List<a>>"],
      ["e", "UUID"],
      ["f", "text"],
      ["h", "x"],
    ]);
    expect(e.fields![4].tag).toBe(true);
    expect(e.fields![5].renamedFrom).toEqual(["g"]);
    expect(v.fields!.map((f) => f.derived)).toEqual([true, true]);
  });
});

// GH #249: the inline split is bracket-aware — a comma inside `<…>`, `[…]`, `(…)` or `{…}` belongs
// to the type, the same nesting rule the #245 second-field check already applies.
describe("commas inside generic / bracketed types in an inline field block (GH #249)", () => {
  const model = (body: string) => `slice "S" {\n  event E @C ${body}\n}`;
  const fieldsOf = (body: string) => parse(model(body)).slices[0].elements[0].fields!;

  it("the issue's repro: `Map<string, int>` stays one field", () => {
    expect(fieldsOf("{ prices: Map<string, int>, currency: string }")).toEqual([
      { name: "prices", type: "Map<string, int>" },
      { name: "currency", type: "string" },
    ]);
  });

  it("nested generics, tuples and parenthesised types; a braced type works one-per-line (an inline block still ends at its first `}`)", () => {
    expect(fieldsOf("{ a: Record<string, Array<[int, int]>>, b: (string, int), d: string }").map((f) => [f.name, f.type])).toEqual([
      ["a", "Record<string, Array<[int, int]>>"],
      ["b", "(string, int)"],
      ["d", "string"],
    ]);
    expect(fieldsOf("{\n    c: { x: int, y: int }\n    d: string\n  }").map((f) => [f.name, f.type])).toEqual([
      ["c", "{ x: int, y: int }"],
      ["d", "string"],
    ]);
  });

  it("a quoted, comma-bearing clause list after a generic type still splits correctly (quotes and brackets compose)", () => {
    const fields = parse(`slice "S" {\n  event E @C { prices: Map<string, int> renamed from "Old Prices", "Older Prices", currency: string }\n}`).slices[0].elements[0].fields!;
    expect(fields.map((f) => [f.name, f.type])).toEqual([
      ["prices", "Map<string, int>"],
      ["currency", "string"],
    ]);
    expect(fields[0].renamedFrom).toEqual(["Old Prices", "Older Prices"]);
  });

  it("a multi-line block is unaffected, and #245's whitespace slip is still caught beside a generic", () => {
    expect(fieldsOf("{\n    prices: Map<string, int>\n    currency: string\n  }").map((f) => f.type)).toEqual(["Map<string, int>", "string"]);
    expect(() => parse(model("{ prices: Map<string, int>  currency: string }"))).toThrow(/looks like two fields — inline fields are comma-separated: `\{ prices: Map<string, int>, currency: string \}`/);
  });

  it("a stray closer is ordinary text; an unclosed opener swallows the rest rather than half-splitting a type", () => {
    expect(fieldsOf("{ a: int>, b: int }").map((f) => [f.name, f.type])).toEqual([
      ["a", "int>"],
      ["b", "int"],
    ]);
    expect(fieldsOf("{ a: Map<string, b: int }").map((f) => [f.name, f.type])).toEqual([["a", "Map<string, b: int"]]);
  });
});
