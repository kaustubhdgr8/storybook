import { readFileSync } from 'node:fs';

import { type CsfFile, loadCsf } from '../../csf-tools/CsfFile.ts';
import { extractDocblocks } from '../../csf-tools/enrichCsf.ts';
import { type Node, restoreLineEndings } from '../../csf-tools/estree/ast.ts';
import { parseReferenceModule } from '../../csf-tools/story-shape/reference-context.ts';
import type { ReferenceModule } from '../../csf-tools/story-shape/resolve-members.ts';
import { type ExportReader, declares, moduleExportName } from './follow-export.ts';
import {
  type ModuleResolver,
  createModuleResolver,
  defaultResolveConditionNames,
} from './module-resolver.ts';
import {
  type MetaComponentResolution,
  createMetaComponentResolver,
  createSourceModuleResolver,
} from './resolve-meta-component.ts';

/** What the source of a story file and of the component its meta names says about that component. */
export interface StoryComponentDocs {
  csf: CsfFile;
  /** What the meta's `component` was followed to. */
  resolution: MetaComponentResolution;
  /** The module the component was followed to, when it could be read. */
  module?: ReferenceModule;
  /**
   * The component's declaration in `module`, when it was reached: its statement, the name it
   * declares, such as a class name (`undefined` for an anonymous default export), and its docblock
   * as {@link readDeclarationDocblock} reads it.
   */
  declaration?: { statement: Node; name: string | undefined; docs: string | undefined };
}

export interface ReadStoryComponentDocsOptions {
  /**
   * Resolves the imports on the way to the declaration, to the file the provider's docgen reads.
   * Defaults to JS and TS sources.
   */
  createResolver?: () => ModuleResolver;
  /** The JS a file exposes, for a file that is not plain JS or TS. */
  readModule?: ExportReader['readModule'];
  /** Whether a file owns an export that its JS does not write, as a `.vue` file owns `default`. */
  ownsExport?: ExportReader['ownsExport'];
}

/**
 * Resolves an import to the file TypeScript documents it from: the source, or the declaration file
 * of a package or of a JS build that has one. For a provider whose docgen reads through the type
 * checker.
 */
export const createDocsModuleResolver = () =>
  createModuleResolver({
    extensions: ['.ts', '.tsx', '.d.ts', '.js', '.jsx', '.mjs', '.cjs'],
    extensionAlias: {
      '.js': ['.ts', '.tsx', '.d.ts', '.js'],
      '.jsx': ['.tsx', '.jsx'],
      '.mjs': ['.mts', '.d.mts', '.mjs'],
      '.cjs': ['.cts', '.d.cts', '.cjs'],
    },
    mainFields: ['types', 'typings', 'module', 'main'],
    conditionNames: ['types', ...defaultResolveConditionNames],
    tsconfig: 'auto',
  });

const TYPE_DECLARATIONS = new Set([
  'TSInterfaceDeclaration',
  'TSTypeAliasDeclaration',
  'TSModuleDeclaration',
]);

// The top-level statement that declares what `module` exports as `exportName`, or binds under that
// name when it exports nothing by it, with the name it declares. A type of the same name is not
// the component, and neither is an import: the docblock above it belongs to the importing module.
function findDeclaration(module: ReferenceModule, exportName: string) {
  const { body } = module.editor.program;
  let localName = exportName;
  for (const statement of body) {
    if (statement.type === 'ExportDefaultDeclaration' && exportName === 'default') {
      const { declaration } = statement;
      if (declaration.type !== 'Identifier') {
        const name = 'id' in declaration ? declaration.id?.name : undefined;
        return { statement, name };
      }
      localName = declaration.name;
    } else if (statement.type === 'ExportNamedDeclaration' && !statement.source) {
      const specifier = statement.specifiers.find(
        (candidate) => moduleExportName(candidate.exported) === exportName
      );
      if (specifier) {
        localName = moduleExportName(specifier.local);
      }
    }
  }
  const statement = body.find((candidate) => {
    const declaration =
      'declaration' in candidate && candidate.declaration ? candidate.declaration : candidate;
    return !TYPE_DECLARATIONS.has(declaration.type) && declares(module, declaration, localName);
  });
  return statement && { statement, name: localName };
}

/**
 * The docblock that documents the declaration in a statement, as TypeScript picks it: the last one
 * above the statement, or above the decorators of the class it declares, with the line endings of
 * the file.
 */
export function readDeclarationDocblock(
  statement: Node,
  { editor }: ReferenceModule
): string | undefined {
  const declaration =
    'declaration' in statement && statement.declaration ? statement.declaration : statement;
  const decorators = 'decorators' in declaration ? (declaration.decorators ?? []) : [];
  const start = Math.min(statement.start, ...decorators.map((decorator) => decorator.start));
  const docblock = extractDocblocks({ ...statement, start }, editor).at(-1);
  return docblock && restoreLineEndings(docblock, editor.toString());
}

/**
 * Reads, for each story file, the component its meta names and the docblock on that component's
 * declaration, by parsing the story file, the declaring module and the re-exports between them,
 * and returns what `summarize` makes of each.
 *
 * This is the part of docgen that needs no type checker, for a provider's `createSummaryProvider`.
 * `summarize` gets `undefined` for a story file that is not given, or cannot be read or parsed.
 */
export function readStoryComponentDocs<T>(
  stories: ({ storyPath: string; title: string } | undefined)[],
  summarize: (docs: StoryComponentDocs | undefined, index: number) => T,
  {
    createResolver = createSourceModuleResolver,
    readModule = parseReferenceModule,
    ownsExport,
  }: ReadStoryComponentDocsOptions = {}
): T[] {
  const modules = new Map<string, ReferenceModule | undefined>();
  const readOnce = (filePath: string) => {
    if (!modules.has(filePath)) {
      modules.set(filePath, readModule(filePath));
    }
    return modules.get(filePath);
  };
  // Created per call: it caches where each import resolves to, which a moved file changes.
  const resolveMetaComponent = createMetaComponentResolver({
    reader: { resolver: createResolver(), readModule: readOnce, ownsExport },
  });

  const read = ({ storyPath, title }: { storyPath: string; title: string }) => {
    let csf: CsfFile;
    try {
      csf = loadCsf(readFileSync(storyPath, 'utf8'), {
        fileName: storyPath,
        makeTitle: () => title,
      }).parse();
    } catch {
      return undefined;
    }

    const resolution = resolveMetaComponent(csf, storyPath);
    const component = 'component' in resolution ? resolution.component : undefined;
    const module = component?.path ? readOnce(component.path) : undefined;
    const found = module && component && findDeclaration(module, component.exportName);
    return {
      csf,
      resolution,
      ...(module ? { module } : {}),
      ...(found && module
        ? { declaration: { ...found, docs: readDeclarationDocblock(found.statement, module) } }
        : {}),
    };
  };

  return stories.map((story, index) => summarize(story && read(story), index));
}
