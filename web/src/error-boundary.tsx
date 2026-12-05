import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

export class ApiErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean }> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[campus-wall] render error:', error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="fatal-error">
          <div className="state-card">
            <AlertTriangle size={32} />
            <h1>页面刚刚卡住了</h1>
            <p>这通常是一次临时错误。刷新页面通常就能继续；如果反复出现，请联系管理员。</p>
            <button type="button" className="btn btn--primary" onClick={() => window.location.reload()}>
              <RefreshCw size={16} /> 刷新页面
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
