// What each kind of user sees: the tabs at the bottom, and the other screens under "More".
// Screens marked web are the web app's own pages, shown inside the app (signed in, without the web menu).
export const ROOM = ['OWNER', 'ADMIN', 'MANAGER', 'CONTROL', 'AUDITOR'];
export const ACT = ['OWNER', 'ADMIN', 'MANAGER', 'CONTROL'];

const TABS = {
  home: { name: 'HomeTab', title: 'Home', icon: 'grid' },
  map: { name: 'MapTab', title: 'Live map', icon: 'map' },
  alerts: { name: 'AlertsTab', title: 'Alerts', icon: 'notifications' },
  trips: { name: 'TripsTab', title: 'Trips', icon: 'git-commit' },
  load: { name: 'LoadTab', title: 'Loading', icon: 'cube', web: '/load' },
  receive: { name: 'ReceiveTab', title: 'Unloading', icon: 'checkbox', web: '/receive' },
  board: { name: 'BoardTab', title: 'Gate board', icon: 'tv', web: '/board' },
  patrol: { name: 'PatrolTab', title: 'Patrol', icon: 'shield', web: '/patrol' },
  checkpoint: { name: 'CheckpointTab', title: 'Checkpoint', icon: 'scan', web: '/checkpoint' },
  portal: { name: 'PortalTab', title: 'My trucks', icon: 'bus', web: '/portal' },
  more: { name: 'MoreTab', title: 'More', icon: 'ellipsis-horizontal-circle' },
};

export function tabsFor(role) {
  const t = (...keys) => keys.map((k) => TABS[k]);
  if (ROOM.includes(role)) return t('home', 'map', 'alerts', 'trips', 'more');
  if (role === 'SUPERVISOR') return t('home', 'load', 'receive', 'trips', 'more');
  if (role === 'LOADER') return t('load', 'trips', 'more');
  if (role === 'RECEIVER') return t('receive', 'trips', 'board', 'more');
  if (role === 'PATROL') return t('patrol', 'checkpoint', 'more');
  if (role === 'TRANSPORTER') return t('portal', 'more');
  return t('trips', 'more');
}

// [path, label, icon, roles]: the same screens and roles as the web app's menu.
const PAGES = [
  ['/control', 'Control room', 'radio', ['CONTROL', 'ADMIN', 'MANAGER', 'AUDITOR']],
  ['/birdseye', 'Bird’s-eye 3D', 'earth', ROOM],
  ['/brain', 'AI brain', 'sparkles', ROOM],
  ['/insights', 'Hidden patterns', 'git-network', ROOM],
  ['/cases', 'Cases', 'folder-open', ROOM],
  ['/reports', 'Reports', 'bar-chart', ['ADMIN', 'MANAGER', 'AUDITOR']],
  ['/scorecards', 'Scorecards', 'medal', ['ADMIN', 'MANAGER', 'AUDITOR']],
  ['/inventory', 'Stock', 'layers', ['ADMIN', 'MANAGER', 'AUDITOR', 'SUPERVISOR', 'RECEIVER']],
  ['/blacklist', 'Blacklist', 'ban', ['ADMIN', 'MANAGER', 'AUDITOR', 'CONTROL', 'SUPERVISOR']],
  ['/approvals', 'Approvals', 'checkmark-done', ['ADMIN', 'MANAGER', 'SUPERVISOR', 'AUDITOR']],
  ['/load', 'Loading gate', 'cube', ['ADMIN']],
  ['/receive', 'Unloading gate', 'checkbox', ['ADMIN']],
  ['/board', 'Gate board', 'tv', ['ADMIN', 'SUPERVISOR']],
  ['/patrol', 'Patrol', 'shield', ['ADMIN', 'MANAGER', 'CONTROL']],
  ['/checkpoint', 'Checkpoint scan', 'scan', ['ADMIN', 'MANAGER', 'CONTROL', 'SUPERVISOR']],
  ['/admin/trackers', 'Trackers', 'radio-button-on', ['ADMIN', 'MANAGER', 'AUDITOR']],
  ['/admin/places', 'Places and red areas', 'location', ['ADMIN']],
  ['/admin/people', 'People', 'people', ['ADMIN', 'AUDITOR']],
  ['/admin/masters', 'Lists', 'list', ['ADMIN', 'MANAGER']],
  ['/admin/settings', 'Rules', 'options', ['ADMIN', 'AUDITOR']],
  ['/admin/audit', 'Activity log', 'document-text', ['ADMIN', 'AUDITOR']],
];

/** The other screens this person may open, for the More tab. The owner may open them all. */
export function pagesFor(role) {
  const tabs = new Set(tabsFor(role).map((t) => t.web).filter(Boolean));
  return PAGES.filter(([path, , , roles]) => (role === 'OWNER' || roles.includes(role)) && !tabs.has(path)).map(([path, label, icon]) => ({ path, label, icon }));
}
