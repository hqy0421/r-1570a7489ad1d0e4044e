import { materializePage, ReadingCursor } from './reader.mjs';
import { resolveFascicleStart } from '../catalog/fascicle.mjs';

export class RouteNavigator {
  constructor({ manifest, loader, history, specimen, journal, changed }) {
    this.manifest = manifest;
    this.loader = loader;
    this.history = history;
    this.specimen = specimen;
    this.journal = journal;
    this.changed = changed;
    this.current = null;
    this.pending = null;
    this.sequence = 0;
    this.cursor = null;
    this.fascicleOrigin = null;
  }

  async open(path, mode = 'push') {
    const tree = this.manifest.tree;
    const route = tree.get(path);
    const visit = this.journal.begin({
      path: route.path,
      from: this.current?.path ?? null,
      mode,
      entry: route.entry,
      initial: this.loader.state(route.entry),
    });
    const ticket = ++this.sequence;
    this.pending = route.path;
    this.changed();
    try {
      const module = await this.loader.load(route.entry, 'read');
      if (ticket !== this.sequence) {
        this.journal.finish(visit, 'superseded');
        return null;
      }
      const page = materializePage(route, module, this.specimen, tree);
      this.history.write(route.path, mode);
      this.current = page;
      this.cursor = new ReadingCursor(page);
      this.journal.finish(visit, 'opened');
      return page;
    } catch (error) {
      this.journal.finish(visit, 'failed', error.message);
      throw error;
    } finally {
      if (ticket === this.sequence) this.pending = null;
      this.changed();
    }
  }

  start() {
    return this.open(this.history.read(), 'replace');
  }

  /**
   * "Read from the beginning" on a fascicle page.
   *
   * Resolves the first readable material page in the catalogue's existing
   * reading order beneath `fasciclePath`, walking past organization-only
   * groups and pages deferred for this session. When nothing is readable the
   * caller stays on the fascicle and no visit is begun (so no opened-material
   * record is added). On success the target is opened with a pushed history
   * entry, so Back returns to the originating fascicle.
   */
  async startFascicle(fasciclePath, deferred = []) {
    const resolved = resolveFascicleStart(this.manifest.tree, fasciclePath, { deferred });
    if (!resolved.route) {
      return {
        started: false,
        origin: resolved.origin.path,
        target: null,
        skipped: resolved.skipped,
      };
    }
    this.fascicleOrigin = resolved.origin.path;
    const page = await this.open(resolved.route.path, 'push');
    return {
      started: page !== null,
      origin: resolved.origin.path,
      target: resolved.route.path,
      page,
      skipped: resolved.skipped,
    };
  }

  adjacent(direction) {
    if (!this.current) throw new Error('Open a page first');
    const route = this.current.neighbors[direction];
    if (!route) return Promise.resolve(null);
    return this.open(route.path);
  }
}
