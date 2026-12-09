import type { Florence2Processor, Tensor } from '@huggingface/transformers';
import type { ModelStatus } from './browser-model';

function report(status: ModelStatus) {
  self.postMessage({ status });
}

async function captionImage(file: File): Promise<string> {
  // Type the worker's subset of WebGPU independently of the main window's DOM types.
  const gpu = (navigator as Navigator & {
    gpu?: {
      requestAdapter(options: { powerPreference: 'low-power' }): Promise<{
        features: ReadonlySet<string>;
        info?: { isFallbackAdapter?: boolean };
      } | null>;
    };
  }).gpu;
  const adapter = await gpu?.requestAdapter({ powerPreference: 'low-power' });
  if (!adapter?.features.has('shader-f16') || adapter.info?.isFallbackAdapter) {
    throw new Error('This browser cannot run image captions on its GPU.');
  }

  report('Getting the image model ready…');
  const { env, Florence2ForConditionalGeneration, Florence2Processor, RawImage } = await import('@huggingface/transformers');
  env.allowLocalModels = false;
  if (env.backends.onnx.wasm) env.backends.onnx.wasm.numThreads = 1;

  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 768 / Math.max(bitmap.width, bitmap.height));
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
  try {
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Image canvas unavailable.');
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  } finally {
    bitmap.close();
  }

  const image = RawImage.fromCanvas(canvas);
  const id = 'onnx-community/Florence-2-base-ft';
  const revision = 'e88a44eaf3791a35eae0c5a47b3dbcd36e67eb6f';
  const processor = await Florence2Processor.from_pretrained(id, { revision }) as Florence2Processor;
  const model = await Florence2ForConditionalGeneration.from_pretrained(id, {
    revision,
    dtype: { embed_tokens: 'fp16', vision_encoder: 'fp16', encoder_model: 'q4', decoder_model_merged: 'q4' },
    device: 'webgpu',
  });

  report('Captioning on your device…');
  const task = '<MORE_DETAILED_CAPTION>';
  const inputs = await processor(image, processor.construct_prompts(task));
  const ids = await model.generate({ ...inputs, max_new_tokens: 64, do_sample: false });
  const [text] = processor.batch_decode(ids as Tensor, { skip_special_tokens: false });
  const caption = processor.post_process_generation(text, task, image.size)[task];
  if (typeof caption !== 'string' || !caption.trim() || /<loc_\d+>/.test(caption)) {
    throw new Error('No usable image caption was returned.');
  }
  return caption.trim();
}

self.onmessage = async ({ data }: MessageEvent<File>) => {
  try {
    self.postMessage({ result: await captionImage(data) });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : 'Image captioning failed.' });
  }
};
