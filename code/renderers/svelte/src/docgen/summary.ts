import { readFile } from 'node:fs/promises';

import { getStoryImportPathFromEntry } from 'storybook/internal/common';
import type { DocgenSummary, DocgenSummaryProvider, IndexEntry } from 'storybook/internal/types';

import { readComponentDescription } from './component-docgen/component-comment.ts';
import { resolveStoryComponent } from './component-docgen/resolve-component/resolve-component.ts';
import { SVELTE_DOCGEN_STORY_FILE_TEST_REGEXP } from './story-file.ts';

// The name and docs `buildDocgenPayload` reports. Its engine reads the props; the component is
// resolved and described here as it is there.
export const createSummaryProvider = (): DocgenSummaryProvider => async (inputs) => {
  const summaries: (DocgenSummary | undefined)[] = [];
  for (const { entry } of inputs) {
    summaries.push(await summarize(entry));
  }
  return summaries;
};

async function summarize(entry: IndexEntry): Promise<DocgenSummary | undefined> {
  const path = getStoryImportPathFromEntry(entry);
  if (!path || !SVELTE_DOCGEN_STORY_FILE_TEST_REGEXP.test(path)) return undefined;
  try {
    const component = await resolveStoryComponent(entry);
    if (!component) return undefined;
    const { description, summary } = await readComponentDescription(
      await readFile(component.componentPath, 'utf8')
    );
    return { name: component.name, description, summary };
  } catch {
    return { name: entry.title.split('/').at(-1) ?? entry.title };
  }
}
