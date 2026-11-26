import {
  STORY_FILE_TEST_REGEXP,
  type StoryComponentDocs,
  getStoryImportPathFromEntry,
  readStoryComponentDocs,
} from 'storybook/internal/common';
import { extractDeclarationJSDocInfo } from 'storybook/internal/csf-tools';
import type { DocgenSummary, DocgenSummaryProvider } from 'storybook/internal/types';

import { resolve } from 'pathe';

import { displayNameOf, nameOfUnresolved } from './build-docgen.ts';

// What the analyzer reports of a declaration: the docblock up to its first tag, or else its
// `@description`, and its `@summary`. `undefined` when the analyzer documents no such class.
const readClassDocs = ({
  statement,
  name,
  docs = '',
}: NonNullable<StoryComponentDocs['declaration']>): DocgenSummary | undefined => {
  const declared =
    'declaration' in statement && statement.declaration ? statement.declaration : statement;
  if (!name || declared.type !== 'ClassDeclaration') {
    return undefined;
  }

  const { description: text, tags } = extractDeclarationJSDocInfo(docs);
  if (tags.ignore) {
    return undefined;
  }
  const description = text || tags.description?.[0];
  const summary = tags.summary?.[0];
  return {
    name,
    ...(description ? { description } : {}),
    ...(summary === undefined ? {} : { summary }),
  };
};

// The name and docs `buildDocgenPayload` reports. The analyzer reads the docblock of the class
// through the type checker; this reads it where it is written.
export const createSummaryProvider = (): DocgenSummaryProvider => (inputs) =>
  readStoryComponentDocs(
    inputs.map(({ entry }) => {
      const storyImportPath = getStoryImportPathFromEntry(entry);
      return storyImportPath && STORY_FILE_TEST_REGEXP.test(storyImportPath)
        ? { storyPath: resolve(process.cwd(), storyImportPath), title: entry.title }
        : undefined;
    }),
    (read, index): DocgenSummary | undefined => {
      if (!read) {
        return undefined;
      }
      const { resolution, declaration } = read;
      if ('reason' in resolution) {
        return resolution.reason === 'no-meta-component'
          ? undefined
          : { name: nameOfUnresolved(resolution, inputs[index].entry.title) };
      }

      return (
        (declaration && readClassDocs(declaration)) ?? {
          name: displayNameOf(resolution.component),
        }
      );
    }
  );
