import { runBrowserModel, type ModelStatus } from './browser-model';
import { inspectImage, scanPromptSecurity } from './heuristics';
import { auditDraft, rewriteDraft } from './prompt-editor';
import { recordUsage } from './usage';

export interface AnalysisResult {
  overallScore: number;
  criteria: {
    clarity: number;
    context: number;
    constraints: number;
    persona: number;
    tone: number;
  };
  feedback: string[];
  missingElements: string[];
  security?: ReturnType<typeof scanPromptSecurity>;
}

export interface OptimizationResult {
  optimizedPrompt: string;
  logicBreakdown: string[];
}

export interface EnhancementResult {
  enhancedPrompt: string;
  category: string;
  improvements: string[];
}

export interface ImageToPromptResult {
  generatedPrompt: string;
  negativePrompt?: string;
  visualAnalysis: string[];
  style?: string;
  camera?: string;
  lighting?: string;
  colorPalette?: string[];
  confidence?: string;
  mode: 'visual' | 'caption';
}

function recordText<T>(feature: string, draft: string, attachedContext: string, action: () => T): T {
  const startedAt = performance.now();
  const result = action();
  recordUsage(feature, [draft, attachedContext].filter(Boolean).join('\n\n'), result, startedAt);
  return result;
}

export function analyzePrompt(draft: string, attachedContext = '') {
  return recordText('audit', draft, attachedContext, () => auditDraft({ draft, attachedContext }));
}

export function optimizePrompt(draft: string, attachedContext = ''): OptimizationResult {
  return recordText('optimize', draft, attachedContext, () => rewriteDraft({ draft, attachedContext }));
}

export function enhancePrompt(draft: string): EnhancementResult {
  return recordText('enhance', draft, '', () => {
    const { optimizedPrompt, logicBreakdown, category } = rewriteDraft({ draft });
    return { enhancedPrompt: optimizedPrompt, improvements: logicBreakdown, category };
  });
}

export async function imageToPrompt(
  image: File,
  preview: string,
  caption?: { onStatus: (status: ModelStatus) => void; signal: AbortSignal },
): Promise<ImageToPromptResult> {
  const startedAt = performance.now();
  const visual = await inspectImage(preview);
  let result: ImageToPromptResult = { ...visual, mode: 'visual' };
  if (caption) {
    const description = await runBrowserModel(image, caption.onStatus, caption.signal);
    result = { ...visual, generatedPrompt: description, visualAnalysis: [description, ...visual.visualAnalysis], mode: 'caption' };
  }
  recordUsage('image-to-prompt', '[Image upload; image not retained]', result, startedAt);
  return result;
}
