/**
 * Docs access backed by the live open services (docgen-server mode, selected when the docgen
 * services actually registered — see `createLocalDocsAccess`).
 *
 * Two properties make this different from reading the service aggregates directly. Visibility comes
 * from the story index, so the listing matches what core's manifest generator would emit — same
 * `manifest` tag filter, same component selection, same order — instead of whatever happens to have
 * been extracted so far. And a listing takes its names and summaries from `summarizeComponents`,
 * while a single-entry lookup uses the per-id queries, so resolving one component never extracts
 * the others.
 */

import type { StoryIndex } from 'storybook/internal/types';

import { getComponentIdFromEntry } from '../../../../common/utils/component-id.ts';
import {
  isEligibleStoryEntry,
  selectComponentEntriesByComponentId,
} from '../../../../common/utils/select-component-entry.ts';
import {
  OpenServiceDocgenMissingComponentError,
  OpenServiceMissingServiceError,
} from '../../../../server-errors.ts';
import { Tag } from '../../../constants/tags.ts';
import type { ComponentSummary, DocgenService } from '../../services/docgen/definition.ts';
import type { StoryDocsService } from '../../services/story-docs/definition.ts';
import type { ToolsetGetService } from '../../toolset-definition.ts';
import { toShallowManifests, type DocsAccess, type ResolvedDocsEntry } from './access.ts';
import type { DocsClassification } from './classify-services.ts';
import {
  adaptCoreComponent,
  adaptCoreDoc,
  type CoreDocgenComponent,
} from './manifest-formatter/adapt-core-manifest.ts';
import type { ComponentManifestV1, DocV1 } from './manifest-formatter/manifest-types.ts';
import { selectAttachedDocs, type MdxPayload } from './map.ts';

/** Stable addon-docs MDX service id. Kept local so the docs toolset does not import core-server. */
const MDX_SERVICE_ID = 'addon-docs/mdx';

type MdxService = {
  queries: {
    mdxForAllComponents: {
      loaded: () => Promise<Record<string, MdxPayload | undefined>>;
    };
    mdxForComponent: {
      loaded: (input: { id: string }) => Promise<MdxPayload | undefined>;
    };
  };
};

export type ServiceDocsAccessOptions = {
  storyIndex: { getIndex: () => Promise<StoryIndex> };
  getService: ToolsetGetService;
};

function manifestEntries(index: StoryIndex) {
  return Object.values(index.entries).filter(
    (entry) => entry.tags?.includes(Tag.MANIFEST) ?? false
  );
}

function listComponents(
  index: StoryIndex,
  summaries: ComponentSummary[],
  withStoryIds: boolean
): Record<string, ComponentManifestV1> {
  const summaryById = new Map(summaries.map((summary) => [summary.id, summary]));
  const storiesByComponentId = withStoryIds
    ? Map.groupBy(
        Object.values(index.entries).filter(isEligibleStoryEntry),
        getComponentIdFromEntry
      )
    : undefined;

  const components: Record<string, ComponentManifestV1> = {};
  for (const [id, entry] of selectComponentEntriesByComponentId(manifestEntries(index))) {
    const { name = id, description, summary } = summaryById.get(id) ?? {};
    const stories = entry.type === 'story' ? storiesByComponentId?.get(id) : undefined;
    components[id] = {
      id,
      name,
      ...(description !== undefined ? { description } : {}),
      ...(summary !== undefined ? { summary } : {}),
      ...(stories ? { stories: stories.map((story) => ({ id: story.id, name: story.name })) } : {}),
    };
  }
  return components;
}

/**
 * Derives the visible set from the story index using core's manifest rules.
 *
 * Component ids keep story-index order: the sidebar order is the order a reader expects, and
 * re-sorting here would silently disagree with every other manifest surface.
 */
function classifyIndex(index: StoryIndex): DocsClassification {
  const entries = manifestEntries(index);

  const attachedDocsByComponent = new Map<string, string[]>();
  const unattachedDocs: DocsClassification['unattachedDocs'] = new Map();
  for (const entry of entries) {
    if (entry.type !== 'docs') {
      continue;
    }
    if (entry.tags?.includes(Tag.UNATTACHED_MDX)) {
      unattachedDocs.set(entry.id, { name: entry.name, title: entry.title });
    } else if (entry.tags?.includes(Tag.ATTACHED_MDX)) {
      const componentId = getComponentIdFromEntry(entry);
      attachedDocsByComponent.set(componentId, [
        ...(attachedDocsByComponent.get(componentId) ?? []),
        entry.id,
      ]);
    }
  }

  return {
    componentIds: [...selectComponentEntriesByComponentId(entries).keys()],
    unattachedDocs,
    attachedDocsByComponent,
  };
}

/** Optional services resolve to `undefined` rather than throwing when they are not registered. */
function tryGetService<T>(getService: ToolsetGetService, serviceId: string): T | undefined {
  try {
    return getService<T>(serviceId, { internal: true });
  } catch (error) {
    if (error instanceof OpenServiceMissingServiceError) {
      return undefined;
    }
    throw error;
  }
}

/**
 * Component payload loads throw when an id has no component entry in the index. Standalone docs ids
 * and ids that don't exist at all both land there, and both are answered by absence rather than a
 * failure, so the typed error becomes `undefined`.
 */
async function loadOptionalComponentPayload<T>(
  load: Promise<T | undefined>
): Promise<T | undefined> {
  try {
    return await load;
  } catch (error) {
    if (error instanceof OpenServiceDocgenMissingComponentError) {
      return undefined;
    }
    throw error;
  }
}

export function createServiceDocsAccess({
  storyIndex,
  getService,
}: ServiceDocsAccessOptions): DocsAccess {
  // The index and the services are read on every call. Both cache internally, and re-reading is
  // what keeps the toolset in lock-step with HMR.
  const classify = async () => classifyIndex(await storyIndex.getIndex());
  const getDocgen = () => getService<DocgenService>('core/docgen', { internal: true });
  const getStoryDocs = () => getService<StoryDocsService>('core/story-docs', { internal: true });
  const getMdx = () => tryGetService<MdxService>(getService, MDX_SERVICE_ID);

  async function listDocs(classification: DocsClassification): Promise<Record<string, DocV1>> {
    if (classification.unattachedDocs.size === 0) {
      return {};
    }

    const allMdx = (await getMdx()?.queries.mdxForAllComponents.loaded()) ?? {};

    const docs: Record<string, DocV1> = {};
    for (const [docId, { name, title }] of classification.unattachedDocs) {
      // The name and title come from the index entry: it exists even when the MDX service does not.
      const payload = allMdx[docId]?.docs?.[docId];
      docs[docId] = {
        id: docId,
        name,
        title,
        ...(payload?.summary !== undefined ? { summary: payload.summary } : {}),
      };
    }

    return docs;
  }

  async function resolveComponent(
    id: string,
    classification: DocsClassification
  ): Promise<ResolvedDocsEntry> {
    const mdx = getMdx();
    const [docgenPayload, storyDocsPayload] = await Promise.all([
      loadOptionalComponentPayload(getDocgen().queries.docgen.loaded({ id })),
      loadOptionalComponentPayload(getStoryDocs().queries.storyDocs.loaded({ id })),
    ]);

    const hasAttachedDocs = (classification.attachedDocsByComponent.get(id)?.length ?? 0) > 0;
    const mdxPayload =
      hasAttachedDocs && mdx
        ? await loadOptionalComponentPayload(mdx.queries.mdxForComponent.loaded({ id }))
        : undefined;
    const docs = selectAttachedDocs(classification, id, mdxPayload);

    const core: CoreDocgenComponent = {
      ...docgenPayload,
      id,
      name: docgenPayload?.name ?? id,
      ...(storyDocsPayload?.stories ? { stories: storyDocsPayload.stories } : {}),
      ...(storyDocsPayload?.import ? { import: storyDocsPayload.import } : {}),
      ...(docs ? { docs } : {}),
    };

    return { kind: 'component', component: adaptCoreComponent(core) };
  }

  async function resolveStandaloneDoc(id: string): Promise<ResolvedDocsEntry | undefined> {
    const mdx = getMdx();
    const payload = mdx
      ? await loadOptionalComponentPayload(mdx.queries.mdxForComponent.loaded({ id }))
      : undefined;
    const doc = payload?.docs?.[id];
    return doc ? { kind: 'doc', doc: adaptCoreDoc(doc) } : undefined;
  }

  return {
    async list({ withStoryIds }) {
      const index = await storyIndex.getIndex();
      const [summaries, docs] = await Promise.all([
        getDocgen().commands.summarizeComponents(undefined),
        listDocs(classifyIndex(index)),
      ]);
      return toShallowManifests(listComponents(index, summaries, withStoryIds), docs);
    },

    // A component is named by the last segment of its title, the name the React manifest falls back
    // to, so that suggesting close ids reads no service.
    async listNames() {
      const index = await storyIndex.getIndex();
      const components = [...selectComponentEntriesByComponentId(manifestEntries(index))].map(
        ([id, entry]) => ({ id, name: entry.title.split('/').at(-1)!.replace(/\s+/g, '') })
      );
      const docs = [...classifyIndex(index).unattachedDocs].map(([id, { title }]) => ({
        id,
        name: title,
      }));
      return [...components, ...docs];
    },

    async resolve(id) {
      const classification = await classify();

      if (classification.unattachedDocs.has(id)) {
        return resolveStandaloneDoc(id);
      }
      if (classification.componentIds.includes(id)) {
        return resolveComponent(id, classification);
      }
      return undefined;
    },
  };
}
