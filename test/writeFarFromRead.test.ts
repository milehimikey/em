// SPDX-License-Identifier: MIT
// GH #590: write-far-from-read (a write whose nearest same-storyline reader sits more than 2
// slices to its right) and again-batches-writes (an `again` instance taking the events of 3 or
// more separate writes).
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { compile } from "../src/pipeline.js";
import { RULES } from "../src/model/rules.js";
import { AGAIN_BATCH_MIN_WRITES, WRITE_READ_MAX_DISTANCE } from "../src/model/shapeLint.js";

const FAR = "write-far-from-read";
const BATCH = "again-batches-writes";
const of = (code: string, src: string) => compile(src).diagnostics.filter((d) => d.code === code);
const far = (src: string) => of(FAR, src);
const batch = (src: string) => of(BATCH, src);

const HEADER = `model "Shed"\npersona Neighbor\ncontext Loans\ncontext Tools\n`;
/** A State Change slice `<Verb> Tool` recording `Tool <Verb>ed`-style event `event`. */
const write = (command: string, event: string, extra = ""): string =>
  `slice "${command}" {\n  ui ${command} Form @Neighbor\n  command ${command}\n  event ${event} @Loans${extra}\n}\n`;
const read = (name: string, line: string): string => `slice "${name}" {\n  ${line}\n  ui ${name} Screen @Neighbor\n}\n`;
const storyline = (name: string, body: string, after = ""): string =>
  `storyline "${name}"${after ? ` after "${after}"` : ""} {\n${body}}\n`;

/** The issue's own shape: a storyline with a long run of State Change slices, the first view
 *  after the first write, and the "again" views at the far end taking every later event. */
const ISSUE_SHAPE =
  HEADER +
  storyline(
    "Run the shed",
    write("Register Tool", "Tool Registered") +
      read("Tool List", 'view Tool List from "Tool Registered"') +
      read("Tool History", 'view Tool History from "Tool Registered"') +
      write("Check Out Tool", "Tool Checked Out") +
      write("Extend Loan", "Loan Extended") +
      write("Report Damage", "Damage Reported") +
      write("Repair Tool", "Tool Repaired") +
      write("Return Tool", "Tool Returned") +
      write("Retire Tool", "Tool Retired") +
      read(
        "Tool List after changes",
        'view Tool List again from "Tool Checked Out", "Loan Extended", "Damage Reported", "Tool Repaired", "Tool Returned", "Tool Retired"',
      ) +
      read("Tool History after changes", 'view Tool History again from "Tool Checked Out", "Tool Returned"'),
  );

/** `gap` State Change slices between the write under test and the slice that reads it. */
const withGap = (gap: number, wrap: (body: string) => string = (b) => storyline("Lend", b)): string =>
  HEADER +
  wrap(
    write("Check Out Tool", "Tool Checked Out") +
      Array.from({ length: gap }, (_, i) => write(`Step ${i + 1}`, `Step ${i + 1} Done`) + "").join("") +
      read("My Loans", `view My Loans from "Tool Checked Out"${Array.from({ length: gap }, (_, i) => `, "Step ${i + 1} Done"`).join("")}`),
  );

describe(FAR, () => {
  it("fires on the issue's shape: every write more than 2 slices left of the batch continuation, with the distance and the reading slice", () => {
    const found = far(ISSUE_SHAPE);
    expect(found.map((d) => d.refs?.[0])).toEqual([
      "check-out-tool/command.check-out-tool",
      "extend-loan/command.extend-loan",
      "report-damage/command.report-damage",
      "repair-tool/command.repair-tool",
    ]);
    expect(found[0].severity).toBe("warning");
    expect(found[0].message).toBe(
      'command "Check Out Tool" (slice "Check Out Tool") records "Tool Checked Out", and the nearest view that reads it ' +
        'in storyline "Run the shed" is "Tool List" again in slice "Tool List after changes", 6 slices to its right (more than 2) — ' +
        "the picture does not show what this write changes; place the view straight after the write " +
        '(`view "Tool List" again from "Tool Checked Out"`), and keep a batch continuation for secondary views only (docs/storyline.md)',
    );
    expect(found[3].message).toContain('"Tool List" again in slice "Tool List after changes", 3 slices to its right');
  });

  it("names only the write in refs — its command and events, all under the write's slice key", () => {
    const found = far(ISSUE_SHAPE);
    expect(found[0].refs).toEqual(["check-out-tool/command.check-out-tool", "check-out-tool/event.tool-checked-out"]);
    for (const d of found) for (const ref of d.refs ?? []) expect(ref.startsWith(`${d.refs![0].split("/")[0]}/`)).toBe(true);
  });

  it("is quiet at exactly the threshold and fires one slice past it", () => {
    expect(WRITE_READ_MAX_DISTANCE).toBe(2);
    expect(far(withGap(0))).toEqual([]);
    expect(far(withGap(1))).toEqual([]); // reader 2 slices right of the write
    const found = far(withGap(2)); // reader 3 slices right
    expect(found).toHaveLength(1);
    expect(found[0].message).toContain('is "My Loans" in slice "My Loans", 3 slices to its right');
    // The nearest reader is the view's first declaration, so the fix is to show it earlier.
    expect(found[0].message).toContain('show "My Loans" straight after the write');
  });

  it("counts an `again` line written in the command's own slice as a reader beside the write", () => {
    const sugar = ISSUE_SHAPE.replace(
      '  event Loan Extended @Loans\n',
      '  event Loan Extended @Loans\n  view Tool List again from "Loan Extended"\n',
    );
    expect(compile(sugar).diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const before = far(ISSUE_SHAPE).map((d) => d.refs?.[0]);
    expect(before).toContain("extend-loan/command.extend-loan");
    expect(far(sugar).map((d) => d.refs?.[0])).not.toContain("extend-loan/command.extend-loan");
  });

  it("reads a model with no storylines as one storyline: the whole timeline", () => {
    const found = far(withGap(3, (b) => b));
    expect(found.map((d) => d.refs?.[0])).toEqual(["check-out-tool/command.check-out-tool", "step-1/command.step-1"]);
    expect(found[0].message).toContain('the nearest view that reads it on the timeline is "My Loans" in slice "My Loans", 4 slices to its right');
  });

  it("measures within the write's storyline: another storyline's slices in between do not count, and a reader only in another storyline is quiet", () => {
    // Reader only in another storyline (which declares `after`), four slices on: skipped in this version.
    const crossOnly =
      HEADER +
      storyline("Lend", write("Check Out Tool", "Tool Checked Out") + write("A", "A Done") + read("Steps", 'view Steps from "A Done"')) +
      storyline("Review", write("B", "B Done") + read("Bs", 'view Bs from "B Done"') + read("My Loans", 'view My Loans from "Tool Checked Out"'), "Lend");
    expect(compile(crossOnly).diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(far(crossOnly)).toEqual([]);
    // One storyline in two blocks with another story's four slices between them: the reader is the
    // storyline's very next slice (distance 1), whatever sits between the blocks on the timeline.
    const interleaved =
      HEADER +
      storyline("Lend", write("Check Out Tool", "Tool Checked Out")) +
      storyline("Other", write("A", "A Done") + read("As", 'view As from "A Done"') + write("B", "B Done") + read("Bs", 'view Bs from "B Done"')) +
      storyline("Lend", read("My Loans", 'view My Loans from "Tool Checked Out"'));
    expect(compile(interleaved).diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(far(interleaved)).toEqual([]);
    // A slice outside every storyline (in a model that has storylines) is left to slice-outside-storyline.
    const outside = withGap(4, (b) => b) + storyline("Other", write("Do Other", "Other Done") + read("Others", 'view Others from "Other Done"'));
    expect(far(outside)).toEqual([]);
    expect(of("slice-outside-storyline", outside).length).toBeGreaterThan(0);
  });

  it("skips a public event and an event consumed by a resolved loops-to", () => {
    const base = withGap(3);
    expect(far(base).map((d) => d.refs?.[0])).toContain("check-out-tool/command.check-out-tool");
    const pub = base.replace("event Tool Checked Out @Loans", "event Tool Checked Out @Loans public");
    expect(far(pub).map((d) => d.refs?.[0])).not.toContain("check-out-tool/command.check-out-tool");
    const looped =
      HEADER +
      storyline(
        "Lend",
        read("Queue", "view Queue").replace("view Queue", 'view Queue from "Tool Requested"').replace(/^/, write("Request Tool", "Tool Requested")) +
          write("Check Out Tool", "Tool Checked Out", ' loops-to "Queue"') +
          write("A", "A Done") +
          write("B", "B Done") +
          read("Late", 'view Late from "Tool Checked Out", "A Done", "B Done"'),
      );
    expect(compile(looped).diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(far(looped)).toEqual([]);
    expect(far(looped.replace(' loops-to "Queue"', "")).map((d) => d.refs?.[0])).toEqual(["check-out-tool/command.check-out-tool"]);
  });

  it("is satisfied by any one of a write's events: alternatives and several events are judged together, skips applied per event", () => {
    // `Tool Checked Out | Checkout Refused`: the refusal is read next door, the success far away.
    const alternatives =
      HEADER +
      storyline(
        "Lend",
        `slice "Check Out Tool" {\n  ui Checkout @Neighbor\n  command Check Out Tool\n  event Tool Checked Out | Checkout Refused @Loans\n}\n` +
          read("Refusals", 'view Refusals from "Checkout Refused"') +
          write("A", "A Done") +
          write("B", "B Done") +
          read("Late", 'view Late from "Tool Checked Out", "A Done", "B Done"'),
      );
    expect(compile(alternatives).diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(far(alternatives)).toEqual([]);
    // Drop the near reader: the write now fires, on the one event that has a same-storyline reader,
    // and refs still name every event of the write.
    const farOnly = alternatives.replace('view Refusals from "Checkout Refused"', 'view Refusals from "A Done"');
    const found = far(farOnly);
    expect(found.map((d) => d.refs)).toEqual([
      ["check-out-tool/command.check-out-tool", "check-out-tool/event.tool-checked-out", "check-out-tool/event.checkout-refused"],
    ]);
    // A public alternative does not excuse the write: the skip removes that event, the other still decides.
    const onePublic = farOnly.replace("Checkout Refused @Loans", "Checkout Refused public @Loans");
    if (compile(onePublic).diagnostics.every((d) => d.severity !== "error")) expect(far(onePublic)).toHaveLength(1);
  });

  it("judges each recording of a shared event (GH #279) by the nearest reader at or after that recording", () => {
    const shared =
      HEADER +
      storyline(
        "Lend",
        write("Check Out Tool", "Tool Checked Out") +
          read("My Loans", 'view My Loans from "Tool Checked Out"') +
          write("Check Out For Neighbor", "Tool Checked Out") +
          write("A", "A Done") +
          write("B", "B Done") +
          read("My Loans later", 'view My Loans again from "Tool Checked Out", "A Done", "B Done"'),
      );
    expect(compile(shared).diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    // The first recording is read next door; the second one's nearest reader is 3 slices right.
    expect(far(shared).map((d) => d.refs?.[0])).toEqual(["check-out-for-neighbor/command.check-out-for-neighbor"]);
  });

  it("counts an `updates from` source and an explicit event -> view arrow as reads", () => {
    const base = withGap(3);
    const updates = base.replace('view My Loans from "Tool Checked Out", "Step 1 Done"', 'view My Loans from "Step 1 Done" updates from "Tool Checked Out"');
    // Same distance either way: `updates from` is a read, so the finding is unchanged, not dropped as "unread".
    expect(far(updates).map((d) => d.refs?.[0])).toEqual(far(base).map((d) => d.refs?.[0]));
    const arrowOnly =
      HEADER +
      storyline(
        "Lend",
        write("Check Out Tool", "Tool Checked Out") + read("My Loans", 'view My Loans from "A Done"').replace(/^/, write("A", "A Done")),
      ) +
      'arrow "Tool Checked Out" -> "My Loans"\n';
    expect(far(arrowOnly)).toEqual([]); // the arrow's view is 2 slices right
  });

  it("leaves a write nothing reads to event-unread", () => {
    const unread = HEADER + storyline("Lend", write("Check Out Tool", "Tool Checked Out"));
    expect(far(unread)).toEqual([]);
    expect(of("both-ends-of-a-flow/event-unread", unread)).toHaveLength(1);
  });

  it("stays quiet on a write inside a run timeline-entity-clustered already reports, and speaks once that lint is quiet", () => {
    // Three @Loans writes then a @Loans-only view, in a model with a second write context: the clustered shape.
    const clustered = withGap(2, (b) => b) + write("Tag Tool", "Tool Tagged").replace("@Loans", "@Tools") + read("Tags", 'view Tags from "Tool Tagged"');
    expect(of("timeline-entity-clustered", clustered).map((d) => d.refs)).toEqual([["check-out-tool", "step-1", "step-2"]]);
    expect(far(clustered)).toEqual([]);
    // One context only: timeline-entity-clustered is exempt, so this lint reports the write.
    expect(of("timeline-entity-clustered", withGap(2, (b) => b))).toEqual([]);
    expect(far(withGap(2, (b) => b))).toHaveLength(1);
  });

  it("is a shape-family warning registered like the other shape lints", () => {
    expect(RULES[FAR]).toMatchObject({ severity: "warning", family: "shape", docAnchor: "shape" });
  });

  it("raises nothing on the shipped examples", () => {
    const files = readdirSync("examples").filter((f) => f.endsWith(".em")).map((f) => join("examples", f));
    for (const f of files) expect(far(readFileSync(f, "utf8")), f).toEqual([]);
  });
});

describe(BATCH, () => {
  it("fires on the issue's shape for the instance taking 6 writes, not the one taking 2", () => {
    const found = batch(ISSUE_SHAPE);
    expect(found).toHaveLength(1);
    expect(found[0].severity).toBe("warning");
    expect(found[0].refs).toEqual(["tool-list-after-changes/view.tool-list"]);
    expect(found[0].message).toBe(
      'view "Tool List" again (slice "Tool List after changes") reads events from 6 separate writes ' +
        '("Check Out Tool", "Extend Loan", "Report Damage", "Repair Tool", "Return Tool", "Retire Tool") — ' +
        "a batch continuation shows several steps at once, far from the writes that caused them; place the primary view straight " +
        "after each write (one `again` instance per write, naming only that write's event), and keep a batch continuation " +
        "for secondary views only (docs/storyline.md)",
    );
  });

  const BATCHED = (againFrom: string, between = "") =>
    HEADER +
    write("Register Tool", "Tool Registered") +
    read("Tool List", 'view Tool List from "Tool Registered"') +
    write("Check Out Tool", "Tool Checked Out") +
    write("Extend Loan", "Loan Extended") +
    between +
    write("Return Tool", "Tool Returned") +
    read("Tool List later", `view Tool List again from ${againFrom}`);

  it("is quiet below the threshold and fires at it", () => {
    expect(AGAIN_BATCH_MIN_WRITES).toBe(3);
    expect(batch(BATCHED('"Loan Extended", "Tool Returned"'))).toEqual([]);
    expect(batch(BATCHED('"Tool Checked Out", "Loan Extended", "Tool Returned"'))).toHaveLength(1);
  });

  it("never fires on a first declaration, however many writes it reads", () => {
    const first = HEADER + write("A", "A Done") + write("B", "B Done") + write("C", "C Done") + read("All", 'view All from "A Done", "B Done", "C Done"');
    expect(batch(first)).toEqual([]);
  });

  it("counts writes, not events: two events of one write are one write, and a reaction's event is not a write", () => {
    const twoEvents = BATCHED('"Loan Extended", "Extension Logged", "Tool Returned"').replace(
      "event Loan Extended @Loans",
      "event Loan Extended @Loans\n  event Extension Logged @Tools",
    );
    expect(compile(twoEvents).diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(batch(twoEvents)).toEqual([]);
    const reaction =
      `slice "Remind" {\n  processor Reminder from "Tool List"\n  command Send Reminder\n  event Reminder Sent @Loans\n}\n`;
    const withReaction = BATCHED('"Loan Extended", "Reminder Sent", "Tool Returned"', reaction);
    expect(compile(withReaction).diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(batch(withReaction)).toEqual([]);
  });

  it("counts each recording of a shared event (GH #279) since the previous instance that read it, and none an earlier instance already took", () => {
    // Three commands record `Tool Checked Out` before the one continuation that reads it.
    const shared =
      HEADER +
      write("Register Tool", "Tool Registered") +
      read("Tool List", 'view Tool List from "Tool Registered"') +
      write("Check Out Tool", "Tool Checked Out") +
      write("Check Out For Neighbor", "Tool Checked Out") +
      write("Check Out At Desk", "Tool Checked Out") +
      read("Tool List later", 'view Tool List again from "Tool Checked Out"');
    expect(compile(shared).diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(batch(shared).map((d) => d.refs)).toEqual([["tool-list-later/view.tool-list"]]);
    // A continuation straight after each recording: each instance takes one write.
    const stepwise =
      HEADER +
      write("Register Tool", "Tool Registered") +
      read("Tool List", 'view Tool List from "Tool Registered"') +
      ["Check Out Tool", "Check Out For Neighbor", "Check Out At Desk"]
        .map((c, i) => write(c, "Tool Checked Out") + read(`Tool List ${i + 2}`, 'view Tool List again from "Tool Checked Out"'))
        .join("");
    expect(compile(stepwise).diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(batch(stepwise)).toEqual([]);
    expect(far(stepwise)).toEqual([]);
  });

  it("is a shape-family warning registered like the other shape lints", () => {
    expect(RULES[BATCH]).toMatchObject({ severity: "warning", family: "shape", docAnchor: "shape" });
  });

  it("raises nothing on the shipped examples", () => {
    const files = readdirSync("examples").filter((f) => f.endsWith(".em")).map((f) => join("examples", f));
    for (const f of files) expect(batch(readFileSync(f, "utf8")), f).toEqual([]);
  });
});
