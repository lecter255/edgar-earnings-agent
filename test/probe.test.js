import { test } from "node:test";
import assert from "node:assert/strict";
import { findRow, readTables, relayStream } from "../smoke/probe.js";

test("reads a row out of a release table, across split text", () => {
  const html = "<p>Intro</p><table><tr><td>Total\n revenue</td><td></td><td>$</td><td>77,<b>673</b></td></tr></table>";
  assert.deepEqual(findRow(readTables(html), "total revenue"), ["Total revenue", "$", "77,673"]);
});

test("a missing row is null, not a guess", () => {
  assert.equal(findRow(readTables("<table><tr><td>Net income</td></tr></table>"), "total revenue"), null);
});

test("relays every event", async () => {
  assert.equal(await relayStream(25), 25);
});
