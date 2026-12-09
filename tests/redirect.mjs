// Redirect must write prover feedback to the worker's filesystem.
// Run with node tests/redirect.mjs [URL] against a locally built app.
import assert from "node:assert/strict";
import { launch } from "./launch.mjs";

const url = process.argv[2] ?? process.env.ROCQ_WEB_URL ?? "http://localhost:5173/";
const browser = await launch();
try {
  const page = await browser.newPage();
  await page.goto(url);
  await page.waitForFunction(() => window.rocq && document.querySelector(".log")?.textContent.includes("server ready"), null, { timeout: 120000 });
  const result = await page.evaluate(async () => {
    const client = window.rocq;
    const uri = "file:///workspace/RedirectTest.v";
    const lines = [
      "Definition redirect_answer := 42.",
      'Redirect "doc-output" Print redirect_answer.',
      'Redirect "outer-output" Redirect "inner-output" Check nat.',
      "Print redirect_answer.",
    ];
    client.open(uri, lines.join("\n"), 1);
    try {
      const position = { line: lines.length - 1, character: lines.at(-1).length - 1 };
      const plain = await client.goals(uri, 1, position, "After", "Str");
      const query = await client.run(uri, 1, position, 'Redirect "query-output" Print redirect_answer.');
      const read = async name => new TextDecoder().decode(await client.readFile("/workspace/" + name + ".out"));
      return {
        plain: plain.messages.map(m => m.text).join("\n"),
        doc: await read("doc-output"),
        query: await read("query-output"),
        outer: await read("outer-output"),
        inner: await read("inner-output"),
        queryFeedback: query.feedback.map(([, text]) => text).join("\n"),
      };
    } finally {
      client.close(uri);
    }
  });
  const answer = /redirect_answer\s*=\s*42\s*:\s*nat/;
  assert.match(result.plain, answer);
  assert.match(result.doc, answer);
  assert.match(result.query, answer);
  assert.match(result.inner, /nat\s*:\s*Set/);
  assert.doesNotMatch(result.outer, /nat\s*:\s*Set/);
  assert.doesNotMatch(result.queryFeedback, answer);
} finally {
  await browser.close();
}
