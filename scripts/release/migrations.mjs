import { resolve } from "node:path";
import process from "node:process";
import { compareMigrations, readManifest } from "./platform.mjs";

async function main(args) {
  const [action, previousPath, candidatePath] = args;
  if (action !== "compare" || args.length !== 3)
    throw new Error(
      "Usage: migrations.mjs compare <previous-manifest> <candidate-manifest>",
    );
  const [previous, candidate] = await Promise.all([
    readManifest(resolve(previousPath)),
    readManifest(resolve(candidatePath)),
  ]);
  const pending = compareMigrations(previous, candidate);
  console.log(
    JSON.stringify(
      {
        previous: previous.release,
        candidate: candidate.release,
        migrationHistory: "compatible-prefix",
        pending: pending.map(({ name }) => name),
        rollback: pending.length
          ? "verified-guarded-restore"
          : "stop-and-verify-previous-images",
      },
      null,
      2,
    ),
  );
}

main(process.argv.slice(2)).catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
