import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("README carries the CI badge for main", async () => {
  const readme = await readFile(new URL("../README.md", import.meta.url), "utf8");
  assert.match(readme, /actions\/workflows\/ci\.yml\/badge\.svg\?branch=main/);
});
