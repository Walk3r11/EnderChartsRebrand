import { runSimulatedPilot } from "../dist/pilot.js";

console.log(JSON.stringify(await runSimulatedPilot(), null, 2));
