import { createInterface } from "node:readline";

const dieOnCall = process.argv.includes("--die");
const rl = createInterface({ input: process.stdin });

function reply(id, ok, body) {
  process.stdout.write(JSON.stringify({ kind: "reply", id, ok, ...body }) + "\n");
}

rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);

  if (dieOnCall) {
    setTimeout(() => process.exit(1), 10);
    return;
  }

  if (msg.ch === "ping") {
    reply(msg.id, true, { value: { pong: true } });
  } else {
    reply(msg.id, false, { error: "UNKNOWN_CHANNEL" });
  }
});
