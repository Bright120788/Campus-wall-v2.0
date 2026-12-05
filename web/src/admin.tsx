import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Clock3,
  Download,
  Eye,
  EyeOff,
  FileText,
  Flag,
  Gauge,
  GraduationCap,
  Image as ImageIcon,
  KeyRound,
  LayoutDashboard,
  LoaderCircle,
  LockKeyhole,
  Mail,
  Plus,
  RefreshCw,
  ScrollText,
  Search,
  Settings,
  ShieldCheck,
  ShieldOff,
  Trash2,
  Upload,
  UserCog,
  UserRound,
  Users,
  Volume2,
  VolumeX,
  X,
  XCircle,
} from 'lucide-react';
import { api, errorMessage } from './api';
import { useAuth } from './auth';
import { useMeta } from './meta';
import { MarketAdminPanel } from './market';
import './admin-moderation.css';
import type {
  AdminContent,
  AdminCounts,
  AdminReport,
  AdminUser,
  Appeal,
  AuditLog,
  Paged,
  StudentRow,
} from './types';
import {
  Avatar,
  ConfirmDialog,
  EmptyState,
  Modal,
  Pagination,
  Spinner,
  formatDateTime,
  useToast,
} from './ui';

type Tab =
  | 'overview'
  | 'content'
  | 'reports'
  | 'students'
  | 'users'
  | 'appeals'
  | 'logs'
  | 'settings';

const TABS: { id: Tab; label: string; icon: typeof LayoutDashboard; hint: string }[] = [
  { id: 'overview', label: '概览', icon: LayoutDashboard, hint: '今天的校园墙' },
  { id: 'content', label: '内容管理', icon: FileText, hint: '帖子与评论' },
  { id: 'reports', label: '举报处理', icon: Flag, hint: '待核实的问题' },
  { id: 'students', label: '学生名单', icon: GraduationCap, hint: '学号与姓名' },
  { id: 'users', label: '用户管理', icon: Users, hint: '角色与状态' },
  { id: 'appeals', label: '学号申诉', icon: ClipboardList, hint: '被抢注的账号' },
  { id: 'logs', label: '操作日志', icon: ScrollText, hint: '谁在何时做了什么' },
  { id: 'settings', label: '后台设置', icon: Settings, hint: '密码与系统' },
];

interface OverviewData {
  counts: AdminCounts & { pendingPostAppeals: number };
  recentReports: {
    id: number;
    target_type: string;
    target_id: number;
    reason_type: string;
    status: string;
    created_at: string;
    target_title: string;
    target_excerpt: string;
    reporter: string | null;
  }[];
  recentLogs: {
    id: number;
    actor_nickname: string;
    actor_real_name: string;
    actor_student_id: string;
    action: string;
    target_type: string | null;
    target_id: string | null;
    created_at: string;
  }[];
}

const REASON_LABELS: Record<string, string> = {
  harassment: '人身攻击',
  privacy: '隐私泄露',
  misinformation: '不实信息',
  advertising: '广告营销',
  inappropriate: '不适宜内容',
  spam: '垃圾内容',
  other: '其他',
};

const ACTION_LABELS: Record<string, string> = {
  'user.register': '注册账号',
  'user.login': '登录',
  'user.logout': '登出',
  'post.create': '发布帖子',
  'post.delete': '删除自己的帖子',
  'post.vote': '喜欢 / 踩',
  'post.vote_like': '喜欢帖子',
  'post.vote_dislike': '踩帖子',
  'post.vote_clear': '取消喜欢 / 踩',
  'post.bookmark': '收藏帖子',
  'post.unbookmark': '取消收藏',
  'comment.create': '发表评论',
  'comment.delete': '删除自己的评论',
  'report.create': '提交举报',
  'report.resolve': '处理举报',
  'report.dismiss': '驳回举报',
  'appeal.submit': '提交申诉',
  'appeal.approve': '通过申诉',
  'appeal.reject': '驳回申诉',
  'admin.post.delete': '管理员删除帖子',
  'admin.post.self_only': '帖子设为仅自己可见',
  'admin.post.public': '帖子设为公开可见',
  'admin.comment.public': '评论设为公开可见',
  'post.appeal.submit': '提交帖子公开申诉',
  'post.appeal.approve': '通过帖子公开申诉',
  'post.appeal.reject': '驳回帖子公开申诉',
  'admin.post.note': '给帖子添加备注',
  'admin.comment.delete': '管理员删除评论',
  'admin.comment.self_only': '评论设为仅自己可见',
  'admin.comment.note': '给评论添加备注',
  'admin.user.mute': '禁言用户',
  'admin.user.unmute': '解除禁言',
  'admin.user.ban': '封禁用户',
  'admin.user.unban': '解封用户',
  'admin.user.promote': '设为管理员',
  'admin.user.demote': '取消管理员',
  'admin.student.create': '添加学生',
  'admin.student.import': '导入名单',
  'admin.student.delete': '删除学生',
  'admin.password.change': '修改后台密码',
};

function actionLabel(action: string) {
  return ACTION_LABELS[action] || action;
}

export function AdminPage() {
  const { user, isAdmin } = useAuth();
  const [params, setParams] = useSearchParams();
  const rawTab = params.get('tab') as Tab | null;
  const tab: Tab = rawTab && TABS.some((item) => item.id === rawTab) ? rawTab : 'overview';
  const [overview, setOverview] = useState<OverviewData | null>(null);
  const [overviewError, setOverviewError] = useState('');

  async function loadOverview() {
    try {
      const data = await api.get<OverviewData>('/api/admin/overview');
      setOverview(data);
      setOverviewError('');
    } catch (caught) {
      setOverviewError(errorMessage(caught));
    }
  }

  useEffect(() => {
    void loadOverview();
  }, []);

  if (!isAdmin) {
    return (
      <div className="page-container narrow-page">
        <div className="state-card">
          <ShieldOff size={32} />
          <h1>没有后台权限</h1>
          <p>只有管理员可以进入这里。如果你认为这是一个错误，请联系现任管理员。</p>
          <Link className="btn btn--primary" to="/">
            回到首页
          </Link>
        </div>
      </div>
    );
  }

  function goTab(next: Tab) {
    const nextParams = new URLSearchParams(params);
    nextParams.set('tab', next);
    setParams(nextParams);
    window.scrollTo(0, 0);
  }

  const counts = overview?.counts;

  return (
    <div className="admin-shell">
      <aside className="admin-sidebar" aria-label="后台导航">
        <div className="admin-sidebar__brand">
          <span className="brand-seal brand-seal--small">十</span>
          <div>
            <strong>校园墙管理台</strong>
            <span>BNDS CAMPUS WALL</span>
          </div>
        </div>
        <nav className="admin-nav">
          {TABS.map((item) => {
            const Icon = item.icon;
            const badge =
              item.id === 'reports'
                ? (counts?.pendingReports ?? 0) + (counts?.pendingPostAppeals ?? 0)
                : item.id === 'appeals'
                  ? counts?.pendingAppeals
                  : 0;
            return (
              <button
                key={item.id}
                type="button"
                className={`admin-nav__item ${tab === item.id ? 'is-active' : ''}`}
                onClick={() => goTab(item.id)}
                aria-current={tab === item.id ? 'page' : undefined}
              >
                <Icon size={17} />
                <span>
                  <strong>{item.label}</strong>
                  <small>{item.hint}</small>
                </span>
                {badge ? <em>{badge}</em> : null}
              </button>
            );
          })}
        </nav>
        <div className="admin-sidebar__foot">
          <Link to="/" className="admin-sidebar__back">
            <ChevronLeft size={15} /> 返回站点
          </Link>
          <span>以 {user?.nickname} 身份登录</span>
        </div>
      </aside>

      <main className="admin-main">
        <header className="admin-topbar">
          <div>
            <span className="eyebrow">MODERATION DESK</span>
            <h1>{TABS.find((item) => item.id === tab)?.label}</h1>
          </div>
          <div className="admin-topbar__right">
            {overviewError ? <span className="admin-warning">{overviewError}</span> : null}
            <button type="button" className="icon-button" onClick={() => void loadOverview()} aria-label="刷新后台数据">
              <RefreshCw size={17} />
            </button>
            <Link to="/" className="btn btn--ghost btn--sm">
              查看站点
            </Link>
          </div>
        </header>

        {tab === 'overview' ? (
          <OverviewTab
            data={overview}
            onGoTab={goTab}
            onReload={() => void loadOverview()}
          />
        ) : null}
        {tab === 'content' ? <ContentTab onChanged={() => void loadOverview()} /> : null}
        {tab === 'reports' ? <ReportQueues onChanged={() => void loadOverview()} /> : null}
        {tab === 'students' ? <StudentsTab /> : null}
        {tab === 'users' ? <UsersTab /> : null}
        {tab === 'appeals' ? <AppealsTab onChanged={() => void loadOverview()} /> : null}
        {tab === 'logs' ? <LogsTab /> : null}
        {tab === 'settings' ? <SettingsTab /> : null}
      </main>
    </div>
  );
}

function OverviewTab({
  data,
  onGoTab,
  onReload,
}: {
  data: OverviewData | null;
  onGoTab: (tab: Tab) => void;
  onReload: () => void;
}) {
  if (!data) {
    return (
      <div className="page-loading">
        <Spinner label="正在读取后台概览" />
      </div>
    );
  }
  const { counts } = data;
  const cards = [
    { label: '注册用户', value: counts.users, note: `${counts.bannedUsers} 个已封禁`, icon: Users, tab: 'users' as Tab },
    { label: '在校名单', value: counts.students, note: '学号与姓名', icon: GraduationCap, tab: 'students' as Tab },
    { label: '帖子', value: counts.posts, note: `今天新增 ${counts.todayPosts}`, icon: FileText, tab: 'content' as Tab },
    { label: '评论', value: counts.comments, note: `今天新增 ${counts.todayComments}`, icon: MessageIcon, tab: 'content' as Tab },
    { label: '待处理举报', value: counts.pendingReports, note: '需要逐条核实', icon: Flag, tab: 'reports' as Tab },
    { label: '待处理申诉', value: counts.pendingAppeals, note: '学号被抢注', icon: ClipboardList, tab: 'appeals' as Tab },
  ];

  return (
    <div className="admin-tab">
      <div className="admin-metrics">
        {cards.map((card) => {
          const Icon = card.icon;
          return (
            <button key={card.label} type="button" className="metric-card" onClick={() => onGoTab(card.tab)}>
              <span className="metric-card__icon">
                <Icon size={19} />
              </span>
              <span className="metric-card__value">{card.value.toLocaleString('zh-CN')}</span>
              <span className="metric-card__label">{card.label}</span>
              <span className="metric-card__note">{card.note}</span>
            </button>
          );
        })}
      </div>

      <div className="admin-columns">
        <section className="admin-panel">
          <header className="admin-panel__head">
            <div>
              <h2>最新举报</h2>
              <p>查看举报并处理内容可见性。</p>
            </div>
            <button type="button" className="text-button" onClick={() => onGoTab('reports')}>
              全部举报 <ChevronRight size={14} />
            </button>
          </header>
          {data.recentReports.length ? (
            <ul className="mini-report-list">
              {data.recentReports.map((report) => (
                <li key={report.id}>
                  <span className={`status-dot status-dot--${report.status}`} />
                  <div>
                    <strong>{report.target_title || '未命名内容'}</strong>
                    <p>
                      {REASON_LABELS[report.reason_type] || report.reason_type} ·{' '}
                      {report.reporter || '已注销用户'} · {formatDateTime(report.created_at, true)}
                    </p>
                  </div>
                  <span className={`badge badge--${report.status}`}>{report.status === 'pending' ? '待处理' : '已处理'}</span>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="还没有举报" description="被举报的帖子和评论会出现在这里。" compact />
          )}
        </section>

        <section className="admin-panel">
          <header className="admin-panel__head">
            <div>
              <h2>最近动态</h2>
              <p>所有关键操作都会留下不可更改的审计记录。</p>
            </div>
            <button type="button" className="text-button" onClick={() => onGoTab('logs')}>
              全部日志 <ChevronRight size={14} />
            </button>
          </header>
          <ul className="mini-log-list">
            {data.recentLogs.map((log) => (
              <li key={log.id}>
                <span className="mini-log-list__time">{formatDateTime(log.created_at, true)}</span>
                <strong>{log.actor_nickname || '系统'}</strong>
                <span>{actionLabel(log.action)}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <section className="admin-panel admin-panel--note">
        <div className="admin-panel__head">
          <div>
            <h2>审核模型</h2>
            <p>
              自动审核接口已预留，默认关闭。后续可以把 Qwen3Guard 部署为兼容 OpenAI 的接口，再通过环境变量启用。
            </p>
          </div>
          <span className="badge">未启用</span>
        </div>
        <code className="admin-code">QWEN_GUARD_ENDPOINT · QWEN_GUARD_API_KEY · QWEN_GUARD_MODEL</code>
      </section>

      <button type="button" className="btn btn--ghost btn--sm" onClick={onReload}>
        <RefreshCw size={14} /> 刷新概览
      </button>
    </div>
  );
}

function MessageIcon({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <path d="M21 15a4 4 0 0 1-4 4H8l-5 3V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4z" />
    </svg>
  );
}

type ModerationAction = 'delete' | 'self_only' | 'public';

interface ModerationTarget {
  type: 'post' | 'comment';
  id: number;
  label: string;
  isDeleted: boolean;
}

function ContentTab({ onChanged }: { onChanged: () => void }) {
  const { notify } = useToast();
  const [type, setType] = useState<'post' | 'comment'>('post');
  const [status, setStatus] = useState('all');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Paged<AdminContent> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [target, setTarget] = useState<ModerationTarget | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    const search = new URLSearchParams({ type, status, q: query, page: String(page), pageSize: '15' });
    api
      .get<Paged<AdminContent>>(`/api/admin/content?${search.toString()}`)
      .then((payload) => {
        if (!cancelled) setData(payload);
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
  }, [type, status, query, page, reloadKey]);

  function reload() {
    setReloadKey((value) => value + 1);
    onChanged();
    notify('处理已保存。', 'success');
  }

  return (
    <div className="admin-tab">
      <div className="admin-toolbar">
        <div className="segmented" role="group" aria-label="内容类型">
          <button type="button" className={type === 'post' ? 'is-active' : ''} onClick={() => { setType('post'); setPage(1); }}>
            帖子
          </button>
          <button type="button" className={type === 'comment' ? 'is-active' : ''} onClick={() => { setType('comment'); setPage(1); }}>
            评论
          </button>
        </div>
        <form
          className="admin-search"
          onSubmit={(event) => {
            event.preventDefault();
            setPage(1);
            setQuery(q.trim());
          }}
        >
          <Search size={16} />
          <input value={q} onChange={(event) => setQ(event.target.value)} placeholder="搜索标题、正文或昵称" aria-label="搜索内容" />
          <button type="submit" className="btn btn--ghost btn--sm">搜索</button>
        </form>
        <label className="select-label">
          状态
          <select value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}>
            <option value="all">全部</option>
            <option value="visible">公开可见</option>
            <option value="private">仅自己可见</option>
            <option value="deleted">已删除</option>
          </select>
        </label>
      </div>

      {loading ? (
        <div className="page-loading"><Spinner label="正在读取内容" /></div>
      ) : error ? (
        <div className="state-card state-card--inline"><p>{error}</p></div>
      ) : data?.items.length ? (
        <div className="table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>内容</th>
                <th>作者</th>
                <th>状态</th>
                <th>数据</th>
                <th>时间</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((item) => (
                <tr key={`${item.type}-${item.id}`}>
                  <td>
                    <div className="table-title">
                      <strong>{item.type === 'post' ? item.title : `评论：${item.postTitle}`}</strong>
                      {item.stats?.pendingReports ? (
                        <span className="badge badge--pending">{item.stats.pendingReports} 条举报</span>
                      ) : null}
                    </div>
                    <p className="table-excerpt">{item.excerpt || item.body}</p>
                    {item.moderationNote ? <p className="table-note">备注：{item.moderationNote}</p> : null}
                  </td>
                  <td>
                    {item.author ? (
                      <Link className="table-author" to={`/u/${item.author.id}`} target="_blank">
                        <Avatar nickname={item.author.nickname} seed={item.author.avatarSeed} size={26} />
                        {item.author.nickname}
                      </Link>
                    ) : (
                      <span className="muted">已注销</span>
                    )}
                  </td>
                  <td><ContentStatus content={item} /></td>
                  <td className="table-stats">
                    {item.type === 'post' ? (
                      <>
                        <span>♥ {item.stats?.likes ?? 0}</span>
                        <span>💬 {item.stats?.comments ?? 0}</span>
                        <span>▼ {item.stats?.downvotes ?? 0}</span>
                      </>
                    ) : (
                      <span>ID {item.id}</span>
                    )}
                  </td>
                  <td className="table-time">{formatDateTime(item.createdAt, true)}</td>
                  <td>
                    <div className="row-actions">
                      {item.type === 'post' ? (
                        <Link
                          className="icon-button"
                          to={`/post/${item.id}`}
                          target="_blank"
                          title="查看帖子"
                          aria-label="查看帖子"
                        >
                          <Eye size={16} />
                        </Link>
                      ) : item.postId ? (
                        <Link
                          className="icon-button"
                          to={`/post/${item.postId}`}
                          target="_blank"
                          title="查看所在帖子"
                          aria-label="查看所在帖子"
                        >
                          <Eye size={16} />
                        </Link>
                      ) : null}
                      <button
                        type="button"
                        className="btn btn--ghost btn--xs"
                        onClick={() => setTarget({ type: item.type, id: item.id, label: item.title || `评论 #${item.id}`, isDeleted: item.isDeleted })}
                      >
                        处理
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState title="没有符合条件的内容" description="换一个筛选条件或搜索词试试。" compact />
      )}

      {data && data.total > data.pageSize ? (
        <Pagination page={page} totalPages={data.totalPages} onChange={setPage} />
      ) : null}

      {target ? (
        <ModerationDialog
          target={target}
          onClose={() => setTarget(null)}
          onDone={() => {
            setTarget(null);
            reload();
          }}
        />
      ) : null}
    </div>
  );
}

function ContentStatus({ content }: { content: AdminContent }) {
  if (content.isDeleted) return <span className="badge badge--deleted">已删除</span>;
  if (content.visibility === 'private') return <span className="badge badge--private">仅自己可见</span>;
  return <span className="badge badge--public">公开</span>;
}

function ModerationDialog({
  target,
  onClose,
  onDone,
}: {
  target: ModerationTarget;
  onClose: () => void;
  onDone: () => void;
}) {
  const [action, setAction] = useState<ModerationAction | ''>('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit() {
    if (!action) return;
    if (action === 'delete' && !window.confirm('确定删除这条内容吗？删除后作者也无法恢复，但记录会保留在日志中。')) return;
    setBusy(true);
    setError('');
    try {
      await api.post(`/api/admin/content/${target.type}/${target.id}/moderate`, { action, note });
      onDone();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  const label = target.type === 'post' ? '帖子' : '评论';
  return (
    <Modal
      open
      onClose={onClose}
      title={`处理${label}`}
      description={target.label}
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose}>取消</button>
          <button type="button" className="btn btn--primary" onClick={() => void submit()} disabled={busy || !action}>
            {busy ? <LoaderCircle className="spin" size={16} /> : <CheckCircle2 size={16} />}
            保存处理
          </button>
        </>
      }
    >
      <div className="moderation-options admin-moderation-options">
        <label className={`moderation-option ${action === 'public' ? 'is-selected' : ''}`}>
          <input type="radio" name="action" checked={action === 'public'} onChange={() => setAction('public')} disabled={target.isDeleted} />
          <Eye size={18} />
          <span><strong>设为公开可见</strong><small>{target.isDeleted ? '已删除的内容不能恢复。' : '解除仅自己可见的限制。'}</small></span>
        </label>
        <label className={`moderation-option ${action === 'self_only' ? 'is-selected' : ''}`}>
          <input type="radio" name="action" checked={action === 'self_only'} onChange={() => setAction('self_only')} />
          <EyeOff size={18} />
          <span><strong>仅自己可见</strong><small>从公开列表隐藏，作者仍能看到。</small></span>
        </label>
        <label className={`moderation-option moderation-option--danger ${action === 'delete' ? 'is-selected' : ''}`}>
          <input type="radio" name="action" checked={action === 'delete'} onChange={() => setAction('delete')} />
          <Trash2 size={18} />
          <span><strong>删除{label}</strong><small>软删除，保留审计记录，但不再展示。</small></span>
        </label>
      </div>
      <label className="field">
        <span className="field__label">内部备注 <em>选填，最多 500 字</em></span>
        <textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} rows={3} placeholder="记录处理原因，方便后续复核。" />
      </label>
      {error ? <p className="form-error">{error}</p> : null}
    </Modal>
  );
}

function ReportQueues({ onChanged }: { onChanged: () => void }) {
  const [queue, setQueue] = useState<'reports' | 'postAppeals' | 'market'>('reports');
  return (
    <div className="admin-tab">
      <div className="admin-toolbar">
        <div className="segmented" role="group" aria-label="举报处理类别">
          {([
            ['reports', '内容举报'], ['postAppeals', '帖子公开申诉'], ['market', '交易与商品'],
          ] as const).map(([value, label]) => (
            <button key={value} type="button" className={queue === value ? 'is-active' : ''}
              aria-pressed={queue === value} onClick={() => setQueue(value)}>{label}</button>
          ))}
        </div>
      </div>
      {queue === 'reports' ? <ReportsTab onChanged={onChanged} /> : null}
      {queue === 'postAppeals' ? <PostAppealsTab onChanged={onChanged} /> : null}
      {queue === 'market' ? <MarketAdminPanel /> : null}
    </div>
  );
}

interface PostAppealRow {
  id: number;
  postId: number;
  title: string;
  body: string;
  nickname: string;
  visibility: 'private' | 'public';
  status: 'pending' | 'approved' | 'rejected';
  reason: string;
  createdAt: string;
  deletedAt: string | null;
  handledAt: string | null;
  handledBy: string | null;
  resolutionNote: string;
}

function PostAppealsTab({ onChanged }: { onChanged: () => void }) {
  const { notify } = useToast();
  const [status, setStatus] = useState('pending');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Paged<PostAppealRow> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [active, setActive] = useState<PostAppealRow | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    api.get<Paged<PostAppealRow>>(`/api/admin/post-appeals?status=${status}&page=${page}`).then((payload) => {
      if (!active) return;
      if (page > payload.totalPages) setPage(payload.totalPages);
      else setData(payload);
    }).catch((caught) => { if (active) setError(errorMessage(caught)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [status, page, reloadKey]);

  return (
    <div className="admin-tab">
      <div className="admin-toolbar">
        <div className="segmented" role="group" aria-label="帖子申诉状态">
          {([['pending', '待处理'], ['approved', '已通过'], ['rejected', '已驳回'], ['all', '全部']]).map(([value, label]) => (
            <button key={value} type="button" className={status === value ? 'is-active' : ''} aria-pressed={status === value}
              onClick={() => { setStatus(value); setPage(1); }}>{label}</button>
          ))}
        </div>
      </div>
      {loading ? <div className="page-loading"><Spinner label="正在读取帖子申诉" /></div>
        : error ? <p className="form-error" role="alert">{error}</p>
        : data?.items.length ? <div className="report-grid">
          {data.items.map((appeal) => (
            <article className="report-card" key={appeal.id}>
              <header className="report-card__head">
                <AppealStatus status={appeal.status} />
                <time dateTime={appeal.createdAt}>{formatDateTime(appeal.createdAt, true)}</time>
              </header>
              <div className="report-card__target">
                <strong>{appeal.deletedAt ? appeal.title : <Link to={`/post/${appeal.postId}`}>{appeal.title}</Link>}</strong>
                <p>{appeal.nickname} · {appeal.deletedAt ? '已删除' : appeal.visibility === 'private' ? '仅自己可见' : '公开'}</p>
              </div>
              <div className="report-card__reason">
                <strong>申诉理由</strong>
                <p className="admin-appeal-text">{appeal.reason}</p>
                {appeal.resolutionNote ? <p className="admin-appeal-text">审核说明：{appeal.resolutionNote}</p> : null}
              </div>
              <footer className="report-card__foot">
                {appeal.status === 'pending'
                  ? <button type="button" className="btn btn--primary btn--sm" onClick={() => setActive(appeal)}>审核申诉</button>
                  : <span>{appeal.handledBy || '管理员'} · {formatDateTime(appeal.handledAt, true)}</span>}
              </footer>
            </article>
          ))}
        </div> : <EmptyState title="没有符合条件的帖子申诉" compact />}
      {!loading && !error && data && data.totalPages > 1 ? <Pagination page={page} totalPages={data.totalPages} onChange={setPage} /> : null}
      {active ? <PostAppealReview appeal={active} onClose={() => setActive(null)} onDone={() => {
        setActive(null);
        setReloadKey((value) => value + 1);
        onChanged();
        notify('帖子申诉已处理。', 'success');
      }} /> : null}
    </div>
  );
}

function PostAppealReview({ appeal, onClose, onDone }: { appeal: PostAppealRow; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function handle(decision: 'approve' | 'reject') {
    setBusy(true);
    setError('');
    try {
      await api.post(`/api/admin/post-appeals/${appeal.id}/handle`, { decision, note });
      onDone();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }
  return <Modal open onClose={busy ? () => {} : onClose} title="复核帖子公开申诉" description={appeal.title} footer={
    <>
      <button type="button" className="btn btn--ghost" onClick={onClose} disabled={busy}>取消</button>
      <button type="button" className="btn btn--danger" disabled={busy || !note.trim()} onClick={() => void handle('reject')}>驳回申诉</button>
      <button type="button" className="btn btn--primary" disabled={busy || Boolean(appeal.deletedAt) || appeal.visibility !== 'private'} onClick={() => void handle('approve')}>同意并恢复公开</button>
    </>
  }>
    <div className="report-summary"><strong>原帖内容</strong><p className="admin-appeal-text">{appeal.body}</p></div>
    <div className="report-summary"><strong>申诉理由</strong><p className="admin-appeal-text">{appeal.reason}</p></div>
    <label className="field"><span className="field__label">审核说明 <em>驳回时必填，作者可见</em></span>
      <textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} rows={3} />
    </label>
    {error ? <p className="form-error" role="alert">{error}</p> : null}
  </Modal>;
}

function ReportsTab({ onChanged }: { onChanged: () => void }) {
  const { notify } = useToast();
  const [status, setStatus] = useState('pending');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Paged<AdminReport> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [active, setActive] = useState<AdminReport | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    api
      .get<Paged<AdminReport>>(`/api/admin/reports?status=${status}&page=${page}&pageSize=12`)
      .then((payload) => {
        if (!cancelled) setData(payload);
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
  }, [status, page, reloadKey]);

  return (
    <div className="admin-tab">
      <div className="admin-toolbar">
        <div className="segmented" role="group" aria-label="举报状态">
          {[
            ['pending', '待处理'],
            ['resolved', '已处理'],
            ['dismissed', '已驳回'],
            ['all', '全部'],
          ].map(([value, label]) => (
            <button key={value} type="button" className={status === value ? 'is-active' : ''} onClick={() => { setStatus(value); setPage(1); }}>
              {label}
            </button>
          ))}
        </div>
        <span className="toolbar-hint">
          可以调整内容可见性、删除内容，或驳回举报并保持原状。
        </span>
      </div>

      {loading ? (
        <div className="page-loading"><Spinner label="正在读取举报" /></div>
      ) : error ? (
        <div className="state-card state-card--inline"><p>{error}</p></div>
      ) : data?.items.length ? (
        <div className="report-grid">
          {data.items.map((report) => (
            <article className="report-card" key={report.id}>
              <header className="report-card__head">
                <span className={`badge badge--${report.status}`}>
                  {report.status === 'pending' ? '待处理' : report.status === 'resolved' ? '已处理' : '已驳回'}
                </span>
                <span className="report-card__time">{formatDateTime(report.createdAt, true)}</span>
              </header>
              <div className="report-card__target">
                <span className="eyebrow">{report.targetType === 'post' ? '被举报帖子' : '被举报评论'}</span>
                <strong>
                  {report.targetTitle || (report.targetState.exists ? report.targetState.title : '内容已不存在')}
                </strong>
                {report.targetState.exists && report.targetState.excerpt ? <p>{report.targetState.excerpt}</p> : null}
                <div className="report-card__flags">
                  <span>作者：{report.targetAuthorName || '未知'}</span>
                  <span>
                    当前：
                    {!report.targetState.exists
                      ? '不存在'
                      : report.targetState.isDeleted
                        ? '已删除'
                        : report.targetState.visibility === 'private'
                          ? '仅自己可见'
                          : '公开'}
                  </span>
                </div>
              </div>
              <div className="report-card__reason">
                <strong>{REASON_LABELS[report.reasonType] || report.reasonType}</strong>
                <p>{report.detail}</p>
              </div>
              {report.images.length ? (
                <div className="report-card__images">
                  {report.images.map((image) => (
                    <a key={image.id} href={image.url} target="_blank" rel="noreferrer">
                      <img src={image.url} alt="举报附图" loading="lazy" />
                      <span><ImageIcon size={13} /> 查看大图</span>
                    </a>
                  ))}
                </div>
              ) : null}
              <footer className="report-card__foot">
                <span>举报人：{report.reporterNickname}</span>
                {report.status === 'pending' ? (
                  <button type="button" className="btn btn--primary btn--sm" onClick={() => setActive(report)}>
                    处理举报
                  </button>
                ) : (
                  <span className="muted">
                    {report.handledBy ? `${report.handledBy} 于 ${formatDateTime(report.handledAt, true)} 处理` : '已处理'}
                  </span>
                )}
              </footer>
            </article>
          ))}
        </div>
      ) : (
        <EmptyState title="没有这类的举报" description="当前筛选条件下没有举报记录。" compact />
      )}

      {data && data.total > data.pageSize ? (
        <Pagination page={page} totalPages={data.totalPages} onChange={setPage} />
      ) : null}

      {active ? (
        <ReportHandleDialog
          report={active}
          onClose={() => setActive(null)}
          onDone={() => {
            setActive(null);
            setReloadKey((value) => value + 1);
            onChanged();
            notify('举报已处理。', 'success');
          }}
        />
      ) : null}
    </div>
  );
}

function ReportHandleDialog({
  report,
  onClose,
  onDone,
}: {
  report: AdminReport;
  onClose: () => void;
  onDone: () => void;
}) {
  const [decision, setDecision] = useState<'resolved' | 'dismissed'>(report.targetState.exists ? 'resolved' : 'dismissed');
  const [action, setAction] = useState<ModerationAction | ''>('');
  const canMakePublic = report.targetState.exists && !report.targetState.isDeleted;
  const canSubmit = decision === 'dismissed' || Boolean(action && (action !== 'public' || canMakePublic));
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit() {
    if (!canSubmit) return;
    if (decision === 'resolved' && action === 'delete' && !window.confirm('确定删除被举报内容吗？')) return;
    setBusy(true);
    setError('');
    try {
      await api.post(`/api/admin/reports/${report.id}/handle`, { decision, action: decision === 'resolved' ? action : 'none', note });
      onDone();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="处理举报"
      description={`举报 #${report.id} · ${REASON_LABELS[report.reasonType] || report.reasonType}`}
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose}>取消</button>
          <button type="button" className="btn btn--primary" onClick={() => void submit()} disabled={busy || !canSubmit}>
            {busy ? <LoaderCircle className="spin" size={16} /> : <CheckCircle2 size={16} />}
            确认处理
          </button>
        </>
      }
    >
      <div className="report-summary">
        <strong>{report.targetTitle || '内容已不存在'}</strong>
        <p>{report.targetExcerpt || report.detail}</p>
        <span>举报理由：{report.detail}</span>
      </div>
      <div className="moderation-options admin-moderation-options">
        <label className={`moderation-option ${decision === 'resolved' ? 'is-selected' : ''}`}>
          <input type="radio" name="decision" checked={decision === 'resolved'} onChange={() => setDecision('resolved')} disabled={!report.targetState.exists} />
          <CheckCircle2 size={18} />
          <span><strong>举报成立</strong><small>对内容采取下面的处理方式。</small></span>
        </label>
        <label className={`moderation-option ${decision === 'dismissed' ? 'is-selected' : ''}`}>
          <input type="radio" name="decision" checked={decision === 'dismissed'} onChange={() => setDecision('dismissed')} />
          <XCircle size={18} />
          <span><strong>驳回举报</strong><small>内容保持不变，标记为已驳回。</small></span>
        </label>
      </div>
      {decision === 'resolved' ? (
        <label className="field">
          <span className="field__label">对内容做什么</span>
          <select value={action} onChange={(event) => setAction(event.target.value as typeof action)}>
            <option value="" disabled>请选择处理方式</option>
            <option value="public" disabled={!canMakePublic}>设为公开可见</option>
            <option value="self_only">设为仅自己可见</option>
            <option value="delete">删除内容</option>
          </select>
        </label>
      ) : null}
      <label className="field">
        <span className="field__label">处理说明 <em>选填，最多 500 字</em></span>
        <textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} rows={3} placeholder="例如：内容含个人信息，已设为仅自己可见。" />
      </label>
      {error ? <p className="form-error">{error}</p> : null}
    </Modal>
  );
}

function StudentsTab() {
  const { notify } = useToast();
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Paged<StudentRow> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [studentId, setStudentId] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [importText, setImportText] = useState('');
  const [format, setFormat] = useState<'csv' | 'txt'>('csv');
  const [importResult, setImportResult] = useState<{ added: number; skipped: number; invalid: { line: number; reason: string }[]; skippedRows: { line: number; studentId: string; reason: string }[] } | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api
      .get<Paged<StudentRow>>(`/api/admin/students?q=${encodeURIComponent(query)}&page=${page}&pageSize=20`)
      .then((payload) => {
        if (!cancelled) setData(payload);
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
  }, [query, page, reloadKey]);

  async function addStudent(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api.post('/api/admin/students', { studentId: studentId.trim(), name: name.trim() });
      setStudentId('');
      setName('');
      setReloadKey((value) => value + 1);
      notify('学生已加入名单。', 'success');
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  async function runImport() {
    if (!importText.trim()) {
      setError('请先粘贴名单内容或选择文件。');
      return;
    }
    setBusy(true);
    setError('');
    setImportResult(null);
    try {
      const result = await api.post<typeof importResult>('/api/admin/students/import', { content: importText, format });
      setImportResult(result);
      setReloadKey((value) => value + 1);
      notify('名单导入完成。', 'success');
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  function readFile(file: File | undefined) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setImportText(String(reader.result || ''));
      setFormat(file.name.toLowerCase().endsWith('.txt') ? 'txt' : 'csv');
    };
    reader.readAsText(file, 'UTF-8');
  }

  async function removeStudent(row: StudentRow) {
    if (row.userId) return;
    if (!window.confirm(`从名单中删除 ${row.name}（${row.studentId}）？`)) return;
    try {
      await api.delete(`/api/admin/students/${encodeURIComponent(row.studentId)}`);
      setReloadKey((value) => value + 1);
      notify('已从名单删除。', 'success');
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }

  return (
    <div className="admin-tab">
      <div className="admin-columns">
        <section className="admin-panel">
          <header className="admin-panel__head">
            <div>
              <h2>添加学生</h2>
              <p>只有名单中的学号 + 姓名组合可以完成注册。</p>
            </div>
          </header>
          <form className="inline-form" onSubmit={addStudent}>
            <label className="field">
              <span className="field__label">学号</span>
              <input value={studentId} onChange={(event) => setStudentId(event.target.value.replace(/\s/g, ''))} placeholder="20240001" required minLength={4} />
            </label>
            <label className="field">
              <span className="field__label">姓名</span>
              <input value={name} onChange={(event) => setName(event.target.value)} placeholder="张三" required />
            </label>
            <button type="submit" className="btn btn--primary" disabled={busy}>
              {busy ? <LoaderCircle className="spin" size={16} /> : <Plus size={16} />} 添加
            </button>
          </form>
        </section>

        <section className="admin-panel">
          <header className="admin-panel__head">
            <div>
              <h2>批量导入</h2>
              <p>支持 CSV 与 TXT，每行一条，第一列学号、第二列姓名。</p>
            </div>
          </header>
          <div className="import-actions">
            <input ref={fileRef} type="file" accept=".csv,.txt,text/csv,text/plain" hidden onChange={(event) => readFile(event.target.files?.[0])} />
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => fileRef.current?.click()}>
              <Upload size={14} /> 选择文件
            </button>
            <label className="select-label">
              格式
              <select value={format} onChange={(event) => setFormat(event.target.value as 'csv' | 'txt')}>
                <option value="csv">CSV（逗号）</option>
                <option value="txt">TXT（制表符 / 空格）</option>
              </select>
            </label>
          </div>
          <textarea
            className="import-textarea"
            value={importText}
            onChange={(event) => setImportText(event.target.value)}
            rows={5}
            placeholder={'20240001,张三\n20240002,李四\n（也可以直接拖入或选择 .csv / .txt 文件）'}
            aria-label="名单内容"
          />
          <button type="button" className="btn btn--primary btn--sm" onClick={() => void runImport()} disabled={busy}>
            {busy ? <LoaderCircle className="spin" size={15} /> : <Upload size={15} />}
            开始导入
          </button>
          {importResult ? (
            <div className="import-result">
              <p>
                新增 <strong>{importResult.added}</strong> 人，跳过已存在 <strong>{importResult.skipped}</strong> 人。
                {importResult.invalid.length ? ` ${importResult.invalid.length} 行格式有误。` : ''}
              </p>
              {importResult.invalid.length ? (
                <ul>
                  {importResult.invalid.slice(0, 8).map((row) => (
                    <li key={`${row.line}-${row.reason}`}>第 {row.line} 行：{row.reason}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </section>
      </div>

      <section className="admin-panel">
        <header className="admin-panel__head">
          <div>
            <h2>学生名单</h2>
            <p>共 {data?.total ?? 0} 条。已被注册的学号不能从名单中删除。</p>
          </div>
          <form className="admin-search admin-search--compact" onSubmit={(event) => { event.preventDefault(); setPage(1); setQuery(q.trim()); }}>
            <Search size={15} />
            <input value={q} onChange={(event) => setQ(event.target.value)} placeholder="学号 / 姓名 / 昵称" aria-label="搜索学生" />
            <button type="submit" className="btn btn--ghost btn--sm">搜索</button>
          </form>
        </header>

        {loading ? (
          <div className="page-loading"><Spinner label="正在读取名单" /></div>
        ) : error ? (
          <p className="form-error">{error}</p>
        ) : data?.items.length ? (
          <div className="table-wrap">
            <table className="admin-table">
              <thead><tr><th>学号</th><th>姓名</th><th>注册状态</th><th>加入名单时间</th><th>操作</th></tr></thead>
              <tbody>
                {data.items.map((row) => (
                  <tr key={row.studentId}>
                    <td><code className="mono">{row.studentId}</code></td>
                    <td>{row.name}</td>
                    <td>
                      {row.userId ? (
                        <Link className="table-author" to={`/u/${row.userId}`} target="_blank">
                          <CheckCircle2 size={14} /> {row.nickname}
                        </Link>
                      ) : (
                        <span className="muted">尚未注册</span>
                      )}
                    </td>
                    <td className="table-time">{formatDateTime(row.createdAt, true)}</td>
                    <td>
                      <button
                        type="button"
                        className="icon-button icon-button--danger"
                        onClick={() => void removeStudent(row)}
                        disabled={Boolean(row.userId)}
                        title={row.userId ? '已注册，不能删除' : '从名单删除'}
                        aria-label="从名单删除"
                      >
                        <Trash2 size={15} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState title="没有找到学生" description="可以调整搜索词，或先导入名单。" compact />
        )}
        {data && data.total > data.pageSize ? (
          <Pagination page={page} totalPages={data.totalPages} onChange={setPage} />
        ) : null}
      </section>
    </div>
  );
}

function UsersTab() {
  const { notify } = useToast();
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [role, setRole] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Paged<AdminUser> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const search = new URLSearchParams({ q: query, status, role, page: String(page), pageSize: '15' });
    api
      .get<Paged<AdminUser>>(`/api/admin/users?${search.toString()}`)
      .then((payload) => {
        if (!cancelled) setData(payload);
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
  }, [query, status, role, page, reloadKey]);

  async function patch(user: AdminUser, body: { status?: string; role?: string }, message: string) {
    if (!window.confirm(message)) return;
    try {
      await api.patch(`/api/admin/users/${user.id}`, body);
      setReloadKey((value) => value + 1);
      notify('用户状态已更新。', 'success');
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }

  return (
    <div className="admin-tab">
      <div className="admin-toolbar">
        <form className="admin-search" onSubmit={(event) => { event.preventDefault(); setPage(1); setQuery(q.trim()); }}>
          <Search size={16} />
          <input value={q} onChange={(event) => setQ(event.target.value)} placeholder="昵称、真名、学号或邮箱" aria-label="搜索用户" />
          <button type="submit" className="btn btn--ghost btn--sm">搜索</button>
        </form>
        <label className="select-label">
          状态
          <select value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}>
            <option value="">全部</option>
            <option value="active">正常</option>
            <option value="muted">禁言</option>
            <option value="banned">封禁</option>
          </select>
        </label>
        <label className="select-label">
          角色
          <select value={role} onChange={(event) => { setRole(event.target.value); setPage(1); }}>
            <option value="">全部</option>
            <option value="user">普通用户</option>
            <option value="admin">管理员</option>
          </select>
        </label>
      </div>

      <p className="admin-hint">
        被封禁的账号会立即失去登录状态；被禁言的账号可以登录和浏览，但不能发帖、评论或互动。
      </p>

      {loading ? (
        <div className="page-loading"><Spinner label="正在读取用户" /></div>
      ) : error ? (
        <p className="form-error">{error}</p>
      ) : data?.items.length ? (
        <div className="table-wrap">
          <table className="admin-table">
            <thead><tr><th>用户</th><th>真名 / 学号</th><th>状态</th><th>内容</th><th>上次登录</th><th>操作</th></tr></thead>
            <tbody>
              {data.items.map((user) => (
                <tr key={user.id}>
                  <td>
                    <div className="table-author">
                      <Avatar nickname={user.nickname} seed={user.avatarSeed} size={28} />
                      <div>
                        <strong>{user.nickname}</strong>
                        <small>{user.email || '未绑定邮箱'}{user.emailVerified ? ' · 已验证' : ''}</small>
                      </div>
                      {user.role === 'admin' ? <span className="role-badge role-badge--admin">管理员</span> : null}
                    </div>
                  </td>
                  <td>{user.realName}<br /><code className="mono">{user.studentId}</code></td>
                  <td><UserStatusBadge status={user.status} /></td>
                  <td className="table-stats"><span>{user.postCount} 帖</span><span>{user.commentCount} 评</span></td>
                  <td className="table-time">{user.lastLoginAt ? formatDateTime(user.lastLoginAt, true) : '从未登录'}</td>
                  <td>
                    <div className="row-actions row-actions--wrap">
                      {user.isSelf ? (
                        <span className="muted">当前账号</span>
                      ) : (
                        <>
                          {user.status === 'muted' ? (
                            <button type="button" className="btn btn--ghost btn--xs" onClick={() => void patch(user, { status: 'active' }, `解除 ${user.nickname} 的禁言？`)}>
                              <Volume2 size={14} /> 解除禁言
                            </button>
                          ) : (
                            <button type="button" className="btn btn--ghost btn--xs" onClick={() => void patch(user, { status: 'muted' }, `禁言 ${user.nickname}？对方将无法发帖和互动。`)}>
                              <VolumeX size={14} /> 禁言
                            </button>
                          )}
                          {user.status === 'banned' ? (
                            <button type="button" className="btn btn--ghost btn--xs" onClick={() => void patch(user, { status: 'active' }, `解封 ${user.nickname}？`)}>
                              <ShieldCheck size={14} /> 解封
                            </button>
                          ) : (
                            <button type="button" className="btn btn--ghost btn--xs btn--danger-text" onClick={() => void patch(user, { status: 'banned' }, `封禁 ${user.nickname}？该账号会立即退出登录。`)}>
                              <Ban size={14} /> 封号
                            </button>
                          )}
                          {user.role === 'admin' ? (
                            <button type="button" className="btn btn--ghost btn--xs" onClick={() => void patch(user, { role: 'user' }, `取消 ${user.nickname} 的管理员权限？`)}>
                              <ShieldOff size={14} /> 取消管理员
                            </button>
                          ) : (
                            <button type="button" className="btn btn--ghost btn--xs" onClick={() => void patch(user, { role: 'admin' }, `将 ${user.nickname} 设为管理员？对方将可以进入后台。`)}>
                              <UserCog size={14} /> 设为管理员
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState title="没有找到用户" description="换一个搜索词或筛选条件。" compact />
      )}

      {data && data.total > data.pageSize ? (
        <Pagination page={page} totalPages={data.totalPages} onChange={setPage} />
      ) : null}
    </div>
  );
}

function UserStatusBadge({ status }: { status: AdminUser['status'] }) {
  if (status === 'banned') return <span className="badge badge--banned">封禁</span>;
  if (status === 'muted') return <span className="badge badge--muted">禁言</span>;
  return <span className="badge badge--public">正常</span>;
}

function AppealsTab({ onChanged }: { onChanged: () => void }) {
  const { notify } = useToast();
  const [status, setStatus] = useState('pending');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Paged<Appeal> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [active, setActive] = useState<Appeal | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api
      .get<Paged<Appeal>>(`/api/admin/appeals?status=${status}&page=${page}&pageSize=12`)
      .then((payload) => {
        if (!cancelled) setData(payload);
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
  }, [status, page, reloadKey]);

  return (
    <div className="admin-tab">
      <div className="admin-toolbar">
        <div className="segmented" role="group" aria-label="申诉状态">
          {[
            ['pending', '待处理'],
            ['approved', '已通过'],
            ['rejected', '已驳回'],
            ['all', '全部'],
          ].map(([value, label]) => (
            <button key={value} type="button" className={status === value ? 'is-active' : ''} onClick={() => { setStatus(value); setPage(1); }}>
              {label}
            </button>
          ))}
        </div>
        <span className="toolbar-hint">通过申诉会注销当前占用该学号的账号，并删除其发布内容与互动记录；日志会保留。</span>
      </div>

      {loading ? (
        <div className="page-loading"><Spinner label="正在读取申诉" /></div>
      ) : error ? (
        <div className="state-card state-card--inline"><p>{error}</p></div>
      ) : data?.items.length ? (
        <div className="appeal-admin-list">
          {data.items.map((appeal) => (
            <article className="appeal-admin-card" key={appeal.id}>
              <a className="appeal-admin-card__photo" href={appeal.cardUrl} target="_blank" rel="noreferrer">
                <img src={appeal.cardUrl} alt={`${appeal.realName} 的校园卡照片`} loading="lazy" />
                <span><ImageIcon size={14} /> 查看原图</span>
              </a>
              <div className="appeal-admin-card__body">
                <header>
                  <div>
                    <span className="eyebrow">APPEAL #{appeal.id}</span>
                    <h2>{appeal.realName} · {appeal.studentId}</h2>
                  </div>
                  <AppealStatus status={appeal.status} />
                </header>
                <p className="appeal-admin-card__note">{appeal.note || '申请人没有填写补充说明。'}</p>
                <div className="appeal-admin-card__meta">
                  <span><Clock3 size={14} /> 提交于 {formatDateTime(appeal.createdAt, true)}</span>
                  <span><UserRound size={14} /> 当前账号：{appeal.currentAccount ? appeal.currentAccount.nickname : '已无账号'}</span>
                  {appeal.currentAccount ? (
                    <Link to={`/u/${appeal.currentAccount.id}`} target="_blank">查看账号主页</Link>
                  ) : null}
                </div>
                {appeal.status !== 'pending' ? (
                  <div className="appeal-admin-card__review">
                    审核于 {formatDateTime(appeal.reviewedAt, true)}
                    {appeal.reviewNote ? ` · ${appeal.reviewNote}` : ''}
                  </div>
                ) : (
                  <button type="button" className="btn btn--primary btn--sm" onClick={() => setActive(appeal)}>
                    审核这条申诉
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      ) : (
        <EmptyState title="没有待处理的申诉" description="学号被抢注的申诉会出现在这里。" compact />
      )}

      {data && data.total > data.pageSize ? (
        <Pagination page={page} totalPages={data.totalPages} onChange={setPage} />
      ) : null}

      {active ? (
        <AppealHandleDialog
          appeal={active}
          onClose={() => setActive(null)}
          onDone={() => {
            setActive(null);
            setReloadKey((value) => value + 1);
            onChanged();
            notify('申诉处理完成。', 'success');
          }}
        />
      ) : null}
    </div>
  );
}

function AppealStatus({ status }: { status: Appeal['status'] }) {
  if (status === 'approved') return <span className="badge badge--resolved">已通过</span>;
  if (status === 'rejected') return <span className="badge badge--dismissed">已驳回</span>;
  return <span className="badge badge--pending">待处理</span>;
}

function AppealHandleDialog({
  appeal,
  onClose,
  onDone,
}: {
  appeal: Appeal;
  onClose: () => void;
  onDone: () => void;
}) {
  const [decision, setDecision] = useState<'approve' | 'reject'>('reject');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit() {
    if (decision === 'approve') {
      const ok = window.confirm(
        `确定通过 ${appeal.realName}（${appeal.studentId}）的申诉？\n\n这会永久注销当前占用该学号的账号「${appeal.currentAccount?.nickname || '未知'}」，并删除其帖子、评论、喜欢、收藏等全部内容。审计日志会保留。`,
      );
      if (!ok) return;
    }
    setBusy(true);
    setError('');
    try {
      await api.post(`/api/admin/appeals/${appeal.id}/handle`, { decision, note });
      onDone();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="审核学号申诉"
      description={`${appeal.realName} · ${appeal.studentId}`}
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose}>取消</button>
          <button type="button" className={`btn ${decision === 'approve' ? 'btn--danger' : 'btn--primary'}`} onClick={() => void submit()} disabled={busy}>
            {busy ? <LoaderCircle className="spin" size={16} /> : decision === 'approve' ? <ShieldOff size={16} /> : <CheckCircle2 size={16} />}
            {decision === 'approve' ? '确认通过并注销账号' : '确认驳回'}
          </button>
        </>
      }
    >
      <div className="appeal-review-photo">
        <img src={appeal.cardUrl} alt="校园卡照片" />
      </div>
      <div className="report-summary">
        <strong>当前占用账号：{appeal.currentAccount?.nickname || '无'}</strong>
        <p>{appeal.note || '申请人没有填写补充说明。'}</p>
        <span>请人工核对照片中的姓名、学号与申诉信息是否一致。</span>
      </div>
      <div className="moderation-options admin-moderation-options">
        <label className={`moderation-option ${decision === 'reject' ? 'is-selected' : ''}`}>
          <input type="radio" name="appealDecision" checked={decision === 'reject'} onChange={() => setDecision('reject')} />
          <XCircle size={18} />
          <span><strong>驳回申诉</strong><small>认为信息不一致或证据不足，账号保持不变。</small></span>
        </label>
        <label className={`moderation-option moderation-option--danger ${decision === 'approve' ? 'is-selected' : ''}`}>
          <input type="radio" name="appealDecision" checked={decision === 'approve'} onChange={() => setDecision('approve')} />
          <ShieldOff size={18} />
          <span><strong>通过申诉</strong><small>注销占用账号并删除其全部内容，日志保留。</small></span>
        </label>
      </div>
      <label className="field">
        <span className="field__label">审核说明 <em>选填，最多 500 字</em></span>
        <textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} rows={3} placeholder="记录核对结果，便于后续复核。" />
      </label>
      {error ? <p className="form-error">{error}</p> : null}
    </Modal>
  );
}

function LogsTab() {
  const emptyFilters = { q: '', nickname: '', realName: '', studentId: '', action: '', from: '', to: '' };
  const [draft, setDraft] = useState(emptyFilters);
  const [filters, setFilters] = useState(emptyFilters);
  function changeFilter<K extends keyof typeof draft>(key: K, value: string) {
    setDraft((previous) => ({ ...previous, [key]: value }));
  }
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Paged<AuditLog> | null>(null);
  const [actions, setActions] = useState<{ action: string; count: number }[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    api
      .get<{ items: { action: string; count: number }[] }>('/api/admin/logs/actions')
      .then((payload) => setActions(payload.items))
      .catch(() => setActions([]));
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    const search = new URLSearchParams({ ...filters, page: String(page), pageSize: '30' });
    api
      .get<Paged<AuditLog>>(`/api/admin/logs?${search.toString()}`)
      .then((payload) => {
        if (!cancelled) setData(payload);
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
  }, [filters, page]);

  const exportQuery = new URLSearchParams(filters);

  return (
    <div className="admin-tab">
      <form className="admin-toolbar admin-toolbar--wrap admin-log-filters" onSubmit={(event) => {
        event.preventDefault();
        setPage(1);
        setFilters({ ...draft, from: draft.from ? new Date(draft.from).toISOString() : '',
          to: draft.to ? new Date(draft.to).toISOString() : '' });
      }}>
        <label className="field"><span className="field__label">昵称</span>
          <input value={draft.nickname} onChange={(event) => changeFilter('nickname', event.target.value)} />
        </label>
        <label className="field"><span className="field__label">真名</span>
          <input value={draft.realName} onChange={(event) => changeFilter('realName', event.target.value)} />
        </label>
        <label className="field"><span className="field__label">学号</span>
          <input value={draft.studentId} onChange={(event) => changeFilter('studentId', event.target.value)} />
        </label>
        <label className="field"><span className="field__label">关键词</span>
          <input value={draft.q} onChange={(event) => changeFilter('q', event.target.value)} placeholder="身份或日志详情" />
        </label>
        <label className="select-label">
          操作
          <select value={draft.action} onChange={(event) => changeFilter('action', event.target.value)}>
            <option value="">全部操作</option>
            {actions.map((item) => (
              <option key={item.action} value={item.action}>{actionLabel(item.action)}（{item.count}）</option>
            ))}
          </select>
        </label>
        <label className="select-label">
          开始时间
          <input type="datetime-local" step="1" value={draft.from} max={draft.to || undefined} onChange={(event) => changeFilter('from', event.target.value)} />
        </label>
        <label className="select-label">
          结束时间
          <input type="datetime-local" step="1" min={draft.from || undefined} value={draft.to} onChange={(event) => changeFilter('to', event.target.value)} />
        </label>
        <button type="submit" className="btn btn--primary btn--sm"><Search size={14} /> 筛选</button>
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => {
          setDraft(emptyFilters); setFilters(emptyFilters); setPage(1);
        }}>清除</button>
        <a className="btn btn--ghost btn--sm" href={`/api/admin/logs/export?${exportQuery.toString()}`}>
          <Download size={14} /> 导出筛选结果
        </a>
      </form>

      <p className="admin-hint">
        日志保存操作者的昵称、真名、学号和精确到秒的时间。即使账号被注销，历史日志也不会被删除。
      </p>

      {loading ? (
        <div className="page-loading"><Spinner label="正在读取日志" /></div>
      ) : error ? (
        <p className="form-error">{error}</p>
      ) : data?.items.length ? (
        <div className="table-wrap">
          <table className="admin-table admin-table--logs">
            <thead><tr><th>时间</th><th>操作者</th><th>操作</th><th>对象</th><th>详情</th><th>IP</th></tr></thead>
            <tbody>
              {data.items.map((log) => (
                <tr key={log.id}>
                  <td className="table-time">{formatDateTime(log.createdAt, true)}</td>
                  <td>
                    <strong>{log.actorNickname}</strong>
                    <small className="table-sub">{log.actorRealName} · {log.actorStudentId}</small>
                  </td>
                  <td>
                    <span className="log-action">{actionLabel(log.action)}</span>
                    <small className="table-sub mono">{log.action}</small>
                  </td>
                  <td>{log.targetType ? `${log.targetType} #${log.targetId}` : '—'}</td>
                  <td>
                    {log.detail ? (
                      <details>
                        <summary>查看</summary>
                        <pre>{JSON.stringify(log.detail, null, 2)}</pre>
                      </details>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                  <td className="table-time">{log.ip || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState title="没有日志" description="当前筛选条件下没有操作记录。" compact />
      )}

      {data && data.total > data.pageSize ? (
        <Pagination page={page} totalPages={data.totalPages} onChange={setPage} />
      ) : null}
    </div>
  );
}

function SettingsTab() {
  const { user } = useAuth();
  const meta = useMeta();
  const { notify } = useToast();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (newPassword !== confirmPassword) {
      setError('两次输入的新密码不一致。');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api.post('/api/admin/password', { currentPassword, newPassword, confirmPassword });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      notify('后台密码已更新，其他设备上的登录已失效。', 'success');
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="admin-tab settings-tab">
      <div className="admin-columns">
        <section className="admin-panel">
          <header className="admin-panel__head">
            <div>
              <h2>修改后台密码</h2>
              <p>修改成功后，除当前设备外的其他登录会话会被注销。</p>
            </div>
            <KeyRound size={20} />
          </header>
          <form className="form-stack" onSubmit={submit}>
            <label className="field">
              <span className="field__label">当前密码</span>
              <input type="password" autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} required />
            </label>
            <label className="field">
              <span className="field__label">新密码 <em>至少 8 位</em></span>
              <input type="password" autoComplete="new-password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} minLength={8} required />
            </label>
            <label className="field">
              <span className="field__label">确认新密码</span>
              <input type="password" autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} minLength={8} required />
            </label>
            {error ? <p className="form-error">{error}</p> : null}
            <button type="submit" className="btn btn--primary" disabled={busy}>
              {busy ? <LoaderCircle className="spin" size={16} /> : <LockKeyhole size={16} />}
              更新密码
            </button>
          </form>
        </section>

        <section className="admin-panel">
          <header className="admin-panel__head">
            <div>
              <h2>账号信息</h2>
              <p>当前登录的管理员身份。</p>
            </div>
            <ShieldCheck size={20} />
          </header>
          <dl className="info-list">
            <div><dt>昵称</dt><dd>{user?.nickname}</dd></div>
            <div><dt>真名</dt><dd>{user?.realName}</dd></div>
            <div><dt>学号</dt><dd><code className="mono">{user?.studentId}</code></dd></div>
            <div><dt>邮箱</dt><dd>{user?.email || '未绑定'}</dd></div>
            <div><dt>角色</dt><dd><span className="role-badge role-badge--admin">管理员</span></dd></div>
          </dl>
        </section>
      </div>

      <section className="admin-panel">
        <header className="admin-panel__head">
          <div>
            <h2>审核与邮件</h2>
            <p>这些能力通过后端环境变量配置，不在网页中直接修改。</p>
          </div>
          <Gauge size={20} />
        </header>
        <div className="settings-status">
          <div>
            <span>自动审核模型</span>
            <strong className={meta.moderation.enabled ? 'is-on' : ''}>{meta.moderation.enabled ? `${meta.moderation.provider} · ${meta.moderation.model}` : '未启用（预留 Qwen3Guard 接口）'}</strong>
          </div>
          <div>
            <span>邮件服务</span>
            <strong className={meta.features.emailWebhook ? 'is-on' : ''}>{meta.features.emailWebhook ? 'Webhook 已配置' : meta.features.devEmailCodes ? '开发模式（验证码显示在页面）' : '未启用'}</strong>
          </div>
          <div>
            <span>图片上限</span>
            <strong>{Math.round(meta.uploads.maxBytes / 1024 / 1024)} MB / 张</strong>
          </div>
        </div>
      </section>

      <section className="admin-panel admin-panel--note">
        <div className="admin-panel__head">
          <div>
            <h2>危险操作</h2>
            <p>注销账号、清空内容等操作需要非常谨慎。通过学号申诉注销账号会自动保留日志。</p>
          </div>
          <AlertTriangle size={20} />
        </div>
        <p className="muted">本演示不提供一键清空数据库。需要重置时，请由运维人员备份后操作数据库文件。</p>
      </section>
    </div>
  );
}
