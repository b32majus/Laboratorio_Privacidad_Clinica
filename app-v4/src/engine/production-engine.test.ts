import { afterEach, describe, expect, it, vi } from "vitest";
import { createDefaultEngineLoader } from "./production-engine";
import { WORKER_REQUEST_DEADLINE_MS } from "./worker/worker-engine";
import type { RegistryEngineInput } from "./registry-engine";

const input: RegistryEngineInput = {
  text: "Control estable.",
  context: { mode: "fresh" },
  policyId: "standard",
};
class SilentWorker {
  static instances: SilentWorker[] = [];
  onmessage: Worker["onmessage"] = null;
  onerror: Worker["onerror"] = null;
  onmessageerror: Worker["onmessageerror"] = null;
  postMessage = vi.fn();
  terminate = vi.fn();
  constructor() {
    SilentWorker.instances.push(this);
  }
}
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  SilentWorker.instances = [];
});
describe("F-010 production lifecycle", () => {
  it("creates a fresh worker after timeout and revokes old leases on clear", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("Worker", SilentWorker);
    const loader = createDefaultEngineLoader();
    const engine = await loader();
    try {
      const first = engine.process(input).catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(WORKER_REQUEST_DEADLINE_MS);
      expect(await first).toMatchObject({ code: "processing-timeout" });
      expect(SilentWorker.instances).toHaveLength(1);
      expect(SilentWorker.instances[0].terminate).toHaveBeenCalledOnce();
      const second = engine.process(input).catch((error: unknown) => error);
      expect(SilentWorker.instances).toHaveLength(2);
      loader.cancel();
      expect(await second).toBeInstanceOf(Error);
      expect(SilentWorker.instances[1].terminate).toHaveBeenCalledOnce();
      await expect(engine.process(input)).rejects.toThrow(/terminated/i);
      expect(SilentWorker.instances).toHaveLength(2);
      const fresh = await loader();
      const third = fresh.process(input).catch((error: unknown) => error);
      expect(SilentWorker.instances).toHaveLength(3);
      loader.cancel();
      expect(await third).toBeInstanceOf(Error);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      loader.cancel();
    }
  });
  it("does not terminate another session's worker when clearing one loader", async () => {
    vi.stubGlobal("Worker", SilentWorker);
    const a = createDefaultEngineLoader(),
      b = createDefaultEngineLoader();
    try {
      const first = (await a()).process(input).catch((error: unknown) => error);
      const second = (await b()).process(input).catch((error: unknown) => error);
      a.cancel();
      expect(await first).toBeInstanceOf(Error);
      expect(SilentWorker.instances[0].terminate).toHaveBeenCalledOnce();
      expect(SilentWorker.instances[1].terminate).not.toHaveBeenCalled();
      b.cancel();
      expect(await second).toBeInstanceOf(Error);
    } finally {
      a.cancel();
      b.cancel();
    }
  });
});
