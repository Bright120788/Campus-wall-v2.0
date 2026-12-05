import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Bookmark,
  EyeOff,
  Flag,
  MessageCircle,
  Send,
  Share2,
  ThumbsDown,
  ThumbsUp,
  Trash2,
} from 'lucide-react';
import { api, errorMessage } from './api';
import { useAuth } from './auth';
import type { Comment, Post } from './types';
import { PostVisibilityBadge } from './post-appeal';
import {
  Avatar,
  ConfirmDialog,
  EmptyState,
  Markdown,
  ReportDialog,
  Spinner,
  Tag,
  formatDateTime,
  relativeTime,
  useToast,
} from './ui';

type CommentNode = Comment & { children: CommentNode[] };

function buildTree(comments: Comment[]): CommentNode[] {
  const map = new Map<number, CommentNode>();
  for (const comment of comments) map.set(comment.id, { ...comment, children: [] });
  const roots: CommentNode[] = [];
  for (const comment of comments) {
    const node = map.get(comment.id)!;
    if (comment.parentId && map.has(comment.parentId)) {
      map.get(comment.parentId)!.children.push(node);
    } else {
      roots.push(node);
    }
  }
  return roots;
}

function CommentComposer({
  postId,
  parentId,
  onCreated,
  onCancel,
  compact = false,
}: {
  postId: number;
  parentId: number | null;
  onCreated: (comment: Comment) => void;
  onCancel?: () => void;
  compact?: boolean;
}) {
  const { user } = useAuth();
  const { notify } = useToast();
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!body.trim()) return;
    setBusy(true);
    setError('');
    try {
      const data = await api.post<{ comment: Comment }>(`/api/posts/${postId}/comments`, {
        body,
        parentId,
      });
      setBody('');
      onCreated(data.comment);
      notify(parentId ? '回复已发布。' : '评论已发布。', 'success');
      onCancel?.();
    } catch (submitError) {
      setError(errorMessage(submitError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={`comment-composer ${compact ? 'comment-composer--compact' : ''}`} onSubmit={submit}>
      <Avatar nickname={user?.nickname || '我'} seed={user?.avatarSeed} avatarId={user?.avatarId} size={compact ? 30 : 36} />
      <div className="comment-composer__main">
        <textarea
          value={body}
          onChange={(event) => setBody(event.target.value)}
          rows={compact ? 2 : 3}
          maxLength={5000}
          placeholder={parentId ? '写下你的回复…支持 Markdown 与 LaTeX' : '说点什么。支持 Markdown 与 LaTeX，例如 $E=mc^2$。'}
          aria-label={parentId ? '回复内容' : '评论内容'}
        />
        <div className="comment-composer__foot">
          <span className="comment-composer__identity">
            以 <strong>{user?.nickname}</strong> 的昵称发布
          </span>
          <span className="comment-composer__count">{body.length}/5000</span>
          {onCancel ? (
            <button type="button" className="btn btn--ghost btn--small" onClick={onCancel}>
              取消
            </button>
          ) : null}
          <button type="submit" className="btn btn--primary btn--small" disabled={busy || !body.trim()}>
            <Send size={14} /> {busy ? '发布中' : '发布'}
          </button>
        </div>
        {error ? <p className="form-error">{error}</p> : null}
      </div>
    </form>
  );
}

function CommentItem({
  comment,
  depth,
  postId,
  onCreated,
  onDeleted,
}: {
  comment: CommentNode;
  depth: number;
  postId: number;
  onCreated: (comment: Comment) => void;
  onDeleted: (id: number) => void;
}) {
  const { user } = useAuth();
  const { notify } = useToast();
  const [replying, setReplying] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const isOwner = Boolean(user && comment.author && user.id === comment.author.id);
  const canInteract = !comment.isDeleted && !comment.isHidden;

  async function remove() {
    setDeleting(true);
    try {
      await api.delete(`/api/comments/${comment.id}`);
      notify('评论已删除。', 'success');
      setDeleteOpen(false);
      onDeleted(comment.id);
    } catch (error) {
      notify(errorMessage(error), 'error');
    } finally {
      setDeleting(false);
    }
  }

  return (
    <li className="comment">
      <div className="comment__body" style={{ '--comment-depth': Math.min(depth, 6) } as React.CSSProperties}>
        {comment.isDeleted || comment.isHidden ? (
          <div className="comment__tombstone">
            <MessageCircle size={15} />
            {comment.isDeleted ? '这条评论已被删除' : '这条评论仅作者可见'}
          </div>
        ) : (
          <>
            <div className="comment__head">
              <Link
                to={comment.author ? `/u/${comment.author.id}` : '#'}
                className="comment__author"
              >
                <Avatar
                  nickname={comment.author?.nickname || '已注销'}
                  seed={comment.author?.avatarSeed}
                  avatarId={comment.author?.avatarId}
                  size={28}
                />
                <strong>{comment.author?.nickname || '已注销用户'}</strong>
                {comment.author?.role === 'admin' ? <em className="role-badge">管理员</em> : null}
              </Link>
              <time dateTime={comment.createdAt} title={formatDateTime(comment.createdAt, true)}>
                {relativeTime(comment.createdAt)}
              </time>
            </div>
            <Markdown compact>{comment.body || ''}</Markdown>
            <div className="comment__actions">
              <button type="button" onClick={() => setReplying((value) => !value)}>
                回复
              </button>
              {isOwner ? (
                <button type="button" onClick={() => setDeleteOpen(true)}>
                  <Trash2 size={13} /> 删除
                </button>
              ) : null}
              <button type="button" onClick={() => setReportOpen(true)}>
                <Flag size={13} /> 举报
              </button>
            </div>
            {replying ? (
              <CommentComposer
                postId={postId}
                parentId={comment.id}
                compact
                onCancel={() => setReplying(false)}
                onCreated={onCreated}
              />
            ) : null}
          </>
        )}
      </div>
      {comment.children.length ? (
        <ul className="comment__children">
          {comment.children.map((child) => (
            <CommentItem
              key={child.id}
              comment={child}
              depth={depth + 1}
              postId={postId}
              onCreated={onCreated}
              onDeleted={onDeleted}
            />
          ))}
        </ul>
      ) : null}

      {canInteract ? (
        <>
          <ReportDialog
            open={reportOpen}
            targetType="comment"
            targetId={comment.id}
            targetLabel={comment.body?.slice(0, 58) || '一条评论'}
            onClose={() => setReportOpen(false)}
          />
          <ConfirmDialog
            open={deleteOpen}
            title="删除这条评论？"
            message="删除后其他同学将看不到它，如果它下面还有回复，那些回复会保留。日志仍会记录这次操作。"
            confirmLabel="删除评论"
            danger
            busy={deleting}
            onCancel={() => setDeleteOpen(false)}
            onConfirm={() => void remove()}
          />
        </>
      ) : null}
    </li>
  );
}

export function PostPage() {
  const { id } = useParams();
  const postId = Number.parseInt(id || '', 10);
  const { user } = useAuth();
  const { notify } = useToast();
  const navigate = useNavigate();
  const [post, setPost] = useState<Post | null>(null);
  const [comments, setComments] = useState<Comment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reportOpen, setReportOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    Promise.all([
      api.get<{ post: Post }>(`/api/posts/${postId}`),
      api.get<{ items: Comment[] }>(`/api/posts/${postId}/comments`),
    ])
      .then(([postData, commentData]) => {
        if (!active) return;
        setPost(postData.post);
        setComments(commentData.items);
        document.title = `${postData.post.title} · 十一校园墙`;
      })
      .catch((loadError) => {
        if (active) setError(errorMessage(loadError));
      })
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [postId]);

  const tree = useMemo(() => buildTree(comments), [comments]);

  async function vote(value: -1 | 1) {
    if (!post) return;
    const current = post.viewer?.voted ?? 0;
    try {
      const data = await api.post<{ stats: Post['stats']; viewer: Post['viewer'] }>(
        `/api/posts/${post.id}/vote`,
        { value: current === value ? 0 : value },
      );
      setPost({ ...post, stats: { ...post.stats, ...data.stats }, viewer: { ...post.viewer!, ...data.viewer! } });
    } catch (voteError) {
      notify(errorMessage(voteError), 'error');
    }
  }

  async function bookmark() {
    if (!post) return;
    try {
      const data = await api.post<{ viewer: Post['viewer']; stats: Post['stats'] }>(
        `/api/posts/${post.id}/bookmark`,
      );
      setPost({ ...post, stats: { ...post.stats, bookmarks: data.stats.bookmarks }, viewer: { ...post.viewer!, ...data.viewer! } });
      notify(data.viewer?.bookmarked ? '已收藏。' : '已取消收藏。', 'success');
    } catch (bookmarkError) {
      notify(errorMessage(bookmarkError), 'error');
    }
  }

  async function share() {
    if (!post) return;
    const url = `${window.location.origin}/post/${post.id}`;
    try {
      if (navigator.share) await navigator.share({ title: post.title, text: post.excerpt, url });
      else {
        await navigator.clipboard.writeText(url);
        notify('链接已复制。', 'success');
      }
    } catch (shareError) {
      if (shareError instanceof DOMException && shareError.name === 'AbortError') return;
      notify('分享失败。', 'error');
    }
  }

  async function removePost() {
    if (!post) return;
    setDeleting(true);
    try {
      await api.delete(`/api/posts/${post.id}`);
      notify('帖子已删除。', 'success');
      navigate('/', { replace: true });
    } catch (deleteError) {
      notify(errorMessage(deleteError), 'error');
    } finally {
      setDeleting(false);
    }
  }

  if (loading) {
    return (
      <div className="page-loading">
        <Spinner label="正在打开这面墙上的内容" />
      </div>
    );
  }

  if (error || !post) {
    return (
      <div className="narrow-page">
        <div className="notice notice--warning">
          <EyeOff size={24} />
          <div>
            <h1>看不到这篇内容</h1>
            <p>{error || '帖子可能被删除，或者被设为仅自己可见。'}</p>
            <Link to="/" className="btn btn--primary">
              回到首页
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const voted = post.viewer?.voted ?? 0;
  const bookmarked = post.viewer?.bookmarked ?? false;
  const isAuthor = Boolean(user && post.author && user.id === post.author.id);
  const readMinutes = Math.max(1, Math.ceil((post.body?.length || post.excerpt.length) / 420));

  return (
    <div className="post-page page-container">
      <div className="post-layout">
        <article className="post-detail">
          <button type="button" className="back-link" onClick={() => navigate(-1)}>
            <ArrowLeft size={16} /> 返回
          </button>

          <header className="post-detail__head">
            <div className="post-detail__source">
              <Link to={post.author ? `/u/${post.author.id}` : '#'} className="post-detail__author">
                <Avatar
                  nickname={post.author?.nickname || '已注销'}
                  seed={post.author?.avatarSeed}
                  avatarId={post.author?.avatarId}
                  size={44}
                />
                <span>
                  <strong>
                    {post.author?.nickname || '已注销用户'}
                    {post.author?.role === 'admin' ? <em className="role-badge">管理员</em> : null}
                  </strong>
                  <small>
                    {formatDateTime(post.createdAt, true)} · 约 {readMinutes} 分钟阅读
                  </small>
                </span>
              </Link>
              {post.visibility === 'private' ? (
                <PostVisibilityBadge key={post.id} postId={post.id} isAuthor={isAuthor} />
              ) : null}
            </div>
            <h1>{post.title}</h1>
            <div className="post-detail__tags">
              {post.tags.map((tag) => (
                <Link key={tag} to={`/?tag=${encodeURIComponent(tag)}`}>
                  <Tag name={tag} />
                </Link>
              ))}
            </div>
          </header>

          <div className="post-detail__body">
            <Markdown imageIds={post.imageIds}>{post.body || post.excerpt}</Markdown>
          </div>

          <div className="post-detail__actions">
            <button
              type="button"
              className={`pill-btn pill-btn--like ${voted === 1 ? 'is-active' : ''}`}
              onClick={() => void vote(1)}
              aria-pressed={voted === 1}
            >
              <ThumbsUp size={17} /> 喜欢 {post.stats.likes || ''}
            </button>
            <button
              type="button"
              className={`pill-btn ${voted === -1 ? 'is-active' : ''}`}
              onClick={() => void vote(-1)}
              aria-pressed={voted === -1}
            >
              <ThumbsDown size={17} /> 踩 {post.stats.downvotes || ''}
            </button>
            <button
              type="button"
              className={`pill-btn ${bookmarked ? 'is-active' : ''}`}
              onClick={() => void bookmark()}
              aria-pressed={bookmarked}
            >
              <Bookmark size={17} fill={bookmarked ? 'currentColor' : 'none'} /> 收藏
            </button>
            <button type="button" className="pill-btn" onClick={() => void share()}>
              <Share2 size={17} /> 分享
            </button>
            <button type="button" className="pill-btn pill-btn--quiet" onClick={() => setReportOpen(true)}>
              <Flag size={16} /> 举报
            </button>
            {isAuthor ? (
              <button
                type="button"
                className="pill-btn pill-btn--danger"
                onClick={() => setDeleteOpen(true)}
              >
                <Trash2 size={16} /> 删除
              </button>
            ) : null}
          </div>

          <section className="comments-section" id="comments" aria-labelledby="comments-title">
            <div className="comments-section__head">
              <h2 id="comments-title">
                评论 <span>{post.stats.comments}</span>
              </h2>
              <p>按时间排序。可以回复任意一层，请保持友善。</p>
            </div>

            <CommentComposer
              postId={post.id}
              parentId={null}
              onCreated={(comment) => {
                setComments((current) => [...current, comment]);
                setPost((current) =>
                  current ? { ...current, stats: { ...current.stats, comments: current.stats.comments + 1 } } : current,
                );
              }}
            />

            {tree.length ? (
              <ul className="comment-list">
                {tree.map((comment) => (
                  <CommentItem
                    key={comment.id}
                    comment={comment}
                    depth={0}
                    postId={post.id}
                    onCreated={(created) => {
                      setComments((current) => [...current, created]);
                      setPost((current) =>
                        current
                          ? { ...current, stats: { ...current.stats, comments: current.stats.comments + 1 } }
                          : current,
                      );
                    }}
                    onDeleted={(commentId) => {
                      setComments((current) =>
                        current.map((item) =>
                          item.id === commentId ? { ...item, isDeleted: true, body: null, author: null } : item,
                        ),
                      );
                      setPost((current) =>
                        current
                          ? { ...current, stats: { ...current.stats, comments: Math.max(0, current.stats.comments - 1) } }
                          : current,
                      );
                    }}
                  />
                ))}
              </ul>
            ) : (
              <EmptyState
                icon={<MessageCircle size={22} />}
                title="还没有评论"
                description="如果你愿意，可以从第一句开始。"
              />
            )}
          </section>
        </article>

        <aside className="post-aside" aria-label="帖子信息">
          <div className="side-card">
            <h2>关于这篇帖子</h2>
            <dl className="post-facts">
              <div>
                <dt>发布</dt>
                <dd>{formatDateTime(post.createdAt, true)}</dd>
              </div>
              <div>
                <dt>喜欢</dt>
                <dd>{post.stats.likes}</dd>
              </div>
              <div>
                <dt>收藏</dt>
                <dd>{post.stats.bookmarks}</dd>
              </div>
              <div>
                <dt>评论</dt>
                <dd>{post.stats.comments}</dd>
              </div>
            </dl>
          </div>
          <div className="side-card side-card--rules">
            <h2>回复之前</h2>
            <p>你回复的是一个具体的同学，不是屏幕。不同意时，请把话说清楚，也留一点余地。</p>
            <Link to="/disclaimer">社区约定</Link>
          </div>
        </aside>
      </div>

      <ReportDialog
        open={reportOpen}
        targetType="post"
        targetId={post.id}
        targetLabel={post.title}
        onClose={() => setReportOpen(false)}
      />
      <ConfirmDialog
        open={deleteOpen}
        title="删除这篇帖子？"
        message="帖子会从校园墙上消失，评论也会一起不可见。这个操作会留下管理日志，且不能自行恢复。"
        confirmLabel="删除帖子"
        danger
        busy={deleting}
        onCancel={() => setDeleteOpen(false)}
        onConfirm={() => void removePost()}
      />
    </div>
  );
}
