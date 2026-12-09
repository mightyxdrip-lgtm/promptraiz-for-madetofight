export type ModelRequest =
  | { kind: 'text'; prompt: string; instruction: string; maxTokens: number }
  | { kind: 'image'; image: Blob };

export type ModelStatus =
  | 'Preparing device model…'
  | `Downloading model… ${number} MB`
  | 'Running on your device…'
  | 'Analyzing on your device…';

type ModelResponse = { status: ModelStatus } | { result: string } | { error: string };

let worker: Worker | undefined;
let pending: Promise<unknown> = Promise.resolve();

export function runBrowserModel(request: ModelRequest, onStatus: (status: ModelStatus) => void): Promise<string> {
  const task = pending.then(() => new Promise<string>((resolve, reject) => {
    onStatus('Preparing device model…');
    const current = worker ??= new Worker(new URL('./browser-model.worker.ts', import.meta.url), { type: 'module' });

    // Bound the wait if the browser runs out of resources or a download stalls.
    const timeout = window.setTimeout(() => fail('The browser model took too long to respond.'), 240_000);

    function cleanup() {
      window.clearTimeout(timeout);
      current.onmessage = null;
      current.onerror = null;
      current.onmessageerror = null;
    }

    function fail(message: string) {
      cleanup();
      current.terminate();
      worker = undefined;
      reject(new Error(message));
    }

    current.onerror = (event) => fail(event.message || 'Unable to start the browser model.');
    current.onmessageerror = () => fail('Unable to read the browser model response.');
    current.onmessage = ({ data }: MessageEvent<ModelResponse>) => {
      if ('status' in data) onStatus(data.status);
      else if ('error' in data) {
        cleanup();
        reject(new Error(data.error));
      } else {
        cleanup();
        resolve(data.result);
      }
    };

    current.postMessage(request);
  }));
  pending = task.catch(() => {});
  return task;
}
