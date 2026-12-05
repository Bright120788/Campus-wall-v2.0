import { useEffect, useRef, useState } from 'react';
import {
  Link,
  NavLink,
  Navigate,
  Outlet,
  useLocation,
} from 'react-router-dom';
import {
  Bookmark,
  ChevronDown,
  Flame,
  HandHelping,
  Home,
  Search,
  LogOut,
  Menu,
  PenLine,
  Settings,
  Shield,
  Store,
  UserRound,
  X,
} from 'lucide-react';
import { useAuth } from './auth';
import { SocialHeader } from './social';
import { useMeta } from './meta';
import { Avatar, Spinner, useToast } from './ui';

function Logo() {
  return (
    <Link to="/" className="brand" aria-label="十一校园墙首页">
      <span className="brand__seal" aria-hidden="true">
        十一
      </span>
      <span className="brand__text">
        <strong>校园墙</strong>
        <small>BNDS CAMPUS WALL</small>
      </span>
    </Link>
  );
}

function AccountMenu() {
  const { user, isAdmin, signOut } = useAuth();
  const { notify } = useToast();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const location = useLocation();

  useEffect(() => {
    setOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!open) return;
    const onClick = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (!user) return null;

  return (
    <div className="account" ref={ref}>
      <button
        type="button"
        className="account__trigger"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-haspopup="menu"
      >
        <Avatar nickname={user.nickname} seed={user.avatarSeed} avatarId={user.avatarId} size={32} />
        <span>{user.nickname}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open ? (
        <div className="account__menu" role="menu">
          <div className="account__identity">
            <strong>{user.nickname}</strong>
            <span>
              {user.realName} · {user.studentId}
            </span>
          </div>
          <Link role="menuitem" to={`/u/${user.id}`} className="account__item">
            <UserRound size={16} /> 我的主页
          </Link>
          <Link role="menuitem" to="/bookmarks" className="account__item">
            <Bookmark size={16} /> 我的收藏
          </Link>
          {isAdmin ? (
            <Link role="menuitem" to="/admin" className="account__item">
              <Shield size={16} /> 管理后台
            </Link>
          ) : null}
          <button
            type="button"
            role="menuitem"
            className="account__item account__item--danger"
            onClick={async () => {
              await signOut();
              notify('已退出登录。');
            }}
          >
            <LogOut size={16} /> 退出登录
          </button>
        </div>
      ) : null}
    </div>
  );
}

function Header() {
  const { user } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname, location.search]);

  const nav = (
    <>
      <NavLink to="/" end className={({ isActive }) => `header__link ${isActive ? 'is-active' : ''}`}>
        <Home size={16} /> 首页
      </NavLink>
      {user ? (
        <>
          <NavLink to="/hot" className={({ isActive }) => `header__link ${isActive ? 'is-active' : ''}`}>
            <Flame size={16} /> 热榜
          </NavLink>
          <NavLink
            to="/bookmarks"
            className={({ isActive }) => `header__link ${isActive ? 'is-active' : ''}`}
          >
            <Bookmark size={16} /> 收藏
          </NavLink>
          <NavLink to="/market" className={({ isActive }) => `header__link ${isActive ? 'is-active' : ''}`}>
            <Store size={16} /> 交易
          </NavLink>
          <NavLink to="/lost-found" className={({ isActive }) => `header__link ${isActive ? 'is-active' : ''}`}>
            <Search size={16} /> 失物
          </NavLink>
          <NavLink to="/help" className={({ isActive }) => `header__link ${isActive ? 'is-active' : ''}`}>
            <HandHelping size={16} /> 互助
          </NavLink>
        </>
      ) : null}
    </>
  );

  return (
    <header className="site-header">
      <div className="site-header__inner">
        <Logo />
        <nav className="header__nav" aria-label="主导航">
          {nav}
        </nav>
        <div className="header__actions">
          {user ? (
            <>
              <Link to="/new" className="btn btn--primary btn--small header__compose">
                <PenLine size={15} /> 写点什么
              </Link>
              <SocialHeader />
              <AccountMenu />
            </>
          ) : (
            <>
              <Link to="/login" className="btn btn--ghost btn--small">
                登录
              </Link>
              <Link to="/register" className="btn btn--primary btn--small">
                注册
              </Link>
            </>
          )}
          <button
            type="button"
            className="icon-btn header__menu-btn"
            aria-label={mobileOpen ? '关闭菜单' : '打开菜单'}
            aria-expanded={mobileOpen}
            onClick={() => setMobileOpen((value) => !value)}
          >
            {mobileOpen ? <X size={20} /> : <Menu size={20} />}
          </button>
        </div>
      </div>
      {mobileOpen ? (
        <nav className="mobile-nav" aria-label="移动端导航">
          {nav}
          {user ? (
            <>
              <Link to="/new" className="mobile-nav__link">
                <PenLine size={17} /> 写点什么
              </Link>
              <Link to={`/u/${user.id}`} className="mobile-nav__link">
                <UserRound size={17} /> 我的主页
              </Link>
              {user.role === 'admin' ? (
                <Link to="/admin" className="mobile-nav__link">
                  <Shield size={17} /> 管理后台
                </Link>
              ) : null}
            </>
          ) : (
            <>
              <Link to="/login" className="mobile-nav__link">
                登录
              </Link>
              <Link to="/register" className="mobile-nav__link">
                注册
              </Link>
            </>
          )}
        </nav>
      ) : null}
    </header>
  );
}

function Footer() {
  const meta = useMeta();
  return (
    <footer className="site-footer">
      <div className="site-footer__inner">
        <div className="site-footer__brand">
          <span className="brand__seal brand__seal--small" aria-hidden="true">
            十一
          </span>
          <div>
            <strong>{meta?.appName || '十一校园墙'}</strong>
            <p>一个由学生维护的非官方交流空间。</p>
          </div>
        </div>
        <nav className="site-footer__links" aria-label="页脚导航">
          <Link to="/guide">社区指南</Link>
          <Link to="/disclaimer">免责声明</Link>
          <Link to="/register">加入校园墙</Link>
          <Link to="/appeal">学号申诉</Link>
        </nav>
        <span className="site-footer__copyright">
          © {new Date().getFullYear()} BNDS Campus Wall · Made by students
        </span>
      </div>
    </footer>
  );
}

function ScrollToTop() {
  const { pathname, hash } = useLocation();
  useEffect(() => {
    if (hash) {
      try {
        const el = document.getElementById(decodeURIComponent(hash.slice(1)));
        if (el) { el.scrollIntoView(); return; }
      } catch { /* malformed fragment */ }
    }
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [pathname, hash]);
  return null;
}

export function Layout() {
  return (
    <div className="app-shell">
      <a className="skip-link" href="#main">
        跳到主要内容
      </a>
      <ScrollToTop />
      <Header />
      <main id="main" className="site-main">
        <Outlet />
      </main>
      <Footer />
    </div>
  );
}

export function RequireAuth() {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) {
    return (
      <div className="page-loading">
        <Spinner label="正在确认你的身份" />
      </div>
    );
  }
  if (!user) {
    const next = `${location.pathname}${location.search}${location.hash}`;
    return <Navigate to={`/login?next=${encodeURIComponent(next)}`} replace />;
  }
  return <Outlet />;
}

export function RequireAdmin() {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) {
    return (
      <div className="page-loading">
        <Spinner label="正在验证管理权限" />
      </div>
    );
  }
  if (!user) {
    const next = `${location.pathname}${location.search}${location.hash}`;
    return <Navigate to={`/login?next=${encodeURIComponent(next)}`} replace />;
  }
  if (user.role !== 'admin') {
    return (
      <div className="narrow-page">
        <div className="notice notice--warning">
          <Shield size={22} />
          <div>
            <h2>这里需要管理员权限</h2>
            <p>你的账号目前是普通用户。如果这是误判，请联系校园墙管理员。</p>
            <Link to="/" className="btn btn--primary">
              回到首页
            </Link>
          </div>
        </div>
      </div>
    );
  }
  return <Outlet />;
}

export function NotFound() {
  return (
    <div className="not-found">
      <span className="not-found__code">404</span>
      <h1>这面墙上还没有这句话。</h1>
      <p>页面可能被删除、设为仅自己可见，或者地址写错了。</p>
      <div className="not-found__actions">
        <Link to="/" className="btn btn--primary">
          回到首页
        </Link>
        <Link to="/hot" className="btn btn--ghost">
          看看热榜
        </Link>
      </div>
    </div>
  );
}

export function SettingsShortcut() {
  return (
    <Link to="/admin?tab=settings" className="icon-btn" aria-label="后台设置">
      <Settings size={18} />
    </Link>
  );
}
