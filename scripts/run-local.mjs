import { spawn } from "node:child_process";
import process from "node:process";

const [command, ...args] = process.argv.slice(2);
if (!command) throw new Error("A workspace command is required.");

const child = spawn(command, args, { env: process.env, stdio: "inherit" });
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => child.kill(signal));
}
child.once("error", () => {
  console.error("Unable to start the workspace command.");
  process.exitCode = 1;
});
child.once("exit", (code, signal) => {
  process.exitCode = code ?? (signal === "SIGINT" ? 130 : 143);
});
