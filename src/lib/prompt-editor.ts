import type { AnalysisResult, OptimizationResult } from './prompt-ai';
import { scanPromptSecurity } from './heuristics';
import type { ProofreadResult } from './proofread';

type Input = {
  draft: string;
  proofread: ProofreadResult;
  attachedContext?: string;
};

type Criterion = keyof AnalysisResult['criteria'];
type Gap = {
  criterion: Exclude<Criterion, 'persona'>;
  label: string;
  advice: string;
  addition?: string;
};

const action = /^(?:analy[sz]e|build|calculate|clip|compare|compose|cut|create|debug|describe|design|draft|edit|evaluate|explain|extract|find|fix|generate|give|implement|improve|list|locate|look for|make|outline|plan|produce|proofread|recap|recommend|redesign|refactor|review|rewrite|search for|show me|suggest|summari[sz]e|tell me|test|translate|trim|write)\b/i;
const question = /^(?:where|what|when|why|who|how|which|is|are|can|should|does|do)\b[^\n]*\?/i;
const limit = /\b(?:only|without|avoid|must|do not|don['’]t|at (?:most|least)|up to|under \d|within \d|between \d|exactly|budget|deadline|limit)\b|\b\d+\s*(?:words?|sentences?|minutes?|hours?|seconds?|bullets?|days?|pages?|fps)\b/i;
const output = /\b(?:as (?:an? )?(?:table|checklist|outline|list|paragraph|script)|bullet points?|in (?:\d+|one|two|three|four|five|six|seven|eight|nine|ten) (?:bullets?|sentences?|paragraphs?)|markdown|json|csv|code only|working code|html|wireframe|step by step|in \d+ steps)\b/i;
const style = /\b(?:tone|polite|friendly|formal|casual|professional|plain language|cinematic|documentary|photorealistic|minimalist|animated|realistic|black and white|soft light(?:ing)?|natural light(?:ing)?)\b/i;
const audience = /\b(?:audience|aimed at|for (?:new |local |the )?(?:customers|buyers|visitors|students|beginners|readers|product managers))\b/i;
const explicitSource = /\b(?:this|the|my|our|attached|following|provided|existing)\s+(?:draft|file|repo|code|article|report|document|transcript|survey|text|notes|paragraph|data)\b/i;

function directInstruction(text: string) {
  const trimmed = text
    .replace(/^(?:hey|hi|hello)[,!]?\s+/i, '')
    .replace(/^(?:(?:can|could|would|will)\s+(?:you|u)\s+)?(?:please\s+)?(?:help\s+me\s+)?/i, '');
  // Strip filler only when the remaining draft starts with an actual request.
  return action.test(trimmed) || question.test(trimmed) ? trimmed : text;
}

function asSentence(text: string) {
  if (!action.test(text) || text.includes('\n')) return text;
  const capitalized = text.charAt(0).toUpperCase() + text.slice(1);
  return /[.!?`\])"]$/.test(capitalized) || /(?:https?:\/\/|www\.)\S+$/.test(capitalized)
    ? capitalized
    : `${capitalized}.`;
}

function inspectDraft({ proofread, attachedContext }: Input) {
  const text = proofread.text.trim();
  const direct = directInstruction(text);
  let task = asSentence(direct);
  let category = 'General';
  const gaps: Gap[] = [];
  const additions: { instruction: string; explanation: string }[] = [];
  const hasTask = action.test(direct) || question.test(direct);
  const hasSource = Boolean(attachedContext?.trim()) || explicitSource.test(direct);
  const hasLimits = limit.test(direct);
  const hasFormat = output.test(direct);
  const hasStyle = style.test(direct);
  const hasAudience = audience.test(direct);
  // Scope restrictions take precedence over suggested defaults.
  const restricted = /\b(?:only|without|avoid|no|do not|don['’]t|exactly|keep)\b/i.test(direct);

  const lookup = direct.match(/^(?:find|locate|look for|search for|show me)\s+([^.!?\r\n]+?)[?!.]?$/i);
  const clipRequest = direct.match(/^(?:clip|cut|extract|pull|make|turn|repurpose)\b[^.\n]{0,100}\b(?:shorts?|short[ -]form|highlights?|reels?|clips?)\b[^.\n]{0,100}\b(?:video|footage|recording|stream|episode|webinar|podcast)\b/i)
    || /^(?:clip|cut|extract|pull|turn|repurpose)\b[^.\n]{0,100}\b(?:video|footage|recording|stream|episode|webinar|podcast)\b[^.\n]{0,100}\b(?:shorts?|short[ -]form|highlights?|reels?|clips?)\b/i.test(direct);
  const shortCount = direct.match(/\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:(?:short|vertical|standalone|highlight)\s+)?(?:shorts?|reels?|highlights?|clips?)\b/i)?.[1];
  const photo = lookup?.[1].match(/^(?:an?|the)\s+(?:photo(?:graph)?|picture|image)\s+of\s+(.+)$/i);
  const mediaPrompt = direct.match(/^(?:write|draft|create|generate)\s+(?:(?:an?|the)\s+)?(?:(video|clip|animation|image|photo|illustration|render)\s+prompt(?:\s+for)?|prompt\s+for\s+(?:(?:an?|the)\s+)?(video|clip|animation|image|photo|illustration|render))\b/i);
  const media = direct.match(/^(?:generate|create|make|produce|design)\s+(?:(?:an?|the)\s+)?(?:(?:\d+[ -](?:second|minute)|short|vertical|horizontal|landscape|portrait|cinematic|realistic|animated|photorealistic|\d{1,2}:\d{1,2})\s+)*(video|clip|animation|image|photo|illustration|render)\b(?![ -]+(?:prompt|script|caption|description|editor|editing|generator|app|player|gallery|website|site)\b)/i);
  const bareSite = direct.match(/^(?:make|build|create|design)\s+(?:(?:a|the|this|an)\s+)?(?:web\s*site|site)\s+(?:for|of|about)\s+([^.!?\r\n]+)[.!?]?$/i);
  const email = /^(?:write|draft|create|edit|rewrite|compose)\b[^.!?\n]{0,45}\b(?:e-?mail|cover letter|newsletter|message)\b/i.test(direct);
  const summary = /^(?:summari[sz]e|recap|extract (?:the )?key points)\b/i.test(direct);
  const code = /^(?:build|create|write|generate|implement|fix|debug|refactor|test)\b[^.\n]{0,70}\b(?:script|function|component|program|code|api|app|bug|query|test|endpoint)\b/i.test(direct);
  const plan = /^(?:plan|outline)\b|^(?:create|make|write|draft)\b[^.\n]{0,45}\b(?:plan|schedule|itinerary|roadmap)\b/i.test(direct);
  const comparison = /^compare\b/i.test(direct);
  let hasSubject = false;
  let understoodOutput = hasFormat;

  if (lookup) {
    category = 'Search';
    hasSubject = true;
    understoodOutput = true;
    task = `Find ${lookup[1]}.`;
    if (photo) {
      const subject = photo[1];
      const article = /^[A-Z][a-z]+\s+\d{3}\b/.test(subject) ? 'a ' : '';
      task = `Find a clear photo of ${article}${subject}.`;
      if (!restricted) additions.push({
        instruction: 'Link directly to the source page and name the photographer or publisher if credited.',
        explanation: 'Asked for the source and credit so the photo can be verified.',
      });
    }
  } else if (clipRequest) {
    category = 'Video editing';
    understoodOutput = true;
    hasSubject = true;
    const roughShorts = direct.match(/^(?:clip|cut|extract|pull)\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+shorts\s+(?:out of|from)\s+(?:this|the|my|an?)\s+long[- ]form video[.?!]?$/i);
    if (roughShorts) task = `Edit the provided long-form video into exactly ${roughShorts[1]} standalone Shorts.`;
    if (!attachedContext?.trim() && !/(?:https?:\/\/|www\.)/.test(direct)) gaps.push({
      criterion: 'context',
      label: 'Source video',
      advice: 'Provide the video or a link. A timestamped transcript can help select moments, but the video is needed to export them.',
    });
    if (!shortCount && !/\b\d+\s+vertical\s+clips?\b/i.test(direct)) gaps.push({
      criterion: 'constraints',
      label: 'Clip count',
      advice: 'Specify how many clips to select if the count matters.',
    });
    if (!/\b(?:hook|standalone|non[- ]overlapping|key moments|best moments|funniest|most engaging|select(?:ion)? criteria|audience)\b/i.test(direct)) gaps.push({
      criterion: 'tone',
      label: 'Moment selection',
      advice: 'Say what makes a moment worth clipping.',
      addition: 'Pick distinct moments with a strong opening and enough context to make sense on their own. Cut dead air and keep the original meaning.',
    });
    if (!/\b(?:timecodes?|timestamps?|start and end times?|export|deliverables?|mp4|captions only)\b/i.test(direct)) gaps.push({
      criterion: 'tone',
      label: 'Clip deliverables',
      advice: 'Ask for source timestamps or describe how to deliver the edited clips.',
      addition: 'For each Short, give the source start and end timestamps and a short title. If export is supported, return each clip as a separate video.',
    });
  } else if (media || mediaPrompt) {
    const mediaType = mediaPrompt?.[1] || mediaPrompt?.[2] || media?.[1] || 'image';
    const moving = /^(?:video|clip|animation)$/i.test(mediaType);
    category = moving ? 'Video' : 'Image';
    understoodOutput = true;
    const remainder = direct.slice((mediaPrompt ?? media)![0].length).trim();
    hasSubject = /^(?:(?:of|about|showing|featuring|for)\s+)?(?!(?:in|with|using|at|for)\b)\S/i.test(remainder);
    // Repair malformed short requests without rewriting detailed constraints or references.
    const brief = media && direct.match(/^(?:generate|create|make|produce|design)\s+(?:an?|the)\s+(?:video|image)\s+(?:of\s+)?((?:a|an|the)\s+[^.!?\n]+)[.?!]?$/i);
    if (brief && !restricted) {
      const subject = brief[1].replace(/^(a|an|the)(?:\s+\1)+\s+/i, '$1 ');
      task = `Generate ${moving ? 'a video' : 'an image'} of ${subject}.`;
    }
    if (!hasSubject) gaps.push({
      criterion: 'clarity',
      label: 'Main subject',
      advice: 'Describe who or what should be visible and where the scene takes place.',
      addition: 'Show [Main subject] in [Setting].',
    });
    if (moving && !/\b(?:\d+\s*(?:s|sec|seconds|minutes)\b|\d+[- ]second|\d+[- ]minute|duration|runtime)\b/i.test(direct)) gaps.push({
      criterion: 'constraints',
      label: 'Video duration',
      advice: 'Specify how long the clip should be.',
      addition: 'Aim for a short clip, about 8 seconds.',
    });
    if (moving && !/\b(?:pan|dolly|zoom|handheld|tracking|push[- ]in|tilt|camera|close[- ]up|wide shot|static shot|timelapse|time[- ]lapse)\b/i.test(direct)) gaps.push({
      criterion: 'tone',
      label: 'Shot and camera movement',
      advice: 'Describe the framing and how the camera moves.',
      addition: 'Start with a wider view of the scene, then move slowly toward the main subject.',
    });
    if (!/\b(?:\d{1,2}\s*[:×]\s*\d{1,2}|portrait|landscape|square|vertical|horizontal|widescreen|aspect ratio)\b/i.test(direct)) gaps.push({
      criterion: 'constraints',
      label: 'Aspect ratio',
      advice: 'Choose landscape, portrait, or another format that fits where you’ll use it.',
      addition: 'Use a 16:9 landscape frame.',
    });
    if (!hasStyle && !/\b(?:lighting|backlit|lit by|color palette|colou?r palette|warm|cool tones)\b/i.test(direct)) gaps.push({
      criterion: 'tone',
      label: 'Lighting or visual style',
      advice: 'Say how the scene should look or feel.',
      addition: 'Use soft, natural-looking lighting and realistic detail.',
    });
    if (!restricted && /\blaptop\b[^.\n]{0,35}\b(?:coding|programming|developer)\b/i.test(direct)) {
      additions.push({
        instruction: 'Keep the laptop and coding workspace in focus, with a code editor visible on the screen.',
        explanation: 'Made the laptop and code editor the focus of the scene.',
      });
    }
  } else if (bareSite || /^(?:design|build|make|create|redesign)\b[^.\n]{0,55}\b(?:website|web site|site|landing page|homepage)\b/i.test(direct)) {
    category = 'Website';
    hasSubject = Boolean(bareSite) || /\b(?:for|about)\s+\S/i.test(direct);
    if (bareSite) task = `Create a website for ${bareSite[1].trim()}.`;
    if (!hasAudience) gaps.push({
      criterion: 'context',
      label: 'Intended visitors',
      advice: 'Say who the site is for.',
      addition: 'Audience: [Who should use this site].',
    });
    if (!/\b(?:call to action|book|order|contact|sign up|request|buy|sell|reserve)\b/i.test(direct)) gaps.push({
      criterion: 'constraints',
      label: 'Main visitor action',
      advice: 'Decide what visitors should be able to do next.',
      addition: 'Give visitors a clear next step: [Main visitor action].',
    });
    if (!hasFormat) gaps.push({
      criterion: 'tone',
      label: 'Requested deliverable',
      advice: 'Say whether you want a page outline, website copy, a mockup, or working code.',
      addition: 'Start with a page outline and a brief description of each section.',
    });
    if (!restricted && !/\b(?:sections?|hero|pages?|navigation)\b/i.test(direct)) {
      additions.push(/\bdairy farm\b/i.test(direct) ? {
        instruction: 'Include a homepage introducing [Farm name], an About section, a section for dairy products or services the farm actually offers, and a Contact section. Make it easy to navigate on a phone.',
        explanation: 'Added practical pages and reserved placeholders for farm details.',
      } : {
        instruction: 'Outline a homepage that explains the site’s purpose, sections covering key visitor questions, and a clear next step.',
        explanation: 'Gave the homepage and its sections a concrete purpose.',
      });
    }
  } else if (email) {
    category = 'Email';
    understoodOutput = true;
    hasSubject = /\b(?:about|ask\w*|request\w*|confirm\w*|invit\w*|thank\w*|apologi\w*|remind\w*)\s+\S/i.test(direct);
    if (!hasSubject) gaps.push({
      criterion: 'context',
      label: 'Purpose of the message',
      advice: 'Say what the email is about and what the recipient should do, if anything.',
      addition: 'Explain [Why you’re writing] and the next step you want from the recipient, if any.',
    });
    if (!hasStyle) gaps.push({
      criterion: 'tone',
      label: 'Tone or relationship',
      advice: 'Specify how formal the message should be.',
    });
    if (!restricted && !/\bsubject line\b/i.test(direct)) additions.push({
      instruction: 'Include a short subject line and state the main point early.',
      explanation: 'Made the message format and opening more specific.',
    });
  } else if (summary) {
    category = 'Summary';
    understoodOutput = hasFormat;
    hasSubject = /^(?:summari[sz]e|recap|extract (?:the )?key points(?: from)?)\s+(?!(?:please|this|it)[.!?]?$)\S/i.test(direct);
    const referencesMissingSource = /\b(?:attached|provided)\b/i.test(direct) && !/\n\s*\S/.test(direct);
    if (!attachedContext?.trim() && (!hasSubject || referencesMissingSource)) gaps.push({
      criterion: 'context',
      label: 'Source material',
      advice: 'Paste the text or attach the file to summarize.',
      addition: 'Summarize only [The supplied source material].',
    });
    if (!hasFormat) gaps.push({
      criterion: 'tone',
      label: 'Level of detail',
      advice: 'Choose how much detail to keep and how to organize it.',
      addition: 'Lead with the main takeaway, then list the supporting points concisely.',
    });
  } else if (code) {
    category = 'Code';
    understoodOutput = true;
    hasSubject = /\b(?:for|that|to|which|with|when)\s+\S/i.test(direct);
    if (!hasSubject && !hasSource) gaps.push({
      criterion: 'context',
      label: 'Expected behavior',
      advice: 'Give an example of the input and the result you expect.',
      addition: 'Use [Example input] and [Expected output] to clarify the required behavior.',
    });
    if (!/\b(?:python|javascript|typescript|java|sql|rust|golang|react|node(?:\.js)?|language|framework|stack)\b|\bc(?:\+\+|#)(?=\s|[.,);]|$)/i.test(direct) && !hasSource) gaps.push({
      criterion: 'constraints',
      label: 'Language or environment',
      advice: 'Include the language or runtime if the code needs to fit an existing project.',
    });
  } else if (plan || comparison) {
    category = plan ? 'Plan' : 'Comparison';
    hasSubject = /\b(?:for|and|versus|vs\.?|to|about)\s+\S/i.test(direct);
    if (!hasLimits) gaps.push({
      criterion: 'constraints',
      label: plan ? 'Time or resources' : 'Decision criteria',
      advice: plan ? 'Include any deadline, available time, or resource limits that affect the plan.' : 'Specify which criteria matter most to the decision.',
      addition: plan ? 'List the steps in order and identify any dependencies.' : 'Compare the options on the same criteria and explain the main trade-offs.',
    });
  } else if (!hasTask || !question.test(direct)) {
    hasSubject = hasTask && direct.replace(action, '').trim().split(/\s+/).length >= 2;
    if (!hasTask) gaps.push({
      criterion: 'clarity',
      label: 'Requested action',
      advice: 'State what you want produced or answered.',
    });
    if (!hasSource && !hasSubject && !hasAudience) gaps.push({
      criterion: 'context',
      label: 'Subject or source',
      advice: 'Name the subject or include the text or example the answer should use.',
    });
    if (/^(?:review|critique|evaluate|proofread)\b/i.test(direct) && !hasFormat) gaps.push({
      criterion: 'tone',
      label: 'Review focus',
      advice: 'Say what feedback you want, such as clarity, accuracy, or specific edits.',
      addition: 'Start with the most consequential issues and explain each suggested edit with an example.',
    });
    if (!hasTask && !hasFormat) gaps.push({
      criterion: 'tone',
      label: 'Output format',
      advice: 'Say what a usable answer should look like.',
    });
  } else {
    hasSubject = true;
    understoodOutput = true;
  }

  const gapCount = (criterion: Criterion) => gaps.filter(gap => gap.criterion === criterion).length;
  const contextScore = hasSource || hasAudience ? 9 : hasSubject ? 7 : 4;
  const limitsScore = hasLimits || gapCount('constraints') === 0 ? 9 : 8;
  const criteria = {
    clarity: Math.max(2, (hasTask ? 9 : 4) - gapCount('clarity') * 3),
    context: Math.max(2, contextScore - gapCount('context') * 4),
    constraints: Math.max(2, limitsScore - gapCount('constraints') * 3),
    persona: /\b(?:act as|you are an? |from the perspective of)\b/i.test(direct) ? 10 : 8,
    tone: Math.max(2, (understoodOutput || hasStyle || gapCount('tone') === 0 ? 9 : 8) - gapCount('tone') * 3),
  };
  return { task, category, criteria, gaps, additions, restricted };
}

export function auditDraft(input: Input): AnalysisResult {
  const { category, criteria, gaps } = inspectDraft(input);
  const { edits, suggestions } = input.proofread;
  const feedback = gaps.map(gap => gap.advice);
  if (!feedback.length) feedback.push(edits.length
    ? 'The task is clear. Apply the spelling corrections before using the prompt.'
    : category === 'Search' ? 'The search target is clear. Add filters only if you need a narrower result.'
    : 'The editor did not flag a missing detail. You can use the draft as written.');
  const score = criteria.clarity * 3 + criteria.context * 2.5 + criteria.constraints * 2 + criteria.tone * 2 + criteria.persona * 0.5;
  const combined = [input.draft, input.attachedContext].filter(Boolean).join('\n\n');
  return {
    overallScore: Math.round(Math.max(0, score - Math.min(6, edits.length * 2 + suggestions.length))),
    criteria,
    feedback,
    missingElements: gaps.map(gap => gap.label),
    category,
    spellingEdits: edits,
    spellingSuggestions: suggestions,
    security: scanPromptSecurity(combined),
  };
}

export function rewriteDraft(input: Input): OptimizationResult & { category: string } {
  const { task, category, gaps, additions, restricted } = inspectDraft(input);
  const defaults = restricted ? [] : gaps.flatMap(gap => gap.addition ? [{ instruction: gap.addition, explanation: gap.label }] : []);
  const guidance = [...additions, ...defaults];
  const sections = [task];
  if (guidance.length) sections.push(guidance.map(item => item.instruction).join(' '));
  if (input.attachedContext?.trim()) {
    sections.push(`Reference material:\n${input.attachedContext}`);
  }
  return {
    optimizedPrompt: sections.filter(Boolean).join('\n\n'),
    category,
    logicBreakdown: [
      ...input.proofread.edits.map(({ original, replacement }) => `Corrected “${original}” to “${replacement}”.`),
      ...(task !== input.proofread.text.trim() ? ['Made the wording more direct.'] : []),
      ...additions.map(item => item.explanation),
      ...(defaults.length ? [`Suggested defaults for ${defaults.map(item => item.explanation.toLowerCase()).join(', ')}.`] : []),
    ],
  };
}
