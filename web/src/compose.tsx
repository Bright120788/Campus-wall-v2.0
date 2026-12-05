import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  EyeOff,
  Globe2,
  ImagePlus,
  Info,
  LoaderCircle,
  PenLine,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import { api, errorMessage, fieldErrors } from './api';
import { useAuth } from './auth';
import type { Post, TagCount } from './types';
import { Markdown, useToast } from './ui';
import './compose-quick.css';

const MAX_TAGS = 5;
const MAX_TAG_LENGTH = 16;
const MAX_POST_IMAGES = 8;
const MAX_BODY_LENGTH = 30_000;
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

type Photo = { id: string; url: string };

function cleanTag(value: string | null) {
  return (value ?? '').trim().replace(/^#/, '').trim().slice(0, MAX_TAG_LENGTH);
}

function hasTag(tags: readonly string[], tag: string) {
  return tags.some((item) => item.toLowerCase() === tag.toLowerCase());
}

export function ComposePage() {
  return <PostComposer />;
}

export function PostComposer({ inline = false, onPublished }: { inline?: boolean; onPublished?: (post: Post) => void } = {}) {
  const { user } = useAuth();
  const { notify } = useToast();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [photos, setPhotos] = useState<Photo[]>([]);
  const imageIds = photos.map((photo) => photo.id);
  const [advanced, setAdvanced] = useState(false);
  const prefilledTag = cleanTag(params.get('tag'));
  const [tags, setTags] = useState<string[]>(() => prefilledTag ? [prefilledTag] : []);
  const postBody = [
    inline || advanced ? body.trim() : '',
    ...photos.map(({ url }, index) => `![甯栧瓙鍥剧墖 ${index + 1}](${url})`),
  ].filter(Boolean).join('\n\n');
  const [tagInput, setTagInput] = useState('');
  const [visibility, setVisibility] = useState<'public' | 'private'>('public');
  const [suggestions, setSuggestions] = useState<TagCount[]>([]);
  const [mode, setMode] = useState<'write' | 'preview'>('write');
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!prefilledTag) return;
    setTags((current) => current.length < MAX_TAGS && !hasTag(current, prefilledTag)
      ? [...current, prefilledTag]
      : current);
  }, [prefilledTag]);

  useEffect(() => {
    if (!inline) document.title = '写点什么 · 十一校园墙';
    api
      .get<{ items: TagCount[] }>('/api/tags')
      .then((data) => setSuggestions(data.items.slice(0, 12)))
      .catch(() => setSuggestions([]));
  }, [inline]);

  function addTag(raw: string) {
    const clean = cleanTag(raw);
    setTagInput('');
    if (!clean || hasTag(tags, clean)) return;
    if (tags.length >= MAX_TAGS) {
      notify(`最多添加 ${MAX_TAGS} 个话题。`, 'error');
      return;
    }
    setTags((current) => current.length < MAX_TAGS && !hasTag(current, clean)
      ? [...current, clean]
      : current);
  }

  function insertAtCursor(text: string) {
    const element = bodyRef.current;
    if (!element) {
      setBody((current) => `${current}${current ? '\n\n' : ''}${text}`);
      return;
    }
    const start = element.selectionStart;
    const end = element.selectionEnd;
    setBody((current) => `${current.slice(0, start)}${text}${current.slice(end)}`);
    window.requestAnimationFrame(() => {
      element.focus();
      const position = start + text.length;
      element.setSelectionRange(position, position);
    });
  }

  async function uploadImages(files: FileList | null) {
    const incoming = Array.from(files ?? []);
    if (fileRef.current) fileRef.current.value = '';
    if (!incoming.length || uploading || busy) return;
    const remaining = MAX_POST_IMAGES - photos.length;
    if (incoming.length > remaining) {
      setError(`每个帖子最多添加 ${MAX_POST_IMAGES} 张图片，本次还可添加 ${remaining} 张。`);
      return;
    }
    if (incoming.some((file) => !IMAGE_TYPES.includes(file.type))) {
      setError('仅支持 JPEG、PNG 和 WebP 图片。');
      return;
    }
    setUploading(true);
    setError('');
    const failures: string[] = [];
    try {
      for (const [index, file] of incoming.entries()) {
        const form = new FormData();
        form.append('file', file);
        try {
          const uploaded = await api.upload<Photo>('/api/uploads?purpose=post', form);
          setPhotos((current) => [...current, uploaded]);
        } catch (cause) {
          failures.push(`第 ${index + 1} 张：${errorMessage(cause)}`);
        }
      }
      if (failures.length) setError(failures.join(' '));
    } finally {
      setUploading(false);
    }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy || uploading) return;
    setError('');
    setFields({});
    if (title.trim().length < 2) {
      setFields({ title: inline || advanced ? '标题至少需要 2 字。' : '至少写 2 个字。' });
      return;
    }
    if ((inline || advanced) && !postBody) {
      setError('请填写正文，或添加图片。');
      return;
    }
    if (postBody.length > MAX_BODY_LENGTH) {
      setError('正文和图片链接合计不能超过 30000 字。');
      return;
    }
    const pendingTag = cleanTag(tagInput);
    const submittedTags = pendingTag && tags.length < MAX_TAGS && !hasTag(tags, pendingTag)
      ? [...tags, pendingTag]
      : tags;
    setBusy(true);
    try {
      const payload = await api.post<{ post: Post }>('/api/posts', {
        title: title.trim(),
        // The API requires a nonempty body. A zero-width space entity renders
        // no visible text and is removed by the feed's excerpt builder.
        body: postBody || '&ZeroWidthSpace;',
        imageIds,
        tags: submittedTags,
        visibility,
      });
      notify('帖子已发布。', 'success');
      if (onPublished) {
        setTitle('');
        setBody('');
        setPhotos([]);
        setTags(prefilledTag ? [prefilledTag] : []);
        setTagInput('');
        onPublished(payload.post);
      } else {
        navigate(`/post/${payload.post.id}`, { replace: true });
      }
    } catch (submitError) {
      setFields(fieldErrors(submitError));
      setError(errorMessage(submitError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={inline ? "compose-inline" : "compose-page page-container"}>
      {!inline && <header className="compose-head">
        <div>
          <span className="eyebrow">WRITE IT DOWN</span>
          <h1>写点什么</h1>
          <p>{advanced ? '需要展开时，用 Markdown 排版，或用 LaTeX 写公式。' : '写一句话，也可以配上照片和话题。'}</p>
        </div>
        <span className="compose-head__identity">
          <PenLine size={15} /> 以 <strong>{user?.nickname}</strong> 的昵称发布</span>
      </header>}

      <form className={`compose-form ${inline ? 'compose-form--inline' : advanced ? 'compose-form--advanced' : 'compose-form--quick'}`} onSubmit={submit}>
        <div className="compose-main">
          <label className="field compose-title">
            <span className="field__label">
              {inline || advanced ? '标题' : '想说什么？'} <em>2–100 字</em>
            </span>
            <input
              type="text"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="一句话，让人知道你想说什么"
              maxLength={100}
              required
              minLength={2}
              aria-invalid={Boolean(fields.title)}
            />
            <span className="field__meta">
              <span>{title.length}/100</span>
              {fields.title ? <b className="field__error">{fields.title}</b> : null}
            </span>
          </label>

          {!inline && <><div className="compose-mode">
            <button
              type="button"
              className="btn btn--ghost"
              aria-expanded={advanced}
              aria-controls="compose-advanced"
              onClick={() => {
                setAdvanced((current) => !current);
                setError('');
                setFields({});
              }}
            >
              <Sparkles size={15} /> {advanced ? '返回快速发布' : '高级编辑 · Markdown / LaTeX'}
            </button>
            {!advanced && body.trim() ? <small>已保留高级正文草稿；快速发布不包含该正文。</small> : null}
          </div>

          <div id="compose-advanced" hidden={!advanced}>
            <div className="editor">
              <div className="editor__toolbar">
                <div className="editor__tabs" role="tablist" aria-label="编辑模式">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'write'}
                    className={mode === 'write' ? 'is-active' : ''}
                    onClick={() => setMode('write')}
                  >
                    编写
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'preview'}
                    className={mode === 'preview' ? 'is-active' : ''}
                    onClick={() => setMode('preview')}
                  >
                    预览
                  </button>
                </div>
                <div className="editor__tools">
                  <button
                    type="button"
                    className="toolbar-btn"
                    onClick={() => insertAtCursor('**加粗**')}
                    title="加粗"
                  >
                    <strong>B</strong>
                  </button>
                  <button
                    type="button"
                    className="toolbar-btn"
                    onClick={() => insertAtCursor('$E = mc^2$')}
                    title="插入行内公式"
                  >
                    <span className="math-mark">∑</span>
                  </button>
                  <button
                    type="button"
                    className="toolbar-btn"
                    onClick={() => insertAtCursor('\n$$\n\\int_a^b f(x)\\,dx\n$$\n')}
                    title="插入块级公式"
                  >
                    <span className="math-mark">∫</span>
                  </button>
                  <button
                    type="button"
                    className="toolbar-btn"
                    onClick={() => insertAtCursor('\n> 引用一句话\n')}
                    title="引用"
                  >
                    “</button>
                  <button
                    type="button"
                    className="toolbar-btn toolbar-btn--label"
                    onClick={() => fileRef.current?.click()}
                    disabled={busy || uploading || photos.length >= MAX_POST_IMAGES}
                    title="添加照片"
                  >
                    {uploading ? <LoaderCircle className="spin" size={16} /> : <ImagePlus size={16} />}
                    照片
                  </button>
                </div>
              </div>

              <div className={`editor__panes ${mode === 'preview' ? 'is-preview' : ''}`}>
                <div className="editor__write">
                  <textarea
                    ref={bodyRef}
                    value={body}
                    onChange={(event) => setBody(event.target.value)}
                    placeholder={`从这里开始。\n\n支持 Markdown：**加粗**、# 标题、- 列表、> 引用、\`代码\`。\n支持 LaTeX：$E=mc^2$ 或 $$\\int_0^1 x^2 dx$$。\n上传的照片会放在正文下方。`}
                    maxLength={MAX_BODY_LENGTH}
                    aria-label="帖子正文"
                    aria-invalid={Boolean(fields.body)}
                  />
                  <div className="editor__status">
                    <span>{postBody.length}/{MAX_BODY_LENGTH}</span>
                    <span>Markdown + LaTeX</span>
                    {fields.body ? <b className="field__error">{fields.body}</b> : null}
                  </div>
                </div>
                <div className="editor__preview" aria-label="正文预览">
                  <div className="editor__preview-label">
                    <Sparkles size={14} /> 实时预览
                  </div>
                  {advanced && postBody ? (
                    <Markdown imageIds={imageIds}>{postBody}</Markdown>
                  ) : (
                    <div className="editor__empty">
                      <PenLine size={22} />
                      <p>预览会出现在这里。</p>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          </>}
          {inline && <label className="field">
            <span className="field__label">内容</span>
            <textarea value={body} onChange={(event) => setBody(event.target.value)} rows={4}
              placeholder="写下你想分享的内容" maxLength={MAX_BODY_LENGTH} aria-invalid={Boolean(fields.body)} />
          </label>}
          <section className="compose-photos" aria-labelledby="compose-photos-title" aria-busy={uploading}>
            <div className="compose-photos__head">
              <div>
                <h2 id="compose-photos-title">图片 <small>{photos.length}/{MAX_POST_IMAGES}</small></h2>
                <p className="side-hint">选填 · JPEG、PNG 或 WebP</p>
              </div>
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => fileRef.current?.click()}
                disabled={busy || uploading || photos.length >= MAX_POST_IMAGES}
              >
                {uploading ? <LoaderCircle className="spin" size={17} /> : <ImagePlus size={17} />}
                {uploading ? '正在上传' : '添加图片'}
              </button>
            </div>
            <input
              ref={fileRef}
              type="file"
              accept={IMAGE_TYPES.join(',')}
              multiple
              hidden
              onChange={(event) => void uploadImages(event.currentTarget.files)}
            />
            {photos.length ? <ul className="compose-photos__list">
              {photos.map((photo, index) => (
                <li key={photo.id}>
                  <img src={photo.url} alt={`已添加图片 ${index + 1}`} />
                  <button
                    type="button"
                    onClick={() => setPhotos((current) => current.filter(({ id }) => id !== photo.id))}
                    disabled={busy || uploading}
                    aria-label={`移除图片 ${index + 1}`}
                  >
                    <X size={15} />
                  </button>
                </li>
              ))}
            </ul> : null}
          </section>
        </div>

        <aside className="compose-side">
          <section className="side-card">
            <h2>话题标签</h2>
            <p className="side-hint">选填 · 最多 {MAX_TAGS} 个。回车或逗号添加。</p>
            <div className="tag-editor">
              {tags.map((tag) => (
                <span className="tag-editor__chip" key={tag}>
                  #{tag}
                  <button
                    type="button"
                    onClick={() => setTags((current) => current.filter((item) => item !== tag))}
                    aria-label={`移除话题 ${tag}`}
                  >
                    <X size={12} />
                  </button>
                </span>
              ))}
              <input
                value={tagInput}
                onChange={(event) => setTagInput(event.target.value.replace(/,/g, ''))}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing) return;
                  if (event.key === 'Enter' || event.key === ',' || event.key === '，') {
                    event.preventDefault();
                    addTag(tagInput);
                  }
                  if (event.key === 'Backspace' && !tagInput && tags.length) {
                    setTags((current) => current.slice(0, -1));
                  }
                }}
                onBlur={() => addTag(tagInput)}
                placeholder={tags.length >= MAX_TAGS ? '已达上限' : '例如：食堂'}
                disabled={tags.length >= MAX_TAGS}
                maxLength={MAX_TAG_LENGTH + 1}
                aria-label="添加话题"
              />
            </div>
            {suggestions.length ? (
              <div className="tag-suggestions">
                {suggestions
                  .filter((item) => !tags.some((tag) => tag.toLowerCase() === item.name.toLowerCase()))
                  .slice(0, 6)
                  .map((item) => (
                    <button key={item.name} type="button" onClick={() => addTag(item.name)}>
                      #{item.name}
                    </button>
                  ))}
              </div>
            ) : null}
          </section>

          {!inline && <section className="side-card">
            <h2>谁可以看到</h2>
            <div className="visibility-options">
              <label className={`visibility-option ${visibility === 'public' ? 'is-selected' : ''}`}>
                <input
                  type="radio"
                  name="visibility"
                  value="public"
                  checked={visibility === 'public'}
                  onChange={() => setVisibility('public')}
                />
                <Globe2 size={18} />
                <span>
                  <strong>公开</strong>
                  <small>所有登录的同学可见</small>
                </span>
              </label>
              <label className={`visibility-option ${visibility === 'private' ? 'is-selected' : ''}`}>
                <input
                  type="radio"
                  name="visibility"
                  value="private"
                  checked={visibility === 'private'}
                  onChange={() => setVisibility('private')}
                />
                <EyeOff size={18} />
                <span>
                  <strong>仅自己可见</strong>
                  <small>先记下来，管理员仍可在后台看到</small>
                </span>
              </label>
            </div>
          </section>}

          {advanced ? <section className="side-card side-card--rules">
            <h2>
              <Info size={16} /> 发布前</h2>
            <ul className="check-list">
              <li>没有泄露自己或他人的真实信息。</li>
              <li>图片已经检查过，不含隐私内容。</li>
              <li>愿意为写下的内容负责。</li>
            </ul>
          </section> : null}

          {error ? <p className="form-error form-error--boxed" role="alert">{error}</p> : null}

          <button type="submit" className="btn btn--primary btn--wide" disabled={busy || uploading}>
            {busy ? <LoaderCircle className="spin" size={17} /> : <Send size={17} />}
            {busy ? '正在发布' : '发布帖子'}
          </button>
          {!inline && <p className="compose-note">
            发布即表示你同意遵守校园墙的 <Link to="/disclaimer">免责声明与社区约定</Link>。</p>}
        </aside>
      </form>
    </div>
  );
}
