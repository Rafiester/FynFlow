import { describe, expect, it } from "vitest";
import {
  calculateNotification,
  calculatePushReport,
} from "@/lib/calculations/push-notification-report";
import { type ReportRow } from "./model";
import { applyPaste, parseTsv, planPaste, tsvCell } from "./paste";
import { parseCount, parseSentAt, parseSourceCtr } from "./source-values";

const row = (id: string, cells: ReportRow["cells"]): ReportRow => ({
  id,
  cells,
});

describe("notification report calculations", () => {
  it("derives only one missing identity count and keeps inconsistencies visible", () => {
    expect(
      calculateNotification(row("a", { sent: "4", failed: "0" })),
    ).toMatchObject({
      counts: { attempts: 4 },
      derived: "attempts",
    });
    expect(
      calculateNotification(row("a", { attempts: "9", failed: "2" })),
    ).toMatchObject({
      counts: { sent: 7 },
      derived: "sent",
    });
    expect(
      calculateNotification(row("a", { attempts: "9", sent: "9" })),
    ).toMatchObject({
      counts: { failed: 0 },
      derived: "failed",
    });
    expect(
      calculateNotification(row("a", { attempts: "1", sent: "4" })).warnings,
    ).toHaveLength(1);
    expect(
      calculateNotification(
        row("a", { attempts: "8", sent: "4", failed: "1" }),
      ),
    ).toMatchObject({
      counts: { attempts: 8, sent: 4, failed: 1 },
      warnings: ["Attempts differs from Sent + Failed."],
    });
    expect(
      calculateNotification(
        row("a", { attempts: "bad", sent: "4", failed: "1" }),
      ),
    ).toMatchObject({
      counts: { attempts: null },
      errors: { attempts: expect.any(String) },
    });
  });

  it("calculates weighted workbook CTR over eligible rows and shows gaps and anomalies", () => {
    const report = calculatePushReport(
      [
        row("a", {
          name: "Morning",
          delivered: "10",
          clicked: "1",
          closed: "4",
          sourceCtr: "50%",
        }),
        row("b", {
          name: "Evening",
          delivered: "90",
          clicked: "0",
          closed: "60",
          sourceCtr: "75%",
        }),
        row("c", {
          name: "Airplane",
          delivered: "0",
          clicked: "0",
          closed: "0",
        }),
        row("d", {
          name: "Incomplete",
          delivered: "50",
          clicked: "5",
          sentAt: "2027-02-01 00:20:00",
        }),
        row("e", {}),
      ],
      "2027-01",
    );
    expect(report).toMatchObject({
      notifications: 4,
      activeRows: 4,
      ctrRows: 2,
      ctr: 0.65,
      dateMismatches: 1,
    });
    expect(report.totals).toMatchObject({
      delivered: 150,
      clicked: 6,
      closed: 64,
    });
    expect(report.missing.closed).toBe(1);
    expect(
      report.details.map((detail) => [detail.ctr, detail.ctrDiffers]),
    ).toEqual([
      [0.5, false],
      [2 / 3, true],
      [null, false],
      [null, false],
      [null, false],
    ]);
    expect(
      calculateNotification(
        row("a", { delivered: "2", sent: "1", clicked: "1", closed: "4" }),
      ),
    ).toMatchObject({
      ctr: 2.5,
      warnings: [
        "Delivered exceeds Successfully Sent.",
        "Workbook CTR exceeds 100%.",
      ],
    });
  });

  it("keeps summed totals exact beyond the safe range for one count", () => {
    const report = calculatePushReport(
      [
        row("a", { clicked: String(Number.MAX_SAFE_INTEGER) }),
        row("b", { clicked: "2" }),
      ],
      "2027-01",
    );
    expect(report.totals.clicked).toBe(
      BigInt(Number.MAX_SAFE_INTEGER) + BigInt(2),
    );
  });

  it("ranks all records by clicks with stable ties, duplicate names and explicit zero", () => {
    const rows = Array.from({ length: 105 }, (_, i) =>
      row(String(i), { name: "Repeated", clicked: "6" }),
    );
    rows[2] = row("blank", { name: "Blank", clicked: "" });
    rows[3] = row("bad", { name: "Invalid", clicked: "-2" });
    rows[4] = row("draft", { clicked: "500" });
    rows[20] = row("low", { name: "Lowest", clicked: "0" });
    rows[104] = row("high", { name: "Highest", clicked: "95" });
    const report = calculatePushReport(rows, "2027-01");
    expect(
      report.top.map(({ id, name, clicked }) => [id, name, clicked]),
    ).toEqual([
      ["high", "Highest", 95],
      ["0", "Repeated", 6],
      ["1", "Repeated", 6],
    ]);
    expect(report.bottom.map(({ id }) => id)).toEqual(["low", "0", "1"]);
    const small = calculatePushReport(rows.slice(0, 1), "2027-01");
    expect(small.top).toEqual(small.bottom);
    expect(small.top).toHaveLength(1);
  });
});

describe("spreadsheet paste", () => {
  it("keeps quoted text, blank cells and inner blank rows, and ignores trailing empty rows", () => {
    expect(
      parseTsv(
        '\uFEFF"Full\tname\r\nwith ""quotes"""\t0\t\r\n\r\nOther\t2\n\t\n',
      ),
    ).toEqual([['Full\tname\r\nwith "quotes"', "0", ""], [""], ["Other", "2"]]);
    expect(() => parseTsv('"broken')).toThrow(/closing quote/);
    expect(tsvCell("=SUM(A1)")).toBe("'=SUM(A1)");
  });

  it.each([
    "8\tExample\t12\t11\t1\t10\t3\t5\t80%",
    "Example\t12\t11\t1\t10\t3\t5\t80%",
    "8\tExample\t2027-01-30 14:05:51\tSent\t12\t11\t1\t10\t3\t5\t80%",
    "Example\t2027-01-30 14:05:51\tSent\t12\t11\t1\t10\t3\t5\t80%",
    "No\tName\t\t\tTotal Attempts\tSuccessfully Sent\tFailed to Send\tDelivered\tClicked\tclosed\tCTR\n8\tExample\t2027-01-30 14:05:51\tSent\t12\t11\t1\t10\t3\t5\t80%",
    "DATE/TIME\tName\tClicked\tSTATUS\tTotal Attempts\tSuccessfully Sent\tFailed To Send\tDelivered\tClosed\tCTR\n2027-01-30 14:05:51\tExample\t3\tSent\t12\t11\t1\t10\t5\t80%",
  ])("loads recognized full table shapes and headers", (text) => {
    const plan = planPaste(parseTsv(text));
    expect(plan.needsMapping).toBe(false);
    const result = applyPaste([], plan.rows, plan.mapping, 0, () => "new");
    expect(result.rows[0]?.cells).toMatchObject({
      name: "Example",
      attempts: "12",
      sent: "11",
      failed: "1",
      delivered: "10",
      clicked: "3",
      closed: "5",
      sourceCtr: "80%",
    });
    if (text.includes("2027-01"))
      expect(result.rows[0]?.cells).toMatchObject({
        sentAt: "2027-01-30 14:05:51",
        status: "Sent",
      });
  });

  it("honors target offsets, expands the grid and leaves cells outside the paste intact", () => {
    const plan = planPaste(parseTsv("0\t\nwrong\n8\t9"), [
      "clicked",
      "closed",
      "sourceCtr",
    ]);
    expect(plan.needsMapping).toBe(false);
    expect(
      applyPaste(
        [
          row("a", {
            name: "Keep",
            clicked: "1",
            closed: "2",
            delivered: "40",
          }),
          row("b", { closed: "3" }),
        ],
        plan.rows,
        plan.mapping,
        0,
        () => "c",
      ),
    ).toEqual({
      overwritten: true,
      rows: [
        row("a", { name: "Keep", clicked: "0", closed: "", delivered: "40" }),
        row("b", { clicked: "wrong", closed: "3" }),
        row("c", { clicked: "8", closed: "9" }),
      ],
    });
    expect(
      planPaste(parseTsv("10\n20"), ["clicked", "closed"]).mapping,
    ).toEqual(["clicked"]);
    expect(
      planPaste(parseTsv("Delivered\tClicked\n1\t2"), ["clicked", "closed"])
        .needsMapping,
    ).toBe(true);
    expect(planPaste(parseTsv("Example\t3")).needsMapping).toBe(true);
  });

  it("routes a single known header and spots structural ambiguity before mapping counts", () => {
    expect(planPaste(parseTsv("Clicked\n5\n6"))).toMatchObject({
      mapping: ["clicked"],
      rows: [["5"], ["6"]],
      needsMapping: false,
    });
    expect(
      planPaste(parseTsv("12\tExample\t100\t90\t10\t80\t3\t0")),
    ).toMatchObject({ needsMapping: true });
    expect(
      planPaste(parseTsv("12\tExample\t2027-01-31\tSent\t100\t90\t10\t80\t3")),
    ).toMatchObject({ needsMapping: true });
  });

  it("validates counts, ratios and source-local timestamps without coercing invalid inputs", () => {
    for (const [raw, expected] of [
      ["0", 0],
      ["123456.0", 123456],
      ["2 345", 2345],
      ["12.345,00", 12345],
      ["1,234.00", 1234],
      ["1.2e3", 1200],
      ["9007199254740991", Number.MAX_SAFE_INTEGER],
      ["-1", null],
      ["6.5", null],
      ["1,234", null],
      ["", null],
      ["undefined", null],
      ["9007199254740992", null],
      ["9007199254740991.1", null],
      ["1e-350", null],
    ] as const)
      expect(parseCount(raw)).toBe(expected);
    expect(
      ["62.50%", ".625", "62.5", "0", "=SUM(A1)"].map(parseSourceCtr),
    ).toEqual([0.625, 0.625, null, 0, null]);
    expect(parseSentAt("2027-01-31 23:30:00")?.period).toBe("2027-01");
    expect(parseSentAt("2027-01-31T23:30:00Z")?.period).toBe("2027-02");
    expect(parseSentAt("2027-02-30")).toBeNull();
    expect(parseSentAt("45000.5")).toEqual({
      display: "2023-03-15 12:00:00",
      period: "2023-03",
    });
  });
});
