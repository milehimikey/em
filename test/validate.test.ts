// SPDX-License-Identifier: MIT
// Coverage for the `issue "text"` red-note warning. (No dedicated validate.test.ts
// existed before this feature — other validate.ts rules are covered inline where
// they were introduced, e.g. test/forwardOnly.test.ts for the timeline laws.)
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validateInvariants } from "../src/catalog/invariantsValidate.js";
import { CANCEL_ORDER_DOC, invariantFixtureModel, PLACE_ORDER_DOC, writeInvariantFixture } from "./helpers/invariantFixture.js";
import { parse } from "../src/parser/parser.js";
import { normalize } from "../src/model/model.js";
import { validate, publicViewsWithoutInModelReader } from "../src/model/validate.js";
import { resolveLoopsToTarget } from "../src/model/edges.js";
import { computeRefs } from "../src/model/refs.js";
import { layout } from "../src/layout/grid.js";
import { LOOP_FIXTURE } from "./helpers/loopFixture.js";
import { DERIVED_FIXTURE } from "./helpers/derivedFixture.js";

const modelFrom = (src: string) => normalize(parse(src));
const diagsFor = (src: string) => {
  const model = modelFrom(src);
  return validate(model, layout(model), computeRefs(model));
};

describe("open `issue` warning", () => {
  it("emits a warning per element with an issue, at the element's line", () => {
    const diags = diagsFor(`
slice "S" {
  command Place Order issue "who validates the discount code?"
}
`);
    const issueDiags = diags.filter((d) => d.message.startsWith("open issue on"));
    expect(issueDiags).toHaveLength(1);
    expect(issueDiags[0]).toMatchObject({
      severity: "warning",
      message: 'open issue on "Place Order": who validates the discount code?',
      line: 3,
    });
  });

  it("emits one warning per issue when multiple elements carry one", () => {
    const diags = diagsFor(`
slice "S" {
  command Place Order issue "q1"
  event Order Placed @Order issue "q2"
}
`);
    const issueDiags = diags.filter((d) => d.message.startsWith("open issue on"));
    expect(issueDiags).toHaveLength(2);
    expect(issueDiags.map((d) => d.message)).toEqual([
      'open issue on "Place Order": q1',
      'open issue on "Order Placed": q2',
    ]);
  });

  it("emits no issue warning when no element has one", () => {
    const diags = diagsFor(`
slice "S" {
  command Place Order
  event Order Placed @Order
}
`);
    expect(diags.some((d) => d.message.startsWith("open issue on"))).toBe(false);
  });

  it("never blocks — issue diagnostics are warnings, not errors", () => {
    const diags = diagsFor(`slice "S" {\n  command Do Thing issue "unresolved"\n}`);
    expect(diags.every((d) => d.severity !== "error")).toBe(true);
  });

  it("normalize() copies `issue` from the AST onto the model element", () => {
    const model = modelFrom(`slice "S" {\n  event E issue "what triggers this?"\n}`);
    const el = model.byName.get("e")![0];
    expect(el.issue).toBe("what triggers this?");
  });

  it("leaves `issue` undefined on elements without one", () => {
    const model = modelFrom(`slice "S" {\n  event E\n}`);
    const el = model.byName.get("e")![0];
    expect(el.issue).toBeUndefined();
  });
});

describe("`divergence` — the accepted, resolved sibling of `issue`", () => {
  // The entire point of the annotation is that it stops re-firing on every run — a
  // warning here would defeat that, so this locks in the intentional asymmetry with
  // `issue` (which always warns). See src/model/validate.ts's comment next to the
  // `issue` warning block for why.
  it("emits NO diagnostic at all for an element with a divergence annotation", () => {
    const diags = diagsFor(`
slice "Emit" {
  ui Emit @Customer
  command Emit Thing
  event Thing Done
}
slice "S" {
  view Retired Things from "Thing Done" divergence "tracking token covers idempotency"
  ui Retired List @Customer
}
`);
    expect(diags).toEqual([]);
  });

  it("still emits no divergence-related diagnostic even alongside an open `issue` on the same element", () => {
    const diags = diagsFor(`
slice "Emit" {
  ui Emit @Customer
  command Emit Thing
  event Thing Done
}
slice "S" {
  view Retired Things from "Thing Done" issue "still true post-migration?" divergence "known idiom"
}
`);
    // Only the `issue` warning fires; nothing about `divergence` is ever reported.
    expect(diags.filter((d) => d.message.includes("divergence"))).toEqual([]);
    expect(diags.some((d) => d.message.startsWith("open issue on"))).toBe(true);
  });

  it("normalize() copies `divergence` from the AST onto the model element", () => {
    const model = modelFrom(`slice "S" {\n  event E divergence "known idiom"\n}`);
    const el = model.byName.get("e")![0];
    expect(el.divergence).toBe("known idiom");
  });

  it("leaves `divergence` undefined on elements without one", () => {
    const model = modelFrom(`slice "S" {\n  event E\n}`);
    const el = model.byName.get("e")![0];
    expect(el.divergence).toBeUndefined();
  });
});

describe("fields-completeness warnings", () => {
  const gapDiags = (src: string) =>
    diagsFor(src).filter(
      (d) => d.message.includes("has no source in") || d.message.includes("not provided by"),
    );

  it("view field with a matching source event field: no warning", () => {
    const src = `
slice "S" {
  command Place Order { orderId, total: Money }
  event Order Placed { orderId, total: Money }
}
slice "T" {
  view Open Orders from "Order Placed" {
    orderId
  }
}
`;
    expect(gapDiags(src)).toHaveLength(0);
  });

  it("view field with no matching source event field: warning", () => {
    const src = `
slice "S" {
  command Place Order { orderId }
  event Order Placed { orderId }
}
slice "T" {
  view Open Orders from "Order Placed" {
    orderId
    status
  }
}
`;
    const diags = gapDiags(src);
    expect(diags).toHaveLength(1);
    expect(diags[0]).toMatchObject({
      severity: "warning",
      message: 'view "Open Orders" field "status" has no source in "Order Placed"',
    });
  });

  it("event field not provided by the slice's command: warning", () => {
    const src = `
slice "S" {
  command Place Order { customerId }
  event Order Placed { customerId, total: Money }
}
`;
    const diags = gapDiags(src);
    expect(diags).toHaveLength(1);
    expect(diags[0]).toMatchObject({
      severity: "warning",
      message: 'event "Order Placed" field "total" not provided by command "Place Order"',
    });
  });

  it("event field covered by the slice's command: no warning", () => {
    const src = `
slice "S" {
  command Place Order { customerId, total: Money }
  event Order Placed { customerId, total: Money }
}
`;
    expect(gapDiags(src)).toHaveLength(0);
  });

  it("event field marked `assigned` (MIL-148): no warning even though it's absent from the command", () => {
    const src = `
slice "S" {
  command Place Order { customerId }
  event Order Placed { customerId, orderId assigned, placedAt: Instant assigned }
}
`;
    expect(gapDiags(src)).toHaveLength(0);
  });

  it("`assigned` narrows the event←command check only — the same field still traces to a view (MIL-148)", () => {
    const src = `
slice "S" {
  command Place Order { customerId }
  event Order Placed { customerId, orderId assigned }
}
slice "T" {
  view Open Orders from "Order Placed" {
    orderId
    status
  }
}
`;
    const diags = gapDiags(src);
    expect(diags).toHaveLength(1);
    expect(diags[0]).toMatchObject({
      severity: "warning",
      message: 'view "Open Orders" field "status" has no source in "Order Placed"',
    });
  });

  it("neither side declares fields: no warnings (both-sides-undeclared skip)", () => {
    const src = `
slice "S" {
  command Place Order
  event Order Placed
}
slice "T" {
  view Open Orders from "Order Placed"
}
`;
    expect(gapDiags(src)).toHaveLength(0);
  });

  it("only one side declares fields: skipped, not treated as a full gap", () => {
    const viewOnly = `
slice "S" {
  command Place Order
  event Order Placed
}
slice "T" {
  view Open Orders from "Order Placed" {
    orderId
    status
  }
}
`;
    expect(gapDiags(viewOnly)).toHaveLength(0);

    const eventOnly = `
slice "S" {
  command Place Order
  event Order Placed { orderId, total: Money }
}
`;
    expect(gapDiags(eventOnly)).toHaveLength(0);
  });

  it("unions fields across every instance of a same-named source event", () => {
    // "Order Placed" appears twice (once per slice, both feeding the same view via
    // separate `from` sources); the view field is only covered by the SECOND
    // instance's fields, so the union across both instances must still find it.
    const src = `
slice "S1" {
  command Place Order { orderId }
  event Order Placed { orderId }
}
slice "S2" {
  command Place Order { orderId, total: Money }
  event Order Placed { orderId, total: Money }
}
slice "T" {
  view Order Summary from "Order Placed" {
    orderId
    total
  }
}
`;
    expect(gapDiags(src)).toHaveLength(0);
  });

  it("`view X again` instances are checked independently — no spurious warnings when the later instance simply doesn't redeclare fields", () => {
    const src = `
context Inventory
slice "Receive" {
  command Receive Stock { sku, qty: Int }
  event Stock Received @Inventory { sku, qty: Int }
}
slice "Catalog" {
  view Availability from "Stock Received" {
    sku
    qty
  }
}
slice "Reserve" {
  command Reserve Stock { sku }
  event Stock Reserved @Inventory { sku }
}
slice "Catalog Updated" {
  view Availability again from "Stock Reserved"
}
`;
    // The first instance declares fields and is fully covered by "Stock Received".
    // The `again` instance declares no fields block of its own, so — per the
    // both-sides-declare gate applied per element instance — it is skipped
    // entirely rather than re-checked against "Stock Reserved" (which doesn't
    // carry `qty`).
    expect(gapDiags(src)).toHaveLength(0);
  });

  it("unions fields across multiple commands in a slice", () => {
    // `total` is only provided by the SECOND command; the union across both
    // commands must still cover it.
    const src = `
slice "S" {
  command Place Order { orderId }
  command Price Order { orderId, total: Money }
  event Order Priced { orderId, total: Money }
}
`;
    expect(gapDiags(src)).toHaveLength(0);
  });

  it("multi-command warning quotes each command name individually", () => {
    const src = `
slice "S" {
  command Place Order { orderId }
  command Price Order { orderId }
  event Order Priced { orderId, total: Money }
}
`;
    const diags = gapDiags(src);
    expect(diags).toHaveLength(1);
    expect(diags[0].message).toBe(
      'event "Order Priced" field "total" not provided by any of commands "Place Order", "Price Order"',
    );
  });

  it("matching is name-only — a type mismatch is not a gap", () => {
    // `total: Money` on the event vs `total: Int` on the command: types are
    // intentionally not compared, so this stays silent.
    const src = `
slice "S" {
  command Place Order { orderId, total: Int }
  event Order Placed { orderId, total: Money }
}
`;
    expect(gapDiags(src)).toHaveLength(0);
  });

  it("mixed source events (one declares fields, one doesn't): view check is skipped", () => {
    // "Order Shipped" never opted in to fields, so it may well provide
    // `shippedAt` — warning here would flag a legitimate field.
    const src = `
slice "S" {
  command Place Order { orderId }
  event Order Placed { orderId }
}
slice "T" {
  command Ship Order
  event Order Shipped
}
slice "U" {
  view Order History from "Order Placed", "Order Shipped" {
    orderId
    shippedAt
  }
}
`;
    expect(gapDiags(src)).toHaveLength(0);
  });

  it("mixed commands (one declares fields, one doesn't): event check is skipped", () => {
    // The fieldless "Import Order" may be the provider of `importedAt`.
    const src = `
slice "S" {
  command Place Order { orderId }
  command Import Order
  event Order Recorded { orderId, importedAt }
}
`;
    expect(gapDiags(src)).toHaveLength(0);
  });
});

describe("`derived` view fields (MIL-200)", () => {
  const gapDiags = (src: string) =>
    diagsFor(src).filter((d) => d.message.includes("has no source in"));
  const derivedFromDiags = (src: string) =>
    diagsFor(src).filter((d) => d.code === "derived-from-unresolved");

  it("a bare `derived` field is exempt from view-field-no-source", () => {
    const src = `
slice "S" {
  command Book Room { roomId }
  event Room Booked { roomId }
}
slice "T" {
  view Waitlist Queue from "Room Booked" {
    roomId
    position derived
  }
}
`;
    expect(gapDiags(src)).toHaveLength(0);
  });

  it("a traced `derived from` field naming an actual source is exempt, and raises no unresolved error", () => {
    const src = `
slice "S" {
  command Book Room { roomId }
  event Room Booked { roomId }
}
slice "U" {
  command Delist Room { roomId }
  event Room Delisted { roomId }
}
slice "T" {
  view Room Catalog from "Room Booked", "Room Delisted" {
    roomId
    availability: String derived from "Room Booked", "Room Delisted"
  }
}
`;
    expect(gapDiags(src)).toHaveLength(0);
    expect(derivedFromDiags(src)).toHaveLength(0);
  });

  it("a traced `derived from` field naming an event outside the view's actual sources errors (derived-from-unresolved)", () => {
    const src = `
slice "S" {
  command Book Room { roomId }
  event Room Booked { roomId }
}
slice "T" {
  view Room Catalog from "Room Booked" {
    roomId
    availability: String derived from "Room Booked", "Room Vanished"
  }
}
`;
    const diags = derivedFromDiags(src);
    expect(diags).toHaveLength(1);
    expect(diags[0]).toMatchObject({
      severity: "error",
      message:
        'view "Room Catalog" field "availability" is derived from unknown event "Room Vanished" — ' +
        'its actual sources are "Room Booked"',
    });
  });

  it("an undeclared derived computed field (no `derived` marker) still warns view-field-no-source — the exemption is the marker, not the field's meaning", () => {
    const src = `
slice "S" {
  command Book Room { roomId }
  event Room Booked { roomId }
}
slice "T" {
  view Room Catalog from "Room Booked" {
    roomId
    availability: String
  }
}
`;
    const diags = gapDiags(src);
    expect(diags).toHaveLength(1);
    expect(diags[0]).toMatchObject({
      severity: "warning",
      message: 'view "Room Catalog" field "availability" has no source in "Room Booked"',
    });
  });

  it("a `from`-less view resolves `derived from` against its own slice's events", () => {
    const ok = `
slice "S" {
  command Book Room { roomId }
  event Room Booked { roomId }
  view Room Snapshot {
    roomId
    status: String derived from "Room Booked"
  }
}
`;
    expect(derivedFromDiags(ok)).toHaveLength(0);

    const bad = `
slice "S" {
  command Book Room { roomId }
  event Room Booked { roomId }
  view Room Snapshot {
    roomId
    status: String derived from "Room Vanished"
  }
}
`;
    const diags = derivedFromDiags(bad);
    expect(diags).toHaveLength(1);
    expect(diags[0].message).toContain('its actual sources are "Room Booked"');
  });

  it("R12 fixture: the shared room-catalog/waitlist derived-field model compiles with exactly one advisory warning", () => {
    // The fixture's Waitlist context is genuinely the lifecycle-per-entity shape (GH #281): four
    // consecutive Waitlist-only State Change slices (Join, Notify, Expire, Withdraw — one entry's
    // whole lifecycle) followed by one Waitlist-only view, and no Waitlist view earlier. The
    // fixture exists to exercise `derived`, not storyline order, so the advisory is expected.
    const diags = diagsFor(DERIVED_FIXTURE);
    expect(diags.map((d) => d.code)).toEqual(["timeline-entity-clustered"]);
    expect(diags[0].refs).toEqual(["join-waitlist", "notify-waitlist-entry", "expire-waitlist-entry", "withdraw-waitlist-entry"]);
  });
});

describe("connection legality (the four patterns)", () => {
  // em infers only legal connections from slice shape, so a hand-written `arrow` is the
  // one way an illegal one can enter a model. See examples/timeline-rules-invalid.em.
  const BASE = `
persona Agent
context Ticket
slice "Open Ticket" {
  ui Ticket Form @Agent
  command Open Ticket
  event Ticket Opened @Ticket
}
slice "Ticket Queue" {
  view Ticket Queue from "Ticket Opened"
  ui Queue Board @Agent
}
slice "Assign Ticket" {
  command Assign Ticket
  event Ticket Assigned @Ticket
}
slice "Queue After Assignment" {
  view Ticket Queue again from "Ticket Assigned"
}
`;
  const flowErrors = (arrow: string) =>
    diagsFor(BASE + arrow).filter(
      (d) => d.severity === "error" && d.message.includes("connects a"),
    );

  it("rejects a command wired straight to a read model — the CQRS violation", () => {
    const [err] = flowErrors('arrow "Open Ticket" -> "Ticket Queue"');
    expect(err.message).toContain("connects a command directly to a read model");
    expect(err.message).toContain("command -> event -> read model");
  });

  it("rejects a read model wired straight to a command", () => {
    const [err] = flowErrors('arrow "Ticket Queue" -> "Assign Ticket"');
    expect(err.message).toContain("connects a read model directly to a command");
    expect(err.message).toContain("read model -> processor -> command");
  });

  it("rejects an event wired straight to a command", () => {
    const [err] = flowErrors('arrow "Ticket Opened" -> "Assign Ticket"');
    expect(err.message).toContain("connects an event directly to a command");
  });

  it("rejects event -> event (Law 1) and read model -> read model", () => {
    expect(flowErrors('arrow "Ticket Opened" -> "Ticket Assigned"')[0].message).toContain(
      "events never connect to events",
    );
    expect(flowErrors('arrow "Ticket Queue" -> "Ticket Queue"')[0].message).toContain(
      "instances of one read model are never connected",
    );
  });

  it("allows every pair the four patterns do produce", () => {
    const legal = [
      'arrow "Ticket Form" -> "Open Ticket"', // ui -> command
      'arrow "Open Ticket" -> "Ticket Opened"', // command -> event
      'arrow "Ticket Opened" -> "Ticket Queue"', // event -> view
      'arrow "Ticket Queue" -> "Queue Board"', // view -> ui
    ];
    for (const a of legal) expect(flowErrors(a)).toHaveLength(0);
  });

  it("allows read model -> reaction -> command across two slices", () => {
    const src = `
context Billing
slice "Refund Requested" {
  command Request Refund
  event Refund Requested @Billing
}
slice "Refund Backlog" {
  view Refund Backlog from "Refund Requested"
  processor Refund Gateway
}
slice "Issue Refund" {
  command Issue Refund
  event Refund Issued @Billing
}
arrow "Refund Backlog" -> "Refund Gateway"
arrow "Refund Gateway" -> "Issue Refund"
`;
    expect(
      diagsFor(src).filter((d) => d.severity === "error" && d.message.includes("connects a")),
    ).toHaveLength(0);
  });
});

describe("unread event warning", () => {
  // The mirror of "command produces no event": recording an event nothing projects is a
  // write with no reader. A warning, not an error — a model in progress legitimately has a
  // write slice whose read slice hasn't been added yet, and errors block rendering.
  const unread = (src: string) =>
    diagsFor(src).filter((d) => d.message.includes("not read by any read model"));

  it("warns on an event no read model consumes, at the event's line", () => {
    const diags = unread(`
context Ticket
slice "Open Ticket" {
  command Open Ticket
  event Ticket Opened @Ticket
}
`);
    expect(diags).toHaveLength(1);
    expect(diags[0]).toMatchObject({ severity: "warning", line: 5 });
    expect(diags[0].message).toContain('event "Ticket Opened"');
  });

  it("stays quiet when a view names the event in `from`, from any later slice", () => {
    expect(
      unread(`
context Ticket
slice "Open Ticket" {
  command Open Ticket
  event Ticket Opened @Ticket
}
slice "Queue" {
  view Ticket Queue from "Ticket Opened"
}
`),
    ).toHaveLength(0);
  });

  it("counts a `view X again` instance as the reader", () => {
    expect(
      unread(`
context Ticket
slice "Open" {
  command Open Ticket
  event Ticket Opened @Ticket
}
slice "Queue" {
  view Ticket Queue from "Ticket Opened"
}
slice "Assign" {
  command Assign Ticket
  event Ticket Assigned @Ticket
}
slice "Queue Again" {
  view Ticket Queue again from "Ticket Assigned"
}
`),
    ).toHaveLength(0);
  });

  it("counts a same-slice view with no `from` as the reader", () => {
    expect(
      unread(`
context Ticket
slice "Open And Read" {
  command Open Ticket
  event Ticket Opened @Ticket
  view Ticket Queue
}
`),
    ).toHaveLength(0);
  });

  it("counts an explicit event -> view arrow as the reader", () => {
    expect(
      unread(`
context Ticket
slice "Open" {
  command Open Ticket
  event Ticket Opened @Ticket
}
slice "Board" {
  view Ops Board from "Ticket Opened"
}
slice "Later" {
  command Assign Ticket
  event Ticket Assigned @Ticket
}
slice "Other Board" {
  view Second Board from "Ticket Opened"
}
arrow "Ticket Assigned" -> "Second Board"
`),
    ).toHaveLength(0);
  });

  it("flags each unread event separately and leaves the read ones alone", () => {
    const diags = unread(`
context Ticket
slice "Open" {
  command Open Ticket
  event Ticket Opened @Ticket
}
slice "Queue" {
  view Ticket Queue from "Ticket Opened"
}
slice "Reply" {
  command Reply
  event Reply Sent @Ticket
}
slice "Resolve" {
  command Resolve
  event Ticket Resolved @Ticket
}
`);
    expect(diags.map((d) => d.message)).toEqual([
      expect.stringContaining('"Reply Sent"'),
      expect.stringContaining('"Ticket Resolved"'),
    ]);
  });
});

describe("untriggered command warning", () => {
  // The input-side mirror of the unread-event rule. Information enters the system through a
  // command, and a command enters through a person on a screen or a reaction acting for them.
  const untriggered = (src: string) =>
    diagsFor(src).filter((d) => d.message.includes("nothing that triggers it"));

  it("warns on a command with no ui and no preceding reaction", () => {
    const diags = untriggered(`
context Ticket
slice "Assign" {
  command Assign Ticket
  event Ticket Assigned @Ticket
}
`);
    expect(diags).toHaveLength(1);
    expect(diags[0]).toMatchObject({ severity: "warning", line: 4 });
    expect(diags[0].message).toContain('command "Assign Ticket"');
  });

  it("stays quiet when a ui sits in the same slice, in any order", () => {
    expect(
      untriggered(`
context Ticket
slice "Assign" {
  ui Queue Board @Agent
  command Assign Ticket
  event Ticket Assigned @Ticket
}
`),
    ).toHaveLength(0);
    expect(
      untriggered(`
context Ticket
slice "Assign" {
  command Assign Ticket
  ui Queue Board @Agent
  event Ticket Assigned @Ticket
}
`),
    ).toHaveLength(0);
  });

  it("counts a reaction in the same slice — the Automation/Translation shape", () => {
    expect(
      untriggered(`
context Billing
slice "Backlog" {
  view Refund Backlog from "Refund Requested"
}
slice "Issue Refund" {
  processor Refund Gateway from "Refund Backlog"
  command Issue Refund
  event Refund Issued @Billing
}
`),
    ).toHaveLength(0);
  });

  it("does not count a reaction in a different slice with no explicit arrow (MIL-120)", () => {
    // The old bare-adjacency loophole: a reaction sitting in the slice *before* the command,
    // with no name/id link between them, used to silently satisfy this check. It no longer does
    // — the reaction has to share the command's own slice, or connect via an explicit arrow.
    expect(
      untriggered(`
context Billing
slice "Backlog" {
  view Refund Backlog from "Refund Requested"
  processor Refund Gateway
}
slice "Issue Refund" {
  command Issue Refund
  event Refund Issued @Billing
}
`),
    ).toHaveLength(1);
  });

  it("counts an explicit ui -> command arrow", () => {
    expect(
      untriggered(`
context Ticket
slice "Board" {
  view Queue from "Ticket Assigned"
  ui Queue Board @Agent
}
slice "Assign" {
  command Assign Ticket
  event Ticket Assigned @Ticket
}
arrow "Queue Board" -> "Assign Ticket"
`),
    ).toHaveLength(0);
  });

  it("flags each untriggered command separately", () => {
    const diags = untriggered(`
context Ticket
slice "A" {
  command One
  event One Done @Ticket
}
slice "B" {
  ui Screen @Agent
  command Two
  event Two Done @Ticket
}
slice "C" {
  command Three
  event Three Done @Ticket
}
`);
    expect(diags.map((d) => d.message)).toEqual([
      expect.stringContaining('"One"'),
      expect.stringContaining('"Three"'),
    ]);
  });
});

describe("untriggered event warning", () => {
  // The record-side mirror of the untriggered-command rule. An event is only ever produced
  // by a command (isLegalFlow allows no other producer) — one with no command in its slice
  // and no explicit arrow from one is a fact with no traceable cause.
  const unproduced = (src: string) =>
    diagsFor(src).filter((d) => d.message.includes("no producing command"));

  it("warns on an event alone in a slice, with no command", () => {
    const diags = unproduced(`
context Ticket
slice "Emit" {
  event Ticket Opened @Ticket
}
`);
    expect(diags).toHaveLength(1);
    expect(diags[0]).toMatchObject({ severity: "warning", line: 4 });
    expect(diags[0].message).toContain('event "Ticket Opened"');
  });

  it("stays quiet when a command shares the slice, in any order", () => {
    expect(
      unproduced(`
context Ticket
slice "Open" {
  command Open Ticket
  event Ticket Opened @Ticket
}
`),
    ).toHaveLength(0);
    expect(
      unproduced(`
context Ticket
slice "Open" {
  event Ticket Opened @Ticket
  command Open Ticket
}
`),
    ).toHaveLength(0);
  });

  it("counts an explicit command -> event arrow from an earlier slice", () => {
    expect(
      unproduced(`
context Ticket
slice "Open" {
  ui Ticket Form @Agent
  command Open Ticket
}
slice "Record" {
  event Ticket Opened @Ticket
}
arrow "Open Ticket" -> "Ticket Opened"
`),
    ).toHaveLength(0);
  });

  it("flags each unproduced event separately and leaves the produced ones alone", () => {
    const diags = unproduced(`
context Ticket
slice "Open" {
  command Open Ticket
  event Ticket Opened @Ticket
  event Ticket Logged @Ticket
}
slice "Stray" {
  event Ticket Escalated @Ticket
}
`);
    expect(diags.map((d) => d.message)).toEqual([expect.stringContaining('"Ticket Escalated"')]);
  });
});

describe("ui sharing a reaction's slice", () => {
  // A `ui` only ever triggers a `command` (State Change) — no pattern has a `ui` triggering a
  // reaction. Placed in a reaction's slice instead, it renders with no outgoing edge at all.
  const disconnected = (src: string) =>
    diagsFor(src).filter((d) => d.message.includes("renders disconnected here"));

  it("warns when a ui shares a slice with a translation, even alongside its command", () => {
    const diags = disconnected(`
context Shipping
slice "Weird" {
  ui Something @Ops
  translation Carrier Adapter
  command Confirm Delivery
  event Delivery Confirmed @Shipping
}
`);
    expect(diags).toHaveLength(1);
    expect(diags[0]).toMatchObject({ severity: "warning", line: 4 });
    expect(diags[0].message).toBe(
      'ui "Something" shares slice "Weird" with translation "Carrier Adapter"; a `ui` only ' +
        "wires to a `command` a person issues and renders disconnected here — move it to the " +
        "slice that displays the read model, or drop it",
    );
  });

  it("adds the routing clause only when the reaction has an inbound `from` edge", () => {
    const diags = disconnected(`
context Shipping
slice "Todo" {
  view Parcels To Send from "Parcel Packed"
}
slice "Weird" {
  ui Something @Ops
  processor Carrier Adapter from "Parcels To Send"
  command Confirm Delivery
  event Delivery Confirmed @Shipping
}
`);
    expect(diags).toHaveLength(1);
    expect(diags[0].message).toContain("inbound edge has to be routed around it");
  });

  it("warns for any automation alias (processor), not just translation", () => {
    expect(
      disconnected(`
context Ticket
slice "Backlog" {
  ui Queue Board @Agent
  processor Auto Assign
  command Assign Ticket
  event Ticket Assigned @Ticket
}
`),
    ).toHaveLength(1);
  });

  it("stays quiet on the ordinary State Change pairing (ui + command)", () => {
    expect(
      disconnected(`
context Ticket
slice "Assign" {
  ui Queue Board @Agent
  command Assign Ticket
  event Ticket Assigned @Ticket
}
`),
    ).toHaveLength(0);
  });

  it("stays quiet when the reaction shares its slice with its command (the correct shape)", () => {
    const diags = diagsFor(`
context Ticket
slice "Backlog" {
  processor Auto Assign
  command Assign Ticket
  event Ticket Assigned @Ticket
}
`);
    expect(diags.filter((d) => d.message.includes("renders disconnected here"))).toHaveLength(0);
    expect(diags.some((d) => d.message.includes("triggers no command"))).toBe(false);
  });

  it("stays quiet when a view sits alongside — view -> ui connects it regardless of the automation", () => {
    // edges.ts draws `view -> ui` whenever a view and ui share a slice, whether or not an
    // automation also reads that same view. The ui is genuinely connected here, not dangling.
    expect(
      disconnected(`
context Ticket
slice "Backlog" {
  view Backlog Items
  ui Queue Board @Agent
  processor Auto Assign
  command Assign Ticket
  event Ticket Assigned @Ticket
}
`),
    ).toHaveLength(0);
  });
});

describe("ui with no backing view or command", () => {
  // Every screen needs something behind it: a read model to display (State View) or a
  // command to issue (State Change). A `ui` with neither is a screen with nothing driving
  // it — commonly a GET endpoint quietly dropped during extraction.
  const unbacked = (src: string) =>
    diagsFor(src).filter((d) => d.message.includes("issues no command"));

  it("warns on a ui alone in a slice, with no view and no command", () => {
    const diags = unbacked(`
context Ticket
slice "Mystery" {
  ui Something @Agent
}
`);
    expect(diags).toHaveLength(1);
    expect(diags[0]).toMatchObject({ severity: "warning", line: 4 });
    expect(diags[0].message).toContain('ui "Something"');
  });

  it("stays quiet on the ordinary State Change pairing (ui + command, no view)", () => {
    expect(
      unbacked(`
context Ticket
slice "Assign" {
  ui Queue Board @Agent
  command Assign Ticket
  event Ticket Assigned @Ticket
}
`),
    ).toHaveLength(0);
  });

  it("stays quiet on the ordinary State View pairing (view + ui, no command)", () => {
    expect(
      unbacked(`
context Ticket
slice "Open" {
  command Open Ticket
  event Ticket Opened @Ticket
}
slice "Board" {
  view Ticket Queue from "Ticket Opened"
  ui Queue Board @Agent
}
`),
    ).toHaveLength(0);
  });

  it("counts an explicit view -> ui arrow", () => {
    expect(
      unbacked(`
context Ticket
slice "Open" {
  command Open Ticket
  event Ticket Opened @Ticket
}
slice "Board" {
  view Ticket Queue from "Ticket Opened"
}
slice "Screen" {
  ui Queue Board @Agent
}
arrow "Ticket Queue" -> "Queue Board"
`),
    ).toHaveLength(0);
  });

  it("counts an explicit ui -> command arrow", () => {
    expect(
      unbacked(`
context Ticket
slice "Screen" {
  ui Queue Board @Agent
}
slice "Assign" {
  command Assign Ticket
  event Ticket Assigned @Ticket
}
arrow "Queue Board" -> "Assign Ticket"
`),
    ).toHaveLength(0);
  });

  it("does not double-warn when the ui shares a reaction's slice (that case has its own diagnostic)", () => {
    const diags = diagsFor(`
context Shipping
slice "Weird" {
  ui Something @Ops
  translation Carrier Adapter
  command Confirm Delivery
  event Delivery Confirmed @Shipping
}
`);
    expect(diags.filter((d) => d.message.includes("renders disconnected here"))).toHaveLength(1);
    expect(diags.filter((d) => d.message.includes("issues no command"))).toHaveLength(0);
  });
});

describe("reaction with no command warning", () => {
  // The input-side mirror of the untriggered-event rule, and the counterpart to the
  // untriggered-command check above: a processor/translation/automation/saga never records
  // an event itself, it always funnels through a command. One with no command in its own
  // slice and no explicit arrow to one is a decision the system never acts on.
  const noCommand = (src: string) => diagsFor(src).filter((d) => d.message.includes("triggers no command"));

  it("warns on a reaction alone in a slice, with no command", () => {
    const diags = noCommand(`
context Billing
slice "Backlog" {
  view Refund Backlog from "Refund Requested"
  processor Refund Gateway
}
`);
    expect(diags).toHaveLength(1);
    expect(diags[0]).toMatchObject({ severity: "warning", line: 5 });
    expect(diags[0].message).toContain('processor "Refund Gateway"');
  });

  it("stays quiet when the command shares the slice, in any order", () => {
    expect(
      noCommand(`
context Billing
slice "Issue Refund" {
  processor Refund Gateway
  command Issue Refund
  event Refund Issued @Billing
}
`),
    ).toHaveLength(0);
    expect(
      noCommand(`
context Billing
slice "Issue Refund" {
  command Issue Refund
  event Refund Issued @Billing
  processor Refund Gateway
}
`),
    ).toHaveLength(0);
  });

  it("counts an explicit reaction -> command arrow to a different slice", () => {
    expect(
      noCommand(`
context Billing
slice "Backlog" {
  view Refund Backlog from "Refund Requested"
  processor Refund Gateway
}
slice "Issue Refund" {
  command Issue Refund
  event Refund Issued @Billing
}
arrow "Refund Gateway" -> "Issue Refund"
`),
    ).toHaveLength(0);
  });

  it("warns for any automation alias, not just processor", () => {
    expect(
      noCommand(`
context Shipping
slice "Adapt" {
  translation Carrier Adapter
}
`),
    ).toHaveLength(1);
  });
});

describe("unconsumed read model warning", () => {
  // A complete State View is event -> read model -> ui (or -> reaction). A view nothing
  // displays or watches is the output-side half-slice.
  const unconsumed = (src: string) =>
    diagsFor(src).filter((d) => d.message.includes("has no consumer"));

  const WRITE = `
context Ticket
slice "Open" {
  ui Ticket Form @Agent
  command Open Ticket
  event Ticket Opened @Ticket
}
`;

  it("warns on a read model with no ui and no reaction", () => {
    const diags = unconsumed(`${WRITE}slice "Queue" {
  view Ticket Queue from "Ticket Opened"
}
`);
    expect(diags).toHaveLength(1);
    expect(diags[0]).toMatchObject({ severity: "warning" });
    expect(diags[0].message).toContain('read model "Ticket Queue"');
  });

  it("stays quiet when a ui sits in the same slice", () => {
    expect(
      unconsumed(`${WRITE}slice "Queue" {
  view Ticket Queue from "Ticket Opened"
  ui Queue Board @Agent
}
`),
    ).toHaveLength(0);
  });

  it("stays quiet when a reaction sits in the same slice — the Automation pattern", () => {
    expect(
      unconsumed(`${WRITE}slice "Queue" {
  view Ticket Queue from "Ticket Opened"
  processor Auto Assign
}
slice "Assign" {
  command Assign Ticket
  event Ticket Assigned @Ticket
}
slice "Queue Again" {
  view Ticket Queue again from "Ticket Assigned"
  ui Queue Board @Agent
}
`),
    ).toHaveLength(0);
  });

  it("counts a reaction reading it from a later slice, binding to the nearest instance", () => {
    // The processor reads "Ticket Queue" from slice 4; that consumes the instance in slice 2,
    // not some other one — same nearest-at-or-before rule the renderer uses.
    const src = `${WRITE}slice "Queue" {
  view Ticket Queue from "Ticket Opened"
}
slice "React" {
  processor Auto Assign from "Ticket Queue"
}
slice "Assign" {
  command Assign Ticket
  event Ticket Assigned @Ticket
}
slice "Queue Again" {
  view Ticket Queue again from "Ticket Assigned"
  ui Queue Board @Agent
}
`;
    expect(unconsumed(src)).toHaveLength(0);
  });

  it("counts an explicit view -> ui arrow", () => {
    expect(
      unconsumed(`${WRITE}slice "Queue" {
  view Ticket Queue from "Ticket Opened"
}
slice "Board" {
  ui Queue Board @Agent
  command Assign Ticket
  event Ticket Assigned @Ticket
}
slice "Queue Again" {
  view Ticket Queue again from "Ticket Assigned"
  ui Board Two @Agent
}
arrow "Ticket Queue" -> "Queue Board"
`),
    ).toHaveLength(0);
  });

  it("flags each unconsumed instance of a repeated read model separately", () => {
    const diags = unconsumed(`${WRITE}slice "Queue" {
  view Ticket Queue from "Ticket Opened"
}
slice "Assign" {
  ui Queue Board @Agent
  command Assign Ticket
  event Ticket Assigned @Ticket
}
slice "Queue Again" {
  view Ticket Queue again from "Ticket Assigned"
}
`);
    expect(diags).toHaveLength(2);
  });

  // MIL-75: an accumulating read model is legitimately written as several instances (em's
  // span-1/wire-once DSL rules force a new instance per newly-adjacent event), and the
  // consuming reaction only ever sits at the LAST one. Crediting just the nearest instance
  // (pre-MIL-75) left every earlier "fold" instance falsely warning "no consumer" even though
  // it feeds the one the reaction reads.
  it("doesn't warn on any fold instance of an accumulating view whose reaction reads the last one — the ticket's literal shape", () => {
    const diags = unconsumed(`
context Orders
slice "Orders To Contract - Order Created" {
  command Create Order
  event Order Created @Orders
  view Orders To Contract from "Order Created"
}
slice "Orders To Contract - Subscription Action Added" {
  command Add Subscription Action
  event CreateSubscription Action Added @Orders
  view Orders To Contract again from "CreateSubscription Action Added"
}
slice "Executed Orders To Contract" {
  command Execute Order
  event Order Executed @Orders
  view Orders To Contract again from "CreateSubscription Action Added"
  processor Create Contract On Order Executed from "Orders To Contract"
  command Create Contract
}
`);
    expect(diags).toHaveLength(0);
  });

  // GH #365 (option 1): a reaction consumes every instance of the logical view, including a
  // continuation declared AFTER its slice — `view X again from "E"` must sit after the event E
  // that happens later in the story, and the processor keeps working the list it updates.
  it("doesn't warn on a fold instance declared after the consuming reaction's slice (GH #365)", () => {
    const diags = unconsumed(`
context Orders
slice "Orders To Contract - Order Created" {
  command Create Order
  event Order Created @Orders
  view Orders To Contract from "Order Created"
}
slice "Orders To Contract - Subscription Action Added" {
  command Add Subscription Action
  event CreateSubscription Action Added @Orders
  view Orders To Contract again from "CreateSubscription Action Added"
}
slice "Executed Orders To Contract" {
  command Execute Order
  event Order Executed @Orders
  view Orders To Contract again from "CreateSubscription Action Added"
  processor Create Contract On Order Executed from "Orders To Contract"
  command Create Contract
}
slice "Orders To Contract - Late Update" {
  command Update Order
  event Order Updated @Orders
  view Orders To Contract again from "Order Updated"
}
`);
    expect(diags).toHaveLength(0);
  });

  it("a reaction declared before any instance still credits every instance (GH #365); the ordering itself is reaction-from-future-view's job", () => {
    // The processor's `from` resolves before any instance of "Ticket Queue" exists (separately
    // flagged by reaction-from-future-view). Under GH #365 the reaction consumes the logical
    // view wherever its instances sit, so no instance warns "no consumer" on top of that.
    const diags = unconsumed(`
context Ticket
slice "React" {
  processor Auto Assign from "Ticket Queue"
}
slice "Open" {
  ui Ticket Form @Agent
  command Open Ticket
  event Ticket Opened @Ticket
}
slice "Queue" {
  view Ticket Queue from "Ticket Opened"
}
slice "Assign" {
  command Assign Ticket
  event Ticket Assigned @Ticket
}
slice "Queue Again" {
  view Ticket Queue again from "Ticket Assigned"
}
`);
    expect(diags).toHaveLength(0);
  });

  // GH #365: the issue's literal repro — an automation's to-do list whose later events are
  // continuation instances (`view X again from "E"`), the processor drawn once, earlier.
  it("doesn't warn on a continuation of an automation's to-do list after the processor's slice — the issue's literal shape (GH #365)", () => {
    const diags = unconsumed(`
context Task
slice "Create Task" {
  ui Create Task @Operator
  command CreateTask {
    taskId: string
  }
  event TaskCreated @Task {
    taskId: string
  }
}
slice "Tasks To Close" {
  view TasksToClose from "TaskCreated" {
    taskId: string
  }
}
slice "Close Task" {
  processor TaskCloser from "TasksToClose"
  command CloseTask {
    taskId: string
  }
  event TaskClosed @Task {
    taskId: string
  }
}
slice "Reopen Task" {
  ui Reopen Task @Operator
  command ReopenTask {
    taskId: string
  }
  event TaskReopened @Task {
    taskId: string
  }
}
slice "Tasks To Close: reopened" {
  view TasksToClose again from "TaskReopened"
}
slice "Tasks To Close: closed" {
  view TasksToClose again from "TaskClosed"
}
`);
    expect(diags).toHaveLength(0);
  });

  it("a ui reader does not broaden: a continuation after a screen-only consumer still warns (GH #365 keeps its teeth)", () => {
    // A `ui` shows a snapshot of the view at one point in the story; a later continuation in a
    // slice with no screen has no consumer of its own (`shown on` names one).
    const diags = unconsumed(`
context Task
slice "Create Task" {
  ui Create Task @Operator
  command CreateTask
  event TaskCreated @Task
}
slice "Task List" {
  view TaskList from "TaskCreated"
  ui Task List @Operator
}
slice "Rename Task" {
  ui Rename Task @Operator
  command RenameTask
  event TaskRenamed @Task
}
slice "Task List: renamed" {
  view TaskList again from "TaskRenamed"
}
`);
    expect(diags).toHaveLength(1);
    expect(diags[0].message).toContain('read model "TaskList"');
  });
});

describe("translation naming collision across producers", () => {
  // Two translations sharing a name but reading from different producers is a naming
  // collision — the timeline shows the same name twice for two unrelated external messages.
  const collision = (src: string) =>
    diagsFor(src).filter((d) => d.message.includes("different producers"));

  it("warns when two translations share a name but read from different producers", () => {
    const diags = collision(`
context External
persona User
slice "External A" {
  event Ext A Happened @External
}
slice "View A" {
  view A State from "Ext A Happened"
}
slice "React A" {
  translation Sync from "A State"
  command Handle A
  event A Handled @External
}
slice "External B" {
  event Ext B Happened @External
}
slice "View B" {
  view B State from "Ext B Happened"
}
slice "React B" {
  translation Sync from "B State"
  command Handle B
  event B Handled @External
}
`);
    expect(diags).toHaveLength(1);
    expect(diags[0]).toMatchObject({ severity: "warning" });
    expect(diags[0].message).toContain('translation "Sync" is defined 2 times');
    expect(diags[0].message).toContain('"A State" vs "B State"');
  });

  it("stays quiet when translations of the same name share the same producer (e.g. repeated for clarity)", () => {
    expect(
      collision(`
context External
slice "External A" {
  event Ext A Happened @External
}
slice "View A" {
  view A State from "Ext A Happened"
}
slice "React A" {
  translation Sync from "A State"
  command Handle A
  event A Handled @External
}
slice "React A Again" {
  translation Sync from "A State"
  command Handle A Again
  event A Handled Again @External
}
`),
    ).toHaveLength(0);
  });

  it("stays quiet on translations with distinct names, regardless of producer", () => {
    expect(
      collision(`
context External
slice "External A" {
  event Ext A Happened @External
}
slice "View A" {
  view A State from "Ext A Happened"
}
slice "React A" {
  translation Sync A from "A State"
  command Handle A
  event A Handled @External
}
slice "External B" {
  event Ext B Happened @External
}
slice "View B" {
  view B State from "Ext B Happened"
}
slice "React B" {
  translation Sync B from "B State"
  command Handle B
  event B Handled @External
}
`),
    ).toHaveLength(0);
  });
});

describe("`public` marker raises no diagnostic", () => {
  it("produces no diagnostics for a fully-connected event marked public", () => {
    const diags = diagsFor(`
slice "Place" {
  ui New Order @Customer
  command Place Order
  event Order Placed @Order public
}
slice "Catalog" {
  view Orders from "Order Placed"
  ui Order List @Customer
}
`);
    expect(diags).toHaveLength(0);
  });

  it("exempts a public event with no local reader from the unread-event warning", () => {
    // The whole point of `public`: this event's consumer is outside this model — a partner
    // integration, another team's service — so there's nothing local to project it into.
    const diags = diagsFor(`
context Order
slice "Place" {
  ui New Order @Customer
  command Place Order
  event Order Placed @Order public
}
`);
    expect(diags.filter((d) => d.message.includes("not read by any read model"))).toHaveLength(0);
  });

  it("still warns on an unread event that isn't marked public", () => {
    // Sanity check: the exemption is specific to `public`, not a blanket suppression.
    const diags = diagsFor(`
context Order
slice "Place" {
  ui New Order @Customer
  command Place Order
  event Order Placed @Order
}
`);
    expect(diags.filter((d) => d.message.includes("not read by any read model"))).toHaveLength(1);
  });

  it("exempts a public view with no local consumer from the unconsumed-read-model warning", () => {
    // A view feeding a public read API/webhook: its consumer is another service entirely,
    // possibly outside this system, so there's no local `ui`/reaction to point to.
    // `public`, like `again`, is written before `from` — grammar per dsl.md.
    const diags = diagsFor(`
context Order
slice "Place" {
  command Place Order
  event Order Placed @Order
}
slice "Public Feed" {
  view Order Feed public from "Order Placed"
}
`);
    expect(diags.filter((d) => d.message.includes("has no consumer"))).toHaveLength(0);
  });

  it("still warns on an unconsumed view that isn't marked public", () => {
    const diags = diagsFor(`
context Order
slice "Place" {
  command Place Order
  event Order Placed @Order
}
slice "Feed" {
  view Order Feed from "Order Placed"
}
`);
    expect(diags.filter((d) => d.message.includes("has no consumer"))).toHaveLength(1);
  });
});

describe("publicViewsWithoutInModelReader (MIL-215) — audit signal, never a diagnostic", () => {
  const logicalIdOf = (model: ReturnType<typeof modelFrom>, name: string) =>
    model.elements.find((e) => e.kind === "view" && e.name === name)!.logicalId;

  it("fires for a public view with no `ui` and no reaction reading it anywhere", () => {
    const model = modelFrom(`
context Order
slice "Place" {
  command Place Order
  event Order Placed @Order
}
slice "Public Feed" {
  view Order Feed public from "Order Placed"
}
`);
    const noReader = publicViewsWithoutInModelReader(model);
    expect(noReader.has(logicalIdOf(model, "Order Feed"))).toBe(true);
  });

  it("is silent for a public view a `ui` reads in the same slice", () => {
    const model = modelFrom(`
context Order
slice "Place" {
  command Place Order
  event Order Placed @Order
}
slice "Summary" {
  view Order Summary public from "Order Placed"
  ui Summary Screen @Customer
}
`);
    const noReader = publicViewsWithoutInModelReader(model);
    expect(noReader.has(logicalIdOf(model, "Order Summary"))).toBe(false);
  });

  it("is silent for a public view a reaction (processor) reads", () => {
    const model = modelFrom(`
context Billing
slice "Backlog" {
  view Refund Backlog public from "Refund Requested"
}
slice "Issue Refund" {
  processor Refund Gateway from "Refund Backlog"
  command Issue Refund
  event Refund Issued @Billing
}
`);
    const noReader = publicViewsWithoutInModelReader(model);
    expect(noReader.has(logicalIdOf(model, "Refund Backlog"))).toBe(false);
  });

  it("credits a reader on ANY instance of a repeated view to every instance (MIL-208 continuations)", () => {
    // The first instance is `public` and has no reader of its own; a later `again` instance
    // (not itself marked public — same logical view) is read by a `ui`. The logical view as a
    // whole has an in-model reader, so the public-marked first instance is not flagged.
    const model = modelFrom(`
context Ticket
slice "Open" {
  command Open Ticket
  event Ticket Opened @Ticket
}
slice "Queue" {
  view Ticket Queue public from "Ticket Opened"
}
slice "Assign" {
  command Assign Ticket
  event Ticket Assigned @Ticket
}
slice "Queue Again" {
  view Ticket Queue again from "Ticket Assigned"
  ui Queue Screen @Support
}
`);
    const noReader = publicViewsWithoutInModelReader(model);
    expect(noReader.has(logicalIdOf(model, "Ticket Queue"))).toBe(false);
  });

  it("is silent for a non-public view regardless of reader status", () => {
    const model = modelFrom(`
context Order
slice "Place" {
  command Place Order
  event Order Placed @Order
}
slice "Feed" {
  view Order Feed from "Order Placed"
}
`);
    const noReader = publicViewsWithoutInModelReader(model);
    expect(noReader.has(logicalIdOf(model, "Order Feed"))).toBe(false);
    expect(noReader.size).toBe(0);
  });

  it("never raises a validate diagnostic for the no-reader case — this is an audit signal only", () => {
    const diags = diagsFor(`
context Order
slice "Place" {
  ui New Order @Customer
  command Place Order
  event Order Placed @Order
}
slice "Public Feed" {
  view Order Feed public from "Order Placed"
}
`);
    expect(diags).toHaveLength(0);
  });
});

describe("declared `type` validation (MIL-64)", () => {
  it("rejects a direct bare self-cycle", () => {
    const diags = diagsFor(`type A { child: A }`);
    expect(diags).toHaveLength(1);
    expect(diags[0]).toMatchObject({ severity: "error" });
    expect(diags[0].message).toBe('type "A" has a cyclic reference: A -> A');
  });

  it("allows the same self-referential shape through an array field (recursion terminates at runtime)", () => {
    const diags = diagsFor(`type TreeNode { children: TreeNode[] }`);
    expect(diags).toHaveLength(0);
  });

  it("rejects a 2-hop cycle", () => {
    const diags = diagsFor(`
type A { b: B }
type B { a: A }
`);
    const cycleErrors = diags.filter((d) => d.message.includes("cyclic reference"));
    expect(cycleErrors).toHaveLength(1);
    expect(cycleErrors[0].severity).toBe("error");
    expect(cycleErrors[0].message).toBe('type "A" has a cyclic reference: A -> B -> A');
  });

  it("rejects a 3-hop cycle", () => {
    const diags = diagsFor(`
type A { b: B }
type B { c: C }
type C { a: A }
`);
    const cycleErrors = diags.filter((d) => d.message.includes("cyclic reference"));
    expect(cycleErrors).toHaveLength(1);
    expect(cycleErrors[0].message).toBe('type "A" has a cyclic reference: A -> B -> C -> A');
  });

  it("allows a legitimate DAG diamond — a type referenced twice by another type is not a cycle", () => {
    const diags = diagsFor(`
type Order { billing: Address, shipping: Address }
type Address { line1: String }
`);
    expect(diags).toHaveLength(0);
  });

  it("cites the cycle's line at the first type in the reported path", () => {
    const diags = diagsFor(`
type A { b: B }
type B { a: A }
`);
    const cycleError = diags.find((d) => d.message.includes("cyclic reference"))!;
    expect(cycleError.line).toBe(2); // `type A { b: B }` is on line 2 (leading blank line)
  });

  it("warns on a duplicate type name unconditionally, even when never referenced by any field", () => {
    const diags = diagsFor(`
type Money { amount: int }
type Money { cents: long }
`);
    expect(diags).toHaveLength(1);
    expect(diags[0]).toMatchObject({ severity: "warning" });
    expect(diags[0].message).toBe(
      'type "Money" is defined 2 times; references resolve to the first occurrence',
    );
  });

  it("raises no type-related diagnostic for a model whose fields reference a declared type, bare or as an array", () => {
    const diags = diagsFor(`
type QuoteAcceptedLine { lineId: UUID }
slice "S" {
  ui Quote Screen @Sales
  command Accept Quote
  event Quote Accepted {
    lines: QuoteAcceptedLine[]
  }
}
slice "Confirm" {
  view Accepted Quotes from "Quote Accepted"
  ui Confirmation @Sales
}
`);
    expect(diags.filter((d) => d.message.includes("type "))).toHaveLength(0);
  });
});

describe("`from` resolution with clause keywords in names (MIL-82)", () => {
  it("resolves a view's `from` to an event whose name contains the word From", () => {
    const diags = diagsFor(`
model "Test"
persona User
context Thing
slice "A" {
  ui Screen @User
  command Take Widget Out
  event Widget Removed From Cabinet @Thing
}
slice "Read" {
  view List from "Widget Removed From Cabinet"
  ui Cabinet Screen @User
}
`);
    expect(diags.filter((d) => d.severity === "error")).toHaveLength(0);
    expect(
      diags.some((d) => d.message.includes("unknown event")),
    ).toBe(false);
  });
});

describe("`from` kind-mismatch error messages (MIL-83)", () => {
  it("says an event is not a read model when a reaction's `from` names an event", () => {
    const diags = diagsFor(`
slice "S" {
  ui Screen @User
  command Do Thing
  event Thing Happened @Ctx
}
slice "React" {
  processor Reactor from "Thing Happened"
}
`);
    const err = diags.find(
      (d) => d.severity === "error" && d.message.includes('"Reactor"'),
    );
    expect(err?.message).toContain("which is an event, not a read model");
    expect(err?.message).toContain('view <Pending Work> from "Thing Happened"');
  });

  it("still reports a truly unknown read model as unknown", () => {
    const diags = diagsFor(`
slice "React" {
  processor Reactor from "No Such Thing"
}
`);
    expect(
      diags.some((d) => d.message.includes('references unknown read model "No Such Thing"')),
    ).toBe(true);
  });

  it("says a view is not an event when a view's `from` names another view", () => {
    const diags = diagsFor(`
slice "A" {
  ui Screen @User
  command Do Thing
  event Thing Happened @Ctx
}
slice "B" {
  view Things from "Thing Happened"
  ui Board @User
}
slice "C" {
  view Copy of Things from "Things"
  ui Other Board @User
}
`);
    const err = diags.find(
      (d) => d.severity === "error" && d.message.includes('"Copy of Things"'),
    );
    expect(err?.message).toContain("which is a view, not an event");
  });

  it("still reports a truly unknown event as unknown", () => {
    const diags = diagsFor(`
slice "B" {
  view Things from "Never Happened"
  ui Board @User
}
`);
    expect(
      diags.some((d) => d.message.includes('references unknown event "Never Happened"')),
    ).toBe(true);
  });
});

describe("event tag validation (MIL-66)", () => {
  const tagDiags = (src: string, code: string) => diagsFor(src).filter((d) => d.code === code);

  it("raises no tag diagnostic for identity, composite, and external tags that are all well-formed", () => {
    const diags = diagsFor(`
slice "S" {
  command Designate Price
  event Price Designated {
    priceId: UUID tag
    productId: UUID
    currency: string
  }
  tag productCurrency from productId, currency
  tag productRuleTriple external "dedup hash"
}
`);
    expect(diags.filter((d) => d.code?.startsWith("tag-"))).toHaveLength(0);
  });

  it("errors when a composite tag names a field the event doesn't declare", () => {
    const diags = tagDiags(
      `
slice "S" {
  command Designate Price
  event Price Designated {
    productId: UUID
  }
  tag productCurrency from productId, currency
}
`,
      "tag-composite-unknown-field",
    );
    expect(diags).toHaveLength(1);
    expect(diags[0]).toMatchObject({ severity: "error" });
    expect(diags[0].message).toContain('tag "productCurrency" names field "currency"');
    expect(diags[0].message).toContain('isn\'t declared on this event');
  });

  it("reports one diagnostic per missing field when a composite tag names several", () => {
    const diags = tagDiags(
      `slice "S" {\n  event E tag t from missingOne, missingTwo\n}`,
      "tag-composite-unknown-field",
    );
    expect(diags).toHaveLength(2);
    expect(diags.map((d) => d.message).join("\n")).toContain("missingOne");
    expect(diags.map((d) => d.message).join("\n")).toContain("missingTwo");
  });

  it("cites the tag clause's own line, not the event's header line, for a standalone tag clause", () => {
    const diags = tagDiags(
      `
slice "S" {
  event E {
    productId: UUID
  }
  tag productCurrency from productId, missingField
}
`,
      "tag-composite-unknown-field",
    );
    expect(diags).toHaveLength(1);
    expect(diags[0].line).toBe(6); // the standalone `tag ...` line, not the event's (line 3)
  });

  it("raises no composite-unknown-field diagnostic once the named fields all exist", () => {
    const diags = tagDiags(
      `
slice "S" {
  event E {
    productId: UUID
    currency: string
  }
  tag productCurrency from productId, currency
}
`,
      "tag-composite-unknown-field",
    );
    expect(diags).toHaveLength(0);
  });

  it("errors on a duplicate tag key shared between two element-level composite/external clauses", () => {
    const diags = tagDiags(
      `
slice "S" {
  event E {
    productId: UUID
    currency: string
  }
  tag dup from productId, currency
  tag dup external "also named dup"
}
`,
      "tag-duplicate-key",
    );
    expect(diags).toHaveLength(1);
    expect(diags[0]).toMatchObject({ severity: "error" });
    expect(diags[0].message).toContain('tag key "dup" 2 times');
    // Anchored to the LAST matching element-level clause's own line (the `external` one, line
    // 8), not the event's header line (line 3) — same courtesy as `tag-composite-unknown-field`.
    expect(diags[0].line).toBe(8);
  });

  it("errors on a duplicate tag key shared between an inline identity tag and an element-level clause", () => {
    const diags = tagDiags(
      `
slice "S" {
  event E {
    priceId: UUID tag
    currency: string
  }
  tag priceId from priceId, currency
}
`,
      "tag-duplicate-key",
    );
    expect(diags).toHaveLength(1);
    expect(diags[0].message).toContain('tag key "priceId" 2 times');
    // The inline field tag carries no line of its own — anchor to the element-level clause's
    // line (7), not the event's header line (3).
    expect(diags[0].line).toBe(7);
  });

  it("treats duplicate-key matching case/whitespace-insensitively, same as every other name match", () => {
    const diags = tagDiags(
      `
slice "S" {
  event E {
    ProductId: UUID tag
    currency: string
  }
  tag productid external "shadowing the identity key by case"
}
`,
      "tag-duplicate-key",
    );
    expect(diags).toHaveLength(1);
    // Same anchoring courtesy under case/whitespace-insensitive matching: the element-level
    // clause's own line (7), not the event's header line (3).
    expect(diags[0].line).toBe(7);
  });

  it("falls back to the event's header line when every occurrence of a duplicate key is an inline field tag (fields carry no line of their own)", () => {
    const diags = tagDiags(
      `
slice "S" {
  event E {
    priceId: UUID tag
    priceId: UUID tag
  }
}
`,
      "tag-duplicate-key",
    );
    expect(diags).toHaveLength(1);
    expect(diags[0].line).toBe(3); // the event's own header line — no element-level clause to anchor to
  });

  it("raises no duplicate-key diagnostic when every tag key on the event is unique", () => {
    const diags = tagDiags(
      `
slice "S" {
  event E {
    priceId: UUID tag
    productId: UUID
    currency: string
  }
  tag productCurrency from productId, currency
}
`,
      "tag-duplicate-key",
    );
    expect(diags).toHaveLength(0);
  });
});

describe("`loops-to` (MIL-199): loop-backs on the timeline", () => {
  it("resolves to the latest earlier view instance and raises no diagnostic", () => {
    const diags = diagsFor(`
context Todo
slice "Add Entry" {
  ui Add Screen
  command Add Entry
  event Entry Added @Todo
}
slice "Notify" {
  view Entries To Notify from "Entry Added"
  ui Entries Screen
}
slice "Expire" {
  ui Expire Screen
  command Expire Entry
  event Entry Expired @Todo loops-to "Entries To Notify"
}
`);
    expect(diags).toHaveLength(0);
  });

  it("resolves to the LATEST earlier instance when the view has been re-declared with `again`", () => {
    const diags = diagsFor(`
context Todo
slice "Add Entry" {
  ui Add Screen
  command Add Entry
  event Entry Added @Todo
}
slice "Notify" {
  view Entries To Notify from "Entry Added"
  ui Entries Screen
}
slice "Refresh" {
  ui Refresh Screen
  command Refresh Entries
  event Entries Refreshed @Todo
}
slice "Notify Again" {
  view Entries To Notify again from "Entries Refreshed"
  ui Entries Screen Again
}
slice "Expire" {
  ui Expire Screen
  command Expire Entry
  event Entry Expired @Todo loops-to "Entries To Notify"
}
`);
    expect(diags).toHaveLength(0);
    const model = modelFrom(`
context Todo
slice "Add Entry" {
  command Add Entry
  event Entry Added @Todo
}
slice "Notify" {
  view Entries To Notify from "Entry Added"
}
slice "Refresh" {
  command Refresh Entries
  event Entries Refreshed @Todo
}
slice "Notify Again" {
  view Entries To Notify again from "Entries Refreshed"
}
slice "Expire" {
  command Expire Entry
  event Entry Expired @Todo loops-to "Entries To Notify"
}
`);
    const evt = model.byName.get("entry expired")![0];
    const target = resolveLoopsToTarget(model, evt, "Entries To Notify");
    // the SECOND ("again") instance, not the first — same "latest" rule as a reaction's `from`
    expect(target?.sliceIndex).toBe(3);
  });

  it("errors `loops-to-forward` when the target is the same slice or later, naming `from` on a later `view … again` instance as the alternative", () => {
    const diags = diagsFor(`
context Todo
slice "Earlier" {
  command Do Earlier
  event Earlier Done @Todo
}
slice "Later" {
  view Later View from "Earlier Done"
  event Later Event loops-to "Later View"
}
`);
    const forward = diags.filter((d) => d.code === "loops-to-forward");
    expect(forward).toHaveLength(1);
    expect(forward[0]).toMatchObject({ severity: "error" });
    expect(forward[0].message).toContain("time flows left to right");
    expect(forward[0].message).toContain('event "Later Event"');
    expect(forward[0].message).toContain('loops-to "Later View"');
    expect(forward[0].message).toContain("not earlier on the timeline");
    expect(forward[0].message).toContain("`from` on a later `view Later View again` instance");
  });

  it("errors `loops-to-forward` when the named view's only instance is strictly later", () => {
    const diags = diagsFor(`
context Todo
slice "Earlier" {
  command Do Earlier
  event Earlier Event loops-to "Todo List"
}
slice "Later" {
  view Todo List
}
`);
    const forward = diags.filter((d) => d.code === "loops-to-forward");
    expect(forward).toHaveLength(1);
    expect(forward[0].message).toContain("not earlier on the timeline");
  });

  it("errors `loops-to-unresolved` when no view by that name exists", () => {
    const diags = diagsFor(`
context Todo
slice "S" {
  command Do Thing
  event Thing Done @Todo loops-to "No Such View"
}
`);
    const unresolved = diags.filter((d) => d.code === "loops-to-unresolved");
    expect(unresolved).toHaveLength(1);
    expect(unresolved[0]).toMatchObject({ severity: "error" });
    expect(unresolved[0].message).toBe('event "Thing Done" loops-to unknown read model "No Such View"');
  });

  it("errors `loops-to-unresolved` with the kind-mismatch courtesy when the name resolves to a non-view", () => {
    const diags = diagsFor(`
context Todo
slice "S" {
  command Do Thing
  event Thing Done @Todo loops-to "Do Thing"
}
`);
    const unresolved = diags.filter((d) => d.code === "loops-to-unresolved");
    expect(unresolved).toHaveLength(1);
    expect(unresolved[0].message).toBe(
      'event "Thing Done" loops-to "Do Thing", which is a command, not a read model — `loops-to` names the view this event re-feeds',
    );
  });

  it("only valid on event — a parse error on any other kind", () => {
    expect(() =>
      normalize(
        parse(`
slice "S" {
  command Do Thing loops-to "Entries To Notify"
}
`),
      ),
    ).toThrow(/loops-to.*only valid on event/);
  });

  it("MIL-74: covers the trailing-clause-after-`{ fields }`-block leftover path", () => {
    const model = modelFrom(`
slice "S" {
  event E { f: String } loops-to "V"
}
`);
    const evt = model.byName.get("e")![0];
    expect(evt.loopsTo).toEqual(["V"]);
  });

  it("MIL-82: a title-cased free-text event name containing the words is untouched", () => {
    const model = modelFrom(`
slice "S" {
  event Widget Loops To Cabinet
}
`);
    const evt = model.byName.get("widget loops to cabinet")?.[0];
    expect(evt).toBeDefined();
    expect(evt!.loopsTo).toBeUndefined();
  });

  it("accumulates multiple `loops-to \"A\" loops-to \"B\"` clauses in declaration order", () => {
    const model = modelFrom(`
slice "A" {
  view Alpha
}
slice "B" {
  view Beta
}
slice "C" {
  event Thing Done loops-to "Alpha" loops-to "Beta"
}
`);
    const evt = model.byName.get("thing done")![0];
    expect(evt.loopsTo).toEqual(["Alpha", "Beta"]);
  });

  it("also accepts the comma-joined form `loops-to \"A\", \"B\"`", () => {
    const model = modelFrom(`
slice "A" {
  view Alpha
}
slice "B" {
  view Beta
}
slice "C" {
  event Thing Done loops-to "Alpha", "Beta"
}
`);
    const evt = model.byName.get("thing done")![0];
    expect(evt.loopsTo).toEqual(["Alpha", "Beta"]);
  });

  it("both-ends: a resolved loops-to counts as consumption — no `event-unread` warning", () => {
    const diags = diagsFor(`
context Todo
slice "Add Entry" {
  ui Add Screen
  command Add Entry
  event Entry Added @Todo
}
slice "Notify" {
  view Entries To Notify from "Entry Added"
  ui Entries Screen
}
slice "Expire" {
  ui Expire Screen
  command Expire Entry
  event Entry Expired @Todo loops-to "Entries To Notify"
}
`);
    expect(diags.some((d) => d.code === "both-ends-of-a-flow/event-unread")).toBe(false);
  });

  it("both-ends: an UNRESOLVED loops-to does NOT count as consumption — event-unread still fires alongside loops-to-unresolved", () => {
    const diags = diagsFor(`
context Todo
slice "S" {
  command Do Thing
  event Thing Done @Todo loops-to "No Such View"
}
`);
    expect(diags.some((d) => d.code === "both-ends-of-a-flow/event-unread")).toBe(true);
    expect(diags.some((d) => d.code === "loops-to-unresolved")).toBe(true);
  });

  it("R12 fixture: the shared room-booking/waitlist loop-back model compiles warning-free", () => {
    expect(diagsFor(LOOP_FIXTURE)).toHaveLength(0);
  });
});

// MIL-235: a `consumes` contract ref names a public element by kind + slug only, so public
// names must be unique per kind within one model.
describe("resources: a view's `resource` clause and `api per-resource` (GH #612)", () => {
  const codes = ["view-resource-unknown-context", "api-resource-unresolved", "api-resource-name-collision"];
  const resourceDiags = (src: string) => diagsFor(src).filter((d) => codes.includes(d.code));
  const BODY = `context Orders
context Billing
slice "Submit" {
  ui Cart
  command Submit Order public
  event Order Submitted @Orders
}
slice "Open" {
  view Open Orders public from "Order Submitted"
  ui Board
}
`;

  it("is silent on a model that uses neither clause, and on a well-formed model that uses both", () => {
    expect(resourceDiags(BODY)).toEqual([]);
    expect(resourceDiags(`model "Shop" api per-resource\n${BODY}`)).toEqual([]);
    expect(resourceDiags(`model "Shop" api per-resource\n${BODY.replace("view Open Orders public", "view Open Orders resource Billing public")}`)).toEqual([]);
  });

  it("errors `view-resource-unknown-context` when `resource` names no context — with or without the header clause, public or not", () => {
    for (const header of ["", `model "Shop" api per-resource\n`]) {
      const diags = resourceDiags(`${header}${BODY.replace("view Open Orders public", "view Open Orders resource Shipping")}`);
      expect(diags, header).toHaveLength(1);
      expect(diags[0]).toMatchObject({ code: "view-resource-unknown-context", severity: "error", line: header === "" ? 9 : 10 });
      expect(diags[0].message).toBe(
        'view "Open Orders" has `resource Shipping`, but the model has no context "Shipping" — its contexts are "Orders", "Billing" ' +
          '(quote a name of several words: `resource "Order Management"`)',
      );
    }
    // Context names match exactly, as `@Context` tags do.
    expect(resourceDiags(BODY.replace("view Open Orders public", "view Open Orders resource orders"))).toHaveLength(1);
  });

  it("errors `api-resource-unresolved` for a public command or view with no context — only under `api per-resource`", () => {
    const loose = `${BODY}slice "Poke" {\n  ui Poker\n  command Poke public\n}\nslice "Orphan" {\n  view Orphan public\n  ui Orphanage\n}\nslice "Internal" {\n  view Hidden\n  ui Hider\n}\n`;
    expect(resourceDiags(loose)).toEqual([]);
    const diags = resourceDiags(`model "Shop" api per-resource\n${loose}`);
    expect(diags.map((d) => d.code)).toEqual(["api-resource-unresolved", "api-resource-unresolved"]);
    expect(diags[0].message).toBe(
      'public command "Poke" has no resource: its slice records no event, so it has no context — `api per-resource` needs one to choose the command\'s interface',
    );
    expect(diags[1].message).toBe(
      'public view "Orphan" has no resource: it has no source event to take a context from — add `resource <Context>` to the view (`api per-resource` needs one to choose its interface)',
    );
    // The clause is the fix for the view.
    expect(resourceDiags(`model "Shop" api per-resource\n${loose.replace("view Orphan public", "view Orphan resource Billing public")}`).map((d) => d.message)).toEqual([
      diags[0].message,
    ]);
  });

  it("errors `api-resource-name-collision` for an interface named Events, like another context's, or like a contract declaration", () => {
    const one = (context: string, extra = "") =>
      `model "Shop" api per-resource\n${extra}slice "Submit" {\n  ui Cart\n  command Submit Order public\n  event Order Submitted @${context}\n}\n`;
    expect(resourceDiags(one("Orders"))).toEqual([]);
    expect(resourceDiags(one("Events")).map((d) => d.message)).toEqual([
      'context "Events" would generate `interface Events`, the same name as `interface Events`, which holds the model\'s public events — ' +
        "rename one of them (`api per-resource` names each interface after its context)",
    ]);
    // A command, event, view, type, scalar or enum the contract declares under the same name.
    expect(resourceDiags(one("Submit order")).map((d) => d.message)).toEqual([
      'context "Submit order" would generate `interface SubmitOrder`, the same name as the contract\'s declaration for command "Submit Order" — ' +
        "rename one of them (`api per-resource` names each interface after its context)",
    ]);
    const typed = `model "Shop" api per-resource\ntype Money { amount: decimal }\ntype Unused { a: string }\nslice "Submit" {\n  ui Cart\n  command Submit Order public { total: Money }\n  event Order Submitted @CONTEXT\n}\n`;
    expect(resourceDiags(typed.replace("CONTEXT", "money")).map((d) => d.message)).toEqual([
      'context "money" would generate `interface Money`, the same name as the contract\'s declaration for type "Money" — ' +
        "rename one of them (`api per-resource` names each interface after its context)",
    ]);
    // A declared type the public surface does not reach is not in the contract: no collision.
    expect(resourceDiags(typed.replace("CONTEXT", "Unused"))).toEqual([]);

    // Two contexts whose names PascalCase alike: the second one is refused.
    const twins = `model "Shop" api per-resource\ncontext Order Mgmt\ncontext order-mgmt\nslice "A" {\n  ui Cart\n  command Submit Order public\n  event Order Submitted @Order Mgmt\n}\nslice "B" {\n  ui Desk\n  command Cancel Order public\n  event Order Cancelled @order-mgmt\n}\n`;
    const diags = resourceDiags(twins);
    expect(diags).toHaveLength(1);
    expect(diags[0]).toMatchObject({ code: "api-resource-name-collision", severity: "error", line: 11 });
    expect(diags[0].message).toContain('context "order-mgmt" would generate `interface OrderMgmt`, the same name as the interface of context "Order Mgmt"');
    // No collision without the header clause, or while only one of the twins has a public operation.
    expect(resourceDiags(twins.replace(" api per-resource", ""))).toEqual([]);
    expect(resourceDiags(twins.replace("command Cancel Order public", "command Cancel Order"))).toEqual([]);
  });
});

describe("public-name-not-unique (MIL-235)", () => {
  const TWO_PUBLIC = `model "Shop"
slice "Place" {
  ui Screen @Customer
  command Place Order
  event Order Placed @Order public
}
slice "Replace" {
  ui Other @Customer
  command Replace Order
  event Order-Placed @Order public
}
`;

  it("errors when two public events slug alike, with an exact message and both refs", () => {
    const d = diagsFor(TWO_PUBLIC).filter((x) => x.code === "public-name-not-unique");
    expect(d).toEqual([
      {
        severity: "error",
        code: "public-name-not-unique",
        message:
          '2 public events share the contract name "event.order-placed" ("Order Placed" line 5, "Order-Placed" line 10) ' +
          "— a consumer's `consumes <model>:event.order-placed` could not tell them apart; rename one or drop `public` from it",
        line: 10,
        refs: ["place/event.order-placed", "replace/event.order-placed"],
      },
    ]);
  });

  it("is silent when only one of them is public, when the kinds differ, and for a view's `again` instance", () => {
    expect(diagsFor(TWO_PUBLIC.replace("event Order-Placed @Order public", "event Order-Placed @Order")).map((x) => x.code)).not.toContain(
      "public-name-not-unique",
    );
    const KINDS = `slice "A" {
  ui Screen @Customer
  command Place Order
  event Orders @Order public
}
slice "B" {
  view Orders public from "Orders"
}
`;
    expect(diagsFor(KINDS).map((x) => x.code)).not.toContain("public-name-not-unique");
    const AGAIN = `slice "A" {
  ui Screen @Customer
  command Place Order
  event Order Placed @Order
}
slice "B" {
  view Orders public from "Order Placed"
}
slice "C" {
  ui Edit @Customer
  command Edit Order
  event Order Edited @Order
}
slice "D" {
  view Orders again public from "Order Edited"
}
`;
    expect(diagsFor(AGAIN).map((x) => x.code)).not.toContain("public-name-not-unique");
  });

  it("never resolves `consumes` during validate: an unknown model/element ref is clean here (compile isolation)", () => {
    const d = diagsFor(`model "F"
slice "In" {
  translation Intake consumes nowhere:event.nothing
  command Accept
  event Accepted
}
`);
    expect(d.filter((x) => x.severity === "error")).toEqual([]);
    expect(d.map((x) => x.code)).not.toContain("consumes-unknown-model");
  });
});

describe("public-field-type-unresolved (MIL-237, strict public types)", () => {
  const TABLE = "string, text, int, long, decimal, boolean, uuid, date, datetime, duration, bytes";
  const codes = (src: string) => diagsFor(src).filter((d) => d.code === "public-field-type-unresolved");

  it("errors on a public field whose type is outside the table, naming element, field, type and the table", () => {
    const d = codes(`slice "S" {\n  command Do public { total: Money }\n  event Done @D\n}\n`);
    expect(d).toEqual([
      {
        severity: "error",
        code: "public-field-type-unresolved",
        message: `public command "Do" field "total" has type "Money", which is not a public type — use ${TABLE} (case-insensitive), X[] of one of these or of a declared type, or a declared type`,
        line: 2,
        refs: ["s/command.do"],
      },
    ]);
  });

  it("errors on an untyped public field", () => {
    const d = codes(`slice "S" {\n  command Do\n  event Done @D public { orderId }\n}\n`);
    expect(d.map((x) => x.message)).toEqual([
      `public event "Done" field "orderId" has no type — use ${TABLE} (case-insensitive), X[] of one of these or of a declared type, or a declared type`,
    ]);
  });

  it("accepts every table entry case-insensitively, X[] of an entry or a declared type, and a declared type", () => {
    const src = `type Line { sku: string, qty: int }
slice "S" {
  command Do
  event Done @D public {
    a: STRING, b: Text, c: int, d: long, e: decimal, f: boolean, g: UUID, h: date, i: DateTime, j: duration, k: bytes
    l: uuid[], m: Line, n: Line[], o?: text
  }
}
`;
    expect(codes(src)).toEqual([]);
  });

  it("checks declared types reachable from a public element (transitively), attributing the first reacher", () => {
    const src = `type Inner { x: Weird }
type Outer { inner: Inner, bad: List<string> }
type Unreached { y: Whatever }
slice "S" {
  command Do
  event Done @D public { o: Outer }
}
`;
    expect(codes(src).map((d) => [d.message.split(" — ")[0], d.refs])).toEqual([
      ['type "Inner" field "x" (reachable from public event "Done") has type "Weird", which is not a public type', ["types/inner"]],
      ['type "Outer" field "bad" (reachable from public event "Done") has type "List<string>", which is not a public type', ["types/outer"]],
    ]);
  });

  it("leaves internal elements' free-text types alone", () => {
    expect(codes(`slice "S" {\n  command Do { total: Money, items: List<LineItem> }\n  event Done @D { x }\n}\n`)).toEqual([]);
  });

  it("a declared identity scalar satisfies the strict table directly, bare and as an array", () => {
    expect(
      codes(`scalar OrderId: uuid\nslice "S" {\n  command Do\n  event Done @D public { a: OrderId, b: OrderId[] }\n}\n`),
    ).toEqual([]);
  });

  it("a declared enum satisfies the strict table directly, bare and as an array (GH #478)", () => {
    expect(
      codes(`enum OrderStatus { placed, shipped }\nslice "S" {\n  command Do\n  event Done @D public { a: OrderStatus, b: OrderStatus[] }\n}\n`),
    ).toEqual([]);
  });
});

describe("scalar declarations (GH #477)", () => {
  const codesOf = (src: string, code: string) => diagsFor(src).filter((d) => d.code === code);

  it("scalar-unknown-base: errors when the base isn't a public scalar table entry, naming the table", () => {
    const TABLE = "string, text, int, long, decimal, boolean, uuid, date, datetime, duration, bytes";
    const d = codesOf(`scalar OrderId: Money\nslice "S" {\n  command Do\n}\n`, "scalar-unknown-base");
    expect(d).toEqual([
      {
        severity: "error",
        code: "scalar-unknown-base",
        message: `scalar "OrderId" names base "Money", which is not a public scalar table entry — use ${TABLE} (case-insensitive)`,
        line: 1,
        refs: ["scalars/orderid"],
      },
    ]);
  });

  it("scalar-unknown-base: accepts every table entry case-insensitively", () => {
    const src = `
scalar A: STRING
scalar B: Text
scalar C: int
scalar D: long
scalar E: decimal
scalar F: boolean
scalar G: UUID
scalar H: date
scalar I: DateTime
scalar J: duration
scalar K: bytes
slice "S" {
  command Do
}
`;
    expect(codesOf(src, "scalar-unknown-base")).toEqual([]);
  });

  it("scalar-duplicate-name: errors when the same scalar name is declared twice, naming both lines", () => {
    const d = codesOf(`scalar OrderId: uuid\nscalar OrderId: string\nslice "S" {\n  command Do\n}\n`, "scalar-duplicate-name");
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({ severity: "error", line: 1, message: expect.stringContaining('scalar "OrderId" is declared 2 times') });
    expect(d[0].refs).toHaveLength(2);
  });

  it("scalar-type-name-collision: errors when a scalar and a declared type share a name", () => {
    const d = codesOf(`scalar Money: string\ntype Money { amount: int }\nslice "S" {\n  command Do\n}\n`, "scalar-type-name-collision");
    expect(d).toHaveLength(1);
    expect(d[0].severity).toBe("error");
    expect(d[0].refs).toEqual(expect.arrayContaining(["types/money", "scalars/money"]));
  });

  it("scalar-type-name-collision: fires the same way when the `type` is declared first (checked both directions)", () => {
    const d = codesOf(`type Money { amount: int }\nscalar Money: string\nslice "S" {\n  command Do\n}\n`, "scalar-type-name-collision");
    expect(d).toHaveLength(1);
  });

  it("a model with no scalar/type collision and a valid base is clean", () => {
    const d = diagsFor(`scalar OrderId: uuid\nslice "S" {\n  command Do public { a: OrderId }\n}\n`);
    expect(d.filter((x) => x.severity === "error")).toEqual([]);
  });
});

describe("enum declarations (GH #478)", () => {
  const codesOf = (src: string, code: string) => diagsFor(src).filter((d) => d.code === code);

  it("enum-empty: errors when the enum has no members", () => {
    const d = codesOf(`enum OrderStatus {}\nslice "S" {\n  command Do\n}\n`, "enum-empty");
    expect(d).toEqual([
      {
        severity: "error",
        code: "enum-empty",
        message: 'enum "OrderStatus" has no members — give it at least one',
        line: 1,
        refs: ["enums/orderstatus"],
      },
    ]);
  });

  it("enum-duplicate-member: errors on a case-insensitive duplicate member within one enum", () => {
    const d = codesOf(`enum OrderStatus { placed, Placed }\nslice "S" {\n  command Do\n}\n`, "enum-duplicate-member");
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({
      severity: "error",
      line: 1,
      message: expect.stringContaining('enum "OrderStatus" has duplicate member "placed"/"Placed"'),
      refs: ["enums/orderstatus"],
    });
  });

  it("enum-duplicate-member: a model with no duplicate member is clean", () => {
    expect(codesOf(`enum OrderStatus { placed, shipped }\nslice "S" {\n  command Do\n}\n`, "enum-duplicate-member")).toEqual([]);
  });

  it("enum-duplicate-name: errors when the same enum name is declared twice, naming both lines", () => {
    const d = codesOf(`enum OrderStatus { placed }\nenum OrderStatus { shipped }\nslice "S" {\n  command Do\n}\n`, "enum-duplicate-name");
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({ severity: "error", line: 1, message: expect.stringContaining('enum "OrderStatus" is declared 2 times') });
    expect(d[0].refs).toHaveLength(2);
  });

  it("enum-name-collision: errors when an enum and a declared type share a name", () => {
    const d = codesOf(`enum Status { ok, error }\ntype Status { code: int }\nslice "S" {\n  command Do\n}\n`, "enum-name-collision");
    expect(d).toHaveLength(1);
    expect(d[0].severity).toBe("error");
    expect(d[0].refs).toEqual(expect.arrayContaining(["types/status", "enums/status"]));
  });

  it("enum-name-collision: fires the same way when the `type` is declared first (checked both directions)", () => {
    const d = codesOf(`type Status { code: int }\nenum Status { ok, error }\nslice "S" {\n  command Do\n}\n`, "enum-name-collision");
    expect(d).toHaveLength(1);
  });

  it("enum-name-collision: errors when an enum and a declared scalar share a name", () => {
    const d = codesOf(`enum Status { ok, error }\nscalar Status: string\nslice "S" {\n  command Do\n}\n`, "enum-name-collision");
    expect(d).toHaveLength(1);
    expect(d[0].severity).toBe("error");
    expect(d[0].refs).toEqual(expect.arrayContaining(["scalars/status", "enums/status"]));
  });

  it("enum-name-collision: fires the same way when the `scalar` is declared first (checked both directions)", () => {
    const d = codesOf(`scalar Status: string\nenum Status { ok, error }\nslice "S" {\n  command Do\n}\n`, "enum-name-collision");
    expect(d).toHaveLength(1);
  });

  it("a model with no enum collision, no duplicate member, and at least one member is clean", () => {
    const d = diagsFor(`enum OrderStatus { placed, shipped }\nslice "S" {\n  command Do public { a: OrderStatus }\n}\n`);
    expect(d.filter((x) => x.severity === "error")).toEqual([]);
  });
});

describe("duplicate-enum-ref (GH #478)", () => {
  it("warns when two enums share a kebab-slug export ref", () => {
    // Ref-collision diagnostics come from computeRefs(), not validate() — same split
    // `duplicate-scalar-ref`/`duplicate-type-ref` already have (see model/refs.ts).
    const model = modelFrom(`enum "Order Status" { a }\nenum "Order_Status" { b }\nslice "S" {\n  command Do\n}\n`);
    const d = computeRefs(model).diagnostics.filter((x) => x.code === "duplicate-enum-ref");
    expect(d).toHaveLength(1);
    expect(d[0].severity).toBe("warning");
  });
});

describe("owner-not-a-handle (MIL-234)", () => {
  const ownerDiags = (src: string) => diagsFor(src).filter((d) => d.code === "owner-not-a-handle");

  it("accepts GitHub users, org/teams and emails", () => {
    for (const owner of ["@alice", "@org/team", "@my-org/team.name_2", "@a", "dev@example.com", "first.last+tag@sub.example.org"]) {
      expect(ownerDiags(`model "M" owner "${owner}"\nslice "S" {\n  command Do\n}\n`), owner).toEqual([]);
    }
  });

  it("warns once per free-text entry, quoting the value and showing both accepted shapes", () => {
    const d = ownerDiags(`model "M" owner "Storefront team", "@org/ok", "org/team"\nslice "S" {\n  command Do\n}\n`);
    expect(d.map((x) => [x.severity, x.message])).toEqual([
      [
        "warning",
        'model owner "Storefront team" is not a CODEOWNERS handle — use a GitHub user or team ("@alice", "@org/team") or an email address ("name@example.com") so `em system codeowners` can route review to it',
      ],
      [
        "warning",
        'model owner "org/team" is not a CODEOWNERS handle — use a GitHub user or team ("@alice", "@org/team") or an email address ("name@example.com") so `em system codeowners` can route review to it',
      ],
    ]);
  });

  it("rejects handle-lookalikes", () => {
    for (const owner of ["@", "@-bad", "@org/", "@org/team/extra", "@org team", "a@b", "@ali ce"]) {
      expect(ownerDiags(`model "M" owner "${owner}"\n`), owner).toHaveLength(1);
    }
  });

  it("a model with no owner clause raises nothing", () => {
    expect(ownerDiags(`model "M"\n`)).toEqual([]);
  });
});

// MIL-265: `invariants/*` — the two model-only ID errors (model/validate.ts) and the three
// doc-aware advisories (catalog/invariantsValidate.ts).
describe("invariants/* (MIL-265)", () => {
  const codesOf = (diags: { code: string }[]) => diags.map((d) => d.code).filter((c) => c.startsWith("invariants/"));

  it("is silent on a model with no invariant line", () => {
    expect(codesOf(diagsFor(`slice "S" {\n  ui A\n  command Do\n  event Done\n}`))).toEqual([]);
  });

  it("errors on a model-declared ID that misses INV-<MNEMONIC>-<n>", () => {
    const diags = diagsFor(`slice "S" {\n  ui A\n  command Do\n  invariant INV-1 "r"\n  invariant INV-ORD-1\n  event Done\n  invariant INV-TOOLONG-2\n}`);
    const bad = diags.filter((d) => d.code === "invariants/malformed-id");
    expect(bad.map((d) => [d.severity, d.message, d.line, d.refs])).toEqual([
      [
        "error",
        'invariant "INV-1" on command "Do" does not match INV-<MNEMONIC>-<n> (a 2-4 character uppercase/digit mnemonic and a number, e.g. INV-ORD-1)',
        4,
        ["s/command.do"],
      ],
      [
        "error",
        'invariant "INV-TOOLONG-2" on event "Done" does not match INV-<MNEMONIC>-<n> (a 2-4 character uppercase/digit mnemonic and a number, e.g. INV-ORD-1)',
        7,
        ["s/event.done"],
      ],
    ]);
  });

  it("errors on the same ID declared twice anywhere in the model", () => {
    const diags = diagsFor(
      `slice "S" {\n  ui A\n  command Do\n  invariant INV-ORD-1 "r"\n  event Done\n}\nslice "T" {\n  ui B\n  command Redo\n  invariant INV-ORD-1 "again"\n  event Redone\n}`,
    );
    const dup = diags.filter((d) => d.code === "invariants/duplicate-id");
    expect(dup.map((d) => [d.severity, d.message, d.line, d.refs])).toEqual([
      [
        "error",
        'invariant "INV-ORD-1" is declared 2 times in the model: command "Do" (line 4), command "Redo" (line 10)',
        10,
        ["s/command.do", "t/command.redo"],
      ],
    ]);
  });
});

describe("validateInvariants — doc-aware invariants/* advisories (MIL-265)", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "em-invariants-"));
    writeInvariantFixture(dir, true);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const run = (src: string, mutate?: (m: ReturnType<typeof modelFrom>) => void) => {
    const model = modelFrom(src);
    mutate?.(model);
    return validateInvariants(model, computeRefs(model), dir);
  };

  it("the fixture is clean: cited model IDs and a doc-only INV-1 raise nothing", () => {
    expect(run(invariantFixtureModel(true))).toEqual([]);
  });

  it("doc-cites-undeclared: a doc mentions an ID nobody declares — no slice ref, so --slice-ready is unaffected", () => {
    writeFileSync(join(dir, "slices", "place-order.md"), PLACE_ORDER_DOC + "\n## Open Questions\n- [x] what about INV-ZZ-9?\n");
    expect(run(invariantFixtureModel(true))).toEqual([
      {
        severity: "warning",
        code: "invariants/doc-cites-undeclared",
        message:
          'slices/place-order.md (slice "place-order") cites INV-ZZ-9, which neither the model nor any slice doc\'s Invariants section declares',
      },
    ]);
  });

  it("doc-cites-undeclared fires on 1.13-style content too (a warning, never an error)", () => {
    // The doc-only variant: INV-ORD-2 is cited in a scenario but no Invariants section declares it.
    const diags = run(invariantFixtureModel(false));
    expect(diags.map((d) => [d.severity, d.code, d.message])).toEqual([
      [
        "warning",
        "invariants/doc-cites-undeclared",
        'slices/place-order.md (slice "place-order") cites INV-ORD-2, which neither the model nor any slice doc\'s Invariants section declares',
      ],
    ]);
  });

  it("declared-in-both: a model ID restated with the declaring label in a doc", () => {
    writeFileSync(
      join(dir, "slices", "place-order.md"),
      PLACE_ORDER_DOC.replace("- INV-ORD-1 — a zero-total", "- **INV-ORD-1:** Order total must be positive — a zero-total"),
    );
    expect(run(invariantFixtureModel(true))).toEqual([
      {
        severity: "warning",
        code: "invariants/declared-in-both",
        message:
          'invariant "INV-ORD-1" is declared in the model (command "Place Order") and restated as a rule in slices/place-order.md — keep the model line; in the doc, cite the ID and elaborate',
        line: 6,
      },
    ]);
  });

  it("public-command-without-invariants: neither the model nor the slice doc declares one", () => {
    // Both commands written `public` (MIL-237).
    const src = invariantFixtureModel(true)
      .replace(`  invariant INV-ORD-1 "Order total must be positive"\n`, "")
      .replace("command Place Order { orderId: UUID, total: decimal }", "command Place Order public { orderId: UUID, total: decimal }")
      .replace("command Cancel Order { orderId: UUID }", "command Cancel Order public { orderId: UUID }");
    const pcwi = (diags: { code: string }[]) => diags.filter((d) => d.code === "invariants/public-command-without-invariants");
    const compiledSrc = modelFrom(src);
    expect(compiledSrc.elements.filter((e) => e.kind === "command" && e.public).map((e) => e.name)).toEqual(["Place Order", "Cancel Order"]);
    // Place Order: no model invariant left, and its doc only CITES INV-ORD-1 (now undeclared
    // in the model, so extractInvariantIds counts the bullet as the doc's own declaration) —
    // the doc fallback keeps it quiet.
    expect(pcwi(run(src))).toEqual([]);
    // Cancel Order's doc declares INV-1 — quiet too. Strip the doc's Invariants section to see it fire.
    writeFileSync(join(dir, "slices", "cancel-order.md"), CANCEL_ORDER_DOC.split("## Invariants")[0]);
    expect(pcwi(run(src))).toEqual([
      {
        severity: "warning",
        code: "invariants/public-command-without-invariants",
        message:
          'public command "Cancel Order" declares no invariants in the model or in its slice doc — add an `invariant INV-<MNEMONIC>-<n> "rule"` line after it',
        line: 16,
        refs: ["cancel-order/command.cancel-order"],
      },
    ]);
  });
});

// GH #344: event-field-no-source checks the union of every command that records the event.
describe("event-field-no-source: union of recording commands (GH #344)", () => {
  const noSource = (src: string) => diagsFor(src).filter((d) => d.code === "fields-completeness/event-field-no-source");

  // The issue comment's model verbatim: A provides {a,b,c}, B provides {a,b}, both record Thing Created.
  const aFirst = `
slice "Create" {
  command A { a, b, c }
  event Thing Created { a, b, c }
}
slice "Create Variant" {
  command B { a, b }
  event Thing Created
}
`;
  // Mirror split: the first command lacks the field, the second (repeat's) command provides it.
  const bFirst = `
slice "Create" {
  command B { a, b }
  event Thing Created { a, b, c }
}
slice "Create Variant" {
  command A { a, b, c }
  event Thing Created
}
`;

  it("issue repro, full-field command first: no warning (bare repeat inherits, union covers c)", () => {
    expect(noSource(aFirst)).toHaveLength(0);
  });

  it("issue repro, mirror split (full-field command second): no warning", () => {
    expect(noSource(bFirst)).toHaveLength(0);
  });

  it("a field no recording command provides stays a warning, once, naming every recording command", () => {
    const src = aFirst.replace("event Thing Created { a, b, c }", "event Thing Created { a, b, c, d }");
    const diags = noSource(src);
    expect(diags).toHaveLength(1);
    expect(diags[0]).toMatchObject({
      severity: "warning",
      message: 'event "Thing Created" field "d" not provided by any of commands "A", "B"',
    });
    expect(diags[0].refs).toHaveLength(3);
  });

  it("a single recording command keeps the original single-command message", () => {
    const diags = noSource(`
slice "S" {
  command A { a }
  event Thing Created { a, z }
}
`);
    expect(diags.map((d) => d.message)).toEqual(['event "Thing Created" field "z" not provided by command "A"']);
  });

  it("a fieldless recording command in any slice keeps the check silent", () => {
    const src = aFirst.replace("command B { a, b }", "command B");
    expect(noSource(src)).toHaveLength(0);
  });

  it("`assigned` still opts a field out when the event repeats", () => {
    const src = aFirst.replace("event Thing Created { a, b, c }", "event Thing Created { a, b, c, d assigned }");
    expect(noSource(src)).toHaveLength(0);
  });

  it("command-second-intent fires on the pre-split model; its advised split passes both lints", () => {
    const dir = mkdtempSync(join(tmpdir(), "em-gh344-"));
    try {
      const both = (src: string) => {
        const model = normalize(parse(src));
        const refs = computeRefs(model);
        return {
          intent: validateInvariants(model, refs, dir).filter((d) => d.code === "command-second-intent"),
          noSource: validate(model, layout(model), refs).filter((d) => d.code === "fields-completeness/event-field-no-source"),
        };
      };
      const before = `
slice "Create" {
  command Create Thing { name, size, label }
  invariant INV-THG-1 "If \`label\` is set, it must be unique"
  invariant INV-THG-2 "When label is present, it must be short"
  event Thing Created { name, size, label }
}
`;
      const pre = both(before);
      expect(pre.intent).toHaveLength(1);
      expect(pre.intent[0].message).toContain("bare repeat of the event is legal");

      // The advised split: a separate command for the label case, recording the same event bare.
      const after = `
slice "Create" {
  command Create Thing { name, size }
  event Thing Created { name, size, label }
}
slice "Create Labelled" {
  command Create Labelled Thing { name, size, label }
  invariant INV-THG-1 "If \`label\` is set, it must be unique"
  event Thing Created
}
`;
      const post = both(after);
      expect(post.noSource).toHaveLength(0);
      expect(post.intent).toHaveLength(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
