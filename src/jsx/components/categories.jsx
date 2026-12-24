'use strict';

import { gql } from 'graphql-request';
import React from 'react';
import { Link } from 'react-router-dom';
import { Folder, Layers, List } from 'lucide-react';
import { graphqlQuery } from '../library/base';
import { usePublicNavigationData } from '../library/usePublicNavigationData.js';

const loadCategories = async (signal) => {
  const response = await graphqlQuery(
    gql`
      query {
        BlogPostCategories {
          name
          url
        }
      }
    `,
    undefined,
    undefined,
    { signal }
  );
  if (!Array.isArray(response?.BlogPostCategories)) throw new Error('Invalid sidebar categories response');
  return response.BlogPostCategories;
};

export const Categories = () => {
  const { data: categories, failed, retry } = usePublicNavigationData(loadCategories, 'sidebar_categories');
  return (
    <section className="row console categories">
      <h2 className="d-flex align-items-center">
        <List size={14} className="me-2" />
        Categories
      </h2>
      <div>
        <ul>
          <li key="all">
            <Link to="/categories/all/">
              <Layers size={14} className="me-2" />
              All
            </Link>
          </li>
          {categories &&
            categories.map((cate) => (
              <li key={cate.url}>
                <Link to={`/categories/${cate.url}/`}>
                  <Folder size={14} className="me-2" />
                  {cate.name}
                </Link>
              </li>
            ))}
        </ul>
        {failed && (
          <button type="button" onClick={retry}>
            Retry loading categories
          </button>
        )}
      </div>
    </section>
  );
};
