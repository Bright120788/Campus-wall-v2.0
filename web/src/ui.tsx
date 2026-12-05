import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import remarkBreaks from 'remark-breaks';
import rehypeKatex from 'rehype-katex';
import rehypeHighlight from 'rehype-highlight';
import {
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  ImagePlus,
  Info,
  LoaderCircle,
  Upload,
  X,
} from 'lucide-react';
import { api, errorMessage, fieldErrors } from './api';

/* ------------------------------------------------------------------ */
/* Toast                                                               */
/* ------------------------------------------------------------------ */

type ToastKind = 'success' | 'error' | 'info';
interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
}

interface ToastContextValue {
  notify: (message: string, kind?: ToastKind) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const idRef = useRef(0);

  const notify = useCallback((message: string, kind: ToastKind = 'info') => {
    const id = ++idRef.current;
    setItems((current) => [...current.slice(-3), { id, kind, message }]);
    window.setTimeout(() => {
      setItems((current) => current.filter((item) => item.id !== id));
    }, 4200);
  }, []);

  const value = useMemo(() => ({ notify }), [notify]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toast-viewport" aria-live="polite" aria-atomic="false">
        {items.map((item) => (
          <div key={item.id} className={`toast toast--${item.kind}`} role="status">
            <span className="toast__icon" aria-hidden="true">
              {item.kind === 'success' ? <Check size={16} /> : item.kind === 'error' ? <AlertTriangle size={16} /> : <Info size={16} />}
            </span>
            <span>{item.message}</span>
            <button
              type="button"
              className="toast__close"
              onClick={() => setItems((current) => current.filter((entry) => entry.id !== item.id))}
              aria-label="关闭提示"
            >
              <X size={14} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const context = useContext(ToastContext);
  if (!context) throw new Error('useToast must be used inside ToastProvider');
  return context;
}

/* ------------------------------------------------------------------ */
/* Modal                                                               */
/* ------------------------------------------------------------------ */

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg';
}

export function Modal({ open, onClose, title, description, children, footer, size = 'md' }: ModalProps) {
  const titleId = useId();
  const descriptionId = useId();
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      if (event.key !== 'Tab' || !panelRef.current) return;
      const focusable = panelRef.current.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    const timer = window.setTimeout(() => {
      const panel = panelRef.current;
      const target =
        panel?.querySelector<HTMLElement>('[data-autofocus]') ??
        panel?.querySelector<HTMLElement>(
          '.modal__body textarea:not([disabled]), .modal__body input:not([disabled]):not([type="hidden"]), .modal__body select:not([disabled])',
        ) ??
        panel?.querySelector<HTMLElement>('.modal__foot button:not([disabled]), .modal__body button:not([disabled])') ??
        panel?.querySelector<HTMLElement>('button:not([disabled])');
      target?.focus();
    }, 30);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', onKeyDown);
      window.clearTimeout(timer);
    };
  }, [open, onClose]);

  if (!open) return null;

  return createPortal(
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div
        ref={panelRef}
        className={`modal modal--${size}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
      >
        <header className="modal__head">
          <div>
            <h2 id={titleId}>{title}</h2>
            {description ? (
              <p id={descriptionId} className="modal__description">
                {description}
              </p>
            ) : null}
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭">
            <X size={18} />
          </button>
        </header>
        <div className="modal__body">{children}</div>
        {footer ? <footer className="modal__foot">{footer}</footer> : null}
      </div>
    </div>,
    document.body,
  );
}

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: ReactNode;
  confirmLabel?: string;
  danger?: boolean;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = '确认',
  danger = false,
  busy = false,
  onCancel,
  onConfirm,
}: ConfirmDialogProps) {
  return (
    <Modal
      open={open}
      onClose={onCancel}
      title={title}
      size="sm"
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onCancel} disabled={busy}>
            取消
          </button>
          <button
            type="button"
            className={`btn ${danger ? 'btn--danger' : 'btn--primary'}`}
            onClick={onConfirm}
            disabled={busy}
          >
            {busy ? <LoaderCircle className="spin" size={16} /> : null}
            {confirmLabel}
          </button>
        </>
      }
    >
      <div className="confirm-copy">{message}</div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Small visual primitives                                             */
/* ------------------------------------------------------------------ */

export function Avatar({
  nickname,
  seed,
  avatarId,
  size = 40,
  className = '',
}: {
  nickname: string;
  seed?: string;
  avatarId?: string | null;
  size?: number;
  className?: string;
}) {
  const source = seed || nickname || '十一';
  let hash = 0;
  for (let i = 0; i < source.length; i += 1) hash = (hash * 31 + source.charCodeAt(i)) % 360;
  const hue = (hash + 195) % 360;
  const style = {
    '--avatar-size': `${size}px`,
    '--avatar-hue': hue,
    width: size,
    height: size,
  } as CSSProperties;
  return (
    <span
      className={`avatar ${className}`}
      style={style}
      role="img"
      aria-label={`${nickname || '已注销用户'}的头像`}
    >
      <span aria-hidden="true">{nickname ? Array.from(nickname)[0] : '·'}</span>
      {avatarId && /^[A-Za-z0-9_-]{24}$/u.test(avatarId) ? (
        <img key={avatarId} src={`/api/files/${avatarId}`} alt="" loading="lazy"
          onError={(event) => { event.currentTarget.hidden = true; }} />
      ) : null}
    </span>
  );
}

export function Spinner({ label = '加载中' }: { label?: string }) {
  return (
    <div className="loading-block" role="status">
      <LoaderCircle className="spin" size={22} />
      <span>{label}</span>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
  icon,
  compact = false,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  icon?: ReactNode;
  compact?: boolean;
}) {
  return (
    <div className={`empty-state${compact ? ' empty-state--compact' : ''}`}>
      <div className="empty-state__mark" aria-hidden="true">
        {icon || '十一'}
      </div>
      <h3>{title}</h3>
      {description ? <p>{description}</p> : null}
      {action ? <div className="empty-state__action">{action}</div> : null}
    </div>
  );
}

export function Pagination({
  page,
  totalPages,
  onChange,
}: {
  page: number;
  totalPages: number;
  onChange: (page: number) => void;
}) {
  if (totalPages <= 1) return null;
  const pages: number[] = [];
  const start = Math.max(1, page - 2);
  const end = Math.min(totalPages, start + 4);
  for (let i = start; i <= end; i += 1) pages.push(i);
  return (
    <nav className="pagination" aria-label="分页">
      <button
        type="button"
        className="pagination__arrow"
        onClick={() => onChange(page - 1)}
        disabled={page <= 1}
        aria-label="上一页"
      >
        <ChevronLeft size={17} />
      </button>
      {start > 1 ? (
        <>
          <button type="button" className="pagination__page" onClick={() => onChange(1)}>
            1
          </button>
          {start > 2 ? <span className="pagination__gap">…</span> : null}
        </>
      ) : null}
      {pages.map((value) => (
        <button
          type="button"
          key={value}
          className={`pagination__page ${value === page ? 'is-active' : ''}`}
          aria-current={value === page ? 'page' : undefined}
          onClick={() => onChange(value)}
        >
          {value}
        </button>
      ))}
      {end < totalPages ? (
        <>
          {end < totalPages - 1 ? <span className="pagination__gap">…</span> : null}
          <button type="button" className="pagination__page" onClick={() => onChange(totalPages)}>
            {totalPages}
          </button>
        </>
      ) : null}
      <button
        type="button"
        className="pagination__arrow"
        onClick={() => onChange(page + 1)}
        disabled={page >= totalPages}
        aria-label="下一页"
      >
        <ChevronRight size={17} />
      </button>
    </nav>
  );
}

export function Tag({ name, onClick }: { name: string; onClick?: () => void }) {
  if (!onClick) return <span className="tag">#{name}</span>;
  return (
    <button type="button" className="tag tag--button" onClick={onClick}>
      #{name}
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Dates                                                               */
/* ------------------------------------------------------------------ */

export function formatDateTime(value: string | null | undefined, withSeconds = false): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    ...(withSeconds ? { second: '2-digit' as const } : {}),
    hour12: false,
  })
    .format(date)
    .replace(/\//g, '.');
}

export function relativeTime(value: string): string {
  const date = new Date(value);
  const diff = Date.now() - date.getTime();
  if (Number.isNaN(date.getTime())) return '';
  if (diff < 45_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.max(1, Math.floor(diff / 60_000))} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  if (diff < 172_800_000) return '昨天';
  if (diff < 604_800_000) return `${Math.floor(diff / 86_400_000)} 天前`;
  return formatDateTime(value).slice(0, 10);
}

/* ------------------------------------------------------------------ */
/* Markdown                                                            */
/* ------------------------------------------------------------------ */

const markdownComponents: Components = {
  a: ({ node: _node, ...props }) => <a {...props} target="_blank" rel="noreferrer noopener" />,
  table: ({ node: _node, ...props }) => (
    <div className="md-table-wrap">
      <table {...props} />
    </div>
  ),
};

export function Markdown({ children, compact = false, imageIds }: {
  children: string;
  compact?: boolean;
  imageIds?: readonly string[];
}) {
  const normalized = useMemo(() => normalizeMathDelimiters(children), [children]);
  const components = useMemo<Components>(() => {
    const allowed = new Set((imageIds ?? []).filter((id) => /^[A-Za-z0-9_-]{24}$/.test(id))
      .map((id) => `/api/files/${id}`));
    return {
      ...markdownComponents,
      img: ({ src, alt, title }) => {
        if (!src || !allowed.has(src)) return <span>{alt || '图片'}</span>;
        return (
          <a href={src} target="_blank" rel="noreferrer noopener" className="md-image-link">
            <img src={src} alt={alt || '帖子图片'} title={title} loading="lazy" />
          </a>
        );
      },
    };
  }, [imageIds]);
  return (
    <div className={`markdown ${compact ? 'markdown--compact' : ''}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath, remarkBreaks]}
        rehypePlugins={[rehypeKatex, [rehypeHighlight, { detect: false, ignoreMissing: true }]]}
        components={components}
      >
        {normalized}
      </ReactMarkdown>
    </div>
  );
}

/**
 * remark-math only understands dollar delimiters, while many authors (and
 * imported Markdown) use the LaTeX \(...\) and \[...\] forms. Normalise those
 * without touching fenced blocks or inline code.
 */
function normalizeMathDelimiters(markdown: string) {
  const segments = String(markdown || '').split(/(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`)/g);
  return segments
    .map((segment, index) => {
      if (index % 2 === 1) return segment;
      return segment
        .replace(/\\\[([\s\S]*?)\\\]/g, (_, body: string) => `\n$$\n${body.trim()}\n$$\n`)
        .replace(/\\\(([\s\S]*?)\\\)/g, (_, body: string) => `$${body.trim()}$`);
    })
    .join('');
}

/* ------------------------------------------------------------------ */
/* Report                                                              */
/* ------------------------------------------------------------------ */

export const REPORT_REASONS = [
  { value: 'harassment', label: '人身攻击 / 骚扰', hint: '辱骂、嘲讽、威胁或针对个人的攻击' },
  { value: 'privacy', label: '泄露隐私', hint: '真实姓名、联系方式、照片等个人信息' },
  { value: 'misinformation', label: '不实信息', hint: '明显编造、误导他人的内容' },
  { value: 'advertising', label: '广告 / 软广', hint: '商业推广、引流或与校园无关的推销' },
  { value: 'inappropriate', label: '不适宜内容', hint: '色情、暴力、血腥或其他不适宜校园的内容' },
  { value: 'spam', label: '垃圾内容', hint: '刷屏、无意义重复或恶意灌水' },
  { value: 'other', label: '其他', hint: '以上都不太合适，请在说明中具体描述' },
] as const;

interface ReportDialogProps {
  open: boolean;
  targetType: 'post' | 'comment';
  targetId: number;
  targetLabel: string;
  onClose: () => void;
}

export function ReportDialog({ open, targetType, targetId, targetLabel, onClose }: ReportDialogProps) {
  const { notify } = useToast();
  const [reasonType, setReasonType] = useState<string>('harassment');
  const [detail, setDetail] = useState('');
  const [images, setImages] = useState<{ id: string; url: string }[]>([]);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setReasonType('harassment');
    setDetail('');
    setImages([]);
    setError('');
    setErrors({});
  }, [open, targetType, targetId]);

  async function uploadFiles(files: FileList | null) {
    if (!files?.length) return;
    setUploading(true);
    setError('');
    try {
      const next: { id: string; url: string }[] = [];
      for (const file of Array.from(files).slice(0, 3 - images.length)) {
        const form = new FormData();
        form.append('file', file);
        const uploaded = await api.upload<{ id: string; url: string }>(
          '/api/uploads?purpose=report',
          form,
        );
        next.push({ id: String(uploaded.id), url: uploaded.url });
      }
      setImages((current) => [...current, ...next].slice(0, 3));
    } catch (uploadError) {
      setError(errorMessage(uploadError));
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setError('');
    setErrors({});
    try {
      await api.post(
        targetType === 'post'
          ? `/api/posts/${targetId}/report`
          : `/api/comments/${targetId}/report`,
        { reasonType, detail, imageIds: images.map((image) => image.id) },
      );
      notify('举报已提交，管理员会尽快核实。谢谢你让校园墙更好。', 'success');
      onClose();
    } catch (submitError) {
      setErrors(fieldErrors(submitError));
      setError(errorMessage(submitError));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="举报内容"
      description={`你正在举报：${targetLabel}`}
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose} disabled={submitting}>
            取消
          </button>
          <button type="submit" form="report-form" className="btn btn--danger" disabled={submitting || uploading}>
            {submitting ? <LoaderCircle className="spin" size={16} /> : null}
            提交举报
          </button>
        </>
      }
    >
      <form id="report-form" className="form-stack" onSubmit={submit}>
        <fieldset className="fieldset">
          <legend>举报类型</legend>
          <div className="reason-grid">
            {REPORT_REASONS.map((reason) => (
              <label
                key={reason.value}
                className={`reason-option ${reasonType === reason.value ? 'is-selected' : ''}`}
              >
                <input
                  type="radio"
                  name="reason"
                  value={reason.value}
                  checked={reasonType === reason.value}
                  onChange={() => setReasonType(reason.value)}
                />
                <span className="reason-option__title">{reason.label}</span>
                <span className="reason-option__hint">{reason.hint}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <label className="field">
          <span className="field__label">
            情况说明 <em>必填</em>
          </span>
          <textarea
            value={detail}
            onChange={(event) => setDetail(event.target.value)}
            rows={4}
            minLength={5}
            maxLength={1000}
            required
            placeholder="请具体描述问题，方便管理员判断。"
          />
          <span className="field__meta">
            {detail.length}/1000
            {errors.detail ? <b className="field__error">{errors.detail}</b> : null}
          </span>
        </label>

        <div className="field">
          <span className="field__label">
            图片证据 <small>选填，最多 3 张</small>
          </span>
          <div className="upload-row">
            {images.map((image) => (
              <div className="upload-thumb" key={image.id}>
                <img src={image.url} alt="举报证据" />
                <button
                  type="button"
                  className="upload-thumb__remove"
                  onClick={() => setImages((current) => current.filter((item) => item.id !== image.id))}
                  aria-label="移除图片"
                >
                  <X size={13} />
                </button>
              </div>
            ))}
            {images.length < 3 ? (
              <button
                type="button"
                className="upload-add"
                onClick={() => fileRef.current?.click()}
                disabled={uploading}
              >
                {uploading ? <LoaderCircle className="spin" size={18} /> : <ImagePlus size={18} />}
                <span>{uploading ? '上传中' : '添加图片'}</span>
              </button>
            ) : null}
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            multiple
            hidden
            onChange={(event) => void uploadFiles(event.target.files)}
          />
        </div>

        {error ? <p className="form-error">{error}</p> : null}
        <p className="form-note">
          恶意举报会影响你的账号信用。管理员会结合双方内容和证据作出判断。
        </p>
      </form>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Image upload button                                                 */
/* ------------------------------------------------------------------ */

export function ImageUploadButton({
  purpose,
  onUploaded,
  children,
}: {
  purpose: 'post' | 'report';
  onUploaded: (image: { id: string; url: string }) => void;
  children?: ReactNode;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const { notify } = useToast();

  return (
    <>
      <button
        type="button"
        className="toolbar-btn"
        onClick={() => inputRef.current?.click()}
        disabled={busy}
        title="插入图片"
      >
        {busy ? <LoaderCircle className="spin" size={16} /> : <Upload size={16} />}
        {children}
      </button>
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        hidden
        onChange={async (event) => {
          const file = event.target.files?.[0];
          if (!file) return;
          setBusy(true);
          try {
            const form = new FormData();
            form.append('file', file);
            const uploaded = await api.upload<{ id: string; url: string }>(
              `/api/uploads?purpose=${purpose}`,
              form,
            );
            onUploaded({ id: String(uploaded.id), url: uploaded.url });
          } catch (error) {
            notify(errorMessage(error), 'error');
          } finally {
            setBusy(false);
            if (inputRef.current) inputRef.current.value = '';
          }
        }}
      />
    </>
  );
}

export function SpinnerInline() {
  return <LoaderCircle className="spin" size={16} aria-hidden="true" />;
}
