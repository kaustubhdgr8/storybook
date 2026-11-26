import {
  STORY_FILE_TEST_REGEXP,
  createDocsModuleResolver,
  getStoryImportPathFromEntry,
  readStoryComponentDocs,
} from 'storybook/internal/common';
import {
  extractComponentDescription,
  extractDeclarationJSDocInfo,
  extractDescription,
} from 'storybook/internal/csf-tools';
import type { DocgenSummaryProvider } from 'storybook/internal/types';

import { join } from 'pathe';

// The name and docs `buildComponentDocgenFromResolved` reports. react-component-meta finds the
// docblock on the component's declaration through the type checker; this reads it where it is
// written.
export const createSummaryProvider = (): DocgenSummaryProvider => (inputs) =>
  readStoryComponentDocs(
    inputs.map(({ entry }) => {
      const storyImportPath = getStoryImportPathFromEntry(entry);
      return storyImportPath && STORY_FILE_TEST_REGEXP.test(storyImportPath)
        ? { storyPath: join(process.cwd(), storyImportPath), title: entry.title }
        : undefined;
    }),
    (read, index) => {
      if (!read) {
        return undefined;
      }
      const { csf, declaration } = read;
      const componentJsDoc = declaration?.docs
        ? extractDeclarationJSDocInfo(declaration.docs)
        : undefined;
      const { description, summary } = extractComponentDescription(
        extractDescription(csf._metaStatement, csf.editor) || undefined,
        componentJsDoc?.description,
        componentJsDoc?.tags
      );
      return {
        name:
          csf._meta?.component ?? inputs[index].entry.title.split('/').at(-1)!.replace(/\s+/g, ''),
        ...(description ? { description } : {}),
        ...(summary ? { summary } : {}),
      };
    },
    { createResolver: createDocsModuleResolver }
  );
