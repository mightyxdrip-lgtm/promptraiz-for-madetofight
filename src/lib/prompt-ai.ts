import { runBrowserModel, type ModelStatus } from './browser-model';
import { inspectImage, scanPromptSecurity } from './heuristics';
import { auditDraft, rewriteDraft } from './prompt-editor';
import { recordUsage } from './usage';
import { proofreadDraft, type ProofreadResult, type SpellingEdit } from './proofread';

export interface AnalysisResult {
  overallScore: number;
  category: string;
  criteria: {
    clarity: number;
    context: number;
    constraints: number;
    persona: number;
    tone: number;
  };
  feedback: string[];
  missingElements: string[];
  spellingEdits: SpellingEdit[];
  spellingSuggestions: SpellingEdit[];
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

export async function analyzePrompt(draft: string, attachedContext = '') {
  const startedAt = performance.now();
  const proofread = await proofreadDraft(draft);
  const result = auditDraft({ draft, attachedContext, proofread });
  recordUsage('audit', [draft, attachedContext].filter(Boolean).join('\n\n'), result, startedAt);
  return { result, proofread };
}

export function optimizePrompt(draft: string, attachedContext: string, proofread: ProofreadResult): OptimizationResult {
  const startedAt = performance.now();
  const { optimizedPrompt, logicBreakdown } = rewriteDraft({ draft, attachedContext, proofread });
  const result = { optimizedPrompt, logicBreakdown };
  recordUsage('optimize', [draft, attachedContext].filter(Boolean).join('\n\n'), result, startedAt);
  return result;
}

export async function enhancePrompt(draft: string): Promise<EnhancementResult> {
  const startedAt = performance.now();
  const proofread = await proofreadDraft(draft);
  const { optimizedPrompt, logicBreakdown, category } = rewriteDraft({ draft, proofread });
  const result = { enhancedPrompt: optimizedPrompt, improvements: logicBreakdown, category };
  recordUsage('enhance', draft, result, startedAt);
  return result;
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
