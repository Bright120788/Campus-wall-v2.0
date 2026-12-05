import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Bookmark, LoaderCircle } from 'lucide-react';
import { api, errorMessage } from './api';
import { PostCard } from './post-card';
import type { FeedResponse, Post } from './types';
import { EmptyState, Pagination } from './ui';

export function BookmarksPage() {
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Number.parseInt(params.get('page') || '1', 10) || 1);
  const [feed, setFeed] = useState<FeedResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    document.title = '我的收藏 · 十一校园墙';
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    api
      .get<FeedResponse>(`/api/bookmarks?page=${page}&pageSize=10`)
      .then((data) => {
        if (!cancelled) setFeed(data);
      })
      .catch((caught) => {
        if (!cancelled) setError(errorMessage(caught));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [page]);

  function updatePost(next: Post) {
    setFeed((current) =>
      current
        ? {
            ...current,
            items: next.viewer?.bookmarked
              ? current.items.map((item) => (item.id === next.id ? next : item))
              : current.items.filter((item) => item.id !== next.id),
            total: next.viewer?.bookmarked ? current.total : Math.max(0, current.total - 1),
          }
        : current,
    );
  }

  return (
    <div className="page-container bookmarks-page">
      <header className="page-heading">
        <div>
          <span className="eyebrow">SAVED FOR LATER</span>
          <h1>
            我的收藏 <Bookmark size={26} />
          </h1>
          <p>留在这里的帖子，适合慢慢读。取消收藏后会从列表里消失。</p>
        </div>
      </header>

      {loading ? (
        <div className="page-loading">
          <LoaderCircle className="spin" size={24} />
          <span>正在翻你的收藏夹</span>
        </div>
      ) : error ? (
        <div className="state-card state-card--inline">
          <p>{error}</p>
          <Link className="btn btn--primary btn--sm" to="/">
            回到首页
          </Link>
        </div>
      ) : feed?.items.length ? (
        <>
          <div className="post-list">
            {feed.items.map((post) => (
              <PostCard key={post.id} post={post} onChange={updatePost} />
            ))}
          </div>
          {feed.total > feed.pageSize ? (
            <Pagination
              page={page}
              totalPages={Math.ceil(feed.total / feed.pageSize)}
              onChange={(nextPage) => {
                const next = new URLSearchParams(params);
                next.set('page', String(nextPage));
                setParams(next);
                window.scrollTo(0, 0);
              }}
            />
          ) : null}
        </>
      ) : (
        <EmptyState
          title="收藏夹还是空的"
          description="在帖子上点一下书签图标，它就会留在这里。"
          action={
            <Link className="btn btn--primary btn--sm" to="/">
              去首页看看
            </Link>
          }
        />
      )}
    </div>
  );
}
