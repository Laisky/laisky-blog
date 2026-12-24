'use strict';

import { gql } from 'graphql-request';
import React from 'react';
import { Tag } from 'lucide-react';
import { graphqlQuery } from '../library/base';
import { usePublicNavigationData } from '../library/usePublicNavigationData.js';

const loadTags = async (signal) => {
  const response = await graphqlQuery(
    gql`
      query {
        BlogTags
      }
    `,
    undefined,
    undefined,
    { signal }
  );
  if (!Array.isArray(response?.BlogTags)) throw new Error('Invalid sidebar tags response');
  return response.BlogTags;
};

export const Tags = () => {
  const { data: tags, failed, retry } = usePublicNavigationData(loadTags, 'sidebar_tags');

  const getTagClickHandler = (tag) => async (evt) => {
    evt.preventDefault();
    evt.stopPropagation();

    if (window.google && window.google.search.cse.element.getElement('post_search')) {
      google.search.cse.element.getElement('post_search').execute(tag);
    }
  };

  return (
    <section className="row console tags">
      <h2 className="d-flex align-items-center">
        <Tag size={14} className="me-2" />
        Tags
      </h2>
      <div className="tag-labels">
        {Array.isArray(tags) &&
          tags.map((tag) => (
            <span key={tag} onClick={getTagClickHandler(tag)} className="tag-chip">
              {tag}
            </span>
          ))}
        {failed && (
          <button type="button" onClick={retry}>
            Retry loading tags
          </button>
        )}
      </div>
    </section>
  );
};
