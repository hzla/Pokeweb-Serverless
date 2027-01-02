import { DesmondClock, DesmondWorkerClock } from "./desmondClock";
import { DesmondRuntime } from "./desmondRuntime";
import type { WorkerCommand, WorkerEvent, WorkerRequest } from "./desmondWorkerProtocol";

function send(event: WorkerEvent): void {
  const transfers = event.type === "reply" && event.bytes ? [event.bytes.buffer] : [];
  self.postMessage(event, { transfer: transfers });
}

const pacer = new DesmondWorkerClock();
const meter = new DesmondClock((fps, presented) => send({ type: "fps", fps, presented }));
export let runtime: DesmondRuntime;
let loaded = false;
let timer: ReturnType<typeof setTimeout> | undefined;
const wake = new MessageChannel();
let posted = false;

function queue(): void {
  if (posted) return;
  posted = true;
  wake.port2.postMessage(null);
}

export function restart(): void {
  clearTimeout(timer);
  pacer.reset();
  meter.reset();
  if (loaded && !runtime.settings.paused && !runtime.settings.hidden) queue();
}

function fail(error: unknown): void {
  loaded = false;
  clearTimeout(timer);
  send({ type: "fatal", message: String(error) });
}

wake.port1.onmessage = () => {
  posted = false;
  if (!loaded || runtime.settings.paused || runtime.settings.hidden) return;
  try {
    const start = performance.now();
    const count = pacer.begin(start, runtime.settings.speed);
    runtime.batch(count);
    const end = performance.now();
    meter.completed(count, start, end);
    const delay = pacer.delay(end);
    // Always yield after one batch so input, pause and save requests can run.
    if (delay < 1) queue();
    else timer = setTimeout(queue, delay);
  } catch (error) {
    fail(error);
  }
};

async function request(data: WorkerRequest): Promise<Uint8Array | undefined> {
  switch (data.type) {
    case "init":
      runtime = new DesmondRuntime(data, send);
      await runtime.init(data);
      break;
    case "load":
      runtime.load(data);
      loaded = true;
      restart();
      break;
    case "state": return runtime.save();
    case "battery": return runtime.battery();
    case "restore":
      runtime.restore(data.bytes);
      restart();
      break;
  }
}

self.onmessage = ({ data }: MessageEvent<WorkerCommand>) => {
  if ("request" in data) {
    const { id } = data;
    void request(data.request).then(bytes => send({ type: "reply", id, bytes }),
      error => send({ type: "reply", id, error: String(error) }));
    return;
  }
  try {
    switch (data.type) {
      case "settings": {
        const before = runtime.settings;
        runtime.configure(data.settings);
        if (before.paused !== data.settings.paused || before.hidden !== data.settings.hidden ||
            before.speed !== data.settings.speed) restart();
        break;
      }
      case "step":
        if (loaded && runtime.settings.paused) runtime.batch(1);
        break;
      case "audio": runtime.audio = data.port; break;
      case "input": runtime.input = data.input; break;
    }
  } catch (error) {
    fail(error);
  }
};
