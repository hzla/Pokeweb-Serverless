// Test entry only. The regular worker does not expose memory or timing controls.
import { restart, runtime } from "../../src/pokeweb/desmondWorker";

Date.now = () => 1798664400000;
Object.assign(globalThis, { benchmarkRuntime: () => runtime, restart });
