import { afterEach, expect, it, vi } from "vitest";
import { ENGINE_WORKER_PROTOCOL } from "./protocol";

const processRequest = vi.hoisted(() => vi.fn(() => ({ processed: "resultado" })));
vi.mock("../registry-engine", () => ({
  createRegistryEngine: () => ({ process: processRequest }),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.resetModules();
});

async function setup() {
  const scope = {
    location: { origin: "https://example.test" },
    postMessage: vi.fn(),
    onmessage: (_event: unknown) => {},
  };
  vi.stubGlobal("window", undefined);
  vi.stubGlobal("self", scope);
  await import("./engine.worker");
  const event = {
    target: scope,
    source: null,
    isTrusted: true,
    ports: [],
    origin: "",
    data: { protocol: ENGINE_WORKER_PROTOCOL, id: 1, input: { text: "prueba" } },
  };
  return { scope, event };
}

it("processes a dedicated channel with an empty or same-site origin", async () => {
  const { scope, event } = await setup();
  for (const origin of ["", scope.location.origin]) scope.onmessage({ ...event, origin });
  await Promise.resolve();
  expect(processRequest).toHaveBeenCalledTimes(2);
  expect(scope.postMessage).toHaveBeenCalledTimes(2);
});

it("rejects foreign, opaque, synthetic and non-dedicated messages before reading the payload", async () => {
  const { scope, event } = await setup();
  const read = vi.fn(() => event.data);
  for (const change of [
    { origin: "https://other.test" },
    { origin: "null" },
    { isTrusted: false },
    { source: {} },
    { target: {} },
    { ports: [{}] },
  ]) {
    scope.onmessage({
      ...event,
      ...change,
      get data() {
        return read();
      },
    });
  }
  vi.stubGlobal("window", scope);
  scope.onmessage(event);
  await Promise.resolve();
  expect(read).not.toHaveBeenCalled();
  expect(processRequest).not.toHaveBeenCalled();
  expect(scope.postMessage).not.toHaveBeenCalled();
});
