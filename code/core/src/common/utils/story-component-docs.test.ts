import { join } from 'pathe';

import { describe, expect, it } from 'vitest';

import { readStoryComponentDocs } from './story-component-docs.ts';

const FIXTURES = join(import.meta.dirname, '__testfixtures__/story-component-docs');

const read = (file: string) =>
  readStoryComponentDocs([{ storyPath: join(FIXTURES, file), title: 'Title' }], (docs) => docs)[0];

describe('readStoryComponentDocs', () => {
  it('reads the docblock on the declaration the meta names', () => {
    expect(read('ButtonStories.tsx')).toMatchObject({
      declaration: {
        name: 'Button',
        docs: 'A button for the main action in a view.\n\n@summary for user actions',
      },
    });
  });

  it('follows a barrel to the declaration it re-exports under another name', () => {
    expect(read('TooltipStories.tsx')).toMatchObject({
      declaration: { name: 'RTooltip', docs: 'A tooltip that replaces the title attribute.' },
    });
  });

  it('reads the declaration behind a default export of its name', () => {
    expect(read('CardStories.tsx')?.declaration).toMatchObject({
      name: 'Card',
      docs: 'A card that groups related content.',
    });
  });

  it('reads the docblock above the decorators of a class', () => {
    expect(read('BadgeStories.ts')?.declaration).toMatchObject({
      statement: { type: 'ExportNamedDeclaration' },
      name: 'BadgeComponent',
      docs: 'A badge that counts.',
    });
  });

  it('reads the last docblock above a declaration, as TypeScript does', () => {
    expect(read('ChipStories.tsx')?.declaration?.docs).toBe('A chip that filters a list.');
  });

  it('reads the docblock of the component, not of a type of the same name', () => {
    expect(read('MergedStories.tsx')?.declaration).toMatchObject({
      statement: { declaration: { type: 'VariableDeclaration' } },
      docs: 'A component that shares its name with a type.',
    });
  });

  it('reads no declaration when the meta names no component', () => {
    const docs = read('HookStories.tsx');

    expect(docs?.resolution).toEqual({ reason: 'no-meta-component' });
    expect(docs).not.toHaveProperty('declaration');
  });

  it('does not take the docblock above an import for the one on the declaration', () => {
    expect(read('PanelStories.tsx')).not.toHaveProperty('declaration');
  });

  it.each(['barrel.ts', 'Absent.tsx'])(
    'reads nothing when %s is not a readable story file',
    (file) => {
      expect(read(file)).toBeUndefined();
    }
  );

  it('reads nothing for a story that is not given', () => {
    expect(readStoryComponentDocs([undefined], (docs) => docs)).toEqual([undefined]);
  });
});
