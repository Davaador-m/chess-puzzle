import { signal } from '../lib.js';

export const PAGES = ['play', 'puzzles', 'openings', 'analysis', 'coach'];
const read = () => {
  const page = location.hash.replace(/^#\/?/, '').split('/')[0];
  return PAGES.includes(page) ? page : 'play';
};
export const page = signal(read());
window.addEventListener('hashchange', () => (page.value = read()));

export const go = (name) => void (location.hash = `#/${name}`);
