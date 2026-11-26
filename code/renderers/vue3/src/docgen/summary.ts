import { readFileSync } from 'node:fs';

import {
  STORY_FILE_TEST_REGEXP,
  createSourceModuleResolver,
  getStoryImportPathFromEntry,
  readDeclarationDocblock,
  readStoryComponentDocs,
} from 'storybook/internal/common';
import {
  type ReferenceModule,
  SourceEditor,
  extractComponentDescription,
  extractDeclarationJSDocInfo,
  extractDescription,
  parseReferenceModule,
} from 'storybook/internal/csf-tools';
import type { DocgenSummaryProvider } from 'storybook/internal/types';

import { parse as parseSfc } from '@vue/language-core';
import { join, parse } from 'pathe';

import { componentNameFromTitle, getUsableComponentName } from './component-docgen/build-docgen.ts';

const isSfc = (filePath: string) => filePath.endsWith('.vue');

// A `.vue` file as the module its importers see: its `<script>` block, ending in the default
// export Vue's language tools add where the block writes none.
function readSfcModule(filePath: string): ReferenceModule | undefined {
  try {
    const script = parseSfc(readFileSync(filePath, 'utf8')).descriptor.script?.content ?? '';
    const editor = new SourceEditor(script, filePath);
    return {
      filePath,
      editor: editor.program.body.some(({ type }) => type === 'ExportDefaultDeclaration')
        ? editor
        : new SourceEditor(`${script}\nexport default {};`, filePath),
    };
  } catch {
    return undefined;
  }
}

// vue-component-meta reads an export only where it is written with its value, as
// `export default <expression>` or `export const name = <value>`. Vue's language tools rewrite the
// default export of a `.vue` file into that form, whatever it exports.
function findExportStatement({ editor, filePath }: ReferenceModule, exportName: string) {
  return editor.program.body.find((statement) =>
    statement.type === 'ExportDefaultDeclaration'
      ? exportName === 'default' &&
        (isSfc(filePath) ||
          !['Identifier', 'FunctionDeclaration', 'ClassDeclaration'].includes(
            statement.declaration.type
          ))
      : statement.type === 'ExportNamedDeclaration' &&
        statement.declaration?.type === 'VariableDeclaration' &&
        statement.declaration.declarations.some(
          ({ id, init }) => init && id.type === 'Identifier' && id.name === exportName
        )
  );
}

// The name and docs `buildDocgenPayload` reports. vue-component-meta finds the docblock on the
// component's export through the type checker; this reads it where it is written.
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
      const { csf, resolution, module } = read;
      const authoredName = getUsableComponentName(csf._meta?.component);
      const titleName = componentNameFromTitle(inputs[index].entry.title);

      // Docgen reports an error, and so no docs, for a component that is not imported from a module
      // or whose export vue-component-meta does not read.
      const component = 'component' in resolution ? resolution.component : undefined;
      const statement =
        module && component?.importId && findExportStatement(module, component.exportName);
      if (!module || !component || !statement) {
        return { name: authoredName ?? titleName };
      }

      const docs = readDeclarationDocblock(statement, module);
      const componentJsDoc = docs ? extractDeclarationJSDocInfo(docs) : undefined;
      const { description, summary } = extractComponentDescription(
        extractDescription(csf._metaStatement, csf.editor) || undefined,
        componentJsDoc?.description,
        componentJsDoc?.tags
      );
      const exportedName =
        component.exportName === 'default' ? parse(module.filePath).name : component.exportName;
      return {
        name: (authoredName ?? exportedName) || titleName,
        ...(description !== undefined ? { description } : {}),
        ...(summary !== undefined ? { summary } : {}),
      };
    },
    {
      createResolver: () => createSourceModuleResolver(['.vue']),
      readModule: (filePath) => (isSfc(filePath) ? readSfcModule : parseReferenceModule)(filePath),
      ownsExport: (filePath, exportName) => exportName === 'default' && isSfc(filePath),
    }
  );
