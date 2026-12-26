import { mountTop, api, $ } from './common.js';
const show = mountTop();
const look = async () => {
  try {
    const s = await api('/status');
    show?.(s);
    if (s.since)
      $('#since').textContent =
        'since ' +
        new Date(s.since).toLocaleString('en-GB', {
          day: 'numeric',
          month: 'long',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
          timeZone: 'UTC',
        }) +
        ' UTC';
  } catch {
    show?.(null);
  }
};
look();
setInterval(look, 15e3);
