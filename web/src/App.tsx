import { BrowserRouter, Link, Outlet, Route, Routes } from 'react-router-dom';
import { ArrowLeft, ShieldCheck } from 'lucide-react';
import { AdminPage } from './admin';
import { ApiErrorBoundary } from './error-boundary';
import { AppealPage } from './appeal';
import { AuthProvider } from './auth';
import { BookmarksPage } from './bookmarks';
import { LostFoundPage, HelpBoardPage } from './campus-services';
import { ComposePage } from './compose';
import { DisclaimerPage } from './disclaimer';
import { GuidePage } from './guide';
import { MarketPage, MarketProductPage, MarketEditPage, MarketOrdersPage } from './market';
import { MessagesPage, NotificationsPage } from './social';
import { HomePage } from './home';
import { HotPage } from './hot';
import { Layout, NotFound, RequireAdmin, RequireAuth } from './layout';
import { LoginPage } from './login';
import { MetaProvider } from './meta';
import { PostPage } from './post';
import { ProfilePage } from './profile';
import { RegisterPage } from './register';
import { ToastProvider } from './ui';

function PublicShell() {
  return (
    <div className="public-shell">
      <header className="public-topbar">
        <Link className="public-brand" to="/">
          <span className="brand-seal brand-seal--small">十</span>
          <span>
            <strong>十一校园墙</strong>
            <small>BNDS CAMPUS WALL</small>
          </span>
        </Link>
        <nav aria-label="快捷链接">
          <Link to="/guide">
            <ShieldCheck size={14} /> 社区指南
          </Link>
          <Link to="/">
            <ArrowLeft size={14} /> 返回首页
          </Link>
        </nav>
      </header>
      <main id="main-content">
        <Outlet />
      </main>
    </div>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <MetaProvider>
          <ToastProvider>
            <ApiErrorBoundary>
              <Routes>
                <Route element={<PublicShell />}>
                  <Route path="/login" element={<LoginPage />} />
                  <Route path="/register" element={<RegisterPage />} />
                  <Route path="/appeal" element={<AppealPage />} />
                </Route>

                <Route element={<RequireAdmin />}>
                  <Route path="/admin" element={<AdminPage />} />
                </Route>

                <Route element={<Layout />}>
                  <Route index element={<HomePage />} />
                  <Route path="/disclaimer" element={<DisclaimerPage />} />
                  <Route path="/guide" element={<GuidePage />} />
                  <Route element={<RequireAuth />}>
                    <Route path="/post/:id" element={<PostPage />} />
                    <Route path="/new" element={<ComposePage />} />
                    <Route path="/hot" element={<HotPage />} />
                    <Route path="/bookmarks" element={<BookmarksPage />} />
                    <Route path="/u/:id" element={<ProfilePage />} />
                    <Route path="/messages" element={<MessagesPage />} />
                    <Route path="/notifications" element={<NotificationsPage />} />
                    <Route path="/lost-found" element={<LostFoundPage />} />
                    <Route path="/help" element={<HelpBoardPage />} />
                    <Route path="/market" element={<MarketPage />} />
                    <Route path="/market/new" element={<MarketEditPage />} />
                    <Route path="/market/product/:id" element={<MarketProductPage />} />
                    <Route path="/market/product/:id/edit" element={<MarketEditPage />} />
                    <Route path="/market/orders" element={<MarketOrdersPage />} />
                  </Route>
                  <Route path="*" element={<NotFound />} />
                </Route>
              </Routes>
            </ApiErrorBoundary>
          </ToastProvider>
        </MetaProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
