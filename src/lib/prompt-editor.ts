import type { AnalysisResult, OptimizationResult } from './prompt-ai';
import { scanPromptSecurity } from './heuristics';

type Input = {
  draft: string;
  attachedContext?: string;
};

type Suggestion = {
  title: string;
  advice: string;
  instruction: string;
};

const audience: Suggestion = {
  title: 'Intended visitors',
  advice: 'Say who the site is for, such as new customers or people looking for specific information.',
  instruction: 'Audience: [Who the website is for].',
};

const siteGoal: Suggestion = {
  title: 'Main visitor action',
  advice: 'Decide what visitors should do next, such as getting in touch or learning about what’s offered.',
  instruction: 'Add a clear call to action for [What visitors should do next].',
};

function inspectDraft({ draft, attachedContext }: Input) {
  const text = draft.trim();
  const website = /\b(?:web\s*site|site|landing page|homepage)\b/i.test(text);
  const email = /\b(?:e-?mail|cover letter|newsletter)\b/i.test(text);
  const summary = /\b(?:summari[sz]e|recap|extract (?:the )?key points)\b/i.test(text);
  const hasTask = /\b(?:analy[sz]e|create|write|explain|generate|build|design|make|fix|improve|summari[sz]e|draft|rewrite|translate|compare|review|plan|describe|evaluate|develop)\b/i.test(text);
  const hasAudience = /\b(?:audience|visitors? (?:are|include)|aimed at|for (?:new |local |the )?(?:customers|buyers|visitors|students|beginners|readers|product managers))\b/i.test(text);
  const hasFormat = /\b(?:as (?:a |an )?(?:table|checklist|json|csv|outline|paragraph)|bullets?|bullet points?|markdown|json|in \d+ steps|output format|html|react|wireframe|copy only|site map)\b/i.test(text);
  const hasTone = /\b(?:tone|polite|friendly|formal|casual|professional|plain language|brand style)\b/i.test(text);
  const hasLimits = /\b(?:do not|don't|avoid|must|only|without|no|under \d+|at most|at least|budget|deadline|requirements?)\b/i.test(text);
  const hasContext = Boolean(attachedContext?.trim()) || /\b(?:context|background|because|existing|source material|attached|based on|using the following)\b/i.test(text);
  const suggestions: Suggestion[] = [];
  const additions: string[] = [];

  let task = text;
  const bareSite = text.match(/^(?:please\s+)?(?:help\s+me\s+)?(?:make|build|create|design)\s+(?:(?:a|the|this|an)\s+)?(?:web\s*site|site)\s+(?:for|of|about)\s+([^.!?\r\n]+)[.!?]?$/i);
  if (website) {
    if (bareSite && !hasLimits && !hasFormat && !hasAudience) task = `Create a website for ${bareSite[1].trim()}.`;
    const hasAction = /\b(?:call to action|get in touch|book(?:ing)?|order|sign up|request a quote|contact form|buy|sell|reserve)\b/i.test(text);
    const hasSections = /\b(?:about page|about (?:us|section)|products? (?:page|section)|services? (?:page|section)|contact (?:page|section)|sections?|hero|nav(?:igation)?|pages?:)\b/i.test(text);
    const dairyFarm = /\bdairy farm\b/i.test(text);
    if (!hasAudience && !hasLimits) suggestions.push(dairyFarm ? {
      ...audience,
      advice: 'Say whether the site is for local customers, wholesale buyers, or people planning a farm visit.',
    } : audience);
    if (!hasAction && !hasLimits) suggestions.push(siteGoal);
    if (!hasSections && !hasLimits) {
      additions.push(dairyFarm
        ? 'Include a homepage that introduces [Farm name], an About section for the farm’s story, a section for any dairy products or services it actually offers, and a Contact section using [Verified contact information].'
        : 'Start with a homepage that explains the site’s purpose. Add sections for the main information visitors need and a way to get in touch if relevant.');
    }
    if (!hasFormat && !hasLimits) {
      suggestions.push({
        title: 'Requested deliverable',
        advice: 'Specify whether you want a page outline, website copy, a mockup, or working code.',
        instruction: 'Deliver [a page outline, website copy, a mockup, or working code].',
      });
    }
    if (!/\b(?:mobile|responsive)\b/i.test(text) && !hasLimits) additions.push('Make the layout easy to read and navigate on a phone.');
    if (dairyFarm && !hasLimits) additions.push('Use placeholders for unprovided details such as the farm name, location, product list, and opening hours.');
  } else if (email) {
    if (!/\b(?:ask|request|confirm|invite|notify|remind|announce|thank|respond|follow up|apologi[sz]e)\w*\b/i.test(text)) {
      suggestions.push({
        title: 'Purpose of the message',
        advice: 'Explain what the recipient should know or do after reading the message.',
        instruction: 'State [the purpose of the email and the next step, if one is needed].',
      });
    }
    if (!/\bsubject\b/i.test(text) && !hasLimits) additions.push('Include a short subject line and make the main point clear in the opening.');
    if (!hasTone) suggestions.push({
      title: 'Tone or relationship',
      advice: 'Say how formal the email should be or explain your relationship to the recipient.',
      instruction: 'Use a [tone appropriate to the recipient and your relationship].',
    });
  } else if (summary) {
    if (!hasContext && !/\b(?:this|the)\s+(?:article|document|transcript|report|text)\b/i.test(text)) suggestions.push({
      title: 'Source material',
      advice: 'Paste or attach the material the summary should use.',
      instruction: 'Use [the supplied text or attachment] as the source.',
    });
    if (!hasFormat && !hasLimits) additions.push('Lead with the main takeaway. Group related points and leave out unsupported conclusions.');
  } else {
    if (!hasTask) suggestions.push({
      title: 'Concrete task',
      advice: 'Use a specific action verb and say what you want the response to produce.',
      instruction: 'Task: [The action to take and the result you want].',
    });
    if (!hasContext && !hasAudience) suggestions.push({
      title: 'Relevant background',
      advice: 'Add the audience, situation, or source material if it would change the answer.',
      instruction: 'Relevant context: [Add the audience, situation, or inputs that affect the result].',
    });
    if (!hasFormat && !hasLimits) suggestions.push({
      title: 'Expected output',
      advice: 'Say what a usable answer should look like.',
      instruction: 'Deliver [the response format or level of detail you need].',
    });
  }

  if (!hasLimits && !website && !email && !summary) suggestions.push({
    title: 'Success criteria',
    advice: 'Name one requirement the final answer needs to satisfy.',
    instruction: 'Check the answer against [Any requirements that matter for this task].',
  });

  const criteria = {
    clarity: hasTask && (website || email || summary || text.split(/\s+/).length >= 5) ? 8 : hasTask ? 5 : 3,
    context: hasContext ? 9 : hasAudience ? 7 : website || email || summary ? 4 : 3,
    constraints: hasLimits ? 9 : 3,
    persona: /\b(?:act as|you are an? |from the perspective of)\b/i.test(text) ? 9 : hasAudience ? 8 : 6,
    tone: hasFormat ? 9 : hasTone ? 7 : 3,
  };
  return { task, criteria, suggestions, additions, category: website ? 'Website' : email ? 'Email' : summary ? 'Summary' : 'General' };
}

export function auditDraft(input: Input): AnalysisResult {
  const { criteria, suggestions, additions } = inspectDraft(input);
  const feedback = suggestions.map(item => item.advice);
  if (!feedback.length && additions.length) feedback.push(additions[0]);
  if (!feedback.length) feedback.push('The draft covers the checks used here. Review whether the answer needs more specific success criteria.');
  const combined = [input.draft, input.attachedContext].filter(Boolean).join('\n\n');
  return {
    // A role is often optional, so it contributes less than the task, context, and constraints.
    overallScore: Math.round(criteria.clarity * 3 + criteria.context * 2.5 + criteria.constraints * 2 + criteria.tone * 2 + criteria.persona * 0.5),
    criteria,
    feedback,
    missingElements: suggestions.map(item => item.title),
    security: scanPromptSecurity(combined),
  };
}

export function rewriteDraft(input: Input): OptimizationResult & { category: string } {
  const { task, suggestions, additions, category } = inspectDraft(input);
  const guidance = [...suggestions.map(item => item.instruction), ...additions];
  if (guidance.length === 0) {
    guidance.push('Follow the requested scope and format. Before finalizing, check that the response satisfies each explicit requirement in the task.');
  }
  const sections = [task, guidance.map(item => `- ${item}`).join('\n')];
  if (input.attachedContext?.trim()) {
    sections.push(`Reference material (use it as context for the task above):\n${input.attachedContext}`);
  }
  return {
    optimizedPrompt: sections.join('\n\n'),
    category,
    logicBreakdown: [
      ...suggestions.map(item => item.advice),
      ...additions,
      ...(suggestions.length === 0 && additions.length === 0 ? ['Added guidance for handling missing essential information.'] : []),
    ],
  };
}
