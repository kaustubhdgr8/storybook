import * as path from 'node:path';

import { afterAll, beforeAll, expect, it, vi } from 'vitest';

import type { IndexEntry } from 'storybook/internal/types';

import { dedent } from 'ts-dedent';

import {
  cleanup,
  createTempDir,
  tsconfigJSON,
  writeFiles,
} from '../componentManifest/componentMeta/test-helpers.ts';
import { createDocgenProvider, createSummaryProvider } from './docgen-worker.ts';

// TypeScript 4.x is a CommonJS module whose exports ESM cannot detect, so a dynamic import only
// exposes the API through `default`.
vi.mock('typescript', async (importOriginal) => ({
  default: await importOriginal<typeof import('typescript')>(),
}));

const stories = {
  Button: dedent`
    import { Button } from './Button';
    export default { component: Button };
    export const Default = {};
  `,
  Tooltip: dedent`
    import { Tooltip } from './barrel';
    export default { component: Tooltip };
    export const Default = {};
  `,
  Card: dedent`
    import Card from './Card';
    /** Cards as the dashboard uses them. */
    const meta = { component: Card };
    export default meta;
    export const Default = {};
  `,
  Input: dedent`
    import { Input as TextInput } from './Input';
    export default { component: TextInput };
    export const Default = {};
  `,
  Plain: dedent`
    import { Plain } from './Plain';
    export default { component: Plain };
    export const Default = {};
  `,
  Hook: dedent`
    export default { title: 'Hooks/use Thing' };
    export const Default = {};
  `,
  Badge: dedent`
    import { Badge } from '@acme/ui';
    export default { component: Badge };
    export const Default = {};
  `,
};

let tempDir: string;
let entries: Record<keyof typeof stories, IndexEntry>;

beforeAll(() => {
  tempDir = createTempDir('docgen-summary');
  const files = writeFiles(tempDir, {
    'tsconfig.json': tsconfigJSON(),
    'Button.tsx': dedent`
      import React from 'react';
      /**
       * A button for the main action in a view.
       *
       * @summary for user actions
       */
      export const Button = ({ label }: { label: string }) => <button>{label}</button>;
    `,
    'Tooltip.tsx': dedent`
      import React from 'react';
      /** A tooltip that replaces the title attribute. */
      export const RTooltip = React.forwardRef<HTMLDivElement, { text: string }>(
        ({ text }, ref) => <div ref={ref}>{text}</div>
      );
    `,
    'barrel.ts': `export { RTooltip as Tooltip } from './Tooltip';`,
    'Card.tsx': dedent`
      import React from 'react';
      /** A card that groups related content. */
      function Card({ title }: { title: string }) {
        return <section>{title}</section>;
      }
      export default Card;
    `,
    'Input.tsx': dedent`
      import React from 'react';
      /** A text input. */
      export function Input({ value }: { value: string }) {
        return <input value={value} readOnly />;
      }
    `,
    'Plain.tsx': dedent`
      import React from 'react';
      export const Plain = ({ label }: { label: string }) => <span>{label}</span>;
    `,
    'node_modules/@acme/ui/package.json': JSON.stringify({
      name: '@acme/ui',
      main: 'dist/index.js',
      types: 'dist/index.d.ts',
    }),
    'node_modules/@acme/ui/dist/index.js': `export { Badge } from './Badge.js';`,
    'node_modules/@acme/ui/dist/Badge.js': `export const Badge = () => null;`,
    'node_modules/@acme/ui/dist/index.d.ts': `export { Badge } from './Badge';`,
    'node_modules/@acme/ui/dist/Badge.d.ts': dedent`
      /** A badge from a package that ships its build. */
      export declare const Badge: (props: { count: number }) => null;
    `,
    ...Object.fromEntries(
      Object.entries(stories).map(([name, source]) => [`${name}.stories.tsx`, source])
    ),
  });
  entries = Object.fromEntries(
    Object.keys(stories).map((name) => [
      name,
      {
        type: 'story',
        subtype: 'story',
        id: `${name.toLowerCase()}--default`,
        name: 'Default',
        title: name === 'Hook' ? 'Hooks/use Thing' : `Components/${name}`,
        importPath: `./${path.relative(tempDir, files[`${name}.stories.tsx`])}`,
      } satisfies IndexEntry,
    ])
  ) as typeof entries;
  vi.spyOn(process, 'cwd').mockReturnValue(tempDir);
});

afterAll(() => {
  vi.restoreAllMocks();
  cleanup(tempDir);
});

it.each(Object.keys(stories) as (keyof typeof stories)[])(
  'summarizes %s as docgen names and describes it',
  { timeout: 60_000 },
  async (name) => {
    const entry = entries[name];
    const docgen = await createDocgenProvider()(async () => undefined)({ entry });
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
  const summaries = await createSummaryProvider()(
    Object.values(entries).map((entry) => ({ entry }))
  );

  expect(summaries).toEqual([
    {
      name: 'Button',
      description: 'A button for the main action in a view.',
      summary: 'for user actions',
    },
    { name: 'Tooltip', description: 'A tooltip that replaces the title attribute.' },
    { name: 'Card', description: 'Cards as the dashboard uses them.' },
    { name: 'TextInput', description: 'A text input.' },
    { name: 'Plain' },
    { name: 'useThing' },
    { name: 'Badge', description: 'A badge from a package that ships its build.' },
  ]);
});
