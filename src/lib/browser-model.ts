export type TextRequest = {
  kind: 'text';
  prompt: string;
  instruction: string;
  maxTokens: number;
  schema?: object;
  compact: boolean;
};

export type ModelRequest = TextRequest | { kind: 'image'; image: Blob; compact: boolean };
type Input = Omit<TextRequest, 'compact'> | { kind: 'image'; image: Blob };

export type ModelStatus =
  | 'Getting the model ready…'
  | 'Getting the image model ready…'
  | 'Running on your device…'
  | 'Analyzing on your device…';

type ModelResponse = { status: ModelStatus } | { result: string } | { error: string };

let worker: Worker | undefined;
let pending: Promise<unknown> = Promise.resolve();

export function compactDevice() {
  const device = navigator as Navigator & { deviceMemory?: number };
  return matchMedia('(pointer: coarse)').matches || (device.deviceMemory ?? 8) < 8;
}

export function runBrowserModel(
  input: Input,
  onStatus: (status: ModelStatus) => void,
  signal: AbortSignal,
): Promise<string> {
  const task = pending.then(() => new Promise<string>((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }

    const compact = compactDevice();
    onStatus('Getting the model ready…');
    const current = worker ??= new Worker(new URL('./browser-model.worker.ts', import.meta.url), { type: 'module' });
    let timeout = window.setTimeout(() => fail('The model took too long to load.'), 180_000);

    function cleanup() {
      window.clearTimeout(timeout);
      signal.removeEventListener('abort', skip);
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

    function skip() {
      fail('Quick result requested.');
    }

    signal.addEventListener('abort', skip, { once: true });
    current.onerror = (event) => fail(event.message || 'Unable to start the browser model.');
    current.onmessageerror = () => fail('Unable to read the browser model response.');
    current.onmessage = ({ data }: MessageEvent<ModelResponse>) => {
      if ('status' in data) {
        onStatus(data.status);
        if (data.status.startsWith('Running') || data.status.startsWith('Analyzing')) {
          window.clearTimeout(timeout);
          timeout = window.setTimeout(() => fail('The model took too long to respond.'), compact ? 35_000 : 60_000);
        }
      }
      else if ('error' in data) fail(data.error);
      else {
        cleanup();
        resolve(data.result);
      }
    };

    try {
      current.postMessage({ ...input, compact });
    } catch {
      fail('Unable to send input to the browser model.');
    }
  }));
  pending = task.catch(() => {});
  return task;
}
