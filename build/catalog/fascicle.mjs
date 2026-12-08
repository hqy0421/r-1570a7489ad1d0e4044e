import { routePath } from './paths.mjs';

export const ROLE_MATERIAL = 'material';
export const ROLE_GROUP = 'group';

const GROUP_ROLE_ALIASES = new Set([
  'group', 'groups', 'section', 'sections', 'folder', 'folders',
  'organizer', 'organisers', 'organizers', 'organization', 'organisation',
  'organization-only', 'organisation-only', 'divider', 'dividers', 'heading',
]);

const MATERIAL_ROLE_ALIASES = new Set([
  'material', 'materials', 'page', 'pages', 'leaf', 'leaves',
  'sheet', 'sheets', 'document', 'documents', 'content', 'reading',
]);

/**
 * Normalize the optional catalogue role of a route.
 *
 * A `group` route exists only to organize the tree (a section/folder): it is
 * never the destination of "read from the beginning" and carries no required
 * reading for an edition. Every other route is a readable material page.
 *
 * The canonical field is `role` (`'material' | 'group'`); a few common
 * configuration spellings (`kind`/`type` and boolean flags) are accepted so a
 * catalogue can declare its organizational groups in the shape it prefers.
 */
export function normalizeRouteRole(input = {}) {
  const declared = input.role ?? input.kind ?? input.type;
  if (declared !== undefined && declared !== null && String(declared).trim() !== '') {
    const key = String(declared).trim().toLowerCase();
    if (GROUP_ROLE_ALIASES.has(key)) return ROLE_GROUP;
    if (MATERIAL_ROLE_ALIASES.has(key)) return ROLE_MATERIAL;
    throw new Error('Unknown catalogue page role: ' + declared);
  }
  if (input.group === true || input.organizational === true ||
      input.organizationOnly === true || input.organisationOnly === true ||
      input.organizer === true || input.organizeOnly === true) {
    return ROLE_GROUP;
  }
  return ROLE_MATERIAL;
}

export function isGroupRoute(route) {
  return Boolean(route) && route.role === ROLE_GROUP;
}

/**
 * Session-scoped set of pages the operator has deferred for this reading
 * session ("本次暂缓"). Deferral never changes the catalogue configuration and
 * is held in memory only, like the rest of the local reading session.
 */
export class DeferredPages {
  constructor(paths = []) {
    this.paths = new Set();
    for (const path of paths) this.add(path);
  }

  add(path) {
    this.paths.add(routePath(path));
    return this;
  }

  delete(path) {
    return this.paths.delete(routePath(path));
  }

  has(path) {
    return this.paths.has(routePath(path));
  }

  toggle(path) {
    const key = routePath(path);
    if (this.paths.has(key)) this.paths.delete(key);
    else this.paths.add(key);
    return this.paths.has(key);
  }

  clear() {
    this.paths.clear();
  }

  get size() {
    return this.paths.size;
  }

  snapshot() {
    return [...this.paths];
  }
}

function deferredSet(deferred) {
  if (deferred instanceof DeferredPages) return deferred;
  if (deferred instanceof Set) return new DeferredPages([...deferred]);
  return new DeferredPages(deferred ?? []);
}

/**
 * The pages inside a fascicle in the catalogue's existing reading order.
 *
 * `RouteTree.subtree()` is the same depth-first order that backs
 * `RouteTree.neighbors()` (the Previous/Next sheet sequence), so "现有阅读顺序"
 * is reused rather than redefined. The fascicle root itself is the launch page
 * the operator is looking at; the search targets the material pages beneath
 * it. Pass `includeRoot: true` to consider the root as well.
 */
export function fascicleSequence(tree, fasciclePath, options = {}) {
  const root = tree.get(fasciclePath);
  const ordered = tree.subtree(root.path);
  if (options.includeRoot) return ordered;
  return ordered.filter(route => route.path !== root.path);
}

/**
 * Find the first readable material page of a fascicle.
 *
 * Organizational groups are walked past (search continues deeper/next), and
 * session-deferred pages are skipped in favour of the following page. When no
 * readable page remains, `route` is `null` and the caller must leave the
 * operator on the fascicle without opening (and therefore recording) anything.
 *
 * Returns `{ origin, sequence, route, skipped }` where `skipped` lists every
 * node passed over with its reason (`'group'` or `'deferred'`).
 */
export function resolveFascicleStart(tree, fasciclePath, options = {}) {
  const origin = tree.get(fasciclePath);
  const deferred = deferredSet(options.deferred);
  const isGroup = options.isGroup ?? isGroupRoute;
  const isDeferred = options.isDeferred ?? (route => deferred.has(route.path));
  const sequence = fascicleSequence(tree, origin.path, options);
  const skipped = [];
  for (const route of sequence) {
    if (isGroup(route)) {
      skipped.push({ path: route.path, title: route.title, reason: ROLE_GROUP });
      continue;
    }
    if (isDeferred(route)) {
      skipped.push({ path: route.path, title: route.title, reason: 'deferred' });
      continue;
    }
    return { origin, sequence, route, skipped };
  }
  return { origin, sequence, route: null, skipped };
}

/** Convenience form returning just the first readable route (or `null`). */
export function firstReadablePage(tree, fasciclePath, options = {}) {
  return resolveFascicleStart(tree, fasciclePath, options).route;
}
