/** A loader owns only its session's worker. Cancellation revokes old leases,
 * including loops between requests; a timeout or transport failure permits
 * recreation on a later request without reusing the failed worker.
 * No worker or source data is shared between mounted job sessions.
 */
import { loadRegistryEngine, type AsyncV4Engine } from "./engine-seam";
import { createWorkerEngine } from "./worker/worker-engine";

export type EngineLoader = () => Promise<AsyncV4Engine>;
export type CancellableEngineLoader = EngineLoader & { cancel(): void };

export function createDefaultEngineLoader(): CancellableEngineLoader {
  let worker: ReturnType<typeof createWorkerEngine> | null = null;
  let generation = 0;
  const loader: EngineLoader = async () => {
    const lease = generation;
    if (typeof Worker === "undefined") return loadRegistryEngine();
    return {
      async process(input) {
        if (generation !== lease) throw new Error("The engine worker was terminated.");
        if (!worker || worker.isFailed()) worker = createWorkerEngine();
        return worker.engine.process(input);
      },
    };
  };
  return Object.assign(loader, {
    cancel() {
      generation++;
      worker?.terminate();
      worker = null;
    },
  });
}
