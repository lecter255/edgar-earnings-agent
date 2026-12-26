// CPU probes for the two heaviest jobs in the real app: reading a press release's tables, and
// relaying a streamed agent run. Each returns a checkable answer, so "it ran" can't pass for "it worked".
import { Parser } from "htmlparser2";

export function readTables(html) {
  const tables = [];
  let table, row, cell;
  const parser = new Parser({
    onopentag(name) {
      if (name === "table") tables.push((table = []));
      else if (name === "tr" && table) table.push((row = []));
      else if ((name === "td" || name === "th") && row) cell = "";
    },
    ontext(text) {
      if (cell !== undefined) cell += text;
    },
    onclosetag(name) {
      if ((name === "td" || name === "th") && row) {
        const value = (cell ?? "").replace(/\s+/g, " ").trim();
        if (value) row.push(value);
        cell = undefined;
      } else if (name === "table") {
        table = row = undefined;
      }
    },
  });
  parser.write(html);
  parser.end();
  return tables;
}

export function findRow(tables, label) {
  for (const table of tables) {
    for (const row of table) if (row[0]?.toLowerCase() === label) return row;
  }
  return null;
}

// About what a long brief produces: 4,000 text events decoded, parsed and sent on again.
export async function relayStream(events = 4000) {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const chunk = encoder.encode(
    `event: content_block_delta\ndata: ${JSON.stringify({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Revenue rose 12% " } })}\n\n`,
  );
  let sent = 0;
  const source = new ReadableStream({
    pull(controller) {
      if (sent++ < events) controller.enqueue(chunk);
      else controller.close();
    },
  });
  let relayed = 0;
  for await (const bytes of source) {
    const data = decoder.decode(bytes).split("\n")[1].slice(6);
    const event = JSON.parse(data);
    encoder.encode(`event: text\ndata: ${JSON.stringify({ text: event.delta.text })}\n\n`);
    relayed++;
  }
  return relayed;
}
