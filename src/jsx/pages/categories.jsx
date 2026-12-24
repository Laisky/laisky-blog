'use strict';

import jsutils from '@laisky/js-utils';
import { gql } from 'graphql-request';
import React, { useCallback } from 'react';
import { Link, useParams } from 'react-router-dom';

import { Sidebar } from '../components/sidebar.jsx';
import { Tooltip } from '../components/Tooltip.jsx';
import {
  DurationDay,
  formatTs,
  getUserLanguage,
  graphqlQuery,
  isForce,
  KvKeyLanguage,
  KvKeyPrefixCache,
  ts2UTC,
} from '../library/base.jsx';
import { getCache, setCache } from '../library/storage.js';
import { usePublicNavigationData } from '../library/usePublicNavigationData.js';
import { useKvChange } from '../library/useKvChange.js';

export const loader = async ({ params, signal }) => {
  const language = await getUserLanguage();
  const cacheKey = KvKeyPrefixCache + (await jsutils.SHA256(`categories:${language}:${params.category}`));
  if (!isForce()) {
    const cacheData = await getCache(cacheKey);
    if (Array.isArray(cacheData?.postsData)) {
      return cacheData;
    }
  }

  let gqBody;
  if (params.category === 'all') {
    gqBody = gql`
            query {
                BlogPosts(
                    language: ${language}
                    page: {
                        page: 0
                        size: 200
                    }
                ) {
                    name
                    created_at
                    title
                }
            }
        `;
  } else {
    gqBody = gql`
            query {
                BlogPosts(
                    category_url: "${params.category}"
                    language: ${language}
                    page: {
                        page: 0
                        size: 200
                    }
                ) {
                    name
                    created_at
                    title
                }
            }
        `;
  }

  const resp = await graphqlQuery(gqBody, undefined, undefined, { signal });
  if (!Array.isArray(resp?.BlogPosts)) throw new Error('Invalid category response');
  const result = {
    postsData: resp.BlogPosts,
  };

  // update cache
  setCache(cacheKey, result, DurationDay);

  return result;
};

export const Categories = () => {
  const { category } = useParams();
  const loadPosts = useCallback(
    async (signal) => {
      const result = await loader({ params: { category }, signal });
      return result.postsData;
    },
    [category]
  );
  const { data: posts, loading: isLoading, failed, retry } = usePublicNavigationData(loadPosts, 'category_posts', 'error');

  useKvChange(KvKeyLanguage, retry);

  const categorySlug = category || 'all';
  const categoryName =
    categorySlug === 'all' ? 'All Posts' : categorySlug.replace(/[-_]/g, ' ').replace(/\b\w/g, (char) => char.toUpperCase());

  return (
    <div className="scrollable-content">
      <div id="categories" className="row g-3 g-xl-4 align-items-start">
        {/* category posts */}
        <div className="col-12 col-xl-8 posts">
          <header className="page-heading">
            <h1>{categoryName}</h1>
            <p>
              {isLoading
                ? 'Loading posts…'
                : failed
                  ? 'Posts could not be loaded.'
                  : `${posts.length} post${posts.length === 1 ? '' : 's'}`}
            </p>
          </header>

          {isLoading && (
            <div className="section-card placeholder-glow">
              <span className="placeholder col-8"></span>
              <span className="placeholder col-6"></span>
              <span className="placeholder col-5"></span>
            </div>
          )}

          {failed && (
            <button type="button" onClick={retry}>
              Retry loading posts
            </button>
          )}

          {!isLoading &&
            !failed &&
            posts.map((post) => (
              <div className="post" id={post.name} key={post.name}>
                <Tooltip content={ts2UTC(post.created_at)} placement="top">
                  <span className="tooltip-trigger">{formatTs(post.created_at)}</span>
                </Tooltip>
                <Link to={`/p/${post.name}/`}>{post.title}</Link>
              </div>
            ))}
        </div>

        {/* posts sidebar */}
        <div className="col-12 col-xl-3 d-none d-xl-block">
          <div className="sidebar">
            <Sidebar />
          </div>
        </div>
      </div>
    </div>
  );
};

export const categoryRoute = { path: 'categories/:category', element: <Categories /> };
