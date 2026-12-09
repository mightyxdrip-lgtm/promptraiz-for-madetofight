export type ModelStatus = 'Getting the image model ready…' | 'Captioning on your device…';
type ModelResponse = { status: ModelStatus } | { result: string } | { error: string };

export function runBrowserModel(
  image: File,
  onStatus: (status: ModelStatus) => void,
  signal: AbortSignal,
): Promise<string> {
  if (signal.aborted) return Promise.reject(signal.reason);
  if (!('gpu' in navigator)) return Promise.reject(new Error('WebGPU is unavailable.'));

  return new Promise<string>((resolve, reject) => {
    const worker = new Worker(new URL('./browser-model.worker.ts', import.meta.url), { type: 'module' });
    let timeout = window.setTimeout(() => fail('The image model took too long to load.'), 120_000);

    function cleanup() {
      clearTimeout(timeout);
      signal.removeEventListener('abort', cancel);
      worker.terminate();
    }

    function fail(message: string) {
      cleanup();
      reject(new Error(message));
    }

    function cancel() {
      cleanup();
      reject(signal.reason);
    }

    signal.addEventListener('abort', cancel, { once: true });
    worker.onerror = () => fail('The image model could not start.');
    worker.onmessageerror = () => fail('The image model could not return a result.');
    worker.onmessage = ({ data }: MessageEvent<ModelResponse>) => {
      if ('status' in data) {
        onStatus(data.status);
        if (data.status === 'Captioning on your device…') {
          clearTimeout(timeout);
          timeout = window.setTimeout(() => fail('The image model took too long to respond.'), 25_000);
        }
      } else if ('error' in data) {
        fail(data.error);
      } else {
        cleanup();
        resolve(data.result);
      }
    };

    try {
      worker.postMessage(image);
    } catch {
      fail('The image could not be sent to the model.');
    }
  });
}
