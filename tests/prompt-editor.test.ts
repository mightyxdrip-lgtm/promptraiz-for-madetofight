import assert from 'node:assert/strict';
import test from 'node:test';
import { auditDraft, rewriteDraft } from '../src/lib/prompt-editor';

function assess(draft: string, attachedContext?: string) {
  const input = { draft, attachedContext, proofread: { text: draft, edits: [], suggestions: [] } };
  return { audit: auditDraft(input), rewrite: rewriteDraft(input) };
}

test('a rough video brief identifies missing production details and becomes a usable prompt', () => {
  const { audit, rewrite } = assess('help me generate  the video a a laptop coding setup');
  assert.equal(audit.category, 'Video');
  assert.match(rewrite.optimizedPrompt, /^Generate a video of a laptop coding setup\./);
  assert.match(rewrite.optimizedPrompt, /code editor[\s\S]*8 seconds[\s\S]*16:9[\s\S]*lighting/);
  assert(audit.missingElements.includes('Video duration'));
  assert(audit.missingElements.includes('Shot and camera movement'));
  assert(audit.missingElements.includes('Aspect ratio'));
});

test('explicit video settings are recognized and kept intact', () => {
  const draft = 'Generate a 12-second 9:16 video of a laptop coding setup with no camera movement. Use blue lighting.';
  const { audit, rewrite } = assess(draft);
  assert.equal(audit.category, 'Video');
  assert.deepEqual(audit.missingElements, []);
  assert.equal(rewrite.optimizedPrompt, draft);
  assert(audit.overallScore > assess('Generate a video of a laptop coding setup.').audit.overallScore);
});

test('the editor preserves the requested deliverable for video prompts and audio/video software', () => {
  const { audit, rewrite } = assess('Create a video prompt for a laptop coding setup');
  assert.equal(audit.category, 'Video');
  assert.match(rewrite.optimizedPrompt, /^Create a video prompt/);
  assert(!audit.missingElements.includes('Main subject'));
  const software = assess('Build a video editor app that trims clips');
  assert.equal(software.audit.category, 'Code');
  assert(!software.audit.missingElements.includes('Video duration'));
});

test('simple searches and questions do not require an audience or format', () => {
  const photo = assess('hey can u help me find a photo of Porsche 911');
  assert.deepEqual(photo.audit.missingElements, []);
  assert.match(photo.rewrite.optimizedPrompt, /Find a clear photo of a Porsche 911/);
  const question = 'What is the best way to store tomatoes?';
  assert.deepEqual(assess(question).audit.missingElements, []);
  assert.equal(assess(question).rewrite.optimizedPrompt, question);
});

test('a summary audit recognizes a specified output format and distinguishes an absent attachment', () => {
  const draft = 'Summarize the attached report in three bullets.';
  const missing = assess(draft);
  assert.deepEqual(missing.audit.missingElements, ['Source material']);
  const withReport = assess(draft, 'Report: customer wait times fell this month.');
  assert.deepEqual(withReport.audit.missingElements, []);
  assert.match(withReport.rewrite.optimizedPrompt, /three bullets[\s\S]*wait times fell/);
});

test('editing an existing video preserves the exact clip count and asks for the source', () => {
  const draft = 'help me clip 7 shorts out of this long form video';
  const { audit, rewrite } = assess(draft);
  assert.equal(audit.category, 'Video editing');
  assert(audit.missingElements.includes('Source video'));
  assert(!audit.missingElements.includes('Requested action'));
  assert.match(rewrite.optimizedPrompt, /exactly 7 standalone Shorts/);
  assert.match(rewrite.optimizedPrompt, /start and end timestamps/);
  assert(!assess('Clip 7 shorts from this video: https://example.com/video').audit.missingElements.includes('Source video'));
});

test('clip repurposing respects restrictions and does not add new content requirements', () => {
  const draft = 'Turn this podcast episode into 4 clips. Only return timestamps and do not add captions.';
  const { audit, rewrite } = assess(draft, 'Episode transcript with timestamps');
  assert.equal(audit.category, 'Video editing');
  assert(!audit.missingElements.includes('Source video'));
  assert.equal(rewrite.optimizedPrompt, draft + '\n\nReference material:\nEpisode transcript with timestamps');
});
