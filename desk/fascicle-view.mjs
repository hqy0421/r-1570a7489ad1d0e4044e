import {
  element, heading, note, button, routeButton, panel,
} from './elements.mjs';
import {
  resolveFascicleStart, isGroupRoute, ROLE_GROUP,
} from '../catalog/fascicle.mjs';
import { pathSegments } from '../catalog/paths.mjs';

function roleBadge(route, state) {
  const label = isGroupRoute(route)
    ? '分组 · 仅用于组织'
    : state === 'deferred'
      ? '本次暂缓'
      : state === 'first'
        ? '首张可阅'
        : '资料页';
  return element('span', {
    className: 'fascicle-badge ' + (isGroupRoute(route) ? 'badge-group'
      : state === 'deferred' ? 'badge-deferred'
        : state === 'first' ? 'badge-first' : 'badge-material'),
    'data-role': route.role,
    text: label,
  });
}

function fascicleRow(desk, run, route, resolved) {
  const open = path => run(() => desk.open(path));
  const group = isGroupRoute(route);
  const deferred = desk.deferrals.has(route.path);
  const first = resolved.route?.path === route.path;
  const state = group ? ROLE_GROUP : deferred ? 'deferred' : first ? 'first' : 'material';
  const depth = pathSegments(route.path).length - pathSegments(desk.reader.current.path).length;
  const row = element('li', {
    className: 'fascicle-row ' + (first ? 'is-first' : '') + (deferred ? 'is-deferred' : ''),
    'data-fascicle-row': route.path,
    'data-role': route.role,
    'data-deferred': deferred ? 'true' : 'false',
  });
  row.append(element('span', {
    className: 'fascicle-indent', 'aria-hidden': 'true',
    text: '· '.repeat(Math.max(0, depth)),
  }));
  row.append(routeButton(route, open));
  row.append(roleBadge(route, state));
  if (!group) {
    row.append(button(
      deferred ? '恢复阅览' : '本次暂缓',
      () => run(() => desk.toggleDeferred(route.path)),
      {
        className: 'defer-toggle',
        'data-action': 'defer-page',
        'data-path': route.path,
        'aria-pressed': deferred ? 'true' : 'false',
        title: deferred ? '取消本次暂缓，下一次从头阅览会包含该页' : '本次阅读先跳过这张资料页',
      },
    ));
  }
  return row;
}

/**
 * The "Read from the beginning" control centre shown on fascicle (branch)
 * pages. It lists the fascicle's pages in the existing reading order, marks
 * organization-only groups and session-deferred pages, and launches the first
 * readable material page.
 */
export function fasciclePanel(desk, run, page) {
  const tree = desk.manifest.tree;
  const resolved = resolveFascicleStart(tree, page.path, { deferred: desk.deferrals });
  const groupCount = resolved.sequence.filter(isGroupRoute).length;
  const deferredCount = resolved.sequence.filter(route =>
    !isGroupRoute(route) && desk.deferrals.has(route.path)).length;
  const start = button('从头阅览', () => run(() => desk.startFascicle(page.path)), {
    className: 'fascicle-start',
    'data-action': 'start-reading',
    'data-fascicle': page.path,
    title: '从头阅览 · Read from the beginning: open the first readable material page in reading order',
  });
  const summary = resolved.route
    ? note('阅读顺序共 ' + resolved.sequence.length + ' 个页位 · 分组 ' + groupCount +
        ' · 本次暂缓 ' + deferredCount + '；首张可阅：' + resolved.route.title)
    : note('阅读顺序共 ' + resolved.sequence.length + ' 个页位 · 分组 ' + groupCount +
        ' · 本次暂缓 ' + deferredCount + '；本分册当前没有可阅的资料页。');
  const list = element('ul', { className: 'fascicle-list', 'aria-label': '分册阅读顺序' },
    ...resolved.sequence.map(route => fascicleRow(desk, run, route, resolved)));
  return panel(
    element('div', { className: 'fascicle-head' },
      heading('分册顺读', 2),
      element('p', {
        className: 'note fascicle-hint',
        text: '按目录现有阅读顺序寻找首张可阅资料页：遇到仅用于组织的分组继续往下，遇到本次暂缓的页接着找下一张。顺读后浏览器后退回到本分册。',
      }),
    ),
    element('div', { className: 'controls fascicle-actions' }, start),
    summary,
    list,
  );
}
