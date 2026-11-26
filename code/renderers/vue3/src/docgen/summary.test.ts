import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, expect, it, vi } from 'vitest';

import type { IndexEntry } from 'storybook/internal/types';

import ts from 'typescript';

import { buildDocgenPayload } from './component-docgen/build-docgen.ts';
import { VueComponentMetaManager } from './component-docgen/component-meta/vue-project-manager.ts';
import { createSummaryProvider } from './docgen-worker.ts';

const fixturesDir = join(
  dirname(fileURLToPath(import.meta.url)),
  'component-docgen/__testfixtures__'
);

const stories = {
  'a script setup SFC': ['./CastComponent.stories.ts', 'Example/CastComponent'],
  'a script setup SFC with a meta docblock': ['./Button.stories.ts', 'Example/Button'],
  'an options API SFC': ['./summary/OptionsApi.stories.ts', 'Example/OptionsApi'],
  'an options API SFC with a meta docblock': [
    './jsdoc/DescriptionOnlyButton.stories.ts',
    'Example/DescriptionOnlyButton',
  ],
  'an SFC with a script next to its script setup': [
    './summary/Toggle.stories.ts',
    'Example/Toggle',
  ],
  'an SFC that exports a declaration by name': ['./summary/Switch.stories.ts', 'Example/Switch'],
  'an SFC behind a barrel': ['./barrel/src/Barrel.stories.ts', 'Barrel/ViaIndex'],
  'a TS component': ['./summary/Tag.stories.ts', 'Example/Tag'],
  'a TS component with a meta docblock': ['./summary/MetaDocs.stories.ts', 'Example/MetaDocs'],
  'a TS component behind a barrel': ['./summary/Label.stories.ts', 'Example/Label'],
  'a TS component behind a barrel and a cast': [
    './summary/CastLabel.stories.ts',
    'Example/CastLabel',
  ],
  'a TS component that is a default export': ['./summary/Divider.stories.ts', 'Example/Divider'],
  'a TS component exported by an export list': ['./summary/Chip.stories.ts', 'Example/Chip'],
  'a TS component exported by name as the default': [
    './summary/Spacer.stories.ts',
    'Example/Spacer',
  ],
  'a component declared in the story file': ['./summary/Inline.stories.ts', 'Example/Inline'],
  'an import that does not resolve': [
    './MissingImportComponent.stories.ts',
    'Example/MissingImportComponent',
  ],
  'a meta without a component': ['./summary/Hook.stories.ts', 'Hooks/use Thing'],
  'a meta whose component is null': ['./NullComponent.stories.ts', 'Example/NullComponent'],
} satisfies Record<string, [importPath: string, title: string]>;

const entryFor = (name: keyof typeof stories): IndexEntry => {
  const [importPath, title] = stories[name];
  return {
    type: 'story',
    subtype: 'story',
    id: `${title.toLowerCase().replace(/\W+/g, '-')}--default`,
    name: 'Default',
    title,
    importPath,
  };
};

const manager = new VueComponentMetaManager(ts);

beforeAll(() => {
  vi.spyOn(process, 'cwd').mockReturnValue(fixturesDir);
});

afterAll(() => {
  vi.restoreAllMocks();
  manager.dispose();
});

it.each(Object.keys(stories) as (keyof typeof stories)[])(
  'summarizes %s as docgen names and describes it',
  { timeout: 60_000 },
  async (name) => {
    const entry = entryFor(name);
    const docgen = await buildDocgenPayload(
      { entry },
      {
        getChecker: (componentPath) => manager.getCheckerForFile(componentPath),
        typescript: ts,
      }
    );
    const [summary] = await createSummaryProvider()([{ entry }]);

    expect({
      name: summary?.name,
      description: summary?.description,
      summary: summary?.summary,
    }).toEqual({
      name: docgen?.name,
      description: docgen?.description,
      summary: docgen?.summary,
    });
  }
);

it('describes the cases above, so the comparison is not of nothing to nothing', async () => {
  const names = Object.keys(stories) as (keyof typeof stories)[];
  const summaries = await createSummaryProvider()(names.map((name) => ({ entry: entryFor(name) })));

  expect(Object.fromEntries(summaries.map((summary, index) => [names[index], summary]))).toEqual({
    'a script setup SFC': {
      name: 'Button',
    },
    'a script setup SFC with a meta docblock': {
      name: 'Button',
      description: 'A button.',
      summary: 'Clickable',
    },
    'an options API SFC': {
      name: 'DescriptionOnlyButton',
      description: 'Component description only.',
    },
    'an options API SFC with a meta docblock': {
      name: 'DescriptionOnlyButton',
      description: 'Story-level description.',
    },
    'an SFC with a script next to its script setup': {
      name: 'Toggle',
      description: 'A toggle that switches a setting on or off.',
    },
    'an SFC that exports a declaration by name': {
      name: 'Switch',
      description: 'A switch that is exported below its declaration.',
    },
    'an SFC behind a barrel': {
      name: 'Badge',
    },
    'a TS component': {
      name: 'Tag',
      description: 'A tag that labels an item.',
      summary: 'for labels',
    },
    'a TS component with a meta docblock': {
      name: 'Tag',
      description: 'Tags as the dashboard uses them.',
      summary: 'for labels',
    },
    'a TS component behind a barrel': {
      name: 'Label',
      description: 'A tag that labels an item.',
      summary: 'for labels',
    },
    'a TS component behind a barrel and a cast': {
      name: 'Tag',
      description: 'A tag that labels an item.',
      summary: 'for labels',
    },
    'a TS component that is a default export': {
      name: 'Divider',
      description: 'A divider between two sections.',
    },
    'a TS component exported by an export list': {
      name: 'Chip',
    },
    'a TS component exported by name as the default': {
      name: 'Spacer',
    },
    'a component declared in the story file': {
      name: 'Inline',
    },
    'an import that does not resolve': { name: 'MissingButton' },
    'a meta without a component': { name: 'useThing' },
    'a meta whose component is null': {
      name: 'NullComponent',
    },
  });
});
