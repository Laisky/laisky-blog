import React, { useLayoutEffect } from 'react';
import { MemoryRouter, createMemoryRouter, RouterProvider } from 'react-router-dom';
import { render, screen, fireEvent, waitFor, act, cleanup } from '@testing-library/react';
import { it, expect, vi, afterEach } from 'vitest';
import { Categories } from '../../components/categories.jsx';
import { Tags } from '../../components/tags.jsx';
import { categoryRoute, loader } from '../../pages/categories.jsx';
vi.mock('@laisky/js-utils', () => ({ default: { SHA256: async (key) => key } }));
vi.mock('../../library/base', () => ({
  graphqlQuery: vi.fn(),
  DurationDay: 86400000,
  KvKeyLanguage: 'language',
  KvKeyPrefixCache: 'cache',
  formatTs: () => '',
  ts2UTC: () => '',
  getUserLanguage: vi.fn(async () => 'en_US'),
  isForce: () => false,
}));
vi.mock('../../library/storage.js', () => ({
  getCache: vi.fn(async () => null),
  setCache: vi.fn(async () => {}),
  kvSubscribe: () => () => {},
}));
vi.mock('../../components/sidebar.jsx', () => ({ Sidebar: () => null }));
vi.mock('../../components/Tooltip.jsx', () => ({ Tooltip: ({ children }) => children }));
vi.mock('../../library/failureReport.js', () => ({ reportFailure: vi.fn() }));

import { graphqlQuery, getUserLanguage } from '../../library/base';
import { getCache, setCache } from '../../library/storage.js';
import { reportFailure } from '../../library/failureReport.js';
import { usePublicNavigationData } from '../../library/usePublicNavigationData.js';

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
const mount = () =>
  render(
    <MemoryRouter>
      <Categories />
      <Tags />
    </MemoryRouter>
  );
it('sidebar failure leaves navigation and retries; ordinary success restores the previous functionality', async () => {
  graphqlQuery.mockRejectedValue(new TypeError('Failed to fetch'));
  mount();
  expect(await screen.findByRole('link', { name: 'All' })).toBeTruthy();
  expect(await screen.findByRole('button', { name: 'Retry loading categories' })).toBeTruthy();
  expect(await screen.findByRole('button', { name: 'Retry loading tags' })).toBeTruthy();
  expect(reportFailure.mock.calls.map((x) => x[0]).sort()).toEqual(['sidebar_categories', 'sidebar_tags']);
  expect(reportFailure.mock.calls.every((x) => x[2] === 'warning')).toBe(true);
  graphqlQuery.mockImplementation(async (q) =>
    q.includes('BlogTags') ? { BlogTags: ['sample-tag'] } : { BlogPostCategories: [{ name: 'Sample', url: 'sample' }] }
  );
  fireEvent.click(screen.getByRole('button', { name: 'Retry loading categories' }));
  fireEvent.click(screen.getByRole('button', { name: 'Retry loading tags' }));
  expect(await screen.findByRole('link', { name: 'Sample' })).toBeTruthy();
  expect(await screen.findByText('sample-tag')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Retry loading tags' })).toBeNull();
});
it('unmount cancels transport and does not report an obsolete request', async () => {
  const signals = [];
  graphqlQuery.mockImplementation(
    (_, _vars, _headers, { signal }) =>
      new Promise((_, reject) => {
        signals.push(signal);
        signal.addEventListener('abort', () => reject(new globalThis.DOMException('Canceled', 'AbortError')));
      })
  );
  const rendered = mount();
  await waitFor(() => expect(signals).toHaveLength(2));
  rendered.unmount();
  await act(async () => {});
  expect(signals.every((s) => s.aborted)).toBe(true);
  expect(reportFailure).not.toHaveBeenCalled();
});

it('a category route exits its loading state on failure and renders articles on retry', async () => {
  graphqlQuery.mockRejectedValue(new TypeError('Failed to fetch'));
  render(<RouterProvider router={createMemoryRouter([categoryRoute], { initialEntries: ['/categories/all/'] })} />);
  expect(await screen.findByRole('button', { name: 'Retry loading posts' })).toBeTruthy();
  expect(screen.queryByText('Loading posts…')).toBeNull();
  expect(reportFailure.mock.calls[0][0]).toBe('category_posts');
  expect(reportFailure.mock.calls[0][2]).toBe('error');
  expect(screen.getByText('Posts could not be loaded.')).toBeTruthy();
  graphqlQuery.mockResolvedValue({ BlogPosts: [{ name: 'sample', title: 'Sample post' }] });
  fireEvent.click(screen.getByRole('button', { name: 'Retry loading posts' }));
  expect(await screen.findByRole('link', { name: 'Sample post' })).toBeTruthy();
});

it('does not cache invalid response and bypasses invalid historical cache', async () => {
  getCache.mockResolvedValue({ postsData: null });
  graphqlQuery.mockResolvedValueOnce({ BlogPosts: null }).mockResolvedValueOnce({ BlogPosts: [] });
  await expect(loader({ params: { category: 'all' } })).rejects.toThrow('Invalid category response');
  expect(setCache).not.toHaveBeenCalled();
  await expect(loader({ params: { category: 'all' } })).resolves.toEqual({ postsData: [] });
  expect(graphqlQuery).toHaveBeenCalledTimes(2);
  expect(setCache).toHaveBeenCalledTimes(1);
});

it('reads language once so cache and query agree during a language change', async () => {
  getUserLanguage.mockResolvedValueOnce('en_US').mockResolvedValue('zh_CN');
  graphqlQuery.mockResolvedValue({ BlogPosts: [] });
  await loader({ params: { category: 'general' } });
  expect(graphqlQuery.mock.calls[0][0]).toContain('language: en_US');
  expect(setCache.mock.calls[0][0]).toBe('cachecategories:en_US:general');
  expect(getUserLanguage).toHaveBeenCalledTimes(1);
});

it('never renders the previous category failure for the next load identity', async () => {
  const observed = [];
  const failedLoad = async () => {
    throw new Error('first route failed');
  };
  const nextLoad = async () => [];
  const Probe = ({ read }) => {
    const state = usePublicNavigationData(read, 'category_posts');
    useLayoutEffect(() => {
      observed.push({ read, loading: state.loading, failed: state.failed });
    });
    return <span>{state.failed ? 'failure' : state.loading ? 'loading' : 'success'}</span>;
  };
  const view = render(<Probe read={failedLoad} />);
  await screen.findByText('failure');
  view.rerender(<Probe read={nextLoad} />);
  expect(observed.find((state) => state.read === nextLoad)).toEqual({ read: nextLoad, loading: true, failed: false });
  await screen.findByText('success');
});
